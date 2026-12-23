/** Small pieces the map's drawing, key, lists and side column share. */
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { VectorIcon } from '../../kit/VectorIcon';
import { samePick, type Guard, type Pick } from './map-view';

const ICONS = {
  user: ['M8 8.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z', 'M3.3 13.6a4.7 4.7 0 0 1 9.4 0'],
  token: ['M5.4 13a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z', 'M7.3 8.5 12.8 3', 'M10.6 5.2l1.7 1.7', 'M12.8 3l.9.9'],
  store: ['M3 4.4c0-1 2.2-1.8 5-1.8s5 .8 5 1.8-2.2 1.8-5 1.8-5-.8-5-1.8z', 'M3 4.4v7.2c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4.4', 'M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8'],
  lock: ['M4.2 7.4h7.6a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z', 'M5.6 7.4V5.4a2.4 2.4 0 0 1 4.8 0v2'],
  globe: ['M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4z', 'M2.4 8h11.2', 'M8 2.4c1.7 1.6 2.5 3.4 2.5 5.6s-.8 4-2.5 5.6C6.3 12 5.5 10.2 5.5 8s.8-4 2.5-5.6z'],
  out: ['M9.4 3H13v3.6', 'M13 3 7.6 8.4', 'M11 9.6v2.2a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.2'],
  check: ['M3.2 8.4 6.6 11.6 12.8 4.8'],
  cross: ['M4 4l8 8', 'M12 4l-8 8'],
  down: ['M4.4 6.2 8 9.8l3.6-3.6'],
  up: ['M4.4 9.8 8 6.2l3.6 3.6'],
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, className }: { name: IconName; className?: string }) => <VectorIcon paths={ICONS[name]} size={14} strokeWidth={1.6} {...(className ? { className } : {})} />;

/** The mark of each guard: one shape on the drawing, in the key and in the lists, always with its word nearby. */
export const GUARD_ICON: Record<Guard, IconName> = { person: 'user', token: 'token', login: 'store', key: 'lock', open: 'globe', out: 'out' };

/** The number of a connection, as it stands on the drawing. */
export function Num({ n, on }: { n: number; on?: boolean }) {
  return <span className="cr-map-num" data-on={on || undefined} aria-hidden>{n}</span>;
}

/** The mark of a problem: a triangle. What passed has a tick. Never without its word nearby. */
export function CheckMark({ problem }: { problem: boolean }) {
  if (!problem) return <Icon name="check" className="cr-map-tick" />;
  return <svg className="cr-map-sign" width={14} height={14} viewBox="0 0 16 16" aria-hidden focusable="false"><path d="M8 1.6 15 13.6H1Z" /></svg>;
}
export const CheckWord = ({ problem }: { problem: boolean }) => <span className="cr-map-state" data-problem={problem || undefined}>{problem ? 'Problem' : 'Passed'}</span>;

export function MapSection({ title, count, note, children }: { title: string; count?: number; note?: ReactNode; children?: ReactNode }) {
  return (
    <section className="cr-map-section" aria-label={title}>
      <h3>{title}{count === undefined ? null : <span className="cr-map-count">{count}</span>}</h3>
      {note ? <p className="cr-map-note">{note}</p> : null}
      {children}
    </section>
  );
}

export interface Picking {
  picked: Pick | null;
  onPick(pick: Pick | null): void;
  /** Point at something without picking it: the pointer is over its row, or the keyboard is on it. */
  onPoint(pick: Pick | null): void;
}
/** What a row needs to pick a thing and to point at it. */
export const rowProps = (pick: Pick, { picked, onPick, onPoint }: Picking) => ({
  type: 'button' as const, 'data-item': '', 'aria-pressed': samePick(picked, pick),
  onClick: () => onPick(samePick(picked, pick) ? null : pick),
  onMouseEnter: () => onPoint(pick), onMouseLeave: () => onPoint(null), onFocus: () => onPoint(pick), onBlur: () => onPoint(null),
});

/** A list of rows to pick. Every row is a stop for Tab. The arrow keys, Home and End move inside the list too. */
export function PickList({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined || at < 0) return;
    event.preventDefault();
    items[Math.min(Math.max(to, 0), items.length - 1)]?.focus();
  };
  return <ul ref={ref} className="cr-map-list" aria-label={label} onKeyDown={onKeyDown}>{children}</ul>;
}
