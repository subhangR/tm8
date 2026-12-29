/**
 * `src/domain/` — THE KIND REGISTRY, the spine (LLD §2).
 *
 * This barrel is the ONLY entry point. Consumers (panels, collections, views,
 * shell, routes, stores) import from here and branch on nothing: L2 says a
 * per-kind behavior with no registry field is a spec defect, never an inline
 * `kind === …`. The kind string literals live in this directory and in
 * `src/fixtures/` — nowhere else (§15.2 CI rule).
 */

export type {
  ActionAvailability,
  ActionContext,
  ActionDef,
  ActionDispatch,
  ActionIntent,
  ActionRef,
  AssignControl,
  AttachPaletteRow,
  BodyArchetype,
  CardFieldRef,
  CardSpec,
  ChipSpec,
  CollectionMode,
  ContentBlockKind,
  ContentBlockRef,
  CustomKindFallback,
  DateControl,
  EditFieldSpec,
  FilterOption,
  FilterSpec,
  GroupByKey,
  Hash,
  IconRef,
  KindConfig,
  SettingsHome,
  StatusCategoryTab,
  ListConfig,
  ListPageState,
  ListRowFacts,
  ListSection,
  LiveTreatment,
  MembershipListControl,
  ManagedFact,
  ManagedPanelSpec,
  ManagedRead,
  ManagedSource,
  ManagedVerb,
  PanelConfig,
  PulseBinding,
  QueryFilter,
  RouteStrategy,
  SetStateOutcome,
  SortKey,
  SortSpec,
  StateControl,
  StateOption,
  StatusPillSpec,
  StatusSource,
  TileBadgeSource,
  TileBadgeSpec,
  TileSignalSpec,
  ValueControl,
  ValueOption,
} from './types';

export {
  CUSTOM_KIND_FALLBACK,
  VIEWER_ACTOR,
  countLabel,
  customKindSlug,
  needsViewer,
} from './types';

export {
  ALL_MODES,
  RESERVED_SLUGS,
  allKinds,
  collectionKinds,
  customKindsVersion,
  getKind,
  isReservedSlug,
  kindBySlug,
  kindOfSlug,
  registerCustomKinds,
  slugOfKind,
  subscribeCustomKinds,
} from './registry';

export { KIND_ART, SURFACE_ART, SURFACE_LABEL, VIEW_ART, type KindArt } from './kind-art';
export { CRAFT_KIND, craftContentOf, craftStateOf, type CraftContent, type CraftKind, type CraftPage, type CraftState } from './craft';
/** @deprecated `design` is `craft` since migration 322; use the Craft names above. */
export { DESIGN_KIND, designContentOf, designStateOf, type DesignContent, type DesignKind, type DesignPage, type DesignState } from './design';
export { KindIcon } from './KindIcon';
export { actionGlyph } from './actionGlyph';
export {
  TILE_LINK_GROUPS,
  hasTileLinkCounts,
  tileLinkCountsOf,
  type TileLinkCount,
  type TileLinkGroup,
} from './tile-counts';

export {
  PROCESS_CONTROL,
  REASONS,
  SHARING_CONTROL,
  allActions,
  deferredActions,
  hasEnded,
  processControlFor,
  resolveAction,
  sessionControlsFor,
  sharingControlFor,
  sessionSharingOf,
  type SessionSharing,
} from './actions';

export {
  PREDATES_MERGE_DOOR,
  mergeRefusalOf,
  mergeRefusalText,
  type MergeRefusal,
} from './pr-merge';

export { actorName, actorPresentation, LEFT_SUFFIX, type ActorPresentation } from './actors';

export { needsAttentionOf, toRowFacts } from './needs-attention';

/* How an agent stands: its state, its word, line 2, verbs and grouping, from
   one pure module over the outcome of its work and its process (Spec D1). */
export {
  AGENT_PRESS_WORD,
  BROKEN_NEEDS_YOU_DAYS,
  STATE_TONE,
  atWords,
  startedAgainAt,
  accountNameOf,
  agentListOf,
  limitEndWords,
  limitIsOver,
  RUNNING_GRACE_MS,
  SESSION_TABS,
  SESSION_TAB_FILTERS,
  SESSION_TAB_LABEL,
  activeClaims,
  blockingClaims,
  capRefusalHint,
  claimTally,
  offeredCountOf,
  claimsFromEdges,
  crossTabBreadcrumb,
  endedPhraseOf,
  groupSessionRows,
  interruptedGroupOf,
  isProcessRecordedLive,
  isReadyToComplete,
  isSessionState,
  sessionCategoryOf,
  sessionHeadline,
  sessionLineTwo,
  sessionNeedsAttentionOf,
  sessionOutcomeOf,
  sessionRecordOf,
  sessionRowWord,
  sessionTabOf,
  sessionVerbsOf,
  shortWordOf,
  withGrace,
} from './session-outcome';
export { LAUNCHERS_PER_READ, launchedByOf, launchedRowsFilter, treeParentOf } from './launched-by';
export { tileChildCount } from './tile-children';
export type {
  AgentListId,
  AgentPress,
  AgentState,
  GroupBulk,
  InterruptedGroup,
  SessionCase,
  SessionClaim,
  SessionDot,
  SessionIcon,
  SessionOutcome,
  SessionRecord,
  SessionRowGroup,
  SessionTab,
  SessionTone,
  SessionVerb,
  SessionWord,
  SessionWordContext,
} from './session-outcome';

export {
  AGENT_TOOLS,
  LAUNCH_MODES,
  SCRATCH_OPTION,
  UNTRUSTED_REASON,
  ADDITIONAL_PROJECTS_UNAVAILABLE_REASON,
  PROFILE_PINNED_CAPTION,
  PROFILE_STATUS_REASON,
  profileRefusal,
  profileSelectable,
  resolveProfileChain,
  agentTool,
  buildSpawnInput,
  canLaunch,
  defaultConfigFor,
  defaultLaunchTarget,
  describeCapacity,
  describeLaunchManifest,
  launchConnectorFacts,
  launchHarnessFacts,
  LAUNCH_CONTEXT_ROLE_LABEL,
  LAUNCH_CONTEXT_SOURCE_LABEL,
  launchContextFacts,
  launchCredentialFacts,
  launchSpaceCredentialIds,
  LAUNCH_SOURCE_WORD,
  describeTeammateLoad,
  describeProfile,
  modelsFor,
  newLaunchMutationId,
  pluginFactsOf,
  routePluginPick,
  type LaunchPluginFacts,
  type LaunchPluginSkills,
  type LoadInstalledPlugins,
  EDGES_NOT_HYDRATED_REASON,
  ACCESS_MODE_CYCLE,
  accessModeLabel,
  describeAccessMode,
  nextAccessMode,
  AGENT_CREDENTIAL_PROVIDER,
  CREDENTIAL_PROVIDER_LABEL,
  EFFORT_LABELS,
  effortChoiceLabel,
  effortLabel,
  teammateLaunchModel,
  ULTRA_COST,
} from './launch';
export type {
  AgentToolDef,
  LaunchAccessMode,
  LaunchCredentialSource,
  LaunchCapacity,
  LaunchConfig,
  LaunchMode,
  LaunchModeDef,
  LaunchProjectOption,
  LaunchRefusal,
  LaunchTarget,
  ManifestDescription,
  ManifestFact,
  ModelDef,
  ProfileChainStep,
  ProfileResolution,
  LaunchProfileOption,
  TeammateLaunchState,
} from './launch';

export { placeholderNameFor, slugifyTitle, titleNormalizerFor } from './title-grammar';

/** W4 — per-type status vocabularies (132): the one client-side statement of the rule. */
export {
  STRUCTURAL_STATUSES,
  WORKFLOW_AXIS,
  offWorkflowType,
  workflowRefusalText,
  workflowTypeOf,
  workflowVocabularyOf,
} from './workflows';

export {
  SHIPPED_DEFAULT_MENU,
  SHIPPED_DEFAULT_MENU_REVISION,
  isMenuEligibleKind,
  menuKindRefs,
  unrenderableKindRefs,
} from './menu';

/** The merged Home page's rail/presence kinds — registry-adjacent data (D18). */
export { HOME_PRESENCE_KIND, HOME_RAIL_KINDS } from './home-page';
export { CATEGORY_DEFAULT_STATUS } from './status-categories';
export {
  CHATS_ROOT,
  CHATS_ROOT_LIST_KIND,
  DEFAULT_HOME_KIND,
  DEFAULT_HOME_RAIL_PINS,
  HOME_QUICK_BIRTH_KINDS,
  LEGACY_HOME_TAB_KINDS,
  homeColumnRoot,
  homeQuickBirthKinds,
  homeRailGroups,
  homeRailPinnedKinds,
  homeRootKinds,
  isHomeRootKind,
  type HomeRailGroup,
  type HomeRoot,
} from './home-rail';
export { DRAWER_TREE_KINDS, drawerTreeKinds, isDrawerChatKind } from './drawer-trees';

/* The words every screen uses, and the places: the bar, More, and the door of each screen (28 December 2026). */
export { AGENT_STATE_WORDS, AGENT_TYPE, TASK_GROUP_WORDS, TASK_STATE_WORDS, taskStateWord, WORDS, WORD_TABLE, oldNamesOf, retiredWordsIn, typeWords } from './words';
export { idsIn, plainName, plainSentence } from './plain-names';
export type { ShownState, StateTone, TypeWords, WordRow } from './words';
export { AGENT_LIST_NAME, BAR_TYPES, TASK_TYPE, MORE_SCREENS, PHONE_BAR_TYPES, PHONE_INSTEAD, PHONE_NEW_TYPES, SCREEN_DOORS, barTypes, isAgentType, moreTypes, placeName } from './places';
export type { Door, PlaceScreen, ScreenDoor, TypeGroup } from './places';

/**
 * The MenuTarget <-> NavView mapping. Exported from the barrel because the
 * shell composes from `domain/`, and this is the one place the two navigation
 * vocabularies are joined.
 */
export { CHANNEL_KIND, VIEW_REF_ROUTE, landingOfRoute, navViewOfName, routeViewOf } from './nav-targets';
export type { Landing } from './nav-targets';

/* SC-5: the launch picker's credential source options (D4/D5/D6a/D10). */
export {
  disabledSourcesNote,
  githubAuthorshipLine,
  isSpaceCredentialProvider,
  launchSourceOptions,
  launchableSpaceCredentials,
  parseLaunchSourceChoice,
  sourcePolicyReason,
} from './launch-sources';
export type { LaunchSourceChoice, LaunchSourceOption, LaunchSourceOptionsInput } from './launch-sources';

/* The Connections tab's words: one verb per edge type and direction, read from
   the open entity's side, plus which edges are messages rather than links. */
export { CONVERSATION_KIND, EDGE_VERBS, edgeVerb, edgeVerbBoth, isConversationEdge } from './edge-verbs';
export type { EdgeDirection, EdgeVerb } from './edge-verbs';
export { EDGE_KINDS, relationsOf } from './edge-kinds';
export { EDGE_FAMILIES, EDGE_FAMILY_LABEL, EDGE_FAMILY_ORDER, edgeFamily } from './edge-families';
export type { EdgeFamily } from './edge-families';
export type { EdgeKinds, KindRelation, RelationDirection } from './edge-kinds';
export { GENERIC_ENTITY_COMMANDS, KIND_CLI_VOCABULARY, kindCliVocabulary } from './kind-nouns';
export type { KindCliVocabulary } from './kind-nouns';

/* I9a: the authored selection header — which kinds carry one, and the
   editor's draft ↔ `HeaderTextInput` crossing. */
export {
  EMPTY_HEADER_DRAFT,
  HEADER_GUIDANCE,
  headerAuthorable,
  headerDraftHasText,
  headerDraftOf,
  headerDraftsEqual,
  headerInputOf,
  headerInputOfView,
  headerStaleness,
  parseKeywords,
  staleSentence,
} from './header';
export type { HeaderDraft } from './header';
