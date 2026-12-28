// @vitest-environment jsdom
/**
 * 276: THE MODEL OF AN OPEN CHAT IS A CONTROL, NOT A LABEL.
 *
 * Once a model had answered, the box gave no way to go on with another one. It does
 * now, also while an answer is being written: the change counts from the next message.
 * How many presses it takes and what the list shows is `model-two-presses.test.tsx`;
 * what happens when the change is refused is `model-change-answers.test.tsx`. Here:
 * what is sent, for tm8's own list, and who may send it.
 */
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { modelCatalog, modelName } from '../domain/model-catalog';
import { ChatHomeScreen } from './ChatHomeScreen';
import { lockedBecause, openAllModels, openModels, pickModel } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatHomePort, ChatModelOption, ChatThreadDetail } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const FIXTURE_CHAT = CHAT_HOME_FIXTURE_THREAD.summary.rootId;
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
  { model: 'claude-opus-4-1', label: 'Opus 4.1', provider: 'Anthropic', agentTool: 'claude-code' },
  { model: 'gpt-5.6-sol', label: 'GPT 5.6 Sol', provider: 'OpenAI', agentTool: 'codex' },
];

afterEach(() => { cleanup(); localStorage.clear(); });

/** Mount with the fixture chat already open. */
async function openChat(
  overrides: Partial<ChatHomePort> = {},
  models = MODELS,
  threads: readonly ChatThreadDetail[] = [CHAT_HOME_FIXTURE_THREAD],
) {
  const { port, controls } = createChatHomeFixturePort(threads);
  const view = render(<ChatHomeScreen port={{ ...port, ...overrides }} spaceId={SPACE_ID} models={models} routeThreadId={FIXTURE_CHAT} />);
  // "Open" means the served config has arrived.
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
  return { view, controls };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('changing the model of an open chat', () => {
  it('sends the change for the open chat, and the control shows the new model', async () => {
    const { view, controls } = await openChat();
    expect(lockedBecause(view)).toBeNull();
    pickModel(view, 'claude-opus-4-1');
    await waitFor(() => expect(controls.modelSwitches).toEqual([
      { chatId: FIXTURE_CHAT, model: 'claude-opus-4-1', reasoningEffort: null },
    ]));
    expect(view.getByTestId('tch-model').textContent).toContain('Opus 4.1');
  });

  it.each(['gpt-6.3-astra', 'gpt-6.2-sol', 'grok-4.7', 'gemini-4-hydrogen-medium', 'kimi-k3'])(
    'offers %s from tm8’s own list, by its name, with an effort that model has', async (model) => {
      const catalog = modelCatalog('local');
      const entry = catalog.find((row) => row.model === model)!;
      const { view, controls } = await openChat({}, [MODELS[0]!, ...catalog]);
      pickModel(view, model);
      await waitFor(() => expect(controls.modelSwitches).toEqual([
        { chatId: FIXTURE_CHAT, model, reasoningEffort: entry.efforts?.includes('high') ? 'high' : null },
      ]));
      expect(view.getByTestId('tch-model').textContent).toContain(modelName(model, entry.label));
    },
  );

  it('groups the whole list by maker, finds by maker and name, and picks from the keyboard', async () => {
    const { view, controls } = await openChat({}, [MODELS[0]!, ...modelCatalog('local')]);
    openAllModels(view);
    const all = view.getByTestId('tch-model-everything');
    expect(within(all).getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Anthropic', 'OpenAI']));
    const search = within(all).getByRole('combobox', { name: 'Find a model' });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'xAI 4.' } });
    const [first, second] = within(all).getAllByRole('option');
    expect(first!.textContent).toBe('Grok 4.7');
    expect(search.getAttribute('aria-activedescendant')).toBe(first!.id);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(search.getAttribute('aria-activedescendant')).toBe(second!.id);
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(controls.modelSwitches).toMatchObject([{ model: 'grok-4.7', reasoningEffort: 'high' }]));
    expect(view.queryByTestId('tch-model-everything')).toBeNull();
    expect(document.activeElement).toBe(view.getByTestId('tch-model'));

    openModels(view);
    fireEvent.keyDown(view.getByRole('slider', { name: 'Effort' }), { key: 'End' });
    await waitFor(() => expect(controls.modelSwitches[1]).toMatchObject({ model: 'grok-4.7', reasoningEffort: 'xhigh' }));
  });

  it('two models of one name are told apart without an identifier; one no tool here can run is passed over', async () => {
    const { view, controls } = await openChat({}, [
      ...MODELS,
      { model: 'private-a', label: 'House model', provider: 'Local', agentTool: 'unavailable' },
      { model: 'private-b', label: 'House model', provider: 'Local', agentTool: 'codex' },
    ]);
    openAllModels(view);
    const search = view.getByRole('combobox', { name: 'Find a model' });
    fireEvent.change(search, { target: { value: 'local' } });
    const [first, second] = view.getAllByRole('option');
    expect(first!.getAttribute('aria-disabled')).toBe('true');
    expect(first!.textContent).toContain('House model · Unavailable');
    expect(second!.textContent).toBe('House model · Codex');
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(controls.modelSwitches).toEqual([{ chatId: FIXTURE_CHAT, model: 'private-b', reasoningEffort: null }]));
  });

  it('shows the model chosen for the next message while the running answer keeps its own', async () => {
    const { port } = createChatHomeFixturePort();
    const readThread: ChatHomePort['readThread'] = async (id) => {
      const detail = await port.readThread(id);
      return { ...detail, summary: { ...detail.summary, config: { ...detail.summary.config,
        model: 'gpt-5.6-sol', modelLabel: 'GPT 5.6 Sol', configRevision: 8,
        runtime: { schemaVersion: 1, configRevision: 8, pendingForNextClaim: true,
          activeTurn: { turnId: FIXTURE_CHAT, configRevision: 7, generation: 2, model: 'claude-sonnet-4-5',
            provider: 'anthropic', agentTool: 'claude-code', reasoningEffort: 'high', status: 'running' },
          runtime: { generation: 2, phase: 'running', continuity: 'portable_verified', observedAt: null } },
      } } };
    };
    const view = render(<ChatHomeScreen port={{ ...port, readThread }} spaceId={SPACE_ID} models={MODELS} routeThreadId={FIXTURE_CHAT} />);
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('GPT 5.6 Sol'));
  });

  it('a port without the operation locks the control and says why', async () => {
    const { view } = await openChat({ setModel: undefined } as Partial<ChatHomePort>);
    expect(lockedBecause(view)).toBe('This server is too old to change a chat’s model. It needs an update. A new chat can start on any model.');
  });
});

/** A chat as THIS person is served it: `canSetModel` as given, ABSENT when undefined. */
function servedAs(canSetModel: boolean | undefined, base: ChatThreadDetail = CHAT_HOME_FIXTURE_THREAD): ChatThreadDetail {
  return {
    ...base,
    summary: { ...base.summary, config: { ...base.summary.config, ...(canSetModel === undefined ? {} : { canSetModel }) } },
  };
}

/**
 * 01a0f49e: only the person who started a chat may change its model, and the control
 * says so before anything is sent. The server answers that per person as one boolean
 * (`state.canSetModel`); the browser never compares ids itself: the id it holds is an
 * actor's, which never equals the configurer's identity.
 */
describe('who may change it', () => {
  const REASON = 'Only the person who started this chat can change its model. A new chat can start on any model.';

  it('not theirs: locked, with the reason, and nothing is sent', async () => {
    const { view, controls } = await openChat({}, MODELS, [servedAs(false)]);
    expect(lockedBecause(view)).toBe(REASON);
    fireEvent.click(view.getByTestId('tch-model'));
    await settled();
    expect(view.queryByRole('option')).toBeNull();
    expect(controls.modelSwitches).toEqual([]);
  });

  it('a lock that lands while the menu is open takes the rows away', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const { view, controls } = await openChat({
      readThread: async () => { await held; return structuredClone(servedAs(false)); },
    });
    openModels(view);
    expect(view.getAllByRole('option').length).toBeGreaterThan(0);
    release();
    await waitFor(() => expect(lockedBecause(view)).toBe(REASON));
    expect(view.queryByRole('option')).toBeNull();
    expect(view.getByTestId('tch-model-why').textContent).toContain(REASON);
    expect(controls.modelSwitches).toEqual([]);
  });

  it('theirs, and unknown (a server older than the field): the control works', async () => {
    for (const canSetModel of [true, undefined]) {
      const { view, controls } = await openChat({}, MODELS, [servedAs(canSetModel)]);
      expect(lockedBecause(view)).toBeNull();
      pickModel(view, 'claude-opus-4-1');
      await waitFor(() => expect(controls.modelSwitches).toHaveLength(1));
      cleanup();
    }
  });

  it('the lock is that one chat’s: their own next chat still changes, without a reload', async () => {
    const MINE = '019f0000-0000-7000-8000-0000000000a1' as EntityId;
    const mine = servedAs(true, {
      ...CHAT_HOME_FIXTURE_THREAD,
      summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, rootId: MINE, title: 'My own chat' },
    });
    const { view, controls } = await openChat({}, MODELS, [servedAs(false), mine]);
    expect(lockedBecause(view)).toBe(REASON);
    fireEvent.click(view.getByRole('button', { name: /My own chat/ }));
    await waitFor(() => expect(lockedBecause(view)).toBeNull());
    pickModel(view, 'claude-opus-4-1');
    await waitFor(() => expect(controls.modelSwitches).toEqual([{ chatId: MINE, model: 'claude-opus-4-1', reasoningEffort: null }]));
    fireEvent.click(view.getByRole('button', { name: /Plan the launch sequence/ }));
    await waitFor(() => expect(lockedBecause(view)).toBe(REASON));
  });
});
