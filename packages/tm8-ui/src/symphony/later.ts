/**
 * WHAT THE PERSON PUT OUT OF SIGHT. "Later" keeps a task as it is and takes it out of the list, on this device. It comes back by
 * itself when something happens: it asks, its work starts, or it is ready to look at. What was archived is gone at once.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import { browserStorage } from '../data/browser-store';
import { GROUPS, type Group, type SymphonyTask, type Tree } from './symphony-model';

const KEY = 'tm8.symphony.later.v1';
export interface Aside { later: Readonly<Record<string, Group>>; gone: ReadonlySet<string> }

const stores = new Map<string, StoreApi<Aside>>();
export function asideOf(nodeKey: string): StoreApi<Aside> {
  const known = stores.get(nodeKey);
  if (known) return known;
  let later: Record<string, Group> = {};
  try { later = (JSON.parse(browserStorage()?.getItem(`${KEY}.${nodeKey}`) ?? '{}') ?? {}) as Record<string, Group>; } catch { /* Nothing was kept. */ }
  const store = createStore<Aside>(() => ({ later, gone: new Set() }));
  store.subscribe((now, was) => {
    if (now.later === was.later) return;
    try { browserStorage()?.setItem(`${KEY}.${nodeKey}`, JSON.stringify(now.later)); } catch { /* Private mode: it lasts as long as the page. */ }
  });
  stores.set(nodeKey, store);
  return store;
}
/** For tests: another visit. */
export const forgetAside = (): void => stores.clear();

export function putLater(store: StoreApi<Aside>, tasks: readonly { id: string; group: Group }[]): void {
  store.setState(({ later }) => ({ later: Object.fromEntries([...Object.entries(later).filter(([id]) => !tasks.some((one) => one.id === id)), ...tasks.map((one) => [one.id, one.group])].slice(-500)) }));
}
export function takeBack(store: StoreApi<Aside>, ids: readonly string[]): void {
  store.setState(({ later }) => ({ later: Object.fromEntries(Object.entries(later).filter(([id]) => !ids.includes(id))) }));
}
export function setGone(store: StoreApi<Aside>, ids: readonly string[], is: boolean): void {
  store.setState(({ gone }) => { const next = new Set(gone); for (const id of ids) if (is) next.add(id); else next.delete(id); return { gone: next }; });
}

/** The tree without what is for later, and that by itself. It is for later as long as it stands where it stood then. */
export function withoutLater(tree: Tree, later: Aside['later']): { tree: Tree; later: SymphonyTask[] } {
  const aside: SymphonyTask[] = [];
  const roots = Object.fromEntries(GROUPS.map((group) => [group, tree.roots[group].filter((task) => {
    if (group === 'done' || later[task.id] !== group) return true;
    aside.push(task);
    return false;
  })])) as Tree['roots'];
  return aside.length === 0 ? { tree, later: aside } : { tree: { ...tree, roots }, later: aside };
}
