// @vitest-environment jsdom
/** An answer is for what the person read: the rows as they stood when it was begun, and only if they stood long enough. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionRequest } from '@tm8/contract';
import { req } from './fake-attention-seam.test-support';
import { READ_MS, useRead, type ReadOptions } from './use-read';

const a = req({ id: 'a', entityId: 'task-1' });
const b = req({ id: 'b', entityId: 'task-1' });
/** The same request in other words. */
const changed = (row: AttentionRequest, version: number): AttentionRequest => ({ ...row, version, reason: `${row.reason} ${version}` });

function mount(rows: readonly AttentionRequest[], options?: ReadOptions) {
  const hook = renderHook((props: { rows: readonly AttentionRequest[]; options?: ReadOptions }) => useRead(props.rows, props.options), { initialProps: { rows, options } });
  const named = (from: readonly AttentionRequest[]) => from.map(({ id, version }) => `${id}@${version}`);
  return {
    show: (next: readonly AttentionRequest[], over?: ReadOptions) => hook.rerender({ rows: next, options: { ...options, ...over } }),
    pass: (ms: number) => act(() => { vi.advanceTimersByTime(ms); }),
    begin: (written?: boolean) => act(() => hook.result.current.begin(written)),
    end: () => act(() => hook.result.current.end()),
    read: () => named(hook.result.current.read()),
    send: () => named(hook.result.current.send()),
    changed: () => named(hook.result.current.changed),
    late: () => hook.result.current.late,
  };
}

describe('what the person had in front of them', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('is the list as it stood when the answer was begun, not when it is sent', () => {
    const screen = mount([a]);
    screen.begin();
    screen.show([changed(a, 2), b]);
    screen.pass(READ_MS);
    expect(screen.read()).toEqual(['a@1']);
    expect([screen.late(), screen.changed()]).toEqual([2, ['a@1']]);
    // A second touch does not begin it anew.
    screen.begin();
    expect(screen.read()).toEqual(['a@1']);
    screen.end();
    expect([screen.late(), screen.changed()]).toEqual([0, []]);
    expect(screen.read()).toEqual(['a@2', 'b@1']);
  });

  it('is what stands there now when it still reads the same: its points moved, nobody answers those', () => {
    const screen = mount([a]);
    screen.begin();
    screen.show([{ ...a, version: 2, points: 90 }]);
    expect([screen.read(), screen.late(), screen.changed()]).toEqual([['a@2'], 0, []]);
  });

  it('leaves out what came up or changed under the finger', () => {
    const screen = mount([a]);
    screen.show([changed(a, 2), b]);
    screen.pass(READ_MS - 1);
    expect(screen.read()).toEqual(['a@1']);
    // Two changes in a moment: still the last words that stood long enough.
    screen.show([changed(a, 3), b]);
    screen.pass(READ_MS - 1);
    expect(screen.read()).toEqual(['a@1', 'b@1']);
    screen.pass(1);
    expect(screen.read()).toEqual(['a@3', 'b@1']);
  });

  it('takes the first list for read, also when it came late, and not one that comes up after everything was answered', () => {
    const screen = mount([]);
    screen.show([a]);
    expect(screen.send()).toEqual(['a@1']);
    screen.show([]);
    screen.show([b]);
    expect(screen.read()).toEqual([]);
    screen.pass(READ_MS);
    expect(screen.read()).toEqual(['b@1']);
  });

  it('does not take the next one for read that takes the place of what was answered: a second press is not for it', () => {
    const screen = mount([b], { cameByItself: true });
    screen.begin();
    expect(screen.read()).toEqual([]);
    expect(screen.late()).toBe(0);
    screen.pass(READ_MS);
    // Touched too early, it is begun by the next touch.
    screen.begin();
    screen.show([changed(b, 2)]);
    expect(screen.read()).toEqual(['b@1']);
    expect(screen.late()).toBe(1);
  });

  it('sends nothing while what was pressed is new in its place, also not what was begun for it before', () => {
    const screen = mount([b], { cameByItself: true, begun: [b], place: 'under a' });
    expect([screen.read(), screen.send()]).toEqual([['b@1'], []]);
    screen.pass(READ_MS);
    expect(screen.send()).toEqual(['b@1']);
    screen.show([b], { place: 'first' });
    expect([screen.read(), screen.send()]).toEqual([['b@1'], []]);
    screen.pass(READ_MS - 1);
    expect(screen.send()).toEqual([]);
    screen.pass(1);
    expect(screen.send()).toEqual(['b@1']);
  });

  it('takes a question for read when the person writes to it, however short it stands, and never words that just replaced those', () => {
    const screen = mount([b], { cameByItself: true });
    screen.begin(true);
    screen.show([changed(b, 2)]);
    expect(screen.read()).toEqual(['b@1']);
    screen.end();
    screen.pass(READ_MS);
    screen.show([changed(b, 3)]);
    screen.begin(true);
    expect(screen.read()).toEqual(['b@2']);
    expect(screen.late()).toBe(1);
  });

  it('goes on with an answer that was begun before, for the words it was begun for', () => {
    const screen = mount([changed(a, 2)], { begun: [a] });
    expect([screen.read(), screen.changed()]).toEqual([['a@1'], ['a@1']]);
    expect(screen.late()).toBe(1);
  });
});
