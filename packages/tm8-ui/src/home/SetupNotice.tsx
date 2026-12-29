import { Notice } from '../kit';

/** What this person has not connected, and the window that connects it. */
export interface SetupOffer {
  missing: 'login' | 'github';
  open(): void;
  /** Not asked again on this device. The person's own menu keeps the way there. */
  later(): void;
}

/**
 * The first run, as one line under the lists of Home, with what it is good for: whoever has no use for it reads that too.
 * Before, a window covered the page on every start until it was answered.
 */
export function SetupNotice({ offer }: { offer: SetupOffer | null | undefined }) {
  if (!offer) return null;
  const login = offer.missing === 'login';
  return (
    <Notice
      tone="note"
      title={login ? 'No login is connected' : 'GitHub is not connected'}
      actions={[{ label: login ? 'Connect a login' : 'Connect GitHub', run: offer.open }]}
      dismiss={{ label: 'Not now', run: offer.later }}
      testId="home-setup"
    >
      {login ? 'An agent works with yours at Claude, OpenAI or another provider.' : 'You need it only when agents work on code: with it they push their work and open pull requests.'}
    </Notice>
  );
}
