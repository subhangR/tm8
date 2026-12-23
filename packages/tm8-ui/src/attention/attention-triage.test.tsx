// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { MobileSurfaceProvider } from '../mobile';
import { AttentionProvider } from './attention-store';
import { AttentionList, shortHandle } from './AttentionList';
import { AttentionTopSegment } from './AttentionTopSegment';
import { AttentionHeaderButton } from './AttentionSheet';
import { EntityAttentionControl } from './EntityAttentionControl';
import { AttentionUndoToast } from './AttentionUndoToast';
import { badge, fakeSeam, ME, req, SPACE } from './fake-attention-seam.test-support';
import { READ_MS } from './use-read';

/* Only the clock stands still: what Resolve settles needs a moment to be read. */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-09-26T12:00:00Z') }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const readIt = () => vi.setSystemTime(Date.now() + READ_MS);

/** What tm8 raises while a product craft waits for a person (473). */
const approval = req({ id: 'approval', entityId: 'craft-1', origin: 'system', signal: 'craft_approval', actionType: 'approve', reason: 'Approve the prototype' });
/** Other requests of tm8 that ask a person to approve something (474, 406). They are settled where they always were. */
const merge = req({ id: 'merge', entityId: 'pr-1', origin: 'system', signal: 'merge', actionType: 'approve', level: 'high', reason: 'Merge acme/shop#12 at commit 3c1e9d9? Only a person can.' });
const loop = req({ id: 'loop', entityId: 'loop-1', origin: 'system', signal: 'loop.approval', actionType: 'approve', level: 'high', reason: 'The loop "Nightly" asks to run bridges.send' });

function mount(rows: AttentionRequest[], configure?: (fake: ReturnType<typeof fakeSeam>) => void) {
  const fake = fakeSeam(rows);
  configure?.(fake);
  const onOpen = vi.fn();
  const view = render(<AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0}>
    <AttentionList filter="all" onOpen={onOpen} />
    <AttentionTopSegment onOpenEntity={onOpen} />
    <AttentionHeaderButton expanded={false} onOpen={() => {}} />
    <EntityAttentionControl entityId="session-fyi" />
    <AttentionUndoToast />
  </AttentionProvider>);
  return { fake, onOpen, view };
}

it('explains seen urgent priority and opens the same older request that supplies the reason, action and requester', async () => {
  const urgent = req({ id: 'urgent', entityId: 'task-urgent', level: 'urgent', seenByMe: true, points: 95,
    sourceWorkSessionId: 'session-older' as EntityId, actionType: 'approve', reason: 'Approve recovery',
    requestedBy: { id: 'operator' as EntityId, kind: 'member', displayName: 'Recovery operator', avatar: null, isAgent: true },
    createdAt: '2026-09-25T09:00:00.000Z' });
  const { onOpen } = mount([
    req({ entityId: 'task-normal', level: 'normal', points: 500, reason: 'Normal unseen action' }),
    urgent,
    req({ entityId: 'task-urgent', level: 'normal', sourceWorkSessionId: 'session-newer' as EntityId,
      actionType: 'review', reason: 'Newer less important reason' }),
  ]);
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row')).toHaveLength(2));
  const [first] = screen.getAllByTestId('attention-list-row');
  expect(first!.dataset.root).toBe('task-urgent');
  expect(within(first!).getByTestId('attention-row-priority').textContent).toBe('Urgent priority · 2 actionable · 0 FYI');
  expect(first!.querySelector('.att-list__reason')!.textContent).toBe('Approve recovery');
  expect(within(first!).getByTestId('attention-chip').getAttribute('aria-label')).toContain('Approve recovery');
  expect(first!.querySelector('.att-list__type')!.textContent).toBe('approve');
  expect(first!.querySelector('.att-list__facts')!.textContent).toContain(`via session ${shortHandle('session-older')} · Recovery operator`);
  expect(screen.getByTestId('attention-priority-explanation').textContent).toContain('Urgent, high, then normal');
  fireEvent.click(within(first!).getByTestId('attention-open-title'));
  expect(onOpen).toHaveBeenCalledWith('session-older', expect.objectContaining({ primary: expect.objectContaining({ id: 'urgent' }) }));
});

it('an approval that tm8 asks for is answered in its craft: the row opens it and has no Resolve', async () => {
  const { onOpen } = mount([
    approval,
    /* An agent's own request to approve something is settled here, as before. */
    req({ entityId: 'task-1', origin: 'agent', actionType: 'approve', reason: 'Approve the wording' }),
  ]);
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row')).toHaveLength(2));
  const row = (root: string) => within(screen.getAllByTestId('attention-list-row').find(el => el.dataset.root === root)!);
  expect(row('craft-1').queryByTestId('attention-resolve')).toBeNull();
  expect(row('task-1').getByTestId('attention-resolve')).toBeTruthy();
  fireEvent.click(row('craft-1').getByTestId('attention-open'));
  expect(onOpen).toHaveBeenCalledWith('craft-1', expect.objectContaining({ primary: expect.objectContaining({ id: 'approval' }) }));
});

it('no other request of tm8 is a craft\'s, whatever its type: a merge and a loop open their own thing and keep Resolve with its note', async () => {
  const { fake, onOpen } = mount([approval, merge, loop].map(row => ({ ...row })));
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row')).toHaveLength(3));
  const row = (root: string) => within(screen.getAllByTestId('attention-list-row').find(el => el.dataset.root === root)!);
  expect(row('craft-1').queryByTestId('attention-resolve')).toBeNull();
  for (const id of ['pr-1', 'loop-1']) {
    fireEvent.click(row(id).getByTestId('attention-open'));
    expect(onOpen).toHaveBeenLastCalledWith(id, expect.objectContaining({ rootId: id }));
    fireEvent.click(row(id).getByTestId('attention-resolve'));
    expect(row(id).getByTestId('attention-resolve-scope').textContent).toBe('Resolves all 1 pending request on this work item, including FYI and other assignees.');
    fireEvent.change(row(id).getByTestId('attention-resolve-note'), { target: { value: 'Not today' } });
    readIt();
    fireEvent.click(row(id).getByTestId('attention-resolve-confirm'));
    await waitFor(() => expect(fake.resolveAttention).toHaveBeenLastCalledWith(id, expect.objectContaining({ resolutionNote: 'Not today' })));
  }
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row').map(el => el.dataset.root)).toEqual(['craft-1']));
});

it('on a phone an approval opens its craft too, and no row sends the person to a computer', async () => {
  const fake = fakeSeam([approval, req({ entityId: 'task-1' }), merge]);
  const onOpen = vi.fn();
  render(<MobileSurfaceProvider sheetHost={document.body}><AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0}>
    <AttentionList filter="all" onOpen={onOpen} />
  </AttentionProvider></MobileSurfaceProvider>);
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row')).toHaveLength(3));
  expect(screen.queryByText(/computer/i)).toBeNull();
  const row = within(screen.getAllByTestId('attention-list-row').find(el => el.dataset.root === 'craft-1')!);
  expect(row.queryByTestId('attention-resolve')).toBeNull();
  fireEvent.click(row.getByTestId('attention-open'));
  expect(onOpen).toHaveBeenCalledWith('craft-1', expect.objectContaining({ primary: expect.objectContaining({ id: 'approval' }) }));
});

it('Resolve on a craft that also waits for an approval settles the rest: the approval stays in the row', async () => {
  /* As the node does it: resolving everything on a craft leaves its request to approve (473). */
  const { fake } = mount([approval, req({ id: 'wording', entityId: 'craft-1', reason: 'Look at the wording' })], fake => {
    fake.resolveAttention.mockImplementation(async (id) => {
      fake.table.rows.find(row => row.id === 'wording')!.status = 'resolved';
      return { request: null, entity: { id, badges: { attention: badge(1) } } as never, affectedCount: 1 };
    });
  });
  const row = within(await screen.findByTestId('attention-list-row'));
  fireEvent.click(row.getByTestId('attention-resolve'));
  expect(row.getByTestId('attention-resolve-scope').textContent).toBe(
    'Resolves 1 pending request on this work item, including FYI and other assignees. The request to approve stays: it is answered in the craft.');
  readIt();
  fireEvent.click(row.getByTestId('attention-resolve-confirm'));
  /* At once, before the node replies, and after it. */
  const left = () => within(screen.getByTestId('attention-list-row'));
  expect(left().getByTestId('attention-row-priority').textContent).toContain('1 actionable');
  expect(left().queryByTestId('attention-resolve')).toBeNull();
  await waitFor(() => expect(fake.resolveAttention).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(left().getByText('Approve the prototype')).toBeTruthy());
});

it.each([
  ['bridge.handover', 'The offer stays: it is accepted or declined on the bridge’s page.'],
  ['bridge_memory_proposal', 'The proposed memory stays: it is accepted or dropped on the bridge’s page.'],
])('what only the bridge\'s page can answer is not put away without an answer: %s', async (signal, stays) => {
  const only = req({ id: 'only', entityId: 'bridge-1', origin: 'system', signal, reason: 'Accept it?' });
  const alone = mount([only]);
  const row = () => within(screen.getByTestId('attention-list-row'));
  await screen.findByTestId('attention-list-row');
  expect(row().queryByTestId('attention-resolve')).toBeNull();
  alone.view.unmount();
  /* Beside a question there is something to resolve, and it says what stays. */
  const { fake } = mount([{ ...only }, req({ id: 'question', entityId: 'bridge-1', reason: 'Shall it answer at night?' })]);
  fireEvent.click(await screen.findByTestId('attention-resolve'));
  expect(row().getByTestId('attention-resolve-scope').textContent).toBe(`Resolves 1 pending request on this work item, including FYI and other assignees. ${stays}`);
  readIt();
  await act(async () => { fireEvent.click(row().getByTestId('attention-resolve-confirm')); });
  expect(fake.resolveAttention).toHaveBeenCalledWith('bridge-1', expect.objectContaining({ requests: [{ id: 'question', version: 1 }] }));
  /* It was said before: no news after. */
  expect(screen.getByTestId('attention-toast').textContent).toBe('Resolved.Undo');
  expect(row().getByText('Accept it?')).toBeTruthy();
});

it('finds urgent actions after a FYI-only first page and counts the full pending inventory', async () => {
  const fyi = req({ entityId: 'fyi-only', level: 'fyi', reason: 'Build information' });
  const urgent = req({ entityId: 'urgent-later-page', level: 'urgent', reason: 'Restore deployment' });
  const { fake } = mount([], fake => {
    fake.attentionRequests.mockImplementation(async input => {
      if (input.status !== 'open') return { items: [], nextCursor: null };
      return input.cursor
        ? { items: [urgent], nextCursor: null }
        : { items: [fyi], nextCursor: 'next-page' as never };
    });
  });
  const row = await screen.findByTestId('attention-list-row');
  expect(row.dataset.root).toBe('urgent-later-page');
  expect(screen.getByTestId('attention-top-all-count').textContent).toBe('1');
  expect(screen.getByTestId('attention-scope-fyi').textContent).toBe('FYI · 1');
  expect(fake.attentionRequests).toHaveBeenCalledWith(expect.objectContaining({ status: 'open', cursor: 'next-page', limit: 100 }));
});

it('does not present a partially read queue as complete when a later page fails', async () => {
  const { fake } = mount([], fake => {
    fake.attentionRequests.mockImplementation(async input => {
      if (input.status !== 'open') return { items: [], nextCursor: null };
      if (input.cursor) throw new Error('Later page unavailable');
      return { items: [req({ entityId: 'first-page' })], nextCursor: 'next-page' as never };
    });
  });
  expect(await screen.findByTestId('attention-list-error')).toBeTruthy();
  expect(screen.queryByTestId('attention-list-row')).toBeNull();
  expect(screen.queryByTestId('attention-list-empty')).toBeNull();
  expect(screen.queryByTestId('attention-top-all-count')).toBeNull();
  expect(fake.attentionRequests.mock.calls.some(([input]) => input.cursor === 'next-page')).toBe(true);
});

it('fails visibly when pagination repeats a cursor instead of hanging or reporting an all-clear', async () => {
  const { fake } = mount([], fake => {
    fake.attentionRequests.mockImplementation(async input => input.status === 'open'
      ? { items: [], nextCursor: 'repeat' as never }
      : { items: [], nextCursor: null });
  });
  expect(await screen.findByTestId('attention-list-error')).toBeTruthy();
  expect(screen.queryByTestId('attention-list-empty')).toBeNull();
  expect(fake.attentionRequests.mock.calls.filter(([input]) => input.status === 'open')).toHaveLength(2);
});

it('stops following pages when the queue is unmounted before a response returns', async () => {
  let release!: (page: { items: AttentionRequest[]; nextCursor: null }) => void;
  const pending = new Promise<{ items: AttentionRequest[]; nextCursor: null }>(resolve => { release = resolve; });
  const { fake, view } = mount([], fake => {
    fake.attentionRequests.mockImplementation(async input => input.status === 'open' ? pending : { items: [], nextCursor: null });
  });
  view.unmount();
  await act(async () => {
    release({ items: [req({ entityId: 'old-space-request' })], nextCursor: 'old-page' as never });
    await pending;
  });
  expect(fake.attentionRequests.mock.calls.some(([input]) => input.cursor != null)).toBe(false);
});

it('refreshes the headline and rank when urgency and reason change without changing the pending count', async () => {
  const { fake } = mount([
    req({ entityId: 'changed', level: 'normal', reason: 'Routine review' }),
    req({ entityId: 'other', level: 'high', reason: 'Existing high priority' }),
  ]);
  await waitFor(() => expect(screen.getAllByTestId('attention-list-row')[0]!.dataset.root).toBe('other'));
  fake.table.rows[0]!.level = 'urgent';
  fake.table.rows[0]!.reason = 'Escalated recovery';
  fake.upsert('changed', { ...badge(1), maxLevel: 'urgent' } as never);
  await waitFor(() => {
    const [first] = screen.getAllByTestId('attention-list-row');
    expect(first!.dataset.root).toBe('changed');
    expect(first!.querySelector('.att-list__reason')!.textContent).toBe('Escalated recovery');
    expect(within(first!).getByTestId('attention-row-priority').textContent).toContain('Urgent priority');
  });
});

it('marks retained counts stale after a failed refresh and allows a visible retry without hiding the last loaded work', async () => {
  const { fake } = mount([req({ entityId: 'task', reason: 'Last loaded request' })]);
  await screen.findByTestId('attention-list-row');
  fake.attentionRequests.mockRejectedValueOnce(new Error('Refresh unavailable'));
  fake.upsert('task', badge(1));
  const stale = await screen.findByTestId('attention-list-stale');
  expect(stale.textContent).toContain('Showing the last loaded work items');
  expect(screen.getByTestId('attention-list-row').textContent).toContain('Last loaded request');
  expect(screen.getByTestId('attention-top-all-count').textContent).toBe('1?');
  expect(screen.getByTestId('attention-phone-button').getAttribute('aria-label')).toContain('refresh failed');

  fireEvent.click(within(stale).getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.queryByTestId('attention-list-stale')).toBeNull());
  expect(screen.getByTestId('attention-top-all-count').textContent).toBe('1');
  expect(screen.getByTestId('attention-list-row').textContent).toContain('Last loaded request');
});

it('uses the primary system form as both source and Open target even when its recorded session differs', async () => {
  const { onOpen } = mount([
    req({ id: 'form', entityId: 'form-1234', rootId: 'task' as EntityId, level: 'urgent', origin: 'system',
      sourceWorkSessionId: 'session-9876' as EntityId, reason: 'Answer the deployment form', actionType: 'review',
      createdAt: '2026-09-25T09:00:00.000Z' }),
    req({ entityId: 'task', sourceWorkSessionId: 'session-newest' as EntityId, reason: 'Other question' }),
  ]);
  const row = await screen.findByTestId('attention-list-row');
  expect(row.querySelector('.att-list__facts')!.textContent).toContain(`via ${shortHandle('form-1234')}`);
  expect(row.querySelector('.att-list__facts')!.textContent).not.toContain(shortHandle('session-9876'));
  fireEvent.click(within(row).getByTestId('attention-open'));
  expect(onOpen).toHaveBeenCalledWith('form-1234', expect.objectContaining({ primary: expect.objectContaining({ id: 'form' }) }));
});

it('keeps pure FYI out of action counts while preserving the explicit FYI view, phone affordance and session inventory', async () => {
  const { onOpen } = mount([
    req({ entityId: 'task-fyi', level: 'fyi', assigneeId: ME as EntityId,
      sourceWorkSessionId: 'session-fyi' as EntityId, reason: 'Build finished' }),
  ]);
  await waitFor(() => expect(screen.getByTestId('attention-top-all-count').textContent).toBe('0'));
  expect(screen.getByTestId('attention-top-mine-count').textContent).toBe('0');
  expect(screen.getByTestId('attention-top-mine').className).not.toContain('att-top__btn--glow');
  expect(screen.queryByTestId('attention-list-row')).toBeNull();
  expect(screen.getByTestId('attention-list-empty').textContent).toContain('Informational requests are available in FYI');
  expect(screen.getByTestId('attention-scope-fyi').textContent).toBe('FYI · 1');
  expect(screen.getByTestId('attention-phone-button').getAttribute('aria-label')).toBe('FYI: 1 informational work item');
  expect(screen.getByTestId('attention-phone-button').className).toContain('att-phone-btn--muted');
  expect(await screen.findByRole('button', { name: 'Attention: 1 pending request' })).toBeTruthy();
  fireEvent.click(screen.getByTestId('attention-scope-fyi'));
  const row = screen.getByTestId('attention-list-row');
  expect(row.querySelector('.att-list__reason')!.textContent).toBe('Build finished');
  fireEvent.click(within(row).getByTestId('attention-open'));
  expect(onOpen).toHaveBeenCalledWith('session-fyi', expect.objectContaining({ primary: expect.objectContaining({ reason: 'Build finished' }) }));
});

it('states and resolves the complete root scope, including FYI, and Undo restores both views', async () => {
  const { fake } = mount([
    req({ entityId: 'task', assigneeId: ME as EntityId, level: 'high', reason: 'Approve release' }),
    req({ entityId: 'task', level: 'fyi', reason: 'Build report' }),
  ]);
  const row = await screen.findByTestId('attention-list-row');
  expect(within(row).getByTestId('attention-row-priority').textContent).toBe('High priority · 1 actionable · 1 FYI');
  fireEvent.click(within(row).getByTestId('attention-resolve'));
  expect(within(row).getByTestId('attention-resolve-scope').textContent).toContain('Resolves all 2 pending requests');
  readIt();
  await act(async () => { fireEvent.click(within(row).getByTestId('attention-resolve-confirm')); });
  expect(fake.table.rows.map(r => r.status)).toEqual(['resolved', 'resolved']);
  expect(screen.queryByTestId('attention-list-row')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByTestId('attention-toast-undo')); });
  await waitFor(() => expect(screen.getByTestId('attention-top-all-count').textContent).toBe('1'));
  fireEvent.click(screen.getByTestId('attention-scope-fyi'));
  expect(screen.getByTestId('attention-list-row').querySelector('.att-list__reason')!.textContent).toBe('Build report');
});

it('Resolve shows every request it settles as it stood, and leaves what changes or comes in meanwhile', async () => {
  const { fake } = mount([
    req({ id: 'r1', entityId: 'task', reason: 'Which colour?', level: 'high' }),
    req({ id: 'r2', entityId: 'task', reason: 'Keep the old data?' }),
  ]);
  const row = within(await screen.findByTestId('attention-list-row'));
  fireEvent.click(row.getByTestId('attention-resolve'));
  const read = () => [...row.getByTestId('attention-resolve-read').children].map(item => item.textContent);
  expect(read()).toEqual(['Which colour?', 'Keep the old data?']);
  expect(row.queryByTestId('attention-resolve-late')).toBeNull();
  Object.assign(fake.table.rows[1]!, { reason: 'Delete the old data?', version: 2 });
  fake.table.rows.push(req({ id: 'r3', entityId: 'task', reason: 'Which font?' }));
  fake.upsert('task', badge(3));
  await waitFor(() => expect(row.getByTestId('attention-resolve-late').textContent).toBe('2 changed or came in since, and stay open.'));
  expect(read()).toEqual(['Which colour?', 'Keep the old data?']);
  readIt();
  await act(async () => { fireEvent.click(row.getByTestId('attention-resolve-confirm')); });
  expect(fake.table.rows.map(r => r.status)).toEqual(['resolved', 'open', 'open']);
  expect(screen.getByTestId('attention-toast').textContent).toContain('2 requests stayed open');
});

it('an answer that landed is not there again for the next question on the same item', async () => {
  const { fake } = mount([req({ id: 'r1', entityId: 'task', reason: 'Which colour?' })]);
  const note = () => screen.getByTestId('attention-resolve-note') as HTMLInputElement;
  fireEvent.click(await screen.findByTestId('attention-resolve'));
  fireEvent.change(note(), { target: { value: 'Yes, go ahead' } });
  fake.table.rows.push(req({ id: 'r2', entityId: 'task', reason: 'Drop the table?' }));
  fake.upsert('task', badge(2));
  await screen.findByTestId('attention-resolve-late');
  readIt();
  await act(async () => { fireEvent.click(screen.getByTestId('attention-resolve-confirm')); });
  expect(fake.table.rows.map(r => r.status)).toEqual(['resolved', 'open']);
  readIt();
  await act(async () => { fireEvent.click(await screen.findByTestId('attention-resolve')); });
  expect(screen.getByTestId('attention-resolve-read').textContent).toBe('Drop the table?');
  expect(note().value).toBe('');
});

it('Resolve settles nothing before what it settles was read: pressed twice it only opens', async () => {
  const { fake } = mount([req({ entityId: 'task', reason: 'Which colour?' })]);
  await screen.findByTestId('attention-list-row');
  readIt();
  fireEvent.click(screen.getByTestId('attention-resolve'));
  const send = () => act(async () => { fireEvent.submit(screen.getByTestId('attention-resolve-note').closest('form')!); });
  await send();
  expect(fake.resolveAttention).not.toHaveBeenCalled();
  expect(screen.getByTestId('attention-resolve-read').textContent).toBe('Which colour?');
  readIt();
  await send();
  expect(fake.table.rows.map(r => r.status)).toEqual(['resolved']);
});

it.each<[string, (fake: ReturnType<typeof fakeSeam>) => void, string]>([
  ['refused', (fake) => fake.resolveAttention.mockRejectedValueOnce(Object.assign(new Error('not allowed'), { code: 'forbidden' })), 'Which colour?'],
  ['lost on the way', (fake) => fake.resolveAttention.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'upstream_unavailable' })), 'Which colour?'],
  ['too late, the question says something else', (fake) => { Object.assign(fake.table.rows[0]!, { reason: 'Which font?', version: 2 }); }, 'Which font?'],
])('what was written in the bell is there again when it was %s', async (_how, goesWrong, asks) => {
  const { fake } = mount([req({ entityId: 'task', reason: 'Which colour?' })]);
  fireEvent.click(await screen.findByTestId('attention-resolve'));
  const note = () => screen.getByTestId('attention-resolve-note') as HTMLInputElement;
  fireEvent.change(note(), { target: { value: 'a long and careful answer' } });
  readIt();
  goesWrong(fake);
  await act(async () => { fireEvent.click(screen.getByTestId('attention-resolve-confirm')); });
  await waitFor(() => expect(screen.getByTestId('attention-list-row').textContent).toContain(asks));
  readIt();
  fireEvent.click(screen.getByTestId('attention-resolve'));
  expect(note().value).toBe('a long and careful answer');
  expect(screen.getByTestId('attention-resolve-read').textContent).toBe(asks);
});

it('a row that was seen is quieter and stays readable: only its title, priority and reason are dimmed, never the row', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'attention-v2.css'), 'utf8');
  const seen = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, selector]) => selector!.includes('.att-list__row--seen')).map(([, selector, body]) => [selector!.split('\n').at(-1)!.trim(), body!.trim()]);
  expect(seen).toEqual([['.att-list__row--seen :is(.att-list__name, .att-list__priority, .att-list__reason)', 'opacity: 0.7;']]);
});
