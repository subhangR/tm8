// @vitest-environment jsdom
/** THE BOARD, THE LIST OF PULL REQUESTS AND THE PAGE OF ONE, on given answers: what stands where, what it says, and where it leads. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { BOARD_ENDED_MAX } from '@tm8/contract';
import { AgentsScreen } from './AgentsScreen';
import { PullRequestPage } from './PullRequestPage';
import { workReads } from './reads';
import { setView } from './view';
import {
  HEAD, ME, NOW, OTHER, SPACE, ask, back, board, check, checking, cutOff, failing, finished, list, merged, owner, page, pull, row, session, withPull, workPort,
} from './work-board.testkit';

const doors = { openEntity: vi.fn(), openPage: vi.fn(), openSteps: vi.fn() };
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); setView({ as: 'board', project: '' }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

type Answers = Parameters<typeof workPort>[0];
function show(which: 'board' | 'pull-requests', answers: Answers, props: { viewerId?: string | null; phone?: boolean } = {}) {
  return render(<AgentsScreen reads={workReads(workPort(answers), SPACE)} page={which} viewerId={ME.id} doors={doors} {...props} />);
}
const showBoard = (sessions: Parameters<typeof board>[0], some: Parameters<typeof board>[1] = {}, props: Parameters<typeof show>[2] = {}) =>
  show('board', { board: async () => board(sessions, some) }, props);
const column = (name: string) => screen.findByRole('region', { name: new RegExp(`^${name}, `) });
/** What stands there. The letter on a face is not read out, so it is not part of it. */
const texts = (el: HTMLElement, selector: string) => [...el.querySelectorAll(selector)].map((x) => {
  const copy = x.cloneNode(true) as Element;
  copy.querySelectorAll('.kit-avatar').forEach((face) => face.remove());
  return copy.textContent;
});

describe('the board', () => {
  it('has a card for each session in the column its facts put it, and what ended below', async () => {
    showBoard([
      session(1, { task: { id: ask(1).id, title: 'Draw the map', status: 'in_progress' }, tasks: 2 }),
      session(2, { ask: ask(2, { words: 'Which colour?' }), asks: 2 }),
      session(3, { ...finished, ...withPull(pull(33, checking)) }),
      session(4, { ...finished, ...withPull(pull(44)) }),
      session(5, finished),
    ]);
    const running = await column('Running');
    expect(texts(running, '.ab-card__title')).toEqual(['Work 1']);
    expect(running.textContent).toContain('Helper 1, Opus 5.5');
    expect(running.textContent).toContain('Task: Draw the map, and 1 more');
    expect(running.textContent).toContain('Running3 h 12 min');
    const person = await column('Needs a person');
    expect(person.textContent).toContain('Waits for you40 min');
    expect(person.textContent).toContain('Which colour? And 1 more.');
    expect(person.textContent).toContain('Running for 3 h 12 min');
    const review = await column('In review');
    expect(within(review).getByRole('button', { name: 'Pull request octo/widgets 33, Checks running' }).textContent).toBe('#335 of 14 checks still run');
    expect(review.textContent).toContain('Finished 2 h ago');
    expect(texts(await column('Ready to merge'), '.ab-card__title')).toEqual(['Work 4']);
    expect(texts(screen.getByRole('region', { name: 'Nothing left to do' }), 'tbody .ab-door')).toEqual(['Work 5']);
    expect(screen.getByText('1 agent waits for you.')).toBeTruthy();
  });

  it('a card says why it stands where it does, and leads to the session, to its pull request, to what it asks and to its steps', async () => {
    showBoard([session(1, { ask: ask(1), asks: 1, ...withPull(pull(7, failing)) })]);
    const card = (await column('Needs a person')).querySelector('li')!;
    const at = (name: string | RegExp) => within(card).getByRole('button', { name });
    fireEvent.click(at('Work 1'));
    expect(doors.openEntity).toHaveBeenLastCalledWith(session(1).id, 'work_session');
    fireEvent.click(at('Pull request octo/widgets 7, Checks failed'));
    expect(doors.openEntity).toHaveBeenLastCalledWith(pull(7).id, 'pull_request');
    fireEvent.click(at('Answer it'));
    expect(doors.openEntity).toHaveBeenLastCalledWith(ask(1).entityId, 'form');
    expect(within(card).queryByRole('button', { name: 'What happened, step by step' })).toBeNull();
    fireEvent.click(at('Why is it here?'));
    expect(card.textContent).toContain('It asked a person for something, and has no answer yet.');
    fireEvent.click(at('What happened, step by step'));
    expect(doors.openSteps).toHaveBeenCalledWith(session(1).id);
  });

  it('a question to somebody else is theirs to answer, and one on the session itself is answered there', async () => {
    showBoard([session(1, { ask: ask(1, { person: OTHER }) }), session(2, { ask: ask(2, { entityId: session(2).id, entityKind: 'work_session' }) })]);
    const person = await column('Needs a person');
    expect(person.textContent).toContain('Waits for Noor');
    expect(within(person).getAllByRole('button', { name: /Answer it|Look at it/ }).map((b) => b.textContent)).toEqual(['Look at it']);
  });

  it('a session tells nothing that is not known: no teammate, no model, no name', async () => {
    showBoard([session(1, { title: null, teammate: null, model: null })]);
    const running = await column('Running');
    expect(texts(running, '.ab-card__title')).toEqual(['A session without a name']);
    expect(running.textContent).toContain('Model not recorded');
    expect(running.querySelector('.ab-face')).toBeTruthy();
  });

  it('an empty column says when something comes there', async () => {
    showBoard([]);
    expect((await column('Running')).textContent).toContain('No agent is running. One comes here when tm8 starts it.');
    expect((await column('Ready to merge')).textContent).toContain('Nothing is ready.');
  });

  it('a long column shows its first twelve and says how many there are', async () => {
    showBoard(Array.from({ length: 14 }, (_, i) => session(i + 1)));
    const running = await column('Running');
    expect(running.querySelectorAll('.ab-card')).toHaveLength(12);
    fireEvent.click(within(running).getByRole('button', { name: 'Show all 14' }));
    expect(running.querySelectorAll('.ab-card')).toHaveLength(14);
  });

  it('the same as a list: a table for each column that has something', async () => {
    showBoard([session(1, { task: { id: ask(1).id, title: 'Draw the map', status: 'in_progress' }, tasks: 1 }), session(2, { ask: ask(2, { words: 'Which colour?' }) })]);
    fireEvent.click(await screen.findByRole('button', { name: 'List' }));
    expect(screen.queryByRole('region', { name: /^In review/ })).toBeNull();
    const [head, only] = within(screen.getByRole('table', { name: 'Running' })).getAllByRole('row');
    expect(texts(head!, 'th')).toEqual(['Agent', 'Task', 'Model', 'State', 'Pull request']);
    expect(texts(only!, 'td')).toEqual(['Work 1Helper 1', 'Draw the map', 'Opus 5.5', 'Running3 h 12 min', 'None']);
    expect(screen.getByRole('table', { name: 'Needs a person' }).textContent).toContain('Which colour?');
  });

  it('shows the work of one project, and keeps that while you look at something else', async () => {
    const [map, shop] = [{ id: ask(1).id, title: 'Map' }, { id: ask(2).id, title: 'Shop' }];
    const sessions = [session(1, { project: map }), session(2, { project: shop }), session(3, { project: shop, ...finished })];
    const first = showBoard(sessions, { ended: 9 });
    expect((await column('Running')).querySelectorAll('.ab-card')).toHaveLength(2);
    expect(document.body.textContent).toContain('Ended since');
    fireEvent.change(screen.getByRole('combobox', { name: 'Show the work of one project' }), { target: { value: map.id } });
    expect(texts(await column('Running'), '.ab-card__title')).toEqual(['Work 1']);
    // How many of one project ended is not counted anywhere, so no number is given for it.
    expect(screen.getByRole('region', { name: 'Nothing left to do' }).querySelector('.ab-count')!.textContent).toBe('0');
    expect(document.body.textContent).not.toContain('Ended since');
    first.unmount();
    showBoard(sessions);
    expect(texts(await column('Running'), '.ab-card__title')).toEqual(['Work 1']);
  });

  it('says so when more sessions ended than the board has', async () => {
    showBoard([session(1, finished)], { ended: BOARD_ENDED_MAX + 40 });
    expect((await screen.findByRole('region', { name: 'Nothing left to do' })).textContent).toContain(`Of the ${BOARD_ENDED_MAX + 40} sessions that ended, the board has the newest ${BOARD_ENDED_MAX}.`);
  });

  it('on a phone what a person has to do comes first', async () => {
    const { container } = showBoard([session(1)], {}, { phone: true });
    await column('Running');
    expect(texts(container, '.ab-col__head .ab-state__word')).toEqual(['Needs a person', 'Running', 'In review', 'Ready to merge']);
  });
});

describe('the pull requests', () => {
  const at = (name: string) => screen.findByRole('region', { name: new RegExp(`^${name}, `) });

  it('stand under what they need, each with its agent, its task and who acts now', async () => {
    show('pull-requests', {
      pullRequests: async () => list(
        [row(1), row(2, failing), row(3, { ...failing, session: owner(3, { running: true, endedAt: null }) }), row(4, checking), row(5, { ciStatus: null, problem: 'no_access' }), row(6, { state: 'draft', session: null, task: null, tasks: 0 })],
        [row(7, { ...merged, settledAt: back(90) })],
      ),
    });
    expect(texts(await at('Ready to merge'), 'td')).toEqual(['#1 Change 1octo/widgets', 'Work 1Task: Task 1', 'Checks 14 of 14 checks passed on 5e0b3aaConflicts None with main', 'A person merges it.']);
    expect(texts(await at('Needs a fix'), '.ab-move')).toEqual(['Somebody has to pick it up. Its agent ended 1 h ago.', 'Its agent, which is running.']);
    expect((await at('Checks running')).textContent).toContain('5 of 14 checks still run on 5e0b3aa');
    expect((await at('Needs a look on GitHub')).textContent).toContain('GitHub refused the login of tm8.');
    expect((await at('Drafts')).textContent).toContain('No agent knownNo task tracks it');
    expect(texts(await at('Merged or closed'), 'td').slice(2)).toEqual(['Merged 1 h 30 min ago', '5e0b3aa']);
    expect(screen.getByText('1 pull request is ready for a person to merge. 1 needs a fix, and no agent is on it.')).toBeTruthy();
  });

  it('a row leads to the pull request, to its agent and to its task, and nothing here merges', async () => {
    show('pull-requests', { pullRequests: async () => list([row(1)]) });
    const ready = await at('Ready to merge');
    const press = (name: string) => fireEvent.click(within(ready).getByRole('button', { name }));
    press('#1 Change 1');
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(1).id, 'pull_request');
    press('Work 1');
    expect(doors.openEntity).toHaveBeenLastCalledWith(owner(1).id, 'work_session');
    press('Task 1');
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(1).task!.id, 'task');
    expect(screen.queryByRole('button', { name: /merge/i })).toBeNull();
  });

  it('says that there is none, and how one comes here', async () => {
    show('pull-requests', { pullRequests: async () => list([]) });
    expect(await screen.findByText('No pull request is open.')).toBeTruthy();
    expect(document.body.textContent).toContain('One comes here when an agent or a person links a pull request to a task.');
  });
});

describe('the page of one pull request', () => {
  const open = (answer: () => Promise<ReturnType<typeof page>>, some: { onMerge?: () => void } = {}) =>
    render(<PullRequestPage id={row(1).id} port={workPort({ pullRequest: answer })} onOpenEntity={doors.openEntity} {...some} />);

  it('says what stops the merge, whose move it is, and each check by its name', async () => {
    open(async () => page(row(1, { ...failing, openThreads: 1 }), {
      checks: [check('lint', { result: 'failed', conclusion: 'failure' }), check('test'), check('build', { conclusion: 'skipped', url: null })],
      threads: [{ path: 'src/map.ts', line: 12, author: 'noor', text: 'Draw a gap as a gap.', comments: 3, resolved: false, outdated: true }, { path: null, line: null, author: null, text: 'Done', comments: 1, resolved: true, outdated: false }],
    }), { onMerge: vi.fn() });
    expect((await screen.findByText('Checks failed')).textContent).toBe('Checks failed');
    expect(document.body.textContent).toContain('Checks failed on commit 5e0b3aa. Who acts now: Somebody has to pick it up. Its agent ended 1 h ago.');
    const checks = screen.getByRole('region', { name: 'Checks' });
    expect(texts(checks, 'li')).toEqual(['lintFailed4 min', 'testPassed4 min', 'buildSkipped4 min']);
    expect(within(checks).getByRole('link', { name: 'lint' }).getAttribute('href')).toBe('https://github.com/octo/widgets/runs/lint');
    expect(screen.getByRole('region', { name: 'Review comments' }).textContent).toContain('noor on src/map.ts:12, and the lines have changed sinceDraw a gap as a gap.3 comments1 is resolved.');
    // What stands in the way has no way past it, so no button says there is.
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });

  it('the one merge is behind one button that names the commit, and only where there is a confirmation to open', async () => {
    const onMerge = vi.fn();
    const first = open(async () => page(row(1)), { onMerge });
    fireEvent.click(await screen.findByRole('button', { name: 'Merge 5e0b3aa…' }));
    expect(onMerge).toHaveBeenCalledTimes(1);
    first.unmount();
    open(async () => page(row(1)));
    expect(await screen.findByText('Ready to merge')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });

  it('leads to its commit, its tasks and its agent, and says what nobody records', async () => {
    open(async () => page(row(1, { session: owner(1, { running: true, endedAt: null }) }), {
      commit: { id: ask(9).id, message: 'Draw the map\n\nWith four views.', author: 'mira', committedAt: back(30) },
    }));
    fireEvent.click(await screen.findByRole('button', { name: 'Draw the map' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(ask(9).id);
    fireEvent.click(screen.getByRole('button', { name: 'Task 1' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(1).task!.id);
    fireEvent.click(screen.getByRole('button', { name: 'Work 1' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(owner(1).id);
    expect(document.body.textContent).toContain('Helper 1. Running.');
    expect(document.body.textContent).toContain('Not recordedReviews by agents');
  });

  it('without checks it says so, and never that they passed', async () => {
    open(async () => page(row(1, { ciStatus: null, checks: { passed: 0, failed: 0, running: 0 }, headSha: HEAD, session: null, task: null, tasks: 0 })));
    expect((await screen.findByRole('region', { name: 'Checks' })).textContent).toBe('Checkstm8 has none for commit 5e0b3aa. Look at it on GitHub before you merge.');
    // None stored is not none: a 0 would say more than tm8 knows.
    expect(screen.getByRole('region', { name: 'Review comments' }).textContent).toBe('Review commentsNone is recorded. tm8 can read them only with a GitHub login for this Space.');
    expect(document.body.textContent).toContain('No task tracks it.');
    expect(document.body.textContent).toContain('tm8 knows no agent session it belongs to.');
    expect(document.body.textContent).not.toMatch(/passed/i);
  });
});

describe('an answer that does not come', () => {
  const refuse = (code: string) => async () => { throw Object.assign(new Error('relation "x" does not exist'), { code }); };

  it.each([
    ['forbidden', 'You cannot see this.', false], ['not_implemented', 'tm8 has nothing to show here.', false], ['upstream_unavailable', 'This could not be read.', true],
  ] as const)('%s: %s', async (code, words, again) => {
    show('board', { board: refuse(code) });
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(again);
    expect(document.body.textContent).not.toContain('relation');
  });

  it('what stays on screen says from when it is, and asking again brings the new one', async () => {
    let failing = false;
    const port = workPort({ board: async () => { if (failing) throw new Error('gone'); return board([session(1, cutOff)]); } });
    const reads = workReads(port, SPACE);
    const draw = () => render(<AgentsScreen reads={reads} page="board" viewerId={ME.id} doors={doors} />);
    const first = draw();
    await column('Needs a person');
    first.unmount();
    failing = true;
    reads.board.forget(null);
    // Its last answer was dropped with it: nothing is on screen, and the page says why.
    draw();
    expect(await screen.findByText('This could not be read.')).toBeTruthy();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await column('Needs a person')).toBeTruthy();
  });
});
