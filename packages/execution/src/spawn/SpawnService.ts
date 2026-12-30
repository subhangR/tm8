import { prepareGeneralBrowserSurface, type GeneralBrowserLaunchProvider } from './general-browser.js';
import {
  codexMcpHomeFor,
  isolateAntigravityMcpHome,
  isolateCodexMcpHome,
  scrubCodexMcpHome,
  sessionManifestPath,
  sweepCodexMcpHomeSecrets,
} from './mcp-home.js';
import {
  reclaimSessionArtifacts,
  type SessionArtifact,
  type SessionHomeRetention,
} from './session-artifact-reclaim.js';
// @tm8/execution — SpawnService: the G1A loop's engine.
//
// Owns the four verbs the loop is made of — spawn, prompt, terminate, and the
// PTY-exit transition — and nothing else. It has no database driver, no HTTP
// knowledge and no contract types: the graph arrives as `GraphPort`, the
// terminal as `PtyHostService`, and both are swappable in tests. The whole
// point is that the PTY assertions can run with no Postgres at all.

import { randomUUID } from 'node:crypto';
import { access, chmod, lstat, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { NODE_BOOT_ID, type PtyHostService } from '../pty/PtyHostService.js';
import type {
  PromptSettlementResult,
  PromptSettlementWaiter,
} from '../pty/PromptSettlementWaiter.js';
import type { Logger, PtyActivity, PtyExitInfo, PtyKillOutcome, PtySessionStatus } from '../pty/types.js';
import {
  BudgetExceededError,
  BYTE_BUDGETS,
  cameBackInjection,
  composePrompt,
  dispatchRequestInjection,
  primaryContextBudgetV2,
  PROMPT_VERSION_V2,
  utf8Bytes,
  type PromptEnvelope,
  type PromptRuntime,
  type PromptStoryContext,
  type PromptDesignContext,
} from '@tm8/prompt';

import { oomKillObserved, readOomKillCount } from './oom-witness.js';
import {
  completeClaudeOnboarding,
  resolveClaudeTrustRoot,
  trustClaudeWorkspace,
  trustCodexWorkspace,
} from './workspace-trust.js';
import {
  decideTrustWatchdog,
  readTrustDialog,
  TRUST_CONFIRM_KEYS,
  TRUST_PROMPT_UNANSWERED,
  TRUST_SELECT_YES_KEYS,
} from './trust-watchdog.js';
import {
  preflightCodexNetworkPolicy,
  type CodexNetworkPreflight,
} from './codex-network-preflight.js';
import {
  AGENT_ONBOARDING_SCREEN,
  NodeAgentLoginGate,
  nodeAgentLoginProvider,
  ONBOARDING_FAIL_READS,
  ONBOARDING_GRACE_MS,
  readClaudeOnboarding,
  type NodeAgentLoginProbe,
} from './node-agent-login.js';
import {
  agentMcpBridgeConfig,
  buildAgentCommand,
  directApiSessionProvider,
  childLaunchPosture,
  composeEnv,
  composeManifest,
  credentialBindingLaunch,
  resolveAgentBinary,
  resolveCommandNetworkPolicy,
  resolveCoordinatorSessionId,
  resolveLaunchConfig,
  spawnLaunchFacts,
  resolveSessionTitle,
  resolveWorkdir,
  supportsPositionalPrompt,
  withAgentPrompt,
  withAgentResume,
  type ResolvedLaunchConfig,
} from './manifest.js';
import { assertAsItWas, assertItsSandbox, heldToItsLogin } from './as-it-was.js';
import { assertSettingsCanBeMet, unmetSetting, type UnmetSetting } from './launch-settings.js';
import { detectCheckoutBranch } from './checkout-branch.js';
import { SpawnPhaseTimer, type SpawnTimings } from './spawn-timings.js';
import {
  claudePluginConfigDir,
  harnessSurfaceEnv,
  asRecordedSkillPlan,
  readConfigHomeSkills,
  readInstalledClaudePlugins,
  readProjectSkillKeys,
  type ConfigHomeSkill,
} from './harness-surface.js';
import { applyDispatcherTeammates, contextHeaderIds, contextIndexForResume, contextIndexSwitch, DISPATCHER_ROSTER_READ_MAX, TOOL_INDEX_READ_MAX, type ContextIndexSource } from './context-index.js';
import { resolveCodexNativeSessionId } from './native-session.js';
import { knownAgentConfigDirs } from '../transcript/agent-config-dirs.js';
import { encodeClaudeProjectDir, locateTranscript } from '../transcript/read-transcript.js';
import { API_SESSION_TRANSCRIPT_ENV } from '../runtime/api-session-transcript.js';
import {
  readSessionUsage,
  type WorkSessionUsage,
  type WorkSessionUsageSource,
} from '../transcript/session-usage.js';
import { probeCodexSandbox, type SandboxAvailability } from './sandbox-probe.js';
import {
  type AgentCredentialHome,
  type AgentCredentialHomePort,
} from './agent-credentials.js';
import { resolveMemberCredentialHome } from './member-credential-home.js';
import {
  asClaudeConnectorChoice,
  claudeConnectorsUnavailable,
  CLAUDE_CONNECTOR_NAME_PREFIX,
  CLAUDE_CONNECTORS_UNAVAILABLE_WORDS,
  pluginServersAt,
  widerAllowlist,
  type ClaudeConnectorsUnavailable,
} from './claude-connectors.js';
import { ANTIGRAVITY_BINARY, ANTIGRAVITY_INSTALL, assertAntigravityLogin } from '../credentials/antigravity.js';
import {
  resolveSessionCredentials,
  type ResolvedSessionCredentials,
} from './credential-resolution.js';
import {
  materializeSpaceApiKeyHome,
  scrubSpaceSessionSecrets,
  sweepSpaceSessionSecrets,
} from './space-credential-session-home.js';
import type { WorktreeManager } from '../worktree/WorktreeManager.js';
import {
  materializeWorktree,
  reserveWorktree,
  type ProvisionedWorktree,
  type ProvisionWorktreeParams,
  type ReservedWorktree,
} from './worktree-provisioning.js';
import { reconcileNodeWorktrees, type WorktreeReconcileReport } from './worktree-reconcile.js';
import {
  ShellSessionLauncher,
  loginShellCommand,
  resolveLoginShell,
} from '../shell/ShellSessionLauncher.js';
import type {
  AdmittedSpawn,
  BootProgressPhase,
  CredentialSource,
  GraphAuth,
  GraphPort,
  GitHubCredential,
  GitHubCredentialPort,
  InteractionProfilePinContext,
  KeptLaunch,
  ResumeRequest,
  SessionLaunchPosture,
  ShellSessionRequest,
  ShellSessionResult,
  SpawnAdmission,
  SpawnBootOutcome,
  SpawnContext,
  SpawnRequest,
  SpawnResult,
  SpawnServerFacts,
  SpaceCredentialPort,
  SpaceCredentialProvider,
  Tm8Manifest,
  NodeEndingSweepReport,
  NodeEndedKind,
  SessionUsageFacts,
  TransitionInput,
  WorkSessionEndedKind,
  WorkSessionStatus,
  WorktreeAllocationRow,
} from './types.js';
import { emptySweep, SpawnError } from './types.js';
import { Folders, type Hands } from '../folders/index.js';
import { refuseForTenant, tenantUsersInUse, type Tenant, type TenantUsers } from '../tenants/index.js';
import { isNo, untilAnswered } from './until-answered.js';
import { ContextBudgetsSchema, SpawnSelectionReasonsSchema, SpawnSelectionSchema, type SpawnSelection } from '@tm8/contract';

/**
 * Why a credential containment killed a session (`containCredentialSession`).
 *   - `space_credential_deleted`: SC-3 — a space credential was deleted.
 *   - `space_credential_made_private`: W10a — its owner made it private, and
 *     this session's launcher is not the owner.
 *   - `space_credential_unshared`: 992 — its owner (or a space admin) withdrew
 *     the share this session's launcher held on a private credential.
 *   - `member_credential_disconnected`: the member Disconnect of their own credential.
 *   - `member_removed`: SC-6 — the launching member was removed or disabled.
 */
export type CredentialContainmentCause =
  | 'space_credential_deleted'
  | 'space_credential_made_private'
  | 'space_credential_unshared'
  | 'member_credential_disconnected'
  | 'member_removed';

/**
 * What a containment kill did. `outcome` is the PTY host's own answer;
 * `recorded` is whether the row's ending was written. `killed` with
 * `recorded: false` is a dead process whose row still reads live — `reason`
 * says why, for the caller's `failures`.
 */
export interface CredentialContainmentResult {
  outcome: PtyKillOutcome;
  recorded: boolean;
  reason?: string;
}

/** The ended reason a failed resume writes (Spec D1 §9 scenario 29). */
export const RESUME_FAILED_PREFIX = 'Failed to resume: ';

/**
 * The ended reason a failed launch writes (404). A launch answered at
 * admission has no HTTP error to show its caller, so the row says why.
 */
export const LAUNCH_FAILED_PREFIX = 'Failed to launch: ';

/**
 * The ending each containment records. `endedReason` is read by a person (one
 * plain sentence, per 171); `error` stays technical. Fixed strings: nothing
 * about the credential — its label, id or secret — is interpolated (I5).
 */
const CREDENTIAL_CONTAINMENT_ENDINGS: Record<
  CredentialContainmentCause,
  { endedReason: string; error: string }
> = {
  space_credential_deleted: {
    endedReason: 'Stopped because the space credential it was running on was deleted.',
    error:
      'credential containment: the space credential this session launched on was deleted — ' +
      'PTY killed, exit code not observed',
  },
  space_credential_made_private: {
    endedReason: 'Stopped because the space credential it was running on was made private by its owner.',
    error:
      'credential containment: the space credential this session launched on was made private — ' +
      'PTY killed, exit code not observed',
  },
  space_credential_unshared: {
    endedReason: 'Stopped because the space credential it was running on is no longer shared with its launcher.',
    error:
      'credential containment: the share of the space credential this session launched on was withdrawn — ' +
      'PTY killed, exit code not observed',
  },
  member_credential_disconnected: {
    endedReason: 'Stopped because the credential it was running on was disconnected.',
    error:
      'credential containment: the member credential this session ran on was disconnected — ' +
      'PTY killed, exit code not observed',
  },
  member_removed: {
    endedReason:
      'Stopped because the member who launched it no longer has access to the space credential it was running on.',
    error:
      'credential containment: the launching member was removed or disabled — ' +
      'PTY killed, exit code not observed',
  },
};

/** Why a session became live: see `SpawnService.onSessionLive`. */
export type SessionLiveCause = 'spawn' | 'resume' | 'running' | 'idle';
export type SessionLiveListener = (sessionId: string, cause: SessionLiveCause) => void | Promise<void>;

/** The session hosts of a server whose agents outlive it (490). */
export interface SessionHostPort {
  /**
   * Why nobody may be judged now, in a sentence, or null. A host does not answer, or what it holds is not taken over yet:
   * whoever seems gone may live there.
   */
  away(): string | null;
  /** Settles when nobody is away. */
  whenBack(): Promise<void>;
  /**
   * Why nobody may be started now, in a sentence, or null. Somebody is away, and a second one of the same agent must never
   * start. Or it is not judged yet who of the former ones is gone, and a new one would be taken for one of them until its
   * program is there.
   */
  mayNotStart(): string | null;
  /**
   * The host that held this session ended, and the session with it: writes that down, and puts an agent on the
   * list of who comes back. False: its row had not begun by then, and is left as it is. To ask again changes nothing.
   * Rejects when the database does not answer.
   */
  endWithHost(sessionId: string, lostAt: string): Promise<boolean>;
  /** Why nobody of this Space may start now, or null. A tenant's Space waits for its own host as well (`TM8_TENANT_USERS`). */
  awayFor?(spaceId: string): string | null;
  /** The hands of a tenant's host, for the door (`Folders`). Null while it is not here. */
  handsOf?(tenant: Tenant): Hands | null;
  /** What a tenant's host said of itself: whom what starts there runs as. Null while it is not here. */
  helloOf?(tenant: Tenant): { user: string; home: string; shell: string; path: string; language: string } | null;
}

export interface SpawnServiceOptions {
  /** Left out where agents end with this process. */
  hosts?: SessionHostPort;
  /** `TM8_TENANT_USERS`: Spaces whose programs run as a system user of their own, in a host of their own. */
  tenants?: TenantUsers | null;
  /** Trusted server composition; absent plus enabled flags fails closed. */
  generalBrowserProvider?: GeneralBrowserLaunchProvider;
  /**
   * Resolves and durably authorizes exact connector references after runtime
   * token mint. It answers with `serverKey` on each selection — the tool prefix
   * the model will read (§4.2) — derived from the definition it resolved, never
   * from the request.
   */
  mcpBindings?: { bind(auth: GraphAuth, input: { sessionId: string; spaceId: string; teamMemberId: string; targetIds?: string[]; mcpSelections?: Array<{serverId: string; credentialId?: string}>; agentToken: string; resume?: boolean; comeBack?: boolean; kept?: boolean }): Promise<Array<{serverId: string; credentialId?: string; serverKey?: string}>> };
  graph: GraphPort;
  pty: PtyHostService;
  /** Where the agent reports back — becomes TM8_BASE_URL. */
  baseUrl: string;
  /** Node data root. Manifests land in `<dataDir>/manifests/`. Default `~/.tm8-dev`. */
  dataDir?: string;
  /** Identifies this node in `work_sessions.node_id`. */
  nodeId?: string | null;
  logger?: Logger;
  /** Injected for tests. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Window in which a child exit makes spawn itself fail. Default 150ms. */
  bootSettlementMs?: number;
  /**
   * How long after a claude-code launch (spawn or resume) the workspace-trust
   * watchdog looks for the trust dialog. Default 120s; 0 disables it.
   */
  trustWatchdogMs?: number;
  /** Screen-read interval of that watchdog. Default 500ms. */
  trustWatchdogPollMs?: number;
  /**
   * Production's closed-loop PTY settlement bridge. When present, a fresh
   * spawn queues its first task through the same verified submit path as every
   * later message and does not acknowledge until that outcome settles.
   * Optional for legacy embedders which constructed their PTY before the
   * callback bridge existed; those retain the argv positional fallback.
   */
  promptSettlement?: Pick<PromptSettlementWaiter, 'awaitOutcome' | 'cancel'>;
  /**
   * Hard ceiling for first-turn settlement. Default 150s.
   *
   * This is a BACKSTOP against a wedged delivery, so it must stay strictly
   * larger than the closed loop's own worst case — a ceiling tighter than the
   * work it bounds fails sessions that were about to succeed. Cold-path budget,
   * summing PtyHostService's constants: 45s readiness gate + 22s arrival
   * confirmation (three body writes with a 5s re-settle between) + ~1.3s
   * pre-submit floor + ~36s submit-verify backoff ≈ 104s.
   */
  firstPromptSettlementMs?: number;
  /** Base delay for retrying a failed terminal-state write. Default 1s. */
  failedTransitionRetryMs?: number;
  /** Injected only for deterministic compatibility-preflight tests. */
  codexNetworkPreflight?: CodexNetworkPreflight;
  /**
   * Asks whether the node's OWN claude/codex login is usable, so a session on
   * `source=node` is refused by name instead of hanging at Claude Code's
   * first-run screen. The server injects `probeNodeAgentLogin`; absent means
   * unchecked, exactly as before. See ./node-agent-login.ts.
   */
  nodeAgentLoginProbe?: NodeAgentLoginProbe;
  /**
   * Resolves the spawning identity's own vendor credential home, so an agent
   * authenticates as the MEMBER rather than as the node's machine account.
   *
   * OPTIONAL. A node that does not wire it injects nothing and behaves exactly
   * as it did before — which is what lets this land ahead of the settings
   * screen that populates the credentials, without a feature flag.
   */
  credentialHome?: AgentCredentialHomePort;
  /** Caller-owned GitHub token store, resolved independently of agent vendor. */
  gitHubCredentials?: GitHubCredentialPort;
  /**
   * SPACE credentials (206), the D4 rung between the member's own and the
   * node's. OPTIONAL: without it an explicit `space` source is refused by name
   * and auto runs member → node exactly as before.
   */
  spaceCredentials?: SpaceCredentialPort;
  /**
   * The node's Git worktree manager. Its PRESENCE is what makes
   * `workdir.mode:'worktree'` serviceable — omit it and the mode is refused by
   * name, never silently downgraded to the project directory (§7.4).
   */
  worktrees?: WorktreeManager;
  /**
   * §5.2's worktree cap — separate from the session cap because it bounds a
   * different scarce resource (disk and `.git/worktrees` metadata) and one
   * worktree outlives many sessions. 0 means unbounded.
   */
  worktreeCap?: number;
}

/**
 * The outcome of the sandbox preflight for one launch.
 *
 * Returned rather than stashed on the service, because spawns run CONCURRENTLY
 * — five at once across both providers is a supported case and was measured
 * working — and a mutable "last degradation" field would let one launch's
 * verdict land on another's manifest. The decision belongs to the launch that
 * asked for it.
 */
interface SandboxDecision {
  /** `buildAgentCommand` must not emit a sandbox flag it cannot honour. */
  unavailable: boolean;
  /** Why, in one sentence, for the manifest. Null when nothing was degraded. */
  degradedReason: string | null;
}

/**
 * Everything the admission established that the boot needs: the row, the
 * resolved launch and the reservation. Internal to SpawnService — callers see
 * the `SpawnAdmission` it is summarized into.
 */
interface AdmittedLaunch {
  request: SpawnRequest;
  sessionId: string;
  commandResult: unknown;
  replayed: boolean;
  context: SpawnContext;
  launch: ResolvedLaunchConfig;
  commandNetwork: ReturnType<typeof resolveCommandNetworkPolicy>;
  resolvedProfile: Awaited<ReturnType<GraphPort['resolveInteractionProfile']>>;
  contextIndex: { source: ContextIndexSource } | null;
  nativeSessionId: string | null;
  workdir: ReturnType<typeof resolveWorkdir>;
  cwd: string;
  /** Null for any other mode, for a replay (whose reservation was abandoned), and for a checkout that is there already. */
  worktree: ReservedWorktree | null;
  /** In whose name the rest of the launch goes on. */
  auth: GraphAuth;
  /** The next server starts it when this one does not get to it (491). */
  kept: boolean;
  routedTaskIds: string[] | undefined;
  spawnFacts: { createdTaskId?: string; routedTaskIds?: string[] };
}

/**
 * Every promise's outcome, waited for in full, then the first failure IN
 * ARRAY ORDER. Unlike `Promise.all`, nothing started here is still running
 * when the caller decides what failed — which matters when the steps write
 * (a checkout, a token) and the caller is about to clean up after them — and
 * the failure reported does not depend on which one happened to lose a race.
 */
async function allOrFirstFailure<T extends readonly unknown[] | []>(
  values: T,
): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }> {
  const results = await Promise.allSettled(values);
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }
  return results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as {
    -readonly [P in keyof T]: Awaited<T[P]>;
  };
}

/** How `admit` schedules the boot it starts. */
export interface AdmitOptions {
  /**
   * The boot starts once this settles, whichever way it settles, and at the
   * latest two seconds after admission. The `execution.spawn` handler passes
   * the assembly of its answer: measured on the dev slot at load ~54, that
   * assembly took 747 ms p50 while the session's own boot competed with it
   * for the database pool and the event loop, against 221 ms when nothing else
   * of the launch ran beside it. Absent, the boot starts at once.
   */
  bootAfter?: Promise<unknown>;
  /** Whoever asked has his answer at admission. So the launch is kept until its agent begins (491). */
  keep?: boolean;
  /** Called as its agent begins. From here on it may do work, so a start that fails now is not made once more. */
  agentBegins?: () => void;
}

/**
 * The Postgres sqlstate behind a graph-port failure. A raw driver error carries
 * it as `code`; the server's port translates every database error into a
 * CollabError (`invariant_violation`, …) and keeps the sqlstate in
 * `details.sqlstate` (db/errors.ts), which is the shape production delivers.
 */
function sqlStateOf(error: unknown): string | undefined {
  const e = error as { code?: unknown; details?: { sqlstate?: unknown } } | null;
  if (typeof e?.details?.sqlstate === 'string') return e.details.sqlstate;
  return typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : undefined;
}

/** Stop the boot when a phase report found its session already stopped. */
function throwIfStopped(stopped: SpawnError | null): void {
  if (stopped) throw stopped;
}

/** The ordinary case: whatever the posture asked for, the node can give it. */
const CONFINED: SandboxDecision = { unavailable: false, degradedReason: null };

/** What a wait for a booting session's terminal found: live, or the boot's failure (null: none, or the bound passed). */
export interface TerminalWait {
  live: boolean;
  failure: string | null;
}

/** How long `prompt` waits for the PTY of a session still booting here before refusing. */
const PROMPT_BOOT_WAIT_MS = 30_000;

/** The longest a boot waits for its caller's answer (`AdmitOptions.bootAfter`) before it starts anyway. */
const BOOT_AFTER_MAX_WAIT_MS = 2_000;

/** How long a v2 launch waits for its task's context render before degrading. */
const TASK_CONTEXT_RENDER_TIMEOUT_MS = 5_000;

/**
 * Bytes held back from a v2 DTO's room for what changes when it replaces the
 * degraded header: the orientation line, the JSON wrapper and its escaping.
 */
const TASK_CONTEXT_MARGIN_BYTES = 512;

/**
 * Compose the launch prompt. A v2 DTO that still overruns the combined ceiling
 * (escaping can grow a `<`-heavy body past the margin) degrades to the
 * `snapshot="unavailable"` header naming the one read to run; it never fails
 * the launch.
 */
function composeLaunchPrompt(manifest: Tm8Manifest, runtime: PromptRuntime): PromptEnvelope {
  try {
    return composePrompt(manifest, runtime);
  } catch (error) {
    const taskContext = runtime.taskContext;
    if (!(error instanceof BudgetExceededError) || !taskContext || !('dto' in taskContext)) throw error;
    return composePrompt(manifest, { ...runtime, taskContext: { taskId: taskContext.taskId, unavailable: 'over_budget' } });
  }
}

/** PTY exit status → work_session status. The PTY speaks in outcomes, the
 *  graph in lifecycle states, and 'completed' is not one of the five the
 *  001 CHECK constraint allows. */
const EXIT_STATUS_MAP: Record<PtySessionStatus, WorkSessionStatus> = {
  completed: 'exited',
  failed: 'failed',
};

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
/** How a reclaim error names what it could not remove. Never a path (I5). */
const ARTIFACT_LABEL: Record<SessionArtifact, string> = {
  codex_home: 'Codex home',
  space_home: 'space-key home',
  manifest: 'manifest file',
};

/**
 * Tighten an application-owned directory even when it predates the permission
 * boundary. `mkdir({ mode })` only applies to directories it creates, so it is
 * not enough for an upgraded node whose roots already exist as 0755.
 */
async function ensurePrivateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const info = await lstat(path);
  if (!info.isDirectory()) {
    throw new Error(`private tm8 data root is not a directory: ${path}`);
  }
  await chmod(path, PRIVATE_DIRECTORY_MODE);
}

/**
 * Repair regular files already present in a private data root. Symlinks and
 * special files are deliberately ignored: following one during remediation
 * could chmod a target outside the tm8 data directory. An entry that vanishes
 * between the listing and the repair needs no repair: the session artifact
 * reclaim removes ended sessions' manifest files concurrently, and this repair
 * is cached, so one such race must not fail every later spawn.
 */
async function repairPrivateFiles(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const entryPath = join(path, entry.name);
      await ignoreVanished(async () => {
        const info = await lstat(entryPath);
        if (info.isFile()) await chmod(entryPath, PRIVATE_FILE_MODE);
      });
    }),
  );
}

async function ignoreVanished(repair: () => Promise<void>): Promise<void> {
  try {
    await repair();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** A 0700 scratch root is sufficient to protect everything below it, but its
 * existing per-session directories are tightened as defence in depth. */
async function repairPrivateChildDirectories(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const entryPath = join(path, entry.name);
      await ignoreVanished(async () => {
        const info = await lstat(entryPath);
        if (info.isDirectory()) await chmod(entryPath, PRIVATE_DIRECTORY_MODE);
      });
    }),
  );
}

/**
 * "Is there still a directory at this path?" — the observation resume needs
 * before it will honour a recorded worktree path.
 *
 * `stat`, not `lstat`: a worktree reachable through a symlinked path is still
 * reachable, and refusing it would fail a resume that would have worked. Any
 * error at all (gone, unreadable, a file) answers `false` — the caller's only
 * two options are "use this directory" or "refuse", and every error means the
 * first one is not available.
 */
async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Retries of a failed-session write before the ghost reaper is left to own the
 * row. With the 30s backoff ceiling this is roughly ten minutes at the default
 * base delay.
 */
const FAILED_TRANSITION_MAX_ATTEMPTS = 20;

/** One ending a node job records: what `sweepNodeEndings` hands to the node door. */
type NodeEnding = {
  status: 'exited' | 'failed';
  error: string;
  endedKind: NodeEndedKind;
  endedReason: string;
};

/**
 * Writes one ending through a door (`memberEnding` or `nodeEnding`) and
 * resolves whether it was recorded. `killThenRecordEnding` calls it after the
 * kill, so every ending — operator, containment, node job — has one path.
 */
type EndingWriter<K extends WorkSessionEndedKind> = (ending: {
  status: 'exited' | 'failed';
  error: string;
  endedKind: K;
  endedReason: string;
}) => Promise<boolean>;

/** The `failed / lost` ending: the reaper's and the panel's "Mark lost". */
function lostEnding(missingForMs?: number): {
  reason: string;
  endedKind: 'lost';
  endedReason: string;
} {
  const minutes = missingForMs === undefined ? null : Math.max(1, Math.round(missingForMs / 60_000));
  return {
    reason: `marked lost: the record said live, but this node holds no process for it${
      minutes === null ? '' : ` (missing for ${String(minutes)} min)`}`,
    endedKind: 'lost',
    endedReason:
      minutes === null
        ? 'Marked lost: its process could not be found. It can be resumed to try again.'
        : `Lost: its process was gone for ${String(minutes)} minutes. It can be resumed to try again.`,
  };
}

/** Per-session bound on the usage read inside `recordShutdown`. See there. */
const SHUTDOWN_USAGE_READ_MS = 2_000;
/** So long a stop takes at most to type what was sent to the agents. */
const SHUTDOWN_TYPING_MS = 10_000;

/**
 * Turn a {@link PtyExitInfo} into the honest, human-readable statement that
 * lands in `work_sessions.error` for a NATURAL exit.
 *
 * The record law this exists to satisfy: a died session must persist the exit
 * code, the terminating signal, or a NAMED unknown — never silence. Before
 * this existed, `handlePtyExit` passed no `exitCode` and no `error` at all for
 * ANY exit, so `work_sessions.error` and `.exit_code` were both NULL for every
 * agent death this process ever recorded, for either tool — indistinguishable
 * from a row nobody thought to fill in. A clean `completed` exit (code 0)
 * needs no narrative — `exit_code = 0` already says it plainly — so this is
 * only called for the `failed` branch.
 */
function describePtyExit(exitInfo: PtyExitInfo): string {
  const { exitCode, signal, host } = exitInfo;
  if (host?.lost) return 'The program that holds the agents of tm8 ended, and this one with it.';
  if (host?.problem) return host.problem.message;
  if (signal !== null && exitCode !== null) {
    return `agent process exited with code ${String(exitCode)} after signal ${String(signal)}`;
  }
  if (signal !== null) {
    return `agent process was terminated by signal ${String(signal)}`;
  }
  if (exitCode !== null) {
    return `agent process exited with code ${String(exitCode)}`;
  }
  // The true "we could not determine how" case — node-pty reported neither.
  // An explicit statement, not a blank field: NULL here would read exactly
  // like the pre-fix silence this function exists to end.
  return 'agent process exited; neither an exit code nor a signal was reported';
}

/**
 * The same PTY exit, said to a PERSON (171).
 *
 * `describePtyExit` above is the technical diagnostic and keeps its job. This
 * is the other half: one sentence, no signal numbers, no exit codes, no jargon.
 * The reader is someone looking at a list of sessions wondering why one of
 * theirs stopped, and "terminated by signal 9" tells them nothing they can act
 * on. It is a separate function rather than a rewrite because BOTH are wanted —
 * `error` for whoever is debugging, `ended_reason` for whoever is working.
 *
 * `killedForMemory` is the caller's kernel evidence, never inferred here: a
 * deploy's SIGKILL and the OOM killer's SIGKILL are identical at this layer,
 * and guessing between them would launder a deploy bug as an infrastructure
 * fact. See `oom-witness.ts`.
 */
function endingFromPtyExit(
  status: PtySessionStatus,
  exitInfo: PtyExitInfo,
  killedForMemory: boolean,
): { endedKind: WorkSessionEndedKind; endedReason: string } {
  if (killedForMemory) {
    return {
      endedKind: 'out_of_memory',
      endedReason:
        'Stopped because the machine ran out of memory. This session was using too much, ' +
        'and the system shut it down to stay alive.',
    };
  }
  if (status === 'completed') {
    // 299: `exited_clean`, not `completed`. The process ended cleanly; whether
    // the WORK is finished is the outcome, which only `session complete` sets.
    return { endedKind: 'exited_clean', endedReason: 'The process ended by itself (exit code 0).' };
  }
  if (exitInfo.host?.lost || exitInfo.host?.problem) return { endedKind: 'crashed', endedReason: describePtyExit(exitInfo) };
  // A signal death that was NOT a memory kill. This is the deploy/restart
  // shape — but from here it is genuinely indistinguishable from an operator
  // running `kill` by hand, so the sentence says what is known and stops.
  // `reconcileNodeGhosts` is where a restart CAN be named, because a whole
  // node's worth of sessions dying at once is itself the evidence.
  if (exitInfo.signal !== null) {
    return {
      endedKind: 'crashed',
      endedReason: 'Stopped by the system before it finished. It can be resumed to try again.',
    };
  }
  return {
    endedKind: 'crashed',
    endedReason:
      exitInfo.exitCode === null
        ? 'Stopped unexpectedly, and no reason was reported. It can be resumed to try again.'
        : 'Stopped because it hit an error and could not continue. It can be resumed to try again.',
  };
}

/**
 * Why a host did not take a start, where that passes: it gave no answer, it stops, all together have as many processes as
 * they may, or it could not give the agent limits of its own.
 */
const HOST_TROUBLE: ReadonlySet<string | undefined> = new Set(['away', 'draining', 'full', 'limits']);

function refuseWhileAway(why: string | null): void {
  if (why !== null) throw new SpawnError(why, 'internal', { reason: 'host_away' });
}

/** Nothing was done, because a host did not answer. That passes. */
export function isHostAway(error: unknown): boolean {
  return error instanceof SpawnError && error.detail?.['reason'] === 'host_away';
}

/** What a launch says whose program ended before it was through. */
function endedAtBoot(sessionId: string, exit: PtyExitInfo, windowMs: number): SpawnError {
  const { exitCode, signal, host } = exit;
  // Trouble of the host itself. It passes, and says nothing about this agent.
  if (host?.lost || HOST_TROUBLE.has(host?.problem?.code)) return new SpawnError(describePtyExit(exit), 'internal', { sessionId, reason: 'host_away' });
  if (host?.problem) return new SpawnError(host.problem.message, 'internal', { sessionId, exitCode, signal });
  return new SpawnError(`agent process exited during the ${String(windowMs)}ms boot settlement window`, 'internal', { sessionId, exitCode, signal });
}

/**
 * A dispatcher launched on tasks (launch v3, DISPATCH verb + Launch): one
 * dispatch request per task, the same control block `execution.dispatch`
 * pushes at a live dispatcher, so the first thing it does is route them — and
 * then it stays resident like any dispatcher. The durable request message is
 * stored on each task by the caller once the session exists; the turn names
 * no message id because none exists yet.
 */
function routingTurn(taskIds: readonly string[], sessionId: string): string {
  return taskIds
    .map((taskId) =>
      dispatchRequestInjection({ taskId, subjectId: taskId, destinationSessionId: sessionId }))
    .join('\n');
}

/**
 * The first user turn: the composed task, plus the caller's appendix. The
 * appendix is offered only the bytes the combined budget has left, so a large
 * task turn shrinks the appendix and never the reverse; one that ignores its
 * allowance refuses the launch rather than being clipped (§8.1).
 */
function firstTurn(
  envelope: { system: string; task: string },
  sessionId: string,
  request: SpawnRequest,
): string {
  if (!request.firstTurnAppendix) return envelope.task;
  const used = utf8Bytes(`${envelope.system}\n\n${envelope.task}\n\n`);
  const room = BYTE_BUDGETS.combinedInitialInjection - used;
  const appendix = room > 0 ? request.firstTurnAppendix(sessionId, room) : '';
  if (!appendix) {
    throw new SpawnError(
      `the first turn has no room for its appendix (${String(room)} bytes left)`,
      'invalid_input',
      { sessionId, room },
    );
  }
  if (utf8Bytes(appendix) > room) {
    throw new SpawnError(
      `the first-turn appendix is ${String(utf8Bytes(appendix))} bytes, over the ${String(room)} left`,
      'invalid_input',
      { sessionId, room },
    );
  }
  return `${envelope.task}\n\n${appendix}`;
}

export class SpawnService {
  private readonly graph: GraphPort;
  private readonly pty: PtyHostService;
  private readonly baseUrl: string;
  private readonly dataDir: string;
  private readonly nodeId: string | null;
  private readonly logger: Logger | undefined;
  private readonly env: NodeJS.ProcessEnv;
  private readonly bootSettlementMs: number;
  private readonly trustWatchdogMs: number;
  private readonly trustWatchdogPollMs: number;
  private readonly promptSettlement: Pick<PromptSettlementWaiter, 'awaitOutcome' | 'cancel'> | undefined;
  private readonly firstPromptSettlementMs: number;
  private readonly failedTransitionRetryMs: number;
  private readonly codexNetworkPreflight: CodexNetworkPreflight;
  private readonly nodeAgentLogin: NodeAgentLoginGate | undefined;
  private readonly credentialHome: AgentCredentialHomePort | undefined;
  private readonly gitHubCredentials: GitHubCredentialPort | undefined;
  private readonly spaceCredentials: SpaceCredentialPort | undefined;
  private readonly worktrees: WorktreeManager | null;
  private readonly worktreeCap: number;
  /** One fail-closed remediation pass per service lifetime. */
  private privateDataLayoutReady: Promise<void> | undefined;

  /**
   * Claims captured at spawn time, replayed for that session's exit transition.
   *
   * This map is not a cache — it is the only way the exit path can write to the
   * graph at all. `work_session_transition` calls `internal.require_space_member`
   * (002_identity.sql:297), which calls `require_identity()`, and there is NO
   * node-admin bypass on that path. A PTY exiting three hours after the request
   * that spawned it has no ambient identity, so without the spawner's claims the
   * transition raises 42501 and the session stays 'running' forever — a ghost
   * row that the UI shows as a live agent and the concurrency cap counts against
   * every future spawn.
   *
   * Attributing the exit to the spawner is also correct on the merits: they are
   * the actor who started it.
   */
  private readonly sessionAuth = new Map<string, GraphAuth>();
  /** Tool exit codes describe the command result, rather than an agent crash. */
  private readonly toolSessions = new Set<string>();
  /** Endings that `handlePtyExit` is writing just now, by session. */
  private readonly endings = new Map<string, Promise<void>>();
  /**
   * The cgroup OOM-kill counter as it stood when each session's PTY was
   * spawned (171). The exit path compares against it: an ADVANCE across a
   * session's lifetime is kernel evidence that a memory kill happened, which
   * is the only thing that can separate the OOM killer's SIGKILL from a
   * deploy's — they are identical at the process level.
   *
   * Keyed by session id and deleted on exit, exactly as `sessionAuth` is, so a
   * long-lived node does not accumulate one integer per session it ever ran.
   */
  private readonly oomKillAtSpawn = new Map<string, number | null>();
  /** Failed spawn terminal writes retried for this process lifetime. Startup
   * ghost reconciliation is the second line of defence after a node restart. */
  private readonly failedTransitionRetries = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * Worktree reservations this process is admitting or booting into. An
   * admitted spawn writes its row before `git worktree add` runs, so its
   * allocation stays `preparing` for as long as the checkout takes; the
   * reconciler asks here (`isBootInFlight`) instead of guessing from the
   * row's age.
   */
  private readonly bootingWorktrees = new Set<string>();

  /**
   * Sessions this process admitted whose boot has not ended. `prompt` waits on
   * these for their PTY instead of refusing: `execution.spawn` answers at
   * admission, and a caller that prompts right after it must keep working.
   */
  private readonly bootingSessions = new Set<string>();

  /**
   * Callers waiting for a booting session's terminal (`awaitBootedTerminal`):
   * prompts and PTY attaches. Woken when the boot spawns its PTY, the moment it
   * fails (with the reason), or when it ends.
   */
  private readonly terminalWaiters = new Map<string, Array<(failure: string | null) => void>>();

  /** Drain-on-live listeners (Forms W2, 214). See `onSessionLive`. */
  private readonly sessionLiveListeners = new Set<SessionLiveListener>();

  /** Every ghost that `reconcileNodeGhosts` has found. */
  private readonly ghosts = new Set<string>();

  /** From the first moment of a shutdown (`recordShutdown`) nobody is brought back by itself: it would only be cut off again. */
  private goingDown = false;

  private readonly hosts: SessionHostPort | undefined;
  private readonly tenants: TenantUsers | null;
  /** How tm8 opens a tenant's files: through its host, never itself. */
  private readonly folders: Folders;
  private readonly mcpBindings: SpawnServiceOptions['mcpBindings'];
  private readonly generalBrowserProvider: GeneralBrowserLaunchProvider | undefined;

  constructor(options: SpawnServiceOptions) {
    this.hosts = options.hosts;
    this.tenants = options.tenants !== undefined ? options.tenants : tenantUsersInUse();
    this.folders = new Folders(this.tenants, (tenant) => this.hosts?.handsOf?.(tenant) ?? null);
    this.mcpBindings = options.mcpBindings;
    this.generalBrowserProvider = options.generalBrowserProvider;
    this.graph = options.graph;
    this.pty = options.pty;
    this.baseUrl = options.baseUrl;
    this.dataDir = options.dataDir ?? join(homedir(), '.tm8-dev');
    this.nodeId = options.nodeId ?? null;
    this.logger = options.logger;
    this.env = options.env ?? process.env;
    this.bootSettlementMs = options.bootSettlementMs ?? 150;
    this.trustWatchdogMs = options.trustWatchdogMs ?? 120_000;
    this.trustWatchdogPollMs = options.trustWatchdogPollMs ?? 500;
    this.promptSettlement = options.promptSettlement;
    this.firstPromptSettlementMs = options.firstPromptSettlementMs ?? 150_000;
    this.failedTransitionRetryMs = options.failedTransitionRetryMs ?? 1_000;
    this.codexNetworkPreflight = options.codexNetworkPreflight ?? preflightCodexNetworkPolicy;
    this.nodeAgentLogin = options.nodeAgentLoginProbe
      ? new NodeAgentLoginGate(options.nodeAgentLoginProbe)
      : undefined;
    this.credentialHome = options.credentialHome;
    this.gitHubCredentials = options.gitHubCredentials;
    this.spaceCredentials = options.spaceCredentials;
    this.worktrees = options.worktrees ?? null;
    this.worktreeCap = options.worktreeCap ?? 0;
  }

  /**
   * The spawning identity's credential home for this session's agent tool, or
   * null when there is nothing to inject.
   *
   * ERRORS ARE NOT SWALLOWED: silently falling back to the node's machine
   * account would make a session run under the wrong identity.
   *
   * `source` is the launch-time choice. `'node'` skips the lookup entirely.
   * `'member'` REFUSES the launch when no active credential exists — the
   * member asked to run as themselves, and quietly running them as the node
   * instead is the exact lie the credential store exists to stop. Auto (null)
   * keeps the pre-field behaviour byte for byte.
   *
   * MEMBER REFUSES ON TWO DIFFERENT FACTS, and they are worth keeping apart.
   * `null` means the member connected nothing. A KEYLESS API-key home means
   * they connected a pasted-key provider and its stored key could not be read
   * (`agent-credential-injection.ts` answers that with a keyless home rather
   * than `null`, because `null` would leave the node's own key live in the
   * composed environment). AUTO IS DELIBERATELY NOT REFUSED on a keyless home:
   * there it is what suppresses the node key, and it must reach `composeEnv`
   * intact.
   *
   * A MODEL SERVED BY AN API-KEY BACKEND (a Kimi model on `claude-code`, a Groq
   * model on `codex`) has exactly one route: the member's own key for that
   * backend. There is no node credential for it and no native provider that
   * serves it, so `source` does not apply, and a missing or unreadable key
   * refuses the launch in every posture — naming the key — rather than
   * starting a session whose first request goes to a vendor that does not
   * serve its model.
   */
  private async resolveCredentialHome(
    auth: GraphAuth,
    agentTool: string,
    model: string | null,
    source: CredentialSource | null = null,
  ): Promise<AgentCredentialHome | null> {
    return resolveMemberCredentialHome(this.credentialHome, auth, agentTool, model, source);
  }

  /**
   * Resolve the caller's GitHub row. `node` deliberately skips it. Errors are
   * never swallowed: in member posture, degrading to the node's machine login
   * is an attribution bug, not an availability feature.
   */
  private async resolveGitHubCredential(
    auth: GraphAuth,
    source: CredentialSource | null = null,
  ): Promise<GitHubCredential | null> {
    if (source === 'node' || !this.gitHubCredentials) return null;
    return this.gitHubCredentials.resolve(auth);
  }

  /**
   * Every credential a session runs on, member → space → node under D5
   * (`credential-resolution.ts`, the ONLY place the policy is enforced). A
   * space API key is materialized into the session's own 0700 home from the
   * key read NOW, so a resume picks up a rekey (D7).
   */
  private async resolveSessionCredentials(
    auth: GraphAuth,
    spaceId: string,
    sessionId: string,
    launch: ResolvedLaunchConfig,
    agentToken: string,
    resume = false,
  ): Promise<ResolvedSessionCredentials> {
    // After the mint, so a resume of a link-provenance session is link-bound
    // off the child's own stamp (256), whoever resumes it.
    const linkBound = (await this.graph.isLinkBound(auth, agentToken)) === true;
    return resolveSessionCredentials(
      { auth, spaceId, launch, resume, linkBound },
      {
        ...(this.spaceCredentials ? { spaceCredentials: this.spaceCredentials } : {}),
        resolveMemberHome: (source) =>
          this.resolveCredentialHome(auth, launch.agentTool, launch.model, source),
        resolveMemberGitHub: () => this.resolveGitHubCredential(auth, null),
        materializeApiKeyHome: (input) =>
          materializeSpaceApiKeyHome({ dataDir: this.dataDir, sessionId, ...input }),
      },
    );
  }

  /**
   * M7: the space credentials a session launched on are re-read AFTER its PTY
   * exists. A delete that revoked one between our read and now found no PTY to
   * kill (SC-3 kills by recorded session), so this is the check that closes
   * that window; a delete from here on finds the PTY. Refuses on a read error
   * too — an unanswerable question is not an active credential.
   */
  private async assertSpaceCredentialsStillActive(
    auth: GraphAuth,
    sessionId: string,
    credentialIds: readonly string[],
  ): Promise<void> {
    if (credentialIds.length === 0 || !this.spaceCredentials) return;
    let active: ReadonlySet<string>;
    try {
      active = await this.spaceCredentials.activeIds(auth, credentialIds);
    } catch (error) {
      throw new SpawnError(
        'could not re-check the space credentials this session launched on, so it was stopped ' +
          'rather than left running on one that may have been deleted — retry',
        'internal',
        { sessionId, cause: error instanceof Error ? error.message : String(error) },
      );
    }
    const gone = credentialIds.filter((id) => !active.has(id));
    if (gone.length > 0) {
      throw new SpawnError(
        `space credential ${gone.join(', ')} was deleted, disabled or made private while this ` +
          'session was starting, so it was stopped — launch again to use another credential',
        'conflict',
        { sessionId, spaceCredentialIds: gone, reason: 'credential_not_usable' },
      );
    }
  }

  /**
   * R14: retire the agent token of a session that failed to spawn or resume.
   * Best effort — the session is already failed and the token maps only to
   * it — so a failure is logged by session id and the TTL is the backstop.
   */
  private async revokeAgentToken(auth: GraphAuth, sessionId: string): Promise<void> {
    if (!this.graph.revokeWorkSessionAgentToken) return;
    try {
      await this.graph.revokeWorkSessionAgentToken(auth, sessionId);
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not revoke a failed session agent token', {
        sessionId,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Scrub a session's space API key from its per-session home, and the
   * login copy (plus rebuildable caches) from its Codex home, keeping its
   * conversation state in both. Best effort and silent about contents (I5): a
   * failure is logged by session id only, and the boot sweep retries it.
   */
  private async scrubSessionSecrets(sessionId: string): Promise<void> {
    try {
      await scrubSpaceSessionSecrets(this.dataDir, sessionId);
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not scrub a session space credential home', {
        sessionId,
        code: (error as NodeJS.ErrnoException).code ?? 'unknown',
      });
    }
    try {
      await scrubCodexMcpHome(this.dataDir, sessionId);
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not scrub a session Codex home', {
        sessionId,
        code: (error as NodeJS.ErrnoException).code ?? 'unknown',
      });
    }
  }

  /** Why nobody may be judged now, or null. See `SessionHostPort.away`. */
  away(): string | null {
    return this.hosts?.away() ?? null;
  }

  /** Why nobody may be started now, or null. See `SessionHostPort.mayNotStart`. */
  mayNotStart(): string | null {
    return this.hosts?.mayNotStart() ?? null;
  }

  /** Nobody can say who lives, so nobody is judged: a sweep would take the login of every agent that goes on in a host. */
  private assertNobodyIsAway(): void {
    refuseWhileAway(this.away());
  }

  assertMayStart(): void {
    refuseWhileAway(this.mayNotStart());
  }

  /**
   * Why this session cannot be ended now, or null. Its host does not answer, or it may live in one that has not answered
   * yet. It goes on there, so nothing is written that says otherwise.
   */
  async outOfReach(sessionId: string): Promise<string | null> {
    // Its host is asked now. One that has fallen silent looks for 25 seconds like one that is there.
    if (!this.hosts || await this.pty.isHeard(sessionId)) return null;
    // This process is just starting it, so it lives nowhere else.
    if (!this.pty.hasSession(sessionId) && this.sessionAuth.has(sessionId)) return null;
    const why = this.away();
    if (why === null || !this.nodeId) return why;
    // Nobody has begun it yet (491), so it lives nowhere.
    return (await this.graph.listKeptLaunches(this.nodeId, NODE_BOOT_ID)).some((kept) => kept.sessionId === sessionId) ? null : why;
  }

  /**
   * The boot sweep for space API keys: scrub every per-session home whose
   * session has no live PTY and no in-flight claims here. A crash skips the
   * exit path; this is what catches it.
   *
   * Safe at boot ONLY because every agent that outlived this process has been
   * taken over by then: it would find its key scrubbed mid-session. So it waits
   * for that (`whenBack`), also when a host goes away meanwhile. Without a
   * session host none outlives it (the unit's KillMode=control-group).
   */
  async sweepSpaceSessionSecrets(): Promise<{ scrubbed: string[]; errors: string[] }> {
    await this.hosts?.whenBack();
    const result = await sweepSpaceSessionSecrets(
      this.dataDir,
      (sessionId) => this.pty.hasSession(sessionId) || this.sessionAuth.has(sessionId),
    );
    if (result.scrubbed.length > 0 || result.errors.length > 0) {
      this.logger?.info('SpawnService: swept space credential session homes', {
        scrubbed: result.scrubbed.length,
        errors: result.errors,
      });
    }
    return result;
  }

  /**
   * The boot sweep for Codex homes: take the login copy (and the rebuildable
   * caches) out of every home whose session has no live PTY and no in-flight
   * claims here. Safe at boot for the same reason as the space-key sweep
   * above. The conversation stays; resume copies the login in again.
   */
  async sweepCodexHomeSecrets(): Promise<{ scrubbed: string[]; errors: string[] }> {
    await this.hosts?.whenBack();
    const result = await sweepCodexMcpHomeSecrets(
      this.dataDir,
      (sessionId) => this.pty.hasSession(sessionId) || this.sessionAuth.has(sessionId),
    );
    if (result.scrubbed.length > 0 || result.errors.length > 0) {
      this.logger?.info('SpawnService: swept Codex session homes', {
        scrubbed: result.scrubbed.length,
        errors: result.errors,
      });
    }
    return result;
  }

  /**
   * Remove the per-session artifacts nothing can read again: Codex homes and
   * space-key homes of sessions that can no longer be resumed or read, and
   * manifest files of sessions that are not running (see
   * `session-artifact-reclaim.ts` for each rule). With a retention set, the
   * homes of sessions that ended longer ago than that go too. Asks the graph
   * through `listSessionHomeFacts` and `listSessionHomeOwners`, node-admin
   * reads that see every space. A port without the first reclaims nothing,
   * because a narrower read would make a session in another space look like
   * an orphan. NEVER THROWS.
   */
  async reclaimSessionArtifacts(
    auth: GraphAuth,
    opts: { retention: SessionHomeRetention; now?: number },
  ): Promise<{ reclaimed: number; errors: Array<{ message: string }> }> {
    const listFacts = this.graph.listSessionHomeFacts?.bind(this.graph);
    if (!listFacts || this.away() !== null) return { reclaimed: 0, errors: [] };
    const listOwners = this.graph.listSessionHomeOwners?.bind(this.graph);
    try {
      const report = await reclaimSessionArtifacts({
        dataDir: this.dataDir,
        isLive: (sessionId) => this.pty.hasSession(sessionId) || this.sessionAuth.has(sessionId),
        facts: (sessionIds) => listFacts(auth, sessionIds),
        ...(listOwners ? { owners: (ids: string[]) => listOwners(auth, ids) } : {}),
        retention: opts.retention,
        ...(opts.now !== undefined ? { now: opts.now } : {}),
      });
      if (report.reclaimed.length > 0 || report.errors.length > 0) {
        const reclaimed: Record<string, number> = {};
        for (const { artifact, reason } of report.reclaimed) {
          const key = `${artifact}:${reason}`;
          reclaimed[key] = (reclaimed[key] ?? 0) + 1;
        }
        this.logger?.info('SpawnService: reclaimed session artifacts', {
          examined: report.examined,
          reclaimed,
          errors: report.errors,
        });
      }
      return {
        reclaimed: report.reclaimed.length,
        errors: report.errors.map(({ sessionId, artifact }) => ({
          message: `session ${sessionId}: could not remove its ${ARTIFACT_LABEL[artifact]}`,
        })),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { reclaimed: 0, errors: [{ message: `could not reclaim session artifacts: ${message}` }] };
    }
  }

  /**
   * One spawn/resume gate for binary presence and Codex proxy compatibility.
   */
  private async assertAgentRuntime(
    baseCommand: string,
    launch: ResolvedLaunchConfig,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const binary = baseCommand.split(' ')[0] ?? '';
    const unquoted = binary.replace(/^'|'$/g, '');
    const resolved = resolveAgentBinary(unquoted, env.PATH ?? '');
    if (resolved === null) {
      if (unquoted === ANTIGRAVITY_BINARY && launch.agentTool === 'antigravity') {
        throw new SpawnError(ANTIGRAVITY_INSTALL, 'not_found', { agentTool: launch.agentTool, binary: unquoted });
      }
      throw new SpawnError(
        `agent CLI '${unquoted}' was not found — install it, or point TM8_AGENT_CMD at it. ` +
          `Looked on PATH: ${env.PATH ?? '(empty)'}`,
        'not_found',
        { agentTool: launch.agentTool, binary: unquoted },
      );
    }

    const override = this.env.TM8_AGENT_CMD?.trim();
    if (launch.agentTool === 'deepseek' && !override && !resolveAgentBinary('dsh', env.PATH ?? '')) {
      throw new SpawnError('Install @deepseek-ai/dsh on the execution node to run DeepSeek sessions.', 'not_found');
    }
    if (launch.agentTool === 'antigravity' && !override) {
      await assertAntigravityLogin(resolved, [], env, env.HOME ?? process.cwd());
    }
    // A Grok or Kimi session runs on the provider's API, not on its catalog tool's CLI.
    const direct = directApiSessionProvider(launch, this.env) !== null;
    if (
      launch.agentTool === 'codex' && !direct &&
      launch.permissionMode !== 'bypassPermissions' &&
      (!override || override === 'codex')
    ) {
      await this.codexNetworkPreflight(resolved, env);
    }

    // The node's own login, only when this session will run on it. A
    // TM8_AGENT_CMD override is a test or wrapper agent, not the vendor CLI,
    // so there is no vendor login to ask about.
    const provider = nodeAgentLoginProvider(launch.agentTool);
    if (
      this.nodeAgentLogin
      && provider !== null
      && launch.credentialSources[provider] === 'node'
      && !override && !direct
    ) {
      await this.nodeAgentLogin.assertUsable({ provider, env, cwd: env.HOME ?? process.cwd() });
    }
  }

  /**
   * §4.1 admission plus §4.2-4.5, for a spawn that asked for isolation: the
   * reservation `admitLaunch` records on the row before the checkout exists.
   *
   * Every refusal here NAMES its reason, and none of them falls back to the
   * project directory. That is §7.4's first prohibition and the reason the
   * whole feature exists: a session told it is isolated, running in the shared
   * checkout, is worse than a session that refused to start.
   */
  private async reserveWorktreeFor(
    auth: GraphAuth,
    request: SpawnRequest,
    context: SpawnContext,
    requestedBaseRef: string | null,
  ): Promise<ReservedWorktree> {
    if (!this.worktrees) {
      throw new SpawnError(
        'this node cannot provision worktrees — no worktree area is configured',
        'invalid_input',
        { reason: 'worktree_unavailable' },
      );
    }
    if (!context.project) {
      // Matches the shipped guard the design points at (048:77): a worktree is
      // a checkout OF something, and without a project there is nothing to
      // check out.
      throw new SpawnError(
        'workdir.mode "worktree" requires a project — pass --launch-project <project-id>',
        'invalid_input',
        { reason: 'worktree_requires_project' },
      );
    }
    if (!this.nodeId) {
      // `worktree_allocations.node_id` is NOT NULL for a reason: an allocation
      // nobody owns is one nobody reconciles, which is a leaked checkout.
      throw new SpawnError(
        'this node has no stable identity — refusing to allocate a worktree it could not later reconcile',
        'internal',
        { reason: 'worktree_no_node_identity' },
      );
    }
    return reserveWorktree(this.worktreeParams(auth, request, context, this.worktrees, this.nodeId, requestedBaseRef));
  }

  /** §4.6-4.7 for the reservation the admission made: the boot's checkout. */
  private async materializeWorktreeFor(
    auth: GraphAuth,
    admitted: AdmittedLaunch,
    reserved: ReservedWorktree,
  ): Promise<ProvisionedWorktree> {
    // `reserveWorktreeFor` refused the launch unless all three were present.
    if (!this.worktrees || !this.nodeId || !admitted.context.project) {
      throw new SpawnError('worktree provisioning lost its preconditions mid-launch', 'internal', {
        reason: 'worktree_unavailable',
      });
    }
    return materializeWorktree(
      this.worktreeParams(auth, admitted.request, admitted.context, this.worktrees, this.nodeId, admitted.workdir.baseRef),
      reserved,
    );
  }

  private worktreeParams(
    auth: GraphAuth,
    request: SpawnRequest,
    context: SpawnContext,
    manager: WorktreeManager,
    nodeId: string,
    requestedBaseRef: string | null,
  ): ProvisionWorktreeParams {
    return {
      auth,
      graph: this.graph,
      manager,
      spaceId: request.spaceId,
      projectId: (context.project as { id: string }).id,
      projectWorkingDir: (context.project as { workingDir: string }).workingDir,
      requestedBaseRef,
      nodeId,
      cap: this.worktreeCap,
      clientMutationId: request.clientMutationId ?? null,
      logger: this.logger,
    };
  }

  /**
   * §6 — startup reconciliation for this node's worktree allocations.
   *
   * Exposed like `reconcileNodeGhosts` and with the same posture: the
   * composition root owns the ordering, it never rejects, and it is cleanup
   * rather than a precondition for serving traffic.
   */
  async reconcileNodeWorktrees(auth: GraphAuth): Promise<WorktreeReconcileReport> {
    if (!this.worktrees || !this.nodeId) {
      return { examined: 0, repaired: [], quarantined: [], errors: [] };
    }
    this.assertNobodyIsAway();
    return reconcileNodeWorktrees({
      auth,
      graph: this.graph,
      manager: this.worktrees,
      nodeId: this.nodeId,
      hasLivePty: (sessionId) => this.pty.hasSession(sessionId),
      // A reservation this process is admitting or booting into is in flight
      // whatever its age; see `bootingWorktrees`.
      isBootInFlight: (worktreeId) => this.bootingWorktrees.has(worktreeId),
      repoRootFor: (projectId) =>
        this.graph.loadProjectWorkingDir(auth, projectId).catch(() => null),
      logger: this.logger,
    });
  }

  private manifestPathFor(sessionId: string): string {
    return sessionManifestPath(this.dataDir, sessionId);
  }

  /**
   * Record the session's lane fact (107) — NEVER load-bearing for a launch.
   * A session that cannot report its branch is degraded, not broken, so this
   * logs and returns instead of throwing; the row simply keeps NULL and the
   * lane line renders no claim.
   */
  private async captureCheckoutBranch(
    auth: GraphAuth,
    sessionId: string,
    branch: string | null,
  ): Promise<void> {
    try {
      await this.graph.recordCheckoutBranch(auth, sessionId, branch);
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not record the checkout branch fact', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * The plugins a `minimal` Claude lane must turn off, read from the config
   * home the child will run under: the member's credential home when there is
   * one, else the node's `CLAUDE_CONFIG_DIR`, else `~/.claude` — the same
   * resolution `recordManifest` records. Empty (no read at all) for any other
   * tool, for `inherit`, and under an operator `TM8_AGENT_CMD` wrapper.
   */
  /**
   * Whether tm8 shapes this lane's harness surface at all, and so records it
   * as `launch.harness`: a claude-code lane not run through an operator
   * `TM8_AGENT_CMD` wrapper, which replaces the whole command line.
   */
  private managesClaudeHarness(launch: ResolvedLaunchConfig): boolean {
    return launch.agentTool === 'claude-code' && !this.env.TM8_AGENT_CMD?.trim() && !directApiSessionProvider(launch, this.env);
  }

  /**
   * The recorded claude.ai connectors, for a resume by the SAME person. They
   * act with that person's account, so anyone else gets the session without
   * them, and never their own account's instead.
   */
  private resumedConnectors(auth: GraphAuth, sessionId: string, posture: SessionLaunchPosture | null): Pick<SpawnRequest, 'claudeConnectors'> {
    const recorded = asClaudeConnectorChoice(posture?.harnessChoice?.claudeConnectors);
    if (!recorded) return {};
    if (this.graph.launcher?.(auth).identityId === recorded.by) return { claudeConnectors: recorded };
    this.logger?.info('SpawnService: resumed by someone else, so without the claude.ai connectors it was given', { sessionId });
    return {};
  }

  /**
   * The last word on the chosen claude.ai connectors, once the login is known:
   * refuses rather than start a session that lacks what was switched on, or
   * holds more. Returns the plugin servers that must step aside for them.
   */
  private assertClaudeConnectors(
    auth: GraphAuth,
    launch: ResolvedLaunchConfig,
    credentials: ResolvedSessionCredentials,
    cwd: string,
    resume = false,
  ): string[] {
    const chosen = launch.harnessChoice?.claudeConnectors;
    if (!chosen) return [];
    const launcher = this.graph.launcher?.(auth);
    const home = credentials.credentialHome;
    const source = credentials.launch.effectiveCredentialSources?.anthropic ?? (home ? 'member' : 'node');
    const why = launcher?.identityId !== chosen.by ? 'someone-else' as const : claudeConnectorsUnavailable({
      agentTool: launch.agentTool,
      plainClaude: this.managesClaudeHarness(launch),
      source,
      memberHome: home,
      // Asked when they were switched on. A session that comes back runs as its launcher, without the admin bit.
      nodeAdmin: resume || launcher.nodeAdmin,
      env: this.env,
    });
    const names = chosen.picks.map(({ name }) => name.replace(CLAUDE_CONNECTOR_NAME_PREFIX, '')).join(', ');
    if (why) {
      throw new SpawnError(`This session cannot use ${names} from your Claude account. ${CLAUDE_CONNECTORS_UNAVAILABLE_WORDS[why]}`,
        'conflict', { reason: 'claude_connectors_unavailable', why });
    }
    const configDir = claudePluginConfigDir(home?.configDir, this.env);
    const wider = widerAllowlist(configDir, cwd, this.env.HOME ?? homedir());
    if (wider) {
      throw new SpawnError(
        `${wider} has its own allowedMcpServers, so this session would get more connectors than the ones you chose (${names}). ` +
          'Remove that setting, or launch without connectors from your Claude account.',
        'conflict', { reason: 'claude_connectors_unavailable', why: 'wider-allowlist' });
    }
    return pluginServersAt(configDir, chosen.picks.map(({ url }) => url));
  }

  private installedClaudePluginsFor(
    launch: ResolvedLaunchConfig,
    credentialConfigDir: string | undefined,
  ): string[] {
    if (launch.agentTool !== 'claude-code' || launch.harnessSurface === 'inherit') return [];
    if (this.env.TM8_AGENT_CMD?.trim()) return [];
    return readInstalledClaudePlugins(claudePluginConfigDir(credentialConfigDir, this.env));
  }

  /** The workdir's own skill and command names, read under the same conditions as the home's. */
  private projectSkillKeysFor(launch: ResolvedLaunchConfig, workdir: string): string[] {
    if (launch.agentTool !== 'claude-code' || launch.harnessSurface === 'inherit') return [];
    if (this.env.TM8_AGENT_CMD?.trim()) return [];
    return readProjectSkillKeys(workdir, this.env.HOME ?? homedir());
  }

  /**
   * The operator skills the same config home lists, read under the same
   * conditions as its plugins, for `laneSkillPlan` to turn off the ones this
   * launch did not equip. Spawn AND resume read it, so a resumed lane keeps
   * the trim.
   */
  private configHomeSkillsFor(
    launch: ResolvedLaunchConfig,
    credentialConfigDir: string | undefined,
  ): ConfigHomeSkill[] {
    if (launch.agentTool !== 'claude-code' || launch.harnessSurface === 'inherit') return [];
    if (this.env.TM8_AGENT_CMD?.trim()) return [];
    return readConfigHomeSkills(claudePluginConfigDir(credentialConfigDir, this.env));
  }

  /**
   * Decide what a launch is allowed to do when the node cannot actually give it
   * the sandbox its posture asks for. Returns whether `buildAgentCommand` must
   * drop `--sandbox`; throws when the launch may not proceed at all.
   *
   * THE DEFECT THIS CLOSES is not "codex could not sandbox" — it is that tm8
   * asked for a sandbox it could not have, got a session that could not run a
   * single command, and then reported that session as healthy for as long as
   * anyone cared to look. Measured on the prod node 2026-08-02: spawn returned
   * in 0.77s, `status` stayed `running`, `session liveness` kept listing it,
   * and every command inside it died with `bwrap: loopback: Failed RTM_NEWADDR`.
   *
   * WHY IT DEGRADES RATHER THAN REFUSES, which is a reversal worth explaining.
   * The first cut of this refused the spawn outright, on the argument that
   * running unconfined should require someone to say so. That argument is right
   * about the direction and wrong about the baseline, and old maestro is the
   * evidence: its codex spawner has flag-for-flag the same branch as ours, and
   * it ran fifteen real codex sessions to completion on THIS node — building
   * PDFs, generating image sets, hundreds of shell commands. It managed that
   * because nothing in maestro ever resolved a posture that demanded a sandbox:
   * maestro has no default permission mode at all, so a session fell through to
   * whatever its team member was configured with, and those were configured
   * `bypassPermissions`.
   *
   * tm8 then invented `auto`, made it `DEFAULT_PERMISSION_MODE`, and mapped it
   * to `--ask-for-approval never --sandbox workspace-write`. Maestro has no
   * `auto` in either vocabulary — its accessMode union is
   * `['safe','acceptEdits','plan','fullAccess']`. So tm8 created a default that
   * silently REQUIRES a working sandbox where its own behavioural oracle
   * required nothing, and every codex teammate created without an explicit
   * posture inherited it. That is the regression, and refusing the spawn would
   * have made tm8 stricter than the thing it was ported from while still not
   * running any codex — a worse outcome on both axes.
   *
   * So the default matches the oracle: the launch proceeds. What it does NOT do
   * is proceed silently. The degradation is logged in full and recorded on the
   * manifest as `sandboxDegraded`, so "this agent is running unconfined" is a
   * fact someone can read rather than one they have to reproduce. That is the
   * part the status quo was missing — codex was ALREADY running unconfined
   * wherever a teammate was set to `bypassPermissions`, with nothing anywhere
   * saying so.
   *
   * An operator who genuinely requires confinement sets
   * `TM8_REQUIRE_CODEX_SANDBOX=1` and gets the refusal instead — the strict
   * posture is still one env var away, it just is not imposed on a node whose
   * predecessor never imposed it.
   *
   * The probe result is cached for the process, so this costs one subprocess
   * per node boot, not one per spawn.
   */
  private async resolveSandboxPosture(launch: ResolvedLaunchConfig): Promise<SandboxDecision> {
    const availability = await this.sandboxFor(launch);
    if (availability.usable) return CONFINED;

    const strict = this.env.TM8_REQUIRE_CODEX_SANDBOX?.trim() === '1';
    if (strict) {
      throw new SpawnError(
        `this node cannot sandbox codex and TM8_REQUIRE_CODEX_SANDBOX=1 forbids running it ` +
          `unconfined, so a '${launch.permissionMode}' launch cannot be honoured: ` +
          `${availability.detail}. ` +
          `Fix the node (on Ubuntu 24.04 this is usually AppArmor's unprivileged-userns restriction — ` +
          `installing the 'bubblewrap' package supplies /etc/apparmor.d/bwrap-userns-restrict and puts a ` +
          `profiled bwrap on PATH), or unset TM8_REQUIRE_CODEX_SANDBOX to let the launch proceed ` +
          `unconfined and recorded.`,
        'conflict',
        {
          agentTool: launch.agentTool,
          permissionMode: launch.permissionMode,
          sandboxProbe: availability.reason,
        },
      );
    }

    // Proceeding unconfined. Said ONCE, in full, at the moment it actually
    // happens, and recorded on the manifest besides — the failure this whole
    // path exists to end was not "codex ran unconfined", it was that nothing
    // anywhere said which of the two things had happened.
    this.logger?.warn?.(
      'SpawnService: launching codex UNCONFINED — this node cannot sandbox it. ' +
        'Install the `bubblewrap` package to restore confinement, or set ' +
        'TM8_REQUIRE_CODEX_SANDBOX=1 to refuse these launches instead.',
      {
        requestedPermissionMode: launch.permissionMode,
        sandboxProbe: availability.reason,
        detail: availability.detail,
      },
    );
    return { unavailable: true, degradedReason: availability.detail };
  }

  /** What this node says about the sandbox a launch asks for; usable where it asks for none. */
  private async sandboxFor(launch: ResolvedLaunchConfig): Promise<SandboxAvailability> {
    // Only codex has an OS-level sandbox tm8 drives through flags. Claude Code's
    // permission modes are enforced inside the agent, so there is nothing here
    // to probe and nothing that can silently fail this way.
    if (launch.agentTool !== 'codex' || directApiSessionProvider(launch, this.env)) return { usable: true };
    if (launch.permissionMode === 'bypassPermissions') return { usable: true };
    return probeCodexSandbox({
      binary: this.env.TM8_AGENT_CMD?.trim() || 'codex',
      env: this.env,
      logger: this.logger,
    });
  }

  /**
   * Where this session's `tm8` invocations append their command journal.
   *
   * Session-keyed and a sibling of `manifests/`, deliberately NOT the session's
   * cwd: a project-backed session's cwd is the SHARED project directory, so a
   * journal written there would have every session of that project appending
   * to one file, inside the user's repo.
   *
   * The file itself is created by the first `tm8` invocation, not here — a
   * session that never runs a command correctly has no journal, and the read
   * side reports that as `available: false` rather than as an empty one.
   */
  private journalPathFor(sessionId: string): string {
    return join(this.dataDir, 'journals', `${sessionId}.jsonl`);
  }

  /**
   * Manifests contain the full persona and task briefing, journals contain
   * command output, and scratch directories contain the agent's files. They
   * are one confidentiality boundary and must be repaired together.
   *
   * This runs lazily on the first non-replayed spawn/resume so a permission
   * failure participates in the existing failed-session cleanup path. Caching
   * the promise also prevents concurrent spawns from racing the same sweep.
   */
  private ensurePrivateDataLayout(): Promise<void> {
    if (this.privateDataLayoutReady) return this.privateDataLayoutReady;

    this.privateDataLayoutReady = (async () => {
      const manifests = join(this.dataDir, 'manifests');
      const journals = join(this.dataDir, 'journals');
      const scratch = join(this.dataDir, 'scratch');

      await Promise.all([
        ensurePrivateDirectory(manifests),
        ensurePrivateDirectory(journals),
        ensurePrivateDirectory(scratch),
      ]);
      await Promise.all([
        repairPrivateFiles(manifests),
        repairPrivateFiles(journals),
        repairPrivateChildDirectories(scratch),
      ]);
    })();

    return this.privateDataLayoutReady;
  }

  private async ensurePrivateScratchDirectory(path: string): Promise<void> {
    // In a tenant's folder the door asks its host: tm8 may not enter there. Anywhere else it is `node:fs`, as before.
    await this.folders.mkdir(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    // As above, `mode` does not repair an existing directory (notably resume).
    await this.folders.chmod(path, PRIVATE_DIRECTORY_MODE);
  }

  /**
   * A session's OWN recorded posture, for resume. Same read as
   * `inheritedPosture` and the same failure posture (a warning, then the
   * ordinary precedence chain), pointed at the session itself.
   */
  private async recordedPosture(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<{ posture: SessionLaunchPosture | null; unreadable: boolean }> {
    try {
      return { posture: await this.graph.loadSessionLaunchPosture(auth, sessionId), unreadable: false };
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not read the recorded posture of a resuming session', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { posture: null, unreadable: true };
    }
  }

  /**
   * Resume's space-credential gate, run BEFORE the PTY (C3). The DB's
   * session_space_credentials rows are the authority on what this session ran
   * on; the recorded posture only names it. So:
   *   - a session resolved onto space credentials re-points them to the
   *     resumer (206 refuses unless every one is still active), and what 206
   *     recorded must be exactly what resolution chose;
   *   - a session whose posture could not be read is asked the DB directly:
   *     had it run on a space credential, re-resolving it from nothing would
   *     silently move it onto member or node, so that refuses.
   */
  private async repointSpaceCredentials(
    auth: GraphAuth,
    sessionId: string,
    resolved: ResolvedSessionCredentials,
    postureUnreadable: boolean,
  ): Promise<void> {
    if (!this.spaceCredentials) return;
    const chosen = resolved.launch.spaceCredentialIds ?? {};
    let repoint;
    try {
      // R13: a readable posture names exactly the providers this resume runs
      // on a space credential, so rows for any other provider — a run that
      // was on the space and now resolves to a member or node key — are
      // dropped rather than left naming the old launcher. An unreadable
      // posture drops nothing: its recorded rows are what refuses below.
      repoint = postureUnreadable
        ? await this.spaceCredentials.repointSession(auth, sessionId)
        : await this.spaceCredentials.repointSession(
            auth,
            sessionId,
            Object.keys(chosen) as SpaceCredentialProvider[],
          );
    } catch (error) {
      throw new SpawnError(
        'could not re-point the space credentials this session runs on to you, so the resume ' +
          'is refused rather than run with the wrong launcher on record — retry',
        'internal',
        { sessionId, cause: error instanceof Error ? error.message : String(error) },
      );
    }
    if (!repoint.ok) {
      throw new SpawnError(
        'a space credential this session launched on has been deleted or is no longer usable, ' +
          'so it cannot resume on it — start a new session with another credential',
        'conflict',
        { sessionId, reason: repoint.reason },
      );
    }
    const recorded = new Map(repoint.credentials.map((c) => [c.provider, c.spaceCredentialId]));
    const agrees =
      recorded.size === Object.keys(chosen).length &&
      [...recorded].every(([provider, id]) => chosen[provider] === id);
    if (!agrees) {
      throw new SpawnError(
        postureUnreadable
          ? "this session's recorded launch could not be read and it ran on a space credential, " +
              'so it is not resumed on a different one — retry, or start a new session'
          : 'the space credentials recorded for this session do not match its manifest, so the ' +
              'resume is refused — start a new session',
        'conflict',
        { sessionId },
      );
    }
  }

  /**
   * The parent session's recorded posture, when this spawn is a child and named
   * no posture of its own.
   *
   * A session spawned BY a session is unattended twice over: nobody is at its
   * PTY, and nobody is at its parent's either. Dropping such a child back to the
   * persona default is what makes a delegated agent sit forever on an approval
   * prompt that no human will ever see, so the parent's posture carries down.
   *
   * An explicit `accessMode` on the request still wins over the parent's —
   * `resolveLaunchConfig` ranks the request first — but the parent is READ
   * regardless: its credential sources and exact space credential ids carry
   * down whatever posture the child names (A4, D6a).
   *
   * Two deliberate silences, both "no inheritance" rather than a failure:
   *   - a root spawn (no parent) has nothing to inherit from
   *   - an unreadable or missing parent manifest is a WARNING, never a refused
   *     spawn: posture inheritance is a default-selection convenience, and
   *     failing a launch over a convenience would trade a stalled child for no
   *     child at all
   */
  private async inheritedPosture(
    auth: GraphAuth,
    request: SpawnRequest,
  ): Promise<SessionLaunchPosture | null> {
    const parentSessionId = request.parentSessionId ?? null;
    if (!parentSessionId) return null;
    try {
      return await this.graph.loadSessionLaunchPosture(auth, parentSessionId);
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not read the parent session posture to inherit', {
        parentSessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * The per-launch facts only the v2 frame reads (spec ca8d §2): the primary
   * task's context DTO, rendered now — after the session row exists, so as its
   * actor and with the task already `working` — and whether the cwd holds a
   * code graph. A v1 launch reads neither and pays for neither.
   *
   * A failed or slow render never fails the launch (§2.3): the header then
   * says `snapshot="unavailable"` with the reason and names the one read to run.
   */
  private async promptV2Runtime(
    auth: GraphAuth,
    manifest: Tm8Manifest,
    sessionId: string,
    cwd: string,
  ): Promise<Pick<PromptRuntime, 'taskContext' | 'codeGraph'>> {
    if (manifest.promptVersion !== PROMPT_VERSION_V2) return {};
    const codeGraph = await access(join(cwd, 'graphify-out', 'merged-graph.json')).then(
      () => true,
      () => false,
    );
    const primary = manifest.tasks[0];
    if (!primary) return { codeGraph };
    const load = this.graph.loadTaskContextSnapshot?.bind(this.graph);
    if (!load) return { codeGraph, taskContext: { taskId: primary.id, unavailable: 'not_supported' } };
    // The DTO gets the §5.3 cap or what the rest of the prompt leaves of the
    // combined ceiling, whichever is smaller: measured on the degraded frame,
    // less a margin for the header and the JSON escaping that swaps in with it.
    const degraded = composePrompt(manifest, { sessionId, baseUrl: this.baseUrl, codeGraph });
    const room = BYTE_BUDGETS.combinedInitialInjection - utf8Bytes(`${degraded.system}\n\n${degraded.task}`) - TASK_CONTEXT_MARGIN_BYTES;
    const totalBytes = Math.min(primaryContextBudgetV2(manifest.tasks), room);
    if (totalBytes <= 0) return { codeGraph, taskContext: { taskId: primary.id, unavailable: 'over_budget' } };
    let timer: NodeJS.Timeout | undefined;
    try {
      const dto = await Promise.race([
        load(auth, { sessionId, taskId: primary.id, totalBytes }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('context render timed out'), { code: 'timeout' })), TASK_CONTEXT_RENDER_TIMEOUT_MS);
        }),
      ]);
      return { codeGraph, taskContext: { taskId: primary.id, dto } };
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      this.logger?.warn?.('spawn: v2 task context render failed', { sessionId, taskId: primary.id, error: String(error) });
      return {
        codeGraph,
        taskContext: { taskId: primary.id, unavailable: typeof code === 'string' && code !== '' ? code : 'render_failed' },
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * The session story anchor or primary task story, for every prompt frame.
   * Bounded by the same render timeout as the v2 task context, and fail-soft:
   * a story that cannot be read costs the prompt its story block, never the
   * launch.
   */
  private async storyContext(
    auth: GraphAuth,
    manifest: Tm8Manifest,
    sessionId: string,
  ): Promise<PromptStoryContext | null> {
    const primary = manifest.tasks[0];
    const load = this.graph.loadStoryContext?.bind(this.graph);
    if (!load) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        load(auth, { ...(primary ? { taskId: primary.id } : {}), sessionId }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('story context read timed out')), TASK_CONTEXT_RENDER_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      this.logger?.warn?.('spawn: story context read failed', { sessionId, taskId: primary?.id, error: String(error) });
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * The design the primary task was derived from (Run on a design, 304), for
   * every prompt frame. Same timeout and fail-soft rule as the story: a
   * design that cannot be read costs the prompt its design block, never the
   * launch.
   */
  private async designContext(
    auth: GraphAuth,
    manifest: Tm8Manifest,
    sessionId: string,
  ): Promise<PromptDesignContext | null> {
    const primary = manifest.tasks[0];
    const load = this.graph.loadDesignContext?.bind(this.graph);
    if (!load || !primary) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        load(auth, { taskId: primary.id }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('design context read timed out')), TASK_CONTEXT_RENDER_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      this.logger?.warn?.('spawn: design context read failed', { sessionId, taskId: primary.id, error: String(error) });
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * The selection headers `<context_index>` renders, read under the caller's
   * RLS after the context load (so a spawn's refusals keep their order). A
   * graph without the read renders the index from the loader's own rows.
   * A dispatcher reads its roster first, so the roster's headers ride the
   * same header read (design 01a0d348 §8 I8).
   */
  private async loadIndexHeaders(auth: GraphAuth, context: SpawnContext, mode: string | null | undefined, jevRunId?: string): Promise<void> {
    // Selected teammates (`selection.teammateIds`) replace the roster read.
    if (mode === 'dispatcher' && !context.teammates && this.graph.loadDispatcherRoster) {
      context.roster = await this.graph.loadDispatcherRoster(auth, {
        spaceId: context.spaceId,
        excludeTeamMemberId: context.teamMember.id,
        limit: DISPATCHER_ROSTER_READ_MAX,
      });
    }
    // The space's tools (Tools v2 PR-E), so their headers ride the same read.
    // Fail-soft, like the story and design blocks: a tools read that fails
    // costs the prompt its tools group, never the launch.
    if (this.graph.loadSpaceTools) {
      try {
        context.tools = await this.graph.loadSpaceTools(auth, { spaceId: context.spaceId, limit: TOOL_INDEX_READ_MAX });
      } catch (error) {
        this.logger?.warn?.('spawn: space tools read failed', { spaceId: context.spaceId, error: String(error) });
      }
    }
    if (this.graph.loadContextHeaders) {
      context.headers = await this.graph.loadContextHeaders(auth, {
        spaceId: context.spaceId,
        ids: contextHeaderIds(context),
      });
    }
    // The launch's Jev run ranks its memories for the collapse (§10 Q1).
    const memoryIds = context.teamMember.memoryIds ?? [];
    if (jevRunId && memoryIds.length > 0 && this.graph.loadMemoryScores) {
      const scores = await this.graph.loadMemoryScores(auth, { spaceId: context.spaceId, jevRunId, memoryIds });
      if (scores.length > 0) context.memoryScores = scores;
    }
  }

  /**
   * `execution_spawn` starts every unstarted task it is handed, which bumps
   * the task's version, but the context was read before it ran. Re-read the
   * version and status so the manifest (and every version the prompt
   * renders) matches the task the agent will write to. Stale by one, the
   * task turn's version failed the agent's first versioned write with
   * version_conflict (D13 re-run: 6 of 6 lanes that ticked from the turn).
   * A failed read keeps the pre-spawn values and never fails the launch: a
   * refused write names the current version.
   */
  private async refreshStartedTasks(auth: GraphAuth, context: SpawnContext): Promise<void> {
    if (context.tasks.length === 0 || !this.graph.loadTaskVersions) return;
    try {
      const rows = await this.graph.loadTaskVersions(auth, { taskIds: context.tasks.map((t) => t.id) });
      const now = new Map(rows.map((row) => [row.id, row]));
      context.tasks = context.tasks.map((task) => {
        const current = now.get(task.id);
        return current ? { ...task, version: current.version, status: current.status } : task;
      });
    } catch (error) {
      this.logger?.warn?.('spawn: task versions not refreshed after the start transition', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * execution.spawn, whole: admit the launch, then wait for its boot.
   *
   * The in-process callers take this — the dispatcher (which needs a live
   * terminal before it routes), the loop executor, form delivery — and get
   * exactly the result they always had, after the session is `running`. The
   * public `execution.spawn` handler answers at admission instead, through
   * {@link admit}.
   *
   * @param server FACTS THE SERVER ESTABLISHED — see {@link SpawnServerFacts}.
   * A separate parameter precisely because `SpawnRequest` is assembled from the
   * wire input by the public `execution.spawn` handler: a caller cannot reach
   * an argument that handler never passes. Only the in-process loop executor
   * fills it.
   */
  async spawn(auth: GraphAuth, request: SpawnRequest, server?: SpawnServerFacts, options?: AdmitOptions): Promise<SpawnResult> {
    const { boot } = await this.admit(auth, request, server, options);
    const outcome = await boot;
    if (!outcome.ok) throw outcome.error;
    return outcome.result;
  }

  /**
   * Admit a launch and start its boot, answering as soon as the launch is
   * ADMITTED: every read that can refuse it has run, its row exists
   * (`spawning`, boot phase `admitted`, its slot counted by `execution_spawn`)
   * and a worktree launch holds a reservation whose path the row records.
   *
   * The boot then runs on in this process — lane → briefing → agent → live —
   * and records each phase on the row as it is reached (404), so a caller that
   * answered at admission follows it through the ordinary `entity.upsert`.
   * `boot` NEVER REJECTS: a boot that fails has already recorded the failure on
   * the row (status `failed`, boot phase `failed`, an ended reason) and cleaned
   * up after itself when it resolves `{ ok: false }`.
   *
   * A ledger replay of an admitted launch — the same `clientMutationId`, in any
   * phase — answers with the original session and boots nothing.
   */
  async admit(
    auth: GraphAuth,
    request: SpawnRequest,
    server?: SpawnServerFacts,
    options: AdmitOptions = {},
  ): Promise<AdmittedSpawn> {
    // Before anything is read or written: an agent in a tenant's Space is not started as tm8's own user.
    refuseForTenant(this.tenants, request.spaceId, 'Agents');
    const timer = new SpawnPhaseTimer();
    let admitted: AdmittedLaunch;
    try {
      admitted = await this.admitLaunch(auth, request, server, timer, options.keep ? 'keep' : undefined);
    } catch (error) {
      this.logSpawnTimings(timer, null, 'refused', error);
      throw error;
    }
    const admission: SpawnAdmission = {
      sessionId: admitted.sessionId,
      cwd: admitted.cwd,
      commandResult: admitted.commandResult,
      reused: admitted.replayed,
      ...admitted.spawnFacts,
      timings: timer.snapshot(),
    };
    if (admitted.replayed) {
      const timings = this.logSpawnTimings(timer, admitted.sessionId, 'replayed');
      return {
        admission: { ...admission, timings },
        boot: Promise.resolve({ ok: true, result: { ...this.replayedResult(request, admitted), timings } }),
      };
    }
    return { admission, boot: this.boot(admitted.auth, request, admitted, timer, options) };
  }

  /**
   * Starts the agents that another tm8 before this one had taken and not begun (491), each in the session that it has.
   * Whoever is refused by now ends with the reason. What may pass is asked again the next time. Gives how many it began.
   */
  async takeUpLaunches(): Promise<number> {
    if (!this.nodeId || this.goingDown || this.mayNotStart() !== null) return 0;
    let begun = 0;
    for (const kept of await this.graph.listKeptLaunches(this.nodeId, NODE_BOOT_ID)) {
      const { sessionId, auth, request } = kept, timer = new SpawnPhaseTimer();
      try {
        const admitted = await this.admitLaunch(auth, request, undefined, timer, kept);
        void this.boot(auth, request, admitted, timer, {});
        begun += 1;
      } catch (error) {
        this.logSpawnTimings(timer, sessionId, 'refused', error);
        if (isNo(error)) await this.failSession(auth, sessionId, error);
      }
    }
    return begun;
  }

  /**
   * Whose claude.ai connectors a start of this shape could use: the config
   * home to ask (null: Claude Code's default one), or why there are none. It
   * resolves the login exactly as a boot does, and starts nothing.
   */
  async claudeConnectorLogin(auth: GraphAuth, input: { spaceId: string; model: string | null; source: CredentialSource | null }): Promise<
    { configDir: string | null; source: 'member' | 'node'; env: NodeJS.ProcessEnv } | { unavailable: ClaudeConnectorsUnavailable }
  > {
    const launch = {
      agentTool: 'claude-code', model: input.model, harnessSurface: 'minimal',
      credentialSources: { anthropic: input.source }, spaceCredentialIds: {},
    } as unknown as ResolvedLaunchConfig;
    const resolved = await resolveSessionCredentials({ auth, spaceId: input.spaceId, launch, modelOnly: true }, {
      ...(this.spaceCredentials ? { spaceCredentials: this.spaceCredentials } : {}),
      resolveMemberHome: (source) => this.resolveCredentialHome(auth, launch.agentTool, launch.model, source),
      resolveMemberGitHub: async () => null,
      materializeApiKeyHome: async ({ provider }) => ({ provider, homeDir: '', configDir: '' }),
    });
    const home = resolved.credentialHome;
    const source = resolved.launch.effectiveCredentialSources?.anthropic ?? (home ? 'member' : 'node');
    const why = claudeConnectorsUnavailable({
      agentTool: launch.agentTool, plainClaude: this.managesClaudeHarness(launch), source, memberHome: home,
      nodeAdmin: this.graph.launcher?.(auth).nodeAdmin ?? false, env: this.env,
    });
    if (why) return { unavailable: why };
    return { configDir: source === 'member' ? home!.configDir : null, source: source as 'member' | 'node', env: this.env };
  }

  /**
   * The first setting of this start that it could not have, and why, or null. It asks what an admission and the first
   * steps of a boot ask, in their words, and starts nothing. For a loop: whoever saves it is told, and when it runs
   * nobody is there to choose again.
   */
  unmetSetting(auth: GraphAuth, request: SpawnRequest): Promise<UnmetSetting | null> {
    const { spaceId, teamMemberId } = request;
    return unmetSetting(request, {
      context: () => this.graph.loadSpawnContext(auth, { spaceId, teamMemberId, projectId: request.projectId ?? null, taskIds: [], parentSessionId: null }),
      profile: () => this.graph.resolveInteractionProfile(auth, { spaceId, teamMemberId, interactionProfileId: request.interactionProfileId ?? null }),
      base: async (workingDir, baseRef) => {
        if (!this.worktrees) throw new SpawnError('this node cannot provision worktrees — no worktree area is configured', 'invalid_input');
        return this.worktrees.resolveRepositoryBase(workingDir, baseRef ?? undefined);
      },
      launch: (context) => resolveLaunchConfig(request, context, this.env),
      login: (launch) => resolveSessionCredentials({ auth, spaceId, launch }, {
        ...(this.spaceCredentials ? { spaceCredentials: this.spaceCredentials } : {}),
        resolveMemberHome: (source) => this.resolveCredentialHome(auth, launch.agentTool, launch.model, source),
        resolveMemberGitHub: () => this.resolveGitHubCredential(auth),
        // There is no session whose home the key could be written to.
        materializeApiKeyHome: async ({ provider }) => ({ provider, homeDir: '', configDir: '' }),
      }),
    });
  }

  /**
   * One structured line per launch, whatever its outcome, so a slow launch can
   * be read phase by phase from the node's log (see spawn-timings.ts). A boot
   * logs once, at its end, with its admission's phases in the same record.
   */
  private logSpawnTimings(
    timer: SpawnPhaseTimer,
    sessionId: string | null,
    outcome: 'running' | 'replayed' | 'refused' | 'failed',
    error?: unknown,
  ): SpawnTimings {
    const timings = timer.snapshot();
    this.logger?.info('SpawnService: spawn timings', {
      sessionId,
      outcome,
      totalMs: timings.totalMs,
      phases: timings.phases,
      ...(error === undefined ? {} : { error: error instanceof Error ? error.message : String(error) }),
    });
    return timings;
  }

  /**
   * The admission: everything that can refuse the launch, then its row.
   *
   *   1. read the graph — context ∥ the parent's posture ∥ the interaction
   *      profile, three independent reads of one instant — and resolve the
   *      launch config and workdir in-process. All three reads settle before
   *      any is judged, and the first refusal in that order is the one
   *      reported: the context's, then the profile's, then the in-process
   *      checks that need both.
   *   2. read the selection headers `<context_index>` renders.
   *   3. worktree mode: RESERVE the checkout (`reserveWorktree`: repository,
   *      base, id, path, allocation) — never `git worktree add`, which is the
   *      boot's. The path is deterministic, so the row can record it now.
   *   4. `execution_spawn` — the row, its `working_on` edges, the cap, the
   *      ledger, one transaction.
   *
   * Steps 1-3 precede 4 because the RPC persists the resolved model/agentTool/
   * mode and the workdir path onto the row, and resolving them needs the
   * persona's defaults and the reservation.
   *
   * `kept` 'keep': the request goes down with the row (491). Or it is what an
   * earlier server had kept so: then the session is there, and is taken up.
   */
  private async admitLaunch(
    auth: GraphAuth,
    request: SpawnRequest,
    server: SpawnServerFacts | undefined,
    timer: SpawnPhaseTimer,
    kept?: 'keep' | KeptLaunch,
  ): Promise<AdmittedLaunch> {
    const takenUp = typeof kept === 'object' ? kept : null;
    this.assertMayStart();
    const taskIds = request.taskIds ?? [];
    const [context, parentPosture, resolvedProfile] = await allOrFirstFailure([
      timer.time('loadSpawnContext', () => this.graph.loadSpawnContext(auth, {
        spaceId: request.spaceId,
        teamMemberId: request.teamMemberId,
        projectId: request.projectId ?? null,
        taskIds,
        // 176: the loader resolves the parent's KIND for the manifest's
        // coordinator block. Passed even for non-coordinated modes because the
        // launch config that decides coordination has not been resolved yet, and
        // re-reading the graph after it would be a second round trip describing
        // a later instant than the persona it is composed beside.
        parentSessionId: request.parentSessionId ?? null,
        ...(request.memoryIds?.length ? { memoryIds: request.memoryIds } : {}),
        ...(request.selection ? { selection: request.selection } : {}),
      })),
      // An explicit inheritPosture (Forms W2) needs no read of the parent.
      request.inheritPosture !== undefined
        ? Promise.resolve(null)
        : timer.time('inheritedPosture', () => this.inheritedPosture(auth, request)),
      timer.time('resolveInteractionProfile', () => this.graph.resolveInteractionProfile(auth, {
        spaceId: request.spaceId,
        teamMemberId: request.teamMemberId,
        interactionProfileId: request.interactionProfileId ?? null,
      })),
    ]);

    // A child inherits its parent's posture but not its harness pick; only a
    // resume replays the pick, because only a resume is the same launch. An
    // explicit inheritPosture (Forms W2) is the requester's OWN recorded launch
    // replayed, so it keeps its pick: dropping a plugin allow set could widen it.
    const inherited = request.inheritPosture !== undefined
      ? request.inheritPosture
      : childLaunchPosture(parentPosture);
    const launch = timer.timeSync('resolveLaunchConfig', () => resolveLaunchConfig(request, context, this.env, inherited));
    assertSettingsCanBeMet(request, launch);
    // Fail before creating a work_session row when a coordinated mode has no
    // concrete parent to receive its result. composeManifest repeats this
    // guard so direct callers cannot manufacture an unroutable prompt.
    resolveCoordinatorSessionId(launch.mode, request.parentSessionId);
    const commandNetwork = resolveCommandNetworkPolicy(launch, this.env);
    if (inherited) {
      this.logger?.info('SpawnService: child inherits its parent session posture', {
        parentSessionId: request.parentSessionId,
        accessMode: launch.accessMode,
        permissionMode: launch.permissionMode,
      });
    }
    // Pre-mint Claude's NATIVE conversation id (maestro's claude-spawner
    // pattern): `--session-id <uuid>` makes Claude adopt tm8's uuid, so resume
    // needs no transcript parsing — the id is known before the agent exists.
    // Codex cannot be pre-seeded; its rollout id is captured at resume time
    // (see native-session.ts). An operator wrapper gets neither: tm8 must not
    // guess flags into a command it does not own.
    const nativeSessionId =
      !this.env.TM8_AGENT_CMD?.trim() && (launch.agentTool === 'claude-code' || directApiSessionProvider(launch, this.env)) ? randomUUID() : null;
    const title = resolveSessionTitle(request, context);
    const workdir = resolveWorkdir(request, context, {
      scratchRoot: join(this.dataDir, 'scratch'),
    });

    // `<context_index>` (design 01a0d348 §2): always on (launch card v3), so
    // its headers are always read.
    const indexSwitch = contextIndexSwitch(this.env, resolvedProfile.snapshot);
    const contextIndex = indexSwitch.on ? { source: indexSwitch.source } : null;
    applyDispatcherTeammates(context, launch.mode);
    if (contextIndex) {
      await timer.time('loadIndexHeaders', () => this.loadIndexHeaders(auth, context, launch.mode, request.jevRunId));
    }

    // Worktree mode RESERVES before the work_session row exists, because the
    // row must persist the path the PTY will actually use — that is §1.2's
    // shipped scratch defect (a row recording `.../pending`) not being
    // reintroduced. The reservation names that path without creating it
    // (`computeWorktreePath` of an id minted before any write), so the row can
    // exist before the checkout does: `git worktree add` is the boot's first
    // step, after the caller has its answer. Everything after the boot's lane
    // phase treats the worktree as just another workdir.
    //
    // It runs AFTER every read that can refuse the launch, so a refusal there
    // costs no reservation; the only refusal left after it is the row write
    // itself, and that one settles the reservation below.
    const worktree =
      workdir.mode === 'worktree' && !takenUp?.checkout
        ? await timer.time('reserveWorktree', () => this.reserveWorktreeFor(auth, request, context, workdir.baseRef))
        : null;
    // In flight from here: the reconciler leaves this reservation alone for as
    // long as this process is admitting or booting into it.
    if (worktree) this.bootingWorktrees.add(worktree.worktreeId);

    const workdirPath = worktree?.path ?? takenUp?.checkout ?? workdir.path;
    let created: Awaited<ReturnType<GraphPort['createWorkSession']>>;
    try {
      created = takenUp ? await timer.time('takeUpLaunch', async () => {
        const { sessionId } = takenUp;
        await this.graph.takeUpLaunch(auth, { sessionId, by: NODE_BOOT_ID, workdirPath, baseRef: worktree?.baseRef ?? null });
        return { sessionId, commandResult: null, replayed: false, keptFor: auth };
      }) : await timer.time('createWorkSession', () => this.graph.createWorkSession(auth, {
        spaceId: request.spaceId,
        teamMemberId: request.teamMemberId,
        parentSessionId: request.parentSessionId ?? null,
        taskIds,
        // The RESOLVED folder id, never the raw request: `loadSpawnContext`
        // accepts the project entity id or the folder id, but `execution_spawn`
        // looks the id up in `public.projects` by folder id only, so forwarding
        // an entity id refused the spawn with a bare not_found — after the
        // worktree had already been reserved from the resolved id.
        projectId: context.project?.id ?? null,
        workdirMode: workdir.mode,
        workdirPath,
        // The SYMBOLIC ref the server actually resolved, not the one asked for:
        // an absent `baseRef` becomes the repository's own HEAD branch, and
        // recording the request rather than the resolution would make the row a
        // plausible record instead of a reproducible one (§4.3).
        baseRef: worktree ? worktree.baseRef : workdir.baseRef,
        mode: launch.mode,
        model: launch.model,
        agentTool: launch.agentTool,
        title,
        nodeId: this.nodeId,
        confirmUntrusted: request.confirmUntrusted ?? false,
        clientMutationId: request.clientMutationId ?? null,
        ...(request.newTask ? { newTaskTitle: request.newTask.title } : {}),
        ...(request.storyId ? { storyId: request.storyId } : {}),
        ...(request.aboutEntityId ? { aboutEntityId: request.aboutEntityId } : {}),
        ...(request.aboutFromChatId ? { aboutFromChatId: request.aboutFromChatId } : {}),
        ...(request.sourceWorkSessionId ? { sourceWorkSessionId: request.sourceWorkSessionId } : {}),
        // 348: from `server`, never from `request`. `execution_spawn` writes
        // the session -> loop `triggered_by` edge in THIS transaction, because
        // the MCP bind in the boot reads the schedule provenance root off that
        // edge.
        ...(server?.triggeredByLoopId ? { triggeredByLoopId: server.triggeredByLoopId } : {}),
        // 399: from `server`, never from `request`, for the same reason.
        ...(server?.bridgeOrigins?.length ? { bridgeOrigins: server.bridgeOrigins } : {}),
        ...(kept === 'keep' ? { keep: { request, by: NODE_BOOT_ID } } : {}),
      }));
    } catch (error) {
      // The row was refused, so nothing will ever boot into the reservation.
      // Nothing is on disk yet (the checkout is the boot's), so `failed` — the
      // safe-to-retry state — is the whole repair.
      if (worktree) await this.abandonReservation(auth, worktree.worktreeId, 'spawn_refused', error);
      throw error;
    }
    const { sessionId, commandResult, replayed, createdTaskId, keptFor } = created;
    // A ledger replay names the ORIGINAL launch, which reserved its own
    // checkout: this call's reservation belongs to nobody.
    if (replayed && worktree) {
      await this.abandonReservation(auth, worktree.worktreeId, 'spawn_replayed', null);
    }
    // Launch v3 gap 4: the task the RPC just created is known only now. It is
    // new, so it has nothing but its title — the rest is what the row holds.
    if (createdTaskId) {
      context.tasks = [
        ...context.tasks,
        {
          id: createdTaskId,
          version: 1,
          title: request.newTask?.title.trim() ?? '',
          description: '',
          priority: 'medium',
          status: 'working',
          acceptanceCriteria: [],
          attachments: [],
          threadRootMessageId: null,
          threadChannelId: null,
          linked: [],
          linkedTotal: 0,
        },
      ];
    }
    // A dispatcher launched on tasks ROUTES them rather than working them:
    // its first turn is a dispatch request per task, not an assignment (and
    // 267 wrote it neither `working_on` nor `assigned_to`).
    const routedTaskIds = launch.mode === 'dispatcher' && context.tasks.length > 0
      ? context.tasks.map((task) => task.id)
      : undefined;
    if (routedTaskIds) context.tasks = [];

    // A projectless scratch session's directory is named for the session, which
    // only exists now. A worktree's path needed no session id — it was computed
    // from an id generated before any write — so it is simply the reserved
    // path, and the row above persisted this exact string (G3.6). A REPLAY's
    // worktree is the original launch's, whose path only its row knows: this
    // call's reservation was just abandoned and will never be created.
    const cwd = worktree && replayed
      ? await this.recordedWorkdirPath(auth, sessionId, worktree.path)
      : context.project
        ? workdirPath
        : join(this.dataDir, 'scratch', sessionId);

    if (!replayed) {
      // The claims the exit path writes with (see `sessionAuth`), from the
      // moment the row exists: a boot can fail, or its PTY exit, at any point
      // after this.
      this.sessionAuth.set(sessionId, keptFor ?? auth);
      this.bootingSessions.add(sessionId);
    }

    return {
      request, sessionId, commandResult, replayed, context, launch, commandNetwork, resolvedProfile,
      contextIndex, nativeSessionId, workdir, cwd,
      worktree: replayed ? null : worktree,
      auth: keptFor ?? auth,
      kept: keptFor !== undefined,
      routedTaskIds,
      spawnFacts: {
        ...(createdTaskId ? { createdTaskId } : {}),
        ...(routedTaskIds ? { routedTaskIds } : {}),
      },
    };
  }

  /**
   * A ledger replay is a transport retry of the original command result, not
   * permission to boot another child under the old work-session id: it boots
   * nothing, whatever phase the original launch is in.
   *
   * No sandbox preflight on a replay: this re-renders the ORIGINAL command
   * result and boots no child, so it cannot produce a session that looks alive
   * and is not. Preflighting here would let a node whose sandbox broke since the
   * first call turn a successful, already-admitted spawn into an error on
   * retry, which is precisely what idempotent replay exists to prevent.
   */
  private replayedResult(request: SpawnRequest, admitted: AdmittedLaunch): SpawnResult {
    const { sessionId, launch } = admitted;
    const command = buildAgentCommand(launch, this.env);
    const manifest = composeManifest({
      sessionId,
      request,
      context: admitted.context,
      launch,
      commandNetwork: admitted.commandNetwork,
      interactionProfile: { ...admitted.resolvedProfile, pinRevision: 0 },
      workdir: { mode: admitted.workdir.mode, path: admitted.cwd },
      command,
      contextIndex: admitted.contextIndex,
      baseUrl: this.baseUrl,
    });
    return {
      sessionId,
      manifestPath: this.manifestPathFor(sessionId),
      manifest,
      command,
      cwd: admitted.cwd,
      envVarNames: [],
      reused: true,
      commandResult: admitted.commandResult,
      ...admitted.spawnFacts,
      launchFacts: spawnLaunchFacts(manifest.launch, launch.accessModeSource, request.parentSessionId ?? null),
    };
  }

  /**
   * The boot of an admitted launch, in the server process, after the caller
   * has its answer:
   *
   *   lane      the checkout (`materializeWorktree`, then lease → edge → ready)
   *             or the scratch directory, beside the row's own facts — the
   *             branch, the native id, the profile pin, the agent token, the
   *             started tasks' versions. Independent writes, run together.
   *   briefing  the MCP bind and the credentials (both need the token), the
   *             manifest, the prompt, the runtime preflight; then the manifest
   *             FILE, its ROW and the CLI's workspace trust, together.
   *   agent     queue the first turn, spawn the PTY, and await boot settlement
   *             and the first turn's verified submission.
   *   live      transition to `running`.
   *
   * The briefing precedes the agent because the agent reads the manifest at
   * boot — a PTY started before the file exists races its own configuration.
   * Each phase is recorded on the row once reached; a report the row refuses
   * means the session was stopped while it booted, and the boot stops too.
   *
   * NEVER REJECTS, which is what lets `admit` hand it back unawaited: every
   * failure goes through the one catch below, which records it on the row
   * (`failSession`) and undoes what the boot created before resolving
   * `{ ok: false }`.
   */
  private async boot(
    auth: GraphAuth,
    request: SpawnRequest,
    admitted: AdmittedLaunch,
    timer: SpawnPhaseTimer,
    { bootAfter, agentBegins }: AdmitOptions,
  ): Promise<SpawnBootOutcome> {
    const { sessionId, context, launch, worktree, cwd, workdir } = admitted;
    let bootExit: PtyExitInfo | undefined;
    let firstPromptDeliveryId: string | undefined;
    let agentTokenIssued = false;
    let leased = false;
    let spaceCredentialIds: string[] = [];
    /** Its agent has been told what to do, or is in the next moment. */
    let begun = !admitted.kept;

    try {
      // Let the caller finish its answer first (see AdmitOptions.bootAfter):
      // the boot's own reads would otherwise compete with it for the same
      // pool and event loop. Settled either way, and bounded, because a boot
      // that waited on its caller forever would be a launch that never ran.
      if (bootAfter) {
        await timer.time('awaitAdmissionAnswer', () => Promise.race([
          bootAfter.then(() => undefined, () => undefined),
          new Promise<void>((resolve) => { setTimeout(resolve, BOOT_AFTER_MAX_WAIT_MS).unref?.(); }),
        ]));
      }
      // --- lane ---------------------------------------------------------------
      const [, , interactionProfile, agentToken] = await allOrFirstFailure([
        timer.time('lane', () => this.prepareLane(auth, admitted, () => { leased = true; })),
        // The OOM baseline, captured with the claims because it is the same
        // kind of launch-time bookkeeping and must exist before the PTY can die
        // (171). The started tasks' versions are re-read beside it.
        (async () => {
          this.oomKillAtSpawn.set(sessionId, await timer.time('readOomKillCount', () => readOomKillCount()));
          // The RPC started the tasks, so their version moved (a replay's did,
          // the first time). Compose from the task as it stands now.
          await timer.time('refreshStartedTasks', () => this.refreshStartedTasks(auth, context));
        })(),
        timer.time('recordInteractionProfilePin', () =>
          this.graph.recordInteractionProfilePin(auth, sessionId, admitted.resolvedProfile)),
        timer.time('issueWorkSessionAgentToken', async () => {
          const token = await this.graph.issueWorkSessionAgentToken(auth, sessionId, request.teamMemberId);
          agentTokenIssued = true;
          return token;
        }),
        // The pre-minted Claude id is graph truth from the moment the session
        // exists — recorded BEFORE the PTY spawns, so even a session that dies
        // in its boot window is already resume-capable.
        admitted.nativeSessionId
          ? timer.time('recordNativeSessionId', () =>
              this.graph.recordNativeSessionId(auth, sessionId, admitted.nativeSessionId as string))
          : Promise.resolve(true),
      ]);
      // Awaited before the briefing's first write (MCP binding rows, the
      // credential home): a session stopped during its lane phase gets none.
      throwIfStopped(await this.reportBootPhase(auth, sessionId, 'lane'));

      // --- briefing -----------------------------------------------------------
      // The MCP bind and the credentials both need the token and are otherwise
      // independent: resolution COPIES the launch, so the bind's selections
      // are put onto that copy below rather than raced onto the original.
      const mcpBindings = this.mcpBindings;
      if (!mcpBindings && request.mcpSelections?.length) throw new Error('MCP launch bindings are unavailable');
      // Preflight the sandbox BEFORE the command is built, so that a node which
      // cannot honour this posture refuses here — with a sentence naming the
      // precondition — instead of booting an agent that will look healthy and
      // be unable to run anything. Throws unless the operator has opted in.
      const [mcpSelections, sandbox, credentials] = await allOrFirstFailure([
        mcpBindings
          ? timer.time('mcpBind', () => mcpBindings.bind(auth, {
              sessionId, spaceId: request.spaceId, teamMemberId: request.teamMemberId,
              targetIds: context.tasks.map(task => task.id), agentToken,
              ...(request.mcpSelections !== undefined ? { mcpSelections: request.mcpSelections } : {}),
              ...(admitted.kept ? { kept: true } : {}),
            }))
          : Promise.resolve(undefined),
        timer.time('resolveSandboxPosture', () => this.resolveSandboxPosture(launch)),
        timer.time('resolveSessionCredentials', () => this.resolveSessionCredentials(
          auth,
          request.spaceId,
          sessionId,
          launch,
          agentToken,
        )),
      ]);
      // The simple browser's MCP child calls BACK into this server, so it needs
      // the loopback origin and a credential — exactly what the chat path hands
      // its own child. `agentToken` is this session's own grant, minted above;
      // there is no node-wide browser token for a launch to inherit, which is
      // why the pair is passed rather than read from `this.env`.
      launch.generalBrowser = await prepareGeneralBrowserSurface(this.generalBrowserProvider, auth, {
        sessionId, spaceId: request.spaceId, teamMemberId: request.teamMemberId,
        taskIds: context.tasks.map(task => task.id), cwd, resume: false,
      }, this.env, { baseUrl: this.baseUrl, token: agentToken });
      if (this.env.TM8_BROWSER_SIMPLE === '1' && !launch.generalBrowser) {
        this.logger?.warn?.('SpawnService: simple browser is enabled but this node has no usable loopback host grant — the session gets no browser tool', { sessionId, baseUrl: this.baseUrl });
      }
      if (mcpSelections !== undefined) launch.mcpSelections = mcpSelections;
      // The RESOLVED sources: auto that landed on the space is recorded as
      // `space` with its id, which is what 206's manifest writer turns into
      // the session_space_credentials row containment reads (D8).
      credentials.launch.generalBrowser = launch.generalBrowser;
      const resolvedLaunch = mcpSelections !== undefined
        ? { ...credentials.launch, mcpSelections }
        : credentials.launch;
      spaceCredentialIds = credentials.spaceCredentialIds;
      const { credentialHome, gitHubCredential } = credentials;
      const connectorShadows = this.assertClaudeConnectors(auth, launch, credentials, cwd);
      const manifestPath = this.manifestPathFor(sessionId);
      // The base command is built FIRST and recorded in the manifest; the system
      // prompt is then derived FROM that manifest and appended to produce the
      // line the PTY actually runs. See `withAgentPrompt` for why this is two
      // steps and not one — it unties an apparent circular dependency.
      //
      // Built after the credentials because a `minimal` launch reads the
      // plugin registry of the config home the child will actually use.
      // Read once: the same lists build the argv and the manifest's record of
      // it, so the two cannot disagree about a plugin.
      // The command is built INSIDE composeManifest, after the skill index is
      // trimmed, from the plugins of the skills that survived (F2).
      const { installedPlugins, homeSkills } = timer.timeSync('harnessSurfaceReads', () => ({
        installedPlugins: this.installedClaudePluginsFor(launch, credentialHome?.configDir),
        homeSkills: this.configHomeSkillsFor(launch, credentialHome?.configDir),
      }));
      let baseCommand = '';
      const manifest = timer.timeSync('composeManifest', () => composeManifest({
        agentConfigDir: credentialHome?.configDir ?? (launch.agentTool === 'codex' ? this.env.CODEX_HOME : this.env.CLAUDE_CONFIG_DIR),
        homeDir: this.env.HOME ?? homedir(),
        sessionId,
        request,
        context,
        launch: resolvedLaunch,
        commandNetwork: admitted.commandNetwork,
        interactionProfile,
        workdir: { mode: workdir.mode, path: cwd },
        command: (effectiveClaudePlugins, skillOverrides, noChrome) => (baseCommand = buildAgentCommand(launch, this.env, {
          claudeSessionId: admitted.nativeSessionId,
          antigravityCwd: cwd,
          sandboxUnavailable: sandbox.unavailable,
          installedClaudePlugins: installedPlugins,
          equippedClaudePlugins: effectiveClaudePlugins,
          connectorShadows,
          ...(skillOverrides ? { skillOverrides } : {}),
          ...(noChrome === false ? { noChrome } : {}),
        })),
        sandboxDegraded: sandbox.degradedReason,
        harness: this.managesClaudeHarness(launch) ? { installedPlugins, skills: homeSkills, projectKeys: this.projectSkillKeysFor(launch, cwd) } : null,
        contextIndex: admitted.contextIndex,
        baseUrl: this.baseUrl,
      }));

      // Two independent reads; both land on the manifest before the v2 runtime
      // measures what room the prompt has left, so they finish first.
      const [story, design] = await allOrFirstFailure([
        timer.time('storyContext', () => this.storyContext(auth, manifest, sessionId)),
        timer.time('designContext', () => this.designContext(auth, manifest, sessionId)),
      ]);
      if (story) manifest.story = story;
      if (design) manifest.design = design;

      const env = composeEnv(
        manifest,
        manifestPath,
        this.baseUrl,
        this.env,
        this.journalPathFor(sessionId),
        agentToken,
        credentialHome ?? undefined,
        gitHubCredential ?? undefined,
        credentials.launch.credentialSources.github,
        launch.generalBrowser,
      );
      Object.assign(env, harnessSurfaceEnv(launch));
      // A Grok or Kimi session writes its transcript where the session reader
      // looks for one (`locateTranscript`), in the Claude Code line format.
      const apiTranscriptHome = directApiSessionProvider(launch, this.env) && admitted.nativeSessionId
        ? join(this.dataDir, 'api-sessions') : null;
      if (apiTranscriptHome) {
        env[API_SESSION_TRANSCRIPT_ENV] = join(apiTranscriptHome, 'projects', encodeClaudeProjectDir(cwd), `${admitted.nativeSessionId}.jsonl`);
      }
      const envVarNames = Object.keys(env).sort();

      // Refuse BEFORE spawning, and before writing anything, if the agent CLI
      // cannot be found, so the caller is told what is actually wrong.
      //
      // Without this the launch "succeeds", the child exits 127 immediately,
      // and the boot-settlement watcher reports `agent process exited during
      // the 150ms boot settlement window` — true about the symptom, silent
      // about the cause, and indistinguishable from a crashing or unlicensed
      // CLI. Measured 2026-07-30 under the launchd service, whose PATH omits
      // both agent binaries. `composeEnv` has already added the standard
      // install dirs, so reaching this branch means the CLI genuinely is not
      // installed anywhere tm8 knows to look — which is a `not_found`, not a
      // retryable 503.
      await timer.time('assertAgentRuntime', () => this.assertAgentRuntime(baseCommand, launch, env));

      // The prompt, and beside it what needs the manifest and the environment
      // but not the prompt: the manifest FILE and the CLI's workspace trust.
      // The manifest ROW waits for the prompt, because the two prompts go down
      // with it.
      const [{ envelope, task, command, positionalTask }] = await allOrFirstFailure([
        (async () => {
          // Compose the agent's briefing IN-PROCESS and embed it in the command.
          //
          // In-process, NOT by having the PTY shell out to `tm8 worker init`:
          // the prompt must exist at the agent's FIRST TOKEN, before it could
          // run any CLI, so a boot that depends on the CLI being resolvable on
          // PATH is a failure mode designed out rather than handled. `tm8
          // worker init` remains for an agent that wants to re-read its own
          // briefing, and shares this exact composer (`@tm8/prompt`) so the two
          // can never drift.
          const runtime: PromptRuntime = {
            sessionId,
            baseUrl: this.baseUrl,
            ...(await timer.time('promptV2Runtime', () => this.promptV2Runtime(auth, manifest, sessionId, cwd))),
          };
          const composed = timer.timeSync('composeLaunchPrompt', () => composeLaunchPrompt(manifest, runtime));
          return { envelope: composed, ...this.firstTurnCommand(composed, baseCommand, sessionId, request, launch, admitted.routedTaskIds) };
        })(),
        timer.time('writeManifestFile', () => this.writeManifestFile(manifestPath, manifest)),
        // Record the CLI's per-workspace trust BEFORE the child exists, because
        // afterwards is too late: the dialog blocks on first directory access,
        // and this launch is unattended — nobody is watching the PTY to answer
        // it. The lane phase already created a scratch cwd, which these need:
        // they resolve `cwd` through `realpath`.
        // Trust belongs to the same credential/config home the child is about
        // to use. Passing the server environment here writes into the node
        // account even when `env` points Claude/Codex at a member-specific home,
        // leaving the child untrusted and reintroducing shared mutable provider
        // state. The stable trust root is what survives a booting claude's stale
        // rewrite of the shared config; see trustClaudeWorkspace.
        (launch.agentTool === 'claude-code' && !directApiSessionProvider(launch, this.env))
          ? timer.time('seedClaudeTrust', () => this.seedClaudeTrust(sessionId, cwd, workdir.mode, manifest.project, env))
          : Promise.resolve(),
      ]);
      if (launch.agentTool === 'antigravity' && !this.env.TM8_AGENT_CMD?.trim()) {
        await isolateAntigravityMcpHome(manifestPath, env, agentMcpBridgeConfig(launch), cwd);
      }
      if (launch.agentTool === 'codex' && !directApiSessionProvider(launch, this.env)) {
        // After the manifest FILE: the session's Codex home sits beside it in
        // the private data layout that write established.
        await timer.time('codexHomeAndTrust', async () => {
          await isolateCodexMcpHome(manifestPath, env);
          await trustCodexWorkspace(cwd, env);
        });
      }

      // Names only. The manifest row is read by the UI and included in backups;
      // an ANTHROPIC_API_KEY value in there would outlive every rotation.
      //
      // The two prompts go down WITH the manifest, in the same write, because
      // this is the only moment they exist as data: a second later they are
      // argv on a child process and nothing can read them back. `task` is the
      // one actually handed to the PTY — including the Codex session marker —
      // so that a reader sees the real first user turn rather than the
      // pre-marker composer output.
      await timer.time('recordManifest', () => this.graph.recordManifest(auth, sessionId, manifest, envVarNames, {
        system: envelope.system,
        task,
      }, apiTranscriptHome ?? (launch.agentTool === 'claude-code'
        ? env.CLAUDE_CONFIG_DIR ?? join(env.HOME ?? homedir(), '.claude')
        : launch.agentTool === 'codex'
          // The home the child RUNS with, not `env.CODEX_HOME` as it stood
          // when composed: `isolateCodexMcpHome` (above) repointed CODEX_HOME
          // at this session's own home before the PTY exists, and that is
          // where Codex writes the rollouts resume and the transcript reader
          // look for.
          ? codexMcpHomeFor(manifestPath)
          : null)));
      const briefingPhase = this.reportBootPhase(auth, sessionId, 'briefing');

      // R1 (W10a): the manifest was recorded under the recorder's lock, but a
      // credential can be revoked or switched to private between that commit
      // and here. Ask again before a child exists to hold the key; the
      // post-spawn check below still closes the window after it.
      await timer.time('credentialRecheckBeforePty', () => this.assertSpaceCredentialsStillActive(auth, sessionId, spaceCredentialIds));
      // A session stopped while it was briefed gets no process at all.
      throwIfStopped(await briefingPhase);

      // --- agent --------------------------------------------------------------
      // A kept launch waits for its host, and when tm8 stops it waits for the
      // next tm8 (491). Once it has begun nobody begins it a second time.
      const begins = async (): Promise<boolean> => begun || (begun = await this.graph.launchBegins(auth, sessionId));
      if (!begun) await this.hosts?.whenBack();
      if (!begun && this.goingDown) {
        throw new SpawnError('tm8 is stopping. The next one starts this agent.', 'conflict', { sessionId, reason: 'going_down' });
      }
      if (positionalTask && !(await begins())) {
        throw new SpawnError(`work session ${sessionId} was stopped while it was starting`, 'conflict', { sessionId, reason: 'boot_cancelled' });
      }

      // Prompts accepted between here and the PTY being live must not be
      // dropped on the floor; the handoff parks them in the bounded FIFO and
      // spawnIfAbsent drains it.
      this.pty.beginPromptHandoff(sessionId);
      let firstPromptOutcome: Promise<PromptSettlementResult> | undefined;
      // `positionalTask` already put the assignment in the command line; queuing
      // it here as well would deliver the same first turn twice.
      if (this.promptSettlement && !positionalTask) {
        const deliveryId = `spawn:${sessionId}:${randomUUID()}`;
        firstPromptDeliveryId = deliveryId;
        // Registration MUST precede queue admission: a same-tick settlement
        // must already have somewhere to land (PromptSettlementWaiter's law).
        firstPromptOutcome = this.promptSettlement.awaitOutcome(deliveryId);
        const queued = await timer.time('queueFirstPrompt', () => this.pty.deliverPrompt(
          sessionId,
          task,
          'send',
          deliveryId,
          true,
          begins,
        ));
        if (!queued) {
          this.promptSettlement.cancel(deliveryId);
          throw new SpawnError(
            `initial task prompt was refused by the delivery queue for session ${sessionId}`,
            'conflict',
            { sessionId },
          );
        }
      }
      const { reused } = timer.timeSync('ptySpawn', () => this.pty.spawnIfAbsent({
        sessionId,
        command,
        cwd,
        env,
        ...(request.cols ? { cols: request.cols } : {}),
        ...(request.rows ? { rows: request.rows } : {}),
        tag: { kind: 'agent', ...(positionalTask ? {} : { typed: true }) },
        space: request.spaceId,
      }));
      agentBegins?.();
      this.wakeTerminalWaiters(sessionId);

      // Arm the watcher before the first post-spawn await. A very short-lived
      // child can exit while the running transition is in flight; registering
      // after that await creates a gap where the PTY entry and its exit evidence
      // have already been removed before we begin watching.
      const bootSettlement = this.pty.waitForBootSettlement(sessionId, this.bootSettlementMs);
      // A claude with no login boots into its first-run onboarding, where the
      // first prompt can never land: the settlement wait below would run its
      // whole budget and the lane would sit there. Watch for that screen WHILE
      // waiting, and fail by name the moment it is up.
      const onboarding = (launch.agentTool === 'claude-code' && !directApiSessionProvider(launch, this.env)) && !reused
        ? this.detectClaudeOnboarding(sessionId)
        : null;
      // Reported while the settlement window runs, and awaited before
      // `running`, which must not overtake it on the row.
      const agentPhase = this.reportBootPhase(auth, sessionId, 'agent');
      let earlyExit: Awaited<typeof bootSettlement>;
      let promptOutcome: PromptSettlementResult | 'onboarding';
      try {
        await timer.time('credentialRecheckAfterPty', () => this.assertSpaceCredentialsStillActive(auth, sessionId, spaceCredentialIds));
        [earlyExit, promptOutcome] = await timer.time('bootAndFirstPromptSettlement', () => Promise.all([
          bootSettlement,
          Promise.race([
            firstPromptDeliveryId && firstPromptOutcome
              ? this.waitForFirstPromptSettlement(firstPromptDeliveryId, firstPromptOutcome)
              : Promise.resolve<PromptSettlementResult>({ outcome: 'delivered' }),
            ...(onboarding
              ? [onboarding.seen.then((seen) => (seen ? ('onboarding' as const) : new Promise<never>(() => {})))]
              : []),
            // A session stopped around its PTY spawn: the refused report ends
            // the wait at once, and the catch kills the process.
            agentPhase.then((stopped) => (stopped ? Promise.reject(stopped) : new Promise<never>(() => {}))),
          ]),
        ]));
      } finally {
        onboarding?.stop();
      }
      if (promptOutcome === 'onboarding') {
        throw new SpawnError(
          `${AGENT_ONBOARDING_SCREEN}: Claude Code started its first-run onboarding (theme picker / login), ` +
            `so the login this session runs on is missing. Log in as the server's OS user ` +
            `(claude auth login), or launch on a member or space credential.`,
          'invalid_input',
          { sessionId, reason: AGENT_ONBOARDING_SCREEN },
        );
      }
      if (earlyExit) {
        bootExit = earlyExit;
        throw endedAtBoot(sessionId, earlyExit, this.bootSettlementMs);
      }
      if (promptOutcome.outcome !== 'delivered') {
        throw new SpawnError(
          `initial task prompt did not settle as delivered for session ${sessionId}: ` +
            `${promptOutcome.reason ?? 'unknown outcome'}`,
          'internal',
          { sessionId, reason: promptOutcome.reason ?? 'unknown' },
        );
      }
      throwIfStopped(await agentPhase);

      // --- live ---------------------------------------------------------------
      // `running` now means both process survival and first-turn submission;
      // the same write moves the boot phase to `live` (404).
      await timer.time('transitionRunning', () => this.graph.transition(auth, { sessionId, status: 'running' }));

      this.logger?.info('SpawnService: session spawned', { sessionId, cwd, reused });
      this.notifySessionLive(sessionId, 'spawn');
      if ((launch.agentTool === 'claude-code' && !directApiSessionProvider(launch, this.env)) && !reused) {
        this.watchWorkspaceTrust(sessionId, manifestPath, manifest, env);
      }

      const timings = this.logSpawnTimings(timer, sessionId, 'running');
      return {
        ok: true,
        result: {
          sessionId, manifestPath, manifest, command, cwd, envVarNames, reused,
          commandResult: admitted.commandResult, ...admitted.spawnFacts,
          launchFacts: spawnLaunchFacts(manifest.launch, launch.accessModeSource, request.parentSessionId ?? null),
          timings,
        },
      };
    } catch (error) {
      // Whoever waits on this terminal hears the failure now, not after the
      // cleanup below, and is never told a PTY about to be killed is live.
      this.wakeTerminalWaiters(sessionId, error instanceof Error ? error.message : String(error));
      // tm8 stops, and the next one starts this agent from the beginning.
      if (!begun && this.goingDown) {
        this.sessionAuth.delete(sessionId);
        return { ok: false, error };
      }
      // The row exists and the graph believes a session is spawning. Leaving it
      // there would burn a slot against the concurrency cap forever, so mark it
      // failed — the same write moves its boot phase to `failed` and says why —
      // and do not let a cleanup failure mask the original error, which is the
      // one that explains what happened. Every step is guarded on its own: one
      // that throws must neither skip the rest nor turn this boot's outcome
      // into a rejection nobody is awaiting.
      const cleanup = async (step: string, run: () => unknown): Promise<void> => {
        try {
          await run();
        } catch (cleanupError) {
          this.logger?.error(
            `SpawnService: boot cleanup step failed (${step})`,
            cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError)),
            { sessionId },
          );
        }
      };
      await cleanup('failSession', () => this.failSession(auth, sessionId, error, bootExit));
      if (firstPromptDeliveryId) {
        const deliveryId = firstPromptDeliveryId;
        await cleanup('cancelFirstPrompt', () => this.promptSettlement?.cancel(deliveryId));
      }
      // A failure after the child exists must not leave an unowned process. The
      // notifying kill also abandons a queued first prompt if spawn itself
      // threw before the PTY was installed, closing the handoff residue.
      await cleanup('kill', () => this.pty.kill(sessionId));
      // §4.8: the lease is released, and the WORKTREE IS PRESERVED. A failed
      // spawn is evidence about a process, not about a checkout — and a
      // checkout may already hold work. Removing it here would be the delete
      // §6.3 forbids, arrived at through the back door. A checkout that never
      // got made was already settled by `materializeWorktree`.
      if (worktree && leased) {
        await cleanup('releaseWorktreeLease', () => this.graph.releaseWorktreeLease(auth, worktree.worktreeId));
      }
      // The session is dead; its space key must not outlive it on disk.
      await cleanup('scrubSessionSecrets', () => this.scrubSessionSecrets(sessionId));
      // R14: nor its agent token in auth_sessions.
      if (agentTokenIssued) await cleanup('revokeAgentToken', () => this.revokeAgentToken(auth, sessionId));
      this.sessionAuth.delete(sessionId);
      this.logSpawnTimings(timer, sessionId, 'failed', error);
      return { ok: false, error };
    } finally {
      if (worktree) this.bootingWorktrees.delete(worktree.worktreeId);
      this.bootingSessions.delete(sessionId);
      this.wakeTerminalWaiters(sessionId);
    }
  }

  /**
   * The lane phase's workdir half. A worktree is checked out (`git worktree
   * add`, or a warm lane, under the Git lock) and then published — step 7
   * (§4.8): the lease and the association need the session id, so they are the
   * one part of the saga that cannot run before the row exists. `ready` is
   * last: it is the claim that this checkout is usable, and claiming it before
   * the lease is held would let a second spawn take a worktree this one is
   * about to boot into. A scratch directory is created. The lane fact (107) is
   * recorded either way, before the PTY exists, so even a session that dies in
   * its boot window already answers "what branch was I on".
   */
  private async prepareLane(auth: GraphAuth, admitted: AdmittedLaunch, onLeased: () => void): Promise<void> {
    const { sessionId, worktree, workdir, context, cwd } = admitted;
    if (worktree) {
      await this.materializeWorktreeFor(auth, admitted, worktree);
      // Only a checkout that exists has a branch to claim; the reservation
      // named it, so no probe.
      await this.captureCheckoutBranch(auth, sessionId, worktree.branch);
      await this.graph.acquireWorktreeLease(auth, worktree.worktreeId, sessionId);
      onLeased();
      await this.graph.linkSessionToWorktree(auth, {
        spaceId: context.spaceId,
        sessionId,
        worktreeId: worktree.worktreeId,
      });
      await this.graph.setWorktreeAllocationState(auth, {
        worktreeId: worktree.worktreeId,
        state: 'ready',
      });
      return;
    }
    if (workdir.mode === 'project') {
      // Project mode asks the SHARED checkout what it has right now; a non-repo
      // or detached HEAD answers null, which is recorded as "no claim".
      const branch = await detectCheckoutBranch(workdir.path);
      if (branch !== null) await this.captureCheckoutBranch(auth, sessionId, branch);
      return;
    }
    // Scratch has no repo by construction, and its directory is named for the
    // session; the trust seeding in the briefing needs it to exist.
    if (!context.project) await this.ensurePrivateScratchDirectory(cwd);
  }

  /**
   * The boot's first turn and the command line that carries it.
   *
   * The two halves stay SEPARATE all the way to the argv. `envelope.system`
   * configures the agent; `envelope.task` is its first user turn, and is what
   * actually makes it start. Concatenating them here is what left every real
   * agent idle at a REPL — see `withAgentPrompt`.
   *
   * The Codex marker: a Codex rollout records nothing of the child's env and
   * carries the system prompt as config, not a message — so the ONLY durable
   * link between this tm8 session and its rollout file is a marker in the first
   * user turn. That marker is what resume's capture scan matches
   * (native-session.ts). Claude needs none: its id is pre-minted.
   *
   * THE FIRST TURN RIDES IN ARGV wherever the binary accepts one, because a
   * prompt that is already in the process cannot be lost to a boot race. The
   * alternative — launch an idle REPL and type the task into the TUI once it
   * looks quiet — is what produced sessions that reported `running` with an
   * empty composer and an agent that never received its assignment. See
   * `withAgentPrompt`'s production note for the evidence. Only a launch this
   * cannot configure (echo-agent, an operator `TM8_AGENT_CMD` wrapper) still
   * needs the PTY to carry its first turn, and `positionalTask` is the single
   * source of truth for which case we are in — so the task is delivered exactly
   * once, never zero times and never twice.
   */
  private firstTurnCommand(
    envelope: PromptEnvelope,
    baseCommand: string,
    sessionId: string,
    request: SpawnRequest,
    launch: ResolvedLaunchConfig,
    routedTaskIds: string[] | undefined,
  ): { task: string; command: string; positionalTask: boolean } {
    const turn = routedTaskIds
      ? `${firstTurn(envelope, sessionId, request)}\n${routingTurn(routedTaskIds, sessionId)}`
      : firstTurn(envelope, sessionId, request);
    const task = launch.agentTool === 'codex' ? `${turn}\n<tm8_session_id>${sessionId}</tm8_session_id>` : turn;
    const positionalTask = supportsPositionalPrompt(launch, this.env);
    const command = withAgentPrompt(
      baseCommand,
      { system: envelope.system, task: positionalTask ? task : '' },
      launch,
      this.env,
    );
    return { task, command, positionalTask };
  }

  /**
   * Record that the boot reached `phase` (404), on the row, where the launching
   * page and `tm8 session spawn` read it through the ordinary `entity.upsert`.
   *
   * NEVER REJECTS, so a report can be in flight while the next phase's work
   * runs. It resolves the error that must stop the boot — the row refused the
   * report (23514) because the session's boot already ended: it was stopped or
   * reaped while it booted — and null otherwise. Any other failure costs only
   * the progress report: it is logged, and the boot carries on.
   */
  private async reportBootPhase(
    auth: GraphAuth,
    sessionId: string,
    phase: BootProgressPhase,
  ): Promise<SpawnError | null> {
    try {
      await this.graph.transition(auth, { sessionId, status: 'spawning', bootPhase: phase });
      return null;
    } catch (error) {
      if (sqlStateOf(error) === '23514') {
        return new SpawnError(
          `work session ${sessionId} was stopped while it was starting (at ${phase})`,
          'conflict',
          { sessionId, reason: 'boot_cancelled', bootPhase: phase },
        );
      }
      this.logger?.warn?.('SpawnService: could not record a boot phase', {
        sessionId,
        bootPhase: phase,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * The workdir path a session's row records, for a replay that must answer
   * with the ORIGINAL launch's checkout. A row that cannot be read keeps the
   * replay answering — it boots nothing either way — with what this call has.
   */
  private async recordedWorkdirPath(auth: GraphAuth, sessionId: string, fallback: string): Promise<string> {
    try {
      return (await this.graph.loadWorkSessionForResume(auth, sessionId)).workdirPath ?? fallback;
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not read a replayed session\'s workdir path', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return fallback;
    }
  }

  /** Settle a reservation nothing will boot into. Nothing is on disk, so `failed` is the whole repair. */
  private async abandonReservation(
    auth: GraphAuth,
    worktreeId: string,
    failureCode: 'spawn_refused' | 'spawn_replayed',
    error: unknown,
  ): Promise<void> {
    this.bootingWorktrees.delete(worktreeId);
    await this.graph
      .setWorktreeAllocationState(auth, {
        worktreeId,
        state: 'failed',
        failureCode,
        ...(error ? { failureDetail: { message: error instanceof Error ? error.message : String(error) } } : {}),
      })
      .catch(() => undefined);
  }

  /**
   * execution.terminal.start — a VANILLA TERMINAL (101).
   *
   * ===========================================================================
   * WHY THIS LIVES ON `SpawnService` WHEN IT SPAWNS NO AGENT
   * ===========================================================================
   *
   * Because of ONE field: `sessionAuth`. Read its docstring above — it is not a
   * cache, it is the only way anything can write a session's exit transition to
   * the graph. `work_session_transition` goes through `require_space_member`,
   * which needs an identity, and a PTY exiting three hours later has none. A
   * shell session registered anywhere else would exit into
   * `handlePtyExit`'s "no captured claims — expect a ghost session" branch: the
   * row stays `running` forever and the UI paints a dead shell as live.
   *
   * That is exactly the residual `credentials/` accepted (083's header states
   * it: an absent member's login row reads `running` forever, and read models
   * must therefore derive connection state from `credential_sessions` instead).
   * A login terminal can live with it because it has a TTL and its own ledger
   * to be honest from. A vanilla terminal has neither — its `status` IS the
   * answer to "is this shell alive" — so it goes through the single writer,
   * which means it goes through this map, which means it goes through this
   * class. Everything else this method needs it gets for free from the same
   * decision: `terminate`, `handlePtyActivity`, `handlePtyExit` and
   * `reconcileNodeGhosts` are all keyed by session id and ask no questions
   * about kind.
   *
   * ===========================================================================
   * WHAT IT DOES NOT DO, ENUMERATED AGAINST `spawn()` ABOVE
   * ===========================================================================
   *
   * No `loadSpawnContext` (no persona, no skills, no memory working set), no
   * `resolveLaunchConfig`, no `resolveInteractionProfile` and no pin, no
   * `issueWorkSessionAgentToken`, no `composeManifest`, no `writeManifestFile`,
   * no `recordManifest`, no `composePrompt`, no `assertAgentRuntime`, no
   * sandbox preflight, no worktree provisioning, and — the one with a visible
   * failure mode — NO `trustClaudeWorkspace`/`trustCodexWorkspace`. Those two
   * write into an agent CLI's config home to pre-answer a trust dialog that
   * only that CLI raises. Running them for a session with no agent would at
   * best write a trust record nothing reads, and at worst mark a directory
   * trusted on the member's behalf because they opened a shell in it.
   *
   * There is also no boot-settlement window. It exists so a spawn does not
   * report success for an agent CLI that exits 127 a moment later; a login
   * shell that dies instantly is a broken node, not a mistyped launch config,
   * and the honest report for it is the same exit transition every other death
   * takes rather than a synthesized launch error.
   */
  /** Capture server-derived claims before a tool PTY can produce an exit event. */
  adoptToolSession(auth: GraphAuth, sessionId: string): void {
    this.sessionAuth.set(sessionId, auth);
    this.toolSessions.add(sessionId);
  }

  /**
   * A host kept this session while tm8 was away. From here on this process writes about it, in the name of the
   * person it works for: what it does, and how it ends. Said before its terminal is taken over, because it may
   * have ended meanwhile. Null: that person has no access any more, and nobody writes in his name.
   */
  adoptSession(auth: GraphAuth | null, sessionId: string): void {
    if (auth !== null) this.sessionAuth.set(sessionId, auth);
  }

  /**
   * tm8 went down while it was starting this session. The process is there, and what it has to do went in with the
   * command, so the launch has succeeded.
   */
  async finishLaunch(sessionId: string): Promise<void> {
    const auth = this.sessionAuth.get(sessionId);
    if (auth === undefined) return;
    await this.graph.transition(auth, { sessionId, status: 'running' });
    this.notifySessionLive(sessionId, 'spawn');
  }

  /**
   * What a terminal of a tenant's Space needs, or why it cannot have it: its host is here, its project folder lies in the
   * tenant's folder, and its environment comes from what the host said of itself.
   */
  private tenantShell(tenant: Tenant, spaceId: string, projectDir: string | null): { env: NodeJS.ProcessEnv } {
    const away = this.hosts?.awayFor ? this.hosts.awayFor(spaceId) : `tm8 runs no hosts here, and the programs of this Space run only in the host of ${tenant.user}.`;
    if (away !== null) throw new SpawnError(away, 'internal', { reason: 'host_away', tenant: tenant.user });
    if (projectDir !== null && !this.tenants!.holds({ ...tenant, root: tenant.home }, projectDir)) {
      throw new SpawnError(`This project's folder (${projectDir}) is not in the home of ${tenant.user} (${tenant.home}). A terminal of this Space opens only there.`,
        'invalid_input', { reason: 'outside_tenant', tenant: tenant.user });
    }
    const hello = this.hosts?.helloOf?.(tenant);
    if (!hello) throw new SpawnError(`tm8 cannot reach the host of ${tenant.user}. It goes on trying.`, 'internal', { reason: 'host_away', tenant: tenant.user });
    return { env: { HOME: hello.home, USER: hello.user, LOGNAME: hello.user, SHELL: hello.shell, PATH: hello.path, LANG: hello.language } };
  }

  /** The branch of a tenant's checkout, asked through its host: git there runs what the repository names, as that tenant. */
  private async tenantBranch(cwd: string): Promise<string | null> {
    try {
      const result = await this.folders.git(cwd, ['branch', '--show-current']);
      const branch = result.code === 0 ? result.stdout.trim() : '';
      return branch === '' ? null : branch;
    } catch {
      return null;
    }
  }

  async startShell(auth: GraphAuth, request: ShellSessionRequest): Promise<ShellSessionResult> {
    this.assertMayStart();
    const context = await this.graph.loadShellContext(auth, {
      spaceId: request.spaceId,
      projectId: request.projectId,
    });
    // A tenant's Space: the terminal runs in its host, as its user, in its folder. Refused before any row exists when
    // that cannot be: a terminal of this Space never runs as tm8's own user.
    const tenant = this.tenants?.forSpace(request.spaceId) ?? null;
    // A folder among the customers' folders is never a terminal of another Space.
    if (!tenant && context.project && this.tenants?.touches(context.project.workingDir)) {
      throw new SpawnError(`This project's folder (${context.project.workingDir}) lies among the folders of tm8's customers, and this Space is not that customer's.`,
        'forbidden', { reason: 'tenant_folder' });
    }
    const asTenant = tenant ? this.tenantShell(tenant, request.spaceId, context.project?.workingDir ?? null) : null;

    // Re-asserted here for the same reason `resolveWorkdir` re-asserts it: the
    // DB CHECK already enforces this shape, and a future direct-write path must
    // not be able to quietly hand a PTY a relative or traversing cwd.
    if (context.project) {
      const dir = context.project.workingDir;
      if (!dir.startsWith('/') || dir.includes('..')) {
        throw new SpawnError('project working directory is not a safe absolute path', 'internal', {
          projectId: context.project.id,
        });
      }
    }

    const { sessionId, commandResult, replayed } = await this.graph.createShellSession(auth, {
      ...request,
      // Resolved, for the reason `spawn` gives: `start_shell_session` reads
      // `public.projects` by folder id, and the request may name the entity.
      projectId: context.project?.id ?? null,
      nodeId: this.nodeId,
      // Recorded so the row says where the shell actually is. Null for a
      // projectless terminal rather than the `.../pending` placeholder
      // `execution_spawn` writes — see the migration for why.
      workdirPath: context.project ? context.project.workingDir : null,
    });

    // A projectless terminal's directory is named for the session, which only
    // exists now — the same re-resolution `spawn()` does, and for the same
    // reason: the row must record the path the PTY will actually use.
    const cwd = context.project
      ? context.project.workingDir
      : join(tenant?.home ?? this.dataDir, 'scratch', sessionId);

    const launcher = new ShellSessionLauncher({
      pty: this.pty,
      baseUrl: this.baseUrl,
      // A tenant's terminal gets the home, user, shell and path its host runs with, and nothing of tm8's own.
      env: asTenant?.env ?? this.env,
      ...(this.logger ? { logger: this.logger } : {}),
    });

    // A ledger replay is a transport retry of the original result, not
    // permission to start a second shell under the same id. Unlike `spawn()`'s
    // replay branch — which has to recompose a manifest to answer with — there
    // is nothing to rebuild here, so the answer is the recorded result and the
    // reattach state of whatever PTY is (or is not) already live.
    if (replayed) {
      const shell = resolveLoginShell(this.env);
      return {
        sessionId,
        shell,
        command: loginShellCommand(shell),
        cwd,
        envVarNames: [],
        reused: launcher.hasLiveTerminal(sessionId),
        commandResult,
      };
    }

    this.sessionAuth.set(sessionId, auth);
    // The OOM baseline, captured with the claims because it is the same kind
    // of launch-time bookkeeping and must exist before the PTY can die (171).
    this.oomKillAtSpawn.set(sessionId, await readOomKillCount());
    let launchedPty = false;
    try {
      if (!context.project) await this.ensurePrivateScratchDirectory(cwd);

      const launched = launcher.launch({
        sessionId,
        cwd,
        space: request.spaceId,
        ...(request.cols ? { cols: request.cols } : {}),
        ...(request.rows ? { rows: request.rows } : {}),
      });

      launchedPty = true;

      await this.graph.transition(auth, { sessionId, status: 'running' });

      // The lane fact (107) for a project terminal: the SHARED checkout's
      // current branch. A scratch terminal has no repo — nothing to probe,
      // and NULL already says so. Best-effort like every lane-fact write.
      if (context.project) {
        await this.captureCheckoutBranch(auth, sessionId, tenant ? await this.tenantBranch(cwd) : await detectCheckoutBranch(cwd));
      }

      return {
        sessionId,
        shell: launched.shell,
        command: launched.command,
        cwd,
        envVarNames: Object.keys(launched.env).sort(),
        reused: launched.reused,
        commandResult,
      };
    } catch (error) {
      // KILL THE PTY IF IT IS ALREADY UP, and this is not the same call `spawn`
      // makes. If the launch succeeded and the `running` transition then threw,
      // the row is about to be marked `failed` and the claims dropped — but the
      // shell would stay alive with nothing claiming it. It cannot be reaped:
      // `reconcileNodeGhosts` skips any session that still has a live PTY, so a
      // boot-time sweep passes over it too. `spawn()` has the identical hole
      // and it matters less there, because an agent process eventually exits on
      // its own; A LOGIN SHELL RUNS FOREVER BY DESIGN. An orphaned interactive
      // shell as the tm8 OS user, unreachable and unreapable short of
      // restarting the node, is the one outcome this path must not produce.
      if (launchedPty) this.pty.kill(sessionId);
      // The row exists and the graph believes a session is spawning. Leaving it
      // there would burn a slot against the terminal cap forever.
      await this.failSession(auth, sessionId, error);
      this.sessionAuth.delete(sessionId);
      throw error;
    }
  }

  /**
   * execution.resume — bring THIS session back, conversation and all.
   *
   * Maestro-style same-session resume: the work_session row is resurrected
   * (`exited`/`failed` → `spawning` via `public.execution_resume`, the one
   * legal exception to the terminal-sink law) and the agent is relaunched with
   * the provider's OWN resume flag against the stored native session id —
   * `claude --resume <uuid>` / `codex resume <id>`. The provider restores the
   * conversation history; tm8 re-applies only the static layer (system prompt,
   * model, permission posture, cwd), and deliberately does NOT re-send the
   * task turn — it is already the first message of the restored conversation.
   *
   * Ordering mirrors `spawn()` and is just as deliberate:
   *   1. read the stored session facts + refuse everything non-resumable
   *   2. resolve the native id — Codex's rollout scan runs HERE, before any
   *      state changes, so a missing rollout refuses cleanly (fail-closed;
   *      never `--last`, never a silent fresh start)
   *   3. `execution_resume` — the status resurrection, cap check, ledger row
   *   4. recompose manifest/env, write the file
   *   5. spawn the PTY (no live PTY exists — step 1 refused if one did)
   *   6. transition to `running`
   */
  async resume(auth: GraphAuth, request: ResumeRequest): Promise<SpawnResult> {
    this.assertMayStart();
    let info = await this.graph.loadWorkSessionForResume(auth, request.sessionId);
    refuseForTenant(this.tenants, info.spaceId, 'Agents');
    const sessionId = info.sessionId;
    let bootExit: PtyExitInfo | undefined;
    // Cleanup owns only a child THIS invocation created. `spawnIfAbsent` can
    // legitimately discover a live PTY after the optimistic guard above (a
    // concurrent reattach/race) and answer `reused: true`; a later graph error
    // must not turn that unrelated failure into destruction of the healthy
    // process we merely found.
    let launchedPty = false;
    let spaceCredentialIds: string[] = [];

    if (this.pty.hasSession(sessionId)) {
      throw new SpawnError(
        `work session ${sessionId} already has a live terminal — nothing to resume`,
        'conflict',
        { sessionId },
      );
    }
    // A STALE session — the record says running/idle, this node owns it and
    // holds no PTY for it (checked just above) — is a ghost the reaper would
    // mark lost after `staleAfterMs`. Resuming it is the user asking for that
    // verdict now, so record it first (`failed / lost`, the same process fact
    // "Mark lost" writes) and carry on as for any failed session. A session
    // another node owns is NOT ours to call lost: its PTY may be live there.
    // `spawning` is excluded too — that is a launch between its row and its
    // first PTY, and calling it lost would race the very spawn in flight.
    // Nor is it ours when nobody asked (`comeBack`): then somebody was first.
    if (
      !request.comeBack
      && (info.status === 'running' || info.status === 'idle')
      && (info.nodeId == null || this.nodeId == null || info.nodeId === this.nodeId)
    ) {
      await this.markLost(auth, sessionId);
      this.ghostFirstSeen.delete(sessionId);
      info = { ...info, status: 'failed' };
    }
    if (info.status !== 'exited' && info.status !== 'failed') {
      throw new SpawnError(
        `work session ${sessionId} is '${info.status}' — only exited, failed or stale sessions can be resumed`
          + (info.status === 'running' || info.status === 'idle'
            ? ` (it is owned by node ${String(info.nodeId)}, not this one)`
            : ''),
        'conflict',
        { sessionId, status: info.status },
      );
    }
    if (!info.teamMemberId) {
      throw new SpawnError(
        `work session ${sessionId} has no linked Teammate — cannot reconstruct its launch`,
        'invalid_input',
        { sessionId },
      );
    }

    // The posture is the one launch fact `work_sessions` does NOT carry (the
    // row has model/mode/agent_tool and no permission column), so re-resolving
    // from the row alone silently demoted every resumed session to the persona
    // default — a session launched `fullAccess` came back on `auto` and stalled
    // on its first approval. The recorded manifest is where that fact is
    // durable, and resume does not rewrite it, so it still describes the launch.
    // Read BEFORE the context: the launch's selection lives there too, and
    // whether it rendered `<context_index>` (so the loader reads its headers).
    const recorded = await this.recordedPosture(auth, sessionId);
    const recordedPosture = request.comeBack ? heldToItsLogin(recorded.posture) : recorded.posture;
    // The launch's exact sets, replayed (design 01a0d348 §5.1). Without this a
    // resumed session came back on the edge defaults while its rewritten
    // manifest claimed it had never selected anything.
    const launchSelection = replayedSelection(recordedPosture);
    const resumeIndex = contextIndexForResume(this.env, recordedPosture?.contextIndex ?? null);

    const context = await this.graph.loadSpawnContext(auth, {
      spaceId: info.spaceId,
      teamMemberId: info.teamMemberId,
      projectId: info.projectId,
      taskIds: info.taskIds,
      // The stored parent, resolved the same way spawn resolves it. A resumed
      // worker must be told the same thing about its return address as it was
      // told at launch — and the kind is re-READ rather than taken from the
      // recorded manifest, because a chat that has since been deleted should
      // stop being described as one.
      parentSessionId: info.parentSessionId,
      ...(launchSelection.selection ? { selection: launchSelection.selection, selectionReplay: true } : {}),
    });

    // The stored row IS the request: same precedence chain as spawn, fed the
    // facts the session was actually launched with, so the two paths resolve
    // identically and cannot drift.
    const syntheticRequest: SpawnRequest = {
      spaceId: info.spaceId,
      teamMemberId: info.teamMemberId,
      parentSessionId: info.parentSessionId,
      projectId: info.projectId,
      taskIds: info.taskIds,
      mode: info.mode,
      model: info.model,
      agentTool: info.agentTool,
      // On no row, like the posture: without it a session started at `max` came back at the tool's default.
      reasoningEffort: recordedPosture?.reasoningEffort ?? null,
      title: info.title || null,
      clientMutationId: request.clientMutationId ?? null,
      ...(launchSelection.selection ? { selection: launchSelection.selection } : {}),
      ...(launchSelection.selectionReasons ? { selectionReasons: launchSelection.selectionReasons } : {}),
      ...(launchSelection.invalid ? { selectionReplayInvalid: true } : {}),
      ...(launchSelection.contextBudgets ? { contextBudgets: launchSelection.contextBudgets } : {}),
      ...this.resumedConnectors(auth, sessionId, recordedPosture),
    };
    // NOT routed. A resume continues a conversation the agent already has, and
    // switching models underneath it would hand a transcript written by one
    // model to another — the native session id in `--resume` belongs to the
    // model that created it. Resume replays the recorded posture, full stop.
    const launch = resolveLaunchConfig(syntheticRequest, context, this.env, recordedPosture);
    const commandNetwork = resolveCommandNetworkPolicy(launch, this.env);
    // After the launch resolves, so a resumed dispatcher reads its roster by
    // the mode it runs in, exactly as its spawn did.
    applyDispatcherTeammates(context, launch.mode);
    if (resumeIndex) await this.loadIndexHeaders(auth, context, launch.mode);

    if (directApiSessionProvider(launch, this.env)) {
      throw new SpawnError(
        'A Grok or Kimi session keeps its conversation in the running terminal and cannot be resumed; start a new session.',
        'invalid_input',
        { sessionId, agentTool: launch.agentTool },
      );
    }
    if (launch.agentTool !== 'claude-code' && launch.agentTool !== 'codex') {
      throw new SpawnError(
        `agent tool '${launch.agentTool}' has no resume-by-id contract`,
        'invalid_input',
        { sessionId, agentTool: launch.agentTool },
      );
    }
    if (this.env.TM8_AGENT_CMD?.trim()) {
      throw new SpawnError(
        'resume is not supported under a TM8_AGENT_CMD operator wrapper — tm8 cannot know its resume flags',
        'not_implemented',
        { sessionId },
      );
    }

    // WORKTREE FIRST, and it is the whole point of this block.
    //
    // Resume used to compute this as `context.project.workingDir` outright,
    // which sent every resumed WORKTREE session back into the SHARED checkout
    // while the manifest below still emitted `mode: 'worktree'`. Nothing showed
    // it: the branch probe reads `info.workdirPath`, so `checkoutBranch` stayed
    // right while the cwd was wrong, and the session committed to whatever
    // branch the shared checkout happened to be parked on. §7.4's first
    // prohibition — a session told it is isolated and running in the shared
    // checkout — arrived through resume rather than through spawn.
    //
    // The row is the authority here, NOT `resolveWorkdir`: re-resolving would
    // re-run the request-time DECISION (persona defaults, a policy that has
    // since changed) and could legitimately answer a different mode than the
    // one this conversation's files actually live in. A resume restores a
    // place; it does not choose one.
    //
    // Project cwd is still re-read from the graph (it may legitimately have
    // moved); a scratch cwd is named for the SESSION id, which resume shares —
    // so the conversation's own files are still there.
    const worktreeCwd = info.workdirMode === 'worktree' ? info.workdirPath : null;
    if (info.workdirMode === 'worktree' && worktreeCwd === null) {
      throw new SpawnError(
        `work session ${sessionId} is recorded as an isolated worktree but its row carries no ` +
          `workdir path — refusing to resume it into the shared checkout`,
        'conflict',
        { sessionId, workdirMode: info.workdirMode },
      );
    }
    // A reclaimed checkout REFUSES, and refuses BEFORE `resumeWorkSession`
    // touches the row. Falling through to the project directory is precisely
    // the defect above; making that fallback unreachable is what keeps it from
    // coming back.
    if (worktreeCwd !== null && !(await isDirectory(worktreeCwd))) {
      throw new SpawnError(
        `the worktree for session ${sessionId} is gone — '${worktreeCwd}' is no longer a ` +
          `directory. Refusing to resume: an isolated session must not silently reland in the ` +
          `shared checkout.`,
        'not_found',
        { sessionId, workdirPath: worktreeCwd },
      );
    }
    const cwd =
      worktreeCwd ??
      (context.project ? context.project.workingDir : join(this.dataDir, 'scratch', sessionId));
    if (request.comeBack && recordedPosture) {
      assertAsItWas(info, recordedPosture, launch, cwd);
      assertItsSandbox(recordedPosture, await this.sandboxFor(launch));
    }

    // Resolve the native id BEFORE any state change (fail-closed, maestro's
    // codex_resume_id_unavailable pattern). Claude ids are pre-minted at spawn,
    // so a missing one means the session predates resume support — refuse
    // honestly rather than silently launching a fresh conversation. Codex ids
    // are captured lazily from the rollout here, then recorded write-once so
    // the scan never runs twice.
    let nativeSessionId = info.nativeSessionId;
    if (!nativeSessionId && launch.agentTool === 'codex') {
      const configDirs = [...new Set([
        ...(info.agentConfigDir ? [info.agentConfigDir] : []),
        ...await knownAgentConfigDirs({
          agentTool: launch.agentTool,
          dataDir: this.dataDir,
          home: this.env.HOME ?? homedir(),
          sessionId,
        }),
      ])];
      for (const configDir of configDirs) {
        nativeSessionId = await resolveCodexNativeSessionId({
          home: this.env.HOME ?? homedir(),
          configDir,
          tm8SessionId: sessionId,
          cwd,
        });
        if (nativeSessionId) break;
      }
      if (nativeSessionId) {
        // Write-once refusing this id means the row already names a DIFFERENT
        // conversation — two rollouts claiming one session. Resuming on the id
        // we just scanned would attach to a conversation the graph does not
        // agree is ours, so refuse instead of guessing which one is right.
        const stored = await this.graph.recordNativeSessionId(auth, sessionId, nativeSessionId);
        if (!stored) {
          throw new SpawnError(
            `work session ${sessionId} already has a different native session id recorded — ` +
              `the Codex rollout scan found '${nativeSessionId}', which contradicts it. ` +
              `Refusing to resume against an ambiguous conversation.`,
            'conflict',
            { sessionId, agentTool: launch.agentTool },
          );
        }
      }
    }
    if (!nativeSessionId) {
      throw new SpawnError(
        launch.agentTool === 'codex'
          ? `no Codex rollout in this session's Codex home or the node's known Codex homes could be proven to belong to session ${sessionId} — refusing to resume a different or fresh conversation`
          : `work session ${sessionId} has no recorded native session id (spawned before resume support) — it cannot be resumed`,
        'conflict',
        { sessionId, agentTool: launch.agentTool },
      );
    }

    // A Claude session that ended before Claude saved its first turn has an id
    // and no conversation. `claude --resume <id>` then exits 1 a few seconds
    // in, which a caller reads as "the runner fails at startup" and retries.
    // Refuse before any state change, and say what to do instead.
    // Only where the session's own Claude home is on this disk, so the absence
    // is a measured fact about that home, not about a node that never had it.
    const ownHome = launch.agentTool === 'claude-code' && info.agentConfigDir
      ? await stat(info.agentConfigDir).then((st) => st.isDirectory(), () => false)
      : false;
    if (ownHome) {
      const located = await locateTranscript({
        sessionId,
        agentTool: 'claude-code',
        home: this.env.HOME ?? homedir(),
        agentConfigDir: info.agentConfigDir ?? null,
        fallbackAgentConfigDirs: await knownAgentConfigDirs({
          agentTool: launch.agentTool,
          dataDir: this.dataDir,
          home: this.env.HOME ?? homedir(),
          sessionId,
        }),
        nativeSessionId,
        cwd,
      });
      const saved = located.found && await stat(located.path).then(() => true, () => false);
      if (!saved) {
        throw new SpawnError(
          `work session ${sessionId} ended before Claude saved its conversation, so there is nothing to resume — start a new session instead`,
          'conflict',
          { sessionId, agentTool: launch.agentTool, reason: 'no_saved_conversation' },
        );
      }
    }

    if (request.comeBack && this.goingDown) {
      throw new SpawnError('tm8 is going down, so nobody is brought back.', 'conflict', { reason: 'going_down' });
    }
    const { commandResult, replayed } = await this.graph.resumeWorkSession(auth, {
      sessionId,
      clientMutationId: request.clientMutationId ?? null,
      // THIS node is about to own the PTY, so it must own the row — a session
      // first spawned elsewhere migrates here on resume.
      nodeId: this.nodeId,
      ...(request.comeBack ? { comeBack: { endedAt: request.comeBack.endedAt, by: request.comeBack.by } } : {}),
    });
    // A successful resurrection supersedes any process-local cleanup retry left
    // from the prior run. Without this, a late retry could fail the new run.
    this.cancelFailedTransitionRetry(sessionId);

    const manifestPath = this.manifestPathFor(sessionId);
    // A ledger replay is a transport retry of the original resume result — not
    // permission to boot a second child. Mirrors spawn()'s replay branch.
    if (replayed) {
      const command = buildAgentCommand(launch, this.env);
      const manifest = composeManifest({
        sessionId,
        request: syntheticRequest,
        context,
        launch,
        commandNetwork,
        workdir: { mode: info.workdirMode, path: cwd },
        command,
        baseUrl: this.baseUrl,
      });
      return {
        sessionId,
        manifestPath,
        manifest,
        command,
        cwd,
        envVarNames: [],
        reused: true,
        commandResult,
      };
    }

    let agentTokenIssued = false;
    this.sessionAuth.set(sessionId, auth);
    // The OOM baseline, captured with the claims because it is the same kind
    // of launch-time bookkeeping and must exist before the PTY can die (171).
    this.oomKillAtSpawn.set(sessionId, await readOomKillCount());

    try {
      // §3.4 — one write-capable live session per worktree, re-asserted for the
      // NEW run. Resume never did this: the previous run's lease was either
      // still hanging off a dead session (see `handlePtyExit`) or had been
      // swept by reconciliation, and in the swept case a resumed session went
      // back into a checkout it held no claim on, where a fresh spawn was free
      // to take it out from under it.
      //
      // Re-acquiring a lease this session ALREADY holds is a success, not a
      // conflict: `acquire_worktree_lease` refuses only when the holder is
      // some OTHER session (081:282-284). A resume that refused because the
      // session still owned its own worktree would be a new bug.
      if (worktreeCwd !== null) {
        const allocation = await this.findWorktreeAllocation(
          auth,
          (row) => row.path === worktreeCwd,
        );
        if (allocation) {
          await this.graph.acquireWorktreeLease(auth, allocation.worktreeId, sessionId);
        } else {
          // Not fatal. The cwd fix above already put this session in the right
          // place, and the directory is provably there; an allocation this node
          // cannot see is a bookkeeping gap, not a reason to strand a
          // conversation. It IS worth saying out loud, because until it is
          // fixed nothing enforces exclusivity on that checkout.
          this.logger?.warn?.(
            'SpawnService: resumed worktree session has no allocation on this node — ' +
              'its checkout is unleased and nothing prevents a second session taking it',
            { sessionId, workdirPath: worktreeCwd, nodeId: this.nodeId },
          );
        }
      }

      // Re-pin the interaction profile for the new run; non-fatal on failure —
      // a resume that degrades to the core-default profile frame is strictly
      // better than one that refuses, because the restored conversation already
      // carries the agent's working context.
      let interactionProfile: InteractionProfilePinContext | undefined;
      try {
        const resolvedProfile = await this.graph.resolveInteractionProfile(auth, {
          spaceId: info.spaceId,
          teamMemberId: info.teamMemberId,
          interactionProfileId: null,
        });
        interactionProfile = await this.graph.recordInteractionProfilePin(
          auth,
          sessionId,
          resolvedProfile,
        );
      } catch (error) {
        this.logger?.warn?.('SpawnService: resume could not re-pin the interaction profile', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (!info.teamMemberId) {
        throw new SpawnError(
          `work session ${sessionId} has no related team member and cannot receive a session-bound credential`,
          'conflict',
          { sessionId },
        );
      }

      // Refresh the lane fact (107): a shared checkout may have changed
      // branches since the last run, and a lane branch may have been renamed.
      // Scratch has no repo by construction and keeps NULL.
      //
      // This probes `cwd` for BOTH repo modes now, and that is deliberate. It
      // used to read `info.workdirPath` for worktree mode and `cwd` for
      // project mode — a divergence that was invisibly load-bearing: it kept
      // the displayed branch correct while the cwd above was wrong, which is
      // exactly why the defect had no surface. One expression, one answer: the
      // branch reported is now the branch of the directory the PTY gets.
      const branchProbePath = info.workdirMode === 'scratch' ? null : cwd;
      if (branchProbePath !== null) {
        await this.captureCheckoutBranch(
          auth,
          sessionId,
          await detectCheckoutBranch(branchProbePath),
        );
      }
      const agentToken = await this.graph.issueWorkSessionAgentToken(
        auth,
        sessionId,
        info.teamMemberId,
      );
      agentTokenIssued = true;
      if (this.mcpBindings) launch.mcpSelections = await this.mcpBindings.bind(auth, {
        sessionId, spaceId: info.spaceId, teamMemberId: info.teamMemberId,
        targetIds: context.tasks.map(task => task.id), agentToken, resume: true,
        ...(request.comeBack ? { comeBack: true } : {}),
      });

      // Same pair on resume, with the credential this resume just minted: a
      // restored conversation gets a browser that connects, or none at all.
      launch.generalBrowser = await prepareGeneralBrowserSurface(this.generalBrowserProvider, auth, {
        sessionId, spaceId: info.spaceId, teamMemberId: info.teamMemberId,
        taskIds: context.tasks.map(task => task.id), cwd, resume: true,
      }, this.env, { baseUrl: this.baseUrl, token: agentToken });
      if (this.env.TM8_BROWSER_SIMPLE === '1' && !launch.generalBrowser) {
        this.logger?.warn?.('SpawnService: simple browser is enabled but this node has no usable loopback host grant — the resumed session gets no browser tool', { sessionId, baseUrl: this.baseUrl });
      }

      // NO --session-id on a resume invocation: the id is already Claude's, and
      // naming it twice (`--session-id` + `--resume`) is two flags to disagree.
      //
      // Resume gets the SAME sandbox preflight as a fresh spawn, because it
      // boots a real child on this node: a session that was sandboxed where it
      // first ran is not sandboxed by having been sandboxed before, and resume
      // is exactly the path that moves a session onto a different node.
      const sandbox = await this.resolveSandboxPosture(launch);
      // Re-resolved under the RESUMER's claims: membership, policy (A5) and
      // credential status are today's, the space key is re-read and re-seeded
      // from the current sealed value (D7), and a pinned or recorded id that
      // is no longer usable refuses rather than falling back (M8d).
      const credentials = await this.resolveSessionCredentials(
        auth,
        info.spaceId,
        sessionId,
        launch,
        agentToken,
        true,
      );
      spaceCredentialIds = credentials.spaceCredentialIds;
      const { credentialHome, gitHubCredential } = credentials;
      const connectorShadows = this.assertClaudeConnectors(auth, launch, credentials, cwd, true);
      credentials.launch.generalBrowser = launch.generalBrowser;
      await this.repointSpaceCredentials(auth, sessionId, credentials, recorded.unreadable);
      // R2 (session_credential_binding): re-entering `spawning` reset the binding to `pending`, which
      // cannot go `running`. Recorded from THIS run's resolution, after the
      // rows it rolls up were re-pointed and before a PTY exists.
      await this.graph.recordCredentialBinding(auth, sessionId, credentialBindingLaunch(credentials.launch));
      // Same harness surface as the fresh spawn: `withAgentResume` builds on
      // this base command, so the minimal-surface flags survive `--resume`.
      // Read once: the same lists build the argv and the manifest's record of
      // it, so the two cannot disagree about a plugin.
      const installedPlugins = this.installedClaudePluginsFor(launch, credentialHome?.configDir);
      const homeSkills = this.configHomeSkillsFor(launch, credentialHome?.configDir);
      let baseCommand = '';
      const manifest = composeManifest({
        agentConfigDir: credentialHome?.configDir ?? (launch.agentTool === 'codex' ? this.env.CODEX_HOME : this.env.CLAUDE_CONFIG_DIR),
        homeDir: this.env.HOME ?? homedir(),
        sessionId,
        request: syntheticRequest,
        context,
        launch: credentials.launch,
        commandNetwork,
        ...(interactionProfile ? { interactionProfile } : {}),
        workdir: { mode: info.workdirMode, path: cwd },
        command: (effectiveClaudePlugins, skillOverrides, noChrome) => (baseCommand = buildAgentCommand(launch, this.env, {
          sandboxUnavailable: sandbox.unavailable,
          installedClaudePlugins: installedPlugins,
          equippedClaudePlugins: effectiveClaudePlugins,
          connectorShadows,
          ...(skillOverrides ? { skillOverrides } : {}),
          ...(noChrome === false ? { noChrome } : {}),
        })),
        sandboxDegraded: sandbox.degradedReason,
        harness: this.managesClaudeHarness(launch) ? { installedPlugins, skills: homeSkills, projectKeys: this.projectSkillKeysFor(launch, cwd) } : null,
        contextIndex: resumeIndex,
        replayEffectivePlugins: recorded.posture?.effectivePlugins ?? null,
        replaySkillPlan: asRecordedSkillPlan(recorded.posture?.skillOverrides),
        baseUrl: this.baseUrl,
      });
      const envelope = composePrompt(manifest, { sessionId, baseUrl: this.baseUrl });
      const command = withAgentResume(
        baseCommand,
        envelope.system,
        launch,
        nativeSessionId,
        this.env,
        request.comeBack
          ? cameBackInjection({ sessionId, goOn: request.comeBack.goOn, gitHubLoginGone: credentials.launch.effectiveCredentialSources?.github === 'member' && !gitHubCredential })
          : '',
      );

      // Resolved on resume too, not just spawn: a member who connects their
      // identity between a session's spawn and its resume should get their own
      // credential on the way back up, and one that has been disconnected must
      // stop being injected. A resume that kept the launch-time answer would be
      // the one path where Ruling 3's "disconnect terminates" could be undone.
      const env = composeEnv(
        manifest,
        manifestPath,
        this.baseUrl,
        this.env,
        this.journalPathFor(sessionId),
        agentToken,
        credentialHome ?? undefined,
        gitHubCredential ?? undefined,
        credentials.launch.credentialSources.github,
        launch.generalBrowser,
      );
      Object.assign(env, harnessSurfaceEnv(launch));
      const envVarNames = Object.keys(env).sort();

      await this.assertAgentRuntime(baseCommand, launch, env);

      // The manifest FILE is rewritten (the agent re-reads it at boot); the
      // manifest ROW is not re-recorded — record_session_manifest documented
      // the original launch, and this resume's exact command is in the ledger.
      await this.writeManifestFile(manifestPath, manifest);

      if (!context.project) await this.ensurePrivateScratchDirectory(cwd);
      // Resume must seed the exact same member-scoped home as a fresh spawn,
      // with the same stable trust root and the same watchdog after exec.
      if (launch.agentTool === 'claude-code') {
        await this.seedClaudeTrust(sessionId, cwd, info.workdirMode, manifest.project, env);
      }
      if (launch.agentTool === 'codex') {
        await isolateCodexMcpHome(manifestPath, env);
        await trustCodexWorkspace(cwd, env);
      }

      // R1 (W10a): the manifest was recorded under the recorder's lock, but a
      // credential can be revoked or switched to private between that commit
      // and here. Ask again before a child exists to hold the key; the
      // post-spawn check below still closes the window after it.
      await this.assertSpaceCredentialsStillActive(auth, sessionId, spaceCredentialIds);

      this.pty.beginPromptHandoff(sessionId);
      const { reused } = this.pty.spawnIfAbsent({
        sessionId,
        command,
        cwd,
        env,
        ...(request.cols ? { cols: request.cols } : {}),
        ...(request.rows ? { rows: request.rows } : {}),
        tag: { kind: 'agent' },
        space: info.spaceId,
      });
      launchedPty = !reused;

      const bootSettlement = this.pty.waitForBootSettlement(sessionId, this.bootSettlementMs);
      await this.assertSpaceCredentialsStillActive(auth, sessionId, spaceCredentialIds);
      await this.graph.transition(auth, { sessionId, status: 'running' });

      const earlyExit = await bootSettlement;
      if (earlyExit) {
        bootExit = earlyExit;
        throw endedAtBoot(sessionId, earlyExit, this.bootSettlementMs);
      }

      this.logger?.info('SpawnService: session resumed', { sessionId, cwd, reused });
      this.notifySessionLive(sessionId, 'resume');
      if (launch.agentTool === 'claude-code' && !reused) {
        this.watchWorkspaceTrust(sessionId, manifestPath, manifest, env);
      }
      return { sessionId, manifestPath, manifest, command, cwd, envVarNames, reused, commandResult };
    } catch (error) {
      await this.failSession(auth, sessionId, error, bootExit, 'resume');
      if (launchedPty) this.pty.kill(sessionId);
      // A PTY this resume merely FOUND is healthy and still reads its key.
      if (!this.pty.hasSession(sessionId)) {
        await this.scrubSessionSecrets(sessionId);
        // R14: the re-minted agent token of a resume that never ran.
        if (agentTokenIssued) await this.revokeAgentToken(auth, sessionId);
      }
      this.sessionAuth.delete(sessionId);
      throw error;
    }
  }

  /**
   * Seed Claude's trust for `cwd` and its stable trust root, and its onboarding
   * flag for a logged-in home, immediately before exec. An `unverified` outcome means a concurrent rewrite kept dropping the
   * entry; the launch goes ahead and the watchdog is the backstop.
   */
  private async seedClaudeTrust(
    sessionId: string,
    cwd: string,
    workdirMode: string,
    project: Tm8Manifest['project'],
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const trustRoot = await resolveClaudeTrustRoot(cwd, workdirMode, this.dataDir, project).catch(() => null);
    const outcome = await trustClaudeWorkspace(cwd, env, { trustRoot });
    if (outcome === 'unverified') {
      this.logger?.warn?.('SpawnService: workspace trust entry did not survive re-assertion', {
        sessionId, cwd, trustRoot,
      });
    }
    // A home that already holds a login must not boot into Claude's first-run
    // login screen; see completeClaudeOnboarding.
    if ((await completeClaudeOnboarding(env)) === 'completed') {
      this.logger?.info('SpawnService: marked Claude onboarding complete for a logged-in config home', {
        sessionId,
      });
    }
  }

  /**
   * THE WORKSPACE-TRUST WATCHDOG (task 01a0d79e-1b86). Seeding can still lose
   * to a booting claude's stale rewrite of the shared config, and a lane that
   * lost it sits at the trust dialog forever: `idle`, no transcript, no report.
   * For `trustWatchdogMs` after exec this reads the PTY's screen, and if the
   * dialog is up it answers "Yes, I trust this folder" through the PTY, records
   * `launch.trustRecovered: true` in the manifest file, and logs it. A dialog
   * that survives every keystroke fails the lane with a NAMED reason instead
   * of leaving it idle. The decision itself is `decideTrustWatchdog`.
   *
   * Fire-and-forget: it never delays or fails the launch it watches, and it
   * stands down the moment the PTY exits or is replaced.
   */
  private watchWorkspaceTrust(
    sessionId: string,
    manifestPath: string,
    manifest: Tm8Manifest,
    env: NodeJS.ProcessEnv,
  ): void {
    if (this.trustWatchdogMs <= 0) return;
    // Test doubles that model no screen have nothing to watch.
    if (typeof (this.pty as Partial<PtyHostService>).readScreen !== 'function') return;
    void this.runTrustWatchdog(sessionId, manifestPath, manifest, env).catch((error: unknown) => {
      this.logger?.warn?.('SpawnService: workspace-trust watchdog failed', {
        sessionId, error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private async runTrustWatchdog(
    sessionId: string,
    manifestPath: string,
    manifest: Tm8Manifest,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const epoch = this.pty.getEpoch(sessionId);
    const autoTrust = env['TM8_AUTO_TRUST_WORKSPACE'] !== 'false';
    const start = Date.now();
    let keystrokes = 0;
    let absentReads = 0;
    let onboardingReads = 0;
    let bootedAt: number | null = null;
    for (;;) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, this.trustWatchdogPollMs).unref?.();
      });
      if (epoch === null || this.pty.getEpoch(sessionId) !== epoch) return;
      const screen = await this.pty.readScreen(sessionId);
      if (screen === null) return;
      // Claude Code's first-run flow (theme picker, login method) means the
      // config home has no login: nothing tm8 can press gets past it, and the
      // lane would otherwise sit there forever. Checked before the trust
      // decision, which stands down for good once the composer banner is up —
      // so text a working agent prints can never trip this.
      if (readClaudeOnboarding(screen)) {
        onboardingReads += 1;
        if (onboardingReads < ONBOARDING_FAIL_READS) continue;
        this.loud(
          `session ${sessionId} booted into Claude Code's first-run onboarding (theme picker / login) — ` +
            `the agent's config home has no login. Failing it as ${AGENT_ONBOARDING_SCREEN}.`,
        );
        await this.killThenRecordEnding(sessionId, this.memberEnding(this.sessionAuth.get(sessionId), sessionId), {
          onNotFound: 'skip',
          status: 'failed',
          error: () =>
            `${AGENT_ONBOARDING_SCREEN}: Claude Code started its first-run onboarding, so the login it ` +
            `runs on is missing — log in as the server's OS user (claude auth login) or launch on a ` +
            `member or space credential`,
          endedKind: 'unknown',
          endedReason: "Stopped: the agent has no login and was waiting at Claude Code's first-run screen.",
        });
        return;
      }
      onboardingReads = 0;
      // Past the banner the trust question is settled; only onboarding, drawn
      // a frame later under the same banner, is still worth a look.
      if (bootedAt !== null) {
        if (Date.now() - bootedAt >= Math.min(ONBOARDING_GRACE_MS, this.trustWatchdogMs)) return;
        continue;
      }
      const action = decideTrustWatchdog({
        screen,
        elapsedMs: Date.now() - start,
        windowMs: this.trustWatchdogMs,
        keystrokes,
        absentReads,
        autoTrust,
      });
      switch (action.kind) {
        case 'wait':
          absentReads = readTrustDialog(screen).visible ? 0 : absentReads + 1;
          continue;
        case 'select-yes':
        case 'confirm':
          this.pty.write(sessionId, action.kind === 'confirm' ? TRUST_CONFIRM_KEYS : TRUST_SELECT_YES_KEYS);
          keystrokes += 1;
          absentReads = 0;
          continue;
        case 'recovered':
          this.logger?.warn?.('SpawnService: answered a workspace-trust prompt the seeded entry should have prevented', {
            sessionId, keystrokes, afterMs: Date.now() - start,
          });
          // The manifest ROW is the immutable launch record; the FILE is the
          // lane's live copy (re-read at boot) and what the rig measures.
          await this.writeManifestFile(manifestPath, {
            ...manifest,
            launch: { ...manifest.launch, trustRecovered: true },
          }).catch((error: unknown) => {
            this.logger?.warn?.('SpawnService: could not record trustRecovered in the manifest', {
              sessionId, error: error instanceof Error ? error.message : String(error),
            });
          });
          return;
        case 'stop':
          if (action.reason === 'booted') {
            bootedAt = Date.now();
            continue;
          }
          if (action.reason === 'opted_out') {
            this.loud(
              `session ${sessionId} is waiting at Claude Code's workspace-trust prompt and ` +
                `TM8_AUTO_TRUST_WORKSPACE=false, so tm8 will not answer it — a person must, in its terminal.`,
            );
          }
          return;
        case 'fail':
          this.loud(
            `session ${sessionId} is stuck at Claude Code's workspace-trust prompt after ` +
              `${String(keystrokes)} keystrokes — failing it as ${action.reason}.`,
          );
          await this.killThenRecordEnding(sessionId, this.memberEnding(this.sessionAuth.get(sessionId), sessionId), {
            onNotFound: 'skip',
            status: 'failed',
            error: () =>
              `${TRUST_PROMPT_UNANSWERED}: Claude Code's workspace-trust prompt stayed up after ` +
              `${String(keystrokes)} answering keystrokes`,
            endedKind: 'unknown',
            endedReason: "Stopped: the agent was stuck at Claude Code's folder-trust question.",
          });
          return;
      }
    }
  }

  /**
   * Resolves true once Claude Code's first-run onboarding has been on screen
   * for ONBOARDING_FAIL_READS consecutive reads; false when the PTY goes away,
   * the watch window passes, or `stop()` is called. Never rejects.
   */
  private detectClaudeOnboarding(sessionId: string): { seen: Promise<boolean>; stop: () => void } {
    let stopped = false;
    const stop = (): void => { stopped = true; };
    if (typeof (this.pty as Partial<PtyHostService>).readScreen !== 'function' || this.trustWatchdogMs <= 0) {
      return { seen: Promise.resolve(false), stop };
    }
    const seen = (async (): Promise<boolean> => {
      const start = Date.now();
      let reads = 0;
      while (!stopped && Date.now() - start < this.trustWatchdogMs) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, this.trustWatchdogPollMs).unref?.();
        });
        if (stopped) return false;
        const screen = await this.pty.readScreen(sessionId);
        if (screen === null) return false;
        reads = readClaudeOnboarding(screen) ? reads + 1 : 0;
        if (reads >= ONBOARDING_FAIL_READS) return true;
      }
      return false;
    })().catch(() => false);
    return { seen, stop };
  }

  private async waitForFirstPromptSettlement(
    deliveryId: string,
    outcome: Promise<PromptSettlementResult>,
  ): Promise<PromptSettlementResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        outcome,
        new Promise<PromptSettlementResult>((resolve) => {
          timer = setTimeout(() => {
            this.promptSettlement?.cancel(deliveryId);
            resolve({ outcome: 'unknown', reason: 'first_prompt_settlement_timeout' });
          }, this.firstPromptSettlementMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async writeManifestFile(path: string, manifest: Tm8Manifest): Promise<void> {
    await this.ensurePrivateDataLayout();
    await ensurePrivateDirectory(dirname(path));
    // Write-then-rename: the agent boots concurrently and must never observe a
    // half-written manifest. A truncated JSON parse at boot is indistinguishable
    // from a malformed manifest, and the agent has no way to retry.
    //
    // The fixed temp name is removed first. `writeFile({ mode })` does not
    // change an existing file's mode and follows symlinks; either behaviour
    // would let a stale pre-fix `.tmp` preserve 0644 or redirect the write.
    const tmp = `${path}.tmp`;
    await rm(tmp, { force: true });
    await writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: 'utf8',
      mode: PRIVATE_FILE_MODE,
      flag: 'wx',
    });
    // Assert the postcondition explicitly rather than trusting the process
    // umask or creation semantics. The rename then publishes a 0600 inode.
    await chmod(tmp, PRIVATE_FILE_MODE);
    await rename(tmp, path);
    await chmod(path, PRIVATE_FILE_MODE);
  }

  private async failSession(
    auth: GraphAuth,
    sessionId: string,
    error: unknown,
    exitInfo?: PtyExitInfo,
    phase: 'spawn' | 'resume' = 'spawn',
  ): Promise<void> {
    // Its host ended under it. `handlePtyExit` writes that, and perhaps that it comes back by itself: nothing goes over it.
    const written = exitInfo?.host?.lost ? this.endings.get(sessionId) : undefined;
    if (written) return written;
    const message = error instanceof Error ? error.message : String(error);
    // A NAMED unknown, never blank: an Error with an empty message would
    // otherwise write error = '' — a value that PASSES a `NOT NULL`-style
    // honesty check while saying nothing, which is the exact failure this
    // whole fix exists to close.
    const detail = exitInfo
      ? describePtyExit(exitInfo)
      : message.trim() !== ''
        ? message
        : 'spawn failed for an unspecified reason';
    const transition: TransitionInput = {
      sessionId,
      status: 'failed',
      ...(exitInfo ? { exitCode: exitInfo.exitCode } : {}),
      error: detail,
      /* SPEC D1 §9 scenario 29: a resume that fails at spawn says so. Resume
         does not clear the PREVIOUS run's ended kind and reason, so without
         its own reason the row would repeat the old crash. The UI reads this
         prefix (`RESUME_FAILED_PREFIX` in tm8-ui session-outcome.ts). A launch
         that fails says so too (404): it answered at admission, so the row is
         the only place its caller can learn why. */
      endedReason: `${phase === 'resume' ? RESUME_FAILED_PREFIX : LAUNCH_FAILED_PREFIX}${detail}`,
    };
    if (await this.persistFailedTransition(auth, transition, message)) return;
    this.scheduleFailedTransitionRetry(auth, transition, message, 1);
  }

  private async persistFailedTransition(
    auth: GraphAuth,
    transition: TransitionInput,
    originalError: string,
  ): Promise<boolean> {
    try {
      await this.graph.transition(auth, transition);
      this.cancelFailedTransitionRetry(transition.sessionId);
      return true;
    } catch (cleanupError) {
      // CONFLICT, not a fresh failure: sqlstate 23514 here means the row is
      // ALREADY terminal — almost always because the PTY died fast enough
      // that `handlePtyExit` (this class's OTHER writer) already recorded the
      // real exit evidence (see describePtyExit) before this optimistic
      // 'running'->'failed' write got its turn. MEASURED 2026-07-28: without
      // this guard, that race lands the confusing `illegal work_session
      // transition failed -> running` text in `error` — the SQL exception's
      // own message, not the agent's actual death reason — silently
      // OVERWRITING the good evidence the exit path had just written moments
      // earlier (`coalesce(p_error, error)` only protects a NULL write; this
      // one is non-null). Detected by sqlstate rather than by re-reading the
      // row, so no extra query sits on this hot error path.
      const sqlState = sqlStateOf(cleanupError);
      if (sqlState === '23514') {
        this.cancelFailedTransitionRetry(transition.sessionId);
        this.logger?.info(
          'SpawnService: skipped a redundant failed-transition write — the row is already terminal, ' +
            'almost certainly from the real PTY-exit path recording it first',
          { sessionId: transition.sessionId, originalError },
        );
        return true;
      }
      this.logger?.error(
        'SpawnService: failed to mark session failed after spawn error',
        cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError)),
        { sessionId: transition.sessionId },
      );
      return false;
    }
  }

  private scheduleFailedTransitionRetry(
    auth: GraphAuth,
    transition: TransitionInput,
    originalError: string,
    attempt: number,
  ): void {
    if (this.failedTransitionRetries.has(transition.sessionId)) return;
    if (attempt > FAILED_TRANSITION_MAX_ATTEMPTS) {
      // Bounded: a write refused for a reason that will not pass (revoked
      // claims, a deleted row) would otherwise log an error every 30s and pin
      // `auth` for the life of the process. The ghost reaper owns the row from
      // here, exactly as it does when the process exits mid-retry.
      this.logger?.error(
        'SpawnService: gave up marking session failed after spawn error — left to the ghost reaper',
        new Error(originalError),
        { sessionId: transition.sessionId, attempts: attempt - 1 },
      );
      return;
    }
    const delayMs = Math.min(
      this.failedTransitionRetryMs * 2 ** Math.min(attempt - 1, 5),
      30_000,
    );
    const timer = setTimeout(() => {
      this.failedTransitionRetries.delete(transition.sessionId);
      void this.persistFailedTransition(auth, transition, originalError).then((settled) => {
        if (!settled) {
          this.scheduleFailedTransitionRetry(auth, transition, originalError, attempt + 1);
        }
      });
    }, delayMs);
    // A cleanup retry must never keep a server process alive by itself. If the
    // process exits first, startup ghost reconciliation owns the same row.
    timer.unref?.();
    this.failedTransitionRetries.set(transition.sessionId, timer);
    this.logger?.warn?.('SpawnService: scheduled failed-session transition retry', {
      sessionId: transition.sessionId,
      attempt,
      delayMs,
    });
  }

  private cancelFailedTransitionRetry(sessionId: string): void {
    const timer = this.failedTransitionRetries.get(sessionId);
    if (!timer) return;
    clearTimeout(timer);
    this.failedTransitionRetries.delete(sessionId);
  }

  /**
   * execution.prompt (R17) — THE seam that fails silently.
   *
   * The failure this ordering exists to prevent: record the ledger row first,
   * then discover there is no live PTY. The command_ledger then says the prompt
   * was delivered, `record_execution_command` returns a perfectly ordinary
   * CommandResult, the UI shows the message as sent — and the bytes went
   * nowhere. Nothing anywhere is red. So liveness is checked BEFORE the ledger
   * is touched, and a delivery the queue rejects throws rather than returning.
   *
   * `deliverPrompt` returning false is a bound rejection (oversized prompt, full
   * FIFO), not a transport error — but from the caller's side it means the same
   * thing: this prompt will never reach the agent. It must not be reported as
   * accepted.
   */
  async prompt(
    auth: GraphAuth,
    sessionId: string,
    message: string,
    opts: { clientMutationId?: string | null; mode?: 'send' | 'paste' } = {},
  ): Promise<{ delivered: true; commandResult: unknown }> {
    if (!message || message.length === 0) {
      throw new SpawnError('prompt message must not be empty', 'invalid_input');
    }
    if (!this.pty.hasSession(sessionId) && !(await this.awaitBootedTerminal(sessionId)).live) {
      throw new SpawnError(
        `work session ${sessionId} has no live terminal to prompt`,
        'conflict',
        { sessionId },
      );
    }

    const commandResult = await this.graph.recordCommand(auth, {
      sessionId,
      operation: 'execution.prompt',
      payload: { bytes: Buffer.byteLength(message, 'utf8') },
      clientMutationId: opts.clientMutationId ?? null,
    });

    const delivered = await this.pty.deliverPrompt(sessionId, message, opts.mode ?? 'send');
    if (!delivered) {
      throw new SpawnError(
        `prompt was refused by the delivery queue for session ${sessionId}`,
        'conflict',
        { sessionId },
      );
    }

    return { delivered: true, commandResult };
  }

  /**
   * Wait, bounded, for the PTY of a session whose boot this process is running
   * (404: `execution.spawn` answers before it exists). Live once the terminal
   * is; not live at once for a session that is not booting here, and not live
   * when its boot fails (with the reason), ends without one, or the bound passes.
   */
  private async awaitBootedTerminal(sessionId: string): Promise<TerminalWait> {
    if (!this.bootingSessions.has(sessionId)) return { live: this.pty.hasSession(sessionId), failure: null };
    const failure = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), PROMPT_BOOT_WAIT_MS);
      timer.unref?.();
      const waiters = this.terminalWaiters.get(sessionId) ?? [];
      waiters.push((reason) => { clearTimeout(timer); resolve(reason); });
      this.terminalWaiters.set(sessionId, waiters);
    });
    return failure === null ? { live: this.pty.hasSession(sessionId), failure: null } : { live: false, failure };
  }

  /**
   * Whether this session has a live terminal, waiting (bounded, as a prompt
   * does) when its boot is still running here: `execution.spawn` answers at
   * admission (404), so a client may attach before the PTY exists. A boot that
   * fails meanwhile ends the wait at once with its reason; a session this
   * process is not booting answers at once from the PTY map.
   */
  async awaitTerminal(sessionId: string): Promise<TerminalWait> {
    if (this.pty.hasSession(sessionId)) return { live: true, failure: null };
    return this.awaitBootedTerminal(sessionId);
  }

  /** Wake every caller waiting on this session's terminal; see `awaitBootedTerminal`. */
  private wakeTerminalWaiters(sessionId: string, failure: string | null = null): void {
    const waiters = this.terminalWaiters.get(sessionId);
    this.terminalWaiters.delete(sessionId);
    for (const wake of waiters ?? []) wake(failure);
  }

  /**
   * execution.terminate — the cancellation path (AM-2 §4); there is no separate
   * cancel operation.
   *
   * `kill(notify=true)` finalizes the PTY entry synchronously, which means
   * onExit will NOT fire for it and the exit sink will not run. So the
   * transition is written here explicitly rather than left to the exit path.
   */
  async terminate(
    auth: GraphAuth,
    sessionId: string,
    opts: {
      force?: boolean;
      clientMutationId?: string | null;
      /**
       * Overrides the default `error` text. For a caller that knows WHY it is
       * terminating this session for a reason other than "an operator asked"
       * (ghost reconciliation, for one) — so the row says that, not a generic
       * "terminated by request" that would misattribute an automatic cleanup
       * to a human action that never happened.
       */
      reason?: string;
      /**
       * The terminal status to record. Defaults to 'exited' — an operator
       * cancelling a session is an ordinary end, not a failure.
       *
       * `'failed'` exists for the one caller that knows the session did NOT
       * end on its own terms: ghost reconciliation. A row retired at startup
       * belonged to an agent killed alongside its host, and recording that as
       * 'exited' makes it byte-identical, in every read model, to an agent
       * that finished its work — `exit_code` is NULL either way, and the
       * contract's `work_session` state projects neither `exit_code` nor
       * `error`, so `status` is the ONLY field a client can discriminate on.
       * Measured 2026-08-22: a deploy SIGKILLed the server with four live
       * agents; all four were retired here as 'exited', and the incident was
       * invisible in the graph until someone read `exited_at` by hand and
       * noticed four unrelated sessions sharing a timestamp to the millisecond.
       */
      terminalStatus?: 'exited' | 'failed';
      /**
       * The ending facts (171), for a caller that knows more than "an operator
       * asked". Default to a cancellation, which is what a bare terminate is.
       *
       * `endedReason` is read by a PERSON, and by a person who is not a
       * developer. One sentence, plain English, no signal names and no exit
       * codes — those belong in `reason`/`error`, which stay technical.
       */
      endedKind?: WorkSessionEndedKind;
      endedReason?: string;
    } = {},
  ): Promise<{ outcome: string; commandResult: unknown }> {
    // Before the command is on record: nobody has done what it says.
    refuseWhileAway(await this.outOfReach(sessionId));
    const commandResult = await this.graph.recordCommand(auth, {
      sessionId,
      operation: 'execution.terminate',
      payload: { force: opts.force ?? false },
      clientMutationId: opts.clientMutationId ?? null,
    });

    // Phase 1b — a genuine kill FAILURE must not be reported as a successful
    // exit. Ported from old maestro's own discrimination
    // (sessionRoutes.ts:576-580: `if (killOutcome === 'error') return
    // res.status(500)` BEFORE any state write) — tm8 carried the PtyKillOutcome
    // type itself but had DROPPED the short-circuit this specific value exists
    // to drive, in tm8's own glue code with no maestro counterpart. Before this
    // guard: `entry.proc.kill()` throwing something other than ESRCH (EPERM, a
    // genuine signal-delivery refusal) still fell through to the unconditional
    // `status: 'exited'` write below — the database said the session was gone
    // while the OS process might still be running, with nothing louder than a
    // `logger.info` nobody greps. `kill()` still finalizes its OWN bookkeeping
    // unconditionally (the tracked entry is gone either way — see its own
    // doc comment), so this session cannot be reconciled through the normal
    // PTY-exit path anymore regardless; the one thing still within our control
    // is not ALSO lying about it in the graph. Leaving the row at its prior,
    // non-terminal status here is more honest than a false 'exited': Phase 1's
    // `reconcileNodeGhosts` will retire it with an accurate reason at the next
    // restart if it is never resolved another way.
    //
    // 'not_found' is not an error: terminating an already-dead session is the
    // user cancelling something that just finished. The graph still needs to
    // reflect the terminal state, and the RPC tolerates same→same.
    const status = opts.terminalStatus ?? 'exited';
    const { outcome } = await this.killThenRecordEnding(sessionId, this.memberEnding(auth, sessionId), {
      onNotFound: 'record',
      status,
      error: (killed) =>
        opts.reason ??
        (killed === 'not_found'
          ? 'terminate requested, but no live PTY was found (already exited)'
          : opts.force
            ? 'terminated by request (force) — exit code not observed, kill does not wait for the real exit event'
            : 'terminated by request — exit code not observed, kill does not wait for the real exit event'),
      // The default reads as a cancellation because that is what an
      // unqualified terminate IS; a caller who knows better (ghost
      // reconciliation, the shutdown sweep) passes its own.
      endedKind: opts.endedKind ?? 'stopped_by_operator',
      endedReason: opts.endedReason ?? 'Stopped by request.',
    });
    if (outcome === 'error') {
      throw new SpawnError(
        `failed to terminate work session ${sessionId}: the kill signal itself failed`,
        'internal',
        { sessionId, outcome },
      );
    }

    this.logger?.info('SpawnService: session terminated', { sessionId, outcome, status });
    return { outcome, commandResult };
  }

  /**
   * CREDENTIAL CONTAINMENT — kill a session because the credential it runs on
   * was taken away, and record that it ended.
   *
   * The three containment callers (a space-credential delete, the member
   * Disconnect, SC-6's member removal) used to call `PtyHostService.kill`
   * directly. `kill()` finalizes the PTY entry synchronously, so the late
   * node-pty `onExit` for that process returns at its identity check and
   * `handlePtyExit` never runs: nothing wrote the row, and it read `running`
   * forever — counted against the concurrency cap, and refusing a resume as
   * "is 'running'" rather than for the revoked credential.
   *
   * This goes through `killThenRecordEnding`, the same kill-then-transition
   * `terminate` uses, so there is one ending writer for a stop, not two:
   *
   *   - KILL BEFORE STAMP. The row is written only after `kill()` reports
   *     `killed`. A kill `error` leaves the row at its prior status and is
   *     returned for the caller to surface; `not_found` (no PTY here) writes
   *     nothing, because nothing was confirmed dead — on a single node the boot
   *     reconciliation retires such a row, and on another node its own host
   *     still owns it.
   *   - EXACTLY ONE TRANSITION. `kill()` removes the entry before this writes,
   *     so the late `onExit` returns at `sessions.get(id) !== entry`
   *     (PtyHostService `onExit`) and `handlePtyExit` never runs for it. The
   *     reverse order — the process exits on its own first — makes `kill()`
   *     answer `not_found`, so this writes nothing and the exit's own ending
   *     stands.
   *   - THE LAUNCHER'S CLAIMS. The transition is written under the claims the
   *     session was spawned with (`sessionAuth`), exactly as its exit would
   *     have been. The containing caller may not be a member of the session's
   *     space at all (a node admin disabling an account), and
   *     `work_session_transition` has no bypass for that.
   *
   * The ending is `stopped_by_operator` — a person took the credential away —
   * with an `ended_reason` naming the containment, so the row says why it
   * stopped and a plain "Stopped by request." still means a terminate. The
   * texts are fixed strings: no credential label, id or secret reaches them (I5).
   *
   * The space key's per-session copy is scrubbed by `killThenRecordEnding`
   * after the kill, before the ending is written, so it is gone even when the
   * transition then fails.
   *
   * Never throws. A transition that fails after a successful kill is returned
   * as `recorded: false` with a reason, for the caller's `failures`.
   *
   * One whose host does not answer goes on, and so its record says that it does.
   * It is contained as soon as that host is back.
   */
  async containCredentialSession(
    sessionId: string,
    cause: CredentialContainmentCause,
  ): Promise<CredentialContainmentResult> {
    const auth = this.sessionAuth.get(sessionId);
    const ending = CREDENTIAL_CONTAINMENT_ENDINGS[cause];
    let result: { outcome: PtyKillOutcome; recorded: boolean };
    try {
      // 299 (Spec D1 §3): `credential_revoked` on `failed`. No operator chose
      // to stop this work — the credential was taken away — so the outcome
      // stays open and the session can be resumed once it is reconnected.
      result = await this.killThenRecordEnding(sessionId, this.memberEnding(auth, sessionId), {
        onNotFound: 'skip',
        status: 'failed',
        error: () => ending.error,
        endedKind: 'credential_revoked',
        endedReason: ending.endedReason,
      });
    } catch (error) {
      if (isHostAway(error)) {
        void this.hosts!.whenBack().then(() => this.containCredentialSession(sessionId, cause));
        return { outcome: 'error', recorded: false, reason: 'host_away' };
      }
      // Killed, but the ending could not be written: the row is a ghost until
      // the boot reconciliation retires it, so say so loudly.
      const sqlState = (error as { code?: string } | null)?.code ?? '(no sqlstate)';
      this.loud(
        `credential containment killed session ${sessionId} but FAILED to record its ending — ` +
          `sqlstate=${sqlState}. Expect a ghost session until the next boot reconciliation.`,
      );
      return { outcome: 'killed', recorded: false, reason: `transition_failed: ${sqlState}` };
    }
    if (result.outcome === 'killed' && !result.recorded) {
      // A live PTY with no captured claims: not a session this service
      // spawned. Nothing can authorise its row's write from here.
      this.loud(
        `credential containment killed session ${sessionId}, which had no captured claims — ` +
          `its ending was not recorded. Expect a ghost session.`,
      );
      return { outcome: 'killed', recorded: false, reason: 'no_captured_claims' };
    }
    this.logger?.info('SpawnService: session contained', { sessionId, cause, outcome: result.outcome });
    return { outcome: result.outcome, recorded: result.recorded };
  }

  /**
   * MEMBERSHIP CONTAINMENT (migration 232) — kill a session whose ending the
   * database has ALREADY recorded.
   *
   * `spaces.leave` / `spaces.members.remove` write the ending in the same
   * transaction that tombstones the member (`internal.end_membership`), because
   * the transition RPC re-checks the launcher's membership — the very thing
   * that just ended — so the captured claims could no longer write it. This is
   * `killThenRecordEnding` without the record: kill, drop the captured claims,
   * scrub a space key's per-session copy. `kill(notify=true)` finalizes the
   * entry, so the late `onExit` writes nothing either.
   *
   * Never throws; the outcome is the PTY host's own answer.
   */
  async killRecordedEnding(sessionId: string): Promise<PtyKillOutcome> {
    const outcome = this.pty.kill(sessionId, true);
    this.forgetSession(sessionId);
    if (outcome === 'killed') await this.scrubSessionSecrets(sessionId);
    this.logger?.info('SpawnService: session killed after its membership ended', { sessionId, outcome });
    return outcome;
  }

  /**
   * THE STOP PATH's kill and ending, shared by `terminate` and
   * `containCredentialSession` so a stop has one writer.
   *
   * `kill(notify=true)` finalizes the PTY entry synchronously, which means
   * onExit will NOT fire for it and the exit sink will not run. So the
   * transition is written here explicitly rather than left to the exit path.
   *
   * The same skipped exit path is the one that scrubs a space API key's
   * per-session copy (`handlePtyExit`), so a `killed` scrubs it here, before
   * anything that can fail: a stopped session must not keep a copy of a space
   * secret on disk until the next boot sweep. The conversation state stays,
   * and a resume re-seeds the key from the credential as it reads NOW. The
   * Codex home's login copy goes in the same call (`scrubSessionSecrets`).
   * `not_found` scrubs nothing: a process that exited on its own was scrubbed
   * by its own exit.
   *
   * Returns without writing when the kill failed (`error`), when there was
   * nothing to kill and the caller asked to `skip` that, or when there are no
   * claims to write under. A transition that throws propagates. Refuses, and
   * touches nothing, while the session is out of reach.
   */
  private async killThenRecordEnding<K extends WorkSessionEndedKind>(
    sessionId: string,
    write: EndingWriter<K> | undefined,
    ending: {
      onNotFound: 'record' | 'skip';
      status: 'exited' | 'failed';
      error: (outcome: 'killed' | 'not_found') => string;
      endedKind: K;
      endedReason: string;
    },
  ): Promise<{ outcome: PtyKillOutcome; recorded: boolean }> {
    refuseWhileAway(await this.outOfReach(sessionId));
    const outcome = this.pty.kill(sessionId, true);
    this.forgetSession(sessionId);
    // Even a failed kill must lose graph authority: a process whose lifecycle
    // is no longer under control is the least safe process to leave credentialed.
    if (outcome === 'error') return { outcome, recorded: false };
    if (outcome === 'killed') await this.scrubSessionSecrets(sessionId);
    if (outcome === 'not_found' && ending.onNotFound === 'skip') return { outcome, recorded: false };
    if (write === undefined) return { outcome, recorded: false };

    // `kill()` sends a signal and finalizes the tracked entry synchronously —
    // it does not, and structurally cannot, wait for node-pty's own async exit
    // event, so there is no real exit code available here to report. That is
    // a fact about this path, not a gap: `error` says so explicitly instead of
    // leaving `exit_code`/`error` both NULL, which used to be indistinguishable
    // from every OTHER unrecorded death this whole fix exists to end.
    //
    // The ending facts (171). `endedReason` is the sentence a person reads, so
    // it never mentions PTYs, kill outcomes or exit events — all of which are
    // already in `error`, which stays technical.
    const recorded = await write({
      status: ending.status,
      error: ending.error(outcome),
      endedKind: ending.endedKind,
      endedReason: ending.endedReason,
    });
    return { outcome, recorded };
  }

  /** Drop what this process holds for a session whose process is ending. */
  private forgetSession(sessionId: string): void {
    this.sessionAuth.delete(sessionId);
    this.toolSessions.delete(sessionId);
  }

  /**
   * The MEMBER DOOR for an ending: `work_session_transition` under claims a
   * member of the session's space holds (the launcher's, or a person's), then
   * the usage instrument. Undefined without claims: nothing may be written.
   */
  private memberEnding(auth: GraphAuth | undefined, sessionId: string): EndingWriter<WorkSessionEndedKind> | undefined {
    if (auth === undefined) return undefined;
    return async (ending) => {
      await this.graph.transition(auth, { sessionId, ...ending });
      // The instrument, AFTER the ending is on record. A kill does not wait for
      // the exit event (see `killThenRecordEnding`), so the harness may still
      // be writing its last records when this reads — a `cost-state` written
      // after this point is missed, and the transcript half is what the
      // process had flushed. Best-effort by contract; a later exit read
      // overwrites with more.
      await this.recordUsageAfterExit(auth, sessionId);
      return true;
    };
  }

  /**
   * The NODE DOOR for an ending (403): `recordNodeSessionEnding`, which every
   * node job uses because the node's background identity is not a member of
   * every space it hosts. The usage instrument follows through the node's own
   * usage door, from the facts the ending returned. A row whose process was no
   * longer recorded live is not counted and not measured.
   */
  private nodeEnding(auth: GraphAuth, nodeId: string, sessionId: string): EndingWriter<NodeEndedKind> {
    return async (ending) => {
      const result = await this.graph.recordNodeSessionEnding(auth, { nodeId, sessionId, ...ending });
      const facts = result.usageFacts;
      if (result.recorded && facts) {
        await this.recordUsage(
          sessionId,
          async () => facts,
          (usage, source) => this.graph.recordNodeSessionUsage(auth, { nodeId, sessionId, usage, source }),
        );
      }
      return result.recorded;
    };
  }

  /**
   * THE USAGE INSTRUMENT (185) — read the whole transcript once the process
   * is gone, and persist what it says.
   *
   * WHY HERE AND WHY NOW. The agent's own transcript is the only place its
   * provider usage exists — PTY-hosted agents emit no `result` event, unlike
   * the headless chat runtime — and the file is transient: measured 2026-09-15,
   * 46.8% of ended claude-code sessions' transcripts were already gone. The
   * exit is the one moment the whole conversation is certainly on disk, so
   * every exit path calls this AFTER it has written the ending.
   *
   * NEVER ON THE TRANSITION PATH, NEVER THROWS. `handlePtyExit`'s loud-failure
   * contract is about the status write; a usage read that fails must not join
   * it. A session with no transcript (predates native-id capture, ran on
   * another node, file deleted) simply keeps `usage = NULL`, which renders as
   * "never measured" — the honest answer, and the one 171's rule requires.
   *
   * The cwd is re-derived exactly as `execution.transcript` derives it — the
   * scratch path from the data dir and the session id, the project or
   * worktree path from the row — so the exit read and the live page can never
   * name different files for one session.
   */
  private recordUsageAfterExit(auth: GraphAuth, sessionId: string): Promise<void> {
    return this.recordUsage(
      sessionId,
      () => this.graph.loadWorkSessionForResume(auth, sessionId),
      (usage, source) => this.graph.recordWorkSessionUsage(auth, sessionId, usage, source),
    );
  }

  /**
   * The instrument's core, shared by the member path (above) and the node
   * path (`nodeEnding`): find the transcript from the session's facts, read
   * it, write what it says through `write`. Never throws.
   */
  private async recordUsage(
    sessionId: string,
    load: () => Promise<SessionUsageFacts>,
    write: (usage: WorkSessionUsage, source: WorkSessionUsageSource) => Promise<unknown>,
  ): Promise<void> {
    try {
      const info = await load();
      const cwd =
        info.workdirMode === 'scratch' ? join(this.dataDir, 'scratch', sessionId) : info.workdirPath;
      const home = this.env.HOME ?? homedir();
      const fallbackAgentConfigDirs = await knownAgentConfigDirs({
        agentTool: info.agentTool,
        dataDir: this.dataDir,
        home,
        sessionId,
      });
      const read = await readSessionUsage({
        sessionId,
        agentTool: info.agentTool,
        nativeSessionId: info.nativeSessionId,
        cwd,
        home,
        agentConfigDir: info.agentConfigDir,
        fallbackAgentConfigDirs,
      });
      if (!read.available) {
        this.logger?.debug('SpawnService: no transcript to record usage from', {
          sessionId,
          reason: read.reason,
          searchedPaths: read.searchedPaths,
        });
        return;
      }
      await write(read.usage, read.source);
      this.logger?.info('SpawnService: recorded session usage', {
        sessionId,
        source: read.source,
        messages: read.usage.transcript.messages,
        transcriptBytes: read.usage.transcriptBytes,
      });
    } catch (error) {
      // Logged, never thrown: the ending is already recorded and nothing that
      // follows this may fail because a measurement did.
      this.logger?.warn?.('SpawnService: could not record session usage', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * STARTUP GHOST RECONCILIATION — retire sessions this node can no longer own.
   *
   * A PTY lives in THIS process. When the server dies — a dev restart, a crash,
   * a `kill` — every PTY dies with it, but the `work_sessions` rows stay at
   * `running`, because the exit transition is written by `handlePtyExit` and
   * that never runs for a process that was killed along with its host. The rows
   * become GHOSTS: the UI paints them as live agents, and each one burns a slot
   * against the 8-session concurrency cap forever. In practice a handful of dev
   * restarts is enough to make spawning fail outright with
   * `session concurrency cap reached`, which is how this was found.
   *
   * The inference is only sound at STARTUP, and only for THIS node: a fresh
   * process has an empty session map, so a row this node owns that claims to be
   * running provably has no PTY. Rows belonging to other nodes are left alone —
   * they may be perfectly alive over there.
   *
   * IN EVERY SPACE (403). Candidates and the write go through the node doors
   * (`listNodeLiveSessions`, then `killThenRecordEnding` with `nodeEnding`), so
   * a ghost in a space this node's identity is not a member of is retired like
   * any other, by the same definition of live the concurrency cap counts.
   *
   * NEVER THROWS. Reconciliation is a cleanup, not a precondition: a node that
   * refuses to boot because it could not tidy stale rows is strictly worse than
   * one that boots with the cap slightly over-subscribed. Per-session failures
   * are logged and skipped so one unreadable row cannot block the rest.
   *
   * @returns how many sessions were retired.
   */
  async reconcileNodeGhosts(auth: GraphAuth): Promise<NodeEndingSweepReport> {
    if (!this.nodeId) return emptySweep();
    const away = this.away();
    if (away !== null) return emptySweep([{ message: away }]);
    const nodeId = this.nodeId;

    let candidates: Array<{ sessionId: string; status: WorkSessionStatus }>;
    try {
      const live = await this.graph.listNodeLiveSessions(auth, nodeId);
      // These have not begun, and `takeUpLaunches` starts them.
      const kept = new Set((await this.graph.listKeptLaunches(nodeId, NODE_BOOT_ID)).map(({ sessionId }) => sessionId));
      candidates = live.filter(({ sessionId }) => !kept.has(sessionId));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger?.warn?.('SpawnService: ghost reconciliation could not list sessions', { nodeId, error: message });
      return emptySweep([{ message: `could not list this node's sessions: ${message}` }]);
    }

    // WAS THE KERNEL INVOLVED? Asked ONCE, before the sweep, because it is a
    // property of the window we are reconciling, not of any one row.
    //
    // Every ghost here died with a previous instance of this node, and this
    // process cannot see how. The one thing it can still check is whether the
    // kernel OOM-killed anything in this cgroup — and under the standing policy
    // that is the difference between the single death that is allowed to happen
    // and every death that is not.
    //
    // The honesty bound from `readOomKillCount` applies with full force: the
    // counter is per-cgroup, so a positive says "a memory kill happened here",
    // NOT "this session was the one killed". With several ghosts that is not
    // enough to accuse any particular one, so a positive only ever WEAKENS the
    // claim to 'unknown' with a hedged sentence — it never asserts
    // `out_of_memory` for a row it cannot pin. A single ghost with a positive
    // counter is the one case where the attribution is unambiguous.
    //
    // The NEGATIVE is what carries most of the value, and it is unambiguous in
    // every case: the counter did not move, so the kernel killed nothing for
    // memory, so this was a restart and can be said so plainly.
    const oomSinceBoot = await readOomKillCount();
    const memoryKillHappened = (oomSinceBoot ?? 0) > 0;

    // Defensive, and what makes this safe to call at any time rather than
    // only at boot: a session with a LIVE PTY on this node is not a ghost, and
    // neither is one that this process is just starting, whose program is not
    // there yet. The attribution rule below counts THESE, not the raw list.
    const isGhost = (sessionId: string) => !this.pty.hasSession(sessionId) && !this.sessionAuth.has(sessionId);
    const ghosts = candidates.filter(({ sessionId }) => isGhost(sessionId));
    // Repeated for those that could not be ended before, the last one that is left was not the only one.
    for (const { sessionId } of ghosts) this.ghosts.add(sessionId);

    // Attribution rule, per the honesty bound above: assert `out_of_memory`
    // ONLY when a memory kill happened AND this is the single ghost, because
    // only then does the per-cgroup counter point at exactly one session. With
    // several ghosts we know a memory kill occurred but not to whom, so the
    // kind drops to 'unknown' and the sentence says both halves out loud
    // rather than picking a victim.
    const kind: Pick<NodeEnding, 'endedKind' | 'endedReason'> = memoryKillHappened
      ? this.ghosts.size === 1
        ? {
            endedKind: 'out_of_memory',
            endedReason:
              'Stopped because the machine ran out of memory. This session was using ' +
              'too much, and the system shut it down to stay alive.',
          }
        : {
            endedKind: 'unknown',
            endedReason:
              'Stopped when the server restarted. The machine also ran out of memory ' +
              'around that time, so this session may have been shut down for memory ' +
              'rather than by the restart — there is no way to tell which.',
          }
      : {
          endedKind: 'server_restart',
          endedReason:
            'Stopped when the server restarted. Nothing was wrong with this session — ' +
            'it can be resumed to pick up where it left off.',
        };

    // 'failed', not 'exited': this agent did not finish, it was killed with
    // its host. 'exited' here is indistinguishable from a clean finish to
    // every client, because the contract projects neither exit_code nor error
    // (see the `terminalStatus` docstring on terminate()).
    const report = await this.sweepNodeEndings(auth, nodeId, 'ghost reconciliation', ghosts.map(({ sessionId, status }) => ({
      sessionId,
      ending: {
        status: 'failed' as const,
        error:
          `retired at node startup: this node still recorded status '${status}' with no live ` +
          'PTY for it — the process almost certainly died with a prior instance of this node ' +
          '(crash or restart) before it could record its own exit',
        ...kind,
      },
    })), undefined, isGhost);
    if (report.retired > 0) {
      this.logger?.info('SpawnService: ghost reconciliation complete', { nodeId, retired: report.retired });
    }
    return report;
  }

  /**
   * THE ONE LOOP every node job ends sessions with (403): each item through
   * `killThenRecordEnding` and the node door, tallied into one report.
   *
   * - recorded → `retired`;
   * - the door answered `recorded: false` (the row was no longer recorded
   *   live on this node) → `notRecorded`;
   * - the kill itself failed (`outcome: 'error'`, not ESRCH) → an ERROR: the
   *   process may still be running, so it is never counted as benign;
   * - anything thrown → an error, COLLECTED and logged. Before 403 a door
   *   refusal fired here for every row outside the owner's spaces and the
   *   caller saw only `0`, indistinguishable from a clean pass.
   *
   * `onAnswered` runs for every item the door answered (recorded or not), so
   * the reaper can forget its first sighting. `stillDue`, when given, is asked
   * per item just before its kill: a candidate can come back to life (a resume)
   * while earlier items are written, and the kill would end a live PTY.
   * `candidates` is the item count; a job that saw more than it ends this pass
   * overrides it.
   */
  private async sweepNodeEndings(
    auth: GraphAuth,
    nodeId: string,
    job: string,
    items: ReadonlyArray<{ sessionId: string; ending: NodeEnding }>,
    onAnswered?: (sessionId: string) => void,
    stillDue?: (sessionId: string) => boolean,
  ): Promise<NodeEndingSweepReport> {
    const report = emptySweep();
    report.candidates = items.length;
    for (const { sessionId, ending } of items) {
      if (stillDue && !stillDue(sessionId)) continue;
      try {
        const { outcome, recorded } = await this.killThenRecordEnding(sessionId, this.nodeEnding(auth, nodeId, sessionId), {
          onNotFound: 'record',
          status: ending.status,
          error: () => ending.error,
          endedKind: ending.endedKind,
          endedReason: ending.endedReason,
        });
        if (outcome === 'error') {
          report.errors.push({ message: `session ${sessionId}: the kill signal failed; its process may still be running` });
          continue;
        }
        onAnswered?.(sessionId);
        if (recorded) report.retired += 1;
        else report.notRecorded += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        report.errors.push({ message: `session ${sessionId}: ${message}` });
        this.logger?.warn?.(`SpawnService: ${job} could not end a session`, { sessionId, error: message });
      }
    }
    return report;
  }

  /**
   * THE GHOST REAPER (Spec D1 §4.4, 299). The periodic sibling of
   * `reconcileNodeGhosts`: a session THIS node owns whose record says it is
   * live (spawning/running/idle) while this node holds no PTY for it, observed
   * so for `staleAfterMs`, becomes `failed / lost`.
   *
   * The first sighting is remembered in memory and the clock starts there, so
   * a session that is merely between spawn and its first PTY byte, or that a
   * resume is bringing back, is never reaped on one look. A restart clears the
   * memory — and the boot reconciliation retires every ghost anyway.
   *
   * Writes a PROCESS fact only. The outcome stays open, the claims stay held:
   * a lost session is unfinished work that needs someone to resume, complete
   * or stop it. NEVER THROWS.
   */
  async reapLostSessions(
    auth: GraphAuth,
    opts: { staleAfterMs: number; now?: number },
  ): Promise<NodeEndingSweepReport> {
    if (!this.nodeId || this.away() !== null) return emptySweep();
    const nodeId = this.nodeId;
    const now = opts.now ?? Date.now();
    let candidates: Array<{ sessionId: string; status: WorkSessionStatus }>;
    try {
      candidates = await this.graph.listNodeLiveSessions(auth, nodeId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return emptySweep([{ message: `could not list this node's sessions: ${message}` }]);
    }
    const ghosts = new Set<string>();
    for (const { sessionId } of candidates) {
      if (!this.pty.hasSession(sessionId)) ghosts.add(sessionId);
    }
    for (const id of [...this.ghostFirstSeen.keys()]) {
      if (!ghosts.has(id)) this.ghostFirstSeen.delete(id);
    }
    const due: Array<{ sessionId: string; ending: NodeEnding }> = [];
    for (const sessionId of ghosts) {
      const first = this.ghostFirstSeen.get(sessionId);
      if (first === undefined) {
        this.ghostFirstSeen.set(sessionId, now);
        continue;
      }
      if (now - first < opts.staleAfterMs) continue;
      const lost = lostEnding(now - first);
      due.push({ sessionId, ending: { status: 'failed', error: lost.reason, endedKind: lost.endedKind, endedReason: lost.endedReason } });
    }
    // Re-asked just before each kill: a resume may have brought a session
    // back since the read, and a session with a live PTY here is not lost.
    const report = await this.sweepNodeEndings(
      auth,
      nodeId,
      'the lost-session reaper',
      due,
      (sessionId) => { this.ghostFirstSeen.delete(sessionId); },
      (sessionId) => !this.pty.hasSession(sessionId),
    );
    // `candidates` is every ghost seen on this look, including those still
    // inside the window: a tick that sees ghosts and ends none says so.
    return { ...report, candidates: ghosts.size };
  }

  /**
   * The panel's "Mark lost" (Spec D1 §5.6): record that a session's process
   * is gone, `failed / lost`, through the member door under the person's own
   * claims (the reaper uses the node door, `nodeEnding`). Refused while this
   * node still holds a live PTY for the session, because then it is not lost.
   */
  async markLost(auth: GraphAuth, sessionId: string): Promise<{ outcome: string; commandResult: unknown }> {
    this.assertNobodyIsAway();
    if (this.pty.hasSession(sessionId)) {
      throw new SpawnError(`work session ${sessionId} has a live process on this node; it is not lost`, 'conflict', {
        sessionId,
        reason: 'process_live',
      });
    }
    return this.terminate(auth, sessionId, { terminalStatus: 'failed', ...lostEnding() });
  }

  /**
   * AUTO-CLOSE (Spec D1, owner ruling Q3). A COMPLETED session's process left
   * open idles away a slot nobody uses; after its space's window (default 30
   * min, 0 = never) since completion with no activity, close it. The work is
   * already done, so the ending is `exited_clean` and the outcome is
   * untouched. NEVER THROWS.
   *
   * Through the NODE DOOR (403), like reconciliation and the reaper: the
   * listing is node-wide, and the member door refused the node's identity
   * for every completed session outside its own spaces, every tick.
   */
  async closeIdleCompletedSessions(auth: GraphAuth): Promise<NodeEndingSweepReport> {
    if (!this.nodeId) return emptySweep();
    const nodeId = this.nodeId;
    let due: Array<{ sessionId: string; minutes: number }>;
    try {
      due = await this.graph.listCompletedSessionsToClose(auth, nodeId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return emptySweep([{ message: `could not list completed sessions to close: ${message}` }]);
    }
    return this.sweepNodeEndings(auth, nodeId, 'the completed auto-close', due.map(({ sessionId, minutes }) => ({
      sessionId,
      ending: {
        status: 'exited' as const,
        error: `auto-closed: completed and idle for ${String(minutes)} min (space setting)`,
        endedKind: 'exited_clean' as const,
        endedReason: `Closed automatically: the work was completed and the session sat idle for ${String(minutes)} minutes.`,
      },
    })));
  }

  /** First time the reaper saw each live-recorded session with no PTY here. */
  private readonly ghostFirstSeen = new Map<string, number>();

  /**
   * SHUTDOWN SWEEP — say why, while there is still someone to say it.
   *
   * Called from the server's SIGTERM/SIGINT handler, BEFORE the process exits.
   * Every PTY this process holds is about to die with it, and this is the only
   * moment at which the truthful reason is known FIRST-HAND: the server is
   * stopping, deliberately, and nothing is wrong with the agents.
   *
   * WHY THIS IS NOT JUST reconcileNodeGhosts RUNNING EARLIER. The reconciler
   * runs in the NEXT process and can only ever infer — it finds rows with no
   * live PTY and reasons backwards to "the previous instance must have died".
   * That inference is sound but weak, and it cannot tell a deploy from a crash.
   * Here we are the process that is being asked to stop, so the reason is
   * observed rather than deduced, and it is recorded before the evidence is
   * destroyed. Reconciliation stays as the backstop for the case this cannot
   * cover — a SIGKILL, where no handler runs at all.
   *
   * ORDERING. Must complete before the process exits, so the caller has to
   * await it. It is bounded: one transition per live session, and the caller
   * should still cap the total shutdown window rather than trust this.
   *
   * NEVER THROWS, per-session or overall. A shutdown that hangs or crashes
   * because it could not annotate a row is strictly worse than one that exits
   * having annotated fewer — the process is going away either way, and the
   * reconciler will still catch whatever this missed.
   *
   * With session hosts nobody dies, and this is not called (`leaveAgents`).
   *
   * @returns how many sessions were annotated.
   */
  async recordShutdown(auth: GraphAuth, signal: string): Promise<number> {
    this.goingDown = true;
    const live = this.pty.liveSessionIds();
    if (live.length === 0) return 0;

    // Deliberately NOT the OOM path. Reaching this handler means the process
    // was asked to stop politely; the OOM killer sends SIGKILL and no handler
    // runs. So a session ending here ended because of a restart, full stop —
    // and saying so plainly is the entire point of doing it here.
    let annotated = 0;
    for (const sessionId of live) {
      const sessionAuth = this.sessionAuth.get(sessionId) ?? auth;
      try {
        await this.graph.transition(sessionAuth, {
          sessionId,
          status: 'failed',
          error: `node received ${signal} and is shutting down; this session's PTY dies with it`,
          endedKind: 'server_restart',
          endedReason:
            'Stopped because the server was restarted. Nothing was wrong with this session — ' +
            'it can be resumed to pick up where it left off.',
        });
        annotated += 1;
        // The usage read, BOUNDED. This handler's contract is "bounded and
        // never throws", and a whole-file parse of a 30 MB transcript (456 ms
        // measured) times eight live sessions is inside a shutdown window; a
        // stalled read is not. Two seconds per session, then move on — the
        // rows this misses are countable (`ended_kind = 'server_restart' and
        // usage is null`), which is what would justify a boot-time sweep.
        await Promise.race([
          this.recordUsageAfterExit(sessionAuth, sessionId),
          new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_USAGE_READ_MS).unref()),
        ]);
      } catch (error) {
        this.logger?.warn?.('SpawnService: could not record shutdown for session', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    this.logger?.info('SpawnService: recorded shutdown', { signal, annotated, live: live.length });
    return annotated;
  }

  /**
   * tm8 stops, and its agents go on in their hosts. What is just being typed is finished, and whoever has begun starts, ten
   * seconds at most: the next tm8 begins the rest (491). By then nobody else gets in; `onTheirWay` says whether somebody
   * who had asked before still brings something. After this nothing is typed any more.
   */
  async leaveAgents(onTheirWay: () => boolean): Promise<void> {
    this.goingDown = true;
    await this.pty.finishTyping(SHUTDOWN_TYPING_MS, () => onTheirWay() || this.bootingSessions.size > 0);
  }

  /**
   * The PTY-activity sink. Wire this into `PtyHostService`'s
   * `onActivityChange` at construction, exactly as `handlePtyExit` is wired
   * into `onSessionStatus`.
   *
   * WHAT THIS UNBLOCKS. `'idle'` has been a legal `work_session` status since
   * migration 043 (which accepts it, and permits running -> idle -> running:
   * only transitions OUT of a terminal status and INTO 'spawning' are refused),
   * and `needs-you` has been a fully drawn UI state since R8 — the presentation
   * verdict, the pill, the interrupt banner and the home-screen group all exist.
   * The predicate that lights them is `live && status === 'idle'`, and until
   * this method nothing in the product ever wrote that status, so the whole
   * chain was unreachable on real data. This is the missing writer, and it is
   * why no new UI is needed to make a blocked session visible.
   *
   * WHY THE GRAPH AND NOT A SIDE-CHANNEL. Writing status makes the signal an
   * ordinary entity change, so it rides the durable event spine every other
   * change rides: ordered by `seq`, deduplicated client-side by the
   * drop-if-not-newer rule, replayed on reconnect from the client's cursor, and
   * it nudges a liveness re-read on arrival. A bespoke socket would have had to
   * re-earn all four.
   *
   * HONESTY BOUND. `'idle'` here means "this PTY has been silent for the host's
   * quiescence threshold", nothing more. It is NOT proof an agent is waiting on
   * a human — a silent `npm install` produces the same evidence — so no caller
   * may render it as a specific question. Distinguishing the two needs a
   * structured signal from the agent, which this repo does not have.
   */
  /**
   * Subscribe to "this session is live and can take a turn": after a resume
   * succeeds, after a spawn's first turn settles, and on each running/idle
   * activity transition this service writes. It is what a server-side OUTBOX
   * drains on (Forms W2: `form_deliveries` queued for a session that was not
   * live), so a queued answer arrives as the resumed session's next turn.
   *
   * Fire-and-forget, after the transition is written: a listener never delays,
   * and never fails, the lifecycle write it observes. Returns an unsubscribe.
   */
  onSessionLive(listener: SessionLiveListener): () => void {
    this.sessionLiveListeners.add(listener);
    return () => { this.sessionLiveListeners.delete(listener); };
  }

  private notifySessionLive(sessionId: string, cause: SessionLiveCause): void {
    for (const listener of this.sessionLiveListeners) {
      try {
        void Promise.resolve(listener(sessionId, cause)).catch((error: unknown) => {
          this.logger?.warn?.('SpawnService: session-live listener failed', {
            sessionId, cause, error: error instanceof Error ? error.message : String(error),
          });
        });
      } catch (error) {
        this.logger?.warn?.('SpawnService: session-live listener threw', {
          sessionId, cause, error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  handlePtyActivity = async (sessionId: string, activity: PtyActivity): Promise<void> => {
    const auth = this.sessionAuth.get(sessionId);
    // No claims ⇒ nothing can be written (see the sessionAuth docstring). Unlike
    // the exit path this is not worth shouting about: an activity signal for an
    // unknown session is a missed nicety, not a ghost row, and the exit path
    // legitimately deletes the claims before a late timer can fire.
    if (auth === undefined) return;
    // A PTY that has already gone means any status this would write is stale,
    // and the RPC would refuse it with a 23514 anyway. Checking here keeps a
    // routine race out of the error log.
    if (!this.pty.hasSession(sessionId)) return;
    try {
      await this.graph.transition(auth, {
        sessionId,
        status: activity === 'idle' ? 'idle' : 'running',
      });
      this.notifySessionLive(sessionId, activity === 'idle' ? 'idle' : 'running');
    } catch (error) {
      // Deliberately NOT `loud`. A failed exit transition leaves a ghost that
      // corrupts the concurrency cap forever; a failed activity transition
      // leaves a session showing the previous one of two non-terminal states,
      // and the next transition corrects it. Same reason it does not retry.
      this.logger?.warn?.('SpawnService: failed to record session activity transition', {
        sessionId,
        activity,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * The PTY-exit sink (R29's single writer). Wire this into
   * `PtyHostService`'s `onSessionStatus` at construction —
   * `createExecutionPtyHost` in the server's execution-handlers does exactly
   * that, and it is the only reason the graph ever learns an agent finished.
   */
  handlePtyExit = (
    sessionId: string,
    status: PtySessionStatus,
    exitInfo: PtyExitInfo = { exitCode: null, signal: null },
  ): Promise<void> => {
    const written = this.recordPtyExit(sessionId, status, exitInfo).finally(() => {
      if (this.endings.get(sessionId) === written) this.endings.delete(sessionId);
    });
    this.endings.set(sessionId, written);
    return written;
  };

  private async recordPtyExit(sessionId: string, status: PtySessionStatus, exitInfo: PtyExitInfo): Promise<void> {
    const auth = this.sessionAuth.get(sessionId);
    this.sessionAuth.delete(sessionId);
    // Tools report a nonzero command result in tool_exit_code. A wrapper
    // that exits normally has ended cleanly, including when that result is
    // nonzero; signal deaths still use the shared failure classification.
    if (this.toolSessions.delete(sessionId) && exitInfo.signal === null && exitInfo.exitCode !== null && !exitInfo.host?.problem) {
      status = 'completed';
    }
    // FIRST, before any graph write can fail, and on the ghost path too: the
    // process that read the space key (or the Codex login copy) is gone, so
    // the secret leaves the disk. A kill (containment) arrives here like any
    // other exit.
    await this.scrubSessionSecrets(sessionId);
    const { host } = exitInfo;
    if (host?.lost && await this.endWithHost(sessionId, host.at)) {
      if (auth !== undefined) {
        await this.recordUsageAfterExit(auth, sessionId);
        await this.releaseWorktreeLeaseAfterExit(auth, sessionId);
      }
      return;
    }
    if (auth === undefined) {
      this.loud(
        `PTY for session ${sessionId} exited (${status}) with no captured claims — ` +
          `the graph still believes this session is running. Expect a ghost session.`,
      );
      return;
    }
    // This is the ONE path with real evidence: node-pty observed the actual
    // exit and told us the code and the signal. So the OOM question is asked
    // here too — a signal death whose cgroup counter advanced is a memory kill,
    // and a signal death whose counter did not is something else. Unlike the
    // ghost path, the window here is one specific process's death, so a
    // positive attributes cleanly.
    const oomBefore = this.oomKillAtSpawn.get(sessionId) ?? null;
    this.oomKillAtSpawn.delete(sessionId);
    // A host has a group for each of its agents, and knows whether it was this one.
    const killedForMemory = host
      ? host.outOfMemory === true
      : exitInfo.signal !== null && oomKillObserved(oomBefore, await readOomKillCount());
    try {
      const ending: TransitionInput = {
        sessionId,
        status: EXIT_STATUS_MAP[status],
        // A row that is still live after the end of its host began later than that.
        ...(host && !host.lost ? { exitedAt: host.at } : {}),
        exitCode: exitInfo.exitCode,
        // A clean 'completed' exit needs no narrative — exit_code alone says
        // it. 'failed' always gets an explicit statement of what the PTY
        // actually reported (see describePtyExit) — never left for `error` to
        // stay NULL by default.
        ...(status === 'failed' ? { error: describePtyExit(exitInfo) } : {}),
        ...endingFromPtyExit(status, exitInfo, killedForMemory),
      };
      // An ending in this process has only this one moment. One in a host is kept there until it is written down.
      if (host) await this.untilWritten(sessionId, () => this.graph.transition(auth, ending));
      else await this.graph.transition(auth, ending);
      // The one path with a real exit event, and so the one moment the file
      // is complete — the process that wrote it has exited. Runs after the
      // transition and inside its own catch; see the method.
      await this.recordUsageAfterExit(auth, sessionId);
    } catch (error) {
      // LOUD, always, even with no logger injected.
      //
      // This is the failure that compounds in silence: the row stays 'running',
      // the UI paints a dead agent as live, and the session keeps counting
      // against the concurrency cap — so spawning degrades over hours for
      // reasons nobody can trace back to here. A ghost session that announces
      // itself is recoverable; a silent one is not. The SQLSTATE is included
      // because 42501 here means a claims problem, not an RLS policy problem,
      // and those look identical from the outside.
      const sqlState =
        (error as { code?: string } | null)?.code ?? '(no sqlstate)';
      this.loud(
        `FAILED to transition work_session ${sessionId} to ` +
          `${EXIT_STATUS_MAP[status]} after its PTY exited — sqlstate=${sqlState}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      this.logger?.error(
        'SpawnService: failed to record PTY exit transition',
        error instanceof Error ? error : new Error(String(error)),
        { sessionId, status, sqlState },
      );
    } finally {
      // In `finally`, not after the `try`: a transition that FAILED still means
      // the agent is gone, and the checkout must come back either way.
      await this.releaseWorktreeLeaseAfterExit(auth, sessionId);
    }
  }

  /** It ended with its host, whoever it works for. That puts an agent on the list of who comes back (490). */
  private async endWithHost(sessionId: string, lostAt: string): Promise<boolean> {
    try {
      return await this.untilWritten(sessionId, async () => await this.hosts?.endWithHost(sessionId, lostAt) ?? false);
    } catch (error) {
      this.loud(`session ${sessionId} ended with its host, and that could not be recorded: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** Writes an ending that a host keeps for us, also when the database is away for a while. */
  private untilWritten<T>(sessionId: string, write: () => Promise<T>): Promise<T> {
    return untilAnswered(write, (error) => {
      this.logger?.warn?.('SpawnService: an ending waits for the database', {
        sessionId, error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /**
   * The one lookup that turns a session (or a path) back into the worktree it
   * is bound to.
   *
   * `work_sessions` records the workdir PATH, not the worktree entity id, and
   * `WorkSessionResumeInfo` carries no worktree id either — so both the resume
   * lease and the exit release have to ask the allocation table. Scoping to
   * THIS node is not a limitation of the query, it is the correct bound: an
   * allocation is a checkout on a specific node's disk, and both callers have
   * already established that the checkout is on this one (resume stat()ed the
   * directory; exit just ran a PTY in it).
   *
   * Returns null rather than throwing. Both callers have a defined, non-fatal
   * behaviour for "no allocation", and neither should turn a bookkeeping gap
   * into a dead session.
   */
  private async findWorktreeAllocation(
    auth: GraphAuth,
    match: (row: WorktreeAllocationRow) => boolean,
  ): Promise<WorktreeAllocationRow | null> {
    // A node with no id owns no allocations to look up — `worktree_allocations`
    // is keyed by node_id, so there is nothing to ask for.
    if (this.nodeId === null) return null;
    try {
      const rows = await this.graph.listNodeWorktreeAllocations(auth, this.nodeId);
      return rows.find(match) ?? null;
    } catch (error) {
      this.logger?.warn?.('SpawnService: could not read this node worktree allocations', {
        nodeId: this.nodeId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * D6a — hand the checkout back when the agent that held it is gone.
   *
   * This used to be a literally empty `finally { }`. The consequence was not
   * theoretical: the lease is a `unique(lease_session_id) where not null` row
   * that nothing else clears on a CLEAN exit, so a session that finished
   * normally PINNED its worktree. Reconciliation does release a lease held by a
   * terminal session — but reconciliation is a node-boot sweep, so in practice
   * the checkout stayed unavailable until the next reboot.
   *
   * The worktree itself is NEVER touched here. §6.3: a checkout may hold
   * unpushed work, and an exiting process is evidence about a process, not
   * about a directory.
   *
   * Loud but non-fatal, and it must stay that way — this runs in the `finally`
   * of the exit transition, and a throw here would replace the transition's
   * own (already reported) outcome with this one.
   */
  private async releaseWorktreeLeaseAfterExit(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<void> {
    try {
      const allocation = await this.findWorktreeAllocation(
        auth,
        (row) => row.leaseSessionId === sessionId,
      );
      if (!allocation) return;
      await this.graph.releaseWorktreeLease(auth, allocation.worktreeId);
    } catch (error) {
      // LOUD for the same reason the transition above is: the damage is a
      // worktree that silently stops being allocatable, and the node degrades
      // over hours with nothing pointing back here.
      this.loud(
        `FAILED to release the worktree lease held by session ${sessionId} after its PTY ` +
          `exited — that checkout stays leased to a dead session until the next ` +
          `reconciliation sweep: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.logger?.error?.(
        'SpawnService: failed to release worktree lease on PTY exit',
        error instanceof Error ? error : new Error(String(error)),
        { sessionId },
      );
    }
  }

  /** Exit-path failures must never depend on a logger having been injected. */
  private loud(message: string): void {
    // eslint-disable-next-line no-console
    console.error(`[tm8:SpawnService] ${message}`);
  }

  /** Best-effort removal of a session's manifest file. Used by tests + cleanup. */
  async discardManifest(sessionId: string): Promise<void> {
    await rm(this.manifestPathFor(sessionId), { force: true });
  }
}

/**
 * The selection a session was launched with, from its recorded manifest, for
 * resume to replay. Stored JSON, so it is parsed with the contract's own
 * schemas. A malformed (or over-ceiling) record is never half-applied: the
 * resume loads the defaults and `invalid` makes its audit say
 * `replay-invalid`, so it is never misread as a launch that selected nothing.
 */
export function replayedSelection(posture: SessionLaunchPosture | null | undefined): {
  selection?: SpawnSelection;
  selectionReasons?: NonNullable<SpawnRequest['selectionReasons']>;
  /** The launch's budget override. A malformed record is dropped alone: it changes a trim, never what loads. */
  contextBudgets?: NonNullable<SpawnRequest['contextBudgets']>;
  invalid?: true;
} {
  const budgets = ContextBudgetsSchema.safeParse(posture?.contextBudgets);
  const contextBudgets = posture?.contextBudgets !== undefined && budgets.success ? { contextBudgets: budgets.data } : {};
  const hasSelection = posture?.selection !== undefined;
  const hasReasons = posture?.selectionReasons !== undefined;
  const selection = SpawnSelectionSchema.safeParse(posture?.selection);
  const reasons = SpawnSelectionReasonsSchema.safeParse(posture?.selectionReasons);
  if ((hasSelection && !selection.success) || (hasReasons && !reasons.success)) return { invalid: true, ...contextBudgets };
  return {
    ...contextBudgets,
    ...(hasSelection && selection.success ? { selection: selection.data } : {}),
    ...(hasReasons && reasons.success ? { selectionReasons: reasons.data } : {}),
  };
}
