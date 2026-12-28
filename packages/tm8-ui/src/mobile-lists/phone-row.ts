/**
 * THE PHONE LIST ROW, AS DATA — one shape for every entity kind.
 *
 * The phone entity-lists mockup (artifact 01a14cc0) draws ONE row anatomy and
 * fills it per kind: a 36px kind glyph, the title with a trailing time on line
 * one, and ONE meta line under it. Chats put the last message there, sessions
 * their owner and status, docs a two-line excerpt and the author, tasks the
 * assignee, status and priority. Every other kind fills the same slots from
 * the fields every summary carries, so a new kind needs no new layout.
 *
 * Pure on purpose: what a row SAYS is decided here and tested here, and the
 * component only draws it.
 */
import type { EntitySummary } from '@tm8/contract';
import type { SessionLiveness } from '../data/seam';
import { plainName } from '../domain/plain-names';
import { sessionRowWord, type SessionTone } from '../domain/session-outcome';
import { AGENT_STATE_WORDS, TASK_GROUP_WORDS, taskStateWord } from '../domain/words';
import { listTime } from '../kit/time';
import { loopRowStatus, loopRowWords } from '../loops/row-facts';

/** The pill's colour family — mapped onto `--pn-run/wait/block/idle/info`. */
export type PhoneTone = 'run' | 'wait' | 'block' | 'idle' | 'info' | 'review';

export interface PhonePill {
  label: string;
  tone: PhoneTone;
}

export interface PhoneRow {
  id: string;
  kind: string;
  title: string;
  /** Trailing time on line one: 'just now', '4 min', '2 h', 'yesterday', 'Tue', 'Oct 11'. */
  time: string;
  /** The full instant, for `<time dateTime>` and the accessible name. */
  at: string;
  /** Line two's text. Chats: last message; sessions/tasks: the person. */
  meta: string;
  /** A face for line two, when the meta names a person. */
  who?: { name: string; initial: string };
  /** Docs: the excerpt, clamped to two lines. Drawn ABOVE the author line. */
  excerpt?: string;
  pill?: PhonePill;
  /** Tasks: `P0`…`P3`. */
  rank?: { label: string; hot: boolean };
  /** Chats/channels: a 9px accent dot and a bold title. */
  unread: boolean;
  /** The glyph's tint family, so the row and the drawer agree on a kind's colour. */
  tint: 'chat' | 'session' | 'doc' | 'task' | 'other';
}

/* ── time ─────────────────────────────────────────────────────────────── */

/** The mockup's trailing time — formatted by the app's one date module. */
export const phoneTime = (iso: string | null | undefined, now: number = Date.now()): string =>
  listTime(iso, now);

/* ── per-kind facts ───────────────────────────────────────────────────── */

/**
 * How an agent stands, in the words of every other screen (`session-outcome.ts`). That it rests is all its record says of
 * one that is idle: whether it waits for somebody is known where its questions are (`useNeedsYou`).
 */
const SESSION_TONE: Readonly<Record<SessionTone, PhoneTone>> = { run: 'run', wait: 'wait', block: 'block', done: 'idle', idle: 'idle' };

/** Whether tm8 finds the agent. Absent, its record is believed. */
export type LivenessOf = (id: string) => SessionLiveness;

/** Most urgent first — the order a collapsed root borrows its children's state in. */
const URGENCY: readonly PhoneTone[] = ['block', 'wait', 'run', 'review', 'info', 'idle'];

export function moreUrgent(a: PhonePill, b: PhonePill): PhonePill {
  return URGENCY.indexOf(b.tone) < URGENCY.indexOf(a.tone) ? b : a;
}

const TASK_PILL: Record<string, PhonePill> = {
  open: { label: taskStateWord('open').word, tone: 'idle' },
  pulled: { label: taskStateWord('pulled').word, tone: 'info' },
  working: { label: taskStateWord('working').word, tone: 'info' },
  in_review: { label: taskStateWord('in_review').word, tone: 'review' },
  blocked: { label: taskStateWord('blocked').word, tone: 'block' },
  done: { label: taskStateWord('done').word, tone: 'run' },
  cancelled: { label: taskStateWord('cancelled').word, tone: 'idle' },
};

const RANK: Record<string, { label: string; hot: boolean }> = {
  urgent: { label: 'P0', hot: true },
  high: { label: 'P1', hot: true },
  medium: { label: 'P2', hot: false },
  low: { label: 'P3', hot: false },
};

const CATEGORY_PILL: Record<string, PhonePill> = {
  to_do: { label: TASK_GROUP_WORDS.to_do, tone: 'idle' },
  in_progress: { label: TASK_GROUP_WORDS.in_progress, tone: 'info' },
  done: { label: TASK_GROUP_WORDS.done, tone: 'run' },
  cancelled: { label: TASK_GROUP_WORDS.cancelled, tone: 'idle' },
};

function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? [...trimmed][0]!.toUpperCase() : '·';
}

function person(name: string | null | undefined): PhoneRow['who'] {
  if (!name) return undefined;
  return { name, initial: initialOf(name) };
}

/** A kind's glyph tint, shared with rows drawn outside the list (the generic page's Linked). */
export function tintOf(kind: string): PhoneRow['tint'] {
  if (kind === 'chat' || kind === 'channel') return 'chat';
  if (kind === 'work_session') return 'session';
  if (kind === 'doc') return 'doc';
  if (kind === 'task') return 'task';
  return 'other';
}

/** Collapse whitespace so a markdown excerpt reads as one run of prose. */
function prose(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

export function sessionPill(row: EntitySummary, now: number = Date.now(), livenessOf?: LivenessOf): PhonePill | undefined {
  const stands = sessionRowWord(row.state, livenessOf?.(row.id), { now, activityAt: row.activityAt });
  if (!stands) return undefined;
  /* The line has the name and the time to hold too: "Crashed: out of memory" says "Crashed", and "Idle 4 min" says "Idle". */
  return { label: stands.state === 'idle' ? AGENT_STATE_WORDS.idle.word : stands.word.split(':')[0]!, tone: SESSION_TONE[stands.tone] };
}

/**
 * One summary → one phone row. `now` is a parameter so the time column is
 * testable and so a whole list formats against one instant.
 */
export function phoneRowOf(row: EntitySummary, now: number = Date.now(), livenessOf?: LivenessOf): PhoneRow {
  const at = row.activityAt || row.updatedAt;
  const base: PhoneRow = {
    id: row.id,
    kind: row.kind,
    title: plainName(row),
    time: phoneTime(at, now),
    at,
    meta: '',
    unread: false,
    tint: tintOf(row.kind),
  };
  const author = row.createdBy?.displayName ?? '';
  const state = row.state;

  switch (state.kind) {
    case 'chat': {
      return { ...base, meta: prose(row.excerpt) || (state.turnCount > 0 ? `${state.turnCount} turns` : 'No messages yet') };
    }
    case 'channel': {
      return {
        ...base,
        meta: prose(row.excerpt) || prose(state.topic) || 'No messages yet',
        unread: state.unreadCount > 0,
      };
    }
    case 'work_session': {
      const pill = sessionPill(row, now, livenessOf);
      return { ...base, meta: author, who: person(author), ...(pill ? { pill } : {}) };
    }
    case 'doc': {
      const updated = row.updatedAt || at;
      return {
        ...base,
        time: phoneTime(updated, now),
        at: updated,
        meta: author,
        who: person(author),
        ...(prose(row.excerpt) ? { excerpt: prose(row.excerpt) } : {}),
      };
    }
    case 'loop': {
      // The schedule and next run, as the server stored them; a loop with an error or idle says so.
      // `lastError` may be a park reason with no run behind it, so the words are "last error", not "failing".
      const status = loopRowStatus(state, now);
      const pill: PhonePill | undefined = state.lastError ? { label: 'Error', tone: 'block' }
        : status === 'disabled' ? { label: 'Disabled', tone: 'idle' }
          : status === 'paused' ? { label: 'Paused', tone: 'idle' } : undefined;
      return { ...base, meta: loopRowWords(row, now) ?? author, ...(pill ? { pill } : {}) };
    }
    case 'task': {
      const assignee = state.assignees[0]?.displayName ?? null;
      const pill = TASK_PILL[state.status];
      const rank = RANK[state.priority];
      return {
        ...base,
        meta: assignee ?? 'Unassigned',
        who: person(assignee) ?? { name: 'Unassigned', initial: '–' },
        ...(pill ? { pill } : {}),
        ...(rank ? { rank } : {}),
      };
    }
    default: {
      const pill = row.category ? CATEGORY_PILL[row.category] : undefined;
      return {
        ...base,
        meta: prose(row.excerpt) || author,
        ...(prose(row.excerpt) ? {} : { who: person(author) }),
        ...(pill ? { pill } : {}),
      };
    }
  }
}

/* ── session trees ────────────────────────────────────────────────────── */

export interface PhoneTreeRow {
  row: EntitySummary;
  children: readonly EntitySummary[];
}

/**
 * Root rows only, each carrying the children that are loaded beside it.
 *
 * A row whose parent is NOT in the loaded set is a root here: the mockup lists
 * "root sessions only", but a child whose root sits on a later page must not
 * vanish, so it stands as its own row until its parent arrives.
 */
export function phoneTree(rows: readonly EntitySummary[]): PhoneTreeRow[] {
  const ids = new Set(rows.map((r) => r.id));
  const kids = new Map<string, EntitySummary[]>();
  const roots: EntitySummary[] = [];
  for (const r of rows) {
    if (r.parentId && r.parentId !== r.id && ids.has(r.parentId)) {
      const list = kids.get(r.parentId) ?? [];
      list.push(r);
      kids.set(r.parentId, list);
    } else {
      roots.push(r);
    }
  }
  /* Grandchildren fold into their root, so one disclosure shows the whole run. */
  const collect = (id: string): EntitySummary[] =>
    (kids.get(id) ?? []).flatMap((child) => [child, ...collect(child.id)]);
  return roots.map((row) => ({ row, children: collect(row.id) }));
}

/** Title-and-excerpt search over loaded rows — the same client-side read the desktop list does. */
export function matchesSearch(row: EntitySummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return row.title.toLowerCase().includes(q) || (row.excerpt ?? '').toLowerCase().includes(q);
}
