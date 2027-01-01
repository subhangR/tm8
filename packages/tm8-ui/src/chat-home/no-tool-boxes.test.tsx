// @vitest-environment jsdom
/**
 * THERE ARE NO TOOL CALL BOXES IN THE TRANSCRIPT — and now, no chips either.
 *
 * A turn that read nine entities used to draw nine bordered cards, each
 * announcing `tm8_read` and offering its own Input/Result payload dump. The
 * first revision folded them to one deduped chip row. This revision replaces
 * the chips with the LEDGER (design 01a023e1, ruling 1): what a turn did to
 * the graph, as sentences —
 *
 *   Read 3 tasks, 4 docs        ← ONE counted line per turn
 *   ┃ Task 1 · New task …  CREATED  ← one highlighted card per create (D9)
 *   Task 1  in_progress → done  ← one line per transition
 *
 * WHAT IS DELIBERATELY KEPT from the original ruling, as assertions: no
 * bordered card, no tool NAME anywhere in the rendered turn, no payload
 * disclosures (`<details>`), no payload dumps (`<pre>`). A reinstated box
 * breaks nothing and passes every other suite — only an explicit ban can see
 * it. WHAT IS DELIBERATELY REVERSED: "a plain call draws nothing of its own" —
 * plain calls now draw ledger lines, and the chip row is gone. And, since the
 * step list (advisor D15), "a call that touched nothing leaves NO trace" is
 * reversed too: every call is a counted STEP in its run's quiet step block,
 * in human words (`turn-steps.ts`). The three bans above are what survive,
 * for everything a reader did not ask for: a press on ONE step now opens the
 * command or input it sent and what came back (`step-detail.test.tsx`).
 *
 * `explain_*` remains exempt: its payload IS the content, so its card stays
 * (minus tool chrome). The doc / artifact create card is retired (D17).
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, within } from '@testing-library/react';
import { TurnParts } from './TurnParts';
import type { ChatTurnPart } from './types';

const TASK_ID = '019f0000-0000-7000-8000-000000000021';
const DOC_ID = '019f0000-0000-7000-8000-000000000022';
const CHILD_ID = '019f0000-0000-7000-8000-000000000023';

let seq = 0;
function call(
  args: unknown,
  result: unknown,
  name = 'mcp__tm8__tm8_read',
): ChatTurnPart[] {
  const toolCallId = `t${(seq += 1)}`;
  return [
    { seq: (seq += 1), kind: 'tool_call', toolCallId, name, args, state: 'completed' },
    { seq: (seq += 1), kind: 'tool_result', toolCallId, content: result },
  ];
}

const read = (id: string, kind = 'task') =>
  call({ operation: 'entities.get', params: { id } }, {
    entity: { id, kind, title: `Entity ${id.slice(-2)}` },
  });

const create = (id: string, parentId: string | null = null) =>
  call(
    { operation: 'entities.create', body: { kind: 'task', title: `Task ${id.slice(-2)}`, parentId } },
    { entity: { id, kind: 'task', title: `Task ${id.slice(-2)}` } },
    'mcp__tm8__tm8_act',
  );

describe('a plain tool call draws its ledger line and nothing else', () => {
  it('renders no card, no tool name, no payload disclosure, no dump', () => {
    const view = render(<TurnParts parts={read(TASK_ID)} />);

    expect(view.queryByTestId('chat-tool-card')).toBeNull();
    // The tool's NAME is the thing the reader kept being shown and never asked
    // for. It must not survive anywhere in the rendered turn (graph-seeds R8).
    expect(view.container.textContent).not.toContain('tm8_read');
    expect(view.container.textContent).not.toContain('tm8_act');
    // Nor the payload disclosures and dumps the card carried.
    expect(view.container.querySelectorAll('details')).toHaveLength(0);
    expect(view.container.querySelectorAll('pre')).toHaveLength(0);
  });

  it('folds every read in the turn to ONE counted line, deduped by id', () => {
    /* THE POINT OF THE CHANGE. Four reads, two distinct entities, two kinds —
       one sentence, exact counts, no chips, no rows. */
    const parts = [
      ...read(TASK_ID),
      ...read(DOC_ID, 'doc'),
      ...read(TASK_ID),
      ...read(DOC_ID, 'doc'),
    ];
    const view = render(<TurnParts parts={parts} />);

    const lines = view.getAllByTestId('chat-ledger-reads');
    expect(lines).toHaveLength(1);
    /* The SENTENCE stays exact. The line carries one aria-hidden glyph beside
       it (S3b's expansion caret) — affordance chrome, not part of the count,
       so it is stripped before the sentence is compared. */
    const line = lines[0]!.cloneNode(true) as HTMLElement;
    line.querySelectorAll('[aria-hidden]').forEach((el) => el.remove());
    // Ties order alphabetically (readCountPairs: count desc, then kind).
    expect(line.textContent).toBe('Read 1 doc, 1 task');
    expect(view.queryByTestId('chat-touched-entities')).toBeNull();
  });

  it('draws one receipt row per created entity, nesting a child under its parent', () => {
    /* The receipt (proposal 01a14a8d B): a child made in the same run sits
       indented under its parent's row; a parent made elsewhere is SAID —
       `under ◆ Task 21`. The root is never said, and "Created" is the mark,
       never a pill. */
    const parts = [...create(TASK_ID), ...create(CHILD_ID, TASK_ID)];
    const view = render(<TurnParts parts={parts} />);

    const rows = view.getAllByTestId('chat-ledger-create');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Task 21');
    expect(rows[0]!.textContent).not.toContain('root');
    expect(rows[0]!.textContent).not.toMatch(/created/i);
    expect(rows[1]!.dataset.depth).toBe('1');
    expect(view.getAllByTestId('chat-receipt')).toHaveLength(1);

    const elsewhere = render(<TurnParts parts={create('019f0000-0000-7000-8000-000000000077', TASK_ID)} />);
    expect(within(elsewhere.container).getByTestId('chat-receipt-meta').textContent).toContain('under');
  });

  it('draws a transition line, one-sided when the prior status was never read here', () => {
    const parts = [
      ...call(
        { operation: 'entities.commands.work', params: { id: TASK_ID }, body: { status: 'working' } },
        { ok: true },
        'mcp__tm8__tm8_act',
      ),
    ];
    const view = render(<TurnParts parts={parts} />);

    const row = view.getByTestId('chat-receipt-row');
    expect(row.dataset.mark).toBe('moved');
    expect(within(row).getByTestId('chat-receipt-state').textContent).toBe('working');
    // An invented left side would be a lie about history; absence is honest.
    expect(row.getAttribute('title')).toBe('→ working');
  });

  it('fills the from-side when the entity was read earlier in the same fold', () => {
    const parts = [
      ...call({ operation: 'entities.get', params: { id: TASK_ID } }, {
        entity: { id: TASK_ID, kind: 'task', title: 'T', state: { kind: 'task', status: 'working' } },
      }),
      ...call(
        { operation: 'entities.commands.complete', params: { id: TASK_ID }, body: { expectedVersion: 1 } },
        { ok: true },
        'mcp__tm8__tm8_act',
      ),
    ];
    const view = render(<TurnParts parts={parts} />);
    expect(view.getByTestId('chat-receipt-row').getAttribute('title')).toBe('working → done');
  });

  it('draws no LEDGER line when the calls touched nothing — only a counted step', () => {
    /* An entity-less call (a build, a search that matched nothing) draws no
       ledger row: an empty one would be the box coming back under another
       name. Its one trace is its step (D15 — "count visible"), in human
       words, with the three bans intact. */
    const parts: ChatTurnPart[] = [
      { seq: 0, kind: 'tool_call', toolCallId: 'tb', name: 'repo_bash', args: { command: 'bun run build' }, state: 'completed' },
      { seq: 1, kind: 'tool_result', toolCallId: 'tb', content: { ok: true } },
      { seq: 2, kind: 'done' },
    ];
    const view = render(<TurnParts parts={parts} />);
    expect(view.queryByTestId('chat-ledger-reads')).toBeNull();
    expect(view.queryByTestId('chat-ledger-create')).toBeNull();
    expect(view.queryByTestId('chat-receipt')).toBeNull();
    // The settled call contributes to the run header's count…
    expect(view.getByTestId('chat-steps-head').textContent).toContain('1 step · built the project');
    // …and the bans hold: no card, no tool name, no payload.
    expect(view.queryByTestId('chat-tool-card')).toBeNull();
    expect(view.container.textContent).not.toContain('repo_bash');
    expect(view.container.textContent).not.toContain('bun run build');
    expect(view.container.querySelectorAll('details')).toHaveLength(0);
    expect(view.container.querySelectorAll('pre')).toHaveLength(0);
  });

  it('still shows the answer and the usage the turn produced', () => {
    // Removing the boxes must not remove the transcript.
    const parts: ChatTurnPart[] = [
      { seq: (seq += 1), kind: 'text', text: 'Three lanes, no shared files.' },
      ...read(TASK_ID),
      { seq: (seq += 1), kind: 'usage', usage: { input_tokens: 10, output_tokens: 5 } },
    ];
    const view = render(<TurnParts parts={parts} />);
    expect(view.getByTestId('chat-turn-text').textContent).toContain('Three lanes');
    expect(view.getByTestId('chat-usage-card')).toBeTruthy();
    expect(view.getByTestId('chat-ledger-reads')).toBeTruthy();
  });
});

describe('a ledger line is a button only where the press can land', () => {
  /* Carried over from the chip row this replaces, which carried it over from
     the tool card before that: the rule keeps surviving its hosts. A create
     line with a handler opens the entity — EVERY kind identically, the host
     decides where it lands; without one it is a span, never a dead button. */
  it('opens the entity when the host can', () => {
    const onOpenEntity = vi.fn();
    const view = render(<TurnParts parts={create(TASK_ID)} onOpenEntity={onOpenEntity} />);
    const line = view.getByTestId('chat-ledger-create');
    const opener = within(line).getByRole('button');

    fireEvent.click(opener);
    expect(onOpenEntity).toHaveBeenCalledWith(TASK_ID);
  });

  it('is inert when the host cannot — no button, no dead press', () => {
    const view = render(<TurnParts parts={create(TASK_ID)} />);
    const line = view.getByTestId('chat-ledger-create');
    // Scoped to the line: the run's step-block header is a real control.
    expect(within(line).queryByRole('button')).toBeNull();
  });
});
