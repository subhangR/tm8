/**
 * WHAT SOMEBODY READS STAYS WHERE IT IS. Whoever has scrolled down looks at one row, one arrow or one part of a text at the top of
 * the window. When anything above it grows or goes, for whatever reason, the page is scrolled by just that much, before it is
 * drawn. Browsers do this by themselves only in part, so the page does it for all of them (`overflow-anchor` in talk.css).
 */
import { useLayoutEffect, type RefObject } from 'react';

const READ = '.tk-row, .tk-arrow, .tk-fold, .tk-drawn__two, .tk-drawn__end, .tk-list__day, .tk-text__words > *';
/** How far apart the points are at which it is looked for, from the top of the window down. */
const STEP = 16;

export function useSteady(content: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const page = content.current; const scroller = page?.closest<HTMLElement>('.ob-page');
    if (!page || !scroller || typeof ResizeObserver === 'undefined') return;
    let seen: { el: Element; top: number } | null = null;
    const look = () => {
      seen = null;
      if (scroller.scrollTop <= 0) return;
      const { left, top, width, height } = scroller.getBoundingClientRect();
      for (let y = 1; y < height; y += STEP) {
        const el = document.elementFromPoint(left + width / 2, top + y)?.closest(READ);
        if (el && page.contains(el)) { seen = { el, top: el.getBoundingClientRect().top }; return; }
      }
    };
    const hold = () => {
      if (seen?.el.isConnected) {
        const moved = seen.el.getBoundingClientRect().top - seen.top;
        // A desktop is zoomed a little, and a scroller counts without that.
        if (Math.abs(moved) >= 1) scroller.scrollTop += moved / (scroller.getBoundingClientRect().height / scroller.offsetHeight || 1);
      }
      look();
    };
    const sizes = new ResizeObserver(hold);
    sizes.observe(page);
    scroller.addEventListener('scroll', look, { passive: true });
    return () => { sizes.disconnect(); scroller.removeEventListener('scroll', look); };
  }, [content]);
}
