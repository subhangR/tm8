/**
 * THE TASKS OF A SPACE AS ONE TREE, each with the session that works on it, and what stands on a task's own page in the
 * order it happened. No React and no reads: what the page shows is decided here.
 */
import type { AttentionRequest, BoardSession, EntityId, EntitySummary, MessageView } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { countsOn, isActionable, isPending } from '../attention/attention-selectors';

/** Where a task stands on the page, the most urgent first. */
export const GROUPS = ['needs', 'working', 'look', 'resting', 'done'] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_TITLE: Readonly<Record<Group, string>> = {
  needs: 'Needs you', look: 'Ready to look at', working: 'Working', resting: 'Not running', done: 'Done',
};

export interface SymphonyTask {
  id: EntityId;
  title: string;
  parentId: EntityId | null;
  status: string;
  activityAt: string;
  /** The session that works on it, or else the last one that did. Null: the board knows of none. */
  session: BoardSession | null;
  group: Group;
  word: string;
  /** How many docs, artifacts, drawings and pull requests the server counts on it. What only its session knows is not in it. */
  made: number;
  /** It is from last time (`asItWas`): whether its session still runs is not known. */
  was?: true;
  /** So many of them are pull requests. */
  pulls?: number;
  /** Its points: the pieces of work inside it. */
  points: { done: number; of: number };
  /** tm8's own count of how far it is, over its points and its sub-tasks. Null: nothing says it. Absent: an older server. */
  share?: { percent: number | null; kids: number; kidsDone: number };
  /** Who is asked for an answer. `person` null: nobody in particular. That another task has to be done first is not a question. */
  asks?: readonly { person: string | null; name: string | null }[];
  /** The tasks that have to be done before it. */
  waitsFor?: readonly { id: string; title: string }[];
  due?: string | null;
}

/** tm8 raises a request by itself while a task waits for another one, and clears it by itself. */
const WAITS_FOR_A_TASK = 'depends_on';
const shareOf = ({ state }: EntitySummary): SymphonyTask['share'] => {
  if (state.kind !== 'task' || !state.progress) return undefined;
  const { percent, tasks, openSubtasks } = state.progress, kids = Math.max(0, tasks - 1);
  return { percent: kids > 0 || (state.acceptance?.total ?? 0) > 0 ? percent : null, kids, kidsDone: Math.max(0, kids - openSubtasks) };
};

const statusOf = (task: EntitySummary): string => (task.state.kind === 'task' ? task.state.status : 'open');

/** One that runs before one that is over, then the one that started last. */
export function sessionOf(taskId: string, sessions: readonly BoardSession[]): BoardSession | null {
  let best: BoardSession | null = null;
  for (const s of sessions) {
    if (s.task?.id !== taskId) continue;
    if (!best || (isOver(best) && !isOver(s)) || (isOver(best) === isOver(s) && s.startedAt > best.startedAt)) best = s;
  }
  return best;
}

export function standing(status: string, session: BoardSession | null, asks: boolean): Pick<SymphonyTask, 'group' | 'word'> {
  if (status === 'done') return { group: 'done', word: 'Done' };
  if (status === 'cancelled') return { group: 'done', word: 'Cancelled' };
  if (asks) return { group: 'needs', word: 'Asks you' };
  if (status === 'blocked') return { group: 'needs', word: 'Blocked' };
  if (status === 'in_review') return { group: 'look', word: 'Look at it' };
  if (!session) return { group: 'resting', word: status === 'open' ? 'Not started' : 'Nobody on it' };
  if (session.outcome === 'completed') return { group: 'look', word: 'Finished' };
  if (isOver(session)) return { group: 'resting', word: 'Stopped' };
  if (session.status === 'spawning') return { group: 'working', word: 'Starting' };
  return { group: 'working', word: session.status === 'idle' ? 'Quiet' : 'Working' };
}

/** The requests that wait on this task or on its session, and want something of a person. */
export function asksOf(requests: readonly AttentionRequest[], taskId: string, sessionId: string | null | undefined): AttentionRequest[] {
  return requests.filter((r) => isPending(r) && isActionable(r) && (countsOn(r, taskId as EntityId)
    || (sessionId ? r.sourceWorkSessionId === sessionId || countsOn(r, sessionId as EntityId) : false)));
}

export function symphonyTasks(tasks: readonly EntitySummary[], sessions: readonly BoardSession[], requests: readonly AttentionRequest[]): Map<EntityId, SymphonyTask> {
  const all = new Map<EntityId, SymphonyTask>();
  for (const task of tasks) {
    if (task.kind !== 'task' || task.deletedAt) continue;
    const session = sessionOf(task.id, sessions);
    /* What waits is known for the Space the person is in. Of another one the board says it. */
    const asked = asksOf(requests, task.id, session?.id), asks = asked.length > 0 || Boolean(session?.ask), share = shareOf(task);
    all.set(task.id, {
      id: task.id, title: task.title, parentId: task.parentId, status: statusOf(task), activityAt: task.activityAt, session,
      points: task.state.kind === 'task' ? { done: task.state.acceptance?.completed ?? 0, of: task.state.acceptance?.total ?? 0 } : { done: 0, of: 0 },
      made: (task.counters?.docs ?? 0) + (task.counters?.artifacts ?? 0) + (task.counters?.drawings ?? 0) + (task.counters?.prs ?? 0),
      pulls: task.counters?.prs ?? 0,
      asks: [...asked.filter((r) => r.signal !== WAITS_FOR_A_TASK).map((r) => ({ person: r.assigneeId ?? null, name: null })), ...(session?.ask ? [{ person: session.ask.person?.id ?? null, name: session.ask.person?.title ?? null }] : [])],
      waitsFor: (task.badges?.blocked?.waitingOn ?? []).map(({ id, title }) => ({ id, title })),
      due: task.state.kind === 'task' ? task.state.dueDate ?? null : null,
      ...(share ? { share } : {}),
      ...standing(statusOf(task), session, asks),
    });
  }
  return all;
}

/**
 * Tasks as they were last time. Each stands where it stood, so that the list does not jump when the new one is there. But
 * nobody knows whether anything still runs, so no session is shown as at work, and the words say that it was.
 */
export function asItWas(tasks: ReadonlyMap<EntityId, SymphonyTask>): Map<EntityId, SymphonyTask> {
  return new Map([...tasks].map(([id, task]) => [id, task.group === 'working' || task.group === 'needs' ? { ...task, was: true, word: `${task.word}, when last read` } : { ...task, was: true }]));
}

export interface Tree {
  roots: Record<Group, SymphonyTask[]>;
  kids: ReadonlyMap<EntityId, readonly SymphonyTask[]>;
}

/** A tree stands where the most urgent thing inside it belongs, so a question three levels down is not hidden. Done never lifts. */
export function treeOf(tasks: ReadonlyMap<EntityId, SymphonyTask>): Tree {
  const kids = new Map<EntityId, SymphonyTask[]>();
  const tops: SymphonyTask[] = [];
  for (const task of tasks.values()) {
    if (task.parentId && tasks.has(task.parentId)) kids.set(task.parentId, [...(kids.get(task.parentId) ?? []), task]);
    else tops.push(task);
  }
  for (const list of kids.values()) list.sort((a, b) => (a.id < b.id ? -1 : 1));
  const seen = new Set<EntityId>();
  const urgency = (task: SymphonyTask): number => {
    if (seen.has(task.id)) return GROUPS.length;
    seen.add(task.id);
    return Math.min(GROUPS.indexOf(task.group), ...(kids.get(task.id) ?? []).map(urgency));
  };
  const roots: Tree['roots'] = { needs: [], working: [], look: [], resting: [], done: [] };
  for (const task of tops.sort((a, b) => (a.activityAt < b.activityAt ? 1 : -1))) roots[GROUPS[urgency(task)]!].push(task);
  return { roots, kids };
}

/** The tasks that have a session, in the order of the page: what the arrows go through. */
export function sessionsInOrder(tree: Tree): SymphonyTask[] {
  const out: SymphonyTask[] = [];
  const walk = (task: SymphonyTask) => { if (task.session && task.group !== 'done') out.push(task); tree.kids.get(task.id)?.forEach(walk); };
  for (const group of GROUPS) tree.roots[group].forEach(walk);
  return out;
}

/* ---------------------------------------------------------------- a task */

/** What was made on a task and is worth a box at its top. Messages, sessions and the like are not. */
export const OUTPUT_KINDS = ['artifact', 'doc', 'drawing', 'file', 'form', 'graph', 'pull_request'] as const;
export const isOutput = (e: Pick<EntitySummary, 'kind' | 'deletedAt'>): boolean =>
  !e.deletedAt && ((OUTPUT_KINDS as readonly string[]).includes(e.kind) || e.kind.startsWith('c:'));

/** Each once, the last one first. */
export function outputsOf(lists: readonly (readonly EntitySummary[])[]): EntitySummary[] {
  const all = new Map<EntityId, EntitySummary>();
  for (const e of lists.flat()) if (isOutput(e)) all.set(e.id, e);
  return [...all.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export type Moment =
  | { type: 'message'; at: string; id: string; message: MessageView }
  | { type: 'task'; at: string; id: string; task: EntitySummary }
  | { type: 'session'; at: string; id: string; words: string };

/** What happened on a task, the oldest first, as a conversation is read. */
export function momentsOf(messages: readonly MessageView[], subtasks: readonly EntitySummary[], session: BoardSession | null): Moment[] {
  const who = session?.teammate?.title ?? 'A session';
  const all: Moment[] = [
    ...messages.filter((m) => !m.deletedAt).map((message): Moment => ({ type: 'message', at: message.createdAt, id: message.id, message })),
    ...subtasks.filter((t) => !t.deletedAt).map((task): Moment => ({ type: 'task', at: task.createdAt, id: task.id, task })),
  ];
  if (session) {
    all.push({ type: 'session', at: session.startedAt, id: `${session.id}:start`, words: `${who} started` });
    if (session.endedAt) all.push({ type: 'session', at: session.endedAt, id: `${session.id}:end`, words: session.outcome === 'completed' ? `${who} finished` : `${who} stopped` });
  }
  return all.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1));
}
