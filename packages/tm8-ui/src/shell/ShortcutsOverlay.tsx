/**
 * THE SHORTCUT HELP OVERLAY (`?`, task 01a113aa).
 *
 * Rendered straight from the keyboard contract's `BINDINGS`, so a row added
 * there is listed here with no second list to drift. Two filters keep it
 * honest: a Mod chord the browser owns on this platform is not advertised
 * (R8-3), and the focus-layer rows the shell never activates are left out —
 * a help screen naming a key that does nothing is the same defect as a dead
 * button.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BAR_TYPES, WORDS } from '../domain';
import {
  BINDINGS,
  BINDING_GROUPS,
  PIN_REF_PREFIX,
  bindingGroup,
  isAdvertised,
  type Binding,
  type BindingGroup,
  type Platform,
} from '../keyboard';
import { isPinnedRailEnabled } from '../tab-workspace/view/navigatorFlag';
import './palette.css';
import './shortcuts.css';

/**
 * Focus-layer rows that fire only where a surface handles them itself: the
 * Work browser's row cursor and the board. The rest of layer 5 (`p` pin, `f`
 * search, `Esc` pop, `Mod+Enter`) needs a `focusScope` the shell does not
 * set, so it is not advertised.
 */
const LIVE_FOCUS_ROWS: ReadonlySet<string> = new Set([
  'list.next.j',
  'list.prev.k',
  'list.next.arrow',
  'list.prev.arrow',
  'list.open',
  'list.launch',
  'list.status.prev',
  'list.status.next',
  'board.colPrev.arrow',
  'board.colNext.arrow',
  'board.movePrev',
  'board.moveNext',
]);

/** Rows that restate another row (Esc on a modal, Mod+K inside a field). */
const DUPLICATE_ROWS: ReadonlySet<string> = new Set(['modal.close', 'text.palette', 'board.colPrev.h', 'board.colNext.l']);

function platformOf(): Platform {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'mac' : 'other';
}

/** `Mod+Alt+W` → `⌘ ⌥ W` on a Mac, `Ctrl Alt W` elsewhere; `n t` → `n` `t`. */
export function keyCaps(keys: string, platform: Platform): string[] {
  return keys.split(' ').flatMap((part) =>
    part.length > 1 && part.includes('+')
      ? part.split('+').map((cap) =>
          cap === 'Mod' ? (platform === 'mac' ? '⌘' : 'Ctrl') : cap === 'Alt' && platform === 'mac' ? '⌥' : cap,
        )
      : [part],
  );
}

/** `l 5` to `l 9` name types past the four on the bar, where there is nothing to count them on. */
const pastTheBar = (b: Binding): boolean =>
  isPinnedRailEnabled() && b.ref?.startsWith(PIN_REF_PREFIX) === true && Number(b.ref.slice(PIN_REF_PREFIX.length)) > BAR_TYPES;

export function helpRows(platform: Platform): { group: BindingGroup; rows: Binding[] }[] {
  const shown = BINDINGS.filter(
    (b) =>
      isAdvertised(b, platform) &&
      !DUPLICATE_ROWS.has(b.id) &&
      !pastTheBar(b) &&
      // The launch card answers its own keys, so all of its rows are live.
      (b.layer !== 'focus' || LIVE_FOCUS_ROWS.has(b.id) || bindingGroup(b) === 'Launch'),
  );
  return BINDING_GROUPS.map((group) => ({ group, rows: shown.filter((b) => bindingGroup(b) === group) })).filter(
    (section) => section.rows.length > 0,
  );
}

/** What a group is called. The two notes say why a key would do nothing. */
const GROUP: Readonly<Record<BindingGroup, { name: string; note?: string }>> = {
  Focus: { name: 'Out of a field', note: 'Single keys do nothing while you type.' },
  Lists: { name: 'Lists' },
  Workspace: { name: 'Tabs' },
  Create: { name: WORDS.new },
  Launch: { name: WORDS.startAgent, note: 'They work once Esc has left the text.' },
  Navigate: { name: 'Go to' },
  General: { name: 'Everywhere' },
};

export function ShortcutsOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const platform = useMemo(platformOf, []);
  const sections = useMemo(() => helpRows(platform), [platform]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    inputRef.current?.focus();
  }, [open]);

  if (!open) return null;
  const q = query.trim().toLowerCase();
  const visible = sections
    .map((section) => ({
      ...section,
      rows: q
        ? section.rows.filter((b) => b.label.toLowerCase().includes(q) || b.keys.toLowerCase().includes(q))
        : section.rows,
    }))
    .filter((section) => section.rows.length > 0);

  return (
    <div className="pal-scrim" data-testid="shortcuts-scrim" onMouseDown={onClose}>
      <div
        className="pal kbh"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        data-testid="shortcuts-overlay"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation(); // Esc closes THIS surface only
          onClose();
        }}
      >
        <input
          ref={inputRef}
          className="pal__input"
          value={query}
          placeholder="Keyboard shortcuts"
          aria-label="Filter keyboard shortcuts"
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="kbh__body">
          {visible.length === 0 ? <p className="pal__empty">No shortcut matches “{query}”.</p> : null}
          {visible.map((section) => (
            <section key={section.group} aria-label={GROUP[section.group].name}>
              <div className="pal__group">{GROUP[section.group].name}</div>
              {GROUP[section.group].note && !q ? <p className="kbh__note">{GROUP[section.group].note}</p> : null}
              <ul className="kbh__list">
                {section.rows.map((b) => (
                  <li key={b.id} className="kbh__row" data-testid="shortcut-row" data-binding={b.id}>
                    <span className="kbh__label">{b.label}</span>
                    <span className="kbh__keys">
                      {keyCaps(b.keys, platform).map((cap, i) => (
                        <kbd key={i} className="kbh__kbd">
                          {cap}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
