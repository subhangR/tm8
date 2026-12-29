// @vitest-environment jsdom
/**
 * WHAT AN ANSWER READ — pure renders against hand-built models: this file tests what
 * the list shows, `ledger.test.ts` tests the fold behind it. Two rules are pinned here
 * because no other test can see them: no tool name and no identifier ever reaches the
 * page, and a row is a button only where a press can land, whatever its type.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, within } from '@testing-library/react';
import type { EntityId } from '@tm8/contract';
import { kindWord } from './ledger';
import { LedgerTree, type LedgerTreeModel } from './ledger-tree';

const TASK_1 = '019f0000-0000-7000-8000-000000000101';
const TASK_11 = '019f0000-0000-7000-8000-000000000102';
const TASK_111 = '019f0000-0000-7000-8000-000000000103';
const DOC_1 = '019f0000-0000-7000-8000-000000000201';
const AGENT_1 = '019f0000-0000-7000-8000-000000000301';
const BARE = '019f0000-0000-7000-8000-000000000401';
const TURN_A = '019f0000-0000-7000-8000-000000000901' as EntityId;
const TURN_B = '019f0000-0000-7000-8000-000000000902' as EntityId;
const EVERYTHING = [TASK_1, TASK_11, TASK_111, DOC_1, AGENT_1];

const turnThatRead = (messageId: EntityId, ids: string[]) => ({
  messageId, reads: { byKind: new Map<string, number>(), total: ids.length, ids }, creates: [], transitions: [], empty: false,
});

/** Task 1 > Task 1.1 > Task 1.1.1, Doc 1 and an agent; one answer read them all, the next only the doc. */
function model(ids: string[] = EVERYTHING, overrides?: Partial<LedgerTreeModel>): LedgerTreeModel {
  return {
    labels: new Map([
      [TASK_1, { kind: 'task', title: 'Task 1' }],
      [TASK_11, { kind: 'task', title: 'Task 1.1' }],
      [TASK_111, { kind: 'task', title: 'Task 1.1.1' }],
      [DOC_1, { kind: 'doc', title: 'Doc 1' }],
      [AGENT_1, { kind: 'work_session', title: 'Worker A' }],
    ]),
    parentOf: new Map<string, string | null>([[TASK_11, TASK_1], [TASK_111, TASK_11]]),
    creates: [],
    turns: [turnThatRead(TURN_A, ids), turnThatRead(TURN_B, [DOC_1])],
    transitions: [],
    statusNow: new Map([[TASK_1, 'in_review']]),
    ...overrides,
  };
}

type View = ReturnType<typeof render>;
const idsOf = (view: View) => view.getAllByTestId('ledger-row').map((row) => row.getAttribute('data-id'));
const nested = '.tch-ledger-tree__list--nested';

describe('the list', () => {
  it('shows what this answer read, a child under its parent, three levels deep', () => {
    const view = render(<LedgerTree model={model()} turnMessageId={TURN_A} />);
    expect(idsOf(view)).toEqual(EVERYTHING);
    const rows = view.getAllByTestId('ledger-row');
    expect(rows[2]!.closest(nested)?.parentElement?.closest(nested)).toBeTruthy();
    expect(rows[3]!.closest(nested)).toBeNull();
  });

  it('shows the reads of one answer only, and nothing for an answer that read nothing', () => {
    expect(idsOf(render(<LedgerTree model={model()} turnMessageId={TURN_B} />))).toEqual([DOC_1]);
    const none = render(<LedgerTree model={model([])} turnMessageId={TURN_A} />);
    expect(none.container.innerHTML).toBe('');
  });

  it('hangs a child under its nearest entry that is there when the middle of a chain is not', () => {
    const view = render(<LedgerTree model={model([TASK_1, TASK_111])} turnMessageId={TURN_A} />);
    const rows = view.getAllByTestId('ledger-row');
    expect(rows).toHaveLength(2);
    expect(rows[1]!.closest(nested)).toBeTruthy();
  });
});

describe('looking at one type only', () => {
  it('counts each type once and for all, and takes types in and out', () => {
    const view = render(<LedgerTree model={model()} turnMessageId={TURN_A} />);
    const words = () => view.getAllByTestId('ledger-kind-chip').map((chip) => chip.textContent);
    expect(words()).toEqual(['3 tasks', '1 doc', '1 agent']);
    fireEvent.click(view.getAllByTestId('ledger-kind-chip')[1]!);
    expect(idsOf(view)).toEqual([DOC_1]);
    // The counts do not change with what is picked.
    expect(words()).toEqual(['3 tasks', '1 doc', '1 agent']);
    fireEvent.click(view.getAllByTestId('ledger-kind-chip')[1]!);
    expect(idsOf(view)).toHaveLength(5);
  });

  it('keeps an entry whose type is not known, as one to pick like the others', () => {
    const view = render(<LedgerTree model={model([TASK_1, BARE])} turnMessageId={TURN_A} />);
    expect(view.getAllByTestId('ledger-kind-chip').map((chip) => chip.textContent)).toEqual(['1 task', '1 entry']);
    fireEvent.click(view.getAllByTestId('ledger-kind-chip')[1]!);
    expect(idsOf(view)).toEqual([BARE]);
  });

  it('offers no choice when there is only one type', () => {
    const view = render(<LedgerTree model={model([DOC_1])} turnMessageId={TURN_A} />);
    expect(view.queryByTestId('ledger-kind-chip')).toBeNull();
  });

  it('says types the way the rest of tm8 does, and never the way they are stored', () => {
    expect(kindWord('work_session', 1)).toBe('agent');
    expect(kindWord('work_session', 5)).toBe('agents');
    expect(kindWord('memory', 4)).toBe('memories');
    expect(kindWord('entity', 2)).toBe('entries');
    expect(kindWord('c:invoice', 3)).not.toContain('c:');
  });
});

describe('what a row says', () => {
  it('its name, and its state in a word', () => {
    const view = render(<LedgerTree model={model()} turnMessageId={TURN_A} />);
    const row = view.getAllByTestId('ledger-row')[0]!;
    expect(row.textContent).toBe('Task 1In review');
    expect(row.getAttribute('title')).toBe('Task: Task 1');
  });

  it('its type while its name is not known, never its identifier', () => {
    const view = render(<LedgerTree model={model([TASK_1, BARE], { labels: new Map([[TASK_1, { kind: 'task' }]]), statusNow: new Map() })} turnMessageId={TURN_A} />);
    const titles = view.getAllByTestId('ledger-row').map((row) => row.querySelector('.tch-ledger-tree__title')!);
    expect(titles.map((title) => title.textContent)).toEqual(['Task', 'Entry']);
    expect(titles.every((title) => title.getAttribute('data-placeholder') === 'true')).toBe(true);
    for (const row of view.getAllByTestId('ledger-row')) expect(row.getAttribute('title')).not.toContain('019f');
  });

  it('is a button for every type where an entry can be opened', () => {
    const onOpenEntity = vi.fn();
    const view = render(<LedgerTree model={model()} turnMessageId={TURN_A} onOpenEntity={onOpenEntity} />);
    const rows = view.getAllByTestId('ledger-row');
    expect(rows.every((row) => row.tagName === 'BUTTON')).toBe(true);
    fireEvent.click(within(view.container).getByText('Doc 1'));
    expect(onOpenEntity).toHaveBeenCalledWith(DOC_1);
  });

  it('is text where nothing can be opened; the types can still be picked', () => {
    const view = render(<LedgerTree model={model()} turnMessageId={TURN_A} />);
    expect(view.getAllByTestId('ledger-row').every((row) => row.tagName === 'SPAN')).toBe(true);
    expect(view.getAllByTestId('ledger-kind-chip')[0]!.tagName).toBe('BUTTON');
  });
});
