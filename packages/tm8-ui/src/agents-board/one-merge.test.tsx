// @vitest-environment jsdom
/** THE PAGE OF A PULL REQUEST IN ITS PANEL. It is the body of the kind, and its merge is the one every panel has: the same confirmation, once. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EntityDetail } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID, fixtureDetails, prTransplant } from '../fixtures';
import { EntityDetailPanel } from '../panels/EntityDetailPanel';
import { mergePrPortFor } from '../views/mergePrPort';
// The panel loads the page when it is opened. It is here already, so no test waits for it.
import './PullRequestPage';
import { HEAD, NOW, failing, page, row, workPort } from './work-board.testkit';

// The answers are of one moment, and what is a day old is not called ready.
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const detail = {
  ...fixtureDetails[prTransplant.id]!,
  state: { ...prTransplant.state, headSha: HEAD, ciStatus: 'passing', mergeState: 'clean' },
} as EntityDetail;

type Port = ReturnType<typeof workPort>;
function mount(answer?: Parameters<typeof row>[1], pullRequest: Port['pullRequest'] = async () => page(row(212, { id: '00000000-0000-4000-9000-000000000212', ...answer }))) {
  const seam = createFixtureSeam();
  // The sample server has a board of its own. Without an answer this is an older server, which has none.
  if (answer) seam.commands.workBoard = workPort({ pullRequest });
  else delete seam.commands.workBoard;
  render(
    <EntityDetailPanel detail={detail} ctx={{ spaceId: FIXTURE_SPACE_ID }} reasons={{} as never} commands={seam.commands as never} mergePr={mergePrPortFor(seam)} />,
  );
}

it('the button on the page opens the bar’s confirmation, which has the only button that merges', async () => {
  mount({});
  fireEvent.click(await screen.findByRole('button', { name: 'Merge 5e0b3aa…' }));
  expect(screen.getAllByTestId('pr-merge-flow')).toHaveLength(1);
  expect(screen.getAllByTestId('pr-merge-go').map((b) => b.textContent)).toEqual(['Merge 5e0b3aa']);
  // The keyboard is where the confirmation begins, as after a press on the bar.
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Merge…'));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByTestId('pr-merge-flow')).toBeNull();
});

it('offers no merge on the page while something is in the way', async () => {
  mount(failing);
  expect(await screen.findByText('Checks failed')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Merge 5e0b3aa/ })).toBeNull();
});

it.each([
  [{ heldByGitHub: 'behind' }, 'Held back', 'GitHub says that its branch is behind the branch it merges into, and has to be brought up to date first.'],
  [{ problem: 'no_access' }, 'Not confirmed', 'Nothing stopped the merge when tm8 last read it. GitHub refused the login of tm8.'],
] as const)('what the page does not call ready (%o), the confirmation of the bar does not either', async (facts, word, why) => {
  mount(facts);
  expect(await screen.findByText(word)).toBeTruthy();
  expect(screen.getByTestId('pull-request-page').textContent).toContain(why);
  fireEvent.click(screen.getByRole('button', { name: 'Merge…' }));
  expect((await screen.findByTestId('pr-merge-doubt')).textContent).toBe(`${why} The merge asks GitHub again.`);
});

it('without a server behind it the panel shows the fields that are stored on the pull request', () => {
  mount();
  expect(screen.queryByTestId('pull-request-page')).toBeNull();
  expect(screen.getByTestId('block-pull-request-page').textContent).toContain('subhang/tm8');
});

it.each(['upstream_unavailable', 'not_implemented', 'not_found'])('and the same when the page cannot be read: %s', async (code) => {
  mount();
  const before = screen.getByTestId('block-pull-request-page');
  const blocks = [...before.querySelectorAll('.pn-linkrow, .pn-fields')].map((el) => el.textContent);
  expect(blocks.length).toBeGreaterThan(0);
  cleanup();
  mount({}, async () => { throw Object.assign(new Error('x'), { code }); });
  await waitFor(() => expect([...screen.getByTestId('block-pull-request-page').querySelectorAll('.pn-linkrow, .pn-fields')].map((el) => el.textContent)).toEqual(blocks));
  expect(screen.getByRole('link', { name: /open/ }).getAttribute('href')).toContain('github.com');
});
