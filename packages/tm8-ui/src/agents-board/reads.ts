/**
 * THE BOARD'S READS, SHARED AND KEPT FRESH. As Observe's (`observability/reads.ts`): one set for a Space, the last answer on
 * screen while the next one is on its way, a new one every minute, and none while the tab is hidden. Besides that they
 * are asked again soon after something moved, so a card does not wait for the minute.
 */
import { useEffect } from 'react';
import { sharedRead, type SharedRead } from '../data/shared-read';
import { useLive, type Live } from '../observability/reads';
import { createCoalescedTrigger } from '../views/event-refresh';
import type { WorkBoardPort } from './port';

/** How long an answer is as good as a new one. */
const FRESH_MS = 15_000;
/** Asked again this long after the last thing that moved, and in a busy Space at most this often. */
export const AFTER_QUIET_MS = 1_500;
export const AT_MOST_EVERY_MS = 15_000;

export function workReads(port: WorkBoardPort, spaceId: string) {
  const one = <T>(read: () => Promise<T>) => sharedRead<null, T>(read, () => '', { freshForMs: FRESH_MS });
  return { board: one(() => port.board(spaceId)), pullRequests: one(() => port.pullRequests(spaceId)), onMoved: port.onMoved };
}
export type WorkReads = ReturnType<typeof workReads>;

export const pullRequestRead = (port: WorkBoardPort) => sharedRead((id: string) => port.pullRequest(id), (id) => id, { freshForMs: FRESH_MS });

export function useWork<I, T>(read: SharedRead<I, T>, input: I, onMoved: WorkBoardPort['onMoved']): Live<T> {
  const live = useLive(read, input);
  const { retry } = live;
  useEffect(() => {
    const again = createCoalescedTrigger({ quietMs: AFTER_QUIET_MS, maxWaitMs: AT_MOST_EVERY_MS, run: () => { read.forget(input); retry(); } });
    const stop = onMoved(again.note);
    return () => { stop(); again.dispose(); };
  }, [read, input, onMoved, retry]);
  return live;
}
