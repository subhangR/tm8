// @vitest-environment jsdom
/**
 * Settings → Chat defaults (entity-chat design 01a0da4e §3.4).
 *
 *   · the scope (space-wide, server-stored, admins only) is stated FIRST;
 *   · one row per registry kind a chat can be about — never message/chat,
 *     never the `c:*` fallback — plus the space's real custom kinds;
 *   · teammate and model are each optional, and each change writes a PATCH of
 *     that ONE kind; emptying both clears it (`null`);
 *   · the server's refusal is rendered beside its row;
 *   · a stored value that no longer resolves is shown and named, not dropped;
 *   · a save here reaches every other `useChatDefaults` consumer (lane C's).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ChatDefault, ChatDefaultsView } from '@tm8/contract';
import { allKinds, CUSTOM_KIND_FALLBACK } from '../domain';
import { modelCatalog } from '../domain/model-catalog';
import {
  chatDefaultKindRows,
  resolveChatDefault,
  useChatDefaults,
  type ChatDefaultsOptions,
  type ChatDefaultsSeam,
} from '../chat-defaults';
import { ChatDefaultsSection } from './ChatDefaultsSection';
import { MobileSurfaceProvider } from '../mobile/surface';

afterEach(cleanup);

const SPACE = 'space-1';
const TEAMMATES = [
  { id: 'tm-draco', label: 'Draco' },
  { id: 'tm-ada', label: 'Ada' },
];

function fakeSeam(initial: ChatDefaultsView['defaults'] = {}, refuse?: string) {
  let view: ChatDefaultsView = { spaceId: SPACE, defaults: initial, revision: 0 };
  const setChatDefaults = vi.fn(async (_space: string, patch: Record<string, ChatDefault | null>) => {
    if (refuse) throw new Error(refuse);
    const next = { ...view.defaults };
    for (const [kind, entry] of Object.entries(patch)) {
      if (entry === null) delete next[kind];
      else next[kind] = entry;
    }
    view = { ...view, defaults: next, revision: view.revision + 1 };
    return view;
  });
  const seam: ChatDefaultsSeam = { chatDefaults: vi.fn(async () => view), setChatDefaults };
  return { seam, setChatDefaults };
}

function mount(seam: ChatDefaultsSeam, custom: ChatDefaultsOptions['kinds'] = []) {
  const options: ChatDefaultsOptions = { kinds: [...chatDefaultKindRows(), ...custom], teammates: TEAMMATES };
  return render(
    <ChatDefaultsSection
      heading="Chat defaults"
      nodeKey="local"
      wiring={{ seam, spaceId: SPACE, loadOptions: async () => options }}
    />,
  );
}

const FIRST = chatDefaultKindRows()[0]!;

/** The list opens on the kinds that have a default; this lists every kind. */
async function showAllKinds() {
  fireEvent.click(await screen.findByTestId('chat-defaults-show-all'));
}
const MODEL = modelCatalog('local')[0]!.model;

describe('Chat defaults — the section', () => {
  it('states its space-wide scope at the top, before any row', async () => {
    const { seam } = fakeSeam();
    const { container } = mount(seam);
    await showAllKinds();
    await screen.findByTestId('chat-defaults-table');
    const scope = screen.getByTestId('chat-defaults-scope');
    expect(scope.textContent).toMatch(/whole space/i);
    expect(scope.textContent).toMatch(/every member/i);
    expect(scope.textContent).toMatch(/owners and admins/i);
    // Order in the document: the scope precedes the table.
    const order = Array.from(container.querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid'));
    expect(order.indexOf('chat-defaults-scope')).toBeLessThan(order.indexOf('chat-defaults-table'));
  });

  it('filters built-in and custom kinds without changing a saved choice', async () => {
    const { seam, setChatDefaults } = fakeSeam();
    mount(seam, [{ kind: 'c:bug', label: 'Bug', custom: true }]);
    const search = await screen.findByRole('searchbox', { name: 'Find a kind' });
    fireEvent.change(search, { target: { value: '  BUG' } });
    expect(screen.queryByTestId(`chat-default-row-${FIRST.kind}`)).toBeNull();
    expect(screen.getByTestId('chat-default-row-c:bug')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'absent-kind' } });
    expect(screen.getByText('No matches')).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape' });
    // The search is cleared, so the list is back to the kinds with a default: none here.
    expect(screen.queryByTestId(`chat-default-row-${FIRST.kind}`)).toBeNull();
    await showAllKinds();
    expect(screen.getByTestId(`chat-default-row-${FIRST.kind}`)).toBeTruthy();
    expect(setChatDefaults).not.toHaveBeenCalled();
  });

  it('one row per registry kind a chat can be about, plus custom kinds — never message, chat or the fallback', async () => {
    const { seam } = fakeSeam();
    mount(seam, [{ kind: 'c:bug', label: 'Bug', custom: true }]);
    await showAllKinds();
    await screen.findByTestId('chat-defaults-table');
    const expected = allKinds()
      .map((row) => row.kind)
      .filter((kind) => kind !== 'message' && kind !== 'chat' && kind !== CUSTOM_KIND_FALLBACK);
    expect(expected.length).toBeGreaterThan(10);
    for (const kind of expected) expect(screen.getByTestId(`chat-default-row-${kind}`)).toBeTruthy();
    expect(screen.getByTestId('chat-default-row-c:bug').textContent).toMatch(/custom/);
    expect(screen.queryByTestId('chat-default-row-message')).toBeNull();
    expect(screen.queryByTestId('chat-default-row-chat')).toBeNull();
    expect(screen.queryByTestId(`chat-default-row-${CUSTOM_KIND_FALLBACK}`)).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(expected.length + 1 + 1); // + custom + header
  });

  it('each pick writes a PATCH of that one kind; both fields optional; emptying both clears it', async () => {
    const { seam, setChatDefaults } = fakeSeam();
    mount(seam);
    await showAllKinds();
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    const teammate = within(row).getByLabelText(`default teammate for ${FIRST.label}`);
    const model = within(row).getByLabelText(`default model for ${FIRST.label}`);

    fireEvent.change(teammate, { target: { value: 'tm-draco' } });
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: { teammateId: 'tm-draco' } }));
    await waitFor(() => expect(row.getAttribute('data-complete')).toBe('false'));

    fireEvent.change(model, { target: { value: MODEL } });
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: { teammateId: 'tm-draco', model: MODEL } }));
    await waitFor(() => expect(row.getAttribute('data-complete')).toBe('true'));

    fireEvent.change(teammate, { target: { value: '' } });
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: { model: MODEL } }));
    fireEvent.change(model, { target: { value: '' } });
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: null }));
  });

  it('renders the server refusal beside its row', async () => {
    const { seam } = fakeSeam({}, 'Space owner/admin human principal required');
    mount(seam);
    await showAllKinds();
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    fireEvent.change(within(row).getByLabelText(`default model for ${FIRST.label}`), { target: { value: MODEL } });
    expect((await screen.findByTestId(`chat-default-refusal-${FIRST.kind}`)).textContent).toMatch(/owner\/admin/);
  });

  it('a stored value that no longer resolves is shown and named, not dropped', async () => {
    const { seam } = fakeSeam({ [FIRST.kind]: { teammateId: 'tm-gone', model: 'retired-model' } });
    mount(seam);
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    const teammate = within(row).getByLabelText(`default teammate for ${FIRST.label}`) as HTMLSelectElement;
    const model = within(row).getByLabelText(`default model for ${FIRST.label}`) as HTMLSelectElement;
    expect(teammate.value).toBe('tm-gone');
    expect(teammate.selectedOptions[0]!.textContent).toMatch(/no longer in this space/);
    expect(model.value).toBe('retired-model');
    expect(model.selectedOptions[0]!.textContent).toMatch(/no longer offered/);
  });

  it('opens on the kinds that have a default; the rest are one press or one search away', async () => {
    const { seam } = fakeSeam({ [FIRST.kind]: { teammateId: 'tm-draco' } });
    mount(seam, [{ kind: 'c:bug', label: 'Bug', custom: true }]);
    expect(await screen.findByTestId(`chat-default-row-${FIRST.kind}`)).toBeTruthy();
    expect(screen.queryByTestId('chat-default-row-c:bug')).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(1 + 1); // the one default + header
    // A search reaches a kind that has no default without listing them all.
    const search = screen.getByRole('searchbox', { name: 'Find a kind' });
    fireEvent.change(search, { target: { value: 'bug' } });
    expect(screen.getByTestId('chat-default-row-c:bug')).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('chat-defaults-more'));
    expect(screen.getByTestId('chat-default-row-c:bug')).toBeTruthy();
  });

  it('with no default anywhere it says so and offers the kinds', async () => {
    const { seam } = fakeSeam();
    mount(seam);
    const empty = await screen.findByTestId('chat-defaults-empty');
    expect(empty.textContent).toMatch(/No chat defaults yet/);
    fireEvent.click(within(empty).getByRole('button', { name: 'Choose a kind' }));
    expect(screen.getByTestId(`chat-default-row-${FIRST.kind}`)).toBeTruthy();
    expect(screen.queryByTestId('chat-defaults-empty')).toBeNull();
  });

  it('Clear writes null for that one kind, and the row stays in place', async () => {
    const { seam, setChatDefaults } = fakeSeam({ [FIRST.kind]: { teammateId: 'tm-draco', model: MODEL } });
    mount(seam);
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    fireEvent.click(within(row).getByRole('button', { name: `Clear default for ${FIRST.label}` }));
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: null }));
    await waitFor(() => expect(within(row).queryByRole('button', { name: `Clear default for ${FIRST.label}` })).toBeNull());
    expect(screen.getByTestId(`chat-default-row-${FIRST.kind}`)).toBeTruthy();
  });

  it('says it is not wired when the port carries no chat-defaults seam', () => {
    render(<ChatDefaultsSection heading="Chat defaults" nodeKey="local" />);
    expect(screen.getByTestId('chat-defaults-scope')).toBeTruthy();
    expect(screen.getByTestId('section-absent').textContent).toMatch(/not wired/);
  });
});

describe('useChatDefaults — the shared read lane C consumes', () => {
  it('reads one kind, and a save through ANY consumer reaches every other', async () => {
    const { seam } = fakeSeam({ task: { teammateId: 'tm-ada' } });
    const panel = renderHook(() => useChatDefaults(seam, SPACE, 'task'));
    const settings = renderHook(() => useChatDefaults(seam, SPACE));
    await waitFor(() => expect(panel.result.current.status).toBe('ready'));
    expect(panel.result.current.entry).toEqual({ teammateId: 'tm-ada' });
    // One read shared by both consumers.
    expect(seam.chatDefaults).toHaveBeenCalledTimes(1);

    await act(async () => {
      await settings.result.current.set('task', { teammateId: 'tm-ada', model: MODEL });
    });
    expect(panel.result.current.entry).toEqual({ teammateId: 'tm-ada', model: MODEL });
  });

  it('idle without a seam or space', () => {
    const { result } = renderHook(() => useChatDefaults(null, null, 'task'));
    expect(result.current.status).toBe('idle');
    expect(result.current.entry).toBeNull();
  });
});

describe('resolveChatDefault — the skip-when-default rule (§3.4)', () => {
  const ctx = {
    teammateExists: (id: string) => id === 'tm-ada',
    modelOffered: (model: string) => model === MODEL,
  };
  it('skips the card only when BOTH are set and BOTH resolve', () => {
    expect(resolveChatDefault({ teammateId: 'tm-ada', model: MODEL }, ctx)).toEqual({ skip: true, teammateId: 'tm-ada', model: MODEL, problems: [] });
    expect(resolveChatDefault({ teammateId: 'tm-ada' }, ctx).skip).toBe(false);
    expect(resolveChatDefault({ model: MODEL }, ctx).skip).toBe(false);
    expect(resolveChatDefault(null, ctx)).toEqual({ skip: false, teammateId: null, model: null, problems: [] });
  });
  it('names a default that no longer resolves and keeps the part that does', () => {
    const r = resolveChatDefault({ teammateId: 'tm-ada', model: 'retired' }, ctx);
    expect(r).toMatchObject({ skip: false, teammateId: 'tm-ada', model: null });
    expect(r.problems).toEqual(['Retired, the model set for these chats, is no longer offered.']);
    expect(resolveChatDefault({ teammateId: 'tm-gone', model: MODEL }, ctx).problems[0]).toBe('The teammate set for these chats is no longer in this space.');
  });
});

/* The phone arrangement (mockup 01a14cc4): rows, and a sheet with the two
   pickers. MobileSheet portals into the surface's host, so the phone mount
   provides one, as MobileShell does. */
function mountPhone(seam: ChatDefaultsSeam) {
  const options: ChatDefaultsOptions = { kinds: chatDefaultKindRows(), teammates: TEAMMATES };
  return render(
    <MobileSurfaceProvider sheetHost={document.body}>
      <ChatDefaultsSection
        heading="Chat defaults"
        nodeKey="local"
        phone
        wiring={{ seam, spaceId: SPACE, loadOptions: async () => options }}
      />
    </MobileSurfaceProvider>,
  );
}

describe('Chat defaults — on the phone', () => {
  it('draws one row per kind with teammate and model stacked, and no desktop table', async () => {
    const { seam } = fakeSeam({ [FIRST.kind]: { teammateId: 'tm-draco', model: MODEL } });
    mountPhone(seam);
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    expect(screen.queryByTestId('chat-defaults-table')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(row.textContent).toContain('Draco');
    expect(row.textContent).toContain(modelCatalog('local')[0]!.label);
    expect(row.getAttribute('data-complete')).toBe('true');
    // Only the kind with a default is listed until every kind is asked for.
    expect(screen.getByTestId('chat-defaults-rows').querySelectorAll('li')).toHaveLength(1);
    await showAllKinds();
    expect(screen.getByTestId('chat-defaults-rows').querySelectorAll('li')).toHaveLength(chatDefaultKindRows().length);
  });

  it('tapping a row opens a sheet with both pickers; Save writes one PATCH and closes it', async () => {
    const { seam, setChatDefaults } = fakeSeam();
    mountPhone(seam);
    await showAllKinds();
    fireEvent.click(await screen.findByTestId(`chat-default-row-${FIRST.kind}`));
    const sheet = await screen.findByTestId('chat-default-sheet');
    const teammates = within(sheet).getByRole('group', { name: 'Teammate' });
    const models = within(sheet).getByRole('group', { name: 'Model' });
    fireEvent.click(within(teammates).getByRole('radio', { name: 'Draco' }));
    fireEvent.click(within(models).getByRole('radio', { name: modelCatalog('local')[0]!.label }));
    expect(setChatDefaults).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByTestId('chat-default-save'));
    await waitFor(() => expect(setChatDefaults).toHaveBeenLastCalledWith(SPACE, { [FIRST.kind]: { teammateId: 'tm-draco', model: MODEL } }));
    await waitFor(() => expect(screen.queryByTestId('chat-default-sheet')).toBeNull());
  });

  it("shows a member's refusal inside the sheet, and keeps the sheet open", async () => {
    const { seam } = fakeSeam({}, 'Space owner/admin human principal required');
    mountPhone(seam);
    await showAllKinds();
    fireEvent.click(await screen.findByTestId(`chat-default-row-${FIRST.kind}`));
    const sheet = await screen.findByTestId('chat-default-sheet');
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Model' })).getByRole('radio', { name: modelCatalog('local')[0]!.label }));
    fireEvent.click(within(sheet).getByTestId('chat-default-save'));
    const refusal = await within(sheet).findByTestId(`chat-default-refusal-${FIRST.kind}`);
    expect(refusal.textContent).toMatch(/owner\/admin/);
    expect(screen.getByTestId('chat-default-sheet')).toBeTruthy();
  });

  it('a stored value that no longer resolves is shown in the row and checked in the sheet', async () => {
    const { seam } = fakeSeam({ [FIRST.kind]: { teammateId: 'tm-gone', model: 'retired-model' } });
    mountPhone(seam);
    const row = await screen.findByTestId(`chat-default-row-${FIRST.kind}`);
    expect(row.textContent).toMatch(/tm-gone \(no longer in this space\)/);
    expect(row.textContent).toMatch(/retired-model \(no longer offered\)/);
    fireEvent.click(row);
    const sheet = await screen.findByTestId('chat-default-sheet');
    expect((within(sheet).getByRole('radio', { name: /tm-gone/ }) as HTMLInputElement).checked).toBe(true);
    expect((within(sheet).getByRole('radio', { name: /retired-model/ }) as HTMLInputElement).checked).toBe(true);
  });
});
