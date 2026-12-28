// @vitest-environment jsdom
/**
 * WHAT THE CHAT DOES WHEN A CHANGE OF THE MODEL IS REFUSED, LOST OR LATE.
 *
 * In every case the control goes back to the model that is stored, the answer
 * stands above the box in words, what was typed stays in the box, and no
 * identifier and none of the server's own sentences is read before a press on
 * "Details".
 */
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabError, type CommandErrorCode, type EntityId } from '@tm8/contract';
import { ChatHomeScreen } from './ChatHomeScreen';
import { lockedBecause, pickModel } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatHomePort, ChatModelOption, ChatSetModelResult, ChatThreadDetail } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const CHAT = CHAT_HOME_FIXTURE_THREAD.summary.rootId;
const OTHER = '019f0000-0000-7000-8000-0000000000a1' as EntityId;
const TYPED = 'Check lane 2.';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
  { model: 'claude-opus-4-1', label: 'Opus 4.1', provider: 'Anthropic', agentTool: 'claude-code' },
  { model: 'deepseek-v4', label: 'DeepSeek V4', provider: 'DeepSeek', agentTool: 'claude-code' },
];
const ADA = { id: '019f0000-0000-7000-8000-0000000000aa', kind: 'member' as const, displayName: 'Ada', avatar: null, isAgent: false };
const other: ChatThreadDetail = {
  ...CHAT_HOME_FIXTURE_THREAD,
  summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, rootId: OTHER, title: 'The other chat' },
};
const refuse = (code: CommandErrorCode, message: string, details?: Record<string, unknown>) =>
  async (): Promise<never> => { throw new CollabError(code, message, details ? { details } : undefined); };

afterEach(() => { cleanup(); localStorage.clear(); });

type View = ReturnType<typeof render>;

async function openChat(overrides: Partial<ChatHomePort> = {}, first: ChatThreadDetail = CHAT_HOME_FIXTURE_THREAD) {
  const { port, controls } = createChatHomeFixturePort([first, other]);
  const view = render(<ChatHomeScreen port={{ ...port, ...overrides }} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT} />);
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
  fireEvent.change(box(view), { target: { value: TYPED } });
  return { view, controls };
}
const box = (view: View) => view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
const answer = (view: View) => view.findByRole('alert');
const model = (view: View) => view.getByTestId('tch-model').textContent;

/** The three promises that hold for every answer. */
async function answered(view: View, says: string[], doors: string[]) {
  const notice = await answer(view);
  for (const words of says) expect(notice.textContent).toContain(words);
  const buttons = within(notice).getAllByRole('button').map((button) => button.textContent);
  expect(buttons).toEqual(expect.arrayContaining(doors));
  expect(model(view)).toContain('Sonnet 4.5');
  expect(box(view).value).toBe(TYPED);
  expect(notice.textContent).not.toMatch(/claude-|deepseek-v4|node\b|identity|sqlstate/);
  return notice;
}

describe('a change that is refused', () => {
  it('no login: says whose, what the chat still uses, and leads to the logins', async () => {
    const { view } = await openChat({ setModel: refuse('conflict', 'Connect your DeepSeek key in Settings → Agent logins.') });
    pickModel(view, 'deepseek-v4');
    const notice = await answered(view, ['The model did not change.', 'DeepSeek has no login here.', 'This chat still uses Sonnet 4.5.'], ['Add a login', 'Use another model', 'Close']);

    // The server's own sentence is one press away.
    expect(notice.textContent).not.toContain('Agent logins');
    fireEvent.click(within(notice).getByRole('button', { name: 'Details' }));
    expect(notice.textContent).toContain('Connect your DeepSeek key in Settings → Agent logins.');

    fireEvent.click(within(notice).getByRole('button', { name: 'Use another model' }));
    expect(view.getByTestId('tch-model-short')).toBeTruthy();
    fireEvent.click(within(notice).getByRole('button', { name: 'Add a login' }));
    expect(window.location.hash).toMatch(/settings/);
    fireEvent.click(within(notice).getByRole('button', { name: 'Close' }));
    expect(view.queryByRole('alert')).toBeNull();
    expect(box(view).value).toBe(TYPED);
  });

  it.each<[string, CommandErrorCode, Record<string, unknown> | undefined, string]>([
    ['the space does not allow the login', 'forbidden', { provider: 'anthropic' }, 'This space does not allow that login for Anthropic.'],
    ['too many changes', 'rate_limited', undefined, 'Too many changes at once.'],
    ['a model this server does not have', 'invalid_input', undefined, 'This server does not offer Opus 4.1.'],
    ['no part of the server that runs chats', 'upstream_unavailable', { httpStatus: 503 }, 'This server cannot do it right now.'],
    ['a code nobody knows here', 'internal' as CommandErrorCode, undefined, 'tm8 does not know why.'],
  ])('%s', async (_case, code, details, says) => {
    const { view } = await openChat({ setModel: refuse(code, 'unsupported chat model: claude-opus-4-1 on this node', details) });
    pickModel(view, 'claude-opus-4-1');
    await answered(view, ['The model did not change.', says], ['Close']);
    expect(lockedBecause(view)).toBeNull();
  });

  it('the next change that goes through takes the answer away', async () => {
    let refused = 0;
    const { view } = await openChat({
      setModel: async (input): Promise<ChatSetModelResult> => {
        if (input.model === 'deepseek-v4') { refused += 1; throw new CollabError('conflict', 'no login'); }
        return { model: input.model, provider: 'anthropic' };
      },
    });
    pickModel(view, 'deepseek-v4');
    await answer(view);
    pickModel(view, 'claude-opus-4-1');
    await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    expect(model(view)).toContain('Opus 4.1');
    expect(refused).toBe(1);
  });
});

describe('somebody else’s chat', () => {
  const theirs: ChatThreadDetail = {
    ...CHAT_HOME_FIXTURE_THREAD,
    summary: {
      ...CHAT_HOME_FIXTURE_THREAD.summary, startedBy: ADA,
      config: { ...CHAT_HOME_FIXTURE_THREAD.summary.config, canSetModel: false },
    },
  };

  it('is locked before anything is sent, stays reachable, and says who can', async () => {
    const setModel = vi.fn();
    const { view } = await openChat({ setModel }, theirs);
    await waitFor(() => expect(lockedBecause(view)).toBe('Only Ada can change the model here. Ada started this chat. A new chat can start on any model.'));
    // Reachable: a press opens the reason, not the list.
    expect(view.getByTestId('tch-model').hasAttribute('disabled')).toBe(false);
    fireEvent.click(view.getByTestId('tch-model'));
    expect(view.getByTestId('tch-model-why').textContent).toContain('Only Ada can change the model here.');
    expect(view.queryByTestId('tch-model-short')).toBeNull();
    expect(setModel).not.toHaveBeenCalled();
    expect(box(view).value).toBe(TYPED);
  });

  it('offers a new chat on a page that holds this one chat alone, where that page can open one', async () => {
    const { port } = createChatHomeFixturePort([theirs, other]);
    const onNewChat = vi.fn();
    const page = (more: { onNewChat?: () => void }) => (
      <ChatHomeScreen port={{ ...port, setModel: vi.fn() }} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT} soloConversation {...more} />
    );
    const view = render(page({}));
    await waitFor(() => expect(lockedBecause(view)).toContain('A new chat can start on any model.'));
    fireEvent.click(view.getByTestId('tch-model'));
    // A page that cannot: the words say the way on, and no button leads nowhere.
    expect(within(view.getByTestId('tch-model-why')).queryByRole('button')).toBeNull();

    view.rerender(page({ onNewChat }));
    fireEvent.click(within(view.getByTestId('tch-model-why')).getByRole('button', { name: 'Start a new chat' }));
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it('found out by the press on an older server: the same lock, for this chat alone', async () => {
    const { view } = await openChat({
      setModel: refuse('not_found', 'chat not found for this identity', { sqlstate: 'P0002', httpStatus: 404 }),
      readChatFacts: async () => ({ exists: true, config: { model: 'claude-sonnet-4-5' } }),
    });
    pickModel(view, 'claude-opus-4-1');
    await answered(view, ['can change', 'This chat still uses Sonnet 4.5.'], ['Close']);
    expect(lockedBecause(view)).toContain('Only the person who started this chat');

    fireEvent.click(view.getByRole('button', { name: /The other chat/ }));
    await waitFor(() => expect(lockedBecause(view)).toBeNull());
  });
});

describe('a server without the operation', () => {
  it('locks once, for every chat of the window, and says that it is the server', async () => {
    const setModel = vi.fn(refuse('not_found', 'no operation bound to POST /v2/chats/x/model', { httpStatus: 404 }));
    // Such a server does not say who may change a chat either.
    const { view } = await openChat({ setModel, readChatFacts: async () => ({ exists: true, config: { model: 'claude-sonnet-4-5' } }) });
    pickModel(view, 'claude-opus-4-1');
    await answered(view, ['This server is too old to change a chat’s model.', 'It needs an update.', 'This chat still uses Sonnet 4.5.'], ['Close']);
    expect(lockedBecause(view)).toContain('too old');

    fireEvent.click(view.getByRole('button', { name: /The other chat/ }));
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    expect(lockedBecause(view)).toContain('too old');
    expect(setModel).toHaveBeenCalledTimes(1);
  });
});

describe('"not found" is asked about, not guessed', () => {
  it('a chat that was deleted meanwhile is called deleted, and locks no other chat', async () => {
    // The handler's own check (server/src/chat/handlers.ts, readDesired) answers
    // this from code, so it carries no `sqlstate`: exactly like a missing route.
    const { view } = await openChat({
      setModel: refuse('not_found', 'chat not found for this identity', { httpStatus: 404 }),
      readChatFacts: async () => ({ exists: false }),
    });
    pickModel(view, 'claude-opus-4-1');
    await answered(view, ['This chat was deleted.', 'What you wrote is still in the box.'], ['Close']);

    fireEvent.click(view.getByRole('button', { name: /The other chat/ }));
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    expect(lockedBecause(view)).toBeNull();
  });

  it('a chat that the server calls this person’s own is neither locked nor the fault of an old server', async () => {
    const setModel = vi.fn(refuse('not_found', 'not found', { httpStatus: 404 }));
    const noteChangesMissing = vi.fn();
    const { view } = await openChat({
      setModel, noteChangesMissing,
      readChatFacts: async () => ({ exists: true, config: { model: 'claude-sonnet-4-5', canSetModel: true } }),
    });
    pickModel(view, 'claude-opus-4-1');
    const plain = ['The model did not change.', 'This chat still uses Sonnet 4.5.'];
    const notice = await answered(view, plain, ['Try again', 'Close']);
    expect(notice.textContent).not.toContain('too old');
    expect(lockedBecause(view)).toBeNull();

    // Refused once more: the same answer, still no lock, here or in another chat.
    fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(setModel).toHaveBeenCalledTimes(2));
    await answered(view, plain, ['Try again', 'Close']);
    expect(lockedBecause(view)).toBeNull();
    expect(noteChangesMissing).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: /The other chat/ }));
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
    expect(lockedBecause(view)).toBeNull();
  });
});

describe('a change that is still being saved', () => {
  it('the control says so and stays in use; the second pick is sent when the first has settled', async () => {
    const settle: (() => void)[] = [];
    const setModel = vi.fn((input: { model: string }) => new Promise<ChatSetModelResult>((resolve) => {
      settle.push(() => resolve({ model: input.model, provider: 'anthropic' }));
    }));
    const { view } = await openChat({ setModel });
    pickModel(view, 'claude-opus-4-1');
    // At once, before the server answered.
    expect(model(view)).toContain('Opus 4.1');
    expect(model(view)).toContain('Saving');
    pickModel(view, 'deepseek-v4');
    expect(model(view)).toContain('DeepSeek V4');
    expect(setModel).toHaveBeenCalledTimes(1);

    settle[0]!();
    await waitFor(() => expect(setModel).toHaveBeenCalledTimes(2));
    // The first answer does not pull the control back to the first pick.
    expect(model(view)).toContain('DeepSeek V4');
    settle[1]!();
    await waitFor(() => expect(model(view)).not.toContain('Saving'));
    expect(model(view)).toContain('DeepSeek V4');
    expect(setModel.mock.calls.map(([input]) => input.model)).toEqual(['claude-opus-4-1', 'deepseek-v4']);
    expect(box(view).value).toBe(TYPED);
  });

  it('a message sent meanwhile waits for the change, and says so', async () => {
    let settle!: () => void;
    const { view, controls } = await openChat({
      setModel: (input) => new Promise((resolve) => { settle = () => resolve({ model: input.model, provider: 'anthropic' }); }),
    });
    pickModel(view, 'claude-opus-4-1');
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    expect(view.getByTestId('tch-note').textContent).toBe('Your message goes out as soon as the change is saved.');
    expect(controls.posts).toHaveLength(0);
    expect(box(view).value).toBe(TYPED);
    settle();
    await waitFor(() => expect(controls.posts).toHaveLength(1));
    expect(controls.posts[0]!.body).toBe(TYPED);
  });
});

describe('no answer', () => {
  const silent = refuse('upstream_unavailable', 'the tm8 node did not answer within 15000ms');

  it('the chat is read again; when nothing was stored, the control goes back and Try again sends it once more', async () => {
    const setModel = vi.fn<NonNullable<ChatHomePort['setModel']>>(silent);
    const { view } = await openChat({ setModel, readChatFacts: async () => ({ exists: true, config: { model: 'claude-sonnet-4-5' } }) });
    pickModel(view, 'claude-opus-4-1');
    const notice = await answered(view, ['The model did not change.', 'tm8 did not answer.', 'This chat still uses Sonnet 4.5.'], ['Try again']);
    setModel.mockResolvedValueOnce({ model: 'claude-opus-4-1', provider: 'anthropic' });
    fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(model(view)).toContain('Opus 4.1'));
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('when it was stored after all, the control shows it and nothing is reported', async () => {
    const { view } = await openChat({ setModel: silent, readChatFacts: async () => ({ exists: true, config: { model: 'claude-opus-4-1' } }) });
    pickModel(view, 'claude-opus-4-1');
    await waitFor(() => expect(model(view)).not.toContain('Saving'));
    expect(model(view)).toContain('Opus 4.1');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('when the second question is not answered either, it does not claim to know', async () => {
    const { view } = await openChat({ setModel: silent, readChatFacts: silent });
    pickModel(view, 'claude-opus-4-1');
    const notice = await answer(view);
    expect(notice.textContent).toContain('The new model is not confirmed.');
    expect(notice.textContent).toContain('It is not known which model this chat has now.');
    expect(box(view).value).toBe(TYPED);
  });
});

describe('changed somewhere else', () => {
  it('says so, and reads the chat again', async () => {
    const readThread = vi.fn();
    const { port } = createChatHomeFixturePort([CHAT_HOME_FIXTURE_THREAD, other]);
    const { view } = await openChat({
      setModel: refuse('version_conflict', 'chat configuration revision conflict', { sqlstate: '40001' }),
      readThread: async (id) => { readThread(id); return port.readThread(id); },
    });
    const before = readThread.mock.calls.length;
    pickModel(view, 'claude-opus-4-1');
    await answered(view, ['This chat has just been changed somewhere else.', 'In another window or on another device. Look at the model and pick again.'], ['Use another model']);
    await waitFor(() => expect(readThread.mock.calls.length).toBeGreaterThan(before));
  });
});

describe('a change while an answer is being written', () => {
  it('goes through, and one line says from when it counts', async () => {
    const { view, controls } = await openChat({}, {
      ...CHAT_HOME_FIXTURE_THREAD,
      summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, state: 'streaming' },
    });
    await view.findByTestId('tch-send-working');
    pickModel(view, 'claude-opus-4-1');
    await waitFor(() => expect(controls.modelSwitches).toHaveLength(1));
    await waitFor(() => expect(view.getByTestId('tch-note').textContent).toBe('Applies from the next message'));
    expect(model(view)).toContain('Opus 4.1');
  });
});
