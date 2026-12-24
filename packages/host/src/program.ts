/** One program in the host: its terminal or its pipes, what it printed last, and how it ended. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { constants } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import * as nodePty from 'node-pty';

import { execClean, isStarting } from './exec-clean.js';
import type { Group } from './groups.js';
import { hear } from './hear.js';
import { OutputBuffer } from './output-buffer.js';
import type { End, Held, Start } from './protocol.js';
import { typeInto, type Typing } from './typing.js';

const KB = 1024, MB = 1024 * KB;
/** What is kept of the output: of a terminal the last bytes, of pipes what came after the last mark. */
const TERMINAL_KEEPS = 2 * MB, PIPE_KEEPS = 16 * MB, ERRORS_KEEP = 64 * KB;
/** Input the program has not read yet, before more is refused. A chat gets pictures in one line. */
const TERMINAL_WAITS = 1 * MB, PIPE_WAITS = 64 * MB;
/** After this long a program that was told to end is ended. An agent writes the end of its conversation first. */
export const ASKED_FOR_MS = 10_000;
/** How long output may still come after a program with pipes has ended: what it started can hold them open. */
const LAST_WORDS_MS = 5_000;
/** The kernel ends programs before the host when memory runs out. */
export const OOM_SCORE = 300;
/** Sizes are kept from the last mark on. This many, and the picture is no longer exact. */
const MOST_SIZES = 500;

const size = (value: number | undefined, otherwise: number) => Math.min(Math.max(Math.floor(value || otherwise), 1), 1000);

export interface Hears {
  output(program: Program, stream: 'out' | 'err', offset: number, data: Buffer): void;
  ended(program: Program): void;
}

export class Program {
  readonly out: OutputBuffer;
  readonly err: OutputBuffer | null;
  /** Streams that tm8 gets as they come, and those that stopped because it read too slowly. */
  readonly live = new Set<'out' | 'err'>();
  readonly behind = new Set<'out' | 'err'>();
  ended: End | null = null;
  /** It was told to end. */
  leaving = false;
  mark: { at: number; note: string } | null = null;

  private readonly startedAt = new Date().toISOString();
  private readonly term: nodePty.IPty | null = null;
  private readonly typing: Typing | null = null;
  private readonly child: ChildProcessWithoutNullStreams | null = null;
  private readonly pid: number | undefined;
  private failure: NodeJS.ErrnoException | null = null;
  private go!: () => void;
  /** Settles when it has ended. */
  readonly gone = new Promise<void>((resolve) => { this.go = resolve; });
  private typed = 0;
  private sizes: Held['sizes'] = [];
  private memoryKills: number | null = null;
  private killedHere = false;

  constructor(readonly start: Start, readonly group: Group | null, private readonly hears: Hears) {
    const { file, args, cwd, env, how } = start;
    const clean = execClean({ file, args, cwd, env, place: { ...(group ? { group: group.folder } : {}), oomScore: OOM_SCORE } });
    if (how === 'terminal') {
      const cols = size(start.cols, 80), rows = size(start.rows, 24);
      this.out = new OutputBuffer(TERMINAL_KEEPS);
      this.err = null;
      this.sizes = [{ at: 0, cols, rows }];
      this.term = nodePty.spawn(clean.file, clean.args, {
        name: 'xterm-256color', cols, rows, cwd, env: clean.env, encoding: null as unknown as undefined, // bytes, not text
      });
      this.pid = this.term.pid;
      this.typing = typeInto(this.term);
      hear(this.term, (data) => this.print('out', data));
      this.term.onExit(({ exitCode, signal }) => this.finish(exitCode, signal || null));
      return;
    }
    this.out = new OutputBuffer(PIPE_KEEPS);
    this.err = new OutputBuffer(ERRORS_KEEP);
    // A group of its own, so that what it starts can be ended with it.
    this.child = spawn(clean.file, clean.args, { cwd, env: clean.env, stdio: 'pipe', detached: true });
    this.pid = this.child.pid;
    this.child.on('error', (error) => { this.failure ??= error; });
    this.child.stdin.on('error', () => undefined); // It has ended, and its end says so.
    this.child.stdout.on('data', (data: Buffer) => this.print('out', data));
    this.child.stderr.on('data', (data: Buffer) => this.print('err', data));
    const finish = (code: number | null, signal: NodeJS.Signals | null) => this.finish(code, signal && constants.signals[signal]);
    this.child.once('close', finish);
    this.child.once('exit', (code, signal) => setTimeout(finish, LAST_WORDS_MS, code, signal).unref());
  }

  /** Waits until the program runs, or has ended already. Throws when it could not be started. */
  async running(): Promise<number> {
    while (this.pid === undefined && !this.failure) await delay(1);
    if (this.pid === undefined) throw this.failure!;
    while (!this.ended && isStarting(this.pid)) await delay(10);
    return this.pid;
  }

  /** Gives it input. False: it does not read, and these bytes were not given to it. */
  type(offset: number, data: Buffer): boolean {
    // Bytes that come a second time, after a break in the connection, are not typed twice.
    const fresh = data.subarray(Math.max(0, this.typed - offset));
    this.typed = Math.max(this.typed, offset + data.length);
    if (this.ended || fresh.length === 0) return true;
    const unread = this.typing?.left ?? this.child!.stdin.writableLength;
    if (unread + fresh.length > (this.typing ? TERMINAL_WAITS : PIPE_WAITS)) return false;
    (this.typing ?? this.child!.stdin).write(fresh);
    return true;
  }

  close(): void {
    this.child?.stdin.end();
  }

  resize(cols: number, rows: number): void {
    if (!this.term || this.ended) return;
    const now = { at: this.out.totalBytes, cols: size(cols, 80), rows: size(rows, 24) };
    this.term.resize(now.cols, now.rows);
    if (this.sizes.at(-1)?.at === now.at) this.sizes.pop();
    this.sizes.push(now);
    if (this.sizes.length > MOST_SIZES) this.sizes.splice(1, 1);
  }

  signal(name: string, group = false): void {
    // What is left of its group can be ended after it. Its own number may be another program's by then.
    if (this.pid === undefined || (this.ended && !group)) return;
    if (name === 'SIGKILL' && !this.ended) this.leaving = this.killedHere = true;
    try {
      process.kill(group ? -this.pid : this.pid, name as NodeJS.Signals);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }

  /** Hangs up, and does not ask twice. One that has become somebody else (`exec sudo`) may not be signalled, and goes with its group. */
  end(): void {
    if (this.leaving || this.ended) return;
    this.leaving = true;
    const say = (name: string) => { try { this.signal(name); return true; } catch { return false; } };
    setTimeout(() => { if (!say('SIGKILL')) this.group?.kill(); }, ASKED_FOR_MS).unref();
    say(this.term ? 'SIGHUP' : 'SIGTERM');
  }

  setMark(at: number, note: string): void {
    this.mark = { at, note };
    while (this.sizes.length > 1 && this.sizes[1]!.at <= at) this.sizes.shift();
    if (this.child) this.out.discardBefore(at);
  }

  held(): Held {
    const { id, epoch, tag, how } = this.start;
    const kept = (buffer: OutputBuffer) => ({ from: buffer.startOffset, to: buffer.totalBytes });
    return {
      id, epoch, tag, how, pid: this.pid ?? 0, startedAt: this.startedAt, typed: this.typed,
      out: kept(this.out), err: this.err && kept(this.err), sizes: this.sizes, mark: this.mark?.at ?? null,
      memoryKills: this.countKills(), leaving: this.leaving, ended: this.ended,
    };
  }

  /** Counted while it lives. Its group goes with it, and the last count stays. */
  private countKills(): number | null {
    if (this.group && !this.ended) this.memoryKills = this.group.memoryKills();
    return this.memoryKills;
  }

  private print(stream: 'out' | 'err', data: Buffer): void {
    const buffer = this[stream]!;
    const offset = buffer.totalBytes;
    buffer.append(data);
    this.hears.output(this, stream, offset, data);
  }

  private finish(code: number | null, signal: number | null): void {
    if (this.ended || this.pid === undefined) return;
    // The kernel ends a program with SIGKILL when memory runs out. So does whoever says `kill -9`.
    const killed = signal === constants.signals.SIGKILL && !this.killedHere, kills = this.countKills();
    this.ended = { code, signal, at: new Date().toISOString(), outOfMemory: !killed ? false : kills === null ? null : kills > 0 };
    this.hears.ended(this);
    this.go();
    if (this.start.endsGroup) this.signal('SIGKILL', true);
  }
}
