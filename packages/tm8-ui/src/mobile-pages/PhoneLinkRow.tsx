import { KindIcon, getKind } from '../domain';
import { phoneTime, tintOf } from '../mobile-lists/phone-row';
import '../mobile-lists/phone-list.css';
import './phone-page.css';

export interface PhoneLinkRowProps {
  kind: string;
  title: string;
  /** What it is, in the second line. Its kind, unless told. */
  note?: string | undefined;
  /** When it last moved. */
  at?: string | undefined;
  now: number;
  onOpen(): void;
}

/** Another entity on a phone page, one tap from its own: its mark, its name, what it is and when it last moved. */
export function PhoneLinkRow({ kind, title, note, at, now, onOpen }: PhoneLinkRowProps) {
  const time = at ? phoneTime(at, now) : null;
  return (
    <button type="button" className="pl-r pp-link" data-testid="phone-linked-row" onClick={onOpen}>
      <span className={`pl-g pl-g--${tintOf(kind)}`} aria-hidden>
        <KindIcon kind={kind} size={18} />
      </span>
      <span className="pl-b">
        <span className="pl-l1">
          <span className="pl-t">{title || 'Untitled'}</span>
          {time ? (
            <time className="pl-tm" dateTime={at}>
              {time}
            </time>
          ) : null}
        </span>
        <span className="pl-l2">
          <span className="pl-meta">{note ?? getKind(kind).label}</span>
        </span>
      </span>
    </button>
  );
}
