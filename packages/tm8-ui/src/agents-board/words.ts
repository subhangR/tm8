/**
 * THE WORDS THAT DEPEND ON WHO READS THEM, AND WHEN. What a state is called, and why, is the contract's (`work-board.ts`),
 * so the board, the list and the page of a pull request cannot call one thing by two names.
 */
import {
  LANES, agentState, groupOf, pullRequestState, shortCommit, standingOf,
  type BoardSession, type LaneId, type PullRequestCheck, type PullRequestPage, type PullRequestRow, type PullRequestSentBack, type Standing, type WorkAsk,
  type WorkPullRequest, type WorkTone,
} from '@tm8/contract';
import { count, instant, lasted } from '../observability/words';

export const agoOf = (at: string, now: number): string => `${lasted(now - instant(at))} ago`;

/* -------------------------------------------------------------------- a session */

/** "you", "Mira", or "a person" when nobody in particular was asked. */
export const askedOf = (ask: WorkAsk, viewerId: string | null): string =>
  (ask.person !== null && ask.person.id === viewerId ? 'you' : ask.person?.title ?? 'a person');

/** The column and the word of a session, with the name of the person it waits for. */
export function standingFor(s: BoardSession, viewerId: string | null): Standing {
  const standing = standingOf(s);
  return s.ask && standing.lane === 'person' ? { ...standing, word: `Waits for ${askedOf(s.ask, viewerId)}` } : standing;
}

/** Since when an agent is what it is: "3 h 12 min" while it runs, "2 h ago" once its process ended. */
export function agentTime(s: BoardSession, now: number): string {
  const { key } = agentState(s);
  if (s.endedAt !== null) return agoOf(s.endedAt, now);
  // Its work is done or was stopped, and its process has not closed.
  return key === 'running' || key === 'starting' ? lasted(now - instant(s.startedAt)) : 'its process is still open';
}
/** The same as a line of its own: "Running for 3 h 12 min", "Finished 2 h ago". */
export function agentLine(s: BoardSession, now: number): string {
  const { key, word } = agentState(s);
  return `${word}${s.endedAt !== null ? ' ' : key === 'running' || key === 'starting' ? ' for ' : ', '}${agentTime(s, now)}`;
}

/** Beside the word of a column: how long somebody has been waited for, or the agent has been what it is. Null when the word is about its pull request. */
export function standingTime(s: BoardSession, standing: Standing, now: number): string | null {
  if (s.ask && standing.lane === 'person') return lasted(now - instant(s.ask.at));
  return standing.word === agentState(s).word ? agentTime(s, now) : null;
}

/**
 * The one thing tm8 can see of an agent that runs: since when its terminal has printed nothing. Null while it prints, and
 * for less than a minute, because a pause between two lines says nothing.
 */
export function quietLine(s: BoardSession, now: number): string | null {
  const quiet = now - instant(s.statusSince);
  return s.status === 'idle' && s.outcome === 'open' && quiet >= 60_000 ? `Terminal quiet for ${lasted(quiet)}` : null;
}

export interface Lane { id: LaneId; name: string; means: string; empty: string; sessions: { session: BoardSession; standing: Standing }[] }

/**
 * The columns with their sessions. Under a person: what waits for the reader, then for somebody else, the longest wait
 * first, then a pull request nobody is on, then work that was cut off, the latest first.
 */
export function lanesOf(sessions: readonly BoardSession[], viewerId: string | null): { lanes: Lane[]; ended: Lane['sessions'] } {
  const all = sessions.map((session) => ({ session, standing: standingFor(session, viewerId) }));
  const place = ({ session: s, standing }: (typeof all)[number]): [number, number] => {
    if (s.ask) return [s.ask.person?.id === viewerId ? 0 : 1, instant(s.ask.at)];
    return [standing.word === agentState(s).word ? 3 : 2, -instant(s.endedAt ?? s.startedAt)];
  };
  const inLane = (id: LaneId) => all.filter((x) => x.standing.lane === id);
  const byPlace = (a: (typeof all)[number], b: (typeof all)[number]) => { const [x, y] = [place(a), place(b)]; return x[0] - y[0] || x[1] - y[1]; };
  return {
    lanes: LANES.map((lane) => ({ ...lane, sessions: lane.id === 'person' ? inLane(lane.id).sort(byPlace) : inLane(lane.id) })),
    ended: inLane('ended').sort((a, b) => instant(b.session.endedAt ?? b.session.startedAt) - instant(a.session.endedAt ?? a.session.startedAt)),
  };
}

/** "2 agents wait for you, and 1 for somebody else." */
export function waitLine(sessions: readonly BoardSession[], viewerId: string | null): { yours: number; text: string } {
  const asks = sessions.flatMap((s) => (s.ask && standingOf(s).lane === 'person' ? [s.ask] : []));
  const yours = asks.filter((a) => a.person?.id === viewerId).length;
  const others = asks.length - yours;
  const waits = (n: number) => `${count(n, 'agent')} ${n === 1 ? 'waits' : 'wait'}`;
  if (asks.length === 0) return { yours, text: 'No agent waits for an answer.' };
  if (yours === 0) return { yours, text: `No agent waits for you. ${waits(others)} for somebody else.` };
  return { yours, text: others === 0 ? `${waits(yours)} for you.` : `${waits(yours)} for you, and ${others} for somebody else.` };
}

/* --------------------------------------------------------------- a pull request */

export const totalChecks = ({ checks: c }: WorkPullRequest): number => c.passed + c.failed + c.running;
/** "1 of 14 checks failed". Null: tm8 has none for the newest commit. */
export function checksLine(pr: WorkPullRequest): string | null {
  const { passed, failed, running } = pr.checks;
  const total = totalChecks(pr);
  if (total === 0) return null;
  const all = total === 1 ? '1 check' : `${total} checks`;
  return failed > 0 ? `${failed} of ${all} failed` : running > 0 ? `${running} of ${all} still ${running === 1 ? 'runs' : 'run'}` : `${passed} of ${all} passed`;
}

export interface Need { id: 'checks' | 'conflicts' | 'comments' | 'github'; head: string; text: string; tone: WorkTone }
/** What a merge asks for, one line each, on the newest commit. */
export function needsOf(pr: WorkPullRequest): Need[] {
  const at = pr.headSha ? ` on ${shortCommit(pr.headSha)}` : '';
  const checks = checksLine(pr);
  const conflicts: Record<string, Omit<Need, 'id' | 'head'>> = {
    conflicted: { text: `With ${pr.baseRef ?? 'the branch it merges into'}`, tone: 'block' }, clean: { text: `None with ${pr.baseRef ?? 'the branch it merges into'}`, tone: 'run' },
    unknown: { text: 'GitHub is still working it out', tone: 'info' },
  };
  return [
    { id: 'checks', head: 'Checks', text: checks ? checks + at : `No result${at}`, tone: checks === null ? 'idle' : pr.checks.failed > 0 ? 'block' : pr.checks.running > 0 ? 'info' : 'run' },
    { id: 'conflicts', head: 'Conflicts', ...(conflicts[pr.mergeState ?? ''] ?? { text: 'Not known', tone: 'idle' }) },
    ...(pr.openThreads > 0 ? [{ id: 'comments' as const, head: 'Comments', text: `${pr.openThreads} not resolved`, tone: 'wait' as const }] : []),
    ...(pr.heldByGitHub && pullRequestState(pr).key === 'held' ? [{ id: 'github' as const, head: 'GitHub', text: 'Waits for something it requires, often a review', tone: 'info' as const }] : []),
  ];
}

/** Whose move it is. `person`: a person can move it on now. */
export function nextMove(pr: PullRequestRow, now: number): { text: string; person: boolean } {
  switch (groupOf(pr)) {
    case 'merge': return { text: 'A person merges it.', person: true };
    case 'look': return { text: 'A person looks at it on GitHub.', person: true };
    case 'wait': return { text: 'Nobody. Its checks are running.', person: false };
    case 'draft': return { text: 'Its author.', person: false };
    case 'settled': return { text: 'Nobody.', person: false };
    case 'fix': {
      if (pr.session === null) return { text: 'Somebody has to pick it up. tm8 knows no agent that it belongs to.', person: true };
      if (pr.session.running) return { text: 'Its agent, which is running.', person: false };
      return { text: `Somebody has to pick it up. Its agent ended${pr.session.endedAt ? ` ${agoOf(pr.session.endedAt, now)}` : ''}.`, person: true };
    }
  }
}

export function settledLine(pr: PullRequestRow, now: number): string {
  const { word } = pullRequestState(pr);
  return pr.settledAt ? `${word} ${agoOf(pr.settledAt, now)}` : `${word}, when is not recorded`;
}

/** GitHub's word for a check that did not simply pass or fail: "Skipped". */
const CONCLUSIONS: Readonly<Record<string, string>> = {
  skipped: 'Skipped', neutral: 'Neutral', stale: 'Out of date', cancelled: 'Cancelled', timed_out: 'Took too long', action_required: 'Waits for an approval',
  startup_failure: 'Did not start',
};
export function checkWord(check: PullRequestCheck): { word: string; tone: WorkTone } {
  const { result } = check;
  const word = check.conclusion === null ? undefined : CONCLUSIONS[check.conclusion];
  return result === 'running' ? { word: 'Running', tone: 'info' } : { word: word ?? (result === 'failed' ? 'Failed' : 'Passed'), tone: result === 'failed' ? 'block' : 'run' };
}
export const checkTook = (check: PullRequestCheck): string | null =>
  (check.startedAt && check.endedAt ? lasted(instant(check.endedAt) - instant(check.startedAt)) : null);

/* ----------------------------------------------------------------- its story */

export interface StoryLine { id: string; at: string; title: string; detail?: string; tone?: WorkTone }

const FOUND: Readonly<Record<PullRequestSentBack['what'], (name: string | null) => string>> = {
  check: (name) => (name ? `The check “${name}” failed` : 'A check failed'),
  conflict: () => 'Its branch got conflicts',
  comment: (name) => (name ? `Somebody commented on ${name}` : 'Somebody commented'),
};
const DROPPED: Readonly<Record<NonNullable<PullRequestSentBack['why']>, string>> = {
  settled: 'it was merged or closed first', branch_moved: 'a new commit came first', resolved: 'the comment was resolved first', too_late: 'its agent did not come back in time',
};
/** What tm8 found and sent back, and how it began and ended, oldest first. Only what somebody wrote down. */
export function storyOf({ pullRequest: pr, commit, sentBack, merge }: PullRequestPage): StoryLine[] {
  const told = (s: PullRequestSentBack): string =>
    (s.state === 'sent' ? 'tm8 sent it to its agent.' : s.state === 'waiting' ? 'tm8 keeps it for its agent, which is not running.' : `tm8 did not send it${s.why ? `: ${DROPPED[s.why]}` : ''}.`);
  const end = merge
    ? [{ id: 'end', at: merge.at, title: `${merge.by?.title ?? 'Somebody'} merged it in tm8`, tone: 'merged' as const, ...(merge.commit ? { detail: `Commit ${shortCommit(merge.commit)}.` } : {}) }]
    : pr.settledAt ? [{ id: 'end', at: pr.settledAt, title: pr.state === 'merged' ? 'It was merged on GitHub' : 'It was closed without a merge', ...(pr.state === 'merged' ? { tone: 'merged' as const } : {}) }] : [];
  return [
    { id: 'first', at: pr.firstSeenAt, title: 'tm8 heard of it for the first time' },
    ...(commit?.committedAt && pr.headSha ? [{ id: 'commit', at: commit.committedAt, title: `Commit ${shortCommit(pr.headSha)}: ${commit.message.split('\n', 1)[0]!}` }] : []),
    ...sentBack.map((s, i) => ({ id: `sent-${i}`, at: s.at, title: FOUND[s.what](s.name) + (s.commit ? ` on ${shortCommit(s.commit)}` : ''), detail: told(s), tone: s.what === 'comment' ? 'wait' as const : 'block' as const })),
    ...end,
  ].sort((a, b) => instant(a.at) - instant(b.at));
}
