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

describe('who asked', () => {
  it('a session uses a private login only for its own person, a shared one for any member, and neither once an outsider wrote last', async () => {
    const mine = await store.save(person(owner), space, input()); const shared = await store.save(person(owner), space, input({ username: 'team@example.com', visibility: 'space' }));
    const at = { workSessionId: await workSession(space, owner) };
    const writes = (author: string) => asOwner(async c => {
      const id = randomUUID(); await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'message',$3)", [id, space, author]);
      await c.query("insert into public.messages(entity_id,anchor_id,author_id,body) values($1,$2,$3,'please')", [id, at.workSessionId, author]);
    });
    const { rows: members } = await asOwner(c => c.query('select identity_id, entity_id from public.members where space_id=$1', [space]));
    const memberOf = (identity: string) => members.find(m => m.identity_id === identity).entity_id as string;
    const uses = async () => { const { askedBy, logins } = await store.find(agent(owner), space, SITE, at); return [askedBy, ...logins.map(l => l.id).sort()]; };
    const both = [mine.id, shared.id].sort();
    expect(await uses()).toEqual(['launcher', ...both]);
    await writes(memberOf(colleague)); expect(await uses()).toEqual(['member', shared.id]);
    await refused(store.open(agent(owner), space, mine.id, SITE, at), 'not_found'); expect((await store.open(agent(owner), space, shared.id, SITE, at)).username).toBe('team@example.com');
    await writes(memberOf(owner)); expect(await uses()).toEqual(['launcher', ...both]); expect(await store.mayContinue({ identityId: owner, sessionSpaceId: space }, at.workSessionId)).toBe(true);
    // A bridge is the author of what someone outside the space writes in its WhatsApp or Slack group.
    const bridge = randomUUID();
    await scratch.transaction(async c => { await c.query('set local session_replication_role = replica'); await c.query("insert into public.entities(id,space_id,kind,created_by,position) values($1,$2,'bridge',$3,0)", [bridge, space, memberOf(owner)]); });
    await writes(bridge);
    for (const run of [uses(), store.open(agent(owner), space, shared.id, SITE, at)]) await refused(run, 'forbidden', 'asked_by_outsider');
    expect(await store.mayContinue({ identityId: owner, sessionSpaceId: space }, at.workSessionId)).toBe(false);
    await writes(memberOf(owner)); expect(await uses()).toEqual(['launcher', ...both]);

    // Handing the browsing to another session changes nothing: the last person anywhere up the line still decides.
    const [worker, helper] = [await workSession(space, owner), await workSession(space, owner)];
    await scratch.transaction(async c => { await c.query('set local session_replication_role = replica');
      for (const [child, parent] of [[worker, at.workSessionId], [helper, worker]]) await c.query("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'launched_by',$4)", [space, child, parent, memberOf(owner)]); });
    const below = async () => (await store.find(agent(owner), space, SITE, { workSessionId: helper }).catch((e: { details: { reason: string } }) => ({ askedBy: e.details.reason }))).askedBy;
    expect(await below()).toBe('launcher');
    await writes(bridge); expect(await below()).toBe('asked_by_outsider'); await writes(memberOf(colleague)); expect(await below()).toBe('member');
    await writes(memberOf(owner)); expect(await below()).toBe('launcher');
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
