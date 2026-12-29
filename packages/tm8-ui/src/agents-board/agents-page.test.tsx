// @vitest-environment jsdom
/** THE AGENTS, on given answers: three lists with one line for each, what is folded, what a press does, and that nothing here says more than the server does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionRequest, BoardSession, EntityId, EntitySummary } from '@tm8/contract';
import { AttentionProvider, useNeedsYou } from '../attention';
import { fakeSeam, req, SPACE } from '../attention/fake-attention-seam.test-support';
import { READ_MS } from '../attention/use-read';
import { retiredWordsIn } from '../domain/words';
import { takeStartRequest } from '../new-session/start-request';
import type { AgentsPage } from '../routes/types';
import { acceptDoes } from './AgentNeeds';
import { AgentsScreen } from './AgentsScreen';
import { workReads } from './reads';
import type { WorkDoors } from './view';
import { ME, NOW, OTHER, ask, back, board, cutOff, failing, finished, list, record, row, session, workPort } from './work-board.testkit';

const DAY = 24 * 60;
const doors = {
  openEntity: vi.fn(), openPage: vi.fn(), openSteps: vi.fn(), bringBack: vi.fn(async () => undefined), letGo: vi.fn(async () => undefined),
  requests: { openEntity: vi.fn(), openView: vi.fn(), memberName: (id: string) => (id === OTHER.id ? 'Noor' : null) },
} satisfies WorkDoors;
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const MATE = { id: 'a-teammate', ownerMemberId: ME.id };
const idle = (since = 11) => ({ status: 'idle', statusSince: back(since) }) as const;
interface Options { /** What else the server has. */ seam?: object; page?: AgentsPage; sessionId?: string; answers?: Parameters<typeof workPort>[0]; requests?: AttentionRequest[]; records?: (s: BoardSession) => EntitySummary; ended?: number; total?: number }

/** One page of a Space with these agents, in an app that also counts what needs the reader. */
async function show(sessions: BoardSession[], { page = 'list', sessionId, answers = {}, requests = [], records = (s) => record(s), seam = {}, ...some }: Options = {}) {
  const more = vi.fn(async (_space: string, ids: readonly string[]) => sessions.filter((s) => ids.includes(s.id)).map(records));
  const port = workPort({ board: async () => board(sessions, some), pullRequests: async () => list([]), more, ...answers });
  const fake = fakeSeam(requests, { v2: true });
  const command = () => vi.fn(async (..._given: unknown[]): Promise<unknown> => ({}));
  const commands = { workBoard: port, resume: command(), terminate: command(), complete: command(), work: command(), completeSession: command() };
  Object.assign(fake.seam.commands, commands);
  Object.assign(fake.seam, { connections: vi.fn(async () => ({ items: [], nextCursor: null })) });
  vi.mocked(fake.seam.entity).mockImplementation(async (id) => ({ title: sessions.find((s) => s.id === id)?.title, state: { kind: 'work_session' } }) as never);
  Object.assign(fake.seam, seam);
  const count = { now: -1 };
  function Bar() { const { count: n, ready } = useNeedsYou(); count.now = ready ? n : -1; return null; }
  const view = render(
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME.id} delayMs={0}>
      <Bar /><AgentsScreen reads={workReads(port, SPACE)} page={page} sessionId={sessionId} viewerId={ME.id} who="mira" doors={doors} />
    </AttentionProvider>,
  );
  await waitFor(() => expect(count.now).toBeGreaterThanOrEqual(0));
  await act(async () => {});
  return { ...view, port, more, fake, commands: fake.seam.commands as unknown as typeof commands & { postMessage: ReturnType<typeof vi.fn> }, count };
}
const NEEDS = 'Agents that need you';
const part = (name: string) => screen.getByRole('region', { name });
const has = (name: string) => screen.queryByRole('region', { name }) !== null;
/** The lines of a list: job, how it stands, what follows, whose, and since when. */
const lines = (el: HTMLElement) => [...el.querySelectorAll('.kit-row')].map((r) => [...r.querySelectorAll('.ag-line__name, .kit-state, .ag-line__rest, .ag-who__name, .ag-who time')].map((x) => x.textContent!).filter(Boolean));
const press = (el: HTMLElement, name: string | RegExp) => fireEvent.click(within(el).getByRole('button', { name }));
const open = (el: HTMLElement, name: RegExp) => fireEvent.click([...el.querySelectorAll<HTMLElement>('.kit-row__in')].find((r) => name.test(r.textContent!))!);

describe('the agents stand in three lists, one line each', () => {
  const some = () => [
    session(1), session(2, { ...idle(), title: 'The sale', ask: ask(2, { words: 'Which colour?', entityId: session(2).id }), asks: 1 }),
    session(3, { ...finished, pullRequests: [row(3, failing)].map(({ session: _s, task: _t, tasks: _n, settledAt: _a, ...pr }) => pr), pulls: 1 }), session(4, { ...cutOff, endedAt: back(2 * DAY) }), session(5, idle(40)),
  ];

  it('who needs the reader, who works, and who has ended', async () => {
    const requests = [req({ entityId: session(2).id, assigneeId: ME.id as EntityId, reason: 'Which colour?', createdAt: back(40), id: ask(2).id })];
    const { count } = await show(some(), { requests });
    expect(lines(part(NEEDS))).toEqual([['The sale', 'Asks', 'Which colour?', 'Agent', '40 min'], ['Work 4', 'Crashed', 'Helper 4', '2 days']]);
    expect(lines(part('Working'))).toEqual([['Work 1', 'Working', 'Helper 1', '3 h'], ['Work 5', 'Idle', 'Helper 5', '40 min']]);
    expect(lines(part('Ended'))).toEqual([['Work 3', 'Done', 'Its pull request needs a fix', 'Helper 3', '2 h']]);
    expect(part(NEEDS).querySelector('h2')!.textContent).toBe('Agents that need you 2');
    // The number on the bar is the number of this list.
    expect(count.now).toBe(2);
  });

  it('nobody needs the reader: there is no list for it', async () => {
    await show([session(1), session(2, finished)]);
    expect([has(NEEDS), has('Working'), has('Ended')]).toEqual([false, true, true]);
  });

  it('the step that each takes comes when it is known, and nobody waits for it', async () => {
    let known: (doing: Map<string, { step: { words: string; at: string } | null; helpers: number }>) => void = () => undefined;
    await show([session(1)], { answers: { doing: () => new Promise((done) => { known = done; }) } });
    expect(lines(part('Working'))[0]![1]).toBe('Working');
    await act(async () => { known(new Map([[session(1).id, { step: { words: 'Runs the tests', at: back(1) }, helpers: 6 }]])); });
    expect(lines(part('Working'))).toEqual([['Work 1', 'Runs the tests, 6 helpers', 'Helper 1', '3 h']]);
    // Whoever hears the list hears that it works.
    expect(part('Working').querySelector('.ag-line')!.textContent).toContain('Working');
  });

  it('a press on one opens its page', async () => {
    await show([session(1), session(2, finished)]);
    open(part('Working'), /Work 1/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(1).id, 'work_session');
    open(part('Ended'), /Work 2/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(2).id, 'work_session');
  });

  it('starts another one from here, and leads to the pull requests with what is to do there', async () => {
    await show([session(1)], { answers: { pullRequests: async () => list([row(7), row(8, failing), row(9, failing)]) } });
    press(document.body, 'Start an agent');
    expect(doors.requests.openView).toHaveBeenLastCalledWith({ view: 'newSession' });
    expect(document.querySelector('.al-pulls')!.textContent).toBe('Pull requests 1 is ready to merge, 2 need a fix');
    press(document.body, 'Pull requests');
    expect(doors.openPage).toHaveBeenLastCalledWith('pull-requests');
  });

  it('has no retired word on it', async () => {
    const { container } = await show(some(), { ended: 300 });
    press(part('Ended'), /Work 3/);
    expect(retiredWordsIn(container.textContent!)).toEqual([]);
  });
});

describe('150 agents stay readable', () => {
  const many = () => [
    ...Array.from({ length: 5 }, (_, i) => session(i + 1, { ...cutOff, endedAt: back(60 + i) })),
    ...Array.from({ length: 14 }, (_, i) => session(i + 10, i < 7 ? {} : idle(i))),
    ...Array.from({ length: 131 }, (_, i) => session(i + 30, { ...finished, endedAt: back(200 + i * 40) })),
  ];

  it('what has ended is folded after the newest five, and every one is one press away, by its day', async () => {
    await show(many());
    // The five that broke stand in the first list, and are not counted twice.
    expect(part('Ended').querySelector('h2')!.textContent).toBe('Ended 131');
    expect(lines(part('Ended'))).toHaveLength(5);
    expect(lines(part('Ended')).map(([name]) => name)).toEqual(['Work 30', 'Work 31', 'Work 32', 'Work 33', 'Work 34']);
    press(part('Ended'), 'Show all 131');
    expect(lines(part('Ended'))).toHaveLength(131);
    expect([...part('Ended').querySelectorAll('h3')].map((h) => h.textContent).slice(0, 2)).toEqual(['Today', 'Yesterday']);
    press(part('Ended'), 'Show the first 5');
    expect(lines(part('Ended'))).toHaveLength(5);
  });

  it('of those that work twelve are read from the top', async () => {
    await show(many());
    expect(lines(part('Working'))).toHaveLength(12);
    press(part('Working'), 'Show all 14');
    expect(lines(part('Working'))).toHaveLength(14);
    // One line each: no row has a second one of its own.
    expect(part('Working').querySelector('[data-two]')).toBeNull();
  });

  it('says so when more ended than are here', async () => {
    await show([session(1, finished), ...Array.from({ length: 6 }, (_, i) => session(i + 2, finished))], { ended: 1812 });
    expect(part('Ended').querySelector('h2')!.textContent).toBe('Ended 1,812');
    press(part('Ended'), /^Show all/);
    expect(part('Ended').textContent).toContain('1,812 ended since');
    expect(part('Ended').textContent).toContain('The search finds the others.');
  });

  it('says how many ended since the reader last looked', async () => {
    localStorage.setItem('tm8.agents-looked.v1.mira', JSON.stringify({ before: null, seen: NOW - 60 * 60_000 }));
    await show([session(1, { ...finished, endedAt: back(5) }), session(2, { ...finished, endedAt: back(200) })]);
    expect(part('Ended').textContent).toMatch(/1 since you last looked, today at \d\d:\d\d/);
  });
});

describe('the records that the board leaves out', () => {
  it('are asked for in one call, whatever the number of agents, and only for those that need it', async () => {
    const { more } = await show([...Array.from({ length: 40 }, (_, i) => session(i + 1, { ...cutOff, endedAt: back(60 + i) })), session(50), session(51, finished), session(52, idle()), session(53, { status: 'exited', outcome: 'stopped', endedKind: 'stopped_by_operator', endedAt: back(5) })]);
    // Once for what may need the reader, and once more for the names of those who stopped one, on the page that says them.
    expect(more.mock.calls.length).toBeLessThanOrEqual(2);
    const ids = new Set(more.mock.calls.flatMap(([, all]) => all));
    expect(ids.size).toBe(42);
    expect([ids.has(session(50).id), ids.has(session(51).id)]).toEqual([false, false]);
  });

  it('when that call fails the lists stand all the same: a broken agent has its word, without the name of its starter, and is not counted as the reader’s', async () => {
    const more = vi.fn(async () => { throw new Error('the server is busy'); });
    const { count } = await show([session(1, { ...cutOff, endedKind: 'out_of_memory' }), session(2)], { answers: { more } });
    expect(more).toHaveBeenCalled();
    expect([has(NEEDS), count.now]).toEqual([false, 0]);
    expect(lines(part('Ended'))).toEqual([['Work 1', 'Crashed: out of memory', 'Helper 1', '30 min']]);
    expect(lines(part('Working'))[0]![0]).toBe('Work 2');
  });

  it('are kept current by the events of the Space: an account that is used up is seen at once', async () => {
    const quiet = session(1, idle());
    const { port, count } = await show([quiet]);
    expect(lines(part('Working'))[0]![1]).toBe('Idle');
    await act(async () => { port.agent(record(quiet, MATE, { stoppedBy: 'provider_limit', limitEndsAt: back(-DAY) })); });
    expect(lines(part(NEEDS))[0]!.slice(0, 2)).toEqual(['Work 1', 'Account used up']);
    expect(count.now).toBe(1);
  });
});

describe('what needs the reader is done where it stands', () => {
  const restarted = (s: BoardSession) => record(s, MATE, { stoppedBy: 'restart', cameBackAt: back(4) });

  it('one press tells all that a restart cut off to go on, and first to look at what they left behind', async () => {
    const { commands } = await show([session(1, idle()), session(2, idle())], { records: restarted });
    expect(lines(part(NEEDS))[0]!.slice(0, 2)).toEqual(['2 agents', 'Cut off by a restart']);
    await act(async () => { press(part(NEEDS), /^Tell them to go on/); });
    expect(commands.postMessage.mock.calls.map(([input]) => input.anchorIds)).toEqual([[session(1).id], [session(2).id]]);
    const said = commands.postMessage.mock.calls[0]![0].body as string;
    expect(said.indexOf('First look at what is on disk')).toBeGreaterThan(0);
    expect(said.indexOf('go on where you stopped')).toBeGreaterThan(said.indexOf('First look'));
  });

  /* The item leaves with the press, and without a word nobody knows whether it was heard. */
  it('what became of it is said where the item stood, until the next press', async () => {
    const some = [session(1, idle()), session(2, idle()), session(3, { ...cutOff, title: 'The import' }), session(4, { ...idle(), title: 'The map', task: { id: row(4).task!.id, title: 'Draw it', status: 'in_review' }, tasks: 1 })];
    await show(some, { records: (s) => (s.id === session(1).id || s.id === session(2).id ? restarted(s) : record(s)) });
    const said = () => part(NEEDS).querySelector('.ny-said')!.textContent;
    expect([said(), part(NEEDS).querySelector('.ny-said')!.getAttribute('role')]).toEqual(['', 'status']);
    await act(async () => { press(part(NEEDS), /^Tell them to go on/); });
    expect(said()).toBe('2 agents were told to go on.');
    await act(async () => { press(part(NEEDS), /^Start again: The import/); });
    expect(said()).toBe('The import was started again.');
    open(part(NEEDS), /The map/);
    expect(said()).toBe('');
    await act(async () => { press(part(NEEDS), 'Accept'); });
    expect(said()).toBe('The map was accepted.');
    open(part(NEEDS), /The import/);
    await act(async () => { press(part(NEEDS), 'Let it go'); });
    expect(said()).toBe('The import counts as stopped now.');
    open(part(NEEDS), /2 agents/);
    press(part(NEEDS), 'Stop all 2');
    await act(async () => { press(within(part(NEEDS)).getByRole('group', { name: /^Stop 2/ }), 'Stop all 2'); });
    expect(said()).toBe('2 agents were stopped.');
  });

  it('one press starts a broken one again, and tells it the same', async () => {
    const { commands } = await show([session(1, cutOff)]);
    await act(async () => { press(part(NEEDS), /^Start again/); });
    expect(commands.resume).toHaveBeenCalledWith(session(1).id, expect.anything());
    expect(commands.postMessage).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [session(1).id], body: expect.stringContaining('First look at what is on disk') }));
  });

  it('what the server says against it stands beside the button', async () => {
    const { commands } = await show([session(1, cutOff)]);
    commands.resume.mockRejectedValueOnce(new Error('The folder of this agent is gone.'));
    await act(async () => { press(part(NEEDS), /^Start again/); });
    expect(within(part(NEEDS)).getByRole('alert').textContent).toBe('The folder of this agent is gone.');
    expect(commands.postMessage).not.toHaveBeenCalled();
  });

  it('a question is answered in the list', async () => {
    const requests = [req({ entityId: session(1).id, assigneeId: ME.id as EntityId, reason: 'Which colour?', createdAt: back(40), id: 'r1' })];
    const { fake, count } = await show([session(1, { ...idle(), ask: ask(1, { id: 'r1' }), asks: 1 })].map((s) => ({ ...s, ask: { ...s.ask!, id: 'r1' } })), { requests, answers: { board: async () => ({ ...board([session(1, idle())]), sessions: [{ ...session(1, idle()), ask: { ...ask(1), id: 'r1' }, asks: 1 }] }) } });
    press(part(NEEDS), /^Answer/);
    vi.setSystemTime(NOW + READ_MS);
    fireEvent.change(within(part(NEEDS)).getByRole('textbox'), { target: { value: 'blue' } });
    await act(async () => { press(part(NEEDS), 'Send the answer'); });
    expect(fake.resolveAttention).toHaveBeenCalledWith(session(1).id, expect.objectContaining({ resolutionNote: 'blue' }));
    await waitFor(() => expect(count.now).toBe(0));
    expect(has(NEEDS)).toBe(false);
  });
});

describe('finished work is looked at and answered in one place', () => {
  const TASK = { id: '00000000-0000-4000-9000-000000000099', title: 'Draw the map', status: 'in_review' };
  const done = session(1, { ...idle(), title: 'The map', task: TASK, tasks: 1 });
  const work = (over: object = {}) => ({ type: 'working_on', source: { id: done.id }, target: { id: TASK.id, title: TASK.title, version: 7, state: { kind: 'task', status: TASK.status }, ...over } });
  /** What it left behind: its last words, its task with what that asks for, and one changed file. */
  const look = async () => {
    const got = await show([done], { seam: {
      connections: vi.fn(async () => ({ items: [work()], nextCursor: null })),
      transcript: vi.fn(async () => ({ available: true, entries: [{ source: 'assistant', at: back(12), text: 'The map is drawn, with every gap as a gap.', truncated: false }], olderCursor: null })),
      gitDiff: vi.fn(async () => ({ available: true, stat: { filesChanged: 1, additions: 12, deletions: 2 }, files: [{ path: 'src/map.ts', additions: 12, deletions: 2 }] })),
      entity: vi.fn(async () => ({ id: TASK.id, title: TASK.title, state: { kind: 'task' }, content: { kind: 'task', description: '', acceptanceCriteria: [{ id: 'ac1', text: 'A gap is drawn as a gap', done: true }, { id: 'ac2', text: 'It prints', done: false }] } })),
    } });
    press(part(NEEDS), /^Look at it/);
    await within(part(NEEDS)).findByText('The map is drawn, with every gap as a gap.');
    return got;
  };

  it('its own words, what was asked for and what it changed stand there, and nothing was done yet', async () => {
    const { commands } = await look();
    const at = screen.getByTestId('look-at-work');
    expect([...at.querySelectorAll('.wd-criteria li')].map((li) => li.textContent)).toEqual(['✓A gap is drawn as a gap, met', 'It prints, not met']);
    expect(at.querySelector('.wd-stat')!.textContent).toContain('1 file, 12 lines added, 2 removed');
    expect([commands.complete, commands.completeSession, commands.work, commands.postMessage].map((command) => command.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  it('says before the press what Accept does, and that it does not bring the work into the project', async () => {
    await look();
    expect(screen.getByTestId('look-at-work').textContent).toContain('Accept marks its task as done and closes the agent.');
    const pulls = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1));
    const does = (some: Partial<BoardSession>) => acceptDoes({ session: { ...done, ...some } });
    expect([
      does({ pullRequests: pulls(1) }), does({ pullRequests: pulls(2) }), does({ pullRequests: [row(1, { state: 'merged' })] }), does({ tasks: 3 }), does({ tasks: 0, task: null }),
      does({ status: 'exited', endedAt: back(5) }), does({ task: { ...TASK, status: 'done' } }),
    ]).toEqual([
      'Accept marks its task as done and closes the agent. What it changed is not in the project yet: that comes when somebody merges pull request #1.', 'Accept marks its task as done and closes the agent. What it changed is not in the project yet: that comes when somebody merges its pull requests.', 'Accept marks its task as done and closes the agent.',
      'Accept marks the tasks it handed in as done and closes the agent.', 'Accept closes the agent.', 'Accept marks its task and the agent as done.', 'Accept closes the agent.',
    ]);
  });

  it('accepted with one press: its task is done, by the teammate who did it, and so is the agent', async () => {
    const { commands } = await look();
    await act(async () => { press(part(NEEDS), 'Accept'); });
    expect(commands.complete).toHaveBeenCalledWith(TASK.id, expect.objectContaining({ expectedVersion: 7, completerIds: [done.teammate!.id] }));
    expect(commands.completeSession).toHaveBeenCalledWith(done.id, expect.objectContaining({ closeProcess: true }));
    expect(commands.complete.mock.invocationCallOrder[0]).toBeLessThan(commands.completeSession.mock.invocationCallOrder[0]!);
  });

  it('an agent that left no last word is closed with “Accepted.”', async () => {
    const { commands } = await look();
    commands.completeSession.mockRejectedValueOnce(Object.assign(new Error('no receipt'), { details: { reason: 'receipt_required' } }));
    commands.postMessage.mockResolvedValueOnce({ messages: [{ id: 'm-1' }] });
    await act(async () => { press(part(NEEDS), 'Accept'); });
    expect(commands.postMessage).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [done.id], body: 'Accepted.' }));
    expect(commands.completeSession).toHaveBeenLastCalledWith(done.id, expect.objectContaining({ receiptMessageId: 'm-1' }));
  });

  it('sent back with what is missing: the agent is told first, and then its task is at work again', async () => {
    const { commands } = await look();
    press(part(NEEDS), 'Send back');
    press(part(NEEDS), 'Send back');
    expect(within(part(NEEDS)).getByRole('alert').textContent).toBe('Say what is missing, so that the agent knows what to do.');
    fireEvent.change(within(part(NEEDS)).getByLabelText('What is missing?'), { target: { value: ' It does not print. ' } });
    await act(async () => { press(part(NEEDS), 'Send back'); });
    expect(commands.postMessage).toHaveBeenCalledWith(expect.objectContaining({ anchorIds: [done.id], body: 'It does not print.' }));
    expect(commands.work).toHaveBeenCalledWith(TASK.id, expect.objectContaining({ status: 'working' }));
    expect(commands.postMessage.mock.invocationCallOrder[0]).toBeLessThan(commands.work.mock.invocationCallOrder[0]!);
    expect([commands.complete, commands.completeSession, commands.resume].map((command) => command.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it('what was begun stays after Cancel and while something else is open, until it is sent', async () => {
    const { commands } = await look();
    const field = () => within(part(NEEDS)).queryByLabelText('What is missing?') as HTMLTextAreaElement | null;
    press(part(NEEDS), 'Send back');
    fireEvent.change(field()!, { target: { value: 'It does not print.' } });
    press(part(NEEDS), 'Cancel');
    expect(field()).toBeNull();
    press(part(NEEDS), 'Send back');
    expect(field()!.value).toBe('It does not print.');
    open(part(NEEDS), /The map/);
    expect(field()).toBeNull();
    open(part(NEEDS), /The map/);
    expect(field()!.value).toBe('It does not print.');
    await act(async () => { press(part(NEEDS), 'Send back'); });
    expect(commands.postMessage).toHaveBeenCalledWith(expect.objectContaining({ body: 'It does not print.' }));
    open(part(NEEDS), /The map/);
    expect(field()).toBeNull();
  });

  it('when the agent cannot be told, its task stays where it is, the words stay in the field, and it says why', async () => {
    const { commands } = await look();
    commands.postMessage.mockRejectedValueOnce(new Error('The server is busy.'));
    press(part(NEEDS), 'Send back');
    fireEvent.change(within(part(NEEDS)).getByLabelText('What is missing?'), { target: { value: 'It does not print.' } });
    await act(async () => { press(part(NEEDS), 'Send back'); });
    expect(within(part(NEEDS)).getByRole('alert').textContent).toBe('The server is busy.');
    expect([commands.work.mock.calls.length, (within(part(NEEDS)).getByLabelText('What is missing?') as HTMLTextAreaElement).value]).toEqual([0, 'It does not print.']);
  });
});

describe('a used-up account is one thing to answer, for all agents on it', () => {
  const limited = (s: BoardSession) => record(s, ME, { stoppedBy: 'provider_limit', limitEndsAt: back(-3 * DAY), stoppedSaid: 'You’ve hit your weekly limit · resets Dec 25' });
  const three = () => [1, 2, 3].map((n) => session(n, { ...idle(), task: { id: row(n).task!.id, title: `Task ${n}`, status: 'working' }, tasks: 1 }));
  const answer = async () => { const got = await show(three(), { records: limited }); press(part(NEEDS), /^What helps/); return got; };

  it('says until when, names them, and has what the provider said one press away', async () => {
    await answer();
    const at = screen.getByTestId('account-used-up');
    expect(at.querySelector('.an-words')!.textContent).toMatch(/^The Claude account is used up until .*\d\d:\d\d\. They cannot go on before that\.$/);
    expect([...at.querySelectorAll('.an-those .wd-door')].map((door) => door.textContent)).toEqual(['Work 1', 'Work 2', 'Work 3']);
    expect(at.querySelector('details')!.textContent).toContain('You’ve hit your weekly limit');
  });

  it('another model: the start box opens for all of them, each with its task and its teammate', async () => {
    await answer();
    press(part(NEEDS), 'Go on with another model');
    expect(doors.requests.openView).toHaveBeenLastCalledWith({ view: 'newSession' });
    const asked = takeStartRequest()!;
    expect([asked.open, asked.from.map(({ id, taskId, teamMemberId }) => [id, taskId, teamMemberId])]).toEqual(['model', three().map((s) => [s.id, s.task!.id, s.teammate!.id])]);
  });

  it('or all are stopped: that is asked once more in its place, and "Keep them" stops none', async () => {
    const { commands } = await answer();
    press(part(NEEDS), 'Stop all 3');
    const group = within(part(NEEDS)).getByRole('group', { name: /^Stop 3 agents\?/ });
    expect(group.textContent).toBe('Stop 3 agents? They let go of their tasks, which stay open, and can be started again later.Stop all 3Keep them');
    // The keyboard stands on the answer that changes nothing.
    expect(document.activeElement!.textContent).toBe('Keep them');
    press(group, 'Keep them');
    expect(document.activeElement!.textContent).toBe('Stop all 3');
    press(part(NEEDS), 'Stop all 3');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(within(part(NEEDS)).queryByRole('group', { name: /^Stop/ })).toBeNull();
    expect(commands.terminate).not.toHaveBeenCalled();
  });

  it('one that cannot be stopped is named, and does not keep the others from it', async () => {
    const { commands } = await answer();
    commands.terminate.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('It is gone.'));
    press(part(NEEDS), 'Stop all 3');
    await act(async () => { press(part(NEEDS), 'Stop all 3'); });
    expect(commands.terminate.mock.calls.map(([id]) => id)).toEqual([session(1).id, session(2).id, session(3).id]);
    expect(within(part(NEEDS)).getByRole('alert').textContent).toBe('1 of 3 did not. Work 2: It is gone.');
  });
});

/* 27 December 2026: three agents stood still long after their account worked again, and every list called them idle. */
describe('when the limit of an account has ended', () => {
  const over = (s: BoardSession) => record(s, MATE, { stoppedBy: 'provider_limit', limitEndsAt: back(25) });

  it('those that it stopped need the person behind them, as one thing, and one press tells them to go on', async () => {
    const { commands, count } = await show([session(1, idle()), session(2, idle()), session(3)], { records: over });
    expect(lines(part(NEEDS))).toEqual([['2 agents', 'Account works again', 'They wait to be told to go on.', '25 min']]);
    expect([count.now, lines(part('Working')).map(([name]) => name)]).toEqual([1, ['Work 3']]);
    await act(async () => { press(part(NEEDS), /^Tell them to go on/); });
    expect(commands.postMessage.mock.calls.map(([input]) => [input.anchorIds, (input.body as string).split(',')[0]])).toEqual([[[session(1).id], 'The account you work on was used up'], [[session(2).id], 'The account you work on was used up']]);
  });

  it('or lets them go, and it says what happened to them', async () => {
    await show([session(1, idle()), session(2, idle())], { records: over });
    open(part(NEEDS), /2 agents/);
    expect(screen.getByTestId('go-on').querySelector('.an-words')!.textContent).toBe('The Claude account works again. They wait to be told to go on.');
    press(part(NEEDS), 'Stop all 2');
    expect(within(part(NEEDS)).getByRole('group', { name: /^Stop 2 agents\?/ })).toBeTruthy();
  });
});

describe('a broken one', () => {
  const broke = async (some: Partial<BoardSession> = {}) => { const got = await show([session(1, { ...cutOff, ...some })]); open(part(NEEDS), /Work 1/); return got; };

  it('is let go when nobody wants its work any more', async () => {
    const { commands } = await broke();
    await act(async () => { press(part(NEEDS), 'Let it go'); });
    expect(commands.terminate).toHaveBeenCalledWith(session(1).id, expect.objectContaining({ outcome: 'stop' }));
    expect(commands.resume).not.toHaveBeenCalled();
  });

  it('alone it is let go with one press, and several only after one question', async () => {
    const loop = [1, 2, 3].map((n) => session(n, { ...cutOff, title: 'Price watch', endedAt: back(n * DAY) }));
    const { commands } = await show(loop);
    open(part(NEEDS), /Price watch/);
    press(part(NEEDS), 'Let all 3 go');
    expect(commands.terminate).not.toHaveBeenCalled();
    await act(async () => { press(within(part(NEEDS)).getByRole('group'), 'Let all 3 go'); });
    expect(commands.terminate).toHaveBeenCalledTimes(3);
  });

  it('whose login was disconnected leads to the logins', async () => {
    await broke({ endedKind: 'credential_revoked' });
    press(part(NEEDS), 'Connect a login');
    expect(doors.requests.openView).toHaveBeenLastCalledWith({ view: 'settings', section: 'credentials' });
  });
});

describe('the search', () => {
  it('finds at once what is here, and a moment later the old ones, which open as what they are', async () => {
    const find = vi.fn(async () => [{ ...session(1), title: 'Draw the map' }, { ...session(77, { ...finished, endedAt: back(40 * DAY) }), title: 'The first map' }]);
    await show([session(1, { title: 'Draw the map' }), session(2)], { answers: { find } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'map' } });
    expect(has('Working')).toBe(false);
    expect(await screen.findByText('Searching')).toBeTruthy();
    await screen.findByText('2 agents');
    expect(find).toHaveBeenCalledWith(SPACE, 'map');
    const found = part('Agents found');
    expect(lines(found)).toEqual([['Draw the map', 'Working', 'Helper 1', '3 h'], ['The first map', 'Done', '40 days']]);
    open(found, /The first map/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(77).id, 'work_session');
  });

  it('an old one that is still recorded as running is not said to work: nobody has confirmed it', async () => {
    await show([session(1)], { answers: { find: async () => [{ ...session(78), title: 'The lost map' }, { ...session(79, { status: 'idle' }), title: 'The quiet map' }] } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'map' } });
    await screen.findByText('2 agents');
    expect(lines(part('Agents found'))).toEqual([['The lost map', 'Checking'], ['The quiet map', 'Checking']]);
  });

  it('says when nothing is found, and when the old ones could not be asked for', async () => {
    await show([session(1)], { answers: { find: async () => [] } });
    const field = screen.getByRole('searchbox', { name: 'Search every agent' });
    fireEvent.change(field, { target: { value: 'map' } });
    await screen.findByText('No agent has “map” in its name, its task or its teammate.');
    cleanup();
    await show([session(1)]);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'map' } });
    await screen.findByText('The older ones could not be searched.');
  });
});

describe('every address of the agents still opens something', () => {
  it('the board was a second way to see the same, and opens the list', async () => {
    await show([session(1)], { page: 'board' });
    expect(lines(part('Working'))).toHaveLength(1);
  });

  it('the page of those that were cut off has of what ended only what broke, all of it, and the rest is one press away', async () => {
    await show([...Array.from({ length: 9 }, (_, i) => session(i + 1, { ...cutOff, endedAt: back(30 + i) })), session(20, finished)], { page: 'cut-off', records: (s) => record(s, OTHER) });
    expect([lines(part('What broke')).length, part('What broke').querySelector('h2')!.textContent, has('Ended')]).toEqual([9, 'What broke 9', false]);
    expect(document.querySelector('h2')!.textContent).toBe('What broke 9');
    press(part('What broke'), 'All that ended');
    expect([lines(part('Ended')).length, part('Ended').querySelector('h2')!.textContent]).toEqual([5, 'Ended 10']);
    press(part('Ended'), 'Only what broke');
    expect(lines(part('What broke'))).toHaveLength(9);
  });

  /* Mira's own, one that a teammate of hers started for her, and Noor's. */
  const mixed = (some: (n: number) => Partial<BoardSession>) => [1, 2, 3, 4].map((n) => session(n, some(n)));
  const NOOR = { ...OTHER, displayName: 'Noor' };
  const byWhom = (state?: object, forge = { ...MATE, displayName: 'forge' }) => (s: BoardSession) => record(s, [ME, ME, forge, NOOR][[1, 2, 3, 4].findIndex((n) => session(n).id === s.id)]!, state);

  it('what broke is let go all at once, after one question: what is the reader’s to decide, and nothing of others', async () => {
    const { commands } = await show([...mixed((n) => ({ ...cutOff, endedAt: back(30 + n) })), session(20, finished)], { records: byWhom() });
    expect([lines(part(NEEDS)).map(([name]) => name), part('Ended').querySelector('h2')!.textContent]).toEqual([['Work 1', 'Work 2'], 'Ended 3']);
    press(part('Ended'), 'Only what broke');
    const broke = () => part('What broke');
    expect([broke().querySelector('h2')!.textContent, lines(broke()).map(([name]) => name)]).toEqual(['What broke 4', ['Work 1', 'Work 2', 'Work 3', 'Work 4']]);
    expect(broke().querySelector('.al-letgo .an-keys')!.textContent).toBe('Let all 2 go2 more were started by others.');
    press(broke(), 'Let all 2 go');
    expect(within(broke()).getByRole('group').textContent).toBe('Let 2 agents go? They count as stopped then, and nobody is asked about them any more.Let all 2 goKeep them');
    await act(async () => { press(within(broke()).getByRole('group'), 'Let all 2 go'); });
    expect(commands.terminate.mock.calls.map(([id, input]) => [id, (input as { outcome: string }).outcome])).toEqual([[session(1).id, 'stop'], [session(2).id, 'stop']]);
    cleanup();
    await show(mixed((n) => ({ ...cutOff, endedAt: back(30 + n) })), { page: 'cut-off', records: byWhom(undefined, ME as never) });
    expect(broke().querySelector('.al-letgo .an-keys')!.textContent).toBe('Let all 3 go1 more was started by Noor.');
  });

  it('and the list says what became of them, as soon as the server does', async () => {
    const some = mixed((n) => ({ ...cutOff, endedAt: back(30 + n) }));
    const over = new Set<string>();
    const { commands } = await show(some, { page: 'cut-off', records: byWhom(), answers: { board: async () => board(some.map((s) => (over.has(s.id) ? { ...s, outcome: 'stopped' } : s))) } });
    commands.terminate.mockImplementation(async (id) => { over.add(id as string); return {}; });
    const broke = () => part('What broke');
    press(broke(), 'Let all 2 go');
    await act(async () => { press(within(broke()).getByRole('group'), 'Let all 2 go'); });
    await waitFor(() => expect(lines(broke()).map(([name]) => name)).toEqual(['Work 3', 'Work 4']));
    expect([within(broke()).getByRole('status').textContent, has(NEEDS), within(broke()).queryByRole('button', { name: /^Let/ })]).toEqual(['2 agents count as stopped now.', false, null]);
  });

  it('each is let go once, however often somebody presses, also while the list has not been read again', async () => {
    const { commands } = await show(mixed((n) => ({ ...cutOff, endedAt: back(30 + n) })), { page: 'cut-off', records: byWhom() });
    const broke = () => part('What broke');
    let answer: (value: unknown) => void = () => undefined;
    commands.terminate.mockImplementationOnce(() => new Promise((done) => { answer = done; }));
    press(broke(), 'Let all 2 go');
    await act(async () => { press(within(broke()).getByRole('group'), 'Let all 2 go'); });
    const button = within(broke()).getByRole('button', { name: 'Letting go…' });
    fireEvent.click(button);
    expect([button.getAttribute('aria-disabled'), within(broke()).queryByRole('group'), commands.terminate.mock.calls.length]).toEqual(['true', null, 1]);
    await act(async () => { answer({}); });
    // This server says of them what it said before. They are not asked about a second time.
    expect([lines(broke()).length, within(broke()).queryByRole('button', { name: /^Let/ }), within(broke()).getByRole('status').textContent]).toEqual([4, null, '2 agents count as stopped now.']);
    expect(commands.terminate.mock.calls.map(([id]) => id)).toEqual([session(1).id, session(2).id]);
  });

  it('what a restart cut off is told to go on, and stopped, by the person it acts for: also one that a teammate started, and none of others', async () => {
    const { commands } = await show(mixed(() => idle()), { records: byWhom({ stoppedBy: 'restart', cameBackAt: back(4) }) });
    expect([lines(part(NEEDS)).map(([name]) => name), lines(part('Working')).map(([name]) => name)]).toEqual([['3 agents'], ['Work 4']]);
    await act(async () => { press(part(NEEDS), /^Tell them to go on/); });
    expect(commands.postMessage.mock.calls.map(([input]) => input.anchorIds[0])).toEqual([1, 2, 3].map((n) => session(n).id));
    open(part(NEEDS), /3 agents/);
    press(part(NEEDS), 'Stop all 3');
    await act(async () => { press(within(part(NEEDS)).getByRole('group', { name: /^Stop 3/ }), 'Stop all 3'); });
    expect(commands.terminate.mock.calls.map(([id]) => id)).toEqual([1, 2, 3].map((n) => session(n).id));
  });

  it('one agent at its address: its name, how far it is, and the way to its terminal', async () => {
    await show([session(1, { title: 'Draw the map' })], { page: 'agent', sessionId: session(1).id });
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Draw the map');
    expect(screen.getByTestId('agent-progress').textContent).toContain('Working for 3 h');
    press(document.body, 'Open its terminal');
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(1).id, 'work_session');
    press(document.body, 'All agents');
    expect(doors.openPage).toHaveBeenLastCalledWith('list');
  });
});

describe('when the server does not answer', () => {
  it('says that the agents go on, and asks again on a press', async () => {
    let broken = true;
    await show([session(1)], { answers: { board: async () => { if (broken) throw new Error('gone'); return board([session(1)]); } } });
    expect(screen.getByRole('alert').textContent).toContain('The agents could not be loadedThey go on. Only this page did not get an answer.');
    broken = false;
    await act(async () => { press(document.body, 'Try again'); });
    await waitFor(() => expect(lines(part('Working'))).toHaveLength(1));
  });

  it('tells a reader who may not see them, without a button that would not help', async () => {
    await show([], { answers: { board: async () => { throw Object.assign(new Error('no'), { code: 'forbidden' }); } } });
    expect(screen.getByRole('alert').textContent).toContain('You cannot see this.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
