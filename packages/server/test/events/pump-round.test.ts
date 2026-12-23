/**
 * What the event pump says about itself: how long an event can have waited to be sent. Kept with every sample (467).
 */
import { afterEach, expect, it, vi } from 'vitest';

import { createDurableEventPump } from '../../src/events/index.js';

afterEach(() => { vi.restoreAllMocks(); });

it('counts the pause before a round and the round itself, and says so when a connection fails', async () => {
  let now = 1_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let fails = false;
  const rounds: number[] = [];
  const pump = createDurableEventPump({
    registry: { sinks: () => [{ id: 'phone', isOpen: true, identity: {} }], spacesFor: () => ['space'] } as never,
    publisher: {} as never,
    log: { since: async () => {
      now += 700;
      if (fails) throw new Error('the database is away');
      return { items: [], nextCursor: '5' };
    } } as never,
    claimsFor: async () => ({}),
    intervalMs: 1_000,
    onRound: (longestWaitMs) => rounds.push(longestWaitMs),
  });
  pump.seed('phone', 'space', 5);
  await pump.tick();
  fails = true;
  await pump.tick();
  expect(rounds).toEqual([1_700, 1_700]);
});
