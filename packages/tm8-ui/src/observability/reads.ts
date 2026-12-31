/**
 * OBSERVE'S READS, SHARED AND KEPT FRESH.
 *
 * The list of pages, the head of a page and its panels all read the same few answers, and the list is on screen beside
 * every page. So one set of readers is made for a Space (`observeReads`), each of them a `sharedRead`: whoever asks
 * within a few seconds of the last answer gets that answer, and coming back to a page draws what it showed last while
 * the new numbers are on their way.
 *
 * `useLive` keeps one of them current while somebody is looking: it asks again every minute, stops while the tab is
 * hidden, and asks at once when it is seen again.
 */
import { useCallback, useEffect, useState } from 'react';
import { TELEMETRY_SESSIONS_LIMIT_MAX, type SpaceId } from '@tm8/contract';
import { sharedRead, type SharedRead } from '../data/shared-read';
import type { TelemetryPort } from './port';

const DAY = 86_400_000;
/** How long an answer is as good as a new one. Shorter than any page's own rhythm. */
const FRESH_MS = 20_000;
export const EVERY_MINUTE = 60_000;
/** For an answer that is long to make and slow to change: every session of a week, every restart of it. */
export const FIVE_MINUTES = 300_000;
/** A page about spending or refusals looks two weeks back, so a weekly pattern shows twice. */
const TWO_WEEKS = 14;

export function observeReads(port: TelemetryPort, spaceId: SpaceId) {
  const back = (days: number) => ({ from: new Date(Date.now() - days * DAY).toISOString() });
  const one = <T>(read: () => Promise<T>) => sharedRead<null, T>(read, () => '', { freshForMs: FRESH_MS });
  return {
    overview: one(() => port.overview({ spaceId })),
    sessions: one(() => port.sessions({ spaceId, limit: TELEMETRY_SESSIONS_LIMIT_MAX })),
    /** The one answer that does not say when it was given, so that is noted here: an old one has to say so. */
    session: sharedRead(async (id: string) => ({ ...(await port.session(id)), readAt: new Date().toISOString() }), (id) => id, { freshForMs: FRESH_MS }),
    usage: one(() => port.usage({ spaceId, ...back(TWO_WEEKS) })),
    /** How many days back: one for the curves, seven for the restarts. */
    server: sharedRead((days: number) => port.server(back(days)), String, { freshForMs: FRESH_MS }),
    delivery: one(() => port.delivery({ spaceId })),
    security: one(() => port.security({ spaceId, ...back(TWO_WEEKS) })),
    alerts: one(() => port.alerts({ spaceId })),
  };
}
export type ObserveReads = ReturnType<typeof observeReads>;

/**
 * Why a read brought nothing. `refused`: the server says this person may not see it, and will say so again. `unserved`:
 * this server is too old to have the read. `failed`: it did not work this time.
 */
export interface ReadFailure { kind: 'refused' | 'unserved' | 'failed'; text: string }

export function failureOf(error: unknown): ReadFailure {
  const code = (error as { code?: unknown } | null)?.code;
  const text = error instanceof Error ? error.message : String(error);
  return { kind: code === 'forbidden' ? 'refused' : code === 'not_implemented' || code === 'not_found' ? 'unserved' : 'failed', text };
}

export interface Live<T> {
  /** The newest answer. Null until the first one, and after a refusal. */
  data: T | null;
  /** An answer has come since this was opened. Before that, `data` is the last one anybody got, and may be hours old. */
  answered: boolean;
  /** Set when the newest read failed. `data` is then the answer before it. */
  failure: ReadFailure | null;
  retry(): void;
}

export function useLive<I, T>(read: SharedRead<I, T>, input: I, everyMs = EVERY_MINUTE): Live<T> {
  const [held, setHeld] = useState<{ read: SharedRead<I, T>; input: I; data: T | null; answered: boolean; failure: ReadFailure | null } | null>(null);
  const [asked, setAsked] = useState(0);
  // An answer to another question is never shown for this one, not even for the frame before the effect runs.
  const mine = held && held.read === read && held.input === input ? held : null;

  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    const once = () => {
      read(input).then(
        (data) => { if (!over) setHeld({ read, input, data, answered: true, failure: null }); },
        (error: unknown) => {
          if (over) return;
          const failure = failureOf(error);
          // A refusal is about the person, not the moment. Asking again every minute would not change it.
          if (failure.kind !== 'failed') stop();
          setHeld((was) => {
            const same = was?.read === read && was.input === input ? was : null;
            return { read, input, failure, answered: same?.answered ?? false, data: failure.kind === 'refused' ? null : same ? same.data : read.peek(input) };
          });
        },
      );
    };
    const start = () => { once(); timer ??= setInterval(once, everyMs); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') stop(); else start(); };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { over = true; stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [read, input, everyMs, asked]);

  return {
    data: mine ? mine.data : read.peek(input),
    answered: mine?.answered ?? false,
    failure: mine?.failure ?? null,
    retry: useCallback(() => setAsked((n) => n + 1), []),
  };
}
