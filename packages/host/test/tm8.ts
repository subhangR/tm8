// A host for tests, as a program of its own, and a tm8 that speaks to it by hand, so that it can also misbehave.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

import { encodeBytes, encodeMessage, FrameReader, PROTOCOL, type FromHost, type Held, type Start, type ToHost } from '../src/protocol.js';

/** The program that is deployed. `tsc -b` makes it. */
export const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

export const soon = <T>(look: () => T | Promise<T>, timeout = 20_000) => vi.waitFor(look, { timeout, interval: 10 });
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** What a process holds besides its input, output and errors. */
export const holds = (pid: number) => readdirSync(`/proc/${String(pid)}/fd`).filter((fd) => Number(fd) > 2)
  .map((fd) => readlinkSync(`/proc/${String(pid)}/fd/${fd}`));

export class HostProcess {
  readonly dir = mkdtempSync(join(tmpdir(), 'tm8-host-'));
  readonly socket: string;
  readonly env = { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: this.dir, SHELL: '/bin/sh', LANG: 'C.UTF-8' };
  readonly process: ChildProcess;
  log = '';

  /** With the socket of a host that is gone, it is the one that comes after it. */
  constructor(socket?: string) {
    this.socket = socket ?? join(this.dir, 'host.sock');
    this.process = spawn(process.execPath, [MAIN, '--listen', this.socket], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [this.process.stdout!, this.process.stderr!]) stream.on('data', (chunk: Buffer) => { this.log += chunk.toString(); });
  }

  async tm8(boot: string | undefined = randomUUID()): Promise<Tm8> {
    await soon(() => { if (!this.log.includes('is ready')) throw new Error(this.log || 'The host is not there yet'); });
    return Tm8.connect(this.socket, boot);
  }

  end(): void {
    this.process.kill('SIGKILL');
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

type Said<T extends FromHost['t']> = Extract<FromHost, { t: T }>;
type Question = Extract<ToHost, { rid: number }>;
type Unnumbered<M> = M extends unknown ? Omit<M, 'rid'> : never;

export class Tm8 {
  readonly heard: FromHost[] = [];
  /** What came of each stream, by `<epoch> <stream>`: where it began, and the bytes. */
  readonly came = new Map<string, { from: number; bytes: Buffer }>();
  private readonly frames = new FrameReader<FromHost>();
  private rids = 0;

  private constructor(readonly socket: Socket) {
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      for (const { message, bytes } of this.frames.push(chunk)) {
        if (message) this.heard.push(message);
        else {
          const key = `${bytes!.key} ${bytes!.stream}`, had = this.came.get(key);
          if (!had) this.came.set(key, { from: bytes!.offset, bytes: bytes!.data });
          // Every byte comes once: the next one begins where the last one ended.
          else if (had.from + had.bytes.length !== bytes!.offset) throw new Error(`${key}: ${String(bytes!.offset)} after ${String(had.from + had.bytes.length)}`);
          else had.bytes = Buffer.concat([had.bytes, bytes!.data]);
        }
      }
    });
  }

  /** Without `boot` it is a guest. `more` is what it says otherwise in its first word, or wrong. */
  static async connect(path: string, boot?: string, more: object = {}): Promise<Tm8> {
    const tm8 = new Tm8(connect(path));
    tm8.say({ t: 'hello', protocol: PROTOCOL, ...(boot === undefined ? {} : { boot, server: 'prod', drain: false }), ...more });
    await soon(() => { if (tm8.heard.length === 0) throw new Error('No answer'); });
    return tm8;
  }

  get hello(): Said<'hello'> { return this.heard[0] as Said<'hello'>; }
  said<T extends FromHost['t']>(t: T): Array<Said<T>> { return this.heard.filter((message): message is Said<T> => message.t === t); }
  say(message: ToHost): void { this.socket.write(encodeMessage(message)); }
  type(epoch: string, text: string | Buffer, offset: number): void { this.socket.write(encodeBytes(epoch, 'in', offset, Buffer.from(text))); }
  text(epoch: string, stream: 'out' | 'err' = 'out'): string { return this.came.get(`${epoch} ${stream}`)?.bytes.toString() ?? ''; }

  /** Asks, and gives the answer: also when it is a refusal. */
  async ask<T extends Question['t']>(question: Unnumbered<Extract<Question, { t: T }>>): Promise<Said<T extends 'start' ? 'started' : T extends 'ping' ? 'pong' : T extends 'run' ? 'ran' : Extract<T, FromHost['t']>> | Said<'error'>> {
    const rid = this.rids += 1;
    this.say({ ...question, rid } as ToHost);
    return soon(() => {
      const answer = this.heard.find((message) => 'rid' in message && message.rid === rid);
      if (!answer) throw new Error(`No answer to ${question.t}`);
      return answer as never;
    }, 30_000);
  }

  /** Starts `sh -c <command>` and reads it from the beginning. */
  async start({ dir, env }: { dir: string; env: Record<string, string> }, command: string, more: Partial<Start> = {}): Promise<{ epoch: string; id: string; pid: number }> {
    const { epoch = randomUUID(), id = randomUUID() } = more;
    const answer = await this.ask({ t: 'start', id, epoch, tag: { kind: 'agent' }, how: 'terminal', file: '/bin/sh', args: ['-c', command], cwd: dir, env, ...more });
    if (answer.t !== 'started') throw new Error(answer.message);
    await this.read(epoch);
    return { epoch, id, pid: answer.pid };
  }

  /** Reads a stream on until it comes by itself. */
  async read(epoch: string, stream: 'out' | 'err' = 'out', from = 0): Promise<void> {
    for (let at = from; ;) {
      const answer = await this.ask({ t: 'output', epoch, stream, from: at });
      if (answer.t !== 'output') throw new Error(answer.message);
      if (answer.live) return;
      at = answer.to;
    }
  }

  async end(epoch: string, timeout?: number): Promise<Held> {
    return soon(() => {
      const ended = this.said('ended').find(({ program }) => program.epoch === epoch);
      if (!ended) throw new Error('It has not ended');
      return ended.program;
    }, timeout);
  }
}

/** Runs the program with an option, as a script would. */
export async function run(...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  const child = spawn(process.execPath, [MAIN, ...args], { env: {}, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { code, out, err };
}

export const file = (host: HostProcess, name: string) => readFileSync(join(host.dir, name), 'utf8');
