/**
 * Bridges B1b-2 over the real server (migration 398, bridges/runtime/*).
 *
 * ac8 / §2.5: the node mints a bridge_runtime session; it reaches its own doors
 * and nothing else — every catalog operation and the events socket refuse it.
 * ac2 / §7.3 item 5: the doors refuse every other kind of caller.
 * ac4 / §7.3 item 12: the allowlist is pushed on the runtime's socket on
 * change, and a pause takes the group off within 5 s.
 * ac7 / D35: allowlist versions keep growing across a server restart.
 * ac1 / §7.3 item 3: an @tm8 message over HTTP starts a turn; the answer is
 * dispatched on the socket signed with the teammate and settles `sent`.
 * ac10: messages.post answers a refused bridged post with its reason.
 * ac6: the watchdog job raises the fyi and reacts ⚠️ through the outbox.
 * 431: an image posted in tm8 leaves as an image (`media`), captioned with the text.
 */
import { createReadStream } from 'node:fs';
import { mkdtemp, mkdir, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { OPERATIONS, TM8_CLIENT_HEADER, TM8_CLIENT_HEADER_VALUE, WHATSAPP_CAPABILITIES, type AllowlistFrame, type ServerFrame } from '@tm8/contract';

// The WhatsApp runtime's own uploader, so the large-file test drives the server with the bytes and headers it really sends.
import { HttpWsLink } from '../../../../integrations/whatsapp-bridge/src/runtime/link.js';

import { createDb } from '../../src/db/client.js';
import { createW2BlobStore } from '../../src/files/w2-blob-store.js';
import type { Db } from '../../src/db/types.js';
import { loadConfig } from '../../src/http/config.js';
import { formatToken, generateSecret, hashToken } from '../../src/identity/crypto.js';
import { issueBridgeRuntimeSession } from '../../src/identity/pg-auth.js';
import { bootstrap, type BootstrappedServer } from '../../src/main.js';
import { bridgeWatchdogJob } from '../../src/scheduler/jobs/bridge-watchdog.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let db: Db;
let server: BootstrappedServer;
let dataDir = '';
const spaceId = randomUUID(), ownerMember = randomUUID(), teammate = randomUUID(), chat = randomUUID();
const ownerIdentity = `b1b2-srv-${randomUUID()}`, ownerAccount = randomUUID();
const connection = randomUUID();
const GROUP = '120363777@g.us';
let bridge = '';
let runtimeToken = '';
let browserToken = '';
const sockets: WebSocket[] = [];

async function boot(): Promise<BootstrappedServer> {
  const configured = loadConfig({
    ...process.env,
    TM8_BIND: '127.0.0.1',
    TM8_PORT: '4611',
    TM8_NODE_MODE: 'single',
    TM8_DATABASE_URL: database.url,
    TM8_DATA_DIR: dataDir,
    TM8_DISABLE_AUTO_OWNER: '1',
  });
  return bootstrap({ config: { ...configured, port: 0 } });
}

async function call(path: string, token: string, body: unknown = {}, method = 'POST'): Promise<{ status: number; body: any }> {
  const response = await fetch(new URL(path, server.url), {
    method,
    headers: {
      [TM8_CLIENT_HEADER]: TM8_CLIENT_HEADER_VALUE,
      authorization: `Bearer ${token}`,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** The runtime's push socket: every frame it receives, in order. */
function runtimeSocket(runtimeId: string): Promise<{ frames: ServerFrame[]; ws: WebSocket }> {
  const url = new URL('/v2/ws', server.url);
  url.protocol = 'ws:';
  url.searchParams.set('bridgeRuntime', runtimeId);
  const ws = new WebSocket(url, { headers: { authorization: `Bearer ${runtimeToken}` } } as unknown as string[]);
  sockets.push(ws);
  const frames: ServerFrame[] = [];
  ws.onmessage = (ev) => {
    const frame = JSON.parse(String(ev.data)) as ServerFrame;
    frames.push(frame);
    if (frame.type === 'react') void call('/v2/bridge-runtime/sent', runtimeToken, { outboxId: frame.outboxId, connectionId: frame.connectionId, externalMessageId: `react-${frame.outboxId}` });
  };
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve({ frames, ws });
    ws.onerror = () => reject(new Error('runtime socket refused'));
  });
}

async function until<T>(probe: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function download(frame: Extract<ServerFrame, { type: 'send' }>, token = runtimeToken, fileId = frame.media!.fileEntityId!) {
  return fetch(new URL('/v2/bridge-runtime/outbound-media', server.url), { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ outboxId: frame.outboxId, connectionId: frame.connectionId, fileEntityId: fileId }) });
}

const hello = (runtimeId: string) => call('/v2/bridge-runtime/hello', runtimeToken,
  { provider: 'whatsapp', version: 3, runtimeId, capabilities: {} });

beforeAll(async () => {
  database = await createW1ScratchDatabase('bridges_b1b2_srv');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  dataDir = await mkdtemp(join(tmpdir(), 'tm8-b1b2-'));
  await database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    await c.query(`insert into public.user_profiles(identity_id, display_name) values ($1,'Owner')`, [ownerIdentity]);
    await c.query(`insert into public.accounts(id, identity_id, username, is_owner, is_node_admin) values ($1,$2,'b1b2-srv',true,true)`,
      [ownerAccount, ownerIdentity]);
    await c.query(`insert into public.spaces(id, name, created_by_identity) values ($1,'Bridges server',$2)`, [spaceId, ownerIdentity]);
    await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'member',$1)`, [ownerMember, spaceId]);
    await c.query(`insert into public.members(entity_id, space_id, identity_id, role, display_name) values ($1,$2,$3,'owner','Owner')`,
      [ownerMember, spaceId, ownerIdentity]);
    await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'team_member',$3)`, [teammate, spaceId, ownerMember]);
    await c.query(`insert into public.team_members(entity_id, owner_member_id, name, role, identity) values ($1,$2,'Infra Bot','worker','persona')`,
      [teammate, ownerMember]);
    await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'chat',$3)`, [chat, spaceId, ownerMember]);
    await c.query(`insert into public.chats(entity_id, space_id, title, teammate_id, model, provider, agent_tool,
        chat_mode, workdir_mode, cwd, native_session_id, configured_by_identity_id, configured_by_member_id, client_mutation_id)
      values ($1,$2,'Infra main',$3,'claude-opus-5','anthropic','claude-code','ask','scratch','/tmp/b1b2', gen_random_uuid(), $4, $5, $6)`,
      [chat, spaceId, teammate, ownerIdentity, ownerMember, `b1b2-${randomUUID()}`]);
    await c.query(`insert into public.bridge_connections(id, provider, owner_account_id, label, status) values ($1,'whatsapp',$2,'+91 …9494','linked')`,
      [connection, ownerAccount]);
  });
  // 421 (B1b-5, D32): a bridge rides its connection's offered credential in the space.
  await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
    q.rpc('offer_bridge_connection', [connection, spaceId, 'public', null, randomUUID()]));
  const created = await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
    q.rpc<{ entity: { id: string } }>('create_bridge', [spaceId, connection, GROUP,
      JSON.stringify({ kind: 'group', title: 'Infra', memberCount: 4 }), chat,
      JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }),
      teammate, null, null, true, null, null, randomUUID()]));
  bridge = created.entity.id;
  runtimeToken = (await issueBridgeRuntimeSession(db, { identityId: ownerIdentity, nodeAdmin: true, requestId: 'mint' }, 'whatsapp-runtime')).token;
  const secret = generateSecret();
  const row = await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
    q.rpc<{ id: string }>('issue_auth_session', [ownerAccount, hashToken(secret), 'browser',
      new Date(Date.now() + 3_600_000).toISOString(), null, 'b1b2 browser']));
  browserToken = formatToken(row.id, secret);
  server = await boot();
});

afterAll(async () => {
  for (const ws of sockets) ws.close();
  await server?.server.close();
  await server?.db?.end();
  await db?.end();
  await database?.destroy();
  // The blobs stored here include a 150 MB zip; leave nothing behind in the temp dir.
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('the bridge_runtime session reaches its doors and nothing else (ac2, ac8)', () => {
  it('answers hello with each connection, a 32-byte stateKey and an allowlist', async () => {
    const r = await hello('wa-srv');
    expect(r.status).toBe(200);
    const mine = r.body.connections.find((c: { connectionId: string }) => c.connectionId === connection);
    expect(Buffer.from(mine.stateKey, 'base64')).toHaveLength(32);
    expect(mine.allowlist).toMatchObject({ type: 'allowlist', connectionId: connection, conversationIds: [GROUP] });
  });

  it('every catalog operation refuses it forbidden, messages.post included', async () => {
    const other: string[] = [];
    for (const op of OPERATIONS) {
      // The /v2/ws upgrades (events.subscribe, containers.stream) are not HTTP calls;
      // the socket's refusal is its own test below.
      if ((op.method as string) === 'WS') continue;
      const path = op.path.replace(/:[A-Za-z]+/g, () => randomUUID());
      const r = await call(path, runtimeToken, {}, op.method);
      if (r.status !== 403) other.push(`${op.name} ${r.status}`);
    }
    expect(other).toEqual([]);
    const post = await call('/v2/messages', runtimeToken, { anchorIds: [bridge], body: 'x', clientMutationId: randomUUID() });
    expect(post.status).toBe(403);
    expect(post.body.error?.code ?? post.body.code).toBe('forbidden');
  });

  it('the events socket refuses it; only the ?bridgeRuntime socket admits it', async () => {
    const url = new URL('/v2/ws', server.url);
    url.protocol = 'ws:';
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${runtimeToken}` } } as unknown as string[]);
    sockets.push(ws);
    const opened = await new Promise<boolean>((resolve) => { ws.onopen = () => resolve(true); ws.onerror = () => resolve(false); });
    expect(opened).toBe(false);
  });

  it("the owner's own session list keeps its human sessions and never shows the runtime's (398 replaces list_auth_sessions)", async () => {
    const listed = await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
      q.rpc<{ kind: string }[]>('list_auth_sessions', [null]));
    const kinds = listed.map((s) => s.kind);
    expect(kinds).toContain('browser');
    expect(kinds).not.toContain('bridge_runtime');
    const [live] = await database.query<{ n: number }>(`select count(*)::int as n from public.auth_sessions
      where kind = 'bridge_runtime' and revoked_at is null`);
    expect(live!.n).toBe(1);
  });

  it('the doors refuse a human session', async () => {
    const r = await call('/v2/bridge-runtime/inbound', browserToken, { connectionId: connection });
    expect(r.status).toBe(403);
    const h = await call('/v2/bridge-runtime/hello', browserToken, { provider: 'whatsapp', runtimeId: 'x', version: 1 });
    expect(h.status).toBe(403);
  });
});

describe('the push socket, the allowlist and a restart (ac4, ac7)', () => {
  let lastVersion = 0;
  it('pausing the bridge pushes a list without the group, with a higher version, within 5 s', async () => {
    const { frames } = await runtimeSocket('wa-srv');
    const first = await hello('wa-srv');
    lastVersion = first.body.connections[0].allowlist.version;
    const [v] = await database.query<{ version: number }>('select version from public.entities where id = $1', [bridge]);
    await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
      q.rpc('pause_bridge', [bridge, v!.version, null, randomUUID()]));
    const pushed = await until(() => frames.find((f): f is AllowlistFrame => f.type === 'allowlist' && f.version > lastVersion));
    expect(pushed.conversationIds).toEqual([]);
    lastVersion = pushed.version;
    const [w] = await database.query<{ version: number }>('select version from public.entities where id = $1', [bridge]);
    await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
      q.rpc('resume_bridge', [bridge, w!.version, null, randomUUID()]));
    const back = await until(() => frames.find((f): f is AllowlistFrame => f.type === 'allowlist' && f.version > lastVersion));
    expect(back.conversationIds).toEqual([GROUP]);
    lastVersion = back.version;
  });

  it('after a server restart the next allowlist version is higher than the last one sent (D35)', async () => {
    for (const ws of sockets) ws.close();
    await server.server.close();
    await server.db?.end();
    server = await boot();
    const again = await hello('wa-srv');
    expect(again.status).toBe(200);
    expect(again.body.connections[0].allowlist.version).toBeGreaterThan(lastVersion);
  });
});

describe('a message end to end (ac1, ac10, ac6)', () => {
  it('@tm8 is stored on the bridge as the participant, starts a turn, and the answer leaves signed and settles sent', async () => {
    const { frames } = await runtimeSocket('wa-srv');
    await hello('wa-srv');
    const inbound = await call('/v2/bridge-runtime/inbound', runtimeToken, {
      connectionId: connection, conversationId: GROUP, externalMessageId: '3EB0SRV1',
      sender: { externalId: '919800000001@s.whatsapp.net', altId: null, name: 'Rahul', fromMe: false },
      body: '@tm8 is the deploy done?', kind: 'text', media: [], replyTo: null, mentions: [], ts: 1_790_000_100,
    });
    expect(inbound.status).toBe(200);
    expect(inbound.body).toMatchObject({ status: 'stored', routed: true });
    const again = await call('/v2/bridge-runtime/inbound', runtimeToken, {
      connectionId: connection, conversationId: GROUP, externalMessageId: '3EB0SRV1',
      sender: { externalId: '919800000001@s.whatsapp.net', altId: null, name: 'Rahul', fromMe: false },
      body: '@tm8 is the deploy done?', kind: 'text', media: [], replyTo: null, mentions: [], ts: 1_790_000_100,
    });
    expect(again.body).toMatchObject({ status: 'duplicate', messageId: inbound.body.messageId });

    const [turn] = await database.query<{ turn_id: string }>('select turn_id from public.chat_turns where user_message_id = $1', [inbound.body.copyId]);
    const answer = randomUUID();
    await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'message',$3)`, [answer, spaceId, teammate]);
      await c.query(`insert into public.messages(entity_id, anchor_id, author_id, body) values ($1,$2,$3,'Yes, at 10:40.')`, [answer, chat, teammate]);
      await c.query(`update public.chat_turns set state = 'completed', agent_message_id = $2, completed_at = now() where turn_id = $1`, [turn!.turn_id, answer]);
    });
    const send = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'send' }> => f.type === 'send'));
    expect(send).toMatchObject({ connectionId: connection, conversationId: GROUP, text: 'Infra Bot: Yes, at 10:40.',
      replyTo: { externalMessageId: '3EB0SRV1', fromMe: false, text: '@tm8 is the deploy done?' } });
    const sent = await call('/v2/bridge-runtime/sent', runtimeToken,
      { outboxId: send.outboxId, connectionId: connection, externalMessageId: 'BAE5SRV1', message: { conversation: 'x' } });
    expect(sent.body).toMatchObject({ status: 'sent' });
    const badge = await db.rpc<{ status: string }[]>({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() },
      'internal.bridge_message_delivery', [[answer]]);
    expect(badge[0]).toMatchObject({ status: 'sent', externalMessageId: 'BAE5SRV1' });
  });

  it('messages.post on a paused bridge stores the message and answers bridge_paused (ac10)', async () => {
    const [v] = await database.query<{ version: number }>('select version from public.entities where id = $1', [bridge]);
    await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
      q.rpc('pause_bridge', [bridge, v!.version, null, randomUUID()]));
    const r = await call('/v2/messages', browserToken, { anchorIds: [bridge], body: 'heads up, deploying', clientMutationId: randomUUID() });
    expect(r.status).toBe(200);
    const data = r.body.data ?? r.body;
    expect(data.messages).toHaveLength(1);
    expect(data.bridgeDelivery).toEqual([expect.objectContaining({ bridgeId: bridge, status: 'refused', reason: 'bridge_paused' })]);
    const [w] = await database.query<{ version: number }>('select version from public.entities where id = $1', [bridge]);
    await db.tx({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() }, (q) =>
      q.rpc('resume_bridge', [bridge, w!.version, null, randomUUID()]));
  });

  it('inbound media becomes a file entity attached to the log message (B1b-8, §2.3 step 3)', async () => {
    const { frames } = await runtimeSocket('wa-srv');
    await hello('wa-srv');
    const r = await call('/v2/bridge-runtime/inbound', runtimeToken, {
      connectionId: connection, conversationId: GROUP, externalMessageId: '3EB0MEDIA1',
      sender: { externalId: '919800000001@s.whatsapp.net', altId: null, name: 'Rahul', fromMe: false },
      body: 'the deploy log', kind: 'media', replyTo: null, mentions: [], ts: 1_790_000_300,
      media: [{ kind: 'document', mime: 'text/plain', fileName: 'deploy.log', caption: null, size: 11, handle: 'HANDLE-1' }],
    });
    expect(r.body).toMatchObject({ status: 'stored' });
    // F2 (413): the origin keeps descriptive fields only; the handle (media keys) is in bridge_media alone.
    const [origin] = await database.query<{ media: Record<string, unknown>[] }>('select media from public.message_origins where message_id = $1',
      [r.body.messageId]);
    expect(origin!.media).toEqual([{ kind: 'document', mime: 'text/plain', fileName: 'deploy.log', size: 11 }]);
    expect(JSON.stringify(origin!.media)).not.toContain('HANDLE-1');
    const fetch = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'media.fetch' }> =>
      f.type === 'media.fetch' && f.handle === 'HANDLE-1'));
    expect(fetch).toMatchObject({ connectionId: connection, conversationId: GROUP });
    const answer = await call('/v2/bridge-runtime/media', runtimeToken,
      { requestId: fetch.requestId, mime: 'text/plain', data: Buffer.from('deploy: ok\n').toString('base64') });
    expect(answer.status).toBe(204);
    let rows: { attachments: { fileEntityId: string; name: string; mime: string }[] }[] = [];
    for (let i = 0; i < 50; i++) {
      rows = await database.query('select attachments from public.messages where entity_id = $1', [r.body.messageId]);
      if (rows[0]?.attachments.length) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    expect(rows[0]!.attachments).toEqual([expect.objectContaining({ name: 'deploy.log', mime: 'text/plain' })]);
    const fileId = rows[0]!.attachments[0]!.fileEntityId;
    const [file] = await database.query<{ size_bytes: string; kind: string }>(
      `select f.size_bytes, e.kind from public.files f join public.entities e on e.id = f.entity_id where f.entity_id = $1`, [fileId]);
    expect(file).toMatchObject({ size_bytes: '11', kind: 'file' });
    const edge = await database.query(`select 1 from public.edges where src_id = $1 and dst_id = $2 and type = 'attached_to'`,
      [fileId, r.body.messageId]);
    expect(edge).toHaveLength(1);
  });

  it('a 150 MB zip from WhatsApp is streamed by the runtime, attached, and downloads intact (mediaUpload)', async () => {
    const { frames } = await runtimeSocket('wa-big');
    await call('/v2/bridge-runtime/hello', runtimeToken, { provider: 'whatsapp', version: 4, runtimeId: 'wa-big', capabilities: WHATSAPP_CAPABILITIES });
    // A real zip (one stored entry of random bytes) written in 1 MiB pieces: nothing here holds it whole.
    const zipPath = join(dataDir, 'big-upload.zip');
    const MiB = 1024 * 1024, entry = 150 * MiB, name = Buffer.from('payload.bin');
    const fh = await open(zipPath, 'w');
    const crc = { v: 0xffffffff };
    const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const header = (sig: number, extra: Buffer) => { const b = Buffer.alloc(4); b.writeUInt32LE(sig); return Buffer.concat([b, extra]); };
    const local = header(0x04034b50, Buffer.alloc(26));
    local.writeUInt16LE(10, 4); local.writeUInt32LE(entry, 18); local.writeUInt32LE(entry, 22); local.writeUInt16LE(name.length, 26);
    // The CRC is patched in after the data, so the local header is written last.
    await fh.write(Buffer.alloc(local.length + name.length));
    for (let done = 0; done < entry; done += MiB) {
      const chunk = randomBytes(MiB);
      for (const byte of chunk) crc.v = table[(crc.v ^ byte) & 0xff]! ^ (crc.v >>> 8);
      await fh.write(chunk);
    }
    const crc32 = (crc.v ^ 0xffffffff) >>> 0;
    local.writeUInt32LE(crc32, 14);
    await fh.write(Buffer.concat([local, name]), 0, local.length + name.length, 0);
    const central = header(0x02014b50, Buffer.alloc(42));
    central.writeUInt16LE(20, 4); central.writeUInt16LE(10, 6); central.writeUInt32LE(crc32, 16);
    central.writeUInt32LE(entry, 20); central.writeUInt32LE(entry, 24); central.writeUInt16LE(name.length, 28);
    const centralAt = local.length + name.length + entry;
    const end = header(0x06054b50, Buffer.alloc(18));
    end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(centralAt, 16);
    await fh.write(Buffer.concat([central, name, end]), 0, central.length + name.length + end.length, centralAt);
    await fh.close();
    const size = (await stat(zipPath)).size;
    expect(size).toBeGreaterThan(100 * 1000 * 1000);
    const sha256 = await new Promise<string>((resolve, reject) => {
      const h = createHash('sha256');
      createReadStream(zipPath).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
    });

    const r = await call('/v2/bridge-runtime/inbound', runtimeToken, {
      connectionId: connection, conversationId: GROUP, externalMessageId: '3EB0BIGZIP1',
      sender: { externalId: '919800000001@s.whatsapp.net', altId: null, name: 'Rahul', fromMe: false },
      body: 'the build artefacts', kind: 'media', replyTo: null, mentions: [], ts: 1_790_000_350,
      media: [{ kind: 'document', mime: 'application/zip', fileName: 'artefacts.zip', caption: null, size, handle: 'HANDLE-BIG' }],
    });
    expect(r.body).toMatchObject({ status: 'stored' });
    const fetchFrame = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'media.fetch' }> =>
      f.type === 'media.fetch' && f.handle === 'HANDLE-BIG'));
    // The server asks this runtime for a raw upload, with the node's file ceiling (1 GiB by default) as the limit.
    expect(fetchFrame).toMatchObject({ upload: true, maxBytes: 1024 * 1024 * 1024 });
    const link = new HttpWsLink({ serverUrl: server.url, runtimeId: 'wa-big', token: () => runtimeToken, log: () => {},
      onOpen: async () => {}, onFrame: async () => {} });
    const startedAt = Date.now();
    await link.uploadMedia({ requestId: fetchFrame.requestId, mime: 'application/zip', size, sha256, file: zipPath });
    const uploadMs = Date.now() - startedAt;

    let rows: { attachments: { fileEntityId: string; name: string; mime: string }[] }[] = [];
    for (let i = 0; i < 100; i++) {
      rows = await database.query('select attachments from public.messages where entity_id = $1', [r.body.messageId]);
      if (rows[0]?.attachments.length) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    expect(rows[0]!.attachments).toEqual([expect.objectContaining({ name: 'artefacts.zip', mime: 'application/zip' })]);
    const fileId = rows[0]!.attachments[0]!.fileEntityId;
    const [file] = await database.query<{ size_bytes: string; checksum_sha256: string }>(
      'select size_bytes, checksum_sha256 from public.files where entity_id = $1', [fileId]);
    expect(file).toMatchObject({ size_bytes: String(size), checksum_sha256: sha256 });

    // A reader gets the same bytes back through files.download (what `tm8 file download` calls).
    const res = await fetch(new URL(`/v2/files/${fileId}/download`, server.url), {
      headers: { [TM8_CLIENT_HEADER]: TM8_CLIENT_HEADER_VALUE, authorization: `Bearer ${browserToken}` } });
    expect(res.status).toBe(200);
    const back = createHash('sha256');
    let backSize = 0;
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { back.update(c); backSize += c.length; }
    expect({ size: backSize, sha256: back.digest('hex') }).toEqual({ size, sha256 });
    console.log(`[e2e] ${size} byte zip: upload ${uploadMs} ms, file ${fileId}, sha256 ${sha256}`);
    await rm(zipPath, { force: true });
  });

  it('a multi-megabyte image leaves intact with its caption; a second file is named (431)', async () => {
    const { frames } = await runtimeSocket('wa-srv');
    await hello('wa-srv');
    // A real PNG header is enough: the hub sends bytes, it never decodes them.
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2 * 1024 * 1024, 0x61)]);
    const blobs = createW2BlobStore({ dataDir });
    // messages.attachments orders by file id, so the image gets the lower one.
    const [imageId, docId] = [randomUUID(), randomUUID()].sort();
    for (const [id, name, mime, bytes] of [[imageId!, 'screen.png', 'image/png', png], [docId!, 'notes.txt', 'text/plain', Buffer.from('notes')]] as const) {
      const storagePath = blobs.storagePath(spaceId, randomUUID());
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      await blobs.writeUpload({ stream: (async function* () { yield bytes; })(), storagePath, expectedSpaceId: spaceId,
        expectedSizeBytes: bytes.length, expectedChecksumSha256: sha256 });
      await database.transaction(async (c) => {
        await c.query('set local role tm8_graph_owner');
        await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'file',$3)`, [id, spaceId, ownerMember]);
        await c.query(`insert into public.files(entity_id, name, mime_type, size_bytes, storage_path, checksum_sha256) values ($1,$2,$3,$4,$5,$6)`,
          [id, name, mime, bytes.length, storagePath, sha256]);
      });
    }
    const r = await call('/v2/messages', browserToken, { anchorIds: [bridge], body: 'the error screen', attachmentIds: [imageId, docId],
      clientMutationId: randomUUID() });
    expect(r.status).toBe(200);
    const data = r.body.data ?? r.body;
    expect(data.bridgeDelivery).toEqual([expect.objectContaining({ bridgeId: bridge, status: 'pending' })]);
    const send = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'send' }> =>
      f.type === 'send' && f.media?.fileName === 'screen.png'));
    expect(send.media).toMatchObject({ kind: 'image', mime: 'image/png', fileName: 'screen.png' });
    expect(send.media).not.toHaveProperty('data');
    expect(Buffer.from(await (await download(send)).arrayBuffer()).equals(png)).toBe(true);
    expect(send.media!.caption).toContain('the error screen');
    expect(send.media!.caption).toContain('[notes.txt: in sadhan]');
    // The caption carries the text; storage paths never reach the runtime.
    expect(send).not.toHaveProperty('text');
    expect(send).not.toHaveProperty('files');
    const sent = await call('/v2/bridge-runtime/sent', runtimeToken,
      { outboxId: send.outboxId, connectionId: connection, externalMessageId: 'BAE5IMG1', message: { imageMessage: {} } });
    expect(sent.body).toMatchObject({ status: 'sent' });
  });

  it('retries a report-sized PDF on the same outbox row and keeps text flowing', async () => {
    const { frames, ws } = await runtimeSocket('wa-srv');
    await hello('wa-srv');
    const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4_455_364, 0x61)]);
    const blobs = createW2BlobStore({ dataDir });
    const fileId = randomUUID();
    const storagePath = blobs.storagePath(spaceId, randomUUID());
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await blobs.writeUpload({ stream: (async function* () { yield bytes; })(), storagePath, expectedSpaceId: spaceId,
      expectedSizeBytes: bytes.length, expectedChecksumSha256: sha256 });
    await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'file',$3)`, [fileId, spaceId, ownerMember]);
      await c.query(`insert into public.files(entity_id, name, mime_type, size_bytes, storage_path, checksum_sha256)
        values ($1,'report.pdf','application/pdf',$2,$3,$4)`, [fileId, bytes.length, storagePath, sha256]);
    });
    const post = { anchorIds: [bridge], body: 'the report', attachmentIds: [fileId], clientMutationId: randomUUID() };
    expect((await call('/v2/messages', browserToken, post)).status).toBe(200);
    const isReport = (f: ServerFrame): f is Extract<ServerFrame, { type: 'send' }> =>
      f.type === 'send' && f.media?.fileName === 'report.pdf';
    const first = await until(() => frames.find(isReport));
    expect(first.media).toMatchObject({ kind: 'document', mime: 'application/pdf' });
    expect(Buffer.from(await (await download(first)).arrayBuffer()).equals(bytes)).toBe(true);
    expect((await download(first, browserToken)).status).toBe(403);
    expect((await download(first, runtimeToken, randomUUID())).status).toBe(403);
    await database.query(`update public.bridge_outbox set dispatched_at = now() - interval '3 minutes' where id = $1`, [first.outboxId]);
    expect((await call('/v2/bridge-runtime/outbound-progress', runtimeToken,
      { outboxId: first.outboxId, connectionId: connection })).body).toEqual({ renewed: true });
    await bridgeWatchdogJob({ db }).run({ name: 'bridges.watchdog', firedAt: new Date(), logger: console as never, signal: new AbortController().signal });
    expect((await database.query<{ status: string }>('select status from public.bridge_outbox where id = $1', [first.outboxId]))[0]!.status).toBe('dispatching');
    // A definite provider failure is safe to retry. Advance its backoff only
    // in this scratch database so the test does not wait for the retry timer.
    expect((await call('/v2/bridge-runtime/sent', runtimeToken, { outboxId: first.outboxId, connectionId: connection,
      failed: { reason: 'whatsapp_unavailable', retryable: true } })).status).toBe(200);
    await database.query(`update public.bridge_outbox set next_attempt_at = now() where id = $1`, [first.outboxId]);
    const retry = await until(() => frames.filter(isReport)[1]);
    expect(retry).toEqual(first);
    expect(Buffer.from(await (await download(retry)).arrayBuffer()).equals(bytes)).toBe(true);
    expect((await call('/v2/bridge-runtime/sent', runtimeToken, { outboxId: retry.outboxId, connectionId: connection,
      externalMessageId: 'BAE5PDF1', message: { documentMessage: {} } })).body).toMatchObject({ status: 'sent' });
    expect((await call('/v2/messages', browserToken, post)).status).toBe(200);
    const rows = await database.query<{ status: string; attempts: number }>(
      `select status, attempts from public.bridge_outbox where id = $1`, [first.outboxId]);
    expect(rows).toEqual([{ status: 'sent', attempts: 2 }]);
    expect((await download(retry)).status).toBe(403);
    await call('/v2/messages', browserToken, { anchorIds: [bridge], body: 'after the report', clientMutationId: randomUUID() });
    const text = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'send' }> => f.type === 'send' && !!f.text?.includes('after the report')));
    await call('/v2/bridge-runtime/sent', runtimeToken, { outboxId: text.outboxId, connectionId: connection, externalMessageId: 'BAE5AFTER' });
    expect(frames.filter(isReport)).toHaveLength(2);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });

  it('streams a provider-sized 2 GB document with bounded chunks and a small control frame', async () => {
    const { frames } = await runtimeSocket('wa-srv');
    await hello('wa-srv');
    const size = 2_000_000_000;
    const fileId = randomUUID();
    const blobs = createW2BlobStore({ dataDir });
    const storagePath = blobs.storagePath(spaceId, randomUUID());
    const diskPath = join(blobs.blobRoot, storagePath);
    await mkdir(dirname(diskPath), { recursive: true });
    // A sparse fixture avoids allocating 2 GB in JS or on disk. tm8 upload
    // policy is separately configurable; this tests transport of stored bytes.
    const handle = await open(diskPath, 'wx');
    await handle.truncate(size);
    await handle.close();
    await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'file',$3)`, [fileId, spaceId, ownerMember]);
      await c.query(`insert into public.files(entity_id, name, mime_type, size_bytes, storage_path, checksum_sha256)
        values ($1,'provider-sized.pdf','application/pdf',$2,$3,repeat('0',64))`, [fileId, size, storagePath]);
    });
    expect((await call('/v2/messages', browserToken, { anchorIds: [bridge], body: 'large document', attachmentIds: [fileId], clientMutationId: randomUUID() })).status).toBe(200);
    const frame = await until(() => frames.find((f): f is Extract<ServerFrame, { type: 'send' }> =>
      f.type === 'send' && f.media?.fileName === 'provider-sized.pdf'));
    expect(JSON.stringify(frame).length).toBeLessThan(1024);
    const response = await download(frame);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe(String(size));
    let total = 0, maxChunk = 0;
    for await (const chunk of response.body!) { total += chunk.length; maxChunk = Math.max(maxChunk, chunk.length); }
    expect(total).toBe(size);
    expect(maxChunk).toBeLessThan(1024 * 1024);
    await call('/v2/bridge-runtime/sent', runtimeToken, { outboxId: frame.outboxId, connectionId: connection,
      externalMessageId: 'BAE5LARGE', message: { documentMessage: {} } });
  });

  it('the watchdog job marks a silent runtime degraded with one fyi, and reacts ⚠️ on a failed turn (ac6)', async () => {
    const r = await call('/v2/bridge-runtime/inbound', runtimeToken, {
      connectionId: connection, conversationId: GROUP, externalMessageId: '3EB0SRV2',
      sender: { externalId: '919800000001@s.whatsapp.net', altId: null, name: 'Rahul', fromMe: false },
      body: '@tm8 this one fails', kind: 'text', media: [], replyTo: null, mentions: [], ts: 1_790_000_200,
    });
    await database.query(`update public.chat_turns set state = 'error' where user_message_id = $1`, [r.body.copyId]);
    await database.query(`update public.bridge_connections set heartbeat_at = now() - interval '5 minutes' where id = $1`, [connection]);
    const job = bridgeWatchdogJob({ db });
    const ctx = { name: 'bridges.watchdog', firedAt: new Date(), logger: console as never, signal: new AbortController().signal };
    const outcome = await job.run(ctx);
    expect(outcome).toMatchObject({ detail: { runtimeDown: 1, warned: 1 } });
    await job.run(ctx);
    const fyi = await database.query<{ n: number }>(`select count(*)::int as n from public.attention_requests
      where status = 'open' and level = 'fyi' and signal_key in ($1, $2)`, [`bridge.runtime_down:${connection}`, `bridge.turn_failed:${bridge}`]);
    expect(fyi[0]!.n).toBe(2);
    const reacts = await database.query<{ n: number }>(`select count(*)::int as n from public.bridge_outbox
      where message_id = $1 and kind = 'react' and payload ->> 'emoji' = '⚠️'`, [r.body.messageId]);
    expect(reacts[0]!.n).toBe(1);
  });
});
