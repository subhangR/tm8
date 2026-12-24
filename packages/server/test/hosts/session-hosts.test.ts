/**
 * A restart of tm8 with agents in a host: who is taken over, who is ended, and what may not happen while a host is silent.
 *
 * The hosts, the terminals, PtyHostService and SpawnService are the real ones. The database is a few lines here, so that it
 * can be away as well. With the real one, and a tm8 that is killed: test/db/session-hosts.pg.test.ts.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CredentialSessionLauncher, PtyHostService, SpawnService, type GraphPort, type TerminalTag, type TransitionInput } from '@tm8/execution';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/db/types.js';
import { SessionHosts } from '../../src/hosts/index.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 30_000 });

const HOST = fileURLToPath(new URL('../../../host/dist/main.js', import.meta.url));
const NODE = 'prod', MIA = { identityId: 'mia' };
const soon = <T>(look: () => T) => vi.waitFor(look, { timeout: 20_000, interval: 10 });
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** It has ended, whether or not its host has noticed. */
const isOver = (pid: number) => { try { return readFileSync(`/proc/${String(pid)}/stat`, 'utf8').includes(') Z '); } catch { return true; } };
const live =(status: string) => ['spawning', 'running', 'idle'].includes(status);

interface Row {
  kind: 'agent' | 'shell' | 'tool' | 'credential'; status: string; exitCode?: number | null; exitedAt?: string; endedKind?: string | null;
  /** Since when it has its status. */
  since?: string;
}

/** What the record knows of sessions, as far as a takeover asks for it. */
class Record {
  readonly rows = new Map<string, Row>();
  /** Every ending that was written, in order. */
  readonly endings: string[] = [];
  /** Who has done its work and stands idle for longer than its space allows. */
  readonly idle: string[] = [];
  /** How many stops were put on record. */
  commands = 0;
  private gate: Promise<void> = Promise.resolve();
  private away = false;

  goAway(): void { this.away = true; }
  comeBack(): void { this.away = false; }
  /** Nothing is answered until the returned function is called. */
  hold(): () => void {
    let open!: () => void;
    this.gate = new Promise((resolve) => { open = resolve; });
    return open;
  }
  private async answer<T>(give: () => T): Promise<T> {
    await this.gate;
    if (this.away) throw new Error('connect ECONNREFUSED');
    return give();
  }
  private end(id: string, facts: Partial<Row>): void {
    Object.assign(this.rows.get(id)!, facts);
    this.endings.push(id);
  }

  readonly db = {
    rpc: (_claims: unknown, fn: string, args: string[]) => this.answer(() => {
      if (fn === 'live_session_claims') {
        return [...this.rows].filter(([, { status }]) => live(status)).map(([sessionId, { kind, status }]) => ({ sessionId, kind, status, spaceId: 'space', identityId: 'mia', viaLinkId: null }));
      }
      if (fn !== 'list_host_comeback') throw new Error(`nobody asks for ${fn} here`);
      const [, id, lostAt] = args, row = this.rows.get(id!);
      if (!row || !['running', 'idle'].includes(row.status) || (row.since ?? '') > lostAt!) return false;
      this.end(id!, { status: 'failed', endedKind: 'server_restart', exitedAt: lostAt! });
      return true;
    }),
  } as unknown as Pick<Db, 'rpc'>;

  readonly graph = {
    recordCommand: () => this.answer(() => { this.commands += 1; }),
    listCompletedSessionsToClose: () => this.answer(() => this.idle.map((sessionId) => ({ sessionId, minutes: 30 }))),
    transition: (_auth: unknown, input: TransitionInput) => this.answer(() => {
      const row = this.rows.get(input.sessionId);
      if (!row || (!live(row.status) && row.status !== input.status)) throw Object.assign(new Error('illegal transition'), { code: 'invariant_violation' });
      if (live(input.status)) Object.assign(row, { status: input.status, since: new Date().toISOString() });
      else this.end(input.sessionId, { status: input.status, exitCode: input.exitCode, exitedAt: input.exitedAt, endedKind: input.endedKind });
    }),
    listNodeLiveSessions: () => this.answer(() => [...this.rows].filter(([, { status }]) => live(status)).map(([sessionId, { status }]) => ({ sessionId, status }))),
    recordNodeSessionEnding: (_auth: unknown, input: { sessionId: string; status: string; endedKind: string }) => this.answer(() => {
      if (!live(this.rows.get(input.sessionId)!.status)) return { recorded: false, usageFacts: null };
      this.end(input.sessionId, { status: input.status, endedKind: input.endedKind });
      return { recorded: true, usageFacts: null };
    }),
    listKeptLaunches: () => Promise.resolve([]),
    listNodeWorktreeAllocations: () => Promise.resolve([]),
    loadWorkSessionForResume: () => Promise.reject(new Error('this record keeps no launches')),
  } as unknown as GraphPort;
}

describe.runIf(process.platform === 'linux')('a restart of tm8 with agents in a host', () => {
  const closing: Array<() => unknown> = [];
  afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

  function newWorld() {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-session-hosts-')), record = new Record();
    closing.push(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
    const socket = (number: number) => join(dir, `prod-${String(number)}.sock`);
    const host = (number = 1): ChildProcess => {
      const program = spawn(process.execPath, [HOST, '--listen', socket(number)], { env: { PATH: process.env['PATH'] }, stdio: 'ignore' });
      closing.push(() => { program.kill('SIGKILL'); });
      return program;
    };
    /** One line about a host, as a script reads it. Asking takes it from nobody. */
    const ask = (number = 1) => execFileSync(process.execPath, [HOST, '--ask', socket(number)], { encoding: 'utf8', env: {} });

    /** A tm8 that starts. It waits so long for its hosts before it answers anybody. `around` sees to what happens while it judges. */
    async function tm8(ms = 15_000, around: (judge: () => Promise<void>, hosts: SessionHosts) => Promise<void> = (judge) => judge()) {
      const said: string[] = [];
      const hosts = new SessionHosts({ sockets: join(dir, 'prod-*.sock'), nodeId: NODE, db: record.db, boot: randomUUID(), log: (line) => { said.push(line); } });
      let sessions!: SpawnService;
      const pty = new PtyHostService({ agentIsolation: null, open: hosts.open, onSessionStatus: (id, status, exit) => sessions.handlePtyExit(id, status, exit) });
      sessions = new SpawnService({ graph: record.graph, pty, hosts, nodeId: NODE, dataDir: dir, baseUrl: 'http://localhost', env: {} });
      closing.push(() => hosts.close());
      let report!: Awaited<ReturnType<SpawnService['reconcileNodeGhosts']>>;
      const judge = async () => { report = await sessions.reconcileNodeGhosts(MIA); };
      await hosts.arrive({ pty, sessions, judge: () => around(judge, hosts) }, ms);
      return {
        hosts, pty, sessions, said,
        /** Tears the line to the only host, as if either side had hung up. It is tried again at once. */
        tear: () => { (hosts as unknown as { hosts: Array<{ connection: { socket: Socket } }> }).hosts[0]!.connection.socket.destroy(); },
        /** Starts a program for a session, as a launch does. `$1` in it is the folder of the test. */
        start(id: string, command: string, { kind = 'agent', status = 'running', tag = { kind: 'agent' } as TerminalTag } = {}) {
          record.rows.set(id, { kind: kind as Row['kind'], status });
          sessions.adoptSession(MIA, id);
          pty.spawn({ sessionId: id, command: `echo $$ > ${id}.pid; ${command}`, cwd: dir, env: { PATH: process.env['PATH']!, SHELL: '/bin/sh' }, cols: 101, rows: 33, tag });
        },
        text: (id: string, from = -1) => pty.getReplay(id, from)?.data.toString() ?? null,
        /** Whom tm8 found once every host had answered, and whose sessions it ended. It puts its start on record then (main.ts). */
        async judge() {
          await hosts.whole();
          const found = hosts.found();
          hosts.recorded();
          return { retired: report.retired, errors: report.errors, ...found };
        },
      };
    }
    const pid = (id: string) => soon(() => Number(/^(\d+)\n$/.exec(readFileSync(join(dir, `${id}.pid`), 'utf8'))![1]));
    const sign = (name: string) => { writeFileSync(join(dir, name), ''); };
    return { dir, record, host, ask, tm8, pid, sign };
  }
  /** Goes on when the test says so. */
  const until = (name: string) => `while [ ! -e ${name} ]; do sleep 0.01; done`;

  it('takes over what went on, from the byte a browser had, and writes down its end once', async () => {
    const { record, host, ask, tm8, pid, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', `echo one; ${until('go')}; echo two; read -r word; echo "heard $word"; stty size; exit 4`);
    await soon(() => expect(first.text('a')).toBe('one\r\n'));
    const epoch = first.pty.getEpoch('a'), agent = await pid('a');
    await first.hosts.close();
    sign('go');

    const second = await tm8();
    expect(second.said.at(-1)).toBe('1 went on while tm8 was away, 0 ended');
    expect(await second.judge()).toEqual({ retired: 0, errors: [], kept: ['a'], ended: [] });
    await soon(() => expect(second.text('a')).toBe('one\r\ntwo\r\n'));
    expect([second.pty.getEpoch('a'), await pid('a'), alive(agent)]).toEqual([epoch, agent, true]);
    // A browser that had the first five bytes gets the rest and nothing twice.
    expect(second.pty.getReplay('a', 5)).toMatchObject({ base: 5, gap: 0, data: Buffer.from('two\r\n') });
    second.pty.write('a', 'you\r');
    await soon(() => expect(record.rows.get('a')).toMatchObject({ status: 'failed', exitCode: 4, endedKind: 'crashed' }));
    expect(record.endings).toEqual(['a']);
    await soon(() => expect(ask()).toContain('agents=0 others=0 ended=0'));
  });

  it('writes down what ended meanwhile, with its code and its own time, and the host keeps it until the start is recorded', async () => {
    const { record, host, ask, tm8, pid, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', `${until('go')}; echo last words; exit 7`);
    await pid('a');
    await first.hosts.close();
    const before = Date.now();
    sign('go');
    await soon(() => expect(ask()).toContain('ended=1'));
    const after = Date.now();

    const second = await tm8();
    await second.hosts.whole();
    expect(record.rows.get('a')).toMatchObject({ status: 'failed', exitCode: 7 });
    const at = Date.parse(record.rows.get('a')!.exitedAt!);
    expect([at >= before, at <= after]).toEqual([true, true]);
    // Were tm8 to die now, the next one would still have to know that it was not the restart.
    expect(ask()).toContain('ended=1');
    expect(await second.judge()).toEqual({ retired: 0, errors: [], kept: [], ended: ['a'] });
    await soon(() => expect(ask()).toContain('ended=0'));
    expect(record.endings).toEqual(['a']);
  });

  it('writes the end of the program that started last, when one session has ended twice', async () => {
    const { dir, record, host, ask, tm8, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', 'exit 5');
    await soon(() => expect(record.endings).toEqual(['a']));
    // It is resumed. tm8 goes down before its own start is on record, so the host still has the first end, and then a second one.
    first.start('a', `touch up; ${until('go')}; exit 7`);
    await soon(() => readFileSync(join(dir, 'up')));
    await first.hosts.close();
    sign('go');
    await soon(() => expect(ask()).toContain('ended=2'));

    const second = await tm8();
    expect(await second.judge()).toEqual({ retired: 0, errors: [], kept: [], ended: ['a'] });
    expect([record.rows.get('a')!.exitCode, record.endings]).toEqual([7, ['a', 'a']]);
    await soon(() => expect(ask()).toContain('ended=0'));
  });

  it('ends whom somebody stopped while tm8 could not reach it, and starts nobody until it is gone', async () => {
    const { record, host, tm8, pid, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', `trap '${until('go')}; exit' HUP; while :; do sleep 0.05; done`);
    first.start('login', 'exec cat', { kind: 'credential', tag: { kind: 'login' } });
    const [agent, login] = [await pid('a'), await pid('login')];
    await first.hosts.close();
    record.rows.get('a')!.status = 'exited';

    const second = await tm8(500);
    await soon(() => expect(alive(login)).toBe(false));
    expect([second.pty.hasSession('a'), second.hosts.away()]).toEqual([false, expect.stringContaining('taking over')]);
    await expect(second.sessions.resume(MIA, { sessionId: 'a' })).rejects.toMatchObject({ detail: { reason: 'host_away' } });
    sign('go');
    await second.hosts.whole();
    expect(alive(agent)).toBe(false);
    // The login has no terminal any more, and its session is closed like any other.
    expect(await second.judge()).toMatchObject({ retired: 1 });
    expect(record.endings).toEqual(['login']);
  });

  it.each([['still writes its end', false], ['has written its end by then', true]])('does not lose a start that waited for the former one, when that one %s', async (_when, over) => {
    const { record, host, ask, tm8, pid, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', `trap '${until('go')}; exit 0' HUP; while :; do sleep 0.05; done`);
    const former = await pid('a');
    // It is stopped and started again, and tm8 goes down in the seconds between.
    first.pty.kill('a');
    first.start('a', 'echo the next one; exec cat');
    await soon(() => expect(ask()).toContain('agents=1'));
    await first.hosts.close();
    if (over) {
      sign('go');
      await soon(() => expect(isOver(former)).toBe(true));
      await wait(300);
    }

    const second = await tm8(over ? undefined : 500);
    if (!over) {
      expect([second.pty.hasSession('a'), second.hosts.away()]).toEqual([false, expect.stringContaining('taking over')]);
      sign('go');
    }
    // The record has it at work, and nobody is there. So it went down with the restart, and an agent comes back after that.
    expect(await second.judge()).toEqual({ retired: 1, errors: [], kept: [], ended: [] });
    expect([record.rows.get('a')!.endedKind, record.endings, isOver(former)]).toEqual(['server_restart', ['a'], true]);
    await soon(() => expect(ask()).toContain('agents=0 others=0 ended=0'));
  });

  it('knows whether a start that tm8 did not see through has succeeded', async () => {
    const { record, host, tm8, pid } = newWorld();
    host();
    const first = await tm8();
    first.start('told', 'echo working; exec cat', { status: 'spawning' });
    first.start('untold', 'echo ready; exec cat', { status: 'spawning', tag: { kind: 'agent', typed: true } });
    const [told, untold] = [await pid('told'), await pid('untold')];
    await first.hosts.close();

    const second = await tm8();
    expect(await second.judge()).toMatchObject({ retired: 1, kept: ['told'] });
    expect([alive(told), alive(untold)]).toEqual([true, false]);
    expect([record.rows.get('told')!.status, record.rows.get('untold')!.status]).toEqual(['running', 'failed']);
  });

  it('judges nobody while a host is silent, and takes everybody over when it answers', async () => {
    const { record, host, tm8, pid, sign } = newWorld();
    const program = host();
    const first = await tm8();
    first.start('stays', 'exec cat');
    first.start('ends', `${until('go')}; exit 7`);
    const [goesOn, ends] = [await pid('stays'), await pid('ends')];
    await first.hosts.close();
    sign('go');
    program.kill('SIGSTOP');
    await soon(() => expect(isOver(ends)).toBe(true));

    const begun = Date.now(), second = await tm8(500);
    expect(Date.now() - begun).toBeLessThan(5_000);
    expect(second.said.at(-1)).toMatch(/^0 went on while tm8 was away, 0 ended\. tm8 cannot reach the program that holds its agents.*It goes on trying\.$/);
    const { sessions } = second, away = { detail: { reason: 'host_away' } };
    // Nobody starts.
    await expect(sessions.resume(MIA, { sessionId: 'stays' })).rejects.toMatchObject(away);
    await expect(sessions.spawn(MIA, { spaceId: 'space', teamMemberId: 'mate' })).rejects.toMatchObject(away);
    await expect(sessions.startShell(MIA, { spaceId: 'space', projectId: null })).rejects.toMatchObject(away);
    expect(() => { second.pty.spawn({ sessionId: 'stays', command: 'true', cwd: '/', env: {} }); }).toThrow(expect.objectContaining(away));
    // Nobody is ended, and no login is taken from him.
    expect(await sessions.reconcileNodeGhosts(MIA)).toMatchObject({ retired: 0, errors: [{ message: expect.stringContaining('cannot reach') }] });
    expect(await sessions.reapLostSessions(MIA, { staleAfterMs: 0 })).toMatchObject({ retired: 0, candidates: 0 });
    await expect(sessions.markLost(MIA, 'stays')).rejects.toMatchObject(away);
    await expect(sessions.terminate(MIA, 'stays')).rejects.toMatchObject(away);
    let swept = false;
    const sweeps = Promise.all([sessions.sweepCodexHomeSecrets(), sessions.sweepSpaceSessionSecrets()]).then(() => { swept = true; });
    await wait(100);
    expect([record.endings, alive(goesOn), swept]).toEqual([[], true, false]);

    program.kill('SIGCONT');
    await sweeps;
    const { retired, errors, kept, ended } = await second.judge();
    // Whether the host has noticed that one of them ended, in the moment in which it is asked, is a matter of luck.
    expect([retired, errors, kept.includes('stays'), [...kept, ...ended].sort()]).toEqual([0, [], true, ['ends', 'stays']]);
    await soon(() => expect([record.endings, record.rows.get('ends')!.exitCode, second.hosts.away()]).toEqual([['ends'], 7, null]));
  });

  it('starts nobody before it is judged who of the former ones is gone, and counts nobody new among them', async () => {
    const { record, host, tm8, pid } = newWorld();
    host();
    record.rows.set('gone', { kind: 'agent', status: 'running' });
    // The host holds nobody, so everybody is taken over. But the record takes its time to say whom it has as live.
    const open = record.hold(), second = await tm8(500), { hosts, sessions } = second;
    const not = { message: expect.stringContaining('looking who of its agents still lives') as string, detail: { reason: 'host_away' } };
    await soon(() => expect(hosts.away()).toBe(null));
    await expect(sessions.resume(MIA, { sessionId: 'gone' })).rejects.toMatchObject(not);
    await expect(sessions.spawn(MIA, { spaceId: 'space', teamMemberId: 'mate' })).rejects.toMatchObject(not);
    await expect(sessions.startShell(MIA, { spaceId: 'space', projectId: null })).rejects.toMatchObject(not);
    open();
    await soon(() => expect(hosts.mayNotStart()).toBe(null));
    expect(record.endings).toEqual(['gone']);
    second.start('new', 'exec cat');
    await pid('new');
    expect(await second.judge()).toEqual({ retired: 1, errors: [], kept: [], ended: [] });
  });

  it('judges once more when a host fell over in the middle of it, also when that one is back before it is through', async () => {
    const { record, host, tm8 } = newWorld();
    const program = host();
    record.rows.set('gone', { kind: 'agent', status: 'running' });
    let rounds = 0;
    const only = await tm8(30_000, async (judge, hosts) => {
      rounds += 1;
      if (rounds > 1) return judge();
      program.kill('SIGKILL');
      await soon(() => expect(hosts.away()).toContain('cannot reach'));
      await judge();
      expect(record.endings).toEqual([]);
      host();
      await soon(() => expect(hosts.away()).toBe(null));
    });
    // Without that it reads "running" for ten minutes, and then as lost, which nobody brings back.
    expect(await only.judge()).toEqual({ retired: 1, errors: [], kept: [], ended: [] });
    expect([rounds, record.endings, record.rows.get('gone')!.endedKind]).toEqual([2, ['gone'], 'server_restart']);
  });

  it.each([['has just fallen silent', false], ['is out of reach', true]])('ends nobody whose host %s, and writes nothing that says otherwise', async (_how, noticed) => {
    const { record, host, tm8, pid } = newWorld();
    const program = host(), only = await tm8(), { sessions } = only;
    only.start('a', 'exec cat');
    const agent = await pid('a');
    program.kill('SIGSTOP');
    if (noticed) {
      only.tear();
      await soon(() => expect(only.hosts.away()).toContain('cannot reach'));
    } else expect(only.hosts.away()).toBe(null); // By itself tm8 notices that after 25 seconds. A stop asks.
    await expect(sessions.terminate(MIA, 'a')).rejects.toMatchObject({ message: expect.stringContaining('cannot reach'), detail: { reason: 'host_away' } });
    expect([record.rows.get('a')!.status, record.endings, record.commands, alive(agent)]).toEqual(['running', [], 0, true]);

    program.kill('SIGCONT');
    await soon(() => expect(only.hosts.away()).toBe(null));
    only.pty.write('a', 'still here\r');
    await soon(() => expect(only.text('a')).toContain('still here\r\nstill here'));
    await sessions.terminate(MIA, 'a');
    expect(record.rows.get('a')).toMatchObject({ status: 'exited', endedKind: 'stopped_by_operator' });
    await soon(() => expect(alive(agent)).toBe(false));
  });

  it('ends whoever must not go on as soon as it can reach him, and says until then that he lives', async () => {
    const { record, host, tm8, pid } = newWorld();
    const program = host(), only = await tm8(), { sessions } = only;
    only.start('revoked', 'exec cat');
    only.start('done', 'exec cat');
    only.start('login', 'exec cat', { kind: 'credential', tag: { kind: 'login' } });
    const [revoked, done, login] = [await pid('revoked'), await pid('done'), await pid('login')];
    program.kill('SIGSTOP');
    only.tear();
    await soon(() => expect(only.hosts.away()).toContain('cannot reach'));
    // Its credential was taken away.
    expect(await sessions.containCredentialSession('revoked', 'space_credential_deleted')).toEqual({ outcome: 'error', recorded: false, reason: 'host_away' });
    // Its work is done, and it stands idle.
    record.idle.push('done');
    expect(await sessions.closeIdleCompletedSessions(MIA)).toMatchObject({ retired: 0, errors: [{ message: expect.stringContaining('cannot reach') }] });
    // Somebody closes his login. That one is told of a kill that failed, and writes no end.
    expect(new CredentialSessionLauncher({ pty: only.pty }).terminate('login')).toBe('error');
    // One that this tm8 was just starting lives nowhere else. So its failure is written at once.
    record.rows.set('never', { kind: 'tool', status: 'running' });
    sessions.adoptToolSession(MIA, 'never');
    await sessions.terminate(MIA, 'never', { terminalStatus: 'failed' });
    expect([record.endings, alive(revoked), alive(done), alive(login)]).toEqual([['never'], true, true, true]);

    program.kill('SIGCONT');
    await soon(() => expect([alive(revoked), alive(login), record.rows.get('revoked')]).toMatchObject([false, false, { status: 'failed', endedKind: 'credential_revoked' }]));
    expect(await sessions.closeIdleCompletedSessions(MIA)).toMatchObject({ retired: 1, errors: [] });
    await soon(() => expect(alive(done)).toBe(false));
    expect(record.endings).toEqual(['never', 'revoked', 'done']);
  });

  it('never holds agents itself where a host should be, and finds the host when it comes', async () => {
    const { record, host, tm8 } = newWorld();
    record.rows.set('a', { kind: 'agent', status: 'running' });
    const alone = await tm8(100);
    expect(alone.hosts.away()).toMatch(/finds no program that holds its agents \(.*prod-\*\.sock\)/);
    expect(() => { alone.pty.spawn({ sessionId: 'b', command: 'true', cwd: '/', env: {} }); }).toThrow('finds no program');
    expect(await alone.sessions.reconcileNodeGhosts(MIA)).toMatchObject({ retired: 0 });
    host();
    // It holds nobody. So the one of the record is gone.
    expect(await alone.judge()).toMatchObject({ retired: 1, kept: [] });
    expect(record.rows.get('a')).toMatchObject({ endedKind: 'server_restart' });
  });

  it('waits for a database that is away, and ends nobody meanwhile', async () => {
    const { record, host, tm8, pid } = newWorld();
    host();
    const first = await tm8();
    first.start('a', 'exec cat');
    const agent = await pid('a');
    await first.hosts.close();
    record.goAway();
    const second = await tm8(1_000);
    expect(second.hosts.away()).toContain('taking over');
    expect(second.said).toContainEqual(expect.stringContaining('waiting for the database'));
    record.comeBack();
    expect(await second.judge()).toMatchObject({ retired: 0, kept: ['a'] });
    expect(alive(agent)).toBe(true);
  });

  it('takes everybody over once, also when the connection breaks in the middle of it', async () => {
    const { record, host, tm8, pid, sign } = newWorld();
    host();
    const first = await tm8();
    first.start('a', 'exec cat');
    first.start('b', `${until('go')}; exit 7`);
    const [a, b] = [await pid('a'), await pid('b')];
    await first.hosts.close();
    const open = record.hold(), second = await tm8(500);
    // tm8 has heard of both and waits for the database. Now the line breaks, one of them ends, and the host tells anew.
    const { connection } = (second.hosts as unknown as { hosts: Array<{ connection: { socket: Socket; isHere: boolean } }> }).hosts[0]!;
    const { socket } = connection;
    socket.destroy();
    sign('go');
    await soon(() => expect([alive(b), connection.isHere, connection.socket !== socket]).toEqual([false, true, true]));
    open();
    expect(await second.judge()).toEqual({ retired: 0, errors: [], kept: ['a'], ended: ['b'] });
    expect([record.endings, alive(a)]).toEqual([['b'], true]);
  });

  it('ends the sessions of a host that ended, with the moment of its end, before anybody starts in the next one', async () => {
    const { record, host, tm8, pid } = newWorld();
    const program = host(), only = await tm8();
    await only.judge();
    only.start('a', 'exec cat');
    const agent = await pid('a'), before = Date.now();
    record.goAway();
    program.kill('SIGKILL');
    await soon(() => expect(alive(agent)).toBe(false));
    await soon(() => expect(only.hosts.away()).toContain('cannot reach'));
    host();
    await soon(() => expect(only.hosts.away()).toContain('taking over'));
    await expect(only.sessions.resume(MIA, { sessionId: 'a' })).rejects.toMatchObject({ detail: { reason: 'host_away' } });
    record.comeBack();
    await soon(() => expect(only.hosts.away()).toBe(null));
    expect(record.rows.get('a')).toMatchObject({ status: 'failed', endedKind: 'server_restart' });
    expect(Date.parse(record.rows.get('a')!.exitedAt!) - before).toBeLessThan(5_000);
    expect(record.endings).toEqual(['a']);
    only.start('b', 'echo here; exec cat');
    await soon(() => expect(only.text('b')).toBe('here\r\n'));
  });

  it('ends one, too, whose row said running only after its host had ended', async () => {
    const { record, host, tm8, pid } = newWorld();
    const program = host(), only = await tm8();
    await only.judge();
    only.start('shell', 'exec cat', { kind: 'shell', status: 'spawning', tag: { kind: 'shell' } });
    await pid('shell');
    program.kill('SIGKILL');
    await soon(() => expect(only.hosts.away()).toContain('cannot reach'));
    // Whoever started it did not know yet. Later than the break by the clock, too.
    await wait(5);
    await record.graph.transition(MIA, { sessionId: 'shell', status: 'running' });
    host();
    await soon(() => expect(only.hosts.away()).toBe(null));
    expect(record.rows.get('shell')).toMatchObject({ status: 'failed', endedKind: 'crashed' });
    expect(record.endings).toEqual(['shell']);
  });

  it('starts new agents in the newest host, and goes on with those in the one before', async () => {
    const { host, ask, tm8, pid } = newWorld();
    host(9);
    const first = await tm8();
    first.start('old', 'exec cat');
    const old = await pid('old');
    await first.hosts.close();
    host(10);
    await soon(() => { ask(10); });

    const second = await tm8();
    expect(await second.judge()).toMatchObject({ kept: ['old'] });
    second.start('new', 'exec cat');
    await pid('new');
    expect([ask(9), ask(10)]).toEqual([
      'protocol=1 agents=1 others=0 ended=0 draining=yes tm8=yes\n', 'protocol=1 agents=1 others=0 ended=0 draining=no tm8=yes\n',
    ]);
    second.pty.write('old', 'still here\r');
    await soon(() => expect(second.text('old')).toContain('still here\r\nstill here'));
    expect(alive(old)).toBe(true);
  });

  it('lets an agent finish in the one host before the same one starts in the next', async () => {
    const { dir, host, ask, tm8, pid } = newWorld();
    host(1);
    const first = await tm8();
    first.start('a', `trap 'sleep 1; echo the former has written its end >> talk; exit 0' HUP; echo up; while :; do sleep 0.05; done`);
    const former = await pid('a');
    await soon(() => expect(first.text('a')).toContain('up'));
    await first.hosts.close();
    host(2);
    await soon(() => { ask(2); });

    const second = await tm8();
    expect(await second.judge()).toMatchObject({ kept: ['a'] });
    second.pty.kill('a');
    second.start('a', 'echo the next one begins >> talk; read -r word; echo "heard $word"; exec cat');
    second.pty.write('a', 'early\r');
    await soon(() => expect(second.text('a')).toContain('heard early'));
    expect(readFileSync(join(dir, 'talk'), 'utf8')).toBe('the former has written its end\nthe next one begins\n');
    expect([alive(former), ask(1), ask(2)]).toEqual([false, expect.stringContaining('agents=0 others=0'), expect.stringContaining('agents=1 others=0')]);
  });

  it('ends with a tool run what it has left, also while tm8 is away', async () => {
    const { host, tm8, pid, sign } = newWorld();
    host();
    const only = await tm8();
    const leaves = (id: string) => `trap '' HUP; sleep 300 & echo $! > ${id}.pid; ${until('go')}`;
    only.start('run', leaves('left-by-run'), { kind: 'tool', tag: { kind: 'tool', label: 'a run', keepOpen: false, secrets: true } });
    only.start('shell', leaves('left-by-shell'), { kind: 'shell', tag: { kind: 'shell' } });
    const [ofRun, ofShell] = [await pid('left-by-run'), await pid('left-by-shell')];
    await only.hosts.close();
    sign('go');
    await soon(() => expect(isOver(ofRun)).toBe(true));
    // What a person has left running in a shell is his own business.
    expect(alive(ofShell)).toBe(true);
    process.kill(ofShell, 'SIGKILL');
  });

  it('touches nobody any more when another tm8 has the hosts', async () => {
    const { record, host, tm8, pid } = newWorld();
    host();
    const first = await tm8();
    first.start('a', 'exec cat');
    const agent = await pid('a');
    const second = await tm8();
    expect(await second.judge()).toMatchObject({ kept: ['a'] });
    await soon(() => expect(first.hosts.away()).toContain('Another tm8 has the agents'));
    expect(await first.sessions.reconcileNodeGhosts(MIA)).toMatchObject({ retired: 0 });
    await expect(first.sessions.resume(MIA, { sessionId: 'a' })).rejects.toMatchObject({ detail: { reason: 'host_away' } });
    await expect(first.sessions.terminate(MIA, 'a')).rejects.toMatchObject({ detail: { reason: 'host_away' } });
    expect([record.endings, alive(agent), second.hosts.away()]).toEqual([[], true, null]);
  });

  it('has the screen of a terminal that printed more than anybody keeps, and says so when a part is missing', async () => {
    const { host, tm8, sign } = newWorld();
    host();
    const first = await tm8();
    const lines = (from: number, to: number) => `i=${String(from)}; while [ $i -lt ${String(to)} ]; do echo "line $i ........................................................"; i=$((i+1)); done`;
    // 1.4 MB, so there is a picture at 1 MB. Then, with nobody there, 0.3 MB more.
    first.start('a', `${lines(0, 20_000)}; echo first part; ${until('go')}; ${lines(20_000, 24_000)}; echo second part; exec cat`);
    await soon(() => expect(first.text('a')).toContain('first part'));
    await first.hosts.close();
    sign('go');
    const second = await tm8();
    await second.judge();
    await soon(() => expect(second.text('a')).toContain('second part'));
    const screen = (await second.pty.readScreen('a'))!.trimEnd().split('\n');
    expect(screen.at(-1)).toBe('second part');
    expect(screen.at(-2)).toMatch(/^line 23999 /);
    expect(second.said.some((line) => line.includes('missing'))).toBe(false);
  });

  it('has a program draw its screen again when a part of what it printed is missing', async () => {
    const { host, tm8, sign, pid } = newWorld();
    host();
    const first = await tm8();
    first.start('a', `trap 'stty size' WINCH; echo ready; ${until('go')}; yes 0123456789 | head -c 3000000; echo $$ > printed.pid; while :; do sleep 0.05; done`);
    await soon(() => expect(first.text('a')).toContain('ready'));
    await first.hosts.close();
    sign('go');
    await pid('printed');
    const second = await tm8();
    await second.judge();
    expect(second.said).toContainEqual(expect.stringMatching(/bytes of a are missing/));
    // It sees another size, and then its own.
    await soon(() => expect(second.text('a')).toMatch(/34 101\r\n33 101\r\n$/));
  });
});
