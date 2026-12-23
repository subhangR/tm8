// @vitest-environment jsdom
/** What a group asked to be remembered is decided on the bridge's page, where its request for attention leads (D29). */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollabError, type BridgeMemoryProposal, type EntityDetail } from '@tm8/contract';
import { BridgePageBlock } from './BridgePage';
import { testPort } from './test-port';

afterEach(cleanup);

const detail = { id: 'ent-bridge-infra', version: 1, kind: 'bridge' } as unknown as EntityDetail;
const proposal = (over: Partial<BridgeMemoryProposal> = {}) => ({
  id: 'p1', bridgeId: detail.id, statement: 'We deploy on Tuesdays', proposerName: 'Rahul', proposerTrust: 'linked', mentionsSecret: false, status: 'pending', canDecide: true, ...over,
}) as BridgeMemoryProposal;

async function open(pending: BridgeMemoryProposal[]) {
  const decide = vi.fn(async (one: BridgeMemoryProposal) => one);
  render(<BridgePageBlock detail={detail} port={{ ...testPort().port, proposals: { pending: async () => pending, decide } }} />);
  await screen.findByTestId('bridge-page');
  await act(async () => {});
  return decide;
}

it.each([['Accept', 'accept', /^Remembered\./], ['Drop', 'drop', /^Dropped\./]] as const)('%s decides it, says what it did, and the offer is gone', async (name, decision, says) => {
  const decide = await open([proposal(), proposal({ id: 'p2', statement: 'The password is in the vault', mentionsSecret: true })]);
  expect(screen.getAllByTestId('bridge-proposal').map((one) => one.querySelector('p')!.textContent)).toEqual([
    'Rahul asks tm8 to remember: “We deploy on Tuesdays”',
    'Rahul asks tm8 to remember: “The password is in the vault” It speaks of a secret. Accept it only if it holds none.',
  ]);
  fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  expect(await screen.findByText(says)).toBeTruthy();
  expect(decide.mock.calls).toEqual([[expect.objectContaining({ id: 'p1' }), decision]]);
  expect(screen.getAllByTestId('bridge-proposal')).toHaveLength(1);
});

it('a refusal stays where it was pressed', async () => {
  const decide = await open([proposal()]);
  decide.mockRejectedValueOnce(new CollabError('conflict', 'this proposal expired'));
  fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('this proposal expired'));
  expect(screen.getByTestId('bridge-proposal')).toBeTruthy();
});

it('whoever may not decide reads who does', async () => {
  await open([proposal({ canDecide: false, proposerTrust: 'asserted' })]);
  expect(screen.getByTestId('bridge-proposal').textContent).toContain('A member of the group whose own number is verified decides, or an admin of this space.');
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
});
