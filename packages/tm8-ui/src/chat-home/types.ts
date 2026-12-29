import type { ReactNode } from 'react';
import type { MakerLogins } from './maker-logins';
import type { ChatCredentialIntent, ChatRuntimeState, ChatCredentialSelection, ActorSummary, ChatMode, ChatWorkdirMode, EntityId, EntityKind, FileAttachment, BridgeProvider, BridgeStatus, LaunchModelEffort, MessageBridgeView, SessionTranscriptContext, SpaceId, TeamMemberMode } from '@tm8/contract';

/** C1, normalized for rendering. The durable row sequence lives beside each item. */
export type ChatTurnItem =
  | { kind: 'thinking'; text: string }
  | { kind: 'text'; text: string; itemId?: string; revision?: number; operation?: 'append' | 'replace'; phase?: 'commentary' | 'final' | 'unknown' }
  | {
      kind: 'tool_call';
      toolCallId: string;
      name: string;
      args: unknown;
      state: 'running' | 'completed' | 'error';
    }
  | { kind: 'tool_result'; toolCallId: string; content: unknown; isError?: boolean }
  | {
      kind: 'usage';
      usage: ChatUsage;
      /** CLIENT-ONLY: filled in from a done frame's usage because the usage
       *  part's own delta was never seen. The stored one replaces it. */
      synthetic?: true;
    }
  | { kind: 'error'; message: string; code?: string }
  | { kind: 'done'; reason?: 'success' | 'error' | 'interrupted' | 'closed' };

export interface ChatUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  /** Absent means the runtime did not report cost. It must never be coerced to zero. */
  total_cost_usd?: number;
  model?: string;
  provider?: string;
}

export type ChatTurnPart = ChatTurnItem & { seq: number };

/** C3 frames, carried on the existing authenticated /v2/ws connection. */
export type ChatTurnFrame =
  | {
      type: 'chat.turn.delta';
      chatId: EntityId;
      messageId: EntityId;
      seq: number;
      part: ChatTurnItem;
    }
  | {
      type: 'chat.turn.done';
      chatId: EntityId;
      messageId: EntityId;
      usage: ChatUsage;
    };

/**
 * The chat's latest context reading, published after the server stored it
 * (231). Its own frame, not a turn frame: it describes the conversation, not
 * a part of any one turn, so it never enters the turn merge.
 */
export interface ChatContextFrame {
  type: 'chat.context';
  chatId: EntityId;
  context: SessionTranscriptContext;
}

export function isChatContextFrame(value: unknown): value is ChatContextFrame {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Record<string, unknown>;
  if (frame.type !== 'chat.context' || typeof frame.chatId !== 'string') return false;
  const context = frame.context as Record<string, unknown> | null | undefined;
  return (
    typeof context === 'object' &&
    context !== null &&
    (context.usedTokens === null || typeof context.usedTokens === 'number') &&
    (context.capacityTokens === null || typeof context.capacityTokens === 'number')
  );
}

export interface ChatModelOption {
  model: string;
  label: string;
  provider: string;
  agentTool: string;
  note?: string;
  /**
   * Reasoning-effort stops the model accepts, ascending. ABSENT means the
   * catalog entry predates effort capability data (a browser-added model, an
   * older node) and the effort dial renders disabled with that reason; EMPTY
   * means the model has one fixed level. Never invented client-side.
   */
  efforts?: readonly LaunchModelEffort[];
}

export interface ChatTeammateOption {
  id: EntityId;
  label: string;
  avatar?: string | null;
  /**
   * `team_members.mode`, projected by the node (ac_11). ABSENT ⇒ the node
   * does not project it and no filter may pretend to know; `null` ⇒ the row
   * has no role. Only `coordinator` / `coordinated-coordinator` are
   * coordinators.
   */
  mode?: TeamMemberMode | null;
  /** `team_members.permission_mode` — free text; the rail derives its default rung from it. */
  permissionMode?: string | null;
  /** The teammate's own model, when the node projects it. */
  model?: string | null;
}

/**
 * The new-thread composer's STARTING chips, chosen by a host before the first
 * message (the entity chat's settings card, design 01a0da4e §3.4). `projectId`
 * is a `projects.id`; `null` is scratch. Nothing is created from it — it only
 * decides what the composer shows until the viewer sends or edits.
 */
export interface NewChatSeed {
  teammateId?: EntityId | null;
  model?: string | null;
  mode?: ChatMode | null;
  projectId?: EntityId | null;
  /** Focus the message box once the composer is on screen. */
  focus?: boolean;
}

export interface ChatProjectOption {
  id: EntityId;
  name: string;
}

export interface ChatThreadConfig {
  teammateId: EntityId;
  teammateLabel: string;
  model: string;
  modelLabel: string;
  credentialSelection?: ChatCredentialSelection;
  credentialIntent?: ChatCredentialIntent;
  reasoningEffort?: LaunchModelEffort | null;
  configRevision?: number;
  runtime?: ChatRuntimeState;
  mode: ChatMode;
  /** The write-once directory binding. Absent on a port that predates 167. */
  workdirMode?: ChatWorkdirMode;
  projectId?: EntityId | null;
  /**
   * Whether THIS viewer may change the chat's model, as the server answered it
   * (`state.canSetModel`: 276's rule, evaluated under the viewer's claims).
   * ABSENT means unknown — a node older than the field — and must never lock:
   * read as "someone else's chat", it would lock every configurer out of their
   * own chat on every node that predates it.
   */
  canSetModel?: boolean;
}

/** The one bridge a chat is the target of (D25: one chat per bridge). */
export interface ChatBridgedFrom {
  bridgeId: EntityId;
  provider: BridgeProvider;
  conversation: string;
  status: BridgeStatus;
}

export interface ChatThreadSummary {
  /** The chat entity's id (176). It used to be the root message's. */
  rootId: EntityId;
  /**
   * The entity this conversation is ABOUT — the crafted `graph` row for a Craft
   * chat, `null` for a bare Home chat.
   *
   * RENAMED FROM `anchorId` (Wave 2). Since 176 it is the `about` EDGE, not
   * the message anchor: a chat is the anchor of its own transcript now, so the
   * context entity is a relation rather than the place the messages had to
   * live. Wave 1 kept the old name for one wave so the Craft picker's filter
   * did not move in the same change as the data model underneath it.
   *
   * `null` MEANS "NO SUBJECT", AND IT USED TO MEAN "ITSELF". Wave 1 folded an
   * absent subject to the chat's own id (`item.aboutId ?? item.chatId`), which
   * made every bare Home chat look like a chat about itself — harmless while
   * the only reader was an equality filter that never matched, and a lie the
   * moment a panel header draws the relation. It is null now.
   *
   * `listThreads` FILLS IT FROM THE SUMMARY (entity chat §3.6). Wave 1 paid
   * one `connections` call PER CHAT for this — a documented N+1 on the one read
   * that scales with the space. The server now batches each chat's subject
   * into its summary state (`state.about`), so the list carries it for free;
   * `readThread` still reads the edge for the ONE chat being opened.
   */
  aboutId: EntityId | null;
  /**
   * THE BRIDGE THIS CHAT IS THE TARGET OF (§4.5): the `bridged_to` edge's
   * source, read with the open thread like `aboutId`. Drawn as the header
   * chip *Bridged from WhatsApp · Infra*. Absent when no bridge targets it.
   */
  bridgedFrom?: ChatBridgedFrom;
  /**
   * The subject's kind and title, for the Chats list's "about ‹title›" chip.
   * Present only when the list read carried them (`state.about`); a port or a
   * server that predates §3.6 leaves it absent and the row draws no chip.
   */
  about?: { id: EntityId; kind: EntityKind; title: string } | null;
  /** Who started the chat, the only person who may change its model. Absent when the server names nobody. */
  startedBy?: ActorSummary;
  title: string;
  preview: string;
  updatedAt: string;
  replyCount: number;
  config: ChatThreadConfig;
  state: 'idle' | 'streaming' | 'stopped-continuable' | 'error';
  /** The runtime's own axis — only a live one is still updating `context`. */
  runtimeState?: 'cold' | 'live' | 'stopped';
  /** The latest stored context reading (231); null until measured. */
  context?: SessionTranscriptContext | null;
}

/**
 * A work session row for the merged Home column (R4, 2026-08-15: Home's left
 * column lists chat threads AND work sessions in one time-grouped list).
 *
 * COMPOSED BY THE HOST, not read here: `status` must come from the host's
 * liveness verdict composed with the stored record — `execution.liveness` is
 * the only authority for "live", a `running` record with no live process is
 * stale, and `idle` is a LEGAL LIVE STATE (an idle session is running, just
 * quiet). This module renders the words; it must not re-derive them.
 */
export interface ChatSessionRow {
  id: string;
  title: string;
  /** The host's composed word — rendered verbatim, never re-derived here. */
  statusWord: string;
  /** The kit's pill tone vocabulary, chosen by the host's projection. */
  tone: 'run' | 'wait' | 'block' | 'info' | 'idle' | 'brand';
  /** True only when the liveness verdict says a process exists right now. */
  live: boolean;
  /** e.g. `forge · sonnet-4-5` — whatever the host can truthfully compose. */
  detail?: string;
  updatedAt: string;
  /** Visible but not yours: listing has no owner gate; terminal attach does. */
  viewOnly?: boolean;
  /**
   * The workspace tile's badge sub-row, composed BY THE HOST from the same
   * components the tiles use (`SessionLaneLine` branch/worktree facts,
   * `LinkedPullRequestChips`, `TileCountBadges`) — one vocabulary, zero
   * re-derivation here. Rendered as a SIBLING of the row button because PR
   * chips carry real `<a>` links, which cannot nest inside a button.
   */
  badges?: ReactNode;
}

/**
 * A task row for Home's Tasks tab (task 01a006f8 D1/D11). Same contract as
 * `ChatSessionRow`: COMPOSED BY THE HOST — the status word and tone come from
 * the host's registry projection (`homeRowOf`), and the host owns ordering
 * (open-first, then recency — Q1's provisional scope). This module renders
 * rows in the order given and filters them client-side; it re-derives nothing.
 */
export interface ChatTaskRow {
  id: string;
  title: string;
  /** The host's composed word — rendered verbatim, never re-derived here. */
  statusWord: string;
  /** The kit's pill tone vocabulary, chosen by the host's projection. */
  tone: 'run' | 'wait' | 'block' | 'info' | 'idle' | 'brand';
  /** e.g. priority or assignee — whatever the host can truthfully compose. */
  detail?: string;
  updatedAt: string;
  /** Same contract as `ChatSessionRow.badges` — PR chips + entity counts. */
  badges?: ReactNode;
}

export interface ChatTurn {
  messageId: EntityId;
  role: 'user' | 'assistant';
  author: ActorSummary | null;
  createdAt: string;
  /** The ordinary durable message body. Rich assistant output may instead be in parts. */
  body: string;
  parts: ChatTurnPart[];
  /**
   * THE ENTITY THIS MESSAGE WAS AUTHORED FROM — the recorder-owned
   * `authored_from` edge's target (`FeedItem.sourceWorkSessionId`, which is
   * named for its first destination kind and carries whatever the edge points
   * at: since 176 that may be a work_session OR a chat).
   *
   * WHAT IT IS FOR: a chat is a routing target now, so a message in this
   * transcript may have been written by a work session reporting back or by
   * another chat — and neither is the person or the agent this conversation is
   * between. Those render as THIRD-PARTY bubbles with a chip naming the source,
   * and this is the only field that can tell them apart. `state.author` cannot:
   * a session's persona resolves to the same `team_member` summary the chat's
   * own agent has, and a chat author resolves to a bare `member`.
   *
   * THE CHAT'S OWN AGENT TURNS CARRY IT TOO, pointing at the chat itself —
   * `createAgentMessage` passes `p_source_chat_id = turn.chatId` so the SQL
   * self-guard fires and the chat is never handed its own output. So a reader
   * must compare against the chat's id rather than test for presence.
   *
   * OPTIONAL, like every other additive field here: `messages.list` does not
   * carry provenance, so a port that reads only that supplies none, and absent
   * renders exactly as today.
   */
  sourceEntityId?: EntityId | null;
  /**
   * Files carried on this message — the server's own `content.attachments`,
   * populated on every message read (`FileAttachment[]`, contract v1). The
   * write path staged and posted them all along; the transcript simply never
   * read them back, which is why an uploaded image was invisible on the one
   * surface that uploaded it.
   *
   * OPTIONAL, like every other additive field on this shape: a port that
   * predates this — or an optimistic turn built client-side before the server
   * echo — supplies none, and absent renders exactly as empty does. It is
   * never the marker for "this message has no files"; only a read is.
   */
  attachments?: readonly FileAttachment[];
  /** Server wire marker: this is a chat turn's agent message and the turn has
   *  not completed, so `body` is the claim placeholder, not content. */
  turnInFlight?: boolean;
  /**
   * THE BRIDGE THIS MESSAGE CROSSED (`MessageView.bridge`, §4.5): an inbound
   * one names its participant and trust, an outbound one carries the delivery
   * tick. Absent on a message no bridge touched, and on an optimistic turn.
   */
  bridge?: MessageBridgeView;
  /**
   * CLIENT-ONLY: this turn was painted on Send, before the server acked it. Its
   * `messageId` is `optimistic:<clientMutationId>` until the ack names the real
   * message, and the next snapshot that carries that message replaces it. Never
   * on the wire.
   */
  optimistic?: true;
  /**
   * WHY THE SERVER SAYS THIS TURN STOPPED, on a stored turn only: the live
   * error part stays `{code, message}` and names no cause. `provider_limit`: the
   * account is used up. `login_failed`: the login no longer works. Absent when it
   * was neither, or when the server does not know. The browser never reads a
   * cause out of a sentence.
   */
  stoppedBy?: ChatStopKind;
  /** With `restart`: when tm8 brought the agent back. */
  cameBackAt?: string;
  /** The provider's own words. One press away, never the headline. */
  stoppedSaid?: string;
  /** When the limit ends; absent when the provider gave no time. */
  limitEndsAt?: string;
}

/** `restart`: a restart of tm8 cut the answer. It is over at once, so nothing about it stands above the box. */
export type ChatStopKind = 'provider_limit' | 'login_failed' | 'restart';

/** The facts above, as they are read off a stored message. */
export type ChatStopFacts = Pick<ChatTurn, 'stoppedBy' | 'cameBackAt' | 'stoppedSaid' | 'limitEndsAt'>;

/** One chat as the server has it now (`ChatHomePort.readChatFacts`). */
export interface ChatFacts {
  /** False once the chat was deleted, or can no longer be read by this person. */
  exists: boolean;
  /** Its settings now, `canSetModel` (may this person change the model?) among them. */
  config?: Partial<Pick<ChatThreadConfig, 'model' | 'reasoningEffort' | 'credentialSelection' | 'credentialIntent' | 'configRevision' | 'canSetModel'>>;
}

export interface ChatThreadDetail {
  summary: ChatThreadSummary;
  /** Oldest first. A paging port holds only the newest page(s) here. */
  turns: ChatTurn[];
  /**
   * Where the next OLDER page starts (`readOlderTurns`); `null` once the first
   * turn of the chat is loaded. Absent from a port that reads a chat whole.
   */
  olderCursor?: string | null;
}

/** One older page of a chat, oldest first, and where the page before it starts. */
export interface ChatOlderTurns {
  turns: ChatTurn[];
  olderCursor: string | null;
}

/**
 * ONE input, and one call (176).
 *
 * This used to be two: `createRoot` posted a message, then `configure` bound a
 * chat_threads row to it. That shape existed because a chat WAS its root
 * message — there was nothing to create until something had been posted. A
 * chat is an entity now, so `chat.start` creates it and posts its opening turn
 * in one transaction, and the two-call dance (with its window in which a
 * message existed that was not yet a chat) has nothing left to express.
 */
export interface ChatCreateInput {
  /** The Coordinator's team (328): a turn field the server renders into the prompt, never body text. */
  team?: import('@tm8/contract').ChatTurnTeam;
  credentialSelection?: ChatCredentialSelection;
  reasoningEffort?: LaunchModelEffort | null;
  mcpSelections?: import("../mcp/port").McpSelection[];
  spaceId: SpaceId | string;
  /**
   * The entity this chat is ABOUT — the Craft blueprint, the task, whatever the
   * host opened it from. Written as an `about` edge.
   *
   * It replaces `anchorId`, and the rename is the point: a chat is the anchor
   * of its own transcript now, so the context entity is a relation rather than
   * the place the messages had to live. Bare Home passes none.
   */
  aboutId?: EntityId | null;
  body: string;
  teammateId: EntityId;
  model: string;
  mode: ChatMode;
  /**
   * Where the thread's changes land. Write-once on the server (167), which is
   * why the composer offers it only in the empty state. Absent ⇒ `scratch`.
   */
  workdirMode?: ChatWorkdirMode;
  projectId?: EntityId | null;
  /** Overrides the server's default title (the opening body, trimmed). */
  title?: string | null;
  clientMutationId: string;
  /**
   * Files staged on the composer, already uploaded — this carries their entity
   * ids onto the opening message (R4: chat surfaces stage chips). Optional
   * because a port older than the rich-input adoption simply never sends any,
   * and a message with none is the ordinary case.
   */
  attachmentIds?: EntityId[];
}

export interface ChatPostInput {
  /** The Coordinator's team (328): a turn field the server renders into the prompt, never body text. */
  team?: import('@tm8/contract').ChatTurnTeam;
  chatId: EntityId;
  body: string;
  clientMutationId: string;
  /** Same contract as `ChatCreateInput.attachmentIds` — every turn may carry files. */
  attachmentIds?: EntityId[];
  /**
   * THE MODE THIS ONE TURN RUNS UNDER, and the reason it is per-turn rather
   * than a second `setModel`-style write.
   *
   * The server has carried this since 153/154: `messages.requested_chat_mode`
   * is copied onto `chat_turns.mode` by the enqueue trigger, and the claim
   * resolves `coalesce(turn.mode, chat.chat_mode)` — so a turn names its own
   * mode and the chat's default covers the rest. `PostMessageInput.mode`
   * already accepts it on the wire; nothing in this UI was sending it.
   *
   * It needs NO relaunch, which is what separates it from the model: the
   * system prompt is deliberately mode-independent and carries a guide to
   * every mode (`chatSystemPrompt`, "input.chatMode is not read here"), each
   * turn's `[mode: x]` envelope line selects which one applies, and the tool
   * surface does not vary — `toolPermission` returns 'allow' for every mode,
   * so `exposedToolNames` is the identity filter. A mode states INTENT, not
   * permission.
   *
   * OMITTED means "the thread's default", and stays omitted unless the viewer
   * actually picks something, so `requested_chat_mode` stays NULL on a turn
   * nobody redirected.
   */
  mode?: ChatMode;
}

/**
 * MOVE AN OPEN CHAT ONTO ANOTHER MODEL (276).
 *
 * Deliberately NOT a field on `ChatPostInput`. The model is a property of the
 * CHAT, not of one message: a per-message field would make every turn a place
 * the model could silently differ, and would have to be re-sent identically on
 * every send to mean "no change". Sending the change once, when the human makes
 * it, is also what lets the rail show the current model without inspecting the
 * last message.
 */
export interface ChatSetModelInput {
  chatId: EntityId;
  /** A launch-catalog model id admitted by the server's adapter registry. */
  model: string;
  reasoningEffort?: LaunchModelEffort | null;
  credentialSelection?: ChatCredentialSelection;
  expectedConfigRevision?: number;
  clientMutationId?: string;
}

export interface ChatSetModelResult {
  model: string;
  /** Server-resolved from the model. Shown nowhere yet; kept so it cannot be invented. */
  provider: string;
  reasoningEffort?: LaunchModelEffort | null;
  credentialSelection?: ChatCredentialSelection;
  credentialIntent?: ChatCredentialIntent;
  configRevision?: number;
  appliesAt?: 'next_claim';
}

export interface ChatStartResult {
  chatId: EntityId;
  teammateId: EntityId;
  model: string;
  mode: ChatMode;
  /** The opening message `chat.start` stored — what the optimistic first turn
   *  is re-keyed to. Optional: a port that does not know it leaves the
   *  optimistic turn to the next snapshot. */
  messageId?: EntityId;
}

export interface ChatPostResult {
  messageId: EntityId;
}

export interface ChatHomePort {
  /** Non-null means the space-wide L2 read does not exist on this node yet. */
  threadListUnavailableReason?: string | null;
  listThreads(spaceId: SpaceId | string): Promise<readonly ChatThreadSummary[]>;
  /**
   * The chats whose `about` edge points at one entity — the ONE read that
   * replaces Wave 1's per-chat N+1.
   *
   * ASKED OF THE SUBJECT, NOT OF THE CHATS, and that is the whole saving: the
   * edge is chat → subject, so reading it from the subject's INCOMING side
   * answers for every chat at once. Wave 1 asked each chat what it was about
   * (one `connections` call per row, bounded only by the chat list) to serve a
   * single host — Craft's picker — that already knew which subject it cared
   * about.
   *
   * Returns ids rather than summaries: the caller already holds the rows from
   * `listThreads` and wants to FILTER them, and returning summaries here would
   * be a second source of truth about what exists — the thing `onThreadsChange`
   * exists to prevent.
   */
  chatIdsAbout(aboutId: EntityId): Promise<readonly EntityId[]>;
  readThread(chatId: EntityId): Promise<ChatThreadDetail>;
  /**
   * The page of turns before `cursor` (a `ChatThreadDetail.olderCursor`).
   * OPTIONAL: a port that reads a chat whole (fixtures) never hands out one.
   */
  readOlderTurns?(chatId: EntityId, cursor: string): Promise<ChatOlderTurns>;
  listTeammates(spaceId: SpaceId | string): Promise<readonly ChatTeammateOption[]>;
  /**
   * Projects this space can bind a chat to. OPTIONAL: a port without one
   * renders the project control disabled with that reason rather than an
   * empty menu that implies the space has no projects.
   */
  listProjects?(spaceId: SpaceId | string): Promise<readonly ChatProjectOption[]>;
  /**
   * `chat.start`. A non-null reason keeps the visible new-chat composer honest
   * while an older node has no start operation.
   */
  startThread: {
    unavailableReason: string | null;
    /** Creates the chat AND posts its opening turn. One call, one transaction. */
    create(input: ChatCreateInput): Promise<ChatStartResult>;
  };
  /** Every later turn is a messages.post ANCHORED on the chat. */
  postTurn(input: ChatPostInput): Promise<ChatPostResult>;
  /**
   * `chat.setModel` (276) — the only door that changes an existing chat's model.
   *
   * OPTIONAL for the same reason as `listProjects`: a port without one leaves the
   * model control locked with the reason it has always shown, which is the truth
   * on a node whose server has no such operation. The screen must therefore
   * check for it rather than assume it, and a stale port literal in a test keeps
   * working instead of crashing on a member it never declared.
   */
  credentialOptions?(spaceId: SpaceId | string, model?: string): Promise<readonly { id: string; label: string }[]>;
  setCredentials?(input: { chatId: EntityId; credentialSelection: ChatCredentialSelection; expectedConfigRevision?: number; clientMutationId?: string }): Promise<ChatCredentialSelection>;
  setModel?(input: ChatSetModelInput): Promise<ChatSetModelResult>;
  /**
   * One chat as the server has it now, past every cache. Asked after a change was
   * answered with "not found" (the chat is gone, it is somebody else's, or this
   * server has no such operation: one code for three things) and after one that was
   * never answered (it may have been stored). Rejects when the server cannot be asked.
   */
  readChatFacts?(chatId: EntityId): Promise<ChatFacts>;
  /**
   * True once this server is known to have no operation that changes a chat. A fact
   * about the server, so it holds for every chat in the window until a reload.
   */
  changesMissing?(): boolean;
  noteChangesMissing?(): void;
  /** Which makers' models this person can run here (`maker-logins.ts`). Absent ⇒ not known, and nothing is held back. */
  makerLogins?(spaceId: SpaceId | string): Promise<MakerLogins>;
  interrupt?(chatId: EntityId): Promise<void>;
  subscribe(listener: (frame: ChatTurnFrame) => void): () => void;
  /**
   * The live socket came back after dropping. Chat frames are NOT durable
   * events — nothing replays the deltas published while it was down — so the
   * screen re-reads the open thread on this. Absent on a port with no socket
   * (fixtures).
   */
  subscribeReconnect?(listener: () => void): () => void;
  /** Live context readings. Absent on a port with no live runtime (fixtures). */
  subscribeContext?(listener: (frame: ChatContextFrame) => void): () => void;
}

export function isChatTurnFrame(value: unknown): value is ChatTurnFrame {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Record<string, unknown>;
  if (frame.type === 'chat.turn.delta') {
    return (
      typeof frame.chatId === 'string' &&
      typeof frame.messageId === 'string' &&
      Number.isInteger(frame.seq) &&
      (frame.seq as number) >= 0 &&
      typeof frame.part === 'object' &&
      frame.part !== null &&
      TURN_ITEM_KINDS.has((frame.part as Record<string, unknown>).kind)
    );
  }
  if (frame.type === 'chat.turn.done') {
    return (
      typeof frame.chatId === 'string' &&
      typeof frame.messageId === 'string' &&
      typeof frame.usage === 'object' &&
      frame.usage !== null
    );
  }
  return false;
}

const TURN_ITEM_KINDS = new Set<unknown>([
  'thinking',
  'text',
  'tool_call',
  'tool_result',
  'usage',
  'error',
  'done',
]);
