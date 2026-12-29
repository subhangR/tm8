// @vitest-environment jsdom
/**
 * THE CRAFTS HOME: what waits for the person, how far each product is, and the other crafts. Then where it reads them from,
 * and the doors into Craft, which all land here.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { CRAFT_PAGE_ROLES, type AttentionRequest, type CraftPageRole, type CraftProductState, type DurableWorkspaceEvent, type EntityId, type EntitySummary, type SpaceId } from '@tm8/contract';
import { AttentionProvider } from '../attention';
import { fakeSeam, ME, req, SPACE } from '../attention/fake-attention-seam.test-support';
import type { Seam } from '../data/seam';
import { routeViewOf } from '../domain';
import { MobileSurfaceProvider } from '../mobile';
import { build, defaultRoute } from '../routes/codec';
import { CraftsHome } from './CraftsHome';
import { craftsSourceFromSeam, fixtureCraftsSource, type CraftsSource, type FixtureCraft } from './crafts-source';

afterEach(() => cleanup());

const NOW = Date.parse('2026-12-24T12:00:00Z');
const later = () => act(() => new Promise<void>((done) => { setTimeout(done, 700); }));
const id = (n: number) => `019f98a0-aaaa-bbbb-cccc-${String(n).padStart(12, '0')}` as EntityId;
const runs = (...names: (string | null)[]) => names.map((name, i) => ({ id: `run-${name}-${i}`, teammate: name === null ? null : { id: `mate-${name}`, title: name } }));

/** A product with these pages written, and these answers. */
const product = (written: readonly CraftPageRole[], approvals: CraftProductState['approvals'] = []): CraftProductState => ({
  pages: CRAFT_PAGE_ROLES.map(({ role }) => ({ role, entityId: role, version: written.includes(role) ? 1 : null })), approvals,
});
const answered = (approval: 1 | 2 | 3, roles: readonly CraftPageRole[], decision: 'approved' | 'changes_asked' = 'approved'): CraftProductState['approvals'][number] => ({
  id: `answer-${approval}`, approval, decision, moved: [], note: decision === 'approved' ? null : 'Bigger numbers', pages: roles.map((role) => ({ role, entityId: role, version: 1 })),
  by: { id: ME, displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z',
});
const [FIRST, SECOND] = [['brief', 'prototype'], ['solution', 'architecture', 'infrastructure']] as const;
/** A Space on its first day with the new home: many crafts, none of them a product, several never named. */
const blanks = (n: number): FixtureCraft[] => Array.from({ length: n }, (_, i) => ({
  id: id(100 + i), title: i % 4 === 2 ? 'Untitled graph' : `Craft ${i + 1}`, pageCount: i, activityAt: new Date(NOW - i * 3_600_000).toISOString(),
}));

interface Options { asks?: AttentionRequest[]; phone?: boolean; viewer?: string | null; onNotice?: (text: string) => void }
function open(source: CraftsSource | FixtureCraft[], { asks, phone, viewer = ME, onNotice }: Options = {}) {
  const doors = { openEntity: vi.fn(), openView: vi.fn() };
  const onOpenCraft = vi.fn();
  const fake = fakeSeam(asks ?? []);
  const home = <CraftsHome source={Array.isArray(source) ? fixtureCraftsSource(source) : source} onOpenCraft={onOpenCraft} doors={doors} onNotice={onNotice} now={NOW} />;
  const known = asks ? <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={viewer} delayMs={0}>{home}</AttentionProvider> : home;
  const view = render(phone ? <MobileSurfaceProvider sheetHost={null}>{known}</MobileSurfaceProvider> : known);
  return { view, doors, onOpenCraft, fake };
}
type View = ReturnType<typeof render>;
const ready = (view: View) => waitFor(() => view.getByTestId('dsh-products'));
/** The page from its heading down: the answer, then its parts. */
const headings = (view: View) => view.getAllByRole('heading').map((heading) => heading.textContent);
const names = (view: View, part: 'dsh-product' | 'dsh-craft') => view.queryAllByTestId(part).map((row) => row.querySelector('.dsh-name')!.textContent);
const rowOf = (view: View, title: string) => view.getByText(title, { selector: '.dsh-name' }).closest('li')!;
const press = (inside: HTMLElement, name: string | RegExp) => fireEvent.click(within(inside).getByRole('button', { name }));
const approval = (craft: EntityId, over: Partial<AttentionRequest> = {}) => req({
  entityId: craft, origin: 'system', signal: 'craft_approval', reason: 'Approve the prototype', assigneeId: ME as EntityId, createdAt: '2026-12-24T11:45:00Z', ...over });

describe('the first day: many crafts, and no product yet', () => {
  it('says in one sentence what a product gives, with the button to make one, and lists the crafts', async () => {
    const { view } = open(blanks(24), { asks: [] });
    await ready(view);
    expect(headings(view)).toEqual(['Nothing waits for you in Craft', 'Products', 'Other crafts']);
    const products = view.getByTestId('dsh-products');
    expect(products.textContent).toBe('ProductsA product takes an idea to production in ten steps, and you approve it three times on the way.New product');
    expect(within(products).getAllByRole('button')).toHaveLength(1);
    expect(view.getByTestId('dsh-others').textContent).toContain('Other crafts24');
    expect(names(view, 'dsh-craft')).toHaveLength(24);
  });

  it('a craft is one line: its name, its pages, when it changed; what nobody named steps back', async () => {
    const { view, onOpenCraft } = open(blanks(3));
    await ready(view);
    const rows = view.getAllByTestId('dsh-craft');
    expect(rows.map((row) => within(row).getAllByRole('button')[0]!.textContent)).toEqual(['Craft 10 pagesjust now', 'Craft 21 page1 h ago', 'Untitled graph2 pages2 h ago']);
    expect(rows.map((row) => row.querySelector('[data-unnamed]') !== null)).toEqual([false, false, true]);
    fireEvent.click(within(rows[1]!).getAllByRole('button')[0]!);
    expect(onOpenCraft).toHaveBeenCalledWith(id(101));
  });

  it('a Space without any craft has two sentences and two buttons, and nothing to search', async () => {
    const { view } = open([]);
    await ready(view);
    expect(view.getAllByRole('button').map((button) => button.textContent)).toEqual(['New product', 'New craft']);
    expect(view.queryByRole('searchbox')).toBeNull();
  });
});

describe('what waits for the person', () => {
  const planner: FixtureCraft = { id: id(1), title: 'Trip planner', product: product(FIRST) };
  const studio: FixtureCraft = { id: id(2), title: 'Recipe studio', work: { requests: ['tone', 'form'] } };

  it('stands first: how much it is, then one line for each, which leads to where it is answered', async () => {
    const { view, doors } = open([planner, studio], { asks: [
      req({ id: 'tone', entityId: 'session-1', rootId: 'task-1' as EntityId, sourceWorkSessionId: 'session-1' as EntityId, reason: 'Short or warm?', assigneeId: ME as EntityId, level: 'high', createdAt: '2026-12-24T09:00:00Z' }),
      req({ id: 'form', entityId: 'form-1', origin: 'system', signal: 'form', reason: 'Fill in the tones', assigneeId: ME as EntityId, points: 5, createdAt: '2026-12-24T11:00:00Z' }),
      approval(id(1)),
    ] });
    await waitFor(() => expect(view.getAllByTestId('dsh-wait')).toHaveLength(3));
    expect(headings(view)).toEqual(['3 things wait for you in Craft', 'Products', 'Other crafts']);
    const lines = view.getAllByTestId('dsh-wait');
    /* In the order of the bell. */
    expect(lines.map((line) => line.textContent)).toEqual(['Short or warm?Recipe studio3 h ago', 'Approve the prototypeTrip planner15 min ago', 'Fill in the tonesRecipe studio1 h ago']);
    for (const line of lines) fireEvent.click(line);
    expect(doors.openView.mock.calls).toEqual([[{ view: 'needsYou', rootId: 'task-1' }], [{ view: 'craft', craftId: id(1) }]]);
    expect(doors.openEntity.mock.calls).toEqual([['form-1']]);
  });

  it('is what this person is asked, and only what comes from a craft', async () => {
    const { view } = open([planner, studio], { asks: [
      approval(id(1), { assigneeId: 'mira' as EntityId }),
      req({ id: 'tone', entityId: 'session-1', reason: 'For your information', level: 'fyi', assigneeId: ME as EntityId }),
      req({ entityId: 'bridge-1', origin: 'system', signal: 'bridge.handover', reason: 'A bridge for you', assigneeId: ME as EntityId }),
    ] });
    await ready(view);
    expect(headings(view)[0]).toBe('Nothing waits for you in Craft');
    expect(view.queryByTestId('dsh-wait')).toBeNull();
    /* The product says that it waits, and not for whom it does not. */
    expect(rowOf(view, 'Trip planner').textContent).toContain('Waits for an approval');
    expect(view.container.textContent).not.toContain('Waiting for you');
  });

  it('a question that comes in while the page is open is looked up: only the list says from which craft it is', async () => {
    const crafts = [{ ...studio, work: { requests: [] as string[] } }];
    const { view, fake } = open(crafts, { asks: [] });
    await ready(view);
    crafts[0]!.work.requests.push('tone');
    fake.table.rows.push(req({ id: 'tone', entityId: 'session-1', reason: 'Short or warm?', assigneeId: ME as EntityId }));
    fake.upsert('session-1', { pendingCount: 1, totalPoints: 1, maxPoints: 1, latestReason: 'x', oldestRequestedAt: '2026-12-24T11:00:00Z' });
    await waitFor(() => expect(view.getByTestId('dsh-wait').textContent).toContain('Short or warm?'), { timeout: 4000 });
  });

  it('nothing is drawn that it would push away, but the crafts do not wait for it for long; when it cannot be read the page says so', async () => {
    /* It is not known yet who is looking, so nor is what waits for them. */
    const { view } = open([planner], { asks: [approval(id(1))], viewer: null });
    await later();
    expect(view.getByRole('status').textContent).toBe('Loading the crafts…');
    expect(view.queryByTestId('dsh-products')).toBeNull();
    await waitFor(() => view.getByTestId('dsh-products'), { timeout: 3000 });
    /* Not known is not nothing. */
    expect(headings(view)[0]).toBe('Crafts');
    cleanup();
    const failing = fakeSeam([]);
    failing.attentionRequests.mockRejectedValue(new Error('down'));
    const broken = render(<AttentionProvider seam={failing.seam} spaceId={SPACE} viewerId={ME} delayMs={0}><CraftsHome source={fixtureCraftsSource([planner])} onOpenCraft={vi.fn()} doors={{ openEntity: vi.fn(), openView: vi.fn() }} /></AttentionProvider>);
    await ready(broken);
    expect(headings(broken)[0]).toBe('Crafts');
    expect(broken.getByRole('alert').textContent).toContain('What waits for you could not be loaded.');
  });
});

describe('a product', () => {
  const say = async (over: Partial<FixtureCraft>, asks: AttentionRequest[] = []) => {
    const { view } = open([{ id: id(1), title: 'Trip planner', ...over }], { asks });
    await ready(view);
    const row = rowOf(view, 'Trip planner');
    return { row, state: row.querySelector('.cpo-state')!.textContent, faces: within(row).queryAllByRole('img').map((face) => face.getAttribute('aria-label')), at: row.querySelector('.dsh-line__at')!.textContent };
  };

  it.each<[says: string, at: string, craft: Partial<FixtureCraft>, asks?: AttentionRequest[]]>([
    ['No agent running', 'Step 1 of 10, Plan', { product: product([]) }],
    ['2 agents running', 'Step 1 of 10, Plan', { product: product([]), work: { agents: runs('Ada', 'Bruno') } }],
    ['Waiting for you', 'Step 2 of 10, Design', { product: product(FIRST), work: { agents: runs('Ada') } }, [approval(id(1))]],
    ['Waiting for you', 'Step 2 of 10, Design', { product: product(['brief']), work: { requests: ['q'] } }, [req({ id: 'q', entityId: 'session-1', assigneeId: ME as EntityId })]],
    ['Waits for an approval', 'Step 2 of 10, Design', { product: product(FIRST) }],
    ['Changes asked', 'Step 2 of 10, Design', { product: product(FIRST, [answered(1, FIRST, 'changes_asked')]) }],
    ['1 agent running', 'Step 2 of 10, Design', { product: product(FIRST, [answered(1, FIRST, 'changes_asked')]), work: { agents: runs('Ada') } }],
    ['No agent running', 'Step 5 of 10, Build', { product: product([...FIRST, ...SECOND, 'plan'], [answered(1, FIRST), answered(2, SECOND)]) }],
  ])('says one thing of itself: %s, at %s', async (says, at, craft, asks) => {
    const said = await say(craft, asks);
    expect([said.state, said.at]).toEqual([says, at]);
  });

  it('names who runs, also twice and without a name, and counts who does not fit', async () => {
    expect((await say({ product: product([]), work: { agents: runs('Ada', 'Ada', null) } })).faces).toEqual(['Ada runs now', 'Ada runs now', 'An agent without a name runs now']);
    cleanup();
    const { row, faces } = await say({ product: product([]), work: { agents: runs('Ada', 'Bruno', 'Cleo', 'Dov', 'Eli') } });
    expect(faces).toHaveLength(3);
    expect(within(row).getByTestId('dsh-faces').textContent).toBe('ABC+2');
  });

  it('draws how far it is, and says nothing about steps that nobody records', async () => {
    const all = CRAFT_PAGE_ROLES.map(({ role }) => role);
    const filled = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>('.dsh-line__step > span')].map((fill) => parseInt(fill.style.width, 10));
    expect(filled((await say({ product: product([...FIRST]) })).row)).toEqual([100, 33, 0, 0, 0, 0, 0, 0, 0, 0]);
    cleanup();
    /* Everything is written and approved, the plan of the build and its tests too: nothing is known of the build itself. */
    const { row, at } = await say({ product: product(all, [answered(1, FIRST), answered(2, SECOND), answered(3, ['plan', 'tests'])]) });
    expect(filled(row)).toEqual([100, 100, 100, 100, 0, 0, 0, 0, 0, 0]);
    expect(at).toBe('Step 5 of 10, Build');
    expect(row.textContent).not.toMatch(/Not (started|recorded)/);
  });

  it('keeps its place by its name, whatever changes; the other crafts are in the order they changed', async () => {
    const at = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
    const { view, onOpenCraft } = open([
      { id: id(1), title: 'Trip planner', product: product([]), activityAt: at(1) }, { id: id(2), title: 'Zoo', activityAt: at(2) },
      { id: id(3), title: 'Invoice reminders', product: product([]), activityAt: at(3) }, { id: id(4), title: 'Atlas', activityAt: at(4) },
    ]);
    await ready(view);
    expect([names(view, 'dsh-product'), names(view, 'dsh-craft')]).toEqual([['Invoice reminders', 'Trip planner'], ['Zoo', 'Atlas']]);
    fireEvent.click(within(view.getAllByTestId('dsh-product')[0]!).getAllByRole('button')[0]!);
    expect(onOpenCraft).toHaveBeenCalledWith(id(3));
  });
});

describe('making one', () => {
  it('a product from the empty part, and beside the others once there are some: it asks for its name only', async () => {
    const source = fixtureCraftsSource(blanks(2));
    const create = vi.spyOn(source, 'create');
    const { view, onOpenCraft } = open(source);
    await ready(view);
    press(view.getByTestId('dsh-products'), 'New product');
    const field = view.getByTestId('dsh-new-name') as HTMLInputElement;
    expect([field.value, document.activeElement]).toEqual(['Untitled product', field]);
    expect(view.queryByRole('radio')).toBeNull();
    fireEvent.change(field, { target: { value: '  Trip planner ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(onOpenCraft).toHaveBeenCalledWith(source.crafts[0]!.id));
    expect(create.mock.calls).toEqual([['Trip planner', 'product']]);
    await waitFor(() => expect(names(view, 'dsh-product')).toEqual(['Trip planner']), { timeout: 4000 });
    press(view.getByTestId('dsh-products'), 'New product');
    fireEvent.click(view.getByTestId('dsh-new-name-submit'));
    await waitFor(() => expect(create).toHaveBeenLastCalledWith('Untitled product', 'product'));
  });

  it('a blank craft beside the other crafts; Escape makes nothing', async () => {
    const source = fixtureCraftsSource(blanks(2));
    const create = vi.spyOn(source, 'create');
    const { view, onOpenCraft } = open(source);
    await ready(view);
    press(view.getByTestId('dsh-others'), 'New craft');
    fireEvent.keyDown(view.getByTestId('dsh-new-name'), { key: 'Escape' });
    expect(view.queryByTestId('dsh-new-name')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    press(view.getByTestId('dsh-others'), 'New craft');
    fireEvent.keyDown(view.getByTestId('dsh-new-name'), { key: 'Enter' });
    await waitFor(() => expect(create.mock.calls).toEqual([['Untitled craft', 'blank']]));
    await waitFor(() => expect(onOpenCraft).toHaveBeenCalledTimes(1));
  });

  it('that fails says why, and the person is still here', async () => {
    const source = fixtureCraftsSource();
    source.create = async () => { throw new Error('kind craft is not known'); };
    const onNotice = vi.fn();
    const { view, onOpenCraft } = open(source, { onNotice });
    await ready(view);
    press(view.getByTestId('dsh-products'), 'New product');
    fireEvent.click(view.getByTestId('dsh-new-name-submit'));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith('kind craft is not known'));
    expect(onOpenCraft).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: 'New product' })).toHaveProperty('disabled', false);
  });
});

describe('the names', () => {
  it('⋯ and Rename change one in its place, also a product’s, and open nothing', async () => {
    const source = fixtureCraftsSource([{ id: id(1), title: 'Trip planner', product: product([]) }, ...blanks(2)]);
    const { view, onOpenCraft } = open(source);
    await ready(view);
    for (const [was, now] of [['Trip planner', 'Journey planner'], ['Craft 2', 'Recipe studio']] as const) {
      fireEvent.click(view.getByRole('button', { name: `More for ${was}` }));
      fireEvent.click(view.getByRole('menuitem', { name: 'Rename' }));
      const field = view.getByTestId('dsh-rename') as HTMLInputElement;
      expect(field.value).toBe(was);
      fireEvent.change(field, { target: { value: now } });
      fireEvent.keyDown(field, { key: 'Enter' });
      await waitFor(() => expect(rowOf(view, now)).toBeTruthy());
    }
    expect(source.crafts.map((craft) => craft.title)).toEqual(['Journey planner', 'Craft 1', 'Recipe studio']);
    expect(onOpenCraft).not.toHaveBeenCalled();
  });
});

describe('the search', () => {
  it('finds a craft by its name, a product too, and says when there is none', async () => {
    const { view } = open([{ id: id(1), title: 'Craft planner', product: product([]) }, ...blanks(12)]);
    await ready(view);
    const find = (text: string) => fireEvent.change(view.getByRole('searchbox', { name: 'Find a craft' }), { target: { value: text } });
    find(' craft 1');
    expect(names(view, 'dsh-craft')).toEqual(['Craft 1', 'Craft 10', 'Craft 12']);
    find('PLANNER');
    expect(names(view, 'dsh-craft')).toEqual(['Craft planner']);
    /* What stands above it stays where it is. */
    expect(names(view, 'dsh-product')).toEqual(['Craft planner']);
    find('zebra');
    expect(view.getByTestId('dsh-no-match').textContent).toBe('No craft is called “zebra”.');
    find('');
    expect(names(view, 'dsh-craft')).toHaveLength(12);
  });

  it('is not there for a list that is read at a glance', async () => {
    const { view } = open(blanks(8));
    await ready(view);
    expect(view.queryByRole('searchbox')).toBeNull();
  });
});

describe('on a phone', () => {
  it('has the same three parts, and makes a product; blank crafts and names are left to a computer', async () => {
    const { view } = open([{ id: id(1), title: 'Trip planner', product: product(FIRST) }, ...blanks(3)], { asks: [approval(id(1))], phone: true });
    await waitFor(() => view.getByTestId('dsh-wait'));
    expect(headings(view)).toEqual(['1 thing waits for you in Craft', 'Products', 'Other crafts']);
    expect(view.queryByRole('button', { name: /New craft|More for/ })).toBeNull();
    press(view.getByTestId('dsh-products'), 'New product');
    expect(view.getByTestId('dsh-new-name')).toBeTruthy();
  });

  it('with no craft at all offers the product, and no part that could not be filled here', async () => {
    const { view } = open([], { asks: [], phone: true });
    await ready(view);
    expect(headings(view)).toEqual(['Nothing waits for you in Craft', 'Products']);
    expect(view.getAllByRole('button').map((button) => button.textContent)).toEqual(['New product']);
  });
});

describe('the reads of the home', () => {
  const source = (over: Partial<CraftsSource>): CraftsSource => ({ list: async () => [], last: () => null, create: vi.fn(), rename: vi.fn(), subscribe: () => () => undefined, ...over });

  it('come one at a time, and once more for any number of changes meanwhile', async () => {
    let tell: () => void = () => undefined;
    const replies: (() => void)[] = [];
    const list = vi.fn(() => new Promise<never[]>((done) => { replies.push(() => done([])); }));
    const { view } = open(source({ list, subscribe: (cb) => { tell = cb; return () => undefined; } }));
    expect(list).toHaveBeenCalledTimes(1);
    const changes = () => act(() => { for (let i = 0; i < 6; i += 1) tell(); });
    changes();
    await later();
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => replies[0]!());
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await act(async () => replies[1]!());
    /* Six changes at once, with nothing on its way: one read. */
    changes();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    await act(async () => replies[2]!());
    await later();
    expect(list).toHaveBeenCalledTimes(3);
    expect(view.getByTestId('dsh-products')).toBeTruthy();
  });

  it('it opens on what was there last, before the first answer', async () => {
    const before = fixtureCraftsSource(blanks(2));
    const last = await before.list();
    const { view } = open(source({ list: () => new Promise(() => undefined), last: () => last }));
    expect(names(view, 'dsh-craft')).toEqual(['Craft 1', 'Craft 2']);
  });

  it('says so when they fail, keeps what was there, and tries again', async () => {
    const list = vi.fn<CraftsSource['list']>().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(await fixtureCraftsSource(blanks(2)).list()).mockRejectedValue(new Error('down'));
    let tell: () => void = () => undefined;
    const { view } = open(source({ list, subscribe: (cb) => { tell = cb; return () => undefined; } }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('The crafts could not be loaded. Try again'));
    expect(view.queryByTestId('dsh-products')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await ready(view);
    expect(view.queryByRole('alert')).toBeNull();
    act(() => tell());
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('This is what was there before.'), { timeout: 4000 });
    expect(names(view, 'dsh-craft')).toEqual(['Craft 1', 'Craft 2']);
  });

  it('in another Space do not show the crafts of the one before', async () => {
    const doors = { openEntity: vi.fn(), openView: vi.fn() };
    const { view } = open(blanks(2));
    await ready(view);
    view.rerender(<CraftsHome source={source({ list: () => new Promise(() => undefined) })} onOpenCraft={vi.fn()} doors={doors} />);
    expect(view.queryByText('Craft 1')).toBeNull();
    expect(view.getByRole('status').textContent).toBe('Loading the crafts…');
  });
});

describe('the seam-backed crafts source', () => {
  const summary = (n: number, title: string, state: Record<string, unknown> = {}): EntitySummary =>
    ({ id: id(n), kind: 'craft', title, version: 3, activityAt: '2026-12-24T10:00:00Z', badges: {}, state: { kind: 'craft', pageCount: 2, pageKinds: ['doc', 'craft'], ...state } }) as unknown as EntitySummary;
  function seamWith(items: EntitySummary[]) {
    const listeners = new Set<(event: DurableWorkspaceEvent) => void>();
    const query = vi.fn(async (_input: unknown) => ({ page: { items } }));
    const commands = { createEntity: vi.fn(async (_input: unknown) => ({ entity: { id: id(40) } })), patchEntity: vi.fn(async () => ({})) };
    const entity = vi.fn();
    const seam = { query, entity, commands, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => { listeners.add(cb); return () => listeners.delete(cb); } } as unknown as Seam;
    const tell = (kind: string, state: unknown = {}, type = 'entity.upsert') => { for (const cb of listeners) cb({ type, entity: { kind, state } } as unknown as DurableWorkspaceEvent); };
    return { source: craftsSourceFromSeam(seam, SPACE), query, entity, commands, tell };
  }

  it('has everything from one read of the crafts: who works on each, what is asked, and which are pages of another', async () => {
    const agents = runs('Ada');
    const { source, query, entity } = seamWith([
      summary(1, 'Launch', { work: { agents, requests: ['ask'], nested: false }, product: product(FIRST) }),
      summary(2, 'Its backend', { work: { agents: [], requests: [], nested: true } }),
      /* A node from before says nothing of either. */
      summary(3, 'Older'),
    ]);
    const cards = await source.list();
    expect(cards.map(({ path, ...card }) => [card, path?.current.name])).toEqual([
      [{ id: id(1), title: 'Launch', version: 3, pageCount: 2, activityAt: '2026-12-24T10:00:00Z', agents, requests: ['ask'] }, 'Design'],
      [{ id: id(3), title: 'Older', version: 3, pageCount: 2, activityAt: '2026-12-24T10:00:00Z', agents: [], requests: [] }, undefined],
    ]);
    expect(query.mock.calls).toEqual([[{ spaceId: SPACE, kinds: ['craft'], sort: 'activityAt_desc', limit: 100 }]]);
    expect(entity).not.toHaveBeenCalled();
  });

  it('gives two who look at once one read, and nobody an answer from before a change', async () => {
    const { source, query, tell } = seamWith([summary(1, 'Launch')]);
    expect(source.last()).toBeNull();
    const [one, two] = [source.list(), source.list()];
    expect(await one).toEqual(await two);
    expect(query).toHaveBeenCalledTimes(1);
    expect(source.last()?.map((card) => card.title)).toEqual(['Launch']);
    source.subscribe(() => undefined);
    const before = source.list();
    tell('craft');
    void source.list();
    await before;
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('is news: a craft, a session, and a chat about a craft; not every other chat', async () => {
    const { source, tell } = seamWith([]);
    const changed = vi.fn();
    const stop = source.subscribe(changed);
    const heard = (...event: Parameters<typeof tell>) => { changed.mockClear(); tell(...event); return changed.mock.calls.length === 1; };
    expect([heard('craft'), heard('craft', {}, 'entity.deleted'), heard('work_session'), heard('chat', { about: { kind: 'craft' } })]).toEqual([true, true, true, true]);
    expect([heard('chat', { about: null }), heard('chat', { about: { kind: 'doc' } }), heard('doc'), heard('craft', {}, 'entity.activity_touched')]).toEqual([false, false, false, false]);
    stop();
    expect(heard('craft')).toBe(false);
  });

  it('makes a craft or a product, and renames at the version that was read', async () => {
    const { source, commands } = seamWith([]);
    expect(await source.create('Untitled craft', 'blank')).toBe(id(40));
    expect(commands.createEntity).toHaveBeenCalledWith(expect.objectContaining({ kind: 'craft', title: 'Untitled craft', spaceId: SPACE, content: { description: '' } }));
    await source.create('Dashboard', 'product');
    expect(commands.createEntity).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'craft', title: 'Dashboard', content: { description: '', craftType: 'product' } }));
    await source.rename(id(10), 'Launch v2', 4);
    expect(commands.patchEntity).toHaveBeenCalledWith(id(10), expect.objectContaining({ title: 'Launch v2', expectedVersion: 4 }));
  });
});

describe('the doors into Craft land on the home', () => {
  it('the Craft view target, the view selector and the rail’s tool, is bare /craft', () => {
    const view = routeViewOf({ type: 'view', ref: 'craft' });
    expect(view).toStrictEqual({ view: 'craft' });
    const space = '019f98a0-1111-2222-3333-444455556666' as SpaceId;
    expect(build(defaultRoute(space, view!)).hash).toBe(`#/s/${space}/craft`);
  });
});
