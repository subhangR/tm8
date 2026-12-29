// @vitest-environment jsdom
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { ChatHomeScreen } from './ChatHomeScreen';
import { McpProvider } from '../mcp/context';
import type { McpPort } from '../mcp/port';
import { pickModel } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatContextFrame, ChatHomePort, ChatModelOption, ChatThreadDetail, ChatTurn } from './types';

/* "The fixture thread has opened" = its first turn is in the transcript. Not
   its title: the title is on screen twice from the first frame (the row, and
   the header, which names the thread being opened — D26). */
const OPENED_FIXTURE_TURN = 'Plan the launch sequence and check what is already blocked.';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const MODELS: ChatModelOption[] = [
  {
    model: 'claude-sonnet-4-5',
    label: 'Sonnet 4.5',
    provider: 'Anthropic',
    agentTool: 'claude-code',
  },
  {
    model: 'gpt-5.6-sol',
    label: 'GPT 5.6 Sol',
    provider: 'OpenAI',
    agentTool: 'codex',
  },
];

function placeholderTurn(): ChatTurn {
  return {
    messageId: '019f0000-0000-7000-8000-000000000099' as EntityId,
    role: 'assistant',
    author: CHAT_HOME_FIXTURE_THREAD.turns[1]!.author,
    createdAt: '2026-08-13T08:19:30.000Z',
    // Written by the server onto the message body when the turn is claimed.
    body: 'Agent turn in progress.',
    parts: [],
  };
}

/**
 * The fixture port models the user's post and stops there. The server does one
 * more thing the suppression rule turns on: it writes the placeholder when it
 * CLAIMS the turn, which is strictly AFTER that post. `claimed` is what the
 * claim adds — pass `[]` for the window where the post has landed and the
 * claim has not.
 */
function claimingPort(thread: ChatThreadDetail, claimed: readonly ChatTurn[]): ChatHomePort {
  const { port: base } = createChatHomeFixturePort([thread]);
  let posted = false;
  return {
    ...base,
    async postTurn(input) {
      const result = await base.postTurn(input);
      posted = true;
      return result;
    },
    async readThread(rootId) {
      const detail = await base.readThread(rootId);
      return posted ? { ...detail, turns: [...detail.turns, ...claimed] } : detail;
    },
  };
}

async function sendInto(port: ChatHomePort) {
  const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
  await waitFor(() => expect(view.getByText(OPENED_FIXTURE_TURN)).toBeTruthy());
  fireEvent.change(view.getByLabelText('Message the chat agent'), {
    target: { value: 'Keep going.' },
  });
  fireEvent.click(view.getByRole('button', { name: /send/i }));
  await waitFor(() => expect(view.getByTestId('tch-send-working')).toBeTruthy());
  return view;
}

describe('Chat Home', () => {
  it.each(['claude-sonnet-4-5', 'gpt-5.6-sol'])('offers the connectors of the space whichever tool runs the model (%s)', async (model) => {
    const { port } = createChatHomeFixturePort();
    const connectors = { catalog: async () => ({ canRegister: true, canAttach: true, defaults: [], attachedServerIds: [], servers: [{
      id: 'docs', title: 'Docs', version: 1, description: '', transport: 'http', url: 'https://docs.example/mcp', auth: 'none',
      approved: true, enabled: true, canManage: true, canAttach: true, accounts: [],
    }] }), catalogEntries: async () => [] } as unknown as McpPort;
    const view = render(<McpProvider port={connectors}><ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} /></McpProvider>);
    fireEvent.click(await view.findByRole('button', { name: /new chat/i }));
    pickModel(view, model);
    fireEvent.click(view.getByTestId('tch-add'));
    fireEvent.click(view.getByTestId('tch-add-connectors'));
    expect((await view.findByTestId('tch-connectors')).textContent).toContain('Docs');
  });

  it('does not offer connectors where the server has none', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
    fireEvent.click(await view.findByRole('button', { name: /new chat/i }));
    fireEvent.click(view.getByTestId('tch-add'));
    expect(view.queryByTestId('tch-add-connectors')).toBeNull();
  });

  it('reads the connectors of a chat twice when it opens: for what may hold Send, and for how many are on', async () => {
    const { port } = createChatHomeFixturePort();
    const catalog = vi.fn(async (..._scope: Parameters<McpPort['catalog']>) => ({ canRegister: true, canAttach: true, defaults: [], attachedServerIds: [], servers: [] }));
    const connectors = { catalog, chatSelections: async () => null, setChatSelections: async () => null } as unknown as McpPort;
    const view = render(<McpProvider port={connectors}><ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} /></McpProvider>);
    await view.findByText(OPENED_FIXTURE_TURN);
    const teammate = CHAT_HOME_FIXTURE_THREAD.summary.config.teammateId;
    await waitFor(() => expect(catalog.mock.calls.filter((scope) => scope[1] === teammate)).toHaveLength(2));
    // Every read is of something: none is made only to learn whether the server has connectors at all.
    const reads = catalog.mock.calls.map((scope) => JSON.stringify(scope));
    expect(Math.max(...reads.map((one) => reads.filter((other) => other === one).length))).toBe(2);
  });
  /**
   * THE PANEL IS THE NAVIGATION (revision 14). The surface is two panes and
   * the left one is the only conversation selector — a working-set tab strip
   * above the right pane existed briefly and was removed, because two
   * selectors for one selection is the redundancy this surface keeps shedding.
   * So the click that moves the right pane has to be a PANEL row, and this is
   * the case that says so. It needs two threads; the shared fixture ships one,
   * which is why nothing pinned this before.
   */
  it('opens a panel row in the right pane, leaving the panel itself whole', async () => {
    const second = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    second.summary.rootId = '019f0000-0000-7000-8000-0000000000aa' as EntityId;
    second.summary.title = 'Retire the flaky migration';
    // OLDER than the shipped fixture, so `listThreads` (most-recent-first)
    // puts it second and cold start does NOT auto-open it — otherwise the
    // click below would assert nothing.
    second.summary.updatedAt = '2026-08-11T08:20:00.000Z';

    const { port } = createChatHomeFixturePort([CHAT_HOME_FIXTURE_THREAD, second]);
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    const titles = () =>
      [...view.container.querySelectorAll('.tch-thread__title')].map((n) => n.textContent);
    await waitFor(() => expect(titles()).toHaveLength(2));
    const before = titles();
    // Cold start opened the most recent, so the pane starts on the OTHER one.
    // (Waited for, not read straight off: the list and the thread detail are
    // two reads, and the head still says "New conversation" until the second
    // one lands.)
    await waitFor(() =>
      expect(view.container.querySelector('.tch-title strong')?.textContent)
        .toBe('Plan the launch sequence'),
    );

    fireEvent.click(view.getByRole('button', { name: /Retire the flaky migration/ }));

    await waitFor(() =>
      expect(view.container.querySelector('.tch-title strong')?.textContent)
        .toBe('Retire the flaky migration'),
    );
    // The inventory does not reorder, filter or shrink when you read one of
    // its rows — selecting is not consuming.
    expect(titles()).toEqual(before);
  });

  describe('the context number on the conversation header', () => {
    const reading = {
      usedTokens: 48_210,
      capacityTokens: 200_000,
      cacheReadTokens: 45_000,
      requestInputTokens: 48_210,
      model: 'claude-sonnet-4-5',
      observedAt: '2026-08-13T08:20:00.000Z',
      source: 'claude_request_usage' as const,
      capacitySource: 'provider' as const,
      unavailableReason: null,
    };

    function contextPort(
      summary: Partial<ChatThreadDetail['summary']>,
    ): { port: ChatHomePort; emit: (frame: ChatContextFrame) => void } {
      const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
      Object.assign(thread.summary, summary);
      const { port: base } = createChatHomeFixturePort([thread]);
      const listeners = new Set<(frame: ChatContextFrame) => void>();
      return {
        port: {
          ...base,
          subscribeContext(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
        emit: (frame) => listeners.forEach((listener) => listener(frame)),
      };
    }

    const chip = (view: ReturnType<typeof render>) =>
      view.container.querySelector('.tch-conversation__head [data-testid="chat-context"] button');

    it('shows a stopped chat\'s stored reading as last known', async () => {
      const { port } = contextPort({ runtimeState: 'stopped', context: reading });
      const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
      await waitFor(() => expect(chip(view)).not.toBeNull());
      expect(chip(view)?.textContent).toMatch(/^~48k · 24%/);
      expect(chip(view)?.getAttribute('aria-label')).toContain('Last known: Context 48,210 tokens of 200,000');
      fireEvent.click(chip(view)!);
      expect(view.getByRole('group', { name: 'Context details' }).textContent).toContain(
        'last known — the agent rests and goes on with the next message',
      );
    });

    it('replaces the stored reading with a live frame, which is current', async () => {
      const { port, emit } = contextPort({ runtimeState: 'cold', context: reading });
      const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
      await waitFor(() => expect(chip(view)?.textContent).toMatch(/^~48k/));
      act(() =>
        emit({
          type: 'chat.context',
          chatId: CHAT_HOME_FIXTURE_THREAD.summary.rootId,
          context: { ...reading, usedTokens: 96_000, requestInputTokens: 96_000 },
        }),
      );
      expect(chip(view)?.textContent).toMatch(/^96k · 48%/);
      // A frame for another chat never draws on this header.
      act(() =>
        emit({
          type: 'chat.context',
          chatId: '019f0000-0000-7000-8000-0000000000ff' as EntityId,
          context: { ...reading, usedTokens: 1_000 },
        }),
      );
      expect(chip(view)?.textContent).toMatch(/^96k/);
    });

    it('draws nothing for a chat that has never been measured', async () => {
      const { port } = contextPort({ runtimeState: 'cold', context: null });
      const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
      await waitFor(() =>
        expect(view.container.querySelector('.tch-title strong')?.textContent).toBe('Plan the launch sequence'),
      );
      expect(chip(view)).toBeNull();
    });
  });

  it('renders a thread, the entities its calls touched, and actual usage', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    // The tool call itself draws nothing; only its ledger line, and the usage.
    await waitFor(() => expect(view.getAllByTestId('chat-ledger-reads')).toHaveLength(1));
    /* Exact sentence, minus the line's aria-hidden expansion caret (S3b). */
    const readLine = view.getByTestId('chat-ledger-reads').cloneNode(true) as HTMLElement;
    readLine.querySelectorAll('[aria-hidden]').forEach((el) => el.remove());
    expect(readLine.textContent).toBe('Read 1 task');
    expect(view.queryByTestId('chat-tool-card')).toBeNull();
    // What it used is one press away. Each count under its own name: "1,018 tokens"
    // would claim a total nobody has (Claude bills a cached prefix as cache read).
    const usage = view.getByTestId('chat-usage-card');
    expect(usage.textContent).toBe('Usage');
    fireEvent.click(within(usage).getByRole('button', { name: 'Usage' }));
    expect(usage.textContent).toContain('$0.0073');
    expect(usage.textContent).toContain('Tokens read842');
    expect(usage.textContent).toContain('Tokens written176');
    // A configured thread still SAYS what it runs as, and the three picks have
    // now split into ONE pinned fact and TWO live ones.
    //
    // TEAMMATE stays pinned: a chat is born as one teammate's and there is no
    // door that reassigns it.
    //
    // MODEL is editable (276) — sticky on the chat row, applied by
    // `ensureRuntime` closing the live child and resuming the same native
    // session on the new model at the next claimed turn. Enabled here because
    // this port HAS `setModel`; a port without one locks it again, which
    // `model-switch.test.tsx` covers along with the switch itself.
    //
    // MODE is editable too, and an earlier revision of this comment had the
    // reason wrong: it said the mode "reaches the child as argv the
    // orchestrator does not revisit". It does not. The launched system prompt
    // is mode-INDEPENDENT and carries a guide to all six modes, every turn
    // names its own mode in a `[mode: x]` line, and no mode narrows the tool
    // surface (`toolPermission` returns 'allow' for all of them). So a mode
    // change is a field on the next POST and costs the running child nothing —
    // no relaunch, no operation, no row to write. `mode-switch.test.tsx` covers
    // the carrying.
    expect(view.queryByLabelText('Chat teammate')).toBeNull();
    expect((view.getByTestId('tch-settings') as HTMLButtonElement).disabled).toBe(false);
    expect(view.getByTestId('tch-model').getAttribute('aria-disabled')).toBeNull();
    expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe('plan');
    // The pinned state is the disabled triggers themselves — the foot carries
    // controls, not copy (user ruling 2026-08-18).
    expect(view.queryByText('pinned for this thread')).toBeNull();
  });

  it('creates the chat and its opening turn in ONE call', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen
        port={port}
        spaceId={SPACE_ID}
        models={MODELS}
        newMutationId={(prefix) => `${prefix}:test`}
      />,
    );

    await waitFor(() => expect(view.getByRole('button', { name: /new chat/i })).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /new chat/i }));
    await waitFor(() => expect(view.getByTestId('tch-model')).toBeTruthy());

    // A model of either tool can be picked, and picked away from again.
    pickModel(view, 'gpt-5.6-sol');
    expect(view.getByTestId('tch-model').textContent).toContain('GPT 5.6');
    pickModel(view, 'claude-sonnet-4-5');
    fireEvent.click(view.getByTestId('tch-settings'));
    fireEvent.click(view.getByTestId('tch-settings-worker'));
    fireEvent.change(view.getByLabelText('Message the chat agent'), {
      target: { value: 'Audit the release blockers.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));

    // ONE call, carrying the body AND the configuration. Before 176 this was
    // two — a message, then a binding row keyed to it — and the composer's
    // `configuring` phase named the window in between, in which a message
    // existed that was not yet a chat. There is no such window now, and no
    // `anchorId`: a chat anchors its own transcript, so bare Home names no
    // subject rather than borrowing the seeded default channel's identity.
    await waitFor(() => expect(controls.roots).toHaveLength(1));
    expect(controls.roots[0]).toMatchObject({
      spaceId: SPACE_ID,
      body: 'Audit the release blockers.',
      model: 'claude-sonnet-4-5',
      mode: 'build',
      clientMutationId: 'chat-start:test',
    });
    expect(controls.roots[0]).not.toHaveProperty('aboutId');
    expect(controls.posts).toHaveLength(0);
    expect(view.getByTestId('tch-send-working')).toBeTruthy();
  });

  it('still reaches Explain through `/explain` and persists it in the chat configuration', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen
        port={port}
        spaceId={SPACE_ID}
        models={MODELS}
        newMutationId={(prefix) => `${prefix}:explain-test`}
      />,
    );

    await waitFor(() => expect(view.getByRole('button', { name: /new chat/i })).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /new chat/i }));
    /* "This chat" offers four ways of working; the server's finer modes stay reachable by slash. */
    const box = await waitFor(() => view.getByLabelText('Message the chat agent'));
    fireEvent.change(box, { target: { value: '/explain' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    // The trigger states the selection without being opened.
    expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe('explain');
    expect(view.getByTestId('tch-settings-role').textContent).toBe('talks it through');
    fireEvent.change(view.getByLabelText('Message the chat agent'), {
      target: { value: 'Explain the request flow with a diagram.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));

    await waitFor(() => expect(controls.roots).toHaveLength(1));
    expect(controls.roots[0]).toMatchObject({ mode: 'explain' });
    // The pick that STARTED the thread became its default mode, and the chip
    // stays live afterwards: the thread's default is not a lock, it is just what
    // a turn runs under when nobody redirects that turn.
    await waitFor(() => {
      expect((view.getByTestId('tch-settings') as HTMLButtonElement).disabled).toBe(false);
    });
    expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe('explain');
    expect(view.queryByText('pinned for this thread')).toBeNull();
  });

  it('appends a streamed part by seq and settles on done', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
    await waitFor(() => expect(view.getByText(OPENED_FIXTURE_TURN)).toBeTruthy());
    const rootId = controls.roots[0]?.aboutId ?? '019f0000-0000-7000-8000-000000000010';
    const messageId = '019f0000-0000-7000-8000-000000000077' as EntityId;

    act(() => {
      controls.emit({
        type: 'chat.turn.delta',
        chatId: rootId as EntityId,
        messageId,
        seq: 0,
        part: { kind: 'text', text: 'Live result arrived.' },
      });
    });
    await waitFor(() => expect(view.getByText('Live result arrived.')).toBeTruthy());
    expect(view.getByTestId('tch-send-working')).toBeTruthy();

    act(() => {
      controls.emit({
        type: 'chat.turn.done',
        chatId: rootId as EntityId,
        messageId,
        usage: {},
      });
    });
    await waitFor(() => expect(view.queryByTestId('tch-send-working')).toBeNull());
    expect(view.getAllByTestId('chat-usage-card')).toHaveLength(1);
  });

  it('keeps new chat visibly unavailable when the config op is absent', async () => {
    const fixture = createChatHomeFixturePort();
    const port: ChatHomePort = {
      ...fixture.port,
      startThread: {
        ...fixture.port.startThread,
        unavailableReason: 'This node does not expose chat thread configuration yet.',
      },
    };
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
    await waitFor(() => expect(view.getByRole('button', { name: /new chat/i })).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /new chat/i }));
    expect(view.getByText(/does not expose chat thread configuration/i)).toBeTruthy();
    expect(view.getByRole('button', { name: /send/i }).getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps an interrupted thread continuable with its persisted partial turn and usage', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen
        port={port}
        spaceId={SPACE_ID}
        models={MODELS}
        newMutationId={(prefix) => `${prefix}:interrupt-test`}
      />,
    );
    await waitFor(() => expect(view.getByText(OPENED_FIXTURE_TURN)).toBeTruthy());

    fireEvent.change(view.getByLabelText('Message the chat agent'), {
      target: { value: 'Read the current context.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(view.getByTestId('tch-send-working')).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /stop/i }));

    await waitFor(() => expect(view.getByText('Stopped before it was finished.')).toBeTruthy());
    // No separate "Turn stopped · continuable" line above the composer; the
    // phase label above is the one statement of it.
    expect(view.queryByText(/this thread is continuable/i)).toBeNull();
    expect((view.getByLabelText('Message the chat agent') as HTMLTextAreaElement).disabled).toBe(false);
    expect(controls.interrupts).toEqual(['019f0000-0000-7000-8000-000000000010']);
    expect(view.getByText('I found the current context before the turn was stopped.')).toBeTruthy();
    expect(view.getAllByTestId('chat-usage-card')).toHaveLength(2);
    const usage = view.getAllByTestId('chat-usage-card')[1]!;
    fireEvent.click(within(usage).getByRole('button', { name: 'Usage' }));
    expect(usage.textContent).toContain('$0.0012');

    const stopped = await port.readThread(controls.interrupts[0]!);
    const interruptedTurn = stopped.turns.at(-1)!;
    expect(stopped.summary.state).toBe('stopped-continuable');
    expect(interruptedTurn.parts.at(-2)).toMatchObject({ kind: 'tool_result', isError: true });
    expect(interruptedTurn.parts.at(-1)).toMatchObject({ kind: 'done' });

    act(() => {
      controls.emit({
        type: 'chat.turn.done',
        chatId: stopped.summary.rootId,
        messageId: interruptedTurn.messageId,
        usage: {},
      });
    });
    expect(view.getByText('Stopped before it was finished.')).toBeTruthy();

    fireEvent.change(view.getByLabelText('Message the chat agent'), {
      target: { value: 'Continue from the persisted result.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(controls.posts).toHaveLength(2));
    expect(controls.posts[1]).toMatchObject({
      chatId: stopped.summary.rootId,
      body: 'Continue from the persisted result.',
    });
    expect(view.getByTestId('tch-send-working')).toBeTruthy();
  });

  /**
   * The server writes the assistant message body TWICE: a placeholder when the
   * turn is claimed, then the final answer when it completes. Both are the
   * durable projection of the parts for feeds and notifications — the
   * transcript renders the parts, so printing the body here draws the answer
   * twice on every re-read and a redundant "Agent turn in progress." bubble
   * over the thinking pulse. The fixture used to model an assistant body as
   * `''`, which is why no test could see either.
   */
  it('never prints an assistant body the parts already say', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    await waitFor(() => expect(view.getAllByTestId('chat-ledger-reads')).toHaveLength(1));
    expect(
      view.getAllByText(/I mapped the work into three dependency-safe lanes/, {
        selector: '.tch-transcript *',
      }),
    ).toHaveLength(1);
  });

  it('shows the pulse alone while a claimed turn has produced nothing yet', async () => {
    const view = await sendInto(claimingPort(CHAT_HOME_FIXTURE_THREAD, [placeholderTurn()]));

    await waitFor(() => expect(view.getByTestId('chat-thinking')).toBeTruthy());
    expect(view.queryByText('Agent turn in progress.')).toBeNull();
  });

  /**
   * The composer stays open while a turn streams, so a later message can sit
   * AFTER the claimed placeholder. Keying the suppression to the last row put
   * it on the wrong turn and printed the placeholder again — the reported bug,
   * one ordering to the left.
   */
  it('covers the claimed turn even when a later message follows it', async () => {
    const view = await sendInto(
      claimingPort(CHAT_HOME_FIXTURE_THREAD, [
        placeholderTurn(),
        {
          messageId: '019f0000-0000-7000-8000-0000000000a1' as EntityId,
          role: 'user',
          author: CHAT_HOME_FIXTURE_THREAD.turns[0]!.author,
          createdAt: '2026-08-13T08:19:40.000Z',
          body: 'One more thing while you work.',
          parts: [],
        },
      ]),
    );

    await waitFor(() => expect(view.getByText('One more thing while you work.')).toBeTruthy());
    expect(view.getByTestId('chat-thinking')).toBeTruthy();
    expect(view.queryByText('Agent turn in progress.')).toBeNull();
  });

  /**
   * `role` is derived from `author.isAgent` alone, so a message a teammate
   * posts into the thread by the ordinary writer is assistant-role with no
   * parts. Arriving beside the placeholder does not make it one — only the
   * server's own claim sentence does.
   */
  it('never swallows a teammate message arriving beside the placeholder', async () => {
    const view = await sendInto(
      claimingPort(CHAT_HOME_FIXTURE_THREAD, [
        placeholderTurn(),
        {
          messageId: '019f0000-0000-7000-8000-0000000000a2' as EntityId,
          role: 'assistant',
          author: CHAT_HOME_FIXTURE_THREAD.turns[1]!.author,
          createdAt: '2026-08-13T08:19:45.000Z',
          body: 'Heads up: I am reading the storage lane first.',
          parts: [],
        },
      ]),
    );

    await waitFor(() =>
      expect(view.getByText('Heads up: I am reading the storage lane first.')).toBeTruthy(),
    );
    expect(view.queryByText('Agent turn in progress.')).toBeNull();
  });

  /**
   * The UI reaches `streaming` on its own post; the server writes the
   * placeholder only once it CLAIMS the turn. A teammate message landing in
   * that window — or one durable all along and first seen by this tab now,
   * since the screen never subscribes to ordinary message additions — is new
   * to the arrival snapshot without being our placeholder. Only the server's
   * claim sentence separates them.
   */
  it('never swallows a teammate message that arrives before the claim', async () => {
    const view = await sendInto(
      claimingPort(CHAT_HOME_FIXTURE_THREAD, [
        {
          messageId: '019f0000-0000-7000-8000-0000000000a5' as EntityId,
          role: 'assistant',
          author: CHAT_HOME_FIXTURE_THREAD.turns[1]!.author,
          createdAt: '2026-08-13T08:19:35.000Z',
          body: 'Heads up: I am reading the storage lane first.',
          parts: [],
        },
      ]),
    );

    await waitFor(() => expect(view.getByTestId('chat-thinking')).toBeTruthy());
    expect(view.getByText('Heads up: I am reading the storage lane first.')).toBeTruthy();
  });

  /**
   * Two claimed turns in one thread: both carry the sentinel, so neither can
   * be attributed to this pulse. A redundant progress line is a blemish; the
   * wrong turn covered is a lie about whose work is running.
   */
  it('covers neither placeholder when two turns are claimed at once', async () => {
    const view = await sendInto(
      claimingPort(CHAT_HOME_FIXTURE_THREAD, [
        placeholderTurn(),
        {
          ...placeholderTurn(),
          messageId: '019f0000-0000-7000-8000-0000000000a6' as EntityId,
          createdAt: '2026-08-13T08:19:50.000Z',
        },
      ]),
    );

    await waitFor(() => expect(view.getByTestId('chat-thinking')).toBeTruthy());
    expect(view.getAllByText('Agent turn in progress.')).toHaveLength(2);
  });

  /**
   * A thread can already hold a silent teammate message before the user types.
   * The UI reaches `streaming` on its own post, while the server writes the
   * placeholder only once it CLAIMS the turn — so in that window the only
   * silent assistant on screen is somebody's real message. Cardinality alone
   * suppressed it. Nothing that predates our post can be our placeholder.
   */
  it('never suppresses a message that was already there when we posted', async () => {
    const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    thread.turns = [
      thread.turns[0]!,
      {
        messageId: '019f0000-0000-7000-8000-0000000000a4' as EntityId,
        role: 'assistant',
        author: thread.turns[1]!.author,
        createdAt: '2026-08-13T08:19:10.000Z',
        body: 'Heads up: I am reading the storage lane first.',
        parts: [],
      },
    ];
    // Nothing claimed yet — exactly the window between our post and the
    // server's placeholder write.
    const view = await sendInto(claimingPort(thread, []));

    await waitFor(() => expect(view.getByTestId('chat-thinking')).toBeTruthy());
    expect(view.getByText('Heads up: I am reading the storage lane first.')).toBeTruthy();
  });

  /**
   * After a reload there is no post to measure arrival against, and thread
   * liveness is never read back from the server, so nothing identifies a
   * placeholder. The durable body is then the only hint that surface has, and
   * printing it is more honest than hiding an unidentified message.
   */
  it('keeps the durable body when a reload finds a claimed turn', async () => {
    const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    thread.summary.state = 'streaming';
    thread.turns = [thread.turns[0]!, placeholderTurn()];
    const { port } = createChatHomeFixturePort([thread]);
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    await waitFor(() => expect(view.getByText('Agent turn in progress.')).toBeTruthy());
  });

  /**
   * The same reload, on a server that projects the wire marker (migration
   * 133): `turnInFlight` identifies the claimed turn by the server's own
   * record, so the placeholder is suppressed and the pulse covers it even
   * with no arrival snapshot to lean on.
   */
  it('suppresses the placeholder on reload when the wire marker is present', async () => {
    const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    thread.summary.state = 'streaming';
    thread.turns = [thread.turns[0]!, { ...placeholderTurn(), turnInFlight: true }];
    const { port } = createChatHomeFixturePort([thread]);
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    await waitFor(() => expect(view.getByTestId('chat-thinking')).toBeTruthy());
    expect(view.queryByText('Agent turn in progress.')).toBeNull();
    // And the composer carries the running state as the send-button loader.
    expect(view.getByTestId('tch-send-working')).toBeTruthy();
  });

  /**
   * `projectTurnParts` drops `done`, so a turn that terminated without output
   * holds one stored part and DRAWS nothing. Suppressing its body on
   * `parts.length` left an empty bubble where the durable fallback belongs.
   */
  it('keeps the durable fallback when a turn stored parts but drew nothing', async () => {
    const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    thread.turns = [
      thread.turns[0]!,
      {
        messageId: '019f0000-0000-7000-8000-0000000000a3' as EntityId,
        role: 'assistant',
        author: thread.turns[1]!.author,
        createdAt: '2026-08-13T08:20:00.000Z',
        body: 'Agent turn completed.',
        parts: [{ seq: 0, kind: 'done' }],
      },
    ];
    const { port } = createChatHomeFixturePort([thread]);
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);

    await waitFor(() => expect(view.getByText('Agent turn completed.')).toBeTruthy());
  });

  it('a Stop ends one turn: the next queued turn (another participant) draws as live again', async () => {
    const { port, controls } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} newMutationId={(prefix) => `${prefix}:stop-then-next`} />,
    );
    await waitFor(() => expect(view.getByText(OPENED_FIXTURE_TURN)).toBeTruthy());
    fireEvent.change(view.getByLabelText('Message the chat agent'), { target: { value: 'Read the current context.' } });
    fireEvent.click(view.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(view.getByTestId('tch-send-working')).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /stop/i }));
    await waitFor(() => expect(view.getByText('Stopped before it was finished.')).toBeTruthy());
    const chatId = controls.interrupts[0]!;
    const stoppedTurn = (await port.readThread(chatId)).turns.at(-1)!;

    // A late frame of the STOPPED turn keeps the chat stopped.
    act(() => { controls.emit({ type: 'chat.turn.done', chatId, messageId: stoppedTurn.messageId, usage: {} }); });
    expect(view.getByText('Stopped before it was finished.')).toBeTruthy();

    // Someone else's queued message starts its turn: that is a different agent message.
    act(() => {
      controls.emit({
        type: 'chat.turn.delta', chatId, messageId: '019f0000-0000-7000-8000-0000000009ff' as never, seq: 0,
        part: { kind: 'text', text: 'Answering the next message' } as never,
      });
    });
    await waitFor(() => expect(view.getByTestId('tch-send-working')).toBeTruthy());
    // The answer that was stopped keeps saying so; the new one does not.
    expect(view.getAllByText('Stopped before it was finished.')).toHaveLength(1);
  });

  it('says why a running turn cannot be stopped when the port has no interrupt', async () => {
    const fixture = createChatHomeFixturePort();
    const { interrupt: _interrupt, ...withoutInterrupt } = fixture.port;
    const view = render(
      <ChatHomeScreen port={withoutInterrupt} spaceId={SPACE_ID} models={MODELS} />,
    );
    await waitFor(() => expect(view.getByText(OPENED_FIXTURE_TURN)).toBeTruthy());

    fireEvent.change(view.getByLabelText('Message the chat agent'), {
      target: { value: 'Read the current context.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));

    const working = await view.findByTestId('tch-send-working');
    expect(working.getAttribute('aria-disabled')).toBe('true');
    expect(working.getAttribute('title')).toBe('This server cannot stop an answer. It ends by itself.');
  });
});
