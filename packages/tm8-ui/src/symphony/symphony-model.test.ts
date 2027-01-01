/** WHERE A TASK STANDS, WHAT LIFTS A TREE, AND THE ORDER OF A TASK'S PAGE. */
import { describe, expect, it } from 'vitest';
import type { AttentionRequest, BoardSession, EntityId, EntitySummary, MessageView } from '@tm8/contract';
import { asksOf, symphonyTasks, momentsOf, outputsOf, sessionOf, sessionsInOrder, standing, treeOf } from './symphony-model';

const id = (n: number) => `019f98a0-0000-7000-8000-${String(n).padStart(12, '0')}` as EntityId;
const task = (n: number, some: { parent?: number; status?: string; at?: string } = {}) => ({
  id: id(n), kind: 'task', title: `Task ${n}`, parentId: some.parent ? id(some.parent) : null, deletedAt: null,
  activityAt: some.at ?? `2026-12-30T10:00:${String(n).padStart(2, '0')}.000Z`, createdAt: `2026-12-30T10:00:${String(n).padStart(2, '0')}.000Z`,
  state: { kind: 'task', status: some.status ?? 'open' },
}) as unknown as EntitySummary;
const session = (n: number, on: number, some: Partial<BoardSession> = {}) => ({
  id: id(n), task: { id: id(on), title: '', status: 'working' }, teammate: { id: id(900), title: 'Dev' }, status: 'running', outcome: 'open',
  startedAt: '2026-12-30T10:00:00.000Z', endedAt: null, ...some,
}) as unknown as BoardSession;
const ask = (some: Partial<AttentionRequest>) => ({ id: 'r', status: 'open', level: 'normal', actionType: 'decide', entityId: id(1), ...some }) as unknown as AttentionRequest;

describe('where a task stands', () => {
  it.each([
    ['open', null, false, 'resting', 'Not started'],
    ['working', session(50, 1), false, 'working', 'Working'],
    ['working', session(50, 1, { status: 'idle' }), false, 'working', 'Quiet'],
    ['working', session(50, 1, { status: 'exited', endedAt: '2026-12-30T11:00:00.000Z' }), false, 'resting', 'Stopped'],
    ['working', session(50, 1, { outcome: 'completed' }), false, 'look', 'Finished'],
    ['working', session(50, 1), true, 'needs', 'Asks you'],
    ['blocked', session(50, 1), false, 'needs', 'Blocked'],
    ['in_review', null, false, 'look', 'Look at it'],
    ['done', session(50, 1), true, 'done', 'Done'],
  ] as const)('%s', (status, s, asks, group, word) => { expect(standing(status, s, asks)).toEqual({ group, word }); });

  it('takes the session that runs before one that is over, whichever started last', () => {
    const over = session(51, 1, { status: 'exited', endedAt: '2026-12-30T12:00:00.000Z', startedAt: '2026-12-30T11:00:00.000Z' });
    expect(sessionOf(id(1), [over, session(50, 1), session(52, 2)])?.id).toBe(id(50));
  });

  it('hears what its session asks, and not a note that wants nothing', () => {
    const own = ask({ id: 'a', entityId: id(60), sourceWorkSessionId: id(50) });
    expect(asksOf([own, ask({ id: 'b', entityId: id(2) }), ask({ id: 'c', level: 'fyi' }), ask({ id: 'd', status: 'resolved' })], id(1), id(50)).map((r) => r.id)).toEqual(['a']);
  });
});

describe('the tree', () => {
  const all = symphonyTasks([task(1, { status: 'working' }), task(2, { parent: 1, status: 'working' }), task(3, { parent: 2, status: 'blocked' }), task(4, { parent: 99 }), task(5, { status: 'done' })],
    [session(50, 1), session(51, 2)], []);
  const tree = treeOf(all);
  it('lifts the whole tree to the most urgent thing inside it', () => {
    expect(tree.roots.needs.map((t) => t.id)).toEqual([id(1)]);
    expect(tree.roots.working).toEqual([]);
    expect(tree.roots.done.map((t) => t.id)).toEqual([id(5)]);
  });
  it('shows a sub-task whose parent is not here as a task of its own', () => { expect(tree.roots.resting.map((t) => t.id)).toEqual([id(4)]); });
  it('hears from the board of a Space the person is not in what its session asks', () => {
    expect(symphonyTasks([task(1, { status: 'working' })], [session(50, 1, { ask: { id: id(80) } } as never)], []).get(id(1))!.group).toBe('needs');
  });
  it('goes through the sessions in the order of the page', () => { expect(sessionsInOrder(tree).map((t) => t.id)).toEqual([id(1), id(2)]); });
  it('does not hang on two tasks that name each other', () => { expect(() => treeOf(symphonyTasks([task(1, { parent: 2 }), task(2, { parent: 1 })], [], []))).not.toThrow(); });
});

describe('the page of a task', () => {
  it('keeps each output once, the last one first, and leaves out what is no output', () => {
    const e = (n: number, kind: string) => ({ ...task(n), kind }) as EntitySummary;
    expect(outputsOf([[e(1, 'doc'), e(2, 'artifact')], [e(1, 'doc'), e(3, 'message'), e(4, 'work_session')]]).map((x) => x.id)).toEqual([id(2), id(1)]);
  });
  it('puts messages, sub-tasks and the session in the order they happened', () => {
    const message = { id: id(70), createdAt: '2026-12-30T10:00:30.000Z', deletedAt: null } as unknown as MessageView;
    const over = session(50, 1, { outcome: 'completed', endedAt: '2026-12-30T11:00:00.000Z' });
    expect(momentsOf([message], [task(40)], over).map((m) => m.type === 'session' ? m.words : m.type)).toEqual(['Dev started', 'message', 'task', 'Dev finished']);
  });
});
