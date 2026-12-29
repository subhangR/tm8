/**
 * A TRIGGER AND A SURFACE, for composer controls whose content is not a flat
 * option list: the model menu, the chat's settings, the ＋ menu, a crew worker's
 * options. Same plumbing as `ComposerSelect`: portalled through `useMenuAnchor`
 * on the laptop, a `MobileSheet` on the phone, dismissed by `useDismissable` only
 * where a sheet is not already doing that job.
 *
 * LOCKED IS NOT DISABLED. A control that cannot be used now stays
 * in the tab order, is drawn as locked, and a press says why, with the one thing a
 * person can do about it. On a phone a tooltip is never seen, so the reason lives
 * on the surface the press opens. `disabled` alone, with no reason, is for the
 * moment in which our own write is on its way.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, useMenuAnchor } from '../../kit';
import { MobileSheet, useMobileSurface } from '../../mobile';
import { useDismissable } from '../../panels/useDismissable';
import './box-row.css';

export interface Door {
  label: string;
  run: () => void;
}

export interface ComposerPopoverProps {
  /** What the control is, for its accessible name. */
  label: string;
  /** What the trigger reads now; part of the name, so that saying what stands there finds it. */
  value?: string | undefined;
  /** What the open surface is called, for a reader and at the top of the phone's sheet. */
  heading?: string;
  /** What the trigger shows. */
  trigger: ReactNode;
  /** The surface's content; `close` lets a row dismiss on pick. */
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
  /** Why it cannot be used now. Present ⇒ the control is locked: a press says this instead of opening. */
  disabledReason?: string;
  /** What a person can do about a locked control. */
  door?: Door | undefined;
  title?: string;
  className?: string;
  /** A small count drawn on the trigger (what rides with the message). */
  badge?: number;
  menuHeight?: number;
  menuWidth?: number;
  /** Cap the surface to the viewport and scroll inside it (see `useMenuAnchor`). */
  fitViewport?: boolean;
  /** Open from the keyboard with ArrowDown, and return the focus to the trigger on dismissal. */
  searchable?: boolean;
  /** Opens it from outside: every change of this number is one press (an answer's "Use another model"). */
  request?: number;
  onClosed?: (() => void) | undefined;
  testId: string;
}

const LOCKED_WIDTH = 300;

export function ComposerPopover({
  label,
  value,
  heading = label,
  trigger,
  children,
  disabled = false,
  disabledReason,
  door,
  title,
  className,
  badge,
  menuHeight = 300,
  menuWidth = 260,
  fitViewport = false,
  searchable = false,
  request = 0,
  onClosed,
  testId,
}: ComposerPopoverProps) {
  const locked = disabled && disabledReason !== undefined;
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    if (searchable && menuRef.current?.contains(document.activeElement)) {
      boxRef.current?.querySelector('button')?.focus({ preventScroll: true });
    }
    setOpen(false);
  }, [searchable]);
  const seen = useRef(request);
  useEffect(() => {
    if (seen.current === request) return;
    seen.current = request;
    setOpen(true);
  }, [request]);
  const closed = useRef(onClosed);
  closed.current = onClosed;
  useEffect(() => { if (!open) closed.current?.(); }, [open]);
  const { oneSurface } = useMobileSurface();
  const width = locked ? LOCKED_WIDTH : menuWidth;
  useDismissable(open && !oneSurface, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open && !oneSurface, boxRef, menuRef, close, locked ? 120 : menuHeight, width, fitViewport);
  const menuId = useId();
  const surface = locked ? (
    <div className="tch-locked" role="note" data-testid={`${testId}-why`}>
      <p className="tch-locked__why">{disabledReason}</p>
      {door ? <Button onClick={() => { close(); door.run(); }}>{door.label}</Button> : null}
    </div>
  ) : children(close);

  return (
    <span className={['tch-pop', className ?? ''].filter(Boolean).join(' ')} ref={boxRef}>
      <button
        type="button"
        className="tch-pop__trigger"
        data-testid={testId}
        data-locked={locked || undefined}
        aria-label={value ? `${label}: ${value}` : label}
        aria-description={locked ? disabledReason : searchable ? title : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-disabled={locked || undefined}
        title={locked ? disabledReason : title}
        disabled={disabled && !locked}
        onKeyDown={(event) => {
          if (searchable && event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
        {badge ? (
          <span className="tch-pop__badge" data-testid={`${testId}-badge`} aria-label={`${badge} set`}>
            {badge}
          </span>
        ) : null}
      </button>
      {open && oneSurface ? (
        <MobileSheet title={heading} size="content" onDismiss={close} testId={`${testId}-sheet`}>
          <div id={menuId} className="tch-popmenu tch-popmenu--sheet">{surface}</div>
        </MobileSheet>
      ) : null}
      {open && !oneSurface && anchor
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="dialog"
              aria-label={heading}
              className="tch-popmenu"
              onBlur={(event) => {
                if (searchable && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
                  && !boxRef.current?.contains(event.relatedTarget)) setOpen(false);
              }}
              style={{ ...anchor.style, width }}
              data-testid={`${testId}-menu`}
            >
              {surface}
            </div>,
            anchor.host,
          )
        : null}
    </span>
  );
}
