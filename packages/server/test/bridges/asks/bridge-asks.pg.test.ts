/**
 * L4 bridge asks (448, task 01a2451f-387e), end to end on a scratch database.
 * Boots the real server with TM8_BRIDGE_ASKS=1 (main.ts's composition), opens
 * asks through the public ops with a browser bearer, delivers each notice
 * through the runtime's own `sent` door, and answers through the runtime's
 * `inbound` door, exactly as a WhatsApp group would.
 *
 *   ac1  a numbered choice; an approval whose notice carries the price and
 *        whose YES mints a single-use, action-bound, expiring token (a wrong
 *        task or action does not spend it; a second spend is refused);
 *   ac2  a one-time value is handed to the sink and never stored: the message
 *        row says it was hidden, its media are dropped, and a foreign or late
 *        reply to the same request is hidden too;
 *        only the named, LINKED member answers (asserted and guest do not).
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APPROVAL_TOKEN_PATTERN, gatedActionDigest, type GatedActionFields } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { HIDDEN_BODY, HIDDEN_LATE_BODY } from '../../../src/bridges/asks/answer.js';
import { loadConfig } from '../../../src/http/config.js';
import { formatToken, generateSecret, hashToken } from '../../../src/identity/crypto.js';
import { bootstrap, type BootstrappedServer } from '../../../src/main.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let server: BootstrappedServer;
let dataDir = '';
let bridgeId = '';
let runtimeToken = '';
let ownerToken = '';
let otherToken = '';
const space = randomUUID(), owner = randomUUID(), rahul = randomUUID(), account = randomUUID(), rahulAccount = randomUUID();
const persona = randomUUID(), chat = randomUUID(), connection = randomUUID(), task = randomUUID(), otherTask = randomUUID();
const ownerIdentity = `l4-owner-${randomUUID()}`, rahulIdentity = `l4-rahul-${randomUUID()}`;
const GROUP = '120363-l4@g.us';
const OWNER_PHONE = '919000000401@s.whatsapp.net', RAHUL_PHONE = '919000000402@s.whatsapp.net', GUEST_PHONE = '919000000403@s.whatsapp.net';
let seq = 0;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    return (await c.query(text, params)).rows as T[];
  });
}

async function call(method: string, path: string, token: string, body?: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(new URL(path, server.url), {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => null);
  // The public envelope: {data} on success; errors and runtime doors answer bare.
  return { status: response.status, json: json && typeof json === 'object' && 'data' in json ? json.data : json };
}

const open = (body: Record<string, unknown>) =>
  call('POST', `/v2/bridges/${bridgeId}/asks`, ownerToken, { clientMutationId: randomUUID(), approverMemberId: owner, ...body });
const get = (askId: string, token = ownerToken) => call('GET', `/v2/bridge-asks/${askId}`, token);
const consume = (token: string, taskId: string, digest: string) =>
  call('POST', '/v2/bridge-asks/consume', ownerToken, { clientMutationId: randomUUID(), token, taskId, digest });

/** The runtime reports the notice sent, so a reply can quote it. Answers the notice's external id. */
async function deliver(noticeMessageId: string): Promise<string> {
  const [row] = await sql<{ id: string }>('select id::text from public.bridge_outbox where message_id = $1', [noticeMessageId]);
  const ext = `BAE5L4${++seq}`;
  const sent = await call('POST', '/v2/bridge-runtime/sent', runtimeToken, { outboxId: row!.id, connectionId: connection, externalMessageId: ext, message: { conversation: 'x' } });
  expect(sent.status, JSON.stringify(sent.json)).toBe(200);
  return ext;
}

async function inbound(phone: string, body: string, opts: { replyTo?: string; media?: boolean } = {}) {
  const r = await call('POST', '/v2/bridge-runtime/inbound', runtimeToken, {
    connectionId: connection, conversationId: GROUP, externalMessageId: `3EB0L4${++seq}`,
    sender: { externalId: phone, altId: null, name: phone.slice(9, 12), fromMe: false },
    body, kind: opts.media ? 'image' : 'text',
    media: opts.media ? [{ kind: 'image', mime: 'image/jpeg', fileName: 'passport.jpg', caption: null, size: 10, handle: `H${seq}` }] : [],
    replyTo: opts.replyTo ? { externalMessageId: opts.replyTo, fromMe: true, text: null } : null,
    mentions: [], ts: Math.floor(Date.now() / 1000),
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const [m] = await sql<{ body: string; media: number }>(
    `select m.body, coalesce(jsonb_array_length(m.attachments), 0)::int media from public.messages m where m.entity_id = $1`, [r.json.messageId]);
  return { ...(r.json as { status: string; command: boolean; messageId: string }), stored: m! };
}

const action = (over: Partial<GatedActionFields> = {}): GatedActionFields => ({
  taskId: task, kind: 'pay', origin: 'https://shop.example', label: 'Place order',
  summaryLines: ['1 × kettle (test fixture)'], amountMinor: 400000, currency: 'INR', ...over,
});

beforeAll(async () => {
  database = await createW1ScratchDatabase('bridge_asks_l4');
  database.apply(migrationFiles());
  for (const [id, ident, acct, role] of [[owner, ownerIdentity, account, 'owner'], [rahul, rahulIdentity, rahulAccount, 'member']] as const) {
    await sql('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [ident]);
    await sql('insert into public.accounts(id,identity_id,username,display_name,is_node_admin,is_owner) values($1,$2,$2,$2,$3,$3)', [acct, ident, role === 'owner']);
  }
  await sql("insert into public.spaces(id,name,created_by_identity) values($1,'L4',$2)", [space, ownerIdentity]);
  for (const [id, ident, role] of [[owner, ownerIdentity, 'owner'], [rahul, rahulIdentity, 'member']] as const) {
    await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'member',0,$1)", [id, space]);
    await sql('insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,$4,$3)', [id, space, ident, role]);
  }
  for (const t of [task, otherTask]) await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'task',0,$3)", [t, space, owner]);
  await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'team_member',0,$3)", [persona, space, owner]);
  await sql("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Desk','','persona')", [persona, owner]);
  await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'chat',0,$3)", [chat, space, owner]);
  await sql(`insert into public.chats(entity_id, space_id, title, teammate_id, model, provider, agent_tool,
      chat_mode, workdir_mode, cwd, native_session_id, configured_by_identity_id, configured_by_member_id, client_mutation_id)
    values ($1,$2,'Desk',$3,'claude-opus-5','anthropic','claude-code','ask','scratch','/tmp/l4', gen_random_uuid(), $4, $5, $6)`,
    [chat, space, persona, ownerIdentity, owner, `l4-${randomUUID()}`]);
  await sql(`insert into public.bridge_connections(id, provider, owner_account_id, label, status) values ($1,'whatsapp',$2,'+91 …0400','linked')`, [connection, account]);
  // The owner's number is linked by code; Rahul's is only an admin's assertion, which never answers an ask.
  await sql(`insert into public.bridge_identity_links(provider, external_id, identity_id, method, verified_at) values ('whatsapp',$1,$2,'code',now())`, [OWNER_PHONE, ownerIdentity]);
  await sql(`insert into public.bridge_identity_links(provider, external_id, identity_id, method, space_id, asserted_by_member_id, verified_at)
    values ('whatsapp',$1,$2,'admin',$3,$4,now())`, [RAHUL_PHONE, rahulIdentity, space, owner]);

  dataDir = await mkdtemp(join(tmpdir(), 'tm8-l4-'));
  const configured = loadConfig({
    ...process.env, TM8_BIND: '127.0.0.1', TM8_PORT: '4612', TM8_NODE_MODE: 'single',
    TM8_DATABASE_URL: database.url, TM8_DATA_DIR: dataDir, TM8_DISABLE_AUTO_OWNER: '1',
  });
  const before = process.env.TM8_BRIDGE_ASKS;
  process.env.TM8_BRIDGE_ASKS = '1';
  try {
    server = await bootstrap({ config: { ...configured, port: 0 } });
  } finally {
    if (before === undefined) delete process.env.TM8_BRIDGE_ASKS; else process.env.TM8_BRIDGE_ASKS = before;
  }
  const db = server.db!;
  const as = (identityId: string) => ({ identityId, nodeAdmin: false, authKind: 'browser' as const, requestId: randomUUID() });
  await db.rpc(as(ownerIdentity), 'offer_bridge_connection', [connection, space, 'public', null, randomUUID()]);
  const created = await db.rpc<{ entity: { id: string } }>(as(ownerIdentity), 'create_bridge',
    [space, connection, GROUP, JSON.stringify({ kind: 'group', title: 'L4', memberCount: 3 }), chat,
      JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }),
      persona, null, null, true, null, null, randomUUID()]);
  bridgeId = created.entity.id;
  const mint = async (acct: string, ident: string) => {
    const secret = generateSecret();
    const row = await db.rpc<{ id: string }>(as(ident), 'issue_auth_session',
      [acct, hashToken(secret), 'browser', new Date(Date.now() + 3_600_000).toISOString(), null, 'l4']);
    return formatToken(row.id, secret);
  };
  ownerToken = await mint(account, ownerIdentity);
  otherToken = await mint(rahulAccount, rahulIdentity);
  const secret = generateSecret();
  const rt = await db.rpc<{ id: string }>({ identityId: ownerIdentity, nodeAdmin: true, requestId: 'l4-runtime' },
    'issue_bridge_runtime_session', [hashToken(secret), new Date(Date.now() + 3_600_000).toISOString(), 'l4']);
  runtimeToken = formatToken(rt.id, secret);
  const hello = await call('POST', '/v2/bridge-runtime/hello', runtimeToken, { provider: 'whatsapp', version: 1, runtimeId: 'wa-l4', capabilities: {} });
  expect(hello.status, JSON.stringify(hello.json)).toBe(200);
});

afterAll(async () => {
  await server?.server.close();
  await server?.db?.end();
  await database?.destroy();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('ac1: a numbered choice', () => {
  it('posts a numbered notice; the linked member\'s quoted number settles it and is never routed', async () => {
    const opened = await open({ ask: { kind: 'choice', prompt: 'Which flight?', options: [{ id: 'ai101', label: 'AI 101 07:10' }, { id: 'ek5', label: 'EK 5 09:30', detail: '4,000 INR' }] } });
    expect(opened.status, JSON.stringify(opened.json)).toBe(201);
    expect(opened.json).toMatchObject({ kind: 'choice', status: 'open', bridgeId, taskId: null, delivery: 'pending' });
    const [notice] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [opened.json.noticeMessageId]);
    expect(notice!.body).toMatch(/Which flight\?\n1\. AI 101 07:10\n2\. EK 5 09:30 — 4,000 INR\nReply to this message with the number/);
    const ext = await deliver(opened.json.noticeMessageId);

    expect((await inbound(GUEST_PHONE, '1', { replyTo: ext })).command).toBe(false);
    expect((await inbound(RAHUL_PHONE, '1', { replyTo: ext })).command).toBe(false);
    const answer = await inbound(OWNER_PHONE, '2', { replyTo: ext });
    expect(answer).toMatchObject({ status: 'stored', command: true, stored: { body: '2' } });
    expect((await get(opened.json.id)).json).toMatchObject({ status: 'answered', optionId: 'ek5' });
    // Settled once: a second answer is ordinary text.
    expect((await inbound(OWNER_PHONE, '1', { replyTo: ext })).command).toBe(false);
    expect((await get(opened.json.id)).json.optionId).toBe('ek5');
  });

  it('another identity cannot read the ask', async () => {
    const opened = await open({ ask: { kind: 'choice', prompt: 'Seat?', options: [{ label: 'Aisle' }, { label: 'Window' }] } });
    expect((await get(opened.json.id, otherToken)).status).toBe(404);
    await sql("update public.bridge_asks set status = 'cancelled' where id = $1", [opened.json.id]);
  });
});

describe('ac1: approval tokens are single-use, action-bound and expiring', () => {
  it('refuses an approval whose digest does not reproduce, and a priced check-in', async () => {
    const a = action();
    const bad = await open({ taskId: task, ask: { kind: 'approval', action: a, actionDigest: gatedActionDigest(action({ amountMinor: 1 })) } });
    expect(bad.status).toBe(400);
    expect(bad.json.error.details.reason).toBe('digest_mismatch');
    const checkIn = action({ kind: 'check_in', amountMinor: 150000 });
    const paid = await open({ taskId: task, ask: { kind: 'approval', action: checkIn, actionDigest: gatedActionDigest(checkIn) } });
    expect(paid.json.error.details.reason).toBe('bad_action');
  });

  it('YES from the linked approver mints one token; only the exact task and action spend it, once', async () => {
    const a = action();
    const digest = gatedActionDigest(a);
    const opened = await open({ taskId: task, ask: { kind: 'approval', action: a, actionDigest: digest } });
    expect(opened.status, JSON.stringify(opened.json)).toBe(201);
    const [notice] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [opened.json.noticeMessageId]);
    expect(notice!.body).toContain('Total: 4000.00 INR');
    expect(notice!.body).toContain('Button: "Place order"');
    expect((await get(opened.json.id)).json.grant).toBeUndefined();

    // Unquoted YES: the guest and the asserted member are not the linked approver.
    expect((await inbound(GUEST_PHONE, 'yes')).command).toBe(false);
    expect((await inbound(RAHUL_PHONE, 'yes')).command).toBe(false);
    expect((await inbound(OWNER_PHONE, 'YES')).command).toBe(true);
    const view = (await get(opened.json.id)).json;
    expect(view).toMatchObject({ status: 'answered', tokenSpent: false, grant: { id: opened.json.id, actionDigest: digest } });
    const token = view.grant.token as string;
    expect(token).toMatch(APPROVAL_TOKEN_PATTERN);
    const [stored] = await sql<{ row: string }>('select to_jsonb(a)::text row from public.bridge_asks a where id = $1', [opened.json.id]);
    expect(stored!.row).not.toContain(token);

    expect((await consume(token, otherTask, digest)).json).toEqual({ ok: false, reason: 'wrong_task' });
    expect((await consume(token, task, gatedActionDigest(action({ amountMinor: 399999 })))).json).toEqual({ ok: false, reason: 'wrong_action' });
    expect((await consume(`tm8a_${'A'.repeat(43)}`, task, digest)).json).toEqual({ ok: false, reason: 'unknown' });
    expect((await consume(token, task, digest)).json).toEqual({ ok: true, tokenId: opened.json.id });
    expect((await consume(token, task, digest)).json).toEqual({ ok: false, reason: 'spent' });
    expect((await get(opened.json.id)).json).toMatchObject({ tokenSpent: true });
    expect((await get(opened.json.id)).json.grant).toBeUndefined();
  });

  it('NO declines and mints nothing; a token past its expiry is refused', async () => {
    const a = action({ summaryLines: ['2 × kettle (test fixture)'], amountMinor: 800000 });
    const declined = await open({ taskId: task, ask: { kind: 'approval', action: a, actionDigest: gatedActionDigest(a) } });
    const ext = await deliver(declined.json.noticeMessageId);
    expect((await inbound(OWNER_PHONE, 'no', { replyTo: ext })).command).toBe(true);
    const dv = (await get(declined.json.id)).json;
    expect(dv).toMatchObject({ status: 'declined' });
    expect(dv.grant).toBeUndefined();

    const b = action({ kind: 'book', amountMinor: 1200000 });
    const late = await open({ taskId: task, ask: { kind: 'approval', action: b, actionDigest: gatedActionDigest(b) } });
    expect((await inbound(OWNER_PHONE, 'ok')).command).toBe(true);
    const token = (await get(late.json.id)).json.grant.token as string;
    await sql("update public.bridge_asks set token_expires_at = now() - interval '1 second' where id = $1", [late.json.id]);
    expect((await consume(token, task, gatedActionDigest(b))).json).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('ac2: a one-time value is handed over and never stored', () => {
  it('hides the linked member\'s reply, drops its media, and keeps only a handle', async () => {
    const opened = await open({ taskId: task, ask: { kind: 'one_time_input', prompt: 'OTP from your bank (test)', format: 'otp' } });
    expect(opened.status, JSON.stringify(opened.json)).toBe(201);
    const ext = await deliver(opened.json.noticeMessageId);

    // A guest answering the request is hidden too: it may hold a value.
    const guest = await inbound(GUEST_PHONE, '111 222', { replyTo: ext });
    expect(guest).toMatchObject({ command: true, stored: { body: HIDDEN_LATE_BODY } });
    expect((await get(opened.json.id)).json.status).toBe('open');

    const answer = await inbound(OWNER_PHONE, '482 913', { replyTo: ext, media: true });
    expect(answer).toMatchObject({ status: 'stored', command: true, stored: { body: HIDDEN_BODY, media: 0 } });
    const view = (await get(opened.json.id)).json;
    expect(view).toMatchObject({ status: 'answered', secretRef: { kind: 'secret-ref' } });
    expect(view.secretRef.handle).toMatch(/^otv_/);
    expect(JSON.stringify(view)).not.toMatch(/482 ?913/);

    // A late reply to the closed request is hidden and not used.
    expect((await inbound(OWNER_PHONE, '555 666', { replyTo: ext })).stored.body).toBe(HIDDEN_LATE_BODY);

    // Nowhere in the database: messages, origins, asks.
    for (const value of ['482913', '482 913', '111 222', '555 666']) {
      const [hit] = await sql<{ n: number }>(
        `select (select count(*) from public.messages where body like '%' || $1 || '%')
              + (select count(*) from public.bridge_asks a where to_jsonb(a)::text like '%' || $1 || '%')::int as n`, [value]);
      expect(Number(hit!.n), value).toBe(0);
    }
  });

  it('an unquoted passport number is ordinary text, never swallowed', async () => {
    const opened = await open({ taskId: task, ask: { kind: 'one_time_input', prompt: 'Passport number (test)', format: 'passport_number' } });
    const plain = await inbound(OWNER_PHONE, 'Z1234567');
    expect(plain.command).toBe(false);
    expect((await get(opened.json.id)).json.status).toBe('open');
    await sql("update public.bridge_asks set status = 'cancelled' where id = $1", [opened.json.id]);
  });
});
