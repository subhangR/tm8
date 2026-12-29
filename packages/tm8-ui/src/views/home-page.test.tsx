// @vitest-environment jsdom
/** HOME, in both shells: what comes of the words in the box, and how Home stands among the tabs and under the chat. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult, CreateEntityInput, EntityId } from '@tm8/contract';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget, type MemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';
import { HomeScreen, named, type HomeGate, type HomeLands } from './HomeScreen';
import type { GateData } from './useGateData';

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
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

const box = () => screen.getByTestId('home-box');
const choose = (mode: string) => fireEvent.click(within(box()).getByRole('button', { name: mode }));
const say = async (words: string) => {
  fireEvent.change(box().querySelector('textarea')!, { target: { value: words } });
  await act(async () => { fireEvent.click(screen.getByTestId('home-begin')); });
};
const typed = () => box().querySelector('textarea')!.value;

describe('what the words become', () => {
  const TEAMMATE = { id: 'baker', name: 'Baker', model: 'claude-opus-5-5', agentTool: 'claude-code' };
  const created = (id: string) => ({ entity: { id } }) as unknown as CommandResult;

  function mount({ spawn = async () => 'session-1' as EntityId, teammates = [TEAMMATE] as unknown[], lands = {} as Partial<HomeLands> } = {}) {
    let n = 0;
    const createEntity = vi.fn(async (_: CreateEntityInput) => created(`made-${n += 1}`));
    const launched = vi.fn(spawn);
    const data = {
      seam: { commands: { createEntity } }, spawn: launched, reconcileCommand: vi.fn(),
      launch: { teammates, projects: [], capacity: null },
    } as unknown as GateData;
    const gate: HomeGate = { agents: null, who: `who-${Math.random()}`, viewerId: 'me', doors: { openEntity: vi.fn(), openView: vi.fn(), memberName: () => null } };
    const land: HomeLands = { openEntity: vi.fn(), talk: vi.fn(() => true), ...lands };
    const home = (who = gate.who) => <HomeScreen shape="desk" data={data} spaceId={who} gate={{ ...gate, who }} lands={land} />;
    const { rerender } = render(home());
    return { createEntity, launched, land, inSpace: (who?: string) => rerender(home(who)) };
  }

  it('belong to the Space they were typed in', () => {
    const { inSpace } = mount();
    choose('Task');
    fireEvent.change(box().querySelector('textarea')!, { target: { value: 'Order new boxes' } });
    inSpace('another');
    expect([typed(), screen.getByTestId('home-begin').textContent]).toEqual(['', 'Launch']);
    inSpace();
    expect([typed(), screen.getByTestId('home-begin').textContent]).toEqual(['Order new boxes', 'Save']);
  });

  it('Task: a line is its name, and more is its text under a short name', async () => {
    const { createEntity, land } = mount();
    choose('Task');
    await say('Order new boxes');
    expect(createEntity).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Order new boxes' }));
    expect(JSON.stringify(createEntity.mock.lastCall)).not.toContain('description');
    await act(async () => { fireEvent.click(within(box()).getByRole('button', { name: 'Open it' })); });
    expect(land.openEntity).toHaveBeenCalledWith('made-1', 'task');

    expect(named('Order new boxes')).toEqual({ title: 'Order new boxes' });
    const long = `Order new boxes\n${'for the winter cakes '.repeat(8)}`;
    expect(named(long).title.length).toBeLessThanOrEqual(80);
    expect(named(long).text).toContain('for the winter cakes');
  });

  it('Doc: a page with that name, open in the editor', async () => {
    const { createEntity, land } = mount();
    choose('Doc');
    await say('Winter cakes');
    expect(createEntity).toHaveBeenCalledWith(expect.objectContaining({ kind: 'doc', title: 'Winter cakes' }));
    expect(land.openEntity).toHaveBeenCalledWith('made-1', 'doc');
  });

  it('Chat: handed to a new chat, and kept where none was opened', async () => {
    const { land } = mount();
    choose('Chat');
    await say('What is open?');
    expect(land.talk).toHaveBeenCalledWith('What is open?');
    expect(typed()).toBe('');
    cleanup();
    mount({ lands: { talk: () => false } });
    choose('Chat');
    await say('What is open?');
    expect(within(box()).getByRole('alert').textContent).toBe('No chat was opened. Your words are still here.');
    expect(typed()).toBe('What is open?');
  });

  it('Agent: a task that holds the words, and an agent on it', async () => {
    const { createEntity, launched, land } = mount();
    await say('Write the text for the winter page');
    expect(createEntity).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Write the text for the winter page' }));
    expect(launched).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientMutationId: 'ns-made-1', teamMemberId: 'baker' }));
    await act(async () => { fireEvent.click(within(box()).getByRole('button', { name: 'Open it' })); });
    expect(land.openEntity).toHaveBeenCalledWith('session-1', 'work_session');
  });

  it('Agent, refused: the task stays and is said, and a second press makes no second one', async () => {
    const { createEntity, land } = mount({ spawn: async () => { throw new Error('This project has no commits yet'); } });
    await say('Write the text for the winter page');
    expect(within(box()).getByRole('alert').textContent).toContain('The agent did not start: This project has no commits yet. Your words are kept in a task.');
    await act(async () => { fireEvent.click(screen.getByTestId('home-begin')); });
    expect(createEntity).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.click(within(box()).getByRole('button', { name: 'Open it' })); });
    expect(land.openEntity).toHaveBeenCalledWith('made-1', 'task');
  });

  it('Agent, with nobody to do it: said before anything is made', async () => {
    const { createEntity } = mount({ teammates: [] });
    fireEvent.change(box().querySelector('textarea')!, { target: { value: 'Order new boxes' } });
    expect((screen.getByTestId('home-begin') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('home-runner').textContent!.length).toBeGreaterThan(10);
    expect(createEntity).not.toHaveBeenCalled();
  });
});

const TASK = 'task-4f8c2a9e';
const at = (path: string) => createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}${path}`);
const address = (target: MemoryTarget) => target.getHash().replace(`#/s/${FIXTURE_SPACE_ID}`, '');
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 120)); });
const step = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
/** In the conversation, and no longer in the chat's own box. */
const sentInChat = (words: string) => waitFor(() => {
  const own = screen.getByLabelText<HTMLTextAreaElement>('Message the chat agent');
  expect([own.value, own.closest('[data-testid="chat-home-screen"]')!.textContent!.includes(words)]).toEqual(['', true]);
});

describe('on the desktop', () => {
  const inFront = () => (screen.queryByTestId('tws-start') ? 'home' : 'tab');
  const tabs = () => screen.getAllByRole('tab').length;

  it('comes in front with the tm8 mark, the tabs stay, and Back leads to the one that was there', async () => {
    const target = at(`/home?tab=${TASK}`);
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('tab-workspace'));
    await waitFor(() => expect(inFront()).toBe('tab'));
    await settle();
    const open = tabs();

    await step(() => fireEvent.click(screen.getByRole('button', { name: 'Home' })));
    expect([inFront(), address(target), tabs()]).toEqual(['home', '/home', open]);
    await step(() => target.back());
    expect([inFront(), address(target)]).toEqual(['tab', `/home?tab=${TASK}`]);
    await step(() => target.forward());
    expect([inFront(), address(target)]).toEqual(['home', '/home']);
  });

  it('comes in front of a New tab as well, whose address is Home\'s own', async () => {
    const target = at('/home');
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('tws-start'));
    await step(() => fireEvent.click(screen.getByRole('button', { name: 'Open a new tab' })));
    expect([inFront(), address(target)]).toEqual(['tab', '/home']);
    await step(() => fireEvent.click(screen.getByRole('button', { name: 'Home' })));
    expect([inFront(), address(target)]).toEqual(['home', '/home']);
  });

  it('opens a new chat in a tab of its own, and the words go there', async () => {
    render(<GateApp routerTarget={at('/home')} />);
    await waitFor(() => screen.getByTestId('home-box'));
    await settle();
    choose('Chat');
    await say('What is open?');
    await waitFor(() => expect(inFront()).toBe('tab'));
    await sentInChat('What is open?');
  });
});

describe('on the phone', () => {
  beforeEach(() => storage.set(SHELL_OVERRIDE_KEY, 'mobile'));

  it('is the first page. The chat stands over it, and ‹ leads back', async () => {
    const target = at('/home');
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('home-box'));
    await settle();
    expect(screen.queryByTestId('chat-home-screen')).toBeNull();
    expect(screen.queryByTestId('mobile-header-back')).toBeNull();

    fireEvent.click(screen.getByTestId('home-modes'));
    fireEvent.click(within(box()).getByRole('button', { name: /^Chat/ }));
    await say('What is open?');
    await waitFor(() => screen.getByTestId('chat-home-screen'));
    await settle();
    expect(address(target)).toMatch(/^\/home\/chat/);
    expect(screen.queryByTestId('home-box')).toBeNull();
    await sentInChat('What is open?');

    await step(() => fireEvent.click(screen.getByTestId('mobile-float-back')));
    expect(address(target)).toBe('/home');
    expect(typed()).toBe('');
  });

  it('is under the chat of a cold link too', async () => {
    const target = at('/home/chat');
    render(<GateApp routerTarget={target} />);
    await waitFor(() => screen.getByTestId('chat-home-screen'));
    await settle();
    const back = screen.getByTestId('mobile-float-back');
    expect(back.getAttribute('aria-label')).toBe('Back to Home');
    await step(() => fireEvent.click(back));
    await waitFor(() => screen.getByTestId('home-box'));
    // In its place: the phone's own Back leaves the app and does not lead to the chat again.
    expect(target.entries).toHaveLength(1);
  });

  it('is in the menu, which leads there from any page', async () => {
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
