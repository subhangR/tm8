/** IN WHICH ORDER THE SPACES STAND, and what the list under each shows. The person's own, kept on this device. */
import { useCallback, useState } from 'react';
import { browserStorage } from '../data/browser-store';

const KEY = 'tm8.symphony.look.v1';
interface Look { order: readonly string[]; kinds: Readonly<Record<string, string>> }
const NONE: Look = { order: [], kinds: {} };

function read(nodeKey: string): Look {
  try {
    const kept = JSON.parse(browserStorage()?.getItem(`${KEY}.${nodeKey}`) ?? 'null') as Partial<Look> | null;
    return { order: Array.isArray(kept?.order) ? kept.order : [], kinds: kept?.kinds ?? {} };
  } catch { return NONE; }
}

/** The person's order first. A Space they never moved comes after, in the order the server gives. */
export function inOrder<T extends { id: string }>(all: readonly T[], order: readonly string[]): T[] {
  const at = new Map(order.map((id, n) => [id, n]));
  return all.map((one, n) => ({ one, n, at: at.get(one.id) ?? Infinity })).sort((a, b) => (a.at === b.at ? a.n - b.n : a.at - b.at)).map(({ one }) => one);
}

/** `to` counts among the others, without the one that moves. */
export function moved(ids: readonly string[], id: string, to: number): string[] {
  const left = ids.filter((one) => one !== id);
  const at = Math.max(0, Math.min(to, left.length));
  return [...left.slice(0, at), id, ...left.slice(at)];
}

export function useBarLook(nodeKey: string) {
  const [look, setLook] = useState(() => read(nodeKey));
  const change = useCallback((how: (now: Look) => Look) => setLook((now) => {
    const next = how(now);
    try { browserStorage()?.setItem(`${KEY}.${nodeKey}`, JSON.stringify(next)); } catch { /* Private mode: it lasts as long as the page. */ }
    return next;
  }), [nodeKey]);
  return {
    order: look.order,
    kindOf: (spaceId: string): string => look.kinds[spaceId] ?? 'task',
    setKind: useCallback((spaceId: string, kind: string) => change((now) => ({ ...now, kinds: { ...now.kinds, [spaceId]: kind } })), [change]),
    setOrder: useCallback((order: readonly string[]) => change((now) => ({ ...now, order })), [change]),
  };
}
