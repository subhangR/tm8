import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { actionGlyph, deferredActions, getKind, KindIcon, oldNamesOf, plainName, typeWords, WORDS, type ActionContext } from '../domain';
import { ReasonNote } from '../panels/honesty/ReasonNote';
import { wordsOf } from './useSpaceSearch';
import './palette.css';
import './shortcuts.css';

/**
 * SEARCH ("/", ⌘K, and the button in the top): entries of this space, places to go, and things to make.
 *
 * It narrows as you type. A row stays while every word that was typed is in its name, or in a name it had before:
 * "session" finds Agents. Before anything is typed it shows what changed last, then every place there is.
 *
 * THE ORDER IS FIXED: places, then things to make, then entries. The first two are known at once, and the entries come
 * from the server a moment later, below them, so no row moves under the finger that is about to press Enter.
 *
 * WHAT IS NOT BUILT YET IS SAID ONLY TO WHOEVER LOOKS FOR IT. Those rows come from the registry's own list of deferred
 * actions, each with its reason. The arrow keys skip them and a press does nothing.
 *
 * An entry a person may not see is left out by the server. A locked row would already tell that it exists.
 */

export interface PaletteView {
  id: string;
  label: string;
  glyph?: ReactNode;
  /** Where the row stands: a place (the default), something to make, or a file of a project. */
  group?: 'go' | 'new' | 'files';
  /** The keyboard shortcut that does the same (`g t`, `n t`, `?`). Here is where one is found. */
  hint?: string;
}

export interface CommandPaletteProps {
  open: boolean;
  /** Entries: with nothing typed what changed last, else what is called like it. */
  results: readonly EntitySummary[];
  /** How the look for entries goes; `failed`: the server did not answer. */
  state?: 'looking' | 'done' | 'failed';
  onTryAgain?: () => void;
  views: readonly PaletteView[];
  ctx: ActionContext;
  onQueryChange?: (q: string) => void;
  onOpenEntity?: (id: string, kind: string) => void;
  onOpenView?: (id: string) => void;
  onDismiss?: () => void;
}

interface Row {
  key: string;
  label: string;
  glyph: ReactNode;
  /** At the far end: the type of an entry. */
  type?: string;
  hint?: string | undefined;
  open(): void;
}

export function CommandPalette({ open, results, state = 'done', onTryAgain, views, ctx, onQueryChange, onOpenEntity, onOpenView, onDismiss }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  /* The row by its key and not by its place: rows come in below while a person reads. */
  const [chosen, setChosen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const typed = query.trim() !== '';

  const places = useMemo(() => {
    const words = wordsOf(query);
    return views.filter((view) => {
      const names = [view.label, ...oldNamesOf(view.label)].join(' ').toLowerCase();
      return words.every((word) => names.includes(word));
    });
  }, [views, query]);
  const later = useMemo(() => {
    const words = wordsOf(query);
    if (words.length === 0) return [];
    return deferredActions().filter((action) => words.every((word) => action.label.toLowerCase().includes(word)));
  }, [query]);

  /* The keyboard is in the field while it is open, and what was typed last time is gone. */
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setQuery('');
      setChosen(null);
      onQueryChange?.('');
      input.current?.focus();
    }
    wasOpen.current = open;
  }, [open, onQueryChange]);

  const viewRow = (view: PaletteView): Row => ({
    key: view.id, label: view.label, glyph: view.glyph, hint: view.hint, open: () => onOpenView?.(view.id),
  });
  const entries = results.map((entry): Row => ({
    key: entry.id, label: plainName(entry), glyph: <KindIcon kind={entry.kind} size={16} />, type: typeWords(getKind(entry.kind)).one,
    open: () => onOpenEntity?.(entry.id, entry.kind),
  }));
  const of = (group: NonNullable<PaletteView['group']>) => places.filter((view) => (view.group ?? 'go') === group).map(viewRow);
  const groups: { name: string; rows: Row[] }[] = (typed
    ? [{ name: 'Go to', rows: of('go') }, { name: WORDS.new, rows: of('new') }, { name: 'In this space', rows: entries }, { name: 'Project files', rows: of('files') }]
    : [{ name: 'Recent', rows: entries }, { name: 'Go to', rows: of('go') }, { name: WORDS.new, rows: of('new') }]
  ).filter((group) => group.rows.length > 0);
  const rows = groups.flatMap((group) => group.rows);
  const at = Math.max(0, rows.findIndex((row) => row.key === chosen));
  const current = rows[at];

  useEffect(() => {
    if (open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, chosen]);

  if (!open) return null;

  const choose = (row: Row | undefined) => {
    if (!row) return;
    row.open();
    onDismiss?.();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation(); // Esc closes this window only.
      onDismiss?.();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = rows[Math.min(rows.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))];
      if (next) setChosen(next.key);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(current);
    }
  };

  return (
    <div className="pal-scrim" data-testid="command-palette-scrim" onMouseDown={onDismiss}>
      <div className="pal" role="dialog" aria-modal="true" aria-label={WORDS.search} data-testid="command-palette" onMouseDown={(event) => event.stopPropagation()} onKeyDown={onKeyDown}>
        <input
          ref={input}
          className="pal__input"
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder="Search this space"
          aria-label="Search this space"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={current ? `${id}-${current.key}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setChosen(null);
            onQueryChange?.(event.target.value);
          }}
        />
        <div ref={list} className="pal__results" id={`${id}-list`} role="listbox" aria-label="Results" aria-busy={state === 'looking'}>
          {groups.map((group) => (
            <div key={group.name} role="group" aria-label={group.name}>
              <div className="pal__group">{group.name}</div>
              {group.rows.map((row) => (
                <div
                  key={row.key}
                  id={`${id}-${row.key}`}
                  className={row === current ? 'pal__row pal__row--selected' : 'pal__row'}
                  role="option"
                  aria-selected={row === current}
                  tabIndex={-1}
                  data-testid="palette-row"
                  onPointerMove={() => setChosen(row.key)}
                  onClick={() => choose(row)}
                >
                  <span className="pal__row-glyph" aria-hidden>{row.glyph}</span>
                  <span className="pal__row-label">{row.label}</span>
                  {row.type ? <span className="pal__row-meta">{row.type}</span> : null}
                  {row.hint ? <kbd className="pal__row-keys" aria-label={`Shortcut ${row.hint}`} data-testid="palette-row-shortcut">{row.hint}</kbd> : null}
                </div>
              ))}
            </div>
          ))}
          {later.length > 0 ? (
            <div role="group" aria-label="Not available yet">
              <div className="pal__group">Not available yet</div>
              {later.map((action) => {
                const availability = action.availability(ctx);
                const reason = availability.kind === 'disabled' ? availability.reason : 'Not available yet';
                return (
                  <div key={action.id} className="pal__row pal__row--disabled" data-testid="palette-disabled-row" aria-disabled="true">
                    <span className="pal__row-glyph" aria-hidden>{actionGlyph(action)}</span>
                    <span className="pal__row-label">{action.label}</span>
                    {/* The whole reason, by hover, focus or tap: the arrow keys never come here. */}
                    <ReasonNote className="pal__row-reason" reason={reason} label={`Why ${action.label} is not available yet`} testid="palette-disabled-reason">Why</ReasonNote>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
        {state === 'failed' ? (
          <p className="pal__note" role="status">
            The server did not answer, so entries of this space may be missing here.
            {onTryAgain ? <button type="button" className="pal__again" onClick={onTryAgain}>{WORDS.tryAgain}</button> : null}
          </p>
        ) : typed && state === 'done' && rows.length === 0 && later.length === 0 ? (
          <p className="pal__note" role="status">{`Nothing here is called “${query.trim()}”.`}</p>
        ) : null}
      </div>
    </div>
  );
}
