// @vitest-environment jsdom
/**
 * THE BAR AND MORE: six places at most, each with its word, and every type and screen that is not on the bar one press
 * further. "Change the bar" writes the person's pins and lets four stand there.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttentionApiProvider, type AttentionApi } from '../../attention';
import { NeedsYouProvider } from '../../attention/needs-you-store';
import { homeRootKinds, retiredWordsIn } from '../../domain';
import { getRailStore, resetRailStores } from '../runtime/railStore';
import { ShellFrameContext, type ShellFrameValue } from './context';
import { NAVIGATOR_STORAGE_KEY } from './navigatorFlag';
import { PlacesBar } from './PlacesBar';

const SPACE = 'sp-bar';

function mount({ frame = {}, gate = {}, attention }: { frame?: Partial<ShellFrameValue>; gate?: object; attention?: Partial<AttentionApi> } = {}) {
  const value = {
    gate: {
      viewTabs: [{ id: 'workspace-tabs', label: 'Work' }, { id: 'craft', label: 'Craft' }, { id: 'graph', label: 'Observe' }],
      shellTabs: [], navigateView: vi.fn(), navigateTo: vi.fn(), onSelectViewTab: vi.fn(), activeViewTabId: null, accountSlot: undefined, ...gate,
    },
    spaceId: SPACE, currentKind: null, currentSource: null, panelWidth: 320,
    selectKind: vi.fn(), selectSource: vi.fn(), createKind: vi.fn(), openEntity: vi.fn(), goHome: vi.fn(), ...frame,
  } as unknown as ShellFrameValue;
  const bar = <ShellFrameContext.Provider value={value}><PlacesBar /></ShellFrameContext.Provider>;
  render(attention ? (
    <AttentionApiProvider api={attention as AttentionApi}>
      <NeedsYouProvider seam={{ commands: {} } as never} spaceId={SPACE}>{bar}</NeedsYouProvider>
    </AttentionApiProvider>
  ) : bar);
  return value;
}
const words = () => [...screen.getByTestId('places-bar').querySelectorAll('.fr-bar__places > li')].map((li) => li.querySelector('button')!.textContent);
/** So many questions with this person's name on them. */
const waiting = (mine: number, over: Partial<AttentionApi> = {}): Partial<AttentionApi> => {
  const queue = Array.from({ length: mine }, (_, i) => {
    const primary = { id: `ask-${i}`, entityId: `task-${i}`, reason: 'Which one?', createdAt: '2026-12-28T10:00:00.000Z', requestedBy: { id: 'forge', displayName: 'forge', isAgent: true } };
    return { rootId: `task-${i}`, title: `Task ${i}`, kind: 'task', primary, requests: [primary] };
  });
  return { status: 'ready', viewerId: 'me', queue: () => queue as never, ...over };
};

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  resetRailStores();
});
afterEach(cleanup);

describe('the bar', () => {
  it('has six places and More, each with its word', () => {
    mount();
    expect(words()).toEqual(['Home', 'Needs you', 'Chats', 'Tasks', 'Agents', 'Docs', 'More']);
  });

  it('never grows past six, however many types a device holds', () => {
    getRailStore(SPACE).getState().setPins(homeRootKinds().map((config) => config.kind));
    mount();
    expect(words()).toHaveLength(7);
  });

  it('says how much waits for this person, and no other number', () => {
    mount({ attention: waiting(3) });
    const place = screen.getByTestId('place-needs-you');
    expect(place.textContent).toBe('Needs you3');
    expect(place.getAttribute('aria-label')).toBe('Needs you, 3 things wait for you');
    expect(words().filter((word) => /\d/.test(word ?? ''))).toEqual(['Needs you3']);
  });

  it.each([['the laptop', './frame.css', '.fr-root:has(.kit-plate) .fr-place__count'], ['the phone', '../../mobile/mobile-tabbar.css', '.mobile-frame:has(.kit-plate) .mobile-bar__count']])(
    'calls its number out on %s, but not beside the plate that says it: one yellow at a time, on every page',
    (_, sheet, rule) => {
      const css = readFileSync(fileURLToPath(new URL(sheet, import.meta.url)), 'utf8');
      expect(css).toContain(`${rule} { background: `);
      expect(css).toMatch(/count \{[^}]*background: var\(--kit-ask\)/);
    },
  );

  it.each([['nothing waits', waiting(0)], ['it is not known yet', waiting(3, { status: 'loading' })], ['it is not known who looks', waiting(3, { viewerId: null })]])(
    'shows no number when %s',
    (_, attention) => {
      mount({ attention });
      expect(screen.getByTestId('place-needs-you').textContent).toBe('Needs you');
    },
  );

  it('marks the one place that is on the screen', () => {
    mount({ frame: { currentKind: 'task' } });
    expect([...document.querySelectorAll('[aria-current]')].map((place) => place.textContent)).toEqual(['Tasks']);
    cleanup();
    mount({ frame: { atHome: true } });
    expect([...document.querySelectorAll('[aria-current]')].map((place) => place.textContent)).toEqual(['Home']);
    cleanup();
    mount({ frame: { currentKind: 'artifact' } });
    expect([...document.querySelectorAll('[aria-current]')].map((place) => place.textContent)).toEqual(['More']);
  });

  it('leads home, to what waits, to a list, and to the agents’ own page where there is one', () => {
    const board = { open: vi.fn(), current: false };
    const frame = mount({ gate: { agentsBoard: board } });
    fireEvent.click(screen.getByTestId('place-home'));
    expect(frame.goHome).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('place-needs-you'));
    expect(frame.gate.navigateView).toHaveBeenCalledWith({ view: 'needsYou' });
    fireEvent.click(screen.getByTestId('place-doc'));
    expect(frame.selectKind).toHaveBeenCalledExactlyOnceWith('doc');
    fireEvent.click(screen.getByTestId('place-work_session'));
    expect(board.open).toHaveBeenCalledOnce();
  });
});

describe('More', () => {
  const open = () => fireEvent.click(screen.getByTestId('place-more'));

  it('has every type that is not on the bar, once, and the screens', () => {
    mount();
    open();
    const card = within(screen.getByTestId('more-card'));
    const onBar = ['chat', 'task', 'work_session', 'doc'];
    for (const { kind } of homeRootKinds()) {
      expect(card.queryAllByTestId(`more-type-${kind}`), kind).toHaveLength(onBar.includes(kind) || kind === 'craft' ? 0 : 1);
    }
    for (const id of ['craft', 'observe', 'inbox', 'messages', 'files', 'git', 'help', 'settings']) expect(card.getByTestId(`more-${id}`)).toBeTruthy();
  });

  it('says nothing in a word the list retired', () => {
    mount();
    open();
    expect(retiredWordsIn(screen.getByTestId('more-card').textContent!.replace(/([a-z])([A-Z])/g, '$1 $2'))).toEqual([]);
  });

  it('keeps the list of agents, by a name of its own, while the bar leads to their page', () => {
    const frame = mount({ gate: { agentsBoard: { open: vi.fn(), current: false } } });
    open();
    fireEvent.click(screen.getByText('Filter all agents'));
    expect(frame.selectKind).toHaveBeenCalledExactlyOnceWith('work_session');
    expect(screen.queryByTestId('more-card')).toBeNull();
  });

  it('shows what an admin added to the menu of the space', () => {
    const frame = mount({ gate: { shellTabs: [{ id: 'g-rituals', label: 'Our rituals' }, { id: 'help', label: 'Help' }] } });
    open();
    fireEvent.click(within(screen.getByRole('region', { name: 'Added for this space' })).getByText('Our rituals'));
    expect(frame.gate.onSelectViewTab).toHaveBeenCalledExactlyOnceWith('g-rituals');
  });
});

describe('Change the bar', () => {
  const open = () => {
    fireEvent.click(screen.getByTestId('place-more'));
    fireEvent.click(screen.getByRole('button', { name: 'Change the bar' }));
  };
  const choice = (name: string) => within(screen.getByTestId('change-bar')).getByRole('switch', { name });

  it('takes a type off and puts another there, and the bar follows at once', () => {
    mount();
    open();
    act(() => { fireEvent.click(choice('Docs')); });
    act(() => { fireEvent.click(choice('Stories')); });
    expect(getRailStore(SPACE).getState().pins).toEqual(['chat', 'task', 'work_session', 'story']);
    expect(words()).toEqual(['Home', 'Needs you', 'Chats', 'Tasks', 'Agents', 'Stories', 'More']);
  });

  it('refuses a fifth with a reason, and pushes none off', () => {
    mount();
    open();
    const fifth = choice('Stories');
    expect(fifth.getAttribute('aria-disabled')).toBe('true');
    expect(fifth.title).not.toBe('');
    const before = getRailStore(SPACE).getState().pins;
    fireEvent.click(fifth);
    expect(getRailStore(SPACE).getState().pins).toEqual(before);
    expect(screen.getByRole('status').textContent).toContain('Four types stand on the bar.');
  });
});
