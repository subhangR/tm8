// @vitest-environment jsdom
/**
 * THE PHONE'S FRAME (28 December 2026), through the composed app: Home is the first screen, five places stand
 * at the bottom, a conversation is a page with ‹, and every screen that opened before still opens.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget, type MemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetOverlayHistory } from '../stores/overlayHistory';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

const at = (path: string) => `#/s/${FIXTURE_SPACE_ID}/${path}`;

beforeEach(() => {
  const kept = new Map<string, string>([[SHELL_OVERRIDE_KEY, 'mobile'], [NAVIGATOR_STORAGE_KEY, 'rail']]);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: query.includes('coarse'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  window.location.hash = '';
  window.sessionStorage.clear();
  resetNav();
  resetPhoneHistory();
  resetOverlayHistory();
  resetRailStores();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

async function open(path: string): Promise<MemoryTarget> {
  const target = createMemoryTarget(at(path));
  render(<GateApp routerTarget={target} />);
  await waitFor(() => expect(screen.queryByTestId('mobile-loading')).toBeNull());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  return target;
}
const press = async (testId: string) => {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
};
const title = () => document.querySelector('.mobile-header__title')?.textContent;
const bar = () => within(screen.getByTestId('mobile-bar')).getAllByRole('button');

describe('the phone’s frame', () => {
  it('starts on Home, under a bar of five places, each with its word', async () => {
    await open('home');
    expect(screen.getByTestId('home')).toBeTruthy();
    expect(bar().map((place) => place.textContent)).toEqual(['Home', 'Needs you', 'Chats', 'Tasks', 'More']);
    expect(screen.getByTestId('mobile-place-home').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByTestId('mobile-drawer-menu')).toBeNull();
    expect(screen.queryByTestId('mobile-header-back')).toBeNull();
  });

  it('each place leads where it says, and More opens the drawer over the page', async () => {
    const target = await open('home');
    await press('mobile-place-needs-you');
    expect(target.getHash()).toBe(at('needs-you'));
    await press('mobile-place-task');
    expect(target.getHash()).toBe(at('k/tasks'));
    expect(title()).toBe('Tasks');
    expect(screen.queryByTestId('mobile-header-back')).toBeNull();
    await press('mobile-place-more');
    expect(screen.getByTestId('mobile-drawer')).toBeTruthy();
    expect(target.getHash()).toBe(at('k/tasks'));
    await press('mobile-place-home');
    expect(target.getHash()).toBe(at('home'));
  });

  it('an open entry has the whole height and ‹, which leads up to its list', async () => {
    const target = await open('e/task-blocked?origin=tasks');
    expect(screen.queryByTestId('mobile-bar')).toBeNull();
    await press('mobile-header-back');
    expect(target.getHash()).toBe(at('k/tasks'));
    expect(screen.getByTestId('mobile-bar')).toBeTruthy();
  });

  it('a new chat opens over Home, and ‹ closes it', async () => {
    const target = await open('home');
    await press('mobile-new');
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('mobile-new-chat')).getByRole('button'));
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(title()).toBe('New chat');
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByTestId('mobile-bar')).toBeNull();
    expect(target.getHash()).toBe(at('home/chat'));
    await press('mobile-header-back');
    expect(screen.getByTestId('home')).toBeTruthy();
    expect(target.getHash()).toBe(at('home'));
  });

  it('a conversation opens at its address with its name, and Chats comes back to the last one, with the list behind it', async () => {
    const target = await open('home/chat/ent-chat-launch');
    await waitFor(() => expect(title()).toBe('Plan the launch sequence'));
    expect(screen.queryByTestId('mobile-bar')).toBeNull();
    await press('mobile-header-back');
    expect(target.getHash()).toBe(at('k/chats'));
    await press('mobile-place-home');
    await press('mobile-place-chat');
    expect(target.getHash()).toBe(at('home/chat/ent-chat-launch'));
    await press('mobile-header-back');
    expect(target.getHash()).toBe(at('k/chats'));
  });

  it.each(['home/chat/ent-chat-launch', 'e/ent-chat-launch?origin=chats'])('a chat has its Messages and Links behind More, and no round button over it: %s', async (path) => {
    const target = await open(path);
    await waitFor(() => expect(title()).toBe('Plan the launch sequence'));
    expect(screen.queryByTestId('entity-more')).toBeNull();
    await press('mobile-chat-more');
    const sheet = within(await screen.findByTestId('chat-more'));
    await waitFor(() => expect(sheet.getByTestId('chat-more-messages').textContent).toMatch(/^Messages\d+$/));
    expect(sheet.getByTestId('chat-more-links').textContent).toMatch(/^Links\d+$/);
    fireEvent.click(within(sheet.getByTestId('chat-more-links')).getByRole('button'));
    expect(sheet.getByRole('dialog').getAttribute('aria-label') ?? sheet.getByRole('dialog').textContent).toContain('Links');
    expect(target.getHash()).toBe(at(path));
  });

  it('a new chat has no More: there is nothing behind it yet', async () => {
    await open('home');
    await press('mobile-new');
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('mobile-new-chat')).getByRole('button'));
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(title()).toBe('New chat');
    expect(screen.queryByTestId('mobile-chat-more')).toBeNull();
  });

  it.each([
    ['graph', 'Graph opens on a laptop', 'Go to Home', 'home'],
    ['files', 'File browser opens on a laptop', 'See the files as a list', 'k/files'],
    ['git', 'Git opens on a laptop', 'See the pull requests', 'k/pulls'],
    ['messages', 'Messages opens on a laptop', 'Open the inbox', 'inbox'],
    ['feed', 'Feed isn’t built yet', 'Go to Home', 'home'],
  ])('%s says why it is not here, and leads on', async (path, says, door, to) => {
    const target = await open(path);
    /* The frame has the name of the page, once; the sentence stands under it. */
    expect(says.startsWith(screen.getByRole('heading', { level: 1 }).textContent!)).toBe(true);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(says);
    fireEvent.click(screen.getByRole('button', { name: door }));
    await waitFor(() => expect(target.getHash()).toBe(at(to)));
  });

  it.each([
    ['copied from a tab', 'home?tab=task-blocked'], ['of the old Work', 'workspace?p=task-blocked'], ['of the old board', 'board?p=task-blocked'],
  ])('a link of the laptop opens what it names, and Back does not come by the laptop’s address: %s', async (_, path) => {
    const target = await open(path);
    await waitFor(() => expect(target.getHash()).toMatch(/\/e\/task-blocked/));
    expect((await screen.findAllByText('Wire palette to real command registry')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByTestId('mobile-not-on-phone')).toBeNull();
  });

  it.each(['home', 'workspace', 'board', 'board-v2'])('an address of the laptop that names nothing is Home: %s', async (path) => {
    const target = await open(path);
    expect(target.getHash()).toBe(at('home'));
    expect(screen.getByTestId('home')).toBeTruthy();
  });

  it('a link to a project file says that files open on a laptop', async () => {
    await open('home?fp=proj-1&f=src/a.ts');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('File browser opens on a laptop');
  });

  it('has a start screen', async () => {
    await open('new-session');
    expect(title()).toBe('Start an agent');
    expect(screen.getByTestId('new-session-root')).toBeTruthy();
  });

  it.each([
    ['needs-you', 'Needs you'], ['k/tasks', 'Tasks'], ['k/chats', 'Chats'], ['k/docs', 'Docs'], ['k/sessions', 'Agents'], ['k/teammates', 'Teammates'],
    ['inbox', 'Inbox'], ['settings', 'Settings'], ['help', 'Help'], ['craft', 'Craft'], ['observe', 'Observe'], ['channels', 'Channels'],
  ])('%s still opens, named “%s”', async (path, name) => {
    await open(path);
    expect(title()).toBe(name);
    expect(screen.queryByTestId('mobile-unrouted')).toBeNull();
    expect(screen.queryByTestId('mobile-not-on-phone')).toBeNull();
    expect(screen.getByTestId('mobile-bar')).toBeTruthy();
  });
});

describe('New, on the phone', () => {
  const make = async (type: string) => {
    await press('mobile-new');
    await act(async () => {
      fireEvent.click(within(screen.getByTestId(`mobile-new-${type}`)).getByRole('button'));
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
  };

  it('makes what is made every day: an agent, a chat, a task, a doc', async () => {
    await open('home');
    await press('mobile-new');
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['Start an agent', 'New chat', 'New task', 'New doc']);
  });

  it.each(['task', 'doc'])('a %s is there at once and open, under a name to write over, with Home behind it', async (type) => {
    const target = await open('home');
    await make(type);
    expect(target.getHash()).toMatch(new RegExp(`^${at('e/')}`));
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByTestId('mobile-new-task')).toBeNull();
    await press('mobile-header-back');
    expect(target.getHash()).toBe(at('home'));
  });
});
