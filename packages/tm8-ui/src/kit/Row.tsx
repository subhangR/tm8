import { Children, type ReactNode } from 'react';
import './parts.css';

export interface RowProps {
  /** The mark at the front: an icon or an avatar. */
  lead?: ReactNode;
  title: ReactNode;
  /** The second line: who, what now, why. A row without one is a single line. */
  detail?: ReactNode;
  /** At the far end: when, or how many. */
  aside?: ReactNode;
  /** Opens what the row is about. The whole row is the button. */
  onOpen?: (() => void) | undefined;
  /** The page or the entry on the screen now. */
  current?: boolean;
  /** Read out in place of the visible words, where those alone would not tell. */
  label?: string;
  /** One thing to do with it without opening it: a button of its own, beside the row's. */
  action?: ReactNode;
  /**
   * The one thing to act on, at the top of its list: larger, and read whole. At most one on a screen, or it is none.
   * What would stand at the far end goes under it, as `detail`.
   */
  first?: boolean;
  testId?: string;
}

/**
 * ROW: one thing in a list, on one line or two. 36 high on a laptop, 52 with the second line; a thumb gets 48 and 60.
 * Long words end in an ellipsis: a row never grows and never pushes its far end off the screen. Only the first one does,
 * where there is one: it has up to three lines.
 */
export function Row({ lead, title, detail, aside, onOpen, current = false, label, action, first = false, testId }: RowProps) {
  const inside = (
    <>
      {lead ? <span className="kit-row__lead">{lead}</span> : null}
      <span className="kit-row__text">
        <span className="kit-row__title">{title}</span>
        {detail ? <span className="kit-row__detail">{detail}</span> : null}
      </span>
      {aside ? <span className="kit-row__aside">{aside}</span> : null}
    </>
  );
  return (
    <div className="kit-row" data-two={detail ? true : undefined} data-first={first || undefined} data-testid={testId}>
      {onOpen ? (
        <button type="button" className="kit-row__in kit-row__in--open" aria-label={label} aria-current={current ? 'true' : undefined} onClick={onOpen}>
          {inside}
        </button>
      ) : (
        <div className="kit-row__in">{inside}</div>
      )}
      {action}
    </div>
  );
}

/** The rows of one list. */
export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="kit-rows" aria-label={label}>
      {Children.map(children, (row) => (row ? <li>{row}</li> : null))}
    </ul>
  );
}
