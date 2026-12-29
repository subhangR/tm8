// @vitest-environment jsdom
/**
 * AN ADDRESS KEEPS ITS WORD. People have links in mails, in documents and in messages the bridges sent, some of them
 * old. Each kind of address there is, opened cold on a laptop and on a phone, and what stands on the screen then. Whoever
 * moves a screen finds out here which links would lead somewhere else.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { resetPlaceStores } from '../tab-workspace/runtime/placeStore';
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  kept.set(NAVIGATOR_STORAGE_KEY, 'rail');
  const store = {
    getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, String(v)), removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(), key: (i: number) => [...kept.keys()][i] ?? null, get length() { return kept.size; },
  };
  for (const on of [globalThis, window]) Object.defineProperty(on, 'localStorage', { configurable: true, value: store });
  sessionStorage.clear();
  resetNav();
  resetPhoneHistory();
  resetPlaceStores();
  resetRailStores();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

const TASK = 'Wire palette to real command registry';
const CHAT = 'Plan the launch sequence';

const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() || null;
/** What stands on a laptop: the page by its name in the top, or in Work the list that is open and the tab in front. */
const onLaptop = () => text('[data-testid="app-top"] h1')
  ?? ([document.querySelector('[data-testid="tws-browser"]')?.getAttribute('aria-label'), screen.queryByTestId('nothing-open') ? null : text('.tws-ts-tab[data-active] .tws-ts-title')]
    .filter(Boolean).join(', with ') || (screen.queryByTestId('home') ? 'Home' : 'nothing'));
/** What stands on a phone: Home, or the page by its name in the top. An open entry has no bar under it and its list's name up there, so
 *  it is known by its own. */
const onPhone = () => {
  if (screen.queryByTestId('home')) return 'Home';
  const entry = screen.queryByTestId('mobile-bar') ? undefined : [TASK, CHAT].find((name) => screen.queryAllByText(name).length > 0);
  return entry ?? text('.mobile-header__title') ?? 'nothing';
};

/** The address after the space; what it opens on a laptop; and on a phone, where that is something else. */
const ADDRESSES: readonly (readonly [address: string, laptop: string, phone?: string])[] = [
  ['', 'Home'], ['home', 'Home'], ['work', 'Home'], ['tabs', 'Home'], ['workspace', 'Home'], ['board', 'Home'], ['board-v2', 'Home'],
  ['home?tab=task-blocked', TASK], ['work?tab=task-blocked', TASK], ['tabs?tab=task-blocked', TASK], ['workspace?p=task-blocked', TASK], ['board?p=task-blocked', TASK],
  ['e/task-blocked', TASK], ['e/task-blocked?origin=tasks', TASK], ['e/task-blocked?full=1', TASK],
  ['home/chat', 'Chats', 'New chat'], ['home/chat/ent-chat-launch', `Chats, with ${CHAT}`, CHAT], ['e/ent-chat-launch', CHAT],
  ['k/tasks', 'Tasks'], ['k/chats', 'Chats'], ['k/docs', 'Docs'], ['k/sessions', 'Agents'], ['k/teammates', 'Teammates'], ['home/k/docs', 'Docs'],
  ['needs-you', 'Needs you'], ['agents', 'Agents'], ['new-session', 'Start an agent'], ['craft', 'Craft'], ['observe', 'Observe'],
  ['inbox', 'Inbox'], ['help', 'Help'], ['settings', 'Settings'], ['channels', 'Channels'],
  ['graph', 'Observe', 'Graph'], ['files', 'File browser'], ['git', 'Git'], ['messages', 'Messages'],
];

async function open(address: string): Promise<void> {
  render(<GateApp routerTarget={createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}/${address}`)} />);
  await act(async () => { await new Promise((done) => setTimeout(done, 150)); });
}

describe('every kind of address opens what it did', () => {
  it.each(ADDRESSES)('on a laptop: /%s', async (address, laptop) => {
    await open(address);
    await waitFor(() => expect(onLaptop()).toBe(laptop), { timeout: 4_000 });
    for (const lost of ['entry-gone', 'unbuilt-view']) expect(screen.queryByTestId(lost)).toBeNull();
  });

  it.each(ADDRESSES)('on a phone: /%s', async (address, laptop, phone = laptop) => {
    kept.set(SHELL_OVERRIDE_KEY, 'mobile');
    await open(address);
    await waitFor(() => expect(onPhone()).toBe(phone), { timeout: 4_000 });
    expect(screen.queryByTestId('mobile-unrouted')).toBeNull();
  });
});
