/**
 * THE TOP (28 December 2026): one component on every screen of the laptop.
 *
 *   tm8  space ▾  |  what this screen holds: the open tabs, or its name and its own controls  |  Search   New
 *
 * Its ends never change, so a person finds the space, Search and New at the same spot wherever they are. Only the
 * middle belongs to the screen. Before, seven screens drew one kind of band and six another, with a second tm8 mark.
 */
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { WORDS } from '../../domain';
import { BrandMark, VectorIcon } from '../../kit';
import { useShellFrame } from './context';
import { NewMenu } from './NewMenu';
import './frame.css';

const SEARCH_ART = ['M7 2.75a4.25 4.25 0 1 1 0 8.5a4.25 4.25 0 1 1 0-8.5', 'M10.25 10.25L13.25 13.25'];
/** A panel with its left column drawn in. */
const LIST_ART = ['M2.5 3.5h11v9h-11z', 'M6 3.5v9'];

export interface AppTopProps {
  /** The middle: the tabs, or the name of the screen and what it puts beside it. */
  children?: ReactNode;
  /** The column under the top: open or put away. Absent where the screen has none. */
  list?: { open: boolean; onToggle(): void } | null | undefined;
  /** The content fills the window: the bar is away, and this brings it back. */
  onShowBar?: (() => void) | undefined;
}

/** The space as one quiet line. The classic top draws the same element as a card. */
const quietly = (switcher: ReactNode): ReactNode =>
  isValidElement<{ collapsed?: boolean; quiet?: boolean }>(switcher) ? cloneElement(switcher, { collapsed: false, quiet: true }) : switcher;

export function AppTop({ children, list, onShowBar }: AppTopProps) {
  const { gate, goHome } = useShellFrame();
  return (
    <header className="fr-top" data-testid="app-top">
      <div className="fr-top__space">
        {onShowBar ? (
          <button type="button" className="fr-tool" onClick={onShowBar} data-testid="show-bar">Show the bar</button>
        ) : (
          <>
            <button type="button" className="fr-mark" aria-label="tm8, Home" title="Home" onClick={goHome} data-testid="go-home">
              <BrandMark />
            </button>
            {quietly(gate.switcherSlot)}
          </>
        )}
      </div>
      <div className="fr-top__middle">
        {list ? (
          <button
            type="button"
            className="fr-icon"
            aria-label={list.open ? 'Hide the list' : 'Show the list'}
            aria-pressed={list.open}
            aria-keyshortcuts="Meta+\"
            title={list.open ? 'Hide the list' : 'Show the list'}
            data-testid="toggle-list"
            onClick={list.onToggle}
          >
            <VectorIcon paths={LIST_ART} size={16} />
          </button>
        ) : null}
        {children}
      </div>
      <div className="fr-top__tools">
        <button type="button" className="fr-tool fr-tool--search" aria-keyshortcuts="/" onClick={gate.openPalette} data-testid="search-button">
          <VectorIcon paths={SEARCH_ART} size={16} />
          <span className="fr-tool__word">{WORDS.search}</span>
          <kbd className="fr-keys" aria-hidden>/</kbd>
        </button>
        <NewMenu />
      </div>
    </header>
  );
}

/** The top while no space is on the screen: the space, and the person. Search and New need a space, so they wait. */
export function BootTop({ switcher, account }: { switcher: ReactNode; account?: ReactNode }) {
  return (
    <header className="fr-top fr-top--boot" data-testid="boot-top">
      <div className="fr-top__space">
        <BrandMark />
        {quietly(switcher)}
      </div>
      <div className="fr-top__middle" />
      <div className="fr-top__tools">{account}</div>
    </header>
  );
}
