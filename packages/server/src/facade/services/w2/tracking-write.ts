/**
 * `tracking.pr.merge` — the ONE forge write door, guarded on this side of the
 * network.
 *
 * ONLY A PERSON MERGES. The handler is registered behind `requireHumanSession`;
 * an agent session that tries is answered by `askAPerson` instead: the member
 * it acts for gets one `approve` request on the pull request (474), and the
 * session is told so.
 *
 * STATE, CONFLICT AND COMMIT ARE REFUSED FROM THE STORED ROW, before any
 * network: it is what the human REVIEWED in the UI, by the rule the UI switches
 * its button off with (`mergeBlockOf`). If it is stale, the merge call itself
 * still carries `expectedHeadSha`, and GitHub answers `head_moved` rather than
 * merging commits nobody looked at.
 *
 * THE CHECKS ARE THE ONES GITHUB HAS OF THAT COMMIT AT THAT MOMENT, read with
 * the merging member's own login. The stored verdict drives the button and is
 * minutes old, and most repositories only the member can read. Running and
 * failed checks refuse, always. Unknown ones refuse until the person says in
 * the same call that they merge without them.
 *
 * THE CREDENTIAL IS THE ACTING MEMBER'S OWN. `read_account_git_credential`
 * resolves under the caller's claims, so a node token can never merge and an
 * unauthorized member gets `forbidden` with the reason named. Every merge on
 * the forge is attributable to the account whose credential performed it.
 *
 * A MERGE IS WRITTEN DOWN FROM GITHUB'S OWN ANSWER (`record_pull_request_merge`),
 * who merged which commit included. The column it writes is the one the observer
 * writes for a merge made on github.com, so `git.pr_state_changed` fires the
 * same way and the graph cannot end up with two kinds of merged. The observer
 * is still asked to read the PR again, for the facts only it knows.
 */
import {
  CollabError,
  MERGE_HUMAN_ONLY,
  mergeBlockOf,
  shortCommit,
  type MergeBlock,
  type TrackingPrMergeInput,
  type TrackingPrMergeResult,
} from '@tm8/contract';

import { DbGitHubCredentialStore } from '../../../credentials/github-credential-store.js';
import type { DbClaims } from '../../../db/types.js';
import { GithubClient } from '../../../tracking/github.js';
import { GithubWriteClient } from '../../../tracking/github-write.js';
import { projectCiStatus, projectMergeState, type CiStatus } from '../../../tracking/pr-projection.js';
import { resolveServerDataDir } from '../../../http/config.js';
import type { RequestContext } from '../../../http/types.js';
import { claimsFor, commandEnvelope, requireUuidParam } from '../../context.js';
import type { FacadeDeps } from '../../deps.js';
import { sourceSessionOf } from '../attention/attention-service.js';

interface PullRequestRow {
  repo: string;
  number: number;
  state: 'open' | 'merged' | 'closed' | 'draft';
  head_sha: string | null;
  ci_status: string | null;
  mergeable_state: string | null;
  fetched_at: Date | string | null;
}

interface Observed {
  pr: PullRequestRow;
  /** What tm8 last read, about the commit this call would merge: the one it names, else the head. */
  facts: Parameters<typeof mergeBlockOf>[0] & { headSha: string | null; ciStatus: CiStatus | null };
}

/**
 * App and command line give up on a call after 15 seconds, and what lands later reads as failed to the person who
 * asked. The checks and the merge together stay a second under that.
 */
const CHECKS_WITHIN_MS = 6_000;
const MERGE_WITHIN_MS = 8_000;

/** In the way of everyone, so there is nothing to ask a person. */
const NO_PERSON_COULD_EITHER: ReadonlySet<string> = new Set<MergeBlock['reason']>(['not_open', 'conflicted', 'ci_red']);

function refusal(pr: PullRequestRow, block: MergeBlock): CollabError {
  return new CollabError('invariant_violation', `${pr.repo}#${String(pr.number)} cannot be merged. ${block.text}`, {
    details: { reason: block.reason, state: pr.state },
  });
}

export interface TrackingWriteServiceOptions {
  /** Injected in tests; defaults to the real client. */
  writeClient?: Pick<GithubWriteClient, 'mergePullRequest'>;
  /** Injected in tests; defaults to the real reader, on the merging member's login. */
  readChecks?: (token: string, repo: string, commit: string) => Promise<CiStatus | null>;
  /** Injected in tests; defaults to the DB-backed store. */
  credentials?: Pick<DbGitHubCredentialStore, 'resolve'>;
}

export class W2TrackingWriteService {
  private readonly writeClient: Pick<GithubWriteClient, 'mergePullRequest'>;
  private readonly readChecks: NonNullable<TrackingWriteServiceOptions['readChecks']>;
  private readonly credentials: Pick<DbGitHubCredentialStore, 'resolve'>;

  constructor(
    private readonly deps: FacadeDeps,
    options: TrackingWriteServiceOptions = {},
  ) {
    this.writeClient = options.writeClient ?? new GithubWriteClient({ timeoutMs: MERGE_WITHIN_MS });
    this.readChecks = options.readChecks ?? ((token, repo, commit) =>
      new GithubClient({ token }).commitVerdict(repo, commit, AbortSignal.timeout(CHECKS_WITHIN_MS)));
    this.credentials =
      options.credentials ??
      new DbGitHubCredentialStore({
        db: this.deps.db,
        dataDir: this.deps.config.dataDir ?? resolveServerDataDir(),
      });
  }

  /** The stored row, and what it says about `named`, or about its head when no commit is named. */
  private async observe(claims: DbClaims, id: string, named: string | undefined): Promise<Observed> {
    const rows = await this.deps.db.query<PullRequestRow>(
      claims,
      `select repo, number, state, head_sha, ci_status, mergeable_state, fetched_at
         from public.pull_requests where entity_id = $1`,
      [id],
    );
    const pr = rows[0];
    if (!pr) throw new CollabError('not_found', `no pull_request entity ${id}`);
    const head = pr.head_sha?.toLowerCase() ?? null;
    const asked = named?.toLowerCase() ?? null;
    // A short name is the commit it abbreviates: naming the head another way must not shed what is known about it.
    const commit = asked === null || head?.startsWith(asked) ? head : asked;
    return {
      pr,
      facts: {
        state: pr.state,
        mergeState: projectMergeState(pr.mergeable_state),
        headSha: commit,
        ciStatus: commit === head ? projectCiStatus(pr.ci_status) : null,
        fetchedAt: pr.fetched_at === null ? null : String(pr.fetched_at),
      },
    };
  }

  /**
   * An agent session's merge. It is refused, and the member it acts for is
   * asked, unless no person could merge it now either: then the session gets
   * that reason, which is its own to fix.
   */
  readonly askAPerson = async (ctx: RequestContext): Promise<never> => {
    const owner = await this.deps.owner();
    const id = requireUuidParam(ctx, 'id');
    const claims = claimsFor(owner, ctx, commandEnvelope(ctx));
    const { pr, facts } = await this.observe(claims, id, (ctx.body as TrackingPrMergeInput).headSha);
    const block = mergeBlockOf(facts);
    if (block !== null && NO_PERSON_COULD_EITHER.has(block.reason)) throw refusal(pr, block);

    const asked = facts.headSha;
    // The request names the commit the person's button is for, which is not always the one asked about.
    const { requestId, commit } = await this.deps.db.tx(claims, (q) =>
      q.rpc<{ requestId: string; commit: string | null }>('request_pull_request_merge', [id, asked, sourceSessionOf(ctx)]));
    const what = `${pr.repo}#${String(pr.number)}${commit === null ? '' : ` at commit ${shortCommit(commit)}`}`;
    const later = asked === null || asked === commit
      ? '' : ` tm8 has not read commit ${shortCommit(asked)} yet; the request names it as soon as tm8 has.`;
    throw new CollabError(
      'forbidden',
      `${MERGE_HUMAN_ONLY} The request to merge ${what} waits for them in tm8 (attention ${requestId}); do not ask for it anywhere else.${later}`,
      // The words of the loop gate's refusal (loops/authority.ts): to a session the two are one thing.
      { details: { reason: 'approval_required', operation: 'tracking.pr.merge', requestId } },
    );
  };

  readonly mergePr = async (ctx: RequestContext): Promise<TrackingPrMergeResult> => {
    const owner = await this.deps.owner();
    const id = requireUuidParam(ctx, 'id');
    const input = ctx.body as TrackingPrMergeInput;
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const readAgain = () => this.deps.db.tx(claims, (q) =>
      q.rpc('queue_tracking_refresh', [[id], envelope.actorId ?? null, envelope.clientMutationId ?? null]),
    );

    // ── observed-facts guards, before any network; the checks come below ──
    const { pr, facts } = await this.observe(claims, id, input.headSha);
    const stored = mergeBlockOf({ ...facts, ciStatus: 'passing' });
    if (stored !== null) throw refusal(pr, stored);
    const commit = facts.headSha!; // `head_unknown` is refused above.

    // ── the acting member's own credential, or a named refusal ────────────
    const credential = await this.credentials.resolve(claims as never);
    if (credential === null) {
      throw new CollabError('forbidden', 'no GitHub credential stored for this account — connect one under Settings → Agent credentials', {
        details: { reason: 'no_github_credential' },
      });
    }

    // ── the checks of this very commit, as GitHub has them now ────────────
    // Without an answer, a failure or a run tm8 knows of still stands. That they passed does not.
    const checks = await this.readChecks(credential.token, pr.repo, commit)
      ?? (facts.ciStatus === 'passing' ? null : facts.ciStatus);
    const block = mergeBlockOf({ ...facts, ciStatus: checks, fetchedAt: new Date().toISOString() });
    if (block !== null && !(block.reason === 'ci_unknown' && input.allowUnknownChecks === true)) throw refusal(pr, block);

    // ── the one write ─────────────────────────────────────────────────────
    const outcome = await this.writeClient.mergePullRequest({
      repo: pr.repo,
      number: pr.number,
      token: credential.token,
      // "Merge exactly what was reviewed": the commit the caller named, else the OBSERVED head.
      expectedHeadSha: commit,
      commitTitle: input.commitTitle,
    });

    if (!outcome.ok) {
      switch (outcome.reason) {
        case 'method_blocked':
          throw new CollabError('invariant_violation', `the forge refused the merge: ${outcome.detail}`, {
            details: { reason: 'forge_blocked' },
          });
        case 'head_moved':
          // GitHub knows a commit tm8 has not read: read it, so the person can look at it.
          await readAgain();
          throw new CollabError('conflict', `the branch moved after review: ${outcome.detail}`, {
            details: { reason: 'head_moved' },
          });
        case 'not_found':
          throw new CollabError('not_found', outcome.detail);
        case 'unauthorized':
          throw new CollabError('forbidden', `GitHub refused this credential: ${outcome.detail}`);
        case 'rate_limited':
          throw new CollabError('rate_limited', outcome.detail);
        case 'unavailable':
          // No clear answer is not a no: GitHub may have merged it all the same, so tm8 looks too.
          await readAgain();
          throw new CollabError('upstream_unavailable',
            `GitHub did not confirm the merge (${outcome.detail}). It may have gone through: look at the pull request on GitHub before you try again.`);
        default:
          throw new CollabError('upstream_unavailable', outcome.detail);
      }
    }

    // ── GitHub merged it, and nothing from here on may say otherwise ──────
    // Written down from its answer: in most repositories the observer cannot read it. Where it can, it reads the rest.
    await this.deps.db.tx(claims, (q) => q.rpc('record_pull_request_merge', [id, commit, outcome.value.sha]))
      .then(readAgain)
      .catch((error: unknown) => {
        console.error(`[tm8] ${pr.repo}#${String(pr.number)} was merged as ${outcome.value.sha}, but not recorded: ${String(error)}`);
      });

    return {
      entityId: id as TrackingPrMergeResult['entityId'],
      repo: pr.repo,
      number: pr.number,
      merged: true,
      mergeSha: outcome.value.sha,
    };
  };
}
