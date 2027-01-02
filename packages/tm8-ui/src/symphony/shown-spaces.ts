/** WHICH SPACES THE PERSON WANTS TO SEE, on the left and in the town, kept on this device. Nothing chosen is all of them. */
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { browserStorage } from '../data/browser-store';

const KEY = 'tm8.symphony.spaces.v1';
type Chosen = readonly string[] | null;
const stores = new Map<string, StoreApi<{ chosen: Chosen }>>();

function storeOf(nodeKey: string): StoreApi<{ chosen: Chosen }> {
  const known = stores.get(nodeKey);
  if (known) return known;
  let chosen: Chosen = null;
  try { const kept: unknown = JSON.parse(browserStorage()?.getItem(`${KEY}.${nodeKey}`) ?? 'null'); if (Array.isArray(kept)) chosen = kept.filter((id): id is string => typeof id === 'string'); } catch { /* Nothing was kept. */ }
  const store = createStore<{ chosen: Chosen }>(() => ({ chosen }));
  store.subscribe((now) => { try { browserStorage()?.setItem(`${KEY}.${nodeKey}`, JSON.stringify(now.chosen)); } catch { /* Private mode: it lasts as long as the page. */ } });
  stores.set(nodeKey, store);
  return store;
}
/** For tests: another visit. */
export const forgetShownSpaces = (): void => stores.clear();

/** The one the person is in is always there, also when it was not chosen. */
export function shownOf<T extends { id: string }>(all: readonly T[], chosen: Chosen, here: string): readonly T[] {
  return chosen === null ? all : all.filter(({ id }) => id === here || chosen.includes(id));
}

/** One more or one less. All of them chosen is no choice, so that a Space that comes later is there too. */
export function turned(all: readonly { id: string }[], chosen: Chosen, id: string): Chosen {
  const was = chosen ?? all.map((one) => one.id);
  const next = was.includes(id) ? was.filter((one) => one !== id) : [...was, id];
  return all.every((one) => next.includes(one.id)) ? null : next;
}

export function useShownSpaces<T extends { id: string }>({ nodeKey, spaces, spaceId }: { nodeKey: string; spaces: readonly T[]; spaceId: string }) {
  const store = storeOf(nodeKey);
  const chosen = useStore(store, (now) => now.chosen);
  const shown = useMemo(() => shownOf(spaces, chosen, spaceId), [spaces, chosen, spaceId]);
  return { shown, chosen, choose: (next: Chosen) => store.setState({ chosen: next }) };
}
