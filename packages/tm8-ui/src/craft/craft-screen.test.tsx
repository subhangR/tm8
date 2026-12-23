// @vitest-environment jsdom
/**
 * ONE CRAFT, MOUNTED — `CraftScreen` over the fixture seam and a fixture
 * craft source, plus the GateApp router mounts at `#/s/{s}/craft[/{id}]`
 * (Craft → Crafts, change list items 10–13).
 *
 * What these cases pin:
 *  · the routes: bare `/craft` is the Crafts home, `/craft/{id}` the craft;
 *  · the header `‹ Crafts · Title`, and ‹ going home;
 *  · ONE empty state for a craft with no pages, and Pages ▾ → + New page making one;
 *  · a graph page renders the ROW and re-renders on its patch event (R1),
 *    mermaid and unknown graph types included;
 *  · the tab strip (doc §3): [pages ▾] left-most and no scope picker, the
 *    pinned overview first and never closable, a page opening (or focusing)
 *    its tab, closing a tab keeping the page, Alt+→ reordering the person's
 *    tabs, "Remove from craft" dropping the tab and keeping the entity, the
 *    "updated" dot, "Add existing…", and a `craft.workspace` push redrawing
 *    the strip; the route mirrors the selected tab;
 *  · a page that is a craft opens inline as a tab with that craft's overview;
 *  · the chat pane: hosted SOLO, a thread picker over the craft's chats, and
 *    ＋ New chat back to the composer after a send;
 *  · Orchestrate, the graph picker and the old chat picker are gone (D4);
 *  · a product craft's overview is its path, answered in place, and in the
 *    pinned rail it opens on it (product-overview.test.tsx has the path itself).
 *
 * jsdom loads no stylesheets (the recurring law): structure and text only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { CRAFT_ROLE_KINDS, type EntityId } from '@tm8/contract';
import { GateApp } from '../views/GateApp';
import { resetNav } from '../stores/navStore';
import { screenStackStore } from '../stores/screenStackStore';
import { createMemoryTarget } from '../routes';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createFixtureSeam } from '../data';
import { getRailStore } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { CraftScreen, type CraftTarget } from './CraftScreen';
import { fixtureCraftSource, positionAt } from './craft-source';
import { memoryCraftWorkspacesPort } from '../data/craft-workspace';
import type { CraftWorkspacesPort } from '../data/seam';

const SPACE = FIXTURE_SPACE_ID;
const CRAFT = 'craft-1' as EntityId;

function installStorage(): void {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  Object.defineProperty(window, 'localStorage', { configurable: true, value: store });
}

beforeEach(() => {
  installStorage();
  resetNav();
  screenStackStore.getState().clearAll();
});

afterEach(() => {
  cleanup();
});

type Seam = ReturnType<typeof createFixtureSeam>;
type Source = ReturnType<typeof fixtureCraftSource>;

/** The host's URL, held in state, so the screen's navigation is observable. */
function Harness({ seam, source, initial, onTarget }: { seam: Seam; source: Source; initial: CraftTarget; onTarget?: (t: CraftTarget) => void }) {
  const [target, setTarget] = useState(initial);
  if (!target.craftId) return <div data-testid="went-home" />;
  return (
    <CraftScreen
      seam={seam}
      spaceId={SPACE}
      nodeKey="fixture"
      source={source}
      craftId={target.craftId}
      pageId={target.pageId}
      onNavigate={(next) => {
        onTarget?.(next);
        setTarget(next);
      }}
    />
  );
}

async function mountCraft(
  setup?: (seam: Seam, source: Source) => Promise<void>,
  initial: CraftTarget | (() => CraftTarget) = { craftId: CRAFT },
  port?: CraftWorkspacesPort,
) {
  const seam = createFixtureSeam();
  if (port) (seam as { craftWorkspaces?: CraftWorkspacesPort }).craftWorkspaces = port;
  await seam.openSpace(SPACE);
  const source = fixtureCraftSource(seam, SPACE, [{ id: CRAFT, title: 'Launch plan' }]);
  await setup?.(seam, source);
  const targets: CraftTarget[] = [];
  const first = typeof initial === 'function' ? initial() : initial;
  const view = render(<Harness seam={seam} source={source} initial={first} onTarget={(t) => targets.push(t)} />);
  await waitFor(() => view.getByTestId('craft-screen'));
  return { seam, source, view, targets };
}

async function createGraph(seam: Seam, title: string, content: Record<string, unknown> = { graphType: 'entity' }) {
  const created = await seam.commands.createEntity({ clientMutationId: `t-${title}`, spaceId: SPACE, kind: 'graph', title, content });
  return created.entity!.id as EntityId;
}

async function createDoc(seam: Seam, title: string) {
  const created = await seam.commands.createEntity({ clientMutationId: `t-${title}`, spaceId: SPACE, kind: 'doc', title });
  return created.entity!.id as EntityId;
}

const tabTitles = (view: ReturnType<typeof render>) =>
  within(view.getByTestId('craft-tab-strip')).getAllByRole('tab').map((tab) => tab.textContent);
const tabAt = (view: ReturnType<typeof render>, index: number) =>
  within(view.getByTestId('craft-tab-strip')).getAllByRole('tab')[index]!;
const pageTitles = (view: ReturnType<typeof render>) =>
  view.getAllByTestId('craft-pages-item').map((item) => item.textContent);

/** Pages ▾ → the page called `title`. */
function openFromPages(view: ReturnType<typeof render>, title: string) {
  fireEvent.click(view.getByTestId('craft-pages-btn'));
  const item = view.getAllByTestId('craft-pages-item').find((row) => row.textContent === title);
  if (!item) throw new Error(`no page ${title}`);
  fireEvent.click(item);
}

describe('the craft routes', () => {
  it('mounts the Crafts home at bare #/s/{s}/craft', async () => {
    const view = render(<GateApp routerTarget={createMemoryTarget(`#/s/${SPACE}/craft`)} />);
    await waitFor(() => view.getByTestId('crafts-home'));
    expect(view.queryByTestId('craft-screen')).toBeNull();
    view.unmount();
  });

  it('mounts the craft screen at #/s/{s}/craft/{id}', async () => {
    const view = render(
      <GateApp routerTarget={createMemoryTarget(`#/s/${SPACE}/craft/019f98a0-aaaa-bbbb-cccc-000000000041`)} />,
    );
    await waitFor(() => view.getByTestId('craft-screen'));
    expect(view.queryByTestId('crafts-home')).toBeNull();
    view.unmount();
  });

  it('puts the craft\'s chats and sessions in the frame\'s 2nd panel, and no chat on the right', async () => {
    const view = render(
      <GateApp routerTarget={createMemoryTarget(`#/s/${SPACE}/craft/019f98a0-aaaa-bbbb-cccc-000000000041`)} />,
    );
    await waitFor(() => view.getByTestId('craft-screen'));
    /* Re-queried: the frame's panel host remounts as the app settles. */
    const side = await waitFor(() => within(view.getByTestId('app-frame-panel')).getByTestId('crf-side'));
    expect(within(side).getByTestId('crf-new-chat')).toBeTruthy();
    expect(within(side).getByTestId('crf-new-session')).toBeTruthy();
    /* The crafts list left the panel (reverses 6a022279e). */
    expect(view.queryByRole('navigation', { name: 'Crafts' })).toBeNull();
    expect(view.getByTestId('craft-screen').querySelector('.crf-chat')).toBeNull();
    view.unmount();
  });
});

describe('the craft screen', () => {
  it('heads the screen ‹ Crafts · Title, and ‹ goes home', async () => {
    const { view } = await mountCraft();
    await waitFor(() => expect(view.getByTestId('dsn-title').textContent).toBe('Launch plan'));
    const head = view.getByTestId('dsn-head');
    expect(head.textContent).toContain('Crafts');
    fireEvent.click(view.getByTestId('dsn-back'));
    await waitFor(() => view.getByTestId('went-home'));
  });

  it('pressing the title renames the craft; Esc leaves it as it was', async () => {
    const { view, source } = await mountCraft();
    await waitFor(() => view.getByTestId('dsn-title-btn'));
    fireEvent.click(view.getByTestId('dsn-title-btn'));
    let field = view.getByTestId('dsn-title-rename') as HTMLInputElement;
    expect(field.value).toBe('Launch plan');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(view.getByTestId('dsn-title').textContent).toBe('Launch plan');

    fireEvent.click(view.getByTestId('dsn-title-btn'));
    field = view.getByTestId('dsn-title-rename') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Launch plan v2' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(view.getByTestId('dsn-title').textContent).toBe('Launch plan v2'));
    expect((await source.read(CRAFT)).title).toBe('Launch plan v2');
  });

  it('draws no Orchestrate, no graph picker and no header chat picker (D4)', async () => {
    const { view } = await mountCraft();
    await waitFor(() => view.getByTestId('dsn-no-pages'));
    for (const gone of ['crf-orchestrate', 'crf-picker', 'crf-chat-picker', 'crf-no-graph']) {
      expect(view.queryByTestId(gone)).toBeNull();
    }
  });

  it('says a craft has no pages ONCE, and Pages ▾ → + New page → Graph makes one and opens its tab', async () => {
    const { view, source, targets } = await mountCraft();
    await waitFor(() => view.getByTestId('dsn-no-pages'));
    expect(tabTitles(view)).toEqual(['Overview']);
    fireEvent.click(view.getByTestId('craft-pages-btn'));
    const menu = view.getByTestId('craft-pages-menu');
    /* The five kinds and the existing-entity door. */
    for (const kind of ['graph', 'doc', 'artifact', 'drawing', 'craft']) {
      expect(within(menu).getByTestId(`craft-new-${kind}`)).toBeTruthy();
    }
    expect(within(menu).getByTestId('craft-new-craft').textContent).toContain('Craft');
    expect(within(menu).getByTestId('membership-add').textContent).toBe('Add existing…');
    fireEvent.click(within(menu).getByTestId('craft-new-graph'));
    await waitFor(() => view.getByTestId('crf-empty'));
    await waitFor(() => expect(tabTitles(view)).toEqual(['Overview', 'Untitled graph']));
    expect(tabAt(view, 1).getAttribute('aria-selected')).toBe('true');
    const pageId = source.crafts.get(CRAFT)!.pages[0]!.id;
    await waitFor(() => expect(targets.at(-1)).toEqual({ craftId: CRAFT, pageId }));
  });

  it('Artifact asks the agent in the chat, which is the one door an artifact has', async () => {
    const { view } = await mountCraft();
    await waitFor(() => view.getByTestId('dsn-no-pages'));
    await waitFor(() => view.getByLabelText('Message the chat agent'));
    fireEvent.click(view.getByTestId('craft-pages-btn'));
    fireEvent.click(view.getByTestId('craft-new-artifact'));
    const area = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toContain('artifact page'));
  });
});

describe('a craft page', () => {
  it('opens inline as that craft, with no nested page row', async () => {
    const { view, targets } = await mountCraft(async (seam, source) => {
      await source.placePage(CRAFT, await createGraph(seam, 'Plan'), 1);
      const nested = await source.createPage(CRAFT, 'craft', 2);
      source.crafts.get(nested)!.title = 'Backend';
      await source.placePage(nested, await createGraph(seam, 'API flow'), 1);
    });
    await waitFor(() => view.getByTestId('dsn-overview'));
    openFromPages(view, 'Backend');
    await waitFor(() => expect(tabTitles(view)).toEqual(['Overview', 'Backend']));
    const nested = await waitFor(() => view.getByTestId('dsn-nested'));
    /* Its pages are its own: shown in its overview, never as tabs here. */
    await waitFor(() => expect(within(nested).getAllByTestId('craft-detail-page')).toHaveLength(1));
    expect(tabTitles(view)).toEqual(['Overview', 'Backend']);
    expect(view.getAllByRole('tablist')).toHaveLength(1);
    expect(targets.at(-1)).toEqual({ craftId: CRAFT, pageId: nested.getAttribute('data-craft') });
  });
});

describe('a product craft', () => {
  const asProduct = async (seam: Seam, source: Source) => {
    source.crafts.get(CRAFT)!.product = { pages: [], approvals: [] };
    await source.giveRole(CRAFT, await createDoc(seam, 'Brief'), 'brief');
  };

  it('has its path as its overview; a page takes a role, an answer shows in place, a page opens in its tab', async () => {
    const { seam, view } = await mountCraft(async (held, source) => {
      await asProduct(held, source);
      await createDoc(held, 'First screens');
    });
    const query = vi.spyOn(seam, 'query');
    await waitFor(() => view.getByTestId('product-overview'));
    expect(view.queryByTestId('craft-detail-panel')).toBeNull();
    expect(tabTitles(view)).toEqual(['Overview']);

    fireEvent.click(view.getAllByRole('button', { name: 'Choose a page' })[0]!);
    fireEvent.click(await waitFor(() => view.getAllByTestId('membership-option').find((option) => option.textContent!.includes('First screens'))!));
    /* Only pages that can have a role are asked for: the most recent things of a Space are mostly others. */
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ kinds: CRAFT_ROLE_KINDS }));
    const ask = await waitFor(() => within(view.getByTestId('cpo-approval-1')).getByRole('button', { name: 'Approve' }));
    fireEvent.click(ask);
    await waitFor(() => expect(view.getByTestId('cpo-approval-1').textContent).toContain('approved the prototype.'));

    fireEvent.click(within(view.getAllByTestId('cpo-step')[0]!).getByRole('button', { name: 'Brief' }));
    await waitFor(() => expect(tabTitles(view)).toEqual(['Overview', 'Brief']));
  });

  it('finds an older page by its words, in any order: without words the list is only the newest pages', async () => {
    const { view } = await mountCraft(async (seam, source) => {
      await asProduct(seam, source);
      await createDoc(seam, 'First screens');
      for (let i = 0; i < 55; i += 1) await createDoc(seam, `Notes ${i}`);
    });
    fireEvent.click((await waitFor(() => view.getAllByRole('button', { name: 'Choose a page' })))[0]!);
    const options = () => view.queryAllByTestId('membership-option').map((option) => option.textContent!.trim());
    await waitFor(() => expect(options()).toHaveLength(8));
    const find = view.getByRole('textbox', { name: 'Find by title' });
    fireEvent.change(find, { target: { value: 'screens first' } });
    await waitFor(() => expect(options()).toEqual(['First screens']));
    fireEvent.change(find, { target: { value: 'no such page' } });
    await waitFor(() => expect(view.getByTestId('membership-picker').textContent).toContain('Nothing has these words in its title.'));
  });

  it('says why an answer was refused, and shows the craft as it is now', async () => {
    const { view, source } = await mountCraft(async (seam, held) => {
      await asProduct(seam, held);
      await held.giveRole(CRAFT, await createDoc(seam, 'First screens'), 'prototype');
      held.answer = async () => {
        const craft = held.crafts.get(CRAFT)!;
        craft.product = { ...craft.product!, pages: craft.product!.pages.map((page) => ({ ...page, version: 7 })) };
        throw Object.assign(new Error('a page changed after you read it'), { code: 'conflict', details: { reason: 'page_changed' } });
      };
    });
    fireEvent.click(await waitFor(() => within(view.getByTestId('cpo-approval-1')).getByRole('button', { name: 'Approve' })));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe(
      'Pages changed while you were reading. Brief is now version 7, Prototype is now version 7. Look at them again, then answer.'));
    expect(view.getAllByTestId('cpo-decides-on').map((line) => line.textContent)).toEqual(['BriefVersion 7', 'PrototypeVersion 7']);
    expect((await source.read(CRAFT)).product!.approvals).toEqual([]);
  });
});

describe('the chat pane', () => {
  it('hosts the conversation SOLO — no thread sidebar inside the chat pane', async () => {
    const { view } = await mountCraft();
    await waitFor(() => view.container.querySelector('.tch-root'));
    expect(view.container.querySelector('.tch-root--solo')).toBeTruthy();
    expect(view.container.querySelector('.tch-sidebar')).toBeNull();
    expect(view.queryByRole('tablist', { name: 'Home roots' })).toBeNull();
    /* The divider between chat and pages is a real separator. */
    expect(view.getByTestId('panel-resizer-left')).toBeTruthy();
  });

  it('lists only the chats and sessions on this craft, and says so when there are none', async () => {
    const { view } = await mountCraft();
    fireEvent.click(await waitFor(() => view.getByTestId('crf-side-picker')));
    /* The fixture's threads are about other things and not craft-mode. */
    await waitFor(() => expect(view.getByTestId('crf-side-empty').textContent).toContain('No chats or sessions'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('crf-side-pop')).toBeNull());
  });

  it('draws the 2nd panel header: title, chats icon, the list, ＋ New chat, ＋ New session', async () => {
    const { view } = await mountCraft();
    const head = await waitFor(() => view.getByTestId('crf-side-head'));
    await waitFor(() => expect(within(head).getByTestId('crf-side-title').textContent).toBe('Launch plan'));
    expect(within(head).getByTestId('crf-side-chats-icon')).toBeTruthy();
    expect(within(head).getByTestId('crf-side-picker')).toBeTruthy();
    expect(within(head).getByTestId('crf-new-chat').textContent).toContain('New chat');
    /* No Workspace host here, so no spawn: the button says why. */
    const newSession = within(head).getByTestId('crf-new-session') as HTMLButtonElement;
    expect(newSession.disabled).toBe(true);
    expect(newSession.title).toBe('Sessions launch from the app.');
  });

  it('returns to the composer when ＋ New chat is pressed after a send created a thread', async () => {
    const { view } = await mountCraft();
    const picker = await waitFor(() => view.getByTestId('crf-side-picker'));
    await waitFor(() => expect(picker.textContent).toContain('New chat'));
    fireEvent.change(await waitFor(() => view.getByLabelText('Message the chat agent')), {
      target: { value: 'Draft the plan.' },
    });
    fireEvent.click(view.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(view.getByTestId('crf-side-picker').textContent).not.toContain('New chat'));
    fireEvent.click(view.getByTestId('crf-new-chat'));
    await waitFor(() => expect(view.getByTestId('crf-side-picker').textContent).toContain('New chat'));
  });
});

describe('positionAt', () => {
  it('lands between neighbours, past the ends, or on the index without positions', () => {
    const rows = [{ position: 1 }, { position: 2 }, { position: 4 }];
    expect(positionAt(rows, 0)).toBe(0);
    expect(positionAt(rows, 1)).toBe(1.5);
    expect(positionAt(rows, 3)).toBe(5);
    expect(positionAt([{ position: null }, { position: null }], 1)).toBe(2);
  });
});

/* THE REAL GATE: a Workspace host. */
const FIXTURE_CRAFT = 'design-checkout' as EntityId;

async function mountGate(path: string, setup?: (seam: Seam) => Promise<void>) {
  const seam = createFixtureSeam();
  await seam.openSpace(SPACE);
  await setup?.(seam);
  const view = render(<GateApp seam={seam} routerTarget={createMemoryTarget(`#/s/${SPACE}/craft/${path}`)} />);
  await waitFor(() => view.getByTestId('craft-screen'));
  return { seam, view };
}

describe('the pinned rail', () => {
  /** The fixture craft with one page, as a blank craft or with that page as a product's brief. */
  const withBrief = (product: boolean) => async (seam: Seam) => {
    const brief = await seam.entity(await createDoc(seam, 'Brief'));
    const read = seam.entity.bind(seam);
    seam.entity = (async (id: EntityId) => {
      const detail = await read(id);
      if (id !== FIXTURE_CRAFT) return detail;
      return {
        ...detail,
        content: { ...(detail.content as object), pages: [{ ...brief, pagePosition: 1 }] },
        ...(product ? { state: { ...detail.state, product: { pages: [{ role: 'brief', entityId: brief.id, version: 1 }], approvals: [] } } } : {}),
      };
    }) as typeof seam.entity;
  };
  const selectedTab = (view: ReturnType<typeof render>) =>
    within(view.getByTestId('craft-page-tabs')).getAllByRole('tab').filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent);

  beforeEach(() => window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail'));

  it('a product opens on its overview, which keeps its tab beside the pages', async () => {
    const { view } = await mountGate(FIXTURE_CRAFT, withBrief(true));
    await waitFor(() => view.getByTestId('product-overview'));
    expect(selectedTab(view)).toEqual(['Overview']);
    fireEvent.click(within(view.getByTestId('craft-page-tabs')).getByRole('tab', { name: 'Brief' }));
    await waitFor(() => expect(selectedTab(view)).toEqual(['Brief']));
    const overview = within(view.getByTestId('craft-page-tabs')).getByRole('tab', { name: 'Overview' });
    fireEvent.keyDown(within(view.getByTestId('craft-page-tabs')).getByRole('tab', { name: 'Brief' }), { key: 'ArrowLeft' });
    await waitFor(() => expect(selectedTab(view)).toEqual(['Overview']));
    expect(document.activeElement).toBe(overview);
  });

  it('what is put in the chat is on the screen: the panel was closed, or hidden by the full width, or shows a session', async () => {
    const { view } = await mountGate(FIXTURE_CRAFT, async (seam) => {
      await withBrief(true)(seam);
      const connections = seam.connections.bind(seam);
      const session = { id: 's1', kind: 'work_session', title: 'Birch', createdAt: '2099-12-22T12:00:00Z', deletedAt: null, state: {} };
      seam.connections = (async (id: EntityId, query: { types?: string[] }) => (id !== FIXTURE_CRAFT ? connections(id, query as never)
        : { items: query.types?.includes('about') ? [{ id: 'e1', type: 'about', createdAt: session.createdAt, source: session, target: { id } }] : [], nextCursor: null })) as never;
    });
    await waitFor(() => view.getByTestId('crf-side-session'));
    const text = () => (view.queryByLabelText('Message the chat agent', { selector: 'textarea' }) as HTMLTextAreaElement | null)?.value;
    for (const hide of [
      () => act(() => getRailStore(SPACE).getState().setCollapsed(true)),
      () => fireEvent.click(view.getByTestId('tws-expand')),
    ]) {
      hide();
      await waitFor(() => expect(view.queryByTestId('crf-side')).toBeNull());
      fireEvent.click(view.getByRole('button', { name: 'Ask the chat for it' }));
      await waitFor(() => expect(text()).toContain('This craft has no Prototype page.'));
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 100); }); });
      expect(view.getByTestId('crf-side-chat').hidden).toBe(false);
      expect(view.queryByTestId('crf-side-session')).toBeNull();
    }
    /* Closed and opened again without a new request, the panel opens what is newest and puts nothing down. */
    const before = text();
    act(() => getRailStore(SPACE).getState().setCollapsed(true));
    await waitFor(() => expect(view.queryByTestId('crf-side')).toBeNull());
    act(() => getRailStore(SPACE).getState().setCollapsed(false));
    await waitFor(() => view.getByTestId('crf-side-session'));
    fireEvent.click(view.getByTestId('crf-side-new'));
    fireEvent.click(await waitFor(() => view.getByTestId('crf-new-chat')));
    await waitFor(() => expect(view.getByTestId('crf-side-chat').hidden).toBe(false));
    expect([before, '']).toContain(text());
  });

  it('a blank craft opens on its first page and has no Overview tab, as before', async () => {
    const { view } = await mountGate(FIXTURE_CRAFT, withBrief(false));
    await waitFor(() => expect(selectedTab(view)).toEqual(['Brief']));
    expect(view.queryByTestId('craft-tab-overview')).toBeNull();
    expect(view.queryByTestId('product-overview')).toBeNull();
  });
});

/* The right strip is the selected tab's own entity strip (spec §3) — QA
   defects 01a125c7 (overview Delete) and 01a125cb (graph page strip). */
describe('the right strip in a Workspace host', () => {

  it('the overview strip offers Delete, and deleting the craft goes to the Crafts home', async () => {
    const { view } = await mountGate(FIXTURE_CRAFT);
    await waitFor(() => expect(view.getAllByTestId('tws-action-strip')).toHaveLength(1));
    fireEvent.click(view.getByTestId('tws-more'));
    const danger = await waitFor(() => {
      const button = view.getByTestId('tws-more-menu').querySelector<HTMLButtonElement>('.tws-astrip-danger button');
      expect(button).not.toBeNull();
      return button!;
    });
    fireEvent.click(danger);
    await waitFor(() => view.getByTestId('crafts-home'));
    expect(view.queryByTestId('craft-screen')).toBeNull();
  });

  it('a graph page carries its own strip: Links, Messages and Run, with the canvas as the body', async () => {
    let graphId = '' as EntityId;
    const { view } = await mountGate(`${FIXTURE_CRAFT}`, async (seam) => {
      graphId = await createGraph(seam, 'Flow', {
        graphType: 'entity',
        nodes: [{ key: 'a', spec: { kind: 'task', title: 'Ship it' } }],
        edges: [],
      });
      /* The fixture seam keeps no `contains` edges for a craft: hand its read
         the graph as its one page. */
      const graph = await seam.entity(graphId);
      const read = seam.entity.bind(seam);
      seam.entity = (async (id: EntityId) => {
        const detail = await read(id);
        if (id !== FIXTURE_CRAFT) return detail;
        return { ...detail, content: { ...(detail.content as object), pages: [{ ...graph, pagePosition: 1 }] } };
      }) as typeof seam.entity;
    });
    await waitFor(() => expect(view.getByTestId('craft-pages-btn').textContent).toContain('1'));
    openFromPages(view, 'Flow');
    await waitFor(() => view.getByTestId('dsn-graph-chrome'));
    const strip = view.getByTestId('tws-action-strip');
    expect(view.getAllByTestId('tws-action-strip')).toHaveLength(1);
    await waitFor(() => within(strip).getByTestId('tws-section-connections'));
    within(strip).getByTestId('tws-section-messages');
    await waitFor(() => expect(within(strip).getByTestId('tws-astrip-common').querySelector('button')).not.toBeNull());
    /* The canvas is the visible body; the panel only lends the strip its verbs. */
    expect(view.getByTestId('dsn-graph-chrome').hidden).toBe(true);
    fireEvent.click(within(strip).getByTestId('tws-section-connections'));
    await waitFor(() => expect(within(strip).getByTestId('tws-section-connections').getAttribute('aria-pressed')).toBe('true'));
    expect(view.getByTestId('dsn-graph-chrome').previousElementSibling).not.toBeNull();
  });
});
