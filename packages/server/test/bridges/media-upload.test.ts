/**
 * Inbound media of any type and size up to the node's file ceiling (a zip from
 * WhatsApp, say): a runtime whose sheet says `mediaUpload` is sent
 * `media.fetch` with `upload: true` and answers with the raw bytes on
 * POST /v2/bridge-runtime/media-upload, which are streamed into the blob store
 * and attached. Before this, the bytes came back as one base64 JSON body that
 * the route capped at 32 MB, so a larger document arrived as its placeholder
 * text alone. The real hub, route and blob store; the database is a fake.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { SLACK_CAPABILITIES, WHATSAPP_CAPABILITIES, type ServerFrame } from '@tm8/contract';

import { BridgeRuntimeHub } from '../../src/bridges/runtime/hub.js';
import { BridgeMediaFetcher } from '../../src/bridges/runtime/media.js';
import { createBridgeRuntimeRoute } from '../../src/bridges/runtime/routes.js';
import type { Db } from '../../src/db/types.js';
import type { EventSink } from '../../src/events/ws-connection.js';
import { createW2BlobStore } from '../../src/files/w2-blob-store.js';

const SPACE = randomUUID();
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

type Post = { status: number; body: string };

function post(port: number, path: string, body: Buffer, headers: Record<string, string>): Promise<Post> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(body.length), authorization: 'Bearer rt', ...headers } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * The hub with one runtime of the given sheet, the route on a loopback port,
 * a real blob store under a temp dir, and the fetcher between them. The fake
 * runtime answers each `media.fetch` with `answer`.
 */
async function harness(opts: {
  capabilities: unknown;
  maxBytes?: number;
  answer: (frame: Extract<ServerFrame, { type: 'media.fetch' }>, port: number) => Promise<unknown>;
}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'tm8-media-upload-'));
  cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
  const maxBytes = opts.maxBytes ?? 1024 * 1024 * 1024;
  const calls: { fn: string; args: unknown[] }[] = [];
  let due = [{ messageId: 'm1', idx: 0, handle: 'H', kind: 'document', mime: 'application/zip',
    spaceId: SPACE, connectionId: 'c1', conversationId: 'g@g.us', runtimeId: 'wa' }];
  const db = {
    rpc: async (_claims: unknown, fn: string, args: unknown[] = []) => {
      calls.push({ fn, args });
      if (fn === 'internal.bridge_media_take') { const d = due; due = []; return d; }
      if (fn === 'internal.bridge_media_attach') return 'file-id';
      return [];
    },
  } as unknown as Db;
  const hub = new BridgeRuntimeHub({ db, nodeKey: async () => Buffer.alloc(32), authorize: async () => ({ kind: 'anonymous' }) });
  const frames: ServerFrame[] = [];
  const answers: Promise<unknown>[] = [];
  let port = 0;
  const sink = {
    id: 'wa', identity: { kind: 'bearer' }, isOpen: true,
    send: (t: string) => {
      const f = JSON.parse(t) as ServerFrame;
      frames.push(f);
      if (f.type === 'media.fetch') answers.push(opts.answer(f, port));
    },
    close: () => undefined, onMessage: () => undefined, onClose: () => undefined,
  } as unknown as EventSink;
  (hub as unknown as { runtimes: Map<string, unknown> }).runtimes.set('wa', { runtimeId: 'wa', sink, provider: null, capabilities: null });
  hub.noteHello('wa', 'whatsapp', 4, opts.capabilities);

  const blobStore = createW2BlobStore({ dataDir, maxSizeBytes: maxBytes });
  const fetcher = new BridgeMediaFetcher({ db, hub, blobStore, maxBytes });
  const route = createBridgeRuntimeRoute({
    db, hub, disableAutoOwner: true,
    resolveIdentity: (async () => ({ kind: 'bearer', authKind: 'bridge_runtime', sessionId: 'rt-session', identityId: 'rt-identity' })) as never,
  });
  const server: Server = createServer((req, res) => {
    void route(req, res, { requestId: 'req' }).then((handled) => { if (!handled) { res.writeHead(404); res.end(); } });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  cleanup.push(() => server.close());
  const stored = () => {
    const dir = join(dataDir, 'blobs', 'spaces', SPACE);
    try { return readdirSync(dir).filter((n) => !n.startsWith('.')).map((n) => readFileSync(join(dir, n))); } catch { return []; }
  };
  return { fetcher, frames, calls, answers, stored, hub, port: () => port };
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('inbound media upload (any type, up to the file ceiling)', () => {
  it('stores a 40 MB zip, over the old 32 MB JSON cap, byte for byte, and attaches it', async () => {
    const zip = randomBytes(40 * 1024 * 1024);
    let upload: Post | undefined;
    const h = await harness({
      capabilities: WHATSAPP_CAPABILITIES,
      answer: async (f, port) => {
        upload = await post(port, `/v2/bridge-runtime/media-upload?requestId=${f.requestId}`, zip,
          { 'x-tm8-media-sha256': sha(zip), 'x-tm8-media-mime': 'application/zip' });
      },
    });
    expect(await h.fetcher.kick()).toBe(1);
    await Promise.all(h.answers);
    expect(h.frames.find((f) => f.type === 'media.fetch')).toMatchObject({ upload: true, maxBytes: 1024 * 1024 * 1024 });
    expect(upload?.status).toBe(204);
    const files = h.stored();
    expect(files).toHaveLength(1);
    expect(files[0]!.equals(zip)).toBe(true);
    const attach = h.calls.find((c) => c.fn === 'internal.bridge_media_attach')!;
    expect(attach.args.slice(0, 2)).toEqual(['m1', 0]);
    expect(attach.args.slice(3)).toEqual([zip.length, sha(zip), 'application/zip']);
    expect(h.calls.some((c) => c.fn === 'internal.bridge_media_fail')).toBe(false);
  });

  it('refuses a file over the ceiling with 413 and records it as too large, not to be retried', async () => {
    const big = randomBytes(2048);
    let upload: Post | undefined;
    const h = await harness({
      capabilities: WHATSAPP_CAPABILITIES, maxBytes: 1024,
      answer: async (f, port) => {
        upload = await post(port, `/v2/bridge-runtime/media-upload?requestId=${f.requestId}`, big, { 'x-tm8-media-sha256': sha(big) });
      },
    });
    expect(await h.fetcher.kick()).toBe(0);
    await Promise.all(h.answers);
    expect(upload?.status).toBe(413);
    expect(h.calls.find((c) => c.fn === 'internal.bridge_media_fail')?.args).toEqual(['m1', 0, 'too_large', false]);
    expect(h.stored()).toHaveLength(0);
  });

  it('refuses bytes that do not match the declared sha256 and leaves the fetch to be retried', async () => {
    const bytes = randomBytes(4096);
    let upload: Post | undefined;
    const h = await harness({
      capabilities: WHATSAPP_CAPABILITIES,
      answer: async (f, port) => {
        upload = await post(port, `/v2/bridge-runtime/media-upload?requestId=${f.requestId}`, bytes, { 'x-tm8-media-sha256': 'a'.repeat(64) });
      },
    });
    expect(await h.fetcher.kick()).toBe(0);
    await Promise.all(h.answers);
    expect(upload?.status).toBe(400);
    const fail = h.calls.find((c) => c.fn === 'internal.bridge_media_fail')!;
    expect(fail.args[3]).toBe(true);
    expect(h.calls.some((c) => c.fn === 'internal.bridge_media_attach')).toBe(false);
  });

  it('answers 409 to an upload nobody is waiting for', async () => {
    const h = await harness({ capabilities: WHATSAPP_CAPABILITIES, answer: async () => undefined });
    const bytes = randomBytes(16);
    const res = await post(h.port(), `/v2/bridge-runtime/media-upload?requestId=${randomUUID()}`, bytes, { 'x-tm8-media-sha256': sha(bytes) });
    expect(res.status).toBe(409);
  });

  it('still asks a runtime without mediaUpload for the base64 frame', async () => {
    const h = await harness({
      capabilities: SLACK_CAPABILITIES,
      answer: async (f) => { h.hub.settleRequest(f.requestId, { requestId: f.requestId, mime: 'text/plain', data: Buffer.from('hi').toString('base64') }); },
    });
    expect(await h.fetcher.kick()).toBe(1);
    expect(h.frames.find((f) => f.type === 'media.fetch')).not.toHaveProperty('upload');
    expect(h.stored().map((b) => b.toString())).toEqual(['hi']);
  });
});
