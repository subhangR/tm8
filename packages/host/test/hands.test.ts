// Files and commands through the host, compared with what Node itself does with the same folder.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { spawnClean } from '../src/exec-clean.js';
import { encodeBytes, type FILE_CALLS, type FileStat, type FromHost, type ToHands } from '../src/protocol.js';
import { alive, HostProcess, soon, type Tm8 } from './tm8.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MB = 1024 * 1024;
const { O_WRONLY, O_CREAT, O_EXCL, O_APPEND } = constants;
type Answer<T extends FromHost['t']> = Extract<FromHost, { t: T }>;

describe.runIf(process.platform === 'linux')('files and commands through the host', () => {
  let host: HostProcess, tm8: Tm8, folder: string;
  let rid = 1000;
  beforeAll(async () => {
    host = new HostProcess();
    tm8 = await host.tm8();
    folder = join(host.dir, 'agents');
    await fs.mkdir(folder);
  });
  afterAll(() => { host.end(); });

  /** Asks, with bytes behind the question if there are any, and gives the answer with its own. */
  async function ask(question: ToHands extends infer Q ? Q extends ToHands ? Omit<Q, 'rid'> : never : never, bytes = Buffer.alloc(0)) {
    const mine = rid += 1, key = `#${String(mine)}`;
    tm8.say({ ...question, rid: mine } as ToHands);
    if (bytes.length > 0) tm8.socket.write(encodeBytes(key, 'in', 0, bytes));
    const answer = await soon(() => {
      const found = tm8.heard.find((message) => 'rid' in message && message.rid === mine);
      if (!found) throw new Error(`No answer to ${question.t}`);
      return found;
    });
    return { answer, out: tm8.came.get(`${key} out`)?.bytes ?? Buffer.alloc(0), err: tm8.text(key, 'err') };
  }
  /** The result of a call by name, or the code it failed with. */
  async function call(name: (typeof FILE_CALLS)[number], ...args: unknown[]): Promise<unknown> {
    const { answer } = await ask({ t: 'file', name, args });
    return answer.t === 'file' ? answer.result : (answer as Answer<'error'>).code;
  }
  const run = async (file: string, args: string[], more: Partial<Extract<ToHands, { t: 'run' }>> = {}, input?: Buffer) => {
    const { answer, out, err } = await ask({ t: 'run', file, args, cwd: folder, env: host.env, timeoutMs: 20_000, maxBytes: MB, input: input?.length ?? 0, ...more }, input);
    return { ...answer as Answer<'ran'>, out: out.toString(), err };
  };

  it('does by name what node:fs/promises does', async () => {
    const at = (name: string) => join(folder, name);
    expect(await call('mkdir', at('a/b'), { recursive: true })).toBe(at('a'));
    expect(await call('mkdir', at('a'))).toBe('EEXIST');
    expect((await ask({ t: 'write', file: at('a/one'), bytes: 4, mode: 0o600 }, Buffer.from('eins'))).answer).toMatchObject({ t: 'wrote', file: null });
    expect((await ask({ t: 'write', file: at('a/one'), bytes: 4, flags: O_WRONLY | O_CREAT | O_EXCL }, Buffer.from('zwei'))).answer).toMatchObject({ t: 'error', code: 'EEXIST' });
    expect((await ask({ t: 'write', file: at('a/one'), bytes: 4, flags: O_WRONLY | O_APPEND }, Buffer.from('zwei'))).answer).toMatchObject({ t: 'wrote' });
    expect(await fs.readFile(at('a/one'), 'utf8')).toBe('einszwei');

    expect(await call('symlink', at('a/one'), at('link'))).toBe(null);
    expect([await call('readlink', at('link')), await call('realpath', at('link'))]).toEqual([at('a/one'), await fs.realpath(at('link'))]);
    for (const [name, real] of [['stat', await fs.stat(at('link'))], ['lstat', await fs.lstat(at('link'))]] as const) {
      const { kind, ...numbers } = await call(name, at('link')) as FileStat;
      expect(kind).toBe(real.isFile() ? 'file' : 'link');
      expect(real).toMatchObject(numbers);
    }
    expect(await call('readdir', folder)).toEqual((await fs.readdir(folder)));
    expect(await call('readdir', folder, { withFileTypes: true })).toEqual(expect.arrayContaining([
      { name: 'a', parentPath: folder, kind: 'folder' }, { name: 'link', parentPath: folder, kind: 'link' },
    ]));
    expect(await call('chmod', at('a/one'), 0o640)).toBe(null);
    expect((await fs.stat(at('a/one'))).mode & 0o777).toBe(0o640);
    expect(await call('copyFile', at('a/one'), at('two'))).toBe(null);
    expect(await call('rename', at('two'), at('a/two'))).toBe(null);
    expect(await call('mkdtemp', at('tmp-'))).toMatch(new RegExp(`^${folder}/tmp-\\w{6}$`));
    expect(await call('statfs', folder)).toMatchObject({ type: (await fs.statfs(folder)).type, bsize: expect.any(Number) });
    expect(await call('rm', at('a'), { recursive: true })).toBe(null);
    expect([await call('stat', at('a')), await call('access', at('a')), await call('unlink', at('nothing'))]).toEqual(['ENOENT', 'ENOENT', 'ENOENT']);
    // Nothing but what stands in the list.
    expect(await call('open' as 'stat', at('link'))).toBe('wrong');
  });

  it('reads a large file piece by piece, from the same file even when another takes its place', async () => {
    const path = join(folder, 'large'), content = randomBytes(10 * MB);
    await fs.writeFile(path, content);
    let { answer, out } = await ask({ t: 'read', file: path });
    let read = answer as Answer<'read'>;
    expect(read).toMatchObject({ from: 0, to: 4 * MB, stat: { size: 10 * MB, kind: 'file' } });
    await fs.writeFile(`${path}.new`, 'shorter');
    await fs.rename(`${path}.new`, path);
    const parts = [out];
    while (read.file !== null) {
      ({ answer, out } = await ask({ t: 'read', file: read.file, from: read.to }));
      read = answer as Answer<'read'>;
      parts.push(out);
    }
    expect(Buffer.concat(parts).equals(content)).toBe(true);
    // A part of a file, one that says it has no size, and one that is no file.
    expect((await ask({ t: 'read', file: path, from: 2, length: 3 })).out.toString()).toBe('ort');
    expect((await ask({ t: 'read', file: '/proc/self/status' })).out.toString()).toContain('Name:');
    expect((await ask({ t: 'read', file: folder })).answer).toMatchObject({ t: 'error', code: 'EISDIR' });
    expect((await ask({ t: 'read', file: 4711 })).answer).toMatchObject({ t: 'error', code: 'EBADF' });
  });

  it('is not held up by a pipe that somebody has put in place of a file', async () => {
    const pipe = join(folder, 'pipe');
    expect(await run('mkfifo', [pipe])).toMatchObject({ code: 0 });
    // Node has four threads for files.
    for (let i = 0; i < 5; i += 1) expect((await ask({ t: 'read', file: pipe })).answer).toMatchObject({ t: 'error', code: 'ESPIPE' });
    expect((await ask({ t: 'write', file: pipe, bytes: 1 }, Buffer.from('x'))).answer).toMatchObject({ t: 'error', code: 'ENXIO' });
  });

  it('writes a large file in pieces', async () => {
    const path = join(folder, 'written'), content = randomBytes(3 * MB);
    const first = (await ask({ t: 'write', file: path, bytes: 2 * MB, more: true }, content.subarray(0, 2 * MB))).answer as Answer<'wrote'>;
    expect(first.file).toEqual(expect.any(Number));
    expect((await ask({ t: 'write', file: first.file!, bytes: MB }, content.subarray(2 * MB))).answer).toMatchObject({ t: 'wrote', file: null });
    expect((await fs.readFile(path)).equals(content)).toBe(true);
    expect((await ask({ t: 'write', file: path, bytes: 65 * MB })).answer).toMatchObject({ t: 'error', code: 'E2BIG' });
  });

  it('runs a command to its end, with its input, its surroundings and its words', async () => {
    expect(await run('sh', ['-c', 'tr a-z A-Z; echo wrong >&2; pwd; env | sort; exit 3'], {}, Buffer.from('hello\n'))).toMatchObject({
      t: 'ran', code: 3, signal: null, stopped: null, err: 'wrong\n',
      out: `HELLO\n${folder}\n${Object.entries({ ...host.env, PWD: folder }).map(([name, value]) => `${name}=${value}`).sort().join('\n')}\n`,
    });
    // No shell reads the arguments, so a file name is a file name.
    const names = ['; touch owned', '$(touch owned)', '--version', '-x', 'a "b"\n', ''];
    expect((await run('printf', ['%s|', ...names])).out).toBe(names.map((name) => `${name}|`).join(''));
    expect(await fs.readdir(folder)).not.toContain('owned');
    expect((await ask({ t: 'run', file: 'nowhere', args: [], env: host.env, timeoutMs: 1000, maxBytes: 10 })).answer).toMatchObject({ t: 'error', code: 'ENOENT' });
    // One that does not want its input ends as it likes.
    expect(await run('true', [], {}, randomBytes(5 * MB))).toMatchObject({ code: 0 });
  });

  it('holds the limits of time and size, for everything a command has started', async () => {
    const begun = Date.now();
    const slow = await run('sh', ['-c', `trap '' TERM; echo begun; sh -c "echo \\$\\$ > ${folder}/child; exec sleep 60"`], { timeoutMs: 300 });
    expect(slow).toMatchObject({ code: null, signal: 9, stopped: 'time', out: 'begun\n' });
    expect(Date.now() - begun).toBeLessThan(20_000);
    expect(alive(Number(await fs.readFile(join(folder, 'child'), 'utf8')))).toBe(false);
    // tm8 can call a command off. The question was the last one, so it carries the last number.
    const needless = run('sleep', ['60']);
    tm8.say({ t: 'cancel', rid });
    expect(await needless).toMatchObject({ signal: 15, stopped: 'cancel' });
    const loud = await run('yes', [], { maxBytes: 1000 });
    expect(loud).toMatchObject({ signal: 15, stopped: 'size' });
    expect(loud.out).toBe('y\n'.repeat(500));
  });

  it('gives a command nothing of the host, starts it at once, and no agent notices when it goes wrong', async () => {
    const agent = await tm8.start(host, 'exec cat');
    // `ls` opens the folder it lists, and that is all it has besides its input, output and errors.
    expect((await run('ls', ['/proc/self/fd'])).out).toBe('0\n1\n2\n3\n');
    // So it needs no clean start, which takes longer than all of this.
    const middle = async (command: () => Promise<unknown>) => {
      const times: number[] = [];
      for (let i = 0; i < 9; i += 1) { const begun = performance.now(); await command(); times.push(performance.now() - begun); }
      return times.sort((a, b) => a - b)[4]!;
    };
    expect(await middle(() => run('true', []))).toBeLessThan(await middle(() => once(spawnClean('true', [], { stdio: 'ignore' }), 'exit')));

    const [helper] = (await run('sh', ['-c', 'echo $PPID'])).out.split('\n').map(Number);
    const open = run('sleep', ['60']);
    process.kill(helper!, 'SIGKILL');
    expect(await open).toMatchObject({ t: 'error', code: 'helper' });
    expect((await run('echo', ['again'])).out).toBe('again\n');

    // Also when it cannot start at all, because there are too many processes.
    const limit = (soft: string) => execFileSync('prlimit', ['--pid', String(host.process.pid), `--nproc=${soft}:`]);
    const most = execFileSync('prlimit', ['--pid', String(host.process.pid), '--nproc', '--noheadings', '--output=SOFT'], { encoding: 'utf8' }).trim();
    const [next] = (await run('sh', ['-c', 'echo $PPID'])).out.split('\n').map(Number);
    limit('1');
    process.kill(next!, 'SIGKILL');
    await soon(() => expect(alive(next!)).toBe(false));
    expect(await run('echo', ['too many'])).toMatchObject({ t: 'error', code: 'EAGAIN' });
    limit(most);
    expect((await run('echo', ['once more'])).out).toBe('once more\n');
    expect(alive(agent.pid)).toBe(true);
  });

  // git takes its locks away when it is told to stop. A lock that stays would stop everybody after it.
  it('gives a command time to stop, when its tm8 has gone and when the host is stopped', async () => {
    const begin = async (name: string) => {
      const at = join(folder, name);
      void run('sh', ['-c', `trap 'sleep 0.3; echo bye > ${at}.bye; exit' TERM; echo $$ > ${at}; while :; do sleep 0.05; done`]).catch(() => undefined);
      return { pid: await soon(async () => Number(/^\d+\n$/.exec(await fs.readFile(at, 'utf8'))![0])), bye: () => fs.readFile(`${at}.bye`, 'utf8') };
    };
    const first = await begin('first');
    tm8.socket.destroy();
    await soon(() => expect(alive(first.pid)).toBe(false));
    expect(await first.bye()).toBe('bye\n');

    tm8 = await host.tm8();
    const second = await begin('second');
    const gone = new Promise((resolve) => { host.process.once('exit', resolve); });
    host.process.kill('SIGTERM');
    await gone;
    expect(await second.bye()).toBe('bye\n');
    expect(alive(second.pid)).toBe(false);
  });
});
