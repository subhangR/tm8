/**
 * `tracking.pr.merge` — the ONE forge write door, guarded on this side of the
 * network.
 *
 * ONLY A PERSON MERGES. The handler is registered behind `requireHumanSession`;
 * an agent session that tries is answered by `askAPerson` instead: the member
 * it acts for gets one `approve` request on the pull request (474), and the
 * session is told so.
 *
 * THE GUARDS RUN AGAINST OBSERVED FACTS, BEFORE ANY GITHUB CALL. The observer
 * (`tracking/observer.ts`) is the node's source of PR truth; this handler
 * refuses from the stored row — not from a fresh read — because the stored row
 * is what the human REVIEWED in the UI, and with the rule the UI switches its
 * button off with (`mergeBlockOf`). If the stored facts are stale, the merge
 * call itself still carries `expectedHeadSha`, and GitHub answers `head_moved`
 * rather than merging commits nobody looked at.
 *
 * THE CHECKS ARE THOSE OF THE COMMIT BEING MERGED. Running and failed checks
 * refuse, always. Unknown ones refuse until the person says in the same call
 * that they merge without them.
 *
 * THE CREDENTIAL IS THE ACTING MEMBER'S OWN. `read_account_git_credential`
 * resolves under the caller's claims, so a node token can never merge and an
 * unauthorized member gets `forbidden` with the reason named. Every merge on
 * the forge is attributable to the account whose credential performed it.
 *
 * AFTER A MERGE, THE OBSERVER CLOSES THE LOOP: `queue_tracking_refresh` (with
 * the acting actor recorded) re-reads the PR, `apply_pull_request_facts`
 * projects `merged` and fires `git.pr_state_changed` into the ledger — the
 * same path a merge made on github.com takes, so the graph cannot end up with
 * two kinds of merged.
 */
import {
  CollabError,
  mergeBlockOf,
  shortCommit,
  type MergeBlock,
  type TrackingPrMergeInput,
  type TrackingPrMergeResult,
} from '@tm8/contract';

import { DbGitHubCredentialStore } from '../../../credentials/github-credential-store.js';
import type { DbClaims } from '../../../db/types.js';
import { projectCiStatus, projectMergeState } from '../../../tracking/pr-projection.js';
import { GithubWriteClient } from '../../../tracking/github-write.js';
import { resolveServerDataDir } from '../../../http/config.js';
import type { RequestContext } from '../../../http/types.js';
import { claimsFor, commandEnvelope, requireUuidParam } from '../../context.js';
import type { FacadeDeps } from '../../deps.js';
import { sourceSessionOf } from '../attention/attention-service.js';

/** What `requireHumanSession` says when there is nobody to ask. */
export const MERGE_HUMAN_ONLY = 'Only a person merges a pull request.';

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
  /** The commit this call would merge: the one it names, else the head tm8 last read. */
  commit: string | null;
  block: MergeBlock | { reason: 'head_moved'; text: string } | null;
}

/** In the way of everyone, so there is nothing to ask a person. */
const NO_PERSON_COULD_EITHER: ReadonlySet<string> = new Set<MergeBlock['reason']>(['not_open', 'conflicted', 'ci_red']);

function refusal(pr: PullRequestRow, block: NonNullable<Observed['block']>): CollabError {
  return new CollabError(
    block.reason === 'head_moved' ? 'conflict' : 'invariant_violation',
    `${pr.repo}#${String(pr.number)} cannot be merged. ${block.text}`,
    { details: { reason: block.reason, state: pr.state } },
  );
}

export interface TrackingWriteServiceOptions {
  /** Injected in tests; defaults to the real client. */
  writeClient?: Pick<GithubWriteClient, 'mergePullRequest'>;
  /** Injected in tests; defaults to the DB-backed store. */
  credentials?: Pick<DbGitHubCredentialStore, 'resolve'>;
}

export class W2TrackingWriteService {
  private readonly writeClient: Pick<GithubWriteClient, 'mergePullRequest'>;
  private readonly credentials: Pick<DbGitHubCredentialStore, 'resolve'>;

  constructor(
    private readonly deps: FacadeDeps,
    options: TrackingWriteServiceOptions = {},
  ) {
    this.writeClient = options.writeClient ?? new GithubWriteClient();
    this.credentials =
      options.credentials ??
      new DbGitHubCredentialStore({
        db: this.deps.db,
        dataDir: this.deps.config.dataDir ?? resolveServerDataDir(),
      });
  }

  /** The stored row, and what is in the way of merging `named`, or its head when no commit is named. */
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
    const block = mergeBlockOf({
      state: pr.state,
      mergeState: projectMergeState(pr.mergeable_state),
      headSha: commit,
      ciStatus: commit === head ? projectCiStatus(pr.ci_status) : null,
      fetchedAt: pr.fetched_at === null ? null : String(pr.fetched_at),
    });
    if (block?.reason === 'ci_unknown' && commit !== null && head !== null && commit !== head) {
      return {
        pr,
        commit,
        block: {
          reason: 'head_moved',
          text: `You asked for commit ${shortCommit(commit)}, and the branch was at ${shortCommit(head)} when tm8 last read it. Look at the newest commit first.`,
        },
      };
    }
    return { pr, commit, block };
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
    const { pr, commit, block } = await this.observe(claims, id, (ctx.body as TrackingPrMergeInput).headSha);
    if (block !== null && NO_PERSON_COULD_EITHER.has(block.reason)) throw refusal(pr, block);

    const { requestId } = await this.deps.db.tx(claims, (q) =>
      q.rpc<{ requestId: string }>('request_pull_request_merge', [id, commit, sourceSessionOf(ctx)]));
    const what = `${pr.repo}#${String(pr.number)}${commit === null ? '' : ` at commit ${shortCommit(commit)}`}`;
    throw new CollabError(
      'forbidden',
      `${MERGE_HUMAN_ONLY} The request to merge ${what} waits for them in tm8 (attention ${requestId}); do not ask for it anywhere else.`,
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

    // ── observed-facts guards, before any network ─────────────────────────
    const { pr, commit, block } = await this.observe(claims, id, input.headSha);
    const unknown = block?.reason === 'ci_unknown' || block?.reason === 'head_moved';
    if (block !== null && !(unknown && input.allowUnknownChecks === true)) throw refusal(pr, block);

    // ── the acting member's own credential, or a named refusal ────────────
    const credential = await this.credentials.resolve(claims as never);
    if (credential === null) {
      throw new CollabError('forbidden', 'no GitHub credential stored for this account — connect one under Settings → Agent credentials', {
        details: { reason: 'no_github_credential' },
      });
    }

    // ── the one write ─────────────────────────────────────────────────────
    const outcome = await this.writeClient.mergePullRequest({
      repo: pr.repo,
      number: pr.number,
      token: credential.token,
      // "Merge exactly what was reviewed": the commit the caller named, else the
      // OBSERVED head — never an unpinned merge (`head_unknown` is refused above).
      expectedHeadSha: commit!,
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
        default:
          throw new CollabError('upstream_unavailable', outcome.detail);
      }
    }

    // ── close the loop through the observer, actor recorded ───────────────
    await readAgain();
    // An agent's request to merge it is answered, also in a repository the observer cannot read.
    await this.deps.db.tx(claims, (q) => q.rpc('settle_pull_request_merge', [id]));

    return {
      entityId: id as TrackingPrMergeResult['entityId'],
      repo: pr.repo,
      number: pr.number,
      merged: true,
      mergeSha: outcome.value.sha,
    };
  };
}
