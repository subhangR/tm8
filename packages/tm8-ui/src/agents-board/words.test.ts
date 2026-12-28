/** THE WORDS OF PULL REQUESTS that depend on when they are read. What a state is called, and why, is pinned in the contract. */
import { describe, expect, it } from 'vitest';
import { HEAD, ME, NOW, back, check, checking, failing, merged, neverRead, owner, page, pull, row } from './work-board.testkit';
import { checkTook, checkWord, checksLine, lastAsked, mergeDoubt, needsOf, nextMove, pullLine, storyOf } from './words';

describe('a pull request', () => {
  it('its checks are counted, and none is not the same as passed', () => {
    expect(checksLine(pull(1))).toBe('14 of 14 checks passed');
    expect(checksLine(pull(1, failing))).toBe('1 of 14 checks failed');
    expect(checksLine(pull(1, checking))).toBe('5 of 14 checks still run');
    expect(checksLine(pull(1, { checks: { passed: 0, failed: 0, running: 1 } }))).toBe('1 of 1 check still runs');
    expect(checksLine(pull(1, { checks: { passed: 0, failed: 0, running: 0 } }))).toBeNull();
  });

  it('what a merge asks for names the commit, and says what is not known', () => {
    const lines = (some: Parameters<typeof pull>[1]) => needsOf(pull(1, some), NOW).map((n) => `${n.head}: ${n.text} (${n.tone})`);
    expect(lines({})).toEqual(['Checks: 14 of 14 checks passed on 5e0b3aa (run)', 'Conflicts: None with main (run)']);
    expect(lines({ ...failing, mergeState: 'conflicted', openThreads: 2 })).toEqual([
      'Checks: 1 of 14 checks failed on 5e0b3aa (block)', 'Conflicts: With main (block)', 'Comments: 2 not resolved (idle)',
    ]);
    expect(lines({ ciStatus: null, checks: { passed: 0, failed: 0, running: 0 }, mergeState: null })).toEqual(['Checks: No result on 5e0b3aa (idle)', 'Conflicts: Not known (idle)']);
    expect(lines({ heldByGitHub: 'blocked' })).toContain('GitHub: says that something it requires is missing, often a review (idle)');
    expect(lines({ heldByGitHub: 'behind' })).toContain('GitHub: says that its branch is behind the branch it merges into, and has to be brought up to date first (idle)');
    // GitHub calls it blocked while a required check fails, too. The check already says that.
    expect(lines({ ...failing, heldByGitHub: 'blocked' })).toHaveLength(2);
  });

  it('the confirmation of a merge gets the sentence of the page, wherever the page does not call it ready and nothing stops the merge', () => {
    const doubt = (some: Parameters<typeof pull>[1]) => mergeDoubt(pull(1, some), NOW);
    expect(doubt({})).toBeNull();
    expect(doubt({ heldByGitHub: 'unstable' })).toBe('GitHub says that a check has not passed, though it does not require that one.');
    expect(doubt({ problem: 'no_access' })).toBe('Nothing stopped the merge when tm8 last read it. GitHub refused the login of tm8.');
    // For these the confirmation has its own reason.
    for (const some of [failing, checking, { ciStatus: null }, neverRead, merged]) expect(doubt(some)).toBeNull();
  });

  it('what is shown of it says when it is old, and why nothing newer comes', () => {
    const old = (some: Parameters<typeof pull>[1]) => needsOf(pull(1, some), NOW).find((n) => n.id === 'old')?.text;
    expect(old({})).toBeUndefined();
    expect(old({ lastPolledAt: back(119) })).toBeUndefined();
    expect(old({ lastPolledAt: back(180) })).toBe('3 h ago');
    expect(old({ ...failing, problem: 'no_access' })).toBe('2 min ago. GitHub refused the login of tm8.');
    expect(old({ followed: false, lastPolledAt: back(300) })).toBe('5 h ago. No task tracks it, so tm8 does not ask GitHub about it.');
    // Somebody wrote its checks down by hand.
    expect(old({ lastPolledAt: null })).toBe('tm8 has not asked GitHub about it yet.');
    // Where the state itself is about what nobody knows, it says the same.
    for (const some of [{ ciStatus: null }, {}, neverRead]) expect(old({ problem: 'no_access', ...some })).toBeUndefined();
    // Nothing new is expected of what is merged.
    expect(lastAsked(pull(1, { ...merged, followed: false }), NOW)).toEqual({ text: '2 min ago', old: false });
  });

  it.each([
    ['ready', row(1), 'A person merges it.', true],
    ['a fix, with an agent that runs', row(1, { ...failing, session: owner(1, { running: true, endedAt: null }) }), 'Its agent, which is running.', false],
    ['a fix, and the agent ended', row(1, failing), 'Somebody has to pick it up. Its agent ended 1 h ago.', true],
    ['a fix, and no agent is known', row(1, { ...failing, session: null }), 'Somebody has to pick it up. tm8 knows no agent that it belongs to.', true],
    ['checks that run', row(1, checking), 'Nobody. Its checks are running.', false],
    ['no result', row(1, { ciStatus: null }), 'A person looks at it on GitHub.', true],
    ['GitHub does not show it to tm8', row(1, neverRead), 'A person looks at it on GitHub.', true],
    ['linked a moment ago', row(1, { ...neverRead, problem: null, lastPolledAt: null }), 'tm8. It has not asked GitHub yet.', false],
  ] as const)('says whose move it is: %s', (_, pr, text, person) => { expect(nextMove(pr, NOW)).toEqual({ text, person }); });

  it.each([
    ['ready', {}, '14 of 14 checks passed', null, 'run'],
    ['failed, and its agent runs', { ...failing, session: owner(1, { running: true, endedAt: null }) }, '1 of 14 checks failed', 'its agent is on it', 'trouble'],
    ['failed, and its agent ended', failing, '1 of 14 checks failed', 'its agent has ended', 'trouble'],
    ['conflicts, and nobody knows an agent for it', { mergeState: 'conflicted', session: null }, 'Conflicts with main', 'no agent is known for it', 'trouble'],
    ['checks that run', checking, '5 of 14 checks still run', null, 'run'],
    ['GitHub holds it back', { heldByGitHub: 'behind' }, 'Held back', 'GitHub says that its branch is behind the branch it merges into, and has to be brought up to date first', 'quiet'],
    ['never read', neverRead, 'Not read yet', 'GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.', 'quiet'],
    ['a draft', { state: 'draft' }, 'Draft', '14 of 14 checks passed', 'quiet'],
    ['merged', { ...merged, settledAt: back(90) }, 'Merged', null, 'quiet'],
  ] as const)('says what decides about it in one line: %s', (_, some, word, rest, tone) => { expect(pullLine(row(1, some as never), NOW)).toEqual({ word, rest, tone }); });

  it('a check has GitHub’s own word where that says more, and its time where both ends are known', () => {
    expect(checkWord(check('a'))).toEqual({ word: 'Passed', tone: 'done' });
    expect(checkWord(check('a', { conclusion: 'skipped' }))).toEqual({ word: 'Skipped', tone: 'idle' });
    expect(checkWord(check('a', { result: 'failed', conclusion: 'timed_out' }))).toEqual({ word: 'Took too long', tone: 'block' });
    expect(checkWord(check('a', { result: 'failed', conclusion: 'failure' }))).toEqual({ word: 'Failed', tone: 'block' });
    expect(checkWord(check('a', { result: 'running', conclusion: null }))).toEqual({ word: 'Running', tone: 'info' });
    expect(checkTook(check('a'))).toBe('4 min');
    expect(checkTook(check('a', { endedAt: null }))).toBeNull();
  });
});

describe('what happened to a pull request', () => {
  it('is only what somebody wrote down, oldest first', () => {
    const story = storyOf(page(row(1, { ...merged, settledAt: back(10) }), {
      commit: { id: row(1).id, message: 'Draw the map\n\nWith four views.', author: 'mira', committedAt: back(100) },
      sentBack: [
        { at: back(150), what: 'check', name: 'lint', commit: 'a4471be0', state: 'sent', why: null },
        { at: back(140), what: 'conflict', name: null, commit: 'a4471be0', state: 'dropped', why: 'branch_moved' },
        { at: back(130), what: 'comment', name: 'src/map.ts', commit: null, state: 'waiting', why: null },
      ],
      merge: { at: back(10), by: ME, commit: HEAD, mergeCommit: null },
    }));
    expect(story.map((l) => [l.title, l.detail])).toEqual([
      ['tm8 heard of it for the first time', undefined],
      ['The check “lint” failed on a4471be', 'tm8 sent it to its agent.'],
      ['Its branch got conflicts on a4471be', 'tm8 did not send it: a new commit came first.'],
      ['Somebody commented on src/map.ts', 'tm8 keeps it for its agent, which is not running.'],
      ['Commit 5e0b3aa: Draw the map', undefined],
      ['Mira merged it in tm8', 'Commit 5e0b3aa.'],
    ]);
  });

  it('what waits for an agent whose process runs is only not sent yet', () => {
    const waiting = (running: boolean) => storyOf(page(row(1, { ...failing, session: owner(1, running ? { running, endedAt: null } : {}) }), {
      sentBack: [{ at: back(5), what: 'check', name: 'tests', commit: HEAD, state: 'waiting', why: null }],
    })).at(-1)!.detail;
    expect(waiting(true)).toBe('tm8 has not sent it to its agent yet.');
    expect(waiting(false)).toBe('tm8 keeps it for its agent, which is not running.');
  });

  it('a merge on GitHub is not said to be one of tm8’s', () => {
    expect(storyOf(page(row(1, { ...merged, settledAt: back(10) }))).at(-1)).toMatchObject({ title: 'It was merged on GitHub' });
    expect(storyOf(page(row(1, { state: 'closed', settledAt: back(10) }))).at(-1)).toMatchObject({ title: 'It was closed without a merge' });
    expect(storyOf(page(row(1)))).toHaveLength(1);
  });
});
