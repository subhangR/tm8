/**
 * 490: agents that a host holds, as far as the database hears of them.
 *
 * On trial: that a restart of tm8 lists nobody whose agent goes on, and nobody who ended by themselves; that the end of a
 * host lists its agents, once; that tm8 acts for an agent as its person, and never as itself; that only the token of an
 * agent that lives lasts longer; and that on a server without a host everything is as it was.
 */
import { randomUUID } from 'node:crypto';

import { SpawnError } from '@tm8/execution';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createTokenRenewalJob, endWithHost, readLiveSessions } from '../../src/come-back/held.js';
import { createComeBackJob } from '../../src/come-back/job.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { DbGraphPort } from '../../src/facade/execution-handlers.js';
import type { JobContext } from '../../src/scheduler/types.js';
import { TelemetryRecorder } from '../../src/telemetry/recorder.js';
import { RequestTotals } from '../../src/telemetry/requests.js';
import { TelemetryWorld, type Person, type SessionFacts, type SpaceName } from './telemetry-world.js';
import { migrationFiles } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: TelemetryWorld;
beforeAll(async () => { world = await TelemetryWorld.create('host_facts'); });
afterAll(async () => { await world?.destroy(); });

const MINUTE = 60, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Seconds from now, negative for the past: the doors go by the clock. */
const at = (seconds: number) => new Date(Date.now() + seconds * 1000);
const JOB: DbClaims = { backgroundJob: 'execution.come-back', requestId: 'come-back' };

interface Row { status: string; outcome: string; ended_kind: string | null; ended_reason: string | null; exited_at: Date | null }
const row = async (session: string) => (await world.scratch.query<Row>(
  'select status, outcome, ended_kind, ended_reason, exited_at from public.work_sessions where entity_id = $1', [session]))[0]!;
interface Entry { state: string; reason: string | null; was_working: boolean; listed_by: string; ended_at: Date }
/** Its places on the list of 480, one for each ending. */
const entries = (session: string) => world.scratch.query<Entry>(
  'select state, reason, was_working, listed_by, ended_at from public.session_comebacks where session_id = $1 order by ended_at', [session]);
const next = async (node: string) => (await world.db.rpc<{ sessionId: string }[]>(JOB, 'next_session_comebacks', [node, 50])).map((n) => n.sessionId);
/** What the server writes about a session in the name of its person. `end`: how it ended, and when. */
type End = { at: Date; kind: 'crashed' | 'exited_clean' | 'out_of_memory' | 'server_restart' };
const transition = (claims: DbClaims, session: string, status: string, end?: End) => world.db.rpc(claims, 'work_session_transition',
  [session, status, null, null, null, null, end?.kind ?? null, end ? `It ended by itself: ${end.kind}.` : null, null, end?.at.toISOString() ?? null]);

/** What part 6 does when the host goes while an agent starts in it: after `endWithHost`, which leaves this one alone. */
const HOST_AWAY = 'tm8 cannot reach the program that runs the agents.';
const startFails = (claims: DbClaims, session: string) => world.db.rpc(claims, 'work_session_transition',
  [session, 'failed', null, HOST_AWAY, null, null, null, `Resume failed: ${HOST_AWAY}`]);
const QUIET = { signal: new AbortController().signal, logger: { info() {}, warn() {}, error() {}, debug() {} } } as unknown as JobContext;

/** A machine with room for everybody. */
const CALM = { cores: 8, cpuPercent: 10, load: 1, memoryUsed: 1, memoryTotal: 10, swapUsed: null, swapTotal: null, waitingPercent: null, diskUsed: null, diskTotal: null };

interface Start { reason: string; away_since: Date | null; ended_sessions: string[]; doubtful_sessions: string[]; kept_sessions: string[] | null }

/** A server with a host beside it. It does at its start what such a server does, in that order. */
class Machine {
  /** False: tm8 holds its agents itself. */
  hasHost = true;
  /** When the machine was switched on. */
  bootedAt = new Date('2026-01-01T00:00:00Z');
  /** Who lives in the host. */
  readonly lives = new Set<string>();
  /** Who ended in it by themselves, until the server has written that down. */
  readonly ended = new Map<string, End>();
  private recorder: TelemetryRecorder | null = null;

  constructor(readonly node: string) {}

  /** An agent of Mia's in Space A, live in the record and in the host. */
  async agent({ who = 'mia', space = 'A', ...facts }: SessionFacts & { who?: Person; space?: SpaceName } = {}): Promise<string> {
    const id = await world.session(space, { node: this.node, startedAt: at(-HOUR), ...facts });
    await world.token(id, who);
    this.lives.add(id);
    return id;
  }
  endsByItself(session: string, end: End): void {
    this.lives.delete(session);
    this.ended.set(session, end);
  }
  /** The host ends, everybody in it too, and it forgets who had ended before. */
  hostEnds(): void {
    this.lives.clear();
    this.ended.clear();
  }

  /** All of a start but its record: who lives is taken over, who ended is written down, and whom the host does not know is ended. */
  async takeOver(): Promise<string[]> {
    const kept: string[] = [];
    for (const { sessionId, status, claims } of await readLiveSessions(world.db, this.node)) {
      const end = this.ended.get(sessionId);
      if (this.lives.has(sessionId)) {
        if (status === 'spawning') await transition(claims!, sessionId, 'running');
        kept.push(sessionId);
      } else if (end && claims) await transition(claims, sessionId, end.kind === 'exited_clean' ? 'exited' : 'failed', end);
    }
    const owner = world.claims('ada');
    for (const { session_id: id } of await world.db.query<{ session_id: string }>(owner, 'select * from public.node_live_work_sessions($1)', [this.node])) {
      if (!this.lives.has(id)) await world.db.rpc(owner, 'node_record_work_session_ending',
        [this.node, id, 'failed', 'server_restart', 'Stopped when the server restarted.', 'no process of it here']);
    }
    return kept;
  }
  /** `meanwhile`: what happens between the taking over and the record. */
  async start(startedAt: Date, meanwhile: () => Promise<unknown> = async () => {}): Promise<Start> {
    const kept = await this.takeOver();
    await meanwhile();
    const kills = { own: 0, above: 0 };
    this.recorder = new TelemetryRecorder({
      db: world.db, claims: { backgroundJob: 'telemetry', requestId: 'telemetry' }, nodeId: this.node, requests: new RequestTotals(),
      machine: { read: async () => ({ ...CALM, at: new Date() }) }, memoryKills: async () => kills, jobs: () => [],
      queues: () => ({ dbInUse: 0, dbWaiting: 0, readsWaiting: 0, connections: 0 }),
    });
    await this.recorder.begin({ at: startedAt, build: 'aaaaaaa', machineBootedAt: this.bootedAt, memoryKills: kills,
      ...(this.hasHost ? { held: { kept, ended: [...this.ended.keys()] } } : {}) });
    this.ended.clear();
    const [recorded] = await world.scratch.query<Start>('select * from public.telemetry_starts where node_id = $1 and started_at = $2', [this.node, startedAt]);
    return recorded!;
  }
  async stop(stoppedAt: Date): Promise<void> { await this.recorder!.stop(stoppedAt); }
  /** The last that is seen of a tm8 that dies: a sample. */
  async lastSeen(): Promise<void> { await this.recorder!.tick(); }
}

/** One that has been up for an hour, was asked to stop two minutes ago, and is about to come up again. */
async function stopped(node: string, before: (machine: Machine) => Promise<void> = async () => {}): Promise<{ machine: Machine; stoppedAt: Date }> {
  const machine = new Machine(node);
  await machine.start(at(-HOUR));
  await before(machine);
  const stoppedAt = at(-2 * MINUTE);
  await machine.stop(stoppedAt);
  return { machine, stoppedAt };
}
/** One that is up. */
async function up(node: string): Promise<Machine> {
  const machine = new Machine(node);
  await machine.start(at(-HOUR));
  return machine;
}
const sorted = (...ids: string[]) => ids.sort();
/** The job of 480 takes it off the list and starts it, as far as the login it runs on. */
async function comesBack(session: string, node: string): Promise<void> {
  // As the database wrote it, to the microsecond.
  const [{ ended }] = await world.scratch.query<{ ended: string }>('select exited_at::text as ended from public.work_sessions where entity_id = $1', [session]) as [{ ended: string }];
  await world.db.rpc({ ...JOB, identityId: world.identity('mia') }, 'come_back_session', [session, ended, randomUUID(), 1000, node]);
  await world.raw((c) => c.query(`update public.work_sessions set credential_binding = 'bound' where entity_id = $1`, [session]));
}
/** Everything that has happened on this server lies further back. */
const passes = (node: string, seconds: number) => world.raw(async (c) => {
  const back = (columns: string[]) => columns.map((column) => `${column} = ${column} - make_interval(secs => $2)`).join(', ');
  const its = '(select entity_id from public.work_sessions where node_id = $1)';
  await c.query(`update public.session_comebacks set ${back(['ended_at', 'tried_at', 'settled_at', 'listed_at'])} where session_id in ${its}`, [node, seconds]);
  await c.query(`update public.workspace_events set ${back(['occurred_at'])} where subject_ids && array${its}`, [node, seconds]);
  await c.query(`update public.auth_sessions set ${back(['created_at', 'expires_at'])} where work_session_id in ${its}`, [node, seconds]);
  await c.query(`update public.work_sessions set ${back(['created_at', 'started_at', 'boot_phase_at', 'exited_at'])} where node_id = $1`, [node, seconds]);
  await c.query(`update public.telemetry_samples set ${back(['at'])} where start_id in (select id from public.telemetry_starts where node_id = $1)`, [node, seconds]);
  await c.query(`update public.telemetry_starts set ${back(['started_at', 'stopped_at', 'away_since'])} where node_id = $1`, [node, seconds]);
});

describe('in whose name tm8 writes about an agent that it takes over', () => {
  it('its person’s, who is whoever resumed it last, in its own Space, and never a server admin’s', async () => {
    const machine = await up('whose');
    const mias = await machine.agent();
    const resumed = await machine.agent();
    await world.token(resumed, 'olu', { createdAt: at(-60) });
    const adas = await machine.agent({ who: 'ada' });
    const bos = await machine.agent({ who: 'bo', space: 'B', status: 'idle' });
    const link = { id: randomUUID(), session: randomUUID() };
    const linked = await machine.agent({ status: 'spawning', startedAt: null });
    await world.token(linked, 'mia', { link });

    const live = await readLiveSessions(world.db, 'whose');
    const claims = (id: string, who: Person, space: SpaceName, over: DbClaims = {}) =>
      ({ identityId: world.identity(who), nodeAdmin: false, sessionSpaceId: world.spaces[space], requestId: `held:${id}`, ...over });
    const expected = [
      { sessionId: mias, kind: 'agent', status: 'running', spaceId: world.spaces.A, claims: claims(mias, 'mia', 'A') },
      { sessionId: resumed, kind: 'agent', status: 'running', spaceId: world.spaces.A, claims: claims(resumed, 'olu', 'A') },
      { sessionId: adas, kind: 'agent', status: 'running', spaceId: world.spaces.A, claims: claims(adas, 'ada', 'A') },
      { sessionId: bos, kind: 'agent', status: 'idle', spaceId: world.spaces.B, claims: claims(bos, 'bo', 'B') },
      { sessionId: linked, kind: 'agent', status: 'spawning', spaceId: world.spaces.A, claims: claims(linked, 'mia', 'A', { viaLinkId: link.id }) },
    ];
    expect(live).toEqual(expected.sort((a, b) => a.sessionId.localeCompare(b.sessionId)));

    const of = (id: string) => live.find((s) => s.sessionId === id)!.claims!;
    await transition(of(resumed), resumed, 'idle');
    expect(await row(resumed)).toMatchObject({ status: 'idle' });
    // Ada administers this server. Her agent does not, and neither does tm8 in its name.
    await expect(world.db.rpc(of(adas), 'node_record_work_session_ending', ['whose', adas, 'failed', 'lost', 'x', 'x'])).rejects.toMatchObject({ code: 'forbidden' });
    // Mia is not in Space B.
    await expect(transition(of(mias), bos, 'idle')).rejects.toMatchObject({ code: 'forbidden' });
  });

  /** While Olu's account is switched off and Ada has been removed from Space A. */
  const withoutOluAndAda = async <T>(run: () => Promise<T>): Promise<T> => {
    const set = (disabled: boolean) => world.raw(async (c) => {
      await c.query(`update public.accounts set status = case when $2 then 'disabled' else 'active' end, disabled_at = case when $2 then now() end where identity_id = $1`, [world.identity('olu'), disabled]);
      await c.query(`update public.members set status = case when $2 then 'removed' else 'active' end, left_at = case when $2 then now() end where entity_id = $1`, [world.members.adaA, disabled]);
    });
    await set(true);
    try { return await run(); } finally { await set(false); }
  };
  const peopleOf = async (node: string) => Object.fromEntries((await readLiveSessions(world.db, node)).map((s) => [s.sessionId, [s.kind, s.claims?.identityId ?? null]]));

  it('nobody’s, when the access was taken away or its person lost their place', async () => {
    const machine = await up('nobody');
    const taken = await machine.agent();
    await world.token(taken, 'mia', { revoked: true });
    const [disabled, removed, neverIn] = [await machine.agent({ who: 'olu' }), await machine.agent({ who: 'ada' }), await machine.agent({ who: 'sam' })];
    // Somebody's own login is no agent's.
    const login = await machine.agent();
    await world.raw((c) => c.query(`update public.auth_sessions set kind = 'cli' where work_session_id = $1`, [login]));
    // Its week was over. The person is as good as before.
    const old = await machine.agent();
    await world.token(old, 'mia', { expiresAt: at(-DAY) });
    expect(await withoutOluAndAda(() => peopleOf('nobody'))).toEqual({
      ...Object.fromEntries([taken, disabled, removed, neverIn, login].map((id) => [id, ['agent', null]])), [old]: ['agent', world.identity('mia')] });
  });

  it('for a terminal or a tool, whoever opened it, and for the tool of an agent that agent’s person', async () => {
    const machine = await up('others');
    const openedBy = async (who: string, id: string, parent: string | null = null) => {
      await world.raw((c) => c.query('update public.entities set created_by = $2, parent_id = $3 where id = $1', [id, who, parent]));
      return id;
    };
    const terminal = (who: string) => world.session('A', { node: 'others', kind: 'shell' }).then((id) => openedBy(world.members[who]!, id));
    const [mias, olus, adas, tool] = [await terminal('miaA'), await terminal('oluA'), await terminal('adaA'), await world.toolRun('others')];
    // An agent runs a tool as its teammate, from its own session, and stays bound to the link it came by.
    const agent = await machine.agent();
    await world.token(agent, 'mia', { link: { id: randomUUID(), session: randomUUID() } });
    const byAgent = await openedBy(world.teammates.A, await world.toolRun('others'), agent);
    const [mia, olu, ada] = (['mia', 'olu', 'ada'] as const).map((who) => world.identity(who));
    const people = { [mias]: ['shell', mia], [tool]: ['tool', mia], [agent]: ['agent', mia], [byAgent]: ['tool', mia] };
    expect(await peopleOf('others')).toEqual({ ...people, [olus]: ['shell', olu], [adas]: ['shell', ada] });
    expect(await withoutOluAndAda(() => peopleOf('others'))).toEqual({ ...people, [olus]: ['shell', null], [adas]: ['shell', null] });
    const links = Object.fromEntries((await readLiveSessions(world.db, 'others')).map((s) => [s.sessionId, s.claims?.viaLinkId]));
    expect(links[byAgent]).toBe(links[agent]);
    expect(links[agent]).toBeTypeOf('string');
  });

  it('and nothing at all about what has ended, was deleted, or runs on another server', async () => {
    const machine = await up('live-here');
    const here = await machine.agent();
    await machine.agent({ exitedAt: at(-60), endedKind: 'crashed' });
    await machine.agent({ node: 'live-elsewhere' });
    const deleted = await machine.agent();
    await world.raw((c) => c.query('update public.entities set deleted_at = now() where id = $1', [deleted]));
    expect((await readLiveSessions(world.db, 'live-here')).map((s) => s.sessionId)).toEqual([here]);
  });
});

describe('the token of an agent that lives', () => {
  const tokenOf = async (session: string) => (await world.scratch.query<{ expires_at: Date; revoked_at: Date | null }>(
    'select expires_at, revoked_at from public.auth_sessions where work_session_id = $1 order by created_at desc, id desc limit 1', [session]))[0]!;
  const daysLeft = async (session: string) => (await tokenOf(session)).expires_at.getTime() / 86_400_000 - Date.now() / 86_400_000;
  const renew = (node: string, live: () => string[]) => createTokenRenewalJob({ db: world.db, nodeId: node, live }).run({} as JobContext);

  it('gets a new week once a day, and nobody else’s does', async () => {
    const node = 'tokens';
    const machine = await up(node);
    const withToken = async (facts: Parameters<Machine['agent']>[0], over: Parameters<TelemetryWorld['token']>[2]) => {
      const id = await machine.agent(facts);
      await world.token(id, facts?.who ?? 'mia', over);
      return id;
    };
    const lastDay = { expiresAt: at(DAY) };
    const lives = await withToken({}, lastDay), waits = await withToken({ status: 'idle' }, { expiresAt: at(5.9 * DAY) });
    // It has the time that its tool has, and no more.
    const tool = await world.toolRun(node);
    await world.token(tool, 'mia', lastDay);
    machine.lives.add(tool);
    const others = {
      tool,
      fresh: await withToken({}, { expiresAt: at(6.5 * DAY) }),
      ended: await withToken({ exitedAt: at(-60), endedKind: 'crashed' }, lastDay),
      gone: await withToken({}, lastDay),
      takenAway: await withToken({}, { ...lastDay, revoked: true }),
      ranOut: await withToken({}, { expiresAt: at(-60) }),
      lostItsPerson: await withToken({ who: 'sam' }, lastDay),
      elsewhere: await withToken({ node: 'tokens-elsewhere' }, lastDay),
    };
    const were = await Promise.all(Object.values(others).map(tokenOf));
    // What the server sees alive. It does not see `gone`, whatever the record says, and it is wrong about `ended`.
    const seen = () => [...machine.lives].filter((id) => id !== others.gone);
    expect(await renew(node, seen)).toEqual({ affected: 2 });
    for (const id of [lives, waits]) expect(await daysLeft(id)).toBeCloseTo(7, 2);
    expect(await Promise.all(Object.values(others).map(tokenOf))).toEqual(were);
    expect(await renew(node, seen), 'an hour later').toMatchObject({ skipped: true });
    expect(await renew(node, () => [])).toMatchObject({ skipped: true });
  });

  it('never outlasts the space link that the agent came through', async () => {
    const machine = await up('linked');
    const session = await world.raw(async (c) => (await c.query(
      `insert into public.auth_sessions(account_id, kind, token_hash, expires_at, space_id, via_link_id)
       select a.id, 'link', md5($2) || md5($2 || 'x'), $3, $4, $5 from public.accounts a where a.identity_id = $1 returning id`,
      [world.identity('mia'), randomUUID(), at(3 * DAY), world.spaces.A, randomUUID()])).rows[0].id as string);
    const id = await machine.agent();
    await world.token(id, 'mia', { expiresAt: at(DAY), link: { id: randomUUID(), session } });
    await renew('linked', () => [id]);
    expect(await daysLeft(id)).toBeCloseTo(3, 2);
    expect(await renew('linked', () => [id])).toMatchObject({ skipped: true });
  });
});

describe('an ending that tm8 hears of later', () => {
  it('keeps the time it had, however often it is told', async () => {
    const machine = await up('later');
    const id = await machine.agent();
    const [{ claims }] = await readLiveSessions(world.db, 'later') as [{ claims: DbClaims }];
    const end: End = { at: at(-5 * MINUTE), kind: 'crashed' };
    await transition(claims, id, 'failed', end);
    const told = await row(id);
    expect(told).toMatchObject({ status: 'failed', ended_kind: 'crashed', ended_reason: 'It ended by itself: crashed.', exited_at: end.at });
    await transition(claims, id, 'failed', end);
    expect(await row(id)).toEqual(told);
    // And once more by somebody who does not know when it was.
    await transition(claims, id, 'failed');
    expect(await row(id)).toEqual(told);
  });

  it('is never in the future, and is now when nobody says when it was', async () => {
    const machine = await up('now');
    const [ahead, unsaid] = [await machine.agent(), await machine.agent()];
    for (const { sessionId, claims } of await readLiveSessions(world.db, 'now')) {
      await transition(claims!, sessionId, 'exited', sessionId === ahead ? { at: at(DAY), kind: 'exited_clean' } : undefined);
    }
    for (const id of [ahead, unsaid]) expect(Math.abs((await row(id)).exited_at!.getTime() - Date.now())).toBeLessThan(10_000);
  });
});

describe('a restart of tm8 while a host goes on', () => {
  it('ends nobody: everybody in the host stays as they are, and the start says who they were', async () => {
    const { machine, stoppedAt } = await stopped('goes-on');
    const agents = [await machine.agent(), await machine.agent({ status: 'idle' }), await machine.agent({ space: 'B', who: 'bo' })];
    const shell = await world.session('A', { node: 'goes-on', kind: 'shell' });
    machine.lives.add(shell);
    expect(await machine.start(at(-100))).toMatchObject({
      reason: 'requested', away_since: stoppedAt, ended_sessions: [], doubtful_sessions: [], kept_sessions: sorted(...agents) });
    expect(await Promise.all(agents.map(async (id) => (await row(id)).status))).toEqual(['running', 'idle', 'running']);
    for (const id of [...agents, shell]) expect(await entries(id)).toEqual([]);
    expect(await next('goes-on')).toEqual([]);
  });

  it('lists nobody who ended by themselves: not while tm8 was away, and not in its last seconds', async () => {
    const node = 'by-themselves';
    const ends: Record<string, string> = {};
    const { machine, stoppedAt } = await stopped(node, async (m) => {
      for (const name of ['lastSecond', 'crashed', 'finished', 'memory', 'nobodys', 'goesOn', 'justAfter']) ends[name] = await m.agent();
      // tm8 was still up, and wrote this one down as it happened. No agent in a host gets the signal that tm8 gets.
      m.lives.delete(ends.lastSecond!);
      const claims = (await readLiveSessions(world.db, node)).find((s) => s.sessionId === ends.lastSecond)!.claims!;
      await transition(claims, ends.lastSecond!, 'failed', { at: at(-2 * MINUTE - 3), kind: 'crashed' });
    });
    const after = (seconds: number) => new Date(stoppedAt.getTime() + seconds * 1000);
    machine.endsByItself(ends.crashed!, { at: after(5), kind: 'crashed' });
    machine.endsByItself(ends.finished!, { at: after(6), kind: 'exited_clean' });
    machine.endsByItself(ends.memory!, { at: after(7), kind: 'out_of_memory' });
    // Nobody is left in whose name its ending could be written. The server finds no process and ends it in its own, as it does after a restart.
    machine.endsByItself(ends.nobodys!, { at: after(8), kind: 'crashed' });
    await world.token(ends.nobodys!, 'mia', { revoked: true });

    // This one went on, and ends for memory before the start is recorded.
    const start = await machine.start(at(-100), () => transition({ identityId: world.identity('mia') }, ends.justAfter!, 'failed', { at: at(0), kind: 'out_of_memory' }));
    expect(start).toMatchObject({ ended_sessions: [], doubtful_sessions: [], kept_sessions: sorted(ends.goesOn!, ends.justAfter!) });
    for (const [name, id] of Object.entries(ends)) expect(await entries(id), name).toEqual([]);
    expect(await row(ends.crashed!)).toMatchObject({ ended_kind: 'crashed', ended_reason: 'It ended by itself: crashed.', exited_at: after(5) });
    expect(await next(node)).toEqual([]);
  });

  it('lists those that the host took along while tm8 was away, once, and brings them back', async () => {
    const node = 'both-went';
    const { machine } = await stopped(node);
    const agents = [await machine.agent(), await machine.agent()];
    machine.hostEnds();
    expect(await machine.start(at(-100))).toMatchObject({ ended_sessions: expect.arrayContaining(agents), doubtful_sessions: [], kept_sessions: [] });
    for (const id of agents) {
      expect(await entries(id)).toMatchObject([{ state: 'waiting', listed_by: 'restart' }]);
      expect(await row(id)).toMatchObject({ status: 'failed', ended_reason: 'Stopped because the server was restarted.' });
    }
    expect((await next(node)).sort()).toEqual(sorted(...agents));
    // tm8 goes down again a moment later. The next start cost nobody anything.
    await machine.stop(at(0));
    expect(await machine.start(at(1))).toMatchObject({ ended_sessions: [], kept_sessions: [] });
    for (const id of agents) expect(await entries(id)).toHaveLength(1);
  });

  it('finds them also when the first tm8 to come up went down before it had recorded its start', async () => {
    const node = 'in-vain';
    const { machine } = await stopped(node);
    const [goesOn, lost, crashed] = [await machine.agent(), await machine.agent(), await machine.agent()];
    // The host knows nothing of the one, and that the other has ended.
    machine.lives.delete(lost);
    machine.endsByItself(crashed, { at: at(-90), kind: 'crashed' });
    await machine.takeOver();
    // Nobody told the host that this is written down, so it says all of it again.
    expect(await machine.start(at(1))).toMatchObject({ ended_sessions: [lost], doubtful_sessions: [], kept_sessions: [goesOn] });
    expect(await entries(lost)).toHaveLength(1);
    expect(await entries(crashed)).toEqual([]);
  });

  it('one that was on its way back when tm8 went down is back when it lives, and has another try when it does not', async () => {
    const node = 'on-the-way';
    const { machine } = await stopped(node);
    const [lives, dies] = [await machine.agent(), await machine.agent()];
    machine.hostEnds();
    await machine.start(at(-100));
    for (const id of [lives, dies]) await comesBack(id, node);
    expect((await row(lives)).status).toBe('spawning');
    machine.lives.add(lives);
    await machine.stop(at(-60));
    expect(await machine.start(at(1))).toMatchObject({ kept_sessions: [lives], ended_sessions: [dies] });
    expect(await entries(lives)).toMatchObject([{ state: 'back', reason: null }]);
    expect((await row(lives)).status).toBe('running');
    expect(await entries(dies)).toMatchObject([{ state: 'not_back', reason: 'tm8 restarted while it was coming back.' }, { state: 'waiting', reason: null }]);
  });

  // 480 brings nobody back who had ended more than two hours before tm8 started. An agent in a host did not end with tm8.
  let nth = 0;
  it.each<[what: string, hoursAway: number, facts: { hadHost?: boolean; dies?: boolean; hasHost?: boolean; upFor?: number }, back: boolean]>([
    ['tm8 was stopped for three hours, its agents went on, and their host ends only now', 3, { hasHost: false }, true],
    ['their host fell over just now, and tm8 is back with a new one', 3, {}, true],
    ['tm8 had died without a word', 3, { dies: true }, true],
    ['there was no host, so they ended with tm8', 3, { hadHost: false, hasHost: false }, false],
    ['the machine came up ten minutes ago, and nobody knows whether it was off for all that time', 3, { upFor: 10 * MINUTE }, false],
    ['the machine came up 29 hours ago, and tm8 only now', 30, { upFor: 29 * HOUR }, false],
  ])('the two hours of 480 count from when an agent ended: %s', async (_what, hoursAway, { hadHost = true, dies = false, hasHost = true, upFor }, back) => {
    const node = `hours-away-${nth += 1}`;
    const machine = new Machine(node);
    // Only the last run before counts. The one before that was of the other kind.
    machine.hasHost = !hadHost;
    await machine.start(at(-2 * HOUR));
    await machine.stop(at(-HOUR - MINUTE));
    machine.hasHost = hadHost;
    await machine.start(at(-HOUR));
    const id = await machine.agent();
    await (dies ? machine.lastSeen() : machine.stop(at(0)));
    await passes(node, hoursAway * HOUR);
    machine.hostEnds();
    machine.hasHost = hasHost;
    if (upFor) machine.bootedAt = at(-upFor);
    expect(await machine.start(at(0))).toMatchObject({ ended_sessions: [id] });
    expect(await entries(id)).toMatchObject([back ? { state: 'waiting', reason: null } : { state: 'not_back', reason: 'It had ended more than two hours before tm8 started again.' }]);
  });

  it('does not take an agent that was just starting for the work of a tm8 that kept no record', async () => {
    const node = 'just-starting';
    const { machine, stoppedAt } = await stopped(node);
    const id = await machine.agent({ status: 'spawning', startedAt: null });
    // It counts as started from when this tm8 took it over, a good while after the one before was asked to stop.
    expect(await machine.start(at(2))).toMatchObject({ reason: 'requested', away_since: stoppedAt, kept_sessions: [id] });
    expect((await row(id)).status).toBe('running');
  });
});

describe('a host that ends while tm8 is up', () => {
  const RESTARTED = 'Stopped because the program that runs the agents restarted.';
  const listed = (session: string, seconds: number) => world.raw((c) => c.query(
    'update public.session_comebacks set listed_at = $2 where session_id = $1', [session, at(seconds)]));

  it('takes its agents along: each ends with that moment and is on the list, once, and comes back after a minute', async () => {
    const node = 'host-ends';
    const machine = await up(node);
    const [atWork, atRest] = [await machine.agent(), await machine.agent({ status: 'idle' })];
    await world.did(atWork, 'A', 'running', at(-300));
    await world.did(atRest, 'A', 'idle', at(-300));
    const lostAt = at(-20);
    // It was silent because nobody could hear it.
    await world.did(atWork, 'A', 'idle', at(-10));

    expect(await endWithHost(world.db, node, [atWork, atRest], lostAt)).toEqual([atWork, atRest]);
    for (const id of [atWork, atRest]) {
      expect(await row(id)).toEqual({ status: 'failed', outcome: 'open', ended_kind: 'server_restart', ended_reason: RESTARTED, exited_at: lostAt });
      expect(await entries(id)).toEqual([{ state: 'waiting', reason: null, was_working: id === atWork, listed_by: 'host', ended_at: lostAt }]);
    }
    // Whoever looks for the place of an ending looks for its time, to the microsecond.
    expect(await world.scratch.query('select 1 from public.session_comebacks c join public.work_sessions ws on ws.entity_id = c.session_id and ws.exited_at = c.ended_at where ws.node_id = $1', [node])).toHaveLength(2);
    expect(await endWithHost(world.db, node, [atWork, atRest], lostAt), 'asked again').toEqual([]);
    expect(await entries(atWork)).toHaveLength(1);

    expect(await next(node), 'a host that falls over at once is given nobody').toEqual([]);
    expect((await row(atWork)).ended_reason).toBe(`${RESTARTED} It comes back by itself in a few minutes, or when there is room for it.`);
    for (const id of [atWork, atRest]) await listed(id, -61);
    expect(await next(node)).toEqual([atWork, atRest]);

    await comesBack(atWork, node);
    await transition({ identityId: world.identity('mia') }, atWork, 'running');
    // It is lost once more, before the job could say that it was back. Whatever clock says when: not in the future.
    expect(await endWithHost(world.db, node, [atWork], at(MINUTE))).toEqual([atWork]);
    expect((await entries(atWork)).map((e) => e.state)).toEqual(['back', 'waiting']);
    expect((await row(atWork)).exited_at!.getTime()).toBeLessThan(Date.now() + 5_000);
  });

  it('reads what the event log has of these agents to know who was at work, and not what happened to everybody', async () => {
    const node = 'host-long-log';
    const machine = await up(node);
    // Of the one the log knows nothing. The other had much to do until two days ago: Postgres would rather go back through the
    // log for it, and expects to meet it soon.
    const [silent, atWork] = [await machine.agent(), await machine.agent({ startedAt: at(-3 * DAY) })];
    await world.raw((c) => c.query(
      `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
       select $1::uuid, 4e9::bigint + n, 'session.process_changed', '{"to":"idle"}'::jsonb, now() - make_interval(secs => 200 + n), array[md5('other ' || n % 40)::uuid] from generate_series(1, 20000) n
       union all
       select $1::uuid, 5e9::bigint + n, 'session.process_changed', '{"to":"running"}'::jsonb, now() - make_interval(days => 2, secs => n), array[$2::uuid] from generate_series(1, 400) n`,
      [world.spaces.A, atWork]));
    await world.scratch.query('analyze public.workspace_events');
    const rowsRead = await world.db.tx(JOB, async (q) => {
      const soFar = async () => Number((await q.query<{ n: string }>(
        `select coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) as n from pg_stat_xact_user_tables where relname = 'workspace_events'`))[0]?.n ?? 0);
      const before = await soFar();
      for (const id of [silent, atWork]) await q.rpc('list_host_comeback', [node, id, at(-20).toISOString()]);
      return await soFar() - before;
    });
    for (const id of [silent, atWork]) expect(await entries(id)).toMatchObject([{ was_working: id === atWork }]);
    expect(rowsRead).toBeLessThan(1000);
  });

  it('ends a terminal and one whose work is done too, and brings neither back', async () => {
    const node = 'host-others';
    const machine = await up(node);
    const done = await machine.agent({ outcome: 'completed' });
    const shell = await world.session('A', { node, kind: 'shell', startedAt: at(-HOUR) });
    expect(await endWithHost(world.db, node, [done, shell], at(-20))).toEqual([done, shell]);
    // A server that has never recorded a start has no list.
    const unrecorded = await new Machine('host-no-record').agent();
    expect(await endWithHost(world.db, 'host-no-record', [unrecorded], at(-20))).toEqual([unrecorded]);
    for (const id of [done, shell, unrecorded]) {
      expect((await row(id)).status).toBe('failed');
      expect(await entries(id)).toEqual([]);
    }
  });

  it('leaves alone what had ended before, is still starting, began since, or belongs to another server', async () => {
    const node = 'host-not-its';
    const machine = await up(node);
    const crashed = await machine.agent({ exitedAt: at(-40), endedKind: 'crashed' });
    const starting = await machine.agent({ status: 'spawning', startedAt: null, createdAt: at(-30) });
    const since = await machine.agent({ startedAt: at(-5) });
    const elsewhere = await machine.agent({ node: 'host-elsewhere' });
    const all = [crashed, starting, since, elsewhere];
    const were = await Promise.all(all.map(row));
    expect(await endWithHost(world.db, node, all, at(-20))).toEqual([]);
    expect(await Promise.all(all.map(row))).toEqual(were);
    for (const id of all) expect(await entries(id)).toEqual([]);
  });

  it('says why nobody comes back, when it was away for hours or coming back is switched off', async () => {
    const node = 'host-not-back';
    const machine = await up(node);
    const [late, off] = [await machine.agent({ startedAt: at(-DAY) }), await machine.agent()];
    await endWithHost(world.db, node, [late], at(-3 * HOUR));
    await world.as('ada', 'A', (q) => q.rpc('set_sessions_come_back', [false]));
    try { await endWithHost(world.db, node, [off], at(-20)); } finally { await world.as('ada', 'A', (q) => q.rpc('set_sessions_come_back', [true])); }
    for (const [id, why] of [[late, 'It had ended more than two hours before the program that runs the agents was back.'],
      [off, 'Coming back by itself is switched off on this server.']] as const) {
      expect(await entries(id)).toMatchObject([{ state: 'not_back', reason: why }]);
      expect((await row(id)).ended_reason).toBe(`Stopped because the program that runs the agents restarted, and did not come back by itself. ${why}`);
    }
    expect(await next(node)).toEqual([]);
  });

  it('falls over while agents start in it: they get another try, as after a restart of tm8', async () => {
    const node = 'host-mid-start';
    const machine = await up(node);
    // In the order in which the job takes them.
    const all = sorted(...await Promise.all([0, 1, 2, 3].map(() => machine.agent()))), first = at(-600);
    const [back, starting, done, folderGone] = all as [string, string, string, string];
    for (const id of all) await world.did(id, 'A', 'running', at(-700));
    await endWithHost(world.db, node, all, first);
    for (const id of all) await listed(id, -540);

    // The job of 480 starts them. One is there when the host falls over again, while the next one starts: that start fails.
    const port = new DbGraphPort(world.db, 1000), mia: DbClaims = { identityId: world.identity('mia') };
    let lostAt: Date | null = null;
    const job = createComeBackJob({ db: world.db, nodeId: node, machine: { read: async () => ({ ...CALM, at: new Date() }) },
      resume: async (auth, { sessionId, comeBack }) => {
        await port.resumeWorkSession(auth, { sessionId, clientMutationId: null, nodeId: node, comeBack });
        await world.raw((c) => c.query(`update public.work_sessions set credential_binding = 'bound' where entity_id = $1`, [sessionId]));
        if (sessionId === back) { await transition(mia, back, 'running'); return; }
        if (lostAt === null) {
          lostAt = new Date();
          expect(await endWithHost(world.db, node, [back, sessionId], lostAt)).toEqual([back]);
        }
        if (sessionId === done) await world.raw((c) => c.query(
          `update public.work_sessions set outcome = 'completed', outcome_at = now(), outcome_source = 'self' where entity_id = $1`, [sessionId]));
        await startFails(mia, sessionId);
        throw sessionId === folderGone ? new SpawnError('Its folder is gone', 'not_found') : new SpawnError(HOST_AWAY, 'internal', { reason: 'host_away' });
      } });
    await job.run(QUIET);
    await job.run(QUIET);

    expect(await entries(back)).toMatchObject([{ state: 'back', ended_at: first }, { state: 'waiting', ended_at: lostAt }]);
    expect(await entries(starting)).toEqual([
      { state: 'not_back', reason: 'The program that runs the agents restarted while it was coming back.', was_working: true, listed_by: 'host', ended_at: first },
      // It was at work before all of this, so it is told to go on.
      { state: 'waiting', reason: null, was_working: true, listed_by: 'host', ended_at: lostAt }]);
    for (const id of [back, starting]) {
      expect(await row(id)).toEqual({ status: 'failed', outcome: 'open', ended_kind: 'server_restart', exited_at: lostAt,
        ended_reason: `${RESTARTED} It comes back by itself in a few minutes, or when there is room for it.` });
      await listed(id, -61);
    }
    expect((await next(node)).sort()).toEqual([back, starting]);
    // No other try: for one whose work was marked as done meanwhile, and one whose start failed for a reason of its own.
    for (const [id, why] of [[done, HOST_AWAY], [folderGone, 'Its folder is gone.']] as const) {
      expect(await entries(id)).toMatchObject([{ state: 'not_back', reason: why, ended_at: first }]);
      expect((await row(id)).ended_reason).toBe(`Resume failed: ${HOST_AWAY}`);
    }
    // To Observe the second end is one end, with both.
    const [{ ends }] = await world.scratch.query<{ ends: { certain: number; cameBack: number; recorded: boolean }[] }>(
      'select internal.telemetry_restarts(null, $1, $2, true, $3) as ends', [at(-HOUR / 2), at(MINUTE), node]) as [{ ends: { certain: number; cameBack: number; recorded: boolean }[] }];
    expect(ends.filter((e) => e.recorded).map((e) => [e.certain, e.cameBack])).toEqual([[4, 1], [2, 0]]);
  });

  it('is no part of what the next restart of tm8 cost, and whoever waits then waits on', async () => {
    const node = 'host-then-tm8';
    const machine = await up(node);
    const id = await machine.agent();
    machine.hostEnds();
    await endWithHost(world.db, node, [id], at(-93));
    await listed(id, -70);
    await next(node);
    await machine.stop(at(-90));
    expect(await machine.start(at(-80))).toMatchObject({ ended_sessions: [], doubtful_sessions: [], kept_sessions: [] });
    expect(await entries(id)).toMatchObject([{ state: 'waiting', listed_by: 'host' }]);
    expect((await row(id)).ended_reason).toBe(RESTARTED);
    expect(await next(node)).toEqual([id]);
    // A server admin finds it on the same list.
    const { entries: shown } = await world.as('ada', 'A', (q) => q.rpc<{ entries: { sessionId: string }[] }>('read_session_comebacks', [node]));
    expect(shown.map((e) => e.sessionId)).toEqual([id]);
  });
});

describe('without a host', () => {
  /**
   * A server that holds its agents itself is restarted, and once more within seconds. What came of it, in names and in
   * seconds after it was asked to stop.
   */
  async function aRestart(of: TelemetryWorld, node: string): Promise<Record<string, unknown>> {
    const ids: Record<string, string> = {};
    const start = (when: Date) => of.worker((q) => q.rpc<number>('record_telemetry_start', [node, when.toISOString(), 'aaaaaaa', '2026-01-01T00:00:00Z', 0]));
    const stop = (id: number, when: Date) => of.worker((q) => q.rpc('record_telemetry_stop', [id, when.toISOString(), false]));
    const stoppedAt = at(-122);
    const after = (seconds: number) => new Date(stoppedAt.getTime() + seconds * 1000);
    await stop(await start(after(-4000)), stoppedAt);
    for (const [name, seconds, endedKind, facts] of [
      ['cut', 1, 'server_restart', {}], ['alongWithIt', -2, 'crashed', {}], ['cleanly', 4, 'exited_clean', { status: 'exited' }],
      ['foundDead', 20.5, 'server_restart', {}], ['inDoubt', 21, 'unknown', {}],
      ['memory', 22, 'out_of_memory', {}], ['stopped', 1.5, 'server_restart', { outcome: 'stopped' }], ['done', 1.6, 'server_restart', { outcome: 'completed' }],
      ['crashedBefore', -60, 'crashed', {}], ['loginGone', 2, 'credential_revoked', {}],
    ] as [string, number, string, SessionFacts][]) {
      ids[name] = await of.session('A', { node, startedAt: after(-3000), exitedAt: after(seconds), endedKind, ...facts });
      await of.token(ids[name]!, 'mia');
    }
    // At work when tm8 was asked to stop. That it fell silent after that says nothing.
    await of.did(ids.cut!, 'A', 'running', after(-300));
    await of.did(ids.cut!, 'A', 'idle', after(0.5));
    const name = (id: string) => Object.keys(ids).find((key) => ids[key] === id) ?? id;
    const seconds = (when: Date | string | null) => (when === null ? null : (new Date(when).getTime() - stoppedAt.getTime()) / 1000);
    const second = await start(after(20));
    const offered = (await of.db.rpc<{ sessionId: string; wasWorking: boolean }[]>(JOB, 'next_session_comebacks', [node, 50])).map((n) => [name(n.sessionId), n.wasWorking]);
    await of.db.rpc(JOB, 'settle_session_comeback', [ids.alongWithIt, after(-2).toISOString(), 'Its folder is gone.', false, randomUUID()]);
    await stop(second, after(23));
    await start(after(24));
    const starts = await of.scratch.query<Start>('select * from public.telemetry_starts where node_id = $1 order by id', [node]);
    const sessions = await of.scratch.query<Row & { id: string }>(
      'select entity_id as id, status, outcome, ended_kind, ended_reason, exited_at from public.work_sessions where node_id = $1', [node]);
    const list = await of.scratch.query<Entry & { session_id: string }>(
      'select c.* from public.session_comebacks c join public.work_sessions ws on ws.entity_id = c.session_id where ws.node_id = $1', [node]);
    const [{ restarts }] = await of.scratch.query<{ restarts: Record<string, unknown>[] }>(
      'select internal.telemetry_restarts($1, $2, $3, true, $4) as restarts', [of.spaces.A, after(-10), after(60), node]) as [{ restarts: Record<string, unknown>[] }];
    return {
      offered,
      starts: starts.map((s) => [s.reason, seconds(s.away_since), s.ended_sessions.map(name), s.doubtful_sessions.map(name)]),
      sessions: Object.fromEntries(sessions.map(({ id, exited_at, ...rest }) => [name(id), { ...rest, exited: seconds(exited_at) }])),
      list: Object.fromEntries(list.map((c) => [name(c.session_id), [c.state, c.reason, c.was_working, c.listed_by, seconds(c.ended_at)]])),
      restarts: restarts.map(({ at: when, wentOn = null, ...rest }) => ({ ...rest, wentOn, at: seconds(when as string) })),
    };
  }

  it('the same restart leaves the same record, the same list and the same words as before this change', async () => {
    const files = migrationFiles();
    const old = await TelemetryWorld.create('host_facts_before', files.filter((file) => file < '490'));
    try {
      const before = await aRestart(old, 'before');
      expect(before.offered).toEqual([['cut', true], ['alongWithIt', false], ['cleanly', false], ['foundDead', false]]);
      expect((before.starts as unknown[]).slice(1)).toEqual([
        ['requested', 0, ['alongWithIt', 'cut', 'cleanly', 'foundDead', 'inDoubt', 'memory'], []], ['requested', 23, ['foundDead'], []]]);
      old.scratch.apply(files.filter((file) => file.startsWith('490_')));
      expect(await aRestart(old, 'after')).toEqual(before);
    } finally { await old.destroy(); }
  }, 300_000);

  it('a tm8 that knows no hosts takes over from one that had one: whom the host took along ends once, is listed once and comes back', async () => {
    const node = 'older';
    const { machine } = await stopped(node);
    const [atWork, idle, taskDone] = [await machine.agent(), await machine.agent({ status: 'idle' }), await machine.agent()];
    await world.raw(async (c) => {
      const task = await world.entity(c, 'A', 'task');
      await c.query(`insert into public.tasks(entity_id, title, work_status) values ($1, 'Send the invoice', 'done')`, [task]);
      await world.edge(c, 'A', 'working_on', taskDone, task, { status: 'working', endedAt: at(MINUTE).toISOString(), endReason: 'task_done' });
    });
    // The host is stopped, and then the older tm8 comes up, twice. These are its calls, in its order.
    const owner = world.claims('ada');
    for (const startedAt of [at(-100), at(-40)]) {
      const live = await world.db.query<{ session_id: string }>(owner, 'select * from public.node_live_work_sessions($1)', [node]);
      expect(live).toHaveLength(startedAt.getTime() < at(-50).getTime() ? 3 : 0);
      for (const { session_id: id } of live) {
        expect(await world.db.rpc(owner, 'node_record_work_session_ending', [node, id, 'failed', 'server_restart', 'Stopped when the server restarted.', 'retired at node startup']))
          .toMatchObject({ recorded: true, usageFacts: { agentTool: 'claude-code' } });
      }
      const id = await world.worker((q) => q.rpc<number>('record_telemetry_start', [node, startedAt.toISOString(), 'bbbbbbb', '2026-01-01T00:00:00Z', 0]));
      await world.worker((q) => q.rpc('record_telemetry_stop', [id, new Date(startedAt.getTime() + 50_000).toISOString(), false]));
    }
    for (const id of [atWork, idle, taskDone]) {
      expect(await entries(id)).toMatchObject([{ state: 'waiting', listed_by: 'restart' }]);
      expect(await row(id)).toMatchObject({ status: 'failed', ended_kind: 'server_restart' });
    }
    await world.raw((c) => c.query('update public.telemetry_starts set started_at = started_at - interval \'1 minute\' where node_id = $1', [node]));
    expect((await next(node)).sort()).toEqual(sorted(atWork, idle));
    expect(await entries(taskDone)).toMatchObject([{ state: 'not_back', reason: 'Its task is done.' }]);
    // It holds its agents itself from now on, and its next start has to know that.
    expect(await world.scratch.query('select kept_sessions from public.telemetry_starts where node_id = $1 order by id desc limit 2', [node]))
      .toEqual([{ kept_sessions: null }, { kept_sessions: null }]);
  });
});

describe('whatever dies, and whenever', () => {
  /**
   * Six agents, and one thing after another happens: agents end, the host ends, tm8 is stopped, dies or comes up in vain,
   * a person resumes one, the job of 480 brings others back, tm8 or the host dies in the middle of that, and the host is
   * taken away or put there while tm8 is down. In any order. After each step the record says what is so, nobody is started
   * who still lives, and an ending is on the list when a host or a restart caused it, once, and otherwise not at all.
   */
  it.each(Array.from({ length: 16 }, (_, n) => n + 1))('there are never two of one agent, and nobody is forgotten (%i)', async (seed) => {
    const node = `any-order-${seed}`;
    const machine = await up(node);
    const agents: string[] = [];
    for (let n = 0; n < 6; n += 1) agents.push(await machine.agent());
    /** What ended it, for each that is dead. A restart is the end of a tm8 that held it itself, or of a host while tm8 was away. */
    const by = new Map<string, 'itself' | 'a host or a restart'>();
    /** Who ended while tm8 was away, and nobody but the host knows it yet. */
    const untold = new Set<string>();
    /** Who was started while it lived. */
    const twice: string[] = [];
    const story: string[] = [];
    let isUp = true, luckless = false, state = seed * 7919;
    const dice = (n: number) => { state = (state * 48271) % 2147483647; return state % n; };
    const one = <T>(of: Iterable<T>): T | undefined => { const all = [...of]; return all[dice(all.length)]; };
    const kinds = ['crashed', 'exited_clean', 'out_of_memory'] as const;
    const mia: DbClaims = { identityId: world.identity('mia'), sessionSpaceId: world.spaces.A, requestId: 'any-order' };
    const unlessTm8Died = (error: Error) => { if (error.message !== 'tm8 died' && !(error instanceof SpawnError)) throw error; };

    /** What holds the agents ends, and they with it. */
    const holderEnds = () => {
      for (const id of [...machine.lives, ...untold]) by.set(id, 'a host or a restart');
      untold.clear();
      machine.hostEnds();
    };
    const tm8Dies = async () => {
      await machine.lastSeen();
      if (!machine.hasHost) holderEnds();
      isUp = false;
    };
    /** What `SpawnService.resume` comes to, for the database and the host. `byHand`: a person reads that it failed, and nobody tries again. */
    const starts = async (id: string, take: () => Promise<unknown>, byHand = false) => {
      await take();
      if (machine.lives.has(id)) twice.push(id);
      await world.raw((c) => c.query(`update public.work_sessions set credential_binding = 'bound' where entity_id = $1`, [id]));
      const luck = luckless ? 9 : dice(10);
      if (luck > 7 && !luckless && machine.hasHost) {
        const lost = [...machine.lives].sort(), lostAt = at(0.01);
        holderEnds();
        by.set(id, byHand ? 'itself' : 'a host or a restart');
        expect((await endWithHost(world.db, node, [id, ...lost], lostAt)).sort()).toEqual(lost);
        await startFails(mia, id);
        throw new SpawnError(HOST_AWAY, 'internal', { reason: 'host_away' });
      }
      // tm8 can die before its process is there, before the record says that it runs, or not at all.
      if (luck > 0) { machine.lives.add(id); by.delete(id); } else by.set(id, 'a host or a restart');
      if (luck < 2) { await tm8Dies(); throw new Error('tm8 died'); }
      await transition(mia, id, 'running');
    };
    const db = { rpc: (...args: Parameters<typeof world.db.rpc>) => (isUp ? world.db.rpc(...args) : Promise.reject(new Error('tm8 died'))) } as Pick<Db, 'rpc'>;
    const port = new DbGraphPort(world.db, 1000);
    const newJob = () => createComeBackJob({
      db, nodeId: node, away: () => null, machine: { read: async () => ({ ...CALM, at: new Date() }) },
      resume: (auth, { sessionId, comeBack }) => starts(sessionId, () => port.resumeWorkSession(auth, { sessionId, clientMutationId: null, nodeId: node, comeBack })),
    });
    let job = newJob();

    const comesUp = async () => {
      const lived = [...machine.lives].sort(), told = [...machine.ended];
      const before = (await world.scratch.query<{ held: boolean }>('select kept_sessions is not null as held from public.telemetry_starts where node_id = $1 order by started_at desc limit 1', [node]))[0]!;
      const unlisted: string[] = [];
      for (const [id, why] of by) if (why !== 'itself' && (await atItsEnd(id)).length === 0) unlisted.push(id);
      const start = await machine.start(at(0));
      expect([start.kept_sessions, start.doubtful_sessions]).toEqual([machine.hasHost ? lived : null, []]);
      // What this restart cost, no more and no less. (Without a host, two restarts within seconds count the same endings.)
      if (before.held) expect(start.ended_sessions.sort()).toEqual(unlisted.sort());
      // Now and then it goes down again before the host has heard that these are written down.
      if (dice(3) === 0) for (const [id, end] of told) machine.ended.set(id, end);
      untold.clear();
      isUp = true;
      job = newJob();
    };
    /** Its places on the list for the ending that the record has of it now. */
    const atItsEnd = async (id: string) => {
      const { exited_at: endedAt } = await row(id);
      return (await entries(id)).filter((e) => endedAt !== null && e.ended_at.getTime() === endedAt.getTime());
    };

    type Thing = readonly [what: string, can: () => boolean, now: () => Promise<unknown>];
    const whileUp: Thing[] = [
      ['an agent ends', () => machine.lives.size > 0, async () => {
        const id = one(machine.lives)!, kind = one(kinds)!;
        machine.lives.delete(id);
        by.set(id, 'itself');
        await transition(mia, id, kind === 'exited_clean' ? 'exited' : 'failed', { at: at(0), kind });
      }],
      ['the host ends', () => machine.hasHost, async () => {
        const lost = [...machine.lives].sort(), lostAt = at(0.01);
        holderEnds();
        expect((await endWithHost(world.db, node, lost, lostAt)).sort()).toEqual(lost);
        if (dice(2)) expect(await endWithHost(world.db, node, lost, lostAt)).toEqual([]);
      }],
      ['the host ends, and tm8 before it could say so', () => machine.hasHost, async () => { holderEnds(); await tm8Dies(); }],
      ['tm8 is asked to stop', () => true, async () => {
        // One that crashed in the last five seconds of a tm8 without a host counts as taken along (467).
        if (!machine.hasHost) await passes(node, 6);
        await machine.stop(at(0));
        if (!machine.hasHost) {
          // It writes that down for each. Some were gone before it could.
          for (const id of machine.lives) await transition(mia, id, 'failed', { at: at(0), kind: one(['server_restart', 'server_restart', 'crashed'] as const)! });
          holderEnds();
        }
        isUp = false;
      }],
      ['tm8 dies', () => true, tm8Dies],
      ['a person resumes one', () => by.size > 0, async () => {
        const id = one(by.keys())!;
        await starts(id, () => world.db.rpc(mia, 'execution_resume', [id, 1000, null, null, node]), true).catch(unlessTm8Died);
      }],
      ['the job looks', () => true, () => job.run(QUIET).then(() => undefined, unlessTm8Died)],
      ['some minutes go by', () => true, () => passes(node, 61 + dice(5 * MINUTE))],
      ['an hour goes by', () => true, () => passes(node, HOUR)],
    ];
    const whileAway: Thing[] = [
      ['an agent ends', () => machine.lives.size > 0, async () => {
        const id = one(machine.lives)!;
        machine.endsByItself(id, { at: at(0), kind: one(kinds)! });
        by.set(id, 'itself');
        untold.add(id);
      }],
      ['the host ends', () => machine.hasHost, async () => holderEnds()],
      ['the host is taken away', () => machine.hasHost, async () => { holderEnds(); machine.hasHost = false; }],
      ['a host is put there', () => !machine.hasHost, async () => { machine.hasHost = true; }],
      ['tm8 comes up in vain', () => true, async () => { await machine.takeOver(); untold.clear(); }],
      ['tm8 comes up', () => true, comesUp],
      ['and up', () => true, comesUp],
      ['some time goes by', () => true, () => passes(node, 5 + dice(10 * MINUTE))],
    ];
    const check = async () => {
      expect(twice).toEqual([]);
      const live = (await readLiveSessions(world.db, node)).map((s) => s.sessionId);
      expect(live.sort(), 'live in the record').toEqual([...machine.lives].sort());
      for (const [id, why] of by) expect((await atItsEnd(id)).map((e) => e.listed_by !== 'run'), `${id} was ended by ${why}`).toEqual(why === 'itself' ? [] : [true]);
    };
    try {
      for (let step = 0; step < 40; step += 1) {
        const [what, , now] = one((isUp ? whileUp : whileAway).filter(([, can]) => can()))!;
        story.push(what);
        await now();
        if (isUp) await check();
      }
      // In the end everybody whom a host or a restart ended is back, or the list says why not.
      story.push('the end');
      luckless = true;
      if (!isUp) await comesUp();
      for (let looks = 0; looks < 4; looks += 1) {
        await passes(node, 61);
        await job.run(QUIET);
      }
      await check();
      for (const [id, why] of by) if (why !== 'itself') expect(await atItsEnd(id), id).toMatchObject([{ state: 'not_back', reason: expect.any(String) }]);
    } catch (error) {
      throw new Error(`after: ${story.join(', ')}\n${(error as Error).message}`, { cause: error });
    }
  }, 120_000);
});

describe('who may', () => {
  const doors: [string, () => unknown[]][] = [
    ['live_session_claims', () => ['x']], ['renew_live_agent_tokens', () => ['x', [], at(DAY).toISOString()]],
    ['list_host_comeback', () => ['x', randomUUID(), at(0).toISOString()]],
  ];
  it.each(doors)('%s: the server’s own job, and nobody else', async (door, args) => {
    const call = (claims: DbClaims) => world.db.rpc(claims, door, args());
    await call(JOB);
    const refused = { code: 'forbidden' };
    await expect(call(world.claims('ada'))).rejects.toMatchObject(refused);
    await expect(call(world.claims('mia', 'A', { authKind: 'agent' }))).rejects.toMatchObject(refused);
    await expect(call(world.claims('ada', 'A', { backgroundJob: 'execution.come-back' })), 'a session in a Space').rejects.toMatchObject(refused);
    await expect(call({ backgroundJob: 'telemetry' })).rejects.toMatchObject(refused);
  });
});
