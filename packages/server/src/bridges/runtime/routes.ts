/**
 * The bridgeRuntime doors (BRIDGE-ENTITY-DESIGN §2.5, §3.4, D35): the frames
 * the connector runtime POSTs to `/v2/bridge-runtime/<route>`.
 *
 * WHY THESE ARE NOT CATALOG OPERATIONS. The catalog describes what a tm8
 * client may ask this node to do. These are a sidecar's frames on loopback,
 * the `/v2/voice/webhook` shape, and their set is the runtime's protocol
 * (`@tm8/contract`'s RuntimeRoute), not §3.4's six names: `link-claim` is gone
 * (D37) and `auth`, `conversations`, `conversation-state` and `media` exist.
 *
 * WHO MAY CALL. A `bridge_runtime` session only, and that session nothing
 * else: the identity resolver admits the kind only when this route asks it to
 * (`context.bridgeRuntime`), and refuses it on every other route; this file
 * refuses every other kind; every SQL door re-checks the live session row.
 *
 * STATUS CODES. The runtime retries a 5xx (and no answer) and never a 4xx
 * (D35). A frame refused for its content (off the allowlist, an unknown
 * connection) answers 409, so it is not retried; the refusal is counted.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { W2BlobStore } from '../../files/w2-blob-store.js';

import { CollabError } from '@tm8/contract';
import type { AuthFrame, HeartbeatFrame, HelloFrame, HelloReply, InboundFrame, RuntimeRoute, SentFrame, StateFrame } from '@tm8/contract';

import type { Db, DbClaims } from '../../db/types.js';
import { readJsonBody } from '../../http/body.js';
import { sendWireError } from '../../http/errors.js';
import type { IdentityResolver, RequestIdentity } from '../../http/types.js';
import type { BridgeInboundInterceptor, BridgeInterception } from '../asks/service.js';
import type { BridgePostApprovals } from '../post-approvals/service.js';
import type { BridgeBrowserConversations } from '../browser-conversations.js';
import { guardInboundFrame, type PasteGuard, type PasteKind } from '../../vault/paste-guard.js';
import { postBridgeNotice } from '../outbox.js';
import { guardPrivateInbound, PRIVATE_INPUT_NOTICE } from '../private-input.js';
import type { BridgeCommandHook } from './command-hook.js';
import type { BridgeRuntimeHub, MediaUpload } from './hub.js';

export const BRIDGE_RUNTIME_PATH_PREFIX = '/v2/bridge-runtime/';
/**
 * The longest a message with media waits for its files and voice-note
 * transcripts before it is delivered without them (442 §3). A late file is
 * still attached to the message and its copies when it arrives.
 */
const MEDIA_SETTLE_MS = 600_000;

const ROUTES: readonly RuntimeRoute[] = [
  'hello', 'state', 'auth', 'conversations', 'conversation-state', 'inbound', 'sent', 'heartbeat', 'media', 'group', 'outbound-progress',
];

/** B1b-5's relay (packages/server/src/bridges/connection-auth.ts), kept structural here. */
export interface BridgeConnectionAuthPort {
  relay(frame: AuthFrame): boolean;
  settle(connectionId: string): void;
}

export interface BridgeRuntimeRouteOptions {
  readonly db: Db;
  readonly resolveIdentity: IdentityResolver;
  readonly disableAutoOwner: boolean;
  readonly hub: BridgeRuntimeHub;
  readonly blobStore?: Pick<W2BlobStore, 'openRead'>;
  /** B1b-4's executor. Absent: nothing is a command. */
  readonly commands?: () => BridgeCommandHook | undefined;
  /**
   * L4 bridge asks (448), on only with TM8_BRIDGE_ASKS. A reply that answers
   * an ask is stored with the interceptor's body (a one-time value: a hidden
   * placeholder, its media dropped and never fetched) and is never routed.
   */
  readonly asks?: () => BridgeInboundInterceptor | undefined;
  /**
   * 494 post approvals, on only with TM8_BRIDGE_POST_APPROVALS. A reply quoting a
   * campaign post card of this chat is answered before asks and commands; an edit
   * voids an approval the edited message gave.
   */
  readonly postApprovals?: () => Pick<BridgePostApprovals, 'intercept' | 'edited'> | undefined;
  /** Optional default-off browser routing, admitted only from a committed inbound message. */
  readonly browserConversations?: () => BridgeBrowserConversations | undefined;
  readonly connectionAuth?: BridgeConnectionAuthPort;
  /** Verified process nonce distinguishes a reconnect from a connector restart. */
  readonly browserRuntimeHello?: (runtimeId:string,bootId:string,connectionIds:string[])=>Promise<void>;
  /** Delivers a stored inbound message to its session target and its directed workers (413 §5). */
  readonly deliver?: (messageId: string) => Promise<unknown>;
  /**
   * R11 (425): resumes, else replaces, a bridge's session target that is not
   * running, before the message is delivered to it. Absent: delivered as is.
   */
  readonly keepSession?: (bridgeId: string, messageId: string) => Promise<unknown>;
  /**
   * Fetches inbound media into file entities after commit (413 §4). With
   * `settle` (442 §3) a message with media is delivered, and its chat woken,
   * once its files are attached and its voice notes transcribed (bounded).
   */
  readonly media?: { kick(): Promise<number>; settle?(messageId: string, timeoutMs: number): Promise<void> };
  /** Starts a queued chat turn (the orchestrator's wake). */
  readonly wakeChat?: (chatId: string, requesterIdentityId: string) => void;
  /** A media frame carries base64 bytes; everything else is small. */
  readonly maxBodyBytes?: number;
  readonly log?: (line: string) => void;
  /**
   * Secure Vault's chat paste guard, present only with TM8_VAULT_PASTE_GUARD=on (vault/paste-guard.ts).
   * A person's message (not a bot's) is stored with its secret-shaped text redacted, and tm8 answers
   * it in the chat with a notice to rotate. Absent changes nothing.
   */
  readonly pasteGuard?: PasteGuard;
}

export type BridgeRuntimeRoute = (
  req: IncomingMessage,
  res: ServerResponse,
  context: { requestId: string },
) => Promise<boolean>;

interface InboundResult {
  /** `edited` and `deleted` answer an edit or a delete (bridge_runtime_inbound_change). */
  status: 'stored' | 'duplicate' | 'refused' | 'ignored' | 'edited' | 'deleted';
  messageId?: string;
  command?: boolean;
  reason?: string;
  wakeChat?: { chatId: string; identityId: string } | null;
  bridgeId?: string;
  /** 425: a routed copy for a session target, and whether that session is running. */
  targetSession?: { sessionId: string; live: boolean } | null;
}

/**
 * The paste guard's answer in the chat: a bridge notice, threaded on the stored copy, that names the kinds
 * removed and says the message is still with the provider. Once per message, and once per edit. It never
 * holds up or fails the frame, which is already stored.
 */
function pasteNotice(o: BridgeRuntimeRouteOptions, result: InboundResult, kinds: readonly PasteKind[], key: string): void {
  const guard = o.pasteGuard;
  const bridgeId = result.bridgeId;
  if (!guard || !bridgeId || !result.messageId) return;
  void postBridgeNotice(o.db, {
    bridgeId,
    text: guard.bridgeNotice(kinds),
    replyToMessageId: result.messageId,
    idempotencyKey: `vault-paste:${bridgeId}:${key}`,
  }).catch((err) => o.log?.(`[bridges] the paste notice on ${bridgeId} failed: ${(err as Error).message}`));
}

function claimsOf(identity: RequestIdentity, requestId: string): DbClaims {
  return {
    identityId: identity.identityId,
    authKind: 'bridge_runtime',
    authSessionId: identity.sessionId,
    nodeAdmin: false,
    requestId,
  };
}

function reply(res: ServerResponse, status: number, body: unknown, requestId: string): void {
  if (body === undefined) {
    res.writeHead(status, { 'x-tm8-request-id': requestId });
    res.end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-tm8-request-id': requestId });
  res.end(JSON.stringify(body));
}

function object(value: unknown, route: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CollabError('invalid_input', `the ${route} frame must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

export function createBridgeRuntimeRoute(o: BridgeRuntimeRouteOptions): BridgeRuntimeRoute {
  return async (req, res, { requestId }) => {
    const pathname = new URL(req.url ?? '/', 'http://tm8.invalid').pathname;
    if (req.method !== 'POST' || !pathname.startsWith(BRIDGE_RUNTIME_PATH_PREFIX)) return false;
    const route = pathname.slice(BRIDGE_RUNTIME_PATH_PREFIX.length) as RuntimeRoute | 'outbound-media' | 'media-upload';
    try {
      if (route !== 'outbound-media' && route !== 'media-upload' && !ROUTES.includes(route)) throw new CollabError('not_found', `no bridge runtime route ${route}`);
      const identity = await o.resolveIdentity(req.headers, {
        remoteAddress: req.socket.remoteAddress,
        disableAutoOwner: o.disableAutoOwner,
        bridgeRuntime: true,
      });
      // Every other auth kind is refused here, the auto-owner included.
      if (identity.kind !== 'bearer' || identity.authKind !== 'bridge_runtime' || !identity.sessionId) {
        throw new CollabError('forbidden', 'only the bridge runtime may call the bridgeRuntime doors');
      }
      if (route === 'media-upload') {
        await mediaUpload(o, req);
        reply(res, 204, undefined, requestId);
        return true;
      }
      const { value } = await readJsonBody(req, o.maxBodyBytes ?? 32 * 1024 * 1024);
      const frame = object(value, route);
      const claims = claimsOf(identity, requestId);
      if (route === 'outbound-media') {
        const file = await o.db.rpc<{ storagePath: string; spaceId: string }>(claims,
          'bridge_runtime_outbound_media', [frame['outboxId'], frame['connectionId'], frame['fileEntityId']]);
        if (!o.blobStore) throw new CollabError('upstream_unavailable', 'attachment storage is unavailable');
        const blob = await o.blobStore.openRead(file.storagePath, file.spaceId);
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': blob.sizeBytes,
          'cache-control': 'no-store', 'x-tm8-request-id': requestId });
        await pipeline(blob.stream, res);
        return true;
      }
      const answer = await handle(o, route, frame, claims);
      reply(res, answer.status, answer.body, requestId);
    } catch (err) {
      if (res.headersSent) res.destroy(err as Error);
      else sendWireError(res, err, requestId);
    }
    return true;
  };
}

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Two replies to the same card at once can deadlock (40P01) across the bridge and card rows; Postgres rolls one
 * back. The transaction body starts from the frame each time, so it is run again, a few times, before the 503
 * the runtime would retry anyway.
 */
async function retryDeadlock<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (error) {
      const state = (error as { details?: { sqlstate?: string } })?.details?.sqlstate ?? (error as { code?: string })?.code;
      if (state !== '40P01' || i >= attempts) throw error;
      await new Promise((r) => setTimeout(r, 20 * i + Math.floor(Math.random() * 30)));
    }
  }
}

/**
 * The raw bytes a `mediaUpload` runtime sends for a `media.fetch` with
 * `upload: true`: handed to the fetch waiting on `?requestId`, answered once
 * it has stored them (or refused them). Nobody waiting (the fetch timed out,
 * or a forged id) is a 409, which the runtime does not retry.
 */
async function mediaUpload(o: BridgeRuntimeRouteOptions, req: IncomingMessage): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://tm8.invalid');
  const id = url.searchParams.get('requestId') ?? '';
  const size = Number(req.headers['content-length']);
  const sha256 = String(req.headers['x-tm8-media-sha256'] ?? '').toLowerCase();
  const mimeHeader = req.headers['x-tm8-media-mime'];
  const mime = typeof mimeHeader === 'string' && mimeHeader.trim() ? mimeHeader.trim().slice(0, 200) : null;
  if (!id) throw new CollabError('invalid_input', 'media-upload needs ?requestId');
  if (!Number.isSafeInteger(size) || size <= 0) throw new CollabError('invalid_input', 'media-upload needs a positive content-length');
  if (!SHA256.test(sha256)) throw new CollabError('invalid_input', 'media-upload needs x-tm8-media-sha256');
  let done!: (error?: unknown) => void;
  const stored = new Promise<void>((resolve, reject) => { done = (error) => (error ? reject(error) : resolve()); });
  const upload: MediaUpload = { requestId: id, mime, size, sha256, stream: req, done };
  if (!o.hub.settleRequest(id, upload)) throw new CollabError('conflict', 'no media fetch is waiting for this upload');
  await stored;
}

async function handle(
  o: BridgeRuntimeRouteOptions,
  route: RuntimeRoute,
  frame: Record<string, unknown>,
  claims: DbClaims,
): Promise<{ status: number; body?: unknown }> {
  switch (route) {
    case 'hello': {
      const hello = frame as unknown as HelloFrame;
      const raw = await o.db.rpc<{ connections: { connectionId: string; allowlist: HelloReply['connections'][number]['allowlist'] }[] }>(
        claims, 'bridge_runtime_hello', [JSON.stringify(hello)]);
      if(hello.provider==='whatsapp'&&typeof hello.bootId==='string'&&/^[a-f0-9-]{36}$/i.test(hello.bootId))await o.browserRuntimeHello?.(hello.runtimeId,hello.bootId,raw.connections.map(c=>c.connectionId));
      o.hub.noteHello(hello.runtimeId, hello.provider, hello.version, hello.capabilities);
      const connections = await Promise.all(raw.connections.map(async (c) => ({
        connectionId: c.connectionId, stateKey: await o.hub.stateKey(c.connectionId), allowlist: c.allowlist,
      })));
      const body: HelloReply = { connections };
      return { status: 200, body };
    }
    case 'state': {
      const state = frame as unknown as StateFrame;
      const body = await o.db.rpc(claims, 'bridge_runtime_state', [JSON.stringify(state)]);
      if (state.status === 'linked' || state.status === 'logged_out') o.connectionAuth?.settle(state.connectionId);
      return { status: 200, body };
    }
    case 'auth': {
      // A QR or pairing code: relayed to the requesting member's stream only, and
      // never stored or logged here (§2.5, §7.3 item 8). The frame is not echoed.
      o.connectionAuth?.relay(frame as unknown as AuthFrame);
      return { status: 204 };
    }
    case 'conversations':
    case 'media':
    case 'group': {
      o.hub.settleRequest(String(frame['requestId'] ?? ''), frame);
      return { status: 204 };
    }
    case 'conversation-state':
      return { status: 200, body: await o.db.rpc(claims, 'bridge_runtime_conversation_state', [JSON.stringify(frame)]) };
    case 'heartbeat': {
      const beat = frame as unknown as HeartbeatFrame;
      const body = await o.db.rpc(claims, 'bridge_runtime_heartbeat', [JSON.stringify(beat)]);
      o.hub.kick();
      return { status: 200, body };
    }
    case 'outbound-progress':
      return { status: 200, body: await o.db.rpc(claims, 'bridge_runtime_outbound_progress', [JSON.stringify(frame)]) };
    case 'sent': {
      const body = await o.db.rpc(claims, 'bridge_runtime_sent', [JSON.stringify(frame as unknown as SentFrame)]);
      o.hub.kick();
      return { status: 200, body };
    }
    case 'inbound':
      return inbound(o, frame as unknown as InboundFrame, claims);
  }
}

/**
 * §2.3: detect a command inside the transaction (B1b-4's `detect` may read its
 * confirm table there), store, and after commit hand a command to the executor
 * or wake the chat a routed copy queued a turn on.
 */
async function inbound(
  o: BridgeRuntimeRouteOptions,
  received: InboundFrame,
  claims: DbClaims,
): Promise<{ status: number; body: unknown }> {
  // Secure Vault's paste guard (MSG 6 Journey A step 3): a person's secret-shaped text is redacted
  // before anything below stores, matches or routes the frame. The message itself stays in the chat
  // and with the provider, so tm8 says so there once its copy is stored.
  const privateInput = guardPrivateInbound(received);
  const guarded = o.pasteGuard ? guardInboundFrame(o.pasteGuard, privateInput.frame) : null;
  const frame = guarded?.frame ?? privateInput.frame;
  // v4: an edit or a delete at the provider changes the stored copies (443 §5)
  // and is never a new turn: no command, no routing, no wake, no delivery.
  if ((frame.edit !== undefined && frame.edit !== null) || frame.deleted === true) {
    const changed = await o.db.rpc<InboundResult>(claims, 'bridge_runtime_inbound_change', [JSON.stringify(frame)]);
    if (privateInput.hidden && changed.status === 'edited' && changed.bridgeId && changed.messageId) {
      void postBridgeNotice(o.db, { bridgeId: changed.bridgeId,
        text: PRIVATE_INPUT_NOTICE + ' Your original message may still exist with your chat provider.',
        replyToMessageId: changed.messageId,
        idempotencyKey: `private-input:${changed.messageId}:edit:${frame.edit?.editedAt ?? 0}`,
      }).catch(() => o.log?.('[bridges] private-input notice failed'));
    }
    if (guarded && guarded.kinds.length > 0 && changed.status === 'edited') {
      pasteNotice(o, changed, guarded.kinds, `${frame.externalMessageId}:edit:${frame.edit?.editedAt ?? 0}`);
    }
    const posts = o.postApprovals?.();
    if (posts && (changed.status === 'edited' || changed.status === 'deleted') && changed.bridgeId) {
      void posts.edited(frame, changed.bridgeId, changed.messageId ?? null);
    }
    return { status: changed.status === 'refused' ? 409 : 200, body: changed };
  }
  // v4: the sender's provider email links them to a member (443 §4) in this
  // transaction, before the message is stored and its author resolved. The
  // email goes to that check only: it is not in the frame the message is
  // stored from.
  // Called for every person (not only when an email came), so a link Slack
  // definitively no longer backs (a guest, external, another workspace, another
  // email) is revoked; unknown (no team info, no email) leaves it as it is.
  const person = typeof frame.sender?.externalId === 'string' && frame.sender.bot !== true;
  const withoutEmail: InboundFrame = frame.sender && 'email' in frame.sender
    ? { ...frame, sender: { ...frame.sender, email: null } } : frame;
  let stored = withoutEmail;
  const hook = o.commands?.();
  const asks = o.asks?.();
  const posts = o.postApprovals?.();
  let interception: BridgeInterception | null = null;
  const result = await retryDeadlock(() => o.db.tx(claims, async (q) => {
    if (person) await q.rpc('bridge_runtime_sender_email', [JSON.stringify(frame)]);
    stored = withoutEmail;
    interception = null;
    let command = false;
    const text = typeof frame.body === 'string' ? frame.body : '';
    const hasMedia = Array.isArray(frame.media) && frame.media.length > 0;
    // A bot or app (Slack `bot: true`) never runs a command (review #1505, finding 1) nor answers an ask.
    const senderId = typeof frame.sender?.externalId === 'string' && frame.sender.externalId !== '' && frame.sender.bot !== true
      ? frame.sender.externalId : null;
    // A post approval reads the sender itself (494): a bot or the number's own message is refused there, with its reason.
    const quotes = typeof frame.replyTo?.externalMessageId === 'string' && text.length > 0;
    if ((senderId !== null && ((hook && text.length > 0) || (asks && (text.length > 0 || hasMedia)))) || (posts && quotes)) {
      const bridgeId = await q.rpc<string | null>('bridge_runtime_bridge_for', [frame.connectionId, frame.conversationId]);
      const ctx = {
        q,
        bridgeId: bridgeId ?? '',
        senderExternalId: senderId ?? '',
        replyToExternalMessageId: frame.replyTo?.externalMessageId ?? null,
      };
      if (bridgeId && posts && quotes) {
        interception = await posts.intercept(frame, { q, bridgeId });
        if (interception) {
          stored = { ...stored, body: interception.body };
          command = interception.route !== true;
        }
      }
      if (bridgeId && asks && !interception && senderId !== null) {
        interception = await asks.intercept(text, { ...ctx, hasMedia });
        if (interception) {
          const i: BridgeInterception = interception;
          stored = { ...stored, body: i.body, ...(i.dropMedia ? { media: [], kind: 'text' as const } : {}) };
          // Stored, never routed: the command flag keeps it out of the chat
          // and the session, and the executor settles it as no command.
          command = true;
        }
      }
      if (bridgeId && hook && !interception && senderId !== null && text.length > 0) {
        command = await hook.detect(text, ctx);
      }
    }
    if (privateInput.hidden) command = true; // Store only the placeholder, never route a refused private value.
    return q.rpc<InboundResult>('bridge_runtime_inbound', [JSON.stringify(stored), command]);
  }));
  if (privateInput.hidden && result.status === 'stored' && result.bridgeId && result.messageId) {
    void postBridgeNotice(o.db, { bridgeId: result.bridgeId, text: PRIVATE_INPUT_NOTICE + ' Your original message may still exist with your chat provider.',
      replyToMessageId: result.messageId, idempotencyKey: `private-input:${result.messageId}` }).catch(() => o.log?.('[bridges] private-input notice failed'));
  }
  const answered = interception as BridgeInterception | null;
  if (answered && result.status === 'stored') {
    void answered.afterCommit(result.messageId ?? null)
      .catch((err) => o.log?.(`[bridges] ask acknowledgement failed: ${(err as Error).message}`));
  }
  if (guarded && guarded.kinds.length > 0 && result.status === 'stored') {
    pasteNotice(o, result, guarded.kinds, frame.externalMessageId);
  }
  if (result.status === 'stored' && result.command && !privateInput.hidden && result.messageId && hook) {
    const messageId = result.messageId;
    void hook.run(messageId).catch((err) => o.log?.(`[bridges] command ${messageId} failed: ${(err as Error).message}`));
  }
  // 442 §3: a message with media reaches its readers once its files are
  // attached and its voice notes transcribed, so the photo and the words are
  // in what they read. Bounded by MEDIA_SETTLE_MS; the HTTP answer never waits.
  const withMedia = result.status === 'stored' && Array.isArray(stored.media) && stored.media.length > 0;
  let settled: Promise<void> = Promise.resolve();
  if (withMedia && o.media?.settle && result.messageId) settled = o.media.settle(result.messageId, MEDIA_SETTLE_MS);
  else if (withMedia) void o.media?.kick();
  // Browser routing never sees hidden ask replies, commands, bots, refused or duplicate frames.
  // It admits quickly; long browser work and user asks run outside this HTTP request.
  const browserHandled = result.status === 'stored' && !result.command && !answered && person
    && !privateInput.hidden && !(guarded && guarded.kinds.length > 0) && !!result.messageId && !!o.browserConversations
    ? await o.browserConversations()?.accept(result.messageId!).catch(() => {
        o.log?.('[bridges] browser request admission failed'); return false;
      }) ?? false
    : false;
  if (result.status === 'stored' && !browserHandled && result.wakeChat) {
    const wake = result.wakeChat;
    if (withMedia) void settled.then(() => o.wakeChat?.(wake.chatId, wake.identityId));
    else o.wakeChat?.(wake.chatId, wake.identityId);
  }
  if (result.status === 'stored' && !browserHandled && !result.command && result.messageId && o.deliver) {
    const messageId = result.messageId;
    const deliver = o.deliver;
    // R11: a session that stopped is resumed (or replaced) first, so the copy
    // lands on a session that runs. The media settle meanwhile.
    const keep = result.targetSession && !result.targetSession.live && result.bridgeId && o.keepSession
      ? o.keepSession(result.bridgeId, messageId)
      : Promise.resolve();
    void Promise.all([
      keep.catch((err) => o.log?.(`[bridges] keeping the session of ${result.bridgeId} failed: ${(err as Error).message}`)),
      settled,
    ])
      .then(() => deliver(messageId))
      .catch((err) => o.log?.(`[bridges] delivery of ${messageId} failed: ${(err as Error).message}`));
  }
  return { status: result.status === 'refused' ? 409 : 200, body: result };
}
