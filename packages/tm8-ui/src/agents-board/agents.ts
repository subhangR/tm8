/**
 * THE AGENTS OF A SPACE, EACH WITH ITS WORD. The board says what every agent does and what became of it, the server says
 * whose process it has, and the agent's own record who started it and what stopped it. Here the three become one: a state,
 * a word and a reason from `domain/session-outcome.ts`, and the list it stands in. Pure: what is not known is left out, and
 * then the word says less.
 */
import { groupOf, leadPullRequest, type AgentsBoard, type BoardSession, type EntitySummary, type PullRequestGroupId, type WorkPullRequest } from '@tm8/contract';
import { agentListOf, atWords, sessionRecordOf, sessionRowWord, startedAgainAt, type AgentListId, type SessionClaim, type SessionWord } from '../domain/session-outcome';
import { ageAgo, clockTime, dayLabel, dayStart, weekdayDate } from '../kit/time';
import { count, instant, lasted, modelName } from '../observability/words';
import type { Doing } from './port';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "35 min", "6 h", "3 days": the largest unit says enough. */
export const roughly = (ms: number): string => (ms < MINUTE ? 'just now' : ms < HOUR ? lasted(ms) : ms < 2 * DAY ? `${Math.floor(ms / HOUR)} h` : count(Math.floor(ms / DAY), 'day'));
export const past = (at: number, now: number): string => (now - at < MINUTE ? 'just now' : ageAgo(roughly(now - at)));
/** "Today", "Yesterday", "Fri 18 Dec". */
export function dayWord(at: number, now: number): string {
  const label = dayLabel(at, now);
  return label === 'Today' || label === 'Yesterday' ? label : weekdayDate(at);
}
/** "today at 06:45", "Fri 18 Dec at 16:46". */
export const dayAndTime = (at: number, now: number): string => `${dayWord(at, now).replace(/^(To|Yester)day$/, (word) => word.toLowerCase())} at ${clockTime(at)}`;

export function grouped<T, K>(all: readonly T[], keyOf: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const one of all) {
    const group = groups.get(keyOf(one));
    if (group) group.push(one); else groups.set(keyOf(one), [one]);
  }
  return groups;
}

/* ---------------------------------------------------------------- one agent */

const ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
/** An id is no name: what is left of a title without one. */
export const nameOf = (s: { title: string | null }): string => s.title?.replace(ID, '').trim() || 'An agent without a name';
/** Who does the work, and on which model. */
export const whoOf = (s: Pick<BoardSession, 'teammate' | 'model'>): string => [s.teammate?.title, modelName(s.model)].filter(Boolean).join(', ');

export interface Agent {
  id: string;
  name: string;
  session: BoardSession;
  word: SessionWord;
  list: AgentListId;
  /** Since when it stands as it does: works, waits, is quiet, or is over. */
  since: number;
  /** What the board leaves out. Undefined: not asked for, not there, or the read failed. */
  record: EntitySummary | undefined;
  /** It ended with its work open, and another of its name took over, or tm8 brings it back by itself. */
  replaced: boolean;
}

/** What one read of the agents brings. */
export interface AgentsRead {
  board: AgentsBoard;
  /** The agents whose process the server has. Null: it could not be asked. */
  live: ReadonlySet<string> | null;
  /** This device's clock when the answer came. The board has the server's (`readAt`). */
  at: number;
}

export interface Known {
  recordOf(session: BoardSession): EntitySummary | undefined;
  /** The reader, as a member of this Space. */
  viewerId: string | null;
  /** The questions that still wait, by the store behind Needs you: an answer is known there before the board is read again. Null: not known. */
  asks: ReadonlySet<string> | null;
  /** People of this Space by their id. */
  memberName(id: string): string | null | undefined;
  /** The server's clock. */
  now: number;
}

/** Its work is done or was stopped, or its process is gone. Everybody works or is over, and nobody is both. */
export const isOver = (s: Pick<BoardSession, 'endedAt' | 'outcome'>): boolean => s.endedAt !== null || s.outcome !== 'open';
/** The process of one that is done can still be open for a while. */
export const overAt = (s: Pick<BoardSession, 'endedAt' | 'statusSince'>): number => instant(s.endedAt ?? s.statusSince);

/** tm8 brings back what a restart ended, by itself, and gives it an hour (480). */
const COMES_BACK_MS = HOUR;
/** The question it asks of a person, and that still waits. A request to merge what is ready is that merge, and none of its own. */
export const askOf = (s: BoardSession, asks: ReadonlySet<string> | null) => (s.ask && !s.ask.toMerge && (asks === null || asks.has(s.ask.id)) ? s.ask : null);

/**
 * What the board knows of its tasks: how the first stands, and how many there are. With several it says nothing of the
 * others, so then nothing is claimed.
 */
function claimsOf(s: BoardSession): SessionClaim[] | undefined {
  if (s.tasks === 0) return [];
  if (s.tasks > 1 || !s.task) return undefined;
  const { id, title, status } = s.task;
  const over = status === 'done' || status === 'cancelled';
  return [{ taskId: id, title: title ?? '', status: status === 'in_review' || status === 'blocked' ? status : 'working', ...(over ? { endedAt: s.statusSince } : {}) }];
}

export function agentsOf({ board, live }: AgentsRead, { recordOf, viewerId, asks, memberName, now }: Known): Agent[] {
  const named = grouped(board.sessions, nameOf);
  /** Another of its name works, or finished after it began; or tm8 may still bring it back by itself. */
  const replaced = (s: BoardSession): boolean => (s.endedKind === 'server_restart' && now - overAt(s) < COMES_BACK_MS)
    || named.get(nameOf(s))!.some((other) => other !== s && (!isOver(other) || (other.outcome === 'completed' && instant(other.startedAt) > instant(s.startedAt))));
  return board.sessions.map((session) => {
    const record = recordOf(session);
    const { status, outcome, endedKind, startedAt, endedAt, statusSince, model } = session;
    const starter = record?.createdBy;
    const ask = askOf(session, asks);
    const taken = outcome === 'open' && endedAt !== null && replaced(session);
    const word = sessionRowWord(
      { ...record?.state, kind: 'work_session', status, outcome, endedKind, model, startedAt, exitedAt: endedAt },
      status !== 'running' && status !== 'idle' ? 'not-running' : live === null ? 'unknown' : live.has(session.id) ? 'live' : 'stale',
      {
        now, viewerId, startedBy: starter?.id ?? null, startedFor: starter?.ownerMemberId ?? starter?.id ?? null, claims: claimsOf(session), activityAt: statusSince,
        waiting: ask !== null && ask.person?.id === viewerId, replaced: taken,
        actorName: (id) => (id === viewerId ? 'you' : memberName(id) ?? (id === session.teammate?.id ? session.teammate.title ?? undefined : undefined)),
      },
    )!;
    const list = agentListOf(word.state);
    const since = word.case === 'waiting' ? instant(ask!.at) : word.state === 'working' ? instant(startedAt) : isOver(session) ? overAt(session) : instant(statusSince);
    return { id: session.id, name: nameOf(session), session, word, list, since, record, replaced: taken };
  });
}

/** Those whose record says more than the board: who waits at a prompt, and whose work ended open. Of a stopped one it says by whom. */
export const hasMoreToSay = (s: BoardSession): boolean => s.outcome === 'open' && s.status !== 'spawning' && s.status !== 'running';
export const wasStopped = (s: BoardSession): boolean => s.outcome === 'stopped';

/* ------------------------------------------------------------- what a row says */

const LEFT: Readonly<Partial<Record<PullRequestGroupId, string>>> = {
  merge: 'Its pull request is ready to merge', fix: 'Its pull request needs a fix', look: 'Its pull request needs a look', wait: 'Its pull request is being checked',
  draft: 'Its pull request is a draft',
};
/** "widgets #7 Draw the map". One that tm8 never read is called by its address, and that is said once. */
export const pullName = ({ repository, number, title }: Pick<WorkPullRequest, 'repository' | 'number' | 'title'>): string =>
  `${repository.split('/').at(-1)!} #${number}${title && title !== `${repository} #${number}` ? ` ${title}` : ''}`;

/** What an agent leaves to do on its pull request: "Its pull request needs a fix". Null: nothing, or it has none. */
export function leftBehind(s: BoardSession, now: number): string | null {
  const lead = leadPullRequest(s.pullRequests, now);
  return lead ? LEFT[groupOf(lead, now)] ?? null : null;
}

export interface RowWords { /** Stands with the dot. */ word: string; /** What follows it, quieter. */ rest: string | null }
/**
 * How an agent stands, on one line. The heading of the list says the state, so a row says what only it knows: the step it
 * takes, the question it asks, what broke, what it left behind.
 */
export function rowWords({ session: s, word, record }: Agent, now: number, known?: Doing): RowWords {
  switch (word.case) {
    case 'working': return { word: known?.step?.words ?? 'Working', rest: known?.helpers ? count(known.helpers, 'helper') : null };
    case 'waiting': return { word: word.word, rest: s.ask!.words };
    case 'limit': case 'cut_off': return { word: word.word, rest: word.reason };
    case 'idle': case 'idle_no_tasks': {
      const kept = sessionRecordOf(record?.state);
      const again = kept && startedAgainAt(kept);
      return { word: 'Idle', rest: word.press === 'go-on' ? word.reason : waitsFor(s) ?? (again ? `Started again ${atWords(again, now)}` : null) };
    }
    case 'starting': case 'stale': case 'unverified': return { word: word.word, rest: null };
    default: return { word: word.word, rest: leftBehind(s, now) };
  }
}
/** Whom somebody else’s question waits for. */
const waitsFor = (s: BoardSession): string | null => (s.ask && !s.ask.toMerge ? `Waits for ${s.ask.person?.title ?? 'anybody here'}` : null);

/* ------------------------------------------------------------------ the lists */

/** What moves comes first, the last to start on top, and then what rests, the last to go quiet on top. A row keeps its place while it works. */
export const byWorking = (a: Agent, b: Agent): number => Number(a.word.state !== 'working') - Number(b.word.state !== 'working') || b.since - a.since;

/** Since the board's first day, the last one first. What ended before that is only on it for its open pull request. */
export const endedOf = (agents: readonly Agent[], { since }: Pick<AgentsBoard, 'since'>): Agent[] =>
  agents.filter((a) => a.list === 'ended' && a.since >= instant(since)).sort((a, b) => b.since - a.since);

export interface Day { at: number; agents: Agent[] }
export const daysOf = (ended: readonly Agent[]): Day[] => [...grouped(ended, (a) => dayStart(a.since)!)].map(([at, agents]) => ({ at, agents }));

/** Each word stands in its name, its task, its teammate or its project. */
export function findIn(agents: readonly Agent[], words: string): Agent[] {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (all.length === 0) return [];
  return agents.filter(({ name, session: s }) => {
    const said = [name, s.task?.title, s.teammate?.title, s.project?.title].join('\n').toLowerCase();
    return all.every((word) => said.includes(word));
  });
}
