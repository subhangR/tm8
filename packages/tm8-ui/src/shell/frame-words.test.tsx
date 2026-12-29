// @vitest-environment jsdom
/**
 * THE FRAME'S OWN WORDS, held to the word list (`domain/words.ts`): the top, the bar, More, New, Search, the shortcuts,
 * Home, and the same on the phone. Read from the composed app, the words on the screen and the names a screen reader
 * says. Two things are left out: what people wrote (the names of entries), and the parts other folders draw inside the
 * frame, which hold themselves to the list in their own tests.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthActionsContext, type AuthActions } from '../auth/gate-context';
import { retiredWordsIn } from '../domain';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { resetDrawerOpenState } from '../mobile/MobileDrawer';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetOverlayHistory } from '../stores/overlayHistory';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from '../views/GateApp';

/** Drawn by another folder inside the frame: the two ways of Home's box, the list of a type, an entry, a chat. */
const NOT_THE_FRAMES = '.hm-box > [role="tabpanel"], .tws-browser, .tws-content, .chv-root';
/** Written by people: the names of entries on Home, in Search and in the phone's More. */
const BY_PEOPLE = '[data-testid="home"] .kit-row__title, .pal__row:has(.pal__row-meta) .pal__row-label, .mdrawer__title';

function said(): string {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(`${NOT_THE_FRAMES}, ${BY_PEOPLE}, style, script`).forEach((node) => node.remove());
  const words: string[] = [];
  const walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) words.push(walk.currentNode.nodeValue ?? '');
  for (const node of copy.querySelectorAll('[aria-label], [title], [placeholder]')) {
    for (const name of ['aria-label', 'title', 'placeholder']) words.push(node.getAttribute(name) ?? '');
  }
  return words.join(' · ');
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
const press = async (testId: string) => {
  fireEvent.click(await screen.findByTestId(testId));
  await settle();
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  window.location.hash = '';
  resetNav();
  resetPhoneHistory();
  resetOverlayHistory();
  resetRailStores();
  resetDrawerOpenState();
});
afterEach(cleanup);

async function open(path: string, account: AuthActions | null = null) {
  render(
    <AuthActionsContext.Provider value={account}>
      <GateApp routerTarget={createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}/${path}`)} />
    </AuthActionsContext.Provider>,
  );
  await screen.findByTestId('home', undefined, { timeout: 8_000 });
  await settle();
}

/** Signed in, with a login still missing: Home says which in a line, and the card does. */
const openSignedIn = () => open('home', { account: { accountId: 'acct-1', handle: 'ada', isOwner: true }, accounts: [], nodeClaim: null, failure: null, busy: false } as unknown as AuthActions);

describe('on the laptop', () => {
  it('Home, the top and the bar', async () => {
    await open('home');
    expect(said()).toContain('Needs you');
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it.each([
    ['More', ['place-more']],
    ['Change the bar', ['place-more', 'change-the-bar']],
    ['New', ['new-button']],
    ['a new terminal', ['new-button', 'new-terminal']],
    ['Search', ['search-button']],
  ] as const)('%s', async (_, presses) => {
    await open('home');
    const before = said();
    for (const testId of presses) await press(testId);
    expect(said()).not.toBe(before);
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it('the shortcuts', async () => {
    await open('home');
    fireEvent.keyDown(window, { key: '?' });
    await waitFor(() => expect(said()).toContain('Keyboard shortcuts'));
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it('the space’s menu', async () => {
    await open('home');
    fireEvent.click(screen.getByLabelText(/^Space:/));
    await settle();
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it('your own card, on a server without sign-in: Settings, and how tm8 looks', async () => {
    await open('home');
    await press('tws-rail-user');
    const card = within(screen.getByTestId('tws-rail-user-popover'));
    expect(card.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(within(card.getByRole('group', { name: 'Appearance' })).getByRole('button', { name: 'Dark' })).toBeTruthy();
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it('your own card, signed in and with a login missing', async () => {
    await openSignedIn();
    await press('tws-rail-user');
    expect(screen.getByTestId('tws-rail-user-popover').textContent).toContain('Signs you out on this device.');
    expect(retiredWordsIn(said())).toEqual([]);
  });
});

describe('on the phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('Home, its top and its bar', async () => {
    await open('home');
    expect(screen.getByTestId('mobile-bar')).toBeTruthy();
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it.each([
    ['More, with every type', ['mobile-place-more', 'mobile-drawer-all-kinds']],
    ['More, with its agents', ['mobile-place-more', 'mobile-drawer-all-kinds', 'mobile-drawer-kind-work_session']],
    ['Change the bar', ['mobile-place-more', 'mobile-drawer-pin-kinds']],
    ['New', ['mobile-new']],
  ] as const)('%s', async (_, presses) => {
    await open('home');
    const before = said();
    for (const testId of presses) await press(testId);
    expect(said()).not.toBe(before);
    expect(retiredWordsIn(said())).toEqual([]);
  });

  it('your own sheet, signed in', async () => {
    await openSignedIn();
    await press('mobile-account-menu');
    expect(screen.getByTestId('mobile-account-sheet').textContent).toContain('Signs you out on this device.');
    expect(retiredWordsIn(said())).toEqual([]);
  });
});
