// @vitest-environment jsdom
/**
 * THE OVERVIEW OF A PRODUCT CRAFT: its pages under the ten steps, and the
 * approvals answered where they stand. A blank craft's overview is not here
 * (craft-screen.test.tsx).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { CRAFT_APPROVALS, CRAFT_PAGE_ROLES, type CraftApprovalNumber, type CraftApprovalRecord, type CraftPageRole, type EntityId, type EntitySummary } from '@tm8/contract';
import type { CraftPageRow } from './craft-source';
import { ProductOverview, type ProductOverviewProps } from './ProductOverview';

afterEach(cleanup);

type Versions = Partial<Record<CraftPageRole, number | null>>;
const EMPTY: Versions = { brief: null, solution: null, architecture: null, infrastructure: null, plan: null, tests: null, runbook: null };
const ASKED: Versions = { ...EMPTY, brief: 3, prototype: 5 };

const pageId = (role: string) => `${role}-page` as EntityId;
const row = (id: string, kind: string, title: string): CraftPageRow =>
  ({ id: id as EntityId, kind, title, version: 1, activityAt: '2026-12-22T10:00:00.000Z', position: 1, running: false });
const covered = (approval: CraftApprovalNumber, versions: Versions) =>
  CRAFT_APPROVALS[approval - 1]!.covers.map((role) => ({ role, entityId: `${role}-page`, version: versions[role]! }));
const answer = (approval: CraftApprovalNumber, versions: Versions, over: Partial<CraftApprovalRecord> = {}): CraftApprovalRecord => ({
  id: `answer-${approval}`, approval, decision: 'approved', note: null, pages: covered(approval, versions), moved: [],
  by: { id: 'olive', displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z', ...over,
});

function mount(versions: Versions, approvals: CraftApprovalRecord[] = [], over: Partial<ProductOverviewProps> = {}) {
  const held = CRAFT_PAGE_ROLES.filter(({ role }) => versions[role] !== undefined);
  const props: ProductOverviewProps = {
    craftId: 'craft-1' as EntityId,
    product: { pages: held.map(({ role }) => ({ role, entityId: `${role}-page`, version: versions[role]! })), approvals },
    pages: held.map(({ role, kind, name }) => row(`${role}-page`, kind, name)),
    viewerId: 'olive',
    onAnswer: vi.fn(async () => null),
    onGiveRole: vi.fn(async () => true),
    candidates: vi.fn(async () => []),
    onOpenPage: vi.fn(),
    onAsk: vi.fn(),
    ...over,
  };
  return { props, view: render(<ProductOverview {...props} />) };
}
type View = ReturnType<typeof render>;
const step = (view: View, n: number) => view.getAllByTestId('cpo-step')[n - 1]!;
const box = (view: View, n: number) => view.getByTestId(`cpo-approval-${n}`);
const press = (inside: HTMLElement, name: string | RegExp) => fireEvent.click(within(inside).getByRole('button', { name }));

describe('the path', () => {
  it('hangs each page under its step with its version, and opens it', () => {
    const { view, props } = mount(ASKED);
    expect(view.getAllByTestId('cpo-step').map((el) => within(el).getByRole('heading', { level: 2 }).textContent)).toEqual([
      '1Plan', '2Design', '3Secure', '4Infrastructure', '5Build', '6Test', '7Raise PR', '8Merge', '9Deploy', '10Operate']);
    expect(step(view, 1).textContent).toContain('Version 3');
    press(step(view, 1), 'Brief');
    expect(props.onOpenPage).toHaveBeenCalledWith(pageId('brief'));
    /* Security has no page of its own. */
    press(step(view, 3), 'Architecture');
    expect(props.onOpenPage).toHaveBeenLastCalledWith(pageId('architecture'));
  });

  it('puts no version and no number on what is not written', () => {
    const { view } = mount(EMPTY);
    for (const n of [1, 3, 4, 5, 6, 7, 8, 9, 10]) expect(step(view, n).textContent).toContain('Not started');
    expect(view.container.textContent).not.toMatch(/Version|\b0\b/);
  });

  it('puts the next page to write in the chat, and only that one', () => {
    const { view, props } = mount(EMPTY);
    expect(view.getAllByRole('button', { name: 'Ask the chat for it' })).toHaveLength(1);
    press(step(view, 1), 'Ask the chat for it');
    expect(props.onAsk).toHaveBeenCalledWith('Write this craft’s Brief page. It holds goal, users, what done means, what is left out. ');
    cleanup();
    /* The chat takes a graph page for a plan of tasks. The architecture is not one, so it is told. */
    const { view: later, props: next } = mount({ ...ASKED, solution: 2 }, [answer(1, ASKED)]);
    press(step(later, 2), 'Ask the chat for it');
    expect(next.onAsk).toHaveBeenCalledWith(expect.stringMatching(/^Write this craft’s Architecture page\. .* It is a graph of the type architecture, not a plan of tasks: .*\. $/));
    cleanup();
    /* While a person is asked, nothing is next. */
    expect(mount(ASKED).view.queryByRole('button', { name: 'Ask the chat for it' })).toBeNull();
  });

  it('gives a role no page has: a page that is there, or a question to the chat', async () => {
    const sketch = { id: 'sketch', kind: 'artifact', title: 'Sketch' } as EntitySummary;
    const taken = { id: 'brief-page', kind: 'doc', title: 'Brief' } as EntitySummary;
    const { view, props } = mount({ ...EMPTY, brief: 3 }, [], { candidates: async () => [taken, sketch] });
    const design = step(view, 2);
    press(design, 'Ask the chat for it');
    expect(props.onAsk).toHaveBeenCalledWith(expect.stringMatching(/^This craft has no Prototype page\. Make it, and add it with the role prototype\. /));
    press(design, 'Choose a page');
    /* Not a page that has a role already. */
    await waitFor(() => expect(within(design).getAllByTestId('membership-option').map((el) => el.textContent)).toEqual([expect.stringContaining('Sketch')]));
    fireEvent.click(within(design).getByTestId('membership-option'));
    expect(props.onGiveRole).toHaveBeenCalledWith('sketch', 'prototype');
  });

  it('on a phone leaves the choice of a page to a computer, and still puts the next one in the chat', () => {
    const { view } = mount({ ...EMPTY, brief: 3 }, [], { onGiveRole: undefined, candidates: undefined });
    expect(within(step(view, 2)).getByRole('button', { name: 'Ask the chat for it' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Choose a page' })).toBeNull();
  });

  it('lists the pages without a role apart', () => {
    const { view, props } = mount(ASKED, [], { pages: [row('brief-page', 'doc', 'Brief'), row('notes', 'doc', 'Interview notes')] });
    const others = view.getByRole('region', { name: 'Other pages' });
    expect(within(others).queryByText('Brief')).toBeNull();
    press(others, 'Interview notes');
    expect(props.onOpenPage).toHaveBeenCalledWith('notes');
  });

  it('leads to the full design on one page, once some of it is written', () => {
    const onOpenDesign = vi.fn();
    const read = { name: 'Read the full design on one page' };
    expect(mount(ASKED, [], { onOpenDesign }).view.queryByRole('button', read)).toBeNull();
    cleanup();
    const { view } = mount({ ...ASKED, solution: 2 }, [answer(1, ASKED)], { onOpenDesign });
    press(step(view, 4), read.name);
    expect(onOpenDesign).toHaveBeenCalled();
    cleanup();
    expect(mount({ ...ASKED, solution: 2 }).view.queryByRole('button', read)).toBeNull();
  });
});

describe('an approval, in place', () => {
  it('shows what you decide on and what happens next, and is linked from the top', () => {
    const { view } = mount(ASKED);
    const ask = box(view, 1);
    expect(step(view, 2).contains(ask)).toBe(true);
    expect(within(ask).getByRole('heading', { name: 'Approve the prototype' })).toBeTruthy();
    expect(ask.textContent).toContain('Waiting for you');
    expect(within(ask).getAllByTestId('cpo-decides-on').map((el) => el.textContent)).toEqual(['BriefVersion 3', 'PrototypeVersion 5']);
    expect(ask.textContent).toContain('You are asked again');
    press(view.getByTestId('cpo-head'), /Approve the prototype/);
    expect(document.activeElement).toBe(ask);
    /* The others say what they wait for, and offer nothing to press. */
    expect(box(view, 2).textContent).toContain('Approval 1 comes first.');
    expect(within(box(view, 2)).queryByRole('button')).toBeNull();
  });

  it('approves the versions on the screen, with a note if there is one', async () => {
    const { view, props } = mount(ASKED);
    press(box(view, 1), 'Approve');
    expect(props.onAnswer).toHaveBeenCalledWith({ approval: 1, decision: 'approved', pages: covered(1, ASKED) });
    await waitFor(() => expect(within(box(view, 1)).getByRole('button', { name: 'Approve' })).toHaveProperty('disabled', false));

    press(box(view, 1), 'Add a note');
    fireEvent.change(within(box(view, 1)).getByRole('textbox', { name: 'Note' }), { target: { value: ' Good ' } });
    press(box(view, 1), 'Approve');
    expect(props.onAnswer).toHaveBeenLastCalledWith({ approval: 1, decision: 'approved', pages: covered(1, ASKED), note: 'Good' });
    await waitFor(() => expect(within(box(view, 1)).queryByRole('textbox')).toBeNull());
  });

  it('needs a note to ask for changes', async () => {
    const { view, props } = mount(ASKED);
    press(box(view, 1), 'Ask for changes');
    press(box(view, 1), 'Ask for changes');
    expect(within(box(view, 1)).getByRole('alert').textContent).toBe('Say what should change.');
    expect(props.onAnswer).not.toHaveBeenCalled();
    fireEvent.change(within(box(view, 1)).getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Bigger numbers' } });
    press(box(view, 1), 'Ask for changes');
    expect(props.onAnswer).toHaveBeenCalledWith({ approval: 1, decision: 'changes_asked', pages: covered(1, ASKED), note: 'Bigger numbers' });
    await waitFor(() => expect(within(box(view, 1)).queryByRole('textbox')).toBeNull());
  });

  it('Escape puts the note away; nothing is sent', () => {
    const { view, props } = mount(ASKED);
    press(box(view, 1), 'Ask for changes');
    fireEvent.keyDown(within(box(view, 1)).getByRole('textbox'), { key: 'Escape' });
    expect(within(box(view, 1)).queryByRole('textbox')).toBeNull();
    expect(props.onAnswer).not.toHaveBeenCalled();
  });

  it('says why an answer was not recorded, and keeps the note', async () => {
    const { view } = mount(ASKED, [], { onAnswer: async () => 'A page changed while you were reading.' });
    press(box(view, 1), 'Ask for changes');
    fireEvent.change(within(box(view, 1)).getByRole('textbox'), { target: { value: 'Bigger numbers' } });
    press(box(view, 1), 'Ask for changes');
    await waitFor(() => expect(within(box(view, 1)).getByRole('alert').textContent).toBe('A page changed while you were reading.'));
    expect(within(box(view, 1)).getByRole('textbox')).toHaveProperty('value', 'Bigger numbers');
  });

  it('becomes the record: who, which versions, the note', () => {
    const { view } = mount(ASKED, [answer(1, ASKED, { note: 'Good' })]);
    expect(box(view, 1).textContent).toContain('You approved the prototype.');
    expect(box(view, 1).textContent).toContain('Brief, version 3');
    expect(box(view, 1).textContent).toContain('Good');
    expect(within(box(view, 1)).queryByRole('button', { name: 'Approve' })).toBeNull();
    cleanup();
    const other = mount(ASKED, [answer(1, ASKED)], { viewerId: 'oren' });
    expect(box(other.view, 1).textContent).toContain('Olive approved the prototype.');
  });

  it('says why it stands when a page is at another version than the one approved', () => {
    const same = 'Nothing on the pages it covers has changed since.';
    expect(box(mount({ ...ASKED, brief: 4 }, [answer(1, ASKED)]).view, 1).textContent).toContain(same);
    cleanup();
    expect(box(mount(ASKED, [answer(1, ASKED)]).view, 1).textContent).not.toContain(same);
  });

  it('takes a yes back with a note, while it can be answered', () => {
    const { view, props } = mount(ASKED, [answer(1, ASKED)]);
    press(box(view, 1), 'Ask for changes');
    fireEvent.change(within(box(view, 1)).getByRole('textbox'), { target: { value: 'I missed the phone' } });
    press(box(view, 1), 'Ask for changes');
    expect(props.onAnswer).toHaveBeenCalledWith({ approval: 1, decision: 'changes_asked', pages: covered(1, ASKED), note: 'I missed the phone' });
  });

  it('opens again when an approved page changed, and says which', () => {
    const { view } = mount({ ...ASKED, prototype: 6 }, [answer(1, ASKED, { moved: ['prototype'] })]);
    expect(box(view, 1).textContent).toContain('Changed since approval');
    expect(box(view, 1).textContent).toContain('Prototype went from version 5 to version 6 after it was approved.');
    expect(within(box(view, 1)).getByRole('button', { name: 'Approve' })).toBeTruthy();
    cleanup();
    /* While it cannot be answered it says so, and offers nothing to press. */
    const { prototype: _gone, ...rest } = ASKED;
    const early = mount(rest, [answer(1, ASKED, { moved: ['prototype'] })]);
    expect(box(early.view, 1).textContent).toContain('Prototype was taken out after it was approved.');
    expect(within(box(early.view, 1)).queryByRole('button')).toBeNull();
  });

  it('after changes were asked nothing waits; the note goes to the chat, or the no is taken back', () => {
    const { view, props } = mount(ASKED, [answer(1, ASKED, { decision: 'changes_asked', note: 'Bigger numbers' })]);
    expect(box(view, 1).textContent).toContain('You asked for changes to the prototype.');
    expect(box(view, 1).textContent).not.toContain('Waiting for you');
    press(box(view, 1), 'Put it in the chat');
    expect(props.onAsk).toHaveBeenCalledWith(expect.stringContaining('Bigger numbers'));
    press(box(view, 1), 'Approve as it is');
    expect(props.onAnswer).toHaveBeenCalledWith({ approval: 1, decision: 'approved', pages: covered(1, ASKED) });
  });

  it('asks again when the change is there, and shows what was asked for', () => {
    const { view } = mount({ ...ASKED, prototype: 6 }, [answer(1, ASKED, { decision: 'changes_asked', note: 'Bigger numbers', moved: ['prototype'] })]);
    expect(box(view, 1).textContent).toContain('Waiting for you');
    expect(box(view, 1).textContent).toContain('Bigger numbers');
    expect(within(box(view, 1)).getAllByTestId('cpo-decides-on').map((el) => el.textContent)).toEqual(['BriefVersion 3', 'PrototypeVersion 6, new since then']);
  });
});
