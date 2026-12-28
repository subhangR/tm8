/**
 * THE ROWS OF THE CHAT'S SETTINGS, one grammar for all of them.
 *
 *   Label                      value  ›     a choice: a press opens its list
 *   Label                      value        a fact that cannot change here
 *
 * On a laptop the list of a choice opens beside the panel; on the phone, where
 * there is no beside, it unfolds under its row. Rows are 36 high on a laptop and
 * 48 under a thumb.
 *
 * THE LIST BESIDE IS `position: fixed` INSIDE THE PANEL, not portalled. The panel
 * scrolls (its height is capped to the viewport), and a fixed child escapes that
 * clip while staying inside the panel's DOM, so the panel's outside-click
 * dismissal still sees a click in it as inside. Coordinates are divided by the
 * host's CSS zoom, for the reason `useMenuAnchor` gives.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { zoomOf } from '../../kit/useMenuAnchor';
import { useMobileSurface } from '../../mobile';
import { ComposerIcon } from './ComposerIcons';
import './menu-rows.css';

export interface MenuChoice {
  id: string;
  label: string;
  hint?: string;
  /** Present ⇒ drawn, not pickable, and this is why. */
  disabledReason?: string;
  /** Drawn before the label (an avatar, an icon). */
  leading?: ReactNode;
}

export function MenuSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="tch-menu__section" role="group" aria-label={title}>
      {title ? <p className="tch-menu__heading">{title}</p> : null}
      {children}
    </div>
  );
}

/** Arrow keys move between the rows of one panel. */
export function moveRowFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const panel = event.currentTarget.closest('.tch-popmenu');
  if (!panel) return;
  const rows = [...panel.querySelectorAll<HTMLElement>('[data-menu-row]:not([aria-disabled="true"])')];
  const at = rows.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
}

export function PickRow({
  label,
  ariaLabel,
  choices,
  value,
  onPick,
  disabledReason,
  leading,
  testId,
}: {
  label: string;
  /** Accessible name of the row; defaults to `label`. */
  ariaLabel?: string;
  choices: readonly MenuChoice[];
  value: string;
  onPick: (id: string) => void;
  /** The whole row is locked, and why. */
  disabledReason?: string | null;
  /** Drawn before the value (the teammate's avatar). */
  leading?: ReactNode;
  testId: string;
}) {
  const { oneSurface: phone } = useMobileSurface();
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const current = choices.find((choice) => choice.id === value);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) row.current?.focus();
  }, []);
  const pick = (id: string) => { onPick(id); close(true); };
  const name = ariaLabel ?? label;
  return (
    <div className="tch-menu__rowwrap">
      <button
        ref={row}
        type="button"
        className="tch-menu__row"
        data-menu-row
        data-testid={testId}
        aria-label={name}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-disabled={disabledReason ? true : undefined}
        aria-description={disabledReason ?? undefined}
        title={disabledReason ?? undefined}
        onClick={() => { if (!disabledReason) setOpen((was) => !was); }}
        onKeyDown={(event) => {
          if (!disabledReason && (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            setOpen(true);
            return;
          }
          moveRowFocus(event);
        }}
      >
        <span className="tch-menu__label">{label}</span>
        <span className="tch-menu__value" data-testid={`${testId}-value`}>
          {leading ?? current?.leading ?? null}
          <span className="tch-menu__valuetext">{current?.label ?? '—'}</span>
        </span>
        {disabledReason ? <span className="tch-menu__chev" aria-hidden /> : <ComposerIcon name={phone && open ? 'chevronDown' : 'chevronRight'} size={14} className="tch-menu__chev" />}
      </button>
      {disabledReason && phone ? <p className="tch-menu__why">{disabledReason}</p> : null}
      {open && phone ? <ChoiceList label={name} choices={choices} value={value} testId={testId} onPick={pick} /> : null}
      {open && !phone ? <Beside anchor={row} onClose={close}>
        <ChoiceList label={name} choices={choices} value={value} testId={testId} onPick={pick} onLeave={() => close(true)} focus />
      </Beside> : null}
    </div>
  );
}

/** The choices of one setting. On its own when an answer leads straight to them. */
export function ChoiceList({ label, choices, value, testId, onPick, onLeave, focus = false }: {
  label: string;
  choices: readonly MenuChoice[];
  value: string;
  testId: string;
  onPick: (id: string) => void;
  /** ← and Tab go back to the row. */
  onLeave?: () => void;
  /** Take the focus on opening: the list stands beside its row. */
  focus?: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const pickable = choices.filter((choice) => !choice.disabledReason);
  const [active, setActive] = useState(() => Math.max(0, pickable.findIndex((choice) => choice.id === value)));
  const moved = useRef(focus);
  useEffect(() => {
    if (!moved.current) return;
    menu.current?.querySelector<HTMLElement>(`[data-index="${String(active)}"]`)?.focus();
  }, [active]);
  const move = (to: number) => { moved.current = true; setActive(to); };
  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className="tch-choices"
      data-testid={`${testId}-menu`}
      onKeyDown={(event) => {
        const count = Math.max(1, pickable.length);
        if (event.key === 'ArrowDown') move((active + 1) % count);
        else if (event.key === 'ArrowUp') move((active + count - 1) % count);
        else if (event.key === 'Home') move(0);
        else if (event.key === 'End') move(pickable.length - 1);
        else if ((event.key === 'ArrowLeft' || event.key === 'Tab') && onLeave) onLeave();
        else return;
        event.preventDefault();
      }}
    >
      {choices.map((choice) => {
        const index = pickable.indexOf(choice);
        const selected = choice.id === value;
        const second = choice.disabledReason ?? choice.hint;
        return (
          <button
            key={choice.id}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            aria-disabled={choice.disabledReason ? true : undefined}
            className="tch-choice"
            data-two={second ? true : undefined}
            data-testid={`${testId}-${choice.id}`}
            data-index={index >= 0 ? index : undefined}
            tabIndex={index === active ? 0 : -1}
            onClick={() => { if (!choice.disabledReason) onPick(choice.id); }}
          >
            {choice.leading ?? null}
            <span className="tch-choice__text">
              <span className="tch-choice__name">{choice.label}</span>
              {second ? <span className="tch-choice__hint">{second}</span> : null}
            </span>
            {selected ? <ComposerIcon name="check" /> : null}
          </button>
        );
      })}
    </div>
  );
}

/* Beside the panel, top-aligned with the row; flipped to the left edge when the
   right has no room, and clamped inside the viewport. */
function Beside({ anchor, onClose, children }: {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: (refocus: boolean) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const rowEl = anchor.current;
    const panel = rowEl?.closest('.tch-popmenu') as HTMLElement | null;
    const menuEl = box.current;
    if (!rowEl || !menuEl) return;
    const zoom = zoomOf(rowEl);
    const rowBox = rowEl.getBoundingClientRect();
    const side = (panel ?? rowEl).getBoundingClientRect();
    const width = menuEl.offsetWidth * zoom;
    const height = menuEl.offsetHeight * zoom;
    const right = side.right + 4;
    const left = right + width <= window.innerWidth - 8 ? right : Math.max(8, side.left - 4 - width);
    const top = Math.max(8, Math.min(rowBox.top - 5 * zoom, window.innerHeight - height - 8));
    setStyle({ position: 'fixed', left: left / zoom, top: top / zoom, zIndex: 1001 });
  }, [anchor]);

  /* Esc closes THIS list, not the panel: listen on window in the capture
     phase, which runs before the panel's own document-level Esc. */
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
      onClose(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return <div ref={box} id={id} className="tch-submenu" style={style}>{children}</div>;
}

/** A fact that cannot change here: no chevron, no hover. */
export function StaticRow({ label, value, leading, testId }: {
  label: string;
  value: string;
  /** Drawn before the value (the teammate's face). */
  leading?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="tch-menu__row" data-testid={testId}>
      <span className="tch-menu__label">{label}</span>
      <span className="tch-menu__value" data-testid={testId ? `${testId}-value` : undefined}>
        {leading ?? null}
        <span className="tch-menu__valuetext">{value}</span>
      </span>
      <span className="tch-menu__chev" aria-hidden />
    </div>
  );
}

/** A setting with a page of its own in the same menu. */
export function OpenRow({ label, value = '', onOpen, testId }: {
  label: string;
  value?: string;
  onOpen: () => void;
  testId: string;
}) {
  return (
    <button type="button" className="tch-menu__row" data-menu-row data-testid={testId} onClick={onOpen} onKeyDown={moveRowFocus}>
      <span className="tch-menu__label">{label}</span>
      <span className="tch-menu__value" data-testid={`${testId}-value`}><span className="tch-menu__valuetext">{value}</span></span>
      <ComposerIcon name="chevronRight" size={14} className="tch-menu__chev" />
    </button>
  );
}
