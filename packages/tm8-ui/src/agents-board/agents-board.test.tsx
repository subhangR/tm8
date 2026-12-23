// @vitest-environment jsdom
/** THE BOARD, THE LIST OF PULL REQUESTS AND THE PAGE OF ONE, on given answers: what stands where, what it says, and where it leads. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BOARD_ENDED_MAX, type EntityId } from '@tm8/contract';
import { AttentionProvider } from '../attention';
import { fakeSeam, req, SPACE as SPACE_ID } from '../attention/fake-attention-seam.test-support';
import { AgentsScreen } from './AgentsScreen';
import { PullRequestPage } from './PullRequestPage';
import { workReads } from './reads';
import { setView } from './view';
import {
  HEAD, ME, NOW, OTHER, SPACE, ask, back, board, check, checking, cutOff, failing, finished, list, merged, neverRead, owner, page, pull, row, session, withPull, workPort,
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
    expect(review.textContent).toContain('GitHub asked 2 min ago');
    expect(texts(await column('Ready to merge'), '.ab-card__title')).toEqual(['Work 4']);
    expect(texts(screen.getByRole('region', { name: 'Finished or ended' }), 'tbody .ab-door')).toEqual(['Work 5']);
    expect(screen.getByText('1 agent waits for you.')).toBeTruthy();
  });

  it('nothing is ready on what tm8 knew days ago, and the card says when GitHub was last asked', async () => {
    const then = back(5 * 24 * 60);
    showBoard([session(1, { ...finished, ...withPull(pull(44, { problem: 'no_access', lastPolledAt: then, fetchedAt: then })) })]);
    const review = await column('In review');
    expect(review.textContent).toContain('Not confirmed');
    expect(review.textContent).toContain('14 of 14 checks passed');
    expect(review.textContent).toContain('GitHub asked 5 days ago');
    expect((await column('Ready to merge')).textContent).toContain('Nothing is ready.');
  });

  it('a pull request that tm8 never read is on its card, and not in the count of open ones', async () => {
    showBoard([session(1, withPull(pull(9, neverRead)))]);
    expect(within(await column('Running')).getByRole('button', { name: 'Pull request octo/widgets 9, Not read yet' })).toBeTruthy();
    expect(screen.getByLabelText('Right now').textContent).toContain('With an open pull request0');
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

  it('a question is answered on Needs you, at the item it counts on, and what tm8 asks where the bell leads too', async () => {
    const openNeedsYou = vi.fn();
    const fake = fakeSeam([
      req({ id: ask(1).id, entityId: ask(1).entityId, rootId: 'task-1' as EntityId }),
      req({ id: ask(2).id, entityId: ask(2).entityId, rootId: 'task-2' as EntityId, origin: 'system', signal: 'form' }),
    ]);
    render(
      <AttentionProvider seam={fake.seam} spaceId={SPACE_ID} viewerId={ME.id} delayMs={0}>
        <AgentsScreen reads={workReads(workPort({ board: async () => board([session(1, { ask: ask(1) }), session(2, { ask: ask(2) })]) }), SPACE)}
          page="board" viewerId={ME.id} doors={{ ...doors, openNeedsYou }} />
      </AttentionProvider>,
    );
    const [first, second] = within(await column('Needs a person')).getAllByRole('button', { name: 'Answer it' });
    await waitFor(() => { fireEvent.click(first!); expect(openNeedsYou).toHaveBeenCalledWith('task-1'); });
    openNeedsYou.mockClear();
    doors.openEntity.mockClear();
    fireEvent.click(second!);
    expect(openNeedsYou).not.toHaveBeenCalled();
    expect(doors.openEntity).toHaveBeenCalledWith(ask(2).entityId, 'form');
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
    const [head, only] = within(await screen.findByRole('table', { name: 'Running' })).getAllByRole('row');
    expect(screen.queryByRole('region', { name: /^In review/ })).toBeNull();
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
    const running = await screen.findByRole('region', { name: 'Running, 1' });
    expect(texts(running, '.ab-card__title')).toEqual(['Work 1']);
    // How many of one project ended is not counted anywhere, so no number is given for it.
    expect(screen.getByRole('region', { name: 'Finished or ended' }).querySelector('.ab-count')!.textContent).toBe('0');
    expect(document.body.textContent).not.toContain('Ended since');
    first.unmount();
    showBoard(sessions);
    expect(texts(await column('Running'), '.ab-card__title')).toEqual(['Work 1']);
  });

  it('says so when more sessions ended than the board has, or more belong here', async () => {
    showBoard([session(1, finished)], { ended: BOARD_ENDED_MAX + 40, total: 231 });
    expect((await screen.findByRole('region', { name: 'Finished or ended' })).textContent).toContain(`Of the ${BOARD_ENDED_MAX + 40} sessions that ended, the board takes the last ${BOARD_ENDED_MAX}.`);
    expect(screen.getByText('231 sessions belong on this board. It shows and counts the 1 that started last.')).toBeTruthy();
    cleanup();
    showBoard([session(1, finished)]);
    await screen.findByRole('region', { name: 'Finished or ended' });
    expect(document.body.textContent).not.toContain('belong on this board');
  });

  it('what ended by itself is not said to be done: nobody marked it so', async () => {
    showBoard([session(1, { status: 'exited', endedKind: 'exited_clean', endedAt: back(180) })]);
    const over = await screen.findByRole('region', { name: 'Finished or ended' });
    expect(over.textContent).toContain('Ended3 h ago');
    expect(over.textContent).toContain('Where it says Ended, the process ended by itself and nobody marked its work as done.');
    expect(document.body.textContent).not.toMatch(/nothing (is )?left to do/i);
    cleanup();
    showBoard([session(1, finished)]);
    expect((await screen.findByRole('region', { name: 'Finished or ended' })).textContent).not.toContain('Where it says Ended');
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
        [row(1), row(2, failing), row(3, { ...failing, session: owner(3, { running: true, endedAt: null }) }), row(4, checking), row(5, { ciStatus: null, problem: 'no_access' }), row(6, { state: 'draft', session: null, task: null, tasks: 0 }),
          row(8, { problem: 'no_access' }), row(9, { heldByGitHub: 'behind' })],
        [row(7, { ...merged, settledAt: back(90) })],
      ),
    });
    expect(texts(await at('Ready to merge'), 'td')).toEqual(['#1 Change 1octo/widgets', 'Work 1Task: Task 1', 'Checks 14 of 14 checks passed on 5e0b3aaConflicts None with main', 'A person merges it.']);
    expect(texts(await at('Needs a fix'), '.ab-move')).toEqual(['Somebody has to pick it up. Its agent ended 1 h ago.', 'Its agent, which is running.']);
    expect((await at('Checks running')).textContent).toContain('5 of 14 checks still run on 5e0b3aa');
    const look = await at('Needs a look on GitHub');
    expect(texts(look, 'td').filter((_, i) => i % 4 === 2)).toEqual([
      'GitHub refused the login of tm8.', 'Nothing stopped the merge when tm8 last read it. GitHub refused the login of tm8.',
      'Checks 14 of 14 checks passed on 5e0b3aaConflicts None with mainGitHub says that its branch is behind the branch it merges into, and has to be brought up to date first',
    ]);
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

  it('those that tm8 never read stand apart, and are not counted as open', async () => {
    show('pull-requests', { pullRequests: async () => list([], [], { unread: [row(9, neverRead)], unreadTotal: 340 }) });
    const unread = await at('Not read yet');
    expect(unread.textContent).toContain('tm8 has never read these from GitHub, so it does not know whether they are open. The newest 1 of 340.');
    expect(texts(unread, 'td').slice(2)).toEqual(['GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.', 'A person looks at it on GitHub.']);
    expect(screen.getByLabelText('Right now').textContent).toContain('Open0Not read yet340');
    expect(screen.getByText('tm8 knows of no pull request that is open.')).toBeTruthy();
  });

  it('says that there is none, and how one comes here', async () => {
    show('pull-requests', { pullRequests: async () => list([]) });
    expect(await screen.findByText('No pull request is open.')).toBeTruthy();
    expect(document.body.textContent).toContain('One comes here when an agent or a person links a pull request to a task.');
  });
});

describe('the page of one pull request', () => {
  const open = (answer: () => Promise<ReturnType<typeof page>>, some: Partial<Parameters<typeof PullRequestPage>[0]> = {}) =>
    render(<PullRequestPage id={row(1).id} port={workPort({ pullRequest: answer })} onOpenEntity={doors.openEntity} stored={<p>What is stored on it</p>} {...some} />);
  const merge = { open: vi.fn(), onDoubt: vi.fn() };

  it('says what stops the merge, whose move it is, and each check by its name', async () => {
    open(async () => page(row(1, { ...failing, openThreads: 1 }), {
      checks: [check('lint', { result: 'failed', conclusion: 'failure' }), check('test'), check('build', { conclusion: 'skipped', url: null })],
      threads: [{ path: 'src/map.ts', line: 12, author: 'noor', text: 'Draw a gap as a gap.', comments: 3, resolved: false, outdated: true }, { path: null, line: null, author: null, text: 'Done', comments: 1, resolved: true, outdated: false }],
    }), { merge });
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
    const first = open(async () => page(row(1)), { merge });
    fireEvent.click(await screen.findByRole('button', { name: 'Merge 5e0b3aa…' }));
    expect(merge.open).toHaveBeenCalledTimes(1);
    expect(merge.onDoubt).toHaveBeenLastCalledWith(null);
    first.unmount();
    open(async () => page(row(1)));
    expect(await screen.findByText('Ready to merge')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
  });

  it('is merged as soon as the row around it says so, and not only when this page asks again', async () => {
    const props = { id: row(1).id, port: workPort({ pullRequest: async () => page(row(1)) }), merge, stored: null };
    const { rerender } = render(<PullRequestPage {...props} rowState="open" />);
    await screen.findByRole('button', { name: 'Merge 5e0b3aa…' });
    rerender(<PullRequestPage {...props} rowState="merged" />);
    expect(screen.getByText('Merged')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Merge/ })).toBeNull();
    expect(document.body.textContent).not.toContain('Ready to merge');
  });

  it('one that tm8 never read says so, and still has the way to merge what somebody looked at on GitHub', async () => {
    open(async () => page(row(1, { ...neverRead, title: null })), { merge });
    expect(await screen.findByText('Not read yet')).toBeTruthy();
    expect(document.body.textContent).toContain('tm8 has never read it, so it does not know whether it is open. GitHub does not show it to tm8');
    fireEvent.click(screen.getByRole('button', { name: 'Merge…' }));
    expect(merge.open).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['upstream_unavailable', 'This could not be read.'], ['not_implemented', null], ['not_found', null],
  ] as const)('when it does not come (%s), what is stored on the pull request stands there as before', async (code, words) => {
    open(async () => { throw Object.assign(new Error('x'), { code }); });
    expect(await screen.findByText('What is stored on it')).toBeTruthy();
    if (words) expect(screen.getByText(words)).toBeTruthy();
    // A server that is older than this page has nothing to be sorry for: it shows what it always did.
    else expect(screen.getByTestId('pull-request-page').textContent).toBe('What is stored on it');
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
