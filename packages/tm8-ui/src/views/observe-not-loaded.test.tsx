// @vitest-environment jsdom
/**
 * A PART OF OBSERVE THAT CANNOT BE DOWNLOADED: the network dropped, or a deploy took the file away. A line in its place
 * says so, and the rest of tm8 stays. Retry loads the page anew, because a browser does not ask a second time for a
 * module it could not get.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { GateApp } from './GateApp';

vi.mock('../observability/PagesList', () => { throw new Error('Failed to fetch dynamically imported module'); });
vi.mock('../observability/ObserveScreen', () => { throw new Error('Failed to fetch dynamically imported module'); });

const LIST = 'The list of pages could not be loaded.';
const PAGE = 'This page could not be loaded.';
const ROW = { name: 'Graph, open the pages of Observe' };
const location = Object.getOwnPropertyDescriptor(window, 'location')!;

beforeEach(() => { window.localStorage.clear(); resetNav(); resetPhoneHistory(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.defineProperty(window, 'location', location); });

function mount(path: string) {
  const seam = createFixtureSeam();
  seam.telemetry = telemetryPort();
  render(<GateApp seam={seam} routerTarget={createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}${path}`)} />);
}
/** Press Retry beside the line, and count how often the page was loaded anew. */
function retry(line: string): number {
  const reload = vi.fn();
  // jsdom's own `reload` cannot be replaced, the whole object can.
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
  fireEvent.click(within(screen.getByText(line).parentElement!).getByRole('button', { name: 'Retry' }));
  return reload.mock.calls.length;
}

it('beside a page the list and the page say so, each in its place, and the rest of tm8 works', async () => {
  mount('/observe/overview');
  expect(await screen.findByText(LIST)).toBeTruthy();
  expect(await screen.findByText(PAGE)).toBeTruthy();
  expect(retry(LIST)).toBe(1);
  expect(retry(PAGE)).toBe(1);
  fireEvent.click(screen.getByTestId('tws-view-select'));
  fireEvent.click(within(screen.getByRole('menu', { name: 'Views' })).getByRole('menuitemradio', { name: /Work/ }));
  expect(await screen.findByTestId('tab-workspace')).toBeTruthy();
  expect(screen.queryByText(PAGE)).toBeNull();
});

it('beside the graph the open list says so, and the graph, its controls and the row stay', async () => {
  mount('/graph');
  fireEvent.click(await screen.findByRole('button', ROW));
  expect(await screen.findByText(LIST)).toBeTruthy();
  expect(screen.getByTestId('graph-view')).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Graph lens' })).toBeTruthy();
  expect(retry(LIST)).toBe(1);
  fireEvent.click(screen.getByRole('button', ROW));
  await waitFor(() => expect(screen.queryByText(LIST)).toBeNull());
});

it('on a phone the page says so, and its Retry loads it anew too', async () => {
  window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
  mount('/observe');
  expect(await screen.findByText(PAGE)).toBeTruthy();
  expect(retry(PAGE)).toBe(1);
  expect(screen.getByTestId('mobile-drawer-menu')).toBeTruthy();
});
