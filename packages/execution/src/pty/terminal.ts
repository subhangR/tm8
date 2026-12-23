/**
 * A terminal, as PtyHostService needs it. node-pty gives one that lives in this process and ends with it.
 * A session host gives one that outlives it. Whoever holds the handle sees no difference.
 */
import * as nodePty from 'node-pty';
import { execClean, HostError, isStarting, type HostConnection } from '@tm8/host';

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
  /** For a host: what this is and whose, and how much memory and time it gets there. */
  tag?: unknown;
  memory?: number;
  leftoversMs?: number;
}

export interface TerminalExit {
  exitCode: number | null;
  signal: number | null;
  /** Whether the kernel ended it for memory. Null: whoever held it cannot tell. */
  outOfMemory: boolean | null;
  /** When it ended. Null: just now. */
  at: string | null;
}

export interface TerminalHandle {
  /** Known once the program runs: here at once, and in a host when it has said so. */
  readonly pid: number | null;
  /** The program does not run yet. The time in which it may die early begins after that. */
  readonly starting: boolean;
  onData(listener: (chunk: Buffer) => void): void;
  /** After the last of its output. */
  onExit(listener: (exit: TerminalExit) => void): void;
  /** Input that the program did not read, and that it will not get. */
  onRefused(listener: (bytes: number) => void): void;
  write(data: string | Buffer): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  /** Ends every process of its group, also after the program itself has ended. */
  killGroup(): void;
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
  return {
    get pid() { return term.pid; },
    get starting() { return isStarting(term.pid); },
    onData: (listener) => { term.onData((data: string | Buffer) => { listener(Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')); }); },
    // node-pty spells "no signal" as `0` on Linux and leaves it out elsewhere. MEASURED 2026-08-02
    // against 1.1.0: `exit 0` is { exitCode: 0, signal: 0 }, `exit 7` is { exitCode: 7, signal: 0 },
    // and SIGKILL is { exitCode: 0, signal: 9 }. A `0` would read as a signal to every test for one.
    onExit: (listener) => { term.onExit(({ exitCode, signal }) => { listener({ exitCode: exitCode ?? null, signal: signal || null, outOfMemory: null, at: null }); }); },
    onRefused: () => undefined, // node-pty keeps what is typed until it is read, however much that is.
    write: (data) => { term.write(data as string); },
    resize: (columns, lines) => { term.resize(columns, lines); },
    kill: (signal) => { term.kill(signal); },
    killGroup: () => {
      if (process.platform === 'win32') term.kill();
      else if (term.pid > 0) process.kill(-term.pid, 'SIGKILL');
    },
  };
}

/** A terminal in a session host. What the host says is logged there. A start that fails there speaks in the terminal. */
export function openInHost(host: HostConnection, start: TerminalStart, log: (line: string) => void): TerminalHandle {
  // Nobody knows whether this agent runs there, so nobody starts it a second time.
  if (!host.isHere) throw new HostError('away', 'tm8 cannot reach the program that holds its agents. Try again in a minute.');
  const listeners = { data: [] as Array<(chunk: Buffer) => void>, exit: [] as Array<(exit: TerminalExit) => void>, refused: [] as Array<(bytes: number) => void> };
  const exit = (code: number | null, signal: number | null, outOfMemory: boolean | null, at: string | null) => {
    for (const listener of listeners.exit) listener({ exitCode: code, signal, outOfMemory, at });
  };
  const { sessionId: id, epoch, file, args, cwd, env, cols, rows, tag = null, memory, leftoversMs } = start;
  const program = host.start({ id, epoch, tag, how: 'terminal', file, args, cwd, env, cols, rows, ...(memory ? { memory } : {}), ...(leftoversMs ? { leftoversMs } : {}) }, {
    output: (_stream, data) => { for (const listener of listeners.data) listener(data); },
    missing: (_stream, bytes) => { log(`${String(bytes)} bytes of ${id} are missing: tm8 was too slow for its host`); },
    refused: (bytes) => { for (const listener of listeners.refused) listener(bytes); },
    ended: ({ code, signal, outOfMemory, at }) => { exit(code, signal, outOfMemory, at); },
    failed: ({ message }) => {
      for (const listener of listeners.data) listener(Buffer.from(`${message}\r\n`));
      exit(127, null, false, null);
    },
    lost: (at) => { exit(null, null, null, at.toISOString()); },
  });
  return {
    get pid() { return program.pid; },
    get starting() { return program.pid === null; },
    onData: (listener) => { listeners.data.push(listener); },
    onExit: (listener) => { listeners.exit.push(listener); },
    onRefused: (listener) => { listeners.refused.push(listener); },
    write: (data) => { program.type(Buffer.from(data as string)); },
    resize: (columns, lines) => { program.resize(columns, lines); },
    kill: (signal = 'SIGHUP') => { if (signal === 'SIGHUP') program.hangUp(); else program.signal(signal); },
    killGroup: () => { program.signal('SIGKILL', true); },
  };
}
