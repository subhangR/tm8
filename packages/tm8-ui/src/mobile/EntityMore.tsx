/**
 * MORE, of an open entry on the phone: what a laptop has in the strip beside it. One word at the right end of the header,
 * at the same place on every entry, and a sheet of rows in words: its messages and its links with their numbers, and what
 * can be done with it. It took the place of a round button that lay over the page and threw its rows over the text.
 *
 * It knows rows and nothing else. Which there are is the registry's answer (`panelMenuItems`), and what one does is its
 * host's, so no type and no action is named here. What cannot be done now stands under the others and says why.
 *
 * Off the phone it is nothing at all: `useMobileSurface().oneSurface` is false there, and a host may mount it without asking.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { WORDS } from '../domain/words';
import { Row, Rows } from '../kit';
import { useOpenAfterClose } from '../stores/overlayHistory';
import { MobileSheet } from './MobileSheet';
import { useMobileSurface } from './surface';

export interface EntityMoreItem {
  /** Its own name for a test and for the host. Never read here. */
  readonly id: string;
  readonly label: string;
  /** How many there are; none is not drawn. */
  readonly count?: number;
  /** Why it cannot be done now. With it the row is no button. */
  readonly reason?: string;
  readonly onSelect?: () => void;
}

export interface EntityMoreProps {
  readonly items: readonly EntityMoreItem[];
  /** What the rows are about, for a screen reader: "Task". */
  readonly label: string;
}

export function EntityMore({ items, label }: EntityMoreProps) {
  const { oneSurface, headerHost } = useMobileSurface();
  const [open, setOpen] = useState(false);
  /* What a row opens is often a sheet itself, or a page: it waits until this one has taken its step out of the history. */
  const openAfter = useOpenAfterClose(open);
  if (!oneSurface) return null;

  const button = (
    <button type="button" className="mobile-header__new" aria-haspopup="dialog" aria-expanded={open} data-testid="entity-more" onClick={() => setOpen(true)}>
      {WORDS.more}
    </button>
  );
  const rows = [...items.filter(({ reason }) => reason === undefined), ...items.filter(({ reason }) => reason !== undefined)];
  return (
    <>
      {headerHost ? createPortal(button, headerHost) : button}
      {open ? (
        <MobileSheet title={WORDS.more} size="content" onDismiss={() => setOpen(false)} testId="entity-more-sheet">
          <div className="mobile-new-rows">
            <Rows label={label}>
              {rows.map(({ id, label: word, count, reason, onSelect }) => (
                <Row
                  key={id}
                  title={word}
                  {...(reason === undefined ? {} : { detail: reason })}
                  {...(count ? { aside: count.toLocaleString('en') } : {})}
                  {...(reason === undefined && onSelect ? { onOpen: () => { openAfter(onSelect); setOpen(false); } } : {})}
                  testId={`entity-more-${id}`}
                />
              ))}
            </Rows>
          </div>
        </MobileSheet>
      ) : null}
    </>
  );
}
