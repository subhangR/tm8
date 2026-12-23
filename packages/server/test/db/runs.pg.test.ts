/**
 * 482 against a real Postgres: a person starts a run of an approved plan. Its story, its tasks and its row are made
 * together or not at all, and everybody in the space reads the same facts of it.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { RunFacts, RunStartSource } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { cmid, refusal, type Caller, type Row } from './craft-space.js';
import { NODE, RunWorld, input, linkProject, type Product } from './run-world.js';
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
/** The same plan again, or a newer one, as `continue_run` will take it over. */
const replan = (run: string, tasks: Product['tasks']) => world.db.transaction(async (client) => {
  await client.query('set local role tm8_graph_owner');
  await client.query(`select set_config('tm8.identity_id',$1,true), set_config('tm8.auth_kind','browser',true), set_config('tm8.actor_id',$2,true)`, [world.space.owner.identityId, world.space.ownerId]);
  await client.query('select internal.put_run_plan($1,$2)', [run, JSON.stringify(tasks.map(input))]);
});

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
  });

  it('a trusted project of this space, limits in their range, and owners of this space', async () => {
    const product = await world.product('Which code', world.part('api'));
    const untrusted = await linkProject(world.db, world.space.spaceId, 'Untrusted', { trust: 'untrusted' });
    const [{ id: elsewhere }] = (await query(`insert into public.projects(name,working_dir,trust) values('Elsewhere','/srv/elsewhere','trusted') returning id`)) as [{ id: string }];
    const before = await made();
    for (const project of [untrusted.id, elsewhere]) expect((await refusal(world.start(product, { project }))).detail).toEqual({ reason: 'project' });
    for (const limits of [{ agents: 0 }, { agents: 13 }, { tries: 6 }, { hours: 9 }]) expect((await refusal(world.start(product, { limits }))).code).toBe('23514');
    const stranger = world.task('stranger', { owner: product.craft });
    expect((await refusal(world.start(product, { tasks: [stranger] }))).code).toBe('22023');
    expect(await made()).toEqual(before);
  });

  it('two at once leave one run, and the second names it, whether they also give approval 3 or it stands already', async () => {
    for (const approvals of [2, 3]) {
      const product = await world.product(`Twice, with ${approvals}`, world.part('api'), approvals);
      const pages = approvals === 2 ? await world.space.covered(product.craft, 3) : null;
      const ended = await world.space.together(() => world.start(product, { pages }), () => world.start(product, { pages, by: world.space.other }));
      expect(ended).toEqual(['done', 'TCC01 already_running']);
      const [run, ...more] = await query('select story_id, number from public.runs where craft_id = $1', [product.craft]);
      expect([run!.number, more]).toEqual([1, []]);
      expect((await refusal(world.start(product))).detail).toEqual({ reason: 'already_running', runId: run!.story_id });
    }
  });

  it('sent twice with one mutation id it is one start, and another craft cannot use that id', async () => {
    const [product, other] = [await world.product('Sent twice', world.part('api')), await world.product('Another', world.part('api'))];
    const id = cmid('once');
    const first = await world.start(product, { id });
    expect((await world.start(product, { id })).run.id).toBe(first.run.id);
    expect((await refusal(world.start(other, { id }))).code).toBe('23514');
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
    // The craft takes its runs along, and brings back what was open.
    await world.space.remove(product.craft);
    expect((await world.read(next.id)).run).toMatchObject({ state: 'stopped', stateBy: null });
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
    expect((await query('select title from public.stories where entity_id = $1', [facts.run.id]))[0]!.title).toBe('Run 1: Tasks');
    // The owner is not told before the agent starts.
    expect(await query(`select 1 from public.edges where type = 'assigned_to' and src_id = any($1)`, [facts.tasks.map((t) => t.taskId)])).toEqual([]);
  });

  it('show what waits for what, and nobody is told "Blocked by", also not when an agent works on one that waits', async () => {
    const facts = await world.start(await world.product('Order', [...world.part('api'), world.task('web', { needs: ['api'] })]));
    const id = (key: string) => taskOf(facts, key).taskId;
    const order = await query(`select src_id src, dst_id dst, props from public.edges where type = 'depends_on' and src_id = any($1)`, [facts.tasks.map((t) => t.taskId)]);
    expect(order).toHaveLength(3);
    expect(order).toEqual(expect.arrayContaining(['api-test', 'api-review', 'web'].map((key) => ({ src: id(key), dst: id('api'), props: { hard: false } }))));
    const session = await world.spawn(id('web'));
    await world.work(id('web'), 'blocked');
    await world.work(id('web'), 'open');
    expect(await query('select reason from public.attention_requests where entity_id = any($1)', [[...facts.tasks.map((t) => t.taskId), facts.run.id, session]])).toEqual([]);
  });

  it('put in once more change nothing', async () => {
    const product = await world.product('Again', [...world.part('api'), world.task('web', { needs: ['api'] })]);
    const { run } = await world.start(product);
    const all = async () => ({ facts: await world.read(run.id), seq: await query('select last_seq from public.space_event_seq where space_id = $1', [world.space.spaceId]) });
    const before = await all();
    await replan(run.id, product.tasks);
    expect(await all()).toEqual(before);
  });

  it('of a newer plan: one that changed is dropped and made new, the others keep their tries, also when what they need has changed', async () => {
    const [api, web, docs, old] = [world.task('api'), world.task('web', { needs: ['api'] }), world.task('docs', { needs: ['web'] }), world.task('old')];
    const { run, ...before } = await world.start(await world.product('Newer plan', [api, web, docs, old]));
    const was = { run, ...before };
    await world.tried(run.id, taskOf(was, 'web').id);
    await world.work(taskOf(was, 'old').taskId, 'done');
    // A person drew this one, and it is theirs.
    const drawn = { src: taskOf(was, 'docs').taskId, dst: taskOf(was, 'api').taskId };
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'depends_on',$4)`, [world.space.spaceId, drawn.src, drawn.dst, world.space.ownerId]);

    await replan(run.id, [{ ...api, title: 'Another api' }, { ...web, chain: 4 }, { ...docs, needs: ['api'] }]);
    const now = await world.read(run.id);
    // What did not change is the same row, the same task and the same try. It waits for the new one.
    for (const key of ['web', 'docs']) expect(taskOf(now, key)).toMatchObject({ id: taskOf(was, key).id, taskId: taskOf(was, key).taskId });
    expect([taskOf(now, 'web').plan.chain, taskOf(now, 'docs').plan.needs]).toEqual([4, ['api']]);
    expect(now.tries.map((t) => [t.runTaskId, t.n, t.outcome])).toEqual([[taskOf(was, 'web').id, 1, null]]);
    expect(taskOf(now, 'api').taskId).not.toBe(taskOf(was, 'api').taskId);
    // What went is cancelled, unless it was done.
    expect(now.tasks.filter((t) => t.dropped).map((t) => [t.plan.title, t.status])).toEqual([['Task api', 'cancelled'], ['Task old', 'done']]);
    const waits = await query(`select src_id src, dst_id dst from public.edges where type = 'depends_on' and src_id = any($1)`, [now.tasks.map((t) => t.taskId)]);
    expect(waits).toHaveLength(3);
    expect(waits).toEqual(expect.arrayContaining([drawn, ...['web', 'docs'].map((key) => ({ src: taskOf(now, key).taskId, dst: taskOf(now, 'api').taskId }))]));
  });

  it('of a build that changed: its test and its review are made anew with it, also one that is done, so nobody lands on the judgement of the old one', async () => {
    const tasks = [...world.part('api'), ...world.part('web')];
    const before = await world.start(await world.product('Judged anew', tasks));
    for (const key of ['api', 'api-test']) await world.work(taskOf(before, key).taskId, 'done');
    await replan(before.run.id, tasks.map((t) => (t.key === 'api' ? { ...t, title: 'Another api' } : t)));
    const now = await world.read(before.run.id);
    expect(tasks.map((t) => t.key).filter((key) => taskOf(now, key).id === taskOf(before, key).id)).toEqual(['web', 'web-test', 'web-review']);
    expect(['api', 'api-test', 'api-review'].map((key) => taskOf(now, key).status)).toEqual(['open', 'open', 'open']);
    expect(now.tasks.filter((t) => t.dropped).map((t) => [t.plan.key, t.status])).toEqual([['api', 'done'], ['api-review', 'cancelled'], ['api-test', 'done']]);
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
    expect(events.filter((e) => e.derived === 'run').map((e) => e.about)).toEqual([run.id]);
    // Once in each transaction, however many doors change it there.
    await query('select internal.run_changed($1), internal.run_changed($1)', [run.id]);
    expect(await query(`select 1 from public.workspace_events where payload ->> 'id' = $1 and payload ->> 'derived' = 'run'`, [run.id])).toHaveLength(2);
  });
});

describe('482: reading', () => {
  it('a run, exactly as the contract has it', async () => {
    const product = await world.product('The shape', [world.task('api'), world.task('mine', { owner: world.space.otherId, needs: ['api'] })]);
    const started = await world.start(product, { baseRef: 'main', limits: { agents: 2 } });
    const [api, mine] = [taskOf(started, 'api'), taskOf(started, 'mine')];
    const session = await world.spawn(api.taskId);
    await world.session(session, 'running');
    const tryId = await world.tried(started.run.id, api.id, session);
    await world.noted(started.run.id, 'tell', `tell:${api.id}:1:time:x`, { task: api.id, n: 1, session });
    const pr = (await query(
      `with e as (insert into public.entities(space_id,kind,position,created_by) values($1,'pull_request',0,$2) returning id)
       insert into public.pull_requests(entity_id,space_id,url,repo,number,state,head_ref,head_sha) select id,$1,'https://github.com/example/shop/pull/7','example/shop',7,'draft','tm8/api','abc1234' from e returning entity_id id`,
      [world.space.spaceId, world.space.ownerId]))[0]!.id as string;
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'tracks',$4)`, [world.space.spaceId, api.taskId, pr, world.space.ownerId]);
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
        { id: api.id, taskId: api.taskId, plan: product.tasks[0]!, ownerKind: 'team_member', dropped: false, status: 'working', statusAt: ISO, said: 'a'.repeat(300),
          pulls: [{ id: pr, number: 7, state: 'draft', branch: 'tm8/api', head: 'abc1234' }], extraTries: 0, again: null, others: 0 },
        { id: mine.id, taskId: mine.taskId, plan: product.tasks[1]!, ownerKind: 'member', dropped: false, status: 'open', statusAt: ISO, said: null, pulls: [], extraTries: 0, again: null, others: 0 },
      ],
      tries: [{
        id: tryId, runTaskId: api.id, n: 1, hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: ISO, broughtBack: 0, outcome: null, said: null, endedAt: null,
        session: {
          id: session, process: 'unknown', began: true, outcome: 'open', endedKind: null, endedReason: null, endedAt: null, quietSince: null, writesSince: ISO,
          comeBack: null, comeBackSays: null, backAt: null, askedAt: ISO, answeredAt: null, folder: null,
        },
      }],
    };
    expect(await world.read(started.run.id)).toStrictEqual(expected);
    expect(await world.read(started.run.id, world.space.agent)).toStrictEqual(expected);
  });

  it('what a session is doing, how it ended, and what the come-back list says of that', async () => {
    const started = await world.start(await world.product('Sessions', [world.task('api')]));
    const task = taskOf(started, 'api');
    const session = await world.spawn(task.taskId);
    await world.tried(started.run.id, task.id, session);
    const now = async () => (await world.read(started.run.id)).tries[0]!.session!;
    expect(await now()).toMatchObject({ process: 'starting', began: false, quietSince: null, writesSince: null });
    // A warning that was only noted while the run watched did not reach anybody.
    await world.noted(started.run.id, 'tell', `tell:${task.id}:1:time:x`, { task: task.id, n: 1, acted: false });
    expect((await world.read(started.run.id)).tries[0]!.warnedAt).toBeNull();
    await world.session(session, 'running');
    await world.session(session, 'idle');
    expect(await now()).toMatchObject({ process: 'unknown', began: true, quietSince: ISO, writesSince: null });
    await world.session(session, 'failed', { kind: 'crashed', reason: 'It hit an error.' });
    expect(await now()).toMatchObject({ process: 'ended', endedKind: 'crashed', endedReason: 'It hit an error.', endedAt: ISO, quietSince: null, comeBack: null });

    const listed = async (state: string, reason: string | null) => query(
      `insert into public.session_comebacks(session_id,ended_at,start_id,was_working,state,reason,settled_at,listed_by)
       select $1, exited_at, (select max(id) from public.telemetry_starts), true, $2, $3, case when $2 <> 'waiting' then now() end, 'run' from public.work_sessions where entity_id = $1
       on conflict (session_id, ended_at) do update set state = excluded.state, reason = excluded.reason, settled_at = excluded.settled_at`, [session, state, reason]);
    await query(`insert into public.telemetry_starts(node_id,started_at,reason) values($1,now(),'first_start')`, [NODE]);
    await listed('waiting', 'This server is busy.');
    expect(await now()).toMatchObject({ comeBack: 'waiting', comeBackSays: 'This server is busy.', backAt: null });
    await listed('not_back', 'An hour went by.');
    expect(await now()).toMatchObject({ comeBack: 'not_back', comeBackSays: 'An hour went by.' });
    await listed('back', null);
    expect(await now()).toMatchObject({ comeBack: null, comeBackSays: null, backAt: ISO });
    // Where it works is for the server's own job.
    const folder = async () => (await world.job(async (q) => (await q('select public.read_run($1) r', [started.run.id]))[0]!.r as RunFacts)).tries[0]!.session!.folder;
    await query(`update public.work_sessions set workdir_path = '/srv/lanes/api' where entity_id = $1`, [session]);
    expect([(await now()).folder, await folder()]).toEqual([null, '/srv/lanes/api']);
  });

  it('counts who else works on a task, and says when a person answered an agent', async () => {
    const started = await world.start(await world.product('Others', [world.task('api')]));
    const task = taskOf(started, 'api');
    const [mine, theirs] = [await world.spawn(task.taskId), await world.spawn(task.taskId)];
    await world.tried(started.run.id, task.id, mine);
    const others = async () => taskOf(await world.read(started.run.id), 'api').others;
    expect(await others()).toBe(1);
    // The session of a try that is over counts as somebody else's, once somebody works in it again.
    await query(`update public.run_tries set outcome = 'timed_out', ended_at = now() where session_id = $1`, [mine]);
    expect(await others()).toBe(2);
    await world.session(theirs, 'exited');
    expect(await others()).toBe(1);

    const ask = async (over: Row = {}) => (await query(
      `insert into public.attention_requests(space_id,entity_id,reason,points,requested_by,source_session_id,action_type,origin,signal_key) values($1,$2,$3,40,$4,$5,$6,$7,$8) returning id`,
      [world.space.spaceId, task.taskId, cmid('why'), world.team.builder, mine, over.type ?? 'decide', over.signal ? 'system' : 'agent', over.signal ?? null]))[0]!.id as string;
    const asked = async () => { const { askedAt, answeredAt } = (await world.read(started.run.id)).tries[0]!.session!; return [askedAt, answeredAt]; };
    await ask({ type: 'fyi' });
    await ask({ signal: 'merge:somebody' });
    expect(await asked()).toEqual([null, null]);
    const [first, second] = [await ask(), await ask()];
    expect(await asked()).toEqual([ISO, null]);
    const settle = (id: string, by: string) => query(`update public.attention_requests set status = 'resolved', resolved_by = $2, resolved_at = now() where id = $1`, [id, by]);
    await settle(first, world.team.tester);
    expect(await asked()).toEqual([ISO, null]);
    await settle(second, world.space.otherId);
    expect(await asked()).toEqual([null, ISO]);
  });

  it('in a run that watches, the sessions that people started are its tries, and only the newest is open', async () => {
    const started = await world.start(await world.product('Watched', [world.task('api')]), { mode: 'watch' });
    const task = taskOf(started, 'api');
    const [first, second] = [await world.spawn(task.taskId), await world.spawn(task.taskId)];
    await world.noted(started.run.id, 'tell', `tell:${task.id}:2:time:x`, { task: task.id, n: 2, acted: false });
    const { tries, tasks } = await world.read(started.run.id);
    expect(tasks[0]!.others).toBe(0);
    expect(tries.map(({ session, ...t }) => ({ ...t, session: session!.id }))).toEqual([
      { id: null, runTaskId: task.id, n: 1, hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: null, broughtBack: 0, outcome: 'replaced', said: null, endedAt: tries[1]!.startedAt, session: first },
      { id: null, runTaskId: task.id, n: 2, hours: 3, startedAt: ISO, ending: null, endingAt: null, warnedAt: ISO, broughtBack: 0, outcome: null, said: null, endedAt: null, session: second },
    ]);
  });

  it('a task that somebody deleted is cancelled, and the plan still has it', async () => {
    const started = await world.start(await world.product('Lost task', [world.task('api')]));
    await world.space.remove(taskOf(started, 'api').taskId);
    expect((await world.read(started.run.id)).tasks).toMatchObject([{ dropped: false, status: 'cancelled', statusAt: ISO }]);
  });

  it('says that the plan was approved in other words, and that its person left', async () => {
    const product = await world.product('Other words', [world.task('api')]);
    const { run } = await world.start(product, { by: world.space.other });
    const facts = async () => { const read = await world.read(run.id); return { newPlan: read.newPlan, last: read.approvals[2]!.state, person: read.run.person?.name ?? null }; };
    await world.space.redraw(product.plan, { nodes: [{ id: 'api', spec: { kind: 'task', title: 'Another api' } }] });
    expect(await facts()).toEqual({ newPlan: false, last: 'changed', person: 'Oren' });
    await world.space.askForChanges(product.craft, 3, 'Not that');
    expect((await facts()).newPlan).toBe(false);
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
    await world.tried(one.run.id, one.tasks[0]!.id, mine, { node: 'node-a' });
    await world.tried(one.run.id, one.tasks[1]!.id, stopped, { node: 'node-b' });
    expect([await elsewhere(), await elsewhere('node-a')]).toEqual([before[0]! + 2, before[1]! + 1]);
    // In a run that was stopped, one whose session has ended waits without a place.
    await world.session(stopped, 'failed', { kind: 'stopped_by_operator' });
    expect(await elsewhere()).toBe(before[0]! + 2);
    await query(`update public.runs set state = 'stopped' where story_id = $1`, [one.run.id]);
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

    await world.space.approve(product.craft, 3);
    // A new layout and an id that a Run wrote are no change of what was approved, and its words are read from that version.
    await world.space.redraw(product.plan, { nodes: [{ id: 'api', ref: world.space.agentId, spec: { kind: 'task', title: 'Task api' } }] });
    expect((await source()).plan).toMatchObject({ version: 1, nodes: [{ id: 'api', spec: { kind: 'task', title: 'Task api' } }] });
    const { run } = await world.start(product, { version: 1 });
    expect((await source()).openRun).toEqual({ id: run.id, name: 'Run 1' });
    // Asked again, it is the plan as it is now.
    await world.space.askForChanges(product.craft, 3, 'Shorter');
    expect((await source()).plan).toMatchObject({ version: 2, nodes: [{ id: 'api', ref: world.space.agentId }] });

    const blank = await world.space.blank('Blank');
    const read = (await world.space.as(world.space.owner, (q) => q('select public.read_run_start($1) r', [blank])))[0]!.r as RunStartSource;
    expect(read).toMatchObject({ product: null, plan: null, openRun: null });
  });

  it('the runs of a craft, and the log of one, newest first and in pages', async () => {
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
  });
});

describe('482: who reads and writes the record', () => {
  it('nobody from another space reads anything, and is told the same as when there is none', async () => {
    const product = await world.product('Ours', [world.task('api')]);
    const { run, tasks } = await world.start(product);
    await world.tried(run.id, tasks[0]!.id);
    await query(`insert into public.user_profiles(identity_id,display_name) values('craft-far','Fay')`);
    const [{ id: elsewhere }] = (await query(`insert into public.spaces(name,created_by_identity) values('Elsewhere','craft-far') returning id`)) as [{ id: string }];
    await query(
      `with e as (insert into public.entities(id,space_id,kind,position,created_by) select id,$1::uuid,'member',0,id from (select internal.new_id() id) made returning id)
       insert into public.members(entity_id,space_id,identity_id,role,display_name) select id,$1::uuid,'craft-far','owner','Fay' from e`, [elsewhere]);
    // Somebody at home in another space, somebody in none, and nobody.
    const strangers: Caller[] = ['craft-far', 'craft-none', ''].map((identityId) => ({ identityId, authKind: 'browser' }));
    for (const [read, id] of [['read_run', run.id], ['read_run_log', run.id], ['list_runs', product.craft], ['read_run_start', product.craft]]) {
      const of = (by: Caller, target: string) => world.space.as(by, (q) => q(`select public.${read}($1)`, [target]));
      const none = await refusal(of(world.space.owner, randomUUID()));
      expect(none).toMatchObject({ code: 'P0002' });
      expect(await refusal(of(world.space.owner, world.space.agentId)), read).toEqual(none);
      for (const by of strangers) expect(await refusal(of(by, id!)), `${read}, ${by.identityId}`).toEqual(none);
    }
    for (const table of ['runs', 'run_tasks', 'run_tries', 'run_log']) {
      const rows = (by: Caller) => world.space.as(by, (q) => q(`select 1 from public.${table}`));
      expect((await rows(world.space.other)).length, table).toBeGreaterThan(0);
      for (const by of strangers) expect(await rows(by), `${table}, ${by.identityId}`).toEqual([]);
    }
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
    // The run goes with its story, and takes its lines along.
    await query('delete from public.entities where id = $1', [run.id]);
    expect(await query('select 1 from public.run_log where run_id = $1 union all select 1 from public.run_tasks where run_id = $1', [run.id])).toEqual([]);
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
    const task = ((await space.door('create_task', space.spaceId, 'Its own task', null, '', '{}', null, null, 'medium', '[]', null, null, null, null, 'attached_to')).entity as { id: string }).id;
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
    await world.tried(run.id, tasks[0]!.id, await world.spawn(tasks[0]!.taskId));
    const purge = spawnSync(psqlPath(), ['--no-psqlrc', '-q', '-v', `space_a=${world.space.spaceId}`, '-v', `space_b=${world.space.spaceId}`, '-v', 'identity=craft-owner',
      world.db.url, '-f', join(REPO_ROOT, 'scripts/purge-spaces.sql'), '-c', 'commit'], { encoding: 'utf8' });
    expect([purge.status, purge.stderr.split('\n').filter((line) => line.includes('ERROR'))]).toEqual([0, []]);
    expect([await count('runs'), await count('run_tasks'), await count('run_tries'), await count('run_log')]).toEqual([0, 0, 0, 0]);
    expect(await query('select 1 from public.spaces where id = $1', [world.space.spaceId])).toEqual([]);
  });
});
