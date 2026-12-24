/** WHAT EVERY VIEW OF TALK KNOWS: where it reads, who is looking, where in Talk it is, and the way elsewhere. */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TalkMessage, TalkPartyKey } from '@tm8/contract';
import type { TalkPlace } from '../../routes/types';
import type { TalkReads } from './reads';

export interface TalkRoom {
  reads: TalkReads;
  me: TalkPartyKey | null;
  place: TalkPlace;
  /** `replace`: the same place under another address, and no step for Back. */
  go(place: TalkPlace, how?: { replace: boolean }): void;
  openEntity(id: string, kind: string): void;
  phone: boolean;
}
export const Room = createContext<TalkRoom | null>(null);
export const useRoom = (): TalkRoom => useContext(Room)!;

/**
 * Whoever has scrolled keeps what they read in its place while something new appears above it. `anchor`: a part of the page below
 * what may grow. Browsers do this by themselves only in part, so the page does it for all of them (`overflow-anchor` in talk.css).
 */
export function useSteady(anchor: () => HTMLElement | null | undefined): void {
  const was = useRef<{ el: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const page = was.current?.el.closest('.ob-page');
    if (was.current && page && page.scrollTop > 0) page.scrollTop += was.current.el.offsetTop - was.current.top;
    const el = anchor();
    was.current = el ? { el, top: el.offsetTop } : null;
  });
}

/** One read that a press asks for. It is asked again only on request: what was said does not change. */
function useAsked<T>(ask: (() => Promise<T>) | null, key: string): { answer: T | null; failed: boolean; retry(): void } {
  const [held, setHeld] = useState<{ key: string; answer: T | null; failed: boolean } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!ask) return;
    let over = false;
    ask().then((answer) => { if (!over) setHeld({ key, answer, failed: false }); }, () => { if (!over) setHeld({ key, answer: null, failed: true }); });
    return () => { over = true; };
    // `key` says what `ask` asks for. The function itself is a new one on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ask === null, tries]);
  const mine = held?.key === key ? held : null;
  return { answer: mine?.answer ?? null, failed: mine?.failed ?? false, retry: useCallback(() => { setHeld(null); setTries((n) => n + 1); }, []) };
}

/** The whole of one message. */
export function useMessage(a: TalkPartyKey, b: TalkPartyKey, id: string): { message: TalkMessage | null; failed: boolean; retry(): void } {
  const { reads } = useRoom();
  const { answer, failed, retry } = useAsked(() => reads.thread(JSON.stringify({ a, b, at: id, limit: 1 })).then((t) => t.items.find((m) => m.id === id) ?? Promise.reject(new Error('it is not there'))), `${a} ${b} ${id}`);
  return { message: answer, failed, retry };
}

const PAGE = 100;
/** What two of them said after one message and before another. Null until somebody asks for it. */
export function useMiddle(a: TalkPartyKey, b: TalkPartyKey, after: string | null, until: string): { messages: TalkMessage[] | null; failed: boolean; retry(): void } {
  const { reads } = useRoom();
  const { answer, failed, retry } = useAsked(after === null ? null : async () => {
    const all: TalkMessage[] = [];
    let page = await reads.thread(JSON.stringify({ a, b, at: after, limit: PAGE }));
    for (;;) {
      const end = page.items.findIndex((m) => m.id === until);
      all.push(...(end < 0 ? page.items : page.items.slice(0, end)));
      if (end >= 0 || !page.newer) return all.filter((m) => m.id !== after);
      page = await reads.thread(JSON.stringify({ a, b, after: page.newer, limit: PAGE }));
    }
  }, `${a} ${b} ${after} ${until}`);
  return { messages: answer, failed, retry };
}
