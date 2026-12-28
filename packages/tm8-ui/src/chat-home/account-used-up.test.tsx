// @vitest-environment jsdom
/**
 * AN ANSWER THAT STOPPED ON THE ACCOUNT, THE LOGIN OR A RESTART, on the screen.
 *
 * The cause is stored on the turn and arrives with the read after it. Until then the
 * chat says only that the answer stopped. It never reads a cause out of a sentence.
 */
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { untilWords } from './answers';
import { ChatHomeScreen } from './ChatHomeScreen';
import { pickModel } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import { stoppedAnswer } from './sample-cases';
import type { ChatHomePort, ChatModelOption, ChatStopKind, ChatThreadDetail, ChatTurn } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const CHAT = CHAT_HOME_FIXTURE_THREAD.summary.rootId;
const ASKED = '019f0000-0000-7000-8000-0000000000b1' as EntityId;
const ANSWER = '019f0000-0000-7000-8000-0000000000b2' as EntityId;
const TYPED = 'Check lane 2.';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
  { model: 'gpt-6.3-astra', label: 'GPT 6.3 Astra', provider: 'OpenAI', agentTool: 'codex' },
];
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

afterEach(() => { cleanup(); localStorage.clear(); });

type View = ReturnType<typeof render>;
const box = (view: View) => view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
const notice = (view: View) => view.queryByTestId('tch-account');
const answerOf = (view: View) => view.getByTestId('chat-turn-end');
const press = (within_: HTMLElement, name: string) => fireEvent.click(within(within_).getByRole('button', { name }));

const agent = CHAT_HOME_FIXTURE_THREAD.turns[1]!.author;
const question = (body = TYPED): ChatTurn => ({
  messageId: ASKED, role: 'user', author: CHAT_HOME_FIXTURE_THREAD.turns[0]!.author, createdAt: '2026-12-28T10:00:00.000Z', body, parts: [],
});
const stopped = (kind: ChatStopKind, endsAt: string | null = null): ChatTurn => ({
  messageId: ANSWER, role: 'assistant', author: agent, createdAt: '2026-12-28T10:00:06.000Z', ...stoppedAnswer(kind, endsAt),
});

/** A chat whose newest answer is already stopped when it is opened. */
const setCredentials: ChatHomePort['setCredentials'] = async (input) => input.credentialSelection;
async function openStopped(answer: ChatTurn, extra: { port?: Partial<ChatHomePort>; thread?: Partial<ChatThreadDetail['summary']>; later?: ChatTurn[] } = {}) {
  const thread: ChatThreadDetail = {
    ...CHAT_HOME_FIXTURE_THREAD,
    summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, ...extra.thread },
    turns: [...CHAT_HOME_FIXTURE_THREAD.turns, question(), answer, ...(extra.later ?? [])],
  };
  const { port, controls } = createChatHomeFixturePort([thread]);
  const view = render(<ChatHomeScreen port={{ ...port, setCredentials, ...extra.port }} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT} />);
  await waitFor(() => expect(view.getByText(TYPED)).toBeTruthy());
  return { view, controls };
}

/**
 * A message is sent, the agent starts, and the answer stops. `stop` is what the server
 * stores for it; the read after the frame brings it, unless `reads.fail` is set.
 */
async function sendAndStop(stop: ChatTurn) {
  const { port, controls } = createChatHomeFixturePort([CHAT_HOME_FIXTURE_THREAD]);
  /** The read after the answer: it can fail, and it can take its time. */
  const reads: { fail: boolean; held: Promise<void> | null } = { fail: false, held: null };
  let ended = false;
  const view = render(
    <ChatHomeScreen
      port={{
        ...port,
        setCredentials,
        async readThread(id) {
          if (ended && reads.held) await reads.held;
          if (ended && reads.fail) throw new Error('offline');
          const detail = await port.readThread(id);
          return ended ? { ...detail, turns: [...detail.turns.filter((turn) => turn.messageId !== ANSWER), stop] } : detail;
        },
      }}
      spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT}
    />,
  );
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
  fireEvent.change(box(view), { target: { value: TYPED } });
  fireEvent.click(view.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(controls.posts).toHaveLength(1));
  expect(box(view).value).toBe('');
  /** The live frames: what the agent did, then an error part that carries no cause. */
  const end = async (fail = false) => {
    reads.fail = fail;
    ended = true;
    let seq = 0;
    const emit = (part: Record<string, unknown>) => controls.emit({ type: 'chat.turn.delta', chatId: CHAT, messageId: ANSWER, seq: seq++, part: part as never });
    await act(async () => { emit({ kind: 'error', message: 'Claude reported a turn error' }); });
    return () => act(async () => { controls.emit({ type: 'chat.turn.done', chatId: CHAT, messageId: ANSWER, usage: {} }); });
  };
  return { view, controls, reads, end };
}

describe('the account is used up', () => {
  it('says so above the box, with the time and what helps; the provider’s words are one press away', async () => {
    const { view } = await openStopped(stopped('provider_limit', inHours(2)));
    const above = notice(view)!;
    expect(above.textContent).toMatch(/^This Anthropic account is used up until .*\d\d:\d\d\./);
    expect(within(above).getAllByRole('button').map((button) => button.textContent)).toEqual(['Use another login', 'Use another model', 'Wait']);
    // In the conversation: what happened then. The sentence of the provider is not the agent speaking.
    expect(answerOf(view).textContent).toContain('Stopped. The account was used up.');
    expect(view.container.textContent).not.toContain('hit your weekly limit');
    press(answerOf(view), 'Details');
    expect(answerOf(view).textContent).toContain('hit your weekly limit');
  });

  it('invents no time when the provider named none', async () => {
    const { view } = await openStopped(stopped('provider_limit'));
    expect(notice(view)!.textContent).toContain('This Anthropic account is used up.');
    expect(notice(view)!.textContent).toContain('Anthropic did not say until when.');
    expect(notice(view)!.textContent).not.toMatch(/\d/);
  });

  it('the message comes back into the empty box, and can be sent again on another model', async () => {
    const { view, controls, end } = await sendAndStop(stopped('provider_limit', inHours(2)));
    await (await end())();
    await waitFor(() => expect(box(view).value).toBe(TYPED));
    expect(notice(view)!.textContent).toContain('Your message is back in the box.');

    press(notice(view)!, 'Use another model');
    pickModel(view, 'gpt-6.3-astra');
    // The account of before is not this chat's any more: the notice goes, the words stay.
    await waitFor(() => expect(notice(view)).toBeNull());
    expect(box(view).value).toBe(TYPED);
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(controls.posts).toHaveLength(2));
    expect(controls.posts[1]!.body).toBe(TYPED);
  });

  it('never writes over what was typed since: the old message has its own press', async () => {
    const { view, reads, end } = await sendAndStop(stopped('provider_limit'));
    let arrive = () => {};
    reads.held = new Promise((resolve) => { arrive = resolve; });
    await (await end())();
    fireEvent.change(box(view), { target: { value: 'Something new' } });
    await act(async () => { arrive(); });
    await waitFor(() => expect(notice(view)).toBeTruthy());
    expect(box(view).value).toBe('Something new');
    expect(notice(view)!.textContent).not.toContain('back in the box');
    press(view.getByTestId('chat-unanswered'), 'Put it back in the box');
    expect(box(view).value).toBe(`Something new\n\n${TYPED}`);
  });

  it('stops saying that the message is in the box when somebody took it out', async () => {
    const { view, end } = await sendAndStop(stopped('provider_limit'));
    await (await end())();
    await waitFor(() => expect(box(view).value).toBe(TYPED));
    expect(notice(view)!.textContent).toContain('Your message is back in the box.');
    expect(view.getByTestId('chat-unanswered').textContent).toBe('Not answered');
    fireEvent.change(box(view), { target: { value: 'Something else' } });
    expect(notice(view)!.textContent).not.toContain('back in the box');
    expect(view.getByTestId('chat-unanswered').textContent).toBe('Not answeredPut it back in the box');
  });

  it('says that it stopped, and the cause only when it is known: never two causes', async () => {
    const { view, reads, end } = await sendAndStop(stopped('provider_limit', inHours(2)));
    let arrive = () => {};
    reads.held = new Promise((resolve) => { arrive = resolve; });
    await (await end())();
    await waitFor(() => expect(answerOf(view).textContent).toContain('This answer stopped.'));
    expect(notice(view)).toBeNull();
    await act(async () => { arrive(); });
    await waitFor(() => expect(answerOf(view).textContent).toContain('Stopped. The account was used up.'));
    expect(view.getAllByTestId('chat-turn-end')).toHaveLength(1);
    expect(answerOf(view).textContent).not.toContain('This answer stopped.');
    expect(notice(view)).toBeTruthy();
  });

  it('when the cause cannot be read it says that, and reads once more on a press', async () => {
    const { view, reads, end } = await sendAndStop(stopped('provider_limit', inHours(2)));
    await (await end(true))();
    await waitFor(() => expect(answerOf(view).textContent).toContain('tm8 could not read why.'));
    expect(notice(view)).toBeNull();
    reads.fail = false;
    press(answerOf(view), 'Try again');
    await waitFor(() => expect(notice(view)).toBeTruthy());
    expect(answerOf(view).textContent).not.toContain('could not read why');
  });

  it('goes when a later answer went well, and when the limit is over', async () => {
    const later: ChatTurn[] = [
      { ...question('And now?'), messageId: '019f0000-0000-7000-8000-0000000000b3' as EntityId },
      { ...stopped('restart'), messageId: '019f0000-0000-7000-8000-0000000000b4' as EntityId, body: 'Done.',
        parts: [{ seq: 0, kind: 'text', text: 'Done.' }, { seq: 1, kind: 'done', reason: 'success' }], stoppedBy: undefined, cameBackAt: undefined } as ChatTurn,
    ];
    const well = await openStopped(stopped('provider_limit', inHours(2)), { later });
    expect(notice(well.view)).toBeNull();
    cleanup();
    const over = await openStopped(stopped('provider_limit', inHours(-1)));
    expect(notice(over.view)).toBeNull();
    // What happened stays in the conversation.
    expect(answerOf(over.view).textContent).toContain('Stopped. The account was used up.');
  });

  it('a login that is used up too says so again, with its own time and whose it is', async () => {
    const later: ChatTurn[] = [
      { ...question('Again, on the login of the space.'), messageId: '019f0000-0000-7000-8000-0000000000b3' as EntityId },
      { ...stopped('provider_limit', inHours(60)), messageId: '019f0000-0000-7000-8000-0000000000b4' as EntityId },
    ];
    const { view } = await openStopped(stopped('provider_limit', inHours(2)), {
      later, thread: { config: { ...CHAT_HOME_FIXTURE_THREAD.summary.config, credentialSelection: { source: 'space' } } },
    });
    await waitFor(() => expect(notice(view)!.textContent).toContain(`This space’s Anthropic account is used up until ${untilWords(later[1]!.limitEndsAt!)}.`));
  });

  it('“Wait” makes one line of it, which opens again, also after a reload', async () => {
    const answer = stopped('provider_limit', inHours(2));
    const { view } = await openStopped(answer);
    press(notice(view)!, 'Wait');
    expect(notice(view)).toBeNull();
    expect(view.getByTestId('tch-account-waiting').textContent).toMatch(/^This Anthropic account is used up until/);
    cleanup();
    const again = await openStopped(answer);
    expect(notice(again.view)).toBeNull();
    press(again.view.getByTestId('tch-account-waiting'), 'Show the choices');
    expect(notice(again.view)).toBeTruthy();
  });

  it('holds nobody back: a message goes out all the same', async () => {
    const { view, controls } = await openStopped(stopped('provider_limit', inHours(2)));
    fireEvent.change(box(view), { target: { value: 'Try it anyway.' } });
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(controls.posts).toHaveLength(1));
  });

  it('in somebody else’s chat it says who can change it, and offers nothing that would be refused', async () => {
    const { view } = await openStopped(stopped('provider_limit', inHours(2)), { thread: {
      startedBy: { id: '019f0000-0000-7000-8000-0000000000aa', kind: 'member', displayName: 'Ada', avatar: null, isAgent: false },
      config: { ...CHAT_HOME_FIXTURE_THREAD.summary.config, canSetModel: false },
    } });
    expect(notice(view)!.textContent).toContain('Ada can use another login or another model here.');
    expect(within(notice(view)!).getAllByRole('button').map((button) => button.textContent)).toEqual(['Wait']);
  });
});

describe('the other causes', () => {
  it('a login that no longer works is not a limit', async () => {
    const { view } = await openStopped(stopped('login_failed'));
    expect(notice(view)!.textContent).toContain('The Anthropic login of this chat no longer works.');
    expect(notice(view)!.textContent).not.toContain('used up');
    expect(within(notice(view)!).getAllByRole('button').map((button) => button.textContent)).toEqual(['Add a login', 'Use another login', 'Use another model', 'Close']);
    expect(answerOf(view).textContent).toContain('Stopped. The login no longer worked.');
  });

  it('a restart of tm8: nothing above the box, and the message is back in it', async () => {
    const { view, end } = await sendAndStop(stopped('restart'));
    await (await end())();
    await waitFor(() => expect(answerOf(view).textContent).toContain('A restart of tm8 cut this answer before it began.'));
    expect(notice(view)).toBeNull();
    expect(box(view).value).toBe(TYPED);
  });

  it('nothing comes back when the agent had already done something: asking twice could do it twice', async () => {
    const cut = stopped('restart');
    const { view, end } = await sendAndStop({ ...cut, parts: [
      { seq: 0, kind: 'tool_call', toolCallId: 'b1', name: 'Bash', args: { command: 'bun run build', description: 'Build' }, state: 'completed' },
      { seq: 1, kind: 'tool_result', toolCallId: 'b1', content: 'built' },
      { seq: 2, kind: 'error', message: 'Lost runtime ownership' }, { seq: 3, kind: 'done', reason: 'error' },
    ] });
    await (await end())();
    await waitFor(() => expect(answerOf(view).textContent).toContain('may have taken effect. Tell it to go on.'));
    expect(box(view).value).toBe('');
    expect(view.queryByTestId('chat-unanswered')).toBeNull();
  });

  it('a failure without a stored cause claims no limit, whatever its words say', async () => {
    const { stoppedBy: _by, stoppedSaid: _said, ...bare } = stopped('provider_limit');
    const { view } = await openStopped(bare);
    expect(notice(view)).toBeNull();
    expect(answerOf(view).textContent).toContain('This answer stopped.');
    expect(answerOf(view).textContent).not.toMatch(/account|limit|login/);
  });
});
