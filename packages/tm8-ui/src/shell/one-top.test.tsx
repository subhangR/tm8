// @vitest-environment jsdom
/**
 * ONE TOP ON EVERY SCREEN (28 December 2026). Outside Work every screen of the laptop stands in `AppFrame`.
 * Whichever it is, it gets the same top and the same bar, and no second band with a second tm8 mark. The classic layout
 * keeps its header.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceGateHandles } from '../tab-workspace/view/context';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { getPlaceStore, resetPlaceStores } from '../tab-workspace/runtime/placeStore';
import { getRailStore, resetRailStores } from '../tab-workspace/runtime/railStore';
import { AppFrame } from './AppFrame';

const SPACE = 'space-one-top-test';

function mount(title: string, { panel = null, mode }: { panel?: 'host' | null; mode?: string } = {}) {
  const gate = {
    shellTabs: [],
    viewTabs: [],
    openPalette: vi.fn(),
    onSelectViewTab: vi.fn(),
    navigateTo: vi.fn(),
    navigateView: vi.fn(),
    onNotice: vi.fn(),
    accountSlot: undefined,
    switcherSlot: <span data-testid="switcher">space</span>,
    activeViewTabId: null,
  } as unknown as WorkspaceGateHandles;
  const goToWork = vi.fn();
  render(
    <AppFrame gate={gate} spaceId={SPACE} viewerId="viewer-1" title={title} panel={panel} {...(mode ? { pinnedMode: mode } : {})} goToWork={goToWork}>
      <div>{`the page ${title}`}</div>
    </AppFrame>,
  );
  return { gate, goToWork };
}

beforeEach(() => {
  vi.stubEnv('VITE_TM8_UI_NAVIGATOR', '');
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetRailStores();
  resetPlaceStores();
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('in the frame', () => {
  beforeEach(() => window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail'));

  it.each(['Start an agent', 'File browser', 'Git', 'Messages', 'Inbox', 'Help', 'Needs you', 'Agents', 'Observe', 'Settings', 'Craft'])(
    '“%s” has one top, with its name, the space, Search and New, and the bar beside it',
    (title) => {
      mount(title);
      const tops = document.querySelectorAll('header');
      expect(tops).toHaveLength(1);
      const top = within(screen.getByTestId('app-top'));
      expect(top.getByRole('heading', { level: 1 }).textContent).toBe(title);
      expect(top.getByTestId('switcher')).toBeTruthy();
      expect(top.getByRole('button', { name: /Search/ })).toBeTruthy();
      expect(top.getByRole('button', { name: 'New' })).toBeTruthy();
      expect(document.querySelector('.tws-left-header')).toBeNull();
      expect(screen.getByTestId('places-bar')).toBeTruthy();
    },
  );

  it('Search opens the search', () => {
    const { gate } = mount('Git');
    fireEvent.click(screen.getByTestId('search-button'));
    expect(gate.openPalette).toHaveBeenCalled();
  });

  it.each(['Home', 'tm8, Home'])('“%s” goes to Work with no tab and no list on the screen', (name) => {
    getPlaceStore(SPACE).getState().showTab();
    const { goToWork } = mount('Git');
    fireEvent.click(screen.getByRole('button', { name }));
    expect(goToWork).toHaveBeenCalled();
    expect(getPlaceStore(SPACE).getState()).toMatchObject({ tab: false, list: false });
  });

  it('a type pressed on the bar goes to Work with its list open', () => {
    const { goToWork } = mount('Git');
    fireEvent.click(screen.getByTestId('place-task'));
    expect(goToWork).toHaveBeenCalled();
    expect(getPlaceStore(SPACE).getState().list).toBe(true);
  });

  it('puts the column beside a page away and brings it back, and offers neither where there is none', () => {
    mount('Observe', { panel: 'host', mode: 'graph' });
    expect(screen.getByTestId('app-frame-panel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the list' }));
    expect(getRailStore(SPACE).getState().collapsed).toBe(true);
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    expect(screen.queryByTestId('panel-resizer-left')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the list' }));
    expect(screen.getByTestId('app-frame-panel')).toBeTruthy();
    expect(screen.getByTestId('panel-resizer-left')).toBeTruthy();
    cleanup();
    mount('Agents');
    expect(screen.queryByTestId('toggle-list')).toBeNull();
    expect(screen.queryByTestId('panel-resizer-left')).toBeNull();
  });
});

describe('the classic layout', () => {
  it('keeps its left header and the bare host of a panel', () => {
    mount('Observe', { panel: 'host', mode: 'graph' });
    const frame = screen.getByTestId('app-frame');
    expect(frame.dataset.pinnedRail).toBeUndefined();
    expect(frame.querySelector('.tws-left-header')).not.toBeNull();
    expect(screen.queryByTestId('app-top')).toBeNull();
    expect(screen.queryByTestId('places-bar')).toBeNull();
    expect(screen.getByTestId('app-frame-panel').dataset.host).toBe('true');
  });
});
