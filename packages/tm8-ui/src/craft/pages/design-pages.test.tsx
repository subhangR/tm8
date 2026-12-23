// @vitest-environment jsdom
/**
 * THE DESIGN PAGES OF A PRODUCT: a page with its head and what it stands on, and the full design on one page, where a person
 * answers the approval the overview has. The approval box itself is product-overview.test.tsx, the map is map/.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { CRAFT_APPROVALS, type CraftApprovalNumber, type CraftApprovalRecord, type CraftPageRole, type CraftProductState, type EntityDetail, type EntityId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { createCraftDrafts } from '../approval-drafts';
import type { CraftPageRow } from '../craft-source';
import { DASHBOARD, TOOL } from '../map/architecture.fixture';
import { DesignPage, type DesignPageProps } from './DesignPage';
import { FullDesign, type FullDesignProps } from './FullDesign';

afterEach(cleanup);

type Versions = Partial<Record<CraftPageRole, number | null>>;
const WRITTEN: Versions = { brief: 3, prototype: 5, solution: 4, architecture: 6, infrastructure: 3 };
const idOf = (role: string) => `${role}-page` as EntityId;
const answer = (approval: CraftApprovalNumber, versions: Versions, over: Partial<CraftApprovalRecord> = {}): CraftApprovalRecord => ({
  id: `answer-${approval}`, approval, decision: 'approved', note: null, moved: [], by: { id: 'olive', displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z',
  pages: CRAFT_APPROVALS[approval - 1]!.covers.map((role) => ({ role, entityId: idOf(role), version: versions[role]! })), ...over,
});
/** A role that is left out has no page. */
const productOf = (versions: Versions, approvals: CraftApprovalRecord[] = [answer(1, WRITTEN)]): CraftProductState =>
  ({ pages: Object.entries(versions).map(([role, version]) => ({ role: role as CraftPageRole, entityId: idOf(role), version })), approvals });
const { infrastructure: _infrastructure, ...WITHOUT_INFRASTRUCTURE } = WRITTEN;
const row = (role: CraftPageRole, over: Partial<CraftPageRow> = {}): CraftPageRow =>
  ({ id: idOf(role), kind: 'doc', title: role, version: 1, activityAt: '2026-12-22T10:00:00.000Z', position: 1, running: false, ...over });

/** The pages as the node holds them. */
function world(over: Partial<Record<CraftPageRole, Partial<EntityDetail> | null>> = {}) {
  const held = new Map<string, EntityDetail | null>();
  const put = (role: CraftPageRole, page: Partial<EntityDetail>) => held.set(idOf(role), { id: idOf(role), kind: 'doc', title: role, updatedAt: '2026-12-22T10:00:00.000Z', ...page } as unknown as EntityDetail);
  put('solution', { title: 'Solution design', version: 4, content: { kind: 'doc', body: '# Solution design\n\n## The numbers\n\n| What | The number |\n| --- | --- |\n| Samples | Kept 14 days |' } as never });
  put('architecture', { kind: 'graph', version: 6, content: { kind: 'graph', ...DASHBOARD } as never });
  put('infrastructure', { version: 3, content: { kind: 'doc', body: '## What it costs\n\nNot priced yet.' } as never });
  for (const [role, page] of Object.entries(over)) if (page === null) held.set(idOf(role), null); else put(role as CraftPageRole, page);
  const entity = vi.fn(async (id: string) => {
    const page = held.get(id);
    if (!page) throw new Error('gone');
    return page;
  });
  return { put, held, entity, seam: { entity } as unknown as Seam };
}

function mountDesign(versions: Versions = WRITTEN, at = world(), over: Partial<FullDesignProps> = {}) {
  const props: FullDesignProps = {
    seam: at.seam, product: productOf(versions), pages: [], viewerId: 'olive', drafts: createCraftDrafts(),
    onAnswer: vi.fn(async () => null), onOpenPage: vi.fn(), onOpenEntity: vi.fn(), onAsk: vi.fn(), ...over,
  };
  const view = render(<FullDesign {...props} />);
  return { props, view, part: (name: string) => view.getByRole('region', { name }), box: () => view.getByTestId('cpo-approval-2') };
}

describe('the full design on one page', () => {
  it('has all three pages with their versions, and the approval that covers them at its end', async () => {
    const { view, props, part, box } = mountDesign();
    /* Nobody answers about a page that is not on the screen yet. */
    expect(view.queryByTestId('cpo-approval-2')).toBeNull();
    await waitFor(box);
    expect(part('Solution design').textContent).toContain('Kept 14 days');
    /* The page's own title line would say its name twice. */
    expect(within(part('Solution design')).getAllByText('Solution design')).toHaveLength(1);
    expect(within(part('Architecture')).getByTestId('map-drawing')).toBeTruthy();
    expect(part('Infrastructure and cost').textContent).toContain('Not priced yet.');
    const head = view.getByRole('heading', { level: 1 }).parentElement!;
    expect(head.textContent).toContain('Waiting for you');
    expect(head.textContent).toContain('Solution design version 4Architecture version 6Infrastructure and cost version 3');
    expect(view.getAllByTestId('cpo-decides-on').map((line) => line.textContent)).toEqual(['Solution designVersion 4', 'ArchitectureVersion 6', 'Infrastructure and costVersion 3']);

    fireEvent.click(within(box()).getByRole('button', { name: 'Approve' }));
    expect(props.onAnswer).toHaveBeenCalledWith({
      approval: 2, decision: 'approved',
      pages: [{ role: 'solution', entityId: idOf('solution'), version: 4 }, { role: 'architecture', entityId: idOf('architecture'), version: 6 }, { role: 'infrastructure', entityId: idOf('infrastructure'), version: 3 }],
    });
  });

  it('shows the title of each page, and every first heading that differs from it in anything: an approval covers both', async () => {
    const title = 'Solution design: card numbers are kept in clear text';
    const body = (heading: string) => ({ kind: 'doc', body: `${heading}\n\nThree.` }) as never;
    const at = world({ solution: { title, version: 4, content: body(`# ${title}`) }, architecture: { kind: 'graph', title: 'The map (old, do not use)', version: 6, content: { kind: 'graph', ...DASHBOARD } as never }, infrastructure: { title: 'Infrastructure and cost', version: 3, content: body('# INFRASTRUCTURE and cost') } });
    const { part, box } = mountDesign(WRITTEN, at);
    await waitFor(box);
    /* Once: the first heading says it letter for letter, so it is taken away. */
    expect(within(part('Solution design')).getAllByText(title)).toHaveLength(1);
    expect(part('Architecture').textContent).toContain('The map (old, do not use)');
    expect(within(part('Infrastructure and cost')).getByRole('heading', { name: 'INFRASTRUCTURE and cost' })).toBeTruthy();
    cleanup();
    for (const heading of ['# Solution design', '# Solution design: card numbers are kept in **clear** text', '# Solution design: card numbers', `# ${title}!`]) {
      const one = mountDesign(WRITTEN, world({ solution: { title, version: 4, content: body(heading) } }));
      await waitFor(one.box);
      expect([heading, one.part('Solution design').querySelectorAll('h1').length]).toEqual([heading, heading === '# Solution design' ? 0 : 1]);
      cleanup();
    }
  });

  it('asks about the version that is on the screen, not the one the craft was read with', async () => {
    const at = world();
    at.put('solution', { version: 5, content: { kind: 'doc', body: 'Kept 30 days' } as never });
    const { props, part, box } = mountDesign(WRITTEN, at);
    await waitFor(box);
    expect(part('Solution design').textContent).toContain('Version 5');
    fireEvent.click(within(box()).getByRole('button', { name: 'Approve' }));
    expect(props.onAnswer).toHaveBeenCalledWith(expect.objectContaining({ pages: expect.arrayContaining([{ role: 'solution', entityId: idOf('solution'), version: 5 }]) }));
  });

  it('shows a page that changes while it is read, and asks to look at it before Approve is back', async () => {
    const at = world();
    const { view, props, part, box } = mountDesign(WRITTEN, at);
    await waitFor(box);
    at.put('solution', { version: 5, content: { kind: 'doc', body: 'Kept 30 days' } as never });
    view.rerender(<FullDesign {...props} product={productOf({ ...WRITTEN, solution: 5 })} />);
    await waitFor(() => expect(part('Solution design').textContent).toContain('Kept 30 days'));
    expect(within(box()).getByRole('alert').textContent).toContain('Solution design is now version 5');
    expect(within(box()).queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(within(box()).getByRole('button', { name: 'I looked at it' }));
    expect(within(box()).getByRole('button', { name: 'Approve' })).toBeTruthy();
    /* Only what changed is read again. */
    expect(at.entity.mock.calls.map(([id]) => id)).toEqual([idOf('solution'), idOf('architecture'), idOf('infrastructure'), idOf('solution')]);
  });

  it('takes no answer while a page could not be read', async () => {
    const at = world({ infrastructure: null });
    const { view, part, box } = mountDesign(WRITTEN, at);
    const retry = await waitFor(() => within(part('Infrastructure and cost')).getByRole('button', { name: 'Retry' }));
    expect(view.queryByTestId('cpo-approval-2')).toBeNull();
    expect(view.getByText('You can answer here once all three pages are on the screen.')).toBeTruthy();
    at.put('infrastructure', { version: 3, content: { kind: 'doc', body: 'It is back' } as never });
    fireEvent.click(retry);
    await waitFor(box);
    expect(part('Infrastructure and cost').textContent).toContain('It is back');
  });

  it('reads the pages again when an answer is refused, because one of them moved', async () => {
    const at = world();
    const { part, box } = mountDesign(WRITTEN, at, { onAnswer: vi.fn(async () => 'A page changed while you were reading.') });
    await waitFor(box);
    at.put('architecture', { kind: 'graph', version: 7, content: { kind: 'graph', ...TOOL } as never });
    fireEvent.click(within(box()).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(part('Architecture').textContent).toContain('Your laptop'));
    expect(within(box()).getByRole('alert').textContent).toContain('Architecture is now version 7');
  });

  it('says what nobody has written, asks the chat for it, and says what the approval waits for', async () => {
    const { props, part, box } = mountDesign({ ...WITHOUT_INFRASTRUCTURE, architecture: null });
    await waitFor(box);
    expect(part('Architecture').textContent).toContain('Nobody has written this page yet.');
    fireEvent.click(within(part('Architecture')).getByRole('button', { name: 'Ask the chat for it' }));
    expect(props.onAsk).toHaveBeenCalledWith(expect.stringMatching(/^Write this craft’s Architecture page\. /));
    expect(part('Infrastructure and cost').textContent).toContain('This craft has no such page yet.');
    expect(part('Infrastructure and cost').textContent).not.toMatch(/Version|\b0\b/);
    expect(box().textContent).toContain('Not written yet: Architecture, Infrastructure and cost.');
    expect(within(box()).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('draws a graph of another type as it always was, and opens what it cannot show', async () => {
    const { props, part, box } = mountDesign(WRITTEN, world({
      architecture: { kind: 'graph', version: 6, content: { kind: 'graph', graphType: 'mermaid', source: 'graph TD; a-->b' } as never },
      solution: { kind: 'drawing', version: 4, content: { kind: 'drawing' } as never },
    }));
    await waitFor(box);
    expect(within(part('Architecture')).getByTestId('panel-blueprint-mermaid')).toBeTruthy();
    expect(part('Solution design').textContent).toContain('It is not shown here.');
    fireEvent.click(within(part('Solution design')).getAllByRole('button', { name: 'Open the page' }).at(-1)!);
    expect(props.onOpenPage).toHaveBeenCalledWith(idOf('solution'));
  });
});

describe('a design page in its tab', () => {
  const mount = (over: Partial<DesignPageProps> = {}, at = world()) => {
    const props: DesignPageProps = {
      seam: at.seam, role: 'solution', product: productOf(WRITTEN), page: row('solution', { title: 'Solution design' }), detail: { version: 4, updatedAt: '2026-12-22T10:00:00.000Z' },
      onOpenPage: vi.fn(), onOpenMap: vi.fn(), onOpenDesign: vi.fn(), children: <p>the page itself</p>, ...over,
    };
    return { props, view: render(<DesignPage {...props} />) };
  };

  it('says where the page stands, and leads to the full design, to what it builds on and to the map', async () => {
    const { view, props } = mount();
    expect(view.getByRole('heading', { level: 1, name: 'Solution design' })).toBeTruthy();
    expect(view.container.textContent).toContain('Waiting for you');
    expect(view.container.textContent).toContain('Version 4, last changed');
    expect(view.getByText('the page itself')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Approval 2, the full design' }));
    expect(props.onOpenDesign).toHaveBeenCalled();
    const from = view.getByRole('region', { name: 'It builds on' });
    expect(within(from).getAllByRole('listitem').map((line) => line.textContent)).toEqual(['BriefVersion 3, approved', 'PrototypeVersion 5, approved']);
    fireEvent.click(within(from).getByRole('button', { name: 'Brief' }));
    expect(props.onOpenPage).toHaveBeenCalledWith(idOf('brief'));
    await waitFor(() => expect(view.getByRole('region', { name: 'On the architecture map' }).textContent).toContain('The map draws 10 parts and 10 connections.'));
    fireEvent.click(view.getByRole('button', { name: 'Open the map' }));
    expect(props.onOpenMap).toHaveBeenCalledWith(idOf('architecture'), 'system');
  });

  it('the infrastructure leads to its view of the map, which counts only what is written there', async () => {
    const infrastructure = { role: 'infrastructure' as const, page: row('infrastructure', { title: 'Infra' }), detail: { version: 3, updatedAt: '2026-12-22T10:00:00.000Z' } };
    const { view, props } = mount(infrastructure);
    /* The page has a title of its own: both are said. */
    expect(view.getByText('Infra')).toBeTruthy();
    await waitFor(() => expect(view.container.textContent).toContain('The infrastructure view shows where 10 parts run: 7 new, 1 changed, 2 already there.'));
    fireEvent.click(view.getByRole('button', { name: 'Open the infrastructure view' }));
    expect(props.onOpenMap).toHaveBeenCalledWith(idOf('architecture'), 'infrastructure');
    cleanup();
    const mapOf = (content: unknown) => world({ architecture: { kind: 'graph', version: 6, content: { kind: 'graph', ...(content as object) } as never } });
    const bare = mount(infrastructure, mapOf(TOOL)).view;
    await waitFor(() => expect(bare.container.textContent).toContain('Nobody has written the infrastructure view of the map yet.'));
    cleanup();
    /* One part says that it is new, and where only two of ten run. */
    const only = (runs: string[]) => ({ ...DASHBOARD, nodes: DASHBOARD.nodes.map((node) => ({ ...node, spec: { ...node.spec, infrastructure: { ...(node.id === 'p-api' ? { change: 'new' } : {}), ...(runs.includes(node.id) ? { runs: 'The server' } : {}) } } })) });
    const some = mount(infrastructure, mapOf(only(['p-api', 'p-alerts']))).view;
    await waitFor(() => expect(some.container.textContent).toContain('The infrastructure view shows where 2 of 10 parts run: 1 new.'));
    cleanup();
    const none = mount(infrastructure, mapOf(only([]))).view;
    await waitFor(() => expect(none.container.textContent).toContain('Nobody has written where the parts run: 1 new.'));
  });

  it('names the version that was approved when the page says something else since, and an agent at work on it', () => {
    const { view } = mount({
      product: productOf({ ...WRITTEN, solution: 5 }, [answer(1, WRITTEN), answer(2, WRITTEN, { moved: ['solution'] })]),
      page: row('solution', { running: true }), detail: { version: 5, updatedAt: '2026-12-22T10:00:00.000Z' },
    });
    expect(view.container.textContent).toContain('Changed since approval');
    expect(view.container.textContent).toContain('Version 4 was approved');
    expect(view.container.textContent).toContain('An agent is at work on it now');
  });

  it('puts no version on what nobody wrote', () => {
    const { view } = mount({ product: productOf({ brief: 3, prototype: null, solution: null, architecture: null }, []), detail: { version: 1, updatedAt: '2026-12-22T10:00:00.000Z' } });
    expect(view.container.textContent).toContain('Nothing is written on it yet');
    expect(view.container.textContent).toContain('PrototypeNot written yet');
    expect(view.container.textContent).toContain('Nobody has drawn the architecture yet.');
    expect(view.queryByRole('button', { name: 'Open the map' })).toBeNull();
    expect(view.container.textContent).not.toMatch(/Version 1/);
  });
});
