import type { ReactNode } from 'react';
import './parts.css';

export interface ListHeadingProps {
  children: ReactNode;
  /** All of them, not only those on the screen. Null while tm8 does not know: then no number stands there. */
  count?: number | null | undefined;
  /** The one way to the whole list. Its words say where it leads. */
  door?: { label: string; onOpen(): void } | null | undefined;
  /** For `aria-labelledby` on the section. */
  id?: string;
}

/** The name of a list, how many are in it, and the way to all of them. */
export function ListHeading({ children, count, door, id }: ListHeadingProps) {
  return (
    <div className="kit-listhead">
      <h2 className="kit-listhead__name" id={id}>
        {children}
        {/* The space is said too: "Needs you 2", not "Needs you2". */}
        {count === null || count === undefined ? null : <>{' '}<span className="kit-listhead__count">{count.toLocaleString('en')}</span></>}
      </h2>
      {door ? (
        <button type="button" className="kit-listhead__door" onClick={door.onOpen}>
          {door.label}
        </button>
      ) : null}
    </div>
  );
}
