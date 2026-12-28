/**
 * THE WORKSPACE ACCOUNT MENU — "who am I, and how do I leave".
 *
 * User-ordered (2026-07-29): "add logout option, and show the user name on the
 * workspace. the owner name." So the TRIGGER carries the name, not just an
 * initial in a circle — the request was for the name to be visible on the
 * workspace, and a lone avatar satisfies the letter of that and not the point.
 *
 * This is the T3-3 surface (oracle 1p) as an anchored popover, sharing the
 * frame's markup and grammar. The differences from the standalone 1p frame are
 * only the ones the situation forces: it is anchored rather than staged. The
 * face and display name are the active space actor; the handle and sign-out
 * verb remain the LOCAL login account. Keeping those two identities explicit
 * avoids borrowing server authority for a browser-local credential.
 *
 * THE UTILITY GROUP (task 01a07a56, and the owner's earlier request of
 * 2026-08-31: "palatte inbox copy link and Tarakesh profile section can you
 * move inbox copy link to profile"). Inbox, the prompt catalog and Copy link
 * used to be three separate controls in the top bar. They are per-viewer
 * UTILITIES — what wants you, what tm8 says to an agent, and where you are —
 * rather than navigation, so the bar now ends at `/ palette · ⌘K` plus this
 * menu, and all three verbs live in the group directly under the identity head.
 *
 * THAT GROUP TAKES THREE INPUTS AND NOT ONE, and the split is deliberate:
 *
 *   · `onOpenInbox` — the menu OWNS this row, because it has to keep the D28
 *     posture the bell had: with no handler it is still drawn, still focusable,
 *     still named, and still carries the reason it cannot act. A host-supplied
 *     row could never be in that state — a host that renders one HAS a handler
 *     by definition — so hosting it would have quietly deleted the refusal this
 *     move is supposed to preserve.
 *   · `onOpenPrompts` — also menu-owned, but WITHOUT that posture, because the
 *     bar's prompts control never had it either: it rendered only when a host
 *     wired it. Moving a control must not silently promote it to a promise it
 *     was not making before.
 *   · `utilityRows` — for rows the menu CANNOT build. `CopyLinkControl` owns a
 *     URL codec, a clipboard refusal ladder and a manual-copy fallback, none of
 *     which an auth component has any business knowing.
 *
 * FOUR GROUPS (owner, 2026-12-21: "a cleaner menu"), each bounded by one line:
 *
 *   1. Go to      Inbox, System prompts, Space admin, Node admin, hosted rows.
 *   2. Setup      Agent tools, Account and access tokens.
 *   3. Appearance the hosted picker, or a Light / Dark switch without one.
 *   4. Account    Sign out.
 *
 * It is a DIALOG, not an ARIA menu: it holds a switch and a swatch group, and
 * a `menu` may only hold menu items. Up and Down still walk the rows, Home
 * and End jump, Escape closes and hands focus back to the trigger.
 */
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActorSummary } from '@tm8/contract';
import { Avatar, VectorIcon } from '../kit';
import { KIND_ART, VIEW_ART } from '../domain/kind-art';
import { WORDS } from '../domain/words';
import { useTheme, type Theme } from '../theme/useTheme';
import { useAuthActions } from './gate-context';
import { ACCOUNT_MENU } from './specimen';

/**
 * Row marks drawn as paths on the kit's 16px grid. They were text characters
 * (a pencil, an asterisk, a return arrow), which some systems paint as colour
 * emoji and each font sets at a different height.
 */
const MENU_ART = {
  prompts: ['M3 13l.6-2.8 7-7 2.2 2.2-7 7z', 'M9.4 4.4l2.2 2.2'],
  tools: ['M3 5h6', 'M12 5h1', 'M10.5 3.6v2.8', 'M3 11h1', 'M7 11h6', 'M5.5 9.6v2.8'],
  account: ['M10.2 3.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z', 'M8.2 8l-5 5', 'M4.6 11.6l1.4 1.4'],
  signOut: ['M6.5 3H4.2A1.2 1.2 0 0 0 3 4.2v7.6A1.2 1.2 0 0 0 4.2 13h2.3', 'M10.2 5.2L13 8l-2.8 2.8', 'M13 8H6.5'],
} as const;

export interface AccountMenuProps {
  /** Display actor in the active space; distinct from the local login account. */
  actor: ActorSummary;
  /**
   * Opt-in avatar-only trigger (the Workspace rail, design log R12): no name
   * or caret, a 32px avatar the host may scale, and an explicit accessible
   * name. Default false keeps the named trigger.
   */
  compact?: boolean;
  /** With `compact`: also draw the name beside the avatar (the expanded Workspace rail). */
  compactName?: boolean;
  /** Open the full T3-3 screen. Omitted ⇒ the row is not offered. */
  onOpenAccountScreen?: () => void;
  /** Settings, for everybody: the first row of the card. Absent ⇒ no row. */
  onOpenSettings?: () => void;
  /** Admin destinations are supplied only after the host resolves authority. */
  onOpenSpaceAdmin?: () => void;
  onOpenNodeAdmin?: () => void;
  /**
   * Re-open the guided credential setup flow. Omitted ⇒ the row is not
   * offered, the same rule every other optional row here follows: a menu item
   * that opens nothing is the enabled-inert defect this component avoids.
   */
  onOpenAgentTools?: () => void;
  /**
   * The one-line reason the tools still need attention, from `setupNudgeOf`.
   * Absent ⇒ nothing to say, and the row carries no nudge. This component does
   * NOT derive it: the gate that decides what "set up" means lives in
   * `settings-credentials/setup-gate`, and a second opinion here would be free
   * to disagree with the dialog the row opens.
   */
  agentToolsNudge?: string | null;
  /** Controlled by the workspace so changing Appearance updates the same
      state that stamps the root theme immediately. */
  theme?: Theme;
  onThemeChange?: (theme: Theme) => void;
  /**
   * The appearance picker (styles spec §9.1), hosted: it needs the seam and
   * the space, which this component does not know. It owns Light / Dark /
   * Match system and the colour presets. Absent ⇒ a plain Light / Dark switch.
   */
  stylePicker?: ReactNode;
  /**
   * Opens the Inbox screen. Absent, the row still renders — announced,
   * reachable and refused with its reason, exactly as the retired bell did.
   */
  onOpenInbox?: () => void;
  /**
   * Opens the prompt catalog — every system prompt tm8 sends an agent. Absent
   * ⇒ no row, which is what the bar's control did, and is the rule every other
   * optional row here follows.
   */
  onOpenPrompts?: () => void;
  /**
   * HOSTED UTILITY ROWS — elements the host hangs in the utility group beside
   * Inbox. Today that is `CopyLinkControl`. The host dresses them in this
   * menu's own `auth-menu__row` grammar so a hosted row and a menu-owned row
   * sit on one grid; this component adds no chrome of its own around them.
   */
  utilityRows?: ReactNode;
  /**
   * INLINE (the Work rail, Subhang 2026-10-10): draw only the menu body, no
   * trigger and no anchoring — the host owns the popover it sits in (the rail
   * places it beside itself, where an absolutely-placed menu was clipped).
   */
  inline?: boolean;
  /** With `inline`: a row that navigates away calls this so the host closes. */
  onClose?: () => void;
}

export function AccountMenu({
  actor,
  compact = false,
  compactName = false,
  onOpenAccountScreen,
  onOpenSettings,
  onOpenSpaceAdmin,
  onOpenNodeAdmin,
  onOpenAgentTools,
  agentToolsNudge,
  theme: controlledTheme,
  onThemeChange,
  stylePicker,
  onOpenInbox,
  onOpenPrompts,
  utilityRows,
  inline = false,
  onClose,
}: AccountMenuProps) {
  const actions = useAuthActions();
  const localTheme = useTheme();
  const theme = controlledTheme ?? localTheme.theme;
  const setTheme = onThemeChange ?? localTheme.setTheme;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    onClose?.();
  }, [onClose]);

  // Click-away and Escape. Both, because a popover that only closes on one of
  // them is a popover people get stuck in — and Escape is the path a keyboard
  // user has.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  // Opening moves focus into the card, so the keyboard lands on the first row
  // and Up / Down work at once.
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('.auth-menu__row--live, [data-testid="open-inbox"]')?.focus();
  }, [open]);

  // Up / Down / Home / End walk the rows. Only from a row: inside the
  // appearance controls the keys keep their native meaning.
  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>('button.auth-menu__row, a.auth-menu__row');
    if (!from) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button.auth-menu__row, a.auth-menu__row')];
    const at = rows.indexOf(from);
    if (at < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows[next]?.focus();
  };

  // Outside a gate there is no account and no sign-out verb. Rendering a
  // trigger that opened an empty menu would be the enabled-inert defect, so
  // the component renders nothing at all — the host decides whether to show
  // an account affordance by whether it mounted a gate.
  if (!actions?.account) return null;

  const account = actions.account;
  const name = actor.displayName;

  const menu = (
        <div
          ref={menuRef}
          className={`auth-menu ${inline ? 'auth-menu--inline' : 'auth-menu--anchored'}`}
          /* Inline, the host's popover is already the dialog. */
          role={inline ? 'group' : 'dialog'}
          aria-label="Account menu"
          onKeyDown={onMenuKeyDown}
          data-testid="auth-account-menu"
        >
          <div className="auth-menu__head">
            <Avatar
              actorId={actor.id}
              provenance={actor.isAgent ? 'agent' : 'human'}
              label={name}
              size={32}
              src={actor.avatar ?? null}
              className="auth-avatar auth-avatar--lg"
            />
            <div className="auth-server__text">
              <span className="auth-menu__name">{name}</span>
              {/* The node vouched for this account at sign-in; the line may
                  say so. `isOwner` comes from the server, never inferred. */}
              <span className="auth-menu__handle">
                @{account.handle} · {account.isOwner ? 'Owner of this server' : 'Server account'}
              </span>
            </div>
          </div>

          {/* THE UTILITY GROUP — Inbox, System prompts, and the hosted rows,
              above Appearance. It is separated by the same --pn-line rule the
              other groups use (D-law 4: the line BOUNDS a group inside one
              component). */}
          <div className="auth-menu__group auth-menu__group--utility" role="group" aria-label="Go to">
            {onOpenSettings ? (
              <button type="button" className="auth-menu__row auth-menu__row--live" data-testid="open-settings"
                onClick={() => { close(); onOpenSettings(); }}>
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={VIEW_ART.settings} size={15} />
                </span>
                {WORDS.settings}
              </button>
            ) : null}
            {/* INBOX, moved here from the top bar. The bell's D28 posture
                travels with it: never hidden, focusable, announced, and
                carrying the reason when no host wired the verb. */}
            <button
              type="button"
              className={`auth-menu__row${onOpenInbox ? ' auth-menu__row--live' : ''}`}
              data-testid="open-inbox"
              aria-disabled={onOpenInbox ? undefined : 'true'}
              aria-label="Inbox"
              title={onOpenInbox ? 'What needs you' : 'Inbox is unavailable here'}
              onClick={
                onOpenInbox
                  ? () => {
                      close();
                      onOpenInbox();
                    }
                  : (event) => event.preventDefault()
              }
            >
              {/* The INBOX VIEW'S OWN MARK, carried over unchanged from the
                  bell: the door and the room keep one drawing, and it is
                  geometry rather than a codepoint the product's subset fonts
                  do not ship. */}
              <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                <VectorIcon paths={VIEW_ART.inbox} size={15} />
              </span>
              Inbox
            </button>

            {onOpenPrompts ? (
              <button
                type="button"
                className="auth-menu__row auth-menu__row--live"
                data-testid="open-prompts"
                title="Everything tm8 tells an agent"
                onClick={() => {
                  close();
                  onOpenPrompts();
                }}
              >
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={MENU_ART.prompts} size={15} />
                </span>
                System prompts
              </button>
            ) : null}

            {onOpenSpaceAdmin ? (
              <button type="button" className="auth-menu__row auth-menu__row--live"
                onClick={() => { close(); onOpenSpaceAdmin(); }}>
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={KIND_ART.member} size={15} />
                </span>
                Space admin
              </button>
            ) : null}
            {onOpenNodeAdmin ? (
              <button type="button" className="auth-menu__row auth-menu__row--live"
                onClick={() => { close(); onOpenNodeAdmin(); }}>
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={KIND_ART.server} size={15} />
                </span>
                {WORDS.thisServer}
              </button>
            ) : null}
            {utilityRows ?? null}
          </div>

          {onOpenAgentTools || onOpenAccountScreen ? (
          <div className="auth-menu__group auth-menu__group--setup" role="group" aria-label="Setup">
            {onOpenAgentTools ? (
              <button
                type="button"
                className="auth-menu__row auth-menu__row--live auth-menu__row--stacked"
                onClick={() => {
                  close();
                  onOpenAgentTools();
                }}
                data-testid="account-menu-agent-tools"
              >
                <span className="auth-menu__signout">
                  <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={MENU_ART.tools} size={15} />
                </span>
                  Your logins
                </span>
                {/* The nudge is the gate's sentence, not this menu's. When
                    there is nothing to fix it is absent entirely rather than
                    replaced with a reassuring line nobody asked for. */}
                {agentToolsNudge ? (
                  <span
                    className="auth-menu__signout-note auth-menu__note--warn"
                    data-testid="account-menu-agent-tools-nudge"
                  >
                    {agentToolsNudge}
                  </span>
                ) : null}
              </button>
            ) : null}

            {onOpenAccountScreen ? (
              <button
                type="button"
                className="auth-menu__row auth-menu__row--live"
                onClick={() => {
                  close();
                  onOpenAccountScreen();
                }}
              >
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={MENU_ART.account} size={15} />
                </span>
                Account &amp; access tokens
              </button>
            ) : null}
          </div>
          ) : null}

          {/* D1: the account menu is theme's ONE product home. */}
          <div className="auth-menu__group auth-menu__group--appearance" role="group" aria-label={ACCOUNT_MENU.appearance}>
            <div className="auth-menu__grouphead" aria-hidden>
              {ACCOUNT_MENU.appearance}
            </div>
            {stylePicker ?? (
              <div className="auth-menu__row">
                <span className="auth-toggle">
                  {(['light', 'dark'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`auth-toggle__opt${theme === t ? ' auth-toggle__opt--on' : ''}`}
                      aria-pressed={theme === t}
                      onClick={() => setTheme(t)}
                    >
                      {t === 'light' ? 'Light' : 'Dark'}
                    </button>
                  ))}
                </span>
              </div>
            )}
          </div>

          <div className="auth-menu__group auth-menu__group--last">
            <button
              type="button"
              className="auth-menu__row auth-menu__row--live auth-menu__row--stacked"
              onClick={() => {
                close();
                actions.signOut();
              }}
            >
              <span className="auth-menu__signout">
                <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden>
                  <VectorIcon paths={MENU_ART.signOut} size={15} />
                </span>
                Sign out
              </span>
              {/* The scope, in one sentence: auth.logout revokes THIS session
                  on the server; the account and running agents are untouched. */}
              <span className="auth-menu__signout-note">{ACCOUNT_MENU.gateSignOutNote}</span>
            </button>
          </div>
        </div>
  );
  if (inline) return menu;

  return (
    <div className="auth-accountmenu" ref={wrapRef}>
      <button
        type="button"
        className="auth-accountmenu__trigger"
        ref={triggerRef}
        data-testid="account-menu-trigger"
        data-compact={compact || undefined}
        {...(compact ? { 'aria-label': `Account: ${name}` } : {})}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar
          actorId={actor.id}
          provenance={actor.isAgent ? 'agent' : 'human'}
          label={name}
          size={compact ? 32 : 20}
          src={actor.avatar ?? null}
          className={compact ? 'auth-avatar auth-avatar--compact' : 'auth-avatar auth-avatar--sm'}
        />
        {compact ? (
          compactName ? <span className="auth-accountmenu__name">{name}</span> : null
        ) : (
          <>
            <span className="auth-accountmenu__name">{name}</span>
            <span className="auth-accountmenu__caret" aria-hidden>
              ▾
            </span>
          </>
        )}
      </button>

      {open ? menu : null}
    </div>
  );
}
