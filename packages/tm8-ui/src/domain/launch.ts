/**
 * THE LAUNCH DATA LAYER (D44) — Run's configuration as registry data.
 *
 * Every task row's Run opens a launch configuration: teammate, model, project,
 * mode. This module owns the DATA and the contract-shaped submit; it renders
 * nothing and imports no seam. The interaction shape is the maestro
 * TaskTile/LaunchConfigDropdown pattern (row Run → inline quick config → full
 * sheet) as a UX reference; the T5-5 canvas is the DESIGN authority for the
 * sheet itself.
 *
 * The whole point of it being data: `buildSpawnInput` produces a verbatim
 * `ExecutionSpawnInput`, so the quick config and the full sheet submit the SAME
 * contract object through `seam.commands.spawn`. Two surfaces, one builder, no
 * chance of them drifting into two different spawn semantics.
 *
 * L6 runs through the whole file: a launch that cannot proceed says WHY, with
 * the mechanism named, and never renders an enabled control over a refusal.
 */
import type {
  ContextBudgets,
  CredentialProviderName,
  EntityId,
  ExecutionSpawnInput,
  InteractionProfileStatus,
  LaunchContextRole,
  LaunchContextSource,
  LaunchModelEffort,
  ProjectId,
  SpawnWorkdir,
  SpawnSelectionDefaultReason,
  SpawnSelectionGroup,
} from '@tm8/contract';
import { chatCredentialProviderForModel, LAUNCH_MODEL_CATALOG, launchModel, storedLaunchModel, SPAWN_SELECTION_GROUP_LIMIT, shortIntentTitle } from '@tm8/contract';
import { BYTE_BUDGETS, contextBudgetOverrun } from '@tm8/prompt';
import { catalogModelsFor } from './model-catalog';
import { MEMORY_IDS_MAX } from './memory';

// ---------------------------------------------------------------------------
// Agent tools and models
// ---------------------------------------------------------------------------

/**
 * The tool that runs the session. `agentTool` is a free string in the contract
 * (`ExecutionSpawnInput.agentTool?: string | null`), so this list is the UI's
 * offering, not a contract enum — a node may accept tools not named here, and
 * a teammate's recorded tool is honoured even if it is absent from this list.
 */
export interface AgentToolDef {
  id: string;
  label: string;
  models: readonly ModelDef[];
}

export interface ModelDef {
  id: string;
  label: string;
  /** Shown beside the label; the honest note about what picking this costs. */
  note?: string;
}

export const AGENT_TOOLS: readonly AgentToolDef[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    models: LAUNCH_MODEL_CATALOG
      .filter((entry) => entry.agentTool === 'claude-code')
      .map((entry) => ({ id: entry.model, label: entry.label, note: entry.note })),
  },
  {
    id: 'codex',
    label: 'Codex',
    models: LAUNCH_MODEL_CATALOG
      .filter((entry) => entry.agentTool === 'codex')
      .map((entry) => ({ id: entry.model, label: entry.label, note: entry.note })),
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    models: LAUNCH_MODEL_CATALOG
      .filter((entry) => entry.agentTool === 'deepseek')
      .map((entry) => ({ id: entry.model, label: entry.label, note: entry.note })),
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    models: LAUNCH_MODEL_CATALOG
      .filter((entry) => entry.agentTool === 'antigravity')
      .map((entry) => ({ id: entry.model, label: entry.label, note: entry.note })),
  },
];

export function agentTool(id: string | null | undefined): AgentToolDef | null {
  return AGENT_TOOLS.find((t) => t.id === id) ?? null;
}

/**
 * The models offered for a tool. A tool this UI does not know returns an EMPTY
 * list rather than a default one — offering a model the tool may not accept is
 * the kind of confident guess that produces a refusal at spawn time.
 */
export function modelsFor(toolId: string | null | undefined): readonly ModelDef[] {
  // READS THE EDITABLE CATALOG, not the frozen constant. Settings can add a
  // model this node was never shipped knowing about, and hide one it was — and
  // a settings screen whose changes never reached the picker would be exactly
  // the decorative control this codebase refuses everywhere else.
  //
  // `nodeKey` is threaded from the caller because the catalog is per node; the
  // default keeps every existing call site working against the local one.
  return catalogModelsFor(currentNodeKey(), toolId).map((entry) => ({
    id: entry.model,
    label: entry.label,
    ...(entry.note ? { note: entry.note } : {}),
  }));
}

/**
 * The node the model catalog is read against.
 *
 * A module-level value rather than a parameter: `modelsFor` is called from
 * render in several places that have no reason to know about servers, and
 * threading a node key through all of them to serve one setting would put a
 * transport fact in the middle of the launch domain. The shell sets it once
 * when the active server changes.
 */
let activeNodeKey = 'local';

export function setCatalogNodeKey(nodeKey: string): void {
  activeNodeKey = nodeKey;
}

export function currentNodeKey(): string {
  return activeNodeKey;
}

// ---------------------------------------------------------------------------
// Session mode
// ---------------------------------------------------------------------------

/** `ExecutionSpawnInput['mode']` verbatim — the contract's own union. */
export type LaunchMode = NonNullable<ExecutionSpawnInput['mode']>;

export interface LaunchModeDef {
  id: LaunchMode;
  label: string;
  description: string;
}

export const LAUNCH_MODES: readonly LaunchModeDef[] = [
  { id: 'worker', label: 'Worker', description: 'Works the task alone.' },
  { id: 'coordinator', label: 'Coordinator', description: 'Spawns and directs its own workers.' },
  {
    id: 'coordinated-worker',
    label: 'Coordinated worker',
    description: 'Works under a coordinator that already exists.',
  },
  {
    id: 'coordinated-coordinator',
    label: 'Coordinated coordinator',
    description: 'Coordinates beneath another coordinator.',
  },
  {
    id: 'dispatcher',
    label: 'Dispatcher',
    description: 'Routes work to the right teammate. Never does the work itself.',
  },
];

// ---------------------------------------------------------------------------
// Projects, trust, and the scratch root
// ---------------------------------------------------------------------------

/**
 * T5-5 draws the trust gate as a per-project state with its own copy:
 * "untrusted — can't host sessions · trust it in Node settings ↗". Trust is
 * SERVER truth; this shape carries it plus the honest wording, exactly as
 * `capabilityReasons` does for entity capabilities.
 */
export interface LaunchProjectOption {
  projectId: ProjectId;
  name: string;
  /** Server truth. `false` ⇒ the project cannot host a session at all. */
  trusted: boolean;
  /** Why it cannot, when it cannot. Rendered as the disabled reason (L6). */
  untrustedReason?: string;
  /** Where it is, when the viewer may see that; it names a project that has only an id. */
  detail?: string;
}

export const ADDITIONAL_PROJECTS_UNAVAILABLE_REASON =
  'Extra project associations are not wired yet: they are in_project edges, and the facade seam has no edge-creating command. The first project is the launch root and DOES take effect.';

export const UNTRUSTED_REASON =
  "untrusted — can't host sessions · trust it in Node settings";

/**
 * The projectless option. `ExecutionSpawnInput.projectId` omitted/null means a
 * scratch session in a server-managed temp dir, so scratch is not a special
 * case in the submit — it is the ABSENCE of a project, which is why it needs
 * no separate flag.
 */
export const SCRATCH_OPTION = {
  id: 'scratch' as const,
  label: 'Scratch',
  description: 'No project — a server-managed temporary directory.',
};

export type LaunchTarget = { kind: 'project'; projectId: ProjectId } | { kind: 'scratch' };

/**
 * The two ways a project-backed session can be given a working directory.
 *
 * `worktree` is an ISOLATED CHECKOUT on its own branch; `project` is the
 * SHARED one every other session in that project is also sitting in. That is
 * the whole distinction, and it is the reason this is a user-facing choice
 * rather than a default: two sessions editing one checkout collide, and a
 * session that must produce a reviewable branch cannot do it from the shared
 * tree.
 */
export type WorkdirMode = 'project' | 'worktree';

/** The chip vocabulary, in the domain so no screen spells these out. */
export const WORKDIR_MODE_OPTIONS: readonly { id: WorkdirMode; label: string; description: string }[] = [
  {
    id: 'worktree',
    label: 'Worktree',
    description: 'An isolated checkout on its own branch. Nothing else can edit it while this session runs.',
  },
  {
    id: 'project',
    label: 'Current branch',
    description: 'The project’s shared checkout, as it stands right now — including anything uncommitted.',
  },
];

/** Keep target construction in the launch domain so rendering code never branches on entity vocabulary. */
export function defaultLaunchTarget(projectId: ProjectId | null | undefined): LaunchTarget {
  return projectId ? { kind: 'project', projectId } : { kind: 'scratch' };
}

// ---------------------------------------------------------------------------
// Profile resolution
// ---------------------------------------------------------------------------

/**
 * T5-5 shows the resolved profile rather than a picker alone: the viewer sees
 * WHICH profile will govern the session and WHERE it came from, so an
 * inherited default is never mistaken for an explicit choice.
 */
export interface ProfileResolution {
  profileId: EntityId | null;
  label: string;
  /** How this profile was arrived at — the provenance, not just the value. */
  source: 'explicit' | 'teammate-default' | 'space-default' | 'none';
}

/**
 * A profile the launch may pin (D51.3 / T2-4 status honesty).
 *
 * Only `active` profiles are SELECTABLE. `draft` and `retired` still RENDER,
 * disabled-with-reason — a profile that exists and cannot be used is a fact the
 * viewer needs, and hiding it makes the list silently disagree with the
 * Interaction Profiles view where the same rows are visible.
 */
export interface LaunchProfileOption {
  profileId: EntityId;
  label: string;
  status: InteractionProfileStatus;
  /** The version that would be pinned, shown because pinning is immutable. */
  version?: number | null;
  /** Why it cannot be picked, when it cannot. */
  unavailableReason?: string;
}

export const PROFILE_STATUS_REASON: Readonly<Record<InteractionProfileStatus, string | null>> = {
  active: null,
  draft: 'draft — not activated yet, so it cannot govern a session',
  retired: 'retired — kept for the sessions that already pinned it, not available for new ones',
};

/** Only `active` may be pinned. The other two are visible and refused. */
export function profileSelectable(option: LaunchProfileOption): boolean {
  return option.status === 'active';
}

export function profileRefusal(option: LaunchProfileOption): string | null {
  return option.unavailableReason ?? PROFILE_STATUS_REASON[option.status];
}

/**
 * T2-4's immutability law, rendered BEFORE commit rather than discovered after.
 * A profile pinned at launch governs the session for its whole life even if the
 * profile is edited or retired later — which is exactly the kind of consequence
 * that must be visible at the moment it binds, not in a changelog.
 */
export const PROFILE_PINNED_CAPTION =
  'Pinned at launch: this session keeps this profile version for its whole life, even if the profile is edited or retired later.';

/**
 * One step of the resolution chain. D51.3 requires the CHAIN to be shown, not
 * just its winner — an inherited default and a deliberate pick look identical
 * once resolved, and only the chain distinguishes them.
 */
export interface ProfileChainStep {
  source: Exclude<ProfileResolution['source'], 'none'>;
  profileId: EntityId | null;
  label: string;
}

/**
 * Resolve space → teammate → explicit, later steps winning. Returns the whole
 * chain alongside the outcome so a surface can render both; `effectiveIndex` is
 * -1 when nothing in the chain supplied a profile.
 */
export function resolveProfileChain(chain: readonly ProfileChainStep[]): {
  resolution: ProfileResolution;
  chain: readonly ProfileChainStep[];
  effectiveIndex: number;
} {
  let index = -1;
  for (let i = 0; i < chain.length; i += 1) {
    if (chain[i].profileId !== null) index = i;
  }
  const winner = index === -1 ? null : chain[index];
  return {
    chain,
    effectiveIndex: index,
    resolution: winner
      ? { profileId: winner.profileId, label: winner.label, source: winner.source }
      : { profileId: null, label: '', source: 'none' },
  };
}

export function describeProfile(resolution: ProfileResolution): string {
  switch (resolution.source) {
    case 'explicit':
      return `${resolution.label} · chosen for this launch`;
    case 'teammate-default':
      return `${resolution.label} · this teammate's default`;
    case 'space-default':
      return `${resolution.label} · the space default`;
    case 'none':
    default:
      // Honest hollow (D7 vocabulary): no profile is a real state, not an error.
      return 'no interaction profile — the node default applies';
  }
}

// ---------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------

/**
 * T5-5's own note: "Capacity before commitment. The footer states slots free
 * BEFORE launch; the refusal card below covers the race where they vanish
 * mid-flight." So capacity is presented twice, for two different truths — a
 * pre-launch statement and a post-refusal explanation — and the second is not
 * a failure of the first.
 */
export interface LaunchCapacity {
  slotsFree: number;
  slotsTotal: number;
  /**
   * How many of the used slots are held by sessions with no process on the
   * node (403): dead rows the lost-session reaper retires within its window.
   * Absent when the node does not report it, and then nothing is said.
   */
  ghosts?: number;
}

/** Launch resource view models hydrated from the active seam. */
export interface LaunchTeammate {
  id: string;
  name: string;
  initial: string;
  model: string;
  agentTool: string;
  owner: string;
  defaultProfileId?: string;
  liveSessions?: number | null;
  /** `team_members.mode` as the summary projects it; absent on a node that doesn't. */
  mode?: string | null;
  /** Said beside the model: this teammate's saved one is retired, and `model` is what a launch uses instead. */
  modelNote?: string;
}

/**
 * The model a launch preselects for a teammate. A retired one that its maker
 * replaced becomes the replacement, with a sentence that says so; the saved
 * teammate is not changed. Null when this node cannot launch what it recorded.
 */
export function teammateLaunchModel(saved: string | null | undefined, agentTool: string | null | undefined): { model: string; note?: string } | null {
  const recorded = storedLaunchModel(saved);
  const offered = launchModel(recorded?.replacedBy ?? recorded?.model);
  if (!recorded || !offered || offered.agentTool !== agentTool) return null;
  return offered.model === recorded.model
    ? { model: offered.model }
    : { model: offered.model, note: `${recorded.label} was retired. This launch uses ${offered.label}.` };
}

/**
 * THE ROSTER ORDER — recently launched first, then everyone else by name.
 *
 * The roster had no ordering rule at all. `data.launch` derives it from
 * `Object.values(entities)`, which is the domain store's key-insertion order:
 * the localStorage seed, then hydrate's answer, then live events. That is a
 * by-product, not a sort, and it changes shape between boots — so the picker
 * offered the same people in a different order every time, and `teammates[0]`
 * (the seeded default in both pickers, and the ONLY choice in New Session)
 * was whoever happened to land first.
 *
 * TWO BANDS, and the second one matters as much as the first. Recents answer
 * "the person I keep launching"; the alphabetical tail answers "the person I
 * launched once, three weeks ago". Ranking recents alone would leave that tail
 * in insertion order — still arbitrary, still reshuffling — so a viewer with an
 * empty history would see no improvement at all. Alphabetical is the tail rule
 * because it is the one a reader can PREDICT: you can aim for a name before the
 * list has finished rendering.
 *
 * `numeric` collation, so "Worker 2" precedes "Worker 10" rather than trailing
 * it — seeded rosters are numbered, and a plain lexical sort gets that backwards.
 *
 * TOTAL, not merely consistent: equal ranks fall through to name and then to
 * id, and ids are unique, so no two rows ever compare equal. An ordering with
 * ties would let the engine's sort leave them in — you guessed it — insertion
 * order, reintroducing the instability at the exact rows most likely to collide.
 *
 * PURE, and it copies. The input is a memo's output feeding React; sorting it
 * in place would mutate a value other consumers already hold.
 */
export function orderTeammatesByRecency<T extends { id: string; name: string }>(
  teammates: readonly T[],
  recentIds: readonly string[],
): readonly T[] {
  // A Map, not `indexOf` inside the comparator: that would be O(n·m·log n) over
  // a list this sits in front of on every render.
  const rank = new Map<string, number>();
  recentIds.forEach((id, index) => {
    // FIRST occurrence wins, matching the store's own dedupe rule, so a
    // hand-edited or double-written list cannot rank one id twice.
    if (!rank.has(id)) rank.set(id, index);
  });
  const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  // An id that is in no recents list ranks after every id that is.
  const rankOf = (t: T): number => rank.get(t.id) ?? Number.MAX_SAFE_INTEGER;
  return [...teammates].sort((a, b) => {
    const byRank = rankOf(a) - rankOf(b);
    if (byRank !== 0) return byRank;
    const named = byName.compare(a.name, b.name);
    if (named !== 0) return named;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export interface LaunchProject {
  id: string;
  name: string;
  trusted: boolean;
  detail: string;
  reason?: string;
  scratch?: boolean;
  selectedByDefault?: boolean;
}

export interface LaunchProfile {
  id: string;
  name: string;
  version: number;
  status: InteractionProfileStatus;
  isSpaceDefault?: boolean;
  isServerDefault?: boolean;
  /** Safe launch-time presentation; profiles never grant these operations. */
  templateKey: string;
  contentSurfaces: readonly ['terminal', 'chat'];
  initialContentSurface: 'terminal' | 'chat';
}

/**
 * The only static interaction template shipped by the current node. Active
 * profiles are validated against this closed registry before launch, so these
 * are safe presentation facts rather than inferred permissions.
 */
export const CORE_CHAT_LAUNCH_PRESENTATION = Object.freeze({
  templateKey: 'tm8.chat.core',
  contentSurfaces: Object.freeze(['terminal', 'chat']) as readonly ['terminal', 'chat'],
  initialContentSurface: 'chat' as const,
});

/**
 * `TM8_SESSION_CAP=unlimited` reports its total as int4's maximum, because the
 * `execution.spawn` RPC takes an `integer` cap and has no way to say "no limit".
 * Rendered literally that reads "2147483647 of 2147483647 session slots free",
 * which looks like a bug rather than a configuration. Show the live count and
 * name the state instead — the number that still carries information is `used`.
 *
 * The threshold is a large FLOOR rather than an equality test on int4-max: the
 * operator may equally have written `TM8_SESSION_CAP=100000`, which is the same
 * intent expressed with a number, and should read the same way.
 */
const EFFECTIVELY_UNLIMITED_SLOTS = 100_000;

export function describeCapacity(c: LaunchCapacity): string {
  // A full cap with dead rows in it reads as a refusal for no reason unless
  // it says so: the slots come back when the reaper retires them.
  const dead = c.ghosts !== undefined && c.ghosts > 0
    ? ` · ${String(c.ghosts)} held by dead sessions, reaping`
    : '';
  if (c.slotsTotal >= EFFECTIVELY_UNLIMITED_SLOTS) {
    const used = c.slotsTotal - c.slotsFree;
    return `${used} live · no session limit${dead}`;
  }
  return `${c.slotsFree} of ${c.slotsTotal} session slots free${dead}`;
}

/** The launch card's compact count: "12/40", or "14/∞" when the node has no cap. */
export function capacitySlots(c: LaunchCapacity): string {
  const used = c.slotsTotal - c.slotsFree;
  return `${String(used)}/${c.slotsTotal >= EFFECTIVELY_UNLIMITED_SLOTS ? '∞' : String(c.slotsTotal)}`;
}

// ---------------------------------------------------------------------------
// Per-teammate launch state (D46 — corrected)
// ---------------------------------------------------------------------------

/**
 * T5-5 draws "● 1 live session already" on a teammate row. The link from a
 * work_session to the persona it runs as is a `relates_to` EDGE written in the
 * spawn transaction — it is NOT on the state arm, and it is NOT `createdBy`.
 *
 * `createdBy` records the INITIATING ACTOR: normally the human member who
 * clicked Run, and under `can_act_as` delegation possibly a DIFFERENT
 * team_member than the persona. So a `createdBy`-based derivation is wrong in
 * both directions — permanently hollow for ordinary sessions, and wrongly
 * attributed for delegated ones (bridge, tree-verified, 2026-07-28).
 *
 * Correct derivation: the relates_to edge join (the domain store's edge index,
 * or `seam.connections()`) INTERSECTED with the liveness verdict. Never a
 * count of records that merely claim to be running.
 */
export interface TeammateLaunchState {
  teamMemberId: EntityId;
  /**
   * Live sessions running AS this persona. `null` means UNKNOWABLE right now —
   * the edges are not hydrated — and renders hollow-with-reason, never as 0.
   * Zero and unknown are different facts and the chip must not merge them.
   */
  liveSessionCount: number | null;
  /** Why the count is absent, when it is. */
  hollowReason?: string;
}

export const EDGES_NOT_HYDRATED_REASON =
  'session-to-teammate links are not loaded yet — the count is unknown, not zero';

export function describeTeammateLoad(state: TeammateLaunchState): string {
  if (state.liveSessionCount === null) return state.hollowReason ?? EDGES_NOT_HYDRATED_REASON;
  if (state.liveSessionCount === 0) return 'no live sessions';
  return `● ${state.liveSessionCount} live session${state.liveSessionCount === 1 ? '' : 's'} already`;
}

// ---------------------------------------------------------------------------
// The configuration, and its refusals
// ---------------------------------------------------------------------------

export interface LaunchConfig {
  teamMemberId: EntityId | null;
  agentToolId: string | null;
  model: string | null;
  reasoningEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra' | null;
  accessMode: 'safe' | 'acceptEdits' | 'auto' | 'plan' | 'fullAccess' | null;
  /** Independent source selection per provider. An absent key means auto. */
  credentialSources?: NonNullable<ExecutionSpawnInput['credentialSources']> | null;
  /** A pinned space credential per provider whose source is `space`; absent means its default. */
  spaceCredentialIds?: NonNullable<ExecutionSpawnInput['spaceCredentialIds']> | null;
  /** Compatibility for cached configs created before provider splitting. */
  credentialSource?: NonNullable<ExecutionSpawnInput['credentialSource']> | null;
  /**
   * The ··· menu's harness pick for a claude-code lane: lean (`minimal`) or
   * everything the account has (`inherit`). Absent/null means the teammate's
   * default, and nothing is sent.
   */
  harnessSurface?: NonNullable<ExecutionSpawnInput['harnessSurface']> | null;
  /**
   * The ··· menu's plugin pick for a lean launch. Absent/null means the
   * teammate's list; an array — even empty — is an explicit pick and is sent.
   */
  plugins?: readonly string[] | null;
  /**
   * What routes a plugin pick through skills (design 01a0d348 §3.5, F3), read
   * from `skills.preview`. Absent: the pick rides `plugins` as it always has.
   * See `routePluginPick`.
   */
  pluginSkills?: LaunchPluginSkills | null;
  mode: LaunchMode;
  target: LaunchTarget;
  /**
   * WHERE THE WORK LANDS inside a project target: the shared checkout, or an
   * isolated worktree branched off it.
   *
   * OPTIONAL AND ABSENT-MEANS-PROJECT on purpose. Every launch surface that
   * predates this field keeps its exact previous behaviour — `undefined`
   * narrows to `{ mode: 'project' }`, byte-identical to the hardcoded value it
   * replaced — so this widens what the UI can SAY without changing what any
   * existing caller says.
   *
   * WHY IT HAD TO EXIST: the contract has carried `{ mode: 'worktree' }` in
   * `SpawnWorkdirSchema` all along, but `LaunchTarget` offers only project and
   * scratch, so `buildSpawnInput` could narrow only two ways. A worktree was
   * literally unrequestable from tm8-ui — not refused, not hidden behind a
   * flag, just absent from the vocabulary. This is the vocabulary.
   *
   * Ignored when the target is scratch: a scratch session has no project to
   * branch from, so a worktree there is not a thing to refuse, it is a thing
   * that cannot be described.
   */
  workdirMode?: WorkdirMode | null;
  /**
   * The ref a worktree is cut from. Absent lets the node choose its own base,
   * which is the honest default — the UI does not always know the checkout's
   * current branch, and inventing one would be a claim rather than a choice.
   */
  worktreeBaseRef?: string | null;
  /**
   * D51.4 — additional project associations beyond the launch root.
   *
   * ADDITIVE on purpose: `target` remains the first pick / launch root / initial
   * cwd, which spawn genuinely performs via `projectId`. These extras are
   * `in_project` EDGES, and the stamped seam has no edge-creating command — so
   * they are collected, rendered, and REFUSED with the reason, never silently
   * accepted as if they would take effect. §10.7 register class.
   */
  additionalProjectIds?: readonly ProjectId[];
  /** Set only when the viewer has explicitly consented to an untrusted root. */
  confirmUntrusted?: true;
  interactionProfileId?: EntityId;
  promptExtra?: string | null;
  /**
   * Spawn-time memory hand-off (D3a). These memories are injected for THIS
   * session only and do not join the teammate's working set — the sheet says so
   * where it is picked, because a picker that silently taught the persona
   * something permanent would be a very quiet surprise.
   *
   * Capped at `MEMORY_IDS_MAX`: the contract types it `max(32)`
   * (`schemas.ts:1662`), and a 33rd would be refused by the node after the
   * viewer had already committed.
   */
  memoryIds?: readonly EntityId[];
  /**
   * The launch's EXACT sets (design 01a0d348 §5.1, I9) — the sheet's
   * per-group edits, or Ask Jev's ticks — each group replacing that group's
   * defaults; a group left out keeps them (`composeSelection`).
   * `buildSpawnInput` then drops `memoryIds`, since the contract refuses the
   * pair.
   */
  mcpSelections?: import("../mcp/port").McpSelection[];
  /**
   * Connectors of the person's OWN claude.ai account for this launch
   * (`launch.claudeConnectors`). Absent or empty: none, which is every launch
   * nobody switched one on for.
   */
  claudeConnectors?: readonly { name: string; url: string }[];
  selection?: {
    readonly memoryIds?: readonly EntityId[];
    readonly skillIds?: readonly EntityId[];
    readonly referenceIds?: readonly EntityId[];
    /** Teammates the agent is told it can ask; ignored for a dispatcher, which has them all. */
    readonly teammateIds?: readonly EntityId[];
  };
  /**
   * Why each group this launch does NOT select was left to its defaults
   * (design 01a0d348 §5.2, I9): `not-asked`, or `jev-failed` / `jev-pending`.
   * Audit-only — the node records it in `manifest.context.groups` and it never
   * changes what loads. Never names a group `selection` names (the node
   * refuses that); `composeSelection` builds both.
   */
  selectionReasons?: Partial<Record<SpawnSelectionGroup, SpawnSelectionDefaultReason>>;
  /** The Ask Jev run that informed this launch, linked for cost. Never interpreted. */
  jevRunId?: EntityId;
  /**
   * This launch's override of the pinned profile's `contextBudgets` (design
   * 01a0d348 §10 Q5.4): a key replaces the profile's budget for that group,
   * for this session only. Absent, or with no key set, it is not sent and the
   * profile's budgets hold. Lenient at the node: an over-promise is recorded
   * with a warning, never refused (`contextBudgetsOverrun` says so first).
   */
  contextBudgets?: ContextBudgets;
}

/**
 * The per-launch budget override's ceiling check — the node's own
 * (`@tm8/prompt` `contextBudgetOverrun`, decision D1 01a0d77b), called with the
 * node's default prompt policy: the budgets must fit `combinedInitialInjection`
 * beside the frame baseline (kernel + manifest ceilings), and a key the
 * override leaves out counts at its node default. The pinned profile may set
 * its own budgets and ceilings, which this sheet does not read, so the node's
 * manifest warning is the record; this is the warning at the point of typing.
 */
export const NODE_PROMPT_POLICY = {
  kernelMaxBytes: BYTE_BUDGETS.kernel,
  manifestMaxBytes: BYTE_BUDGETS.manifest,
  initialContextMaxBytes: BYTE_BUDGETS.combinedInitialInjection,
} as const;

/** Null when this launch's budgets fit the prompt (or none is set); else how far over they are. */
export function contextBudgetsOverrun(budgets: ContextBudgets | undefined): { promised: number; room: number; over: number } | null {
  if (!budgets || Object.values(budgets).every((bytes) => bytes === undefined)) return null;
  const overrun = contextBudgetOverrun({ promptPolicy: NODE_PROMPT_POLICY, contextBudgets: budgets });
  return overrun ? { promised: overrun.promised, room: overrun.cap - overrun.baseline, over: overrun.over } : null;
}

/** `skills.preview`'s plugin → skill facts for one teammate and task set. */
export interface LaunchPluginSkills {
  /** The launch's edge-driven skill defaults, in spawn order. */
  readonly defaults: readonly string[];
  /** Per installed plugin id, its skill entities; a plugin with none is MCP-only. */
  readonly byPlugin: Readonly<Record<string, readonly string[]>>;
}

/** What the ··· Plugins row reads for one teammate (and the launch's tasks). */
export interface LaunchPluginFacts {
  /** Installed plugin ids a launch by this viewer could load. */
  readonly installed: readonly string[];
  /** Absent when the node did not say; the pick then rides `plugins`. */
  readonly pluginSkills?: LaunchPluginSkills;
}

export type LoadInstalledPlugins = (
  teamMemberId: string,
  taskIds?: readonly string[],
) => Promise<LaunchPluginFacts | null>;

/** `skills.preview`'s answer, as the ··· Plugins row reads it. */
export function pluginFactsOf(preview: {
  installedPlugins?: readonly string[];
  pluginSkillIds?: Readonly<Record<string, readonly string[]>>;
  defaultSkillIds?: readonly string[];
}): LaunchPluginFacts | null {
  if (!preview.installedPlugins) return null;
  return {
    installed: preview.installedPlugins,
    ...(preview.pluginSkillIds && preview.defaultSkillIds
      ? { pluginSkills: { defaults: preview.defaultSkillIds, byPlugin: preview.pluginSkillIds } }
      : {}),
  };
}

/**
 * A plugin pick, split the way it reaches the node (design 01a0d348 §3.5, F3).
 *
 * A picked plugin that HAS skill entities is selected through them: its skill
 * ids join `selection.skillIds`, and spawn turns the plugin on because an
 * effective skill belongs to it (recorded `effective-skill`). Only plugins
 * with no skill entity (MCP-only) stay on `plugins`, which is still sent — even
 * empty — because a pick replaces the teammate's list.
 *
 * A present `skillIds` is an EXACT set: spawn narrows the skills to it and
 * records every default it leaves out as `not-selected`. So the whole set is
 * sent, seeded as the launch sheet seeds it: the sheet's own `skillIds` when it
 * sent some, else the launch's defaults — then ∪ the picked plugins' skills.
 * Ticking a plugin therefore never drops an unrelated equipped skill.
 *
 * Falls back to the whole pick on `plugins` (the #731 path, still recorded in
 * `harnessChoice`) rather than send a set that would drop something: when the
 * facts are unknown, when `memoryIds` is set (the node refuses it beside
 * `selection`), or when the union would pass the group ceiling.
 */
export function routePluginPick(config: Pick<LaunchConfig, 'plugins' | 'pluginSkills' | 'selection' | 'memoryIds'>): {
  plugins: string[];
  skillIds: EntityId[] | null;
} {
  const pick = [...(config.plugins ?? [])];
  const facts = config.pluginSkills;
  const whole = { plugins: pick, skillIds: null };
  if (!facts || (!config.selection && config.memoryIds?.length)) return whole;
  const viaSkills = pick.filter((id) => (facts.byPlugin[id]?.length ?? 0) > 0);
  if (viaSkills.length === 0) return whole;
  const skillIds = [...new Set([
    ...(config.selection?.skillIds ?? facts.defaults),
    ...viaSkills.flatMap((id) => facts.byPlugin[id] ?? []),
  ])] as EntityId[];
  if (skillIds.length > SPAWN_SELECTION_GROUP_LIMIT) return whole;
  return { plugins: pick.filter((id) => !viaSkills.includes(id)), skillIds };
}

/**
 * One memory offered by the launch picker.
 *
 * The scope fields ride along because 056 puts them in `state`, so they arrive
 * with every summary — a picker can show what a claim RANGES OVER without a
 * second read, and picking a memory blind is how you inject a true statement
 * about the wrong subject.
 */
export interface LaunchMemory {
  id: EntityId;
  statement: string;
  subjectScope: string;
  /** The badge word from `domain/memory.ts`; never a bare "verified". */
  mark: string;
  /**
   * Whether spawn will actually inject it. A superseded memory picked BY ID is
   * still injected (`execution-handlers.ts:167` — the caller named THAT one),
   * which is the opposite of the working-set rule, so the picker must not
   * borrow the working set's wording here.
   */
  injectedWhenPicked: boolean;
  /** The sentence behind the mark, for a title. */
  detail: string;
}

export type LaunchRefusal = { ok: true } | { ok: false; reason: string };

// ---------------------------------------------------------------------------
// Access mode — the quick cycle
// ---------------------------------------------------------------------------

export type LaunchAccessMode = NonNullable<LaunchConfig['accessMode']>;

/**
 * The cycle behind the quick access toggle, in escalating order.
 *
 * `null` is the FIRST step and a real one: it means "whatever the teammate and
 * the node already decided", which is not the same statement as any of the
 * five explicit postures — even `auto`, which is where an un-pinned launch
 * currently LANDS but not what it SAYS. Dropping it would make merely clicking
 * twice pin a posture the viewer never chose — the same silent-override failure
 * `defaultConfigFor` avoids by seeding `accessMode: null`.
 */
export const ACCESS_MODE_CYCLE: readonly (LaunchAccessMode | null)[] = [
  null,
  'plan',
  'safe',
  'acceptEdits',
  'auto',
  'fullAccess',
];

const ACCESS_MODE_LABELS: Record<LaunchAccessMode, { short: string; full: string }> = {
  safe: { short: 'Safe', full: 'Safe · ask for untrusted actions' },
  acceptEdits: { short: 'Accept edits', full: 'Accept edits · workspace write' },
  auto: { short: 'Auto', full: 'Auto · run what is safe, escalate the rest' },
  plan: { short: 'Plan', full: 'Plan · read only' },
  fullAccess: { short: 'Bypass', full: 'Full access · bypass safeguards' },
};

/** Short chip text. Inherit says so rather than naming a posture it is not. */
export function accessModeLabel(mode: LaunchAccessMode | null): string {
  return mode ? ACCESS_MODE_LABELS[mode].short : 'Default';
}

/** The sentence, for a title/aria description. */
export function describeAccessMode(mode: LaunchAccessMode | null): string {
  return mode
    ? ACCESS_MODE_LABELS[mode].full
    : 'Default · the teammate and node decide';
}

/** Next step in the cycle. Unknown values restart it rather than sticking. */
export function nextAccessMode(mode: LaunchAccessMode | null): LaunchAccessMode | null {
  const at = ACCESS_MODE_CYCLE.indexOf(mode ?? null);
  return ACCESS_MODE_CYCLE[(at + 1) % ACCESS_MODE_CYCLE.length] ?? null;
}

// ---------------------------------------------------------------------------
// Credential sources and reasoning effort — shared launch-surface vocabulary
// ---------------------------------------------------------------------------

/** `CredentialSourceSchema` verbatim: whose credential the session injects. */
export type LaunchCredentialSource = 'member' | 'space' | 'node';

/**
 * The FILE-shaped providers an agent tool can consume. `github` is excluded
 * because its credential injects universally rather than being chosen per tool.
 *
 * Moved here from `views/LaunchSheet.tsx` when the New Session composer became
 * its second consumer — two private copies of a tool→provider map is exactly
 * the copy-drift D34 names.
 */
// Kimi and Groq are DELIBERATELY ABSENT. This map answers "which provider's
// credential does this tool consume", and the launch picker uses it to offer a
// per-session choice. Those two are not a choice at this seam: they are
// backends chosen by the session's MODEL (a Kimi model uses the Kimi key),
// resolved on the server at spawn time. Listing them here would
// either overwrite `claude-code`'s entry — silently pointing every member's
// picker at a provider most of them have never connected — or add a second
// entry to a map that is one-to-one by construction. The card's routing line is
// where that relationship is shown; see `CredentialRoutingView`.
export const AGENT_CREDENTIAL_PROVIDER: Readonly<Partial<Record<string, CredentialProviderName>>> = {
  'claude-code': 'anthropic',
  codex: 'openai',
  antigravity: 'antigravity',
  deepseek: 'deepseek',
  cursor: 'cursor',
};

/**
 * Vendor names, not product names: a credential picker is choosing WHOSE
 * credential to inject. The home and settings tiles name the product instead.
 */
export const CREDENTIAL_PROVIDER_LABEL: Record<CredentialProviderName, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  github: 'GitHub',
  gemini: 'Google',
  hermes: 'Nous',
  cursor: 'Cursor',
  kimi: 'Moonshot AI',
  groq: 'Groq',
  grok: 'xAI',
  deepseek: 'DeepSeek',
  antigravity: 'Antigravity',
};

/** Models served with a personal login only must never inherit a tool's
 * Anthropic/OpenAI source choice, even when they use the same binary. */
export function personalModelLogin(model: string | null | undefined) {
  const provider = model ? chatCredentialProviderForModel(model) : null;
  return provider === 'kimi' || provider === 'grok' || provider === 'groq' || provider === 'antigravity' || provider === 'deepseek'
    ? CREDENTIAL_PROVIDER_LABEL[provider]
    : null;
}

/**
 * The effort words, spelled once. `xhigh` renders as prose rather than as the
 * wire token — a picker that says "xhigh" is showing the reader its plumbing.
 */
export const EFFORT_LABELS: Record<LaunchModelEffort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

/** What Ultra costs, said wherever it can be chosen: GPT starts helper agents of its own at this level. */
export const ULTRA_COST = 'starts helper agents · most costly';

/** An effort stop as a choice in a menu: Ultra says what it costs. */
export function effortChoiceLabel(effort: LaunchModelEffort): string {
  return effort === 'ultra' ? `${EFFORT_LABELS.ultra} · ${ULTRA_COST}` : EFFORT_LABELS[effort];
}

/**
 * Chip text for an effort stop. `null` follows `accessModeLabel`'s rule: an
 * unpinned effort is the teammate/node default, and naming a stop it is not
 * would pin a posture the viewer never chose.
 */
export function effortLabel(effort: LaunchModelEffort | null): string {
  return effort ? EFFORT_LABELS[effort] : 'Default';
}

/** The launch defaults for a teammate — its recorded tool and model win. */
export function defaultConfigFor(teammate: {
  id: EntityId;
  agentTool?: string | null;
  model?: string | null;
}, defaultProjectId?: ProjectId | null): LaunchConfig {
  const toolId = teammate.agentTool ?? null;
  return {
    teamMemberId: teammate.id,
    agentToolId: toolId,
    // The teammate's recorded model wins over this UI's first option: the
    // record is what has been running, and overriding it silently would make
    // the quick config change behaviour just by being opened.
    model: teammate.model ?? null,
    // Quick launch does not expose these advanced controls, so null preserves
    // the teammate/node defaults instead of silently overriding them.
    reasoningEffort: null,
    accessMode: null,
    mode: 'worker',
    target: defaultLaunchTarget(defaultProjectId),
  };
}

/**
 * Whether this configuration may be submitted. Every refusal names the
 * MECHANISM, because "Run is greyed out" with no reason is the failure L6
 * exists to prevent.
 */
export function canLaunch(
  config: LaunchConfig,
  ctx: { projects: readonly LaunchProjectOption[]; capacity?: LaunchCapacity },
): LaunchRefusal {
  if (!config.teamMemberId) {
    return { ok: false, reason: 'Pick a teammate — a session runs as a persona, never anonymously.' };
  }
  if (!config.agentToolId) {
    return { ok: false, reason: 'This teammate has no persisted agent tool, so the node cannot build its launch command.' };
  }
  const tool = agentTool(config.agentToolId);
  if (!tool) {
    return { ok: false, reason: `This node does not support the persisted agent tool “${config.agentToolId}”.` };
  }
  if (!config.model) {
    return { ok: false, reason: `This teammate has no persisted model for ${tool.label}.` };
  }
  if (!tool.models.some((model) => model.id === config.model)) {
    return {
      ok: false,
      reason: `Model “${config.model}” is not a truthful ${tool.label} launch option on this node.`,
    };
  }
  const target = config.target;
  if (target.kind === 'project') {
    const project = ctx.projects.find((p) => p.projectId === target.projectId);
    if (!project) {
      return {
        ok: false,
        reason: 'That project is not linked to this space, so it cannot host a session here.',
      };
    }
    if (!project.trusted && !config.confirmUntrusted) {
      return { ok: false, reason: project.untrustedReason ?? UNTRUSTED_REASON };
    }
  }
  if (ctx.capacity && ctx.capacity.slotsFree <= 0) {
    return {
      ok: false,
      reason: `No session slots free (${describeCapacity(ctx.capacity)}). Terminate a session or wait for one to exit.`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The submit — contract-shaped, verbatim
// ---------------------------------------------------------------------------

/** The `SpawnSelection` field each group rides on. */
const SELECTION_FIELD = {
  memories: 'memoryIds',
  skills: 'skillIds',
  references: 'referenceIds',
} as const satisfies Record<SpawnSelectionGroup, keyof NonNullable<ExecutionSpawnInput['selection']>>;

/**
 * Build the `ExecutionSpawnInput` the seam takes. BOTH the inline quick config
 * and the full T5-5 sheet call this, so the two surfaces cannot drift into
 * different spawn semantics.
 *
 * `clientMutationId` is caller-supplied by consensus (§10.1) so the store can
 * journal the optimistic row before the promise settles.
 */
export function buildSpawnInput(args: {
  clientMutationId: string;
  spaceId: string;
  config: LaunchConfig;
  taskIds?: readonly EntityId[];
  title?: string;
  /**
   * Terminal geometry, when the CALLER knows it. Optional and DOM-free, so this
   * builder stays pure — the ops layer measures a default when this is omitted.
   *
   * ONE OBJECT, both fields required, precisely so a HALF-stated geometry cannot
   * be expressed. Two independent optional numbers would let a caller supply
   * `cols` and forget `rows`, and the only sane thing to do with that is discard
   * it — silently reintroducing the wrong-width boot this exists to remove.
   *
   * State it whenever you are spawning without a terminal already on screen. A
   * create-flow ("New Session") is the case that needs it: the ops layer's
   * fallback, `measureSpawnTerminalSize`, returns the last globally fitted size
   * if there is one and otherwise reads `.term-host` out of the DOM — so with no
   * terminal mounted it yields either a STALE size from some other pane or, on a
   * cold load, nothing at all, and the PTY boots 80x24. Neither is visible at
   * the call site. Passing your real geometry here is the way to not care.
   */
  geometry?: { cols: number; rows: number };
}): ExecutionSpawnInput {
  const { config } = args;
  if (!config.teamMemberId) {
    throw new Error('cannot build execution.spawn input without a teammate');
  }
  const target = config.target;
  // Scratch is the ABSENCE of a project, per the contract's own comment —
  // omitted/null projectId IS the projectless session. No invented flag.
  // Narrowed on the discriminant rather than a boolean, so the projectId and
  // the workdir mode cannot disagree: they are read from one narrowing.
  // Scratch first, because it is the absence of a project and therefore has no
  // worktree to speak of. Then the project-backed pair, narrowed on the
  // explicit preference — absent means `project`, which is exactly the value
  // this expression produced before `workdirMode` existed, so every caller
  // that does not set it is unchanged.
  const workdir: SpawnWorkdir = target.kind === 'scratch'
    ? { mode: 'scratch' }
    : config.workdirMode === 'worktree'
      // `baseRef` omitted rather than null when unstated: the contract types it
      // optional and `.strict()`, so an absent field and a null are different
      // statements, and "let the node choose the base" is an absence.
      ? { mode: 'worktree', ...(config.worktreeBaseRef ? { baseRef: config.worktreeBaseRef } : {}) }
      : { mode: 'project' };

  const input: ExecutionSpawnInput = {
    clientMutationId: args.clientMutationId,
    spaceId: args.spaceId,
    teamMemberId: config.teamMemberId,
    projectId: target.kind === 'scratch' ? null : target.projectId,
    workdir,
    mode: config.mode,
    model: config.model,
    agentTool: config.agentToolId,
  };
  if (config.reasoningEffort) input.reasoningEffort = config.reasoningEffort;
  if (config.accessMode) input.accessMode = config.accessMode;
  if (config.credentialSources && Object.keys(config.credentialSources).length > 0) {
    input.credentialSources = { ...config.credentialSources };
    if (config.spaceCredentialIds && Object.keys(config.spaceCredentialIds).length > 0) {
      input.spaceCredentialIds = { ...config.spaceCredentialIds };
    }
  } else if (config.credentialSource) {
    input.credentialSource = config.credentialSource;
  }
  if (config.harnessSurface) input.harnessSurface = config.harnessSurface;
  /* An empty array IS sent: "no plugins" is a pick, distinct from "the
     teammate's list" (null). Meaningless under `inherit`, so not sent there. */
  const routed = config.plugins && config.harnessSurface !== 'inherit' ? routePluginPick(config) : null;
  if (routed) input.plugins = routed.plugins;
  if (args.taskIds?.length) input.taskIds = [...args.taskIds];
  if (args.title) input.title = args.title;
  if (config.interactionProfileId) input.interactionProfileId = config.interactionProfileId;
  if (config.promptExtra) input.promptExtra = config.promptExtra;
  /* Sent only when non-empty: an absent field and an empty array are not the
     same statement, and the contract types the field optional for that reason.
     Sliced at the contract's own ceiling so a caller that ignored the picker's
     cap earns a truncation here rather than a refusal at the node. */
  /* A plugin pick routed through skills (F3) is the skills group's whole
     exact set — already seeded from the sheet's own `skillIds` or defaults. */
  const selection = routed?.skillIds
    ? { ...config.selection, skillIds: routed.skillIds }
    : config.selection;
  if (config.mcpSelections !== undefined) input.mcpSelections = config.mcpSelections;
  if (config.claudeConnectors?.length) input.claudeConnectors = config.claudeConnectors.map(({ name, url }) => ({ name, url }));
  if (selection) {
    /* EXACT, and alone: `selection` IS the working set and `memoryIds` ADDS to
       it, so the node refuses both together. Copied, never sliced — a
       truncated exact set would be a different set than the one ticked, and
       the node's own limit refusal is the honest answer to an oversized one. */
    const { memoryIds, skillIds, referenceIds } = selection;
    const teammateIds = config.selection?.teammateIds;
    input.selection = {
      ...(memoryIds ? { memoryIds: [...memoryIds] } : {}),
      ...(skillIds ? { skillIds: [...skillIds] } : {}),
      ...(referenceIds ? { referenceIds: [...referenceIds] } : {}),
      ...(teammateIds ? { teammateIds: [...teammateIds] } : {}),
    };
  } else if (config.memoryIds?.length) {
    input.memoryIds = config.memoryIds.slice(0, MEMORY_IDS_MAX);
  }
  /* A reason explains a DEFAULTED group, and the node refuses one for a group
     `selection` names. `composeSelection` never pairs them, but a routed
     plugin pick (above) turns an untouched skills group into a selected one
     after the reasons were built — so the reasons are filtered against the
     selection actually sent. */
  const reasons = Object.entries(config.selectionReasons ?? {}).filter(([group]) =>
    !(input.selection && SELECTION_FIELD[group as SpawnSelectionGroup] in input.selection));
  if (reasons.length > 0) input.selectionReasons = Object.fromEntries(reasons);
  if (config.jevRunId) input.jevRunId = config.jevRunId;
  /* Only the keys a person set: an empty override is no override, and a key
     sent as `undefined` would read as a statement to a reader of the input. */
  const budgets = Object.entries(config.contextBudgets ?? {}).filter(([, bytes]) => typeof bytes === 'number');
  if (budgets.length > 0) input.contextBudgets = Object.fromEntries(budgets) as ContextBudgets;
  // Only carried when consent was actually given — the contract types it as
  // `true`, so an absent field and a false one are not the same statement.
  if (config.confirmUntrusted) input.confirmUntrusted = true;
  // Only when the caller actually stated it. Omitted leaves both keys ABSENT
  // (not `undefined`) so the ops layer's measurement wins; present, it beats
  // the measurement there. Key-absence is the contract, which is why the test
  // asserts `'cols' in input === false` rather than a value comparison.
  if (args.geometry) {
    input.cols = args.geometry.cols;
    input.rows = args.geometry.rows;
  }
  return input;
}

/**
 * Is launching on this subject a CONTINUATION rather than work on it?
 *
 * True for a `work_session` (migration 200): ▶ on a session spawns a NEW
 * session anchored on a derived "Continue: <title>" task that tells the agent
 * to read the source session's transcript and wait. That changes what the
 * launch popup's two fields mean:
 *
 *   · the TITLE names the new session, and is never written back — renaming
 *     the session you are continuing FROM is not what a launch asked for;
 *   · the TEXTAREA is the viewer's instructions for the new agent, sent as
 *     `promptExtra` — a session has no description to edit.
 *
 * Every other kind keeps the ruled behaviour: both fields edit the subject.
 */
export function continuesSubject(subject: { kind?: string } | null | undefined): boolean {
  return subject?.kind === 'work_session';
}

/** The title a launch on `subject` gives the new session by default. */
export function launchTitleFor(subject: { kind?: string; title: string }): string {
  return shortIntentTitle(continuesSubject(subject) ? `Continue: ${subject.title}` : subject.title);
}

let launchMutationSequence = 0;

/** Fresh per deliberate submit; callers keep the returned value only when
 * retrying the same transport attempt. */
export function newLaunchMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `launch:${crypto.randomUUID()}`;
  }
  launchMutationSequence += 1;
  return `launch:${Date.now().toString(36)}:${launchMutationSequence.toString(36)}`;
}

// ---------------------------------------------------------------------------
// Reading a manifest BACK
// ---------------------------------------------------------------------------

/**
 * One fact read out of a stored launch manifest.
 *
 * `value: null` means the document did not carry the field — which is not the
 * same as carrying an empty one, so the renderer can say "not recorded" rather
 * than leave a blank cell that looks like a display bug.
 */
export interface ManifestFact {
  label: string;
  value: string | null;
  /** The value is an identifier, a path or a posture keyword — render as code. */
  mono: boolean;
}

/** A manifest as a surface can render it: named facts, the command, the tasks. */
export interface ManifestDescription {
  facts: ManifestFact[];
  command: string | null;
  tasks: { id: string | null; title: string }[];
}

/**
 * The credential facts (D8/D9): which source each provider ACTUALLY ran on,
 * and — for a space source — which credential, by label.
 *
 * Reads `launch.effectiveCredentialSources` (what resolution chose) first and
 * falls back to `launch.credentialSources` (what was asked) for a manifest
 * written before resolution was recorded, saying "requested" so a request is
 * never presented as an outcome. The manifest carries a space credential's ID
 * only; the label comes from `spaceCredentialLabels` (the space's list), and a
 * credential that is no longer listed — deleted, or never visible — says so
 * rather than showing a bare id as if it were a name.
 */
export const LAUNCH_SOURCE_WORD: Record<LaunchCredentialSource, string> = {
  member: 'yours',
  space: 'space',
  node: 'node',
};

const CREDENTIAL_FACT_PROVIDERS = ['anthropic', 'openai', 'github'] as const;
const CREDENTIAL_FACT_NAME: Record<(typeof CREDENTIAL_FACT_PROVIDERS)[number], string> = {
  anthropic: 'Claude',
  openai: 'Codex',
  github: 'GitHub',
};

export function launchCredentialFacts(
  launch: Record<string, unknown> | null,
  spaceCredentialLabels: ReadonlyMap<string, string> | null = null,
): ManifestFact[] {
  const effective = readObject(launch, 'effectiveCredentialSources');
  const requested = readObject(launch, 'credentialSources');
  const pinned = readObject(launch, 'spaceCredentialIds');
  const facts: ManifestFact[] = [];
  for (const provider of CREDENTIAL_FACT_PROVIDERS) {
    const ran = readText(effective, provider);
    const asked = readText(requested, provider);
    const source = ran ?? asked;
    if (source !== 'member' && source !== 'space' && source !== 'node') continue;
    let value = LAUNCH_SOURCE_WORD[source];
    if (source === 'space') {
      const id = readText(pinned, provider);
      if (id === null) {
        value += ' ▸ credential not recorded';
      } else if (spaceCredentialLabels === null) {
        value += ` ▸ ${id}`;
      } else {
        const label = spaceCredentialLabels.get(id);
        value += label !== undefined ? ` ▸ ${label}` : ` ▸ ${id} (no longer listed: deleted, or not visible to you)`;
      }
    }
    if (ran === null) value += ' (requested; the resolved source was not recorded)';
    facts.push({ label: `${CREDENTIAL_FACT_NAME[provider]} credential`, value, mono: false });
  }
  return facts;
}

/** The space credential ids a manifest names, so a host can look up their labels. */
export function launchSpaceCredentialIds(manifest: Record<string, unknown> | null): string[] {
  const pinned = readObject(readObject(manifest, 'launch'), 'spaceCredentialIds');
  if (pinned === null) return [];
  return Object.values(pinned).filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/**
 * Describe a STORED manifest — the document a session was actually launched
 * with, read back out of the graph.
 *
 * It arrives untyped (`Record<string, unknown>`) on purpose, and it is read
 * defensively here rather than parsed by a schema, because a manifest is a
 * durable record written by whatever build was running at spawn time. A strict
 * schema would refuse a document from an older or newer build ENTIRELY, so the
 * one surface whose whole job is to explain a past launch would go blank
 * exactly for the sessions worth explaining. Reading field by field degrades
 * instead: what is present renders, what is missing says so, and the caller
 * keeps the raw document to show alongside.
 *
 * It lives HERE rather than in the debug component for the §15.2 reason: the
 * manifest's field vocabulary is data, and a component that knew it would be a
 * component that has to be edited every time the manifest grows a field.
 */
export function describeLaunchManifest(
  manifest: Record<string, unknown> | null,
  spaceCredentialLabels: ReadonlyMap<string, string> | null = null,
): ManifestDescription {
  const agent = readObject(manifest, 'agent');
  const launch = readObject(manifest, 'launch');
  const session = readObject(manifest, 'session');
  const proj = readObject(manifest, 'project');
  const profile = readObject(manifest, 'interactionProfile');
  const network = readObject(launch, 'commandNetwork');

  const facts: ManifestFact[] = [
    { label: 'Teammate', value: joinParts([readText(agent, 'name'), readText(agent, 'role')], ' · '), mono: false },
    { label: 'Agent mode', value: readText(manifest, 'mode'), mono: true },
    { label: 'Tool', value: readText(launch, 'tool'), mono: true },
    { label: 'Model', value: readText(launch, 'model'), mono: true },
    { label: 'Permission mode', value: readText(launch, 'permissionMode'), mono: true },
    { label: 'Access mode', value: readText(launch, 'accessMode'), mono: true },
    { label: 'Reasoning effort', value: readText(launch, 'reasoningEffort'), mono: true },
    ...launchCredentialFacts(launch, spaceCredentialLabels),
    {
      label: 'Command network',
      value: joinParts([readText(network, 'mode'), joinStrings(readArray(network, 'allowedHosts'))], ' · '),
      mono: true,
    },
    {
      label: 'Working directory',
      value: joinParts([readText(session, 'workingDirectory'), bracket(readText(session, 'workdirMode'))], ' '),
      mono: true,
    },
    { label: 'Project', value: joinParts([readText(proj, 'name'), bracket(readText(proj, 'trust'))], ' '), mono: false },
    {
      label: 'Interaction profile',
      value: joinParts([readText(profile, 'templateKey'), bracket(readText(profile, 'source'))], ' '),
      mono: true,
    },
    { label: 'Base URL', value: readText(manifest, 'baseUrl'), mono: true },
    { label: 'Session title', value: readText(session, 'title'), mono: false },
    { label: 'Space', value: readText(manifest, 'spaceId'), mono: true },
    { label: 'Manifest version', value: readText(manifest, 'manifestVersion'), mono: true },
    { label: 'Prompt version', value: readText(manifest, 'promptVersion'), mono: true },
    { label: 'Composed at', value: readText(manifest, 'generatedAt'), mono: true },
  ];

  const tasks = readArray(manifest, 'tasks').map((entry) => {
    const task = asObject(entry);
    return { id: readText(task, 'id'), title: readText(task, 'title') ?? 'untitled task' };
  });

  return { facts, command: readText(launch, 'command'), tasks };
}

/** What each LAUNCH CONTEXT row was in the launch. */
export const LAUNCH_CONTEXT_ROLE_LABEL: Record<LaunchContextRole, string> = {
  teammate: 'teammate',
  task: 'task',
  memory: 'memory',
  skill: 'skill',
  reference: 'reference',
  attachment: 'attachment',
  coordinator: 'coordinator',
};

/** Where a LAUNCH CONTEXT row came from: the one provenance badge each row carries. */
export const LAUNCH_CONTEXT_SOURCE_LABEL: Record<LaunchContextSource, { text: string; title: string }> = {
  launch: { text: 'launch', title: 'Named on the launch itself' },
  teammate: { text: 'teammate', title: "From the teammate's own graph" },
  task: { text: 'task', title: 'Came in through a launch task' },
  jev: { text: 'Jev', title: 'Suggested by Ask Jev' },
  requested: { text: 'requested', title: 'Named by id at launch' },
};

/**
 * The launch facts the Connections tab's LAUNCH CONTEXT section shows: the
 * choices made for this launch, not the whole debug record. Credentials say
 * which KIND of source each provider ran on and nothing more.
 */
export function launchContextFacts(manifest: Record<string, unknown> | null): ManifestFact[] {
  const launch = readObject(manifest, 'launch');
  const profile = readObject(manifest, 'interactionProfile');
  const effective = readObject(launch, 'effectiveCredentialSources');
  const requested = readObject(launch, 'credentialSources');
  const credentials: ManifestFact[] = [];
  for (const provider of CREDENTIAL_FACT_PROVIDERS) {
    const source = readText(effective, provider) ?? readText(requested, provider);
    if (source !== 'member' && source !== 'space' && source !== 'node') continue;
    credentials.push({ label: `${CREDENTIAL_FACT_NAME[provider]} credential`, value: LAUNCH_SOURCE_WORD[source], mono: false });
  }
  return [
    { label: 'Tool', value: readText(launch, 'tool'), mono: true },
    { label: 'Model', value: readText(launch, 'model'), mono: true },
    { label: 'Effort', value: readText(launch, 'reasoningEffort'), mono: true },
    { label: 'Permission', value: readText(launch, 'permissionMode'), mono: true },
    { label: 'Access', value: readText(launch, 'accessMode'), mono: true },
    { label: 'Agent mode', value: readText(manifest, 'mode'), mono: true },
    {
      label: 'Interaction profile',
      value: joinParts([readText(profile, 'templateKey'), bracket(readText(profile, 'source'))], ' '),
      mono: true,
    },
    ...credentials,
    ...(readText(launch, 'jevRunId') !== null ? [{ label: 'Ask Jev', value: 'used', mono: false }] : []),
  ];
}

/**
 * The harness a launch ran with, for the LAUNCH CONTEXT section.
 *
 * Each row shows the best record the manifest has. `launch.harness` is what
 * the lane actually ran with: `plugins` since #731, and `surface`,
 * `mcpServers` and `skillOverrides` since I2. Next comes the launch-time pick
 * (`launch.harnessChoice`), then the teammate's declared `capabilities.launch`.
 * A row that is not recorded names its source, `(picked)` or `(declared)`, so
 * the strip never passes a declaration off as what ran. `recorded` is true
 * only when every row came from the record.
 */
export function launchHarnessFacts(manifest: Record<string, unknown> | null): {
  facts: ManifestFact[];
  recorded: boolean;
} {
  const launch = readObject(manifest, 'launch');
  const declared = readObject(readObject(readObject(manifest, 'agent'), 'capabilities'), 'launch');
  const choice = readObject(launch, 'harnessChoice');
  const harness = readObject(launch, 'harness');
  const record = readObject(harness, 'plugins');
  const effective = readObject(manifest, 'effectiveSkills');
  const facts: ManifestFact[] = [];
  const list = (items: string[]) => (items.length > 0 ? items.join(', ') : 'none');
  const strings = (items: unknown[]) => items.filter((p): p is string => typeof p === 'string');
  const recordedSurface = readText(harness, 'surface');
  let recorded = false;
  // Only a Claude lane has a harness surface (`harness-surface.ts`).
  if (readText(launch, 'tool')?.startsWith('claude')) {
    const pickedSurface = readText(choice, 'surface');
    const declaredSurface = readText(declared, 'harnessSurface');
    const surface = recordedSurface ?? pickedSurface ?? declaredSurface;
    facts.push({
      label: 'Harness surface',
      value: recordedSurface !== null
        ? joinParts([recordedSurface, bracket(readText(harness, 'surfaceSource'))], ' ')
        : pickedSurface !== null ? `${pickedSurface} (picked)`
          : declaredSurface !== null ? `${declaredSurface} (declared)`
            : 'minimal (default)',
      mono: true,
    });
    if (record !== null) {
      const allowed = readArray(record, 'allowed').flatMap((item) => {
        const id = readText(asObject(item), 'id');
        return id === null ? [] : [id];
      });
      const denied = readArray(record, 'denied').flatMap((item) => {
        const entry = asObject(item);
        const id = readText(entry, 'id');
        if (id === null) return [];
        const because = readText(entry, 'because');
        return [because === null ? id : `${id} (${because})`];
      });
      facts.push({ label: 'Plugins', value: list(allowed), mono: true });
      if (denied.length > 0) facts.push({ label: 'Plugins denied', value: denied.join(', '), mono: true });
    } else {
      // A launch pick REPLACES the persona's list, even when it is empty.
      const picked = Array.isArray(choice?.plugins);
      facts.push({
        label: 'Plugins',
        value: `${list(strings(readArray(picked ? choice : declared, 'plugins')))} (${picked ? 'picked' : 'declared'})`,
        mono: true,
      });
    }
    // Under `inherit` the lane strips no PLUGIN and no bundled skill, which is
    // all the surface decides.
    //
    // THE "MCP servers" ROW IS GONE, and its absence is the fix (D4, §10.6).
    // It read `all` under `inherit` and the persona's `capabilities.launch.
    // mcpServers` keys otherwise — and BOTH were false. `--strict-mcp-config`
    // goes on the command line before `buildAgentCommand` branches on the
    // surface, so neither surface loads an operator MCP server, a claude.ai
    // connector or a `.mcp.json` entry; and the persona bag `asMcpServers`
    // admits is now always empty, so the fallback listed a set that cannot
    // have members. A session's real connectors are surface-independent and
    // recorded separately as `launch.connectors`, which is what
    // `launchConnectorFacts` below reads. Saying "all" where the truth is
    // "exactly the ones this launch selected" is the worst available answer on
    // a screen people open to find out what an agent was given.
    const inheritRecorded = recordedSurface === 'inherit';
    const overrides = readObject(harness, 'skillOverrides');
    // A minimal lane switches off the skills its launch did not choose
    // (bundled, the operator's own, and the Chrome block), and lists the
    // equipped native ones by name only.
    const nameOnly = overrides !== null ? readArray(overrides, 'nameOnly').length : 0;
    facts.push({
      label: 'Harness skills',
      value: inheritRecorded ? 'all'
        : overrides !== null
          ? `trimmed (${readArray(overrides, 'off').length} off${nameOnly > 0 ? `, ${nameOnly} name-only` : ''})`
          : `${surface === 'inherit' ? 'all' : 'trimmed'} (declared)`,
      mono: false,
    });
    recorded = recordedSurface !== null && record !== null;
  }
  if (effective !== null) {
    facts.push(
      { label: 'Native skills', value: String(readArray(effective, 'native').length), mono: true },
      { label: 'Indexed skills', value: String(readArray(effective, 'indexed').length), mono: true },
    );
  }
  return { facts, recorded };
}

/**
 * §10.6 — THE CONNECTORS A SESSION WAS ACTUALLY GIVEN, for the launch record.
 *
 * Source: `manifest.launch.connectors`, written by `connectorManifestRecord`
 * at spawn as `{serverKey, serverId}` sorted by key. That record is the key →
 * id map the launcher was handed (§4.2), so it answers the question the debug
 * view is actually asked — "which tool prefix is which connector" — and it is
 * written for BOTH harness surfaces, because connectors do not depend on the
 * surface.
 *
 * WHAT IT CANNOT SAY, and therefore does not: the manifest records ids and
 * keys only. No connector NAME (the entity's title is not in the manifest), no
 * account, and no "how it was chosen" — those are the session binding's, read
 * through `mcp.sessions.provenance` and `read_mcp_launch_selections`, not
 * recoverable from here. An absent field is reported as "not recorded" rather
 * than as "none": a session launched before #1317 has no record, and that is a
 * different fact from a session that ran with no connectors.
 */
export function launchConnectorFacts(manifest: Record<string, unknown> | null): ManifestFact[] {
  const launch = readObject(manifest, 'launch');
  if (launch === null) return [];
  const raw = launch.connectors;
  if (!Array.isArray(raw)) {
    // `launch` exists and names no connectors. For a manifest written since
    // #1317 that means the launch bound none — the field is omitted when the
    // map is empty — and for an older one it means nothing was recorded. The
    // row cannot tell them apart, so it says the thing that is true of both.
    return [{ label: 'Connectors', value: 'none recorded', mono: false }];
  }
  const entries = raw.flatMap((item) => {
    const entry = asObject(item);
    const key = readText(entry, 'serverKey');
    const id = readText(entry, 'serverId');
    return key === null ? [] : [{ key, id }];
  });
  if (entries.length === 0) return [{ label: 'Connectors', value: 'none recorded', mono: false }];
  return [
    { label: `Connectors · ${String(entries.length)}`, value: entries.map((e) => e.key).join(', '), mono: true },
    // The ids, because a key is a per-launch name (recomputed every launch and
    // resume) and the id is the connector. Without it a key cannot be joined
    // to the Space's connector list.
    ...entries.map((entry) => ({ label: `mcp__${entry.key}__*`, value: entry.id ?? 'id not recorded', mono: true })),
  ];
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readObject(source: Record<string, unknown> | null, key: string): Record<string, unknown> | null {
  return source === null ? null : asObject(source[key]);
}

/** Scalars become text; anything structural is left to the raw document. */
function readText(source: Record<string, unknown> | null, key: string): string | null {
  if (source === null) return null;
  const value = source[key];
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function readArray(source: Record<string, unknown> | null, key: string): unknown[] {
  if (source === null) return [];
  const value = source[key];
  return Array.isArray(value) ? value : [];
}

function joinParts(parts: (string | null)[], sep: string): string | null {
  const kept = parts.filter((p): p is string => p !== null);
  return kept.length === 0 ? null : kept.join(sep);
}

function bracket(value: string | null): string | null {
  return value === null ? null : `(${value})`;
}

function joinStrings(values: unknown[]): string | null {
  const kept = values.filter((v): v is string => typeof v === 'string');
  return kept.length === 0 ? null : kept.join(', ');
}
