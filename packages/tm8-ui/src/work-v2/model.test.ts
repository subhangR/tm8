import { describe, expect, it } from 'vitest';
import {
  buildWorkTree,
  criteriaShortfall,
  matchesLens,
  queuePlace,
  queueWords,
  stateOfTask,
  visibleRows,
  type AskFact,
  type SessionFact,
  type TaskFact,
  type WorkInput,
  type WorkState,
} from './model';

const task = (id: string, over: Partial<TaskFact> = {}): TaskFact => ({
  id,
  title: `Task ${id}`,
  parentId: null,
  status: 'open',
  blocked: false,
  acceptance: { total: 0, completed: 0 },
  ...over,
});

const session = (id: string, taskIds: string[], state: WorkState, over: Partial<SessionFact> = {}): SessionFact => ({
  id,
  title: `Session ${id}`,
  taskIds,
  state,
  word: state,
  line: null,
  teammate: null,
  branch: null,
  ...over,
});

const ask = (id: string, taskId: string, review = false): AskFact => ({
  id,
  taskId,
  reason: review ? 'The change is ready to look at' : 'Which of the two should I keep?',
  review,
  sessionId: null,
});

const input = (over: Partial<WorkInput>): WorkInput => ({ tasks: [], sessions: [], asks: [], links: [], ...over });

describe('work v2: where a task stands', () => {
  it('a finished task is resolved whatever else is true', () => {
    const done = task('a', { status: 'done' });
    expect(stateOfTask(done, [session('s', ['a'], 'working')], [ask('q', 'a')]).state).toBe('resolved');
    expect(stateOfTask(task('a', { status: 'cancelled' }), [], []).state).toBe('resolved');
  });

  it('a question wins over a review, and both win over running work', () => {
    const running = [session('s', ['a'], 'working')];
    expect(stateOfTask(task('a'), running, [ask('r', 'a', true), ask('q', 'a')])).toEqual({
      state: 'needs_input',
      line: 'Which of the two should I keep?',
    });
    expect(stateOfTask(task('a'), running, [ask('r', 'a', true)]).state).toBe('review');
    expect(stateOfTask(task('a', { status: 'in_review' }), running, []).state).toBe('review');
  });

  it('a session waiting on the person makes its task need input', () => {
    const waiting = session('s', ['a'], 'needs_input', { line: 'Approve the plan?' });
    expect(stateOfTask(task('a'), [waiting], [])).toEqual({ state: 'needs_input', line: 'Approve the plan?' });
  });

  it('an interrupted session counts only when nothing else is running', () => {
    const stopped = session('s1', ['a'], 'interrupted');
    expect(stateOfTask(task('a'), [stopped], []).state).toBe('interrupted');
    expect(stateOfTask(task('a'), [stopped, session('s2', ['a'], 'working')], []).state).toBe('working');
  });

  it('blocked is said before working, and a pulled task with no session is idle', () => {
    expect(stateOfTask(task('a', { blocked: true }), [session('s', ['a'], 'working')], []).state).toBe('blocked');
    expect(stateOfTask(task('a'), [session('s', ['a'], 'starting')], []).state).toBe('starting');
    expect(stateOfTask(task('a', { status: 'pulled' }), [], []).state).toBe('idle');
    expect(stateOfTask(task('a'), [], []).state).toBe('todo');
  });
});

describe('work v2: one nested tree', () => {
  const tree = buildWorkTree(input({
    tasks: [
      task('root'),
      task('child', { parentId: 'root' }),
      task('grand', { parentId: 'child' }),
      task('calm'),
      task('old', { status: 'done' }),
      task('orphan', { parentId: 'not-loaded' }),
    ],
    sessions: [session('s1', ['grand'], 'working', { line: 'Running the tests' }), session('s2', ['calm'], 'idle')],
    asks: [ask('q1', 'grand')],
    links: [{ id: 'pr1', taskId: 'child', kind: 'pull_request', title: 'Fix the importer', note: 'open' }],
  }));

  it('nests tasks under their parents, then sessions and links under their task', () => {
    const root = tree.taskNode.get('root')!;
    expect(root.children.map((node) => node.id)).toEqual(['child']);
    const child = root.children[0]!;
    expect(child.children.map((node) => `${node.type}:${node.id}`)).toEqual(['task:grand', 'link:pr1']);
    expect(child.children[0]!.children.map((node) => `${node.type}:${node.id}`)).toEqual(['session:s1']);
  });

  it('a task whose parent is not loaded is still shown, as a root', () => {
    expect(tree.active.map((node) => node.id)).toContain('orphan');
  });

  it('folds by what the root holds: Important when anything below needs the person', () => {
    expect(tree.important.map((node) => node.id)).toEqual(['root']);
    expect(tree.active.map((node) => node.id)).toEqual(['calm', 'orphan']);
    expect(tree.resolved.map((node) => node.id)).toEqual(['old']);
  });

  it('counts and queues the tasks that need the person, in page order', () => {
    expect(tree.queue).toEqual(['grand']);
    expect(tree.counts).toMatchObject({ needs_input: 1, review: 0 });
  });

  it('a session gets a second line only while it is live', () => {
    expect(tree.byKey.get('grand/s1')!.line).toBe('Running the tests');
    expect(tree.byKey.get('calm/s2')!.line).toBeNull();
  });

  it('does not loop on a cycle of parents', () => {
    const cyclic = buildWorkTree(input({ tasks: [task('a', { parentId: 'b' }), task('b', { parentId: 'a' })] }));
    const all = [...cyclic.important, ...cyclic.active, ...cyclic.resolved];
    expect(all.length).toBeGreaterThan(0);
    expect(cyclic.taskNode.size).toBe(2);
  });
});

describe('work v2: lenses and rows', () => {
  const tree = buildWorkTree(input({
    tasks: [task('root'), task('quiet', { parentId: 'root' }), task('asks', { parentId: 'root' })],
    asks: [ask('q', 'asks')],
  }));

  it('with no lens, a row opens by default only on the way to something live or waiting', () => {
    const rows = visibleRows(tree.important, 'all', new Map());
    expect(rows.map((row) => [row.node.id, row.depth, row.expanded])).toEqual([
      ['root', 0, true],
      ['quiet', 1, false],
      ['asks', 1, false],
    ]);
  });

  it('a lens keeps the ancestors of a match as context and drops the rest', () => {
    const rows = visibleRows(tree.important, 'needs_input', new Map());
    expect(rows.map((row) => [row.node.id, row.context])).toEqual([['root', true], ['asks', false]]);
    expect(visibleRows(tree.important, 'review', new Map())).toEqual([]);
  });

  it('a closed row hides what is under it', () => {
    const rows = visibleRows(tree.important, 'all', new Map([['root', false]]));
    expect(rows.map((row) => row.node.id)).toEqual(['root']);
  });

  it('a matched task keeps its own sessions under it, and the count is the rows the lens picks', () => {
    const live = buildWorkTree(input({
      tasks: [task('root'), task('busy', { parentId: 'root' }), task('quiet', { parentId: 'root' })],
      sessions: [session('s1', ['busy'], 'working'), session('alone', [], 'working'), session('dead', [], 'interrupted')],
    }));
    const rows = visibleRows([...live.important, ...live.active], 'working', new Map());
    expect(rows.map((row) => `${row.node.type}:${row.node.id}`)).toEqual(['task:root', 'task:busy', 'session:s1', 'session:alone']);
    expect(live.counts.working).toBe(2);
    /* A session on no task that stopped is not the person's to answer. */
    expect(live.important).toEqual([]);
    expect(live.counts.needs_input).toBe(0);
    expect(live.queue).toEqual([]);
  });

  it('interrupted work is found under Needs input, and links match no lens', () => {
    const base = tree.taskNode.get('quiet')!;
    expect(matchesLens({ ...base, state: 'interrupted' }, 'needs_input')).toBe(true);
    expect(matchesLens({ ...base, state: 'starting' }, 'working')).toBe(true);
    expect(matchesLens({ ...base, type: 'link' }, 'working')).toBe(false);
  });
});

describe('work v2: the queue and the completion rule', () => {
  it('walks round the queue and says where you are', () => {
    const queue = ['a', 'b', 'c'];
    expect(queuePlace(queue, 'a')).toEqual({ position: 1, total: 3, previous: 'c', next: 'b' });
    expect(queuePlace(queue, 'c')).toEqual({ position: 3, total: 3, previous: 'b', next: 'a' });
    expect(queueWords(queuePlace(queue, 'b'))).toBe('2 of 3 need you');
  });

  it('outside the queue, next is its first and previous its last', () => {
    expect(queuePlace(['a', 'b'], null)).toEqual({ position: 0, total: 2, previous: 'b', next: 'a' });
    expect(queueWords(queuePlace(['a', 'b'], 'z'))).toBe('2 need you');
  });

  it('a queue of one has nowhere to go, and an empty one says so', () => {
    expect(queuePlace(['a'], 'a')).toEqual({ position: 1, total: 1, previous: null, next: null });
    expect(queueWords(queuePlace(['a'], 'a'))).toBe('1 of 1 needs you');
    expect(queueWords(queuePlace([], null))).toBe('Nothing needs you');
  });

  it('names the criteria still open, and nothing when all are met or none are set', () => {
    expect(criteriaShortfall({ total: 3, completed: 1 })).toBe('1 of 3 criteria met');
    expect(criteriaShortfall({ total: 3, completed: 3 })).toBeNull();
    expect(criteriaShortfall({ total: 0, completed: 0 })).toBeNull();
  });
});
