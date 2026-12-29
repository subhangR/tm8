// @vitest-environment jsdom
/**
 * Entity chat, lane C (design 01a0da4e §3.4): the skip-when-default rule and
 * the new-chat settings card — driven through `NewChatSettings` (the slot's
 * default gate) against a fake seam, with the composer stubbed to print the
 * seed it was started with.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ChatDefaultsMap, EntityId } from '@tm8/contract';
import { modelCatalog } from '../domain/model-catalog';
import { navStore, resetNav } from '../stores/navStore';
import type { NewChatSeed } from '../chat-home/types';
import { EntityChatSlot, NewChatSettings } from './index';

vi.mock('../views/conversationSurface', () => ({
  entityChatSurfaceFor: (_about: string, thread: string, _host: unknown, _select: unknown, seed?: NewChatSeed) => (
    <div data-testid="slot-composer" data-thread={thread}>{JSON.stringify(seed ?? null)}</div>
  ),
}));

const SPACE = 'sp-c';
const TASK = '01a0-task' as EntityId;
const ADA = '01a0-ada';
const BOB = '01a0-bob';
const [MODEL_A, MODEL_B] = modelCatalog('local').map((model) => model.model);
/* A saved default that no longer resolves: the one case that still shows the card. */
const STALE: ChatDefaultsMap = { task: { teammateId: BOB as EntityId, model: 'claude-retired-1' } };

interface FakeOpts {
  defaults?: ChatDefaultsMap;
  entityProject?: string | null;
  spaceProject?: string | null;
  setRefuses?: string;
}

function fakeSeam(opts: FakeOpts = {}) {
  let defaults: ChatDefaultsMap = { ...(opts.defaults ?? {}) };
  let revision = 1;
  const view = () => ({ spaceId: SPACE, defaults, revision });
  const projectRow = (id: string, title: string) => ({ id: `ent-${id}`, title, state: { kind: 'project', projectId: id } });
  return {
    chatDefaults: vi.fn(async () => view()),
    setChatDefaults: vi.fn(async (_space: string, patch: Record<string, unknown>) => {
      if (opts.setRefuses) throw new Error(opts.setRefuses);
      defaults = { ...defaults, ...(patch as ChatDefaultsMap) };
      revision += 1;
      return view();
    }),
    query: vi.fn(async (q: { kinds: string[] }) => ({
      page: {
        items: q.kinds[0] === 'team_member'
          ? [{ id: ADA, title: 'Ada' }, { id: BOB, title: 'Bob' }]
          : [projectRow('p-own', 'Own repo'), projectRow('p-space', 'Space repo')],
        nextCursor: null,
      },
    })),
    projects: vi.fn(async () => (opts.spaceProject ? [{ id: opts.spaceProject, name: 'Space repo', trust: 'trusted' }] : [])),
    connections: vi.fn(async () => ({
      items: opts.entityProject ? [{ type: 'in_project', target: projectRow(opts.entityProject, 'Own repo') }] : [],
      nextCursor: null,
    })),
    entity: vi.fn(async (id: string) => ({ id, title: 'Task A', kind: 'task' })),
  };
}

function mount(seam: ReturnType<typeof fakeSeam>, kind = 'task') {
  const composerFor = vi.fn((seed: NewChatSeed) => <div data-testid="composer">{JSON.stringify(seed)}</div>);
  render(
    <NewChatSettings seam={seam as never} spaceId={SPACE} nodeKey="local" subject={{ id: TASK, kind }} composerFor={composerFor} />,
  );
  return composerFor;
}

const seedShown = () => JSON.parse(screen.getByTestId('composer').textContent ?? 'null') as NewChatSeed;

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the skip-when-default rule (§3.4 rule 1)', () => {
  it('a full default that resolves opens the composer with it — no card; mode = last used, project = the entity’s own', async () => {
    localStorage.setItem('tm8.chat.lastMode', 'plan');
    const seam = fakeSeam({ defaults: { task: { teammateId: BOB as EntityId, model: MODEL_B } }, entityProject: 'p-own', spaceProject: 'p-space' });
    mount(seam);
    await waitFor(() => screen.getByTestId('composer'));
    expect(screen.queryByTestId('new-chat-card')).toBeNull();
    expect(seedShown()).toEqual({ teammateId: BOB, model: MODEL_B, mode: 'plan', projectId: 'p-own' });
  });

  it('mode falls back to ask and project to the space’s, then scratch', async () => {
    mount(fakeSeam({ defaults: { task: { teammateId: ADA as EntityId, model: MODEL_A } }, spaceProject: 'p-space' }));
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ mode: 'ask', projectId: 'p-space' });
    cleanup();
    mount(fakeSeam({ defaults: { task: { teammateId: ADA as EntityId, model: MODEL_A } } }));
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ projectId: null });
  });

  it('no default: the composer at once, pre-filled with the first listed — no card, nothing created (task 01a11330)', async () => {
    const seam = fakeSeam({ entityProject: 'p-own' });
    mount(seam);
    await waitFor(() => screen.getByTestId('composer'));
    expect(screen.queryByTestId('new-chat-card')).toBeNull();
    expect(seedShown()).toEqual({ teammateId: ADA, model: MODEL_A, mode: 'ask', projectId: 'p-own' });
    expect(seam.setChatDefaults).not.toHaveBeenCalled();
  });

  it('half a default: the composer, with the half that resolved and the first listed for the rest', async () => {
    mount(fakeSeam({ defaults: { task: { model: MODEL_B } } }));
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: ADA, model: MODEL_B });
  });

  it('a new chat with no default starts with the teammate and model used last', async () => {
    localStorage.setItem('tm8.chat.lastTeammate', BOB);
    localStorage.setItem('tm8.chat.lastModel', MODEL_B);
    mount(fakeSeam());
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: BOB, model: MODEL_B });
  });

  it('the kind default outranks last used; a stale last used falls through to the first listed', async () => {
    localStorage.setItem('tm8.chat.lastTeammate', BOB);
    localStorage.setItem('tm8.chat.lastModel', MODEL_B);
    mount(fakeSeam({ defaults: { task: { teammateId: ADA as EntityId } } }));
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: ADA, model: MODEL_B });
    cleanup();
    localStorage.setItem('tm8.chat.lastTeammate', '01a0-left-the-space');
    localStorage.setItem('tm8.chat.lastModel', 'claude-retired-1');
    mount(fakeSeam());
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: ADA, model: MODEL_A });
  });

  it('re-reads the defaults on every new chat instead of trusting the shared cache', async () => {
    const seam = fakeSeam();
    mount(seam);
    await waitFor(() => screen.getByTestId('composer'));
    cleanup();
    mount(seam);
    await waitFor(() => screen.getByTestId('composer'));
    /* One forced read per mount (the hook's own cached read shares the first). */
    expect(seam.chatDefaults.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the settings card (§3.4 rule 2)', () => {
  it('a stale default: the card, pre-filled, and nothing is created', async () => {
    const seam = fakeSeam({ defaults: STALE, entityProject: 'p-own' });
    const composerFor = mount(seam);
    await waitFor(() => screen.getByTestId('new-chat-card'));
    expect(screen.getByTestId('new-chat-card').textContent).toContain('What was set for chats about tasks is not there any more.');
    expect((screen.getByTestId('new-chat-teammate') as HTMLSelectElement).value).toBe(BOB);
    expect((screen.getByTestId('new-chat-model') as HTMLSelectElement).value).toBe(MODEL_A);
    expect((screen.getByTestId('new-chat-mode') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Talk it through');
    expect((screen.getByTestId('new-chat-project') as HTMLSelectElement).value).toBe('p-own');
    expect(screen.getByTestId('new-chat-use-for-kind').parentElement?.textContent).toContain('Use this for every chat about tasks');
    expect(composerFor).not.toHaveBeenCalled();
    expect(seam.setChatDefaults).not.toHaveBeenCalled();
  });

  it('a model that is gone is named on the card, by its name, never swapped silently', async () => {
    mount(fakeSeam({ defaults: { task: { teammateId: BOB as EntityId, model: 'claude-retired-1' } } }));
    await waitFor(() => screen.getByTestId('new-chat-card'));
    expect(screen.getByTestId('new-chat-problems').textContent).toContain('Claude Retired 1');
    expect(screen.getByTestId('new-chat-problems').textContent).not.toContain('claude-retired-1');
    expect((screen.getByTestId('new-chat-teammate') as HTMLSelectElement).value).toBe(BOB);
  });

  it('Start chat collapses the card into the composer, seeded with the card’s choices and focus', async () => {
    mount(fakeSeam({ defaults: STALE }));
    await waitFor(() => screen.getByTestId('new-chat-card'));
    fireEvent.change(screen.getByTestId('new-chat-teammate'), { target: { value: BOB } });
    fireEvent.change(screen.getByTestId('new-chat-model'), { target: { value: MODEL_B } });
    fireEvent.change(screen.getByTestId('new-chat-mode'), { target: { value: 'worker' } });
    fireEvent.change(screen.getByTestId('new-chat-project'), { target: { value: 'p-space' } });
    fireEvent.click(screen.getByTestId('new-chat-start'));
    await waitFor(() => screen.getByTestId('composer'));
    expect(screen.queryByTestId('new-chat-card')).toBeNull();
    expect(seedShown()).toEqual({ teammateId: BOB, model: MODEL_B, mode: 'build', projectId: 'p-space', focus: true });
    /* …and the mode is what the NEXT new chat starts in. */
    expect(localStorage.getItem('tm8.chat.lastMode')).toBe('build');
  });

  it('"Use this for every chat about tasks" sets it for them all, then starts with the card’s choices', async () => {
    const seam = fakeSeam({ defaults: STALE });
    mount(seam);
    await waitFor(() => screen.getByTestId('new-chat-card'));
    fireEvent.change(screen.getByTestId('new-chat-teammate'), { target: { value: ADA } });
    fireEvent.change(screen.getByTestId('new-chat-mode'), { target: { value: 'planner' } });
    fireEvent.click(screen.getByTestId('new-chat-use-for-kind'));
    fireEvent.click(screen.getByTestId('new-chat-start'));
    await waitFor(() => screen.getByTestId('composer'));
    expect(seam.setChatDefaults).toHaveBeenCalledWith(SPACE, { task: { teammateId: ADA, model: MODEL_A } });
    expect(seedShown()).toMatchObject({ mode: 'plan', focus: true });
  });

  it('a refused write is shown on the card, and the card stays', async () => {
    mount(fakeSeam({ defaults: STALE, setRefuses: 'only a space admin can set chat defaults' }));
    await waitFor(() => screen.getByTestId('new-chat-card'));
    fireEvent.click(screen.getByTestId('new-chat-use-for-kind'));
    fireEvent.click(screen.getByTestId('new-chat-start'));
    await waitFor(() => screen.getByTestId('new-chat-error'));
    const said = screen.getByTestId('new-chat-error');
    expect(said.textContent).toContain('It could not be set for every chat. Untick the box to start this one alone.');
    // The server's own words are one press away.
    expect(said.textContent).not.toContain('only a space admin');
    fireEvent.click(within(said).getByRole('button', { name: 'Details' }));
    expect(said.textContent).toContain('only a space admin can set chat defaults');
    expect(screen.queryByTestId('composer')).toBeNull();
  });
});

describe('a subject whose kind never arrives', () => {
  it('reads it once itself; if that fails, the composer still opens — no kind default, the first listed', async () => {
    const seam = { ...fakeSeam(), entity: vi.fn(async () => { throw new Error('not found'); }) };
    mount(seam as never, null as never);
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: ADA, model: MODEL_A });
  });

  it('a kind the gate reads itself drives the rule as usual', async () => {
    mount(fakeSeam({ defaults: { task: { teammateId: BOB as EntityId, model: MODEL_B } } }), null as never);
    await waitFor(() => screen.getByTestId('composer'));
    expect(seedShown()).toMatchObject({ teammateId: BOB, model: MODEL_B });
  });
});

describe('every slot host gets the gate (EntityChatSlot default)', () => {
  beforeEach(() => resetNav(SPACE));

  it('a new chat with no default opens the slot composer in the panel at once', async () => {
    const seam = { ...fakeSeam(), onEvent: () => () => {} };
    act(() => navStore.getState().openChat({ about: TASK, thread: 'new' }));
    render(
      <EntityChatSlot seam={seam as never} spaceId={SPACE} nodeKey="local" onOpenEntity={() => {}} subjectOf={() => ({ title: 'Task A', kind: 'task' })} />,
    );
    await waitFor(() => screen.getByTestId('slot-composer'));
    expect(screen.getByTestId('entity-chat-panel').contains(screen.getByTestId('slot-composer'))).toBe(true);
    expect(screen.queryByTestId('new-chat-card')).toBeNull();
    expect(JSON.parse(screen.getByTestId('slot-composer').textContent ?? 'null')).toMatchObject({ teammateId: ADA, model: MODEL_A });
  });

  it('a stale default shows the card in the panel; Start chat hands the seed to the slot composer', async () => {
    const seam = { ...fakeSeam({ defaults: STALE }), onEvent: () => () => {} };
    act(() => navStore.getState().openChat({ about: TASK, thread: 'new' }));
    render(
      <EntityChatSlot seam={seam as never} spaceId={SPACE} nodeKey="local" onOpenEntity={() => {}} subjectOf={() => ({ title: 'Task A', kind: 'task' })} />,
    );
    await waitFor(() => screen.getByTestId('new-chat-card'));
    expect(screen.getByTestId('entity-chat-panel').contains(screen.getByTestId('new-chat-card'))).toBe(true);
    expect(screen.queryByTestId('slot-composer')).toBeNull();
    fireEvent.click(screen.getByTestId('new-chat-start'));
    await waitFor(() => screen.getByTestId('slot-composer'));
    expect(JSON.parse(screen.getByTestId('slot-composer').textContent ?? 'null')).toMatchObject({ teammateId: BOB, model: MODEL_A, focus: true });
  });

  it('an existing chat never meets the gate', () => {
    const seam = { ...fakeSeam(), onEvent: () => () => {} };
    act(() => navStore.getState().openChat({ about: TASK, thread: '01a0-old' as EntityId }));
    render(<EntityChatSlot seam={seam as never} spaceId={SPACE} nodeKey="local" onOpenEntity={() => {}} subjectOf={() => ({ title: 'Task A', kind: 'task' })} />);
    expect(screen.getByTestId('slot-composer').textContent).toBe('null');
    expect(seam.chatDefaults).not.toHaveBeenCalled();
  });
});
