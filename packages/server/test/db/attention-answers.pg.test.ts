/**
 * 475, against a real Postgres through the real claim binding.
 *
 *   1. An answer settles the requests the person had in front of them, as they read them, and says which stayed open.
 *   2. What they write reaches whoever asked, once; and when tm8 asked by itself, it stands on the work item.
 *   3. Nothing answers in a person's name but that person.
 *   4. Every request tm8 raises carries its mark: the one to sign in to a space link again as well.
 *
 * What a loop hears, and that an answer never goes out to a group, is in loops/loops-bridges.pg.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AttentionRequestMutationResult } from '@tm8/contract';

import { PgDb } from '../../src/db/client.js';
import type { DbClaims } from '../../src/db/types.js';
import { AttentionService } from '../../src/facade/services/attention/attention-service.js';
import { runAttentionDeliveryTick } from '../../src/facade/services/attention/delivery-sweep.js';
import type { RequestContext } from '../../src/http/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

const space = randomUUID(), linked = randomUUID();
const person = randomUUID(), colleague = randomUUID(), teammate = randomUUID();
const task = randomUUID(), blocker = randomUUID(), craft = randomUUID();
const session = randomUUID(), otherSession = randomUUID(), endedSession = randomUUID();
const personIdentity = `answers-person-${randomUUID()}`, colleagueIdentity = `answers-colleague-${randomUUID()}`;

let database: W1ScratchDatabase;
let db: PgDb;

const byPerson = (over: Partial<DbClaims> = {}): DbClaims => ({ identityId: personIdentity, authKind: 'browser', requestId: randomUUID(), ...over });
const byAgent = (from = session): DbClaims => ({
  identityId: personIdentity, authKind: 'agent', actorId: teammate, sessionSpaceId: space, workSessionId: from, requestId: randomUUID(),
});

async function asOwner<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    return (await c.query<T>(sql, params)).rows;
  });
}

/** An agent asks about something, from its session. */
const ask = async (about: string, words: string, from = session): Promise<string> =>
  (await db.rpc<{ attentionRequestId: string }>(byAgent(from), 'public.create_attention_request',
    [about, words, null, null, null, from, null, 'decide', null])).attentionRequestId;

/** tm8 asks by itself, or for a session. */
const raise = async (about: string, key: string, words: string, from: string | null = null): Promise<string> =>
  (await asOwner<{ request_id: string }>(`select request_id::text from internal.raise_attention_signal($1,$2,$3,$4,'high','review',$5,null,$6)`,
    [space, about, key, words, teammate, from]))[0]!.request_id;

interface Saw { id: string; version: number }
/** What is on the person's screen now. */
const saw = async (...ids: string[]): Promise<Saw[]> =>
  (await asOwner<{ id: string; version: number }>('select id::text, version from public.attention_requests where id = any($1::uuid[]) order by created_at, id', [ids]));

interface Answered { affectedCount: number; resolutionBatchId: string | null; leftOpen?: string[] }
const answer = (about: string, note: string | null, requests?: Saw[], claims = byPerson(), mutation: string | null = null): Promise<Answered> =>
  db.rpc<Answered>(claims, 'public.resolve_attention_root', [about, note, null, mutation, null, ...(requests ? [JSON.stringify(requests)] : [])]);

const reword = async (id: string, words: string, claims = byAgent()) =>
  db.rpc(claims, 'public.update_attention_request', [id, (await saw(id))[0]!.version, words, null, null, null, null, null]);

const statusOf = async (...ids: string[]): Promise<string[]> => {
  const rows = await asOwner<{ id: string; status: string }>('select id::text, status from public.attention_requests where id = any($1::uuid[])', [ids]);
  return ids.map((id) => rows.find((row) => row.id === id)!.status);
};

/** What the delivery job sends about an answer once it cannot be undone any more, as [where, words]. */
async function sent(batch: string | null): Promise<[string, string][]> {
  await asOwner(`update public.attention_requests set note_deliver_after = note_deliver_after - interval '10 seconds' where resolution_batch_id = $1`, [batch]);
  await runAttentionDeliveryTick({ db, ownerClaims: async () => byPerson() });
  const rows = await asOwner<{ anchor_id: string; body: string }>(
    `select distinct m.anchor_id::text, m.body from public.attention_requests ar join public.messages m on m.entity_id = ar.note_message_id
      where ar.resolution_batch_id = $1 order by 2`, [batch]);
  return rows.map((row) => [row.anchor_id, row.body]);
}

const codeOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? String(e));

const service = () => new AttentionService({
  db, config: { dataDir: '/nonexistent' } as never, owner: async () => ({ identityId: personIdentity }) as never,
} as never);
/** The operations as the app calls them. */
const asked = (over: Record<string, unknown>) => ({
  params: {}, query: new URLSearchParams({ spaceId: space }), headers: {}, requestId: randomUUID(),
  identity: { kind: 'bearer', identityId: personIdentity, authKind: 'browser' }, ...over,
}) as unknown as RequestContext;
const resolveEntity = (about: string, body: Record<string, unknown>): Promise<AttentionRequestMutationResult> =>
  service().resolveEntity(asked({ params: { entityId: about }, body: { clientMutationId: randomUUID(), ...body } }));
const listed = async (id: string) => (await service().list(asked({}))).items.find((row) => row.id === id);

// ---------------------------------------------------------------------------
// Space links: a link of `space` to another space, and one member's login to it.
// ---------------------------------------------------------------------------
async function link(): Promise<string> {
  const id = randomUUID(), target = randomUUID();
  await asOwner(`insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'space_link',0,$3)`, [id, space, person]);
  await asOwner(`insert into public.space_links(entity_id,home_space_id,target_space_id) values($1,$2,$3)`, [id, space, target]);
  for (const member of [person, colleague]) {
    await asOwner(
      `insert into public.space_link_tokens(link_id,home_space_id,member_id,target_space_id,aad,status)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$2::text||'|'||$1::text||'|'||$3::text||'|'||$4::text,'signed_out')`, [id, space, member, target]);
    await signIn(id, member);
  }
  return id;
}
const signIn = (id: string, member: string) => asOwner(
  `update public.space_link_tokens set status = 'signed_in', ciphertext = $3, nonce = $4, auth_session_id = $5 where link_id = $1 and member_id = $2`,
  [id, member, randomBytes(32), randomBytes(12), linkSession]);
const goStale = (id: string, status: string, claims = byPerson()) => db.rpc(claims, 'public.mark_space_link_stale', [id, status]);
let linkSession: string;

const openOn = (id: string) => asOwner<{ id: string; reason: string; assignee_id: string | null; origin: string; signal: string | null; action_type: string }>(
  `select id::text, reason, assignee_id::text, origin, split_part(signal_key, ':', 1) signal, action_type
     from public.attention_requests where entity_id = $1 and status = 'open' order by created_at, id`, [id]);

const SIGNED_OUT = 'Space link signed out: the target refused the stored session. Sign in again.';
const UNREACHABLE = 'Space link unreachable: the target did not answer.';

/** Links whose requests are from before 475, as 251 wrote them. */
const before: Record<'plain' | 'reworded' | 'signedIn' | 'gone' | 'ownQuestion', { link: string; request: string }> = {} as never;

beforeAll(async () => {
  const files = migrationFiles();
  const at = files.indexOf('475_attention_answers.sql');
  database = await createW1ScratchDatabase('attention_answers');
  database.apply(files.slice(0, at));
  db = new PgDb({ databaseUrl: database.url, max: 6 });
  await database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    await c.query('insert into public.user_profiles(identity_id,display_name) values($1,$1),($2,$2)', [personIdentity, colleagueIdentity]);
    await c.query("insert into public.spaces(id,name,created_by_identity) values($1,'Answers',$2),($3,'Linked',$2)", [space, personIdentity, linked]);
    await c.query(
      `insert into public.entities(id,space_id,kind,position,created_by) values
         ($1,$10,'member',0,$1),($2,$10,'member',1,$2),($3,$10,'team_member',0,$1),($4,$10,'task',0,$1),($5,$10,'task',1,$1),($6,$10,'craft',0,$1),
         ($7,$10,'work_session',0,$1),($8,$10,'work_session',1,$1),($9,$10,'work_session',2,$1)`,
      [person, colleague, teammate, task, blocker, craft, session, otherSession, endedSession, space]);
    await c.query(`insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$3,$4,'owner','Person'),($2,$3,$5,'member','Colleague')`,
      [person, colleague, space, personIdentity, colleagueIdentity]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Builder','worker','x')", [teammate, person]);
    await c.query("insert into public.tasks(entity_id,title,work_status) values($1,'Ship it','open'),($2,'The way there','open')", [task, blocker]);
    await c.query("insert into public.crafts(entity_id,title) values($1,'A craft')", [craft]);
    await c.query(`insert into public.work_sessions(entity_id,title,status) values($1,'Build','running'),($2,'Review','running'),($3,'Yesterday','exited')`,
      [session, otherSession, endedSession]);
    // What is asked on this session counts on its task (264).
    await c.query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'working_on',$4)`, [space, session, task, person]);
  });
  const account = randomUUID();
  linkSession = randomUUID();
  await asOwner(`insert into public.accounts(id,identity_id,username) values($1,$2,$2)`, [account, personIdentity]);
  await asOwner(`insert into public.auth_sessions(id,account_id,kind,token_hash,expires_at) values($1,$2,'browser',$3,now() + interval '1 day')`,
    [linkSession, account, randomBytes(32).toString('hex')]);

  for (const name of ['plain', 'reworded', 'signedIn', 'gone'] as const) {
    const id = await link();
    await goStale(id, 'signed_out');
    before[name] = { link: id, request: (await openOn(id))[0]!.id };
  }
  await db.rpc(byAgent(), 'public.update_attention_request', [before.reworded.request, 1, 'All links are fine.', null, null, null, null, null]);
  await signIn(before.signedIn.link, person);
  await db.rpc(byPerson(), 'public.remove_space_link', [before.gone.link, null]);
  const other = await link();
  before.ownQuestion = { link: other, request: (await db.rpc<{ attentionRequestId: string }>(byPerson(), 'public.create_attention_request',
    [other, 'Do we still need this link?', null, null, null, null, null, 'decide', null])).attentionRequestId };

  database.apply(files.slice(at));
});

afterAll(async () => {
  await db?.end();
  await database?.destroy();
});

afterEach(() => asOwner(`update public.attention_requests set status = 'dismissed' where status = 'open' and entity_id = any($1::uuid[])`,
  [[task, blocker, craft, session, otherSession, endedSession]]));

describe('an answer settles what the person had in front of them', () => {
  it('and leaves open what was worded anew or came in after they started, and says which', async () => {
    const [read, changes] = [await ask(task, 'Which colour?'), await ask(task, 'Ship on Friday?', otherSession)];
    const screen = await saw(read, changes);
    await reword(changes, 'Ship today?', byAgent(otherSession));
    const late = await ask(task, 'And which font?');

    expect(await answer(task, 'Blue.', screen)).toMatchObject({ affectedCount: 1, leftOpen: [changes, late] });
    expect(await statusOf(read, changes, late)).toEqual(['resolved', 'open', 'open']);
    // The person looks again, and answers what it says now.
    expect(await answer(task, 'Yes.', await saw(changes, late))).toMatchObject({ affectedCount: 2, leftOpen: [] });
  });

  it('is only for the ones it names: the others wait on, and only its own asker hears of it', async () => {
    const [mine, theirs] = [await ask(task, 'Which colour?'), await ask(task, 'Which font?', otherSession)];
    const { resolutionBatchId, ...rest } = await answer(task, 'Blue.', await saw(mine));
    expect(rest).toMatchObject({ affectedCount: 1, leftOpen: [theirs] });
    expect(await statusOf(mine, theirs)).toEqual(['resolved', 'open']);
    expect(await sent(resolutionBatchId)).toEqual([[session, 'Attention resolved by Person: "Which colour?"\n\nBlue.']]);
  });

  it('settles nothing when nothing is as they read it, and there is nothing to undo or to send', async () => {
    const id = await ask(task, 'Which colour?');
    const screen = await saw(id);
    await reword(id, 'Which font?');
    expect(await answer(task, 'Blue.', screen)).toMatchObject({ affectedCount: 0, resolutionBatchId: null, leftOpen: [id] });
    expect(await statusOf(id)).toEqual(['open']);
  });

  it('also when the words change while the answer is on its way', async () => {
    const id = await ask(task, 'Which colour?');
    const [{ version }] = await saw(id) as [Saw];
    let late!: Promise<Answered>;
    await db.tx(byAgent(), async (q) => {
      await q.rpc('public.update_attention_request', [id, version, 'May I drop the table?', null, null, null, null, null]);
      late = answer(task, 'Yes.', [{ id, version }]);
      // It has read the old words by now and waits for this row.
      await vi.waitFor(async () => expect((await database.query<{ n: string }>(
        `select count(*) n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%resolve_attention_root%'`))[0]!.n).toBe('1'),
      { timeout: 10_000 });
    });
    expect(await late).toMatchObject({ affectedCount: 0, leftOpen: [id] });
    expect(await asOwner('select status, reason, resolution_note from public.attention_requests where id = $1', [id]))
      .toEqual([{ status: 'open', reason: 'May I drop the table?', resolution_note: null }]);
  });

  it('a caller that names none settles everything that is open, as before, and hears of nothing left', async () => {
    const ids = [await ask(task, 'Which colour?'), await ask(session, 'Which font?')];
    await reword(ids[0]!, 'Which colour, for the button?');
    const answered = await answer(task, 'Blue.');
    expect(answered).toMatchObject({ affectedCount: 2 });
    expect(answered).not.toHaveProperty('leftOpen');
    expect(await statusOf(...ids)).toEqual(['resolved', 'resolved']);
  });

  it('is undone as a whole and by itself: the one beside it, answered on its own, stays answered', async () => {
    const [first, second] = [await ask(task, 'Which colour?'), await ask(task, 'Which font?')];
    const one = await answer(task, 'Blue.', await saw(first));
    await answer(task, 'Inter.', await saw(second));
    await db.rpc(byPerson(), 'public.unresolve_attention_batch', [one.resolutionBatchId, null, null]);
    expect(await statusOf(first, second)).toEqual(['open', 'resolved']);
  });

  it('gives the same answer when it is sent twice', async () => {
    const id = await ask(task, 'Which colour?');
    const [screen, mutation] = [await saw(id), randomUUID()];
    const first = await answer(task, 'Blue.', screen, byPerson(), mutation);
    expect(await answer(task, 'Blue.', screen, byPerson(), mutation)).toMatchObject(first);
    expect(first).toMatchObject({ affectedCount: 1, leftOpen: [] });
  });

  it('a craft\'s request to approve is not named among them: that is answered in the craft', async () => {
    const approval = await raise(craft, `craft_approval:${craft}:1`, 'Approve the prototype');
    const wording = await ask(craft, 'Is the wording right?');
    expect(await answer(craft, null, await saw(approval, wording))).toMatchObject({ affectedCount: 1, leftOpen: [] });
    expect(await statusOf(approval, wording)).toEqual(['open', 'resolved']);
    await asOwner(`update public.attention_requests set status = 'cleared' where id = $1`, [approval]);
  });

  it('over the operation the app calls', async () => {
    const [read, late] = [await ask(task, 'Which colour?'), await ask(task, 'Which font?')];
    const answered = await resolveEntity(task, { resolutionNote: 'Blue.', requests: await saw(read) });
    expect(answered).toMatchObject({ affectedCount: 1, leftOpen: [late], entity: { id: task, badges: { attention: { pendingCount: 1, latestReason: 'Which font?' } } } });
    expect(await statusOf(read, late)).toEqual(['resolved', 'open']);
    const all = await resolveEntity(task, {});
    expect(all.affectedCount).toBe(1);
    expect(all).not.toHaveProperty('leftOpen');
  });
});

describe('a question on an agent\'s own session', () => {
  it('counts on the task while the session works on it and on the session after that, and is answered there', async () => {
    const worker = randomUUID();
    await asOwner(`insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'work_session',3,$3)`, [worker, space, person]);
    await asOwner(`insert into public.work_sessions(entity_id,title,status) values($1,'Paint','running')`, [worker]);
    await asOwner(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'working_on',$4)`, [space, worker, task, person]);
    const id = await ask(worker, 'Which colour?', worker);
    expect((await listed(id))?.rootId).toBe(task);
    // The person marks the task done: 302 ends the work and keeps its edge.
    await database.query(`select internal.end_claims(array(select id from public.edges where src_id = $1), 'task_done')`, [worker]);
    const root = (await listed(id))!.rootId!;
    expect(root).toBe(worker);
    expect(await answer(root, 'Blue.', await saw(id))).toMatchObject({ affectedCount: 1, leftOpen: [] });
    expect(await statusOf(id)).toEqual(['resolved']);
  });
});

describe('what one place alone answers', () => {
  it('stays when everything on the item is resolved, whoever does it: an offered bridge', async () => {
    const offer = await raise(task, `bridge.handover:${randomUUID()}`, 'Olive offers you the bridge');
    await asOwner('update public.attention_requests set assignee_id = $2 where id = $1', [offer, person]);
    for (const claims of [byPerson(), byPerson({ authKind: 'cli' }), byAgent(otherSession)]) {
      const wording = await ask(task, 'Is the wording right?');
      expect(await answer(task, null, undefined, claims)).toMatchObject({ affectedCount: 1 });
      expect(await statusOf(offer, wording)).toEqual(['open', 'resolved']);
    }
    // Named it stays too, and the app is told beforehand.
    expect(await answer(task, null, await saw(offer))).toMatchObject({ affectedCount: 0, leftOpen: [] });
    expect(await listed(offer)).toMatchObject({ signal: 'bridge.handover', staysOpen: true });
    expect(await listed(await ask(task, 'Is the wording right?'))).toMatchObject({ staysOpen: false });
    // By its id, as an approval of a craft (473): the one it was offered to, and nobody else.
    const [{ version }] = await saw(offer) as [Saw];
    const putAway = (claims: DbClaims) => codeOf(db.rpc(claims, 'public.update_attention_request', [offer, version, null, null, 'dismissed', null, null, null]));
    for (const claims of [byAgent(), byPerson({ identityId: colleagueIdentity })]) expect(await putAway(claims)).toBe('forbidden');
    expect(await statusOf(offer)).toEqual(['open']);
    expect(await putAway(byPerson())).toBeNull();
    expect(await statusOf(offer)).toEqual(['dismissed']);
  });
});

describe('a note reaches whoever asked', () => {
  it('the session that ran into it, though tm8 raised it; without a note nothing is sent', async () => {
    const conflict = (flow: string) => raise(session, `conflict:${task}:${flow}`, 'Merge conflict in refund.ts', session);
    await conflict('merge');
    expect(await sent((await answer(session, 'Keep ours.')).resolutionBatchId)).toEqual([[session, 'Attention resolved by Person: "Merge conflict in refund.ts"\n\nKeep ours.']]);
    await conflict('stash_pop');
    expect(await sent((await answer(session, null)).resolutionBatchId)).toEqual([]);
  });

  it('the work item when nobody asked, and once', async () => {
    await raise(task, `depends_on:${randomUUID()}`, 'Blocked by: The way there');
    await raise(task, `depends_on:${randomUUID()}`, 'Blocked by: Another way');
    const [[where, words], ...more] = await sent((await answer(task, 'Go on without it.')).resolutionBatchId) as [[string, string]];
    expect([where, more]).toEqual([task, []]);
    expect(words).toMatch(/^Attention resolved by Person \(2 requests\):\n- "Blocked by: .*"\n- "Blocked by: .*"\n\nGo on without it\.$/);

    await raise(task, `depends_on:${randomUUID()}`, 'Blocked by: The way there');
    expect(await sent((await answer(task, null)).resolutionBatchId)).toEqual([]);
  });

  it('and not the work item too when a session asked: it hears it once', async () => {
    await raise(task, `depends_on:${randomUUID()}`, 'Blocked by: The way there');
    await ask(task, 'Wait for it?');
    expect(await sent((await answer(task, 'Go on without it.')).resolutionBatchId)).toEqual([[session, 'Attention resolved by Person: "Wait for it?"\n\nGo on without it.']]);
  });

  it('the work item when the session that asked has ended', async () => {
    await ask(task, 'Which colour?', endedSession);
    expect(await sent((await answer(task, 'Blue.')).resolutionBatchId)).toEqual([[task, 'Attention resolved by Person: "Which colour?"\n\nBlue.']]);
  });
});

describe('an answer in a person\'s name is that person\'s', () => {
  it.each<[string, Partial<DbClaims>]>([
    ['a tool run', { authKind: 'cli', workSessionId: otherSession }],
    ['a caller through a space link', { authKind: 'link', sessionSpaceId: space }],
  ])('%s gives none, not on the work item and not by its id', async (_who, over) => {
    const id = await ask(task, 'May I drop the table?');
    const [screen] = await saw(id) as [Saw];
    for (const requests of [undefined, [screen]]) expect(await codeOf(answer(task, 'Yes.', requests, byPerson(over)))).toBe('forbidden');
    for (const status of ['resolved', 'dismissed']) {
      expect(await codeOf(db.rpc(byPerson(over), 'public.update_attention_request', [id, screen.version, null, null, status, 'Yes.', null, null]))).toBe('forbidden');
    }
    expect(await statusOf(id)).toEqual(['open']);
    // And it takes none back.
    const { resolutionBatchId } = await answer(task, 'No.', [screen]);
    expect(await codeOf(db.rpc(byPerson(over), 'public.unresolve_attention_batch', [resolutionBatchId, null, null]))).toBe('forbidden');
    expect(await statusOf(id)).toEqual(['resolved']);
  });

  it('a teammate still answers in its own name, and says so', async () => {
    const id = await ask(task, 'Which colour?');
    expect(await sent((await answer(task, 'Blue.', await saw(id), byAgent(otherSession))).resolutionBatchId))
      .toEqual([[session, 'Attention resolved by Builder: "Which colour?"\n\nBlue.']]);
  });
});

describe('the request to sign in to a space link again is tm8\'s own', () => {
  it('is for the member whose login it is, one for each, and is gone once they are signed in', async () => {
    const id = await link();
    await goStale(id, 'signed_out');
    await goStale(id, 'signed_out', byPerson({ identityId: colleagueIdentity }));
    const [request, theirs, ...more] = await openOn(id);
    expect(more).toEqual([]);
    expect(request).toMatchObject({ reason: SIGNED_OUT, assignee_id: person, origin: 'system', signal: 'space_link', action_type: 'unblock' });
    expect(theirs).toMatchObject({ reason: SIGNED_OUT, assignee_id: colleague });
    await signIn(id, person);
    expect((await openOn(id)).map((row) => row.id)).toEqual([theirs!.id]);
    expect(await statusOf(request!.id)).toEqual(['cleared']);
  });

  it('asked again it is the same request, in the words for what is wrong now', async () => {
    const id = await link();
    await goStale(id, 'unreachable');
    const [first] = await openOn(id);
    expect(first!.reason).toBe(UNREACHABLE);
    await goStale(id, 'signed_out');
    expect((await openOn(id)).map((row) => [row.id, row.reason])).toEqual([[first!.id, SIGNED_OUT]]);
  });

  it('is gone when the member takes the link away', async () => {
    const id = await link();
    await goStale(id, 'signed_out');
    await db.rpc(byPerson(), 'public.remove_space_link', [id, null]);
    expect(await openOn(id)).toEqual([]);
  });

  it('a session changes neither its words nor its points', async () => {
    const id = await link();
    await goStale(id, 'signed_out');
    const [request] = await openOn(id);
    const [{ version }] = await saw(request!.id) as [Saw];
    for (const [words, points] of [['All links are fine.', null], [null, 1]]) {
      expect(await codeOf(db.rpc(byAgent(), 'public.update_attention_request', [request!.id, version, words, points, null, null, null, null]))).toBe('forbidden');
    }
    expect(await openOn(id)).toEqual([request]);
  });

  it('the open ones from before have it too: with tm8\'s words, and gone where nothing is wrong any more', async () => {
    for (const name of ['plain', 'reworded'] as const) {
      expect(await openOn(before[name].link)).toEqual([{
        id: before[name].request, reason: SIGNED_OUT, assignee_id: person, origin: 'system', signal: 'space_link', action_type: 'unblock',
      }]);
      await signIn(before[name].link, person);
    }
    expect(await statusOf(before.plain.request, before.reworded.request, before.signedIn.request, before.gone.request)).toEqual(Array(4).fill('cleared'));
    // What a member asked themselves stays theirs.
    expect(await openOn(before.ownQuestion.link)).toEqual([expect.objectContaining({ id: before.ownQuestion.request, origin: 'human', signal: null, reason: 'Do we still need this link?' })]);
  });
});

describe('every request tm8 raises carries its mark', () => {
  it('or the table refuses it', async () => {
    const without = asOwner(`insert into public.attention_requests(space_id,entity_id,reason,points,requested_by,origin) values($1,$2,'Look here',40,$3,'system')`, [space, task, person]);
    expect(await codeOf(without)).toBe('23514');
  });

  it('and whatever writes a request gives it one, but the door people and agents ask through', async () => {
    const writers = await asOwner<{ name: string; marks: boolean }>(
      `select p.proname as name, p.prosrc like '%signal_key%' as marks from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'internal') and p.prosrc ~* 'insert\\s+into\\s+(public\\.)?attention_requests\\s*\\(' order by 1`);
    expect(writers.length).toBeGreaterThan(2);
    expect(writers.filter((writer) => !writer.marks).map((writer) => writer.name)).toEqual([]);
    // 474 names the column in the public door, to leave tm8's own out of what it compares with.
    expect(writers.map((writer) => writer.name)).toContain('create_attention_request');
    const [door] = await asOwner<{ src: string }>(`select prosrc src from pg_proc where proname = 'create_attention_request'`);
    expect(/insert into public\.attention_requests\(([^)]*)\)/.exec(door!.src)![1]).not.toContain('signal_key');
  });
});
