/** THE WORDS THAT DEPEND ON WHO READS THEM, AND WHEN. Which column a session stands in, and why, is pinned in the contract. */
import { describe, expect, it } from 'vitest';
import {
  HEAD, ME, NOW, OTHER, ask, back, board, check, checking, cutOff, failing, finished, merged, owner, page, pull, row, session, withPull,
} from './work-board.testkit';
import { agentLine, askedOf, checkTook, checkWord, checksLine, lanesOf, lastAsked, needsOf, nextMove, quietLine, settledLine, standingFor, standingTime, storyOf, waitLine } from './words';

describe('who is waited for', () => {
  it('names the person who was asked, and says "you" only to that person', () => {
    const s = session(1, { ask: ask(1), asks: 1 });
    expect(standingFor(s, ME.id).word).toBe('Waits for you');
    expect(standingFor(s, OTHER.id).word).toBe('Waits for Mira');
    expect(standingFor(s, null).word).toBe('Waits for Mira');
    expect(askedOf(ask(1, { person: null }), ME.id)).toBe('a person');
  });

  it('a merge that is asked for is that merge, whoever was asked', () => {
    const s = session(1, { ...withPull(pull(7)), ask: ask(1, { toMerge: true, person: OTHER }), asks: 1 });
    expect(standingFor(s, ME.id)).toMatchObject({ lane: 'ready', word: 'Ready to merge' });
  });

  it('counts the agents that wait, for you and for somebody else', () => {
    const [yours, others, anybody] = [session(1, { ask: ask(1) }), session(2, { ask: ask(2, { person: OTHER }) }), session(5, { ask: ask(5, { person: null }) })];
    expect(waitLine([], ME.id)).toEqual({ yours: 0, text: 'No agent waits for an answer.' });
    expect(waitLine([yours], ME.id)).toEqual({ yours: 1, text: '1 agent waits for you.' });
    expect(waitLine([yours, session(3, { ask: ask(3) }), others], ME.id)).toEqual({ yours: 2, text: '2 agents wait for you, and 1 for somebody else.' });
    expect(waitLine([yours, others, anybody], ME.id).text).toBe('1 agent waits for you, 1 for anybody, and 1 for somebody else.');
    expect(waitLine([others], ME.id)).toEqual({ yours: 0, text: 'No agent waits for you. 1 agent waits for somebody else.' });
    // Nobody knows who is reading: then nobody in particular is not mistaken for them.
    expect(waitLine([anybody], null)).toEqual({ yours: 0, text: 'No agent waits for you. 1 agent waits for anybody.' });
    // Nobody waits for an answer about a pull request that is ready: that is a merge, and the board has a column for it.
    expect(waitLine([session(4, { ...withPull(pull(7)), ask: ask(4, { toMerge: true }) })], ME.id).text).toBe('No agent waits for an answer.');
  });
});

describe('what an agent is, and since when', () => {
  it.each([
    [session(1), 'Running for 3 h 12 min'],
    [session(1, { status: 'spawning', startedAt: back(1) }), 'Starting for 1 min'],
    [session(1, finished), 'Finished 2 h ago'],
    [session(1, { outcome: 'completed' }), 'Finished, its process is still open'],
    [session(1, cutOff), 'Interrupted 30 min ago'],
    [session(1, { ...finished, endedAt: back(47 * 60 + 5) }), 'Finished 47 h 5 min ago'],
    [session(1, { ...finished, endedAt: back(68 * 60) }), 'Finished 2 days ago'],
  ] as const)('%#: %s', (s, line) => { expect(agentLine(s, NOW)).toBe(line); });

  it('says how long the terminal is quiet, and claims nothing more', () => {
    expect(quietLine(session(1, { status: 'idle', statusSince: back(125) }), NOW)).toBe('Terminal quiet for 2 h 5 min');
    // A pause between two lines says nothing, and neither does the terminal of an agent that is done.
    expect(quietLine(session(1, { status: 'idle', statusSince: back(0.5) }), NOW)).toBeNull();
    expect(quietLine(session(1, { status: 'idle', statusSince: back(125), outcome: 'completed' }), NOW)).toBeNull();
    expect(quietLine(session(1), NOW)).toBeNull();
  });

  it('beside the word of a column stands how long that has been so, and nothing when the word is about the pull request', () => {
    const time = (s: Parameters<typeof standingFor>[0]) => standingTime(s, standingFor(s, ME.id), NOW);
    expect(time(session(1))).toBe('3 h 12 min');
    expect(time(session(1, { ask: ask(1) }))).toBe('40 min');
    expect(time(session(1, { ...finished, ...withPull(pull(7)) }))).toBeNull();
  });
});

describe('the columns', () => {
  it('have every session once, and what nobody has to act on stands below them', () => {
    const sessions = [
      session(1), session(2, { ask: ask(2) }), session(3, { ...finished, ...withPull(pull(3, checking)) }), session(4, { ...finished, ...withPull(pull(4)) }), session(5, finished),
    ];
    const { lanes, ended } = lanesOf(board(sessions).sessions, ME.id);
    expect(lanes.map((l) => [l.id, l.sessions.map((x) => x.session.title)])).toEqual([
      ['running', ['Work 1']], ['person', ['Work 2']], ['review', ['Work 3']], ['ready', ['Work 4']],
    ]);
    expect(ended.map((x) => x.session.title)).toEqual(['Work 5']);
  });

  it('a person reads first what waits for them, the longest wait on top, and last what was cut off', () => {
    const sessions = [
      session(1, cutOff),
      session(2, { ...finished, ...withPull(pull(2, failing)) }),
      session(3, { ask: ask(3, { person: OTHER, at: back(500) }) }),
      session(4, { ask: ask(4, { at: back(5) }) }),
      session(5, { ask: ask(5, { at: back(50) }) }),
      session(6, { ...cutOff, endedAt: back(3) }),
    ];
    const of = (viewer: string) => lanesOf(sessions, viewer).lanes.find((l) => l.id === 'person')!.sessions.map((x) => x.session.title);
    expect(of(ME.id)).toEqual(['Work 5', 'Work 4', 'Work 3', 'Work 2', 'Work 6', 'Work 1']);
    expect(of(OTHER.id)).toEqual(['Work 3', 'Work 5', 'Work 4', 'Work 2', 'Work 6', 'Work 1']);
  });

  it('what ended last stands first', () => {
    const { ended } = lanesOf([session(1, finished), session(2, { ...finished, endedAt: back(5) }), session(3, { outcome: 'completed', startedAt: back(60) })], ME.id);
    expect(ended.map((x) => x.session.title)).toEqual(['Work 2', 'Work 3', 'Work 1']);
  });
});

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
      'Checks: 1 of 14 checks failed on 5e0b3aa (block)', 'Conflicts: With main (block)', 'Comments: 2 not resolved (wait)',
    ]);
    expect(lines({ ciStatus: null, checks: { passed: 0, failed: 0, running: 0 }, mergeState: null })).toEqual(['Checks: No result on 5e0b3aa (idle)', 'Conflicts: Not known (idle)']);
    expect(lines({ heldByGitHub: true })).toContain('GitHub: Waits for something it requires, often a review (info)');
    // GitHub calls it blocked while a required check fails, too. The check already says that.
    expect(lines({ ...failing, heldByGitHub: true })).toHaveLength(2);
  });

  it('what is shown of it says when it is old, and why nothing newer comes', () => {
    const old = (some: Parameters<typeof pull>[1]) => needsOf(pull(1, some), NOW).find((n) => n.id === 'old')?.text;
    expect(old({})).toBeUndefined();
    expect(old({ lastPolledAt: back(119) })).toBeUndefined();
    expect(old({ lastPolledAt: back(180) })).toBe('3 h ago');
    expect(old({ problem: 'no_access' })).toBe('2 min ago. GitHub refused the login of tm8.');
    expect(old({ followed: false, lastPolledAt: back(300) })).toBe('5 h ago. No task tracks it, so tm8 does not ask GitHub about it.');
    // Somebody wrote its checks down by hand.
    expect(old({ lastPolledAt: null })).toBe('tm8 has not asked GitHub about it yet.');
    // Where the checks are not known the state says the same.
    expect(old({ problem: 'no_access', ciStatus: null })).toBeUndefined();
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
  ] as const)('says whose move it is: %s', (_, pr, text, person) => { expect(nextMove(pr, NOW)).toEqual({ text, person }); });

  it('says when it was merged, or that nobody wrote it down', () => {
    expect(settledLine(row(1, { ...merged, settledAt: back(90) }), NOW)).toBe('Merged 1 h 30 min ago');
    expect(settledLine(row(1, { state: 'closed' }), NOW)).toBe('Closed, when is not recorded');
  });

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

  it('a merge on GitHub is not said to be one of tm8’s', () => {
    expect(storyOf(page(row(1, { ...merged, settledAt: back(10) }))).at(-1)).toMatchObject({ title: 'It was merged on GitHub', tone: 'merged' });
    expect(storyOf(page(row(1, { state: 'closed', settledAt: back(10) }))).at(-1)).toMatchObject({ title: 'It was closed without a merge' });
    expect(storyOf(page(row(1)))).toHaveLength(1);
  });
});
