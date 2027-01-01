// @vitest-environment jsdom
/** The short lists ask again only for their own kind, and never often. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShellFrameContext, type ShellFrameValue } from './context';
import { AT_MOST_EVERY_MS, useRecentOf } from './useRecentOf';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('reads once, then at most every fifteen seconds and only when its kind changed', async () => {
  const query = vi.fn(async () => ({ page: { items: [] } }));
  let say: (event: unknown) => void = () => undefined;
  const gate = { data: { spaceId: 's', seam: { query, onEvent: (cb: typeof say) => { say = cb; return () => undefined; } } } };
  const Reader = () => { useRecentOf('task', 5); return null; };
  render(<ShellFrameContext.Provider value={{ gate } as unknown as ShellFrameValue}><Reader /></ShellFrameContext.Provider>);
  expect(query).toHaveBeenCalledTimes(1);
  const upsert = (kind: string) => say({ type: 'entity.upsert', entity: { kind } });
  await act(async () => { upsert('chat'); say({ type: 'session.talk_changed' }); await vi.advanceTimersByTimeAsync(60_000); });
  expect(query).toHaveBeenCalledTimes(1);
  await act(async () => { upsert('task'); await vi.advanceTimersByTimeAsync(2_000); });
  expect(query).toHaveBeenCalledTimes(2);
  await act(async () => { for (let i = 0; i < 20; i += 1) upsert('task'); await vi.advanceTimersByTimeAsync(AT_MOST_EVERY_MS - 1); });
  expect(query).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(query).toHaveBeenCalledTimes(3);
});
