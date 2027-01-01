/**
 * THE ONE TRANSCRIPT READ, lifted out of `SessionDebugBody` when the Transcript
 * surface became its second consumer.
 *
 * The messages, the walk to older ones and the reading of new ones all live in
 * the shared store (`tail-resource`). This hook watches it for a component:
 *
 *  1. A FAILED POLL NEVER BLANKS A RENDERED TRANSCRIPT. Once a page has landed,
 *     a later read that throws leaves everything where it is and is reported as
 *     `behind`. It is a `phase:'error'` only when there is nothing to show.
 *  2. A REFRESH IS NOT A SPINNER. `phase:'loading'` is the FIRST read only.
 *  3. READING OLDER MESSAGES STOPS NOTHING. New ones go on arriving at the end.
 *
 * POLLING IS THE CALLER'S CHOICE, not this hook's default. The transcript grows
 * while an agent works and is frozen forever once it exits, so a poll on a dead
 * session is pure waste — `intervalMs: null` turns it off, and every caller is
 * expected to pass the session's own liveness rather than polling blindly.
 *
 * `state.page` is always the NEWEST window and every claim it makes about
 * itself — its stats, its `stuck` verdict, its `lastActivityAt`. `entries` is
 * everything held. Keeping the two apart is what stops a walk back from
 * silently restating a tail's token counts over more messages than they were
 * measured on.
 *
 * Any window but the default one (`last`, `files`) is a read of its own, as
 * its caller wants exactly that answer and nothing joined to it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EntityId, SessionTranscriptPage } from '@tm8/contract';
import type { Seam } from '../data/seam';
import type { TranscriptState } from './transcript-model';
import {
  EMPTY_TAIL, loadOlderTail, refreshTail, subscribeTail, type HeldEntry, type OlderRead, type TailSnapshot, type TailSubscription,
} from './tail-resource';

export type { HeldEntry, OlderRead } from './tail-resource';

export interface UseSessionTranscriptOptions {
  /** How often to re-read. `null` means read once and stop — use it for any
   *  session that is not live, whose transcript can no longer change. */
  intervalMs?: number | null;
  /** How many trailing entries to ask for. */
  last?: number;
  /**
   * Also attach `fileChanges` — the Edit/Write calls this session's agent made,
   * parsed from the WHOLE transcript rather than the tail.
   *
   * OFF BY DEFAULT because of that word: it is a full-file scan, where the rest
   * of this read is a bounded tail. A polling caller must not ask for it; a
   * one-shot read of a session that has already ended can afford it exactly
   * once, and that is the only caller who does.
   */
  files?: boolean;
}

export interface SessionTranscriptRead {
  /** The NEWEST window, and every claim it makes about itself. */
  state: TranscriptState;
  /** Every message held, oldest first. Empty until the first read lands. */
  entries: readonly HeldEntry[];
  /** Whether there are messages before the first one held. */
  hasOlder: boolean;
  /**
   * How many of `entries` were loaded from further back. A COUNT, because the
   * surface has to know that it just grew at the FRONT to hold the reader's
   * place, and that what came at the front is not new.
   */
  olderEntries: number;
  older: OlderRead;
  /** Since when (wall-clock ms) nothing could be read. Null: the last read went well. */
  behindSince: number | null;
  /** Walk one window further back. No-op while one is in flight, or at the start. */
  loadOlder: () => void;
  /** Read now. Exposed so a surface can offer a real Retry rather than telling
   *  the reader to switch tabs and come back. */
  refresh: () => void;
}

export function useSessionTranscript(
  seam: Pick<Seam, 'transcript'>,
  sessionId: EntityId,
  { intervalMs = null, last, files }: UseSessionTranscriptOptions = {},
): SessionTranscriptRead {
  const shared = !files && last === undefined;
  const [tail, setTail] = useState<TailSnapshot>(EMPTY_TAIL);
  const sub = useRef<TailSubscription | null>(null);
  const pace = useRef(intervalMs);
  pace.current = intervalMs;

  // The subscription reads on arrival, so it IS the first load. Another
  // session is another list, from scratch.
  useEffect(() => {
    if (!shared) return;
    setTail(EMPTY_TAIL);
    const mine = subscribeTail(seam, sessionId, setTail, pace.current);
    sub.current = mine;
    return () => {
      sub.current = null;
      mine.close();
    };
  }, [seam, sessionId, shared]);

  // Polling that stops reads once more, for the last words of the session.
  useEffect(() => {
    if (shared) sub.current?.setInterval(intervalMs);
  }, [intervalMs, shared]);

  const own = useOwnWindow(seam, sessionId, { intervalMs, last, files, on: !shared });
  const refreshOwn = own.refresh;
  const refresh = useCallback(() => {
    if (shared) void refreshTail(seam, sessionId);
    else refreshOwn();
  }, [seam, sessionId, shared, refreshOwn]);
  const loadOlder = useCallback(() => {
    if (shared) loadOlderTail(seam, sessionId);
  }, [seam, sessionId, shared]);

  const snap = shared ? tail : own.tail;
  const { page, error } = snap;
  const state = useMemo<TranscriptState>(
    () => (page ? { phase: 'ready', page } : error !== null ? { phase: 'error', message: error } : { phase: 'loading' }),
    [page, error],
  );

  return {
    state,
    entries: snap.entries,
    hasOlder: snap.hasOlder,
    olderEntries: snap.olderEntries,
    older: snap.older,
    behindSince: page && error !== null ? snap.receivedAt : null,
    loadOlder,
    refresh,
  };
}

/** The last answers to reads of this kind, for the way back. The stats of a session that has ended are one: a scan of its whole file. */
const WINDOWS_HELD = 24;
const windows = new WeakMap<object, Map<string, TailSnapshot>>();

/** A read of one caller alone: exactly the window it asked for, each answer in place of the one before. */
function useOwnWindow(
  seam: Pick<Seam, 'transcript'>,
  sessionId: EntityId,
  { intervalMs, last, files, on }: { intervalMs: number | null; last: number | undefined; files: boolean | undefined; on: boolean },
): { tail: TailSnapshot; refresh: () => void } {
  const [tail, setTail] = useState<TailSnapshot>(EMPTY_TAIL);
  const key = `${sessionId} ${last ?? ''} ${files ?? ''}`;
  // Orders the reads: one that was overtaken, or was for another session, does not land.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = (seq.current += 1);
    const take = (page: SessionTranscriptPage): void => {
      const now = { ...EMPTY_TAIL, page, entries: page.entries.map((e, i) => ({ ...e, key: `w${i}` })), hasOlder: page.hasOlder, receivedAt: Date.now() };
      const held = windows.get(seam) ?? new Map<string, TailSnapshot>();
      windows.set(seam, held);
      held.delete(key);
      held.set(key, now);
      if (held.size > WINDOWS_HELD) held.delete(held.keys().next().value!);
      setTail(now);
    };
    try {
      const page = await seam.transcript(sessionId, { ...(last === undefined ? {} : { last }), ...(files ? { files } : {}) });
      if (mine === seq.current) take(page);
    } catch (err) {
      if (mine !== seq.current) return;
      setTail((now) => ({ ...now, error: err instanceof Error ? err.message : 'Transcript read failed', errorAt: Date.now() }));
    }
  }, [seam, sessionId, last, files, key]);

  useEffect(() => {
    if (!on) return;
    setTail(windows.get(seam)?.get(key) ?? EMPTY_TAIL);
    void load();
    return () => { seq.current += 1; };
  }, [on, load, seam, key]);

  useEffect(() => {
    if (!on || intervalMs === null) return;
    const timer = setInterval(() => void load(), intervalMs);
    return () => clearInterval(timer);
  }, [on, intervalMs, load]);

  return { tail, refresh: load as () => void };
}
