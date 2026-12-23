/**
 * 480: the sessions a restart ended, and the doors the server brings them back through.
 *
 * On trial: that only what the restart ended is brought back, once, for the person it worked for; that whoever comes
 * second finds it taken; and that a server that keeps restarting stops trying.
 */
import { randomUUID } from 'node:crypto';
import type { ComeBackView } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { registerComeBackHandlers } from '../../src/come-back/handlers.js';
import type { DbClaims } from '../../src/db/types.js';
import { DbGraphPort } from '../../src/facade/execution-handlers.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import type { RequestIdentity } from '../../src/http/types.js';
import { NODE, TelemetryWorld, type Person, type SessionFacts, type SpaceName } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: TelemetryWorld;
beforeAll(async () => { world = await TelemetryWorld.create('session_comebacks'); });
afterAll(async () => { await world?.destroy(); });

const MINUTE = 60;
/** Seconds from now, negative for the past: the doors go by the clock. */
const at = (seconds: number) => new Date(Date.now() + seconds * 1000);
const job = <T = unknown>(fn: string, args: unknown[], over: Partial<DbClaims> = {}) =>
  world.db.rpc<T>({ backgroundJob: 'execution.come-back', requestId: 'come-back', ...over }, fn, args);
const start = (when: Date, node = NODE) => world.worker((q) => q.rpc<number>('record_telemetry_start', [node, when.toISOString(), 'aaaaaaa', '2026-01-01T00:00:00Z', 0]));
const stop = (id: number, when: Date, forMemory = false) => world.worker((q) => q.rpc('record_telemetry_stop', [id, when.toISOString(), forMemory]));
const sample = (id: number, when: Date) => world.worker((q) => q.rpc('record_telemetry', [id, JSON.stringify({ at: when.toISOString() }), null, null, null]));

interface Entry { state: string; reason: string | null; was_working: boolean; ended_at: Date; tried_at: Date | null; settled_at: Date | null }
const entries = (session: string) => world.scratch.query<Entry>(
  'select * from public.session_comebacks where session_id = $1 order by ended_at', [session]);
const entry = async (session: string) => (await entries(session)).at(-1);
const row = async (session: string) => (await world.scratch.query<{ status: string; outcome: string; ended_reason: string | null; exited_at: Date | null; node_id: string }>(
  'select status, outcome, ended_reason, exited_at, node_id from public.work_sessions where entity_id = $1', [session]))[0]!;
interface Next { sessionId: string; endedAt: string; spaceId: string; identityId: string; viaLinkId: string | null; wasWorking: boolean }
const next = (node: string, limit = 50) => job<Next[]>('next_session_comebacks', [node, limit]);

/** The access an agent has: one token at a time, for the account of the person it works for. */
const token = (session: string, who: Person, over: { createdAt?: Date; revoked?: boolean } = {}) => world.raw(async (c) => {
  await c.query('update public.auth_sessions set revoked_at = now() where work_session_id = $1 and revoked_at is null', [session]);
  await c.query(
    `insert into public.auth_sessions(account_id, kind, acting_as_team_member_id, work_session_id, token_hash, expires_at, space_id, created_at, revoked_at)
     select a.id, 'agent', $2, $1, md5($5) || md5($5 || 'x'), now() + interval '7 days', e.space_id, $3, case when $4 then now() end
       from public.accounts a, public.entities e where a.identity_id = $6 and e.id = $1`,
    [session, world.teammates.A, over.createdAt ?? at(-3600), over.revoked ?? false, randomUUID(), world.identity(who)]);
});
/** What it was doing, as the server wrote it down at the time. */
const did = (session: string, space: SpaceName, to: string, when: Date) => world.raw((c) => c.query(
  `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
   values ($2, internal.next_event_seq($2), 'session.process_changed', jsonb_build_object('id', $1::text, 'to', $3::text), $4, array[$1::uuid])`,
  [session, world.spaces[space], to, when]));

/** A task, and who works on it since when. */
const task = (title: string) => world.raw(async (c) => {
  const id = await world.entity(c, 'A', 'task');
  await c.query(`insert into public.tasks(entity_id, title, work_status) values ($1, $2, 'working')`, [id, title]);
  return id;
});
const claim = (session: string, taskId: string, since: Date, end: { endedAt?: Date | string; endReason?: string } = {}) => world.raw((c) => c.query(
  `insert into public.edges(space_id, src_id, dst_id, type, props, created_by, created_at) values ($1, $2, $3, 'working_on', $4, $2, $5)`,
  [world.spaces.A, session, taskId, JSON.stringify({ status: 'working', startedAt: since.toISOString(), ...end }), since]));
/** What Mia does with a task, through the doors she has. */
const complete = async (taskId: string) => world.db.rpc(world.claims('mia', 'A'), 'complete_task',
  [taskId, (await world.scratch.query<{ version: number }>('select version from public.entities where id = $1', [taskId]))[0]!.version]);
const setWork = (taskId: string, status: string) => world.db.rpc(world.claims('mia', 'A'), 'set_work_state', [taskId, status]);

/** A loop of Olu's, due in so many seconds; a run of it, the session it has, and when it was over; and that it fires now (385). */
const loop = async (dueIn: number | null) => (await world.db.rpc<{ entity: { id: string } }>(world.claims('olu', 'A'), 'create_loop',
  [world.spaces.A, 'Report', null, 'every 10m', world.teammates.A, null, '', '{}', true, dueIn === null ? null : at(dueIn).toISOString(), null, null, randomUUID()])).entity.id;
const run = (loopId: string, session: string | null, firedAt: Date, over: Date | null) => world.raw((c) => c.query(
  `insert into public.loop_runs(loop_id, space_id, fired_at, trigger, action, launch, session_id, outcome, ended_at)
   values ($1, $2, $3, 'schedule', 'spawn', 'fired', $4, case when $5::timestamptz is not null then 'failed' end, $5)`,
  [loopId, world.spaces.A, firedAt, session, over]));
const fires = async (loopId: string) => expect(await world.db.rpc(
  { identityId: world.identity('ada'), nodeAdmin: true, requestId: 'loops', backgroundJob: 'loops.execute-due' },
  'loop_run_claim', [loopId, new Date().toISOString(), 'manual', []])).toMatchObject({ launch: 'fired' });

/** What everybody reads on a session that is on the list: first what happened, and then what the job promises. */
const STOPPED = 'Stopped because the server was restarted.';
const WAITS = `${STOPPED} It comes back by itself in a few minutes, or when there is room for it.`;
const DAY = 24 * 60 * MINUTE;
/** As an operator does it in a copy of the database, before tm8 starts there (OPERATOR-GUIDE). */
const switchedOff = async (run: () => Promise<void>) => {
  await world.scratch.query(`insert into internal.node_policy(key, value) values ('sessions_come_back', 'off') on conflict (key) do update set value = 'off'`);
  try { await run(); } finally { await world.scratch.query(`update internal.node_policy set value = 'on' where key = 'sessions_come_back'`); }
};
/** A person stopped it, or its work was marked as done. */
const OUTCOME = `update public.work_sessions set outcome = $2, outcome_at = now(), outcome_source = 'self' where entity_id = $1`;

/** A session of Mia's in Space A that was live when the server went down. */
async function cutOff(node: string, exitedAt: Date, facts: SessionFacts & { who?: Person | null } = {}): Promise<string> {
  const id = await world.session('A', { node, startedAt: at(-3000), exitedAt, endedKind: 'server_restart', ...facts });
  if (facts.who !== null) await token(id, facts.who ?? 'mia');
  return id;
}
/** The run before was asked to stop two minutes ago, and this one is up since `upFor` seconds. */
async function restarted(node: string, upFor = 100, sessions: (stoppedAt: Date) => Promise<void> = async () => {}): Promise<number> {
  const before = await start(at(-4000), node);
  const stoppedAt = at(-upFor - 20);
  await stop(before, stoppedAt);
  await sessions(stoppedAt);
  return start(at(-upFor), node);
}
/** This server process, and another one. */
const ME = randomUUID(), OTHER = randomUUID();
const comeBack = (session: string, endedAt: Date, who: Person, node: string, cap = 100, by = ME) =>
  job('come_back_session', [session, endedAt.toISOString(), by, cap, node], { identityId: world.identity(who) });
const settle = (session: string, endedAt: Date, why: string | null, passing = false, by = ME) =>
  job<string>('settle_session_comeback', [session, endedAt.toISOString(), why, passing, by]);

describe('what a restart ended is on the list', () => {
  it('with those the server ended or took along, and with the reason beside those that stay', async () => {
    const ids: Record<string, string> = {};
    await restarted('list', 100, async (stoppedAt) => {
      const after = (seconds: number) => new Date(stoppedAt.getTime() + seconds * 1000);
      ids.cut = await cutOff('list', after(1));
      ids.alongWithIt = await cutOff('list', after(-2), { endedKind: 'crashed' });
      ids.inDoubt = await cutOff('list', after(21), { endedKind: 'unknown' });
      ids.memory = await cutOff('list', after(21), { endedKind: 'out_of_memory' });
      ids.stopped = await cutOff('list', after(1), { outcome: 'stopped' });
      ids.done = await cutOff('list', after(1), { outcome: 'completed' });
      ids.finished = await cutOff('list', after(-60), { endedKind: 'exited_clean', status: 'exited' });
      ids.failed = await cutOff('list', after(-60), { endedKind: 'crashed' });
      ids.loginGone = await cutOff('list', after(1), { endedKind: 'credential_revoked' });
      ids.elsewhere = await cutOff('another-server', after(1));
    });
    expect(await entry(ids.cut!)).toMatchObject({ state: 'waiting', reason: null, settled_at: null });
    expect(await entry(ids.alongWithIt!)).toMatchObject({ state: 'waiting' });
    expect(await entry(ids.inDoubt!)).toMatchObject({ state: 'not_back', reason: 'tm8 cannot tell what ended it.' });
    expect(await entry(ids.memory!)).toMatchObject({ state: 'not_back', reason: 'It was ended because memory ran out.' });
    for (const other of ['stopped', 'done', 'finished', 'failed', 'loginGone', 'elsewhere']) expect(await entries(ids[other]!), other).toEqual([]);
    // Everybody who opens the session reads the same. What the restart did not end keeps the words it has.
    expect((await row(ids.cut!)).ended_reason).toBe(STOPPED);
    expect((await row(ids.alongWithIt!)).ended_reason).toBe(STOPPED);
    expect((await row(ids.memory!)).ended_reason).toBeNull();
    // That it comes back is said by the job that brings it back. A tm8 without one, after a step back to an older version, promises nothing.
    await next('list');
    expect((await row(ids.cut!)).ended_reason).toBe(WAITS);
    expect((await row(ids.memory!)).ended_reason).toBeNull();
  });

  it('brings nobody back after memory ran out, and none of those that still waited', async () => {
    const node = 'memory';
    const first = await start(at(-4000), node);
    const waited = await cutOff(node, at(-899));
    await stop(first, at(-900));
    const second = await start(at(-880), node);
    expect(await entry(waited)).toMatchObject({ state: 'waiting' });
    // The system asks tm8 to stop because it had just ended one of its processes for memory. The sessions read "restarted".
    await stop(second, at(-120), true);
    const cut = await cutOff(node, at(-119));
    await start(at(-100), node);
    expect(await next(node)).toEqual([]);
    for (const session of [waited, cut]) {
      expect(await entry(session)).toMatchObject({ state: 'not_back', reason: 'Memory had run out on this server.' });
      expect((await row(session)).ended_reason).toBe(`Stopped because the server was restarted, and did not come back by itself. Memory had run out on this server.`);
    }
  });

  it('brings back what ended less than two hours before this start, and says so of nothing older', async () => {
    const tooOld = { state: 'not_back', reason: 'It had ended more than two hours before tm8 started again.' };
    // tm8 was switched off for three days.
    let off = '';
    const before = await start(at(-3 * DAY - 4000), 'weekend');
    await stop(before, at(-3 * DAY));
    off = await cutOff('weekend', at(-3 * DAY + 1), { startedAt: at(-3 * DAY - 3000) });
    await start(at(-100), 'weekend');
    expect(await entry(off)).toMatchObject(tooOld);

    // The machine died three days ago. The start found the session half alive just now, and that is the end it wrote.
    const died = await start(at(-3 * DAY - 4000), 'died');
    await sample(died, at(-3 * DAY));
    const ghost = await cutOff('died', at(-99), { startedAt: at(-3 * DAY - 3000) });
    await start(at(-100), 'died');
    expect(await entry(ghost)).toMatchObject(tooOld);

    // Nobody worked the list off: tm8 went back to a version without the job, and the database did not.
    const old = await start(at(-3 * DAY - 4000), 'rolled-back');
    await stop(old, at(-3 * DAY - 30));
    const left = await cutOff('rolled-back', at(-3 * DAY - 29), { startedAt: at(-3 * DAY - 3000) });
    const alone = await start(at(-3 * DAY), 'rolled-back');
    expect((await row(left)).ended_reason, 'for three days it promises nothing').toBe(STOPPED);
    await stop(alone, at(-120));
    await start(at(-100), 'rolled-back');
    expect(await entry(left)).toMatchObject(tooOld);
    for (const node of ['weekend', 'died', 'rolled-back']) expect(await next(node), node).toEqual([]);
  });

  it('keeps who still waits when tm8 starts again minutes later, and lets the new one say so', async () => {
    const node = 'twice';
    const first = await start(at(-4000), node);
    await stop(first, at(-900));
    const session = await cutOff(node, at(-899));
    const second = await start(at(-880), node);
    await next(node);
    expect((await row(session)).ended_reason).toBe(WAITS);
    await stop(second, at(-120));
    await start(at(-100), node);
    expect(await entries(session)).toHaveLength(1);
    expect((await row(session)).ended_reason).toBe(STOPPED);
    expect((await next(node)).map((n) => n.sessionId)).toEqual([session]);
    expect((await row(session)).ended_reason).toBe(WAITS);
  });

  it('says which were at work, and does not take the signal to stop for work', async () => {
    const ids: Record<string, string> = {};
    await restarted('work', 100, async (stoppedAt) => {
      const after = (seconds: number) => new Date(stoppedAt.getTime() + seconds * 1000);
      for (const name of ['atWork', 'atRest', 'woken', 'unknown']) ids[name] = await cutOff('work', after(2));
      await did(ids.atWork!, 'A', 'idle', after(-900));
      await did(ids.atWork!, 'A', 'running', after(-300));
      await did(ids.atRest!, 'A', 'running', after(-900));
      await did(ids.atRest!, 'A', 'idle', after(-300));
      await did(ids.woken!, 'A', 'idle', after(-300));
      await did(ids.woken!, 'A', 'running', after(1));
      for (const id of Object.values(ids)) if (id !== ids.unknown) await did(id, 'A', 'failed', after(2));
    });
    const working = async (name: string) => (await entry(ids[name]!))!.was_working;
    expect({ atWork: await working('atWork'), atRest: await working('atRest'), woken: await working('woken'), unknown: await working('unknown') })
      .toEqual({ atWork: true, atRest: false, woken: false, unknown: false });
  });

  it('and reads for that what the event log has of these sessions, not what happened to everybody since', async () => {
    // Long enough for Postgres to think that going back through all of it is the shorter way.
    const [node, stoppedAt, others] = ['long-log', at(-120), 60_000];
    await stop(await start(at(-4000), node), stoppedAt);
    const [waited, never] = [await cutOff(node, stoppedAt), await cutOff(node, stoppedAt)];
    // It waited for somebody for two days, while others were at work.
    await did(waited, 'A', 'idle', at(-2 * DAY));
    await world.raw((c) => c.query(
      `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
       select $1, 3e9::bigint + n, 'session.process_changed', '{"to":"running"}', now() - make_interval(secs => 200 + n), array[md5('other ' || n % 40)::uuid] from generate_series(1, ${others}) n`,
      [world.spaces.A]));
    await world.scratch.query('analyze public.workspace_events');
    const rowsRead = await world.worker(async (q) => {
      const soFar = async () => Number((await q.query<{ n: string }>(
        `select coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) as n from pg_stat_xact_user_tables where relname = 'workspace_events'`))[0]?.n ?? 0);
      const before = await soFar();
      await q.rpc('record_telemetry_start', [node, at(-100).toISOString(), 'aaaaaaa', '2026-01-01T00:00:00Z', 0]);
      return await soFar() - before;
    });
    expect([(await entry(waited))!.was_working, (await entry(never))!.was_working]).toEqual([false, false]);
    expect(rowsRead).toBeLessThan(100);
  });

  it('lists one ending once, however many starts see it', async () => {
    const node = 'once';
    const session = await cutOff(node, at(-119));
    const first = await restarted(node, 120);
    // It went down again two seconds later, and the start after it looks a little further back than that.
    await stop(first, at(-118));
    await start(at(-110), node);
    expect(await entries(session)).toHaveLength(1);
  });

  it('starts nothing after a restart while it is switched off, and says that it is', async () => {
    const node = 'off';
    let session = '';
    await world.as('ada', 'A', (q) => q.rpc('set_sessions_come_back', [false]));
    try {
      await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
      expect(await entry(session)).toMatchObject({ state: 'not_back', reason: 'Coming back by itself is switched off on this server.' });
      expect((await row(session)).ended_reason).toMatch(/restarted, and did not come back by itself\. Coming back by itself is switched off/);
    } finally {
      await world.as('ada', 'A', (q) => q.rpc('set_sessions_come_back', [true]));
    }
    expect(await next(node), 'switched on again, it is for the next restart').toEqual([]);
  });
});

describe('who is next', () => {
  it('waits a minute, then takes a few: first those that were at work, each for the person it worked for', async () => {
    const node = 'next';
    const ids: string[] = [];
    await restarted(node, 100, async (stoppedAt) => {
      for (let n = 0; n < 3; n += 1) ids.push(await cutOff(node, new Date(stoppedAt.getTime() + n * 10)));
      await did(ids[2]!, 'A', 'running', new Date(stoppedAt.getTime() - 30_000));
      // Olu resumed the last one later on: from then it worked for Olu.
      await token(ids[2]!, 'olu', { createdAt: at(-600) });
    });
    expect((await next(node, 2)).map((n) => [n.sessionId, n.identityId, n.wasWorking])).toEqual([
      [ids[2], world.identity('olu'), true], [ids[0], world.identity('mia'), false]]);
    expect((await next(node, 1))[0]).toMatchObject({ spaceId: world.spaces.A, viaLinkId: null });

    const fresh = 'fresh';
    await restarted(fresh, 40, async (stoppedAt) => { await cutOff(fresh, stoppedAt); });
    expect(await next(fresh), 'up for 40 seconds').toEqual([]);
  });

  it('leaves out what somebody dealt with meanwhile, and whoever lost their place, and says so', async () => {
    const node = 'meanwhile';
    const ids: Record<string, string> = {};
    await restarted(node, 100, async (stoppedAt) => {
      for (const name of ['stopped', 'done', 'resumed', 'crashedAgain', 'noPerson', 'left', 'disabled', 'tokenTaken', 'waits']) {
        ids[name] = await cutOff(node, stoppedAt, { who: name === 'noPerson' ? null : name === 'left' ? 'sam' : 'mia' });
      }
      await token(ids.disabled!, 'bo', { createdAt: at(-600) });
      await token(ids.tokenTaken!, 'mia', { createdAt: at(-600), revoked: true });
    });
    await world.raw(async (c) => {
      await c.query(OUTCOME, [ids.stopped, 'stopped']);
      await c.query(OUTCOME, [ids.done, 'completed']);
      await c.query(`update public.work_sessions set status = 'running', exited_at = null where entity_id = $1`, [ids.resumed]);
      await c.query(`update public.work_sessions set exited_at = now(), ended_reason = 'It ended by itself.' where entity_id = $1`, [ids.crashedAgain]);
    });
    expect((await next(node)).map((n) => n.sessionId)).toEqual([ids.waits]);
    const why = async (name: string) => (await entry(ids[name]!))!.reason;
    expect(await why('stopped')).toBe('Somebody stopped it first.');
    expect(await why('done')).toBe('Its work was marked as done first.');
    expect(await why('resumed')).toBe('Somebody resumed it first.');
    expect(await why('crashedAgain')).toBe('Somebody resumed it first.');
    for (const gone of ['noPerson', 'left', 'disabled', 'tokenTaken']) {
      expect(await why(gone), gone).toBe('The person it worked for has no access to this Space any more, or took it away from this session.');
    }
    // It says no longer that it comes back, and what a later ending says about itself is left alone.
    expect((await row(ids.stopped!)).ended_reason).toBe('Stopped because the server was restarted.');
    expect((await row(ids.left!)).ended_reason).toBe(
      'Stopped because the server was restarted, and did not come back by itself. The person it worked for has no access to this Space any more, or took it away from this session.');
    expect((await row(ids.crashedAgain!)).ended_reason).toBe('It ended by itself.');
  });

  it('gives up after an hour, with what it waited for', async () => {
    const node = 'hour';
    let session = '';
    await restarted(node, 61 * MINUTE, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    // The start wrote the list just now, and says that it is up for an hour.
    await world.raw((c) => c.query('update public.session_comebacks set listed_at = $2 where session_id = $1', [session, at(-61 * MINUTE)]));
    await job('hold_session_comebacks', [node, 'This server is busy: the load is 12 on 8 cores.']);
    expect(await entry(session)).toMatchObject({ state: 'waiting', reason: 'This server is busy: the load is 12 on 8 cores.' });
    expect(await next(node)).toEqual([]);
    expect(await entry(session)).toMatchObject({ state: 'not_back', reason: 'An hour went by. This server is busy: the load is 12 on 8 cores.' });
  });

  it('stops trying when each restart ends it again', async () => {
    const node = 'loop';
    const session = await cutOff(node, at(-101));
    // Three times within the hour it was tried, and three times a restart took it down.
    const ran = await start(at(-3000), node);
    for (const minutes of [50, 30, 10]) {
      await world.raw((c) => c.query(
        `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, reason, tried_at, settled_at)
         values ($1, $2, $3, true, 'back', null, $4, $4)`, [session, at(-minutes * MINUTE - 60), ran, at(-minutes * MINUTE)]));
    }
    await stop(ran, at(-102));
    await start(at(-90), node);
    expect(await next(node)).toEqual([]);
    expect(await entry(session)).toMatchObject({
      state: 'not_back', reason: 'It came back 3 times within an hour, and ended again each time.' });
  });

  it('stops trying after six times within a day, however far apart', async () => {
    const node = 'every-while';
    const session = await cutOff(node, at(-119));
    const ran = await start(at(-DAY), node);
    const tried = (hours: number) => world.raw((c) => c.query(
      `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, tried_at, settled_at) values ($1, $2, $3, true, 'back', $4, $4)`,
      [session, at(-hours * 60 * MINUTE - 60), ran, at(-hours * 60 * MINUTE)]));
    for (const hours of [3, 6, 9, 12, 15, 25]) await tried(hours);
    await stop(ran, at(-120));
    await start(at(-100), node);
    expect((await next(node)).map((n) => n.sessionId), 'five times today, and once yesterday').toEqual([session]);
    await tried(18);
    expect(await next(node)).toEqual([]);
    expect(await entry(session)).toMatchObject({
      state: 'not_back', reason: 'It came back 6 times within a day, and ended again each time.' });
  });

  it('leaves out who has no task any more, and who never had one comes back', async () => {
    const node = 'tasks';
    const ids: Record<string, string> = {}, tasks: Record<string, string> = {};
    await restarted(node, 100, async (stoppedAt) => {
      const names = ['done', 'cancelled', 'taken', 'finished', 'dropped', 'shared', 'oneLeft', 'noTask'];
      for (const name of names) ids[name] = await cutOff(node, stoppedAt);
      for (const name of names.slice(0, -1)) {
        tasks[name] = await task(name);
        await claim(ids[name]!, tasks[name]!, at(-2000));
      }
      tasks.alsoDone = await task('alsoDone');
      await claim(ids.oneLeft!, tasks.alsoDone, at(-2000));
    });
    await complete(tasks.done!);
    await complete(tasks.alsoDone!);
    await setWork(tasks.cancelled!, 'cancelled');
    // Somebody put another agent on it since: it is at work, it has finished and was closed, or it failed.
    const other = (facts: SessionFacts) => world.session('A', { node: 'elsewhere', startedAt: at(-60), ...facts });
    await claim(await other({}), tasks.taken!, at(-60));
    await claim(await other({ exitedAt: at(-5), endedKind: 'exited_clean', status: 'exited', outcome: 'completed' }), tasks.finished!, at(-60),
      { endedAt: at(-5), endReason: 'session_completed' });
    await claim(await other({ exitedAt: at(-5), endedKind: 'crashed' }), tasks.dropped!, at(-60));
    // On this one two worked together all along, and the second is back already.
    await claim(await other({ startedAt: at(-3000) }), tasks.shared!, at(-1900));

    expect((await next(node)).map((n) => n.sessionId).sort()).toEqual([ids.dropped!, ids.shared!, ids.oneLeft!, ids.noTask!].sort());
    const why = async (name: string) => (await entry(ids[name]!))!.reason;
    expect(await why('done')).toBe('Its task is done.');
    expect(await why('cancelled')).toBe('Its task was cancelled.');
    expect(await why('taken')).toBe('Another agent has taken over its task.');
    expect(await why('finished')).toBe('Another agent has taken over its task.');
    expect((await row(ids.taken!)).ended_reason).toBe(
      'Stopped because the server was restarted, and did not come back by itself. Another agent has taken over its task.');
  });

  it('brings back who had done its task before, and was at work on what its person asked next', async () => {
    const node = 'next-request';
    const ids: Record<string, string> = {};
    await restarted(node, 100, async (stoppedAt) => {
      for (const name of ['doneBefore', 'unreadable']) ids[name] = await cutOff(node, stoppedAt);
      await claim(ids.doneBefore!, await task('Send the invoice'), at(-2000), { endedAt: at(-900), endReason: 'task_done' });
      // What an edge says can be any text (129), and it must not stop all the others from coming back.
      await claim(ids.unreadable!, await task('Send the reminder'), at(-2000), { endedAt: 'last night' });
    });
    expect((await next(node)).map((n) => n.sessionId)).toEqual([ids.doneBefore]);
    expect(await entry(ids.unreadable!)).toMatchObject({ state: 'not_back', reason: 'It does not hold its task any more.' });
  });

  it('brings the session of a loop back to its run, and never beside the next one', async () => {
    const node = 'runs';
    const ids: Record<string, string> = {}, loops: Record<string, string> = {};
    await restarted(node, 100, async (stoppedAt) => {
      const after = (seconds: number) => new Date(stoppedAt.getTime() + seconds * 1000);
      const begins = async (name: string, dueIn: number | null, over: Date | null, knows = true) => {
        ids[name] = await cutOff(node, after(1));
        loops[name] = await loop(dueIn);
        await world.raw((c) => world.edge(c, 'A', 'triggered_by', ids[name]!, loops[name]!, { provenance: true }));
        await run(loops[name]!, knows ? ids[name]! : null, after(-1200), over);
      };
      await begins('goesOn', 600, null);
      await begins('hasNoNextRun', null, null);
      await begins('firedAgain', 600, null);
      await begins('dueSoon', 30, null);
      // On its way down tm8 saw a session that had failed, and closed the run.
      await begins('writtenOff', 600, after(2));
      // tm8 went down before the loop had heard which session its run has.
      await begins('neverHeard', 600, null, false);
      // The run was over, and a person went on with the session.
      await begins('aPersons', 600, after(-600));
    });
    await fires(loops.firedAgain!);
    await fires(loops.aPersons!);

    expect((await next(node)).map((n) => n.sessionId).sort()).toEqual([ids.goesOn!, ids.hasNoNextRun!, ids.aPersons!].sort());
    for (const name of ['firedAgain', 'dueSoon', 'writtenOff', 'neverHeard']) {
      expect(await entry(ids[name]!), name).toMatchObject({ state: 'not_back', reason: 'Its loop goes on without it.' });
    }
    // It is asked once more in the moment it comes back.
    await fires(loops.goesOn!);
    await expect(comeBack(ids.goesOn!, (await entry(ids.goesOn!))!.ended_at, 'mia', node)).rejects.toMatchObject({ details: { reason: 'not_waiting' } });
  });

  it('takes nobody out of a copy of the database that was switched off, whoever waited when it was taken', async () => {
    const node = 'copy';
    let session = '';
    await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    await switchedOff(async () => {
      expect(await next(node)).toEqual([]);
      expect(await entry(session)).toMatchObject({ state: 'not_back', reason: 'Coming back by itself is switched off on this server.' });
    });
  });

  it('starts nothing while another server runs under the same name', async () => {
    const node = 'twin';
    let session = '';
    const mine = await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    const [{ id: other }] = await world.scratch.query<{ id: number }>(
      'select id from public.telemetry_starts where node_id = $1 and id <> $2', [node, mine]) as [{ id: number }];
    await sample(mine, at(-15));
    await sample(other, at(-10));
    expect(await next(node)).toEqual([]);
    expect(await entry(session)).toMatchObject({ state: 'waiting', reason: 'Another tm8 server runs under the same name (twin).' });
  });
});

describe('coming back', () => {
  it('gives a session to whoever asks first, and to nobody after', async () => {
    const node = 'race';
    let session = '';
    await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    const { ended_at: endedAt } = (await entry(session))!;
    const both = await Promise.allSettled([comeBack(session, endedAt, 'mia', node), comeBack(session, endedAt, 'mia', node, 100, OTHER)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'invariant_violation', details: { reason: 'not_waiting' } } });
    expect(await row(session)).toMatchObject({ status: 'spawning', outcome: 'open', ended_reason: null });
    expect(await entry(session)).toMatchObject({ state: 'coming' });

    const [first, second] = both[0]!.status === 'fulfilled' ? [ME, OTHER] : [OTHER, ME];
    expect(await settle(session, endedAt, 'It failed.', false, second), 'whoever lost has no say in it').toBe('coming');
    expect(await settle(session, endedAt, null, false, first)).toBe('back');
    expect(await entry(session)).toMatchObject({ state: 'back', reason: null });
    // The agent came back, not its person.
    const [told] = await world.scratch.query<{ actor_id: string }>(
      `select actor_id from public.activity where entity_id = $1 and verb = 'restored'`, [session]);
    expect(told).toEqual({ actor_id: world.teammates.A });
    await expect(comeBack(session, endedAt, 'mia', node)).rejects.toMatchObject({ code: 'invariant_violation' });
  });

  it('is asked for by the server as the person it worked for, also when their session is pinned to one Space', async () => {
    const node = 'port';
    let session = '';
    await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    const endedAt = (await next(node))[0]!.endedAt;
    await new DbGraphPort(world.db, 100).resumeWorkSession(
      { identityId: world.identity('mia'), nodeAdmin: false, sessionSpaceId: world.spaces.A, requestId: 'come-back' },
      { sessionId: session, clientMutationId: null, nodeId: node, comeBack: { endedAt, by: ME } });
    expect(await row(session)).toMatchObject({ status: 'spawning', node_id: node });
    expect(await entry(session)).toMatchObject({ state: 'coming' });
  });

  it('knows the login of the latest run: a person may have resumed it on another one than it started on', async () => {
    const port = new DbGraphPort(world.db, 100);
    const mia = world.claims('mia', 'A');
    const session = await world.session('A', { node: 'login', status: 'spawning' });
    await world.raw((c) => c.query('insert into public.session_manifests(work_session_id, manifest) values ($1, $2)', [session,
      JSON.stringify({ launch: { effectiveCredentialSources: { anthropic: 'node', github: 'node' }, harness: { surface: 'minimal' } } })]));
    expect(await port.loadSessionLaunchPosture(mia, session)).toMatchObject({
      effectiveCredentialSources: { anthropic: 'node', github: 'node' }, harnessSurface: 'minimal' });
    await port.recordCredentialBinding(mia, session, { tool: 'claude-code', effectiveCredentialSources: { anthropic: 'member', github: 'node' } });
    expect(await port.loadSessionLaunchPosture(mia, session)).toMatchObject({ effectiveCredentialSources: { anthropic: 'member', github: 'node' } });
  });

  it('never reopens what a person stopped or finished a moment before', async () => {
    const node = 'stopped-first';
    const ids: string[] = [];
    await restarted(node, 100, async (stoppedAt) => { for (let n = 0; n < 2; n += 1) ids.push(await cutOff(node, stoppedAt)); });
    for (const [n, outcome] of [[0, 'stopped'], [1, 'completed']] as const) {
      await world.raw((c) => c.query(OUTCOME, [ids[n], outcome]));
      await expect(comeBack(ids[n]!, (await entry(ids[n]!))!.ended_at, 'mia', node)).rejects.toMatchObject({ code: 'invariant_violation' });
      expect(await row(ids[n]!)).toMatchObject({ status: 'failed', outcome });
    }
  });

  it('asks once more in the moment it comes back: the task, and the switch', async () => {
    const node = 'moment';
    const ids: string[] = [];
    await restarted(node, 100, async (stoppedAt) => { for (let n = 0; n < 2; n += 1) ids.push(await cutOff(node, stoppedAt)); });
    const mine = await task('Send the invoice');
    await claim(ids[0]!, mine, at(-2000));
    const offered = await next(node);
    expect(offered).toHaveLength(2);
    const endedAt = async (id: string) => (await entry(id))!.ended_at;
    const refused = { code: 'invariant_violation', details: { reason: 'not_waiting' } };
    await complete(mine);
    await expect(comeBack(ids[0]!, await endedAt(ids[0]!), 'mia', node)).rejects.toMatchObject(refused);
    await switchedOff(async () => {
      await expect(comeBack(ids[1]!, await endedAt(ids[1]!), 'mia', node)).rejects.toMatchObject(refused);
    });
    expect(await row(ids[1]!)).toMatchObject({ status: 'failed' });
    await comeBack(ids[1]!, await endedAt(ids[1]!), 'mia', node);
    expect(await row(ids[1]!)).toMatchObject({ status: 'spawning' });
  });

  it('waits on when there is no place, and when something passing went wrong', async () => {
    const node = 'full';
    let session = '';
    await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    await world.session('A', { node, startedAt: at(-60) });
    const { ended_at: endedAt } = (await entry(session))!;
    await expect(comeBack(session, endedAt, 'mia', node, 1)).rejects.toMatchObject({ code: 'limit_exceeded' });
    expect(await settle(session, endedAt, 'All places for sessions are taken.', true)).toBe('waiting');
    expect(await entry(session)).toMatchObject({ state: 'waiting', reason: 'All places for sessions are taken.', tried_at: null });
    // Once it has begun, the same thing is the end of this try.
    await comeBack(session, endedAt, 'mia', node);
    expect(await settle(session, endedAt, 'The database did not answer.', true)).toBe('not_back');
  });

  it('asks the session how it went when nobody could write it down', async () => {
    const node = 'unsaid';
    const ids: string[] = [];
    await restarted(node, 1200, async (stoppedAt) => { for (let n = 0; n < 3; n += 1) ids.push(await cutOff(node, stoppedAt)); });
    for (const id of ids) await comeBack(id, (await entry(id))!.ended_at, 'mia', node);
    await world.raw(async (c) => {
      await c.query(`update public.session_comebacks set tried_at = now() - interval '11 minutes' where session_id = any($1)`, [ids.slice(0, 2)]);
      await c.query(`update public.work_sessions set status = 'idle' where entity_id = $1`, [ids[0]]);
      await c.query(`update public.work_sessions set status = 'failed', ended_reason = 'Failed to resume: no such login', exited_at = now() where entity_id = $1`, [ids[1]]);
    });
    expect(await next(node)).toEqual([]);
    expect(await Promise.all(ids.map(async (id) => { const e = (await entry(id))!; return [e.state, e.reason]; }))).toEqual([
      ['back', null], ['not_back', 'Failed to resume: no such login'], ['coming', null]]);
  });

  it('when tm8 goes down in the middle, closes that try and starts from the new ending', async () => {
    const node = 'cut-twice';
    let session = '';
    const run = await restarted(node, 200, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    await comeBack(session, (await entry(session))!.ended_at, 'mia', node);
    // It dies without a word. The next start finds the session half started, and ends it.
    await sample(run, at(-90));
    await world.raw((c) => c.query(
      `update public.work_sessions set status = 'failed', ended_kind = 'server_restart', exited_at = $2 where entity_id = $1`, [session, at(-79)]));
    await start(at(-80), node);
    expect((await entries(session)).map((e) => [e.state, e.reason])).toEqual([
      ['not_back', 'tm8 restarted while it was coming back.'], ['waiting', null]]);
    expect((await next(node)).map((n) => n.sessionId)).toEqual([session]);
  });
});

describe('who may', () => {
  const doors: [string, unknown[]][] = [
    ['next_session_comebacks', [NODE, 1]], ['hold_session_comebacks', [NODE, 'x']],
    ['come_back_session', [randomUUID(), new Date().toISOString(), ME, 8, NODE]],
    ['settle_session_comeback', [randomUUID(), new Date().toISOString(), null, false, ME]],
  ];
  it.each(doors)('%s: the server’s own job, and nobody else', async (door, args) => {
    const call = (claims: DbClaims) => world.db.rpc(claims, door, args);
    const refused = { code: 'forbidden' };
    await expect(call(world.claims('ada'))).rejects.toMatchObject(refused);
    await expect(call(world.claims('mia', 'A', { authKind: 'agent' }))).rejects.toMatchObject(refused);
    await expect(call(world.claims('ada', 'A', { backgroundJob: 'execution.come-back' }))).rejects.toMatchObject(refused);
    await expect(call({ backgroundJob: 'telemetry' })).rejects.toMatchObject(refused);
  });

  it('that a session comes back is known to whoever may read it, until somebody stops it', async () => {
    let session = '';
    await restarted('known', 100, async (stoppedAt) => { session = await cutOff('known', stoppedAt); });
    const known = (who: Person, space: SpaceName) => world.db.rpc<boolean>(world.claims(who, space), 'session_comes_back', [session]);
    expect([await known('olu', 'A'), await known('bo', 'B')]).toEqual([true, false]);
    await world.raw((c) => c.query(OUTCOME, [session, 'stopped']));
    expect(await known('olu', 'A')).toBe(false);
  });

  it('nobody reads or writes the table itself', async () => {
    for (const sql of ['select 1 from public.session_comebacks', 'delete from public.session_comebacks']) {
      await expect(world.as('ada', undefined, (q) => q.query(sql)), sql).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it('the switch and the list are for a server admin, and for no agent of theirs', async () => {
    const refused = { code: 'forbidden' };
    for (const [fn, args] of [['set_sessions_come_back', [false]], ['read_session_comebacks', [NODE]]] as const) {
      for (const claims of [world.claims('olu', 'A'), world.claims('mia', 'A'), world.claims('ada', 'A', { authKind: 'agent' })]) {
        await expect(world.db.rpc(claims, fn, args), `${fn} ${claims.identityId}`).rejects.toMatchObject(refused);
      }
    }
  });
});

describe('the switch and the record, over HTTP', () => {
  const node = 'wire';
  let server: FacadeServer;
  let url = '';
  beforeAll(async () => {
    const config = { host: '127.0.0.1', port: 0, databaseUrl: undefined, uiDir: undefined, maxBodyBytes: 1024 };
    const registry = new HandlerRegistry();
    registerComeBackHandlers(registry, { db: world.db, config, owner: async () => ({ identityId: 'nobody', isNodeAdmin: false }) as never }, { nodeId: node });
    server = createFacadeServer({ config, registry, identityResolver: (headers) => {
      const [who, authKind] = String(headers.authorization).split('/') as [Person, RequestIdentity['authKind']];
      return { kind: 'bearer', identityId: world.identity(who), sessionId: randomUUID(), authKind, nodeAdmin: who === 'ada', sessionSpaceId: world.spaces.A };
    } });
    url = `${(await server.listen()).url}/v2/node/come-back`;
  });
  afterAll(async () => { await server?.close(); });
  const call = async <T>(as: string, on?: boolean) => {
    const answer = await fetch(url, { headers: { authorization: as, 'content-type': 'application/json' },
      ...(on === undefined ? {} : { method: 'PUT', body: JSON.stringify({ on, clientMutationId: randomUUID() }) }) });
    return { status: answer.status, data: (await answer.json() as { data?: T }).data };
  };

  it('a server admin reads what became of each, by the title where they may know it, and switches it off for those that wait too', async () => {
    let known = '', elsewhere = '';
    await restarted(node, 100, async (stoppedAt) => {
      known = await cutOff(node, stoppedAt, { title: 'Fix the invoices' });
      elsewhere = await world.session('B', { node, startedAt: at(-3000), exitedAt: new Date(stoppedAt.getTime() + 21_000), endedKind: 'out_of_memory' });
    });
    const { ended_at: endedAt } = (await entry(known))!;
    expect((await call<ComeBackView>('ada/browser')).data).toEqual({ on: true, entries: [
      expect.objectContaining({ sessionId: elsewhere, title: null, state: 'not_back', reason: 'It was ended because memory ran out.' }),
      { sessionId: known, title: 'Fix the invoices', endedAt: endedAt.toISOString(), state: 'waiting', reason: null, settledAt: null, endedAgainAt: null }] });
    try {
      expect(await call('ada/browser', false)).toEqual({ status: 200, data: { on: false } });
      expect((await call<ComeBackView>('ada/browser')).data).toMatchObject({
        on: false, entries: [{}, { state: 'not_back', reason: 'Coming back by itself is switched off on this server.', settledAt: expect.any(String) }] });
      await expect(comeBack(known, endedAt, 'mia', node)).rejects.toMatchObject({ code: 'invariant_violation' });
    } finally {
      expect((await call('ada/browser', true)).data).toEqual({ on: true });
    }
  });

  it('says when one that was back has ended again', async () => {
    const session = await world.session('A', { node, startedAt: at(-3000), exitedAt: at(-20), endedKind: 'crashed' });
    await world.raw((c) => c.query(
      `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, tried_at, settled_at)
       select $1, $2, max(id), true, 'back', $3, $3 from public.telemetry_starts where node_id = $4`, [session, at(-60), at(-50), node]));
    expect((await call<ComeBackView>('ada/browser')).data!.entries.find((e) => e.sessionId === session)).toMatchObject({
      state: 'back', reason: null, endedAgainAt: expect.any(String) });
  });

  it('nobody else, and no agent of theirs', async () => {
    for (const as of ['olu/browser', 'mia/cli', 'ada/agent']) {
      expect((await call(as)).status, as).toBe(403);
      expect((await call(as, false)).status, as).toBe(403);
    }
  });
});

describe('an ending that no restart caused, put on the list by the run the session works for', () => {
  const list = (session: string, endedAt: Date, node: string) => world.raw((c) => c.query(
    `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, listed_by)
     select $1, $2, max(id), true, 'waiting', 'run' from public.telemetry_starts where node_id = $3`, [session, endedAt, node]));
  const listed = (session: string, seconds: number) => world.raw((c) => c.query(
    'update public.session_comebacks set listed_at = $2 where session_id = $1', [session, at(seconds)]));
  const crashed = async (node: string, words: string) => {
    const id = await cutOff(node, at(-30), { endedKind: 'crashed' });
    await world.raw((c) => c.query('update public.work_sessions set ended_reason = $2 where entity_id = $1', [id, words]));
    await list(id, (await row(id)).exited_at!, node);
    return id;
  };

  it('has its own hour, on a server that has been up for longer', async () => {
    const node = 'run-hour';
    await start(at(-5 * 60 * MINUTE), node);
    const session = await crashed(node, 'It hit an error.');
    expect((await next(node)).map((n) => [n.sessionId, n.wasWorking])).toEqual([[session, true]]);
    await listed(session, -59 * MINUTE);
    expect(await next(node)).toHaveLength(1);
    await listed(session, -61 * MINUTE);
    expect(await next(node)).toEqual([]);
    expect(await entry(session)).toMatchObject({ state: 'not_back', reason: 'An hour went by. Its turn did not come.' });
    expect((await row(session)).ended_reason, 'what is said about the ending stays true').toBe('It hit an error.');
  });

  it('comes back through the same door, three times within an hour at most, and nothing says that tm8 restarted', async () => {
    const node = 'run-back';
    await start(at(-5 * 60 * MINUTE), node);
    const session = await crashed(node, 'It hit an error.');
    await comeBack(session, (await entry(session))!.ended_at, 'mia', node);
    expect(await entry(session)).toMatchObject({ state: 'coming' });
    // It ended again, and again: three tries within the hour, and a fourth that is not made.
    await world.raw(async (c) => {
      for (const minutes of [40, 20]) {
        await c.query(
          `insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, tried_at, settled_at, listed_by)
           select session_id, $2, start_id, true, 'back', $3, $3, 'run' from public.session_comebacks where session_id = $1 limit 1`,
          [session, at(-minutes * MINUTE - 60), at(-minutes * MINUTE)]);
      }
      await c.query(`update public.work_sessions set status = 'failed', exited_at = $2, ended_reason = 'It hit an error again.' where entity_id = $1`, [session, at(0)]);
    });
    await list(session, (await row(session)).exited_at!, node);
    expect(await next(node)).toEqual([]);
    expect((await entry(session))!.reason).toBe('It came back 3 times within an hour, and ended again each time.');
    expect((await row(session)).ended_reason).toBe('It hit an error again.');
  });

  it('is not on the list of what the restarts ended', async () => {
    const node = 'run-list';
    let session = '';
    await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
    await crashed(node, 'It hit an error.');
    const { entries: shown } = await world.as('ada', 'A', (q) => q.rpc<{ entries: { sessionId: string }[] }>('read_session_comebacks', [node]));
    expect(shown.map((e) => e.sessionId)).toEqual([session]);
  });
});

it('tells the loops who waits to come back, and whose return has begun', async () => {
  const node = 'loops';
  let session = '';
  await restarted(node, 100, async (stoppedAt) => { session = await cutOff(node, stoppedAt); });
  const comingBack = (over: Partial<DbClaims>) => world.db.rpc({ identityId: world.identity('ada'), ...over }, 'sessions_coming_back', [node]);
  const loops = { backgroundJob: 'loops.execute-due' } as const;
  expect(await comingBack(loops)).toEqual({ waiting: [session], begun: [] });
  const { ended_at: endedAt } = (await entry(session))!;
  await comeBack(session, endedAt, 'mia', node);
  expect(await comingBack(loops)).toEqual({ waiting: [], begun: [session] });
  await settle(session, endedAt, 'Its worktree is gone.');
  expect(await comingBack(loops)).toEqual({ waiting: [], begun: [] });
  await expect(comingBack({})).rejects.toMatchObject({ code: 'forbidden' });
});
