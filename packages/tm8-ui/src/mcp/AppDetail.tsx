import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Native modal supplies focus containment, Escape and focus restoration.
 *
 * `sheet` docks it to the right edge at full height: the app's detail view,
 * which is long and is read beside the grid it was opened from. The default is
 * the centred card the catalog and the registry review use. Either way a click
 * on the dimmed page behind it closes it, like Escape does.
 */
export function AppDetail({ label, labelledBy, view, sheet = false, onClose, children }: {
  /** The dialog's accessible name. Leave it out and pass `labelledBy` when a heading inside already names it. */
  label?: string; labelledBy?: string; view?: string; sheet?: boolean; onClose(): void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  // Opened together with what stands in it, not a moment later: in a closed
  // dialog nothing can be seen, read out or pressed. And closed while it is
  // still on the page: after that, the browser gives the focus back to nobody.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    // Start on the dialog itself, not on its Close button: the first Tab then
    // reaches Close, and the view does not open with a ring around the way out.
    dialog.focus({ preventScroll: true });
    return () => { if (typeof dialog.close === 'function') dialog.close(); };
  }, []);
  return <dialog ref={ref} tabIndex={-1} data-view={view} className={`mcp-drawer connect-apps__dialog${sheet ? ' connect-apps__dialog--sheet' : ''}`}
    aria-label={label} aria-labelledby={label ? undefined : labelledBy}
    onCancel={event => { event.preventDefault(); onClose(); }}
    // The dialog element is its own backdrop's click target: a press that
    // starts AND ends on it, rather than on anything inside it, is a click
    // outside. A drag that began in a text field and ended outside is not.
    onMouseDown={event => { pressedOutside.current = event.target === event.currentTarget; }}
    onClick={event => { if (pressedOutside.current && event.target === event.currentTarget) onClose(); pressedOutside.current = false; }}>
    <div className="connect-apps__dialog-body">{children}</div>
  </dialog>;
}
