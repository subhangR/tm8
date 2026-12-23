/**
 * WHAT THE PERSON HAD IN FRONT OF THEM WHEN THEY BEGAN TO ANSWER.
 *
 * The list on the screen moves by itself: an agent words its question anew,
 * another one comes in. An answer is for what was there when it was begun, at
 * the first touch of the note or the button, not at the press that sends it.
 * And words need a moment to be read: a request that came up or changed less
 * than a second before is not taken for read. It keeps the version it had, or
 * is left out, and the node leaves it open.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { AttentionRequest } from '@tm8/contract';

/** How long words have to stand on the screen before an answer is taken to be for them. */
export const READ_MS = 1_000;

interface Shown {
  row: AttentionRequest;
  since: number;
  /** What stood there before, if it was read. */
  before: AttentionRequest | null;
}

export interface ReadRequests {
  /**
   * The answer is begun: what is on the screen now is what it is for. Changes
   * nothing a second time, or before anything was read. `written`: the person
   * writes to the one question that stands here, however short it has.
   */
  begin(written?: boolean): void;
  /** What the answer is for. */
  read(): readonly AttentionRequest[];
  /** Sent, or given up. The next answer begins anew. */
  end(): void;
  /** How many of the rows on the screen the answer that was begun is not for. */
  late: number;
}

export interface ReadOptions {
  /**
   * The first rows are not what the person came to and read: they took the place
   * of what was just answered. They need their moment too, or a second press
   * meant for the one before would answer them.
   */
  cameByItself?: boolean;
  /** An answer that was begun before, and for what. */
  begun?: readonly AttentionRequest[] | null;
}

export function useRead(rows: readonly AttentionRequest[], { cameByItself = false, begun: before = null }: ReadOptions = {}): ReadRequests {
  /** Null until the first rows are up. */
  const shown = useRef<ReadonlyMap<string, Shown> | null>(null);
  const [begun, setBegun] = useState(before);
  const begunNow = useRef(begun);
  begunNow.current = begun;

  useLayoutEffect(() => {
    const now = Date.now();
    const was = shown.current;
    if (!was && rows.length === 0) return;
    shown.current = new Map(rows.map((row) => {
      const last = was?.get(row.id);
      if (last?.row.version === row.version) return [row.id, { ...last, row }];
      return [row.id, { row, since: was || cameByItself ? now : 0, before: last ? (now - last.since >= READ_MS ? last.row : last.before) : null }];
    }));
  }, [rows, cameByItself]);

  const onScreen = useCallback((written = false) => {
    const now = Date.now();
    return [...(shown.current?.values() ?? [])]
      .flatMap(({ row, since, before: last }) => (now - since >= READ_MS || (written && !last) ? [row] : last ? [last] : []));
  }, []);

  return {
    begin: useCallback((written) => {
      const now = onScreen(written);
      if (begunNow.current || now.length === 0) return;
      begunNow.current = now;
      setBegun(now);
    }, [onScreen]),
    read: useCallback(() => begunNow.current ?? onScreen(), [onScreen]),
    end: useCallback(() => {
      begunNow.current = null;
      setBegun(null);
    }, []),
    late: begun ? rows.filter((row) => !begun.some((one) => one.id === row.id && one.version === row.version)).length : 0,
  };
}
