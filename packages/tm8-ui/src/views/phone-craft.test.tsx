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
import { olderPages } from './PageAge';

const SPACE = FIXTURE_SPACE_ID as SpaceId;
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
  resetNav();
  resetPhoneHistory();
  screenStackStore.getState().clearAll();
  olderPages.setState({ ids: [] });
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
      /* As a node sends them: a page's row, without its text. */
      const rows = await Promise.all(held.map(async (page, i) => {
        const { content: _text, ...row } = await entity(page);
        return { ...row, pagePosition: i + 1 };
      }));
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

/** This phone cannot read the entity, until the function it returns is called. */
function outOfReach(w: World, entity: EntityId) {
  const read = w.seam.entity;
  let down = true;
  w.seam.entity = (async (id: EntityId) => { if (down && id === entity) throw new Error('no connection'); return read(id); }) as typeof read;
  return () => { down = false; };
}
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
/** From the home into the product. */
const enter = async () => fireEvent.click(within(await screen.findByTestId('dsh-product')).getByRole('button'));
/** A page is on the screen, and the overview is not. */
const reading = async (name: string) => {
  await waitFor(() => expect(title()).toBe(name));
  expect(screen.queryByTestId('product-overview')).toBeNull();
};

describe('the way in', () => {
  it('is in the drawer: the home begins with what waits for the person, and that line leads to the approval', async () => {
    const w = await world();
    const target = open(w, '/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByTestId('mobile-drawer-craft'));
    await at(target, '/craft');
    const waits = await screen.findByTestId('dsh-wait');
    expect(waits.textContent).toContain('Approve the prototypeObservability dashboard');
    expect(screen.getByTestId('dsh-product').textContent).toContain('Waiting for youStep 2 of 10, Design');
    expect(screen.getAllByTestId('dsh-craft').map((row) => row.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Pricing launch')]));
    /* It offers nothing a phone cannot do. */
    expect(screen.queryByRole('button', { name: /New craft|^More for/ })).toBeNull();
    fireEvent.click(waits);
    await at(target, `/craft/${w.product}`);
    await waiting();
    expect(title()).toBe('Observability dashboard');
    expect(screen.getAllByTestId('cpo-step')).toHaveLength(10);
    back();
    await at(target, '/craft');
    expect(title()).toBe('Craft');
    await enter();
    await at(target, `/craft/${w.product}`);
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
    const target = open(w, `/e/${w.product}`);
    await at(target, `/craft/${w.product}`);
    await waiting();
    expect(target.entries).toHaveLength(1);
  });

  it('is a row of the list of crafts, which offers to make one only where it can be made', async () => {
    const w = await world();
    const target = open(w, '/k/crafts');
    fireEvent.click(await screen.findByText('Observability dashboard'));
    await at(target, `/craft/${w.product}`);
    await waiting();
    back();
    await at(target, '/k/crafts');
    await screen.findByText('Observability dashboard');
    expect(screen.queryByRole('button', { name: /new craft/i })).toBeNull();
  });
});

describe('the bell', () => {
  /** A form for the notes waits: it counts on the notes, and Open leads to the form, which this phone has not read. */
  async function asked() {
    const w = await world();
    const form = w.plan;
    const system = w.seam.attentionRequests.bind(w.seam);
    w.seam.attentionRequests = (async (input: Parameters<typeof system>[0]) => {
      const read = await system(input);
      return { ...read, items: read.items.map((row) => ({ ...row, id: 'ask-2', entityId: form, rootId: w.notes, signal: 'form', actionType: 'decide', reason: 'Which one?' })) };
    }) as typeof w.seam.attentionRequests;
    const read = w.seam.entity;
    const answers: ((how: 'now' | 'fails') => void)[] = [];
    w.seam.entity = ((id: EntityId) => (id !== form ? read(id) : new Promise((done, fail) => {
      answers.push((how) => (how === 'now' ? done(read(id)) : fail(new Error('no connection'))));
    }))) as typeof w.seam.entity;
    const target = open(w, '/inbox');
    const press = async () => {
      if (!screen.queryByTestId('attention-phone-sheet')) fireEvent.click(await screen.findByTestId('attention-phone-button'));
      const before = answers.length;
      fireEvent.click(within(await screen.findByTestId('attention-list-row')).getByTestId('attention-open'));
      await waitFor(() => expect(answers.length).toBeGreaterThan(before));
      return (how: 'now' | 'fails') => act(async () => answers.at(-1)!(how));
    };
    return { w, form, target, press };
  }

  it('reads what a request leads to when the phone does not know it, and says when that fails', async () => {
    const { form, target, press } = await asked();
    const answer = await press();
    await answer('fails');
    /* The sheet is still there, and the notice is not behind it: it is heard, and can be put away. */
    expect((await screen.findByText('That could not be opened')).closest('[inert]')).toBeNull();
    expect(target.getHash()).toBe(`#/s/${SPACE}/inbox`);
    const again = await press();
    await again('now');
    await at(target, `/e/${form}?origin=graphs`);
    expect(screen.queryByTestId('attention-phone-sheet')).toBeNull();
    back();
    await at(target, '/inbox');
  });

  it('opens nothing once the person has closed it', async () => {
    const { target, press } = await asked();
    const answer = await press();
    fireEvent.click(screen.getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByTestId('attention-phone-sheet')).toBeNull());
    await answer('now');
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(target.getHash()).toBe(`#/s/${SPACE}/inbox`);
  });

  it('leads from a page back to its craft, also in a browser that takes one Back at a time', async () => {
    const w = await world();
    /* WebKit: of two calls in one task the later one takes the place of the first. */
    const real = History.prototype.back;
    let due = false;
    vi.spyOn(History.prototype, 'back').mockImplementation(function back(this: History) {
      if (due) return;
      due = true;
      setTimeout(() => { due = false; real.call(this); }, 0);
    });
    const here = (path: string) => waitFor(() => expect(window.location.hash).toBe(`#/s/${SPACE}${path}`));
    window.location.hash = `#/s/${SPACE}/craft/${w.product}`;
    render(<GateApp seam={w.seam} />);
    await waiting();
    fireEvent.click(button('Brief'));
    await here(`/craft/${w.product}/${w.brief}`);
    await reading('What we build');
    fireEvent.click(await screen.findByTestId('attention-phone-button'));
    fireEvent.click(within(await screen.findByTestId('attention-list-row')).getByTestId('attention-open'));
    await here(`/craft/${w.product}`);
    await waiting();
    expect(screen.queryByTestId('attention-phone-sheet')).toBeNull();
  });
});

describe('the craft’s own page', () => {
  it('is one press away: what it is for, its links and messages, and what can be done with it', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.product}`);
    await waiting();
    fireEvent.click(screen.getByRole('button', { name: /^About this craft/ }));
    await at(target, `/e/${w.product}?origin=crafts`);
    expect(await screen.findByTestId('phone-entity-page')).toBeTruthy();
    expect(screen.getByTestId('phone-linked')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'More' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /new craft/i })).toBeNull();
    back();
    await at(target, `/craft/${w.product}`);
    await waiting();
  });

  it('is there for a blank craft too, and for one with no pages', async () => {
    const w = await world();
    w.pages.set(w.blank, []);
    open(w, `/craft/${w.blank}`);
    await screen.findByText('No pages yet. They are made on a computer.');
    expect(screen.getByRole('button', { name: /^About this craft/ })).toBeTruthy();
  });
});

describe('a page of a craft', () => {
  /** The prototype is on the screen when it is saved, and the newer text cannot be read before `connect`. */
  async function older() {
    const w = await world();
    await w.save(w.screens, { body: 'First text.' });
    const target = open(w, `/craft/${w.product}/${w.screens}`);
    expect(await screen.findByText('First text.')).toBeTruthy();
    const connect = outOfReach(w, w.screens);
    await w.save(w.screens, { body: 'Second text.' });
    expect(await screen.findByText('This is an older version.')).toBeTruthy();
    expect(screen.getByText('First text.')).toBeTruthy();
    return { w, target, connect };
  }
  const asks = async () => {
    await waitFor(() => expect(button('I looked at it')).toBeTruthy());
    expect(box().getByRole('alert').textContent).toContain('Prototype is now version 3.');
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
  };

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

  /** The connectors that stand over the brief, where it is opened. */
  async function connectorsOver(shell: 'mobile' | 'desktop', path: (w: World) => string) {
    window.localStorage.setItem(SHELL_OVERRIDE_KEY, shell);
    const w = await world();
    Object.assign(w.seam, { mcp: () => ({ catalog: async () => ({ servers: [], defaults: [], canRegister: false, canAttach: true }) }) });
    await w.save(w.brief, { body: 'See what every agent does.' });
    open(w, path(w));
    expect(await screen.findByText('See what every agent does.')).toBeTruthy();
    await act(async () => { await new Promise((done) => setTimeout(done, 100)); });
    return screen.queryByRole('region', { name: 'Entity connectors' });
  }
  /* On a computer the strip beside it has them. A Work tab shows a page with the same body. */
  it.each(['mobile', 'desktop'] as const)('is there to be read (%s): no connectors stand over it', async (shell) => {
    expect(await connectorsOver(shell, ({ product, brief }) => `/craft/${product}/${brief}`)).toBeNull();
  });
  it('has its connectors two presses away on its own page: More, then Connectors. They do not stand over it there either', async () => {
    expect(await connectorsOver('mobile', ({ brief }) => `/e/${brief}`)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Connectors' }));
    expect(await screen.findByRole('region', { name: 'Entity connectors' })).toBeTruthy();
  });

  it('that is older than the craft says says so, and its approval asks for a look before a yes', async () => {
    const { w, target, connect } = await older();
    /* The box never showed another version, and still no yes is offered for a text this phone did not show. */
    fireEvent.click(screen.getByRole('button', { name: 'Up to the craft' }));
    await asks();
    /* Whoever looked at it elsewhere may say so. This phone shows the old text once more: it asks once more. */
    fireEvent.click(button('I looked at it'));
    await waiting();
    fireEvent.click(button('Prototype'));
    expect(await screen.findByText('First text.')).toBeTruthy();
    back();
    await asks();
    fireEvent.click(button('Prototype'));
    await reading('First screens');
    const retry = await screen.findByRole('button', { name: 'Retry' });
    connect();
    fireEvent.click(retry);
    expect(await screen.findByText('Second text.')).toBeTruthy();
    expect(screen.queryByText('This is an older version.')).toBeNull();
    back();
    await at(target, `/craft/${w.product}`);
    await waiting();
  }, 20_000);

  it('that is older says so on a computer too, and comes by itself when the network is back', async () => {
    window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'desktop');
    const { connect } = await older();
    const overview = screen.getAllByRole('tab', { name: 'Overview' })[0]!;
    fireEvent.click(overview);
    await asks();
    fireEvent.click(button('I looked at it'));
    await waiting();
    fireEvent.click(button('Prototype'));
    await screen.findByText('First text.');
    fireEvent.click(overview);
    await asks();
    fireEvent.click(button('Prototype'));
    await screen.findByText('This is an older version.');
    connect();
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByText('Second text.')).toBeTruthy();
    fireEvent.click(overview);
    await waiting();
  }, 20_000);

  it('that this phone holds in an older version is read again, also when no word of the save came', async () => {
    const w = await world();
    await w.save(w.screens, { body: 'First text.' });
    /* A connection that is open and says nothing. */
    let silent = false;
    const listen = w.seam.onEvent.bind(w.seam);
    w.seam.onEvent = (tell) => listen((event) => { if (!silent) tell(event); });
    const target = open(w, '/craft');
    await enter();
    await waiting();
    fireEvent.click(button('Prototype'));
    expect(await screen.findByText('First text.')).toBeTruthy();
    back();
    await waiting();
    back();
    await at(target, '/craft');
    silent = true;
    await w.save(w.screens, { body: 'Second text.' });
    await enter();
    fireEvent.click(await waitFor(() => button('Prototype')));
    expect(await screen.findByText('Second text.', undefined, { timeout: 4000 })).toBeTruthy();
  });

  it('that cannot be read says so, and comes with Retry or when the network is back', async () => {
    const w = await world();
    await w.save(w.brief, { body: 'See what every agent does.' });
    const connectBrief = outOfReach(w, w.brief);
    const target = open(w, `/craft/${w.product}/${w.brief}`);
    expect(await screen.findByText('This page could not be read.')).toBeTruthy();
    connectBrief();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('See what every agent does.')).toBeTruthy();
    /* A graph is read by its own page. It comes by itself. */
    const connectPlan = outOfReach(w, w.plan);
    act(() => target.setHash(`#/s/${SPACE}/craft/${w.blank}/${w.plan}`));
    expect(await screen.findByText('This graph could not be read.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    connectPlan();
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByTestId('crf-outline')).toBeTruthy();
  });

  it('that is a craft shows that craft, and a page of it leads back there', async () => {
    const w = await world();
    w.pages.set(w.blank, [w.product, w.notes]);
    const target = open(w, `/craft/${w.blank}`);
    fireEvent.click(await screen.findByRole('button', { name: /^Observability dashboard/ }));
    await at(target, `/craft/${w.blank}/${w.product}`);
    await waiting();
    expect(title()).toBe('Observability dashboard');
    fireEvent.click(button('Brief'));
    await at(target, `/craft/${w.product}/${w.brief}`);
    await reading('What we build');
    back();
    await at(target, `/craft/${w.blank}/${w.product}`);
    await waiting();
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

  it('that is a plan: asking about a step closes its details, so one Back from the chat is the plan', async () => {
    const w = await world();
    const target = open(w, `/craft/${w.blank}/${w.plan}`);
    fireEvent.click(within(await screen.findByTestId('crf-outline')).getByRole('button', { name: /Build the API/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Details' })).getByRole('button', { name: 'Ask about this' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Chat' }));
    expect(screen.queryByRole('dialog', { name: 'Details' })).toBeNull();
    const words = async () => (await waitFor(() => sheet.getByLabelText<HTMLTextAreaElement>('Message the chat agent', { selector: 'textarea' }))).value;
    await waitFor(async () => expect(await words()).toContain('Build the API'));
    fireEvent.click(sheet.getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(target.getHash()).toBe(`#/s/${SPACE}/craft/${w.blank}/${w.plan}`);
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
    await enter();
    await waiting();
    fireEvent.click(button('Ask for changes'));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    back();
    await at(target, '/craft');
    await w.save(w.brief, { body: 'See it on a phone.' });
    await enter();
    await waitFor(() => expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers'));
    expect(box().getByRole('alert').textContent).toContain('Brief is now version 2.');
  });

  it('that is on its way when the person leaves is not sent twice: the craft says so, and a notice when it is there', async () => {
    const w = await world();
    const recorded = w.record.getMockImplementation()!;
    let arrive: () => void = () => undefined;
    w.record.mockImplementation((...given) => new Promise((done) => { arrive = () => done(recorded(...given)); }));
    const target = open(w, '/craft');
    await enter();
    await waiting();
    fireEvent.click(button('Ask for changes'));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    fireEvent.click(button('Ask for changes'));
    back();
    await at(target, '/craft');
    await enter();
    const sending = await waitFor(() => button('Sending…'));
    expect(sending).toHaveProperty('disabled', true);
    expect(button('Cancel')).toHaveProperty('disabled', true);
    expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers');
    back();
    await at(target, '/craft');
    await act(async () => arrive());
    expect(await screen.findByText('Approve the prototype: your answer was recorded.')).toBeTruthy();
    await enter();
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    expect(box().queryByRole('textbox')).toBeNull();
    expect(w.record).toHaveBeenCalledTimes(1);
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

it('a craft that cannot be read says so, and comes with Retry', async () => {
  const w = await world();
  const connect = outOfReach(w, w.blank);
  open(w, `/craft/${w.blank}`);
  expect(await screen.findByText('This craft could not be read.')).toBeTruthy();
  connect();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('list', { name: 'Pages of Pricing launch' })).toBeTruthy();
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
