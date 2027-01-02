import { createMcpPort } from '../../mcp/adapter';
import { createMcpTokensPort } from '../../settings-mcp-tokens/port';
import { createSavedLoginsPort } from '../../saved-logins/port';
import { createWorkBoardPort } from '../../agents-board/port';
import { createTelemetryPort } from '../../observability/port';
import { createTalkPort } from '../../observability/talk/port';
import { createToolPort } from '../../tools/adapter';
import { createLoopsClient } from '../../loops/api';
import { bridgesPortFromSeam, catalogServes, createBridgesClient } from '../../bridges/api';
import { createBridgePeoplePort } from '../../bridges/people';
import { loopFormSourcesOf } from '../../loops/sources';
/**
 * `createRealSeam()` — the HTTP + WS implementation of the co-owned Facade seam
 * (LLD §5–§6, §9). Drop-in interchangeable with `createFixtureSeam()`: both are
 * type-indistinguishable because both return contract DTOs verbatim (C-3).
 *
 * NOT EXPORTED FROM `../index.ts`, on purpose. This lane is PREPARE, NOT WIRE
 * (master ruling): the module compiles, is tested against mock transports, and
 * waits for the integration task. Nothing imports it yet.
 *
 * ZERO NETWORK BY CONSTRUCTION. `fetch` and the WebSocket factory are REQUIRED
 * options with no defaults — this file cannot reach a socket unless a caller
 * hands it one, so "the tests do not touch the node" is a property of the type
 * signature rather than a promise in a comment. The integration caller passes
 * `globalThis.fetch` and `browserWebSocketFactory(WebSocket)` explicitly, at
 * one visible call site.
 *
 * Assembly:
 *
 *     http.ts ──> ops.ts ──┬──> connection.ts  (events.poll fallback)
 *                          └──> liveness.ts    (execution.liveness cadence)
 *     socket.ts ─────────────> connection.ts   (the WS transport)
 *
 * and three wires between them, each of which exists because one module holds
 * knowledge another one needs:
 *
 *   1. http `onTransport` → connection `noteTransport` — the ONLY input that
 *      distinguishes `polling` from `offline` (LLD §6).
 *   2. connection `onEvent` → liveness `noteEvent` — a `work_session` upsert is
 *      a liveness cadence trigger (LLD §9).
 *   3. connection `onReconnect` → liveness `noteReconnect` — same.
 */
import { managedPortFromSeam } from '../../managed/port';
import {
  type CreateInviteInput,
  type InvitePreview,
  type InviteRedemption,
  type RedeemInviteInput,
  type SpaceInviteView,
  type UpdateMemberRoleInput,
  CollabError,
  bindPath,
  type ActivityItem,
  type AttentionRequestListQuery,
  type AttentionRequestPage,
  type CollectionQuery,
  type CollectionResult,
  type CommandResult,
  type EdgeView,
  type EntityDetail,
  type EntityFeedPage,
  type EntityId,
  type EntityKindDef,
  type EntitySummary,
  type GraphQuery,
  type GraphResult,
  type HandoffView,
  type MenuConfig,
  type MessageDeliveryView,
  type MessageView,
  type NotificationItem,
  type Page,
  type ProjectBranchTopology,
  type ProjectResource,
  type ContentionReport,
  type ProjectFileBlame,
  type ProjectFileHistory,
  type SessionCheckoutDiff,
  type SessionCheckouts,
  type SessionGitDiff,
  type SessionGitStatus,
  type SessionJournalPage,
  type SessionLaunchRecord,
  type SessionTranscriptPage,
  type SpaceId,
  type SpaceKindCounts,
  type SpaceSettingsView,
  type SpaceConfigsView,
  type AuthSessionsListResult,
  type ChatDefault,
  type ChatDefaultsView,
  type Workflow,
  type SpaceSummary,
} from '@tm8/contract';
import type { BranchTopologyOpts, ConnectionOpts, FeedOpts, FileBlameOpts, FileHistoryOpts, GitDiffOpts, IdentityView, JournalOpts, PageOpts, Seam, TranscriptOpts, Unsubscribe } from '../seam';
import { createHttpClient, type FetchLike, type SpaceSessionPort } from './http';
import { chatTurnFrameFromWire, type WireChatTurnFrame } from '../../chat-home/wire';
import { createOps } from './ops';
import { surfacePasteWarning } from '../../vault/paste-warning';
import {
  createConnectionManager,
  type ConnectionConfig,
  type ConnectionManager,
  type Timers,
} from './connection';
import { createCursorCache } from './cursor-cache';
import { createLivenessManager, type LivenessConfig } from './liveness';
import type { WebSocketFactory } from './socket';

export interface RealSeamOptions {
  /** Relative ('') by default — the vite dev server proxies /v2 to the node. */
  baseUrl?: string;
  /** REQUIRED. See the header: no default, so nothing here can reach the network alone. */
  fetch: FetchLike;
  /** REQUIRED, same reason. `browserWebSocketFactory(WebSocket)` in the browser. */
  webSocketFactory: WebSocketFactory;
  /**
   * Absolute `ws://`/`wss://` URL for `events.subscribe`. Derived from
   * `baseUrl`/`origin` when omitted — and it THROWS rather than guessing when
   * neither is absolute, because a silently-wrong socket URL fails as a
   * permanently-reconnecting `polling` state that looks like a flaky network.
   */
  wsUrl?: string;
  /** Page origin, used only to derive `wsUrl` when `baseUrl` is relative. */
  origin?: string;
  /**
   * The viewer's `tm8s_…` pass for THIS server, read per request. Absent ⇒ no
   * Authorization header; a loopback node may then resolve the auto-owner
   * (T-L7). Browser WebSockets authenticate independently with the Secure,
   * HttpOnly cookie and never receive this pass in their URL. Supplied by the
   * host from the per-server pass store for authenticated HTTP requests.
   */
  getAuthToken?: () => string | null;
  /** W3 pinned space sessions; see `HttpOptions.spaceSession`. */
  spaceSession?: SpaceSessionPort;
  timers?: Timers;
  now?: () => number;
  random?: () => number;
  connection?: Partial<ConnectionConfig>;
  liveness?: Partial<LivenessConfig>;
  newClientMutationId?: (prefix: string) => string;
  /** Non-fatal transport noise (malformed frames, failed polls, liveness reads). */
  onError?: (error: unknown, context: string) => void;
  /** Stable `node + viewer` namespace. Never include the auth token itself. */
  cursorScope?: string;
}

/**
 * Controls that exist only on the REAL implementation, mirroring the precedent
 * `FixtureSeam.fixtureControls` set. None of them widens the seam.
 */
export interface RealControls {
  /**
   * A `control.refused` naming a space. THE SEAM HAS NO ERROR CHANNEL for an
   * asynchronous refusal — `openSpace()` resolves once the frames are sent,
   * because the protocol has no positive ack to wait for (LLD §6 fact 1) — so a
   * refusal that arrives later lands here. Subscribe BEFORE calling
   * `openSpace()`. LLD §6: "a refused space must not look like a quiet one".
   *
   * FLAGGED to bridge-coordinator as a seam gap; seam.ts is locked (C-2) and
   * this lane does not edit it.
   */
  onSpaceRefused(cb: (spaceId: SpaceId, error: CollabError) => void): Unsubscribe;
  /** The node process restarted; every previously-live PTY is gone (LLD §9). */
  onNodeRestart(cb: (nodeBootId: string) => void): Unsubscribe;
  /** Drives the 30s slow liveness interval (LLD §9: "while any session surface is visible"). */
  setSessionSurfaceVisible(visible: boolean): void;
  /** High-water seq for a space. For assertions and diagnostics. */
  cursorOf(spaceId: SpaceId): number;
}

export interface RealSeam extends Seam {
  realControls: RealControls;
}

/** `http(s)://host` + the catalog's own WS path → `ws(s)://host/v2/ws`. */
export function deriveWsUrl(baseUrl: string, origin?: string): string {
  const path = bindPath('events.subscribe');
  const abs = /^https?:\/\//i.test(baseUrl) ? baseUrl : origin;
  if (abs === undefined || abs === '') {
    throw new CollabError(
      'invalid_input',
      'createRealSeam: wsUrl is required when baseUrl is relative and no origin was supplied',
    );
  }
  // 'https' → 'wss' falls out of this because the trailing 's' survives.
  return `${abs.replace(/\/$/, '')}${path}`.replace(/^http/i, 'ws');
}

export function createRealSeam(options: RealSeamOptions): RealSeam {
  const baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
  const onError = options.onError ?? (() => {});
  // Browser sockets authenticate with the Secure/HttpOnly session cookie.
  // Never copy the long-lived browser pass into a URL: URLs leak into proxy
  // access logs, browser history and diagnostics. HTTP still reads the pass
  // below while old sessions transition to the cookie-backed path.
  const wsUrl = options.wsUrl ?? deriveWsUrl(baseUrl, options.origin);
  const cursorCache = options.cursorScope ? createCursorCache(options.cursorScope) : null;
  const bootIds = new Map<SpaceId, string>();
  const preparedSpaces = new Set<SpaceId>();
  const invalidatedSpaces = new Set<SpaceId>();

  // Late-bound so http can signal transport reachability into a manager that
  // does not exist yet — the alternative is an extra setter on http, which
  // would let the wire be forgotten silently.
  let conn: ConnectionManager | null = null;

  const http = createHttpClient({
    baseUrl,
    fetch: options.fetch,
    onTransport: (reachable) => conn?.noteTransport(reachable),
    ...(options.getAuthToken ? { getAuthToken: options.getAuthToken } : {}),
    ...(options.spaceSession ? { spaceSession: options.spaceSession } : {}),
  });

  const ops = createOps(http, { newClientMutationId: options.newClientMutationId });

  const connection = createConnectionManager({
    wsUrl,
    webSocketFactory: options.webSocketFactory,
    poll: (spaceId, since, limit) => ops.pollEvents(spaceId, since, limit),
    timers: options.timers,
    now: options.now,
    random: options.random,
    config: options.connection,
    onCursor: (spaceId, cursor) => {
      const bootId = bootIds.get(spaceId);
      if (bootId) cursorCache?.schedule(bootId, spaceId, cursor);
    },
    onError,
  });
  conn = connection;

  const liveness = createLivenessManager({
    read: (spaceId) => ops.liveness(spaceId),
    timers: options.timers,
    now: options.now,
    config: options.liveness,
    onError,
  });

  // Wires 2 and 3 (see header).
  connection.onEvent((event) => liveness.noteEvent(event));
  connection.onReconnect(() => liveness.noteReconnect());
  // W3 F1: a space switch under enforce swaps the session cookie, and the
  // socket only ever speaks as the cookie it upgraded with.
  const stopCookieWatch = options.spaceSession?.onCookieChanged?.(() => connection.reconnect());

  const seam: RealSeam = {
    mcp: (spaceId) => createMcpPort(http, seam, spaceId),
    mcpTokens: () => createMcpTokensPort(http, seam),
    savedLogins: (spaceId) => createSavedLoginsPort(http, spaceId),
    telemetry: createTelemetryPort(http),
    talk: createTalkPort(http, (cb) => connection.onEvent(cb)),
    // -- lifecycle -----------------------------------------------------------

    /**
     * Resolves once the event cursor sits at the tail of the retained log, the
     * space is subscribed, and the liveness cadence has STARTED:
     *
     *  - the socket protocol has no positive ack, so there is nothing to await
     *    (a refusal arrives later, via `realControls.onSpaceRefused`);
     *  - `execution.liveness` has no catalog row and no server route yet (LLD
     *    §13 open item), so awaiting the first snapshot would make EVERY
     *    `openSpace()` reject against today's node. The read failing is
     *    reported through `onError` and leaves `statusOf` answering 'unknown',
     *    which is the honest state and exactly what R-UI-5 reserves it for.
     *
     * A space with a RECORDED refusal rejects immediately rather than
     * optimistically re-opening into silence.
     */
    async openSpace(spaceId: SpaceId): Promise<void> {
      const refusal = connection.refusalOf(spaceId);
      if (refusal !== undefined) throw refusal;
      // Historical events must never enter Zustand/React, so the space opens
      // at the tail of the retained log. `execution.liveness` carries that
      // tail (`eventHwm`) as of this boot, so ASK for it — this read is
      // awaited here anyway, and its `nodeBootId` is the very thing that makes
      // a seq meaningful. When the node cannot establish the mark, fall back
      // to scanning the poll cursor to its tail without dispatching payloads.
      const snapshot = await liveness.refresh(spaceId).catch(() => undefined);
      const previousBootId = bootIds.get(spaceId);
      const invalidated = invalidatedSpaces.delete(spaceId);
      const bootChanged = snapshot !== undefined
        && previousBootId !== undefined
        && previousBootId !== snapshot.nodeBootId;
      if (bootChanged || invalidated) {
        preparedSpaces.delete(spaceId);
        connection.closeSpace(spaceId);
        connection.clearCursor(spaceId);
      }
      if (snapshot) bootIds.set(spaceId, snapshot.nodeBootId);
      if (!preparedSpaces.has(spaceId)) {
        const persisted = !invalidated && snapshot
          ? cursorCache?.read(snapshot.nodeBootId, spaceId) ?? 0
          : 0;
        // A mark the node just answered IS the barrier — the walk exists only
        // to discover the same number the hard way, one 500-row page at a
        // time, and it discards every row it reads to get there. `null` (or an
        // older node's absent field) means the mark could not be established,
        // which is NOT zero: walk instead. Never seed from a null.
        const mark = snapshot?.eventHwm ?? null;
        const cursor = mark !== null
          ? connection.seedCursor(spaceId, Math.max(mark, persisted))
          : await connection.prepareSpace(spaceId, persisted);
        if (snapshot) cursorCache?.schedule(snapshot.nodeBootId, spaceId, cursor);
        preparedSpaces.add(spaceId);
      }
      connection.openSpace(spaceId);
      liveness.noteSpaceOpened(spaceId);
    },

    closeSpace(spaceId: SpaceId): void {
      connection.closeSpace(spaceId);
      liveness.noteSpaceClosed(spaceId);
    },

    invalidateSpaceBaseline(spaceId: SpaceId): void {
      invalidatedSpaces.add(spaceId);
      preparedSpaces.delete(spaceId);
      connection.closeSpace(spaceId);
      connection.clearCursor(spaceId);
      liveness.noteSpaceClosed(spaceId);
    },

    dispose(): void {
      stopCookieWatch?.();
      connection.dispose();
      liveness.dispose();
      cursorCache?.dispose();
      bootIds.clear();
      preparedSpaces.clear();
      invalidatedSpaces.clear();
    },

    // -- event stream & connection honesty -----------------------------------

    onEvent: (cb) => connection.onEvent(cb),
    // PR188 review F1: the node publishes payload-wrapped contract
    // MessageParts in its C3 frames; the chat-home render types are
    // flattened. Normalize at the seam boundary so every consumer sees ONE
    // shape — reading the wire shape through the render type yields
    // undefined in every field, silently.
    onChatTurn: (cb) =>
      connection.onChatTurn((frame) =>
        cb(chatTurnFrameFromWire(frame as unknown as WireChatTurnFrame))),
    onChatContext: (cb) => connection.onChatContext(cb),
    craftWorkspaces: {
      list: (spaceId) => ops.listCraftWorkspaces(spaceId as SpaceId),
      get: (spaceId, craftId) => ops.getCraftWorkspace(spaceId as SpaceId, craftId),
      command: (spaceId, craftId, input) => ops.commandCraftWorkspace(spaceId as SpaceId, craftId, input),
      onPush: (cb) => connection.onCraftWorkspacePush(cb),
    },
    voice: {
      pass: (roomId) => ops.voicePass(roomId),
      onRooms: (cb) => connection.onVoiceRooms(cb),
      talk: (roomId, input) => http.callPath(input ? 'POST' : 'GET', `/v2/voice/talk/${encodeURIComponent(roomId)}`, input ? { body: input } : {}),
    },
    workspaceBridge: {
      send: (frame) => connection.sendWorkspace(frame),
      onCommand: (cb) => connection.onWorkspaceCommand(cb),
      onOpen: (cb) => connection.onSocketOpen(cb),
      onSync: (cb) => connection.onWorkspaceSync(cb),
      isOpen: () => connection.getConnection().phase === 'live',
      onStatus: (cb) => connection.onConnection((state) => cb(state.phase === 'live')),
      manage: {
        list: (spaceId) => ops.listWorkspaces(spaceId as SpaceId),
        create: (spaceId, input) => ops.createWorkspace(spaceId as SpaceId, input),
        update: (spaceId, workspaceId, input) => ops.updateWorkspace(spaceId as SpaceId, workspaceId, input),
        reorder: (spaceId, workspaceId, before) => ops.reorderWorkspace(spaceId as SpaceId, workspaceId, before),
        remove: (spaceId, workspaceId, discard) => ops.deleteWorkspace(spaceId as SpaceId, workspaceId, discard),
        switch: (spaceId, workspaceId, expected) => ops.switchWorkspace(spaceId as SpaceId, workspaceId, expected),
        resolvePrompt: (spaceId, promptId, choice, discard) => ops.resolveWorkspacePrompt(spaceId as SpaceId, promptId, choice, discard),
      },
    },
    onConnection: (cb) => connection.onConnection(cb),
    getConnection: () => connection.getConnection(),
    onResync: (cb) => connection.onResync(cb),

    // -- reads ---------------------------------------------------------------

    identity: async (opts): Promise<IdentityView> => {
      const view = await ops.identity(opts);
      // W3: the mode tells the space-session port whether to pin up front.
      // Only seam.identity() feeds advertised(); an enterSpace before it
      // resolves falls back to learning enforce from the gate's 403.
      options.spaceSession?.advertised?.(view.spaceSessions);
      return view;
    },
    spaces: (): Promise<SpaceSummary[]> => ops.spaces(),
    spaceSettings: (spaceId: SpaceId): Promise<SpaceSettingsView> => ops.spaceSettings(spaceId),
    spaceConfigs: (spaceId: SpaceId): Promise<SpaceConfigsView> => ops.spaceConfigs(spaceId),
    authSessions: (spaceId: SpaceId | null): Promise<AuthSessionsListResult> => ops.authSessions(spaceId),
    bridgeLinks: () => ops.bridgeLinks(),
    chatDefaults: (spaceId: SpaceId): Promise<ChatDefaultsView> => ops.chatDefaults(spaceId),
    setChatDefaults: (spaceId: SpaceId, defaults: Record<string, ChatDefault | null>): Promise<ChatDefaultsView> =>
      ops.setChatDefaults(spaceId, defaults),
    stylePrefs: () => ops.stylePrefs(),
    setStylePrefs: (input) => ops.setStylePrefs(input),
    styleDefault: (spaceId: SpaceId) => ops.styleDefault(spaceId),
    style: (ref: string) => ops.style(ref),
    styles: (spaceId: SpaceId) => ops.styles(spaceId),
    personalStyles: () => ops.personalStyles(),
    pullStyle: (ref: string, title?: string) => ops.pullStyle(ref, title),
    createPersonalStyle: (input) => ops.createPersonalStyle(input),
    updatePersonalStyle: (id: string, input) => ops.updatePersonalStyle(id, input),
    deletePersonalStyle: (id: string, expectedVersion?: number) => ops.deletePersonalStyle(id, expectedVersion),
    pushStyle: (input) => ops.pushStyle(input),
    resolveStyleDoc: (doc) => ops.resolveStyleDoc(doc),
    styleVersions: (entityId: string, cursor?: string | null) => ops.styleVersions(entityId, cursor),
    workflows: (spaceId: SpaceId): Promise<Workflow[]> => ops.workflows(spaceId),
    previewInvite: (code: string): Promise<InvitePreview> => ops.previewInvite(code),
    counts: (spaceId: SpaceId): Promise<SpaceKindCounts> => ops.counts(spaceId),

    /**
     * LLD C-4, the ONE soft-fallback in the whole seam: `not_implemented` (501)
     * and `not_found` (404) both resolve `null` and are DELIBERATELY
     * indistinguishable — the UI substitutes its shipped versioned default menu
     * and neither case is a failure the user should see. Every other code
     * rejects like any other read.
     */
    async menu(spaceId: SpaceId): Promise<MenuConfig | null> {
      try {
        return await ops.menu(spaceId);
      } catch (err) {
        if (err instanceof CollabError && (err.code === 'not_implemented' || err.code === 'not_found')) {
          return null;
        }
        throw err;
      }
    },

    query: (input: CollectionQuery): Promise<CollectionResult> => ops.query(input),
    graph: (input: GraphQuery): Promise<GraphResult> => ops.graph(input),
    entityKinds: (spaceId: SpaceId): Promise<EntityKindDef[]> => ops.entityKinds(spaceId),
    projects: (spaceId: SpaceId): Promise<ProjectResource[]> => ops.projects(spaceId),
    projectBranches: (projectId: string, opts?: BranchTopologyOpts): Promise<ProjectBranchTopology> =>
      ops.projectBranches(projectId, opts),
    projectSetup: {
      directories: (path) => ops.projectDirectories(path),
      createSpace: (input) => ops.createSpace(input),
      createProject: (input) => ops.createProject(input),
      linkProject: (spaceId, input) => ops.linkProject(spaceId, input),
      listProjects: () => ops.projects(),
    },
    projectAdmin: {
      update: (projectId, input) => ops.updateProject(projectId, input),
    },
    spaceProjects: {
      directories: (spaceId, path) => ops.spaceProjectDirectories(spaceId, path),
      add: (spaceId, input) => ops.addSpaceProject(spaceId, input),
      clone: (spaceId, input) => ops.cloneSpaceProject(spaceId, input),
      cloneJob: (spaceId, jobId) => ops.spaceProjectCloneJob(spaceId, jobId),
    },
    github: {
      repos: () => ops.githubRepos(),
    },
    projectFiles: {
      list: (projectId, path) => ops.projectFiles(projectId, path),
      read: (projectId, path) => ops.readProjectFile(projectId, path),
      attach: (projectId, input) => ops.attachProjectFile(projectId, input),
      archiveHref: (projectId, path) => ops.projectArchiveHref(projectId, path),
    },
    // Seam Amendment 8: browser-originated folder import (R7 materialization).
    projectFolderUploads: {
      init: (spaceId, input) => ops.folderUploadInit(spaceId, input),
      complete: (folderUploadId, input) => ops.folderUploadComplete(folderUploadId, input),
      abort: (folderUploadId, input) => ops.folderUploadAbort(folderUploadId, input),
    },
    entity: (id: EntityId): Promise<EntityDetail> => ops.entity(id),
    // The session tile chip and panel banner read (FORMS-DESIGN §10). The
    // seam declares it optional, so a missing line here renders NOTHING,
    // silently — seam-real.test.ts pins that it is present.
    formsPendingForSessions: (input) => ops.formsPendingForSessions(input),
    children: (id: EntityId, opts?: PageOpts): Promise<Page<EntitySummary>> => ops.children(id, opts),
    connections: (id: EntityId, opts?: ConnectionOpts): Promise<Page<EdgeView>> => ops.connections(id, opts),
    activity: (id: EntityId, opts?: PageOpts): Promise<Page<ActivityItem>> => ops.activity(id, opts),
    messages: (anchorId: EntityId, opts?: PageOpts): Promise<Page<MessageView>> => ops.messages(anchorId, opts),
    home: (spaceId) => ops.home(spaceId),
    handoffs: (workSessionId: EntityId, opts?: PageOpts): Promise<Page<HandoffView>> =>
      ops.handoffs(workSessionId, opts),
    journal: (workSessionId: EntityId, opts?: JournalOpts): Promise<SessionJournalPage> =>
      ops.journal(workSessionId, opts),
    launch: (workSessionId: EntityId): Promise<SessionLaunchRecord> => ops.launch(workSessionId),
    transcript: (workSessionId: EntityId, opts?: TranscriptOpts): Promise<SessionTranscriptPage> =>
      ops.transcript(workSessionId, opts),
    transcriptFeed: connection.transcriptFeed,
    projectContention: (projectId: string): Promise<ContentionReport> => ops.projectContention(projectId),
    projectFileHistory: (projectId: string, path: string, opts?: FileHistoryOpts): Promise<ProjectFileHistory> =>
      ops.projectFileHistory(projectId, path, opts),
    projectFileBlame: (projectId: string, path: string, opts?: FileBlameOpts): Promise<ProjectFileBlame> =>
      ops.projectFileBlame(projectId, path, opts),
    gitStatus: (workSessionId: EntityId): Promise<SessionGitStatus> => ops.gitStatus(workSessionId),
    gitDiff: (workSessionId: EntityId, opts?: GitDiffOpts): Promise<SessionGitDiff> =>
      ops.gitDiff(workSessionId, opts),
    gitCheckouts: (workSessionId: EntityId): Promise<SessionCheckouts> => ops.gitCheckouts(workSessionId),
    gitCheckoutDiff: (
      workSessionId: EntityId,
      checkout: string,
      path: string,
      opts?: { maxBytes?: number },
    ): Promise<SessionCheckoutDiff> => ops.gitCheckoutDiff(workSessionId, checkout, path, opts),
    inbox: (opts?: PageOpts): Promise<Page<NotificationItem>> => ops.inbox(opts),
    attentionRequests: (input: AttentionRequestListQuery): Promise<AttentionRequestPage> =>
      ops.attentionRequests(input),
    feed: (id: EntityId, opts?: FeedOpts): Promise<EntityFeedPage> => ops.feed(id, opts),
    delivery: (messageId: EntityId): Promise<MessageDeliveryView> => ops.delivery(messageId),

    files: {
      uploadInit: (input) => ops.fileUploadInit(input),
      putBytes: (grant, bytes) => ops.fileUploadBytes(grant, bytes),
      complete: (uploadId, input) => ops.fileUploadComplete(uploadId, input),
      abort: (uploadId, input) => ops.fileUploadAbort(uploadId, input),
      downloadHref: (fileEntityId) => ops.fileDownloadHref(fileEntityId),
    },

    // -- commands ------------------------------------------------------------

    commands: {
      createEntity: (input) => ops.createEntity(input),
      createTask: (input) => ops.createTask(input),
      patchEntity: (id, input) => ops.patchEntity(id, input),
      setEntityHeader: (id, input) => ops.setEntityHeader(id, input),
      clearEntityHeader: (id, input) => ops.clearEntityHeader(id, input),
      resolvedHeader: (id) => ops.resolvedHeader(id),
      patchTask: (id, input) => ops.patchTask(id, input),
      moveEntity: (id, input) => ops.moveEntity(id, input),
      deleteEntity: (id, ctx) => ops.deleteEntity(id, ctx),
      restoreEntity: (id, ctx) => ops.restoreEntity(id, ctx),
      complete: (id, input) => ops.complete(id, input),
      work: (id, input) => ops.work(id, input),
      skills: ops.skills,
      jev: ops.jev,
      /* `launch.defaults` (I9) — what a launch loads per group. Without this
         line every launch surface on a real node read its defaults as
         unknown: the chips said "?" and nothing could be edited or attached. */
      launchDefaults: ops.launchDefaults,
      claudeConnectors: (spaceId, ask) => ops.claudeConnectors(spaceId, ask),
      workBoard: createWorkBoardPort(http, (cb) => connection.onEvent(cb)),
      forms: ops.forms,
      createEdge: (input) => ops.createEdge(input),
      deleteEdge: (edgeId, ctx) => ops.deleteEdge(edgeId, ctx),
      addToCollection: (collectionId, input) => ops.addToCollection(collectionId, input),
      removeFromCollection: (collectionId, entityId, ctx) =>
        ops.removeFromCollection(collectionId, entityId, ctx),
      recordCraftApproval: (craftId, input) => ops.recordCraftApproval(craftId, input),
      /* Secure Vault's paste guard may answer a warning that it removed secret-shaped text before
         storing the message; the sender has to see it (vault/paste-warning.ts). */
      postMessage: (input) => ops.postMessage(input).then(surfacePasteWarning),
      startChat: (input) => ops.startChat(input).then(surfacePasteWarning),
      setChatCredentials: (chatId, input) => ops.setChatCredentials(chatId, input),
      interruptChat: (chatId) => ops.interruptChat(chatId),
      setChatModel: (chatId, input) => ops.setChatModel(chatId, input),
      editMessage: (id, input): Promise<CommandResult> => ops.editMessage(id, input),
      react: (id, input) => ops.react(id, input),
      resolveAttention: (id, input) => ops.resolveAttention(id, input),
      updateAttentionRequest: (requestId, input) => ops.updateAttentionRequest(requestId, input),
      attentionV2: ops.attentionV2,
      updateProfile: (input) => ops.updateProfile(input),
      setMemberRole: (spaceId, memberId, input) => ops.setMemberRole(spaceId, memberId, input),
      leaveSpace: (spaceId) => ops.leaveSpace(spaceId),
      removeMember: (spaceId, memberId) => ops.removeMember(spaceId, memberId),
      createEntityKind: (spaceId, input) => ops.createEntityKind(spaceId, input),
      updateMenu: (spaceId, input) => ops.updateMenu(spaceId, input),
      updateSpace: (spaceId, input) => ops.updateSpace(spaceId, input),
      createInvite: (spaceId, input) => ops.createInvite(spaceId, input),
      // `ctx` defaults to `{}` rather than being forwarded as `undefined`: the
      // revoke body binds `RequiredCommandContextSchema`, so a missing body is
      // a 400 and an absent object is not the same as an empty one on the wire.
      revokeInvite: (spaceId, inviteId, ctx) => ops.revokeInvite(spaceId, inviteId, ctx ?? {}),
      revokeAuthSession: (sessionId) => ops.revokeAuthSession(sessionId),
      beginBridgeLink: (provider) => ops.beginBridgeLink(provider),
      revokeBridgeLink: (linkId) => ops.revokeBridgeLink(linkId),
      createTaskAxis: (spaceId, input) => ops.createTaskAxis(spaceId, input),
      updateTaskAxis: (spaceId, axisId, input) => ops.updateTaskAxis(spaceId, axisId, input),
      deleteTaskAxis: (spaceId, axisId, ctx) => ops.deleteTaskAxis(spaceId, axisId, ctx),
      upsertTaskWorkflow: (spaceId, input) => ops.upsertTaskWorkflow(spaceId, input),
      deleteTaskWorkflow: (spaceId, workflowId, ctx) => ops.deleteTaskWorkflow(spaceId, workflowId, ctx),
      redeemInvite: (input) => ops.redeemInvite(input),
      markRead: (notificationId) => ops.markRead(notificationId),
      /**
       * `lastReadAt` is intentionally NOT sent. `readMarks.upsert` binds
       * `RequiredCommandContextSchema` (`.strict()`) and the server stamps the
       * time itself inside `mark_read` — sending the client's clock would be a
       * 400, and honouring it would let a skewed client mark the future read.
       */
      markSeen: (entityId) => ops.markSeen(entityId),
      upsertReadMark: (anchorId, lastReadAt) => {
        void lastReadAt;
        return ops.upsertReadMark(anchorId);
      },
      previewArtifact: (id, input) => ops.previewArtifact(id, input),
      listArtifactRevisions: (id) => ops.listArtifactRevisions(id),
      exportArtifactRevision: (id, revisionNumber) => ops.exportArtifactRevision(id, revisionNumber),
      spawn: (input) => ops.spawn(input),
      startTerminal: (input) => ops.startTerminal(input),
      dispatch: (input) => ops.dispatch(input),
      prompt: (id, input) => ops.prompt(id, input),
      terminate: (id, input) => ops.terminate(id, input),
      completeSession: (id, input) => ops.completeSession(id, input),
      releaseClaim: (taskId, input) => ops.releaseClaim(taskId, input),
      shareSession: (id, input) => ops.shareSession(id, input),
      resume: (id, input) => ops.resume(id, input),
      gitCheckpoint: (id, input) => ops.gitCheckpoint(id, input),
      gitRollback: (id, input) => ops.gitRollback(id, input),
      gitCommit: (id, input) => ops.gitCommit(id, input),
      gitStage: (id, input) => ops.gitStage(id, input),
      gitMerge: (id, input) => ops.gitMerge(id, input),
      gitCherryPick: (id, input) => ops.gitCherryPick(id, input),
      gitBranch: (id, input) => ops.gitBranch(id, input),
      gitStash: (id, input) => ops.gitStash(id, input),
      mergePullRequest: (id, input) => ops.mergePullRequest(id, input),
      createContainer: (input) => ops.createContainer(input),
      containerLifecycle: (id, verb, input) => ops.containerLifecycle(id, verb, input),
      destroyContainer: (id, input) => ops.destroyContainer(id, input),
      startContainerTerminal: (id, input) => ops.startContainerTerminal(id, input),
      containerProviders: () => ops.containerProviders(),
    },

    nodeMetrics: () => ops.nodeMetrics(),

    // -- credentials ---------------------------------------------------------

    credentials: {
      status: () => ops.credentialsStatus(),
      disconnect: (provider) => ops.credentialsDisconnect(provider),
      startLogin: (spaceId, provider, spaceCredential) => ops.credentialsStartLogin(spaceId, provider, spaceCredential),
      finishLogin: (workSessionId) => ops.credentialsFinishLogin(workSessionId),
      serviceKeys: () => ops.credentialsServiceKeys(),
      saveServiceKey: (provider, apiKey) => ops.credentialsSaveServiceKey(provider, apiKey),
      removeServiceKey: (provider) => ops.credentialsRemoveServiceKey(provider),
      space: {
        list: (spaceId) => ops.spaceCredentialsList(spaceId),
        create: (spaceId, input) => ops.spaceCredentialsCreate(spaceId, input),
        rekey: (credentialId, secret) => ops.spaceCredentialsRekey(credentialId, secret),
        rename: (credentialId, label) => ops.spaceCredentialsRename(credentialId, label),
        setDefault: (credentialId) => ops.spaceCredentialsSetDefault(credentialId),
        remove: (credentialId) => ops.spaceCredentialsDelete(credentialId),
        policy: (spaceId) => ops.spaceCredentialsPolicy(spaceId),
        readiness: (spaceId) => ops.spaceCredentialsReadiness(spaceId),
        setPolicy: (spaceId, provider, allowedSources) =>
          ops.spaceCredentialsSetPolicy(spaceId, provider, allowedSources),
        setVisibility: (credentialId, visibility) => ops.spaceCredentialsSetVisibility(credentialId, visibility),
        share: (credentialId, granteeAccountId) => ops.spaceCredentialsShare(credentialId, granteeAccountId),
        unshare: (credentialId, granteeAccountId) => ops.spaceCredentialsUnshare(credentialId, granteeAccountId),
        shares: (credentialId) => ops.spaceCredentialsShares(credentialId),
        spaceDefaultConsent: (credentialId, allowed) => ops.spaceCredentialsDefaultConsent(credentialId, allowed),
        claim: (credentialId) => ops.spaceCredentialsClaim(credentialId),
        setMyDefault: (credentialId) => ops.spaceCredentialsSetMyDefault(credentialId),
        clearMyDefault: (spaceId, provider) => ops.spaceCredentialsClearMyDefault(spaceId, provider),
        usage: (credentialId) => ops.spaceCredentialsUsage(credentialId),
        addMine: (spaceId, provider, label) => ops.spaceCredentialsAddMine(spaceId, provider, label),
      },
      node: {
        status: () => ops.nodeCredentialsStatus(),
        setPolicy: (provider, allowNode) => ops.nodeCredentialsSetPolicy(provider, allowNode),
      },
    },

    // -- filesystem path grants (282) ----------------------------------------

    pathGrants: {
      list: (includeRevoked) => ops.nodePathGrantsList(includeRevoked),
      create: (accountId, rootPath, note) => ops.nodePathGrantsCreate(accountId, rootPath, note),
      revoke: (grantId) => ops.nodePathGrantsRevoke(grantId),
      accounts: () => ops.nodeAccountsList(),
      mine: () => ops.myPathGrants(),
    },

    comeBack: { read: () => ops.nodeComeBackGet(), set: (on) => ops.nodeComeBackSet(on) },

    // -- space links (W6) ----------------------------------------------------

    spaceLinks: {
      list: (spaceId) => ops.spaceLinksList(spaceId),
      add: (spaceId, targetSpaceId) => ops.spaceLinksAdd(spaceId, targetSpaceId),
      login: (linkId) => ops.spaceLinksMutate('spaceLinks.login', linkId),
      relogin: (linkId) => ops.spaceLinksMutate('spaceLinks.relogin', linkId),
      logout: (linkId) => ops.spaceLinksMutate('spaceLinks.logout', linkId),
      remove: (linkId) => ops.spaceLinksMutate('spaceLinks.remove', linkId),
      setSpawn: (linkId, allowSpawn, spawnBudget) => ops.spaceLinksSetSpawn(linkId, allowSpawn, spawnBudget),
      audit: (linkId) => ops.spaceLinksAudit(linkId),
      inbound: {
        list: (spaceId) => ops.spaceLinksInboundList(spaceId),
        audit: (spaceId, linkId) => ops.spaceLinksInboundAudit(spaceId, linkId),
        revoke: (spaceId, linkId) => ops.spaceLinksInboundMutate('spaceLinks.inbound.revoke', spaceId, linkId),
        restore: (spaceId, linkId) => ops.spaceLinksInboundMutate('spaceLinks.inbound.restore', spaceId, linkId),
      },
    },

    // -- remote servers (W8) --------------------------------------------------

    crossSpaceRefs: {
      list: (entityId) => ops.crossSpaceRefsList(entityId),
      remove: (entityId, refId) => ops.crossSpaceRefsRemove(entityId, refId),
    },
    servers: {
      get: (serverId) => ops.serversGet(serverId),
      probe: (serverId) => ops.serversProbe(serverId),
      remove: (serverId) => ops.serversRemove(serverId),
    },

    actions: {
      list: (contextEntityId) => ops.actionsList(contextEntityId),
    },

    // -- liveness ------------------------------------------------------------

    liveness: {
      refresh: (spaceId) => liveness.refresh(spaceId),
      onChange: (cb) => liveness.onChange(cb),
      statusOf: (session) => liveness.statusOf(session),
    },

    realControls: {
      onSpaceRefused: (cb) => connection.onSpaceRefused(cb),
      onNodeRestart: (cb) => liveness.onNodeRestart(cb),
      setSessionSurfaceVisible: (visible) => liveness.setVisible(visible),
      cursorOf: (spaceId) => connection.cursorOf(spaceId),
    },
  };

  // After construction: the port is a view over this seam's own nouns.
  /* Assigned AFTER construction, not inline with the rest of `commands`:
     `managedPortFromSeam` wraps this seam's own methods, so it needs the
     finished object. This therefore REQUIRES an unfrozen seam; freezing
     `seam` or `seam.commands` would break it here and nowhere else. */
  seam.commands.managed = managedPortFromSeam(seam);
  seam.commands.tools = createToolPort(http, seam);
  seam.commands.loops = createLoopsClient(http);
  seam.commands.bridges = {
    ...bridgesPortFromSeam(
      createBridgesClient(http), seam, catalogServes, (cb) => connection.onBridgeConnectionAuth(cb),
    ),
    people: createBridgePeoplePort(http),
    createInvite: (spaceId, input) => seam.commands.createInvite(spaceId, input),
  };
  seam.commands.loopForm = loopFormSourcesOf(seam);
  return seam;
}
