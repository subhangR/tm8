/**
 * THE TABS OF SYMPHONY: what stands open in the panel, side by side, from any Space. The address says what is on the
 * screen, and the tabs follow it: a step to something that has a tab goes to that tab, and every other step changes the
 * tab the person is on. They are kept on this device.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { EntityId, SpaceId } from '@tm8/contract';
import { browserStorage } from '../data/browser-store';
import type { SymphonyPlace } from '../routes/types';

export interface Place { spaceId: SpaceId; page: SymphonyPlace; id?: EntityId | undefined }
/** `title` and `kind` are what was last known of it, so a tab of another Space has a name before that Space is read. */
export interface Tab { key: string; place: Place; title: string | null; kind: string | null }
export interface Tabs { tabs: readonly Tab[]; active: string }

/** Setting up a launch is done over the task, and the task is what the tab holds. */
export const settled = (place: Place): Place => (place.page === 'launch' ? { ...place, page: 'tasks' } : place);
const same = (a: Place, b: Place): boolean => a.spaceId === b.spaceId && a.page === b.page && a.id === b.id;
/** Where a kind stands when it has the panel to itself. */
export const pageOfKind = (kind: string): SymphonyPlace => (kind === 'task' ? 'tasks' : kind === 'chat' ? 'chats' : 'items');

const MAX = 20;
let made = 0;
const newKey = (): string => `${Date.now().toString(36)}-${(made += 1)}`;

/** The address changed. Null: nothing to change. */
export function follow(now: Tabs, to: Place): Tabs | null {
  const place = settled(to);
  const there = now.tabs.find((tab) => same(tab.place, place));
  if (there) return there.key === now.active ? null : { ...now, active: there.key };
  const on = now.tabs.find((tab) => tab.key === now.active);
  if (!on) { const key = newKey(); return { tabs: [...now.tabs, { key, place, title: null, kind: null }], active: key }; }
  return { ...now, tabs: now.tabs.map((tab) => (tab === on ? { ...tab, place, title: null, kind: null } : tab)) };
}

/** Beside the one the person is on. Something that has a tab does not get a second one. */
export function add(now: Tabs, to: Place, title: string | null = null, kind: string | null = null): Tabs {
  const place = settled(to);
  const there = now.tabs.find((tab) => same(tab.place, place));
  if (there) return { ...now, active: there.key };
  const key = newKey();
  const at = now.tabs.findIndex((tab) => tab.key === now.active) + 1 || now.tabs.length;
  const tabs = [...now.tabs.slice(0, at), { key, place, title, kind }, ...now.tabs.slice(at)];
  // The oldest that is not on the screen makes room.
  return { tabs: tabs.length > MAX ? tabs.filter((tab) => tab !== tabs.find((old) => old.key !== key)) : tabs, active: key };
}

/** `next`: what comes on the screen in its place, when it was the one on it. Null: another one was, or none is left. */
export function close(now: Tabs, key: string): { tabs: Tabs; next: Place | null } {
  const at = now.tabs.findIndex((tab) => tab.key === key);
  if (at < 0) return { tabs: now, next: null };
  const tabs = now.tabs.filter((tab) => tab.key !== key);
  if (key !== now.active) return { tabs: { ...now, tabs }, next: null };
  const beside = tabs[at] ?? tabs[at - 1];
  return { tabs: { tabs, active: beside?.key ?? '' }, next: beside?.place ?? null };
}

export function named(now: Tabs, to: Place, title: string, kind: string | null): Tabs | null {
  const place = settled(to);
  if (!now.tabs.some((tab) => same(tab.place, place) && (tab.title !== title || tab.kind !== kind))) return null;
  return { ...now, tabs: now.tabs.map((tab) => (same(tab.place, place) ? { ...tab, title, kind } : tab)) };
}

/* ---------------------------------------------------------------- kept */

const KEY = 'tm8.symphony.tabs.v1';
const NONE: Tabs = { tabs: [], active: '' };
const stores = new Map<string, StoreApi<Tabs>>();

function read(nodeKey: string): Tabs {
  try {
    const kept = JSON.parse(browserStorage()?.getItem(`${KEY}.${nodeKey}`) ?? 'null') as Tabs | null;
    return Array.isArray(kept?.tabs) && kept.tabs.every((tab) => tab?.key && tab.place?.spaceId && tab.place.page) ? { tabs: kept.tabs, active: String(kept.active) } : NONE;
  } catch { return NONE; }
}

/** One for each server. It outlives a step into another Space, which draws the page anew. */
export function tabsOf(nodeKey: string): StoreApi<Tabs> {
  let store = stores.get(nodeKey);
  if (!store) {
    store = createStore<Tabs>()(() => read(nodeKey));
    store.subscribe((now) => { try { browserStorage()?.setItem(`${KEY}.${nodeKey}`, JSON.stringify(now)); } catch { /* Private mode: they last as long as the page. */ } });
    stores.set(nodeKey, store);
  }
  return store;
}
export const forgetTabs = (): void => stores.clear();
