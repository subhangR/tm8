// @vitest-environment jsdom
/** STARTING AN AGENT: one press after the words, and for every way a start can fail an answer with a next step. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { CollabError, type BoardSession, type EntityId, type ExecutionSpawnInput, type SpaceId } from '@tm8/contract';
import { ME, NOW, back, board, record, session, workPort } from '../agents-board/work-board.testkit';
import { AttentionProvider } from '../attention';
import { pickModel } from '../chat-home/composer/pick-model.test-support';
import { fakeSeam, SPACE } from '../attention/fake-attention-seam.test-support';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { retiredWordsIn } from '../domain/words';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { navStore } from '../stores/navStore';
import { LAUNCH_TEAMMATES } from '../views/launch-fixtures';
import { NewSessionScreen, type NewSessionScreenProps } from './NewSessionScreen';
import { askToStart } from './start-request';

const JOB = 'Write the text for the sale page. Keep it short.';
const STARTED = 'session-new' as EntityId;
const MATE = LAUNCH_TEAMMATES[0]!;
const { navigate: really } = navStore.getState();
const navigate = vi.fn();
beforeEach(() => { navStore.setState({ navigate }); });
afterEach(() => { cleanup(); navStore.setState({ navigate: really }); vi.useRealTimers(); vi.clearAllMocks(); });

function open(over: Partial<NewSessionScreenProps> = {}, answer: (input: ExecutionSpawnInput) => Promise<EntityId> = async () => STARTED) {
  const { commands } = createFixtureSeam();
  const createEntity = vi.fn(commands.createEntity);
  const spawn = vi.fn(answer);
  const onSessionReady = vi.fn();
  const view = render(
    <NewSessionScreen spaceId={FIXTURE_SPACE_ID as SpaceId} commands={{ createEntity }} spawn={spawn} onSessionReady={onSessionReady}
      launch={{ teammates: [MATE], projects: [{ id: 'pj-shop', name: 'shop', trusted: true, detail: '', selectedByDefault: true }], capacity: { slotsFree: 3, slotsTotal: 24 } }} {...over} />,
  );
  return { ...view, createEntity, spawn, onSessionReady };
}
const words = () => screen.getByLabelText<HTMLTextAreaElement>('What it should do');
const write = (text = JOB) => fireEvent.change(words(), { target: { value: text } });
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const start = () => screen.getByTestId('nsx-send');
const refuse = (...said: ConstructorParameters<typeof CollabError>) => () => Promise.reject(new CollabError(...said));

describe('a start', () => {
  it('is one press after the words: the job is written down as a task, and the agent works on it', async () => {
    const { createEntity, spawn, onSessionReady } = open();
    write();
    await act(async () => { fireEvent.click(start()); });
    expect(onSessionReady).toHaveBeenCalledWith(STARTED);
    const task = (await createEntity.mock.results[0]!.value)!.entity;
    expect(createEntity.mock.calls[0]![0]).toMatchObject({ kind: 'task', content: { description: JOB } });
    expect(spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskIds: [task.id], teamMemberId: MATE.id, projectId: 'pj-shop', workdir: { mode: 'worktree' }, accessMode: 'auto' }));
  });

  it.each([
    ['grok-4.7', 'codex'], ['grok-4.6', 'codex'],
    ['gemini-4-hydrogen-medium', 'antigravity'], ['gemini-4-neon-medium', 'antigravity'],
    ['gemini-4-carbon-medium', 'antigravity'], ['kimi-k3', 'claude-code'], ['kimi-k2.6', 'claude-code'],
  ])('on %s goes to the tool of that model', async (model, agentTool) => {
    const { spawn, onSessionReady, ...view } = open({ initialDraft: JOB });
    pickModel(view, model, 'nsx-model');
    fireEvent.click(start());
    await waitFor(() => expect(onSessionReady).toHaveBeenCalledWith(STARTED));
    expect(spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model, agentTool }));
  });

  it('beside the chat on Home has no heading, and leaves the keyboard alone until somebody presses its word', () => {
    open({ bare: true });
    expect(screen.queryByRole('heading')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    cleanup();
    // The words were typed for a chat. They come over, the choices are there at once, and the keyboard goes on behind the last word.
    open({ bare: true, text: JOB, onTextChange: vi.fn(), autoFocus: true });
    expect([words().value, document.activeElement, words().selectionStart]).toEqual([JOB, words(), JOB.length]);
    expect(screen.getByTestId('nsx-model')).toBeTruthy();
    cleanup();
    open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Start an agent');
    expect(document.activeElement).toBe(words());
  });
});

describe('words that live on Home', () => {
  it('are written there, start the agent, and are still there when it does not start', async () => {
    const kept: string[] = [];
    function Home() {
      const [text, setText] = useState('');
      kept.push(text);
      return <NewSessionScreen bare text={text} onTextChange={setText} spaceId={FIXTURE_SPACE_ID as SpaceId} commands={{ createEntity: vi.fn(createFixtureSeam().commands.createEntity) }} spawn={refuse('conflict', 'The folder of this project is gone')} onSessionReady={vi.fn()}
        launch={{ teammates: [MATE], projects: [{ id: 'pj-shop', name: 'shop', trusted: true, detail: '', selectedByDefault: true }] }} />;
    }
    render(<Home />);
    write();
    expect(kept.at(-1)).toBe(JOB);
    await act(async () => { fireEvent.click(start()); });
    expect(screen.getByTestId('start-refused').textContent).toContain('The folder of this project is gone.');
    expect([kept.at(-1), words().value]).toEqual([JOB, JOB]);
  });
});

describe('it cannot start: why, and what helps', () => {
  const launch = (over: Partial<NewSessionScreenProps['launch']>) => ({ launch: { teammates: [MATE], projects: [{ id: 'pj-shop', name: 'shop', trusted: true, detail: '', selectedByDefault: true }], capacity: { slotsFree: 3, slotsTotal: 24 }, ...over } });
  /** What stands under the box: what is the case, and the buttons. */
  const answer = (id: string) => { const it = screen.getByTestId(`start-${id}`); return [it.querySelector('.kit-notice__title')!.textContent, within(it).queryAllByRole('button').map((b) => b.textContent)]; };

  it('no login for the model', async () => {
    const { spawn } = open({}, refuse('forbidden', 'no anthropic credential is usable for this launch: the node admin has forbidden node anthropic credentials on this node — connect your own anthropic credential under Settings → Agent logins'));
    write();
    await act(async () => { fireEvent.click(start()); });
    expect(answer('no-login')).toEqual(['There is no Claude login to start it with', ['Connect a login', 'Choose another model']]);
    expect(screen.getByTestId('start-no-login').textContent).toContain('The job is written down as a task, and your words are still here.');
    expect(words().value).toBe(JOB);
    await press('Connect a login');
    expect(navigate).toHaveBeenCalledWith({ view: 'settings', section: 'credentials' });
    await press('Choose another model');
    expect(screen.getByTestId('nsx-model-menu')).toBeTruthy();
    expect(words().value).toBe(JOB);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('no free place, known before the press: Start says so and starts nothing', async () => {
    const { createEntity } = open(launch({ capacity: { slotsFree: 0, slotsTotal: 24 } }));
    write();
    expect(answer('no-place')).toEqual(['All 24 places for agents are taken', ['Show the agents']]);
    expect([start().getAttribute('aria-disabled'), start().title]).toEqual(['true', 'All 24 places for agents are taken']);
    fireEvent.click(start());
    expect(createEntity).not.toHaveBeenCalled();
    await press('Show the agents');
    expect(navigate).toHaveBeenCalledWith({ view: 'agents', page: 'list' });
  });

  it('no free place, because somebody else took the last one: trying again is the same job, and not a second one', async () => {
    let full = true;
    const { createEntity, spawn, onSessionReady } = open({}, async () => { if (full) throw new CollabError('limit_exceeded', 'session concurrency cap reached'); return STARTED; });
    write();
    await act(async () => { fireEvent.click(start()); });
    expect(answer('no-place')).toEqual(['All 24 places for agents are taken', ['Show the agents', 'Try again']]);
    full = false;
    await press('Try again');
    expect(onSessionReady).toHaveBeenCalledWith(STARTED);
    expect([createEntity.mock.calls.length, spawn.mock.calls.length]).toEqual([1, 2]);
    expect(spawn.mock.calls[1]![0]).toEqual(spawn.mock.calls[0]![0]);
  });

  it('the same start tried again keeps its number, so an answer that was lost starts no second agent; another choice is another start', async () => {
    const { spawn, ...view } = open({}, refuse('upstream_unavailable', 'the node did not answer within 30 seconds'));
    write();
    await act(async () => { fireEvent.click(start()); });
    await press('Try again');
    pickModel(view, 'claude-opus-5', 'nsx-model');
    await act(async () => { fireEvent.click(start()); });
    const [first, again, other] = spawn.mock.calls.map(([input]) => input.clientMutationId);
    expect([again === first, other === first]).toEqual([true, false]);
  });

  it('no project: it says where the agent works then, and starts', async () => {
    const { spawn } = open(launch({ projects: [] }));
    expect(answer('no-project')).toEqual(['No project is linked to this space', ['Add a project']]);
    expect(screen.getByTestId('start-no-project').textContent).toContain('The agent starts in an empty folder of its own.');
    write();
    await act(async () => { fireEvent.click(start()); });
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ projectId: null, workdir: { mode: 'scratch' } }));
    await press('Add a project');
    expect(navigate).toHaveBeenCalledWith({ view: 'settings', section: 'projects' });
  });

  it.each([
    ['the server did not answer in time', refuse('upstream_unavailable', 'the node did not answer within 30 seconds'), 'no-answer', 'The server did not answer in time', ['Show the agents', 'Try again']],
    ['somebody may not start one here', refuse('forbidden', 'your role may not do this'), 'not-allowed', 'You may not start an agent here', []],
    ['the server says something else, and that is said', refuse('conflict', 'The folder of this project is gone'), 'refused', 'It did not start', ['Try again']],
  ] as const)('%s', async (_why, said, id, title, helps) => {
    open({}, said);
    write();
    await act(async () => { fireEvent.click(start()); });
    expect(answer(id)).toEqual([title, helps]);
    if (id === 'refused') expect(screen.getByTestId('start-refused').textContent).toContain('The folder of this project is gone.');
    expect(words().value).toBe(JOB);
  });

  it('none of these answers has a word of the machine, but for what the server said, which is behind a press', async () => {
    for (const said of [refuse('forbidden', 'no anthropic credential is usable'), refuse('limit_exceeded', 'session concurrency cap reached'), refuse('upstream_unavailable', 'the node did not answer within 30 seconds')]) {
      const { container } = open({}, said);
      write();
      await act(async () => { fireEvent.click(start()); });
      container.querySelectorAll('details').forEach((behind) => { expect(behind.open).toBe(false); behind.remove(); });
      expect(retiredWordsIn(container.textContent!)).toEqual([]);
      cleanup();
    }
  });
});

describe('the account is used up', () => {
  /** An app in which these agents of the reader stand at a used-up account. `credentials`: what the server says of the logins. */
  async function among(limited: BoardSession[], over: Partial<NewSessionScreenProps> = {}, credentials?: object) {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { commands } = createFixtureSeam();
    const createEntity = vi.fn(commands.createEntity);
    const terminate = vi.fn(async () => ({}));
    const spawn = vi.fn(async () => STARTED);
    const onSessionReady = vi.fn();
    const fake = fakeSeam([], { v2: true });
    Object.assign(fake.seam, { connections: vi.fn(async () => ({ items: [], nextCursor: null })), credentials });
    Object.assign(fake.seam.commands, {
      terminate, resume: vi.fn(), complete: vi.fn(), work: vi.fn(), completeSession: vi.fn(),
      workBoard: workPort({ board: async () => board(limited), more: async (_space, ids) => limited.filter((s) => ids.includes(s.id)).map((s) => record(s, ME, { stoppedBy: 'provider_limit', limitEndsAt: back(-3 * 24 * 60) })) }),
    });
    const view = render(
      <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME.id} delayMs={0}>
        <NewSessionScreen spaceId={FIXTURE_SPACE_ID as SpaceId} commands={{ createEntity }} spawn={spawn} onSessionReady={onSessionReady}
          launch={{ teammates: [MATE, { ...MATE, id: 'tm-iris', name: 'iris' }], projects: [{ id: 'pj-shop', name: 'shop', trusted: true, detail: '', selectedByDefault: true }] }} {...over} />
      </AttentionProvider>,
    );
    await act(async () => {});
    return { ...view, createEntity, terminate, spawn, onSessionReady };
  }
  const stuck = (n: number, over: Partial<BoardSession> = {}) => session(n, { status: 'idle', statusSince: back(800), ...over });

  it('is said before the press, with until when and what helps. tm8 only knows it from another agent, so the press stays possible', async () => {
    const { spawn, ...view } = await among([stuck(1)]);
    write();
    const it = await screen.findByTestId('start-used-up');
    expect(it.textContent).toMatch(/^The Claude account is used up until .+\d\d:\d\dAn agent on .+ would stop at its first step\./);
    expect(within(it).getAllByRole('button').map((b) => b.textContent)).toEqual(['Choose another model', 'Use another login']);
    expect(start().getAttribute('aria-disabled')).toBeNull();
    // A model of another account has nothing to do with it.
    await press('Choose another model');
    // Those of the same account say until when, and cannot be taken.
    fireEvent.click(screen.getByTestId('nsx-model-all'));
    expect(screen.getByTestId('nsx-model-menu').textContent).toMatch(/Used up until [A-Z][a-z]+ \d+/);
    pickModel(view, 'grok-4.7', 'nsx-model');
    expect(screen.queryByTestId('start-used-up')).toBeNull();
    await act(async () => { fireEvent.click(start()); });
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ model: 'grok-4.7' }));
  });

  it('no login anywhere for this model is known before the press, and then nothing is written down for it', async () => {
    const none = { provider: 'anthropic', connected: false, status: 'not_connected' };
    const { createEntity } = await among([], {}, {
      status: async () => ({ providers: [none] }),
      space: { readiness: async () => ({ canLaunch: { providers: { anthropic: { ready: false, activeCredentials: 0 } } } }), policy: async () => ({ providers: [{ provider: 'anthropic', allowedSources: ['member', 'space'] }], node: [] }) },
    });
    write();
    const it = await screen.findByTestId('start-no-login');
    expect(it.textContent).toContain('There is no Claude login to start it withYou have none, this space has none, and the one of this server is not for this space.');
    expect(within(it).getAllByRole('button').map((b) => b.textContent)).toEqual(['Connect a login', 'Choose another model']);
    fireEvent.click(start());
    expect(createEntity).not.toHaveBeenCalled();
  });

  it('one that stopped goes on with another model: a new agent on the same task, by the same teammate, and the old one ends', async () => {
    const task = { id: '00000000-0000-4000-9000-000000000099', title: 'Draw the map', status: 'working' };
    askToStart({ from: [{ id: session(1).id, name: 'Draw the map', taskId: task.id, teamMemberId: 'tm-iris' }], open: 'model' });
    const { createEntity, spawn, terminate, onSessionReady, ...view } = await among([stuck(1, { task, tasks: 1 })]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Go on with “Draw the map”');
    // Nothing on the screen names it by its id.
    expect(document.body.textContent).not.toContain(session(1).id);
    expect(words().value).not.toContain(session(1).id);
    // It opens on the choice that somebody came for.
    expect(screen.getByTestId('nsx-model-menu')).toBeTruthy();
    pickModel(view, 'grok-4.7', 'nsx-model');
    await act(async () => { fireEvent.click(start()); });
    expect(createEntity).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'grok-4.7', teamMemberId: 'tm-iris', taskIds: [task.id], promptExtra: expect.stringContaining(`tm8 session transcript ${session(1).id}`) }));
    expect(terminate).toHaveBeenCalledWith(session(1).id, expect.objectContaining({ outcome: 'stop' }));
    expect(onSessionReady).toHaveBeenCalledWith(STARTED);
  });

  it('three that stopped go on with one press, each with its own teammate, and when one does not start the others are not started twice', async () => {
    askToStart({ from: [1, 2, 3].map((n) => ({ id: session(n).id, name: `Work ${n}`, taskId: null, teamMemberId: n === 2 ? 'tm-iris' : MATE.id })), open: 'model' });
    const { createEntity, spawn, terminate } = await among([stuck(1), stuck(2), stuck(3)]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Go on with the work of 3 agents');
    expect(screen.getByTestId('nsx-team').textContent).toBe('The same as before');
    spawn.mockResolvedValueOnce(STARTED).mockRejectedValueOnce(new CollabError('limit_exceeded', 'session concurrency cap reached'));
    await act(async () => { fireEvent.click(start()); });
    expect(screen.getByTestId('start-no-place').textContent).toContain('1 of 3 have started, and the others start when you try again.');
    await press('Try again');
    const calls = spawn.mock.calls as unknown as [ExecutionSpawnInput][];
    expect(calls.map(([input]) => [input.title, input.teamMemberId])).toEqual([['Work 1', MATE.id], ['Work 2', 'tm-iris'], ['Work 2', 'tm-iris'], ['Work 3', MATE.id]]);
    expect(createEntity).toHaveBeenCalledTimes(3);
    expect(terminate.mock.calls.map((call) => (call as unknown[])[0])).toEqual([1, 2, 3].map((n) => session(n).id));
    expect(navigate).toHaveBeenCalledWith({ view: 'agents', page: 'list' });
  });
});
