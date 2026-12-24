/**
 * Holds terminals and programs for tm8: it starts them, keeps what they printed last, and remembers
 * how they ended until tm8 has written it down. It knows nothing of tasks, people or models, and it
 * never waits for tm8. So it hardly ever has to change, and no restart of tm8 touches it.
 */
import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

import { isKnown, wrongWith } from './check.js';
import type { Group, Groups } from './groups.js';
import { Helper } from './helper.js';
import { ASKED_FOR_MS, Program } from './program.js';
import { encodeBytes, encodeMessage, FrameReader, PROTOCOL, type Bytes, type FromHost, type ToHost } from './protocol.js';

const MB = 1024 * 1024;
/** Who connects says who he is within this time. */
const HELLO_MS = 5_000;
/** tm8 has this much unread: from here on it asks for the rest when it is ready. */
const MOST_UNREAD = 4 * MB;
/** One answer to `output`. Whoever wants more asks again, so nothing piles up. */
const ANSWER = 1 * MB;
/** So long a tm8 may be away before the programs that end with it do so: a break is not an end. */
const BOUND_MS = 10_000;
/** A program that is told to end is gone by then, and one that is not will not go. */
const GONE_MS = ASKED_FOR_MS + 5_000;
const DAY_MS = 24 * 3600_000;

type StartMessage = Extract<ToHost, { t: 'start' }>;
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });

export class Host {
  private readonly boot = randomUUID();
  /** By epoch: those that live, and those whose end tm8 has not noted. */
  private readonly programs = new Map<string, Program>();
  /** Starts that wait until the former program of their id has gone, with what was said to the new one meanwhile. */
  private readonly waiting = new Map<string, Array<() => void>>();
  /** By id: what its ended programs have left running, and since when none of them lives. */
  private readonly left = new Map<string, { groups: Group[]; since: number; forMs: number; look?: NodeJS.Timeout }>();
  private tm8: Socket | null = null;
  /** The last tm8 to come, and those that have lost the host to another. None of these gets it back, however it lost its line. */
  private last: string | null = null;
  private readonly former = new Set<string>();
  /** Whose host this is, as long as its tm8 is here or anybody lives here. */
  private server = '';
  /** Does files and commands for this tm8. */
  private helper: Helper | null = null;
  /** Runs while no tm8 is here, and ends the programs that end with it. */
  private alone: NodeJS.Timeout | undefined;
  private draining = false;
  private stopping = false;

  constructor(private readonly version: string, private readonly groups: Groups | null, private readonly log: (line: string) => void) {}

  /** Someone has connected: a tm8, or a guest who only looks. */
  connect(socket: Socket): void {
    const frames = new FrameReader<ToHost>();
    const silent = setTimeout(() => socket.destroy(), HELLO_MS);
    let greeted = false;
    socket.on('error', () => undefined); // 'close' comes next.
    socket.on('close', () => { clearTimeout(silent); if (socket === this.tm8) this.tm8Left(); });
    socket.on('drain', () => { if (socket === this.tm8) this.catchUp(); });
    socket.on('data', (chunk) => {
      try {
        for (const { message, bytes } of frames.push(chunk)) {
          if (!greeted) {
            if (message?.t !== 'hello') throw new Error('It did not say who it is');
            greeted = true;
            clearTimeout(silent);
            this.greet(socket, message);
          } else if (socket !== this.tm8) continue; // A guest has nothing to say here, nor has a former tm8.
          else if (bytes) this.type(bytes);
          else this.hear(message);
        }
      } catch (error) {
        this.log(`a connection was closed: ${(error as Error).message}`);
        socket.destroy();
      }
    });
  }

  /**
   * Ends everybody: all are asked at once, and then it waits once. It tells of no end from here on,
   * because tm8 would take it for the program's own. tm8 meets the next host instead, and brings back
   * whoever went down with this one.
   */
  async stop(): Promise<void> {
    this.stopping = true;
    this.tm8?.end();
    const living = this.living();
    this.log(`stopping, with ${String(living.length)} programs`);
    for (const program of living) program.end();
    await Promise.race([Promise.all([this.helper?.end(), ...living.map((program) => program.gone)]), delay(GONE_MS)]);
  }

  private greet(socket: Socket, hello: Extract<ToHost, { t: 'hello' }>): void {
    const { protocol, boot, server = '', drain = false } = hello;
    const no = (code: string, message: string) => { socket.end(encodeMessage({ t: 'error', rid: null, code, message })); };
    if (protocol !== PROTOCOL) return no('protocol', `This host speaks protocol ${String(PROTOCOL)}.`);
    const wrong = wrongWith(hello);
    if (wrong !== null) return no('wrong', wrong);
    if (boot !== undefined && !this.stopping) {
      if (this.former.has(boot)) return void socket.end(encodeMessage({ t: 'taken', boot: this.last! }));
      if (server !== this.server && (this.tm8 !== null || this.programs.size + this.left.size > 0)) {
        this.log(`another tm8 (${server}) was refused`);
        return no('server', `This host works for another tm8 (${this.server}).`);
      }
      this.server = server;
      if (this.last !== null && this.last !== boot) this.former.add(this.last);
      this.last = boot;
      if (this.tm8) {
        this.say({ t: 'taken', boot });
        this.tm8.end();
        this.quiet();
      }
      clearTimeout(this.alone);
      this.tm8 = socket;
      this.helper = new Helper(socket, this.log);
      this.draining = drain;
      this.log(`tm8 is here (${boot})${drain ? ', and nobody new comes to this host' : ''}`);
    }
    const { username, uid, shell } = userInfo();
    for (const id of [...this.left.keys()]) this.lookAfterLeft(id);
    socket.write(encodeMessage({
      t: 'hello', protocol: PROTOCOL, version: this.version, boot: this.boot,
      user: username, uid, home: homedir(), shell: shell ?? '/bin/sh', path: process.env['PATH'] ?? '', language: process.env['LANG'] ?? '',
      draining: this.draining, tm8: this.tm8 !== null, programs: [...this.programs.values()].map((program) => program.held()),
      left: [...this.left.values()].reduce((sum, { groups }) => sum + groups.length, 0),
    }));
  }

  private tm8Left(): void {
    this.tm8 = null;
    this.quiet();
    this.log('tm8 is gone');
    this.alone = setTimeout(() => {
      for (const program of this.living()) if (program.start.bound) program.end();
    }, BOUND_MS).unref();
  }

  /** Nothing goes to the tm8 that was here. The next one asks for what it wants, also for a start that still waits. */
  private quiet(): void {
    void this.helper?.end();
    this.helper = null;
    this.waiting.clear();
    for (const program of this.programs.values()) {
      program.live.clear();
      program.behind.clear();
    }
  }

  private living(id?: string): Program[] {
    return [...this.programs.values()].filter((program) => !program.ended && (id === undefined || program.start.id === id));
  }

  private say(message: FromHost): void {
    this.tm8?.write(encodeMessage(message));
  }

  /** To tm8 in words. They can show what was asked for, a prompt or a value of an environment, so the journal gets the code only. */
  private sayError(message: { t: string; rid?: unknown }, { code = 'failed', message: text }: NodeJS.ErrnoException): void {
    this.log(`${isKnown(message) ? message.t : 'something it does not know'} was refused: ${code}`);
    this.say({ t: 'error', rid: typeof message.rid === 'number' ? message.rid : null, code, message: text });
  }

  private hear(message: ToHost): void {
    try {
      // The first word comes once, and has been heard.
      if (!isKnown(message) || message.t === 'hello') throw refuse('unknown', `This host does not know '${(message as { t: string }).t}'.`);
      const wrong = wrongWith(message);
      if (wrong !== null) throw refuse('wrong', wrong);
      const waiting = 'epoch' in message ? this.waiting.get(message.epoch) : undefined;
      if (waiting) waiting.push(() => this.hear(message));
      else this.obey(message);
    } catch (error) {
      this.sayError(message, error as NodeJS.ErrnoException);
    }
  }

  private obey(message: Exclude<ToHost, { t: 'hello' }>): void {
    // It can go at any moment. So whoever only tells it something need not know that it has.
    const program = 'epoch' in message ? this.programs.get(message.epoch) : undefined;
    switch (message.t) {
      case 'start': return this.start(message);
      case 'resize': return program?.resize(message.cols, message.rows);
      case 'signal': return program?.signal(message.signal, message.group);
      case 'end': return program?.end();
      case 'close': return program?.close();
      case 'output': return this.output(message);
      case 'mark': return program?.setMark(message.at, message.note);
      case 'note': {
        const { mark } = this.program(message.epoch);
        return this.say({ t: 'note', rid: message.rid, at: mark?.at ?? null, note: mark?.note ?? '' });
      }
      case 'noted': return void (program?.ended && this.programs.delete(message.epoch));
      case 'ping': return this.say({ t: 'pong', rid: message.rid });
      case 'file': case 'read': case 'write': case 'shut': case 'run': case 'cancel': return this.helper!.ask(message);
    }
  }

  private program(epoch: string): Program {
    const program = this.programs.get(epoch);
    if (!program) throw refuse('gone', 'This host has no such program.');
    return program;
  }

  /** Never two of one agent: whoever is here already is the answer, and one that is leaving goes first. */
  private start(message: StartMessage): void {
    const { id, epoch } = message;
    const same = this.living(id);
    const here = this.programs.get(epoch) ?? same.find((program) => !program.leaving);
    if (here) return this.answer(message, here, true);
    if (this.draining || this.stopping) throw refuse('draining', 'This host takes nobody new.');
    if (same.length === 0) return this.begin(message);

    const said: Array<() => void> = [];
    this.waiting.set(epoch, said);
    void Promise.race([Promise.all(same.map((program) => program.gone)), delay(GONE_MS)]).then(() => {
      // The tm8 that asked has gone since then, or has come again and asks anew.
      if (this.waiting.get(epoch) !== said) return;
      this.waiting.delete(epoch);
      try {
        if (same.some((program) => !program.ended)) throw refuse('former', 'The former program of this agent does not end.');
        // From the beginning: somebody else may have begun meanwhile.
        this.start(message);
      } catch (error) {
        this.sayError(message, error as NodeJS.ErrnoException);
      }
      for (const again of said) again();
    });
  }

  private begin(message: StartMessage): void {
    const { t: _t, rid: _rid, ...start } = message;
    if (this.groups?.isFull()) throw refuse('full', 'There is no room for another program: together they have as many processes as this server allows. End one that nobody needs, and try again.');
    let group: Group | null = null;
    try {
      group = this.groups?.make(start.id, start) ?? null;
    } catch (error) {
      const { code = 'unknown' } = error as NodeJS.ErrnoException;
      throw refuse('limits', `The host could not give this program limits of its own (${code}). Without them it could take the others down, so it was not started.`);
    }
    try {
      const program = new Program(start, group, {
        output: (from, stream, offset, data) => this.pass(from, stream, offset, data),
        ended: (ended) => this.ended(ended),
      });
      this.programs.set(start.epoch, program);
      this.log(`started ${start.id} (${start.how})`);
      this.answer(message, program, false);
    } catch (error) {
      group?.remove();
      throw error;
    }
  }

  /** Says that the program runs, once it does. */
  private answer(message: StartMessage, program: Program, reused: boolean): void {
    const asked = this.tm8;
    program.running().then(
      (pid) => { if (this.tm8 === asked) this.say({ t: 'started', rid: message.rid, epoch: program.start.epoch, pid, reused }); },
      (error: NodeJS.ErrnoException) => {
        this.programs.delete(program.start.epoch);
        program.group?.remove();
        if (this.tm8 === asked) this.sayError(message, error);
      },
    );
  }

  private type(bytes: Bytes): void {
    const { key, stream, offset, data } = bytes;
    if (key.startsWith('#')) return this.helper!.give(bytes);
    const waiting = this.waiting.get(key);
    if (waiting) return void waiting.push(() => this.type(bytes));
    const program = this.programs.get(key);
    if (!program || stream !== 'in' || program.type(offset, data)) return;
    this.log(`${program.start.id} does not read: ${String(data.length)} bytes were refused`);
    this.say({ t: 'refused', epoch: key, at: offset, bytes: data.length });
  }

  /** Passes on what a program prints, as long as tm8 reads. What it does not take stays here. */
  private pass(program: Program, stream: 'out' | 'err', offset: number, data: Buffer): void {
    if (!this.tm8 || !program.live.has(stream)) return;
    if (this.tm8.writableLength > MOST_UNREAD) {
      program.live.delete(stream);
      program.behind.add(stream);
    } else {
      this.tm8.write(encodeBytes(program.start.epoch, stream, offset, data));
    }
  }

  private catchUp(): void {
    for (const program of this.programs.values()) {
      for (const stream of program.behind) this.say({ t: 'behind', epoch: program.start.epoch, stream });
      program.behind.clear();
    }
  }

  private output({ rid, epoch, stream, from }: Extract<ToHost, { t: 'output' }>): void {
    const program = this.program(epoch);
    const kept = program[stream];
    if (!kept) throw refuse('stream', 'A terminal has one stream.');
    const { base, data } = kept.replayFrom(Math.min(from, kept.totalBytes));
    const part = data.subarray(0, ANSWER), to = base + part.length, live = to === kept.totalBytes;
    if (part.length > 0) this.tm8!.write(encodeBytes(epoch, stream, base, part));
    program.behind.delete(stream);
    if (live) program.live.add(stream);
    this.say({ t: 'output', rid, from: base, to, live });
  }

  private ended(program: Program): void {
    const { start: { id, leftoversMs }, group, ended } = program;
    this.log(`ended ${id}: code ${String(ended!.code)}, signal ${String(ended!.signal)}${ended!.outOfMemory ? ', out of memory' : ''}`);
    if (!this.stopping) this.say({ t: 'ended', program: program.held() });
    const left = this.left.get(id) ?? { groups: [], since: 0, forMs: Infinity };
    if (group && !group.remove()) left.groups.push(group);
    if (left.groups.length === 0) return;
    left.since = Date.now();
    left.forMs = leftoversMs ?? Infinity;
    this.left.set(id, left);
    this.lookAfterLeft(id);
  }

  /** Ends what an agent has left running, when its time is up and the agent has not come back. */
  private lookAfterLeft(id: string): void {
    const left = this.left.get(id)!;
    clearTimeout(left.look);
    left.groups = left.groups.filter((group) => !group.remove());
    if (left.groups.length === 0) return void this.left.delete(id);
    const lives = this.living(id).length > 0;
    const rest = lives ? DAY_MS : left.since + left.forMs - Date.now();
    if (rest <= 0) {
      for (const group of left.groups) {
        this.log(`ending what ${id} had left running: ${group.inside()}`);
        group.kill();
      }
    }
    left.look = setTimeout(() => this.lookAfterLeft(id), rest > 0 ? Math.min(rest, DAY_MS) : 10_000).unref();
  }
}
