import { CLAUDE_CONNECTORS_LIMIT } from './claude-connectors.js';
import { McpServerEntitySchema, McpSelectionsSchema } from './mcp.js';
import { ToolEntitySchema, ToolRunSchema } from './tools.js';
import { BridgeDeliverySchema, BridgeEntitySchema, MessageBridgeViewSchema } from './bridges.js';
import { ENTITY_LABELS_MAX, EntityLabelsPatchSchema, LabelEntitySchema } from './labels.js';
import { WORKSPACE_WINDOW_CAPS } from './workspace-bridge.js';
/**
 * Zod schemas for every contract shape — the single validation source
 * (server input validation, CLI `--json`, conformance response assertions,
 * future MCP tool schemas all derive from here).
 *
 * Every schema is compile-bound to its type in ./contract.ts via
 * `z.ZodType<T>` annotations, so a schema that drifts from the declared DTO
 * fails `tsc`. DTO schemas are `.strict()` — an unexpected field in a server
 * response is contract drift, not garnish. Command-input schemas are also
 * `.strict()`: an unknown field is a typo, not a no-op (foundation validation
 * conventions, DEF-1/2/3).
 */
import { z } from 'zod';
import { isOperationName } from './catalog.js';
import type { OperationName } from './catalog.js';
import {
  COLLECTION_TREE_LEVEL_MAX,
  COLLECTION_TREE_MAX_DEPTH,
  MAX_CONTROL_FRAME_SPACES,
  PROJECT_FOLDER_UPLOAD_MAX_DIRECTORIES,
  PROJECT_FOLDER_UPLOAD_MAX_FILES,
  PROJECT_FOLDER_UPLOAD_MAX_PATH_BYTES,
  PROJECT_FOLDER_UPLOAD_MAX_TOTAL_BYTES,
  SHA256_HEX_RE,
  SPAWN_SELECTION_GROUP_LIMIT,
  EXECUTION_NEW_TASK_TITLE_MAX,
} from './contract.js';
import { ArtifactManifestSchema } from './artifact-manifest.js';
import {
  STYLE_MAX_DOC_BYTES,
  STYLE_MAX_VARS,
  STYLE_SCHEMA_VERSION,
  formatStyleRef,
  parseStyleRef,
} from './style.js';
import type {
  BuiltinStyle,
  BuiltinStyleId,
  StyleDoc,
  StyleRef,
  StyleTokenTable,
  StyleWarning,
} from './style.js';
import { STYLE_MAX_VAR_LENGTH } from './style-registry.js';
import { STYLE_MAX_CSS_BYTES } from './style-css.js';
import { BUILTIN_STYLES } from './builtins/index.js';
import { FormQuestionRowSchema, FormSectionRowSchema, FormSettingsSchema, FormStatusSchema } from './forms.js';
import { EntityContextStorySchema, StoryContentSchema, StoryStateSchema } from './story.js';
import { CraftContentSchema, CraftStateSchema, EntityContextCraftApprovalSchema, EntityContextCraftPageSchema } from './craft.js';
import { CraftPageRoleSchema } from './craft-product.js';
import { TaskProgressSchema } from './progress.js';
import type { ChatCredentialDisplay, ChatCredentialIntent, ChatRuntimeState } from './chat-runtime.js';
import {
  SELECTION_HEADER_KINDS,
  SELECTION_HEADER_SOURCES,
  type ClearEntityHeaderInput,
  type EntityHeaderResult,
  type EntityHeaderView,
  type HeaderTextInput,
  type SetEntityHeaderInput,
} from './selection-header.js';
import type { SameShape } from './launch-suggest.js';
import type {
  ArtifactsCreateInput, ArtifactsPreviewStartInput,
  ArtifactsPublishInput, ArtifactsRestoreInput,
} from './artifact-manifest.js';
import type {
  AcceptanceCriterion, ActionDiscoveryResult, ActivateInteractionProfileInput,
  AmendmentErrorReason,
  ActivityItem, ActorSummary, AddMessageAttachmentsInput,
  AuthAccountView, AuthClaimInput, AuthClaimReissueResult, AuthClaimResult, AuthClaimStatusResult,
  MetaGetResult,
  AuthInviteSignupInput, AuthInviteSignupResult,
  AuthLoginInput, AuthLoginResult, AuthLogoutInput,
  AuthLogoutResult, AuthPasswordChangeInput, AuthPasswordChangeResult,
  AuthSessionGetResult, AuthSessionListing, AuthSessionsListInput, AuthSessionsListResult,
  AuthSessionsRevokeResult, AuthSessionView, AuthSignupInput, AuthSpaceEnterInput, AuthSpaceEnterResult,
  SpacePasswordLockInput, SpacePasswordResetInput, SpacePasswordSetRequiredInput,
  AuthSignupResult, ChannelTab, ChatContextFrame, ChatStepFrame, ChatTurnFrame, ChatTurnUsage,
  ClosedPromptPolicy, CollectionAddItemInput, CollectionGroup, CollectionQuery, CollectionResult,
  CollectionTree, CollectionTreeLevel, CollectionTreeOption,
  CommandContext, CommandErrorCode, CommandResult, CompleteTaskInput,
  ContainerLifecycle, ContainerLifecycleInput, ContainerMount, ContainerMountInput,
  ContainerNetworkPolicy, ContainerProviderDescriptor, ContainerSpec, ContainerSpecInput,
  ContainerSurfaceSpec,
  ContainersAttachInput, ContainersBrowserEndpointInput,
  ContainersCreateInput, ContainersComputerInput, ContainersDestroyInput,
  ContainersExposeInput, ContainersForkInput, ContainersLifecycleInput,
  ContainersLogsResult, ContainersPolicySetInput, ContainersPoolsSetInput,
  ContainersProvidersListResult, ContainersRunInput, ContainersRunResult,
  ContainersSnapshotInput, ContainersTerminalStartInput, ContainersTerminalStartResult,
  ContainersUnexposeInput, ContainersUpdateInput, SurfaceAttachGrant,
  ComposerInteractionPolicy, Connections, CorrectProjectAssociationInput,
  CreateEdgeInput, CreateEntityInput, CreateSpaceInput, CreateTaskInput, CreateVoiceTokenInput,
  CredentialConnectionView, CredentialProviderName, CredentialRoutingView, CredentialsDeleteInput,
  CredentialsDeleteResult, CredentialsLoginSessionFinishInput,
  CredentialsLoginSessionFinishResult, CredentialsLoginSessionStartInput,
  CredentialsLoginSessionStartResult, CredentialsStatusView,
  CredentialsServiceKeyDeleteInput, CredentialsServiceKeyDeleteResult,
  CredentialsServiceKeyPutInput, CredentialsServiceKeysStatusView,
  ServiceKeyProviderName, ServiceKeyView,
  CredentialPolicySource, CredentialsSpaceCommandInput, CredentialsSpaceCreateInput,
  CredentialsSpaceDeleteResult, CredentialsSpaceListView, CredentialsSpacePolicySetInput,
  CredentialsSpacePolicySetResult, CredentialsSpacePolicyView, CredentialsSpaceReadinessView, CredentialSeedingView, CredentialsSpaceRekeyInput,
  CredentialsSpaceRenameInput, CredentialsSpaceSetVisibilityInput, CredentialsSpaceShareInput, CredentialsSpaceAddMineInput, CredentialsSpaceDefaultConsentInput,
  NodeCredentialPolicyEntry, NodeCredentialStatusEntry,
  NodeCredentialsPolicySetInput, NodeCredentialsStatusView, NodeMetricsView, SpaceCredentialPolicyEntry,
  NodeAccountListView, NodeAccountView, PathGrantCreateInput, PathGrantListView, PathGrantRevokeInput, PathGrantView,
  SpaceCredentialProviderName, SpaceCredentialShape, SpaceCredentialStatus, SpaceCredentialView,
  ServerOnlyCredentialProviderName, SpaceCredentialStoredProviderName,
  CustomEntityKind, CustomFieldDef, CustomFieldValue, DeleteMessageInput,
  DeliverySummary, EdgeCorrectionResult, EdgeGroup, EdgeView,
  EntityBadges, EntityCapabilities, EntityConnectionsQuery, EntityContent,
  EntityContextQuery, EntityContextResult, EntityContextV2View, EntityContextView, EntityCounters, EntityDetail,
  EntityHeaderReadMode,
  EntityFeedPage, EntityFeedQuery, EntityKind, EntityKindCreateInput,
  EntityKindDef, EntityKindUpdateInput, EntityStaleness, EntityState, EntitySummary, ErrorCode,
  ErrorDetails, ExecutionDispatchInput, ExecutionDispatchResult,
  ExecutionDispatchNewTask, ExecutionNewTask, ExecutionDispatcherRow, ExecutionDispatchers,
  ExecutionSpawnResult,
  ExecutionSpawnLaunch,
  ExecutionPromptInput, ExecutionResumeInput, ExecutionSpawnInput, SpawnSelection,
  ExecutionSessionsShareInput,
  ExecutionStreamsAttachInput, ExecutionTerminateInput, ExecutionCompleteInput, ReleaseInput,
  ExecutionGitCheckpointInput, ExecutionGitRollbackInput, ExecutionGitCommitInput, ExecutionGitMergeInput,
  ExecutionGitCherryPickInput, ExecutionGitBranchInput, ExecutionGitStashInput,
  ExecutionGitStageInput,
  FeedItem, FeedPolicy,
  FileAttachment, FileUploadCompleteInput, FileUploadGrant, FileUploadInitInput,
  GateTaskInput,
  TickCriteriaInput,
  GraphEdgeView, GraphQuery, GraphResult, GrantPointsInput, HandoffListQuery, HandoffView,
  Hierarchy, HomeSnapshot, IdentityProfileContacts, IdentityProfileUpdateInput, IdentityProfileView,
  InboxListQuery, InboxMarkReadInput, InboxRecipient,
  InteractionProfileDraft, InteractionProfilePinView, InteractionProfilePreview,
  InteractionProfileView, LeaderboardRow, LinkCommitInput, LinkedPullRequestBadge, LinkPrInput,
  LiveWork, TaskLiveSession, MenuConfig, MenuConfigPayload, MenuGroup, MenuItem, MenuLeaf,
  Mention, MessageBatchResult, MessageDeliveryDisposition,
  MessageDeliveryQuery, MessageDeliveryRecord,
  MessageChatTurnRecord, MessageDeliveryView, MessagePart, MessageView, MoveEntityInput,
  NavChannelNode,
  NotificationItem, Page, PaletteAction, ActionRows, ActionDiscoveryPage, ActionListResult, PatchEdgeInput, PatchEntityInput,
  PatchMessageInput, PatchTaskInput, PlacementInput, PointEventView,
  PostMessageInput, PostMessageWireInput, PresenceSnapshot, SetChatModelInput,
  SetChatModelResult, StartChatInput, ChatCredentialSelection, SetChatCredentialsInput, SetChatCredentialsResult,
  InterruptChatInput, InterruptChatResult,
  PersonalStyleCreateInput, PersonalStyleUpdateInput, PersonalStyleDeleteInput, StylePushInput,
  StylePullInput, StyleRemoveInput, StylesResolveInput, StylePrefsSetInput, SpaceStyleDefaultSetInput,
  StartChatResult,
  PreviewInteractionProfileInput, ProfileValidationIssue, ProfileValidationView,
  CommitSessionAttribution,
  ProjectBlameHunk, ProjectBranch, ProjectBranchTopology,
  ProjectCreateInput, ProjectDefaults, ProjectDirectoryEntry, ProjectDirectoryListing,
  ProjectFileAttachInput, ProjectFileBlame, ProjectFileEntry, ProjectFileHistory,
  ProjectFileListing, ProjectFileReadResult, ProjectFileRevision, ProjectRevisionDiff,
  ProjectFolderUploadAbortInput, ProjectFolderUploadCompleteInput,
  ProjectFolderUploadEntry, ProjectFolderUploadFileGrant, ProjectFolderUploadGrant,
  ProjectFolderUploadInitInput, ProjectFolderUploadResult,
  ProjectLinkInput, ProjectResource,
  SpaceProject, SpaceProjectCreateInput, ProjectCloneInput, ProjectCloneJob, GateFolder, GateFolderGrant, GateFolderCreateInput, GateFolderCreateResult,
  ProjectTrustLevel, ProjectUpdateInput, ProposeInteractionProfileInput,
  PullInput, PullState, ReactionInput, RemoveMessageAttachmentsInput,
  RetireInteractionProfileInput, SavedView, SavedViewInput, SendHandoffInput,
  ServerConnection, ServerConnectionCreateInput, ServerConnectionDeleteInput,
  SetDefaultChannelInput, SetSpaceProfileDefaultInput,
  AttentionRequest, AttentionRequestListQuery, AttentionRequestMutationResult,
  CreateAttentionRequestInput, UpdateAttentionRequestInput, ResolveEntityAttentionInput,
  MarkAttentionSeenInput, UnresolveAttentionBatchInput, WithdrawAttentionRequestInput,
  RaiseAttentionSignalInput, ClearAttentionSignalInput, AttentionSignal,
  KindCounts, SpaceKindCounts,
  SetTeammateProfileDefaultInput, ShareProjectionEnvelope, SpaceNavigation,
  SpaceProfileDefaultView, SpaceSettings, SpaceSettingsView, SpaceSummary,
  ExecutionLiveness, SessionJournalCall, SessionJournalPage, SessionJournalRecord,
  SessionLaunchRecord,
  SessionFileChange, SessionFileChanges, SessionFileHunk,
  SessionTranscriptEntry, SessionTranscriptPage, SessionTranscriptStats,
  SessionTranscriptStuck, SessionTranscriptContext, TranscriptGrewFrame,
  ResolveInviteInput, SpaceMemberRole, SpawnWorkdir, StatusCategory, StreamAttachGrant, TaskAxis, TaskAxisInput, TaskWorkflow, TaskWorkflowInput,
  Workflow, WorkflowInput, WorkflowState, WorkflowStateInput, WorkflowTransition, WorkflowTransitionInput,
  TeammateProfileDefaultView, ToolDiscoveryPolicy, TrackingPrMergeInput, TrackingRefreshInput,
  ResultWarning, UndoToken, UpdateInteractionProfileDraftInput, UpdateMemberRoleInput, UpdateMenuInput,
  UpdateSpaceInput, ValidateInteractionProfileInput, VoiceParticipant, VoiceRoomsFrame, VoiceTalkInput, VoiceTokenGrant, WithdrawHandoffInput,
  ExecutionTerminalStartInput,
  WorkInput, WorkSessionDriveMode, WorkSessionEndedKind, WorkSessionOutcome, WorkSessionOutcomeSource, ClaimEndReason, WorkSessionKind, WorkSessionShareMode, WorkSessionStatus, WorkSessionBootPhase, WorkSessionBootState, WorkSessionWorkdirMode, WorktreeStatus, WorkspaceControlAck, WorkspaceControlFrame,
  WorkspaceEvent,
} from './contract.js';
import type { WireErrorBody } from './envelope.js';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

export const IsoTimestamp = z.string().regex(ISO_TIMESTAMP_RE, 'must be an ISO-8601 UTC timestamp');
export const EntityIdSchema = z.string().min(1);
export const SpaceIdSchema = z.string().min(1);
export const CursorSchema = z.string().min(1);

function uniqueArray<T extends z.ZodTypeAny>(item: T, minimum = 0, maximum?: number) {
  let schema = z.array(item).min(minimum);
  if (maximum !== undefined) schema = schema.max(maximum);
  return schema.refine((values) => new Set(values.map((value) => JSON.stringify(value))).size === values.length,
    'items must be unique');
}

/**
 * A style document as it sits in a STORED row or an event (284): the same
 * `StyleDocSchema`, typed input = output so it fits the strict
 * `z.ZodType<T>` unions below (`StyleDocSchema`'s own input is `unknown`
 * because it accepts a doc that omits `css`). Lazy because `StyleDocSchema`
 * is declared at the end of this file.
 */
const StoredStyleDocSchema = z.lazy(() => StyleDocSchema) as unknown as z.ZodType<StyleDoc>;

export const CoreEntityKindSchema = z.enum([
  'channel', 'task', 'message', 'member', 'team_member',
  'doc', 'file', 'spell', 'skill', 'pull_request', 'commit',
  'work_session', 'collection', 'project', 'interaction_profile',
  'voice_channel',
  'memory',
  'worktree',
  'artifact',
  'loop',
  // Craft P1 (2026-08-16): the graph/blueprint kind — one row holding
  // vertices AND edges, content-discriminated by graphType (R1/R3).
  'graph',
  // Chat as an Entity (2026-09-03, migration 176). Not in
  // `CreatableEntityKind`: `chat.start` is its only door.
  'chat',
  // Containers (177): a machine an agent runs in or drives.
  'container',
  // Drawings (194): an Excalidraw canvas as an entity.
  'drawing',
  // Forms (209). Not in `CreatableEntityKind`: `forms.create` is its door.
  'form',
  // Space credentials (W10a). Not creatable: credentials.space.* is its door.
  'credential',
  // Space links (250/251, W6). Not in `CreatableEntityKind`: `spaceLinks.add`
  // is its door. `server` is registered with it and has no door in W6.
  'space_link',
  'server',
  // Stories (283): roots by `contains`, the rest follows. Creatable through
  // the generic envelope.
  'story', 'mcp_server', 'tool',
  // Space styles (284). Not in `CreatableEntityKind`: `styles.push` is its door.
  'style',
  // Crafts (304; renamed from design in 322): ordered pages by `contains`. Creatable through the generic
  // envelope.
  'craft',
  // Bridges (395). Not in `CreatableEntityKind`: `bridges.create` is its door.
  'bridge',
  // Labels (410). Not in `CreatableEntityKind`: `labels.create` is its door.
  'label',
]);

export const CustomEntityKindSchema = z.custom<CustomEntityKind>(
  (v) => typeof v === 'string' && v.startsWith('c:') && v.length > 2,
  'custom kinds are namespaced "c:<name>"',
);

/**
 * Input-only kind aliases. `design` was renamed `craft` by migration 322
 * (2026-10-10); it is still ACCEPTED wherever a kind is input, and never
 * output. DEPRECATED: remove the alias on or after {@link KIND_ALIAS_UNTIL}.
 */
export const KIND_ALIASES: Readonly<Record<string, z.infer<typeof CoreEntityKindSchema>>> = Object.freeze({ design: 'craft' });
export const KIND_ALIAS_UNTIL = '2027-01-08';

/** Maps a deprecated kind alias to its kind; any other value passes through untouched. */
export function normalizeKindAlias<T>(value: T): T {
  return (typeof value === 'string' && Object.hasOwn(KIND_ALIASES, value) ? KIND_ALIASES[value] : value) as T;
}

/**
 * `schema`, accepting the kind aliases on input. Typed as `schema` itself: an
 * alias is still a kind string, and the parsed output never carries it. The
 * runtime value is a ZodEffects, so `.options`/`.exclude` are not available on
 * the result — derive from the inner schema instead.
 */
function acceptingKindAliases<S extends z.ZodTypeAny>(schema: S): S {
  return z.preprocess(normalizeKindAlias, schema) as unknown as S;
}

export const EntityKindSchema: z.ZodType<EntityKind> =
  acceptingKindAliases(z.union([CoreEntityKindSchema, CustomEntityKindSchema]));

/**
 * Craft P1 — the lean blueprint vocabulary (rulings R1-R3), SOFT by design.
 * A node is `{id, ref?, spec?}`: `id` is the ROW-LOCAL key edges name, `ref`
 * the entity id when the node is a reference, `spec` the sketch when it is
 * not. See `GraphNode` in contract.ts for the full pin and its legacy
 * aliases. `passthrough` everywhere: the orchestrating agent interprets, and
 * the schema only keeps the shapes recognizably graph-ish.
 *
 * The ONE thing this door refuses is the mistake that caused the defect: a
 * `ref` that is not an entity id. `ref` is now the sole word meaning "this
 * exists", so it must be typed, or the ambiguity walks straight back in.
 */
const ENTITY_ID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GraphNodeRefSchema = z.string().regex(
  ENTITY_ID_FORM,
  '`ref` must be an entity id — use `id` for the row-local key edges name',
);

export const GraphNodeInputSchema = z.object({
  /** Row-local key — the edge namespace. NOT an entity id. */
  id: z.string().min(1).optional(),
  /** Present ⇔ this node references a real entity. */
  ref: GraphNodeRefSchema.optional(),
  spec: z.object({
    kind: acceptingKindAliases(z.string().min(1)).optional(),
    title: z.string().optional(),
    hint: z.string().optional(),
  }).passthrough().optional(),
  /** @deprecated legacy alias for `id`; honored, and it wins over `id`. */
  key: z.string().min(1).optional(),
  /** @deprecated legacy alias for `ref`. */
  entityId: GraphNodeRefSchema.optional(),
}).passthrough();

export const GraphEdgeInputSchema = z.object({
  src: z.string().min(1).optional(),
  dst: z.string().min(1).optional(),
  type: z.string().optional(),
  note: z.string().optional(),
}).passthrough();

/**
 * What `entities.create`/`entities.patch` accept as a `graph` row's content —
 * the door-side twin of the read arm below. Everything optional: a patch may
 * carry only the members it changes, and a graphType this schema has never
 * heard of is a future type, not an error (R3).
 */
export const GraphContentInputSchema = z.object({
  graphType: z.string().min(1).optional(),
  nodes: z.array(GraphNodeInputSchema).optional(),
  edges: z.array(GraphEdgeInputSchema).optional(),
  layout: z.record(z.object({ x: z.number(), y: z.number() }).passthrough()).nullable().optional(),
  source: z.string().nullable().optional(),
  /**
   * THE MATERIALIZE WRITE-BACK (Craft Foundations): `{nodeId: entityId}`. The
   * door sets `ref` on each named node (its `spec` kept) instead of making the
   * orchestrator restate every node. Values are checked by `applyGraphLinks`,
   * which names every bad key; never persisted as a member of its own.
   */
  link: z.record(z.unknown()).optional(),
}).passthrough();

/**
 * 194 — the drawing write door's input. Every member optional because a patch
 * carries only what changed: the debounced editor sends `elements` and
 * `appState` and never restates the title, and `null` MERGES in the door.
 *
 * The element shape is deliberately unpinned (`z.record(z.unknown())`): an
 * Excalidraw element is ~30 fields of upstream's private shape, so pinning it
 * would make every Excalidraw release a contract change for no safety we act
 * on. The CONTAINER types are pinned, which is also what the doors check.
 */
export const DrawingContentInputSchema = z.object({
  format: z.string().min(1).optional(),
  elements: z.array(z.record(z.unknown())).optional(),
  appState: z.record(z.unknown()).optional(),
  files: z.record(z.unknown()).optional(),
}).passthrough();

export const WorkStatusSchema = z.enum(['open', 'pulled', 'working', 'in_review', 'done', 'blocked', 'cancelled']);
/**
 * The closed four. `z.ZodType<StatusCategory>` on purpose: the annotation makes
 * the enum and the union fail to compile the moment they disagree, which is the
 * only guard against a fifth category entering through the schema alone.
 */
export const StatusCategorySchema: z.ZodType<StatusCategory> =
  z.enum(['to_do', 'in_progress', 'done', 'cancelled']);
export const VisibilitySchema = z.enum(['space', 'restricted']);
export const PrioritySchema = z.enum(['low', 'medium', 'high', 'urgent']);
export const WorkSessionStatusSchema: z.ZodType<WorkSessionStatus> =
  z.enum(['spawning', 'running', 'idle', 'exited', 'failed']);
/** Mirrors `work_sessions.boot_phase`'s CHECK exactly — 404. */
export const WorkSessionBootPhaseSchema: z.ZodType<WorkSessionBootPhase> =
  z.enum(['admitted', 'lane', 'briefing', 'agent', 'live', 'failed']);
export const WorkSessionShareModeSchema: z.ZodType<WorkSessionShareMode> =
  z.enum(['none', 'space', 'explicit']);
/**
 * Mirrors `work_sessions.drive_mode`'s CHECK exactly — 187.
 *
 * TWO values, not three, and deliberately not a mirror of share_mode: watching
 * has a per-person future ('explicit') that typing does not, and giving drive a
 * value the gate does not read would be the same inert vocabulary 187's header
 * complains about.
 */
export const WorkSessionDriveModeSchema: z.ZodType<WorkSessionDriveMode> =
  z.enum(['owner', 'space']);
/** Mirrors `work_sessions.session_kind`'s CHECK exactly — 083, widened by 101. */
export const WorkSessionKindSchema: z.ZodType<WorkSessionKind> =
  z.enum(['agent', 'credential', 'shell', 'container_exec', 'tool']);
/** Mirrors `work_sessions.workdir_mode`'s CHECK exactly — 001, widened by 015. */
export const WorkSessionWorkdirModeSchema: z.ZodType<WorkSessionWorkdirMode> =
  z.enum(['project', 'worktree', 'scratch']);
/** Mirrors `work_sessions.ended_kind`'s CHECK exactly — 171, widened by 177 and 299. */
export const WorkSessionEndedKindSchema: z.ZodType<WorkSessionEndedKind> =
  z.enum([
    'exited_clean',
    'stopped_by_operator',
    'server_restart',
    'out_of_memory',
    'crashed',
    'container_stopped',
    'runtime_lost',
    'lost',
    'credential_revoked',
    'unknown',
  ]);
/** Mirrors `work_sessions.outcome`'s CHECK exactly — 299. */
export const WorkSessionOutcomeSchema: z.ZodType<WorkSessionOutcome> =
  z.enum(['open', 'completed', 'stopped']);
export const WorkSessionOutcomeSourceSchema: z.ZodType<WorkSessionOutcomeSource> =
  z.enum(['self', 'operator', 'backfill']);
export const ClaimEndReasonSchema: z.ZodType<ClaimEndReason> = z.enum([
  'task_done', 'task_cancelled', 'released', 'session_completed', 'session_stopped', 'task_reset', 'backfill',
]);
export const WorktreeStatusSchema: z.ZodType<WorktreeStatus> =
  z.enum(['active', 'merged', 'abandoned', 'deleted']);

// ---------------------------------------------------------------------------
// Actors, counters
// ---------------------------------------------------------------------------

export const ActorSummarySchema: z.ZodType<ActorSummary> = z.object({
  id: EntityIdSchema,
  kind: z.enum(['member', 'team_member', 'work_session', 'bridge']),
  displayName: z.string(),
  avatar: z.string().nullable().optional(),
  role: z.string().nullable().optional(),
  ownerMemberId: EntityIdSchema.optional(),
  isAgent: z.boolean(),
  via: z.object({
    sessionId: EntityIdSchema.optional(),
    bridgeId: EntityIdSchema.optional(),
    participant: z.object({ displayName: z.string(), avatar: z.string().nullable().optional() }).strict().optional(),
  }).strict().optional(),
  memberStatus: z.enum(['left', 'removed']).optional(),
}).strict();

export const EntityCountersSchema: z.ZodType<EntityCounters> = z.object({
  likes: z.number().int().nonnegative(),
  dislikes: z.number().int().nonnegative(),
  stars: z.number().int().nonnegative(),
  points: z.number().int(),
  messages: z.number().int().nonnegative(),
  // 112, additive-optional: older durable counter events have only the total.
  humanMessages: z.number().int().nonnegative().optional(),
  agentMessages: z.number().int().nonnegative().optional(),
  // 108, additive-optional: absent = a pre-108 node never counted, no claim.
  docs: z.number().int().nonnegative().optional(),
  memories: z.number().int().nonnegative().optional(),
  // 329, additive-optional on the same terms as 108's pair.
  prs: z.number().int().nonnegative().optional(),
  artifacts: z.number().int().nonnegative().optional(),
  drawings: z.number().int().nonnegative().optional(),
  // 331: launched sessions, same terms.
  sessions: z.number().int().nonnegative().optional(),
  viewerReaction: z.enum(['like', 'dislike', 'star']).nullable(),
}).strict();

// ---------------------------------------------------------------------------
// Recursive DTO cluster: EntitySummary / state / badges / detail / edges
// ---------------------------------------------------------------------------

export const CustomFieldValueSchema: z.ZodType<CustomFieldValue> =
  z.union([z.string(), z.number(), z.boolean(), z.null()]);

export function pageOf<T>(item: z.ZodType<T>): z.ZodType<Page<T>> {
  return z.object({
    items: z.array(item),
    nextCursor: CursorSchema.nullable(),
    total: z.number().int().nonnegative().optional(),
  }).strict();
}

export const SkillIndexEntrySchema = z.object({
  entityId: z.string(), name: z.string(), description: z.string(),
  provider: z.enum(['claude', 'agents', 'codex', 'hermes', 'tm8']),
  level: z.enum(['system', 'admin', 'user', 'project', 'nested', 'plugin', 'synced', 'session', 'space']),
  sourcePath: z.string().optional(), loadPointer: z.string(), native: z.boolean(), hash: z.string().optional(),
  allowImplicitInvocation: z.boolean().optional(),
  viaTaskId: z.string().optional(),
}).strict();
export const EffectiveSkillsSchema = z.object({
  native: z.array(SkillIndexEntrySchema), indexed: z.array(SkillIndexEntrySchema),
  skipped: z.array(z.object({ entityId: z.string(), name: z.string(), hash: z.string().optional(), sourcePath: z.string().optional(), reason: z.string() }).strict()),
  scannedAt: z.string().nullable(),
}).strict();

/** W10a: a credential entity's state and content share one allow-list. */
const CredentialEntityFactsSchema = z.object({
  kind: z.literal('credential'),
  provider: z.string().min(1),
  shape: z.string().min(1),
  visibility: z.enum(['private', 'public']),
  status: z.string().min(1),
  ownerAccountId: z.string().nullable(),
}).strict();

export const EntityStateSchema: z.ZodType<EntityState> = z.lazy(() => z.union([
  z.object({
    kind: z.literal('task'),
    status: WorkStatusSchema,
    priority: PrioritySchema,
    axes: z.record(z.string()),
    dueDate: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    assignees: z.array(ActorSummarySchema),
    assignments: z.array(z.object({
      assignee: ActorSummarySchema,
      assignedBy: ActorSummarySchema.nullable(),
      assignedAt: IsoTimestamp,
    }).strict()).optional(),
    acceptance: z.object({ total: z.number().int().nonnegative(), completed: z.number().int().nonnegative() }).strict(),
    // 307: points-weighted subtree progress, additive + optional.
    progress: TaskProgressSchema.optional(),
    // 082's opt-in completion gate, additive + optional (Git UI wave).
    completionGate: z.enum(['none', 'pr_merged']).optional(),
  }).strict(),
  z.object({
    kind: z.literal('channel'),
    topic: z.string(),
    members: z.array(ActorSummarySchema),
    unreadCount: z.number().int().nonnegative(),
    workingAgentCount: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('doc'),
    format: z.enum(['markdown', 'mermaid', 'excalidraw']),
    childCount: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('message'),
    anchorId: EntityIdSchema,
    rootMessageId: EntityIdSchema.nullable(),
    author: ActorSummarySchema,
    messageBatchId: z.string().nullable(),
    editedAt: z.string().nullable().optional(),
    redactedAt: z.string().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('member'),
    role: z.enum(['owner', 'admin', 'member']),
    score: z.number(),
    taskDoneCount: z.number().int().nonnegative(),
    memberStatus: z.enum(['left', 'removed']).optional(),
  }).strict(),
  z.object({
    kind: z.literal('team_member'),
    owner: ActorSummarySchema,
    model: z.string().nullable().optional(),
    agentTool: z.string().nullable().optional(),
    liveWork: LiveWorkSchema.nullable().optional(),
    // ABSENT/`null` means the teammate has no default profile of its own, NOT
    // "not loaded yet" — the space default applies. See `contract.ts`.
    defaultProfileId: EntityIdSchema.nullable().optional(),
    // ADDITIVE/OPTIONAL: `team_members.mode` (CHECKed enum) and
    // `team_members.permission_mode` (free text). Absent = older node.
    mode: z.enum(['worker', 'coordinator', 'coordinated-worker', 'coordinated-coordinator', 'dispatcher']).nullable().optional(),
    permissionMode: z.string().nullable().optional(),
    // ADDITIVE/OPTIONAL: `team_members.avatar`.
    avatar: z.string().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('pull_request'),
    repository: z.string(),
    number: z.number().int(),
    state: z.string(),
    url: z.string().optional(),
    fetchedAt: z.string().nullable().optional(),
    lastPolledAt: z.string().nullable().optional(),
    stale: z.boolean(),
    // Nullable-and-optional is deliberate honesty (forge observer): null
    // node has no verdict — either nothing has observed the PR yet or the
    // observer runs unauthenticated — and a consumer must render NOTHING for
    // null rather than inventing a neutral-looking default. An absent fact and
    // a green one are different claims.
    ciStatus: z.enum(['passing', 'failing', 'pending']).nullable().optional(),
    // Three values, not GitHub's eight: the question a reader has is "can this
    // land", and `unknown` means GitHub SAID it was still computing the merge —
    // never merely that we have not looked.
    mergeState: z.enum(['clean', 'conflicted', 'unknown']).nullable().optional(),
    // The PR's source branch (103 head_ref) — the mechanical association key
    // for session lane facts (107). Same honesty law: null = never observed.
    headRef: z.string().nullable().optional(),
    // The commit the branch is at; `ciStatus` is about this commit (474).
    headSha: z.string().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('commit'),
    repository: z.string(),
    sha: z.string(),
    message: z.string(),
    committedAt: z.string().nullable().optional(),
    // Parity with the pull request arm above, and for the same reason: the
    // panel's link-summary row reads `state.url` and `state.stale` for both
    // kinds. A commit carried neither, so it could not render its link and
    // could not say it was unsynced.
    author: z.string().nullable().optional(),
    url: z.string().optional(),
    fetchedAt: z.string().nullable().optional(),
    // Required, like the pull request arm's. An absent boolean reads as false,
    // which is exactly the wrong answer for "never fetched".
    stale: z.boolean(),
  }).strict(),
  z.object({
    kind: z.literal('container'),
    status: ContainerStatusSchema,
    profile: ContainerProfileSchema,
    provider: z.string(),
    isolation: ContainerIsolationClassSchema,
    // NOT nullable: the create door refuses a null node, so a container always
    // has a home node and a consumer never renders "nowhere".
    nodeId: z.string(),
    surfaces: z.array(ContainerSurfaceKindSchema),
    ephemeral: z.boolean(),
    shareMode: ContainerShareModeSchema,
    startedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
  }).strict(),
  z.object({
    kind: z.literal('file'),
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('skill'),
    description: z.string().optional(),
    equipped: z.boolean(),
    changedOnDisk: z.boolean(),
    provider: z.enum(['claude', 'agents', 'codex', 'hermes', 'tm8']),
    level: z.enum(['system', 'admin', 'user', 'project', 'nested', 'plugin', 'synced', 'session', 'space']),
    root: z.object({ kind: z.enum(['home', 'project', 'plugin', 'subdir']), ref: z.string().nullable() }).strict().optional(),
    sourcePath: z.string().optional(),
    dirName: z.string().optional(),
    frontmatter: z.record(z.unknown()),
    loaderMetadata: z.record(z.unknown()).optional(),
    contentHash: z.string().optional(),
    fileMtime: z.string().optional(),
    bodyBytes: z.number().int().nonnegative().optional(),
    bundle: z.object({ scripts: z.number().int().nonnegative(), references: z.number().int().nonnegative(), assets: z.number().int().nonnegative() }).strict().optional(),
    missing: z.boolean(),
    lastSeenAt: z.string().optional(),
  }).strict(),
  z.object({
    kind: z.literal('spell'),
    description: z.string().optional(),
    equipped: z.boolean(),
  }).strict(),
  z.object({
    kind: z.literal('work_session'),
    skills: EffectiveSkillsSchema.optional(),
    status: WorkSessionStatusSchema,
    agentTool: z.string().nullable(),
    model: z.string().nullable(),
    shareMode: WorkSessionShareModeSchema,
    startedAt: z.string().nullable(),
    exitedAt: z.string().nullable(),
    // OPTIONAL, not nullable: a pre-083 node omits it entirely, and callers
    // read that absence as `agent` so a frozen server keeps today's behaviour.
    // Clients filter with `!== 'credential'`; see the DTO note in contract.ts.
    sessionKind: WorkSessionKindSchema.optional(),
    toolRun: ToolRunSchema.optional(),
    // The lane facts (107), additive: absent = a pre-107 node, no claim;
    // explicit null checkoutBranch = measured absence (no repo/detached HEAD).
    checkoutBranch: z.string().nullable().optional(),
    workdirMode: WorkSessionWorkdirModeSchema.optional(),
    // The ending facts (171), additive: absent = a pre-171 node, no claim;
    // explicit null = a session that has not ended, or one that ended before
    // 171 and so was never asked why. `endedReason` is one plain-English
    // sentence for a person; `endedKind` is the closed vocabulary that keeps
    // `out_of_memory` — the one legitimate involuntary death — recognisable.
    endedKind: WorkSessionEndedKindSchema.nullable().optional(),
    endedReason: z.string().nullable().optional(),
    // 299 (Spec D1): the outcome of the WORK, separate from the process status.
    outcome: WorkSessionOutcomeSchema.optional(),
    outcomeAt: z.string().nullable().optional(),
    outcomeBy: z.string().nullable().optional(),
    receiptMessageId: z.string().nullable().optional(),
    outcomeSource: WorkSessionOutcomeSourceSchema.nullable().optional(),
    outcomeNote: z.string().nullable().optional(),
    offeredTaskIds: z.array(z.string()).optional(),
    // 330: the chat or session that launched it (its `launched_by` edge).
    launchedBy: z.string().nullable().optional(),
    // The persona this run acts as, from its latest `participates_in` edge.
    // Absent = a node that predates the field; explicit null = a run with no
    // persona, which renders the tool alone. See the DTO note in contract.ts.
    teammate: ActorSummarySchema.nullable().optional(),
    // 187: whether a non-owner who may WATCH this terminal may also TYPE into
    // it. Optional and not nullable for the usual additive reason — a pre-187
    // node omits it and a reader takes the absence as 'owner', which is the
    // rule that node is in fact enforcing.
    //
    // This arm is `.strict()`, and that is the whole reason this line exists:
    // the projector emits whatever the entity reader produced, and a field the
    // reader spreads but the schema does not name is not dropped, it is a
    // refusal — `OffContractEventError` on `entity.upsert`, i.e. the space's
    // event stream stops. The TS type gaining a field is only half of adding
    // one.
    driveMode: WorkSessionDriveModeSchema.optional(),
    // 202: when a human last set the dials (null = never). Named here for the
    // reason driveMode is above — this arm is `.strict()`, so a field the
    // reader spreads and this schema does not name stops the event stream.
    sharingSetAt: z.string().nullable().optional(),
    // 404: the last phase the launch's boot reached, and when. Absent on a
    // node (or a row) that records no boot. Named here for the reason above.
    bootPhase: WorkSessionBootPhaseSchema.optional(),
    bootPhaseAt: z.string().optional(),
  }).strict(),
  z.object({
    kind: z.literal('collection'),
    collectionType: z.string(),
    itemCount: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('project'),
    projectId: z.string().min(1),
    materializedVersion: z.number().int().positive(),
  }).strict(),
  z.object({
    kind: z.literal('interaction_profile'),
    status: z.enum(['draft', 'active', 'retired']),
    currentDraftVersion: z.number().int().positive(),
    activeVersion: z.number().int().positive().nullable(),
    activeHash: z.string().nullable(),
    retiredAt: IsoTimestamp.nullable(),
    initialContentSurface: z.enum(['terminal', 'chat']).optional(),
  }).strict(),
  z.object({
    kind: z.literal('voice_channel'),
    participantCount: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('memory'),
    mechanism: z.string(),
    subjectScope: z.string(),
    doesNotEstablish: z.string(),
    measuredAt: z.string().nullable(),
  }).strict(),
  z.object({
    kind: z.literal('worktree'),
    status: WorktreeStatusSchema,
    branch: z.string().min(1),
    baseRef: z.string().min(1),
    baseCommitOid: z.string().regex(/^[0-9a-f]{40}$/),
    projectId: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('loop'),
    action: z.enum(['spawn', 'dispatch', 'tool']),
    schedule: z.string().min(1),
    timezone: z.string().min(1),
    enabled: z.boolean(),
    pausedUntil: z.string().nullable(),
    teamMemberId: z.string().min(1).nullable(),
    toolId: z.string().min(1).nullable(),
    subjectId: z.string().min(1).nullable(),
    nextRunAt: z.string().nullable(),
    lastRunAt: z.string().nullable(),
    lastError: z.string().nullable(),
  }).strict(),
  z.object({
    kind: z.literal('graph'),
    graphType: z.string().min(1),
    nodeCount: z.number().int().nonnegative(),
    edgeCount: z.number().int().nonnegative(),
  }).strict(),
  // 194 — which canvas format, and how big. The scene itself is content.
  z.object({
    kind: z.literal('drawing'),
    format: z.string().min(1),
    elementCount: z.number().int().nonnegative(),
  }).strict(),
  // 283 — the story's computed summary.
  StoryStateSchema,
  // 304 — the craft's page count.
  CraftStateSchema,
  McpServerEntitySchema,
  ToolEntitySchema,
  // 410 — a label's name, colour, description and archive mark.
  LabelEntitySchema,
  // 209 — a form's lifecycle status and its question count.
  z.object({
    kind: z.literal('form'),
    status: FormStatusSchema,
    questionCount: z.number().int().nonnegative(),
  }).strict(),
  // W10a — a space credential's row facts; never its secret, hint or login.
  CredentialEntityFactsSchema,
  // 250 (W6) — space links carry no row facts on the entity; `spaceLinks.list`
  // answers for them. `server` has no detail row until W8.
  z.object({ kind: z.literal('space_link') }).strict(),
  z.object({ kind: z.literal('server') }).strict(),
  // 395 — a bridge's derived facts; state and content are the same view.
  BridgeEntitySchema,
  // 284 — a space style carries its FULL doc on state (spec §4.3: the push
  // event is how viewers repaint, so it must not need a fetch).
  z.object({
    kind: z.literal('style'),
    doc: StoredStyleDocSchema,
    resolvedHash: z.string().nullable(),
    pushedBy: EntityIdSchema,
    pushedAt: z.string(),
    sourceOwnerIdentityId: z.string(),
    tags: z.array(z.string()),
  }).strict(),
  // 176 — the chat row's facts. `runtimeState` is the durable claim about the
  // headless child; `turnState` is the queue. They are independent: a chat can
  // be 'stopped' with a turn 'queued', which is what "the node restarted, your
  // message is still coming" looks like.
  z.object({
    kind: z.literal('chat'),
    credentialSelection: z.lazy(() => ChatCredentialSelectionSchema).optional(),
    credentialIntent: z.lazy(() => ChatCredentialIntentSchema).optional(),
    reasoningEffort: z.lazy(() => ChatReasoningEffortSchema).nullable().optional(),
    configRevision: z.number().int().positive().optional(),
    runtime: z.lazy(() => ChatRuntimeStateSchema).optional(),
    teammateId: EntityIdSchema,
    model: z.string().min(1),
    provider: z.string().min(1),
    agentTool: z.string().min(1),
    mode: z.enum(['ask', 'explain', 'plan', 'build', 'orchestrate', 'craft']),
    workdirMode: z.enum(['project', 'scratch']),
    projectId: EntityIdSchema.nullable(),
    runtimeState: z.enum(['cold', 'live', 'stopped']),
    turnState: z.enum(['idle', 'queued', 'running']),
    turnCount: z.number().int().nonnegative(),
    lastTurnAt: IsoTimestamp.nullable(),
    // Additive (Chat Context): the last known reading. Lazy because the
    // context schema is declared further down this module.
    context: z.lazy(() => SessionTranscriptContextSchema).nullable().optional(),
    // Additive (entity chat §3.6): absent = not computed, null = no subject.
    about: z.object({
      id: EntityIdSchema,
      kind: EntityKindSchema,
      title: z.string(),
    }).strict().nullable().optional(),
    // Additive (276 configurer lock): per viewer; absent = not computed, which
    // a client reads as unknown and never as a refusal.
    canSetModel: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal('artifact'),
    revisionNumber: z.number().int().positive(),
  }).strict(),
  z.object({
    kind: CustomEntityKindSchema,
    fields: z.record(CustomFieldValueSchema),
  }).strict(),
]));

export const PullStateSchema: z.ZodType<PullState> = z.lazy(() => z.object({
  actor: ActorSummarySchema,
  localId: z.string().nullable().optional(),
  pinnedVersion: z.number().int(),
  contentStale: z.boolean(),
  discussionMoved: z.boolean(),
  status: z.string().nullable().optional(),
  pulledAt: IsoTimestamp,
}).strict());

export const TaskLiveSessionSchema: z.ZodType<TaskLiveSession> = z.object({
  state: z.enum(['live', 'session_down', 'person', 'person_idle', 'no_session']),
  since: IsoTimestamp.nullable(),
  sessionId: z.string().uuid().nullable(),
}).strict();

export const LiveWorkSchema: z.ZodType<LiveWork> = z.lazy(() => z.object({
  actor: ActorSummarySchema,
  task: EntitySummarySchema,
  startedAt: IsoTimestamp,
  note: z.string().nullable().optional(),
}).strict());

/**
 * A tracked pull request, projected onto the tracking task's summary.
 *
 * Every optional-looking fact is `.nullable()` rather than `.optional()`: the
 * server always states what it knows, and an explicit `null` is the difference
 * between "nothing has observed this PR" and "this payload is too old to carry
 * the field". Absence lives one level up, on `badges.pullRequests` itself.
 */
export const LinkedPullRequestBadgeSchema: z.ZodType<LinkedPullRequestBadge> = z.object({
  entityId: EntityIdSchema,
  repository: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  state: z.string().min(1),
  url: z.string().nullable(),
  ciStatus: z.enum(['passing', 'failing', 'pending']).nullable(),
  mergeState: z.enum(['clean', 'conflicted', 'unknown']).nullable(),
  headRef: z.string().nullable(),
}).strict();

export const EntityBadgesSchema: z.ZodType<EntityBadges> = z.lazy(() => z.object({
  humanMessageAuthors: z.object({
    actors: z.array(ActorSummarySchema).max(3),
    total: z.number().int().positive(),
  }).strict().optional(),
  attention: z.object({
    pendingCount: z.number().int().positive(),
    totalPoints: z.number().int().positive(),
    maxPoints: z.number().int().min(1).max(100),
    latestReason: z.string().min(1).max(500),
    oldestRequestedAt: IsoTimestamp,
  }).strict().optional(),
  blocked: z.object({
    unresolvedHardDependencyCount: z.number().int().nonnegative(),
    waitingOn: z.array(EntitySummarySchema),
  }).strict().optional(),
  pulls: z.array(PullStateSchema).optional(),
  workingActors: z.array(LiveWorkSchema).optional(),
  liveSession: TaskLiveSessionSchema.optional(),
  pullRequests: z.array(LinkedPullRequestBadgeSchema).optional(),
  pullRequestsTruncated: z.boolean().optional(),
  completedBy: z.object({ actor: ActorSummarySchema, at: z.string() }).strict().optional(),
  restricted: z.boolean().optional(),
  staleness: EntityStalenessSchema.optional(),
}).strict());

/**
 * Derived at read time from mark edges and versions; never stored. ABSENT
 * MEANS UNFLAGGED — it does NOT mean verified or current. `reasons` is never
 * emitted empty: a memory with nothing to report carries no badge at all.
 */
export const EntityStalenessSchema: z.ZodType<EntityStaleness> = z.object({
  reasons: z.array(z.enum(['superseded', 'disputed', 'basisDeleted', 'basisMoved'])).min(1),
  superseded: z.object({
    byId: EntityIdSchema,
    headId: EntityIdSchema.nullable(),
    depthTruncated: z.boolean(),
  }).strict().optional(),
  disputed: z.object({
    openCount: z.number().int().positive(),
    latestAt: IsoTimestamp,
  }).strict().optional(),
  basisDeleted: z.object({ count: z.number().int().positive() }).strict().optional(),
  basisMoved: z.object({ count: z.number().int().positive() }).strict().optional(),
  verified: z.object({
    at: IsoTimestamp,
    atVersion: z.number().int().positive(),
    current: z.boolean(),
    independenceBasis: z.enum(['session', 'actor']),
  }).strict().optional(),
}).strict();

/** Raw field set of EntitySummary — reused by MessageView and EntityDetail. */
function entitySummaryShape() {
  return {
    id: EntityIdSchema,
    spaceId: SpaceIdSchema,
    kind: EntityKindSchema,
    title: z.string(),
    excerpt: z.string().optional(),
    parentId: EntityIdSchema.nullable(),
    position: z.number(),
    visibility: VisibilitySchema,
    version: z.number().int().positive(),
    activityAt: IsoTimestamp,
    createdAt: IsoTimestamp,
    updatedAt: IsoTimestamp,
    deletedAt: IsoTimestamp.nullable(),
    createdBy: ActorSummarySchema,
    counters: EntityCountersSchema,
    state: EntityStateSchema,
    badges: EntityBadgesSchema,
    // Additive and OPTIONAL — see the field's docblock on `EntitySummary`.
    // A node that predates the projection omits it, and that must stay legal:
    // `.strict()` would otherwise turn an older server's every list read into
    // a parse failure. `EntityDetail` re-declares it REQUIRED after this
    // spread, so detail keeps the stronger guarantee it always had.
    capabilities: EntityCapabilitiesSchema.optional(),
    childCount: z.number().int().nonnegative().optional(),
    // Additive and OPTIONAL under the same law as `capabilities`: absent means
    // "this entity has no status", which is the truth for every non-task kind
    // in this phase AND the truth a pre-column node reports. See the field's
    // docblock on `EntitySummary`.
    category: StatusCategorySchema.optional(),
    // 410: label ids, spread when non-empty (see `EntitySummary.labels`).
    labels: z.array(EntityIdSchema).optional(),
  };
}

export const EntitySummarySchema: z.ZodType<EntitySummary> =
  z.lazy(() => z.object(entitySummaryShape()).strict());

export const EdgeViewSchema: z.ZodType<EdgeView> = z.lazy(() => z.object({
  id: z.string(),
  type: z.string(),
  source: EntitySummarySchema,
  target: EntitySummarySchema,
  props: z.record(z.unknown()),
  createdBy: ActorSummarySchema,
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  resolved: z.boolean().optional(),
  hard: z.boolean().optional(),
}).strict());

/**
 * `graph.query`'s edge shape. Identical to `EdgeViewSchema` except that the
 * endpoints are ids: the same response's `nodes` array already carries both
 * summaries, so embedding them was pure duplication (see `GraphEdgeView`).
 */
export const GraphEdgeViewSchema: z.ZodType<GraphEdgeView> = z.lazy(() => z.object({
  id: z.string(),
  type: z.string(),
  sourceId: EntityIdSchema,
  targetId: EntityIdSchema,
  props: z.record(z.unknown()),
  createdBy: ActorSummarySchema,
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  resolved: z.boolean().optional(),
  hard: z.boolean().optional(),
}).strict());

export const EntityConnectionsQuerySchema: z.ZodType<EntityConnectionsQuery> = z.object({
  types: uniqueArray(z.string().min(1)).optional(),
  direction: z.enum(['incoming', 'outgoing', 'both']).optional(),
  peerIds: uniqueArray(EntityIdSchema).optional(),
  peerKinds: uniqueArray(EntityKindSchema).optional(),
  createdByIds: uniqueArray(EntityIdSchema).optional(),
  createdAfter: IsoTimestamp.optional(),
  createdBefore: IsoTimestamp.optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'type']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  cursor: CursorSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

export const EntityConnectionsPageSchema = pageOf(EdgeViewSchema);

export const EdgeGroupSchema: z.ZodType<EdgeGroup> = z.lazy(() => z.object({
  type: z.string(),
  direction: z.enum(['outgoing', 'incoming']),
  label: z.string(),
  edges: z.array(EdgeViewSchema),
  nextCursor: CursorSchema.optional(),
  summary: z.object({ count: z.number().int().nonnegative(), operation: z.string() }).strict().optional(),
}).strict());

export const ConnectionsSchema: z.ZodType<Connections> = z.lazy(() => z.object({
  outgoing: z.array(EdgeGroupSchema),
  incoming: z.array(EdgeGroupSchema),
  unresolvedHardDependencyCount: z.number().int().nonnegative(),
}).strict());

export const AcceptanceCriterionSchema: z.ZodType<AcceptanceCriterion> = z.object({
  id: z.string(),
  text: z.string(),
  done: z.boolean(),
  doneBy: EntityIdSchema.optional(),
  doneAt: z.string().optional(),
}).strict();

export const MentionSchema: z.ZodType<Mention> = z.object({
  entityId: EntityIdSchema,
  kind: z.enum(['member', 'team_member']),
  display: z.string(),
}).strict();

export const FileAttachmentSchema: z.ZodType<FileAttachment> = z.object({
  fileEntityId: EntityIdSchema,
  name: z.string(),
  mime: z.string(),
}).strict();

export const EntityContentSchema: z.ZodType<EntityContent> = z.lazy(() => z.union([
  z.object({
    kind: z.literal('task'),
    description: z.string(),
    acceptanceCriteria: z.array(AcceptanceCriterionSchema),
    pointsEstimate: z.number().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('container'),
    image: z.string(),
    spec: ContainerSpecSchema,
    lifecycle: ContainerLifecycleSchema,
    // PARTIAL: a container with no adb surface omits the key rather than
    // carrying a fake one, so every consumer must guard.
    surfaceDetail: z.record(ContainerSurfaceKindSchema, z.object({
      live: z.boolean(),
      geometry: z.object({ w: z.number(), h: z.number(), dpr: z.number() }).strict().optional(),
      meta: z.record(z.string(), z.unknown()).optional(),
    }).strict()),
    error: z.string().nullable(),
    // NULL is a MEASURED absence — no heartbeat has landed — never zeros.
    usage: z.object({
      cpuPct: z.number(), memMiB: z.number(), diskMiB: z.number(),
    }).strict().nullable(),
    exposed: z.array(z.object({ port: z.number().int(), url: z.string() }).strict()),
    // THERE IS NO `runtimeRef` HERE AND THERE MUST NEVER BE ONE (R5). This arm
    // is embedded in the command result by `internal.command_entity`, so every
    // member of it reaches the client; `.strict()` is what makes adding one
    // back a test failure rather than a silent leak.
  }).strict(),
  z.object({
    kind: z.literal('channel'),
    topic: z.string(),
    pinned: z.array(EntitySummarySchema),
    autoTabs: z.array(ChannelTabSchema),
  }).strict(),
  z.object({
    kind: z.literal('doc'),
    body: z.string(),
    format: z.enum(['markdown', 'mermaid', 'excalidraw']),
  }).strict(),
  z.object({
    kind: z.literal('message'),
    body: z.string(),
    mentions: z.array(MentionSchema),
    attachments: z.array(FileAttachmentSchema),
  }).strict(),
  z.object({
    kind: z.literal('member'),
    teamMembers: z.array(EntitySummarySchema),
    work: z.array(EntitySummarySchema),
  }).strict(),
  z.object({
    kind: z.literal('team_member'),
    identity: z.string(),
    memories: z.array(z.unknown()),
    capabilities: z.record(z.unknown()),
    commandPermissions: z.record(z.unknown()),
    equipped: z.array(EntitySummarySchema),
    work: z.array(EntitySummarySchema),
  }).strict(),
  // Tracking mirrors + light kinds keep an open content bag (inherited shape).
  z.object({ kind: z.enum(['pull_request', 'commit', 'file', 'spell', 'skill']) }).passthrough(),
  z.object({
    kind: z.literal('work_session'),
    nodeId: z.string().nullable(),
    launchProjectId: z.string().nullable(),
    workingOn: z.array(EntitySummarySchema),
    transcriptDoc: EntitySummarySchema.nullable(),
    interactionProfile: z.lazy(() => WorkSessionInteractionProfileProjectionSchema).nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('collection'),
    description: z.string(),
    items: z.array(EntitySummarySchema),
  }).strict(),
  z.object({
    kind: z.literal('project'),
    projectId: z.string().min(1),
    repoUrl: z.string().nullable().optional(),
    materializedVersion: z.number().int().positive(),
  }).strict(),
  z.object({
    kind: z.literal('interaction_profile'),
    status: z.enum(['draft', 'active', 'retired']),
    templateKey: z.string().min(1),
    templateVersion: z.number().int().positive(),
    resolvedHash: z.string().nullable(),
    generatedByTeamMemberId: EntityIdSchema.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('voice_channel'),
  }).strict(),
  z.object({
    kind: z.literal('memory'),
    statement: z.string(),
    mechanism: z.string(),
    subjectScope: z.string(),
    doesNotEstablish: z.string(),
    measuredAt: z.string().nullable(),
  }).strict(),
  z.object({
    kind: z.literal('worktree'),
    projectId: z.string().min(1),
    path: z.string().min(1),
    branch: z.string().min(1),
    baseRef: z.string().min(1),
    baseCommitOid: z.string().regex(/^[0-9a-f]{40}$/),
    status: WorktreeStatusSchema,
    statusChangedAt: IsoTimestamp.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('loop'),
    action: z.enum(['spawn', 'dispatch', 'tool']),
    schedule: z.string().min(1),
    timezone: z.string().min(1),
    enabled: z.boolean(),
    pausedUntil: z.string().nullable(),
    teamMemberId: z.string().min(1).nullable(),
    toolId: z.string().min(1).nullable(),
    subjectId: z.string().min(1).nullable(),
    prompt: z.string(),
    config: z.record(z.unknown()),
    toolInputs: z.record(z.unknown()),
    concurrency: z.enum(['skip', 'queue']),
    maxRuntimeSeconds: z.number().int().nullable(),
    retry: z.object({ attempts: z.number().int().nonnegative(), delaySeconds: z.number().int().positive() }).strict(),
    nextRunAt: z.string().nullable(),
    lastRunAt: z.string().nullable(),
    lastError: z.string().nullable(),
  }).strict(),
  // Craft P1: LEAN BY LAW (R2) — nodes and edges are sketches the
  // orchestrating agent interprets, so members beyond the discriminants stay
  // open (`passthrough`) and nothing here grows into a program schema.
  z.object({
    kind: z.literal('graph'),
    graphType: z.string().min(1),
    nodes: z.array(GraphNodeInputSchema),
    edges: z.array(GraphEdgeInputSchema),
    layout: z.record(z.object({ x: z.number(), y: z.number() }).passthrough()),
    source: z.string().nullable(),
  }).passthrough(),
  /*
   * 194 — the Excalidraw scene. `passthrough` and `z.record(z.unknown())` are
   * the point, not laxity: an Excalidraw element is ~30 fields of upstream's
   * private shape, so pinning it would turn every Excalidraw release into a
   * contract change while buying no safety we act on. What IS pinned is the
   * container types, which is what the doors check too.
   */
  z.object({
    kind: z.literal('drawing'),
    format: z.string().min(1),
    elements: z.array(z.record(z.unknown())),
    appState: z.record(z.unknown()),
    files: z.record(z.unknown()),
  }).passthrough(),
  // 283 — the story's description and, on a detail read, its page.
  StoryContentSchema,
  // 304 — the craft's description and, on a detail read, its ordered pages.
  CraftContentSchema,
  McpServerEntitySchema,
  ToolEntitySchema,
  LabelEntitySchema,
  // 209 — a form: settings (defaults applied), sections and questions in order.
  z.object({
    kind: z.literal('form'),
    status: FormStatusSchema,
    description: z.string().nullable(),
    settings: FormSettingsSchema,
    structureVersion: z.number().int().positive(),
    sections: z.array(FormSectionRowSchema),
    questions: z.array(FormQuestionRowSchema),
    openedAt: z.string().nullable(),
    closedAt: z.string().nullable(),
  }).strict(),
  // W10a — the same allow-list as its state, strict so a leaked field fails.
  CredentialEntityFactsSchema,
  // 250 (W6) — a space link's content is `spaceLinks.list`'s answer.
  z.object({ kind: z.literal('space_link') }).strict(),
  z.object({ kind: z.literal('server') }).strict(),
  // 395 — a bridge's derived facts; state and content are the same view.
  BridgeEntitySchema,
  // 284 — a space style's content: its state plus the description.
  z.object({
    kind: z.literal('style'),
    description: z.string().nullable(),
    doc: StoredStyleDocSchema,
    resolvedHash: z.string().nullable(),
    pushedBy: EntityIdSchema,
    pushedAt: z.string(),
    sourceOwnerIdentityId: z.string(),
    tags: z.array(z.string()),
  }).strict(),
  // A chat has no content beyond its summary (R5): the working directory and
  // the native session id are the two facts that stay server-side.
  z.object({ kind: z.literal('chat') }).strict(),
  z.object({
    kind: z.literal('artifact'),
    description: z.string().nullable(),
    currentRevisionNumber: z.number().int().positive(),
    entrypoint: z.string().min(1),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
    fileCount: z.number().int().positive(),
    totalSizeBytes: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: CustomEntityKindSchema,
    fields: z.record(CustomFieldValueSchema),
  }).strict(),
]) as z.ZodType<EntityContent>);

export const EntityCapabilitiesSchema: z.ZodType<EntityCapabilities> = z.object({
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canAddChild: z.boolean(),
  canLink: z.boolean(),
  canPull: z.boolean(),
  canReact: z.boolean(),
  canGrantPoints: z.boolean(),
  canComplete: z.boolean(),
  allowedTransitions: z.array(z.string()).optional(),
  // The six container verbs (177). PRESENT HERE BECAUSE THE OBJECT IS
  // `.strict()`: the server computes all six on every container read, so
  // omitting them turns a legitimate payload into `unrecognized_keys` and every
  // container detail fails `EntityDetailSchema`.
  //
  // `tsc` cannot see that omission. `z.ZodType<T>` only requires the schema to
  // PRODUCE a valid `T`, and a schema missing an OPTIONAL member still does —
  // so the annotation type-checks while the runtime schema is incomplete, and
  // `.strict()` converts the incompleteness into a rejection. Third instance of
  // that shape in this file after the `EntityState`/`EntityContent` container
  // arms; see `test/containers.test.ts` for the guard that now covers all three.
  canStart: z.boolean().optional(),
  canStop: z.boolean().optional(),
  canDestroy: z.boolean().optional(),
  canAttach: z.boolean().optional(),
  canControl: z.boolean().optional(),
  canExec: z.boolean().optional(),
}).strict();

export const HierarchySchema: z.ZodType<Hierarchy> = z.lazy(() => z.object({
  parent: EntitySummarySchema.nullable(),
  children: pageOf(EntitySummarySchema),
  path: z.array(EntitySummarySchema),
}).strict());

/** The resolved selection header plus its authored bookkeeping (selection-header.ts). */
export const EntityHeaderViewSchema: z.ZodType<EntityHeaderView> = z.object({
  entityId: EntityIdSchema,
  kind: z.enum(SELECTION_HEADER_KINDS),
  name: z.string(),
  whenToUse: z.string().nullable(),
  summary: z.string().nullable(),
  keywords: z.array(z.string()),
  source: z.enum(SELECTION_HEADER_SOURCES),
  stale: z.boolean(),
  bytes: z.number().int().nonnegative().nullable(),
  loadPointer: z.string().nullable(),
  version: z.number().int().nonnegative(),
  pinnedVersion: z.number().int().positive().nullable(),
  clipped: z.array(z.enum(['whenToUse', 'summary', 'keywords'])).optional(),
}).strict();

export const EntityDetailSchema: z.ZodType<EntityDetail> = z.lazy(() => z.object({
  ...entitySummaryShape(),
  content: EntityContentSchema,
  hierarchy: HierarchySchema,
  connections: ConnectionsSchema,
  capabilities: EntityCapabilitiesSchema,
  header: EntityHeaderViewSchema.optional(),
  warnings: z.array(ResultWarningSchema).optional(),
}).strict());

// ---------------------------------------------------------------------------
// Collections & graph
// ---------------------------------------------------------------------------

const GroupBySchema = z.union([
  z.literal('status'),
  z.literal('assignee'),
  z.literal('priority'),
  z.custom<`axis:${string}`>((v) => typeof v === 'string' && v.startsWith('axis:'), 'must be "status", "assignee", "priority" or "axis:<name>"'),
]);

const CollectionFiltersSchema = z.object({
  status: z.array(WorkStatusSchema).optional(),
  axes: z.record(z.array(z.string())).optional(),
  assigneeIds: z.array(EntityIdSchema).optional(),
  priority: z.array(PrioritySchema).optional(),
  assignedByIds: z.array(EntityIdSchema).optional(),
  edge: z.object({
    type: z.string(),
    direction: z.enum(['incoming', 'outgoing']),
    entityId: EntityIdSchema,
  }).strict().optional(),
  skillProvider: z.string().optional(), skillLevel: z.string().optional(), skillRoot: z.string().optional(), skillMissing: z.boolean().optional(),
  skillEquipped: z.boolean().optional(),
  unseen: z.boolean().optional(),
  readyToPull: z.boolean().optional(),
  inReviewForActorId: EntityIdSchema.optional(),
  mentionedActorId: EntityIdSchema.optional(),
  workedByActorId: EntityIdSchema.optional(),
  createdIn: EntityIdSchema.optional(),
  launchedBy: z.array(EntityIdSchema).max(200).optional(),
  parentIn: z.array(EntityIdSchema).max(200).optional(),
  idIn: z.array(EntityIdSchema).max(200).optional(),
  inFlightForActorId: EntityIdSchema.optional(),
  needsActorId: EntityIdSchema.optional(),
  sessionStatus: z.array(WorkSessionStatusSchema).optional(),
  sessionOutcome: z.array(WorkSessionOutcomeSchema).optional(),
  // Validated as a real instant, not merely a string: an unparseable value
  // would otherwise reach Postgres as a cast error, and a window filter that
  // 500s is indistinguishable at the client from a node that is down.
  activeSince: z.string().datetime({ offset: true }).optional(),
  // Kind-neutral lifecycle bucket. Deliberately NOT refined against
  // `sessionStatus` the way `status` and `priority` are: those two are
  // task-only literals, so pairing them with a session filter is provably the
  // empty set. `category` is a question a work_session will answer in a later
  // phase, so the pair is a legitimate future query, and refusing it now would
  // encode this phase's incompleteness as a permanent law.
  category: z.array(StatusCategorySchema).optional(),
  deleted: z.enum(['exclude', 'only', 'include']).optional(),
  // Memory text terms, any-of (collections.ts). Each term is trimmed and must
  // survive it: a blank term is a substring of everything, the
  // confident-EVERYTHING twin of the confident-zero the refinements below
  // refuse. An empty array is refused for the same reason.
  terms: z.array(z.string().trim().min(1)).min(1).optional(),
  // Title substring (collections.ts). Trimmed and non-empty for the same
  // reason `terms` is: a blank needle is a substring of every title.
  titleContains: z.string().trim().min(1).max(200).optional(),
  // Every word, in title or description (collections.ts). Same trim rule.
  words: z.string().trim().min(1).max(200).optional(),
  // Labels (410): all of / any of these label ids. Non-empty: an empty
  // all-of matches everything and an empty any-of matches nothing.
  labels: z.array(EntityIdSchema).min(1).max(32).optional(),
  labelsAny: z.array(EntityIdSchema).min(1).max(32).optional(),
}).strict().superRefine((f, ctx) => {
  // A22: refused, not silently empty. The two filters are kind-disjoint (no
  // row is both a task and a work_session), so their conjunction can only
  // ever return the always-empty set — the confident-zero a caller reads as
  // "nothing matched" when the truth is "nothing COULD match". The pair was
  // unauthorable before sessionStatus existed, so refusing it is additive.
  if (f.status && f.status.length > 0 && f.sessionStatus && f.sessionStatus.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'status and sessionStatus are kind-disjoint — no row is both a task and a work_session; pick one per query',
    });
  }
  // Same law for the priority axis: priority is task-only, so pairing it with
  // sessionStatus is another always-empty conjunction that must refuse.
  if (f.priority && f.priority.length > 0 && f.sessionStatus && f.sessionStatus.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'priority and sessionStatus are kind-disjoint — no row is both a task and a work_session; pick one per query',
    });
  }
});

function collectionQueryShape() {
  return {
    spaceId: SpaceIdSchema,
    kinds: z.array(EntityKindSchema).optional(),
    subtreeOf: EntityIdSchema.optional(),
    parentId: EntityIdSchema.nullable().optional(),
    filters: CollectionFiltersSchema.optional(),
    layout: z.enum(['list', 'board', 'tree', 'feed', 'gallery', 'graph']).optional(),
    groupBy: GroupBySchema.optional(),
    sort: z.enum(['activityAt_desc', 'updatedAt_desc', 'createdAt_desc', 'position', 'dueDate', 'startDate', 'priority', 'progress']).optional(),
    cursor: CursorSchema.optional(),
    limit: z.number().int().positive().optional(),
  };
}

/**
 * `tree` (S5, mobile LLD §5.1): the page plus up to two levels under it, in
 * one trip. THE BOUNDS ARE THE CONTRACT, and a value outside them is refused,
 * never clamped (a client that asked for three levels and drew two would show
 * a tree that looks whole and is not):
 *   - `depth`: 1 or 2 (`COLLECTION_TREE_MAX_DEPTH`).
 *   - `perParent`: an integer from 1 to 200; omitted means 200, no cut beyond
 *     the level's own, so each level is exactly the step query's rows.
 *   - every level holds at most 200 rows (`COLLECTION_TREE_LEVEL_MAX`), so the
 *     next level's parents are at most the 200 ids `filters.parentIn` allows;
 *     a level the bound cut says `capped: true`.
 *   - the page is bounded by `limit` (at most 200), so level 1's parents are too.
 * Only `collections.query` takes it: `GraphQuerySchema` has no `tree`, so a
 * graph read refuses it instead of ignoring it.
 */
export const CollectionTreeOptionSchema: z.ZodType<CollectionTreeOption> = z.object({
  depth: z.union([z.literal(1), z.literal(2)], {
    errorMap: () => ({
      message: `tree.depth must be 1 or 2: at most ${COLLECTION_TREE_MAX_DEPTH} levels are read under the page`,
    }),
  }),
  perParent: z.number().int().min(1).max(COLLECTION_TREE_LEVEL_MAX).optional(),
}).strict();

export const CollectionQuerySchema: z.ZodType<CollectionQuery> =
  z.object({ ...collectionQueryShape(), tree: CollectionTreeOptionSchema.optional() }).strict();

export const CollectionTreeLevelSchema: z.ZodType<CollectionTreeLevel> = z.lazy(() => z.object({
  depth: z.union([z.literal(1), z.literal(2)]),
  parentIds: z.array(EntityIdSchema).max(COLLECTION_TREE_LEVEL_MAX),
  items: z.array(EntitySummarySchema).max(COLLECTION_TREE_LEVEL_MAX),
  capped: z.boolean(),
}).strict());

export const CollectionTreeSchema: z.ZodType<CollectionTree> = z.lazy(() => z.object({
  levels: z.array(CollectionTreeLevelSchema).min(1).max(COLLECTION_TREE_MAX_DEPTH),
}).strict());

export const CollectionGroupSchema: z.ZodType<CollectionGroup> = z.lazy(() => z.object({
  key: z.string(),
  label: z.string(),
  items: z.array(EntitySummarySchema),
  nextCursor: CursorSchema.optional(),
  total: z.number().int().nonnegative().optional(),
}).strict());

export const CollectionResultSchema: z.ZodType<CollectionResult> = z.lazy(() => z.object({
  query: CollectionQuerySchema,
  page: pageOf(EntitySummarySchema),
  groups: z.array(CollectionGroupSchema).optional(),
  tree: CollectionTreeSchema.optional(),
}).strict());

export const GraphQuerySchema: z.ZodType<GraphQuery> = z.object({
  ...collectionQueryShape(),
  focusId: EntityIdSchema.optional(),
  hops: z.number().int().positive().optional(),
  edgeTypes: z.array(z.string()).optional(),
  mode: z.enum(['free', 'dependency']).optional(),
}).strict();

export const GraphResultSchema: z.ZodType<GraphResult> = z.lazy(() => z.object({
  nodes: z.array(EntitySummarySchema),
  edges: z.array(GraphEdgeViewSchema),
  clusters: z.array(z.object({ parentId: EntityIdSchema, childIds: z.array(EntityIdSchema) }).strict()),
  layout: z.record(z.object({ x: z.number(), y: z.number() }).strict()).optional(),
}).strict());

// ---------------------------------------------------------------------------
// Threads, activity, presence, channel tabs
// ---------------------------------------------------------------------------

export const ChannelTabSchema: z.ZodType<ChannelTab> = z.lazy(() => z.object({
  key: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
  query: CollectionQuerySchema,
}).strict());

const MessageStateSchema = z.object({
  kind: z.literal('message'),
  anchorId: EntityIdSchema,
  rootMessageId: EntityIdSchema.nullable(),
  author: ActorSummarySchema,
  messageBatchId: z.string().nullable(),
  editedAt: z.string().nullable().optional(),
  redactedAt: z.string().nullable().optional(),
}).strict();

const MessageContentSchema = z.object({
  kind: z.literal('message'),
  body: z.string(),
  mentions: z.array(MentionSchema),
  attachments: z.array(FileAttachmentSchema),
}).strict();

export const ChatTurnUsageSchema: z.ZodType<ChatTurnUsage> = z.object({
  input_tokens: z.number().int().nonnegative().optional(),
  output_tokens: z.number().int().nonnegative().optional(),
  cache_creation_input_tokens: z.number().int().nonnegative().optional(),
  cache_read_input_tokens: z.number().int().nonnegative().optional(),
  total_cost_usd: z.number().nonnegative().finite().optional(),
}).strict();

type ChatJsonValue = null | boolean | number | string | ChatJsonValue[] | {
  readonly [key: string]: ChatJsonValue;
};
const ChatJsonValueSchema: z.ZodType<ChatJsonValue> = z.lazy(() => z.union([
  z.null(),
  z.boolean(),
  z.number().finite(),
  z.string(),
  z.array(ChatJsonValueSchema),
  z.record(ChatJsonValueSchema),
]));

export const MessagePartSchema: z.ZodType<MessagePart> = z.discriminatedUnion('kind', [
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('thinking'),
    payload: z.object({ text: z.string() }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('text'),
    payload: z.object({
      text: z.string(),
      itemId: z.string().min(1).optional(),
      revision: z.number().int().nonnegative().optional(),
      operation: z.enum(['append', 'replace']).optional(),
      phase: z.enum(['commentary', 'final', 'unknown']).optional(),
    }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('tool_call'),
    payload: z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      args: ChatJsonValueSchema,
      state: z.enum(['running', 'completed', 'error']),
    }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('tool_result'),
    payload: z.object({
      tool_call_id: z.string().min(1),
      content: ChatJsonValueSchema,
      is_error: z.boolean(),
    }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('usage'),
    payload: ChatTurnUsageSchema,
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('error'),
    payload: z.object({ code: z.string().min(1), message: z.string() }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal('done'),
    payload: z.object({ reason: z.enum(['success', 'error', 'interrupted', 'closed']) }).strict(),
    createdAt: IsoTimestamp,
  }).strict(),
]);

export const ChatCredentialSelectionSchema: z.ZodType<ChatCredentialSelection> = z.object({
  source: z.enum(['auto', 'member', 'space', 'node']),
  credentialId: EntityIdSchema.optional(),
}).strict().refine(input => !input.credentialId || input.source === 'space', {
  message: 'credentialId is only valid with source space',
});

export const ChatReasoningEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);

export const ChatCredentialIntentSchema: z.ZodType<ChatCredentialIntent> = z.object({
  defaultChoice: z.object({ source: z.enum(['auto', 'member', 'space', 'node']) }).strict(),
  byProvider: z.object({
    anthropic: ChatCredentialSelectionSchema.optional(),
    openai: ChatCredentialSelectionSchema.optional(),
    kimi: ChatCredentialSelectionSchema.optional(),
    groq: ChatCredentialSelectionSchema.optional(),
    grok: ChatCredentialSelectionSchema.optional(),
    deepseek: ChatCredentialSelectionSchema.optional(),
    antigravity: ChatCredentialSelectionSchema.optional(),
  }).strict(),
}).strict();

export const ChatCredentialDisplaySchema: z.ZodType<ChatCredentialDisplay> = z.object({
  provider: z.enum(['anthropic', 'openai', 'kimi', 'groq', 'grok', 'antigravity', 'deepseek']),
  source: z.enum(['member', 'space', 'node']),
  credentialId: EntityIdSchema.optional(),
  label: z.string().optional(),
  resolutionReason: z.enum(['personal_default', 'member', 'space_default', 'node', 'pinned']),
}).strict();

export const ChatRuntimeStateSchema: z.ZodType<ChatRuntimeState> = z.object({
  schemaVersion: z.literal(1),
  configRevision: z.number().int().positive(),
  activeTurn: z.object({
    turnId: EntityIdSchema,
    configRevision: z.number().int().positive(),
    generation: z.number().int().positive().nullable(),
    model: z.string().min(1), provider: z.string().min(1), agentTool: z.string().min(1),
    reasoningEffort: ChatReasoningEffortSchema.nullable(),
    status: z.enum(['preparing', 'running', 'cancelling', 'interrupted', 'failed']),
    credential: ChatCredentialDisplaySchema.optional(),
  }).strict().nullable(),
  runtime: z.object({
    generation: z.number().int().positive().nullable(),
    phase: z.enum(['starting', 'ready', 'running', 'stopping', 'stopped', 'failed', 'unknown']),
    continuity: z.enum(['native_verified', 'portable_verified', 'pending', 'unavailable']),
    observedAt: IsoTimestamp.nullable(),
  }).strict(),
  pendingForNextClaim: z.boolean(),
}).strict();

const chatConfigMutationShape = {
  expectedConfigRevision: z.number().int().positive().optional(),
  clientMutationId: z.string().min(1).max(240).optional(),
};
const hasPinnedMutationRevision = (input: { clientMutationId?: string; expectedConfigRevision?: number }) =>
  input.clientMutationId === undefined || input.expectedConfigRevision !== undefined;
export const SetChatCredentialsInputSchema: z.ZodType<SetChatCredentialsInput> = z.object({
  credentialSelection: ChatCredentialSelectionSchema,
  ...chatConfigMutationShape,
}).strict().refine(hasPinnedMutationRevision, { message: 'clientMutationId requires expectedConfigRevision', path: ['expectedConfigRevision'] });
export const SetChatCredentialsResultSchema: z.ZodType<SetChatCredentialsResult> = z.object({
  chatId: EntityIdSchema, credentialSelection: ChatCredentialSelectionSchema,
  configRevision: z.number().int().positive().optional(),
  credentialIntent: ChatCredentialIntentSchema.optional(),
  appliesAt: z.literal('next_claim').optional(),
}).strict();

export const InterruptChatInputSchema: z.ZodType<InterruptChatInput> = z.object({}).strict() as z.ZodType<InterruptChatInput>;
export const InterruptChatResultSchema: z.ZodType<InterruptChatResult> = z.object({
  chatId: EntityIdSchema, disposition: z.enum(['requested', 'not_running']),
}).strict();

/** 328: the Coordinator's team on a chat turn — a field, never body text. */
const ChatTurnTeamSchema = z.object({
  members: z.array(z.object({
    name: z.string().min(1).max(120),
    teammateId: EntityIdSchema.optional(),
    model: z.string().min(1).max(120).optional(),
    effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(),
  }).strict()).min(1).max(32),
}).strict();

export const StartChatInputSchema: z.ZodType<StartChatInput> = z.object({
  mcpSelections: McpSelectionsSchema.optional(),
  credentialSelection: ChatCredentialSelectionSchema.optional(),
  reasoningEffort: ChatReasoningEffortSchema.nullable().optional(),
  spaceId: SpaceIdSchema,
  teammateId: EntityIdSchema,
  model: z.string().min(1),
  mode: z.enum(['ask', 'explain', 'plan', 'build', 'orchestrate', 'craft']),
  workdirMode: z.enum(['project', 'scratch']),
  projectId: EntityIdSchema.nullable().optional(),
  title: z.string().max(240).nullable().optional(),
  body: z.string().min(1).max(10000),
  attachmentIds: z.array(EntityIdSchema).max(16).optional(),
  aboutId: EntityIdSchema.nullable().optional(),
  team: ChatTurnTeamSchema.optional(),
  clientMutationId: z.string().min(1),
})
  .strict()
  // The pairing is refused HERE as well as in SQL, because a mismatch that only
  // the database catches surfaces as a 500-shaped error with a Postgres message
  // in it. Same rule, stated where the caller can read it.
  .refine(
    (input) => (input.workdirMode === 'project'
      ? typeof input.projectId === 'string'
      : input.projectId === undefined || input.projectId === null),
    { message: 'projectId is required for workdirMode "project" and refused for "scratch"' },
  ) as z.ZodType<StartChatInput>;

export const StartChatResultSchema: z.ZodType<StartChatResult> = z.lazy(() => z.object({
  chat: EntitySummarySchema,
  messageId: EntityIdSchema,
  warnings: z.array(ResultWarningSchema).min(1).optional(),
}).strict()) as z.ZodType<StartChatResult>;

/**
 * 276. `model` is checked against the launch catalog in the handler, not here:
 * the catalog is data that changes with releases, and a schema that enumerated
 * it would refuse a model the node can actually run the moment the two drift.
 * The shape is all this asserts.
 */
export const SetChatModelInputSchema: z.ZodType<SetChatModelInput> = z.object({
  model: z.string().min(1),
  reasoningEffort: ChatReasoningEffortSchema.nullable().optional(),
  credentialSelection: ChatCredentialSelectionSchema.optional(),
  ...chatConfigMutationShape,
}).strict().refine(hasPinnedMutationRevision, { message: 'clientMutationId requires expectedConfigRevision', path: ['expectedConfigRevision'] });

export const SetChatModelResultSchema: z.ZodType<SetChatModelResult> = z.object({
  chatId: EntityIdSchema,
  model: z.string().min(1),
  provider: z.string().min(1),
  agentTool: z.string().min(1).optional(),
  reasoningEffort: ChatReasoningEffortSchema.nullable().optional(),
  credentialSelection: ChatCredentialSelectionSchema.optional(),
  credentialIntent: ChatCredentialIntentSchema.optional(),
  configRevision: z.number().int().positive().optional(),
  appliesAt: z.literal('next_claim').optional(),
}).strict() as z.ZodType<SetChatModelResult>;

export const ChatTurnFrameSchema: z.ZodType<ChatTurnFrame> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('chat.turn.delta'),
    chatId: EntityIdSchema,
    messageId: EntityIdSchema,
    seq: z.number().int().nonnegative(),
    part: MessagePartSchema,
  }).strict(),
  z.object({
    type: z.literal('chat.turn.done'),
    chatId: EntityIdSchema,
    messageId: EntityIdSchema,
    usage: ChatTurnUsageSchema.nullable(),
  }).strict(),
]);

export const ChatContextFrameSchema: z.ZodType<ChatContextFrame> = z.lazy(() => z.object({
  type: z.literal('chat.context'),
  chatId: EntityIdSchema,
  context: SessionTranscriptContextSchema,
}).strict());

export const ChatStepFrameSchema: z.ZodType<ChatStepFrame> = z.object({
  type: z.literal('chat.step'),
  chatId: EntityIdSchema,
  turnId: EntityIdSchema,
  step: z.enum(['starting', 'connecting', 'thinking']),
  connectors: z.object({ ready: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).strict().optional(),
  leftOut: z.array(z.string()).optional(),
}).strict();

export const MessageViewSchema: z.ZodType<MessageView> = z.lazy(() => z.object({
  ...entitySummaryShape(),
  state: MessageStateSchema,
  content: MessageContentSchema,
  replyCount: z.number().int().nonnegative(),
  replies: pageOf(MessageViewSchema).optional(),
  pending: z.boolean().optional(),
  lastReplyAt: z.string().nullable().optional(),
  replyParticipants: z.array(ActorSummarySchema).optional(),
  parts: z.array(MessagePartSchema).optional(),
  turnInFlight: z.boolean().optional(),
  sourceWorkSessionId: EntityIdSchema.optional(),
  bridge: MessageBridgeViewSchema.optional(),
}).strict());

export const MessageDeliveryDispositionSchema: z.ZodType<MessageDeliveryDisposition> = z.lazy(() =>
  z.object({
    targetMessageId: z.string().min(1),
    targetWorkSessionId: z.string().min(1),
    status: z.enum(['accepted', 'skipped', 'undelivered']),
    reason: z.string().min(1).optional(),
    deliveryId: z.string().min(1).optional(),
    detail: z.string().min(1).optional(),
  }).strict());

export const MessageBatchResultSchema: z.ZodType<MessageBatchResult> = z.lazy(() => z.object({
  messageBatchId: z.string().min(1),
  messages: z.array(MessageViewSchema).min(1).max(16),
  // Optional, not nullable: absent means the batch named no session. An empty
  // array would read as "every target failed" and is therefore never emitted.
  delivery: z.array(MessageDeliveryDispositionSchema).min(1).optional(),
  bridgeDelivery: z.array(BridgeDeliverySchema).min(1).optional(),
  warnings: z.array(ResultWarningSchema).min(1).optional(),
}).strict());

export const ActivityItemSchema: z.ZodType<ActivityItem> = z.lazy(() => z.object({
  id: z.string(),
  entityId: EntityIdSchema.nullable().optional(),
  actor: ActorSummarySchema.nullable().optional(),
  verb: z.string(),
  summary: z.record(z.unknown()),
  createdAt: IsoTimestamp,
  refId: z.string().nullable().optional(),
  workSessionId: EntityIdSchema.nullable().optional(),
}).strict());

export const PresenceSnapshotSchema: z.ZodType<PresenceSnapshot> = z.object({
  viewers: z.array(ActorSummarySchema),
  typingActorIds: z.array(EntityIdSchema),
  updatedAt: IsoTimestamp,
}).strict();

export const VoiceParticipantSchema: z.ZodType<VoiceParticipant> = z.object({
  memberId: EntityIdSchema,
  name: z.string(),
}).strict();

export const VoiceRoomsFrameSchema: z.ZodType<VoiceRoomsFrame> = z.object({
  type: z.literal('voice.rooms'),
  spaceId: SpaceIdSchema,
  rooms: z.array(z.object({
    voiceChannelId: EntityIdSchema,
    participants: z.array(VoiceParticipantSchema),
  }).strict()),
}).strict();

const VoiceTalkSettingsShape = {
  sessionId: EntityIdSchema.nullable(),
  onSubject: z.boolean(),
  onWork: z.boolean(),
  afterPauseSec: z.number().int().min(3).max(600).nullable(),
  everyMin: z.number().int().min(1).max(60).nullable(),
  atEnd: z.boolean(),
  decides: z.enum(['jev', 'gemini']).nullable(),
  /* One letter alone would call it with every other sentence. */
  wakeWords: z.array(z.string().trim().min(2).max(40).regex(/[\p{L}\p{N}]/u, 'a wake word needs a letter')).max(12),
};

export const VoiceTalkInputSchema: z.ZodType<VoiceTalkInput> = z.discriminatedUnion('do', [
  z.object({ do: z.literal('listen'), on: z.boolean() }).strict(),
  z.object({ do: z.literal('say'), text: z.string().max(4_000), level: z.number().min(0).max(1), typed: z.boolean().optional() }).strict(),
  z.object({ do: z.literal('catch') }).strict(),
  z.object({ do: z.literal('set'), settings: z.object(VoiceTalkSettingsShape).partial().strict() }).strict(),
  z.object({ do: z.literal('card'), id: z.string(), end: z.enum(['done', 'no']), entityId: EntityIdSchema.nullable().optional() }).strict(),
  z.object({ do: z.literal('wrong'), id: z.string(), wrong: z.boolean() }).strict(),
]);

export const NotificationItemSchema: z.ZodType<NotificationItem> = z.lazy(() => z.object({
  id: z.string(),
  spaceId: SpaceIdSchema,
  kind: z.string(),
  actor: ActorSummarySchema.nullable().optional(),
  target: EntitySummarySchema.nullable().optional(),
  message: z.string().optional(),
  recipient: ActorSummarySchema,
  readAt: IsoTimestamp.nullable(),
  createdAt: IsoTimestamp,
}).strict());

// ---------------------------------------------------------------------------
// Realtime events
// ---------------------------------------------------------------------------

/** AM-2 §3: the envelope every event variant carries. */
const workspaceEventEnvelopeShape = {
  spaceId: SpaceIdSchema,
  seq: z.number().int().nonnegative(),
  occurredAt: IsoTimestamp,
  schemaVersion: z.number().int().positive(),
};

export const WorkspaceEventSchema: z.ZodType<WorkspaceEvent> = z.lazy(() => z.union([
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('entity.seen'),
    entityId: EntityIdSchema,
    seenAt: IsoTimestamp,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['entity.upsert', 'entity.deleted']),
    entity: EntitySummarySchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  // Recency-only touch (migration 165). Strict, like every other arm: an
  // `entity` key smuggled onto this event would mean a producer emitted a full
  // snapshot down the cheap path, which is the one thing this event exists to
  // prevent.
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('entity.activity_touched'),
    id: EntityIdSchema,
    kind: EntityKindSchema,
    activityAt: IsoTimestamp,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['edge.upsert', 'edge.deleted']),
    edge: EdgeViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  // Spec D1 §4.6 (299).
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('session.outcome_changed'),
    sessionId: EntityIdSchema,
    from: WorkSessionOutcomeSchema,
    to: WorkSessionOutcomeSchema,
    outcomeBy: EntityIdSchema.nullable(),
    receiptMessageId: EntityIdSchema.nullable(),
    outcomeSource: WorkSessionOutcomeSourceSchema.nullable(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('session.process_changed'),
    sessionId: EntityIdSchema,
    from: WorkSessionStatusSchema,
    to: WorkSessionStatusSchema,
    endedKind: WorkSessionEndedKindSchema.nullable(),
    endedReason: z.string().nullable(),
    endedByNode: z.string().min(1).optional(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('session.talk_changed'),
    sessionId: EntityIdSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('edge.ended'),
    edgeId: z.string(),
    edgeType: z.literal('working_on'),
    sourceId: EntityIdSchema,
    targetId: EntityIdSchema,
    endReason: ClaimEndReasonSchema,
    endedAt: IsoTimestamp,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['message.created', 'message.updated', 'message.deleted']),
    anchorId: EntityIdSchema,
    // Optional + nullable so stored rows and older projectors that never emitted
    // this envelope-level provenance stay valid under `assertWorkspaceEvent`.
    sourceWorkSessionId: EntityIdSchema.nullable().optional(),
    message: MessageViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('counter.changed'),
    entityId: EntityIdSchema,
    counters: EntityCountersSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('activity.created'),
    activity: ActivityItemSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['notification.created', 'notification.read']),
    notification: NotificationItemSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('menu.updated'),
    menu: MenuConfigSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('space.default_channel.updated'),
    channelId: EntityIdSchema.nullable(),
    settingsRevision: z.number().int().positive(),
    clientMutationId: z.string().optional(),
  }).strict(),
  // Styles (284, spec §4.3): RPC-authored passthrough, STRICT like every
  // passthrough arm. The first two are recipient-targeted rows.
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('personal_style.updated'),
    id: z.string().uuid(),
    version: z.number().int().positive(),
    doc: StoredStyleDocSchema.nullable(),
    resolvedHash: z.string().nullable(),
    deleted: z.boolean(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('identity.style_prefs.updated'),
    currentStyle: z.string(),
    darkStyle: z.string().nullable(),
    followOs: z.boolean(),
    revision: z.number().int().positive(),
    currentHash: z.string().nullable(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('space.style_default.updated'),
    defaultStyle: z.string(),
    revision: z.number().int().positive(),
    clientMutationId: z.string().optional(),
  }).strict(),
  // Git facts (Tier 4 git×graph): RPC-authored passthrough — SQL authors in
  // db/migrations/083 build these payloads contract-shaped. STRICT, like every
  // passthrough arm, so an off-contract stored row fails the tripwire.
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('git.commit_recorded'),
    commitEntityId: EntityIdSchema,
    repo: z.string(),
    sha: z.string(),
    provider: z.string(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('git.pr_state_changed'),
    prEntityId: EntityIdSchema,
    repo: z.string(),
    number: z.number().int().positive(),
    previousState: z.enum(['open', 'merged', 'closed', 'draft']),
    state: z.enum(['open', 'merged', 'closed', 'draft']),
    headSha: z.string().nullable().optional(),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('git.worktree_status_changed'),
    worktreeEntityId: EntityIdSchema,
    projectId: z.string(),
    branch: z.string(),
    previousStatus: z.enum(['active', 'merged', 'abandoned', 'deleted']),
    status: z.enum(['active', 'merged', 'abandoned', 'deleted']),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('project.association.corrected'),
    result: EdgeCorrectionResultSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['handoff.prepared', 'handoff.delivery_settled', 'handoff.recorded', 'handoff.withdrawn']),
    handoff: HandoffViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['message.delivery_reserved', 'message.delivery_settled']),
    delivery: MessageDeliveryRecordSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('message.attachments.updated'),
    message: MessageViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum([
      'interaction_profile.proposed', 'interaction_profile.updated',
      'interaction_profile.activated', 'interaction_profile.retired',
    ]),
    profile: InteractionProfileViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('interaction_profile.validated'),
    validation: ProfileValidationViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('interaction_profile.default_updated'),
    target: z.discriminatedUnion('type', [
      z.object({ type: z.literal('team_member'), value: TeammateProfileDefaultViewSchema }).strict(),
      z.object({ type: z.literal('space'), value: SpaceProfileDefaultViewSchema }).strict(),
    ]),
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.enum(['work_session.profile_pinned', 'work_session.profile_repinned']),
    pin: InteractionProfilePinViewSchema,
    clientMutationId: z.string().optional(),
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('presence.changed'),
    entityId: EntityIdSchema,
    presence: PresenceSnapshotSchema,
  }).strict(),
  z.object({
    ...workspaceEventEnvelopeShape,
    type: z.literal('typing.changed'),
    anchorId: EntityIdSchema,
    typingActorIds: z.array(EntityIdSchema),
  }).strict(),
]));

// ---------------------------------------------------------------------------
// The client→server control channel (§5)
//
// `.strict()` like every other input schema: an unknown key is `invalid_input`,
// not a silently ignored field. This matters more here than on an HTTP body,
// because a mistyped control frame that parsed leniently would leave a client
// believing it is subscribed to a Space the server never added it to — the
// failure mode is silence, which reads exactly like "this Space is quiet".
// ---------------------------------------------------------------------------

/**
 * A `since` cursor: a non-negative safe integer per-Space `seq` (AM-2 §3).
 *
 * Validated rather than coerced, for the same reason `events.poll` validates
 * its `?since=`: `Number('abc')` is `NaN`, and `seq > NaN` is false for every
 * row, so a malformed cursor would return an empty replay that a client reads
 * as "you have missed nothing".
 */
const ControlSinceSchema = z.number().int().nonnegative().safe();

/** A window-generated id (uuid in practice); bounded, never parsed for meaning. */
const WorkspaceInstanceIdSchema = z.string().min(1).max(128);

const ControlSpaceIdsSchema = z.array(SpaceIdSchema).min(1).max(MAX_CONTROL_FRAME_SPACES);

export const WorkspaceControlFrameSchema: z.ZodType<WorkspaceControlFrame> =
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('subscribe'), spaceIds: ControlSpaceIdsSchema }).strict(),
    z.object({ type: z.literal('unsubscribe'), spaceIds: ControlSpaceIdsSchema }).strict(),
    z.object({ type: z.literal('presence'), on: z.boolean() }).strict(),
    z.object({ type: z.literal('resume'), spaceId: SpaceIdSchema, since: ControlSinceSchema }).strict(),
    z.object({
      type: z.literal('presence.set'),
      spaceId: SpaceIdSchema,
      entityId: EntityIdSchema,
      viewing: z.boolean(),
      typing: z.boolean(),
    }).strict(),
    z.object({ type: z.literal('transcript.watch'), sessionId: EntityIdSchema }).strict(),
    z.object({ type: z.literal('transcript.unwatch'), sessionId: EntityIdSchema }).strict(),
    z.object({
      type: z.literal('workspace.register'),
      spaceId: SpaceIdSchema,
      instanceId: WorkspaceInstanceIdSchema,
      windowId: WorkspaceInstanceIdSchema,
      focused: z.boolean(),
      visible: z.boolean(),
      view: z.string().min(1).max(64),
      mounted: z.boolean(),
      revision: z.number().int().nonnegative().safe(),
      lastFocusedAt: z.string().max(64).optional(),
      // Multiple workspaces (API doc 01a115c4 §7.1): optional, so a window
      // that predates them registers exactly as before (S9).
      caps: z.array(z.enum(WORKSPACE_WINDOW_CAPS)).max(8).optional(),
      workspaceId: z.string().uuid().nullable().optional(),
    }).strict(),
    z.object({ type: z.literal('workspace.unregister'), instanceId: WorkspaceInstanceIdSchema }).strict(),
    z.object({
      type: z.literal('workspace.apply'),
      spaceId: SpaceIdSchema,
      instanceId: WorkspaceInstanceIdSchema,
      requestId: z.string().min(1).max(128),
      env: z.record(z.unknown()),
      ids: z.array(z.string().min(1).max(128)).max(16),
      workspaceId: z.string().uuid().nullable().optional(),
    }).strict(),
    z.object({
      type: z.literal('workspace.import'),
      spaceId: SpaceIdSchema,
      instanceId: WorkspaceInstanceIdSchema,
      state: z.record(z.unknown()),
      drafts: z.array(z.object({
        draftId: z.string().uuid(),
        kind: acceptingKindAliases(z.string().min(1).max(64)),
        values: z.record(z.unknown()),
      }).strict()).max(30),
      workspaceId: z.null().optional(),
    }).strict(),
    z.object({
      type: z.literal('workspace.draft.patch'),
      spaceId: SpaceIdSchema,
      instanceId: WorkspaceInstanceIdSchema,
      draftId: z.string().uuid(),
      kind: z.string().min(1).max(64),
      fields: z.record(z.object({ v: z.unknown(), base: z.number().int().nonnegative() }).strict()),
      workspaceId: z.string().uuid().optional(),
    }).strict(),
    z.object({
      type: z.literal('workspace.result'),
      instanceId: WorkspaceInstanceIdSchema,
      requestId: z.string().min(1).max(128),
      result: z.record(z.unknown()),
    }).strict(),
  ]);

export const WorkspaceControlAckSchema: z.ZodType<WorkspaceControlAck> = z.object({
  type: z.literal('control.refused'),
  frame: z.enum([
    'subscribe', 'unsubscribe', 'presence', 'resume', 'presence.set',
    'workspace.register', 'workspace.unregister', 'workspace.result',
    'workspace.apply', 'workspace.import', 'workspace.draft.patch',
    'transcript.watch', 'transcript.unwatch',
  ]),
  spaceId: SpaceIdSchema.optional(),
  sessionId: EntityIdSchema.optional(),
  reason: z.enum(['forbidden', 'malformed']),
}).strict();

// ---------------------------------------------------------------------------
// Commands: shared envelope, results, undo
// ---------------------------------------------------------------------------

const commandContextShape = {
  actorId: EntityIdSchema.optional(),
  clientMutationId: z.string().optional(),
  workSessionId: EntityIdSchema.optional(),
};

export const CommandContextSchema: z.ZodType<CommandContext> =
  z.object(commandContextShape).strict();

/**
 * Authored header text. LENIENT (migration 223): no length, count or blank
 * refusals here or in the RPC, which trims, drops blanks and dedupes keywords.
 * `AUTHORED_HEADER_LIMITS` is guidance only; the request-size limit is the
 * only ceiling.
 */
const headerTextShape = {
  whenToUse: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  keywords: z.array(z.string()).optional(),
};
export const HeaderTextInputSchema: z.ZodType<HeaderTextInput> = z.object(headerTextShape).strict();

export const ServerConnectionNameSchema = z.string()
  .min(1)
  .max(63)
  .regex(/^[a-z][a-z0-9-]*$/, 'name must start with a letter and contain only lowercase letters, digits, and hyphens');

export const ServerConnectionBaseUrlSchema = z.string().min(1).max(2048).url().superRefine((value, ctx) => {
  // `.url()` records its issue without ABORTING, so this refinement still runs
  // on a non-URL — and an unguarded `new URL(value)` then THROWS out of
  // safeParse (TypeError, not a ZodError). Refine only what parses.
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'baseUrl must use http or https' });
  }
  if (url.username || url.password) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'baseUrl must not contain credentials' });
  }
  if (url.hash) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'baseUrl must not contain a fragment' });
  }
  if ((url.pathname && url.pathname !== '/') || url.search) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'baseUrl must be an origin without a path or query' });
  }
});

export const ServerConnectionSchema: z.ZodType<ServerConnection> = z.object({
  id: z.string().uuid(),
  name: ServerConnectionNameSchema,
  baseUrl: ServerConnectionBaseUrlSchema,
  username: z.string().min(1).max(100).nullable().optional(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).strict();

export const ServerConnectionCreateInputSchema: z.ZodType<ServerConnectionCreateInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  name: ServerConnectionNameSchema,
  baseUrl: ServerConnectionBaseUrlSchema,
  username: z.string().min(1).max(100).nullable().optional(),
}).strict();

export const ServerConnectionDeleteInputSchema: z.ZodType<ServerConnectionDeleteInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
}).strict();

/** Profile links point to an individual profile. Reject credentials, other
 * hosts, repositories and tracking parameters in the stored URL. */
export const IdentityProfileContactsSchema: z.ZodType<IdentityProfileContacts> = z.object({
  email: z.string().max(320).email('Enter a valid email address.').nullish(),
  phone: z.string().max(40).refine((phone) => {
    const digits = phone.replace(/\D/g, '').length;
    return /^\+?[\d ().-]+$/.test(phone) && digits >= 7 && digits <= 15;
  }, 'Enter a phone number with 7 to 15 digits.').nullish(),
  linkedin: z.string().max(512).regex(
    /^https:\/\/(?:www\.|[a-z]{2}\.)?linkedin\.com\/in\/(?:[\p{L}\p{N}_-]|%[a-f\d]{2})+\/?$/iu,
    'Use a LinkedIn profile URL like https://www.linkedin.com/in/your-name.',
  ).nullish(),
  github: z.string().max(100).regex(
    /^https:\/\/(?:www\.)?github\.com\/[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}\/?$/i,
    'Use a GitHub profile URL like https://github.com/your-name.',
  ).nullish(),
}).strict();

/**
 * No `commandContextShape` here: the DTO declares no `actorId` on purpose
 * (see the interface), so an actor on the wire is refused by strictness.
 * The `globalId` shape mirrors the 067 check constraint exactly — a
 * non-empty issuer, one colon seam, a non-empty subject, no whitespace.
 */
export const IdentityProfileUpdateInputSchema: z.ZodType<IdentityProfileUpdateInput> = z.object({
  clientMutationId: z.string().min(1),
  contacts: IdentityProfileContactsSchema.optional(),
  displayName: z.string().min(1).max(200).optional(),
  avatar: z.string().min(1).max(2000).optional(),
  email: z.string().min(3).max(320).optional(),
  globalId: z.string().min(3).max(200).regex(/^[^:\s]+:\S+$/, {
    message: 'globalId must be issuer:subject with no whitespace',
  }).optional(),
}).strict();

export const IdentityProfileViewSchema: z.ZodType<IdentityProfileView> = z.object({
  identityId: z.string().min(1).max(200),
  displayName: z.string().nullable(),
  avatar: z.string().nullable(),
  email: z.string().nullable(),
  globalId: z.string().nullable(),
}).strict();

// ---------------------------------------------------------------------------
// auth.* (Identity v2 Stage 1). No `commandContextShape` on any input: the
// DTOs declare neither `actorId` nor `clientMutationId` on purpose (see the
// interfaces), so strictness refuses both on the wire.
// ---------------------------------------------------------------------------

/** Mirrors the 002 check constraint: 1–100 chars after trim. Normalized lower-case server-side. */
const AuthUsernameSchema = z.string().min(1).max(100).regex(/^\S+$/, {
  message: 'username must not contain whitespace',
});

/** The UI's MIN_PASSWORD_LENGTH is 8; the server refuses shorter outright. */
const AuthPasswordSchema = z.string().min(8).max(1024);

export const AuthSignupInputSchema: z.ZodType<AuthSignupInput> = z.object({
  username: AuthUsernameSchema,
  password: AuthPasswordSchema,
  displayName: z.string().min(1).max(200).optional(),
  email: z.string().min(3).max(320).optional(),
  isNodeAdmin: z.boolean().optional(),
}).strict();

export const AuthLoginInputSchema: z.ZodType<AuthLoginInput> = z.object({
  username: AuthUsernameSchema,
  password: z.string().min(1).max(1024),
  kind: z.enum(['browser', 'cli']).optional(),
  label: z.string().min(1).max(200).optional(),
}).strict();

export const AuthLogoutInputSchema: z.ZodType<AuthLogoutInput> = z.object({
  sessionId: z.string().uuid().optional(),
}).strict();

export const AuthAccountViewSchema: z.ZodType<AuthAccountView> = z.object({
  accountId: z.string().uuid(),
  identityId: z.string().min(1).max(200),
  username: z.string().min(1).max(100),
  displayName: z.string().nullable(),
  isNodeAdmin: z.boolean(),
  isOwner: z.boolean(),
}).strict();

export const AuthSessionViewSchema: z.ZodType<AuthSessionView> = z.object({
  sessionId: z.string().uuid(),
  kind: z.enum(['browser', 'cli', 'agent', 'agent_runtime', 'link']),
  actingAsTeamMemberId: z.string().uuid().nullable(),
  runtimeMemberId: z.string().uuid().nullable().optional(),
  runtimeThreadRootId: z.string().uuid().nullable().optional(),
  runtimeChatId: z.string().uuid().nullable().optional(),
  label: z.string().nullable(),
  spaceId: z.string().uuid().nullable().optional(),
  createdAt: IsoTimestamp.optional(),
  expiresAt: IsoTimestamp,
}).strict();

export const AuthSignupResultSchema: z.ZodType<AuthSignupResult> = z.object({
  account: AuthAccountViewSchema,
}).strict();

export const AuthLoginResultSchema: z.ZodType<AuthLoginResult> = z.object({
  token: z.string().min(1),
  account: AuthAccountViewSchema,
  session: AuthSessionViewSchema,
}).strict();

/**
 * `auth.space.enter`. Strict: the kind is inherited from the presenting session
 * and the space is the only choice the caller makes, so a `kind` or `actorId`
 * on the wire is a 400.
 */
export const AuthSpaceEnterInputSchema: z.ZodType<AuthSpaceEnterInput> = z.object({
  spaceId: z.string().uuid(),
  label: z.string().min(1).max(200).optional(),
  spacePassword: z.string().min(1).max(1024).optional(),
}).strict();

/** W5 (K2): the space-password setting and the P5 admin ops. Strict bodies. */
export const SpacePasswordSetRequiredInputSchema: z.ZodType<SpacePasswordSetRequiredInput> = z.object({
  required: z.boolean(),
  password: AuthPasswordSchema.optional(),
}).strict();

export const SpacePasswordResetInputSchema: z.ZodType<SpacePasswordResetInput> = z.object({
  password: AuthPasswordSchema,
}).strict();

export const SpacePasswordLockInputSchema: z.ZodType<SpacePasswordLockInput> = z.object({
  locked: z.boolean(),
}).strict();

export const AuthSpaceEnterResultSchema: z.ZodType<AuthSpaceEnterResult> = z.object({
  token: z.string().min(1),
  spaceId: z.string().uuid(),
  session: AuthSessionViewSchema,
}).strict();

export const AuthLogoutResultSchema: z.ZodType<AuthLogoutResult> = z.object({
  sessionId: z.string().uuid(),
  revoked: z.boolean(),
}).strict();

/** `auth.sessions.list` (W4). A query parameter; anything else is a 400. */
export const AuthSessionsListInputSchema: z.ZodType<AuthSessionsListInput> = z.object({
  spaceId: z.string().uuid().optional(),
}).strict();

export const AuthSessionListingSchema: z.ZodType<AuthSessionListing> = z.object({
  sessionId: z.string().uuid(),
  kind: z.enum(['browser', 'cli', 'agent', 'agent_runtime', 'bridge_runtime']),
  createdAt: IsoTimestamp,
  lastUsedAt: IsoTimestamp.nullable(),
  expiresAt: IsoTimestamp,
  label: z.string().nullable(),
  spaceId: z.string().uuid().nullable(),
  spaceName: z.string().nullable(),
  parentSessionId: z.string().uuid().nullable(),
  origin: z.enum(['login', 'space_enter', 'spawn', 'chat', 'link']),
  originEntityId: z.string().uuid().nullable(),
  owner: z.object({
    identityId: z.string().min(1).max(200),
    displayName: z.string().nullable(),
  }).strict(),
  current: z.boolean(),
}).strict();

export const AuthSessionsListResultSchema: z.ZodType<AuthSessionsListResult> = z.object({
  spaceId: z.string().uuid().nullable(),
  sessions: z.array(AuthSessionListingSchema),
}).strict();

export const AuthSessionsRevokeResultSchema: z.ZodType<AuthSessionsRevokeResult> = z.object({
  sessionId: z.string().uuid(),
  revoked: z.boolean(),
  revokedSessionIds: z.array(z.string().uuid()),
}).strict();

export const AuthSessionGetResultSchema: z.ZodType<AuthSessionGetResult> = z.object({
  authKind: z.enum(['bearer', 'auto-owner']),
  account: AuthAccountViewSchema,
  session: AuthSessionViewSchema.nullable(),
}).strict();

/**
 * The claim token as it travels: `tm8c_<secret>`, mirroring `tm8s_` for
 * sessions. The prefix is asserted here so a caller pasting a SESSION token
 * into the claim field is refused by the schema with a shape error rather than
 * by the database with an opaque `28000` — the two are easy to confuse and
 * both start `tm8`.
 */
const NodeClaimTokenSchema = z.string().min(8).max(200).regex(/^tm8c_[A-Za-z0-9_-]+$/, {
  message: 'claim token must look like tm8c_…',
});

export const AuthClaimInputSchema: z.ZodType<AuthClaimInput> = z.object({
  token: NodeClaimTokenSchema.optional(),
  username: AuthUsernameSchema,
  password: AuthPasswordSchema,
  displayName: z.string().min(1).max(200).optional(),
  email: z.string().min(3).max(320).optional(),
  kind: z.enum(['browser', 'cli']).optional(),
}).strict();

export const AuthClaimResultSchema: z.ZodType<AuthClaimResult> = z.object({
  token: z.string().min(1),
  account: AuthAccountViewSchema,
  session: AuthSessionViewSchema,
}).strict();

export const AuthClaimStatusResultSchema: z.ZodType<AuthClaimStatusResult> = z.object({
  claimed: z.boolean(),
  mode: z.enum(['single', 'multi']),
  signupPath: z.enum(['claim', 'invite', 'admin']),
  projectIsolation: z.enum(['shared', 'isolated']),
  tokenRequired: z.boolean().optional(),
}).strict();

/**
 * `meta.get`. Deliberately NOT `.strict()` and lenient on version strings: an
 * older reader must parse a newer node's answer (unknown fields are stripped,
 * unknown operation names kept), because that answer is how it learns it is too
 * old. The digest is the one field with a fixed form.
 */
export const MetaGetResultSchema: z.ZodType<MetaGetResult> = z.object({
  contractVersion: z.string().min(1),
  catalogSha256: z.string().regex(/^[0-9a-f]{64}$/),
  eventSchemaVersion: z.number().int().positive(),
  features: z.array(z.string().min(1)),
  minClients: z.record(z.string().min(1), z.string().min(1)),
});

export const AuthClaimReissueResultSchema: z.ZodType<AuthClaimReissueResult> = z.object({
  token: z.string().min(1),
  claimUrl: z.string().min(1),
  tokenPath: z.string().nullable(),
}).strict();

/**
 * `auth.password.change`. Strict, and both fields required: this is CHANGE, so
 * the current password is not optional. `newPassword` obeys the same 8–1024
 * floor `auth.signup`/`auth.claim` do; `currentPassword` only has to be a
 * non-empty string, because whatever the account currently holds is what will
 * be proven against — refusing a short current password here would just leak
 * that the stored one is short.
 */
export const AuthPasswordChangeInputSchema: z.ZodType<AuthPasswordChangeInput> = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: AuthPasswordSchema,
}).strict();

export const AuthPasswordChangeResultSchema: z.ZodType<AuthPasswordChangeResult> = z.object({
  accountId: z.string().uuid(),
  revokedOtherSessions: z.number().int().nonnegative(),
}).strict();

/**
 * `auth.invite.signup`. Claim-free, so — like `auth.invite.resolve` — strictness
 * is the only control on this body and an `actorId`/`clientMutationId` on the
 * wire is a 400 rather than a field nobody is in a position to check. The
 * credential rules mirror `auth.signup`/`auth.claim`.
 */
export const AuthInviteSignupInputSchema: z.ZodType<AuthInviteSignupInput> = z.object({
  code: z.string().min(1),
  username: AuthUsernameSchema,
  password: AuthPasswordSchema,
  displayName: z.string().min(1).max(200).optional(),
  email: z.string().min(3).max(320).optional(),
  kind: z.enum(['browser', 'cli']).optional(),
  spacePassword: AuthPasswordSchema.optional(),
}).strict();

export const AuthInviteSignupResultSchema: z.ZodType<AuthInviteSignupResult> = z.object({
  token: z.string().min(1),
  account: AuthAccountViewSchema,
  session: AuthSessionViewSchema,
  spaceId: SpaceIdSchema,
  memberId: EntityIdSchema,
}).strict();

// ---------------------------------------------------------------------------
// credentials.* (Tier B, sub-doc 11 §D).
//
// NO `commandContextShape` ON ANY INPUT HERE, and unlike `auth.*` the reason is
// a security property rather than a modelling one: `commandContextShape`
// carries `actorId`, and `.strict()` without it makes an acting-as claim a
// VALIDATION FAILURE instead of a field the server has to remember to ignore.
// That is finding D2's third and outermost layer — the wire, the service
// (`W2CredentialSessionsService.start` throws on a claims `actorId`) and the
// SQL (`internal.current_member_id`, never `internal.resolve_actor`).
//
// `clientMutationId` IS admitted, because `commandAcceptsClientMutationId`
// returns true for everything outside `auth.*`; refusing it here would make
// every credential command fail with `Unrecognized key(s)` the moment the
// ledger is enabled.
// ---------------------------------------------------------------------------

/**
 * Every declared login-terminal provider; credential storage remains
 * shape-specific.
 *
 * `kimi`, `groq` and `grok` are login-terminal providers like the rest — same Connect
 * button, same PTY, same probe — but the program that terminal runs is tm8's
 * own paste harness for vendor API keys.
 * The wire does not distinguish them, and deliberately so: a client rendering
 * a connection card needs the provider name and its status, not the mechanism
 * by which the secret was captured.
 */
export const CredentialProviderNameSchema: z.ZodType<CredentialProviderName> =
  z.enum(['anthropic', 'openai', 'github', 'gemini', 'hermes', 'cursor', 'kimi', 'groq', 'grok', 'antigravity', 'deepseek']);

/** Mirrors 083's `account_agent_credentials.status` CHECK exactly. */
const CredentialStatusSchema = z.enum(['active', 'stale', 'revoked']);

// `active` is not derivable from the rest of the card: a `kimi` entry that is
// not connected still describes what connecting it would do, so the UI must be
// told which sentence to write rather than inferring it from `connected`.
export const CredentialRoutingViewSchema: z.ZodType<CredentialRoutingView> = z.object({
  agentTool: z.string(),
  role: z.literal('backend'),
  counterpart: CredentialProviderNameSchema,
  active: z.boolean(),
}).strict();

export const CredentialConnectionViewSchema: z.ZodType<CredentialConnectionView> = z.object({
  provider: CredentialProviderNameSchema,
  connected: z.boolean(),
  // Nullable rather than optional, and never absent: anthropic can NEVER
  // populate it (R4), so a UI that treats "missing" and "null" differently
  // would render two different cards for one permanent fact.
  login: z.string().nullable(),
  authMethod: z.string().nullable(),
  // Wider than CredentialStatusSchema on purpose: `unavailable` is a node
  // measurement that never reaches the credential row's CHECK. Omitting it
  // here would make every status response for an uninstalled CLI fail
  // validation at the wire boundary rather than render honestly.
  status: z.union([CredentialStatusSchema, z.literal('unavailable')]).nullable(),
  connectedAt: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
  // Nullable-never-absent, like `login` above: six of the eight providers route
  // nothing, permanently.
  routing: CredentialRoutingViewSchema.nullable(),
}).strict();

export const CredentialsStatusViewSchema: z.ZodType<CredentialsStatusView> = z.object({
  providers: z.array(CredentialConnectionViewSchema),
  // The honest-degradation field. `absent` means the github entry's `connected`
  // is UNKNOWN, not measured false — 079 ships on the deployed staging line and
  // is reachable from no local git object.
  gitCredentialStore: z.enum(['present', 'absent']),
}).strict();

export const CredentialsDeleteInputSchema: z.ZodType<CredentialsDeleteInput> = z.object({
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsDeleteResultSchema: z.ZodType<CredentialsDeleteResult> = z.object({
  provider: CredentialProviderNameSchema,
  revoked: z.boolean(),
  terminatedCredentialSessionIds: z.array(z.string()),
  terminatedAgentSessionIds: z.array(z.string()),
  failures: z.array(z.object({
    step: z.enum(['revoke', 'credentialSession', 'agentSession']),
    sessionId: z.string().optional(),
    reason: z.string(),
  }).strict()),
}).strict();

// ---------------------------------------------------------------------------
// credentials.serviceKeys.* — keys tm8 uses server-side, never agent credentials
// ---------------------------------------------------------------------------

/** Deliberately NOT a member of `CredentialProviderNameSchema`: see the DTO. */
export const ServiceKeyProviderNameSchema: z.ZodType<ServiceKeyProviderName> = z.enum(['typesafe']);

/**
 * The longest key accepted. TypeSafe keys are far shorter; the bound only keeps
 * a pasted essay out of the ciphertext column (093's own bound is 4096 bytes).
 */
export const SERVICE_KEY_MAX_LENGTH = 1024;

export const ServiceKeyViewSchema: z.ZodType<ServiceKeyView> = z.object({
  provider: ServiceKeyProviderNameSchema,
  connected: z.boolean(),
  // Four characters at most: a hint for recognition, never enough to use.
  keyHint: z.string().max(4).nullable(),
  updatedAt: z.string().nullable(),
  nodeFallback: z.boolean(),
}).strict();

export const CredentialsServiceKeysStatusViewSchema: z.ZodType<CredentialsServiceKeysStatusView> = z.object({
  keys: z.array(ServiceKeyViewSchema),
  store: z.enum(['present', 'absent']),
}).strict();

export const CredentialsServiceKeyPutInputSchema: z.ZodType<CredentialsServiceKeyPutInput> = z.object({
  // Trimmed before the bound so a trailing newline from a paste is not a key
  // character; whitespace INSIDE a key is refused because no API key has any.
  apiKey: z.string().trim().min(8).max(SERVICE_KEY_MAX_LENGTH).regex(/^\S+$/, 'an API key contains no whitespace'),
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsServiceKeyDeleteInputSchema: z.ZodType<CredentialsServiceKeyDeleteInput> = z.object({
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsServiceKeyDeleteResultSchema: z.ZodType<CredentialsServiceKeyDeleteResult> = z.object({
  provider: ServiceKeyProviderNameSchema,
  revoked: z.boolean(),
}).strict();

// ---------------------------------------------------------------------------
// credentials.space.* and node.credentials.* — space credentials (206)
// ---------------------------------------------------------------------------

export const SpaceCredentialProviderNameSchema: z.ZodType<SpaceCredentialProviderName> =
  z.enum(['anthropic', 'openai', 'github']);
/** server_only_space_credentials: stored as a space credential, spent server-side, never bound by a session. */
export const SERVER_ONLY_CREDENTIAL_PROVIDERS: readonly ServerOnlyCredentialProviderName[] = Object.freeze(['typesafe', 'gemini', 'mcp', 'tool', 'whatsapp']);
export const ServerOnlyCredentialProviderNameSchema: z.ZodType<ServerOnlyCredentialProviderName> = z.enum(['typesafe', 'gemini', 'mcp', 'tool', 'whatsapp']);
export const SpaceCredentialStoredProviderNameSchema: z.ZodType<SpaceCredentialStoredProviderName> =
  z.enum(['anthropic', 'openai', 'github', 'typesafe', 'gemini', 'mcp', 'tool', 'whatsapp']);
/** True for a provider that must never reach a session (gate 8). */
export function isServerOnlyCredentialProvider(provider: string): provider is ServerOnlyCredentialProviderName {
  return (SERVER_ONLY_CREDENTIAL_PROVIDERS as readonly string[]).includes(provider);
}
export const SpaceCredentialShapeSchema: z.ZodType<SpaceCredentialShape> = z.enum(['login', 'api_key', 'token', 'connection']);
export const SpaceCredentialStatusSchema: z.ZodType<SpaceCredentialStatus> =
  z.enum(['pending', 'active', 'stale', 'revoked']);
export const CredentialPolicySourceSchema: z.ZodType<CredentialPolicySource> = z.enum(['member', 'space', 'node']);

/** 206's label CHECK: 1..80 characters once trimmed. */
export const SPACE_CREDENTIAL_LABEL_MAX_LENGTH = 80;
/** The longest pasted secret accepted; 206 bounds the ciphertext at 8192 bytes. */
export const SPACE_CREDENTIAL_SECRET_MAX_LENGTH = 4096;

const SpaceCredentialLabelSchema = z.string().trim().min(1).max(SPACE_CREDENTIAL_LABEL_MAX_LENGTH);
// Trimmed before the bound so a paste's trailing newline is not a key
// character; whitespace INSIDE is refused because no API key or PAT has any.
const SpaceCredentialSecretSchema = z.string().trim().min(8).max(SPACE_CREDENTIAL_SECRET_MAX_LENGTH)
  .regex(/^\S+$/, 'a key contains no whitespace');

export const SpaceCredentialViewSchema: z.ZodType<SpaceCredentialView> = z.object({
  id: z.string(),
  spaceId: z.string(),
  provider: SpaceCredentialStoredProviderNameSchema,
  shape: SpaceCredentialShapeSchema,
  label: z.string(),
  isDefault: z.boolean(),
  status: SpaceCredentialStatusSchema,
  createdByAccountId: z.string().nullable(),
  displayLogin: z.string().nullable(),
  // Four characters at most: a hint for recognition, never enough to use.
  keyHint: z.string().max(4).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUsedAt: z.string().nullable(),
  lastProbeAt: z.string().nullable(),
  ownerAccountId: z.string().nullable().optional(),
  visibility: z.enum(['private', 'public']).optional(),
  mayBeSpaceDefault: z.boolean().optional(),
  sharedWithMe: z.boolean().optional(),
}).strict();

export const CredentialsSpaceListViewSchema: z.ZodType<CredentialsSpaceListView> = z.object({
  spaceId: z.string(),
  credentials: z.array(SpaceCredentialViewSchema),
}).strict();

export const CredentialsSpaceCreateInputSchema: z.ZodType<CredentialsSpaceCreateInput> = z.object({
  provider: SpaceCredentialStoredProviderNameSchema,
  shape: z.enum(['api_key', 'token']),
  label: SpaceCredentialLabelSchema,
  secret: SpaceCredentialSecretSchema,
  visibility: z.enum(['private', 'public']).optional(),
  spaceOwned: z.boolean().optional(),
  mayBeSpaceDefault: z.boolean().optional(),
  clientMutationId: z.string().min(1).optional(),
}).strict().refine(
  // 206's provider/shape CHECK, stated here so the refusal names the rule
  // instead of arriving as a constraint violation after the vendor probe.
  (input) => (input.provider === 'github') === (input.shape === 'token'),
  { message: 'github takes a token; anthropic, openai, typesafe and gemini take an api_key', path: ['shape'] },
).refine(
  // E1, stated before the probe: an owner's visibility or space-owned, not both.
  (input) => !(input.spaceOwned === true && input.visibility !== undefined),
  { message: 'a credential is either space-owned or has a visibility, not both', path: ['spaceOwned'] },
).refine(
  (input) => input.mayBeSpaceDefault !== true || input.visibility === 'public',
  { message: 'only an owned public credential takes mayBeSpaceDefault', path: ['mayBeSpaceDefault'] },
);

export const CredentialsSpaceSetVisibilityInputSchema: z.ZodType<CredentialsSpaceSetVisibilityInput> = z.object({
  visibility: z.enum(['private', 'public']),
  clientMutationId: z.string().min(1).optional(),
}).strict();

/** 992: the grantee only — the owner is always the caller (I1). */
export const CredentialsSpaceShareInputSchema: z.ZodType<CredentialsSpaceShareInput> = z.object({
  granteeAccountId: z.string().min(1),
  clientMutationId: z.string().min(1).optional(),
}).strict();

/** W10d: the provider and label only — the secret is the caller's own, read server-side. */
export const CredentialsSpaceAddMineInputSchema: z.ZodType<CredentialsSpaceAddMineInput> = z.object({
  provider: z.literal('github'),
  label: SpaceCredentialLabelSchema,
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpaceDefaultConsentInputSchema: z.ZodType<CredentialsSpaceDefaultConsentInput> = z.object({
  allowed: z.boolean(),
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpaceRekeyInputSchema: z.ZodType<CredentialsSpaceRekeyInput> = z.object({
  secret: SpaceCredentialSecretSchema,
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpaceRenameInputSchema: z.ZodType<CredentialsSpaceRenameInput> = z.object({
  label: SpaceCredentialLabelSchema,
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpaceCommandInputSchema: z.ZodType<CredentialsSpaceCommandInput> = z.object({
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpaceDeleteResultSchema: z.ZodType<CredentialsSpaceDeleteResult> = z.object({
  credentialId: z.string(),
  revoked: z.boolean(),
  terminatedLoginSessionIds: z.array(z.string()),
  terminatedAgentSessionIds: z.array(z.string()),
  failures: z.array(z.object({
    step: z.enum(['loginSession', 'agentSession', 'files']),
    sessionId: z.string().optional(),
    reason: z.string(),
  }).strict()),
}).strict();

export const SpaceCredentialPolicyEntrySchema: z.ZodType<SpaceCredentialPolicyEntry> = z.object({
  provider: SpaceCredentialProviderNameSchema,
  allowedSources: z.array(CredentialPolicySourceSchema).nullable(),
}).strict();

export const NodeCredentialPolicyEntrySchema: z.ZodType<NodeCredentialPolicyEntry> = z.object({
  provider: SpaceCredentialProviderNameSchema,
  allowNode: z.boolean().nullable(),
}).strict();

export const CredentialsSpacePolicyViewSchema: z.ZodType<CredentialsSpacePolicyView> = z.object({
  spaceId: z.string(),
  providers: z.array(SpaceCredentialPolicyEntrySchema),
  node: z.array(NodeCredentialPolicyEntrySchema),
}).strict();

const CredentialReadinessProviderSchema = z.object({
  ready: z.boolean(),
  via: z.enum(['my_default', 'space_default']).nullable(),
  credentialId: z.string().nullable(),
  myDefaultId: z.string().nullable(),
  spaceDefaultId: z.string().nullable(),
  spaceSourceAllowed: z.boolean(),
  activeCredentials: z.number().int().nonnegative(),
  reason: z.enum(['no_credential', 'stale', 'policy_excludes_space']).nullable(),
}).strict();

const CredentialSeedingPollReasonSchema = z.enum(['no_space_owned_credential', 'stale']);
const CredentialSeedingLaunchReasonSchema = z.enum(['policy_excludes_space', 'stale', 'no_default', 'no_credential']);
const CredentialSeedingProviderSchema = z.object({
  ready: z.boolean(),
  needs: z.array(z.enum(['launch', 'poll'])),
  launchReason: CredentialSeedingLaunchReasonSchema.nullable(),
  pollReason: CredentialSeedingPollReasonSchema.nullable(),
  reason: z.union([CredentialSeedingLaunchReasonSchema, CredentialSeedingPollReasonSchema]).nullable(),
}).strict();

const CredentialSeedingViewSchema: z.ZodType<CredentialSeedingView> = z.object({
  window: z.string(),
  agentSessions: z.number().int().nonnegative(),
  sessionsWithoutRecord: z.number().int().nonnegative(),
  githubProjects: z.number().int().nonnegative(),
  usedProviders: z.array(SpaceCredentialProviderNameSchema),
  providers: z.object({
    anthropic: CredentialSeedingProviderSchema.optional(),
    openai: CredentialSeedingProviderSchema.optional(),
    github: CredentialSeedingProviderSchema.optional(),
  }).strict(),
  missing: z.array(SpaceCredentialProviderNameSchema),
  state: z.enum(['green', 'red', 'idle']),
  readyForCut: z.boolean(),
}).strict();

export const CredentialsSpaceReadinessViewSchema: z.ZodType<CredentialsSpaceReadinessView> = z.object({
  spaceId: z.string(),
  canLaunch: z.object({
    ready: z.boolean(),
    missing: z.array(SpaceCredentialProviderNameSchema),
    providers: z.object({
      anthropic: CredentialReadinessProviderSchema,
      openai: CredentialReadinessProviderSchema,
      github: CredentialReadinessProviderSchema,
    }).strict(),
  }).strict(),
  canPoll: z.object({
    ready: z.boolean(),
    missing: z.array(SpaceCredentialProviderNameSchema),
    credentialId: z.string().nullable(),
    activeSpaceOwnedCredentials: z.number().int().nonnegative(),
    reason: z.enum(['no_space_owned_credential', 'stale']).nullable(),
  }).strict(),
  seeding: CredentialSeedingViewSchema,
}).strict();

export const CredentialsSpacePolicySetInputSchema: z.ZodType<CredentialsSpacePolicySetInput> = z.object({
  // 206's A11 set rule: non-empty, no repeats. Null removes the policy.
  allowedSources: z.array(CredentialPolicySourceSchema).min(1).max(3)
    .refine((sources) => new Set(sources).size === sources.length, 'a source is named twice')
    .nullable(),
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const CredentialsSpacePolicySetResultSchema: z.ZodType<CredentialsSpacePolicySetResult> = z.object({
  spaceId: z.string(),
  provider: SpaceCredentialProviderNameSchema,
  allowedSources: z.array(CredentialPolicySourceSchema).nullable(),
}).strict();

export const NodeCredentialStatusEntrySchema: z.ZodType<NodeCredentialStatusEntry> = z.object({
  provider: SpaceCredentialProviderNameSchema,
  allowNode: z.boolean().nullable(),
  envKeyPresent: z.boolean(),
}).strict();

export const NodeCredentialsStatusViewSchema: z.ZodType<NodeCredentialsStatusView> = z.object({
  providers: z.array(NodeCredentialStatusEntrySchema),
}).strict();

const ByteCount = z.number().int().nonnegative();

export const NodeMetricsViewSchema: z.ZodType<NodeMetricsView> = z.object({
  sampledAt: IsoTimestamp,
  cpu: z.object({
    percent: z.number().min(0).max(100).nullable(),
    cores: z.number().int().nonnegative(),
  }).strict(),
  memory: z.object({ totalBytes: ByteCount, usedBytes: ByteCount }).strict(),
  loadAverage: z.tuple([z.number(), z.number(), z.number()]).nullable(),
  disk: z.object({ path: z.string().min(1), totalBytes: ByteCount, usedBytes: ByteCount }).strict().nullable(),
  process: z.object({
    rssBytes: ByteCount,
    heapUsedBytes: ByteCount,
    uptimeSeconds: z.number().nonnegative(),
  }).strict(),
  hostUptimeSeconds: z.number().nonnegative(),
}).strict();

export const NodeCredentialsPolicySetInputSchema: z.ZodType<NodeCredentialsPolicySetInput> = z.object({
  allowNode: z.boolean().nullable(),
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const NodeAccountViewSchema: z.ZodType<NodeAccountView> = z.object({
  accountId: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().optional(),
  status: z.enum(['active', 'disabled']),
  isNodeAdmin: z.boolean().optional(),
}).strict();

export const NodeAccountListViewSchema: z.ZodType<NodeAccountListView> = z.object({
  accounts: z.array(NodeAccountViewSchema),
}).strict();

export const PathGrantViewSchema: z.ZodType<PathGrantView> = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  rootPath: z.string().min(1),
  mode: z.literal('select'),
  grantedAt: IsoTimestamp,
  revokedAt: IsoTimestamp.optional(),
  note: z.string().optional(),
  grantee: NodeAccountViewSchema.optional(),
  grantedBy: z.object({ accountId: z.string().min(1), username: z.string().min(1) }).strict().optional(),
}).strict();

export const PathGrantListViewSchema: z.ZodType<PathGrantListView> = z.object({
  grants: z.array(PathGrantViewSchema),
}).strict();

export const PathGrantRevokeInputSchema: z.ZodType<PathGrantRevokeInput> = z.object({
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const PathGrantCreateInputSchema: z.ZodType<PathGrantCreateInput> = z.object({
  accountId: z.string().uuid(),
  rootPath: z.string().min(1).max(4096),
  note: z.string().max(500).optional(),
  clientMutationId: z.string().min(1).optional(),
}).strict();

/**
 * One terminal dimension, for every operation that boots a PTY.
 *
 * The 1..1000 bound is PtyHostService's own clamp, restated here so a nonsense
 * value is refused at the edge with a contract error rather than silently
 * collapsing to the 80x24 default deep inside the PTY host. Shared rather than
 * respelled per op: this was written three different ways (`min(1)` twice,
 * `positive()` once) before it had a name, and three spellings of one rule is
 * three chances for them to drift apart.
 *
 * NOT the same as the PTY SOCKET's resize bound, which is narrower (cols >= 2,
 * rows <= 500). That asymmetry is pre-existing and left alone deliberately, but
 * it does mean a session spawned taller than 500 rows can never be resized back
 * to that height over the socket.
 */
const TerminalDimSchema = z.number().int().min(1).max(1000).optional();

export const CredentialsLoginSessionStartInputSchema:
  z.ZodType<CredentialsLoginSessionStartInput> = z.object({
    spaceId: EntityIdSchema,
    provider: CredentialProviderNameSchema,
    // Geometry is the ONLY client input this operation accepts, and it is
    // bounded so a hostile value cannot reach `pty.spawn` as a resource claim.
    // There is deliberately no command/args/flags field: see the DTO.
    cols: TerminalDimSchema,
    rows: TerminalDimSchema,
    spaceCredential: z.union([
      z.object({ label: SpaceCredentialLabelSchema }).strict(),
      z.object({ credentialId: z.string().uuid() }).strict(),
    ]).optional(),
    clientMutationId: z.string().min(1).optional(),
  }).strict().refine(
    // 206: a space login exists for the two vendor CLIs a login terminal runs.
    (input) => input.spaceCredential === undefined || input.provider === 'anthropic' || input.provider === 'openai',
    { message: 'a space login exists only for anthropic and openai', path: ['provider'] },
  );

export const CredentialsLoginSessionStartResultSchema:
  z.ZodType<CredentialsLoginSessionStartResult> = z.object({
    workSessionId: EntityIdSchema,
    spaceId: EntityIdSchema,
    provider: CredentialProviderNameSchema,
    expiresAt: IsoTimestamp,
    command: z.string().min(1),
    spaceCredential: SpaceCredentialViewSchema.optional(),
  }).strict();

export const CredentialsLoginSessionFinishInputSchema:
  z.ZodType<CredentialsLoginSessionFinishInput> = z.object({
    clientMutationId: z.string().min(1).optional(),
  }).strict();

export const CredentialsLoginSessionFinishResultSchema:
  z.ZodType<CredentialsLoginSessionFinishResult> = z.object({
    workSessionId: EntityIdSchema,
    provider: CredentialProviderNameSchema,
    // `connected` and `stored` are separate on purpose: a verified GitHub login
    // has nowhere to be written on this line, so `connected: true, stored:
    // false` is a correct and expected answer.
    connected: z.boolean(),
    login: z.string().nullable(),
    authMethod: z.string().nullable(),
    status: CredentialStatusSchema,
    stored: z.boolean(),
    terminated: z.boolean(),
    spaceCredential: SpaceCredentialViewSchema.optional(),
  }).strict();

export const UndoTokenSchema: z.ZodType<UndoToken> = z.object({
  token: z.string(),
  label: z.string(),
  expiresAt: z.string().optional(),
}).strict();

export const ResultWarningSchema: z.ZodType<ResultWarning> = z.object({
  code: z.string(),
  message: z.string(),
}).strict();

export const CommandResultSchema: z.ZodType<CommandResult> = z.lazy(() => z.object({
  entity: EntityDetailSchema.optional(),
  edge: EdgeViewSchema.optional(),
  activity: ActivityItemSchema.optional(),
  patches: z.array(EntitySummarySchema),
  undo: UndoTokenSchema.optional(),
  warnings: z.array(ResultWarningSchema).optional(),
}).strict());

/** `execution.spawn`'s answer: the command result plus `createdTaskId` (launch v3). */
export const ExecutionSpawnResultSchema: z.ZodType<ExecutionSpawnResult> = z.lazy(() => z.object({
  entity: EntityDetailSchema.optional(),
  edge: EdgeViewSchema.optional(),
  activity: ActivityItemSchema.optional(),
  patches: z.array(EntitySummarySchema),
  undo: UndoTokenSchema.optional(),
  warnings: z.array(ResultWarningSchema).optional(),
  createdTaskId: EntityIdSchema.optional(),
  launch: ExecutionSpawnLaunchSchema.optional(),
  timings: z.object({
    totalMs: z.number().nonnegative(),
    phases: z.record(z.number().nonnegative()),
  }).strict().optional(),
}).strict());

export const ExecutionSpawnLaunchSchema: z.ZodType<ExecutionSpawnLaunch> = z.lazy(() => z.object({
  accessMode: z.enum(['safe', 'acceptEdits', 'auto', 'plan', 'fullAccess']),
  accessModeSource: z.enum(['requested', 'env', 'inherited', 'persona', 'default', 'dispatcher']),
  parentSessionId: EntityIdSchema.nullable(),
  credentials: z.array(z.object({
    provider: CredentialProviderNameSchema,
    source: z.enum(['member', 'space', 'node']),
    spaceCredentialId: EntityIdSchema.optional(),
    spacePick: z.enum(['pinned', 'my_default', 'space_default']).optional(),
  }).strict()).max(16),
}).strict());

// ---------------------------------------------------------------------------
// Command inputs (all strict; unknown field ⇒ invalid_input)
// ---------------------------------------------------------------------------

const attachToSchema = z.object({
  entityId: EntityIdSchema,
  edgeType: z.enum(['attached_to', 'relates_to']),
}).strict();

export const InitialConnectionInputSchema = z.object({
  type: z.string().min(1),
  targetId: EntityIdSchema,
  props: z.record(z.unknown()).optional(),
}).strict();

export const CreateTaskInputSchema: z.ZodType<CreateTaskInput> = z.object({
  ...commandContextShape,
  spaceId: SpaceIdSchema,
  title: z.string().min(1),
  description: z.string().optional(),
  axes: z.record(z.string()).optional(),
  parentId: EntityIdSchema.nullable().optional(),
  position: z.number().optional(),
  priority: PrioritySchema.optional(),
  acceptanceCriteria: z.array(z.object({
    text: z.string(),
    id: z.string().optional(),
    done: z.boolean().optional(),
    doneBy: EntityIdSchema.optional(),
    doneAt: z.string().optional(),
  }).strict()).optional(),
  pointsEstimate: z.number().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  attachTo: attachToSchema.optional(),
}).strict();

export const PatchTaskInputSchema: z.ZodType<PatchTaskInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().finite(),
  title: z.string().optional(),
  description: z.string().optional(),
  axes: z.record(z.string()).optional(),
  status: WorkStatusSchema.optional(),
  priority: PrioritySchema.optional(),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema).optional(),
  pointsEstimate: z.number().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
}).strict();

/** The runtime half of `CreatableEntityKind` — the one place the set is stated. */
export const CreatableEntityKindSchema = acceptingKindAliases(z.union([
  // `chat` and `container` are excluded for the same reason `work_session`
  // is: each is born only from its own door — `chat.start` and
  // `containers.create` — which supply a runtime binding a generic create
  // could not. A generic create would make a record with nothing behind it.
  // `form` likewise: `forms.create` writes its questions and requesting
  // session in the same call (FORMS-DESIGN §6). `credential` is human-only
  // and born under a SQL guard from credentials.space.* (W10a).
  CoreEntityKindSchema.exclude(['message', 'member', 'work_session', 'project', 'interaction_profile', 'worktree', 'artifact', 'chat', 'container', 'form', 'credential', 'space_link', 'server', 'style', 'bridge', 'label']),
  CustomEntityKindSchema,
]));

export const CreateEntityInputSchema: z.ZodType<CreateEntityInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpaceIdSchema,
  kind: CreatableEntityKindSchema,
  title: z.string().min(1),
  parentId: EntityIdSchema.nullable().optional(),
  position: z.number().optional(),
  content: z.record(z.unknown()).optional(),
  attachTo: attachToSchema.optional(),
  connections: uniqueArray(InitialConnectionInputSchema).optional(),
  header: HeaderTextInputSchema.optional(),
  labels: z.array(EntityIdSchema).min(1).max(ENTITY_LABELS_MAX).optional(),
}).strict() as z.ZodType<CreateEntityInput>;

export const PatchEntityInputSchema: z.ZodType<PatchEntityInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().finite(),
  title: z.string().optional(),
  content: z.record(z.unknown()).optional(),
  labels: EntityLabelsPatchSchema.optional(),
}).strict();

// artifacts — command inputs (TM8-ARTIFACTS-DESIGN §8.1). The manifest is the
// strict, model-agnostic bundle descriptor; see artifact-manifest.ts.
const ArtifactInlineFilesSchema = z.array(
  z.object({ path: z.string().min(1), contentBase64: z.string().min(1) }).strict(),
).min(1).max(128);
export const ArtifactsCreateInputSchema: z.ZodType<ArtifactsCreateInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpaceIdSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  manifest: ArtifactManifestSchema,
  files: ArtifactInlineFilesSchema.optional(),
  sourceWorkSessionId: EntityIdSchema.nullable().optional(),
  parentId: EntityIdSchema.nullable().optional(),
  position: z.number().optional(),
  header: HeaderTextInputSchema.optional(),
}).strict();

export const ArtifactsPublishInputSchema: z.ZodType<ArtifactsPublishInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  manifest: ArtifactManifestSchema,
  files: ArtifactInlineFilesSchema.optional(),
  sourceWorkSessionId: EntityIdSchema.nullable().optional(),
  header: HeaderTextInputSchema.optional(),
}).strict();

export const ArtifactsPreviewStartInputSchema: z.ZodType<ArtifactsPreviewStartInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  revisionNumber: z.number().int().positive().optional(),
}).strict();

export const ArtifactsRestoreInputSchema: z.ZodType<ArtifactsRestoreInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  revisionNumber: z.number().int().positive(),
}).strict();

export const AttentionRequestStatusSchema = z.enum(['open', 'acknowledged', 'resolved', 'dismissed', 'cleared']);
export const AttentionLevelSchema = z.enum(['fyi', 'normal', 'high', 'urgent']);
export const AttentionActionTypeSchema = z.enum(['decide', 'approve', 'unblock', 'review', 'fyi']);
export const AttentionOriginSchema = z.enum(['agent', 'human', 'system']);

export const AttentionRequestSchema: z.ZodType<AttentionRequest> = z.object({
  id: z.string().uuid(),
  spaceId: EntityIdSchema,
  entityId: EntityIdSchema,
  reason: z.string().min(1).max(500),
  points: z.number().int().min(1).max(100),
  status: AttentionRequestStatusSchema,
  version: z.number().int().positive(),
  requestedBy: ActorSummarySchema,
  acknowledgedBy: ActorSummarySchema.nullable(),
  resolvedBy: ActorSummarySchema.nullable(),
  resolutionNote: z.string().max(1000).nullable(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  acknowledgedAt: IsoTimestamp.nullable(),
  resolvedAt: IsoTimestamp.nullable(),
  // Attention v2: optional until the migration and S4 land (see the type).
  seenByMe: z.boolean().optional(),
  rootId: EntityIdSchema.optional(),
  root: z.object({ kind: z.string(), title: z.string() }).strict().nullable().optional(),
  level: AttentionLevelSchema.optional(),
  actionType: AttentionActionTypeSchema.optional(),
  assigneeId: EntityIdSchema.nullable().optional(),
  sourceWorkSessionId: EntityIdSchema.nullable().optional(),
  sourceSessionLive: z.boolean().optional(),
  origin: AttentionOriginSchema.optional(),
  signal: z.string().min(1).max(500).nullable().optional(),
  staysOpen: z.boolean().optional(),
  resolutionBatchId: z.string().uuid().nullable().optional(),
}).strict();

export const AttentionRequestListQuerySchema: z.ZodType<AttentionRequestListQuery> = z.object({
  spaceId: EntityIdSchema,
  entityId: EntityIdSchema.optional(),
  status: AttentionRequestStatusSchema.optional(),
  minPoints: z.number().int().min(1).max(100).optional(),
  limit: z.number().int().positive().max(200).optional(),
  cursor: z.string().optional(),
}).strict();

export const CreateAttentionRequestInputSchema: z.ZodType<CreateAttentionRequestInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  reason: z.string().trim().min(1).max(500),
  points: z.number().int().min(1).max(100).optional(),
  level: AttentionLevelSchema.optional(),
  actionType: AttentionActionTypeSchema.optional(),
  assigneeId: EntityIdSchema.optional(),
  // .strict() is what keeps the raising session, origin and signal key OUT:
  // the server stamps those from the caller (F1a), never from the body.
}).strict();

export const UpdateAttentionRequestInputSchema: z.ZodType<UpdateAttentionRequestInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500).optional(),
  points: z.number().int().min(1).max(100).optional(),
  status: AttentionRequestStatusSchema.optional(),
  resolutionNote: z.string().trim().max(1000).optional(),
}).strict().refine(
  (value) => value.reason !== undefined || value.points !== undefined || value.status !== undefined || value.resolutionNote !== undefined,
  { message: 'at least one attention request field must be updated' },
);

export const ResolveEntityAttentionInputSchema: z.ZodType<ResolveEntityAttentionInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  resolutionNote: z.string().trim().max(1000).optional(),
  requests: z.array(z.object({ id: z.string().uuid(), version: z.number().int().positive() }).strict()).min(1).max(1000).optional(),
  resolutionBatchId: z.string().uuid().optional(),
}).strict();

const AttentionSignalSchema: z.ZodType<AttentionSignal> = z.object({
  kind: z.literal('conflict'),
  worktreeId: EntityIdSchema,
  flow: z.enum(['merge', 'cherry_pick', 'stash_pop']),
}).strict();

// Attention v2 S6. .strict(): no signal key, level, type or points from input.
export const RaiseAttentionSignalInputSchema: z.ZodType<RaiseAttentionSignalInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  signal: AttentionSignalSchema,
  reason: z.string().trim().min(1).max(500),
}).strict();

export const ClearAttentionSignalInputSchema: z.ZodType<ClearAttentionSignalInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  signal: AttentionSignalSchema,
}).strict();

export const MarkAttentionSeenInputSchema: z.ZodType<MarkAttentionSeenInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
}).strict();

export const UnresolveAttentionBatchInputSchema: z.ZodType<UnresolveAttentionBatchInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
}).strict();

export const WithdrawAttentionRequestInputSchema: z.ZodType<WithdrawAttentionRequestInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive().optional(),
}).strict();

export const AttentionRequestMutationResultSchema: z.ZodType<AttentionRequestMutationResult> = z.lazy(() => z.object({
  request: AttentionRequestSchema.nullable(),
  entity: EntitySummarySchema,
  affectedCount: z.number().int().nonnegative(),
  resolutionBatchId: z.string().uuid().nullable().optional(),
  leftOpen: z.array(z.string().uuid()).optional(),
}).strict());

export const MoveEntityInputSchema: z.ZodType<MoveEntityInput> = z.object({
  ...commandContextShape,
  parentId: EntityIdSchema.nullable(),
  position: z.number().finite(),
  expectedVersion: z.number().finite(),
}).strict();

export const CreateEdgeInputSchema: z.ZodType<CreateEdgeInput> = z.object({
  ...commandContextShape,
  srcId: EntityIdSchema,
  dstId: EntityIdSchema,
  type: z.string().min(1),
  props: z.record(z.unknown()).optional(),
}).strict();

export const PatchEdgeInputSchema: z.ZodType<PatchEdgeInput> = z.object({
  ...commandContextShape,
  props: z.record(z.unknown()),
}).strict();

export const CollectionAddItemInputSchema: z.ZodType<CollectionAddItemInput> = z.object({
  ...commandContextShape,
  entityId: EntityIdSchema,
  position: z.number().finite().optional(),
  role: CraftPageRoleSchema.nullable().optional(),
}).strict();

export const PlacementInputSchema: z.ZodType<PlacementInput> = z.object({
  ...commandContextShape,
  sourceId: EntityIdSchema,
  targetId: EntityIdSchema,
  intent: z.enum(['attach', 'assign', 'depend', 'subtask', 'embed', 'reparent']),
  embedMessage: z.string().optional(),
}).strict();

const PostMessageWireInputSchema: z.ZodType<PostMessageWireInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  anchorIds: uniqueArray(EntityIdSchema, 1, 16).optional(),
  anchorId: EntityIdSchema.optional(),
  conversationAnchorId: EntityIdSchema.nullable().optional(),
  replyToMessageId: EntityIdSchema.optional(),
  body: z.string().min(1).max(10_000),
  parentMessageId: EntityIdSchema.nullable().optional(),
  mentionIds: uniqueArray(EntityIdSchema, 0, 16).optional(),
  attachmentIds: uniqueArray(EntityIdSchema, 0, 16).optional(),
  pokeSessionIds: uniqueArray(EntityIdSchema, 0, 16).optional(),
  mode: z.enum(['ask', 'explain', 'plan', 'build', 'orchestrate', 'craft']).optional(),
  team: ChatTurnTeamSchema.optional(),
  hereOnly: z.boolean().optional(),
}).strict();

export const PostMessageInputSchema: z.ZodType<PostMessageInput, z.ZodTypeDef, PostMessageWireInput> =
  PostMessageWireInputSchema.superRefine((value, context) => {
    const hasReplyTarget = value.replyToMessageId !== undefined;
    const hasAnchorIds = value.anchorIds !== undefined;
    const hasLegacyAnchor = value.anchorId !== undefined;
    if (hasReplyTarget) {
      if (hasAnchorIds || hasLegacyAnchor) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'replyToMessageId cannot be combined with anchorIds or deprecated anchorId' });
      }
      if (value.parentMessageId != null || value.conversationAnchorId != null) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'a routed reply derives its conversation anchor and parent on the Server' });
      }
    } else if (hasAnchorIds === hasLegacyAnchor) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'provide exactly one of anchorIds or deprecated anchorId' });
    }
    const anchorCount = value.anchorIds?.length ?? (value.anchorId ? 1 : 0);
    const attachmentCount = value.attachmentIds?.length ?? 0;
    if (anchorCount * attachmentCount > 64) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'anchor × attachment pairs must not exceed 64' });
    }
    if (value.parentMessageId != null && anchorCount !== 1) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'a reply must resolve to exactly one anchor' });
    }
    if (
      value.conversationAnchorId != null &&
      ![...(value.anchorIds ?? []), ...(value.anchorId ? [value.anchorId] : [])]
        .includes(value.conversationAnchorId)
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'conversationAnchorId must be one of the message anchors' });
    }
    const { anchorId, ...rest } = value;
    const canonical = { ...rest, anchorIds: value.anchorIds ?? (anchorId ? [anchorId] : []) };
    if (Buffer.byteLength(JSON.stringify(canonical), 'utf8') > 256 * 1024) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'canonical request JSON must not exceed 256 KiB' });
    }
  }).transform(({ anchorId, ...value }): PostMessageInput => ({
    ...value,
    anchorIds: value.anchorIds ?? (anchorId ? [anchorId] : []),
  }));

export const PatchMessageInputSchema: z.ZodType<PatchMessageInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  body: z.string().min(1).max(10_000),
  mentions: z.array(MentionSchema).optional(),
}).strict();

export const DeleteMessageInputSchema: z.ZodType<DeleteMessageInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
}).strict();

export const ReactionInputSchema: z.ZodType<ReactionInput> = z.object({
  ...commandContextShape,
  reaction: z.enum(['like', 'dislike', 'star']),
  enabled: z.boolean(),
}).strict();

export const GrantPointsInputSchema: z.ZodType<GrantPointsInput> = z.object({
  ...commandContextShape,
  amount: z.number().finite().refine((n) => n !== 0, 'amount must be non-zero'),
  reason: z.enum(['grant', 'award', 'seed']),
  referenceId: EntityIdSchema.optional(),
}).strict();

export const CompleteTaskInputSchema: z.ZodType<CompleteTaskInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().finite(),
  // a uuid, checked here: a non-uuid reached SQL and came back as not_found
  // quoting raw Postgres text, which reads as "the TASK is missing".
  completerIds: z.array(z.string().uuid({ message: 'completerIds (--by) must be actor ids (uuids)' })).min(1),
}).strict();

export const PullInputSchema: z.ZodType<PullInput> = z.object({
  ...commandContextShape,
  localId: z.string().nullable().optional(),
  pinnedVersion: z.number().finite(),
}).strict();

export const WorkInputSchema: z.ZodType<WorkInput> = z.object({
  ...commandContextShape,
  status: WorkStatusSchema,
  startedAt: IsoTimestamp.optional(),
  note: z.string().nullable().optional(),
  claim: z.boolean().optional(),
}).strict();

export const TrackingRefreshInputSchema: z.ZodType<TrackingRefreshInput> = z.object({
  ...commandContextShape,
  entityIds: z.array(EntityIdSchema).optional(),
}).strict();

export const TrackingPrMergeInputSchema: z.ZodType<TrackingPrMergeInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  headSha: z.string().regex(/^[0-9a-f]{7,64}$/i, { message: 'headSha must be a commit: 7 to 64 hexadecimal characters' }).optional(),
  allowUnknownChecks: z.boolean().optional(),
  commitTitle: z.string().min(1).max(200).optional(),
}).strict();

export const LinkPrInputSchema: z.ZodType<LinkPrInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  url: z.string().url(),
  projectId: z.string().min(1).optional(),
}).strict();

export const LinkCommitInputSchema: z.ZodType<LinkCommitInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  url: z.string().url(),
  projectId: z.string().min(1).optional(),
}).strict();

export const GateTaskInputSchema: z.ZodType<GateTaskInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().finite(),
  gate: z.enum(['none', 'pr_merged']),
}).strict();

export const SetEntityHeaderInputSchema: z.ZodType<SetEntityHeaderInput> = z.object({
  ...commandContextShape,
  ...headerTextShape,
  expectedVersion: z.number().int().nonnegative().optional(),
}).strict();

export const ClearEntityHeaderInputSchema: z.ZodType<ClearEntityHeaderInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().int().nonnegative().optional(),
}).strict();

export const EntityHeaderResultSchema: z.ZodType<EntityHeaderResult> = z.lazy(() => z.object({
  entity: EntityDetailSchema.optional(),
  edge: EdgeViewSchema.optional(),
  activity: ActivityItemSchema.optional(),
  patches: z.array(EntitySummarySchema),
  undo: UndoTokenSchema.optional(),
  warnings: z.array(ResultWarningSchema).optional(),
  header: EntityHeaderViewSchema.optional(),
}).strict());

export const TickCriteriaInputSchema: z.ZodType<TickCriteriaInput> = z.object({
  ...commandContextShape,
  expectedVersion: z.number().finite(),
  criterionIds: z.array(z.string().min(1)).min(1),
  done: z.boolean().optional(),
}).strict();

export const TaskAxisInputSchema: z.ZodType<TaskAxisInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  axisValues: z.array(z.string()),
  kind: z.enum(['default', 'manual']),
  position: z.number().finite(),
}).strict();

export const TaskWorkflowInputSchema: z.ZodType<TaskWorkflowInput> = z.object({
  ...commandContextShape,
  typeValue: z.string().min(1),
  // The structural {open, working, done} rule is the DATABASE's constraint;
  // duplicating it here would be a second copy free to drift.
  statuses: z.array(WorkStatusSchema),
}).strict();

export const WorkflowStateInputSchema: z.ZodType<WorkflowStateInput> = z.object({
  name: z.string().min(1),
  category: StatusCategorySchema,
  position: z.number().int().optional(),
  isInitial: z.boolean().optional(),
  isDefault: z.boolean().optional(),
}).strict();

export const WorkflowTransitionInputSchema: z.ZodType<WorkflowTransitionInput> = z.object({
  // Absent and explicitly-null both mean ANY, and they must stay
  // indistinguishable here: the SQL door treats a missing key and a null value
  // identically, and a schema that admitted only one would make the two
  // spellings disagree at the edge for no reason a caller could discover.
  from: z.string().min(1).nullable().optional(),
  to: z.string().min(1),
  conditions: z.record(z.unknown()).optional(),
}).strict();

export const WorkflowInputSchema: z.ZodType<WorkflowInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  kind: z.string().min(1).nullable(),
  // Exactly-one-initial, the closed category set, unique names and unique
  // positions are all the DATABASE's constraints — a second copy here would be
  // free to drift from the rule that actually decides. What this asserts is
  // only what the database cannot: that a workflow with no states at all never
  // reaches it.
  states: z.array(WorkflowStateInputSchema).min(1),
  transitions: z.array(WorkflowTransitionInputSchema).optional(),
}).strict();

export const SavedViewInputSchema: z.ZodType<SavedViewInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  shareMode: z.enum(['private', 'space']),
  query: CollectionQuerySchema,
  graphLayout: z.record(z.object({ x: z.number(), y: z.number() }).strict()).optional(),
}).strict();

export const CreateSpaceInputSchema: z.ZodType<CreateSpaceInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  description: z.string().optional(),
  visibility: z.enum(['private', 'public']).optional(),
  githubRepo: z.string().nullable().optional(),
}).strict();

export const UpdateSpaceInputSchema: z.ZodType<UpdateSpaceInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  githubRepo: z.string().nullable().optional(),
  // 187. This object is `.strict()`, so the keys have to be NAMED here or the
  // request is a 400 at the door — `w2_update_space` would never see them, and
  // the allow-list in `identity-spaces.ts` would be filtering a body that was
  // already refused. Not nullable: there is no "unset" for a default, only the
  // two postures, and the RPC validates the vocabulary again on its side.
  sessionShareDefault: z.enum(['none', 'space']).optional(),
  sessionDriveDefault: WorkSessionDriveModeSchema.optional(),
  sessionAutoCloseMinutes: z.number().int().min(0).max(10080).optional(),
}).strict();

/** The role vocabulary, in one place, so the wire and the check constraint agree. */
export const SpaceMemberRoleSchema: z.ZodType<SpaceMemberRole> =
  z.enum(['owner', 'admin', 'member']);

/** The role an INVITE may confer — 114 R4: a forwarded link cannot mint an owner. */
export const InviteRoleSchema = z.enum(['admin', 'member']);

/**
 * `auth.invite.resolve`. `.strict()` with EXACTLY one member: this op is
 * claim-free, so an `actorId` or a `clientMutationId` on the wire is refused
 * with a 400 rather than silently ignored by a handler that has no identity to
 * check it against.
 */
export const ResolveInviteInputSchema: z.ZodType<ResolveInviteInput> = z.object({
  code: z.string().min(1),
}).strict();

export const UpdateMemberRoleInputSchema: z.ZodType<UpdateMemberRoleInput> = z.object({
  ...commandContextShape,
  role: SpaceMemberRoleSchema,
}).strict();

// ---------------------------------------------------------------------------
// Space menu and shared settings revision (W0 dossier A01-A03/A20)
// ---------------------------------------------------------------------------

// `files` widened 2026-08-10 in lockstep with the MenuViewRef type (R4 posture).
// `git` widened 2026-08-12 in the same lockstep (Git UI wave: the project git screen).
// `messages` widened 2026-08-13 in the same lockstep (the Messages surface).
// `board` widened 2026-08-16 in the same lockstep (the task kanban tab).
// `help` widened 2026-08-19 in the same lockstep (the Help shelf). Menu-eligible
// but not in the shipped default spine — see the type for why.
export const MenuViewRefSchema = z.enum(['dashboard', 'feed', 'inbox', 'workspace', 'graph', 'channels', 'files', 'settings', 'git', 'messages', 'board', 'craft', 'help']);
// `worktree` un-excluded 2026-07-31 in lockstep with the MenuKindRef type:
// menu-visible, still not menu-creatable (creation stays with the saga).
// `channel` un-excluded 2026-08-01, same lockstep — it became a collection
// kind with a real `k/channels` list, so the rail can name it. See the type.
export const MenuKindRefSchema = acceptingKindAliases(z.union([
  CoreEntityKindSchema.exclude(['message']),
  CustomEntityKindSchema,
]));

export const MenuLeafSchema: z.ZodType<MenuLeaf> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('view'), ref: MenuViewRefSchema }).strict(),
  z.object({ type: z.literal('kind'), ref: MenuKindRefSchema }).strict(),
]);

export const MenuItemSchema: z.ZodType<MenuItem> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('view'),
    ref: MenuViewRefSchema,
    children: z.array(MenuLeafSchema).max(8).optional(),
  }).strict(),
  z.object({ type: z.literal('kind'), ref: MenuKindRefSchema }).strict(),
]);

export const MenuGroupSchema: z.ZodType<MenuGroup> = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
  label: z.string().min(1).max(32),
  items: z.array(MenuItemSchema).max(12),
}).strict();

function validateMenu(groups: MenuGroup[], context: z.RefinementCtx): void {
  const groupIds = groups.map((group) => group.id);
  if (new Set(groupIds).size !== groupIds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'menu group ids must be globally unique' });
  }
  const refs = groups.flatMap((group) => group.items.flatMap((item) => [
    item.ref,
    ...(item.type === 'view' ? (item.children ?? []).map((child) => child.ref) : []),
  ]));
  if (new Set(refs).size !== refs.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'menu refs must be globally unique' });
  }
  if (!refs.includes('settings')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'the required settings view must be present' });
  }
}

export const MenuConfigPayloadSchema: z.ZodType<MenuConfigPayload> = z.object({
  schemaVersion: z.literal(1),
  groups: z.array(MenuGroupSchema).max(8),
}).strict().superRefine((value, context) => validateMenu(value.groups, context));

export const MenuConfigSchema: z.ZodType<MenuConfig> = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().positive(),
  groups: z.array(MenuGroupSchema).max(8),
}).strict().superRefine((value, context) => validateMenu(value.groups, context));

export const UpdateMenuInputSchema: z.ZodType<UpdateMenuInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedRevision: z.number().int().nonnegative(),
  payload: MenuConfigPayloadSchema,
}).strict();

export const SetDefaultChannelInputSchema: z.ZodType<SetDefaultChannelInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedSettingsRevision: z.number().int().positive(),
  channelId: EntityIdSchema.nullable(),
}).strict();

// ---------------------------------------------------------------------------
// Projects — linked resources (AM-2 §1, T-D17)
// ---------------------------------------------------------------------------

export const ProjectIdSchema = z.string().min(1);

export const ProjectTrustLevelSchema: z.ZodType<ProjectTrustLevel> =
  z.enum(['trusted', 'untrusted']);

export const ProjectDefaultsSchema: z.ZodType<ProjectDefaults> = z.object({
  model: z.string().nullable().optional(),
  agentTool: z.string().nullable().optional(),
  mode: z.enum(['worker', 'coordinator', 'coordinated-worker', 'coordinated-coordinator', 'dispatcher']).nullable().optional(),
}).strict();

export const ProjectResourceSchema: z.ZodType<ProjectResource> = z.object({
  id: ProjectIdSchema,
  name: z.string(),
  repoUrl: z.string().nullable().optional(),
  workingDir: z.string().optional(),
  projectEntityId: EntityIdSchema.nullable().optional(),
  spaceId: SpaceIdSchema.nullable().optional(),
  trust: ProjectTrustLevelSchema,
  defaults: ProjectDefaultsSchema,
  linkFrozen: z.boolean().optional(),
  activeLinkCount: z.number().int().nonnegative().optional(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).strict();

export const ProjectCreateInputSchema: z.ZodType<ProjectCreateInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  workingDir: z.string().min(1),
  repoUrl: z.string().nullable().optional(),
  trust: ProjectTrustLevelSchema.optional(),
  defaults: ProjectDefaultsSchema.optional(),
  ensureWorkingDir: z.boolean().optional(),
}).strict();

const ProjectFolderRelativePathSchema = z.string().min(1).superRefine((value, context) => {
  if (new TextEncoder().encode(value).byteLength > PROJECT_FOLDER_UPLOAD_MAX_PATH_BYTES) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'relative path exceeds the byte limit' });
  }
  if (value.includes('\0')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'relative path contains NUL' });
  }
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'relative path must not be absolute' });
  }
  if (value.includes('\\')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'relative path must use POSIX separators' });
  }
  const parts = value.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'relative path contains an empty, dot, or dot-dot segment' });
  }
});

export const ProjectFolderUploadEntrySchema: z.ZodType<ProjectFolderUploadEntry> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('directory'),
    relativePath: ProjectFolderRelativePathSchema,
  }).strict(),
  z.object({
    kind: z.literal('file'),
    relativePath: ProjectFolderRelativePathSchema,
    sizeBytes: z.number().int().nonnegative(),
    checksumSha256: z.string().regex(SHA256_HEX_RE, 'must be a lowercase sha-256 hex digest'),
    mime: z.string().min(1).max(255),
  }).strict(),
]);

export const ProjectFolderUploadInitInputSchema: z.ZodType<ProjectFolderUploadInitInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  projectName: z.string().trim().min(1).max(500),
  destinationParent: z.string().min(1),
  rootName: z.string().trim().min(1).max(255).refine(
    (value) => value !== '.' && value !== '..' && !/[\\/\u0000]/.test(value),
    'rootName must be one directory name',
  ),
  trust: ProjectTrustLevelSchema.optional(),
  mode: z.enum(['create', 'merge']).optional(),
  entries: z.array(ProjectFolderUploadEntrySchema)
    .max(PROJECT_FOLDER_UPLOAD_MAX_FILES + PROJECT_FOLDER_UPLOAD_MAX_DIRECTORIES),
}).strict();

export const ProjectFolderUploadFileGrantSchema: z.ZodType<ProjectFolderUploadFileGrant> = z.object({
  uploadId: z.string().uuid(),
  uploadUrl: z.string().min(1),
  token: z.string().nullable().optional(),
  expiresAt: IsoTimestamp,
  maxSizeBytes: z.number().int().positive(),
  relativePath: ProjectFolderRelativePathSchema,
}).strict();

export const ProjectFolderUploadGrantSchema: z.ZodType<ProjectFolderUploadGrant> = z.object({
  folderUploadId: z.string().uuid(),
  expiresAt: IsoTimestamp,
  maxFiles: z.number().int().positive(),
  maxDirectories: z.number().int().positive(),
  maxTotalBytes: z.number().int().positive(),
  maxPathBytes: z.number().int().positive(),
  files: z.array(ProjectFolderUploadFileGrantSchema).max(PROJECT_FOLDER_UPLOAD_MAX_FILES),
}).strict();

export const ProjectFolderUploadCompleteInputSchema: z.ZodType<ProjectFolderUploadCompleteInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
}).strict();

export const ProjectFolderUploadAbortInputSchema: z.ZodType<ProjectFolderUploadAbortInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
}).strict();

export const ProjectFolderUploadResultSchema: z.ZodType<ProjectFolderUploadResult> = z.object({
  folderUploadId: z.string().uuid(),
  spaceId: SpaceIdSchema,
  project: ProjectResourceSchema,
  rootName: z.string().min(1),
  fileCount: z.number().int().nonnegative().max(PROJECT_FOLDER_UPLOAD_MAX_FILES),
  directoryCount: z.number().int().nonnegative().max(PROJECT_FOLDER_UPLOAD_MAX_DIRECTORIES),
  totalBytes: z.number().int().nonnegative().max(PROJECT_FOLDER_UPLOAD_MAX_TOTAL_BYTES),
  replacedCount: z.number().int().nonnegative().max(PROJECT_FOLDER_UPLOAD_MAX_FILES),
}).strict();

export const ProjectBranchSchema: z.ZodType<ProjectBranch> = z.object({
  name: z.string().min(1),
  head: z.string(),
  lastCommitAt: z.string().min(1),
  subject: z.string(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  isDefault: z.boolean(),
  isCurrent: z.boolean(),
  merged: z.boolean(),
  stale: z.boolean(),
}).strict();

export const ProjectBranchTopologySchema: z.ZodType<ProjectBranchTopology> = z.object({
  projectId: ProjectIdSchema,
  workingDir: z.string().min(1).optional(),
  defaultBranch: z.string().min(1),
  defaultBranchSource: z.enum(['origin_head', 'local_conventional', 'current_branch']),
  branches: z.array(ProjectBranchSchema),
  truncated: z.boolean(),
  staleAfterDays: z.number().int().positive(),
}).strict();

export const CommitSessionAttributionSchema: z.ZodType<CommitSessionAttribution> = z.object({
  commitEntityId: z.string().min(1),
  sessionId: z.string().min(1),
  sessionTitle: z.string(),
  agentTool: z.string().nullable(),
  teamMemberId: z.string().nullable(),
  teamMemberName: z.string().nullable(),
}).strict();

export const ProjectFileRevisionSchema: z.ZodType<ProjectFileRevision> = z.object({
  oid: z.string().min(1),
  author: z.string(),
  authorEmail: z.string(),
  committedAt: z.string(),
  subject: z.string(),
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  path: z.string().min(1),
  session: CommitSessionAttributionSchema.nullable(),
}).strict();

export const ProjectRevisionDiffSchema: z.ZodType<ProjectRevisionDiff> = z.object({
  oid: z.string().min(1),
  diff: z.string(),
  truncated: z.boolean(),
}).strict();

export const ProjectFileHistorySchema: z.ZodType<ProjectFileHistory> = z.object({
  projectId: ProjectIdSchema,
  workingDir: z.string().min(1).optional(),
  path: z.string().min(1),
  revisions: z.array(ProjectFileRevisionSchema),
  truncated: z.boolean(),
  diff: ProjectRevisionDiffSchema.nullable(),
}).strict();

export const ProjectBlameHunkSchema: z.ZodType<ProjectBlameHunk> = z.object({
  oid: z.string().min(1),
  startLine: z.number().int().positive(),
  lineCount: z.number().int().positive(),
  author: z.string(),
  committedAt: z.string(),
  summary: z.string(),
  uncommitted: z.boolean(),
  session: CommitSessionAttributionSchema.nullable(),
}).strict();

export const ProjectFileBlameSchema: z.ZodType<ProjectFileBlame> = z.object({
  projectId: ProjectIdSchema,
  workingDir: z.string().min(1).optional(),
  path: z.string().min(1),
  hunks: z.array(ProjectBlameHunkSchema),
  blamedLines: z.number().int().nonnegative(),
  totalLines: z.number().int().nonnegative(),
  truncated: z.boolean(),
}).strict();

export const ProjectDirectoryEntrySchema: z.ZodType<ProjectDirectoryEntry> = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
}).strict();

export const ProjectDirectoryListingSchema: z.ZodType<ProjectDirectoryListing> = z.object({
  roots: z.array(z.string().min(1)).min(1),
  path: z.string().min(1),
  parentPath: z.string().min(1).nullable(),
  separator: z.enum(['/', '\\']),
  directories: z.array(ProjectDirectoryEntrySchema),
  truncated: z.boolean(),
}).strict();

export const ProjectFileEntrySchema: z.ZodType<ProjectFileEntry> = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: IsoTimestamp,
  mime: z.string().min(1),
  attachable: z.boolean(),
}).strict();

export const ProjectFileListingSchema: z.ZodType<ProjectFileListing> = z.object({
  projectId: z.string().min(1),
  workingDir: z.string().min(1),
  path: z.string().min(1),
  parentPath: z.string().min(1).nullable(),
  separator: z.enum(['/', '\\']),
  directories: z.array(ProjectDirectoryEntrySchema),
  files: z.array(ProjectFileEntrySchema),
  truncated: z.boolean(),
  maxSizeBytes: z.number().int().positive(),
}).strict();

export const ProjectFileReadResultSchema: z.ZodType<ProjectFileReadResult> = z.object({
  projectId: z.string().min(1),
  path: z.string().min(1),
  name: z.string().min(1),
  mime: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  encoding: z.enum(['utf8', 'base64']),
  content: z.string(),
  truncated: z.boolean(),
}).strict();

export const ProjectFileAttachInputSchema: z.ZodType<ProjectFileAttachInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpaceIdSchema,
  path: z.string().min(1),
  name: z.string().min(1).optional(),
  mime: z.string().min(1).optional(),
  targets: uniqueArray(EntityIdSchema, 0, 16).optional(),
}).strict();

export const ProjectUpdateInputSchema: z.ZodType<ProjectUpdateInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1).optional(),
  workingDir: z.string().min(1).optional(),
  repoUrl: z.string().nullable().optional(),
  trust: ProjectTrustLevelSchema.optional(),
  defaults: ProjectDefaultsSchema.optional(),
}).strict();

export const ProjectLinkInputSchema: z.ZodType<ProjectLinkInput> = z.object({
  ...commandContextShape,
  projectId: ProjectIdSchema,
}).strict();

// W11 (migration 234): space-owned projects over gate-owned folders.
export const SpaceProjectSchema: z.ZodType<SpaceProject> = z.object({
  id: EntityIdSchema,
  spaceId: SpaceIdSchema,
  folderId: ProjectIdSchema,
  name: z.string(),
  repoUrl: z.string().nullable().optional(),
  trust: ProjectTrustLevelSchema,
  defaults: ProjectDefaultsSchema,
  materializedVersion: z.number().int().nonnegative(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).strict();

export const SpaceProjectCreateInputSchema: z.ZodType<SpaceProjectCreateInput> = z.object({
  ...commandContextShape,
  folderId: ProjectIdSchema.optional(),
  workingDir: z.string().min(1).max(4096).optional(),
  ensureWorkingDir: z.boolean().optional(),
  trust: ProjectTrustLevelSchema.optional(),
  name: z.string().trim().min(1).max(200).optional(),
}).strict().superRefine((value, context) => {
  /* Neither is the home default: a new folder `~/<name>` (project-home.ts). */
  if (value.folderId !== undefined && value.workingDir !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'name at most one of folderId or workingDir' });
  }
  if (value.workingDir === undefined && value.ensureWorkingDir !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'ensureWorkingDir applies only with workingDir' });
  }
  if (value.folderId !== undefined && value.trust !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'trust applies only to a new folder (workingDir, or none for the home default)' });
  }
  if (value.folderId === undefined && value.name === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'name is required unless folderId is given' });
  }
});

export const ProjectCloneInputSchema: z.ZodType<ProjectCloneInput> = z.object({
  ...commandContextShape,
  repoUrl: z.string().trim().min(1).max(2048),
  destinationParent: z.string().min(1).max(4096),
  directoryName: z.string().trim().min(1).max(255).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  branch: z.string().trim().min(1).max(255).optional(),
  trust: ProjectTrustLevelSchema.optional(),
}).strict();

export const ProjectCloneJobSchema: z.ZodType<ProjectCloneJob> = z.object({
  id: z.string().uuid(),
  spaceId: SpaceIdSchema,
  repoUrl: z.string(),
  directoryName: z.string(),
  workingDir: z.string().optional(),
  status: z.enum(['queued', 'cloning', 'registering', 'succeeded', 'failed']),
  credentialSource: z.enum(['member', 'space', 'node', 'none']).nullable(),
  defaultBranch: z.string().nullable(),
  project: SpaceProjectSchema.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).strict().nullable(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  finishedAt: IsoTimestamp.nullable(),
}).strict();

export const GateFolderGrantSchema: z.ZodType<GateFolderGrant> = z.object({
  spaceId: SpaceIdSchema,
  spaceName: z.string(),
  projectId: EntityIdSchema.nullable(),
  grantedBy: z.string().nullable(),
  grantedAt: IsoTimestamp,
}).strict();

export const GateFolderSchema: z.ZodType<GateFolder> = z.object({
  id: ProjectIdSchema,
  name: z.string(),
  workingDir: z.string(),
  repoUrl: z.string().nullable().optional(),
  trust: ProjectTrustLevelSchema,
  defaults: ProjectDefaultsSchema,
  grants: z.array(GateFolderGrantSchema),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).strict();

export const GateFolderCreateInputSchema: z.ZodType<GateFolderCreateInput> = z.object({
  ...commandContextShape,
  name: z.string().min(1),
  workingDir: z.string().min(1),
  repoUrl: z.string().nullable().optional(),
  trust: ProjectTrustLevelSchema.optional(),
  defaults: ProjectDefaultsSchema.optional(),
  spaceId: SpaceIdSchema.optional(),
  ensureWorkingDir: z.boolean().optional(),
}).strict();

export const GateFolderCreateResultSchema: z.ZodType<GateFolderCreateResult> = z.object({
  folder: GateFolderSchema,
  created: z.boolean(),
}).strict();

export const CorrectProjectAssociationInputSchema: z.ZodType<CorrectProjectAssociationInput> = z.object({
  clientMutationId: z.string().min(1),
  projectId: ProjectIdSchema,
  expectedArtifactVersion: z.number().int().positive(),
}).strict();

export const EdgeCorrectionResultSchema: z.ZodType<EdgeCorrectionResult> = z.lazy(() => z.object({
  artifactId: EntityIdSchema,
  projectId: ProjectIdSchema,
  outcome: z.enum(['removed', 'demoted', 'unchanged']),
  edge: EdgeViewSchema.nullable(),
}).strict());

// ---------------------------------------------------------------------------
// files.* blob lifecycle (AM-2 §2)
// ---------------------------------------------------------------------------

export const ChecksumSha256Schema = z.string().regex(SHA256_HEX_RE, 'must be a lowercase sha-256 hex digest');

export const FileUploadInitInputSchema: z.ZodType<FileUploadInitInput> = z.object({
  ...commandContextShape,
  spaceId: SpaceIdSchema,
  name: z.string().min(1),
  mime: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  checksumSha256: ChecksumSha256Schema,
  entityId: EntityIdSchema.nullable().optional(),
}).strict();

export const FileUploadGrantSchema: z.ZodType<FileUploadGrant> = z.object({
  uploadId: z.string(),
  uploadUrl: z.string().min(1),
  token: z.string().nullable().optional(),
  expiresAt: IsoTimestamp,
  maxSizeBytes: z.number().int().positive(),
}).strict();

/** Complete finalizes the file plus its explicitly requested attachment edges. */
export const FileUploadCompleteInputSchema: z.ZodType<FileUploadCompleteInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  targets: uniqueArray(EntityIdSchema, 0, 16).optional(),
}).strict();
export const FileUploadAbortInputSchema = CommandContextSchema;

// ---------------------------------------------------------------------------
// execution.* inputs (R16)
// ---------------------------------------------------------------------------

/**
 * `.strict()` on every member is the load-bearing part: it is what makes
 * `{ mode: 'worktree', path: '/etc' }` a parse failure rather than a field the
 * server quietly ignores. "Intent in, never paths" is structural here.
 *
 * The `baseRef` bound is politeness; the security control is that it reaches
 * Git as an element of an argv array, never a shell string, and is shape-checked
 * by `assertSafeRefName` on the way.
 */
export const SpawnWorkdirSchema: z.ZodType<SpawnWorkdir> = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('project') }).strict(),
  z.object({ mode: z.literal('scratch') }).strict(),
  z.object({ mode: z.literal('worktree'), baseRef: z.string().min(1).max(255).optional() }).strict(),
]);

const SpawnUuidSchema = z.string().uuid();

const CredentialSourceSchema = z.enum(['member', 'space', 'node']);
const CredentialSourcesSchema = z.object({
  anthropic: CredentialSourceSchema.optional(),
  openai: CredentialSourceSchema.optional(),
  github: CredentialSourceSchema.optional(),
  antigravity: z.literal('member').optional(),
  deepseek: z.literal('member').optional(),
}).strict();
const SpaceCredentialIdsSchema = z.object({
  anthropic: SpawnUuidSchema.optional(),
  openai: SpawnUuidSchema.optional(),
  github: SpawnUuidSchema.optional(),
}).strict();

const SelectionGroupIdsSchema = z.array(SpawnUuidSchema).max(SPAWN_SELECTION_GROUP_LIMIT);

export const SPAWN_SELECTION_EMPTY_MESSAGE =
  'selection names no group: send at least one of memoryIds, skillIds, referenceIds, teammateIds, or omit selection for the defaults';

/**
 * `selection` (design 01a0d348 §5.1): every group optional — absent means
 * defaults, present is the exact set — and at least one group present. One
 * count ceiling per group (`SPAWN_SELECTION_GROUP_LIMIT`, §10 Q5.7).
 */
export const SpawnSelectionSchema = z.object({
  memoryIds: SelectionGroupIdsSchema.optional(),
  skillIds: SelectionGroupIdsSchema.optional(),
  referenceIds: SelectionGroupIdsSchema.optional(),
  teammateIds: SelectionGroupIdsSchema.optional(),
}).strict().refine(
  (selection) => selection.memoryIds !== undefined || selection.skillIds !== undefined || selection.referenceIds !== undefined
    || selection.teammateIds !== undefined,
  { message: SPAWN_SELECTION_EMPTY_MESSAGE },
);

const SelectionDefaultReasonSchema = z.enum(['jev-failed', 'jev-pending', 'not-asked', 'cli']);
/** `selectionReasons`: a closed enum per group; untrusted, audit-only. */
export const SpawnSelectionReasonsSchema = z.object({
  memories: SelectionDefaultReasonSchema.optional(),
  skills: SelectionDefaultReasonSchema.optional(),
  references: SelectionDefaultReasonSchema.optional(),
}).strict();

/**
 * Per-kind prompt budgets in bytes (design 01a0d348 §10 Q5): a profile's
 * `contextBudgets`, or one launch's override of them. Every key optional: an
 * absent key takes the profile's value, else the node default. A budget past
 * the combined 32 KiB ceiling can never be honoured, so it is refused here.
 */
export const ContextBudgetsSchema = z.object({
  memories: z.number().int().min(0).max(32_768).optional(),
  skills: z.number().int().min(0).max(32_768).optional(),
  references: z.number().int().min(0).max(32_768).optional(),
  teammates: z.number().int().min(0).max(32_768).optional(),
}).strict();

/** `newTask.title` on spawn and dispatch: trimmed, then 1..200 chars. */
const NewTaskTitleSchema = z.string().trim().min(1).max(EXECUTION_NEW_TASK_TITLE_MAX);

/**
 * `execution.spawn.newTask`. Its exclusivity with `taskIds`/`forceNewTask` is
 * the HANDLER's refusal, not this schema's: the contract names the reason
 * (`details.reason = 'new_task_conflict'`) and a zod issue carries none.
 */
export const ExecutionNewTaskSchema: z.ZodType<ExecutionNewTask> = z.object({
  title: NewTaskTitleSchema,
}).strict();

export const ExecutionDispatchNewTaskSchema: z.ZodType<ExecutionDispatchNewTask> = z.object({
  title: NewTaskTitleSchema,
  projectId: SpawnUuidSchema.optional(),
}).strict();

const executionSpawnInputObject = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpawnUuidSchema,
  teamMemberId: SpawnUuidSchema,
  parentSessionId: SpawnUuidSchema.optional(),
  taskIds: z.array(SpawnUuidSchema).optional(),
  storyId: SpawnUuidSchema.optional(),
  aboutEntityId: SpawnUuidSchema.optional(),
  forceNewTask: z.boolean().optional(),
  newTask: ExecutionNewTaskSchema.optional(),
  projectId: SpawnUuidSchema.nullable().optional(),
  workdir: SpawnWorkdirSchema.optional(),
  confirmUntrusted: z.literal(true).optional(),
  interactionProfileId: SpawnUuidSchema.optional(),
  mode: z.enum(['worker', 'coordinator', 'coordinated-worker', 'coordinated-coordinator', 'dispatcher']).optional(),
  model: z.string().nullable().optional(),
  agentTool: z.string().nullable().optional(),
  reasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(),
  accessMode: z.enum(['safe', 'acceptEdits', 'auto', 'plan', 'fullAccess']).optional(),
  mcpSelections: McpSelectionsSchema.optional(),
  credentialSources: CredentialSourcesSchema.optional(),
  // Deprecated compatibility carrier. Provider-specific keys above win.
  credentialSource: CredentialSourceSchema.optional(),
  spaceCredentialIds: SpaceCredentialIdsSchema.optional(),
  title: z.string().optional(),
  promptExtra: z.string().nullable().optional(),
  memoryIds: z.array(SpawnUuidSchema).max(32).optional(),
  selection: SpawnSelectionSchema.optional(),
  selectionReasons: SpawnSelectionReasonsSchema.optional(),
  contextBudgets: ContextBudgetsSchema.optional(),
  jevRunId: SpawnUuidSchema.optional(),
  harnessSurface: z.enum(['minimal', 'inherit']).optional(),
  plugins: z.array(z.string().trim().min(1).max(200)).max(64).optional(),
  claudeConnectors: z.array(z.object({
    name: z.string().min(1).max(200),
    url: z.string().url().max(2000),
  }).strict()).max(CLAUDE_CONNECTORS_LIMIT).optional(),
  cols: TerminalDimSchema,
  rows: TerminalDimSchema,
}).strict();

export const SPAWN_SELECTION_WITH_MEMORY_IDS_MESSAGE =
  'selection and memoryIds cannot be combined: selection is the exact memory and skill set for the session, '
  + 'memoryIds adds to the working set — send one or the other';

export const ExecutionSpawnInputSchema: z.ZodType<ExecutionSpawnInput> = executionSpawnInputObject.superRefine(
  (input, ctx) => {
    if (input.storyId !== undefined && (input.taskIds !== undefined || input.newTask !== undefined || input.forceNewTask !== undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['storyId'], message: 'storyId cannot be combined with taskIds, newTask or forceNewTask' });
    }
    if (input.selection && input.memoryIds !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['selection'],
        message: SPAWN_SELECTION_WITH_MEMORY_IDS_MESSAGE,
      });
    }
    // A group is either selected or defaulted for a reason, never both.
    const named: Record<string, boolean> = {
      memories: input.selection?.memoryIds !== undefined,
      skills: input.selection?.skillIds !== undefined,
      references: input.selection?.referenceIds !== undefined,
    };
    for (const group of Object.keys(input.selectionReasons ?? {})) {
      if (named[group]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['selectionReasons', group],
          message: `selectionReasons.${group} explains a defaulted group, but selection names ${group}`,
        });
      }
    }
  },
);

type Assert<T extends true> = T;

// The new fields' schema and type must agree key for key; `z.ZodType<T>`
// alone cannot prove that for optional keys (see `SameShape`).
export type SpawnSelectionShapeProof = [
  Assert<SameShape<z.infer<typeof SpawnSelectionSchema>, SpawnSelection>>,
  Assert<SameShape<
    NonNullable<z.infer<typeof executionSpawnInputObject>['selection']>,
    NonNullable<ExecutionSpawnInput['selection']>
  >>,
  Assert<SameShape<
    NonNullable<z.infer<typeof executionSpawnInputObject>['selectionReasons']>,
    NonNullable<ExecutionSpawnInput['selectionReasons']>
  >>,
  Assert<SameShape<
    z.infer<typeof executionSpawnInputObject>['jevRunId'],
    ExecutionSpawnInput['jevRunId']
  >>,
];

/**
 * execution.terminal.start — a vanilla shell session (101).
 *
 * `.strict()` is the security boundary here, not a tidiness preference. The
 * interface carries no command/argv/flags field, and strict parsing is what
 * makes that absence enforceable at the wire rather than merely true of the
 * type: a body carrying `command` is REFUSED, not silently ignored, so a later
 * handler edit that starts reading `input.command` cannot quietly become a
 * remote-code-execution door.
 */
export const ExecutionTerminalStartInputSchema: z.ZodType<ExecutionTerminalStartInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpawnUuidSchema,
  projectId: SpawnUuidSchema.nullable().optional(),
  confirmUntrusted: z.literal(true).optional(),
  title: z.string().max(200).optional(),
  cols: TerminalDimSchema,
  rows: TerminalDimSchema,
}).strict();

/**
 * execution.dispatch — hand an entity to the space's dispatcher (§4.3).
 *
 * Three fields and no launch configuration is the whole design: choosing the
 * teammate, the model and the memories IS the dispatcher's job, so a caller
 * that could pass `teamMemberId` here would be doing the dispatching itself
 * and calling it a dispatch. `subjectId` is any launchable entity — it is
 * mapped through `derive_task_for_entity` (064) server-side, exactly as
 * `execution.spawn.taskIds` is.
 */
export const ExecutionDispatchInputSchema: z.ZodType<ExecutionDispatchInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpawnUuidSchema,
  // Exactly one of subjectId / newTask — refused in the handler with
  // `details.reason = 'new_task_conflict'`, which a zod issue cannot carry.
  subjectId: SpawnUuidSchema.optional(),
  newTask: ExecutionDispatchNewTaskSchema.optional(),
  forceNewTask: z.boolean().optional(),
  note: z.string().max(4000).optional(),
  dispatcherSessionId: SpawnUuidSchema.optional(),
  kind: z.enum(['worker', 'coordinator', 'dispatcher']).optional(),
}).strict();

/**
 * `delivery` is reported rather than thrown on. A dispatch whose envelope did
 * not reach the PTY still left a durable request message on the task, so the
 * work is recoverable; answering 5xx would tell the caller nothing happened.
 */
export const ExecutionDispatchResultSchema: z.ZodType<ExecutionDispatchResult> = z.object({
  taskId: EntityIdSchema,
  taskCreated: z.boolean(),
  dispatcherSessionId: EntityIdSchema,
  dispatcherSpawned: z.boolean(),
  requestMessageId: EntityIdSchema.optional(),
  delivery: z.enum(['delivered', 'undelivered']),
}).strict();

/** execution.dispatchers — the space's dispatcher sessions, newest first. */
export const ExecutionDispatcherRowSchema: z.ZodType<ExecutionDispatcherRow> = z.object({
  sessionId: EntityIdSchema,
  teamMemberId: EntityIdSchema,
  teammateName: z.string(),
  title: z.string(),
  purpose: z.string().nullable(),
  live: z.boolean(),
  queuedCount: z.number().int().nonnegative().nullable(),
}).strict();

export const ExecutionDispatchersSchema: z.ZodType<ExecutionDispatchers> = z.object({
  dispatchers: z.array(ExecutionDispatcherRowSchema),
}).strict();

export const ExecutionPromptInputSchema: z.ZodType<ExecutionPromptInput> = z.object({
  ...commandContextShape,
  message: z.string().min(1),
}).strict();

export const ExecutionTerminateInputSchema: z.ZodType<ExecutionTerminateInput> = z.object({
  ...commandContextShape,
  force: z.boolean().optional(),
  outcome: z.enum(['stop', 'complete']).optional(),
  receiptMessageId: z.string().uuid().optional(),
  note: z.string().max(2000).optional(),
  markLost: z.boolean().optional(),
}).strict();

export const ExecutionCompleteInputSchema: z.ZodType<ExecutionCompleteInput> = z.object({
  ...commandContextShape,
  receiptMessageId: z.string().uuid().optional(),
  closeProcess: z.boolean().optional(),
}).strict();

export const ReleaseInputSchema: z.ZodType<ReleaseInput> = z.object({
  ...commandContextShape,
  note: z.string().trim().min(1).max(2000),
}).strict();

export const ExecutionResumeInputSchema: z.ZodType<ExecutionResumeInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  cols: TerminalDimSchema,
  rows: TerminalDimSchema,
}).strict();

export const ExecutionStreamsAttachInputSchema: z.ZodType<ExecutionStreamsAttachInput> = z.object({
  ...commandContextShape,
  mode: z.enum(['view', 'drive']),
}).strict();

/**
 * At least one dial must be named. `.strict()` rejects unknown keys, and the
 * refinement rejects the empty patch — the RPC refuses it too (22023), but a
 * request that cannot do anything should not reach the database to find out.
 */
export const ExecutionSessionsShareInputSchema: z.ZodType<ExecutionSessionsShareInput> = z.object({
  ...commandContextShape,
  // No 'explicit'. It is readable on a stored row and not writable here — see
  // ExecutionSessionsShareInput for why a value with no list behind it must not
  // become settable through the first door that could set it.
  shareMode: z.enum(['none', 'space']).optional(),
  driveMode: z.enum(['owner', 'space']).optional(),
  expectedVersion: z.number().int().nonnegative().optional(),
}).strict().refine(
  (v) => v.shareMode !== undefined || v.driveMode !== undefined,
  { message: 'name shareMode, driveMode, or both' },
) as z.ZodType<ExecutionSessionsShareInput>;

export const ExecutionGitCheckpointInputSchema: z.ZodType<ExecutionGitCheckpointInput> = z.object({
  ...commandContextShape,
  message: z.string().min(1).optional(),
}).strict();

export const ExecutionGitRollbackInputSchema: z.ZodType<ExecutionGitRollbackInput> = z.object({
  ...commandContextShape,
  to: z.string().min(1),
  force: z.boolean().optional(),
}).strict();

export const ExecutionGitCommitInputSchema: z.ZodType<ExecutionGitCommitInput> = z.object({
  ...commandContextShape,
  message: z.string().min(1),
  paths: z.array(z.string().min(1)).optional(),
  all: z.boolean().optional(),
}).strict();

/**
 * Stage/unstage. `paths` and `all` are both optional HERE and the SERVER
 * refuses the empty pair — the refusal names which verb wanted what
 * (`nothing_to_stage` / `nothing_to_unstage`), which a schema error could not.
 */
export const ExecutionGitStageInputSchema: z.ZodType<ExecutionGitStageInput> = z.object({
  ...commandContextShape,
  action: z.enum(['stage', 'unstage']),
  paths: z.array(z.string().min(1)).optional(),
  all: z.boolean().optional(),
  /**
   * PART of one file. Absent from this object, the outer `.strict()` refused
   * every hunk request with `Unrecognized key(s) in object: 'hunks'` while the
   * contract type advertised the field — the feature was unreachable over HTTP
   * and nothing was red, because `z.ZodType<T>` is covariant in its output and
   * a MISSING OPTIONAL KEY still satisfies it. The compiler cannot catch this
   * class; `packages/server/test/facade/input-schema-seam.test.ts` does.
   *
   * `indices` mirrors the contract's `number[]` rather than tightening to
   * positive integers, for the reason stated above about `paths`/`all`: the
   * SERVER refuses out-of-range and non-integer indices by name
   * (`no_hunks_selected`, `invalid_hunk_index`, `hunk_index_out_of_range`, and
   * it names the offending index), and a zod error here would replace those
   * with a generic one. Shape belongs to the schema; which hunks exist is a
   * fact only the worktree has.
   */
  hunks: z.object({
    path: z.string().min(1),
    indices: z.array(z.number()),
    digest: z.string().min(1).optional(),
  }).strict().optional(),
}).strict();

export const ExecutionGitMergeInputSchema: z.ZodType<ExecutionGitMergeInput> = z.object({
  ...commandContextShape,
  fromRef: z.string().min(1).optional(),
  message: z.string().min(1).optional(),
}).strict();

export const ExecutionGitCherryPickInputSchema: z.ZodType<ExecutionGitCherryPickInput> = z.object({
  ...commandContextShape,
  commits: z.array(z.string().min(1)).min(1),
}).strict();

export const ExecutionGitBranchInputSchema: z.ZodType<ExecutionGitBranchInput> = z.discriminatedUnion('action', [
  z.object({ ...commandContextShape, action: z.literal('create'), name: z.string().min(1), from: z.string().min(1).optional() }).strict(),
  z.object({ ...commandContextShape, action: z.literal('rename'), from: z.string().min(1), to: z.string().min(1) }).strict(),
  z.object({ ...commandContextShape, action: z.literal('delete'), name: z.string().min(1), force: z.boolean().optional() }).strict(),
]);

export const ExecutionGitStashInputSchema: z.ZodType<ExecutionGitStashInput> = z.discriminatedUnion('action', [
  z.object({ ...commandContextShape, action: z.literal('push'), message: z.string().min(1).optional() }).strict(),
  z.object({ ...commandContextShape, action: z.literal('pop'), index: z.number().int().nonnegative().optional() }).strict(),
  z.object({ ...commandContextShape, action: z.literal('drop'), index: z.number().int().nonnegative(), force: z.boolean().optional() }).strict(),
]);

export const StreamAttachGrantSchema: z.ZodType<StreamAttachGrant> = z.object({
  workSessionId: EntityIdSchema,
  url: z.string().min(1),
  protocol: z.literal('ws'),
  mode: z.enum(['view', 'drive']),
  token: z.string().min(1),
  expiresAt: IsoTimestamp,
}).strict();

export const CreateVoiceTokenInputSchema: z.ZodType<CreateVoiceTokenInput> = z.object({
  ...commandContextShape,
}).strict();

export const VoiceTokenGrantSchema: z.ZodType<VoiceTokenGrant> = z.object({
  voiceChannelId: EntityIdSchema,
  url: z.string().min(1),
  token: z.string().min(1),
  roomName: z.string().min(1),
  identity: z.string().min(1),
  expiresAt: IsoTimestamp,
}).strict();

/** A21 — execution.liveness (C-1). Point-in-time; see the contract type. */
export const ExecutionLivenessSchema: z.ZodType<ExecutionLiveness> = z.object({
  liveEntityIds: z.array(EntityIdSchema),
  nodeBootId: z.string().min(1),
  checkedAt: IsoTimestamp,
  capacity: z.object({
    used: z.number().int().nonnegative(),
    total: z.number().int().positive(),
    ghosts: z.number().int().nonnegative().optional(),
  }).strict(),
  // Nullable, never optional: "the mark cannot be established" is an ANSWER
  // this read has to be able to give, and an absent field is the shape a
  // consumer reads as zero — which means "replay the entire retained log".
  eventHwm: z.number().int().nonnegative().nullable(),
  // Optional: an older node omits it, which a consumer reads as "unknown".
  liveSessionCount: z.number().int().nonnegative().optional(),
  liveChatCount: z.number().int().nonnegative().optional(),
  workingChatCount: z.number().int().nonnegative().optional(),
}).strict();

/**
 * execution.journal. NOT `.strict()` on the record: journal lines are written
 * by whatever CLI build the teammate happened to be running, and a newer CLI
 * adding a field must not make an older server refuse to show the session's
 * history. Unknown keys are dropped, the record still renders.
 */
export const SessionJournalCallSchema: z.ZodType<SessionJournalCall> = z.object({
  operation: z.string(),
  method: z.string(),
  path: z.string(),
  baseUrl: z.string(),
  status: z.number().int().nullable(),
  requestChars: z.number().int().nonnegative(),
  responseChars: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});

export const SessionJournalRecordSchema: z.ZodType<SessionJournalRecord> = z.object({
  v: z.literal(1),
  seq: z.number().int().nonnegative(),
  class: z.enum(['agent', 'harness', 'human']).optional(),
  sessionId: EntityIdSchema,
  spaceId: EntityIdSchema.nullable(),
  teamMemberId: EntityIdSchema.nullable(),
  pid: z.number().int(),
  startedAt: IsoTimestamp,
  durationMs: z.number().int().nonnegative(),
  command: z.object({
    path: z.array(z.string()),
    argv: z.array(z.string()),
    cwd: z.string(),
  }),
  input: z.object({ stdinChars: z.number().int().nonnegative() }),
  output: z.object({
    stdoutChars: z.number().int().nonnegative(),
    stderrChars: z.number().int().nonnegative(),
    stdoutSample: z.string(),
    stderrSample: z.string(),
    truncated: z.boolean(),
  }),
  calls: z.array(SessionJournalCallSchema),
  contextRead: z.object({ schemaVersion: z.string().nullable() }).optional(),
  result: z.object({ exitCode: z.number().int(), error: z.string().nullable() }),
  tokens: z.object({
    estimator: z.literal('chars/4'),
    agentToCli: z.number().int().nonnegative(),
    cliToAgent: z.number().int().nonnegative(),
  }),
});

export const SessionJournalPageSchema: z.ZodType<SessionJournalPage> = z.object({
  sessionId: EntityIdSchema,
  available: z.boolean(),
  unavailableReason: z.enum(['no_journal_file', 'unreadable']).nullable(),
  totals: z.object({
    invocations: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    agentToCliEst: z.number().int().nonnegative(),
    cliToAgentEst: z.number().int().nonnegative(),
    estimator: z.literal('chars/4'),
    malformed: z.number().int().nonnegative(),
  }).strict(),
  records: z.array(SessionJournalRecordSchema),
  hasMore: z.boolean(),
}).strict();

/**
 * `manifest` is `z.record(z.unknown())` and NOT a modelled object: the stored
 * document was written by whatever build spawned the session, and validating
 * its interior would make this read fail closed on exactly the sessions a
 * debug surface most needs to explain. The envelope around it is strict.
 */
export const WorkSessionBootStateSchema: z.ZodType<WorkSessionBootState> = z.object({
  sessionId: EntityIdSchema,
  status: WorkSessionStatusSchema,
  bootPhase: WorkSessionBootPhaseSchema.optional(),
  bootPhaseAt: z.string().optional(),
  endedReason: z.string().nullable(),
}).strict();

export const SessionLaunchRecordSchema: z.ZodType<SessionLaunchRecord> = z.object({
  sessionId: EntityIdSchema,
  available: z.boolean(),
  unavailableReason: z.enum(['no_manifest_row']).nullable(),
  manifest: z.record(z.unknown()).nullable(),
  envVarNames: z.array(z.string()),
  connectorAccounts: z.object({
    available: z.boolean(),
    unavailableReason: z.enum(['not_recorded', 'read_failed']).nullable(),
    entries: z.array(z.object({
      serverId: EntityIdSchema,
      serverName: z.string(),
      credentialRequired: z.boolean(),
      account: z.object({
        id: z.string(),
        label: z.string(),
        accountLabel: z.string().nullable(),
        grantedScopes: z.array(z.string()),
        usable: z.boolean(),
        status: z.string().nullable(),
        reason: z.string(),
      }).strict().nullable(),
    }).strict()),
    hiddenCount: z.number().int().nonnegative(),
  }).strict().optional(),
  prompts: z.object({
    system: z.string().nullable(),
    task: z.string().nullable(),
    unavailableReason: z.enum(['not_recorded']).nullable(),
  }).strict(),
  recordedAt: z.string().nullable(),
  launchContext: z.object({
    entries: z.array(z.object({
      entityId: EntityIdSchema,
      role: z.enum(['teammate', 'task', 'memory', 'skill', 'reference', 'attachment', 'coordinator']),
      kind: z.string(),
      title: z.string(),
      source: z.enum(['launch', 'teammate', 'task', 'jev', 'requested']),
      viaTaskId: EntityIdSchema.nullable(),
      skillLoad: z.enum(['native', 'indexed']).nullable(),
      jev: z.object({
        level: z.enum(['irrelevant', 'background', 'useful', 'critical']),
        score: z.number(),
      }).strict().nullable(),
    }).strict()),
    hiddenCount: z.number().int().nonnegative(),
    unlinkedMemories: z.array(z.string()),
    unlinkedSkillCount: z.number().int().nonnegative(),
  }).strict().nullable(),
  launch: ExecutionSpawnLaunchSchema.optional(),
}).strict();

/**
 * execution.transcript. Strict everywhere, unlike the journal above: nothing in
 * this page is a foreign record passed through — every field is computed by the
 * server from the native JSONL, so an unknown key here is a tm8 bug, not an
 * older CLI. The native records' own shape drift is absorbed in the reader,
 * which counts what it cannot parse as `malformed` and keeps going.
 */
export const SessionTranscriptEntrySchema: z.ZodType<SessionTranscriptEntry> = z.object({
  at: IsoTimestamp.nullable(),
  source: z.enum(['user', 'assistant']),
  text: z.string(),
  truncated: z.boolean(),
  id: z.string().optional(),
}).strict();

export const SessionTranscriptStatsSchema: z.ZodType<SessionTranscriptStats> = z.object({
  partial: z.boolean(),
  userMessages: z.number().int().nonnegative(),
  assistantMessages: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  // Nullable, not zero-defaulted: an agent that has not reported usage yet is
  // not an agent that used no tokens, and a debug surface must show the
  // difference.
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  cacheReadTokens: z.number().int().nonnegative().nullable(),
  cacheCreationTokens: z.number().int().nonnegative().nullable(),
  tools: z.array(z.object({
    name: z.string(),
    count: z.number().int().positive(),
  }).strict()),
  models: z.array(z.string()),
}).strict();

export const SessionTranscriptStuckSchema: z.ZodType<SessionTranscriptStuck> = z.object({
  silentMs: z.number().int().nonnegative(),
  toolCallsSinceText: z.number().int().nonnegative(),
}).strict();

export const SessionFileHunkSchema: z.ZodType<SessionFileHunk> = z.object({
  tool: z.enum(['edit', 'write', 'multiedit', 'notebook']),
  linesAdded: z.number().int().nonnegative(),
  linesRemoved: z.number().int().nonnegative(),
  oldText: z.string().nullable(),
  newText: z.string().nullable(),
}).strict();

export const SessionFileChangeSchema: z.ZodType<SessionFileChange> = z.object({
  path: z.string().min(1),
  edits: z.number().int().positive(),
  linesAdded: z.number().int().nonnegative(),
  linesRemoved: z.number().int().nonnegative(),
  hunks: z.array(SessionFileHunkSchema),
  hunksTruncated: z.boolean(),
  lastTurn: z.boolean(),
}).strict();

export const SessionFileChangesSchema: z.ZodType<SessionFileChanges> = z.object({
  files: z.array(SessionFileChangeSchema),
  totalAdded: z.number().int().nonnegative(),
  totalRemoved: z.number().int().nonnegative(),
  filesTruncated: z.boolean(),
  source: z.literal('transcript'),
  turns: z.number().int().positive(),
}).strict();

const TokenCount = z.number().int().nonnegative().nullable();

export const SessionTranscriptContextSchema: z.ZodType<SessionTranscriptContext> = z.object({
  // Null is unknown and 0 is a reported zero — never collapsed into each other.
  usedTokens: TokenCount,
  capacityTokens: z.number().int().positive().nullable(),
  cacheReadTokens: TokenCount,
  requestInputTokens: TokenCount,
  model: z.string().nullable(),
  observedAt: IsoTimestamp.nullable(),
  source: z.enum(['claude_request_usage', 'codex_request_usage']).nullable(),
  capacitySource: z.enum(['provider', 'runtime']).nullable(),
  unavailableReason: z.enum([
    'not_reported',
    'incomplete_usage',
    'sample_outside_window',
    'awaiting_new_sample',
  ]).nullable(),
}).strict();

export const SessionTranscriptPageSchema: z.ZodType<SessionTranscriptPage> = z.object({
  sessionId: EntityIdSchema,
  available: z.boolean(),
  unavailableReason: z.enum([
    'no_native_session_id',
    'unsupported_agent_tool',
    'no_transcript_file',
    'unreadable',
  ]).nullable(),
  searchedPaths: z.array(z.string()),
  agentTool: z.enum(['claude-code', 'codex', 'antigravity']).nullable(),
  entries: z.array(SessionTranscriptEntrySchema),
  // Nullable for the same reason `entries` is empty on an unavailable page:
  // there are no statistics about a transcript that was never found, and a
  // zeroed object would read as "this agent did nothing".
  stats: SessionTranscriptStatsSchema.nullable(),
  stuck: SessionTranscriptStuckSchema.nullable(),
  lastActivityAt: IsoTimestamp.nullable(),
  malformed: z.number().int().nonnegative(),
  // The page-back cursor. Nullable rather than zero-defaulted for the same
  // reason `stats` is: 0 is a REAL offset — the start of the file, the one
  // place there is nothing older — so an unavailable page must not be able to
  // claim it.
  windowStart: z.number().int().nonnegative().nullable(),
  hasOlder: z.boolean(),
  fileChanges: SessionFileChangesSchema.nullable().optional(),
  // Optional: an older server omits it, and that is distinct from null.
  context: SessionTranscriptContextSchema.nullable().optional(),
  end: z.number().int().nonnegative().nullable().optional(),
  after: z.number().int().nonnegative().nullable().optional(),
  conversation: z.string().nullable().optional(),
  earlier: z.string().nullable().optional(),
}).strict();

export const TranscriptGrewFrameSchema: z.ZodType<TranscriptGrewFrame> = z.object({
  type: z.literal('transcript.grew'),
  sessionId: EntityIdSchema,
  conversation: z.string().nullable(),
  end: z.number().int().nonnegative(),
}).strict();

// ---------------------------------------------------------------------------
// W0 adopted amendment DTOs (A05-A20 and frozen-row shapes)
// ---------------------------------------------------------------------------

export const AddMessageAttachmentsInputSchema: z.ZodType<AddMessageAttachmentsInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  fileEntityIds: uniqueArray(EntityIdSchema, 1, 16),
}).strict();
export const RemoveMessageAttachmentsInputSchema: z.ZodType<RemoveMessageAttachmentsInput> =
  AddMessageAttachmentsInputSchema;

export const MessageDeliveryStatusSchema = z.enum([
  'pending', 'dispatching', 'delivered', 'failed_retryable',
  'failed_permanent', 'unknown', 'expired', 'cancelled',
]);

export const MessageDeliveryQuerySchema: z.ZodType<MessageDeliveryQuery> = z.object({
  cursor: CursorSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

export const MessageDeliveryRecordSchema: z.ZodType<MessageDeliveryRecord> = z.object({
  deliveryId: z.string().min(1),
  messageId: EntityIdSchema,
  sourceWorkSessionId: EntityIdSchema.nullable(),
  targetWorkSessionId: EntityIdSchema,
  status: MessageDeliveryStatusSchema,
  attemptNo: z.number().int().positive(),
  failureReason: z.string().nullable(),
  reservedAt: IsoTimestamp,
  claimedAt: IsoTimestamp.nullable(),
  settledAt: IsoTimestamp.nullable(),
  updatedAt: IsoTimestamp,
}).strict();

export const MessageChatTurnRecordSchema: z.ZodType<MessageChatTurnRecord> = z.object({
  chatId: EntityIdSchema,
  turnId: z.string().min(1),
  state: z.enum(['queued', 'running', 'completed', 'error']),
}).strict();

export const MessageDeliveryViewSchema: z.ZodType<MessageDeliveryView> = z.lazy(() => z.object({
  message: MessageViewSchema,
  deliveries: z.array(MessageDeliveryRecordSchema),
  // 176: optional under the rolling-node rule — an older node omits the key and
  // that means "cannot tell you", never "this message woke no chat".
  chatTurns: z.array(MessageChatTurnRecordSchema).optional(),
}).strict());

export const HandoffDeliveryStatusSchema = z.enum(['prepared', 'dispatching', 'delivered', 'refused', 'unknown']);
export const HandoffRecordStatusSchema = z.enum(['pending', 'recorded', 'failed', 'withdrawn']);

export const ShareProjectionEnvelopeSchema: z.ZodType<ShareProjectionEnvelope> = z.object({
  entityId: EntityIdSchema,
  kind: EntityKindSchema,
  title: z.string(),
  contentVersion: z.number().int().positive(),
  sourceSpaceId: SpaceIdSchema,
  body: z.string(),
  bodyBytes: z.number().int().min(0).max(32_768),
  truncated: z.boolean(),
  omittedFields: z.array(z.string()),
}).strict().superRefine((value, context) => {
  if (Buffer.byteLength(value.body, 'utf8') !== value.bodyBytes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['bodyBytes'], message: 'bodyBytes must equal the UTF-8 body length' });
  }
});

export const SendHandoffInputSchema: z.ZodType<SendHandoffInput> = z.object({
  clientMutationId: z.string().min(1),
  sourceEntityId: EntityIdSchema,
}).strict();

export const HandoffListQuerySchema: z.ZodType<HandoffListQuery> = z.object({
  deliveryStatus: uniqueArray(HandoffDeliveryStatusSchema).optional(),
  recordStatus: uniqueArray(HandoffRecordStatusSchema).optional(),
  cursor: CursorSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

export const WithdrawHandoffInputSchema: z.ZodType<WithdrawHandoffInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedRecordVersion: z.number().int().positive(),
  reason: z.string().min(1).max(256).optional(),
}).strict();

export const HandoffViewSchema: z.ZodType<HandoffView> = z.object({
  handoffId: z.string().min(1),
  sourceEntityId: EntityIdSchema,
  targetWorkSessionId: EntityIdSchema,
  deliveryStatus: HandoffDeliveryStatusSchema,
  recordStatus: HandoffRecordStatusSchema,
  sourceSnapshot: ShareProjectionEnvelopeSchema,
  envelopeHash: z.string().min(1),
  sourceMissing: z.boolean(),
  recordVersion: z.number().int().positive(),
  withdrawnBy: ActorSummarySchema.nullable(),
  withdrawnAt: IsoTimestamp.nullable(),
  withdrawReason: z.string().min(1).max(256).nullable(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).strict().superRefine((value, context) => {
  const terminalDelivery = ['delivered', 'refused', 'unknown'].includes(value.deliveryStatus);
  if (!terminalDelivery && value.recordStatus !== 'pending') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['recordStatus'], message: 'prepared/dispatching handoffs must remain pending' });
  }
  const withdrawn = value.recordStatus === 'withdrawn';
  if (withdrawn !== (value.withdrawnAt !== null && value.withdrawnBy !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'withdrawn handoffs require withdrawnAt and withdrawnBy only together' });
  }
});

export const EntityFeedQuerySchema: z.ZodType<EntityFeedQuery> = z.object({
  scope: z.enum(['default', 'direct_v1', 'session_chat_v1', 'channel_threads_v1', 'thread_v1', 'task_discussion_v1']).optional(),
  order: z.enum(['newest', 'oldest']).optional(),
  around: z.string().regex(/^(message|activity):[^:]+$/).optional() as z.ZodType<`message:${string}` | `activity:${string}` | undefined>,
  cursor: CursorSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict().superRefine((value, context) => {
  if (value.around !== undefined && value.cursor !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'around and cursor are mutually exclusive' });
  }
});

export const DeliverySummarySchema: z.ZodType<DeliverySummary> = z.object({
  deliveryId: z.string().min(1),
  targetWorkSessionId: EntityIdSchema,
  targetWorkSession: EntitySummarySchema.nullable().optional(),
  status: MessageDeliveryStatusSchema,
  attemptNo: z.number().int().positive(),
  failureReason: z.string().nullable(),
  updatedAt: IsoTimestamp,
}).strict();

const feedItemBaseShape = {
  itemId: z.string().min(1),
  createdAt: IsoTimestamp,
  sortId: z.string().min(1),
  via: uniqueArray(z.enum(['subject', 'anchored', 'authored', 'replies', 'caused', 'thread', 'derived_thread', 'derived_task', 'derived_session']), 1),
  actor: ActorSummarySchema.nullable(),
  sourceWorkSessionId: EntityIdSchema.nullable(),
  anchor: EntitySummarySchema.nullable(),
  logicalOperationId: z.string().nullable(),
};

export const FeedItemSchema: z.ZodType<FeedItem> = z.lazy(() => z.discriminatedUnion('itemKind', [
  z.object({
    ...feedItemBaseShape,
    itemKind: z.literal('message'),
    message: MessageViewSchema,
    delivery: z.array(DeliverySummarySchema),
    linkedWorkSessions: z.array(EntitySummarySchema).optional(),
  }).strict(),
  z.object({
    ...feedItemBaseShape,
    itemKind: z.literal('activity'),
    activity: ActivityItemSchema,
  }).strict(),
]));

export const EntityFeedPageSchema: z.ZodType<EntityFeedPage> = z.lazy(() => z.object({
  resolvedScope: z.enum(['direct_v1', 'session_chat_v1', 'channel_threads_v1', 'thread_v1', 'task_discussion_v1']),
  predicates: uniqueArray(z.enum(['subject', 'anchored', 'authored', 'replies', 'caused', 'thread', 'derived_thread', 'derived_task', 'derived_session']), 1),
  items: z.array(FeedItemSchema),
  nextCursor: CursorSchema.nullable(),
  previousCursor: CursorSchema.nullable().optional(),
}).strict());

const ENTITY_CONTEXT_V1_SECTIONS = ['summary', 'hierarchy', 'connections', 'messages', 'activity', 'actions'] as const;
// The lists, then every core field a default v2 read returns (#12, #33);
// `summary`, `children`, `parent`, `acceptanceWrite` and `parentMessage` are
// aliases the server reads as the section that carries them.
const ENTITY_CONTEXT_V2_SECTIONS = [
  'assignment', 'summary', 'hierarchy', 'blockers', 'connections', 'messages', 'actions',
  'acceptance', 'acceptanceWrite', 'header', 'assignees', 'gate', 'children', 'parent', 'story', 'tasks', 'anchor', 'parentMessage', 'attachments', 'pages',
] as const;
const ENTITY_CONTEXT_V2_PAGED: readonly string[] = ['hierarchy', 'children', 'blockers', 'connections', 'messages', 'story'];

export const ENTITY_HEADER_READ_MODES = ['authored', 'resolved'] as const satisfies readonly EntityHeaderReadMode[];

/**
 * The `header` query key of `entities.get` / `entities.context` (I9a), read
 * leniently — instruct, don't refuse. Absent is `authored`, the default; an
 * unknown value is `authored` too, with a warning naming the valid modes, so a
 * typo reads as the default AND says so, rather than failing an agent's read
 * or passing for "no header".
 */
export function headerReadMode(raw: string | null | undefined): { mode: EntityHeaderReadMode; warning?: ResultWarning } {
  if (raw === null || raw === undefined) return { mode: 'authored' };
  if ((ENTITY_HEADER_READ_MODES as readonly string[]).includes(raw)) return { mode: raw as EntityHeaderReadMode };
  const shown = raw.length > 64 ? `${raw.slice(0, 64)}…` : raw;
  return {
    mode: 'authored',
    warning: {
      code: 'header_mode_unknown',
      message: `header=${JSON.stringify(shown)} is not a header mode; read as 'authored' (the default). Valid: ${ENTITY_HEADER_READ_MODES.join(', ')}`,
    },
  };
}

/**
 * One query shape for both DTOs; `schema` picks which section names and budget
 * knobs are legal. v1's rules are unchanged: absent `schema` is v1 until the
 * rollout step (M2/S5) flips the default. `header` is any string here, and
 * {@link headerReadMode} reads it.
 */
export const EntityContextQuerySchema: z.ZodType<EntityContextQuery> = z.object({
  schema: z.enum(['v1', 'v2']).optional(),
  sections: uniqueArray(z.enum([
    'summary', 'hierarchy', 'connections', 'messages', 'activity', 'actions', 'assignment', 'blockers',
    'acceptance', 'acceptanceWrite', 'header', 'assignees', 'gate', 'children', 'parent', 'story', 'tasks', 'anchor', 'parentMessage', 'attachments', 'pages',
  ])).optional(),
  totalBytes: z.number().int().min(1024).max(32_768).optional(),
  sectionBytes: z.number().int().min(512).max(8192).optional(),
  offset: z.number().int().nonnegative().optional(),
  actionsSchema: z.enum(['v1', 'v2']).optional(),
  cursor: CursorSchema.optional(),
  edgeType: z.string().regex(/^[a-z][a-z_]{0,63}$/).optional(),
  header: z.string().optional(),
}).strict().superRefine((query, issues) => {
  const v2 = query.schema === 'v2';
  // c761 §5: a context cursor continues exactly ONE paged v2 section, and
  // `--edge-type` filters the connections section only.
  const only = query.sections?.length === 1 ? query.sections[0] : undefined;
  if (query.cursor !== undefined && !(v2 && only !== undefined && ENTITY_CONTEXT_V2_PAGED.includes(only))) {
    issues.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['cursor'],
      message: 'a context cursor continues exactly one paged v2 section (hierarchy, blockers, connections, messages or story)',
    });
  }
  if (query.edgeType !== undefined && !(v2 && only === 'connections')) {
    issues.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['edgeType'],
      message: 'edgeType filters the v2 connections section; pass sections=connections alone',
    });
  }
  const legal: readonly string[] = v2 ? ENTITY_CONTEXT_V2_SECTIONS : ENTITY_CONTEXT_V1_SECTIONS;
  for (const section of query.sections ?? []) {
    if (!legal.includes(section)) {
      issues.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sections'],
        message: `${section} is not a ${v2 ? 'v2' : 'v1'} section`,
      });
    }
  }
  if (v2 && query.sectionBytes !== undefined) {
    issues.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sectionBytes'],
      message: 'v2 budgets are total-only; see --total-bytes',
    });
  }
  // c904 §2.4: an offset names a page of the body, and only of the body.
  if (query.offset !== undefined) {
    const sections = query.sections ?? [];
    const bodyOnly = sections.length === 1 && (sections[0] === 'assignment' || sections[0] === 'summary');
    if (!v2 || !bodyOnly) {
      issues.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['offset'],
        message: 'offset pages the v2 body: use it with schema=v2 and sections=assignment',
      });
    }
  }
});

export const EntityContextViewSchema: z.ZodType<EntityContextView> = z.lazy(() => z.object({
  schemaVersion: z.literal('tm8.entity-context.v1'),
  root: EntitySummarySchema,
  content: z.object({
    excerpt: z.string(),
    source: z.enum(['entity', 'message', 'file']),
    truncated: z.boolean(),
  }).strict().optional(),
  parents: z.array(EntitySummarySchema),
  children: z.array(EntitySummarySchema),
  edges: z.array(EdgeViewSchema),
  messages: z.array(MessageViewSchema),
  actions: z.union([z.array(PaletteActionSchema), ActionRowsSchema]),
  provenance: z.object({
    operation: z.custom<OperationName>(isOperationName),
    fetchedAt: IsoTimestamp,
    eventSeq: z.number().int().nonnegative(),
  }).strict(),
  cursors: z.record(CursorSchema.nullable()),
  byteSize: z.number().int().nonnegative(),
  truncated: z.boolean(),
}).strict());


// entities.context v2 (c761 §3, c904 §2). Strict throughout: a field the spec
// did not name is a bug in the projection, not an extension.
const ContextExpandOpSchema = z.object({
  operation: z.custom<OperationName>(isOperationName),
  params: z.record(z.unknown()),
}).strict();
const ContextRefSchema = z.union([
  z.object({
    id: EntityIdSchema,
    kind: z.string().min(1),
    title: z.string(),
    status: z.string(),
    titleTruncated: z.literal(true).optional(),
    deleted: z.literal(true).optional(),
  }).strict(),
  z.object({ id: EntityIdSchema, unreadable: z.literal(true) }).strict(),
]);
const ContextMessageSchema = z.union([
  z.object({
    id: EntityIdSchema,
    from: z.string(),
    fromTruncated: z.literal(true).optional(),
    at: IsoTimestamp,
    text: z.string(),
    truncated: z.literal(true).optional(),
    replyTo: EntityIdSchema.optional(),
    toMe: z.literal(true).optional(),
  }).strict(),
  z.object({
    id: EntityIdSchema,
    from: z.string(),
    fromTruncated: z.literal(true).optional(),
    at: IsoTimestamp,
    redacted: z.literal(true),
  }).strict(),
]);
const NullableString = z.string().nullable().optional();

export const EntityContextV2ViewSchema: z.ZodType<EntityContextV2View> = z.object({
  schemaVersion: z.literal('tm8.entity-context.v2'),
  id: EntityIdSchema,
  kind: z.string().min(1),
  title: z.string(),
  version: z.number().int().nonnegative(),
  status: z.string(),
  asOfSeq: z.number().int().nonnegative(),
  parent: ContextRefSchema.nullable().optional(),
  priority: NullableString,
  gate: z.union([
    z.literal('none'),
    z.object({
      kind: z.literal('pr_merged'),
      prs: z.array(z.union([
        z.object({ url: z.string(), state: z.string(), ci: z.string().nullable() }).strict(),
        // c761 §6: a tracked PR the caller cannot read is named, never dropped.
        z.object({ id: EntityIdSchema, unreadable: z.literal(true) }).strict(),
      ])),
      more: z.literal(true).optional(),
    }).strict(),
  ]).optional(),
  assignees: z.array(z.object({
    id: EntityIdSchema,
    name: z.string(),
    you: z.literal(true).optional(),
    by: z.string().optional(),
    at: IsoTimestamp.optional(),
  }).strict()).optional(),
  assignment: z.object({
    text: z.string(),
    bytes: z.number().int().nonnegative(),
    complete: z.boolean(),
    offset: z.number().int().nonnegative().optional(),
    expand: z.string().optional(),
    expandOp: ContextExpandOpSchema.optional(),
  }).strict().optional(),
  acceptance: z.array(z.object({ id: z.string(), done: z.boolean(), text: z.string() }).strict()).optional(),
  acceptanceWrite: z.object({ write: z.string(), writeOp: ContextExpandOpSchema }).strict().optional(),
  header: EntityHeaderViewSchema.optional(),
  blockers: z.array(z.object({
    id: EntityIdSchema,
    title: z.string(),
    status: z.string(),
    resolved: z.literal(false),
    titleTruncated: z.literal(true).optional(),
    deleted: z.literal(true).optional(),
  }).strict()).optional(),
  children: z.array(ContextRefSchema).optional(),
  outline: z.array(z.object({
    level: z.number().int().min(1),
    text: z.string(),
    offset: z.number().int().nonnegative(),
  }).strict()).optional(),
  outlineTruncated: z.literal(true).optional(),
  bodyFetch: z.object({
    expand: z.string().min(1),
  }).strict().optional(),
  teammate: NullableString,
  agentTool: NullableString,
  model: NullableString,
  checkoutBranch: NullableString,
  startedAt: NullableString,
  exitedAt: NullableString,
  endedKind: NullableString,
  endedReason: NullableString,
  outcome: NullableString,
  receiptMessageId: NullableString,
  bootPhase: NullableString,
  tasks: z.array(ContextRefSchema).optional(),
  launchedSessions: z.array(ContextRefSchema).optional(),
  runtimeState: NullableString,
  turnState: NullableString,
  turnCount: z.number().int().nonnegative().nullable().optional(),
  lastTurnAt: NullableString,
  mode: NullableString,
  projectId: NullableString,
  story: EntityContextStorySchema.optional(),
  pages: z.array(EntityContextCraftPageSchema).optional(),
  approvals: z.array(EntityContextCraftApprovalSchema).optional(),
  anchor: ContextRefSchema.optional(),
  parentMessage: ContextRefSchema.nullable().optional(),
  attachments: z.array(z.object({
    id: EntityIdSchema,
    name: z.string(),
    bytes: z.number().int().nonnegative().nullable(),
  }).strict()).optional(),
  connections: z.array(z.object({
    type: z.string().min(1),
    dir: z.enum(['out', 'in']),
    other: ContextRefSchema,
    resolved: z.boolean().optional(),
  }).strict()).optional(),
  messages: z.array(ContextMessageSchema).optional(),
  omitted: z.array(z.object({
    section: z.string().min(1),
    kept: z.number().int().nonnegative(),
    more: z.boolean(),
    totalAtLeast: z.number().int().nonnegative().optional(),
    reason: z.enum(['budget', 'rowLimit', 'fetchLimit']),
    expand: z.string().optional(),
    expandOp: ContextExpandOpSchema.optional(),
  }).strict()),
  notLoaded: z.array(z.object({
    section: z.string().min(1),
    expand: z.string().optional(),
    expandOp: ContextExpandOpSchema.optional(),
  }).strict()),
  errors: z.array(z.object({ section: z.string().min(1), code: z.string().min(1), retry: z.boolean() }).strict()),
  warnings: z.array(ResultWarningSchema).optional(),
  budget: z.object({
    requested: z.number().int().positive(),
    used: z.number().int().nonnegative(),
  }).strict(),
}).strict();

/** What `entities.context` returns: v1, or v2 when `schema=v2` asked for it. */
export const EntityContextResultSchema: z.ZodType<EntityContextResult> = z.union([
  EntityContextViewSchema,
  EntityContextV2ViewSchema,
]);

const OperationNameSchema = z.custom<OperationName>(isOperationName, 'must be a catalogued operation name');

export const ClosedPromptPolicySchema: z.ZodType<ClosedPromptPolicy> = z.object({
  kernelTemplate: z.string().min(1),
  manifestMaxBytes: z.number().int().min(1).max(4096),
  kernelMaxBytes: z.number().int().min(1).max(6144),
  initialContextMaxBytes: z.number().int().min(1).max(32_768),
  rollingControlMaxBytes: z.number().int().min(1).max(32_768),
  allowedInjectionKinds: uniqueArray(z.string().min(1)),
  untrustedEncoding: z.literal('escaped-xml'),
}).strict();

export const ToolDiscoveryPolicySchema: z.ZodType<ToolDiscoveryPolicy> = z.object({
  rootHelpRef: z.literal('tm8://help'),
  preloadNouns: uniqueArray(z.string().min(1)),
  semanticSearchEnabled: z.boolean(),
  semanticMaxMatches: z.number().int().min(0).max(5),
  nounShardMaxBytes: z.number().int().min(1).max(32_768),
  commandShardMaxBytes: z.number().int().min(1).max(32_768),
  entityContextDefaultBytes: z.number().int().min(1024).max(32_768),
  providerToolRegistrationAllowlist: uniqueArray(OperationNameSchema).optional(),
}).strict();

export const FeedPolicySchema: z.ZodType<FeedPolicy> = z.object({
  scope: z.enum(['direct_v1', 'session_chat_v1', 'channel_threads_v1', 'thread_v1', 'task_discussion_v1']),
  pageSize: z.number().int().min(1).max(100),
  bodyExcerptBytes: z.number().int().min(0).max(4096),
}).strict();

export const ComposerInteractionPolicySchema: z.ZodType<ComposerInteractionPolicy> = z.object({
  schemaRef: z.string().min(1),
  supportsReply: z.boolean(),
  supportsAttachments: z.boolean(),
  allowedAttachmentKinds: uniqueArray(z.string().min(1)),
  operationBindings: uniqueArray(OperationNameSchema),
}).strict();

export const WorkSessionInteractionProfileProjectionSchema: z.ZodType<
  import('./contract.js').WorkSessionInteractionProfileProjection
> = z.object({
  pinRevision: z.number().int().positive(),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  compatibility: z.enum(['supported', 'unknown_template']),
  chatEnabled: z.boolean(),
  initialContentSurface: z.enum(['terminal', 'chat']),
  feedPolicy: FeedPolicySchema,
  composerPolicy: ComposerInteractionPolicySchema,
}).strict();

export const InteractionProfileDraftSchema: z.ZodType<InteractionProfileDraft> = z.object({
  name: z.string().min(1).max(80),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  promptPolicy: ClosedPromptPolicySchema,
  toolDiscoveryPolicy: ToolDiscoveryPolicySchema,
  feedPolicy: FeedPolicySchema,
  providerCaptureMode: z.literal('explicit-only'),
  composerPolicy: ComposerInteractionPolicySchema,
  /* Which Content surface this profile opens on. OPTIONAL on purpose: every
     draft written before this field existed stays valid, and an absent value
     means "defer to the pinned static template" — exactly the behaviour those
     drafts already had. Authors who set it are choosing, not overriding. */
  initialContentSurface: z.enum(['terminal', 'chat']).optional(),
  /* DEPRECATED, accepted and ignored: the index is always on (launch card
     v3, `index_always`). OPTIONAL so every earlier draft stays valid. */
  contextIndex: z.boolean().optional(),
  /* Per-kind prompt budgets and Jev score floors (design 01a0d348 §10 Q5).
     OPTIONAL, every key too: an absent key takes the node default. A budget
     past the combined 32 KiB ceiling can never be honoured, so it is refused
     here; the fit against the frame baseline is checked at save. */
  contextBudgets: ContextBudgetsSchema.optional(),
  contextFloors: z.object({
    memories: z.number().min(0).max(3).optional(),
    skills: z.number().min(0).max(3).optional(),
    references: z.number().min(0).max(3).optional(),
    teammates: z.number().min(0).max(3).optional(),
  }).strict().optional(),
}).strict();

export const ProposeInteractionProfileInputSchema: z.ZodType<ProposeInteractionProfileInput> = z.object({
  clientMutationId: z.string().min(1),
  spaceId: SpaceIdSchema,
  draft: InteractionProfileDraftSchema,
}).strict();

export const UpdateInteractionProfileDraftInputSchema: z.ZodType<UpdateInteractionProfileDraftInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  draft: InteractionProfileDraftSchema,
}).strict();

export const ValidateInteractionProfileInputSchema: z.ZodType<ValidateInteractionProfileInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
}).strict();

export const PreviewInteractionProfileInputSchema: z.ZodType<PreviewInteractionProfileInput> = z.object({
  profileVersion: z.number().int().positive(),
}).strict();

export const ActivateInteractionProfileInputSchema: z.ZodType<ActivateInteractionProfileInput> = z.object({
  clientMutationId: z.string().min(1),
  validatedVersion: z.number().int().positive(),
  validatedHash: z.string().min(1),
  confirm: z.literal(true),
}).strict();

export const RetireInteractionProfileInputSchema: z.ZodType<RetireInteractionProfileInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  confirm: z.literal(true),
}).strict();

export const SetTeammateProfileDefaultInputSchema: z.ZodType<SetTeammateProfileDefaultInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  profileId: EntityIdSchema.nullable(),
}).strict();

export const SetSpaceProfileDefaultInputSchema: z.ZodType<SetSpaceProfileDefaultInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedSettingsRevision: z.number().int().positive(),
  profileId: EntityIdSchema.nullable(),
  confirmAgentGenerated: z.literal(true).optional(),
}).strict();

export const InteractionProfileViewSchema: z.ZodType<InteractionProfileView> = z.object({
  profileId: EntityIdSchema,
  spaceId: SpaceIdSchema,
  status: z.enum(['draft', 'active', 'retired']),
  currentDraftVersion: z.number().int().positive(),
  validatedVersion: z.number().int().positive().nullable(),
  validatedHash: z.string().nullable(),
  activeVersion: z.number().int().positive().nullable(),
  activeHash: z.string().nullable(),
  generatedByTeamMemberId: EntityIdSchema.nullable(),
  retiredAt: IsoTimestamp.nullable(),
  version: z.number().int().positive(),
  draft: InteractionProfileDraftSchema,
  warnings: z.array(ResultWarningSchema).optional(),
}).strict();

export const ProfileValidationIssueSchema: z.ZodType<ProfileValidationIssue> = z.object({
  path: z.string(),
  code: z.string().min(1),
  message: z.string().min(1),
}).strict();

export const ProfileValidationViewSchema: z.ZodType<ProfileValidationView> = z.object({
  profileId: EntityIdSchema,
  profileVersion: z.number().int().positive(),
  status: z.enum(['valid', 'invalid']),
  validatedHash: z.string().nullable(),
  issues: z.array(ProfileValidationIssueSchema),
}).strict();

export const InteractionProfilePreviewSchema: z.ZodType<InteractionProfilePreview> = z.object({
  profileId: EntityIdSchema,
  profileVersion: z.number().int().positive(),
  name: z.string().min(1).max(80),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  feedPolicy: FeedPolicySchema,
  composerPolicy: ComposerInteractionPolicySchema,
  validatedHash: z.string().nullable(),
  generatedByTeamMemberId: EntityIdSchema.nullable(),
}).strict();

export const TeammateProfileDefaultViewSchema: z.ZodType<TeammateProfileDefaultView> = z.object({
  teamMemberId: EntityIdSchema,
  defaultInteractionProfileId: EntityIdSchema.nullable(),
  version: z.number().int().positive(),
}).strict();

export const SpaceProfileDefaultViewSchema: z.ZodType<SpaceProfileDefaultView> = z.object({
  spaceId: SpaceIdSchema,
  defaultInteractionProfileId: EntityIdSchema.nullable(),
  settingsRevision: z.number().int().positive(),
}).strict();

export const InteractionProfilePinViewSchema: z.ZodType<InteractionProfilePinView> = z.object({
  workSessionId: EntityIdSchema,
  pinRevision: z.number().int().positive(),
  profileId: EntityIdSchema.nullable(),
  profileVersion: z.number().int().positive().nullable(),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  resolvedHash: z.string().min(1),
  source: z.enum(['spawn_override', 'teammate_default', 'space_default', 'core_default']),
  createdAt: IsoTimestamp,
}).strict();

export const InboxRecipientSchema: z.ZodType<InboxRecipient> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('member'), memberId: EntityIdSchema }).strict(),
  z.object({ type: z.literal('team_member'), teamMemberId: EntityIdSchema }).strict(),
]);

export const InboxListQuerySchema: z.ZodType<InboxListQuery> = z.object({
  recipient: InboxRecipientSchema.optional(),
  spaceId: SpaceIdSchema.optional(),
  unread: z.boolean().optional(),
  cursor: CursorSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

export const InboxMarkReadInputSchema: z.ZodType<InboxMarkReadInput> = z.object({
  clientMutationId: z.string().min(1),
  recipient: InboxRecipientSchema.optional(),
}).strict();

// ---------------------------------------------------------------------------
// Custom entity kinds (T-L4)
// ---------------------------------------------------------------------------

export const CustomFieldDefSchema: z.ZodType<CustomFieldDef> = z.object({
  name: z.string().min(1),
  type: z.enum(['text', 'number', 'bool', 'date', 'enum']),
  required: z.boolean().optional(),
  values: z.array(z.string()).optional(),
}).strict();

export const EntityKindDefSchema: z.ZodType<EntityKindDef> = z.object({
  id: z.string(),
  kind: EntityKindSchema,
  origin: z.enum(['core', 'custom']),
  spaceId: SpaceIdSchema.nullable(),
  icon: z.string().nullable().optional(),
  fieldSchema: z.array(CustomFieldDefSchema),
  capabilities: z.record(z.boolean()),
  createdBy: EntityIdSchema.nullable().optional(),
  createdAt: IsoTimestamp,
}).strict();

export const EntityKindCreateInputSchema: z.ZodType<EntityKindCreateInput> = z.object({
  ...commandContextShape,
  kind: CustomEntityKindSchema,
  icon: z.string().nullable().optional(),
  fieldSchema: z.array(CustomFieldDefSchema),
  capabilities: z.record(z.boolean()).optional(),
}).strict();

export const EntityKindUpdateInputSchema: z.ZodType<EntityKindUpdateInput> = z.object({
  ...commandContextShape,
  icon: z.string().nullable().optional(),
  fieldSchema: z.array(CustomFieldDefSchema).optional(),
  capabilities: z.record(z.boolean()).optional(),
  allowTightening: z.boolean().optional(),
}).strict();

// ---------------------------------------------------------------------------
// Facade-defined read shapes
// ---------------------------------------------------------------------------

export const SpaceSummarySchema: z.ZodType<SpaceSummary> = z.object({
  id: SpaceIdSchema,
  name: z.string(),
  description: z.string(),
  memberCount: z.number().int().nonnegative(),
  // Nullable, not optional: absent would be a THIRD state to interpret, and a
  // node that cannot measure unread should still say so out loud. See the
  // field's note on `SpaceSummary` — a number stays valid, so a response from
  // an older node parses unchanged.
  unreadTotal: z.number().int().nonnegative().nullable(),
  githubRepo: z.string().nullable().optional(),
  // 187, the space-wide DEFAULT posture new sessions are spawned with — not a
  // statement about any existing session, each of which carries its own pair.
  // Optional for the additive reason, and it matters here more than usual:
  // this object is `.strict()` and is re-parsed on the way OUT of storage, so
  // a node that stores the keys without naming them here answers 503
  // `stored Space settings violate the frozen contract` for the whole space.
  sessionShareDefault: z.enum(['none', 'space']).optional(),
  sessionDriveDefault: WorkSessionDriveModeSchema.optional(),
  sessionAutoCloseMinutes: z.number().int().min(0).max(10080).optional(),
  createdAt: IsoTimestamp,
}).strict();

export const NavChannelNodeSchema: z.ZodType<NavChannelNode> = z.lazy(() => z.object({
  entity: EntitySummarySchema,
  childCount: z.number().int().nonnegative(),
  children: z.array(NavChannelNodeSchema),
}).strict());

export const SpaceNavigationSchema: z.ZodType<SpaceNavigation> = z.lazy(() => z.object({
  spaceId: SpaceIdSchema,
  viewer: ActorSummarySchema,
  unreadTotal: z.number().int().nonnegative(),
  channels: z.array(NavChannelNodeSchema),
}).strict());

export const KindCountsSchema: z.ZodType<KindCounts> = z.object({
  total: z.number().int().nonnegative(),
  unseen: z.number().int().nonnegative(),
}).strict();

// Keyed by kind, and PARTIAL: kinds with no rows are absent, not zero. A
// record keyed by `EntityKindSchema` rather than an enum-keyed object is what
// lets a custom `c:*` kind carry counters without a schema change.
export const SpaceKindCountsSchema: z.ZodType<SpaceKindCounts> =
  z.record(EntityKindSchema, KindCountsSchema);

export const HomeSnapshotSchema: z.ZodType<HomeSnapshot> = z.lazy(() => z.object({
  readyToPull: CollectionResultSchema,
  inFlight: CollectionResultSchema,
  needsMe: CollectionResultSchema,
  activity: pageOf(ActivityItemSchema),
}).strict());

export const TaskAxisSchema: z.ZodType<TaskAxis> = z.object({
  id: z.string(),
  spaceId: SpaceIdSchema,
  name: z.string(),
  axisValues: z.array(z.string()),
  kind: z.enum(['default', 'manual']),
  position: z.number(),
}).strict();

export const TaskWorkflowSchema: z.ZodType<TaskWorkflow> = z.object({
  id: z.string(),
  spaceId: SpaceIdSchema,
  typeValue: z.string(),
  statuses: z.array(WorkStatusSchema),
}).strict();

export const WorkflowStateSchema: z.ZodType<WorkflowState> = z.object({
  id: z.string(),
  workflowId: z.string(),
  name: z.string(),
  category: StatusCategorySchema,
  position: z.number().int(),
  isInitial: z.boolean(),
  isDefault: z.boolean(),
}).strict();

export const WorkflowTransitionSchema: z.ZodType<WorkflowTransition> = z.object({
  id: z.string(),
  workflowId: z.string(),
  fromStateId: z.string().nullable(),
  toStateId: z.string(),
  conditions: z.record(z.unknown()),
}).strict();

export const WorkflowSchema: z.ZodType<Workflow> = z.object({
  id: z.string(),
  // NULLABLE, and it is the design: the built-in default workflow belongs to no
  // space. A schema that required a spaceId here would make the one row every
  // kind falls back to unrepresentable on the wire.
  spaceId: SpaceIdSchema.nullable(),
  name: z.string(),
  kind: z.string().nullable(),
  states: z.array(WorkflowStateSchema),
  // Empty is the NORMAL case — "the ruled category defaults apply" — never
  // "nothing is allowed".
  transitions: z.array(WorkflowTransitionSchema),
}).strict();

export const LeaderboardRowSchema: z.ZodType<LeaderboardRow> = z.object({
  actor: ActorSummarySchema,
  score: z.number(),
  rank: z.number().int().positive(),
}).strict();

export const PointEventViewSchema: z.ZodType<PointEventView> = z.lazy(() => z.object({
  id: z.string(),
  recipient: ActorSummarySchema,
  actor: ActorSummarySchema,
  amount: z.number(),
  reason: z.enum(['grant', 'award', 'seed']),
  onEntity: EntitySummarySchema.nullable(),
  ref: EntitySummarySchema.nullable(),
  createdAt: IsoTimestamp,
}).strict());

export const SpaceSettingsSchema: z.ZodType<SpaceSettings> = z.lazy(() => z.object({
  space: SpaceSummarySchema,
  members: z.array(z.object({
    actor: ActorSummarySchema,
    role: z.enum(['owner', 'admin', 'member']),
    joinedAt: IsoTimestamp,
  }).strict()),
  invites: z.array(z.object({
    id: z.string(),
    code: z.string(),
    role: InviteRoleSchema,
    maxUses: z.number().int(),
    uses: z.number().int().nonnegative(),
    expiresAt: IsoTimestamp.nullable(),
    revoked: z.boolean(),
  }).strict()),
  taskAxes: z.array(TaskAxisSchema),
  taskWorkflows: z.array(TaskWorkflowSchema).optional(),
}).strict());

export const SpaceSettingsViewSchema: z.ZodType<SpaceSettingsView> = z.lazy(() => z.object({
  space: SpaceSummarySchema,
  members: z.array(z.object({
    actor: ActorSummarySchema,
    role: z.enum(['owner', 'admin', 'member']),
    joinedAt: IsoTimestamp,
  }).strict()),
  invites: z.array(z.object({
    id: z.string(),
    code: z.string(),
    role: InviteRoleSchema,
    maxUses: z.number().int(),
    uses: z.number().int().nonnegative(),
    expiresAt: IsoTimestamp.nullable(),
    revoked: z.boolean(),
  }).strict()),
  taskAxes: z.array(TaskAxisSchema),
  taskWorkflows: z.array(TaskWorkflowSchema).optional(),
  menu: MenuConfigSchema,
  defaultChannelId: EntityIdSchema.nullable(),
  defaultInteractionProfileId: EntityIdSchema.nullable(),
  settingsRevision: z.number().int().positive(),
}).strict());

export const SavedViewSchema: z.ZodType<SavedView> = z.lazy(() => z.object({
  id: z.string(),
  spaceId: SpaceIdSchema,
  name: z.string(),
  shareMode: z.enum(['private', 'space']),
  query: CollectionQuerySchema,
  graphLayout: z.record(z.object({ x: z.number(), y: z.number() }).strict()).optional(),
  createdBy: ActorSummarySchema,
  createdAt: IsoTimestamp,
}).strict());

export const PaletteActionSchema: z.ZodType<PaletteAction> = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.string(),
  operation: OperationNameSchema,
  targetEntityId: EntityIdSchema.optional(),
  targetVersion: z.number().int().positive().optional(),
  capabilityEpoch: z.string().min(1),
  authzTarget: z.enum(['server', 'space', 'project', 'entity', 'session']),
  exposure: z.enum(['public', 'composite', 'internal', 'reserved']),
  helpRef: z.string().min(1),
}).strict();

export const ActionDiscoveryResultSchema: z.ZodType<ActionDiscoveryResult> = z.object({
  actorId: EntityIdSchema,
  targetEntityId: EntityIdSchema.optional(),
  targetVersion: z.number().int().positive().optional(),
  capabilityEpoch: z.string().min(1),
  actions: z.array(PaletteActionSchema),
}).strict();

const ActionAuthzTargetSchema = z.enum(['server', 'space', 'project', 'entity', 'session']);
const ActionExposureSchema = z.enum(['public', 'composite', 'internal', 'reserved']);

const ActionRowsShape = {
  schema: z.literal('tm8.actions.v2'),
  actorId: EntityIdSchema,
  target: z.object({
    id: EntityIdSchema,
    kind: z.string().min(1),
    version: z.number().int().positive(),
  }).strict().optional(),
  capabilityEpoch: z.string().min(1),
  human: z.boolean(),
  columns: z.tuple([
    z.literal('operation'), z.literal('kind'), z.literal('authzTarget'), z.literal('exposure'),
    z.literal('refused'),
  ]),
  rows: z.array(z.union([
    z.tuple([OperationNameSchema, z.string(), ActionAuthzTargetSchema, ActionExposureSchema]),
    z.tuple([OperationNameSchema, z.string(), ActionAuthzTargetSchema, ActionExposureSchema, z.literal(true)]),
  ])),
  total: z.number().int().nonnegative(),
};

export const ActionRowsSchema: z.ZodType<ActionRows> = z.object(ActionRowsShape).strict();

export const ActionDiscoveryPageSchema: z.ZodType<ActionDiscoveryPage> = z.object({
  ...ActionRowsShape,
  nextCursor: CursorSchema.nullable(),
}).strict();

/** What `actions.list` returns: v1, or the v2 page when `schema=v2` asked for it. */
export const ActionListResultSchema: z.ZodType<ActionListResult> = z.union([
  ActionDiscoveryResultSchema,
  ActionDiscoveryPageSchema,
]);

// ---------------------------------------------------------------------------
// Wire envelope + error body (DEV-6 / DEV-8)
// ---------------------------------------------------------------------------

export const CommandErrorCodeSchema: z.ZodType<CommandErrorCode> = z.enum([
  'invalid_input', 'invalid_cursor',
  'unauthenticated', 'forbidden', 'not_found',
  'version_conflict', 'conflict', 'invariant_violation',
  'payload_too_large', 'rate_limited', 'limit_exceeded',
  'not_implemented', 'upstream_unavailable',
  'not_community_admin',
  'context_budget_too_small',
  'form_answers_invalid', 'form_not_open', 'form_structure_frozen',
  'form_response_limit', 'form_respondent_not_allowed',
]);

export const ErrorCodeSchema: z.ZodType<ErrorCode> = z.enum([
  'invalid_input', 'forbidden', 'not_found', 'conflict',
  'invariant_violation', 'limit_exceeded', 'not_implemented',
]);

export const AmendmentErrorReasonSchema: z.ZodType<AmendmentErrorReason> = z.enum([
  'use_message_send', 'automated_wake_limit', 'session_contact_forbidden',
  'handoff_forbidden', 'message_batch_identity_mismatch',
  'feed_scope_not_applicable', 'feed_item_not_in_scope',
  'project_not_linked', 'project_association_cap', 'project_over_cap',
  'menu_revision_conflict', 'menu_upgrade_required',
  'profile_not_validated', 'profile_referenced_default', 'profile_retired',
  'profile_principal_required', 'profile_capture_mode_reserved',
  'attachment_edge_owned',
]);

export const ErrorDetailsSchema: z.ZodType<ErrorDetails> = z.object({
  reason: z.string().min(1),
  currentVersion: z.number().int().positive().optional(),
  currentRevision: z.number().int().positive().optional(),
  currentMenu: MenuConfigSchema.optional(),
  activeLinks: z.number().int().nonnegative().optional(),
  deliveryId: z.string().min(1).optional(),
}).strict();

export const WireErrorBodySchema: z.ZodType<WireErrorBody> = z.object({
  error: z.object({
    code: CommandErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
    retryable: z.boolean(),
  }).strict(),
}).strict();


// --- containers (TM8-CONTAINERS-DESIGN §4.2) --------------------------------

export const ContainerStatusSchema = z.enum([
  'requested', 'provisioning', 'running', 'paused', 'stopping',
  'stopped', 'destroying', 'destroyed', 'failed',
]);
export const ContainerProfileSchema = z.enum([
  'shell', 'desktop', 'browser', 'android', 'ios', 'dind', 'custom',
]);
export const ContainerIsolationClassSchema = z.enum([
  'process', 'container', 'gvisor', 'microvm', 'vm',
]);
export const ContainerSurfaceKindSchema = z.enum([
  'terminal', 'screen', 'browser', 'adb', 'docker', 'http',
]);
export const ContainerNetworkPresetSchema = z.enum(['open', 'balanced', 'locked']);
/** The work_session vocabulary, deliberately. NOT the port-share one. */
export const ContainerShareModeSchema = z.enum(['none', 'space', 'explicit']);
/** The port vocabulary: `link`, no `explicit`. See the type's warning. */
export const ContainerPortShareSchema = z.enum(['none', 'space', 'link']);

/**
 * ENV KEYS THAT LOOK LIKE SECRETS ARE REFUSED, BY NAME, AT THE CONTRACT.
 *
 * Secrets reach a machine through the credential path (§12.3), never through
 * `spec.env` — an env var is stored on the container row, returned by every
 * read of it, and visible to anything that can see the entity. The refusal is
 * here rather than in the door so a caller gets a 400 that NAMES the key
 * instead of a raw plpgsql error.
 *
 * THAT PROMISE ONLY HOLDS IF THIS IS AT LEAST AS BROAD AS THE DOOR, so it is,
 * BY CONSTRUCTION: `DOOR_SECRET_TERMS` carries 177's alternatives verbatim
 * (`177_container_kind.sql:866`) and matches them as SUBSTRINGS, exactly as
 * `~*` does.
 *
 * It did not, and the gap was not academic: `AUTHOR` contains `auth`, so the
 * door refused it with an unhandled `22023` AFTER this schema had accepted it
 * — the precise experience the named-key 400 exists to prevent. Also
 * `TOKENIZER`, `AUTHENTICATION`, `AUTHORIZED_KEYS`, `OAUTH`, `ACCESSKEY`,
 * `MYTOKENVALUE`. They are refused HERE now, by name. Nothing became
 * creatable that was not creatable before, and nothing that was refused is
 * now accepted: the change is WHERE and HOW the refusal happens.
 *
 * `EXTRA_SECRET_TERMS` are stricter than the door and stay segment-delimited,
 * because a substring `PWD` would refuse any key containing those three
 * letters. Being stricter than the door is safe — it refuses at the contract,
 * with a name — while being LOOSER is what produced the raw 22023.
 *
 * PINNED BY `test/containers.test.ts` ("is at least as broad as 177's door
 * predicate"), which asserts the seven keys above are refused, that real
 * secrets stay refused and ordinary vars stay accepted, and that the corpus
 * size is conserved.
 *
 * THE RELATIONSHIP ITSELF IS PINNED, not merely described:
 * `packages/server/test/w2/containers-secret-env-parity.test.ts` EXTRACTS
 * 177's predicate from the migration text and asserts the
 * door-refuses-contract-accepts set is EMPTY over a conserved 45-key corpus.
 * It lives in the server package because it must read the migration and this
 * package reads no files by design. If 177's predicate gains a term, that
 * test reds.
 *
 * The contract being STRICTER than the door is allowed and is asserted to be
 * non-empty there (`PWD`, `SESSION_KEY`) — that direction refuses at the
 * contract, by name, and never reaches the database.
 *
 * THE DOOR REMAINS THE AUTHORITY. Making `AUTHOR` creatable AT ALL means
 * LOOSENING the door, which is a migration and is on the P0 follow-up
 * register; this change only moves its refusal to where it can be named.
 *
 * It is a NAME heuristic and it is deliberately broad: false positives cost a
 * caller one rename, a false negative writes a credential into the graph.
 */
/** 177:866's alternatives, verbatim, matched as SUBSTRINGS as `~*` does. */
const DOOR_SECRET_TERMS =
  /(SECRET|TOKEN|PASSWORD|PASSWD|API[_-]?KEY|CREDENTIAL|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH)/;
/** Terms the door does NOT carry. Segment-delimited: `PWD` as a substring is absurd. */
const EXTRA_SECRET_TERMS = /(^|_)(PWD|SESSION_KEY|BEARER)(_|$)/;
const SECRET_ENV_KEY_EXACT = new Set([
  'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GH_TOKEN', 'GITHUB_TOKEN', 'TM8_AGENT_TOKEN',
]);

/** True when this env var NAME looks like a secret. Exported for the tests. */
export function isSecretLookingEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return SECRET_ENV_KEY_EXACT.has(upper)
    || DOOR_SECRET_TERMS.test(upper)
    || EXTRA_SECRET_TERMS.test(upper);
}

const ContainerEnvSchema = z.record(z.string(), z.string().max(32768))
  .refine((env) => Object.keys(env).length <= 256, { message: 'at most 256 env vars' })
  .superRefine((env, ctx) => {
    for (const key of Object.keys(env)) {
      if (isSecretLookingEnvKey(key)) {
        // The KEY, never the value — a refusal must not echo the secret it
        // just refused into a log, a CLI transcript or an error body.
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `env key ${key} looks like a secret; secrets reach a container through the credential path, not spec.env`,
          path: [key],
        });
      }
    }
  });

export const ContainerMountInputSchema: z.ZodType<ContainerMountInput> = z.object({
  host: z.string().min(1).max(4096),
  guest: z.string().min(1).max(4096).regex(/^\//, 'guest must be an absolute path'),
  ro: z.boolean(),
}).strict();

export const ContainerMountSchema: z.ZodType<ContainerMount> = z.object({
  guest: z.string().min(1).max(4096).regex(/^\//, 'guest must be an absolute path'),
  ro: z.boolean(),
}).strict();

export const ContainerNetworkPolicySchema: z.ZodType<ContainerNetworkPolicy> = z.object({
  preset: ContainerNetworkPresetSchema,
  allow: z.array(z.string().min(1).max(253)).max(256),
}).strict();

export const ContainerSurfaceSpecSchema: z.ZodType<ContainerSurfaceSpec> = z.object({
  enabled: z.boolean(),
  port: z.number().int().min(1).max(65535).optional(),
}).strict();

const containerSurfaceMapSchema = z.record(ContainerSurfaceKindSchema, ContainerSurfaceSpecSchema);

const CPUS_MIN = 0.25;
const CPUS_MAX = 16;
const MEM_MIB_MIN = 128;
const MEM_MIB_MAX = 65536;
const DISK_MIB_MIN = 512;
const DISK_MIB_MAX = 512000;

export const ContainerSpecSchema: z.ZodType<ContainerSpec> = z.object({
  profile: ContainerProfileSchema,
  image: z.string().min(1).max(1024).optional(),
  cpus: z.number().min(CPUS_MIN).max(CPUS_MAX),
  memMiB: z.number().int().min(MEM_MIB_MIN).max(MEM_MIB_MAX),
  diskMiB: z.number().int().min(DISK_MIB_MIN).max(DISK_MIB_MAX).optional(),
  mounts: z.array(ContainerMountSchema).max(16),
  env: ContainerEnvSchema,
  ports: z.array(z.number().int().min(1).max(65535)).max(32),
  network: ContainerNetworkPolicySchema,
  surfaces: containerSurfaceMapSchema,
  labels: z.record(z.string(), z.string().max(1024)),
}).strict() as z.ZodType<ContainerSpec>;

export const ContainerSpecInputSchema: z.ZodType<ContainerSpecInput> = z.object({
  image: z.string().min(1).max(1024).optional(),
  cpus: z.number().min(CPUS_MIN).max(CPUS_MAX).optional(),
  memMiB: z.number().int().min(MEM_MIB_MIN).max(MEM_MIB_MAX).optional(),
  diskMiB: z.number().int().min(DISK_MIB_MIN).max(DISK_MIB_MAX).optional(),
  mounts: z.array(ContainerMountInputSchema).max(16).optional(),
  env: ContainerEnvSchema.optional(),
  ports: z.array(z.number().int().min(1).max(65535)).max(32).optional(),
  network: ContainerNetworkPolicySchema.optional(),
  surfaces: containerSurfaceMapSchema.optional(),
  labels: z.record(z.string(), z.string().max(1024)).optional(),
}).strict() as z.ZodType<ContainerSpecInput>;

const TTL_MIN = 60;
const TTL_MAX = 604800;

export const ContainerLifecycleSchema: z.ZodType<ContainerLifecycle> = z.object({
  ephemeral: z.boolean(),
  ttlSeconds: z.number().int().min(TTL_MIN).max(TTL_MAX).nullable(),
  idleHibernateSeconds: z.number().int().min(TTL_MIN).max(TTL_MAX).nullable(),
  graceSeconds: z.number().int().min(0).max(86400),
  snapshotOnStop: z.boolean(),
}).strict();

export const ContainerLifecycleInputSchema: z.ZodType<ContainerLifecycleInput> = z.object({
  ephemeral: z.boolean().optional(),
  ttlSeconds: z.number().int().min(TTL_MIN).max(TTL_MAX).nullable().optional(),
  idleHibernateSeconds: z.number().int().min(TTL_MIN).max(TTL_MAX).nullable().optional(),
  graceSeconds: z.number().int().min(0).max(86400).optional(),
  snapshotOnStop: z.boolean().optional(),
}).strict();

export const ContainerProviderDescriptorSchema: z.ZodType<ContainerProviderDescriptor> = z.object({
  id: z.string().min(1).max(64),
  isolation: ContainerIsolationClassSchema,
  profiles: z.array(ContainerProfileSchema),
  surfaces: z.array(ContainerSurfaceKindSchema),
  features: z.object({
    pause: z.boolean(), snapshot: z.boolean(), fork: z.boolean(),
    expose: z.boolean(), nested: z.boolean(), gpu: z.boolean(),
  }).strict(),
  limits: z.object({
    maxContainers: z.number().int().nonnegative(),
    maxCpus: z.number().nonnegative(),
    maxMemMiB: z.number().int().nonnegative(),
  }).strict(),
  probe: z.object({
    ok: z.boolean(), detail: z.string(), measuredAt: z.string().min(1),
  }).strict(),
}).strict();

export const ContainersCreateInputSchema: z.ZodType<ContainersCreateInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  spaceId: SpaceIdSchema,
  title: z.string().min(1).max(512).nullable().optional(),
  profile: ContainerProfileSchema,
  provider: z.string().min(1).max(64).nullable().optional(),
  nodeId: z.string().min(1).max(255).nullable().optional(),
  image: z.string().min(1).max(1024).nullable().optional(),
  spec: ContainerSpecInputSchema.optional(),
  lifecycle: ContainerLifecycleInputSchema.optional(),
  shareMode: ContainerShareModeSchema.optional(),
  parentId: EntityIdSchema.nullable().optional(),
  templateId: EntityIdSchema.nullable().optional(),
  projectId: EntityIdSchema.nullable().optional(),
  confirmUntrusted: z.literal(true).optional(),
  start: z.boolean().optional(),
}).strict() as z.ZodType<ContainersCreateInput>;

const TIMEOUT_MS_MIN = 1000;
const TIMEOUT_MS_MAX = 600000;

export const ContainersLifecycleInputSchema: z.ZodType<ContainersLifecycleInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  timeoutMs: z.number().int().min(TIMEOUT_MS_MIN).max(TIMEOUT_MS_MAX).optional(),
}).strict() as z.ZodType<ContainersLifecycleInput>;

export const ContainersDestroyInputSchema: z.ZodType<ContainersDestroyInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  timeoutMs: z.number().int().min(TIMEOUT_MS_MIN).max(TIMEOUT_MS_MAX).optional(),
  force: z.boolean().optional(),
  keepSnapshot: z.boolean().optional(),
}).strict() as z.ZodType<ContainersDestroyInput>;

export const ContainersUpdateInputSchema: z.ZodType<ContainersUpdateInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  title: z.string().min(1).max(512).optional(),
  lifecycle: ContainerLifecycleInputSchema.optional(),
  shareMode: ContainerShareModeSchema.optional(),
  labels: z.record(z.string(), z.string().max(1024)).optional(),
}).strict() as z.ZodType<ContainersUpdateInput>;

export const ContainersPolicySetInputSchema: z.ZodType<ContainersPolicySetInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  network: ContainerNetworkPolicySchema,
}).strict() as z.ZodType<ContainersPolicySetInput>;

export const ContainersRunInputSchema: z.ZodType<ContainersRunInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  argv: z.array(z.string()).min(1).max(256),
  cwd: z.string().min(1).max(4096).optional(),
  env: ContainerEnvSchema.optional(),
  stdin: z.string().max(1048576).optional(),
  timeoutMs: z.number().int().min(TIMEOUT_MS_MIN).max(TIMEOUT_MS_MAX).optional(),
  user: z.string().min(1).max(255).optional(),
}).strict() as z.ZodType<ContainersRunInput>;

export const ContainersTerminalStartInputSchema: z.ZodType<ContainersTerminalStartInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  title: z.string().min(1).max(512).optional(),
  cwd: z.string().min(1).max(4096).optional(),
  cols: z.number().int().min(1).max(1000).optional(),
  rows: z.number().int().min(1).max(1000).optional(),
}).strict() as z.ZodType<ContainersTerminalStartInput>;

export const ContainersAttachInputSchema: z.ZodType<ContainersAttachInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  surface: z.enum(['screen', 'browser', 'adb', 'docker']),
  mode: z.enum(['view', 'drive']),
}).strict() as z.ZodType<ContainersAttachInput>;

export const ContainersComputerInputSchema: z.ZodType<ContainersComputerInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  action: z.enum(['screenshot', 'click', 'double_click', 'right_click', 'move',
    'drag', 'type', 'key', 'scroll', 'wait', 'goto', 'text']),
  x: z.number().optional(),
  y: z.number().optional(),
  to: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  text: z.string().max(65536).optional(),
  keys: z.string().max(256).optional(),
  dx: z.number().optional(),
  dy: z.number().optional(),
  ms: z.number().int().min(0).max(60000).optional(),
  url: z.string().min(1).max(4096).optional(),
  screenshot: z.boolean().optional(),
  keep: z.boolean().optional(),
  scale: z.number().min(0.25).max(1).optional(),
}).strict() as z.ZodType<ContainersComputerInput>;

export const ContainersBrowserEndpointInputSchema: z.ZodType<ContainersBrowserEndpointInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  ttlSeconds: z.number().int().min(1).max(3600).optional(),
}).strict() as z.ZodType<ContainersBrowserEndpointInput>;

export const ContainersExposeInputSchema: z.ZodType<ContainersExposeInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  port: z.number().int().min(1).max(65535),
  share: ContainerPortShareSchema.optional(),
}).strict() as z.ZodType<ContainersExposeInput>;

export const ContainersUnexposeInputSchema: z.ZodType<ContainersUnexposeInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  port: z.number().int().min(1).max(65535),
}).strict() as z.ZodType<ContainersUnexposeInput>;

export const ContainersSnapshotInputSchema: z.ZodType<ContainersSnapshotInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  name: z.string().min(1).max(255).optional(),
  makeTemplate: z.boolean().optional(),
}).strict() as z.ZodType<ContainersSnapshotInput>;

export const ContainersForkInputSchema: z.ZodType<ContainersForkInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  title: z.string().min(1).max(512).optional(),
  lifecycle: ContainerLifecycleInputSchema.optional(),
  spec: ContainerSpecInputSchema.optional(),
}).strict() as z.ZodType<ContainersForkInput>;

export const ContainersPoolsSetInputSchema: z.ZodType<ContainersPoolsSetInput> = z.object({
  ...commandContextShape,
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  warm: z.number().int().min(0).max(8),
}).strict() as z.ZodType<ContainersPoolsSetInput>;

export const ContainersProvidersListResultSchema: z.ZodType<ContainersProvidersListResult> = z.object({
  nodeId: z.string().min(1),
  providers: z.array(ContainerProviderDescriptorSchema),
  images: z.array(z.object({
    profile: ContainerProfileSchema,
    ref: z.string().min(1),
    digest: z.string().min(1).nullable(),
    cached: z.boolean(),
  }).strict()),
  caps: z.object({
    containers: z.number().int().nonnegative(),
    live: z.number().int().nonnegative(),
  }).strict(),
}).strict();

export const ContainersRunResultSchema: z.ZodType<ContainersRunResult> = z.object({
  exitCode: z.number().int().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  truncated: z.boolean(),
  durationMs: z.number().nonnegative(),
  timedOut: z.boolean(),
}).strict();

export const ContainersTerminalStartResultSchema: z.ZodType<ContainersTerminalStartResult> = z.object({
  workSessionId: EntityIdSchema,
  containerId: EntityIdSchema,
}).strict();

export const SurfaceAttachGrantSchema: z.ZodType<SurfaceAttachGrant> = z.object({
  containerId: EntityIdSchema,
  surface: ContainerSurfaceKindSchema,
  encoding: z.enum(['rfb', 'frames', 'cdp', 'adb', 'docker']),
  url: z.string().min(1),
  protocol: z.literal('ws'),
  mode: z.enum(['view', 'drive']),
  token: z.string().min(1),
  expiresAt: z.string().min(1),
  geometry: z.object({ w: z.number(), h: z.number(), dpr: z.number() }).strict().optional(),
}).strict();

export const ContainersLogsResultSchema: z.ZodType<ContainersLogsResult> = z.object({
  containerId: EntityIdSchema,
  lines: z.array(z.object({
    ts: z.string().min(1),
    stream: z.enum(['stdout', 'stderr']),
    text: z.string(),
  }).strict()),
  truncated: z.boolean(),
}).strict();

export function envelopeOf<T>(data: z.ZodType<T>) {
  return z.object({ data, requestId: z.string() }).strict();
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLES (spec v8 §8.1). The document, references and warnings. Per-key value
// grammar is NOT zod: it is `validateStyleVar` in style-registry.ts, because
// an invalid value is a warning that keeps the foundation's value, never a 400
// (§1.5 step 4), and the registry drives it per key.
// ─────────────────────────────────────────────────────────────────────────────

const BuiltinStyleIdSchema = z
  .string()
  .regex(/^builtin:[a-z0-9-]{1,64}$/) as unknown as z.ZodType<BuiltinStyleId>;

export const StyleRefSchema: z.ZodType<StyleRef> = z
  .string()
  .refine((v) => parseStyleRef(v) !== null, { message: 'expected builtin:<slug>, personal:<uuid> or space:<uuid>' })
  .transform((v) => formatStyleRef(parseStyleRef(v)!)) as unknown as z.ZodType<StyleRef>;

/* Input may omit `css` (spec §8.1 `css?`); the parsed document always has it
   (null when absent), which is the shape every caller handles. */
export const StyleDocSchema: z.ZodType<StyleDoc, z.ZodTypeDef, unknown> = z
  .object({
    schemaVersion: z.literal(STYLE_SCHEMA_VERSION),
    /* Only a SHIPPED built-in: a foundation naming a user style would make the
       resolver a graph walk with cycles, and a stranger's edit would reach
       into your style. */
    foundation: BuiltinStyleIdSchema.refine((id) => id in BUILTIN_STYLES, { message: 'unknown built-in style' }),
    /* Keys are grammar-checked only; unknown-but-well-formed keys are dropped
       with a warning by resolve, not rejected (§8.1), so a document written
       against a newer registry still loads. */
    vars: z
      .record(z.string().regex(/^--pn-[a-z0-9-]{1,64}$/), z.string().max(STYLE_MAX_VAR_LENGTH))
      .refine((v) => Object.keys(v).length <= STYLE_MAX_VARS, { message: `at most ${STYLE_MAX_VARS} vars` }),
    css: z.string().max(STYLE_MAX_CSS_BYTES).nullable().default(null),
  })
  .strict()
  .refine((d) => new TextEncoder().encode(JSON.stringify(d)).length <= STYLE_MAX_DOC_BYTES, {
    message: `document is larger than ${STYLE_MAX_DOC_BYTES} bytes`,
  });

export const StyleWarningSchema: z.ZodType<StyleWarning> = z
  .object({
    code: z.enum(['unknown-key', 'invalid-value', 'clamped', 'low-contrast', 'css-dropped']),
    key: z.string().nullable(),
    message: z.string(),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict();

/* A token table is an open map keyed by custom property name; the registry
   and the parity test guard its contents, so only the key grammar is here. */
const StyleTokenTableSchema = z.record(
  z.string().regex(/^--pn-[a-z0-9-]+$/),
  z.string(),
) as unknown as z.ZodType<StyleTokenTable>;

export const BuiltinStyleSchema: z.ZodType<BuiltinStyle> = z
  .object({
    id: BuiltinStyleIdSchema,
    title: z.string().min(1).max(120),
    builtinRevision: z.number().int().positive(),
    darkSibling: BuiltinStyleIdSchema,
    tokens: StyleTokenTableSchema,
  })
  .strict();

// ─────────────────────────────────────────────────────────────────────────────
// STYLES — operation inputs (styles spec 01a0fc22 v8 §4, §8.1). The document's
// per-key grammar and the css sanitiser are the resolver's job (one
// implementation for server, CLI and UI); these schemas pin only the wire
// shape and the hard caps the database also enforces.
// ─────────────────────────────────────────────────────────────────────────────

/** `builtin:<slug>`, `personal:<uuid>` or `space:<uuid>`. */
export const StyleRefStringSchema = z.string().regex(
  /^(builtin:[a-z0-9-]{1,64}|(personal|space):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  'a style reference is builtin:<slug>, personal:<uuid> or space:<uuid>',
);

/** A ref a space DEFAULT may hold: never a personal style (invisible to others). */
export const SpaceStyleDefaultRefSchema = z.string().regex(
  /^(builtin:[a-z0-9-]{1,64}|space:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  'a space default is builtin:<slug> or space:<uuid> (a personal style is invisible to other members)',
);

const StyleVarKeySchema = z.string().regex(/^--pn-[a-z0-9-]{1,64}$/);
const StyleVarValueSchema = z.string().max(512);
const StyleTitleSchema = z.string().refine((v) => v.trim().length >= 1 && v.trim().length <= 200,
  'title must be 1..200 characters after trimming');
const StyleDescriptionSchema = z.string().max(2000).nullable();
const StyleTagsSchema = z.array(z.string().min(1).max(32)).max(16);
const StyleCssSchema = z.string().max(16 * 1024).nullable();
const StyleFoundationSchema = z.string().regex(/^builtin:[a-z0-9-]{1,64}$/);

function maxKeys<T extends z.ZodTypeAny>(schema: T, max: number) {
  return schema.refine((v: Record<string, unknown>) => Object.keys(v).length <= max,
    `at most ${max} variables`);
}

export const PersonalStyleCreateInputSchema: z.ZodType<PersonalStyleCreateInput> = z.object({
  clientMutationId: z.string().min(1),
  title: StyleTitleSchema.optional(),
  description: StyleDescriptionSchema.optional(),
  foundation: StyleFoundationSchema.optional(),
  vars: maxKeys(z.record(StyleVarKeySchema, StyleVarValueSchema), 200).optional(),
  css: StyleCssSchema.optional(),
  tags: StyleTagsSchema.optional(),
  from: StyleRefStringSchema.optional(),
}).strict().refine((v) => v.from !== undefined || (v.title !== undefined && v.foundation !== undefined),
  'title and foundation are required unless `from` names a style to copy');

export const PersonalStyleUpdateInputSchema: z.ZodType<PersonalStyleUpdateInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  title: StyleTitleSchema.optional(),
  description: StyleDescriptionSchema.optional(),
  foundation: StyleFoundationSchema.optional(),
  vars: maxKeys(z.record(StyleVarKeySchema, StyleVarValueSchema.nullable()), 200).optional(),
  varsReplace: maxKeys(z.record(StyleVarKeySchema, StyleVarValueSchema), 200).optional(),
  css: StyleCssSchema.optional(),
  tags: StyleTagsSchema.optional(),
}).strict().refine((v) => !(v.vars !== undefined && v.varsReplace !== undefined),
  '`vars` (merge patch) and `varsReplace` are mutually exclusive');

export const PersonalStyleDeleteInputSchema: z.ZodType<PersonalStyleDeleteInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive().optional(),
}).strict();

export const StylePushInputSchema: z.ZodType<StylePushInput> = z.object({
  clientMutationId: z.string().min(1),
  personalStyleId: z.string().uuid(),
  spaceId: z.string().uuid(),
  targetStyleId: z.string().uuid().optional(),
  expectedVersion: z.number().int().positive().optional(),
  title: StyleTitleSchema.optional(),
  actorId: z.string().uuid().optional(),
}).strict();

export const StylePullInputSchema: z.ZodType<StylePullInput> = z.object({
  clientMutationId: z.string().min(1),
  title: StyleTitleSchema.optional(),
}).strict();

export const StyleRemoveInputSchema: z.ZodType<StyleRemoveInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedVersion: z.number().int().positive().optional(),
  actorId: z.string().uuid().optional(),
}).strict();

export const StylesResolveInputSchema: z.ZodType<StylesResolveInput> = z.object({
  doc: StoredStyleDocSchema,
}).strict();

export const StylePrefsSetInputSchema: z.ZodType<StylePrefsSetInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedRevision: z.number().int().nonnegative().optional(),
  currentStyle: StyleRefStringSchema.optional(),
  darkStyle: StyleRefStringSchema.nullable().optional(),
  followOs: z.boolean().optional(),
  trustedCss: z.object({
    add: z.array(z.string().uuid()).max(100).optional(),
    remove: z.array(z.string().uuid()).max(100).optional(),
  }).strict().optional(),
}).strict();

export const SpaceStyleDefaultSetInputSchema: z.ZodType<SpaceStyleDefaultSetInput> = z.object({
  clientMutationId: z.string().min(1),
  expectedRevision: z.number().int().nonnegative().optional(),
  defaultStyle: SpaceStyleDefaultRefSchema,
}).strict();
