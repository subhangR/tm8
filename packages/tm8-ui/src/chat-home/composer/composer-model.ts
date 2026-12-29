/**
 * THE RULES OF THE CHAT'S BOX, WITH NO DOM IN THEM.
 *
 * Nothing here reads the server. The facts it needs, a teammate's role, a model's
 * tool and effort stops, arrive on the option shapes, and the functions are total
 * over missing data: an older server that sends no `mode` yields an unfiltered
 * roster, never an empty one.
 */
import type { ChatMode, ChatTurnTeam, ChatTurnTeamMember, ChatWorkdirMode, EntityId, LaunchModelEffort, TeamMemberMode } from '@tm8/contract';
import { KNOWN_AGENT_TOOLS } from '../../domain/model-catalog';
import type { ChatModelOption, ChatTeammateOption } from '../types';
import { CREW_WORDS, WAYS, type WayWords } from '../words';

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

export interface ModeSpec {
  id: ChatMode;
  /** Default effort for this mode; the model menu remembers it per mode. */
  defaultEffort: LaunchModelEffort;
}

/** The six the server knows. A person picks among four ways of working (`COMPOSER_ROLES`); these stay as `/build` and its like. */
export const MODE_SPECS: readonly ModeSpec[] = [
  { id: 'ask', defaultEffort: 'low' },
  { id: 'explain', defaultEffort: 'medium' },
  { id: 'plan', defaultEffort: 'high' },
  { id: 'craft', defaultEffort: 'high' },
  { id: 'build', defaultEffort: 'high' },
  { id: 'orchestrate', defaultEffort: 'high' },
];

export function modeSpec(mode: ChatMode): ModeSpec {
  const spec = MODE_SPECS.find((entry) => entry.id === mode);
  if (!spec) throw new Error(`unknown chat mode: ${mode}`);
  return spec;
}

// ---------------------------------------------------------------------------
// What the agent is asked to do: four ways of working over six server modes
// ---------------------------------------------------------------------------

export type ComposerRole = 'worker' | 'planner' | 'coordinator' | 'dispatcher';

export interface ComposerRoleSpec extends WayWords {
  id: ComposerRole;
  /** The server-side mode a pick of this way sends. */
  mode: ChatMode;
}

/**
 * The wire speaks `ChatMode`, so a way of working is words over the mode it sends.
 * The ids are the names these had on screen before; what a person reads is in
 * `words.ts`. The other two modes (explain, craft) exist on the server only, and a
 * chat already in one shows as Talk it through; picking that sends `ask`.
 */
export const COMPOSER_ROLES: readonly ComposerRoleSpec[] = [
  { id: 'coordinator', mode: 'ask', ...WAYS.talk },
  { id: 'planner', mode: 'plan', ...WAYS.plan },
  { id: 'worker', mode: 'build', ...WAYS.work },
  { id: 'dispatcher', mode: 'orchestrate', ...WAYS.split },
];

export function roleOfMode(mode: ChatMode): ComposerRole {
  if (mode === 'build') return 'worker';
  if (mode === 'plan') return 'planner';
  if (mode === 'orchestrate') return 'dispatcher';
  return 'coordinator';
}

export function roleSpec(role: ComposerRole): ComposerRoleSpec {
  return COMPOSER_ROLES.find((entry) => entry.id === role)!;
}

// ---------------------------------------------------------------------------
// Who can help: the teammates and models a Talk-it-through chat may hand work to
// ---------------------------------------------------------------------------

/** One owner on the team, with the model and effort it is handed work at. */
export interface TeamSlot {
  model: string | null;
  effort: LaunchModelEffort | null;
}

/** A model-only worker added with `+ Add model` — no teammate, removable. */
export interface TeamWorkerSlot extends TeamSlot {
  id: string;
}

/** A picked teammate; `null` model means the teammate's own configured one. */
export interface TeamMateSlot extends TeamSlot {
  teammateId: string;
}

/**
 * The generic `worker` is ALWAYS on the team (it is what `tm8 execution spawn`
 * gets without a teammate) and always counted; `workers` are extra model-only
 * workers and `teammates` the Space's teammates picked on top, in pick order.
 */
export interface ComposerTeam {
  worker: TeamSlot;
  workers: readonly TeamWorkerSlot[];
  teammates: readonly TeamMateSlot[];
}

export const TEAM_DEFAULT_EFFORT: LaunchModelEffort = 'medium';

export const EMPTY_TEAM: ComposerTeam = { worker: { model: null, effort: null }, workers: [], teammates: [] };

/** Only the always-on generic worker, at the chat's model and default effort. */
export function teamIsDefault(team: ComposerTeam): boolean {
  return team.workers.length === 0 && team.teammates.length === 0
    && team.worker.model === null && team.worker.effort === null;
}

export function teamSize(team: ComposerTeam): number {
  return 1 + team.workers.length + team.teammates.length;
}

function modelLabel(models: readonly ChatModelOption[], id: string | null | undefined): string | null {
  if (!id) return null;
  return models.find((model) => model.model === id)?.label ?? id;
}

/** The model a slot runs: its own pick, else the fallback (the chat's model, a teammate's own). */
export function slotModel(slot: TeamSlot, fallback: string | null | undefined): string | null {
  return slot.model ?? fallback ?? null;
}

export function slotEffort(slot: TeamSlot): LaunchModelEffort {
  return slot.effort ?? TEAM_DEFAULT_EFFORT;
}

/**
 * THE TEAM AS A TURN FIELD (328) — how the agent learns who can help it. The
 * server stores it beside the turn and writes the `[team: …]` line into the
 * agent's prompt, so it never shows in the body or the transcript. `null` for
 * the default team (`teamIsDefault`): a lone generic worker on the chat's own
 * model tells the agent nothing, so nothing is sent.
 */
export function teamPayload(
  team: ComposerTeam,
  teammates: readonly ChatTeammateOption[],
  models: readonly ChatModelOption[],
  defaultModel: string | null = null,
): ChatTurnTeam | null {
  if (teamIsDefault(team)) return null;
  const member = (name: string, slot: TeamSlot, fallback: string | null | undefined, teammateId?: string): ChatTurnTeamMember => {
    const model = modelLabel(models, slotModel(slot, fallback));
    return {
      name,
      ...(teammateId ? { teammateId: teammateId as EntityId } : {}),
      ...(model ? { model } : {}),
      effort: slotEffort(slot),
    };
  };
  const members = [member('Worker', team.worker, defaultModel)];
  for (const slot of team.workers) members.push(member('Worker', slot, defaultModel));
  for (const slot of team.teammates) {
    const teammate = teammates.find((entry) => entry.id === slot.teammateId);
    if (teammate) members.push(member(teammate.label, slot, teammate.model, teammate.id));
  }
  return { members };
}

/** `/build` on an empty input selects a mode. Returns null for anything else. */
export function modeFromSlash(input: string): ChatMode | null {
  const match = /^\/([a-z]+)\s*$/.exec(input.trim());
  if (!match) return null;
  const spec = MODE_SPECS.find((entry) => entry.id === match[1]);
  return spec ? spec.id : null;
}

// ---------------------------------------------------------------------------
// What the agents of a "Split the work" chat may do. Told to the chat's agent, who starts them.
// ---------------------------------------------------------------------------

export type PermissionRung = 'read-only' | 'ask-first' | 'auto';

/** Spawn `accessMode`, as the contract spells it. */
export type WorkerAccessMode = 'plan' | 'safe' | 'acceptEdits' | 'auto' | 'fullAccess';

export interface PermissionSpec {
  id: PermissionRung;
  /** What the chat's agent is told; the brief carries it word for word. */
  label: string;
  /** What a person reads. */
  says: string;
  /** What it maps to for an agent that is started. */
  accessMode: WorkerAccessMode;
  rank: number;
}

export const PERMISSION_RUNGS: readonly PermissionSpec[] = [
  { id: 'read-only', label: 'Read-only', says: 'Read', accessMode: 'plan', rank: 0 },
  { id: 'ask-first', label: 'Ask first', says: 'Read, and ask before a change', accessMode: 'safe', rank: 1 },
  { id: 'auto', label: 'Auto', says: 'Read and change files', accessMode: 'acceptEdits', rank: 2 },
];

export function permissionSpec(rung: PermissionRung): PermissionSpec {
  const spec = PERMISSION_RUNGS.find((entry) => entry.id === rung);
  if (!spec) throw new Error(`unknown permission rung: ${rung}`);
  return spec;
}

/** Rank of a spawn access mode on the same ladder; `fullAccess` sits above every rung. */
export function accessModeRank(mode: WorkerAccessMode): number {
  switch (mode) {
    case 'plan': return 0;
    case 'safe': return 1;
    case 'acceptEdits': return 2;
    case 'auto': return 2;
    case 'fullAccess': return 3;
  }
}

export const WORKER_ACCESS_MODES: readonly { id: WorkerAccessMode; label: string }[] = [
  { id: 'plan', label: 'Read' },
  { id: 'safe', label: 'Read, and ask before a change' },
  { id: 'acceptEdits', label: 'Read and change files' },
  { id: 'auto', label: 'Everything it needs' },
];

/**
 * A teammate's standing `permission_mode` (free text in the DB) folded onto
 * the ladder. Unknown or empty ⇒ Ask first.
 */
export function rungFromPermissionMode(value: string | null | undefined): PermissionRung {
  switch (value) {
    case 'plan':
    case 'read-only':
      return 'read-only';
    case 'acceptEdits':
    case 'auto':
    case 'bypassPermissions':
    case 'fullAccess':
      return 'auto';
    default:
      return 'ask-first';
  }
}

/**
 * One agent may do less than the others, never more. Returns the capped
 * access mode and whether the requested one was cut.
 */
export function capWorkerAccess(
  thread: PermissionRung,
  requested: WorkerAccessMode | null,
): { accessMode: WorkerAccessMode; capped: boolean } {
  const ceiling = permissionSpec(thread);
  const wanted = requested ?? ceiling.accessMode;
  if (accessModeRank(wanted) <= ceiling.rank) return { accessMode: wanted, capped: false };
  return { accessMode: ceiling.accessMode, capped: true };
}

export function workerAccessOptions(thread: PermissionRung): readonly { id: WorkerAccessMode; label: string; disabledReason?: string }[] {
  const ceiling = permissionSpec(thread);
  return WORKER_ACCESS_MODES.map((option) =>
    accessModeRank(option.id) <= ceiling.rank
      ? option
      : { ...option, disabledReason: CREW_WORDS.moreThanTheOthers },
  );
}

// ---------------------------------------------------------------------------
// Teammates — who runs the turn
// ---------------------------------------------------------------------------

const COORDINATOR_MODES: ReadonlySet<TeamMemberMode> = new Set(['coordinator', 'coordinated-coordinator']);

export function isCoordinator(teammate: Pick<ChatTeammateOption, 'mode'>): boolean {
  return teammate.mode != null && COORDINATOR_MODES.has(teammate.mode);
}

export interface TeammateRoster {
  options: readonly ChatTeammateOption[];
  /** The id to preselect when the current selection is not in `options`. */
  preselect: EntityId | null;
  /** Why the roster is what it is, when the honest answer is a degraded one. */
  note: string | null;
}

/**
 * Under orchestrate the list is COORDINATORS ONLY, preselected. With no
 * coordinator in the space it degrades to "all teammates, coordinators first"
 * and says so — never an empty dropdown. Every other mode gets the roster as
 * it came, in the caller's order.
 */
export function teammateRoster(
  teammates: readonly ChatTeammateOption[],
  mode: ChatMode,
  current: EntityId | '',
): TeammateRoster {
  if (mode !== 'orchestrate') {
    return { options: teammates, preselect: null, note: null };
  }
  const coordinators = teammates.filter(isCoordinator);
  if (coordinators.length > 0) {
    const keep = coordinators.some((teammate) => teammate.id === current);
    return {
      options: coordinators,
      preselect: keep ? null : coordinators[0]!.id,
      note: null,
    };
  }
  const anyKnown = teammates.some((teammate) => teammate.mode !== undefined);
  return {
    options: teammates,
    preselect: null,
    note: anyKnown
      ? 'No teammate of this space is set up to split work, so all of them are shown.'
      : 'This server does not say who can split work, so everybody is shown.',
  };
}

// ---------------------------------------------------------------------------
// Models and effort
// ---------------------------------------------------------------------------

export interface ModelChoice {
  id: string;
  label: string;
  hint?: string;
  /** Present ⇒ the row is drawn, but cannot be picked, and this is why. */
  disabledReason?: string;
  /** What a person can do about it. */
  door?: { label: string; run: () => void };
}

/**
 * Offer registered tools. The server validates admission
 * against its installed adapter registry before storing a configuration.
 */
export function coordinatorModelChoices(models: readonly ChatModelOption[]): ModelChoice[] {
  return models.map((model) => ({
    id: model.model,
    label: model.label,
    ...(KNOWN_AGENT_TOOLS.some(tool => tool === model.agentTool)
      ? {}
      : { disabledReason: 'This server has no tool for it' }),
  }));
}

/** Every catalog model, for a WORKER slot — codex included. */
export function workerModelChoices(models: readonly ChatModelOption[]): ModelChoice[] {
  return models.map((model) => ({ id: model.model, label: model.label }));
}

export interface EffortAvailability {
  stops: readonly LaunchModelEffort[];
  /** Set when the control must render disabled. */
  disabledReason: string | null;
}

export function effortAvailability(model: Pick<ChatModelOption, 'label' | 'efforts'> | undefined): EffortAvailability {
  if (!model) return { stops: [], disabledReason: 'Choose a model first.' };
  if (model.efforts === undefined) {
    return { stops: [], disabledReason: 'Nobody has said which levels this model takes.' };
  }
  if (model.efforts.length === 0) {
    return { stops: [], disabledReason: 'This model has one level.' };
  }
  return { stops: model.efforts, disabledReason: null };
}

/** The remembered effort for a model, or the nearest stop it actually offers. */
export function nearestEffort(
  wanted: LaunchModelEffort,
  stops: readonly LaunchModelEffort[],
): LaunchModelEffort | null {
  if (stops.length === 0) return null;
  if (stops.includes(wanted)) return wanted;
  const ladder: LaunchModelEffort[] = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
  const wantedRank = ladder.indexOf(wanted);
  let best: LaunchModelEffort = stops[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const stop of stops) {
    const distance = Math.abs(ladder.indexOf(stop) - wantedRank);
    if (distance < bestDistance) { best = stop; bestDistance = distance; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// How the agents of a "Split the work" chat are started. Three wishes that go into
// the brief below; the other options this file used to hold were never sent.
// ---------------------------------------------------------------------------

export interface PolicyField {
  key: string;
  /** In the brief, as the agent reads it. */
  name: string;
  label: string;
  default: string;
  choices: readonly { id: string; label: string }[];
}

export const CREW_POLICY: readonly PolicyField[] = [
  {
    key: 'parallelism', name: 'parallelism', label: 'At the same time', default: '3',
    choices: ['1', '2', '3', '4', '6', '8'].map((id) => ({ id, label: id === '1' ? 'One agent' : `Up to ${id} agents` })),
  },
  {
    key: 'autonomy', name: 'autonomy', label: 'Before it starts one', default: 'propose',
    choices: [{ id: 'propose', label: 'Ask me' }, { id: 'auto-dispatch', label: 'Just start it' }],
  },
  {
    key: 'onFailure', name: 'on failure', label: 'When one fails', default: 'pause',
    choices: [{ id: 'pause', label: 'Stop and tell me' }, { id: 'retry once', label: 'Try once more' }, { id: 'continue', label: 'Go on with the others' }],
  },
];

export type CrewPolicy = Readonly<Record<string, string>>;

export function policyValue(field: PolicyField, policy: CrewPolicy | undefined): string {
  return policy?.[field.key] ?? field.default;
}

// ---------------------------------------------------------------------------
// Project: chosen before the first message, and fixed from then on
// ---------------------------------------------------------------------------

export interface ProjectBinding {
  workdirMode: ChatWorkdirMode;
  projectId: EntityId | null;
}

export const SCRATCH_PROJECT_ID = '__scratch__';

export function projectBindingFromChoice(choice: string): ProjectBinding {
  return choice === SCRATCH_PROJECT_ID || choice === ''
    ? { workdirMode: 'scratch', projectId: null }
    : { workdirMode: 'project', projectId: choice as EntityId };
}

// ---------------------------------------------------------------------------
// The agents a new "Split the work" chat may start
// ---------------------------------------------------------------------------

export interface CrewWorker {
  key: string;
  teammateId: EntityId | '';
  model: string;
  effort: LaunchModelEffort | null;
  /** Its own limit; never above that of all of them. */
  accessMode: WorkerAccessMode | null;
  skills: string[];
  mcps: string[];
  memories: string[];
  promptExtra: string;
}

export interface CrewSpec {
  workers: CrewWorker[];
}

let crewSeq = 0;
export function newCrewWorker(defaults: Partial<CrewWorker> = {}): CrewWorker {
  crewSeq += 1;
  return {
    key: `w${crewSeq}-${Date.now().toString(36)}`,
    teammateId: '',
    model: '',
    effort: null,
    accessMode: null,
    skills: [],
    mcps: [],
    memories: [],
    promptExtra: '',
    ...defaults,
  };
}

/** How many of an agent's further settings are set. */
export function workerExtraCount(worker: CrewWorker): number {
  return (
    worker.skills.length +
    worker.mcps.length +
    worker.memories.length +
    (worker.accessMode ? 1 : 0) +
    (worker.promptExtra.trim() ? 1 : 0)
  );
}

export interface CrewBriefContext {
  teammates: readonly ChatTeammateOption[];
  models: readonly ChatModelOption[];
  permission: PermissionRung;
  policy: CrewPolicy | undefined;
}

/**
 * WHAT THE CHAT'S AGENT IS TOLD ABOUT THE AGENTS IT MAY START.
 *
 * The server has no field for it, so it travels in the one channel that reaches
 * the agent: the opening message. It is shown before sending and stands in the
 * conversation word for word. It is written for the agent, not for a person: every
 * line names ids it can hand straight to `tm8 execution spawn`.
 */
const BRIEF_HEAD = 'Crew for this thread (spawn defaults; mode coordinated-worker):';

/** A message that carries the brief, in its two halves: what the person wrote, and what the agent was told with it. */
export function readCrewBrief(body: string): { text: string; brief: string | null } {
  const at = body.lastIndexOf(`\n---\n${BRIEF_HEAD}`);
  return at < 0 ? { text: body, brief: null } : { text: body.slice(0, at).trimEnd(), brief: body.slice(at + 5).trim() };
}

export function crewBrief(crew: CrewSpec, ctx: CrewBriefContext): string {
  const workers = crew.workers.filter((worker) => worker.teammateId && worker.model);
  if (workers.length === 0) return '';
  const lines: string[] = ['', '---', BRIEF_HEAD];
  workers.forEach((worker, index) => {
    const teammate = ctx.teammates.find((entry) => entry.id === worker.teammateId);
    const model = ctx.models.find((entry) => entry.model === worker.model);
    const { accessMode } = capWorkerAccess(ctx.permission, worker.accessMode);
    const parts = [
      `${index + 1}. ${teammate?.label ?? 'teammate'} (teamMemberId ${worker.teammateId})`,
      `model ${worker.model}${model ? ` via ${model.agentTool}` : ''}`,
      worker.effort ? `effort ${worker.effort}` : null,
      `accessMode ${accessMode}`,
      worker.skills.length ? `skills ${worker.skills.join(', ')}` : null,
      worker.mcps.length ? `mcps ${worker.mcps.join(', ')}` : null,
      worker.memories.length ? `memories ${worker.memories.join(', ')}` : null,
      worker.promptExtra.trim() ? `note: ${worker.promptExtra.trim()}` : null,
    ].filter((part): part is string => part !== null);
    lines.push(parts.join(' · '));
  });
  const policy = CREW_POLICY.map((field) => `${field.name} ${policyValue(field, ctx.policy)}`);
  lines.push(`Policy: ${policy.join(' · ')} · thread ceiling ${permissionSpec(ctx.permission).label}.`);
  return lines.join('\n');
}
