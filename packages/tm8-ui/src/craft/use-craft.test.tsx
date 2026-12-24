// @vitest-environment jsdom
/** WHEN ONE CRAFT IS READ AGAIN: once for one thing that happened, however many events tell of it. */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import type { CraftChange, CraftRead, CraftSource } from './craft-source';
import { useCraft } from './useCraft';

afterEach(cleanup);

const CRAFT = 'craft-1' as EntityId;
const BRIEF = 'brief' as EntityId;

function mount() {
  const read = vi.fn(async (): Promise<CraftRead> => ({
    id: CRAFT, title: 'Shop', version: 1,
    pages: [{ id: BRIEF, kind: 'doc', title: 'Brief', version: read.mock.calls.length, activityAt: '2026-12-22T10:00:00.000Z', position: 1, running: false }],
  }));
  let tell: (change: CraftChange) => void = () => undefined;
  const source = { read, subscribe: (_id: EntityId, _pages: unknown, onChange: typeof tell) => { tell = onChange; return () => undefined; } } as unknown as CraftSource;
  const hook = renderHook(() => useCraft(source, CRAFT, null));
  return { read, hook, tell: (...changes: CraftChange[]) => act(() => changes.forEach(tell)) };
}
const later = () => act(() => new Promise((resolve) => { setTimeout(resolve, 400); }));

it('a page of a product is saved: the page and the craft both say so, and the craft is read once', async () => {
  const { read, hook, tell } = mount();
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  tell({ type: 'page', id: BRIEF, version: 2 }, { type: 'craft' });
  await waitFor(() => expect(hook.result.current.pages[0]!.version).toBe(2));
  await later();
  expect(read).toHaveBeenCalledTimes(2);
  expect([...hook.result.current.updated]).toEqual([BRIEF]);

  tell({ type: 'craft' });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
});

it('a craft that is deleted says so at once, and is not read again', async () => {
  const { read, hook, tell } = mount();
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  tell({ type: 'craft' }, { type: 'deleted', id: CRAFT });
  expect(hook.result.current.state).toBe('deleted');
  await later();
  expect(read).toHaveBeenCalledTimes(1);
  expect(hook.result.current.state).toBe('deleted');
});
