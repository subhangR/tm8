/**
 * ONE PULL REQUEST, WHOLE, FROM GITHUB: what `tracking.pr.files` and `tracking.pr.conversation` answer (contract
 * `pull-request-read.ts`). Reads only, over the reader's own client, and nothing here is stored.
 *
 * From GitHub's documented REST API: the pull request, its files, issue comments, reviews and review comments. Whether a
 * review comment is RESOLVED only GraphQL says, and only to a login. Without one that stays unknown, and says so.
 */
import {
  PULL_REQUEST_FILES_MAX, PULL_REQUEST_FILES_PAGE, PULL_REQUEST_PATCH_MAX, PULL_REQUEST_TALK_MAX,
  type PullRequestCheck, type PullRequestConversation, type PullRequestFile, type PullRequestFiles, type PullRequestLineThread, type PullRequestNotRead,
  type PullRequestRemark, type PullRequestReview,
} from '@tm8/contract';

import { verdictOf, type GithubClient, type GithubOutcome } from './github.js';

type Failure = Extract<GithubOutcome<unknown>, { ok: false }>;
const WHY: Readonly<Record<Failure['reason'], PullRequestNotRead['why']>> = {
  not_found: 'hidden', unauthorized: 'refused', rate_limited: 'limit', unavailable: 'silent',
};
export const notRead = (failure: Failure, ownLogin: boolean): PullRequestNotRead => ({
  read: false, why: WHY[failure.reason], ownLogin, again: failure.retryAtMs === undefined ? null : new Date(failure.retryAtMs).toISOString(),
});

/** Everybody on the internet may read it. Not known is no. */
export async function isPublic(client: GithubClient, repo: string, signal?: AbortSignal): Promise<boolean> {
  const res = await client.ofRepository<{ private?: unknown; visibility?: unknown }>(repo, '', signal);
  return res.ok && res.notModified !== true && res.value.private === false && (res.value.visibility ?? 'public') === 'public';
}

/* ------------------------------------------------------------------ files */

interface RawFile { filename?: string; previous_filename?: string; status?: string; additions?: number; deletions?: number; changes?: number; patch?: string }
const FILE_STATUS: Readonly<Record<string, PullRequestFile['status']>> = { added: 'added', copied: 'added', removed: 'deleted', renamed: 'renamed' };

function fileOf(raw: RawFile): PullRequestFile | null {
  if (!raw.filename) return null;
  const patch = raw.patch ?? null;
  const long = patch !== null && patch.length > PULL_REQUEST_PATCH_MAX;
  const additions = raw.additions ?? 0;
  const deletions = raw.deletions ?? 0;
  const status = FILE_STATUS[raw.status ?? ''] ?? 'modified';
  return {
    path: raw.filename, oldPath: raw.previous_filename ?? null, status, additions, deletions,
    patch: long ? null : patch,
    // GitHub leaves the edits out for three reasons and names none. It counts the lines of a text whose edits are too long, and none of a picture.
    noEdits: patch !== null ? (long ? 'long' : null) : additions + deletions > 0 ? 'long' : status === 'renamed' ? 'none' : 'binary',
  };
}

export async function readFiles(client: GithubClient, repo: string, number: number, page: number, ownLogin: boolean, signal?: AbortSignal): Promise<PullRequestFiles> {
  const res = await client.ofRepository<RawFile[]>(repo, `/pulls/${String(number)}/files?per_page=${String(PULL_REQUEST_FILES_PAGE)}&page=${String(page)}`, signal);
  if (!res.ok) return notRead(res, ownLogin);
  const raw = listOf(res.value);
  return {
    read: true, page, files: raw.map(fileOf).filter((file) => file !== null),
    more: raw.length === PULL_REQUEST_FILES_PAGE && page * PULL_REQUEST_FILES_PAGE < PULL_REQUEST_FILES_MAX,
  };
}

/* ----------------------------------------------------------- conversation */

const PER_PAGE = 100;
const listOf = <T>(value: T[] | null): T[] => (Array.isArray(value) ? value : []);
interface Some<T> { items: T[]; more: boolean }

/** A list, page after page. Null when a page did not come: half a conversation would read as the whole. */
async function allOf<T>(client: GithubClient, repo: string, rest: string, signal: AbortSignal | undefined): Promise<Some<T> | null> {
  const items: T[] = [];
  for (let page = 1; items.length < PULL_REQUEST_TALK_MAX; page += 1) {
    const res = await client.ofRepository<T[]>(repo, `${rest}?per_page=${String(PER_PAGE)}&page=${String(page)}`, signal);
    if (!res.ok) return null;
    const got = listOf(res.value);
    items.push(...got);
    if (got.length < PER_PAGE) return { items, more: false };
  }
  return { items, more: true };
}

interface RawPull {
  title?: string; html_url?: string; user?: { login?: string } | null; body?: string | null; created_at?: string; state?: string; draft?: boolean; merged_at?: string | null;
  head?: { ref?: string; sha?: string }; base?: { ref?: string }; changed_files?: number; additions?: number; deletions?: number;
}
interface RawRemark { id?: number; user?: { login?: string } | null; body?: string | null; created_at?: string; submitted_at?: string | null; html_url?: string }
interface RawReview extends RawRemark { state?: string }
interface RawLineComment extends RawRemark {
  in_reply_to_id?: number; path?: string; line?: number | null; original_line?: number | null; side?: string | null; subject_type?: string | null; diff_hunk?: string;
}

const iso = (at: string | null | undefined): string | null => (at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null);
const remarkOf = (raw: RawRemark): PullRequestRemark => ({
  author: raw.user?.login ?? null, text: raw.body ?? '', at: iso(raw.created_at ?? raw.submitted_at), url: raw.html_url ?? null,
});

const VERDICT: Readonly<Record<string, PullRequestReview['verdict']>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'comment', DISMISSED: 'dismissed' };
function reviewOf(raw: RawReview): PullRequestReview | null {
  // What somebody has written and not sent yet (`PENDING`) GitHub shows to them alone.
  const verdict = VERDICT[raw.state ?? ''];
  if (!verdict || (verdict === 'comment' && !raw.body?.trim())) return null;
  return { ...remarkOf(raw), verdict };
}

/** Enough of the edits to know what a comment was about when its line is gone. */
const UNDER_LINES = 4;
type Known = ReadonlyMap<number, { resolved: boolean; outdated: boolean }>;

/** GitHub gives review comments one by one, and each answer names the first comment of its thread. */
export function threadsOf(raw: readonly RawLineComment[], known: Known | null): PullRequestLineThread[] {
  const threads = new Map<number, PullRequestLineThread>();
  for (const comment of [...raw].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) {
    if (comment.id === undefined || !comment.path) continue;
    // The first comment may have been deleted. Its replies stay together.
    const thread = comment.in_reply_to_id ?? comment.id;
    const begun = threads.get(thread);
    if (begun) { begun.comments.push(remarkOf(comment)); continue; }
    const line = comment.line ?? null;
    const facts = known?.get(comment.id);
    threads.set(thread, {
      path: comment.path, side: comment.side === 'LEFT' ? 'old' : 'new', line, firstLine: comment.original_line ?? null,
      resolved: facts?.resolved ?? null, outdated: facts?.outdated ?? (line === null && comment.subject_type !== 'file'),
      under: comment.diff_hunk ? comment.diff_hunk.split('\n').slice(-UNDER_LINES).join('\n') : null,
      comments: [remarkOf(comment)],
    });
  }
  return [...threads.values()];
}

const RESOLVED_QUERY = `
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { isResolved isOutdated comments(first: 1) { nodes { fullDatabaseId } } }
      }
    }
  }
}`;
interface ResolvedThreads {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  nodes?: ({ isResolved?: boolean; isOutdated?: boolean; comments?: { nodes?: ({ fullDatabaseId?: string | number | null } | null)[] } } | null)[];
}
interface ResolvedResponse {
  errors?: { message?: string }[];
  data?: { repository?: { pullRequest?: { reviewThreads?: ResolvedThreads } } };
}

/** Which threads are resolved, by the number of their first comment. What did not come is not known. */
async function resolvedOf(client: GithubClient, repo: string, number: number, signal: AbortSignal | undefined): Promise<Known | null> {
  if (!client.authenticated) return null;
  const [owner, name] = repo.split('/');
  const known = new Map<number, { resolved: boolean; outdated: boolean }>();
  let after: string | null = null;
  for (let seen = 0; seen < PULL_REQUEST_TALK_MAX; seen += PER_PAGE) {
    const res: GithubOutcome<ResolvedResponse> = await client.graphql<ResolvedResponse>(RESOLVED_QUERY, { owner, name, number, after }, signal);
    const answer: ResolvedResponse | null = res.ok ? res.value : null;
    const threads: ResolvedThreads | undefined = answer?.data?.repository?.pullRequest?.reviewThreads;
    if (!threads) break;
    for (const node of threads.nodes ?? []) {
      const id = Number(node?.comments?.nodes?.[0]?.fullDatabaseId ?? NaN);
      if (node && Number.isSafeInteger(id)) known.set(id, { resolved: node.isResolved === true, outdated: node.isOutdated === true });
    }
    after = threads.pageInfo?.endCursor ?? null;
    if (threads.pageInfo?.hasNextPage !== true || after === null) break;
  }
  return known;
}

const RESULT_ORDER: readonly PullRequestCheck['result'][] = ['failed', 'running', 'passed'];
/** By the rule that the stored checks go by (478): what neither failed nor runs has passed, and its own word stands beside it. */
async function checksOf(client: GithubClient, repo: string, sha: string | null, signal: AbortSignal | undefined): Promise<Some<PullRequestCheck> | null> {
  if (sha === null) return null;
  const res = await client.checkRuns(repo, sha, signal);
  if (!res.ok || res.notModified === true) return null;
  const items = res.value.map((run): PullRequestCheck => {
    const verdict = verdictOf(run);
    return {
      name: run.name, result: verdict === 'failing' ? 'failed' : verdict === 'pending' ? 'running' : 'passed', conclusion: run.conclusion,
      // Whoever ran the check wrote this address.
      url: run.detailsUrl && /^https?:\/\//i.test(run.detailsUrl) ? run.detailsUrl : null,
      startedAt: iso(run.startedAt), endedAt: iso(run.completedAt),
    };
  });
  items.sort((a, b) => RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result) || a.name.localeCompare(b.name));
  return { items, more: res.more === true };
}

const kept = <T, R>(list: Some<T> | null, of: (item: T) => R | null): Some<R> | null =>
  list && { items: list.items.map(of).filter((item): item is R => item !== null), more: list.more };

export async function readConversation(client: GithubClient, repo: string, number: number, ownLogin: boolean, signal?: AbortSignal): Promise<PullRequestConversation> {
  const pull = `/pulls/${String(number)}`;
  const head = client.ofRepository<RawPull>(repo, pull, signal);
  const checks = head.then((res) => checksOf(client, repo, res.ok ? res.value?.head?.sha ?? null : null, signal));
  const [res, comments, reviews, lines, known, ran] = await Promise.all([
    head, allOf<RawRemark>(client, repo, `/issues/${String(number)}/comments`, signal), allOf<RawReview>(client, repo, `${pull}/reviews`, signal),
    allOf<RawLineComment>(client, repo, `${pull}/comments`, signal), resolvedOf(client, repo, number, signal), checks,
  ]);
  if (!res.ok) return notRead(res, ownLogin);
  const raw = res.value ?? {};
  return {
    read: true, readAt: new Date().toISOString(),
    title: raw.title ?? '', url: raw.html_url ?? `https://github.com/${repo}/pull/${String(number)}`, author: raw.user?.login ?? null, createdAt: iso(raw.created_at),
    // In this order, as in the reader: a merged one is `closed` too.
    state: raw.merged_at ? 'merged' : raw.state === 'closed' ? 'closed' : raw.draft === true ? 'draft' : 'open',
    text: raw.body ?? '', headRef: raw.head?.ref ?? null, baseRef: raw.base?.ref ?? null, headSha: raw.head?.sha ?? null,
    files: raw.changed_files ?? 0, additions: raw.additions ?? 0, deletions: raw.deletions ?? 0,
    comments: kept(comments, remarkOf), reviews: kept(reviews, reviewOf), threads: lines && { items: threadsOf(lines.items, known), more: lines.more }, checks: ran,
  };
}
