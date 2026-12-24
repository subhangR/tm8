import { describe, expect, it } from 'vitest';

import { filesMeet, readRunPlan, runGroups, tasksBehind, type RunPlan, type RunPlanTask } from '../src/index.js';
import { ADA, BO, CY, OLIVE, edge, ownedBy, part, planOf, reworded, task, type Graph, type Json } from './fixtures/build-plan.js';
import { dice, type Dice } from './fixtures/dice.js';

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
        edge('t-api', 'produces', 'd-calls', { note: 'Draft it first.' }), edge('t-app', 'consumes', 'd-calls', { note: { screens: 2 } }), { src: 't-app', dst: 'd-brief' },
        edge('t-api', 'equips', 's-sql'), edge('t-api', 'remembers', 'm-utc'), edge('t-api', 'implements', 'd-brief'), edge('d-brief', 'attached_to', 't-app'),
        edge('t-app', 'relates_to', 't-api', { note: 'The same words for an order' }), edge('t-api', 'relates_to', 't-api'),
      ],
    })));
    /* Who owns it and what it waits for have members of their own. They are told only where somebody wrote more beside the arrow. */
    expect(notes['t-api']!.notes).toEqual([
      `Assigned to “tm-ada” (${ADA}). She knows it.`,
      'Blocks the task t-app. For the numbers.',
      `Implements “d-brief” (${brief}).`,
      'Makes the doc “Calls”. Every call with its errors. Draft it first.',
      'Relates to the task t-app. The same words for an order.',
      'Remembers the memory “Dates are UTC”.',
      'Uses the skill “SQL”.',
    ]);
    expect(notes['t-app']!.notes).toEqual([
      'Depends on the task t-api. For the numbers.', 'Relates to the task t-api. The same words for an order.', `Relates to “d-brief” (${brief}).`,
      'Uses the doc “Calls”. Every call with its errors. {"screens":2}.', `“d-brief” (${brief}) attached to it.`,
    ]);
  });

  it('names what stands in the plan and no agent gets to read', () => {
    const plan = planOf(part('t-api', 'API'), {
      nodes: [
        { id: 't-app', note: 'After the summer', spec: { kind: 'task', title: 'App', step: 'build', files: [], phase: 'Discover', estimate: 3, tags: [], risks: ['Late', 'Dear'], rules: { beta: true }, done: [{ says: 'It works', run: 'pnpm test', expect: 200 }, 'It is quick'] } },
        { id: 'd-calls', spec: { kind: 'doc', title: 'Calls', hint: 'Every call', outline: 'Orders first' } }, { id: 'd-loose', spec: { kind: 'doc', title: 'Loose ends', hint: 'For later' } },
        { id: 'm-utc', spec: { kind: 'memory', title: 'Dates are UTC', hint: 'Also in reports' } }, { id: 's-sql', spec: { kind: 'skill', title: 'SQL' } }, { id: 'tm-dan', ref: CY, role: 'Lead' },
      ],
      edges: [
        edge('t-app', 'assigned_to', 'p-olive'), edge('t-app', 'depends_on', 't-api', { label: 'numbers' }), edge('t-app', 'consumes', 'd-calls'), edge('t-app', 'relates_to', 't-app'),
        edge('tm-ada', 'remembers', 'm-utc', { note: 'Since May' }), edge('tm-ada', 'equips', 's-sql'),
      ],
    });
    expect(read(plan).problems).toEqual([]);
    expect(read(plan).unused).toEqual([
      '“Calls” also says: outline “Orders first”.',
      'The doc “Loose ends” is on no task. For later.',
      '“App” also says: note “After the summer”, estimate “3”, phase “Discover”, risks “Late, Dear”, rules “{"beta":true}”, expect “200” in “It works”.',
      '“tm-dan” also says: role “Lead”.',
      'The arrow between “App” and “API” also says: label “numbers”.',
      '“tm-ada” uses the skill “SQL”.',
      'An arrow goes from “App” to itself.',
      '“tm-ada” remembers the memory “Dates are UTC”. Also in reports. Since May.',
    ]);
    /* What is read is not named: all that a task can say, a phase that is its step, ids, and people who only stand there. */
    const { unused } = read(planOf({
      nodes: [{ id: 't-a', key: 't-a', ref: BO, entityId: BO, spec: { kind: 'task', title: 'A', hint: 'B', phase: 'Build', files: ['src/'], done: [{ says: 'C', run: 'pnpm c' }], model: 'm', effort: 'max' } }, task('t-b', 'B', { step: 'plan', phase: 'Plan' })],
      edges: [{ id: 'e-1', key: 'e-1', ...edge('t-a', 'assigned_to', 'tm-ada') }],
    }));
    expect(unused).toEqual([]);
    expect(read(planOf({ nodes: [{ id: 'd-loose', spec: { kind: 'doc', title: 'Loose ends' } }], edges: [] })).unused).toEqual([]); // no tasks: no run
    /* An arrow tells of the thing it leads to, not of the one it comes from. And nobody has to read a whole essay. */
    const loose = planOf(part('t-a', 'A', [], { essay: 'x'.repeat(300) }), { nodes: ['One', 'Two'].map((title) => ({ id: title, spec: { kind: 'doc', title, hint: `About ${title}` } })), edges: [edge('One', 'relates_to', 'Two')] });
    expect(read(loose).unused).toEqual(['The doc “One” is on no task. About One.', `“A” also says: essay “${'x'.repeat(200)}…”.`, '“One” relates to the doc “Two”. About Two.']);
  });

  it('is the same plan whatever order the lists are in: an approval does not keep it', () => {
    const plan = planOf(part('t-a', 'A'), part('t-b', 'B', ['t-a']), {
      nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Words' } }, task('t-loose', 'Loose')],
      edges: [edge('t-a', 'produces', 'd-1'), edge('t-a', 'relates_to', 't-b'), edge('t-b', 'depends_on', 't-gone'), edge('t-b', 'depends_on', 't-away')],
    });
    expect(read(plan).problems.map((one) => one.says)).toEqual([
      'The arrow between “B” and “t-away” leads nowhere: “t-away” is not in the plan.', 'The arrow between “B” and “t-gone” leads nowhere: “t-gone” is not in the plan.', '“Loose” has no owner.']);
    expect(read({ ...plan, nodes: [...plan.nodes].reverse(), edges: [...plan.edges].reverse() })).toEqual(read(plan));
  });

  it('never reads the `ref` beside a spec: an approval does not cover it', () => {
    const plan = planOf(part('t-a', 'A'), part('t-b', 'B', ['t-a']), { nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Words' } }], edges: [edge('t-a', 'produces', 'd-1')] });
    const linked = plan.nodes.map((node) => (node['spec'] ? { ...node, ref: BO, entityId: CY } : node));
    expect(read({ ...plan, nodes: linked })).toEqual(read(plan));
    /* Nor as the name of a node that has no id. */
    const nameless = (ref: string) => read({ graphType: 'entity', nodes: [{ ref, spec: task('', 'A')['spec'] }], edges: [edge(ref, 'assigned_to', 'tm-ada')] });
    expect(nameless(ADA).tasks).toEqual(nameless(BO).tasks);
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
    expect(many(101)).toEqual({ tasks: [], problems: [{ check: 'owners', says: 'A run takes 100 tasks at most, and this plan has 101.', keys: [] }], unused: [] });
  });

  it('never throws, whatever the row holds, and ends where tasks wait for each other', () => {
    const odd = [null, 3, 'a', [], {}, { spec: 7 }, { spec: { kind: 'task' } }, { id: 't', spec: { kind: 'task', title: 4, step: [], files: 3, done: 5, of: {}, model: {}, effort: 4 } }];
    const edges = [null, 3, [], {}, { src: 1 }, { src: 't', dst: 't' }, edge('t', 'constructor', 'x'), edge('x', '__proto__', 't'), { src: 't', type: 'depends_on' }];
    for (const nodes of [null, 7, 'x', {}, odd]) for (const list of [null, 7, edges]) expect(() => runGroups(readRunPlan({ graphType: 'entity', nodes, edges: list }), 2)).not.toThrow();
    const ring = planOf(part('a', 'A', ['c']), part('b', 'B', ['a']), part('c', 'C', ['b']));
    expect(read(ring).tasks).toHaveLength(9);
    expect(read(ring).problems).toEqual([{ check: 'owners', says: '“A”, “B” and “C” wait for each other, so none can start.', keys: ['a', 'b', 'c'] }]);
    expect(runGroups(read(ring), 4)).toEqual({ groups: [], never: ['a', 'a-review', 'a-test', 'b', 'b-review', 'b-test', 'c', 'c-review', 'c-test'] });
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
  const groups = (plan: RunPlan, agents: number) => runGroups(plan, agents).groups.map(({ starts, waits }) => [starts, waits].map((keys) => keys.map((key) => key.split(' ').at(-1)!)));

  it('gives the groups of the design for its 11 parts', () => {
    const planned = [[['O2', 'O1', 'O6'], []], [['O4', 'O7a', 'O3'], []], [['O5', 'O7b', 'O8'], []], [['O9'], []], [['O10'], []]];
    for (const agents of [3, 4, 12]) expect(groups(design, agents)).toEqual(planned);
    expect(groups(design, 2)).toEqual([
      [['O2', 'O1'], ['O6']], [['O4', 'O7a'], ['O3', 'O6']], [['O3', 'O5'], ['O7b', 'O6']], [['O7b', 'O8'], ['O9', 'O6']], [['O9', 'O6'], []], [['O10'], []],
    ]);
    expect(runGroups(design, 1).groups.map((group) => group.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(runGroups(design, 0)).toEqual(runGroups(design, 1));
    expect(runGroups(design, 2).never).toEqual([]);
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

  it('a build lets go first what its own test or review waits for, where they need the same files', () => {
    const also = (plan: Graph, ...edges: Json[]): Graph => ({ ...plan, edges: [...plan.edges, ...edges] });
    const needs = (plan: Graph) => Object.fromEntries(read(plan).tasks.flatMap((one) => (one.needs.length > 0 ? [[one.key, one.needs]] : [])));
    /* The API keeps src/ until it is tested, its test needs the app, and the app needs src/. */
    const shop = (app: string) => also(planOf(part('api', 'API', [], { files: ['src/'] }), part('app', 'App', [], { files: [app] })), edge('api-test', 'depends_on', 'app'));
    expect(needs(shop('src/app/'))).toEqual({ api: ['app'], 'api-test': ['app'] });
    expect(groups(read(shop('src/app/')), 4)).toEqual([[['app'], []], [['app-review', 'app-test'], []], [['api'], []], [['api-review', 'api-test'], []]]);
    /* With files of their own they are built together, as it is drawn. */
    expect(needs(shop('app/'))).toEqual({ 'api-test': ['app'] });
    expect(groups(read(shop('app/')), 4)[0]).toEqual([['app', 'api'], []]);
    /* Drawn as well, it is one need and not two. */
    expect(needs(also(shop('src/app/'), edge('api', 'depends_on', 'app')))).toEqual({ api: ['app'], 'api-test': ['app'] });

    /* Across: the test of each waits for a part that needs the files of the other one. And a long tail wants both to go first. */
    const across = also(
      planOf(...['b', 'c', 'x', 'y'].map((id) => part(id, id, [], { files: [{ b: 'b/', c: 'c/', x: 'c/x/', y: 'b/y/' }[id]!] })), { nodes: ['1', '2', '3', '4'].map((id) => task(id, id)), edges: [] }),
      edge('b-test', 'depends_on', 'x'), edge('c-review', 'depends_on', 'y'), edge('1', 'depends_on', 'b'), edge('1', 'depends_on', 'c'), edge('2', 'depends_on', '1'), edge('3', 'depends_on', '2'), edge('4', 'depends_on', '3'),
    );
    expect(needs(across)).toMatchObject({ b: ['x'], c: ['y'] });
    for (const agents of [1, 2, 9]) expect(runGroups(read(across), agents).never).toEqual([]);
    /* A build whose review only waits for its own test lands by itself, so nobody has to be there before it. */
    const alone = also(planOf(...['b', 'c', 'x'].map((id) => part(id, id, [], { files: [{ b: 'b/', c: 'c/', x: 'b/x/' }[id]!] }))), edge('b-review', 'depends_on', 'b-test'), edge('c-test', 'depends_on', 'x'));
    expect(needs(alone)).toEqual({ 'b-review': ['b-test'], 'c-test': ['x'] });
  });

  /** Up to seven parts in a few folders. Their tests and reviews wait for other parts too, and for the tests of those. */
  const anyPlan = (d: Dice): Graph => {
    const ids = Array.from({ length: 2 + d.below(6) }, (_, at) => `p${at}`);
    return planOf(...ids.map((id, at) => {
      const made = part(id, id, ids.slice(0, at).filter(() => d.chance(0.2)), { files: [d.one(['src/', 'src/a/', 'src/b/', 'docs/', `own/${id}/`])] });
      const more = ids.filter((other) => other !== id && d.chance(0.15)).map((other) => edge(d.one([`${id}-test`, `${id}-review`]), 'depends_on', d.one([other, `${other}-test`])));
      return { nodes: made.nodes, edges: [...made.edges, ...more] };
    }));
  };

  it('any plan without a loop is done in the end, in whatever order its agents begin and end', () => {
    let ran = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const d = dice(seed);
      const { tasks, problems } = read(anyPlan(d));
      if (problems.length > 0) continue;
      ran += 1;
      const behind = tasksBehind(tasks);
      const [done, busy] = [new Set<string>(), new Set<string>()];
      for (;;) {
        /* It has begun, and it, its test or its review is not done: nobody else changes its files. */
        const open = tasks.filter((one) => busy.has(one.key) || (done.has(one.key) && tasks.some((other) => other.of === one.key && !done.has(other.key))));
        const can = tasks.filter((one) => !done.has(one.key) && !busy.has(one.key) && [...behind.get(one.key)!].every((key) => done.has(key)) && !open.some((other) => filesMeet(other.files, one.files)));
        if (can.length === 0 && busy.size === 0) break;
        if (can.length > 0 && (busy.size === 0 || d.chance(0.6))) busy.add(d.one(can).key);
        else { const key = d.one([...busy]); busy.delete(key); done.add(key); }
      }
      expect(tasks.filter((one) => !done.has(one.key)).map((one) => one.key), `seed ${seed}`).toEqual([]);
    }
    expect(ran).toBeGreaterThan(60);
  });

  it('every task of any plan has its turn, unless some wait for each other. Order and files are kept', () => {
    let loops = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const graph = anyPlan(dice(seed));
      const plan = read(graph);
      const loop = plan.problems.length > 0;
      if (loop) loops += 1;
      for (const agents of [1, 2, 12]) {
        const say = `seed ${seed}, ${agents} agents`;
        const { groups: turns, never } = runGroups(plan, agents);
        expect([...turns.flatMap((one) => one.starts), ...never].sort(), say).toEqual(plan.tasks.map((one) => one.key));
        expect(never.length > 0, say).toBe(loop);
        if (loop) continue;
        const starts = new Map(turns.flatMap(({ n, starts: keys }) => keys.map((key) => [key, n])));
        const lands = (key: string): number => Math.max(...plan.tasks.filter((one) => one.key === key || one.of === key).map((one) => starts.get(one.key)!));
        const judged = new Map(plan.tasks.map((one) => [one.key, one.of ?? one.key]));
        for (const { src, dst } of graph.edges.filter((one) => one['type'] === 'depends_on') as { src: string; dst: string }[]) expect(starts.get(src)!, `${say}: ${src} after ${dst}`).toBeGreaterThan(lands(judged.get(dst)!));
        for (const one of plan.tasks) for (const other of plan.tasks) {
          if (one.key < other.key && filesMeet(one.files, other.files)) expect(starts.get(one.key)! > lands(other.key) || starts.get(other.key)! > lands(one.key), `${say}: ${one.key} beside ${other.key}`).toBe(true);
        }
      }
    }
    /* Both kinds were among them. */
    expect(loops).toBeGreaterThan(30);
    expect(150 - loops).toBeGreaterThan(60);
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
    /* Whatever can be a pattern is one, in every way of writing them. */
    for (const one of ['src/?pi/', 'src/[a-z]pi/', 'src/{api,ui}/', 'src/@(api|ui)/', 'src/...', 'src/…', 'src/$name/', 'src/!(ui)/', 'src/a~1', 'src/%/', 'src\\api']) {
      expect(filesMeet([one], ['src/api/list.ts']), one).toBe(true);
    }
    expect(filesMeet(['src/[id]/'], ['docs/schema.md'])).toBe(false);
    /* A name is not: letters of any language, and what stands in names. */
    for (const one of ['src/ändern/', 'src/@tm8/ui-kit/', 'src/a_b.c+d/', 'src/日本/']) {
      expect(filesMeet([one], [`${one}x.ts`]), one).toBe(true);
      expect(filesMeet([one], ['src/api/']), one).toBe(false);
    }
  });

  it('takes two tasks for meeting where nobody can be sure', () => {
    /* One path with a blank in it, or two. And a way out of a folder. */
    for (const one of ['src/api docs/list.md', 'My Files/list.md', 'src/../docs/', '../docs/', 'src/*/../../docs/']) expect(filesMeet([one], ['docs/schema.md']), one).toBe(true);
    /* On some disks these are the same folder. */
    expect(filesMeet(['Src/API/'], ['src/api/list.ts'])).toBe(true);
  });

  it('looks at every path of both, and a task that changes nothing meets nobody', () => {
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/cli/src/run.ts'])).toBe(true);
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/mcp'])).toBe(false);
    expect(filesMeet([], ['docs/'])).toBe(false);
    expect(filesMeet(['docs/'], [])).toBe(false);
    expect(filesMeet([], [])).toBe(false);
  });
});
