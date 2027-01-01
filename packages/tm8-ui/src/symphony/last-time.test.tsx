// @vitest-environment jsdom
/** What the bar shows before the server has answered, and what becomes of it then. */
import { act, renderHook, waitFor } from '@testing-library/react';
import type { BoardSession, DurableWorkspaceEvent, EntityId, EntitySummary } from '@tm8/contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptStore, ofSpace } from '../data/kept';
import type { Seam } from '../data/seam';
import { useSpaceTasks } from './space-tasks';

const SPACE = 'space-1';
const task = (id: string, over: Partial<EntitySummary> = {}): EntitySummary => ({
  id, spaceId: SPACE, kind: 'task', title: id, parentId: null, version: 1, activityAt: '2027-01-02T09:00:00Z', createdAt: '2027-01-01T09:00:00Z', deletedAt: null,
  state: { kind: 'task', status: 'working' }, counters: {}, ...over,
}) as unknown as EntitySummary;
const session = (id: string, on: string): BoardSession => ({ id, task: { id: on, title: on }, status: 'running', outcome: 'open', startedAt: '2027-01-02T09:00:00Z', endedAt: null, teammate: { id: 'mate', title: 'Worker' } }) as unknown as BoardSession;

function server() {
  const listeners = new Set<(event: DurableWorkspaceEvent) => void>();
  const answers: ((rows: EntitySummary[] | Error) => void)[] = [];
  const query = vi.fn(() => new Promise((yes, no) => { answers.push((rows) => (rows instanceof Error ? no(rows) : yes({ page: { items: rows, nextCursor: null } }))); }));
  const seam = { query, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => { listeners.add(cb); return () => listeners.delete(cb); }, commands: {} } as unknown as Seam;
  const tell = (event: object) => act(() => { for (const cb of listeners) cb({ spaceId: SPACE, ...event } as unknown as DurableWorkspaceEvent); });
  return { seam, query, answer: (rows: EntitySummary[] | Error) => act(async () => { answers.shift()!(rows); await Promise.resolve(); }), tell };
}
let kept: KeptStore;
const open = (seam: Seam, sessions: readonly BoardSession[] | null, asks: readonly [] | null) =>
  renderHook((now: { sessions: readonly BoardSession[] | null; asks: readonly [] | null }) => useSpaceTasks(seam, SPACE, now.sessions, now.asks, 'local', { here: true, kept }), { initialProps: { sessions, asks } });

beforeEach(() => { kept = new KeptStore('local:me', null, 'b1'); });

describe('the tasks of last time', () => {
  beforeEach(() => kept.put(ofSpace(SPACE, 'symphony'), { rows: [task('a'), task('gone')], sessions: [session('s', 'a')], asks: [] }));

  it('are there at once, where they stood, and nothing among them is said to run', () => {
    const { seam } = server();
    const { result } = open(seam, null, null);
    expect(result.current.ready).toBe(true);
    expect(result.current.asOf).toEqual(expect.any(Number));
    expect(result.current.tree.roots.working.map((one) => one.id)).toEqual(['a']);
    const a = result.current.tasks.get('a' as EntityId)!;
    expect(a).toMatchObject({ was: true, word: 'Working, when last read' });
  });

  it('give way to the new ones as soon as all of it is read, and what is gone is gone', async () => {
    const { seam, answer } = server();
    const { result, rerender } = open(seam, null, null);
    await answer([task('a'), task('b')]);
    /* Who works is not known yet, so this is not the whole of now. */
    expect(result.current.asOf).not.toBeNull();
    expect([...result.current.tasks.keys()]).toEqual(['a', 'b']);
    rerender({ sessions: [], asks: [] });
    expect(result.current.asOf).toBeNull();
    expect(result.current.tasks.get('a' as EntityId)).not.toHaveProperty('was');
    expect(kept.peek<{ rows: EntitySummary[] }>(ofSpace(SPACE, 'symphony'))!.data.rows.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('stay when the new ones cannot be read, and say so', async () => {
    const { seam, answer } = server();
    const { result } = open(seam, [], []);
    await answer(new Error('503'));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.asOf).not.toBeNull();
    expect(result.current.tasks.size).toBe(2);
  });
});

describe('the tasks of now', () => {
  it('follow the events without a read for each, newer over older and never the other way round', async () => {
    const { seam, query, answer, tell } = server();
    const { result } = open(seam, [], []);
    expect(result.current.ready).toBe(false);
    await answer([task('a', { version: 3, title: 'three' })]);
    tell({ type: 'entity.upsert', entity: task('a', { version: 4, title: 'four' }) });
    tell({ type: 'entity.upsert', entity: task('a', { version: 2, title: 'two' }) });
    tell({ type: 'entity.upsert', entity: task('new') });
    await waitFor(() => expect(result.current.tasks.get('a' as EntityId)!.title).toBe('four'));
    expect(result.current.tasks.has('new' as EntityId)).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
    tell({ type: 'entity.deleted', entity: { id: 'new', kind: 'task' } });
    expect(result.current.tasks.has('new' as EntityId)).toBe(false);
  });

  it('what is not in a new list is not kept from an old one', async () => {
    const { seam, answer } = server();
    const { result } = open(seam, [], []);
    await answer([task('a'), task('b')]);
    void act(() => { void result.current.load(); });
    await answer([task('a')]);
    await waitFor(() => expect([...result.current.tasks.keys()]).toEqual(['a']));
  });

  it('asks for the sub-tasks of many rows in one read', async () => {
    const { seam, query, answer } = server();
    const { result } = open(seam, [], []);
    await answer([task('a'), task('b')]);
    act(() => { void result.current.more('a' as EntityId); void result.current.more('b' as EntityId); });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ filters: { parentIn: ['a', 'b'] } }));
  });
});
