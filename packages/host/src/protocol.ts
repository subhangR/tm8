/**
 * How tm8 and a host speak: over one socket, in frames of `length, kind, body`.
 *
 *   length  4 bytes: how much follows
 *   kind    1 byte
 *   body    LAST:  a message in JSON, or the last part of one
 *           PART:  a part of a message, and more of it follows
 *           BYTES: 1 byte with the length of a key, the key, 1 byte for the stream, 6 bytes for the
 *                  offset, then the bytes themselves
 *
 * No frame is over 256 KB: the line to another machine carries 1 MB at most in one (`events/ws-frame.ts`).
 * tm8 and the host both use this file. The host loads nothing else of tm8, so it depends on nothing.
 */

/** The protocol of this host, and the number in the name of its service: `tm8-host@prod-1`. */
export const PROTOCOL = 1;
/** The protocols that the tm8 of this commit can speak. Empty until it uses a host. `deploy.sh` reads both from package.json. */
export const TM8_SPEAKS: readonly number[] = [];

export const MAX_FRAME = 256 * 1024;
/** A message of more than this is a mistake. The largest is `hello`, with a tag for each program. */
const MAX_MESSAGE = 16 * 1024 * 1024;

const LAST = 1, PART = 2, BYTES = 3;
const STREAMS = ['in', 'out', 'err'] as const;
/** `in` is what tm8 types or writes. A terminal has no `err`. */
export type Stream = (typeof STREAMS)[number];

/** Which bytes of a stream are kept: from the first to the one after the last. */
export interface Kept { from: number; to: number }
export interface End {
  code: number | null;
  signal: number | null;
  /** Whether the kernel ended it for memory. Null: this host cannot tell. */
  outOfMemory: boolean | null;
  at: string;
}

/** A program as the host tells of it: one that lives, or one that has ended and is not `noted` yet. */
export interface Held {
  /** What tm8 calls it (`work_sessions.entity_id`). Two programs may have had the same one after another. */
  id: string;
  /** This one program. tm8 chooses it, and every message names a program by it. */
  epoch: string;
  tag: unknown;
  how: 'terminal' | 'pipes';
  pid: number;
  startedAt: string;
  /** How many bytes of input have arrived, so that nothing is typed twice after a break. */
  typed: number;
  out: Kept;
  err: Kept | null;
  /** The sizes a terminal had, each from an offset of its output on. */
  sizes: Array<{ at: number; cols: number; rows: number }>;
  /** The offset of the newest `mark`. */
  mark: number | null;
  /** How often the kernel has ended something of it for memory, itself or what it started. Null: this host cannot tell. */
  memoryKills: number | null;
  /** It was told to end. Whoever was to start after it with the same `id` has not begun. */
  leaving: boolean;
  ended: End | null;
}

export interface Start {
  id: string;
  epoch: string;
  /** Up to 4 KB of JSON that tm8 gets back: what this is, and whose. */
  tag: unknown;
  how: 'terminal' | 'pipes';
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols?: number;
  rows?: number;
  /** Bytes of memory for it and everything it starts. */
  memory?: number;
  /** How many processes and threads it and everything it starts may be. */
  processes?: number;
  /** What it leaves running is ended this long after the last end of its `id`. Without it, that is left alone. */
  leftoversMs?: number;
  /** What it leaves in its own process group ends with it. */
  endsGroup?: boolean;
  /** It ends with the tm8 that started it. */
  bound?: boolean;
}

/** What the host does of `node:fs/promises` by name, with the arguments as they are there. */
export const FILE_CALLS = ['access', 'chmod', 'copyFile', 'lstat', 'mkdir', 'mkdtemp', 'readdir', 'readlink', 'realpath',
  'rename', 'rm', 'stat', 'statfs', 'symlink', 'unlink', 'utimes'] as const;
export type FileKind = 'file' | 'folder' | 'link' | 'other';
export interface FileStat {
  kind: FileKind; size: number; mode: number; uid: number; gid: number; dev: number; ino: number; nlink: number;
  atimeMs: number; mtimeMs: number; ctimeMs: number; birthtimeMs: number;
}

/**
 * Files and commands. The bytes of an answer come just before it, and those of a question just after it,
 * under the key `#<rid>`. A file is named by its path, or by the number of one that is open. `flags` are
 * those of `open` on Linux (`fs.constants`).
 */
export type ToHands =
  | { t: 'file'; rid: number; name: (typeof FILE_CALLS)[number]; args: unknown[] }
  /** Up to 4 MB from `from` on. If there is more, the file stays open and the answer gives its number. */
  | { t: 'read'; rid: number; file: string | number; from?: number; length?: number; flags?: number }
  /** `bytes` say how many follow. With `more` the file stays open, and the next ones go behind these. */
  | { t: 'write'; rid: number; file: string | number; bytes: number; flags?: number; mode?: number; more?: boolean }
  | { t: 'shut'; rid: number; file: number }
  /** Runs a command to its end, without a shell. `input` says how many bytes follow for it. */
  | { t: 'run'; rid: number; file: string; args: string[]; cwd?: string; env: Record<string, string>; input?: number; timeoutMs: number; maxBytes: number }
  /** tm8 does not need the command of this `rid` any more. It is ended, and its own answer says so. */
  | { t: 'cancel'; rid: number };

/** `rid` marks a question: the answer carries the same number. */
export type ToHost =
  | ToHands
  /**
   * The first word. Without `boot` it is a guest, who only looks. The last tm8 to come has the host, and one that has
   * lost it to another does not get it back: it is told `taken`. `drain`: a newer host stands beside this one, which
   * takes everybody new. `server` is whose agents these are (`work_sessions.node_id`). While a host holds any, it
   * refuses every other server: to that one they would all be unknown, and it would end them.
   */
  | { t: 'hello'; protocol: number; boot?: string; server?: string; drain?: boolean }
  | ({ t: 'start'; rid: number } & Start)
  | { t: 'resize'; epoch: string; cols: number; rows: number }
  /** To the program, or to its whole group. */
  | { t: 'signal'; epoch: string; signal: string; group?: boolean }
  /** Hang up, and after ten seconds no more asking. A `start` for the same `id` waits for that. */
  | { t: 'end'; epoch: string }
  /** No more input. */
  | { t: 'close'; epoch: string }
  /** The kept output from an offset on. What comes after it then comes by itself. */
  | { t: 'output'; rid: number; epoch: string; stream: 'out' | 'err'; from: number }
  /** What tm8 knows of the output before `at`: a picture of the terminal, or its notes on a chat. The newest one counts. */
  | { t: 'mark'; epoch: string; at: number; note: string }
  | { t: 'note'; rid: number; epoch: string }
  /** tm8 has written down how it ended. The host forgets it. */
  | { t: 'noted'; epoch: string }
  /** Is it still there? */
  | { t: 'ping'; rid: number };

export type FromHost =
  | {
      t: 'hello'; protocol: number; version: string; boot: string;
      /** What a program here finds around it. Never an environment. */
      user: string; uid: number; home: string; shell: string; path: string; language: string;
      draining: boolean;
      /** Whether a tm8 has the host. */
      tm8: boolean;
      programs: Held[];
      /** How many ended programs have left something running. */
      left: number;
    }
  /** The program runs. `reused`: the host had it already, perhaps under another epoch. */
  | { t: 'started'; rid: number; epoch: string; pid: number; reused: boolean }
  /** The bytes came just before this. `live`: from here on they come by themselves. If not, ask again from `to`. */
  | { t: 'output'; rid: number; from: number; to: number; live: boolean }
  | { t: 'note'; rid: number; at: number | null; note: string }
  | { t: 'pong'; rid: number }
  /** What the call gave. `stat` and `lstat` give a FileStat, and entries of a folder their kind. */
  | { t: 'file'; rid: number; result: unknown }
  | { t: 'read'; rid: number; file: number | null; stat: FileStat; from: number; to: number }
  | { t: 'wrote'; rid: number; file: number | null }
  /** `stopped`: it took too long, it said too much, or nobody needs it any more. */
  | { t: 'ran'; rid: number; code: number | null; signal: number | null; stopped: 'time' | 'size' | 'cancel' | null }
  | { t: 'ended'; program: Held }
  /** tm8 does not read fast enough. This stream has stopped: ask again from your offset. */
  | { t: 'behind'; epoch: string; stream: 'out' | 'err' }
  /** The program does not read its input, and these bytes were not given to it. */
  | { t: 'refused'; epoch: string; at: number; bytes: number }
  /** Another tm8 has the host now. */
  | { t: 'taken'; boot: string }
  | { t: 'error'; rid: number | null; code: string; message: string };

export interface Bytes { key: string; stream: Stream; offset: number; data: Buffer }
export type Frame<Message> = { message: Message; bytes?: undefined } | { bytes: Bytes; message?: undefined };

function frame(kind: number, ...body: Buffer[]): Buffer {
  const length = body.reduce((sum, part) => sum + part.length, 1);
  const head = Buffer.allocUnsafe(5);
  head.writeUInt32BE(length, 0);
  head[4] = kind;
  return Buffer.concat([head, ...body], 4 + length);
}

export function encodeMessage(message: ToHost | FromHost): Buffer {
  const json = Buffer.from(JSON.stringify(message), 'utf8');
  if (json.length > MAX_MESSAGE) throw new RangeError(`A message of ${String(json.length)} bytes`);
  const frames: Buffer[] = [];
  let at = 0;
  for (; json.length - at > MAX_FRAME - 5; at += MAX_FRAME - 5) frames.push(frame(PART, json.subarray(at, at + MAX_FRAME - 5)));
  frames.push(frame(LAST, json.subarray(at)));
  return frames.length === 1 ? frames[0]! : Buffer.concat(frames);
}

export function encodeBytes(key: string, stream: Stream, offset: number, data: Buffer): Buffer {
  const name = Buffer.from(key, 'utf8');
  if (name.length > 255) throw new RangeError(`A key of ${String(name.length)} bytes`);
  const room = MAX_FRAME - 5 - 8 - name.length;
  const frames: Buffer[] = [];
  for (let at = 0; at < data.length; at += room) {
    const head = Buffer.allocUnsafe(8 + name.length);
    head[0] = name.length;
    name.copy(head, 1);
    head[1 + name.length] = STREAMS.indexOf(stream);
    head.writeUIntBE(offset + at, 2 + name.length, 6);
    frames.push(frame(BYTES, head, data.subarray(at, at + room)));
  }
  return frames.length === 1 ? frames[0]! : Buffer.concat(frames);
}

/** Puts frames together again, however they were cut on the way. */
export class FrameReader<Message> {
  private chunks: Buffer[] = [];
  private length = 0;
  private parts: Buffer[] = [];

  /**
   * What is whole now. It throws at anything that is no frame, and the connection is of no use from then on. What a
   * message says is not looked at here (check.ts).
   */
  push(chunk: Buffer): Array<Frame<Message>> {
    this.chunks.push(chunk);
    this.length += chunk.length;
    const frames: Array<Frame<Message>> = [];
    while (this.length >= 4) {
      if (this.chunks[0]!.length < 4) this.join();
      const size = this.chunks[0]!.readUInt32BE(0);
      if (size < 1 || size > MAX_FRAME - 4) throw new Error(`A frame of ${String(size)} bytes`);
      if (this.length < 4 + size) break;
      const all = this.join();
      const read = this.read(all[4]!, all.subarray(5, 4 + size));
      if (read) frames.push(read);
      this.length -= 4 + size;
      this.chunks = this.length > 0 ? [all.subarray(4 + size)] : [];
    }
    return frames;
  }

  private join(): Buffer {
    if (this.chunks.length > 1) this.chunks = [Buffer.concat(this.chunks, this.length)];
    return this.chunks[0]!;
  }

  private read(kind: number, body: Buffer): Frame<Message> | null {
    if (kind === BYTES) {
      const end = 1 + (body[0] ?? 0);
      const stream = STREAMS[body[end] ?? -1];
      if (stream === undefined || body.length < end + 7) throw new Error('A frame of bytes without its head');
      // A copy: whoever keeps the bytes would otherwise keep everything that was read with them.
      return { bytes: { key: body.toString('utf8', 1, end), stream, offset: body.readUIntBE(end + 1, 6), data: Buffer.from(body.subarray(end + 7)) } };
    }
    if (kind !== LAST && kind !== PART) throw new Error(`A frame of kind ${String(kind)}`);
    this.parts.push(Buffer.from(body));
    if (this.parts.length * MAX_FRAME > MAX_MESSAGE + MAX_FRAME) throw new Error('A message without an end');
    if (kind === PART) return null;
    let message: unknown;
    // The words of JSON.parse show a piece of what it was given, and somebody logs them.
    try { message = JSON.parse(Buffer.concat(this.parts).toString('utf8')); } catch { throw new Error('A message that is no JSON'); }
    this.parts = [];
    return { message: (typeof message === 'object' && message !== null ? message : {}) as Message };
  }
}
