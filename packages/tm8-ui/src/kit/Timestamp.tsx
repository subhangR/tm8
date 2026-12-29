/**
 * Timestamp — the one way this app renders "when".
 *
 * A real `<time>` element, so the machine-readable instant travels with the
 * label; the relative text ticks off the shared clock; the full local date and
 * time is on `title` for inspect. Callers pass the field they mean —
 * `createdAt` for a message, `activityAt`/`updatedAt` for a row that sorts by
 * recency — because no single field is right everywhere.
 *
 * There is deliberately no format prop. A surface that wants a different date
 * format wants a change in `kit/time`, where every surface gets it. `short` is
 * no format of its own: it is the time at the end of a row (`listTime`), the
 * same words in every list.
 */
import { memo } from 'react';
import { absTime, listTime, parseInstant, relTime, useNow } from './time';

export interface TimestampProps {
  /** ISO string (or epoch ms) from the entity. */
  at: string | number | Date | null | undefined;
  /** Leading word rendered with the label: 'updated', 'since', 'latest'. */
  prefix?: string;
  /** At the end of a row in a list, where every letter is one that the title loses: '4 min', 'yesterday', 'Tue'. */
  short?: boolean;
  className?: string;
  /** Extra context for the hover title; the absolute time is appended to it. */
  title?: string;
  /**
   * Pins the clock the label is measured against. For tests and replay only —
   * app code omits it and gets the shared ticking clock.
   */
  now?: string | number | Date;
  /** Overrides the accessible name, which otherwise reads as the label. */
  'aria-label'?: string;
}

/** Skips a redraw of its parent that changes nothing here; `useNow` still moves the label on. */
export const Timestamp = memo(function Timestamp({
  at, prefix, short = false, className, title, now: pinnedNow, 'aria-label': ariaLabel,
}: TimestampProps) {
  // Subscribed before the early return so hook order never depends on data.
  const ticking = useNow();
  const now = parseInstant(pinnedNow) ?? ticking;
  const t = parseInstant(at);
  if (t === null) return null;

  const absolute = absTime(t);
  const when = short ? listTime(t, now) : relTime(t, now);
  const label = prefix ? `${prefix} ${when}` : when;
  return (
    <time
      className={className}
      dateTime={new Date(t).toISOString()}
      title={title ? `${title} · ${absolute}` : absolute}
      aria-label={ariaLabel ?? absolute}
    >
      {label}
    </time>
  );
});
