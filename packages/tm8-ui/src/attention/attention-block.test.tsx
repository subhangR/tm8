// @vitest-environment jsdom
/** The box on an item, over the store: a note there is for what the person read, and what changes meanwhile can still be answered. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AttentionRequest } from '@tm8/contract';
import { AttentionProvider } from './attention-store';
import { AttentionBlock } from './AttentionBlock';
import { AttentionUndoToast } from './AttentionUndoToast';
import { badge, fakeSeam, ME, nextId, req, SPACE } from './fake-attention-seam.test-support';
import { READ_MS } from './use-read';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T10:00:00Z') }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const readIt = () => vi.setSystemTime(Date.now() + READ_MS);

async function mount(...rows: AttentionRequest[]) {
  const fake = fakeSeam(rows, { v2: true });
  render(
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0} newId={nextId}>
      <AttentionBlock entityId="a" noun="task" /><AttentionUndoToast />
    </AttentionProvider>,
  );
  await screen.findByTestId('attention-block-note');
  readIt();
  return fake;
}
const note = () => screen.getByTestId('attention-block-note') as HTMLInputElement;
const write = (text: string) => { act(() => note().focus()); fireEvent.change(note(), { target: { value: text } }); };
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const change = async (fake: ReturnType<typeof fakeSeam>, over: Partial<AttentionRequest>) => {
  Object.assign(fake.table.rows[0]!, { ...over, version: fake.table.rows[0]!.version + 1 });
  fake.upsert('a', badge(1));
  await act(async () => {});
};
const statuses = (fake: ReturnType<typeof fakeSeam>) => fake.table.rows.map((row) => row.status);

it('a question that changed shows both wordings, and is answered once they were read: a second press sends nothing', async () => {
  const fake = await mount(req({ entityId: 'a', reason: 'Keep the table?' }));
  write('yes');
  await change(fake, { reason: 'Drop the table?' });
  expect((await screen.findByTestId('attention-block-changed')).textContent).toBe('This changed while you were answering. It said: “Keep the table?” Read it again before you answer.');
  expect(screen.queryByRole('button', { name: 'Resolve all' })).toBeNull();
  await act(async () => { fireEvent.keyDown(note(), { key: 'Enter' }); });
  expect(fake.resolveAttention).not.toHaveBeenCalled();
  readIt();
  await press('I read it');
  expect(note().value).toBe('yes');
  await press('Resolve all');
  expect(fake.resolveAttention).not.toHaveBeenCalled();
  readIt();
  write('no');
  await press('Resolve all');
  expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'no', requests: [{ id: fake.table.rows[0]!.id, version: 2 }] }));
  expect(statuses(fake)).toEqual(['resolved']);
});

it('a question that reads the same is answered as it stands now: only its points moved', async () => {
  const fake = await mount(req({ entityId: 'a', reason: 'Keep the table?' }));
  write('yes');
  await change(fake, { points: 90 });
  await waitFor(() => expect(screen.getByText('90 pts')).toBeTruthy());
  expect(screen.queryByTestId('attention-block-late')).toBeNull();
  await press('Resolve all');
  expect(statuses(fake)).toEqual(['resolved']);
});

it('Resolve all pressed twice leaves what came in after it was begun', async () => {
  const fake = await mount(req({ entityId: 'a', reason: 'Which colour?' }));
  write('blue');
  fake.table.rows.push(req({ entityId: 'a', reason: 'Drop the table?' }));
  fake.upsert('a', badge(2));
  await waitFor(() => expect(screen.getByTestId('attention-block-late').textContent).toBe('1 came in after you started, and stays open.'));
  readIt();
  await press('Resolve all');
  await press('Resolve all');
  expect(statuses(fake)).toEqual(['resolved', 'open']);
  readIt();
  await press('Resolve all');
  expect(statuses(fake)).toEqual(['resolved', 'resolved']);
});

it('a note that is being written stays when everything is settled elsewhere, and is not for what comes next', async () => {
  const fake = await mount(req({ entityId: 'a', reason: 'Which colour?' }));
  write('a long and careful answer');
  fake.table.rows[0]!.status = 'resolved';
  fake.upsert('a', null);
  expect((await screen.findByTestId('attention-block-gone')).textContent).toContain('This was settled while you were writing. What you wrote was not sent.');
  expect(note().value).toBe('a long and careful answer');
  // A press that was meant for Resolve all does not throw the words away.
  await press('Put it away');
  expect(note().value).toBe('a long and careful answer');
  readIt();
  await press('Put it away');
  expect(screen.queryByTestId('attention-block-note')).toBeNull();
  fake.table.rows.push(req({ entityId: 'a', reason: 'Drop the table?' }));
  fake.upsert('a', badge(1));
  expect(await screen.findByText('Drop the table?')).toBeTruthy();
  expect(note().value).toBe('');
});
