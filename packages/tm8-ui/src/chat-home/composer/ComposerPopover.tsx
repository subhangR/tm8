/**
 * A TRIGGER AND A SURFACE, for composer controls whose content is not a flat
 * option list: the model+effort dial, the ⚙ options form, the ＋ menu, a crew
 * worker's gear. Same plumbing as `ComposerSelect` — portalled through
 * `useMenuAnchor` on the desktop, a `MobileSheet` on the phone, dismissed by
 * `useDismissable` only where a sheet is not already doing that job.
 */
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMenuAnchor } from '../../kit';
import { MobileSheet, useMobileSurface } from '../../mobile';
import { useDismissable } from '../../panels/useDismissable';

export interface ComposerPopoverProps {
  /** Accessible name of the trigger; stable across values. */
  label: string;
  /** What the trigger shows. */
  trigger: ReactNode;
  /** The surface's content; `close` lets a row dismiss on pick. */
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
  /** Why it is disabled — rendered as the trigger's title, so a still control still explains itself. */
  disabledReason?: string;
  title?: string;
  className?: string;
  /** A small count drawn on the trigger (non-default options, enabled skills). */
  badge?: number;
  menuHeight?: number;
  menuWidth?: number;
  /** Cap the surface to the viewport and scroll inside it (see `useMenuAnchor`). */
  fitViewport?: boolean;
  /** Open a searchable dialog from the keyboard and return focus on dismissal. */
  searchable?: boolean;
  testId: string;
}

export function ComposerPopover({
  label,
  trigger,
  children,
  disabled = false,
  disabledReason,
  title,
  className,
  badge,
  menuHeight = 300,
  menuWidth = 260,
  fitViewport = false,
  searchable = false,
  testId,
}: ComposerPopoverProps) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    if (searchable && menuRef.current?.contains(document.activeElement)) {
      boxRef.current?.querySelector('button')?.focus({ preventScroll: true });
    }
    setOpen(false);
  }, [searchable]);
  const { oneSurface } = useMobileSurface();
  useDismissable(open && !oneSurface, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open && !oneSurface, boxRef, menuRef, close, menuHeight, menuWidth, fitViewport);
  const menuId = useId();

  return (
    <span className={['tch-pop', className ?? ''].filter(Boolean).join(' ')} ref={boxRef}>
      <button
        type="button"
        className="tch-pop__trigger"
        data-testid={testId}
        aria-label={label}
        aria-description={searchable ? title : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={disabled ? disabledReason ?? title : title}
        disabled={disabled}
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
        <MobileSheet title={`${label} panel`} onDismiss={close} testId={`${testId}-sheet`}>
          <div id={menuId} className="tch-popmenu tch-popmenu--sheet">{children(close)}</div>
        </MobileSheet>
      ) : null}
      {open && !oneSurface && anchor
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="dialog"
              aria-label={`${label} panel`}
              className="tch-popmenu"
              onBlur={(event) => {
                if (searchable && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
                  && !boxRef.current?.contains(event.relatedTarget)) setOpen(false);
              }}
              // Keep the search field still when filtering an upward-opening menu.
              style={{ ...anchor.style, width: menuWidth, height: searchable ? menuHeight : undefined }}
              data-testid={`${testId}-menu`}
            >
              {children(close)}
            </div>,
            anchor.host,
          )
        : null}
    </span>
  );
}
