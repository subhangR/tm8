// @vitest-environment jsdom
/** The labelled sidebar: its order, what each row opens. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { homeRootKinds, kindHint } from '../../domain';
import { getRailStore, resetRailStores, SIDEBAR_OPEN_KEY } from '../runtime/railStore';
import { createWorkspaceStore } from '../runtime/store';
import { WorkspaceProvider, type WorkspaceContextValue, type WorkspaceGateHandles } from './context';
import { NAVIGATOR_STORAGE_KEY } from './navigatorFlag';
import { WorkspaceRail } from './WorkspaceRail';

const SPACE = 'space-sidebar-test';

function mount() {
  const dispatch = vi.fn(() => ({ ok: true }) as never);
  const gate = {
    viewTabs: [{ id: 'tabs', label: 'Work' }, { id: 'craft', label: 'Craft' }, { id: 'graph', label: 'Observe' }],
    shellTabs: [{ id: 'settings', label: 'Settings' }],
    activeViewTabId: 'tabs',
    openPalette: vi.fn(),
    onSelectViewTab: vi.fn(),
    navigateTo: vi.fn(),
    navigateView: vi.fn(),
    data: {
      spaces: [{ id: SPACE, name: 'Acme' }],
      skillOptions: [{ id: 'sk1', display: 'review' }],
      countsFor: (kind: string) => (kind === 'task' ? { total: 4, unseen: 0 } : { total: 0, unseen: 0 }),
    },
  } as unknown as WorkspaceGateHandles;
  const value = {
    runtime: {} as never, store: createWorkspaceStore('v', SPACE), dispatch, viewerId: 'v', spaceId: SPACE, gate,
  } as WorkspaceContextValue;
  render(<WorkspaceProvider value={value}><WorkspaceRail /></WorkspaceProvider>);
  return { dispatch, gate };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  window.localStorage.setItem(SIDEBAR_OPEN_KEY, 'true');
  resetRailStores();
});
afterEach(cleanup);

const kinds = () => [...screen.getByTestId('tws-sidebar').querySelectorAll<HTMLElement>('[data-kind]')].map((el) => el.dataset.kind);

describe('sidebar', () => {
  it('leads with the everyday lists, then code, agents and skills', () => {
    mount();
    expect(kinds()).toEqual([
      'chat', 'work_session', 'task', 'file', 'artifact', 'doc', 'project', 'pull_request', 'team_member', 'skill',
    ]);
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('/review')).toBeTruthy();
  });

  it('shows a count only when there is something to count', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Tasks, 4' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Docs' })).toBeTruthy();
  });

  it('opens a list, a skill, the search and a mode', () => {
    const { dispatch, gate } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Docs' }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ command: 'workspace.browser.set', args: { browserId: 'main', kind: 'doc' } }));
    fireEvent.click(screen.getByText('/review'));
    expect(gate.navigateView).toHaveBeenCalledWith({ view: 'tabs', tab: 'sk1' });
    fireEvent.click(screen.getByRole('button', { name: /^Search/ }));
    expect(gate.openPalette).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Craft' }));
    expect(gate.onSelectViewTab).toHaveBeenCalledWith('craft');
  });

  it('keeps every other kind one press away, under More', () => {
    mount();
    const placed = kinds();
    fireEvent.click(screen.getByTestId('tws-rail-more-toggle'));
    const listed = [...screen.getByTestId('tws-rail-more-toggle-popover').querySelectorAll<HTMLElement>('button[data-kind]')].map((el) => el.dataset.kind);
    expect([...placed, ...listed].sort()).toEqual(homeRootKinds().map((config) => config.kind).sort());
  });

  it('closes to the icon strip and remembers it', () => {
    mount();
    fireEvent.click(screen.getByTestId('tws-sidebar-close'));
    expect(screen.queryByTestId('tws-sidebar')).toBeNull();
    fireEvent.click(screen.getByTestId('tws-rail-expand'));
    expect(getRailStore(SPACE).getState().sidebarOpen).toBe(true);
  });

  it('has a plain line for every built-in list', () => {
    expect(homeRootKinds().map((config) => config.kind).filter((kind) => !kindHint(kind))).toEqual([]);
  });
});
