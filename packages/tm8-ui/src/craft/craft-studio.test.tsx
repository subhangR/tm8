// @vitest-environment jsdom
/**
 * A GRAPH PAGE'S INTERACTIONS — chat ↔ canvas as one tool.
 *
 *  · a node selected on the canvas opens the INSPECTOR (what it is, what
 *    flows in and out, its findings), and Escape closes it;
 *  · "Ask about this" seeds the composer with the node link in the one
 *    spelling the craft prompt teaches (`blueprintNodeRef`);
 *  · Outline and Table are real views over the same selection — and the
 *    accessible fallback for the SVG;
 *  · there is no Orchestrate: a craft is Run like any launchable entity (D4);
 *  · the canvas is keyboard-navigable.
 *
 * The blueprint is a GRAPH PAGE of a craft now (Craft → Crafts), mounted
 * through `CraftScreen` over a fixture craft source.
 *
 * jsdom draws no pixels (the recurring law): structure, text and wiring only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { blueprintNodeRef, type EntityId } from '@tm8/contract';
import { resetNav } from '../stores/navStore';
import { screenStackStore } from '../stores/screenStackStore';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { CraftScreen } from './CraftScreen';
import { fixtureCraftSource } from './craft-source';
import { BlueprintCanvas } from './BlueprintCanvas';
import { blueprintView } from './blueprint-model';
import { DENSE_CRAFT } from './dense-craft.fixture';
import { TOOL } from './map/architecture.fixture';

const SPACE = FIXTURE_SPACE_ID;

const PLAN = {
  graphType: 'entity',
  nodes: [
    { id: 'tm-a', spec: { kind: 'team_member', title: 'Ada Writer' } },
    { id: 't-research', spec: { kind: 'task', title: 'Research pricing' } },
    { id: 'd-brief', spec: { kind: 'doc', title: 'Pricing brief' } },
    { id: 't-copy', spec: { kind: 'task', title: 'Write the copy' } },
  ],
  edges: [
    { src: 't-research', dst: 'tm-a', type: 'assigned_to' },
    { src: 't-copy', dst: 'tm-a', type: 'assigned_to' },
    { src: 't-research', dst: 'd-brief', type: 'produces' },
    { src: 't-copy', dst: 'd-brief', type: 'consumes' },
  ],
};

function installStorage(): void {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  Object.defineProperty(window, 'localStorage', { configurable: true, value: store });
}

beforeEach(() => {
  installStorage();
  resetNav();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

async function mountWithPlan(content: unknown = PLAN, ready = 'crf-canvas') {
  const seam = createFixtureSeam();
  await seam.openSpace(SPACE);
  const created = await seam.commands.createEntity({
    clientMutationId: 'crf-studio-1',
    spaceId: SPACE,
    kind: 'graph',
    title: 'Pricing launch',
    content: { graphType: 'entity' },
  });
  const graphId = created.entity!.id as EntityId;
  await seam.commands.patchEntity(graphId, { clientMutationId: 'crf-studio-2', expectedVersion: 1, content });
  const source = fixtureCraftSource(seam, SPACE, [{ id: 'craft-1' as EntityId, title: 'Pricing craft' }]);
  await source.placePage('craft-1' as EntityId, graphId, 1);
  const view = render(
    <CraftScreen seam={seam} spaceId={SPACE} nodeKey="fixture" source={source} craftId={'craft-1' as EntityId} pageId={graphId} onNavigate={() => undefined} />,
  );
  await waitFor(() => view.getByTestId(ready));
  /* The chat surface is a lazy chunk; the composer is part of "mounted". */
  await waitFor(() => view.getByLabelText('Message the chat agent'));
  return { seam, view, graphId };
}

const nodeEl = (view: ReturnType<typeof render>, key: string) =>
  view.getByTestId('crf-canvas').querySelector<SVGGElement>(`[data-key="${key}"]`)!;

describe('select → inspect → ask', () => {
  it('selecting a node opens its inspector with what flows in and out, and dims the rest', async () => {
    const { view } = await mountWithPlan();
    expect(view.queryByTestId('crf-inspector')).toBeNull();
    fireEvent.click(nodeEl(view, 't-copy'));

    const inspector = await waitFor(() => view.getByTestId('crf-inspector'));
    expect(within(inspector).getByRole('heading', { name: 'Write the copy' })).toBeTruthy();
    expect(inspector.textContent).toContain('Spec — not created yet');
    /* "t-copy consumes d-brief" arrives from the brief: it is an INPUT. */
    const incoming = within(inspector).getByRole('region', { name: 'Incoming' });
    expect(incoming.textContent).toContain('consumed by');
    expect(incoming.textContent).toContain('Pricing brief');
    /* The teammate is docked, and listed under the assignment's own words. */
    expect(within(inspector).getByRole('region', { name: 'assigned to' }).textContent).toContain('Ada Writer');

    /* The canvas emphasises the neighbourhood and dims the rest. */
    expect(nodeEl(view, 't-copy').getAttribute('data-emphasis')).toBe('selected');
    expect(nodeEl(view, 'd-brief').getAttribute('data-emphasis')).toBe('neighbour');
    expect(nodeEl(view, 't-research').getAttribute('data-emphasis')).toBe('dim');

    /* Walking from the inspector moves the selection. */
    fireEvent.click(within(incoming).getByRole('button', { name: 'Pricing brief' }));
    await waitFor(() => expect(within(view.getByTestId('crf-inspector')).getByRole('heading', { name: 'Pricing brief' })).toBeTruthy());

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('crf-inspector')).toBeNull());
  });

  it('"Ask about this" seeds the composer with the node link the craft prompt reads', async () => {
    const { view, graphId } = await mountWithPlan();
    fireEvent.click(nodeEl(view, 'd-brief'));
    fireEvent.click(await waitFor(() => view.getByTestId('crf-ask')));
    const area = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toBe(blueprintNodeRef(graphId, 'd-brief', 'Pricing brief')));
  });

  it('an example prompt from the chat intro lands in the composer, unsent', async () => {
    const { view } = await mountWithPlan({ graphType: 'entity' }, 'crf-empty');
    const example = (await waitFor(() => within(view.getByTestId('crf-chat-intro')).getAllByTestId('crf-example')))[0]!;
    fireEvent.click(example);
    const area = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toBe(example.textContent));
  });
});

describe('an architecture map', () => {
  it('is the page: its own views, no strip controls of a plan, live, and it asks the chat for what is not written', async () => {
    const { seam, view, graphId } = await mountWithPlan(TOOL, 'architecture-map');
    expect(view.queryByTestId('crf-canvas')).toBeNull();
    expect(view.queryByTestId('crf-views')).toBeNull();
    expect(view.queryByTestId('crf-issues')).toBeNull();
    fireEvent.click(view.getByRole('tab', { name: /^Network/ }));
    fireEvent.click(view.getByRole('button', { name: 'Ask the chat for it' }));
    const area = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toContain('Write the Network view of this craft’s architecture map'));
    /* The agent answers with a patch: the view is there, and the person is still on it. */
    const { version } = await seam.entity(graphId);
    await act(async () => {
      await seam.commands.patchEntity(graphId, { clientMutationId: 'crf-studio-3', expectedVersion: version, content: { nodes: [{ id: 'p-core', spec: { kind: 'part', title: 'Planner', hint: 'Plans', in: 'z-laptop', network: { listens: 'Nothing', open: 'nothing' } } }] } });
    });
    await waitFor(() => expect(view.getByTestId('map-drawing').getAttribute('data-view')).toBe('network'));
  });
});

describe('views over one selection', () => {
  it('Outline and Table list the same plan, and selecting there opens the inspector', async () => {
    const { view } = await mountWithPlan();
    fireEvent.click(view.getByTestId('crf-view-outline'));
    const outline = await waitFor(() => view.getByTestId('crf-outline'));
    /* Grouped by teammate; each task says what it needs and makes. */
    expect(within(outline).getByRole('button', { name: /Ada Writer/ })).toBeTruthy();
    expect(outline.textContent).toContain('Needs');
    expect(outline.textContent).toContain('Makes');
    fireEvent.click(within(outline).getAllByRole('button', { name: /Write the copy/ })[0]!);
    await waitFor(() => view.getByTestId('crf-inspector'));

    fireEvent.click(view.getByTestId('crf-view-table'));
    const table = await waitFor(() => view.getByTestId('crf-table'));
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 3);
    /* The selection survived the view switch. */
    expect(within(table).getByRole('button', { name: 'Write the copy' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('Lanes is offered only when someone is assigned', async () => {
    const { view } = await mountWithPlan({ ...PLAN, edges: PLAN.edges.filter((edge) => edge.type !== 'assigned_to') });
    await waitFor(() => view.getByTestId('crf-views'));
    expect(view.queryByTestId('crf-view-lanes')).toBeNull();
    expect(view.getByTestId('crf-view-table')).toBeTruthy();
  });
});

describe('no Orchestrate (D4)', () => {
  it('draws no Orchestrate, pre-flight or blueprint picker; the view switcher sits in the strip', async () => {
    const { view } = await mountWithPlan();
    expect(view.queryByTestId('crf-orchestrate')).toBeNull();
    expect(view.queryByTestId('crf-preflight')).toBeNull();
    expect(view.queryByTestId('crf-picker')).toBeNull();
    /* The page's own controls render in the strip column, not on a header. */
    const strip = view.getByTestId('dsn-strip-lite');
    expect(strip.contains(view.getByTestId('crf-views'))).toBe(true);
    expect(view.getByTestId('dsn-head').contains(view.getByTestId('crf-views'))).toBe(false);
  });

  it('a finding in the plan is a chip in the strip column', async () => {
    const { view } = await mountWithPlan({ ...PLAN, edges: [...PLAN.edges, { src: 't-copy', dst: 'ghost', type: 'depends_on' }] });
    const chip = await waitFor(() => view.getByTestId('crf-issues'));
    expect(view.getByTestId('dsn-strip-lite').contains(chip)).toBe(true);
    expect(chip.getAttribute('aria-label')).toContain('1 error');
  });
});

describe('the canvas keyboard', () => {
  it('arrows select in reading order, Enter activates, Escape clears', () => {
    const view = blueprintView(PLAN);
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const r = render(<BlueprintCanvas view={view} ariaLabel="plan" selectedKey={null} onSelect={onSelect} onActivate={onActivate} />);
    const viewport = r.getByTestId('crf-viewport');
    fireEvent.keyDown(viewport, { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenLastCalledWith(view.cards.slice().sort((a, b) => a.rank - b.rank || a.x - b.x)[0]!.key);

    /* The plan flows top to bottom: ↓ is the next stage. */
    r.rerender(<BlueprintCanvas view={view} ariaLabel="plan" selectedKey="d-brief" onSelect={onSelect} onActivate={onActivate} />);
    fireEvent.keyDown(viewport, { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenLastCalledWith('t-copy');
    fireEvent.keyDown(viewport, { key: 'Enter' });
    expect(onActivate).toHaveBeenCalledWith('d-brief');
    fireEvent.keyDown(viewport, { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('points screen readers at the text views', async () => {
    const { view } = await mountWithPlan();
    const viewport = view.getByTestId('crf-viewport');
    const describedBy = viewport.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toContain('Outline and Table');
  });
});

describe('the Lines switch', () => {
  it('shows which edge detail is drawn and asks the host for another', () => {
    const view = blueprintView(DENSE_CRAFT, undefined, { edgeDetail: 'reduced' });
    const onEdgeDetail = vi.fn();
    const r = render(<BlueprintCanvas view={view} ariaLabel="plan" onEdgeDetail={onEdgeDetail} />);
    const lines = r.getByTestId('crf-edge-detail');
    expect(within(lines).getByRole('radio', { name: 'Reduced' }).getAttribute('aria-checked')).toBe('true');
    expect(lines.getAttribute('title')).toContain(`${view.lines.length} of ${DENSE_CRAFT.edges.length - 5} lines drawn`);
    fireEvent.click(within(lines).getByRole('radio', { name: 'All' }));
    expect(onEdgeDetail).toHaveBeenCalledWith('all');
  });

  it('is absent when the host offers no choice', () => {
    const r = render(<BlueprintCanvas view={blueprintView(PLAN)} ariaLabel="plan" />);
    expect(r.queryByTestId('crf-edge-detail')).toBeNull();
  });
});
