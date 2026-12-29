// @vitest-environment jsdom
/**
 * THE MODEL CHANGES WITH TWO PRESSES, AND THE SHORT LIST KEEPS ITSELF.
 * The rule of the short list has a test of its own, `domain/model-short-list.test.ts`;
 * here it is what stands on the screen.
 */
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { ChatHomeScreen } from './ChatHomeScreen';
import { openAllModels } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatModelOption, ChatThreadDetail } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const CHAT = CHAT_HOME_FIXTURE_THREAD.summary.rootId;
const model = (id: string, label: string, provider: string, efforts?: ChatModelOption['efforts']): ChatModelOption =>
  ({ model: id, label, provider, agentTool: 'claude-code', ...(efforts ? { efforts } : {}) });
const MODELS: ChatModelOption[] = [
  model('claude-sonnet-4-5', 'Sonnet 4.5', 'Anthropic', ['low', 'medium', 'high']),
  model('claude-opus-4-1', 'Opus 4.1', 'Anthropic', ['low', 'medium', 'high']),
  model('oak-7', 'Oak 7', 'Oak'),
  model('oak-6', 'Oak 6', 'Oak'),
  model('elm-3', 'Elm 3', 'Elm'),
  model('elm-2', 'Elm 2', 'Elm'),
  model('ash-1', 'Ash 1', 'Ash'),
  model('fir-1', 'Fir 1', 'Fir'),
];

/** Every press a person makes, wherever it lands. */
let presses = 0;
const count = () => { presses += 1; };
beforeEach(() => { presses = 0; document.addEventListener('click', count, true); });
afterEach(() => { document.removeEventListener('click', count, true); cleanup(); localStorage.clear(); });

/** A chat this person started, on `modelId`, last used at `at`. */
const usedOn = (n: number, modelId: string, at: string): ChatThreadDetail => ({
  ...CHAT_HOME_FIXTURE_THREAD,
  summary: {
    ...CHAT_HOME_FIXTURE_THREAD.summary, rootId: `019f0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}` as EntityId,
    title: `Chat ${n}`, updatedAt: at, config: { ...CHAT_HOME_FIXTURE_THREAD.summary.config, model: modelId, canSetModel: true },
  },
});

async function openChat(models = MODELS, more: readonly ChatThreadDetail[] = []) {
  const { port, controls } = createChatHomeFixturePort([CHAT_HOME_FIXTURE_THREAD, ...more]);
  const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={models} routeThreadId={CHAT} />);
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
  presses = 0;
  return { view, controls, port };
}
const rows = (view: ReturnType<typeof render>) => within(view.getByTestId('tch-model-short')).getAllByRole('option').map((row) => row.textContent);

describe('two presses', () => {
  it('in an open chat: the control, then the model; the menu is gone and the server was asked once', async () => {
    const { view, controls } = await openChat();
    fireEvent.click(view.getByTestId('tch-model'));
    fireEvent.click(view.getByRole('option', { name: 'Oak 7' }));
    expect(presses).toBe(2);
    expect(view.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(controls.modelSwitches.map((change) => change.model)).toEqual(['oak-7']));
    expect(view.getByTestId('tch-model').textContent).toContain('Oak 7');
  });

  it('in a new chat: the same two presses, and the first message carries the pick', async () => {
    const { port, controls } = createChatHomeFixturePort([]);
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer" />);
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    presses = 0;
    fireEvent.click(view.getByTestId('tch-model'));
    fireEvent.click(view.getByRole('option', { name: 'Elm 3' }));
    expect(presses).toBe(2);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(controls.modelSwitches).toEqual([]);
    const field = view.getByLabelText('Message the chat agent');
    await waitFor(() => {
      fireEvent.change(field, { target: { value: 'Go.' } });
      expect(view.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false');
    });
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(controls.roots.map((chat) => chat.model)).toEqual(['elm-3']));
  });

  it('the model already in use: the menu closes and nothing is sent', async () => {
    const { view, controls } = await openChat();
    fireEvent.click(view.getByTestId('tch-model'));
    fireEvent.click(view.getByRole('option', { name: 'Sonnet 4.5', selected: true }));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(controls.modelSwitches).toEqual([]);
  });

  it('the effort is in the same menu, costs nobody a press, and does not close it', async () => {
    const { view, controls } = await openChat();
    fireEvent.click(view.getByTestId('tch-model'));
    fireEvent.click(view.getByTestId('tch-model-effort-low'));
    expect(view.getByTestId('tch-model-short')).toBeTruthy();
    await waitFor(() => expect(controls.modelSwitches).toMatchObject([{ model: 'claude-sonnet-4-5', reasoningEffort: 'low' }]));
    expect(view.getByTestId('tch-model-effort').textContent).toMatch(/Quick.*Thorough/);
  });

  it('from the keyboard: down opens, the arrows move, Enter picks, Escape leaves', async () => {
    const { view, controls } = await openChat();
    const control = view.getByTestId('tch-model');
    fireEvent.keyDown(control, { key: 'ArrowDown' });
    const list = view.getByTestId('tch-model-short');
    expect(document.activeElement).toBe(list);
    const second = within(list).getAllByRole('option')[1]!;
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list.getAttribute('aria-activedescendant')).toBe(second.id);
    const name = second.textContent!;
    fireEvent.keyDown(list, { key: 'Enter' });
    await waitFor(() => expect(controls.modelSwitches).toHaveLength(1));
    expect(control.textContent).toContain(name);

    fireEvent.keyDown(control, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
  });
});

describe('the short list on the screen', () => {
  it('has at most six rows and starts with the model in use', async () => {
    const { view } = await openChat();
    fireEvent.click(view.getByTestId('tch-model'));
    expect(rows(view).length).toBeLessThanOrEqual(6);
    expect(rows(view)[0]).toBe('Sonnet 4.5');
  });

  it('follows what this person used last', async () => {
    const { view } = await openChat(MODELS, [
      usedOn(1, 'fir-1', '2026-12-20T10:00:00.000Z'), usedOn(2, 'oak-6', '2026-12-27T10:00:00.000Z'),
    ]);
    fireEvent.click(view.getByTestId('tch-model'));
    // Newest first, right after the model in use.
    expect(rows(view).slice(0, 3)).toEqual(['Sonnet 4.5', 'Oak 6', 'Fir 1']);
  });

  it('keeps a place for the teammate’s default and says whose it is', async () => {
    const { port } = createChatHomeFixturePort([CHAT_HOME_FIXTURE_THREAD,
      ...['oak-7', 'oak-6', 'elm-3', 'elm-2', 'ash-1'].map((id, n) => usedOn(n, id, `2026-12-2${String(n)}T10:00:00.000Z`))]);
    const [forge, researcher] = await port.listTeammates(SPACE_ID);
    const view = render(
      <ChatHomeScreen port={{ ...port, listTeammates: async () => [{ ...forge!, model: 'fir-1' }, researcher!] }} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT} />,
    );
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    fireEvent.click(view.getByTestId('tch-model'));
    await waitFor(() => expect(rows(view)).toContain('Fir 1Forge’s default'));
    expect(rows(view)).toHaveLength(6);
  });

  it('a model added to tm8’s list stands under All models with no other change', async () => {
    const { view } = await openChat([...MODELS, model('yew-9', 'Yew 9', 'Yew')]);
    openAllModels(view);
    const all = view.getByTestId('tch-model-everything');
    expect(within(within(all).getByRole('group', { name: 'Yew' })).getByRole('option', { name: 'Yew 9' })).toBeTruthy();
    // Found by its name, its maker, and by who knows it, its identifier.
    for (const words of ['yew 9', 'Yew', 'yew-9']) {
      fireEvent.change(within(all).getByRole('combobox'), { target: { value: words } });
      expect(within(all).getAllByRole('option').map((row) => row.textContent)).toEqual(['Yew 9']);
    }
    fireEvent.change(within(all).getByRole('combobox'), { target: { value: 'birch' } });
    expect(within(all).getByRole('status').textContent).toBe('No model by that name.');
  });

  it('a maker without a login keeps its models in the full list, says why, and opens the door', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen
        port={{ ...port, makerLogins: async () => ({ deepseek: 'none' }) }}
        spaceId={SPACE_ID}
        models={[...MODELS, model('deepseek-v4-flash', 'DeepSeek V4 Flash', 'DeepSeek')]}
        routeThreadId={CHAT}
      />,
    );
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    openAllModels(view);
    const group = await view.findByRole('group', { name: 'DeepSeek. No login yet' });
    const row = within(group).getByRole('option', { name: 'DeepSeek V4 Flash' });
    fireEvent.click(row);
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(controls.modelSwitches).toEqual([]);
    fireEvent.click(within(group).getByRole('button', { name: 'Add a login' }));
    expect(window.location.hash).toMatch(/settings/);
  });
});

describe('names, never identifiers', () => {
  const read = () => [document.body.textContent ?? '', ...[...document.querySelectorAll('*')].flatMap((el) =>
    ['title', 'aria-label', 'aria-description', 'placeholder'].map((name) => el.getAttribute(name) ?? ''))].join('\n');

  it('no identifier and no "Meta Harness" in the chat, the menu and the whole list, tooltips included', async () => {
    const ids = [...MODELS.map((entry) => entry.model), 'claude-opus-9-9-20271001'];
    const { view } = await openChat([...MODELS, model('claude-opus-9-9-20271001', 'claude-opus-9-9-20271001', 'Anthropic')]);
    const clean = () => { for (const id of ids) expect(read()).not.toContain(id); expect(read()).not.toContain('Meta Harness'); };
    clean();
    fireEvent.click(view.getByTestId('tch-model'));
    clean();
    openAllModels(view);
    clean();
    // The real server hands an identifier over as the name of a model nobody named.
    expect(view.getByRole('option', { name: 'Claude Opus 9.9' })).toBeTruthy();
  });
});
