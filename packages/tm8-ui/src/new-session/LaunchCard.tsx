import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import './launch-card.css';

/**
 * THE SHELL OF THE LAUNCH DIALOG: the scrim, the box, the one open menu, the
 * keyboard, and files dropped anywhere on it. What is in the box is
 * `LaunchCardV3`'s.
 *
 * SIZED OFF ITS HOST, NOT THE VIEWPORT. Width and height are container units of
 * the popup layer (`container-type: size`), which is `position: fixed; inset: 0`,
 * so they hold whatever zoom `.cv2-root` carries. `vw`/`vh` inside a zoomed
 * ancestor would multiply by that zoom.
 */

/**
 * KEEP THE OPEN PANEL INSIDE THE WINDOW: it hangs over the foot of a small
 * dialog, so what does not fit above is cut to a scroller. `scale` turns the
 * rects' visual pixels into the panel's own CSS pixels: `.cv2-root` carries a
 * CSS zoom. Refits as it grows, on the next frame, never inside the callback.
 */
function useFitInside(menu: RefObject<HTMLElement | null>, key: string | null) {
  useLayoutEffect(() => {
    const m = menu.current;
    if (!key || !m) return;
    const fit = () => {
      m.style.maxHeight = '';
      const rect = m.getBoundingClientRect();
      if (rect.width === 0) return; // not laid out (jsdom): nothing to fit
      const scale = m.offsetWidth > 0 ? m.offsetWidth / rect.width : 1;
      if (rect.top < 8) m.style.maxHeight = `${(rect.bottom - 8) * scale}px`;
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); });
    for (const child of m.children) observer.observe(child);
    window.addEventListener('resize', fit);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [menu, key]);
}

/**
 * ONE OPEN MENU PER DIALOG. The shell owns which one it is (Escape closes it
 * before anything else) and the one ref `useFitInside` keeps inside the box.
 */
export interface LaunchCardMenu {
  open: string | null;
  toggle(name: string): void;
  close(): void;
  menuProps(name: string, extra?: string): {
    ref: RefObject<HTMLDivElement | null>;
    tabIndex: number;
    className: string;
    onClick(event: { stopPropagation(): void }): void;
    'data-menu': string;
  };
  /** Wrap a handler so the box's click-away does not also close its menu. */
  stop(act: () => void): (event: { stopPropagation(): void }) => void;
}

const LaunchCardMenuContext = createContext<LaunchCardMenu | null>(null);

export function useLaunchCardMenu(): LaunchCardMenu {
  const menu = useContext(LaunchCardMenuContext);
  if (!menu) throw new Error('useLaunchCardMenu is only available inside a LaunchCardShell');
  return menu;
}

export function LaunchCardShell({ onClose, onSubmit, onFiles, busy, blocked, shaking, onShakeEnd, collapsed, children }: {
  onClose(): void;
  /** ⌘↵ */
  onSubmit(): void;
  /** Absent: this host has no upload path, and dropping files does nothing. */
  onFiles?: ((files: readonly File[]) => void) | undefined;
  busy: boolean;
  /** ⌘↵ does nothing. */
  blocked: boolean;
  shaking: boolean;
  onShakeEnd(): void;
  /**
   * Drawn in place of the children (the launching line), which are hidden, not
   * unmounted, so their state survives a refusal.
   */
  collapsed: ReactNode;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);

  /* FOCUS follows the panel: into it when it opens, back to its button when it
     closes under the focus. */
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (open !== null) {
      const panel = menuRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    } else if (last.current !== null && (document.activeElement === document.body || document.activeElement === null || document.activeElement.closest('[data-menu]'))) {
      card.current?.querySelector<HTMLElement>(`[data-opens="${last.current}"]`)?.focus({ preventScroll: true });
    }
    last.current = open;
  }, [open]);
  const close = useCallback(() => setOpen(null), []);
  /* COLLAPSING CLOSES ANY OPEN MENU: it is not on screen, and after a refusal
     it came back open, while Escape and the scrim closed it (invisibly)
     instead of reaching the card. */
  const isCollapsed = collapsed !== null;
  useEffect(() => { if (isCollapsed) setOpen(null); }, [isCollapsed]);
  /* FILES ARE NOT TAKEN while a press is in flight: its input is fixed. */
  const takesFiles = Boolean(onFiles) && !isCollapsed && !busy;
  const toggle = useCallback((name: string) => setOpen((current) => (current === name ? null : name)), []);
  useFitInside(menuRef, open);

  const submit = () => { if (!blocked) onSubmit(); };

  /* THE KEYBOARD: Escape closes a panel first, then the dialog; ⌘↵ launches;
     ⌘. opens and closes the ··· panel.

     CAPTURE PHASE, AND CONSUMED: the popup sits over panels that close on
     Escape themselves (the detail panel does), and a bubble-phase listener let
     one Escape close the menu AND the panel underneath, found live on a real
     node. The ref keeps one listener for the dialog's life. */
  const keys = useRef({ open, submit, onClose, isCollapsed });
  keys.current = { open, submit, onClose, isCollapsed };
  /* FOCUS GOES BACK TO THE OPENER when the dialog closes. */
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const k = keys.current;
      if (event.key === 'Tab' && card.current) {
        /* TAB STAYS INSIDE. */
        const scope = card.current;
        const focusable = [...scope.querySelectorAll<HTMLElement>(
          'a[href], button, input, textarea, select, [tabindex]:not([tabindex="-1"])',
        )].filter((el) => !el.hasAttribute('disabled') && !el.closest('[aria-hidden="true"], [hidden]'));
        /* Nothing to tab to (the launching line holds focus): Tab stays put. */
        if (focusable.length === 0) { event.preventDefault(); return; }
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        const inside = document.activeElement instanceof Node && scope.contains(document.activeElement);
        if (event.shiftKey && (!inside || document.activeElement === first)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') k.submit();
      else if ((event.metaKey || event.ctrlKey) && event.key === '.') { if (!k.isCollapsed) setOpen((now) => (now === 'more' ? null : 'more')); }
      else if (event.key === 'Escape') {
        /* COLLAPSED, nothing but the line is on screen: Escape is the host's,
           who decides what closing means mid-flight. */
        if (k.open !== null && !k.isCollapsed) setOpen(null);
        else k.onClose();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const stop = useCallback((act: () => void) => (event: { stopPropagation(): void }) => {
    event.stopPropagation();
    act();
  }, []);
  const menuProps = useCallback((name: string, extra = '') => ({
    ref: menuRef,
    tabIndex: -1,
    className: `lcd-panel ${extra}`,
    onClick: (event: { stopPropagation(): void }) => event.stopPropagation(),
    'data-menu': name,
  }), []);
  const menu: LaunchCardMenu = { open, toggle, close, menuProps, stop };

  return (
    <LaunchCardMenuContext.Provider value={menu}>
      {/* The shell owns which menu is open, so a click outside is its too: it
          closes an open menu first, else the dialog. */}
      <div className="nsx-popup__scrim" data-testid="lcd-scrim" aria-hidden="true" onClick={() => { if (open !== null) close(); else onClose(); }} />
      <div
        ref={card}
        className="lcd"
        data-dictation-box
        data-testid="launch-card"
        data-shake={shaking || undefined}
        data-drop={(dropping && takesFiles) || undefined}
        data-busy={busy || undefined}
        onAnimationEnd={onShakeEnd}
        onClick={close}
        /* Only a drag that carries files lights the target; dragging text
           within the dialog is left alone. */
        onDragEnter={(event) => {
          if (!takesFiles || !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDropping(true);
        }}
        onDragOver={(event) => {
          if (takesFiles && event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDragLeave={() => {
          if (!dropping) return;
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) { dragDepth.current = 0; setDropping(false); }
        }}
        onDrop={(event) => {
          if (!takesFiles || !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          dragDepth.current = 0;
          setDropping(false);
          if (event.dataTransfer.files.length > 0) onFiles?.([...event.dataTransfer.files]);
        }}
      >
        {collapsed}
        {/* HIDDEN, not unmounted: the pickers keep their state (and the
            connector list its catalog) for when a refusal brings it back. */}
        <div className="lcd-in-card" hidden={isCollapsed}>{children}</div>
      </div>
    </LaunchCardMenuContext.Provider>
  );
}
