// @vitest-environment jsdom
/**
 * NEEDS YOU IN THE SHELL (2026-12-23): the page behind the bell, with the bell's list beside the item on a desktop and
 * under it on a phone. Driven through the real GateApp and router, as a press or a link would.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { req } from '../attention/fake-attention-seam.test-support';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { SHELL_OVERRIDE_KEY } from '../mobile';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { resetPhoneHistory } from '../stores/phoneHistory';
import { screenStackStore } from '../stores/screenStackStore';
import { GateApp } from './GateApp';

/** Two tasks that the made-up Space really has. */
const A = 'task-4f8c2a9e' as EntityId;
const B = 'task-blocked' as EntityId;
const PAGE = `#/s/${FIXTURE_SPACE_ID}/needs-you`;

beforeEach(() => { window.localStorage.clear(); resetNav(); resetPhoneHistory(); screenStackStore.getState().clearAll(); });
afterEach(cleanup);

function mount(path: string, over: Partial<AttentionRequest> = {}) {
  const seam = createFixtureSeam();
  seam.attentionRequests = async ({ status }) => {
    const me = (await seam.identity()).memberships[0]!.memberId as EntityId;
    const rows = [
      req({ id: 'a', entityId: A, reason: 'Which colour?', level: 'high', assigneeId: me, spaceId: FIXTURE_SPACE_ID, ...over }),
      req({ id: 'b', entityId: B, reason: 'Which font?', assigneeId: me, spaceId: FIXTURE_SPACE_ID, ...over }),
    ] as AttentionRequest[];
    return { items: status === 'open' ? rows : [], nextCursor: null };
  };
  const target = createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return target;
}
const listed = (within_: HTMLElement) => within(within_).getAllByTestId('needs-you-row').map((row) => row.dataset.root);
const page = () => within(screen.getByTestId('needs-you'));

describe('Needs you on a desktop', () => {
  it('stands beside its list, which is the bell\'s, with the bell current; what is open is in the address', async () => {
    const target = mount('/needs-you');
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${A}`));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('2 things wait for you');
    expect(page().getByRole('heading', { name: 'Which colour?' })).toBeTruthy();
    expect(listed(screen.getByTestId('app-frame-panel'))).toEqual([A, B]);
    expect(page().queryByTestId('needs-you-row')).toBeNull();
    expect(screen.getByTestId('app-frame-top').textContent).toBe('Needs you');
    const bell = screen.getByTestId('tws-rail-attention');
    expect(bell.getAttribute('aria-current')).toBe('page');
    expect(within(bell).getByTestId('tws-rail-attention-count').textContent).toBe('2');
    fireEvent.click(bell);
    const pop = within(screen.getByTestId('tws-rail-attention-popover'));
    expect(pop.getAllByTestId('attention-list-row').map((row) => row.dataset.root)).toEqual([A, B]);
    expect(pop.queryByRole('link', { name: 'Open Needs you' })).toBeNull();
    // Another item is another place: Back leads to the one before.
    fireEvent.click(within(screen.getByTestId('app-frame-panel')).getAllByTestId('needs-you-row')[1]!.querySelector('button')!);
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    target.back!();
    await waitFor(() => expect(page().getByRole('heading', { name: 'Which colour?' })).toBeTruthy());
  });

  it('is where the bell\'s list leads, and an item opens as a tab of Work', async () => {
    const target = mount('/work');
    fireEvent.click(await screen.findByTestId('tws-rail-attention'));
    expect((await screen.findByRole('link', { name: 'Open Needs you' })).getAttribute('href')).toBe(PAGE);
    expect(screen.getByTestId('tws-rail-attention').getAttribute('aria-current')).toBeNull();
    cleanup();
    resetNav();
    const again = mount(`/needs-you/${B}`);
    const name = await screen.findByRole('heading', { level: 2 });
    fireEvent.click(within(name).getByRole('button'));
    await waitFor(() => expect(again.getHash()).toContain(`tab=${B}`));
    expect(target).not.toBe(again);
  });
});

/** An agent asks in its session, about the task. The answer is given on Needs you, and not in the session. */
describe('a question in the bell\'s list opens at its item here, wherever it was asked from', () => {
  const asked = { sourceWorkSessionId: 'ws-asks' as EntityId };
  const openSecond = (list: HTMLElement) => fireEvent.click(within(list).getAllByTestId('attention-open')[1]!);

  it('from the rail', async () => {
    const target = mount('/work', asked);
    fireEvent.click(await screen.findByTestId('tws-rail-attention'));
    await waitFor(() => expect(screen.getAllByTestId('attention-open')).toHaveLength(2));
    openSecond(screen.getByTestId('tws-rail-attention-popover'));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    await waitFor(() => expect(page().getByRole('heading', { level: 3 }).textContent).toBe('Which font?'));
  });

  it('from the sheet of a phone, which closes', async () => {
    window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
    const target = mount('/k/tasks', asked);
    fireEvent.click(await screen.findByTestId('attention-phone-button'));
    openSecond(await screen.findByTestId('attention-phone-sheet'));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    await waitFor(() => expect(screen.queryByTestId('attention-phone-sheet')).toBeNull());
  });
});

describe('Needs you on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));
  const title = () => document.querySelector('.mobile-header__title')?.textContent;

  it('opens from the drawer, with the other items under the one that is open', async () => {
    const target = mount('/home');
    fireEvent.click(await screen.findByTestId('mobile-drawer-menu'));
    fireEvent.click(await screen.findByTestId('mobile-drawer-needs-you'));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${A}`));
    expect(title()).toBe('Needs you');
    expect(listed(screen.getByTestId('needs-you'))).toEqual([B]);
  });

  it('is counted alike in the drawer and on the page: what waits for others is in neither', async () => {
    const target = mount('/k/tasks', { assigneeId: null });
    expect((await screen.findByTestId('attention-phone-button')).getAttribute('aria-label')).toBe('Needs you: 0 mine, 2 all');
    fireEvent.click(screen.getByTestId('mobile-drawer-menu'));
    await screen.findByTestId('mobile-drawer-trees');
    expect(screen.queryByTestId('mobile-drawer-needs-you')).toBeNull();
    cleanup();
    resetNav();
    mount('/needs-you', { assigneeId: null });
    expect((await screen.findByRole('heading', { level: 1, name: /waiting for you/ })).textContent).toBe('Nothing is waiting for you');
    expect(target.getHash()).toBe(`#/s/${FIXTURE_SPACE_ID}/k/tasks`);
  });

  it('an expired space link leads from the bell\'s sheet to where one signs in, which closes it', async () => {
    const target = mount('/k/tasks', { origin: 'system', signal: 'space_link' });
    fireEvent.click(await screen.findByTestId('attention-phone-button'));
    fireEvent.click(within(await screen.findByTestId('attention-phone-sheet')).getAllByTestId('attention-open')[0]!);
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${FIXTURE_SPACE_ID}/settings/space-links`));
    await waitFor(() => expect(screen.queryByTestId('attention-phone-sheet')).toBeNull());
  });

  it('opens from the bell\'s sheet, which closes, and Back leads to where the bell was pressed', async () => {
    const target = mount('/k/tasks');
    fireEvent.click(await screen.findByTestId('attention-phone-button'));
    fireEvent.click(within(await screen.findByTestId('attention-phone-sheet')).getByRole('button', { name: 'Open Needs you' }));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${A}`));
    await waitFor(() => expect(screen.queryByTestId('attention-phone-sheet')).toBeNull());
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`#/s/${FIXTURE_SPACE_ID}/k/tasks`));
  });
});
