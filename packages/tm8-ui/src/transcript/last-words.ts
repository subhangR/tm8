/**
 * THE LAST THING AN AGENT SAID in a session, kept up to date while it runs.
 *
 * From the shared store, so it says what the Transcript tab says at the same
 * moment. An agent that has only used tools for a while has its last words
 * further back than the newest page, and then the store looks there.
 */
import { useEffect, useMemo } from 'react';
import type { EntityId, SessionTranscriptEntry } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { loadOlderTail, useTranscriptTail } from './tail-resource';
import { TRANSCRIPT_POLL_MS } from './transcript-model';

/** Where the agent has said nothing for this many messages, it is a person talking to a wall. */
const FAR_ENOUGH = 200;

export interface LastWords {
  words: SessionTranscriptEntry | null;
  /** Whether it is known. Until then "it has said nothing" would be a guess. */
  known: boolean;
}

export function useLastWords(seam: Pick<Seam, 'transcript'>, sessionId: EntityId | null, live: boolean): LastWords {
  const tail = useTranscriptTail(sessionId ? seam : undefined, sessionId ?? ('' as EntityId), live ? TRANSCRIPT_POLL_MS : null);
  const words = useMemo(() => {
    for (let i = tail.entries.length - 1; i >= 0; i -= 1) {
      const e = tail.entries[i]!;
      if (e.source === 'assistant' && e.text.trim() !== '') return e;
    }
    return null;
  }, [tail.entries]);
  const further = sessionId !== null && words === null && tail.hasOlder && tail.older.phase === 'idle' && tail.entries.length < FAR_ENOUGH;
  useEffect(() => {
    if (further && sessionId) loadOlderTail(seam, sessionId);
  }, [further, seam, sessionId, tail.entries]);
  return { words, known: sessionId === null || words !== null || (!further && tail.older.phase !== 'loading' && (tail.page !== null || tail.error !== null)) };
}
