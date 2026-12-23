/**
 * THE PAGES OF OBSERVE, beside each of them on a desktop.
 *
 * Beside the graph they are one row (`folded`). The graph's own controls need that column, and people use them all day:
 * on a laptop the whole list would push half of them out of sight. The row names the page and opens the list over them.
 * Until somebody opens it nothing is loaded for it and nothing is asked.
 */
import { Suspense, memo, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { VectorIcon } from '../kit/VectorIcon';
import { CatchBoundary } from '../panels/detail/CatchBoundary';
import { useDismissable } from '../panels/useDismissable';
import { GRAPH, type ObservePlace } from './page-list';
import type { PagesListProps } from './PagesList';
import { whenOpened } from './when-opened';
import './observe-nav.css';

const PagesList = whenOpened('The list of pages', async () => (await import('./PagesList')).PagesList);
const DOWN = ['M4 6l4 4 4-4'];

/** A row of the Space's own menu that stands with the graph there, and here under it. */
export interface MenuRow { key: string; label: string; depth: 0 | 1; open(): void }

export interface ObserveNavProps extends Omit<PagesListProps, 'more' | 'onSelect'> {
  more?: readonly MenuRow[];
  onOpen(place: ObservePlace): void;
  /** One row instead of the list: beside the graph. */
  folded?: boolean;
}

export const ObserveNav = memo(function ObserveNav({ folded = false, more = [], onOpen, ...list }: ObserveNavProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const toRow = useRef(false);
  const listId = useId();
  const over = folded && open;

  // As the graph's own lists close. Escape is used up by it, so it does not also close what is open beside the graph.
  useDismissable(over, box, useCallback(() => {
    if (box.current?.contains(document.activeElement)) row.current?.focus();
    setOpen(false);
  }, []));
  // The whole list has become the row, because Graph was chosen in it. The row takes the focus that the list had.
  useLayoutEffect(() => {
    if (folded && toRow.current) row.current?.focus();
    toRow.current = false;
  }, [folded]);

  const select = (key: string) => {
    if (key === 'graph') { toRow.current = true; row.current?.focus(); }
    setOpen(false);
    const own = more.find((r) => r.key === key);
    if (own) own.open(); else onOpen(key as ObservePlace);
  };

  // The list keeps its place among the children, so a row that was pressed in it still has the focus on the next page.
  return (
    <div
      ref={box} className="ob-nav" data-folded={folded || undefined}
      // Tabbed past its end: an open list would cover what has the focus now.
      onBlur={(e) => { if (over && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      {folded ? (
        <button
          ref={row} type="button" className="ob-nav__row" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-label={`${GRAPH.title}, open the pages of Observe`} onClick={() => setOpen(!open)}
        >
          {GRAPH.title}<VectorIcon paths={DOWN} size={14} />
        </button>
      ) : null}
      {!folded || open ? (
        <div id={listId} className="ob-nav__list">
          {/* It stands beside the screen, outside of the boundary that catches what breaks in the screen. */}
          <CatchBoundary label="list of pages"><Suspense fallback={null}><PagesList {...list} more={more} onSelect={select} /></Suspense></CatchBoundary>
        </div>
      ) : null}
    </div>
  );
});
