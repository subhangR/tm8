/**
 * THE WORDS OF PULL REQUESTS that depend on when they are read. What a state is called, and why, is the contract's
 * (`work-board.ts`), so an agent's page, the list and the page of one cannot call one thing by two names.
 */
import {
  HELD_BECAUSE, groupOf, pullRequestState, shortCommit, whyNotRead,
  type PullRequestCheck, type PullRequestPage, type PullRequestRow, type PullRequestSentBack, type PullRequestStateKey, type WorkPullRequest, type WorkTone,
} from '@tm8/contract';
import type { StateTone } from '../domain/words';
import { instant, lasted } from '../observability/words';
import { past } from './agents';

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
  return { text: `${past(instant(pr.lastPolledAt), now)}${why ? `. ${why}` : ''}`, old: why !== null || now - instant(pr.lastPolledAt) > OLD_READ_MS };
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
    ...(pr.openThreads > 0 ? [{ id: 'comments' as const, head: 'Comments', text: `${pr.openThreads} not resolved`, tone: 'idle' as const }] : []),
    ...(held ? [{ id: 'github' as const, head: 'GitHub', text: `says that ${HELD_BECAUSE[pr.heldByGitHub!]}`, tone: 'idle' as const }] : []),
    // Where the state itself is about what nobody knows, it says this already.
    ...(asked.old && notKnown(pr, now) === null ? [{ id: 'old' as const, head: 'Last asked', text: asked.text, tone: 'idle' as const }] : []),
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
      return { text: `Somebody has to pick it up. Its agent ended${pr.session.endedAt ? ` ${past(instant(pr.session.endedAt), now)}` : ''}.`, person: true };
    }
  }
}

/**
 * How a pull request stands has one colour, on an agent's page, in the list and on its own page: green moves or is ready, red
 * is broken. None is yellow: whoever is asked to merge one has that question in Needs you.
 */
export const PULL_TONE: Readonly<Record<PullRequestStateKey, StateTone>> = {
  ready: 'run', running: 'run', failed: 'trouble', conflict: 'trouble', held: 'quiet', old: 'quiet', unknown: 'quiet', unread: 'quiet', draft: 'quiet', merged: 'quiet', closed: 'quiet',
};

/**
 * One line for a pull request in a list. The heading over it says what it needs, so the line has what decides about that: the
 * checks, what is in the way, and whether somebody is on it.
 */
export function pullLine(pr: PullRequestRow, now: number): { word: string; rest: string | null; tone: StateTone } {
  const { key, word } = pullRequestState(pr, now);
  const checks = checksLine(pr);
  const tone = PULL_TONE[key];
  switch (key) {
    case 'ready': case 'running': return { word: checks ?? word, rest: null, tone };
    case 'failed': case 'conflict': return {
      word: key === 'failed' ? checks ?? word : `Conflicts with ${pr.baseRef ?? 'the branch it merges into'}`, tone,
      rest: pr.session === null ? 'no agent is known for it' : pr.session.running ? 'its agent is on it' : 'its agent has ended',
    };
    case 'held': return { word: 'Held back', rest: `GitHub says that ${HELD_BECAUSE[pr.heldByGitHub!]}`, tone };
    case 'merged': case 'closed': return { word, rest: null, tone };
    default: return { word, rest: notKnown(pr, now) ?? checks, tone };
  }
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

interface StoryLine { id: string; at: string; title: string; detail?: string }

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
    ? [{ id: 'end', at: merge.at, title: `${merge.by?.title ?? 'Somebody'} merged it in tm8`, ...(merge.commit ? { detail: `Commit ${shortCommit(merge.commit)}.` } : {}) }]
    : pr.settledAt ? [{ id: 'end', at: pr.settledAt, title: pr.state === 'merged' ? 'It was merged on GitHub' : 'It was closed without a merge' }] : [];
  return [
    { id: 'first', at: pr.firstSeenAt, title: 'tm8 heard of it for the first time' },
    ...(commit?.committedAt && pr.headSha ? [{ id: 'commit', at: commit.committedAt, title: `Commit ${shortCommit(pr.headSha)}: ${commit.message.split('\n', 1)[0]!}` }] : []),
    ...sentBack.map((s, i) => ({ id: `sent-${i}`, at: s.at, title: FOUND[s.what](s.name) + (s.commit ? ` on ${shortCommit(s.commit)}` : ''), detail: told(s) })),
    ...end,
  ].sort((a, b) => instant(a.at) - instant(b.at));
}
