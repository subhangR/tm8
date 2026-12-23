/**
 * THE LIST OF OBSERVE'S PAGES on a desktop. A page with something wrong says so here in a word or three, so the list
 * already answers "is anything wrong". A page this person may not see is not in it.
 */
import { FrameNav } from '../shell/FrameNav';
import { GRAPH, listedPages, pageOf, type ObserveAccess, type ObservePlace } from './page-list';
import type { ObserveReads } from './reads';
import { useTroubles } from './troubles';

export interface PagesListProps {
  reads: ObserveReads;
  access: ObserveAccess;
  current: ObservePlace;
  onOpen(place: ObservePlace): void;
}

export function PagesList({ reads, access, current, onOpen }: PagesListProps) {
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
