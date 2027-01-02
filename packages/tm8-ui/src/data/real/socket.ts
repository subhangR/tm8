/**
 * The raw WebSocket client for `events.subscribe` (LLD §6).
 *
 * This file knows the wire and nothing else: it opens one socket, encodes the
 * three control frames this client is allowed to send, and discriminates what
 * comes back. All policy — when to subscribe, when to resume, what a refusal
 * means, what to do when the socket dies — lives in `connection.ts`.
 *
 * THREE SERVER FACTS THIS FILE IS SHAPED BY (consensus-verified, LLD §6):
 *
 * 1. **There are no positive acks.** A successful `subscribe` or `resume` is
 *    answered with SILENCE. `control.refused` is the only ack that exists, so
 *    this file never waits for confirmation of anything and never exposes a
 *    promise that would imply one.
 * 2. **Control frames are parsed `.strict()`** (schemas.ts:751-764) — a single
 *    unknown key makes the whole frame malformed-refused. So frames are built
 *    literally here, from the `WorkspaceControlFrame` union, and never by
 *    spreading a caller's object.
 * 3. **Presence is dormant (R8).** There is deliberately no method to send a
 *    `presence` or `presence.set` frame — the absence is structural, not a
 *    comment someone can forget. Incoming presence/typing events are dropped
 *    here, before dispatch, so nothing downstream can ever see one.
 *
 * HEARTBEAT: passive, by design. The server sends WS-level pings every 30s and
 * evicts after two missed pongs (events/ws-connection.ts:60-61); the platform
 * answers them below this layer. This client sends no application heartbeat and
 * — importantly — must not read ping silence as liveness: a socket that has
 * gone quiet without closing is indistinguishable from a quiet workspace, which
 * is exactly why the connection state machine leans on `onclose`/`onerror` and
 * on the poll fallback rather than on a timer over inbound bytes.
 */
import {
  MAX_CONTROL_FRAME_SPACES,
  type DurableWorkspaceEvent,
  type SpaceId,
  type WorkspaceAppliedFrame,
  type WorkspaceBridgeCommandFrame,
  type WorkspaceControlAck,
  type WorkspaceDraftFrame,
  type WorkspaceDraftRejectedFrame,
  type WorkspacePromptFrame,
  type WorkspaceSummaryFrame,
  type WorkspaceSwitchedFrame,
  type WorkspaceStateFrame,
  type WorkspaceControlFrame,
} from '@tm8/contract';
import type { BridgeConnectionAuthFrame, CraftWorkspaceFrame, CraftWorkspacesFrame } from '@tm8/contract';
import { BridgeConnectionAuthFrameSchema, TranscriptGrewFrameSchema, VoiceRoomsFrameSchema, type EntityId, type TranscriptGrewFrame, type VoiceRoomsFrame } from '@tm8/contract';
import {
  isChatContextFrame,
  isChatTurnFrame,
  type ChatContextFrame,
  type ChatTurnFrame,
} from '../../chat-home/types';

/** The one message field this client reads off an inbound event. */
export interface WebSocketMessage {
  data: unknown;
}

/**
 * The injectable socket. Deliberately the smallest surface that can carry the
 * protocol, so a fake in a test is a dozen lines and cannot accidentally reach
 * the network.
 */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((ev: WebSocketMessage) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

/** The client→server frames of the Workspace remote bridge (Spec C), and nothing else. */
export type WorkspaceBridgeFrame = Extract<
  WorkspaceControlFrame,
  { type: 'workspace.register' | 'workspace.unregister' | 'workspace.result' | 'workspace.apply' | 'workspace.import' | 'workspace.draft.patch' }
>;
const BRIDGE_FRAME_TYPES: ReadonlySet<string> = new Set([
  'workspace.register', 'workspace.unregister', 'workspace.result',
  'workspace.apply', 'workspace.import', 'workspace.draft.patch',
]);
/** Spec D, node → window: the stored workspace and its drafts; and (capable windows) the switch and the list. */
export type WorkspaceSyncFrame =
  | WorkspaceStateFrame
  | WorkspaceAppliedFrame
  | WorkspaceDraftFrame
  | WorkspaceSwitchedFrame
  | WorkspaceSummaryFrame
  | WorkspacePromptFrame
  | WorkspaceDraftRejectedFrame;

/**
 * Lane L3, node → window: this identity's craft workspaces. `craft.workspace`
 * after any commit to one craft's tabs; `craft.workspaces` (the whole list,
 * position order) after `craft.open` / `craft.close` / `craft.move`.
 */
export type CraftWorkspacePushFrame = CraftWorkspaceFrame | CraftWorkspacesFrame;

/** `WebSocket.OPEN`. Named rather than inlined so the fake reads the same. */
export const WS_OPEN = 1;

export interface SocketHandlers {
  /** The socket reached OPEN. Nothing has been subscribed yet. */
  onOpen(): void;
  /** A durable event arrived. Presence/typing never reach here (R8). */
  onEvent(event: DurableWorkspaceEvent): void;
  /** C3 rich-turn frame; not part of the durable workspace seq spine. */
  onChatTurn?(frame: ChatTurnFrame): void;
  /** The chat's latest context reading; transient like a turn frame. */
  onChatContext?(frame: ChatContextFrame): void;
  /** THE only ack. Never silent — a refused space must not look like a quiet one. */
  onRefused(ack: WorkspaceControlAck): void;
  /** Spec C: the node forwards a Workspace command to THIS window. */
  onWorkspaceCommand?(frame: WorkspaceBridgeCommandFrame): void;
  /** Spec D: the stored workspace (state / applied / draft) for this identity's windows. */
  onWorkspaceSync?(frame: WorkspaceSyncFrame): void;
  /** Lane L3: this identity's craft workspaces changed. */
  onCraftWorkspacePush?(frame: CraftWorkspacePushFrame): void;
  /**
   * Bridges B1b-5 (§2.5): the QR or pairing code for a `bridges.connections.begin`
   * this identity made, pushed to its own sockets only and never stored.
   */
  onBridgeConnectionAuth?(frame: BridgeConnectionAuthFrame): void;
  /** A session this socket watches has said something. The position, never the words. */
  onTranscriptGrew?(frame: TranscriptGrewFrame): void;
  /** Who is in the voice rooms of a Space now. */
  onVoiceRooms?(frame: VoiceRoomsFrame): void;
  /** Socket closed or errored. Fires at most once per socket. */
  onClose(): void;
  /**
   * A frame that is neither an event nor an ack. Not fatal and not silent:
   * swallowing it would make a protocol drift look like an idle server.
   */
  onMalformed?(raw: unknown, cause?: unknown): void;
}

export interface SocketHandle {
  /** Add spaces to this connection's fan-out set. Chunked to the frame cap. */
  subscribe(spaceIds: SpaceId[]): void;
  unsubscribe(spaceIds: SpaceId[]): void;
  /** Replay `seq > since` for one space to this connection, then re-seed live delivery. */
  resume(spaceId: SpaceId, since: number): void;
  /**
   * Spec C: send one `workspace.*` control frame. False when the socket is not
   * open. Typed AND checked to the `workspace.*` frames, so R8 still holds: no
   * presence frame can leave through it.
   */
  sendWorkspace(frame: WorkspaceBridgeFrame): boolean;
  /** Ask to be told when this session says something, or no longer. False when the socket is not open. */
  watchTranscript(sessionId: EntityId, on: boolean): boolean;
  isOpen(): boolean;
  /** Idempotent. After this, no handler fires again for this socket. */
  close(): void;
}

/**
 * `spaceIds` is bounded at 100 per frame (contract.ts:380) and the frame is
 * parsed strict — an over-long list is refused WHOLE, taking every space in it
 * down with it. Chunking here means a 120-space client degrades to two frames
 * instead of to nothing.
 */
function chunk(ids: SpaceId[], size: number): SpaceId[][] {
  const out: SpaceId[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null;
}

/**
 * Frame discrimination, in the order the protocol makes meaningful.
 *
 * The envelope check is the load-bearing one: `spaceId` + a finite numeric
 * `seq` is what makes a frame usable as a cursor at all, and a "durable event"
 * without a seq is not one — dispatching it would advance nothing and could
 * never be deduped. Rejecting it as malformed is the honest read.
 */
export type ParsedFrame =
  | { kind: 'event'; event: DurableWorkspaceEvent }
  | { kind: 'chat-turn'; frame: ChatTurnFrame }
  | { kind: 'chat-context'; frame: ChatContextFrame }
  | { kind: 'refused'; ack: WorkspaceControlAck }
  | { kind: 'workspace-command'; frame: WorkspaceBridgeCommandFrame }
  | { kind: 'workspace-sync'; frame: WorkspaceSyncFrame }
  | { kind: 'craft-workspace'; frame: CraftWorkspacePushFrame }
  | { kind: 'bridge-connection-auth'; frame: BridgeConnectionAuthFrame }
  | { kind: 'transcript-grew'; frame: TranscriptGrewFrame }
  | { kind: 'voice-rooms'; frame: VoiceRoomsFrame }
  | { kind: 'presence' }
  | { kind: 'chat-step' }
  | { kind: 'malformed'; reason: string };

export function parseFrame(raw: unknown): ParsedFrame {
  if (!isRecord(raw)) return { kind: 'malformed', reason: 'frame is not an object' };
  const type = raw.type;
  if (typeof type !== 'string') return { kind: 'malformed', reason: 'frame has no string type' };

  if (type === 'control.refused') {
    const frame = raw.frame;
    const reason = raw.reason;
    if (typeof frame !== 'string' || (reason !== 'forbidden' && reason !== 'malformed')) {
      return { kind: 'malformed', reason: 'control.refused missing frame/reason' };
    }
    const ack: WorkspaceControlAck = {
      type: 'control.refused',
      frame: frame as WorkspaceControlAck['frame'],
      reason,
      ...(typeof raw.spaceId === 'string' ? { spaceId: raw.spaceId } : {}),
      ...(typeof raw.sessionId === 'string' ? { sessionId: raw.sessionId } : {}),
    };
    return { kind: 'refused', ack };
  }

  // Spec C: a command for this window. Addressed by instance, never a durable event.
  if (type === 'workspace.command') {
    if (typeof raw.requestId !== 'string' || typeof raw.instanceId !== 'string' || typeof raw.command !== 'string') {
      return { kind: 'malformed', reason: 'workspace.command missing requestId/instanceId/command' };
    }
    return { kind: 'workspace-command', frame: raw as unknown as WorkspaceBridgeCommandFrame };
  }

  // Spec D: the stored workspace, sent to this identity's own windows only.
  if (
    type === 'workspace.state' || type === 'workspace.applied' || type === 'workspace.draft'
    || type === 'workspace.switched' || type === 'workspace.summary'
    || type === 'workspace.prompt' || type === 'workspace.draft.rejected'
  ) {
    if (typeof raw.spaceId !== 'string') return { kind: 'malformed', reason: `${type} has no spaceId` };
    return { kind: 'workspace-sync', frame: raw as unknown as WorkspaceSyncFrame };
  }

  // Lane L3: the same identity-addressed route, for craft workspaces.
  if (type === 'craft.workspace' || type === 'craft.workspaces') {
    if (typeof raw.spaceId !== 'string') return { kind: 'malformed', reason: `${type} has no spaceId` };
    if (type === 'craft.workspace' ? !raw.workspace || typeof raw.workspace !== 'object' : !Array.isArray(raw.items)) {
      return { kind: 'malformed', reason: `${type} has no ${type === 'craft.workspace' ? 'workspace' : 'items'}` };
    }
    return { kind: 'craft-workspace', frame: raw as unknown as CraftWorkspacePushFrame };
  }

  // Bridges B1b-5: the same identity-addressed route, for a linking number's
  // QR or pairing code. Shape-checked by the contract's own schema; a frame
  // that fails it is malformed, never half-drawn.
  if (type === 'bridge.connection.auth') {
    const parsed = BridgeConnectionAuthFrameSchema.safeParse(raw);
    if (!parsed.success) return { kind: 'malformed', reason: 'bridge.connection.auth failed its schema' };
    return { kind: 'bridge-connection-auth', frame: parsed.data };
  }

  if (type === 'transcript.grew') {
    const parsed = TranscriptGrewFrameSchema.safeParse(raw);
    return parsed.success ? { kind: 'transcript-grew', frame: parsed.data } : { kind: 'malformed', reason: 'transcript.grew failed its schema' };
  }

  if (type === 'voice.rooms') {
    const parsed = VoiceRoomsFrameSchema.safeParse(raw);
    return parsed.success ? { kind: 'voice-rooms', frame: parsed.data } : { kind: 'malformed', reason: 'voice.rooms failed its schema' };
  }

  // R8: dropped here so no consumer downstream can ever observe one. The
  // server does not put these on the durable stream today; this is the belt
  // beside that brace, and it is one line.
  if (type === 'presence.changed' || type === 'typing.changed') return { kind: 'presence' };

  // What a chat is waiting for. No screen draws it yet; without this line it would be reported as malformed.
  if (type === 'chat.step') return { kind: 'chat-step' };

  if (isChatTurnFrame(raw)) return { kind: 'chat-turn', frame: raw };
  if (isChatContextFrame(raw)) return { kind: 'chat-context', frame: raw };

  if (typeof raw.spaceId !== 'string') return { kind: 'malformed', reason: 'event has no spaceId' };
  if (typeof raw.seq !== 'number' || !Number.isFinite(raw.seq)) {
    return { kind: 'malformed', reason: 'event has no finite seq' };
  }
  return { kind: 'event', event: raw as unknown as DurableWorkspaceEvent };
}

export function openSocket(
  url: string,
  factory: WebSocketFactory,
  handlers: SocketHandlers,
): SocketHandle {
  const ws = factory(url);
  let closed = false;

  const finish = (): void => {
    if (closed) return;
    closed = true;
    handlers.onClose();
  };

  ws.onopen = () => {
    if (closed) return;
    handlers.onOpen();
  };

  ws.onmessage = (ev) => {
    if (closed) return;
    let parsed: unknown;
    try {
      parsed = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
    } catch (cause) {
      handlers.onMalformed?.(ev.data, cause);
      return;
    }
    const frame = parseFrame(parsed);
    switch (frame.kind) {
      case 'event': handlers.onEvent(frame.event); return;
      case 'chat-turn': handlers.onChatTurn?.(frame.frame); return;
      case 'chat-context': handlers.onChatContext?.(frame.frame); return;
      case 'refused': handlers.onRefused(frame.ack); return;
      case 'workspace-command': handlers.onWorkspaceCommand?.(frame.frame); return;
      case 'workspace-sync': handlers.onWorkspaceSync?.(frame.frame); return;
      case 'craft-workspace': handlers.onCraftWorkspacePush?.(frame.frame); return;
      case 'transcript-grew': handlers.onTranscriptGrew?.(frame.frame); return;
      case 'voice-rooms': handlers.onVoiceRooms?.(frame.frame); return;
      case 'bridge-connection-auth': handlers.onBridgeConnectionAuth?.(frame.frame); return;
      case 'presence': case 'chat-step': return;
      case 'malformed': handlers.onMalformed?.(parsed, frame.reason); return;
    }
  };

  ws.onerror = finish;
  ws.onclose = finish;

  const send = (frame: WorkspaceControlFrame): void => {
    if (closed || ws.readyState !== WS_OPEN) return;
    ws.send(JSON.stringify(frame));
  };

  return {
    subscribe(spaceIds) {
      for (const ids of chunk(spaceIds, MAX_CONTROL_FRAME_SPACES)) {
        if (ids.length > 0) send({ type: 'subscribe', spaceIds: ids });
      }
    },
    unsubscribe(spaceIds) {
      for (const ids of chunk(spaceIds, MAX_CONTROL_FRAME_SPACES)) {
        if (ids.length > 0) send({ type: 'unsubscribe', spaceIds: ids });
      }
    },
    resume(spaceId, since) {
      send({ type: 'resume', spaceId, since });
    },
    sendWorkspace(frame) {
      if (!BRIDGE_FRAME_TYPES.has(frame.type)) return false;
      if (closed || ws.readyState !== WS_OPEN) return false;
      send(frame);
      return true;
    },
    watchTranscript(sessionId, on) {
      if (closed || ws.readyState !== WS_OPEN) return false;
      send({ type: on ? 'transcript.watch' : 'transcript.unwatch', sessionId });
      return true;
    },
    isOpen() {
      return !closed && ws.readyState === WS_OPEN;
    },
    close() {
      if (closed) return;
      closed = true;
      // Handlers are silenced BEFORE close() so a synchronous onclose from the
      // platform cannot re-enter as an unexpected disconnect.
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    },
  };
}

/**
 * Adapter for a real browser `WebSocket`. NOTHING in this lane calls it —
 * `createRealSeam()` requires the factory to be supplied — so `src/data/real`
 * cannot open a socket unless an integration caller hands it this. The single
 * cast is the one point where the platform's DOM type meets ours; keeping it
 * here means the rest of the file stays strictly typed.
 */
export function browserWebSocketFactory(ctor: typeof WebSocket): WebSocketFactory {
  return (url: string) => new ctor(url) as unknown as WebSocketLike;
}
