/** A screen of the shell with the overview panel on its right, and the plugins over it. Both load when first opened. */
import { Suspense, useEffect, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { whenOpened } from '../observability/when-opened';
import { overviewStore } from './store';
import './overview.css';

const Panel = whenOpened('This panel', async () => (await import('./OverviewPanel')).OverviewPanel);
const Plugins = whenOpened('The plugins', async () => (await import('./PluginsDialog')).PluginsDialog);

export function WithOverview({ children }: { children: ReactNode }) {
  const open = useStore(overviewStore, (s) => s.open);
  const plugins = useStore(overviewStore, (s) => s.plugins);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || !event.metaKey || event.code !== 'Period') return;
      event.preventDefault();
      const state = overviewStore.getState();
      state.setOpen(!state.open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="ov-frame">
      {children}
      {open ? <Suspense fallback={<aside className="ov-panel" aria-busy="true" />}><Panel /></Suspense> : null}
      {plugins ? <Suspense fallback={null}><Plugins onClose={() => overviewStore.getState().setPlugins(false)} /></Suspense> : null}
    </div>
  );
}
