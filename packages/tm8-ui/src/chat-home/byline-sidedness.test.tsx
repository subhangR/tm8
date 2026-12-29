// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActorSummary, EntityId } from '@tm8/contract';
import { ChatHomeScreen } from './ChatHomeScreen';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatModelOption, ChatThreadDetail, ChatTurn } from './types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' },
];

/** The fixture thread's human — the signed-in viewer in these tests. */
const VIEWER = CHAT_HOME_FIXTURE_THREAD.turns[0]!.author!;

/** A DIFFERENT human in the same thread. Their turn is also `role: 'user'`,
 *  which is exactly why role alone cannot decide sidedness. */
const OTHER_HUMAN: ActorSummary = {
  id: '019f0000-0000-7000-8000-0000000000e1',
  kind: 'member',
  displayName: 'Priya',
  avatar: null,
  isAgent: false,
};

function turnBy(author: ActorSummary | null, role: 'user' | 'assistant', suffix: string): ChatTurn {
  return {
    messageId: `019f0000-0000-7000-8000-0000000000${suffix}` as EntityId,
    role,
    author,
    createdAt: '2026-08-13T09:00:00.000Z',
    body: `Message from ${author?.displayName ?? 'nobody'} (${suffix}).`,
    parts: [],
  };
}

function sharedThread(): ChatThreadDetail {
  const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
  thread.turns = [
    ...thread.turns, // viewer-authored user turn + agent turn from the fixture
    turnBy(OTHER_HUMAN, 'user', 'b1'),
    turnBy(null, 'user', 'b2'), // optimistic local echo: no author yet
  ];
  return thread;
}

async function renderThread(viewerId?: string) {
  const { port } = createChatHomeFixturePort([sharedThread()]);
  const view = render(
    <ChatHomeScreen
      port={port}
      spaceId={SPACE_ID}
      models={MODELS}
      {...(viewerId === undefined ? {} : { viewerId })}
    />,
  );
  await waitFor(() =>
    expect(view.container.querySelectorAll('.tch-turn').length).toBeGreaterThanOrEqual(4),
  );
  return [...view.container.querySelectorAll('.tch-turn')];
}

describe('chat byline sidedness', () => {
  it('marks only the viewer-authored turn as self; other humans and agents are other', async () => {
    const [viewerTurn, agentTurn, otherHumanTurn] = await renderThread(VIEWER.id);
    expect(viewerTurn!.getAttribute('data-self')).toBe('true');
    expect(agentTurn!.getAttribute('data-self')).toBe('false');
    // The trap this feature exists to avoid: another human is also
    // `role: 'user'`, but they are NOT the viewer.
    expect(otherHumanTurn!.getAttribute('data-role')).toBe('user');
    expect(otherHumanTurn!.getAttribute('data-self')).toBe('false');
  });

  it('treats a null-author user turn as self (optimistic echo — no left→right flip)', async () => {
    const turns = await renderThread(VIEWER.id);
    const echo = turns[3]!;
    expect(echo.getAttribute('data-role')).toBe('user');
    expect(echo.getAttribute('data-self')).toBe('true');
  });

  it('falls back to the role heuristic without throwing when viewerId is missing', async () => {
    const turns = await renderThread(undefined);
    expect(turns.map((t) => t.getAttribute('data-self'))).toEqual([
      'true', // viewer's user turn — role fallback
      'false', // agent turn
      'true', // other human degrades to role heuristic; identity is unknowable here
      'true', // null-author user turn
    ]);
  });

  it('keeps DOM order identical on both sides — sidedness is purely visual', async () => {
    // Viewer vs ANOTHER HUMAN: identical role and provenance, only authorship
    // (and therefore side) differs — so any structural difference between the
    // two bylines could only come from the sidedness change itself.
    const turns = await renderThread(VIEWER.id);
    const [viewerTurn, otherHumanTurn] = [turns[0]!, turns[2]!];
    expect(viewerTurn.getAttribute('data-self')).toBe('true');
    expect(otherHumanTurn.getAttribute('data-self')).toBe('false');
    const shape = (turn: Element) =>
      [...turn.querySelector('.tch-turn__byline')!.children].map(
        (child) =>
          // The avatar's tone class is a hash of the actor id — per-actor by
          // design, not a sidedness artefact — so it is excluded from the shape.
          `${child.tagName.toLowerCase()}.${child.className.replace(/kit-avatar--tone-\d+\s*/, '')}`,
      );
    // Same children, same order: screen-reader and tab order cannot differ.
    // `row-reverse` would pass a visual check and fail this one.
    expect(shape(otherHumanTurn)).toEqual(shape(viewerTurn));
  });

  it('renders identical tch-parts markup in both variants', async () => {
    const parts = CHAT_HOME_FIXTURE_THREAD.turns[1]!.parts;
    /* Each turn spawns its OWN session. The same spawn answered in a second
       turn is a replay — one creation, one card for the whole thread (advisor
       D9) — so identical parts in two turns rightly render differently. This
       test is about sidedness, not replays; the ids never reach the markup. */
    const ownSession = JSON.parse(
      JSON.stringify(parts).replaceAll('019f0000-0000-7000-8000-000000000031', '019f0000-0000-7000-8000-000000000032'),
    ) as typeof parts;
    const thread = structuredClone(CHAT_HOME_FIXTURE_THREAD);
    thread.turns = [
      { ...turnBy(VIEWER, 'user', 'c1'), body: 'same body', parts: structuredClone(parts) },
      { ...turnBy(OTHER_HUMAN, 'user', 'c2'), body: 'same body', parts: ownSession },
    ];
    const { port } = createChatHomeFixturePort([thread]);
    const view = render(
      <ChatHomeScreen port={port} spaceId={SPACE_ID} models={MODELS} viewerId={VIEWER.id} />,
    );
    await waitFor(() =>
      expect(view.container.querySelectorAll('.tch-turn').length).toBe(2),
    );
    const [self, other] = [...view.container.querySelectorAll('.tch-turn')];
    expect(self!.getAttribute('data-self')).toBe('true');
    expect(other!.getAttribute('data-self')).toBe('false');
    expect(other!.querySelector('.tch-parts')!.innerHTML).toBe(
      self!.querySelector('.tch-parts')!.innerHTML,
    );
  });
});

describe('one’s own message, before the server has stored it', () => {
  afterEach(() => cleanup());

  /** Sends a message that is never answered for, and reads the name over it. */
  async function nameOverIt(person: { viewerId?: string; viewerName?: string }, chat: 'open' | 'new') {
    const { port } = createChatHomeFixturePort([sharedThread()]);
    const never = () => new Promise<never>(() => undefined);
    const view = render(
      <ChatHomeScreen
        port={{ ...port, postTurn: never, startThread: { ...port.startThread, create: never } }}
        spaceId={SPACE_ID}
        models={MODELS}
        {...(chat === 'new' ? { coldStart: 'composer' as const } : {})}
        {...person}
      />,
    );
    if (chat === 'open') await waitFor(() => expect(view.container.querySelectorAll('.tch-turn').length).toBe(4));
    const box = view.getByLabelText('Message the chat agent');
    fireEvent.change(box, { target: { value: 'And the price list?' } });
    await waitFor(() => expect(view.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    const sent = await waitFor(() => {
      const turn = [...view.container.querySelectorAll('.tch-turn')].find((one) => one.textContent!.includes('And the price list?'));
      expect(turn).toBeTruthy();
      return turn!;
    });
    expect(sent.getAttribute('data-self')).toBe('true');
    return sent.querySelector('.tch-turn__byline strong')!.textContent;
  }

  it('carries one’s own name at once, so nothing changes when it is stored', async () => {
    const ada = { viewerId: '019f0000-0000-7000-8000-0000000000e7', viewerName: 'Ada' };
    expect(await nameOverIt(ada, 'open')).toBe('Ada');
    cleanup();
    expect(await nameOverIt(ada, 'new')).toBe('Ada');
    cleanup();
    // A page that does not know the name: an earlier message of the same person does.
    expect(await nameOverIt({ viewerId: OTHER_HUMAN.id }, 'open')).toBe('Priya');
    cleanup();
    expect(await nameOverIt({}, 'open')).toBe('You');
  });
});
