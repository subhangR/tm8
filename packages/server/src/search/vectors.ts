/**
 * Search v1 — local vectors and reranking (DESIGN.md §9, §10).
 *
 * This file joins three things that each work without the others:
 *
 *   - the model host (`model-host.ts`), which may be absent, loading or dead;
 *   - pgvector, which the database server may or may not have;
 *   - the search engine (`query.ts`), which answers with keywords regardless.
 *
 * When the host says which model it runs, `setup` asks the database to turn
 * vectors on for that model. Only if both agree does the engine get an
 * embedder. From then on the indexer's spare time embeds passages that have no
 * vector yet, newest first, and a search embeds its query if the host can do
 * so inside the request's time budget.
 */
import { accessSync, closeSync, constants, existsSync, openSync, readSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Db, DbClaims } from '../db/types.js';
import type { EmbedStage } from '../scheduler/jobs/search-indexer.js';
import type { SearchConfig } from './config.js';
import type { HostInfo, HostLane, ModelHostLogger } from './model-host.js';
import type { QueryEmbedder, QueryVector, Reranker, SearchCapabilities } from './query.js';

/** The part of the model host this file needs; a test can stand in for it. */
export interface EmbedHost {
  ready(): boolean;
  info(): HostInfo | null;
  warm(): void;
  embed(
    role: 'query' | 'passage',
    texts: readonly string[],
    request: { timeoutMs: number; lane: HostLane; onLate?: (vectors: number[][]) => void },
  ): Promise<number[][] | null>;
  rerank(query: string, passages: readonly string[], timeoutMs: number): Promise<number[] | null>;
}

/** What `public.search_vectors_setup` recorded. */
export interface VectorState {
  available: boolean;
  reason?: string;
  type?: string;
  dims?: number;
  modelId?: number;
  index?: boolean;
  iterative?: boolean;
  version?: string;
}

export interface ClaimedChunk {
  chunkId: number;
  kind: string;
  title: string;
  header: string;
  heading: string;
  body: string;
  anchorTitle: string | null;
}

export const PASSAGE_MAX_CHARS_DEFAULT = 2_000;
export const QUERY_CACHE_SIZE = 512;

/**
 * The text a passage is embedded as: where it sits (title, section), then what
 * it says. A reply is embedded under the thing it was written on, because
 * "yes, ship it" means nothing without that.
 */
export function passageText(chunk: ClaimedChunk, maxChars = PASSAGE_MAX_CHARS_DEFAULT): string {
  const title = chunk.title.trim() || (chunk.anchorTitle ?? '').trim();
  const lead: string[] = [];
  if (title !== '') lead.push(title);
  if (chunk.anchorTitle && chunk.anchorTitle.trim() !== '' && chunk.anchorTitle.trim() !== title) {
    lead.push(`on ${chunk.anchorTitle.trim()}`);
  }
  if (chunk.heading.trim() !== '' && chunk.heading.trim() !== title) lead.push(chunk.heading.trim());
  const parts = [lead.join(' · '), chunk.header.trim(), chunk.body.trim()].filter((part) => part !== '');
  const text = parts.join('\n');
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/** A small least-recently-used cache; the same question is asked many times in one agent run. */
export class VectorCache {
  private readonly entries = new Map<string, number[]>();

  constructor(private readonly limit = QUERY_CACHE_SIZE) {}

  get(key: string): number[] | undefined {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  set(key: string, vector: number[]): void {
    this.entries.delete(key);
    this.entries.set(key, vector);
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export interface VectorRuntimeOptions {
  db: Db;
  /** Node-admin claims: the embedding doors are the node's, not a member's. */
  claims: () => Promise<DbClaims>;
  host: EmbedHost;
  /** The object the engine reads on every request; this runtime fills it in. */
  capabilities: SearchCapabilities;
  /** `TM8_SEARCH_RERANK`. */
  rerank: boolean;
  logger?: ModelHostLogger;
  /** Passages per request to the host. Small, so a search never waits long behind one. */
  batchSize?: number;
  /** Passages claimed per indexer tick. */
  claimLimit?: number;
  /** After finding nothing to embed, how long before looking again. */
  idleCheckMs?: number;
  now?: () => number;
}

const SILENT: ModelHostLogger = { info() {}, warn() {} };

function normaliseQuery(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function round(vector: readonly number[]): number[] {
  // `real` keeps about seven digits; sending more only makes the call bigger.
  return vector.map((value) => Math.round(value * 1e6) / 1e6);
}

export class VectorRuntime {
  private readonly options: VectorRuntimeOptions;
  private readonly log: ModelHostLogger;
  private readonly now: () => number;
  private readonly cache = new VectorCache();
  private active: { modelId: number; dims: number; minSimilarity: number | undefined; maxChars: number } | null = null;
  private setupKey = '';
  private settingUp: Promise<VectorState | null> | null = null;
  private idleUntil = 0;
  private lastReason = '';

  readonly embedder: QueryEmbedder;
  readonly reranker: Reranker;
  readonly embedStage: EmbedStage;

  constructor(options: VectorRuntimeOptions) {
    this.options = options;
    this.log = options.logger ?? SILENT;
    this.now = options.now ?? Date.now;
    this.embedder = { embedQuery: (text, timeoutMs) => this.embedQuery(text, timeoutMs) };
    this.reranker = { score: (query, passages, timeoutMs) => this.options.host.rerank(query, passages, timeoutMs) };
    this.embedStage = (claims, signal, budgetMs) => this.embedPending(claims, signal, budgetMs);
  }

  /** The last state the database recorded through this runtime, if vectors are on. */
  vectors(): { modelId: number; dims: number } | null {
    return this.active ? { modelId: this.active.modelId, dims: this.active.dims } : null;
  }

  /**
   * The host is ready and says what it runs: make that the active model in the
   * database and give the engine its embedder. Safe to call on every restart of
   * the host; the database is asked only when the model changed.
   */
  async setup(info: HostInfo): Promise<VectorState | null> {
    const key = `${info.embed.name}\n${info.embed.revision}\n${info.embed.dims}`;
    if (key === this.setupKey && this.active) {
      this.publish(info);
      return { available: true, modelId: this.active.modelId, dims: this.active.dims };
    }
    if (this.settingUp) return this.settingUp;
    this.settingUp = (async () => {
      try {
        const claims = await this.options.claims();
        const raw = await this.options.db.rpc(claims, 'public.search_vectors_setup', [info.embed.name, info.embed.revision, info.embed.dims]);
        const state = (raw ?? { available: false, reason: 'the database did not answer' }) as VectorState;
        if (state.available && typeof state.modelId === 'number') {
          if (this.active?.modelId !== state.modelId) this.cache.clear();
          this.active = {
            modelId: state.modelId,
            dims: info.embed.dims,
            minSimilarity: info.embed.minSimilarity,
            maxChars: info.embed.maxChars ?? PASSAGE_MAX_CHARS_DEFAULT,
          };
          this.setupKey = key;
          this.idleUntil = 0;
          this.lastReason = '';
          this.log.info('search vectors are on', {
            model: info.embed.name, dims: info.embed.dims, type: state.type, index: state.index === true, pgvector: state.version,
          });
        } else {
          this.active = null;
          this.setupKey = '';
          const reason = state.reason ?? 'pgvector is not available';
          if (reason !== this.lastReason) {
            this.lastReason = reason;
            this.log.warn(`search vectors are off: ${reason}. Keyword search is unaffected.`);
          }
        }
        this.publish(info);
        return state;
      } catch (error) {
        this.active = null;
        this.setupKey = '';
        this.publish(info);
        this.log.warn('search vectors could not be set up; keyword search is unaffected', {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      } finally {
        this.settingUp = null;
      }
    })();
    return this.settingUp;
  }

  private publish(info: HostInfo): void {
    const { capabilities } = this.options;
    capabilities.embedder = this.active ? this.embedder : null;
    // The reranker reads text, not vectors: it works on a node without pgvector too.
    capabilities.reranker = this.options.rerank && info.rerank ? this.reranker : null;
  }

  private async embedQuery(text: string, timeoutMs: number): Promise<QueryVector | 'warming' | null> {
    const active = this.active;
    if (!active) return null;
    const query = normaliseQuery(text);
    if (query === '') return null;
    const key = `${active.modelId}\n${query}`;
    const answer = (vector: number[]): QueryVector => (
      active.minSimilarity === undefined
        ? { modelId: active.modelId, vector }
        : { modelId: active.modelId, vector, minSimilarity: active.minSimilarity }
    );
    const cached = this.cache.get(key);
    if (cached) return answer(cached);

    const { host } = this.options;
    if (!host.ready()) {
      host.warm();
      return 'warming';
    }
    const remember = (vectors: number[][]): void => {
      const vector = vectors[0];
      // A model switch between the question and the answer makes the vector the wrong model's.
      if (vector && vector.length === active.dims && this.active?.modelId === active.modelId) this.cache.set(key, round(vector));
    };
    const vectors = await host.embed('query', [query], { timeoutMs, lane: 'query', onLate: remember });
    const vector = vectors?.[0];
    if (!vector || vector.length !== active.dims) return 'warming';
    remember([vector]);
    return answer(this.cache.get(key) ?? round(vector));
  }

  private async embedPending(claims: DbClaims, signal: AbortSignal, budgetMs: number): Promise<number> {
    const { host, db } = this.options;
    const active = this.active;
    if (!active) {
      // Nothing is set up yet: the host may still be loading, or pgvector is
      // missing. A host that is up but was never asked gets asked now.
      const info = host.info();
      if (host.ready() && info && this.lastReason === '') void this.setup(info);
      else if (!info) host.warm(); // never came up: try again, at the host's own pace
      return 0;
    }
    const started = this.now();
    if (started < this.idleUntil) return 0;
    const left = (): number => budgetMs - (this.now() - started);

    const claimed = (await db.rpc(claims, 'public.search_claim_embed', [this.options.claimLimit ?? 32])) as
      { modelId: number | null; chunks: ClaimedChunk[] } | null;
    const chunks = claimed?.chunks ?? [];
    if (claimed && claimed.modelId !== active.modelId) {
      // Something else made another model the active one. This host cannot
      // make that model's vectors, and switching back would only start a
      // tug-of-war, so this process stops using vectors until it restarts.
      this.active = null;
      this.setupKey = '';
      this.lastReason = 'another process switched the embedding model';
      this.options.capabilities.embedder = null;
      this.log.warn('search vectors are off in this process: the active embedding model was changed elsewhere. Restart the server to use it.');
      return 0;
    }
    if (chunks.length === 0) {
      this.idleUntil = this.now() + (this.options.idleCheckMs ?? 3_000);
      return 0;
    }
    if (!host.ready()) {
      host.warm();
      return 0;
    }

    const size = Math.max(1, this.options.batchSize ?? 8);
    let stored = 0;
    for (let at = 0; at < chunks.length; at += size) {
      if (signal.aborted || left() < 200) break;
      const batch = chunks.slice(at, at + size);
      const vectors = await host.embed(
        'passage',
        batch.map((chunk) => passageText(chunk, active.maxChars)),
        { timeoutMs: 20_000, lane: 'backfill' },
      );
      if (!vectors || vectors.length !== batch.length || vectors.some((vector) => vector.length !== active.dims)) break;
      const rows = batch.map((chunk, index) => ({ chunkId: chunk.chunkId, embedding: round(vectors[index]!) }));
      const result = (await db.rpc(claims, 'public.search_apply_embeddings', [active.modelId, JSON.stringify(rows)])) as
        { stored?: number } | null;
      stored += Number(result?.stored ?? 0);
    }
    return stored;
  }
}

// ---------------------------------------------------------------------------
// Finding the program
// ---------------------------------------------------------------------------

export const EMBED_PROGRAM = 'tm8-embed';

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The model host to run, or `null` when there is none or it is turned off.
 *
 * `null` in the config is none, a path is that program. `undefined` (the node
 * asked for local models and named no program) looks on PATH and in
 * `$HOME/.local/bin`, then in this checkout (`services/embed`), where it counts
 * only once its dependencies are installed.
 */
export function findEmbedProgram(
  config: Pick<SearchConfig, 'embedBin'>,
  env: NodeJS.ProcessEnv = process.env,
  repoRoot?: string,
): string | null {
  if (config.embedBin === null) return null;
  if (config.embedBin !== undefined) return executable(config.embedBin) ? config.embedBin : null;
  const dirs = (env['PATH'] ?? '').split(delimiter).filter((dir) => dir !== '');
  if (env['HOME']) dirs.push(join(env['HOME'], '.local', 'bin'));
  for (const dir of dirs) {
    const candidate = join(dir, EMBED_PROGRAM);
    if (executable(candidate)) return candidate;
  }
  if (repoRoot) {
    const local = join(repoRoot, 'services', 'embed');
    const candidate = join(local, 'bin', EMBED_PROGRAM);
    if (executable(candidate) && existsSync(join(local, 'node_modules', 'onnxruntime-node'))) return candidate;
  }
  return null;
}

/**
 * How to start the program. The bundled program is a Node script
 * (`#!/usr/bin/env node`); a service's PATH often has no `node` on it, so such
 * a script is run with the Node this server itself runs on. Anything else is
 * run as it is.
 */
export function embedCommand(
  program: string,
  runtime: { execPath: string; isNode: boolean } = { execPath: process.execPath, isNode: process.versions['bun'] === undefined },
): { command: string; args: string[] } {
  if (runtime.isNode) {
    try {
      const fd = openSync(program, 'r');
      try {
        const head = Buffer.alloc(64);
        const read = readSync(fd, head, 0, head.length, 0);
        if (/^#!\s*\/usr\/bin\/env\s+node\s*$/m.test(head.subarray(0, read).toString('latin1').split('\n')[0] ?? '')) {
          return { command: runtime.execPath, args: [program] };
        }
      } finally {
        closeSync(fd);
      }
    } catch {
      // Unreadable: start it directly and let the start report why it failed.
    }
  }
  return { command: program, args: [] };
}

/**
 * What the model program gets of the server's environment: where things are, and
 * its own settings. Not the rest. That holds the database's address and keys,
 * and a program that runs downloaded models has no use for them.
 */
export function embedEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LD_LIBRARY_PATH', 'TM8_EMBED_MODEL', 'TM8_RERANK_MODEL'];
  return Object.fromEntries(kept.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])));
}

/** The arguments the server starts the model host with. */
export function embedProgramArgs(config: Pick<SearchConfig, 'modelsDir' | 'embedThreads' | 'rerank'>): string[] {
  const args = ['serve', '--models', config.modelsDir, '--threads', String(config.embedThreads)];
  if (!config.rerank) args.push('--no-rerank');
  return args;
}
