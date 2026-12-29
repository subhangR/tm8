/**
 * FIND SOMETHING IN THIS SPACE, by words in its title: one field, one list.
 *
 * Used wherever the chat takes an entry of the space: with a message (＋), kept
 * with the chat (the list of what it made), as a memory for an agent it may start.
 * The arrows move, Enter picks, and the focus stays in the field.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { KindIcon, getKind } from '../domain';
import { typeWords } from '../domain/words';
import { ComposerIcon } from './composer/ComposerIcons';
import { CHAT_WORDS } from './words';

/** The search waits this long after the last key. */
const WAIT_MS = 200;

export interface EntryPickerProps {
  /** What the field asks for. */
  label?: string;
  search: (text: string) => Promise<readonly EntitySummary[]>;
  onPick: (entry: EntitySummary) => void;
  /** Already there: shown, and not to be picked again. */
  taken?: (entry: EntitySummary) => boolean;
  /** Take the focus on opening. Off where the keyboard of a phone would cover the page. */
  focus?: boolean;
  onCancel?: () => void;
  testId: string;
}

export function EntryPicker({
  label = CHAT_WORDS.findEntry, search, onPick, taken, focus = true, onCancel, testId,
}: EntryPickerProps) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<readonly EntitySummary[] | 'searching' | 'failed' | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const ask = useRef(search);
  ask.current = search;
  const words = text.trim();
  useEffect(() => {
    setActive(0);
    if (words === '') { setFound(null); return undefined; }
    setFound('searching');
    let live = true;
    const timer = setTimeout(() => {
      ask.current(words).then((rows) => { if (live) setFound(rows); }, () => { if (live) setFound('failed'); });
    }, WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [words]);
  const rows = Array.isArray(found) ? found as readonly EntitySummary[] : [];
  const isTaken = (entry: EntitySummary) => taken?.(entry) ?? false;
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && onCancel) onCancel();
    else if (event.key === 'ArrowDown' && rows.length) setActive((at) => (at + 1) % rows.length);
    else if (event.key === 'ArrowUp' && rows.length) setActive((at) => (at + rows.length - 1) % rows.length);
    else if (event.key === 'Enter') { const entry = rows[active]; if (entry && !isTaken(entry)) onPick(entry); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const optionId = (index: number) => `${listId}-${String(index)}`;
  return (
    <div data-testid={testId}>
      <input
        type="search"
        role="combobox"
        className="tch-find__field"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-activedescendant={rows[active] ? optionId(active) : undefined}
        autoFocus={focus}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {found === 'searching' ? <p className="tch-menu__note" role="status">{CHAT_WORDS.searching}</p>
        : found === 'failed' ? <p className="tch-menu__note" role="alert">{CHAT_WORDS.searchFailed}</p>
        : found !== null && rows.length === 0 ? <p className="tch-menu__note" role="status">{CHAT_WORDS.nothingFound}</p> : null}
      <div role="listbox" id={listId} aria-label={label} className="tch-choices">
        {rows.map((entry, index) => {
          const there = isTaken(entry);
          return (
            <button
              key={entry.id}
              id={optionId(index)}
              type="button"
              role="option"
              tabIndex={-1}
              className="tch-choice"
              aria-selected={index === active}
              aria-disabled={there || undefined}
              data-active={index === active || undefined}
              data-testid={`${testId}-result`}
              onClick={() => { if (!there) onPick(entry); }}
            >
              <KindIcon kind={entry.kind} size={16} className="tch-choice__icon" />
              <span className="tch-choice__text"><span className="tch-choice__name">{entry.title || typeWords(getKind(entry.kind)).one}</span></span>
              <span className="tch-choice__hint">{there ? CHAT_WORDS.alreadyHere : typeWords(getKind(entry.kind)).one}</span>
              {there ? <ComposerIcon name="check" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
