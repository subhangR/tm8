import type { MouseEvent } from 'react';

/** A press goes there. With ⌘ or Ctrl held, and with the middle button, it opens in a tab, as a link would. */
export const apart = (go: () => void, tab: () => void) => ({
  onClick: (event: MouseEvent) => (event.metaKey || event.ctrlKey ? tab() : go()),
  onAuxClick: (event: MouseEvent) => { if (event.button === 1) tab(); },
  onMouseDown: (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); },
});
