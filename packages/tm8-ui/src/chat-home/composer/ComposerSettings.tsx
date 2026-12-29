/**
 * "THIS CHAT": what its agent is asked to do, who answers, in which project, on
 * which login, and who can help.
 *
 * The control reads as a sentence, "Forge talks it through", so nobody has to open
 * it to know who answers and how. On a phone there is room for one word.
 *
 * WHAT AN AGENT MAY DO STANDS UNDER EACH WAY OF WORKING, where the choice is made.
 * It replaces the row "Permissions", which offered three levels and was never sent
 * to the server: every chat works without asking, and only "Make a plan" is held
 * back. The words are in `words.ts` (`WAYS`), each with the code that keeps it.
 */
import { useState, type ReactNode } from 'react';
import type { ChatMode } from '@tm8/contract';
import { WORDS } from '../../domain/words';
import { CHAT_WORDS } from '../words';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';
import { MenuSection, moveRowFocus, OpenRow } from './MenuRows';
import { COMPOSER_ROLES, roleSpec, type ComposerRole } from './composer-model';

export interface ComposerSettingsProps {
  role: ComposerRole;
  /** The server mode underneath, carried on the trigger as `data-mode`. */
  mode?: ChatMode;
  onRoleChange: (role: ComposerRole) => void;
  /** The teammate who answers. */
  who?: string | null;
  /** The way of working cannot be changed now, and why; the rest of the menu still can. */
  roleLocked?: string | null;
  /** Rows: who answers, and in which project. */
  thread?: ReactNode;
  /** The login: a row among the others, or on its own when an answer leads straight to it; `close` shuts the menu. */
  login?: (onlyThis: boolean, close: () => void) => ReactNode;
  /** Who can help: what the row reads, and the picker behind it. Absent where nobody can. */
  helpers?: { value: string; picker: ReactNode } | undefined;
  /** Keeps an entry of the space with this chat; the list above the box takes over from there. */
  onKeep?: (() => void) | undefined;
  /** Opens it on the logins from outside: every change of this number is one press. */
  request?: number;
  testId?: string;
}

type View = 'all' | 'login' | 'helpers';

export function ComposerSettings({
  role, mode, onRoleChange, who = null, roleLocked = null, thread, login, helpers, onKeep, request = 0, testId = 'tch-settings',
}: ComposerSettingsProps) {
  const way = roleSpec(role);
  const [view, setView] = useState<View>('all');
  const [asked, setAsked] = useState(request);
  // An answer's "Use another login" opens the menu on the logins, not on its first page.
  if (asked !== request) {
    setAsked(request);
    setView('login');
  }
  const heading = view === 'login' ? WORDS.login : view === 'helpers' ? CHAT_WORDS.helpers : CHAT_WORDS.thisChat;
  return (
    <ComposerPopover
      label={CHAT_WORDS.thisChat}
      value={who ? `${who} ${way.does}` : way.word}
      heading={heading}
      testId={testId}
      className="tch-settings"
      title={way.may}
      menuHeight={460}
      menuWidth={380}
      fitViewport
      request={request}
      onClosed={() => setView('all')}
      trigger={<>
        <ComposerIcon name={role} />
        {who ? <span className="tch-pop__value tch-settings__who" data-testid={`${testId}-runs-as`}>{who}</span> : null}
        <span className="tch-settings__does" data-testid={`${testId}-role`} data-mode={mode}>{who ? way.does : way.word}</span>
        {/* Where the box is narrow, one word stands for the sentence (box-row.css). */}
        <span className="tch-settings__one">{way.one}</span>
      </>}
    >
      {(close) => view === 'login' && login ? (
        <div>{login(true, close)}</div>
      ) : view === 'helpers' && helpers ? (
        <div>
          <button type="button" className="tch-menu__back" data-testid={`${testId}-back`} onClick={() => setView('all')}>
            <ComposerIcon name="chevronLeft" />
            {CHAT_WORDS.thisChat}
          </button>
          {helpers.picker}
        </div>
      ) : (
        <div>
          <MenuSection title={CHAT_WORDS.whatShouldItDo(who)}>
            {roleLocked ? <p className="tch-menu__note">{roleLocked}</p> : null}
            <div role="radiogroup" aria-label={CHAT_WORDS.whatShouldItDo(who)}>
              {COMPOSER_ROLES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="radio"
                  aria-checked={entry.id === role}
                  aria-disabled={roleLocked ? true : undefined}
                  aria-description={roleLocked ?? undefined}
                  className="tch-choice"
                  data-two
                  data-menu-row
                  data-testid={`${testId}-${entry.id}`}
                  onKeyDown={moveRowFocus}
                  onClick={() => { if (!roleLocked) { onRoleChange(entry.id); close(); } }}
                >
                  <ComposerIcon name={entry.id} className="tch-choice__icon" />
                  <span className="tch-choice__text">
                    <span className="tch-choice__name">{entry.word}</span>
                    <span className="tch-choice__hint">{entry.may}</span>
                  </span>
                  {entry.id === role ? <ComposerIcon name="check" /> : null}
                </button>
              ))}
            </div>
          </MenuSection>
          <MenuSection>
            {thread}
            {login?.(false, close)}
            {helpers ? (
              <OpenRow label={CHAT_WORDS.helpers} value={helpers.value} testId={`${testId}-helpers`} onOpen={() => setView('helpers')} />
            ) : null}
            {onKeep ? <OpenRow label={CHAT_WORDS.keepWithIt} testId={`${testId}-keep`} onOpen={() => { close(); onKeep(); }} /> : null}
          </MenuSection>
        </div>
      )}
    </ComposerPopover>
  );
}
