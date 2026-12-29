// @vitest-environment jsdom
/** THE LIST OF PULL REQUESTS AND THE PAGE OF ONE, on given answers: what stands where, what it says, and where it leads. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AgentsScreen } from './AgentsScreen';
import { PullRequestPage } from './PullRequestPage';
import { workReads } from './reads';
import type { WorkDoors } from './view';
import { HEAD, ME, NOW, SPACE, ask, back, check, checking, failing, list, merged, neverRead, owner, page, row, workPort } from './work-board.testkit';

const doors = { openEntity: vi.fn(), openPage: vi.fn() };
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const show = (pullRequests: () => Promise<ReturnType<typeof list>>) =>
  render(<AgentsScreen reads={workReads(workPort({ pullRequests }), SPACE)} page="pull-requests" viewerId={ME.id} who="mira" doors={doors as unknown as WorkDoors} />);
/** What stands there. The letter on a face is not read out, so it is not part of it. */
const texts = (el: HTMLElement, selector: string) => [...el.querySelectorAll(selector)].map((x) => {
  const copy = x.cloneNode(true) as Element;
  copy.querySelectorAll('.kit-avatar').forEach((face) => face.remove());
  return copy.textContent;
});

describe('the pull requests', () => {
  const at = (name: string) => screen.findByRole('region', { name });
  /** Each line: what it is called, what decides about it, its number, and since when. */
  const lines = (el: HTMLElement) => within(el).getAllByTestId('pull-request-row').map((line) => texts(line, '.ag-line__name, .kit-state, .ag-line__rest, .ag-who__name, time'));

  it('stand under what they need, one line each, with what decides about it', async () => {
    show(async () => list(
      [row(1), row(2, failing), row(3, { ...failing, session: owner(3, { running: true, endedAt: null }) }), row(4, checking), row(5, { ciStatus: null, problem: 'no_access' }), row(6, { state: 'draft', session: null, task: null, tasks: 0 }),
        row(8, { problem: 'no_access' }), row(9, { heldByGitHub: 'behind' })],
      [row(7, { ...merged, settledAt: back(90) })],
    ));
    expect(lines(await at('Ready to merge'))).toEqual([['Change 1', '14 of 14 checks passed', 'widgets #1', '3 h']]);
    expect(lines(await at('Needs a fix')).map(([, word, rest]) => [word, rest])).toEqual([['1 of 14 checks failed', 'its agent has ended'], ['1 of 14 checks failed', 'its agent is on it']]);
    expect(lines(await at('Checks running'))).toEqual([['Change 4', '5 of 14 checks still run', 'widgets #4', '3 h']]);
    expect(lines(await at('Needs a look on GitHub')).map(([, word, rest]) => [word, rest])).toEqual([
      ['Checks not known', 'GitHub refused the login of tm8.'], ['Not confirmed', 'Nothing stopped the merge when tm8 last read it. GitHub refused the login of tm8.'],
      ['Held back', 'GitHub says that its branch is behind the branch it merges into, and has to be brought up to date first'],
    ]);
    expect(lines(await at('Merged or closed'))).toEqual([['Change 7', 'Merged', 'widgets #7', '1 h']]);
    expect(screen.getByText('1 pull request is ready for a person to merge. 1 needs a fix, and no agent is on it.')).toBeTruthy();
  });

  it('a line leads to the pull request, whose page has its agent and its task, and nothing here merges', async () => {
    show(async () => list([row(1)]));
    const ready = await at('Ready to merge');
    fireEvent.click(within(ready).getByRole('button'));
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(1).id, 'pull_request');
    expect(screen.queryByRole('button', { name: /merge/i })).toBeNull();
  });

  it('those that tm8 never read stand apart, and are not counted as open', async () => {
    show(async () => list([], [], { unread: [row(9, neverRead)], unreadTotal: 340 }));
    const unread = await at('Not read yet');
    expect(unread.textContent).toContain('tm8 has never read these from GitHub, so it does not know whether they are open. The newest 1 of 340.');
    expect(lines(unread)[0]!.slice(1, 3)).toEqual(['Not read yet', 'GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.']);
    expect(screen.getByText('tm8 knows of no pull request that is open.')).toBeTruthy();
  });

  it('says that there is none, and how one comes here', async () => {
    show(async () => list([]));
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
    expect(texts(screen.getByRole('list', { name: 'What is in the way' }), 'li')).toEqual(['Checks 1 of 14 checks failed on 5e0b3aa', 'Comments 1 not resolved']);
    const checks = screen.getByRole('region', { name: 'Checks' });
    // What failed is read at once. What passed is a number, with the names behind it.
    expect(texts(checks, ':scope > ul > li')).toEqual(['lintFailed4 min']);
    expect(texts(checks, 'details')).toEqual(['2 passedtestPassed4 minbuildSkipped4 min']);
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
    // Ready means that nothing is in the way, and then there is no list of it.
    expect(screen.queryByRole('list', { name: 'What is in the way' })).toBeNull();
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

  it('leads to its commit, its tasks and its agent', async () => {
    open(async () => page(row(1, { session: owner(1, { running: true, endedAt: null }) }), {
      commit: { id: ask(9).id, message: 'Draw the map\n\nWith four views.', author: 'mira', committedAt: back(30) },
    }));
    fireEvent.click(await screen.findByRole('button', { name: 'Draw the map' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(ask(9).id);
    fireEvent.click(screen.getByRole('button', { name: 'Task 1' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(row(1).task!.id);
    fireEvent.click(screen.getByRole('button', { name: 'Work 1' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(owner(1).id);
    expect(screen.getByLabelText('The pull request').textContent).toContain('AgentWork 1 Helper 1, workingTaskTask 1 In review');
  });

  it('without checks it says so, and never that they passed', async () => {
    open(async () => page(row(1, { ciStatus: null, checks: { passed: 0, failed: 0, running: 0 }, headSha: HEAD, session: null, task: null, tasks: 0 })));
    expect((await screen.findByRole('region', { name: 'Checks' })).textContent).toBe('Checkstm8 has none for commit 5e0b3aa. Look at it on GitHub before you merge.');
    // None stored is not none: a 0 would say more than tm8 knows.
    const facts = screen.getByLabelText('The pull request').textContent;
    expect(facts).toContain('Review commentsNone is recorded. tm8 can read them only with a GitHub login for this space.');
    expect(facts).toContain('AgentNone is known. A person may have made it.TaskNone. tm8 reads its checks by itself once a task has it.');
    expect(document.body.textContent).not.toMatch(/passed/i);
  });
});

describe('an answer that does not come', () => {
  const refuse = (code: string) => async () => { throw Object.assign(new Error('relation "x" does not exist'), { code }); };

  it.each([
    ['forbidden', 'You cannot see this.', false], ['not_implemented', 'tm8 has nothing to show here.', false], ['upstream_unavailable', 'This could not be read.', true],
  ] as const)('%s: %s', async (code, words, again) => {
    show(refuse(code));
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(again);
    expect(document.body.textContent).not.toContain('relation');
  });
});
