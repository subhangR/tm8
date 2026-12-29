// @vitest-environment jsdom
/**
 * OBSERVE IN THE SHELL (2026-12-22): the mode opens on Overview, its pages are listed beside each of them, and the graph
 * is one of them, at the address it always had. Driven through the real GateApp and router, as a press or a link would.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MenuConfig } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { SHIPPED_DEFAULT_MENU } from '../domain/menu';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
// The shell loads these two when Observe is opened. They are here already, so no test waits for them.
import '../observability/ObserveScreen';
import '../observability/PagesList';
import { security, telemetry as answersOf, telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

const SPACE = FIXTURE_SPACE_ID;
beforeEach(() => { window.localStorage.clear(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Fixture =ReturnType<typeof createFixtureSeam>;
/** A Space whose own menu says something else about the Graph group. */
const withMenu = (change: (groups: MenuConfig['groups']) => MenuConfig['groups']) => (seam: Fixture) => {
  const settings = seam.spaceSettings.bind(seam);
  Object.assign(seam, { spaceSettings: async (id: never) => ({ ...(await settings(id)), menu: { ...SHIPPED_DEFAULT_MENU, revision: 99, groups: change(SHIPPED_DEFAULT_MENU.groups) } }) });
};

function mount(path: string, { admin = true, telemetry = true, change }: { admin?: boolean; telemetry?: boolean; change?: (seam: Fixture) => void } = {}) {
  const seam = createFixtureSeam();
  change?.(seam);
  const identity = seam.identity.bind(seam);
  seam.identity = async () => {
    const who = await identity();
    return { ...who, isNodeAdmin: admin, isOwner: admin, memberships: who.memberships.map((m) => ({ ...m, role: admin ? 'owner' as const : 'member' as const })) };
  };
  if (telemetry) seam.telemetry ??= telemetryPort();
  const target = createMemoryTarget(path ? `#/s/${SPACE}${path}` : '');
  render(<GateApp seam={seam} routerTarget={target} />);
  return target;
}
const ROW = { name: 'Graph, open the pages of Observe' };
const nav = () => screen.findByRole('navigation', { name: 'Pages of Observe' });
const current = async () => within(await nav()).getAllByRole('button').find((b) => b.getAttribute('aria-current') === 'page')?.querySelector('.frame-nav__label')?.textContent;

describe('the mode Observe on a desktop', () => {
  it('opens on Overview from the mode menu, with its pages listed beside it', async () => {
    const target = mount('/work');
    fireEvent.click(await screen.findByTestId('tws-view-select'));
    fireEvent.click(within(screen.getByRole('menu', { name: 'Views' })).getByRole('menuitemradio', { name: /Observe/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
    expect(target.getHash()).toBe(`#/s/${SPACE}/observe/overview`);
    expect(await current()).toBe('Overview');
    expect(screen.getByTestId('app-frame-top').textContent).toBe('Overview');
    fireEvent.click(within(await nav()).getByRole('button', { name: /^Delivery/ }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe/delivery`));
    expect(await screen.findByRole('heading', { level: 1, name: 'Delivery' })).toBeTruthy();
  });

  it('keeps a page at its address: nothing sends it to the graph', async () => {
    const target = mount('/observe/tokens');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tokens and cost' })).toBeTruthy();
    await new Promise((done) => setTimeout(done, 150));
    expect(target.getHash()).toBe(`#/s/${SPACE}/observe/tokens`);
    expect(screen.queryByTestId('graph-view')).toBeNull();
  });

  it('still opens the graph for a link to it, and its own controls have the column: the list is one row that opens it', async () => {
    const target = mount('/graph');
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(target.getHash()).toBe(`#/s/${SPACE}/graph`);
    const panel = screen.getByTestId('app-frame-panel');
    expect(within(panel).getByRole('group', { name: 'Graph lens' })).toBeTruthy();
    // One row that names the page. The list is not there, and nothing is asked for it.
    const row = within(panel).getByRole('button', { name: 'Graph, open the pages of Observe' });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    fireEvent.click(row);
    expect(await current()).toBe('Graph');
    expect(row.getAttribute('aria-expanded')).toBe('true');
    // It closes with Escape, and the row has the focus that was in it. It closes with a press elsewhere.
    const first = within(await nav()).getByRole('button', { name: /^Overview/ });
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    expect(document.activeElement).toBe(row);
    fireEvent.click(row);
    await nav();
    fireEvent.pointerDown(within(panel).getByRole('group', { name: 'Graph lens' }));
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    // It leads to the other pages, beside which the whole list stands.
    fireEvent.click(row);
    fireEvent.click(within(await nav()).getByRole('button', { name: /^Alerts/ }));
    await waitFor(() => expect(screen.queryByTestId('graph-view')).toBeNull());
    expect(within(panel).queryByRole('group', { name: 'Graph lens' })).toBeNull();
    expect(await current()).toBe('Alerts');
    expect(screen.queryByRole('button', { name: 'Graph, open the pages of Observe' })).toBeNull();
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Graph' }));
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
  });

  it('Escape closes the open list and nothing else: the entity beside the graph stays', async () => {
    // The graph watches its own size as soon as it has something to draw.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    mount('/graph');
    fireEvent.click(await screen.findByRole('button', { name: 'All time' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Everything' }));
    await waitFor(() => expect(document.querySelector('.gv-node')).toBeTruthy());
    fireEvent.click(document.querySelector('.gv-node')!);
    expect(await screen.findByTestId('graph-screen-aside')).toBeTruthy();
    const row = screen.getByRole('button', ROW);
    act(() => row.focus());
    fireEvent.click(row);
    await nav();
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    expect(screen.getByTestId('graph-screen-aside')).toBeTruthy();
    // The next one is the graph's.
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(screen.queryByTestId('graph-screen-aside')).toBeNull();
  });

  it('keeps the focus when Graph is chosen in the list: the row that stands for the list has it', async () => {
    mount('/observe/overview');
    const choose = async () => {
      const graph = within(await nav()).getByRole('button', { name: 'Graph' });
      act(() => graph.focus());
      fireEvent.click(graph);
    };
    await choose();
    const row = await screen.findByRole('button', ROW);
    expect(document.activeElement).toBe(row);
    // The same in the open list, where Graph is the page on screen.
    fireEvent.click(row);
    await choose();
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('closes the open list when the focus goes past its end, because it would cover what has the focus then', async () => {
    mount('/graph');
    const row = await screen.findByRole('button', ROW);
    act(() => row.focus());
    fireEvent.click(row);
    for (const inside of within(await nav()).getAllByRole('button')) act(() => inside.focus());
    expect(await current()).toBe('Graph');
    const next = within(screen.getByRole('group', { name: 'Graph lens' })).getAllByRole('button')[0]!;
    act(() => next.focus());
    expect(screen.queryByRole('navigation', { name: 'Pages of Observe' })).toBeNull();
    expect(document.activeElement).toBe(next);
  });

  it('asks for no numbers while the graph is open and its list is not', async () => {
    const asked: string[] = [];
    mount('/graph', { change: (seam) => {
      seam.telemetry = Object.fromEntries(Object.entries(telemetryPort()).map(([name, read]) => [name, (...args: never[]) => { asked.push(name); return (read as (...a: never[]) => unknown)(...args); }])) as never;
    } });
    fireEvent.click(await screen.findByRole('button', { name: 'Graph, open the pages of Observe' }));
    await within(await nav()).findByText('6 open');
    expect(asked.sort()).toEqual(['alerts', 'overview']);
  });

  it('remembers the graph as the place you were, when it was opened from the list', async () => {
    mount('/observe/overview');
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Graph' }));
    await screen.findByTestId('graph-view');
    cleanup();
    resetNav();
    mount('');
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
  });

  it('One agent: the session it opens with is in the address, and Back leaves the page', async () => {
    const target = mount('/observe/overview');
    fireEvent.click(within(await nav()).getByRole('button', { name: 'One agent' }));
    await waitFor(() => expect(target.getHash()).toMatch(new RegExp(`^#/s/${SPACE}/observe/agent/[0-9a-f-]{36}$`)));
    target.back!();
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe/overview`));
  });

  it('a Space with more rows in its own Graph group has the list of pages, with those rows under it', async () => {
    const target = mount('/observe/overview', { change: withMenu((groups) => groups.map((g) => (g.id === 'graph' ? { ...g, items: [...g.items, { type: 'view', ref: 'files' }] } : g))) });
    const list = within(await nav());
    expect((await list.findAllByRole('button')).map((b) => b.querySelector('.frame-nav__label')!.textContent)).toEqual(
      ['Overview', 'Talk', 'Agents', 'One agent', 'Tokens and cost', 'Server', 'Delivery', 'Security', 'Alerts', 'Graph', 'File browser']);
    fireEvent.click(list.getByRole('button', { name: 'File browser' }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/files`));
    expect(await current()).toBe('File browser');
  });

  it('a Space whose own menu has no Graph group has the mode all the same', async () => {
    const target = mount('/work', { change: withMenu((groups) => groups.filter((g) => g.id !== 'graph')) });
    fireEvent.click(await screen.findByTestId('tws-view-select'));
    const modes = within(screen.getByRole('menu', { name: 'Views' })).getAllByRole('menuitemradio');
    expect(modes.map((m) => m.textContent)).toEqual(['Work', 'Craft', 'Observe']);
    fireEvent.click(modes[2]!);
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe/overview`));
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Graph' }));
    expect(await screen.findByRole('button', { name: 'Graph, open the pages of Observe' })).toBeTruthy();
  });

  it('tells a member who followed a link to the server page that it is not for them', async () => {
    mount('/observe/server', { admin: false });
    expect(await screen.findByText('Only server admins can see this page.')).toBeTruthy();
    expect(within(await nav()).queryByRole('button', { name: /^Server/ })).toBeNull();
  });

  it('opens a session from a page as a tab of Work at once, whatever its own read does', async () => {
    const reads: string[] = [];
    const target = mount('/observe/agent', { change: (seam) => Object.assign(seam, { entity: async (id: string) => { reads.push(id); throw new Error('slow'); } }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Open the session' }));
    await waitFor(() => expect(target.getHash()).toMatch(/[?&]tab=/));
    expect(screen.queryByTestId('entity-full-view-unbuilt')).toBeNull();
  });

  it('opens a thing whose kind the page does not know once it is known, and says so when it cannot be', async () => {
    const ask = security().approvals[0]!;
    const known = (kind: string | null) => (seam: Fixture) => {
      const real = seam.entity.bind(seam);
      seam.telemetry = telemetryPort(answersOf({ security: security({ approvals: [ask] }) }));
      Object.assign(seam, { entity: async (id: never) => {
        if (id !== ask.entity.id) return real(id);
        await new Promise((done) => setTimeout(done, 60));
        if (kind === null) throw new Error('gone');
        return { ...(await real('019f0000-0000-7000-8000-000000000031' as never).catch(() => ({}))), id, kind, title: 'It' };
      } });
    };
    const target = mount('/observe/security', { change: known('task') });
    fireEvent.click(await screen.findByRole('button', { name: ask.ask! }));
    // It stays where it is until the kind is known: no card that says the page is not built.
    expect(target.getHash()).toBe(`#/s/${SPACE}/observe/security`);
    expect(screen.queryByTestId('entity-full-view-unbuilt')).toBeNull();
    await waitFor(() => expect(target.getHash()).toContain(`tab=${ask.entity.id}`));
    cleanup();
    resetNav();
    const again = mount('/observe/security', { change: known(null) });
    fireEvent.click(await screen.findByRole('button', { name: ask.ask! }));
    expect(await screen.findByText(/could not be opened/)).toBeTruthy();
    expect(again.getHash()).toBe(`#/s/${SPACE}/observe/security`);
  });

  it('says so where the server has no such numbers, and keeps the graph', async () => {
    mount('/observe/overview', { telemetry: false });
    expect(await screen.findByText('This tm8 server does not keep these numbers yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the graph' }));
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
  });
});

describe('Observe on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));

  it('is a door in the drawer that opens the list of pages, and Back from a page leads to it', async () => {
    const target = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByTestId('mobile-drawer-all-kinds'));
    fireEvent.click(screen.getByRole('button', { name: 'Observe' }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe`));
    fireEvent.click(within(await nav()).getByRole('button', { name: /^Tokens and cost/ }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe/tokens`));
    expect(document.querySelector('.mobile-header__title')!.textContent).toBe('Tokens and cost');
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe`));
  });

  it('starts a page at its top, and Back finds the list where it was', async () => {
    mount('/observe');
    const scroller = () => screen.getByTestId('observe-screen');
    await nav();
    scroller().scrollTop = 240;
    fireEvent.scroll(scroller());
    await new Promise((done) => requestAnimationFrame(done));
    fireEvent.click(within(await nav()).getByRole('button', { name: /^Alerts/ }));
    // The top of the phone has the name too; what is asked for here is the page under it.
    await waitFor(() => expect(within(scroller()).getByRole('heading', { level: 1, name: 'Alerts' })).toBeTruthy(), { timeout: 5_000 });
    expect(scroller().scrollTop).toBe(0);
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await nav();
    await waitFor(() => expect(scroller().scrollTop).toBe(240));
  });

  it('opens a session on its own page, and never on "Not found"', async () => {
    const target = mount('/observe/agent', { change: (seam) => { const real = seam.entity.bind(seam); Object.assign(seam, { entity: async (id: never) => { await new Promise((done) => setTimeout(done, 300)); return real(id); } }); } });
    fireEvent.click(await screen.findByRole('button', { name: 'Open the session' }));
    await waitFor(() => expect(target.getHash()).toMatch(/\/e\/.+[?&]origin=sessions/));
    expect(document.querySelector('.mobile-header__title')!.textContent).not.toBe('Not found');
    expect(screen.queryByTestId('mobile-unrouted')).toBeNull();
  });

  it('One agent keeps the session it opens with in its address, and Back still leads to the list', async () => {
    const target = mount('/observe');
    fireEvent.click(within(await nav()).getByRole('button', { name: /^One agent/ }));
    await waitFor(() => expect(target.getHash()).toMatch(new RegExp(`^#/s/${SPACE}/observe/agent/[0-9a-f-]{36}$`)));
    fireEvent.click(await screen.findByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe`));
  });

  it('has a way up to the list from a page that was opened by a link', async () => {
    const target = mount('/observe/delivery');
    await screen.findByRole('heading', { level: 1, name: 'Delivery' });
    fireEvent.click(await screen.findByRole('button', { name: 'Up to Observe' }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe`));
  });
});
