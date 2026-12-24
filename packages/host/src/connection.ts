/**
 * tm8's side of a host: one connection that comes back by itself, and the programs behind it. After a
 * break both sides say how far they had come. So nothing is lost in silence, and nothing is done twice.
 */
import { connect, type Socket } from 'node:net';

import { encodeBytes, encodeMessage, FrameReader, PROTOCOL, type End, type FromHost, type Held, type Start, type ToHands, type ToHost } from './protocol.js';

/** A host that is there answers within this time. If not, the connection is taken for broken. */
const ANSWER_MS = 10_000;
/** A start takes longer: the host lets it wait for 15 seconds at most, until the former program of its id has gone. */
const START_MS = 30_000;
const PING_MS = 15_000;
/** So long an end may take, for what was still to be said. */
const END_MS = 1_000;
/** How soon it tries again, at first and at most. */
const FIRST_RETRY_MS = 250, LAST_RETRY_MS = 5_000;
/** Input is kept until this much has gone after it, in case a break has swallowed it. */
const KEEP_TYPED = 1024 * 1024;

type Output = 'out' | 'err';
type Question = Exclude<Extract<ToHost, { rid: number }>, { t: 'cancel' }>;
type Unnumbered<Q extends Question> = Q extends unknown ? Omit<Q, 'rid'> : never;
type Answer = Extract<FromHost, { rid: number }>;
interface Asked {
  resolve(answer: Answer): void;
  reject(error: Error): void;
  /** It is over, and its time does not matter any more. */
  stop(): void;
  /** The bytes that come before an answer. */
  bytes: { out: Buffer[]; err: Buffer[] };
}
export type HelloFromHost = Extract<FromHost, { t: 'hello' }>;

/**
 * Judges the host when the time is up, and gives a way to call that off. One turn of the loop passes before: perhaps tm8
 * itself has stood still, and the answer lies there unread.
 */
function afterTime(ms: number, judge: () => void): () => void {
  let turn: NodeJS.Immediate | undefined;
  const timer = setTimeout(() => { turn = setImmediate(judge); }, ms).unref();
  return () => {
    clearTimeout(timer);
    clearImmediate(turn);
  };
}

/** Why a host did not do something. `away`: nobody knows, because the connection is broken. */
export class HostError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'HostError';
  }
}

/** What tm8 hears of one program. */
export interface ProgramHears {
  output(stream: Output, data: Buffer): void;
  /** Output that was gone before tm8 could ask for it. */
  missing(stream: Output, bytes: number): void;
  /** How it ended, after the last of its output. */
  ended(end: End): void;
  /** It never ran. */
  failed(error: HostError): void;
  /** Its host is gone, and so is it. The host noticed nothing, or could not say so. */
  lost(at: Date): void;
  /** It did not read this much of what was typed, or a break has swallowed it. */
  refused(bytes: number): void;
}

export interface HostConnectionOptions {
  path: string;
  /** This tm8: a new one for each process. The last one to come has the host. */
  boot: string;
  /** Whose agents these are (`work_sessions.node_id`). A host that holds some refuses every other server. */
  server: string;
  /** Whether a newer host stands beside this one, which takes everybody new. */
  drain: boolean;
  log(line: string): void;
  /** Each time the host is there. Its programs that no `start` or `adopt` of this connection knows are for the caller. */
  here(hello: HelloFromHost, unknown: Held[]): void;
  /** The connection is broken. Until `here`, nobody can say who lives. */
  away(at: Date): void;
  /** Another tm8 has the host. This one does not touch it any more. */
  taken(boot: string): void;
}

export class HostConnection {
  /** The newest word of the host. Null until it has answered for the first time. */
  hello: HelloFromHost | null = null;
  /** Why the host is not here, as far as anybody has said. */
  problem: string | null = null;
  private state: 'coming' | 'here' | 'over' = 'coming';
  private socket: Socket | null = null;
  private brokeAt: Date | null = null;
  private retryMs = FIRST_RETRY_MS;
  private retry: NodeJS.Timeout | undefined;
  private ping: NodeJS.Timeout | undefined;
  private rids = 0;
  /** Counts whatever the host says. */
  private heard = 0;
  private readonly asked = new Map<number, Asked>();
  private readonly programs = new Map<string, HostProgram>();
  /** Ends of programs that nobody has taken over yet. The host tells of an end once. */
  private readonly early = new Map<string, Held>();

  constructor(private readonly options: HostConnectionOptions) {}

  get isHere(): boolean { return this.state === 'here'; }
  /** tm8 stops, or another one has the host. */
  get isOver(): boolean { return this.state === 'over'; }

  /** Connects, and goes on trying for as long as it takes. */
  open(): void {
    if (this.state === 'over') return;
    const socket = this.socket = connect(this.options.path);
    const frames = new FrameReader<FromHost>();
    const stop = afterTime(ANSWER_MS, () => {
      this.trouble(`it did not answer within ${String(ANSWER_MS / 1000)} seconds`);
      socket.destroy();
    });
    socket.on('error', (error) => { this.trouble(error.message); }); // 'close' comes next.
    socket.on('connect', () => {
      const { boot, server, drain } = this.options;
      socket.write(encodeMessage({ t: 'hello', protocol: PROTOCOL, boot, server, drain }));
    });
    socket.on('data', (chunk) => {
      this.heard += 1;
      try {
        for (const { message, bytes } of frames.push(chunk)) {
          if (this.state === 'over') return;
          if (bytes?.key.startsWith('#')) this.asked.get(Number(bytes.key.slice(1)))?.bytes[bytes.stream as Output].push(bytes.data);
          else if (bytes) this.programs.get(bytes.key)?.print(bytes.stream as Output, bytes.offset, bytes.data);
          else if (message.t === 'hello') { stop(); this.greet(message); }
          else this.hear(message);
        }
      } catch (error) {
        this.trouble(`what it said could not be handled: ${(error as Error).message}`);
        socket.destroy();
      }
    });
    socket.on('close', () => {
      stop();
      if (socket === this.socket) this.broke();
    });
  }

  /** tm8 stops. The programs go on, and the next tm8 finds them. It settles when everything has been said. */
  async close(): Promise<void> {
    this.state = 'over';
    clearTimeout(this.retry);
    clearInterval(this.ping);
    const { socket } = this;
    if (!socket || socket.closed) return;
    const late = setTimeout(() => socket.destroy(), END_MS);
    await new Promise((resolve) => { socket.once('close', resolve).end(); });
    clearTimeout(late);
  }

  /**
   * Starts a program. It is there at once for tm8: what is typed waits until it runs. `former`: the ends of the same
   * agent's programs in other hosts. A host lets nobody start beside his former one, but it knows only its own.
   */
  start(start: Start, hears: ProgramHears, former: ReadonlyArray<Promise<void>> = []): HostProgram {
    const program = new HostProgram(this, start.id, start.epoch, hears, start);
    this.programs.set(start.epoch, program);
    program.beginAfter(former);
    return program;
  }

  /** The end of each program of this id that has not ended yet. */
  endsOf(id: string): Array<Promise<void>> {
    return [...this.programs.values()].filter((program) => program.id === id && !program.hasEnded).map(({ gone }) => gone);
  }

  /** Takes over a program that the host told of. Its output comes from these offsets on. */
  adopt(held: Held, from: { out: number; err?: number }, hears: ProgramHears): HostProgram {
    const program = new HostProgram(this, held.id, held.epoch, hears, null);
    this.programs.set(held.epoch, program);
    program.next = { out: from.out, err: from.err ?? held.err?.from ?? 0 };
    program.resume(this.early.get(held.epoch) ?? held);
    this.early.delete(held.epoch);
    return program;
  }

  /** tm8 has written down how it ended. One that was given up is noted when it has really gone. */
  noted(epoch: string): void {
    if (this.programs.get(epoch)?.givenUp) return;
    this.programs.delete(epoch);
    this.say({ t: 'noted', epoch });
  }

  async ask<T extends Answer['t']>(question: Unnumbered<Exclude<Question, ToHands>>, timeoutMs: number | null = ANSWER_MS): Promise<Extract<Answer, { t: T }>> {
    return (await this.question(question, timeoutMs)).answer as Extract<Answer, { t: T }>;
  }

  /**
   * Files and commands. The answer comes with the bytes that belong to it, and `input` goes along with the
   * question. There is no limit of time but the one in it: a slow disk says nothing about the host.
   */
  async work<T extends Answer['t']>(question: Unnumbered<Extract<Question, ToHands>>, { input, signal }: { input?: Buffer; signal?: AbortSignal } = {}): Promise<{
    answer: Extract<Answer, { t: T }>; out: Buffer; err: Buffer;
  }> {
    signal?.throwIfAborted();
    let callOff = (): void => undefined;
    try {
      const { answer, bytes } = await this.question(question, null, (rid) => {
        if (input && input.length > 0) this.type(`#${String(rid)}`, 0, input);
        callOff = () => { this.say({ t: 'cancel', rid }); };
        signal?.addEventListener('abort', callOff);
      });
      return { answer: answer as Extract<Answer, { t: T }>, out: Buffer.concat(bytes.out), err: Buffer.concat(bytes.err) };
    } finally {
      signal?.removeEventListener('abort', callOff);
    }
  }

  private question(question: Unnumbered<Question>, timeoutMs: number | null, said?: (rid: number) => void): Promise<{ answer: Answer; bytes: Asked['bytes'] }> {
    return new Promise((resolve, reject) => {
      if (this.state !== 'here') return void reject(new HostError('away', 'tm8 cannot reach the program that holds its agents.'));
      const rid = this.rids += 1, bytes = { out: [], err: [] };
      const stop = timeoutMs === null ? () => undefined : this.afterSilence(timeoutMs, () => {
        this.trouble(`it did not answer '${question.t}' within ${String(timeoutMs / 1000)} seconds`);
        this.socket?.destroy();
      });
      this.asked.set(rid, { resolve: (answer) => { resolve({ answer, bytes }); }, reject, stop, bytes });
      this.say({ ...question, rid } as ToHost);
      said?.(rid);
    });
  }

  /** Whatever the host says is a sign of life, and the time begins again: an answer can lie behind megabytes of output. */
  private afterSilence(ms: number, judge: () => void): () => void {
    let stop: () => void;
    const wait = () => {
      const { heard } = this;
      stop = afterTime(ms, () => { if (this.heard === heard) judge(); else wait(); });
    };
    wait();
    return () => { stop(); };
  }

  say(message: ToHost): void {
    if (this.state === 'here') this.socket!.write(encodeMessage(message));
  }

  type(epoch: string, offset: number, data: Buffer): void {
    if (this.state === 'here') this.socket!.write(encodeBytes(epoch, 'in', offset, data));
  }

  /** It never ran, or nothing more is to be heard of it. */
  forget(epoch: string): void {
    this.programs.delete(epoch);
  }

  private greet(hello: HelloFromHost): void {
    const another = this.hello !== null && this.hello.boot !== hello.boot;
    this.hello = hello;
    this.state = 'here';
    this.problem = null;
    this.retryMs = FIRST_RETRY_MS;
    this.ping = setInterval(() => { this.ask({ t: 'ping' }).catch(() => undefined); }, PING_MS).unref();
    const known = [...this.programs.values()];
    if (another) {
      // The host that held them is gone, and they ended with their terminals.
      this.programs.clear();
      for (const program of known) program.tell(() => program.hears.lost(this.brokeAt!));
    } else {
      for (const program of known) program.resume(hello.programs.find(({ epoch }) => epoch === program.epoch));
    }
    this.brokeAt = null;
    this.early.clear();
    this.options.here(hello, hello.programs.filter(({ epoch }) => !this.programs.has(epoch)));
  }

  private hear(message: Exclude<FromHost, HelloFromHost>): void {
    switch (message.t) {
      case 'ended': {
        const { epoch } = message.program, program = this.programs.get(epoch);
        if (program) program.over(message.program);
        else this.early.set(epoch, message.program);
        return;
      }
      case 'behind': this.programs.get(message.epoch)?.read(message.stream); return;
      case 'refused': this.programs.get(message.epoch)?.hears.refused(message.bytes); return;
      case 'taken':
        // A tm8 whose connection broke is told of itself.
        if (message.boot === this.options.boot) return;
        void this.close();
        this.options.log('another tm8 has the host now');
        this.options.taken(message.boot);
        return;
      default: {
        const asked = message.rid === null ? undefined : this.asked.get(message.rid);
        if (!asked) {
          if (message.t === 'error') this.trouble(message.message);
          return;
        }
        this.asked.delete(message.rid!);
        asked.stop();
        if (message.t === 'error') asked.reject(new HostError(message.code, message.message));
        else asked.resolve(message);
      }
    }
  }

  /** Said once, also when each try ends the same way. */
  private trouble(why: string): void {
    if (this.state === 'over' || why === this.problem) return;
    this.problem = why;
    this.options.log(`trouble with the host at ${this.options.path}: ${why}`);
  }

  private broke(): void {
    clearInterval(this.ping);
    for (const { reject, stop } of this.asked.values()) {
      stop();
      reject(new HostError('away', 'The connection to the program that holds this agent broke.'));
    }
    this.asked.clear();
    if (this.state === 'over') return;
    if (this.state === 'here') {
      this.state = 'coming';
      this.brokeAt = new Date();
      this.options.away(this.brokeAt);
    }
    this.retry = setTimeout(() => this.open(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, LAST_RETRY_MS);
  }
}

/** One program behind a connection, as tm8 has it. */
export class HostProgram {
  /** Known once it runs. */
  pid: number | null = null;
  /** The offset of the next byte of each stream. */
  next = { out: 0, err: 0 };
  private typed = 0;
  private readonly kept: Array<{ at: number; data: Buffer }> = [];
  private size: { cols: number; rows: number } | null = null;
  private closed = false;
  private ending = false;
  private end: Held | null = null;
  private readonly reading = new Set<Output>();
  private readonly again = new Set<Output>();
  private answered: boolean;
  /** A former program of its agent still ends in another host. Its own host has not heard of it. */
  private waits = false;
  /** Its start has been answered, and its time does not matter any more. */
  private stop: (() => void) | null = null;
  /** Its start got no answer in time, and tm8 has said that it failed. If it has begun after all, it is ended. */
  givenUp = false;
  private told = false;
  private settle!: () => void;
  /** Settles when tm8 has been told how it ended. */
  readonly gone = new Promise<void>((resolve) => { this.settle = resolve; });

  constructor(private readonly host: HostConnection, readonly id: string, readonly epoch: string, readonly hears: ProgramHears, private readonly start: Start | null) {
    this.answered = start === null;
  }

  get hasEnded(): boolean { return this.told; }

  type(data: Buffer): void {
    this.kept.push({ at: this.typed, data });
    this.host.type(this.epoch, this.typed, data);
    this.typed += data.length;
    while (this.kept.length > 1 && this.typed - this.kept[1]!.at > KEEP_TYPED) this.kept.shift();
  }

  resize(cols: number, rows: number): void {
    this.size = { cols, rows };
    this.host.say({ t: 'resize', epoch: this.epoch, cols, rows });
  }

  signal(signal: string, group = false): void {
    this.host.say({ t: 'signal', epoch: this.epoch, signal, group });
  }

  /** Hangs up, and after ten seconds no more asking. */
  hangUp(): void {
    this.ending = true;
    this.host.say({ t: 'end', epoch: this.epoch });
  }

  /** No more input. */
  close(): void {
    this.closed = true;
    this.host.say({ t: 'close', epoch: this.epoch });
  }

  /** What tm8 knows of the output so far, for the tm8 after this one. */
  mark(at: number, note: string): void {
    this.host.say({ t: 'mark', epoch: this.epoch, at, note });
  }

  beginAfter(former: ReadonlyArray<Promise<void>>): void {
    // One limit for the whole start: for the former ones to go, and for each time it is asked for, also after a break.
    this.stop = afterTime(START_MS, () => { this.giveUp(); });
    if (former.length === 0) return this.begin();
    this.waits = true;
    void Promise.all(former).then(() => {
      this.waits = false;
      this.resume(undefined);
    });
  }

  private begin(): void {
    const start = this.start!;
    this.host.ask<'started'>({ t: 'start', ...start }, null).then(({ epoch, pid }) => {
      this.stop!();
      this.answered = true;
      if (epoch !== this.epoch) return this.never(new HostError('lives', 'This agent runs already, and tm8 did not know it.'));
      this.pid = pid;
      if (this.givenUp) return;
      // Whatever it has said until now, the host has kept.
      this.read('out');
      if (start.how === 'pipes') this.read('err');
    }, (error: HostError) => {
      // After a break it is asked again, and the host knows whether it has begun.
      if (error.code !== 'away') this.never(error);
    });
  }

  /** The host is back, or there for the first time. This is what it has of the program. */
  resume(held: Held | undefined): void {
    if (this.waits) return;
    if (this.givenUp) return this.leave(held);
    if (this.told) return;
    if (!held && this.answered) {
      this.host.forget(this.epoch);
      this.tell(() => this.hears.lost(new Date()));
      return;
    }
    if (!held && this.ending) return this.never(new HostError('stopped', 'It was stopped before it began.'));
    if (!this.answered) this.begin();
    else if (held) this.pid = held.pid;
    if (held?.ended) this.end = held;
    const size = held?.sizes.at(-1), heard = held?.typed ?? 0;
    if (this.size && (this.size.cols !== size?.cols || this.size.rows !== size?.rows)) this.resize(this.size.cols, this.size.rows);
    this.typed = Math.max(this.typed, heard);
    const oldest = this.kept[0]?.at ?? this.typed;
    if (oldest > heard) this.hears.refused(oldest - heard);
    for (const { at, data } of this.kept) if (at + data.length > heard) this.host.type(this.epoch, at, data);
    if (this.closed) this.close();
    if (this.ending) this.hangUp();
    if (held) for (const stream of held.err ? ['out', 'err'] as const : ['out'] as const) this.read(stream);
  }

  print(stream: Output, offset: number, data: Buffer): void {
    if (offset > this.next[stream]) this.miss(stream, offset);
    const fresh = data.subarray(this.next[stream] - offset);
    if (fresh.length === 0) return;
    this.next[stream] += fresh.length;
    this.hears.output(stream, fresh);
  }

  over(held: Held): void {
    if (this.givenUp) return this.leave(held);
    this.end = held;
    this.read('out');
    if (held.err) this.read('err');
  }

  /** Reads a stream on until it comes by itself. */
  read(stream: Output): void {
    // The word that it has stopped again can come together with the answer that it had not.
    if (this.reading.has(stream)) return void this.again.add(stream);
    this.reading.add(stream);
    void (async () => {
      try {
        for (let live = false; !live;) {
          this.again.delete(stream);
          const answer = await this.host.ask<'output'>({ t: 'output', epoch: this.epoch, stream, from: this.next[stream] });
          if (answer.from > this.next[stream]) this.miss(stream, answer.from);
          live = answer.live && !this.again.has(stream);
        }
      } catch {
        return; // It goes on when the host is back.
      } finally {
        this.reading.delete(stream);
      }
      const { end } = this;
      if (!end?.ended || this.next.out < end.out.to || (end.err && this.next.err < end.err.to)) return;
      const how = end.ended;
      this.tell(() => this.hears.ended(how));
    })();
  }

  private miss(stream: Output, to: number): void {
    const missing = to - this.next[stream];
    this.next[stream] = to;
    this.hears.missing(stream, missing);
  }

  /** How it ended is told once, whatever a later host says of it. */
  tell(end: () => void): void {
    if (this.told) return;
    this.told = true;
    end();
    this.settle();
  }

  private never(error: HostError): void {
    this.stop?.();
    this.host.forget(this.epoch);
    this.tell(() => this.hears.failed(error));
  }

  private giveUp(): void {
    if (this.told || this.host.isOver) return;
    this.givenUp = true;
    this.hangUp();
    this.tell(() => this.hears.failed(new HostError('away', 'The program that holds the agents of tm8 did not answer, so this was not started. Try again in a minute.')));
  }

  /** Nobody waits for it any more, so nothing of it stays in the host. */
  private leave(held: Held | undefined): void {
    if (held && !held.ended) return this.hangUp();
    this.host.forget(this.epoch);
    if (held) this.host.say({ t: 'noted', epoch: this.epoch });
  }
}
