// @vitest-environment jsdom
/**
 * THE CRAFT'S CHAT ON A PHONE: which chat the words go into, that nothing typed there is lost, and where a link in it
 * leads. The chat itself is the desktop's (`CraftChatPane`), so a stand-in tells here what it was given.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { MobileSurfaceProvider } from '../mobile';
import type { CraftChatPaneProps } from './CraftChatPane';
import { fixtureCraftSource } from './craft-source';
import { PhoneCraft } from './PhoneCraft';

const given: { current: CraftChatPaneProps | null } = { current: null };
vi.mock('./CraftChatPane', () => ({
  CraftChatPane: (props: CraftChatPaneProps) => {
    given.current = props;
    return <p>the chat</p>;
  },
}));

const SPACE = 'space-1' as SpaceId;
const CRAFT = 'craft-1' as EntityId;
const BRIEF = 'brief-1' as EntityId;
beforeEach(() => window.localStorage.clear());
afterEach(() => { cleanup(); given.current = null; });

const chat = (id: string, mode: string, at: string) => ({
  id: `edge-${id}`, type: 'about',
  source: { id, kind: 'chat', title: id, createdAt: at, deletedAt: null, state: { kind: 'chat', mode, teammateId: null, lastTurnAt: at, turnCount: 1 } },
});

function mount(chats: ReturnType<typeof chat>[] = []) {
  const row = { id: BRIEF, kind: 'doc', title: 'What we build', version: 1, activityAt: '2026-12-23T10:00:00.000Z', position: 1, running: false };
  const seam = { connections: vi.fn(async () => ({ items: chats, nextCursor: null })), onEvent: () => () => undefined } as unknown as Seam;
  const source = fixtureCraftSource(seam, SPACE, [{ id: CRAFT, title: 'Dashboard', pages: [row], product: { pages: [{ role: 'brief', entityId: BRIEF, version: null }], approvals: [] } }]);
  const onNavigate = vi.fn();
  const onOpenEntity = vi.fn();
  render(
    <MobileSurfaceProvider sheetHost={document.body}>
      <PhoneCraft
        seam={seam} source={source} craftId={CRAFT} panelHost={{} as never} chatHost={{ spaceId: SPACE, nodeKey: 'node', viewerId: 'olive' }}
        onNavigate={onNavigate} onOpenEntity={onOpenEntity} onOpenOwnPage={() => undefined} onTitle={() => undefined}
      />
    </MobileSurfaceProvider>,
  );
  const ask = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the chat for it' }));
    await screen.findByText('the chat');
  };
  const close = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByText('the chat')).toBeNull());
  };
  return { ask, close, onNavigate, onOpenEntity };
}
const WORDS = 'Write this craft’s Brief page. It holds goal, users, what done means, what is left out. ';

describe('the chat the words go into', () => {
  it('is the newest one with the craft’s agent, not a newer one about the craft in another mode', async () => {
    const { ask } = mount([chat('older', 'craft', '2026-12-23T09:00:00Z'), chat('craft-chat', 'craft', '2026-12-23T10:00:00Z'), chat('question', 'ask', '2026-12-23T11:00:00Z')]);
    await ask();
    expect(given.current!.requestedThreadId).toBe('craft-chat');
    expect(given.current!.composerSeed!.text).toBe(WORDS);
  });

  it('is a new one when there is none', async () => {
    const { ask } = mount([chat('question', 'ask', '2026-12-23T11:00:00Z')]);
    await ask();
    expect(given.current!.requestedThreadId).toBeNull();
  });
});

it('keeps what is typed there when it is closed, and puts the same words down once', async () => {
  const { ask, close } = mount([chat('craft-chat', 'craft', '2026-12-23T10:00:00Z')]);
  await ask();
  given.current!.composerDrafts!.write('craft-chat', `${WORDS}And one line of mine.`);
  await close();
  await ask();
  expect(given.current!.composerDrafts!.read('craft-chat')).toBe(`${WORDS}And one line of mine.`);
  expect(given.current!.composerSeed).toBeUndefined();
  /* Sent: the composer is empty, and the next words go down again. */
  given.current!.composerDrafts!.write('craft-chat', '');
  await close();
  await ask();
  expect(given.current!.composerSeed!.text).toBe(WORDS);
});

it('a link in it opens a page of the craft there, and anything else where the phone opens it; the chat goes', async () => {
  const { ask, onNavigate, onOpenEntity } = mount();
  const press = async (id: string) => {
    await ask();
    act(() => given.current!.onOpenEntity(id as EntityId));
    await waitFor(() => expect(screen.queryByText('the chat')).toBeNull());
  };
  await press(BRIEF);
  await waitFor(() => expect(onNavigate).toHaveBeenCalledWith({ craftId: CRAFT, pageId: BRIEF }));
  expect(onOpenEntity).not.toHaveBeenCalled();
  await press('task-1');
  await waitFor(() => expect(onOpenEntity).toHaveBeenCalledWith('task-1'));
});
