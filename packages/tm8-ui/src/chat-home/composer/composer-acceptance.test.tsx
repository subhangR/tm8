// @vitest-environment jsdom
/**
 * THE BOX AND ITS MENUS, over the real `ChatHomeScreen` and the sample port, so a
 * test here fails when the wiring fails and not only when a widget does.
 */
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { ChatHomeScreen } from '../ChatHomeScreen';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from '../fixtures';
import type { ChatHomePort, ChatModelOption, ChatTeammateOption } from '../types';
import { pickModel } from './pick-model.test-support';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-5', label: 'Claude Sonnet 5', provider: 'anthropic', agentTool: 'claude-code', efforts: ['low', 'medium', 'high', 'max'] },
  { model: 'gpt-5.6-sol', label: 'OpenAI GPT 5.6', provider: 'openai', agentTool: 'codex', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { model: 'house-model', label: 'House model', provider: 'custom', agentTool: 'claude-code' },
];
const TEAMMATES: ChatTeammateOption[] = [
  { id: '019f0000-0000-7000-8000-00000000a001' as EntityId, label: 'Builder', mode: 'worker', permissionMode: null },
  { id: '019f0000-0000-7000-8000-00000000a002' as EntityId, label: 'Conductor', mode: 'coordinator', permissionMode: 'acceptEdits' },
  { id: '019f0000-0000-7000-8000-00000000a003' as EntityId, label: 'Fast Fixer', mode: 'worker', permissionMode: 'plan' },
];
const [BUILDER, CONDUCTOR] = TEAMMATES;

function portWith(overrides: Partial<ChatHomePort> = {}) {
  const { port, controls } = createChatHomeFixturePort();
  return { controls, port: { ...port, listTeammates: async () => TEAMMATES, ...overrides } as ChatHomePort };
}

type View = ReturnType<typeof render>;

async function openNewChat(port: ChatHomePort, extra: Partial<Parameters<typeof ChatHomeScreen>[0]> = {}) {
  const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} newMutationId={(p) => `${p}:t`} {...extra} />);
  await waitFor(() => expect(view.getByRole('button', { name: /new chat/i })).toBeTruthy());
  fireEvent.click(view.getByRole('button', { name: /new chat/i }));
  await waitFor(() => expect(view.getByTestId('tch-settings-runs-as').textContent).toBe('Builder'));
  return view;
}

const modeOf = (view: View) => view.getByTestId('tch-settings-role').getAttribute('data-mode');
/** What the control reads: "Builder talks it through". */
const says = (view: View) => `${view.queryByTestId('tch-settings-runs-as')?.textContent ?? ''} ${view.getByTestId('tch-settings-role').textContent}`.trim();
const openSettings = (view: View) => { if (!view.queryByTestId('tch-settings-worker')) fireEvent.click(view.getByTestId('tch-settings')); };

function pickWay(view: View, way: 'worker' | 'planner' | 'coordinator' | 'dispatcher') {
  openSettings(view);
  fireEvent.click(view.getByTestId(`tch-settings-${way}`));
}

/** The controls of the box, by accessible name, in the order they stand. */
const controlsOf = (view: View) =>
  [...view.container.querySelector('.tch-composer')!.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')!);

async function send(view: View, words: string) {
  fireEvent.change(view.getByLabelText('Message the chat agent'), { target: { value: words } });
  fireEvent.click(view.getByRole('button', { name: 'Send' }));
}

afterEach(() => { cleanup(); localStorage.clear(); });

describe('the one row under the field', () => {
  it('＋, who answers and how, the project … the model, Send; each says what stands there', async () => {
    const view = await openNewChat(portWith().port);
    expect(controlsOf(view)).toEqual([
      'Add to your message', 'This chat: Builder talks it through', 'Project: No project', 'Chat model: Claude Sonnet 5, Low', 'Send',
    ]);
  });

  it('Send is quiet until there is something to send', async () => {
    const view = await openNewChat(portWith().port);
    const button = view.getByRole('button', { name: 'Send' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.change(view.getByLabelText('Message the chat agent'), { target: { value: 'hi' } });
    expect(button.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('"This chat": what the agent is asked to do', () => {
  it('offers four ways, each with what it may do, and each over its server mode', async () => {
    const view = await openNewChat(portWith().port);
    openSettings(view);
    const ways = within(view.getByRole('radiogroup', { name: 'What should Builder do?' })).getAllByRole('radio');
    expect(ways.map((way) => [way.querySelector('.tch-choice__name')!.textContent, way.querySelector('.tch-choice__hint')!.textContent])).toEqual([
      ['Talk it through', 'Answers. May change things without asking.'],
      ['Make a plan', 'Writes a plan. Changes nothing else.'],
      ['Do the work', 'Changes files and entries without asking.'],
      ['Split the work', 'Starts agents without asking, and follows them.'],
    ]);
    for (const [way, mode, words] of [
      ['worker', 'build', 'Builder does the work'], ['planner', 'plan', 'Builder only plans'],
      ['coordinator', 'ask', 'Builder talks it through'],
    ] as const) {
      pickWay(view, way);
      expect(modeOf(view)).toBe(mode);
      expect(says(view)).toBe(words);
    }
  });

  /* The row "Permissions" offered three levels and was never sent to the server: every
     chat works without asking, and only a plan is held back. The options of the other
     ways (web search, target, depth, checkout …) were never sent either. */
  it('promises nothing the server does not keep: no permission row, no options that go nowhere', async () => {
    const view = await openNewChat(portWith().port);
    openSettings(view);
    expect(view.queryByTestId('tch-settings-permission')).toBeNull();
    expect(view.queryByText(/permission/i)).toBeNull();
    expect(view.queryByTestId('tch-mode-options-webSearch')).toBeNull();
  });

  it('a row opens its list, the keyboard moves in it, and Escape closes the list alone', async () => {
    const view = await openNewChat(portWith().port);
    openSettings(view);
    const row = view.getByTestId('tch-credentials');
    expect(row.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.keyDown(row, { key: 'Enter' });
    const list = view.getByTestId('tch-credentials-menu');
    expect(within(list).getAllByRole('menuitemradio').map((choice) => choice.querySelector('.tch-choice__name')!.textContent))
      .toEqual(['Automatic', 'Mine', 'This space’s', 'This server’s']);
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toContain('Mine');
    fireEvent.click(view.getByTestId('tch-credentials-member'));
    expect(view.queryByTestId('tch-credentials-menu')).toBeNull();
    expect(view.getByTestId('tch-credentials-value').textContent).toBe('Mine');
    fireEvent.click(row);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByTestId('tch-credentials-menu')).toBeNull();
    expect(view.getByTestId('tch-settings-menu')).toBeTruthy();
  });

  it('/build on an empty field chooses the way of working instead of being sent', async () => {
    const { port, controls } = portWith();
    const view = await openNewChat(port);
    const field = view.getByLabelText('Message the chat agent');
    fireEvent.change(field, { target: { value: '/build' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(modeOf(view)).toBe('build');
    expect(says(view)).toBe('Builder does the work');
    expect((field as HTMLTextAreaElement).value).toBe('');
    expect(controls.roots).toHaveLength(0);
  });
});

describe('the effort, in the model’s menu', () => {
  it('has a stop for every level of this model, and says nothing for a model nobody measured', async () => {
    const view = await openNewChat(portWith().port);
    fireEvent.click(view.getByTestId('tch-model'));
    const effort = view.getByTestId('tch-model-effort');
    expect(within(effort).getAllByRole('button').map((stop) => stop.getAttribute('aria-label'))).toEqual(['Low', 'Medium', 'High', 'Max']);
    fireEvent.click(view.getByTestId('tch-model-effort-max'));
    expect(view.getByTestId('tch-model').textContent).toContain('Max');
    expect(view.getByTestId('tch-model-effort-now').textContent).toBe('Max');
    const knob = within(effort).getByRole('slider', { name: 'Effort' });
    fireEvent.keyDown(knob, { key: 'ArrowLeft' });
    expect(knob.getAttribute('aria-valuetext')).toBe('High');
    pickModel(view, 'house-model');
    fireEvent.click(view.getByTestId('tch-model'));
    expect(view.queryByTestId('tch-model-effort')).toBeNull();
  });
});

describe('the agents a "Split the work" chat may start', () => {
  it('takes any model, shows what the agent is told, and sends it with the first message', async () => {
    const { port, controls } = portWith();
    const view = await openNewChat(port);
    pickWay(view, 'dispatcher');
    expect(modeOf(view)).toBe('orchestrate');
    const crew = await view.findByTestId('tch-crew');
    // Until somebody is set, the agent chooses, and nothing is sent.
    expect(crew.textContent).toContain('Nobody is set: Conductor chooses who does what.');
    expect(view.queryByTestId('tch-crew-brief')).toBeNull();

    fireEvent.click(within(crew).getByTestId('tch-crew-add'));
    fireEvent.click(within(crew).getByTestId('tch-crew-add'));
    expect(within(crew).getAllByRole('listitem')).toHaveLength(2);
    pickModel(view, 'gpt-5.6-sol', 'tch-crew-w2-model');
    expect(view.getByTestId('tch-crew-w2-model').textContent).toContain('GPT 5.6');
    fireEvent.click(view.getByTestId('tch-crew-w2-model'));
    fireEvent.click(view.getByTestId('tch-crew-w2-model-effort-xhigh'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    // How they are started stands here, beside the agents, because only here it is told to anybody.
    fireEvent.click(view.getByTestId('tch-crew-autonomy'));
    fireEvent.click(view.getByTestId('tch-crew-autonomy-auto-dispatch'));
    fireEvent.click(view.getByTestId('tch-crew-parallelism'));
    fireEvent.click(view.getByTestId('tch-crew-parallelism-6'));
    fireEvent.click(view.getByTestId('tch-crew-may'));
    fireEvent.click(view.getByTestId('tch-crew-may-auto'));

    const brief = view.getByTestId('tch-crew-brief');
    expect(brief.querySelector('summary')!.textContent).toBe('What Conductor is told with your first message');
    expect(brief.textContent).toContain('model gpt-5.6-sol via codex');

    await send(view, 'Ship the release.');
    await waitFor(() => expect(controls.roots).toHaveLength(1));
    const { body, mode } = controls.roots[0]!;
    expect(mode).toBe('orchestrate');
    expect(body).toMatch(/^Ship the release\.\n/);
    for (const told of ['Crew for this thread', 'effort xhigh', 'autonomy auto-dispatch', 'parallelism 6', 'thread ceiling Auto', 'accessMode acceptEdits']) {
      expect(body).toContain(told);
    }
    // In the conversation the person reads their own words; what the agent was told is folded under them.
    await waitFor(() => expect(view.getByTestId('chat-user-body').textContent?.trim()).toBe('Ship the release.'));
  });
});

describe('who can help a "Talk it through" chat', () => {
  const openHelpers = (view: View) => { openSettings(view); fireEvent.click(view.getByTestId('tch-settings-helpers')); };
  const value = (view: View) => { openSettings(view); return view.getByTestId('tch-settings-helpers-value').textContent; };

  it('stands in that way of working alone, and says who chooses while nobody is picked', async () => {
    const view = await openNewChat(portWith().port);
    expect(value(view)).toBe('Builder chooses');
    pickWay(view, 'worker');
    openSettings(view);
    expect(view.queryByTestId('tch-settings-helpers')).toBeNull();
    pickWay(view, 'planner');
    openSettings(view);
    expect(view.queryByTestId('tch-settings-helpers')).toBeNull();
  });

  it('teammates and agents without one are picked with a model and an effort, and go with the message as a field', async () => {
    const { port, controls } = portWith({
      listTeammates: async () => TEAMMATES.map((t) => (t.id === CONDUCTOR!.id ? { ...t, model: 'claude-sonnet-5' } : t)),
    });
    const view = await openNewChat(port);
    openHelpers(view);
    const picker = view.getByTestId('tch-team-picker');
    const picked = () => within(picker).queryByRole('list', { name: 'Who can help' });
    expect(picked()).toBeNull();

    fireEvent.click(view.getByTestId(`tch-team-${CONDUCTOR!.id}`));
    expect(picked()!.textContent).toContain('Conductor');
    // Its own model, at Medium, until somebody says otherwise.
    expect((view.getByTestId(`tch-team-${CONDUCTOR!.id}-model`) as HTMLSelectElement).value).toBe('claude-sonnet-5');
    expect((view.getByTestId(`tch-team-${CONDUCTOR!.id}-effort`) as HTMLSelectElement).value).toBe('medium');
    fireEvent.change(view.getByTestId(`tch-team-${CONDUCTOR!.id}-effort`), { target: { value: 'high' } });
    fireEvent.click(view.getByTestId('tch-team-add-model'));
    fireEvent.change(view.getByTestId('tch-team-added-0-effort'), { target: { value: 'low' } });

    // Picked and taken out again.
    fireEvent.click(view.getByTestId(`tch-team-${BUILDER!.id}`));
    fireEvent.click(view.getByRole('button', { name: 'Remove Builder' }));
    expect(view.getByRole('button', { name: 'Add Builder' })).toBeTruthy();
    fireEvent.click(view.getByTestId('tch-settings-back'));
    expect(value(view)).toBe('Conductor and 1 more');

    await send(view, 'Plan the release.');
    await waitFor(() => expect(controls.roots).toHaveLength(1));
    // The body is the person's words only; the helpers ride as a turn field (328).
    expect(controls.roots[0]!.body).toBe('Plan the release.');
    expect(controls.roots[0]!.team).toEqual({ members: [
      { name: 'Worker', model: 'Claude Sonnet 5', effort: 'medium' },
      { name: 'Worker', model: 'Claude Sonnet 5', effort: 'low' },
      { name: 'Conductor', teammateId: CONDUCTOR!.id, model: 'Claude Sonnet 5', effort: 'high' },
    ] });
  });

  it('with nobody picked nothing is sent about it', async () => {
    const { port, controls } = portWith();
    const view = await openNewChat(port);
    await send(view, 'Hello.');
    await waitFor(() => expect(controls.roots).toHaveLength(1));
    expect(controls.roots[0]!.body).toBe('Hello.');
    expect(controls.roots[0]).not.toHaveProperty('team');
  });

  it('an open chat sends them with each message, and a pick outlives a reload', async () => {
    const { port, controls } = portWith();
    const open = async (mode: string) => {
      const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT_HOME_FIXTURE_THREAD.summary.rootId} />);
      await waitFor(() => expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe(mode));
      return view;
    };
    const first = await open('plan');
    pickWay(first, 'coordinator');
    openHelpers(first);
    fireEvent.click(first.getByTestId(`tch-team-${BUILDER!.id}`));
    first.unmount();
    // The way this chat works is remembered with it, and so are its helpers.
    const view = await open('ask');
    expect(value(view)).toBe('Builder');
    await send(view, 'Next step.');
    await waitFor(() => expect(controls.posts).toHaveLength(1));
    expect(controls.posts[0]!.body).toBe('Next step.');
    expect(controls.posts[0]!.team?.members.map((m) => m.name)).toEqual(['Worker', 'Builder']);
  });
});
