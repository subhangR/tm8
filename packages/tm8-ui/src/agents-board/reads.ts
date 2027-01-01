/**
 * THE BOARD'S READS, SHARED AND KEPT FRESH. As Observe's (`observability/reads.ts`): one set for a Space, the last answer on
 * screen while the next one is on its way, a new one every minute, and none while the tab is hidden. Besides that they
 * are asked again soon after something moved, so a card does not wait for the minute.
 *
 * In a busy Space something moves all the time, and every open page hears it. So for what moved nobody asks twice within
 * fifteen seconds, whoever asked last, and nobody asks while an answer is on its way.
 */
import { useCallback, useEffect } from 'react';
import { sharedRead, type SharedRead } from '../data/shared-read';
import { useLive, type Live } from '../observability/reads';
import { createCoalescedTrigger } from '../views/event-refresh';
import type { WorkBoardPort } from './port';

/** Asked again this long after something moved, together with what else moves meanwhile. */
export const AFTER_MOVE_MS = 1_500;
/** The least time between two reads. For as long an answer is as good as a new one. */
export const AT_MOST_EVERY_MS = 15_000;

/** A read that knows when the server was asked last, and when that one is answered. */
interface WorkRead<I, T> extends SharedRead<I, T> { readonly last: { at: number; answered: Promise<unknown> } }
function workRead<I, T>(ask: (input: I) => Promise<T>, keyOf: (input: I) => string): WorkRead<I, T> {
  const last: WorkRead<I, T>['last'] = { at: -Infinity, answered: Promise.resolve() };
  const read = sharedRead((input: I) => { last.at = Date.now(); return ask(input); }, keyOf, { freshForMs: AT_MOST_EVERY_MS });
  const call = (input: I): Promise<T> => { const answer = read(input); last.answered = answer.catch(() => undefined); return answer; };
  return Object.assign(call, read, { last });
}

export function workReads(port: WorkBoardPort, spaceId: string) {
  const one = <T>(ask: () => Promise<T>) => workRead<null, T>(ask, () => '');
  return {
    board: one(() => port.board(spaceId)), pullRequests: one(() => port.pullRequests(spaceId)), onMoved: port.onMoved,
    doing: one(() => port.doing(spaceId)), inside: workRead((sessionId: string) => port.inside(spaceId, sessionId), (id) => id), onStep: port.onStep,
    launched: one(() => port.launched(spaceId)), onTalk: port.onTalk,
    said: workRead((keys: Parameters<WorkBoardPort['said']>[1]) => port.said(spaceId, keys), (keys) => keys.join()),
    find: (words: string) => port.find(spaceId, words),
  };
}
export type WorkReads = ReturnType<typeof workReads>;

export const pullRequestRead = (port: WorkBoardPort) => workRead((id: string) => port.pullRequest(id), (id) => id);

export interface WorkLive<T> extends Live<T> {
  /** Asks at once, whatever was asked last: this person has just changed something. */
  readAgain(): void;
}
export function useWork<I, T>(read: WorkRead<I, T>, input: I, onMoved: WorkBoardPort['onMoved']): WorkLive<T> {
  const live = useLive(read, input);
  const { retry } = live;
  const readAgain = useCallback(() => { read.forget(input); retry(); }, [read, input, retry]);
  useEffect(() => {
    let closed = false;
    const early = () => read.last.at + AT_MOST_EVERY_MS - Date.now();
    const again = createCoalescedTrigger({ quietMs: AFTER_MOVE_MS, maxWaitMs: AFTER_MOVE_MS, run: async () => {
      // What is on its way may be from before the move, so it is shown first and then asked for anew. Somebody else may
      // have asked meanwhile, and then it is their fifteen seconds.
      do {
        await read.last.answered;
        if (early() > 0) await new Promise((done) => setTimeout(done, early()));
      } while (!closed && early() > 0);
      if (!closed) readAgain();
    } });
    const stop = onMoved(again.note);
    return () => { closed = true; stop(); again.dispose(); };
  }, [read, onMoved, readAgain]);
  return { ...live, readAgain };
}
