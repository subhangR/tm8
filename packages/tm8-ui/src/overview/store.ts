/** Whether the overview panel stands on the right (remembered), and whether the plugins are open over the page. */
import { createStore } from 'zustand/vanilla';

export const OVERVIEW_OPEN_KEY = 'tm8.workspace.overview-open';

const stored = (): boolean => {
  try { return window.localStorage.getItem(OVERVIEW_OPEN_KEY) === 'true'; } catch { return false; }
};
export interface OverviewState {
  open: boolean;
  plugins: boolean;
  setOpen(open: boolean): void;
  setPlugins(plugins: boolean): void;
}
export const overviewStore = createStore<OverviewState>((set) => ({
  open: stored(),
  plugins: false,
  setOpen: (open) => {
    try { window.localStorage.setItem(OVERVIEW_OPEN_KEY, String(open)); } catch { /* It lasts as long as the page. */ }
    set({ open });
  },
  setPlugins: (plugins) => set({ plugins }),
}));
