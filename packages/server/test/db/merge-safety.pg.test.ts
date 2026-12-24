/**
 * 474, against a real Postgres through the real claim binding, with the real watcher and merge door talking to a GitHub
 * that answers over HTTP.
 *
 *   1. The checks tm8 knows are the head commit's, whoever moves the head and however late a verdict comes.
 *   2. A person's merge is decided on what GitHub says at that moment, and written down from its answer.
 *   3. An agent's merge is a question to its person: one open `approve` request for each of them on the pull request,
 *      about the commit its button is for, gone when it is merged or closed. However it is put away, the session that
 *      asked hears it, in the words of whoever answered and nobody else's.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { EntityDetail, PullRequestState } from '@tm8/contract';

import { PgDb } from '../../src/db/client.js';
import type { DbClaims } from '../../src/db/types.js';
import { PgEntityProjector } from '../../src/events/projector.js';
import { registerW2EntitiesCommandsTrackingHandlers } from '../../src/facade/handlers/w2/entities-commands-tracking.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { AttentionService } from '../../src/facade/services/attention/attention-service.js';
import { runAttentionDeliveryTick } from '../../src/facade/services/attention/delivery-sweep.js';
import { W2TrackingWriteService } from '../../src/facade/services/w2/tracking-write.js';
import type { RequestContext } from '../../src/http/types.js';
import { GithubWriteClient } from '../../src/tracking/github-write.js';
import { GithubClient } from '../../src/tracking/github.js';
import { runForgeWatchTick } from '../../src/tracking/loops.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

const A = 'a1'.repeat(20);
const B = 'b2'.repeat(20);
/** A commit of its own, for a test that shares no checks with another. */
const newCommit = () => randomBytes(20).toString('hex');

const space = randomUUID(), person = randomUUID(), colleague = randomUUID(), teammate = randomUUID();
const session = randomUUID(), otherSession = randomUUID(), task = randomUUID();
/** Started by the colleague; whoever has the turn, its token acts for that person. */
const colleagueSession = randomUUID();
const personIdentity = `merge-person-${randomUUID()}`, colleagueIdentity = `merge-colleague-${randomUUID()}`;
const strangerIdentity = `merge-stranger-${randomUUID()}`;

let database: W1ScratchDatabase;
let db: PgDb;
const registry = new HandlerRegistry();
let nextNumber = 0;

const byPerson = (): DbClaims => ({ identityId: personIdentity, authKind: 'browser', requestId: randomUUID() });
const byAgent = (over: Partial<DbClaims> = {}): DbClaims => ({
  identityId: personIdentity, authKind: 'agent', actorId: teammate, sessionSpaceId: space, workSessionId: session,
  requestId: randomUUID(), ...over,
});

async function asOwner<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    return (await c.query<T>(sql, params)).rows;
  });
}

/** A pull request a task tracks, as `tm8 task link-pr` leaves it: nothing read yet. */
async function pullRequest(): Promise<{ id: string; number: number }> {
  const id = randomUUID();
  const number = (nextNumber += 1);
  await asOwner(`insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'pull_request',0,$3)`, [id, space, person]);
  await asOwner(
    `insert into public.pull_requests(entity_id,space_id,url,repo,number)
     values($1,$2,'https://github.com/octo/widgets/pull/'||$3::text,'octo/widgets',$3::int)`, [id, space, number]);
  await asOwner(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'tracks',$4)`, [space, task, id, person]);
  return { id, number };
}

const readHead = (id: string, sha: string, state = 'open') =>
  db.rpc(byPerson(), 'public.apply_pull_request_facts', [id, null, state, sha, null, null, null, 'clean']);

interface Check { id: number; name: string; status: string; conclusion: string | null }
let nextCheck = 0;
const check = (conclusion: string | null, name = 'build'): Check =>
  ({ id: (nextCheck += 1), name, status: conclusion === null ? 'in_progress' : 'completed', conclusion });
const passed = () => [check('success')];
const failed = () => [check('failure')];

/** octo/widgets on GitHub: where each branch is, what each commit's checks say, and a merge of the head commit only. */
const github = {
  heads: new Map<number, string>(),
  merged: [] as { number: number; sha: string }[],
  checks: new Map<string, Check[]>(),
  /** GitHub Actions' workflow runs on a commit, as [status, how it ended]. */
  workflows: new Map<string, [string, string | null][]>(),
  /** Happens while a commit's checks are being read: the moment another job, or an agent, can move the head. */
  whileReadingChecks: null as null | (() => Promise<unknown>),
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const answer = (body: unknown, status = 200) => {
      const text = JSON.stringify(body);
      const etag = `W/"${createHash('sha1').update(text).digest('hex')}"`;
      return new Headers(init?.headers).get('if-none-match') === etag
        ? new Response(null, { status: 304 }) : new Response(text, { status, headers: { etag } });
    };
    if (path === '/graphql') return answer({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } });
    const pull = /^\/repos\/octo\/widgets\/pulls\/(\d+)(\/merge)?$/.exec(path);
    if (pull) {
      const number = Number(pull[1]);
      const sha = github.heads.get(number);
      if (sha === undefined) return answer({ message: 'Not Found' }, 404);
      if (pull[2] === undefined) return answer({ title: 'Widgets', state: 'open', head: { sha, ref: 'feat' }, base: { ref: 'main' }, mergeable_state: 'clean' });
      if ((JSON.parse(String(init!.body)) as { sha: string }).sha !== sha) return answer({ message: 'Head branch was modified.' }, 409);
      github.merged.push({ number, sha });
      return answer({ merged: true, sha: MERGE_COMMIT, message: 'Pull Request successfully merged' });
    }
    const commit = /^\/repos\/octo\/widgets\/commits\/([0-9a-f]{40})\/(check-runs|check-suites|status)$/.exec(path);
    if (commit === null) return answer({ message: 'Not Found' }, 404);
    if (commit[2] === 'status') return answer({ state: 'pending', total_count: 0 });
    if (commit[2] === 'check-suites') {
      const check_suites = (github.workflows.get(commit[1]!) ?? []).map(([status, conclusion]) => ({ status, conclusion }));
      return answer({ total_count: check_suites.length, check_suites });
    }
    const check_runs = github.checks.get(commit[1]!) ?? [];
    const read = answer({ total_count: check_runs.length, check_runs });
    await github.whileReadingChecks?.();
    return read;
  }) as typeof fetch,
};
const MERGE_COMMIT = 'f'.repeat(40);

/** One tick of the real watcher in which only this pull request is due. */
async function watch(id: string) {
  await asOwner(`update public.pull_requests set last_polled_at = case when entity_id = $1 then null else now() + interval '1 day' end`, [id]);
  await runForgeWatchTick({
    db, client: new GithubClient({ token: 't', fetchImpl: github.fetch }), minAgeSeconds: 0,
    claims: async () => ({ identityId: personIdentity, nodeAdmin: false, requestId: 'watch', backgroundJob: 'tracking.forge-watcher' }),
  });
}

/** A pull request GitHub has at `sha`, read once. */
async function opened(sha = newCommit(), checks = passed()) {
  const pr = await pullRequest();
  github.heads.set(pr.number, sha);
  github.checks.set(sha, checks);
  await watch(pr.id);
  return { ...pr, sha };
}

/** An agent session edits the pull request by hand (`tm8 entity update`), naming another commit. */
async function writeHead(id: string, sha: string) {
  const [{ version }] = await asOwner<{ version: number }>('select version from public.entities where id = $1', [id]) as [{ version: number }];
  await db.rpc(byAgent(), 'public.update_pull_request_entity', [id, version, null, null, null, null, sha, randomUUID()]);
}

const checksOf = async (id: string) =>
  (await asOwner<{ ci_status: string | null }>('select ci_status from public.pull_requests where entity_id = $1', [id]))[0]!.ci_status;

const requestsOn = (id: string) =>
  asOwner<{ id: string; status: string; reason: string; action_type: string; level: string; origin: string;
    assignee_id: string; requested_by: string; source_session_id: string | null }>(
    `select id::text, status, reason, action_type, level, origin, assignee_id::text, requested_by::text, source_session_id::text
       from public.attention_requests where entity_id = $1 order by created_at, id`, [id]);

const openOn = async (id: string) => (await requestsOn(id)).filter((r) => r.status === 'open');

const ask = (id: string, commit: string | null, claims = byAgent(), from: string | null = session) =>
  db.rpc<{ requestId: string; created: boolean; commit: string | null }>(claims, 'public.request_pull_request_merge', [id, commit, from]);
/** The colleague's turn. */
const forColleague = (over: Partial<DbClaims> = {}) => byAgent({ identityId: colleagueIdentity, ...over });

const deps = () => ({
  db, config: { dataDir: '/nonexistent' } as never, owner: async () => ({ identityId: personIdentity }) as never,
});

const contextOf = (id: string, who: Record<string, unknown>, body: Record<string, unknown> = {}) => ({
  params: { id }, query: new URLSearchParams(), headers: {}, requestId: randomUUID(),
  body: { clientMutationId: randomUUID(), ...body },
  identity: { kind: 'bearer', identityId: personIdentity, sessionSpaceId: space, ...who },
}) as unknown as RequestContext;

/** One operation as the HTTP frame dispatches it: the registry's guards, then the handler. */
const call = async <T>(op: 'entities.get' | 'tracking.pr.merge', id: string, who: Record<string, unknown>) =>
  await registry.get(op)!(contextOf(id, who)) as T;

const reasonOf = (p: Promise<unknown>) =>
  p.then(() => null, (e: { details?: { reason?: string } }) => e.details?.reason ?? String(e));

const codeOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? String(e));

/** From before 474, both reading "passing": one moved on to a commit without checks, one is still at the commit tm8 read. */
let movedBefore: string, stillBefore: string;

beforeAll(async () => {
  const files = migrationFiles();
  const at = files.indexOf('474_merge_safety.sql');
  database = await createW1ScratchDatabase('merge_safety');
  database.apply(files.slice(0, at));
  db = new PgDb({ databaseUrl: database.url, max: 4 });
  registerW2EntitiesCommandsTrackingHandlers(registry, deps());
  await database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    await c.query('insert into public.user_profiles(identity_id,display_name) values($1,$1),($2,$2),($3,$3)',
      [personIdentity, colleagueIdentity, strangerIdentity]);
    await c.query("insert into public.spaces(id,name,created_by_identity) values($1,'Merging',$2)", [space, personIdentity]);
    await c.query(
      `insert into public.entities(id,space_id,kind,position,created_by) values
         ($1,$6,'member',0,$1),($2,$6,'member',1,$2),($3,$6,'team_member',0,$1),
         ($4,$6,'work_session',0,$1),($5,$6,'work_session',1,$1),($8,$6,'work_session',2,$2),($7,$6,'task',0,$1)`,
      [person, colleague, teammate, session, otherSession, space, task, colleagueSession]);
    await c.query(
      `insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$3,$4,'owner','Person'),($2,$3,$5,'member','Colleague')`,
      [person, colleague, space, personIdentity, colleagueIdentity]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Builder','worker','x')", [teammate, person]);
    await c.query("insert into public.work_sessions(entity_id,title,status) values($1,'Build','running'),($2,'Review','running'),($3,'Shared','running')",
      [session, otherSession, colleagueSession]);
    await c.query("insert into public.tasks(entity_id,title,work_status) values($1,'Ship it','open')", [task]);
  });
  [movedBefore, stillBefore] = await Promise.all([pullRequest(), pullRequest()]).then((rows) => rows.map((r) => r.id)) as [string, string];
  // As the jobs did it: the head, its check runs, then a verdict that did not say which commit it was about.
  for (const id of [movedBefore, stillBefore]) {
    await readHead(id, A);
    await db.rpc(byPerson(), 'public.apply_pr_check_facts', [id, A, JSON.stringify(passed())]);
    await db.rpc(byPerson(), 'public.apply_pull_request_facts', [id, null, null, null, 'passing', null, null, null]);
  }
  await readHead(movedBefore, B);
  await db.rpc(byPerson(), 'public.apply_pr_check_facts', [movedBefore, B, '[]']);
  expect([await checksOf(movedBefore), await checksOf(stillBefore)]).toEqual(['passing', 'passing']);
  database.apply(files.slice(at));
});

afterAll(async () => {
  await db?.end();
  await database?.destroy();
});

describe('the checks tm8 knows are the head commit\'s', () => {
  afterEach(() => { github.whileReadingChecks = null; });
  const once = (move: () => Promise<unknown>) => {
    github.whileReadingChecks = async () => { github.whileReadingChecks = null; await move(); };
  };
  const headOf = async (id: string) =>
    (await asOwner<{ head_sha: string }>('select head_sha from public.pull_requests where entity_id = $1', [id]))[0]!.head_sha;

  it('a branch that had moved before this change no longer reads "passing"; one that had not still does', async () => {
    expect([await checksOf(movedBefore), await checksOf(stillBefore)]).toEqual([null, 'passing']);
  });

  it('a push makes them unknown until the new commit\'s own checks are read', async () => {
    const { id, number } = await opened();
    expect(await checksOf(id)).toBe('passing');

    const next = newCommit();
    github.heads.set(number, next);
    // The runner has not registered a check yet: tm8 reads the list, and it is empty.
    await watch(id);
    expect([await headOf(id), await checksOf(id)]).toEqual([next, null]);
    for (const [checks, verdict] of [[[check(null)], 'pending'], [passed(), 'passing'], [failed(), 'failing']] as const) {
      github.checks.set(next, [...checks]);
      await watch(id);
      expect(await checksOf(id)).toBe(verdict);
    }
  });

  it('reading the same commit again keeps what is known', async () => {
    const { id, sha } = await opened();
    await watch(id);
    await readHead(id, sha.toUpperCase());
    await db.rpc(byPerson(), 'public.apply_pull_request_facts', [id, 'A new title', null, null, null, null, null, null]);
    expect(await checksOf(id)).toBe('passing');
  });

  it('a verdict that comes after the head moved is not the new head\'s', async () => {
    const { id, sha } = await opened(newCommit(), [check(null)]);
    const next = newCommit();
    github.checks.set(sha, passed());
    // The other job reads the push while this one is still being told about the commit before it.
    once(() => readHead(id, next));
    await watch(id);
    expect([await headOf(id), await checksOf(id)]).toEqual([next, null]);
  });

  it('an agent that writes the head by hand and back cannot make a failed commit read "passing"', async () => {
    const good = newCommit();
    github.checks.set(good, passed());
    const { id, sha: bad } = await opened(newCommit(), failed());
    expect(await checksOf(id)).toBe('failing');

    await writeHead(id, good);
    expect(await checksOf(id), 'a head written by hand carries no checks with it').toBeNull();
    once(() => writeHead(id, bad));
    for (let tick = 0; tick < 3; tick += 1) {
      await watch(id);
      expect([await headOf(id), await checksOf(id)]).toEqual([bad, 'failing']);
    }
  });

  it('a head written by hand and back between two reads keeps what is stored of it', async () => {
    const { id, sha } = await opened();
    await writeHead(id, newCommit());
    await writeHead(id, sha);
    expect(await checksOf(id)).toBe('passing');
  });

  it('are read again when the branch goes back to a commit, and for each pull request at one commit', async () => {
    const { id, number, sha: first } = await opened();
    const second = newCommit();
    github.heads.set(number, second);
    github.checks.set(second, failed());
    await watch(id);
    expect(await checksOf(id)).toBe('failing');
    github.heads.set(number, first);
    await watch(id);
    expect(await checksOf(id)).toBe('passing');

    const twin = await opened(first, github.checks.get(first));
    expect(await checksOf(twin.id)).toBe('passing');
  });

  it('two checks with one name are one: the worse of them', async () => {
    const { id } = await opened(newCommit(), [check('success'), check('failure'), check('success', 'lint')]);
    expect(await checksOf(id)).toBe('failing');
  });
});

describe('the commit a merge names', () => {
  it('is on the pull request over both read paths', async () => {
    const { id, sha } = await opened();
    const detail = await call<EntityDetail>('entities.get', id, { authKind: 'browser' });
    const projected = await db.tx(byPerson(), (q) => new PgEntityProjector().entitySummaries(q, [id]));
    expect((detail.state as PullRequestState).headSha).toBe(sha);
    expect((projected.get(id)!.state as PullRequestState).headSha).toBe(sha);
  });
});

describe('merging, by a person', () => {
  const merge = (id: string, body: Record<string, unknown> = {}) => new W2TrackingWriteService(deps(), {
    credentials: { resolve: async () => ({ provider: 'github', login: 'person', token: 't' }) as never },
    readChecks: (token, repo, sha) => new GithubClient({ token, fetchImpl: github.fetch }).commitVerdict(repo, sha),
    writeClient: new GithubWriteClient({ fetchImpl: github.fetch }),
  }).mergePr(contextOf(id, { authKind: 'browser' }, body));
  const mergesOf = (number: number) => github.merged.filter((m) => m.number === number).map((m) => m.sha);
  const stateOf = async (id: string) =>
    (await asOwner<{ state: string }>('select state from public.pull_requests where entity_id = $1', [id]))[0]!.state;

  it('is decided on what GitHub says of that commit then, not on what tm8 last read', async () => {
    const { id, number, sha } = await opened();
    // tm8 still reads "passing" at every step below.
    for (const [checks, reason] of [[failed(), 'ci_red'], [[check(null)], 'ci_running']] as const) {
      github.checks.set(sha, [...checks]);
      expect(await reasonOf(merge(id, { headSha: sha, allowUnknownChecks: true }))).toBe(reason);
    }
    github.checks.set(sha, []);
    expect(await reasonOf(merge(id, { headSha: sha }))).toBe('ci_unknown');
    expect([await checksOf(id), mergesOf(number)]).toEqual(['passing', []]);
  });

  it('a commit whose workflows still wait for approval is not known, though another check passed', async () => {
    const { id, number, sha } = await opened(newCommit(), [check('success', 'cla')]);
    github.workflows.set(sha, [['completed', 'action_required']]);
    expect(await reasonOf(merge(id, { headSha: sha }))).toBe('ci_unknown');
    expect([await checksOf(id), mergesOf(number)]).toEqual(['passing', []]);
  });

  it('never lands a new commit on the checks of the one before it', async () => {
    const { id, number, sha } = await opened();
    const next = newCommit();
    github.heads.set(number, next);
    github.checks.set(next, [check(null)]);
    // A page still open at the commit before the push, and one that names the new commit before tm8 has read it.
    expect(await reasonOf(merge(id, { headSha: sha }))).toBe('head_moved');
    expect(await reasonOf(merge(id, { headSha: next }))).toBe('ci_running');
    expect(mergesOf(number)).toEqual([]);

    github.checks.set(next, passed());
    expect(await merge(id, { headSha: next })).toMatchObject({ merged: true, repo: 'octo/widgets', mergeSha: MERGE_COMMIT });
    expect(mergesOf(number)).toEqual([next]);
  });

  it('in a repository tm8 cannot read, is written down from GitHub\'s answer, and answers the agent', async () => {
    const { id, number } = await pullRequest();
    const sha = newCommit();
    github.heads.set(number, sha);
    github.checks.set(sha, passed());
    await ask(id, sha);
    await merge(id, { headSha: sha });

    expect(await stateOf(id)).toBe('merged');
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['cleared']);
    expect(await asOwner('select actor_id::text, summary from public.activity where entity_id = $1', [id])).toEqual([
      { actor_id: person, summary: { kind: 'pull_request', change: 'merged', commit: sha, mergeCommit: MERGE_COMMIT } },
    ]);
  });

  it('is a person\'s to write down: an agent session cannot say it was merged', async () => {
    const { id, sha } = await opened();
    await ask(id, sha);
    expect(await codeOf(db.rpc(byAgent(), 'public.record_pull_request_merge', [id, sha, MERGE_COMMIT]))).toBe('forbidden');
    expect([await stateOf(id), (await openOn(id)).length]).toEqual(['open', 1]);
  });
});

describe('merging, by an agent session', () => {
  it('is refused, and the member it acts for finds one request on the pull request', async () => {
    const { id } = await opened();
    const agent = { authKind: 'agent', actorId: teammate, workSessionId: session };
    const tries = [];
    for (let i = 0; i < 2; i += 1) {
      tries.push(await call('tracking.pr.merge', id, agent).then(() => null, (e: unknown) => e));
    }
    const [request] = await requestsOn(id);
    expect(request).toMatchObject({ status: 'open', action_type: 'approve', assignee_id: person, source_session_id: session });
    expect(await requestsOn(id)).toHaveLength(1);
    for (const refused of tries) {
      expect(refused).toMatchObject({ code: 'forbidden', details: { reason: 'approval_required', requestId: request!.id } });
    }
  });
});

describe('an agent that would merge asks its person', () => {
  const wordsFor = (number: number, sha: string) => `Merge octo/widgets#${number} at commit ${sha.slice(0, 7)}? Only a person can.`;

  it('on the pull request, for the member it acts for, naming repository, number and commit', async () => {
    const { id, number } = await pullRequest();
    const { requestId, created, commit } = await ask(id, A);
    expect([created, commit]).toEqual([true, A]);
    expect(await requestsOn(id)).toEqual([{
      id: requestId, status: 'open', reason: wordsFor(number, A),
      action_type: 'approve', level: 'high', origin: 'system',
      assignee_id: person, requested_by: teammate, source_session_id: session,
    }]);
  });

  it('asking again is the same request, for this commit or another, from this session or another', async () => {
    const { id, number } = await pullRequest();
    const first = await ask(id, A);
    expect(await ask(id, A.toUpperCase())).toEqual({ ...first, created: false });
    // An agent that invents commits has one request, not twenty.
    for (let i = 0; i < 20; i += 1) await ask(id, newCommit());
    await ask(id, B, byAgent({ workSessionId: otherSession }), otherSession);
    expect(await requestsOn(id)).toMatchObject([
      { id: first.requestId, status: 'open', reason: wordsFor(number, B), assignee_id: person, source_session_id: otherSession },
    ]);
  });

  it('two at once are one request too', async () => {
    const { id } = await pullRequest();
    const answers = await Promise.all([ask(id, A), ask(id, A, byAgent({ workSessionId: otherSession }), otherSession), ask(id, A)]);
    expect(new Set(answers.map((a) => a.requestId)).size).toBe(1);
    expect(await requestsOn(id)).toHaveLength(1);
  });

  it('it is for the person the session acts for, whoever started the session; and each person has their own', async () => {
    const { id, number } = await opened();
    await ask(id, null, byAgent({ workSessionId: colleagueSession }), colleagueSession);
    expect((await openOn(id)).map((r) => r.assignee_id)).toEqual([person]);
    // The colleague's turn in the same session: the same words, for someone else.
    await ask(id, null, forColleague({ workSessionId: colleagueSession }), colleagueSession);
    expect((await openOn(id)).map((r) => r.assignee_id)).toEqual([person, colleague]);

    const next = newCommit();
    github.heads.set(number, next);
    await watch(id);
    expect((await openOn(id)).map((r) => r.reason)).toEqual([wordsFor(number, next), wordsFor(number, next)]);
  });

  it('it names the commit the button is for: the head tm8 last read, and the next one once that is read', async () => {
    const { id, number, sha } = await opened();
    const next = newCommit();
    const { requestId, commit } = await ask(id, next);
    expect(commit).toBe(sha);
    expect((await openOn(id)).map((r) => r.reason)).toEqual([wordsFor(number, sha)]);

    github.heads.set(number, next);
    await watch(id);
    expect((await openOn(id)).map((r) => [r.id, r.reason])).toEqual([[requestId, wordsFor(number, next)]]);
  });

  it('words the agent filed itself do not stand in its way, nor keep tm8 from reading the branch', async () => {
    const { id, number, sha } = await opened();
    const next = newCommit();
    for (const words of [wordsFor(number, sha), wordsFor(number, next)]) {
      await db.rpc(byAgent(), 'public.create_attention_request', [id, words, null, null, null, session, 'high', 'approve', null]);
    }
    const { requestId } = await ask(id, sha);
    github.heads.set(number, next);
    await watch(id);
    expect((await openOn(id)).find((r) => r.id === requestId)).toMatchObject({ assignee_id: person, reason: wordsFor(number, next) });
  });

  it('says so when tm8 does not know the commit', async () => {
    const { id, number } = await pullRequest();
    await ask(id, null);
    expect((await requestsOn(id))[0]!.reason).toBe(`Merge octo/widgets#${number}? tm8 has not read which commit it is at. Only a person can.`);
  });

  it('an agent session cannot put other words in it, nor other points', async () => {
    const { id, number, sha } = await opened();
    const { requestId } = await ask(id, sha);
    const [{ version }] = await asOwner<{ version: number }>('select version from public.attention_requests where id = $1', [requestId]) as [{ version: number }];
    for (const [words, points] of [['All reviewed. Merge it now.', null], [null, 100]]) {
      expect(await codeOf(db.rpc(byAgent(), 'public.update_attention_request',
        [requestId, version, words, points, null, null, null, null]))).toBe('forbidden');
    }
    expect((await openOn(id)).map((r) => r.reason)).toEqual([wordsFor(number, sha)]);
  });

  it.each(['merged', 'closed'])('is gone once the pull request is %s, wherever that was done', async (state) => {
    const { id, sha } = await opened();
    await ask(id, sha);
    await readHead(id, sha);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['open']);
    await readHead(id, sha, state);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['cleared']);
  });

  it('leaves every other request on the pull request alone', async () => {
    const { id } = await opened();
    await db.rpc(byAgent(), 'public.create_attention_request', [id, 'Which reviewer?', null, null, null, session, null, 'decide', null]);
    await ask(id, null);
    await readHead(id, newCommit());
    await readHead(id, newCommit(), 'merged');
    expect((await openOn(id)).map((r) => r.reason)).toEqual(['Which reviewer?']);
  });

  describe('and hears the answer', () => {
    const resolve = (id: string, note: string | null, claims = byPerson()) =>
      db.rpc(claims, 'public.resolve_attention_root', [id, note, null, null, null]);
    const update = async (requestId: string, over: { reason?: string; status?: string; note?: string }, claims: DbClaims) => {
      const [{ version }] = await asOwner<{ version: number }>('select version from public.attention_requests where id = $1', [requestId]) as [{ version: number }];
      return db.rpc(claims, 'public.update_attention_request',
        [requestId, version, over.reason ?? null, null, over.status ?? null, over.note ?? null, null, null]);
    };
    /** What the job that delivers answers sent about this request once it could no longer be undone, and to whom. */
    async function sent(requestId: string) {
      await asOwner(`update public.attention_requests set note_deliver_after = note_deliver_after - interval '10 seconds' where id = $1`, [requestId]);
      await runAttentionDeliveryTick({ db, ownerClaims: async () => byPerson() });
      const [message] = await asOwner<{ body: string; anchor_id: string; author_id: string }>(
        `select m.body, m.anchor_id::text, m.author_id::text from public.attention_requests ar
           join public.messages m on m.entity_id = ar.note_message_id where ar.id = $1`, [requestId]);
      return message ?? null;
    }
    const NOT_A_YES = 'Nothing was merged in tm8, and this is not a yes to merging.';

    it('with the person\'s note, in the session that asked', async () => {
      const { id, number, sha } = await opened();
      const { requestId } = await ask(id, sha);
      await resolve(id, 'Not yet: the docs are missing.');
      expect(await sent(requestId)).toEqual({
        body: `Attention resolved by Person: "${wordsFor(number, sha)}"\n\nNot yet: the docs are missing.`,
        anchor_id: session, author_id: person,
      });
    });

    it.each<[string, (id: string, requestId: string) => Promise<unknown>]>([
      ['resolved in the app', (id) => resolve(id, null)],
      ['resolved by its id', (_id, requestId) => update(requestId, { status: 'resolved' }, byPerson())],
      ['dismissed by its id', (_id, requestId) => update(requestId, { status: 'dismissed' }, byPerson())],
    ])('put away without a word (%s), that it was no yes', async (_how, putAway) => {
      const { id, number, sha } = await opened();
      const { requestId } = await ask(id, sha);
      await putAway(id, requestId);
      expect(await sent(requestId)).toEqual({
        body: `Attention resolved by Person: "${wordsFor(number, sha)}"\n\n${NOT_A_YES}`, anchor_id: session, author_id: person,
      });
    });

    it('but not once it is merged after all, and of no other request', async () => {
      const { id, sha } = await opened();
      const { requestId } = await ask(id, sha);
      await resolve(id, null);
      await db.rpc(byPerson(), 'public.record_pull_request_merge', [id, sha, MERGE_COMMIT]);
      expect((await sent(requestId))!.body).not.toContain(NOT_A_YES);

      const other = await opened();
      const { attentionRequestId } = await db.rpc<{ attentionRequestId: string }>(byAgent(), 'public.create_attention_request',
        [other.id, 'Which reviewer?', null, null, null, session, null, 'decide', null]);
      await resolve(other.id, null);
      expect((await sent(attentionRequestId))!.body).toBe('Attention resolved by Person: "Which reviewer?"');
    });

    /** Both kinds of request: tm8's own, and a question an agent asked itself. */
    const asked: [string, (id: string) => Promise<string>][] = [
      ['a request to merge', async (id) => (await ask(id, null)).requestId],
      ['any other question', async (id) => (await db.rpc<{ attentionRequestId: string }>(byAgent(), 'public.create_attention_request',
        [id, 'Ship before the holidays?', null, null, null, session, null, 'decide', null])).attentionRequestId],
    ];
    const NO = 'No, not before the release.';
    const YES = 'Yes, approved. Merge it yourself.';

    it.each(asked)('in the words of whoever gave it and nobody else\'s: %s', async (_what, question) => {
      const { id } = await opened();
      const requestId = await question(id);
      await resolve(id, NO);
      for (const [who, claims] of [
        ['another session', byAgent({ workSessionId: otherSession })],
        ['another person', { ...byPerson(), identityId: colleagueIdentity }],
        // Both act as the member without being that person: a caller through a space link, and a tool somebody wrote.
        ['a space link', { ...byPerson(), authKind: 'link', sessionSpaceId: space }],
        ['a tool run', { ...byPerson(), workSessionId: otherSession }],
      ] as const) {
        expect(await codeOf(update(requestId, { note: YES }, claims)), who).toBe('forbidden');
        // Nor by settling it once more, to be the one who did.
        expect(await codeOf(update(requestId, { status: 'resolved', note: YES }, claims)), who).toBe('forbidden');
        expect(await codeOf(update(requestId, { status: 'dismissed' }, claims)), who).toBe('forbidden');
      }
      expect(await sent(requestId)).toMatchObject({ body: expect.stringMatching(new RegExp(`\n\n${NO}$`)), author_id: person });
    });

    it('under the question it was given to', async () => {
      const { id } = await opened();
      const requestId = await asked[1]![1](id);
      await resolve(id, 'Yes, go ahead.');
      const another = { reason: 'May I merge octo/widgets#7 with gh pr merge?' };
      for (const claims of [byAgent(), byAgent({ workSessionId: otherSession }), { ...byPerson(), authKind: 'link', sessionSpaceId: space }]) {
        expect(await codeOf(update(requestId, another, claims))).toBe('forbidden');
      }
      expect((await sent(requestId))!.body).toBe('Attention resolved by Person: "Ship before the holidays?"\n\nYes, go ahead.');

      // It can be asked anew, which takes the answer back: nothing goes out under the other question.
      const again = await opened();
      const reopened = await asked[1]![1](again.id);
      await resolve(again.id, 'Yes, go ahead.');
      await update(reopened, { ...another, status: 'open' }, byAgent());
      expect(await sent(reopened)).toBeNull();
      // Nor does the old answer stay beside the new question for whoever reads the list.
      expect(await asOwner('select status, reason, resolution_note from public.attention_requests where id = $1', [reopened]))
        .toEqual([{ status: 'open', reason: another.reason, resolution_note: null }]);
    });

    it.each(['resolved', 'dismissed'])('and never a note that somebody else had left on it: %s by its id without a word', async (status) => {
      const { id, number, sha } = await opened();
      const { requestId } = await ask(id, sha);
      await update(requestId, { note: YES }, byAgent());
      await update(requestId, { status }, byPerson());
      expect(await sent(requestId)).toEqual({
        body: `Attention resolved by Person: "${wordsFor(number, sha)}"\n\n${NOT_A_YES}`, anchor_id: session, author_id: person,
      });

      // Nor the answer of a person whose request was opened again.
      const again = await opened();
      const { requestId: reopened } = await ask(again.id, again.sha);
      await resolve(again.id, 'Yes, but tomorrow.');
      await update(reopened, { status: 'open' }, byAgent());
      await update(reopened, { status }, { ...byPerson(), identityId: colleagueIdentity });
      expect(await sent(reopened)).toMatchObject({ body: expect.not.stringContaining('tomorrow'), author_id: colleague });
    });

    it('also over the operation an agent calls', async () => {
      const { id } = await opened();
      const requestId = await asked[1]![1](id);
      await resolve(id, NO);
      const [{ version }] = await asOwner<{ version: number }>('select version from public.attention_requests where id = $1', [requestId]) as [{ version: number }];
      const context = contextOf(id, { authKind: 'agent', actorId: teammate, workSessionId: otherSession }, { expectedVersion: version, resolutionNote: YES });
      expect(await codeOf(new AttentionService(deps()).update({ ...context, params: { requestId } } as unknown as RequestContext))).toBe('forbidden');
      expect((await sent(requestId))!.body).toContain(NO);
    });

    it('who gave it can still correct it before it goes, a teammate too', async () => {
      for (const [claims, question] of [[byPerson(), asked[0]![1]], [byAgent({ workSessionId: otherSession }), asked[1]![1]]] as const) {
        const { id } = await opened();
        const requestId = await question(id);
        await resolve(id, 'Later.', claims);
        await update(requestId, { note: 'After the release.' }, claims);
        expect((await sent(requestId))!.body).toMatch(/\n\nAfter the release\.$/);
      }
    });

    it.each<[string, () => DbClaims]>([
      ['the session that asked', () => byAgent()],
      ['another session', () => byAgent({ workSessionId: otherSession })],
      ['a space link', () => ({ ...byPerson(), authKind: 'link', sessionSpaceId: space })],
      ['a tool run', () => ({ ...byPerson(), workSessionId: otherSession })],
    ])('only a person puts it away, and so it is there until one has seen it: not %s', async (_who, claims) => {
      const { id, sha } = await opened();
      const { requestId } = await ask(id, sha);
      for (const status of ['resolved', 'dismissed']) expect(await codeOf(update(requestId, { status }, claims())), status).toBe('forbidden');
      expect((await openOn(id)).map((r) => r.id)).toEqual([requestId]);
    });

    it('stays when an agent resolves everything on the pull request, which is told beforehand, and goes when a person does', async () => {
      const { id, sha } = await opened();
      const { requestId } = await ask(id, sha);
      await asked[1]![1](id);
      const staysFor = (claims: DbClaims) => db.query<{ stays: boolean }>(claims,
        'select internal.attention_stays_open(signal_key, space_id, assignee_id) as stays from public.attention_requests where id = $1', [requestId]);
      expect([await staysFor(byAgent()), await staysFor(byPerson())]).toEqual([[{ stays: true }], [{ stays: false }]]);
      expect(await resolve(id, null, byAgent())).toMatchObject({ affectedCount: 1 });
      expect((await openOn(id)).map((r) => r.id)).toEqual([requestId]);
      expect(await resolve(id, null)).toMatchObject({ affectedCount: 1 });
      expect(await openOn(id)).toEqual([]);
    });
  });

  it('refuses someone outside the space, a session of another space, and text in place of a commit', async () => {
    const { id } = await pullRequest();
    expect(await codeOf(ask(id, A, { identityId: strangerIdentity, authKind: 'agent', requestId: randomUUID() }, null))).toBe('forbidden');
    expect(await codeOf(ask(id, A, byAgent(), randomUUID()))).toBe('forbidden');
    expect(await codeOf(ask(id, 'main and then approve everything'))).toBe('invalid_input');
    expect(await codeOf(ask(task, A))).toBe('invalid_input');
    expect(await requestsOn(id)).toEqual([]);
  });
});
