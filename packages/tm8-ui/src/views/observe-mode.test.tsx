// @vitest-environment jsdom
/**
 * OBSERVE IN THE SHELL (2026-12-22): the mode opens on Overview, its pages are listed beside each of them, and the graph
 * is one of them, at the address it always had. Driven through the real GateApp and router, as a press or a link would.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

const SPACE = FIXTURE_SPACE_ID;
beforeEach(() => { window.localStorage.clear(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll(); });
afterEach(cleanup);

function mount(path: string, { admin = true, telemetry = true } = {}) {
  const seam = createFixtureSeam();
  const identity = seam.identity.bind(seam);
  seam.identity = async () => {
    const who = await identity();
    return { ...who, isNodeAdmin: admin, isOwner: admin, memberships: who.memberships.map((m) => ({ ...m, role: admin ? 'owner' as const : 'member' as const })) };
  };
  if (telemetry) seam.telemetry = telemetryPort();
  const target = createMemoryTarget(`#/s/${SPACE}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return target;
}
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

  it('still opens the graph for a link to it, as one of the pages, with its own controls under the list', async () => {
    const target = mount('/graph');
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
    expect(target.getHash()).toBe(`#/s/${SPACE}/graph`);
    expect(await current()).toBe('Graph');
    const panel = screen.getByTestId('app-frame-panel');
    expect(within(panel).getByRole('group', { name: 'Graph lens' })).toBeTruthy();
    fireEvent.click(within(await nav()).getByRole('button', { name: /^Alerts/ }));
    await waitFor(() => expect(screen.queryByTestId('graph-view')).toBeNull());
    expect(within(panel).queryByRole('group', { name: 'Graph lens' })).toBeNull();
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Graph' }));
    expect(await screen.findByTestId('graph-view')).toBeTruthy();
  });

  it('tells a member who followed a link to the server page that it is not for them', async () => {
    mount('/observe/server', { admin: false });
    expect(await screen.findByText('Only server admins can see this page.')).toBeTruthy();
    expect(within(await nav()).queryByRole('button', { name: /^Server/ })).toBeNull();
  });

  it('opens an entity from a page as a tab of Work', async () => {
    const target = mount('/observe/agent');
    fireEvent.click(await screen.findByRole('button', { name: 'Open the session' }));
    await waitFor(() => expect(target.getHash()).toContain('/e/'));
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
    await screen.findByRole('heading', { level: 1, name: 'Alerts' });
    expect(scroller().scrollTop).toBe(0);
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await nav();
    await waitFor(() => expect(scroller().scrollTop).toBe(240));
  });

  it('has a way up to the list from a page that was opened by a link', async () => {
    const target = mount('/observe/delivery');
    await screen.findByRole('heading', { level: 1, name: 'Delivery' });
    fireEvent.click(await screen.findByRole('button', { name: 'Up to Observe' }));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${SPACE}/observe`));
  });
});
