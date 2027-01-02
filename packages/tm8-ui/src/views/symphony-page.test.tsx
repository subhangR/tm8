// @vitest-environment jsdom
/** TM8 SYMPHONY OVER THE APP: one bar and one panel, one press from words to a session, a task with what matters of it, and the way into the whole app. Driven through the real GateApp and router. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The shell loads these when they are opened. They are here already, so no test waits for them.
import '../symphony/SymphonyScreen';
import { NOW, board, session, workPort } from '../agents-board/work-board.testkit';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID, sessionLive, taskQueued } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { createdIdOf, newEntityInput } from '../authoring';
import { resetNav } from '../stores/navStore';
import { forgetAside } from '../symphony/later';
import { forgetShownSpaces } from '../symphony/shown-spaces';
import { forgetTabs } from '../symphony/tabs';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

const SPACE = FIXTURE_SPACE_ID;
const AT = `#/s/${SPACE}`;
beforeEach(() => {
  // The answers are of one moment, and what is a day old is not called ready.
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  window.localStorage.clear(); forgetTabs(); forgetAside(); forgetShownSpaces(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** A session that the fixture Space has, so what it leads to opens. */
const WORK = session(1, { id: sessionLive.id as never, title: 'Draw the map' });

function mount(path: string, { served = true, work = WORK, opens, others = [] }: { served?: boolean; work?: typeof WORK; opens?: () => Promise<never>; /** More Spaces of this person, by name. */ others?: readonly string[] } = {}) {
  const seam = createFixtureSeam();
  const mine = seam.spaces.bind(seam);
  if (others.length > 0) seam.spaces = async () => { const [first] = await mine(); return [first!, ...others.map((name) => ({ ...first!, id: `space-${name}` as never, name }))]; };
  if (opens) seam.openSpace = opens;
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
const bar = () => screen.findByTestId('symphony-bar', {}, { timeout: 5_000 });
const rows = () => screen.findAllByTestId('symphony-row', {}, { timeout: 5_000 });
const rowOf = (id: string) => document.querySelector(`[data-testid="symphony-row"][data-task="${id}"]`) as HTMLElement;
const show = (kind: string) => fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="symphony-kind"][data-kind="${kind}"]`)!);
const kindRows = () => screen.findAllByTestId('symphony-kind-row', {}, { timeout: 5_000 });
const press = (row: HTMLElement) => fireEvent.click(row.querySelector('.dk-row__main')!);

describe('TM8 Symphony', () => {
  it('has the window to itself: one bar with the Spaces and their tasks, and no rail of the app', async () => {
    mount('/symphony');
    expect(within(await bar()).getAllByTestId('symphony-space').length).toBeGreaterThan(0);
    expect((await rows()).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('tws-rail')).toBeNull();
    expect(screen.queryByTestId('app-frame')).toBeNull();
  });

  it('never has the old bar over it, also while a Space is still being read', async () => {
    mount('/symphony', { opens: () => new Promise<never>(() => undefined) });
    await bar();
    expect(screen.queryByTestId('space-tab-bar')).toBeNull();
  });

  it('a Space that cannot be opened says so, with the bar of the app as the way out', async () => {
    mount('/symphony', { opens: () => Promise.reject(Object.assign(new Error('This Space is closed to you.'), { code: 'forbidden' })) });
    expect(await screen.findByText(/This Space is closed to you/, {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByTestId('space-tab-bar')).not.toBeNull();
  });

  it('leaves the app as it was, with the agents on its rail, and opens it for a Space', async () => {
    const { target } = mount('/symphony');
    await rows();
    fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="symphony-open-space"]`)!);
    expect(await screen.findByTestId('tws-rail-agents', {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByTestId('symphony')).toBeNull();
    expect(target.getHash()).toContain(AT);
  });

  it('Enter makes the task and starts a session on it, with no form between, and opens the task', async () => {
    const { target, seam } = mount('/symphony/new');
    const field = within(await screen.findByTestId('symphony-box', {}, { timeout: 5_000 })).getByRole('textbox');
    const create = vi.spyOn(seam.commands, 'createEntity');
    const spawn = vi.spyOn(seam.commands, 'spawn');
    fireEvent.change(field, { target: { value: 'Tidy the map' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'task', title: 'Tidy the map' });
    const { taskIds, parentSessionId } = spawn.mock.calls[0]![0];
    expect(taskIds).toHaveLength(1);
    expect(parentSessionId).toBeUndefined();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${taskIds![0]}`));
  });

  it('the left has one row for a task, whatever is in it: how many, and a sub-task that is open marks the row of its task and leads back up', async () => {
    const { target, seam } = mount('/symphony');
    const id = (await rows())[0]!.dataset['task']!;
    const make = async (title: string, under: string) => createdIdOf(await seam.commands.createEntity(newEntityInput(SPACE as never, 'task', title, under as never)))!;
    const part = await make('A part of it', id);
    await make('Another part', id);
    await waitFor(() => expect(rowOf(id).querySelector('.dk-count')?.textContent).toMatch(/^[1-9]/));
    expect(rowOf(part)).toBeNull();
    act(() => target.setHash(`${AT}/symphony/tasks/${part}`));
    const up = await screen.findByTestId('symphony-above', {}, { timeout: 8_000 });
    expect(rowOf(part)).toBeNull();
    expect(rowOf(id).querySelector('[data-current]')).not.toBeNull();
    fireEvent.click(up);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${id}`));
  });

  it('a box for a new task is always there on top of a Space: Enter makes it and opens its launch, Escape empties it', async () => {
    const { target, seam } = mount('/symphony');
    await rows();
    const create = vi.spyOn(seam.commands, 'createEntity');
    const field = within(document.querySelector<HTMLElement>(`[data-space="${SPACE}"]`)!).getByRole('textbox', { name: 'New task' }) as HTMLInputElement;
    expect(document.activeElement).not.toBe(field);
    // The plus of the Space leads into it, and there is no second one.
    fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="symphony-add-top"]`)!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Task' }));
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(screen.queryByTestId('symphony-name')).toBeNull();
    fireEvent.change(field, { target: { value: 'Never mind' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('');
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'Draw the coast' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'task', title: 'Draw the coast' })));
    await waitFor(() => expect(target.getHash()).toMatch(new RegExp(`^${AT}/symphony/launch/`)));
  });

  it('shows the Spaces that were chosen, on the left and in Town, and the next visit has the same', async () => {
    const names = () => screen.getAllByTestId('symphony-space').map((one) => one.dataset['space']);
    const first = mount('/symphony', { others: ['north', 'south', 'west'] });
    await rows();
    await waitFor(() => expect(names()).toEqual([SPACE, 'space-north', 'space-south', 'space-west']));
    expect(screen.queryByTestId('symphony-more-spaces')).toBeNull();
    fireEvent.click(screen.getByTestId('symphony-choose'));
    const choice = screen.getByTestId('symphony-choose-spaces');
    fireEvent.click(within(choice).getByRole('button', { name: 'None' }));
    fireEvent.click(within(choice).getByRole('checkbox', { name: 'south' }));
    fireEvent.click(screen.getByTestId('symphony-choose'));
    // The one that is open stays, whatever is chosen.
    expect(names()).toEqual([SPACE, 'space-south']);
    expect(screen.getByTestId('symphony-more-spaces').textContent).toBe('2 more Spaces');
    const asked = vi.spyOn(first.seam, 'query');
    fireEvent.click(screen.getByTestId('symphony-town-open'));
    await screen.findByTestId('symphony-town');
    const of = () => new Set(asked.mock.calls.map(([query]) => query.spaceId as string));
    await waitFor(() => expect(of().has('space-south')).toBe(true));
    expect(of().has('space-north')).toBe(false);
    cleanup(); forgetShownSpaces(); resetNav(); resetPhoneHistory();
    mount('/symphony', { others: ['north', 'south', 'west'] });
    await rows();
    await waitFor(() => expect(names()).toEqual([SPACE, 'space-south']));
    fireEvent.click(screen.getByTestId('symphony-more-spaces'));
    fireEvent.click(within(screen.getByTestId('symphony-choose-spaces')).getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByTestId('symphony-choose'));
    expect(names()).toHaveLength(4);
  });

  it('is where the logo of the space view leads', async () => {
    const { target } = mount('/graph');
    fireEvent.click(await screen.findByRole('button', { name: 'TM8 Symphony' }, { timeout: 5_000 }));
    await bar();
    expect(target.getHash()).toBe(`${AT}/symphony`);
  });

  it('a task fills the panel, takes a message for its session, and turns to its details and back', async () => {
    const { target, seam } = mount('/symphony');
    const row = (await rows())[0]!;
    const id = row.dataset['task']!;
    press(row);
    const view = await screen.findByTestId('symphony-task');
    expect(target.getHash()).toBe(`${AT}/symphony/tasks/${id}`);
    const post = vi.spyOn(seam.commands, 'postMessage');
    const reply = within(view).getByTestId('symphony-reply');
    fireEvent.change(reply, { target: { value: 'Use the blue one' } });
    fireEvent.submit(reply.closest('form')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [id], body: 'Use the blue one' })));
    fireEvent.click(within(view).getByTestId('symphony-details'));
    expect(await screen.findByTestId('symphony-task-page')).toBeTruthy();
    expect(within(view).queryByTestId('symphony-reply')).toBeNull();
    fireEvent.click(within(view).getByTestId('symphony-timeline'));
    expect(await within(view).findByTestId('symphony-reply')).toBeTruthy();
  });

  it('a task that could not be read is read again by itself when the network is back', async () => {
    const { seam } = mount('/symphony');
    const row = (await rows())[0]!;
    const real = seam.messages.bind(seam);
    let down = true;
    seam.messages = async (...asked) => { if (down) throw new Error('too busy'); return real(...asked); };
    press(row);
    const view = await screen.findByTestId('symphony-task');
    expect(await within(view).findByText(/could not read this task|could not be read again/)).toBeTruthy();
    down = false;
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(within(view).queryByText(/could not read this task|could not be read again/)).toBeNull());
  });

  it('that a page is an older one is a line over it: the places that show a page put it above, in no column of its own', () => {
    const css = readFileSync('src/symphony/symphony.css', 'utf8');
    for (const place of ['.dk-hosted', '.dk-sheet__page', '.dk-talk__chat']) {
      expect(css.split('\n').find((line) => line.startsWith(`${place} {`)), place).toContain('flex-direction: column');
    }
    expect(css).toContain(':is(.dk-hosted, .dk-sheet__page, .dk-talk__chat) > .page-age { flex: none; }');
  });

  it('a task that nobody works on has Run, on its page and on its row: the launch opens over it', async () => {
    const { target } = mount('/symphony');
    await rows();
    const idle = screen.getAllByTestId('symphony-row-run')[0]!.closest('[data-testid="symphony-row"]') as HTMLElement;
    const id = idle.dataset['task']!;
    press(idle);
    const view = await screen.findByTestId('symphony-task');
    fireEvent.click(within(view).getByTestId('symphony-run'));
    expect(await screen.findByTestId('launch-card', {}, { timeout: 5_000 })).toBeTruthy();
    expect(target.getHash()).toBe(`${AT}/symphony/tasks/${id}`);
    cleanup(); resetNav(); resetPhoneHistory();
    const again = mount('/symphony');
    await rows();
    fireEvent.click(within(rowOf(id)).getByTestId('symphony-row-run'));
    expect(await screen.findByTestId('launch-card', {}, { timeout: 5_000 })).toBeTruthy();
    expect(again.target.getHash()).toBe(`${AT}/symphony/launch/${id}`);
  });

  it('a task with a running session has no Run', async () => {
    mount('/symphony');
    const id = (await rows()).map((row) => row.dataset['task']!)[0]!;
    cleanup(); resetNav(); resetPhoneHistory();
    mount('/symphony', { work: session(1, { id: sessionLive.id as never, title: 'Draw the map', task: { id, title: 'Above', status: 'working' } }) });
    await rows();
    await waitFor(() => expect(rowOf(id).querySelector('.dk-robot')).not.toBeNull());
    expect(within(rowOf(id)).queryByTestId('symphony-row-run')).toBeNull();
    press(rowOf(id));
    expect(within(await screen.findByTestId('symphony-task')).queryByTestId('symphony-run')).toBeNull();
  });

  it('has tabs: a task pressed with ⌘ opens beside the one that is there, and closing it leads back', async () => {
    const { target } = mount('/symphony');
    const [one, two] = (await rows()).filter((row, n, all) => all.findIndex((r) => r.dataset['task'] === row.dataset['task']) === n);
    press(one!);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${one!.dataset['task']}`));
    fireEvent.click(rowOf(two!.dataset['task']!).querySelector('.dk-row__main')!, { metaKey: true });
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${two!.dataset['task']}`));
    const tabs = () => screen.getAllByTestId('symphony-tab');
    expect(tabs()).toHaveLength(2);
    fireEvent.click(within(tabs().find((tab) => tab.dataset['active'] !== undefined)!).getByRole('button', { name: /^Close/ }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${one!.dataset['task']}`));
    expect(tabs()).toHaveLength(1);
  });

  it('⌘\\ hides the bar and brings it back, and it stays hidden for the next visit', async () => {
    mount('/symphony');
    await bar();
    fireEvent.keyDown(window, { key: '\\', metaKey: true });
    await waitFor(() => expect(screen.queryByTestId('symphony-bar')).toBeNull());
    cleanup(); resetNav(); resetPhoneHistory();
    mount('/symphony');
    fireEvent.click(await screen.findByTestId('symphony-show-bar', {}, { timeout: 5_000 }));
    expect(await bar()).toBeTruthy();
  });

  it('a doc opens in a dialog over the task, which stays, and in a tab when it is asked for', async () => {
    const { target } = mount('/symphony');
    const row = (await rows())[0]!;
    press(row);
    await screen.findByTestId('symphony-task');
    const at = target.getHash();
    show('doc');
    press((await kindRows())[0]!);
    expect((await screen.findByTestId('symphony-dialog')).dataset['kind']).toBe('doc');
    expect(target.getHash()).toBe(at);
    expect(screen.getByTestId('symphony-task')).toBeTruthy();
    fireEvent.click(screen.getByTestId('symphony-to-tab'));
    await waitFor(() => expect(target.getHash()).toMatch(new RegExp(`^${AT}/symphony/items/`)));
    expect(screen.queryByTestId('symphony-dialog')).toBeNull();
    expect(screen.getAllByTestId('symphony-tab')).toHaveLength(2);
  });

  it('a pull request has one row over it: its title, its buttons and the way out, and no second head', async () => {
    mount('/symphony');
    await rows();
    show('pull_request');
    press((await kindRows())[0]!);
    const dialog = await screen.findByTestId('symphony-dialog');
    expect(dialog.dataset['kind']).toBe('pull_request');
    await waitFor(() => expect(within(dialog).getByTestId('symphony-sheet-title').textContent).not.toBe(''));
    expect(within(dialog).queryByRole('tab')).toBeNull();
  });

  it('a doc has the same row: no second head, its rare buttons behind the dots, its links a step away and back', async () => {
    mount('/symphony');
    await rows();
    show('doc');
    press((await kindRows())[0]!);
    const dialog = await screen.findByTestId('symphony-dialog');
    const title = within(dialog).getByTestId('symphony-sheet-title');
    await waitFor(() => expect(title.textContent).not.toBe(''));
    expect(within(dialog).queryByRole('tab')).toBeNull();
    const menu = within(dialog).getByTestId('symphony-sheet-menu');
    expect(menu.hidden).toBe(true);
    expect(within(menu).getByTestId('doc-download-pdf')).toBeTruthy();
    fireEvent.click(within(dialog).getByTestId('symphony-sheet-more'));
    expect(menu.hidden).toBe(false);
    fireEvent.click(within(menu).getByText('Connections'));
    expect(menu.hidden).toBe(true);
    fireEvent.click(await within(dialog).findByTestId('symphony-sheet-back'));
    expect(within(dialog).queryByTestId('symphony-sheet-back')).toBeNull();
  });

  it('a Space has one line of icons: the one that is pressed fills the list with that kind, and it stays so', async () => {
    mount('/symphony');
    await rows();
    const line = within(document.querySelector<HTMLElement>(`[data-space="${SPACE}"] .dk-kinds`)!);
    expect(line.getAllByRole('button').slice(0, 6).map((one) => one.getAttribute('aria-label'))).toEqual(['Teammates', 'Tasks', 'Sessions', 'Docs', 'Drawings', 'Artifacts']);
    expect(line.getByRole('button', { name: 'Tasks' }).getAttribute('aria-pressed')).toBe('true');
    for (const kind of ['team_member', 'work_session', 'drawing', 'artifact']) {
      show(kind);
      await kindRows();
      expect(screen.getByTestId('symphony-kind-list').dataset['kind']).toBe(kind);
      expect(screen.queryByTestId('symphony-row')).toBeNull();
    }
    cleanup();
    mount('/symphony');
    await bar();
    expect((await screen.findByTestId('symphony-kind-list', {}, { timeout: 5_000 })).dataset['kind']).toBe('artifact');
  });

  it('a session fills the panel', async () => {
    const { target } = mount('/symphony');
    await rows();
    show('work_session');
    const row = (await kindRows())[0]!;
    press(row);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/items/${row.dataset['id']}`));
    expect(await screen.findByTestId('symphony-item')).toBeTruthy();
  });

  it('the plus of a Space makes a doc by its title and opens it in a tab, and the plus of a doc makes one inside it', async () => {
    const { target, seam } = mount('/symphony');
    await rows();
    const create = vi.spyOn(seam.commands, 'createEntity');
    fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="symphony-add-top"]`)!);
    expect(screen.getAllByRole('menuitem').map((one) => one.textContent)).toEqual(['Task', 'Session', 'Doc', 'Drawing', 'Artifact', 'Teammate', 'Chat']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Doc' }));
    const name = async (title: string) => {
      const field = within(await screen.findByTestId('symphony-name')).getByRole('textbox');
      fireEvent.change(field, { target: { value: title } });
      fireEvent.submit(field.closest('form')!);
    };
    await name('What we know');
    await waitFor(() => expect(target.getHash()).toMatch(new RegExp(`^${AT}/symphony/items/`)));
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'doc', title: 'What we know' });
    expect(create.mock.calls[0]![0]).not.toHaveProperty('parentId');
    const row = (await kindRows())[0]!;
    fireEvent.click(within(row).getAllByTestId('symphony-kind-add')[0]!);
    await name('A part of it');
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]![0]).toMatchObject({ kind: 'doc', title: 'A part of it', parentId: row.dataset['id'] });
  });

  it('the plus leads to where a session, a teammate, an artifact and a chat begin', async () => {
    const { target } = mount('/symphony');
    await rows();
    const pick = (name: string) => {
      fireEvent.click(document.querySelector(`[data-space="${SPACE}"] [data-testid="symphony-add-top"]`)!);
      fireEvent.click(screen.getByRole('menuitem', { name }));
    };
    pick('Teammate');
    expect(await screen.findByRole('textbox', { name: 'What they do' })).toBeTruthy();
    expect(target.getHash()).toBe(`${AT}/symphony/teammates`);
    pick('Session');
    const words = (await screen.findByRole('textbox', { name: 'What do you want done?' })) as HTMLTextAreaElement;
    expect(target.getHash()).toBe(`${AT}/symphony/new`);
    expect(screen.getByTestId('symphony-start').getAttribute('type')).toBe('submit');
    // What was typed and not sent is never written over.
    fireEvent.change(words, { target: { value: '' } });
    pick('Chat');
    await waitFor(() => expect(screen.getByTestId('symphony-start').getAttribute('type')).toBe('button'));
    pick('Artifact');
    await waitFor(() => expect(words.value).toContain('artifact'));
    expect(screen.getByTestId('symphony-start').getAttribute('type')).toBe('submit');
    fireEvent.change(words, { target: { value: '' } });
  });

  it('a wide window has a third panel: the sub-tasks of the task, and the one that is pressed opens there, beside it', async () => {
    const wide = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_400);
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly hear: () => void) {} observe() { this.hear(); } unobserve() {} disconnect() {} });
    try {
      const { target, seam } = mount('/symphony');
      const id = (await rows())[0]!.dataset['task']!;
      const part = createdIdOf(await seam.commands.createEntity(newEntityInput(SPACE as never, 'task', 'A part of it', id as never)))!;
      await waitFor(() => expect(rowOf(id)).not.toBeNull());
      press(rowOf(id));
      const side = await screen.findByTestId('symphony-aside', {}, { timeout: 8_000 });
      const at = target.getHash();
      fireEvent.click(within(side).getByText('A part of it'));
      const within_ = await within(side).findByTestId('symphony-task');
      expect(within_.dataset['task']).toBe(part);
      // The one it belongs to stays where it is.
      expect(target.getHash()).toBe(at);
      expect(screen.getAllByTestId('symphony-task')).toHaveLength(2);
      fireEvent.click(within(side).getByTestId('symphony-aside-back'));
      fireEvent.click(await within(side).findByTestId('symphony-aside-close'));
      await waitFor(() => expect(screen.queryByTestId('symphony-aside')).toBeNull());
      fireEvent.click(screen.getByTestId('symphony-aside-turn'));
      expect(await screen.findByTestId('symphony-aside')).toBeTruthy();
    } finally { wide.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('the third panel has a box for a new sub-task, which is set up over the task, and its session reports to the one above', async () => {
    const wide = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_400);
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly hear: () => void) {} observe() { this.hear(); } unobserve() {} disconnect() {} });
    try {
      mount('/symphony');
      const id = (await rows())[0]!.dataset['task']!;
      cleanup(); resetNav(); resetPhoneHistory();
      const { target, seam } = mount('/symphony', { work: session(1, { id: sessionLive.id as never, title: 'Draw the map', task: { id, title: 'Above', status: 'working' } }) });
      await rows();
      await waitFor(() => expect(rowOf(id)).not.toBeNull());
      press(rowOf(id));
      fireEvent.click(await screen.findByTestId('symphony-aside-close', {}, { timeout: 8_000 }));
      await waitFor(() => expect(screen.queryByTestId('symphony-aside')).toBeNull());
      const at = target.getHash();
      // The plus of the task opens the panel, with the cursor in the box.
      fireEvent.click(screen.getByTestId('symphony-subtask-new'));
      const field = within(await screen.findByTestId('symphony-aside')).getByRole('textbox', { name: 'New sub-task' });
      await waitFor(() => expect(document.activeElement).toBe(field));
      const create = vi.spyOn(seam.commands, 'createEntity');
      fireEvent.change(field, { target: { value: 'The first part' } });
      fireEvent.submit(field.closest('form')!);
      await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'task', title: 'The first part', parentId: id })));
      const launch = await screen.findByRole('button', { name: /^Launch/ }, { timeout: 5_000 });
      expect(target.getHash()).toBe(at);
      const spawn = vi.spyOn(seam.commands, 'spawn');
      // Nothing runs before the person says so in the dialog.
      expect(spawn).not.toHaveBeenCalled();
      fireEvent.click(launch);
      await waitFor(() => expect(spawn).toHaveBeenCalledOnce(), { timeout: 5_000 });
      expect(spawn.mock.calls[0]![0]).toMatchObject({ parentSessionId: sessionLive.id, mode: 'coordinated-worker' });
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Launch/ })).toBeNull());
      expect(target.getHash()).toBe(at);
      expect(await within(screen.getByTestId('symphony-aside')).findByText('The first part')).toBeTruthy();
    } finally { wide.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('a task is cleared out from its row: later, archive and done, and each can be taken back', async () => {
    const { seam } = mount('/symphony');
    const id = (await rows()).find((row) => row.querySelector('[data-testid="symphony-row-later"]'))!.dataset['task']!;
    const on = (what: string) => fireEvent.click(rowOf(id).querySelector(`[data-testid="symphony-row-${what}"]`)!);
    const undo = async () => fireEvent.click(within(await screen.findByTestId('symphony-toast')).getByRole('button', { name: 'Undo' }));
    on('later');
    await waitFor(() => expect(rowOf(id)).toBeNull());
    expect(screen.getByRole('button', { name: '1 for later' })).toBeTruthy();
    await undo();
    await waitFor(() => expect(rowOf(id)).not.toBeNull());
    const gone = vi.spyOn(seam.commands, 'deleteEntity');
    on('archive');
    await waitFor(() => expect(rowOf(id)).toBeNull(), { timeout: 5_000 });
    expect(gone).toHaveBeenCalledOnce();
    await undo();
    await waitFor(() => expect(rowOf(id)).not.toBeNull(), { timeout: 5_000 });
    const complete = vi.spyOn(seam.commands, 'complete');
    on('done');
    await waitFor(() => expect(complete).toHaveBeenCalled(), { timeout: 5_000 });
    expect((await screen.findByTestId('symphony-toast')).textContent).toMatch(/done/);
  });

  it('several are chosen and cleared out together', async () => {
    const { seam } = mount('/symphony');
    await rows();
    fireEvent.click(screen.getByTestId('symphony-clear-out'));
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    const panel = within(screen.getByTestId('symphony-pickbar'));
    expect(panel.getByText('2 chosen')).toBeTruthy();
    const gone = vi.spyOn(seam.commands, 'deleteEntity');
    fireEvent.click(panel.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(gone).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(screen.queryByTestId('symphony-pickbar')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('symphony-toast').textContent).toContain('2 tasks are archived'));
  });

  it('a task has points: one is added, ticked and taken away, on what the task says at that moment', async () => {
    const { seam } = mount('/symphony');
    const row = (await rows())[0]!;
    const id = row.dataset['task']!;
    press(row);
    fireEvent.click(await screen.findByTestId('symphony-details'));
    const field = await screen.findByTestId('symphony-point-add', {}, { timeout: 5_000 });
    const was = screen.queryAllByTestId('symphony-point').length;
    const patch = vi.spyOn(seam.commands, 'patchTask');
    fireEvent.change(field, { target: { value: 'Colour the coast' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(screen.getAllByTestId('symphony-point')).toHaveLength(was + 1));
    expect(patch.mock.calls[0]![0]).toBe(id);
    const box = () => screen.getByRole('checkbox', { name: 'Colour the coast' });
    fireEvent.click(box());
    await waitFor(() => expect(patch.mock.calls.at(-1)![1].acceptanceCriteria?.find((one) => one.text === 'Colour the coast')?.done).toBe(true));
    await waitFor(() => expect(box().getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Colour the coast' }));
    await waitFor(() => expect(screen.getAllByTestId('symphony-point').length).toBe(was), { timeout: 3_000 }).catch(() => expect(screen.queryAllByTestId('symphony-point')).toHaveLength(was));
  });

  it('Chat talks it through without a task, and opens the chat in the panel', async () => {
    const { target, seam } = mount('/symphony/new');
    const box = await screen.findByTestId('symphony-box', {}, { timeout: 5_000 });
    const start = vi.spyOn(seam.commands, 'startChat').mockResolvedValue({ chat: { id: sessionLive.id }, messageId: sessionLive.id } as never);
    const create = vi.spyOn(seam.commands, 'createEntity');
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: 'What about the coast?' } });
    fireEvent.click(within(box).getByTestId('symphony-talk'));
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SPACE, body: 'What about the coast?' })));
    expect(create).not.toHaveBeenCalled();
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/chats/${sessionLive.id}`));
  });

  it('Town shows the same Space as a place: who works, what one does, and from there its task', async () => {
    const { target } = mount('/symphony', { work: { ...WORK, task: { id: taskQueued.id, title: taskQueued.title, status: 'in_progress' } as never, ask: null } });
    await rows();
    fireEvent.click(screen.getByTestId('symphony-town-open'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/town`));
    expect(screen.getByTestId('symphony-town-open').getAttribute('aria-current')).toBe('page');
    /* No canvas in this test, and the page still says all of it. */
    const town = await screen.findByTestId('symphony-town');
    await waitFor(() => expect(within(town).getByTestId('town-working').textContent).toBe('1 working'));
    fireEvent.click(within(town).getByTestId('town-working'));
    const row = within(town).getAllByTestId('town-row');
    expect(row).toHaveLength(1);
    fireEvent.click(row[0]!);
    expect(within(town).getByTestId('town-side').textContent).toContain(taskQueued.title);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(within(town).queryByTestId('town-side')).toBeNull());
    /* What a desk means, how many of it there are, and which. */
    fireEvent.click(within(town).getByTestId('town-desks'));
    const many = within(town).getAllByTestId('town-desk').find((one) => Number(one.querySelector('em')!.textContent) > 0)!;
    const count = Number(many.querySelector('em')!.textContent);
    fireEvent.click(many);
    expect(within(town).getAllByTestId('town-row')).toHaveLength(count);
    fireEvent.click(within(town).getByTestId('town-close'));
    expect(within(town).getAllByTestId('town-desk').length).toBeGreaterThan(count);
    fireEvent.click(within(town).getByTestId('town-working'));
    fireEvent.click(within(town).getByTestId('town-row'));
    fireEvent.click(within(town).getByTestId('town-open'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${taskQueued.id}`));
  });
});

describe('the pile in Town', () => {
  it('has what is new for this person, and what is opened from it is marked as seen and leaves it', async () => {
    const { seam } = mount('/symphony/town');
    const town = await screen.findByTestId('symphony-town', {}, { timeout: 5_000 });
    const many = async () => Number((await within(town).findByTestId('town-new', {}, { timeout: 5_000 })).querySelector('strong')!.textContent);
    const before = await many(), seen = vi.spyOn(seam.commands, 'markSeen');
    expect(before).toBeGreaterThan(1);
    fireEvent.click(within(town).getByTestId('town-new'));
    fireEvent.click(within(town).getByTestId('town-side').querySelector<HTMLElement>('li button')!);
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    expect(await many()).toBe(before - 1);
  });
});

describe('TM8 Symphony on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('is a row of the drawer', async () => {
    const { target } = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByRole('button', { name: 'TM8 Symphony' }));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony`));
  });

  it('Back leads from a task to the bar', async () => {
    const { target } = mount('/symphony');
    const row = (await rows())[0]!;
    press(row);
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony/tasks/${row.dataset['task']}`));
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${AT}/symphony`));
  });
});
