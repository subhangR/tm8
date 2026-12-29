import { chatCredentialProviderForModel, CollabError, type ActorSummary, type ChatCredentialIntent, type ChatRuntimeState, type LaunchModelEffort, type ChatCredentialSelection, type ChatMode, type ChatWorkdirMode, type CommandResult, type EntityId, type EntitySummary, type MessageBatchResult, type MessageView, type SessionTranscriptContext, type SpaceId } from '@tm8/contract';
import type { FixtureSeam, Seam } from '../data/seam';
import {
  CHAT_HOME_FIXTURE_THREAD,
  ENTITY_CHAT_THREADS,
} from './fixtures';
import { makerLogins } from './maker-logins';
import { sampleCase } from './sample-cases';
import { sampleChatPort } from './sample-chats';
import { turnPartFromMessagePart } from './wire';
import type {
  ChatBridgedFrom,
  ChatCreateInput,
  ChatHomePort,
  ChatStartResult,
  ChatStopFacts,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatTurnPart,
} from './types';

/**
 * The chat facts this port needs off a listed row.
 *
 * IT IS NO LONGER A BRIDGE-SUPPLIED SHAPE (176). Before the chat entity, this
 * came from `spaces.home`'s bespoke `chatThreads` projection, which existed
 * only because a chat had no kind to list by — so the host had to inject a
 * reader and the port had to survive its absence. A chat is an entity now, so
 * this is folded from an ordinary `EntitySummary` with `state.kind === 'chat'`,
 * the same read every other list in the product uses.
 */
interface ChatListItem {
  chatId: EntityId;
  aboutId: EntityId | null;
  /** The subject as the server projected it (`state.about`); absent when it did not. */
  about?: ChatThreadSummary['about'];
  teammateId: EntityId;
  model: string;
  credentialSelection?: ChatCredentialSelection;
  credentialIntent?: ChatCredentialIntent;
  reasoningEffort?: LaunchModelEffort | null;
  configRevision?: number;
  runtime?: ChatRuntimeState;
  mode: ChatMode;
  workdirMode: ChatWorkdirMode;
  projectId: EntityId | null;
  startedBy: ActorSummary;
  createdAt: string;
  lastTurnAt: string | null;
  title: string | null;
  turnCount: number;
  state: ChatThreadSummary['state'];
  runtimeState: NonNullable<ChatThreadSummary['runtimeState']>;
  context: SessionTranscriptContext | null;
  /** The server's per-viewer answer (`state.canSetModel`); absent when it gave none. */
  canSetModel?: boolean;
}

/**
 * Injection points still owned by the host. `listThreads` and `configureThread`
 * are GONE: both were workarounds for a chat that was not an entity, and both
 * are now ordinary seam calls. `readParts` stays as a test/override seam.
 */
export interface ChatHomeL2Bridge {
  readParts?(messageId: EntityId): Promise<readonly ChatTurnPart[]>;
}

function itemFromSummary(summary: EntitySummary, aboutId: EntityId | null): ChatListItem | null {
  if (summary.state?.kind !== 'chat') return null;
  const state = summary.state;
  return {
    chatId: summary.id,
    /* The server's subject when it projected one (§3.6); the caller's own
       answer otherwise — `startThread` knows what it just asked for. */
    aboutId: state.about?.id ?? aboutId,
    ...(state.about !== undefined ? { about: state.about } : {}),
    teammateId: state.teammateId,
    model: state.model,
    credentialSelection: state.credentialSelection,
    credentialIntent: state.credentialIntent,
    reasoningEffort: state.reasoningEffort,
    configRevision: state.configRevision,
    runtime: state.runtime,
    mode: state.mode,
    workdirMode: state.workdirMode,
    projectId: state.projectId,
    startedBy: summary.createdBy,
    createdAt: summary.createdAt,
    lastTurnAt: state.lastTurnAt,
    title: summary.title,
    turnCount: state.turnCount,
    // Only the QUEUE decides this word. `runtimeState` used to too — 'stopped'
    // read as "Stopped · continuable" — but since the harness runtime (332)
    // every settled turn closes its child and writes 'stopped', so every chat
    // that had ever answered opened as if someone had pressed Stop. Worse, that
    // state pinned the composer: another participant's turn streaming into the
    // chat was drawn as stopped, with no ■. A Stop the viewer pressed is still
    // drawn as stopped — the screen sets that itself, from the press.
    state: state.turnState === 'running' || state.turnState === 'queued' ? 'streaming' : 'idle',
    runtimeState: state.runtimeState,
    context: state.context ?? null,
    /* Copied only when the server answered. An absent answer stays absent all
       the way to the chip, which reads it as unknown and does not lock. */
    ...(state.canSetModel !== undefined ? { canSetModel: state.canSetModel } : {}),
  };
}

/**
 * Why the server says a turn stopped. The fields are not in the contract yet; a server
 * without them sends none, and the turn then says only that it stopped.
 */
function stopFactsOf(message: MessageView & Partial<Record<keyof ChatStopFacts, unknown>>): ChatStopFacts {
  const { stoppedBy, stoppedSaid, limitEndsAt, cameBackAt } = message;
  if (stoppedBy !== 'provider_limit' && stoppedBy !== 'login_failed' && stoppedBy !== 'restart') return {};
  return {
    stoppedBy,
    ...(typeof stoppedSaid === 'string' ? { stoppedSaid } : {}),
    ...(typeof limitEndsAt === 'string' ? { limitEndsAt } : {}),
    ...(typeof cameBackAt === 'string' ? { cameBackAt } : {}),
  };
}

/** What this person can run here, from the three reads that say so. One that fails leaves its makers unknown. */
const loginsOf = (seam: Seam): NonNullable<ChatHomePort['makerLogins']> => async (spaceId) => {
  const [mine, space, policy] = await Promise.allSettled([
    seam.credentials.status(),
    seam.credentials.space.readiness(spaceId as SpaceId),
    seam.credentials.space.policy(spaceId as SpaceId),
  ]);
  const known = <T,>(read: PromiseSettledResult<T>): T | null => (read.status === 'fulfilled' ? read.value : null);
  return makerLogins(known(mine), known(space), known(policy));
};

const samplePorts = new WeakMap<Seam, ChatHomePort>();

/** The demo thread, and the conversations behind the sample space's chat rows. */
export const SAMPLE_THREADS = [CHAT_HOME_FIXTURE_THREAD, ...ENTITY_CHAT_THREADS];

/** Servers without an operation that changes a chat, for as long as this window is open. */
const WITHOUT_CHANGES = new WeakSet<Seam>();

/** Messages per transcript page — the newest page on open, then each older page. */
export const CHAT_TRANSCRIPT_PAGE = 40;

export function createChatHomePortFromSeam(
  seam: Seam,
  bridge: ChatHomeL2Bridge = {},
): ChatHomePort {
  /*
   * THE FIXTURE APP'S CHATS. The demo thread plus the conversations behind the
   * entity fixtures' chat ROWS — without those, opening `ent-chat-launch` from
   * the Chats list or from a chip renders "This chat is not present in the
   * latest space-wide read", because the list and the transcript are served by
   * two different fixture datasets that did not know about each other.
   *
   * Supplied HERE rather than as the port factory's default: ~40 focused tests
   * construct that port with no arguments and depend on the cold-start
   * auto-open landing on the single demo thread.
   */
  if ('fixtureControls' in seam) {
    // One port for the sample space, as there is one server behind a real one: a chat begun in
    // one place is there in the next.
    const known = samplePorts.get(seam);
    if (known) return known;
    const port: ChatHomePort = {
      ...sampleChatPort(seam as FixtureSeam, SAMPLE_THREADS, sampleCase()),
      makerLogins: loginsOf(seam),
    };
    samplePorts.set(seam, port);
    return port;
  }

  const listCache = new Map<EntityId, ChatListItem>();
  const listSpaceCache = new Map<EntityId, SpaceId | string>();
  /** The last space this port listed — the self-heal refresh needs a scope. */
  let lastSpaceId: SpaceId | string | null = null;

  /**
   * Post-ship fix (2026-08-13, "This chat thread is not present in the latest
   * space-wide read" hit live): the cache is a COALESCER, not an authority.
   * A chat that exists on the server but missed the last list read — a
   * just-created one, a re-created port, another tab's new chat — must not make
   * the surface unreadable. On a miss, refresh ONCE and only then fail.
   */
  const resolveItem = async (chatId: EntityId): Promise<ChatListItem> => {
    const cached = listCache.get(chatId);
    if (cached) return cached;
    if (lastSpaceId !== null) {
      await listThreads(lastSpaceId);
      const refreshed = listCache.get(chatId);
      if (refreshed) return refreshed;
    }
    throw new Error('This chat is not present in the latest space-wide read.');
  };

  const listTeammates: ChatHomePort['listTeammates'] = async (spaceId) => {
    const result = await seam.query({
      spaceId,
      kinds: ['team_member'],
      sort: 'activityAt_desc',
      limit: 100,
    });
    return result.page.items.map((item) => {
      const state = item.state?.kind === 'team_member' ? item.state : null;
      return {
        id: item.id,
        label: item.title,
        avatar: null,
        // ADDITIVE (ac_11): absent on a node that does not project them, and
        // absent is passed through as absent so no filter pretends to know.
        ...(state && 'mode' in state ? { mode: state.mode ?? null } : {}),
        ...(state && 'permissionMode' in state ? { permissionMode: state.permissionMode ?? null } : {}),
        ...(state?.model ? { model: state.model } : {}),
      };
    });
  };

  const listProjects: NonNullable<ChatHomePort['listProjects']> = async (spaceId) => {
    const result = await seam.query({
      spaceId,
      kinds: ['project'],
      sort: 'activityAt_desc',
      limit: 100,
    });
    /* `projects.id`, NOT the project ENTITY's id (doc 15 B1). A chat binds to
       `public.projects(id)` (176: `chats.project_id references projects`), and
       `chat_start` resolves the directory by that id joined to
       `space_projects`. The entity id is a different uuid, so sending it made
       every project-bound chat fail with "project is not linked to this
       space". The listed row carries the real id as `state.projectId`; a row
       without one cannot be bound to and is not offered. */
    return result.page.items.flatMap((item) => (
      item.state?.kind === 'project' && item.state.projectId
        ? [{ id: item.state.projectId, name: item.title }]
        : []
    ));
  };

  /**
   * The `about` target of ONE chat — read when that chat is OPENED.
   *
   * Wave 1 read this for every row of every list (`aboutTargets`, one
   * `connections` call per chat) so that Craft's picker could filter by
   * subject. That was a documented N+1 on the one read whose count scales with
   * the space, and it is gone: the list now reads each chat's subject off its
   * summary (`state.about`, batched server-side — §3.6), `readThread` answers
   * for the chat actually on screen, and a host
   * that wants "the chats about X" asks X (see `chatIdsAbout`).
   *
   * A subject that cannot be read is not a reason to fail the thread.
   */
  const aboutTargetOf = async (chatId: EntityId): Promise<EntityId | null> => {
    try {
      const page = await seam.connections(chatId, {
        types: ['about'], direction: 'outgoing', limit: 1,
      });
      return page.items[0]?.target.id ?? null;
    } catch {
      return null;
    }
  };

  /**
   * The bridge whose target this chat is (§4.5): the incoming `bridged_to`
   * edge's source, which carries the bridge's facts in its summary state. A
   * node without bridges, or a bridge that cannot be read, is no chip.
   */
  const bridgedFromOf = async (chatId: EntityId): Promise<ChatBridgedFrom | null> => {
    try {
      const page = await seam.connections(chatId, {
        types: ['bridged_to'], direction: 'incoming', limit: 1,
      });
      const state = page.items[0]?.source.state;
      if (!state || state.kind !== 'bridge') return null;
      return {
        bridgeId: page.items[0]!.source.id,
        provider: state.provider,
        conversation: state.conversation.title,
        status: state.status,
      };
    } catch {
      return null;
    }
  };

  /**
   * A page of `messages.list` as turns, OLDEST FIRST (the order they render).
   *
   * WHICH MESSAGES WERE AUTHORED FROM SOMEWHERE ELSE rides each message
   * (`MessageView.sourceWorkSessionId`, the recorder-owned `authored_from`
   * edge). It used to come from an `entities.feed` read beside the transcript —
   * a second copy of every message and its parts, measured on the heaviest
   * WhatsApp-bridged chat at 1.1 MB and 3.8-5.2 s, slower than the transcript
   * itself — and it could only ever cover the newest page.
   */
  const turnsOf = (chatId: EntityId, messages: readonly MessageView[]) => Promise.all(
    messages.map(async (message) => ({
      messageId: message.id,
      /* THE CHAT'S OWN AGENT TURNS ARE NOT THIRD-PARTY. `createAgentMessage`
         posts them with `p_source_chat_id = the chat`, so their
         `authored_from` points here — dropping that case is what keeps the
         marker meaning "written from somewhere else". */
      ...(message.sourceWorkSessionId && message.sourceWorkSessionId !== chatId
        ? { sourceEntityId: message.sourceWorkSessionId }
        : {}),
      role: message.state.author?.isAgent ? 'assistant' as const : 'user' as const,
      author: message.state.author ?? message.createdBy ?? null,
      createdAt: message.createdAt,
      body: message.content.body,
      // F4/F1: the server already returns MessagePart[] on the message
      // view (MessageView.parts, L2's additive field), normalized through
      // wire.ts; a supplied readParts bridge stays as an override.
      parts: message.parts
        ? message.parts.map(turnPartFromMessagePart)
        : bridge.readParts ? [...await bridge.readParts(message.id)] : [],
      // The server has returned these on every message read all along
      // (`contentOf` → `content.attachments`); this adapter was the one
      // place that dropped them, so an uploaded image reached the agent
      // and the durable graph but never the transcript that sent it. `??
      // []` because a node older than the attachments slice omits the
      // field entirely, and an absent list is not a malformed message.
      attachments: message.content.attachments ?? [],
      ...(message.turnInFlight ? { turnInFlight: true } : {}),
      ...stopFactsOf(message),
      ...(message.bridge ? { bridge: message.bridge } : {}),
    })),
  );

  /**
   * ONE PAGE OF A CHAT, NEWEST FIRST ON THE WIRE — the way a messaging app
   * opens a conversation. A long WhatsApp-bridged chat used to be read
   * oldest-first at `limit: 100`: past 100 messages it showed the OLDEST
   * hundred and never the conversation's end, and every open (and every
   * re-read on a live frame) carried the whole history's tool output. The
   * cursor walks OLDER (`messages.list order=newest`), and the page is
   * reversed here so callers keep receiving turns oldest-first.
   */
  const readPage = async (chatId: EntityId, cursor?: string) => {
    const page = await seam.messages(chatId, {
      limit: CHAT_TRANSCRIPT_PAGE,
      order: 'newest',
      ...(cursor ? { cursor } : {}),
    });
    const messages = [...page.items].reverse();
    return { messages, olderCursor: page.nextCursor ?? null };
  };

  const chatIdsAbout: ChatHomePort['chatIdsAbout'] = async (aboutId) => {
    try {
      const page = await seam.connections(aboutId, {
        types: ['about'], direction: 'incoming', limit: 100,
      });
      /* The edge accepts every source kind, so the incoming side of `about` on
         a blueprint carries memories as well as chats. The caller intersects
         with its own chat list, and this returns the ids verbatim rather than
         second-guessing which of them is a chat — that is a question the list
         it will be intersected with already answers. */
      return page.items.map((edge) => edge.source.id);
    } catch {
      return [];
    }
  };

  const rememberItem = (incoming: ChatListItem): ChatListItem => {
    const cached = listCache.get(incoming.chatId);
    const item = cached && incoming.configRevision !== undefined && cached.configRevision !== undefined
      && cached.configRevision > incoming.configRevision
      ? { ...incoming, model: cached.model, credentialSelection: cached.credentialSelection,
          credentialIntent: cached.credentialIntent, reasoningEffort: cached.reasoningEffort,
          configRevision: cached.configRevision, runtime: cached.runtime }
      : incoming;
    listCache.set(item.chatId, item);
    return item;
  };

  const listThreads: ChatHomePort['listThreads'] = async (spaceId) => {
    lastSpaceId = spaceId;
    const [result, teammates] = await Promise.all([
      seam.query({ spaceId, kinds: ['chat'], sort: 'activityAt_desc', limit: 100 }),
      listTeammates(spaceId),
    ]);
    const labels = new Map(teammates.map((teammate) => [teammate.id, teammate.label]));
    const items = result.page.items
      /* The subject rides each summary's `state.about` (§3.6), batched by the
         server for the whole page — no read per row here. */
      .map((summary) => itemFromSummary(summary, null))
      .filter((item): item is ChatListItem => item !== null)
      .map(rememberItem);
    for (const item of items) {
      listSpaceCache.set(item.chatId, spaceId);
    }
    return items.map<ChatThreadSummary>((item) => ({
      rootId: item.chatId,
      aboutId: item.aboutId,
      ...(item.about !== undefined ? { about: item.about } : {}),
      startedBy: item.startedBy,
      title: item.title?.trim() || 'Conversation',
      preview: item.title?.trim() || 'Open to read this chat',
      updatedAt: item.lastTurnAt ?? item.createdAt,
      // Turns, not replies: a chat is flat, so there is no reply count to give.
      // Each turn is one human message, which is the number this row meant.
      replyCount: item.turnCount,
      config: {
        teammateId: item.teammateId,
        teammateLabel: labels.get(item.teammateId) ?? 'Agent teammate',
        model: item.model,
        modelLabel: item.model,
        credentialSelection: item.credentialSelection,
        credentialIntent: item.credentialIntent,
        reasoningEffort: item.reasoningEffort,
        configRevision: item.configRevision,
        runtime: item.runtime,
        mode: item.mode,
        workdirMode: item.workdirMode,
        projectId: item.projectId,
        ...(item.canSetModel !== undefined ? { canSetModel: item.canSetModel } : {}),
      },
      state: item.state,
      runtimeState: item.runtimeState,
      context: item.context,
    }));
  };

  return {
    // The space-wide read is `entities.list kind=chat` — an ordinary list every
    // node that has the chat kind serves. There is nothing left to be
    // unavailable, so this is unconditionally null.
    threadListUnavailableReason: null,
    listThreads,
    chatIdsAbout,
    listTeammates,
    listProjects,
    makerLogins: loginsOf(seam),
    async readThread(chatId) {
      const item = await resolveItem(chatId);
      // FLAT (176 §1.3). Every message of a chat is anchored ON the chat with
      // no thread root, so this is one ordinary anchor read — no root detail to
      // fetch separately, and no `{ rootMessageId }` scope to pass. The
      // user->agent pairing that threading used to express lives in chat_turns.
      const [page, teammates, aboutId, bridgedFrom] = await Promise.all([
        readPage(chatId),
        listTeammates(listSpaceCache.get(chatId) ?? lastSpaceId ?? ''),
        aboutTargetOf(chatId),
        bridgedFromOf(chatId),
      ]);
      const teammateLabel = teammates.find((teammate) => teammate.id === item.teammateId)?.label
        ?? 'Agent teammate';
      const messages = page.messages;
      const turns = await turnsOf(chatId, messages);
      return {
        summary: {
          rootId: item.chatId,
          aboutId,
          ...(bridgedFrom ? { bridgedFrom } : {}),
          startedBy: item.startedBy,
          title: item.title?.trim() || 'Conversation',
          // An in-flight turn's body is the claim placeholder ('Agent turn in
          // progress.'), not content — preview the last settled message instead.
          preview: [...messages].reverse().find((message) => !message.turnInFlight)?.content.body
            || 'No text response',
          updatedAt: item.lastTurnAt ?? item.createdAt,
          replyCount: item.turnCount,
          config: {
            teammateId: item.teammateId,
            teammateLabel,
            model: item.model,
            modelLabel: item.model,
            credentialSelection: item.credentialSelection,
            credentialIntent: item.credentialIntent,
            reasoningEffort: item.reasoningEffort,
            configRevision: item.configRevision,
            runtime: item.runtime,
            mode: item.mode,
            workdirMode: item.workdirMode,
            projectId: item.projectId,
            ...(item.canSetModel !== undefined ? { canSetModel: item.canSetModel } : {}),
          },
          /* THIS READ'S OWN EVIDENCE BEATS THE CACHE. A claimed turn's marker is
             the server saying, as of this read, that a turn is running — the
             cached list row can predate the claim. */
          state: messages.some((message) => message.turnInFlight) && item.state !== 'stopped-continuable'
            ? 'streaming'
            : item.state,
          runtimeState: item.runtimeState,
          context: item.context,
        },
        turns,
        olderCursor: page.olderCursor,
      } satisfies ChatThreadDetail;
    },
    async readOlderTurns(chatId, cursor) {
      const page = await readPage(chatId, cursor);
      return { turns: await turnsOf(chatId, page.messages), olderCursor: page.olderCursor };
    },
    startThread: {
      unavailableReason: null,
      async create(input: ChatCreateInput): Promise<ChatStartResult> {
        const result = await seam.commands.startChat({
          clientMutationId: input.clientMutationId,
          spaceId: input.spaceId as SpaceId,
          teammateId: input.teammateId,
          model: input.model,
          ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
          ...(input.credentialSelection ? { credentialSelection: input.credentialSelection } : {}),
          mode: input.mode,
          // The rail's project control (write-once, empty state only). A
          // composer that offers none still sends `scratch` explicitly.
          workdirMode: input.workdirMode ?? 'scratch',
          ...(input.workdirMode === 'project' && input.projectId ? { projectId: input.projectId } : {}),
          body: input.body,
          ...(input.mcpSelections !== undefined ? { mcpSelections: input.mcpSelections } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.aboutId ? { aboutId: input.aboutId } : {}),
          ...(input.team ? { team: input.team } : {}),
          /* Omitted rather than sent empty: the server validates the array when
             it is present, and an empty one is a claim about files nobody
             staged. */
          ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
        });
        const item = itemFromSummary(result.chat, input.aboutId ?? null);
        // Seed the cache from what THIS port just wrote, so the immediate
        // create -> read -> post sequence never races the next list read.
        if (item) {
          rememberItem(item);
          listSpaceCache.set(item.chatId, input.spaceId);
        }
        lastSpaceId = input.spaceId;
        return {
          chatId: result.chat.id,
          teammateId: input.teammateId,
          model: input.model,
          mode: input.mode,
          // The opening message: the screen re-keys its optimistic first turn
          // to it, so the snapshot's copy replaces it instead of doubling it.
          ...(result.messageId ? { messageId: result.messageId } : {}),
        };
      },
    },
    async postTurn(input) {
      // ANCHORED ON THE CHAT, and with no parent. That is the whole re-key: a
      // turn used to be a threaded reply under the root message because the
      // root message WAS the chat. Now the chat is the anchor, the server's
      // batch RPC sees a chat anchor and queues the turn, and it does so for
      // whoever wrote it — a human here, a work session or another chat
      // elsewhere.
      const result = await seam.commands.postMessage({
        clientMutationId: input.clientMutationId,
        anchorIds: [input.chatId],
        body: input.body,
        ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
        // Per-turn mode (153/154), and ONLY when the viewer picked one. The
        // server stamps it on the message, the enqueue trigger copies it to
        // chat_turns.mode, and the claim reads coalesce(turn.mode,
        // chat.chat_mode) — so omitting it is how "use the thread's default"
        // is said, and sending shownMode unconditionally would instead write a
        // requested_chat_mode onto every turn nobody redirected.
        ...(input.mode ? { mode: input.mode } : {}),
        // 328: the Coordinator's team, only when it is not the default.
        ...(input.team ? { team: input.team } : {}),
      });
      return { messageId: messageIdFrom(result) };
    },
    async credentialOptions(spaceId, model) {
      const provider = model ? chatCredentialProviderForModel(model) : 'anthropic';
      if (provider !== 'anthropic' && provider !== 'openai') return [];
      const [listed, identity] = await Promise.all([
        seam.credentials.space.list(spaceId as SpaceId), seam.identity(),
      ]);
      return listed.credentials.filter(row => row.provider === provider && row.status === 'active'
        && (row.ownerAccountId === null || row.visibility === 'public'
          || row.ownerAccountId === identity.accountId || row.sharedWithMe))
        .map(row => ({ id: row.id, label: row.label }));
    },
    /* The ■ / Esc. Before `chat.interrupt` existed this port had no `interrupt`,
       so the composer drew Stop disabled on every real node. */
    async interrupt(chatId) {
      await seam.commands.interruptChat(chatId);
    },
    async setCredentials(input) {
      const cachedBefore = listCache.get(input.chatId);
      const revision = input.expectedConfigRevision ?? cachedBefore?.configRevision;
      const result = await seam.commands.setChatCredentials(input.chatId, {
        credentialSelection: input.credentialSelection,
        ...(revision !== undefined ? { expectedConfigRevision: revision } : {}),
        ...(input.clientMutationId ? { clientMutationId: input.clientMutationId } : {}),
      });
      const cached = listCache.get(input.chatId);
      if (cached && (result.configRevision === undefined || (cached.configRevision ?? 0) <= result.configRevision)) {
        listCache.set(input.chatId, { ...cached, credentialSelection: result.credentialSelection,
          ...(result.credentialIntent ? { credentialIntent: result.credentialIntent } : {}),
          ...(result.configRevision !== undefined ? { configRevision: result.configRevision } : {}) });
      }
      return result.credentialSelection;
    },
    async readChatFacts(chatId) {
      let detail;
      try {
        detail = await seam.entity(chatId);
      } catch (error) {
        // Gone, or no longer this person's to read. Anything else is no answer at all.
        if (error instanceof CollabError && error.code === 'not_found') return { exists: false };
        throw error;
      }
      const item = detail.deletedAt ? null : itemFromSummary(detail, null);
      if (!item) return { exists: false };
      // The rows of the list are newer than this chat's title at most; its settings are read here.
      const kept = listCache.get(chatId);
      if (kept) rememberItem({ ...kept, ...settingsOf(item) });
      return { exists: true, config: settingsOf(item) };
    },
    changesMissing: () => WITHOUT_CHANGES.has(seam),
    noteChangesMissing: () => { WITHOUT_CHANGES.add(seam); },
    async setModel(input) {
      const cachedBefore = listCache.get(input.chatId);
      const revision = input.expectedConfigRevision ?? cachedBefore?.configRevision;
      const result = await seam.commands.setChatModel(input.chatId, {
        model: input.model,
        ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
        ...(input.credentialSelection ? { credentialSelection: input.credentialSelection } : {}),
        ...(revision !== undefined ? { expectedConfigRevision: revision } : {}),
        ...(input.clientMutationId ? { clientMutationId: input.clientMutationId } : {}),
      });
      /* THE CACHE FOLLOWS THE WRITE, for the same reason `create` seeds it:
         `readThread` takes a chat's config from `listCache`, and nothing
         refreshes it between list reads — so switching model and immediately
         reopening the chat would draw the OLD model and look like the switch had
         been dropped. The next list read still overrides this with the server's
         own answer. */
      const cached = listCache.get(input.chatId);
      if (cached && (result.configRevision === undefined || (cached.configRevision ?? 0) <= result.configRevision)) {
        listCache.set(input.chatId, { ...cached, model: result.model,
          ...(result.reasoningEffort !== undefined ? { reasoningEffort: result.reasoningEffort } : {}),
          ...(result.credentialSelection ? { credentialSelection: result.credentialSelection } : {}),
          ...(result.credentialIntent ? { credentialIntent: result.credentialIntent } : {}),
          ...(result.configRevision !== undefined ? { configRevision: result.configRevision } : {}) });
      }
      return result;
    },
    subscribe(listener) {
      return seam.onChatTurn((frame) => {
        /* THE CACHE FOLLOWS THE STREAM. `readThread` takes a chat's state from
           `listCache`, and nothing refreshed it between list reads — so after a
           turn finished, opening that chat again (a switch away and back)
           re-read it as `streaming`: the Stop button came back for an agent
           that was idle, and nothing would ever settle it, because the done had
           already gone by. A delta says the chat is running; a done says it
           is not. The server's own state wins again on the next list read. */
        const cached = listCache.get(frame.chatId);
        if (cached) {
          const state = frame.type === 'chat.turn.delta'
            ? 'streaming'
            : cached.state === 'stopped-continuable' ? 'stopped-continuable' : 'idle';
          if (cached.state !== state) listCache.set(frame.chatId, { ...cached, state });
        }
        listener(frame);
      });
    },
    subscribeReconnect(listener) {
      /* A RECONNECT, NOT A FIRST CONNECT: only a socket that was live, dropped
         and came back has lost frames. The first `live` after boot has lost
         nothing — the opening read happens after it anyway. */
      let wasLive = seam.getConnection?.().phase === 'live';
      let dropped = false;
      return seam.onConnection?.((state) => {
        if (state.phase !== 'live') {
          if (wasLive) dropped = true;
          return;
        }
        wasLive = true;
        if (!dropped) return;
        dropped = false;
        listener();
      }) ?? (() => undefined);
    },
    subscribeContext(listener) {
      return seam.onChatContext?.(listener) ?? (() => undefined);
    },
  };
}

/** What a chat runs on, as far as the server said it. */
function settingsOf(item: ChatListItem) {
  return {
    model: item.model,
    ...(item.reasoningEffort !== undefined ? { reasoningEffort: item.reasoningEffort } : {}),
    ...(item.credentialSelection !== undefined ? { credentialSelection: item.credentialSelection } : {}),
    ...(item.credentialIntent !== undefined ? { credentialIntent: item.credentialIntent } : {}),
    ...(item.configRevision !== undefined ? { configRevision: item.configRevision } : {}),
    ...(item.canSetModel !== undefined ? { canSetModel: item.canSetModel } : {}),
  };
}

function messageIdFrom(result: CommandResult | MessageBatchResult): EntityId {
  if ('messages' in result) {
    if (result.messages[0]) return result.messages[0].id;
    throw new Error('messages.post returned an empty message batch.');
  }
  if (result.entity?.kind === 'message') return result.entity.id;
  const message = result.patches.find((patch) => patch.kind === 'message');
  if (message) return message.id;
  throw new Error('messages.post stored no message in its result.');
}

export type { MessageView };
