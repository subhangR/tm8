/**
 * CREATED HERE — the pure half of the strip on top of the chat composer.
 *
 * The strip lists the ROOTS this chat made, one kind at a time, each root
 * expandable to its whole subtree. Where "made here" comes from is the
 * server's business (`filters.createdIn`, migration 327: the recorded
 * `authored_from` edge, or a session's spawn parent); this module only shapes
 * what the reads returned. Everything here is a function of its inputs so the
 * rules are testable without a host.
 *
 * THE STATE IS SAID IN ITS WORD ALONE. The reason behind an agent's word is on its
 * page.
 *
 * STATUS IS NOT RE-DERIVED. An agent's word and tone come from the rule every
 * list of agents asks (`agent-word.ts`); any other entry's from `homeRowOf`, the
 * one summary→row projection. This file only folds them into the strip's marks,
 * by which it counts and filters, and a `closed` flag for greying.
 */
import type { EntitySummary, WorkSessionStatus } from '@tm8/contract';
import type { SessionLiveness } from '../../data/seam';
import { isProcessRecordedLive, shortWordOf, STATE_TONE, type AgentState } from '../../domain/session-outcome';
import { homeRowOf } from '../../home/home-model';
import { AGENT_TYPE, type StateTone } from '../../domain/words';
import { wordByRecord, type AgentWordOf } from '../agent-word';
import { capital, kindWord } from '../ledger';

/** What the strip counts and filters by. `quiet` is an agent that rests with its work open; `null` = this kind has no status to show. */
export type MadeMark = 'running' | 'quiet' | 'done' | 'waiting' | 'failed' | 'open' | null;

const AGENT_MARK: Readonly<Record<AgentState, MadeMark>> = { working: 'running', 'needs-you': 'waiting', idle: 'quiet', done: 'done', unfinished: 'failed' };

export interface MadeStatus {
  mark: MadeMark;
  /** What stands on the row: how an agent stands, in the word of its own page; any other entry's own status. */
  word: string | null;
  tone: StateTone;
  /** Ended session, closed task: drawn greyed. */
  closed: boolean;
}

export type LivenessOf = (session: { id: string; status: WorkSessionStatus | null }) => SessionLiveness;

export function livenessFor(summary: EntitySummary, livenessOf: LivenessOf | undefined): SessionLiveness | null {
  if (summary.kind !== 'work_session' || !livenessOf) return null;
  const status = (summary.state as { status?: WorkSessionStatus }).status ?? null;
  return livenessOf({ id: summary.id, status });
}

export function madeStatusOf(summary: EntitySummary, livenessOf?: LivenessOf | undefined, wordOf: AgentWordOf = wordByRecord()): MadeStatus {
  const state = summary.state as { kind: string; status?: string; outcome?: string };
  const liveness = livenessFor(summary, livenessOf);
  const agent = summary.kind === AGENT_TYPE ? wordOf(summary, liveness) : null;
  if (agent) {
    const over = !isProcessRecordedLive(state.status) || state.outcome === 'stopped' || (state.outcome === 'completed' && liveness !== 'live');
    return { mark: AGENT_MARK[agent.state], word: shortWordOf(agent), tone: STATE_TONE[agent.tone], closed: over };
  }

  const row = homeRowOf(summary);
  const category = summary.category;
  /* The registry says which statuses move, wait or are broken. Yellow is for a person who is asked, and
     no entry but an agent asks; a task in work is quiet, as on Home. */
  const tone: StateTone = row.tone === 'block' ? 'trouble' : row.tone === 'run' && state.kind !== 'task' ? 'run' : 'quiet';
  const base = { word: row.word && capital(row.word), tone };
  if (category === 'done') return { ...base, mark: 'done', closed: true };
  if (category === 'cancelled') return { ...base, mark: 'failed', closed: true };
  if (state.status === 'blocked') return { ...base, mark: 'waiting', closed: false };
  if (state.status === 'working' || state.status === 'in_review' || category === 'in_progress') {
    return { ...base, mark: 'running', closed: false };
  }
  if (row.word === null) return { ...base, mark: null, closed: false };
  return { ...base, mark: 'open', closed: false };
}

/** Kinds that are never "made here" roots — every chat post carries provenance too. */
const NEVER_ROOTS = new Set(['message', 'form', 'chat']);

/**
 * ROOTS ONLY, DEDUPED, ONE PASS. The server already answers roots; this is the
 * client half of the same rule for the union with the transcript's own
 * creates (an older node records nothing for a chat). A root whose parent is
 * also in the set is a child and is left to that parent's subtree.
 */
export function rootsOf(items: readonly EntitySummary[], chatId: string): EntitySummary[] {
  const byId = new Map<string, EntitySummary>();
  for (const item of items) {
    if (NEVER_ROOTS.has(item.kind) || item.deletedAt) continue;
    if (item.id === chatId) continue;
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()]
    .filter((item) => !item.parentId || item.parentId === chatId || !byId.has(item.parentId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Kind tabs in a stable order: most roots first, then by name. */
export function kindsOf(roots: readonly EntitySummary[]): { kind: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const root of roots) counts.set(root.kind, (counts.get(root.kind) ?? 0) + 1);
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || b.count - a.count || a.kind.localeCompare(b.kind));
}

/** Sessions, then tasks, then docs: the order the strip was designed around. */
function kindRank(kind: string): number {
  const at = ['work_session', 'task', 'doc'].indexOf(kind);
  return at === -1 ? 3 : at;
}

/** "1 agent, 9 containers, 3 bridges and 32 more": the first types by name, the rest as a number. */
export function madeWords(kinds: readonly { kind: string; count: number }[], named = 3): string {
  const first = kinds.slice(0, kinds.length === named + 1 ? named + 1 : named).map(({ kind, count }) => `${String(count)} ${kindWord(kind, count)}`);
  const rest = kinds.slice(first.length).reduce((sum, { count }) => sum + count, 0);
  const parts = rest > 0 ? [...first, `${String(rest)} more`] : first;
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}`;
}

export interface MadeSummary {
  running: number;
  waiting: number;
}

/** What goes on right now. One that broke asks whoever started it, under Needs you, and is over here. */
export function summaryOf(statuses: Iterable<MadeStatus>): MadeSummary {
  let running = 0;
  let waiting = 0;
  for (const { mark, closed } of statuses) {
    if (closed) continue;
    if (mark === 'running') running += 1;
    else if (mark === 'waiting') waiting += 1;
  }
  return { running, waiting };
}

export type MadeFilter = 'all' | 'running' | 'done';

export function passesFilter(status: MadeStatus, filter: MadeFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'running') return !status.closed && (status.mark === 'running' || status.mark === 'quiet' || status.mark === 'waiting');
  return status.mark === 'done' || status.closed;
}

/** "Forge on Opus 5.5" for an agent; nothing for any other type. */
export function sessionByline(summary: EntitySummary, modelLabel: (model: string) => string): string | null {
  if (summary.kind !== 'work_session') return null;
  const state = summary.state as { model?: string | null; teammate?: { displayName?: string | null } | null };
  const who = state.teammate?.displayName ?? (summary.createdBy.isAgent ? summary.createdBy.displayName : null);
  const model = state.model ? modelLabel(state.model) : null;
  return who && model ? `${who} on ${model}` : who ?? model;
}

/** What is kept per chat: open or not, and the type looked at (null is all of them). */
export interface MadeMemory {
  expanded: boolean;
  kind: string | null;
}

const MEMORY_PREFIX = 'tm8.chat.createdHere.';

export function readMemory(chatId: string, storage: Pick<Storage, 'getItem'> | null): MadeMemory {
  try {
    const raw = storage?.getItem(MEMORY_PREFIX + chatId);
    if (!raw) return { expanded: false, kind: null };
    const parsed = JSON.parse(raw) as Partial<MadeMemory>;
    return { expanded: parsed.expanded === true, kind: typeof parsed.kind === 'string' ? parsed.kind : null };
  } catch {
    return { expanded: false, kind: null };
  }
}

export function writeMemory(chatId: string, memory: MadeMemory, storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(MEMORY_PREFIX + chatId, JSON.stringify(memory));
  } catch {
    // A full or disabled storage only costs the strip its memory.
  }
}
