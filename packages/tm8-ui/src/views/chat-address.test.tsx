// @vitest-environment jsdom
/**
 * A CHAT HAS TWO ADDRESSES: the phone gives `home/chat/{id}`, the laptop `home?tab={id}`. People send both to each other, so
 * each of them opens the chat on either device, when the page opens on it and when it is followed from Home. Through the
 * composed app and the real router, in the frame with the bar.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget, type MemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetOverlayHistory } from '../stores/overlayHistory';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { getPlaceStore, resetPlaceStores } from '../tab-workspace/runtime/placeStore';
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

const CHAT = 'ent-chat-launch';
const NAME = 'Plan the launch sequence';
const FORMS = [`home/chat/${CHAT}`, `home?tab=${CHAT}`];
const at = (path: string) => `#/s/${FIXTURE_SPACE_ID}/${path}`;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  window.location.hash = '';
  resetNav();
  resetPhoneHistory();
  resetOverlayHistory();
  resetRailStores();
  resetPlaceStores();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

const WAYS = [
  ['the page opens on it', async (path: string) => {
    const target = createMemoryTarget(at(path));
    render(<GateApp routerTarget={target} />);
    return target;
  }],
  ['it is followed from Home', async (path: string) => {
    const target = createMemoryTarget(at('home'));
    render(<GateApp routerTarget={target} />);
    await screen.findByTestId('home', undefined, { timeout: 8_000 });
    await act(async () => { target.setHash(at(path)); });
    return target;
  }],
] as const satisfies readonly (readonly [string, (path: string) => Promise<MemoryTarget>])[];

describe.each(FORMS)('%s', (path) => {
  it.each(WAYS)('opens the chat on a laptop when %s', async (_, open) => {
    const target = await open(path);
    await waitFor(() => expect(document.querySelector('.tws-ts-tab[data-active]')?.textContent).toContain(NAME), { timeout: 8_000 });
    await waitFor(() => expect(document.querySelector('.tch-composer')).toBeTruthy(), { timeout: 8_000 });
    expect(screen.queryByText('Opening…')).toBeNull();
    expect(target.getHash()).toBe(at(`home?tab=${CHAT}`));
    expect(getPlaceStore(FIXTURE_SPACE_ID).getState()).toMatchObject({ tab: true, named: null });
  });

  it.each(WAYS)('opens the chat on a phone when %s', async (_, open) => {
    window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
    const target = await open(path);
    await waitFor(() => expect(document.querySelector('.mobile-header__title')?.textContent).toBe(NAME), { timeout: 8_000 });
    await waitFor(() => expect(document.querySelector('.tch-composer')).toBeTruthy(), { timeout: 8_000 });
    expect(target.getHash()).toContain(CHAT);
    expect(screen.queryByTestId('home')).toBeNull();
  });
});
