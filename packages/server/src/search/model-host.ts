/**
 * Search v1 — the client for the local model host (DESIGN.md §10).
 *
 * The models (one embedding model, one cross-encoder) run in a separate
 * program, `tm8-embed`, so that their memory, their native runtime and any
 * crash stay out of the server process. This file starts that program, talks
 * to it, and restarts it when it dies.
 *
 * The wire is one JSON object per line on the program's stdin and stdout:
 *
 *   → {"id":1,"op":"info"}
 *   ← {"id":1,"embed":{"name":"…","revision":"…","dims":384},"rerank":{…}|null}
 *   → {"id":2,"op":"embed","role":"query"|"passage","texts":["…"]}
 *   ← {"id":2,"dims":384,"vectors":"<base64 of little-endian float32>"}
 *   → {"id":3,"op":"rerank","query":"…","passages":["…"]}
 *   ← {"id":3,"scores":[0.93, …]}
 *   ← {"id":4,"error":"…"}
 *
 * The program answers `info` once its embedding model is loaded, so "the host
 * answered info" is what ready means here. One request is in flight at a time;
 * a search's request goes ahead of every queued backfill batch.
 *
 * Nothing in this file throws at a caller for a host problem: a request that
 * cannot be answered resolves to `null` and search carries on with keywords.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface HostModel {
  name: string;
  revision: string;
}

export interface HostEmbedModel extends HostModel {
  dims: number;
  /** Cosine similarity below which a neighbour is noise for this model. */
  minSimilarity?: number;
  /** The longest passage, in characters, the model reads; longer text is cut. */
  maxChars?: number;
}

export interface HostInfo {
  embed: HostEmbedModel;
  rerank: HostModel | null;
}

export type HostLane = 'query' | 'backfill';
export type HostState = 'stopped' | 'starting' | 'ready';

export interface ModelHostLogger {
  info(message: string, detail?: Record<string, unknown>): void;
  warn(message: string, detail?: Record<string, unknown>): void;
}

export interface ModelHostOptions {
  /** The program and its arguments. */
  command: string;
  args?: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** Stop the program after this long without a request. Default 10 minutes. */
  idleMs?: number;
  /** How long the program may take to load its models. Default 2 minutes. */
  startTimeoutMs?: number;
  /** A request still unanswered after this long means the program is stuck. Default 60 s. */
  stuckMs?: number;
  /** First restart delay after a crash; doubles to `maxBackoffMs`. */
  backoffMs?: number;
  maxBackoffMs?: number;
  logger?: ModelHostLogger;
  /** Called every time the program becomes ready, with what it runs. */
  onReady?: (info: HostInfo) => void;
  now?: () => number;
}

interface Pending {
  id: number;
  lane: HostLane;
  payload: Record<string, unknown>;
  resolve: (value: Record<string, unknown> | null) => void;
  timer: NodeJS.Timeout | null;
  /** The caller gave up; the answer, if one comes, is still delivered to `late`. */
  abandoned: boolean;
  late: ((value: Record<string, unknown>) => void) | null;
  sentAt: number;
}

const SILENT: ModelHostLogger = { info() {}, warn() {} };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseModel(value: unknown): HostModel | null {
  if (!isRecord(value)) return null;
  const { name, revision } = value;
  if (typeof name !== 'string' || name.trim() === '' || typeof revision !== 'string' || revision.trim() === '') return null;
  return { name: name.trim(), revision: revision.trim() };
}

export function parseHostInfo(value: unknown): HostInfo | null {
  if (!isRecord(value)) return null;
  const model = parseModel(value.embed);
  const embed = value.embed;
  if (!model || !isRecord(embed)) return null;
  const dims = embed.dims;
  if (typeof dims !== 'number' || !Number.isInteger(dims) || dims < 8 || dims > 4000) return null;
  const info: HostInfo = { embed: { ...model, dims }, rerank: parseModel(value.rerank) };
  if (typeof embed.minSimilarity === 'number' && embed.minSimilarity > -1 && embed.minSimilarity < 1) {
    info.embed.minSimilarity = embed.minSimilarity;
  }
  if (typeof embed.maxChars === 'number' && Number.isInteger(embed.maxChars) && embed.maxChars >= 200) {
    info.embed.maxChars = embed.maxChars;
  }
  return info;
}

/** Decodes `count` vectors of `dims` little-endian float32 from base64. */
export function decodeVectors(encoded: string, dims: number, count: number): number[][] | null {
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== dims * count * 4) return null;
  const out: number[][] = [];
  for (let row = 0; row < count; row += 1) {
    const vector = new Array<number>(dims);
    for (let column = 0; column < dims; column += 1) {
      const value = bytes.readFloatLE((row * dims + column) * 4);
      if (!Number.isFinite(value)) return null;
      vector[column] = value;
    }
    out.push(vector);
  }
  return out;
}

export class ModelHost {
  private readonly options: ModelHostOptions;
  private readonly log: ModelHostLogger;
  private readonly now: () => number;
  private child: ChildProcess | null = null;
  private current: HostState = 'stopped';
  private hostInfo: HostInfo | null = null;
  private readonly queues: Record<HostLane, Pending[]> = { query: [], backfill: [] };
  private inFlight: Pending | null = null;
  private nextId = 1;
  private idleTimer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  private stuckTimer: NodeJS.Timeout | null = null;
  private backoff = 0;
  private notBefore = 0;
  private closed = false;
  private lastStderr = '';
  private lastFailure = '';

  constructor(options: ModelHostOptions) {
    this.options = options;
    this.log = options.logger ?? SILENT;
    this.now = options.now ?? Date.now;
  }

  state(): HostState {
    return this.current;
  }

  ready(): boolean {
    return this.current === 'ready';
  }

  /** What the program runs, as of the last time it was ready. */
  info(): HostInfo | null {
    return this.hostInfo;
  }

  /** Starts the program if it is not running. Returns at once. */
  warm(): void {
    if (this.closed || this.current !== 'stopped') return;
    if (this.now() < this.notBefore) return;
    this.start();
  }

  /**
   * Embeds texts. `null` when the program is not ready, fails, or does not
   * answer within `timeoutMs`. With `onLate`, an answer that arrives after the
   * caller stopped waiting is still handed over, so it can be cached.
   */
  async embed(
    role: 'query' | 'passage',
    texts: readonly string[],
    request: { timeoutMs: number; lane: HostLane; onLate?: (vectors: number[][]) => void },
  ): Promise<number[][] | null> {
    if (texts.length === 0) return [];
    const info = this.hostInfo;
    if (!this.ready() || !info) {
      this.warm();
      return null;
    }
    const decode = (answer: Record<string, unknown>): number[][] | null => {
      if (typeof answer.vectors !== 'string' || answer.dims !== info.embed.dims) return null;
      return decodeVectors(answer.vectors, info.embed.dims, texts.length);
    };
    const late = request.onLate;
    const answer = await this.request(
      { op: 'embed', role, texts },
      request.lane,
      request.timeoutMs,
      late
        ? (value) => {
            const vectors = decode(value);
            if (vectors) late(vectors);
          }
        : null,
    );
    return answer ? decode(answer) : null;
  }

  /** One relevance score per passage, or `null`. */
  async rerank(query: string, passages: readonly string[], timeoutMs: number): Promise<number[] | null> {
    if (passages.length === 0) return [];
    if (!this.ready() || !this.hostInfo?.rerank) {
      this.warm();
      return null;
    }
    const answer = await this.request({ op: 'rerank', query, passages }, 'query', timeoutMs, null);
    const scores = answer?.scores;
    if (!Array.isArray(scores) || scores.length !== passages.length) return null;
    if (!scores.every((score): score is number => typeof score === 'number' && Number.isFinite(score))) return null;
    return scores;
  }

  /** Stops the program for good. */
  stop(): void {
    this.closed = true;
    this.shutdown('server stopping');
  }

  // -------------------------------------------------------------------------

  private start(): void {
    this.current = 'starting';
    this.lastStderr = '';
    let child: ChildProcess;
    try {
      child = spawn(this.options.command, [...(this.options.args ?? [])], {
        env: this.options.env ?? process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      this.failed(`could not start: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.child = child;
    child.on('error', (error) => {
      if (this.child === child) this.failed(`could not start: ${error.message}`);
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.failed(`exited (${signal ?? `code ${code ?? '?'}`})${this.lastStderr ? `: ${this.lastStderr}` : ''}`);
    });
    // A closed pipe surfaces through 'exit'; an unhandled stream error would crash the server.
    child.stdin?.on('error', () => {});
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => {
      const line = text.trim().split('\n').pop() ?? '';
      if (line !== '') this.lastStderr = line.slice(0, 300);
    });
    if (child.stdout) {
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on('line', (line) => {
        if (this.child === child) this.received(line);
      });
    }

    this.startTimer = setTimeout(() => {
      if (this.child === child && this.current === 'starting') {
        this.failed('did not finish loading its models in time');
      }
    }, this.options.startTimeoutMs ?? 120_000);
    this.startTimer.unref();

    const hello: Pending = {
      id: this.nextId++,
      lane: 'query',
      payload: { op: 'info' },
      resolve: (answer) => {
        if (this.child !== child) return;
        const info = parseHostInfo(answer);
        if (!info) {
          this.failed('did not describe its models');
          return;
        }
        if (this.startTimer) clearTimeout(this.startTimer);
        this.startTimer = null;
        this.hostInfo = info;
        this.current = 'ready';
        this.backoff = 0;
        this.lastFailure = '';
        this.log.info('search model host is ready', { embed: info.embed.name, dims: info.embed.dims, rerank: info.rerank?.name ?? null });
        try {
          this.options.onReady?.(info);
        } catch (error) {
          this.log.warn('search model host: the ready hook failed', { error: error instanceof Error ? error.message : String(error) });
        }
        this.touch();
        this.pump();
      },
      timer: null,
      abandoned: false,
      late: null,
      sentAt: this.now(),
    };
    this.send(hello);
  }

  private request(
    payload: Record<string, unknown>,
    lane: HostLane,
    timeoutMs: number,
    late: ((value: Record<string, unknown>) => void) | null,
  ): Promise<Record<string, unknown> | null> {
    if (timeoutMs <= 0) return Promise.resolve(null);
    return new Promise((resolve) => {
      const pending: Pending = {
        id: this.nextId++, lane, payload, resolve, timer: null, abandoned: false, late, sentAt: 0,
      };
      pending.timer = setTimeout(() => {
        pending.timer = null;
        pending.abandoned = true;
        // Not sent yet: drop it. Sent: the program is still working on it, and
        // its answer frees the slot (and feeds `late`) when it arrives.
        const queue = this.queues[lane];
        const at = queue.indexOf(pending);
        if (at >= 0) queue.splice(at, 1);
        resolve(null);
      }, timeoutMs);
      this.queues[lane].push(pending);
      this.touch();
      this.pump();
    });
  }

  private pump(): void {
    if (this.inFlight || this.current !== 'ready') return;
    const next = this.queues.query.shift() ?? this.queues.backfill.shift();
    if (next) this.send(next);
  }

  private send(pending: Pending): void {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed) {
      this.settle(pending, null);
      return;
    }
    this.inFlight = pending;
    pending.sentAt = this.now();
    stdin.write(`${JSON.stringify({ id: pending.id, ...pending.payload })}\n`);
    if (pending.payload.op !== 'info') {
      this.stuckTimer = setTimeout(() => {
        if (this.inFlight === pending) this.failed('stopped answering');
      }, this.options.stuckMs ?? 60_000);
      this.stuckTimer.unref();
    }
  }

  private received(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // A stray log line on stdout is not an answer.
    }
    if (!isRecord(message)) return;
    const pending = this.inFlight;
    if (!pending || message.id !== pending.id) return; // An answer nobody is waiting for.
    this.inFlight = null;
    if (this.stuckTimer) clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
    if (typeof message.error === 'string') {
      this.log.warn('search model host refused a request', { op: pending.payload.op, error: message.error.slice(0, 300) });
      this.settle(pending, null);
    } else if (pending.abandoned) {
      pending.late?.(message);
    } else {
      this.settle(pending, message);
    }
    this.touch();
    this.pump();
  }

  private settle(pending: Pending, value: Record<string, unknown> | null): void {
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = null;
    if (!pending.abandoned) pending.resolve(value);
  }

  /** The program is gone or unusable: fail what waits and schedule a restart. */
  private failed(reason: string): void {
    const wasReady = this.current === 'ready';
    this.shutdown(reason);
    if (this.closed) return;
    this.backoff = this.backoff === 0
      ? (this.options.backoffMs ?? 1_000)
      : Math.min(this.backoff * 2, this.options.maxBackoffMs ?? 60_000);
    this.notBefore = this.now() + this.backoff;
    // A host that cannot start (no model files yet, say) fails the same way on
    // every retry; say so once, not once a minute.
    if (reason !== this.lastFailure) {
      this.lastFailure = reason;
      this.log.warn(`search model host ${reason}; search continues with keywords`, { retryInMs: this.backoff, wasReady });
    }
  }

  private shutdown(_reason: string): void {
    const child = this.child;
    this.child = null;
    this.current = 'stopped';
    for (const timer of [this.idleTimer, this.startTimer, this.stuckTimer]) {
      if (timer) clearTimeout(timer);
    }
    this.idleTimer = null;
    this.startTimer = null;
    this.stuckTimer = null;
    const waiting = [this.inFlight, ...this.queues.query, ...this.queues.backfill];
    this.inFlight = null;
    this.queues.query = [];
    this.queues.backfill = [];
    for (const pending of waiting) {
      if (pending) this.settle(pending, null);
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.stdin?.end();
        child.kill('SIGTERM');
      } catch {
        // Already gone.
      }
    }
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const idleMs = this.options.idleMs ?? 600_000;
    if (idleMs <= 0 || this.current !== 'ready') return;
    this.idleTimer = setTimeout(() => {
      if (this.inFlight || this.queues.query.length > 0 || this.queues.backfill.length > 0) {
        this.touch();
        return;
      }
      this.log.info('search model host stopped after being idle; it starts again on the next search');
      this.shutdown('idle');
    }, idleMs);
    this.idleTimer.unref();
  }
}
