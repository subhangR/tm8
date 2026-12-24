/**
 * A terminal, as PtyHostService needs it. node-pty gives one that lives in this process and ends with it.
 * A session host gives one that outlives it. Whoever holds the handle sees no difference.
 */
import * as nodePty from 'node-pty';
import { execClean, hear, HostError, isStarting, typeInto, type Held, type HostConnection, type HostProgram, type ProgramHears, type Start } from '@tm8/host';

import type { PtyExitInfo } from './types.js';

/** What this is. A host keeps it beside the terminal and gives it to the next tm8, so it is short and holds no secret. */
export type TerminalTag =
  /** `typed`: its first task does not go in with the command. tm8 still has to type it. */
  | { kind: 'agent'; typed?: boolean }
  | { kind: 'shell' }
  | { kind: 'login' }
  /** What it takes to go on watching a run: how its lines name it, and whether it was given secrets. */
  | { kind: 'tool'; label: string; keepOpen: boolean; secrets: boolean };

export interface TerminalStart {
  /** The session: a host never holds two programs of one. */
  sessionId: string;
  /** This one start of it. */
  epoch: string;
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  tag: TerminalTag | null;
  /** Whose Space it works in, or null for what belongs to none (a person's own login). tm8 keeps it to choose the host. */
  space?: string | null;
}

export interface TerminalHandle {
  /** Known once the program runs: here at once, and in a host when it has said so. */
  readonly pid: number | null;
  /** The program does not run yet. The time in which it may die early begins after that. */
  readonly starting: boolean;
  /** It goes on when tm8 ends. */
  readonly outlives: boolean;
  onData(listener: (chunk: Buffer) => void): void;
  /** Output that was gone before tm8 could read it. What comes now does not follow what came before. */
  onMissing(listener: (bytes: number) => void): void;
  /** After the last of its output. */
  onExit(listener: (exit: PtyExitInfo) => void): void;
  /** Input that the program did not read, and that it will not get. */
  onRefused(listener: (bytes: number) => void): void;
  write(data: string | Buffer): void;
  resize(cols: number, rows: number): void;
  /** Whether whoever holds it answers now, and so hears the next word, too. */
  isHeard(): Promise<boolean>;
  /** Throws when nobody can hear it. A hang-up is said then as soon as somebody does. */
  kill(signal?: string): void;
  /** Ends every process of its group, also after the program itself has ended. */
  killGroup(): void;
  /** How the screen looked at this byte of the output, for the tm8 after this one. */
  mark(at: number, picture: string): void;
  /** How it ended is written down. Whoever holds it may forget it. */
  noted(): void;
}

/** A terminal in this process. */
export function openHere({ file, args, cwd, env, cols, rows }: TerminalStart): TerminalHandle {
  // It holds this terminal and none of the others.
  const clean = execClean({ file, args, cwd, env });
  const term = nodePty.spawn(clean.file, clean.args, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd,
    // The caller supplies the COMPLETE allowlisted child environment. Never
    // merge process.env here: that would leak database URLs and unrelated
    // operator secrets while the manifest audits only the curated names.
    env: clean.env,
    encoding: null as unknown as undefined, // emit raw Buffers, not decoded strings
  });
  typeInto(term);
  const nothing = () => undefined;
  return {
    get pid() { return term.pid; },
    get starting() { return isStarting(term.pid); },
    outlives: false,
    onData: (listener) => { hear(term, listener); },
    // node-pty spells "no signal" as `0` on Linux and leaves it out elsewhere. MEASURED 2026-08-02
    // against 1.1.0: `exit 0` is { exitCode: 0, signal: 0 }, `exit 7` is { exitCode: 7, signal: 0 },
    // and SIGKILL is { exitCode: 0, signal: 9 }. A `0` would read as a signal to every test for one.
    onExit: (listener) => { term.onExit(({ exitCode, signal }) => { listener({ exitCode: exitCode ?? null, signal: signal || null }); }); },
    write: (data) => { term.write(data as string); },
    resize: (columns, lines) => { term.resize(columns, lines); },
    isHeard: () => Promise.resolve(true),
    kill: (signal) => { term.kill(signal); },
    killGroup: () => {
      if (process.platform === 'win32') term.kill();
      else if (term.pid > 0) process.kill(-term.pid, 'SIGKILL');
    },
    // What is typed here waits until it is read, however much that is. And here nobody is ever away.
    onRefused: nothing, onMissing: nothing, mark: nothing, noted: nothing,
  };
}

/** Who hears of a terminal in a host, beside the one who holds its handle. */
export interface HostTies {
  log(line: string): void;
  /** The host that held it is gone. */
  lost(epoch: string): void;
  /** How it ended is written down. */
  noted(epoch: string): void;
}

/**
 * Starts a terminal in a session host. A start that fails there speaks in the terminal, and ends with 127. `former`: the
 * ends of the same agent's programs in other hosts, which go first.
 */
export function openInHost(
  host: HostConnection, start: TerminalStart, limits: Pick<Start, 'memory' | 'processes' | 'leftoversMs' | 'endsGroup'>, ties: HostTies, former: ReadonlyArray<Promise<void>> = [],
): TerminalHandle {
  // Nobody knows whether this agent runs there, so nobody starts it a second time.
  if (!host.isHere) throw new HostError('away', 'tm8 cannot reach the program that holds its agents. Try again in a minute.');
  const { sessionId: id, epoch, file, args, cwd, env, cols, rows, tag } = start;
  return inHost(host, id, epoch, ties, (hears) => host.start({ id, epoch, tag, how: 'terminal', file, args, cwd, env, cols, rows, ...limits }, hears, former));
}

/** Takes over a terminal that a host kept while tm8 was away. Its output comes from the byte `from` on. */
export function takeFromHost(host: HostConnection, held: Held, from: number, ties: HostTies): TerminalHandle {
  return inHost(host, held.id, held.epoch, ties, (hears) => host.adopt(held, { out: from }, hears));
}

function inHost(host: HostConnection, id: string, epoch: string, ties: HostTies, begin: (hears: ProgramHears) => HostProgram): TerminalHandle {
  const listeners = {
    data: [] as Array<(chunk: Buffer) => void>, exit: [] as Array<(exit: PtyExitInfo) => void>,
    missing: [] as Array<(bytes: number) => void>, refused: [] as Array<(bytes: number) => void>,
  };
  const tell = <T>(all: Array<(what: T) => void>, what: T) => { for (const listener of all) listener(what); };
  const program = begin({
    output: (_stream, data) => { tell(listeners.data, data); },
    missing: (_stream, bytes) => {
      ties.log(`${String(bytes)} bytes of ${id} are missing: tm8 was away or too slow for longer than its host keeps`);
      tell(listeners.missing, bytes);
    },
    refused: (bytes) => { tell(listeners.refused, bytes); },
    ended: ({ code, signal, outOfMemory, at }) => { tell(listeners.exit, { exitCode: code, signal, host: { at, outOfMemory, lost: false } }); },
    failed: ({ code, message }) => {
      tell(listeners.data, Buffer.from(`${message}\r\n`));
      tell(listeners.exit, { exitCode: 127, signal: null, host: { at: new Date().toISOString(), outOfMemory: false, lost: false, problem: { code, message } } });
    },
    lost: (at) => {
      ties.lost(epoch);
      tell(listeners.exit, { exitCode: null, signal: null, host: { at: at.toISOString(), outOfMemory: null, lost: true } });
    },
  });
  return {
    get pid() { return program.pid; },
    get starting() { return program.pid === null; },
    outlives: true,
    onData: (listener) => { listeners.data.push(listener); },
    onMissing: (listener) => { listeners.missing.push(listener); },
    onExit: (listener) => { listeners.exit.push(listener); },
    onRefused: (listener) => { listeners.refused.push(listener); },
    write: (data) => { program.type(Buffer.from(data as string)); },
    resize: (columns, lines) => { program.resize(columns, lines); },
    isHeard: () => host.ask({ t: 'ping' }).then(() => true, () => false),
    kill: (signal = 'SIGHUP') => {
      if (signal === 'SIGHUP') program.hangUp(); else program.signal(signal);
      if (!host.isHere) throw new HostError('away', 'The program that holds this terminal does not answer.');
    },
    killGroup: () => { program.signal('SIGKILL', true); },
    mark: (at, picture) => { program.mark(at, picture); },
    noted: () => { ties.noted(epoch); },
  };
}
