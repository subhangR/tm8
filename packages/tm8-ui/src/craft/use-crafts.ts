/**
 * THE CRAFTS OF A SPACE, KEPT CURRENT, for its home and for the switcher in the bar. What was read last is there at once, and
 * the next answer takes its place. An agent that fills a craft tells of many changes in a second: they lead to one read, and
 * never to two at a time.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createCoalescedTrigger, EVENT_REFRESH_MAX_WAIT_MS, EVENT_REFRESH_QUIET_MS, type CoalescedTrigger } from '../views/event-refresh';
import type { CraftCard, CraftsSource } from './crafts-source';

export interface Crafts {
  /** Null until they were read once. */
  cards: readonly CraftCard[] | null;
  /** The newest read brought nothing. `cards` are then what was there before it. */
  failed: boolean;
  /** Draws a change before the node has it. */
  change(to: (cards: readonly CraftCard[]) => readonly CraftCard[]): void;
  /** Reads them now. */
  refresh(): Promise<void>;
  /** Something happened that may have changed them: they are read soon, once for whatever else happens meanwhile. */
  note(): void;
}

interface Held { source: CraftsSource; cards: readonly CraftCard[] | null; failed: boolean }

export function useCrafts(source: CraftsSource): Crafts {
  const [held, hold] = useState<Held>(() => ({ source, cards: source.last(), failed: false }));
  /* In another Space not one frame shows the crafts of the one before. */
  const mine = held.source === source ? held : { source, cards: source.last(), failed: false };
  const here = useRef(source);
  here.current = source;
  const changes = useRef<CoalescedTrigger | null>(null);

  const refresh = useCallback(async () => {
    const cards = await source.list().catch(() => null);
    if (here.current !== source) return;
    hold((was) => (cards ? { source, cards, failed: false } : { source, cards: was.source === source ? was.cards : null, failed: true }));
  }, [source]);

  useEffect(() => {
    const first = refresh();
    const trigger = createCoalescedTrigger({ quietMs: EVENT_REFRESH_QUIET_MS, maxWaitMs: EVENT_REFRESH_MAX_WAIT_MS, run: () => first.then(refresh) });
    changes.current = trigger;
    const unsubscribe = source.subscribe(() => trigger.note());
    return () => {
      trigger.dispose();
      unsubscribe();
    };
  }, [source, refresh]);

  return {
    cards: mine.cards,
    failed: mine.failed,
    change: useCallback((to) => hold((was) => (was.source === source && was.cards ? { ...was, cards: to(was.cards) } : was)), [source]),
    refresh,
    note: useCallback(() => changes.current?.note(), []),
  };
}
