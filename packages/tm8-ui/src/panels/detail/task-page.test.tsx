// @vitest-environment jsdom
/**
 * THE TASK PAGE (task 01a1163a, mockup r6): on the Workspace page a
 * `panel.layout: 'two-column'` kind draws its writing in a main column and its
 * properties in a rail, edits its title in place, and writes each checklist
 * gesture and the estimate as it happens — no Edit dialog, no staged Save.
 *
 * Through the panel, embedded, because every one of those is a decision the
 * PANEL makes from the registry and the host; the body only draws what it is
 * handed.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type {
  AcceptanceCriterion,
  CommandResult,
  EntityDetail,
  EntityId,
  EntitySummary,
  PatchTaskInput,
} from '@tm8/contract';
import type { AttachmentsPort } from '../../files/port';
import { AUTOSAVE_DELAY_MS } from '../../doc-edit';
import { REASONS as DOMAIN_REASONS, type ActionContext } from '../../domain';
import { FIXTURE_SPACE_ID, fixtureDetails, presenceHollowReason, taskUuidTitle } from '../../fixtures';
import { EntityDetailPanel, type DetailReasons } from '../index';
import type { ControlHost } from '../controls/EntityControls';

const ctx: ActionContext = { spaceId: FIXTURE_SPACE_ID };
const REASONS: DetailReasons = {
  presenceHollow: presenceHollowReason,
  versionHistory: DOMAIN_REASONS.versionHistoryDeferred,
  provenanceHollow: 'Session provenance is not recorded yet.',
  shareUnavailable: 'not in the stamped seam',
  withdrawUnavailable: 'not in the stamped seam',
};
const BASE = fixtureDetails[taskUuidTitle.id]!;
const CRITERIA: AcceptanceCriterion[] = [
  { id: 'ac_1', text: 'Title is editable in place', done: true },
  { id: 'ac_2', text: 'Rail carries every property', done: false },
];
const TASK: EntityDetail = {
  ...BASE,
  title: 'Redesign the task page',
  content: { ...(BASE.content as object), acceptanceCriteria: CRITERIA, pointsEstimate: 3 } as EntityDetail['content'],
};

function mount(
  detail: EntityDetail = TASK,
  opts: { embedded?: boolean; attachments?: AttachmentsPort; discussion?: boolean; controls?: ControlHost } = {},
) {
  const slot = document.createElement('div');
  document.body.appendChild(slot);
  const patchTask = vi.fn((_id: EntityId, _input: PatchTaskInput) => Promise.resolve({} as CommandResult));
  const view = render(
    <div className="cv2-root">
      <EntityDetailPanel
        detail={detail}
        reasons={REASONS}
        ctx={ctx}
        commands={{ createEntity: vi.fn(), patchTask }}
        {...(opts.attachments ? { attachments: opts.attachments } : {})}
        {...(opts.controls ? { controls: opts.controls } : {})}
        {...(opts.discussion ? { discussionSurface: <div data-testid="host-discussion">conversation</div> } : {})}
        {...(opts.embedded === false
          ? {}
          : {
              embeddedChrome: {
                verbsSlot: null,
                kindSlot: null,
                commonVerbsSlot: null,
                statsSlot: null,
                menuSlot: null,
                dangerSlot: null,
                titleSlot: slot,
              },
            })}
      />
    </div>,
  );
  return { patchTask, view, slot };
}

function lastPatch(patchTask: ReturnType<typeof mount>['patchTask']): PatchTaskInput {
  return patchTask.mock.calls.at(-1)![1];
}

/* Focusing the rich editor scrolls its selection into view, which measures a
   Range; jsdom draws nothing, so the Range measures nothing. */
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
});

/* The description is the shared rich editor; TipTap hangs itself off its node. */
const editorOf = () => (screen.getByTestId('doc-rich') as unknown as { editor: Editor }).editor;
const typeDescription = (value: string) =>
  act(() => {
    editorOf().commands.setContent(value, { contentType: 'markdown', emitUpdate: true });
  });
const withDescription = (description: string): EntityDetail => ({
  ...TASK,
  content: { ...(TASK.content as object), description } as EntityDetail['content'],
});

describe('the two-column page', () => {
  it('opens on the task definition, with subtasks discoverable below it', () => {
    const { view } = mount();
    const main = screen.getByTestId('subtree-main');
    const description = within(main).getByRole('heading', { name: 'Description' });
    const criteria = within(main).getByRole('button', { name: /Acceptance criteria/ });
    const subtasks = within(main).getByRole('button', { name: /Subtasks/ });
    expect(description.compareDocumentPosition(criteria) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(criteria.compareDocumentPosition(subtasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(criteria.getAttribute('aria-expanded')).toBe('true');
    expect(criteria.textContent).toContain('1/2');
    expect(view.getAllByTestId('acceptance-text')[0]?.tagName).toBe('TEXTAREA');
  });

  it('draws a main column and a properties rail, and no band above the body', () => {
    mount();
    const body = screen.getByTestId('subtree-body');
    expect(body.getAttribute('data-layout')).toBe('two-column');
    const main = screen.getByTestId('subtree-main');
    const rail = screen.getByTestId('subtree-rail');
    expect(within(main).getByTestId('task-description-editor')).toBeTruthy();
    expect(within(main).getByTestId('acceptance-section')).toBeTruthy();
    // The grid's facts moved into the rail; nothing is drawn above the writing.
    expect(within(rail).getByTestId('subtree-grid').className).toContain('sb-grid--rail');
    expect(within(main).queryByTestId('subtree-grid')).toBeNull();
    expect(screen.queryByTestId('panel-embedded-head')).toBeNull();
  });

  it('folds the properties under one Details row, with a summary, closed until asked', () => {
    mount();
    const rail = screen.getByTestId('subtree-rail');
    const toggle = screen.getByTestId('subtree-details-toggle');
    expect(rail.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('Details');
    fireEvent.click(toggle);
    expect(rail.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('puts the Details row at the bottom of the page, after the messages', () => {
    mount(TASK, { discussion: true });
    const details = screen.getByTestId('subtree-details');
    const main = screen.getByTestId('subtree-main');
    expect(within(main).getByTestId('host-discussion')).toBeTruthy();
    expect(main.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.parentElement!.lastElementChild).toBe(details);
  });

  it('draws one upload button: ＋ Attach under the description, no ＋ Insert a file beside it', () => {
    mount(TASK, {
      attachments: {
        startUpload: () => {
          throw new Error('unused');
        },
      },
    });
    const description = screen.getByTestId('task-description-editor');
    expect(within(description).getByTestId('attachment-strip')).toBeTruthy();
    expect(within(description).queryByText(/Insert a file/)).toBeNull();
    expect(within(description).queryByTestId('doc-insert-input')).toBeNull();
  });

  it('is a page layout only: a pinned panel keeps the stacked body', () => {
    mount(TASK, { embedded: false });
    expect(screen.getByTestId('subtree-body').getAttribute('data-layout')).toBeNull();
    expect(screen.queryByTestId('subtree-rail')).toBeNull();
  });

  it('edits the title in place, and Enter saves it', async () => {
    const { patchTask } = mount();
    const field = screen.getByTestId('panel-embedded-title-input') as HTMLInputElement;
    expect(field.value).toBe('Redesign the task page');
    fireEvent.change(field, { target: { value: 'Redesign the task detail page' } });
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(patchTask).toHaveBeenCalledTimes(1);
    expect(lastPatch(patchTask)).toMatchObject({ title: 'Redesign the task detail page', expectedVersion: TASK.version });
  });

  it('writes the estimate on commit, and an emptied one as a clear', async () => {
    const { patchTask } = mount();
    const points = screen.getByTestId('subtree-points') as HTMLInputElement;
    expect(points.value).toBe('3');
    fireEvent.change(points, { target: { value: '5' } });
    await act(async () => {
      fireEvent.blur(points);
    });
    expect(lastPatch(patchTask)).toMatchObject({ pointsEstimate: 5 });
  });

  it('clears the estimate with an explicit null', async () => {
    const { patchTask } = mount();
    const points = screen.getByTestId('subtree-points') as HTMLInputElement;
    fireEvent.change(points, { target: { value: '' } });
    await act(async () => {
      fireEvent.blur(points);
    });
    expect(lastPatch(patchTask).pointsEstimate).toBeNull();
  });
});

describe('the checklist writes each gesture', () => {
  it('a tick is one write, with nothing staged behind a Save', async () => {
    const { patchTask } = mount();
    const rows = screen.getAllByTestId('acceptance-row');
    await act(async () => {
      fireEvent.click(within(rows[1]!).getByRole('checkbox'));
    });
    expect(patchTask).toHaveBeenCalledTimes(1);
    expect(lastPatch(patchTask).acceptanceCriteria?.map((c) => c.done)).toEqual([true, true]);
  });

  it('adds a criterion with a minted id the server will keep', async () => {
    const { patchTask } = mount();
    const add = screen.getByTestId('acceptance-add');
    fireEvent.change(add, { target: { value: 'Phone stacks the columns' } });
    await act(async () => {
      fireEvent.keyDown(add, { key: 'Enter' });
    });
    const next = lastPatch(patchTask).acceptanceCriteria!;
    expect(next).toHaveLength(3);
    expect(next[2]).toEqual({ id: 'ac_3', text: 'Phone stacks the columns', done: false });
    expect((add as HTMLInputElement).value).toBe('');
  });

  it('renames on blur, and an unchanged blur writes nothing', async () => {
    const { patchTask } = mount();
    const texts = screen.getAllByTestId('acceptance-text');
    await act(async () => {
      fireEvent.blur(texts[0]!);
    });
    expect(patchTask).not.toHaveBeenCalled();
    fireEvent.change(texts[1]!, { target: { value: 'The rail carries every property' } });
    await act(async () => {
      fireEvent.blur(texts[1]!);
    });
    expect(lastPatch(patchTask).acceptanceCriteria?.[1]).toMatchObject({
      id: 'ac_2',
      text: 'The rail carries every property',
    });
  });

  it('reorders with Alt+↓, keeping each id with its text', async () => {
    const { patchTask } = mount();
    await act(async () => {
      fireEvent.keyDown(screen.getAllByTestId('acceptance-text')[0]!, { key: 'ArrowDown', altKey: true });
    });
    expect(lastPatch(patchTask).acceptanceCriteria?.map((c) => c.id)).toEqual(['ac_2', 'ac_1']);
  });

  it('removes a criterion', async () => {
    const { patchTask } = mount();
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('acceptance-remove')[0]!);
    });
    expect(lastPatch(patchTask).acceptanceCriteria?.map((c) => c.id)).toEqual(['ac_2']);
  });
});

describe('the description is written in place', () => {
  it('is the rich editor, mounted with no Edit to cross and no chrome while reading', () => {
    mount(withDescription('## Plan\n\n- step one'));
    const block = screen.getByTestId('task-description-editor');
    expect(within(block).getByTestId('doc-rich')).toBeTruthy();
    expect(editorOf().getMarkdown()).toContain('- step one');
    expect(block.getAttribute('data-stance')).toBe('reading');
    expect(screen.queryByTestId('task-description-stance')).toBeNull();
    expect(within(block).queryByTestId('doc-save-word')).toBeNull();
  });

  it('keeps focus in the description when switching between markdown and rich text', () => {
    mount(withDescription('Some text'));
    const rich = screen.getByTestId('doc-rich');
    expect(document.activeElement).not.toBe(rich);
    act(() => rich.focus());
    fireEvent.click(screen.getByTestId('task-description-source'));
    const source = screen.getByTestId('doc-source');
    expect(document.activeElement).toBe(source);
    expect((source as HTMLTextAreaElement).value).toBe('Some text');
    fireEvent.click(screen.getByTestId('task-description-rich'));
    expect(document.activeElement).toBe(screen.getByTestId('doc-rich'));
    expect(editorOf().getMarkdown()).toBe('Some text');
  });

  it('saves a pause after typing, through patchTask, with the description alone', async () => {
    vi.useFakeTimers();
    const { patchTask } = mount(withDescription('old words'));
    typeDescription('new words');
    expect(screen.getByTestId('task-description-editor').getAttribute('data-stance')).toBe('writing');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(patchTask).toHaveBeenCalledTimes(1);
    expect(patchTask.mock.calls[0]![0]).toBe(TASK.id);
    expect(lastPatch(patchTask)).toEqual({ description: 'new words', expectedVersion: TASK.version });
  });

  it('opens a body the editor would not keep as markdown source, saying why', () => {
    mount(withDescription('<div align="center">kept as written</div>'));
    expect(screen.queryByTestId('doc-rich')).toBeNull();
    expect(screen.getByTestId('task-description-source-reason')).toBeTruthy();
  });

  it('keeps the stacked stance editor on a pinned panel', () => {
    mount(withDescription('words'), { embedded: false });
    expect(screen.queryByTestId('doc-rich')).toBeNull();
    expect(screen.getByTestId('task-description-stance')).toBeTruthy();
  });

  it('Enter in the title puts the caret in the description', async () => {
    mount();
    const field = screen.getByTestId('panel-embedded-title-input') as HTMLInputElement;
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(document.activeElement).toBe(screen.getByTestId('doc-rich'));
  });
});

describe('the rail carries what this task waits on, and what waits on it', () => {
  const peer = (id: string, title: string) =>
    ({ id, kind: BASE.kind, title, state: { kind: BASE.kind, status: 'working' } }) as unknown as EntitySummary;
  const UPSTREAM = peer('task-upstream', 'Ship the API');
  const DOWNSTREAM = peer('task-downstream', 'Write the docs');
  const self = { id: TASK.id, kind: TASK.kind, title: TASK.title } as unknown as EntitySummary;
  const edge = (id: string, source: EntitySummary, target: EntitySummary) => ({ id, type: 'depends_on', source, target });
  const LINKED_TASK: EntityDetail = {
    ...TASK,
    capabilities: { ...TASK.capabilities, canLink: true },
    connections: {
      ...TASK.connections,
      outgoing: [
        ...TASK.connections.outgoing,
        { type: 'depends_on', direction: 'outgoing', edges: [edge('e-up', self, UPSTREAM)] },
      ] as EntityDetail['connections']['outgoing'],
      incoming: [
        ...TASK.connections.incoming,
        { type: 'depends_on', direction: 'incoming', edges: [edge('e-down', DOWNSTREAM, self)] },
      ] as EntityDetail['connections']['incoming'],
    },
  };
  function port() {
    return {
      startUpload: () => {
        throw new Error('unused');
      },
      detach: vi.fn((_edgeId: string) => Promise.resolve()),
      search: vi.fn((_kind: string, _text: string) =>
        Promise.resolve([self, UPSTREAM, peer('task-new', 'Design the schema')]),
      ),
      link: vi.fn((_input: { srcId: EntityId; dstId: EntityId; type: string }) => Promise.resolve()),
    } satisfies AttachmentsPort;
  }
  const openLinked = () => {
    const section = screen.getByTestId('linked-section');
    fireEvent.click(within(section).getByRole('button', { name: /LINKED/ }));
    return section;
  };
  const row = (direction: 'outgoing' | 'incoming') =>
    screen.getAllByTestId('rail-relation').find((node) => node.getAttribute('data-direction') === direction)!;

  it('draws Depends on and Blocks in the rail, and LINKED does not repeat them', () => {
    mount(LINKED_TASK, { attachments: port() });
    const rail = screen.getByTestId('subtree-rail');
    expect(within(rail).getByTestId('rail-relations')).toBeTruthy();
    expect(within(row('outgoing')).getByText('Depends on')).toBeTruthy();
    expect(within(row('outgoing')).getByText('Ship the API')).toBeTruthy();
    expect(within(row('incoming')).getByText('Blocks')).toBeTruthy();
    expect(within(row('incoming')).getByText('Write the docs')).toBeTruthy();
    const linked = openLinked();
    expect(within(linked).queryByText('Ship the API')).toBeNull();
    expect(within(linked).queryByText('Write the docs')).toBeNull();
  });

  it('keeps them in LINKED on a pinned panel, which has no rail', () => {
    mount(LINKED_TASK, { embedded: false, attachments: port() });
    expect(screen.queryByTestId('rail-relations')).toBeNull();
    expect(within(openLinked()).getByText('Ship the API')).toBeTruthy();
  });

  it('removes the edge, never the task', async () => {
    const attachments = port();
    mount(LINKED_TASK, { attachments });
    await act(async () => {
      fireEvent.click(within(row('outgoing')).getByTestId('rail-relation-remove'));
    });
    expect(attachments.detach).toHaveBeenCalledWith('e-up');
  });

  it('adds a dependency from a search that leaves out this task and what is already linked', async () => {
    vi.useFakeTimers();
    const attachments = port();
    mount(LINKED_TASK, { attachments });
    fireEvent.click(within(row('outgoing')).getByTestId('rail-relation-add'));
    fireEvent.change(screen.getByTestId('rail-relation-search'), { target: { value: 'schema' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(attachments.search).toHaveBeenLastCalledWith(BASE.kind, 'schema');
    const results = screen.getAllByTestId('rail-relation-result');
    expect(results.map((node) => node.textContent)).toEqual(['Design the schema']);
    await act(async () => {
      fireEvent.click(results[0]!);
    });
    expect(attachments.link).toHaveBeenCalledWith({ srcId: TASK.id, dstId: 'task-new', type: 'depends_on' });
  });

  it('writes Blocks from the other end', async () => {
    vi.useFakeTimers();
    const attachments = port();
    mount(LINKED_TASK, { attachments });
    fireEvent.click(within(row('incoming')).getByTestId('rail-relation-add'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId('rail-relation-search'), { key: 'Enter' });
    });
    // UPSTREAM is offered here: it is linked through the OTHER row, not this one.
    expect(attachments.link).toHaveBeenCalledWith({ srcId: 'task-upstream', dstId: TASK.id, type: 'depends_on' });
  });

  it('says why add is not here when the node refuses links', () => {
    mount({ ...LINKED_TASK, capabilities: { ...LINKED_TASK.capabilities, canLink: false } }, { attachments: port() });
    expect(screen.queryByTestId('rail-relation-add')).toBeNull();
    expect(screen.queryByTestId('rail-relation-remove')).toBeNull();
    expect(within(row('outgoing')).getByText('＋ Add')).toBeTruthy();
  });
});

describe('the page ends in its conversation', () => {
  it('draws the host discussion surface as the last thing in the main column', () => {
    mount(TASK, { discussion: true });
    const main = screen.getByTestId('subtree-main');
    const activity = within(main).getByTestId('subtree-activity');
    expect(within(activity).getByTestId('host-discussion')).toBeTruthy();
    expect(main.lastElementChild).toBe(activity);
  });

  it('draws no Activity box when the host has no surface to give', () => {
    mount(TASK);
    expect(screen.queryByTestId('subtree-activity')).toBeNull();
  });

  it('is a page section only: a pinned panel keeps it in Messages', () => {
    mount(TASK, { embedded: false, discussion: true });
    expect(screen.queryByTestId('subtree-activity')).toBeNull();
  });
});

describe('the rail refuses Done while the checklist is open, and says why', () => {
  const working = (criteria: AcceptanceCriterion[]): EntityDetail => ({
    ...TASK,
    state: { ...(TASK.state as object), status: 'working' } as EntityDetail['state'],
    content: { ...(TASK.content as object), acceptanceCriteria: criteria } as EntityDetail['content'],
  });
  const controls = (): ControlHost & { onSetState: ReturnType<typeof vi.fn> } => ({
    kind: TASK.kind,
    ctx,
    capabilitiesOf: () => TASK.capabilities,
    onSetState: vi.fn(),
  });
  const option = (id: string) => {
    const rail = screen.getByTestId('subtree-rail');
    // The properties are folded under the Details row until it is opened.
    if (rail.hidden) fireEvent.click(screen.getByTestId('subtree-details-toggle'));
    fireEvent.click(within(rail).getByTestId('row-state-select'));
    return within(rail)
      .getAllByRole('menuitemradio')
      .find((node) => node.getAttribute('data-option-id') === id)!;
  };

  it('an open criterion disables Done with the count, and the click writes nothing', () => {
    const host = controls();
    mount(working(CRITERIA), { controls: host });
    const done = option('done');

    expect((done as HTMLButtonElement).disabled).toBe(true);
    expect(done.textContent).toContain('1 acceptance criterion is still open');
    fireEvent.click(done);
    expect(host.onSetState).not.toHaveBeenCalled();
  });

  it('only the option routed through the gated verb is refused', () => {
    mount(working(CRITERIA), { controls: controls() });

    expect((option('blocked') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a ticked checklist lets Done through to the completion verb', () => {
    const host = controls();
    mount(working(CRITERIA.map((c) => ({ ...c, done: true }))), { controls: host });
    const done = option('done');

    expect((done as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(done);
    expect(host.onSetState).toHaveBeenCalledWith(TASK.id, 'done', 'complete');
  });
});
