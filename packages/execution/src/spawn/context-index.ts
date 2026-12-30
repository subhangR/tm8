// @tm8/execution — the launch's `<context_index>` entries (design 01a0d348 §2).
//
// Builds the candidate groups from what `loadSpawnContext` read (the selected
// reference set or the tasks' linked entities and attached files, linked
// teammates, the kept skills, and the resolved selection headers), in rank
// order: the selected order, else edge order. The trim and the rendering
// live in `@tm8/prompt` so the prompt and the manifest measure with one
// serializer.
//
// Always on (launch card v3, `index_always`): every launch renders it.
//
// A DISPATCHER's `teammates` group is its roster (§8 I8, headers T6): the
// space's teammates, read under RLS with their headers, budgeted by
// `rosterIndex` (or the profile's `contextBudgets.teammates`), with the rows
// past the read declared in the group's `omitted` count.
//
// Every launch in a space that has tools gets a `tools` group (Tools v2 PR-E,
// design doc 01a182cb §5): the space's tools, read under RLS, most recently
// run first, then by name, each with its selection header and `tm8 tool help
// <name>` as its pointer, budgeted by `toolIndex`, the rest declared with
// `tm8 tool list`.

import {
  BYTE_BUDGETS,
  clipIndexText,
  fitContextIndex,
  INDEX_DERIVED_HEADER_CHARS,
  loadPointerFor,
  serializeMemoryEntry,
  toolLoadPointer,
  utf8Bytes,
  type ContextBudgetSettings,
  type ContextIndexGroupName,
  type ContextIndexVia,
  type FitContextIndexResult,
  type PromptContextEntry,
  type PromptContextGroup,
} from '@tm8/prompt';
import {
  CONTEXT_INDEX_GIVE_WAY_ORDER,
  contextIndexMinEntries,
  SPAWN_SELECTION_REFERENCE_KINDS,
  type ContextFloors,
  type SelectionHeader,
} from '@tm8/contract';
import { redactSecretTokens } from './secret-redaction.js';
import type { ContextVia, DispatcherRoster, ManifestSkillContext, SpaceTools, SpawnContext } from './types.js';

/**
 * Where a launch's `<context_index>` came from, as its manifest records it.
 * `default` is every launch since the index went always-on (launch card v3,
 * owner answer `index_always`); `env` and `profile` are what launches before
 * that recorded, and a resume of one replays it.
 */
export type ContextIndexSource = 'env' | 'profile' | 'default';

/**
 * Whether a launch renders `<context_index>`: always (launch card v3, owner
 * answer `index_always`). `TM8_CONTEXT_INDEX` and a profile's
 * `contextIndex: false` no longer turn it off; the profile field is accepted
 * and ignored. The parameters stay so every caller keeps its shape.
 */
/** The retired node switch, named so the config registry can point at it: it no longer does anything. */
export const RETIRED_CONTEXT_INDEX_ENV = 'TM8_CONTEXT_INDEX';

export function contextIndexSwitch(
  _env: Readonly<Record<string, string | undefined>>,
  _profileSnapshot: unknown,
): { on: true; source: ContextIndexSource } {
  return { on: true, source: 'default' };
}

/**
 * A resume renders `<context_index>` too: the source its launch recorded, or
 * `default` for a launch recorded before the index was always on.
 */
export function contextIndexForResume(
  _env: Readonly<Record<string, string | undefined>>,
  recorded: ContextIndexSource | null,
): { source: ContextIndexSource } {
  return { source: recorded ?? 'default' };
}

/**
 * Teammates a dispatcher's roster reads at most. Past it they are counted,
 * not read: `rosterIndex` (8 KiB) holds roughly 25 entries with headers and
 * about 45 bare, so a larger read would only be trimmed.
 */
export const DISPATCHER_ROSTER_READ_MAX = 64;

/** The command that lists every teammate; a roster's omitted entries point at it. */
export const ROSTER_FETCH = 'tm8 entity query --kind team_member';

/**
 * Tools the `tools` group reads at most (design doc 01a182cb §5): the
 * group is a pointer to the space's directory, not the directory itself.
 */
export const TOOL_INDEX_READ_MAX = 8;

/** The command that lists every tool; the `tools` group's omitted entries point at it. */
export const TOOL_INDEX_FETCH = 'tm8 tool list';

/**
 * The ids whose headers the index renders: the selected references, the
 * tasks' linked rows and attached files, the equipped skills, the injected
 * memories (a memory that collapses is routed by its `subject_scope`, §10 Q1
 * rule 3), and a dispatcher's roster.
 */
export function contextHeaderIds(context: SpawnContext): string[] {
  return [...new Set([
    ...(context.references ?? []).map((ref) => ref.entityId),
    ...context.tasks.flatMap((task) => [
      ...(task.linked ?? []).map((item) => item.entityId),
      ...(task.attachments ?? []).map((file) => file.fileEntityId),
    ]),
    ...(context.skillEquips ?? context.skills ?? []).map((row) => row.entityId),
    ...(context.teamMember.memoryIds ?? []),
    ...(context.roster?.members ?? []).map((row) => row.entityId),
    ...(context.teammates ?? []).map((row) => row.entityId),
    ...(context.tools?.tools ?? []).map((row) => row.entityId),
  ])];
}

/**
 * The pinned profile's `contextBudgets` (§10 Q5), read tolerantly from the
 * resolved snapshot's draft. Only non-negative integers count; anything else
 * is the node default.
 */
export function contextBudgetsFrom(profileSnapshot: unknown): ContextBudgetSettings {
  const at = (v: unknown, key: string): unknown =>
    v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
  const raw = at(at(profileSnapshot, 'draft'), 'contextBudgets');
  const out: ContextBudgetSettings = {};
  for (const key of ['memories', 'skills', 'references', 'teammates'] as const) {
    const value = at(raw, key);
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) out[key] = value;
  }
  return out;
}

/**
 * The pinned profile's `contextFloors` (§10 Q5), read like
 * `contextBudgetsFrom`: only scores in 0..3 count; anything else is the node
 * default. Ask Jev's budget fill applies them; spawn has no scores to apply
 * them to (Q5.5).
 */
export function contextFloorsFrom(profileSnapshot: unknown): ContextFloors {
  const at = (v: unknown, key: string): unknown =>
    v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
  const raw = at(at(profileSnapshot, 'draft'), 'contextFloors');
  const out: ContextFloors = {};
  for (const key of ['memories', 'skills', 'references', 'teammates'] as const) {
    const value = at(raw, key);
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3) out[key] = value;
  }
  return out;
}

/**
 * The sub-caps (§2.3, §10 Q3), with a profile's `contextBudgets` replacing
 * each node default (Q5). Memories are index entries (launch card v3) under
 * their own cap, `memoryInjection` by default. In a worker prompt teammates
 * share the reference cap unless the profile gives them their own; a
 * dispatcher's teammates are its roster. Skills take what remains unless the
 * profile caps them.
 */
export function contextIndexCaps(
  mode: string,
  budgets: ContextBudgetSettings = {},
): { groups: ContextIndexGroupName[]; cap: number }[] {
  const references = budgets.references ?? BYTE_BUDGETS.referenceIndex;
  const teammates = budgets.teammates ?? (mode === 'dispatcher' ? BYTE_BUDGETS.rosterIndex : undefined);
  return [
    { groups: ['memories'], cap: budgets.memories ?? BYTE_BUDGETS.memoryInjection },
    ...(teammates === undefined
      ? [{ groups: ['references', 'teammates'] as ContextIndexGroupName[], cap: references }]
      : [
          { groups: ['references'] as ContextIndexGroupName[], cap: references },
          { groups: ['teammates'] as ContextIndexGroupName[], cap: teammates },
        ]),
    ...(budgets.skills !== undefined ? [{ groups: ['skills'] as ContextIndexGroupName[], cap: budgets.skills }] : []),
    // The space's tools: a node default with no profile knob (Tools v2 PR-E).
    { groups: ['tools'] as ContextIndexGroupName[], cap: BYTE_BUDGETS.toolIndex },
  ];
}

// -- memory collapse (§2.4, §10 Q1) -------------------------------------------

/** The epistemic marks `renderMemories` appends: `statement [verified, …]`. */
const MARKS = /\s\[((?:superseded|disputed|verified)(?:, (?:superseded|disputed|verified))*)\]$/;

/** A rendered memory's statement and its tag. */
export function splitMemoryTag(text: string): { statement: string; tag: string | null } {
  const match = MARKS.exec(text);
  return match ? { statement: text.slice(0, match.index), tag: match[1]! } : { statement: text, tag: null };
}

/** Characters of a collapsed memory's statement shown as its excerpt (§10 Q1 rule 3). */
export const MEMORY_EXCERPT_CHARS = 200;

export interface MemoryCollapseInput {
  /** The injected memory texts with ids, in injection order (the prefix of `agent.memory`). */
  texts: readonly string[];
  ids: readonly string[];
  via: readonly ContextVia[];
  /** The legacy jsonb remainder: no ids, so never collapsible, but it counts. */
  legacy: readonly string[];
  scores?: ReadonlyArray<{ entityId: string; score: number; critical: boolean }>;
  cap: number;
}

export interface MemoryCollapseResult {
  /** Indices into `texts` kept whole, in injection order. */
  kept: number[];
  /** Indices collapsed, in collapse order (first collapsed first). */
  collapsed: number[];
  rank: 'jev' | 'none';
  cap: number;
  /** Rendered `<entry>` bytes of what stays whole, legacy included. */
  used: number;
  /** How far past `cap` the whole memories run (critical ones never collapse). */
  borrowed: number;
}

/** The §10 Q1 rank of an entry path when there is no Jev rank: first to collapse → last. */
const VIA_ORDER: Record<string, number> = { inherited: 0, teammate: 1, task: 2, requested: 3, selection: 3 };

/**
 * Whole memories up to the cap; beyond it the lowest-ranked collapse (§10
 * Q1). With Jev scores: lowest score first, a later pick before an earlier
 * one on a tie, and a critical memory never. Without: the stated order —
 * remembered by a teammate this one builds on, then teammate-remembered, then
 * task-remembered, then requested; within each, unverified before verified;
 * then oldest (earliest rendered) first.
 */
export function collapseMemories(input: MemoryCollapseInput): MemoryCollapseResult {
  const bytes = input.texts.map((text) => utf8Bytes(serializeMemoryEntry(text)));
  let used = bytes.reduce((a, b) => a + b, 0)
    + input.legacy.reduce((a, text) => a + utf8Bytes(serializeMemoryEntry(text)), 0);
  const scores = new Map((input.scores ?? []).map((s) => [s.entityId, s]));
  const rank: 'jev' | 'none' = scores.size > 0 ? 'jev' : 'none';
  const order = input.texts.map((_, i) => i).filter((i) => scores.get(input.ids[i]!)?.critical !== true);
  if (rank === 'jev') {
    const score = (i: number): number => scores.get(input.ids[i]!)?.score ?? Number.NEGATIVE_INFINITY;
    order.sort((a, b) => score(a) - score(b) || b - a);
  } else {
    const verified = (i: number): number => (splitMemoryTag(input.texts[i]!).tag?.split(', ').includes('verified') ? 1 : 0);
    order.sort((a, b) =>
      (VIA_ORDER[input.via[a] ?? 'teammate'] ?? 0) - (VIA_ORDER[input.via[b] ?? 'teammate'] ?? 0)
      || verified(a) - verified(b)
      || a - b);
  }
  const collapsed: number[] = [];
  for (const i of order) {
    if (used <= input.cap) break;
    collapsed.push(i);
    used -= bytes[i]!;
  }
  const gone = new Set(collapsed);
  return {
    kept: input.texts.map((_, i) => i).filter((i) => !gone.has(i)),
    collapsed,
    rank,
    cap: input.cap,
    used,
    borrowed: Math.max(0, used - input.cap),
  };
}

/**
 * A memory's index entry (launch card v3: every memory, never a whole
 * `<memory>`): `subject_scope` routes, an excerpt summarizes, the tag stays a
 * control attribute, and the load pointer opens it.
 */
export function collapsedMemoryEntry(
  id: string,
  text: string,
  via: ContextVia,
  header: SelectionHeader | undefined,
): PromptContextEntry {
  const { statement, tag } = splitMemoryTag(text);
  const chars = [...statement];
  const excerpt = chars.length > MEMORY_EXCERPT_CHARS;
  return {
    id,
    kind: 'memory',
    via: via as ContextIndexVia,
    load: loadPointerFor('memory', id),
    ...(header ? { bytes: header.bytes, source: header.source, stale: header.stale } : {}),
    ...(tag ? { tag } : {}),
    ...(excerpt ? { excerpt: true } : {}),
    header: {
      whenToUse: header?.whenToUse ?? null,
      summary: excerpt ? `${chars.slice(0, MEMORY_EXCERPT_CHARS).join('')}…` : statement,
    },
  };
}

/** How an equipped skill entered the set, as the audit records it. */
export function skillVia(context: SpawnContext, entityId: string): ContextVia {
  const audit = context.contextAudit;
  if (audit?.selectionOnlySkillIds?.includes(entityId)) return 'selection';
  const row = (context.skillEquips ?? context.skills ?? []).find((r) => r.entityId === entityId) as
    | { viaTaskId?: string; depth?: number }
    | undefined;
  if (row?.viaTaskId) return 'task';
  return (row?.depth ?? 0) > 0 ? 'inherited' : 'teammate';
}

/** The header fields a `<context_index>` entry renders, so the only ones `clipped` may name. */
const INDEX_TEXT_FIELDS: ReadonlySet<string> = new Set(['whenToUse', 'summary']);

/**
 * An entry's header fields. A DERIVED summary (nobody wrote it for routing)
 * is cut to `INDEX_DERIVED_HEADER_CHARS` here, and only here: Jev keeps its
 * 600 (`jevText`), and authored and native text is never cut. A whenToUse is
 * never cut, whatever its source (task 01a0da5a): it is the entry's floor, and
 * the trim keeps it whole or leaves the entry out. Every cut field is named in
 * `clipped`, together with any clip `resolveHeaders` already declared, so a
 * cut is never silent.
 */
function withHeader(header: SelectionHeader | undefined, fallbackName: string | null): Pick<PromptContextEntry, 'bytes' | 'source' | 'stale' | 'header' | 'clipped'> {
  if (!header) return fallbackName ? { header: { name: fallbackName } } : {};
  // Only the fields the index renders: an authored `keywords` clip is not
  // text this entry shows, so declaring it here would name nothing.
  const clipped = new Set<string>((header.clipped ?? []).filter((field) => INDEX_TEXT_FIELDS.has(field)));
  let { summary } = header;
  if (header.source === 'derived') {
    // Redact BEFORE the cut: a cut through a credential leaves a prefix too
    // short for the pattern, and the manifest-wide redaction after it would
    // ship that prefix.
    const cutSummary = clipIndexText(summary === null ? null : redactSecretTokens(summary), INDEX_DERIVED_HEADER_CHARS);
    if (cutSummary !== null) { summary = cutSummary; clipped.add('summary'); }
  }
  return {
    bytes: header.bytes,
    source: header.source,
    stale: header.stale,
    header: { name: header.name, whenToUse: header.whenToUse, summary },
    ...(clipped.size > 0 ? { clipped: [...clipped].sort() } : {}),
  };
}

/** Whether a kind carries a header at all; others are id-only lines (headers design §2.2). */
const HEADERLESS = new Set(['work_session', 'chat', 'message']);

const REFERENCE_KINDS: ReadonlySet<string> = new Set(SPAWN_SELECTION_REFERENCE_KINDS);

/**
 * ONE ENTRY BUILDER PER KIND OF ROW. The launch's index and Ask Jev's
 * `promptBytes` (design 01a0d348 §10 Q5.8) both build entries here, so the
 * bytes the launch sheet meters are the bytes the launch renders.
 */

/** A reference or linked teammate: a selected reference, a task's linked row, or its attached file. */
export function referenceIndexEntry(
  ref: { entityId: string; kind: string; via: ContextIndexVia; link?: string | null; title: string | null },
  header: SelectionHeader | undefined,
): PromptContextEntry {
  return {
    id: ref.entityId,
    kind: ref.kind,
    via: ref.via,
    ...(ref.link ? { link: ref.link } : {}),
    load: loadPointerFor(ref.kind, ref.entityId),
    ...(HEADERLESS.has(ref.kind) ? {} : withHeader(header, ref.title)),
  };
}

/** A kept skill, as `computeEffectiveSkills` described it. */
export function skillIndexEntry(skill: ManifestSkillContext, via: ContextVia, header: SelectionHeader | undefined): PromptContextEntry {
  return {
    id: skill.entityId,
    kind: 'skill',
    via: via as ContextIndexVia,
    // A native skill opens through the harness's own loader (its pointer was
    // built by `loadPointerFor` in `computeEffectiveSkills`); every other
    // skill is a tm8 entity and opens with `tm8 entity context`.
    load: skill.native ? skill.loadPointer : loadPointerFor('skill', skill.entityId),
    skill: {
      name: skill.name,
      provider: skill.provider ?? 'tm8',
      level: skill.level ?? 'space',
      native: skill.native === true,
      implicit: skill.allowImplicitInvocation !== false,
    },
    ...(header
      ? withHeader(header, null)
      : skill.description
        ? { header: { whenToUse: skill.description } }
        : {}),
  };
}

/**
 * One roster teammate's index entry: its `mode` and `model` columns are
 * control attributes, its name and header untrusted text. The one builder,
 * so anything that measures a roster entry measures what the prompt renders.
 */
export function rosterEntry(
  row: DispatcherRoster['members'][number],
  header: SelectionHeader | undefined,
  via: 'roster' | 'selection' = 'roster',
): PromptContextEntry {
  return {
    id: row.entityId,
    kind: 'team_member',
    via,
    teammate: { mode: row.mode, model: row.model },
    load: loadPointerFor('team_member', row.entityId),
    ...withHeader(header, row.name),
  };
}

/**
 * One tool's index entry (Tools v2 PR-E): its name and header are untrusted
 * text, its pointer is its help by name. No `bytes`: the header's figure is
 * the entity a `tm8 entity context` would load, not what `tm8 tool help`
 * prints, and an unknown size is left out rather than misstated.
 */
export function toolIndexEntry(row: SpaceTools['tools'][number], header: SelectionHeader | undefined): PromptContextEntry {
  const { bytes: _entityBytes, ...text } = withHeader(header, row.name);
  return { id: row.entityId, kind: 'tool', via: 'space', load: toolLoadPointer(row.name), ...text };
}

/**
 * A DISPATCHER ignores `selection.teammateIds` (coordinator ruling, launch
 * card v3 Decision 7): its teammates group stays the full space roster. The
 * ignored set leaves the context, with its `not-selected` teammate drops, and
 * the launch record says so (`groups.teammates.reason: 'dispatcher-roster'`,
 * `ignored`). Every other mode keeps the exact set. Run once the launch's
 * mode is known, before the roster read.
 */
export function applyDispatcherTeammates(context: SpawnContext, mode: string | null | undefined): void {
  if (mode !== 'dispatcher' || !context.teammates) return;
  const ignored = context.teammates.length;
  delete context.teammates;
  const audit = context.contextAudit;
  if (audit) {
    audit.dropped = audit.dropped.filter((drop) => !(drop.group === 'teammates' && drop.reason === 'not-selected'));
    audit.teammatesIgnored = ignored;
  }
}

export interface ContextIndexCandidatesInput {
  context: SpawnContext;
  /** The launch's memories as index entries (`collapsedMemoryEntry`), in rank order. */
  memories?: PromptContextEntry[];
  /** The skills the index may carry (after the native-shadow pass), in index order. */
  skills: readonly ManifestSkillContext[];
  /** The launch's mode: a dispatcher never renders `context.teammates` (it keeps its roster). */
  mode?: string | null;
}

/**
 * The candidate groups, each in rank order. References and teammates are the
 * tasks' linked rows (first task first, de-duplicated); the index adds their
 * headers and load pointers. Files are never entries: picked and task-own
 * files ride in `<attachments>` (`launchTaskSnapshots`). When the launch
 * SELECTED references (I6, `context.references`), that exact set replaces the
 * selectable-kind defaults and leads the group in the selected order; a linked
 * row of a kind selection cannot name still comes from the tasks.
 */
export function contextIndexCandidates(input: ContextIndexCandidatesInput): PromptContextGroup[] {
  const { context } = input;
  const headers = new Map((context.headers ?? []).map((h) => [h.entityId, h]));
  const self = context.teamMember.id;
  const references: PromptContextEntry[] = [];
  const teammates: PromptContextEntry[] = [];
  const seen = new Set<string>();
  const selected = context.references !== undefined;
  // Selected teammates (Decision 7) are the whole group, rendered with the
  // roster's columns; a task's linked teammate then enters only by selection.
  // Never for a dispatcher: its teammates group is its roster
  // (`applyDispatcherTeammates` has already dropped the set and recorded it).
  const selectedTeammates = input.mode === 'dispatcher' ? undefined : context.teammates;
  for (const row of selectedTeammates ?? []) {
    if (row.entityId === self || seen.has(row.entityId)) continue;
    seen.add(row.entityId);
    teammates.push(rosterEntry(row, headers.get(row.entityId), 'selection'));
  }
  for (const ref of context.references ?? []) {
    // Files are never index entries: they ride in `<attachments>`.
    if (ref.kind === 'file' || seen.has(ref.entityId)) continue;
    seen.add(ref.entityId);
    references.push(referenceIndexEntry(ref, headers.get(ref.entityId)));
  }
  for (const task of context.tasks) {
    for (const item of task.linked ?? []) {
      const teammate = item.kind === 'team_member';
      if (teammate && (item.entityId === self || selectedTeammates)) continue;
      if (item.kind === 'file') continue;
      if (selected && REFERENCE_KINDS.has(item.kind)) continue;
      if (seen.has(item.entityId)) continue;
      seen.add(item.entityId);
      const entry = referenceIndexEntry({ ...item, via: 'linked' }, headers.get(item.entityId));
      (teammate ? teammates : references).push(entry);
    }
  }

  // A dispatcher's roster, after any teammate a task links (those were named
  // for this work). Mode and model are the teammate's own columns, rendered as
  // control attributes; its name and header stay untrusted text.
  const roster = selectedTeammates ? undefined : context.roster;
  let rosterUnread = 0;
  if (roster) {
    for (const row of roster.members) {
      if (row.entityId === self || seen.has(row.entityId)) continue;
      seen.add(row.entityId);
      teammates.push(rosterEntry(row, headers.get(row.entityId)));
    }
    rosterUnread = Math.max(0, roster.total - roster.members.length);
  }

  const skills: PromptContextEntry[] = input.skills.map((skill) =>
    skillIndexEntry(skill, skillVia(context, skill.entityId), headers.get(skill.entityId)));

  const firstTask = context.tasks[0]?.id;
  const connections = (id: string): string => `tm8 entity context ${id} --sections connections`;
  // Links past the spawn's row read have no ids, so they cannot be entries;
  // they are DECLARED in the references group's omitted count, with the
  // command that lists them (the first task that has some). A selected
  // reference set replaces the default links, so there is nothing unread to
  // declare in the index (the audit's `groups.references.unread` still counts
  // them; unselected, it is this same number).
  const unreadByTask = selected
    ? []
    : context.tasks.map((task) => ({
      id: task.id,
      unread: Math.max(0, (task.linkedTotal ?? (task.linked ?? []).length) - (task.linked ?? []).length),
    }));
  const unread = unreadByTask.reduce((n, t) => n + t.unread, 0);
  const referencesFetch = unreadByTask.find((t) => t.unread > 0)?.id ?? firstTask;
  const groups: PromptContextGroup[] = [
    // A memory dropped even from the index is still loadable by id from the
    // teammate's or task's connections.
    { name: 'memories', entries: input.memories ?? [], omitted: 0, fetch: connections(self) },
    { name: 'references', entries: references, omitted: unread, ...(referencesFetch ? { fetch: connections(referencesFetch) } : {}) },
    roster
      ? { name: 'teammates', entries: teammates, omitted: rosterUnread, fetch: ROSTER_FETCH }
      : { name: 'teammates', entries: teammates, omitted: 0, ...(firstTask ? { fetch: connections(firstTask) } : {}) },
    { name: 'skills', entries: skills, omitted: 0, fetch: connections(self) },
  ];
  // The space's tools, last: emitted only when the space has some.
  const tools = context.tools;
  if (tools && (tools.tools.length > 0 || tools.total > 0)) {
    groups.push({
      name: 'tools',
      entries: tools.tools.map((row) => toolIndexEntry(row, headers.get(row.entityId))),
      omitted: Math.max(0, tools.total - tools.tools.length),
      fetch: TOOL_INDEX_FETCH,
    });
  }
  return groups;
}

/** The `<attachments>` line's mime for a picked file whose row carried none. */
const UNKNOWN_MIME = 'application/octet-stream';

/**
 * The tasks as the assignment snapshot renders them (launch card v3, owner
 * answers `task_files_untick` and `linked_dupes`), so each id is listed in
 * exactly one section:
 *
 * - `<attachments>`: the picked files (`selection.referenceIds` of kind file)
 *   and, without a reference selection, the task's own files. An unticked
 *   task file is left out; a picked file no task carries goes on the first
 *   task; a file two tasks carry is listed once, on the first.
 * - `<linked>`: the picks decide it. A file or an unticked reference leaves
 *   it; every ticked link keeps its identity line, and `linkedTotal` keeps
 *   the links past the spawn read. A link the FITTED index names is not
 *   named twice: the prompt leaves its title out of `linked-names`
 *   (`namedInIndex`, built at render time from the fitted index), so a link
 *   the index dropped for the budget still has its id here (coordinator
 *   ruling on #920 review round 2).
 *
 * Pure: `tasks` are the manifest's (already redacted) tasks, `references`
 * the launch's selected set. The caller redacts the file names it adds.
 */
export function launchTaskSnapshots(
  tasks: SpawnContext['tasks'],
  references: SpawnContext['references'],
): SpawnContext['tasks'] {
  const selected = references !== undefined;
  const picks = new Set((references ?? []).map((ref) => ref.entityId));
  const listed = new Set<string>();
  const out = tasks.map((task) => {
    const attachments = (task.attachments ?? []).filter((file) => {
      if (selected && !picks.has(file.fileEntityId)) return false;
      if (listed.has(file.fileEntityId)) return false;
      listed.add(file.fileEntityId);
      return true;
    });
    const all = task.linked ?? [];
    const linked = all.filter((item) =>
      item.kind !== 'file'
      && !(selected && REFERENCE_KINDS.has(item.kind) && !picks.has(item.entityId)));
    // The links past the spawn read stay counted: only what left is subtracted.
    const linkedTotal = Math.max(linked.length, (task.linkedTotal ?? all.length) - (all.length - linked.length));
    return { ...task, attachments, linked, linkedTotal };
  });
  const first = out[0];
  if (first) {
    for (const ref of references ?? []) {
      if (ref.kind !== 'file' || listed.has(ref.entityId)) continue;
      listed.add(ref.entityId);
      first.attachments.push({ fileEntityId: ref.entityId, name: ref.title ?? ref.entityId, mime: ref.mime ?? UNKNOWN_MIME });
    }
  }
  return out;
}

export interface LaunchIndexFitInput {
  /** `contextIndexCandidates`, redacted: the bytes counted are the bytes that ship. */
  candidates: readonly PromptContextGroup[];
  /** The launch mode (`worker`, `dispatcher`, …): it decides the teammates cap. */
  mode: string;
  /** The profile's `contextBudgets` with the launch's override applied. */
  budgets: ContextBudgetSettings;
  /**
   * Bytes the index may take: the 32 KB cap less everything else the launch
   * sends (task, in-full extras, notes, frame). The index is spent LAST.
   */
  available: number;
}

/**
 * THE launch's index budget step (launch card v3, D1 amendment + D7 point 4),
 * pure so `launch.preview` measures what spawn renders. Each group trims to
 * its own sub-budget first, lowest-ranked entry first; if the index is still
 * over what is left, groups above their `minEntries` shrink from the
 * lowest-ranked entry across groups; only then do the minimums give way,
 * the space's tools first, then teammates, and memories last. It never refuses: every whole-entry drop
 * is in `drops` with `level: 'entry'` (`indexDroppedOf`).
 */
export function fitLaunchContextIndex(input: LaunchIndexFitInput): FitContextIndexResult {
  return fitContextIndex({
    groups: [...input.candidates],
    available: input.available,
    caps: contextIndexCaps(input.mode, input.budgets),
    minEntries: {
      ...Object.fromEntries(CONTEXT_INDEX_GIVE_WAY_ORDER.map((group) => [group, contextIndexMinEntries(group)])),
      // Like references: one tool is kept while groups compete for room.
      tools: 1,
    },
    // The space's tools give way first: `tm8 tool list` names every one of them.
    giveWay: ['tools', ...CONTEXT_INDEX_GIVE_WAY_ORDER],
  });
}

/** The entries a fit left out for the byte budget: what `launch.preview` reports as `indexDropped`. */
export function indexDroppedOf(fit: FitContextIndexResult): FitContextIndexResult['drops'] {
  return fit.drops.filter((drop) => drop.level === 'entry' && drop.group !== 'harness');
}
