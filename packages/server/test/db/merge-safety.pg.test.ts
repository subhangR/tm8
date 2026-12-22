/**
 * 474, against a real Postgres through the real claim binding.
 *
 *   1. What tm8 knows about a commit's checks is not known about the next commit. The tracking jobs read the new head
 *      first and its checks after; between the two, or when the second read finds nothing, the pull request used to keep
 *      the old commit's "passing".
 *   2. An agent's merge is a question to its person: one open `approve` request per pull request, on the pull request,
 *      gone when it is merged or closed.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { EntityDetail, PullRequestState } from '@tm8/contract';

import { PgDb } from '../../src/db/client.js';
import type { DbClaims } from '../../src/db/types.js';
import { PgEntityProjector } from '../../src/events/projector.js';
import { registerW2EntitiesCommandsTrackingHandlers } from '../../src/facade/handlers/w2/entities-commands-tracking.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { W2TrackingWriteService } from '../../src/facade/services/w2/tracking-write.js';
import type { RequestContext } from '../../src/http/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

const A = 'a1'.repeat(20);
const B = 'b2'.repeat(20);

const space = randomUUID(), person = randomUUID(), colleague = randomUUID(), teammate = randomUUID();
const session = randomUUID(), otherSession = randomUUID(), task = randomUUID();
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

/** What both tracking jobs do with a commit's checks: store them, then write the verdict when there is one. */
async function readChecks(id: string, sha: string, checks: Array<{ name: string; status: string; conclusion?: string }>) {
  const { ciStatus } = await db.rpc<{ ciStatus: string | null }>(byPerson(), 'public.apply_pr_check_facts', [id, sha, JSON.stringify(checks)]);
  if (ciStatus !== null) {
    await db.rpc(byPerson(), 'public.apply_pull_request_facts', [id, null, null, null, ciStatus, null, null, null]);
  }
}
const PASSED = [{ name: 'build', status: 'completed', conclusion: 'success' }];

const checksOf = async (id: string) =>
  (await asOwner<{ ci_status: string | null }>('select ci_status from public.pull_requests where entity_id = $1', [id]))[0]!.ci_status;

const requestsOn = (id: string) =>
  asOwner<{ id: string; status: string; reason: string; action_type: string; level: string; origin: string;
    assignee_id: string; requested_by: string; source_session_id: string | null }>(
    `select id::text, status, reason, action_type, level, origin, assignee_id::text, requested_by::text, source_session_id::text
       from public.attention_requests where entity_id = $1 order by created_at, id`, [id]);

const ask = (id: string, commit: string | null, claims = byAgent(), from: string | null = session) =>
  db.rpc<{ requestId: string; created: boolean }>(claims, 'public.request_pull_request_merge', [id, commit, from]);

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
         ($4,$6,'work_session',0,$1),($5,$6,'work_session',1,$1),($7,$6,'task',0,$1)`,
      [person, colleague, teammate, session, otherSession, space, task]);
    await c.query(
      `insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$3,$4,'owner','Person'),($2,$3,$5,'member','Colleague')`,
      [person, colleague, space, personIdentity, colleagueIdentity]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Builder','worker','x')", [teammate, person]);
    await c.query("insert into public.work_sessions(entity_id,title,status) values($1,'Build','running'),($2,'Review','running')", [session, otherSession]);
    await c.query("insert into public.tasks(entity_id,title,work_status) values($1,'Ship it','open')", [task]);
  });
  [movedBefore, stillBefore] = await Promise.all([pullRequest(), pullRequest()]).then((rows) => rows.map((r) => r.id)) as [string, string];
  for (const id of [movedBefore, stillBefore]) { await readHead(id, A); await readChecks(id, A, PASSED); }
  await readHead(movedBefore, B);
  await readChecks(movedBefore, B, []);
  expect([await checksOf(movedBefore), await checksOf(stillBefore)]).toEqual(['passing', 'passing']);
  database.apply(files.slice(at));
});

afterAll(async () => {
  await db?.end();
  await database?.destroy();
});

describe('474 §1: the checks tm8 knows are the head commit\'s', () => {
  it('a branch that had moved before this change no longer reads "passing"; one that had not still does', async () => {
    expect([await checksOf(movedBefore), await checksOf(stillBefore)]).toEqual([null, 'passing']);
  });

  it('a push makes them unknown until the new commit\'s own checks are read', async () => {
    const { id } = await pullRequest();
    await readHead(id, A);
    await readChecks(id, A, PASSED);
    expect(await checksOf(id)).toBe('passing');

    await readHead(id, B);
    expect(await checksOf(id)).toBeNull();
    // The runner has not registered a check yet: tm8 read the list, and it was empty.
    await readChecks(id, B, []);
    expect(await checksOf(id)).toBeNull();
    await readChecks(id, B, [{ name: 'build', status: 'in_progress' }]);
    expect(await checksOf(id)).toBe('pending');
  });

  it('reading the same commit again keeps what is known', async () => {
    const { id } = await pullRequest();
    await readHead(id, A);
    await readChecks(id, A, PASSED);
    await readHead(id, A.toUpperCase());
    await db.rpc(byPerson(), 'public.apply_pull_request_facts', [id, 'A new title', null, null, null, null, null, null]);
    expect(await checksOf(id)).toBe('passing');
  });

  it('a head written by hand carries no checks with it', async () => {
    const { id } = await pullRequest();
    await readHead(id, A);
    await readChecks(id, A, PASSED);
    const [{ version }] = await asOwner<{ version: number }>('select version from public.entities where id = $1', [id]) as [{ version: number }];
    await db.rpc(byAgent(), 'public.update_pull_request_entity', [id, version, null, null, null, null, B, randomUUID()]);
    expect(await checksOf(id)).toBeNull();
  });
});

describe('the commit a merge names', () => {
  it('is on the pull request over both read paths', async () => {
    const { id } = await pullRequest();
    await readHead(id, A);
    const detail = await call<EntityDetail>('entities.get', id, { authKind: 'browser' });
    const projected = await db.tx(byPerson(), (q) => new PgEntityProjector().entitySummaries(q, [id]));
    expect((detail.state as PullRequestState).headSha).toBe(A);
    expect((projected.get(id)!.state as PullRequestState).headSha).toBe(A);
  });
});

describe('merging, by a person', () => {
  it('never lands a new commit on the checks of the one before it', async () => {
    const merged: string[] = [];
    const door = new W2TrackingWriteService(deps(), {
      credentials: { resolve: async () => ({ provider: 'github', login: 'person', token: 't' }) as never },
      writeClient: {
        mergePullRequest: async (request) => {
          merged.push(request.expectedHeadSha);
          return { ok: true, value: { sha: 'f'.repeat(40), merged: true, message: 'ok' } };
        },
      },
    });
    const merge = (id: string, body: Record<string, unknown> = {}) => door.mergePr(contextOf(id, { authKind: 'browser' }, body));

    const { id } = await pullRequest();
    await readHead(id, A);
    await readChecks(id, A, PASSED);
    await readHead(id, B);
    await readChecks(id, B, []);
    expect(await reasonOf(merge(id))).toBe('ci_unknown');
    // A page still open at the commit before it.
    expect(await reasonOf(merge(id, { headSha: A }))).toBe('head_moved');
    await readChecks(id, B, [{ name: 'build', status: 'queued' }]);
    expect(await reasonOf(merge(id, { headSha: B, allowUnknownChecks: true }))).toBe('ci_running');
    expect(merged).toEqual([]);

    await readChecks(id, B, PASSED);
    await ask(id, B);
    expect(await merge(id, { headSha: B })).toMatchObject({ merged: true, repo: 'octo/widgets' });
    expect(merged).toEqual([B]);
    // tm8 has not read the merge back yet, and may never: the agent's question is answered all the same.
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['cleared']);
  });
});

describe('merging, by an agent session', () => {
  it('is refused, and the member it acts for finds one request on the pull request', async () => {
    const { id } = await pullRequest();
    await readHead(id, A);
    await readChecks(id, A, PASSED);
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

describe('474 §2: an agent that would merge asks its person', () => {
  it('on the pull request, for the member it acts for, naming repository, number and commit', async () => {
    const { id, number } = await pullRequest();
    const { requestId, created } = await ask(id, A);
    expect(created).toBe(true);
    expect(await requestsOn(id)).toEqual([{
      id: requestId, status: 'open', reason: `Merge octo/widgets#${number} at commit a1a1a1a? Only a person can.`,
      action_type: 'approve', level: 'high', origin: 'system',
      assignee_id: person, requested_by: teammate, source_session_id: session,
    }]);
  });

  it('asking twice for the same commit is one request, whoever asks', async () => {
    const { id } = await pullRequest();
    const first = await ask(id, A);
    expect(await ask(id, A)).toEqual({ ...first, created: false });
    expect(await ask(id, A.toUpperCase(), byAgent({ workSessionId: otherSession }), otherSession)).toEqual({ ...first, created: false });
    expect(await ask(id, A, byAgent({ identityId: colleagueIdentity, actorId: undefined }))).toEqual({ ...first, created: false });
    expect(await requestsOn(id)).toHaveLength(1);
  });

  it('two at once are one request too', async () => {
    const { id } = await pullRequest();
    const answers = await Promise.all([ask(id, A), ask(id, A, byAgent({ workSessionId: otherSession }), otherSession), ask(id, A)]);
    expect(new Set(answers.map((a) => a.requestId)).size).toBe(1);
    expect(await requestsOn(id)).toHaveLength(1);
  });

  it('asking for the next commit replaces the request for the last one', async () => {
    const { id } = await pullRequest();
    await ask(id, A);
    await ask(id, B);
    expect((await requestsOn(id)).map((r) => [r.status, r.reason.includes('b2b2b2b')])).toEqual([['cleared', false], ['open', true]]);
  });

  it('says so when tm8 does not know the commit', async () => {
    const { id, number } = await pullRequest();
    await ask(id, null);
    expect((await requestsOn(id))[0]!.reason).toBe(`Merge octo/widgets#${number}? tm8 has not read which commit it is at. Only a person can.`);
  });

  it.each(['merged', 'closed'])('is gone once the pull request is %s, wherever that was done', async (state) => {
    const { id } = await pullRequest();
    await readHead(id, A);
    await ask(id, A);
    await readHead(id, A);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['open']);
    await readHead(id, A, state);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['cleared']);
  });

  it('leaves every other request on the pull request alone', async () => {
    const { id } = await pullRequest();
    await db.rpc(byAgent(), 'public.create_attention_request', [id, 'Which reviewer?', null, null, null, session, null, 'decide', null]);
    await ask(id, A);
    await ask(id, B);
    await readHead(id, B, 'merged');
    expect((await requestsOn(id)).find((r) => r.reason === 'Which reviewer?')!.status).toBe('open');
  });

  it('refuses someone outside the space, a session of another space, and text in place of a commit', async () => {
    const { id } = await pullRequest();
    expect(await codeOf(ask(id, A, { identityId: strangerIdentity, authKind: 'agent', requestId: randomUUID() }, null))).toBe('forbidden');
    expect(await codeOf(ask(id, A, byAgent(), randomUUID()))).toBe('forbidden');
    expect(await codeOf(ask(id, 'main and then approve everything'))).toBe('invalid_input');
    expect(await codeOf(ask(task, A))).toBe('invalid_input');
    expect(await requestsOn(id)).toEqual([]);
  });

  it('an agent session cannot take its question back as answered', async () => {
    const { id } = await pullRequest();
    await ask(id, A);
    expect(await codeOf(db.rpc(byAgent(), 'public.settle_pull_request_merge', [id]))).toBe('forbidden');
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['open']);
  });
});
