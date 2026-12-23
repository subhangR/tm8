/**
 * WHERE THE WORK OF AGENTS STANDS: the reads behind the agents board and the pull request pages, and the rules that turn
 * their facts into words (plan items 1.4, 1.8 and 1.10).
 *
 *   execution.board.get   GET /v2/spaces/:spaceId/execution/board   the agent sessions of a Space that run, ended lately,
 *                                                                  or have an open pull request
 *   tracking.pr.list      GET /v2/spaces/:spaceId/tracking/pr       its pull requests: the open ones, those tm8 never read,
 *                                                                  and what closed lately
 *   tracking.pr.get       GET /v2/tracking/pr/:id                   one pull request, with its checks one by one
 *
 * Each answers members of that Space, and the agents that act for them.
 *
 * A STATE IS NEVER STORED. The reads give facts, and the rules here say what they mean each time they are read, so a
 * column can never say "running" about an agent that is gone. Every rule gives the word, its tone, and the fact that
 * decided it. In each of them the first match wins, so the order of the lines is the rule.
 *
 * WHAT NOBODY TELLS TM8 IT DOES NOT SAY. No agent tool reports what it is doing at this moment. What is known is that its
 * process runs, and since when its terminal is quiet. So the word is "Running", and never "Working".
 */
import { z } from 'zod';

import { mergeBlockOf, shortCommit } from './pr-merge.js';
import { IsoTimestamp } from './schemas.js';

const Id = z.string().uuid();
const Count = z.number().int().nonnegative();

/**
 * How far back "lately" goes on the board, in whole days before today. Then how many sessions come one by one, how many of
 * those that ended lately are among them, and how many pull requests of one session.
 */
export const BOARD_DAYS = 7;
export const BOARD_SESSIONS_MAX = 200;
export const BOARD_ENDED_MAX = 100;
export const BOARD_PULLS_MAX = 10;
/** The same for pull requests that were merged or closed, and the most that come in one answer of those that are open, and of those tm8 never read. */
export const PULL_REQUESTS_SETTLED_DAYS = 14;
export const PULL_REQUESTS_SETTLED_MAX = 50;
export const PULL_REQUESTS_OPEN_MAX = 300;
export const PULL_REQUESTS_UNREAD_MAX = 50;

/* ------------------------------------------------------------------ facts */

/** Something by its name. Null: it was never given one. */
export const WorkRefSchema = z.object({ id: Id, title: z.string().nullable() }).strict();
export type WorkRef = z.infer<typeof WorkRefSchema>;

/** `status` is the task's own, `in_review`. */
export const WorkTaskSchema = WorkRefSchema.extend({ status: z.string() }).strict();
export type WorkTask = z.infer<typeof WorkTaskSchema>;

/**
 * Why tm8 brought nothing back when it last asked GitHub. `no_checks`: it could read the pull request, and not its checks.
 * `own_error`: GitHub has no part in it.
 */
export const PULL_REQUEST_PROBLEMS = ['not_found', 'no_access', 'no_checks', 'no_answer', 'own_error'] as const;
/** What GitHub holds against a merge besides a conflict, in its own word (`mergeable_state`). */
export const MERGE_HOLDS = ['blocked', 'behind', 'unstable'] as const;

export const WorkPullRequestSchema = z.object({
  id: Id,
  repository: z.string(), number: z.number().int().positive(), title: z.string().nullable(), url: z.string(),
  /** `open` and `draft` say nothing while `fetchedAt` is null: a pull request is linked as open, whatever became of it (`isOpen`). */
  state: z.enum(['open', 'draft', 'merged', 'closed']),
  headRef: z.string().nullable(), baseRef: z.string().nullable(),
  /** The commit its branch was at when tm8 last read it. Everything below about checks is about this commit. */
  headSha: z.string().nullable(),
  ciStatus: z.enum(['passing', 'failing', 'pending']).nullable(),
  mergeState: z.enum(['clean', 'conflicted', 'unknown']).nullable(),
  heldByGitHub: z.enum(MERGE_HOLDS).nullable(),
  /** When tm8 last wrote down what GitHub said, null if it never did, and when it last asked, whatever came back. */
  fetchedAt: IsoTimestamp.nullable(), lastPolledAt: IsoTimestamp.nullable(),
  /** tm8 asks GitHub about it by itself. It does so for the open ones that a task tracks. */
  followed: z.boolean(),
  problem: z.enum(PULL_REQUEST_PROBLEMS).nullable(),
  /** The stored checks of `headSha`. All three 0: none is stored, which is not the same as passed. */
  checks: z.object({ passed: Count, failed: Count, running: Count }).strict(),
  /** Review comments on GitHub that nobody has resolved, as far as tm8 could read them. */
  openThreads: Count,
  /** When tm8 first heard of it. GitHub may have had it for longer. */
  firstSeenAt: IsoTimestamp,
}).strict();
export type WorkPullRequest = z.infer<typeof WorkPullRequestSchema>;

/** Something a session, or a form it made, asks of a person. A note that needs no answer is not one. */
export const WorkAskSchema = z.object({
  /** The request for attention. */
  id: Id,
  /** Where it is answered: what the request stands on. */
  entityId: Id, entityKind: z.string(),
  words: z.string(),
  /** Null: nobody in particular. */
  person: WorkRefSchema.nullable(),
  at: IsoTimestamp,
  /** It asks to merge a pull request. */
  toMerge: z.boolean(),
}).strict();
export type WorkAsk = z.infer<typeof WorkAskSchema>;

export const BoardSessionSchema = z.object({
  id: Id, title: z.string().nullable(),
  teammate: WorkRefSchema.nullable(), model: z.string().nullable(), agentTool: z.string().nullable(),
  project: WorkRefSchema.nullable(),
  /** `idle`: its process runs and its terminal has been quiet since `statusSince`. Nothing more is known about it. */
  status: z.enum(['spawning', 'running', 'idle', 'exited', 'failed']),
  statusSince: IsoTimestamp,
  /** Is the work done? The agent or a person says so, never the end of a process. */
  outcome: z.enum(['open', 'completed', 'stopped']),
  /** tm8's own word for how the process ended, as recorded. */
  endedKind: z.string().nullable(),
  startedAt: IsoTimestamp,
  /** Null while its process runs. */
  endedAt: IsoTimestamp.nullable(),
  /** The task it works on now, or else the one it was given, or worked on last. `tasks` counts all of them. */
  task: WorkTaskSchema.nullable(), tasks: Count,
  /**
   * What it asks of a person: a request to merge only when it asks for nothing else, then one for the reader before one for
   * somebody else, then the oldest. `asks` counts all of them.
   */
  ask: WorkAskSchema.nullable(), asks: Count,
  /**
   * The pull requests that belong to it: the open ones, then those that closed lately and those tm8 never read, each newest
   * first and at most `BOARD_PULLS_MAX`. `pulls` counts all of them.
   */
  pullRequests: z.array(WorkPullRequestSchema), pulls: Count,
}).strict();
export type BoardSession = z.infer<typeof BoardSessionSchema>;

export const AgentsBoardSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp,
  /** Sessions that ended since then belong on the board, whatever became of them. */
  since: IsoTimestamp,
  /**
   * Those that run, those with an open pull request, and the last `BOARD_ENDED_MAX` that ended: of all these the last
   * `BOARD_SESSIONS_MAX` to start. `total` counts all of these.
   */
  sessions: z.array(BoardSessionSchema), total: Count,
  /** How many ended since then, all of them. */
  ended: Count,
}).strict();
export type AgentsBoard = z.infer<typeof AgentsBoardSchema>;

/** The agent session a pull request belongs to (`internal.pr_owning_session`). */
export const PullRequestSessionSchema = WorkRefSchema.extend({
  teammate: WorkRefSchema.nullable(),
  /** Its process runs, whatever became of its work. As long as it does, tm8 sends it what fails. */
  running: z.boolean(),
  endedAt: IsoTimestamp.nullable(),
}).strict();
export type PullRequestSession = z.infer<typeof PullRequestSessionSchema>;

export const PullRequestRowSchema = WorkPullRequestSchema.extend({
  /** Null: tm8 does not know which agent it belongs to. A person may have made it. */
  session: PullRequestSessionSchema.nullable(),
  /** The first task that tracks it. `tasks` counts all of them. */
  task: WorkTaskSchema.nullable(), tasks: Count,
  /** When tm8 saw it merged or closed. Null while it is open, or when nobody wrote that down. */
  settledAt: IsoTimestamp.nullable(),
}).strict();
export type PullRequestRow = z.infer<typeof PullRequestRowSchema>;

export const PullRequestListSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp, since: IsoTimestamp,
  /** Newest first, at most `PULL_REQUESTS_OPEN_MAX`. `openTotal` counts all of them. */
  open: z.array(PullRequestRowSchema), openTotal: Count,
  /** Those tm8 never read, so nobody knows whether they are open. Newest first, at most `PULL_REQUESTS_UNREAD_MAX`. */
  unread: z.array(PullRequestRowSchema), unreadTotal: Count,
  /** Merged or closed since then, the last one first, at most `PULL_REQUESTS_SETTLED_MAX`. */
  settled: z.array(PullRequestRowSchema), settledTotal: Count,
}).strict();
export type PullRequestList = z.infer<typeof PullRequestListSchema>;

export const PullRequestCheckSchema = z.object({
  name: z.string(),
  /** By the rule that decides `ciStatus`. */
  result: z.enum(['passed', 'failed', 'running']),
  /** GitHub's own word, `skipped`. Null while it runs. */
  conclusion: z.string().nullable(),
  url: z.string().nullable(),
  startedAt: IsoTimestamp.nullable(), endedAt: IsoTimestamp.nullable(),
}).strict();
export type PullRequestCheck = z.infer<typeof PullRequestCheckSchema>;

export const PullRequestThreadSchema = z.object({
  path: z.string().nullable(), line: z.number().int().nullable(), author: z.string().nullable(),
  /** The beginning of the first comment. */
  text: z.string(),
  comments: Count,
  resolved: z.boolean(),
  /** The lines it is about have changed since. */
  outdated: z.boolean(),
}).strict();
export type PullRequestThread = z.infer<typeof PullRequestThreadSchema>;

/**
 * A failure tm8 found and sends to the agent the pull request belongs to. `waiting`: that agent is not running, and gets
 * it when it is back. `dropped`: it was never sent, and `why` says what happened first.
 */
export const PullRequestSentBackSchema = z.object({
  at: IsoTimestamp,
  what: z.enum(['check', 'conflict', 'comment']),
  /** The check, or the file of the comment. */
  name: z.string().nullable(),
  /** The commit it was found on. Null for a comment: it belongs to no commit. */
  commit: z.string().nullable(),
  state: z.enum(['sent', 'waiting', 'dropped']),
  why: z.enum(['settled', 'branch_moved', 'resolved', 'too_late']).nullable(),
}).strict();
export type PullRequestSentBack = z.infer<typeof PullRequestSentBackSchema>;

export const PullRequestPageSchema = z.object({
  readAt: IsoTimestamp,
  pullRequest: PullRequestRowSchema,
  /** The newest commit, when it was linked to tm8. */
  commit: z.object({ id: Id, message: z.string(), author: z.string().nullable(), committedAt: IsoTimestamp.nullable() }).strict().nullable(),
  /** Of the newest commit: failed, running, passed, and by name. */
  checks: z.array(PullRequestCheckSchema),
  /** Open ones first. None may also mean that tm8 could not read them: that takes a GitHub login for the Space. */
  threads: z.array(PullRequestThreadSchema),
  tasks: z.array(WorkTaskSchema),
  /** Oldest first. */
  sentBack: z.array(PullRequestSentBackSchema),
  /** Who merged it, when that was done in tm8. */
  merge: z.object({ at: IsoTimestamp, by: WorkRefSchema.nullable(), commit: z.string().nullable(), mergeCommit: z.string().nullable() }).strict().nullable(),
}).strict();
export type PullRequestPage = z.infer<typeof PullRequestPageSchema>;

/* ------------------------------------------------------------------ words */

/** A tone goes to a status colour of tm8, and always stands beside its word. */
export type WorkTone = 'run' | 'wait' | 'block' | 'info' | 'idle' | 'done' | 'merged';
export interface StateWord<K extends string = string> {
  key: K;
  word: string;
  tone: WorkTone;
  /** One plain sentence: the fact that decided it. */
  why: string;
}
const word = <K extends string>(key: K, text: string, tone: WorkTone, why: string): StateWord<K> => ({ key, word: text, tone, why });

/* ----------------------------------------------------------- pull request */

export type PullRequestStateKey = 'merged' | 'closed' | 'unread' | 'draft' | 'conflict' | 'failed' | 'running' | 'unknown' | 'held' | 'old' | 'ready';

/** It is open on GitHub, as far as tm8 has read it. */
export const isOpen = (pr: WorkPullRequest): boolean => pr.fetchedAt !== null && (pr.state === 'open' || pr.state === 'draft');

/** What GitHub says with each of its words. */
export const HELD_BECAUSE: Readonly<Record<(typeof MERGE_HOLDS)[number], string>> = {
  blocked: 'something it requires is missing, often a review',
  behind: 'its branch is behind the branch it merges into, and has to be brought up to date first',
  unstable: 'a check has not passed, though it does not require that one',
};

const DAY_MS = 86_400_000;
const sentences = (...all: (string | null)[]): string => all.filter(Boolean).join(' ');
/** GitHub was asked, and lets tm8 see nothing, or not enough to call it ready. */
const refused = (pr: WorkPullRequest): boolean => pr.problem === 'not_found' || pr.problem === 'no_access' || pr.problem === 'no_checks';
/**
 * When GitHub last answered, for one that was read. "Nothing new" is an answer too, and only the time of the last look has
 * it. When that look brought nothing back, what is sure is when tm8 last wrote something down.
 */
const answeredAt = (pr: WorkPullRequest): string => (pr.problem === null ? pr.lastPolledAt : null) ?? pr.fetchedAt!;

/**
 * `mergeBlockOf` decides what stops a merge, here as at the merge door, and this gives each reason its word. What it lets
 * through is still not called ready while GitHub holds it back, or while what tm8 knows of it is a day old or refused since.
 * The merge asks GitHub again, so that stops nobody: the confirmation says the same sentence beside its button.
 */
export function pullRequestState(pr: WorkPullRequest, now: number): StateWord<PullRequestStateKey> {
  if (pr.state === 'merged') return word('merged', 'Merged', 'merged', `It is on ${pr.baseRef ?? 'the branch it was made for'}.`);
  if (pr.state === 'closed') return word('closed', 'Closed', 'idle', 'It was closed without a merge.');
  if (pr.fetchedAt === null) {
    return word('unread', 'Not read yet', 'idle', sentences('tm8 has never read it, so it does not know whether it is open.', whyNotRead(pr)));
  }
  if (pr.state === 'draft') return word('draft', 'Draft', 'idle', 'Its author has not offered it for a merge yet.');
  const block = mergeBlockOf(pr);
  switch (block?.reason) {
    case 'conflicted': return word('conflict', 'Conflicts', 'block', block.text);
    case 'ci_red': return word('failed', 'Checks failed', 'block', block.text);
    case 'ci_running': return word('running', 'Checks running', 'info', block.text);
    case undefined: break;
    default: return word('unknown', 'Checks not known', 'idle', whyNotRead(pr) ?? block!.text);
  }
  if (pr.heldByGitHub) return word('held', 'Held back', 'info', `GitHub says that ${HELD_BECAUSE[pr.heldByGitHub]}.`);
  if (refused(pr) || now - Date.parse(answeredAt(pr)) > DAY_MS) {
    return word('old', 'Not confirmed', 'idle',
      sentences(`Nothing stopped the merge when tm8 last read it${pr.problem === null ? ', more than a day ago' : ''}.`, whyNotRead(pr)));
  }
  return word('ready', 'Ready to merge', 'done', `Nothing stops the merge of commit ${shortCommit(pr.headSha!)}. Only a person merges.`);
}

/** Why tm8 gets nothing new about it from GitHub. Null while it does, and once it is merged or closed. */
export function whyNotRead(pr: WorkPullRequest): string | null {
  if (pr.state === 'merged' || pr.state === 'closed') return null;
  if (pr.problem === 'not_found') return 'GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.';
  if (pr.problem === 'no_access') return 'GitHub refused the login of tm8.';
  if (pr.problem === 'no_checks') return 'GitHub does not let tm8 read its checks.';
  if (pr.problem === 'no_answer') return 'GitHub gave no answer when tm8 last asked.';
  if (pr.problem === 'own_error') return 'The last look at GitHub failed in tm8 itself.';
  if (!pr.followed) return 'No task tracks it, so tm8 does not ask GitHub about it.';
  if (pr.lastPolledAt === null) return 'tm8 has not asked GitHub about it yet.';
  return null;
}

/** What pull requests need, in the order of the page: first what a person can finish now. */
export const PULL_REQUEST_GROUPS = [
  { id: 'merge', name: 'Ready to merge', means: 'Nothing stops the merge. Only a person merges.' },
  { id: 'fix', name: 'Needs a fix', means: 'A check failed, or the branch has conflicts. tm8 sends that to its agent.' },
  { id: 'look', name: 'Needs a look on GitHub', means: 'tm8 does not know how its newest commit stands now, or GitHub holds it back.' },
  { id: 'wait', name: 'Checks running', means: 'Nobody has to act.' },
  { id: 'draft', name: 'Drafts', means: 'Not offered for a merge yet.' },
  { id: 'unread', name: 'Not read yet', means: 'tm8 has never read these from GitHub, so it does not know whether they are open.' },
  { id: 'settled', name: 'Merged or closed', means: 'Nothing is left to do.' },
] as const;
export type PullRequestGroupId = (typeof PULL_REQUEST_GROUPS)[number]['id'];

const GROUP: Readonly<Record<PullRequestStateKey, PullRequestGroupId>> = {
  ready: 'merge', conflict: 'fix', failed: 'fix', unknown: 'look', held: 'look', old: 'look', running: 'wait', draft: 'draft', unread: 'unread', merged: 'settled', closed: 'settled',
};
export const groupOf = (pr: WorkPullRequest, now: number): PullRequestGroupId => GROUP[pullRequestState(pr, now).key];

/* ------------------------------------------------------------------ agent */

export type AgentStateKey = 'finished' | 'stopped' | 'starting' | 'running' | 'ended' | 'interrupted';

const ENDED: Readonly<Record<string, string>> = {
  out_of_memory: 'out of memory', runtime_lost: 'runtime lost', crashed: 'it crashed', lost: 'tm8 lost it',
  credential_revoked: 'its login was disconnected', unknown: 'the reason is not known',
};

/** What became of the work comes first, and what became of the process after it. */
export function agentState(s: Pick<BoardSession, 'status' | 'outcome' | 'endedKind'>): StateWord<AgentStateKey> {
  if (s.outcome === 'completed') return word('finished', 'Finished', 'done', 'Its work was marked as done.');
  if (s.outcome === 'stopped') return word('stopped', 'Stopped', 'idle', 'It was stopped before its work was done.');
  if (s.status === 'spawning') return word('starting', 'Starting', 'info', 'tm8 has started it, and its process is not up yet.');
  if (s.status === 'running' || s.status === 'idle') {
    return word('running', 'Running', 'run', 'Its process runs. No agent tool tells tm8 what it is doing at this moment.');
  }
  if (s.endedKind === 'exited_clean') return word('ended', 'Ended', 'idle', 'Its process ended by itself, and nobody marked its work as done.');
  if (s.endedKind === 'stopped_by_operator' || s.endedKind === 'container_stopped') return word('stopped', 'Stopped', 'idle', 'Its process was stopped.');
  const how = s.endedKind === null ? ', tm8 did not record why,' : ` (${ENDED[s.endedKind] ?? s.endedKind.replace(/_/g, ' ')}),`;
  return word('interrupted', 'Interrupted', 'block', `Its process ended${how} and its work is still open.`);
}

/* ----------------------------------------------------------------- column */

export const LANES = [
  { id: 'running', name: 'Running', means: 'Its process runs. What it does at this moment no agent tool tells tm8', empty: 'No agent is running. One comes here when tm8 starts it.' },
  { id: 'person', name: 'Needs a person', means: 'It asked for something, or it stands still', empty: 'Nothing waits for a person. An agent comes here when it asks for something, or when its work stands still.' },
  { id: 'review', name: 'In review', means: 'Its pull request is open and not ready yet', empty: 'No pull request is being checked. Work comes here when its pull request is open.' },
  { id: 'ready', name: 'Ready to merge', means: 'Nothing stops the merge. Only a person merges', empty: 'Nothing is ready. Work comes here when the checks passed on its newest commit.' },
] as const;
/** `ended`: in no column. It finished, was stopped or ended, and nothing says that somebody has to act on it. */
export type LaneId = (typeof LANES)[number]['id'] | 'ended';

/** The pull request that needs the most. Of two that need the same, the newest. */
export function leadPullRequest(pullRequests: readonly WorkPullRequest[], now: number): WorkPullRequest | null {
  const urgency: readonly PullRequestGroupId[] = ['fix', 'merge', 'look', 'wait', 'draft', 'unread', 'settled'];
  const rank = (pr: WorkPullRequest): number => urgency.indexOf(groupOf(pr, now));
  return pullRequests.reduce<WorkPullRequest | null>((lead, pr) => (lead === null || rank(pr) < rank(lead) ? pr : lead), null);
}

export interface Standing { lane: LaneId; word: string; tone: WorkTone; why: string }

/**
 * Which column a session stands in, and why. Nobody moves a card: a card moves when its facts change. It is the same column
 * for whoever reads: only the words beside it name who is waited for.
 */
export function standingOf(s: BoardSession, now: number): Standing {
  const agent = agentState(s);
  const working = agent.key === 'running' || agent.key === 'starting';
  const lead = leadPullRequest(s.pullRequests, now);
  const pr = lead && pullRequestState(lead, now);
  const at = (lane: LaneId, state: StateWord, why = state.why): Standing => ({ lane, word: state.word, tone: state.tone, why });

  // A request to merge what is ready is that merge, and not a second thing that waits. It stands in `ask` only when the
  // session asks for nothing else.
  if (pr?.key === 'ready' && (s.ask === null || s.ask.toMerge)) return at('ready', pr);
  if (s.ask) {
    return { lane: 'person', word: 'Waits for a person', tone: 'wait', why: 'It asked a person for something, and has no answer yet. tm8 cannot see whether it goes on meanwhile.' };
  }
  if (pr?.key === 'conflict' || pr?.key === 'failed') {
    // By the process, whatever became of the work: tm8 sends the failure to every agent whose process runs.
    return s.endedAt === null
      ? at('running', agent, `${pr.why} The process of its agent runs, so the fix is with the agent.`)
      : at('person', pr, `${pr.why} Its agent is not running, so nobody is on it.`);
  }
  if (pr?.key === 'running' || pr?.key === 'unknown' || pr?.key === 'held' || pr?.key === 'old' || (pr?.key === 'draft' && !working)) return at('review', pr);
  if (working) return at('running', agent);
  if (agent.key === 'interrupted' && pr?.key !== 'merged') return at('person', agent, `${agent.why} tm8 does not bring it back by itself.`);
  return at('ended', agent);
}
