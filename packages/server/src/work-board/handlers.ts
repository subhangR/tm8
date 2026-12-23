/**
 * The agents board and the pull request pages (contract/work-board.ts).
 *
 * THE DATABASE DECIDES who may read (477, 478): each function refuses by itself, whoever calls it. What is here is how far
 * back "lately" goes, and the shape: `Z` for times, and the contract's words for the ones GitHub and the watcher use.
 */
import {
  AgentsBoardSchema, BOARD_DAYS, BOARD_ENDED_MAX, BOARD_PULLS_MAX, PULL_REQUESTS_OPEN_MAX, PULL_REQUESTS_SETTLED_DAYS, PULL_REQUESTS_SETTLED_MAX,
  PullRequestListSchema, PullRequestPageSchema,
  type AgentsBoard, type BoardSession, type PullRequestList, type PullRequestPage, type PullRequestRow, type PullRequestSentBack, type WorkPullRequest,
} from '@tm8/contract';

import { claimsFor, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import type { HandlerRegistry } from '../facade/registry.js';
import type { RequestContext } from '../http/types.js';
import { projectForgeFacts } from '../tracking/pr-projection.js';

const DAY_MS = 86_400_000;

export function registerWorkBoardHandlers(registry: HandlerRegistry, deps: FacadeDeps): void {
  const read = async <Raw>(ctx: RequestContext, fn: string, args: readonly unknown[]): Promise<Raw> =>
    deps.db.rpc<Raw>(claimsFor(await deps.owner(), ctx), fn, args);

  registry.registerAll({
    'execution.board.get': async (ctx) => {
      const spaceId = requireUuidParam(ctx, 'spaceId');
      const { readAt, since } = lately(BOARD_DAYS);
      const raw = await read<RawBoard>(ctx, 'read_agents_board', [spaceId, since, BOARD_ENDED_MAX, BOARD_PULLS_MAX]);
      return AgentsBoardSchema.parse({ spaceId, readAt, since, ended: raw.ended, sessions: raw.sessions.map(sessionOf) } satisfies AgentsBoard);
    },
    'tracking.pr.list': async (ctx) => {
      const spaceId = requireUuidParam(ctx, 'spaceId');
      const { readAt, since } = lately(PULL_REQUESTS_SETTLED_DAYS);
      const raw = await read<RawList>(ctx, 'read_pull_requests', [spaceId, since, PULL_REQUESTS_OPEN_MAX, PULL_REQUESTS_SETTLED_MAX]);
      return PullRequestListSchema.parse({
        spaceId, readAt, since, open: raw.open.map(rowOf), openTotal: raw.openTotal, settled: raw.settled.map(rowOf), settledTotal: raw.settledTotal,
      } satisfies PullRequestList);
    },
    'tracking.pr.get': async (ctx) => {
      const { readAt } = lately(0);
      const raw = await read<RawPage>(ctx, 'read_pull_request', [requireUuidParam(ctx, 'id')]);
      return PullRequestPageSchema.parse({
        readAt,
        pullRequest: rowOf(raw.pullRequest),
        commit: raw.commit && { ...raw.commit, committedAt: isoOrNull(raw.commit.committedAt) },
        checks: raw.checks.map((c) => ({ ...c, startedAt: isoOrNull(c.startedAt), endedAt: isoOrNull(c.endedAt) })),
        threads: raw.threads, tasks: raw.tasks, sentBack: raw.sentBack.map(sentBackOf),
        merge: raw.merge && { ...raw.merge, at: iso(raw.merge.at) },
      } satisfies PullRequestPage);
    },
  });
}

function lately(days: number): { readAt: string; since: string } {
  const now = Date.now();
  return { readAt: new Date(now).toISOString(), since: new Date(now - days * DAY_MS).toISOString() };
}

const iso = (at: string): string => new Date(at).toISOString();
const isoOrNull = (at: string | null): string | null => (at === null ? null : iso(at));

/* ------------------------------------------------- what the database answers */

type RawPull = Omit<WorkPullRequest, 'mergeState' | 'heldByGitHub' | 'problem'> & { mergeableState: string | null; pollError: string | null };
type RawRow = RawPull & Pick<PullRequestRow, 'session' | 'task' | 'tasks' | 'settledAt'>;
type RawSession = Omit<BoardSession, 'pullRequests'> & { pullRequests: RawPull[] };
interface RawBoard { ended: number; sessions: RawSession[] }
interface RawList { open: RawRow[]; openTotal: number; settled: RawRow[]; settledTotal: number }
interface RawSentBack { at: string; loop: string; status: string; reason: string | null; commit: string | null; name: string | null }
type RawPage = Pick<PullRequestPage, 'commit' | 'checks' | 'threads' | 'tasks' | 'merge'> & { pullRequest: RawRow; sentBack: RawSentBack[] };

/** What the watcher writes when GitHub gives it nothing is `reason: detail` (tracking/github.ts). The detail is for the log. */
const PROBLEMS: Readonly<Record<string, WorkPullRequest['problem']>> = { not_found: 'not_found', unauthorized: 'no_access' };

function pullOf({ mergeableState, pollError, ...raw }: RawPull): WorkPullRequest {
  const { ciStatus = null, mergeState = null } = projectForgeFacts(raw.ciStatus, mergeableState, raw.headRef, raw.headSha);
  return {
    ...raw, ciStatus, mergeState, heldByGitHub: mergeableState === 'blocked',
    problem: pollError === null ? null : PROBLEMS[pollError.split(':', 1)[0]!] ?? 'no_answer',
    fetchedAt: isoOrNull(raw.fetchedAt), lastPolledAt: isoOrNull(raw.lastPolledAt), firstSeenAt: iso(raw.firstSeenAt),
  };
}

function rowOf({ session, task, tasks, settledAt, ...raw }: RawRow): PullRequestRow {
  return { ...pullOf(raw), session: session && { ...session, endedAt: isoOrNull(session.endedAt) }, task, tasks, settledAt: isoOrNull(settledAt) };
}

function sessionOf(raw: RawSession): BoardSession {
  return {
    ...raw, statusSince: iso(raw.statusSince), startedAt: iso(raw.startedAt), endedAt: isoOrNull(raw.endedAt),
    ask: raw.ask && { ...raw.ask, at: iso(raw.ask.at) }, pullRequests: raw.pullRequests.map(pullOf),
  };
}

const WHAT: Readonly<Record<string, PullRequestSentBack['what']>> = { ci_failure: 'check', merge_conflict: 'conflict', review_thread: 'comment' };
const STATE: Readonly<Record<string, PullRequestSentBack['state']>> = { pending: 'waiting', delivered: 'sent', retired: 'dropped' };
const WHY: Readonly<Record<string, PullRequestSentBack['why']>> = { pr_settled: 'settled', head_moved: 'branch_moved', thread_gone: 'resolved', expired: 'too_late' };
const sentBackOf = (raw: RawSentBack): PullRequestSentBack => ({
  at: iso(raw.at), what: WHAT[raw.loop]!, name: raw.name, commit: raw.commit, state: STATE[raw.status]!, why: raw.reason === null ? null : WHY[raw.reason] ?? null,
});
