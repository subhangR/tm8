/**
 * WHAT SEARCH FINDS IN THE SPACE. The server looks, through every entry the person may see. Before, this searched the
 * lists the page happened to have read: in a space with 2,400 tasks that is the first page of them.
 *
 * With nothing typed it is what changed last, among the types people open. While the server looks for a longer word,
 * what it found for the shorter one stays and is narrowed, so the rows do not blink.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EntityKind, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { homeRailGroups, homeRootKinds } from '../domain';

/** Typing goes on for so long before the server is asked. */
const PAUSE_MS = 120;
const FOUND_MAX = 20;
const RECENT_MAX = 8;
/** The contract takes no longer text. */
const WORDS_MAX = 200;

export interface SpaceSearch {
  rows: readonly EntitySummary[];
  state: 'looking' | 'done' | 'failed';
  again(): void;
}

/** The words of a text, as the server splits them. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/[\s\-_./:]+/).filter(Boolean);
}

export function useSpaceSearch({ query, spaceId, open, typed }: {
  query: Seam['query'];
  spaceId: string | null | undefined;
  open: boolean;
  typed: string;
}): SpaceSearch {
  const text = typed.trim();
  const [asked, setAsked] = useState(0);
  const key = `${spaceId ?? ''} ${text}`;
  const [found, setFound] = useState<{ key: string; rows: readonly EntitySummary[]; failed: boolean } | null>(null);
  const ask = useRef(query);
  ask.current = query;

  useEffect(() => {
    if (!open || !spaceId) return;
    let live = true;
    const kinds = (text ? homeRootKinds() : homeRailGroups().filter((group) => group.id !== 'code' && group.id !== 'admin').flatMap((group) => group.kinds))
      .map((config) => config.kind as EntityKind);
    const timer = setTimeout(() => {
      ask.current({
        spaceId: spaceId as SpaceId, kinds, filters: { deleted: 'exclude', ...(text ? { words: text.slice(0, WORDS_MAX) } : {}) },
        sort: 'activityAt_desc', limit: text ? FOUND_MAX : RECENT_MAX,
      }).then(
        (result) => { if (live) setFound({ key, rows: result.page.items, failed: false }); },
        () => { if (live) setFound((was) => ({ key, rows: was?.rows ?? [], failed: true })); },
      );
    }, text ? PAUSE_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, spaceId, text, key, asked]);

  const again = useCallback(() => {
    setFound(null);
    setAsked((n) => n + 1);
  }, []);
  const answered = found?.key === key;
  const rows = useMemo(() => {
    if (!found || (answered && !found.failed)) return found?.rows ?? [];
    const words = wordsOf(text);
    return found.rows.filter((row) => words.every((word) => row.title.toLowerCase().includes(word)));
  }, [found, answered, text]);
  return { rows, state: !answered ? 'looking' : found.failed ? 'failed' : 'done', again };
}
