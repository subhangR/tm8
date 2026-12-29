// @vitest-environment jsdom
/**
 * HOME: what needs the person, one box for a chat or an agent, the tasks that were touched last, the agents. Each list
 * shows a few rows, how many there are, and one door. Nothing on it is an id, a status of the machine or the identifier of
 * a model.
 *
 * What needs the person and the agents come through `useNeedsYou` as in the app. The two ways of the box are drawn by
 * their own folders and stand here as a plain field, with the properties Home gives them.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { AttentionRequest, BoardSession, EntityId, EntitySummary } from '@tm8/contract';
import { board, cutOff, finished, session, workPort } from '../agents-board/work-board.testkit';
import { AttentionApiProvider, type AttentionApi, type AttentionQueueRow } from '../attention';
import { NeedsYouProvider } from '../attention/needs-you-store';
import { AGENT_TYPE, CHATS_ROOT_LIST_KIND, retiredWordsIn, TASK_TYPE } from '../domain';
import { sessionExited, sessionFailed, sessionLive, sessionStale, taskQueued } from '../fixtures';
import type { GateData } from '../views/useGateData';
import { Home } from './Home';
import { SetupNotice } from './SetupNotice';

interface BoxProps { text: string; onTextChange(text: string): void; autoFocus?: boolean; bare?: boolean; onStarted?(id: EntityId): void; onSessionReady?(id: EntityId): void }
const boxes = vi.hoisted(() => ({ chat: null as unknown, agent: null as unknown }));
vi.mock('../chat-home', () => ({
  NewChatBox: (props: BoxProps) => {
    boxes.chat = props;
    return <textarea aria-label="Message" value={props.text} onChange={(event) => props.onTextChange(event.target.value)} />;
  },
}));
vi.mock('../new-session', () => ({
  NewSessionScreen: (props: BoxProps) => {
    boxes.agent = props;
    return <textarea aria-label="What should it do?" value={props.text} onChange={(event) => props.onTextChange(event.target.value)} />;
  },
}));

const ID = '019f0000-0000-7000-8000-0000000000aa';
const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const ask = (n: number, over: Partial<AttentionRequest> = {}): AttentionQueueRow => {
  const primary = {
    id: `ask-${n}`, entityId: `task-${n}`, reason: `Question ${n}?`, createdAt: minutes(n * 10), origin: 'agent',
    requestedBy: { id: 'forge', kind: 'team_member', displayName: 'Forge', avatar: null, role: null, ownerMemberId: null, isAgent: true }, ...over,
  } as unknown as AttentionRequest;
  return { rootId: `task-${n}`, title: null, kind: 'task', primary, requests: [primary] } as unknown as AttentionQueueRow;
};
const task = (n: number, status: string, over: Partial<EntitySummary> = {}): EntitySummary =>
  ({ ...taskQueued, id: `task-row-${n}`, title: `Task ${n}`, activityAt: minutes(n * 5), state: { ...taskQueued.state, status }, ...over }) as EntitySummary;

interface World {
  asks?: AttentionQueueRow[];
  attention?: Partial<AttentionApi>;
  tasks?: EntitySummary[];
  working?: EntitySummary[];
  ended?: EntitySummary[];
  /** How many there are by the server; undefined: it has not said. */
  totals?: { tasks?: number | undefined; working?: number; ended?: number };
  loading?: boolean;
  live?: string;
  /** The agents of a server that has their page. Absent: it has none. */
  agents?: BoardSession[] | 'silent';
  setup?: ComponentProps<typeof Home>['setup'];
  /** Who looks. */
  viewer?: string;
}
function mount({ asks = [], attention = {}, tasks = [], working = [], ended = [], totals = {}, loading = false, live = 'live', agents, setup, viewer = 'me' }: World = {}) {
  const isWorking = (filter: unknown) => (filter as { sessionStatus: string[] }).sessionStatus.includes('running');
  const api = { status: 'ready', viewerId: 'me', queue: () => asks, nameOf: () => null, readNames: vi.fn(), refresh: vi.fn(), ...attention } as unknown as AttentionApi;
  const port = agents && workPort(agents === 'silent' ? {} : { board: async () => board(agents), doing: async () => new Map([[agents[0]!.id, { step: { words: 'Writes the second draft' }, helpers: 0 }]]) as never });
  const read = vi.fn((kind: string) => (filter: unknown) => (kind === TASK_TYPE ? tasks : isWorking(filter) ? working : ended));
  const data = {
    spaceId: 'sp-home', seam: { commands: port ? { workBoard: port } : {} }, spawn: vi.fn(), launch: {}, skillOptions: undefined, nodeKey: 'local', viewerActor: { id: viewer, displayName: 'Ada' },
    rowsFor: read,
    pageStateOf: (kind: string) => (filter: unknown) => ({
      hasMore: false, loading,
      total: kind === TASK_TYPE ? ('tasks' in totals ? totals.tasks : tasks.length) : isWorking(filter) ? totals.working ?? working.length : totals.ended ?? ended.length,
    }),
    livenessOf: () => live,
  } as unknown as GateData;
  const doors = { openEntity: vi.fn(), openList: vi.fn(), openNeedsYou: vi.fn(), openAgents: vi.fn() };
  render(
    <AttentionApiProvider api={api}>
      <NeedsYouProvider seam={data.seam as never} spaceId="sp-home">
        <Home data={data} doors={doors} setup={setup} />
      </NeedsYouProvider>
    </AttentionApiProvider>,
  );
  return { doors, api };
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const part = (name: string) => within(screen.getByRole('region', { name }));
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

beforeEach(() => window.sessionStorage.clear());
afterEach(cleanup);

describe('Home', () => {
  it('stands in its order: what needs the person, the box, the tasks, the agents', () => {
    mount({ asks: [ask(1)], tasks: [task(1, 'working')], working: [sessionLive], ended: [sessionExited] });
    const order = [...screen.getByTestId('home').querySelectorAll('section')].map((section) => section.getAttribute('data-testid'));
    expect(order).toEqual(['home-needs-you', 'home-box', 'home-tasks', 'home-working', 'home-ended']);
    expect(headings()).toEqual(['Needs you 1', 'Tasks 1', 'Working 1', 'Ended 1']);
  });

  it('shows no id, no status of the machine and no identifier of a model', () => {
    mount({
      asks: [ask(1, { reason: `Merge ${ID} now?` })], tasks: [task(1, 'in_review', { title: ID })],
      working: [{ ...sessionLive, title: ID }, sessionStale], ended: [sessionFailed, sessionExited], live: 'stale',
    });
    const said = document.body.textContent!;
    expect(said).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
    expect(said).not.toMatch(/claude-|gpt-|running|exited|spawning|stale|unverified|in_review/i);
    expect(said).toContain('An agent without a name');
    expect(said).toContain('A task without a name');
    expect(said).toContain('Merge one without a name now?');
    expect(retiredWordsIn(said)).toEqual([]);
  });
});

describe('what needs the person', () => {
  it('is the question, who asks and since when; three of them, how many there are, and one door', () => {
    const { doors } = mount({ asks: [1, 2, 3, 4, 5, 6, 7].map((n) => ask(n)) });
    const needs = part('Needs you 7');
    const rows = needs.getAllByTestId('home-ask');
    expect(rows).toHaveLength(3);
    expect(rows[1]!.textContent).toContain('Question 2?');
    expect(rows[1]!.textContent).toContain('Forge · 20 min');
    fireEvent.click(within(rows[1]!).getByRole('button'));
    expect(doors.openNeedsYou).toHaveBeenLastCalledWith('task-2');
    fireEvent.click(needs.getByRole('button', { name: 'See all' }));
    expect(doors.openNeedsYou).toHaveBeenLastCalledWith(null);
  });

  it('the first one has a form of its own, with its face, and who and since when under it', () => {
    mount({ asks: [1, 2, 3].map((n) => ask(n)) });
    const rows = part('Needs you 3').getAllByTestId('home-ask');
    expect(rows.map((row) => row.hasAttribute('data-first'))).toEqual([true, false, false]);
    expect(rows[0]!.querySelector('.kit-avatar')).toBeTruthy();
    expect(rows[0]!.querySelector('.kit-row__detail')?.textContent).toBe('Forge · 10 min');
  });

  it('has the one plate of the page only while something waits', () => {
    mount({ asks: [ask(1), ask(2)] });
    expect(document.querySelectorAll('.kit-plate')).toHaveLength(1);
    expect(document.querySelector('.kit-plate')!.textContent).toMatch(/^Needs you 2.*Question 1\?/);
    expect(document.querySelector('.kit-plate')!.textContent).not.toContain('Question 2?');
    cleanup();
    mount();
    expect(document.querySelector('.kit-plate')).toBeNull();
  });

  it('says in one line that nothing waits, with no heading, no number and no door: the box is then the first thing', () => {
    mount();
    const needs = part('Needs you');
    expect(needs.getByText('Nothing is waiting for you.')).toBeTruthy();
    expect(needs.queryByRole('button')).toBeNull();
    expect(needs.queryByRole('heading')).toBeNull();
  });

  it.each([['it is still being read', { status: 'loading' as const }], ['it is not known who looks', { viewerId: null }]])(
    'does not say that nothing waits while %s',
    (_, attention) => {
      mount({ attention });
      expect(screen.queryByText('Nothing is waiting for you.')).toBeNull();
      expect(part('Needs you').getByText('Loading')).toBeTruthy();
    },
  );

  it('says that it could not be read, that something may wait, and tries again', () => {
    const { api } = mount({ attention: { status: 'error' } });
    const alert = within(screen.getByRole('alert'));
    expect(alert.getByText('What waits for you could not be loaded')).toBeTruthy();
    expect(alert.getByText('Something may be waiting all the same.')).toBeTruthy();
    fireEvent.click(alert.getByRole('button', { name: 'Try again' }));
    expect(api.refresh).toHaveBeenCalledOnce();
  });
});

describe('the box', () => {
  const chat = () => boxes.chat as BoxProps;
  const agent = () => boxes.agent as BoxProps;
  const way = (name: string) => screen.getByRole('tab', { name });

  it('is a chat, and does not take the keyboard when Home opens', () => {
    mount();
    expect(way('Chat').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByLabelText('Message')).toBeTruthy();
    expect(screen.queryByLabelText('What should it do?')).toBeNull();
    expect(chat().autoFocus).toBe(false);
  });

  it('one press makes it an agent that starts, with the same words, and the keyboard in the box', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Check the sign-in page' } });
    fireEvent.click(way('Start an agent'));
    expect((screen.getByLabelText('What should it do?') as HTMLTextAreaElement).value).toBe('Check the sign-in page');
    expect(agent()).toMatchObject({ bare: true, autoFocus: true });
    fireEvent.click(way('Chat'));
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Check the sign-in page');
  });

  it.each(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'])('the arrow keys change the way too, beside each other or one under the other: %s', (key) => {
    mount();
    fireEvent.keyDown(way('Chat'), { key });
    expect(way('Start an agent').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(way('Start an agent'));
  });

  it('keeps the words and the way while the person looks at something else, and for nobody else', () => {
    mount();
    fireEvent.click(way('Start an agent'));
    fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Write the notes' } });
    cleanup();
    mount({ viewer: 'somebody-else' });
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
    cleanup();
    mount();
    expect((screen.getByLabelText('What should it do?') as HTMLTextAreaElement).value).toBe('Write the notes');
  });

  it.each([
    ['a chat', 'Chat', () => chat().onStarted!('new-chat' as EntityId), CHATS_ROOT_LIST_KIND, 'new-chat'],
    ['an agent', 'Start an agent', () => agent().onSessionReady!('new-agent' as EntityId), AGENT_TYPE, 'new-agent'],
  ])('opens %s once it is there, and forgets the words', (_, name, start, kind, id) => {
    const { doors } = mount();
    fireEvent.click(way(name));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Go' } });
    act(start);
    expect(doors.openEntity).toHaveBeenCalledExactlyOnceWith(kind, id);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('the tasks', () => {
  it('are the three that were touched last: what it is called, where it stands, and since when', () => {
    const { doors } = mount({ tasks: [task(1, 'working'), task(2, 'blocked'), task(3, 'done'), task(4, 'open')], totals: { tasks: 1208 } });
    const tasks = part('Tasks 1,208');
    const rows = tasks.getAllByTestId('home-task');
    expect(rows.map((row) => row.textContent)).toEqual(['Task 1In progress · 5 min', 'Task 2Blocked · 10 min', 'Task 3Done · 15 min']);
    fireEvent.click(within(rows[0]!).getByRole('button'));
    expect(doors.openEntity).toHaveBeenCalledExactlyOnceWith(TASK_TYPE, 'task-row-1');
    fireEvent.click(tasks.getByRole('button', { name: 'See all' }));
    expect(doors.openList).toHaveBeenCalledExactlyOnceWith(TASK_TYPE);
  });

  it('have no number while the server has not said one, and still a way to all of them', () => {
    mount({ tasks: [task(1, 'open')], totals: { tasks: undefined } });
    expect(part('Tasks').getByRole('button', { name: 'See all' })).toBeTruthy();
  });

});

describe('the agents, as their own page has them', () => {
  const working = Array.from({ length: 7 }, (_, i) => session(i + 1));
  const over = Array.from({ length: 6 }, (_, i) => session(20 + i, finished));

  it('three that work, the last that ended, and the numbers that stand on that page', async () => {
    const { doors } = mount({ agents: [...working, ...over] });
    await settle();
    expect(headings()).toEqual(['Tasks', 'Working 7', 'Ended 6']);
    expect(part('Working 7').getAllByTestId('home-agent')).toHaveLength(3);
    expect(part('Ended 6').getAllByTestId('home-agent')).toHaveLength(1);
    fireEvent.click(part('Working 7').getByText('Work 1'));
    expect(doors.openEntity).toHaveBeenCalledExactlyOnceWith(AGENT_TYPE, working[0]!.id);
    fireEvent.click(part('Ended 6').getByRole('button', { name: 'See all' }));
    expect(doors.openAgents).toHaveBeenCalledOnce();
  });

  it('what broke stands before the last that ended, two of it at most', async () => {
    const broke = (n: number) => session(40 + n, { ...cutOff, endedAt: new Date(Date.parse(finished.endedAt) - (9 + n) * 3_600_000).toISOString() });
    mount({ agents: [...over, broke(0), broke(1), broke(2)] });
    await settle();
    const rows = part('Ended 9').getAllByTestId('home-agent');
    expect(rows.map((row) => row.querySelector('.kit-row__title')!.textContent)).toEqual(['Work 40', 'Work 41', expect.stringMatching(/^Work 2\d$/)]);
  });

  it('says of one that works what it does right now', async () => {
    mount({ agents: working });
    await settle();
    const row = part('Working 7').getByText('Work 1').closest('[data-testid="home-agent"]')!;
    expect(row.querySelector('.kit-state')?.textContent).toBe('Writes the second draft');
  });

  it('an agent that asks something stands above, and in no other list', async () => {
    const [asking] = working;
    mount({ asks: [ask(1, { sourceWorkSessionId: asking!.id } as never)], agents: working });
    await settle();
    expect(headings()).toEqual(['Needs you 1', 'Tasks', 'Working 6', 'Ended']);
    expect(part('Working 6').queryByText('Work 1')).toBeNull();
  });

  it('says that they could not be loaded, once, and that they go on', async () => {
    mount({ agents: 'silent' });
    await settle();
    const alert = within(screen.getByRole('alert'));
    expect(alert.getByText('The agents could not be loaded')).toBeTruthy();
    expect(screen.queryByText('No agent is working.')).toBeNull();
  });
});

describe('the agents of a server without their page', () => {
  const many = (row: EntitySummary, count: number) => Array.from({ length: count }, (_, i) => ({ ...row, id: `${row.id}-${i}`, title: `Job ${i + 1}` }));

  it('three that work and the last that ended, each list with its full count and one door to all of them', () => {
    const { doors } = mount({ working: many(sessionLive, 5), ended: many(sessionExited, 5), totals: { working: 8, ended: 2546 } });
    const working = part('Working 8');
    const ended = part('Ended 2,546');
    expect(working.getAllByTestId('home-agent')).toHaveLength(3);
    expect(ended.getAllByTestId('home-agent')).toHaveLength(1);
    fireEvent.click(working.getByRole('button', { name: 'See all' }));
    fireEvent.click(ended.getByRole('button', { name: 'See all' }));
    expect(doors.openAgents).toHaveBeenCalledTimes(2);
    fireEvent.click(ended.getByText('Job 1'));
    expect(doors.openEntity).toHaveBeenCalledExactlyOnceWith(AGENT_TYPE, `${sessionExited.id}-0`);
  });

  it('says Working only of what is confirmed, and Checking of the rest', () => {
    mount({ working: [sessionLive] });
    expect(part('Working 1').getByText('Working', { selector: '.kit-state' })).toBeTruthy();
    cleanup();
    mount({ working: [sessionLive], live: 'unknown' });
    expect(part('Working 1').getByText('Checking')).toBeTruthy();
  });

  it('says of a login that was refused that it does not work, and not that somebody disconnected it', () => {
    mount({ working: [{ ...sessionLive, state: { ...sessionLive.state, status: 'idle', stoppedBy: 'login_failed' } } as EntitySummary] });
    expect(part('Working 1').getByText('Login does not work')).toBeTruthy();
  });

  it('says when nothing works, and does not say it while the list is being read', () => {
    mount();
    expect(part('Working').getByText('No agent is working.')).toBeTruthy();
    expect(part('Ended').getByText('No agent has ended yet.')).toBeTruthy();
    cleanup();
    mount({ loading: true });
    expect(screen.queryByText('No agent is working.')).toBeNull();
  });
});

describe('the first run', () => {
  it('is one line with one thing to do, and can be put off', () => {
    const offer = { missing: 'login' as const, open: vi.fn(), later: vi.fn() };
    mount({ setup: <SetupNotice offer={offer} />, asks: [ask(1)], ended: [sessionExited] });
    const line = within(screen.getByTestId('home-setup'));
    /* What needs the person comes first, and the lists too: this can wait. */
    expect(screen.getByTestId('home-ended').compareDocumentPosition(screen.getByTestId('home-setup')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.getByText('No login is connected')).toBeTruthy();
    fireEvent.click(line.getByRole('button', { name: 'Connect a login' }));
    expect(offer.open).toHaveBeenCalledOnce();
    fireEvent.click(line.getByRole('button', { name: 'Not now' }));
    expect(offer.later).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('of GitHub says for whom it is, so that whoever has no code can leave it', () => {
    mount({ setup: <SetupNotice offer={{ missing: 'github', open: vi.fn(), later: vi.fn() }} /> });
    expect(screen.getByTestId('home-setup').textContent).toContain('You need it only when agents work on code');
  });

  it('is not there once everything is connected', () => {
    mount({ setup: <SetupNotice offer={null} /> });
    expect(screen.queryByTestId('home-setup')).toBeNull();
  });
});
