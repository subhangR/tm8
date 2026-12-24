// Nothing that arrives on the socket ends the host, and with it everybody. After each deploy a newer tm8 speaks to an older
// host. So here every message comes with every field missing, of another kind and too long, to a real host with an agent in it.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { RULES } from '../src/check.js';
import type { FromHost, ToHost } from '../src/protocol.js';
import { file, HostProcess, soon, Tm8 } from './tm8.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

const KB = 1024, long = (bytes: number) => 'x'.repeat(bytes);
const ONE_OF_EACH_KIND = [null, 5, 'text', true, ['text'], { name: 'text' }];
const kindOf = (value: unknown) => (value === null || Array.isArray(value) ? JSON.stringify(value).slice(0, 1) : typeof value);

describe.runIf(process.platform === 'linux')('a message that is not as it should be', () => {
  let host: HostProcess, tm8: Tm8, epoch: string;
  beforeAll(async () => {
    host = new HostProcess();
    tm8 = await host.tm8();
    ({ epoch } = await tm8.start(host, 'exec cat'));
  });
  afterAll(() => {
    tm8.socket.destroy();
    host.end();
  });

  /** One of each, as it should be. What stands in the second list may be left out. */
  const samples = (): Record<Exclude<ToHost['t'], 'hello'>, [Record<string, unknown>, string[]]> => ({
    start: [
      { rid: 1, id: 'x', epoch: 'x', tag: { kind: 'agent' }, how: 'terminal', file: '/bin/sh', args: ['-c', 'exec cat'], cwd: host.dir, env: host.env,
        cols: 80, rows: 24, memory: 1e9, processes: 100, leftoversMs: 1_000, bound: false, endsGroup: false },
      ['tag', 'cols', 'rows', 'memory', 'processes', 'leftoversMs', 'bound', 'endsGroup'],
    ],
    resize: [{ epoch, cols: 90, rows: 20 }, []],
    signal: [{ epoch, signal: 'SIGWINCH', group: false }, ['group']],
    end: [{ epoch }, []],
    close: [{ epoch }, []],
    output: [{ rid: 1, epoch, stream: 'out', from: 0 }, []],
    mark: [{ epoch, at: 0, note: '' }, []],
    note: [{ rid: 1, epoch }, []],
    noted: [{ epoch }, []],
    ping: [{ rid: 1 }, []],
    file: [{ rid: 1, name: 'stat', args: ['/'] }, []],
    read: [{ rid: 1, file: '/etc/hostname', from: 0, length: 5, flags: 0 }, ['from', 'length', 'flags']],
    write: [{ rid: 1, file: join(host.dir, 'written'), bytes: 0, flags: 0, mode: 0, more: false }, ['flags', 'mode', 'more']],
    shut: [{ rid: 1, file: 7 }, []],
    run: [{ rid: 1, file: 'true', args: [], cwd: host.dir, env: host.env, input: 0, timeoutMs: 1_000, maxBytes: 0 }, ['cwd', 'input']],
    cancel: [{ rid: 1 }, []],
  });
  /** An open file has a number, and what a call to a file is given is looked at where it is made. */
  const isFine = (t: string, field: string, value: unknown) =>
    (['read', 'write'].includes(t) && field === 'file' && value === 5) || (t === 'file' && field === 'args' && Array.isArray(value));
  /** Beside another kind of thing: what is of the right kind, and wrong all the same. */
  const WRONG: Record<string, unknown[]> = {
    rid: [-1, 1.5], id: ['', 'two\nlines', long(300)], epoch: ['', 'two\nlines', long(300)], tag: [long(5 * KB)], how: ['somehow'],
    file: ['', '/bin/sh\0', long(5 * KB)], cwd: ['', '/\0', long(5 * KB)],
    args: [[5], ['-c', null], ['-c', ['x']], ['-c', 'x\0'], ['-c', long(200 * KB)]],
    env: [{ A: 5 }, { A: null }, { '': 'x' }, { 'A=B': 'x' }, { A: 'x\0' }, { A: long(200 * KB) }],
    cols: [-1, 1.5], rows: [-1, 1.5], memory: [0, 1.5], processes: [0, 1.5], leftoversMs: [-1, 1.5],
    signal: ['', 'SIGNOTHING'], stream: ['in'], from: [-1, 1.5], at: [-1, 1.5], note: [long(9_000 * KB)],
    name: ['open', 'constructor'], length: [-1, 1.5], flags: [-1, 1.5], mode: [-1, 1.5], bytes: [-1, 1.5], input: [-1, 1.5], timeoutMs: [0, 1.5], maxBytes: [-1, 1.5],
  };

  /** What the host answers to this, and to nothing else: a question comes right behind it. */
  async function answerTo(message: object): Promise<FromHost[]> {
    const before = tm8.heard.length;
    tm8.say(message as ToHost);
    await tm8.ask({ t: 'ping' });
    return tm8.heard.slice(before, -1);
  }

  it('there is a sample of each', () => {
    const { hello: _hello, ...rules } = RULES;
    const fields = Object.entries(samples()).map(([t, [sample]]) => [t, Object.keys(sample).sort()]);
    expect(Object.fromEntries(fields)).toEqual(Object.fromEntries(Object.entries(rules).map(([t, looks]) => [t, Object.keys(looks).sort()])));
  });

  it.each([
    'start', 'resize', 'signal', 'end', 'close', 'output', 'mark', 'note', 'noted', 'ping', 'file', 'read', 'write', 'shut', 'run', 'cancel',
  ] as const)('%s: each field missing, of another kind, or too much is refused by name, and that is all', async (t) => {
    const [sample, optional] = samples()[t];
    for (const [field, right] of Object.entries(sample)) {
      const wrong = [...ONE_OF_EACH_KIND.filter((value) => kindOf(value) !== kindOf(right) && field !== 'tag'), ...(WRONG[field] ?? [])]
        .filter((value) => !isFine(t, field, value));
      const messages = wrong.map((value) => ({ t, ...sample, [field]: value }));
      if (!optional.includes(field)) messages.push({ t, ...sample, [field]: undefined });
      for (const message of messages) {
        const { rid } = message as { rid?: unknown }, what = JSON.stringify(message[field as keyof typeof message])?.slice(0, 40);
        expect(await answerTo(message), `${field}: ${String(what)}`).toEqual([
          { t: 'error', rid: typeof rid === 'number' ? rid : null, code: 'wrong', message: expect.stringMatching(new RegExp(`^The message '${t}' is wrong: ${field}\\b.*\\.$`)) },
        ]);
      }
    }
  });

  it('takes an argument and a value as long as the kernel takes them, and not a byte more', async () => {
    const most = 128 * KB - 1, start = (one: number, value: number) => {
      const epoch = randomUUID();
      return tm8.ask({ ...samples().start[0], t: 'start', id: epoch, epoch, args: ['-c', 'exit 7 #'.padEnd(one, 'x')], env: { ...host.env, LONG: long(value) } } as never);
    };
    const longest = await start(most, most - '+LONG='.length) as { epoch: string };
    expect((await tm8.end(longest.epoch)).ended).toMatchObject({ code: 7 });
    expect(await start(most + 1, 1)).toMatchObject({ t: 'error', code: 'wrong' });
    expect(await start(8, most - '+LONG='.length + 1)).toMatchObject({ t: 'error', code: 'wrong' });
  });

  it('what nobody here knows is refused by name, and more than is asked for does no harm', async () => {
    expect(await answerTo({ t: 'constructor', rid: 7 })).toEqual([{ t: 'error', rid: 7, code: 'unknown', message: `This host does not know 'constructor'.` }]);
    for (const nothing of [null, 5, 'text', [], {}, { t: null }, { t: ['ping'] }]) {
      expect(await answerTo(nothing as object)).toEqual([{ t: 'error', rid: null, code: 'unknown', message: expect.stringMatching(/^This host does not know /) }]);
    }
    expect(await answerTo({ t: 'resize', epoch, cols: 90, rows: 20, pixels: [1, 2], theme: null })).toEqual([]);
    // Of a program that has gone nobody needs to hear: it can go at any moment.
    for (const message of [{ t: 'resize', cols: 9, rows: 9 }, { t: 'signal', signal: 'SIGTERM' }, { t: 'end' }, { t: 'close' }, { t: 'noted' }, { t: 'mark', at: 0, note: '' }]) {
      expect(await answerTo({ ...message, epoch: 'gone' })).toEqual([]);
    }
  });

  it('a first word that is wrong is refused by name, and leaves the host to the tm8 that has it', async () => {
    for (const wrong of [{ boot: 5 }, { boot: 'two\nlines' }, { boot: '' }, { boot: long(300) }, { server: null }, { server: ['prod'] }, { drain: 'no' }]) {
      const other = await Tm8.connect(host.socket, randomUUID(), wrong);
      expect(other.heard).toEqual([{ t: 'error', rid: null, code: 'wrong', message: expect.stringMatching(new RegExp(`^The message 'hello' is wrong: ${Object.keys(wrong)[0]!} .*\\.$`)) }]);
      await soon(() => expect(other.socket.closed).toBe(true));
    }
    expect((await Tm8.connect(host.socket, randomUUID(), { protocol: '1' })).heard).toMatchObject([{ t: 'error', code: 'protocol' }]);
    expect(tm8.said('taken')).toEqual([]);
  });

  it('and all that time the agent was at work, and nothing private came into the journal', async () => {
    for (const start of [{ env: { ...host.env, TOKEN: 'a-token\0' } }, { args: ['-c', 'a prompt\0'] }, { file: '/nowhere/a-file', how: 'pipes' }]) {
      expect(await tm8.ask({ t: 'start', ...samples().start[0], ...start } as never)).toMatchObject({ t: 'error' });
    }
    const other = await Tm8.connect(host.socket);
    const body = Buffer.from('{"t":"start","env":{"TOKEN":"a-token" oops}}'), head = Buffer.alloc(5);
    head.writeUInt32BE(body.length + 1, 0);
    head[4] = 1;
    other.socket.write(Buffer.concat([head, body]));
    await soon(() => expect(other.socket.closed).toBe(true));

    tm8.type(epoch, 'still here\r', 0);
    await soon(() => expect(tm8.text(epoch)).toContain('still here\r\nstill here'));
    const { epoch: next } = await tm8.start(host, 'echo a new one > new; exec cat', { id: 'a new one' });
    await soon(() => expect(file(host, 'new')).toBe('a new one\n'));
    expect(next).toBeTruthy();
    expect(host.log).toContain('start was refused: wrong');
    expect(host.log).not.toMatch(/a-token|a prompt|a-file|unexpected|two/);
  });
});
