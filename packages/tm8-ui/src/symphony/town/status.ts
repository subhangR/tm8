/**
 * TWO STATUSES, KEPT APART. An agent is its session: it works, or it waits for something. A task has a status of its own,
 * whoever works on it. The robot shows the first and the desk the second, so a task that stands still without anybody having
 * said so can be seen: a desk that was started, with nobody at it or with a robot that broke off.
 */
import { agentState, cutOffBy, groupOf, leadPullRequest, type BoardSession, type WorkPullRequest } from '@tm8/contract';
import { roughly } from '../../agents-board/agents';
import { instant } from '../../observability/words';
import type { SymphonyTask } from '../symphony-model';

/* ---------------------------------------------------------------- the task */

export const TASK_STATES = ['blocked', 'started', 'review', 'todo', 'done'] as const;
export type TaskState = (typeof TASK_STATES)[number];
/** `group`: whose colour its word has in Symphony. */
export const TASK_STATE: Readonly<Record<TaskState, { name: string; group: SymphonyTask['group'] }>> = {
  blocked: { name: 'Blocked', group: 'needs' }, started: { name: 'Started', group: 'working' }, review: { name: 'In review', group: 'look' }, todo: { name: 'Not started', group: 'resting' }, done: { name: 'Done', group: 'done' },
};
/** `works`: somebody is on it. Then it was started, also where its status was forgotten. */
export function taskState(task: Pick<SymphonyTask, 'status' | 'waitsFor'>, works: boolean): TaskState {
  if (task.status === 'done' || task.status === 'cancelled') return 'done';
  if (task.status === 'blocked' || (task.waitsFor?.length ?? 0) > 0) return 'blocked';
  if (task.status === 'in_review') return 'review';
  return works || (task.status !== 'open' && task.status !== 'pulled') ? 'started' : 'todo';
}

/* --------------------------------------------------------------- the agent */

export type AgentWait = 'starting' | 'works' | 'person' | 'agents' | 'checks' | 'quiet';
/** What an agent that runs does, or what it waits for, and that in words. */
export function agentDoes(s: BoardSession, { asked, helpers, kids, now }: { asked: { you: boolean; name: string | null } | null; helpers: number; /** How many it started are at work. */ kids: number; now: number }): { state: AgentWait; word: string } {
  if (asked) return { state: 'person', word: asked.you ? 'Waits for you' : `Waits for ${asked.name ?? 'a person'}` };
  if (s.status === 'spawning') return { state: 'starting', word: 'Starting' };
  if (s.status !== 'idle') return { state: 'works', word: 'Working' };
  if (helpers + kids > 0) return { state: 'agents', word: helpers + kids === 1 ? 'Waits for its helper' : `Waits for its ${helpers + kids} helpers` };
  if (pullOf([s], now)?.state === 'checks') return { state: 'checks', word: 'Waits for checks' };
  return { state: 'quiet', word: `Quiet for ${roughly(Math.max(60_000, now - instant(s.statusSince)))}` };
}
/** What became of the last one that worked on a task nobody works on now. */
export function agentLeft(s: BoardSession): string {
  const { key, word } = agentState(s);
  return key === 'cut' ? `Broke off: ${cutOffBy(s)}` : word;
}

/* -------------------------------------------------------- the pull request */

/** `checks`: they run. `fix`: one failed, or it has conflicts. `ready`: nothing stops its merge. `plain`: nobody can tell, or a draft. */
export type PullState = 'checks' | 'fix' | 'ready' | 'plain';
export const PULL_STATE: Readonly<Record<PullState, string>> = { checks: 'Checks running', fix: 'Needs a fix', ready: 'Ready to merge', plain: 'Open' };
/** The pull request of some sessions that needs the most. Null: none is open. */
export function pullOf(sessions: readonly BoardSession[], now: number): { pull: WorkPullRequest; state: PullState } | null {
  const pull = leadPullRequest(sessions.flatMap((s) => s.pullRequests), now), group = pull && groupOf(pull, now);
  if (!pull || group === 'settled' || group === 'unread') return null;
  return { pull, state: group === 'wait' ? 'checks' : group === 'fix' ? 'fix' : group === 'merge' ? 'ready' : 'plain' };
}

/* ----------------------------------------------------------------- how far */

/** How far a task is. Nothing that could be counted: no number at all, because 0% would say that nothing was done. */
export interface Far { percent: number; points: { done: number; of: number } | null; kids: { done: number; of: number } | null }
export function farOf(task: SymphonyTask, kids: readonly SymphonyTask[]): Far | null {
  const points = task.points.of > 0 ? task.points : null, { share } = task;
  const known = kids.filter((kid) => kid.status !== 'cancelled');
  const below = share ? (share.kids > 0 ? { done: share.kidsDone, of: share.kids } : null) : known.length > 0 ? { done: known.filter((kid) => kid.group === 'done').length, of: known.length } : null;
  const what = points ?? below;
  if (!what) return null;
  const percent = share?.percent ?? Math.floor((Math.min(what.done, what.of) / what.of) * 100);
  return { percent, points, kids: below };
}
export const farWords = ({ points, kids }: Far): string =>
  [points ? `${points.done} of ${points.of} points` : '', kids ? `${kids.done} of ${kids.of} sub-tasks` : ''].filter(Boolean).join(', ');

/* ------------------------------------------------------------ for how long */

const MINUTE = 60_000;
/**
 * About how long the rest takes, in milliseconds, from when its points were ticked: the time from the start to the last tick
 * is the pace. Null: fewer than two ticks, all of them at once, or it already takes longer than that. Then nobody can say.
 */
export function restOf(ticks: readonly number[], { startedAt, open, now }: { startedAt: number; open: number; now: number }): number | null {
  const done = ticks.filter((at) => at > startedAt && at <= now).sort((a, b) => a - b);
  if (done.length < 2 || open < 1 || done.at(-1)! - done[0]! < MINUTE) return null;
  const rest = ((done.at(-1)! - startedAt) / done.length) * open - (now - done.at(-1)!);
  return rest > 0 ? Math.max(MINUTE, rest) : null;
}
/** "about 20 min left". Points differ in size, so it is never said more exactly. */
export function restWords(rest: number): string {
  const minutes = rest / MINUTE, round = minutes < 10 ? Math.ceil(minutes) : minutes < 60 ? Math.round(minutes / 5) * 5 : Math.round(minutes / 30) * 30;
  return `about ${round < 60 ? `${round} min` : `${round % 60 ? `${Math.floor(round / 60)}½` : round / 60} h`} left`;
}
/** Its day has passed, or the rest takes longer than that. */
export const isLate = (due: string | null | undefined, rest: number | null, now: number): boolean => {
  const day = due ? Date.parse(due.length === 10 ? `${due}T23:59:59` : due) : NaN;
  return !Number.isNaN(day) && now + (rest ?? 0) > day;
};
