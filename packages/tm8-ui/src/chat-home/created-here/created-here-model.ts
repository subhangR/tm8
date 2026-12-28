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
 * STATUS IS NOT RE-DERIVED. The word and tone come from `homeRowOf` — the one
 * summary→row projection Home, the rail and the fleet use — composed with the
 * seam's liveness verdict. This file only folds that into the strip's four
 * marks (running, done, waiting on a human, failed) and a `closed` flag for
 * greying. A pulse is reachable only through `homeRowOf`'s live treatment.
 */
import type { EntitySummary, WorkSessionStatus } from '@tm8/contract';
import type { SessionLiveness } from '../../data/seam';
import { homeRowOf } from '../../home/home-model';
import { AGENT_STATE_WORDS, AGENT_TYPE, type StateTone } from '../../domain/words';
import { capital, kindWord } from '../ledger';

/** The strip's one-glyph status. `null` = this kind has no status to show. */
export type MadeMark = 'running' | 'done' | 'waiting' | 'failed' | 'open' | null;

export interface MadeStatus {
  mark: MadeMark;
  /** What stands on the row: an agent's state in the app's five words, any other entry's own status. */
  word: string | null;
  tone: StateTone;
  /** Ended session, closed task: drawn greyed. */
  closed: boolean;
  /** The long-form honest sentence for a degraded verdict, when there is one. */
  detail?: string | undefined;
}

export type LivenessOf = (session: { id: string; status: WorkSessionStatus | null }) => SessionLiveness;

export function livenessFor(summary: EntitySummary, livenessOf: LivenessOf | undefined): SessionLiveness | null {
  if (summary.kind !== 'work_session' || !livenessOf) return null;
  const status = (summary.state as { status?: WorkSessionStatus }).status ?? null;
  return livenessOf({ id: summary.id, status });
}

export function madeStatusOf(summary: EntitySummary, livenessOf?: LivenessOf | undefined): MadeStatus {
  const liveness = livenessFor(summary, livenessOf);
  const row = homeRowOf(summary, liveness ? { liveness } : {});
  const state = summary.state as {
    kind: string; status?: string; outcome?: string; endedKind?: string | null;
  };
  const category = summary.category;
  const reason = row.detail ? { detail: row.detail } : {};

  if (summary.kind === AGENT_TYPE) {
    const agent = (is: keyof typeof AGENT_STATE_WORDS, mark: MadeMark, closed: boolean): MadeStatus =>
      ({ ...AGENT_STATE_WORDS[is], ...reason, mark, closed });
    const ended = state.status === 'exited' || state.status === 'failed';
    if (state.status === 'failed' || state.endedKind === 'crashed') return { ...agent('unfinished', 'failed', true), tone: 'trouble' };
    if (state.outcome === 'completed') return agent('done', 'done', ended || liveness !== 'live');
    if (state.outcome === 'stopped') return agent('unfinished', 'done', true);
    // It runs and is quiet with its work open: it waits for its person. The registry's own reading of that state.
    if (liveness === 'live') return state.status === 'idle' ? agent('needs-you', 'waiting', false) : agent('working', 'running', false);
    if (ended) return agent('done', 'done', true);
    return liveness === 'not-running' ? agent('unfinished', 'open', true) : agent('checking', 'open', false);
  }

  /* The registry says which statuses move, wait or are broken. Yellow is for a person who is asked, and
     no entry but an agent asks; a task in work is quiet, as on Home. */
  const tone: StateTone = row.tone === 'block' ? 'trouble' : row.tone === 'run' && state.kind !== 'task' ? 'run' : 'quiet';
  const base = { word: row.word && capital(row.word), tone, ...reason };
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

export function summaryOf(statuses: Iterable<MadeStatus>): MadeSummary {
  let running = 0;
  let waiting = 0;
  for (const status of statuses) {
    if (status.mark === 'running') running += 1;
    else if (status.mark === 'waiting') waiting += 1;
  }
  return { running, waiting };
}

export type MadeFilter = 'all' | 'running' | 'done';

export function passesFilter(status: MadeStatus, filter: MadeFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'running') return status.mark === 'running' || status.mark === 'waiting';
  return status.mark === 'done' || status.closed;
}

/** "18 min", "3 h", "2 d": the row's quiet age. Never negative. */
export function ageOf(iso: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(iso));
  const minutes = Math.floor(ms / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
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
