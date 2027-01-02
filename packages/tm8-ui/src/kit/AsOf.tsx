/**
 * SAYS FROM WHEN IT IS: beside the head of what was there last time, while the new one is being read. It stands where
 * nothing moves when it comes and goes, since a row that moves under the pointer is the wrong row. Only when the new one
 * could not be read does it take a line, as it stays then.
 */
import { useEffect, useState } from 'react';
import { clockTime, shortDate, useNow } from './time';

/** What is read again within this time is not worth a word that comes and goes. */
const SAY_AFTER_MS = 400;
/* Read out, not drawn. In place, as this stands under roots with words of their own for it. */
const HIDDEN = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' } as const;
const clock = (at: number, now: number): string => (now - at < 20 * 3_600_000 ? clockTime(at) : `${shortDate(at, now)}, ${clockTime(at)}`);

export function AsOf({ at, failed = false, onAgain, note, className = 'dk-asof' }: { at: number | null; /** The new one could not be read. */ failed?: boolean; onAgain?: (() => void) | undefined; /** The class of a line of text here. */ note: string; className?: string }) {
  const now = useNow();
  const [late, setLate] = useState(false);
  const old = at !== null;
  useEffect(() => {
    if (!old) return setLate(false);
    const timer = setTimeout(() => setLate(true), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [old]);
  if (!old) return null;
  if (failed) return <p className={note} role="status" data-testid="as-of">{`As of ${clock(at, now)}. It could not be read again. `}{onAgain ? <button type="button" className="dk-link" onClick={onAgain}>Try again</button> : null}</p>;
  return late ? <span className={className} role="status" data-testid="as-of">{`As of ${clock(at, now)}`}<span style={HIDDEN}>. Reading what is new.</span></span> : null;
}
