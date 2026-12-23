/**
 * 477, 478 and their handlers, over HTTP: the frame, the Space gate, the operation, the database.
 *
 * Who gets an answer, and who tries to read across and does not. Which sessions stand on the board and which do not. And
 * whether what tm8 does not know says so. The words and the columns are the contract's, and tested there.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import {
  BOARD_ENDED_MAX, BOARD_PULLS_MAX, BOARD_SESSIONS_MAX, standingOf,
  type AgentsBoard, type BoardSession, type PullRequestList, type PullRequestPage, type SpaceSessionsMode, type WorkPullRequest,
} from '@tm8/contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { HandlerRegistry } from '../../src/facade/registry.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import type { RequestIdentity } from '../../src/http/types.js';
import { registerWorkBoardHandlers } from '../../src/work-board/handlers.js';
import { TelemetryWorld, type Person, type SessionFacts, type SpaceName } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: TelemetryWorld;
const servers: FacadeServer[] = [];
const urls: Partial<Record<SpaceSessionsMode, string>> = {};

/** `who[/space[/kind]]`: a person, the Space their session is in, and its kind. */
function identityOf(headers: IncomingHttpHeaders): RequestIdentity {
  const [who, space, kind = 'browser'] = String(headers.authorization).replace('Bearer ', '').split('/') as [Person, SpaceName | '', RequestIdentity['authKind']?];
  return {
    kind: 'bearer', identityId: world.identity(who), sessionId: randomUUID(), authKind: kind, nodeAdmin: who === 'ada' && !space,
    ...(space ? { sessionSpaceId: world.spaces[space] } : {}),
  };
}
async function serve(mode: SpaceSessionsMode): Promise<void> {
  const config = { host: '127.0.0.1', port: 0, databaseUrl: undefined, uiDir: undefined, maxBodyBytes: 1024, spaceSessions: mode };
  const registry = new HandlerRegistry();
  registerWorkBoardHandlers(registry, { db: world.db, config, owner: async () => ({ identityId: 'nobody', isNodeAdmin: false }) as never });
  const server = createFacadeServer({ config, registry, identityResolver: identityOf });
  servers.push(server);
  urls[mode] = (await server.listen()).url;
}
async function call(as: string, path: string, mode: SpaceSessionsMode = 'agents') {
  const response = await fetch(`${urls[mode]!}${path}`, { headers: { authorization: `Bearer ${as}` } });
  const body = await response.json() as { data?: unknown; error?: { code: string; message: string } };
  return { status: response.status, data: body.data, error: body.error };
}
async function get<T>(as: string, path: string): Promise<T> {
  const answer = await call(as, path);
  expect(answer.error, `${as} ${path}`).toBeUndefined();
  return answer.data as T;
}
const boardPath = (space: SpaceName) => `/v2/spaces/${world.spaces[space]}/execution/board`;
const listPath = (space: SpaceName) => `/v2/spaces/${world.spaces[space]}/tracking/pr`;
const board = (as = 'mia', space: SpaceName = 'A') => get<AgentsBoard>(as, boardPath(space));
const pulls = (as = 'mia', space: SpaceName = 'A') => get<PullRequestList>(as, listPath(space));
const page = (id: string, as = 'mia') => get<PullRequestPage>(as, `/v2/tracking/pr/${id}`);

beforeAll(async () => {
  world = await TelemetryWorld.create('work_board');
  await serve('agents');
  await serve('enforce');
});
afterAll(async () => {
  for (const server of servers) await server.close();
  await world?.destroy();
});
/** Each test has the board to itself. */
beforeEach(() => world.raw(async (c) => {
  for (const table of ['attention_requests', 'pending_session_nudges', 'pr_check_facts', 'pr_review_thread_facts', 'activity', 'workspace_events', 'session_handoffs',
    'edges', 'forms', 'tasks', 'commits', 'worktrees', 'pull_requests', 'work_sessions', 'project_projection_details']) await c.query(`delete from public.${table}`);
  await c.query(`delete from public.entities where kind not in ('member', 'team_member')`);
}));

/* ----------------------------------------------------------------- fixtures */

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
/** "Since 16 Dec" is all of that day. */
const startOfDay = (readAt: string, daysBefore: number) => `${new Date(Date.parse(readAt) - daysBefore * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
const standing = (s: BoardSession | undefined) => standingOf(s!, Date.now());
const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
const OLD_HEAD = 'a4471be1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';

/** A session as tm8 leaves it: every change of it moves its activity. */
async function session(space: SpaceName, facts: SessionFacts = {}): Promise<string> {
  const id = await world.session(space, { startedAt: ago(2), ...facts });
  await world.raw((c) => c.query('update public.entities set activity_at = coalesce($2, now()) where id = $1', [id, facts.exitedAt ?? null]));
  return id;
}
const ended = (space: SpaceName, hoursAgo: number, facts: SessionFacts = {}) =>
  session(space, { startedAt: ago(hoursAgo + 1), exitedAt: ago(hoursAgo), endedKind: 'exited_clean', outcome: 'completed', status: 'exited', ...facts });
const task = (space: SpaceName, title: string, status = 'working') => world.raw(async (c) => {
  const id = await world.entity(c, space, 'task');
  await c.query('insert into public.tasks(entity_id, title, work_status) values ($1, $2, $3)', [id, title, status]);
  return id;
});
const link = (space: SpaceName, type: string, from: string, to: string, props: unknown = {}) => world.raw((c) => world.edge(c, space, type, from, to, props));
const handOver = (space: SpaceName, taskId: string, sessionId: string, from: SpaceName = space) => world.raw((c) => c.query(
  `insert into public.session_handoffs(handoff_id, source_entity_id, target_work_session_id, delivery_status, record_status, request_hash, source_snapshot, envelope_hash,
     identity_id, request_id, author_id, source_space_id, resolved_content_version)
   values ($1, $2, $3, 'delivered', 'recorded', 'h', '{}', 'h', $4, 'r', $5, $6, 1)`,
  [randomUUID(), taskId, sessionId, world.identity(space === 'A' ? 'mia' : 'bo'), world.members[space === 'A' ? 'miaA' : 'boB'], world.spaces[from]]));
interface PullFacts { number?: number; state?: string; title?: string; head?: string | null; ci?: string | null; mergeable?: string | null; updated?: Date; polled?: Date | null; fetched?: null; pollError?: string; branch?: string; by?: string }
let numbers = 0;
const pull = async (space: SpaceName, facts: PullFacts = {}) => {
  const id = await world.raw(async (c) => {
    const one = await world.entity(c, space, 'pull_request');
    const number = facts.number ?? (numbers += 1);
    const polled = facts.polled === undefined ? ago(0.1) : facts.polled;
    await c.query(
      `insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state, head_sha, head_ref, base_ref, ci_status, mergeable_state, fetched_at, last_polled_at, last_poll_error, created_at, updated_at)
       values ($1, $2, $3, 'octo/widgets', $4, $5, $6, $7, $8, 'main', $9, $10, $11, $12, $13, $14, $14)`,
      [one, world.spaces[space], `https://github.com/octo/widgets/pull/${number}`, number, facts.title ?? `Change ${number}`, facts.state ?? 'open',
        facts.head === undefined ? HEAD : facts.head, facts.branch ?? null, facts.ci ?? null, facts.mergeable ?? null, facts.fetched === null ? null : polled, polled,
        facts.pollError ?? null, facts.updated ?? ago(1)]);
    if (facts.by) await world.edge(c, space, 'authored_from', one, facts.by);
    return one;
  });
  if (facts.state === 'merged' || facts.state === 'closed') await logged(space, id, facts.state, facts.updated ?? ago(1));
  return id;
};
/** Linked by its address, and GitHub never showed it to tm8. */
const NEVER_READ = { head: null, fetched: null, pollError: 'not_found: 404' } as const;
let events = 0;
/** What the log keeps when a pull request changes its state (082). */
const logged = (space: SpaceName, pullId: string, state: string, at: Date) => world.raw((c) => c.query(
  `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids) values ($1, $2, 'git.pr_state_changed', $3, $4, array[$5::uuid])`,
  [world.spaces[space], (events += 1), JSON.stringify({ state }), at, pullId]));
/** GitHub merges or closes it, now. */
const settle = async (space: SpaceName, pullId: string, state: 'merged' | 'closed') => {
  await world.raw((c) => c.query('update public.pull_requests set state = $2, updated_at = now() where entity_id = $1', [pullId, state]));
  await logged(space, pullId, state, new Date());
};
/** A folder with a branch in it, where a session works. */
const worksOn = (space: SpaceName, sessionId: string, branch: string) => world.raw(async (c) => {
  const [lane, folder] = [await world.entity(c, space, 'worktree'), randomUUID()];
  await c.query(`insert into public.projects(id, name, working_dir) values ($1, 'Shop', $2)`, [folder, `/tmp/${folder}`]);
  await c.query(`insert into public.worktrees(entity_id, project_id, path, branch, base_ref, base_commit_oid, status, space_id) values ($1, $2, $3, $4, 'main', $5, 'active', $6)`,
    [lane, folder, `/tmp/wt/${lane}`, branch, 'a'.repeat(40), world.spaces[space]]);
  await world.edge(c, space, 'in_worktree', sessionId, lane);
});
/** A commit a session made. */
const made = (space: SpaceName, sessionId: string, sha: string) => world.raw(async (c) => {
  const id = await world.entity(c, space, 'commit');
  await c.query(`insert into public.commits(entity_id, space_id, url, repo, sha, message) values ($1, $2, 'https://example.test', 'octo/widgets', $3, 'A commit')`, [id, world.spaces[space], sha]);
  await world.edge(c, space, 'authored_from', id, sessionId);
});
const check = (space: SpaceName, pullId: string, name: string, conclusion: string | null, head = HEAD) => world.raw((c) => c.query(
  `insert into public.pr_check_facts(space_id, pr_entity_id, head_sha, check_name, status, conclusion, details_url, started_at, completed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [world.spaces[space], pullId, head, name, conclusion ? 'completed' : 'in_progress', conclusion, `https://github.com/octo/widgets/runs/${name}`, ago(1), conclusion ? ago(0.5) : null]));
const request = (space: SpaceName, on: string, reason: string, over: { from?: string; to?: string; level?: string; type?: string; status?: string; signal?: string; hoursAgo?: number } = {}) =>
  world.raw(async (c) => (await c.query(
    `insert into public.attention_requests(space_id, entity_id, reason, points, status, requested_by, source_session_id, origin, signal_key, assignee_id, action_type, level, created_at)
     values ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [world.spaces[space], on, reason, over.status ?? 'open', world.teammates[space], over.from ?? null, over.signal ? 'system' : 'agent', over.signal ?? null, over.to ?? null,
      over.type ?? 'decide', over.level ?? 'normal', ago(over.hoursAgo ?? 1)])).rows[0].id as string);

/** `n` ids that nothing else has, and their numbers. */
const numbered = (n: number) => `select md5('numbered ' || g)::uuid as id, g from generate_series(${n}, ${n * 2}) g`;

/* --------------------------------------------------------------- who may read */

describe('a member reads their own Space, and no other', () => {
  it('the board and the list of pull requests', async () => {
    for (const path of [boardPath, listPath]) {
      for (const as of ['mia', 'mia/A', 'mia/A/agent', 'olu', 'ada/A']) expect((await call(as, path('A'))).status, as).toBe(200);
      // By its id, from a session in their own Space, and as someone in no Space.
      for (const as of ['bo', 'bo/B', 'sam']) expect((await call(as, path('A'))).status, as).toBe(403);
      for (const as of ['mia', 'mia/A', 'ada', 'ada/A']) expect((await call(as, path('B'))).status, as).toBe(403);
      // Mia is in A, and this session is not.
      expect((await call('mia/B', path('A'))).status).toBe(403);
      // With TM8_SPACE_SESSIONS=enforce: from inside the Space, and not from the gate.
      expect((await call('mia/A', path('A'), 'enforce')).status).toBe(200);
      expect((await call('mia/A', path('B'), 'enforce')).status).toBe(403);
      expect((await call('mia', path('A'), 'enforce')).status).toBe(403);
    }
  });

  it('one pull request: one of another Space is not there', async () => {
    const [mine, theirs] = [await pull('A'), await pull('B')];
    expect((await call('mia', `/v2/tracking/pr/${mine}`)).status).toBe(200);
    for (const as of ['mia', 'ada', 'sam', 'mia/A']) expect((await call(as, `/v2/tracking/pr/${theirs}`)).status, as).toBe(404);
    expect((await call('mia/B', `/v2/tracking/pr/${mine}`)).status, 'a session in another Space').toBe(404);
    expect((await call('mia', `/v2/tracking/pr/${randomUUID()}`)).status, 'and nor is one that never was').toBe(404);
    expect((await call('mia/A', `/v2/tracking/pr/${mine}`, 'enforce')).status).toBe(200);
  });

  it('nothing of another Space stands in an answer, not even a task that was handed over from there', async () => {
    const [here, there] = [await session('A', { title: 'Here' }), await session('B', { title: 'Secret work' })];
    await handOver('A', await task('B', 'Secret task'), here, 'B');
    await pull('B', { title: 'Secret change', by: there });
    await request('B', there, 'A secret question', { from: there });
    const answers = JSON.stringify([await board(), await pulls()]);
    expect(answers).toContain('Here');
    expect(answers).not.toContain('ecret');
    expect((await board()).sessions[0]).toMatchObject({ task: null, tasks: 0 });
  });

  it('names a project only where the reader can open it', async () => {
    const add = (visibility: string) => world.raw(async (c) => {
      const [id, folder] = [await world.entity(c, 'A', 'project'), randomUUID()];
      await c.query('update public.entities set visibility = $2 where id = $1', [id, visibility]);
      await c.query(`insert into public.projects(id, name, working_dir) values ($1, 'Shop', $2)`, [folder, `/tmp/${folder}`]);
      await c.query(`insert into public.project_projection_details(entity_id, project_id, name) values ($1, $2, 'Shop')`, [id, folder]);
      return id;
    });
    const [open, closed] = [await add('space'), await add('restricted')];
    await session('A', { title: 'One', projectEntityId: open });
    await session('A', { title: 'Two', projectEntityId: closed });
    expect(Object.fromEntries((await board()).sessions.map((s) => [s.title, s.project]))).toEqual({ One: { id: open, title: 'Shop' }, Two: null });
  });
});

/* ------------------------------------------------------------------- the board */

describe('the agents board', () => {
  it('has every session that runs, those that ended lately, and those with an open pull request, however old', async () => {
    const names = { running: await session('A', { title: 'Runs', startedAt: ago(900) }), quiet: await session('A', { title: 'Quiet', status: 'idle' }),
      lately: await ended('A', 24, { title: 'Ended lately' }), waiting: await ended('A', 24 * 40, { title: 'Old, with a pull request' }) };
    await ended('A', 24 * 8, { title: 'Ended long ago' });
    await ended('A', 24 * 40, { title: 'Old, and merged' }).then((by) => pull('A', { state: 'merged', by, updated: ago(24 * 39) }));
    await pull('A', { by: names.waiting });
    // A login window, a shell and a tool run are no agents at work. What was deleted is gone.
    for (const kind of ['shell', 'credential']) await session('A', { title: kind, kind });
    const gone = await session('A', { title: 'Deleted' });
    await world.raw((c) => c.query('update public.entities set deleted_at = now() where id = $1', [gone]));

    const answer = await board();
    expect(new Set(answer.sessions.map((s) => s.title))).toEqual(new Set(['Runs', 'Quiet', 'Ended lately', 'Old, with a pull request']));
    expect([answer.ended, answer.total]).toEqual([1, 4]);
    expect(answer.spaceId).toBe(world.spaces.A);
    expect(answer.since).toBe(startOfDay(answer.readAt, 7));
    // The last to start comes first.
    expect(answer.sessions.map((s) => s.title)[0]).toBe('Quiet');
  });

  it('gives a session its teammate, model, task, how long it runs, and nothing about what it does', async () => {
    const id = await session('A', { title: 'Draw the map', startedAt: ago(3), status: 'idle' });
    const [before, now, next] = [await task('A', 'Finished before', 'done'), await task('A', 'The map'), await task('A', 'Not begun', 'open')];
    await link('A', 'working_on', id, before, { endedAt: ago(1).toISOString() });
    await link('A', 'working_on', id, now);
    await handOver('A', next, id);
    const [s] = (await board()).sessions;
    expect(s).toMatchObject({
      id, title: 'Draw the map', teammate: { id: world.teammates.A, title: 'Helper' }, model: 'claude-opus-5-5', agentTool: 'claude-code', project: null,
      status: 'idle', outcome: 'open', endedKind: null, endedAt: null, task: { id: now, title: 'The map', status: 'working' }, tasks: 3, ask: null, asks: 0, pullRequests: [], pulls: 0,
    });
    expect(Date.parse(s!.startedAt)).toBeCloseTo(ago(3).getTime(), -4);
    expect(standing(s).why).toBe('Its process runs. No agent tool tells tm8 what it is doing at this moment.');
    // What it was given counts before what it worked on.
    await world.raw((c) => c.query(`delete from public.edges where dst_id = $1`, [now]));
    expect((await board()).sessions[0]!.task!.title).toBe('Not begun');
  });

  it('a session without a name, a teammate or a model says so with null', async () => {
    await session('A', { title: ' ', teammateId: null, model: null });
    expect((await board()).sessions[0]).toMatchObject({ title: null, teammate: null, model: null, task: null });
  });

  it('says what a session asks and of whom, the reader first, and leaves out what wants no answer', async () => {
    const id = await session('A', { title: 'Asks' });
    const [mia, olu] = [world.members['miaA']!, world.members['oluA']!];
    await request('A', id, 'Asked of Olu', { from: id, to: olu, hoursAgo: 5 });
    await request('A', id, 'Asked of Mia', { from: id, to: mia, hoursAgo: 2 });
    await request('A', id, 'Only a note', { from: id, to: mia, level: 'fyi' });
    await request('A', id, 'Only a note too', { from: id, to: mia, type: 'fyi' });
    await request('A', id, 'Answered', { from: id, to: mia, status: 'resolved' });
    const asked = async (as: string) => { const [s] = (await board(as)).sessions; return [s!.ask!.words, s!.ask!.person!.id, s!.asks]; };
    expect(await asked('mia')).toEqual(['Asked of Mia', mia, 2]);
    expect(await asked('olu')).toEqual(['Asked of Olu', olu, 2]);
    // To somebody who was not asked, the oldest.
    expect(await asked('ada')).toEqual(['Asked of Olu', olu, 2]);
    expect(standing((await board()).sessions[0])).toMatchObject({ lane: 'person', word: 'Waits for a person' });
  });

  it('a question comes before a request to merge, and the column is the same for every reader', async () => {
    const id = await session('A', { title: 'Asks twice' });
    const [mia, olu] = [world.members['miaA']!, world.members['oluA']!];
    await request('A', await pull('A', { ci: 'passing', mergeable: 'clean', by: id }), 'Merge octo/widgets#1?', { from: id, to: mia, signal: `merge:${mia}`, type: 'approve', hoursAgo: 3 });
    const seen = async (as: string) => { const [s] = (await board(as)).sessions; return [standing(s).lane, s!.ask!.words, s!.asks]; };
    for (const as of ['mia', 'olu', 'ada']) expect(await seen(as), as).toEqual(['ready', 'Merge octo/widgets#1?', 1]);
    await request('A', id, 'May I drop the old table?', { from: id, to: olu, hoursAgo: 1 });
    for (const as of ['mia', 'olu', 'ada']) expect(await seen(as), as).toEqual(['person', 'May I drop the old table?', 2]);
  });

  it('says an agent is on a failed check when tm8 sends the check to it: its process runs, its work may be done', async () => {
    const id = await session('A', { title: 'Done, and still open', status: 'idle', outcome: 'completed' });
    const red = await pull('A', { ci: 'failing', by: id });
    await world.raw((c) => c.query(`insert into public.pending_session_nudges(space_id, pr_entity_id, loop_kind, scope_key, head_sha, payload, status) values ($1, $2, 'ci_failure', 'tests', $3, '{"name":"tests"}', 'pending')`, [world.spaces.A, red, HEAD]));
    const { pending } = await world.as('mia', 'A', (q) => q.rpc<{ pending: { owningSessionId: string }[] }>('public.claim_pending_nudges', [20, 48]));
    expect(pending.map((p) => p.owningSessionId)).toEqual([id]);
    expect(standing((await board()).sessions[0])).toMatchObject({ lane: 'running', word: 'Finished' });
    expect((await page(red)).pullRequest.session).toMatchObject({ id, running: true, endedAt: null });
    expect((await pulls()).open[0]!.session).toMatchObject({ running: true });
  });

  it('a pull request that tm8 never read is not open: it keeps no session here, and the card of its session still has it', async () => {
    const [old, now] = [await ended('A', 24 * 40, { title: 'Old' }), await session('A', { title: 'Now' })];
    await pull('A', { by: old, ...NEVER_READ });
    const linked = await pull('A', { by: now, ...NEVER_READ });
    const answer = await board();
    expect(answer.sessions.map((s) => s.title)).toEqual(['Now']);
    expect(answer.sessions[0]).toMatchObject({ pulls: 1, pullRequests: [{ id: linked, fetchedAt: null, problem: 'not_found' }] });
    expect(standing(answer.sessions[0]).lane).toBe('running');
  });

  it('knows the form a session made, a request that stands on the session, and a request to merge', async () => {
    const [asksByForm, stoodOn, merges] = [await session('A', { title: 'Form' }), await session('A', { title: 'Stood on' }), await session('A', { title: 'Merges' })];
    const form = await world.raw(async (c) => {
      const id = await world.entity(c, 'A', 'form');
      await c.query(`insert into public.forms(entity_id, title, status) values ($1, 'Which colour?', 'open')`, [id]);
      await world.edge(c, 'A', 'authored_from', id, asksByForm);
      return id;
    });
    await request('A', form, 'Form: Which colour?', { signal: `form:${form}` });
    await request('A', stoodOn, 'Look at this one');
    const ready = await pull('A', { ci: 'passing', by: merges });
    await request('A', ready, 'Merge octo/widgets#1 at commit 5e0b3aa? Only a person can.', { from: merges, signal: `merge:${world.members['miaA']}`, type: 'approve' });
    const by = Object.fromEntries((await board()).sessions.map((s) => [s.title, s]));
    expect(by['Form']!.ask).toMatchObject({ entityId: form, entityKind: 'form', words: 'Form: Which colour?', person: null, toMerge: false });
    expect(by['Stood on']!.ask).toMatchObject({ entityId: stoodOn, entityKind: 'work_session' });
    expect(by['Merges']!.ask).toMatchObject({ entityId: ready, entityKind: 'pull_request', toMerge: true });
    expect(standing(by['Merges']).lane).toBe('ready');
  });

  it('finds the pull request of a session by who made it and by its branch, and counts the checks of its newest commit only', async () => {
    const [maker, branch] = [await session('A', { title: 'Made it' }), await session('A', { title: 'On the branch' })];
    const mine = await pull('A', { ci: 'failing', mergeable: 'blocked', by: maker });
    for (const [name, conclusion] of [['build', 'success'], ['lint', 'skipped'], ['test', 'failure'], ['stopped', 'cancelled'], ['e2e', null]] as const) await check('A', mine, name, conclusion);
    await check('A', mine, 'from before', 'failure', OLD_HEAD);
    await worksOn('A', branch, 'the-branch');
    const theirs = await pull('A', { branch: 'the-branch' });
    const by = Object.fromEntries((await board()).sessions.map((s) => [s.title, s]));
    expect(by['Made it']).toMatchObject({ pulls: 1, pullRequests: [{ id: mine, repository: 'octo/widgets', state: 'open', headSha: HEAD, ciStatus: 'failing', mergeState: 'clean',
      heldByGitHub: 'blocked', checks: { passed: 2, failed: 2, running: 1 }, openThreads: 0, followed: false, problem: null }] });
    expect(by['On the branch']!.pullRequests).toMatchObject([{ id: theirs, headRef: 'the-branch', ciStatus: null, checks: { passed: 0, failed: 0, running: 0 } }]);
  });

  it('keeps with a session what was merged, also when only a branch or a commit leads to it', async () => {
    const cutOff = { exitedAt: ago(20), endedKind: 'server_restart', status: 'failed' };
    const [byBranch, byCommit] = [await session('A', { title: 'By its branch', ...cutOff }), await session('A', { title: 'By its commit', ...cutOff })];
    await worksOn('A', byBranch, 'the-branch');
    await made('A', byCommit, OLD_HEAD);
    const all = [await pull('A', { branch: 'the-branch', ci: 'pending' }), await pull('A', { head: OLD_HEAD, ci: 'pending' })];
    const lanes = async () => (await board()).sessions.map((s) => [s.title, s.pulls, standing(s).lane]).sort();
    expect(await lanes()).toEqual([['By its branch', 1, 'review'], ['By its commit', 1, 'review']]);
    for (const id of all) await settle('A', id, 'merged');
    // Their work was cut off and is merged. It needs nobody.
    expect(await lanes()).toEqual([['By its branch', 1, 'ended'], ['By its commit', 1, 'ended']]);
  });

  it('keeps what a finished session merged lately beside it, after what is still open', async () => {
    const by = await ended('A', 3);
    const [merged, open] = [await pull('A', { state: 'merged', by, updated: ago(2) }), await pull('A', { by, updated: ago(90) })];
    expect((await board()).sessions[0]!.pullRequests.map((p) => p.id)).toEqual([open, merged]);
  });

  it('is bounded, and says how many there are', async () => {
    const busy = await session('A', { title: 'Busy' });
    for (let i = 0; i < BOARD_PULLS_MAX + 2; i += 1) await pull('A', { by: busy });
    await world.raw(async (c) => {
      const many = `select md5('many ' || g)::uuid as id, now() - make_interval(mins => g::integer) as at from generate_series(1, ${BOARD_ENDED_MAX + 5}) g`;
      await c.query(`insert into public.entities(id, space_id, kind, position, created_by, activity_at) select id, $1, 'work_session', 0, $2, at from (${many}) m`, [world.spaces.A, world.members['miaA']]);
      await c.query(`insert into public.work_sessions(entity_id, title, session_kind, status, outcome, outcome_at, outcome_source, ended_kind, started_at, exited_at, credential_binding, workdir_mode)
        select id, 'One of many', 'agent', 'exited', 'completed', at, 'self', 'exited_clean', at, at, 'legacy', 'scratch' from (${many}) m`);
    });
    const answer = await board();
    expect(answer.ended).toBe(BOARD_ENDED_MAX + 5);
    expect(answer.sessions.filter((s) => s.title === 'One of many')).toHaveLength(BOARD_ENDED_MAX);
    // The oldest five are the ones that are left out.
    expect(answer.sessions.every((s) => s.endedAt === null || Date.now() - Date.parse(s.endedAt) < (BOARD_ENDED_MAX + 1) * 60_000)).toBe(true);
    const one = answer.sessions.find((s) => s.title === 'Busy')!;
    expect([one.pullRequests.length, one.pulls]).toEqual([BOARD_PULLS_MAX, BOARD_PULLS_MAX + 2]);
    expect(answer.total).toBe(BOARD_ENDED_MAX + 1);
  });

  it('has two hundred sessions at most, the last to start, and says how many belong here', async () => {
    await world.raw(async (c) => {
      const many = `select md5('runs ' || g)::uuid as id, now() - make_interval(mins => g::integer) as at from generate_series(1, ${BOARD_SESSIONS_MAX + 5}) g`;
      await c.query(`insert into public.entities(id, space_id, kind, position, created_by) select id, $1, 'work_session', 0, $2 from (${many}) m`, [world.spaces.A, world.members['miaA']]);
      await c.query(`insert into public.work_sessions(entity_id, title, session_kind, status, started_at, credential_binding, workdir_mode)
        select id, 'One of many', 'agent', 'running', at, 'legacy', 'scratch' from (${many}) m`);
    });
    const answer = await board();
    expect([answer.sessions.length, answer.total]).toEqual([BOARD_SESSIONS_MAX, BOARD_SESSIONS_MAX + 5]);
    const starts = answer.sessions.map((s) => Date.parse(s.startedAt));
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    expect(Date.now() - starts.at(-1)!).toBeLessThan((BOARD_SESSIONS_MAX + 1) * 60_000);
  });

  // As in real life: each commit and each worktree leads to a session, or Postgres never comes to look at them, and the
  // worktrees are of many projects, or the index they have on project and branch is good enough.
  it.each([
    ['commits', (from: string, space: string, one: string) => `
      insert into public.commits(entity_id, space_id, url, repo, sha) select id, '${space}', 'https://example.test', 'octo/widgets', md5(g::text) || '00000000' from ${from};
      insert into public.edges(space_id, src_id, dst_id, type, created_by) select '${space}', id, '${one}', 'authored_from', '${one}' from ${from}`],
    ['worktrees', (from: string, space: string, one: string) => `
      insert into public.worktrees(entity_id, space_id, project_id, path, branch, base_ref, base_commit_oid) select id, '${space}', md5('project ' || g % 40)::uuid, '/tmp/' || g, 'other-' || g, 'main', repeat('a', 40) from ${from};
      insert into public.edges(space_id, src_id, dst_id, type, created_by) select '${space}', '${one}', id, 'in_worktree', '${one}' from ${from}`],
  ] as const)('reads no more in a Space with thousands of %s', async (table, insert) => {
    const some = 30;
    for (let i = 0; i < some; i += 1) await pull('A', { branch: `work-${i}` });
    const one = await session('A');
    await world.raw((c) => c.query(`insert into public.projects(id, name, working_dir) select md5('project ' || g)::uuid, 'P' || g, '/tmp/p' || g from generate_series(0, 39) g on conflict do nothing`));
    // The pages the read touches. The first time also counts how it is planned.
    const touched = () => world.as('mia', undefined, async (q) => {
      let pages = 0;
      for (let turn = 0; turn < 2; turn += 1) {
        const [row] = await q.query<{ 'QUERY PLAN': [{ Plan: Record<string, number> }] }>(
          'explain (analyze, buffers, format json) select public.read_agents_board($1, $2, 200, 100, 10)', [world.spaces.A, ago(168)]);
        const { Plan } = row!['QUERY PLAN'][0];
        pages = Plan['Shared Hit Blocks']! + Plan['Shared Read Blocks']!;
      }
      return pages;
    });
    // `vacuum`: what the tests before this one deleted is still in the tables, and a table read in full would count it.
    const fill = async (n: number) => {
      await world.raw((c) => c.query(insert(`(${numbered(n)}) x`, world.spaces.A, one)));
      await world.scratch.query(`vacuum (analyze) public.${table}, public.edges, public.pull_requests, public.work_sessions, public.entities`);
    };
    await fill(1);
    const before = await touched();
    await fill(8000);
    // For each pull request a few steps more in a tree (5 pages), and not all commits (178) or every project in turn (117).
    expect(await touched() - before).toBeLessThan(some * 10);
  });
});

/* ----------------------------------------------------------- the pull requests */

describe('the list of pull requests', () => {
  it('has the open ones, newest first, then what closed lately, each with whose it is and what tracks it', async () => {
    const [running, done] = [await session('A', { title: 'Runs' }), await ended('A', 5, { title: 'Done' })];
    const [first, second] = [await pull('A', { number: 11, by: done, updated: ago(50), ci: 'failing' }), await pull('A', { number: 12, by: running, updated: ago(3), state: 'draft' })];
    const [merged, closed, long] = [await pull('A', { number: 13, state: 'merged', updated: ago(30) }), await pull('A', { number: 14, state: 'closed', updated: ago(20) }), await pull('A', { number: 15, state: 'merged', updated: ago(24 * 15) })];
    const never = await pull('A', { number: 16, ...NEVER_READ });
    const [t1, t2] = [await task('A', 'The change', 'in_review'), await task('A', 'Another')];
    await link('A', 'tracks', t1, first);
    await link('A', 'tracks', t2, first);
    const answer = await pulls();
    expect(answer.since).toBe(startOfDay(answer.readAt, 14));
    expect(answer.open.map((p) => p.id)).toEqual([second, first]);
    expect(answer.unread.map((p) => p.id)).toEqual([never]);
    expect(answer.settled.map((p) => p.id)).toEqual([closed, merged]);
    expect(JSON.stringify(answer)).not.toContain(long);
    expect([answer.openTotal, answer.unreadTotal, answer.settledTotal]).toEqual([2, 1, 2]);
    expect(answer.open[1]).toMatchObject({
      session: { id: done, title: 'Done', teammate: { title: 'Helper' }, running: false }, task: { id: t1, title: 'The change', status: 'in_review' }, tasks: 2, followed: true, settledAt: null });
    expect(answer.open[0]).toMatchObject({ session: { id: running, running: true, endedAt: null }, task: null, tasks: 0, followed: false });
    expect(Date.parse(answer.settled[1]!.settledAt!)).toBeCloseTo(ago(30).getTime(), -4);
  });

  it('what closed lately is so by the event log: a new look at an old one does not bring it back', async () => {
    const old = await pull('A', { state: 'merged', updated: ago(24 * 300) });
    const again = await pull('A', { state: 'closed', updated: ago(24 * 20) });
    // As when somebody lets tm8 read the whole Space again (081): each row is written, and nothing has changed.
    await world.as('mia', 'A', (q) => q.rpc('public.apply_pull_request_facts', [old, 'Same title', 'merged', HEAD, null, 'a-branch', 'main', 'clean']));
    expect(await pulls()).toMatchObject({ settled: [], settledTotal: 0 });
    // Closed long ago, opened again, and merged now.
    await logged('A', again, 'open', ago(2));
    await settle('A', again, 'merged');
    expect((await pulls()).settled.map((p) => p.id)).toEqual([again]);
  });

  it('says why tm8 could not read one, in words of its own and not in those of GitHub', async () => {
    const said: Record<string, WorkPullRequest['problem']> = {
      'not_found: 404': 'not_found', 'unauthorized: 403': 'no_access', 'unavailable: Bad Gateway': 'no_answer',
      // The pull request was read, and its checks were not.
      'checks unauthorized: 403': 'no_checks', 'checks not_found: 404': 'no_checks', 'checks unavailable: timeout': 'no_answer',
      // GitHub has no part in these.
      'provider gitlab is not implemented': 'own_error', 'no repo recorded': 'own_error', 'apply failed: deadlock detected': 'own_error',
    };
    const words = Object.keys(said);
    for (const [i, pollError] of words.entries()) await pull('A', { number: 21 + i, pollError });
    const answer = await pulls();
    expect(Object.fromEntries(answer.open.map((p) => [words[p.number - 21], p.problem]))).toEqual(said);
    expect(JSON.stringify(answer)).not.toMatch(/Gateway|gitlab|deadlock/);
  });

  it('keeps GitHub’s own word where it holds a merge back', async () => {
    const held = { clean: null, has_hooks: null, unknown: null, dirty: null, blocked: 'blocked', behind: 'behind', unstable: 'unstable' };
    for (const mergeable of Object.keys(held)) await pull('A', { title: mergeable, ci: 'passing', mergeable });
    expect(Object.fromEntries((await pulls()).open.map((p) => [p.title, p.heldByGitHub]))).toEqual(held);
  });
});

describe('the page of a pull request', () => {
  it('has each check of the newest commit, the worst first, and the comments nobody resolved before the others', async () => {
    const id = await pull('A', { ci: 'failing' });
    for (const [name, conclusion] of [['a build', 'success'], ['tests', 'failure'], ['browser', null], ['lint', 'neutral']] as const) await check('A', id, name, conclusion);
    await check('A', id, 'from before', 'failure', OLD_HEAD);
    await world.raw(async (c) => {
      for (const [key, path, line, resolved] of [['1', 'src/a.ts', 9, true], ['2', 'src/b.ts', 4, false], ['3', null, null, false]] as const) {
        await c.query(`insert into public.pr_review_thread_facts(space_id, pr_entity_id, thread_key, path, line, is_resolved, comment_count, author, body_excerpt) values ($1, $2, $3, $4, $5, $6, 2, 'fern', 'Draw the gap')`,
          [world.spaces.A, id, key, path, line, resolved]);
      }
    });
    const answer = await page(id);
    expect(answer.checks.map((k) => [k.name, k.result, k.conclusion])).toEqual([['tests', 'failed', 'failure'], ['browser', 'running', null], ['a build', 'passed', 'success'], ['lint', 'passed', 'neutral']]);
    expect(answer.checks[0]).toMatchObject({ url: 'https://github.com/octo/widgets/runs/tests' });
    expect(answer.checks[1]!.endedAt).toBeNull();
    expect(answer.threads).toEqual([
      { path: 'src/b.ts', line: 4, author: 'fern', text: 'Draw the gap', comments: 2, resolved: false, outdated: false },
      { path: null, line: null, author: 'fern', text: 'Draw the gap', comments: 2, resolved: false, outdated: false },
      { path: 'src/a.ts', line: 9, author: 'fern', text: 'Draw the gap', comments: 2, resolved: true, outdated: false }]);
    expect(answer.pullRequest).toMatchObject({ openThreads: 2, checks: { passed: 2, failed: 1, running: 1 } });
    expect(answer).toMatchObject({ commit: null, tasks: [], sentBack: [], merge: null });
  });

  it('tells what went back to its agent, what waits for it, and what nobody needed any more', async () => {
    const id = await pull('A');
    const queued = (loop: string, status: string, over: { reason?: string; payload?: object; hoursAgo: number }) => world.raw((c) => c.query(
      `insert into public.pending_session_nudges(space_id, pr_entity_id, loop_kind, scope_key, head_sha, payload, status, detected_at, settled_at, retire_reason) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [world.spaces.A, id, loop, randomUUID(), loop === 'review_thread' ? null : HEAD, JSON.stringify(over.payload ?? {}), status, ago(over.hoursAgo), status === 'pending' ? null : ago(0), over.reason ?? null]));
    await queued('ci_failure', 'delivered', { payload: { name: 'tests' }, hoursAgo: 5 });
    await queued('merge_conflict', 'retired', { reason: 'head_moved', hoursAgo: 4 });
    await queued('review_thread', 'pending', { payload: { path: 'src/b.ts' }, hoursAgo: 3 });
    await queued('ci_failure', 'retired', { payload: { name: 'lint' }, reason: 'a word of tomorrow', hoursAgo: 2 });
    expect((await page(id)).sentBack.map(({ at: _, ...rest }) => rest)).toEqual([
      { what: 'check', name: 'tests', commit: HEAD, state: 'sent', why: null },
      { what: 'conflict', name: null, commit: HEAD, state: 'dropped', why: 'branch_moved' },
      { what: 'comment', name: 'src/b.ts', commit: null, state: 'waiting', why: null },
      { what: 'check', name: 'lint', commit: HEAD, state: 'dropped', why: null }]);
  });

  it('names who merged it in tm8, its newest commit, and every task that tracks it', async () => {
    const by = await session('A', { title: 'Made it' });
    const id = await pull('A', { state: 'merged', by });
    const [t1, t2] = [await task('A', 'One', 'done'), await task('A', 'Two')];
    await link('A', 'tracks', t1, id);
    await link('A', 'tracks', t2, id);
    const commit = await world.raw(async (c) => {
      const entity = await world.entity(c, 'A', 'commit');
      await c.query(`insert into public.commits(entity_id, space_id, url, repo, sha, message, author, committed_at) values ($1, $2, 'https://example.test', 'octo/widgets', $3, 'Draw the map', 'Helper', $4)`,
        [entity, world.spaces.A, HEAD, ago(6)]);
      await c.query(`insert into public.activity(space_id, entity_id, actor_id, verb, summary) values ($1, $2, $3, 'updated', $4)`,
        [world.spaces.A, id, world.members['miaA'], JSON.stringify({ kind: 'pull_request', change: 'merged', commit: HEAD, mergeCommit: OLD_HEAD })]);
      return entity;
    });
    const answer = await page(id);
    expect(answer.merge).toMatchObject({ by: { id: world.members['miaA'] }, commit: HEAD, mergeCommit: OLD_HEAD });
    expect(answer.commit).toMatchObject({ id: commit, message: 'Draw the map', author: 'Helper' });
    expect(answer.tasks.map((t) => [t.title, t.status])).toEqual([['One', 'done'], ['Two', 'working']]);
    expect(answer.pullRequest).toMatchObject({ session: { id: by, title: 'Made it' }, tasks: 2 });
  });
});
