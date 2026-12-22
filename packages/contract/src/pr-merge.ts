/**
 * Why a pull request cannot be merged now, from what tm8 last read of it. One rule with two readers: the server refuses
 * a merge with it, and tm8-ui switches its button off with it, so the reason beside the button is the server's reason.
 *
 * Every fact is about `headSha`. What tm8 knows about another commit does not count for this one.
 */
import type { EntityState } from './contract.js';

export type PullRequestState = Extract<EntityState, { kind: 'pull_request' }>;

export type MergeBlockReason = 'not_open' | 'conflicted' | 'head_unknown' | 'ci_red' | 'ci_running' | 'ci_unknown';

export interface MergeBlock {
  reason: MergeBlockReason;
  text: string;
}

/** The seven characters GitHub shows of a commit. */
export function shortCommit(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * The first thing in the way, or null. Only `ci_unknown` can be overridden, and only by a person who says so
 * (`allowUnknownChecks`): a repository may have no checks, or tm8 may not be able to read them.
 */
export function mergeBlockOf(
  pr: Pick<PullRequestState, 'state' | 'mergeState' | 'headSha' | 'ciStatus' | 'fetchedAt'>,
): MergeBlock | null {
  if (pr.state !== 'open') {
    return { reason: 'not_open', text: `This pull request is ${pr.state === 'draft' ? 'a draft' : pr.state}, not open.` };
  }
  if (pr.mergeState === 'conflicted') {
    return { reason: 'conflicted', text: 'Its branch has conflicts with the branch it merges into.' };
  }
  if (!pr.headSha) {
    return { reason: 'head_unknown', text: 'tm8 has not read this pull request, so it does not know which commit would be merged.' };
  }
  const commit = shortCommit(pr.headSha);
  if (pr.ciStatus === 'failing') return { reason: 'ci_red', text: `Checks failed on commit ${commit}.` };
  if (pr.ciStatus === 'pending') return { reason: 'ci_running', text: `Checks are still running on commit ${commit}.` };
  if (pr.ciStatus === 'passing') return null;
  return {
    reason: 'ci_unknown',
    text: pr.fetchedAt
      ? `tm8 has no check results for commit ${commit}. They may not have started, the repository may have none, or tm8 cannot read them.`
      : 'tm8 has never read the checks of this pull request.',
  };
}
