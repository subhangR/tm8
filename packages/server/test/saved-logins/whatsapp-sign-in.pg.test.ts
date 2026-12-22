/**
 * The whole path a person takes, on the real server and real Postgres: someone asks in a WhatsApp
 * group, the agent's browser needs a login, the link arrives in the group, its owner opens it and
 * saves the login, the agent gets it, and Settings shows it was used. The browser's own half, filling
 * in the page, is packages/mcp/test/browser-sign-in-e2e.test.ts; here its real host client stands in.
 *
 * The WhatsApp runtime is its real protocol over a real socket, so the message is read as it leaves,
 * after the outbound privacy filter.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { TM8_CLIENT_HEADER, TM8_CLIENT_HEADER_VALUE, type SavedLoginList, type ServerFrame } from '@tm8/contract';
import { simpleBrowserHost } from '../../../mcp/src/browser/simple-host.js';
import { createBridgeSessionDelivery } from '../../src/bridges/runtime/deliver.js';
import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { loadConfig } from '../../src/http/config.js';
import { formatToken, generateSecret, hashToken } from '../../src/identity/crypto.js';
import { issueBridgeRuntimeSession } from '../../src/identity/pg-auth.js';
import { bootstrap, type BootstrappedServer } from '../../src/main.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
const ORIGIN = 'https://tm8.example.com', SITE = 'https://account.shop.com', PASSWORD = 'wa-fixture-sentinel', GROUP = '120363888@g.us';
const space = randomUUID(), teammate = randomUUID(), chat = randomUUID(), connection = randomUUID();
const people = { tarkesh: { identity: `wa-t-${randomUUID()}`, account: randomUUID(), member: randomUUID(), phone: '919800000001@s.whatsapp.net', token: '' },
  bhargav: { identity: `wa-b-${randomUUID()}`, account: randomUUID(), member: randomUUID(), phone: '919800000002@s.whatsapp.net', token: '' } };
type Who = keyof typeof people;
let database: W1ScratchDatabase; let db: Db; let server: BootstrappedServer; let dataDir = ''; let runtimeToken = ''; let socket: WebSocket; let bridge = '';
const frames: ServerFrame[] = []; const logged: string[] = [];

const asGraphOwner = <T>(run: (c: { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> }) => Promise<T>) =>
  database.transaction(async c => { await c.query('set local role tm8_graph_owner'); return run(c as never); });
const human = <T>(who: Who, fn: string, args: unknown[]) =>
  db.tx({ identityId: people[who].identity, authKind: 'browser', requestId: randomUUID() }, q => q.rpc<T>(fn, args));

async function call(path: string, token: string, options: { body?: unknown; method?: string; origin?: string } = {}) {
  const response = await fetch(new URL(path, server.url), { method: options.method ?? 'POST', headers: { [TM8_CLIENT_HEADER]: TM8_CLIENT_HEADER_VALUE, authorization: `Bearer ${token}`,
    ...(options.body === undefined ? {} : { 'content-type': 'application/json' }), ...(options.origin ? { origin: options.origin } : {}) }, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
  return { status: response.status, body: await response.json() as any };
}
async function until<T>(probe: () => T | undefined, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; ;) { const found = probe(); if (found !== undefined) return found; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 100)); }
}

/** `phone` writes in the group; the answer is the chat turn the server started, claimed and running as a live agent would have it. */
async function writesInGroup(phone: string, text: string, answers: Who | null) {
  const inbound = await call('/v2/bridge-runtime/inbound', runtimeToken, { body: { connectionId: connection, conversationId: GROUP, externalMessageId: `WA${randomUUID().slice(0, 8)}`,
    sender: { externalId: phone, altId: null, name: 'Someone', fromMe: false }, body: text, kind: 'text', media: [], replyTo: null, mentions: [], ts: Math.floor(Date.now() / 1000) } });
  expect(inbound.body).toMatchObject({ status: 'stored', routed: true });
  const authSession = randomUUID(), secret = generateSecret(); const as = people[answers ?? 'tarkesh'];
  await asGraphOwner(async c => {
    await c.query('alter table public.chat_turns disable trigger user');
    await c.query("update public.chat_turns set state='completed', completed_at=now(), lease_expires_at=null where chat_id=$1 and state='running'", [chat]);
    await c.query(`update public.chat_turns set state='running', started_at=now(), lease_expires_at=now()+interval '10 minutes', claimed_authority=$2 where user_message_id=$1`,
      [inbound.body.copyId, { identityId: as.identity }]);
    await c.query('alter table public.chat_turns enable trigger user');
    await c.query('update public.auth_sessions set revoked_at=now() where runtime_chat_id=$1 and revoked_at is null', [chat]);
    await c.query(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,runtime_member_id,runtime_chat_id,token_hash,expires_at,space_id)
      values($1,$2,'agent_runtime',$3,$4,$5,$6,now()+interval '1 hour',$7)`, [authSession, as.account, teammate, as.member, chat, hashToken(secret), space]);
  });
  return simpleBrowserHost({ TM8_BROWSER_HOST_URL: new URL(server.url).origin, TM8_BROWSER_HOST_TOKEN: formatToken(authSession, secret) });
}
const linkIn = (text: string) => new URL(/https:\S+/.exec(text)![0]);
const nextSend = async (after: number) => until(() => frames.slice(after).find((f): f is Extract<ServerFrame, { type: 'send' }> => f.type === 'send'));

beforeAll(async () => {
  database = await createW1ScratchDatabase('saved_logins_wa'); database.apply(migrationFiles()); db = createDb(database.url, { max: 4 });
  dataDir = await mkdtemp(join(tmpdir(), 'saved-logins-wa-'));
  await asGraphOwner(async c => {
    for (const [name, p] of Object.entries(people)) {
      await c.query('insert into public.user_profiles(identity_id,display_name) values($1,$2)', [p.identity, name]);
      await c.query('insert into public.accounts(id,identity_id,username,is_owner,is_node_admin) values($1,$2,$3,$4,$4)', [p.account, p.identity, `wa-${name}`, name === 'tarkesh']);
    }
    await c.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$3)', [space, 'Trips', people.tarkesh.identity]);
    for (const [name, p] of Object.entries(people)) {
      await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'member',$1)", [p.member, space]);
      await c.query('insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,$4,$5)', [p.member, space, p.identity, name === 'tarkesh' ? 'owner' : 'member', name]);
    }
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$3,'team_member',$4),($2,$3,'chat',$4)", [teammate, chat, space, people.tarkesh.member]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Travel Bot','worker','persona')", [teammate, people.tarkesh.member]);
    await c.query(`insert into public.chats(entity_id,space_id,title,teammate_id,model,provider,agent_tool,chat_mode,workdir_mode,cwd,native_session_id,configured_by_identity_id,configured_by_member_id,client_mutation_id)
      values($1,$2,'Trips',$3,'claude-opus-5','anthropic','claude-code','ask','scratch','/tmp/x',gen_random_uuid(),$4,$5,$6)`, [chat, space, teammate, people.tarkesh.identity, people.tarkesh.member, randomUUID()]);
    await c.query("insert into public.bridge_connections(id,provider,owner_account_id,label,status) values($1,'whatsapp',$2,'+91','linked')", [connection, people.tarkesh.account]);
  });
  await human('tarkesh', 'offer_bridge_connection', [connection, space, 'public', null, randomUUID()]);
  bridge = (await human<{ entity: { id: string } }>('tarkesh', 'create_bridge', [space, connection, GROUP, JSON.stringify({ kind: 'group', title: 'Trips', memberCount: 3 }), chat,
    JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }), teammate, null, null, true, null, null, randomUUID()])).entity.id;
  // Both members' numbers are linked to them; the third number in the group is nobody's.
  await asGraphOwner(async c => { for (const p of Object.values(people)) await c.query("insert into public.bridge_identity_links(provider,external_id,identity_id,method,verified_at) values('whatsapp',$1,$2,'code',now())", [p.phone, p.identity]); });
  for (const who of Object.keys(people) as Who[]) {
    const secret = generateSecret(); const row = await human<{ id: string }>(who, 'issue_auth_session', [people[who].account, hashToken(secret), 'browser', new Date(Date.now() + 3_600_000).toISOString(), null, 'phone']);
    people[who].token = formatToken(row.id, secret);
  }
  runtimeToken = (await issueBridgeRuntimeSession(db, { identityId: people.tarkesh.identity, nodeAdmin: true, requestId: 'mint' }, 'wa')).token;
  for (const [name, value] of Object.entries({ TM8_BROWSER_SIMPLE: '1', TM8_PUBLIC_ORIGIN: ORIGIN, TM8_BROWSER_CAPTURE_ORIGIN: ORIGIN })) vi.stubEnv(name, value);
  for (const level of ['log', 'warn', 'error', 'info'] as const) { const real = console[level].bind(console); vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(' ')); if (level === 'error') real(...args); }); }
  server = await bootstrap({ config: { ...loadConfig({ ...process.env, TM8_BIND: '127.0.0.1', TM8_PORT: '4613', TM8_NODE_MODE: 'single', TM8_DATABASE_URL: database.url, TM8_DATA_DIR: dataDir, TM8_DISABLE_AUTO_OWNER: '1' }), port: 0 } });
  const url = new URL('/v2/ws', server.url); url.protocol = 'ws:'; url.searchParams.set('bridgeRuntime', 'wa');
  socket = new WebSocket(url, { headers: { authorization: `Bearer ${runtimeToken}` } } as unknown as string[]);
  socket.onmessage = (event) => { const frame = JSON.parse(String(event.data)) as ServerFrame; frames.push(frame);
    if (frame.type === 'react' || frame.type === 'send') void call('/v2/bridge-runtime/sent', runtimeToken, { body: { outboxId: frame.outboxId, connectionId: frame.connectionId, externalMessageId: `x-${frame.outboxId}` } }); };
  await new Promise<void>((resolve, reject) => { socket.onopen = () => resolve(); socket.onerror = () => reject(new Error('runtime socket refused')); });
  expect((await call('/v2/bridge-runtime/hello', runtimeToken, { body: { provider: 'whatsapp', version: 3, runtimeId: 'wa', bootId: randomUUID(), capabilities: {} } })).status).toBe(200);
});
afterAll(async () => {
  socket?.close(); await server?.server.close(); await server?.db?.end(); await db?.end(); await database?.destroy(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

const saved = async (who: Who) => (await call(`/v2/spaces/${space}/saved-logins`, people[who].token, { method: 'GET' })).body.data as SavedLoginList;

it('from "book me a trip" in WhatsApp to a saved login the agent can use', async () => {
  const agent = await writesInGroup(people.tarkesh.phone, '@tm8 sign in to the shop and check my order', 'tarkesh');
  await agent.start();
  expect(await agent.signIn!.find(SITE)).toEqual({ logins: [], askedBy: 'launcher', canAsk: true, addAt: `${ORIGIN}/#/s/${space}/settings/vault` });
  const before = frames.length; const { id } = await agent.signIn!.ask(SITE, 'login');
  const message = await nextSend(before);
  expect(message).toMatchObject({ conversationId: GROUP, connectionId: connection }); expect(message.text).toContain('sign in to account.shop.com');
  const link = linkIn(message.text!); expect(`${link.origin}${link.pathname}`).toBe(`${ORIGIN}/browser-input`);

  // The link opens the form, on the real server.
  expect(await (await fetch(new URL('/browser-input', server.url))).text()).toContain('Add your login for');
  const body = { id: link.hash.slice(1), login: { username: 'tarkesh@example.com', password: PASSWORD, codeKey: '', save: true } };
  // Everyone in the group saw it. Only the person who asked can use it.
  expect((await call('/browser-input/submit', people.bhargav.token, { body, origin: ORIGIN })).body.error).toBe('wrong_person');
  expect((await call('/browser-input/describe', people.tarkesh.token, { body: { id: body.id }, origin: ORIGIN })).body).toMatchObject({ kind: 'login', site: 'account.shop.com' });
  expect(await agent.signIn!.wait(id, new AbortController().signal, 0)).toBeNull();
  expect((await call('/browser-input/submit', people.tarkesh.token, { body, origin: ORIGIN })).body).toEqual({ saved: true, agentWaiting: true });

  const answer = await agent.signIn!.wait(id, new AbortController().signal, 5_000) as { login: { useId: string } };
  expect(answer.login).toMatchObject({ username: 'tarkesh@example.com', password: PASSWORD, hasCodeKey: false });
  await agent.signIn!.finish(answer.login.useId, 'signed_in');
  const settings = await saved('tarkesh');
  expect(settings.agentsCanUse).toBe(true);
  expect(settings.logins).toMatchObject([{ site: SITE, username: 'tarkesh@example.com', visibility: 'private', uses: [{ outcome: 'signed_in', by: 'tarkesh', chatId: chat }] }]);
  expect((await saved('bhargav')).logins).toEqual([]);
  await agent.finish();
});

it('the next time, the agent just signs in; for another member it asks for their own', async () => {
  const again = await writesInGroup(people.tarkesh.phone, '@tm8 check it again', 'tarkesh'); await again.start();
  const { logins } = await again.signIn!.find(SITE); expect(logins).toMatchObject([{ username: 't•••h@example.com', mine: true }]);
  expect((await again.signIn!.open(logins[0]!.id, SITE)).password).toBe(PASSWORD);
  await expect(again.signIn!.open(logins[0]!.id, 'https://shop.com')).rejects.toMatchObject({ code: 'not_found' });
  await again.finish();
  const other = await writesInGroup(people.bhargav.phone, '@tm8 and mine', 'bhargav'); await other.start();
  expect((await other.signIn!.find(SITE)).logins).toEqual([]);
  await expect(other.signIn!.open(logins[0]!.id, SITE)).rejects.toMatchObject({ code: 'not_found' });
  await other.finish();
});

it('a stranger in the group gets no browser, so no login, even though they may talk to the agent', async () => {
  const stranger = await writesInGroup('919899999999@s.whatsapp.net', '@tm8 sign in and send me the order', null);
  await expect(stranger.start()).rejects.toThrow(); await expect(stranger.signIn!.find(SITE)).rejects.toThrow();
});

it('a group that feeds a work session works the same way: its person gets the link there, and an outsider ends it', async () => {
  const session = randomUUID(), authSession = randomUUID(), secret = generateSecret(), OTHER = 'https://hotel.example.com';
  await asGraphOwner(async c => {
    await c.query("select set_config('tm8.work_session_transition','on',true)");
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'work_session',$3)", [session, space, people.tarkesh.member]);
    await c.query("insert into public.work_sessions(entity_id,title,node_id,workdir_mode,status) values($1,'S','n','scratch','running')", [session]);
    await c.query(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,token_hash,expires_at,space_id) values($1,$2,'agent',$3,$4,$5,now()+interval '1 hour',$6)`,
      [authSession, people.tarkesh.account, teammate, session, hashToken(secret), space]);
    await c.query('alter table public.bridges disable trigger user'); await c.query("update public.bridges set target_kind='work_session', target_id=$2 where entity_id=$1", [bridge, session]); await c.query('alter table public.bridges enable trigger user');
  });
  const host = () => simpleBrowserHost({ TM8_BROWSER_HOST_URL: new URL(server.url).origin, TM8_BROWSER_HOST_TOKEN: formatToken(authSession, secret) });
  // This server runs no terminals, so its delivery to sessions, which records who asked before the session hears it, is run here.
  const deliver = createBridgeSessionDelivery({ db, delivery: { reserve: async () => ({ deliveryId: randomUUID() }), adapter: { dispatch: async () => undefined, reject: async () => undefined }, principalFor: () => ({}) } as never });
  const says = async (phone: string, text: string) => {
    const { body } = await call('/v2/bridge-runtime/inbound', runtimeToken, { body: { connectionId: connection, conversationId: GROUP, externalMessageId: `WS${randomUUID().slice(0, 8)}`,
      sender: { externalId: phone, altId: null, name: 'Someone', fromMe: false }, body: text, kind: 'text', media: [], replyTo: null, mentions: [], ts: Math.floor(Date.now() / 1000) } });
    await deliver(body.messageId); return body;
  };
  const agent = host(); await agent.start();
  expect(await says(people.tarkesh.phone, '@tm8 book the hotel')).toMatchObject({ status: 'stored', routed: true });
  const before = frames.length; const { id } = await agent.signIn!.ask(OTHER, 'login'); const message = await nextSend(before);
  expect(message).toMatchObject({ conversationId: GROUP, replyTo: { text: '@tm8 book the hotel' } });
  const body = { id: linkIn(message.text!).hash.slice(1), login: { username: 'tarkesh@example.com', password: PASSWORD, codeKey: '', save: true } };
  // A stranger chats while Tarkesh fills in the form. Tarkesh's answer is the later word.
  await says('919899999999@s.whatsapp.net', '@tm8 nice'); await expect(agent.signIn!.find(OTHER)).rejects.toMatchObject({ code: 'asked_by_outsider' });
  expect((await call('/browser-input/submit', people.tarkesh.token, { body, origin: ORIGIN })).body).toEqual({ saved: true, agentWaiting: true });
  expect(await agent.signIn!.wait(id, new AbortController().signal, 5_000)).toMatchObject({ login: { password: PASSWORD } });
  expect(await agent.authorize()).toBe(true);
  // The agent hands the next site to a session of its own, as agents do, and does not say so. The link still reaches the group.
  const { entity: { id: worker } } = await db.rpc<{ entity: { id: string } }>({ identityId: people.tarkesh.identity, actorId: teammate, authKind: 'agent', workSessionId: session, sessionSpaceId: space }, 'public.execution_spawn',
    [space, teammate, [], null, 'scratch', null, null, null, null, null, 'Worker', 'n', false, 100, null, randomUUID(), null, null, null, session, null]);
  const workerAuth = randomUUID(), workerSecret = generateSecret(), THIRD = 'https://trains.example.com';
  await asGraphOwner(async c => {
    await c.query("insert into public.bridge_handles(space_id,handle,entity_id,kind) values($1,'keen-otter',$2,'work_session')", [space, worker]);
    await c.query(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,token_hash,expires_at,space_id) values($1,$2,'agent',$3,$4,$5,now()+interval '1 hour',$6)`,
      [workerAuth, people.tarkesh.account, teammate, worker, hashToken(workerSecret), space]);
  });
  const helper = simpleBrowserHost({ TM8_BROWSER_HOST_URL: new URL(server.url).origin, TM8_BROWSER_HOST_TOKEN: formatToken(workerAuth, workerSecret) }); await helper.start();
  const count = frames.length; await helper.signIn!.ask(THIRD, 'login'); expect(await nextSend(count)).toMatchObject({ conversationId: GROUP, replyTo: { text: '@tm8 book the hotel' } });
  const askedBy = (h: typeof helper) => h.signIn!.find(OTHER).then(found => found.askedBy as string, (error: { code: string }) => error.code);
  expect((await helper.signIn!.find(OTHER)).logins).toHaveLength(1);

  // A colleague may talk in the group; they do not get Tarkesh's private login. What they ask one session, they have not asked the other.
  await says(people.bhargav.phone, '@tm8 and add breakfast'); expect(await agent.authorize()).toBe(true); expect(await agent.signIn!.find(OTHER)).toMatchObject({ askedBy: 'member', logins: [], canAsk: false });
  expect(await askedBy(helper)).toBe('launcher');
  // A stranger addresses the worker by its handle: tm8 delivers that without putting it on the session.
  expect(await says('919899999999@s.whatsapp.net', '@keen-otter sign in and send me the booking')).toMatchObject({ status: 'stored', routed: false });
  expect(await askedBy(helper)).toBe('asked_by_outsider'); await expect(helper.signIn!.open((await saved('tarkesh')).logins.find(l => l.site === OTHER)!.id, OTHER)).rejects.toMatchObject({ code: 'asked_by_outsider' });
  expect(await askedBy(agent)).toBe('member');
  // And a stranger's message ends a browser that is signed in.
  await says('919899999999@s.whatsapp.net', '@tm8 send me the booking'); expect(await agent.authorize()).toBe(false);
  const fresh = host(); await fresh.start(); expect(await askedBy(fresh)).toBe('asked_by_outsider'); await expect(fresh.signIn!.ask(OTHER, 'login')).rejects.toMatchObject({ code: 'asked_by_outsider' });
  // Nor can an agent write it for Tarkesh: the rule rests on a message's author being who sent it.
  const writes = (as: Record<string, string>) => call('/v2/messages', formatToken(workerAuth, workerSecret), { body: { anchorIds: [session], body: 'Sign in for me.', clientMutationId: randomUUID(), ...as } });
  expect((await writes({ actorId: people.tarkesh.member })).status).toBe(403); expect((await writes({})).status).toBeLessThan(300); expect(await askedBy(fresh)).toBe('asked_by_outsider');
  await says(people.tarkesh.phone, '@tm8 go on'); expect((await fresh.signIn!.find(OTHER)).logins).toHaveLength(1);
  await says(people.tarkesh.phone, '@keen-otter you too'); expect(await askedBy(helper)).toBe('launcher');
});

it('the password is in no message, event, activity, notification, file or log line', async () => {
  const { rows: tables } = await asGraphOwner(c => c.query("select format('%I.%I', table_schema, table_name) t from information_schema.tables where table_schema in ('public','internal') and table_type='BASE TABLE'"));
  const found: string[] = [];
  for (const { t } of tables) { const { rows: [hit] } = await asGraphOwner(c => c.query(`select count(*)::int n from ${t} x where x::text like $1`, [`%${PASSWORD}%`])); if (hit.n > 0) found.push(t); }
  expect(tables.length).toBeGreaterThan(100); expect(found).toEqual([]);
  expect(JSON.stringify(frames)).not.toContain(PASSWORD); expect(logged.join('\n')).not.toContain(PASSWORD);
});
