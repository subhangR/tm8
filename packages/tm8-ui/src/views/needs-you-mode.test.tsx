// @vitest-environment jsdom
/**
 * NEEDS YOU IN THE APP: its place on the bar, its number, its page, and where an item leads.
 * Driven through the real GateApp and router, as a press or a link would. The bell of the layout before stands at the end,
 * for whoever still has that layout.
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
import { resetRailStores } from '../tab-workspace/runtime/railStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

/** Two tasks that the made-up Space really has. */
const A = 'task-4f8c2a9e' as EntityId;
const B = 'task-blocked' as EntityId;
const SPACE = `#/s/${FIXTURE_SPACE_ID}`;
const PAGE = `${SPACE}/needs-you`;

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  resetNav(); resetPhoneHistory(); resetRailStores(); screenStackStore.getState().clearAll();
});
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
  const target = createMemoryTarget(`${SPACE}${path}`);
  render(<GateApp seam={seam} routerTarget={target} />);
  return target;
}
const page = () => within(screen.getByTestId('needs-you'));
const items = () => page().getAllByTestId('needs-you-item');
const opened = () => items().filter((item) => item.dataset.open).map((item) => item.dataset.id);
const heading = () => page().getByRole('heading', { level: 1 }).textContent;
/** The line of one of the two, which opens and closes it. */
const line = (id: string) => items().find((item) => item.dataset.id === id)!.querySelector<HTMLElement>('.kit-row__in')!;

describe('Needs you on a laptop', () => {
  it('one press on the bar opens it, its number is the number of the page, and Back leads to the item before', async () => {
    const target = mount('/home');
    const place = await screen.findByTestId('place-needs-you');
    await waitFor(() => expect(place.textContent).toBe('Needs you2'));
    fireEvent.click(place);
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${A}`));
    expect(heading()).toBe('2 things wait for you');
    expect(screen.getByTestId('place-needs-you').getAttribute('aria-current')).toBe('page');
    expect([items().map((item) => item.dataset.id), opened()]).toEqual([[A, B], [A]]);
    expect(page().getByRole('heading', { name: 'Which colour?' })).toBeTruthy();
    // One column: no list of a type beside it.
    expect(screen.queryByTestId('app-frame-panel')).toBeNull();
    fireEvent.click(line(B));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    expect(opened()).toEqual([B]);
    target.back!();
    await waitFor(() => expect(opened()).toEqual([A]));
  });

  it('a link leads to one item, and that opens as a tab', async () => {
    const target = mount(`/needs-you/${B}`);
    await waitFor(() => expect(opened()).toEqual([B]));
    fireEvent.click(page().getByRole('button', { name: 'Open the task' }));
    await waitFor(() => expect(target.getHash()).toContain(`tab=${B}`));
  });

  it('a question that an agent asked is answered here, wherever it was asked', async () => {
    mount(`/needs-you/${B}`, { sourceWorkSessionId: 'ws-asks' as EntityId });
    await waitFor(() => expect(opened()).toEqual([B]));
    expect(page().getByRole('heading', { level: 3 }).textContent).toBe('Which font?');
    expect(page().getByRole('textbox', { name: 'Your answer' })).toBeTruthy();
  });

  it('what waits for others is on the page, and in no number', async () => {
    mount('/needs-you', { assigneeId: null });
    await waitFor(() => expect(heading()).toBe('Nothing is waiting for you.'));
    expect(page().getByRole('button', { name: '2 wait for others, or for anyone here' })).toBeTruthy();
    expect(screen.getByTestId('place-needs-you').textContent).toBe('Needs you');
  });
});

describe('Needs you on a phone', () => {
  beforeEach(() => window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile'));
  const title = () => document.querySelector('.mobile-header__title')?.textContent;

  it('is a place at the bottom with the same number, and Back leads to where it was pressed', async () => {
    const target = mount('/k/tasks');
    const place = await screen.findByTestId('mobile-place-needs-you');
    await waitFor(() => expect(place.textContent).toBe('2Needs you'));
    fireEvent.click(place);
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${A}`));
    expect([title(), heading(), opened()]).toEqual(['Needs you', '2 things wait for you', [A]]);
    target.back!();
    await waitFor(() => expect(target.getHash()).toBe(`${SPACE}/k/tasks`));
  });

  it('a login of the space that has run out leads to where one signs in', async () => {
    const target = mount(`/needs-you/${A}`, { origin: 'system', signal: 'space_link' });
    await waitFor(() => expect(opened()).toEqual([A]));
    fireEvent.click(page().getByRole('button', { name: 'Open Space links' }));
    await waitFor(() => expect(target.getHash()).toBe(`${SPACE}/settings/space-links`));
  });
});

/** The layout before this one has a bell. An agent asks in its page, about the task; the answer is given on Needs you. */
describe('the bell of the layout before', () => {
  beforeEach(() => window.localStorage.removeItem(NAVIGATOR_STORAGE_KEY));
  const asked = { sourceWorkSessionId: 'ws-asks' as EntityId };
  const openSecond = (list: HTMLElement) => fireEvent.click(within(list).getAllByTestId('attention-open')[1]!);

  it('a question in its list opens at its item here', async () => {
    const target = mount('/work', asked);
    fireEvent.click(await screen.findByTestId('tws-rail-attention'));
    await waitFor(() => expect(screen.getAllByTestId('attention-open')).toHaveLength(2));
    openSecond(screen.getByTestId('tws-rail-attention-popover'));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    await waitFor(() => expect(page().getByRole('heading', { level: 3 }).textContent).toBe('Which font?'));
  });

  it('on a phone from its sheet, which closes, and Back leads to where the bell was pressed', async () => {
    window.localStorage.setItem(SHELL_OVERRIDE_KEY, 'mobile');
    const target = mount('/k/tasks', asked);
    const bell = await screen.findByTestId('attention-phone-button');
    await waitFor(() => expect(bell.getAttribute('aria-label')).toBe('2 things wait for you'));
    fireEvent.click(bell);
    openSecond(await screen.findByTestId('attention-phone-sheet'));
    await waitFor(() => expect(target.getHash()).toBe(`${PAGE}/${B}`));
    await waitFor(() => expect(screen.queryByTestId('attention-phone-sheet')).toBeNull());
    fireEvent.click(screen.getByTestId('mobile-header-back'));
    await waitFor(() => expect(target.getHash()).toBe(`${SPACE}/k/tasks`));
  });
});
