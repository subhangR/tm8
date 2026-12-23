/**
 * 482 against a real Postgres: a person starts a run of an approved plan. Its story, its tasks and its row are made
 * together or not at all, and everybody in the space reads the same facts of it.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { RunFacts, RunStartSource } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { cmid, refusal, type Caller, type Row, type Sql } from './craft-space.js';
import { NODE, RunWorld, input, linkProject, teammate, type Product } from './run-world.js';
import { REPO_ROOT, psqlPath } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: RunWorld;
beforeAll(async () => { world = await RunWorld.create('runs'); });
afterAll(async () => { await world?.destroy(); }, 30_000);

const ISO = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown as string;
const query = <R extends Row = Row>(sql: string, params: unknown[] = []) => world.db.query<R>(sql, params);
const count = async (table: string) => Number((await query(`select count(*) n from public.${table}`))[0]!.n);
/** How much there is of what a start makes. */
const made = async () => ({ runs: await count('runs'), stories: await count('stories'), tasks: await count('tasks'), answers: await count('craft_approvals') });
/** The tm8 task of a task of the plan, now. */
const taskOf = (facts: RunFacts, key: string) => facts.tasks.find((t) => t.plan.key === key && !t.dropped)!;
/** The plan as the server reads it now, taken over as `continue_run` will do it. */
const replan = (run: string, tasks: Product['tasks']) => world.db.transaction(async (client) => {
  await client.query('set local role tm8_graph_owner');
  await client.query(`select set_config('tm8.identity_id',$1,true), set_config('tm8.auth_kind','browser',true)`, [world.space.owner.identityId]);
  await client.query('select internal.put_run_plan($1,$2,$3)', [run, world.space.ownerId, JSON.stringify(tasks.map(input))]);
});
/** A session that has ended goes on, resumed by somebody. */
const resume = (session: string, by: Caller = world.space.owner) => world.space.as(by, (q) => q('select public.execution_resume($1,500,null,$2,$3)', [session, cmid('resume'), NODE]));
/** Another build plan is written and approved. What its tasks are, `replan` says. */
const approveAnother = async (on: Product) => {
  await world.space.redraw(on.plan, { nodes: [{ id: 'plan', spec: { kind: 'task', title: cmid('Another plan') } }] });
  await world.space.approve(on.craft, 3);
};

describe('482: who starts a run', () => {
  it('no agent, no tool run, no link and nobody of no kind, and then nothing is left behind', async () => {
    const product = await world.product('Not by an agent', world.part('api'));
    const before = await made();
    const { owner, agent, agentId } = world.space;
    const callers: Caller[] = [agent, { ...owner, authKind: 'agent_runtime' }, { ...owner, authKind: 'link' }, { ...owner, authKind: '' },
      { ...owner, authKind: 'cli', workSessionId: agentId }, { identityId: 'nobody', authKind: 'browser' }];
    for (const by of callers) expect((await refusal(world.start(product, { by }))).code, by.authKind).toBe('42501');
    expect(await made()).toEqual(before);
  });

  it('any person of the space, and its agents work for that person', async () => {
    const facts = await world.start(await world.product('By a second member', world.part('api')), { by: world.space.other });
    expect(facts.run).toMatchObject({ person: { id: world.space.otherId, name: 'Oren' }, stateBy: world.space.otherId, state: 'running' });
    const [story] = await query('select created_by, kind from public.entities where id = $1', [facts.run.id]);
    expect(story).toEqual({ created_by: world.space.otherId, kind: 'story' });
  });
});

describe('482: what a start needs', () => {
  it('gives approval 3 in the same press, and the run names that answer', async () => {
    const product = await world.product('In one press', world.part('api'), 2);
    expect((await refusal(world.start(product))).detail).toEqual({ reason: 'approval' });
    const facts = await world.start(product, { pages: await world.space.covered(product.craft, 3) });
    expect(facts.approvals.map((a) => a.state)).toEqual(['approved', 'approved', 'approved']);
    const [row] = await query(
      `select a.approval, a.decided_by, a.decision from public.runs r join public.craft_approvals a on a.id = r.approval_id where r.story_id = $1`, [facts.run.id]);
    expect(row).toEqual({ approval: 3, decided_by: world.space.ownerId, decision: 'approved' });
  });

  it('is refused when a page moved after the person saw it, and no story and no task is left behind', async () => {
    const product = await world.product('Moved meanwhile', world.part('api'), 2);
    const [pages, version] = [await world.space.covered(product.craft, 3), await world.space.version(product.plan)];
    await world.space.redraw(product.plan, { nodes: [{ id: 'other', spec: { kind: 'task', title: 'Something else' } }] });
    const before = await made();
    expect((await refusal(world.start(product, { pages, version }))).detail).toMatchObject({ reason: 'page_changed' });
    // Approved meanwhile by somebody else, and read before that.
    await world.space.approve(product.craft, 3, { by: world.space.other });
    expect((await refusal(world.start(product, { version }))).detail).toEqual({ reason: 'page_changed' });
    expect(await made()).toEqual({ ...before, answers: before.answers + 1 });
  });

  it('all three approvals stand, also the first two', async () => {
    const product = await world.product('Went back', world.part('api'));
    await world.space.askForChanges(product.craft, 1, 'Bigger');
    expect(await refusal(world.start(product))).toMatchObject({ code: 'TCC01', detail: { reason: 'approval' } });
    expect(await refusal(world.start({ ...product, craft: await world.space.blank('Blank') }))).toMatchObject({ code: 'TCC01', detail: { reason: 'approval' } });
    // Given again it is the newest answer, and the run is still made from the one to approval 3.
    await world.space.approve(product.craft, 1);
    const { run } = await world.start(product);
    expect(await query('select a.approval from public.runs r join public.craft_approvals a on a.id = r.approval_id where r.story_id = $1', [run.id])).toEqual([{ approval: 3 }]);
  });

  it('a trusted project of this space, limits in their range, and 1 to 100 tasks with a name each', async () => {
    const product = await world.product('Which code', world.part('api'));
    const untrusted = await linkProject(world.db, world.space.spaceId, 'Untrusted', { trust: 'untrusted' });
    const [{ id: elsewhere }] = (await query(`insert into public.projects(name,working_dir,trust) values('Elsewhere','/srv/elsewhere','trusted') returning id`)) as [{ id: string }];
    const before = await made();
    for (const project of [untrusted.id, elsewhere]) expect((await refusal(world.start(product, { project }))).detail).toEqual({ reason: 'project' });
    for (const limits of [{ agents: 0 }, { agents: 13 }, { tries: 0 }, { tries: 6 }, { hours: 0 }, { hours: 9 }]) expect((await refusal(world.start(product, { limits }))).code).toBe('23514');
    for (const tasks of [[], Array.from({ length: 101 }, (_, i) => world.task(`t${i}`))]) expect(await refusal(world.start(product, { tasks }))).toMatchObject({ code: '22023', message: 'a run has 1 to 100 tasks' });
    expect((await refusal(world.start(product, { tasks: [world.task('api'), world.task('api')] }))).code).toBe('23505');
    // They wait for each other, and one waits for itself.
    for (const tasks of [[world.task('a', { needs: ['b'] }), world.task('b', { needs: ['a'] })], [world.task('a', { needs: ['a'] })]]) expect((await refusal(world.start(product, { tasks }))).code).toBe('23514');
    expect(await made()).toEqual(before);
  });

  it('owners who are there, and nobody else is offered: teammates that are not switched off, and active members', async () => {
    const { space, team } = world;
    const far = await world.another();
    const [off, deleted] = [await teammate(world.db, space.spaceId, space.ownerId, 'Switched off'), await teammate(world.db, space.spaceId, space.ownerId, 'Deleted')];
    await query('update public.team_members set deactivated_at = now() where entity_id = $1', [off]);
    await space.remove(deleted);
    const product = await world.product('Owners', [world.task('api')]);
    const people = async () => (((await space.as(space.owner, (q) => q('select public.read_run_start($1) r', [product.craft])))[0]!.r as RunStartSource).people).map((one) => one.id);
    const start = (owner: string) => world.start(product, { tasks: [world.task('api', { owner })] });

    await query(`update public.members set status = 'left', left_at = now() where entity_id = $1`, [space.otherId]);
    expect((await people()).sort()).toEqual([space.ownerId, space.agentId, ...Object.values(team)].sort());
    const before = await made();
    for (const [name, owner] of Object.entries({ off, deleted, left: space.otherId, 'a member of another space': far.member, 'a teammate of another space': far.mate, 'no person': product.craft })) {
      expect((await refusal(start(owner))).code, name).toBe('22023');
    }
    expect(await made()).toEqual(before);
    await query(`update public.members set status = 'active', left_at = null where entity_id = $1`, [space.otherId]);
    expect((await start(space.otherId)).tasks[0]!.ownerKind).toBe('member');
  });

  it('nothing that is taken back at that moment: an approval, or the craft, also when that is restored', async () => {
    const [withdrawn, deleted] = [await world.product('Withdrawn', [world.task('api')]), await world.product('Deleted meanwhile', [world.task('api')])];
    const before = await made();
    expect(await world.space.together(() => world.space.askForChanges(withdrawn.craft, 3, 'Wait'), () => world.start(withdrawn))).toEqual(['done', 'TCC01 approval']);
    expect(await world.space.together(() => world.space.remove(deleted.craft), () => world.start(deleted))).toEqual(['done', 'P0002']);
    await world.space.restore(deleted.craft);
    expect(await made()).toEqual({ ...before, answers: before.answers + 1 });
  });

  it('not the request to approve, which somebody can put away at that moment', async () => {
    const product = await world.product('Put away', [world.task('api')], 2);
    const pages = await world.space.covered(product.craft, 3);
    // The start answers it, so there is nothing left to put away.
    expect(await world.space.together(() => world.start(product, { pages }), () => world.space.putAway(product.craft))).toEqual(['done', '40001']);
  });

  it('two at once leave one run, and the second names it, whether they also give approval 3 or it stands already', async () => {
    for (const approvals of [2, 3]) {
      const product = await world.product(`Twice, with ${approvals}`, world.part('api'), approvals);
      const pages = approvals === 2 ? await world.space.covered(product.craft, 3) : null;
      const ended = await world.space.together(() => world.start(product, { pages }), () => world.start(product, { pages, by: world.space.other }));
      expect(ended).toEqual(['done', 'TCC01 already_running']);
      const [run, ...more] = await query('select story_id, number from public.runs where craft_id = $1', [product.craft]);
      expect([run!.number, more]).toEqual([1, []]);
      // Also one that is paused is in the way.
      await query(`update public.runs set state = 'paused' where story_id = $1`, [run!.story_id]);
      expect((await refusal(world.start(product))).detail).toEqual({ reason: 'already_running', runId: run!.story_id });
    }
  });

  it('sent twice with one mutation id it is one start, and no other craft and nobody else can use that id', async () => {
    const [product, other] = [await world.product('Sent twice', world.part('api')), await world.product('Another', world.part('api'))];
    const id = cmid('once');
    const first = await world.start(product, { id });
    expect((await world.start(product, { id })).run.id).toBe(first.run.id);
    expect((await refusal(world.start(other, { id }))).code).toBe('23514');
    expect((await refusal(world.start(product, { id, by: world.space.other }))).code).toBe('23514');
  });

  it('a run whose story was deleted ended with it, and does not hold up the next one', async () => {
    const product = await world.product('Deleted', world.part('api'));
    const { run } = await world.start(product);
    await world.space.remove(run.id);
    const seen = await world.job(async (q) => (await q('select public.read_run($1) r', [run.id]))[0]!.r as RunFacts);
    const [{ at }] = (await query('select internal.w2_iso(deleted_at) at from public.entities where id = $1', [run.id])) as [{ at: string }];
    expect(seen.run).toMatchObject({ state: 'stopped', stateAt: at, stateBy: null });
    const next = (await world.start(product)).run;
    expect(next).toMatchObject({ name: 'Run 2', state: 'running' });
    await world.space.restore(run.id);
    expect((await world.read(run.id)).run).toMatchObject({ state: 'stopped', stateAt: at });
    // The craft takes its runs along, and brings back what was open. What had ended before is as it was.
    await world.space.remove(product.craft);
    expect((await world.read(next.id)).run).toMatchObject({ state: 'stopped', stateBy: null });
    expect((await world.read(run.id)).run.stateAt).toBe(at);
    await world.space.restore(product.craft);
    expect((await world.read(next.id)).run).toEqual(next);
  });
});

describe('482: the tasks', () => {
  it('lie in the story in their order, with their text, their criteria and the project', async () => {
    const product = await world.product('Tasks', [world.task('api', { done: [{ says: 'It answers', run: 'pnpm test' }, { says: 'It reads well', run: null }] }), world.task('web', { needs: ['api'] })]);
    const facts = await world.start(product, { yours: [{ task: 'api', says: 'It reads well' }], baseRef: ' main ' });
    expect(await query(
      `select t.title, t.description, t.acceptance_criteria, t.work_status, (c.props ->> 'position')::int at, p.dst_id project
         from public.edges c join public.tasks t on t.entity_id = c.dst_id join public.edges p on p.src_id = t.entity_id and p.type = 'in_project'
        where c.src_id = $1 and c.type = 'contains' order by at`, [facts.run.id])).toEqual([
      { title: 'Task api', description: 'What to do: Task api', work_status: 'open', at: 1, project: world.project.entity,
        acceptance_criteria: [{ id: 'c1', text: 'It answers', done: false }, { id: 'c2', text: 'It reads well', done: false }] },
      { title: 'Task web', description: 'What to do: Task web', work_status: 'open', at: 2, project: world.project.entity,
        acceptance_criteria: [{ id: 'c1', text: 'web works', done: false }] },
    ]);
    expect(facts.run).toMatchObject({ name: 'Run 1', yours: [{ task: 'api', says: 'It reads well' }], baseRef: 'main' });
    const title = async (run: string) => (await query('select title from public.stories where entity_id = $1', [run]))[0]!.title as string;
    expect(await title(facts.run.id)).toBe('Run 1: Tasks');
    // The owner is not told before the agent starts.
    expect(await query(`select 1 from public.edges where type = 'assigned_to' and src_id = any($1)`, [facts.tasks.map((t) => t.taskId)])).toEqual([]);
    // A craft's title can be as long as a story's.
    const long = await world.start(await world.product('x'.repeat(200), [world.task('api')]), { baseRef: ' ' });
    expect([await title(long.run.id), long.run.baseRef]).toEqual([`Run 1: ${'x'.repeat(193)}`, null]);
  });

  it('show what waits for what, and nobody is told "Blocked by", also not when an agent works on one that waits', async () => {
    const plan = [...world.part('api'), world.task('web', { needs: ['api'] })];
    // Another run of the same plan has nothing to do with it.
    await world.start(await world.product('Beside it', plan));
    const facts = await world.start(await world.product('Order', plan));
    const id = (key: string) => taskOf(facts, key).taskId;
    const order = await query(`select src_id src, dst_id dst, props from public.edges where type = 'depends_on' and (src_id = any($1) or dst_id = any($1))`, [facts.tasks.map((t) => t.taskId)]);
    expect(order).toHaveLength(3);
    expect(order).toEqual(expect.arrayContaining(['api-test', 'api-review', 'web'].map((key) => ({ src: id(key), dst: id('api'), props: { hard: false } }))));
    const session = await world.spawn(id('web'));
    await world.work(id('web'), 'blocked');
    await world.work(id('web'), 'open');
    expect(await query('select reason from public.attention_requests where entity_id = any($1)', [[...facts.tasks.map((t) => t.taskId), facts.run.id, session]])).toEqual([]);
  });

  it('show only what says something new: where each of 100 needs all before it, that is a chain, and it starts like any other', async () => {
    const keys = Array.from({ length: 100 }, (_, i) => `t${String(i).padStart(2, '0')}`);
    // As on a server that has had a run before: Postgres knows the tables, and nothing of this run.
    await world.start(await world.product('A run before it', keys.map((key, i) => world.task(key, { needs: keys.slice(Math.max(0, i - 1), i) }))));
    await query('analyze public.runs, public.run_tasks, public.entities, public.edges');
    const facts = await world.start(await world.product('The densest plan', keys.map((key, i) => world.task(key, { needs: keys.slice(0, i) }))));
    // With nothing left to compare each with each it takes a tenth of a second, and otherwise several.
    await world.db.transaction(async (client) => {
      await client.query(`set local jit = off; set local statement_timeout = '1s'`);
      await client.query('select count(*) from internal.run_order($1)', [facts.run.id]);
    });
    const at = new Map(facts.tasks.map((t) => [t.taskId, keys.indexOf(t.plan.key)]));
    const drawn = await query(`select src_id, dst_id from public.edges where type = 'depends_on' and src_id = any($1)`, [[...at.keys()]]);
    expect(drawn).toHaveLength(99);
    for (const { src_id: src, dst_id: dst } of drawn) expect(at.get(src)! - at.get(dst)!).toBe(1);
  });

  it('put in once more change nothing as long as no other plan was approved, whatever a newer server makes of the same one', async () => {
    const product = await world.product('Again', [...world.part('api'), world.task('web', { needs: ['api'] })]);
    const { run } = await world.start(product);
    const all = async () => ({ facts: await world.read(run.id), seq: await query('select last_seq from public.space_event_seq where space_id = $1', [world.space.spaceId]) });
    const before = await all();
    await replan(run.id, product.tasks.map((t) => ({ ...t, title: `${t.title}, in other words`, needs: [], notes: ['Says more.'], chain: 9 })));
    expect(await all()).toEqual(before);
    // Without tasks there is no plan.
    expect((await refusal(query('select internal.put_run_plan($1,$2,null)', [run.id, world.space.ownerId]))).code).toBe('22023');
  });

  it('are made anew for what was approved about them, and for nothing the server adds', async () => {
    const other: Record<string, Partial<Product['tasks'][number]>> = {
      title: { title: 'Another title' }, hint: { hint: 'Look at the old one' }, step: { step: 'design' }, owner: { owner: world.team.tester }, files: { files: ['docs/'] },
      done: { done: [{ says: 'It works', run: 'pnpm test all' }] }, of: { of: 'title' }, model: { model: 'claude-sonnet-5' }, effort: { effort: 'high' },
      needs: { needs: ['title'] }, notes: { notes: ['Makes the doc “API spec”.'] }, chain: { chain: 7 },
    };
    const product = await world.product('What counts', Object.keys(other).map((key) => world.task(key)));
    const was = await world.start(product);
    await approveAnother(product);
    await replan(was.run.id, product.tasks.map((t) => ({ ...t, ...other[t.key] })));
    const now = await world.read(was.run.id);
    expect(product.tasks.filter(({ key }) => taskOf(now, key).id === taskOf(was, key).id).map((t) => t.key)).toEqual(['needs', 'notes', 'chain']);
    for (const [key, change] of Object.entries(other)) expect(taskOf(now, key).plan).toMatchObject(change);
  });

  it('of a newer plan: one that changed is dropped and made new, the others keep their tries, also when what they need has changed', async () => {
    const [api, web, docs, here] = [world.task('api'), world.task('web', { needs: ['api'] }), world.task('docs', { needs: ['web'] }), world.task('here')];
    const beside = await world.start(await world.product('Beside it', [api, web, docs]));
    const product = await world.product('Newer plan', [api, web, docs, here, world.task('gone'), world.task('old', { needs: ['web'] })]);
    const was = await world.start(product);
    const { run } = was;
    await world.tried(run.id, taskOf(was, 'web').id);
    await world.work(taskOf(was, 'old').taskId, 'done');
    await world.space.remove(taskOf(was, 'gone').taskId);

    // `here` has another key now. Its words are the same, and it is another task.
    const plan = [{ ...api, title: 'Another api' }, { ...web, chain: 4 }, { ...docs, needs: ['api'] }, { ...here, key: 'there' }];
    await approveAnother(product);
    await replan(run.id, plan);
    const now = await world.read(run.id);
    // What did not change is the same row, the same task and the same try. It waits for the new one.
    for (const key of ['web', 'docs']) expect(taskOf(now, key)).toMatchObject({ id: taskOf(was, key).id, taskId: taskOf(was, key).taskId });
    expect([taskOf(now, 'web').plan.chain, taskOf(now, 'docs').plan.needs]).toEqual([4, ['api']]);
    expect(now.tries.map((t) => [t.runTaskId, t.n, t.outcome])).toEqual([[taskOf(was, 'web').id, 1, null]]);
    expect(taskOf(now, 'api').taskId).not.toBe(taskOf(was, 'api').taskId);
    // What went is cancelled, unless it was done or somebody had deleted it.
    const dropped = now.tasks.filter((t) => t.dropped);
    expect(dropped.map((t) => [t.plan.title, t.status])).toEqual([['Task api', 'cancelled'], ['Task gone', 'cancelled'], ['Task here', 'cancelled'], ['Task old', 'done']]);
    expect(taskOf(now, 'there').status).toBe('open');
    const waits = await query(`select src_id src, dst_id dst from public.edges where type = 'depends_on' and src_id = any($1)`, [now.tasks.map((t) => t.taskId)]);
    expect(waits).toHaveLength(2);
    expect(waits).toEqual(expect.arrayContaining(['web', 'docs'].map((key) => ({ src: taskOf(now, key).taskId, dst: taskOf(now, 'api').taskId }))));
    // Another run of the same tasks is as it was.
    expect((await world.read(beside.run.id)).tasks).toEqual(beside.tasks);

    // Somebody goes on with one that was dropped. The next plan leaves it to them.
    await world.work(dropped[0]!.taskId, 'open');
    await approveAnother(product);
    await replan(run.id, plan);
    expect((await world.read(run.id)).tasks.map((t) => [t.id, t.dropped, t.status])).toEqual(now.tasks.map((t) => [t.id, t.dropped, t.id === dropped[0]!.id ? 'open' : t.status]));
  });

  it('keep the edges that a person drew, also where the new plan says the same, and lose only what the old one said', async () => {
    const [api, web, docs] = [world.task('api'), world.task('web', { needs: ['api'] }), world.task('docs')];
    const product = await world.product('Drawn by hand', [api, web, docs]);
    const facts = await world.start(product);
    const outside = (await world.start(await world.product('Something else', [world.task('x')]))).tasks[0]!.taskId;
    const id = (key: string) => taskOf(facts, key).taskId;
    const drawn = [{ src: id('docs'), dst: id('api'), props: {} }, { src: id('docs'), dst: id('web'), props: {} }, { src: id('docs'), dst: outside, props: { hard: false } }];
    for (const { src, dst, props } of drawn) await query(`insert into public.edges(space_id,src_id,dst_id,type,props,created_by) values($1,$2,$3,'depends_on',$4,$5)`, [world.space.spaceId, src, dst, props, world.space.ownerId]);
    await approveAnother(product);
    await replan(facts.run.id, [api, { ...web, needs: [] }, { ...docs, needs: ['api'] }]);
    const now = await query(`select src_id src, dst_id dst, props from public.edges where type = 'depends_on' and src_id = any($1)`, [facts.tasks.map((t) => t.taskId)]);
    expect(now).toHaveLength(3);
    expect(now).toEqual(expect.arrayContaining(drawn));
  });

  it('of a build that changed: its test and its review are made anew with it, also one that is done, so nobody lands on the judgement of the old one', async () => {
    const tasks = [...world.part('api'), ...world.part('web')];
    const product = await world.product('Judged anew', tasks);
    const before = await world.start(product);
    for (const key of ['api', 'api-test']) await world.work(taskOf(before, key).taskId, 'done');
    const plan = tasks.map((t) => (t.key === 'api' ? { ...t, title: 'Another api' } : t));
    await approveAnother(product);
    await replan(before.run.id, plan);
    const now = await world.read(before.run.id);
    expect(tasks.map((t) => t.key).filter((key) => taskOf(now, key).id === taskOf(before, key).id)).toEqual(['web', 'web-test', 'web-review']);
    expect(['api', 'api-test', 'api-review'].map((key) => taskOf(now, key).status)).toEqual(['open', 'open', 'open']);
    expect(now.tasks.filter((t) => t.dropped).map((t) => [t.plan.key, t.status])).toEqual([['api', 'done'], ['api-review', 'cancelled'], ['api-test', 'done']]);
    // The next plan leaves the new build as it is, and its judges with it.
    await approveAnother(product);
    await replan(before.run.id, plan);
    expect((await world.read(before.run.id)).tasks).toEqual(now.tasks);
  });

  it('belong to one command: their events carry its mutation id, and the run is told once more as a whole', async () => {
    const product = await world.product('Events', world.part('api'), 2);
    const [{ seq }] = (await query('select last_seq seq from public.space_event_seq where space_id = $1', [world.space.spaceId])) as [{ seq: string }];
    const id = cmid('events');
    const { run } = await world.start(product, { id, pages: await world.space.covered(product.craft, 3) });
    const events = await query(
      `select client_mutation_id id, payload ->> 'derived' derived, payload ->> 'id' about from public.workspace_events where space_id = $1 and seq > $2 order by seq`, [world.space.spaceId, seq]);
    // What a story sums up of its tasks is told at the end of any command (307), with nobody's id.
    expect([...new Set(events.filter((e) => e.derived !== 'progress').map((e) => e.id))]).toEqual([id]);
    expect(await query('select 1 from public.workspace_events where space_id = $1 and seq <= $2 and client_mutation_id = $3', [world.space.spaceId, seq, id])).toEqual([]);
    expect(events.filter((e) => e.derived === 'run').map((e) => e.about)).toEqual([run.id]);
    // Once in each transaction, however many doors change it there, and not when its story is gone.
    const told = async () => (await query(`select 1 from public.workspace_events where payload ->> 'id' = $1 and payload ->> 'derived' = 'run'`, [run.id])).length;
    await query('select internal.run_changed($1), internal.run_changed($1)', [run.id]);
    expect(await told()).toBe(2);
    await world.space.remove(run.id);
    await query('select internal.run_changed($1)', [run.id]);
    expect(await told()).toBe(2);
  });
});

describe('482: reading', () => {
  it('a run, exactly as the contract has it', async () => {
    const product = await world.product('The shape', [world.task('api'), world.task('mine', { owner: world.space.otherId, needs: ['api'] })]);
    const started = await world.start(product, { baseRef: 'main', limits: { agents: 2 } });
    const [api, mine] = [taskOf(started, 'api'), taskOf(started, 'mine')];
    const session = await world.spawn(api.taskId);
    await world.session(session, 'running');
    const tryId = await world.tried(started.run.id, api.id, session, { commit: 'abc1234' });
    await world.noted(started.run.id, 'tell', `tell:${api.id}:1:time:x`, { task: api.id, n: 1, session });
    const pull = await world.pull(api.taskId, 'ABC1234');
    await query(`insert into public.attention_requests(space_id,entity_id,reason,points,requested_by,source_session_id) values($1,$2,'Which port?',40,$3,$4)`, [world.space.spaceId, api.taskId, world.team.builder, session]);
    await world.space.as({ ...world.space.agent, actorId: world.team.builder }, (q) => q('select public.w2_post_message_batch(array[$1]::uuid[],$2,null,$3,$3,null,$4,$5)',
      [api.taskId, 'a'.repeat(400), [], world.team.builder, cmid('says')]));

    const expected: RunFacts = {
      run: {
        id: started.run.id, craftId: product.craft, spaceId: world.space.spaceId, name: 'Run 1', number: 1, mode: 'act', state: 'running', stateAt: ISO, stateBy: world.space.ownerId,
        limits: { agents: 2, tries: 3, hours: 3 }, projectId: world.project.id, baseRef: 'main', person: { id: world.space.ownerId, name: 'Olive' }, yours: [],
      },
      approvals: await Promise.all(([1, 2, 3] as const).map(async (approval) => ({ approval, state: 'approved' as const, answeredAt: ISO, pages: await world.space.covered(product.craft, approval) as never }))),
      newPlan: false, elsewhere: expect.any(Number) as unknown as number,
      tasks: [
        { id: api.id, taskId: api.taskId, plan: product.tasks[0]!, ownerKind: 'team_member', dropped: false, status: 'working', statusAt: ISO, takenAt: null, said: 'a'.repeat(300),
          pulls: [{ ...pull, state: 'open', stateAt: null, branch: 'tm8/api', head: 'abc1234', readAt: null }], extraTries: 0, again: null, others: 0 },
        { id: mine.id, taskId: mine.taskId, plan: product.tasks[1]!, ownerKind: 'member', dropped: false, status: 'open', statusAt: ISO, takenAt: null, said: null, pulls: [], extraTries: 0, again: null, others: 0 },
      ],
      tries: [{
        id: tryId, runTaskId: api.id, n: 1, commit: 'abc1234', hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: ISO, broughtBack: 0, outcome: null, said: null, endedAt: null,
        session: {
          id: session, process: 'unknown', began: true, outcome: 'open', outcomeAt: null, endedKind: null, endedReason: null, endedAt: null, quietSince: null, writesSince: ISO,
          comeBack: null, comeBackSays: null, backAt: null, resumedAt: null, askedAt: ISO, answeredAt: null, folder: null,
        },
      }],
    };
    expect(await world.read(started.run.id)).toStrictEqual(expected);
    expect(await world.read(started.run.id, world.space.agent)).toStrictEqual(expected);
  });

  it('what a session is doing, how it ended, and what the come-back list says of that', async () => {
    const started = await world.start(await world.product('Sessions', [world.task('api')]));
    const task = taskOf(started, 'api');
    const tryId = await world.tried(started.run.id, task.id);
    const now = async () => (await world.read(started.run.id)).tries[0]!.session!;
    expect(await now()).toBeNull();
    const session = await world.spawn(task.taskId);
    await query('update public.run_tries set session_id = $2 where id = $1', [tryId, session]);
    expect(await now()).toMatchObject({ process: 'starting', began: false, quietSince: null, writesSince: null });
    // Neither a warning that was only noted while the run watched, nor the word to stop, says that its time is nearly over.
    await world.noted(started.run.id, 'tell', `tell:${task.id}:1:time:x`, { task: task.id, n: 1, acted: false });
    await world.noted(started.run.id, 'tell', `tell:${task.id}:1:stop:x`, { task: task.id, n: 1 });
    expect((await world.read(started.run.id)).tries[0]!.warnedAt).toBeNull();
    await world.session(session, 'running');
    await world.session(session, 'idle');
    expect(await now()).toMatchObject({ process: 'unknown', began: true, quietSince: ISO, writesSince: null });
    await world.session(session, 'exited');
    expect(await now()).toMatchObject({ process: 'ended', endedKind: null, endedAt: ISO, quietSince: null });
    await resume(session);
    await world.session(session, 'failed', { kind: 'crashed', reason: 'It hit an error.' });
    expect(await now()).toMatchObject({ process: 'ended', endedKind: 'crashed', endedReason: 'It hit an error.', endedAt: ISO, comeBack: null });

    const listed = async (state: string, reason: string | null) => query(
      `insert into public.session_comebacks(session_id,ended_at,start_id,was_working,state,reason,settled_at,listed_by)
       select $1, exited_at, (select max(id) from public.telemetry_starts), true, $2, $3, case when $2 <> 'waiting' then now() end, 'run' from public.work_sessions where entity_id = $1
       on conflict (session_id, ended_at) do update set state = excluded.state, reason = excluded.reason, settled_at = excluded.settled_at`, [session, state, reason]);
    await query(`insert into public.telemetry_starts(node_id,started_at,reason) values($1,now(),'first_start')`, [NODE]);
    await listed('waiting', 'This server is busy.');
    expect(await now()).toMatchObject({ comeBack: 'waiting', comeBackSays: 'This server is busy.', backAt: null });
    await listed('back', null);
    expect(await now()).toMatchObject({ comeBack: null, comeBackSays: null, backAt: ISO });
    await listed('not_back', 'An hour went by.');
    expect(await now()).toMatchObject({ comeBack: 'not_back', comeBackSays: 'An hour went by.', backAt: null });
    // What the list says of an ending is over with the next one.
    await resume(session);
    await world.session(session, 'failed', { kind: 'crashed' });
    expect(await now()).toMatchObject({ comeBack: null, comeBackSays: null });
    // Where it works is for the server's own job.
    const folder = async () => (await world.job(async (q) => (await q('select public.read_run($1) r', [started.run.id]))[0]!.r as RunFacts)).tries[0]!.session!.folder;
    await query(`update public.work_sessions set workdir_path = '/srv/lanes/api' where entity_id = $1`, [session]);
    expect([(await now()).folder, await folder()]).toEqual([null, '/srv/lanes/api']);
  });

  it('counts who else works on a task, also the agent of another one', async () => {
    const started = await world.start(await world.product('Others', [world.task('api'), world.task('web')]));
    const [api, web] = [taskOf(started, 'api'), taskOf(started, 'web')];
    const [mine, theirs] = [await world.spawn(api.taskId), await world.spawn(api.taskId)];
    await world.tried(started.run.id, api.id, mine);
    const others = async () => taskOf(await world.read(started.run.id), 'api').others;
    expect(await others()).toBe(1);
    for (const status of ['running', 'idle'] as const) {
      await world.session(theirs, status);
      expect(await others(), status).toBe(1);
    }
    // The session of a try that is over counts as somebody else's, once somebody works in it again.
    await query(`update public.run_tries set outcome = 'timed_out', ended_at = now() where session_id = $1`, [mine]);
    expect(await others()).toBe(2);
    await world.session(theirs, 'exited');
    expect(await others()).toBe(1);
    // The agent of another task has taken this one on as well.
    const second = await world.spawn(web.taskId);
    await world.tried(started.run.id, web.id, second);
    const take = (type: string) => query('insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,$4,$5)', [world.space.spaceId, second, api.taskId, type, world.space.ownerId]);
    await take('relates_to');
    expect(await others()).toBe(1);
    await take('working_on');
    expect(await others()).toBe(2);
    // Whoever has put it down works on something else.
    await world.work(api.taskId, 'open');
    expect(await others()).toBe(0);
  });

  it('since when an agent waits for an answer, and when a person last gave one', async () => {
    const started = await world.start(await world.product('Asked', [world.task('api')]));
    const task = taskOf(started, 'api');
    const session = await world.spawn(task.taskId);
    await world.tried(started.run.id, task.id, session);
    const ask = async (over: Row = {}) => (await query(
      `insert into public.attention_requests(space_id,entity_id,reason,points,requested_by,source_session_id,level,action_type,origin,signal_key) values($1,$2,$3,40,$4,$5,$6,$7,$8,$9) returning id`,
      [world.space.spaceId, task.taskId, cmid('why'), world.team.builder, session, over.level ?? 'normal', over.type ?? 'decide', over.signal ? 'system' : 'agent', over.signal ?? null]))[0]!.id as string;
    const asked = async () => { const { askedAt, answeredAt } = (await world.read(started.run.id)).tries[0]!.session!; return [askedAt, answeredAt]; };
    const settle = (id: string, status: string, by: string | null) =>
      query('update public.attention_requests set status = $2::text, resolved_by = $3::uuid, resolved_at = case when $3::uuid is not null then clock_timestamp() end where id = $1', [id, status, by]);
    // What wants no answer, and what tm8 asks in its place.
    for (const over of [{ level: 'fyi' }, { type: 'fyi' }, { signal: 'merge:somebody' }]) await ask(over);
    expect(await asked()).toEqual([null, null]);

    const [first, second, third] = [await ask(), await ask(), await ask()];
    const [{ since }] = (await query('select internal.w2_iso(created_at) since from public.attention_requests where id = $1', [first])) as [{ since: string }];
    expect(await asked()).toEqual([since, null]);
    // Seen is not answered, and neither is what an agent settles or tm8 clears.
    await settle(first!, 'acknowledged', null);
    expect(await asked()).toEqual([since, null]);
    await settle(first!, 'resolved', world.team.tester);
    await settle(second!, 'cleared', null);
    expect(await asked()).toEqual([ISO, null]);
    await settle(third!, 'dismissed', world.space.otherId);
    const [, answered] = await asked();
    expect(await asked()).toEqual([null, ISO]);
    await settle(await ask(), 'resolved', world.space.ownerId);
    expect(Date.parse((await asked())[1]!)).toBeGreaterThan(Date.parse(answered!));
  });

  it('when a person took a task on, which an agent does not do for them, and neither does a start', async () => {
    const { space, team } = world;
    const { run, tasks: [api] } = await world.start(await world.product('Taken on', [world.task('api')]));
    const taken = async () => (await world.read(run.id)).tasks[0]!.takenAt;
    const asMate = (status: string) => space.as({ ...space.agent, actorId: team.builder }, (q) => q('select public.set_work_state($1,$2)', [api!.taskId, status]));
    const session = await world.spawn(api!.taskId);
    expect(await taken()).toBeNull();
    for (const status of ['blocked', 'working']) await asMate(status);
    expect(await taken()).toBeNull();

    await space.as(space.owner, (q) => q(`select public.set_work_state(p_task_id => $1, p_status => 'working', p_claim => true)`, [api!.taskId]));
    const at = await taken();
    expect(at).toEqual(ISO);
    // Other words on it and a claim that is put down are no such move.
    await space.as(space.owner, async (q) => q('select public.update_task_content(p_task_id => $1, p_expected_version => $2, p_title => $3)', [api!.taskId, await space.version(api!.taskId), 'Another title']));
    await space.door('release_task_claim', api!.taskId, 'Over to you', null);
    expect(await taken()).toBe(at);
    await world.session(session, 'exited');
    for (const to of ['in_review', 'done'] as const) {
      await world.work(api!.taskId, to);
      expect(await taken(), to).toBeNull();
      for (const back of ['open', 'working'] as const) await world.work(api!.taskId, back);
      expect(await taken()).toEqual(ISO);
    }
    await space.remove(api!.taskId);
    expect(await taken()).toBeNull();
  });

  it('when a person resumed a session, and when its work was finished', async () => {
    const started = await world.start(await world.product('Resumed', [world.task('api')]));
    const task = taskOf(started, 'api');
    const session = await world.spawn(task.taskId);
    await world.tried(started.run.id, task.id, session);
    const now = async () => (await world.read(started.run.id)).tries[0]!.session!;
    // The come-back list does it in the teammate's name, like any agent.
    await world.session(session, 'exited');
    await resume(session, { ...world.space.agent, actorId: world.team.builder });
    expect((await now()).resumedAt).toBeNull();
    await world.session(session, 'exited');
    await resume(session);
    const { resumedAt } = await now();
    expect(resumedAt).toEqual(ISO);
    await world.space.door('rename_work_session', session, await world.space.version(session), null, 'Another name');
    expect(await now()).toMatchObject({ resumedAt, outcome: 'open', outcomeAt: null });
    await world.space.door('stop_work_session', session, 'Enough', null);
    expect(await now()).toMatchObject({ outcome: 'stopped', outcomeAt: ISO });
  });

  it('the last words that the owner of a task wrote on it, without what was taken back', async () => {
    const { space, team } = world;
    const { run, tasks: [api, web] } = await world.start(await world.product('Said', [world.task('api'), world.task('web')]));
    const said = async () => (await world.read(run.id)).tasks[0]!.said;
    await world.says(api!.taskId, team.builder, 'First');
    const second = await world.says(api!.taskId, team.builder, 'Second');
    await world.says(api!.taskId, team.tester, 'From somebody else');
    await world.says(web!.taskId, team.builder, 'On another task');
    expect(await said()).toBe('Second');
    await query(`update public.messages set body = '[redacted]', redacted_at = now() where entity_id = $1`, [second]);
    expect(await said()).toBe('First');
  });

  it('the pull requests that a task tracks: since when they are what they are, and when GitHub last said so', async () => {
    const { run, tasks: [api, web] } = await world.start(await world.product('Pulls', [world.task('api'), world.task('web')]));
    const pulls = async () => (await world.read(run.id)).tasks[0]!.pulls;
    const [first, second, deleted, elsewhere] = [await world.pull(api!.taskId), await world.pull(api!.taskId), await world.pull(api!.taskId), await world.pull(web!.taskId)];
    await world.space.remove(deleted.id);
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'relates_to',$4)`, [world.space.spaceId, api!.taskId, elsewhere.id, world.space.ownerId]);
    expect((await pulls()).map((pull) => pull.id)).toEqual([first.id, second.id]);

    // 486 adds the column. In a new database it comes after 482.
    await query('alter table public.pull_requests add column if not exists state_changed_at timestamptz');
    await query(`update public.pull_requests set state = 'merged' where entity_id = $1`, [first.id]);
    await query(`update public.pull_requests set state_changed_at = '2026-12-01T10:00:00Z' where entity_id = $1`, [first.id]);
    expect((await pulls())[0]).toMatchObject({ state: 'merged', stateAt: '2026-12-01T10:00:00.000Z' });

    const at = (hour: number | null) => (hour === null ? null : `2026-12-01T${hour}:00:00.000Z`);
    for (const [fetched, polled, error, read] of [
      // Never read, only ever read, nothing new since, not readable any more, and read again beside the watcher.
      [null, 11, null, null], [10, null, null, 10], [10, 11, null, 11], [10, 11, 'not_found', 10], [12, 11, null, 12],
    ] as const) {
      await query('update public.pull_requests set fetched_at = $2, last_polled_at = $3, last_poll_error = $4 where entity_id = $1', [first.id, at(fetched), at(polled), error]);
      expect((await pulls())[0]!.readAt, `${fetched} ${polled} ${error}`).toBe(at(read));
    }
  });

  it('in a run that watches, the sessions that people started are its tries, and only the newest is open', async () => {
    const started = await world.start(await world.product('Watched', [world.task('api'), world.task('web')]), { mode: 'watch' });
    const task = taskOf(started, 'api');
    const [first, second] = [await world.spawn(task.taskId), await world.spawn(task.taskId)];
    // A shell is no agent, and one that is only linked to the task does not work on it.
    const [shell, linked] = [await world.spawn(task.taskId), await world.spawn(await world.loose('Something else'))];
    await query(`update public.work_sessions set session_kind = 'shell' where entity_id = $1`, [shell]);
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'relates_to',$4)`, [world.space.spaceId, linked, task.taskId, world.space.ownerId]);
    await world.noted(started.run.id, 'tell', `tell:${task.id}:2:time:x`, { task: task.id, n: 2, acted: false });
    // What it did itself, when it acted before, is over.
    await world.tried(started.run.id, taskOf(started, 'web').id);
    const { tries, tasks } = await world.read(started.run.id);
    expect(tasks[0]!.others).toBe(0);
    expect(tries.map(({ session, ...t }) => ({ ...t, session: session!.id }))).toEqual([
      { id: null, runTaskId: task.id, n: 1, commit: null, hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: null, broughtBack: 0, outcome: 'replaced', said: null, endedAt: tries[1]!.startedAt, session: first },
      { id: null, runTaskId: task.id, n: 2, commit: null, hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: ISO, broughtBack: 0, outcome: null, said: null, endedAt: null, session: second },
    ]);
  });

  it('a task that somebody deleted is cancelled, and the plan still has it', async () => {
    const started = await world.start(await world.product('Lost task', [world.task('api')]));
    const { taskId } = taskOf(started, 'api');
    await world.space.remove(taskId);
    const [{ at }] = (await query('select internal.w2_iso(deleted_at) at from public.entities where id = $1', [taskId])) as [{ at: string }];
    expect((await world.read(started.run.id)).tasks).toMatchObject([{ dropped: false, status: 'cancelled', statusAt: at }]);
  });

  it('says that the plan was approved in other words, and that its person left', async () => {
    const product = await world.product('Other words', [world.task('api')]);
    const { run } = await world.start(product, { by: world.space.other });
    const facts = async () => { const read = await world.read(run.id); return { newPlan: read.newPlan, last: read.approvals[2]!.state, person: read.run.person?.name ?? null }; };
    await world.space.redraw(product.plan, { nodes: [{ id: 'api', spec: { kind: 'task', title: 'Another api' } }] });
    expect(await facts()).toEqual({ newPlan: false, last: 'changed', person: 'Oren' });
    await world.space.askForChanges(product.craft, 3, 'Not that');
    expect((await facts()).newPlan).toBe(false);
    // The words it was made from, approved once more at a later version of the page.
    await world.space.redraw(product.plan, { nodes: [{ id: 'api', spec: { kind: 'task', title: 'Task api' } }] });
    await world.space.approve(product.craft, 3);
    expect(await facts()).toEqual({ newPlan: false, last: 'approved', person: 'Oren' });
    await world.space.redraw(product.plan, { nodes: [{ id: 'api', spec: { kind: 'task', title: 'A third api' } }] });
    await world.space.approve(product.craft, 3);
    expect(await facts()).toEqual({ newPlan: true, last: 'approved', person: 'Oren' });
    await query(`update public.members set status = 'left', left_at = now() where entity_id = $1`, [world.space.otherId]);
    expect((await facts()).person).toBeNull();
    await query(`update public.members set status = 'active', left_at = null where entity_id = $1`, [world.space.otherId]);
  });

  it('counts the places that other runs take, on this server or on all', async () => {
    const [one, two] = [await world.start(await world.product('One', [world.task('api'), world.task('web')])), await world.start(await world.product('Two', [world.task('api')]))];
    const elsewhere = async (node: string | null = null) => ((await world.space.as(world.space.owner, (q) => q('select public.read_run($1,$2) r', [two.run.id, node])))[0]!.r as RunFacts).elsewhere;
    const before = [await elsewhere(), await elsewhere('node-a')];
    const [mine, stopped] = [await world.spawn(one.tasks[0]!.taskId), await world.spawn(one.tasks[1]!.taskId)];
    await world.tried(one.run.id, one.tasks[0]!.id, null, { node: 'node-a' });
    const second = await world.tried(one.run.id, one.tasks[1]!.id, stopped, { node: 'node-b' });
    // Its own do not count.
    await world.tried(two.run.id, two.tasks[0]!.id, mine, { node: 'node-a' });
    expect([await elsewhere(), await elsewhere('node-a')]).toEqual([before[0]! + 2, before[1]! + 1]);
    // In a run that was stopped or deleted, one whose session has ended waits without a place. One that has no session yet keeps it.
    for (const status of ['exited', 'failed'] as const) {
      await world.session(stopped, status);
      expect(await elsewhere(), status).toBe(before[0]! + 2);
      await world.space.remove(one.run.id);
      expect(await elsewhere(), status).toBe(before[0]! + 1);
      await world.space.restore(one.run.id);
      if (status === 'exited') await resume(stopped);
    }
    await query(`update public.run_tries set outcome = 'done', ended_at = now() where id = $1`, [second]);
    expect(await elsewhere()).toBe(before[0]! + 1);
  });

  it('what the server needs before a start: the words that were approved, and who and what there is to choose from', async () => {
    const tasks = [world.task('api')];
    const product = await world.product('Before a start', tasks, 2);
    const local = await linkProject(world.db, world.space.spaceId, 'Only here', { trust: 'untrusted', repo: null });
    const source = async (by: Caller = world.space.owner) => (await world.space.as(by, (q) => q('select public.read_run_start($1) r', [product.craft])))[0]!.r as RunStartSource;
    const now = await source(world.space.agent);
    expect(now).toMatchObject({
      spaceId: world.space.spaceId, craftId: product.craft, title: 'Before a start', openRun: null, product: { pages: expect.any(Array), approvals: expect.any(Array) },
      plan: { entityId: product.plan, version: 1, kind: 'graph', graphType: 'entity', nodes: [{ id: 'api', spec: { kind: 'task', title: 'Task api' } }], edges: [] },
    });
    expect(now.projects).toEqual(expect.arrayContaining([
      { id: world.project.id, name: 'Shop', trusted: true, repository: true }, { id: local.id, name: 'Only here', trusted: false, repository: false }]));
    expect(now.people).toEqual(expect.arrayContaining([
      { id: world.team.builder, name: 'Builder', kind: 'team_member', model: 'claude-opus-5-6' }, { id: world.space.ownerId, name: 'Olive', kind: 'member', model: null }]));

    const node = (title: string, over: Row = {}) => ({ id: 'api', spec: { kind: 'task', title }, ...over });
    await world.space.approve(product.craft, 3);
    // Approved again in other words, at a version that left no snapshot of its own: the one before it is what was read (472).
    await world.space.redraw(product.plan, { nodes: [node('Another api')] });
    await query('update public.entities set version = 3 where id = $1', [product.plan]);
    await world.space.approve(product.craft, 3);
    // A new layout and an id that a Run wrote are no change of what was approved, and its words are read from that version.
    await world.space.redraw(product.plan, { nodes: [node('Another api', { ref: world.space.agentId })] });
    expect((await source()).plan).toEqual({ entityId: product.plan, version: 3, kind: 'graph', graphType: 'entity', nodes: [node('Another api')], edges: [] });
    const { run } = await world.start(product, { version: 3 });
    expect((await source()).openRun).toEqual({ id: run.id, name: 'Run 1' });
    // Asked again, it is the plan as it is now.
    await world.space.askForChanges(product.craft, 3, 'Shorter');
    expect((await source()).plan).toMatchObject({ version: 4, nodes: [node('Another api', { ref: world.space.agentId })] });
    // A run that is paused is open, and one that was deleted is not.
    await query(`update public.runs set state = 'paused' where story_id = $1`, [run.id]);
    expect((await source()).openRun).toEqual({ id: run.id, name: 'Run 1' });
    await world.space.remove(run.id);
    expect((await source()).openRun).toBeNull();
    await world.space.remove(product.plan);
    expect((await source()).plan).toBeNull();
  });

  it('the same of a craft that has no plan, or not one of tasks, or no project', async () => {
    const source = async (craft: string, by: Caller = world.space.owner) => (await world.space.as(by, (q) => q('select public.read_run_start($1) r', [craft])))[0]!.r as RunStartSource;
    expect(await source(await world.space.blank('Blank'))).toMatchObject({ product: null, plan: null, openRun: null });
    const written = await world.space.readyProduct('A plan in words');
    expect((await source(written.craft)).plan).toEqual({ entityId: written.pages.plan, version: 1, kind: 'doc', graphType: null, nodes: [], edges: [] });
    const far = await world.another();
    const [{ id: craft }] = (await world.space.as(far.caller, (q) => q(`select public.create_craft_entity($1,'Far craft') #>> '{entity,id}' id`, [far.id]))) as [{ id: string }];
    expect(await source(craft, far.caller)).toMatchObject({ spaceId: far.id, projects: [], people: [{ id: far.mate, name: 'Far builder' }, { id: far.member, name: 'Fay' }] });
  });

  it('the runs of a craft, and the log of one, newest first and in pages', async () => {
    await world.start(await world.product('Of another craft', [world.task('api')]));
    const product = await world.product('Listed', [world.task('api'), world.task('web')]);
    const { run, tasks } = await world.start(product);
    await world.work(tasks[0]!.taskId, 'done');
    const asked = async <T>(sql: string, ...params: unknown[]) => (await world.space.as(world.space.other, (q) => q(`select ${sql} r`, params)))[0]!.r as T;
    expect(await asked('public.list_runs($1)', product.craft)).toEqual([{ id: run.id, name: 'Run 1', number: 1, mode: 'act', state: 'running', stateAt: ISO, tasks: 2, done: 1 }]);

    await world.noted(run.id, 'start', 'start:x:1', { task: tasks[0]!.id, n: 1 });
    const [last, first, ...more] = await asked<Row[]>('public.read_run_log($1)', run.id);
    expect([last, first, more]).toEqual([
      { id: expect.any(Number), at: ISO, what: 'start', runTaskId: tasks[0]!.id, task: 'api', title: 'Task api', n: 1, sessionId: null, by: null, acted: true, why: 'Its reason' },
      { id: expect.any(Number), at: ISO, what: 'started', runTaskId: null, task: null, title: null, n: null, sessionId: null, by: { id: world.space.ownerId, name: 'Olive' }, acted: true,
        why: 'Tasks: 2. Agents at once: 4. Tries for each task: 3. Hours for each try: 3.' }, []]);
    expect(await asked('public.read_run_log($1,null,1)', run.id)).toEqual([last]);
    expect(await asked('public.read_run_log($1,$2,10)', run.id, last!.id)).toEqual([first]);
    // At most 500 at once, and 100 for whoever does not say.
    await query(`insert into public.run_log(run_id,what,key,why,acted) select $1,'wait','wait:'||n,'Not yet',true from generate_series(1,500) n`, [run.id]);
    const got = async (limit: number | null) => (await asked<Row[]>('public.read_run_log($1,null,$2)', run.id, limit)).length;
    expect([await got(null), await got(0), await got(501)]).toEqual([100, 1, 500]);

    // A done task that the plan has no more does not count, and one that somebody deleted is not done. A deleted run is not listed.
    await query('update public.run_tasks set dropped_at = now() where id = $1', [tasks[0]!.id]);
    expect(await asked('public.list_runs($1)', product.craft)).toMatchObject([{ tasks: 1, done: 0 }]);
    await query('update public.run_tasks set dropped_at = null where id = $1', [tasks[0]!.id]);
    await world.space.remove(tasks[0]!.taskId);
    expect(await asked('public.list_runs($1)', product.craft)).toMatchObject([{ tasks: 2, done: 0 }]);
    await world.space.remove(run.id);
    expect(await asked('public.list_runs($1)', product.craft)).toEqual([]);
  });
});

describe('482: who reads and writes the record', () => {
  it('nobody from another space reads anything, and is told the same as when there is none', async () => {
    const product = await world.product('Ours', [world.task('api')]);
    const { run, tasks } = await world.start(product);
    await world.tried(run.id, tasks[0]!.id);
    // Somebody at home in another space, somebody in none, and nobody.
    const strangers: Caller[] = [(await world.another()).caller, ...['craft-none', ''].map((identityId) => ({ identityId, authKind: 'browser' }))];
    for (const [read, id] of [['read_run', run.id], ['read_run_log', run.id], ['list_runs', product.craft], ['read_run_start', product.craft]]) {
      const of = (by: Caller, target: string) => world.space.as(by, (q) => q(`select public.${read}($1)`, [target]));
      const none = await refusal(of(world.space.owner, randomUUID()));
      expect(none).toMatchObject({ code: 'P0002' });
      expect(await refusal(of(world.space.owner, world.space.agentId)), read).toEqual(none);
      for (const by of strangers) expect(await refusal(of(by, id!)), `${read}, ${by.identityId}`).toEqual(none);
    }
    const rows = (by: Caller, table: string, of: string) => world.space.as(by, (q) => q(`select 1 from public.${table} where ${of} = $1`, [run.id]));
    const tables = { runs: 'story_id', run_tasks: 'run_id', run_tries: 'run_id', run_log: 'run_id' };
    for (const [table, of] of Object.entries(tables)) {
      expect(await rows(world.space.other, table, of), table).toHaveLength(1);
      for (const by of strangers) expect(await rows(by, table, of), `${table}, ${by.identityId}`).toEqual([]);
    }
    // With its story it is gone for people, as the story is.
    await world.space.remove(run.id);
    for (const [table, of] of Object.entries(tables)) expect(await rows(world.space.other, table, of), table).toEqual([]);
  });

  it("the server's own job for runs reads every run, and no other job does, nor that one for a single space", async () => {
    const { run } = await world.start(await world.product('For the job', [world.task('api')]));
    const read = (q: Sql) => q('select public.read_run($1) r', [run.id]);
    expect((await world.job(read))[0]!.r.run.id).toBe(run.id);
    for (const claim of ['sessions.come_back', '']) expect((await refusal(world.job(read, claim))).code, claim).toBe('P0002');
    expect((await refusal(world.job(async (q) => { await q(`select set_config('tm8.session_space_id',$1,true)`, [world.space.spaceId]); return read(q); }))).code).toBe('P0002');
  });

  it('the tables hold what must never be there, whoever writes it', async () => {
    const product = await world.product('Never', [world.task('api'), world.task('web')]);
    const old = await world.start(product);
    await query(`update public.runs set state = 'stopped' where story_id = $1`, [old.run.id]);
    const { run, tasks: [api, web] } = await world.start(product);
    const session = await world.spawn(api!.taskId);
    await world.tried(run.id, api!.id, session);
    const on = (table: string, change: string, of = 'story_id', id = run.id) => query(`update public.${table} set ${change} where ${of} = '${id}'`);
    const never: Record<string, () => Promise<unknown>> = {
      '23505 a second run of a craft is open': () => on('runs', `state = 'running'`, 'story_id', old.run.id),
      '23505 two runs have one number': () => on('runs', 'number = 1'),
      '23505 two tasks have one key': () => on('run_tasks', `key = 'api'`, 'id', web!.id),
      '23505 one task stands for two': () => on('run_tasks', `task_id = '${api!.taskId}'`, 'id', web!.id),
      '23505 two agents on one task': () => world.tried(run.id, api!.id, null, { n: 2 }),
      '23505 one session for two tries': () => world.tried(run.id, web!.id, session),
      '23505 two tries are the first': async () => { await on('run_tries', `outcome = 'done', ended_at = now()`, 'run_id'); await world.tried(run.id, api!.id); },
      '23505 one thing is noted twice': async () => { for (let i = 0; i < 2; i += 1) await world.noted(run.id, 'wait', 'wait:x'); },
      '23514 it ended, and nobody knows how': () => on('run_tries', 'outcome = null', 'run_id'),
      '23514 a word for how, and it goes on': () => on('run_tries', 'ended_at = null', 'run_id'),
      '23514 another outcome': () => on('run_tries', `outcome = 'well'`, 'run_id'),
      '23514 another ending': () => on('run_tries', `ending = 'bored'`, 'run_id'),
      '23514 another state': () => on('runs', `state = 'resting'`),
      '23514 another mode': () => on('runs', `mode = 'pretend'`),
      '23514 no list of what a person checks': () => on('runs', `yours = '{}'`),
      '23514 a note that is too long': () => on('run_tasks', `again_note = repeat('x', 2001)`, 'id', web!.id),
      '23514 another kind of line': () => world.noted(run.id, 'gossip', 'gossip:x'),
    };
    for (const [name, write] of Object.entries(never)) expect((await refusal(write())).code, name).toBe(name.slice(0, 5));
  });

  it('no role writes a table, and a line of the log stays as it is', async () => {
    const { run, tasks } = await world.start(await world.product('Kept', [world.task('api')]));
    const asApp = (sql: string) => refusal(world.space.as(world.space.owner, (q) => q(sql)));
    for (const sql of [
      `update public.runs set state = 'finished'`, `insert into public.run_tries(run_task_id,run_id,n,node_id,hours,why) values('${tasks[0]!.id}','${run.id}',1,'n',3,'x')`,
      'delete from public.run_tasks', `insert into public.run_log(run_id,what,key,why,acted) values('${run.id}','start','x','x',true)`, 'delete from public.run_log',
    ]) expect((await asApp(sql)).code, sql).toBe('42501');
    // Not even the tables' owner edits a line. A session that is deleted leaves the lines about it.
    const session = await world.spawn(tasks[0]!.taskId);
    await world.noted(run.id, 'seen', 'seen:x', { session });
    expect((await refusal(query(`update public.run_log set why = 'Edited' where run_id = $1`, [run.id]))).code).toBe('42501');
    expect((await refusal(query('delete from public.run_log where run_id = $1', [run.id]))).code).toBe('42501');
    await world.session(session, 'failed');
    await world.db.transaction(async (client) => {
      await client.query(`select set_config('tm8.w1_writer','forward_compensation',true)`);
      await client.query('delete from public.work_session_interaction_pins where work_session_id = $1', [session]);
      await client.query('delete from public.entities where id = $1', [session]);
    });
    expect(await query(`select session_id, why from public.run_log where run_id = $1 and what = 'seen'`, [run.id])).toEqual([{ session_id: null, why: 'Its reason' }]);
    // One line for one thing, with a reason that fits, or the word that there was none.
    const log = async (key: string, why: string) => (await query('select internal.log_run($1,$2,$3,$4) new', [run.id, 'wait', key, why]))[0]!.new as boolean;
    expect([await log('a', ' '), await log('a', 'Again'), await log('b', ` ${'x'.repeat(1500)}`)]).toEqual([true, false, true]);
    expect(await query(`select why from public.run_log where run_id = $1 and what = 'wait' order by id`, [run.id])).toEqual([{ why: 'No reason was given.' }, { why: 'x'.repeat(1000) }]);
    // The run goes with its story, and takes its lines along.
    await query('delete from public.entities where id = $1', [run.id]);
    expect(await query('select 1 from public.run_log where run_id = $1 union all select 1 from public.run_tasks where run_id = $1', [run.id])).toEqual([]);
  });
});

describe('482: an edge of a kind that must not close a circle', () => {
  it('is refused however long the way round is, and nothing else is', async () => {
    const { space } = world;
    const ids = (await query(`insert into public.entities(space_id,kind,position,created_by) select $1,'task',0,$2 from generate_series(1,300) returning id`, [space.spaceId, space.ownerId])).map((row) => row.id as string);
    const link = async (from: number, to: number, type = 'depends_on') => (await query(
      'insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,$4,$5) returning id', [space.spaceId, ids[from], ids[to], type, space.ownerId]))[0]!.id as string;
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) select $1,l.id,lead(l.id) over (order by l.at),'depends_on',$2 from unnest($3::uuid[]) with ordinality l(id,at) order by l.at limit 298`,
      [space.spaceId, space.ownerId, ids]);
    for (const [from, to, says] of [[1, 0, 'would create a cycle'], [298, 0, 'would create a cycle'], [5, 5, 'cannot target itself']] as const) {
      expect(await refusal(link(from, to)), `${from} to ${to}`).toEqual({ code: '23514', message: `acyclic edge depends_on ${says}` });
    }
    // The same way once more, other kinds of edges, one of them round and round, and one edge that is only turned round.
    await link(0, 298);
    for (const [from, to, type] of [[298, 0, 'follows_up'], [298, 0, 'relates_to'], [0, 298, 'relates_to']] as const) await link(from, to, type);
    await query('update public.edges set src_id = dst_id, dst_id = src_id where id = $1', [await link(298, 299)]);
  });
});

describe('482: a start, and everybody else who writes in the space at that moment', () => {
  const waits = async (): Promise<number> => Number((await query(`select count(*) n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.n);
  /** Whether `other` waits for a transaction that has just written an edge to a project, and what became of it afterwards. */
  async function besideAnEdge(other: () => Promise<unknown>): Promise<{ waited: boolean; ended: string }> {
    let ended = '';
    let running: Promise<void> | undefined;
    const waited = await world.db.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      const task = (await client.query<{ id: string }>(`insert into public.entities(space_id,kind,position,created_by) values($1,'task',0,$2) returning id`, [world.space.spaceId, world.space.ownerId])).rows[0]!.id;
      await client.query(`insert into public.tasks(entity_id,title) values($1,'In the project')`, [task]);
      await client.query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'in_project',$4)`, [world.space.spaceId, task, world.project.entity, world.space.ownerId]);
      running = other().then(() => { ended = 'done'; }, (error: { code: string }) => { ended = error.code; });
      for (let i = 0; i < 100 && ended === '' && await waits() === 0; i += 1) await new Promise((r) => { setTimeout(r, 10); });
      return ended === '';
    });
    await running;
    return { waited, ended };
  }

  it('neither ends with an error: a new page, a session that starts in the project, a teammate or the craft that is edited', async () => {
    const { space, team, project } = world;
    const task = await world.loose('Its own task');
    const others: Record<string, (craft: string) => Promise<unknown>> = {
      'a new page': () => space.doc('Made meanwhile'),
      'a session that starts in the project': () => world.spawn(task, undefined, { project: project.id }),
      'an owner of its tasks is edited': async () => space.door('update_team_member', team.builder, await space.version(team.builder), null, null, 'Builds', ...Array(9).fill(null)),
      'a chat about the craft': (craft) => space.chat(craft),
      'the craft is renamed': async (craft) => space.door('update_craft_entity', craft, await space.version(craft), null, 'Another name', null),
    };
    for (const [name, other] of Object.entries(others)) {
      for (const first of ['the start', 'the other']) {
        const product = await world.product(`${name}, ${first} first`, [...world.part('api'), ...world.part('web')], 2);
        const pages = await space.covered(product.craft, 3);
        const both = [() => world.start(product, { pages }), () => other(product.craft)];
        expect(await space.together(...(first === 'the start' ? both : both.reverse())), `${name}, ${first} first`).toEqual(['done', 'done']);
      }
    }
  });

  it('sessions that start in one project at once all start, also while another one makes its checkout', async () => {
    const { space, project } = world;
    const [a, b, c, d] = (await world.start(await world.product('Several sessions', ['a', 'b', 'c', 'd'].map((key) => world.task(key))))).tasks;
    const spawn = (on: { taskId: string }) => () => world.spawn(on.taskId, undefined, { project: project.id });
    const checkout = (name: string) => () => space.as(space.owner, (q) => q('select public.create_worktree($1,$2,$3,$4,$5,$6)', [space.spaceId, project.id, `/srv/lanes/${name}`, `tm8/${name}`, 'main', 'a1'.repeat(20)]));
    expect(await space.together(spawn(a!), spawn(b!))).toEqual(['done', 'done']);
    expect(await space.together(spawn(c!), checkout('one'))).toEqual(['done', 'done']);
    expect(await space.together(checkout('two'), spawn(d!))).toEqual(['done', 'done']);
  });

  it('a project that is linked or unlinked, and the space itself when it is deleted, still wait for such an edge', async () => {
    const other = await linkProject(world.db, world.space.spaceId, 'Another project');
    const link = `insert into public.space_projects(space_id,project_id) values($1,$2) on conflict do nothing`;
    const unlink = 'delete from public.space_projects where space_id = $1 and project_id = $2';
    const of = (sql: string, project: string) => () => query(sql, [world.space.spaceId, project]);
    expect(await besideAnEdge(of(unlink, other.id))).toEqual({ waited: true, ended: 'done' });
    expect(await besideAnEdge(of(link, other.id))).toEqual({ waited: true, ended: 'done' });
    expect((await besideAnEdge(of(unlink, world.project.id))).waited).toBe(true);
    await of(link, world.project.id)();
    // No door archives or deletes a space; scripts/purge-spaces.sql deletes it. Here what is in it refuses that.
    expect(await besideAnEdge(() => query('delete from public.spaces where id = $1', [world.space.spaceId]))).toMatchObject({ waited: true });
    // A change of the space waits for this lock and no other. What only names the space, as every new entity does, goes on.
    expect((await besideAnEdge(() => query('update public.spaces set description = description where id = $1', [world.space.spaceId]))).waited).toBe(true);
    expect((await besideAnEdge(() => query('select 1 from public.spaces where id = $1 for key share', [world.space.spaceId]))).waited).toBe(false);
  });
});

describe('the last of it', () => {
  it('goes with its space: scripts/purge-spaces.sql', async () => {
    const { run, tasks } = await world.start(await world.product('Purged', world.part('api')));
    const [live, finished] = [await world.spawn(tasks[0]!.taskId), await world.spawn(tasks[0]!.taskId)];
    await world.tried(run.id, tasks[0]!.id, live);
    await world.space.door('stop_work_session', finished, 'Enough', null);
    const purge = spawnSync(psqlPath(), ['--no-psqlrc', '-q', '-v', `space_a=${world.space.spaceId}`, '-v', `space_b=${world.space.spaceId}`, '-v', 'identity=craft-owner',
      world.db.url, '-f', join(REPO_ROOT, 'scripts/purge-spaces.sql'), '-c', 'commit'], { encoding: 'utf8' });
    expect([purge.status, purge.stderr.split('\n').filter((line) => line.includes('ERROR'))]).toEqual([0, []]);
    expect([await count('runs'), await count('run_tasks'), await count('run_tries'), await count('run_log')]).toEqual([0, 0, 0, 0]);
    expect(await query('select 1 from public.spaces where id = $1', [world.space.spaceId])).toEqual([]);
  });
});
