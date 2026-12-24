// @vitest-environment jsdom
/**
 * The Workspace icon rail (task 01a1112a-c568): hold-to-pin vs click, pinned
 * kinds moved out of the list, the flat list of EVERY kind (task 01a122ea-b5d9),
 * the bottom three and the account card, the persisted expanded flag, and the
 * separation from Home's pins.
 */
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityId, SpaceId } from '@tm8/contract';
import { homeRailGroups, homeRootKinds } from '../../domain';
import { DESIGN_KIND } from '../../domain/design';
import { AttentionProvider } from '../../attention';
import { fakeSeam, ME, req } from '../../attention/fake-attention-seam.test-support';
import { loadRailPins } from '../../stores/homeRailStore';
import { getRailStore, RAIL_EXPANDED_KEY, railPinsKey, resetRailStores } from '../runtime/railStore';
import { createWorkspaceStore } from '../runtime/store';
import { isWorkspaceKind } from '../runtime/types';
import { NAVIGATOR_STORAGE_KEY } from './navigatorFlag';
import { WorkspaceProvider, type WorkspaceContextValue, type WorkspaceGateHandles } from './context';
import { HOLD_MS, WorkspaceRail } from './WorkspaceRail';

const SPACE = 'space-rail-test';

function mount(gateOverrides: Partial<WorkspaceGateHandles> = {}, around: (rail: ReactNode) => ReactNode = (rail) => rail) {
  const store = createWorkspaceStore('viewer-1', SPACE);
  const dispatch = vi.fn(() => ({ ok: true }) as never);
  const gate = {
    shellTabs: [
      { id: 'craft', label: 'Craft' },
      { id: 'settings', label: 'Settings' },
      { id: 'help', label: 'Help' },
    ],
    openPalette: vi.fn(),
    onSelectViewTab: vi.fn(),
    navigateTo: vi.fn(),
    accountSlot: undefined,
    activeViewTabId: null,
    ...gateOverrides,
  } as unknown as WorkspaceGateHandles;
  const value = { runtime: {} as never, store, dispatch, viewerId: 'viewer-1', spaceId: SPACE, gate } as WorkspaceContextValue;
  const view = render(
    <WorkspaceProvider value={value}>
      {around(<WorkspaceRail />)}
    </WorkspaceProvider>,
  );
  return { view, store, dispatch, gate };
}

const kindButtons = (kind: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>(`button[data-kind="${kind}"]`));

beforeEach(() => {
  window.localStorage.clear();
  resetRailStores();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('hold to pin', () => {
  it('a press shorter than the hold is a click', () => {
    vi.useFakeTimers();
    const { dispatch } = mount();
    const [task] = kindButtons('task').filter((b) => b.dataset.placement === 'pinned');
    fireEvent.pointerDown(task!, { button: 0, clientX: 10, clientY: 10 });
    act(() => vi.advanceTimersByTime(HOLD_MS - 100));
    fireEvent.pointerUp(task!);
    fireEvent.click(task!);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'workspace.browser.set', args: { browserId: 'main', kind: 'task' } }),
    );
    expect(getRailStore(SPACE).getState().pins).toContain('task');
  });

  it('a full hold toggles the pin and swallows the release click', () => {
    vi.useFakeTimers();
    const { dispatch } = mount();
    const [project] = kindButtons('project');
    expect(getRailStore(SPACE).getState().pins).not.toContain('project');
    fireEvent.pointerDown(project!, { button: 0, clientX: 10, clientY: 10 });
    act(() => vi.advanceTimersByTime(HOLD_MS));
    fireEvent.pointerUp(project!);
    fireEvent.click(project!);
    expect(dispatch).not.toHaveBeenCalled();
    expect(getRailStore(SPACE).getState().pins).toContain('project');
    expect(screen.getByTestId('tws-rail-live').textContent).toBe('Pinned Projects');
    expect(JSON.parse(window.localStorage.getItem(railPinsKey(SPACE))!)).toContain('project');
  });

  it('moving past the slop cancels the hold', () => {
    vi.useFakeTimers();
    mount();
    const [project] = kindButtons('project');
    fireEvent.pointerDown(project!, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(project!, { clientX: 20, clientY: 10 });
    act(() => vi.advanceTimersByTime(HOLD_MS + 50));
    expect(getRailStore(SPACE).getState().pins).not.toContain('project');
  });

  it('holding Enter pins without clicking; a short Enter clicks', () => {
    vi.useFakeTimers();
    const { dispatch } = mount();
    const [project] = kindButtons('project');
    fireEvent.keyDown(project!, { key: 'Enter' });
    act(() => vi.advanceTimersByTime(HOLD_MS));
    fireEvent.keyUp(project!, { key: 'Enter' });
    expect(dispatch).not.toHaveBeenCalled();
    expect(getRailStore(SPACE).getState().pins).toContain('project');
    const [moved] = kindButtons('project');
    fireEvent.keyDown(moved!, { key: 'Enter' });
    fireEvent.keyUp(moved!, { key: 'Enter' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('pinned section', () => {
  it('the six default pins are Pinned, in order', () => {
    mount();
    const pinned = Array.from(
      screen.getByTestId('tws-rail-pinned').querySelectorAll<HTMLElement>('[data-kind]'),
    ).map((b) => b.dataset.kind);
    expect(pinned).toEqual(['chat', 'task', 'work_session', 'doc', 'artifact', 'team_member']);
  });

  it('a pinned kind moves to Pinned and leaves the list', () => {
    mount();
    const pinned = within(screen.getByTestId('tws-rail-pinned'));
    expect(pinned.getByRole('button', { name: /^Tasks/ })).toBeTruthy();
    const tasks = kindButtons('task');
    expect(tasks.map((b) => b.dataset.placement)).toEqual(['pinned']);
    expect(tasks[0]!.getAttribute('aria-current')).toBe('true');
  });

  it('pinning moves the kind up; unpinning puts it at the top of the list, newest first', () => {
    vi.useFakeTimers();
    mount();
    const hold = (button: HTMLButtonElement) => {
      fireEvent.pointerDown(button, { button: 0, clientX: 10, clientY: 10 });
      act(() => vi.advanceTimersByTime(HOLD_MS));
      fireEvent.pointerUp(button);
    };
    const listOrder = () =>
      Array.from(screen.getByTestId('tws-rail-kinds').querySelectorAll<HTMLElement>('[data-kind]')).map((b) => b.dataset.kind);
    const before = listOrder();
    hold(kindButtons('project')[0]!);
    expect(kindButtons('project').map((b) => b.dataset.placement)).toEqual(['pinned']);
    expect(listOrder()).toEqual(before.filter((k) => k !== 'project'));
    hold(kindButtons('project')[0]!);
    expect(kindButtons('project').map((b) => b.dataset.placement)).toEqual(['list']);
    expect(listOrder()).toEqual(['project', ...before.filter((k) => k !== 'project')]);
    hold(kindButtons('task')[0]!);
    expect(listOrder().slice(0, 2)).toEqual(['task', 'project']);
    expect(getRailStore(SPACE).getState().lifted).toEqual(['task', 'project']);
    resetRailStores();
    expect(getRailStore(SPACE).getState().lifted).toEqual(['task', 'project']);
  });

  it('an empty stored list pins nothing and hides the section', () => {
    window.localStorage.setItem(railPinsKey(SPACE), '[]');
    mount();
    expect(screen.queryByTestId('tws-rail-pinned')).toBeNull();
  });
});

describe('the kind list', () => {
  it('draws every kind flat, in the Home rail order — no group headings, nothing to expand', () => {
    mount();
    const list = screen.getByTestId('tws-rail-kinds');
    const kinds = Array.from(list.querySelectorAll<HTMLElement>('[data-kind]')).map((b) => b.dataset.kind);
    const pins = getRailStore(SPACE).getState().pins;
    expect(kinds).toEqual(homeRootKinds().map((config) => config.kind).filter((k) => !pins.includes(k)));
    /* `doc` is a DEFAULT PIN now (design doc 01a1465d-a2b7 decision 1), so
       the unpinned kind this asserts is one the defaults do not take. */
    expect(kinds).toContain('story');
    expect(kinds).not.toContain('doc');
    /* Not only the kinds Work's browser holds: the admin and code kinds too. */
    expect(kinds).toEqual(expect.arrayContaining(['commit', 'credential', 'memory', 'loop']));
    for (const label of ['Work', 'Library', 'Agents & People', 'Code']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
    expect(list.querySelector('[aria-expanded]')).toBeNull();
  });

  it('every kind opens in the browser, the admin and code kinds too (task 01a14c16)', () => {
    const { dispatch, gate } = mount();
    fireEvent.click(kindButtons('doc')[0]!);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'workspace.browser.set', args: { browserId: 'main', kind: 'doc' } }),
    );
    expect(isWorkspaceKind('credential')).toBe(true);
    fireEvent.click(kindButtons('credential')[0]!);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'workspace.browser.set', args: { browserId: 'main', kind: 'credential' } }),
    );
    expect(gate.navigateTo).not.toHaveBeenCalled();
  });

  it('the craft kind opens Craft mode, not a list (Craft redesign §2)', () => {
    const navigateView = vi.fn();
    const { dispatch, gate } = mount({ navigateView });
    fireEvent.click(kindButtons(DESIGN_KIND)[0]!);
    expect(navigateView).toHaveBeenCalledWith({ view: 'craft' });
    expect(gate.navigateTo).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('any kind can be pinned, not only the ones Work holds', () => {
    window.localStorage.setItem(railPinsKey(SPACE), JSON.stringify(['commit', 'task']));
    mount();
    const pinned = Array.from(screen.getByTestId('tws-rail-pinned').querySelectorAll<HTMLElement>('[data-kind]')).map((b) => b.dataset.kind);
    expect(pinned).toEqual(['commit', 'task']);
    expect(kindButtons('commit').map((b) => b.dataset.placement)).toEqual(['pinned']);
  });
});

describe('expand', () => {
  it('the expanded flag toggles from the button and ⌘\\, and persists', () => {
    mount();
    const toggle = screen.getByTestId('tws-rail-expand');
    expect(toggle.getAttribute('aria-label')).toBe('Expand sidebar');
    fireEvent.click(toggle);
    expect(screen.getByTestId('tws-rail').hasAttribute('data-rail-expanded')).toBe(true);
    expect(window.localStorage.getItem(RAIL_EXPANDED_KEY)).toBe('true');
    fireEvent.keyDown(window, { key: '\\', metaKey: true });
    expect(window.localStorage.getItem(RAIL_EXPANDED_KEY)).toBe('false');
    fireEvent.keyDown(window, { key: '\\', metaKey: true });
    cleanup();
    resetRailStores();
    expect(getRailStore(SPACE).getState().expanded).toBe(true);
  });
});

describe('the bottom three and the account card', () => {
  it('keeps secondary screens out of the rail', () => {
    mount();
    expect(screen.getByTestId('tws-rail-kinds')).toBeTruthy();
    expect(screen.queryByTestId('tws-rail-tools')).toBeNull();
    expect(screen.queryByTestId('tws-rail-switch')).toBeNull();
    expect(document.querySelector('[data-rail-tool]')).toBeNull();
    /* "Files" is not checked by name: the `file` kind's own button carries it. */
    for (const name of ['Command palette', 'Inbox', 'Messages', 'Git', 'Help']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('pins Settings beside the account and expand buttons', () => {
    mount();
    const names = Array.from(screen.getByRole('group', { name: 'Rail controls' }).querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label'),
    );
    /* No attention provider in this mount, so the bell draws nothing. */
    expect(names).toEqual(['Settings', 'Account: You', 'Expand sidebar']);
  });

  it('a request opens where it is answered: an approval in its craft, a merge on its pull request, a question on Needs you', async () => {
    const navigateView = vi.fn();
    const fake = fakeSeam([
      req({ entityId: 'craft-1', assigneeId: ME as EntityId, origin: 'system', signal: 'craft_approval', actionType: 'approve', reason: 'Approve the prototype' }),
      req({ entityId: 'pr-1', assigneeId: ME as EntityId, origin: 'system', signal: 'merge', actionType: 'approve', reason: 'Merge acme/shop#12?' }),
      req({ entityId: 'task-1', assigneeId: ME as EntityId }),
    ]);
    fake.seam.entity = vi.fn(async (id) => ({ title: `Title ${id}`, state: { kind: ({ 'craft-1': DESIGN_KIND, 'pr-1': 'pull_request' } as Record<string, string>)[id] ?? 'task' } })) as never;
    mount({ navigateView }, (rail) => <AttentionProvider seam={fake.seam} spaceId={SPACE as SpaceId} viewerId={ME} delayMs={0}>{rail}</AttentionProvider>);
    for (const [root, opens] of [
      ['craft-1', { view: 'craft', craftId: 'craft-1' }], ['pr-1', { view: 'tabs', tab: 'pr-1' }], ['task-1', { view: 'needsYou', rootId: 'task-1' }],
    ] as const) {
      fireEvent.click(screen.getByTestId('tws-rail-attention'));
      fireEvent.click(await screen.findByText(`Title ${root}`));
      expect(navigateView).toHaveBeenLastCalledWith(opens);
    }
  });

  it('the avatar opens the account menu inline in a card beside the rail, and a row closes it', () => {
    const onClose = vi.fn();
    function FakeAccount(props: { inline?: boolean; onClose?: () => void }) {
      onClose.mockImplementation(() => props.onClose?.());
      return (
        <div data-testid="fake-account" data-inline={props.inline ? 'yes' : 'no'}>
          <button type="button" onClick={onClose}>
            Space settings
          </button>
        </div>
      );
    }
    mount({ accountSlot: <FakeAccount /> });
    const you = screen.getByTestId('tws-rail-user');
    expect(you.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('fake-account')).toBeNull();
    fireEvent.click(you);
    expect(you.getAttribute('aria-expanded')).toBe('true');
    const card = screen.getByTestId('tws-rail-user-popover');
    expect(card.dataset.pop).toBe('user');
    expect(within(card).getByTestId('fake-account').dataset.inline).toBe('yes');
    fireEvent.click(within(card).getByRole('button', { name: 'Space settings' }));
    expect(screen.queryByTestId('tws-rail-user-popover')).toBeNull();
  });

  it('with no account the card still opens, with the name and a Settings row', () => {
    const { gate } = mount();
    fireEvent.click(screen.getByTestId('tws-rail-user'));
    const card = screen.getByTestId('tws-rail-user-popover');
    expect(card.textContent).toContain('You');
    fireEvent.click(within(card).getByRole('button', { name: 'Settings' }));
    expect(gate.onSelectViewTab).toHaveBeenCalledWith('settings');
    expect(screen.queryByTestId('tws-rail-user-popover')).toBeNull();
  });
});

describe('pinned-only rail: More kinds is a popover (task 01a181da-c799)', () => {
  const mountPinnedOnly = () => {
    window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
    return mount({ viewTabs: [], goHome: vi.fn() } as Partial<WorkspaceGateHandles>);
  };
  const rail = () => screen.getByTestId('tws-rail');
  const popover = () => screen.queryByTestId('tws-rail-more-toggle-popover');

  it('the rail draws only the pins and ⋯; the rest is never inline, open or shut', () => {
    mountPinnedOnly();
    const pins = getRailStore(SPACE).getState().pins;
    const railKinds = () => Array.from(rail().querySelectorAll<HTMLElement>('.tws-rail-btn[data-kind]')).map((b) => b.dataset.kind);
    expect(railKinds()).toEqual(pins);
    expect(popover()).toBeNull();
    const more = screen.getByTestId('tws-rail-more-toggle');
    expect(more.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    /* The rail itself did not grow: its own kind buttons are still the pins. */
    expect(railKinds()).toEqual(pins);
    const card = popover()!;
    expect(card.getAttribute('role')).toBe('dialog');
    expect(card.dataset.pop).toBe('more');
    const listed = Array.from(card.querySelectorAll<HTMLElement>('button[data-kind]')).map((b) => b.dataset.kind);
    expect(listed).toEqual(homeRootKinds().map((c) => c.kind).filter((k) => !pins.includes(k)));
    expect(within(card).getByTestId('tws-rail-sources')).toBeTruthy();
    fireEvent.click(more);
    expect(popover()).toBeNull();
  });

  it('the card groups the kinds under the Home rail headings, pinned kinds left out (task 01a18266)', () => {
    mountPinnedOnly();
    const pins = getRailStore(SPACE).getState().pins;
    fireEvent.click(screen.getByTestId('tws-rail-more-toggle'));
    const drawn = Array.from(popover()!.querySelectorAll<HTMLElement>('[data-group]')).map((g) => ({
      label: g.querySelector('.tws-rail-more-heading')!.textContent,
      kinds: Array.from(g.querySelectorAll<HTMLElement>('button[data-kind]')).map((b) => b.dataset.kind),
    }));
    const expected = homeRailGroups()
      .map((g) => ({ label: g.label, kinds: g.kinds.map((c) => c.kind).filter((k) => !pins.includes(k)) }))
      .filter((g) => g.kinds.length > 0);
    expect(drawn).toEqual(expected);
    expect(drawn.map((g) => g.label)).toEqual(expect.arrayContaining(['Work', 'Library', 'Code', 'Admin']));
    expect(within(popover()!).getByRole('group', { name: 'Code' })).toBeTruthy();
  });

  it('a row opens its kind and closes the card', () => {
    const { dispatch } = mountPinnedOnly();
    fireEvent.click(screen.getByTestId('tws-rail-more-toggle'));
    fireEvent.click(popover()!.querySelector<HTMLButtonElement>('button[data-kind="story"]')!);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'workspace.browser.set', args: { browserId: 'main', kind: 'story' } }),
    );
    expect(popover()).toBeNull();
  });

  it('a pin button pins the kind onto the rail, out of the card, and the card stays open', () => {
    vi.useFakeTimers();
    const { dispatch } = mountPinnedOnly();
    fireEvent.click(screen.getByTestId('tws-rail-more-toggle'));
    fireEvent.click(within(popover()!).getByRole('button', { name: 'Pin Stories' }));
    expect(getRailStore(SPACE).getState().pins).toContain('story');
    expect(dispatch).not.toHaveBeenCalled();
    expect(popover()).not.toBeNull();
    expect(popover()!.querySelector('[data-kind="story"]')).toBeNull();
    expect(screen.getByTestId('tws-rail-pinned').querySelector('[data-kind="story"]')).not.toBeNull();
    expect(screen.getByTestId('tws-rail-live').textContent).toBe('Pinned Stories');
    act(() => vi.runOnlyPendingTimers());
    expect(popover()!.contains(document.activeElement)).toBe(true);
  });

  it('Escape closes the card', () => {
    mountPinnedOnly();
    fireEvent.click(screen.getByTestId('tws-rail-more-toggle'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(popover()).toBeNull();
  });
});

describe('separation from Home', () => {
  it('Workspace pins never touch Home pins', () => {
    const homeBefore = loadRailPins(SPACE);
    getRailStore(SPACE).getState().togglePin('doc');
    expect(window.localStorage.getItem(`tm8.home.rail-pins:${SPACE}`)).toBeNull();
    expect(loadRailPins(SPACE)).toEqual(homeBefore);
  });
});
