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
  const at = (name: string) => screen.findByRole('region', { name: new RegExp(`^${name}, `) });

  it('stand under what they need, each with its agent, its task and who acts now', async () => {
    show(async () => list(
      [row(1), row(2, failing), row(3, { ...failing, session: owner(3, { running: true, endedAt: null }) }), row(4, checking), row(5, { ciStatus: null, problem: 'no_access' }), row(6, { state: 'draft', session: null, task: null, tasks: 0 }),
        row(8, { problem: 'no_access' }), row(9, { heldByGitHub: 'behind' })],
      [row(7, { ...merged, settledAt: back(90) })],
    ));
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
    show(async () => list([row(1)]));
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
    show(async () => list([], [], { unread: [row(9, neverRead)], unreadTotal: 340 }));
    const unread = await at('Not read yet');
    expect(unread.textContent).toContain('tm8 has never read these from GitHub, so it does not know whether they are open. The newest 1 of 340.');
    expect(texts(unread, 'td').slice(2)).toEqual(['GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.', 'A person looks at it on GitHub.']);
    expect(screen.getByLabelText('Right now').textContent).toContain('Open0Not read yet340');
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
    show(refuse(code));
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(again);
    expect(document.body.textContent).not.toContain('relation');
  });
});
