/**
 * HOW AN AGENT STANDS (Spec D1 §3, §5 and §6.8; five states since 28 December
 * 2026), as one pure module.
 *
 * A work_session carries TWO independent facts and every surface that shows an
 * agent has to read both:
 *
 *   outcome  — is the WORK finished? `open` → `completed` | `stopped`. Set by
 *              `session complete` or an operator's Stop, never by a process
 *              event. Absent on a pre-301 node, which reads as `open`.
 *   process  — is the MACHINE alive? `status` plus `endedKind`/`endedReason`.
 *
 * And a third since then: what stopped it from outside (`stoppedBy`).
 * An agent whose account is used up, and one that a restart cut off, sit at
 * their prompts and look idle, so that fact is read before the process is.
 *
 * From these come twenty-two CASES, and each has ONE of five states, a word, a
 * reason and at most one thing to press. All of it is derived HERE, so the
 * lists, the agent's page, the start screen, a task's runs and Needs you cannot
 * disagree about the same agent. Nothing in this file reads a seam or a clock
 * it was not handed.
 *
 * The category (§3.2) still arrives on the summary from the server
 * (`internal.session_category`, db/migrations/301); `sessionCategoryOf` below
 * is the mirror the fixture seam and the state-chip table use.
 */
import { chatCredentialProviderForModel, type EntityState, type StatusCategory } from '@tm8/contract';
import type { SessionLiveness } from '../data/seam';
import { ageAgo, ageLabel, clockTime, dayLabel, weekdayDate } from '../kit/time';
import type { QueryFilter, StatusCategoryTab } from './types';
import { AGENT_STATE_WORDS, WORDS, type ShownState, type StateTone } from './words';

export type SessionOutcome = 'open' | 'completed' | 'stopped';

/** The four session tabs (Spec D1 §5.3), in display order. */
export type SessionTab = 'running' | 'interrupted' | 'completed' | 'stopped';

/** Process statuses recorded as alive. Stale/unverified rows are in here too. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(['spawning', 'running', 'idle']);

/**
 * The fields of the work_session arm this module reads, loosely typed so a
 * caller holding `EntitySummary.state` (a union) or a hand-built subject can
 * pass it without narrowing first.
 */
export interface SessionRecord {
  status: string;
  /** Whose account it works with is read off its model (`accountNameOf`). */
  model: string | null;
  outcome: SessionOutcome;
  outcomeAt: string | null;
  outcomeBy: string | null;
  outcomeSource: string | null;
  outcomeNote: string | null;
  receiptMessageId: string | null;
  endedKind: string | null;
  endedReason: string | null;
  startedAt: string | null;
  exitedAt: string | null;
  /**
   * What stopped it from outside, whether its process runs or not: its provider
   * refused it, or a restart cut it off in the middle of a step and nobody told
   * it to go on. A server that does not send this yet sends nothing, and then
   * nothing is claimed.
   */
  stoppedBy: (typeof STOPPED_BY)[number] | null;
  /** The provider's own words: evidence, one press away, never a headline. */
  stoppedSaid: string | null;
  /** When the limit ends. Null: the provider did not say. */
  limitEndsAt: string | null;
  /** When it was back after that restart. */
  cameBackAt: string | null;
  /** When its process last came up. Later than its start: it was started again. */
  bootPhaseAt: string | null;
}
const STOPPED_BY = ['provider_limit', 'login_failed', 'restart'] as const;

/**
 * One `working_on` claim of the session (Spec D1 §6.3), as the row and the
 * Complete dialog need it. `endedAt` set ⇒ history, not current work.
 */
export interface SessionClaim {
  taskId: string;
  title: string;
  /** The claim's own status prop: working | waiting | blocked | in_review. */
  status: string;
  /** The task's status, when known (for "1 done"). */
  taskStatus?: string | null;
  endedAt?: string | null;
  endReason?: string | null;
}

/**
 * The ended reason a resume that failed at spawn writes — the server's
 * `RESUME_FAILED_PREFIX` (packages/execution SpawnService.ts). Spec D1 §9
 * scenario 29.
 */
export const RESUME_FAILED_PREFIX = 'Failed to resume: ';

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Is this state the work_session arm? The one kind check session code needs. */
export function isSessionState(state: unknown): boolean {
  return (state as { kind?: unknown } | null)?.kind === 'work_session';
}

/** The session's record, or null for any other kind. */
export function sessionRecordOf(state: EntityState | unknown): SessionRecord | null {
  if (!isSessionState(state)) return null;
  const s = state as unknown as Record<string, unknown>;
  return {
    status: str(s.status) ?? 'idle',
    model: str(s.model),
    outcome: sessionOutcomeOf(state),
    outcomeAt: str(s.outcomeAt),
    outcomeBy: str(s.outcomeBy),
    outcomeSource: str(s.outcomeSource),
    outcomeNote: str(s.outcomeNote),
    receiptMessageId: str(s.receiptMessageId),
    endedKind: str(s.endedKind),
    endedReason: str(s.endedReason),
    startedAt: str(s.startedAt),
    exitedAt: str(s.exitedAt),
    stoppedBy: STOPPED_BY.find((known) => known === s.stoppedBy) ?? null,
    stoppedSaid: str(s.stoppedSaid),
    limitEndsAt: str(s.limitEndsAt),
    cameBackAt: str(s.cameBackAt),
    bootPhaseAt: str(s.bootPhaseAt),
  };
}

/** Absent ⇒ `open`: a pre-301 node, or a payload cached before the column. */
export function sessionOutcomeOf(state: EntityState | unknown): SessionOutcome {
  const value = (state as { outcome?: unknown } | null)?.outcome;
  return value === 'completed' || value === 'stopped' ? value : 'open';
}

/** spawning / running / idle — the process is recorded alive (maybe stale). */
export function isProcessRecordedLive(status: string | null | undefined): boolean {
  return status != null && LIVE_STATUSES.has(status);
}

/**
 * §3.2 — the shared category, outcome first. MIRROR of
 * `internal.session_category` (db/migrations/302_session_outcome_and_claims.sql)
 * and `sessionCategory` (packages/server/src/facade/status.ts).
 */
export function sessionCategoryOf(state: EntityState | unknown): StatusCategory | undefined {
  const rec = sessionRecordOf(state);
  if (!rec) return undefined;
  if (rec.outcome === 'completed') return 'done';
  if (rec.outcome === 'stopped') return 'cancelled';
  return rec.status === 'spawning' ? 'to_do' : 'in_progress';
}

// ---------------------------------------------------------------------------
// Tabs (§5.3)
// ---------------------------------------------------------------------------

/**
 * THE PLACEMENT RULE, in order (§5.3):
 *   1. outcome stopped → Stopped, even while the process is still closing;
 *   2. process alive or not yet verified dead (stale / unverified) → Running;
 *   3. outcome open → Interrupted;
 *   4. outcome completed → Completed.
 *
 * Read off the RECORD, not the liveness verdict, exactly as the server filter
 * does: a stale row stays in Running until the ghost reaper records it `lost`
 * (§5.3.1 case 1). Every session lands in exactly one tab.
 */
export function sessionTabOf(state: EntityState | unknown): SessionTab | null {
  const rec = sessionRecordOf(state);
  if (!rec) return null;
  if (rec.outcome === 'stopped') return 'stopped';
  if (isProcessRecordedLive(rec.status)) return 'running';
  return rec.outcome === 'open' ? 'interrupted' : 'completed';
}

/**
 * The server filters behind the four tabs — the same partition as
 * `sessionTabOf`, executed by `collections.query` (`sessionStatus` ×
 * `sessionOutcome`). `deleted: 'exclude'` so the Archived chip composes as it
 * does with every other tab row.
 */
export const SESSION_TAB_FILTERS: Readonly<Record<SessionTab, QueryFilter>> = {
  running: { sessionStatus: ['spawning', 'running', 'idle'], sessionOutcome: ['open', 'completed'], deleted: 'exclude' },
  interrupted: { sessionStatus: ['exited', 'failed'], sessionOutcome: ['open'], deleted: 'exclude' },
  completed: { sessionStatus: ['exited', 'failed'], sessionOutcome: ['completed'], deleted: 'exclude' },
  stopped: { sessionOutcome: ['stopped'], deleted: 'exclude' },
};

export const SESSION_TAB_LABEL: Readonly<Record<SessionTab, string>> = {
  running: 'Working',
  interrupted: 'Did not finish',
  completed: 'Done',
  stopped: 'Stopped',
};

/**
 * The tabs of the old list of sessions, in the words of the five states. The
 * number of those that did not finish is red there. Whose question a broken
 * agent is, is asked in Needs you (`BROKEN_NEEDS_YOU_DAYS`).
 */
export const SESSION_TABS: readonly StatusCategoryTab[] = [
  { id: 'running', label: SESSION_TAB_LABEL.running, filter: SESSION_TAB_FILTERS.running },
  { id: 'interrupted', label: SESSION_TAB_LABEL.interrupted, filter: SESSION_TAB_FILTERS.interrupted, alert: true },
  { id: 'completed', label: SESSION_TAB_LABEL.completed, filter: SESSION_TAB_FILTERS.completed },
  { id: 'stopped', label: SESSION_TAB_LABEL.stopped, filter: SESSION_TAB_FILTERS.stopped },
];

// ---------------------------------------------------------------------------
// The five states
// ---------------------------------------------------------------------------

/**
 * What a person has to know about an agent; the names are in `words.ts`.
 * "Checking" is not one of the five: a row says it while tm8 does not know
 * (`SessionWord.sure`).
 */
export type AgentState = Exclude<ShownState, 'checking'>;

/** The three lists of agents a person sees. Each state is in exactly one. */
export type AgentListId = 'needs-you' | 'working' | 'ended';

export function agentListOf(state: AgentState): AgentListId {
  if (state === 'needs-you') return 'needs-you';
  return state === 'working' || state === 'idle' ? 'working' : 'ended';
}

/**
 * FOR SO MANY DAYS a broken agent is the question of the person who started it.
 * After that, and for everybody else, it stands under Ended with its word.
 */
export const BROKEN_NEEDS_YOU_DAYS = 7;

/** The one thing to press beside an agent that needs somebody. */
export type AgentPress = 'answer' | 'look' | 'again' | 'login' | 'account' | 'go-on';

export const AGENT_PRESS_WORD: Readonly<Record<AgentPress, string>> = {
  answer: 'Answer',
  look: 'Look at it',
  again: WORDS.agentVerbs.again,
  login: 'Connect a login',
  account: 'What helps',
  'go-on': 'Tell it to go on',
};

// ---------------------------------------------------------------------------
// Words (§5.1, §5.3.1)
// ---------------------------------------------------------------------------

export type SessionTone = 'wait' | 'run' | 'done' | 'idle' | 'block';
/** The same in the four tones of the kit's `StateMark`: what is done and what rests are both quiet. */
export const STATE_TONE: Readonly<Record<SessionTone, StateTone>> = { wait: 'wait', run: 'run', block: 'trouble', done: 'quiet', idle: 'quiet' };
/** §5.1's icon column. */
export type SessionIcon = 'spinner' | 'ring-dot' | 'check' | 'square' | 'ring-x' | 'ring';
/**
 * The avatar's process dot. `grey` is "process open" on a completed session;
 * `amber-hollow` is a stale or unverified record; null draws nothing.
 */
export type SessionDot = 'green' | 'amber' | 'amber-hollow' | 'red' | 'grey' | null;

/**
 * Which row of §5.1 (or which awkward case of §5.3.1) a session is in. Stable
 * ids, so groups, tests and styling can key on them without parsing words.
 */
export type SessionCase =
  | 'starting'
  | 'working'
  | 'waiting'
  | 'ready'
  | 'idle_no_tasks'
  | 'idle'
  | 'stale'
  | 'unverified'
  | 'finished_open'
  | 'completed'
  | 'stopped'
  | 'stopped_closing'
  | 'crashed'
  | 'credential'
  | 'lost'
  | 'ended'
  | 'finished_not_closed'
  | 'failed_start'
  | 'failed_resume'
  /** The provider refuses more work until the limit ends. */
  | 'limit'
  /** That limit has ended, and nobody told it to go on. */
  | 'limit_over'
  /** A restart cut it off in the middle of a step; it is back, and nobody told it to go on. */
  | 'cut_off';

export interface SessionWord {
  case: SessionCase;
  /** One of the five. */
  state: AgentState;
  /**
   * False: tm8 does not know whether it runs. Then the word is "Checking", and
   * the state is the one that claims the least: idle, never working.
   */
  sure: boolean;
  /** The visible row word: "Crashed: out of memory", "Has a question". */
  word: string;
  tone: SessionTone;
  icon: SessionIcon;
  dot: SessionDot;
  /** Marked in a list: it needs this person, or a form of it waits for them. */
  attention: boolean;
  /** The fact behind the word, as one plain sentence, or null. */
  reason: string | null;
  /** What helps. Null where there is nothing for this person to do. */
  press: AgentPress | null;
  /**
   * Whose question it is when it stops, breaks or finishes: this reader's. The
   * same rule puts it into their Needs you, for as long as it asks. A press
   * that takes several agents at once takes these and no others.
   */
  theirs: boolean;
}
/** Before it is known who reads. Only what stopped it from outside says already whose question that is. */
type Unread = Omit<SessionWord, 'theirs'> & { theirs?: boolean };

export interface SessionWordContext {
  /**
   * `Date.now()` by default; tests pass a fixed instant. The end of a limit is
   * the server's time, so a caller that knows the server's clock hands it in.
   */
  now?: number;
  /** Who reads. With `startedBy` it decides whose question a broken agent is. */
  viewerId?: string | null;
  /**
   * The person or teammate who started it. Unknown is unknown: then a broken
   * agent is nobody's question here, and shows its word all the same.
   */
  startedBy?: string | null;
  /**
   * The person behind that: whoever started it, or whose teammate did. What
   * stops agents from outside, a limit or a restart, is this person's to know:
   * the agent that started them cannot help, and is often stopped by the same.
   */
  startedFor?: string | null;
  /** Something took the place of one that broke: another of its name works, or finished after it, or tm8 is bringing it back. */
  replaced?: boolean;
  /** The session's claims, active and ended. Absent ⇒ unknown, not "none". */
  claims?: readonly SessionClaim[];
  /** Tasks offered to it and not yet claimed (§6.3 R1). */
  offered?: number;
  /** The process is idle with pending forms — "Waiting for you" (§5.1 row 3). */
  waiting?: boolean;
  /** Bytes are moving right now — "Streaming" in place of "Working". */
  streaming?: boolean;
  /** The last resume of this session failed at spawn (§5.3.1 case 11). */
  resumeFailed?: boolean;
  /** Resolve an actor id to a display name, for "Stopped by Subhang". */
  actorName?: (actorId: string) => string | undefined;
  /** When the session last did anything — "Idle 3h" (§5.3.1 case 2). */
  activityAt?: string | null;
}

const ACTIVE_BLOCKING = new Set(['working', 'waiting']);

/** Claims that are current work (no `endedAt`). */
export function activeClaims(claims: readonly SessionClaim[] | undefined): readonly SessionClaim[] {
  return (claims ?? []).filter((c) => !c.endedAt);
}

/**
 * R6/R7: every active claim is in_review or blocked (or already ended), and
 * the session claimed something at all. A session that never claimed a task
 * is NOT "ready" — it is idle (§5.3.1 case 2).
 */
export function isReadyToComplete(claims: readonly SessionClaim[] | undefined): boolean {
  if (!claims || claims.length === 0) return false;
  return activeClaims(claims).every((c) => !ACTIVE_BLOCKING.has(c.status));
}

/** The claims that block `session complete` (`claims_open`). */
export function blockingClaims(claims: readonly SessionClaim[] | undefined): readonly SessionClaim[] {
  return activeClaims(claims).filter((c) => ACTIVE_BLOCKING.has(c.status));
}

/**
 * The plain words for an `endedKind`, where one stands inside another
 * sentence. `exited_clean` and `stopped_by_operator` have none: they are not
 * crashes.
 */
const ENDED_PHRASE: Readonly<Record<string, string>> = {
  out_of_memory: 'out of memory',
  server_restart: 'ended by a restart',
  runtime_lost: 'its machine is gone',
  container_stopped: 'its container stopped',
  crashed: 'crashed',
  unknown: 'cause not known',
  lost: 'lost',
  credential_revoked: 'login disconnected',
};

/** The short reason for an ending: the kind's phrase, else the node's sentence. */
export function endedPhraseOf(rec: Pick<SessionRecord, 'endedKind' | 'endedReason'>): string | null {
  return (rec.endedKind ? ENDED_PHRASE[rec.endedKind] : undefined) ?? rec.endedReason ?? null;
}

/**
 * What ended a process whose work was open: the row's word, and the fact behind
 * it. The node's own sentence (`endedReason`) is written for its operator and
 * names codes and credentials: a page shows it as what tm8 recorded, one press
 * away, and not here.
 */
const BROKE: Readonly<Record<string, readonly [word: string, reason: string]>> = {
  out_of_memory: ['Crashed: out of memory', 'This server ran out of memory while it worked.'],
  server_restart: ['Ended by a restart', 'tm8 was restarted while it worked.'],
  runtime_lost: ['Crashed: its machine is gone', 'tm8 lost the machine it ran on.'],
  container_stopped: ['Ended: its container stopped', 'The container it ran in was stopped.'],
  crashed: ['Crashed', 'It ended with an error.'],
  unknown: ['Crashed', 'tm8 does not know why it ended.'],
};

const DAY_MS = 86_400_000;

/** The names people know an account by. */
const ACCOUNT_NAME: Readonly<Record<string, string>> = {
  anthropic: 'Claude', openai: 'OpenAI', kimi: 'Kimi', grok: 'Grok', groq: 'Groq', antigravity: 'Antigravity', deepseek: 'DeepSeek',
};

/** "Claude" for an agent on Opus: whose account it works with. A model that somebody added goes by the provider it was added with. Null: tm8 does not know it. */
export function accountNameOf(model: string | null | undefined, addedWith?: string): string | null {
  const provider = (model ? chatCredentialProviderForModel(model) : null) ?? addedWith?.trim().toLowerCase();
  return provider ? ACCOUNT_NAME[provider] ?? null : null;
}

/** "13:00", "tomorrow, 13:00", "Thu 31 Dec, 13:00": in the reader's own time zone. */
export function limitEndWords(limitEndsAt: string, now: number): string {
  const time = clockTime(limitEndsAt);
  if (dayLabel(limitEndsAt, now) === 'Today') return time;
  return `${dayLabel(limitEndsAt, now + DAY_MS) === 'Today' ? 'tomorrow' : weekdayDate(limitEndsAt)}, ${time}`;
}

/** "at 15:34", "yesterday at 15:34", "on Sun 27 Dec at 15:34". */
export function atWords(at: string, now: number): string {
  const day = dayLabel(at, now);
  return `${day === 'Today' ? '' : day === 'Yesterday' ? 'yesterday ' : `on ${weekdayDate(at)} `}at ${clockTime(at)}`;
}

/** The limit has a known end, and that is past. An end nobody named is never past. */
export function limitIsOver(rec: Pick<SessionRecord, 'limitEndsAt'>, now: number): boolean {
  return rec.limitEndsAt !== null && Date.parse(rec.limitEndsAt) <= now;
}

/** "The Claude account is used up until Thu 31 Dec, 13:00." */
function limitReason(rec: SessionRecord, now: number): string {
  const name = accountNameOf(rec.model);
  const account = name ? `The ${name} account` : 'Its account';
  return rec.limitEndsAt
    ? `${account} is used up until ${limitEndWords(rec.limitEndsAt, now)}.`
    : `${account} is used up. The provider did not say until when.`;
}

/**
 * WHOSE QUESTION AN AGENT IS.
 *   What stopped the work from outside, a used-up account or a restart, is asked
 *   of the person the agent acts for, also when one of their agents started it
 *   (`startedFor`).
 *   One that finished or broke is asked about of whoever started it (`startedBy`).
 * Where a caller does not say who reads, a row speaks to whoever does.
 * Needs you and every press on several agents ask here (`SessionWord.theirs`).
 */
const theirs = (ctx: SessionWordContext, who = ctx.startedBy): boolean => ctx.viewerId == null || (who != null && who === ctx.viewerId);

/** "It was started again at 15:34, and waits at its prompt." Null: its process is the one it began with. */
export function startedAgainAt(rec: Pick<SessionRecord, 'startedAt' | 'bootPhaseAt'>): string | null {
  const up = Date.parse(rec.bootPhaseAt ?? '');
  const began = Date.parse(rec.startedAt ?? '');
  // The first start takes seconds. What comes minutes later is another one.
  return up - began > 5 * 60_000 ? rec.bootPhaseAt : null;
}

/**
 * THE TWO CONDITIONS under which an agent whose process is gone asks this
 * reader something: they started it, and it ended in the last
 * `BROKEN_NEEDS_YOU_DAYS`. (The third, that nobody dismissed it, is the
 * outcome: a dismissed one is `stopped`.) What is not known is not claimed.
 * One whose account was used up could not go on before the limit ended, so its
 * days begin there.
 */
function endedAsksReader(rec: SessionRecord, ctx: SessionWordContext, now: number): boolean {
  if (ctx.viewerId == null || !theirs(ctx) || ctx.replaced) return false;
  return isLately(Math.max(Date.parse(rec.exitedAt ?? ctx.activityAt ?? ''), rec.stoppedBy === 'provider_limit' && limitIsOver(rec, now) ? Date.parse(rec.limitEndsAt!) : 0), now);
}
const isLately = (at: number, now: number): boolean => Number.isFinite(at) && now - at <= BROKEN_NEEDS_YOU_DAYS * DAY_MS;

type Look = readonly [tone: SessionTone, icon: SessionIcon, dot: SessionDot];
const LOOK = {
  moving: ['run', 'spinner', null],
  runs: ['run', 'ring-dot', 'green'],
  asks: ['wait', 'ring-dot', 'amber'],
  rests: ['idle', 'ring-dot', 'green'],
  unsure: ['idle', 'ring-dot', 'amber-hollow'],
  done: ['done', 'check', null],
  doneOpen: ['done', 'check', 'grey'],
  stopped: ['idle', 'square', null],
  broke: ['block', 'ring-x', 'red'],
  over: ['wait', 'ring', null],
} as const satisfies Record<string, Look>;

function word(
  c: SessionCase,
  state: AgentState,
  text: string,
  look: Look,
  reason: string | null = null,
  press: AgentPress | null = null,
  more: Partial<Pick<SessionWord, 'sure' | 'attention' | 'theirs'>> = {},
): Unread {
  const [colour, icon, dot] = look;
  // The colour that asks is for whoever is asked. What broke stays red for everybody.
  const tone = colour === 'wait' && state !== 'needs-you' ? 'idle' : colour;
  return {
    case: c, state, sure: true, word: text, tone, icon, dot, attention: state === 'needs-you', reason,
    press: state === 'needs-you' || press === 'go-on' ? press : null, ...more,
  };
}

/**
 * THE ROW WORD: the case an agent is in, its state, and the word for it.
 *
 * The outcome comes first. While it is open, what the provider refused comes
 * next, because an agent it refused sits at its prompt and looks idle. Then
 * what the process does, and then how it ended.
 *
 * `liveness` is the seam's verdict (R-UI-5): consulted only for a process the
 * record says is running or idle. Absent ⇒ trust the record.
 */
export function sessionRowWord(
  state: EntityState | unknown,
  liveness?: SessionLiveness,
  ctx: SessionWordContext = {},
): SessionWord | null {
  const said = wordOf(state, liveness, ctx);
  return said && { theirs: theirs(ctx), ...said };
}

function wordOf(state: EntityState | unknown, liveness: SessionLiveness | undefined, ctx: SessionWordContext): Unread | null {
  const rec = sessionRecordOf(state);
  if (!rec) return null;
  const now = ctx.now ?? Date.now();
  const recordedLive = isProcessRecordedLive(rec.status);

  if (rec.outcome === 'stopped') {
    const who = stoppedByName(rec, ctx);
    const text = who ? `Stopped by ${who}` : 'Stopped';
    // §5.3.1 case 6: the outcome wins; the kill is still being retried.
    return recordedLive
      ? word('stopped_closing', 'unfinished', text, LOOK.stopped, 'It is still closing.')
      : word('stopped', 'unfinished', text, LOOK.stopped, rec.outcomeNote);
  }

  if (rec.outcome === 'completed') {
    // The work is done; the process may still be open. A crash after that is a
    // grey fact, never an alert (scenario 3).
    return recordedLive
      ? word('finished_open', 'done', 'Done', LOOK.doneOpen, 'Its work is done, and it has not closed yet.', null, { attention: Boolean(ctx.waiting) })
      : word('completed', 'done', 'Done', LOOK.done);
  }

  // -- the work is open -----------------------------------------------------
  if (rec.status === 'spawning') return word('starting', 'working', 'Starting', LOOK.moving);

  const outside = theirs(ctx, ctx.startedFor);
  /** Whose question it is. While its process is open, it is there and waits for the person behind it. */
  const whose: AgentState = recordedLive ? (outside ? 'needs-you' : 'idle') : endedAsksReader(rec, ctx, now) ? 'needs-you' : 'unfinished';
  if (rec.stoppedBy === 'provider_limit' && !limitIsOver(rec, now)) {
    // Ended: for as long as the limit lasts. When nobody knows how long that is, as any other that broke, or it would ask for ever.
    return word('limit', outside && rec.limitEndsAt ? 'needs-you' : whose, 'Account used up', LOOK.broke, limitReason(rec, now), 'account', { theirs: recordedLive || rec.limitEndsAt ? outside : theirs(ctx) });
  }
  if (rec.stoppedBy === 'login_failed') {
    const name = accountNameOf(rec.model);
    return word('credential', whose, 'Login does not work', LOOK.broke, `${name ? `The ${name} login` : 'Its login'} was refused.`, 'login', { theirs: recordedLive ? outside : theirs(ctx) });
  }

  if (recordedLive) {
    if (liveness === 'stale') {
      return word('stale', 'idle', 'Checking', LOOK.unsure,
        'tm8 does not find it on this server. If it does not come back within a few minutes, it counts as lost.', null, { sure: false });
    }
    if (liveness === 'unknown') {
      return word('unverified', 'idle', 'Checking', LOOK.unsure,
        'tm8 has not confirmed yet that it runs.', null, { sure: false });
    }
    if (ctx.waiting) return word('waiting', 'needs-you', 'Has a question', LOOK.asks, 'It waits for an answer.', 'answer');
    if (rec.status === 'idle' && rec.stoppedBy === 'restart') {
      return word('cut_off', whose, 'Cut off by a restart', LOOK.asks,
        `It ${rec.cameBackAt ? `came back ${atWords(rec.cameBackAt, now)}` : 'is back'} and waits to be told to go on.`, 'go-on', { theirs: outside });
    }
    // Only once it rests: while it moves it may still be writing down what it did.
    if (rec.status === 'idle' && isReadyToComplete(ctx.claims)) {
      const blocked = activeClaims(ctx.claims).some((c) => c.status === 'blocked');
      return word('ready', theirs(ctx) ? 'needs-you' : 'idle', blocked ? 'Is blocked' : 'Has finished', LOOK.asks,
        blocked ? 'A task of it is blocked, and it waits at its prompt.' : 'Its work waits to be looked at.', 'look');
    }
    /* The limit that stopped it has ended, and nobody has told it to go on. It
       would stand still for ever, and on 27 December 2026 three did while every
       list called them idle. So it asks, as long as one that broke does. */
    if (rec.status === 'idle' && rec.stoppedBy === 'provider_limit') {
      return word('limit_over', outside && isLately(Date.parse(rec.limitEndsAt!), now) ? 'needs-you' : 'idle', 'Account works again', LOOK.asks, 'It waits to be told to go on.', 'go-on', { theirs: outside });
    }
    // Idle: its process runs, and nothing has moved in its terminal for a
    // while. That it has finished a turn is not known: one that a restart cut
    // off looks the same (28 December 2026). It is not working, and drawing it
    // with Working's green made every open agent on the list look busy
    // (Subhang, 2026-10-17).
    if (rec.status === 'idle') {
      const age = ageLabel(ctx.activityAt ?? null, now);
      const text = age ? `Idle ${age}` : 'Idle';
      const again = startedAgainAt(rec);
      const quiet = again
        ? `It was started again ${atWords(again, now)}, and its terminal is quiet.`
        : 'Its terminal is quiet. tm8 cannot tell whether it is done or waits for a word.';
      // §5.3.1 case 2: never claimed a task.
      return ctx.claims?.length === 0
        ? word('idle_no_tasks', 'idle', text, LOOK.rests, again ? quiet : 'It has no task, and its terminal is quiet.')
        : word('idle', 'idle', text, LOOK.rests, quiet);
    }
    return word('working', 'working', 'Working', LOOK.runs);
  }

  // -- the work is open and the process is gone ------------------------------
  // Before the ended kind: resume keeps the PREVIOUS run's kind on the row, so
  // a failed resume would otherwise read as the old crash (scenario 29).
  if (rec.status === 'failed' && (ctx.resumeFailed === true || rec.endedReason?.startsWith(RESUME_FAILED_PREFIX))) {
    return word('failed_resume', whose, 'Did not start again', LOOK.broke, 'tm8 could not start it again.', 'again');
  }
  if (rec.endedKind === 'credential_revoked') {
    return word('credential', whose, 'Login disconnected', LOOK.broke, 'The login it worked with was disconnected.', 'login');
  }
  if (rec.status === 'failed' && rec.endedKind === null) {
    return word('failed_start', whose, 'Did not start', LOOK.broke, 'tm8 could not start it.', 'again');
  }
  if (rec.endedKind === 'lost') {
    return word('lost', whose, 'Lost', LOOK.broke, 'It is gone, and tm8 does not know how it ended.', 'again');
  }
  const broke = rec.endedKind === null ? undefined : BROKE[rec.endedKind];
  if (rec.status === 'failed' || broke) {
    const [text, reason] = broke ?? BROKE.crashed!;
    return word('crashed', whose, text, LOOK.broke, reason, 'again');
  }
  // §5.3.1 case 3: it ended by itself and no task of it is still being worked.
  // tm8 knows that much, and not that the work is good: somebody looks at it.
  if (rec.endedKind === 'exited_clean' && ctx.claims !== undefined && blockingClaims(ctx.claims).length === 0) {
    return ctx.claims.length > 0
      ? word('finished_not_closed', whose, 'Has finished', LOOK.over, 'It ended by itself, and its work waits to be looked at.', 'look')
      : word('finished_not_closed', whose, 'Ended by itself', LOOK.over, 'It had no task, and nobody marked its work as done.', 'look');
  }
  return word('ended', whose, 'Ended, work still open', LOOK.broke, 'It ended, and nobody marked its work as done.', 'again');
}

/** The person or teammate who stopped it, by name. Null: not recorded, or not a name this screen knows. */
function stoppedByName(rec: SessionRecord, ctx: SessionWordContext): string | null {
  if (rec.outcomeSource === 'backfill' || !rec.outcomeBy) return null;
  return ctx.actorName?.(rec.outcomeBy) ?? null;
}

/** Whether it asks this reader something. Without `viewerId` and `startedBy` a broken agent asks nobody. */
export function sessionNeedsAttentionOf(state: EntityState | unknown, ctx: SessionWordContext = {}): boolean {
  return sessionRowWord(state, undefined, ctx)?.state === 'needs-you';
}

// ---------------------------------------------------------------------------
// Line 2 (§5.2, §6.8)
// ---------------------------------------------------------------------------

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The claim tally for a working row: "2 tasks · 1 done · 1 offered" (§6.8).
 * Null when there is nothing to say.
 */
/**
 * How many tasks are OFFERED to this session (§6.3 R1) — handed to it and not
 * yet claimed — from the server's `offeredTaskIds` (301). Absent ⇒ 0.
 */
export function offeredCountOf(state: EntityState | unknown): number {
  const ids = (state as { offeredTaskIds?: unknown } | null | undefined)?.offeredTaskIds;
  return Array.isArray(ids) ? ids.length : 0;
}

export function claimTally(claims: readonly SessionClaim[] | undefined, offered = 0): string | null {
  const parts: string[] = [];
  const active = activeClaims(claims);
  if (active.length > 0) parts.push(plural(active.length, 'task'));
  const done = (claims ?? []).filter((c) => c.endedAt && c.endReason === 'task_done').length;
  if (done > 0) parts.push(`${done} done`);
  if (offered > 0) parts.push(`${offered} offered`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * LINE 2 — reason and age (§5.2):
 *   "Stopped by Subhang 3h ago"
 *   "Crashed 5m ago: out of memory"
 *   "The Claude account is used up until Thu 31 Dec, 13:00."
 *   "Working · 2 tasks · 1 done · 1 offered"
 */
export function sessionLineTwo(
  state: EntityState | unknown,
  liveness?: SessionLiveness,
  ctx: SessionWordContext = {},
): string | null {
  const rec = sessionRecordOf(state);
  const w = sessionRowWord(state, liveness, ctx);
  if (!rec || !w) return null;
  const now = ctx.now ?? Date.now();
  /** "Crashed: out of memory" and an instant make "Crashed 5m ago: out of memory". */
  const dated = (text: string, iso: string | null, note: string | null = null) => {
    const [lead, rest] = text.split(/: (.*)/s) as [string, string?];
    const age = ageLabel(iso, now);
    const after = rest ?? note;
    return `${lead}${age ? ` ${ageAgo(age)}` : ''}${after ? `: ${after}` : ''}`;
  };

  if (w.case === 'limit') return w.reason;
  if (w.state === 'done' || w.case === 'starting') return null;
  if (w.case === 'stopped' || w.case === 'stopped_closing') return dated(w.word, rec.outcomeAt, rec.outcomeNote);
  if (!isProcessRecordedLive(rec.status)) return dated(w.word, rec.exitedAt);
  const tally = claimTally(ctx.claims, ctx.offered);
  return tally ? `${w.word} · ${tally}` : null;
}

/** The word beside an agent's name. It carries its own reason ("Crashed: out of memory"). */
export function sessionHeadline(
  state: EntityState | unknown,
  liveness?: SessionLiveness,
  ctx: SessionWordContext = {},
): string | null {
  return sessionRowWord(state, liveness, ctx)?.word ?? null;
}

/**
 * The word alone, for a line that has the reason and the time elsewhere:
 * "Crashed" of "Crashed: out of memory", "Idle" of "Idle 4 min". It goes by the
 * case and never by the state: an agent nobody has confirmed, and one whose
 * account is used up, have the state of one that rests and a word of their own.
 */
export function shortWordOf({ case: one, word }: SessionWord): string {
  return one === 'idle' || one === 'idle_no_tasks' ? AGENT_STATE_WORDS.idle.word : word.split(':')[0]!;
}

// ---------------------------------------------------------------------------
// Row actions (§5.2)
// ---------------------------------------------------------------------------

/**
 * The verbs a session row offers, by case (§5.2). Refs, not components:
 *   working / waiting / ready / idle          → complete-session, terminate
 *   stale (record live, no PTY)               → resume, complete-session, terminate, mark-lost
 *   finished, still open                      → close-process ("Stop")
 *   completed, process closed                 → reopen-session
 *   stopped                                   → resume
 *   crashed / lost / credential / ended …     → resume, complete-session, dismiss-session
 */
export type SessionVerb =
  | 'complete-session'
  | 'terminate'
  | 'close-process'
  | 'reopen-session'
  | 'resume'
  | 'dismiss-session'
  | 'mark-lost';

export function sessionVerbsOf(state: EntityState | unknown, liveness?: SessionLiveness): readonly SessionVerb[] {
  const rec = sessionRecordOf(state);
  if (!rec) return [];
  const live = isProcessRecordedLive(rec.status);
  // Q2 = B (owner, 6 Oct): a completed session may be REOPENED by an
  // explicit, logged resume once its process has closed. While the process
  // is still open the only verb is Stop; Reopen appears after it closes.
  if (rec.outcome === 'completed') return live ? ['close-process'] : ['reopen-session'];
  if (rec.outcome === 'stopped') return live ? ['close-process'] : ['resume'];
  if (live) {
    // §5.6 Stale: "Resume · Mark lost", on the row as on the panel's
    // StaleFallback — the node marks the ghost lost and resumes it in one
    // command, so nobody waits out the reaper. Complete and Terminate stay,
    // so a ghost is still retirable without resuming it.
    return liveness === 'stale'
      ? ['resume', 'complete-session', 'terminate', 'mark-lost']
      : ['complete-session', 'terminate'];
  }
  return ['resume', 'complete-session', 'dismiss-session'];
}

// ---------------------------------------------------------------------------
// Tab grouping (§5.3 layouts, §5.3.1 cases 3, 4, 7)
// ---------------------------------------------------------------------------

/** An Interrupted group key: one per reason, bulk-actionable. */
export type InterruptedGroup =
  | 'finished_not_closed'
  | 'server_restart'
  | 'credential'
  | 'crashed'
  | 'lost'
  | 'ended'
  | 'failed_start'
  | 'failed_resume';

const INTERRUPTED_ORDER: readonly InterruptedGroup[] = [
  'finished_not_closed', 'server_restart', 'credential', 'crashed', 'lost', 'ended', 'failed_resume', 'failed_start',
];

const INTERRUPTED_LABEL: Readonly<Record<InterruptedGroup, string>> = {
  finished_not_closed: 'Has finished',
  server_restart: 'Ended by a restart',
  credential: 'Login disconnected',
  crashed: 'Crashed',
  lost: 'Lost',
  ended: 'Ended, work still open',
  failed_start: 'Did not start',
  failed_resume: 'Did not start again',
};

/** The bulk verb a group offers (§5.3.1 cases 3, 4). */
export type GroupBulk = 'complete-all' | 'resume-all' | 'reconnect-resume-all' | 'stop-all-finished' | null;

const INTERRUPTED_BULK: Readonly<Record<InterruptedGroup, GroupBulk>> = {
  finished_not_closed: 'complete-all',
  server_restart: 'resume-all',
  credential: 'reconnect-resume-all',
  crashed: 'resume-all',
  lost: 'resume-all',
  ended: null,
  failed_start: null,
  failed_resume: null,
};

export function interruptedGroupOf(state: EntityState | unknown, ctx: SessionWordContext = {}): InterruptedGroup | null {
  const rec = sessionRecordOf(state);
  const w = sessionRowWord(state, undefined, ctx);
  if (!rec || !w || sessionTabOf(state) !== 'interrupted') return null;
  if (w.case === 'crashed') return rec.endedKind === 'server_restart' ? 'server_restart' : 'crashed';
  switch (w.case) {
    case 'finished_not_closed':
    case 'credential':
    case 'lost':
    case 'failed_start':
    case 'failed_resume':
      return w.case;
    default:
      return 'ended';
  }
}

export interface SessionRowGroup<R> {
  id: string;
  /** Null ⇒ no header (the Running tab's working rows). */
  label: string | null;
  rows: R[];
  bulk: GroupBulk;
}

/**
 * Partition a tab's rows for display.
 *
 *   Running     — working rows first (no header), then the divider
 *                 "Done, not closed yet (N)" with Stop all finished.
 *   Interrupted — one group per reason, "Finished, not closed out" first,
 *                 each with its bulk verb ("Server restart (12)").
 *   Others      — one headerless group.
 *
 * Order inside a group is the caller's order (the server's sort).
 */
export function groupSessionRows<R>(
  tab: string | null | undefined,
  rows: readonly R[],
  stateOf: (row: R) => EntityState | unknown,
  ctxOf: (row: R) => SessionWordContext = () => ({}),
): SessionRowGroup<R>[] {
  if (tab === 'running') {
    const working: R[] = [];
    const finished: R[] = [];
    for (const row of rows) (sessionOutcomeOf(stateOf(row)) === 'completed' ? finished : working).push(row);
    const groups: SessionRowGroup<R>[] = [{ id: 'working', label: null, rows: working, bulk: null }];
    if (finished.length > 0) {
      groups.push({ id: 'finished_open', label: `Done, not closed yet (${finished.length})`, rows: finished, bulk: 'stop-all-finished' });
    }
    return groups;
  }
  if (tab === 'interrupted') {
    const by = new Map<InterruptedGroup, R[]>();
    for (const row of rows) {
      const g = interruptedGroupOf(stateOf(row), ctxOf(row)) ?? 'ended';
      by.set(g, [...(by.get(g) ?? []), row]);
    }
    return INTERRUPTED_ORDER.filter((g) => by.has(g)).map((g) => ({
      id: g,
      label: `${INTERRUPTED_LABEL[g]} (${by.get(g)!.length})`,
      rows: by.get(g)!,
      bulk: INTERRUPTED_BULK[g],
    }));
  }
  return [{ id: 'all', label: null, rows: [...rows], bulk: null }];
}

/**
 * §5.3.1 case 7 — a child whose parent sits in ANOTHER tab renders at the top
 * level with "↳ under <parent> (<Tab>)". Null when the parent is in this tab
 * (it nests normally), unknown, or absent.
 */
export function crossTabBreadcrumb(
  parent: { title: string; state: EntityState | unknown } | undefined,
  currentTab: string | null | undefined,
): string | null {
  if (!parent || !currentTab) return null;
  const tab = sessionTabOf(parent.state);
  if (tab === null || tab === currentTab) return null;
  return `↳ under ${parent.title || 'an agent'} (${SESSION_TAB_LABEL[tab]})`;
}

// ---------------------------------------------------------------------------
// Case 12 — grace before a row leaves Running
// ---------------------------------------------------------------------------

/** About 10 s (§5.3.1 case 12). */
export const RUNNING_GRACE_MS = 10_000;

/**
 * Which rows to SHOW in a tab, given the rows the query returns now, the rows
 * it returned before (with when each was last seen), and the clock.
 *
 * A row that has just left the query keeps its last-seen summary on screen for
 * `graceMs`, so a process that dies and is resumed within seconds — or a live
 * event that arrives late — does not make the row jump out of Running and back.
 * Pure: the hook in `panels/list/useRunningGrace.ts` owns the timer.
 */
export function withGrace<R extends { id: string }>(
  current: readonly R[],
  lingering: ReadonlyMap<string, { row: R; leftAt: number }>,
  now: number,
  graceMs = RUNNING_GRACE_MS,
): R[] {
  const present = new Set(current.map((r) => r.id));
  const extra = [...lingering.values()]
    .filter((l) => !present.has(l.row.id) && now - l.leftAt < graceMs)
    .map((l) => l.row);
  return [...current, ...extra];
}

// ---------------------------------------------------------------------------
// Claims from edges
// ---------------------------------------------------------------------------

/**
 * A session's claims from its `working_on` edges (session → task). Props are
 * Spec D1 §6.9: `status`, `endedAt`, `endReason`.
 */
export function claimsFromEdges(
  sessionId: string,
  edges: readonly { type: string; source: { id: string }; target: { id: string; title: string; state: unknown }; props?: Record<string, unknown> }[],
): SessionClaim[] {
  return edges
    .filter((e) => e.type === 'working_on' && e.source.id === sessionId)
    .map((e) => {
      const props = e.props ?? {};
      const taskStatus = str((e.target.state as { status?: unknown } | null)?.status);
      return {
        taskId: e.target.id,
        title: e.target.title,
        status: str(props.status) ?? taskStatus ?? 'working',
        taskStatus,
        endedAt: str(props.endedAt),
        endReason: str(props.endReason),
      };
    });
}

// ---------------------------------------------------------------------------
// Case 10 — spawn refused at the session limit
// ---------------------------------------------------------------------------

/**
 * §5.3.1 case 10: a start refused with `session concurrency cap reached` says
 * what is full and what frees a place. Agents whose work is done never count
 * (`internal.live_work_session_count`), so the places are all held by agents
 * whose work is open, and closing done ones frees none: that is not offered.
 * Null for any other refusal. The numbers are quoted only when the node's
 * message carries them.
 */
export function capRefusalHint(message: string | null | undefined): string | null {
  if (!message || !/concurrency cap/i.test(message)) return null;
  const nums = message.match(/(\d+)\s*(?:of|\/)\s*(\d+)/);
  const taken = nums ? `All ${nums[2]} places for agents are taken.` : 'Every place for an agent is taken.';
  return `${taken} Stop one that you do not need, or wait until one ends.`;
}
