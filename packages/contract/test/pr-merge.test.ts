/**
 * Why a pull request cannot be merged now. The server refuses with this rule and tm8-ui switches its button off with
 * it, so what is pinned here is both the refusal and the words beside the button.
 */
import { describe, expect, it } from 'vitest';
import {
  EntityStateSchema,
  TrackingPrMergeInputSchema,
  mergeBlockOf,
  type PullRequestState,
} from '../src/index.js';

const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';

const pr = (over: Partial<PullRequestState> = {}): PullRequestState => ({
  kind: 'pull_request', repository: 'octo/widgets', number: 7, state: 'open', stale: false,
  fetchedAt: '2026-12-22T10:00:00.000Z', headSha: HEAD, ciStatus: 'passing', mergeState: 'clean', ...over,
});

describe('mergeBlockOf', () => {
  it('nothing is in the way of an open pull request whose checks passed', () => {
    expect(mergeBlockOf(pr())).toBeNull();
    // Mergeability GitHub is still working out is GitHub's to refuse, not a conflict.
    expect(mergeBlockOf(pr({ mergeState: 'unknown' }))).toBeNull();
  });

  it.each([
    ['merged', 'This pull request is merged, not open.'],
    ['closed', 'This pull request is closed, not open.'],
    ['draft', 'This pull request is a draft, not open.'],
  ])('%s: not open', (state, text) => {
    expect(mergeBlockOf(pr({ state }))).toEqual({ reason: 'not_open', text });
  });

  it('a conflict comes before the checks', () => {
    expect(mergeBlockOf(pr({ mergeState: 'conflicted', ciStatus: 'failing' }))?.reason).toBe('conflicted');
  });

  it('checks that failed or still run name the commit they are about', () => {
    expect(mergeBlockOf(pr({ ciStatus: 'failing' }))).toEqual({ reason: 'ci_red', text: 'Checks failed on commit 5e0b3aa.' });
    expect(mergeBlockOf(pr({ ciStatus: 'pending' }))).toEqual({ reason: 'ci_running', text: 'Checks are still running on commit 5e0b3aa.' });
  });

  it('unknown checks say what tm8 knows: it never read them, or it read none', () => {
    expect(mergeBlockOf(pr({ ciStatus: null, fetchedAt: null }))).toEqual({
      reason: 'ci_unknown', text: 'tm8 has never read the checks of this pull request.',
    });
    const none = mergeBlockOf(pr({ ciStatus: null }));
    expect(none?.reason).toBe('ci_unknown');
    expect(none?.text).toContain('tm8 has no check results for commit 5e0b3aa.');
  });

  it('a commit tm8 does not know is a reason of its own: nothing is merged unnamed', () => {
    expect(mergeBlockOf(pr({ headSha: null, ciStatus: null, fetchedAt: null }))).toEqual({
      reason: 'head_unknown', text: 'tm8 has not read this pull request, so it does not know which commit would be merged.',
    });
  });

  it('a short commit is not one GitHub merges: the reason asks for all 40 characters', () => {
    expect(mergeBlockOf(pr({ headSha: '5e0b3aa' }))).toEqual({
      reason: 'head_unknown', text: 'tm8 cannot tell which commit 5e0b3aa is. Name all 40 characters of it.',
    });
  });

  it('a row from a server that does not send these facts is unknown, never passed', () => {
    const { headSha: _h, ciStatus: _c, mergeState: _m, fetchedAt: _f, ...old } = pr();
    expect(mergeBlockOf(old)?.reason).toBe('head_unknown');
    expect(mergeBlockOf({ ...old, headSha: HEAD })?.reason).toBe('ci_unknown');
  });
});

describe('the wire', () => {
  it('a pull request carries the commit it is at', () => {
    expect(EntityStateSchema.safeParse(pr()).success).toBe(true);
    expect(EntityStateSchema.safeParse(pr({ headSha: null })).success).toBe(true);
  });

  it('merging takes a commit and an explicit word about unknown checks, and nothing else as either', () => {
    const base = { clientMutationId: 'm-1' };
    expect(TrackingPrMergeInputSchema.safeParse({ ...base, headSha: HEAD, allowUnknownChecks: true }).success).toBe(true);
    expect(TrackingPrMergeInputSchema.safeParse({ ...base, headSha: HEAD.slice(0, 7) }).success).toBe(true);
    for (const headSha of ['main', 'HEAD', '5e0b3a', `${HEAD}; drop`, '']) {
      expect(TrackingPrMergeInputSchema.safeParse({ ...base, headSha }).success, headSha).toBe(false);
    }
    expect(TrackingPrMergeInputSchema.safeParse({ ...base, allowUnknownChecks: 'yes' }).success).toBe(false);
  });
});
