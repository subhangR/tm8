/**
 * Files and commands, done with the rights of the host: tm8 asks, and the kernel decides. A link that
 * leads somewhere else is followed by whoever may go there, and that is not tm8.
 *
 * It is a process of its own beside the host (`main.js --hands`), for two reasons. It holds no terminal,
 * so what it runs needs no clean start, and git is there at once. And whatever goes wrong with a file or
 * a command, no agent notices. It speaks the frames of protocol.ts over its input and output.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Dirent, Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { constants } from 'node:os';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { encodeBytes, encodeMessage, FrameReader, type FileKind, type FileStat, type FromHost, type ToHands } from './protocol.js';

const { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC, O_NONBLOCK } = fs.constants;
const MB = 1024 * 1024;
/** One answer to `read`. The rest of a larger file is asked for piece by piece, from the same open file. */
const MOST_READ = 4 * MB;
/** What a command may take in or give out, and how long it may run, whatever tm8 asks for. */
const MOST_BYTES = 64 * MB, MOST_MS = 10 * 60_000;
/** A command that was told to stop and does not is ended after this time. */
const KILL_AFTER_MS = 2_000;

type Ask<T extends ToHands['t']> = Extract<ToHands, { t: T }>;
const wrong = (code: string, message: string) => Object.assign(new Error(message), { code });

const kind = (entry: Stats | Dirent): FileKind =>
  entry.isFile() ? 'file' : entry.isDirectory() ? 'folder' : entry.isSymbolicLink() ? 'link' : 'other';
const plain = (stat: Stats): FileStat => ({
  kind: kind(stat), size: stat.size, mode: stat.mode, uid: stat.uid, gid: stat.gid, dev: stat.dev, ino: stat.ino, nlink: stat.nlink,
  atimeMs: stat.atimeMs, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, birthtimeMs: stat.birthtimeMs,
});

class Hands {
  private readonly files = new Map<number, fs.FileHandle>();
  private numbers = 0;
  private readonly commands = new Set<ChildProcess>();
  /** By the `rid` that asked for it: how to stop a command that nobody needs any more. */
  private readonly cancels = new Map<number, () => void>();
  /** Who gets the bytes that follow a question. */
  private readonly arriving = new Map<string, (data: Buffer) => void>();

  constructor(private readonly output: Writable) {}

  async answer(ask: ToHands): Promise<void> {
    if (ask.t === 'cancel') return this.cancels.get(ask.rid)?.();
    try {
      this.output.write(encodeMessage(await this.work(ask)));
    } catch (error) {
      const { code = 'failed', message } = error as NodeJS.ErrnoException;
      this.output.write(encodeMessage({ t: 'error', rid: ask.rid, code, message }));
    }
  }

  arrive(key: string, data: Buffer): void {
    this.arriving.get(key)?.(data);
  }

  /** Whoever asked is gone. What still runs for him is called off. It settles when all of that has ended. */
  async end(): Promise<void> {
    for (const cancel of this.cancels.values()) cancel();
    while (this.commands.size > 0) await delay(20);
  }

  private work(ask: Exclude<ToHands, { t: 'cancel' }>): Promise<FromHost> {
    const key = `#${String(ask.rid)}`;
    switch (ask.t) {
      case 'file': return this.file(ask);
      case 'read': return this.read(ask, key);
      case 'write': return this.write(ask, key);
      case 'shut': return this.shut(ask.file).then(() => ({ t: 'file', rid: ask.rid, result: null }));
      case 'run': return this.run(ask, key);
    }
  }

  private async file({ rid, name, args }: Ask<'file'>): Promise<FromHost> {
    let result = await (fs[name] as (...all: unknown[]) => Promise<unknown>)(...args);
    if (name === 'stat' || name === 'lstat') result = plain(result as Stats);
    if (name === 'readdir') {
      result = (result as Array<string | Dirent>).map((entry) =>
        typeof entry === 'string' ? entry : { name: entry.name, parentPath: entry.parentPath, kind: kind(entry) });
    }
    return { t: 'file', rid, result: result ?? null };
  }

  private async read({ rid, file, from = 0, length = Infinity, flags = O_RDONLY }: Ask<'read'>, key: string): Promise<FromHost> {
    const { number, handle } = await this.open(file, flags);
    let more = false;
    try {
      const stat = await handle.stat();
      // Files that the kernel makes up while one reads, as in /proc, say that they have no size.
      const data = Buffer.allocUnsafe(Math.min(length, MOST_READ, Math.max(stat.size - from, 64 * 1024)));
      let got = 0;
      for (let step = -1; step !== 0 && got < data.length; got += step) step = (await handle.read(data, got, data.length - got, from + got)).bytesRead;
      more = got < length && from + got < stat.size;
      await this.give(key, 'out', data.subarray(0, got));
      return { t: 'read', rid, file: more ? number : null, stat: plain(stat), from, to: from + got };
    } finally {
      if (!more) await this.shut(number);
    }
  }

  private async write({ rid, file, bytes, flags = O_WRONLY | O_CREAT | O_TRUNC, mode, more = false }: Ask<'write'>, key: string): Promise<FromHost> {
    const data = await this.take(key, bytes);
    const { number, handle } = await this.open(file, flags, mode);
    let keep = false;
    try {
      await handle.writeFile(data);
      keep = more;
      return { t: 'wrote', rid, file: keep ? number : null };
    } finally {
      if (!keep) await this.shut(number);
    }
  }

  private async run({ rid, file, args, cwd, env, input = 0, timeoutMs, maxBytes }: Ask<'run'>, key: string): Promise<FromHost> {
    if (input > MOST_BYTES) throw wrong('E2BIG', 'This is too much for a command to take in');
    const command = spawn(file, args, { cwd, env, stdio: 'pipe', detached: true });
    this.commands.add(command);
    const said = { out: [] as Buffer[], err: [] as Buffer[] };
    let room = Math.min(maxBytes, MOST_BYTES), stopped: 'time' | 'size' | 'cancel' | null = null;
    const stop = (why: 'time' | 'size' | 'cancel') => {
      if (stopped) return;
      stopped = why;
      this.signal(command, 'SIGTERM');
      setTimeout(() => this.signal(command, 'SIGKILL'), KILL_AFTER_MS).unref();
    };
    this.cancels.set(rid, () => { stop('cancel'); });
    const time = setTimeout(stop, Math.min(timeoutMs, MOST_MS), 'time');
    for (const [stream, name] of [[command.stdout, 'out'], [command.stderr, 'err']] as const) {
      stream.on('data', (data: Buffer) => {
        said[name].push(data.subarray(0, room));
        if (data.length > room) stop('size');
        room = Math.max(0, room - data.length);
      });
    }
    command.stdin.on('error', () => undefined); // It did not want to read everything, and its end says why.
    this.follow(key, input, (data) => { command.stdin.write(data); }, () => { command.stdin.end(); });
    try {
      const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
        command.once('error', reject);
        command.once('close', (...end) => { resolve(end); });
      });
      await this.give(key, 'out', Buffer.concat(said.out));
      await this.give(key, 'err', Buffer.concat(said.err));
      return { t: 'ran', rid, code, signal: signal && constants.signals[signal], stopped };
    } finally {
      clearTimeout(time);
      this.cancels.delete(rid);
      this.arriving.delete(key);
      this.commands.delete(command);
    }
  }

  private signal(command: ChildProcess, signal: NodeJS.Signals): void {
    if (command.pid === undefined || !this.commands.has(command)) return;
    try { process.kill(-command.pid, signal); } catch { /* It has ended. */ }
  }

  private async open(file: string | number, flags: number, mode?: number): Promise<{ number: number; handle: fs.FileHandle }> {
    if (typeof file === 'number') {
      const handle = this.files.get(file);
      if (!handle) throw wrong('EBADF', 'This file is not open');
      return { number: file, handle };
    }
    // Without waiting: a pipe in place of a file would hold one of the few threads until somebody writes to it.
    const handle = await fs.open(file, flags | O_NONBLOCK, mode);
    this.files.set(this.numbers += 1, handle);
    return { number: this.numbers, handle };
  }

  private async shut(number: number): Promise<void> {
    const handle = this.files.get(number);
    this.files.delete(number);
    await handle?.close();
  }

  /** Hears the bytes that follow a question, `length` of them, and then their end. */
  private follow(key: string, length: number, each: (data: Buffer) => void, end: () => void): void {
    let missing = length;
    if (missing === 0) return end();
    this.arriving.set(key, (data) => {
      each(data);
      missing -= data.length;
      if (missing > 0) return;
      this.arriving.delete(key);
      end();
    });
  }

  private take(key: string, length: number): Promise<Buffer> {
    if (length > MOST_BYTES) throw wrong('E2BIG', 'This is too much to write at once');
    const parts: Buffer[] = [];
    return new Promise((resolve) => { this.follow(key, length, (data) => { parts.push(data); }, () => { resolve(Buffer.concat(parts)); }); });
  }

  /** Gives bytes no faster than they are taken. */
  private async give(key: string, stream: 'out' | 'err', data: Buffer): Promise<void> {
    for (let at = 0; at < data.length; at += MB) {
      if (!this.output.write(encodeBytes(key, stream, at, data.subarray(at, at + MB)))) await once(this.output, 'drain');
    }
  }
}

/** The host has looked at every question before it comes here (check.ts). */
export function serveHands(input: Readable, output: Writable): void {
  process.title = 'tm8-host-hands';
  const hands = new Hands(output);
  const frames = new FrameReader<ToHands>();
  input.on('data', (chunk: Buffer) => {
    for (const { message, bytes } of frames.push(chunk)) {
      if (bytes) hands.arrive(bytes.key, bytes.data);
      else void hands.answer(message);
    }
  });
  input.once('end', () => void hands.end().then(() => process.exit(0)));
}
