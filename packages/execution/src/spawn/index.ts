// @tm8/execution — the spawn block's public surface.
// Credential redaction is exported so the server's header readers (resolveHeaders,
// jevText) redact with the SAME grammar as the manifest and the DB guard (086).
export {
  containsSecretToken,
  redactSecretsDeep,
  redactSecretTokens,
  REDACTION_MARKER,
  SECRET_TOKEN_SOURCE,
  TOKEN_CHAR_CLASS,
} from './secret-redaction.js';
export type { UnmetSetting } from './launch-settings.js';
// Whether the kernel ended something for memory: the server records it as a reason it started again (467).
export { oomKillObserved, readOomKillCount, readOomKillCountAbove } from './oom-witness.js';
export {
  isHostAway,
  SpawnService,
  type AdmitOptions,
  type CredentialContainmentCause,
  type CredentialContainmentResult,
  type SessionLiveCause,
  type SessionHostPort,
  type SessionLiveListener,
  type SpawnServiceOptions,
  type TerminalWait,
} from './SpawnService.js';
export { untilAnswered } from './until-answered.js';
export {
  DEFAULT_AGENT_TOOL,
  DEFAULT_MODEL,
  DEFAULT_PERMISSION_MODE,
  ECHO_AGENT_CMD,
  CODEX_DISABLE_STARTUP_UPDATE_CHECK,
  CODEX_LOOPBACK_CONFIG_OVERRIDES,
  CODEX_LOOPBACK_HOSTS,
  agentToolForModel,
  buildAgentCommand,
  buildCodexArgs,
  connectorBridgeConfig,
  codexLoopbackConfigArgs,
  codexUpdateCheckConfigArgs,
  applyGitHubCredentialEnv,
  composeEnv,
  composeManifest,
  asPermissionMode,
  memberLaunchPreferences,
  echoAgentPath,
  resolveLaunchConfig,
  resolveCommandNetworkPolicy,
  spawnLaunchFacts,
  resolveWorkdir,
  shellQuote,
  withAgentResume,
  type ComposeManifestInput,
  type ResolvedLaunchConfig,
} from './manifest.js';
export {
  HARNESS_SURFACES,
  LANE_BUNDLED_SKILLS_OFF,
  LANE_SKILLS_ALWAYS_ON,
  MINIMAL_MCP_CONFIG,
  asHarnessSurface,
  asReadHints,
  claudePluginConfigDir,
  harnessSurfaceEnv,
  pluginSkillIds,
  readConfigHomeSkills,
  readInstalledClaudePlugins,
  readHintHookPath,
  type HarnessSurface,
} from './harness-surface.js';
export {
  assertCodexNetworkFeatureList,
  assertCodexNetworkRuntimeVersion,
  MINIMUM_CODEX_LOOPBACK_PROXY_VERSION,
  preflightCodexNetworkPolicy,
  type CodexNetworkPreflight,
} from './codex-network-preflight.js';
export {
  resolveSkills,
  skillIdentityKey,
  splitSelectionSkillCollisions,
  splitTaskSkillCollisions,
  type ResolvedSkillRow,
  type SkillResolution,
} from './skills.js';
export {
  extractCodexRolloutIdentity,
  resolveCodexNativeSessionId,
  resolveCodexRollout,
  type CodexRollout,
  type CodexRolloutIdentity,
} from './native-session.js';
export {
  AGENT_CREDENTIAL_CONFIG_DIR_VAR,
  AGENT_CREDENTIAL_SUPPRESSED_ENV_KEYS,
  AGENT_TOOL_CREDENTIAL_PROVIDER,
  agentCredentialEnv,
  agentCredentialProviderFor,
  agentCredentialXdgConfigHome,
  type AgentCredentialHome,
  type AgentCredentialHomePort,
  type AgentCredentialProvider,
} from './agent-credentials.js';
// Review F03: the ONE structural fact the server's vault gate reads to decide whether
// TM8_VAULT_MODE=production may boot — do agent sessions run as a separate host uid?
export {
  AGENT_LAUNCHER_KNOB,
  AGENT_RUN_AS_KNOB,
  AGENT_SUDO_KNOB,
  DEFAULT_AGENT_LAUNCHER,
  DEFAULT_AGENT_SUDO,
  RESTORED_ENV_NAMES,
  agentIsolationFact,
  agentLaunchArgv,
  agentLauncherPath,
  agentSudoPath,
  agentUidForSession,
  agentWorkdirRefusal,
  parseAgentRunAs,
  resolveAgentIsolation,
  systemAgentIsolationHost,
  verifyAgentIsolation,
  type AgentIsolation,
  type AgentIsolationFact,
  type AgentIsolationHost,
  type AgentIsolationProbe,
  type AgentLaunchArgv,
  type AgentRunAs,
  type AgentRunAsPlan,
} from './agent-isolation.js';
export { emptySweep, SpawnError } from './types.js';
export { DISPATCHER_ROSTER_READ_MAX, TOOL_INDEX_FETCH, TOOL_INDEX_READ_MAX } from './context-index.js';
export {
  codexMcpHomesRoot,
  codexMcpSessionDir,
  scrubCodexMcpHome,
  sweepCodexMcpHomeSecrets,
} from './mcp-home.js';
export {
  codexHomeReclaimReason,
  manifestReclaimReason,
  reclaimSessionArtifacts,
  spaceHomeReclaimReason,
  type CodexHomeReclaimReason,
  type ManifestReclaimReason,
  type SessionArtifact,
  type SessionArtifactReclaimReason,
  type SessionArtifactReclaimReport,
  type SessionHomeFacts,
  type SessionHomeOwnerFacts,
  type SessionHomeRetention,
  type SpaceHomeReclaimReason,
} from './session-artifact-reclaim.js';
export {
  materializeSpaceApiKeyHome,
  scrubSpaceSessionSecrets,
  spaceSessionHomeDir,
  spaceSessionsRoot,
  sweepSpaceSessionSecrets,
} from './space-credential-session-home.js';
export {
  resolveSessionCredentials,
  type CredentialResolutionDeps,
  type CredentialResolutionInput,
  type ResolvedSessionCredentials,
} from './credential-resolution.js';
export { SpawnPhaseTimer, type SpawnTimings } from './spawn-timings.js';
export {
  branchNameFor,
  materializeWorktree,
  provisionWorktree,
  reserveWorktree,
  type ProvisionedWorktree,
  type ProvisionWorktreeParams,
  type ReservedWorktree,
} from './worktree-provisioning.js';
export {
  reconcileNodeWorktrees,
  type ReconcileParams,
  type WorktreeQuarantine,
  type WorktreeReconcileReport,
  type WorktreeRepair,
} from './worktree-reconcile.js';
export type {
  AgentMode,
  ComeBack,
  CommandNetworkPolicy,
  CreateWorkSessionInput,
  CreateWorkSessionResult,
  GraphAuth,
  GraphPort,
  KeptLaunch,
  GitHubCredential,
  GitHubCredentialPort,
  SpaceCredentialGrant,
  SpaceCredentialPolicies,
  SpaceCredentialPort,
  SpaceCredentialProvider,
  SpaceCredentialRead,
  SpaceCredentialPick,
  SpaceCredentialRefusalReason,
  SpaceCredentialRepoint,
  LoadSpawnContextInput,
  ContextDrop,
  ContextEntryRecord,
  ContextGroupAudit,
  ContextGroupName,
  ContextVia,
  DispatcherRoster,
  SpaceTools,
  LaunchHarnessRecord,
  ManifestContext,
  ManifestSkillContext,
  SpawnContextAudit,
  PermissionMode,
  ProjectContext,
  ResolvedInteractionProfileContext,
  InteractionProfilePinContext,
  RecordCommandInput,
  ResumeRequest,
  ResumeWorkSessionResult,
  SessionLaunchPosture,
  ShellSessionContext,
  ShellSessionRequest,
  ShellSessionResult,
  StartShellSessionResult,
  SpawnContext,
  SpawnRequest,
  SpawnResult,
  SpawnAdmission,
  SpawnBootOutcome,
  AdmittedSpawn,
  BootProgressPhase,
  TaskContext,
  TeamMemberContext,
  Tm8Manifest,
  CredentialBindingLaunch,
  TransitionInput,
  WorkdirMode,
  WorkSessionResumeInfo,
  WorkSessionStatus,
  WorktreeAllocationRow,
  WorktreeAllocationState,
  NodeEndingSweepReport,
  NodeEndedKind,
  NodeSessionEnding,
  SessionUsageFacts,
  BridgeOrigin,
  SpawnServerFacts,
} from './types.js';

export { computeEffectiveSkills, type EffectiveSkillsInput } from './effective-skills.js';
// The `<context_index>` entry builders and the profile readers, shared with
// Ask Jev's `promptBytes` (design 01a0d348 §10 Q5.8) so the launch sheet
// measures what spawn renders.
export {
  contextBudgetsFrom,
  contextFloorsFrom,
  collapsedMemoryEntry,
  contextHeaderIds,
  contextIndexCandidates,
  contextIndexSwitch,
  fitLaunchContextIndex,
  indexDroppedOf,
  launchTaskSnapshots,
  referenceIndexEntry,
  applyDispatcherTeammates,
  rosterEntry,
  skillIndexEntry,
  toolIndexEntry,
  type ContextIndexSource,
  type LaunchIndexFitInput,
} from './context-index.js';

export { resolveMemberCredentialHome } from './member-credential-home.js';
export { resolveAgentBinary, withAgentBinDirs } from './manifest.js';
export {
  asClaudeConnectorChoice,
  claudeConnectorSettings,
  claudeConnectorsUnavailable,
  CLAUDE_CONNECTOR_NAME_PREFIX,
  CLAUDE_CONNECTORS_UNAVAILABLE_WORDS,
  isConnectorPick,
  pluginServersAt,
  widerAllowlist,
} from './claude-connectors.js';
export type { ClaudeConnectorChoice, ClaudeConnectorPick, ClaudeConnectorsUnavailable } from './claude-connectors.js';
export { applyAgentCredentialEnv } from './agent-credential-injection.js';
