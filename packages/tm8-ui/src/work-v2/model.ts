/**
 * WORK V2: THE MODEL. Pure, and the only place the page decides anything.
 *
 * The page shows ONE nested tree: tasks, their subtasks, the sessions working
 * on them, and what those made. The tree is never regrouped by state. A lens
 * narrows it and keeps every ancestor of a match, so a row is always read in
 * its place. Three folds hold the roots: the ones that need the person, the
 * rest that are open, and the resolved ones.
 *
 * Everything here works on plain facts, so the rules can be tested without a
 * server. `facts.ts` turns tm8's rows into these facts.
 */

/** The kinds this page names. They live here, never in a component. */
export const TASK_KIND = 'task';
export const SESSION_KIND = 'work_session';
export const CHAT_KIND = 'chat';
export const PULL_REQUEST_KIND = 'pull_request';
/** tm8's scheduled work. */
export const LOOP_KIND = 'loop';
/** The edge a session holds on the task it works on. */
export const WORKING_ON_EDGE = 'working_on';
/** A task's statuses, as the server names them. */
export const TASK_STATUS = {
  open: 'open',
  pulled: 'pulled',
  working: 'working',
  inReview: 'in_review',
  done: 'done',
  blocked: 'blocked',
  cancelled: 'cancelled',
} as const;

export type WorkTone = 'wait' | 'info' | 'block' | 'run' | 'idle';

/** Where a row stands. The order is the order a person should look in. */
export type WorkState =
  | 'needs_input'
  | 'review'
  | 'interrupted'
  | 'blocked'
  | 'starting'
  | 'working'
  | 'idle'
  | 'todo'
  | 'resolved';

export type WorkLens = 'all' | 'needs_input' | 'review' | 'working';

export const STATE_WORD: Readonly<Record<WorkState, string>> = {
  needs_input: 'Needs input',
  review: 'Ready for review',
  interrupted: 'Interrupted',
  blocked: 'Blocked',
  starting: 'Starting',
  working: 'Working',
  idle: 'Idle',
  todo: 'To do',
  resolved: 'Resolved',
};

export const STATE_TONE: Readonly<Record<WorkState, WorkTone>> = {
  needs_input: 'wait',
  review: 'info',
  interrupted: 'block',
  blocked: 'block',
  starting: 'run',
  working: 'run',
  idle: 'idle',
  todo: 'idle',
  resolved: 'idle',
};

/** The states that wait on the person. These make the queue. */
const NEEDS_YOU: ReadonlySet<WorkState> = new Set<WorkState>(['needs_input', 'review', 'interrupted']);

export function needsYou(state: WorkState): boolean {
  return NEEDS_YOU.has(state);
}

export interface TaskFact {
  id: string;
  title: string;
  parentId: string | null;
  status: string;
  /** A hard dependency is unresolved. */
  blocked: boolean;
  acceptance: { total: number; completed: number };
}

export interface SessionFact {
  id: string;
  title: string;
  /** The tasks it works on, or was started on. */
  taskIds: readonly string[];
  /** Where the session itself stands, in this page's terms. */
  state: WorkState;
  /** tm8's own word for it, shown on its row. */
  word: string;
  /** One line under the row while it is live or waits. */
  line: string | null;
  teammate: string | null;
  branch: string | null;
}

export interface AskFact {
  id: string;
  /** The task the request rolls up to. */
  taskId: string;
  /** The question, in the asker's words. */
  reason: string;
  /** It asks for a look at finished work, not for an answer. */
  review: boolean;
  sessionId: string | null;
}

export interface LinkFact {
  id: string;
  taskId: string;
  kind: string;
  title: string;
  note: string | null;
}

export interface WorkInput {
  tasks: readonly TaskFact[];
  sessions: readonly SessionFact[];
  asks: readonly AskFact[];
  links: readonly LinkFact[];
}

export type WorkNodeType = 'task' | 'session' | 'link';

export interface WorkNode {
  /** Unique in the tree. A session under two tasks has two nodes. */
  key: string;
  id: string;
  type: WorkNodeType;
  kind: string;
  title: string;
  state: WorkState;
  word: string;
  tone: WorkTone;
  /** The second line: the question, or the current step. Null for quiet rows. */
  line: string | null;
  children: WorkNode[];
  /** For a task: the id of the task it sits under, if that one is shown. */
  parentId: string | null;
  /** For a session or a link: the task it hangs on. */
  taskId: string | null;
}

export interface WorkCounts {
  needs_input: number;
  review: number;
  working: number;
}

export interface WorkTree {
  important: WorkNode[];
  active: WorkNode[];
  resolved: WorkNode[];
  counts: WorkCounts;
  /** Task ids that wait on the person, in tree order. */
  queue: string[];
  /** Every node by its key. */
  byKey: ReadonlyMap<string, WorkNode>;
  /** A task's node by the task's id. */
  taskNode: ReadonlyMap<string, WorkNode>;
}

function isResolvedStatus(status: string): boolean {
  return status === TASK_STATUS.done || status === TASK_STATUS.cancelled;
}

/**
 * Where a task stands. One rule, read top to bottom: a finished task is
 * resolved whatever else is true; after that, what waits on the person wins
 * over what is merely running.
 */
export function stateOfTask(
  task: TaskFact,
  sessions: readonly SessionFact[],
  asks: readonly AskFact[],
): { state: WorkState; line: string | null } {
  if (isResolvedStatus(task.status)) return { state: 'resolved', line: null };

  const question = asks.find((ask) => !ask.review);
  if (question) return { state: 'needs_input', line: question.reason };
  const waiting = sessions.find((session) => session.state === 'needs_input');
  if (waiting) return { state: 'needs_input', line: waiting.line ?? `${waiting.title} is waiting for you` };

  const review = asks.find((ask) => ask.review);
  if (review) return { state: 'review', line: review.reason };
  if (task.status === TASK_STATUS.inReview) return { state: 'review', line: null };

  const running = sessions.find((session) => session.state === 'working');
  const starting = sessions.find((session) => session.state === 'starting');
  const interrupted = sessions.find((session) => session.state === 'interrupted');
  if (interrupted && !running && !starting) {
    return { state: 'interrupted', line: interrupted.line ?? `${interrupted.title} stopped before it finished` };
  }
  if (task.blocked || task.status === TASK_STATUS.blocked) return { state: 'blocked', line: null };
  if (running) return { state: 'working', line: running.line };
  if (starting) return { state: 'starting', line: starting.line };
  if (task.status === TASK_STATUS.working || task.status === TASK_STATUS.pulled) return { state: 'idle', line: null };
  return { state: 'todo', line: null };
}

function sessionNode(session: SessionFact, taskId: string | null): WorkNode {
  const live = session.state === 'working' || session.state === 'starting' || needsYou(session.state);
  return {
    key: taskId ? `${taskId}/${session.id}` : session.id,
    id: session.id,
    type: 'session',
    kind: SESSION_KIND,
    title: session.title,
    state: session.state,
    word: session.word,
    tone: STATE_TONE[session.state],
    line: live ? session.line : null,
    children: [],
    parentId: null,
    taskId,
  };
}

function linkNode(link: LinkFact): WorkNode {
  return {
    key: `${link.taskId}/${link.id}`,
    id: link.id,
    type: 'link',
    kind: link.kind,
    title: link.title,
    state: 'idle',
    word: link.note ?? '',
    tone: 'idle',
    line: null,
    children: [],
    parentId: null,
    taskId: link.taskId,
  };
}

function group<T>(items: readonly T[], keysOf: (item: T) => readonly string[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    for (const key of keysOf(item)) {
      const bucket = out.get(key);
      if (bucket) bucket.push(item);
      else out.set(key, [item]);
    }
  }
  return out;
}

function anyBelow(node: WorkNode, test: (node: WorkNode) => boolean): boolean {
  return test(node) || node.children.some((child) => anyBelow(child, test));
}

export function buildWorkTree(input: WorkInput): WorkTree {
  const present = new Set(input.tasks.map((task) => task.id));
  const sessionsByTask = group(input.sessions, (session) => session.taskIds.filter((id) => present.has(id)));
  const asksByTask = group(input.asks, (ask) => [ask.taskId]);
  const linksByTask = group(input.links, (link) => [link.taskId]);
  const childrenOf = group(input.tasks, (task) => [task.parentId && present.has(task.parentId) ? task.parentId : '']);

  const byKey = new Map<string, WorkNode>();
  const taskNode = new Map<string, WorkNode>();
  const seen = new Set<string>();

  const build = (task: TaskFact, parentId: string | null): WorkNode | null => {
    /* A parent chain that loops would never end. Each task is placed once. */
    if (seen.has(task.id)) return null;
    seen.add(task.id);
    const sessions = sessionsByTask.get(task.id) ?? [];
    const { state, line } = stateOfTask(task, sessions, asksByTask.get(task.id) ?? []);
    const children: WorkNode[] = [];
    for (const child of childrenOf.get(task.id) ?? []) {
      const node = build(child, task.id);
      if (node) children.push(node);
    }
    for (const session of sessions) children.push(sessionNode(session, task.id));
    for (const link of linksByTask.get(task.id) ?? []) children.push(linkNode(link));
    const node: WorkNode = {
      key: task.id,
      id: task.id,
      type: 'task',
      kind: TASK_KIND,
      title: task.title,
      state,
      word: STATE_WORD[state],
      tone: STATE_TONE[state],
      line: state === 'resolved' || state === 'todo' || state === 'idle' ? null : line,
      children,
      parentId,
      taskId: null,
    };
    return node;
  };

  const roots: WorkNode[] = [];
  for (const task of childrenOf.get('') ?? []) {
    const node = build(task, null);
    if (node) roots.push(node);
  }
  /* A loop with no way in from a root is still work: show its tasks flat. */
  for (const task of input.tasks) {
    if (seen.has(task.id)) continue;
    const node = build(task, null);
    if (node) roots.push(node);
  }
  /* A session on no task shown here stands alone while it is open. */
  for (const session of input.sessions) {
    if (session.taskIds.some((id) => present.has(id))) continue;
    if (session.state === 'resolved') continue;
    roots.push(sessionNode(session, null));
  }

  const counts: WorkCounts = { needs_input: 0, review: 0, working: 0 };
  const queue: string[] = [];
  const index = (node: WorkNode) => {
    byKey.set(node.key, node);
    if (node.type === 'task') {
      taskNode.set(node.id, node);
      if (needsYou(node.state)) queue.push(node.id);
    }
    /* A lens count is the number of rows that lens matches, so the two never disagree. */
    if (matchesLens(node, 'needs_input')) counts.needs_input += 1;
    if (matchesLens(node, 'review')) counts.review += 1;
    if (matchesLens(node, 'working')) counts.working += 1;
    node.children.forEach(index);
  };

  const important: WorkNode[] = [];
  const active: WorkNode[] = [];
  const resolved: WorkNode[] = [];
  for (const root of roots) {
    if (anyBelow(root, waitsOnPerson)) important.push(root);
    else if (root.state === 'resolved') resolved.push(root);
    else active.push(root);
  }
  /* The queue walks the page top to bottom, so it is indexed in fold order. */
  [...important, ...active, ...resolved].forEach(index);

  return { important, active, resolved, counts, queue, byKey, taskNode };
}

/**
 * What puts a root under Important. A task does when it is in the queue. A
 * session on no task does only while it waits for an answer: one that stopped
 * long ago is no task of the person's, so it stays under Active.
 */
function waitsOnPerson(node: WorkNode): boolean {
  if (node.type === 'task') return needsYou(node.state);
  return node.type === 'session' && node.state === 'needs_input';
}

/**
 * Whether a lens picks this row. Tasks are picked by where they stand. A
 * session is picked only when it stands alone, because a session on a task is
 * already spoken for by its task's state and is shown under it.
 */
export function matchesLens(node: WorkNode, lens: WorkLens): boolean {
  if (lens === 'all') return true;
  if (node.type === 'link') return false;
  if (node.type === 'session') {
    if (node.taskId !== null) return false;
    if (lens === 'needs_input') return node.state === 'needs_input';
  }
  if (lens === 'needs_input') return node.state === 'needs_input' || node.state === 'interrupted';
  if (lens === 'review') return node.state === 'review';
  return node.state === 'working' || node.state === 'starting';
}

/** Open by default: the way down to anything live or waiting. Everything else stays closed. */
export function opensByDefault(node: WorkNode): boolean {
  const lively = (item: WorkNode) =>
    item.type !== 'link' && (needsYou(item.state) || item.state === 'working' || item.state === 'starting');
  return node.children.some((child) => anyBelow(child, lively));
}

export interface VisibleRow {
  node: WorkNode;
  depth: number;
  expandable: boolean;
  expanded: boolean;
  /** Shown only because something below it matches the lens. */
  context: boolean;
}

/**
 * The rows of one fold, in order, as they are drawn. Under a lens a row stays
 * when it matches or holds a match; a row kept only for what it holds is
 * marked as context and is always open.
 */
export function visibleRows(
  roots: readonly WorkNode[],
  lens: WorkLens,
  toggled: ReadonlyMap<string, boolean>,
): VisibleRow[] {
  const out: VisibleRow[] = [];
  const walk = (node: WorkNode, depth: number) => {
    const self = matchesLens(node, lens);
    const below = node.children.some((child) => anyBelow(child, (item) => matchesLens(item, lens)));
    if (lens !== 'all' && !self && !below) return;
    const expandable = node.children.length > 0;
    const expanded = expandable && (lens !== 'all' && below ? true : toggled.get(node.key) ?? opensByDefault(node));
    out.push({ node, depth, expandable, expanded, context: lens !== 'all' && !self });
    if (!expanded) return;
    for (const child of node.children) {
      if (lens === 'all') {
        walk(child, depth + 1);
      } else if (child.type === 'task') {
        /* Under a lens an open row shows the path to the match, not its other subtasks. */
        if (anyBelow(child, (item) => matchesLens(item, lens))) walk(child, depth + 1);
      } else if (self) {
        /* A matched task keeps its own sessions and links under it. */
        out.push({ node: child, depth: depth + 1, expandable: false, expanded: false, context: false });
      }
    }
  };
  for (const root of roots) walk(root, 0);
  return out;
}

export interface QueuePlace {
  /** Counted from one. Zero when the task is not in the queue. */
  position: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/** Where a task stands in the queue, and its neighbours. The walk wraps round. */
export function queuePlace(queue: readonly string[], taskId: string | null): QueuePlace {
  const total = queue.length;
  const at = taskId === null ? -1 : queue.indexOf(taskId);
  if (total === 0) return { position: 0, total, previous: null, next: null };
  if (at < 0) return { position: 0, total, previous: queue[total - 1] ?? null, next: queue[0] ?? null };
  if (total === 1) return { position: 1, total, previous: null, next: null };
  return {
    position: at + 1,
    total,
    previous: queue[(at - 1 + total) % total] ?? null,
    next: queue[(at + 1) % total] ?? null,
  };
}

/** "1 of 3 criteria met", or null when the task sets none or all are met. */
export function criteriaShortfall(acceptance: { total: number; completed: number }): string | null {
  if (acceptance.total <= 0 || acceptance.completed >= acceptance.total) return null;
  return `${acceptance.completed} of ${acceptance.total} criteria met`;
}

/** The words of the queue's header. */
export function queueWords(place: QueuePlace): string {
  if (place.total === 0) return 'Nothing needs you';
  const tail = place.total === 1 ? 'needs you' : 'need you';
  return place.position > 0 ? `${place.position} of ${place.total} ${tail}` : `${place.total} ${tail}`;
}
