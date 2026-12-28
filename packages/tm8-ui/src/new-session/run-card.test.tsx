// @vitest-environment jsdom
/**
 * STARTING AN AGENT ON A TASK, from the card over its page: one press, the same choices as in the start box, and what it gets
 * to read. What is refused, what gets no answer and what takes long each say so, and nothing is started twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { pickModel } from '../chat-home/composer/pick-model.test-support';
import { retiredWordsIn } from '../domain/words';
import { LAUNCH_DEFAULTS } from '../views/launch-fixtures';
import { DETACH_AFTER_MS, LaunchComposerPopup } from './LaunchComposerPopup';
import { controlledUpload, file, renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); });

const never = () => new Promise<void>(() => {});
/** A start whose answer the test gives. */
function open() {
  let settle!: () => void;
  let refuse!: (error: Error) => void;
  const onSpawn = vi.fn(() => new Promise<void>((yes, no) => { settle = yes; refuse = no; }));
  return { onSpawn, settle: () => settle(), refuse: (message: string) => refuse(new Error(message)) };
}
const timeout = () => Promise.reject(Object.assign(new Error('the tm8 node did not answer within 180000ms'), { code: 'upstream_unavailable' }));

describe('the card', () => {
  it('says on what, with the first lines of the task, and asks what to add. Escape closes a menu first, and then the card', async () => {
    const view = renderPopup({ loadDescription: () => Promise.resolve('Reconnect drops after 30s.') });
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe('Start an agent on “Wire the launch flow”');
    await waitFor(() => expect(view.getByTestId('run-description').textContent).toBe('Reconnect drops after 30s.'));
    expect(view.notes().placeholder).toBe('Anything to add? The task stays as it is.');
    expect(document.activeElement).toBe(view.notes());
    fireEvent.click(view.getByTestId('nsx-perm'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect([view.queryByTestId('nsx-perm-menu'), view.onDismiss.mock.calls.length]).toEqual([null, 0]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the keyboard inside, and gives it back to the button that opened it', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const view = renderPopup();
    const inside = [...view.getByTestId('run-card').querySelectorAll<HTMLElement>('button, textarea')];
    inside[inside.length - 1]!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(inside[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(inside[inside.length - 1]);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('has no word of the machine on it, with every menu open', async () => {
    const view = renderPopup({ onDispatch: vi.fn() });
    await view.ready();
    for (const id of ['nsx-team', 'nsx-workdir', 'nsx-copy', 'nsx-perm', 'run-reads', 'nsx-dots']) {
      fireEvent.click(view.getByTestId(id));
      expect(view.getByTestId(`${id}-menu`).textContent).not.toBe('');
      expect(retiredWordsIn(view.getByTestId('run-card').textContent!.replace('Wire the launch flow', '').replace('Launch spec', ''))).toEqual([]);
    }
  });

  it('what is written is kept for the task when the card is closed, until a start succeeds', async () => {
    const first = renderPopup();
    first.write('half-written thought');
    first.unmount();
    const second = renderPopup();
    expect(second.notes().value).toBe('half-written thought');
    expect((await second.spawn()).promptExtra).toBe('half-written thought');
    second.unmount();
    expect(renderPopup().notes().value).toBe('');
  });
});

describe('what it gets to read', () => {
  it('is what the teammate and the task bring along, each with where it comes from', async () => {
    const view = renderPopup();
    const menu = await view.reads();
    expect(view.getByTestId('run-reads').textContent).toBe('4 things to read');
    expect(within(menu).getAllByRole('menuitemcheckbox').map((row) => [row.textContent, row.getAttribute('aria-checked')])).toEqual([
      ['boot.logfile, attached to the task', 'true'], ['tokens.css is verbatim — a byte-equality test guards itmemory, the teammate’s', 'true'], ['code-reviewskill, the teammate’s', 'true'], ['Launch specdoc, linked to the task', 'true'],
    ]);
    expect((await view.spawn()).selection).toBeUndefined();
  });

  it('something is taken away with one press, and put back with another', async () => {
    const view = renderPopup();
    await view.reads();
    fireEvent.click(view.getByTestId('run-reads-ent-doc-spec'));
    expect([view.getByTestId('run-reads').textContent, view.getByTestId('run-reads-ent-doc-spec').getAttribute('aria-checked')]).toEqual(['3 things to read', 'false']);
    fireEvent.click(view.getByTestId('run-reads-ent-doc-spec'));
    expect(view.getByTestId('run-reads').textContent).toBe('4 things to read');
    fireEvent.click(view.getByTestId('run-reads-ent-doc-spec'));
    expect((await view.spawn()).selection?.referenceIds).toEqual(['ent-file-log']);
  });

  it('the field finds anything in the space, a press adds it, and the task itself is not among them', async () => {
    const view = renderPopup({ subject: { id: 'ent-task-2', title: 'Refresh token rotation', kind: 'task' } });
    await view.reads();
    view.find('graph');
    fireEvent.click(view.getByTestId('run-reads-sk-extra'));
    view.find('7778');
    fireEvent.click(view.getByTestId('run-reads-mem-extra'));
    view.find('refresh token');
    expect(view.getByTestId('run-reads-menu').textContent).toContain('Nothing here is called “refresh token”.');
    const input = await view.spawn();
    expect([input.selection?.skillIds, input.selection?.memoryIds]).toEqual([['ent-sk-review', 'sk-extra'], ['ent-mem-tokens', 'mem-extra']]);
  });

  it('nothing but the task: it says so', async () => {
    const EMPTY = { items: [], total: 0, budget: null, floor: 1.5, minEntries: 1 };
    const view = renderPopup({ selection: { load: async () => ({ ...LAUNCH_DEFAULTS, memories: EMPTY, skills: EMPTY, references: EMPTY }) } });
    fireEvent.click(view.getByTestId('run-reads'));
    await waitFor(() => expect(view.getByTestId('run-reads-menu').textContent).toContain('Nothing but the task itself.'));
    expect(view.getByTestId('run-reads').textContent).toBe('Things to read');
  });

  it('a file from this computer goes along; Start waits for it and says so', async () => {
    const { upload, complete } = controlledUpload();
    const view = renderPopup({ upload });
    await view.reads();
    const picked = file('sketch.png');
    fireEvent.change(view.getByTestId('run-file-input'), { target: { files: [picked] } });
    expect(upload).toHaveBeenCalledWith(picked);
    expect(view.getByTestId('run-reads-menu').textContent).toContain('sketch.pngon its way');
    expect(view.held()).toBe('A file is still on the way');
    await complete(0, 'file-1', 'sketch.png');
    expect((await view.spawn()).selection?.referenceIds).toEqual(['ent-doc-spec', 'ent-file-log', 'file-1']);
  });

  it('one that did not arrive says why, and is tried again or removed', async () => {
    const { upload, failAt, complete } = controlledUpload();
    const view = renderPopup({ upload });
    const menu = await view.reads();
    fireEvent.change(view.getByTestId('run-file-input'), { target: { files: [file('big.har')] } });
    await failAt(0, 'too large');
    expect(menu.textContent).toContain('big.hardid not arrive: too large');
    fireEvent.click(within(menu).getByRole('button', { name: 'Try again' }));
    expect(upload).toHaveBeenCalledTimes(2);
    await complete(1, 'file-2', 'big.har');
    expect(within(menu).queryByRole('button', { name: 'Remove big.har' })).toBeNull();
    expect(view.getByTestId('run-reads-file-2').getAttribute('aria-checked')).toBe('true');
  });

  it('files can be dropped anywhere on the card, but not on one that is on its way', async () => {
    const { upload } = controlledUpload();
    const view = renderPopup({ upload, onSpawn: vi.fn(never) });
    await view.ready();
    const drop = (name: string) => fireEvent.drop(view.getByTestId('run-card'), { dataTransfer: { files: [file(name)], types: ['Files'] } });
    fireEvent.click(view.start());
    await view.findByTestId('run-starting');
    drop('late.log');
    expect(upload).not.toHaveBeenCalled();
    view.unmount();
    const other = renderPopup({ upload });
    fireEvent.drop(other.getByTestId('run-card'), { dataTransfer: { files: [file('boot.log')], types: ['Files'] } });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('when it is not known what it gets, nothing can be changed, and it is offered to ask again', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(LAUNCH_DEFAULTS);
    const view = renderPopup({ selection: { load } });
    fireEvent.click(await view.findByTestId('launch-defaults-retry'));
    await view.ready();
    expect(view.queryByTestId('launch-defaults-retry')).toBeNull();
  });
});

describe('what it is asked to do', () => {
  const WITH_MODES = [
    { id: 'tm-forge', label: 'forge', agentTool: 'claude-code', model: 'claude-sonnet-5', mode: 'worker' },
    { id: 'tm-router', label: 'router', agentTool: 'claude-code', model: 'claude-sonnet-5', mode: 'dispatcher' },
  ];

  it('do the work, split it, or pass it on; the head says which', async () => {
    const view = renderPopup({ teammates: WITH_MODES });
    view.way(/^Split the work/);
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe('Split the work on “Wire the launch flow”');
    expect((await view.spawn()).mode).toBe('coordinator');
  });

  it('passed on, only those who can pass work on are offered, the first is taken, and what it may do is no choice', async () => {
    const view = renderPopup({ teammates: WITH_MODES });
    view.way(/^Pass it on/);
    await waitFor(() => expect(view.getByTestId('nsx-team').textContent).toBe('router'));
    fireEvent.click(view.getByTestId('nsx-team'));
    expect(view.getByTestId('nsx-team-menu').textContent).not.toContain('forge');
    fireEvent.click(view.getByTestId('nsx-team'));
    expect([view.getByTestId('nsx-perm').textContent, view.getByTestId('nsx-perm').title]).toEqual(['Never asks', 'Whoever passes work on is never asked: this server starts them so.']);
    expect((await view.spawn()).mode).toBe('dispatcher');
  });

  it('a server that does not say who can pass work on starts nobody for it', () => {
    const view = renderPopup();
    view.way(/^Pass it on/);
    expect(view.held()).toBe('This server does not say which teammates can pass work on');
  });

  it('a dispatcher chooses: what is written goes along, and nothing else', async () => {
    const onDispatch = vi.fn(async () => ({ delivery: 'delivered', dispatcherSpawned: false }));
    const view = renderPopup({ onDispatch });
    view.write('route to a UI person');
    fireEvent.click(view.getByTestId('nsx-team'));
    fireEvent.click(view.getByTestId('launch-dispatch'));
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalled());
    expect(onDispatch).toHaveBeenCalledWith('route to a UI person', expect.any(String));
    expect(view.onSpawn).not.toHaveBeenCalled();
  });

  it('one that did not get it is no success, and trying again sends the same', async () => {
    const onDispatch = vi.fn().mockResolvedValueOnce({ delivery: 'undelivered', dispatcherSpawned: true }).mockResolvedValue({ delivery: 'delivered' });
    const view = renderPopup({ onDispatch });
    const press = () => { fireEvent.click(view.getByTestId('nsx-team')); fireEvent.click(view.getByTestId('launch-dispatch')); };
    press();
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('It is written down on the task, but whoever passes work on did not get it.'));
    expect(view.onDismiss).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalled());
    expect(onDispatch.mock.calls[1]![1]).toBe(onDispatch.mock.calls[0]![1]);
  });

  it('that takes a note of so many letters, only for work that is done, and is not there without a host for it', () => {
    const view = renderPopup({ onDispatch: vi.fn() });
    view.write('x'.repeat(4001));
    fireEvent.click(view.getByTestId('nsx-team'));
    expect(view.getByTestId('launch-dispatch').title).toBe('It takes a note of up to 4,000 letters, and this one has 4,001.');
    view.write('');
    fireEvent.click(view.getByTestId('nsx-team'));
    view.way(/^Split the work/);
    fireEvent.click(view.getByTestId('nsx-team'));
    fireEvent.click(view.getByTestId('launch-dispatch'));
    expect([view.getByTestId('launch-dispatch').title, vi.mocked(view.props.onDispatch!).mock.calls.length]).toEqual(['It would be started to do the work itself. Start this one here.', 0]);
    view.unmount();
    const none = renderPopup();
    fireEvent.click(none.getByTestId('nsx-team'));
    expect(none.queryByTestId('launch-dispatch')).toBeNull();
  });
});

describe('the choices', () => {
  it('what it may do is as the teammate is set up, and nothing is sent of it until somebody chooses', async () => {
    const view = renderPopup();
    expect(view.getByTestId('nsx-perm').textContent).toBe('As set up');
    fireEvent.click(view.getByTestId('nsx-perm'));
    const answers = () => within(view.getByTestId('nsx-perm-menu')).getAllByRole('menuitemradio');
    expect(answers().map((one) => [one.querySelector('.nsx-opt__name')!.textContent, one.getAttribute('aria-checked')])).toEqual([['As set up', 'true'], ['Asks when unsure', 'false'], ['Asks first', 'false'], ['Never asks', 'false']]);
    // Whoever tried another one comes back to it.
    fireEvent.click(answers()[2]!);
    expect(view.getByTestId('nsx-perm').textContent).toBe('Asks first');
    fireEvent.click(view.getByTestId('nsx-perm'));
    fireEvent.click(answers()[0]!);
    expect((await view.spawn()).accessMode).toBeUndefined();
  });

  it('a teammate whose model was retired opens on the one in its place, and says so', () => {
    const view = renderPopup({ teammates: [{ id: 'tm-codex', label: 'Codex Teammate', agentTool: 'codex', model: 'gpt-6.2-sol', modelNote: 'GPT 5.6 was retired.' }] });
    expect(view.getByTestId('nsx-model').textContent).toContain('GPT 6.2 Sol');
    expect(view.getByTestId('launch-model-note').textContent).toBe('GPT 5.6 was retired.');
  });

  it('are the same the next time with this teammate, after a start that succeeded', async () => {
    const first = renderPopup();
    pickModel(first, 'claude-opus-5', 'nsx-model');
    await first.spawn();
    first.unmount();
    const second = renderPopup();
    await waitFor(() => expect(second.getByTestId('nsx-model').textContent).toContain('Opus 5'));
    expect((await second.spawn()).model).toBe('claude-opus-5');
  });

  it('the plugins are read when More is opened, and not again', async () => {
    const loadInstalledPlugins = vi.fn(async () => ({ installed: ['sales@synced'] }));
    const view = renderPopup({ loadInstalledPlugins });
    await view.ready();
    expect(loadInstalledPlugins).not.toHaveBeenCalled();
    fireEvent.click(view.getByTestId('nsx-dots'));
    await waitFor(() => expect(loadInstalledPlugins).toHaveBeenCalledTimes(1));
    view.write('one more letter');
    expect(loadInstalledPlugins).toHaveBeenCalledTimes(1);
  });

  it('what few need is behind More too: where its copy starts, whose GitHub login, how much it may read', async () => {
    const view = renderPopup();
    fireEvent.click(view.getByTestId('nsx-dots'));
    fireEvent.change(view.getByTestId('run-base'), { target: { value: 'release/2' } });
    fireEvent.click(view.getByTestId('run-github-row'));
    fireEvent.click(view.getByRole('menuitemradio', { name: /^Mine/ }));
    fireEvent.click(view.getByTestId('run-budget-row'));
    fireEvent.change(view.getByTestId('launch-budget-skills'), { target: { value: '2048' } });
    const input = await view.spawn();
    expect([input.workdir, input.credentialSources, input.contextBudgets]).toEqual([{ mode: 'worktree', baseRef: 'release/2' }, { github: 'member' }, { skills: 2048 }]);
  });
});

describe('one press', () => {
  it('starts it with what is written; on its way it is one line that says what, and the keyboard is there', async () => {
    const view = renderPopup({ onSpawn: vi.fn(never) });
    await view.ready();
    view.write('be brief');
    fireEvent.click(view.start());
    const line = await view.findByTestId('run-starting');
    expect(line.textContent).toBe('Starting “Wire the launch flow”, forge, Claude Sonnet 5, High effort');
    expect([line.getAttribute('role'), document.activeElement]).toEqual(['status', line]);
    await waitFor(() => expect(view.props.onSpawn).toHaveBeenCalledWith(expect.objectContaining({ promptExtra: 'be brief' })));
  });

  it('twice in one moment starts one', async () => {
    const onSpawn = vi.fn(never);
    const view = renderPopup({ onSpawn });
    await view.ready();
    await waitFor(() => expect(view.held()).toBeNull());
    act(() => { view.start().click(); view.start().click(); });
    await act(async () => {});
    expect(onSpawn).toHaveBeenCalledTimes(1);
  });

  it('refused: the card is there again with the reason and a shake, and the same start keeps its number', async () => {
    let n = 0;
    const onSpawn = vi.fn().mockRejectedValueOnce(new Error('teammate is paused')).mockRejectedValueOnce(new Error('teammate is paused')).mockResolvedValue(undefined);
    const view = renderPopup({ onSpawn, clientMutationId: undefined, newClientMutationId: () => `m:${String(++n)}` });
    const again = async (times: number) => { fireEvent.click(view.start()); await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(times)); await view.findByTestId('start-refused'); };
    await again(1);
    expect(view.getByTestId('start-refused').textContent).toContain('It did not startteammate is paused.');
    expect([view.getByTestId('run-card').dataset.shake, view.onDismiss.mock.calls.length]).toEqual(['true', 0]);
    await again(2);
    view.write('changed');
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(3));
    const [first, second, third] = onSpawn.mock.calls.map(([input]) => (input as { clientMutationId: string }).clientMutationId);
    expect([second === first, third === first]).toEqual([true, false]);
  });

  it('refused for want of a place or a login: what helps is beside it, as in the start box', async () => {
    const view = renderPopup({ capacity: { slotsFree: 0, slotsTotal: 24 } });
    expect([view.held(), within(view.getByTestId('start-no-place')).getByRole('button').textContent]).toEqual(['All 24 places for agents are taken', 'Show the agents']);
    view.unmount();
    const other = renderPopup({ onSpawn: vi.fn(() => Promise.reject(Object.assign(new Error('no anthropic credential is usable for this launch'), { code: 'forbidden' }))) });
    fireEvent.click(other.start());
    expect((await other.findByTestId('start-no-login')).textContent).toContain('There is no Claude login to start it with');
    fireEvent.click(other.getByRole('button', { name: 'Choose another model' }));
    expect(await other.findByTestId('nsx-model-menu')).toBeTruthy();
  });

  it('a host without a way to start says so', () => {
    const view = renderPopup({ onSpawn: undefined });
    expect(view.held()).toBe('This server cannot start an agent from here');
    fireEvent.click(view.start());
    expect(view.queryByTestId('run-starting')).toBeNull();
  });
});

describe('a host that shows the progress itself', () => {
  it('takes the start at the press: the card closes at once, and the host gets exactly what is sent', async () => {
    const onSpawn = vi.fn(never);
    const onLaunchStarted = vi.fn(() => true);
    const view = renderPopup({ onSpawn, onLaunchStarted });
    await view.ready();
    view.write('be brief');
    fireEvent.click(view.start());
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    const [input] = onSpawn.mock.calls[0] as unknown as [{ clientMutationId: string; title?: string }];
    expect((onLaunchStarted.mock.calls[0] as unknown[])[0]).toMatchObject({
      clientMutationId: input.clientMutationId, subjectId: 'task-9', title: input.title, verb: 'worker', teammate: { id: 'tm-forge', name: 'forge' }, notes: 'be brief',
      workdir: { kind: 'project', projectId: 'pj-a', mode: 'worktree', baseRef: null },
    });
    view.unmount();
    expect(renderPopup().notes().value).toBe('');
  });

  it('a failure after that is the host’s to show; one that throws at the press has started nothing', async () => {
    const taken = renderPopup({ onSpawn: vi.fn(() => Promise.reject(new Error('no'))), onLaunchStarted: () => true });
    await taken.ready();
    fireEvent.click(taken.start());
    await waitFor(() => expect(taken.props.onSpawn).toHaveBeenCalled());
    expect(taken.queryByRole('alert')).toBeNull();
    taken.unmount();
    const onSpawn = vi.fn();
    const broken = renderPopup({ onSpawn, onLaunchStarted: () => { throw new Error('host exploded'); } });
    await broken.ready();
    fireEvent.click(broken.start());
    expect((await broken.findByTestId('start-refused')).textContent).toContain('host exploded');
    expect(onSpawn).not.toHaveBeenCalled();
  });

  it('that keeps the card open can start again with the same number, and what is written next is a new draft', async () => {
    const onSpawn = vi.fn(never);
    const view = renderPopup({ onSpawn, onDismiss: () => {}, onLaunchStarted: () => true });
    await view.ready();
    await waitFor(() => expect(view.held()).toBeNull());
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    const ids = onSpawn.mock.calls.map((call) => (call as unknown as [{ clientMutationId: string }])[0].clientMutationId);
    expect(ids[1]).toBe(ids[0]);
    view.write('typed after it');
    view.unmount();
    expect(renderPopup().notes().value).toBe('typed after it');
  });
});

describe('no answer in time', () => {
  it('it is looked up whether the agent started: it did, and then nothing is left to start', async () => {
    const sessionsSince = vi.fn(async () => [{ id: 'ws-1', title: 'Wire the launch flow' }]);
    const onSpawn = vi.fn(timeout);
    const view = renderPopup({ onSpawn, sessionsSince });
    fireEvent.click(view.start());
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('It has started: “Wire the launch flow” works on this task.'));
    expect([view.held(), sessionsSince.mock.calls[0]]).toEqual(['The agent has started', ['task-9', expect.any(String)]]);
    fireEvent.click(view.start());
    expect(onSpawn).toHaveBeenCalledTimes(1);
  });

  it('it did not: it can be started again. Nobody can say: that is said too', async () => {
    const onSpawn = vi.fn(timeout);
    const view = renderPopup({ onSpawn, sessionsSince: async () => [] });
    fireEvent.click(view.start());
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('No agent started on this task. You can start it again.'));
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    view.unmount();
    const blind = renderPopup({ onSpawn: vi.fn(timeout) });
    fireEvent.click(blind.start());
    await waitFor(() => expect(blind.getByRole('alert').textContent).toContain('the agent may have started. Look among the agents of this task'));
  });

  it('another task in the same card has nothing to do with it, nor with an answer that comes late', async () => {
    const first = open();
    const onSpawn = vi.fn().mockImplementationOnce(timeout).mockImplementationOnce(first.onSpawn).mockImplementation(never);
    const view = renderPopup({ onSpawn, sessionsSince: () => new Promise(() => {}) });
    await view.ready();
    fireEvent.click(view.start());
    await waitFor(() => expect(view.held()).toBe('It is being checked whether the agent started'));
    const on = (id: string) => view.rerender(<div className="cv2-root"><LaunchComposerPopup {...view.props} subject={{ id, title: `Task ${id}` }} /></div>);
    on('task-10');
    await waitFor(() => expect([view.held(), view.queryByRole('alert')]).toEqual([null, null]));
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    on('task-11');
    await waitFor(() => expect(view.queryByTestId('run-starting')).toBeNull());
    await act(async () => { first.settle(); });
    expect(view.onDismiss).not.toHaveBeenCalled();
    await waitFor(() => expect(view.held()).toBeNull());
    fireEvent.click(view.start());
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(3));
    expect((onSpawn.mock.calls[2]![0] as { taskIds?: string[] }).taskIds).toEqual(['task-11']);
  });
});

describe('a start that takes long', () => {
  const long = async (over: Parameters<typeof renderPopup>[0] = {}) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const it = open();
    const view = renderPopup({ onSpawn: it.onSpawn, ...over });
    await view.ready();
    await waitFor(() => expect(view.held()).toBeNull());
    fireEvent.click(view.start());
    await view.findByTestId('run-starting');
    await waitFor(() => expect(it.onSpawn).toHaveBeenCalled());
    return { ...it, view };
  };

  it('cannot be closed at first. After a while it can, and it goes on without the card', async () => {
    const { view, settle } = await long();
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS - 100); });
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(view.getByTestId('run-scrim'));
    expect([view.queryByTestId('run-detach'), view.onDismiss.mock.calls.length]).toEqual([null, 0]);
    act(() => { vi.advanceTimersByTime(200); });
    expect(view.getByTestId('run-detach').title).toBe('The start goes on');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await act(async () => { settle(); });
    // That it succeeded does not close it a second time.
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('refused after that, the host says it', async () => {
    const onDetachedRefusal = vi.fn();
    const { view, refuse } = await long({ onDetachedRefusal });
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    fireEvent.click(view.getByTestId('run-detach'));
    await act(async () => { refuse('teammate is paused'); });
    expect(onDetachedRefusal).toHaveBeenCalledWith('teammate is paused');
  });

  it('a host that keeps the card sees the line until there is an answer, and then the card again', async () => {
    const { view, refuse } = await long({ onDismiss: () => {} });
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    fireEvent.click(view.getByTestId('run-detach'));
    expect([view.queryByTestId('run-starting') !== null, view.queryByTestId('run-detach')]).toEqual([true, null]);
    await act(async () => { refuse('no'); });
    await waitFor(() => expect(view.queryByTestId('run-starting')).toBeNull());
    expect(view.start()).toBeTruthy();
  });
});
