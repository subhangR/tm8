import { describe, expect, it } from 'vitest';

import { filesMeet, readRunPlan, runGroups, type RunPlan, type RunPlanTask } from '../src/index.js';
import { ADA, BO, CY, OLIVE, edge, ownedBy, part, planOf, reworded, task, type Graph, type Json } from './fixtures/build-plan.js';

const read = (plan: Graph): RunPlan => readRunPlan(plan);
const byKey = (plan: RunPlan): Record<string, RunPlanTask> => Object.fromEntries(plan.tasks.map((one) => [one.key, one]));

describe('readRunPlan: the approved text of a build plan as tasks', () => {
  it('reads all that a task says', () => {
    const recorders = {
      id: 't-recorders', spec: {
        kind: 'task', title: 'Recorders', hint: 'Server samples, restarts and requests', step: 'build', files: ['packages/server/src/telemetry/'],
        done: [{ says: 'Samples match the machine', run: 'pnpm vitest run packages/server/test/telemetry' }, { says: 'The numbers read well on a phone' }],
        model: 'claude-opus-5-6[1m]', effort: 'max',
      },
    };
    const plan = part('t-recorders', 'Recorders');
    const { tasks, problems } = read(planOf({ ...plan, nodes: [recorders, ...plan.nodes.slice(1)] }));
    expect(problems).toEqual([]);
    expect(tasks.map((one) => one.key)).toEqual(['t-recorders', 't-recorders-review', 't-recorders-test']);
    expect(tasks[0]).toEqual({
      key: 't-recorders', title: 'Recorders', hint: 'Server samples, restarts and requests', step: 'build', owner: ADA, files: ['packages/server/src/telemetry/'],
      done: [{ says: 'Samples match the machine', run: 'pnpm vitest run packages/server/test/telemetry' }, { says: 'The numbers read well on a phone', run: null }],
      of: null, needs: [], notes: [], chain: 2, model: 'claude-opus-5-6[1m]', effort: 'max',
    });
    expect(tasks[2]).toEqual({
      key: 't-recorders-test', title: 'Test Recorders', hint: null, step: 'test', owner: BO, files: [], done: [{ says: 'Test Recorders works', run: 'pnpm test t-recorders-test' }],
      of: 't-recorders', needs: [], notes: [], chain: 2, model: null, effort: null,
    });
  });

  it('takes a node for a task however the word is written', () => {
    expect(read(planOf({ nodes: [task('t-a', 'A', { kind: 'Task' })], edges: [edge('t-a', 'assigned_to', 'tm-ada')] })).tasks.map((one) => one.key)).toEqual(['t-a']);
  });

  it('reads a step by its id or its name, and the phase of a plan from before', () => {
    const step = (spec: Json) => byKey(read(planOf({ nodes: [task('t-a', 'A', { step: undefined, files: [], ...spec })], edges: [] })))['t-a']!.step;
    expect(['deploy', 'Deploy', 'Raise PR', 'infra', 'Infrastructure', ' Test '].map((one) => step({ step: one }))).toEqual(['deploy', 'deploy', 'pr', 'infra', 'infra', 'test']);
    expect(['build', 'Secure', 'review', 'Raise PR'].map((one) => step({ phase: one }))).toEqual(['build', 'secure', 'pr', 'pr']);
    expect(step({ step: 'test', phase: 'Build' })).toBe('test');
  });

  it('reads aliases and edges written the other way round as the plan’s findings read them', () => {
    const nodes = [task('t-store', 'Store'), task('t-api', 'API'), task('t-app', 'App'), { id: 'd-calls', spec: { kind: 'doc', title: 'Calls' } }, { id: 's-sql', spec: { kind: 'skill', title: 'SQL' } }];
    const written = read(planOf({ nodes, edges: [
      edge('t-store', 'assigned_to', 'tm-ada'), edge('t-api', 'assigned_to', 'tm-bo'), edge('t-app', 'assigned_to', 'p-olive'),
      edge('t-api', 'depends_on', 't-store'), edge('t-api', 'produces', 'd-calls'), edge('t-app', 'consumes', 'd-calls'), edge('t-api', 'equips', 's-sql'),
    ] }));
    const otherwise = read(planOf({ nodes, edges: [
      edge('tm-ada', 'works_on', 't-store'), edge('tm-bo', 'owns', 't-api'), edge('t-app', 'Assigned To', 'p-olive'),
      edge('t-store', 'blocks', 't-api'), edge('d-calls', 'produced_by', 't-api'), edge('d-calls', 'feeds', 't-app'), edge('t-api', 'usesSkill', 's-sql'),
    ] }));
    expect(otherwise).toEqual(written);
    expect(written.tasks.map((one) => [one.key, one.owner, one.needs])).toEqual([['t-api', BO, ['t-store']], ['t-app', OLIVE, ['t-api']], ['t-store', ADA, []]]);
  });

  it('a task needs what it depends on and whoever makes what it uses, and never itself', () => {
    const { tasks } = read(planOf({
      nodes: [task('t-a', 'A'), task('t-b', 'B'), task('t-c', 'C'), { id: 'd-1', spec: { kind: 'doc', title: 'Words' } }],
      edges: [
        edge('t-a', 'produces', 'd-1'), edge('t-b', 'produces', 'd-1'), edge('t-b', 'depends_on', 't-a'), edge('t-b', 'depends_on', 't-a'),
        edge('t-c', 'consumes', 'd-1'), edge('t-c', 'produces', 'd-1'), edge('t-c', 'depends_on', 't-c'),
      ],
    }));
    expect(tasks.map((one) => one.needs)).toEqual([[], ['t-a'], ['t-a', 't-b']]);
    /* What comes right before it, in the order of the ids. What comes before that is no need of its own. */
    const three = planOf(part('t-a', 'A'), part('t-b', 'B', ['t-a']), part('t-c', 'C', ['t-b']), { nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Words' } }], edges: [edge('t-a', 'produces', 'd-1'), edge('t-c-test', 'consumes', 'd-1'), edge('t-c-test', 'depends_on', 't-a-test')] });
    expect([byKey(read(three))['t-c']!.needs, byKey(read(three))['t-c-test']!.needs]).toEqual([['t-b'], ['t-a', 't-a-test']]);
    /* A task in the place of a page: the findings read an order there too. */
    const direct = (type: string, from: string, to: string) => read(planOf({ nodes: [task('t-a', 'A'), task('t-b', 'B')], edges: [edge(from, type, to)] })).tasks.map((one) => one.needs);
    expect(direct('consumes', 't-b', 't-a')).toEqual([[], ['t-a']]);
    expect(direct('produces', 't-a', 't-b')).toEqual([[], ['t-a']]);
    /* What only stands beside it is no order. */
    expect(direct('relates_to', 't-b', 't-a')).toEqual([[], []]);
    expect(direct('remembers', 't-b', 't-a')).toEqual([[], []]);
  });

  it('tells the other edges as sentences, with what stands on them and on the thing', () => {
    const brief = '01a00000-0000-7000-8000-0000000000f1';
    const notes = byKey(read(planOf({
      nodes: [
        task('t-api', 'API', { hint: 'Quick' }), task('t-app', 'App', { hint: 'Few screens' }), { id: 'd-brief', ref: brief },
        { id: 'd-calls', spec: { kind: 'doc', title: 'Calls', hint: 'Every call with its errors' } },
        { id: 'm-utc', spec: { kind: 'memory', title: 'Dates are UTC' } }, { id: 's-sql', spec: { kind: 'skill', title: 'SQL' } },
      ],
      edges: [
        edge('t-api', 'assigned_to', 'tm-ada', { note: 'She knows it' }), edge('t-app', 'depends_on', 't-api', { note: 'For the numbers' }),
        edge('t-api', 'produces', 'd-calls', { note: 'Draft it first.' }), edge('t-app', 'consumes', 'd-calls'),
        edge('t-api', 'equips', 's-sql'), edge('t-api', 'remembers', 'm-utc'), edge('t-api', 'implements', 'd-brief'), edge('d-brief', 'attached_to', 't-app'),
        edge('t-app', 'relates_to', 't-api', { note: 'The same words for an order' }), edge('t-api', 'relates_to', 't-api'),
      ],
    })));
    expect(notes['t-api']!.notes).toEqual([
      `Implements “d-brief” (${brief}).`,
      'Makes the doc “Calls”. Every call with its errors. Draft it first.',
      'Relates to the task t-app. The same words for an order.',
      'Remembers the memory “Dates are UTC”.',
      'Uses the skill “SQL”.',
    ]);
    /* What it waits for and who owns it have members of their own: another need leaves the task as it was approved. */
    expect(notes['t-app']!.notes).toEqual(['Relates to the task t-api. The same words for an order.', 'Uses the doc “Calls”. Every call with its errors.', `“d-brief” (${brief}) attached to it.`]);
  });

  it('is the same plan whatever order the lists are in: an approval does not keep it', () => {
    const plan = planOf(part('t-a', 'A'), part('t-b', 'B', ['t-a']), {
      nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Words' } }, task('t-loose', 'Loose')],
      edges: [edge('t-a', 'produces', 'd-1'), edge('t-a', 'relates_to', 't-b'), edge('t-b', 'depends_on', 't-gone'), edge('t-b', 'depends_on', 't-away')],
    });
    expect(read(plan).problems.map((one) => one.says)).toEqual(['“B” waits for “t-away”, which is not in the plan.', '“B” waits for “t-gone”, which is not in the plan.', '“Loose” has no owner.']);
    expect(read({ ...plan, nodes: [...plan.nodes].reverse(), edges: [...plan.edges].reverse() })).toEqual(read(plan));
  });

  it('never reads the `ref` beside a spec: an approval does not cover it', () => {
    const plan = planOf(part('t-a', 'A'), part('t-b', 'B', ['t-a']), { nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Words' } }], edges: [edge('t-a', 'produces', 'd-1')] });
    const linked = plan.nodes.map((node) => (node['spec'] ? { ...node, ref: BO, entityId: CY } : node));
    expect(read({ ...plan, nodes: linked })).toEqual(read(plan));
    /* Nor as the name of a node that has no id. */
    const nameless = (ref: string) => read({ graphType: 'entity', nodes: [{ ref, spec: task('', 'A')['spec'] }], edges: [edge(ref, 'assigned_to', 'tm-ada')] });
    expect(nameless(ADA)).toEqual(nameless(BO));
    /* Nor as an owner: a teammate that is only proposed stays one. */
    const proposed = (ref?: string) => read(ownedBy({ ...plan, nodes: [...plan.nodes, { id: 'tm-new', ...(ref ? { ref } : {}), spec: { kind: 'team_member', title: 'New' } }] }, 't-a', 'tm-new'));
    expect(proposed(ADA)).toEqual(proposed());
    /* Nobody owns such a task, and nobody owns one with two owners. */
    expect(byKey(proposed(ADA))['t-a']!.owner).toBe('');
    expect(byKey(read(ownedBy(plan, 't-a', 'tm-ada', 'tm-bo')))['t-a']!.owner).toBe('');
  });

  it('counts the longest chain that waits for a task: what needs a build waits for its test and its review too', () => {
    const chain = (plan: Graph) => Object.fromEntries(read(plan).tasks.map((one) => [one.key, one.chain]));
    const plan = planOf(part('a', 'A'), part('b', 'B', ['a']), { nodes: [task('c', 'Look at all of it')], edges: [edge('c', 'depends_on', 'b')] });
    /* c alone; b, its test, c; a, its test, b, its test, c. A test and a review count as much as their build: it cannot land without them. */
    expect(chain(plan)).toEqual({ a: 5, 'a-review': 5, 'a-test': 5, b: 3, 'b-review': 3, 'b-test': 3, c: 1 });
    expect(chain({ ...plan, edges: [...plan.edges, edge('b-review', 'depends_on', 'b-test')] })).toMatchObject({ a: 6, b: 4, 'b-test': 4, 'b-review': 4, c: 1 });
    /* Written or not, a test waits for its build. */
    expect(chain({ ...plan, edges: [...plan.edges, edge('a-test', 'depends_on', 'a')] })).toEqual(chain(plan));
  });

  it('takes a hundred tasks and not one more', () => {
    const many = (count: number) => read(planOf({ nodes: Array.from({ length: count }, (_, at) => task(`t-${at}`, `Task ${at}`)), edges: Array.from({ length: count }, (_, at) => edge(`t-${at}`, 'assigned_to', 'tm-ada')) }));
    expect(many(100).tasks).toHaveLength(100);
    expect(many(100).problems).toEqual([]);
    expect(many(101)).toEqual({ tasks: [], problems: [{ check: 'owners', says: 'A run takes 100 tasks at most, and this plan has 101.', keys: [] }] });
  });

  it('never throws, whatever the row holds, and ends where tasks wait for each other', () => {
    const odd = [null, 3, 'a', [], {}, { spec: 7 }, { spec: { kind: 'task' } }, { id: 't', spec: { kind: 'task', title: 4, step: [], files: 3, done: 5, of: {}, model: {}, effort: 4 } }];
    const edges = [null, 3, [], {}, { src: 1 }, { src: 't', dst: 't' }, edge('t', 'constructor', 'x'), edge('x', '__proto__', 't'), { src: 't', type: 'depends_on' }];
    for (const nodes of [null, 7, 'x', {}, odd]) for (const list of [null, 7, edges]) expect(() => runGroups(readRunPlan({ graphType: 'entity', nodes, edges: list }), 2)).not.toThrow();
    const ring = planOf(part('a', 'A', ['c']), part('b', 'B', ['a']), part('c', 'C', ['b']));
    expect(read(ring).tasks).toHaveLength(9);
    expect(read(ring).problems).toEqual([{ check: 'owners', says: '“A”, “B” and “C” wait for each other, so none can start.', keys: ['a', 'b', 'c'] }]);
    expect(runGroups(read(ring), 4)).toEqual([]);
  });
});

describe('runGroups: which tasks could start together', () => {
  /** The 11 parts of the approved design (`src/model/run.ts`), in the order of its plan. The last one only reads. */
  const PARTS: [string, string[], string[]][] = [
    ['O1', ['docs/observability/'], []], ['O2', ['db/migrations/'], []], ['O6', ['services/outside-check/'], []],
    ['O7a', ['packages/tm8-ui/src/observability/'], ['O1']], ['O3', ['packages/server/src/telemetry/recorders/'], ['O2']], ['O4', ['packages/server/src/telemetry/totals/'], ['O2']],
    ['O7b', ['packages/tm8-ui/src/observability/'], ['O7a']], ['O5', ['packages/server/src/telemetry/reads/'], ['O4']], ['O8', ['packages/server/src/telemetry/agent-state/'], ['O3']],
    ['O9', ['packages/server/src/telemetry/alerts/'], ['O5']], ['O10', [], ['O7b', 'O8', 'O9']],
  ];
  const keyOf = (id: string) => `${String(PARTS.findIndex(([one]) => one === id)).padStart(2, '0')} ${id}`;
  const design = read(planOf({
    nodes: PARTS.map(([id, files]) => task(keyOf(id), id, { step: 'build', files })),
    edges: PARTS.flatMap(([id, , needs]) => [edge(keyOf(id), 'assigned_to', 'tm-ada'), ...needs.map((need) => edge(keyOf(id), 'depends_on', keyOf(need)))]),
  }));
  const groups = (plan: RunPlan, agents: number) => runGroups(plan, agents).map(({ starts, waits }) => [starts, waits].map((keys) => keys.map((key) => key.split(' ').at(-1)!)));

  it('gives the groups of the design for its 11 parts', () => {
    const planned = [[['O2', 'O1', 'O6'], []], [['O4', 'O7a', 'O3'], []], [['O5', 'O7b', 'O8'], []], [['O9'], []], [['O10'], []]];
    for (const agents of [3, 4, 12]) expect(groups(design, agents)).toEqual(planned);
    expect(groups(design, 2)).toEqual([
      [['O2', 'O1'], ['O6']], [['O4', 'O7a'], ['O3', 'O6']], [['O3', 'O5'], ['O7b', 'O6']], [['O7b', 'O8'], ['O9', 'O6']], [['O9', 'O6'], []], [['O10'], []],
    ]);
    expect(runGroups(design, 1).map((group) => group.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(runGroups(design, 0)).toEqual(runGroups(design, 1));
  });

  it('a build has landed when its test and its review are done, and only then the next one starts', () => {
    const plan = read(planOf(part('a', 'A'), part('b', 'B', ['a'])));
    expect(groups(plan, 4)).toEqual([[['a'], []], [['a-review', 'a-test'], []], [['b'], []], [['b-review', 'b-test'], []]]);
    expect(groups(plan, 1).slice(0, 4)).toEqual([[['a'], []], [['a-review'], ['a-test']], [['a-test'], []], [['b'], []]]);
    /* Whoever waits for the test of a build waits for the build: for its review too. */
    const after = planOf(part('a', 'A'), { nodes: [task('c', 'C')], edges: [edge('c', 'depends_on', 'a-test'), edge('a-review', 'depends_on', 'a-test')] });
    expect(groups(read(after), 4)).toEqual([[['a'], []], [['a-test'], []], [['a-review'], []], [['c'], []]]);
  });

  it('two builds of the same files never run together: the second waits until the first has landed, and not for a slot', () => {
    const plan = planOf(part('a', 'A'), part('b', 'B'));
    expect(groups(read(plan), 4)).toEqual([[['a', 'b'], []], [['a-review', 'a-test', 'b-review', 'b-test'], []]]);
    const shared = reworded(reworded(plan, 'a', { files: ['src/shop/'] }), 'b', { files: ['src/shop/list.ts'] });
    expect(groups(read(shared), 4)).toEqual([[['a'], []], [['a-review', 'a-test'], []], [['b'], []], [['b-review', 'b-test'], []]]);
  });
});

describe('filesMeet: whether two tasks can change the same file', () => {
  it('is true when one path is the other, or a folder around it, from either side', () => {
    const meet = (a: string, b: string) => {
      expect(filesMeet([b], [a])).toBe(filesMeet([a], [b]));
      return filesMeet([a], [b]);
    };
    expect(meet('db/schema.sql', 'db/schema.sql')).toBe(true);
    expect(meet('packages/server/src/telemetry', 'packages/server/src/telemetry/recorders/disk.ts')).toBe(true);
    expect(meet('packages/server/src/telemetry/recorders', 'packages/server/src/telemetry/totals')).toBe(false);
    /* By folders, not by letters. */
    expect(meet('packages/server', 'packages/server-tools')).toBe(false);
  });

  it('reads `/`, `/*` and `/**` at the end as the folder', () => {
    const written = ['db/migrations', 'db/migrations/', 'db/migrations/*', 'db/migrations/**', './db/migrations'];
    for (const one of written) {
      for (const other of written) expect(filesMeet([one], [other]), `${one} and ${other}`).toBe(true);
      expect(filesMeet([one], ['db/migrations/482_runs.sql']), one).toBe(true);
      expect(filesMeet([one], ['db/test/run.mjs']), one).toBe(false);
    }
  });

  it('takes a pattern for the folder it stands in, and the root for everything: rather one after the other than a conflict', () => {
    expect(filesMeet(['packages/*/src/index.ts'], ['packages/server/src/index.ts'])).toBe(true);
    expect(filesMeet(['db/*.sql'], ['db/schema.sql'])).toBe(true);
    expect(filesMeet(['db/*.sql'], ['docs/schema.md'])).toBe(false);
    for (const all of ['.', './', '/', '*', '**']) expect(filesMeet([all], ['docs/schema.md']), all).toBe(true);
    expect(filesMeet(['packages/server/../cli'], ['packages/cli/src/run.ts'])).toBe(true);
    expect(filesMeet(['packages/server/../cli'], ['packages/server/src/main.ts'])).toBe(false);
  });

  it('looks at every path of both, and a task that changes nothing meets nobody', () => {
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/cli/src/run.ts'])).toBe(true);
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/mcp'])).toBe(false);
    expect(filesMeet([], ['docs/'])).toBe(false);
    expect(filesMeet(['docs/'], [])).toBe(false);
    expect(filesMeet([], [])).toBe(false);
  });
});
