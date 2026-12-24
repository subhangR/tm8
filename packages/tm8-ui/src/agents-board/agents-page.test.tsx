// @vitest-environment jsdom
/** THE PAGES OF THE AGENTS, on given answers: what a person reads first, what stands under it, and where each line leads. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardSession, EntityId } from '@tm8/contract';
import { AttentionProvider } from '../attention';
import { fakeSeam, req, SPACE as SPACE_ID } from '../attention/fake-attention-seam.test-support';
import type { AgentsPage } from '../routes/types';
import { AgentsScreen } from './AgentsScreen';
import { workReads } from './reads';
import type { WorkDoors } from './view';
import { ME, NOW, OTHER, SPACE, ask, back, board, checking, cutOff, failing, finished, list, neverRead, pull, row, session, withPull, workPort } from './work-board.testkit';

const DAY = 24 * 60;
const doors = {
  openEntity: vi.fn(), openPage: vi.fn(), openSteps: vi.fn(), bringBack: vi.fn(async () => undefined), letGo: vi.fn(async () => undefined),
  requests: { openEntity: vi.fn(), openView: vi.fn(), memberName: () => null },
} satisfies WorkDoors;
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

type Answers = Parameters<typeof workPort>[0];
const screenOf = (reads: ReturnType<typeof workReads>, page: AgentsPage = 'list', sessionId?: string) =>
  <AgentsScreen reads={reads} page={page} sessionId={sessionId} viewerId={ME.id} who="mira" doors={doors} />;
/** One page of a Space with these agents. */
function show(sessions: BoardSession[], { page = 'list', sessionId, answers = {}, ...some }: { page?: AgentsPage; sessionId?: string; answers?: Answers; total?: number; ended?: number } = {}) {
  return render(screenOf(workReads(workPort({ board: async () => board(sessions, some), pullRequests: async () => list([]), ...answers }), SPACE), page, sessionId));
}
const heading = async () => { await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).not.toContain('Reading')); return screen.getByRole('heading', { level: 1 }).textContent!.trim(); };
const part = (name: string) => screen.findByRole('region', { name });
/** The lines of a part: each word of a line apart. The marks before them say nothing of their own. */
const lines = (el: HTMLElement) => [...el.querySelectorAll('.ab-line, .ab-fold__head')].map((line) => [...line.querySelectorAll('.ab-line__title, .ab-line__sub, .ab-line__who, .ab-line__meta, .ab-fold__title')].map((x) => x.textContent));
const press = (el: HTMLElement, name: string | RegExp) => fireEvent.click(within(el).getByRole('button', { name }));

describe('the agents', () => {
  it('answer in the first sentence who needs the person, who works and what ended, and show one line for each', async () => {
    show([
      session(1), session(2, { status: 'idle', statusSince: back(11), ask: ask(2, { words: 'Which colour?' }), asks: 1 }),
      session(3, { ...finished, ...withPull(pull(3, failing)) }), session(4, { ...cutOff, endedAt: back(2 * DAY) }),
    ], { answers: { pullRequests: async () => list([row(7), row(8, failing), row(9, { ...failing, session: null })]) } });
    expect(await heading()).toBe('1 agent asks you something. 2 are working. 1 ended in the last day.');
    await waitFor(async () => expect(lines(await part('Needs you'))).toEqual([
      ['Which colour?', 'Work 2 asked you 40 min ago'],
      ['1 pull request is ready to merge', 'widgets #7 Change 7'],
      ['1 agent was cut off this week and did not come back', 'Work 4'],
      ['2 pull requests need a fix, and no agent is on them', 'The newest: widgets #8 Change 8'],
    ]));
    expect((await part('Needs you')).querySelector('h2')!.textContent).toBe('Needs you4');
    expect(lines(await part('Working'))).toEqual([['Work 1', 'Working for 3 h', 'Helper 1, Opus 5.5'], ['Work 2', 'Quiet for 11 min', 'Helper 2, Opus 5.5']]);
    expect(lines(await part('Ended'))[0]).toEqual(['Work 3', 'Finished. Its pull request needs a fix', '2 h ago']);
  });

  it('say what each does at this moment as soon as that is known, and nobody waits for it', async () => {
    let known: (doing: Awaited<ReturnType<NonNullable<Answers['doing']>>>) => void = () => undefined;
    show([session(1), session(2, { status: 'idle', statusSince: back(11) })], { answers: { doing: () => new Promise((done) => { known = done; }) } });
    expect(await heading()).toBe('Nothing needs you. 2 agents are working. None ended in the last day.');
    expect(lines(await part('Working'))).toEqual([['Work 1', 'Working for 3 h', 'Helper 1, Opus 5.5'], ['Work 2', 'Quiet for 11 min', 'Helper 2, Opus 5.5']]);
    await act(async () => { known(new Map([[session(1).id, { step: { words: 'Run the tests', at: back(1) }, helpers: 6 }]])); });
    expect(lines(await part('Working'))).toEqual([['Work 1', 'Run the tests', 'Helper 1, Opus 5.5', '1 min ago, 6 helpers'], ['Work 2', 'Quiet for 11 min', 'Helper 2, Opus 5.5']]);
  });

  it('each line leads to what it names', async () => {
    show([session(1), session(2, { ask: ask(2, { words: 'Which colour?' }) }), session(3, finished), session(4, { ...cutOff, endedAt: back(2 * DAY) })], { answers: { pullRequests: async () => list([row(7), row(8, failing), row(9, failing)]) } });
    const needs = await part('Needs you');
    await within(needs).findByRole('button', { name: /ready to merge/ });
    press(needs, /Which colour/);
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(2).id);
    press(needs, /cut off/);
    expect(doors.openPage).toHaveBeenLastCalledWith('cut-off');
    // One pull request opens itself, and several are on their page.
    press(needs, /ready to merge/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(7).id, 'pull_request');
    press(needs, /need a fix/);
    expect(doors.openPage).toHaveBeenLastCalledWith('pull-requests');
    press(await part('Working'), /Work 1/);
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(1).id);
    press(await part('Ended'), /Work 3/);
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(3).id);
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(doors.openPage).toHaveBeenLastCalledWith('board');
    fireEvent.click(screen.getByRole('button', { name: 'All pull requests' }));
    expect(doors.openPage).toHaveBeenLastCalledWith('pull-requests');
  });

  it('on a day on which nothing needs them, there is no place for it', async () => {
    show([session(1), session(2, finished)]);
    expect(await heading()).toBe('Nothing needs you. 1 agent is working. 1 ended in the last day.');
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('with no agent at all it says so, and still finds the old ones', async () => {
    show([], { answers: { find: async () => [{ ...session(9, finished), title: 'An old map' }] } });
    expect(await heading()).toBe('Nothing needs you. No agent is working. None ended in the last day.');
    expect((await part('Working')).textContent).toBe('Working0One comes here when somebody starts it.');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'map' } });
    expect(await screen.findByText('An old map')).toBeTruthy();
  });

  it('twelve questions: five are read from the top, and the others are one press away', async () => {
    show(Array.from({ length: 12 }, (_, i) => session(i + 1, { ask: ask(i + 1, { at: back(100 - i) }) })));
    expect(await heading()).toBe('12 agents ask you something. 12 are working. None ended in the last day.');
    const needs = await part('Needs you');
    expect(needs.querySelectorAll('.ab-line')).toHaveLength(5);
    press(needs, 'Show all 12');
    expect(lines(needs).map(([words]) => words)).toEqual(Array.from({ length: 12 }, (_, i) => `Question ${i + 1}?`));
  });

  it('what ended since they last looked stands open, and what they have seen is folded into its day', async () => {
    const sessions = [session(1, { ...finished, endedAt: back(5) }), session(2, { ...cutOff, endedAt: back(DAY + 5) }), session(3, { ...finished, endedAt: back(DAY + 9) })];
    localStorage.setItem('tm8.agents-looked.v1.mira', JSON.stringify({ before: null, seen: NOW - 60 * 60_000 }));
    show(sessions);
    expect(await heading()).toBe('No agent asks you anything. No agent is working. 1 ended since you last looked.'.replace('No agent is', 'None is'));
    const ended = await part('Ended');
    expect(ended.querySelector('h3')!.textContent).toMatch(/^Since you last looked, today at /);
    expect(lines(ended)).toEqual([['Work 1', 'Finished', '5 min ago'], ['Yesterday', '2: 1 finished, 1 cut off']]);
    press(ended, /^Yesterday/);
    expect(lines(ended).slice(2).map(([name, became]) => [name, became])).toEqual([['Work 2', 'Cut off'], ['Work 3', 'Finished']]);
  });

  it('says so when more ended than are here', async () => {
    show([session(1, finished)], { ended: 812 });
    expect((await part('Ended')).textContent).toContain('812 ended since 15 Dec, and the last 1 are here.'.replace('15 Dec', new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(2026, 11, 15))));
  });

  it('finds at once what is here, and a moment later the old ones, which open as what they are', async () => {
    const find = vi.fn(async () => [{ ...session(1), title: 'Draw the map' }, { ...session(77, { ...finished, endedAt: back(40 * DAY) }), title: 'The first map' }]);
    show([session(1, { title: 'Draw the map' }), session(2)], { answers: { find } });
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'map' } });
    expect(await screen.findByText('Searching…')).toBeTruthy();
    await screen.findByText('2 agents.');
    expect(find).toHaveBeenCalledWith(SPACE, 'map');
    const found = screen.getByRole('list', { name: 'Agents found' });
    expect(lines(found)).toEqual([['Draw the map', 'Working for 3 h'], ['The first map', 'Finished', '40 days ago']]);
    press(found, /Draw the map/);
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(1).id);
    press(found, /The first map/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(77).id, 'work_session');
  });

  it('says when nothing is found, and when the old ones could not be asked for', async () => {
    show([session(1)], { answers: { find: async () => [] } });
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'zebra' } });
    expect(await screen.findByText('No agent has “zebra” in its name, its task or its teammate.')).toBeTruthy();
    cleanup();
    show([session(1)]);
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search every agent' }), { target: { value: 'Work' } });
    expect(await screen.findByText('The older ones could not be searched.')).toBeTruthy();
    expect(lines(screen.getByRole('list', { name: 'Agents found' }))).toEqual([['Work 1', 'Working for 3 h']]);
  });

  it('the pull requests cannot be read: the rest stands, and nothing is said about them', async () => {
    show([session(1)], { answers: { pullRequests: async () => { throw Object.assign(new Error('x'), { code: 'upstream_unavailable' }); } } });
    expect(await heading()).toBe('Nothing needs you. 1 agent is working. None ended in the last day.');
  });
});

describe('the board', () => {
  it('is the same in four columns, a card of two lines for each', async () => {
    show([
      session(1), session(2, { ask: ask(2) }), session(3, { ...finished, ...withPull(pull(33, checking)) }), session(4, { ...finished, ...withPull(pull(44)) }), session(5, finished),
    ], { page: 'board' });
    expect(await heading()).toContain('1 agent asks you something.');
    expect([...document.querySelectorAll('.ab-col')].map((col) => [col.querySelector('h2')!.textContent, [...col.querySelectorAll('.ab-card')].map((card) => card.textContent)])).toEqual([
      ['Needs a person1', ['Work 2Waits for you40 min']], ['Running1', ['Work 1Working3 h']], ['In review1', ['Work 3Checks running2 h ago']], ['Ready to merge1', ['Work 4Ready to merge2 h ago']],
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Work 2/ }));
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(2).id);
    expect(document.body.textContent).toContain('1 ended and need nobody. They are in the list, under their day.');
  });

  it('an empty column says so, and a long one shows six', async () => {
    show(Array.from({ length: 8 }, (_, i) => session(i + 1)), { page: 'board', total: 700 });
    const running = await screen.findByRole('region', { name: 'Running, 8' });
    expect(running.querySelectorAll('.ab-card')).toHaveLength(6);
    press(running, 'Show all 8');
    expect(running.querySelectorAll('.ab-card')).toHaveLength(8);
    expect(screen.getByRole('region', { name: 'Ready to merge, 0' }).textContent).toBe('Ready to merge0Nothing is ready.');
    expect(document.body.textContent).toContain('700 agents belong here. These are the 8 that started last.');
  });
});

describe('those that were cut off', () => {
  const [sweep, other] = [{ ...cutOff, title: 'Daily sweep' }, { ...cutOff, endedKind: 'credential_revoked', endedAt: back(2 * DAY) }];
  const sessions = [session(1, { ...sweep, endedAt: back(DAY) }), session(2, { ...sweep, endedAt: back(3 * 60) }), session(3, other)];

  it('one line for each name, with what cut it off', async () => {
    show(sessions, { page: 'cut-off' });
    expect(await heading()).toBe('3 agents under 2 names ended with their work open, and nothing took their place.');
    const rows = [...screen.getByRole('list', { name: 'Agents that were cut off' }).children].map((li) => li.textContent);
    expect(rows).toEqual(['Daily sweep2 times, the last 3 h ago: it crashedBring backLet go', 'Work 32 days ago: its account was disconnectedBring backLet go']);
    fireEvent.click(screen.getByRole('button', { name: 'Daily sweep' }));
    expect(doors.openPage).toHaveBeenLastCalledWith('agent', session(2).id);
  });

  it('the last one of a name comes back, all of them are let go, and then the page asks at once how it stands', async () => {
    const asked = vi.fn(async () => board(sessions));
    show(sessions, { page: 'cut-off', answers: { board: asked } });
    fireEvent.click(await screen.findByRole('button', { name: 'Bring back Daily sweep' }));
    expect(screen.getByText('Starting again…')).toBeTruthy();
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    expect(doors.bringBack.mock.calls).toEqual([[session(2).id]]);
    fireEvent.click(await screen.findByRole('button', { name: 'Let go Daily sweep' }));
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(3));
    expect(doors.letGo.mock.calls).toEqual([[session(2).id], [session(1).id]]);
  });

  it('all at once is asked once more, in place', async () => {
    show(sessions, { page: 'cut-off' });
    fireEvent.click(await screen.findByRole('button', { name: 'Let all 3 go' }));
    expect(doors.letGo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    fireEvent.click(screen.getByRole('button', { name: 'Let all 3 go' }));
    fireEvent.click(screen.getByRole('button', { name: 'Let them go' }));
    await waitFor(() => expect(doors.letGo).toHaveBeenCalledTimes(3));
  });

  it('what the server refuses is said on its line, and the others go on', async () => {
    doors.letGo.mockImplementationOnce(async () => { throw new Error('You cannot act as this teammate.'); });
    show(sessions, { page: 'cut-off' });
    fireEvent.click(await screen.findByRole('button', { name: 'Let all 3 go' }));
    fireEvent.click(screen.getByRole('button', { name: 'Let them go' }));
    expect((await screen.findByRole('alert')).textContent).toBe('You cannot act as this teammate.');
    await waitFor(() => expect(doors.letGo).toHaveBeenCalledTimes(3));
  });

  it('says so when nobody is', async () => {
    show([session(1)], { page: 'cut-off' });
    expect(await heading()).toBe('No agent is cut off.');
  });
});

describe('one agent', () => {
  const one = (s: BoardSession, some: Parameters<typeof show>[1] = {}) => show([s, session(90)], { page: 'agent', sessionId: s.id, ...some });
  const said = () => [...document.querySelectorAll('.ab-answer > p')].map((p) => p.textContent);
  const task = { id: ask(1).id, title: 'Draw the map', status: 'in_progress' };

  it('says for how long it works and on what, with its teammate and its model in one quiet line', async () => {
    one(session(1, { task, tasks: 3 }));
    expect(await heading()).toBe('Work 1');
    expect(said()).toEqual(['It has worked for 3 h on “Draw the map” and 2 more tasks.', 'Helper 1, Opus 5.5']);
    expect(document.querySelector('.ab-one__name .ab-state')!.textContent).toBe('Working');
    fireEvent.click(screen.getByRole('button', { name: 'Open its session' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(1).id, 'work_session');
    fireEvent.click(screen.getByRole('button', { name: 'Agents' }));
    expect(doors.openPage).toHaveBeenLastCalledWith('list');
  });

  it('says what it does at this moment, and what each of its helpers does, on which model', async () => {
    const helpers = [
      { key: 'helper.x.1', name: 'Builder: the table', model: 'claude-opus-5-6', step: { words: 'Change table.sql', at: back(2) } }, { key: 'helper.x.2', name: null, model: 'not_known', step: null },
    ] as const;
    const inside = vi.fn(async () => ({ step: { words: 'Run the tests', at: back(1) }, helpers: [...helpers] }));
    one(session(1), { answers: { inside } });
    const now = await part('At this moment');
    expect(inside).toHaveBeenCalledWith(SPACE, session(1).id);
    expect(now.querySelector('.ab-one__words')!.textContent).toBe('Run the tests 1 min ago');
    expect(now.querySelector('h3')!.textContent).toBe('2 helpers at work');
    expect(lines(now)).toEqual([['Builder: the table', 'Change table.sql', 'Opus 5.6', '2 min ago'], ['A helper without a name']]);
    // They have no page of their own.
    expect(within(now).queryByRole('button')).toBeNull();
  });

  it.each([
    ['nothing is recorded', session(1), async () => ({ step: null, helpers: [] })], ['this server records nothing', session(1), undefined], ['it is over', session(1, finished), async () => ({ step: { words: 'Run the tests', at: back(1) }, helpers: [] })],
  ] as const)('has no place for that when %s', async (_, s, inside) => {
    one(s, { answers: inside ? { inside } : {} });
    await heading();
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(screen.queryByRole('region', { name: 'At this moment' })).toBeNull();
  });

  it.each([
    [session(1, { status: 'idle', statusSince: back(11), task, tasks: 1 }), 'It has been quiet for 11 min. It started 3 h ago on “Draw the map”.'],
    [session(1, { ...finished, startedAt: back(300) }), 'It ended 2 h ago, after 3 h.'],
  ])('%#: %s', async (s, words) => {
    one(s);
    await heading();
    expect(said()[0]).toBe(words);
  });

  it('one that was cut off says why, and a person says whether it goes on', async () => {
    const asked = vi.fn(async () => board([session(1, cutOff)]));
    one(session(1, cutOff), { answers: { board: asked } });
    const box = await part('Cut off');
    expect(box.textContent).toBe('It crashed, and its work is still open.Bring it backLet it go');
    press(box, 'Let it go');
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    expect(doors.letGo).toHaveBeenCalledWith(session(1).id);
    doors.bringBack.mockImplementationOnce(async () => { throw new Error('Its login is gone.'); });
    press(await part('Cut off'), 'Bring it back');
    expect((await screen.findByRole('alert')).textContent).toBe('Its login is gone.');
  });

  it('has its pull requests, each with its checks and its state, and each opens itself', async () => {
    one(session(1, { pullRequests: [pull(7, failing), pull(8, neverRead)], pulls: 14 }));
    const pulls = await part('Pull requests');
    expect(lines(pulls)).toEqual([
      ['widgets #7 Change 7', '1 of 14 checks failed', 'Checks failed'],
      ['widgets #8 Change 8', 'tm8 has never read it, so it does not know whether it is open. GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.', 'Not read yet'],
    ]);
    expect(pulls.textContent).toContain('The newest 2 are here.');
    press(pulls, /#7/);
    expect(doors.openEntity).toHaveBeenLastCalledWith(pull(7).id, 'pull_request');
  });

  it('what most people do not need is one press away', async () => {
    one(session(1, { task, tasks: 1, project: { id: ask(2).id, title: 'Widgets' } }));
    fireEvent.click(await screen.findByRole('button', { name: /^More about it/ }));
    const more = screen.getByLabelText('More about Work 1');
    expect([...more.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(['Task', 'Project', 'Agent tool', 'Started', 'Ended', 'Why “Working”', 'In Observe']);
    press(more, 'Draw the map');
    expect(doors.openEntity).toHaveBeenLastCalledWith(task.id, 'task');
    press(more, 'What happened, step by step');
    expect(doors.openSteps).toHaveBeenCalledWith(session(1).id);
  });

  it('one that is not here any more opens as its session', async () => {
    show([session(1)], { page: 'agent', sessionId: session(44).id });
    expect(await heading()).toBe('This agent is not among those of the last 7 days.');
    fireEvent.click(screen.getByRole('button', { name: 'Open its session' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(44).id, 'work_session');
  });
});

describe('a question', () => {
  const asking = session(1, { ask: ask(1, { words: 'Which colour?' }), asks: 1 });
  function asked() {
    const fake = fakeSeam([
      req({ id: asking.ask!.id, entityId: 'art-1', rootId: 'art-1' as EntityId, reason: 'Which colour?', assigneeId: ME.id as EntityId, sourceWorkSessionId: asking.id as EntityId, createdAt: back(40) }),
    ], { v2: true });
    const reads = workReads(workPort({ board: async () => board([asking, session(2)]), pullRequests: async () => list([]) }), SPACE);
    const draw = (page: AgentsPage) => <AttentionProvider seam={fake.seam} spaceId={SPACE_ID} viewerId={ME.id} delayMs={0}>{screenOf(reads, page, asking.id)}</AttentionProvider>;
    const view = render(draw('agent'));
    return { fake, go: (page: AgentsPage) => view.rerender(draw(page)) };
  }

  it('is answered on the page of its agent, and is gone from the list before the board is read again', async () => {
    const { fake, go } = asked();
    const box = await screen.findByTestId('needs-you-request');
    expect(box.textContent).toContain('Which colour?');
    // Who asks stands above it already.
    expect(box.textContent).not.toContain('Asked by');
    expect(box.textContent).toContain('Your answer goes to the session that asked.');
    fireEvent.change(within(box).getByRole('textbox', { name: 'Your answer' }), { target: { value: 'Green' } });
    await act(async () => { vi.setSystemTime(NOW + 5_000); });
    press(box, 'Send the answer');
    await waitFor(() => expect(fake.table.rows[0]!.status).toBe('resolved'));
    await waitFor(() => expect(screen.queryByTestId('needs-you-request')).toBeNull());
    go('list');
    expect(await heading()).toBe('Nothing needs you. 2 agents are working. None ended in the last day.');
  });

  it('leads to what it is about', async () => {
    asked();
    fireEvent.click(await within(await screen.findByTestId('needs-you-request')).findByRole('button', { name: 'Title art-1' }));
    expect(doors.requests.openEntity).toHaveBeenCalledWith('art-1', 'task');
  });

  it('to somebody else does not need this person', async () => {
    show([session(1, { ask: ask(1, { person: OTHER }) })]);
    expect(await heading()).toBe('Nothing needs you. 1 agent is working. None ended in the last day.');
  });
});

describe('an answer that does not come', () => {
  const refuse = (code: string) => async () => { throw Object.assign(new Error('relation "x" does not exist'), { code }); };

  it.each([
    ['forbidden', 'You cannot see this.', false], ['not_implemented', 'tm8 has nothing to show here.', false], ['upstream_unavailable', 'tm8 could not read the agents.', true],
  ] as const)('%s: %s', async (code, words, again) => {
    show([], { answers: { board: refuse(code) } });
    expect(await heading()).toBe(words);
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(again);
    expect(document.body.textContent).not.toContain('relation');
  });

  it('says nothing about what needs the person before it is known who that is', async () => {
    const reads = workReads(workPort({ board: async () => board([session(1, { ask: ask(1) })]), pullRequests: async () => list([]) }), SPACE);
    const draw = (viewerId: string | null) => <AgentsScreen reads={reads} page="list" viewerId={viewerId} who="mira" doors={doors} />;
    const { rerender } = render(draw(null));
    await act(async () => { await reads.board(null); });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Reading the agents of this Space. ');
    rerender(draw(ME.id));
    expect(await heading()).toBe('1 agent asks you something. 1 is working. None ended in the last day.');
  });

  it('asking again brings it, and until then nothing old is shown', async () => {
    let fails = true;
    show([], { answers: { board: async () => { if (fails) throw new Error('gone'); return board([session(1)]); } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    fails = false;
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await part('Working')).toBeTruthy();
  });
});
