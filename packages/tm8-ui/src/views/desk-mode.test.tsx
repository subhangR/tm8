// @vitest-environment jsdom
/** THE DESK IN THE SHELL: its doors, its addresses, one press from words to a session, and a task with what matters of it. Driven through the real GateApp and router, as a press or a link would. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The shell loads these when they are opened. They are here already, so no test waits for them.
import '../desk/DeskScreen';
import '../agents-board/PullRequestsScreen';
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
const rows = () => screen.findAllByTestId('desk-row', {}, { timeout: 5_000 });

describe('the desk on a desktop', () => {
  it('has the button on the rail where the Agents page was, and an address of its own', async () => {
    const { target } = mount('/graph');
    const door = await screen.findByTestId('tws-rail-desk');
    expect(door.getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Agents' })).toBeNull();
    fireEvent.click(door);
    expect((await rows()).length).toBeGreaterThan(0);
    expect(target.getHash()).toBe(`${AT}/desk`);
    expect(screen.getByTestId('tws-rail-desk').getAttribute('aria-current')).toBe('page');
    // It has the width of the window: no list beside it.
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Page' })).getByRole('button', { name: 'Teammates' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/teammates`));
    expect((await screen.findAllByTestId('desk-teammate')).length).toBeGreaterThan(0);
  });

  it('Enter makes the task and starts a session on it, with no form between, and opens the task', async () => {
    const { target, seam } = mount('/desk');
    await rows();
    const create = vi.spyOn(seam.commands, 'createEntity');
    const spawn = vi.spyOn(seam.commands, 'spawn');
    const field = within(screen.getByTestId('desk-box')).getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Tidy the map' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'task', title: 'Tidy the map' });
    const { taskIds, parentSessionId } = spawn.mock.calls[0]![0];
    expect(taskIds).toHaveLength(1);
    expect(parentSessionId).toBeUndefined();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/tasks/${taskIds![0]}`));
    expect((field as HTMLTextAreaElement).value).toBe('');
  });

  it('a sub-task hangs under its task, and its session reports to the one that works on that', async () => {
    const { seam } = mount('/desk');
    const task = (await rows())[0]!;
    const above = task.dataset['task']!;
    cleanup(); resetNav(); resetPhoneHistory();
    const again = mount('/desk', { work: session(1, { id: sessionLive.id as never, title: 'Draw the map', task: { id: above, title: 'Above', status: 'working' } }) });
    await rows();
    const spawn = vi.spyOn(again.seam.commands, 'spawn');
    const create = vi.spyOn(again.seam.commands, 'createEntity');
    const row = () => document.querySelector(`[data-testid="desk-row"][data-task="${above}"]`) as HTMLElement;
    await waitFor(() => expect(row()).toBeTruthy());
    fireEvent.click(within(row()).getAllByTestId('desk-add')[0]!);
    const box = await screen.findByTestId('desk-box-under');
    await waitFor(() => expect(box.textContent).toMatch(/It reports to/));
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: 'Only the rivers' } });
    fireEvent.submit(box);
    await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ title: 'Only the rivers', parentId: above });
    expect(spawn.mock.calls[0]![0]).toMatchObject({ parentSessionId: sessionLive.id, mode: 'coordinated-worker' });
    expect(seam).toBeTruthy();
  });

  it('a task opens beside the list, takes a message for its session, and shows its details over the page', async () => {
    const { target, seam } = mount('/desk');
    const task = (await rows())[0]!;
    const id = task.dataset['task']!;
    fireEvent.click(task.querySelector('.dk-row__main')!);
    const view = await screen.findByTestId('desk-task');
    expect(target.getHash()).toBe(`${AT}/desk/tasks/${id}`);
    expect(screen.getAllByTestId('desk-row').length).toBeGreaterThan(0);
    const post = vi.spyOn(seam.commands, 'postMessage');
    const reply = within(view).getByTestId('desk-reply');
    fireEvent.change(reply, { target: { value: 'Use the blue one' } });
    fireEvent.submit(reply.closest('form')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [id], body: 'Use the blue one' })));
    fireEvent.click(within(view).getByTestId('desk-details'));
    const dialog = await screen.findByTestId('desk-dialog');
    expect(dialog.dataset['kind']).toBe('task');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('desk-dialog')).toBeNull());
  });

  it('a pull request opens as a tab, with its page in it', async () => {
    const { target } = mount('/desk/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${PULL.id}`));
    expect(await screen.findByText(new RegExp(`Nothing stops the merge of commit ${HEAD.slice(0, 7)}`))).toBeTruthy();
  });

  it('is found in the palette by its name', async () => {
    const { target } = mount('/graph');
    await screen.findByTestId('tws-rail-desk');
    fireEvent.keyDown(window, { key: '/' });
    fireEvent.change((await screen.findByTestId('command-palette')).querySelector('input')!, { target: { value: 'teammates' } });
    fireEvent.click(await screen.findByRole('option', { name: /Tasks & teammates/ }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk`));
  });

  it('without a server that has the board there is no door to it', async () => {
    mount('/graph', { served: false });
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(screen.queryByTestId('tws-rail-desk')).toBeNull();
  });
});

describe('the desk on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('is a row of the drawer, and Back leads from a task to all of them', async () => {
    const { target } = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByRole('button', { name: 'Tasks & teammates' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk`));
    const task = (await rows())[0]!;
    fireEvent.click(task.querySelector('.dk-row__main')!);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/tasks/${task.dataset['task']}`));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk`));
  });

  it('opens a pull request on its own page, which says what stops the merge and offers none', async () => {
    const { target } = mount('/desk/pull-requests');
    fireEvent.click(await screen.findByRole('button', { name: '#212 Change 212' }));
    await waitFor(() => expect(target.getHash()).toContain(`/e/${PULL.id}`));
    expect(await screen.findByText(/Nothing stops the merge of commit/, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });
});
