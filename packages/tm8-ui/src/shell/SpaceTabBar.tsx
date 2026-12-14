/**
 * SpaceTabBar — the top row: product mark, the server⋄space switcher slot,
 * the top-level TABS, the UI-2.0 door, palette hint, and the account menu.
 *
 * REVISION 22 (task 01a0dc6d, owner-ruled 2026-09-26). THE VIEW SWITCHER.
 * Home, Work, Board and Graph are VIEWS of one space, so they leave the tab
 * row for one segmented pill (`viewTabs`) that leads the centre zone; Craft,
 * Settings and Help follow as plain tabs. The partition is the HOST's, by
 * group id, client-side — no MenuConfig change. Below a container width the
 * pill folds into a `<select>` (see rungs 5–6 in `shell.css`). While the pill
 * shows, its segments are `role="tab"` inside the one "Screens" tablist, so
 * all seven destinations read as one row. Folded, the tablist holds only the
 * plain tabs and the four views are the separate "View" combobox beside it.
 *
 * REVISION 21 (task 01a07a56, owner-ordered 2026-09-07). THE ROW IS A GRID.
 *
 * WHAT WAS WRONG, MEASURED RATHER THAN ASSERTED. `shell.css` carried ZERO
 * `@media` and zero `@container` rules for this bar, so nothing in it could
 * shrink, ellipsise or fold: its MINIMUM INTRINSIC WIDTH was 1167 CSS px at
 * every viewport. `styles/app.css` scales the whole app by `zoom: 1.1`, so the
 * real budget is `viewport ÷ 1.1` and the bar began overflowing at a viewport
 * of 1284 — between a 1366 px Windows laptop (fine) and a 1280 px MacBook
 * (broken), which is exactly the report. With nothing shrinkable, all overflow
 * was absorbed by whatever came LAST in the DOM, so the first control to leave
 * the screen was the account menu.
 *
 * FOUR CHANGES, IN THE ORDER THEY MATTER:
 *
 *  1. THREE ZONES ON A GRID — `minmax(0, 1fr) auto minmax(0, 1fr)`. The centre
 *     column is the tab group, centred on the BAR rather than on whatever the
 *     left side measures. A `flex: 1` spacer cannot centre, which is why the
 *     tabs sat at x=310–807 in a 1745 px bar. The `minmax(0, …)` side tracks
 *     are what permit their contents to ellipsise instead of push.
 *  2. A LADDER, in `shell.css`, driven by CONTAINER queries on this bar's own
 *     inline size rather than viewport media queries — so no breakpoint has to
 *     be divided by 1.1, and none of them move if the `zoom` experiment is ever
 *     retuned. The sacrifice order is written down there and is the REVERSE of
 *     what DOM order used to impose.
 *  3. THREE UTILITIES MOVED into the account menu (Inbox, prompts, Copy link),
 *     taking the bar's minimum intrinsic width from 1167 to 915 CSS px. See
 *     `hostsUtilities` below for the state where they stay.
 *  4. THE UI-2.0 DOOR IS GONE, control and all (owner, 2026-09-07: "delete the
 *     Swutch to UI 2.0 in the Bar"). It was the widest object in the row —
 *     `DisabledAction` renders its reason as inline prose, 618 CSS px at 1920
 *     and 168 px TALL inside a 36 px bar, spilling down over the page at every
 *     width. An intermediate revision kept it and clamped the prose; the owner
 *     saw that and still wanted it out. The alternate package kept its own
 *     `UiVersionReturn` ("Back to UI 1.0") so anyone who reached `/ui-2.0/` by
 *     typing the URL could still click their way back — the forward door was
 *     removed, never the way out. Both are moot since 2026-09-15: that package
 *     is deleted and `/ui-2.0/` is an ordinary 404.
 *
 * REVISION 20 (Help/top-tab ruling, 2026-08-20): the shipped row is exactly
 * Home | Work | Board | Craft | Graph | Settings | Help. Board is the client-
 * owned Board v2 route tab; legacy Board and Files remain valid views without
 * shipping in the default spine. Help is the final tab, so the old dedicated
 * `?` control is retired below.
 *
 * REVISION 12 (top-tab ruling R1/R2, 2026-08-15): the identity block moved
 * HERE from the rail head, and the menu's GROUPS render as top-level tabs —
 * the exact group set has evolved since. The single-home rule
 * survives with a new address: identity is still ONE control (`switcherSlot`,
 * occupied by `SpaceSwitcher`), never a server chip beside a space list — the
 * old read-only server label is NOT restored. The rail below stops listing
 * groups and renders only the active tab's contents.
 *
 * The tabs are DATA-DRIVEN from the resolved MenuConfig's groups (the host
 * maps them); this component hardcodes no tab names. `tabs` absent renders no
 * tablist, so a bar without a host keeps the r11 product-bar shape.
 *
 * THE MARK IS A DOOR to the conversation surface: with `onGoHome` wired the
 * product mark becomes a button back to it. Left unwired it stays inert text,
 * so every bar rendered without a host is unchanged.
 *
 * It arrived in revision 13, when the `home` group was retired and the mark
 * was the ONLY way back. Revision 14 restored that tab (as Chats), so the mark
 * is now a SECOND door — kept deliberately, because a clickable product mark
 * is a convention people already try, and the objection 13 raised was never to
 * this button. What holds is that it is not a TAB: it never reads current, so
 * it cannot disagree with the tab row about where you are.
 *
 * REVISION 11 (single-home ruling, 2026-08-14): the server chip and the space
 * tablist left this bar for the rail's identity block. R1 moves that block
 * into the bar — the ruling's ONE-home invariant holds; only the address
 * changed. The name `SpaceTabBar` survives for continuity of tests and
 * imports.
 *
 * THE BELL is Inbox's new door. Inbox left the menu rail because its rows
 * already feed the Home page's NEEDS YOU / MENTIONS sections — a rail row, a
 * home section AND a bar control would be three doors to one fact; the chrome
 * keeps the one that is visible from every screen. No count rides on it
 * deliberately: the bar has no honest per-viewer unseen read today, and a
 * fabricated zero would assert "nothing wants you" about a fact nobody
 * measured.
 *
 * D1 — THE ◐ THEME TOGGLE IS NOT BUILT. The T0-1 canvas still draws one
 * (the canvas is byte-unchanged), but the Round-2 amendment retires it: theme's
 * one home is the account menu (T3-3), with a command-palette fast path. The
 * amendment supersedes the pixels, so this component renders no toggle and the
 * test suite asserts its ABSENCE — a regression that "restores" it to match the
 * canvas would be restoring a retired control.
 */
import type { ReactNode } from 'react';
import { BrandMark } from '../kit';

/** One top-level tab — a menu GROUP, mapped by the host. */
export interface ShellTab {
  id: string;
  label: string;
  /** Decorative mark drawn before the label — the View switcher's segments carry one. */
  glyph?: ReactNode;
}

export interface SpaceTabBarProps {
  /**
   * The identity block — `SpaceSwitcher`, mounted by the host (R1). A slot
   * for the same reason `accountSlot` is one: the bar has no business knowing
   * how servers are listed or what a space switch resets. Left undefined the
   * bar simply has no identity control, which is every pre-R1 test.
   */
  switcherSlot?: ReactNode;
  /** The workspace switcher, beside the space name (API doc 01a115c4 §10). */
  workspaceSwitcherSlot?: ReactNode;
  /**
   * The top-level tabs, derived from the resolved menu config's groups (R2).
   * Data, not chrome: the bar never invents a tab. Absent → no tablist.
   */
  tabs?: readonly ShellTab[];
  /**
   * THE VIEW SWITCHER (task 01a0dc6d, owner-ruled 2026-09-26). Home, Work,
   * Board and Graph are four VIEWS of one space rather than four places, so
   * they render as one segmented pill leading the tab row; `tabs` (Craft,
   * Settings, Help and any custom group) follow it as ordinary tabs. The host
   * decides the partition — this bar still never invents a destination.
   * Absent or empty → no pill, exactly the pre-switcher row.
   */
  viewTabs?: readonly ShellTab[];
  /** Which tab reads as current — the group owning the active target. */
  activeTabId?: string | null;
  onSelectTab?(id: string): void;
  /**
   * Back to the conversation surface — the mark's verb (revision 13). Absent
   * ⇒ the mark is inert text, exactly as it was before Home became the
   * container.
   */
  onGoHome?(): void;
  /** Opens the Inbox screen — the bell. Absent, the bell renders disabled. */
  onOpenInbox?(): void;
  /** Account menu — theme's home per D1. */
  onOpenAccount?(): void;
  onOpenPalette?(): void;
  /**
   * Opens the prompt catalog — every system prompt tm8 sends an agent.
   * Optional like the rest of the bar's callbacks, so a bar rendered without a
   * host (every existing shell test) simply does not show the control.
   */
  onOpenPrompts?(): void;
  /** Monogram for the account avatar. */
  accountInitial?: string;
  /**
   * Replaces the avatar button when supplied (T3-3, user-ordered 2026-07-29):
   * the host mounts the real account menu here, which carries the signed-in
   * name, the theme control and sign-out. Left undefined the bar keeps the
   * avatar fallback below, so a bar rendered without an auth gate — every
   * existing shell test, and the app before anyone signs in — is unchanged.
   */
  accountSlot?: ReactNode;
  /**
   * COPY LINK for whatever is currently on screen.
   *
   * A slot, not a rendered control: the bar has no business knowing how a link
   * is built or what a clipboard refusal looks like. Left undefined the bar is
   * unchanged, so every existing shell test and a bar rendered with no host
   * keep working.
   */
  shareSlot?: ReactNode;
  /**
   * THE STATUS STRIP, IN THIS ROW (owner, 2026-09-26: "both of them collapse
   * into a single row"). When supplied, the tabs leave the centre and follow
   * the switcher on the LEFT, and this slot leads the RIGHT zone ahead of the
   * palette hint and the account menu. Absent → the three-zone bar with the
   * tabs centred, exactly as before, so every existing shell test and the
   * legacy bar are unchanged.
   */
  statusSlot?: ReactNode;
}

export function SpaceTabBar(props: SpaceTabBarProps) {
  /* R21 — WHERE THE THREE UTILITIES RENDER, and why it is a condition rather
     than a deletion.

     Inbox, the prompt catalog and Copy link moved into the account menu. But
     `AccountMenu` renders NOTHING without a gate (deliberately: a menu with no
     account and no sign-out verb is the enabled-inert defect this package tore
     out once already), and the host passes `accountSlot` only when there IS an
     account. In that state the bar falls back to `shell-tabbar__avatar`, which
     is a THEME TOGGLE and not a menu — so a plain move would have made all
     three verbs unreachable from chrome for a viewer with no account, in the
     name of "no loss of functionality".

     So the bar keeps them exactly when there is no menu to hold them. One
     control, one home, always reachable — and no state where a verb is drawn
     twice. */
  const hostsUtilities = !props.accountSlot;
  const views = props.viewTabs ?? [];
  const tabs = props.tabs ?? [];
  const activeView = views.find((tab) => tab.id === props.activeTabId) ?? null;
  const renderTab = (tab: ShellTab) => {
    const active = tab.id === props.activeTabId;
    return (
      <button
        key={tab.id}
        type="button"
        role="tab"
        aria-selected={active}
        className={`shell-tabbar__tab ${active ? 'shell-tabbar__tab--active' : ''}`}
        onClick={() => props.onSelectTab?.(tab.id)}
      >
        {tab.glyph ? (
          <span className="shell-tabbar__tab-glyph" aria-hidden="true">
            {tab.glyph}
          </span>
        ) : null}
        {tab.label}
      </button>
    );
  };

  return (
    <header
      className={`shell-tabbar shell-tabbar--r21${props.statusSlot ? ' shell-tabbar--with-status' : ''}`}
      data-testid="space-tab-bar"
    >
      {/* LEFT ZONE. `minmax(0, 1fr)` in the grid, so its contents ellipsise
          rather than push the tabs off centre. */}
      <div className="shell-tabbar__zone shell-tabbar__zone--lead">
        {props.onGoHome ? (
          <button
            type="button"
            className="shell-tabbar__mark shell-tabbar__mark--door"
            data-testid="go-home"
            aria-label="sadhan — back to conversations"
            title="Back to conversations"
            onClick={props.onGoHome}
          >
            <BrandMark />
          </button>
        ) : (
          <div className="shell-tabbar__mark" aria-label="sadhan">
            <BrandMark />
          </div>
        )}

        {props.switcherSlot ?? null}
        {props.workspaceSwitcherSlot ?? null}
      </div>

      {/* CENTRE ZONE — the `auto` column between two equal `1fr` tracks, which
          is what makes the tabs centred ON THE BAR rather than on whatever the
          left side happens to measure. A flex spacer cannot do this; that is
          the whole reason the row became a grid. */}
      <div className="shell-tabbar__zone shell-tabbar__zone--centre">
        {/* THE NARROW FORM OF THE SWITCHER. Hidden by `shell.css` until the
            bar's container query folds the pill; then this is the one visible
            View control. `display: none` removes whichever form is folded
            from the accessibility tree, so a viewer only ever meets one. */}
        {views.length > 0 ? (
          <select
            className="shell-tabbar__views-select"
            data-testid="top-view-switcher-select"
            aria-label="View"
            value={activeView ? activeView.id : ''}
            onChange={(event) => {
              if (event.target.value) props.onSelectTab?.(event.target.value);
            }}
          >
            {/* Craft, Settings or Help is current: no view is, and the select
                says so rather than claiming the first one. */}
            {activeView ? null : (
              <option value="" disabled>
                View
              </option>
            )}
            {views.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.label}
              </option>
            ))}
          </select>
        ) : null}
        {views.length > 0 || tabs.length > 0 ? (
          <nav className="shell-tabbar__tabs" role="tablist" aria-label="Screens">
            {views.length > 0 ? (
              <div className="shell-tabbar__views" role="none" data-testid="top-view-switcher">
                {views.map(renderTab)}
              </div>
            ) : null}
            {tabs.map(renderTab)}
          </nav>
        ) : null}
      </div>

      {/* RIGHT ZONE. */}
      <div className="shell-tabbar__zone shell-tabbar__zone--trail">
        {props.statusSlot ?? null}

        {/* THE PALETTE HINT STAYS IN THE BAR while the utilities leave, and
            deliberately: it is the one control whose job is to reach the
            others. Folding three verbs into a menu is only safe while there is
            a visible, always-present way to reach every verb by name. */}
        <button type="button" className="shell-tabbar__palette" onClick={props.onOpenPalette}>
          <span className="shell-tabbar__palette-full">/ palette · </span>⌘K
        </button>

        {hostsUtilities && props.onOpenPrompts ? (
          <button
            type="button"
            className="shell-tabbar__prompts"
            onClick={props.onOpenPrompts}
            data-testid="open-prompts"
            title="System prompts — everything sadhan says to an agent"
          >
            prompts
          </button>
        ) : null}

        {/* The bell keeps the D28 posture when no host wired it: focusable,
            aria-disabled, with the reason on it — never hidden. */}
        {hostsUtilities ? (
          <button
            type="button"
            className="shell-tabbar__bell"
            data-testid="open-inbox"
            aria-disabled={props.onOpenInbox ? undefined : 'true'}
            aria-label="Inbox"
            title={
              props.onOpenInbox ? 'Inbox — what wants you' : 'Inbox is unavailable without a host'
            }
            onClick={props.onOpenInbox ?? ((event) => event.preventDefault())}
          >
            <span aria-hidden="true">◹</span>
          </button>
        ) : null}

        {hostsUtilities ? (props.shareSlot ?? null) : null}

        {/* D1: no ◐ toggle here. Theme lives in the account menu. THAT MENU NOW
            EXISTS and arrives through `accountSlot` — the fallback below is only
            for a bar rendered WITHOUT one, and while that is the case the label
            keeps saying the true thing: this button toggles the theme. */}
        {props.accountSlot ?? (
          <button
            type="button"
            className="shell-tabbar__avatar"
            onClick={props.onOpenAccount}
            aria-label="Toggle theme"
            title="Toggle theme"
          >
            {props.accountInitial ?? '·'}
          </button>
        )}
      </div>
    </header>
  );
}
