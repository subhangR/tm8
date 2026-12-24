// @vitest-environment jsdom
/** THE AGENTS IN THE SHELL (2026-12-23): their doors, their addresses, and where their lines lead. Driven through the real GateApp and router, as a press or a link would. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The shell loads these two when they are opened. They are here already, so no test waits for them.
import '../agents-board/AgentsScreen';
import '../agents-board/PullRequestPage';
import { HEAD, NOW, back, board, cutOff, finished, list, page, row, session, workPort } from '../agents-board/work-board.testkit';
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

const drawn = vi.hoisted(() => ({ list: 0 }));
vi.mock('../agents-board/AgentsList', async (original) => {
  const real = await original<typeof import('../agents-board/AgentsList')>();
  return { ...real, AgentsList: (p: Parameters<typeof real.AgentsList>[0]) => { drawn.list += 1; return real.AgentsList(p); } };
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
const AGENT = `${AT}/agents/agent/${WORK.id}`;

function mount(path: string, { served = true, work = WORK }: { served?: boolean; work?: typeof WORK } = {}) {
  const seam = createFixtureSeam();
  seam.telemetry = telemetryPort();
  if (served) {
    seam.commands.workBoard = workPort({
      board: async () => ({ ...board([]), sessions: [work] }), pullRequests: async () => ({ ...list([]), open: [PULL], openTotal: 1 }), pullRequest: async () => ({ ...page(row(212)), pullRequest: PULL }),
    });
  }
  const target = createMemoryTarget(`${AT}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return { target, seam };
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
/** The first sentence of the page. */
const says = (words: RegExp) => waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(words), { timeout: 5_000 });
const WORKS = /^No agent asks you anything\. 1 is working\. /;

describe('the agents on a desktop', () => {
  it('have a button on the rail, an address of their own, and the pull requests beside them', async () => {
    const { target } = mount('/graph');
    const door = await screen.findByTestId('tws-rail-agents');
    expect(door.getAttribute('aria-current')).toBeNull();
    fireEvent.click(door);
    await says(WORKS);
    expect(target.getHash()).toBe(`${AT}/agents`);
    expect(screen.getByTestId('tws-rail-agents').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('app-frame-top').textContent).toBe('Agents');
    // They have the width of the window: no list beside them, and no button for one.
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents/board`));
    fireEvent.click(screen.getByRole('button', { name: 'All pull requests' }));
    expect(await heading('Pull requests')).toBeTruthy();
    expect(target.getHash()).toBe(`${AT}/agents/pull-requests`);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Agents or pull requests' })).getByRole('button', { name: 'Agents' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    target.back!();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents/pull-requests`));
  });

  it('a line opens its agent, and from there its session as a tab of Work, and its steps in Observe', async () => {
    const { target } = mount('/agents');
    fireEvent.click(await screen.findByRole('button', { name: /^Draw the map/ }));
    expect(await heading('Draw the map')).toBeTruthy();
    expect(target.getHash()).toBe(AGENT);
    fireEvent.click(screen.getByRole('button', { name: /^More about it/ }));
    fireEvent.click(screen.getByRole('button', { name: 'What happened, step by step' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/observe/agent/${WORK.id}`));
    target.back!();
    fireEvent.click(await screen.findByRole('button', { name: 'Open its session' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${WORK.id}`));
  });

  it('one that was cut off is brought back or let go through the doors every session has', async () => {
    const { seam } = mount(`/agents/agent/${WORK.id}`, { work: { ...WORK, ...cutOff, endedAt: back(120) } });
    const resume = vi.spyOn(seam.commands, 'resume').mockResolvedValue({ patches: [] } as never);
    const terminate = vi.spyOn(seam.commands, 'terminate').mockResolvedValue({ patches: [] } as never);
    fireEvent.click(await screen.findByRole('button', { name: 'Let it go' }));
    await waitFor(() => expect(terminate).toHaveBeenCalledWith(WORK.id, { outcome: 'stop', clientMutationId: expect.any(String) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Bring it back' }));
    await waitFor(() => expect(resume).toHaveBeenCalledWith(WORK.id, { clientMutationId: expect.any(String) }));
  });

  it('a pull request opens as a tab too, with its page in it', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${PULL.id}`));
    expect(await screen.findByText(new RegExp(`Nothing stops the merge of commit ${HEAD.slice(0, 7)}`))).toBeTruthy();
  });

  it('are found in the palette by their name', async () => {
    const { target } = mount('/graph');
    await screen.findByTestId('tws-rail-agents');
    fireEvent.keyDown(window, { key: '/' });
    fireEvent.change((await screen.findByTestId('command-palette')).querySelector('input')!, { target: { value: 'agents' } });
    fireEvent.click(await screen.findByRole('option', { name: /Agents/ }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('g w leads to Work and opens the workspaces there: the agents have none to switch', async () => {
    const { target } = mount('/agents');
    await says(WORKS);
    // The fixture has no workspaces of its own, so the list says by hand that it can be opened.
    const workspaces = getWorkspaceListStore(ada.id, SPACE);
    act(() => workspaces.setState({ capable: true, online: true }));
    // Whose workspaces they are the app learns a moment after the page is there. Until then the keys find none.
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'g' });
      fireEvent.keyDown(window, { key: 'w' });
      expect(target.getHash()).not.toContain('/agents');
    });
    expect(workspaces.getState().open).toBe(true);
    expect(screen.getByTestId('tws-rail-agents').getAttribute('aria-current')).toBeNull();
  });

  it('live events of the Space do not draw them again', async () => {
    const { seam } = mount('/agents');
    await screen.findByRole('button', { name: /^Draw the map/ });
    await act(async () => { await new Promise((done) => setTimeout(done, 600)); });
    const before = drawn.list;
    expect(before).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await (seam.commands as unknown as { createEntity(input: unknown): Promise<unknown> })
          .createEntity({ spaceId: SPACE, kind: 'task', content: { title: `T${i}` }, title: `T${i}`, clientMutationId: `m${i}` });
        await new Promise((done) => setTimeout(done, 50));
      });
    }
    expect(drawn.list).toBe(before);
  });

  it('without a server that has them there is no door to them', async () => {
    mount('/graph', { served: false });
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(screen.queryByTestId('tws-rail-agents')).toBeNull();
  });
});

describe('the agents on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));
  const header = () => document.querySelector('.mobile-header__title')!.textContent;

  it('are a row of the drawer, named by the header, and Back leads from one agent to all of them', async () => {
    const { target } = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByRole('button', { name: 'Agents' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    await says(WORKS);
    expect(header()).toBe('Agents');
    fireEvent.click(screen.getByRole('button', { name: /^Draw the map/ }));
    expect(await heading('Draw the map')).toBeTruthy();
    expect(target.getHash()).toBe(AGENT);
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    fireEvent.click(await screen.findByRole('button', { name: 'All pull requests' }));
    await waitFor(() => expect(header()).toBe('Pull requests'));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('what ended since they last looked is counted from their last look on this device', async () => {
    mount('/agents', { work: { ...WORK, ...finished, endedAt: back(60) } });
    await says(/1 ended in the last day\. $/);
    const kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) => key.startsWith('tm8.agents-looked.') && key.endsWith(`${SPACE}.${ada.id}`));
    expect(kept).toHaveLength(1);
    cleanup();
    localStorage.setItem(kept[0]!, JSON.stringify({ before: null, seen: NOW - 40 * 60_000 }));
    resetNav(); resetPhoneHistory();
    mount('/agents', { work: { ...WORK, ...finished, endedAt: back(60) } });
    await says(/None ended since you last looked\. $/);
  });

  it('opens a pull request on its own page, which says what stops the merge and offers none', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`/e/${PULL.id}`));
    expect(await screen.findByText(/Nothing stops the merge of commit/, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });
});
