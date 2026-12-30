// @vitest-environment jsdom
/** THE QUICK PAGE OVER THE APP: one bar and one panel, one press from words to a session, a task with what matters of it, and the way into the whole app. Driven through the real GateApp and router. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The shell loads these when they are opened. They are here already, so no test waits for them.
import '../desk/DeskScreen';
import { NOW, board, session, workPort } from '../agents-board/work-board.testkit';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID, sessionLive } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

const SPACE = FIXTURE_SPACE_ID;
const AT = `#/s/${SPACE}`;
beforeEach(() => {
  // The answers are of one moment, and what is a day old is not called ready.
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  window.localStorage.clear(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** A session that the fixture Space has, so what it leads to opens. */
const WORK = session(1, { id: sessionLive.id as never, title: 'Draw the map' });

function mount(path: string, { served = true, work = WORK }: { served?: boolean; work?: typeof WORK } = {}) {
  const seam = createFixtureSeam();
  seam.telemetry = telemetryPort();
  if (served) {
    seam.commands.workBoard = workPort({
      board: async () => ({ ...board([]), sessions: [work] }),
    });
  }
  const target = createMemoryTarget(`${AT}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return { target, seam };
}
const bar = () => screen.findByTestId('desk-bar', {}, { timeout: 5_000 });
const rows = () => screen.findAllByTestId('desk-row', {}, { timeout: 5_000 });
const rowOf = (id: string) => document.querySelector(`[data-testid="desk-row"][data-task="${id}"]`) as HTMLElement;
const press = (row: HTMLElement) => fireEvent.click(row.querySelector('.dk-row__main')!);

describe('the quick page', () => {
  it('has the window to itself: one bar with the Spaces and their tasks, and no rail of the app', async () => {
    mount('/desk');
    expect(within(await bar()).getAllByTestId('desk-space').length).toBeGreaterThan(0);
    expect((await rows()).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('tws-rail')).toBeNull();
    expect(screen.queryByTestId('app-frame')).toBeNull();
  });

  it('leaves the app as it was, with the agents on its rail, and opens it for a Space', async () => {
    const { target } = mount('/desk');
    await rows();
    fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="desk-open-space"]`)!);
    expect(await screen.findByTestId('tws-rail-agents', {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByTestId('desk')).toBeNull();
    expect(target.getHash()).toContain(AT);
  });

  it('Enter makes the task and starts a session on it, with no form between, and opens the task', async () => {
    const { target, seam } = mount('/desk/new');
    const field = within(await screen.findByTestId('desk-box', {}, { timeout: 5_000 })).getByRole('textbox');
    const create = vi.spyOn(seam.commands, 'createEntity');
    const spawn = vi.spyOn(seam.commands, 'spawn');
    fireEvent.change(field, { target: { value: 'Tidy the map' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'task', title: 'Tidy the map' });
    const { taskIds, parentSessionId } = spawn.mock.calls[0]![0];
    expect(taskIds).toHaveLength(1);
    expect(parentSessionId).toBeUndefined();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/tasks/${taskIds![0]}`));
  });

  it('a sub-task hangs under its task, and its session reports to the one that works on that', async () => {
    mount('/desk');
    const above = (await rows())[0]!.dataset['task']!;
    cleanup(); resetNav(); resetPhoneHistory();
    const { target, seam } = mount('/desk', { work: session(1, { id: sessionLive.id as never, title: 'Draw the map', task: { id: above, title: 'Above', status: 'working' } }) });
    await rows();
    await waitFor(() => expect(rowOf(above)).toBeTruthy());
    fireEvent.click(within(rowOf(above)).getAllByTestId('desk-add')[0]!);
    const box = await screen.findByTestId('desk-box-under');
    expect(target.getHash()).toBe(`${AT}/desk/new/${above}`);
    await waitFor(() => expect(box.textContent).toMatch(/It reports to/));
    const create = vi.spyOn(seam.commands, 'createEntity');
    const spawn = vi.spyOn(seam.commands, 'spawn');
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: 'Only the rivers' } });
    fireEvent.submit(box);
    await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ title: 'Only the rivers', parentId: above });
    expect(spawn.mock.calls[0]![0]).toMatchObject({ parentSessionId: sessionLive.id, mode: 'coordinated-worker' });
  });

  it('a task fills the panel, takes a message for its session, and turns to its details and back', async () => {
    const { target, seam } = mount('/desk');
    const row = (await rows())[0]!;
    const id = row.dataset['task']!;
    press(row);
    const view = await screen.findByTestId('desk-task');
    expect(target.getHash()).toBe(`${AT}/desk/tasks/${id}`);
    const post = vi.spyOn(seam.commands, 'postMessage');
    const reply = within(view).getByTestId('desk-reply');
    fireEvent.change(reply, { target: { value: 'Use the blue one' } });
    fireEvent.submit(reply.closest('form')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [id], body: 'Use the blue one' })));
    fireEvent.click(within(view).getByTestId('desk-details'));
    expect((await screen.findByTestId('desk-look')).dataset['look']).toBe('details');
    expect(within(view).queryByTestId('desk-reply')).toBeNull();
    fireEvent.click(within(view).getByTestId('desk-timeline'));
    expect(await within(view).findByTestId('desk-reply')).toBeTruthy();
  });

  it('Chat talks it through without a task, and opens the chat in the panel', async () => {
    const { target, seam } = mount('/desk/new');
    const box = await screen.findByTestId('desk-box', {}, { timeout: 5_000 });
    const start = vi.spyOn(seam.commands, 'startChat').mockResolvedValue({ chat: { id: sessionLive.id }, messageId: sessionLive.id } as never);
    const create = vi.spyOn(seam.commands, 'createEntity');
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: 'What about the coast?' } });
    fireEvent.click(within(box).getByTestId('desk-talk'));
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SPACE, body: 'What about the coast?' })));
    expect(create).not.toHaveBeenCalled();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/chats/${sessionLive.id}`));
  });
});

describe('the quick page on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('Back leads from a task to the bar', async () => {
    const { target } = mount('/desk');
    const row = (await rows())[0]!;
    press(row);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk/tasks/${row.dataset['task']}`));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/desk`));
  });
});
