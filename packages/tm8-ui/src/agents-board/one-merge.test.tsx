// @vitest-environment jsdom
/** THE PAGE OF A PULL REQUEST IN ITS PANEL. It is the body of the kind, and its merge is the one every panel has: the same confirmation, once. */
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EntityDetail } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID, fixtureDetails, prTransplant } from '../fixtures';
import { EntityDetailPanel } from '../panels/EntityDetailPanel';
import { mergePrPortFor } from '../views/mergePrPort';
// The panel loads the page when it is opened. It is here already, so no test waits for it.
import './PullRequestPage';
import { HEAD, failing, page, row, workPort } from './work-board.testkit';

afterEach(cleanup);

const detail = {
  ...fixtureDetails[prTransplant.id]!,
  state: { ...prTransplant.state, headSha: HEAD, ciStatus: 'passing', mergeState: 'clean' },
} as EntityDetail;

function mount(answer?: Parameters<typeof row>[1]) {
  const seam = createFixtureSeam();
  if (answer) seam.commands.workBoard = workPort({ pullRequest: async () => page(row(212, { id: '00000000-0000-4000-9000-000000000212', ...answer })) });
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

it('without a server behind it the panel shows the fields that are stored on the pull request', () => {
  mount();
  expect(screen.queryByTestId('pull-request-page')).toBeNull();
  expect(screen.getByTestId('block-pull-request-page').textContent).toContain('subhang/tm8');
});
