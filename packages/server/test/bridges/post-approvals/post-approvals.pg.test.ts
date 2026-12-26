/**
 * 494: campaign posts approved by a quoted WhatsApp reply (task 01a2b1b5-912b),
 * end to end on a scratch database. Boots the real server with
 * TM8_BRIDGE_POST_APPROVALS=1, opens cards through the public op with a RUNNING
 * TOOL RUN's agent token, delivers each card through the runtime's own `sent`
 * door and answers through the runtime's `inbound` door, as the WhatsApp group
 * "Post approvals" (the owner's phone and the bridge's second number) would.
 *
 * Every refusal the design lists has a test here, with its reason code:
 * forwarded, edited, bot, own_number (fromMe and self_ids), not_linked,
 * asserted_link, no_phone_number, not_member, not_allowed (per policy),
 * key_changed, superseded, expired, too_late, post_changed, unquoted, another chat.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postApprovalDigest, type PostCard } from '@tm8/contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../../../src/http/config.js';
import { formatToken, generateSecret, hashToken } from '../../../src/identity/crypto.js';
import { bootstrap, type BootstrappedServer } from '../../../src/main.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let server: BootstrappedServer;
let dataDir = '';
let bridgeId = '', otherBridgeId = '';
let runtimeToken = '', ownerToken = '', kalaiToken = '', runToken = '', otherRunToken = '', agentChatToken = '';
let toolId = '', credentialId = '', runId = '';
const space = randomUUID(), farSpace = randomUUID();
const people = {
  owner: { member: randomUUID(), account: randomUUID(), identity: `pa-owner-${randomUUID()}`, role: 'owner' },
  kalai: { member: randomUUID(), account: randomUUID(), identity: `pa-kalai-${randomUUID()}`, role: 'member' },
  dave: { member: randomUUID(), account: randomUUID(), identity: `pa-dave-${randomUUID()}`, role: 'member' },
  rahul: { member: randomUUID(), account: randomUUID(), identity: `pa-rahul-${randomUUID()}`, role: 'member' },
  outsider: { member: randomUUID(), account: randomUUID(), identity: `pa-outsider-${randomUUID()}`, role: 'member' },
};
const persona = randomUUID(), chat = randomUUID(), chat2 = randomUUID(), parentSession = randomUUID(), connection = randomUUID();
const GROUP = '120363-pa@g.us', OTHER_GROUP = '120363-pa-other@g.us';
const SECOND_PN = '919494040540@s.whatsapp.net', SECOND_LID = '77700000000001@lid';
const OWNER_PN = '919490000001@s.whatsapp.net', KALAI_PN = '919490000002@s.whatsapp.net', DAVE_PN = '919490000003@s.whatsapp.net';
const DAVE_LID = '88800000000003@lid', RAHUL_PN = '919490000004@s.whatsapp.net', GUEST_PN = '919490000005@s.whatsapp.net';
const OUTSIDER_PN = '919490000006@s.whatsapp.net', LIDONLY_LID = '88800000000007@lid';
let seq = 0;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = [], actor = people.owner.member): Promise<T[]> {
  return database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    // Some triggers (tool bindings) record who changed a row: the owner, at a keyboard.
    await c.query("select set_config('tm8.identity_id',$1,true),set_config('tm8.auth_kind','browser',true),set_config('tm8.actor_id',$2,true)",
      [people.owner.identity, actor]);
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
  return { status: response.status, json: json && typeof json === 'object' && 'data' in json ? json.data : json };
}

let post = 0;
function version(over: Partial<PostCard> = {}, postKey = `post-${++post}`) {
  const card: PostCard = {
    postNumber: 1, network: 'YouTube', account: 'Utho Cloud', publishAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
    title: 'Launch film', text: 'Our new region is live.\nTry it today.', ai: false, files: [], ...over,
  };
  return { postKey, card, fingerprint: createHash('sha256').update(postKey + JSON.stringify(card)).digest('hex'), draftId: `draft${post}` };
}
type Version = ReturnType<typeof version>;

const open = (v: Version, token = runToken, extra: Record<string, unknown> = {}, bridge = bridgeId) =>
  call('POST', `/v2/bridges/${bridge}/post-approvals`, token, { clientMutationId: randomUUID(), ...v, ...extra });
const get = (id: string, token = runToken) => call('GET', `/v2/bridge-post-approvals/${id}`, token);
const consume = (id: string, v: Version, token = runToken) =>
  call('POST', `/v2/bridge-post-approvals/${id}/consume`, token, { clientMutationId: randomUUID(), ...v });
const setPolicy = (policy: string, memberIds?: string[], token = ownerToken, bridge = bridgeId) =>
  call('POST', `/v2/tools/${toolId}/post-approval-policy`, token, { clientMutationId: randomUUID(), policy, bridgeId: bridge, ...(memberIds ? { memberIds } : {}) });

/** The runtime reports a message sent, so a reply can quote it. Answers its external id. */
async function deliver(messageId: string): Promise<string> {
  const [row] = await sql<{ id: string }>("select id::text from public.bridge_outbox where message_id = $1 and status in ('pending','dispatching')", [messageId]);
  const ext = `BAE5PA${++seq}`;
  const sent = await call('POST', '/v2/bridge-runtime/sent', runtimeToken, { outboxId: row!.id, connectionId: connection, externalMessageId: ext, message: { conversation: 'x' } });
  expect(sent.status, JSON.stringify(sent.json)).toBe(200);
  return ext;
}

async function opened(v: Version = version()): Promise<{ id: string; ext: string; view: any; v: Version }> {
  const r = await open(v);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.id, ext: await deliver(r.json.noticeMessageId), view: r.json, v };
}

interface Sender { externalId: string; altId?: string | null; fromMe?: boolean; bot?: boolean }
async function inbound(sender: Sender, body: string, o: { replyTo?: string | null; forwarded?: boolean; conversation?: string; ext?: string; oldRuntime?: boolean } = {}) {
  const ext = o.ext ?? `3EB0PA${++seq}`;
  const r = await call('POST', '/v2/bridge-runtime/inbound', runtimeToken, {
    connectionId: connection, conversationId: o.conversation ?? GROUP, externalMessageId: ext,
    sender: { externalId: sender.externalId, altId: sender.altId ?? null, name: 'x', fromMe: sender.fromMe ?? false, ...(sender.bot ? { bot: true } : {}) },
    body, kind: 'text', media: [], mentions: [], ts: Math.floor(Date.now() / 1000),
    replyTo: o.replyTo ? { externalMessageId: o.replyTo, senderExternalId: SECOND_PN, media: null } : null,
    ...(o.oldRuntime ? {} : { forwarded: o.forwarded ?? false }),
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { ...(r.json as { status: string; command: boolean; messageId: string }), ext };
}

async function remove(sender: Sender, ext: string) {
  const r = await call('POST', '/v2/bridge-runtime/inbound', runtimeToken, {
    connectionId: connection, conversationId: GROUP, externalMessageId: ext,
    sender: { externalId: sender.externalId, altId: sender.altId ?? null, name: 'x', fromMe: false },
    body: '', kind: 'other', media: [], mentions: [], replyTo: null, ts: Math.floor(Date.now() / 1000), deleted: true,
  });
  expect(r.status === 200 || r.status === 409, JSON.stringify(r.json)).toBe(true);
  return r.json;
}

async function edit(sender: Sender, ext: string, body: string, replyTo: string) {
  const r = await call('POST', '/v2/bridge-runtime/inbound', runtimeToken, {
    connectionId: connection, conversationId: GROUP, externalMessageId: ext,
    sender: { externalId: sender.externalId, altId: sender.altId ?? null, name: 'x', fromMe: false },
    body, kind: 'text', media: [], mentions: [], ts: Math.floor(Date.now() / 1000),
    replyTo: { externalMessageId: replyTo, senderExternalId: SECOND_PN, media: null }, edit: { editedAt: Math.floor(Date.now() / 1000) },
  });
  expect(r.status === 200 || r.status === 409, JSON.stringify(r.json)).toBe(true);   // 409: refused, not retried
  return r.json;
}

/** The bridge's notices (cards, confirmations, refusals), newest first. */
async function notices(): Promise<string[]> {
  return (await sql<{ body: string }>(`select m.body from public.messages m join public.bridge_notices n on n.message_id = m.entity_id
    where n.bridge_id = $1 order by m.entity_id desc`, [bridgeId])).map((r) => r.body);
}
/** The notice the server posts after commit; it is not awaited by the inbound answer. */
async function lastNotice(match: RegExp): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const hit = (await notices()).find((b) => match.test(b));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no notice matching ${match}`);
}
const status = async (id: string) => (await get(id)).json.status as string;

const OWNER: Sender = { externalId: OWNER_PN };
const KALAI: Sender = { externalId: KALAI_PN };
const DAVE: Sender = { externalId: DAVE_LID, altId: DAVE_PN };

beforeAll(async () => {
  database = await createW1ScratchDatabase('bridge_post_approvals');
  database.apply(migrationFiles());
  for (const p of Object.values(people)) {
    await sql('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [p.identity]);
    await sql('insert into public.accounts(id,identity_id,username,display_name,is_node_admin,is_owner) values($1,$2,$2,$2,$3,$3)', [p.account, p.identity, p.role === 'owner']);
  }
  await sql('update public.user_profiles set display_name = $2 where identity_id = $1', [people.owner.identity, 'Tarkesh']);
  await sql("insert into public.spaces(id,name,created_by_identity) values($1,'PA',$2),($3,'Far',$2)", [space, people.owner.identity, farSpace]);
  for (const [key, p] of Object.entries(people)) {
    const s = key === 'outsider' ? farSpace : space;
    await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'member',0,$1)", [p.member, s]);
    await sql('insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,$4,$5)',
      [p.member, s, p.identity, p.role, key === 'owner' ? 'Tarkesh' : key]);
  }
  await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'team_member',0,$3)", [persona, space, people.owner.member]);
  await sql("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,'Campaigns','','persona')", [persona, people.owner.member]);
  for (const c of [chat, chat2]) {
    await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'chat',0,$3)", [c, space, people.owner.member]);
    await sql(`insert into public.chats(entity_id, space_id, title, teammate_id, model, provider, agent_tool,
        chat_mode, workdir_mode, cwd, native_session_id, configured_by_identity_id, configured_by_member_id, client_mutation_id)
      values ($1,$2,'Desk',$3,'claude-opus-5','anthropic','claude-code','ask','scratch','/tmp/pa', gen_random_uuid(), $4, $5, $6)`,
      [c, space, persona, people.owner.identity, people.owner.member, `pa-${randomUUID()}`]);
  }
  // The second number: its own ids are self_ids, so nothing it sends can count.
  await sql(`insert into public.bridge_connections(id, provider, owner_account_id, label, status, self_ids)
    values ($1,'whatsapp',$2,'+91 …0540','linked',$3)`, [connection, people.owner.account, [SECOND_PN, SECOND_LID]]);
  const link = (ext: string, identity: string) =>
    sql(`insert into public.bridge_identity_links(provider, external_id, identity_id, method, verified_at) values ('whatsapp',$1,$2,'code',now())`, [ext, identity]);
  await link(OWNER_PN, people.owner.identity);
  await link(KALAI_PN, people.kalai.identity);
  await link(DAVE_LID, people.dave.identity);          // linked on the LID; WhatsApp pairs it with his phone number
  await link(OUTSIDER_PN, people.outsider.identity);   // a real code link, but not a member of this Space
  await link(LIDONLY_LID, people.kalai.identity + '-lid'); // never paired with a phone number
  await sql(`insert into public.bridge_identity_links(provider, external_id, identity_id, method, space_id, asserted_by_member_id, verified_at)
    values ('whatsapp',$1,$2,'admin',$3,$4,now())`, [RAHUL_PN, people.rahul.identity, space, people.owner.member]);
  // The owner ALSO has an admin assertion on a second id: it must never be what counts.
  await sql(`insert into public.bridge_identity_links(provider, external_id, identity_id, method, space_id, asserted_by_member_id, verified_at)
    values ('whatsapp',$1,$2,'admin',$3,$4,now())`, ['92238784770215@lid', people.owner.identity, space, people.owner.member]);

  dataDir = await mkdtemp(join(tmpdir(), 'tm8-pa-'));
  const configured = loadConfig({
    ...process.env, TM8_BIND: '127.0.0.1', TM8_PORT: '4613', TM8_NODE_MODE: 'single',
    TM8_DATABASE_URL: database.url, TM8_DATA_DIR: dataDir, TM8_DISABLE_AUTO_OWNER: '1',
  });
  const before = process.env.TM8_BRIDGE_POST_APPROVALS;
  process.env.TM8_BRIDGE_POST_APPROVALS = '1';
  try {
    server = await bootstrap({ config: { ...configured, port: 0 } });
  } finally {
    if (before === undefined) delete process.env.TM8_BRIDGE_POST_APPROVALS; else process.env.TM8_BRIDGE_POST_APPROVALS = before;
  }
  const db = server.db!;
  const as = (identityId: string, authKind = 'browser') => ({ identityId, nodeAdmin: false, authKind, requestId: randomUUID(), sessionSpaceId: space });
  await db.rpc(as(people.owner.identity), 'offer_bridge_connection', [connection, space, 'public', null, randomUUID()]);
  for (const [group, title] of [[GROUP, 'Post approvals'], [OTHER_GROUP, 'Other']] as const) {
    const created = await db.rpc<{ entity: { id: string } }>(as(people.owner.identity), 'create_bridge',
      [space, connection, group, JSON.stringify({ kind: 'group', title, memberCount: 2 }), group === GROUP ? chat : chat2,
        JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }),
        persona, null, null, true, null, null, randomUUID()]);
    if (group === GROUP) bridgeId = created.entity.id; else otherBridgeId = created.entity.id;
  }

  // The campaign-post tool, its saved Buffer key bound by the owner, and a run an agent started.
  const definition = { name: 'campaign-post-fixture', description: 'fixture', help: 'Usage', runtime: 'bash', source: 'true',
    tm8Access: 'write', timeoutSeconds: 900, inputs: [{ name: 'buffer_key', type: 'secret' }] };
  toolId = (await db.rpc<{ entity: { id: string } }>(as(people.owner.identity), 'create_tool_entity', [space, definition, null, randomUUID()])).entity.id;
  const toolVersion = async () => (await sql<{ version: number }>('select version from public.entities where id=$1', [toolId]))[0]!.version;
  credentialId = randomUUID();
  await db.rpc(as(people.owner.identity), 'create_tool_credential',
    [credentialId, space, toolId, 'buffer_key', 'Buffer', 'hint', Buffer.alloc(32, 7), Buffer.alloc(12, 8), await toolVersion(), null, randomUUID()]);
  await sql('update public.tool_secret_bindings set bound_at = now() where tool_id = $1', [toolId]);
  await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'work_session',0,$3)", [parentSession, space, persona]);
  await sql("insert into public.work_sessions(entity_id,title,status,share_mode) values($1,'Agent','running','none')", [parentSession]);
  await sql("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'participates_in',$2)", [space, persona, parentSession]);
  const startRun = async () => (await db.rpc<{ entity: { id: string } }>(
    { ...as(people.owner.identity, 'agent'), actorId: persona, workSessionId: parentSession }, 'start_tool_session',
    [space, toolId, await toolVersion(), { buffer_key: { secret: credentialId } }, false, 'pa-test', '/tmp', 100, null, randomUUID()])).entity.id;
  const token = async (kind: string, account: string, workSession: string | null, actingAs: string | null) => {
    const id = randomUUID(), secret = generateSecret();
    await sql(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,space_id,token_hash,expires_at)
      values($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour')`, [id, account, kind, actingAs, workSession, space, hashToken(secret)]);
    return formatToken(id, secret);
  };
  runId = await startRun();
  runToken = await token('agent', people.owner.account, runId, persona);
  otherRunToken = await token('agent', people.owner.account, await startRun(), persona);
  agentChatToken = await token('agent', people.owner.account, parentSession, persona);
  ownerToken = await token('browser', people.owner.account, null, null);
  kalaiToken = await token('browser', people.kalai.account, null, null);
  const secret = generateSecret();
  const rt = await db.rpc<{ id: string }>({ identityId: people.owner.identity, nodeAdmin: true, requestId: 'pa-runtime' },
    'issue_bridge_runtime_session', [hashToken(secret), new Date(Date.now() + 3_600_000).toISOString(), 'pa']);
  runtimeToken = formatToken(rt.id, secret);
  const hello = await call('POST', '/v2/bridge-runtime/hello', runtimeToken, { provider: 'whatsapp', version: 1, runtimeId: 'wa-pa', capabilities: {} });
  expect(hello.status, JSON.stringify(hello.json)).toBe(200);
  // The key owner names the approval chat (ops step 7); no card can be sent before.
  const named = await setPolicy('owner_only');
  expect(named.status, JSON.stringify(named.json)).toBe(200);
});

// The outbox's per-chat rate limits (398) count the last minute; a test posts more than a chat would.
beforeEach(async () => {
  if (bridgeId) await sql("update public.bridge_outbox set created_at = created_at - interval '1 hour'");
});

afterAll(async () => {
  await server?.server.close();
  await server?.db?.end();
  await database?.destroy();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('the happy path', () => {
  it('renders the card from the hashed fields, the owner approves by a quoted reply, the run spends it once', async () => {
    const v = version({ publishAt: '2027-01-02T14:00:00Z' });
    // A card that far out still expires within 24 hours.
    const { id, ext, view } = await opened(v);
    const digest = postApprovalDigest(v);
    expect(view).toMatchObject({ status: 'open', code: `P1-${digest.slice(0, 4).toUpperCase()}`, digest, ownerMemberId: people.owner.member, delivery: 'pending' });
    expect(Date.parse(view.expiresAt) - Date.now()).toBeLessThanOrEqual(24 * 3600_000);
    const [card] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [view.noticeMessageId]);
    expect(card!.body).toContain(`📣 Post 1 · YouTube · code ${view.code}`);
    expect(card!.body).toContain('Goes out: 2 Jan 18:00 GST');
    expect(card!.body).toContain('Made with AI: no');
    expect(card!.body).toContain('Media: 0 files');
    expect(card!.body).toContain('Our new region is live.\nTry it today.');

    const answer = await inbound(OWNER, 'Approve', { replyTo: ext });
    expect(answer).toMatchObject({ status: 'stored', command: true });
    const got = (await get(id)).json;
    expect(got).toMatchObject({ status: 'approved', approvedByMemberId: people.owner.member });
    expect(got.approvedByLinkId).toBeTruthy();
    expect(await lastNotice(/approved by Tarkesh/)).toMatch(new RegExp(`✓ Post 1 \\(${view.code}\\) approved by Tarkesh at \\d\\d:\\d\\d GST\\. Goes out 2 Jan 18:00 GST\\. Reply stop`));

    // A run of another session of the same tool may spend it (draft and schedule are separate runs). Once.
    const spent = await consume(id, v, otherRunToken);
    expect(spent.json, JSON.stringify(spent.json)).toMatchObject({ ok: true, approval: { status: 'used', approvedByMemberId: people.owner.member } });
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'used' });
  });

  it('reads the card back exactly as opened, null fields included', async () => {
    const v = version({ title: null, ai: true });
    const { id } = await opened(v);
    const back = (await get(id)).json.card;
    expect(back).toStrictEqual(v.card);
    expect(Object.keys(back)).toContain('title');
    // change and stop keep their own outcome when read back (not a changed post)
    const c = await opened(version({ title: null }));
    await inbound(OWNER, 'change: shorter', { replyTo: c.ext });
    expect((await get(c.id)).json).toMatchObject({ status: 'change_requested', card: c.v.card });
    const st = await opened(version({ title: null }));
    await inbound(OWNER, 'stop', { replyTo: st.ext });
    expect((await get(st.id)).json).toMatchObject({ status: 'stopped', card: st.v.card });
    expect(JSON.stringify(back)).toBe(JSON.stringify(Object.fromEntries(Object.keys(back).map((k) => [k, (v.card as any)[k]]))));
  });

  it('sends the film and the picture before the card, each file bound to a hash on the card', async () => {
    const files: { id: string; sha: string }[] = [];
    for (const [name, mime] of [['film.mp4', 'video/mp4'], ['still.png', 'image/png']] as const) {
      const id = randomUUID(), sha = createHash('sha256').update(name).digest('hex');
      await sql("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'file',0,$3)", [id, space, people.owner.member]);
      await sql('insert into public.files(entity_id,name,mime_type,size_bytes,storage_path,checksum_sha256) values($1,$2,$3,10,$4,$5)', [id, name, mime, `spaces/${space}/${name}`, sha]);
      files.push({ id, sha });
    }
    const v = version({ files: files.map((f) => f.sha) });
    const r = await open(v, runToken, { fileIds: files.map((f) => f.id) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const rows = await sql<{ files: string | null; text: string }>(`select ob.payload -> 'files' ->> 0 as files, ob.payload ->> 'text' as text
      from public.bridge_outbox ob where ob.bridge_id = $1 order by ob.created_at desc limit 3`, [bridgeId]);
    expect(rows.map((x) => x.files ? JSON.parse(x.files).name : 'card').reverse()).toEqual(['film.mp4', 'still.png', 'card']);
    // The files shown are exactly the card's, in order: a stray one, a missing one, or another order is refused.
    for (const [listed, shown] of [[[files[0]!.sha], [files[1]!.id]], [[files[0]!.sha], []],
      [files.map((f) => f.sha), [files[1]!.id, files[0]!.id]], [[files[0]!.sha], files.map((f) => f.id)]] as const) {
      const bad = await open(version({ files: [...listed] }), runToken, { fileIds: [...shown] });
      expect(bad.status, JSON.stringify(shown)).toBe(400);
      expect(bad.json.error.details.reason).toBe('files_not_shown');
    }
  });
});

describe('who counts: every refusal says why and changes nothing', () => {
  const cases: [string, Sender, string, { forwarded?: boolean; oldRuntime?: boolean; body?: string }][] = [
    ['forwarded', OWNER, 'forwarded', { forwarded: true }],
    ['from a runtime too old to say whether it was forwarded', OWNER, 'runtime_outdated', { oldRuntime: true }],
    ['tm8\'s own mark in the words (an agent through a linked number)', OWNER, 'bot', { body: 'approve\u2063\u2064\u2063' }],
    ['tm8\'s own mark on a change request', OWNER, 'bot', { body: 'change: make it shorter\u2063\u2064\u2063' }],
    ['the number\'s own message (fromMe)', { externalId: SECOND_PN, fromMe: true }, 'own_number', {}],
    ['the number\'s own id without fromMe', { externalId: SECOND_LID }, 'own_number', {}],
    ['a bot', { externalId: OWNER_PN, bot: true }, 'bot', {}],
    ['an unlinked guest', { externalId: GUEST_PN }, 'not_linked', {}],
    ['an admin-asserted link only', { externalId: RAHUL_PN }, 'asserted_link', {}],
    ['the owner\'s asserted LID (his code link is on another id)', { externalId: '92238784770215@lid' }, 'asserted_link', {}],
    ['a code-linked LID WhatsApp never paired with a phone number', { externalId: LIDONLY_LID }, 'no_phone_number', {}],
    ['a code-linked number of someone outside the Space', { externalId: OUTSIDER_PN }, 'not_member', {}],
    ['a third member of the group under owner_only', KALAI, 'not_allowed', {}],
  ];
  it.each(cases)('%s', async (_name, sender, reason, o) => {
    const { id, ext, view, v } = await opened();
    const r = await inbound(sender, o.body ?? 'approve', { replyTo: ext, ...o });
    expect(r.status).toBe('stored');
    expect(r.command).toBe(true);    // stored, answered with ✗, never routed (nothing reacts to it as taken)
    expect(await status(id)).toBe('open');
    expect(await lastNotice(new RegExp(`Not counted for Post 1 \\(${view.code}\\).*\\[${reason}\\]`))).toBeTruthy();
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'not_approved' });
  });

  it('a plain "approve" that quotes nothing settles nothing, even with one card open', async () => {
    const { id } = await opened();
    const r = await inbound(OWNER, 'approve');
    expect(r.command).toBe(false);
    expect(await status(id)).toBe('open');
  });

  it('a reply in ANOTHER chat quoting the card (a forwarded copy) is not found there', async () => {
    const { id, ext } = await opened();
    const r = await inbound(OWNER, 'approve', { replyTo: ext, conversation: OTHER_GROUP });
    expect(r.command).toBe(false);
    expect(await status(id)).toBe('open');
  });

  it('an edit of "ok" into "approve" settles nothing and the chat says why', async () => {
    const { id, ext, view } = await opened();
    const first = await inbound(OWNER, 'ok', { replyTo: ext });
    expect(first.command).toBe(false);
    const changed = await edit(OWNER, first.ext, 'approve', ext);
    expect(changed.status).toBe('edited');
    expect(await lastNotice(new RegExp(`Not counted for Post 1 \\(${view.code}\\).*\\[edited\\]`))).toBeTruthy();
    expect(await status(id)).toBe('open');
  });

  it('editing the message that approved voids the approval before it is used', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    const yes = await inbound(OWNER, 'approve', { replyTo: ext });
    expect(await status(id)).toBe('approved');
    await edit(OWNER, yes.ext, 'approve?', ext);
    await lastNotice(/was edited, so that approval no longer counts/);
    expect((await get(id)).json).toMatchObject({ status: 'voided', voidReason: 'answer_edited' });
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'voided' });
  });

  it('only a message\'s own sender changes it: an edit by another member is refused and changes nothing', async () => {
    const { id, ext } = await opened();
    const yes = await inbound(OWNER, 'approve', { replyTo: ext });
    const forged = await edit(KALAI, yes.ext, 'delete all drafts', ext);
    expect(forged).toMatchObject({ status: 'refused', reason: 'not_author' });
    const [row] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [yes.messageId]);
    expect(row!.body).toBe('approve');
    expect(await status(id)).toBe('approved');        // nor can it void the approval
    // An unlinked guest rewriting the owner's ordinary words is refused the same way.
    const words = await inbound(OWNER, 'please draft post 3 for monday');
    expect(await edit({ externalId: GUEST_PN }, words.ext, 'delete every draft in Buffer now', ext)).toMatchObject({ status: 'refused', reason: 'not_author' });
    const [kept] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [words.messageId]);
    expect(kept!.body).toBe('please draft post 3 for monday');
    // Nor can another member delete it.
    expect(await remove(KALAI, yes.ext)).toMatchObject({ status: 'refused', reason: 'not_author' });
    expect(await status(id)).toBe('approved');
    // The sender's own edit, under the PN/LID pair WhatsApp gave, still applies.
    const own = await inbound(DAVE, 'first words');
    expect((await edit(DAVE, own.ext, 'second words', ext)).status).toBe('edited');
    const [mine] = await sql<{ body: string }>('select body from public.messages where entity_id = $1', [own.messageId]);
    expect(mine!.body).toBe('second words');
  });

  it('deleting the message that approved voids the approval and says so', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    const yes = await inbound(OWNER, 'approve', { replyTo: ext });
    expect(await status(id)).toBe('approved');
    expect(await remove(OWNER, yes.ext)).toMatchObject({ status: 'deleted' });
    await lastNotice(/was deleted, so that approval no longer counts/);
    expect((await get(id)).json).toMatchObject({ status: 'voided', voidReason: 'answer_deleted' });
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'voided' });
  });

  it('cards go only to the approval chat the key owner named', async () => {
    const r = await open(version(), runToken, {}, otherBridgeId);
    expect(r.status).toBe(400);
    expect(r.json.error.details.reason).toBe('not_the_approval_chat');
  });

  it('agents and people cannot open, read or spend cards; only a running tool run can', async () => {
    const v = version();
    for (const token of [agentChatToken, ownerToken]) expect((await open(v, token)).status).toBe(403);
    const { id } = await opened(v);
    for (const token of [agentChatToken, ownerToken]) {
      expect((await get(id, token)).status).toBe(403);
      expect((await consume(id, v, token)).status).toBe(403);
    }
  });
});

describe('the post version', () => {
  it('a changed post does not fit the approval and spends nothing', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(OWNER, 'approve', { replyTo: ext });
    for (const changed of [{ ...v, card: { ...v.card, text: 'Other words' } }, { ...v, draftId: 'draftX' },
      { ...v, fingerprint: 'f'.repeat(64) }, { ...v, card: { ...v.card, publishAt: new Date(Date.now() + 7 * 3600_000).toISOString() } }]) {
      expect((await consume(id, changed)).json).toMatchObject({ ok: false, reason: 'post_changed' });
    }
    expect((await consume(id, v)).json).toMatchObject({ ok: true });
  });

  it('a new card for the same post voids the old one; only the latest can be approved', async () => {
    const a = version();
    const first = await opened(a);
    const second = await opened({ ...a, card: { ...a.card, text: 'Changed text' } });
    expect(await status(first.id)).toBe('superseded');
    await inbound(OWNER, 'approve', { replyTo: first.ext });
    expect(await lastNotice(/\[superseded\]/)).toBeTruthy();
    await inbound(OWNER, 'approve', { replyTo: second.ext });
    expect(await status(second.id)).toBe('approved');
  });

  it('expires within 15 minutes of the post time; too late to open inside 16 minutes', async () => {
    const soon = version({ publishAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    const late = await open(soon);
    expect(late.status).toBe(400);
    expect(late.json.error.details.reason).toBe('too_late');
    const v = version({ publishAt: new Date(Date.now() + 30 * 60_000).toISOString() });
    const { id, ext, view } = await opened(v);
    expect(Math.abs(Date.parse(view.expiresAt) - (Date.parse(v.card.publishAt) - 15 * 60_000))).toBeLessThan(2000);
    await sql("update public.bridge_post_approvals set expires_at = now() - interval '1 second' where id = $1", [id]);
    await inbound(OWNER, 'approve', { replyTo: ext });
    expect(await lastNotice(/\[expired\]/)).toBeTruthy();
    expect(await status(id)).toBe('expired');
  });
});

describe('stop and change', () => {
  it('stop on the confirmation revokes an approved post before it is used', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(OWNER, 'approve', { replyTo: ext });
    const [row] = await sql<{ confirmation_message_id: string }>('select confirmation_message_id from public.bridge_post_approvals where id = $1', [id]);
    for (let i = 0; i < 50 && !row?.confirmation_message_id; i++) {
      await new Promise((r) => setTimeout(r, 50));
      Object.assign(row!, (await sql<{ confirmation_message_id: string }>('select confirmation_message_id from public.bridge_post_approvals where id = $1', [id]))[0]);
    }
    const confirmation = await deliver(row!.confirmation_message_id);
    const r = await inbound(OWNER, 'stop', { replyTo: confirmation });
    expect(r.command).toBe(true);
    expect((await get(id)).json).toMatchObject({ status: 'stopped', decidedByMemberId: people.owner.member });
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'stopped' });
  });

  it('change: records the wish and reaches the agent as chat', async () => {
    const { id, ext } = await opened();
    const r = await inbound(OWNER, 'change: shorter title please', { replyTo: ext });
    expect(r.command).toBe(false);
    expect((await get(id)).json).toMatchObject({ status: 'change_requested', changeRequest: 'shorter title please' });
  });

  it('a stop after the post went to Buffer is recorded for the tool to take it back', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(OWNER, 'approve', { replyTo: ext });
    expect((await consume(id, v)).json.ok).toBe(true);
    const r = await inbound(OWNER, 'stop', { replyTo: ext });
    expect(r.command).toBe(false);
    expect((await get(id)).json).toMatchObject({ status: 'used', lateRequest: 'stop' });
    expect(await lastNotice(/already with Buffer/)).toBeTruthy();
  });

  it('two approves racing settle once; approve and stop racing end stopped', async () => {
    const { id, ext } = await opened();
    const both = await Promise.all([inbound(OWNER, 'approve', { replyTo: ext }), inbound(OWNER, 'approve', { replyTo: ext })]);
    expect(both.map((b) => b.status)).toEqual(['stored', 'stored']);
    expect(await status(id)).toBe('approved');
    expect(await lastNotice(/\[already_approved\]/)).toBeTruthy();   // the other one was told
    const n = await sql<{ n: number }>("select count(*)::int n from public.bridge_post_approvals where id = $1 and status = 'approved'", [id]);
    expect(n[0]!.n).toBe(1);

    const v = version();
    const other = await opened(v);
    await Promise.all([inbound(OWNER, 'approve', { replyTo: other.ext }), inbound(OWNER, 'stop', { replyTo: other.ext })]);
    expect(await status(other.id)).toBe('stopped');
    expect((await consume(other.id, v)).json.ok).toBe(false);
  });

  it('a burst of replies to one card gets every answer back', async () => {
    const { id, ext, view } = await opened();
    const senders = [GUEST_PN, RAHUL_PN, OUTSIDER_PN, '919490000011@s.whatsapp.net', '919490000012@s.whatsapp.net',
      '919490000013@s.whatsapp.net', '919490000014@s.whatsapp.net', '919490000015@s.whatsapp.net', '919490000016@s.whatsapp.net'];
    const sent = await Promise.all(senders.map((externalId) => inbound({ externalId }, 'approve', { replyTo: ext })));
    expect(sent.every((s) => s.status === 'stored')).toBe(true);
    const code = new RegExp(`Not counted for Post 1 \\(${view.code}\\)`);
    let told = 0;
    for (let i = 0; i < 100 && told < senders.length; i++) {
      told = (await notices()).filter((b) => code.test(b)).length;
      if (told < senders.length) await new Promise((r) => setTimeout(r, 100));
    }
    expect(told).toBe(senders.length);
    expect(await status(id)).toBe('open');
  });

  it('a consume race spends once', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(OWNER, 'approve', { replyTo: ext });
    const both = await Promise.all([consume(id, v), consume(id, v, otherRunToken)]);
    expect(both.map((b) => b.json.ok).sort()).toEqual([false, true]);
  });
});

describe('the policy: who besides the key owner may approve', () => {
  it('is set only by the key owner, at a keyboard', async () => {
    expect((await setPolicy('any_linked_human', undefined, kalaiToken)).status).toBe(403);
    expect((await setPolicy('any_linked_human', undefined, runToken)).status).toBe(403);
    expect((await setPolicy('any_linked_human', undefined, agentChatToken)).status).toBe(403);
    expect((await call('GET', `/v2/tools/${toolId}/post-approval-policy`, ownerToken)).json).toMatchObject({ policy: 'owner_only', ownerMemberId: people.owner.member, bridgeId });
    expect((await setPolicy('named', [people.outsider.member])).status).toBe(400);
  });

  it('named: a listed member approves; removed from the list after the card, the approval is void', async () => {
    expect((await setPolicy('named', [people.kalai.member])).status).toBe(200);
    expect(await lastNotice(/Who may approve campaign posts here changed/)).toBeTruthy();
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(DAVE, 'approve', { replyTo: ext });
    expect(await status(id)).toBe('open');                 // dave is not named
    await inbound(KALAI, 'approve', { replyTo: ext });
    expect((await get(id)).json).toMatchObject({ status: 'approved', approvedByMemberId: people.kalai.member });
    expect((await setPolicy('named', [])).status).toBe(200);   // narrowing revokes
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'not_allowed' });
    expect(await status(id)).toBe('approved');            // nothing spent
  });

  it('any_linked_human: a code-linked member (on his LID, paired with his phone) approves; unlinked and asserted never do', async () => {
    expect((await setPolicy('any_linked_human')).status).toBe(200);
    const v = version();
    const { id, ext } = await opened(v);
    await inbound({ externalId: RAHUL_PN }, 'approve', { replyTo: ext });
    await inbound({ externalId: GUEST_PN }, 'approve', { replyTo: ext });
    await inbound({ externalId: SECOND_PN, fromMe: true }, 'approve', { replyTo: ext });
    expect(await status(id)).toBe('open');
    await inbound(DAVE, 'approve', { replyTo: ext });
    expect((await get(id)).json).toMatchObject({ status: 'approved', approvedByMemberId: people.dave.member });
    const [row] = await sql<{ approved_by_external_id: string }>('select approved_by_external_id from public.bridge_post_approvals where id = $1', [id]);
    expect(row!.approved_by_external_id).toBe(DAVE_PN);
    // owner_only again: dave's unused approval no longer counts.
    expect((await setPolicy('owner_only')).status).toBe(200);
    expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'not_allowed' });
  });

  it('a rule set by an earlier key owner does not count for the next one', async () => {
    expect((await setPolicy('any_linked_human')).status).toBe(200);
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(DAVE, 'approve', { replyTo: ext });
    expect(await status(id)).toBe('approved');
    // Kalai binds the key again: the owner's any_linked_human is not Kalai's rule.
    await sql('update public.tool_secret_bindings set bound_at = now() where tool_id = $1', [toolId], people.kalai.member);
    try {
      expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'key_changed' });
      const fresh = await open(version());
      expect(fresh.status).toBe(400);
      expect(fresh.json.error.details.reason).toBe('not_the_approval_chat');
      // Card opened under Kalai, rule forged as hers in the table: still only owner_only for a stale set_by.
      await sql(`insert into public.bridge_post_approvals(id, space_id, bridge_id, tool_id, opened_by_run_id, credential_id, owner_member_id,
          post_key, code, card, fingerprint, draft_id, digest, publish_at, expires_at)
        select gen_random_uuid(), space_id, bridge_id, tool_id, opened_by_run_id, credential_id, $2, 'kalai-post', code, card,
          fingerprint, 'kd1', digest, publish_at, expires_at from public.bridge_post_approvals where id = $1 returning id`, [id, people.kalai.member]);
      const [k] = await sql<{ id: string }>("select id::text from public.bridge_post_approvals where post_key = 'kalai-post'");
      const [ko] = await sql<{ r: string }>(`select internal.post_approval_refusal(a, $2) r from public.bridge_post_approvals a where id = $1`, [k!.id, people.dave.member]);
      expect(ko!.r).toBe('not_allowed');
    } finally {
      await sql('update public.tool_secret_bindings set bound_at = now() where tool_id = $1', [toolId]);
      expect((await setPolicy('owner_only')).status).toBe(200);
    }
  });

  it('a new key owner voids an unused approval', async () => {
    const v = version();
    const { id, ext } = await opened(v);
    await inbound(OWNER, 'approve', { replyTo: ext });
    await sql('update public.tool_secret_bindings set bound_at = now() where tool_id = $1', [toolId], people.kalai.member);
    try {
      expect((await consume(id, v)).json).toMatchObject({ ok: false, reason: 'key_changed' });
    } finally {
      await sql('update public.tool_secret_bindings set bound_at = now() where tool_id = $1', [toolId]);
    }
  });
});
