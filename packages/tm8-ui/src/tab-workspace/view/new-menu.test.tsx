// @vitest-environment jsdom
/**
 * NEW: one button for all that can be made. A terminal asks which project's folder it opens in (task 01a159fa: projects
 * need a working folder, and terminals start from it), and a project that is not trusted says why it cannot.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const start = vi.hoisted(() => ({ startTerminal: vi.fn(), able: true }));
vi.mock('../../views/useSessionStart', () => ({
  useSessionStart: () => ({ startTerminal: start.startTerminal, ...(start.able ? { onAction: vi.fn(), wiredActions: [] } : {}) }),
}));

import { NEW_KINDS } from '../../keyboard';
import { ShellFrameContext, type ShellFrameValue } from './context';
import { NewMenu } from './NewMenu';

const PROJECTS = [
  { id: 'pj-api', name: 'api', trusted: true, detail: 'trusted · /home/me/api' },
  { id: 'pj-old', name: 'legacy', trusted: false, detail: '' },
  { id: 'pj-none', name: 'scratch', trusted: true, detail: '', scratch: true },
];

function mount() {
  const createKind = vi.fn();
  const frame = { gate: { data: { launch: { projects: PROJECTS } }, onNotice: vi.fn() }, spaceId: 'sp-1', createKind, openEntity: vi.fn() };
  render(<ShellFrameContext.Provider value={frame as unknown as ShellFrameValue}><NewMenu /></ShellFrameContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: 'New' }));
  return { createKind };
}
const words = () => screen.getAllByRole('menuitem').map((row) => row.querySelector('.fr-menu__words')?.textContent);

afterEach(() => {
  cleanup();
  start.startTerminal.mockReset();
  start.able = true;
});

describe('New', () => {
  it('names everything that can be made in a word, what is made every day first, each with its keys', () => {
    mount();
    expect(words().slice(0, 6)).toEqual(['Agent', 'Chat', 'Task', 'Doc', 'Drawing', 'Terminal']);
    expect(words()).toHaveLength(NEW_KINDS.length + 1);
    expect(screen.getByTestId('new-task').getAttribute('aria-keyshortcuts')).toBe('n t');
  });

  it('makes what was pressed, and closes', () => {
    const { createKind } = mount();
    fireEvent.click(screen.getByTestId('new-doc'));
    expect(createKind).toHaveBeenCalledExactlyOnceWith('doc');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('is walked with the arrows, and closed with Escape', () => {
    mount();
    expect(document.activeElement).toBe(screen.getByTestId('new-work_session'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('new-chat'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByTestId('new-loop'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('a new terminal', () => {
  it('asks for the project, shows its folder, and opens there', () => {
    mount();
    fireEvent.click(screen.getByTestId('new-terminal'));
    expect(start.startTerminal).not.toHaveBeenCalled();
    expect(words()).toEqual(['api/home/me/api', 'legacyNot trusted yet. An admin can allow it in Settings.', 'No projectAn empty folder of its own']);
    fireEvent.click(screen.getByTestId('new-terminal-pj-api'));
    expect(start.startTerminal).toHaveBeenCalledExactlyOnceWith('pj-api');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens without a project', () => {
    mount();
    fireEvent.click(screen.getByTestId('new-terminal'));
    fireEvent.click(screen.getByTestId('new-terminal-none'));
    expect(start.startTerminal).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('is refused in a project that is not trusted, and the row says why', () => {
    mount();
    fireEvent.click(screen.getByTestId('new-terminal'));
    const legacy = screen.getByTestId('new-terminal-pj-old');
    expect(legacy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(legacy);
    expect(start.startTerminal).not.toHaveBeenCalled();
  });

  it('is refused with a reason where no server could open one', () => {
    start.able = false;
    mount();
    const row = screen.getByTestId('new-terminal');
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.title).toBe('There is no server here to open one on');
    fireEvent.click(row);
    expect(screen.queryByTestId('new-terminal-menu')).toBeNull();
  });
});
