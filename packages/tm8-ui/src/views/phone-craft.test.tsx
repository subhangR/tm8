// @vitest-environment jsdom
/**
 * CRAFT ON A PHONE, through the real shell and router: the drawer opens its home, a craft and each of its pages have an
 * address and a Back, and an approval is answered in place. How an approval behaves is not repeated here
 * (craft/approval-answer.test.tsx): only what a phone could break of it, because there every link is a screen of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionRequest, CraftApprovalRecord, CraftPageRole, EntityId, SpaceId } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

const SPACE = FIXTURE_SPACE_ID as SpaceId;
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
  resetNav();
  resetPhoneHistory();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

/**
 * The fixture seam keeps a craft's row and nothing else. This adds what the node knows: the pages of two crafts in
 * order, the roles in the product, a person's answers to it, and the request that waits.
 */
async function world() {
  const seam = createFixtureSeam();
  await seam.openSpace(SPACE);
  const make = async (kind: 'craft' | 'doc' | 'graph', title: string, content?: Record<string, unknown>) =>
    (await seam.commands.createEntity({ clientMutationId: `t-${title}`, spaceId: SPACE, kind, title, ...(content ? { content } : {}) })).entity!.id as EntityId;
  const brief = await make('doc', 'What we build');
  const screens = await make('doc', 'First screens');
  const notes = await make('doc', 'Interview notes');
  const plan = await make('graph', 'Launch plan', {
    nodes: [{ id: 'ana', spec: { kind: 'team_member', title: 'Ana' } }, { id: 'api', spec: { kind: 'task', title: 'Build the API', hint: 'Read only' } }],
    edges: [{ src: 'api', dst: 'ana', type: 'assigned_to' }],
  });
  const product = await make('craft', 'Observability dashboard');
  const blank = await make('craft', 'Pricing launch');
  const pages = new Map<EntityId, EntityId[]>([[product, [brief, screens, notes]], [blank, [notes, brief, plan]]]);
  const roles: [CraftPageRole, EntityId][] = [['brief', brief], ['prototype', screens]];
  const viewer = (await seam.identity()).memberships[0]!.memberId!;
  let answers: CraftApprovalRecord[] = [];
  const entity = seam.entity.bind(seam);
  const query = seam.query.bind(seam);
  const state = async (id: EntityId) => {
    const held = pages.get(id)!;
    const now = await Promise.all(roles.map(async ([role, entityId]) => ({ role, entityId, version: (await entity(entityId)).version })));
    return {
      kind: 'craft' as const, pageCount: held.length, pageKinds: held.map(() => 'doc'),
      ...(id === product ? { product: { pages: now, approvals: answers.map((a) => ({ ...a, moved: a.pages.filter((p) => now.some((n) => n.role === p.role && n.version !== p.version)).map((p) => p.role) })) } } : {}),
    };
  };
  Object.assign(seam, {
    entity: async (id: EntityId) => {
      const detail = await entity(id);
      const held = pages.get(id);
      if (!held) return detail;
      const rows = await Promise.all(held.map(async (page, i) => ({ ...(await entity(page)), pagePosition: i + 1 })));
      return { ...detail, state: await state(id), content: { kind: 'craft', description: '', pages: rows } };
    },
    query: async (input: Parameters<typeof query>[0]) => {
      const result = await query(input);
      const items = await Promise.all(result.page.items.map(async (row) => (pages.has(row.id) ? { ...row, state: await state(row.id) } : row)));
      return { ...result, page: { ...result.page, items } };
    },
    attentionRequests: async (input: { status?: string }) => ({
      items: input.status === 'open' && answers.length === 0 ? [{
        id: 'ask-1', spaceId: SPACE, entityId: product, rootId: product, origin: 'system', signal: 'craft_approval', actionType: 'approve', level: 'normal',
        reason: 'Approve the prototype', points: 40, status: 'open', version: 1, assigneeId: viewer, sourceWorkSessionId: null,
        requestedBy: { id: viewer, kind: 'member', displayName: 'You', avatar: null }, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z',
      } as unknown as AttentionRequest] : [],
      nextCursor: null,
    }),
  });
  /** What a save does on a live connection: the version moves, and every open screen is told. */
  const save = (id: EntityId, content: Record<string, unknown> = {}) => act(async () => {
    await seam.commands.patchEntity(id, { clientMutationId: `s-${Math.random()}`, expectedVersion: (await entity(id)).version, content });
  });
  const record = vi.fn(async (id: EntityId, { clientMutationId, note = null, ...given }: Parameters<typeof seam.commands.recordCraftApproval>[1]) => {
    answers = [{ id: clientMutationId, ...given, note, moved: [], by: { id: viewer, displayName: 'You' }, at: '2026-12-22T11:00:00.000Z' }];
    return seam.commands.patchEntity(id, { clientMutationId: `r-${clientMutationId}`, expectedVersion: (await entity(id)).version, title: (await entity(id)).title });
  });
  seam.commands.recordCraftApproval = record as never;
  return { seam, product, blank, brief, screens, notes, plan, pages, save, record };
}
type World = Awaited<ReturnType<typeof world>>;

function open(w: World, path: string) {
  const target = createMemoryTarget(`#/s/${SPACE}${path}`);
  render(<GateApp seam={w.seam} routerTarget={target} />);
  return target;
}
const at = (target: ReturnType<typeof createMemoryTarget>, path: string) => waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}${path}`));
const title = () => document.querySelector('.mobile-header__title')?.textContent;
const back = () => fireEvent.click(screen.getByTestId('mobile-header-back'));
const box = () => within(screen.getByTestId('cpo-approval-1'));
const button = (name: string | RegExp) => box().getByRole('button', { name });
const waiting = () => waitFor(() => expect(button('Approve')).toBeTruthy());
/** A page is on the screen, and the overview is not. */
const reading = async (name: string) => {
  await waitFor(() => expect(title()).toBe(name));
  expect(screen.queryByTestId('product-overview')).toBeNull();
};

describe('the way in', () => {
  it('is in the drawer: the home lists the crafts, what waits for a person first, and offers nothing a phone cannot do', async () => {
    const w = await world();
    const target = open(w, '/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByTestId('mobile-drawer-craft'));
    await at(target, '/craft');
    const cards = await screen.findAllByTestId('dsh-card');
    /* The other craft was made later: what waits still comes first. */
    expect(cards.map((card) => card.querySelector('.dsh-card__name')!.textContent)).toEqual(expect.arrayContaining(['Pricing launch']));
    expect(cards[0]!.textContent).toContain('Observability dashboard');
    expect(cards[0]!.textContent).toContain('Step 2 of 10, Design');
    expect(cards[0]!.textContent).toContain('Waiting for you: Approve the prototype');
    expect(screen.queryByRole('button', { name: /New craft/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
    fireEvent.click(cards[0]!);
    await at(target, `/craft/${w.product}`);
    await waiting();
    expect(title()).toBe('Observability dashboard');
    expect(screen.getAllByTestId('cpo-step')).toHaveLength(10);
    back();
    await at(target, '/craft');
    expect(title()).toBe('Craft');
  });

  it('is in the bell: the request opens its craft, where it is answered', async () => {
    const w = await world();
    const target = open(w, '/inbox');
    fireEvent.click(await screen.findByTestId('attention-phone-button'));
    const row = within(await screen.findByTestId('attention-list-row'));
    expect(row.queryByText(/on a computer/)).toBeNull();
    fireEvent.click(row.getByTestId('attention-open'));
    await at(target, `/craft/${w.product}`);
    await waiting();
    expect(screen.queryByTestId('attention-phone-sheet')).toBeNull();
    back();
    await at(target, '/inbox');
  });

  it('is any link to a craft, which leaves no second step for Back', async () => {
    const w = await world();
    for (const link of [`/e/${w.product}`, `/e/${w.product}?origin=crafts`]) {
      const target = open(w, link);
      await at(target, `/craft/${w.product}`);
      await waiting();
      expect(target.entries).toHaveLength(1);
      cleanup();
      resetNav();
      resetPhoneHistory();
      screenStackStore.getState().clearAll();
    }
  });
});

describe('a page of a craft', () => {
  it('opens over the craft with its own name and address, and Back leads back to where the person was', async () => {
    const w = await world();
    await w.save(w.brief, { body: 'See what every agent does.' });
    const target = open(w, `/craft/${w.product}`);
    await waiting();
    const overview = screen.getByTestId('product-overview');
    overview.scrollTop = 240;
    fireEvent.scroll(overview);
    await new Promise((done) => requestAnimationFrame(done));
    fireEvent.click(within(screen.getAllByTestId('cpo-step')[0]!).getByRole('button', { name: 'Brief' }));
    await at(target, `/craft/${w.product}/${w.brief}`);
    await reading('What we build');
    expect(await screen.findByText('See what every agent does.')).toBeTruthy();
    back();
    await at(target, `/craft/${w.product}`);
    await waiting();
    await waitFor(() => expect(screen.getByTestId('product-overview').scrollTop).toBe(240));
  });

  it('that was opened by a link has a way up: to its craft, and from there to the crafts', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.product}/${w.screens}`);
    await reading('First screens');
    fireEvent.click(screen.getByRole('button', { name: 'Up to the craft' }));
    await at(target, `/craft/${w.product}`);
    await waiting();
    fireEvent.click(screen.getByRole('button', { name: 'Up to Crafts' }));
    await at(target, '/craft');
    expect(target.entries).toHaveLength(1);
    expect(await screen.findByTestId('crafts-home')).toBeTruthy();
    expect(screen.queryByTestId('mobile-header-back')).toBeNull();
  });

  it('is there to be read: what equips it for work stays on its own page', async () => {
    const w = await world();
    const catalog = vi.fn(async (_target?: string) => ({ servers: [], defaults: [], canRegister: false, canAttach: true }));
    Object.assign(w.seam, { mcp: () => ({ catalog }) });
    await w.save(w.brief, { body: 'See what every agent does.' });
    open(w, `/craft/${w.product}/${w.brief}`);
    expect(await screen.findByText('See what every agent does.')).toBeTruthy();
    expect(catalog.mock.calls.flat()).not.toContain(w.brief);
    cleanup();
    resetNav();
    open(w, `/e/${w.brief}`);
    expect(await screen.findByRole('region', { name: 'Entity connectors' })).toBeTruthy();
  });

  it('that is a plan opens as its outline, with the drawing one press away, and a step of it in a sheet', async () => {
    const w = await world();
    open(w, `/craft/${w.blank}/${w.plan}`);
    await reading('Launch plan');
    const outline = within(await screen.findByTestId('crf-outline'));
    /* No Table: eight columns have no room, and the outline says the same. */
    expect(screen.getAllByRole('radio').map((el) => [el.textContent, el.getAttribute('aria-checked')])).toEqual([['Flow', 'false'], ['Lanes', 'false'], ['Outline', 'true']]);
    fireEvent.click(outline.getByRole('button', { name: /Build the API/ }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Details' }));
    expect(sheet.getByRole('heading', { name: 'Build the API' })).toBeTruthy();
    expect(sheet.getByText('Read only')).toBeTruthy();
    /* One way to close it. */
    expect(sheet.getAllByRole('button').map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual(['Close sheet', 'Ask about this', expect.stringContaining('Ana')]);
    fireEvent.click(sheet.getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Details' })).toBeNull());
    fireEvent.click(screen.getByRole('radio', { name: 'Flow' }));
    expect(screen.queryByTestId('crf-outline')).toBeNull();
  });

  it('that was taken out says so, and leads to the craft', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.product}/${w.notes}`);
    await reading('Interview notes');
    w.pages.set(w.product, [w.brief, w.screens]);
    await w.save(w.product);
    fireEvent.click(await screen.findByRole('button', { name: 'Open the craft' }));
    await at(target, `/craft/${w.product}`);
    await waiting();
  });
});

describe('an approval on a phone', () => {
  it('is answered in place, about the versions on the screen', async () => {
    const w = await world();
    open(w, `/craft/${w.product}`);
    await waiting();
    fireEvent.click(button('Approve'));
    await waitFor(() => expect(screen.getByTestId('cpo-approval-1').textContent).toContain('You approved the prototype.'));
    expect(w.record).toHaveBeenCalledWith(w.product, expect.objectContaining({
      approval: 1, decision: 'approved', pages: [{ role: 'brief', entityId: w.brief, version: 1 }, { role: 'prototype', entityId: w.screens, version: 1 }],
    }));
  });

  it('keeps the note, and what the box first showed, while the person reads a page of it', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.product}`);
    await waiting();
    fireEvent.click(button('Ask for changes'));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'On the second screen the ' } });
    fireEvent.click(button('Prototype'));
    await reading('First screens');
    await w.save(w.screens, { body: 'Phone first.' });
    back();
    await at(target, `/craft/${w.product}`);
    await waitFor(() => expect(box().getByRole('textbox')).toHaveProperty('value', 'On the second screen the '));
    await waitFor(() => expect(box().getByRole('alert').textContent).toContain('Prototype is now version 2.'));
    fireEvent.click(button('Cancel'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(button('I looked at it'));
    await waiting();
  });

  it('keeps them also when the person leaves the craft and comes back: here every link leaves it', async () => {
    const w = await world();
    const target = open(w, '/craft');
    fireEvent.click((await screen.findAllByTestId('dsh-card'))[0]!);
    await waiting();
    fireEvent.click(button('Ask for changes'));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    back();
    await at(target, '/craft');
    await w.save(w.brief, { body: 'See it on a phone.' });
    fireEvent.click((await screen.findAllByTestId('dsh-card'))[0]!);
    await waitFor(() => expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers'));
    expect(box().getByRole('alert').textContent).toContain('Brief is now version 2.');
  });

  it('after a no, puts the note in the chat, which stands over the craft, for the person to send', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.product}`);
    await waiting();
    fireEvent.click(button('Ask for changes'));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    fireEvent.click(button('Ask for changes'));
    fireEvent.click(await waitFor(() => button('Put it in the chat')));
    const sheet = within(await screen.findByRole('dialog', { name: 'Chat' }));
    const words = 'I asked for changes to the prototype: Bigger numbers';
    await waitFor(() => expect(sheet.getByLabelText('Message the chat agent', { selector: 'textarea' })).toHaveProperty('value', words));
    await waitFor(() => expect(sheet.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(sheet.getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat' })).toBeNull());
    expect(target.getHash()).toBe(`#/s/${SPACE}/craft/${w.product}`);
    expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy();
  });
});

it('a blank craft opens on its pages, in their order', async () => {
  const w = await world();
  const target = open(w, `/craft/${w.blank}`);
  const rows = within(await screen.findByRole('list', { name: 'Pages of Pricing launch' })).getAllByRole('button');
  expect(rows.map((row) => row.querySelector('.pl-t')!.textContent)).toEqual(['Interview notes', 'What we build', 'Launch plan']);
  expect(screen.queryByTestId('product-overview')).toBeNull();
  fireEvent.click(rows[1]!);
  await at(target, `/craft/${w.blank}/${w.brief}`);
  await reading('What we build');
});
