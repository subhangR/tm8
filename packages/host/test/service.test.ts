// The host as a service of systemd: its socket, its part of the kernel's group tree, its end. Only there
// can a program over its memory limit end alone. GitHub's machine is made for one run and lets a test
// make such a service. Anywhere else this is skipped: it takes root, and a real machine is no place for it.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { alive, run, soon, Tm8 } from './tm8.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const UNIT = 'tm8-host-test', SOCKET = `/run/${UNIT}.sock`;
const MEMORY = 200 * 1024 * 1024;
const HOG = `${process.execPath} -e 'const all = []; for (;;) all.push(Buffer.alloc(1e7, 1))'`;
const root = (...args: string[]) => execFileSync('sudo', ['-n', ...args], { encoding: 'utf8' });
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

describe.runIf(process.platform === 'linux' && process.env['GITHUB_ACTIONS'] === 'true')('the host as a service', () => {
  const place = { dir: '', env: { PATH: process.env['PATH']!, SHELL: '/bin/sh' } };
  const log = () => root('journalctl', '-u', UNIT, '-o', 'cat', '--no-pager');
  const state = () => root('systemctl', 'show', UNIT, '-p', 'ActiveState', '--value').trim();
  let tm8: Tm8;

  /** The settings of deploy/host. Without swap and with fewer processes, so that the limits are reached within seconds. */
  const service = (unit: string, user: string) => {
    root('systemd-run', '--quiet', `--unit=${unit}`, `--uid=${user}`,
      `--socket-property=ListenStream=/run/${unit}.sock`, '--socket-property=SocketMode=0666',
      ...['Delegate=yes', 'DelegateSubgroup=host', 'KillMode=mixed', 'TimeoutStopSec=20', 'OOMPolicy=continue', 'OOMScoreAdjust=-500', 'MemorySwapMax=0', 'TasksMax=1200'].flatMap((property) => ['-p', property]),
      process.execPath, join(place.dir, 'host/dist/main.js'));
  };
  beforeAll(() => {
    place.dir = mkdtempSync(join(tmpdir(), 'tm8-host-service-'));
    chmodSync(place.dir, 0o755);
    // What is deployed, and nothing beside it. Where bun has put node-pty differs, and Node knows.
    const here = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
    const parts = { dist: here('dist'), 'package.json': here('package.json'), 'node_modules/node-pty': dirname(createRequire(import.meta.url).resolve('node-pty/package.json')) };
    for (const [name, path] of Object.entries(parts)) cpSync(path, join(place.dir, 'host', name), { recursive: true, dereference: true });
    service(UNIT, userInfo().username);
  });
  afterAll(() => {
    // The last test has stopped the first one already, if all went well.
    for (const unit of [UNIT, `${UNIT}-other`]) root('sh', '-c', `systemctl stop ${unit}.socket ${unit}.service || true`);
    rmSync(place.dir, { recursive: true, force: true });
  });

  it('sleeps until somebody knocks', async () => {
    expect(state()).toBe('inactive');
    tm8 = await Tm8.connect(SOCKET, 'first');
    expect(tm8.hello).toMatchObject({ user: userInfo().username, uid: userInfo().uid, programs: [] });
    expect(state()).toBe('active');
    expect((await run('--ask', SOCKET)).out).toBe('protocol=1 agents=0 others=0 ended=0 draining=no tm8=yes\n');
    expect(log()).not.toContain('without limits');
  });

  it('one that runs out of memory ends alone, and the host knows why', async () => {
    const neighbour = await tm8.start(place, 'exec cat', { memory: MEMORY });
    // What an agent has started goes first, and the agent hears of it.
    const agent = await tm8.start(place, `${HOG}; echo "it ended with $?"; exec cat`, { memory: MEMORY });
    await soon(() => expect(tm8.text(agent.epoch)).toContain('it ended with 137'), 60_000);
    expect([alive(agent.pid), alive(neighbour.pid)]).toEqual([true, true]);

    const { epoch } = await tm8.start(place, `exec ${HOG}`, { memory: MEMORY });
    expect(await tm8.end(epoch, 60_000)).toMatchObject({ memoryKills: 1, ended: { signal: 9, outOfMemory: true } });
    const guest = await Tm8.connect(SOCKET);
    expect(guest.hello.programs.map(({ memoryKills }) => memoryKills)).toEqual([0, 1, 1]);
    guest.socket.destroy();
    expect([alive(agent.pid), alive(neighbour.pid)]).toEqual([true, true]);

    // SIGKILL from elsewhere looks the same to everybody but the kernel.
    process.kill(neighbour.pid, 'SIGKILL');
    expect((await tm8.end(neighbour.epoch)).ended).toMatchObject({ signal: 9, outOfMemory: false });
    // When all of them are too much, a program goes before the host.
    expect(readFileSync(`/proc/${String(agent.pid)}/oom_score_adj`, 'utf8')).toBe('300\n');
    tm8.type(agent.epoch, 'still here\r', 0);
    await soon(() => expect(tm8.text(agent.epoch)).toContain('still here\r\nstill here'));
  });

  it('one that starts processes without end meets its own limit, and all of them together leave the host some', async () => {
    // It says how many it got, and keeps them.
    const wild = (processes?: number) => tm8.start(place, `exec perl -e '$| = 1; for ($n = 0; defined($pid = fork); $n++) { if (!$pid) { sleep 300; exit } } print "no more than $n\\n"; sleep 300'`, processes ? { processes } : {});
    const own = await wild(100);
    await soon(() => expect(tm8.text(own.epoch)).toContain('no more than 99\r\n'));
    const { epoch: other } = await tm8.start(place, 'exec cat');

    const all = await wild();
    await soon(() => expect(tm8.text(all.epoch)).toMatch(/no more than \d+/));
    const start = { t: 'start' as const, id: 'one more', tag: { kind: 'agent' }, how: 'terminal' as const, file: 'cat', args: [], cwd: place.dir, env: place.env };
    expect(await tm8.ask({ ...start, epoch: 'one more' })).toMatchObject({ t: 'error', code: 'full', message: expect.stringMatching(/^There is no room for another program/) });
    tm8.type(other, 'still here\r', 0);
    await soon(() => expect(tm8.text(other)).toContain('still here\r\nstill here'));

    for (const { epoch } of [own, all]) tm8.say({ t: 'signal', epoch, signal: 'SIGKILL', group: true });
    for (const { epoch } of [own, all]) await tm8.end(epoch);
    expect(await soon(async () => {
      const answer = await tm8.ask({ ...start, epoch: randomUUID() });
      if (answer.t === 'error') throw new Error(answer.message);
      return answer;
    })).toMatchObject({ t: 'started', reused: false });
  });

  it('ends one that has become somebody else, whom it may not signal', async () => {
    // As with `exec sudo`: it begins as the user of the host, and is root from then on.
    const python = join(place.dir, 'python-of-root');
    root('install', '-m', '4755', '/usr/bin/python3', python);
    const { epoch, pid } = await tm8.start(place, `exec ${python} -c 'import os, time; os.setresuid(0, 0, 0); print("up", flush=True); time.sleep(300)'`);
    await soon(() => expect(tm8.text(epoch)).toContain('up'));
    expect(() => { process.kill(pid, 0); }).toThrow('EPERM');
    tm8.say({ t: 'end', epoch });
    expect((await tm8.end(epoch)).ended).toMatchObject({ signal: 9 });
  });

  it('what an ended agent has left running goes when its time is up, counted from its last end', async () => {
    const leaves = async (id: string, leftoversMs?: number) => {
      // It does not mind that the terminal closes, as a server that somebody left running.
      const { epoch } = await tm8.start(place, `trap '' HUP; sleep 300 & echo $!`, { id, ...(leftoversMs === undefined ? {} : { leftoversMs }) });
      await tm8.end(epoch);
      return Number(tm8.text(epoch));
    };
    const ofShell = await leaves('shell');
    const first = await leaves('agent', 2_000);
    const again = await tm8.start(place, 'exec cat', { id: 'agent', leftoversMs: 2_000 });
    await wait(3_000);
    expect(alive(first)).toBe(true);
    tm8.say({ t: 'end', epoch: again.epoch });
    await tm8.end(again.epoch);
    await wait(1_000);
    expect(alive(first)).toBe(true);
    await soon(() => expect(alive(first)).toBe(false));
    expect(log()).toMatch(/^ending what agent had left running: sleep \(\d+ MB\)$/m);
    // What a person's shell leaves is nobody's business. But the host is not empty while it is there.
    expect(alive(ofShell)).toBe(true);
    expect((await run('--ask', SOCKET)).out).toContain(' others=1 ');
    process.kill(ofShell, 'SIGKILL');
  });

  it('opens a file with its own rights and not with those of tm8, also when it is a link', async () => {
    const secret = join(place.dir, 'secret'), link = join(place.dir, 'link');
    writeFileSync(secret, 'only for tm8', { mode: 0o600 });
    symlinkSync(secret, link);
    service(`${UNIT}-other`, 'nobody');
    const other = await Tm8.connect(`/run/${UNIT}-other.sock`, 'first');
    expect(other.hello.user).toBe('nobody');
    // tm8 itself may read it. The host may not, and neither may what it runs.
    expect(readFileSync(link, 'utf8')).toBe('only for tm8');
    expect(await other.ask({ t: 'read', file: link })).toMatchObject({ t: 'error', code: 'EACCES' });
    expect(await other.ask({ t: 'run', file: 'cat', args: [link], env: place.env, timeoutMs: 5_000, maxBytes: 100 })).toMatchObject({ t: 'ran', code: 1 });
    other.socket.destroy();
  });

  it('when it dies, its programs end with it, and the next one is another', async () => {
    const { boot } = tm8.hello;
    const terminal = await tm8.start(place, 'exec cat'), pipes = await tm8.start(place, 'exec sleep 300', { how: 'pipes' });
    root('systemctl', 'kill', '--kill-whom=main', '-s', 'KILL', UNIT);
    await soon(() => expect([alive(terminal.pid), alive(pipes.pid), tm8.socket.closed]).toEqual([false, false, true]));
    tm8 = await soon(() => Tm8.connect(SOCKET, 'second'));
    expect(tm8.hello.boot).not.toBe(boot);
    expect(tm8.hello.programs).toEqual([]);
  });

  it('when it is stopped, everybody has time to finish, and tm8 hears of no end', async () => {
    const agents = [];
    for (let i = 0; i < 3; i += 1) agents.push(await tm8.start(place, `trap 'sleep 1; echo bye >> bye; exit 0' HUP; echo up; while :; do sleep 0.05; done`));
    for (const { epoch } of agents) await soon(() => expect(tm8.text(epoch)).toContain('up'));
    root('systemctl', 'stop', `${UNIT}.socket`, `${UNIT}.service`);
    expect(readFileSync(join(place.dir, 'bye'), 'utf8')).toBe('bye\n'.repeat(3));
    expect(agents.some(({ pid }) => alive(pid))).toBe(false);
    expect(tm8.said('ended')).toEqual([]);
  });
});
