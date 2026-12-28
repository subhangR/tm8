// @vitest-environment jsdom
/**
 * THE HOST HOOKS CRAFT ADDED TO THE SHARED CHAT SURFACE — and that every
 * other host is untouched by them (coordinator: "minimal and additive, test
 * that Home/Channel chats are unaffected").
 *
 *  · `composerSeed` appends to the CURRENT draft once per nonce, never
 *    replacing what the viewer typed; absent, the composer is exactly as before.
 *  · `pinnedMode` now drops the mode chip (the host IS the mode); a host that
 *    pins nothing still gets it.
 *  · `newThreadIntro` replaces the greeting only where passed.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatHomeScreen } from './ChatHomeScreen';
import { createChatHomeFixturePort } from './fixtures';
import type { ChatModelOption } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000091';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
];

afterEach(cleanup);

const draftOf = (view: ReturnType<typeof render>) =>
  (view.getByLabelText('Message the chat agent') as HTMLTextAreaElement).value;

describe('composer seed (host hook)', () => {
  it('without a seed or a pin, the composer is exactly as before: empty draft, ⚙ mode chip present', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
    await waitFor(() => view.getByLabelText('Message the chat agent'));
    expect(draftOf(view)).toBe('');
    // The fixture chat opens in `plan`, which the ⚙ names Planner (17 Dec 2026).
    expect(view.getByTestId('tch-settings-role').textContent).toBe('Planner');
  });

  it('appends once per nonce, after what the viewer typed, and never on a re-render', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} />);
    await waitFor(() => view.getByLabelText('Message the chat agent'));
    fireEvent.change(view.getByLabelText('Message the chat agent'), { target: { value: 'Look at' } });

    view.rerender(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} composerSeed={{ text: '[Brief](tm8://node/g/d-brief)', nonce: 1 }} />);
    await waitFor(() => expect(draftOf(view)).toBe('Look at [Brief](tm8://node/g/d-brief)'));

    /* Same nonce, new render: nothing is appended twice. */
    view.rerender(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} composerSeed={{ text: '[Brief](tm8://node/g/d-brief)', nonce: 1 }} />);
    expect(draftOf(view)).toBe('Look at [Brief](tm8://node/g/d-brief)');

    view.rerender(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} composerSeed={{ text: 'and this', nonce: 2 }} />);
    await waitFor(() => expect(draftOf(view)).toBe('Look at [Brief](tm8://node/g/d-brief) and this'));
  });

  it('goes out by itself when it was sent already: once, and not before the opening read is in', async () => {
    const { port, controls } = createChatHomeFixturePort();
    let open: () => void = () => undefined;
    const read = new Promise<void>((done) => { open = done; });
    const slow = { ...port, listTeammates: async (...args: Parameters<typeof port.listTeammates>) => { await read; return port.listTeammates(...args); } };
    const seed = { text: 'Draft the text for the winter page', nonce: 1, send: true };
    const screen = () => <ChatHomeScreen port={slow} spaceId={SPACE_ID} models={MODELS} coldStart="composer" composerSeed={seed} />;
    const view = render(screen());
    await waitFor(() => expect(draftOf(view)).toBe(seed.text));
    expect(controls.roots).toHaveLength(0);
    open();
    await waitFor(() => expect(controls.roots.map((chat) => chat.body)).toEqual([seed.text]));
    await waitFor(() => expect(draftOf(view)).toBe(''));

    /* What is typed next waits for the viewer's own Send. */
    view.rerender(screen());
    fireEvent.change(view.getByLabelText('Message the chat agent'), { target: { value: 'And shorter' } });
    expect(draftOf(view)).toBe('And shorter');
    expect([controls.roots.length, controls.posts.length]).toEqual([1, 0]);
  });

  it('a host-pinned mode has no chip', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(<ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} pinnedMode="craft" />);
    await waitFor(() => view.getByLabelText('Message the chat agent'));
    expect(view.queryByTestId('tch-mode')).toBeNull();
  });
});

describe('new-chat settings seed (entity chat §3.4)', () => {
  const RESEARCHER = '019f0000-0000-7000-8000-000000000003';
  const TWO_MODELS: ChatModelOption[] = [
    ...MODELS,
    { model: 'claude-opus-5-5', label: 'Opus 5.5', provider: 'Anthropic', agentTool: 'claude-code' },
  ];

  it('starts the composer chips on the seeded teammate, model, mode and project, and focuses the box', async () => {
    const { port } = createChatHomeFixturePort();
    const withProjects = { ...port, listProjects: async () => [{ id: 'p-repo' as never, name: 'Repo' }] };
    const view = render(
      <ChatHomeScreen
        port={withProjects}
        spaceId={SPACE_ID}
        models={TWO_MODELS}
        coldStart="composer"
        newChatSeed={{ teammateId: RESEARCHER as never, model: 'claude-opus-5-5', mode: 'plan', projectId: 'p-repo' as never, focus: true }}
      />,
    );
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Opus 5.5'));
    expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe('plan');
    await waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Message the chat agent')));
  });

  it('a seeded teammate or model this node does not list falls back to the composer default', async () => {
    const { port } = createChatHomeFixturePort();
    const view = render(
      <ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} coldStart="composer" newChatSeed={{ teammateId: 'gone' as never, model: 'retired' }} />,
    );
    await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet 4.5'));
  });
});
