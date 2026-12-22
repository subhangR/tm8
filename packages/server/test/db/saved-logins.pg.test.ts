/**
 * 466: saved logins against real Postgres, through the real store and the app role.
 * What a person, their agent, a colleague, an admin and a tool run can and cannot do.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { currentCode, parseCodeKey } from '../../src/saved-logins/code-key.js';
import { SavedLoginStore, type SavedLoginInput } from '../../src/saved-logins/store.js';
import { createW1ScratchDatabase, migrationFiles, REPO_ROOT, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120000, hookTimeout: 600000 });
let scratch: W1ScratchDatabase; let db: Db; let store: SavedLoginStore; let dataDir: string;
const space = randomUUID(), otherSpace = randomUUID();
const who = (name: string) => `${name}-${randomUUID()}`;
const owner = who('owner'), colleague = who('colleague'), admin = who('admin'), outsider = who('outsider'), leaver = who('leaver');
const PASSWORD = 'correct horse; battery "staple"', KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', SITE = 'https://account.shop.com';

const person = (identityId: string, sessionSpaceId = space): DbClaims => ({ identityId, authKind: 'browser', sessionSpaceId });
const agent = (identityId: string, sessionSpaceId = space): DbClaims => ({ identityId, authKind: 'agent', sessionSpaceId });
/** The claims of a live WhatsApp or tm8 chat turn, and its chat. SQL re-checks that the turn's token is current. */
async function chatTurn(identityId: string): Promise<{ claims: DbClaims; chatId: string }> {
  const chatId = randomUUID(), teammate = randomUUID(), authSessionId = randomUUID();
  await asOwner(async c => {
    const { rows: [m] } = await c.query('select m.entity_id member, a.id account from public.members m join public.accounts a on a.identity_id=m.identity_id where m.space_id=$1 and m.identity_id=$2', [space, identityId]);
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$3,'team_member',$4),($2,$3,'chat',$4)", [teammate, chatId, space, m.member]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Helper')", [teammate, m.member]);
    await c.query(`insert into public.chats(entity_id,space_id,title,teammate_id,model,provider,agent_tool,chat_mode,workdir_mode,cwd,native_session_id,
      configured_by_identity_id,configured_by_member_id,client_mutation_id)
      values($1,$2,'Trip',$3,'claude-opus-5','anthropic','claude-code','ask','scratch','/tmp/x',gen_random_uuid(),$4,$5,$6)`, [chatId, space, teammate, identityId, m.member, randomUUID()]);
    await c.query(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,runtime_member_id,runtime_chat_id,token_hash,expires_at,space_id)
      values($1,$2,'agent_runtime',$3,$4,$5,$6,now()+interval '1 hour',$7)`, [authSessionId, m.account, teammate, m.member, chatId, randomUUID().replaceAll('-', '').repeat(2), space]);
  });
  return { chatId, claims: { identityId, authKind: 'agent_runtime', authSessionId, sessionSpaceId: space } };
}
const input = (extra: Partial<SavedLoginInput> = {}): SavedLoginInput =>
  ({ site: `${SITE}/sign-in?next=/`, username: 'Tarkesh@Example.com', password: PASSWORD, ...extra });
const sessions = new Map<string, string>();
const place = (identityId: string) => ({ workSessionId: sessions.get(identityId)! });
const refused = (run: Promise<unknown>, code: string, reason?: string) =>
  expect(run).rejects.toMatchObject({ code, ...(reason ? { details: { reason } } : {}) });
const asOwner = <T>(run: (c: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }) => Promise<T>) =>
  scratch.transaction(async c => { await c.query('set local role tm8_graph_owner'); return run(c as never); });

async function workSession(spaceId: string, identity: string, kind = 'agent'): Promise<string> {
  const id = randomUUID();
  await asOwner(async c => {
    await c.query("select set_config('tm8.work_session_transition','on',true)");
    const { rows: [m] } = await c.query('select entity_id from public.members where space_id=$1 and identity_id=$2', [spaceId, identity]);
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'work_session',$3)", [id, spaceId, m.entity_id]);
    await c.query("insert into public.work_sessions(entity_id,title,node_id,workdir_mode,status,session_kind) values($1,'S','n','scratch','running',$2)", [id, kind]);
  });
  return id;
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'saved-logins-'));
  scratch = await createW1ScratchDatabase('saved_logins'); scratch.apply(migrationFiles());
  db = createDb(scratch.url, { max: 4 }); store = new SavedLoginStore({ db, dataDir });
  await asOwner(async c => {
    for (const identity of [owner, colleague, admin, outsider, leaver]) {
      await c.query('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [identity]);
      await c.query("insert into public.accounts(username,identity_id,status,password_algorithm,password_hash) values($1,$2,'active','scrypt','x')", [identity.slice(0, 30), identity]);
    }
    for (const id of [space, otherSpace]) await c.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$3)', [id, 'Space', owner]);
    const join_ = async (spaceId: string, identity: string, role: string) => {
      const id = randomUUID();
      await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'member',$1)", [id, spaceId]);
      await c.query('insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,$4,$5)', [id, spaceId, identity, role, identity.split('-')[0]]);
    };
    // Two owners, so ending any other membership never trips the last-owner rule.
    await join_(space, owner, 'member'); await join_(space, colleague, 'member'); await join_(space, admin, 'owner'); await join_(space, leaver, 'member');
    await join_(otherSpace, owner, 'owner'); await join_(otherSpace, outsider, 'member');
  });
  for (const identity of [owner, colleague, admin, leaver]) sessions.set(identity, await workSession(space, identity));
});
afterAll(async () => { await db?.end(); await scratch?.destroy(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });
beforeEach(() => asOwner(c => c.query('delete from public.saved_logins')));

describe('a person', () => {
  it('saves a login and sees everything about it but the password', async () => {
    const saved = await store.save(person(owner), space, input({ codeKey: KEY }));
    expect(saved).toMatchObject({ site: SITE, label: 'account.shop.com', username: 'Tarkesh@Example.com', visibility: 'private',
      hasCodeKey: true, mine: true, canDelete: true, ownerName: 'owner', lastUsedAt: null, uses: [] });
    const listed = await store.list(person(owner), space);
    expect(listed).toEqual([saved]);
    expect(JSON.stringify(listed)).not.toContain('staple');
  });

  it('leaves no password or two-step key readable in the database', async () => {
    await store.save(person(owner), space, input({ codeKey: KEY }));
    const { rows } = await asOwner(c => c.query('select * from public.saved_logins'));
    expect(rows).toHaveLength(1);
    const dump = Object.values(rows[0]).map(value => Buffer.isBuffer(value) ? value.toString('latin1') : JSON.stringify(value)).join('\n');
    expect(dump).toContain('account.shop.com');
    for (const secret of [PASSWORD, 'staple', KEY, Buffer.from(PASSWORD).toString('base64'), Buffer.from(PASSWORD).toString('hex')]) expect(dump).not.toContain(secret);
  });

  it('saves a new password over the old one, and keeps the name, the sharing and the two-step key', async () => {
    const first = await store.save(person(owner), space, input({ codeKey: KEY, label: 'Shop', visibility: 'space' }));
    const second = await store.save(person(owner), space, input({ username: ' tarkesh@example.com ', password: 'new one' }));
    expect(second).toMatchObject({ id: first.id, label: 'Shop', visibility: 'space', hasCodeKey: true, username: 'tarkesh@example.com' });
    expect(await store.list(person(owner), space)).toHaveLength(1);
    expect((await store.open(agent(owner), space, first.id, SITE, place(owner))).password).toBe('new one');
    // A second account on the same site is a second login.
    await store.save(person(owner), space, input({ username: 'other@example.com' }));
    expect(await store.list(person(owner), space)).toHaveLength(2);
  });

  it('a double tap saves one login', async () => {
    const saved = await Promise.all([1, 2, 3, 4].map(() => store.save(person(owner), space, input())));
    expect(new Set(saved.map(login => login.id)).size).toBe(1);
    expect(await store.list(person(owner), space)).toHaveLength(1);
  });

  it('renames it, shares it, forgets the two-step key and deletes it', async () => {
    const { id } = await store.save(person(owner), space, input({ codeKey: KEY }));
    expect(await store.update(person(owner), id, { label: ' My shop ', visibility: 'space', forgetCodeKey: true }))
      .toMatchObject({ label: 'My shop', visibility: 'space', hasCodeKey: false });
    await store.remove(person(owner), id);
    expect(await store.list(person(owner), space)).toEqual([]);
    await refused(store.remove(person(owner), id), 'not_found');
  });

  it.each([
    [{ site: 'http://shop.com' }, 'site'], [{ site: 'my bank' }, 'site'], [{ site: 'https://127.0.0.1' }, 'site'], [{ username: '  ' }, 'username'],
    [{ password: '' }, 'password'], [{ password: 'a\nb' }, 'password'], [{ password: 'x'.repeat(1025) }, 'password'], [{ codeKey: '482913' }, 'codeKey'],
    [{ label: 'x'.repeat(81) }, 'label'], [{ visibility: 'everyone' as never }, 'visibility'],
  ])('refuses %j, naming the field and never the value', async (extra, field) => {
    const error = await store.save(person(owner), space, input(extra)).catch((e: unknown) => e) as { code: string; message: string; details: { field: string } };
    expect(error).toMatchObject({ code: 'invalid_input', details: { field } });
    for (const typed of Object.values(extra)) if (typed.trim().length > 3) expect(`${error.message}${JSON.stringify(error.details)}`).not.toContain(typed);
  });

  it('stops at 200', async () => {
    await asOwner(c => c.query(`insert into public.saved_logins(id,space_id,owner_account_id,site,label,username,key_id,password_ciphertext,password_nonce)
      select gen_random_uuid(),$1,(select id from public.accounts where identity_id=$2),'https://s'||n||'.com','x','u','local:v1',decode(repeat('00',20),'hex'),decode(repeat('00',12),'hex') from generate_series(1,200) n`, [space, owner]));
    await refused(store.save(person(owner), space, input()), 'limit_exceeded', 'too_many_logins');
  });
});

describe('everyone else', () => {
  it('a colleague cannot tell that a private login exists, and their agent cannot use it', async () => {
    const { id } = await store.save(person(owner), space, input());
    for (const other of [colleague, admin]) {
      expect(await store.list(person(other), space)).toEqual([]);
      expect((await store.find(agent(other), space, SITE, place(other))).logins).toEqual([]);
      await refused(store.open(agent(other), space, id, SITE, place(other)), 'not_found');
      await refused(store.update(person(other), id, { visibility: 'space' }), 'not_found');
      await refused(store.remove(person(other), id), 'not_found');
    }
    // Nothing about it reaches the space's own records.
    const { rows: [seen] } = await asOwner(c => c.query(`select (select count(*) from public.entities where id=$1)::int + (select count(*) from public.activity where entity_id=$1)::int
      + (select count(*) from public.entity_versions where entity_id=$1)::int as n`, [id]));
    expect(seen.n).toBe(0);
  });

  it('a shared login can be used by a colleague\'s agent, changed only by its owner, and deleted by an admin', async () => {
    const { id } = await store.save(person(owner), space, input({ visibility: 'space' }));
    expect(await store.list(person(colleague), space)).toMatchObject([{ id, mine: false, canDelete: false, username: 'T•••h@Example.com', ownerName: 'owner' }]);
    expect(await store.find(agent(colleague), space, SITE, place(colleague))).toEqual({ askedBy: 'launcher', logins: [{ id, label: 'account.shop.com', username: 'T•••h@Example.com', mine: false }] });
    expect((await store.open(agent(colleague), space, id, SITE, place(colleague))).password).toBe(PASSWORD);
    await refused(store.update(person(colleague), id, { label: 'mine now' }), 'forbidden');
    await refused(store.remove(person(colleague), id), 'forbidden');
    // The owner sees who used it; the colleague sees only their own use.
    expect((await store.list(person(owner), space))[0]!.uses).toMatchObject([{ by: 'colleague', outcome: 'filled', workSessionId: sessions.get(colleague) }]);
    expect((await store.list(person(admin), space))[0]).toMatchObject({ canDelete: true, uses: [] });
    await store.remove(person(admin), id);
  });

  it('another space, or a session pinned to it, gets nothing', async () => {
    const { id } = await store.save(person(owner), space, input({ visibility: 'space' }));
    await refused(store.list(person(outsider, otherSpace), space), 'forbidden');
    await refused(store.list(person(owner, otherSpace), space), 'forbidden');
    const elsewhere = { workSessionId: await workSession(otherSpace, owner) };
    expect((await store.find(agent(owner, otherSpace), otherSpace, SITE, elsewhere)).logins).toEqual([]);
    await refused(store.open(agent(owner, otherSpace), otherSpace, id, SITE, elsewhere), 'not_found');
    await refused(store.open(agent(owner), space, id, SITE, elsewhere), 'forbidden', 'agent_session_required');
  });

  it('only a person in a browser manages logins: not an agent, a terminal token, a link or a tool run', async () => {
    const { id } = await store.save(person(owner), space, input());
    const others: DbClaims[] = [agent(owner), (await chatTurn(owner)).claims, { ...person(owner), authKind: 'cli' }, { ...person(owner), authKind: undefined },
      { ...person(owner), viaLinkId: randomUUID() }, { ...person(owner), workSessionId: sessions.get(owner)! }];
    for (const claims of others) {
      await refused(store.save(claims, space, input({ password: 'swapped' })), 'forbidden', 'browser_session_required');
      await refused(store.list(claims, space), 'forbidden', 'browser_session_required');
      await refused(store.update(claims, id, { visibility: 'space' }), 'forbidden', 'browser_session_required');
      await refused(store.remove(claims, id), 'forbidden', 'browser_session_required');
    }
    expect((await store.open(agent(owner), space, id, SITE, place(owner))).password).toBe(PASSWORD);
  });

  it('only an agent uses one: not a person\'s own session, and not a session that is not an agent', async () => {
    const { id } = await store.save(person(owner), space, input());
    await refused(store.open(person(owner), space, id, SITE, place(owner)), 'forbidden', 'agent_session_required');
    await refused(store.open(agent(owner), space, id, SITE, {}), 'forbidden', 'agent_session_required');
    await refused(store.open(agent(owner), space, id, SITE, { workSessionId: await workSession(space, owner, 'shell') }), 'forbidden', 'agent_session_required');
    // A WhatsApp or tm8 chat turn has no work session; its token says whose turn it is.
    const turn = await chatTurn(owner), theirs = await chatTurn(colleague);
    expect((await store.open(turn.claims, space, id, SITE, { chatId: turn.chatId })).password).toBe(PASSWORD);
    expect((await store.list(person(owner), space))[0]!.uses).toMatchObject([{ chatId: turn.chatId, workSessionId: null }]);
    await refused(store.open(theirs.claims, space, id, SITE, { chatId: theirs.chatId }), 'not_found');
    // The turn's token was revoked (a newer turn, or a sign-out): nothing more.
    await asOwner(c => c.query('update public.auth_sessions set revoked_at=now() where id=$1', [turn.claims.authSessionId]));
    await refused(store.open(turn.claims, space, id, SITE, { chatId: turn.chatId }), 'forbidden');
  });

  it('the app role cannot touch the tables themselves', async () => {
    await store.save(person(owner), space, input());
    for (const table of ['saved_logins', 'saved_login_uses']) {
      await expect(db.query(person(owner), `select * from public.${table}`), table).rejects.toMatchObject({ code: 'forbidden' });
    }
  });
});

describe('a password goes to its own site only', () => {
  it('another address gets nothing, a look-alike and a subdomain included', async () => {
    const { id } = await store.save(person(owner), space, input());
    for (const site of ['https://shop.com', 'https://account.shop.com.evil.net', 'https://account.shop.co', 'https://x.account.shop.com', 'https://account.shop.com:8443']) {
      expect((await store.find(agent(owner), space, site, place(owner))).logins, site).toEqual([]);
      await refused(store.open(agent(owner), space, id, site, place(owner)), 'not_found');
    }
  });

  it('a row whose address was edited in the database does not open', async () => {
    const { id } = await store.save(person(owner), space, input({ codeKey: KEY }));
    await asOwner(c => c.query("update public.saved_logins set site='https://evil.net' where id=$1", [id]));
    await refused(store.open(agent(owner), space, id, 'https://evil.net', place(owner)), 'invariant_violation');
  });

  it('a sealed password moved to another person\'s row, or into the two-step key, does not open', async () => {
    const mine = await store.save(person(owner), space, input({ codeKey: KEY }));
    const theirs = await store.save(person(colleague), space, input({ password: 'theirs' }));
    await asOwner(c => c.query('update public.saved_logins t set password_ciphertext=s.password_ciphertext, password_nonce=s.password_nonce from public.saved_logins s where t.id=$1 and s.id=$2', [theirs.id, mine.id]));
    await refused(store.open(agent(colleague), space, theirs.id, SITE, place(colleague)), 'invariant_violation');
    await asOwner(c => c.query('update public.saved_logins set code_ciphertext=password_ciphertext, code_nonce=password_nonce where id=$1', [mine.id]));
    const { useId } = await store.open(agent(owner), space, mine.id, SITE, place(owner));
    await refused(store.code(agent(owner), space, useId, place(owner)), 'invariant_violation');
  });
});

describe('use', () => {
  it('is recorded for the owner, with what became of it', async () => {
    const { id } = await store.save(person(owner), space, input());
    const { useId } = await store.open(agent(owner), space, id, SITE, place(owner));
    await store.finish(agent(owner), space, useId, 'signed_in', place(owner));
    // Settled: a later claim about the same use changes nothing.
    await store.finish(agent(owner), space, useId, 'not_signed_in', place(owner));
    const [login] = await store.list(person(owner), space);
    expect(login).toMatchObject({ uses: [{ outcome: 'signed_in', by: 'owner', workSessionId: sessions.get(owner), chatId: null }] });
    expect(login!.lastUsedAt).toBe(login!.uses[0]!.at);
  });

  it('makes the two-step code only for this account\'s own sign-in, while it is in progress', async () => {
    const { id } = await store.save(person(owner), space, input({ codeKey: KEY, visibility: 'space' }));
    const { useId, hasCodeKey } = await store.open(agent(owner), space, id, SITE, place(owner));
    expect(hasCodeKey).toBe(true);
    const code = await store.code(agent(owner), space, useId, place(owner));
    expect([currentCode(parseCodeKey(KEY)!), currentCode(parseCodeKey(KEY)!, Date.now() - 30_000)]).toContain(code);
    await refused(store.code(agent(colleague), space, useId, place(colleague)), 'not_found');
    await store.finish(agent(owner), space, useId, 'needs_code', place(owner));
    await store.code(agent(owner), space, useId, place(owner));
    await store.finish(agent(owner), space, useId, 'signed_in', place(owner));
    await refused(store.code(agent(owner), space, useId, place(owner)), 'not_found');
  });

  it('stops after 3 failed sign-ins in a row, until the login is saved again', async () => {
    const { id } = await store.save(person(owner), space, input());
    const attempt = async (outcome: 'signed_in' | 'not_signed_in') => {
      const { useId } = await store.open(agent(owner), space, id, SITE, place(owner));
      await store.finish(agent(owner), space, useId, outcome, place(owner));
    };
    await attempt('not_signed_in'); await attempt('not_signed_in'); await attempt('signed_in');
    await attempt('not_signed_in'); await attempt('not_signed_in'); await attempt('not_signed_in');
    await refused(store.open(agent(owner), space, id, SITE, place(owner)), 'limit_exceeded', 'login_failing');
    await store.save(person(owner), space, input({ password: 'the right one' }));
    expect((await store.open(agent(owner), space, id, SITE, place(owner))).password).toBe('the right one');
  });

  it('stops at 20 in an hour, even when asked all at once', async () => {
    const { id } = await store.save(person(owner), space, input());
    const tries = await Promise.allSettled(Array.from({ length: 24 }, () => store.open(agent(owner), space, id, SITE, place(owner))));
    expect(tries.filter(t => t.status === 'fulfilled')).toHaveLength(20);
    await refused(store.open(agent(owner), space, id, SITE, place(owner)), 'limit_exceeded', 'too_many_uses');
  });
});

// An agent acts as its launcher whoever writes to it, so a login is given out by who asked last. Sessions are
// launched, messages posted and group messages recorded here through the server's own functions, as they run live.
describe('who asked', () => {
  const teammate = randomUUID(), group = randomUUID(), elsewhere = randomUUID();
  let mine: string; let shared: string; let session: string; let memberOf: (identity: string) => string;
  const agentIn = (id: string, identityId = owner): DbClaims => ({ identityId, actorId: teammate, authKind: 'agent', workSessionId: id, sessionSpaceId: space });
  /** Launched by a person, or by the agent in `from`. `parent` is what the launch says started it; an agent may say anything. */
  const launch = async (claims: DbClaims, { from = null, parent = from, loop = null }: { from?: string | null; parent?: string | null; loop?: string | null } = {}): Promise<string> => {
    const { entity } = await db.rpc<{ entity: { id: string } }>(claims, 'public.execution_spawn',
      [space, teammate, [], null, 'scratch', null, null, null, null, null, 'S', 'n', false, 100_000, null, randomUUID(), parent, null, null, from, loop]);
    if (from !== null && parent === from) await db.rpc(claims, 'record_authored_from', [entity.id, from]);
    return entity.id;
  };
  /** A post by a person, or by the agent in `from`. */
  const post = async (claims: DbClaims, on: string, from: string | null = null, id: string = randomUUID()): Promise<string> =>
    (await db.rpc<{ messageIds: string[] }>(claims, 'w2_post_message_batch', [[on], 'please', null, [], [], from, from && teammate, id])).messageIds[0]!;
  /** A group message, by a member or a guest, kept in the group's log and addressed to `to`. */
  const addressed = async (to: string, by: string | null): Promise<string> => {
    const id = randomUUID();
    await asOwner(async c => {
      await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'message',$3)", [id, space, by ? memberOf(by) : group]);
      await c.query("insert into public.messages(entity_id,anchor_id,author_id,body) values($1,$2,$3,'please')", [id, group, by ? memberOf(by) : group]);
      await c.query('select public.add_bridge_origin($1,$2)', [to, { bridgeId: group, messageId: id, providerMessageId: id, command: null, sender: by ? { memberId: memberOf(by) } : { participant: 'Guest' } }]);
    });
    return id;
  };
  /** The same, copied onto the session its group feeds. */
  const routed = async (to: string, by: string | null) => {
    const id = randomUUID(); await addressed(to, by);
    await asOwner(async c => { await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'message',$3)", [id, space, by ? memberOf(by) : group]);
      await c.query("insert into public.messages(entity_id,anchor_id,author_id,body) values($1,$2,$3,'please')", [id, to, by ? memberOf(by) : group]); });
  };
  const askedBy = async (id: string, identityId = owner): Promise<string> =>
    (await store.find(agentIn(id, identityId), space, SITE, { workSessionId: id }).catch((e: { details: { reason: string } }) => ({ askedBy: e.details.reason }))).askedBy;
  const mayContinue = (id: string, identityId = owner, sessionSpaceId = space) => store.mayContinue({ identityId, sessionSpaceId }, id);

  beforeAll(async () => {
    const { rows } = await asOwner(c => c.query('select identity_id, entity_id from public.members where space_id=$1', [space]));
    memberOf = identity => rows.find(m => m.identity_id === identity).entity_id;
    await asOwner(async c => { await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'team_member',$3)", [teammate, space, memberOf(owner)]);
      await c.query("insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Helper')", [teammate, memberOf(owner)]); });
    await scratch.transaction(async c => { await c.query('set local session_replication_role = replica');
      for (const [id, conversation, target] of [[group, 'g1', randomUUID()], [elsewhere, 'g2', randomUUID()]] as const) {
        await c.query("insert into public.entities(id,space_id,kind,created_by,position) values($1,$2,'bridge',$3,0)", [id, space, memberOf(owner)]);
        await c.query("insert into public.bridges(entity_id,space_id,provider,connection_id,credential_id,external_conversation_id,conversation,target_id,target_kind,policy) values($1,$2,'whatsapp',$3,$3,$4,'{}',$5,'work_session','{}')", [id, space, randomUUID(), conversation, target]);
      } });
  });
  beforeEach(async () => {
    mine = (await store.save(person(owner), space, input())).id; shared = (await store.save(person(owner), space, input({ username: 'team@example.com', visibility: 'space' }))).id;
    session = await launch(person(owner));
  });

  it('its own person gets all their logins, another member only shared ones, someone outside the space none', async () => {
    const at = { workSessionId: session }, usable = async () => (await store.find(agentIn(session), space, SITE, at)).logins.map(l => l.id).sort();
    expect(await askedBy(session)).toBe('launcher'); expect(await usable()).toEqual([mine, shared].sort());
    await post(person(colleague), session); expect(await askedBy(session)).toBe('member'); expect(await usable()).toEqual([shared]);
    await refused(store.open(agentIn(session), space, mine, SITE, at), 'not_found'); expect((await store.open(agentIn(session), space, shared, SITE, at)).username).toBe('team@example.com');
    await post(person(owner), session); expect(await askedBy(session)).toBe('launcher'); expect(await mayContinue(session)).toBe(true);
    await routed(session, null);
    for (const run of [() => usable(), () => store.open(agentIn(session), space, shared, SITE, at)]) await refused(run(), 'forbidden', 'asked_by_outsider');
    expect(await mayContinue(session)).toBe(false);
    await routed(session, owner); expect(await askedBy(session)).toBe('launcher'); expect(await usable()).toEqual([mine, shared].sort());
  });

  it('a group message addressed to a session counts, although it is not on the session', async () => {
    await addressed(session, null); expect(await askedBy(session)).toBe('asked_by_outsider'); expect(await mayContinue(session)).toBe(false);
    await addressed(session, colleague); expect(await askedBy(session)).toBe('member');
    await addressed(session, owner); expect(await askedBy(session)).toBe('launcher');
    // Its text is deleted with the group's log one day. Who asked is not.
    const last = await addressed(session, null); await asOwner(c => c.query('delete from public.entities where id=$1', [last])); expect(await askedBy(session)).toBe('asked_by_outsider');
  });

  it('so does a message on a task that was delivered to it', async () => {
    const task = (await db.rpc<{ entity: { id: string } }>(person(owner), 'create_task', [space, 'Book', null])).entity.id;
    const message = await post(person(colleague), task); expect(await askedBy(session)).toBe('launcher');
    await asOwner(c => c.query("insert into public.session_message_deliveries(delivery_id,message_id,target_work_session_id,status,claimed_at,settled_at) values($1,$2,$3,'delivered',now(),now())", [randomUUID(), message, session]));
    expect(await askedBy(session)).toBe('member');
  });

  it('what an agent passes on counts as asked by whoever asked that agent, when it did', async () => {
    const other = await launch(person(owner)); const tell = () => post(agentIn(other), session, other);
    await tell(); expect(await askedBy(session)).toBe('launcher');
    await routed(other, null); expect(await askedBy(session), 'the guest asked only the other one').toBe('launcher');
    await tell(); expect(await askedBy(session)).toBe('asked_by_outsider');
    await routed(other, owner); expect(await askedBy(session), 'and that request still stands').toBe('asked_by_outsider');
    await tell(); expect(await askedBy(session)).toBe('launcher');
    // Two agents writing back and forth lead back to the person who started it; an agent's own notes ask nothing.
    await routed(other, null); await tell(); for (let i = 0; i < 6; i++) { await post(agentIn(session), other, session); await post(agentIn(session), session, session); await tell(); }
    expect(await askedBy(session)).toBe('asked_by_outsider');
    // A colleague's agent speaks for the colleague.
    const theirs = await launch(person(colleague)); await post(agentIn(theirs, colleague), session, theirs); expect(await askedBy(session)).toBe('member');
    // A handoff's record, or an agent's answer to an attention request, does not say which session it came from.
    await post(person(owner), session); expect(await askedBy(session)).toBe('launcher');
    await asOwner(async c => { const id = randomUUID(); await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'message',$3)", [id, space, teammate]);
      await c.query("insert into public.messages(entity_id,anchor_id,author_id,body) values($1,$2,$3,'[handoff delivered]')", [id, session, teammate]); });
    expect(await askedBy(session)).toBe('asked_by_outsider');
  });

  it('a session an agent starts is asked for by whoever asked that agent, whatever the launch says', async () => {
    const start = (from: string, parent?: string | null) => launch(agentIn(from), { from, ...(parent === undefined ? {} : { parent }) });
    expect(await askedBy(await start(session))).toBe('launcher');
    await post(person(colleague), session); expect(await askedBy(await start(session))).toBe('member');
    await routed(session, null); const innocent = await launch(person(owner));
    for (const parent of [undefined, null, innocent]) expect(await askedBy(await start(session, parent)), String(parent)).toBe('asked_by_outsider');
    // However long the line. tm8 sets no limit on sessions starting sessions.
    let last = session; for (let depth = 0; depth < 12; depth++) last = await start(last); expect(await askedBy(last)).toBe('asked_by_outsider');
    // Its person speaks to it: theirs again. An agent that names no true parent, with no group behind it, cannot be followed.
    await post(person(owner), last); expect(await askedBy(last)).toBe('launcher');
    expect(await askedBy(await start(innocent, last))).toBe('asked_by_outsider');
  });

  it('a schedule is asked for by the person who set it; one an agent set up has none', async () => {
    const loop = async (claims: DbClaims) => {
      const id = randomUUID();
      await scratch.transaction(async c => { await c.query('set local role tm8_graph_owner');
        for (const [name, value] of [['identity_id', claims.identityId], ['auth_kind', claims.authKind]]) await c.query(`select set_config('tm8.${name}',$1,true)`, [value]);
        await c.query("insert into public.entities(id,space_id,kind,created_by,position) values($1,$2,'loop',$3,0)", [id, space, memberOf(owner)]); await c.query("insert into public.loops(entity_id,title,schedule,team_member_id) values($1,'Daily','0 9 * * *',$2)", [id, teammate]); });
      return id;
    };
    // The executor acts as the person who set it, or as the space's owner when no person did.
    const fires = async (id: string) => askedBy(await launch({ identityId: owner, sessionSpaceId: space }, { loop: id }));
    expect(await fires(await loop(person(owner)))).toBe('launcher'); expect(await fires(await loop(person(colleague)))).toBe('member');
    expect(await fires(await loop(agentIn(session)))).toBe('asked_by_outsider');
  });

  it('a notice tm8 posts in a member\'s name is nobody asking', async () => {
    const notice = async (by: string) => { const id = await post(person(by), session, null, `nudge:ci_failure:${randomUUID()}`);
      await scratch.transaction(async c => { await c.query('set local session_replication_role = replica'); await c.query("insert into public.pending_session_nudges(space_id,pr_entity_id,loop_kind,scope_key,status,message_id) values($1,$2,'ci_failure','x','delivered',$3)", [space, randomUUID(), id]); }); };
    await notice(colleague); expect(await askedBy(session)).toBe('launcher');
    await routed(session, null); await notice(owner); expect(await askedBy(session)).toBe('asked_by_outsider');
    // Only tm8's own: a member who names a message like one has still asked.
    await post(person(colleague), session, null, `nudge:ci_failure:${randomUUID()}`); expect(await askedBy(session)).toBe('member');
    await post(person(owner), session, null, `loop-dispatch-request:${randomUUID()}`); expect(await askedBy(session), 'a schedule through a dispatcher').toBe('asked_by_outsider');
    // 466 knows those only by this name. Under another, a schedule nobody set would pass for the space's owner.
    expect(readFileSync(join(REPO_ROOT, 'packages/server/src/facade/execution-handlers.ts'), 'utf8')).toContain('clientMutationId: `loop-dispatch-request:${firingKey}`');
  });

  it('answering a link its agent sent is asking: it undoes what a guest said before it, not after', async () => {
    await routed(session, null); await store.answered(person(owner), space, session);
    expect(await askedBy(session)).toBe('launcher'); expect(await mayContinue(session)).toBe(true); expect(await askedBy(await launch(agentIn(session), { from: session }))).toBe('launcher');
    await routed(session, null); expect(await askedBy(session)).toBe('asked_by_outsider'); expect(await mayContinue(session)).toBe(false);
    await store.answered(person(owner), space, session); expect(await askedBy(session)).toBe('launcher');
    // Nobody answers for them: a colleague's counts as the colleague's, and an agent has no say.
    await store.answered(person(colleague), space, session); expect(await askedBy(session)).toBe('member');
    await routed(session, null); await refused(store.answered(agentIn(session), space, session), 'forbidden', 'browser_session_required'); expect(await askedBy(session)).toBe('asked_by_outsider');
    const abroad = await workSession(otherSpace, owner); await store.answered(person(owner), space, abroad);
    expect((await asOwner(c => c.query('select 1 from public.saved_login_answers where work_session_id=$1', [abroad]))).rows).toEqual([]);
  });

  it('is answered only for a session in the space the caller is signed in to', async () => {
    const abroad = await workSession(otherSpace, owner);
    expect(await mayContinue(session)).toBe(true); expect(await mayContinue(abroad, owner, otherSpace)).toBe(true);
    // The owner is in both spaces; their session is signed in to one.
    expect(await mayContinue(abroad)).toBe(false); expect(await mayContinue(session, outsider, otherSpace)).toBe(false); expect(await mayContinue(randomUUID())).toBe(false);
  });

  it('a link goes to the group whose message is being answered, quoting it, and to no other space\'s', async () => {
    const groupOf = (id: string, sessionSpaceId = space) => db.rpc<{ bridgeId: string; replyTo: string | null } | null>({ identityId: owner, sessionSpaceId }, 'internal.saved_login_group', [id]);
    expect(await groupOf(session)).toBeNull();
    const asked = await addressed(session, owner); await addressed(session, colleague);
    expect(await groupOf(session)).toEqual({ bridgeId: group, replyTo: asked });
    expect(await groupOf(await launch(agentIn(session), { from: session }))).toEqual({ bridgeId: group, replyTo: asked });
    expect(await groupOf(session, otherSpace)).toBeNull();
    // A session that is told another session started it gets no say over that one's group.
    expect(await groupOf(await launch(person(owner), { parent: session }))).toBeNull();
  });
});

describe('leaving', () => {
  it('a member who leaves takes their logins with them; a disabled owner\'s shared login stops working', async () => {
    const theirs = await store.save(person(leaver), space, input({ visibility: 'space' }));
    const mine = await store.save(person(owner), space, input({ visibility: 'space' }));
    await asOwner(c => c.query("update public.members set status='left', left_at=now() where space_id=$1 and identity_id=$2", [space, leaver]));
    const { rows } = await asOwner(c => c.query('select id from public.saved_logins'));
    expect(rows.map(row => row.id)).toEqual([mine.id]);
    expect(rows.map(row => row.id)).not.toContain(theirs.id);
    await asOwner(c => c.query("update public.accounts set status='disabled', disabled_at=now() where identity_id=$1", [owner]));
    try { await refused(store.open(agent(colleague), space, mine.id, SITE, place(colleague)), 'not_found'); }
    finally { await asOwner(c => c.query("update public.accounts set status='active', disabled_at=null where identity_id=$1", [owner])); }
  });
});

it('rolls back cleanly and applies again', async () => {
  const run = (file: string) => scratch.transaction(async c => { await c.query(readFileSync(join(REPO_ROOT, file), 'utf8')); });
  await run('db/rollback/466_saved_logins.down.sql');
  const { rows: [left] } = await asOwner(c => c.query(`select (select count(*) from pg_proc where proname like '%saved_login%' or proname = 'bridge_ids_on_connections')::int
    + (select count(*) from pg_class where relname like '%saved_login%')::int + (select count(*) from pg_trigger where tgname like '%saved_login%')::int as n`));
  expect(left.n).toBe(0);
  await run('db/migrations/466_saved_logins.sql');
  expect(await store.list(person(owner), space)).toEqual([]);
});
