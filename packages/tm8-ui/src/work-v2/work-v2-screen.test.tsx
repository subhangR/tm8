// @vitest-environment jsdom
/**
 * WORK V2, MOUNTED: GateApp over the fixture seam at `#/s/{s}/work-v2`.
 *
 * What these cases pin:
 *  · the address opens the page, on the three-mode desktop, with no redirect;
 *  · the three columns are there: chats, the centre, the tree of the work;
 *  · the tree shows the Space's real tasks, each with its status as a word;
 *  · a row opens its task in the centre, with the explicit completion control;
 *  · the quick field adds a task from one typed line;
 *  · Work itself is untouched: its own address still opens Work.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within, type RenderResult } from '@testing-library/react';
import { GateApp } from '../views/GateApp';
import { resetNav } from '../stores/navStore';
import { screenStackStore } from '../stores/screenStackStore';
import { createMemoryTarget } from '../routes';
import { FIXTURE_SPACE_ID } from '../fixtures';

const SPACE = FIXTURE_SPACE_ID;
const GUIDE = 'Session tree guide lines';

/** The router-mount storage double: this runner's localStorage lacks setItem. */
function installStorage(): void {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  Object.defineProperty(window, 'localStorage', { configurable: true, value: store });
}

beforeEach(() => {
  installStorage();
  resetNav();
  screenStackStore.getState().clearAll();
});

afterEach(() => {
  cleanup();
});

async function mount(): Promise<RenderResult> {
  const view = render(<GateApp routerTarget={createMemoryTarget(`#/s/${SPACE}/work-v2`)} />);
  await waitFor(() => view.getByTestId('work-v2-screen'));
  return view;
}

const rowOf = async (view: RenderResult, title: string): Promise<HTMLElement> => {
  const tree = view.getByTestId('wv2-work');
  return waitFor(() => {
    const row = within(tree).getAllByRole('treeitem').find((item) => item.textContent?.includes(title));
    if (!row) throw new Error(`no row for ${title}`);
    return row;
  });
};

describe('work v2, mounted', () => {
  it('opens at its own address with chats, the centre and the tree of the work', async () => {
    const view = await mount();
    expect(view.getByTestId('wv2-chats')).toBeTruthy();
    expect(view.getByTestId('wv2-chat')).toBeTruthy();
    expect(view.getByTestId('wv2-quick-input')).toBeTruthy();
    expect(view.getByTestId('wv2-queue').textContent).toMatch(/need|Nothing needs you/);
  });

  it('shows the real tasks of the Space, each with its status as a word', async () => {
    const view = await mount();
    const row = await rowOf(view, GUIDE);
    expect(row.getAttribute('data-type')).toBe('task');
    expect(row.querySelector('.wv2-row__word')?.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('a row opens its task in the centre, with the completion control and a way back', async () => {
    const view = await mount();
    const row = await rowOf(view, GUIDE);
    fireEvent.click(within(row).getByRole('button', { name: new RegExp(`^${GUIDE}`) }));
    /* A task that waits on the person answers from the peek first. */
    const peek = view.queryByTestId('wv2-peek-open');
    if (peek) fireEvent.click(peek);
    await waitFor(() => view.getByTestId('wv2-complete'));
    expect(view.getByRole('heading', { name: GUIDE })).toBeTruthy();
    fireEvent.click(view.getByTestId('wv2-back'));
    await waitFor(() => view.getByTestId('wv2-chat'));
  });

  it('the quick field adds a task from one typed line', async () => {
    const view = await mount();
    await rowOf(view, GUIDE);
    const input = view.getByTestId('wv2-quick-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Tidy the importer logs' } });
    /* Shift+Enter adds the task and starts no session. */
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    await rowOf(view, 'Tidy the importer logs');
    await waitFor(() => expect(input.value).toBe(''));
  });

  it('Enter starts a session on the new task and opens it in the centre', async () => {
    const view = await mount();
    await rowOf(view, GUIDE);
    const input = view.getByTestId('wv2-quick-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Trim the release notes' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const task = await waitFor(() => view.getByTestId('wv2-task'));
    expect(within(task).getByRole('heading', { name: 'Trim the release notes' })).toBeTruthy();
    /* The tree shows the task and, under it, the session that was started on it. */
    const row = await rowOf(view, 'Trim the release notes');
    expect(row.getAttribute('data-type')).toBe('task');
    await waitFor(() => {
      const rows = within(view.getByTestId('wv2-work')).getAllByRole('treeitem');
      const under = rows[rows.indexOf(row) + 1];
      expect(under?.getAttribute('data-type')).toBe('session');
    });
  });

  it('a task ready for review answers from the peek, and says why it cannot be completed yet', async () => {
    const view = await mount();
    await rowOf(view, GUIDE);
    fireEvent.click(view.getByTestId('wv2-lens-review'));
    const rows = await waitFor(() => {
      const found = within(view.getByTestId('wv2-work')).getAllByRole('treeitem');
      expect(found).toHaveLength(1);
      return found;
    });
    expect(rows[0]!.textContent).toContain('Ready for review');
    fireEvent.click(rows[0]!.querySelector('.wv2-row__main')!);
    expect(view.getByTestId('wv2-peek').textContent).toContain('Ready for review');
    fireEvent.click(view.getByTestId('wv2-peek-open'));
    const complete = await waitFor(() => view.getByTestId('wv2-complete') as HTMLButtonElement);
    expect(view.queryByTestId('wv2-peek')).toBeNull();
    expect(complete.disabled).toBe(true);
    expect(complete.parentElement?.textContent).toMatch(/\d of \d criteria met/);
  });

  it('Mark complete resolves the task in one press and offers Undo', async () => {
    const view = await mount();
    const row = await rowOf(view, 'Name the empty states');
    fireEvent.click(row.querySelector('.wv2-row__main')!);
    const complete = await waitFor(() => view.getByTestId('wv2-complete') as HTMLButtonElement);
    expect(complete.disabled).toBe(false);
    fireEvent.click(complete);
    await waitFor(() => expect(view.getByTestId('wv2-fold-resolved').textContent).toContain('1'));
    const undo = await waitFor(() => view.getByRole('button', { name: 'Undo' }));
    fireEvent.click(undo);
    await waitFor(() => expect(view.queryByTestId('wv2-fold-resolved')).toBeNull());
    await rowOf(view, 'Name the empty states');
  });

  it('n puts the cursor in the quick field, and typing there is left alone', async () => {
    const view = await mount();
    const screen = view.getByTestId('work-v2-screen');
    const input = view.getByTestId('wv2-quick-input') as HTMLInputElement;
    fireEvent.keyDown(screen, { key: 'n' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'n' });
    expect(document.activeElement).toBe(input);
  });

  it('leaves Work alone: its own address still opens Work, not this page', async () => {
    const view = render(<GateApp routerTarget={createMemoryTarget(`#/s/${SPACE}/home`)} />);
    await waitFor(() => expect(view.container.querySelector('.tws-root')).toBeTruthy());
    expect(view.queryByTestId('work-v2-screen')).toBeNull();
  });
});
