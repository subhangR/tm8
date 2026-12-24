// tm8's side of the host, with a real host and a line in between that can be cut after any byte, or held.
import { randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HostConnection, type HelloFromHost, type HostError, type HostProgram, type ProgramHears } from '../src/connection.js';
import { encodeBytes, encodeMessage, FrameReader, type End, type FromHost, type Held, type Start, type ToHost } from '../src/protocol.js';
import { alive, file, HostProcess, soon, Tm8 } from './tm8.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

const MB = 1024 * 1024;

/** The way between tm8 and the host. */
class Line {
  private readonly server: Server;
  private readonly pairs = new Set<[Socket, Socket]>();
  /** After this many bytes in a direction the line breaks, once. */
  cutAfter: { up?: number; down?: number } = {};
  cuts = 0;
  held = false;

  constructor(readonly path: string, private readonly to: string) {
    this.server = createServer((tm8) => {
      const host = connect(to);
      const pair: [Socket, Socket] = [tm8, host];
      this.pairs.add(pair);
      const end = () => { tm8.destroy(); host.destroy(); this.pairs.delete(pair); };
      for (const socket of pair) { socket.on('error', () => undefined); socket.on('close', end); }
      this.pass(tm8, host, 'up', end);
      this.pass(host, tm8, 'down', end);
    }).listen(path);
  }

  private pass(from: Socket, into: Socket, way: 'up' | 'down', end: () => void): void {
    from.on('data', (chunk) => {
      const left = this.cutAfter[way];
      if (left !== undefined && chunk.length >= left) {
        into.write(chunk.subarray(0, left), end);
        delete this.cutAfter[way];
        this.cuts += 1;
        return;
      }
      if (left !== undefined) this.cutAfter[way] = left - chunk.length;
      if (!into.write(chunk)) { from.pause(); into.once('drain', () => { if (!this.held) from.resume(); }); }
    });
  }

  /** Nothing comes down any more, as with a tm8 that does not read. */
  hold(held: boolean): void {
    this.held = held;
    for (const [, host] of this.pairs) if (held) host.pause(); else host.resume();
  }

  cut(): void {
    for (const [tm8, host] of this.pairs) { tm8.destroy(); host.destroy(); }
  }

  close(): void {
    this.server.close();
    this.cut();
  }
}

/** Everything one program told tm8, in the order in which it came. */
class Ear implements ProgramHears {
  out = Buffer.alloc(0);
  err = '';
  gaps = 0;
  notTaken = 0;
  over: End | HostError | Date | null = null;
  output(stream: 'out' | 'err', data: Buffer) { if (stream === 'out') this.out = Buffer.concat([this.out, data]); else this.err += data.toString(); }
  missing(_stream: 'out' | 'err', bytes: number) { this.gaps += bytes; }
  refused(bytes: number) { this.notTaken += bytes; }
  ended(end: End) { this.over = end; }
  failed(error: HostError) { this.over = error; }
  lost(at: Date) { this.over = at; }
  get text() { return this.out.toString(); }
}

describe.runIf(process.platform === 'linux')('the connection to a host', () => {
  const open: Array<{ close(): void }> = [];
  const hosts: HostProcess[] = [];
  afterEach(() => {
    for (const one of open.splice(0)) one.close();
    for (const host of hosts.splice(0)) host.end();
  });

  async function setUp() {
    const host = new HostProcess();
    hosts.push(host);
    await soon(() => { if (!host.log.includes('is ready')) throw new Error(host.log); });
    const line = new Line(join(host.dir, 'line.sock'), host.socket);
    open.push(line);
    return { host, line, ...await tm8(line.path) };
  }
  /** A tm8 that has said hello. */
  async function tm8(path: string, boot: string = randomUUID()) {
    const said: string[] = [];
    let unknown: Held[] = [], hello: HelloFromHost | null = null;
    const connection = new HostConnection({
      path, boot, server: 'prod', drain: false, log: (line) => { said.push(line); },
      here: (word, others) => { hello = word; unknown = others; said.push('here'); },
      away: () => { said.push('away'); }, taken: (by) => { said.push(`taken by ${by}`); },
    });
    open.push(connection);
    connection.open();
    await soon(() => { if (!hello) throw new Error('No hello'); });
    return { connection, said, unknown: () => unknown };
  }
  const start = (host: HostProcess, command: string, more: Partial<Start> = {}): Start => ({
    id: randomUUID(), epoch: randomUUID(), tag: null, how: 'terminal', file: '/bin/sh', args: ['-c', command], cwd: host.dir, env: host.env, ...more,
  });
  const run = (connection: HostConnection, what: Start): [HostProgram, Ear] => {
    const ear = new Ear();
    return [connection.start(what, ear), ear];
  };

  it('starts a program, hears it, types into it, and hears how it ends', async () => {
    const { host, connection } = await setUp();
    const [program, ear] = run(connection, start(host, 'stty size; read -r word; echo "heard $word"; read -r go; stty size; exit 5', { cols: 101, rows: 33 }));
    expect(program.pid).toBe(null);
    program.type(Buffer.from('early\r'));
    await soon(() => expect(ear.text).toContain('heard early\r\n'));
    expect(alive(program.pid!)).toBe(true);
    program.resize(90, 20);
    program.type(Buffer.from('\r'));
    await soon(() => expect(ear.over).toEqual({ code: 5, signal: null, outOfMemory: false, at: expect.any(String) }));
    expect(ear.text.endsWith('20 90\r\n')).toBe(true);
    connection.noted(program.epoch);
  });

  // The frames of these are cut everywhere: in their length, their head, their bytes, and between two.
  it.each([1, 3, 5, 40, 41, 60, 1_000, 70_000, 150_001, 250_000])('nothing is lost and nothing comes twice when the line breaks after %i bytes', async (after) => {
    const { host, line, connection, said } = await setUp();
    const typed = Buffer.from(Array.from({ length: 30_000 }, (_, i) => `word ${String(i)}\n`).join(''));
    const [program, ear] = run(connection, start(host, `cat > typed; echo done`, { how: 'pipes' }));
    await soon(() => expect(program.pid).not.toBe(null));
    line.cutAfter = { up: after };
    for (let at = 0; at < typed.length; at += 50_000) program.type(typed.subarray(at, at + 50_000));
    program.close();
    await soon(() => expect(ear.text).toBe('done\n'));
    expect(file(host, 'typed') === typed.toString()).toBe(true);

    line.cutAfter = { down: after };
    const [, loud] = run(connection, start(host, `i=0; while [ $i -lt 40000 ]; do echo "line $i"; i=$((i+1)); done`));
    await soon(() => expect(loud.over).toMatchObject({ code: 0 }));
    expect(loud.text === Array.from({ length: 40_000 }, (_, i) => `line ${String(i)}\r\n`).join('')).toBe(true);
    expect([ear.gaps, ear.notTaken, loud.gaps]).toEqual([0, 0, 0]);
    expect(line.cuts).toBe(2);
    expect(said.filter((word) => word === 'away' || word === 'here')).toEqual(['here', 'away', 'here', 'away', 'here']);
  });

  it('a start whose answer got lost is one start', async () => {
    const { host, line, connection } = await setUp();
    // The host hears it, and then the line breaks before the answer.
    line.cutAfter = { down: 1 };
    const [program, ear] = run(connection, start(host, 'echo $$ >> pids; echo up; exec cat'));
    program.type(Buffer.from('typed early\r'));
    await soon(() => expect(ear.text.split('\r\n').sort()).toEqual(['', 'typed early', 'typed early', 'up']));
    expect(file(host, 'pids')).toBe(`${String(program.pid)}\n`);
    // And one that the host never heard is asked again, with the size it has by now.
    line.cutAfter = { up: 10 };
    const [second, late] = run(connection, start(host, 'read -r go; stty size; exec cat', { cols: 80, rows: 24 }));
    second.resize(90, 20);
    second.type(Buffer.from('\r'));
    await soon(() => expect(late.text).toBe('\r\n20 90\r\n'));
    expect(alive(second.pid!)).toBe(true);
  });

  it('a tm8 that does not read is told that it is behind, and gets the rest without a gap', async () => {
    const { host, line, connection } = await setUp();
    const bytes = 12 * MB;
    const [program, ear] = run(connection, start(host, `read -r go; head -c ${String(bytes)} /dev/zero | tr '\\0' x; echo; exec cat`, { how: 'pipes' }));
    await soon(() => expect(program.pid).not.toBe(null));
    line.hold(true);
    program.type(Buffer.from('go\n'));
    await soon(async () => {
      const guest = await Tm8.connect(host.socket);
      guest.socket.destroy();
      expect(guest.hello.programs[0]!.out.to).toBe(bytes + 1);
    });
    line.hold(false);
    await soon(() => expect(ear.out.length).toBe(bytes + 1));
    expect(ear.out.equals(Buffer.concat([Buffer.alloc(bytes, 'x'), Buffer.from('\n')]))).toBe(true);
    expect(ear.gaps).toBe(0);
  });

  it('hears that a stream has stopped, also in one breath with the word that it had not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-made-up-host-')), path = join(dir, 'host.sock');
    let asked = 0;
    const madeUp = createServer((socket) => {
      const frames = new FrameReader<ToHost>(), say = (...words: FromHost[]) => { socket.write(Buffer.concat(words.map(encodeMessage))); };
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        for (const { message } of frames.push(chunk)) {
          if (message?.t === 'hello') say({ t: 'hello', protocol: 1, version: '', boot: 'made up', user: '', uid: 1, home: '', shell: '', path: '', language: '', draining: false, tm8: true, programs: [], left: 0 });
          if (message?.t === 'start') say({ t: 'started', rid: message.rid, epoch: message.epoch, pid: 1, reused: false });
          if (message?.t !== 'output') continue;
          asked += 1;
          if (asked === 1) say({ t: 'output', rid: message.rid, from: 0, to: 0, live: true }, { t: 'behind', epoch: message.epoch, stream: 'out' });
          else { socket.write(encodeBytes(message.epoch, 'out', 0, Buffer.from('the rest'))); say({ t: 'output', rid: message.rid, from: 0, to: 8, live: true }); }
        }
      });
    }).listen(path);
    open.push(madeUp, { close: () => { rmSync(dir, { recursive: true, force: true }); } });
    const { connection } = await tm8(path), ear = new Ear();
    connection.start({ id: 'x', epoch: 'x', tag: null, how: 'terminal', file: 'x', args: [], cwd: '/', env: {} }, ear);
    await soon(() => expect(ear.text).toBe('the rest'));
    expect(asked).toBe(2);
  });

  it('a start waits for the former program of its agent, however long that takes to go', async () => {
    const { host, connection, said } = await setUp();
    const [former, one] = run(connection, start(host, `trap '' HUP; echo up; while :; do sleep 0.05; done`, { id: 'agent' }));
    await soon(() => expect(one.text).toBe('up\r\n'));
    former.hangUp();
    const [next, two] = run(connection, start(host, 'read -r word; echo "heard $word"', { id: 'agent' }));
    next.type(Buffer.from('early\r'));
    await soon(() => expect(two.text).toContain('heard early'));
    expect(one.over).toMatchObject({ signal: 9 });
    expect(said).toEqual(['here']);
  });

  it('gives a start up after 30 seconds without an answer, and nothing of it stays in the host', async () => {
    const { host, line, connection } = await setUp();
    const inVain = async (id: string) => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const [program, ear] = run(connection, start(host, 'exec cat', { id }));
      vi.advanceTimersByTime(29_000);
      expect(ear.over).toBe(null);
      vi.advanceTimersByTime(1_000);
      vi.useRealTimers();
      await soon(() => expect(ear.over).toMatchObject({ code: 'away', message: expect.stringContaining('was not started') }));
      // tm8 writes that down like any other end, and says so.
      connection.noted(program.epoch);
    };
    const held = async () => { const guest = await Tm8.connect(host.socket); guest.socket.destroy(); return guest.hello.programs; };
    // The host has begun it, and only the answer comes too late.
    await inVain('late');
    await soon(() => expect(host.log).toContain('ended late'));
    await soon(async () => expect(await held()).toEqual([]));

    // The host hears of nothing. When it is there again, neither of these begins.
    line.close();
    await soon(() => expect(connection.isHere).toBe(false));
    await inVain('unheard');
    const [stopped, ear] = run(connection, start(host, 'exec cat', { id: 'stopped' }));
    stopped.hangUp();
    open.push(new Line(line.path, host.socket));
    await soon(() => expect(ear.over).toMatchObject({ code: 'stopped' }));
    await connection.ask({ t: 'ping' });
    expect(host.log).not.toMatch(/started (unheard|stopped)/);
  });

  it('typing that is not read is refused aloud, and all the rest arrives', async () => {
    const { host, connection } = await setUp();
    const [program, ear] = run(connection, start(host, `stty raw -echo; echo raw; while [ ! -e go ]; do sleep 0.05; done; exec cat > typed`));
    await soon(() => expect(ear.text).toContain('raw'));
    const part = Buffer.alloc(100_000, 'x');
    for (let i = 0; i < 30; i += 1) program.type(part);
    await connection.ask({ t: 'ping' });
    expect(ear.notTaken).toBeGreaterThan(MB);
    writeFileSync(join(host.dir, 'go'), '');
    await soon(() => expect(file(host, 'typed').length + ear.notTaken).toBe(30 * part.length), 60_000);
  });

  it('files and commands bring their bytes along, also many at once, and can be called off', async () => {
    const { host, connection } = await setUp();
    const file = join(host.dir, 'file'), content = Buffer.alloc(3 * MB, 'tm8 ');
    const { signal } = new AbortController();
    await connection.work({ t: 'write', file, bytes: content.length }, { input: content, signal });
    expect(getEventListeners(signal, 'abort')).toEqual([]);
    const [whole, part, none, upper] = await Promise.all([
      connection.work<'read'>({ t: 'read', file }), connection.work<'read'>({ t: 'read', file, from: 4, length: 3 }),
      connection.work({ t: 'read', file: `${file}.not` }).catch((error: HostError) => error.code),
      connection.work<'ran'>({ t: 'run', file: 'sh', args: ['-c', 'tr a-z A-Z; echo wrong >&2; exit 3'], env: host.env, input: 5, timeoutMs: 5_000, maxBytes: 100 }, { input: Buffer.from('hallo') }),
    ]);
    expect([whole.out.equals(content), whole.answer.stat.size, part.out.toString(), none]).toEqual([true, content.length, 'tm8', 'ENOENT']);
    expect([upper.answer.code, upper.out.toString(), upper.err.toString()]).toEqual([3, 'HALLO', 'wrong\n']);

    const off = new AbortController();
    const needless = connection.work<'ran'>({ t: 'run', file: 'sleep', args: ['60'], env: host.env, timeoutMs: 60_000, maxBytes: 100 }, { signal: off.signal });
    setTimeout(() => { off.abort(); }, 200);
    expect((await needless).answer).toMatchObject({ stopped: 'cancel' });
  });

  it('the next tm8 goes on from its byte, and an end that nobody saw comes after the last words', async () => {
    const { host, connection } = await setUp();
    const [first, ear] = run(connection, start(host, 'echo one; read -r go; echo two; read -r go; echo three; exit 4', { tag: { kind: 'agent' } }));
    await soon(() => expect(ear.text).toBe('one\r\n'));
    first.mark(5, 'a picture');
    first.type(Buffer.from('\r'));
    await soon(() => expect(ear.text).toBe('one\r\n\r\ntwo\r\n'));
    first.type(Buffer.from('\r'));
    connection.close();
    await soon(() => expect(host.log).toContain('ended'));

    const next = await tm8(host.socket);
    const [held] = next.unknown();
    expect(held).toMatchObject({ epoch: first.epoch, tag: { kind: 'agent' }, mark: 5, ended: { code: 4 } });
    expect(await next.connection.ask({ t: 'note', epoch: held!.epoch })).toMatchObject({ at: 5, note: 'a picture' });
    const again = new Ear();
    next.connection.adopt(held!, { out: 5 }, again);
    await soon(() => expect(again.over).toMatchObject({ code: 4 }));
    expect(again.text).toBe('\r\ntwo\r\n\r\nthree\r\n');
    expect(ear.over).toBe(null);
    next.connection.noted(held!.epoch);
    next.connection.close();
    expect((await tm8(host.socket)).unknown()).toEqual([]);
  });

  it('an end that comes between the first word and the takeover is not missed', async () => {
    const { host, connection } = await setUp();
    const [program, ear] = run(connection, start(host, 'echo one; read -r go; echo two; exit 4'));
    await soon(() => expect(ear.text).toBe('one\r\n'));
    await connection.close();
    // The next tm8 hears that it lives, and asks its database what to do with it. Meanwhile it ends.
    const next = await tm8(host.socket), [held] = next.unknown();
    expect(held!.ended).toBe(null);
    process.kill(program.pid!, 'SIGKILL');
    await soon(() => expect(host.log).toContain('ended'));
    await next.connection.ask({ t: 'ping' });
    const again = new Ear();
    next.connection.adopt(held!, { out: 0 }, again);
    await soon(() => expect(again.over).toMatchObject({ signal: 9 }));
    expect(again.text).toBe('one\r\n');
  });

  it('a host that dies takes its programs along, and tm8 hears so when the next one answers', async () => {
    const { host, line, connection, said } = await setUp();
    const [program, ear] = run(connection, start(host, 'echo up; exec cat'));
    await soon(() => expect(ear.text).toBe('up\r\n'));
    const before = Date.now();
    host.process.kill('SIGKILL');
    await soon(() => expect(said.at(-1)).toBe('away'));
    expect(connection.isHere).toBe(false);
    // Nobody is judged before a host has answered.
    expect(ear.over).toBe(null);
    await expect(connection.ask({ t: 'ping' })).rejects.toMatchObject({ code: 'away' });
    await soon(() => expect(alive(program.pid!)).toBe(false));

    const another = new HostProcess(host.socket);
    hosts.push(another);
    await soon(() => expect(said.at(-1)).toBe('here'));
    expect((ear.over as Date).getTime()).toBeGreaterThanOrEqual(before);
    const [, anew] = run(connection, start(another, 'echo again'));
    await soon(() => expect(anew.text).toBe('again\r\n'));
    line.close();
  });

  it('says once why a host is out of reach, and goes on trying', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-no-host-')), path = join(dir, 'host.sock'), said: string[] = [];
    const none = () => undefined;
    const connection = new HostConnection({ path, boot: 'b', server: 'staging', drain: false, log: (line) => { said.push(line); }, here: none, away: none, taken: none });
    open.push(connection, { close: () => { rmSync(dir, { recursive: true, force: true }); } });
    connection.open();
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    expect(said).toEqual([expect.stringContaining('ENOENT')]);

    // Then there is one, and it holds an agent of another server.
    const { host, connection: owner } = await setUp();
    const [program, ear] = run(owner, start(host, 'exec cat'));
    await soon(() => expect(program.pid).not.toBe(null));
    symlinkSync(host.socket, path);
    await soon(() => expect(connection.problem).toBe('This host works for another tm8 (prod).'));
    expect([connection.isHere, alive(program.pid!), said.length]).toEqual([false, true, 2]);
    // Until that one has gone, and its tm8, too.
    program.hangUp();
    await soon(() => expect(ear.over).not.toBe(null));
    owner.noted(program.epoch);
    await owner.close();
    await soon(() => expect([connection.isHere, connection.problem]).toEqual([true, null]));
  });

  it('says why a program did not run, and leaves the host to the tm8 that came last', async () => {
    const { host, line, connection, said } = await setUp();
    const [, ear] = run(connection, start(host, '', { how: 'pipes', file: 'nowhere' }));
    await soon(() => expect(ear.over).toMatchObject({ code: 'ENOENT' }));
    const [mine, mineEar] = run(connection, start(host, 'echo up; exec cat', { id: 'one' }));
    await soon(() => expect(mineEar.text).toBe('up\r\n'));
    const [, twin] = run(connection, start(host, 'exec cat', { id: 'one' }));
    await soon(() => expect(twin.over).toMatchObject({ code: 'lives' }));

    await tm8(line.path, 'the next one');
    await soon(() => expect(said.at(-1)).toBe('taken by the next one'));
    line.cut();
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    expect(said.filter((word) => word === 'here').length).toBe(1);
    expect(alive(mine.pid!)).toBe(true);
  });

  it('a tm8 whose line was broken when a newer one came asks again until it is told, and takes nothing back', async () => {
    const { host, line, connection, said } = await setUp();
    const [mine, ear] = run(connection, start(host, 'echo up; exec cat'));
    await soon(() => expect(ear.text).toBe('up\r\n'));
    line.close();
    await soon(() => expect(connection.isHere).toBe(false));
    const newer = await tm8(host.socket, 'the newer one');
    expect(said).not.toContain('taken by the newer one');
    open.push(new Line(line.path, host.socket));
    await soon(() => expect(said.at(-1)).toBe('taken by the newer one'));
    await newer.connection.ask({ t: 'ping' });
    expect([newer.said, newer.connection.isHere, connection.isOver, alive(mine.pid!)]).toEqual([['here'], true, true, true]);
  });

  it('does not take its own standstill for that of the host', async () => {
    const { host } = await setUp(), { connection, said } = await tm8(host.socket);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const pong = connection.ask({ t: 'ping' });
    // tm8 does nothing for a moment. The answer comes, and lies there unread when the time is up.
    for (const until = performance.now() + 500; performance.now() < until;);
    vi.advanceTimersByTime(10_000);
    vi.useRealTimers();
    expect(await pong).toMatchObject({ t: 'pong' });
    expect(said).toEqual(['here']);
  });

  it('takes whatever the host says for a sign of life, and only silence for none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-made-up-host-')), path = join(dir, 'host.sock');
    let host!: Socket;
    const madeUp = createServer((socket) => {
      host = socket;
      socket.on('error', () => undefined);
      socket.once('data', () => { socket.write(encodeMessage({ t: 'hello', protocol: 1, version: '', boot: 'made up', user: '', uid: 1, home: '', shell: '', path: '', language: '', draining: false, tm8: true, programs: [], left: 0 })); });
    }).listen(path);
    open.push(madeUp, { close: () => { rmSync(dir, { recursive: true, force: true }); } });
    const { connection, said } = await tm8(path), turn = () => new Promise((resolve) => { setImmediate(resolve); });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    // The answer never comes. But the host is there, and has much else to say.
    const answer = connection.ask({ t: 'ping' }).catch((error: HostError) => error.code);
    for (const word of ['one thing', 'another', 'and one more']) {
      vi.advanceTimersByTime(9_000);
      host.write(encodeMessage({ t: 'error', rid: null, code: 'x', message: word }));
      await soon(() => expect(said.at(-1)).toContain(word));
    }
    expect(connection.isHere).toBe(true);
    // Then it says nothing at all any more.
    for (let i = 0; i < 3; i += 1) { vi.advanceTimersByTime(10_000); await turn(); await turn(); }
    vi.useRealTimers();
    expect(await answer).toBe('away');
  });
});
