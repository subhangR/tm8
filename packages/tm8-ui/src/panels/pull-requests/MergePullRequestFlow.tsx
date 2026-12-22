import { useCallback, useRef, useState } from 'react';
import {
  mergeBlockOf,
  shortCommit,
  type PullRequestState,
  type TrackingPrMergeInput,
  type TrackingPrMergeResult,
} from '@tm8/contract';
import { mergeRefusalOf, mergeRefusalText, type MergeRefusal } from '../../domain';
import { DisabledAction, toReason } from '../honesty/DisabledWithReason';
import { useDismissable } from '../useDismissable';

/**
 * THE MERGE CONFIRM — the flow surface behind the PR panel's `Merge…`
 * (UI-PLACEMENT-MAP §4.3 B10).
 *
 * TWO STEPS, NEVER ONE, AND NEVER A BROWSER DIALOG. The bar's verb opens this;
 * this carries the button that commits. That is the session git rail's idiom
 * (`git/SessionGitBody.tsx`) applied to the one act in this build that lands
 * code on someone else's base branch, and it is why the verb keeps its
 * ellipsis: `Merge…` promises a confirm, not a merge.
 *
 * THE BUTTON IS FOR ONE COMMIT, the one it names, and that commit is what it
 * sends. If the branch moved after the page was opened, the person looks at the
 * new commit before anything can be merged.
 *
 * IT IS OFF WHILE SOMETHING IS IN THE WAY, WITH THE REASON BESIDE IT.
 * `mergeBlockOf` is the rule the server refuses with, so a reason read here is
 * the refusal the node would have produced, in the same order. Only unknown
 * checks have a way past, and the person has to say it: the tick is about this
 * commit and does not carry over to the next one.
 *
 * WHY THE FACT-REFUSALS LIVE HERE AND NOT ON THE ACTION BAR. State,
 * mergeability and CI are facts `ActionContext` does not carry, and teaching it
 * those would put one kind's vocabulary on the shared type every verb reads
 * (§15.2). So the bar gates on op availability alone and this surface answers
 * the rest: the click that discovers a refusal is the click that reads it,
 * which is strictly more informative than a greyed verb behind a tooltip at a
 * distance.
 *
 * NOTHING HERE FLIPS THE CHIP. Success shows the forge's `mergeSha` and says
 * the lifecycle word arrives through the observer (`git.pr_state_changed`).
 * Repainting the chip `merged` locally would be this component asserting an
 * outcome only the forge can confirm — and a failed projection would then look
 * like data being deleted rather than like a merge that never landed.
 */

export type MergeInput = Pick<TrackingPrMergeInput, 'allowUnknownChecks'> & { headSha: string };

export interface MergePullRequestFlowProps {
  /** The pull request as tm8 last read it. */
  pr: PullRequestState;
  /** The commit the page showed when it was opened. Absent: the one it shows now. */
  seen?: string | null;
  /** The person looked at the commit the branch is at now. */
  onLook?: () => void;
  /**
   * The GitHub login the merge will be attributed to. `null`/absent ⇒ this
   * node has not told us one, and the line says "your GitHub account" instead
   * of naming a login it does not have.
   */
  githubLogin?: string | null;
  /**
   * Commits the merge. ABSENT ⇒ disabled-with-reason, never enabled-inert
   * (R5 #9) — the same structural rule every other verb follows.
   */
  onMerge?: (input: MergeInput) => Promise<TrackingPrMergeResult>;
  onDismiss?: () => void;
  /** What counts as "inside" for outside-click dismissal; see LaunchQuickConfig. */
  boundsRef?: React.RefObject<HTMLElement | null>;
}

/** GitHub merges a whole commit name only. */
const WHOLE_COMMIT = /^[0-9a-f]{40}$/i;

export function MergePullRequestFlow({
  pr,
  seen,
  onLook,
  githubLogin,
  onMerge,
  onDismiss,
  boundsRef,
}: MergePullRequestFlowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const noop = useCallback(() => {}, []);
  useDismissable(true, boundsRef ?? ref, onDismiss ?? noop);

  const facts = JSON.stringify([pr.state, pr.mergeState, pr.headSha, pr.ciStatus]);
  const [pending, setPending] = useState(false);
  /** With the facts it was given for: it stands until one of them changes. */
  const [refused, setRefused] = useState<{ facts: string; refusal: MergeRefusal } | null>(null);
  const refusal = refused?.facts === facts ? refused.refusal : null;
  const [receipt, setReceipt] = useState<TrackingPrMergeResult | null>(null);
  /** Which commit the person would merge without checks. '' stands for one tm8 does not know. */
  const [agreedFor, setAgreedFor] = useState<string | null>(null);
  const [typed, setTyped] = useState('');

  const head = pr.headSha ?? null;
  const agreed = agreedFor === (head ?? '');
  const commit = head ?? (agreed && WHOLE_COMMIT.test(typed.trim()) ? typed.trim().toLowerCase() : null);
  const block = mergeBlockOf({ ...pr, headSha: commit, ciStatus: head === null ? null : pr.ciStatus });
  const moved = pr.state === 'open' && head !== null && seen != null && seen !== head;
  const unknown = !moved && (block?.reason === 'ci_unknown' || block?.reason === 'head_unknown');
  const withoutChecks = agreed && block?.reason === 'ci_unknown';
  const reason = moved
    ? `You opened this page at ${shortCommit(seen)}. The branch is now at ${shortCommit(head)}. Look at the new commit first.`
    : withoutChecks ? null : block?.text ?? null;

  const label = `${pr.repository}#${String(pr.number)}`;
  const at = commit ? ` at ${shortCommit(commit)}` : '';
  const as = githubLogin ? `as ${githubLogin}` : 'as your GitHub account';
  const verb = `Merge${commit ? ` ${shortCommit(commit)}` : ''}${withoutChecks ? ' without checks' : ''}`;

  return (
    <div className="pm" ref={ref} data-testid="pr-merge-flow">
      <div className="pm__head">
        <span className="pm__heading">Merge pull request</span>
        <span className="pm__subject" title={label}>
          {label}
        </span>
        {onDismiss ? (
          <button type="button" className="pm__close" aria-label="Close merge confirmation" onClick={onDismiss}>
            ×
          </button>
        ) : null}
      </div>

      {receipt ? (
        /* THE RECEIPT, and the second sentence is the load-bearing one. The
           merge really happened — here is the forge's own sha — and the chip
           has NOT changed yet, on purpose. Without that line a viewer reads
           the unchanged chip as a merge that silently failed. */
        <p className="pm__receipt" data-testid="pr-merge-receipt">
          {`Merged ${receipt.repo}#${String(receipt.number)} as ${shortCommit(receipt.mergeSha)}. `}
          <span className="pm__receipt-note">
            The state chip still reads open: `merged` arrives when the observer reports it
            (git.pr_state_changed), not from this screen.
          </span>
        </p>
      ) : (
        <>
          {/* THE CONFIRM NAMES WHAT WILL HAPPEN — which PR, which commit, whose
              credential. */}
          <p className="pm__confirm-text" data-testid="pr-merge-confirm-text">
            {`Merge ${label}${at} ${as}?`}
          </p>

          {refusal ? (
            /* ABOVE the button that produced it, so it is read before it is
               pressed again — the launch config's rule, same reason. */
            <p className="pm__refusal" role="alert" data-testid="pr-merge-refusal">
              <span className="pm__refusal-label">
                {refusal.predatesDoor ? 'Not on this node' : 'Merge refused'}
              </span>
              {` — ${mergeRefusalText(refusal)}`}
            </p>
          ) : null}

          {unknown ? (
            <>
              <label className="pm__check">
                <input
                  type="checkbox"
                  checked={agreed}
                  data-testid="pr-merge-without-checks"
                  onChange={(event) => setAgreedFor(event.target.checked ? head ?? '' : null)}
                />
                Merge without checks. I looked at this commit on GitHub.
              </label>
              {head === null && agreed ? (
                <label className="pm__commit">
                  The commit, all 40 characters
                  <input
                    value={typed}
                    spellCheck={false}
                    data-testid="pr-merge-commit"
                    onChange={(event) => setTyped(event.target.value)}
                  />
                </label>
              ) : null}
            </>
          ) : null}

          <div className="pm__actions">
            <span className="pm__spacer" />
            {onDismiss ? (
              <button type="button" className="pm__verb" data-testid="pr-merge-cancel" onClick={onDismiss}>
                Cancel
              </button>
            ) : null}
            {moved ? (
              <a
                className="pm__verb"
                href={`https://github.com/${pr.repository}/pull/${String(pr.number)}/commits/${head}`}
                target="_blank"
                rel="noreferrer"
                onClick={onLook}
              >
                {`Look at ${shortCommit(head)} on GitHub`}
              </a>
            ) : null}
            {!onMerge ? (
              <DisabledAction
                reason={{
                  cause: 'Merging isn’t connected yet',
                  remedy: 'the confirmation is real; this screen does not dispatch it in this build',
                }}
              >
                {verb}
              </DisabledAction>
            ) : refusal ? (
              /* mb1: EVERY refusal in the vocabulary, including the 501,
                 renders as the disabled-with-reason primitive rather than as
                 an alert beside a still-live button. The facts have to change
                 before this can be pressed again, and a re-armed button would
                 say otherwise. */
              <DisabledAction reason={toReason(mergeRefusalText(refusal))}>{verb}</DisabledAction>
            ) : reason !== null ? (
              <DisabledAction reason={{ cause: reason }}>{verb}</DisabledAction>
            ) : (
              <button
                type="button"
                className="pm__go"
                data-testid="pr-merge-go"
                disabled={pending}
                onClick={() => {
                  setPending(true);
                  // Not null: a pull request without a commit has a reason above.
                  onMerge({ headSha: commit!, ...(withoutChecks ? { allowUnknownChecks: true } : {}) })
                    .then((result) => {
                      setPending(false);
                      // NOT a dismiss: the sha and the observer note are the
                      // point, and closing on success would throw both away.
                      setReceipt(result);
                    })
                    .catch((error: unknown) => {
                      setPending(false);
                      setRefused({ facts, refusal: mergeRefusalOf(error) });
                    });
                }}
              >
                {pending ? 'Merging…' : verb}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
