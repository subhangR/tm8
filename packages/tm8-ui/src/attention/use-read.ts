/**
 * WHAT THE PERSON HAD IN FRONT OF THEM WHEN THEY BEGAN TO ANSWER.
 *
 * The list on the screen moves by itself: an agent words its question anew,
 * another one comes in. An answer is for what was there when it was begun, at
 * the first touch of the note or the button, not at the press that sends it.
 * And words need a moment to be read: a request that came up or changed less
 * than a second before is not taken for read. It keeps the version it had, or
 * is left out, and the node leaves it open.
 *
 * A button needs that moment too. What was answered goes and the next one moves
 * into its place, or the button itself says something else, under a finger that
 * is still pressing. Until it has stood there for its moment it does nothing,
 * also not with what was written for it before.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { AttentionRequest } from '@tm8/contract';
import { readsTheSame } from './attention-selectors';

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
  /** What the answer is for: as it stands now, where it still reads the same. */
  read(): readonly AttentionRequest[];
  /** Whether the button stands long enough to be the one the person means. */
  stands(): boolean;
  /** What a press sends: what the answer is for, or nothing while the button does not stand long enough. */
  send(): readonly AttentionRequest[];
  /** Sent, or given up. The next answer begins anew. */
  end(): void;
  /** What the answer that was begun is for and says something else by now, as it was read. */
  changed: readonly AttentionRequest[];
  /** How many of the rows on the screen that answer is not for: they changed, or came in. */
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
  /** Where the button stands, and what it does. */
  place?: string | number;
}

const same = (row: AttentionRequest) => (one: AttentionRequest) => one.id === row.id && readsTheSame(one, row);

export function useRead(rows: readonly AttentionRequest[], { cameByItself = false, begun: before = null, place = '' }: ReadOptions = {}): ReadRequests {
  /** Null until the first rows are up. */
  const shown = useRef<ReadonlyMap<string, Shown> | null>(null);
  const [begun, setBegun] = useState(before);
  const begunNow = useRef(begun);
  begunNow.current = begun;
  const changed = (begun ?? []).filter((one) => rows.some((row) => row.id === one.id && !readsTheSame(one, row)));

  /* When words change the button that sends becomes the one that says they were read. */
  const button = `${place} ${changed.map((one) => `${one.id}@${one.version}`).join()}`;
  const placed = useRef({ button, since: cameByItself ? Date.now() : 0 });
  useLayoutEffect(() => {
    if (placed.current.button !== button) placed.current = { button, since: Date.now() };
  }, [button]);

  useLayoutEffect(() => {
    const now = Date.now();
    const was = shown.current;
    if (!was && rows.length === 0) return;
    shown.current = new Map(rows.map((row) => {
      const last = was?.get(row.id);
      if (last && readsTheSame(last.row, row)) return [row.id, { ...last, row }];
      return [row.id, { row, since: was || cameByItself ? now : 0, before: last ? (now - last.since >= READ_MS ? last.row : last.before) : null }];
    }));
  }, [rows, cameByItself]);

  const onScreen = useCallback((written = false) => {
    const now = Date.now();
    return [...(shown.current?.values() ?? [])]
      .flatMap(({ row, since, before: last }) => (now - since >= READ_MS || (written && !last) ? [row] : last ? [last] : []));
  }, []);
  const read = useCallback(() => {
    const now = [...(shown.current?.values() ?? [])].map(({ row }) => row);
    return begunNow.current?.map((one) => now.find(same(one)) ?? one) ?? onScreen();
  }, [onScreen]);
  const stands = useCallback(() => Date.now() - placed.current.since >= READ_MS, []);

  return {
    begin: useCallback((written) => {
      const now = onScreen(written);
      if (begunNow.current || now.length === 0) return;
      begunNow.current = now;
      setBegun(now);
    }, [onScreen]),
    read,
    stands,
    send: useCallback(() => (stands() ? read() : []), [stands, read]),
    end: useCallback(() => {
      begunNow.current = null;
      setBegun(null);
    }, []),
    changed,
    late: begun ? rows.filter((row) => !begun.some(same(row))).length : 0,
  };
}
