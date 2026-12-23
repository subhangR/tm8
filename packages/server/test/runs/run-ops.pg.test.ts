/**
 * A run over authenticated HTTP, through the whole facade: from an approved build plan to its story, its tasks and its log.
 * Every refusal is in words that a person can act on.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunCheckViewSchema, RunFactsSchema, RunListSchema, RunLogSchema, type CraftPageVersion, type RunCheckView, type RunFacts } from '@tm8/contract';
import { DEFAULT_MODEL } from '@tm8/execution';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DbSpaceCredentialStore } from '../../src/credentials/space-credential-store.js';
import { CraftHttp, ok, refused, type As } from '../crafts/craft-http.js';
import { RunWorld, linkProject } from '../db/run-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: RunWorld;
let http: CraftHttp;
let dataDir: string;

beforeAll(async () => {
  vi.stubEnv('TM8_RUNS', 'act');
  dataDir = await mkdtemp(join(tmpdir(), 'run-ops-'));
  world = await RunWorld.create('run-ops');
  http = await CraftHttp.listen(world.db, world.space);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await http?.close();
  await world?.destroy();
  await rm(dataDir, { recursive: true, force: true });
});

interface Graph { nodes: Record<string, any>[]; edges: Record<string, unknown>[] }
const PHONE = 'It reads well on a phone';

/** A build with its test and its review by others, and a person who goes live with it. */
function plan(): Graph {
  const task = (id: string, title: string, spec: Record<string, unknown>) => ({ id, spec: { kind: 'task', title, done: [{ says: `${title} is right`, run: `pnpm test ${id}` }], ...spec } });
  const { builder, tester, reviewer } = world.team;
  return {
    nodes: [
      { id: 'tm-builder', ref: builder }, { id: 'tm-tester', ref: tester }, { id: 'tm-reviewer', ref: reviewer }, { id: 'p-olive', ref: world.space.ownerId },
      task('t-store', 'Order store', { hint: 'Every order and its lines', step: 'build', files: ['src/store/'], model: 'claude-opus-5-6', effort: 'max', done: [{ says: 'Orders come back', run: 'pnpm test store' }, { says: PHONE }] }),
      task('t-store-test', 'Test the store', { step: 'test', of: 't-store' }), task('t-store-review', 'Review the store', { step: 'pr', of: 't-store' }),
      task('t-live', 'Go live', { step: 'deploy' }), { id: 'd-schema', spec: { kind: 'doc', title: 'Schema', hint: 'Every table' } },
    ],
    edges: [
      { src: 't-store', dst: 'tm-builder', type: 'assigned_to' }, { src: 't-store-test', dst: 'tm-tester', type: 'assigned_to' }, { src: 't-store-review', dst: 'tm-reviewer', type: 'assigned_to' },
      { src: 'p-olive', dst: 't-live', type: 'works_on' }, { src: 't-live', dst: 't-store', type: 'depends_on' }, { src: 't-store', dst: 'd-schema', type: 'produces' },
    ],
  };
}
const spec = (graph: Graph, id: string) => graph.nodes.find((node) => node.id === id)!.spec;

/** A product with that plan, or a changed one, and as many approvals as asked for. */
async function product(title: string, { approvals = 2, change = () => {} }: { approvals?: number; change?: (graph: Graph) => void } = {}): Promise<{ craft: string; plan: string }> {
  const { craft, pages } = await world.space.readyProduct(title);
  const graph = plan();
  change(graph);
  const page = await world.space.graph('Build plan', graph.nodes, graph.edges);
  await world.space.role(craft, pages['plan']!, null);
  await world.space.role(craft, page, 'plan');
  for (let n = 1; n <= approvals; n += 1) await world.space.approve(craft, n);
  return { craft, plan: page };
}
const checkOf = async (craft: string, query = `projectId=${world.project.id}&mode=act`, as: As = 'person'): Promise<RunCheckView> =>
  RunCheckViewSchema.parse(ok(await http.call('GET', `/v2/crafts/${craft}/run-check?${query}`, undefined, as)));
/** What a person sends who has read the check, confirms all that is theirs and presses Start. */
const press = async (craft: string, over: Record<string, unknown> = {}, as: As = 'person') => {
  const { pages, checks } = await checkOf(craft);
  return http.call('POST', `/v2/crafts/${craft}/runs`, {
    mode: 'act', limits: { agents: 2, tries: 3, hours: 3 }, projectId: world.project.id, confirmed: [...checks.yours.map((line) => line.key), 'unused'], pages, ...over }, as);
};
const olive = { identityId: 'craft-owner', authKind: 'browser' };

describe('the check before a run', () => {
  it('says what is in the way, which tasks could start together, and what Start approves', async () => {
    const { craft } = await product('Checked');
    const check = await checkOf(craft);
    expect(check.checks.checks.map((one) => [one.id, one.state, one.detail])).toEqual([
      ['approvals', 'pass', 'Start approves the build plan and the test plan as you see them.'],
      ['owners', 'pass', '4 tasks for 3 teammates and 1 person. 1 task changes files.'],
      ['files', 'pass', 'None share a file or a folder.'],
      ['proof', 'you', `4 by a command. tm8 does not run commands itself yet: it goes by what the agents report. 1 is yours: “${PHONE}”.`],
      ['limits', 'pass', '4 agents at once, 3 tries for each task, 3 hours for each try.'],
    ]);
    expect(check.checks.yours).toEqual([{ key: 't-store#1', task: 't-store', says: PHONE }]);
    expect(check.tasks.map((task) => [task.key, task.owner, task.needs, task.of])).toEqual([
      ['t-live', world.space.ownerId, ['t-store'], null], ['t-store', world.team.builder, [], null],
      ['t-store-review', world.team.reviewer, [], 't-store'], ['t-store-test', world.team.tester, [], 't-store'],
    ]);
    expect(check.groups).toEqual([{ n: 1, starts: ['t-store'], waits: [] }, { n: 2, starts: ['t-store-review', 't-store-test'], waits: [] }, { n: 3, starts: ['t-live'], waits: [] }]);
    expect(check).toMatchObject({ never: [], room: 4, server: 'act', pages: await world.space.covered(craft, 3), approves: true });
    /* Who starts, and on which model where the plan names none. */
    expect(check.owners).toEqual([
      { id: world.team.builder, name: 'Builder', model: 'claude-opus-5-6' }, { id: world.team.reviewer, name: 'Reviewer', model: 'claude-opus-5-6' }, { id: world.team.tester, name: 'Tester', model: 'claude-opus-5-6' },
      { id: world.space.ownerId, name: 'Olive', model: null },
    ]);
  });

  it('names a teammate’s usual model as a launch would, and the tasks that can never start', async () => {
    await world.db.query('update public.team_members set model = null where entity_id = $1', [world.team.tester]);
    const { craft } = await product('Round and round', { change: (graph) => { graph.edges.push({ src: 't-store', dst: 't-live', type: 'depends_on' }); } });
    const check = await checkOf(craft);
    await world.db.query(`update public.team_members set model = 'claude-opus-5-6' where entity_id = $1`, [world.team.tester]);
    expect(check.owners.find((one) => one.id === world.team.tester)!.model).toBe(DEFAULT_MODEL);
    expect([check.groups, check.never, check.checks.refused!.check]).toEqual([[], ['t-live', 't-store', 't-store-review', 't-store-test'], 'owners']);
  });

  it('is there for the agent that writes the plan, before anybody chose a project', async () => {
    const { craft } = await product('By its agent', { approvals: 0, change: (graph) => { delete spec(graph, 't-store').files; } });
    const { checks, groups, tasks } = await checkOf(craft, 'agents=1', 'agent');
    expect(checks.checks.map((one) => one.state)).toEqual(['fail', 'fail', 'pass', 'you', 'fail']);
    expect(checks.checks[1]!.detail).toBe('Say what “Order store” may change.');
    expect([tasks.length, groups[1]]).toEqual([4, { n: 2, starts: ['t-store-review'], waits: ['t-store-test'] }]);
    refused(await http.call('GET', `/v2/crafts/${craft}/run-check?mode=now`), 400, 'invalid_input');
  });

  it('nothing is written yet, and a craft that is no product or is not there', async () => {
    const empty = await world.space.product('Nothing written');
    const check = await checkOf(empty);
    expect([check.checks.checks.map((one) => one.state), check.tasks, check.owners, check.groups, check.pages]).toEqual([['fail', 'not-yet', 'not-yet', 'not-yet', 'pass'], [], [], [], null]);
    expect((await checkOf(await world.space.blank('Notes'))).checks.refused).toEqual({ check: 'approvals', says: 'Only a product is built by a run.' });
    refused(await http.call('GET', '/v2/crafts/01a00000-0000-7000-8000-000000000001/run-check'), 404, 'not_found');
  });
});

describe('a start', () => {
  it('gives approval 3 and makes the story, the tasks and the run, all of the approved text', async () => {
    const { craft } = await product('Started');
    const run = RunFactsSchema.parse(ok(await press(craft, { baseRef: 'main' })));
    expect(run.run).toMatchObject({
      name: 'Run 1', craftId: craft, mode: 'act', state: 'running', limits: { agents: 2, tries: 3, hours: 3 }, projectId: world.project.id, baseRef: 'main',
      person: { id: world.space.ownerId, name: 'Olive' }, yours: [{ task: 't-store', says: PHONE }],
    });
    expect(run.approvals.map((one) => one.state)).toEqual(['approved', 'approved', 'approved']);
    expect(run.tasks.map((task) => [task.plan.key, task.ownerKind, task.status])).toEqual([
      ['t-live', 'member', 'open'], ['t-store', 'team_member', 'open'], ['t-store-review', 'team_member', 'open'], ['t-store-test', 'team_member', 'open']]);

    const [store, live] = [run.tasks[1]!, run.tasks[0]!];
    const [made] = await world.db.query<{ title: string; description: string; acceptance_criteria: unknown }>('select title, description, acceptance_criteria from public.tasks where entity_id = $1', [store.taskId]);
    expect(made).toMatchObject({ title: 'Order store', acceptance_criteria: [{ id: 'c1', text: 'Orders come back: `pnpm test store`', done: false }] });
    for (const words of ['Every order and its lines', 'Makes the doc “Schema”. Every table.', '- `src/store/`', `tm8 entity context ${craft}`, `A person checks at the end: “${PHONE}”.`]) expect(made!.description).toContain(words);
    const [mine] = await world.db.query<{ description: string }>('select description from public.tasks where entity_id = $1', [live.taskId]);
    expect(mine!.description).toContain('When it is done, complete the task.');

    /* Its agents read it too. */
    expect(RunFactsSchema.parse(ok(await http.call('GET', `/v2/runs/${run.run.id}`, undefined, 'agent')))).toEqual(run);
    expect(RunListSchema.parse(ok(await http.call('GET', `/v2/crafts/${craft}/runs`, undefined, 'agent')))).toEqual([
      { id: run.run.id, name: 'Run 1', number: 1, mode: 'act', state: 'running', stateAt: run.run.stateAt, tasks: 4, done: 0 }]);
    const log = RunLogSchema.parse(ok(await http.call('GET', `/v2/runs/${run.run.id}/log?limit=5`)));
    expect(log).toMatchObject([{ what: 'started', by: { id: world.space.ownerId, name: 'Olive' }, acted: true, runTaskId: null }]);
    expect(RunLogSchema.parse(ok(await http.call('GET', `/v2/runs/${run.run.id}/log?before=${log[0]!.id}`)))).toEqual([]);
  });

  it('that arrives twice, because its answer was lost, makes one run and is answered with it', async () => {
    const { craft } = await product('Pressed twice');
    const clientMutationId = randomUUID();
    const run = ok(await press(craft, { clientMutationId }));
    expect(ok(await press(craft, { clientMutationId }))).toEqual(run);
    expect(ok(await http.call('GET', `/v2/crafts/${craft}/runs`))).toHaveLength(1);
  });

  it('is a person’s: no agent, and no tool that a person runs', async () => {
    const { craft } = await product('Not by an agent');
    expect(refused(await press(craft, {}, 'agent'), 403, 'forbidden').message).toBe('only a person starts a run, not an agent');
    refused(await press(craft, {}, 'tool'), 403, 'forbidden');
    expect(ok(await http.call('GET', `/v2/crafts/${craft}/runs`))).toEqual([]);
  });

  it('runs the approved words, whatever a node is linked to and however the plan was changed since', async () => {
    const { craft, plan: page } = await product('Approved words', { approvals: 3 });
    const elsewhere = ok(await http.call('POST', '/v2/entities', { spaceId: world.space.spaceId, kind: 'task', title: 'Something else' })).entity.id as string;
    const linked = plan();
    for (const node of linked.nodes) if (node.spec) node.ref = elsewhere;
    const approved = await world.space.covered(craft, 3);
    await world.space.redraw(page, linked);
    /* The approval stands: a link is not what was approved, and it is not read. */
    expect(await checkOf(craft)).toMatchObject({ pages: approved, approves: false });
    const run = RunFactsSchema.parse(ok(await press(craft)));
    expect(run.tasks.map((task) => task.plan.title)).toEqual(['Go live', 'Order store', 'Review the store', 'Test the store']);
    expect(run.tasks.map((task) => task.taskId)).not.toContain(elsewhere);
  });

  it('is refused when a page moved after the person read it, also when somebody approved it since', async () => {
    const words = { message: 'A page changed after you read it. Look at it again, then start.', details: { reason: 'page_changed' } };
    const changed = plan();
    spec(changed, 't-store').hint = 'Only the orders';
    for (const { craft, plan: page } of [await product('Read before'), await product('Stood before', { approvals: 3 })]) {
      const seen = (await checkOf(craft)).pages as CraftPageVersion[];
      await world.space.redraw(page, changed);
      expect(refused(await press(craft, { pages: seen }), 409, 'conflict')).toMatchObject(words);
      await world.space.approve(craft, 3, { by: world.space.other });
      expect(refused(await press(craft, { pages: seen }), 409, 'conflict')).toMatchObject(words);
      expect(RunFactsSchema.parse(ok(await press(craft))).tasks.find((task) => task.plan.key === 't-store')!.plan.hint).toBe('Only the orders');
    }
  });

  it('makes nothing when the plan moves in the middle of a press, between its reading and the door', async () => {
    const changed = plan();
    spec(changed, 't-store').title = 'Something nobody read';
    const answer = http.db.rpc.bind(http.db);
    /* This press gives approval 3, or it stands and somebody gives it for other words at that moment. */
    for (const approvals of [2, 3]) {
      const { craft, plan: page } = await product(`Moves meanwhile, ${approvals}`, { approvals });
      const moved = vi.spyOn(http.db, 'rpc').mockImplementation(async (claims, fn, args) => {
        if (fn === 'start_run') {
          await world.space.redraw(page, changed);
          if (approvals === 3) await world.space.approve(craft, 3, { by: world.space.other });
        }
        return answer(claims, fn, args);
      });
      const before = await world.db.query('select entity_id from public.tasks');
      try {
        expect(refused(await press(craft), 409, 'conflict').details).toMatchObject({ reason: 'page_changed' });
      } finally {
        moved.mockRestore();
      }
      expect(ok(await http.call('GET', `/v2/crafts/${craft}/runs`))).toEqual([]);
      expect(await world.db.query('select entity_id from public.tasks')).toEqual(before);
    }
  });
});

describe('a start is refused in words', () => {
  const says = async (craft: string, over: Record<string, unknown> = {}) => {
    const { message, details } = refused(await press(craft, over), 409, 'conflict');
    return [message, details!.reason, details!.check];
  };

  it('for each of the five checks', async () => {
    const early = await product('Too early', { approvals: 1 });
    expect(await says(early.craft)).toEqual(['Approve the full design. Only a person can approve.', 'check', 'approvals']);
    const nobody = await product('Nobody', { change: (graph) => { graph.edges = graph.edges.filter((one) => one.src !== 't-store'); } });
    expect(await says(nobody.craft)).toEqual(['“Order store” has no owner.', 'check', 'owners']);
    const silent = await product('Never done', { change: (graph) => { spec(graph, 't-live').done = []; } });
    expect(await says(silent.craft)).toEqual(['Say when “Go live” is done.', 'check', 'proof']);
    const fine = await product('Fine');
    expect(await says(fine.craft, { confirmed: [] })).toEqual([`Confirm first that you check this yourself: “${PHONE}”.`, 'check', 'proof']);
    expect(await says(fine.craft, { limits: { agents: 9, tries: 3, hours: 3 } })).toEqual(['This server has room for 4 agents, not 9.', 'check', 'limits']);
    /* What stands in the way comes before what is left to confirm. */
    expect(await says(fine.craft, { limits: { agents: 9, tries: 3, hours: 3 }, confirmed: [] })).toEqual(['This server has room for 4 agents, not 9.', 'check', 'limits']);
    const other = await linkProject(world.db, world.space.spaceId, 'Notes', { repo: null });
    expect(await says(fine.craft, { projectId: other.id })).toEqual(['“Notes” has no repository. Choose the project whose code it changes.', 'check', 'limits']);
    expect(ok(await http.call('GET', `/v2/crafts/${fine.craft}/runs`))).toEqual([]);

    /* All that is left to confirm is said at once. */
    const more = await product('More words', { change: (graph) => { spec(graph, 't-store').budget = 'Small'; } });
    const words = 'Confirm first that you know what no agent gets to read in the build plan: “Order store” also says: budget “Small”.';
    expect(await says(more.craft, { confirmed: ['t-store#1'] })).toEqual([words, 'check', 'approvals']);
    expect(await says(more.craft, { confirmed: [] })).toEqual([`${words} Confirm first that you check this yourself: “${PHONE}”.`, 'check', 'approvals']);
    ok(await press(more.craft));

    /* The check tells of an open run beforehand. On a press the database looks, and names the run. */
    const { id } = ok(await press(fine.craft)).run;
    expect((await checkOf(fine.craft)).checks.refused).toEqual({ check: 'limits', says: 'Run 1 is still going. Resume it or stop it first.' });
    expect(refused(await press(fine.craft), 409, 'conflict')).toMatchObject({
      message: 'run 1 of this craft is still going: resume it or stop it first', details: { reason: 'already_running', runId: id } });
  });

  it('when it would run on an API key', async () => {
    const KEY = 'It would run on an API key. tm8 cannot keep to a money limit yet, so it does not start.';
    const limit = async (craft: string) => (await checkOf(craft)).checks.checks[4]!;
    /* A model that runs on nothing but a member's own key. */
    const kimi = await product('On a key', { change: (graph) => { Object.assign(spec(graph, 't-store'), { model: 'kimi-k3', effort: 'high' }); } });
    expect(await limit(kimi.craft)).toMatchObject({ state: 'fail', detail: KEY });
    /* A person's own task runs on nothing. */
    const byHand = await product('By hand', { change: (graph) => { spec(graph, 't-live').model = 'kimi-k3'; } });
    expect((await limit(byHand.craft)).state).toBe('pass');

    const store = new DbSpaceCredentialStore({ db: http.db, dataDir });
    const { spaceId } = world.space;
    const { id } = await store.create(olive, { spaceId, provider: 'anthropic', shape: 'api_key', label: 'Shared key', secret: 'sk-ant-not-a-real-key-0000', spaceOwned: true });
    await store.setDefault(olive, id);
    const { craft } = await product('On the key of the Space');
    expect(await limit(craft)).toMatchObject({ state: 'fail', detail: KEY });
    expect((await says(craft))[0]).toBe(KEY);
    /* Their own login comes before the Space's key, unless the Space does not let it. */
    await world.db.query(`insert into public.account_agent_credentials(account_id, provider) select id, 'anthropic' from public.accounts where identity_id = 'craft-owner'`);
    expect((await limit(craft)).state).toBe('pass');
    await store.setSpacePolicy(olive, spaceId, 'anthropic', ['space']);
    expect((await limit(craft)).state).toBe('fail');
    await store.setSpacePolicy(olive, spaceId, 'anthropic', null);
    expect((await limit(craft)).state).toBe('pass');
    /* What they chose for themselves in this Space comes first of all. */
    const own = await store.create(olive, { spaceId, provider: 'anthropic', shape: 'api_key', label: 'My key', secret: 'sk-ant-not-a-real-key-1111', visibility: 'private' });
    await store.setMyDefault(olive, own.id);
    expect((await limit(craft)).state).toBe('fail');
    for (const one of [own.id, id]) await store.revoke(olive, one);
    expect((await limit(craft)).state).toBe('pass');
  });

  it('when this server only watches, or runs nothing at all', async () => {
    const { craft } = await product('Only watched');
    try {
      vi.stubEnv('TM8_RUNS', 'watch');
      await http.restart();
      expect(await says(craft)).toEqual(['This server only watches runs for now.', 'check', 'limits']);
      /* Who does not say how, asks to watch. */
      const check = await checkOf(craft, `projectId=${world.project.id}`);
      expect([check.server, check.checks.refused]).toEqual(['watch', null]);
      expect(RunFactsSchema.parse(ok(await press(craft, { mode: 'watch' }))).run).toMatchObject({ mode: 'watch', state: 'running' });
      vi.stubEnv('TM8_RUNS', '');
      await http.restart();
      const off = await product('Switched off');
      expect(await says(off.craft, { mode: 'watch' })).toEqual(['Runs are switched off on this server.', 'check', 'limits']);
    } finally {
      vi.stubEnv('TM8_RUNS', 'act');
      await http.restart();
    }
  });
});

describe('what a person does to a run', () => {
  const started = async (title: string, over: Record<string, unknown> = {}) => {
    const made = await product(title);
    const run = RunFactsSchema.parse(ok(await press(made.craft, over)));
    return { ...made, run, id: run.run.id };
  };
  const state = (id: string, body: Record<string, unknown>, as: As = 'person') => http.call('POST', `/v2/runs/${id}/state`, body, as);
  const stands = async (id: string, body: Record<string, unknown>): Promise<RunFacts> => RunFactsSchema.parse(ok(await state(id, body)));
  const limit = (id: string, over: Record<string, number>, as: As = 'person') => http.call('PATCH', `/v2/runs/${id}/limits`, { limits: { agents: 2, tries: 3, hours: 3, ...over } }, as);
  const again = (id: string, key: string, body: Record<string, unknown> = {}, as: As = 'person') => http.call('POST', `/v2/runs/${id}/tasks/${key}/again`, body, as);
  const live = (run: RunFacts) => Object.fromEntries(run.tasks.filter((task) => !task.dropped).map((task) => [task.plan.key, task]));

  it('pause, stop and resume are answered with the run as it is then, and stand in its log', async () => {
    const { plan: page, id } = await started('Held and let go');
    refused(await state(id, { state: 'paused', mode: 'act' }), 400, 'invalid_input'); // only going on has a mode
    expect((await stands(id, { state: 'paused' })).run).toMatchObject({ state: 'paused', stateBy: world.space.ownerId });
    /* With the plan it has, nothing is read or confirmed again, also when somebody moved its nodes on the page. An answer that got lost is given again. */
    await world.space.redraw(page, { layout: { 't-store': { x: 10, y: 20 } } });
    const clientMutationId = randomUUID();
    const going = await stands(id, { state: 'running', clientMutationId });
    expect(going.run).toMatchObject({ state: 'running', mode: 'act', yours: [{ task: 't-store', says: PHONE }] });
    expect(await stands(id, { state: 'running', clientMutationId })).toEqual(going);
    expect((await stands(id, { state: 'stopped' })).run.state).toBe('stopped');
    expect((await stands(id, { state: 'running' })).run.state).toBe('running');
    expect(RunLogSchema.parse(ok(await http.call('GET', `/v2/runs/${id}/log`))).map((line) => line.what)).toEqual(['resumed', 'stopped', 'resumed', 'paused', 'started']);
  });

  it('is a person’s: no agent, and no tool that a person runs', async () => {
    const { id } = await started('Not theirs');
    for (const as of ['agent', 'tool'] as const) {
      for (const to of ['paused', 'running', 'stopped', 'finished']) refused(await state(id, { state: to }, as), 403, 'forbidden');
      refused(await limit(id, {}, as), 403, 'forbidden');
      refused(await again(id, 't-store', {}, as), 403, 'forbidden');
    }
    expect(ok(await http.call('GET', `/v2/runs/${id}`)).run).toMatchObject({ state: 'running', limits: { agents: 2, tries: 3, hours: 3 } });
  });

  it('goes on with a plan in other words once the person has read and confirmed it. What did not change stays', async () => {
    const { craft, plan: page, run, id } = await started('Other words');
    const changed = plan();
    const refusal = async (body: Record<string, unknown>) => refused(await state(id, { state: 'running', ...body }), 409, 'conflict');
    /* First this press gives approval 3 again. Then somebody else has given it already. */
    for (const [title, approved] of [['Go live on Monday', false], ['Go live on Friday', true]] as const) {
      const before = RunFactsSchema.parse(ok(await http.call('GET', `/v2/runs/${id}`)));
      spec(changed, 't-live').title = title;
      await world.space.redraw(page, changed);
      if (approved) await world.space.approve(craft, 3, { by: world.space.other });
      expect((await refusal({})).message).toBe(`Confirm first that you check this yourself: “${PHONE}”.`);
      expect((await refusal({ confirmed: ['t-store#1'] })).details).toMatchObject({ reason: 'page_changed' });
      const { pages } = await checkOf(craft);
      const next = await stands(id, { state: 'running', confirmed: ['t-store#1'], pages });
      expect(live(next)['t-live']!.plan.title).toBe(title);
      expect(live(next)['t-live']!.taskId).not.toBe(live(before)['t-live']!.taskId);
      expect(live(next)['t-store']!.taskId).toBe(live(run)['t-store']!.taskId);
      expect(next.newPlan).toBe(false);
    }
    /* Somebody approves other words in the middle of a press: nobody read them. */
    const answer = http.db.rpc.bind(http.db);
    const moved = vi.spyOn(http.db, 'rpc').mockImplementation(async (claims, fn, args) => {
      if (fn === 'read_run_start') {
        spec(changed, 't-live').title = 'Go live at once';
        await world.space.redraw(page, changed);
        await world.space.approve(craft, 3, { by: world.space.other });
      }
      return answer(claims, fn, args);
    });
    try {
      expect((await refusal({})).details).toMatchObject({ reason: 'page_changed' });
    } finally {
      moved.mockRestore();
    }
  });

  it('goes from watching to acting, as far as this server does', async () => {
    const { id } = await started('Watched first', { mode: 'watch' });
    try {
      vi.stubEnv('TM8_RUNS', 'watch');
      await http.restart();
      expect(refused(await state(id, { state: 'running', mode: 'act' }), 409, 'conflict')).toMatchObject({ message: 'This server only watches runs for now.', details: { check: 'limits' } });
    } finally {
      vi.stubEnv('TM8_RUNS', 'act');
      await http.restart();
    }
    expect((await stands(id, { state: 'running', mode: 'act' })).run.mode).toBe('act');
  });

  it('takes other limits, inside what this server has room for', async () => {
    const { id } = await started('Other limits');
    expect(RunFactsSchema.parse(ok(await limit(id, { hours: 5 }))).run.limits).toEqual({ agents: 2, tries: 3, hours: 5 });
    expect(refused(await limit(id, { agents: 9 }), 409, 'conflict')).toMatchObject({ message: 'This server has room for 4 agents, not 9.', details: { reason: 'check', check: 'limits' } });
    expect(refused(await limit(id, { tries: 0, hours: 9 }), 409, 'conflict').message).toBe('Tries for each task can be 1 to 5, not 0. Hours for each try can be 1 to 8, not 9.');
    expect(ok(await http.call('GET', `/v2/runs/${id}`)).run.limits).toEqual({ agents: 2, tries: 3, hours: 5 });
  });

  it('sends one task back for another try, with what the next agent should know', async () => {
    const { run, id } = await started('Sent back');
    expect(refused(await again(id, 't-gone'), 404, 'not_found').message).toBe('the plan of this run has no such task');
    refused(await again(id, 't-store'), 409, 'conflict'); // nobody has tried it yet
    const tried = await world.tried(id, live(run)['t-store']!.id);
    await world.db.query(`update public.run_tries set outcome = 'blocked', ended_at = now() where id = $1`, [tried]);
    expect(live(RunFactsSchema.parse(ok(await again(id, 't-store', { note: 'The list is empty' }))))['t-store']!.again).toMatchObject({ note: 'The list is empty' });
  });

  it('is accepted when every task is done, and not before', async () => {
    const { run, id } = await started('Accepted');
    refused(await state(id, { state: 'finished' }), 409, 'conflict');
    for (const { taskId } of run.tasks) await world.work(taskId, 'done');
    expect((await stands(id, { state: 'finished' })).run.state).toBe('finished');
  });
});
