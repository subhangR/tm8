// @vitest-environment jsdom
/** THE AGENTS BOARD IN THE SHELL (2026-12-23): its doors, its addresses, and where its cards lead. Driven through the real GateApp and router, as a press or a link would. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The shell loads these two when they are opened. They are here already, so no test waits for them.
import '../agents-board/AgentsScreen';
import '../agents-board/PullRequestPage';
import { HEAD, NOW, board, list, page, row, session, workPort } from '../agents-board/work-board.testkit';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID, ada, prTransplant, sessionLive } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { getWorkspaceListStore } from '../tab-workspace/bridge/workspaceList';
import { GateApp } from './GateApp';

const drawn = vi.hoisted(() => ({ board: 0 }));
vi.mock('../agents-board/Board', async (original) => {
  const real = await original<typeof import('../agents-board/Board')>();
  return { ...real, BoardView: (p: Parameters<typeof real.BoardView>[0]) => { drawn.board += 1; return real.BoardView(p); } };
});

const SPACE = FIXTURE_SPACE_ID;
const AT = `#/s/${SPACE}`;
beforeEach(() => {
  // The answers are of one moment, and what is a day old is not called ready.
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  window.localStorage.clear(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** A session and a pull request that the fixture Space has, so what they lead to opens. */
const WORK = session(1, { id: sessionLive.id as never, title: 'Draw the map' });
const PULL = row(212, { id: prTransplant.id as never });

function mount(path: string, { served = true }: { served?: boolean } = {}) {
  const seam = createFixtureSeam();
  seam.telemetry = telemetryPort();
  if (served) {
    seam.commands.workBoard = workPort({
      board: async () => ({ ...board([]), sessions: [WORK] }), pullRequests: async () => ({ ...list([]), open: [PULL], openTotal: 1 }), pullRequest: async () => ({ ...page(row(212)), pullRequest: PULL }),
    });
  }
  const target = createMemoryTarget(`${AT}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return { target, seam };
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the agents board on a desktop', () => {
  it('has a button on the rail, an address of its own, and the pull requests beside it', async () => {
    const { target } = mount('/graph');
    const door = await screen.findByTestId('tws-rail-agents');
    expect(door.getAttribute('aria-current')).toBeNull();
    fireEvent.click(door);
    expect(await heading('Agents')).toBeTruthy();
    expect(target.getHash()).toBe(`${AT}/agents`);
    expect(screen.getByTestId('tws-rail-agents').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('app-frame-top').textContent).toBe('Agents');
    // Its four columns have the width of the window: no list beside them, and no button for one.
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Agents or pull requests' })).getByRole('button', { name: 'Pull requests' }));
    expect(await heading('Pull requests')).toBeTruthy();
    expect(target.getHash()).toBe(`${AT}/agents/pull-requests`);
    target.back!();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('a card opens its session as a tab of Work, and its steps in Observe', async () => {
    const { target } = mount('/agents');
    fireEvent.click(await screen.findByRole('button', { name: 'Why is it here?' }));
    fireEvent.click(screen.getByRole('button', { name: 'What happened, step by step' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/observe/agent/${WORK.id}`));
    target.back!();
    fireEvent.click(await screen.findByRole('button', { name: 'Draw the map' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${WORK.id}`));
  });

  it('a pull request opens as a tab too, with its page in it', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${PULL.id}`));
    expect(await screen.findByText(new RegExp(`Nothing stops the merge of commit ${HEAD.slice(0, 7)}`))).toBeTruthy();
  });

  it('is found in the palette by its name', async () => {
    const { target } = mount('/graph');
    await screen.findByTestId('tws-rail-agents');
    fireEvent.keyDown(window, { key: '/' });
    fireEvent.change((await screen.findByTestId('command-palette')).querySelector('input')!, { target: { value: 'agents board' } });
    fireEvent.click(await screen.findByRole('option', { name: /Agents board/ }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('g w leads to Work and opens the workspaces there: the board has none to switch', async () => {
    const { target } = mount('/agents');
    await heading('Agents');
    // The fixture has no workspaces of its own, so the list says by hand that it can be opened.
    const workspaces = getWorkspaceListStore(ada.id, SPACE);
    act(() => workspaces.setState({ capable: true, online: true }));
    // Whose workspaces they are the app learns a moment after the board is there. Until then the keys find none.
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'g' });
      fireEvent.keyDown(window, { key: 'w' });
      expect(target.getHash()).not.toContain('/agents');
    });
    expect(workspaces.getState().open).toBe(true);
    expect(screen.getByTestId('tws-rail-agents').getAttribute('aria-current')).toBeNull();
  });

  it('live events of the Space do not draw it again', async () => {
    const { seam } = mount('/agents');
    await screen.findByRole('button', { name: 'Draw the map' });
    await act(async () => { await new Promise((done) => setTimeout(done, 600)); });
    const before = drawn.board;
    expect(before).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await (seam.commands as unknown as { createEntity(input: unknown): Promise<unknown> })
          .createEntity({ spaceId: SPACE, kind: 'task', content: { title: `T${i}` }, title: `T${i}`, clientMutationId: `m${i}` });
        await new Promise((done) => setTimeout(done, 50));
      });
    }
    expect(drawn.board).toBe(before);
  });

  it('without a server that has it there is no door to it', async () => {
    mount('/graph', { served: false });
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(screen.queryByTestId('tws-rail-agents')).toBeNull();
  });
});

describe('the agents board on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('is a row of the drawer, named by the header, and Back leads to where you were', async () => {
    const { target } = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByRole('button', { name: 'Agents' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    expect(await heading('Agents')).toBeTruthy();
    expect(document.querySelector('.mobile-header__title')!.textContent).toBe('Agents');
    fireEvent.click(screen.getByRole('button', { name: 'Pull requests' }));
    await waitFor(() => expect(document.querySelector('.mobile-header__title')!.textContent).toBe('Pull requests'));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('opens a pull request on its own page, which says what stops the merge and offers none', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`/e/${PULL.id}`));
    expect(await screen.findByText(/Nothing stops the merge of commit/, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });
});
