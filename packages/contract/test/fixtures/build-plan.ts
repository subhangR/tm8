/** Build plans for the tests of a run: `run-plan.test.ts` reads them as tasks, `run-checks.test.ts` checks them. */
export type Json = Record<string, unknown>;
export interface Graph { graphType: string | null; nodes: Json[]; edges: Json[] }

/** Three teammates and a person. */
export const ADA = '01a00000-0000-7000-8000-0000000000a1';
export const BO = '01a00000-0000-7000-8000-0000000000b1';
export const CY = '01a00000-0000-7000-8000-0000000000c1';
export const OLIVE = '01a00000-0000-7000-8000-0000000000d1';

export const task = (id: string, title: string, more: Json = {}): Json =>
  ({ id, spec: { kind: 'task', title, step: 'plan', done: [{ says: `${title} works`, run: `pnpm test ${id}` }], ...more } });
export const edge = (src: string, type: string, dst: string, more: Json = {}): Json => ({ src, dst, type, ...more });

/** One part of a product, as a plan has to write it: Ada builds it, Bo tests it, Cy reviews it. */
export const part = (id: string, title: string, needs: readonly string[] = [], more: Json = {}): Pick<Graph, 'nodes' | 'edges'> => ({
  nodes: [
    task(id, title, { step: 'build', files: [`src/${id}/`], ...more }),
    task(`${id}-test`, `Test ${title}`, { step: 'test', of: id }),
    task(`${id}-review`, `Review ${title}`, { step: 'pr', of: id }),
  ],
  edges: [
    ...needs.map((need) => edge(id, 'depends_on', need)),
    edge(id, 'assigned_to', 'tm-ada'), edge(`${id}-test`, 'assigned_to', 'tm-bo'), edge(`${id}-review`, 'assigned_to', 'tm-cy'),
  ],
});
export const planOf = (...pieces: Pick<Graph, 'nodes' | 'edges'>[]): Graph => ({
  graphType: 'entity',
  nodes: [
    { id: 'tm-ada', ref: ADA }, { id: 'tm-bo', ref: BO }, { id: 'tm-cy', ref: CY }, { id: 'p-olive', ref: OLIVE },
    ...pieces.flatMap((piece) => piece.nodes),
  ],
  edges: pieces.flatMap((piece) => piece.edges),
});

/** The same plan with other words on one task. `undefined` takes a member away. */
export const reworded = (plan: Graph, id: string, more: Json): Graph => ({
  ...plan, nodes: plan.nodes.map((node) => (node['id'] === id ? { ...node, spec: { ...(node['spec'] as Json), ...more } } : node)),
});
/** The same plan with another owner of one task, or with none. */
export const ownedBy = (plan: Graph, id: string, ...owners: string[]): Graph => ({
  ...plan, edges: [...plan.edges.filter((one) => one['src'] !== id || one['type'] !== 'assigned_to'), ...owners.map((owner) => edge(id, 'assigned_to', owner))],
});
