import { KindIcon, getKind } from '../domain';
import { phoneTime, tintOf } from '../mobile-lists/phone-row';
import '../mobile-lists/phone-list.css';
import './phone-page.css';

export interface PhoneLinkRowProps {
  kind: string;
  title: string;
  /** When it last moved. */
  at: string;
  now: number;
  onOpen(): void;
}

/** Another entity on a phone page, one tap from its own: its mark, its name, what it is and when it last moved. */
export function PhoneLinkRow({ kind, title, at, now, onOpen }: PhoneLinkRowProps) {
  const time = phoneTime(at, now);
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
          <span className="pl-meta">{getKind(kind).label}</span>
        </span>
      </span>
    </button>
  );
}
