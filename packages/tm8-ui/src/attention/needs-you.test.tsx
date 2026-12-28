// @vitest-environment jsdom
/** NEEDS YOU, the page: what waits, worked off in one column, each request with the real way to answer it where it stands. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { retiredWordsIn } from '../domain/words';
import { MobileSurfaceProvider } from '../mobile';
import { AttentionProvider } from './attention-store';
import { AttentionTopSegment } from './AttentionTopSegment';
import { AttentionUndoToast } from './AttentionUndoToast';
import { NeedsYouPage } from './NeedsYouPage';
import { useNeedsYou } from './needs-you-store';
import { badge, fakeSeam, ME, nextId, req, SPACE } from './fake-attention-seam.test-support';
import { READ_MS } from './use-read';

/* Only the clock stands still: words need a second before an answer is for them. */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T10:00:00Z') }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const readIt = () => vi.setSystemTime(Date.now() + READ_MS);

const mine = (over: Partial<AttentionRequest> & { entityId: string }) => req({ assigneeId: ME as EntityId, createdAt: '2026-12-23T09:00:00Z', ...over });

interface Options { kinds?: Record<string, string>; rootId?: string; phone?: boolean; configure?(fake: ReturnType<typeof fakeSeam>): void }
let count = -1;
function Bar() { const { count: n, ready } = useNeedsYou(); count = ready ? n : -1; return null; }

async function mount(rows: AttentionRequest[], { kinds = {}, rootId, phone, configure }: Options = {}) {
  const fake = fakeSeam(rows, { v2: true });
  vi.mocked(fake.seam.entity).mockImplementation(async (id) => ({ title: `Title ${id}`, state: { kind: kinds[id] ?? 'task' } }) as never);
  configure?.(fake);
  const doors = { openEntity: vi.fn(), openView: vi.fn(), memberName: (id: string) => (id === 'mira' ? 'Mira' : null) };
  const onPick = vi.fn();
  function Host() {
    const [open, setOpen] = useState((rootId ?? null) as EntityId | null);
    const pick = useCallback((next: EntityId | null, how?: { replace: boolean }) => { onPick(next, how); setOpen(next); }, []);
    return <NeedsYouPage rootId={open} onPick={pick} doors={doors} />;
  }
  const tree = (
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0} newId={nextId}>
      <Bar /><Host /><AttentionTopSegment onOpenEntity={() => {}} /><AttentionUndoToast />
    </AttentionProvider>
  );
  const view = render(phone ? <MobileSurfaceProvider sheetHost={document.body}>{tree}</MobileSurfaceProvider> : tree);
  await waitFor(() => expect(screen.queryByText('Loading what waits for you')).toBeNull());
  await act(async () => {});
  return { fake, doors, onPick, ...view };
}

const cards = () => screen.queryAllByTestId('needs-you-request');
const asked = () => cards().map((card) => within(card).getByRole('heading').textContent);
const card = (question: string) => within(cards().find((one) => within(one).queryByRole('heading', { name: question }))!);
const buttons = (of: ReturnType<typeof within>) => of.getAllByRole('button').filter((button) => button.classList.contains('ny-btn')).map((button) => button.textContent);
const press = async (of: ReturnType<typeof within>, name: string) => { await act(async () => { fireEvent.click(of.getByRole('button', { name })); }); };
const headline = () => screen.getByRole('heading', { level: 1 }).textContent;
/** Every item in the list, from top to bottom, the open one too. */
const listed = () => screen.queryAllByTestId('needs-you-item').map((item) => item.dataset.id);
const opened = () => screen.queryAllByTestId('needs-you-item').filter((item) => item.dataset.open).map((item) => item.dataset.id);
/** The line of an item. A press opens it, or closes it. */
const line = (id: string) => screen.getAllByTestId('needs-you-item').find((item) => item.dataset.id === id)!.querySelector<HTMLElement>('.kit-row__in')!;
const go = async (id: string) => { await act(async () => { fireEvent.click(line(id)); }); };
const changeWords = async (fake: ReturnType<typeof fakeSeam>, id: string, reason: string) => {
  const row = fake.table.rows.find((one) => one.id === id)!;
  Object.assign(row, { reason, version: row.version + 1 });
  fake.upsert(row.entityId, badge(1));
  await act(async () => {});
};

const NOTE = 'Write a note';
const AWAY = 'Put it away';
const CLOSE = 'Close without an answer';

describe('each kind of request leads to where it is answered', () => {
  const craft = { view: 'craft', craftId: 'x' };
  const links = { view: 'settings', section: 'space-links' };
  it.each<[signal: string, kind: string, door: string, view: object | null, more: string[]]>([
    ['merge', 'pull_request', 'Open the pull request', null, [NOTE, AWAY]],
    ['craft_approval', 'craft', 'Go to the approval', craft, []],
    ['form', 'form', 'Answer the form', null, [NOTE, AWAY]],
    ['conflict', 'worktree', 'Open the project copy', null, [NOTE, AWAY]],
    ['depends_on', 'task', 'Open the task', null, [AWAY]],
    ['tracking_stale', 'pull_request', 'Open the pull request', null, [AWAY]],
    ['loop.approval', 'loop', 'Open the loop', null, [NOTE, AWAY]],
    ['loop.owner_left', 'loop', 'Open the loop', null, [AWAY]],
    ['space_link', 'space_link', 'Open Space links', links, [AWAY]],
    ['bridge.handover', 'bridge', 'Open the bridge', null, []],
    ['bridge_memory_proposal', 'bridge', 'Open the bridge', null, []],
    ['bridge.runtime_down', 'bridge', 'Open the bridge', null, [AWAY]],
    ['something.newer', 'task', 'Open the task', null, [AWAY]],
    ['server.data_disk', 'member', 'Look at the server', { view: 'observe', page: 'server' }, [AWAY]],
    ['server.nightly_copy', 'member', 'Look at the alerts', { view: 'observe', page: 'alerts' }, [AWAY]],
  ])('%s', async (signal, kind, door, view, more) => {
    const { doors } = await mount([mine({ entityId: 'x', origin: 'system', signal, reason: 'It waits' })], { kinds: { x: kind } });
    const it = card('It waits');
    expect(buttons(it)).toEqual([door, ...more]);
    expect(it.queryByRole('textbox')).toBeNull();
    await press(it, door);
    if (view) expect(doors.openView).toHaveBeenCalledWith(view);
    else expect(doors.openEntity).toHaveBeenCalledWith('x', kind);
  });

  it('what tm8 says about its own server counts as any other, is not about the person it is pinned on, and is put away without a note or an Undo', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: ME, origin: 'system', signal: 'server.data_disk', level: 'urgent', reason: 'Nearly full' })], { kinds: { [ME]: 'member' } });
    expect([headline(), count]).toEqual(['1 thing waits for you', 1]);
    expect(line(ME).textContent).toContain('This server');
    readIt();
    await press(card('Nearly full'), AWAY);
    expect(fake.resolveAttention).toHaveBeenCalledWith(ME, expect.objectContaining({ requests: [{ id: 'r1', version: 1 }] }));
    expect([headline(), count]).toEqual(['Nothing is waiting for you.', 0]);
    expect(screen.queryByTestId('attention-toast')).toBeNull();
  });

  it('a question of an agent is answered here, and says who asks, where, since when, and where the answer goes', async () => {
    const { doors, container } = await mount([mine({ entityId: 'x', reason: 'Which colour?', level: 'high', sourceWorkSessionId: 's' as EntityId })], { kinds: { s: 'work_session' } });
    const it = card('Which colour?');
    expect(buttons(it)).toEqual(['Send the answer', CLOSE]);
    expect(line('x').textContent).toBe('AWhich colour?Agent · Title x · 1 h · High priority');
    expect(cards()[0]!.textContent).toContain('Agent asks in the agent Title s');
    expect(it.getByText('Your answer goes to the agent that asked.')).toBeTruthy();
    fireEvent.click(it.getByRole('button', { name: 'Title s' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith('s', 'work_session');
    fireEvent.click(it.getByRole('button', { name: 'Open the task' }));
    expect(doors.openEntity).toHaveBeenLastCalledWith('x', 'task');
    expect(retiredWordsIn(container.querySelector('.ny-page')!.textContent!)).toEqual([]);
  });

  it('does not promise an answer to an agent that has ended, and asks for none to what only informs', async () => {
    await mount([
      mine({ entityId: 'x', reason: 'Which colour?', sourceWorkSessionId: 's' as EntityId, sourceSessionLive: false }),
      mine({ entityId: 'x', reason: 'Build finished', level: 'fyi' }),
    ], { kinds: { s: 'chat' } });
    expect(card('Which colour?').getByText('Your answer is posted on this task, because the chat that asked has ended.')).toBeTruthy();
    expect(card('Build finished').getByText('Nothing waits on this.')).toBeTruthy();
    expect(buttons(card('Build finished'))).toEqual([AWAY, NOTE]);
  });

  it('a proposed memory: whoever may not decide it is told so, and puts it away for themselves', async () => {
    const proposal = (over: Partial<AttentionRequest>) => mine({ entityId: 'x', origin: 'system', signal: 'bridge_memory_proposal', ...over });
    const { fake } = await mount([proposal({ id: 'a', reason: 'Remember this?', staysOpen: true }), proposal({ id: 'b', reason: 'And this?', staysOpen: false })], { kinds: { x: 'bridge' } });
    expect(buttons(card('Remember this?'))).toEqual(['Open the bridge']);
    expect(card('Remember this?').getByText('You accept or drop it there.')).toBeTruthy();
    const other = card('And this?');
    expect(other.getByText('A member of the group decides it there. If you put it away, it is gone for you alone.')).toBeTruthy();
    expect(buttons(other)).toEqual(['Open the bridge', AWAY]);
    readIt();
    await press(other, AWAY);
    expect(fake.resolveAttention).toHaveBeenCalledWith('x', expect.objectContaining({ requests: [{ id: 'b', version: 1 }] }));
  });

  it('a member who asks for a connector is answered where it is approved, and a note approves nothing', async () => {
    const { doors } = await mount([mine({ entityId: 'x', origin: 'human', actionType: 'approve', reason: 'Connector requested: Figma' })], { kinds: { x: 'mcp_server' } });
    const it = card('Connector requested: Figma');
    expect(it.getByText('An admin of this space approves it there. A note is posted on this connector. It does nothing else.')).toBeTruthy();
    expect(buttons(it)).toEqual(['Open the connector', NOTE, AWAY]);
    expect(it.queryByRole('textbox')).toBeNull();
    await press(it, 'Open the connector');
    expect(doors.openEntity).toHaveBeenCalledWith('x', 'mcp_server');
  });

  it('what a loop wants to change is named by id in the request, and by name here, with the way there', async () => {
    const task = '01a2a04a-621b-72bd-85ec-cfa43c398f67';
    const reason = (id: string) => `The loop "Morning" asks to run entities.delete: entities.delete ${id}`;
    const { doors } = await mount([
      mine({ id: 'a', entityId: 'l', origin: 'system', signal: 'loop.approval', reason: reason(task), sourceWorkSessionId: 's' as EntityId }),
      mine({ id: 'b', entityId: 'l', reason: `What is ${task}?` }),
    ], { kinds: { l: 'loop', s: 'work_session' } });
    const loop = card(reason(task));
    expect(cards()[0]!.textContent).toContain('Asked by the agent Title s');
    expect(cards()[0]!.textContent).toContain(`About the task Title ${task}`);
    fireEvent.click(loop.getByRole('button', { name: `Title ${task}` }));
    expect(doors.openEntity).toHaveBeenLastCalledWith(task, 'task');
    // An agent's own words are shown as they are.
    expect(card(`What is ${task}?`).queryByText(/^About the/)).toBeNull();
  });

  it('leaves out the command that tm8 adds for the command line, and nothing of what an agent says', async () => {
    const offer = 'Olive offers you the bridge to "Friends: tm8 bridge x": it would move onto your number. Accept in tm8: tm8 bridge handover accept 01a2 (or decline 01a2)';
    await mount([mine({ id: 'a', entityId: 'x', origin: 'system', signal: 'bridge.handover', reason: offer }), mine({ id: 'b', entityId: 'x', reason: 'Shall I run: tm8 loop enable 01a2' })], { kinds: { x: 'bridge' } });
    expect(asked()).toEqual(['Olive offers you the bridge to "Friends: tm8 bridge x": it would move onto your number. Accept in tm8.', 'Shall I run: tm8 loop enable 01a2']);
  });

  it('on a phone it says what a phone cannot do yet', async () => {
    const { doors } = await mount([
      mine({ entityId: 'pr', origin: 'system', signal: 'merge', reason: 'Merge it?', level: 'high' }),
      mine({ entityId: 'c', origin: 'system', signal: 'craft_approval', reason: 'Approve it' }),
    ], { kinds: { pr: 'pull_request', c: 'craft' }, phone: true });
    expect(cards()[0]!.textContent).toContain('You merge it on a computer');
    await go('c');
    expect(cards()[0]!.textContent).not.toContain('on a computer');
    await press(card('Approve it'), 'Go to the approval');
    expect(doors.openView).toHaveBeenCalledWith({ view: 'craft', craftId: 'c' });
  });
});

describe('an answer', () => {
  const write = (question: string, text: string) => fireEvent.change(card(question).getByRole('textbox'), { target: { value: text } });

  it('is sent for the words that were read, and the next item opens where it stands, with the keyboard', async () => {
    const { fake, onPick } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', level: 'high' }), mine({ id: 'r2', entityId: 'b', reason: 'Which font?' })]);
    expect(headline()).toBe('2 things wait for you');
    readIt();
    write('Which colour?', ' blue ');
    await press(card('Which colour?'), 'Send the answer');
    expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'blue', requests: [{ id: 'r1', version: 1 }] }));
    expect(asked()).toEqual(['Which font?']);
    expect(document.activeElement).toBe(cards()[0]);
    expect(onPick).toHaveBeenLastCalledWith('b', { replace: true });
    expect([headline(), count]).toEqual(['1 thing waits for you', 1]);
    expect(screen.getByTestId('attention-toast').textContent).toContain('Undo');
  });

  /* Focus alone brought the field to the upper edge of the page, and the question stood above it, out of sight. */
  it('whatever opens an item, the item is brought into sight, and last of all its question', async () => {
    const shown: string[] = [];
    const into = vi.fn(function (this: Element) { shown.push(`${this.closest<HTMLElement>('[data-testid="needs-you-item"]')!.dataset.id} ${this.classList.contains('kit-row') ? 'question' : 'item'}`); });
    Element.prototype.scrollIntoView = into as never;
    try {
      await mount([mine({ entityId: 'task-1', reason: 'First?' }), mine({ entityId: 'task-2', reason: 'Second?', createdAt: '2026-12-23T09:10:00Z' }), mine({ entityId: 'task-3', reason: 'Third?', createdAt: '2026-12-23T09:20:00Z' })]);
      const [first, second, third] = listed();
      shown.length = 0;
      readIt();
      await press(card(asked()[0]!), 'Close without an answer');
      expect([opened(), [...new Set(shown)], shown.at(-1)]).toEqual([[second], [`${second} item`, `${second} question`], `${second} question`]);
      shown.length = 0;
      fireEvent.click(line(third!));
      expect(shown).toEqual([`${third} item`, `${third} question`]);
      expect(first).not.toBe(second);
      expect(into.mock.calls.every(([how]) => (how as unknown as ScrollIntoViewOptions).block === 'nearest')).toBe(true);
    } finally { delete (Element.prototype as Partial<Element>).scrollIntoView; }
  });

  it('the next one is the one that stood under it, and after the last one the first that is left', async () => {
    await mount([mine({ entityId: 'a', reason: 'One?', level: 'urgent' }), mine({ entityId: 'b', reason: 'Two?', level: 'high' }), mine({ entityId: 'c', reason: 'Three?' })]);
    await go('b');
    readIt();
    await press(card('Two?'), CLOSE);
    expect(opened()).toEqual(['c']);
    readIt();
    await press(card('Three?'), CLOSE);
    expect(opened()).toEqual(['a']);
  });

  it('settles one request; the other one on the item stays, and it is next', async () => {
    const { fake, onPick } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', points: 50 }), mine({ id: 'r2', entityId: 'a', reason: 'Which font?' })]);
    expect(asked()).toEqual(['Which colour?', 'Which font?']);
    readIt();
    await press(card('Which colour?'), CLOSE);
    expect(fake.table.rows.map((row) => row.status)).toEqual(['resolved', 'open']);
    expect(asked()).toEqual(['Which font?']);
    expect(document.activeElement).toBe(cards()[0]);
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('is not needed for each of several: one press closes all of an item, but for the one that somebody has begun to answer', async () => {
    const some = ['a', 'b', 'c'].map((id) => mine({ id, entityId: 'task-1', reason: `Question ${id}` }));
    const { fake } = await mount([...some, req({ id: 'noor', entityId: 'task-1', reason: 'For somebody else', assigneeId: 'mira' as EntityId }), mine({ id: 'next', entityId: 'task-2', reason: 'The next one', createdAt: '2026-12-23T09:30:00Z' })]);
    expect(opened()).toEqual(['task-1']);
    const all = () => screen.queryByRole('button', { name: /^Close all/ });
    expect(all()!.textContent).toBe('Close all 3 without an answer');
    fireEvent.change(card('Question b').getByRole('textbox'), { target: { value: 'Not yet' } });
    expect(all()!.textContent).toBe('Close all 2 without an answer');
    // Not in the moment in which its number has just changed under the finger.
    await act(async () => { fireEvent.click(all()!); });
    expect(fake.resolveAttention).not.toHaveBeenCalled();
    readIt();
    await act(async () => { fireEvent.click(all()!); });
    expect(asked()).toEqual(['Question b', 'For somebody else']);
    expect(all()).toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId('attention-toast-undo')); });
    expect(asked()).toHaveLength(4);
  });

  it('goes on with what waits for the person, not with what the same item asks of others', async () => {
    const { onPick } = await mount([mine({ entityId: 'a', reason: 'Which colour?', level: 'high' }), req({ entityId: 'a', reason: 'Who paints it?' }), mine({ entityId: 'b', reason: 'Which font?' })]);
    expect(asked()).toEqual(['Which colour?', 'Who paints it?']);
    readIt();
    await press(card('Which colour?'), CLOSE);
    expect(asked()).toEqual(['Which font?']);
    expect(onPick).toHaveBeenLastCalledWith('b', { replace: true });
    expect(listed()).toEqual(['b']);
  });

  it('that arrives after the person went on to something else does not take them away', async () => {
    let arrive!: () => void;
    const gate = new Promise<void>((resolve) => { arrive = resolve; });
    const { fake, onPick } = await mount([mine({ entityId: 'a', reason: 'Which colour?', level: 'urgent' }), mine({ entityId: 'b', reason: 'Which font?', level: 'high' }), mine({ entityId: 'c', reason: 'Which size?' })]);
    const settle = fake.resolveAttention.getMockImplementation()!;
    fake.resolveAttention.mockImplementation(async (id, input) => { await gate; return settle(id, input); });
    readIt();
    await press(card('Which colour?'), CLOSE);
    await go('c');
    await act(async () => { arrive(); await gate; });
    await waitFor(() => expect(listed()).toEqual(['b', 'c']));
    expect(asked()).toEqual(['Which size?']);
    expect(onPick).toHaveBeenLastCalledWith('c', undefined);
  });

  it('that fails after the person went on says so where they are', async () => {
    let fail!: (error: Error) => void;
    const { fake } = await mount([mine({ entityId: 'a', reason: 'Which colour?', level: 'urgent' }), mine({ entityId: 'b', reason: 'Which font?' })]);
    fake.resolveAttention.mockImplementationOnce(() => new Promise((_done, no) => { fail = no; }));
    readIt();
    await press(card('Which colour?'), CLOSE);
    await go('b');
    await act(async () => { fail(new Error('refused')); });
    expect(screen.getByTestId('attention-toast').textContent).toBe('“Which colour?”: Your answer was not recorded. Try again.');
    expect(listed()).toEqual(['a', 'b']);
  });

  describe.each([['a computer', {}], ['a phone', { phone: true }]])('a second press meant for the one that is gone does not answer the next, on %s', (_where, shell) => {
    const colour = (over = {}) => mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', points: 50, ...over });
    const table = (over = {}) => mine({ id: 'r2', entityId: 'a', reason: 'Drop the table?', ...over });
    const open = (fake: ReturnType<typeof fakeSeam>) => fake.table.rows.filter((row) => row.status === 'open').map((row) => row.id);
    /** The next one stands where the button was. It has a moment, and then it can be answered. */
    const thenOnPurpose = async (fake: ReturnType<typeof fakeSeam>, button = CLOSE) => {
      expect(asked()).toEqual(['Drop the table?']);
      await press(card('Drop the table?'), button);
      expect(open(fake)).toEqual(['r2']);
      readIt();
      await press(card('Drop the table?'), button);
      expect(open(fake)).toEqual([]);
    };

    it.each([['another item', 'b'], ['the same item', 'a']])('the next question on %s', async (_which, entityId) => {
      const { fake } = await mount([colour({ level: 'high' }), table({ entityId })], shell);
      readIt();
      await press(card('Which colour?'), CLOSE);
      await thenOnPurpose(fake);
    });

    it.each([['another item', 'b'], ['the same item', 'a']])('also when an answer is half written for it, on %s', async (_which, entityId) => {
      const { fake } = await mount([colour({ level: 'high' }), table({ entityId })], shell);
      if (entityId === 'b') await go('b');
      write('Drop the table?', 'Yes, but');
      if (entityId === 'b') await go('a');
      readIt();
      write('Which colour?', 'Blue');
      await press(card('Which colour?'), 'Send the answer');
      await thenOnPurpose(fake, 'Send the answer');
      expect(fake.resolveAttention).toHaveBeenLastCalledWith(entityId, expect.objectContaining({ resolutionNote: 'Yes, but', requests: [{ id: 'r2', version: 1 }] }));
    });

    it('when tm8 took its time to reply', async () => {
      let arrive!: () => void;
      const gate = new Promise<void>((resolve) => { arrive = resolve; });
      const { fake } = await mount([colour(), table()], shell);
      const settle = fake.resolveAttention.getMockImplementation()!;
      fake.resolveAttention.mockImplementationOnce(async (id, input) => { await gate; return settle(id, input); });
      readIt();
      await press(card('Which colour?'), CLOSE);
      expect(asked()).toEqual(['Which colour?', 'Drop the table?']);
      readIt();
      await act(async () => { arrive(); await gate; });
      await thenOnPurpose(fake);
    });

    it('when it was answered on another device', async () => {
      const { fake } = await mount([colour(), table()], shell);
      readIt();
      fake.table.rows[0]!.status = 'resolved';
      fake.upsert('a', badge(1));
      await waitFor(() => expect(asked()).toEqual(['Drop the table?']));
      await thenOnPurpose(fake);
    });

    it('nor does it send the old answer for words that were just read', async () => {
      const { fake } = await mount([mine({ id: 'r2', entityId: 'a', reason: 'Keep the table?' })], shell);
      readIt();
      write('Keep the table?', 'Yes');
      await changeWords(fake, 'r2', 'Drop the table?');
      readIt();
      await press(card('Drop the table?'), 'I read it');
      await thenOnPurpose(fake, 'Send the answer');
    });
  });

  it('Undo brings the question back with what was written, and it can be sent again', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', level: 'high' }), mine({ entityId: 'b', reason: 'Which font?' })]);
    readIt();
    write('Which colour?', 'blue');
    await press(card('Which colour?'), 'Send the answer');
    fake.table.rows[0]!.version += 1; // The node counts the Undo as well.
    await act(async () => { fireEvent.click(screen.getByTestId('attention-toast-undo')); });
    await waitFor(() => expect(listed()).toEqual(['a', 'b']));
    await go('a');
    expect((card('Which colour?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('blue');
    expect(card('Which colour?').queryByRole('alert')).toBeNull();
    readIt();
    await press(card('Which colour?'), 'Send the answer');
    expect(fake.resolveAttention).toHaveBeenLastCalledWith('a', expect.objectContaining({ resolutionNote: 'blue', requests: [{ id: 'r1', version: 3 }] }));
  });

  it.each([['the only one', false], ['one of two', true]])('that is being written stays when its question is settled elsewhere: %s on the item', async (_which, beside) => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', points: 90 }), ...(beside ? [mine({ entityId: 'a', reason: 'Which font?' })] : [])]);
    readIt();
    write('Which colour?', 'a long and careful answer');
    fake.table.rows[0]!.status = 'resolved';
    fake.upsert('a', beside ? badge(1) : null);
    await waitFor(() => expect(card('Which colour?').getByRole('alert')).toBeTruthy());
    const it = card('Which colour?');
    expect(it.getByRole('alert').textContent).toBe('This was settled while you were writing. What you wrote was not sent.');
    const field = it.getByRole('textbox') as HTMLTextAreaElement;
    expect([field.value, field.readOnly]).toEqual(['a long and careful answer', true]);
    expect(asked()).toEqual(beside ? ['Which colour?', 'Which font?'] : ['Which colour?']);
    expect([headline(), count]).toEqual(beside ? ['1 thing waits for you', 1] : ['Nothing is waiting for you.', 0]);
    expect(buttons(it)).toEqual([AWAY]);
    // A press that was meant for the button before it does not throw the words away.
    await press(it, AWAY);
    expect(field.value).toBe('a long and careful answer');
    readIt();
    await press(it, AWAY);
    expect(asked()).toEqual(beside ? ['Which font?'] : []);
    expect(fake.resolveAttention).not.toHaveBeenCalled();
  });

  it('words that change while it is written are shown beside the old ones; it goes once they were read, and keeps what was written', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Keep the table?' })]);
    readIt();
    write('Keep the table?', 'yes');
    await changeWords(fake, 'r1', 'Drop the table?');
    const it = card('Drop the table?');
    expect(it.getByRole('alert').textContent).toBe('This changed while you were answering. It said: “Keep the table?” Read it again before you answer.');
    expect(buttons(it)).toEqual(['I read it']);
    fireEvent.keyDown(it.getByRole('textbox'), { key: 'Enter', ctrlKey: true });
    expect(fake.resolveAttention).not.toHaveBeenCalled();
    readIt();
    const pressed = it.getByRole('button', { name: 'I read it' });
    await press(it, 'I read it');
    // A browser sends the form when the button that was pressed has become the one that sends: it has to be another.
    expect(pressed.isConnected).toBe(false);
    expect(fake.resolveAttention).not.toHaveBeenCalled();
    expect((it.getByRole('textbox') as HTMLTextAreaElement).value).toBe('yes');
    write('Drop the table?', 'no');
    readIt();
    await press(it, 'Send the answer');
    expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'no', requests: [{ id: 'r1', version: 2 }] }));
  });

  it('that is not recorded says so where it was written, and is still there', async () => {
    const { fake } = await mount([mine({ entityId: 'a', reason: 'Which colour?' })]);
    readIt();
    await press(card('Which colour?'), 'Send the answer');
    expect(card('Which colour?').getByRole('alert').textContent).toBe('Write an answer first, or close it without one.');
    write('Which colour?', 'blue');
    fake.resolveAttention.mockRejectedValueOnce(new Error('refused'));
    await press(card('Which colour?'), 'Send the answer');
    expect(card('Which colour?').getByRole('alert').textContent).toBe('Your answer was not recorded. Try again.');
    expect((card('Which colour?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('blue');
    expect(document.activeElement).toBe(cards()[0]);
    expect(screen.queryByTestId('attention-toast')).toBeNull();
  });

  it('that is not sent yet is there again after a look at another item', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', level: 'high' }), mine({ entityId: 'b', reason: 'Which font?' })]);
    write('Which colour?', 'bl');
    await go('b');
    expect((card('Which font?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
    await go('a');
    expect((card('Which colour?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('bl');
    expect(card('Which colour?').queryByRole('alert')).toBeNull();
    // While the person is away the question changes: what they wrote is not for that.
    await go('b');
    await changeWords(fake, 'r1', 'Drop the table?');
    await waitFor(() => expect(line('a').textContent).toContain('Drop the table?'));
    await go('a');
    expect(card('Drop the table?').getByRole('alert').textContent).toContain('It said: “Which colour?”');
    expect(buttons(card('Drop the table?'))).toEqual(['I read it']);
  });

  it('a note to whoever asked to merge is no merge: it settles the request only', async () => {
    const { fake } = await mount([mine({ entityId: 'a', origin: 'system', signal: 'merge', reason: 'Merge it?', sourceWorkSessionId: 's' as EntityId })], { kinds: { s: 'work_session' } });
    readIt();
    await press(card('Merge it?'), NOTE);
    expect(document.activeElement).toBe(card('Merge it?').getByRole('textbox'));
    expect(cards()[0]!.textContent).toContain('You merge it there, for this commit only. Then this is gone by itself. A note goes to the agent that asked. It does nothing else.');
    write('Merge it?', 'not today');
    await press(card('Merge it?'), 'Send the note');
    expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'not today' }));
  });
});

describe('the list', () => {
  const rows = () => [
    mine({ entityId: 'normal', points: 90 }),
    mine({ entityId: 'urgent', level: 'urgent' }),
    req({ entityId: 'team', level: 'high', assigneeId: 'mira' as EntityId, reason: 'For Mira' }),
    mine({ entityId: 'high', level: 'high' }),
    req({ entityId: 'told', level: 'fyi', reason: 'It is built' }),
  ];

  it('has what waits for the person, the most urgent first and open, and its count is the one on the bar', async () => {
    await mount(rows());
    expect(listed()).toEqual(['urgent', 'high', 'normal']);
    expect(opened()).toEqual(['urgent']);
    expect([headline(), count]).toEqual(['3 things wait for you', 3]);
  });

  it('a press opens an item and closes the one before it, and a press on the open one closes it', async () => {
    await mount(rows());
    await go('high');
    expect(opened()).toEqual(['high']);
    expect(line('high').getAttribute('aria-expanded')).toBe('true');
    await go('high');
    expect(opened()).toEqual([]);
    expect(line('high').getAttribute('aria-expanded')).toBe('false');
  });

  it('the button of a line opens it, and says what for', async () => {
    await mount(rows());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Answer: Title high' })); });
    expect(opened()).toEqual(['high']);
  });

  it('what waits for others and what only informs are in no count, and one press away', async () => {
    await mount(rows());
    await press(within(document.body), '1 waits for others, or for anyone here');
    expect(listed()).toEqual(['urgent', 'high', 'normal', 'team']);
    await go('team');
    expect(card('For Mira').getByText('Waits for Mira')).toBeTruthy();
    await press(within(document.body), '1 only tells you something');
    expect(listed()).toContain('told');
    expect(count).toBe(3);
  });

  it('the open item stays when a more urgent one comes in, and is marked seen when it is left', async () => {
    const { fake, onPick } = await mount([mine({ entityId: 'a', reason: 'Which colour?' }), mine({ entityId: 'b', reason: 'Which font?', points: 1 })]);
    expect(onPick.mock.calls).toEqual([['a', { replace: true }]]);
    fake.table.rows.push(mine({ entityId: 'c', level: 'urgent', reason: 'It is down' }));
    fake.upsert('c', badge(1));
    await waitFor(() => expect(listed()).toEqual(['c', 'a', 'b']));
    expect(asked()).toEqual(['Which colour?']);
    expect(fake.v2.markSeen).not.toHaveBeenCalled();
    await go('b');
    expect(onPick).toHaveBeenLastCalledWith('b', undefined);
    expect(fake.v2.markSeen.mock.calls.map(([id]) => id)).toEqual(['a']);
  });

  it('the open item stays when what it asked of the person is settled elsewhere, and then stands with what waits for others', async () => {
    const { fake } = await mount([mine({ id: 'r1', entityId: 'a', reason: 'Which colour?', level: 'high' }), req({ entityId: 'a', reason: 'Who paints it?' }), mine({ entityId: 'b' })]);
    fake.table.rows.find((row) => row.id === 'r1')!.status = 'resolved';
    fake.upsert('a', badge(1));
    await waitFor(() => expect(asked()).toEqual(['Who paints it?']));
    expect(card('Who paints it?').getByText('Waits for anyone here')).toBeTruthy();
    expect(listed()).toEqual(['b', 'a']);
  });

  it('an item that another person was asked opens by its address', async () => {
    await mount(rows(), { rootId: 'team' });
    expect(asked()).toEqual(['For Mira']);
  });

  it('an address whose item no longer waits says so, and leads to what does', async () => {
    await mount(rows(), { rootId: 'gone' });
    expect(document.body.textContent).toContain('This no longer waits');
    expect(asked()).toEqual([]);
    await press(within(document.body), 'Close');
    expect(opened()).toEqual(['urgent']);
  });

  it('is one line when nothing waits', async () => {
    const { container } = await mount([]);
    expect(container.querySelector('.ny-page__in')!.textContent).toBe('Nothing is waiting for you.');
    expect(count).toBe(0);
  });

  it('does not say that nothing waits before it knows who is looking, and nor does the bar', async () => {
    const fake = fakeSeam([mine({ entityId: 'a' })]);
    const onPick = vi.fn();
    const seenBy = (viewer: string | null) => (
      <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={viewer} delayMs={0}>
        <Bar /><NeedsYouPage rootId={null} onPick={onPick} doors={{ openEntity: vi.fn(), openView: vi.fn(), memberName: () => null }} /><AttentionTopSegment onOpenEntity={() => {}} />
      </AttentionProvider>
    );
    const view = render(seenBy(null));
    await waitFor(() => expect(fake.attentionRequests).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByText('Loading what waits for you')).toBeTruthy();
    expect(screen.queryByTestId('attention-top-count')).toBeNull();
    expect(count).toBe(-1);
    expect(onPick).not.toHaveBeenCalled();
    view.rerender(seenBy(ME));
    expect(headline()).toBe('1 thing waits for you');
    expect(count).toBe(1);
    expect(onPick).toHaveBeenCalledWith('a', { replace: true });
  });

  it('that could not be read is not an empty one', async () => {
    await mount([], { configure: (fake) => fake.attentionRequests.mockRejectedValue(new Error('forbidden')) });
    expect(screen.getByRole('alert').textContent).toContain('What waits for you could not be loadedSomething may be waiting all the same.');
    expect(document.body.textContent).not.toContain('Nothing is waiting');
    expect(count).toBe(-1);
  });
});
