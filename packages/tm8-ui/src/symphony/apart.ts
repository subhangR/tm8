import type { MouseEvent, PointerEvent } from 'react';

/** A press goes there. With ⌘ or Ctrl held, and with the middle button, it opens in a tab, as a link would. */
export const apart = (go: () => void, tab: () => void) => ({
  onClick: (event: MouseEvent) => (event.metaKey || event.ctrlKey ? tab() : go()),
  onAuxClick: (event: MouseEvent) => { if (event.button === 1) tab(); },
  onMouseDown: (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); },
});

/** So long the mouse stays on a row before it is taken as a wish. Passing over a list asks for nothing. */
const REST_MS = 120;
let rest: ReturnType<typeof setTimeout> | undefined;
/** What is under a resting mouse is read ahead. A finger has no rest before its press. */
export const resting = (act: () => void) => ({
  onPointerEnter: (event: PointerEvent) => { clearTimeout(rest); if (event.pointerType === 'mouse') rest = setTimeout(act, REST_MS); },
  onPointerLeave: () => clearTimeout(rest),
});
