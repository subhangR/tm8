/**
 * WHAT THE AGENTS PAGE SAYS, WORKED OUT FROM THE FACTS OF THE BOARD: who needs the person, who works, and what has ended
 * since they last looked. What a state is called is the contract's (`work-board.ts`).
 */
import {
  LANES, agentState, groupOf, leadPullRequest, standingOf,
  type AgentStateKey, type AgentsBoard, type BoardSession, type LaneId, type PullRequestGroupId, type Standing, type WorkAsk, type WorkPullRequest,
} from '@tm8/contract';
import { ageAgo, clockTime, dayLabel, dayStart, weekdayDate } from '../kit/time';
import { count, instant, lasted, modelName } from '../observability/words';
import type { Doing } from './port';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "35 min", "6 h", "3 days": the largest unit says enough. */
export const roughly = (ms: number): string => (ms < HOUR ? lasted(ms) : ms < 2 * DAY ? `${Math.floor(ms / HOUR)} h` : count(Math.floor(ms / DAY), 'day'));
export const past = (at: number, now: number): string => (now - at < MINUTE ? 'just now' : ageAgo(roughly(now - at)));
/** "Today", "Yesterday", "Fri 18 Dec". */
export function dayWord(at: number, now: number): string {
  const label = dayLabel(at, now);
  return label === 'Today' || label === 'Yesterday' ? label : weekdayDate(at);
}
/** "today at 06:45", "Fri 18 Dec at 16:46". */
export const dayAndTime = (at: number, now: number): string => `${dayWord(at, now).replace(/^(To|Yester)day$/, (word) => word.toLowerCase())} at ${clockTime(at)}`;

function grouped<T, K>(all: readonly T[], keyOf: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const one of all) {
    const group = groups.get(keyOf(one));
    if (group) group.push(one); else groups.set(keyOf(one), [one]);
  }
  return groups;
}

/* ---------------------------------------------------------------- one agent */

export const nameOf = (s: { title: string | null }): string => s.title ?? 'An agent without a name';
/** Who does the work, and on which model. */
export const whoOf = (s: Pick<BoardSession, 'teammate' | 'model'>): string => [s.teammate?.title, modelName(s.model)].filter(Boolean).join(', ');

/** Its work is done or was stopped, or its process is gone. Everybody works or is over, and nobody is both. */
export const isOver = (s: BoardSession): boolean => s.endedAt !== null || s.outcome !== 'open';
/** The process of one that is done can still be open for a while. */
export const overAt = (s: BoardSession): number => instant(s.endedAt ?? s.statusSince);

/** What one that works does: its last step in its own words. Where nothing records that, for how long it works, or since when it is quiet. */
export function doing(s: BoardSession, now: number, known?: Doing): string {
  if (s.status === 'spawning') return 'Starting';
  if (known?.step) return known.step.words;
  const quiet = now - instant(s.statusSince);
  // A pause between two lines says nothing.
  return s.status === 'idle' && quiet >= MINUTE ? `Quiet for ${roughly(quiet)}` : `Working for ${roughly(now - instant(s.startedAt))}`;
}

/** Beside it: when it took that step, and who helps. "1 min ago, 6 helpers". Nothing where nothing is recorded. */
export const withHelpers = (known: Doing | undefined, now: number): string =>
  [known?.step ? past(instant(known.step.at), now) : '', known?.helpers ? count(known.helpers, 'helper') : ''].filter(Boolean).join(', ');

const LEFT: Readonly<Partial<Record<PullRequestGroupId, string>>> = {
  merge: 'Its pull request is ready to merge', fix: 'Its pull request needs a fix', look: 'Its pull request needs a look', wait: 'Its pull request is being checked',
  draft: 'Its pull request is a draft',
};
/** "widgets #7 Draw the map". One that tm8 never read is called by its address, and that is said once. */
export const pullName = ({ repository, number, title }: Pick<WorkPullRequest, 'repository' | 'number' | 'title'>): string =>
  `${repository.split('/').at(-1)!} #${number}${title && title !== `${repository} #${number}` ? ` ${title}` : ''}`;

/** What became of one that is over, and what it left behind: "Finished. Its pull request needs a fix". */
export function became(s: BoardSession, now: number): string {
  const lead = leadPullRequest(s.pullRequests, now);
  const left = lead ? LEFT[groupOf(lead, now)] : undefined;
  return left ? `${agentState(s).word}. ${left}` : agentState(s).word;
}

/* ---------------------------------------------------------- who needs somebody */

export interface Asking { session: BoardSession; ask: WorkAsk; you: boolean }
/**
 * Who waits for this person, or for whoever comes first: theirs on top, then the longest wait. What was asked of somebody
 * else is not theirs to answer. A request to merge what is ready is that merge, as on the board.
 */
export function askingOf(sessions: readonly BoardSession[], viewerId: string, now: number): Asking[] {
  return sessions
    .flatMap((session) => (session.ask && standingOf(session, now).lane === 'person' ? [{ session, ask: session.ask, you: session.ask.person?.id === viewerId }] : []))
    .filter(({ ask, you }) => you || ask.person === null)
    .sort((a, b) => Number(b.you) - Number(a.you) || instant(a.ask.at) - instant(b.ask.at));
}

/** tm8 brings back what a restart ended, by itself, and gives it an hour (480). */
const COMES_BACK_MS = HOUR;
export interface CutOff { name: string; /** The last one first. */ sessions: BoardSession[] }
/**
 * Cut off in these days with the work open, and nothing took its place: none of that name works now, and no later one
 * finished. Those of one name are one thing: a loop that fails every morning is not seven.
 */
export function cutOffOf({ sessions, since }: AgentsBoard, now: number): CutOff[] {
  const sameName = (s: BoardSession): string => s.title ?? s.id;
  const named = grouped(sessions, sameName);
  const placeTaken = (s: BoardSession): boolean => named.get(sameName(s))!
    .some((other) => other !== s && (!isOver(other) || (agentState(other).key === 'finished' && instant(other.startedAt) > instant(s.startedAt))));
  const waits = (s: BoardSession): boolean => {
    const { key } = agentState(s);
    if (key !== 'cut' && key !== 'unstarted') return false;
    if (overAt(s) < instant(since) || (s.endedKind === 'server_restart' && now - overAt(s) < COMES_BACK_MS)) return false;
    return standingOf(s, now).lane !== 'ended' && !placeTaken(s);
  };
  return [...grouped(sessions.filter(waits), sameName).values()]
    .map((all) => ({ name: nameOf(all[0]!), sessions: all.sort((a, b) => overAt(b) - overAt(a)) }))
    .sort((a, b) => overAt(b.sessions[0]!) - overAt(a.sessions[0]!));
}

/* ------------------------------------------------------------- what has ended */

/** Since the board's first day, the last one first. What ended before that is only on it for its open pull request. */
export const endedOf = ({ sessions, since }: AgentsBoard): BoardSession[] =>
  sessions.filter((s) => isOver(s) && overAt(s) >= instant(since)).sort((a, b) => overAt(b) - overAt(a));

export interface Day { at: number; sessions: BoardSession[] }
export const daysOf = (ended: readonly BoardSession[]): Day[] =>
  [...grouped(ended, (s) => dayStart(overAt(s))!)].map(([at, sessions]) => ({ at, sessions }));

const ENDS: readonly [AgentStateKey, string][] = [['finished', 'finished'], ['cut', 'cut off'], ['stopped', 'stopped'], ['unstarted', 'did not start'], ['ended', 'ended']];
/** "8: 6 cut off, 2 stopped": what became of several, the most first. Two are named, so that it stays one line. */
export function becameAll(sessions: readonly BoardSession[]): string {
  const all = ENDS.map(([key, words]) => ({ n: sessions.filter((s) => agentState(s).key === key).length, words })).filter(({ n }) => n > 0).sort((a, b) => b.n - a.n);
  const named = all.slice(0, 2);
  const rest = sessions.length - named.reduce((sum, { n }) => sum + n, 0);
  const words = [...named.map(({ n, words: what }) => `${n} ${what}`), ...(rest > 0 ? [`${rest} ${rest === 1 ? 'other' : 'others'}`] : [])].join(', ');
  return all.length > 1 ? `${sessions.length}: ${words}` : words;
}

/** Each word stands in its name, its task, its teammate or its project. */
export function findIn(sessions: readonly BoardSession[], words: string): BoardSession[] {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (all.length === 0) return [];
  return sessions.filter((s) => {
    const said = [s.title, s.task?.title, s.teammate?.title, s.project?.title].join('\n').toLowerCase();
    return all.every((word) => said.includes(word));
  });
}

/* ------------------------------------------------------------- the first sentence */

/** The answer to the question of the page, from its own numbers, a sentence at a time. */
export function headline({ asking, needs, working, ended, first }: {
  asking: readonly Asking[];
  /** Whether anything else needs the person. */
  needs: boolean;
  working: number; ended: number;
  /** Nobody knows when this person last looked. */
  first: boolean;
}): string[] {
  const [asks, yours] = [asking.length, asking.filter((a) => a.you).length];
  const nothing = asks === 0 && !needs;
  const agents = (n: number) => (nothing ? count(n, 'agent') : String(n));
  return [
    nothing ? 'Nothing needs you.' : asks === 0 ? 'No agent asks you anything.'
      : `${count(asks, 'agent')} ${asks === 1 ? 'asks' : 'ask'} ${yours === asks ? 'you ' : ''}something${yours > 0 && yours < asks ? `, ${yours} of them you` : ''}.`,
    working === 0 ? `${nothing ? 'No agent' : 'None'} is working.` : `${agents(working)} ${working === 1 ? 'is' : 'are'} working.`,
    `${ended === 0 ? 'None' : ended} ended ${first ? 'in the last day' : 'since you last looked'}.`,
  ];
}

/* ------------------------------------------------------------------ the board */

export interface Card { session: BoardSession; standing: Standing; time: string }
/** "Waits for you", "Waits for Mira": the column is the same for everybody, and the words are not. */
const waitsFor = (ask: WorkAsk, viewerId: string): string => `Waits for ${ask.person?.id === viewerId ? 'you' : ask.person?.title ?? 'a person'}`;

/** The columns with their agents. Who waits for an answer comes first, the reader's own on top; then what happened last. */
export function lanesOf(sessions: readonly BoardSession[], viewerId: string, now: number): Record<LaneId, Card[]> {
  const all = sessions.map((session): Card => {
    const standing = standingOf(session, now);
    if (session.ask && standing.lane === 'person') return { session, standing: { ...standing, word: waitsFor(session.ask, viewerId) }, time: roughly(now - instant(session.ask.at)) };
    return { session, standing, time: isOver(session) ? past(overAt(session), now) : roughly(now - instant(session.startedAt)) };
  });
  const place = ({ session: s, standing }: Card): [number, number] => {
    if (s.ask && standing.lane === 'person') return [s.ask.person?.id === viewerId ? 0 : 1, instant(s.ask.at)];
    return [2, isOver(s) ? -overAt(s) : -Infinity];
  };
  const byPlace = (a: Card, b: Card): number => { const [x, y] = [place(a), place(b)]; return x[0] - y[0] || (x[1] === y[1] ? 0 : x[1] - y[1]); };
  const lane = (id: LaneId): Card[] => all.filter(({ standing }) => standing.lane === id).sort(byPlace);
  return { ...Object.fromEntries(LANES.map(({ id }) => [id, lane(id)])), ended: lane('ended') } as Record<LaneId, Card[]>;
}
