/**
 * Starts a program that holds its own terminal, or its own pipes, and nothing else that its parent has open.
 *
 * On Linux a new program inherits every descriptor that is not marked to be closed. node-pty does not
 * mark a terminal, and Node offers no way to. So a few lines of Node ({@link CLEAN}) run first in the
 * new process, close what came with it, and then become the program. It stays one process, and the
 * program finds the start it would have found without them: process id, arguments, environment,
 * signals, terminal and end. That takes about 50 ms.
 *
 * For whatever lives on: agents, shells, tool runs, chats, connectors.
 */
import { spawn, type SpawnOptions } from 'node:child_process';
import { accessSync, closeSync, constants, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** Where a program goes before it begins, so that nothing it starts is ever elsewhere. */
export interface Place {
  /** The folder of a group of the kernel (groups.ts). */
  group?: string;
  /** How early the kernel ends it when memory runs out: the higher, the earlier (`oom_score_adj`). */
  oomScore?: number;
}

/**
 * Runs as `node -e CLEAN -- <place> <path> <argument 0> [arguments]`.
 *
 * Its own environment holds only names that begin with `+`: the program's, which no NODE_OPTIONS or
 * LD_PRELOAD among them can then turn against this start. PWD and TERM come without the sign, because
 * node-pty sets them itself, and win as they always have.
 */
const CLEAN = String.raw`
const { closeSync, existsSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const [place, path, ...argv] = process.argv.slice(1);
try {
  const { group, oomScore } = JSON.parse(place);
  if (group !== undefined) writeFileSync(group + '/cgroup.procs', '0');
  if (oomScore !== undefined) writeFileSync('/proc/self/oom_score_adj', String(oomScore));
  for (const fd of readdirSync('/proc/self/fd').map(Number).filter((fd) => fd > 2)) {
    let info;
    try { info = readFileSync('/proc/self/fdinfo/' + fd, 'utf8'); }
    catch (error) { if (existsSync('/proc/self/fd/' + fd)) throw error; continue; }
    // What Node has opened itself is marked (O_CLOEXEC), and closes when the program comes.
    if (!(parseInt(/^flags:\s*(\d+)/m.exec(info)[1], 8) & 0o2000000)) closeSync(fd);
  }
  // Node ignores these two, and the program would inherit that. Taking a listener away restores them.
  for (const signal of ['SIGPIPE', 'SIGXFSZ']) {
    const listener = () => {};
    process.on(signal, listener).off(signal, listener);
  }
  const given = Object.entries(process.env);
  process.execve(path, argv, Object.fromEntries([
    ...given.filter(([name]) => name[0] === '+').map(([name, value]) => [name.slice(1), value]),
    ...given.filter(([name]) => name[0] !== '+'),
  ]));
} catch (error) {
  console.error('tm8 could not start ' + argv[0] + ': ' + error.message);
  process.exit(127);
}
`;

/** The start of `file`, made clean. Without Linux nothing is inherited, and the start is as given. */
export function execClean(start: {
  file: string; args: readonly string[]; cwd?: string; env: NodeJS.ProcessEnv; place?: Place;
}): { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  const { file, args, cwd = process.cwd(), env, place = {} } = start;
  const program = process.platform === 'linux' ? findProgram(file, cwd, env['PATH']) : null;
  // What cannot run is started as given too: the kernel refuses it, and the error names it.
  if (program === null) return { file, args: [...args], env };
  if (!('execve' in process)) {
    throw new Error(`tm8 needs Node 22.15 or newer to start ${file} on Linux. This is ${process.version}.`);
  }
  return {
    file: process.execPath,
    args: ['--no-warnings', '-e', CLEAN, '--', JSON.stringify(place), ...program, ...args],
    env: Object.fromEntries(Object.entries(env).map(([name, value]) => [`+${name}`, value])),
  };
}

/** `child_process.spawn` through {@link execClean}. The program gets descriptors 0, 1 and 2, no others. */
export const spawnClean = ((file: string, args: readonly string[], options: SpawnOptions) => {
  const clean = execClean({ file, args, cwd: options.cwd?.toString(), env: options.env ?? process.env });
  return spawn(clean.file, clean.args, { ...options, env: clean.env });
}) as typeof spawn;

/**
 * Whether the process has not become its program yet: at first it is a copy of this one, then it runs
 * {@link CLEAN}, and in between it has no command line. A window for an early death opens after that.
 */
export function isStarting(pid: number | undefined): boolean {
  const commandLine = (of: string) => readFileSync(`/proc/${of}/cmdline`, 'utf8');
  try {
    const now = commandLine(String(pid));
    return now === '' || now.includes(CLEAN) || now === commandLine('self');
  } catch {
    return false; // It has ended, or this is not Linux.
  }
}

/**
 * What `execvp` would run for `file`: the path and argument 0, or null when it would find nothing.
 * Asked before the start, because a failing `process.execve` ends the process without an answer.
 */
function findProgram(file: string, cwd: string, path = '/bin:/usr/bin'): string[] | null {
  for (const folder of file.includes('/') ? [''] : path.split(':')) {
    const found = folder === '' ? file : `${folder}/${file}`;
    const place = isAbsolute(found) ? found : join(cwd, found);
    try {
      accessSync(place, constants.X_OK);
      if (!statSync(place).isFile()) continue;
      const head = readHead(place);
      const interpreter = /^#![ \t]*(\/\S+)/.exec(head)?.[1];
      if (interpreter !== undefined) accessSync(interpreter, constants.X_OK);
      // A file that does not say what it is gets the shell, as `execvp` does it.
      return /^(#!|\x7fELF)/.test(head) ? [found, file] : ['/bin/sh', '/bin/sh', found];
    } catch {
      // Not this one.
    }
  }
  return null;
}

function readHead(path: string): string {
  let fd: number;
  try { fd = openSync(path, 'r'); } catch { return '\x7fELF'; } // It may be run, but not read.
  try {
    const head = Buffer.alloc(256);
    return head.toString('latin1', 0, readSync(fd, head));
  } finally {
    closeSync(fd);
  }
}
