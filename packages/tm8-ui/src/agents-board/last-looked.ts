/**
 * WHEN THIS PERSON LAST LOOKED AT THE AGENTS. On this device only: tm8 keeps what somebody has read for things, and this
 * page is not one, so a phone and a computer each know their own.
 *
 * A look lasts for as long as they come back within half an hour. Until then what is new stays new: whoever opens an agent
 * and goes back finds the list as they left it.
 */
import { useEffect, useMemo, useState } from 'react';
import { browserStorage } from '../data/browser-store';
import { useNow } from '../kit/time';

const PREFIX = 'tm8.agents-looked.v1.';
const A_LOOK_MS = 30 * 60_000;
const FIRST_LOOK_BACK_MS = 24 * 3_600_000;

/** `seen`: these pages were last on the screen. `before`: the end of the look before this one; null: nobody knows of one. */
interface Kept { before: number | null; seen: number }

function read(key: string): Kept | null {
  try {
    const kept = JSON.parse(browserStorage()?.getItem(PREFIX + key) ?? 'null') as Partial<Kept> | null;
    return kept && typeof kept.seen === 'number' ? { before: typeof kept.before === 'number' ? kept.before : null, seen: kept.seen } : null;
  } catch {
    return null;
  }
}
function look(key: string, now: number): Kept {
  const was = read(key);
  const kept: Kept = { before: was && now - was.seen > A_LOOK_MS ? was.seen : was?.before ?? null, seen: now };
  try { browserStorage()?.setItem(PREFIX + key, JSON.stringify(kept)); } catch { /* Then every look is a first one. */ }
  return kept;
}

export interface LastLook { at: number; /** No earlier look is known: it goes back one day. */ first: boolean }

/** `who`: the person, on their server and in their Space. */
export function useLastLook(who: string): LastLook {
  const now = useNow();
  const [mine, setMine] = useState(() => ({ who, began: now, before: look(who, now).before }));
  useEffect(() => {
    if (document.visibilityState === 'hidden') return;
    const { before } = look(who, now);
    setMine((was) => (was.who === who && was.before === before ? was : { who, began: now, before }));
  }, [who, now]);
  // The same one until the look is another: the lists of the agents are drawn again only for what is new (`AgentsScreen`).
  return useMemo(() => ({ at: mine.before ?? mine.began - FIRST_LOOK_BACK_MS, first: mine.before === null }), [mine]);
}
