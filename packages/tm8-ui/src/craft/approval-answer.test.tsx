// @vitest-environment jsdom
/** What a person's answer is about, what happens to a note that is not sent yet, and what they are told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { CraftPageRole, DurableWorkspaceEvent, EntityId, SpaceId } from '@tm8/contract';
import { resetNav } from '../stores/navStore';
import { screenStackStore } from '../stores/screenStackStore';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import type { Seam as AnySeam } from '../data/seam';
import { olderPages } from '../views/PageAge';
import { CraftScreen, type CraftTarget } from './CraftScreen';
import { craftSourceFromSeam, fixtureCraftSource } from './craft-source';
import { useCraft } from './useCraft';

const SPACE = FIXTURE_SPACE_ID;
const CRAFT = 'craft-1' as EntityId;
beforeEach(() => { window.localStorage.clear?.(); resetNav(); screenStackStore.getState().clearAll(); olderPages.setState({ ids: [] }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
type Seam = ReturnType<typeof createFixtureSeam>;
type Source = ReturnType<typeof fixtureCraftSource>;
function Harness({ seam, source, onNotice }: { seam: Seam; source: Source; onNotice?: (text: string) => void }) {
  const [target, setTarget] = useState<CraftTarget>({ craftId: CRAFT });
  if (!target.craftId) return <div data-testid="went-home" />;
  return <CraftScreen seam={seam} spaceId={SPACE} nodeKey="fixture" source={source} craftId={target.craftId} pageId={target.pageId} onNavigate={setTarget} onNotice={onNotice} viewerId="viewer" />;
}
const doc = async (seam: Seam, title: string) =>
  (await seam.commands.createEntity({ clientMutationId: `t-${title}`, spaceId: SPACE, kind: 'doc', title })).entity!.id as EntityId;
const DOWN = Object.assign(new Error('cannot reach the tm8 node: TypeError: Failed to fetch'), { code: 'upstream_unavailable' });

async function waiting(prepare?: (seam: Seam) => void) {
  const seam = createFixtureSeam();
  await seam.openSpace(SPACE);
  prepare?.(seam);
  const source = fixtureCraftSource(seam, SPACE, [{ id: CRAFT, title: 'Dashboard' }]);
  source.crafts.get(CRAFT)!.product = { pages: [], approvals: [] };
  await source.giveRole(CRAFT, await doc(seam, 'Brief'), 'brief');
  await source.giveRole(CRAFT, await doc(seam, 'Screens'), 'prototype');
  const notices: string[] = [];
  const view = render(<Harness seam={seam} source={source} onNotice={(text) => notices.push(text)} />);
  const box = () => within(view.getByTestId('cpo-approval-1'));
  await waitFor(() => box().getByRole('button', { name: 'Approve' }));
  return { seam, source, view, box, notices };
}
/** What an agent's save does on a live connection: the version moves and the open craft is told. Null: the page is emptied. */
async function agentSaves(source: Source, role: CraftPageRole, version: number | null) {
  const craft = source.crafts.get(CRAFT)!;
  craft.product = { ...craft.product!, pages: craft.product!.pages.map((p) => (p.role === role ? { ...p, version } : p)) };
  await act(async () => { await source.rename(CRAFT, craft.title, craft.version); });
}

const tabs = (view: ReturnType<typeof render>) => within(view.getByTestId('craft-tab-strip')).getAllByRole('tab');

describe('an answer is about what the person saw', () => {
  it('a page that is saved while the box is on the screen is looked at before it can be approved', async () => {
    const { source, view, box } = await waiting();
    const answer = vi.spyOn(source, 'answer');
    await agentSaves(source, 'prototype', 9);
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('A page changed while you were reading. Prototype is now version 9. Look at it again, then answer.'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(box().getByRole('button', { name: 'I looked at it' }));
    expect(view.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(box().getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(answer.mock.calls[0]![1].pages.map((page) => page.version)).toEqual([1, 9]));
  });

  it('also when this screen could not show the newer text: the page says that it is older, until it has it', async () => {
    const seam = createFixtureSeam();
    await seam.openSpace(SPACE);
    const source = fixtureCraftSource(seam, SPACE, [{ id: CRAFT, title: 'Dashboard' }]);
    source.crafts.get(CRAFT)!.product = { pages: [], approvals: [] };
    await source.giveRole(CRAFT, await doc(seam, 'Brief'), 'brief');
    const map = (await seam.commands.createEntity({
      clientMutationId: 't-map', spaceId: SPACE, kind: 'graph', title: 'Screens', content: { nodes: [{ id: 'a', spec: { kind: 'task', title: 'First screen' } }], edges: [] },
    })).entity!.id as EntityId;
    await source.giveRole(CRAFT, map, 'prototype');
    const view = render(<Harness seam={seam} source={source} />);
    const box = () => within(view.getByTestId('cpo-approval-1'));
    const openPage = async () => {
      fireEvent.click(await waitFor(() => box().getByRole('button', { name: 'Prototype' })));
      await waitFor(() => view.getByTestId('crf-canvas-pane'));
    };
    await openPage();
    await waitFor(() => view.getByText('First screen'));
    /* The page moves on, and this screen cannot read the newer one. */
    const read = seam.entity;
    seam.entity = (async (id: EntityId) => { if (id === map) throw DOWN; return read(id); }) as typeof read;
    const craft = source.crafts.get(CRAFT)!;
    craft.pages = craft.pages.map((page) => (page.id === map ? { ...page, version: 2 } : page));
    await agentSaves(source, 'prototype', 2);
    await waitFor(() => view.getByText('This is an older version.'), { timeout: 4000 });
    expect(view.getByText('First screen')).toBeTruthy();
    fireEvent.click(tabs(view)[0]!);
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Prototype is now version 2.'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(box().getByRole('button', { name: 'I looked at it' }));
    await waitFor(() => box().getByRole('button', { name: 'Approve' }));
    /* The newer one comes with Retry, and is not asked about again. tm8 is back once the page said that it could not be
       read: before that, its first read may still be on its way, and would find it. */
    await openPage();
    const retry = await waitFor(() => view.getByRole('button', { name: 'Retry' }));
    seam.entity = (async (id: EntityId) => ({ ...(await read(id)), ...(id === map ? { version: 2 } : {}) })) as typeof read;
    fireEvent.click(retry);
    await waitFor(() => view.getByText('First screen'));
    fireEvent.click(tabs(view)[0]!);
    await waitFor(() => box().getByRole('button', { name: 'Approve' }));
  });

  it('also when it is saved while the person reads another page: the box is gone then, and still knows what it showed', async () => {
    const { source, view, box } = await waiting();
    fireEvent.click(box().getByRole('button', { name: 'Brief' }));
    await waitFor(() => expect(view.queryByTestId('product-overview')).toBeNull());
    await agentSaves(source, 'prototype', 9);
    await agentSaves(source, 'brief', 4);
    fireEvent.click(tabs(view)[0]!);
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe(
      'Pages changed while you were reading. Brief is now version 4, Prototype is now version 9. Look at them again, then answer.'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(box().getByRole('button', { name: 'I looked at them' }));
    /* Once looked at, that is what the box showed: it does not ask twice. */
    fireEvent.click(tabs(view)[1]!);
    await waitFor(() => expect(view.queryByTestId('product-overview')).toBeNull());
    fireEvent.click(tabs(view)[0]!);
    await waitFor(() => box().getByRole('button', { name: 'Approve' }));
    expect(view.queryByRole('alert')).toBeNull();
  });
});

describe('a page cannot slip past the person', () => {
  it('by being emptied and written again: the approval could not be answered in between, and the box remembers', async () => {
    const { source, view, box } = await waiting();
    await agentSaves(source, 'prototype', null);
    await waitFor(() => expect(view.getByTestId('cpo-approval-1').textContent).toContain('Not ready'));
    await agentSaves(source, 'prototype', 9);
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Prototype is now version 9.'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
  });
  it('by another page taking its role', async () => {
    const { seam, source, view, box } = await waiting();
    const other = await doc(seam, 'Other screens');
    const craft = source.crafts.get(CRAFT)!;
    craft.product = { ...craft.product!, pages: craft.product!.pages.map((page) => (page.role === 'prototype' ? { ...page, entityId: other, version: 1 } : page)) };
    await act(async () => { await source.rename(CRAFT, craft.title, craft.version); });
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('A page changed while you were reading. Prototype is now another page. Look at it again, then answer.'));
    expect(box().queryByRole('button', { name: 'Approve' })).toBeNull();
  });
  it('but what they answered themselves is what they know: the next change is told by the approval', async () => {
    const { source, view, box } = await waiting();
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(view.getByTestId('cpo-approval-1').textContent).toContain('You approved the prototype.'));
    const craft = source.crafts.get(CRAFT)!;
    craft.product = { ...craft.product!, approvals: craft.product!.approvals.map((last) => ({ ...last, moved: ['prototype'] as CraftPageRole[] })) };
    await agentSaves(source, 'prototype', 2);
    await waitFor(() => box().getByRole('button', { name: 'Approve' }));
    expect(view.getByTestId('cpo-approval-1').textContent).toContain('Prototype went from version 1 to version 2 after it was approved.');
    expect(view.queryByRole('alert')).toBeNull();
  });
});

describe('a note is not lost', () => {
  const write = (box: () => ReturnType<typeof within>, text: string) => {
    fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    fireEvent.change(box().getByRole('textbox'), { target: { value: text } });
  };
  it('when the network drops as it is sent: it says so and keeps the note', async () => {
    const { source, view, box } = await waiting();
    write(box, 'Bigger numbers');
    source.answer = async () => { throw DOWN; };
    source.read = async () => { throw DOWN; };
    fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('tm8 did not reply, so your answer may have been recorded. If this still waits in a moment, send it again.'));
    expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers');
  });
  it('when the craft cannot be read again: what is there stays', async () => {
    const { source, view, box } = await waiting();
    write(box, 'Bigger numbers');
    const read = vi.spyOn(source, 'read').mockRejectedValueOnce(DOWN);
    await agentSaves(source, 'brief', 2);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(view.queryByTestId('dsn-error')).toBeNull();
    expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers');
  });
  it('while the person looks at the page it is about', async () => {
    const { view, box } = await waiting();
    write(box, 'On the second screen the ');
    fireEvent.click(box().getByRole('button', { name: 'Prototype' }));
    await waitFor(() => expect(view.queryByTestId('product-overview')).toBeNull());
    fireEvent.click(tabs(view)[0]!);
    await waitFor(() => expect(box().getByRole('textbox')).toHaveProperty('value', 'On the second screen the '));
  });
});

describe('an answer on its way', () => {
  /** The person asks for changes, and leaves the overview before tm8 replies. `answer` ends the wait. */
  async function leaving() {
    const world = await waiting();
    const { source, view, box } = world;
    const answer = source.answer;
    let reply: (error?: unknown) => void = () => undefined;
    const sent = vi.fn((id: EntityId, given: Parameters<typeof answer>[1]) => new Promise<void>((done, fail) => {
      reply = (error) => (error ? fail(error) : done(answer(id, given)));
    }));
    source.answer = sent;
    fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    const leave = async () => {
      fireEvent.click(tabs(view).at(-1)!);
      await waitFor(() => expect(view.queryByTestId('product-overview')).toBeNull());
    };
    const back = async () => {
      fireEvent.click(tabs(view)[0]!);
      await waitFor(() => expect(view.getByTestId('product-overview')).toBeTruthy());
    };
    fireEvent.click(box().getByRole('button', { name: 'Brief' }));
    await waitFor(() => expect(view.queryByTestId('product-overview')).toBeNull());
    return { ...world, sent, leave, back, reply: (error?: unknown) => act(async () => reply(error)) };
  }

  it('is not offered again, and nothing of it is left once it is recorded', async () => {
    const { box, sent, leave, back, reply, notices } = await leaving();
    await back();
    expect(box().getByRole('button', { name: 'Sending…' })).toHaveProperty('disabled', true);
    expect(box().getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    await leave();
    await reply();
    await waitFor(() => expect(notices).toEqual(['Approve the prototype: your answer was recorded.']));
    await back();
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    expect(box().queryByRole('textbox')).toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('is told when it was refused, and the reason waits beside the note', async () => {
    const { view, box, back, reply, notices } = await leaving();
    await reply(Object.assign(new Error('approval 1 already stands: nothing on its pages has changed since'), { code: 'conflict' }));
    const why = 'Approval 1 already stands: nothing on its pages has changed since';
    await waitFor(() => expect(notices).toEqual([`Approve the prototype: ${why}`]));
    await back();
    expect(view.getByRole('alert').textContent).toBe(why);
    expect(box().getByRole('textbox')).toHaveProperty('value', 'Bigger numbers');
    expect(box().getAllByRole('button', { name: 'Ask for changes' })[0]).toHaveProperty('disabled', false);
  });

  it('is there on the screen the person came back to, also when that screen hears nothing of it', async () => {
    const { seam, source, view, sent, back, reply } = await leaving();
    await back();
    view.unmount();
    source.subscribe = () => () => undefined;
    const again = render(<Harness seam={seam} source={source} />);
    const box = () => within(again.getByTestId('cpo-approval-1'));
    await waitFor(() => box().getByRole('button', { name: 'Sending…' }));
    await reply();
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('says nothing twice: with the box on the screen there is no notice', async () => {
    const { box, back, reply, notices } = await leaving();
    await back();
    await reply();
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    expect(notices).toEqual([]);
  });
});

describe('an answer whose reply was lost', () => {
  async function lost() {
    const world = await waiting();
    const { source, view, box } = world;
    const { answer, read } = source;
    const sent = vi.fn(async (id: EntityId, given: Parameters<typeof answer>[1]) => { await answer(id, given); throw DOWN; });
    source.answer = sent;
    source.read = async () => { throw DOWN; };
    fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    const send = () => fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
    send();
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('tm8 did not reply'));
    return { ...world, sent, send, online: () => { source.read = read; } };
  }

  it('is looked for before it is sent again', async () => {
    const { view, box, sent, send, online } = await lost();
    send();
    await waitFor(() => expect(box().getByRole('button', { name: 'Ask for changes' })).toHaveProperty('disabled', false));
    expect(view.getByRole('alert').textContent).toContain('tm8 did not reply');
    expect(sent).toHaveBeenCalledTimes(1);
    online();
    send();
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    expect(box().queryByRole('textbox')).toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('leaves nothing behind when the craft shows it later', async () => {
    const { source, view, box, online } = await lost();
    online();
    await agentSaves(source, 'brief', 2);
    await waitFor(() => expect(box().getByText('You asked for changes to the prototype.')).toBeTruthy());
    /* What was under way goes once the answer is on the screen. */
    await waitFor(() => expect(box().queryByRole('textbox')).toBeNull());
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('is sent again when it never arrived', async () => {
    const { source, view, box } = await waiting();
    const answer = source.answer;
    const sent = vi.fn(async () => { throw DOWN; });
    source.answer = sent;
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('tm8 did not reply'));
    source.answer = answer;
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(box().getByText('You approved the prototype.')).toBeTruthy());
  });
});

describe('two taps on “I looked at it”', () => {
  it('press nothing else: the line keeps its place, and for half a second no button takes a press', async () => {
    const { source, view, box } = await waiting();
    const answer = vi.spyOn(source, 'answer');
    fireEvent.click(box().getByRole('button', { name: 'Add a note' }));
    fireEvent.change(box().getByRole('textbox'), { target: { value: 'Good' } });
    await agentSaves(source, 'prototype', 9);
    const line = (await waitFor(() => view.getByRole('alert'))).textContent!;
    fireEvent.click(box().getByRole('button', { name: 'I looked at it' }));
    expect(view.queryByRole('alert')).toBeNull();
    expect(box().getByText('You looked at Prototype, version 9.')).toBeTruthy();
    /* What stood there still takes its room, unseen and unsaid. */
    expect(box().getByText(line).getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(box().getByRole('button', { name: 'Remove the note' }));
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    expect(answer).not.toHaveBeenCalled();
    expect(box().getByRole('textbox')).toHaveProperty('value', 'Good');
    await waitFor(() => expect(box().getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  });
});

describe('what a person is told', () => {
  it('when only the reply was lost, the answer that is there is shown', async () => {
    const { source, view, box } = await waiting();
    const answer = source.answer;
    source.answer = async (id, given) => { await answer(id, given); throw DOWN; };
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(view.getByTestId('cpo-approval-1').textContent).toContain('You approved the prototype.'));
    expect(view.queryByRole('alert')).toBeNull();
  });
  it('a refusal in the node\'s words, with the keyboard on the approval; never the text of a bug', async () => {
    const { source, view, box } = await waiting();
    const press = () => { const button = box().getByRole('button', { name: 'Approve' }); button.focus(); fireEvent.click(button); };
    source.answer = async () => { throw Object.assign(new Error('approval 1 already stands: nothing on its pages has changed since'), { code: 'conflict' }); };
    press();
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('Approval 1 already stands: nothing on its pages has changed since'));
    expect(document.activeElement).toBe(view.getByTestId('cpo-approval-1'));
    source.answer = async () => { throw Object.assign(new Error('TypeError: pages is undefined'), { code: 'invariant_violation' }); };
    press();
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('Your answer was not recorded.'));
  });
  it('a refusal does not come back once the person has looked at the page that changed', async () => {
    const { source, view, box } = await waiting();
    source.answer = async () => { throw Object.assign(new Error('a page changed after it was read: look at it again'), { code: 'conflict' }); };
    fireEvent.click(box().getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('A page changed after it was read: look at it again'));
    await agentSaves(source, 'prototype', 9);
    fireEvent.click(await waitFor(() => box().getByRole('button', { name: 'I looked at it' })));
    await waitFor(() => box().getByRole('button', { name: 'Approve' }));
    expect(view.queryByRole('alert')).toBeNull();
  });
  it('why a page could not have a role, also in a product that is a page of another craft', async () => {
    const seam = createFixtureSeam();
    await seam.openSpace(SPACE);
    const inner = 'nested-1' as EntityId;
    const source = fixtureCraftSource(seam, SPACE, [{ id: CRAFT, title: 'Outer' }, { id: inner, title: 'Inner', product: { pages: [], approvals: [] } }]);
    await source.placePage(CRAFT, inner, 1);
    await doc(seam, 'First screens');
    const notices: string[] = [];
    const view = render(<Harness seam={seam} source={source} onNotice={(text) => notices.push(text)} />);
    await waitFor(() => view.getByTestId('craft-pages-btn'));
    fireEvent.click(view.getByTestId('craft-pages-btn'));
    fireEvent.click(await waitFor(() => view.getAllByTestId('craft-pages-item').find((item) => item.textContent === 'Inner')!));
    const nested = within(await waitFor(() => view.getByTestId('dsn-nested')));
    for (const [message, code, told] of [
      ['the brief of this craft is already "Goals": take that page out, or its role, first', 'conflict', 'The brief of this craft is already "Goals": take that page out, or its role, first'],
      ['cannot reach the tm8 node: TypeError: Failed to fetch', 'upstream_unavailable', 'Could not give that page the role.'],
    ]) {
      source.giveRole = async () => { throw Object.assign(new Error(message), { code }); };
      fireEvent.click((await waitFor(() => nested.getAllByRole('button', { name: 'Choose a page' })))[0]!);
      fireEvent.click(await waitFor(() => nested.getAllByTestId('membership-option').find((option) => option.textContent!.includes('First screens'))!));
      await waitFor(() => expect(notices.at(-1)).toBe(told));
    }
  });
});

it('a request for the chat shows the chat, also while a session is on the left', async () => {
  const { view, box } = await waiting((seam) => {
    const read = seam.connections.bind(seam);
    seam.connections = (async (id: EntityId, query: { types?: string[] }) => (id !== CRAFT ? read(id, query as never)
      : { items: query.types?.includes('about') ? [{ id: 'e1', type: 'about', createdAt: '2026-12-22T12:00:00Z', source: { id: 's1', kind: 'work_session', title: 'Birch', createdAt: '2026-12-22T12:00:00Z', deletedAt: null, state: {} }, target: { id: CRAFT } }] : [], nextCursor: null })) as never;
  });
  await waitFor(() => view.getByTestId('crf-side-session'));
  fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
  fireEvent.change(box().getByRole('textbox'), { target: { value: 'Bigger numbers' } });
  fireEvent.click(box().getByRole('button', { name: 'Ask for changes' }));
  fireEvent.click(await waitFor(() => box().getByRole('button', { name: 'Put it in the chat' })));
  await waitFor(() => expect(view.getByTestId('crf-side-chat').hidden).toBe(false));
  await waitFor(() => expect((view.getByLabelText('Message the chat agent', { selector: 'textarea' }) as HTMLTextAreaElement).value).toContain('Bigger numbers'));
  expect(view.getByTestId('crf-side-picker').textContent).toContain('New chat');
});

it('the pages of a craft that was just made are not marked as changed by their own creation', async () => {
  const listeners: ((event: DurableWorkspaceEvent) => void)[] = [];
  const page = (version: number) => ({ id: 'p1', kind: 'doc', title: 'Brief', version, activityAt: '', badges: {} });
  let version = 1;
  const seam = {
    entity: async () => ({ id: CRAFT, title: 'Dashboard', version: 1, kind: 'craft', state: { kind: 'craft', pageCount: 1, pageKinds: ['doc'] }, content: { kind: 'craft', description: '', pages: [page(version)] } }),
    onEvent: (cb: (event: DurableWorkspaceEvent) => void) => { listeners.push(cb); return () => undefined; },
  } as unknown as AnySeam;
  const source = craftSourceFromSeam(seam, SPACE as SpaceId);
  let updated: ReadonlySet<string> = new Set();
  function Probe() { updated = useCraft(source, CRAFT, null).updated; return null; }
  render(<Probe />);
  await act(async () => { await Promise.resolve(); });
  const tell = (v: number) => act(async () => { for (const cb of listeners) cb({ type: 'entity.upsert', entity: page(v) } as never); await Promise.resolve(); });
  await tell(1);
  expect([...updated]).toEqual([]);
  version = 2;
  await tell(2);
  expect([...updated]).toEqual(['p1']);
});
