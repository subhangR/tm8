/**
 * 469 and its handlers, over HTTP: the frame, the Space gate, the operation, the database.
 *
 * Three questions. Who gets an answer, and who tries to read across and does not. Whether the numbers are the ones a
 * direct count finds. And whether what tm8 does not know says so, where a zero would be easier.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type {
  SpaceSessionsMode, TelemetryAlertList, TelemetryDelivery, TelemetryOverview, TelemetrySecurity, TelemetryServer, TelemetrySessionDetail,
  TelemetrySessionList, TelemetryUsage,
} from '@tm8/contract';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { HandlerRegistry } from '../../src/facade/registry.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import type { RequestIdentity } from '../../src/http/types.js';
import type { JobStatus } from '../../src/scheduler/types.js';
import { registerTelemetryHandlers } from '../../src/telemetry/handlers.js';
import { NODE, TelemetryWorld, claudeUsage, type Person, type SpaceName } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: TelemetryWorld;
const servers: FacadeServer[] = [];
const urls: Partial<Record<SpaceSessionsMode, string>> = {};
const MACHINE = { at: new Date('2026-11-22T11:21:00Z'), cores: 8, cpuPercent: 61, load: 8.9, memoryUsed: 52, memoryTotal: 100,
  swapUsed: null, swapTotal: null, waitingPercent: null, diskUsed: 9, diskTotal: 10 };
let liveJobs: readonly JobStatus[] | undefined;

/** `who[/space[/kind[/session]]]`: a person, the Space their session is in, its kind, and the work session it is bound to. */
function identityOf(headers: IncomingHttpHeaders): RequestIdentity {
  const [who, space, kind = 'browser', workSessionId] = String(headers.authorization).replace('Bearer ', '').split('/') as
    [Person, SpaceName | '', RequestIdentity['authKind']?, string?];
  return {
    kind: 'bearer', identityId: world.identity(who), sessionId: randomUUID(), authKind: kind, nodeAdmin: who === 'ada' && !space,
    ...(space ? { sessionSpaceId: world.spaces[space] } : {}), ...(workSessionId ? { workSessionId } : {}),
  };
}

/** `callsKeptDays`: how long it keeps connector calls, 0 for ever. */
async function serve(mode: SpaceSessionsMode, callsKeptDays: number): Promise<void> {
  const config = { host: '127.0.0.1', port: 0, databaseUrl: undefined, uiDir: undefined, maxBodyBytes: 1024, spaceSessions: mode, mcpAuditRetentionDays: callsKeptDays };
  const registry = new HandlerRegistry();
  registerTelemetryHandlers(registry, { db: world.db, config, owner: async () => ({ identityId: 'nobody', isNodeAdmin: false }) as never }, {
    nodeId: NODE, machine: { read: async () => MACHINE }, jobs: () => liveJobs, processStartedAt: new Date('2026-11-09T00:00:00Z'),
  });
  const server = createFacadeServer({ config, registry, identityResolver: identityOf });
  servers.push(server);
  urls[mode] = (await server.listen()).url;
}

async function call(as: string, path: string, query: Record<string, string> = {}, mode: SpaceSessionsMode = 'agents') {
  const response = await fetch(`${urls[mode]!}${path}?${new URLSearchParams(query)}`, { headers: { authorization: `Bearer ${as}` } });
  const body = await response.json() as { data?: unknown; error?: { code: string; message: string } };
  return { status: response.status, data: body.data, error: body.error };
}
async function get<T>(as: string, path: string, query: Record<string, string> = {}): Promise<T> {
  const answer = await call(as, path, query);
  expect(answer.error, `${as} ${path}`).toBeUndefined();
  return answer.data as T;
}

beforeAll(async () => {
  world = await TelemetryWorld.create('telemetry_reads');
  await serve('agents', 0);
  await serve('enforce', 90);
});
afterAll(async () => {
  for (const server of servers) await server.close();
  await world?.destroy();
});

/** November 2026, UTC: over whenever this runs, because the totals are known up to their last run and no further. */
const day = (n: number, hour = 12, minute = 0) => new Date(Date.UTC(2026, 10, n, hour, minute));
const inDays = (from: number, to: number) => ({ from: day(from, 0).toISOString(), to: day(to, 0).toISOString() });
const space = (name: SpaceName) => ({ spaceId: world.spaces[name] });

/* ----------------------------------------------------------------- fixtures */

const project = (name: SpaceName, title: string) => world.raw(async (c) => {
  const folder = randomUUID();
  const id = await world.entity(c, name, 'project');
  await c.query(`insert into public.projects(id, name, working_dir) values ($1, $2, $3)`, [folder, title, `/tmp/${folder}`]);
  await c.query('insert into public.project_projection_details(entity_id, project_id, name) values ($1, $2, $3)', [id, folder, title]);
  return { id, folder };
});
/** The loop as it stands, kept as one of its versions (001). */
const keepVersion = (c: PoolClient, id: string, n: number, at: Date) => c.query(
  'insert into public.entity_versions(entity_id, version, snapshot, changed_at) values ($1, $2, internal.entity_snapshot($1), $3)', [id, n, at]);
const loop = (name: SpaceName, title: string, over: Record<string, unknown> = {}, runs: ([launch: string, outcome: string | null])[] = []) =>
  world.raw(async (c) => {
    const id = await world.entity(c, name, 'loop');
    const row = { armed_by_identity_id: world.identity(name === 'A' ? 'olu' : 'bo'), config: {}, last_run_at: runs.length ? day(8) : null,
      next_run_at: new Date(Date.now() + 86_400_000), enabled: true, targets: [], ...over };
    await c.query(
      `insert into public.loops(entity_id, title, schedule, enabled, config, last_run_at, next_run_at, armed_by_identity_id, targets)
       values ($1, $2, 'every 1d', $3, $4, $5, $6, $7, $8)`,
      [id, title, row.enabled, JSON.stringify(row.config), row.last_run_at, row.next_run_at, row.armed_by_identity_id, JSON.stringify(row.targets)]);
    for (const [i, [launch, outcome]] of runs.entries()) {
      await c.query(
        `insert into public.loop_runs(loop_id, space_id, fired_at, trigger, action, launch, outcome, skip_reason)
         values ($1, $2, $3, 'schedule', 'spawn', $4, $5, case when $4 = 'skipped' then 'overlap' end)`,
        [id, world.spaces[name], new Date(day(8).getTime() - i * 3_600_000), launch, outcome]);
    }
    await keepVersion(c, id, 1, day(1, 0));
    return id;
  });
const startedBy = (name: SpaceName, session: string, loopId: string) =>
  world.raw((c) => world.edge(c, name, 'triggered_by', session, loopId, { provenance: true }));
const task = (name: SpaceName, status: string, criteria: boolean[] = [], over: { since?: Date; worker?: string; ended?: boolean } = {}) => world.raw(async (c) => {
  const id = await world.entity(c, name, 'task');
  await c.query(`insert into public.tasks(entity_id, title, work_status, acceptance_criteria, updated_at) values ($1, 'A task', $2, $3, coalesce($4, now()))`,
    [id, status, JSON.stringify(criteria.map((done, i) => ({ id: String(i), text: 'x', done }))), over.since ?? null]);
  if (over.worker) await world.edge(c, name, 'working_on', over.worker, id, over.ended ? { endedAt: day(8).toISOString() } : {});
  return id;
});
const pullRequest = (name: SpaceName, repo: string, facts: { ci?: string | null; state?: string; created?: Date; updated?: Date; merged?: Date; by?: string } = {}) =>
  world.raw(async (c) => {
    const created = facts.created ?? day(5);
    const id = await world.entity(c, name, 'pull_request', randomUUID(), { createdAt: created });
    await c.query(
      `insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state, ci_status, created_at, updated_at)
       values ($1, $2, 'https://example.test', $3, (random() * 1e9)::integer + 1, 'A change', $4, $5, $6, $7)`,
      [id, world.spaces[name], repo, facts.merged ? 'merged' : facts.state ?? 'open', facts.ci ?? null, created, facts.merged ?? facts.updated ?? created]);
    if (facts.by) await world.edge(c, name, 'authored_from', id, facts.by);
    if (facts.merged) {
      await c.query(
        `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
         values ($1, (random() * 1e9)::bigint, 'git.pr_state_changed', '{"state":"merged"}', $2, array[$3::uuid])`, [world.spaces[name], facts.merged, id]);
    }
    return id;
  });
const connectorCall = (c: PoolClient, name: SpaceName, at: Date, outcome: string, reason: string | null = null) => c.query(
  `insert into public.mcp_call_audit(space_id, session_id, server_id, method, outcome, deny_reason, occurred_at)
   values ($1, $2, $3, 'tools/call', $4, $5, $6)`, [world.spaces[name], randomUUID(), randomUUID(), outcome, reason, at]);
/** The totals job, as the newest start runs it, over all there is: these rows are written with times that are long past. */
const addUp = async () => {
  const [newest] = await world.scratch.query<{ id: number }>('select max(id) as id from public.telemetry_starts');
  await world.raw((c) => c.query('update public.telemetry_starts set totals_at = null'));
  await world.worker((q) => q.rpc('add_up_telemetry_usage', [newest!.id]));
};
/** A tool somebody runs: it holds that person's token, and anyone in the Space may have written it. */
const toolRun = () => world.raw(async (c) => {
  const id = await world.entity(c, 'A', 'work_session');
  await c.query(`insert into public.work_sessions(entity_id, title, session_kind, status, credential_binding, workdir_mode, tool_id, tool_version, tool_tm8_access,
      tool_inputs, tool_keep_open, tool_state, tool_timeout_seconds, tool_source_sha256, tool_output_tail)
    values ($1, 'A tool', 'tool', 'running', 'legacy', 'scratch', $1, 1, 'write', '{}', false, 'running', 60, repeat('a', 64), '')`, [id]);
  return id;
});
const recordStart = async (at: Date, over: { ended?: string[]; doubtful?: string[]; kept?: string[]; reason?: string; away?: Date | null; jobs?: object; node?: string } = {}) =>
  Number((await world.raw((c) => c.query(
    `insert into public.telemetry_starts(node_id, started_at, reason, away_since, ended_sessions, doubtful_sessions, jobs, kept_sessions) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [over.node ?? NODE, at, over.reason ?? 'deploy', over.away ?? null, over.ended ?? [], over.doubtful ?? [], JSON.stringify(over.jobs ?? {}), over.kept ?? null]))).rows[0].id);

/* --------------------------------------------------------------- who may read */

const OF_A_SPACE = ['/v2/telemetry/overview', '/v2/telemetry/sessions', '/v2/telemetry/usage', '/v2/telemetry/delivery', '/v2/telemetry/alerts'];
const SECURITY = '/v2/telemetry/security';
const SERVER = '/v2/node/telemetry';

describe('a member reads their own Space, and no other', () => {
  it.each(OF_A_SPACE)('%s', async (path) => {
    for (const as of ['mia', 'mia/A', 'mia/A/agent', 'olu', 'ada/A']) expect((await call(as, path, space('A'))).status, as).toBe(200);
    // By its id, from a session in their own Space, and as someone in no Space.
    for (const as of ['bo', 'bo/B', 'sam']) expect((await call(as, path, space('A'))).status, as).toBe(403);
    for (const as of ['mia', 'mia/A', 'ada', 'ada/A']) expect((await call(as, path, space('B'))).status, as).toBe(403);
    // Mia is in A, and this session is not.
    expect((await call('mia/B', path, space('A'))).status).toBe(403);
  });

  it('one agent: a session of another Space is not there', async () => {
    const [mine, theirs] = [await world.session('A'), await world.session('B')];
    expect((await call('mia', `/v2/telemetry/sessions/${mine}`)).status).toBe(200);
    for (const as of ['mia', 'ada', 'sam']) expect((await call(as, `/v2/telemetry/sessions/${theirs}`)).status, as).toBe(404);
    // Mia is in A, and this session is not.
    expect((await call('mia/B', `/v2/telemetry/sessions/${mine}`)).status).toBe(404);
    expect((await call('mia', `/v2/telemetry/sessions/${randomUUID()}`)).status, 'and nor is one that never was').toBe(404);
    await world.raw((c) => c.query('delete from public.work_sessions'));
  });

  it('security needs an admin of the Space, and a person', async () => {
    expect((await call('olu', SECURITY, space('A'))).status).toBe(200);
    expect((await call('olu/A', SECURITY, space('A'))).status).toBe(200);
    // A plain member, a server admin who is a plain member here, the owner of another Space, and the owner's own agent and tool run.
    for (const as of ['mia', 'ada/A', 'bo', 'olu/A/agent', `olu/A/cli/${await toolRun()}`]) expect((await call(as, SECURITY, space('A'))).status, as).toBe(403);
  });
});

describe('what is about the machine, or about every Space together, is for server admins', () => {
  it.each([...OF_A_SPACE, SECURITY])('%s without a Space', async (path) => {
    expect((await call('ada', path)).status).toBe(200);
    // Nobody else, not even who owns a Space. Not an agent or a tool run of the admin. And not a session that has entered a Space.
    for (const as of ['olu', 'mia', 'bo', 'sam', 'ada//agent', `ada//cli/${await toolRun()}`, 'ada/A', 'ada/A/agent']) expect((await call(as, path)).status, as).toBe(403);
  });

  it('the server: from any session of a server admin, and never by an agent or a tool run', async () => {
    for (const as of ['ada', 'ada/A', 'ada//cli']) expect((await call(as, SERVER)).status, as).toBe(200);
    for (const as of ['olu', 'mia', 'bo', 'sam', 'ada//agent', 'ada/A/agent', `ada/A/cli/${await toolRun()}`]) expect((await call(as, SERVER)).status, as).toBe(403);
  });

  it('with TM8_SPACE_SESSIONS=enforce: Server and a Space from inside it still answer, every Space together does not', async () => {
    const statuses = async (as: string, path: string, query = {}) => (await call(as, path, query, 'enforce')).status;
    // At the gate, before entering a Space, a session may do node administration and nothing of a Space.
    expect(await statuses('ada', SERVER)).toBe(200);
    for (const path of [...OF_A_SPACE, SECURITY]) {
      expect(await statuses('ada', path), `${path}, at the gate`).toBe(403);
      expect(await statuses('ada/A', path), `${path}, in a Space`).toBe(403);
      expect(await statuses('mia', path, space('A')), `${path} of A, at the gate`).toBe(403);
    }
    // In a Space.
    expect(await statuses('ada/A', SERVER)).toBe(200);
    for (const path of OF_A_SPACE) {
      expect(await statuses('mia/A', path, space('A')), path).toBe(200);
      expect(await statuses('mia/A', path, space('B')), path).toBe(403);
    }
    expect(await statuses('olu/A', SECURITY, space('A'))).toBe(200);
  });

  it('tells a member what a restart cost their Space, and nothing of what it cost another or why it happened', async () => {
    const [a, b, other] = await Promise.all((['A', 'B', 'B'] as const).map((name) =>
      world.session(name, { startedAt: day(2, 9), exitedAt: day(2, 10), endedKind: 'server_restart' })));
    const later = await world.session('A', { startedAt: day(2, 11, 30), exitedAt: day(2, 12), endedKind: 'server_restart' });
    // This one of B ended just then too, and nobody can say what ended it.
    const doubtful = await world.session('B', { startedAt: day(2, 11, 30), exitedAt: day(2, 11, 59), endedKind: 'crashed' });
    // The first record there is. It is listed for what it cost, and it cost A nothing.
    await recordStart(day(2, 8), { reason: 'first_start', ended: [b!] });
    await recordStart(day(2, 10, 1), { ended: [a!, b!, other!], reason: 'out_of_memory', away: day(2, 10) });
    await recordStart(day(2, 11), { reason: 'requested', away: day(2, 10, 59) });
    await recordStart(day(2, 12, 1), { reason: 'crashed', ended: [later], doubtful: [doubtful] });
    const counted = (value: number) => ({ value, missing: null }), unknown = { value: null, missing: 'not_recorded' }, hidden = { value: null, missing: 'not_allowed' };
    const restarts = async (as: string, query: object) => (await get<TelemetryOverview>(as, '/v2/telemetry/overview', { ...query, ...inDays(2, 3) })).restarts;
    // Two of the three that the second start found ended came back (480), one of them in A. The third did not.
    await world.raw((c) => c.query(
      `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, reason, settled_at)
       select x.id, r.started_at, r.id, true, x.state, case when x.state = 'not_back' then 'Somebody stopped it first.' end, now()
         from public.telemetry_starts r, unnest($1::uuid[], $2::text[]) x(id, state) where r.reason = 'out_of_memory' and r.started_at = $3`,
      [[a, b, other], ['back', 'back', 'not_back'], day(2, 10, 1)]));
    // One of A that no restart ended, and that its run put on the list of the same start, is no part of this.
    await world.raw((c) => c.query(
      `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, settled_at, listed_by)
       select $1, r.started_at + interval '30 minutes', r.id, true, 'back', now(), 'run' from public.telemetry_starts r where r.reason = 'out_of_memory' and r.started_at = $2`,
      [later, day(2, 10, 1)]));
    expect(await restarts('mia', space('A'))).toEqual([[day(2, 10, 1), 1, 1], [day(2, 11), 0, 0], [day(2, 12, 1), 1, 0]].map(([at, n, cameBack]) => (
      { at: (at as Date).toISOString(), sessionsEnded: counted(n as number), cameBack, wentOn: null, recorded: true, reason: hidden, downSeconds: hidden })));
    expect((await restarts('bo', space('B'))).map((r) => r.cameBack)).toEqual([0, 1, 0, 0]);
    expect((await restarts('ada', {})).map((r) => r.cameBack)).toEqual([0, 2, 0, 0]);
    expect((await restarts('bo', space('B'))).map((r) => r.sessionsEnded)).toEqual([counted(1), counted(2), counted(0), unknown]);
    expect(await restarts('ada/A', space('A'))).toMatchObject([
      { sessionsEnded: counted(1), reason: { value: 'out_of_memory', missing: null }, downSeconds: { value: 60, missing: null } },
      { sessionsEnded: counted(0), reason: { value: 'requested' } }, { sessionsEnded: counted(1), reason: { value: 'crashed' }, downSeconds: unknown }]);
    expect((await restarts('ada', {})).map((r) => r.sessionsEnded)).toEqual([counted(1), counted(3), counted(0), unknown]);
    // An alert counts what is certain, of each Space its own.
    const alert = async (as: string, query: object) => {
      const { id, times, affected } = (await get<TelemetryAlertList>(as, '/v2/telemetry/alerts', { ...query, ...inDays(2, 3) })).items[0]!;
      expect(id).toBe('restart_ended_sessions');
      return [times.value, affected.value];
    };
    expect([await alert('mia', space('A')), await alert('bo', space('B')), await alert('ada', {})]).toEqual([[2, 2], [2, 3], [3, 5]]);
    expect((await get<TelemetryOverview>('mia', '/v2/telemetry/overview', space('A'))).machine).toBeNull();
    expect((await get<TelemetryOverview>('ada/A', '/v2/telemetry/overview', space('A'))).machine).toMatchObject({ cores: 8, load: { value: 8.9, missing: null } });
  });

  it('says how many went on through a restart, to each Space its own, and counts the end of a host as a restart too', async () => {
    const node = 'with-a-host';
    const [a, a2, b] = await Promise.all((['A', 'A', 'B'] as const).map((name) => world.session(name, { node, startedAt: day(11, 8), exitedAt: day(11, 11), endedKind: 'server_restart' })));
    const start = await recordStart(day(11, 9), { node, away: day(11, 8, 59), kept: [a!, a2!, b!] });
    // Two hours later the host ended, and one of the three did not come back.
    await world.raw((c) => c.query(
      `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, reason, settled_at, listed_by)
       select x.id, $4, $3, true, x.state, case when x.state = 'not_back' then 'Its task is done.' end, now(), 'host' from unnest($1::uuid[], $2::text[]) x(id, state)`,
      [[a, a2, b], ['back', 'not_back', 'back'], start, day(11, 11)]));
    const seen = async (as: string, query: object) => (await get<TelemetryOverview>(as, '/v2/telemetry/overview', { ...query, ...inDays(11, 12) })).restarts;
    const facts = async (as: string, query: object) => (await seen(as, query)).map((r) => [r.at, r.sessionsEnded.value, r.cameBack, r.wentOn]);
    const [deploy, end] = [day(11, 9).toISOString(), day(11, 11).toISOString()];
    expect(await facts('mia', space('A'))).toEqual([[deploy, 0, 0, 2], [end, 2, 1, null]]);
    expect(await facts('bo', space('B'))).toEqual([[deploy, 0, 0, 1], [end, 1, 1, null]]);
    expect(await facts('ada', {})).toEqual([[deploy, 0, 0, 3], [end, 3, 2, null]]);
    // tm8 ran on, so there is no time it was away.
    expect((await seen('ada', {}))[1]).toMatchObject({ recorded: true, reason: { value: 'crashed', missing: null }, downSeconds: { value: null, missing: 'not_recorded' } });
    expect((await get<TelemetryAlertList>('ada', '/v2/telemetry/alerts', inDays(11, 12))).items[0]).toMatchObject({ id: 'restart_ended_sessions', times: { value: 1 }, affected: { value: 3 } });
  });

  it('counts every Space for a server admin, and names only what they could open', async () => {
    const { items } = await get<TelemetrySessionList>('ada', '/v2/telemetry/sessions', inDays(2, 3));
    expect(new Set(items.map((s) => s.spaceId))).toEqual(new Set([world.spaces.A, world.spaces.B]));
    for (const s of items) {
      const mine = s.spaceId === world.spaces.A;
      expect([s.title, s.teammate!.title], s.spaceId).toEqual(mine ? ['A session', 'Helper'] : [null, null]);
    }
  });
});

/* ------------------------------------------------- the numbers against a count */

describe('the numbers are the ones a direct count finds', () => {
  const MODELS = ['claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-5'];
  const REPOS = ['acme/app', 'acme/site', 'acme/tools'];
  const period = inDays(14, 21);
  const one = async (sql: string, params: unknown[] = []) => Number(Object.values((await world.scratch.query(sql, params))[0]!)[0] ?? 0);
  /** Repeatable, and nobody chose the numbers. */
  let seed = 20261222;
  const random = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const upTo = (n: number) => Math.floor(random() * n);
  const pick = <T>(items: readonly T[]): T => items[upTo(items.length)]!;

  beforeAll(async () => {
    const second = await world.raw(async (c) => {
      const id = await world.entity(c, 'A', 'team_member');
      await c.query(`insert into public.team_members(entity_id, owner_member_id, name) values ($1, $2, 'Second')`, [id, world.members['oluA']]);
      return id;
    });
    for (let i = 0; i < 80; i += 1) {
      const name = pick(['A', 'A', 'B'] as const);
      const startedAt = new Date(day(12).getTime() + upTo(9 * 86_400_000));
      const live = random() < 0.1;
      const exitedAt = live ? null : new Date(startedAt.getTime() + upTo(2 * 86_400_000));
      await world.session(name, {
        startedAt, exitedAt, model: pick(MODELS), endedKind: live ? null : pick(['exited_clean', 'exited_clean', 'crashed', 'stopped_by_operator', 'server_restart']),
        outcome: live ? 'open' : pick(['open', 'open', 'completed']), teammateId: name === 'A' ? pick([world.teammates.A, second]) : world.teammates.B,
        ...(live || random() < 0.2 ? {} : { usage: claudeUsage(Object.fromEntries(MODELS.slice(0, 1 + upTo(2)).map((m) =>
          [m, [upTo(900), upTo(90_000), upTo(9_000), upTo(5_000)] as [number, number, number, number]])), Math.round(random() * 4_000) / 100) }),
      });
    }
    for (const name of ['A', 'A', 'B'] as const) {
      const chat = await world.chat(name);
      for (let i = 0; i < 12; i += 1) {
        await world.answer(chat, new Date(day(13).getTime() + upTo(9 * 86_400_000)), random() < 0.2 ? { failure: { code: 'provider_error' } } : {
          model: pick(MODELS), cost: Math.round(random() * 900) / 100,
          usage: { input_tokens: upTo(900), cache_read_input_tokens: upTo(90_000), cache_creation_input_tokens: upTo(900), output_tokens: upTo(900) } });
      }
    }
    for (let i = 0; i < 40; i += 1) {
      const created = new Date(day(10).getTime() + upTo(10 * 86_400_000));
      await pullRequest(pick(['A', 'A', 'B'] as const), pick(REPOS), { created, updated: new Date(created.getTime() + upTo(86_400_000)),
        ci: pick([null, null, 'passing', 'failing', 'pending']), state: pick(['open', 'closed', 'merged']) });
      await task(pick(['A', 'A', 'B'] as const), pick(['done', 'done', 'working', 'open']), Array.from({ length: upTo(4) }, () => random() < 0.7));
    }
    await recordStart(day(12));
    await addUp();
  });

  it.each([['Space A', 'A', 'mia'], ['Space B', 'B', 'bo'], ['every Space', null, 'ada']] as const)('%s', async (_label, name, who) => {
    const query = { ...(name ? space(name) : {}), ...period };
    const at = [name ? world.spaces[name] : null, period.from, period.to];
    const inSpace = '($1::uuid is null or e.space_id = $1)';
    const sessions = `from public.work_sessions ws join public.entities e on e.id = ws.entity_id
      where ${inSpace} and ws.session_kind = 'agent' and ws.started_at >= $2 and ws.started_at < $3`;
    const [overview, usage, delivery] = [
      await get<TelemetryOverview>(who, '/v2/telemetry/overview', query), await get<TelemetryUsage>(who, '/v2/telemetry/usage', query),
      await get<TelemetryDelivery>(who, '/v2/telemetry/delivery', query)];

    // 1. Sessions, and 2. how many finished. The days add up to the period.
    const started = await one(`select count(*) ${sessions}`, at);
    expect(started).toBeGreaterThan(5);
    expect(overview.sessions.started).toBe(started);
    expect(overview.sessions.results.finished).toBe(await one(`select count(*) ${sessions} and (ws.outcome = 'completed' or ws.ended_kind = 'exited_clean')`, at));
    expect(overview.sessions.results.live).toBe(await one(`select count(*) ${sessions} and ws.status = 'running'`, at));
    expect(overview.sessions.byDay.map((d) => d.day)).toEqual(['14', '15', '16', '17', '18', '19', '20'].map((n) => `2026-11-${n}`));
    expect(overview.sessions.byDay.flatMap((d) => Object.values(d.results)).reduce((a, b) => a + b, 0)).toBe(started);

    // 3. The tokens of one model on one day, from the documents themselves.
    for (const [model, n] of [[MODELS[0]!, 16], [MODELS[1]!, 18]] as const) {
      const keys = ['inputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'outputTokens'].map((k) => `coalesce((ws.usage #>> array['transcript','byModel',$2,'${k}'])::bigint, 0)`).join(' + ');
      const direct = await one(`select sum(${keys}) from public.work_sessions ws join public.entities e on e.id = ws.entity_id
          where ${inSpace} and (ws.usage_recorded_at at time zone 'UTC')::date = $3`, [at[0], model, `2026-11-${n}`])
        + await one(`select sum((t.usage->>'input_tokens')::bigint + (t.usage->>'cache_read_input_tokens')::bigint + (t.usage->>'cache_creation_input_tokens')::bigint + (t.usage->>'output_tokens')::bigint)
          from public.chat_turns t join public.entities e on e.id = t.chat_id where ${inSpace} and t.model = $2 and (t.completed_at at time zone 'UTC')::date = $3`, [at[0], model, `2026-11-${n}`]);
      const shown = usage.byModel.find((m) => m.model === model)?.tokens.values[usage.days.indexOf(`2026-11-${n}`)] ?? 0;
      expect(shown, `${model} on ${n} November`).toBe(direct);
    }

    // 4. What each teammate cost.
    const direct = await world.scratch.query<{ teammate: string; cost: string }>(
      `select teammate, sum(cost) cost from (
         select ed.src_id teammate, (ws.usage #>> '{harness,costUsd}')::numeric cost from public.work_sessions ws join public.entities e on e.id = ws.entity_id
           join public.edges ed on ed.dst_id = ws.entity_id and ed.type = 'participates_in' where ${inSpace} and ws.usage_recorded_at >= $2 and ws.usage_recorded_at < $3
         union all select c.teammate_id, t.total_cost_usd from public.chat_turns t join public.chats c on c.entity_id = t.chat_id join public.entities e on e.id = c.entity_id
           where ${inSpace} and t.completed_at >= $2 and t.completed_at < $3) x where cost is not null group by teammate`, at);
    const shown = Object.fromEntries(usage.byTeammate.filter((t) => t.costUsd.value !== null).map((t) => [t.teammate!.id, t.costUsd.value!.toFixed(2)]));
    expect(shown).toEqual(Object.fromEntries(direct.map((row) => [row.teammate, Number(row.cost).toFixed(2)])));

    // 5. Pull requests whose checks nobody read, 6. done tasks with every criterion ticked.
    const repos = await world.scratch.query<{ repo: string; total: number; unknown: number }>(
      `select pr.repo, count(*)::integer total, count(*) filter (where pr.ci_status is null)::integer unknown from public.pull_requests pr join public.entities e on e.id = pr.entity_id
        where ${inSpace} and pr.created_at < $3 and (pr.updated_at >= $2 or pr.state = 'open') group by pr.repo`, at);
    const byRepo = (rows: { repo: string | null; total: number; unknown: number }[]) => rows.map((r) => [r.repo, r.total, r.unknown]).sort();
    if (name) expect(byRepo(delivery.pullRequests.map((p) => ({ ...p, unknown: p.checks.unknown })))).toEqual(byRepo(repos));
    else expect(delivery.pullRequests.reduce((n, p) => n + p.checks.unknown, 0)).toBe(repos.reduce((n, r) => n + r.unknown, 0));
    expect(delivery.doneTasks.allTicked).toBe(await one(
      `select count(*) from public.tasks t join public.entities e on e.id = t.entity_id where ($1::uuid is null or e.space_id = $1) and t.work_status = 'done'
          and jsonb_array_length(t.acceptance_criteria) > 0 and not t.acceptance_criteria @> '[{"done": false}]'`, [at[0]]));
  });
});

/* --------------------------------------------------------------- what they mean */

describe('how a session ended', () => {
  it('has one word for each, and one restart for all that went down together', async () => {
    const at = { startedAt: day(24, 8), exitedAt: day(24, 12) };
    const seconds = (n: number) => new Date(day(24, 12).getTime() + n * 1000);
    const made = {
      finished: [{ ...at, status: 'exited', endedKind: 'exited_clean' }, { ...at, outcome: 'completed' as const, endedKind: 'crashed' }, { startedAt: day(24, 8), outcome: 'completed' as const, status: 'idle' }],
      // Worked out from endings: no start is recorded for this server. The crash fell in the same five seconds.
      restart: [{ ...at, endedKind: 'server_restart' }, { ...at, exitedAt: seconds(50), endedKind: 'server_restart' }, { ...at, exitedAt: seconds(-4), endedKind: 'crashed' }],
      stopped: [{ ...at, status: 'exited', endedKind: 'stopped_by_operator' }, { ...at, outcome: 'stopped' as const, endedKind: 'server_restart' }],
      crashed: [{ ...at, exitedAt: seconds(3_600), endedKind: 'crashed' }, { ...at, exitedAt: day(24, 9), endedKind: 'out_of_memory' }],
      login_revoked: [{ ...at, endedKind: 'credential_revoked' }],
      live: [{ startedAt: day(24, 8) }],
      never_launched: [{ createdAt: day(24, 8), startedAt: null, exitedAt: day(24, 8, 1), endedKind: null }],
      unknown: [{ ...at, exitedAt: day(24, 10), endedKind: null }],
    };
    for (const facts of Object.values(made).flat()) await world.session('B', { ...facts, node: 'another-server' });
    const overview = await get<TelemetryOverview>('bo', '/v2/telemetry/overview', { ...space('B'), ...inDays(24, 25) });
    expect(overview.sessions.results).toEqual(Object.fromEntries(Object.entries(made).map(([result, list]) => [result, list.length])));
    expect(overview.restarts).toEqual([{ at: seconds(-4).toISOString(), sessionsEnded: { value: 3, missing: null }, cameBack: 0, wentOn: null, recorded: false,
      reason: { value: null, missing: 'not_allowed' }, downSeconds: { value: null, missing: 'not_allowed' } }]);
  });

  it('a session that came back after a restart is judged by how it ended the second time', async () => {
    const id = await world.session('A', { startedAt: day(26, 8), exitedAt: day(26, 15), endedKind: 'crashed' });
    const lost = await world.session('A', { startedAt: day(26, 8), exitedAt: day(26, 10), endedKind: 'exited_clean', status: 'exited' });
    await recordStart(day(26, 10), { ended: [id, lost] });
    const { items } = await get<TelemetrySessionList>('mia', '/v2/telemetry/sessions', { ...space('A'), ...inDays(26, 27) });
    expect(Object.fromEntries(items.map((s) => [s.id, s.result]))).toEqual({ [id]: 'crashed', [lost]: 'restart' });
  });
});

describe('the agents and one agent', () => {
  it('sorts work by what it is, names it, and says why a number is missing', async () => {
    const app = await project('A', 'The app');
    const daily = await loop('A', 'Morning check', { config: { model: 'gpt-5.6-sol', reasoningEffort: 'max', projectId: app.folder, workdir: { mode: 'worktree' } } });
    const group = await world.raw(async (c) => {
      const id = await world.entity(c, 'A', 'bridge');
      await c.query(`insert into public.bridges(entity_id, space_id, provider, connection_id, credential_id, external_conversation_id, conversation, target_kind, target_id, policy)
        values ($1, $2, 'whatsapp', $1, $1, 'x', '{}', 'chat', $3, '{}')`, [id, world.spaces.A, randomUUID()]);
      return id;
    });
    const usage = { ...claudeUsage({ 'claude-opus-5-5': [1, 2, 3, 4] }, null, { tools: [{ name: 'Read', count: 14 }, { name: 'Bash', count: 61 }] }) };
    const at = (hour: number) => ({ startedAt: day(28, hour), exitedAt: day(28, hour, 39), endedKind: 'exited_clean', status: 'exited' });
    const inProject = await world.session('A', { ...at(9), title: 'Draw the map', usage, projectEntityId: app.id });
    const byLoop = await world.session('A', { ...at(10), title: 'A run', model: 'gpt-5.6-sol', projectEntityId: app.id });
    await startedBy('A', byLoop, daily);
    const answering = await world.session('A', { ...at(11), title: 'An assistant' });
    await world.raw((c) => world.edge(c, 'A', 'authored_from', answering, group, { bridgeId: group }));
    const plain = await world.session('A', { startedAt: day(28, 12), title: 'By hand', teammateId: null });

    const query = { ...space('A'), ...inDays(28, 29) };
    const list = await get<TelemetrySessionList>('mia', '/v2/telemetry/sessions', query);
    expect(list.items.map((s) => [s.id, s.work])).toEqual([
      [plain, { kind: 'other', id: null, name: null }], [answering, { kind: 'bridge', id: null, name: 'whatsapp' }],
      [byLoop, { kind: 'loop', id: null, name: null }], [inProject, { kind: 'project', id: app.id, name: 'The app' }]]);
    expect(list.byWork.map((g) => [g.work.kind, g.work.name, g.results.finished + g.results.live])).toEqual(
      [['bridge', 'whatsapp', 1], ['loop', null, 1], ['other', null, 1], ['project', 'The app', 1]]);
    expect(list.byModel.map((m) => [m.model, m.results.finished, m.results.live])).toEqual([['claude-opus-5-5', 2, 1], ['gpt-5.6-sol', 1, 0]]);
    expect(list.live.map((s) => s.id)).toContain(plain);
    expect(list.items.at(-1)).toMatchObject({ title: 'Draw the map', teammate: { title: 'Helper' }, signal: null,
      contextTokens: { value: 615_000, missing: null }, contextWindow: { value: null, missing: 'not_reported' }, costUsd: { value: null, missing: 'not_reported' } });
    expect(list.items[0]).toMatchObject({ teammate: null, endedAt: null, costUsd: { value: null, missing: 'not_recorded' } });
    expect((await get<TelemetrySessionList>('mia', '/v2/telemetry/sessions', { ...query, limit: '2' })).items).toHaveLength(2);

    // One agent: what it used, and for a loop's session what the loop had asked for.
    const detail = await get<TelemetrySessionDetail>('mia', `/v2/telemetry/sessions/${inProject}`);
    expect(detail).toMatchObject({ tools: [{ name: 'Bash', calls: 61 }, { name: 'Read', calls: 14 }], launch: null, minuteByMinute: null, contextGrowth: null });
    const onlyTalked = await world.session('B', { ...at(9), usage: claudeUsage({ 'claude-opus-5-5': [1, 2, 3, 4] }, null) });
    expect((await get<TelemetrySessionDetail>('bo', `/v2/telemetry/sessions/${onlyTalked}`)).tools, 'read, and it used none').toEqual([]);
    await world.raw((c) => c.query(`insert into public.session_manifests(work_session_id, manifest) values ($1, '{"launch":{"model":"gpt-5.6-sol","reasoningEffort":null}}')`, [byLoop]));
    expect((await get<TelemetrySessionDetail>('mia', `/v2/telemetry/sessions/${byLoop}`))).toMatchObject({ tools: null, launch: [
      { setting: 'model', asked: 'gpt-5.6-sol', started: 'gpt-5.6-sol', same: true }, { setting: 'effort', asked: 'max', started: null, same: false },
      { setting: 'project', asked: 'The app', started: 'The app', same: true }, { setting: 'folder', asked: 'worktree', started: 'scratch', same: false }] });
  });

  it('compares a session with its loop as it stood then, and not as it stands now', async () => {
    const id = await loop('A', 'Nightly', { config: { model: 'claude-opus-5-5' } });
    const launch = async (session: string) => (await get<TelemetrySessionDetail>('mia', `/v2/telemetry/sessions/${session}`)).launch;
    const run = async (n: number, hour: number, model: string) => {
      const session = await world.session('A', { startedAt: day(n, hour), exitedAt: day(n, hour, 30), endedKind: 'exited_clean', status: 'exited', model });
      await startedBy('A', session, id);
      return session;
    };
    const edit = (model: string, version: number, at: Date) => world.raw(async (c) => {
      await c.query('update public.loops set config = $2 where entity_id = $1', [id, JSON.stringify({ model })]);
      await keepVersion(c, id, version, at);
    });
    const differs = async (from: number, to: number) => (await get<TelemetryAlertList>('mia', '/v2/telemetry/alerts', { ...space('A'), ...inDays(from, to) }))
      .items.find((a) => a.id === 'launch_differs')!.times.value;

    const asItAsked = await run(3, 9, 'claude-opus-5-5');
    await edit('claude-sonnet-5-5', 2, day(4, 8));
    expect((await launch(asItAsked))![0]).toEqual({ setting: 'model', asked: 'claude-opus-5-5', started: 'claude-opus-5-5', same: true });
    expect(await differs(3, 4), 'an edit of the loop is no difference').toBe(0);

    // It asked for one model and started with another.
    const other = await run(5, 9, 'claude-opus-5-5');
    expect((await launch(other))![0]).toMatchObject({ asked: 'claude-sonnet-5-5', started: 'claude-opus-5-5', same: false });
    expect(await differs(5, 6)).toBe(1);

    // Version 3 was written over within five minutes (001), so nobody knows what it asked for. Nor what a loop asked before its first version.
    const between = await run(6, 9, 'claude-opus-5-5');
    await edit('claude-haiku-5', 4, day(6, 10));
    const early = await run(0, 9, 'claude-opus-5-5');
    expect([await launch(between), await launch(early)]).toEqual([null, null]);
    expect(await differs(6, 7)).toBe(0);
  });

  it('tells the steps tm8 saw, in order', async () => {
    const id = await world.session('A', { startedAt: day(29, 9), exitedAt: day(29, 12), endedKind: 'exited_clean', status: 'exited' });
    const done = await task('A', 'done');
    const pr = await pullRequest('A', 'acme/app', { created: day(29, 11), by: id });
    const form = await world.raw(async (c) => {
      const asked = await world.entity(c, 'A', 'form', randomUUID(), { createdAt: day(29, 10) });
      await c.query(`insert into public.forms(entity_id, title) values ($1, 'Which provider?')`, [asked]);
      await c.query(`insert into public.form_responses(form_id, space_id, respondent_id, status, structure_version, lineage_key, is_current, submitted_at, questions_snapshot)
        values ($1, $2, $3, 'submitted', 1, gen_random_uuid(), true, $4, '[]')`, [asked, world.spaces.A, world.members['miaA'], day(29, 10, 4)]);
      await world.edge(c, 'A', 'authored_from', asked, id);
      await c.query(`insert into public.activity(space_id, entity_id, verb, work_session_id, created_at) values ($1, $2, 'completed', $3, $4)`,
        [world.spaces.A, done, id, day(29, 11, 30)]);
      return asked;
    });
    const { steps } = await get<TelemetrySessionDetail>('mia', `/v2/telemetry/sessions/${id}`);
    expect(steps.map((s) => [s.at, s.step, s.entity?.id ?? null, s.entity?.kind ?? null, s.entity?.title ?? null])).toEqual([
      [day(29, 9).toISOString(), 'started', null, null, null], [day(29, 10).toISOString(), 'asked', form, 'form', 'Which provider?'],
      [day(29, 10, 4).toISOString(), 'answered', form, 'form', 'Which provider?'], [day(29, 11).toISOString(), 'pull_request', pr, 'pull_request', 'A change'],
      [day(29, 11, 30).toISOString(), 'completed', done, 'task', 'A task'], [day(29, 12).toISOString(), 'ended', null, null, null]]);
  });
});

describe('a period', () => {
  it('is whole days: the first and the last count in full by every measure, and the answer says so', async () => {
    const at = (n: number, hour: number) => ({ startedAt: day(n, hour), exitedAt: day(n, hour, 30), endedKind: 'exited_clean', status: 'exited' });
    await world.session('B', { ...at(22, 2), usage: claudeUsage({ 'claude-haiku-5': [1, 0, 0, 1] }, 1) });
    await world.session('B', { ...at(23, 22), usage: claudeUsage({ 'claude-haiku-5': [10, 0, 0, 10] }, 2) });
    await addUp();
    const asked = { ...space('B'), from: day(22, 15).toISOString(), to: day(23, 9).toISOString() };
    const whole = { spaceId: world.spaces.B, from: day(22, 0).toISOString(), to: day(24, 0).toISOString() };
    const overview = await get<TelemetryOverview>('bo', '/v2/telemetry/overview', asked);
    const usage = await get<TelemetryUsage>('bo', '/v2/telemetry/usage', asked);
    expect([overview.period, usage.period]).toEqual([whole, whole]);
    expect(overview.sessions.started).toBe(2);
    expect(usage.byModel.find((m) => m.model === 'claude-haiku-5')!.tokens.values).toEqual([2, 20]);
    // Today is as long as it is.
    const { period } = await get<TelemetryOverview>('bo', '/v2/telemetry/overview', space('B'));
    expect(period.from).toMatch(/T00:00:00\.000Z$/);
    expect(Math.abs(Date.parse(period.to) - Date.now())).toBeLessThan(60_000);
  });
});

describe('tokens and cost: what is not known does not read 0', () => {
  it('has no number for the days the totals did not reach', async () => {
    const read = () => get<TelemetryUsage>('mia', '/v2/telemetry/usage', { ...space('A'), ...inDays(14, 21) });
    // The job last came through on the 18th.
    await world.raw((c) => c.query('update public.telemetry_starts set totals_at = $1 where totals_at is not null', [day(18, 10)]));
    const { byModel } = await read();
    expect(byModel.length).toBeGreaterThan(0);
    for (const { model, tokens } of byModel) {
      expect(tokens.values.slice(5), model).toEqual([null, null]);
      expect(tokens.values.slice(0, 5), model).not.toContain(null);
      expect(tokens.missing).toBe('not_recorded');
    }
    await addUp();
    expect((await read()).byModel.flatMap((m) => m.tokens.values)).not.toContain(null);
  });

  it('has no number for the days before tm8 kept totals, and a real 0 for a quiet day after', async () => {
    const { days, byModel } = await get<TelemetryUsage>('mia', '/v2/telemetry/usage', { ...space('A'), from: day(1, 0).toISOString(), to: day(31, 0).toISOString() });
    // The first start is recorded on 2 November, the first use later.
    for (const model of byModel) {
      expect(model.tokens.values.slice(0, 2), model.model).toEqual([null, expect.any(Number)]);
      expect(model.tokens.missing).toBe('not_recorded');
      expect(model.tokens.values[days.indexOf('2026-11-03')], 'a day without use').toBe(0);
    }
  });

  it('has no number for what no tool reported, and counts what could not be added', async () => {
    const at = { startedAt: day(25, 8), exitedAt: day(25, 9), endedKind: 'exited_clean', status: 'exited', model: 'gpt-5.6-sol', tool: 'codex', usageSource: 'codex_rollout' as const };
    const said = (totals: unknown) => ({ transcript: { models: ['gpt-5.6-sol'], byModel: {}, totals, tools: [] }, harness: null });
    await world.session('B', { ...at, usage: said({ inputTokens: 100, cacheReadTokens: 60, cacheCreationTokens: 0, outputTokens: 7 }) });
    await world.session('B', { ...at, usage: said('nothing to read') });
    // Read, and no model answered in it: it used nothing, and that is known.
    await world.session('B', { ...at, tool: 'claude-code', usageSource: 'claude_transcript', usage: claudeUsage({ '<synthetic>': [0, 0, 0, 0] }, null) });
    // It said what it cost, and not how many tokens it took.
    const chat = await world.chat('B', 'Costs');
    await world.answer(chat, day(25, 10), { usage: {}, cost: 2 });
    await recordStart(day(25, 1));
    await addUp();
    const read = () => get<TelemetryUsage>('bo', '/v2/telemetry/usage', { ...space('B'), ...inDays(25, 26) });
    const usage = await read();
    const silent = { value: null, missing: 'not_reported' }, two = { value: 2, missing: null };
    const known = { value: { input: 40, cacheRead: 60, cacheWrite: null, output: 7 }, missing: null };
    expect(usage.totals).toEqual([{ counting: 'claude', tokens: silent, costUsd: two }, { counting: 'codex', tokens: known, costUsd: silent }]);
    expect(usage.byModel).toEqual([
      { model: 'gpt-5.6-sol', counting: 'codex', tokens: { values: [107], missing: null } },
      { model: 'claude-opus-5-5', counting: 'claude', tokens: { values: [null], missing: 'not_reported' } }]);
    expect(usage.byTeammate.map((t) => [t.counting, t.tokens, t.costUsd])).toEqual([['codex', known, silent], ['claude', silent, two]]);
    expect(usage.chat).toMatchObject({ chat: { id: chat }, tokens: silent, costUsd: two });
    expect(usage.sessionsNotRead).toBe(1);
    // A chat that is in none of the numbers is said to be, like a session.
    await world.raw((c) => c.query('delete from public.telemetry_usage where source_id = $1', [chat]));
    expect(await read()).toMatchObject({ sessionsNotRead: 2, totals: [{ counting: 'codex' }] });
    await addUp();
  });

  it('lists a teammate whose tool says nothing, a loop with its runs, and the dearest chat answer by answer', async () => {
    const silent = await world.raw(async (c) => {
      const id = await world.entity(c, 'B', 'team_member');
      await c.query(`insert into public.team_members(entity_id, owner_member_id, name) values ($1, $2, 'Quiet teammate')`, [id, world.members['boB']]);
      return id;
    });
    const at = { startedAt: day(30, 8), exitedAt: day(30, 9), endedKind: 'exited_clean', status: 'exited' };
    await world.session('B', { ...at, tool: 'grok', teammateId: silent });
    await world.session('B', { ...at });
    const review = await loop('B', 'Review', {}, [['fired', 'completed']]);
    const run = await world.session('B', { ...at, usage: claudeUsage({ 'claude-opus-5-5': [1, 900, 0, 99] }, 3) });
    await startedBy('B', run, review);
    await world.raw((c) => c.query('update public.loop_runs set fired_at = $2 where loop_id = $1', [review, day(30, 8)]));
    const chat = await world.chat('B', 'Weekend plans');
    await world.answer(chat, day(30, 10), { usage: { input_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: 5 }, cost: 8.17 });
    await world.answer(chat, day(30, 11), { failure: { code: 'provider_error' }, says: 'Login expired · Please run /login' });
    await addUp();
    const usage = await get<TelemetryUsage>('bo', '/v2/telemetry/usage', { ...space('B'), ...inDays(30, 31) });
    const gone = { value: null, missing: 'not_reported' };
    expect(usage.byTeammate).toEqual([
      { teammate: { id: world.teammates.B, title: 'Other' }, counting: 'claude', tokens: { value: { input: 6, cacheRead: 990, cacheWrite: 0, output: 104 }, missing: null },
        costUsd: { value: 11.17, missing: null }, sessionsNotRead: 1 },
      { teammate: { id: silent, title: 'Quiet teammate' }, counting: null, tokens: gone, costUsd: gone, sessionsNotRead: 1 }]);
    expect(usage.loops).toEqual([expect.objectContaining({ loop: { id: review, title: 'Review' }, runs: 1, costUsd: { value: 3, missing: null }, sessionsNotRead: 0 })]);
    expect(usage.chat).toMatchObject({ chat: { id: chat, title: 'Weekend plans' }, costUsd: { value: 8.17 }, tokens: { value: { cacheRead: 90 } },
      answers: [{ failed: false, costUsd: { value: 8.17 } }, { failed: true, costUsd: gone }] });
    expect(usage).toMatchObject({ sessionsNotRead: 2, limitsSeen: 0, loginsFailed: 1 });
    const overview = await get<TelemetryOverview>('bo', '/v2/telemetry/overview', { ...space('B'), ...inDays(30, 31) });
    expect(overview.dearestChat).toEqual({ chat: { id: chat, title: 'Weekend plans' }, answers: 1, costUsd: { value: 8.17, missing: null } });
  });
});

describe('delivery', () => {
  it('says of each loop whether it runs, and of a merged pull request how long it took', async () => {
    const soon = new Date(Date.now() - 60_000);
    const fired = (...outcomes: string[]) => outcomes.map((o): [string, string] => (o === 'skipped' ? ['skipped', null as never] : ['fired', o]));
    const nobody = { armed_by_identity_id: null, targets: [{ bridgeId: randomUUID(), text: null }] };
    await world.raw((c) => c.query('update public.loops set enabled = false'));
    const loops: Record<string, string> = {
      never_ran: await loop('A', 'Never', { ...nobody, next_run_at: soon }),
      failing: await loop('A', 'Sweep', {}, fired('failed', 'skipped', 'failed', 'timed_out', 'completed')),
      shaky: await loop('A', 'Review', {}, fired('completed', 'failed', 'completed', 'completed', 'completed', 'completed', 'completed', 'failed')),
      at_risk: await loop('A', 'Reminder', nobody),
      fine: await loop('A', 'New', {}),
    };
    await loop('A', 'Off', { enabled: false, next_run_at: soon });
    const by = await world.session('A', { startedAt: day(30, 8) });
    await pullRequest('A', 'acme/app', { created: day(30, 10), merged: day(30, 16), by, ci: 'passing' });
    await pullRequest('A', 'acme/app', { created: day(30, 10), merged: day(30, 12) });
    // This session took over a pull request that was there already. How long that was in the making nobody knows.
    await pullRequest('A', 'acme/app', { created: day(30, 10), merged: day(30, 14), by: await world.session('A', { startedAt: day(30, 11) }) });
    const delivery = await get<TelemetryDelivery>('mia', '/v2/telemetry/delivery', { ...space('A'), ...inDays(30, 31) });
    expect(delivery.loops.map((l) => [l.state, l.loop.id, l.canRun])).toEqual(
      Object.entries(loops).map(([state, id]) => [state, id, !['never_ran', 'at_risk'].includes(state)]));
    expect(delivery.loops.map((l) => l.recent)).toEqual([
      { runs: 0, finished: 0, failed: 0 }, { runs: 4, finished: 1, failed: 3 }, { runs: 7, finished: 6, failed: 1 },
      { runs: 0, finished: 0, failed: 0 }, { runs: 0, finished: 0, failed: 0 }]);
    // One of the three is known to have begun at eight.
    expect(delivery.leadTime).toMatchObject({ pullRequests: 3, buildHours: { value: 2, missing: null }, openHours: { value: 4, missing: null }, testHours: null });
    expect(delivery.steps).toBeNull();
    const overview = await get<TelemetryOverview>('mia', '/v2/telemetry/overview', space('A'));
    expect(overview.loops).toEqual({ on: 5, neverRan: 1, failing: 1 });
    const quiet = await get<TelemetryDelivery>('mia', '/v2/telemetry/delivery', { ...space('A'), from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' });
    expect(quiet.leadTime).toMatchObject({ pullRequests: 0, buildHours: { value: null, missing: 'not_recorded' } });
  });

  it('reads the events of the period once, and not the event log of the Space for each pull request', async () => {
    for (let i = 0; i < 30; i += 1) await pullRequest('A', 'acme/log', { created: day(20), merged: day(20, 20) });
    // One busy Space among many quiet ones: Postgres takes it for a quiet one too, and would walk it if the query lets it.
    await world.raw((c) => c.query(
      `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
       select case when n <= 25000 then $1::uuid else gen_random_uuid() end, 2e9::bigint + n, 'message.created', '{}', $2::timestamptz,
              array[gen_random_uuid(), gen_random_uuid()] from generate_series(1, 25040) n`, [world.spaces.A, day(2)]));
    await world.scratch.query('analyze public.workspace_events, public.pull_requests, public.entities');
    const rowsRead = await world.as('mia', undefined, async (q) => {
      const soFar = async () => Number((await q.query<{ n: string }>(
        `select coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) as n from pg_stat_xact_user_tables where relname = 'workspace_events'`))[0]?.n ?? 0);
      const before = await soFar();
      const { leadTime } = await q.rpc<{ leadTime: { pullRequests: number } }>('read_telemetry_delivery',
        [world.spaces.A, day(20, 0).toISOString(), day(21, 0).toISOString()]);
      expect(leadTime.pullRequests).toBe(30);
      return await soFar() - before;
    });
    // The 25,000 of the second of the month are not in the period.
    expect(rowsRead).toBeLessThan(1_000);
  });

  it('keeps the name of a repository in a Space the reader is not in to itself', async () => {
    await pullRequest('B', 'secret/plans', { created: day(30, 10), updated: day(30, 11) });
    const { pullRequests } = await get<TelemetryDelivery>('ada', '/v2/telemetry/delivery', inDays(30, 31));
    expect(JSON.stringify(pullRequests)).not.toContain('secret');
    expect(pullRequests.find((p) => p.repo === null)!.total).toBeGreaterThan(0);
  });
});

describe('security', () => {
  it('lists what stopped agents, calls by day, refusals and requests to approve', async () => {
    const at = (hour: number, minute = 0) => day(27, hour, minute);
    const stopped = (hour: number, minute: number, over: object) => world.session('A', { startedAt: day(26), exitedAt: at(hour, minute), ...over });
    // One login, gone at once for two models, across the mark of ten minutes.
    await stopped(11, 18, { endedKind: 'credential_revoked' });
    await stopped(11, 22, { endedKind: 'credential_revoked', model: 'claude-sonnet-5-5' });
    await stopped(11, 5, { endedKind: 'exited_clean', usage: claudeUsage({}, null, { lastApiError: "You've hit your weekly limit · resets Dec 24 at 1pm (UTC)" }) });
    await stopped(12, 0, { endedKind: 'crashed', usage: claudeUsage({}, null, { lastApiError: 'API Error: 529 overloaded' }) });
    const chat = await world.chat('A');
    await world.answer(chat, at(20), { failure: { code: 'credential_unavailable', message: 'Reconnect' } });
    await world.answer(chat, at(21), { failure: { code: 'interrupted', message: 'Stopped before the agent finished.' }, says: `Your weekly limit is ${'explained at length. '.repeat(20)}` });
    const ask = await world.raw(async (c) => {
      for (const [outcome, reason, n] of [['succeeded', null, 5], ['failed', null, 2], ['denied', 'not_selected', 3], ['denied', 'credential_required', 1], ['started', null, 9]] as const) {
        for (let i = 0; i < n; i += 1) await connectorCall(c, 'A', at(9, i), outcome, reason);
      }
      await connectorCall(c, 'B', at(9), 'denied', 'session_changed');
      const task = await world.entity(c, 'A', 'task');
      await c.query(`insert into public.tasks(entity_id, title) values ($1, 'Ship it')`, [task]);
      const { rows: [{ id }] } = await c.query(
        `insert into public.attention_requests(space_id, entity_id, reason, points, status, requested_by, resolved_at, origin, action_type, created_at)
         values ($1, $2, 'Merge the change', 5, 'resolved', $3, $4, 'agent', 'approve', $5) returning id`, [world.spaces.A, task, world.teammates.A, at(10, 50), at(10, 42)]);
      return { id, task };
    });
    const security = await get<TelemetrySecurity>('olu', SECURITY, { ...space('A'), from: day(26, 0).toISOString(), to: day(28, 0).toISOString() });
    expect(security.stops.map((s) => [s.at, s.kind, s.model, s.sessions, s.chats, s.resetsAt])).toEqual([
      [at(20).toISOString(), 'login_failed', 'claude-opus-5-5', 0, 1, null], [at(11, 18).toISOString(), 'login_revoked', null, 2, 0, null],
      [at(11, 5).toISOString(), 'provider_limit', 'claude-opus-5-5', 1, 0, null]]);
    expect(security.connectorCalls).toEqual({ days: ['2026-11-26', '2026-11-27'], succeeded: { values: [0, 5], missing: null },
      failed: { values: [0, 2], missing: null }, refused: { values: [0, 4], missing: null } });
    expect(security.refusals).toEqual([{ reason: 'not_selected', calls: 3 }, { reason: 'credential_required', calls: 1 }]);
    expect(security.approvals).toEqual([{ id: ask.id, at: at(10, 42).toISOString(), ask: 'Merge the change', entity: { id: ask.task, title: 'Ship it' },
      askedBy: { id: world.teammates.A, title: 'Helper' }, answer: 'resolved', answeredAt: at(10, 50).toISOString() }]);
    expect(security.findings).toBeNull();
  });

  it('says how a request to approve was answered, and calls none dismissed that nobody dismissed', async () => {
    // Only the five can be stored today. The next status somebody adds must not read as an answer it is not.
    await world.scratch.query('alter table public.attention_requests drop constraint attention_requests_status_check');
    const statuses = ['open', 'acknowledged', 'resolved', 'dismissed', 'cleared', 'parked'];
    await world.raw(async (c) => {
      const task = await world.entity(c, 'A', 'task');
      await c.query(`insert into public.tasks(entity_id, title) values ($1, 'Ship it')`, [task]);
      for (const [i, status] of statuses.entries()) {
        await c.query(
          `insert into public.attention_requests(space_id, entity_id, reason, points, status, requested_by, resolved_at, origin, action_type, created_at)
           values ($1, $2, $3, 5, $3, $4, $5, 'agent', 'approve', $6)`, [world.spaces.A, task, status, world.teammates.A, i < 2 ? null : day(19, 10), day(19, 9, i)]);
      }
    });
    const { approvals } = await get<TelemetrySecurity>('olu', SECURITY, { ...space('A'), ...inDays(19, 20) });
    expect(approvals.reverse().map((a) => [a.ask, a.answer, a.answeredAt !== null])).toEqual([
      ['open', 'waiting', false], ['acknowledged', 'waiting', false], ['resolved', 'resolved', true], ['dismissed', 'dismissed', true],
      // tm8 closed it: it was approved, merged, or no longer needed.
      ['cleared', 'done', true], ['parked', 'unknown', true]]);
  });

  it('knows a limit and a lost login by the words the tools print, and nothing else by them', async () => {
    const said = {
      provider_limit: [
        "You've hit your limit · resets 3pm (UTC)", 'Claude AI usage limit reached|1760000000', '5-hour limit reached ∙ resets 7pm', 'Credit balance is too low',
        '{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit."}',
        "You've hit your usage limit. Upgrade to Pro or try again in 3 days.", 'You exceeded your current quota, please check your plan and billing details.'],
      login_failed: [
        'Invalid API key · Please run /login', 'OAuth token has expired. Please obtain a new token or refresh your existing token.',
        '{"type":"authentication_error","message":"Invalid bearer token"}',
        'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.'],
      nothing: [
        'API Error: 529 Overloaded', 'prompt is too long: 208310 tokens > 200000 maximum', 'stream disconnected before completion',
        'Invalid token `}` at line 3', 'context window limit'],
    };
    for (const [kind, sentences] of Object.entries(said)) {
      for (const sentence of sentences) {
        const [row] = await world.scratch.query<{ kind: string | null }>('select internal.telemetry_stop_kind($1) as kind', [sentence]);
        expect(row!.kind ?? 'nothing', sentence).toBe(kind);
      }
    }
  });

  it('has no number for a day before tm8 counted calls, nor for one whose calls are gone', async () => {
    const august = { ...space('A'), from: '2026-08-01T00:00:00Z', to: '2026-08-03T00:00:00Z' };
    const refused = async (mode: SpaceSessionsMode) => ((await call('olu/A', SECURITY, august, mode)).data as TelemetrySecurity).connectorCalls.refused;
    const unknown = { values: [null, null], missing: 'not_recorded' };
    expect(await refused('agents')).toEqual(unknown);
    // Now it was counting by then, and nothing was refused. This server keeps every call, the other one 90 days.
    const id = await recordStart(new Date('2026-07-01T00:00:00Z'), { node: 'another-server' });
    expect(await refused('agents')).toEqual({ values: [0, 0], missing: null });
    expect(await refused('enforce')).toEqual(unknown);
    await world.raw((c) => c.query('delete from public.telemetry_starts where id = $1', [id]));
  });
});

describe('alerts', () => {
  it('answers all twelve, and says which it cannot know and which it may not tell', async () => {
    const quietSpace = async (as: string) => Object.fromEntries((await get<TelemetryAlertList>(as, '/v2/telemetry/alerts', { ...space('A'), ...inDays(27, 28) })).items.map((a) => [a.id, a]));
    await task('A', 'working', [], { since: new Date(Date.now() - 2 * 3_600_000) });
    await task('A', 'working', [], { since: new Date() });
    const items = await quietSpace('mia');
    expect(items['swap_high']).toMatchObject({ state: { value: null, missing: 'not_allowed' }, times: { value: null, missing: 'not_allowed' } });
    expect(items['agent_silent']!.state).toEqual({ value: null, missing: 'not_recorded' });
    expect(items['spend_limit']!.state).toEqual({ value: null, missing: 'not_recorded' });
    expect(items['provider_limit']).toMatchObject({ state: { value: 'open' }, times: { value: 1 }, affected: { value: 1 } });
    expect(items['login_stopped']).toMatchObject({ state: { value: 'open' }, times: { value: 2 }, affected: { value: 3 } });
    expect(items['loop_did_not_run']).toMatchObject({ state: { value: 'open' }, times: { value: 1 } });
    expect(items['loop_failing']!.times.value).toBe(1);
    expect(items['restart_ended_sessions']).toMatchObject({ state: { value: 'quiet', missing: null }, times: { value: 0, missing: null } });
    const working = await world.scratch.query<{ n: number }>(`select count(*)::integer n from public.tasks t join public.entities e on e.id = t.entity_id
      where e.space_id = $1 and t.work_status = 'working' and t.updated_at < now() - interval '1 hour'`, [world.spaces.A]);
    expect(items['working_task_no_agent']!.times.value).toBe(working[0]!.n);
    // No sample yet: a server admin is told that nothing is recorded.
    expect((await quietSpace('ada/A'))['swap_high']!.state).toEqual({ value: null, missing: 'not_recorded' });
  });

  it('counts a spell of high swap or load after ten minutes, and not a spike', async () => {
    const hourAgo = Date.now() - 3_600_000;
    const at = (minute: number, second = 0) => new Date(hourAgo + (minute * 60 + second) * 1000);
    const id = await recordStart(at(0));
    await world.raw(async (c) => {
      for (let s = 0; s < 60 * 60; s += 15) {
        const minute = s / 60;
        // Swap: full from 10 to 25, with one low reading in between, and from 48 to the end. Load: above the cores for five minutes only.
        const swap = (minute >= 10 && minute < 25 && minute !== 15) || minute >= 48 ? 95 : 10;
        await c.query(`insert into public.telemetry_samples(step_seconds, at, start_id, swap_used, swap_total, load_1m, cores) values (15, $1, $2, $3, 100, $4, 8)`,
          [at(0, s), id, swap, minute >= 30 && minute < 35 ? 9 : 3]);
      }
    });
    const list = await get<TelemetryAlertList>('ada', '/v2/telemetry/alerts', { from: at(0).toISOString() });
    const of = (alert: string) => list.items.find((a) => a.id === alert)!;
    expect(of('swap_high')).toMatchObject({ state: { value: 'open', missing: null }, times: { value: 2, missing: null }, lastAt: at(60).toISOString() });
    expect(of('load_high')).toMatchObject({ state: { value: 'quiet', missing: null }, times: { value: 0, missing: null }, lastAt: null });
  });
});

describe('the server', () => {
  beforeEach(() => world.raw(async (c) => {
    for (const table of ['telemetry_requests', 'telemetry_samples', 'telemetry_starts']) await c.query(`delete from public.${table}`);
  }));

  it('draws a day in steps of fifteen minutes, with a gap where nothing was recorded', async () => {
    const from = new Date(Date.now() - 86_400_000);
    const at = (minutes: number) => new Date(Math.ceil(from.getTime() / 900_000) * 900_000 + minutes * 60_000);
    const run = { runs: 10, failures: 2, lastRunAt: at(20).toISOString(), lastRunFailed: true };
    const id = await recordStart(at(0), { reason: 'requested', jobs: { 'sidecar.daily-backup': run, 'loops.execute-due': run } });
    await recordStart(at(5), { node: 'another-server' });
    await world.raw(async (c) => {
      for (const [minutes, cpu, swap, delay] of [[0, 40, 50, 1_100], [10, 60, null, 9_000], [30, 80, 100, null]] as const) {
        await c.query(`insert into public.telemetry_samples(step_seconds, at, start_id, cpu_percent, memory_used, memory_total, swap_used, swap_total, event_delay_ms)
          values (15, $1, $2, $3, 1, 4, $4, 200, $5)`, [at(minutes), id, cpu, swap, delay]);
      }
      const bars = (...counts: [number, number][]) => { const took = Array<number>(17).fill(0); for (const [bar, n] of counts) took[bar] = n; return took; };
      for (const [minutes, took, refused] of [[0, bars([3, 50]), 1], [1, bars([3, 40], [10, 10]), 2]] as const) {
        await c.query(`insert into public.telemetry_requests(step_seconds, at, start_id, answered, refused, timed_out, database_failed, other_failed, took)
          values (60, $1, $2, $3, $4, 0, 0, 0, $5)`, [at(minutes), id, took.reduce((a, b) => a + b, 0), refused, took]);
      }
    });
    liveJobs = [{ name: 'loops.execute-due', state: 'running', intervalMs: 1, lastRunAt: at(60).toISOString(), lastOutcome: null, lastError: null, runs: 5, failures: 0, overruns: 0, nextRunAt: null },
      { name: 'sidecar.daily-backup', state: 'idle', intervalMs: 1, lastRunAt: null, lastOutcome: null, lastError: null, runs: 0, failures: 0, overruns: 0, nextRunAt: null }];
    const server = await get<TelemetryServer>('ada/A', SERVER);
    liveJobs = undefined;
    expect(server.stepSeconds).toBe(900);
    expect(server.times.length).toBe(97);
    const step = server.times.indexOf(at(0).toISOString());
    const three = (series: { values: (number | null)[] }) => series.values.slice(step, step + 3);
    expect(three(server.cpuPercent)).toEqual([50, null, 80]);
    expect(three(server.memoryPercent)).toEqual([25, null, 25]);
    // The average of the readings there were.
    expect(three(server.swapPercent)).toEqual([25, null, 50]);
    expect(server.cpuPercent.missing).toBe('not_recorded');
    expect(three(server.inside.eventDelayMs)).toEqual([9_000, null, null]);
    expect(three(server.requests)).toEqual([100, null, null]);
    expect(three(server.errors.refused)).toEqual([3, null, null]);
    expect(server.typicalMs.values[step]).toBeCloseTo(20 + 15 * (50 / 90), 5);
    expect(server.slowMs.values[step]).toBeCloseTo(400, 5);
    expect(server.restarts.at(-1)).toMatchObject({ at: at(0).toISOString(), reason: { value: 'requested' }, sessionsEnded: { value: 0, missing: null } });
    expect(server).toMatchObject({ startedAt: at(0).toISOString(), startReason: { value: 'requested', missing: null }, uptime: null });
    expect(server.machine).toMatchObject({ load: { value: 8.9, missing: null }, swapUsedBytes: { value: null, missing: 'not_reported' } });
  });

  it('keeps what earlier runs of tm8 counted about a job beside what this one counts', async () => {
    const run = { runs: 10, failures: 2, lastRunAt: '2026-11-08T10:00:00.000Z', lastRunFailed: true };
    await recordStart(day(8, 9), { jobs: { 'sidecar.daily-backup': run, 'loops.execute-due': run, 'a.job-that-is-gone': run } });
    // This process began on 9 November, and its own row is a minute behind what it knows.
    await recordStart(day(9, 0, 1), { jobs: { 'loops.execute-due': { ...run, runs: 4 } } });
    const live = (name: string, over: Partial<JobStatus>): JobStatus => ({ name, state: 'idle', intervalMs: 1, lastRunAt: null, lastOutcome: null, lastError: null,
      runs: 0, failures: 0, overruns: 0, nextRunAt: null, ...over });
    liveJobs = [live('loops.execute-due', { state: 'running', runs: 5, lastRunAt: '2026-11-09T10:00:00.000Z' }), live('sidecar.daily-backup', {})];
    const server = await get<TelemetryServer>('ada', SERVER, inDays(8, 10));
    liveJobs = undefined;
    expect(server.jobs).toEqual([
      { name: 'loops.execute-due', runs: 15, failures: 2, lastRunAt: '2026-11-09T10:00:00.000Z', lastRunFailed: false, running: true },
      // It has not run since the start. Before this it looked as if it never had.
      { name: 'sidecar.daily-backup', runs: 10, failures: 2, lastRunAt: '2026-11-08T10:00:00.000Z', lastRunFailed: true, running: false }]);
    expect(server.jobsSince).toBe(day(8, 9).toISOString());
  });
});

describe('no stored document breaks a read', () => {
  const ODD = { fraction: 1.5, text: '12 tokens', negative: -3, huge: 1e30, nothing: null, list: [1, 2], object: { n: 1 }, truth: true };
  /** October: nothing else is there. */
  const day0 = (hour: number) => day(-10, hour);
  const sessions: Record<string, string> = {};

  beforeAll(async () => {
    await world.raw(async (c) => {
      for (const table of ['telemetry_requests', 'telemetry_samples', 'telemetry_starts']) await c.query(`delete from public.${table}`);
    });
    const good = { runs: 3, failures: 1, lastRunAt: day0(6).toISOString(), lastRunFailed: false };
    // Neither in the period nor going on: what it counted does not belong to these days.
    await recordStart(day(-5), { jobs: { 'later.job': good } });
    await recordStart(day(-4));
    await recordStart(day0(7), { jobs: { 'sidecar.daily-backup': good, ...Object.fromEntries(Object.entries(ODD).flatMap(([name, odd]) => [
      [`${name}.facts`, { runs: odd, failures: odd, lastRunAt: odd, lastRunFailed: odd }], [`${name}.last-run`, { ...good, lastRunAt: odd === null ? 7 : odd }], [`${name}.all`, odd]])) } });
    const at = { startedAt: day0(8), exitedAt: day0(9), endedKind: 'exited_clean', status: 'exited' };
    for (const [name, odd] of Object.entries(ODD)) {
      const four = { inputTokens: odd, cacheReadTokens: odd, cacheCreationTokens: odd, outputTokens: odd };
      const shapes: Record<string, unknown> = {
        // Every number and every name is odd. Then what holds them. Then all of it.
        numbers: { transcript: { lastTurnContextTokens: odd, contextWindow: odd, byModel: { 'claude-opus-5-5': four }, models: [odd], lastApiError: odd,
          tools: [{ name: 'Read', count: odd }, { name: odd, count: 2 }, odd] }, harness: { costUsd: odd } },
        holders: { transcript: { byModel: odd, tools: odd, totals: odd, models: odd }, harness: odd },
        whole: { transcript: odd },
      };
      for (const [shape, usage] of Object.entries(shapes)) sessions[`${name} ${shape}`] = await world.session('B', { ...at, usage });
      sessions[`${name} codex`] = await world.session('B', { ...at, tool: 'codex', usageSource: 'codex_rollout', usage: { transcript: { totals: four, models: [odd] }, harness: null } });
      // What its loop asked for, what it started with, what it answered, what it did, and what happened to its pull request.
      const by = await loop('B', `Odd ${name}`);
      await startedBy('B', sessions[`${name} numbers`]!, by);
      await startedBy('B', sessions[`${name} holders`]!, by);
      const chat = await world.chat('B', `Odd ${name}`);
      await world.answer(chat, day0(10), { usage: { input_tokens: odd, cache_read_input_tokens: odd, cache_creation_input_tokens: odd, output_tokens: odd } as never, cost: Number.NaN });
      await world.answer(chat, day0(11), { failure: { code: odd, message: odd } as never });
      const pr = await pullRequest('B', 'acme/odd', { created: day0(8), state: 'merged', by: sessions[`${name} whole`]! });
      await task('B', 'done', []).then((id) => world.raw((c) => c.query('update public.tasks set acceptance_criteria = $2 where entity_id = $1', [id, JSON.stringify([odd, { done: odd }])])));
      await world.raw(async (c) => {
        await c.query('insert into public.entity_versions(entity_id, version, snapshot, changed_at) values ($1, 0, $2, $3)', [by,
          JSON.stringify({ content: { action: 'spawn', config: { model: odd, reasoningEffort: odd, projectId: odd, workdir: odd } } }), day(-20)]);
        await c.query('insert into public.session_manifests(work_session_id, manifest) values ($1, $2)', [sessions[`${name} numbers`], JSON.stringify({ launch: { model: odd, reasoningEffort: odd } })]);
        await c.query('insert into public.session_manifests(work_session_id, manifest) values ($1, $2)', [sessions[`${name} holders`], JSON.stringify({ launch: odd })]);
        await c.query(`insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
          values ($1, (random() * 1e9)::bigint, 'git.pr_state_changed', $2, $3, array[$4::uuid]), ($1, (random() * 1e9)::bigint, 'git.pr_state_changed', $5, $3, array[$4::uuid])`,
        [world.spaces.B, JSON.stringify({ state: odd }), day0(12), pr, JSON.stringify(odd)]);
      });
    }
    await addUp();
  });

  it.each([...OF_A_SPACE, SECURITY])('%s, of a Space and of every Space', async (path) => {
    for (const [as, query] of [['bo', space('B')], ['ada', {}]] as const) {
      const answer = await call(as, path, { ...query, ...inDays(-10, -9) });
      expect([answer.status, answer.error], as).toEqual([200, undefined]);
    }
  });

  it('the server, whatever an earlier run wrote about its jobs', async () => {
    const server = await get<TelemetryServer>('ada', SERVER, inDays(-10, -9));
    expect(server.jobs).toEqual([{ name: 'sidecar.daily-backup', runs: 3, failures: 1, lastRunAt: day0(6).toISOString(), lastRunFailed: false, running: false }]);
  });

  it('one agent, whatever its transcript says', async () => {
    for (const [what, id] of Object.entries(sessions)) {
      const answer = await call('bo', `/v2/telemetry/sessions/${id}`);
      expect([answer.status, answer.error], what).toEqual([200, undefined]);
    }
  });

  it('rounds a fraction down, and says "not reported" for what is no number', async () => {
    const { items } = await get<TelemetrySessionList>('bo', '/v2/telemetry/sessions', { ...space('B'), ...inDays(-10, -9) });
    const told = Object.fromEntries(items.map((s) => [s.id, [s.contextTokens, s.contextWindow, s.costUsd]]));
    const silent = { value: null, missing: 'not_reported' };
    for (const name of Object.keys(ODD)) {
      expect(told[sessions[`${name} numbers`]!], name).toEqual(name === 'fraction'
        ? [{ value: 1, missing: null }, { value: 1, missing: null }, { value: 1.5, missing: null }] : [silent, silent, silent]);
    }
    const tools = async (name: string) => (await get<TelemetrySessionDetail>('bo', `/v2/telemetry/sessions/${sessions[name]}`)).tools;
    expect(await tools('fraction numbers')).toEqual([{ name: '1.5', calls: 2 }, { name: 'Read', calls: 1 }]);
    expect(await tools('nothing numbers'), 'a tool without a name or a number is left out').toEqual([]);
    expect(await tools('text holders'), 'no list, so nobody knows').toBeNull();
    // The one that says 1.5 four times over is added up as four, in each way of counting.
    const usage = await get<TelemetryUsage>('bo', '/v2/telemetry/usage', { ...space('B'), ...inDays(-10, -9) });
    const one = { input: 1, cacheRead: 1, cacheWrite: 1, output: 1 };
    expect(usage.totals.find((t) => t.counting === 'claude')!.tokens).toEqual({ value: { input: 2, cacheRead: 2, cacheWrite: 2, output: 2 }, missing: null });
    expect(usage.totals.find((t) => t.counting === 'codex')!.tokens).toEqual({ value: { ...one, input: 0 }, missing: null });
    expect(usage.chat!.costUsd, 'a cost that is no number').toEqual(silent);
  });
});

it('refuses a query it does not understand, in words', async () => {
  const wrong: Record<string, string>[] = [{ spaceId: 'all' }, { from: 'yesterday' }, inDays(3, 2), { from: '2020-01-01T00:00:00Z' }, { space: 'A' }];
  for (const query of wrong) {
    expect((await call('ada', '/v2/telemetry/overview', query)).error?.code, JSON.stringify(query)).toBe('invalid_input');
  }
});
