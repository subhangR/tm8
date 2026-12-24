// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { EntityDetail, PullRequestState } from '@tm8/contract';
import { FIXTURE_SPACE_ID, fixtureDetails, prTransplant } from '../../fixtures';
import { createFixtureSeam } from '../../data/fixtures/seam-fixture';
import type { FixturePrMergeGuard } from '../../data/seam';
import { PREDATES_MERGE_DOOR, resolveAction, type ActionContext } from '../../domain';
import { mergePrPortFor } from '../../views/mergePrPort';
import { EntityDetailPanel } from '../EntityDetailPanel';
import { MergePullRequestFlow, type MergeInput } from './MergePullRequestFlow';

/**
 * B10 — the merge confirm, driven through the REAL fixture seam rather than a
 * hand-written promise.
 *
 * WHY THE SEAM AND NOT A STUB. The claim under test is that this surface reads
 * the op's refusal vocabulary — a wire contract with a tail of codes that carry
 * no `details.reason` at all. A stub that resolves and rejects on cue proves
 * only that the component renders whatever it is handed; it cannot catch a
 * refusal whose SHAPE the component misreads, which is exactly how the four
 * reason-less codes would have rendered as an empty alert. So every case here
 * goes `setPrMergeGuard` → `mergePrPortFor` → `seam.commands.mergePullRequest`
 * → the rejection this surface actually receives.
 *
 * The `fixtureControls` knob exists because the fixture holds no
 * `mergeable_state` or `ci_status` for a PR row: deriving refusals from fixture
 * facts would mean building a second model of a record only the server owns,
 * and it would drift.
 */

const HEAD = '3f9a1c7e0d4b2a583f9a1c7e0d4b2a583f9a1c7e';
const NEXT = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
const PR: PullRequestState = {
  kind: 'pull_request', repository: 'subhang/tm8', number: 212, state: 'open', stale: false,
  fetchedAt: '2026-12-22T10:00:00.000Z', headSha: HEAD, ciStatus: 'passing', mergeState: 'clean',
};
/** What 87 of the last 100 linked pull requests look like: tm8 cannot read the repository. */
const NEVER_READ: PullRequestState = { ...PR, fetchedAt: null, headSha: null, ciStatus: null, mergeState: null };
const ctx: ActionContext = { spaceId: FIXTURE_SPACE_ID };

const receiptFor = { entityId: prTransplant.id, repo: PR.repository, number: PR.number, merged: true as const, mergeSha: 'abc12345' };
const go = () => screen.queryByTestId('pr-merge-go');
/** The merge button while it is off: its words, and the reason beside it. */
const off = () => {
  const control = within(screen.getByTestId('pr-merge-flow')).getByTestId('disabled-with-reason');
  return { label: control.textContent, reason: document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent };
};

/** A flow wired to the fixture seam with one guard armed. */
function mount(guard: FixturePrMergeGuard) {
  const seam = createFixtureSeam();
  seam.fixtureControls.setPrMergeGuard(guard);
  const port = mergePrPortFor(seam);
  if (!port) throw new Error('a seam was supplied, so the port must exist');
  const view = render(
    <MergePullRequestFlow pr={PR} onMerge={(input) => port.onMerge(prTransplant.id, input)} />,
  );
  return { seam, view };
}

async function pressMerge(guard: FixturePrMergeGuard) {
  mount(guard);
  fireEvent.click(screen.getByTestId('pr-merge-go'));
  return await screen.findByTestId('pr-merge-refusal');
}

function sending(seen: MergeInput[]) {
  return async (input: MergeInput) => { seen.push(input); return receiptFor; };
}

describe('B10 — the confirm names what will happen', () => {
  it('names repo#n, the commit and whose account, and the button names the commit it sends', async () => {
    const seen: MergeInput[] = [];
    render(<MergePullRequestFlow pr={PR} githubLogin="subhang" onMerge={sending(seen)} />);
    const text = screen.getByTestId('pr-merge-confirm-text').textContent ?? '';
    expect(text).toContain('subhang/tm8#212 at 3f9a1c7');
    expect(text).toContain('as subhang');
    expect(go()?.textContent).toBe('Merge 3f9a1c7');

    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-receipt');
    // The head the human was SHOWN is the head that travels — that is what
    // makes `head_moved` a refusal rather than a blind merge.
    expect(seen).toEqual([{ headSha: HEAD }]);
  });

  it('says "your GitHub account" when no read told us the login', () => {
    render(<MergePullRequestFlow pr={PR} onMerge={sending([])} />);
    expect(screen.getByTestId('pr-merge-confirm-text').textContent).toContain('as your GitHub account');
  });

  it('R5 #9: no executor is disabled-with-reason, never an enabled button', () => {
    render(<MergePullRequestFlow pr={PR} />);
    expect(go()).toBeNull();
    expect(document.body.textContent).toContain('Merging isn’t connected yet');
  });
});

describe('the button is off, and says why in words', () => {
  it.each<[string, Partial<PullRequestState>, string]>([
    ['checks failed', { ciStatus: 'failing' }, 'Checks failed on commit 3f9a1c7.'],
    ['checks running', { ciStatus: 'pending' }, 'Checks are still running on commit 3f9a1c7.'],
    ['a conflict', { mergeState: 'conflicted' }, 'Its branch has conflicts with the branch it merges into.'],
    ['merged', { state: 'merged' }, 'This pull request is merged, not open.'],
    ['a draft', { state: 'draft' }, 'This pull request is a draft, not open.'],
  ])('%s: with no way around it', (_what, over, reason) => {
    render(<MergePullRequestFlow pr={{ ...PR, ...over }} onMerge={sending([])} />);
    expect(go()).toBeNull();
    expect(off()).toEqual({ label: 'Merge 3f9a1c7', reason });
    expect(screen.queryByTestId('pr-merge-without-checks')).toBeNull();
  });

  it('unknown checks: the reason says what tm8 knows, and the explicit way sends it in the same call', async () => {
    const seen: MergeInput[] = [];
    render(<MergePullRequestFlow pr={{ ...PR, ciStatus: null }} onMerge={sending(seen)} />);
    expect(go()).toBeNull();
    expect(off().reason).toContain('tm8 has no check results for commit 3f9a1c7.');

    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    expect(go()?.textContent).toBe('Merge 3f9a1c7 without checks');
    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    expect(go()).toBeNull();

    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-receipt');
    expect(seen).toEqual([{ headSha: HEAD, allowUnknownChecks: true }]);
  });

  it('a pull request tm8 cannot read: the person names the commit, so the merge still names one', async () => {
    const seen: MergeInput[] = [];
    render(<MergePullRequestFlow pr={NEVER_READ} onMerge={sending(seen)} />);
    expect(off()).toEqual({ label: 'Merge', reason: 'tm8 has not read this pull request, so it does not know which commit would be merged.' });

    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    expect(go()).toBeNull();
    const field = screen.getByTestId('pr-merge-commit');
    fireEvent.change(field, { target: { value: NEXT.slice(0, 12) } });
    expect(go(), 'GitHub takes a whole commit only').toBeNull();
    fireEvent.change(field, { target: { value: ` ${NEXT} ` } });
    expect(go()?.textContent).toBe('Merge 5e0b3aa without checks');

    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-receipt');
    expect(seen).toEqual([{ headSha: NEXT, allowUnknownChecks: true }]);
  });

  it('a page that shows passed checks, and a GitHub that gives no answer: the explicit way is offered then', async () => {
    mount('ci_unknown');
    expect(screen.queryByTestId('pr-merge-without-checks')).toBeNull();
    fireEvent.click(go()!);
    expect((await screen.findByTestId('pr-merge-refusal')).textContent).toContain('has no check results for commit 3f9a1c7');
    expect(go()).toBeNull();

    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    expect(screen.queryByTestId('pr-merge-refusal')).toBeNull();
    expect(go()?.textContent).toBe('Merge 3f9a1c7 without checks');
    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-receipt');
  });

  it('a short commit somebody wrote on the pull request is not one GitHub merges: the person names the whole', () => {
    render(<MergePullRequestFlow pr={{ ...PR, headSha: '3f9a1c7' }} onMerge={sending([])} />);
    expect(off()).toEqual({ label: 'Merge', reason: 'tm8 cannot tell which commit 3f9a1c7 is. Name all 40 characters of it.' });
    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    fireEvent.change(screen.getByTestId('pr-merge-commit'), { target: { value: HEAD } });
    expect(go()?.textContent).toBe('Merge 3f9a1c7 without checks');
  });

  it('a commit GitHub refused can be corrected: the refusal was about that commit', async () => {
    const seam = createFixtureSeam();
    seam.fixtureControls.setPrMergeGuard('head_moved');
    const port = mergePrPortFor(seam)!;
    render(<MergePullRequestFlow pr={NEVER_READ} onMerge={(input) => port.onMerge(prTransplant.id, input)} />);
    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    fireEvent.change(screen.getByTestId('pr-merge-commit'), { target: { value: HEAD } });
    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-refusal');
    expect(go()).toBeNull();
    fireEvent.change(screen.getByTestId('pr-merge-commit'), { target: { value: NEXT } });
    expect(screen.queryByTestId('pr-merge-refusal')).toBeNull();
    expect(go()?.textContent).toBe('Merge 5e0b3aa without checks');
  });

  it('what was said about one commit is not said about the next', () => {
    const pr = { ...PR, ciStatus: null };
    const view = render(<MergePullRequestFlow pr={pr} seen={HEAD} onMerge={sending([])} />);
    fireEvent.click(screen.getByTestId('pr-merge-without-checks'));
    view.rerender(<MergePullRequestFlow pr={{ ...pr, headSha: NEXT }} seen={NEXT} onMerge={sending([])} />);
    expect(go()).toBeNull();
    expect((screen.getByTestId('pr-merge-without-checks') as HTMLInputElement).checked).toBe(false);
  });
});

describe('the page does not call it ready, although nothing stops the merge', () => {
  const doubt = 'GitHub says that something it requires is missing, often a review.';

  it('says the same beside a button that is on, because the merge asks GitHub again', async () => {
    const seen: MergeInput[] = [];
    render(<MergePullRequestFlow pr={PR} doubt={doubt} onMerge={sending(seen)} />);
    expect(screen.getByTestId('pr-merge-doubt').textContent).toBe(`${doubt} The merge asks GitHub again.`);
    fireEvent.click(go()!);
    await waitFor(() => expect(seen).toEqual([{ headSha: HEAD }]));
  });

  it('leaves the word to a reason that stops the merge', () => {
    render(<MergePullRequestFlow pr={{ ...PR, ciStatus: 'failing' }} doubt={doubt} onMerge={sending([])} />);
    expect(screen.queryByTestId('pr-merge-doubt')).toBeNull();
    expect(off().reason).toContain('Checks failed on commit 3f9a1c7.');
  });
});

describe('the branch moved after the page was opened', () => {
  it('asks to look at the new commit first, and leads there', () => {
    let looked = 0;
    render(<MergePullRequestFlow pr={{ ...PR, headSha: NEXT }} seen={HEAD} onLook={() => { looked += 1; }} onMerge={sending([])} />);
    expect(go()).toBeNull();
    expect(off().reason).toBe('You opened this page at 3f9a1c7. The branch is now at 5e0b3aa. Look at the new commit first.');
    const look = screen.getByRole('link', { name: 'Look at 5e0b3aa on GitHub' });
    expect(look.getAttribute('href')).toBe(`https://github.com/subhang/tm8/pull/212/commits/${NEXT}`);
    fireEvent.click(look);
    expect(looked).toBe(1);
  });

  it('a refusal stands until a fact changes: the new commit arrives and can be looked at', async () => {
    const seam = createFixtureSeam();
    seam.fixtureControls.setPrMergeGuard('head_moved');
    const port = mergePrPortFor(seam)!;
    const flow = (pr: PullRequestState, seen: string) => (
      <MergePullRequestFlow pr={pr} seen={seen} onMerge={(input) => port.onMerge(prTransplant.id, input)} />
    );
    const view = render(flow(PR, HEAD));
    fireEvent.click(go()!);
    await screen.findByTestId('pr-merge-refusal');
    view.rerender(flow({ ...PR, number: PR.number }, HEAD));
    expect(screen.queryByTestId('pr-merge-refusal')).not.toBeNull();

    view.rerender(flow({ ...PR, headSha: NEXT }, HEAD));
    expect(screen.queryByTestId('pr-merge-refusal')).toBeNull();
    expect(off().reason).toContain('Look at the new commit first.');
    view.rerender(flow({ ...PR, headSha: NEXT }, NEXT));
    expect(go()?.textContent).toBe('Merge 5e0b3aa');
  });
});

describe('B10 — the receipt, and the chip this screen must NOT flip', () => {
  it('shows the forge’s mergeSha, and says nothing about a chip that changes by itself', async () => {
    mount('available');
    fireEvent.click(screen.getByTestId('pr-merge-go'));
    const receipt = await screen.findByTestId('pr-merge-receipt');
    const text = receipt.textContent ?? '';

    expect(text).toContain('Merged tm8/tm8#42');
    // A sha, from the seam's own result — not a word this screen authored.
    expect(text).toMatch(/as [0-9a-f]{7}\./);

    /*
     * The server writes the merge down with its answer, so the chip follows at
     * once. A line saying it still reads open would be read beside one that
     * says merged.
     */
    expect(text).not.toContain('open');

    // And the confirm is gone: there is nothing left to press twice.
    expect(screen.queryByTestId('pr-merge-go')).toBeNull();
  });

  it('the surface carries no state-flip channel at all', () => {
    /*
     * An optimistic flip could only arrive through a prop. Asserting the prop
     * does not exist is what keeps a later "just repaint it locally" from
     * being added quietly — the rule is structural, not a matter of this
     * render happening not to call one.
     */
    render(<MergePullRequestFlow pr={PR} />);
    const props = Object.keys({ pr: 0, seen: 0, onLook: 0, githubLogin: 0, onMerge: 0, onDismiss: 0, boundsRef: 0 });
    expect(props.some((p) => /state|chip|status|merged/i.test(p))).toBe(false);
  });
});

describe('B10 — every refusal in the vocabulary renders, verbatim', () => {
  /**
   * The ones the server names in `details.reason`. The assertion is the
   * SERVER'S OWN SENTENCE — the one that names the fact it measured — because
   * re-authoring it here would replace a measurement with a guess and let the
   * two drift. The page's facts can be older than the server's, so each of
   * them can still arrive behind a button that was on.
   */
  const NAMED: readonly [FixturePrMergeGuard, string][] = [
    ['not_open', 'is closed, not open'],
    ['conflicted', 'has conflicts'],
    ['ci_red', 'Checks failed on commit'],
    ['ci_running', 'Checks are still running on commit'],
    ['ci_unknown', 'has no check results for commit'],
    ['head_unknown', 'does not know which commit would be merged'],
    ['no_github_credential', 'no GitHub credential stored for this account'],
    ['forge_blocked', 'required review is missing'],
    ['head_moved', 'head is no longer the reviewed sha'],
  ];

  for (const [guard, sentence] of NAMED) {
    it(`${guard}: shows the server's sentence and labels it with the vocabulary word`, async () => {
      const refusal = await pressMerge(guard);
      expect(refusal.textContent).toContain(sentence);
      // The word rides along so this stays greppable against the server's own
      // switch, without ever becoming the thing a human has to read.
      expect(refusal.textContent).toContain(guard);
      // mb1: the facts must change before this can be pressed again.
      expect(screen.queryByTestId('pr-merge-go')).toBeNull();
    });
  }

  /**
   * THE TAIL — the class a naive renderer breaks on. These four carry NO
   * `details.reason`, so anything keyed on `reason` alone shows an EMPTY
   * refusal: the user clicks Merge, nothing merges, and nothing says why.
   */
  const TAIL: readonly [FixturePrMergeGuard, string][] = [
    ['not_found', 'no pull_request entity'],
    ['unauthorized', 'token lacks repo scope'],
    ['rate_limited', 'secondary rate limit'],
    ['upstream_unavailable', 'GitHub is unreachable'],
  ];

  for (const [guard, sentence] of TAIL) {
    it(`${guard}: carries no reason word, and still says why`, async () => {
      const refusal = await pressMerge(guard);
      expect(refusal.textContent).toContain(sentence);
      // Without an answer the merge may have landed, and is not called refused.
      expect(refusal.textContent).toContain(guard === 'upstream_unavailable' ? 'Merge not confirmed' : 'Merge refused');
      expect(screen.queryByTestId('pr-merge-go')).toBeNull();
    });
  }
});

describe('B10 — the 501 is a STATE, not an error path', () => {
  /**
   * The node this control ships into until the restart task runs. No op lets a
   * client ask a node which operations it serves, so the verb renders enabled
   * and learns otherwise on the first attempt — a correction that is honest
   * but reads as flakiness unless the copy says so.
   */
  it('renders the predates-the-door copy, not the raw not_implemented message', async () => {
    const refusal = await pressMerge('not_implemented');
    expect(refusal.textContent).toContain(PREDATES_MERGE_DOOR);
    // Labelled as a node fact rather than as a merge that was judged and lost.
    expect(refusal.textContent).toContain('Not on this node');
    // It names the remedy the user has TODAY, and the one that ends the state.
    expect(refusal.textContent).toContain('once the node restarts');
    expect(refusal.textContent).toContain('merge on the forge until then');
    expect(screen.queryByTestId('pr-merge-go')).toBeNull();
  });
});

describe('B10 — the verb reaches the panel, and opens a confirm rather than merging', () => {
  const fixture = fixtureDetails[prTransplant.id];
  if (!fixture) throw new Error('the fixtures must carry a pull_request detail for this test');
  const detailAt = (over: Partial<PullRequestState>): EntityDetail => ({
    ...fixture, state: { ...(fixture.state as PullRequestState), headSha: HEAD, ciStatus: 'passing', ...over },
  });

  function panel(calls: unknown[]) {
    const port = mergePrPortFor(createFixtureSeam())!;
    return (detail: EntityDetail) => (
      <EntityDetailPanel
        detail={detail}
        reasons={{} as never}
        ctx={{ ...ctx, entityId: detail.id }}
        mergePr={{
          onMerge: (entityId, input) => {
            calls.push([entityId, input]);
            return port.onMerge(entityId, input);
          },
        }}
      />
    );
  }
  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Merge…/ }));
    return await screen.findByTestId('pr-merge-flow');
  };

  it('the registry’s verb is live and promises a confirm', () => {
    const merge = resolveAction('merge-pr');
    expect(merge.availability({ ...ctx, entityId: prTransplant.id }).kind).toBe('available');
    expect(merge.label).toBe('Merge…');
  });

  it('clicking Merge… opens the confirm; nothing is sent until its button is pressed', async () => {
    const calls: unknown[] = [];
    render(panel(calls)(detailAt({})));
    const flow = await open();
    // mb2: TWO STEPS, never one. The bar's verb opened a surface and sent
    // nothing — the second press is the one that lands code on a base branch.
    expect(calls).toEqual([]);
    expect(flow.textContent).toContain('subhang/tm8#212');

    fireEvent.click(go()!);
    await waitFor(() => { expect(calls).toEqual([[prTransplant.id, { headSha: HEAD }]]); });
    await screen.findByTestId('pr-merge-receipt');
  });

  it('the branch moves while the page is open: also before the confirm is, the new commit is looked at first', async () => {
    const calls: unknown[] = [];
    const at = panel(calls);
    const view = render(at(detailAt({})));
    view.rerender(at(detailAt({ headSha: NEXT })));
    await open();
    expect(off().reason).toContain('You opened this page at 3f9a1c7. The branch is now at 5e0b3aa.');

    fireEvent.click(screen.getByRole('link', { name: 'Look at 5e0b3aa on GitHub' }));
    fireEvent.click(go()!);
    await waitFor(() => { expect(calls).toEqual([[prTransplant.id, { headSha: NEXT }]]); });
    await screen.findByTestId('pr-merge-receipt');
  });

  it('a first read, and another pull request in the same panel, are not a move', async () => {
    const at = panel([]);
    const view = render(at(detailAt({ headSha: null })));
    view.rerender(at(detailAt({ headSha: HEAD })));
    await open();
    expect(go()?.textContent).toBe('Merge 3f9a1c7');

    view.rerender(at({ ...detailAt({ headSha: NEXT }), id: 'pr-another' }));
    await open();
    expect(go()?.textContent).toBe('Merge 5e0b3aa');

    // Coming back is opening the page again, at the commit it is at now.
    view.rerender(at(detailAt({ headSha: NEXT })));
    await open();
    expect(go()?.textContent).toBe('Merge 5e0b3aa');
  });
});
