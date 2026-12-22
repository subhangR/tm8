/**
 * THE LIST OF OBSERVE'S PAGES: beside every page on a desktop, and a screen of its own on a phone, where Back from any
 * page leads to it. A page with something wrong says so here in a word or three, so the list already answers "is
 * anything wrong". A page this person may not see is not in it.
 */
import type { ObservePage } from '../routes/types';
import { FrameNav } from '../shell/FrameNav';
import { TroubleMark } from '../kit';
import { pageStates } from './needs';
import { GRAPH, listedPages, pageOf, type ObserveAccess } from './page-list';
import { PageHead } from './panels/parts';
import { useLive, type ObserveReads } from './reads';

export function useTroubles(reads: ObserveReads): Partial<Record<ObservePage, string>> {
  const overview = useLive(reads.overview, null);
  const alerts = useLive(reads.alerts, null);
  return pageStates(overview.data, alerts.data);
}

export type ObservePlace = ObservePage | 'graph';

export interface ObserveNavProps {
  reads: ObserveReads;
  access: ObserveAccess;
  current: ObservePlace;
  onOpen(place: ObservePlace): void;
}

export function ObserveNav({ reads, access, current, onOpen }: ObserveNavProps) {
  const troubles = useTroubles(reads);
  return (
    <FrameNav
      variant="pages" label="Pages of Observe" current={current} onSelect={(key) => onOpen(key as ObservePlace)}
      groups={[
        { id: 'dashboard', label: 'Dashboard', items: listedPages(access).map((page) => ({ key: page, label: pageOf(page).title, ...(troubles[page] ? { trouble: troubles[page] } : {}) })) },
        { id: 'graph', label: 'The graph', items: [{ key: 'graph', label: GRAPH.title }] },
      ]}
    />
  );
}

/** The same list as a screen: what a phone shows for Observe before a page is chosen. */
export function PagesScreen({ reads, access, onOpen }: Omit<ObserveNavProps, 'current'>) {
  const troubles = useTroubles(reads);
  const row = (place: ObservePlace, { title, asks }: { title: string; asks: string }, trouble?: string) => (
    <li key={place}>
      <button type="button" onClick={() => onOpen(place)}>
        <span className="ob-pages__name">{title}</span>
        {trouble ? <TroubleMark>{trouble}</TroubleMark> : null}
        <span className="ob-pages__asks">{asks}</span>
      </button>
    </li>
  );
  return (
    <>
      <PageHead title="Observe" asks="What your agents and the tm8 server are doing, and the graph." />
      <nav aria-label="Pages of Observe">
        <h2 className="ob-pages__part">Dashboard</h2>
        <ul className="ob-pages">{listedPages(access).map((page) => row(page, pageOf(page), troubles[page]))}</ul>
        <h2 className="ob-pages__part">The graph</h2>
        <ul className="ob-pages">{row('graph', GRAPH)}</ul>
      </nav>
    </>
  );
}
