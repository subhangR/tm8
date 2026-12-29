// @vitest-environment jsdom
/**
 * THE BOX NAMES WHO ANSWERS (task 01a181da, chat 3c534e72: "the chat shows one
 * teammate, starts with another").
 *
 * The control used to read a role, Worker or Coordinator, and those are also the
 * names of the house's own teammates: a new chat read "Coordinator" while
 * `chat.start` bound Worker. It reads a sentence now, "Worker talks it through",
 * and the name in it is the one the chat starts with.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { ChatHomeScreen } from './ChatHomeScreen';
import { McpProvider } from '../mcp/context';
import type { McpPort } from '../mcp/port';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatHomePort, ChatModelOption } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000092';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
];
const WORKER = '019f0000-0000-7000-8000-0000000000a1' as EntityId;
const COORDINATOR = '019f0000-0000-7000-8000-0000000000a2' as EntityId;
const REVIEWER = '019f0000-0000-7000-8000-0000000000a3' as EntityId;
const LABELS: Record<string, string> = { [WORKER]: 'Worker', [COORDINATOR]: 'Coordinator', [REVIEWER]: 'Reviewer' };

afterEach(cleanup);

/** The reporter's roster shape: house teammates, the busiest (Worker) first. */
function rosterPort() {
  const { port } = createChatHomeFixturePort([]);
  const create = vi.fn(port.startThread.create);
  const withRoster: ChatHomePort = {
    ...port,
    listTeammates: async () => [WORKER, COORDINATOR, REVIEWER].map((id) => ({ id, label: LABELS[id]!, avatar: null })),
    startThread: { ...port.startThread, create },
  };
  return { port: withRoster, create };
}

const chip = (view: ReturnType<typeof render>) => view.getByTestId('tch-settings').textContent ?? '';

async function send(view: ReturnType<typeof render>, create: ReturnType<typeof rosterPort>['create']) {
  const composer = view.getByLabelText('Message the chat agent');
  fireEvent.change(composer, { target: { value: 'hello' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  return create.mock.calls[0]![0].teammateId;
}

describe('the box names the teammate who answers', () => {
  it('a new chat nobody set anything for says Worker, and starts with Worker', async () => {
    const { port, create } = rosterPort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer" />);
    await waitFor(() => expect(view.getByTestId('tch-settings-runs-as').textContent).toContain('Worker'));
    expect(chip(view)).toContain('Workertalks it through');
    const started = await send(view, create);
    expect(started).toBe(WORKER);
    expect(chip(view)).toContain(LABELS[started]!);
  });

  it('a pick of "Who answers" is what the box shows and what chat.start sends', async () => {
    const { port, create } = rosterPort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer" />);
    await waitFor(() => view.getByTestId('tch-settings-runs-as'));
    fireEvent.click(view.getByTestId('tch-settings'));
    fireEvent.click(view.getByTestId('tch-settings-teammate'));
    fireEvent.click(view.getByTestId(`tch-settings-teammate-${REVIEWER}`));
    await waitFor(() => expect(view.getByTestId('tch-settings-runs-as').textContent).toContain('Reviewer'));
    expect(await send(view, create)).toBe(REVIEWER);
  });

  it('a per-kind default teammate (the new-chat seed) is what the chip shows and what chat.start sends', async () => {
    const { port, create } = rosterPort();
    const view = render(
      <ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer"
        newChatSeed={{ teammateId: REVIEWER, model: 'claude-sonnet-4-5' }} />,
    );
    await waitFor(() => expect(view.getByTestId('tch-settings-runs-as').textContent).toContain('Reviewer'));
    expect(await send(view, create)).toBe(REVIEWER);
  });

  it('a teammate called like an old role is a name like any other', async () => {
    const { port, create } = rosterPort();
    const view = render(
      <ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer"
        newChatSeed={{ teammateId: COORDINATOR, model: 'claude-sonnet-4-5' }} />,
    );
    fireEvent.click(view.getByTestId('tch-settings'));
    await waitFor(() => expect(view.getByTestId('tch-settings-teammate-value').textContent).toBe('CCoordinator'));
    expect(chip(view)).toContain('Coordinatortalks it through');
    expect(await send(view, create)).toBe(COORDINATOR);
  });
});

describe('a started chat reads connectors for its own teammate', () => {
  it('not for the pending new-chat pick, which can be someone else', async () => {
    const { port } = createChatHomeFixturePort();
    const roster = await port.listTeammates(SPACE_ID);
    /* Researcher listed first, so the new-chat pick is Researcher while the
       open chat is bound to Forge. */
    const reversed: ChatHomePort = { ...port, listTeammates: async () => [...roster].reverse() };
    const catalog = vi.fn<McpPort['catalog']>(async () => ({ servers: [], defaults: [], canRegister: false, canAttach: false }));
    const mcp = { catalog } as unknown as McpPort;
    const bound = CHAT_HOME_FIXTURE_THREAD.summary.config.teammateId;
    const view = render(
      <McpProvider port={mcp}>
        <ChatHomeScreen port={reversed} spaceId={SPACE_ID} models={MODELS} routeThreadId={CHAT_HOME_FIXTURE_THREAD.summary.rootId} />
      </McpProvider>,
    );
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet'));
    await waitFor(() => expect(catalog.mock.calls.some(([, member]) => member === bound)).toBe(true));
    const settled = catalog.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(catalog.mock.calls.slice(settled - 1).every(([, member]) => member === bound)).toBe(true);
    expect(catalog.mock.calls.some(([, member]) => member === roster[1]!.id)).toBe(false);
  });
});
