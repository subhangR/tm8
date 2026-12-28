// @vitest-environment jsdom
/**
 * JEV CHOOSES WHAT AN AGENT GETS TO READ. One press asks, what it chose is ticked and says why, one press takes all of it
 * back, and what a person changed stays theirs. It never holds a start, and what it answers while one is on its way waits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import type { CredentialsServiceKeysStatusView, ExecutionSpawnInput, LaunchDefaultsResult, LaunchSuggestResult } from '@tm8/contract';
import { answer, answeringPort, failedGroup, item, MEMORIES, okGroup, pendingPort } from '../jev/test-support';
import type { LoadLaunchDefaults } from '../launch-selection';
import { navStore } from '../stores/navStore';
import { LAUNCH_DEFAULTS, LAUNCH_REFERENCE_CANDIDATES } from '../views/launch-fixtures';
import { DETACH_AFTER_MS } from './LaunchComposerPopup';
import { renderPopup } from './launch-test-kit';

const { navigate: really } = navStore.getState();
const navigate = vi.fn();
beforeEach(() => { localStorage.clear(); navStore.setState({ navigate }); });
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); navStore.setState({ navigate: really }); });

/* Two memories that the teammate does not bring along, and one that Jev finds of no use. */
const JEV_MEMORIES = okGroup({ ...MEMORIES, items: [item('mem-a', 'memory', 2.8, true), item('mem-b', 'memory', 1.9, true), item('mem-c', 'memory', 0.3, false)] });
const RANKS = okGroup({
  items: [item('tm-scout', 'team_member', 2.7, true, ['space'], 'scout'), item('tm-forge', 'team_member', 1.8, true, ['space'], 'forge')], noFit: false, floor: 1.5,
});

type View = ReturnType<typeof renderPopup>;
const press = (view: View, id: string) => act(async () => { fireEvent.click(view.getByTestId(id)); });
const ticked = (view: View, id: string) => view.getByTestId(`run-reads-${id}`).getAttribute('aria-checked');
const says = (view: View, id: string) => view.getByTestId(`run-reads-${id}`).querySelector('.nsx-opt__means')?.textContent;
const mate = (view: View) => view.getByTestId('nsx-team').textContent;
const takeMate = (view: View, name: string) => {
  fireEvent.click(view.getByTestId('nsx-team'));
  fireEvent.click(within(view.getByTestId('nsx-team-menu')).getByText(name));
};

function setup(groups: Partial<LaunchSuggestResult['groups']> = {}, over: Parameters<typeof renderPopup>[0] = {}) {
  const port = answeringPort({ teammates: RANKS, memories: JEV_MEMORIES, ...groups });
  const view = renderPopup({ jev: port, ...over });
  const ask = async () => {
    await view.reads();
    await press(view, 'run-jev');
    await view.findByTestId('run-jev-done');
  };
  return { view, port, ask };
}

describe('asking it', () => {
  const keys = (nodeFallback: boolean) => async (): Promise<CredentialsServiceKeysStatusView> => ({
    store: 'present', keys: [{ provider: 'typesafe', connected: false, keyHint: null, updatedAt: null, nodeFallback }],
  });

  it('is not possible without a way to it, or without a key, and says which. A key is one press away', async () => {
    const none = renderPopup();
    await none.reads();
    expect([none.getByTestId('run-jev-box').textContent, none.queryByTestId('run-jev')]).toEqual(['Jev cannot be asked from here.', null]);
    none.unmount();
    const { view, port } = setup({}, { jevKeyStatus: keys(false) });
    await view.reads();
    await waitFor(() => expect(view.getByTestId('run-jev-box').textContent).toContain('Jev can choose what helps, once it has a TypeSafe key.'));
    fireEvent.click(view.getByTestId('run-jev-key'));
    expect([view.onDismiss.mock.calls.length, port.inputs.length, navigate.mock.calls]).toEqual([1, 0, [[{ view: 'settings', section: 'credentials' }]]]);
  });

  it('is possible with the key of this server', async () => {
    const { view } = setup({}, { jevKeyStatus: keys(true) });
    await view.reads();
    await act(async () => {});
    expect(view.getByTestId('run-jev').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('is one press. What it chose is ticked, says so, and goes along; the teammate it found fits is taken; and it says what that cost', async () => {
    const { view, port, ask } = setup();
    await ask();
    expect(port.inputs).toHaveLength(1);
    expect([ticked(view, 'mem-a'), ticked(view, 'mem-b'), says(view, 'mem-a')]).toEqual(['true', 'true', 'memory, Jev chose it']);
    expect(view.getByTestId('run-jev-done').textContent).toMatch(/^Jev chose \d+.*, and picked scout\. That took 1\.1 s and cost \$0\.00021\./);
    expect(mate(view)).toBe('scout');
    const input = await view.spawn();
    expect([input.selection?.memoryIds, input.teamMemberId, Boolean(input.jevRunId)]).toEqual([['ent-mem-tokens', 'mem-a', 'mem-b'], 'tm-scout', true]);
  });

  it('nobody asked: nothing of it goes along', async () => {
    const { view, port } = setup();
    await view.ready();
    expect([(await view.spawn()).jevRunId, port.inputs.length]).toEqual([undefined, 0]);
  });

  it('a part it gave no answer for says why, and is asked for again alone', async () => {
    const { view, port, ask } = setup({ skills: failedGroup('timeout') });
    await ask();
    expect(view.getByTestId('run-jev-retry-skills').textContent).toBe('No answer for the skills (timeout). Try again');
    await press(view, 'run-jev-retry-skills');
    expect(port.inputs.map(({ groups }) => groups.length)).toEqual([5, 1]);
  });
});

describe('what a person decides stays decided', () => {
  it('a teammate that was chosen by hand stays, and the one that Jev would take stands first in that menu', async () => {
    const { view } = setup();
    await view.ready();
    takeMate(view, 'forge');
    await view.reads();
    await press(view, 'run-jev');
    await view.findByTestId('run-jev-done');
    expect(mate(view)).toBe('forge');
    fireEvent.click(view.getByTestId('nsx-team'));
    expect(within(view.getByTestId('nsx-team-menu')).getAllByRole('menuitemradio')[0]!.textContent).toContain('scoutJev would take them.');
    fireEvent.click(view.getByTestId('run-jev-teammate'));
    expect(mate(view)).toBe('scout');
  });

  it('another model waits for a press', async () => {
    // Its teammate is forge, who is there already.
    const forge = okGroup({ items: [item('tm-forge', 'team_member', 2.7, true, ['space'], 'forge')], noFit: false, floor: 1.5 });
    const { view, ask } = setup({ teammates: forge, model: okGroup({ tier: 'deep', model: 'claude-opus-5', agentTool: 'claude-code', effort: 'max', need: 2.4, workKind: 'design', reasons: ['It crosses several packages.'] }) });
    await ask();
    expect(view.getByTestId('nsx-model').textContent).toContain('Sonnet 5');
    expect(view.getByTestId('run-jev-done').textContent).toContain('It would take Claude Opus 5');
    expect(view.getByTestId('run-jev-done').textContent).toContain('It crosses several packages.');
    fireEvent.click(view.getByTestId('run-jev-model'));
    expect(await view.spawn()).toMatchObject({ model: 'claude-opus-5', reasoningEffort: 'max' });
  });

  it('what was ticked away of it stays in the list, one press from coming back', async () => {
    const { view, ask } = setup();
    await ask();
    await press(view, 'run-reads-mem-a');
    expect([ticked(view, 'mem-a'), says(view, 'mem-a')]).toEqual(['false', 'memory, Jev chose it']);
    await press(view, 'run-reads-mem-a');
    expect([...((await view.spawn()).selection?.memoryIds ?? [])].sort()).toEqual(['ent-mem-tokens', 'mem-a', 'mem-b']);
  });

  it('so does what it left out, and it says why', async () => {
    const { view, ask } = setup({ memories: okGroup({ ...MEMORIES, items: [item('ent-mem-tokens', 'memory', 0.3, false, ['teammate'])] }) });
    await ask();
    await waitFor(() => expect(ticked(view, 'ent-mem-tokens')).toBe('false'));
    expect(says(view, 'ent-mem-tokens')).toMatch(/^memory, Jev left it out: ./);
    await press(view, 'run-reads-ent-mem-tokens');
    expect([ticked(view, 'ent-mem-tokens'), says(view, 'ent-mem-tokens')]).toEqual(['true', 'memory, the teammate’s']);
  });

  it('one press takes back all that it did, and nothing that a person added', async () => {
    const { view, ask } = setup();
    await ask();
    view.find('graphify');
    await press(view, 'run-reads-sk-extra');
    await press(view, 'run-jev-undo');
    expect(mate(view)).toBe('forge');
    const { selection } = await view.spawn();
    expect([selection?.memoryIds ?? ['ent-mem-tokens'], selection?.skillIds]).toEqual([['ent-mem-tokens'], expect.arrayContaining(['sk-extra'])]);
  });

  it('another teammate takes it back too, because it chose for the first; it is not asked again by itself', async () => {
    const { view, port, ask } = setup();
    await ask();
    takeMate(view, 'forge');
    await view.reads();
    expect(view.getByTestId('run-jev-box').textContent).toContain('Jev had chosen for another teammate, so that was taken back.');
    await waitFor(() => expect(view.queryByTestId('run-reads-mem-a')).toBeNull());
    expect(port.inputs).toHaveLength(1);
    expect((await view.spawn()).selection).toBeUndefined();
  });
});

describe('it never holds a start', () => {
  const started = () => {
    let refuse!: (error: unknown) => void;
    const onSpawn = vi.fn((_input: ExecutionSpawnInput) => new Promise<void>((_, no) => { refuse = no; }));
    return { onSpawn, refuse: (message: string, code = 'invalid_input') => act(async () => { refuse(Object.assign(new Error(message), { code })); }) };
  };
  const asking = async (over: Parameters<typeof renderPopup>[0]) => {
    const port = pendingPort();
    const view = renderPopup({ jev: port, ...over });
    await view.reads();
    await press(view, 'run-jev');
    const answers = () => act(async () => { port.calls[0]!.resolve(answer(port.calls[0]!.input, { teammates: RANKS, memories: JEV_MEMORIES })); });
    return { view, port, answers };
  };

  it('an answer that comes while the agent starts waits; a start that was refused shows it, and nobody has to ask again', async () => {
    const it = started();
    const { view, port, answers } = await asking({ onSpawn: it.onSpawn });
    expect([view.getByTestId('run-jev').textContent, view.held()]).toEqual(['Jev is looking…', null]);
    await press(view, 'nsx-send');
    expect(it.onSpawn.mock.calls[0]![0].selectionReasons?.memories).toBe('jev-pending');
    await answers();
    expect(view.getByTestId('run-starting')).toBeTruthy();
    await it.refuse('The branch is gone.');
    await view.reads();
    await waitFor(() => expect(ticked(view, 'mem-a')).toBe('true'));
    expect(port.calls).toHaveLength(1);
  });

  it('nor when the card was closed meanwhile', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const it = started();
    const onDetachedRefusal = vi.fn();
    const { view, answers } = await asking({ onSpawn: it.onSpawn, onDetachedRefusal });
    await press(view, 'nsx-send');
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    await press(view, 'run-detach');
    await answers();
    await it.refuse('The branch is gone.');
    expect(onDetachedRefusal).toHaveBeenCalledWith('The branch is gone.');
    // This host kept the card, so the answer is on it.
    await view.reads();
    await waitFor(() => expect(ticked(view, 'mem-a')).toBe('true'));
  });

  it('and it goes on after a start that got no answer in time', async () => {
    const it = started();
    const { view, answers } = await asking({ onSpawn: it.onSpawn, sessionsSince: async () => [{ id: 's-1', title: 'Wire the launch flow' }] });
    await press(view, 'nsx-send');
    await answers();
    await it.refuse('the node did not answer within 30s', 'upstream_unavailable');
    await view.reads();
    await waitFor(() => expect(ticked(view, 'mem-a')).toBe('true'));
  });
});

describe('what it gets could not be confirmed', () => {
  it('nothing starts on a guess after a change; one press asks again, and the change stays', async () => {
    const reads: Array<{ resolve(result: LaunchDefaultsResult): void; reject(error: unknown): void }> = [];
    const read = vi.fn(() => new Promise<LaunchDefaultsResult>((resolve, reject) => { reads.push({ resolve, reject }); }));
    const load: LoadLaunchDefaults = Object.assign(read, { peek: () => LAUNCH_DEFAULTS });
    const view = renderPopup({ selection: { load, candidates: { references: [...LAUNCH_REFERENCE_CANDIDATES] } } });
    await view.reads();
    await press(view, 'run-reads-ent-doc-spec');
    await act(async () => { reads.shift()!.reject(new Error('503')); });
    expect(view.held()).not.toBeNull();
    await press(view, 'launch-defaults-retry');
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => { reads.shift()!.resolve(LAUNCH_DEFAULTS); });
    await waitFor(() => expect(view.held()).toBeNull());
    expect(view.queryByTestId('launch-defaults-retry')).toBeNull();
    await view.reads();
    expect(ticked(view, 'ent-doc-spec')).toBe('false');
  });
});
