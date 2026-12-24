/**
 * A deploy of tm8 ends no agent (490), as a person sees it: tm8 as a program of its own, a host beside it, a real database,
 * and agents, a shell and a tool run in real terminals. tm8 is killed and started again, and stopped and started again.
 *
 * Who is taken over and who is not, piece by piece: test/hosts/session-hosts.test.ts.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PTY_GRANT_PROTOCOL_PREFIX, PTY_WS_PROTOCOL, type StreamAttachGrant, type ToolRun, type ToolView } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createW1ScratchDatabase, migrationFiles, REPO_ROOT, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });

const soon = <T>(look: () => T | Promise<T>, timeout = 60_000) => vi.waitFor(look, { timeout, interval: 50 });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const parentOf = (pid: number) => Number(/\) \S (\d+)/.exec(readFileSync(`/proc/${String(pid)}/stat`, 'utf8'))![1]);

/** An agent: it counts until it is to be quiet, repeats what it is told, and ends when a file says with what. In a chat it thinks without end. */
const CLAUDE = (dir: string) => `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
if (process.argv.includes('--input-format')) return void process.stdin.resume().on('end', () => process.exit());
if (!process.env.TM8_SESSION_ID) { console.log('2.1.0 (Claude Code)'); process.exit(0); }
const me = ${JSON.stringify(dir)} + '/' + process.env.TM8_SESSION_ID;
let i = 0;
setInterval(() => {
  if (existsSync(me + '.end')) process.exit(Number(readFileSync(me + '.end', 'utf8')));
  if (!existsSync(me + '.quiet')) console.log('line ' + (i += 1));
}, 50);
require('node:readline').createInterface({ input: process.stdin }).on('line', (word) => {
  console.log('heard ' + word);
  appendFileSync(me + '.heard', word + '\\n');
});
appendFileSync(me + '.starts', process.pid + '\\n');
writeFileSync(me + '.pid', process.pid + '\\n');
`;

interface Row { status: string; exit_code: number | null; ended_kind: string | null; started_at: Date; exited_at: Date | null }

describe.runIf(process.platform === 'linux')('a deploy of tm8 with agents in a host', () => {
  let dir: string, port: number, database: W1ScratchDatabase, host: ChildProcess, tm8: ChildProcess, spaceId: string, teammate: string;
  const programs: ChildProcess[] = [];

  function startHost(): void {
    host = spawn(process.execPath, [join(REPO_ROOT, 'packages/host/dist/main.js'), '--listen', join(dir, 'prod-1.sock')], { env: { PATH: process.env['PATH'] }, stdio: 'ignore' });
    programs.push(host);
  }
  const starts = () => database.query<{ kept_sessions: string[] | null }>('select kept_sessions from public.telemetry_starts order by started_at');
  const inHosts = () => ({ TM8_SESSION_HOSTS: join(dir, 'prod-*.sock') });
  /** The same port, the same folder, the same settings. */
  function runTm8(settings: Record<string, string>) {
    const said = { log: '' }, program = spawn(process.execPath, [join(REPO_ROOT, 'packages/server/dist/index.js')], {
      env: {
        PATH: `${join(dir, 'bin')}:${process.env['PATH']!}`, HOME: join(dir, 'home'), SHELL: '/bin/bash', LANG: 'C.UTF-8',
        TM8_ENV: 'dev', TM8_BIND: '127.0.0.1', TM8_PORT: String(port), TM8_PREVIEW_PORT: '0', TM8_DATA_DIR: join(dir, 'data'),
        TM8_DATABASE_URL: database.url, TM8_DELIVERY_DATABASE_URL: database.url.replace(/\/\/[^@/]+@/, '//tm8_delivery_worker@'),
        TM8_NODE_AGENT_LOGIN_CHECK: '0', ...settings,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [program.stdout, program.stderr]) stream.on('data', (chunk: Buffer) => { said.log += chunk.toString(); });
    programs.push(program);
    return { program, said };
  }
  async function startTm8(settings: Record<string, string> = inHosts(), meanwhile?: (said: { log: string }) => Promise<void>): Promise<void> {
    const before = (await starts()).length, { program, said } = runTm8(settings);
    tm8 = program;
    await meanwhile?.(said);
    // Once its start is on record it is done with whoever was there before. After that line it hears when it is to stop.
    await soon(async () => {
      if (program.exitCode !== null || !said.log.includes('tm8-server listening on') || (await starts()).length === before) throw new Error(`tm8 is not there: ${said.log}`);
    }, 120_000);
  }
  async function stop(program: ChildProcess, signal: NodeJS.Signals): Promise<void> {
    const gone = once(program, 'exit');
    program.kill(signal);
    await gone;
  }
  async function request<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${String(port)}${path}`, {
      method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientMutationId: randomUUID(), ...body }) } : {}),
    });
    const { data, error } = await response.json() as { data?: T; error?: unknown };
    if (!response.ok) throw new Error(`${method} ${path}: ${String(response.status)} ${JSON.stringify(error)}`);
    return data!;
  }
  const row = async (id: string) => (await database.query<Row>('select status, exit_code, ended_kind, started_at, exited_at from public.work_sessions where entity_id = $1', [id]))[0]!;
  const comebacks = () => database.query<{ session_id: string; state: string; listed_by: string }>('select session_id, state, listed_by from public.session_comebacks order by ended_at');
  const pidOf = (id: string) => soon(() => Number(/^(\d+)\n$/.exec(readFileSync(join(dir, `${id}.pid`), 'utf8'))![1]));
  const end = (name: string, code: number) => { writeFileSync(join(dir, `${name}.end`), String(code)); };

  /** An agent at work. */
  async function agent(): Promise<string> {
    const { entity: { id } } = await request<{ entity: { id: string } }>('POST', '/v2/execution/spawn',
      { spaceId, teamMemberId: teammate, agentTool: 'claude-code', model: 'claude-opus-5', mode: 'worker' });
    await soon(async () => expect((await row(id)).status).toBe('running'));
    return id;
  }
  /** A tool run that waits for a file and ends with what stands in it. */
  async function toolRun(name: string): Promise<string> {
    const tool = await request<ToolView>('POST', `/v2/spaces/${spaceId}/tools`, { definition: {
      name, description: 'Waits for a file', help: '', runtime: 'bash', inputs: [], tm8Access: 'none', timeoutSeconds: 600,
      source: `echo $$ > ${dir}/${name}.pid; while [ ! -e ${dir}/${name}.end ]; do sleep 0.05; done; echo 'the last words'; exit "$(cat ${dir}/${name}.end)"`,
    } });
    return (await request<{ sessionId: string }>('POST', `/v2/tools/${tool.id}/run`, { expectedVersion: tool.version, inputs: {} })).sessionId;
  }
  const outcomeOf = async (run: string) => soon(async () => {
    const seen = await request<ToolRun>('GET', `/v2/tool-runs/${run}`);
    expect(seen.state).toBe('exited');
    return seen;
  });
  /** As an agent's command line does it: again and again, until somebody listens. */
  async function untilHeard<T>(ask: () => Promise<T>): Promise<T> {
    for (;;) {
      try { return await ask(); } catch (error) {
        if ((error as { cause?: { code?: string } }).cause?.code !== 'ECONNREFUSED') throw error;
        await new Promise((resolve) => { setTimeout(resolve, 5); });
      }
    }
  }
  /** The same, for something that must be done once: with one name for it, also when the connection was cut before the answer. */
  async function untilTaken<T>(path: string, body: object): Promise<T> {
    const once = { clientMutationId: randomUUID(), ...body };
    for (;;) {
      try { return await request<T>('POST', path, once); } catch (error) {
        if ((error as Error).cause === undefined) throw error;
        await delay(20);
      }
    }
  }
  /** A browser at a terminal: what it has read, and up to which byte. */
  async function browser(id: string, offset = 0) {
    const grant = await request<StreamAttachGrant>('POST', `/v2/entities/${id}/commands/streams-attach`, { mode: 'drive' });
    const socket = new WebSocket(new URL(`${grant.url}&offset=${String(offset)}`, `ws://127.0.0.1:${String(port)}`), [PTY_WS_PROTOCOL, `${PTY_GRANT_PROTOCOL_PREFIX}${grant.token}`]);
    socket.binaryType = 'arraybuffer';
    const seen = { text: '', next: offset, hello: null as { base: number; gap: number; next: number; hasReplay: boolean; epoch: string } | null, type: (text: string) => { socket.send(Buffer.from(text)); } };
    let replay = false;
    socket.addEventListener('message', ({ data }: { data: unknown }) => {
      if (typeof data === 'string') {
        const frame = JSON.parse(data) as { type: string } & NonNullable<typeof seen.hello>;
        if (frame.type === 'attached') { seen.hello = frame; seen.next = frame.next; replay = frame.hasReplay; }
        return;
      }
      const bytes = Buffer.from(data as ArrayBuffer);
      seen.text += bytes.toString();
      if (!replay) seen.next += bytes.length;
      replay = false;
    });
    await soon(() => expect(seen.hello).not.toBe(null));
    return seen;
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tm8-session-hosts-pg-'));
    for (const name of ['bin', 'home', 'data']) mkdirSync(join(dir, name));
    writeFileSync(join(dir, 'bin', 'claude'), CLAUDE(dir), { mode: 0o755 });
    // A chat does not begin without a login.
    mkdirSync(join(dir, 'home', '.claude'));
    writeFileSync(join(dir, 'home', '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'none', refreshToken: 'none', expiresAt: Date.now() + 86_400_000 } }));
    // Which server it is stands in every row, and the port is part of that. So it stays the same.
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    port = (probe.address() as AddressInfo).port;
    probe.close();
    database = await createW1ScratchDatabase('session_hosts');
    database.apply(migrationFiles());
    startHost();
    await startTm8();
    spaceId = (await request<{ space: { id: string } }>('POST', '/v2/spaces', { name: 'Agents outlive tm8' })).space.id;
    teammate = (await database.query<{ id: string }>(
      `select e.id from public.entities e join public.team_members t on t.entity_id = e.id
        where e.space_id = $1 and e.deleted_at is null order by (t.name = 'Worker') desc, t.name limit 1`, [spaceId]))[0]!.id;
  });
  afterAll(async () => {
    for (const program of programs) if (program.exitCode === null && program.signalCode === null) await stop(program, 'SIGKILL');
    await database?.destroy();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  let works: string;

  it('goes on with everybody when tm8 is killed, and knows how those ended whom nobody saw', async () => {
    works = await agent();
    const [ends, begins] = [await agent(), await agent()];
    const shell = (await request<{ entity: { id: string } }>('POST', '/v2/execution/terminal', { spaceId, projectId: null })).entity.id;
    const run = await toolRun('tool');
    const [atWork, atItsEnd, atItsStart, inTheTool] = [await pidOf(works), await pidOf(ends), await pidOf(begins), await pidOf('tool')];
    const before = await browser(works);
    await soon(() => expect(before.text).toContain('line 3\r\n'));
    const begun = (await row(works)).started_at;

    await stop(tm8, 'SIGKILL');
    // As if it had been killed a moment before it could write that this one runs.
    await database.transaction(async (q) => {
      await q.query(`set local session_replication_role = 'replica'`);
      await q.query(`update public.work_sessions set status = 'spawning', started_at = null where entity_id = $1`, [begins]);
    });
    const from = Date.now();
    end(ends, 7);
    end('tool', 3);
    await soon(() => expect([atItsEnd, inTheTool].map(alive)).toEqual([false, false]));
    const to = Date.now();
    await startTm8();

    expect([atWork, atItsStart].map(alive)).toEqual([true, true]);
    expect(await row(works)).toMatchObject({ status: 'running', started_at: begun, exited_at: null });
    expect([(await row(begins)).status, (await row(shell)).status]).toEqual(['running', 'running']);
    const over = await row(ends);
    expect(over).toMatchObject({ status: 'failed', exit_code: 7, ended_kind: 'crashed' });
    expect([over.exited_at!.getTime() >= from, over.exited_at!.getTime() <= to]).toEqual([true, true]);
    expect(await outcomeOf(run)).toMatchObject({ exitCode: 3, outputTail: expect.stringContaining('the last words') });
    // Nobody was interrupted, so nobody has to come back.
    expect(await comebacks()).toEqual([]);
    expect([...(await starts()).at(-1)!.kept_sessions!].sort()).toEqual([works, begins].sort());

    // The browser goes on from its byte, in the same terminal, and the agent hears it.
    const after = await browser(works, before.next);
    expect(after.hello).toMatchObject({ base: before.next, gap: 0, epoch: before.hello!.epoch });
    after.type('hello\r');
    await soon(() => expect(after.text).toContain('heard hello\r\n'));
    const lines = (before.text + after.text).split('\r\n').slice(0, -1).filter((line) => line.startsWith('line '));
    expect(lines).toEqual(lines.map((_, i) => `line ${String(i + 1)}`));
  });

  it('goes on with everybody when tm8 is stopped and started, however often, and a person can still stop one', async () => {
    const pid = await pidOf(works), { started_at } = await row(works);
    for (let i = 0; i < 2; i += 1) {
      await stop(tm8, 'SIGTERM');
      expect([tm8.exitCode, alive(pid)]).toEqual([0, true]);
      // One of them starts another agent meanwhile. Its command is said again until tm8 listens, so it is there in the first moment.
      const [next] = await Promise.all([untilHeard(agent), startTm8()]);
      expect(await row(works)).toMatchObject({ status: 'running', started_at });
      expect([(await row(next)).status, alive(await pidOf(next)), (await starts()).at(-1)!.kept_sessions!.includes(next)]).toEqual(['running', true, false]);
      await request('POST', `/v2/entities/${next}/commands/terminate`, { outcome: 'stop' });
    }
    expect(parentOf(pid)).toBe(host.pid);
    const seen = await browser(works);
    seen.type('still there\r');
    await soon(() => expect(seen.text).toContain('heard still there\r\n'));
    await request('POST', `/v2/entities/${works}/commands/terminate`, { outcome: 'stop' });
    await soon(() => expect(alive(pid)).toBe(false));
    await soon(async () => expect((await row(works)).status).toBe('exited'));
    expect(await comebacks()).toEqual([]);
  });

  it('types every message that tm8 has taken, once and in order, whether tm8 is stopped or killed meanwhile', async () => {
    const hears = [await agent(), await agent()];
    for (const id of hears) {
      await pidOf(id);
      writeFileSync(join(dir, `${id}.quiet`), '');
    }
    let goesOn = true;
    const writers = hears.map(async (id) => {
      const said: string[] = [];
      while (goesOn) {
        const word = `[[${String(said.length)}]]`;
        await untilTaken('/v2/messages', { anchorIds: [id], body: word });
        said.push(word);
        await delay(400);
      }
      return said;
    });
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGTERM'] as const) {
      await delay(3_000);
      await stop(tm8, signal);
      await startTm8();
    }
    goesOn = false;
    const said = await Promise.all(writers);

    const deliveries = () => database.query<{ target: string; word: string; status: string }>(
      `select d.target_work_session_id as target, m.body as word, d.status from public.session_message_deliveries d join public.messages m on m.entity_id = d.message_id`);
    await soon(async () => expect((await deliveries()).filter(({ status }) => ['pending', 'dispatching'].includes(status))).toEqual([]), 150_000);
    for (const [i, id] of hears.entries()) {
      const mine = (await deliveries()).filter(({ target }) => target === id), doubtful = mine.filter(({ status }) => status !== 'delivered');
      const heard = readFileSync(join(dir, `${id}.heard`), 'utf8').match(/\[\[\d+\]\]/g)!;
      expect(mine.map(({ word }) => word).sort()).toEqual([...said[i]!].sort());
      // The one that was half typed when tm8 was killed.
      expect([doubtful.length <= 1, doubtful.every(({ status }) => status === 'unknown')]).toEqual([true, true]);
      expect(heard).toEqual(said[i]!.filter((word) => heard.includes(word)));
      expect(said[i]!.filter((word) => !heard.includes(word) && !doubtful.some((one) => one.word === word))).toEqual([]);
    }
  });

  /** Asks for five agents, one after another, so that each is at another step of its start when tm8 goes down. Gives them once it is back. */
  async function fiveAndRestart(signal: NodeJS.Signals, settings: Record<string, string>): Promise<string[]> {
    const waits = 90, five = Promise.all(Array.from({ length: 5 }, async (_, i) => {
      await delay(i * waits);
      return (await untilTaken<{ entity: { id: string } }>('/v2/execution/spawn', { spaceId, teamMemberId: teammate, agentTool: 'claude-code', model: 'claude-opus-5', mode: 'worker' })).entity.id;
    }));
    await delay(5 * waits);
    await stop(tm8, signal);
    // As if tm8 had been away for an hour.
    await database.transaction(async (q) => {
      await q.query(`set local session_replication_role = 'replica'`);
      await q.query(`update public.work_sessions set status_changed_at = status_changed_at - interval '1 hour' where status = 'spawning'`);
    });
    return (await Promise.all([five, startTm8(settings)]))[0];
  }
  /** The process of each of its starts. */
  const startsOf = (id: string) => {
    const starts = join(dir, `${id}.starts`);
    return existsSync(starts) ? readFileSync(starts, 'utf8').split('\n').slice(0, -1).map(Number) : [];
  };

  it('starts every agent that it was asked for, once, whether tm8 is stopped or killed meanwhile', async () => {
    const asked: string[] = [];
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGKILL'] as const) asked.push(...await fiveAndRestart(signal, inHosts()));
    await soon(async () => expect([...new Set(await Promise.all(asked.map(async (id) => (await row(id)).status)))]).toEqual(['running']));
    expect(asked.map((id) => startsOf(id).map(alive))).toEqual(asked.map(() => [true]));
    expect(await comebacks()).toEqual([]);
    for (const id of asked) await request('POST', `/v2/entities/${id}/commands/terminate`, { outcome: 'stop' });
  });

  it('says no to a stop while the host is silent, and nothing reads as if it had been done', async () => {
    const stays = await agent(), pid = await pidOf(stays);
    const reads = async () => (await database.query<{ lives: boolean; outcome: string }>(
      `select status in ('spawning', 'running', 'idle') as lives, outcome from public.work_sessions where entity_id = $1`, [stays]))[0];
    const stopIt = () => request('POST', `/v2/entities/${stays}/commands/terminate`, { outcome: 'stop' });
    const { messages: [receipt] } = await request<{ messages: { id: string }[] }>('POST', '/v2/messages', { anchorIds: [stays], body: 'It is done.' });
    host.kill('SIGSTOP');
    try {
      await expect(stopIt()).rejects.toThrow('cannot reach the program that holds its agents');
      expect([await reads(), alive(pid)]).toEqual([{ lives: true, outcome: 'open' }, true]);
      // That its work is done is true all the same. Its process is closed later.
      await request('POST', `/v2/entities/${stays}/commands/complete-session`, { receiptMessageId: receipt!.id });
      expect([await reads(), alive(pid)]).toEqual([{ lives: true, outcome: 'completed' }, true]);
    } finally { host.kill('SIGCONT'); }
    await soon(stopIt);
    expect(await reads()).toEqual({ lives: false, outcome: 'completed' });
    await soon(() => expect(alive(pid)).toBe(false));
  });

  it('starts while the host is silent, and what is sent to an agent meanwhile is typed when the host answers', async () => {
    const hears = await agent();
    await pidOf(hears);
    await stop(tm8, 'SIGTERM');
    host.kill('SIGSTOP');
    try {
      await startTm8(inHosts(), async (said) => {
        await soon(() => expect(said.log).toContain('tm8-server listening on'));
        const { messages: [message] } = await request<{ messages: { id: string }[] }>('POST', '/v2/messages', { anchorIds: [hears], body: 'in the silence' });
        await delay(1_000);
        expect(await database.query('select status from public.session_message_deliveries where message_id = $1', [message!.id])).toEqual([{ status: 'pending' }]);
        host.kill('SIGCONT');
      });
    } finally { host.kill('SIGCONT'); }
    await soon(() => expect(readFileSync(join(dir, `${hears}.heard`), 'utf8')).toContain('in the silence'));
    await request('POST', `/v2/entities/${hears}/commands/terminate`, { outcome: 'stop' });
  });

  it('ends whoever was in a host that fell over, puts the agents on the list, and goes on in the next one', async () => {
    const lost = await agent(), pid = await pidOf(lost);
    await stop(host, 'SIGKILL');
    startHost();
    await soon(async () => expect(await row(lost)).toMatchObject({ status: 'failed', ended_kind: 'server_restart' }));
    expect(alive(pid)).toBe(false);
    expect(await comebacks()).toContainEqual({ session_id: lost, state: 'waiting', listed_by: 'host' });
    // One that is asked for in the same second is told to wait. A moment later it starts.
    const next = await soon(agent);
    expect(parentOf(await pidOf(next))).toBe(host.pid);
  });

  it('ends everybody who went down with the machine, also when the database fails in that moment', async () => {
    const lost = [await agent(), await agent()], pids = await Promise.all(lost.map(pidOf));
    await Promise.all([stop(tm8, 'SIGKILL'), stop(host, 'SIGKILL')]);
    await soon(() => expect(pids.map(alive)).toEqual([false, false]));
    // It cannot say who was there, and then it cannot write how they ended.
    const [who, how] = (await database.query<{ door: string }>(
      `select oid::regprocedure::text as door from pg_proc where proname in ('node_live_work_sessions', 'node_record_work_session_ending') order by proname`)).map(({ door }) => door);
    for (const door of [who, how]) await database.query(`revoke execute on function ${door!} from tm8_app`);
    startHost();
    await startTm8(inHosts(), async (said) => {
      await soon(() => expect(said.log).toContain("could not list this node's sessions"));
      await database.query(`grant execute on function ${who!} to tm8_app`);
      await soon(() => expect(said.log).toContain(`session ${lost[0]!}: `));
      await database.query(`grant execute on function ${how!} to tm8_app`);
    });
    const { started_at } = (await database.query<{ started_at: Date }>('select started_at from public.telemetry_starts order by started_at desc limit 1'))[0]!;
    for (const id of lost) {
      const { status, ended_kind, exited_at } = await row(id);
      expect([status, ended_kind, exited_at! >= started_at]).toEqual(['failed', 'server_restart', true]);
      expect(await comebacks()).toContainEqual({ session_id: id, state: 'waiting', listed_by: 'restart' });
    }
  });

  it.each([['with hosts', true], ['without', false]])('hears that it is to stop while it still tidies up, %s', async (_how, hosted) => {
    await stop(tm8, 'SIGTERM');
    const other = await database.pool.connect();
    try {
      await other.query('begin');
      await other.query('lock table public.worktree_allocations in access exclusive mode');
      tm8 = runTm8(hosted ? inHosts() : {}).program;
      await soon(() => request('GET', '/v2/spaces'));
      const gone = once(tm8, 'exit');
      tm8.kill('SIGTERM');
      await soon(() => expect(request('GET', '/v2/spaces')).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } }));
      await other.query('rollback');
      expect(await gone).toEqual([0, null]);
    } finally { other.release(true); }
    await startTm8();
  });

  it('ends by itself when it is to stop and its start hangs, on a database that never answers', async () => {
    const silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await once(silent, 'listening');
    const url = `postgres://tm8@127.0.0.1:${String((silent.address() as AddressInfo).port)}/tm8`;
    try {
      const { program } = runTm8({ TM8_DATABASE_URL: url, TM8_DELIVERY_DATABASE_URL: url });
      await once(silent, 'connection');
      const gone = once(program, 'exit'), told = Date.now();
      program.kill('SIGTERM');
      expect(await gone).toEqual([1, null]);
      expect(Date.now() - told).toBeLessThan(15_000);
    } finally { silent.close(); }
  });

  it('takes it back: without the setting tm8 holds its agents itself, and those of the host are on the list', async () => {
    const last = await agent(), pid = await pidOf(last);
    await stop(tm8, 'SIGTERM');
    await stop(host, 'SIGTERM');
    expect(alive(pid)).toBe(false);
    await startTm8({});
    expect(await row(last)).toMatchObject({ status: 'failed', ended_kind: 'server_restart' });
    expect(await comebacks()).toContainEqual({ session_id: last, state: 'waiting', listed_by: 'restart' });
    expect(parentOf(await pidOf(await agent()))).toBe(tm8.pid);
  });

  it('carries out what it has taken without a host, too', async () => {
    const waits = await agent();
    const { messages: [message] } = await untilTaken<{ messages: { id: string }[] }>('/v2/messages', { anchorIds: [waits], body: 'for later' });
    const asked = await fiveAndRestart('SIGKILL', {});
    // Whoever had begun went down with tm8, perhaps before its first line, and is on the list. The others begin now.
    await soon(async () => {
      const listed = new Set((await comebacks()).map(({ session_id }) => session_id));
      for (const id of [waits, ...asked]) expect(listed.has(id) ? [[], [false]] : [[true]]).toContainEqual(startsOf(id).map(alive));
      expect([listed.has(waits), asked.some((id) => !listed.has(id))]).toEqual([true, true]);
    });
    // The message waits for its agent, which comes back in a minute.
    expect(await database.query('select status from public.session_message_deliveries where message_id = $1', [message!.id])).toEqual([{ status: 'pending' }]);
  });

  it('on the first evening: whoever tm8 holds itself ends once more and is on the list, and from then on nobody does', async () => {
    const inside = await agent(), pid = await pidOf(inside);
    await stop(tm8, 'SIGTERM');
    await soon(() => expect(alive(pid)).toBe(false));
    startHost();
    await startTm8();
    expect(await row(inside)).toMatchObject({ status: 'failed', ended_kind: 'server_restart' });
    expect(await comebacks()).toContainEqual({ session_id: inside, state: 'waiting', listed_by: 'restart' });

    const next = await agent(), nextPid = await pidOf(next), listed = await comebacks();
    await stop(tm8, 'SIGTERM');
    await startTm8();
    expect([await row(next), alive(nextPid), parentOf(nextPid)]).toMatchObject([{ status: 'running' }, true, host.pid]);
    expect((await starts()).at(-1)!.kept_sessions).toEqual([next]);
    expect(await comebacks()).toEqual(listed);
  });

  it.each([['a host', 'hosted'], ['tm8 itself', 'inside']])('a second tm8 that finds the port taken touches nobody and ends, with everybody in %s', async (_where, name) => {
    const settings = name === 'hosted' ? inHosts() : {};
    if (name === 'inside') {
      await stop(tm8, 'SIGTERM');
      await stop(host, 'SIGTERM');
      await startTm8(settings);
    }
    const works = await agent(), pid = await pidOf(works), run = await toolRun(name);
    await pidOf(name);
    await request('POST', '/v2/chats', { spaceId, teammateId: teammate, model: 'claude-opus-5', mode: 'ask', workdirMode: 'scratch', body: 'What do you think?' });
    const turns = () => database.query<{ state: string }>(
      'select t.state, t.failure, t.attempt_no, c.runtime_owner_boot_id from public.chat_turns t join public.chats c on c.entity_id = t.chat_id order by t.queued_at');
    await soon(async () => expect((await turns()).at(-1)).toMatchObject({ state: 'running' }));
    const before = await turns();
    // The browser of a chat ends with the tm8 it belongs to. The next one says so in this file, and to whoever asked for it.
    // That of an agent may live on: what becomes of it stands in `spawned-session-binding.test.ts`.
    const [chat] = await database.query<{ id: string }>('select entity_id as id from public.chats order by entity_id desc limit 1');
    const browsers = join(dir, 'data', 'browser-simple', 'jobs.json');
    const atWork = JSON.stringify([['job', { binding: { jobId: 'job', ownerId: 'somebody', chatId: chat!.id }, bootId: 'the first tm8', state: 'active', startedAt: Date.now() }]]);
    mkdirSync(dirname(browsers), { recursive: true });
    writeFileSync(browsers, atWork);

    const { program, said } = runTm8({ ...settings, TM8_BROWSER_SIMPLE: '1' }), [code] = await once(program, 'exit') as [number | null];
    expect([code, said.log]).toEqual([1, expect.stringContaining('EADDRINUSE')]);
    expect([await turns(), (await row(works)).status, alive(pid), readFileSync(browsers, 'utf8')]).toEqual([before, 'running', true, atWork]);
    expect((await request<ToolRun>('GET', `/v2/tool-runs/${run}`)).state).toBe('running');

    // The first one has lost nothing: it starts somebody, hears how the run ends, and a person can stop the agent.
    await agent();
    end(name, 5);
    expect(await outcomeOf(run)).toMatchObject({ exitCode: 5 });
    await request('POST', `/v2/entities/${works}/commands/terminate`, { outcome: 'stop' });
    await soon(() => expect(alive(pid)).toBe(false));

    await stop(tm8, 'SIGTERM');
    await startTm8({ ...settings, TM8_BROWSER_SIMPLE: '1' });
    expect(readFileSync(browsers, 'utf8')).not.toContain('active');
  });
});
