/**
 * WHERE A PERSON IS IN WORK (28 December 2026): two facts, for this window and this space.
 *
 *   `tab`   the open tab is on the screen. When it is not, the tabs stay open in the top and none reads as current.
 *   `list`  the list column stands beside it: Tasks, Docs, whatever type was pressed on the bar.
 *
 * With neither, Home is on the screen. That is all Home is: no tab shown and no list open. So Home can be gone to with
 * tabs open, which the shared workspace state has no word for: its `presentation` is `start` only once the last tab is
 * closed, and it belongs to the person's agents and other windows too. This does not: it is about this window.
 *
 * A third one is about the agents alone, whose list has a short form for beside one of them. `filters`: the list was asked
 * for by its name, "Filter all agents", so it is the whole one, until one is asked for without.
 *
 * They are kept in `sessionStorage`, so a reload comes back to the same screen and a new window starts on Home.
 *
 * `named` is the moment between a link and its entry: the address names one that is not open here yet. Going somewhere else
 * ends it. A list that opens or goes beside it does not, as it leaves a tab where it is: the entry is still on its way. It
 * is not kept, because a reload asks again.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';

export const placeKey = (spaceId: string) => `tm8.workspace.place:${spaceId}`;

/** What became of the entry in the address: it is being read, or the server gave nothing for it. */
export type NamedEntry = 'opening' | 'gone';

interface Place {
  tab: boolean;
  list: boolean;
  filters: boolean;
}
export interface PlaceState extends Place {
  named: NamedEntry | null;
  /** Home: the tabs stay open, the list goes. */
  goHome(): void;
  /** A place with a list was pressed. A tab that is on the screen stays there. */
  openList(filters?: boolean): void;
  hideList(): void;
  /** A tab was opened or chosen. */
  showTab(): void;
  /** No tab on the screen, the list as it is: Back to an address that names none. */
  leaveTab(): void;
  /** The address names an entry that is not open: no tab is on the screen, and Home is not what was asked for. */
  name(entry: NamedEntry | null): void;
}
export type PlaceStore = StoreApi<PlaceState>;

function load(spaceId: string): Place {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(placeKey(spaceId)) ?? 'null') as { [K in keyof Place]?: unknown } | null;
    return { tab: kept?.tab === true, list: kept?.list === true, filters: kept?.filters === true };
  } catch {
    return { tab: false, list: false, filters: false };
  }
}

export function createPlaceStore(spaceId: string): PlaceStore {
  return createStore<PlaceState>()((set, get) => {
    const put = (next: Partial<Place> & { named?: NamedEntry | null }) => {
      const was = get();
      const { tab, list, filters, named } = { tab: was.tab, list: was.list, filters: was.filters, named: null, ...next };
      if (tab === was.tab && list === was.list && filters === was.filters && named === was.named) return;
      set({ tab, list, filters, named });
      try {
        window.sessionStorage.setItem(placeKey(spaceId), JSON.stringify({ tab, list, filters }));
      } catch {
        // No storage: it lasts as long as the page.
      }
    };
    const onItsWay = () => (get().named === 'opening' ? 'opening' as const : null);
    return {
      ...load(spaceId),
      named: null,
      goHome: () => put({ tab: false, list: false, filters: false }),
      openList: (filters = false) => put({ list: true, filters, named: onItsWay() }),
      hideList: () => put({ list: false, named: onItsWay() }),
      showTab: () => put({ tab: true }),
      leaveTab: () => put({ tab: false }),
      name: (entry) => put(entry ? { tab: false, named: entry } : {}),
    };
  });
}

const stores = new Map<string, PlaceStore>();

/** The one place store of a space in this window. */
export function getPlaceStore(spaceId: string): PlaceStore {
  let store = stores.get(spaceId);
  if (!store) {
    store = createPlaceStore(spaceId);
    stores.set(spaceId, store);
  }
  return store;
}

/** Test seam: forget the stores, so the next read loads what is kept. */
export function resetPlaceStores(): void {
  stores.clear();
}
