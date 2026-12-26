/**
 * The server's end of the connector runtime link (BRIDGE-ENTITY-DESIGN §2.5,
 * D35): the push socket each runtime holds at `/v2/ws?bridgeRuntime=<id>`,
 * the allowlist push (§2.3, D28), the outbox dispatch, and `connect` for the
 * link flow (B1b-5's `BridgeRuntimeLink`).
 *
 * WHAT DRIVES A PUSH. Nothing in TypeScript decides that an allowlist changed.
 * Migration 398 marks a connection dirty from the database itself (a trigger
 * on `bridges`, whatever path paused, resumed, removed or created one) and
 * `pg_notify`s `tm8_bridge_allowlist`. The hub LISTENs when it can, and polls
 * every second regardless, so a notify lost to a reconnect costs at most a
 * second (§7.3 item 12 asks for 5). Every frame it sends carries a version the
 * database just bumped (D35), so versions only grow, across restarts too.
 *
 * ATTACHMENTS. A send frame carries a file entity reference. The runtime reads
 * bytes through an authenticated HTTP stream scoped to the dispatched outbox
 * row. No bytes or storage paths cross the WebSocket.
 *
 * WHAT IT NEVER DOES. It holds no queue of its own: an outbox row is taken
 * (`dispatching`) only while its runtime's socket is open, and a row a dead
 * socket swallowed returns to retry through the watchdog after two minutes.
 */
import { createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { CollabError } from '@tm8/contract';
import type {
  AllowlistFrame, ConnectCredential, ConversationsFrame, GroupFrame, MediaFrame, RuntimeCapabilities, RuntimeProvider, ServerFrame,
} from '@tm8/contract';

import type { Db, DbClaims } from '../../db/types.js';
import { createWsServer, type WsServer } from '../../events/ws-server.js';
import type { EventSink } from '../../events/ws-connection.js';
import type { RequestIdentity } from '../../http/types.js';
import { bridgesWorkerClaims } from '../outbox.js';
import { guardPrivateOutbound } from '../private-input.js';


/** How long a `mediaUpload` runtime gets to download a file (up to the node's file ceiling) before it uploads it. */
const UPLOAD_WAIT_MS = 30 * 60_000;

/**
 * A runtime's raw `media-upload` (POST /v2/bridge-runtime/media-upload),
 * handed by the route to the `fetchMedia` waiting on its request id. `stream`
 * is the request body, `size` and `sha256` what the runtime declared (the
 * blob store checks both); `done` answers the upload request once the bytes
 * are stored, or refused.
 */
export interface MediaUpload {
  readonly requestId: string;
  readonly mime: string | null;
  readonly size: number;
  readonly sha256: string;
  readonly stream: AsyncIterable<Uint8Array>;
  done(error?: unknown): void;
}

export interface BridgeRuntimeConnectInput {
  readonly provider: RuntimeProvider;
  readonly connectionId: string;
  readonly authFlow?: { kind: 'qr' } | { kind: 'pairing'; phone: string };
  /**
   * v4 token providers (Slack): the pasted tokens. Put on this one `connect`
   * frame and nowhere else: never stored, never logged, never echoed (the
   * runtime seals them under the connection's stateKey, D38).
   */
  readonly credential?: ConnectCredential;
}

/** `LISTEN` on one channel; resolves to an unsubscribe. Absent = poll only. */
export type BridgeNotifyListener = (channel: string, onNotify: () => void) => Promise<() => Promise<void>>;

export interface BridgeRuntimeHubOptions {
  readonly db: Db;
  /** The node key (32 bytes) every connection's stateKey derives from (D38). */
  readonly nodeKey: () => Promise<Buffer>;
  /** Resolves the push socket's caller; must admit `bridge_runtime` only for this path. */
  readonly authorize: (req: IncomingMessage) => Promise<RequestIdentity>;
  readonly listen?: BridgeNotifyListener;
  readonly log?: (line: string) => void;
  /** Poll period for allowlists and the outbox. Default 1000 ms. */
  readonly pollMs?: number;
}

/** 431: one attached file as `internal.bridge_outbox_take` describes it. Never sent to a runtime. */
export interface OutboundFile {
  fileEntityId: string;
  spaceId: string;
  storagePath: string;
  name: string;
  mime: string;
  size: number | string;
}

type SendFrame = Extract<ServerFrame, { type: 'send' }>;

/** What WhatsApp shows inline as an image; anything else goes as a document (Phase-1's IMAGE_MIMES). */
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Larger images use WhatsApp's document path without imposing a bridge file ceiling. */
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
/** What WhatsApp plays inline as a video (a campaign film); larger films go as a document to tap. */
const VIDEO_MIMES = new Set(['video/mp4', 'video/3gpp']);
const MAX_VIDEO_BYTES = 16 * 1024 * 1024;

/** How one outbound file is sent: inline image, inline video, else a document. Pure, exported for the unit test. */
export function outboundMediaKind(mime: string, size: number): 'image' | 'video' | 'document' {
  if (IMAGE_MIMES.has(mime) && size <= MAX_IMAGE_BYTES) return 'image';
  if (VIDEO_MIMES.has(mime) && size <= MAX_VIDEO_BYTES) return 'video';
  return 'document';
}

interface RuntimeLink {
  readonly runtimeId: string;
  readonly sink: EventSink;
  provider: string | null;
  protocolVersion?: number;
  /** The capability sheet the runtime sent in `hello` (§5); null until then. */
  capabilities: Partial<Record<keyof RuntimeCapabilities, unknown>> | null;
}

interface Pending {
  resolve(value: unknown): void;
  timer: NodeJS.Timeout;
}

const RUNTIME_ID = /^[A-Za-z0-9._:-]{1,200}$/;

/** Is this upgrade the connector runtime's push socket? */
export function isBridgeRuntimeUpgrade(req: IncomingMessage): boolean {
  return new URL(req.url ?? '/', 'http://tm8.invalid').searchParams.has('bridgeRuntime');
}

/**
 * The 32-byte key a connection's sealed key directory is opened with (D38):
 * derived, never stored. The same node key and connection id always give the
 * same key, so a restarted server opens what the runtime wrote before.
 */
export function bridgeStateKey(nodeKey: Buffer, connectionId: string): string {
  return createHmac('sha256', nodeKey).update(`tm8.bridge-state.v1:${connectionId}`).digest('base64');
}

export class BridgeRuntimeHub {
  private readonly runtimes = new Map<string, RuntimeLink>();
  private readonly pending = new Map<string, Pending>();
  private readonly ws: WsServer;
  private readonly upgrading = new WeakMap<RequestIdentity, string>();
  private timer: NodeJS.Timeout | null = null;
  private unlisten: (() => Promise<void>) | null = null;
  private pumping = false;
  private again = false;

  constructor(private readonly o: BridgeRuntimeHubOptions) {
    this.ws = createWsServer({
      authorize: async (req) => {
        const identity = await o.authorize(req);
        if (identity.authKind !== 'bridge_runtime') {
          throw new CollabError('forbidden', 'the bridge runtime socket admits only the bridge runtime');
        }
        const runtimeId = new URL(req.url ?? '/', 'http://tm8.invalid').searchParams.get('bridgeRuntime') ?? '';
        if (!RUNTIME_ID.test(runtimeId)) throw new CollabError('invalid_input', 'bad bridgeRuntime id');
        this.upgrading.set(identity, runtimeId);
        return identity;
      },
      // A runtime may be quiet for a long time; it reconnects and says hello again.
      connection: { idleTimeoutMs: 24 * 60 * 60_000, absoluteTimeoutMs: 7 * 24 * 60 * 60_000 },
      onConnection: (sink) => {
        const runtimeId = this.upgrading.get(sink.identity);
        if (!runtimeId) return sink.close(1008, 'unidentified runtime');
        this.runtimes.get(runtimeId)?.sink.close(1000, 'replaced by a newer socket');
        this.runtimes.set(runtimeId, { runtimeId, sink, provider: null, capabilities: null });
        // Nothing a runtime sends on this socket is read: its frames are POSTs.
        sink.onClose(() => {
          if (this.runtimes.get(runtimeId)?.sink === sink) this.runtimes.delete(runtimeId);
        });
        this.kick();
      },
    });
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    return this.ws.handleUpgrade(req, socket, head);
  }

  async start(): Promise<void> {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), this.o.pollMs ?? 1000);
    this.timer.unref();
    if (this.o.listen) {
      try {
        this.unlisten = await this.o.listen('tm8_bridge_allowlist', () => this.kick());
      } catch (err) {
        this.o.log?.(`[bridges] LISTEN failed, polling only: ${(err as Error).message}`);
      }
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.unlisten?.().catch(() => {});
    this.unlisten = null;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    this.ws.closeAll();
  }

  /** The runtime ids with an open push socket. */
  connectedRuntimes(): string[] {
    return [...this.runtimes.keys()];
  }

  /** Called by the `hello` door: which provider this runtime speaks for, and what it can do. */
  noteHello(runtimeId: string, provider: string, protocolVersion = 1, capabilities: unknown = null): void {
    const link = this.runtimes.get(runtimeId);
    if (link) {
      link.provider = provider;
      link.protocolVersion = protocolVersion;
      link.capabilities = typeof capabilities === 'object' && capabilities !== null && !Array.isArray(capabilities)
        ? capabilities as RuntimeLink['capabilities'] : null;
    }
    if (protocolVersion < 3) this.o.log?.(`[bridges] outbound delivery requires ${provider} runtime protocol v3; upgrade the runtime`);
    this.kick();
  }

  /** The provider a connected runtime said it speaks for in `hello`; null before hello or when not connected. */
  providerOf(runtimeId: string): string | null {
    return this.runtimes.get(runtimeId)?.provider ?? null;
  }

  /**
   * The runtime that said hello for this provider, and no other: never one of
   * another provider, never one that has not said hello yet (a socket is open
   * before its hello after every restart; review #1505 finding 4). None: the
   * caller answers 'offline', and the runtime's hello picks the connection up.
   */
  private runtimeFor(provider: string): RuntimeLink | undefined {
    return [...this.runtimes.values()].find((r) => r.provider === provider && r.sink.isOpen);
  }

  /** A capability the runtime's sheet turns off. Absent sheet or key: on (v1-v3 WhatsApp runtimes sent none). */
  private off(link: RuntimeLink | undefined, key: keyof RuntimeCapabilities): boolean {
    return link?.capabilities?.[key] === false;
  }

  async stateKey(connectionId: string): Promise<string> {
    return bridgeStateKey(await this.o.nodeKey(), connectionId);
  }

  /** B1b-5's `BridgeRuntimeLink.connect`: start or re-link one connection on its provider's runtime. */
  /**
   * `claims` are the begin caller's OWN (422): bridge_runtime_connect admits
   * the connection's human owner or the bridges worker, so a member request
   * never binds the worker's backgroundJob claim.
   */
  async connect(input: BridgeRuntimeConnectInput, claims: DbClaims): Promise<{ runtimeId: string } | null> {
    const link = this.runtimeFor(input.provider);
    if (!link) return null;
    const bound = await this.o.db.rpc<{ allowlist: AllowlistFrame }>(claims, 'internal.bridge_runtime_connect',
      [input.connectionId, link.runtimeId]);
    const stateKey = await this.stateKey(input.connectionId);
    // The awaits above yield: the runtime may have reconnected meanwhile, and a
    // new socket under the same id has not said hello yet (review #1505, delta
    // 1). Send only if this very link is still the runtime's, still the
    // provider's, and open; on its own socket, never through an id lookup. The
    // credential reaches no other socket. Otherwise 'offline': the runtime's
    // hello picks the connection up.
    if (this.runtimes.get(link.runtimeId) !== link || link.provider !== input.provider || !link.sink.isOpen) return null;
    link.sink.send(JSON.stringify({
      type: 'connect',
      connectionId: input.connectionId,
      stateKey,
      ...(input.authFlow ? { authFlow: input.authFlow } : {}),
      ...(input.credential ? { credential: input.credential } : {}),
      allowlist: bound.allowlist,
    } satisfies ServerFrame));
    return { runtimeId: link.runtimeId };
  }

  /**
   * B1b-7 (`bridges.connections.remove`): stop one connection on the runtime
   * holding it; `logout` unlinks the device and wipes its sealed keys (D38).
   * Sent to `runtimeId` when that runtime is connected, else to every open
   * runtime (a runtime ignores a connection it does not hold). Each send stands
   * alone, so a socket closing mid-loop costs only itself: true exactly when at
   * least one runtime got the frame.
   */
  async disconnect(connectionId: string, opts: { logout: boolean; runtimeId?: string | null }): Promise<boolean> {
    const held = opts.runtimeId ? this.runtimes.get(opts.runtimeId) : undefined;
    const targets = held && held.sink.isOpen ? [held] : [...this.runtimes.values()].filter((r) => r.sink.isOpen);
    let sent = 0;
    for (const link of targets) {
      try {
        this.send(link.runtimeId, { type: 'disconnect', connectionId, ...(opts.logout ? { logout: true } : {}) });
        sent += 1;
      } catch (err) {
        this.o.log?.(`[bridges] disconnect to runtime ${link.runtimeId} failed: ${(err as Error).message}`);
      }
    }
    // A removed connection gets no further allowlist (bridge_allowlists_due skips it): the
    // disconnect itself stops it on the runtime, and the next hello reply leaves it out.
    // The kick still pushes any other connection this change left due.
    this.kick();
    return sent > 0;
  }

  /** The owner's live group list (§4.3 picker, D28): asked of the runtime, never stored. */
  async listConversations(runtimeId: string, connectionId: string, requestId: string, timeoutMs = 15_000): Promise<ConversationsFrame> {
    return this.request(runtimeId, requestId, { type: 'conversation.list', requestId, connectionId }, timeoutMs) as Promise<ConversationsFrame>;
  }

  /**
   * Inbound media bytes. A runtime whose sheet says `mediaUpload` is asked to
   * answer with a raw `media-upload` (any type and size up to `maxBytes`,
   * streamed); it downloads the whole file first, so it gets UPLOAD_WAIT_MS.
   * Any other runtime answers with a base64 `media` frame within `timeoutMs`.
   */
  async fetchMedia(runtimeId: string, input: { requestId: string; connectionId: string; conversationId: string; handle: string; maxBytes: number },
    timeoutMs = 60_000): Promise<MediaFrame | MediaUpload> {
    const upload = this.runtimes.get(runtimeId)?.capabilities?.mediaUpload === true;
    return this.request(runtimeId, input.requestId, { type: 'media.fetch', ...input, ...(upload ? { upload: true } : {}) },
      upload ? Math.max(timeoutMs, UPLOAD_WAIT_MS) : timeoutMs) as Promise<MediaFrame | MediaUpload>;
  }

  /** 426: make a group on the number (the bridge's /split). WhatsApp can take a while to answer. */
  async createGroup(runtimeId: string, input: { requestId: string; connectionId: string; subject: string; participants: string[]; sourceConversationId?: string },
    timeoutMs = 30_000): Promise<GroupFrame> {
    if (this.runtimes.get(runtimeId)?.provider === 'slack') {
      return { requestId: input.requestId, connectionId: input.connectionId,
        error: 'Slack bridges cannot create channels; invite the tm8 app to an existing channel instead' };
    }
    if (input.sourceConversationId && (this.runtimes.get(runtimeId)?.protocolVersion ?? 1) < 2) {
      return { requestId: input.requestId, connectionId: input.connectionId,
        error: 'Cannot split until the WhatsApp runtime is upgraded to support community groups', code: 'community_create_failed' };
    }
    try {
      return await this.request(runtimeId, input.requestId, { type: 'group.create', ...input }, timeoutMs) as GroupFrame;
    } catch (error) {
      if (!input.sourceConversationId) throw error;
      // A lost answer can follow successful creation. Do not automatically create a second group on retry.
      return { requestId: input.requestId, connectionId: input.connectionId, code: 'community_create_failed',
        error: "Can't split: the WhatsApp runtime did not confirm creating the group. Check WhatsApp before trying again; a group may have been created." };
    }
  }

  /** 426: add people to a connected group (the bridge's /invite). */
  async addToGroup(runtimeId: string, input: { requestId: string; connectionId: string; conversationId: string; participants: string[] },
    timeoutMs = 30_000): Promise<GroupFrame> {
    if (this.runtimes.get(runtimeId)?.provider === 'slack') {
      return { requestId: input.requestId, connectionId: input.connectionId,
        error: 'Slack bridges cannot add people to a channel; invite them in Slack' };
    }
    return this.request(runtimeId, input.requestId, { type: 'group.add', ...input }, timeoutMs) as Promise<GroupFrame>;
  }

  /** The `conversations`, `media` and `group` doors answer a request this hub made. */
  settleRequest(requestId: string, frame: unknown): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pending.delete(requestId);
    p.resolve(frame);
    return true;
  }

  private request(runtimeId: string, requestId: string, frame: ServerFrame, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new CollabError('upstream_unavailable', 'the bridge runtime did not answer in time'));
      }, timeoutMs);
      timer.unref();
      this.pending.set(requestId, { resolve, timer });
      try {
        this.send(runtimeId, frame);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(err);
      }
    });
  }

  private send(runtimeId: string, frame: ServerFrame): void {
    const link = this.runtimes.get(runtimeId);
    if (!link || !link.sink.isOpen) throw new CollabError('upstream_unavailable', 'the bridge runtime is not connected');
    link.sink.send(JSON.stringify(guardPrivateOutbound(frame)));
  }

  /** Coalesced: a pump in flight runs once more when it finishes. */
  kick(): void {
    if (this.pumping) {
      this.again = true;
      return;
    }
    this.pumping = true;
    void this.pump()
      .catch((err) => this.o.log?.(`[bridges] hub pump failed: ${(err as Error).message}`))
      .finally(() => {
        this.pumping = false;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  private async pump(): Promise<void> {
    const ids = this.connectedRuntimes();
    if (ids.length === 0) return;
    // Allowlists first: a pause must never queue behind a send (§7.3 item 12).
    const lists = await this.o.db.rpc<{ runtimeId: string; frame: AllowlistFrame }[]>(
      bridgesWorkerClaims(), 'internal.bridge_allowlists_due', [ids]);
    for (const { runtimeId, frame } of lists ?? []) {
      try {
        this.send(runtimeId, frame);
      } catch {
        // The socket closed mid-push: the runtime takes a fresh list in its next `hello`.
      }
    }
    const sends = await this.o.db.rpc<{ runtimeId: string; frame: ServerFrame }[]>(
      bridgesWorkerClaims(), 'internal.bridge_outbox_take', [
        ids.filter((id) => (this.runtimes.get(id)?.protocolVersion ?? 1) >= 3), 1,
      ]);
    if (sends?.length) this.again = true;
    for (const { runtimeId, frame: raw } of sends ?? []) {
      const frame = this.forRuntime(runtimeId,
        raw.type === 'send' ? this.withMedia(raw as SendFrame & { files?: OutboundFile[] | null }) : raw);
      if (!frame) continue;
      try {
        this.send(runtimeId, frame);
      } catch {
        // Left `dispatching`; the watchdog returns it to retry after two minutes.
      }
    }
  }

  /**
   * Fit a frame to the runtime's capability sheet (§5): no `typing` or `read`
   * where the sheet says false (Slack bots have neither), `threadTs` only on
   * native threads, `voice` only where perUserVoice. A runtime whose sheet does
   * not say perUserVoice (none sent, or false) gets the author back in front of
   * the text as `Name: ` rather than an unattributed reply (review #1505, 7).
   * Null: nothing to send.
   */
  private forRuntime(runtimeId: string, frame: ServerFrame): ServerFrame | null {
    const link = this.runtimes.get(runtimeId);
    if (frame.type === 'typing' && this.off(link, 'typing')) return null;
    if (frame.type === 'read' && this.off(link, 'readReceipts')) return null;
    if (frame.type !== 'send') return frame;
    const out = { ...frame };
    if (out.threadTs !== undefined && link?.capabilities?.threads !== 'native') delete out.threadTs;
    if (out.voice !== undefined && link?.capabilities?.perUserVoice !== true) {
      const signed = (t: string) => `${out.voice!.username}: ${t}`;
      if (out.text !== undefined) out.text = signed(out.text);
      else if (out.media) out.media = { ...out.media, caption: signed(out.media.caption) };
      delete out.voice;
    }
    return out;
  }

  /** Only metadata crosses the socket; bytes are fetched by the authenticated
   * runtime from the outbox-scoped HTTP door. Extra files retain the existing
   * one-message-per-outbox behavior and are named in the caption. */
  private withMedia(frame: SendFrame & { files?: OutboundFile[] | null }): SendFrame {
    const { files, ...out } = frame;
    if (!files?.length) return out;
    const [file, ...rest] = files;
    const caption = [out.text ?? '', ...rest.map((f) => `[${f.name}: in tm8]`)].filter(Boolean).join('\n');
    delete out.text;
    return { ...out, media: {
      kind: outboundMediaKind(file!.mime, Number(file!.size)),
      mime: file!.mime, fileName: file!.name, caption, fileEntityId: file!.fileEntityId,
    } };
  }
}
