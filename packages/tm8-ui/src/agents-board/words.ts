/**
 * THE WORDS THAT DEPEND ON WHO READS THEM, AND WHEN. What a state is called, and why, is the contract's (`work-board.ts`),
 * so the board, the list and the page of a pull request cannot call one thing by two names.
 */
import {
  HELD_BECAUSE, LANES, agentState, groupOf, pullRequestState, shortCommit, standingOf, whyNotRead,
  type BoardSession, type LaneId, type PullRequestCheck, type PullRequestPage, type PullRequestRow, type PullRequestSentBack, type Standing, type WorkAsk,
  type WorkPullRequest, type WorkTone,
} from '@tm8/contract';
import { ageAgo } from '../kit/time';
import { count, instant, lasted } from '../observability/words';

const DAY_MS = 86_400_000;
/** "17 min ago", "26 h 17 min ago", and by the day from the second day on. */
export function agoOf(at: string, now: number): string {
  const ms = now - instant(at);
  return ageAgo(ms < 2 * DAY_MS ? lasted(ms) : count(Math.floor(ms / DAY_MS), 'day'));
}

/* -------------------------------------------------------------------- a session */

/** "you", "Mira", or "a person" when nobody in particular was asked. */
export const askedOf = (ask: WorkAsk, viewerId: string | null): string =>
  (ask.person !== null && ask.person.id === viewerId ? 'you' : ask.person?.title ?? 'a person');

/** The column and the word of a session, with the name of the person it waits for. */
export function standingFor(s: BoardSession, viewerId: string | null, now: number): Standing {
  const standing = standingOf(s, now);
  return s.ask && standing.lane === 'person' ? { ...standing, word: `Waits for ${askedOf(s.ask, viewerId)}` } : standing;
}

/** Since when an agent is what it is: "3 h 12 min" while it runs, "2 h ago" once its process ended. */
function agentTime(s: BoardSession, now: number): string {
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
export function lanesOf(sessions: readonly BoardSession[], viewerId: string | null, now: number): { lanes: Lane[]; ended: Lane['sessions'] } {
  const all = sessions.map((session) => ({ session, standing: standingFor(session, viewerId, now) }));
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

/** "2 agents wait for you, and 1 for somebody else." Who asked nobody in particular waits for whoever comes first. */
export function waitLine(sessions: readonly BoardSession[], viewerId: string | null, now: number): { yours: number; text: string } {
  const asks = sessions.flatMap((s) => (s.ask && standingOf(s, now).lane === 'person' ? [s.ask] : []));
  if (asks.length === 0) return { yours: 0, text: 'No agent waits for an answer.' };
  const yours = asks.filter((a) => a.person !== null && a.person.id === viewerId).length;
  const anybody = asks.filter((a) => a.person === null).length;
  const parts = ([[yours, 'you'], [anybody, 'anybody'], [asks.length - yours - anybody, 'somebody else']] as const).filter(([n]) => n > 0);
  const waits = parts.map(([n, whom], i) => (i === 0 ? `${count(n, 'agent')} ${n === 1 ? 'waits' : 'wait'} for ${whom}` : `${n} for ${whom}`));
  const text = waits.length === 1 ? waits[0]! : `${waits.slice(0, -1).join(', ')}, and ${waits.at(-1)!}`;
  return { yours, text: `${yours > 0 ? '' : 'No agent waits for you. '}${text}.` };
}

/* --------------------------------------------------------------- a pull request */

/** "1 of 14 checks failed". Null: tm8 has none for the newest commit. */
export function checksLine(pr: WorkPullRequest): string | null {
  const { passed, failed, running } = pr.checks;
  const total = passed + failed + running;
  if (total === 0) return null;
  const all = total === 1 ? '1 check' : `${total} checks`;
  return failed > 0 ? `${failed} of ${all} failed` : running > 0 ? `${running} of ${all} still ${running === 1 ? 'runs' : 'run'}` : `${passed} of ${all} passed`;
}

/** tm8 asks about a quiet pull request once an hour (306). What is much older than that is said to be. */
const OLD_READ_MS = 2 * 3_600_000;
/** When tm8 last asked GitHub about it, and why nothing new comes from there. `old`: what is shown of it may no longer be so. */
export function lastAsked(pr: WorkPullRequest, now: number): { text: string; old: boolean } {
  const why = whyNotRead(pr);
  if (pr.lastPolledAt === null) return { text: why ?? 'Not recorded', old: true };
  return { text: `${agoOf(pr.lastPolledAt, now)}${why ? `. ${why}` : ''}`, old: why !== null || now - instant(pr.lastPolledAt) > OLD_READ_MS };
}
/** The same beside its line on a card. Null once it is merged or closed: then nothing new is expected. */
export function askedLine(pr: WorkPullRequest, now: number): string | null {
  if (pr.state === 'merged' || pr.state === 'closed') return null;
  return pr.lastPolledAt === null ? 'GitHub not asked yet' : `GitHub asked ${agoOf(pr.lastPolledAt, now)}`;
}

/** Nothing stops the merge in tm8, and the page still does not call it ready. The confirmation says why, in the same words. */
export function mergeDoubt(pr: WorkPullRequest, now: number): string | null {
  const { key, why } = pullRequestState(pr, now);
  return key === 'held' || key === 'old' ? why : null;
}

/** What nobody knows of it, in one sentence, where a list of what it needs would only say "not known". Null: that list says more. */
export function notKnown(pr: WorkPullRequest, now: number): string | null {
  const { key, why } = pullRequestState(pr, now);
  // The heading of those that were never read says the rest.
  if (key === 'unread') return whyNotRead(pr) ?? why;
  return key === 'unknown' || key === 'old' ? why : null;
}

interface Need { id: 'checks' | 'conflicts' | 'comments' | 'github' | 'old'; head: string; text: string; tone: WorkTone }
/** What a merge asks for, one line each, on the newest commit. */
export function needsOf(pr: WorkPullRequest, now: number): Need[] {
  const at = pr.headSha ? ` on ${shortCommit(pr.headSha)}` : '';
  const checks = checksLine(pr);
  const asked = lastAsked(pr, now);
  const held = pullRequestState(pr, now).key === 'held';
  const conflicts: Record<string, Omit<Need, 'id' | 'head'>> = {
    conflicted: { text: `With ${pr.baseRef ?? 'the branch it merges into'}`, tone: 'block' }, clean: { text: `None with ${pr.baseRef ?? 'the branch it merges into'}`, tone: 'run' },
    unknown: { text: 'GitHub is still working it out', tone: 'info' },
  };
  return [
    { id: 'checks', head: 'Checks', text: checks ? checks + at : `No result${at}`, tone: checks === null ? 'idle' : pr.checks.failed > 0 ? 'block' : pr.checks.running > 0 ? 'info' : 'run' },
    { id: 'conflicts', head: 'Conflicts', ...(conflicts[pr.mergeState ?? ''] ?? { text: 'Not known', tone: 'idle' }) },
    ...(pr.openThreads > 0 ? [{ id: 'comments' as const, head: 'Comments', text: `${pr.openThreads} not resolved`, tone: 'wait' as const }] : []),
    ...(held ? [{ id: 'github' as const, head: 'GitHub', text: `says that ${HELD_BECAUSE[pr.heldByGitHub!]}`, tone: 'info' as const }] : []),
    // Where the state itself is about what nobody knows, it says this already.
    ...(asked.old && notKnown(pr, now) === null ? [{ id: 'old' as const, head: 'Last asked', text: asked.text, tone: 'wait' as const }] : []),
  ];
}

/** Whose move it is. `person`: a person can move it on now. */
export function nextMove(pr: PullRequestRow, now: number): { text: string; person: boolean } {
  const group = groupOf(pr, now);
  // Linked a moment ago.
  if (group === 'unread' && pr.followed && pr.problem === null && pr.lastPolledAt === null) return { text: 'tm8. It has not asked GitHub yet.', person: false };
  switch (group) {
    case 'merge': return { text: 'A person merges it.', person: true };
    case 'unread':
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
  const { word } = pullRequestState(pr, now);
  return pr.settledAt ? `${word} ${agoOf(pr.settledAt, now)}` : `${word}, when is not recorded`;
}

/** GitHub's word for a check that did not simply pass or fail: "Skipped". */
const CONCLUSIONS: Readonly<Record<string, string>> = {
  skipped: 'Skipped', neutral: 'Neutral', stale: 'Out of date', cancelled: 'Cancelled', timed_out: 'Took too long', action_required: 'Waits for an approval',
  startup_failure: 'Did not start',
};
/** What passed is quiet, so that what did not is seen. */
export function checkWord({ result, conclusion }: PullRequestCheck): { word: string; tone: WorkTone } {
  if (result === 'running') return { word: 'Running', tone: 'info' };
  const word = conclusion === null ? undefined : CONCLUSIONS[conclusion];
  return result === 'failed' ? { word: word ?? 'Failed', tone: 'block' } : { word: word ?? 'Passed', tone: word ? 'idle' : 'done' };
}
export const checkTook = (check: PullRequestCheck): string | null =>
  (check.startedAt && check.endedAt ? lasted(instant(check.endedAt) - instant(check.startedAt)) : null);

/* ----------------------------------------------------------------- its story */

interface StoryLine { id: string; at: string; title: string; detail?: string; tone?: WorkTone }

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
  const waits = pr.session?.running ? 'tm8 has not sent it to its agent yet.' : 'tm8 keeps it for its agent, which is not running.';
  const told = (s: PullRequestSentBack): string =>
    (s.state === 'sent' ? 'tm8 sent it to its agent.' : s.state === 'waiting' ? waits : `tm8 did not send it${s.why ? `: ${DROPPED[s.why]}` : ''}.`);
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
