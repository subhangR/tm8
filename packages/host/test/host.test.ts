// The host as it is deployed: a program of its own, with real terminals and pipes in it.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { alive, file, holds, HostProcess, MAIN, run, soon, Tm8 } from './tm8.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

describe.runIf(process.platform === 'linux')('the host', () => {
  let host: HostProcess;
  let tm8: Tm8;
  beforeAll(() => {
    if (!existsSync(MAIN)) throw new Error(`${MAIN} is missing: run tsc -b in packages/host first`);
    host = new HostProcess();
  });
  // Each test is another tm8, and the last one to come has the host.
  const arrive = async () => { tm8 = await host.tm8(); return tm8; };
  afterEach(() => { tm8?.socket.destroy(); });
  afterAll(() => { host.end(); });

  it('goes on with a terminal while tm8 is killed, and every byte is there once', async () => {
    const lines = 40_000, epoch = randomUUID();
    const command = `i=0; while [ $i -lt ${lines} ]; do echo "line $i"; i=$((i+1)); done; read -r word; echo "heard $word"; exec cat`;
    const start = { id: 'agent-1', epoch, tag: { kind: 'agent', spaceId: 's' }, how: 'terminal', file: '/bin/sh', args: ['-c', command], cwd: host.dir, env: host.env };
    await host.tm8().then((first) => first.socket.destroy());

    const dying = spawn(process.execPath, [fileURLToPath(new URL('./tm8-that-dies.mjs', import.meta.url)), host.socket, JSON.stringify(start)], { env: {}, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    dying.stdout.on('data', (chunk: Buffer) => { said += chunk.toString(); });
    await soon(() => { if (!said.includes('reading')) throw new Error(said); });
    dying.kill('SIGKILL');
    await soon(() => { if (!host.log.includes('tm8 is gone')) throw new Error(host.log); });

    await arrive();
    const [held] = tm8.hello.programs.filter((program) => program.epoch === epoch);
    expect(held).toMatchObject({ id: 'agent-1', tag: { kind: 'agent', spaceId: 's' }, how: 'terminal', ended: null, out: { from: 0 }, typed: 0 });
    expect(said).toContain(`pid ${String(held!.pid)}\n`);
    await tm8.read(epoch);
    const all = Array.from({ length: lines }, (_, i) => `line ${String(i)}\r\n`).join('');
    await soon(() => { if (tm8.text(epoch).length < all.length) throw new Error('More is coming'); });
    expect(tm8.text(epoch) === all).toBe(true);

    // It can be typed into, and what is sent twice after a break is typed once.
    tm8.type(epoch, 'wo', 0);
    tm8.type(epoch, 'word\r', 0);
    await soon(() => expect(tm8.text(epoch).slice(all.length)).toBe('word\r\nheard word\r\n'));
  });

  it('tells later of an end that nobody saw, with its code and its signal, until it is noted', async () => {
    await arrive();
    const seven = await tm8.start(host, `while [ ! -e ${host.dir}/go ]; do sleep 0.05; done; echo last words; exit 7`);
    const killed = await tm8.start(host, 'exec cat', { how: 'pipes' });
    tm8.socket.destroy();
    await soon(() => { if (host.log.split('tm8 is gone').length < 3) throw new Error(host.log); });
    const before = Date.now();
    writeFileSync(join(host.dir, 'go'), '');
    process.kill(killed.pid, 'SIGTERM');
    await soon(() => expect(alive(seven.pid) || alive(killed.pid)).toBe(false));

    const programs = async () => (await arrive()).hello.programs.filter(({ epoch }) => [seven.epoch, killed.epoch].includes(epoch));
    await soon(async () => expect((await programs()).every(({ ended }) => ended)).toBe(true));
    const held = await programs();
    expect(held.map(({ ended }) => ended)).toEqual([
      { code: 7, signal: null, outOfMemory: false, at: expect.any(String) }, { code: null, signal: 15, outOfMemory: false, at: expect.any(String) },
    ]);
    expect(Date.parse(held[0]!.ended!.at)).toBeGreaterThanOrEqual(before);
    // What it said last is still there for whoever stores it.
    await tm8.read(seven.epoch);
    expect(tm8.text(seven.epoch)).toBe('last words\r\n');
    tm8.say({ t: 'noted', epoch: seven.epoch });
    await soon(async () => expect((await programs()).map(({ epoch }) => epoch)).toEqual([killed.epoch]));
    tm8.say({ t: 'noted', epoch: killed.epoch });
  });

  it('hears a program to its last word, also when it has ended before the host came to read', async () => {
    await arrive();
    // More than one read of a terminal gives, and less than it holds while nobody reads.
    const { epoch, pid } = await tm8.start(host, 'while [ ! -e now ]; do sleep 0.01; done; exec head -c 8000 /dev/zero');
    const state = (of: number, is: string) => soon(() => expect(readFileSync(`/proc/${String(of)}/stat`, 'utf8')).toContain(`) ${is} `));
    host.process.kill('SIGSTOP');
    try {
      await state(host.process.pid!, 'T');
      writeFileSync(join(host.dir, 'now'), '');
      await state(pid, 'Z');
    } finally {
      host.process.kill('SIGCONT');
    }
    expect((await tm8.end(epoch)).out.to).toBe(8_000);
    expect(tm8.text(epoch).length).toBe(8_000);
  });

  it('ends what a program has left in its group, where tm8 has asked for that', async () => {
    await arrive();
    const [stays, goes] = await Promise.all([{}, { endsGroup: true }].map(async (more) => {
      // It does not mind that the terminal closes.
      const { epoch } = await tm8.start(host, `trap '' HUP; sleep 300 & echo $!`, more);
      await tm8.end(epoch);
      return Number(tm8.text(epoch));
    }));
    await soon(() => expect(alive(goes!)).toBe(false));
    expect(alive(stays!)).toBe(true);
    process.kill(stays!, 'SIGKILL');
    // Nobody told the programs themselves to end.
    const last = (await arrive()).hello.programs.slice(-2);
    expect(last.map(({ leaving, ended }) => [leaving, ended?.signal])).toEqual([[false, null], [false, null]]);
  });

  it('never holds two of one agent', async () => {
    await arrive();
    const ask = { t: 'start' as const, tag: null, how: 'terminal' as const, file: '/bin/sh', args: ['-c', 'exec cat'], cwd: host.dir, env: host.env };
    const first = await tm8.start(host, 'exec cat', { id: 'one' });
    // The same start again, as after a break in the connection, and another start for the same agent.
    for (const epoch of [first.epoch, randomUUID()]) {
      expect(await tm8.ask({ ...ask, id: 'one', epoch })).toMatchObject({ t: 'started', epoch: first.epoch, pid: first.pid, reused: true });
    }
  });

  it('lets an agent finish before the same one starts again, and keeps what is typed meanwhile', async () => {
    await arrive();
    const talk = join(host.dir, 'talk');
    const former = await tm8.start(host, `trap 'sleep 0.5; echo former has written its end >> ${talk}; exit 0' HUP; echo up; while :; do sleep 0.05; done`, { id: 'again' });
    await soon(() => expect(tm8.text(former.epoch)).toContain('up'));
    /** What the next tm8 would hear: one that is told to end is not the one that was started after it. */
    const isLeaving = async (of: string) => {
      const guest = await Tm8.connect(host.socket);
      guest.socket.destroy();
      return guest.hello.programs.find((program) => program.epoch === of)?.leaving;
    };
    expect(await isLeaving(former.epoch)).toBe(false);
    tm8.say({ t: 'end', epoch: former.epoch });
    const epoch = randomUUID();
    const next = tm8.start(host, `echo next begins >> ${talk}; read -r word; echo "heard $word"; exec cat`, { id: 'again', epoch });
    tm8.type(epoch, 'early\r', 0);
    expect([await isLeaving(former.epoch), await isLeaving(epoch)]).toEqual([true, undefined]);
    await next;
    await soon(() => expect(tm8.text(epoch)).toContain('heard early'));
    expect(await isLeaving(epoch)).toBe(false);
    expect(file(host, 'talk')).toBe('former has written its end\nnext begins\n');
    // Both stand in the list, and noting the former one leaves the other alone.
    expect((await tm8.end(former.epoch)).ended).toMatchObject({ code: 0, signal: null });
    tm8.say({ t: 'noted', epoch: former.epoch });
    expect((await arrive()).hello.programs.filter(({ id }) => id === 'again').map((program) => program.epoch)).toEqual([epoch]);
  });

  /** An agent that is told to end and takes a moment for it. */
  const leaving = async (id: string) => {
    const { epoch } = await tm8.start(host, `trap 'sleep 1; exit 0' HUP; echo up; while :; do sleep 0.05; done`, { id });
    await soon(() => expect(tm8.text(epoch)).toContain('up'));
    tm8.say({ t: 'end', epoch });
  };
  const next = (id: string, epoch: string) => ({ t: 'start' as const, id, epoch, tag: { kind: 'agent' }, how: 'terminal' as const, file: '/bin/sh', args: ['-c', 'echo here; exec cat'], cwd: host.dir, env: host.env });

  it('begins one, also when two are asked for while the former one still ends', async () => {
    await arrive();
    await leaving('wanted twice');
    const answers = await Promise.all([tm8.ask(next('wanted twice', 'first of two')), tm8.ask(next('wanted twice', 'second of two'))]);
    expect(answers).toMatchObject([{ t: 'started', epoch: 'first of two', reused: false }, { t: 'started', epoch: 'first of two', reused: true }]);
    const { programs } = (await arrive()).hello;
    expect(programs.filter(({ id, ended }) => id === 'wanted twice' && !ended).map(({ epoch }) => epoch)).toEqual(['first of two']);
  });

  it('answers a start that is asked again after a break, while it still waits', async () => {
    await arrive();
    await leaving('asked again');
    tm8.say({ ...next('asked again', 'the same start'), rid: 900 });
    await tm8.ask({ t: 'ping' });
    tm8.socket.destroy();
    await arrive();
    const answer = tm8.ask(next('asked again', 'the same start'));
    tm8.type('the same start', 'early\r', 0);
    expect(await answer).toMatchObject({ t: 'started', epoch: 'the same start', reused: false });
    await tm8.read('the same start');
    await soon(() => expect(tm8.text('the same start')).toContain('early'));
  });

  it('ends after ten seconds who does not go, and who belongs to a tm8 that is gone', async () => {
    await arrive();
    const stubborn = await tm8.start(host, `trap '' HUP; echo up; while :; do sleep 0.05; done`);
    await soon(() => expect(tm8.text(stubborn.epoch)).toContain('up'));
    const bound = await tm8.start(host, 'exec cat', { how: 'pipes', bound: true });
    const free = await tm8.start(host, 'exec cat', { how: 'pipes' });
    const asked = Date.now();
    tm8.say({ t: 'end', epoch: stubborn.epoch });
    tm8.socket.destroy();
    // Whenever a tm8 comes, the ten seconds begin anew when it goes.
    await new Promise((resolve) => { setTimeout(resolve, 6_000); });
    (await arrive()).socket.destroy();
    const left = Date.now();
    await soon(() => expect(alive(stubborn.pid)).toBe(false), 30_000);
    expect(Date.now() - asked).toBeGreaterThan(9_000);
    await soon(() => expect(alive(bound.pid)).toBe(false), 30_000);
    expect(Date.now() - left).toBeGreaterThan(9_000);
    expect(alive(free.pid)).toBe(true);
  });

  it('refuses aloud what a program does not read, and never waits for it', async () => {
    await arrive();
    const { epoch } = await tm8.start(host, 'stty raw -echo; echo raw; exec sleep 60');
    await soon(() => expect(tm8.text(epoch)).toContain('raw'));
    const part = Buffer.alloc(200_000, 'x');
    for (let i = 0; i < 12; i += 1) tm8.type(epoch, part, i * part.length);
    // The host works in the order in which it hears. When it answers this, it has refused what it will.
    await tm8.ask({ t: 'ping' });
    const refused = tm8.said('refused');
    expect(refused.every((one) => one.epoch === epoch && one.bytes === part.length && one.at % part.length === 0)).toBe(true);
    // About one MB waits in line, not more. The rest was named, piece by piece.
    expect(12 - refused.length).toBeGreaterThanOrEqual(5);
    expect(12 - refused.length).toBeLessThanOrEqual(6);
    expect((await tm8.start(host, 'echo still here')).pid).toBeGreaterThan(0);
  });

  it('tells a tm8 that it is behind, and gives it the rest without a gap', async () => {
    await arrive();
    const bytes = 12 * 1024 * 1024;
    const { epoch } = await tm8.start(host, `read -r go; head -c ${String(bytes)} /dev/zero | tr '\\0' x; exec cat`, { how: 'pipes' });
    tm8.socket.pause();
    tm8.type(epoch, 'go\n', 0);
    await soon(async () => {
      const guest = await Tm8.connect(host.socket);
      guest.socket.destroy();
      expect(guest.hello.programs.find((program) => program.epoch === epoch)!.out.to).toBe(bytes);
    });
    tm8.socket.resume();
    await soon(() => expect(tm8.said('behind')).toEqual([{ t: 'behind', epoch, stream: 'out' }]));
    const had = tm8.came.get(`${epoch} out`)!.bytes.length;
    expect(had).toBeLessThan(bytes);
    await tm8.read(epoch, 'out', had);
    expect(tm8.came.get(`${epoch} out`)!.bytes.length).toBe(bytes);
  });

  it('keeps of pipes what came after the last mark, and the note with it', async () => {
    await arrive();
    const { epoch } = await tm8.start(host, 'echo one; read -r go; echo two; echo wrong >&2; exec cat', { how: 'pipes' });
    await tm8.read(epoch, 'err');
    await soon(() => expect(tm8.text(epoch)).toBe('one\n'));
    tm8.say({ t: 'mark', epoch, at: 4, note: '{"stored":1}' });
    tm8.type(epoch, 'go\n', 0);
    await soon(() => expect([tm8.text(epoch), tm8.text(epoch, 'err')]).toEqual(['one\ntwo\n', 'wrong\n']));
    await arrive();
    expect(tm8.hello.programs.find((program) => program.epoch === epoch)).toMatchObject({ mark: 4, out: { from: 4, to: 8 }, err: { from: 0, to: 6 }, typed: 3 });
    expect(await tm8.ask({ t: 'note', epoch })).toMatchObject({ at: 4, note: '{"stored":1}' });
    // No more input, and it ends by itself.
    tm8.say({ t: 'close', epoch });
    expect((await tm8.end(epoch)).ended).toMatchObject({ code: 0, signal: null });
  });

  it('knows which size a terminal had from which byte on', async () => {
    await arrive();
    const { epoch } = await tm8.start(host, 'stty size; read -r go; stty size; exec cat', { cols: 101, rows: 33 });
    await soon(() => expect(tm8.text(epoch)).toBe('33 101\r\n'));
    tm8.say({ t: 'resize', epoch, cols: 90, rows: 20 });
    tm8.say({ t: 'resize', epoch, cols: 91, rows: 21 });
    tm8.type(epoch, '\r', 0);
    await soon(() => expect(tm8.text(epoch)).toBe('33 101\r\n\r\n21 91\r\n'));
    const sizes = async () => (await arrive()).hello.programs.find((program) => program.epoch === epoch)!.sizes;
    expect(await sizes()).toEqual([{ at: 0, cols: 101, rows: 33 }, { at: 8, cols: 91, rows: 21 }]);
    tm8.say({ t: 'mark', epoch, at: 10, note: 'a picture' });
    expect(await sizes()).toEqual([{ at: 8, cols: 91, rows: 21 }]);
  });

  it('gives a program nothing of its own: no socket, no other terminal, no name', async () => {
    await arrive();
    const own = [await tm8.start(host, 'env > names; exec sleep 60'), await tm8.start(host, 'exec sleep 60', { how: 'pipes' })];
    await soon(() => expect(file(host, 'names')).toContain('TERM='));
    for (const { pid } of own) expect(holds(pid)).toEqual([]);
    expect(file(host, 'names').split('\n').map((line) => line.split('=')[0]).filter((name) => name && !(name in host.env)).sort()).toEqual(['PWD', 'TERM']);
    expect(statSync(join(host.dir, 'names')).mode & 0o777).toBe(0o666 & ~process.umask());
    // And the same look at the host itself does find something.
    expect(holds(host.process.pid!).filter((held) => held.includes('ptmx')).length).toBeGreaterThan(1);
    expect(readlinkSync(`/proc/${String(own[0]!.pid)}/fd/0`)).toMatch(/^\/dev\/pts\//);
  });

  it('says what went wrong, and goes on', async () => {
    await arrive();
    const start = { t: 'start' as const, id: 'x', tag: null, how: 'pipes' as const, args: [], cwd: host.dir, env: host.env };
    expect(await tm8.ask({ ...start, epoch: 'e1', file: 'nowhere' })).toMatchObject({ t: 'error', code: 'ENOENT' });
    expect(await tm8.ask({ ...start, epoch: 'e2', file: 'cat', cwd: '/nowhere' })).toMatchObject({ t: 'error', code: 'ENOENT' });
    expect(await tm8.ask({ t: 'output', epoch: 'e1', stream: 'out', from: 0 })).toMatchObject({ t: 'error', code: 'gone' });
    expect(await tm8.ask({ t: 'ping' })).toMatchObject({ t: 'pong' });
    tm8.socket.write('this is no frame');
    await soon(() => expect(tm8.socket.closed).toBe(true));
    expect((await arrive()).hello.programs.some(({ id }) => id === 'x')).toBe(false);
  });

  it('belongs to the last tm8 that came, and a guest takes nothing away', async () => {
    const former = await host.tm8('former');
    const { epoch } = await former.start(host, 'exec cat', { tag: { kind: 'shell' } });
    const next = tm8 = await host.tm8('next');
    await soon(() => expect(former.said('taken')).toEqual([{ t: 'taken', boot: 'next' }]));
    await soon(() => expect(former.socket.closed).toBe(true));
    await next.read(epoch);

    const { code, out } = await run('--ask', host.socket);
    expect(code).toBe(0);
    expect(out).toMatch(/^protocol=1 agents=\d+ others=1 ended=\d+ draining=no tm8=yes\n$/);
    const guest = await Tm8.connect(host.socket);
    expect(guest.hello.tm8).toBe(true);
    guest.say({ t: 'end', epoch });
    next.type(epoch, 'still mine\r', 0);
    await soon(() => expect(next.text(epoch)).toBe('still mine\r\nstill mine\r\n'));
    guest.socket.destroy();

    // The former one never heard that, because its line was broken just then. It comes again, and is told.
    for (const nextIsHere of [true, false]) {
      const again = await host.tm8('former');
      expect(again.heard).toEqual([{ t: 'taken', boot: 'next' }]);
      await soon(() => expect(again.socket.closed).toBe(true));
      expect(next.socket.closed).toBe(!nextIsHere);
      next.socket.destroy();
    }
    expect((await host.tm8('next')).hello.programs.some((program) => program.epoch === epoch)).toBe(true);
  });

  it('works for one server, as long as that one is here or somebody lives here', async () => {
    const refused = async (socket: string) => {
      const other = await Tm8.connect(socket, 'other', { server: 'staging' });
      expect(other.heard).toEqual([{ t: 'error', rid: null, code: 'server', message: 'This host works for another tm8 (prod).' }]);
      await soon(() => expect(other.socket.closed).toBe(true));
    };
    await arrive();
    const { epoch } = await tm8.start(host, 'exec cat');
    await refused(host.socket);
    tm8.type(epoch, 'still mine\r', 0);
    await soon(() => expect(tm8.text(epoch)).toContain('still mine'));
    expect(tm8.said('taken')).toEqual([]);
    tm8.socket.destroy();
    await refused(host.socket);

    const empty = new HostProcess();
    try {
      const first = await empty.tm8();
      await refused(empty.socket);
      expect(await first.ask({ t: 'ping' })).toMatchObject({ t: 'pong' });
      first.socket.destroy();
      await soon(() => { if (!empty.log.includes('tm8 is gone')) throw new Error(empty.log); });
      expect((await Tm8.connect(empty.socket, 'other', { server: 'staging' })).hello.t).toBe('hello');
    } finally {
      empty.end();
    }
  });

  it('takes nobody new while a newer host stands beside it, and again once a tm8 comes that says so', async () => {
    tm8 = await Tm8.connect(host.socket, undefined);
    tm8.socket.destroy();
    const start = { t: 'start' as const, id: 'late', tag: null, how: 'terminal' as const, file: 'cat', args: [], cwd: host.dir, env: host.env };
    await arrive();
    tm8.socket.destroy();
    tm8 = await Tm8.connect(host.socket, 'newer', { drain: true });
    expect(await tm8.ask({ ...start, epoch: 'late-1' })).toMatchObject({ t: 'error', code: 'draining' });
    expect((await run('--ask', host.socket)).out).toContain('draining=yes');
    await arrive();
    expect(await tm8.ask({ ...start, epoch: 'late-2' })).toMatchObject({ t: 'started', reused: false });
  });

  it('refuses a tm8 of another protocol by name', async () => {
    const other = await Tm8.connect(host.socket, 'other', { protocol: 99 });
    expect(other.heard).toEqual([{ t: 'error', rid: null, code: 'protocol', message: 'This host speaks protocol 1.' }]);
  });

  it('has a name of its own, so that nobody hits it who ends every node', () => {
    const named = (what: string) => readFileSync(`/proc/${String(host.process.pid)}/${what}`, 'utf8');
    expect([named('comm'), named('cmdline').replaceAll('\0', '')]).toEqual(['tm8-host\n', 'tm8-host']);
  });

  it('answers a script', async () => {
    expect(await run('--version')).toEqual({ code: 0, out: 'tm8-host, protocol 1\n', err: '' });
    expect(await run()).toEqual({ code: 1, out: '', err: expect.stringContaining('its socket comes from systemd') });
    expect(await run('--ask', join(host.dir, 'nobody.sock'))).toEqual({ code: 1, out: '', err: expect.stringContaining('ENOENT') });
  });
});

it.runIf(process.platform === 'linux')('a host that is stopped ends everybody and tells of no end', async () => {
  const host = new HostProcess();
  try {
    const tm8 = await host.tm8();
    const agents = [];
    for (let i = 0; i < 3; i += 1) agents.push(await tm8.start(host, `trap 'sleep 0.3; echo bye >> bye; exit 0' HUP; echo up; while :; do sleep 0.05; done`));
    for (const { epoch } of agents) await soon(() => expect(tm8.text(epoch)).toContain('up'));
    const over = new Promise((resolve) => host.process.once('exit', resolve));
    host.process.kill('SIGTERM');
    expect(await over).toBe(0);
    expect(agents.some(({ pid }) => alive(pid))).toBe(false);
    expect(file(host, 'bye')).toBe('bye\n'.repeat(3));
    await soon(() => expect(tm8.socket.closed).toBe(true));
    expect(tm8.said('ended')).toEqual([]);
  } finally {
    host.end();
  }
});
