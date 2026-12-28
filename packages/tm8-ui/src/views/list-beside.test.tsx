// @vitest-environment jsdom
/**
 * THE LIST BESIDE WHAT IS OPEN, by the button in the top of the laptop. It is the list the open entry stands in, and one
 * that was put away comes back as it was. The agents have two forms of theirs: beside one of them the three lists of their
 * page, and by its name, "Filter all agents", the whole list with its filters. Through the composed app.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPlaceStores } from '../tab-workspace/runtime/placeStore';
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

const AGENT = '019f0000-0000-7000-8000-000000000031';
const at = (path: string) => `#/s/${FIXTURE_SPACE_ID}/${path}`;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  window.location.hash = '';
  resetNav();
  resetRailStores();
  resetPlaceStores();
});
afterEach(cleanup);

async function open(id: string, { page = true } = {}) {
  const seam = createFixtureSeam();
  if (!page) delete seam.commands.workBoard;
  render(<GateApp seam={seam} routerTarget={createMemoryTarget(at(`home?tab=${id}`))} />);
  await waitFor(() => expect(document.querySelector('.tws-ts-tab[data-active]')).toBeTruthy(), { timeout: 8_000 });
  expect(screen.queryByTestId('tws-browser')).toBeNull();
}
const press = (testId: string) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });
/** The list that stands there: its name, and for the agents which of the two forms. */
const list = () => {
  const column = screen.queryByTestId('tws-browser');
  return column ? `${column.getAttribute('aria-label')}${within(column).queryByTestId('agents-column') ? ', beside one' : ''}` : null;
};

describe('the button that opens the list', () => {
  it('opens the one the entry stands in, puts it away and brings it back', async () => {
    await open('task-queued');
    await press('toggle-list');
    expect(list()).toBe('Tasks');
    await press('place-doc');
    expect(list()).toBe('Docs');
    await press('toggle-list');
    expect(list()).toBeNull();
    // Not the tasks: the docs were put away.
    await press('toggle-list');
    expect(list()).toBe('Docs');
  });

  it('beside an agent has the lists of their page, which the keyboard walks', async () => {
    await open(AGENT);
    await press('toggle-list');
    expect(list()).toBe('Agents, beside one');
    const column = within(await screen.findByTestId('agents-column'));
    await waitFor(() => expect(column.getAllByTestId('agents-column-row').length).toBeGreaterThan(1), { timeout: 5_000 });
    const rows = screen.getByTestId('tws-browser-list');
    const cursor = () => rows.querySelector('[data-kbd-cursor]')?.getAttribute('data-session-node');
    act(() => rows.focus());
    const first = cursor();
    expect(first).toBeTruthy();
    fireEvent.keyDown(rows, { key: 'j' });
    expect(cursor()).not.toBe(first);
  });

  it('gives the whole list of agents, with its filters, to whoever asks for it by name, and keeps it', async () => {
    await open(AGENT);
    await press('place-more');
    await act(async () => { fireEvent.click(screen.getByText('Filter all agents')); });
    expect(list()).toBe('Agents');
    await press('toggle-list');
    await press('toggle-list');
    expect(list()).toBe('Agents');
    // Home puts everything away. The next time it is asked for beside an agent, it is the short one again.
    await press('place-home');
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: /^forge · tm8 UI kit/ })); });
    await press('toggle-list');
    expect(list()).toBe('Agents, beside one');
  });

  it('keeps the whole list where the server has no page of agents', async () => {
    await open(AGENT, { page: false });
    await press('toggle-list');
    expect(list()).toBe('Agents');
  });
});
