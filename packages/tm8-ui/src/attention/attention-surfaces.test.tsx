// @vitest-environment jsdom
/** WHAT WAITS, MET OUTSIDE ITS PAGE: the mark on a thing, the words and the number in a bar, and the list of doors behind them. One order, one number, and never an all-clear that nobody confirmed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { ME as READER, NOW as MORNING, back, board, cutOff, record, session, workPort } from '../agents-board/work-board.testkit';
import { retiredWordsIn } from '../domain/words';
import { MobileSurfaceProvider } from '../mobile';
import type { NavView } from '../routes';
import { AttentionProvider } from './attention-store';
import { AttentionChipView, EntityAttentionChip, chipLabel, chipText } from './AttentionChipView';
import { AttentionList } from './AttentionList';
import { AttentionHeaderButton, AttentionSheet } from './AttentionSheet';
import { AttentionTopSegment } from './AttentionTopSegment';
import { AttentionUndoToast } from './AttentionUndoToast';
import { chipFromRows } from './attention-selectors';
import { ME, SPACE, badge, fakeSeam, nextId, req, summary } from './fake-attention-seam.test-support';

const NOW = Date.parse('2026-09-26T13:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const mine = (over: Partial<AttentionRequest> & { entityId: string }) => req({ assigneeId: ME as EntityId, ...over });
interface Shown { onOpen?: ReturnType<typeof vi.fn>; onOpenView?: (view: NavView) => void; configure?(fake: ReturnType<typeof fakeSeam>): void; phone?: boolean }
async function mount(rows: AttentionRequest[], { onOpen = vi.fn(), onOpenView, configure, phone }: Shown = {}) {
  const fake = fakeSeam(rows, { v2: true });
  configure?.(fake);
  const tree = (
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0} newId={nextId}>
      <AttentionTopSegment onOpenEntity={onOpen} {...(onOpenView ? { onOpenView } : {})} pageHref="#/needs-you" />
      <AttentionHeaderButton expanded={false} onOpen={() => {}} />
      <div data-testid="tile-task-1"><EntityAttentionChip entity={summary('task-1', badge(2))} /></div>
      <div data-testid="tile-sess-1"><EntityAttentionChip entity={summary('sess-1', null)} /></div>
      <AttentionUndoToast />
    </AttentionProvider>
  );
  const view = render(phone ? <MobileSurfaceProvider sheetHost={document.body}>{tree}</MobileSurfaceProvider> : tree);
  await act(async () => {});
  return { fake, onOpen, view };
}
const seat = () => screen.getByTestId('attention-top');
const number = () => screen.queryByTestId('attention-top-count')?.textContent ?? null;
const openList = () => { if (!screen.queryByTestId('attention-top-popover')) fireEvent.click(seat()); return within(screen.getByTestId('attention-top-popover')); };
const rows = () => screen.queryAllByTestId('attention-list-row');
const listed = () => rows().map((row) => row.dataset.root);
const door = (root: string) => within(rows().find((row) => row.dataset.root === root)!).getByTestId('attention-open');

describe('the mark on a thing', () => {
  it('is a word and how long, with the question behind it. Points are nobody’s business', () => {
    const chip = chipFromRows([
      req({ entityId: 't', level: 'high', points: 70, reason: 'Which policy?', createdAt: '2026-09-26T10:00:00.000Z' }), req({ entityId: 't', points: 40, reason: 'Which colour?', createdAt: '2026-09-26T12:00:00.000Z' }),
    ])!;
    expect(chipText(chip, NOW)).toBe('2 ask, 3 h');
    expect(chipLabel(chip, NOW)).toBe('2 questions wait, for 3 h. Which colour?');
    const one = chipFromRows([req({ entityId: 't', level: 'urgent', createdAt: '2026-09-26T12:59:50.000Z', reason: 'Restart it?' })])!;
    expect([chipText(one, NOW), chipLabel(one, NOW)]).toEqual(['Asks, just now', '1 question waits, urgent, just now. Restart it?']);
    const told = chipFromRows([req({ entityId: 't', level: 'fyi', createdAt: '2026-09-26T12:00:00.000Z', reason: 'It is built' })])!;
    expect([chipText(told, NOW), chipLabel(told, NOW)]).toEqual(['Tells you, 1 h', 'Something to know, for 1 h. It is built']);
  });

  it('is only the dot where there is no room, with a number for several', () => {
    const [one, two] = [chipFromRows([req({ entityId: 't' })])!, chipFromRows([req({ entityId: 't' }), req({ entityId: 't' })])!];
    const { rerender } = render(<AttentionChipView chip={one} compact now={NOW} />);
    expect(screen.getByTestId('attention-chip').textContent).toBe('');
    rerender(<AttentionChipView chip={two} compact now={NOW} />);
    expect(screen.getByTestId('attention-chip').textContent).toBe('2');
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('2 questions wait');
  });

  it('is nothing without somebody who knows', () => {
    render(<EntityAttentionChip entity={summary('task-1', badge(1))} />);
    expect(screen.queryByTestId('attention-chip')).toBeNull();
  });

  it('stands on the thing that is asked about and on the agent that asks, until it is answered', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'sess-1', rootId: 'task-1' as EntityId, sourceWorkSessionId: 'sess-1' as EntityId })]);
    for (const tile of ['tile-task-1', 'tile-sess-1']) expect(within(screen.getByTestId(tile)).queryByTestId('attention-chip')).not.toBeNull();
    fake.table.rows[0]!.status = 'resolved';
    fake.upsert('task-1', null);
    await waitFor(() => expect(within(screen.getByTestId('tile-sess-1')).queryByTestId('attention-chip')).toBeNull());
    expect(within(screen.getByTestId('tile-task-1')).queryByTestId('attention-chip')).toBeNull();
  });
});

describe('the words and the number in a bar', () => {
  it('count what waits for the reader, and nothing that waits for others or only informs', async () => {
    await mount([mine({ entityId: 'a' }), mine({ entityId: 'b' }), req({ entityId: 'c' }), mine({ entityId: 'd', level: 'fyi' })]);
    expect([number(), seat().getAttribute('aria-label')]).toEqual(['2', '2 things wait for you']);
  });

  it('with nothing for the reader there is no number', async () => {
    await mount([]);
    expect([number(), seat().getAttribute('aria-label')]).toEqual([null, 'Nothing is waiting for you.']);
    expect(openList().getByTestId('attention-list-empty').textContent).toBe('Nothing is waiting for you.');
    expect(screen.queryByTestId('attention-phone-button')).toBeNull();
  });

  it('what could not be read is no all-clear', async () => {
    await mount([], { configure: (fake) => fake.attentionRequests.mockRejectedValue(new Error('forbidden')) });
    expect([number(), seat().getAttribute('aria-label')]).toEqual([null, 'Needs you: it could not be loaded']);
    expect(openList().getByTestId('attention-list-error').textContent).toContain('Something may be waiting all the same.');
    expect(screen.queryByTestId('attention-list-empty')).toBeNull();
  });

  it('has no retired word, and no word of the machine', async () => {
    const { view } = await mount([mine({ entityId: 'a', sourceWorkSessionId: 's' as EntityId, reason: 'Which colour?' }), req({ entityId: 'b', level: 'fyi' }), req({ entityId: 'c' })]);
    openList();
    expect(retiredWordsIn(view.container.textContent!)).toEqual([]);
    expect(view.container.textContent).not.toMatch(/personal|team|FYI|points|resolve/i);
  });
});

describe('the list is a list of doors', () => {
  it('stands in the order of the page, most urgent first, with the question; and under it what waits for others', async () => {
    await mount([mine({ entityId: 'normal', points: 500, reason: 'Which colour?' }), mine({ entityId: 'urgent', level: 'urgent', reason: 'Restart it?', createdAt: '2026-09-26T10:00:00.000Z' }), req({ entityId: 'open', reason: 'Who paints it?' })]);
    const pop = openList();
    expect(listed()).toEqual(['urgent', 'normal', 'open']);
    expect(door('urgent').textContent).toBe('Title urgentAsks Restart it?3 h ago');
    expect(within(pop.getByRole('list', { name: 'For others, or for anyone here' })).getAllByRole('button')).toHaveLength(1);
    // Nothing is answered here: an answer needs the whole question.
    expect(pop.queryByRole('textbox')).toBeNull();
    expect(pop.getByRole('link', { name: 'Open Needs you' }).getAttribute('href')).toBe('#/needs-you');
  });

  it('a press leads to where it is asked: the agent that asks, or the thing that tm8 speaks of', async () => {
    const { onOpen, fake } = await mount([
      mine({ entityId: 'task-2', sourceWorkSessionId: 'sess-9' as EntityId, reason: 'Pick one' }),
      mine({ entityId: 'form-1', rootId: 'task-3' as EntityId, origin: 'system', signal: 'form', sourceWorkSessionId: 'sess-8' as EntityId, reason: 'Answer the form' }),
    ]);
    openList();
    fireEvent.click(door('task-2'));
    expect(onOpen).toHaveBeenLastCalledWith('sess-9');
    expect(screen.queryByTestId('attention-top-popover')).toBeNull();
    expect(fake.v2.markSeen).toHaveBeenCalledWith('task-2', expect.anything());
    openList();
    fireEvent.click(door('task-3'));
    expect(onOpen).toHaveBeenLastCalledWith('form-1');
  });

  it('in an app that can show it, to where it is answered: a question on Needs you, at its item, and what tm8 asks on its own screen', async () => {
    const onOpenView = vi.fn();
    const { onOpen } = await mount([
      mine({ entityId: 'doc-2', rootId: 'task-2' as EntityId, sourceWorkSessionId: 'sess-9' as EntityId }), mine({ entityId: 'link-1', origin: 'system', signal: 'space_link' }),
      mine({ entityId: 'craft-1', origin: 'system', signal: 'craft_approval', actionType: 'approve' }), mine({ entityId: 'pr-1', origin: 'system', signal: 'merge', actionType: 'approve' }),
    ], { onOpenView });
    for (const [root, view] of [['task-2', { view: 'needsYou', rootId: 'task-2' }], ['link-1', { view: 'settings', section: 'space-links' }], ['craft-1', { view: 'craft', craftId: 'craft-1' }]] as const) {
      openList();
      fireEvent.click(door(root));
      expect(onOpenView).toHaveBeenLastCalledWith(view);
    }
    expect(onOpen).not.toHaveBeenCalled();
    openList();
    fireEvent.click(door('pr-1'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('pr-1');
  });

  it('an agent that waits without a question is in it, and leads to its item as well', async () => {
    vi.setSystemTime(MORNING);
    const onOpenView = vi.fn();
    const broken = session(1, cutOff);
    const fake = fakeSeam([], { v2: true });
    Object.assign(fake.seam.commands, { workBoard: workPort({ board: async () => board([broken]), more: async () => [record(broken)] }) });
    render(<AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={READER.id} delayMs={0}><AttentionTopSegment onOpenEntity={() => {}} onOpenView={onOpenView} /></AttentionProvider>);
    await waitFor(() => expect(number()).toBe('1'));
    openList();
    expect(door(broken.id).textContent).toBe('Work 1Crashed 30 min ago');
    fireEvent.click(door(broken.id));
    expect(onOpenView).toHaveBeenCalledWith({ view: 'needsYou', rootId: broken.id });
    expect(back(30)).toBe(broken.endedAt);
  });
});

describe('on a phone', () => {
  it('the button in the head has the number, is as large as a thumb needs, and is not there when nothing waits', async () => {
    const { fake } = await mount([mine({ entityId: 'a' }), req({ entityId: 'b' })], { phone: true });
    const button = screen.getByTestId('attention-phone-button');
    expect([button.textContent, button.getAttribute('aria-label')]).toEqual(['1', '1 thing waits for you']);
    fake.table.rows[0]!.status = 'resolved';
    fake.upsert('a', null);
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('1 thing waits for others, or for anyone here'));
    fake.table.rows[1]!.status = 'resolved';
    fake.upsert('b', null);
    await waitFor(() => expect(screen.queryByTestId('attention-phone-button')).toBeNull());
  });

  it('its sheet has the same list, and opens the page', async () => {
    const [onOpenView, onOpenPage, onOpenEntity] = [vi.fn(), vi.fn(), vi.fn()];
    const fake = fakeSeam([mine({ entityId: 'task-1', level: 'high' }), mine({ entityId: 'pr-1', origin: 'system', signal: 'merge' })]);
    render(
      <MobileSurfaceProvider sheetHost={document.body}>
        <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0}><AttentionSheet onDismiss={() => {}} onOpenEntity={onOpenEntity} onOpenView={onOpenView} onOpenPage={onOpenPage} /></AttentionProvider>
      </MobileSurfaceProvider>,
    );
    await waitFor(() => expect(listed()).toEqual(['task-1', 'pr-1']));
    fireEvent.click(door('task-1'));
    expect(onOpenView).toHaveBeenCalledWith({ view: 'needsYou', rootId: 'task-1' });
    fireEvent.click(door('pr-1'));
    expect(onOpenEntity).toHaveBeenCalledWith('pr-1', 'task');
    fireEvent.click(screen.getByRole('button', { name: 'Open Needs you' }));
    expect(onOpenPage).toHaveBeenCalled();
  });
});

describe('the list is whole, or says that it is not', () => {
  const list = async (configure: (fake: ReturnType<typeof fakeSeam>) => void, initial: AttentionRequest[] = []) => {
    const fake = fakeSeam(initial);
    configure(fake);
    const view = render(<AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0}><AttentionList onOpen={() => {}} /></AttentionProvider>);
    await act(async () => {});
    return { fake, view };
  };

  it('finds what is urgent after a first page that only informs', async () => {
    const { fake } = await list((it) => it.attentionRequests.mockImplementation(async (input) => {
      if (input.status !== 'open') return { items: [], nextCursor: null };
      return input.cursor ? { items: [mine({ entityId: 'urgent-later', level: 'urgent' })], nextCursor: null } : { items: [req({ entityId: 'told', level: 'fyi' })], nextCursor: 'next-page' as never };
    }));
    await waitFor(() => expect(listed()).toEqual(['urgent-later']));
    expect(fake.attentionRequests).toHaveBeenCalledWith(expect.objectContaining({ status: 'open', cursor: 'next-page', limit: 100 }));
  });

  it('a later page that fails makes it no list', async () => {
    await list((it) => it.attentionRequests.mockImplementation(async (input) => {
      if (input.status !== 'open') return { items: [], nextCursor: null };
      if (input.cursor) throw new Error('Later page unavailable');
      return { items: [mine({ entityId: 'first-page' })], nextCursor: 'next-page' as never };
    }));
    expect(await screen.findByTestId('attention-list-error')).toBeTruthy();
    expect([listed(), screen.queryByTestId('attention-list-empty')]).toEqual([[], null]);
  });

  it('a server that repeats itself does not hang it, and is no all-clear', async () => {
    const { fake } = await list((it) => it.attentionRequests.mockImplementation(async (input) => (input.status === 'open' ? { items: [], nextCursor: 'repeat' as never } : { items: [], nextCursor: null })));
    expect(await screen.findByTestId('attention-list-error')).toBeTruthy();
    expect(fake.attentionRequests.mock.calls.filter(([input]) => input.status === 'open')).toHaveLength(2);
  });

  it('asks for no further page once it is closed', async () => {
    let answer!: (page: { items: AttentionRequest[]; nextCursor: null }) => void;
    const pending = new Promise<{ items: AttentionRequest[]; nextCursor: null }>((resolve) => { answer = resolve; });
    const { fake, view } = await list((it) => it.attentionRequests.mockImplementation(async (input) => (input.status === 'open' ? pending : { items: [], nextCursor: null })));
    view.unmount();
    await act(async () => { answer({ items: [req({ entityId: 'old' })], nextCursor: 'old-page' as never }); await pending; });
    expect(fake.attentionRequests.mock.calls.some(([input]) => input.cursor != null)).toBe(false);
  });

  it('a question that becomes urgent goes to the top with its new words', async () => {
    const { fake } = await list(() => {}, [mine({ entityId: 'changed', reason: 'Routine review' }), mine({ entityId: 'other', level: 'high' })]);
    await waitFor(() => expect(listed()).toEqual(['other', 'changed']));
    Object.assign(fake.table.rows[0]!, { level: 'urgent', reason: 'Escalated recovery', version: 2 });
    fake.upsert('changed', { ...badge(1), maxLevel: 'urgent' } as never);
    await waitFor(() => expect(listed()).toEqual(['changed', 'other']));
    expect(door('changed').textContent).toContain('Escalated recovery');
  });

  it('an answer that is old stays, says so, and is asked for again on a press', async () => {
    const { fake } = await list(() => {}, [mine({ entityId: 'task', reason: 'Which colour?' })]);
    await waitFor(() => expect(listed()).toEqual(['task']));
    fake.attentionRequests.mockRejectedValueOnce(new Error('unavailable'));
    fake.upsert('task', badge(1));
    const old = await screen.findByTestId('attention-list-stale');
    expect(old.textContent).toContain('This is what waited when tm8 last looked.');
    expect(door('task').textContent).toContain('Which colour?');
    await act(async () => { fireEvent.click(within(old).getByRole('button', { name: 'Try again' })); });
    await waitFor(() => expect(screen.queryByTestId('attention-list-stale')).toBeNull());
  });
});
