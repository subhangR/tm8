import { describe, expect, it } from 'vitest';

import {
  CRAFT_APPROVALS, checkRun, readRunPlan,
  type CraftPageRole, type CraftProductState, type RunCheckFacts, type RunCheckId, type RunStartSource,
} from '../src/index.js';
import { ADA, BO, CY, OLIVE, edge, ownedBy, part, planOf, reworded, task, type Graph } from './fixtures/build-plan.js';

const VERSIONS: Partial<Record<CraftPageRole, number>> = { brief: 3, prototype: 5, solution: 4, architecture: 6, infrastructure: 3, plan: 2, tests: 2 };

/** A product whose first approvals stand. `moved`: pages that say something else since. `empty`: pages with nothing on them. `asked`: the third answer asked for changes. */
function product({ given = 2, moved = [], empty = [], asked = false }: { given?: number; moved?: CraftPageRole[]; empty?: CraftPageRole[]; asked?: boolean } = {}): CraftProductState {
  const pages = (Object.entries(VERSIONS) as [CraftPageRole, number][])
    .map(([role, version]) => ({ role, entityId: `${role}-page`, version: empty.includes(role) ? null : moved.includes(role) ? version + 1 : version }));
  return {
    pages,
    approvals: CRAFT_APPROVALS.filter(({ n }) => n <= given || (asked && n === 3)).map(({ n, covers }) => ({
      id: `answer-${n}`, approval: n, decision: asked && n === 3 ? 'changes_asked' as const : 'approved' as const, note: asked && n === 3 ? 'Smaller parts' : null,
      pages: covers.map((role) => ({ role, entityId: `${role}-page`, version: VERSIONS[role]! })), moved: covers.filter((role) => moved.includes(role) || empty.includes(role)),
      by: { id: OLIVE, displayName: 'Olive' }, at: '2026-12-23T10:00:00.000Z',
    })),
  };
}

/** Two parts, the second needs the first: six tasks for three teammates. */
const shop = (): Graph => planOf(part('t-store', 'Order store'), part('t-api', 'Orders API', ['t-store']));
/** The same plan without some of its nodes, and without their arrows. */
const without = (plan: Graph, ...ids: string[]): Graph => ({
  ...plan, nodes: plan.nodes.filter((node) => !ids.includes(node['id'] as string)), edges: plan.edges.filter((one) => !ids.includes(one['src'] as string) && !ids.includes(one['dst'] as string)),
});
/** The shop with a loose task of Ada's beside it. */
const besides = (id: string, title: string, more = {}) => planOf(part('t-store', 'Order store'), { nodes: [task(id, title, more)], edges: [edge(id, 'assigned_to', 'tm-ada')] });

const PEOPLE: RunStartSource['people'] = [
  { id: ADA, name: 'Ada', kind: 'team_member', model: 'claude-opus-5-6' }, { id: BO, name: 'Bo', kind: 'team_member', model: null },
  { id: CY, name: 'Cy', kind: 'team_member', model: 'gpt-6.3-astra' }, { id: OLIVE, name: 'Olive', kind: 'member', model: null },
];
const PROJECTS: RunStartSource['projects'] = [
  { id: 'p-shop', name: 'shop', trusted: true, repository: true }, { id: 'p-web', name: 'web', trusted: false, repository: true }, { id: 'p-notes', name: 'notes', trusted: true, repository: false },
];
type Change = Partial<Omit<RunCheckFacts, 'source' | 'plan'>> & { plan?: Graph | null; source?: Partial<RunStartSource> };
const facts = ({ plan = shop(), source, ...more }: Change = {}): RunCheckFacts => ({
  source: {
    spaceId: 'space', craftId: 'craft', title: 'Shop', product: product(), plan: plan && { entityId: 'plan-page', version: 2, kind: 'graph', ...plan },
    openRun: null, projects: PROJECTS, people: PEOPLE, ...source,
  },
  plan: plan && readRunPlan(plan), projectId: 'p-shop', limits: { agents: 4, tries: 3, hours: 3 }, room: 4, server: 'act', mode: 'act', logins: { anthropic: 'plan' }, confirmed: [], ...more,
});
const check = (id: RunCheckId, change: Change = {}) => {
  const { state, detail, keys } = checkRun(facts(change)).checks.find((one) => one.id === id)!;
  return { state, detail, keys };
};
const states = (change: Change) => checkRun(facts(change)).checks.map((one) => one.state);
const NOT_WRITTEN = { state: 'not-yet', detail: 'The build plan is not written yet.', keys: [] };
/** The person has to know what a passed test is worth, until tm8 has a judge of its own. */
const commands = (n: number) => `${n} by a command. tm8 does not run commands itself yet: it goes by what the agents report.`;

describe('checkRun: the five checks before Run', () => {
  it('says the same five sentences, always in this order, and a run starts when all of them pass', () => {
    const { checks, refused, yours } = checkRun(facts());
    expect(checks.map((one) => [one.id, one.state, one.says, one.detail])).toEqual([
      ['approvals', 'pass', 'Approvals 1 and 2 are in place, and no approved page has changed', 'Start approves the build plan and the test plan as you see them.'],
      ['owners', 'pass', 'Every part has one owner. Every part with code has a test and a review', '6 tasks for 3 teammates. 2 tasks change files.'],
      ['files', 'pass', 'No two parts that can run together change the same files', 'None share a file or a folder.'],
      ['proof', 'pass', 'Every “done means” line can be proved', commands(6)],
      ['limits', 'pass', 'Limits are set', '4 agents at once, 3 tries for each task, 3 hours for each try.'],
    ]);
    expect(refused).toBeNull();
    expect(yours).toEqual([]);
  });

  it('refuses with the words of the first check that fails', () => {
    const two = { plan: ownedBy(shop(), 't-api'), projectId: null };
    expect(states(two)).toEqual(['pass', 'fail', 'pass', 'pass', 'fail']);
    expect(checkRun(facts(two)).refused).toEqual({ check: 'owners', says: '“Orders API” has no owner.' });
    expect(checkRun(facts({ ...two, source: { product: product({ given: 0 }) } })).refused!.check).toBe('approvals');
  });
});

describe('check 1: the approvals', () => {
  it('row 1: a blank craft', () => {
    expect(check('approvals', { source: { product: null }, plan: null })).toEqual({ state: 'fail', detail: 'Only a product is built by a run.', keys: [] });
    expect(states({ source: { product: null }, plan: null })).toEqual(['fail', 'not-yet', 'not-yet', 'not-yet', 'pass']);
  });

  it('row 2: approval 1 or 2 does not stand', () => {
    const says = (state: CraftProductState) => check('approvals', { source: { product: state } });
    expect(says(product({ given: 0 }))).toEqual({ state: 'fail', detail: 'Approve the prototype. Only a person can approve.', keys: [] });
    expect(says(product({ given: 1 })).detail).toBe('Approve the full design. Only a person can approve.');
    expect(says(product({ given: 3, moved: ['solution'] })).detail).toBe('Approve the full design. Solution design went from version 4 to version 5 after it was approved.');
  });

  it('row 3: all three stand', () => {
    expect(check('approvals', { source: { product: product({ given: 3 }) } })).toEqual({
      state: 'pass', keys: [],
      detail: 'Brief version 3, Prototype version 5, Solution design version 4, Architecture version 6, Infrastructure and cost version 3, Build plan version 2 and Test and release plan version 2.',
    });
  });

  it('row 4: 1 and 2 stand, and 3 can be answered now', () => {
    const now = { state: 'pass', detail: 'Start approves the build plan and the test plan as you see them.', keys: [] };
    expect(check('approvals', { source: { product: product({ given: 2 }) } })).toEqual(now);
    expect(check('approvals', { source: { product: product({ given: 3, moved: ['plan'] }) } })).toEqual(now);
    expect(check('approvals', { source: { product: product({ asked: true, moved: ['tests'] }) } })).toEqual(now);
  });

  it('what stands in the plan and no agent gets to read is named, and a person confirms it', () => {
    const plan = reworded(shop(), 't-api', { estimate: '3 days', budget: 'Small' });
    const named = 'No agent gets to read this in the build plan: “Orders API” also says: budget “Small”, estimate “3 days”.';
    const now = (change: Change) => check('approvals', { plan, ...change });
    expect(now({})).toEqual({ state: 'you', detail: `Start approves the build plan and the test plan as you see them. ${named}`, keys: [] });
    expect(now({ confirmed: ['unused'] })).toEqual({ state: 'pass', detail: `Start approves the build plan and the test plan as you see them. ${named}`, keys: [] });
    /* Also when the plan was approved before: nobody was told then. */
    const before = now({ source: { product: product({ given: 3 }) } });
    expect([before.state, before.detail.replace(/^Brief version 3, .* and Test and release plan version 2\. /, '')]).toEqual(['you', named]);
    /* It refuses nothing, and comes after what is in the way. */
    const { refused, unused, yours } = checkRun(facts({ plan }));
    expect([refused, unused, yours]).toEqual([null, ['“Orders API” also says: budget “Small”, estimate “3 days”.'], []]);
    expect(now({ source: { product: product({ given: 1 }) } }).detail).toBe('Approve the full design. Only a person can approve.');
    /* Another confirmation is not this one. And of a page that is not written there is nothing to say. */
    expect(now({ confirmed: ['t-api#0'] }).state).toBe('you');
    for (const change of [{ plan: null }, { plan, source: { product: product({ empty: ['plan'] }) } }]) expect(checkRun(facts(change)).unused).toEqual([]);
  });

  it('row 5: changes were asked, and nothing moved since', () => {
    expect(check('approvals', { source: { product: product({ asked: true }) } })).toEqual({ state: 'fail', detail: 'You asked for changes on the build plan or the test plan.', keys: [] });
  });

  it('row 6: a page of approval 3 is empty. Without a build plan, checks 2 to 4 wait for it', () => {
    const empty = (roles: CraftPageRole[], plan?: Graph | null): Change => ({ source: { product: product({ empty: roles }) }, plan });
    expect(check('approvals', empty(['plan', 'tests'], null))).toEqual({ state: 'fail', detail: 'Not written yet: Build plan, Test and release plan.', keys: [] });
    for (const id of ['owners', 'files', 'proof'] as const) {
      expect(check(id, empty(['plan'], null)), id).toEqual(NOT_WRITTEN);
      expect(check(id, empty(['plan'], planOf())), id).toEqual(NOT_WRITTEN);
    }
    /* The agent that writes the plan reads what is wrong with it, before anybody has written the test plan. */
    expect(check('approvals', empty(['tests'])).detail).toBe('Not written yet: Test and release plan.');
    expect(states(empty(['tests'], ownedBy(shop(), 't-api')))).toEqual(['fail', 'fail', 'pass', 'pass', 'pass']);
  });
});

describe('check 2: owners, tests and reviews', () => {
  const owners = (plan: Graph, change: Change = {}) => check('owners', { plan, ...change });
  const fails = (plan: Graph, detail: string, keys: string[], change: Change = {}) => expect(owners(plan, change)).toEqual({ state: 'fail', detail, keys });

  it('row 7: the plan is no graph of tasks, or has none', () => {
    for (const plan of [{ ...shop(), graphType: 'mermaid' }, { graphType: null, nodes: [], edges: [] }, planOf()]) {
      fails(plan, 'A run reads a graph of tasks.', []);
      expect(states({ plan })).toEqual(['pass', 'fail', 'not-yet', 'not-yet', 'pass']);
    }
  });

  it('row 8: a task node without a spec', () => {
    const old = { nodes: [{ id: 't-old', ref: '01a00000-0000-7000-8000-0000000000f1' }], edges: [edge('t-api', 'depends_on', 't-old')] };
    fails(planOf(part('t-api', 'Orders API'), old), '“t-old” only points at a task that exists. Write its spec in the plan.', ['t-old']);
    fails(planOf(part('t-api', 'Orders API'), { ...old, edges: [edge('t-old', 'assigned_to', 'tm-ada')] }), '“t-old” only points at a task that exists. Write its spec in the plan.', ['t-old']);
    /* A page that exists is no task: it may be used as it is. */
    expect(owners(planOf(part('t-api', 'Orders API'), { ...old, edges: [edge('t-api', 'consumes', 't-old')] })).state).toBe('pass');
  });

  it('row 9: no step, or an unknown one', () => {
    fails(reworded(shop(), 't-api', { step: undefined }), '“Orders API” is in none of the ten steps.', ['t-api']);
    fails(reworded(shop(), 't-api', { step: undefined, phase: 'Discover' }), '“Orders API” is in none of the ten steps.', ['t-api']);
    /* Nobody can say then whether it may judge. */
    fails(reworded(shop(), 't-api-test', { step: 'Check' }), '“Orders API” has no test. “Test Orders API” is in none of the ten steps.', ['t-api', 't-api-test']);
  });

  it('row 10: no owner, or two', () => {
    fails(ownedBy(shop(), 't-api'), '“Orders API” has no owner.', ['t-api']);
    fails(ownedBy(shop(), 't-api', 'tm-gone'), 'The arrow between “Orders API” and “tm-gone” leads nowhere: “tm-gone” is not in the plan. “Orders API” has no owner.', ['t-api']);
    fails(ownedBy(shop(), 't-api', 'tm-ada', 'p-olive'), '“Orders API” has two owners.', ['t-api']);
    fails(ownedBy(shop(), 't-api', 'tm-ada', 'tm-bo', 'p-olive'), '“Orders API” has 3 owners.', ['t-api']);
    /* The same teammate, drawn twice. */
    const again = ownedBy(shop(), 't-api', 'tm-ada', 'tm-ada', 'tm-ada-2');
    expect(owners({ ...again, nodes: [...again.nodes, { id: 'tm-ada-2', ref: ADA }] }).state).toBe('pass');
  });

  it('row 11: the owner is only proposed, or points at nobody the approval covers', () => {
    const by = (node: Record<string, unknown>) => { const plan = ownedBy(ownedBy(shop(), 't-api', 'tm-new'), 't-store', 'tm-new'); return { ...plan, nodes: [...plan.nodes, node] }; };
    fails(by({ id: 'tm-new', spec: { kind: 'team_member', title: 'Backend' } }), '“Backend” is only proposed. Point it at a teammate of this Space.', ['t-api', 't-store']);
    fails(by({ id: 'tm-new', ref: ADA, spec: { kind: 'team_member', title: 'Backend' } }), '“Backend” is only proposed. Point it at a teammate of this Space.', ['t-api', 't-store']);
    fails(by({ id: 'tm-new' }), '“tm-new” is only proposed. Point it at a teammate of this Space.', ['t-api', 't-store']);
    fails(by({ key: 'tm-new', id: ADA }), '“tm-new” is only proposed. Point it at a teammate of this Space.', ['t-api', 't-store']);
    fails({ ...ownedBy(shop(), 't-api', BO), nodes: [...shop().nodes, { key: BO, id: 'tm-new' }] }, `“${BO}” is only proposed. Point it at a teammate of this Space.`, ['t-api']);
    /* A task is nobody. It has its own owner all the same. */
    fails(ownedBy(shop(), 't-api', 't-store'), '“Order store” is only proposed. Point it at a teammate of this Space.', ['t-api']);
  });

  it('row 11, two ids: the plan shows one teammate, and a run would start another', () => {
    const by = (key: string, node: Record<string, unknown>) => { const plan = ownedBy(shop(), 't-api', key); return { ...plan, nodes: [...plan.nodes, node] }; };
    fails(by(ADA, { key: ADA, id: BO }), `“${ADA}” has two ids, ${BO} and ${ADA}. Keep the one that is meant.`, [ADA]);
    fails(by('tm-new', { id: 'tm-new', ref: ADA, entityId: BO }), `“tm-new” has two ids, ${ADA} and ${BO}. Keep the one that is meant.`, ['tm-new']);
    for (const node of [{ id: 'tm-new', ref: ADA, entityId: ADA }, { key: 'tm-new', id: BO, ref: ADA }]) expect(owners(by('tm-new', node)).state).toBe('pass');
    /* A page that a task uses, too: its agent would read another one than the person saw. */
    const page = planOf(part('t-api', 'Orders API'), { nodes: [{ key: CY, id: BO }], edges: [edge('t-api', 'consumes', CY)] });
    fails(page, `“${CY}” has two ids, ${BO} and ${CY}. Keep the one that is meant.`, [CY]);
  });

  it('row 12: the owner is nobody who can be started here', () => {
    const gone: Change = { source: { people: PEOPLE.filter((one) => one.id !== CY) } };
    fails(shop(), '“tm-cy” is not a teammate you can start.', ['t-api-review', 't-store-review'], gone);
    /* By the node that owns it, not by one that says something else beside the same id. */
    const plan = shop();
    fails({ ...plan, nodes: [{ id: 'd-cy', ref: CY, spec: { kind: 'doc', title: 'About Cy' } }, ...plan.nodes] }, '“tm-cy” is not a teammate you can start.', ['t-api-review', 't-store-review'], gone);
  });

  it('row 13: an agent does not merge or deploy', () => {
    for (const step of ['merge', 'deploy']) {
      fails(besides('t-live', 'Go live', { step }), '“Go live” merges or deploys, so a person does it.', ['t-live']);
      expect(owners(ownedBy(besides('t-live', 'Go live', { step }), 't-live', 'p-olive'))).toEqual({ state: 'pass', detail: '4 tasks for 3 teammates and 1 person. 1 task changes files.', keys: [] });
    }
  });

  it('row 14: tasks that wait for each other', () => {
    const also = (plan: Graph, ...edges: Graph['edges']) => ({ ...plan, edges: [...plan.edges, ...edges] });
    fails(also(shop(), edge('t-store', 'depends_on', 't-api')), '“Orders API” and “Order store” wait for each other, so none can start.', ['t-api', 't-store']);
    /* A build that waits for its own test. */
    fails(also(shop(), edge('t-api', 'depends_on', 't-api-test')), '“Orders API” and “Test Orders API” wait for each other, so none can start.', ['t-api', 't-api-test']);
    /* The API waits until the store has landed, so until it is tested. */
    fails(also(shop(), edge('t-store-test', 'depends_on', 't-api')), '“Orders API” and “Test Order store” wait for each other, so none can start.', ['t-api', 't-store-test']);
  });

  it('row 15: a build that does not say what it may change', () => {
    fails(reworded(shop(), 't-api', { files: undefined }), 'Say what “Orders API” may change.', ['t-api']);
    /* Nor in words that nobody can read, whatever its step. */
    fails(reworded(shop(), 't-api', { files: [{ path: 'src/' }] }), 'Say what “Orders API” may change.', ['t-api']);
    fails(besides('t-host', 'The host', { step: 'infra', files: { path: 'deploy/' } }), 'Say what “The host” may change.', ['t-host']);
    /* Nothing is an answer, and only a build has to give one. */
    expect(owners(besides('t-words', 'Words', { step: 'build', files: [] })).state).toBe('pass');
    expect(owners(besides('t-words', 'Words', { step: 'plan' })).state).toBe('pass');
  });

  it('row 16: a build without a test, or without a review', () => {
    fails(without(shop(), 't-api-test'), '“Orders API” has no test.', ['t-api']);
    fails(without(shop(), 't-api-review'), '“Orders API” has no review.', ['t-api']);
    fails(without(shop(), 't-api-test', 't-api-review'), '“Orders API” has no test. “Orders API” has no review.', ['t-api']);
    /* Whatever changes files is a build, in any step. */
    fails(besides('t-host', 'The host', { step: 'infra', files: ['deploy/'] }), '“The host” has no test. “The host” has no review.', ['t-host']);
  });

  it('row 17: the one who builds it also judges it', () => {
    fails(ownedBy(shop(), 't-api-test', 'tm-ada'), 'The one who builds “Orders API” also judges it.', ['t-api', 't-api-test']);
    const same = ownedBy(shop(), 't-api-review', 'tm-ada-2');
    fails({ ...same, nodes: [...same.nodes, { id: 'tm-ada-2', ref: ADA }] }, 'The one who builds “Orders API” also judges it.', ['t-api', 't-api-review']);
    /* Nobody is not the same one. */
    fails(ownedBy(ownedBy(shop(), 't-api'), 't-api-test'), '“Orders API” has no owner. “Test Orders API” has no owner.', ['t-api', 't-api-test']);
  });

  it('row 18: a judge of nothing, or one that changes files', () => {
    for (const of of ['t-gone', 't-store-test', 't-more', 7]) fails(besides('t-more', 'More tests', { step: 'test', of }), '“More tests” judges nothing that is built here.', ['t-more']);
    fails(reworded(shop(), 't-api-test', { files: ['test/'] }), '“Test Orders API” judges, so it changes no files.', ['t-api-test']);
    /* Only a test or a review judges. Anything else beside a build would be waited for before that build is merged. */
    for (const step of ['deploy', 'build', 'Plan']) {
      const live = besides('t-live', 'Go live', { step, files: [], of: 't-store' });
      fails(ownedBy(live, 't-live', 'p-olive'), '“Go live” says what it judges, and only a test or a review judges. Take its “of” away.', ['t-live']);
      expect(readRunPlan(live).tasks.find((one) => one.key === 't-live')!.of).toBeNull();
    }
    fails(reworded(shop(), 't-api', { of: 't-store' }), '“Orders API” says what it judges, and only a test or a review judges. Take its “of” away.', ['t-api']);
  });

  it('row 19: an effort the model does not take', () => {
    fails(reworded(shop(), 't-api', { model: 'claude-opus-5-6[1m]', effort: 'ultra' }), 'Claude Opus 5.6 (1M) does not take the effort ultra. It takes low, medium, high, xhigh or max.', ['t-api']);
    /* The teammate's own model, where the plan names none. */
    fails(reworded(reworded(shop(), 't-api-review', { effort: 'ultra' }), 't-store-review', { effort: 'ultra' }), 'OpenAI GPT 6.3 Astra does not take the effort ultra. It takes low, medium, high, xhigh or max.', ['t-api-review', 't-store-review']);
    fails(reworded(shop(), 't-api', { model: 'grok-4.20-0309-reasoning', effort: 'high' }), 'Grok 4.20 Reasoning does not take the effort high. Its effort cannot be set.', ['t-api']);
    /* A model that tm8 does not know can be real. */
    for (const more of [{ effort: 'max' }, { model: 'claude-opus-9', effort: 'ultra' }]) expect(owners(reworded(shop(), 't-api', more)).state).toBe('pass');
  });

  it('no approved word gets lost: what a run cannot read is said', () => {
    const twice = shop();
    fails({ ...twice, nodes: [...twice.nodes, { id: 'tm-ada', ref: BO }] }, '“tm-ada” has the id tm-ada, which another node has already.', ['tm-ada']);
    fails({ ...twice, nodes: [...twice.nodes, { id: 't-api', spec: { kind: 'doc', title: 'Another API' } }] }, '“Another API” has the id t-api, which another node has already.', ['t-api']);
    const beside = (spec: Record<string, unknown>) => planOf(part('t-api', 'Orders API'), { nodes: [{ id: 'x', spec }], edges: [edge('t-api', 'depends_on', 'x')] });
    fails(beside({ kind: 'milestone', title: 'Beta' }), '“Beta” is written as “milestone”, and stands where only a task can stand.', ['x']);
    fails(beside({ title: 'Beta' }), '“Beta” does not say what it is. Write its kind.', ['x']);
    const loose = planOf(part('t-api', 'Orders API'), { nodes: [{ id: 'x', spec: { title: 'Load test' } }], edges: [] });
    fails(loose, '“Load test” does not say what it is. Write its kind.', ['x']);
    fails(reworded(shop(), 't-api', { effort: 'extreme' }), 'There is no effort “extreme”. It is low, medium, high, xhigh, max or ultra.', ['t-api']);
    fails(reworded(shop(), 't-api', { effort: ['max'] }), 'There is no effort “["max"]”. It is low, medium, high, xhigh, max or ultra.', ['t-api']);
  });

  it('no arrow gets lost: one that leads nowhere is said, at either end and with any word', () => {
    const drawn = (...edges: Graph['edges']) => planOf(part('t-api', 'Orders API'), { nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Calls' } }], edges });
    for (const type of ['depends_on', 'blocks', 'consumes', 'produces', 'relates_to', 'remembers', 'then']) {
      for (const [from, to] of [['t-api', 't-gone'], ['t-gone', 't-api']] as const) {
        const { state, detail, keys } = owners(drawn(edge(from, type, to)));
        expect([state, keys], type).toEqual(['fail', ['t-api']]);
        expect(detail, type).toMatch(/^The arrow between “(Orders API” and “t-gone|t-gone” and “Orders API)” leads nowhere: “t-gone” is not in the plan\.$/);
      }
    }
    /* Nobody makes what it uses, though the plan says so. */
    fails(drawn(edge('t-gone', 'produces', 'd-1'), edge('t-api', 'consumes', 'd-1')), 'The arrow between “t-gone” and “Calls” leads nowhere: “t-gone” is not in the plan.', ['d-1']);
    fails(drawn(edge('t-gone', 'depends_on', 't-away')), 'The arrow between “t-gone” and “t-away” leads nowhere: “t-gone” and “t-away” are not in the plan.', []);
    for (const one of [{ src: 't-api', type: 'depends_on' }, { dst: 't-api' }, { src: 't-api', dst: 7 }]) fails(drawn(one), 'An arrow of “Orders API” has only one end.', ['t-api']);
    fails(drawn({ type: 'depends_on' }), 'An arrow has no ends.', []);
  });

  it('no arrow gets lost: one between things of the plan has a word that a run knows', () => {
    const drawn = (type: string | undefined, to: string) => owners(planOf(part('t-api', 'Orders API'), part('t-app', 'App'), {
      nodes: [{ id: 'd-1', spec: { kind: 'doc', title: 'Calls' } }, { id: 'd-2', spec: { kind: 'doc', title: 'Words' } }, { id: 'd-old', ref: BO }], edges: [{ src: to === 'd-2' ? 'd-1' : 't-app', dst: to, type }] }));
    const write = 'Write depends_on, produces, consumes or relates_to.';
    expect(drawn('then', 't-api')).toEqual({ state: 'fail', detail: `The arrow between “App” and “Orders API” says “then”, and a run does not know that word. ${write}`, keys: ['t-app', 't-api'] });
    for (const none of [undefined, '', ' ']) expect(drawn(none, 't-api').detail).toBe(`The arrow between “App” and “Orders API” has no word. ${write}`);
    /* A page that the plan makes stands between who makes it and who uses it. */
    expect(drawn('Drafts', 'd-1').detail).toBe(`The arrow between “App” and “Calls” says “drafts”, and a run does not know that word. ${write}`);
    /* What exists already is no order, and its agent reads the word. Between two pages there is no task. */
    for (const to of ['d-old', 'd-2']) expect(drawn('implements', to).state, to).toBe('pass');
  });

  it('says all that is wrong, so the plan is repaired in one go', () => {
    fails(reworded(ownedBy(without(shop(), 't-api-test'), 't-store'), 't-store', { step: 'Discover' }),
      '“Orders API” has no test. “Order store” is in none of the ten steps. “Order store” has no owner.', ['t-api', 't-store']);
  });

  it('more than a hundred tasks', () => {
    const plan = planOf(...Array.from({ length: 34 }, (_, at) => part(`t-${at}`, `Part ${at}`)));
    fails(plan, 'A run takes 100 tasks at most, and this plan has 102.', []);
    expect(states({ plan })).toEqual(['pass', 'fail', 'not-yet', 'not-yet', 'pass']);
  });
});

describe('check 3: files', () => {
  const files = (plan: Graph) => check('files', { plan });

  it('row 20: two builds share files, and neither needs the other', () => {
    const shared = (needs: string[], before: string[] = []) => planOf(part('t-a', 'List', before, { files: ['src/shop/'] }), part('t-b', 'Basket', needs, { files: ['src/shop/basket.ts'] }), part('t-c', 'Mail', [], { files: ['src/mail/'] }));
    expect(files(shared([]))).toEqual({ state: 'pass', detail: '“List” and “Basket” change the same files, so they run one after the other.', keys: ['t-a', 't-b'] });
    /* Also where the plan has them in order already, however far apart. */
    const order = { state: 'pass', detail: 'Those that share files run one after the other, in the order of the plan.', keys: [] };
    expect(files(shared(['t-a']))).toEqual(order);
    expect(files(shared([], ['t-b']))).toEqual(order);
    expect(files(shared(['t-a-test']))).toEqual(order);
    /* Only the test of the list waits for the basket, and that is an order too. */
    const plan = shared([]);
    expect(files({ ...plan, edges: [...plan.edges, edge('t-a-test', 'depends_on', 't-b')] })).toEqual(order);
    const three = planOf(...['a', 'b', 'c'].map((id) => part(`t-${id}`, id.toUpperCase(), [], { files: ['src/'] })));
    expect(files(three)).toEqual({ state: 'pass', detail: '“A” changes the same files as “B” and “C”, so it does not run beside them. “B” and “C” change the same files, so they run one after the other.', keys: ['t-a', 't-b', 't-c'] });
  });

  it('a task that can never start is refused by its name, also one that only waits for such a one', () => {
    const ring = planOf(part('t-a', 'A'), { nodes: [task('t-b', 'B'), task('t-c', 'C'), task('t-d', 'D')], edges: [edge('t-b', 'depends_on', 't-c'), edge('t-c', 'depends_on', 't-b'), edge('t-d', 'depends_on', 't-c')] });
    expect(files(ring)).toEqual({ state: 'fail', detail: '“B”, “C” and “D” can never start, because something they wait for is never done.', keys: ['t-b', 't-c', 't-d'] });
    expect(files(besides('t-more', 'More tests', { step: 'test', of: 't-gone' }))).toEqual({ state: 'fail', detail: '“More tests” can never start, because something it waits for is never done.', keys: ['t-more'] });
  });

  it('one path that reads as several', () => {
    for (const path of ['src/api, src/app', 'src/{api,app}/', 'src/api;src/app', 'src/api\nsrc/app']) {
      expect(files(reworded(shop(), 't-api', { files: ['docs/', path] })), path).toEqual({ state: 'fail', detail: `“${path}” of “Orders API” reads as more than one path. Write each by itself.`, keys: ['t-api'] });
    }
    expect(states({ plan: reworded(shop(), 't-api', { files: 'src/api, src/app' }) })).toEqual(['pass', 'pass', 'fail', 'pass', 'pass']);
  });
});

describe('check 4: what done means', () => {
  const PHONE = 'It reads well on a phone';
  const lines = (plan: Graph, ...done: unknown[]) => reworded(plan, 't-api', { done });
  const mine = lines(shop(), { says: 'Orders come back', run: 'pnpm test orders' }, { says: PHONE });

  it('row 21: a task that does not say when it is done', () => {
    for (const done of [[], undefined, null]) expect(check('proof', { plan: reworded(shop(), 't-api', { done }) })).toEqual({ state: 'fail', detail: 'Say when “Orders API” is done.', keys: ['t-api'] });
    /* Each check speaks for itself. */
    expect(states({ plan: reworded(shop(), 't-api', { done: [] }) })).toEqual(['pass', 'pass', 'pass', 'fail', 'pass']);
  });

  it('row 22: lines without a command, not all confirmed', () => {
    expect(check('proof', { plan: mine })).toEqual({ state: 'you', detail: `${commands(6)} 1 is yours: “It reads well on a phone”.`, keys: ['t-api'] });
    expect(checkRun(facts({ plan: mine })).yours).toEqual([{ key: 't-api#1', task: 't-api', says: PHONE }]);
    expect(checkRun(facts({ plan: mine })).refused).toBeNull();
    const two = lines(shop(), PHONE, { says: 'It is quick.' });
    expect(check('proof', { plan: two, confirmed: ['t-api#0'] })).toEqual({ state: 'you', detail: `${commands(5)} 2 are yours: “It reads well on a phone” and “It is quick”.`, keys: ['t-api'] });
    expect(check('proof', { plan: planOf({ nodes: [task('t-a', 'A', { done: PHONE })], edges: [edge('t-a', 'assigned_to', 'tm-ada')] }) }).detail).toBe('1 is yours: “It reads well on a phone”.');
  });

  it('row 23: all of them confirmed', () => {
    expect(check('proof', { plan: mine, confirmed: ['t-api#1', 't-gone#0'] })).toEqual({ state: 'pass', detail: `${commands(6)} 1 is yours: “It reads well on a phone”. You check it yourself.`, keys: ['t-api'] });
    expect(check('proof', { plan: lines(shop(), PHONE, 'It is quick'), confirmed: ['t-api#0', 't-api#1'] }).detail).toBe(`${commands(5)} 2 are yours: “It reads well on a phone” and “It is quick”. You check them yourself.`);
  });

  it('a line without words is said, and not left out', () => {
    for (const odd of [{ text: 'Orders come back' }, '', null, 7.5e400]) {
      expect(check('proof', { plan: lines(shop(), { says: PHONE }, odd), confirmed: ['t-api#0'] })).toEqual({ state: 'fail', detail: 'A “done means” line of “Orders API” says nothing.', keys: ['t-api'] });
    }
    /* A command alone says enough. */
    expect(readRunPlan(lines(shop(), { run: 'pnpm test orders' })).tasks[0]!.done).toEqual([{ says: 'pnpm test orders', run: 'pnpm test orders' }]);
  });

  const COMES_BACK = 'Orders come back';
  const wrong = (run: unknown) => check('proof', { plan: lines(shop(), { says: COMES_BACK, run }) });

  it('a command that is no line of text is said, with how to write it. It never becomes a line for the person', () => {
    expect(wrong(['pnpm', 'test', 'orders'])).toEqual({ state: 'fail', detail: 'The command of “Orders come back” is a list. Write it as one text: “pnpm test orders”.', keys: ['t-api'] });
    for (const run of [[], [{}], { cmd: 'pnpm test' }, true]) expect(wrong(run).detail).toBe('The command of “Orders come back” is no text. Write it as one, like “pnpm test”.');
    expect(check('proof', { plan: lines(shop(), { run: ['pnpm', 'test'] }) }).detail).toBe('The command of a “done means” line of “Orders API” is a list. Write it as one text: “pnpm test”.');
    expect(checkRun(facts({ plan: lines(shop(), { says: COMES_BACK, run: ['pnpm', 'test'] }, { says: COMES_BACK, run: '' }) })).yours).toEqual([]);
    /* Not given is not wrong: then the person checks it. */
    for (const run of [undefined, null]) expect(wrong(run).state).toBe('you');
  });

  it('a command that never fails proves nothing', () => {
    const instead = 'Write one that can fail, or none: then a person checks the line.';
    for (const run of ['', '  ']) expect(wrong(run)).toEqual({ state: 'fail', detail: `The command of “Orders come back” is empty. ${instead}`, keys: ['t-api'] });
    for (const run of [
      'true', ':', 'echo done', "echo 'it failed; exit 1'", 'printf ok', 'exit 0', '# by hand', 'pnpm test || true', 'pnpm test ||true', 'pnpm test; echo "$?"', 'pnpm test\nexit 0\n', 'pnpm test && pnpm lint || echo "never mind"',
      'set -e; echo ok', 'pnpm test | echo ok', 'true && echo ok', 'pnpm test ; true # always',
    ]) expect(wrong(run), run).toEqual({ state: 'fail', detail: `“${run.trim()}” never fails, so it proves nothing about “Orders come back”. ${instead}`, keys: ['t-api'] });
    for (const run of [
      'pnpm test', 'pnpm test && echo ok', 'pnpm test || exit 1', 'echo start; pnpm test', 'test -f true', 'set -euo pipefail\npnpm test\necho ok', 'echo ok | grep ok', 'grep "; true" src/list.ts', "grep '|| true' src/list.ts", 'truecolor', 'pnpm test #all', 'pnpm test || pnpm test:again',
      'pnpm test || true && pnpm lint',
    ]) expect(wrong(run).state, run).toBe('pass');
  });
});

describe('check 5: limits, the project and the server', () => {
  const limits = (change: Change) => check('limits', change);
  const fails = (change: Change, detail: string) => expect(limits(change)).toEqual({ state: 'fail', detail, keys: [] });

  it('row 24: more agents than there is room for, or a limit out of its range', () => {
    fails({ limits: { agents: 6, tries: 3, hours: 3 } }, 'This server has room for 4 agents, not 6.');
    fails({ limits: { agents: 2, tries: 3, hours: 3 }, room: 1 }, 'This server has room for 1 agent, not 2.');
    fails({ limits: { agents: 13, tries: 3, hours: 3 }, room: 20 }, 'Agents at once can be 1 to 12, not 13.');
    fails({ limits: { agents: 0, tries: 6, hours: 1.5 } }, 'Agents at once can be 1 to 12, not 0. Tries for each task can be 1 to 5, not 6. Hours for each try can be 1 to 8, not 1.5.');
    expect(limits({ limits: { agents: 1, tries: 1, hours: 1 } }).detail).toBe('1 agent at once, 1 try for each task, 1 hour for each try.');
  });

  it('row 25: no project, one that is not trusted, or one without a repository', () => {
    fails({ projectId: null }, 'Choose the project whose code it changes.');
    fails({ projectId: 'p-gone' }, 'Choose the project whose code it changes.');
    fails({ projectId: 'p-web' }, '“web” is not trusted on this server. Choose the project whose code it changes.');
    fails({ projectId: 'p-notes' }, '“notes” has no repository. Choose the project whose code it changes.');
  });

  it('row 26: a login that is an API key', () => {
    fails({ logins: { anthropic: 'plan', openai: 'api_key' } }, 'It would run on an API key. tm8 cannot keep to a money limit yet, so it does not start.');
    expect(limits({ logins: { anthropic: 'unknown' } }).state).toBe('pass');
  });

  it('row 27: another run of this craft is open', () => {
    fails({ source: { openRun: { id: 'run-1', name: 'Run 1' } } }, 'Run 1 is still going. Resume it or stop it first.');
  });

  it('row 28: runs are off here, or only watched and this one asks to act', () => {
    fails({ server: 'off', mode: 'watch' }, 'Runs are switched off on this server.');
    fails({ server: 'watch' }, 'This server only watches runs for now.');
    for (const server of ['watch', 'act'] as const) expect(limits({ server, mode: 'watch' }).state).toBe('pass');
  });
});
