import type { FormsPendingForSessionsResult } from '@tm8/contract';
import type { SkillPort } from '../skills/port';
import type { ManagedPort } from '../managed/port';
import type { JevPort } from '../jev/port';
import type { ClaudeConnectorsView } from '@tm8/contract';
import type { LaunchDefaultsPort } from '../launch-selection/port';
import type { FormsOps } from '../forms/ops-port';
import type { FixtureJevScenario } from './fixtures/jev-fixture';
import type { LaunchSuggestInput, SpaceSessionsMode } from '@tm8/contract';
/**
 * THE FACADE SEAM — the typed interface the UI consumes for everything between
 * the server's HTTP/WS surface and the UI's stores.
 *
 * CO-OWNED (LLD C-2): bridge-coordinator + fe-coordinator, dual-consensus change
 * control. This file was stamped under the dual-consensus LLD review of
 * 2026-07-28 (see ./LLD.md, status header). Changes here require re-consensus
 * from BOTH owners — do not edit casually.
 *
 * Amendment 1 (2026-07-28, C-2 re-consensus [bridge->FE 1]/[fe->bridge 1]):
 * liveness.statusOf param widened WorkStatus → WorkStatus | WorkSessionStatus —
 * the task vocabulary cannot express the session 'running' literal the R-UI-5
 * predicate compares against. Additive, zero caller churn.
 * Recorded seam-scope ruling (same exchange): handoffs.send and
 * spaces.menu.update originally stayed OUT until their phase. Space admin
 * now exposes optional updateMenu and createEntityKind commands backed by
 * existing contract operations; handoffs.send remains outside this scope.
 *
 * Amendment 2 (2026-07-31, artifacts preview): commands gains
 * `previewArtifact` — the user RATIFIED the two decisions that gated artifact
 * preview execution (second origin + accepted iframe residual,
 * TM8-ARTIFACTS-DESIGN §9/§12.1), so the Run button stops being inert and
 * needs its one command. Additive, zero caller churn; contract types
 * verbatim like every other command.
 *
 * Amendment 3 (2026-08-01, attachments): `files` gains `downloadHref` — a
 * synchronous URL builder for the contract-v1 `files.download` route. It is the
 * one seam member that answers a URL rather than a DTO, because that route
 * answers RAW BYTES and a browser reaches bytes through `href`/`src`, not
 * through a DTO. Additive, zero caller churn; it closes the SEAM GAP recorded
 * at `files/reasons.ts:DOWNLOAD_UNAVAILABLE`.
 *
 * Amendment 4 (2026-08-01, identity display): `IdentityView` gains `globalId`
 * — migration 067 landed the column and `identity.get` returns it — and
 * `commands` gains `updateProfile`, the contract's `identity.profile.update`
 * (`POST /v2/identity/profile`, catalog v1). Both contract-shaped and
 * additive, zero caller churn. `globalId` is DISPLAY ONLY (Identity v2
 * invariant I6): it is a claim the hosting server makes, never an
 * authorization input — nothing in the UI may gate on it. Filed by the
 * identity-display lane for dual re-consensus recording.
 *
 * Amendment 5 (2026-08-04, connected project folders): a new optional
 * `projectFiles` group — `list` and `attach`, the contract's
 * `projects.files.list` / `projects.files.attach`. Optional for the same reason
 * `projectSetup` is: a fixture seam has no filesystem. It does NOT replace
 * `files`; the two describe different byte sources, a browser upload and a
 * node-local read, and only the node can perform the second because a browser
 * file input never learns an absolute path. Additive, zero caller churn.
 *
 * Amendment 6 (2026-08-09, edges): commands gain `createEdge`/`deleteEdge` —
 * the generic `edges.create`/`edges.delete` catalog rows. Reached by the
 * assignment and attachment features at once; one amendment, not two (see the
 * op's own note below).
 *
 * Amendment 7 (2026-08-09, branch topology): reads gain `projectBranches` —
 * the contract's `projects.branches.list` (`GET /v2/projects/:projectId/branches`,
 * catalog v1). A READ over a linked project's working directory: local
 * branches with ahead/behind vs the default branch, stale and merged flags.
 * Contract-shaped (`ProjectBranchTopology` verbatim) and additive, zero
 * caller churn. Filed by the branch-topology-ui lane for dual re-consensus
 * recording alongside the catalog row it consumes (PR #74).
 *
 * Amendment 8 (2026-08-09, Tier 1 file reads): reads gain `projectFileHistory`
 * and `projectFileBlame` — the contract's `projects.file.history` and
 * `projects.file.blame` (GET /v2/projects/:projectId/file-history|blame,
 * catalog v1). READS over one path in a linked project's working directory:
 * revisions (rename-following, optional selected-revision patch via
 * `diffOid`) and working-tree blame hunks, each joined to the `authored_from`
 * session provenance — `session: null` means NO tm8 session recorded, and the
 * UI must say so rather than guess. Contract-shaped and additive, zero caller
 * churn. Filed by the tier1-file-history-blame lane for dual re-consensus
 * recording alongside the catalog rows it consumes.
 *
 * Amendment 9 (2026-08-09, Tier 2 completion): commands gain
 * `gitCherryPick` / `gitBranch` / `gitStash` — the contract's
 * `execution.gitCherryPick|gitBranch|gitStash` (POST, catalog v1), and
 * `SessionGitStatus` gains the additive optional `stashes` list the server
 * now returns. Same conflict law as `gitMerge`: a conflict RESOLVES with
 * `status:'conflict'` + the conflicted paths, worktree restored clean
 * (verified server-side); the destructive gates (unmerged branch delete,
 * stash drop) refuse without `force`. Additive, zero caller churn. Filed by
 * the tier2-completion lane for dual re-consensus recording alongside the
 * three catalog rows it consumes.
 *
 * Amendment 13 (2026-09-25, selection headers): commands gain
 * `setEntityHeader` / `clearEntityHeader` — the contract's
 * `entities.header.set|clear` (PUT|DELETE /v2/entities/:id/header, catalog
 * v1), so a person can write the header the CLI already could (I9a).
 * Contract-shaped and additive, zero caller churn.
 *
 * Amendment 14 (2026-09-25, derived header preview): commands gain
 * `resolvedHeader` — `entities.get?header=resolved`, a READ placed in
 * `commands` on Amendment 12's precedent (see the member's note). Additive.
 *
 * Two implementations, drop-in interchangeable (LLD §10):
 *   - createFixtureSeam()  — backed by the shared fixture dataset (LLD C-5)
 *   - createRealSeam()     — HTTP + WS against the tm8 node (LLD §5–§6)
 *
 * Everything here is contract-shaped: reads return `@tm8/contract` DTOs
 * verbatim (LLD C-3) so the two implementations are type-indistinguishable.
 * Failures reject with the contract's own `CollabError` — there is no second
 * error vocabulary. The single soft-fallback exception is `menu()` (LLD C-4).
 *
 * NOT behind this seam (R9): the PTY terminal byte stream. The terminal
 * transport is transplanted verbatim by FE and shares `/v2/ws?sessionId=`
 * without being this client.
 *
 * Workspace remote bridge (2026-10-06, Spec C doc 01a1111d-589e, task
 * 01a11117-3526): optional `workspaceBridge` port — registers this window as a
 * live Workspace instance on the existing events socket and carries forwarded
 * commands and their results. Additive and optional like `onChatContext`;
 * fixtures have none. Listed for the seam owners' re-consensus.
 */
import type {
  CreateInviteInput,
  BridgeIdentityLink,
  BridgeLinkCode,
  BridgeLinksList,
  BridgeProvider,
  InvitePreview,
  InviteRedemption,
  RecordCraftApprovalInput,
  RedeemInviteInput,
  SpaceInviteView,
  UpdateMemberRoleInput,
  UpdateSpaceInput,
  UpdateMenuInput,
  EntityKindCreateInput,
  MembershipEndResult,
  ActivityItem,
  ArtifactPreviewSession,
  ArtifactsPreviewStartInput,
  VoiceRoomsFrame,
  VoiceTalkInput,
  VoiceTalkState,
  VoiceTokenGrant,
  AttentionRequestListQuery,
  AttentionRequestMutationResult,
  AttentionRequestPage,
  MarkAttentionSeenInput,
  UnresolveAttentionBatchInput,
  WithdrawAttentionRequestInput,
  CollectionAddItemInput,
  CollectionQuery,
  CollectionResult,
  CommandContext,
  CommandResult,
  CompleteTaskInput,
  CreateEdgeInput,
  CreateEntityInput,
  CreateSpaceInput,
  CreateSpaceResult,
  CreateTaskInput,
  CredentialProviderName,
  CredentialsDeleteResult,
  CredentialsLoginSessionFinishResult,
  CredentialsLoginSessionStartInput,
  CredentialsLoginSessionStartResult,
  CredentialsStatusView,
  CredentialsServiceKeyDeleteResult,
  CredentialPolicySource,
  CredentialsSpaceCreateInput,
  CredentialsSpaceDeleteResult,
  CredentialsSpaceListView,
  CredentialsSpacePolicySetResult,
  CredentialsSpacePolicyView,
  CredentialsSpaceReadinessView,
  CredentialsSpaceSetVisibilityResult,
  CredentialsSpaceShareResult,
  CredentialsSpaceSharesView,
  CredentialsSpaceUnshareResult,
  CredentialsSpaceMyDefaultResult,
  CredentialsSpaceUsageView,
  SpaceCredentialVisibilityName,
  NodeCredentialPolicyEntry,
  NodeCredentialsStatusView,
  NodeAccountListView,
  ComeBackSwitch,
  ComeBackView,
  PathGrantListView,
  PathGrantView,
  NodeMetricsView,
  SpaceCredentialProviderName,
  SpaceCredentialStoredProviderName,
  SpaceCredentialView,
  SpaceLinkView,
  SpaceLinkAuditEntry,
  SpaceLinkInboundAuditEntry,
  SpaceLinkInboundView,
  CrossSpaceRef,
  CrossSpaceRefRemoved,
  ServerView,
  ServerProbeView,
  ActionRows,
  CredentialsServiceKeysStatusView,
  ServiceKeyProviderName,
  ServiceKeyView,
  Cursor,
  DurableWorkspaceEvent,
  EdgeView,
  EntityDetail,
  EntityFeedPage,
  EntityId,
  EntityKindDef,
  EntitySummary,
  ExecutionPromptInput,
  ExecutionDispatchInput,
  ExecutionDispatchResult,
  ExecutionSpawnInput,
  ExecutionTerminalStartInput,
  ContainersCreateInput,
  ContainersDestroyInput,
  ContainersLifecycleInput,
  ContainersProvidersListResult,
  ContainersTerminalStartInput,
  ContainersTerminalStartResult,
  ExecutionResumeInput,
  ExecutionSessionsShareInput,
  ExecutionTerminateInput,
  ExecutionCompleteInput,
  ReleaseInput,
  FileUploadAbortInput,
  FileUploadCompleteInput,
  FileUploadGrant,
  FileUploadInitInput,
  FeedScope,
  GraphQuery,
  GraphResult,
  HandoffView,
  IdentityProfileContacts,
  IdentityProfileUpdateInput,
  IdentityProfileView,
  MenuConfig,
  MessageBatchResult,
  MessageDeliveryView,
  MessageView,
  MoveEntityInput,
  NotificationItem,
  Page,
  PatchEntityInput,
  PatchMessageInput,
  PatchTaskInput,
  PostMessageInput,
  ProjectBranchTopology,
  ProjectFileBlame,
  ProjectFileHistory,
  ProjectCreateInput,
  ProjectUpdateInput,
  ProjectDirectoryListing,
  ProjectCloneInput,
  ProjectCloneJob,
  GitHubReposListResult,
  SpaceProject,
  SpaceProjectCreateInput,
  ProjectFileAttachInput,
  ProjectFileReadResult,
  ProjectFileListing,
  ProjectFolderUploadAbortInput,
  ProjectFolderUploadCompleteInput,
  ProjectFolderUploadGrant,
  ProjectFolderUploadInitInput,
  ProjectFolderUploadResult,
  ProjectId,
  ProjectLinkInput,
  ProjectResource,
  ReactionInput,
  ResolveEntityAttentionInput,
  ContentionReport,
  ExecutionGitCheckpointInput,
  ExecutionGitCommitInput,
  ExecutionGitMergeInput,
  ExecutionGitCherryPickInput,
  ExecutionGitBranchInput,
  ExecutionGitStageInput,
  ExecutionGitStashInput,
  ExecutionGitRollbackInput,
  SessionGitCheckpointResult,
  SessionGitCommitResult,
  SessionCheckoutDiff,
  SessionCheckouts,
  SessionGitDiff,
  SessionGitDiffScope,
  SessionGitMergeResult,
  SessionGitCherryPickResult,
  SessionGitBranchResult,
  SessionGitStageResult,
  SessionGitStashResult,
  SessionGitRollbackResult,
  SessionGitStatus,
  SessionJournalPage,
  SessionLaunchRecord,
  SessionTranscriptPage,
  HomeSnapshot,
  SetChatModelInput, SetChatCredentialsInput, SetChatCredentialsResult, InterruptChatResult,
  SetChatModelResult,
  StartChatInput,
  StartChatResult,
  SpaceId,
  SpaceKindCounts,
  SpaceSettingsView,
  SpaceConfigsView,
  AuthSessionsListResult,
  AuthSessionsRevokeResult,
  ChatDefault,
  ChatDefaultsView,
  PersonalStyleCreateInput,
  PersonalStyleUpdateInput,
  PersonalStylesListResult,
  PersonalStyleWriteResult,
  SpaceStyleDefaultView,
  SpaceStyleWriteResult,
  StyleDoc,
  StylePushInput,
  StylesResolveResult,
  StyleGetResult,
  StylePrefsGetResult,
  StylePrefsSetInput,
  StylePrefsSetResult,
  StylePrefsView,
  StylesListResult,
  SpaceSummary,
  TaskAxis,
  TaskAxisInput,
  TaskWorkflow,
  Workflow,
  TaskWorkflowInput,
  UpdateAttentionRequestInput,
  TrackingPrMergeInput,
  TrackingPrMergeResult,
  WorkInput,
  WorkSessionStatus,
  WorkStatus,
  SetEntityHeaderInput,
  ClearEntityHeaderInput,
  EntityHeaderResult,
  EntityHeaderView,
} from '@tm8/contract';
import type { ChatContextFrame, ChatTurnFrame } from '../chat-home/types';

export type Unsubscribe = () => void;

/**
 * Connection honesty states (T4). The UI renders these truthfully and never
 * fakes liveness:
 *   'live'    — WS open, subscribed, events flowing.
 *   'polling' — WS down but HTTP catch-up succeeding (render as reconnecting/
 *               degraded; data advances on the same seq spine, slower).
 *   'offline' — nothing is reaching the node.
 */
export type ConnectionState =
  | { phase: 'connecting' }
  | { phase: 'live' }
  | { phase: 'polling'; disconnectedSince: string }
  | { phase: 'offline'; disconnectedSince: string };

/**
 * R-UI-5: the ONLY liveness vocabulary. 'unknown' (no fresh snapshot) renders
 * neutral — NEVER as live. recordedStatus=running + not in the live set ⇒
 * 'stale', never live.
 */
export type SessionLiveness = 'live' | 'stale' | 'not-running' | 'unknown';

/** Result of the Delta 2 read: `GET /v2/spaces/:spaceId/execution/liveness` (LLD C-1). */
export interface LivenessSnapshot {
  spaceId: SpaceId;
  liveEntityIds: string[];
  /** Stable per node process. A change between snapshots ⇒ node restarted ⇒ every previously live PTY is gone. */
  nodeBootId: string;
  checkedAt: string;
  /** `ghosts`: how many of `used` are dead rows on this node (403); absent from a node that does not say. */
  capacity?: { used: number; total: number; ghosts?: number };
  /**
   * The durable event high-water mark for this space WITHIN THIS BOOT, or null
   * when the node could not establish it (unbound identity, non-member). A
   * node that predates the field omits it, which means exactly the same thing
   * — `ops.liveness` normalizes absence to null so consumers see one shape.
   *
   * `openSpace` seeds the event cursor from this instead of paging the whole
   * retained log to arrive at the same number. NEVER read a missing value as
   * 0: 0 means "the start of the log", which is the one place this exists to
   * avoid going.
   */
  eventHwm?: number | null;
  /**
   * Status strip. Live work sessions by BOTH truths (PTY map AND recorded
   * status), live chats (`runtimeState === 'live'`), and the live chats with a
   * turn running or queued. Exact server-side counts. `null` when the node
   * predates the field — "unknown", never zero.
   */
  liveSessionCount?: number | null;
  liveChatCount?: number | null;
  workingChatCount?: number | null;
}

/**
 * `identity.get` typed AS THE SERVER RETURNS IT TODAY (LLD §13 / FE consensus
 * attachment 3). The contract exports no identity view type; capability flags
 * do not exist here yet — if the UI needs them, FE + bridge escalate JOINTLY
 * to master before inventing a shape (R4). Do not add fields speculatively.
 */
/**
 * One page of a space style's push history (`entities.versions`, newest
 * first). `snapshot` is the `styles` detail row as it stood at that version
 * (title, foundation, vars, css, pushed_by); the editor reads it defensively.
 */
export interface StyleVersionsPage {
  items: {
    entityId: string;
    version: number;
    snapshot: Record<string, unknown> | null;
    changedBy: { id: string; displayName: string; isAgent?: boolean } | null;
    changedAt: string;
  }[];
  nextCursor: string | null;
}

export interface IdentityView {
  identityId: string;
  accountId: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  email: string | null;
  /** Private settings read only. Never seed contacts from the account email. */
  contacts?: IdentityProfileContacts;
  /**
   * Cross-server display binding, `issuer:subject` (e.g. `google:12345`) —
   * migration 067. NULL on every row until the viewer sets it. Display only
   * (Identity v2 I6): a claim by the hosting server, never an authorization
   * input — no route, permission, or feature may gate on it.
   */
  globalId: string | null;
  isNodeAdmin: boolean;
  isOwner: boolean;
  status: string;
  actingAs: string | null;
  memberships: Array<{ spaceId: string; memberId: string; role: string }>;
  /**
   * The node's `TM8_SPACE_SESSIONS` mode (contract `IdentityGetResult`).
   * Absent from a node that predates the field: unknown, not `agents`.
   */
  spaceSessions?: SpaceSessionsMode;
  /**
   * The viewer's style prefs, embedded by `identity.get` (styles spec §4.1).
   * `null` = no prefs row (the space default applies, §3.6); ABSENT = a node
   * that predates styles, where the UI keeps its local choice.
   */
  stylePrefs?: StylePrefsView | null;
}

/**
 * One published bundle revision, as `artifacts.revisions.list` answers it.
 * MIRRORS THE SERVER WIRE SHAPE (`revisionDto`) rather than importing a
 * contract DTO, because the contract declares NONE for this response — the
 * catalog row exists (`artifacts.revisions.list`, v1) but its output type was
 * never written down. Recorded as a contract gap under Amendment 12; when the
 * DTO lands in `@tm8/contract`, this declaration must move there and this
 * one must die, not diverge.
 */
export interface ArtifactRevisionSummary {
  revisionNumber: number;
  manifestSha256: string;
  entrypoint: string;
  fileCount: number;
  totalSizeBytes: number;
  sourceProvenance: Record<string, unknown> | null;
  createdAt: string;
  /** Identity id of the publisher, or null when unrecorded. */
  publishedBy: string | null;
}

/** `artifacts.revisions.list` — newest first, exactly as the server orders it. */
export interface ArtifactRevisionsList {
  revisions: ArtifactRevisionSummary[];
}

/** Cursor-paged read options. */
export interface PageOpts {
  cursor?: Cursor;
  limit?: number;
}

/** `messages.list` paging plus the one filter that read has always accepted. */
/**
 * `execution.complete`'s answer (Spec D1 §4.1): the usual command result plus
 * what the outcome write did. `alreadyCompleted` is the idempotent replay.
 */
export interface SessionCompleteResult extends CommandResult {
  outcome?: {
    outcome: 'open' | 'completed' | 'stopped';
    receiptMessageId: string | null;
    endedClaims?: number;
    alreadyCompleted?: boolean;
  } | null;
}

export interface MessageListOpts extends PageOpts {
  /** Read the branch under this root instead of the anchor's thread roots. */
  rootMessageId?: EntityId;
  /**
   * `newest` pages from the latest message backwards (the cursor walks OLDER),
   * which is how a long transcript opens without reading its whole history.
   * Default `oldest`, as the server's.
   */
  order?: 'oldest' | 'newest';
}

/**
 * `entities.connections` paging PLUS the two filters that route has always
 * accepted (`?type=`/`?types=`, `?direction=`).
 *
 * THE FILTERS ARE NOT A CONVENIENCE. The server pages this read at
 * `DEFAULT_LIMIT = 50` across EVERY edge type on the node. A caller hunting
 * one `assigned_to` edge on an entity with more edges than that gets a page
 * that does not contain it and cannot tell "not present" from "not on this
 * page" — so it reports the edge as gone, which is a false statement to a
 * user. Naming the type is what makes the page mean what the caller reads it
 * to mean.
 */
export interface ConnectionOpts extends PageOpts {
  /** Edge types to include. Empty/absent ⇒ every type, which is the trap above. */
  types?: readonly string[];
  /** Relative to the anchor entity. Server default is `both`. */
  direction?: 'incoming' | 'outgoing' | 'both';
}

export interface FeedOpts extends PageOpts {
  scope?: FeedScope;
  order?: 'newest' | 'oldest';
  around?: `message:${string}` | `activity:${string}`;
}

/** The DEBUG journal read's paging window. `before` is a seq cursor, not a Cursor. */
export interface JournalOpts {
  /** Max records in the window; server default is 100. */
  limit?: number;
  /** Return records with `seq` below this — the cursor for paging older records. */
  before?: number;
}

/**
 * The transcript read's window, and its BYTE cursor.
 *
 * `before` is what makes this a page rather than a tail: the server reads the
 * window ENDING at that byte, and every page reports the `windowStart` to pass
 * back for the one before it. Byte offsets, not the journal's line ordinals —
 * a transcript is append-only so a byte never moves, and this reader exists to
 * avoid the full scan an ordinal cursor would need on a file that can run to
 * tens of megabytes.
 *
 * Windows ABUT: the server's cursor lands on a record boundary, so
 * concatenating pages needs no dedupe and leaves no gap. Raising `last` is NOT
 * the same thing — it widens one window into a server cap, it does not step.
 */
export interface TranscriptOpts {
  /** Newest turns to return; server default is 20, max 200. */
  last?: number;
  /**
   * Read the window ending at this byte instead of at EOF — a previous page's
   * `windowStart`. Only send it when that page said `hasOlder`.
   */
  before?: number;
  /**
   * Also scan the whole transcript for Edit/Write tool calls and attach
   * `fileChanges` — "what did this session change", without a worktree,
   * labelled source:'transcript' (observed tool calls, not git).
   */
  files?: boolean;
  /**
   * The messages from this byte on, oldest first — a previous page's `end`.
   * Only for a server whose page carried one; an older server does not know it
   * and answers with its newest window.
   */
  after?: number;
  /** Which conversation the bytes count in: a page's `conversation` or `earlier`. */
  conversation?: string;
}

/**
 * Being told that a session has said something, over the socket the page has
 * anyway. It carries the position and never the words: those come from
 * `transcript`, with `after`.
 */
export interface TranscriptFeed {
  /**
   * Ask to be told. ONLY after a page that carried `end`: an older server takes
   * the frame for a refused `subscribe`. False when the socket is not open.
   */
  watch(sessionId: EntityId): boolean;
  unwatch(sessionId: EntityId): void;
  /** `refused`: this server does not tell, or not this person. */
  onTold(cb: (told: { sessionId: EntityId; at: { conversation: string | null; end: number } | 'refused' }) => void): Unsubscribe;
  /** The socket opened or was lost. What was asked for went with the old one. */
  onSocket(cb: (open: boolean) => void): Unsubscribe;
}

/**
 * `projectBranches` options — both bounded SERVER-side (limit caps at 200;
 * each branch costs a rev-list, so the cap is a process budget, not taste).
 */
export interface BranchTopologyOpts {
  /** Days without a commit before a branch is flagged stale. Server default: 30. */
  staleAfterDays?: number;
  /** Max branches returned; the DTO's `truncated` says when this cut the list. */
  limit?: number;
}

/** `projectFileHistory` options — bounded server-side (default 100 revisions). */
export interface FileHistoryOpts {
  /** Max revisions returned; the DTO's `truncated` says when this cut the walk. */
  maxRevisions?: number;
  /** Full 40-hex oid: also answer that revision's patch (`diff`), byte-capped. */
  diffOid?: string;
}

/** `projectFileBlame` options — bounded server-side (default 2000 lines). */
export interface FileBlameOpts {
  /** Max lines blamed; `totalLines - blamedLines` is what a cut holds back. */
  maxLines?: number;
}

/** `gitDiff` options — bounded server-side (`maxBytes` caps at 1 MiB). */
export interface GitDiffOpts {
  /** Unified-diff byte cap; server default 256 KiB, max 1 MiB. */
  maxBytes?: number;
  /**
   * NARROW TO ONE FILE. Not a client-side convenience: the whole-session text
   * is byte-capped, so a file past the cap is ABSENT from it, not truncated —
   * slicing the big diff cannot answer "show me this one file" for exactly the
   * files a reviewer most needs to see. The server re-runs git scoped to the
   * path, and an untracked path is answered against /dev/null.
   */
  path?: string;
  /**
   * WHICH COMPARISON. `session` (default) is working tree vs the merge-base —
   * what this lane changed. `staged` is index vs HEAD: what a commit would
   * write, exactly. `unstaged` is working tree vs index. Only git can tell
   * these apart; a client cannot derive one from another.
   */
  scope?: SessionGitDiffScope;
}

/**
 * The Attention v2 verbs (`attentionRequests.markSeen|unresolve|withdraw`),
 * each present only once the catalog declares it. See `commands.attentionV2`.
 */
export interface AttentionV2Ops {
  /** Mark every open request on `entityId`'s roll-up root seen by the CALLER. */
  markSeen?(entityId: EntityId, input: MarkAttentionSeenInput): Promise<AttentionRequestMutationResult>;
  /** Undo one Resolve: reopen that batch's rows (resolver only, within 8s). */
  unresolve?(batchId: string, input: UnresolveAttentionBatchInput): Promise<AttentionRequestMutationResult>;
  /** The raising agent takes back its own open request. */
  withdraw?(requestId: string, input: WithdrawAttentionRequestInput): Promise<AttentionRequestMutationResult>;
}

/** Voice rooms (LiveKit). The sound goes from the browser to the voice server and never through this seam. */
export interface VoicePort {
  /** A pass into one room, good for a minute. */
  pass(roomId: EntityId): Promise<VoiceTokenGrant>;
  /** Who is in the rooms of each Space that is subscribed. What is known already is told at once. */
  onRooms(cb: (frame: VoiceRoomsFrame) => void): Unsubscribe;
  /** What was said in the room this person is in, and what came of it. With `input`: does that first. */
  talk(roomId: EntityId, input?: VoiceTalkInput): Promise<VoiceTalkState>;
}

export interface Seam {
  mcp?: (spaceId: string) => import("../mcp/port").McpPort;
  /**
   * §10.7 / D9: the member's own MCP tokens for external clients. NO space id
   * — a token carries a Space ARRAY and is minted outside any one Space.
   * Optional: fixtures have none, and the section then states its absence.
   */
  mcpTokens?: () => import("../settings-mcp-tokens/port").McpTokensPort;
  /** 466: the viewer's saved website logins in one space. Optional: fixtures have none. */
  savedLogins?: (spaceId: string) => import("../saved-logins/port").SavedLoginsPort;
  /** What Observe's pages read (`observability/port.ts`). Absent: a seam with no server behind it. */
  telemetry?: import("../observability/port").TelemetryPort;
  /** What its page Talk reads, and the switch of the recording (`observability/talk/port.ts`). */
  talk?: import("../observability/talk/port").TalkPort;
  // -- lifecycle -------------------------------------------------------------
  /** Subscribe the space's event stream and start the liveness cadence. Idempotent. */
  openSpace(spaceId: SpaceId): Promise<void>;
  closeSpace(spaceId: SpaceId): void;
  /** Force the next open to establish a fresh off-React baseline after resync. */
  invalidateSpaceBaseline?(spaceId: SpaceId): void;
  dispose(): void;

  // -- event stream & connection honesty (LLD §6) ----------------------------
  /**
   * Durable events for open spaces. GUARANTEE: strictly increasing seq per
   * space, no duplicates — consumers need no seenEventIds set. Presence/typing
   * frames never appear here (R8 dormant; W5: no publisher exists).
   */
  onEvent(cb: (e: DurableWorkspaceEvent) => void): Unsubscribe;
  /** C3 transient turn frames. Durable parts are re-read after a reconnect. */
  onChatTurn(cb: (frame: ChatTurnFrame) => void): Unsubscribe;
  /** A chat's latest context reading (`chat.context`). Optional: fixtures have none. */
  onChatContext?(cb: (frame: ChatContextFrame) => void): Unsubscribe;
  /** Spec C: the Workspace remote bridge over the events socket. Optional: fixtures have none. */
  workspaceBridge?: WorkspaceBridgePort;
  /** Lane L3: this identity's per-craft workspaces and open-crafts row. Optional: fixtures have none. */
  craftWorkspaces?: CraftWorkspacesPort;
  /** Voice rooms. Optional: fixtures have none. */
  voice?: VoicePort;
  onConnection(cb: (s: ConnectionState) => void): Unsubscribe;
  getConnection(): ConnectionState;
  /**
   * Catch-up integrity lost for a space (refused resume, or a disconnect gap
   * past the resync threshold): consumers re-run their hydration reads.
   * Events keep flowing from the re-seeded cursor either way — no gap window.
   */
  onResync(cb: (spaceId: SpaceId) => void): Unsubscribe;

  // -- reads (contract DTOs verbatim; reject with CollabError) ---------------
  identity(options?: { includeContacts?: boolean }): Promise<IdentityView>;
  spaces(): Promise<SpaceSummary[]>;
  /**
   * LLD C-4: resolves `null` for BOTH `not_implemented` (501) and `not_found`
   * (404) — deliberately indistinguishable; the UI substitutes its shipped
   * versioned default menu (TM8-UI-SPEC-FINAL §4.10). Other codes reject.
   */
  menu(spaceId: SpaceId): Promise<MenuConfig | null>;
  /** Launch-default provenance and other member-authorized space settings. */
  spaceSettings(spaceId: SpaceId): Promise<SpaceSettingsView>;
  /** Settings → Configs (`spaces.configs`): every config knob, read-only. Node env for node admins only. */
  spaceConfigs(spaceId: SpaceId): Promise<SpaceConfigsView>;
  /**
   * Settings → Sessions (`auth.sessions.list`, W4). `null` = the caller's own
   * sessions; a space id = the sessions pinned to that space (space admins
   * only — anyone else is refused by the server, and the section says so).
   */
  authSessions(spaceId: SpaceId | null): Promise<AuthSessionsListResult>;
  /** Account → Linked identities (`bridges.links.list`, B3): the caller's own links and live codes. */
  bridgeLinks(): Promise<BridgeLinksList>;
  /** Per-kind chat defaults (`spaces.chatDefaults.get`, entity-chat §3.4): space-wide, any member reads. */
  chatDefaults(spaceId: SpaceId): Promise<ChatDefaultsView>;
  /**
   * `spaces.chatDefaults.set` — a PATCH over kinds (`null` clears one). Owner/
   * admin only; a member's refusal arrives as the server's own `forbidden`.
   */
  setChatDefaults(spaceId: SpaceId, defaults: Record<string, ChatDefault | null>): Promise<ChatDefaultsView>;

  // -- styles (styles spec v8 §4.1). OPTIONAL: fixtures and fakes that do not
  //    model styles omit them, and the style layer then stays local-only.
  /** `identity.stylePrefs.get` — self only; `prefs: null` = no row. */
  stylePrefs?(): Promise<StylePrefsGetResult>;
  /** `identity.stylePrefs.set` — verifies readability, writes the snapshot, emits per-member. */
  setStylePrefs?(input: Omit<StylePrefsSetInput, 'clientMutationId'>): Promise<StylePrefsSetResult>;
  /** `spaces.styleDefault.get` — any member; `revision: 0` = no row. */
  styleDefault?(spaceId: SpaceId): Promise<SpaceStyleDefaultView>;
  /** `styles.get` by typed ref; rejects `forbidden`/`not_found` when not readable now. */
  style?(ref: string): Promise<StyleGetResult>;
  /** `styles.list` — built-ins first, then the space's styles. */
  styles?(spaceId: SpaceId): Promise<StylesListResult>;
  /** `styles.personal.list` — the caller's own. */
  personalStyles?(): Promise<PersonalStylesListResult>;
  /** `styles.pull` — a new personal style copied from a space style or built-in. */
  pullStyle?(ref: string, title?: string): Promise<PersonalStyleWriteResult>;
  /** `styles.personal.create` — a doc, or `from` a built-in / space style. */
  createPersonalStyle?(input: Omit<PersonalStyleCreateInput, 'clientMutationId'>): Promise<PersonalStyleWriteResult>;
  /** `styles.personal.update` — owner; `expectedVersion` guarded, `vars` is a merge patch. */
  updatePersonalStyle?(
    id: string,
    input: Omit<PersonalStyleUpdateInput, 'clientMutationId'>,
  ): Promise<PersonalStyleWriteResult>;
  /** `styles.personal.delete` — owner; a pushed space style stays. */
  deletePersonalStyle?(id: string, expectedVersion?: number): Promise<void>;
  /** `styles.push` — create or re-version a space style from a personal one. */
  pushStyle?(input: Omit<StylePushInput, 'clientMutationId'>): Promise<SpaceStyleWriteResult>;
  /** `styles.resolve` — lint a doc; nothing stored. */
  resolveStyleDoc?(doc: StyleDoc): Promise<StylesResolveResult>;
  /** `entities.versions` on a space style — its push history, newest first. */
  styleVersions?(entityId: string, cursor?: string | null): Promise<StyleVersionsPage>;
  /**
   * The category-model workflows (`spaces.workflows.list`, migration 149):
   * the ONE global default (spaceId null) plus this space's own. Distinct
   * from `spaceSettings().taskWorkflows` — those are the LEGACY status-subset
   * rules that phase 6 retires; these are the named state/transition sets the
   * universal board's columns are built from.
   */
  workflows(spaceId: SpaceId): Promise<Workflow[]>;
  /**
   * Amendment 11 — the one read on this seam that answers BEFORE the caller is
   * anybody (migration 118, `spaces.invites.preview`).
   *
   * A join link is opened by someone with no account, or with one and no
   * membership in the space the code names — so every other read here correctly
   * returns nothing for them. It sits beside the reads rather than under
   * `commands` because it writes nothing; it is listed apart in the doc because
   * "unauthenticated read" is a property no other member of this interface has,
   * and a caller who does not notice would place it behind the auth gate where
   * it is useless.
   */
  previewInvite(code: string): Promise<InvitePreview>;
  /** Both list panels + palette consume this one read (FE gate list item 4). */
  query(input: CollectionQuery): Promise<CollectionResult>;
  /**
   * The menu rail's per-kind counters — total, and how many the viewer has not
   * seen. Its own read rather than a derivation over `query` results, because
   * the rail must show every kind's number BEFORE any of those lists has been
   * fetched (the gate hydrates only a handful of kinds at boot), and because a
   * page length is not a total.
   */
  counts(spaceId: SpaceId): Promise<SpaceKindCounts>;
  /** Full graph hydration; durable entity/edge events keep this lens current. */
  graph(input: GraphQuery): Promise<GraphResult>;
  /**
   * FE CONSENSUS RULING (LLD §14, recorded 2026-07-28): this is the
   * CUSTOM-KIND (`c:*`) extension source ONLY — existence + naming metadata.
   * The FE domain registry (TM8-UI-SPEC-FINAL §4.5) is the sole behavior
   * authority for ALL kinds; server kind metadata never carries behavior config.
   */
  entityKinds(spaceId: SpaceId): Promise<EntityKindDef[]>;
  /** Linked project resources, including trust and graph-owned cwd. */
  projects(spaceId: SpaceId): Promise<ProjectResource[]>;
  /**
   * Branch topology for one linked project's working directory (Amendment 6):
   * local branches with ahead/behind vs the default branch, stale and merged
   * flags. A READ — the server runs git argv-only and checks nothing out.
   * `invalid_input` is a real, expected rejection (the project's workingDir is
   * not a git repository) and consumers must render it as a fact about the
   * project, not as a seam fault.
   */
  projectBranches(projectId: string, opts?: BranchTopologyOpts): Promise<ProjectBranchTopology>;
  /**
   * The file-contention map over one project's ACTIVE worktrees (Git UI
   * wave): which lanes exist, what each touched beyond its base, and which
   * PAIRS overlap — the read that sees a silent-revert collision while both
   * lanes are still alive, not after the second merge. Lanes the node cannot
   * read are SKIPPED with a reason, never silently omitted.
   */
  projectContention(projectId: string): Promise<ContentionReport>;
  /**
   * The revisions of one path in a linked project's working directory
   * (Amendment 8) — argv-only git server-side, rename-following, each
   * revision carrying its `authored_from` session attribution or null. The same
   * `invalid_input`-is-a-project-fact rule as `projectBranches` applies.
   */
  projectFileHistory(projectId: string, path: string, opts?: FileHistoryOpts): Promise<ProjectFileHistory>;
  /**
   * Working-tree blame of one path (Amendment 8): hunks with commit oid and
   * the session provenance join. `session: null` means no tm8 session
   * recorded — consumers must render that as a named absence, never guess.
   */
  projectFileBlame(projectId: string, path: string, opts?: FileBlameOpts): Promise<ProjectFileBlame>;
  /**
   * Node-local onboarding is optional because fixture seams have no filesystem.
   * The real seam exposes the complete contract-backed saga surface; its
   * absence keeps the Add Space control disabled-with-reason.
   */
  projectSetup?: {
    directories(path?: string): Promise<ProjectDirectoryListing>;
    createSpace(input: CreateSpaceInput): Promise<CreateSpaceResult>;
    createProject(input: ProjectCreateInput): Promise<ProjectResource>;
    linkProject(spaceId: SpaceId, input: ProjectLinkInput): Promise<void>;
    /**
     * Every project on the node, unscoped — `projects.list` without a
     * `spaceId`. `working_dir` is node-globally unique, so when
     * `createProject` refuses because the folder already HAS a project, this
     * is how onboarding finds that project to link instead of dead-ending.
     */
    listProjects(): Promise<ProjectResource[]>;
  };
  /**
   * Adding a project to an EXISTING space from its Projects list (task
   * 01a13574): browse the folders this viewer may use for that space, register
   * one (`spaces.projects.create` with `workingDir`), or clone a GitHub
   * repository as a job (`spaces.projects.clone` + `cloneJobs.get`). Optional
   * for the same reason `projectSetup` is: a fixture seam has no node disk.
   */
  /**
   * Changing a project's FOLDER after it exists: its path or its trust
   * (`projects.update`). The node lets only a node admin make this call, and
   * only a node admin is ever shown the path; for anyone else the node refuses
   * and the panel says who can. Optional because a fixture seam has no node.
   */
  projectAdmin?: {
    update(projectId: ProjectId, input: ProjectUpdateInput): Promise<ProjectResource>;
  };
  spaceProjects?: {
    directories(spaceId: SpaceId, path?: string): Promise<ProjectDirectoryListing>;
    add(spaceId: SpaceId, input: SpaceProjectCreateInput): Promise<SpaceProject>;
    clone(spaceId: SpaceId, input: ProjectCloneInput): Promise<ProjectCloneJob>;
    cloneJob(spaceId: SpaceId, jobId: string): Promise<ProjectCloneJob>;
  };
  /**
   * The repositories the viewer's own GitHub login can reach
   * (`github.repos.list`, read with their Agent-logins token, never the
   * node's), for the add-project repository picker. Optional: a fixture seam
   * has no GitHub.
   */
  github?: {
    repos(): Promise<GitHubReposListResult>;
  };
  /**
   * Reading an ALREADY-CONNECTED project folder, for the same reason
   * `projectSetup` is optional: a fixture seam has no filesystem to read. The
   * attach here is node-side by necessity — a browser file input never learns
   * an absolute path, so bytes inside a connected folder can only be read by
   * the node holding it. `seam.files` remains the browser-upload path and the
   * two are not alternatives to each other.
   */
  projectFiles?: {
    list(projectId: ProjectId, path?: string): Promise<ProjectFileListing>;
    /**
     * Amendment 8 (2026-08-09, Files browser): `read` — one file's CONTENT,
     * `projects.files.read`. The group could LIST a directory and ATTACH a file
     * but never SHOW one, so a viewer had nothing to render.
     *
     * `path` is ABSOLUTE, the same vocabulary `list` answers in
     * `ProjectFileEntry.path` and `attach` consumes — a second, relative
     * vocabulary over one filesystem would invite passing one for the other.
     */
    read(projectId: ProjectId, path: string): Promise<ProjectFileReadResult>;
    attach(projectId: ProjectId, input: ProjectFileAttachInput): Promise<CommandResult>;
    /**
     * Amendment 9 (2026-08-12, folder download): the URL of
     * `projects.files.archive` — a whole subtree as one zip.
     *
     * An HREF here and a DTO for `read` is not an inconsistency, it is §4.4.
     * A single file off a project's disk must never get a document context on
     * the app origin, so it travels as JSON and the UI decides how to render
     * it. An archive cannot BE a document: it is `application/zip` served
     * `attachment` with `nosniff`, so the browser's own download path is both
     * safe and the only sensible transport — streaming a 200 MB tree through
     * JSON to rebuild it as a Blob would buy nothing and cost the heap.
     *
     * `path` is ABSOLUTE, the same vocabulary the rest of this group speaks;
     * omitted means the project root.
     */
    archiveHref(projectId: ProjectId, path?: string): string;
  };
  /**
   * Amendment 8 (2026-08-10, folder import — owner ruling R7): the
   * `projects.folderUploads.init|complete|abort` lifecycle. A picked local
   * folder MATERIALIZES on the node's disk and is linked as a Project; the
   * bytes ride the EXISTING raw-PUT transport (`files.putBytes` accepts each
   * per-file grant — zero-byte files receive NO grant by design). Optional
   * for the same reason `projectSetup` is: a fixture seam has no filesystem
   * to materialize onto, and its absence keeps the Import-folder control
   * disabled-with-reason. `mode: 'merge'` is R8 — in-place replacement with
   * an explicit `replacedCount`, never a refusal and never a delete.
   */
  projectFolderUploads?: {
    init(spaceId: SpaceId, input: ProjectFolderUploadInitInput): Promise<ProjectFolderUploadGrant>;
    complete(
      folderUploadId: string,
      input: ProjectFolderUploadCompleteInput,
    ): Promise<ProjectFolderUploadResult>;
    abort(folderUploadId: string, input: ProjectFolderUploadAbortInput): Promise<void>;
  };
  entity(id: EntityId): Promise<EntityDetail>;
  /**
   * `forms.pendingForSessions` (FORMS-DESIGN §10, decision 11): for each
   * session id, the open forms it authored that the VIEWER can still answer,
   * and how many submitted answers are queued for it. One call serves every
   * session tile in view. OPTIONAL: absent on a seam that predates the
   * op, and then the tile chip and the session banner render nothing.
   */
  formsPendingForSessions?(input: { spaceId: SpaceId; sessionIds: EntityId[] }): Promise<FormsPendingForSessionsResult>;
  children(id: EntityId, opts?: PageOpts): Promise<Page<EntitySummary>>;
  /** Connections tab, and the edge-id lookup behind any edge REMOVAL. */
  connections(id: EntityId, opts?: ConnectionOpts): Promise<Page<EdgeView>>;
  /**
   * The entity's activity rows. Backed the Activity tab until that tab was
   * removed (2026-08-19); the op stays because the channel feed and the CLI
   * read the same rows, and it is the read a future audit surface would take.
   */
  activity(id: EntityId, opts?: PageOpts): Promise<Page<ActivityItem>>;
  /**
   * Discussion tab, and — with `rootMessageId` — a thread's branch.
   * `?rootMessageId=` switches the server read from "thread roots" to
   * "replies under a root", keyset-paginated OLDEST-FIRST (a conversation is
   * read in the order it happened, unlike a feed). The cursor is opaque and
   * fingerprinted over (anchorId, rootMessageId); never mix cursors across
   * the two shapes of this read.
   */
  messages(anchorId: EntityId, opts?: MessageListOpts): Promise<Page<MessageView>>;
  /**
   * Amendment 10 (2026-08-13, TM8 Chat composition — PR188 review F1): the
   * contract's `spaces.home` read. The chat home's thread list rides its
   * additive `chatThreads` field, so this is the read half of the bridge the
   * shipped chat home was missing — the surface rendered a disabled composer
   * blaming the server for operations the node in fact serves.
   */
  home(spaceId: SpaceId | string): Promise<HomeSnapshot>;
  handoffs(workSessionId: EntityId, opts?: PageOpts): Promise<Page<HandoffView>>;
  /**
   * The session's `tm8` CLI command journal — the DEBUG surface's only read.
   * A window (`records`) plus whole-file `totals`, so the headline stays honest
   * when the window is truncated. `available:false` is a real, common state (a
   * session spawned before journaling, or one launched with it off) and renders
   * as an explained empty, never a zero. `before` is a seq cursor for paging
   * older records; `limit` defaults to 100 server-side.
   */
  journal(workSessionId: EntityId, opts?: JournalOpts): Promise<SessionJournalPage>;
  /**
   * What the session was TOLD at spawn — the other half of the DEBUG surface.
   *
   * The journal answers "what did this agent DO"; this answers "what was this
   * agent GIVEN": the composed manifest (teammate, model, provider, workdir,
   * tasks, profile pin), the environment variable NAMES, and the two prompt
   * channels as the bytes actually sent. One-shot, not polled: unlike the
   * journal it cannot grow, so re-reading it every few seconds would ship a
   * whole manifest to learn nothing.
   *
   * `available:false` and `prompts.unavailableReason:'not_recorded'` are two
   * DIFFERENT explained empties — no manifest row at all versus a manifest
   * recorded before the prompts were captured — and the surface must keep them
   * apart. Environment VALUES are structurally absent, never merely hidden.
   */
  launch(workSessionId: EntityId): Promise<SessionLaunchRecord>;
  /**
   * What the session's agent SAID — the third face of the DEBUG surface, after
   * TOLD (`launch`) and DID (`journal`).
   *
   * Read from the agent's OWN transcript file, so it carries model prose the
   * journal structurally cannot hold. Polled like the journal, because unlike
   * the launch record it grows.
   *
   * `stats` describes the RETURNED WINDOW, not the session's lifetime — the
   * server reads a tail — and `stats.partial` says which. `stuck` is a
   * HEURISTIC over tool calls without prose and must never be rendered as a
   * liveness claim; `execution.liveness` is the authority on that.
   */
  transcript(workSessionId: EntityId, opts?: TranscriptOpts): Promise<SessionTranscriptPage>;
  /** Absent where there is no socket: then the transcript is read every few seconds instead. */
  transcriptFeed?: TranscriptFeed;
  /**
   * The session GIT RAIL's two reads (Git UI wave).
   *
   * `gitStatus` answers "where is this lane": branch, dirty counts,
   * ahead/behind its recorded base — read LIVE from the worktree by the node
   * that holds it. `gitDiff` answers "what did this session change": working
   * tree vs the merge-base of the base ref, so upstream drift never pollutes
   * the answer. Both carry `available:false` with a NAMED reason as a real,
   * common state (a scratch/project-dir session simply has no worktree) and
   * consumers render the reason, never an empty or broken panel.
   *
   * The diff is digest+partial (the transcript precedent): `stat`/`files`
   * are always complete; the unified text is byte-capped with
   * `diffTruncated` saying when the cap cut it.
   */
  gitStatus(workSessionId: EntityId): Promise<SessionGitStatus>;
  gitDiff(workSessionId: EntityId, opts?: GitDiffOpts): Promise<SessionGitDiff>;
  /**
   * The Changes rail for a session WITHOUT a worktree: every git checkout in
   * its own working directory (scratch clones, or the shared project dir),
   * with branch, commits ahead and the files changed vs the remote's default
   * branch — committed and uncommitted. Read-only. A worktree session answers
   * `available:false` / `has_worktree`: its lane is `gitStatus`'s. A node that
   * predates the op answers 404; callers fall back to the transcript.
   */
  gitCheckouts(workSessionId: EntityId): Promise<SessionCheckouts>;
  /** One file's diff in one checkout `gitCheckouts` listed. */
  gitCheckoutDiff(
    workSessionId: EntityId,
    checkout: string,
    path: string,
    opts?: { maxBytes?: number },
  ): Promise<SessionCheckoutDiff>;
  /**
   * The space-wide attention queue — the ONLY way to discover *which* entities
   * are waiting on a human. `collections.query` has neither an attention filter
   * nor an attention sort (contract.ts CollectionQuery), so the alternative
   * would be scanning every entity to find a handful.
   *
   * Rows are per-REQUEST and carry no title or kind; the server orders them
   * `points desc, createdAt asc, id asc`. Callers that want one row per entity
   * group them and hydrate names separately.
   */
  attentionRequests(input: AttentionRequestListQuery): Promise<AttentionRequestPage>;
  // kept in seam, not gate-critical (LLD §4):
  inbox(opts?: PageOpts): Promise<Page<NotificationItem>>;
  /** Chat feed (Phase 2 surface). */
  feed(id: EntityId, opts?: FeedOpts): Promise<EntityFeedPage>;
  /**
   * Delivery facets, ON DEMAND — the correctness path in v1 (the settled-event
   * passthrough is Delta-1-dormant, LLD §7/§8). Facets pass through
   * UNCOLLAPSED; 'unknown' is never styled as success.
   */
  delivery(messageId: EntityId): Promise<MessageDeliveryView>;

  /** Canonical file grant lifecycle; raw bytes remain outside JSON commands. */
  files: {
    uploadInit(input: FileUploadInitInput): Promise<FileUploadGrant>;
    putBytes(grant: FileUploadGrant, bytes: BodyInit): Promise<void>;
    complete(uploadId: string, input: FileUploadCompleteInput): Promise<CommandResult>;
    abort(uploadId: string, input: FileUploadAbortInput): Promise<CommandResult>;
    /**
     * Amendment 3 (2026-08-01, attachments). The ONE read in this seam that
     * answers a URL rather than a DTO, because `files.download`
     * (GET /v2/files/:fileEntityId/download, catalog.ts:118) answers RAW BYTES
     * and a browser reaches bytes through `<a href>` / `<img src>`, not through
     * a fetch the UI would then have to re-blob.
     *
     * It is HERE and not in a component because building a transport URL is
     * `src/data/**` work: only this layer knows the node's base URL, and
     * `files/reasons.ts:DOWNLOAD_UNAVAILABLE` recorded the alternative
     * (same-origin luck in a component) as the thing not to do. Synchronous by
     * design — a src attribute cannot await.
     *
     * Not a capability grant: the route authorizes the caller itself, so the
     * href is only as good as the viewer's session.
     */
    downloadHref(fileEntityId: EntityId): string;
  };

  // -- commands (contract input types VERBATIM; the caller supplies
  //    clientMutationId so stores can journal before the promise settles;
  //    reconcile on echo — event or CommandResult — rollback on rejection) ----
  commands: {
    createEntity(input: CreateEntityInput): Promise<CommandResult>;
    createTask(input: CreateTaskInput): Promise<CommandResult>;
    patchEntity(id: EntityId, input: PatchEntityInput): Promise<CommandResult>;
    /**
     * The authored selection header's two doors (`entities.header.set` /
     * `entities.header.clear`, I4) — new seam verbs over catalog rows that
     * already existed, zero catalog change. Their own ops rather than a
     * `patchEntity` content member because the header carries its OWN version:
     * `expectedVersion` here is `header.version` (0 = none yet), never
     * `entities.version`, and a write never moves the entity's version — so it
     * emits no `entity.upsert`, and the caller reconciles from the result.
     */
    setEntityHeader(id: EntityId, input: SetEntityHeaderInput): Promise<EntityHeaderResult>;
    clearEntityHeader(id: EntityId, input: ClearEntityHeaderInput): Promise<EntityHeaderResult>;
    /**
     * Amendment 14 (I9a follow-up): the header launches actually read —
     * authored, else native, else derived at version 0 — via the opt-in
     * `entities.get?header=resolved`. A READ in `commands` on Amendment 12's
     * precedent: every detail-panel host already hands the panel
     * `seam.commands`, so the header section gets it with no host edit.
     * `undefined` for a kind that resolves no header.
     */
    resolvedHeader(id: EntityId): Promise<EntityHeaderView | undefined>;
    patchTask(id: EntityId, input: PatchTaskInput): Promise<CommandResult>;
    moveEntity(id: EntityId, input: MoveEntityInput): Promise<CommandResult>;
    deleteEntity(id: EntityId, ctx?: CommandContext): Promise<CommandResult>;
    restoreEntity(id: EntityId, ctx?: CommandContext): Promise<CommandResult>;
    complete(id: EntityId, input: CompleteTaskInput): Promise<CommandResult>;
    work(id: EntityId, input: WorkInput): Promise<CommandResult>;
    /**
     * The write side of the relationship graph (`edges.create` / `edges.delete`).
     *
     * THE READS ALWAYS HAD A WRITE PATH ON THE NODE AND THIS SEAM DID NOT
     * EXPOSE IT. `EntitySummary.state.assignees` is projected from `assigned_to`
     * edges (server `entity-read.ts:551`) and `connections()` has rendered
     * edges since the beginning, so every surface could SHOW an assignment and
     * none could make one. That is why the task tile's "Assigned" chip was
     * static: not a forgotten onClick, a missing seam operation.
     *
     * GENERIC ON PURPOSE — this is `edges.create`, not `assign`. The catalog
     * row is generic, the database validates the endpoint kinds per edge type
     * (`internal.validate_edge`), and naming one edge type here would put a
     * kind-specific verb in the layer whose whole job is to be kind-blind.
     * `useRowLifecycle` is where "assign" means `assigned_to`.
     *
     * `write_edge` UPSERTS on (src, dst, type), so create is idempotent on the
     * edge identity; delete is addressed by the edge's own id, which callers
     * read from `connections()`.
     *
     * DETACH IS THE SAME OPERATION. Attaching a file writes ONE `attached_to`
     * edge and nothing else, so un-attaching is the deletion of that edge —
     * not of the file, which may be attached elsewhere and whose bytes are not
     * this surface's to destroy. The catalog has carried `edges.delete`
     * (DELETE /v2/edges/:edgeId) since v1; the seam simply never named it,
     * which is why the attachment strip shipped as a one-way door. Assignment
     * and attachment reached this op from two different features at once; it
     * is ONE Amendment 5, not two.
     *
     * `ctx` is optional in the type and REQUIRED by the server
     * (`RequiredCommandContextSchema`), exactly as `deleteEntity` is: an
     * omitted context earns an honest `invalid_input` rather than a
     * synthesized id the caller could not reconcile.
     */
    skills?: SkillPort;
    tools?: import("../tools/port").ToolPort;
    /** `loops.*` (design 01a182d4 §4): the form, the list and the loop page. */
    loops?: import("../loops/api").LoopsClient;
    /** The loop form's picker reads — a view over this seam's own nouns, like `managed`. */
    loopForm?: import("../loops/sources").LoopFormSources;
    /** The reads of the agents board and of a pull request's page. Absent: no server behind this seam, and a pull request shows its stored fields. */
    workBoard?: import("../agents-board/port").WorkBoardPort;
    /**
     * `bridges.*` (BRIDGE-ENTITY-DESIGN §3.4, B0a) plus the seam reads the
     * bridge surfaces need around it: Settings → Bridges and the bridge panel.
     * Optional like `loops`: without it both say the surface is not wired.
     */
    bridges?: import("../bridges/api").BridgesPort;
    /**
     * The managed panel's port (task 01a0e24d): credential, space link and
     * server verbs by OPERATION name, gated by `actions.list`. Optional like
     * `skills`: a seam without it renders every verb refused-with-reason.
     */
    managed?: ManagedPort;
    /**
     * `launch.suggest` — Ask Jev on LaunchSheet and the Run popup (design
     * 01a0cb80 §5.1). Optional like `skills`: a seam without it renders the
     * button refused-with-reason, never hidden.
     */
    jev?: JevPort;
    /**
     * `launch.defaults` — what a launch loads per selection group when nothing
     * is selected (design 01a0d348 §5.1, I9). Optional like `jev`: without it
     * the launch sheet's groups say their defaults are unknown and cannot be
     * edited, and the launch sends no selection.
     */
    launchDefaults?: LaunchDefaultsPort;
    /**
     * `launch.claudeConnectors`: the connectors of the person's own claude.ai
     * account, for the login this launch would run on. Answers at once; while
     * `checking`, ask again. Absent: this node cannot say.
     */
    claudeConnectors?(
      spaceId: SpaceId,
      ask: { model?: string | null; source?: 'member' | 'space' | 'node' | null; again?: boolean },
    ): Promise<ClaudeConnectorsView>;
    /**
     * `forms.*` — the questionnaire block's real port is built on it
     * (`forms/real-port.ts`). Optional like `skills`: a seam without it gets
     * the honest "unavailable" port, never fixtures.
     */
    forms?: FormsOps;
    createEdge(input: CreateEdgeInput): Promise<CommandResult>;
    deleteEdge(edgeId: string, ctx?: CommandContext): Promise<CommandResult>;
    /**
     * Collection membership (2026-08-12) — sugar over the `contains` edge,
     * NOT a parallel store. These exist beside `createEdge`/`deleteEdge`
     * because the generic doors cannot say two things this pair must say:
     * `addToCollection` auto-appends `props.position` after the current
     * maximum when the caller names none (write_edge would sort every member
     * identically), and `removeFromCollection` is addressed by the
     * (collection, entity) PAIR — a caller that never read the edge row can
     * still take an item out of a list. Re-adding an existing member
     * re-positions it rather than duplicating (the store upserts on
     * src/dst/type).
     */
    addToCollection(collectionId: EntityId, input: CollectionAddItemInput): Promise<CommandResult>;
    removeFromCollection(
      collectionId: EntityId,
      entityId: EntityId,
      ctx?: CommandContext,
    ): Promise<CommandResult>;
    /** `crafts.approvals.record` (472): a person's answer to an approval of a product craft. */
    recordCraftApproval(craftId: EntityId, input: RecordCraftApprovalInput): Promise<CommandResult>;
    postMessage(input: PostMessageInput): Promise<CommandResult | MessageBatchResult>;
    /**
     * `chat.start` (176) — the write half of the chat-home bridge, and now the
     * ONLY door a chat is born from. It creates the chat entity and posts its
     * opening turn in one transaction; there is no root message to post first.
     */
    startChat(input: StartChatInput): Promise<StartChatResult>;
    /**
     * `chat.setModel` (276) — move an EXISTING chat onto another model.
     *
     * Its sibling above creates a chat with a model; this is the only door that
     * changes one afterwards, and it exists because the model stopped being a
     * write-once fact: a Claude Code session carries turns from several models
     * and `--resume` keeps the transcript, so the chat's model is a setting.
     *
     * NAMES A MODEL AND NEVER A PROVIDER. The server resolves provider from the
     * launch catalog, and that is not a convenience — provider decides which
     * API key the child is given, so accepting one from a browser would let the
     * page choose whose credential to spend. The resolved provider comes back in
     * the result so a caller can show what it actually got.
     *
     * Returns as soon as the setting is stored. The live child keeps running on
     * the old model until the next turn is claimed; nothing here interrupts an
     * answer in flight to apply a choice about the answer after it.
     */
    setChatCredentials(chatId: EntityId, input: SetChatCredentialsInput): Promise<SetChatCredentialsResult>;
    setChatModel(chatId: EntityId, input: SetChatModelInput): Promise<SetChatModelResult>;
    /** `chat.interrupt` — stop the chat's running turn (the composer's ■ / Esc). */
    interruptChat(chatId: EntityId): Promise<InterruptChatResult>;
    editMessage(id: EntityId, input: PatchMessageInput): Promise<CommandResult>;
    react(id: EntityId, input: ReactionInput): Promise<CommandResult>;
    resolveAttention(id: EntityId, input: ResolveEntityAttentionInput): Promise<AttentionRequestMutationResult>;
    /**
     * Write ONE attention request, addressed by its own id.
     *
     * The sibling above is the BULK verb: `resolveEntity` flips every open row
     * on an entity at once, has no per-request granularity and no way to say
     * `dismissed`. That was the only write this seam carried, which is why
     * `dismissed` — a full quarter of the status enum (migration 050:16-17) —
     * had no UI path at all: nothing could reach it, and a queue item could
     * only ever be *satisfied*, never *declined*.
     *
     * OPTIMISTICALLY LOCKED, and the version is the caller's problem: the RPC
     * raises 40001 when `expectedVersion` is stale (050:128-132), and a stale
     * version is the EXPECTED case here rather than a rare race — the bulk
     * resolve that fires when you open an entity bumps `version` on every row
     * it touches. A caller holding rows fetched before that must refetch, not
     * retry.
     */
    updateAttentionRequest(
      requestId: string,
      input: UpdateAttentionRequestInput,
    ): Promise<AttentionRequestMutationResult>;
    /**
     * Attention v2's three new verbs (chapter 3), FEATURE-DETECTED: each method
     * exists only when this build's catalog carries its op, so a caller tests
     * for the method and degrades when it is absent. The namespace itself is
     * always present on the real seam (so the lock below does not move when S4
     * adds the catalog rows) and optional on the type (so a fixture that never
     * heard of v2 still satisfies it). Only `src/attention/` may call these.
     */
    attentionV2?: AttentionV2Ops;
    /**
     * Amendment 4: write the VIEWER'S OWN profile row — the DTO names no
     * subject by design (`identity.profile.update`, contract.ts). All fields
     * optional; only provided fields are written. The server enforces the
     * `issuer:subject` shape on `globalId` with a check constraint; callers
     * should validate first so users see a message, not a constraint error.
     */
    updateProfile(input: IdentityProfileUpdateInput): Promise<IdentityProfileView>;
    /**
     * Amendment 11 — MEMBERSHIP GETS ITS VERBS (migration 118).
     *
     * `settings-space/reasons.ts` has said since 2026-07-29 that "the seam has
     * no membership verb at all", and every role and invite control on the
     * settings surface has rendered disabled-with-reason because of it. These
     * four close exactly that gap and nothing wider.
     *
     * `setMemberRole` addresses the member by the (space, member) PAIR because
     * the operation does: a member id alone would authorize against a space the
     * row is not in. Every rule — admin to change anything, owner to touch the
     * owner role, never leave a space without one — lives in SQL, so this seam
     * carries no client-side authorization and cannot drift from the server's.
     */
    setMemberRole(
      spaceId: SpaceId,
      memberId: EntityId,
      input: UpdateMemberRoleInput,
    ): Promise<CommandResult>;
    /**
     * G6 (migration 231): END a membership. The row is tombstoned, not
     * deleted — `left` or `removed` — so everything the member authored still
     * renders under their name, with "(left)". Both are human-only, and every
     * rule lives in SQL: `leaveSpace` refuses the last owner; `removeMember`
     * needs an admin, needs an owner to remove an owner, and refuses yourself
     * (leave instead). The mutation id is minted inside, like `ops`.
     */
    leaveSpace(spaceId: SpaceId): Promise<MembershipEndResult>;
    removeMember(spaceId: SpaceId, memberId: EntityId): Promise<MembershipEndResult>;
    /**
     * `spaces.update` (PATCH /v2/spaces/:spaceId). Absent keys are left alone
     * — the server forwards only the keys the body names — so a caller that
     * changes one sharing default cannot reset the other. The admin rule and
     * the vocabulary live in `w2_update_space`; this seam checks neither.
     */
    updateSpace(spaceId: SpaceId, input: UpdateSpaceInput): Promise<SpaceSummary>;
    /** Create a custom kind through the server-authorized entityKinds.create operation. */
    createEntityKind?(spaceId: SpaceId, input: EntityKindCreateInput): Promise<EntityKindDef>;
    /** Revision-checked space navigation writes, backed by spaces.menu.update. */
    updateMenu?(spaceId: SpaceId, input: UpdateMenuInput): Promise<MenuConfig>;
    /**
     * Mint a join code. `role` is what redemption confers and may be `admin` or
     * `member` — never `owner`: a code travels out of band, and a bearer
     * capability that could confer ownership is a different and much larger
     * thing than an invitation.
     */
    createInvite(spaceId: SpaceId, input: CreateInviteInput): Promise<SpaceInviteView>;
    /** Kill a live code. The row survives, revoked, so the list stays truthful. */
    revokeInvite(spaceId: SpaceId, inviteId: string, ctx?: CommandContext): Promise<SpaceInviteView>;
    /**
     * `auth.sessions.revoke` (W4): kill one listed session — and, for a gate
     * session, the pinned sessions entered from it. Their sockets close.
     */
    revokeAuthSession(sessionId: string): Promise<AuthSessionsRevokeResult>;
    /** `bridges.links.begin` (B3, D58): mint a one-use /link code; the code is in this answer only. */
    beginBridgeLink(provider: BridgeProvider): Promise<BridgeLinkCode>;
    /** `bridges.links.revoke` (B3): unlink one of the caller's provider ids. */
    revokeBridgeLink(linkId: string): Promise<BridgeIdentityLink>;
    /**
     * The task-axis registry's writes (W2, 2026-08-16) — over catalog ops
     * that existed all along (`spaces.taskAxes.create|update|delete`): new
     * SEAM verbs only, zero catalog change.
     *
     * The READ deliberately has no verb here: axes ride `spaceSettings()`,
     * the same round trip the settings shell already makes for invites.
     *
     * Every rule lives in SQL and is surfaced, never copied: space-admin
     * authorization, name/value validation, and the three in-use refusals
     * (delete / rename / value-removal while any task carries the axis) come
     * back as the server's own words. `update` takes the WHOLE row shape —
     * `w2_update_task_axis` has no sparse form.
     */
    createTaskAxis(spaceId: SpaceId, input: TaskAxisInput): Promise<TaskAxis>;
    updateTaskAxis(spaceId: SpaceId, axisId: string, input: TaskAxisInput): Promise<TaskAxis>;
    deleteTaskAxis(spaceId: SpaceId, axisId: string, ctx: CommandContext): Promise<{ axisId: string }>;
    /**
     * The task-workflow registry's writes (W4, migration 132) — the same
     * posture as the axis three above: new seam verbs over catalog ops
     * (`spaces.taskWorkflows.upsert|delete`), the READ rides `spaceSettings()`
     * (`SpaceSettings.taskWorkflows`), and every rule lives in SQL and is
     * surfaced, never copied — space-admin authorization, the duplicate-status
     * refusal (22023), the structural {open,working,done} check (23514), and
     * the per-status trigger refusal on the tasks themselves.
     *
     * `upsert` rather than create+update because the natural key is
     * (space, typeValue) and the UI edits one row per value. Deleting a rule
     * is never data loss: it widens the vocabulary back to the seven and no
     * task row changes.
     */
    upsertTaskWorkflow(spaceId: SpaceId, input: TaskWorkflowInput): Promise<TaskWorkflow>;
    deleteTaskWorkflow(spaceId: SpaceId, workflowId: string, ctx: CommandContext): Promise<{ workflowId: string }>;
    /**
     * Redeem a code as the CURRENT viewer. Distinct from `previewInvite` below
     * in the way that matters: this one requires you to be somebody.
     */
    redeemInvite(input: RedeemInviteInput): Promise<InviteRedemption>;
    markRead(notificationId: string): Promise<void>;
    upsertReadMark(anchorId: EntityId, lastReadAt: string): Promise<void>;
    /** Permanent personal seen state; call only on entity-list activation. */
    markSeen?(entityId: EntityId): Promise<void>;
    /**
     * Mint a short-lived, viewer-bound preview capability (Amendment 2).
     * `previewUrl` is present only when the node runs the second-origin
     * preview listener; callers must treat its absence as "this node cannot
     * render previews", never fabricate a URL.
     */
    previewArtifact(id: EntityId, input: ArtifactsPreviewStartInput): Promise<ArtifactPreviewSession>;
    /**
     * Amendment 12 (2026-08-17, artifact viewer): the artifact detail block
     * grew from metadata-plus-Run into a real viewer, and the two remaining
     * artifact catalog ops gain their first UI callers — the revision
     * switcher (`artifacts.revisions.list`) and download-as-zip
     * (`artifacts.export`).
     *
     * Both sit in THIS group despite being catalog reads, for the zero-churn
     * reason Amendment 2 put `previewArtifact` here: every detail-panel host
     * threads exactly `seam.commands` into `EntityDetailPanel`, and the
     * artifact block's port is a structural subset of this group — a second
     * prop through every host is precisely the adapter D57.1 warns about.
     *
     * CONTRACT GAP (recorded, not papered over): the contract has no DTO for
     * the revisions-list response; `ArtifactRevisionsList` above mirrors the
     * server's wire shape and must move into `@tm8/contract` when its DTO
     * lands.
     */
    listArtifactRevisions(id: EntityId): Promise<ArtifactRevisionsList>;
    /**
     * `artifacts.export` answers RAW ZIP BYTES — no JSON envelope — so this
     * is the one member here that resolves a `Blob`; the caller turns it into
     * an object-URL download. A seam METHOD rather than an href builder (the
     * `files.downloadHref` idiom) because the export route must carry the
     * viewer's Authorization header, which an `<a href>` cannot send.
     */
    exportArtifactRevision(id: EntityId, revisionNumber: number): Promise<Blob>;
    spawn(input: ExecutionSpawnInput): Promise<CommandResult>;
    /**
     * `execution.terminal.start` — a VANILLA TERMINAL (101): a shell session
     * with no agent attached.
     *
     * NOT A VARIANT OF `spawn` WITH THE AGENT FIELDS LEFT NULL, and the input
     * type is what enforces that: it has no `teamMemberId`, no `model`, no
     * `agentTool` and no `mode` to leave null. A seam method taking
     * `ExecutionSpawnInput` with those omitted would be one optional-field edit
     * away from a terminal that quietly spawns an agent.
     *
     * Returns a `CommandResult` like `spawn` does, because it creates exactly
     * the same thing — a `work_session` entity — and every store that
     * reconciles a spawn's patches must reconcile this one's identically.
     */
    startTerminal(input: ExecutionTerminalStartInput): Promise<CommandResult>;
    /**
     * `execution.dispatch` — hand a subject to the space's resident dispatcher
     * and let IT choose the teammate and the memories (DESIGN §4.3, D2/D4).
     *
     * IT CARRIES NO LAUNCH CONFIGURATION, and that absence is the feature: the
     * contract's own comment is that "the moment a caller can name the
     * teammate, it is spawning, not dispatching". So this is not a variant of
     * `spawn` with defaults filled in and must never grow toward one.
     *
     * IT RETURNS A DELIVERY VERDICT, not a session. Dispatch is asynchronous by
     * construction — it posts a request to another agent, which decides later —
     * so there is no session id to hand back and `delivery: 'undelivered'` is a
     * real, non-exceptional outcome that still leaves a durable message. A
     * caller that treats this like `spawn` and waits for a terminal will wait
     * forever.
     */
    dispatch(input: ExecutionDispatchInput): Promise<ExecutionDispatchResult>;
    prompt(id: EntityId, input: ExecutionPromptInput): Promise<CommandResult>;
    terminate(id: EntityId, input: ExecutionTerminateInput): Promise<CommandResult>;
    /**
     * `execution.complete` (Spec D1 §4.1) — settle the session's OUTCOME as
     * `completed`. The claim check runs first (`claims_open`, listing each
     * task still working), then the receipt rule (`receipt_required` /
     * `receipt_not_on_anchor`); refusals arrive as `invariant_violation` with
     * `details.reason`, verbatim. A live process then closes as `exited_clean`
     * unless `closeProcess: false`. The result carries `outcome` beside the usual patches.
     */
    completeSession(id: EntityId, input: ExecutionCompleteInput): Promise<SessionCompleteResult>;
    /**
     * `entities.commands.release` (Spec D1 §6.3 R4) — end the caller's claim
     * on a TASK with a hand-off note; the task keeps its status. The Complete
     * dialog's "Hand off". `no_claim` when there is none to end.
     */
    releaseClaim(taskId: EntityId, input: ReleaseInput): Promise<CommandResult>;
    /**
     * `execution.sessions.share` (187) — TURN ONE OR BOTH OF THIS SESSION'S
     * SHARING DIALS.
     *
     * TWO INDEPENDENT DIALS, and the input type is what keeps them
     * independent: `shareMode` is who may WATCH the terminal's bytes and
     * `driveMode` is who may TYPE into it. The RPC merges on omission — a
     * patch that names only one leaves the other exactly where it was — so a
     * caller that means "open watching" must not send a `driveMode` it did
     * not intend to author.
     *
     * NOT a metadata control. The session ROW's visibility is governed by
     * `entities_select` and is space-wide regardless of these dials; what
     * they gate is the byte stream, through `grant_stream_attach`. Narrowing
     * either dial revokes the live grants it no longer covers, so this is a
     * command with an immediate effect on other people's open terminals and
     * carries `expectedVersion` for the same reason `complete` does.
     */
    shareSession(id: EntityId, input: ExecutionSessionsShareInput): Promise<CommandResult>;
    /**
     * Bring an `exited`/`failed` session back with its agent's conversation
     * restored. `clientMutationId` is REQUIRED by the contract DTO (unlike
     * terminate's optional `force`), and the server's `.strict()` schema
     * refuses any field the contract does not name.
     */
    resume(id: EntityId, input: ExecutionResumeInput): Promise<CommandResult>;
    /*
     * CONTAINERS (migration 177, catalog rows 1–8, 10, 24). Typed with the
     * contract's inputs VERBATIM — no seam-local shapes, so a zod refusal the
     * server raises is a refusal this signature already made impossible.
     *
     * The five that ship in P0 do real work. The rest of the 25 rows are
     * registered server-side and answer an honest 501; they get seam members
     * when a lane has a surface for them, not before — a seam method with no
     * caller is the thing `data/real/ops.ts`'s header forbids.
     *
     * `createContainer` is the BIRTH DOOR and the only one. `entities.create`
     * refuses this kind outright ("owned by the container lifecycle"), exactly
     * as it does for work_session, so there is no second path to try.
     */
    createContainer(input: ContainersCreateInput): Promise<CommandResult>;
    /*
     * ONE METHOD FOR start/stop/pause/resume RATHER THAN FOUR, because the
     * four share ONE contract DTO (`ContainersLifecycleInput`) and one route
     * shape. Four methods would be four places for the same
     * `expectedVersion` handling to drift, and `verb` is what the catalog row
     * already discriminates on.
     *
     * `expectedVersion` is MANDATORY on every one of them (freeze part 4/4,
     * rows 2–5) and the DTO says so, so a caller cannot forget it.
     */
    containerLifecycle(
      id: EntityId,
      verb: 'start' | 'stop' | 'pause' | 'resume',
      input: ContainersLifecycleInput,
    ): Promise<CommandResult>;
    /** Its own method: `force`/`keepSnapshot` are destroy's alone. */
    destroyContainer(id: EntityId, input: ContainersDestroyInput): Promise<CommandResult>;
    /**
     * `containers.terminal.start` — mints a `work_session` with
     * `session_kind='container_exec'` INSIDE the container and returns its id.
     *
     * NOTE THE RESULT TYPE. It is not a `CommandResult`: the door answers
     * `{ workSessionId, containerId }`, so there are no patches to reconcile
     * and a caller that treats it like a spawn will wait for a store update
     * that never arrives. The session it names is an ordinary work_session and
     * is opened the ordinary way.
     *
     * NO `argv` FIELD, deliberately — the shell is the image's login shell,
     * the same RCE boundary as `execution.terminal.start`. Do not add one.
     */
    startContainerTerminal(
      id: EntityId,
      input: ContainersTerminalStartInput,
    ): Promise<ContainersTerminalStartResult>;
    /** `containers.providers.list` — what this node can actually build. */
    containerProviders(): Promise<ContainersProvidersListResult>;
    /**
     * The session git rail's four verbs (Git UI wave) — checkpoint, rollback,
     * commit, and merge-the-base-FORWARD. The other merge direction (session
     * branch → base) is deliberately absent at every layer: base is checked
     * out in the user's primary tree or nowhere, and landing on base goes
     * through a PR. A merge CONFLICT resolves (not rejects) with
     * `status:'conflict'` and the conflicted paths — the worktree is restored
     * clean server-side, and the UI's job is to surface the paths loudly.
     */
    gitCheckpoint(id: EntityId, input: ExecutionGitCheckpointInput): Promise<SessionGitCheckpointResult>;
    gitRollback(id: EntityId, input: ExecutionGitRollbackInput): Promise<SessionGitRollbackResult>;
    gitCommit(id: EntityId, input: ExecutionGitCommitInput): Promise<SessionGitCommitResult>;
    /**
     * STAGE / UNSTAGE without committing — the review half of `gitCommit`.
     * Unstage is a path-scoped MIXED reset (`git reset HEAD -- <paths>`): the
     * index moves, the working tree does not, and `--hard` exists at no layer
     * of this rail. Answers with the post-operation status so a caller never
     * has to render a list it knows is one round-trip stale.
     */
    gitStage(id: EntityId, input: ExecutionGitStageInput): Promise<SessionGitStageResult>;
    gitMerge(id: EntityId, input: ExecutionGitMergeInput): Promise<SessionGitMergeResult>;
    /**
     * Tier 2 completion (Amendment 8). Cherry-pick's direction is fixed by
     * construction — FROM the named commits ONTO the session branch; branch
     * delete/rename refuse checked-out and protected branches server-side;
     * stash drop and an unmerged branch delete gate on `force`.
     */
    gitCherryPick(id: EntityId, input: ExecutionGitCherryPickInput): Promise<SessionGitCherryPickResult>;
    gitBranch(id: EntityId, input: ExecutionGitBranchInput): Promise<SessionGitBranchResult>;
    gitStash(id: EntityId, input: ExecutionGitStashInput): Promise<SessionGitStashResult>;
    /**
     * Amendment 11 (2026-08-13, B10 forge write): `tracking.pr.merge` — land a
     * tracked PR ON THE FORGE, as the acting member's own GitHub credential.
     *
     * THE COUNTERPART TO `gitMerge`'S DELIBERATE EXCLUSION, and the reason that
     * exclusion was safe: the rail refuses session-branch → base because
     * "landing on base goes through a PR", and until #184 there was no door for
     * the PR half either. `merge-pr` has therefore sat in the action registry
     * DEFERRED, carrying the authored reason "this node only has the read-only
     * tracker". That precondition is now false; this is what retires it.
     *
     * IT REFUSES FROM OBSERVED FACTS, BEFORE ANY NETWORK — state `open`,
     * mergeable not `dirty`, a whole commit, and a stored member credential.
     * The server guards on the STORED row rather than a fresh read on purpose:
     * the stored row is what the human REVIEWED. The checks it asks GitHub for
     * at that moment, so what a page shows of them can be older. That makes
     * the refusal vocabulary (`details.reason`: not_open | conflicted |
     * head_unknown | head_moved | ci_red | ci_running | ci_unknown |
     * no_github_credential | forge_blocked) part of THIS seam's contract, not
     * an implementation detail — callers render it verbatim.
     *
     * `headSha` is the commit to merge: the one the user was SHOWN. A branch
     * that moved after that answers `head_moved` instead of merging commits
     * nobody looked at. `allowUnknownChecks` is the user saying they merge a
     * commit whose checks are not known; it gets nothing past checks that
     * failed or still run.
     *
     * Success returns the forge's own `mergeSha`. The server has written the
     * merge down by then, so `merged` arrives as a `git.pr_state_changed` fact
     * like one made on the forge, and no caller repaints a chip for it.
     */
    mergePullRequest(id: EntityId, input: TrackingPrMergeInput): Promise<TrackingPrMergeResult>;
  };

  /**
   * -- per-member agent credentials (the four `credentials.*` catalog ops) ---
   *
   * HUMAN-ONLY BY RULING R2, enforced server-side on `ctx.identity.authKind`
   * (allowlist `browser` | `cli`). A browser session is on the allowed side,
   * which is why this block exists on the seam at all; nothing here weakens or
   * routes around that guard, and `status` is human-only too, deliberately.
   *
   * It is a TOP-LEVEL block rather than a member of `commands` because it is
   * mixed read/write about the VIEWER's own account — it names no subject and
   * no space except when opening a terminal, so filing the read under
   * `commands` would have been the only alternative and a worse lie.
   */
  /**
   * `node.metrics.get` — host CPU / memory / load / disk / server RSS for the
   * desktop status strip. NODE ADMIN ONLY: a non-admin (or space-pinned)
   * session gets `forbidden`, which the strip reads as "hide host metrics".
   * Optional so a seam that predates the strip still type-checks.
   */
  nodeMetrics?(): Promise<NodeMetricsView>;

  credentials: {
    /** The merged view + `gitCredentialStore`, its own completeness report. */
    status(): Promise<CredentialsStatusView>;
    /**
     * Disconnect, which TERMINATES (R3). `revoked: true` with a non-empty
     * `failures` is the NORMAL partial outcome, not a contradiction — a
     * credential can be revoked while a session it opened refuses to die.
     */
    disconnect(provider: CredentialProviderName): Promise<CredentialsDeleteResult>;
    /**
     * Opens the login PTY. The answer names a work_session to host.
     * `spaceCredential` makes it a SPACE login (SC-4): `{ label }` opens a new
     * pending space credential, `{ credentialId }` logs in again onto one.
     */
    startLogin(
      spaceId: SpaceId,
      provider: CredentialProviderName,
      spaceCredential?: CredentialsLoginSessionStartInput['spaceCredential'],
    ): Promise<CredentialsLoginSessionStartResult>;
    /** Harvests what the terminal achieved. `connected` and `stored` differ. */
    finishLogin(workSessionId: EntityId): Promise<CredentialsLoginSessionFinishResult>;
    /**
     * Service keys (`credentials.serviceKeys.*`) — keys the SERVER uses for this
     * member, today only the TypeSafe key behind ✦ Ask Jev. Pasted here, never
     * shown back beyond four characters, never given to an agent session.
     */
    serviceKeys(): Promise<CredentialsServiceKeysStatusView>;
    saveServiceKey(provider: ServiceKeyProviderName, apiKey: string): Promise<ServiceKeyView>;
    removeServiceKey(provider: ServiceKeyProviderName): Promise<CredentialsServiceKeyDeleteResult>;
    /**
     * SPACE credentials (`credentials.space.*`, 206/SC-3) — credentials the
     * SPACE owns, which every member may launch with (D3). Human-only like the
     * rest of this block. Every answer is metadata: a secret goes OUT in a
     * create or rekey body and never comes back (I5).
     *
     * Rights are the server's (D11: creator or space admin changes one; space
     * admin sets policy). A refusal arrives as a `forbidden` CollabError BEFORE
     * any vendor probe, so a caller renders its message, not a probe failure.
     */
    space: {
      list(spaceId: SpaceId): Promise<CredentialsSpaceListView>;
      create(spaceId: SpaceId, input: Omit<CredentialsSpaceCreateInput, 'clientMutationId'>): Promise<SpaceCredentialView>;
      rekey(credentialId: string, secret: string): Promise<SpaceCredentialView>;
      rename(credentialId: string, label: string): Promise<SpaceCredentialView>;
      setDefault(credentialId: string): Promise<SpaceCredentialView>;
      /** Revoke, then kill every live session on it whoever launched it (D7). */
      remove(credentialId: string): Promise<CredentialsSpaceDeleteResult>;
      policy(spaceId: SpaceId): Promise<CredentialsSpacePolicyView>;
      /**
       * Credentials release 1, S7: the space's readiness at TWO thresholds —
       * can-launch (per provider, for the caller) and can-poll (a space-owned
       * public GitHub credential). Metadata only; member-scoped.
       */
      readiness(spaceId: SpaceId): Promise<CredentialsSpaceReadinessView>;
      setPolicy(
        spaceId: SpaceId,
        provider: SpaceCredentialProviderName,
        allowedSources: CredentialPolicySource[] | null,
      ): Promise<CredentialsSpacePolicySetResult>;
      /**
       * W10b/W10d (doc 13 §7): ownership, visibility and the caller's own
       * default. The OWNER switches visibility and consent; the creator claims
       * a migrated row; every member sets their own default. All human-only;
       * a refusal is rendered with the server's reason text.
       */
      setVisibility(credentialId: string, visibility: SpaceCredentialVisibilityName): Promise<CredentialsSpaceSetVisibilityResult>;
      /**
       * 992: the owner shares a PRIVATE credential with one member. The grantee is
       * their account id OR their member entity id in the credential's space.
       */
      share(credentialId: string, granteeAccountId: string): Promise<CredentialsSpaceShareResult>;
      /** 992: the owner or a space admin withdraws a share; the grantee's sessions on it stop. */
      unshare(credentialId: string, granteeAccountId: string): Promise<CredentialsSpaceUnshareResult>;
      /** 992: every grantee to the owner or an admin; any other member sees only their own row. */
      shares(credentialId: string): Promise<CredentialsSpaceSharesView>;
      spaceDefaultConsent(credentialId: string, allowed: boolean): Promise<SpaceCredentialView>;
      claim(credentialId: string): Promise<SpaceCredentialView>;
      setMyDefault(credentialId: string): Promise<CredentialsSpaceMyDefaultResult>;
      clearMyDefault(spaceId: SpaceId, provider: SpaceCredentialStoredProviderName): Promise<CredentialsSpaceMyDefaultResult>;
      usage(credentialId: string): Promise<CredentialsSpaceUsageView>;
      /** "Add to this space as private" for the caller's own GitHub token (093). The body names no token. */
      addMine(spaceId: SpaceId, provider: 'github', label: string): Promise<SpaceCredentialView>;
    };
    /** The node's own fallback credentials (D9) — node admin only. */
    node: {
      status(): Promise<NodeCredentialsStatusView>;
      setPolicy(provider: SpaceCredentialProviderName, allowNode: boolean | null): Promise<NodeCredentialPolicyEntry>;
    };
  };

  /**
   * -- filesystem path grants (282, design doc 01a0fb62 §4) ------------------
   *
   * A node admin lets one member browse one folder root and pick projects from
   * it. Optional like `projectSetup`: a seam with no node behind it has none,
   * and the section says so instead of drawing an empty list.
   */
  pathGrants?: {
    /** Node admin: every grant; revoked ones when asked. */
    list(includeRevoked?: boolean): Promise<PathGrantListView>;
    create(accountId: string, rootPath: string, note?: string): Promise<PathGrantView>;
    revoke(grantId: string): Promise<PathGrantView>;
    /** Node admin: who a grant can be addressed to. */
    accounts(): Promise<NodeAccountListView>;
    /** Anyone: the caller's own live grants. */
    mine(): Promise<PathGrantListView>;
  };

  /** Server admin: whether the sessions a restart ended come back by themselves, and what became of each (480). */
  comeBack?: {
    read(): Promise<ComeBackView>;
    set(on: boolean): Promise<ComeBackSwitch>;
  };

  /**
   * -- space links (`spaceLinks.*`, W6, migrations 250/251) -------------------
   *
   * A link from a home space to a target space the viewer is also a member of.
   * `list` is open to every home member and carries no secret. Every write is
   * HUMAN-ONLY in SQL and at the facade: an agent is refused `forbidden` with
   * `details.reason === 'space_links_human_only'`. No answer here ever carries
   * the stored session — only the viewer's own row's metadata (`mine`).
   */
  spaceLinks: {
    list(spaceId: SpaceId): Promise<SpaceLinkView[]>;
    add(spaceId: SpaceId, targetSpaceId: string): Promise<SpaceLinkView>;
    login(linkId: EntityId): Promise<SpaceLinkView>;
    /** Replaces the stored session; the old one is revoked. */
    relogin(linkId: EntityId): Promise<SpaceLinkView>;
    /** Revokes the viewer's session and forgets the stored bytes. */
    logout(linkId: EntityId): Promise<SpaceLinkView>;
    /** Deletes the viewer's own row; the link stays for other members. */
    remove(linkId: EntityId): Promise<SpaceLinkView>;
    /** `spawnBudget` 0..100; omitted keeps the current budget. */
    setSpawn(linkId: EntityId, allowSpawn: boolean, spawnBudget?: number): Promise<SpaceLinkView>;
    /**
     * W7 `spaceLinks.audit`: the cross-space invokes made through this link —
     * the viewer's own rows, every row for a home admin (260). No token, no
     * body: op, result, reason and the ids involved.
     */
    audit(linkId: EntityId): Promise<SpaceLinkAuditEntry[]>;
    /**
     * 278 (D2): the TARGET side, for an admin of `spaceId` (anyone else is
     * refused `forbidden`). The links INTO the space, the calls made through
     * them (scoped to this space), and revoke/restore — the two writes are
     * human-only like every link write.
     */
    inbound: {
      list(spaceId: SpaceId): Promise<SpaceLinkInboundView[]>;
      /** Newest first; `linkId` narrows it to one link. */
      audit(spaceId: SpaceId, linkId?: EntityId): Promise<SpaceLinkInboundAuditEntry[]>;
      revoke(spaceId: SpaceId, linkId: EntityId): Promise<SpaceLinkInboundView>;
      restore(spaceId: SpaceId, linkId: EntityId): Promise<SpaceLinkInboundView>;
    };
  };

  /**
   * -- cross-space references (`entities.refs.*`, L3, migration 279) ----------
   *
   * An entity's pointers into linked spaces. Not edges: edges never cross
   * spaces (D3). Each carries a kind and title SNAPSHOT; `live` is set only
   * when the viewer can read the target entity now. Agents add them through
   * their human's signed-in link (`tm8 entity ref add`); the UI reads and
   * removes.
   */
  crossSpaceRefs: {
    list(entityId: EntityId): Promise<CrossSpaceRef[]>;
    remove(entityId: EntityId, refId: string): Promise<CrossSpaceRefRemoved>;
  };

  /**
   * -- remote servers (`servers.*`, W8, migration 261) ------------------------
   *
   * A `server` entity lives in a home space. `get` and `probe` are open to its
   * home members; `adopt` and `remove` are HUMAN-ONLY in SQL. No answer carries
   * a gate token — `mine` is the caller's gate-session metadata only.
   */
  servers: {
    get(serverId: EntityId): Promise<ServerView>;
    /** Reachability through the SSRF-guarded client; the answer is recorded. */
    probe(serverId: EntityId): Promise<ServerProbeView>;
    remove(serverId: EntityId): Promise<ServerView>;
  };

  /**
   * `actions.list` (tm8.actions.v2) for one context entity: what THIS actor
   * may do on it right now. The panel's verb bar reads this and nothing else
   * to decide which verbs are live — never a hardcoded list.
   */
  actions: {
    list(contextEntityId: EntityId): Promise<ActionRows>;
  };

  // -- liveness (Delta 2, LLD C-1 / §9) --------------------------------------
  liveness: {
    /** Force a fresh read now (also runs on the LLD §9 cadence). */
    refresh(spaceId: SpaceId): Promise<LivenessSnapshot>;
    onChange(cb: (snap: LivenessSnapshot) => void): Unsubscribe;
    /** THE predicate — the only place liveness truth is computed (R-UI-5).
     *  Accepts both vocabularies (Amendment 1): tasks carry WorkStatus, work
     *  sessions carry WorkSessionStatus — 'running' lives in the latter. */
    statusOf(session: { id: EntityId; status: WorkStatus | WorkSessionStatus | null }): SessionLiveness;
  };
}

/**
 * Extra controls on the FIXTURE implementation only (LLD §10 + FE consensus
 * attachment: setConnection / setLiveness / triggerResync). Lets the gate
 * screen demo the honesty states and the hydration-replay path on demand.
 */
/**
 * Every outcome `commands.mergePullRequest` can produce, as one word a test
 * can name. The first group is the op's OBSERVED-FACT vocabulary
 * (`details.reason`); the second is its tail — codes that carry no `reason`,
 * so a caller that keys off `reason` alone renders an empty refusal for them;
 * and `not_implemented` is the 501 an older node answers, which is a state to
 * render, not an error to log.
 */
export type FixturePrMergeGuard =
  | 'available'
  | 'not_open' | 'conflicted' | 'head_unknown' | 'ci_red' | 'ci_running' | 'ci_unknown' | 'no_github_credential'
  | 'forge_blocked' | 'head_moved'
  | 'not_found' | 'unauthorized' | 'rate_limited' | 'upstream_unavailable'
  | 'not_implemented';

export interface FixtureControls {
  setConnection(state: ConnectionState): void;
  setLiveness(spaceId: SpaceId, liveEntityIds: string[], nodeBootId?: string): void;
  triggerResync(spaceId: SpaceId): void;
  setPrMergeGuard(guard: FixturePrMergeGuard): void;
  /** Script `launch.suggest`: every group ok, one group failed, no key, or a 501 node. */
  setJevScenario(scenario: FixtureJevScenario): void;
  /** Hold each Ask Jev answer this long (ms), so the asking state is visible. */
  setJevDelay(ms: number): void;
  /** Every `launch.suggest` input received, in order. */
  jevRequests(): readonly LaunchSuggestInput[];
}

export interface FixtureSeam extends Seam {
  fixtureControls: FixtureControls;
}

/**
 * The window side of the Workspace remote bridge (Spec C §1). Frames ride the
 * events socket the page already holds; there is no second connection.
 */
export interface WorkspaceBridgePort {
  /** Send one `workspace.*` control frame; false when the socket is not open. */
  send(frame: import('./real/socket').WorkspaceBridgeFrame): boolean;
  /** A command the node forwarded to this page (filter by `instanceId`). */
  onCommand(cb: (frame: import('@tm8/contract').WorkspaceBridgeCommandFrame) => void): Unsubscribe;
  /** The socket opened (first time and every reconnect): register again. */
  onOpen(cb: () => void): Unsubscribe;
  /** Spec D: the stored workspace (state / applied / draft) for this identity's windows. */
  onSync?(cb: (frame: import('./real/socket').WorkspaceSyncFrame) => void): Unsubscribe;
  /** True while the socket is open (the sync is online). */
  isOpen?(): boolean;
  /** The socket went live (true) or down (false): the switcher is offline-disabled (S13). */
  onStatus?(cb: (online: boolean) => void): Unsubscribe;
  /** Multiple workspaces (API doc 01a115c4 §5): the HTTP management ops. */
  manage?: WorkspaceManagePort;
}

/**
 * Craft-scoped workspaces (lane L3, doc 01a1255d §3 Persistence): one hidden
 * workspace per (space, identity, craft), whose `open` / `position` are also
 * the Craft top bar's open-craft tabs. Every call addresses the caller's own.
 */
export interface CraftWorkspacesPort {
  list(spaceId: string): Promise<import('@tm8/contract').CraftWorkspaceListResult>;
  /** Get-or-default: no write on read. */
  get(spaceId: string, craftId: string): Promise<import('@tm8/contract').CraftWorkspace>;
  command(
    spaceId: string,
    craftId: string,
    input: import('@tm8/contract').CraftWorkspaceCommandInput,
  ): Promise<import('@tm8/contract').CraftWorkspaceCommandResult>;
  /** `craft.workspace` / `craft.workspaces` frames for this identity's windows. */
  onPush(cb: (frame: import('./real/socket').CraftWorkspacePushFrame) => void): Unsubscribe;
}

/** The HTTP `workspace.*` management ops, scoped to one call's space. */
export interface WorkspaceManagePort {
  list(spaceId: string): Promise<import('@tm8/contract').WorkspaceListResult>;
  create(spaceId: string, input: { name?: string; color?: import('@tm8/contract').WorkspaceColor | null }): Promise<import('@tm8/contract').WorkspaceManageResult>;
  update(
    spaceId: string,
    workspaceId: string,
    input: { name?: string; color?: import('@tm8/contract').WorkspaceColor | null },
  ): Promise<import('@tm8/contract').WorkspaceManageResult>;
  reorder(spaceId: string, workspaceId: string, beforeWorkspaceId: string | null): Promise<import('@tm8/contract').WorkspaceManageResult>;
  remove(spaceId: string, workspaceId: string, discard: boolean): Promise<import('@tm8/contract').WorkspaceManageResult>;
  switch(spaceId: string, workspaceId: string, expectedActiveWorkspaceId: string | null): Promise<import('@tm8/contract').WorkspaceManageResult>;
  /** §5.12: answer an agent's prompt (accept = Switch / Delete, decline = Stay / Keep); `discard` is F1's. */
  resolvePrompt(spaceId: string, promptId: string, choice: 'accept' | 'decline', discard: boolean): Promise<import('@tm8/contract').WorkspaceManageResult>;
}
