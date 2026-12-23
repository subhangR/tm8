/**
 * Where a piece of work stands, in words. The board, the list of pull requests and the page of one all draw what these
 * rules say, so what is pinned here is the column, the word and the sentence a person reads.
 */
import { describe, expect, it } from 'vitest';
import {
  BoardSessionSchema,
  LANES,
  PULL_REQUEST_GROUPS,
  agentState,
  groupOf,
  isOpen,
  leadPullRequest,
  mergeBlockOf,
  pullRequestState,
  standingOf,
  whyNotRead,
  type BoardSession,
  type WorkAsk,
  type WorkPullRequest,
} from '../src/index.js';

const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
const AT = '2026-12-22T10:00:00.000Z';
/** Five minutes after tm8 last asked GitHub. */
const NOW = Date.parse(AT) + 5 * 60_000;
const hoursAgo = (n: number): string => new Date(NOW - n * 3_600_000).toISOString();
const id =(n: number): string => `01a00000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const pull = (over: Partial<WorkPullRequest> = {}): WorkPullRequest => ({
  id: id(1), repository: 'octo/widgets', number: 7, title: 'Draw the map', url: 'https://github.com/octo/widgets/pull/7',
  state: 'open', headRef: 'map', baseRef: 'main', headSha: HEAD, ciStatus: 'passing', mergeState: 'clean', heldByGitHub: null,
  fetchedAt: AT, lastPolledAt: AT, followed: true, problem: null,
  checks: { passed: 14, failed: 0, running: 0 }, openThreads: 0, firstSeenAt: AT, ...over,
});
/** Linked by its address, and nothing more. */
const NEVER_READ = { fetchedAt: null, headSha: null, headRef: null, baseRef: null, ciStatus: null, mergeState: null, checks: { passed: 0, failed: 0, running: 0 } } as const;
const stateOf = (over: Partial<WorkPullRequest> = {}) => pullRequestState(pull(over), NOW);
const ask =(over: Partial<WorkAsk> = {}): WorkAsk => ({
  id: id(2), entityId: id(3), entityKind: 'form', words: 'Which colour?', person: { id: id(4), title: 'Mira' }, at: AT, toMerge: false, ...over,
});
const session = (over: Partial<BoardSession> = {}): BoardSession => ({
  id: id(5), title: 'Draw the map', teammate: { id: id(6), title: 'Helper' }, model: 'claude-opus-5-5', agentTool: 'claude-code', project: null,
  status: 'running', statusSince: AT, outcome: 'open', endedKind: null, startedAt: AT, endedAt: null,
  task: null, tasks: 0, ask: null, asks: 0, pullRequests: [], pulls: 0, ...over,
});
const ended = (endedKind: string | null, over: Partial<BoardSession> = {}): BoardSession =>
  session({ status: 'failed', endedKind, endedAt: AT, ...over });

describe('the state of a pull request', () => {
  it.each([
    [{}, 'ready', 'Ready to merge'],
    [{ heldByGitHub: 'blocked' }, 'held', 'Held back'],
    [{ problem: 'no_access' }, 'old', 'Not confirmed'],
    [NEVER_READ, 'unread', 'Not read yet'],
    [{ mergeState: 'conflicted' }, 'conflict', 'Conflicts'],
    [{ ciStatus: 'failing' }, 'failed', 'Checks failed'],
    [{ ciStatus: 'pending' }, 'running', 'Checks running'],
    [{ ciStatus: null }, 'unknown', 'Checks not known'],
    [{ headSha: null, ciStatus: null }, 'unknown', 'Checks not known'],
    [{ state: 'draft' }, 'draft', 'Draft'],
    [{ state: 'merged' }, 'merged', 'Merged'],
    [{ state: 'closed' }, 'closed', 'Closed'],
  ] as const)('%o reads %s', (over, key, word) => {
    expect(pullRequestState(pull(over), NOW)).toMatchObject({ key, word });
  });

  it('is ready exactly when the merge door would let it through, and says why not in the same words', () => {
    const all: Partial<WorkPullRequest>[] = [
      {}, { mergeState: 'conflicted' }, { ciStatus: 'failing' }, { ciStatus: 'pending' }, { ciStatus: null }, { state: 'draft' }, { state: 'merged' }, { headSha: '5e0b3aa' },
    ];
    for (const over of all) {
      const block = mergeBlockOf(pull(over));
      expect(pullRequestState(pull(over), NOW).key === 'ready', JSON.stringify(over)).toBe(block === null);
    }
    expect(stateOf({ ciStatus: 'failing' }).why).toBe('Checks failed on commit 5e0b3aa.');
    expect(stateOf({ mergeState: 'conflicted' }).why).toBe('Its branch has conflicts with the branch it merges into.');
  });

  it('a pull request GitHub holds back is not called ready, and says what GitHub said', () => {
    expect(stateOf({ heldByGitHub: 'blocked' }).why).toBe('GitHub says that something it requires is missing, often a review.');
    expect(stateOf({ heldByGitHub: 'behind' })).toMatchObject({ key: 'held', why: 'GitHub says that its branch is behind the branch it merges into, and has to be brought up to date first.' });
    expect(stateOf({ heldByGitHub: 'unstable' })).toMatchObject({ key: 'held', why: 'GitHub says that a check has not passed, though it does not require that one.' });
    // GitHub also calls it blocked while a check it requires has failed. The check is the news.
    expect(stateOf({ heldByGitHub: 'blocked', ciStatus: 'failing' }).key).toBe('failed');
  });

  it('what tm8 last knew more than a day ago, or is refused since, is not called ready', () => {
    // GitHub had no news for four days, and said so an hour ago. That is an answer of today.
    expect(stateOf({ lastPolledAt: hoursAgo(23), fetchedAt: hoursAgo(90) }).key).toBe('ready');
    expect(stateOf({ lastPolledAt: hoursAgo(25), fetchedAt: hoursAgo(90) })).toMatchObject({ key: 'old', why: 'Nothing stopped the merge when tm8 last read it, more than a day ago.' });
    expect(stateOf({ lastPolledAt: hoursAgo(25), followed: false }).why).toBe('Nothing stopped the merge when tm8 last read it, more than a day ago. No task tracks it, so tm8 does not ask GitHub about it.');
    // Read by hand, and never by tm8 itself.
    expect(stateOf({ lastPolledAt: null, fetchedAt: hoursAgo(2) }).key).toBe('ready');
    expect(stateOf({ problem: 'no_access' }).why).toBe('Nothing stopped the merge when tm8 last read it. GitHub refused the login of tm8.');
    for (const problem of ['not_found', 'no_checks'] as const) expect(stateOf({ problem }).key, problem).toBe('old');
    // One look that failed says nothing against the answer before it, until that one is a day old, however often tm8 asked since.
    for (const problem of ['no_answer', 'own_error'] as const) {
      expect(stateOf({ problem, fetchedAt: hoursAgo(2) }).key, problem).toBe('ready');
      expect(stateOf({ problem, fetchedAt: hoursAgo(25) }).key, problem).toBe('old');
    }
    // What needs a fix still does.
    expect(stateOf({ problem: 'no_access', ciStatus: 'failing' }).key).toBe('failed');
  });

  it('one that tm8 never read is not called open: nobody knows', () => {
    const why = (over: Partial<WorkPullRequest>) => stateOf({ ...NEVER_READ, ...over }).why;
    const never = 'tm8 has never read it, so it does not know whether it is open.';
    expect(why({ problem: 'not_found' })).toBe(`${never} GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.`);
    expect(why({ lastPolledAt: null })).toBe(`${never} tm8 has not asked GitHub about it yet.`);
    expect(why({ lastPolledAt: null, followed: false })).toBe(`${never} No task tracks it, so tm8 does not ask GitHub about it.`);
    expect([pull(NEVER_READ), pull({ state: 'merged' }), pull(), pull({ state: 'draft' })].map(isOpen)).toEqual([false, false, true, true]);
    // Merged in tm8 before tm8 ever read it: that is known.
    expect(stateOf({ ...NEVER_READ, state: 'merged' }).key).toBe('merged');
  });

  it('checks that are not known say why nobody knows them', () => {
    const why = (over: Partial<WorkPullRequest>) => stateOf({ ciStatus: null, ...over }).why;
    expect(why({ problem: 'not_found' })).toBe('GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.');
    expect(why({ problem: 'no_access' })).toBe('GitHub refused the login of tm8.');
    expect(why({ problem: 'no_checks' })).toBe('GitHub does not let tm8 read its checks.');
    expect(why({ problem: 'no_answer' })).toBe('GitHub gave no answer when tm8 last asked.');
    expect(why({ problem: 'own_error' })).toBe('The last look at GitHub failed in tm8 itself.');
    expect(why({ followed: false })).toBe('No task tracks it, so tm8 does not ask GitHub about it.');
    expect(why({})).toContain('tm8 has no check results for commit 5e0b3aa.');
  });

  it('why nothing new comes from GitHub is said of what is open, and not of what is merged', () => {
    expect(whyNotRead(pull())).toBeNull();
    expect(whyNotRead(pull({ followed: false }))).toBe('No task tracks it, so tm8 does not ask GitHub about it.');
    expect(whyNotRead(pull({ followed: false, state: 'merged' }))).toBeNull();
  });
});

describe('what a pull request needs', () => {
  it.each([
    [{}, 'merge'], [{ ciStatus: 'failing' }, 'fix'], [{ mergeState: 'conflicted' }, 'fix'], [{ ciStatus: null }, 'look'], [{ heldByGitHub: 'behind' }, 'look'], [{ problem: 'no_access' }, 'look'], [NEVER_READ, 'unread'],
    [{ ciStatus: 'pending' }, 'wait'], [{ state: 'draft' }, 'draft'], [{ state: 'merged' }, 'settled'], [{ state: 'closed' }, 'settled'],
  ] as const)('%o: %s', (over, group) => {
    expect(groupOf(pull(over), NOW)).toBe(group);
    expect(PULL_REQUEST_GROUPS.map((g) => g.id)).toContain(group);
  });
});

describe('the state of an agent', () => {
  it.each([
    [session(), 'running', 'Running'],
    [session({ status: 'idle' }), 'running', 'Running'],
    [session({ status: 'spawning' }), 'starting', 'Starting'],
    [ended('exited_clean', { status: 'exited', outcome: 'completed' }), 'finished', 'Finished'],
    [session({ outcome: 'completed' }), 'finished', 'Finished'],
    [ended('stopped_by_operator', { outcome: 'stopped' }), 'stopped', 'Stopped'],
    [ended('stopped_by_operator'), 'stopped', 'Stopped'],
    [ended('exited_clean', { status: 'exited' }), 'ended', 'Ended'],
    [ended('server_restart'), 'interrupted', 'Interrupted'],
    [ended(null), 'interrupted', 'Interrupted'],
  ] as const)('%#: %s', (s, key, word) => {
    expect(agentState(s)).toMatchObject({ key, word });
  });

  it('never says what an agent does: no tool tells tm8', () => {
    for (const status of ['running', 'idle'] as const) {
      expect(agentState(session({ status })).why).toBe('Its process runs. No agent tool tells tm8 what it is doing at this moment.');
    }
  });

  it('says how a process ended, as far as tm8 recorded it', () => {
    expect(agentState(ended('server_restart')).why).toBe('Its process ended (server restart), and its work is still open.');
    expect(agentState(ended('some_new_word')).why).toBe('Its process ended (some new word), and its work is still open.');
    expect(agentState(ended(null)).why).toBe('Its process ended, tm8 did not record why, and its work is still open.');
  });
});

describe('the column a session stands in', () => {
  const lane = (s: BoardSession) => standingOf(s, NOW).lane;

  it('an agent that runs, with no pull request or with one that needs a fix, is running', () => {
    expect(lane(session())).toBe('running');
    expect(lane(session({ status: 'spawning' }))).toBe('running');
    expect(lane(session({ pullRequests: [pull({ state: 'draft' })] }))).toBe('running');
    const fixing = standingOf(session({ pullRequests: [pull({ ciStatus: 'failing' })] }), NOW);
    expect(fixing).toMatchObject({ lane: 'running', word: 'Running' });
    expect(fixing.why).toBe('Checks failed on commit 5e0b3aa. The process of its agent runs, so the fix is with the agent.');
  });

  it('a fix is with its agent for as long as the process runs, also when the work was marked as done', () => {
    // tm8 sends the failure to every agent whose process runs (103), so nobody else has to pick it up.
    for (const status of ['running', 'idle'] as const) {
      const done = standingOf(session({ status, outcome: 'completed', pullRequests: [pull({ ciStatus: 'failing' })] }), NOW);
      expect(done).toMatchObject({ lane: 'running', word: 'Finished' });
      expect(done.why).toBe('Checks failed on commit 5e0b3aa. The process of its agent runs, so the fix is with the agent.');
    }
  });

  it('an open question stands under a person, whether the agent runs or not', () => {
    expect(standingOf(session({ ask: ask(), asks: 1 }), NOW)).toMatchObject({ lane: 'person', word: 'Waits for a person', tone: 'wait' });
    expect(lane(ended('server_restart', { ask: ask(), asks: 1 }))).toBe('person');
    expect(lane(session({ ask: ask(), asks: 1, pullRequests: [pull()] }))).toBe('person');
  });

  it('a pull request nothing stops is ready, and the request to merge it is that same thing', () => {
    expect(lane(session({ pullRequests: [pull()] }))).toBe('ready');
    expect(lane(ended('server_restart', { pullRequests: [pull()] }))).toBe('ready');
    expect(lane(session({ ask: ask({ toMerge: true, entityKind: 'pull_request' }), asks: 1, pullRequests: [pull()] }))).toBe('ready');
    // Its checks are not known, so somebody has to look before it can be merged.
    expect(lane(session({ ask: ask({ toMerge: true }), asks: 1, pullRequests: [pull({ ciStatus: null })] }))).toBe('person');
  });

  it('an open pull request that is not ready is in review', () => {
    for (const over of [{ ciStatus: 'pending' }, { ciStatus: null }, { heldByGitHub: 'unstable' }, { problem: 'no_access' }] as const) {
      expect(lane(session({ pullRequests: [pull(over)] })), JSON.stringify(over)).toBe('review');
      expect(lane(ended('exited_clean', { outcome: 'completed', pullRequests: [pull(over)] })), JSON.stringify(over)).toBe('review');
    }
    expect(lane(ended('exited_clean', { outcome: 'completed', pullRequests: [pull({ state: 'draft' })] }))).toBe('review');
  });

  it('a pull request that needs a fix, with no agent running, needs a person', () => {
    const stuck = standingOf(ended('exited_clean', { outcome: 'completed', pullRequests: [pull({ mergeState: 'conflicted' })] }), NOW);
    expect(stuck).toMatchObject({ lane: 'person', word: 'Conflicts', tone: 'block' });
    expect(stuck.why).toBe('Its branch has conflicts with the branch it merges into. Its agent is not running, so nobody is on it.');
  });

  it('a pull request tm8 never read puts a session in no column: that goes by its agent alone', () => {
    const never = { pullRequests: [pull(NEVER_READ)] };
    expect(lane(session(never))).toBe('running');
    expect(lane(ended('exited_clean', { outcome: 'completed', ...never }))).toBe('ended');
    expect(lane(ended('server_restart', never))).toBe('person');
  });

  it('work that was cut off needs a person, unless its pull request is merged', () => {
    expect(standingOf(ended('server_restart'), NOW)).toMatchObject({ lane: 'person', word: 'Interrupted' });
    expect(standingOf(ended('server_restart'), NOW).why).toBe(
      'Its process ended (server restart), and its work is still open. tm8 does not bring it back by itself.');
    expect(lane(ended('server_restart', { pullRequests: [pull({ state: 'merged' })] }))).toBe('ended');
    expect(lane(ended('server_restart', { pullRequests: [pull({ state: 'closed' })] }))).toBe('person');
  });

  it('what finished, was stopped or ended by itself waits for nobody', () => {
    expect(lane(ended('exited_clean', { outcome: 'completed' }))).toBe('ended');
    expect(lane(session({ outcome: 'completed' }))).toBe('ended');
    expect(lane(ended('stopped_by_operator', { outcome: 'stopped' }))).toBe('ended');
    expect(lane(ended('exited_clean', { status: 'exited' }))).toBe('ended');
  });

  it('every column has a name and says what it means', () => {
    expect(LANES.map((l) => l.id)).toEqual(['running', 'person', 'review', 'ready']);
    for (const l of LANES) expect(l.name && l.means && l.empty).toBeTruthy();
  });
});

describe('the pull request a session is judged by', () => {
  it('is the one that needs the most: a fix, then a merge, then a look', () => {
    const [merged, unknown, ready, failed] = [
      pull({ id: id(11), state: 'merged' }), pull({ id: id(12), ciStatus: null }), pull({ id: id(13) }), pull({ id: id(14), ciStatus: 'failing' }),
    ] as const;
    expect(leadPullRequest([], NOW)).toBeNull();
    expect(leadPullRequest([merged, unknown], NOW)?.id).toBe(unknown.id);
    expect(leadPullRequest([merged, unknown, ready], NOW)?.id).toBe(ready.id);
    expect(leadPullRequest([merged, unknown, ready, failed], NOW)?.id).toBe(failed.id);
    // Nobody knows what one needs that tm8 never read. It comes before what needs nothing any more.
    expect(leadPullRequest([merged, pull({ id: id(16), ...NEVER_READ })], NOW)?.id).toBe(id(16));
    // Two that need the same: the newest, which comes first.
    expect(leadPullRequest([pull({ id: id(15) }), ready], NOW)?.id).toBe(id(15));
  });
});

describe('the shape of the answer', () => {
  it('takes a session with everything, and one with nothing', () => {
    const full = session({ task: { id: id(7), title: 'The map', status: 'working' }, tasks: 2, ask: ask({ person: null }), asks: 1, pullRequests: [pull()] });
    expect(BoardSessionSchema.parse(full)).toEqual(full);
    const bare = session({ title: null, teammate: null, model: null, agentTool: null });
    expect(BoardSessionSchema.parse(bare)).toEqual(bare);
  });

  it('has no place for a claim about what the agent does', () => {
    expect(BoardSessionSchema.safeParse({ ...session(), signal: 'working' }).success).toBe(false);
  });
});
