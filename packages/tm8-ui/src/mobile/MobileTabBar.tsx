/**
 * THE PHONE'S BAR (28 December 2026): Home, Needs you, two types of the person's own, More.
 *
 * On 19 August 2026 a bar of five was taken away, because it reached five of 31 places and cost its height on every
 * screen. This one answers both. Its last place is More, the drawer, which has all of them. And it stands only where a
 * person chooses where to go: an open entry or a chat has the whole height, with ‹ in its header (`MobileShell`).
 *
 * Five places of 68 by 56 at 390 wide, 8 apart: over the floor of a thumb, 44 by 44.
 */
import type { ReactNode } from 'react';
import './mobile-tabbar.css';

export interface MobilePlace {
  id: string;
  word: string;
  icon: ReactNode;
  /** It is on the screen now. */
  current: boolean;
  /** How much waits there; null while tm8 does not know. */
  count?: number | null;
  /** The number in words, for a screen reader. */
  says?: string;
  /** The page on the screen says the same number in its own way: here it is only written, not called out. */
  quiet?: boolean;
  /** It opens a layer over the page and does not leave it. */
  opens?: 'dialog';
  open(): void;
}

export function MobileTabBar({ places }: { places: readonly MobilePlace[] }) {
  return (
    <ul className="mobile-bar" data-testid="mobile-bar">
      {places.map((place) => {
        const number = place.count ? (place.count > 99 ? '99+' : String(place.count)) : null;
        return (
          <li key={place.id}>
            <button
              type="button"
              className="mobile-bar__place"
              aria-current={place.current ? 'page' : undefined}
              aria-haspopup={place.opens}
              aria-label={number && place.says ? `${place.word}, ${place.says}` : undefined}
              data-testid={`mobile-place-${place.id}`}
              onClick={place.open}
            >
              <span className="mobile-bar__icon" aria-hidden>
                {place.icon}
                {number ? <span className="mobile-bar__count" data-quiet={place.quiet || undefined}>{number}</span> : null}
              </span>
              <span className="mobile-bar__word">{place.word}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
