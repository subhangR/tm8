// @vitest-environment jsdom
/** HOME, in both shells: how it stands among the tabs, and under the chat. What is on it is held by `home/home.test.tsx`. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget, type MemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { resetPlaceStores } from '../tab-workspace/runtime/placeStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  const store = {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, String(v)), removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(), key: (i: number) => [...storage.keys()][i] ?? null, get length() { return storage.size; },
  };
  for (const on of [globalThis, window]) Object.defineProperty(on, 'localStorage', { configurable: true, value: store });
  sessionStorage.clear();
  resetNav();
  resetPhoneHistory();
  resetPlaceStores();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

const TASK = 'task-4f8c2a9e';
const at = (path: string) => createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}${path}`);
const address = (target: MemoryTarget) => target.getHash().replace(`#/s/${FIXTURE_SPACE_ID}`, '');
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 120)); });
const step = async (go: () => void) => { await act(async () => { go(); }); await settle(); };

/* What a device has stored: nothing is the classic layout here, and the frame everywhere else (`navigatorFlag.ts`). */
const LAYOUTS = [{ layout: 'the frame', stored: 'rail', mark: 'tm8, Home' }, { layout: 'the classic layout', stored: null, mark: 'Home' }];

describe.each(LAYOUTS)('on the desktop, in $layout', ({ stored, mark }) => {
  beforeEach(() => { if (stored) storage.set(NAVIGATOR_STORAGE_KEY, stored); });
  const inFront = () => (screen.queryByTestId('home') ? 'home' : 'tab');
  const tabs = () => document.querySelectorAll('.tws-ts-tab').length;
  const home = () => step(() => fireEvent.click(screen.getByRole('button', { name: mark })));

  it('comes in front with the tm8 mark, the tabs stay, and Back leads to the one that was there', async () => {
    const target = at(`/home?tab=${TASK}`);
    render(<GateApp routerTarget={target} />);
    await waitFor(() => expect(document.querySelector('.tws-ts-tab[data-active]')).toBeTruthy());
    await settle();
    expect(inFront()).toBe('tab');
    const open = tabs();

    await home();
    expect([inFront(), address(target), tabs()]).toEqual(['home', '/home', open]);
    await step(() => target.back());
    expect([inFront(), address(target)]).toEqual(['tab', `/home?tab=${TASK}`]);
    await step(() => target.forward());
    expect([inFront(), address(target)]).toEqual(['home', '/home']);
  });

  it('comes in front of a New tab as well, whose address is Home\'s own', async () => {
    const target = at('/home');
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('home'));
    await settle();
    /* By the keys, because the frame has no ＋ on its tabs: New is in the top. */
    await step(() => { for (let i = 0; i < 2; i++) fireEvent.keyDown(document.body, { key: 'n' }); });
    await waitFor(() => expect(inFront()).toBe('tab'));
    expect(address(target)).toBe('/home');
    await home();
    expect([inFront(), address(target)]).toEqual(['home', '/home']);
  });
});

describe('on the phone', () => {
  beforeEach(() => storage.set(SHELL_OVERRIDE_KEY, 'mobile'));

  describe.each([{ layout: 'the frame', stored: 'rail', back: 'mobile-header-back' }, { layout: 'the classic layout', stored: null, back: 'mobile-float-back' }])('in $layout', ({ stored, back }) => {
    beforeEach(() => { if (stored) storage.set(NAVIGATOR_STORAGE_KEY, stored); });

    it('is the first page. A chat that starts there opens over it, and ‹ leads back', async () => {
      const target = at('/home');
      render(<GateApp routerTarget={target} />);
      await waitFor(() => screen.getByTestId('home-box'));
      await settle();
      expect(screen.queryByTestId('chat-home-screen')).toBeNull();
      expect(screen.queryByTestId('mobile-header-back')).toBeNull();

      const typed = () => screen.getByLabelText<HTMLTextAreaElement>('Message the chat agent');
      fireEvent.change(typed(), { target: { value: 'What is open?' } });
      await step(() => fireEvent.keyDown(typed(), { key: 'Enter' }));
      await waitFor(() => screen.getByTestId('chat-home-screen'));
      expect(address(target)).not.toBe('/home');
      expect(screen.queryByTestId('home-box')).toBeNull();
      await waitFor(() => expect(screen.getByTestId('chat-home-screen').textContent).toContain('What is open?'));

      await step(() => fireEvent.click(screen.getByTestId('mobile-header-back')));
      expect(address(target)).toBe('/home');
      expect(typed().value).toBe('');
    });

    it('is under the chat of a cold link too', async () => {
      const target = at('/home/chat');
      render(<GateApp routerTarget={target} />);
      await waitFor(() => screen.getByTestId('chat-home-screen'));
      await settle();
      const button = screen.getByTestId(back);
      expect(button.getAttribute('aria-label')).toBe('Back to Home');
      await step(() => fireEvent.click(button));
      await waitFor(() => screen.getByTestId('home-box'));
      // In its place: the phone's own Back leaves the app and does not lead to the chat again.
      expect(target.entries).toHaveLength(1);
    });
  });

  it('in the classic layout is in the menu, which leads there from any page', async () => {
    const target = at('/k/tasks');
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('entity-view'));
    await settle();
    fireEvent.click(screen.getByTestId('mobile-drawer-menu'));
    await step(() => fireEvent.click(screen.getByRole('button', { name: 'Home' })));
    await waitFor(() => screen.getByTestId('home-box'));
    expect(address(target)).toBe('/home');
  });
});
