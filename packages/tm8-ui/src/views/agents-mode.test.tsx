// @vitest-environment jsdom
/**
 * THE AGENTS IN THE APP: their place on the bar, their addresses, and where their lines lead.
 * Driven through the real GateApp and router, as a press or a link would.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The app loads these two when they are opened. They are here already, so no test waits for them.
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
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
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
  window.localStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  resetNav(); resetPhoneHistory(); resetRailStores(); screenStackStore.getState().clearAll();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** An agent and a pull request that the made-up Space has, so what they lead to opens. */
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
  } else delete seam.commands.workBoard;
  const target = createMemoryTarget(`${AT}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return { target, seam };
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name }, { timeout: 5_000 });
const part = (name: string) => screen.findByRole('region', { name }, { timeout: 5_000 });
const lineOf = async (name: string, at: string) => within(await part(at)).getByText(name).closest<HTMLElement>('.kit-row__in')!;

describe('the agents on a laptop', () => {
  it('have a place on the bar, an address of their own, and the pull requests one press further', async () => {
    const { target } = mount('/home');
    const place = await screen.findByTestId('place-work_session');
    expect([place.textContent, place.getAttribute('aria-current')]).toEqual(['Agents', null]);
    fireEvent.click(place);
    await heading('Agents');
    expect(target.getHash()).toBe(`${AT}/agents`);
    expect(screen.getByTestId('place-work_session').getAttribute('aria-current')).toBe('page');
    // They have the width of the window: no list of a type beside them.
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Pull requests' }));
    await heading('Pull requests');
    expect(target.getHash()).toBe(`${AT}/agents/pull-requests`);
    fireEvent.click(screen.getByRole('button', { name: 'All agents' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    target.back!();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents/pull-requests`));
  });

  it('a line opens its agent as a tab, with how far it is first', async () => {
    const { target } = mount('/agents');
    fireEvent.click(await lineOf('Draw the map', 'Working'));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${WORK.id}`));
    expect(await screen.findByTestId('agent-progress', {}, { timeout: 5_000 })).toBeTruthy();
  });

  it('one agent has an address too, and from there its terminal', async () => {
    const { target } = mount(`/agents/agent/${WORK.id}`);
    await heading('Draw the map');
    fireEvent.click(screen.getByRole('button', { name: 'Open its terminal' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${WORK.id}`));
  });

  it('one that broke is started again or let go through the doors that every agent has', async () => {
    const { seam } = mount(`/agents/agent/${WORK.id}`, { work: { ...WORK, ...cutOff, endedAt: back(120) } });
    const resume = vi.spyOn(seam.commands, 'resume').mockResolvedValue({ patches: [] } as never);
    const terminate = vi.spyOn(seam.commands, 'terminate').mockResolvedValue({ patches: [] } as never);
    fireEvent.click(await screen.findByRole('button', { name: 'Let it go' }, { timeout: 5_000 }));
    await waitFor(() => expect(terminate).toHaveBeenCalledWith(WORK.id, expect.objectContaining({ outcome: 'stop' })));
    fireEvent.click(await screen.findByRole('button', { name: 'Start again' }));
    await waitFor(() => expect(resume).toHaveBeenCalledWith(WORK.id, expect.anything()));
  });

  it('a pull request opens as a tab too, with its page in it', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(within(await screen.findByTestId('pull-request-row')).getByRole('button'));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${PULL.id}`));
    expect(await screen.findByText(new RegExp(`Nothing stops the merge of commit ${HEAD.slice(0, 7)}`))).toBeTruthy();
  });

  it('are found in Search by their name', async () => {
    const { target } = mount('/home');
    await screen.findByTestId('place-work_session');
    fireEvent.keyDown(window, { key: '/' });
    fireEvent.change((await screen.findByTestId('command-palette')).querySelector('input')!, { target: { value: 'agents' } });
    fireEvent.click((await screen.findAllByRole('option', { name: /^Agents/ }))[0]!);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('what changes elsewhere in the Space does not draw them again', async () => {
    const { seam } = mount('/agents');
    await lineOf('Draw the map', 'Working');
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

  it('a server without this page has the list of the type at the same place', async () => {
    const { target } = mount('/home', { served: false });
    fireEvent.click(await screen.findByTestId('place-work_session'));
    await waitFor(() => expect(target.getHash()).not.toBe(`${AT}/home`));
    expect(target.getHash()).not.toContain('/agents');
  });
});

describe('the agents on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));
  const header = () => document.querySelector('.mobile-header__title')!.textContent;

  it('one line each, and Back leads from one agent to all of them', async () => {
    const { target } = mount('/agents');
    fireEvent.click(await lineOf('Draw the map', 'Working'));
    await waitFor(() => expect(target.getHash()).toContain(`/e/${WORK.id}`));
    /* Its name stands over each of its views, at one place, and nowhere a second time. Until 29 December 2026 Progress said
       it in the page and the others in a small head of their own, so the row of views jumped when one went from view to view.
       The header has the name of the entry. On a server that is the board's name for it too; here the two are made up apart. */
    await screen.findByTestId('agent-progress', {}, { timeout: 5_000 });
    const views = () => within(screen.getByRole('tablist', { name: 'Views of this agent' })).getAllByRole('tab');
    for (const name of views().map((tab) => tab.textContent!)) {
      fireEvent.click(views().find((tab) => tab.textContent === name)!);
      await waitFor(() => expect([name, header(), document.querySelectorAll('h1').length, screen.getByTestId('work-session-content').firstElementChild!.getAttribute('role')]).toEqual([name, sessionLive.title, 1, 'tablist']));
    }
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
    expect(header()).toBe('Agents');
    fireEvent.click(await screen.findByRole('button', { name: 'Pull requests' }));
    await waitFor(() => expect(header()).toBe('Pull requests'));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/agents`));
  });

  it('what ended since they last looked is marked from their last look on this device', async () => {
    const ended = { ...WORK, ...finished, endedAt: back(60) };
    mount('/agents', { work: ended });
    await lineOf('Draw the map', 'Ended');
    const kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) => key.startsWith('tm8.agents-looked.') && key.endsWith(`${SPACE}.${ada.id}`));
    expect(kept).toHaveLength(1);
    cleanup();
    localStorage.setItem(kept[0]!, JSON.stringify({ before: null, seen: NOW - 90 * 60_000 }));
    resetNav(); resetPhoneHistory();
    mount('/agents', { work: ended });
    expect(within(await part('Ended')).getByText(/^1 since you last looked, /)).toBeTruthy();
  });

  it('opens a pull request on its own page, which says what stops the merge and offers none', async () => {
    const { target } = mount('/agents/pull-requests');
    fireEvent.click(within(await screen.findByTestId('pull-request-row')).getByRole('button'));
    await waitFor(() => expect(target.getHash()).toContain(`/e/${PULL.id}`));
    expect(await screen.findByText(/Nothing stops the merge of commit/, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });
});
