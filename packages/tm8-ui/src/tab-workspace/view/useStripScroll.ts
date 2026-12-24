/**
 * A ROW OF TABS THAT SCROLLS — Work's strip and a craft's page tabs. The wheel
 * moves it sideways, its edges can fade where more follows, and the active tab
 * (`[data-active]`) is brought into view when it changes, when the tabs do and
 * when the row gets another width. The row only, never the page.
 */
import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';

export interface StripOverflow {
  /** There is more than the row shows. */
  over: boolean;
  /** … before what it shows, or after it. */
  start: boolean;
  end: boolean;
}

/** `active` and `tabs` only have to change when the active tab, or the tabs in the row, do. */
export function useStripScroll(scroller: RefObject<HTMLElement | null>, active: unknown, tabs: unknown): StripOverflow {
  const [overflow, setOverflow] = useState<StripOverflow>({ over: false, start: false, end: false });
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const over = el.scrollWidth > el.clientWidth + 1;
    const start = over && el.scrollLeft > 1;
    const end = over && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setOverflow((prev) => (prev.over === over && prev.start === start && prev.end === end ? prev : { over, start, end }));
  }, [scroller]);
  const reveal = useCallback(() => {
    const el = scroller.current;
    const tab = el?.querySelector('[data-active]');
    if (el && tab) {
      const row = el.getBoundingClientRect();
      const { left, right } = tab.getBoundingClientRect();
      if (left < row.left) el.scrollLeft += left - row.left;
      else if (right > row.right) el.scrollLeft += right - row.right;
    }
    measure();
  }, [scroller, measure]);

  useLayoutEffect(reveal, [reveal, active, tabs]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      // A trackpad's horizontal swipe scrolls natively; a vertical wheel is mapped across.
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || el.scrollWidth <= el.clientWidth) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    observer?.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [scroller, measure, reveal]);

  return overflow;
}
