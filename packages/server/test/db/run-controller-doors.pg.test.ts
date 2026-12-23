/**
 * 483 against a real Postgres, through the real claim binding: the doors of the job that runs a build plan. What it may
 * do at most is held here, and every step can be repeated.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { RunAsk, RunFacts, RunLimits, RunPlanTask } from '@tm8/contract';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { cmid, type Row } from './craft-space.js';
import { NODE, RunWorld, type Product } from './run-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: RunWorld;
let db: Db;
beforeAll(async () => {
  world = await RunWorld.create('run_doors');
  db = createDb(world.db.url, { max: 8 });
  await query(`insert into public.accounts(identity_id,username,display_name) values('craft-owner','craft-owner','Olive')`);
});
afterAll(async () => {
  await db?.end();
  await world?.destroy();
}, 30_000);

const ISO = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown as string;
const query = <R extends Row = Row>(sql: string, params: unknown[] = []) => world.db.query<R>(sql, params);
/** The server's own job: it names nobody. */
const JOB: DbClaims = { backgroundJob: 'runs.controller', requestId: 'run-controller' };
const job = <T = unknown>(door: string, ...args: unknown[]) => db.rpc<T>(JOB, door, args);
const json = (value: unknown) => JSON.stringify(value);
const read = (run: string) => job<RunFacts>('read_run', run, NODE);
const lines = (run: string, what: string) => query<{ key: string; why: string; n: number | null }>('select key, why, n from public.run_log where run_id = $1 and what = $2 order by id', [run, what]);
const lastSeq = async () => Number((await query('select last_seq from public.space_event_seq where space_id = $1', [world.space.spaceId]))[0]!.last_seq);

interface Going { product: Product; run: string; id: (key: string) => string; task: (key: string) => string }
/** A run that acts, of a product of its own. `id` is the run's task, `task` the tm8 task. */
async function going(title: string, tasks: RunPlanTask[], over: { limits?: Partial<RunLimits>; mode?: 'watch' | 'act' } = {}): Promise<Going> {
  const product = await world.product(title, tasks);
  const facts = await world.start(product, over);
  const of = (key: string) => facts.tasks.find((t) => t.plan.key === key)!;
  return { product, run: facts.run.id, id: (key) => of(key).id, task: (key) => of(key).taskId };
}
interface Claim { claimed: boolean; reason?: string; tryId?: string; n?: number }
const claim = (runTask: string, slots = 100, node = NODE) => job<Claim>('claim_run_try', runTask, node, slots, 'It is its turn.');
/** A claim that has to go through. */
const claimed = async (runTask: string): Promise<string> => {
  const got = await claim(runTask);
  expect(got).toMatchObject({ claimed: true });
  return got.tryId!;
};
const settle = (tryId: string, outcome: string, said = 'So it ended.') => job<boolean>('settle_run_try', tryId, outcome, said);
/** These people have left the space. After each test they are back. */
const left = (...members: string[]) => query(`update public.members set status = 'left', left_at = now() where entity_id = any($1)`, [members]);
afterEach(() => query(`update public.members set status = 'active', left_at = null where status = 'left'`));
const state = (run: string, to: string) => query('update public.runs set state = $2, state_at = clock_timestamp() where story_id = $1', [run, to]);

describe('483: a try begins', () => {
  it('two claims at once give one try, and the run says so once', async () => {
    const { run, id } = await going('Two claims', [world.task('api')]);
    const got: Claim[] = [];
    await world.space.together(...[1, 2].map(() => async () => { got.push(await claim(id('api'))); }));
    expect(got).toEqual([{ claimed: true, tryId: expect.any(String), n: 1 }, { claimed: false, reason: 'taken' }]);
    expect((await read(run)).tries).toMatchObject([{ id: got[0]!.tryId, runTaskId: id('api'), n: 1, hours: 3, startedAt: ISO, outcome: null, session: null }]);
    expect(await lines(run, 'start')).toEqual([{ key: `start:${id('api')}:1`, why: 'It is its turn.', n: 1 }]);
    expect(await query('select person_id, node_id from public.run_tries where run_id = $1', [run])).toEqual([{ person_id: world.space.ownerId, node_id: NODE }]);
  });

  it('not beyond the agents of the run, and not beyond the places of the server, which runs share', async () => {
    const a = await going('Its limit', ['a', 'b', 'c'].map((key) => world.task(key)), { limits: { agents: 2 } });
    for (const key of ['a', 'b']) expect((await claim(a.id(key))).claimed).toBe(true);
    expect(await claim(a.id('c'))).toEqual({ claimed: false, reason: 'limit' });

    const [b, c] = [await going('One place, first', [world.task('x')]), await going('One place, second', [world.task('x')])];
    const got: Claim[] = [];
    const node = 'a-server-of-its-own';
    await world.space.together(...[b, c].map(({ id }) => async () => { got.push(await claim(id('x'), 1, node)); }));
    expect(got.map((g) => g.reason ?? 'claimed')).toEqual(['claimed', 'room']);
    expect((await claim(c.id('x'), 1, 'another-server')).claimed).toBe(true);
    // Its own agents take places as well.
    const alone = await going('One place, alone', [world.task('x'), world.task('y')]);
    expect([await claim(alone.id('x'), 1, 'a-small-server'), await claim(alone.id('y'), 1, 'a-small-server')]).toMatchObject([{ claimed: true }, { claimed: false, reason: 'room' }]);
  });

  /** By the answer. What comes after a comma says how it came to that. */
  const NOT: Record<string, (on: Going) => Promise<unknown>> = {
    held: ({ run }) => state(run, 'paused'),
    watching: ({ run }) => query(`update public.runs set mode = 'watch' where story_id = $1`, [run]),
    // Somebody takes an approval back between the reading and the claim.
    approval: ({ product }) => world.space.askForChanges(product.craft, 1, 'Not like this'),
    plan: async ({ product }) => {
      await world.space.redraw(product.plan, { nodes: [{ id: 'api', spec: { kind: 'task', title: 'Something else' } }] });
      await world.space.approve(product.craft, 3);
    },
    'person, there is none': ({ run }) => query('update public.runs set person_id = null where story_id = $1', [run]),
    'person, who has left': async ({ run }) => { await query('update public.runs set person_id = $2 where story_id = $1', [run, world.space.otherId]); await left(world.space.otherId); },
    dropped: ({ id }) => query('update public.run_tasks set dropped_at = now() where id = $1', [id('api')]),
    limit: async ({ run, id }) => { await query('update public.runs set agents = 1 where story_id = $1', [run]); await claimed(id('web')); },
  };
  it.each(Object.keys(NOT))('looks again at everything, and answers "%s"', async (why) => {
    const on = await going(`Not now: ${why}`, [world.task('api'), world.task('web')]);
    await NOT[why]!(on);
    expect(await claim(on.id('api'))).toEqual({ claimed: false, reason: why.split(',')[0] });
    expect(await query('select 1 from public.run_tries where run_task_id = $1', [on.id('api')])).toEqual([]);
  });

  it('not when the run was stopped, finished or deleted meanwhile', async () => {
    const { run, id } = await going('Over', [world.task('api')]);
    for (const to of ['stopped', 'finished']) {
      await state(run, to);
      expect(await claim(id('api'))).toEqual({ claimed: false, reason: 'held' });
    }
    await state(run, 'running');
    await world.space.remove(run);
    expect(await claim(id('api'))).toEqual({ claimed: false, reason: 'held' });
  });

  it('not when somebody dealt with the task meanwhile, or is at work on it', async () => {
    const { id, task } = await going('Dealt with', [world.task('api')]);
    // `working`, moved there by hand: whoever did that has taken it on.
    for (const to of ['working', 'blocked', 'in_review', 'cancelled', 'done'] as const) {
      await world.work(task('api'), to);
      expect(await claim(id('api')), to).toEqual({ claimed: false, reason: 'status' });
      await world.work(task('api'), 'open');
    }
    const session = await world.spawn(task('api'));
    expect(await claim(id('api'))).toEqual({ claimed: false, reason: 'taken' });
    await world.session(session, 'failed');
    expect((await claim(id('api'))).claimed).toBe(true);
    const gone = await going('Deleted task', [world.task('api')]);
    await world.space.remove(gone.task('api'));
    expect(await claim(gone.id('api'))).toEqual({ claimed: false, reason: 'status' });
  });

  it('again by itself only after what another agent can repair, and as often as the run allows', async () => {
    const { run, id } = await going('Tries', ['a', 'b', 'c'].map((key) => world.task(key)), { limits: { tries: 2 } });
    // These cost no try.
    for (const outcome of ['not_started', 'no_login', 'replaced']) await settle(await claimed(id('a')), outcome);
    for (const outcome of ['gave_back', 'lost']) await settle(await claimed(id('a')), outcome);
    expect(await claim(id('a'))).toEqual({ claimed: false, reason: 'tries' });
    for (const outcome of ['done', 'handed_over', 'blocked', 'timed_out', 'ended_by_hand']) {
      await query('delete from public.run_tries where run_task_id = $1', [id('b')]);
      await settle(await claimed(id('b')), outcome);
      expect(await claim(id('b')), outcome).toEqual({ claimed: false, reason: 'tries' });
    }
    expect((await read(run)).tries.filter((t) => t.runTaskId === id('a')).map((t) => t.n)).toEqual([1, 2, 3, 4, 5]);
    await settle(await claimed(id('c')), 'lost');
    expect((await claim(id('c'))).claimed, 'lost, and one try is left').toBe(true);
  });

  it('once more after a person said "try again", also when somebody lowers the limit after it', async () => {
    const { run, id } = await going('Again', [world.task('api')], { limits: { tries: 2 } });
    for (const outcome of ['lost', 'lost']) await settle(await claimed(id('api')), outcome);
    const again = (at: string) => query(`update public.run_tasks set again_at = ${at} where id = $1`, [id('api')]);
    await again(`now() - interval '1 hour'`);
    expect(await claim(id('api')), 'said before the last one ended').toEqual({ claimed: false, reason: 'tries' });
    await query('update public.runs set tries = 1 where story_id = $1', [run]);
    await again('clock_timestamp()');
    await settle(await claimed(id('api')), 'ended_by_hand');
    expect(await claim(id('api')), 'it is good for one').toEqual({ claimed: false, reason: 'tries' });
  });

  /** `a`, `b`, … as commits. */
  const commit = (letter: string) => letter.repeat(40);
  const judge = (runTask: string, of: string | null) => job<Claim>('claim_run_try', runTask, NODE, 100, 'Another commit is to be judged.', of);
  /** A test or a review of this commit, from the claim to its end. */
  async function judged(on: Going, key: string, of: string | null, outcome = 'done'): Promise<string> {
    const got = await judge(on.id(key), of);
    expect(got, `${of}`).toMatchObject({ claimed: true });
    if (outcome === 'done') await world.work(on.task(key), 'done');
    await settle(got.tryId!, outcome);
    return got.tryId!;
  }

  it('again for a test that is done, when another commit is to be judged: its task is open once more, without its ticks', async () => {
    const on = await going('Another commit', world.part('api'));
    const test = async () => { const facts = await read(on.run); return { status: facts.tasks.find((t) => t.id === on.id('api-test'))!.status, commits: facts.tries.map((t) => [t.n, t.commit]) }; };
    await judged(on, 'api-test', commit('A'));
    // That commit, or none that is known.
    for (const same of [commit('a'), commit('A'), null]) expect(await judge(on.id('api-test'), same), `${same}`).toEqual({ claimed: false, reason: 'status' });
    const criteria = [{ id: 'c1', text: 'It works', done: true, doneBy: world.team.tester, doneAt: '2026-12-01T10:00:00Z' }, { id: 'c2', text: 'It is quick', done: false }];
    await query('update public.tasks set acceptance_criteria = $2 where entity_id = $1', [on.task('api-test'), json(criteria)]);
    expect(await judge(on.id('api-test'), commit('B'))).toMatchObject({ claimed: true, n: 2 });
    expect(await test()).toEqual({ status: 'open', commits: [[1, commit('a')], [2, commit('b')]] });
    expect(await query('select acceptance_criteria c from public.tasks where entity_id = $1', [on.task('api-test')])).toEqual([{ c: [{ id: 'c1', text: 'It works', done: false }, { id: 'c2', text: 'It is quick', done: false }] }]);
    expect(await query(`select actor_id, summary from public.activity where entity_id = $1 order by created_at desc, id desc limit 1`, [on.task('api-test')])).toEqual([{ actor_id: null, summary: { status: 'open', via: 'run' } }]);

    // A build is not judged. It is done once.
    await judged(on, 'api', null);
    expect(await judge(on.id('api'), commit('b'))).toEqual({ claimed: false, reason: 'status' });
    // Not for a test that somebody deleted, and not while an agent is still at work on it.
    await judged(on, 'api-review', commit('a'));
    const session = await world.spawn(on.task('api-review'));
    expect(await judge(on.id('api-review'), commit('b'))).toEqual({ claimed: false, reason: 'taken' });
    await world.session(session, 'exited');
    await world.space.remove(on.task('api-review'));
    expect(await judge(on.id('api-review'), commit('b'))).toEqual({ claimed: false, reason: 'status' });
  });

  it('for a test that a person finished, or whose commit nobody knew, and for the commit of the last one that finished it', async () => {
    const on = await going('By hand', [...world.part('api'), ...world.part('web')]);
    await world.work(on.task('api-test'), 'done');
    await judged(on, 'api-test', commit('a'));
    // Its agent put it in review, and a person finished it.
    const second = await judge(on.id('api-test'), commit('b'));
    await settle(second.tryId!, 'handed_over');
    await world.work(on.task('api-test'), 'done');
    expect(await judge(on.id('api-test'), commit('b'))).toEqual({ claimed: false, reason: 'status' });
    // Back to the commit before that, for example after a force push.
    await judged(on, 'api-test', commit('a'));

    await judged(on, 'web-test', null);
    await judged(on, 'web-test', commit('a'));
    // One that was lost finished nothing, so nobody has judged that commit when a person finishes the task.
    await judged(on, 'web-review', commit('a'));
    await judged(on, 'web-review', commit('b'), 'lost');
    await world.work(on.task('web-review'), 'done');
    await judged(on, 'web-review', commit('b'));
  });

  it('not more often than the run allows, whatever it took to finish it, unless a person said "try again"', async () => {
    const on = await going('Many commits', world.part('api'), { limits: { tries: 2 } });
    const again = () => query('update public.run_tasks set again_at = clock_timestamp() where id = $1', [on.id('api-test')]);
    for (const outcome of ['lost', 'gave_back']) await judged(on, 'api-test', commit('a'), outcome);
    expect(await judge(on.id('api-test'), commit('a'))).toEqual({ claimed: false, reason: 'tries' });
    await again();
    await judged(on, 'api-test', commit('a'));
    await judged(on, 'api-test', commit('b'));
    expect(await judge(on.id('api-test'), commit('c'))).toEqual({ claimed: false, reason: 'tries' });
    await again();
    await judged(on, 'api-test', commit('c'));
    expect(await judge(on.id('api-test'), commit('d'))).toEqual({ claimed: false, reason: 'tries' });
    await query('update public.run_tasks set extra_tries = 2 where id = $1', [on.id('api-test')]);
    await judged(on, 'api-test', commit('d'));
  });

  it('waits for nobody who has the task in that moment: the next tick judges it', async () => {
    const on = await going('Busy', world.part('api'));
    await judged(on, 'api-test', commit('a'));
    for (const row of ['public.entities where id', 'public.tasks where entity_id']) {
      await world.db.transaction(async (client) => {
        await client.query(`select 1 from ${row} = $1 for update`, [on.task('api-test')]);
        expect(await judge(on.id('api-test'), commit('b')), row).toEqual({ claimed: false, reason: 'taken' });
      });
    }
    const { space } = world;
    const test = on.task('api-test');
    const other = await world.loose('Something else');
    /** What somebody does at that moment, and whether it is still to be judged when they were first. */
    const others: Record<string, [does: () => Promise<unknown>, judged?: boolean]> = {
      'opens it': [() => world.work(test, 'open'), false], 'deletes it': [() => space.remove(test), false], 'starts an agent on it': [() => world.spawn(test)],
      'writes on it': [() => space.as(space.owner, (q) => q('select public.w2_post_message_batch(array[$1]::uuid[],$2,null,$3,$3,null,null,$4)', [test, 'A word', [], cmid('word')])), true],
      'links it': [() => query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'relates_to',$4) on conflict do nothing`, [space.spaceId, test, other, space.ownerId]), true],
    };
    let letter = 'b'.charCodeAt(0);
    for (const [name, [does, judged]] of Object.entries(others)) {
      for (const first of ['the run', 'they']) {
        const next = commit(String.fromCharCode(letter += 1));
        let got: Claim | undefined;
        const both = [async () => { got = await judge(on.id('api-test'), next); }, does];
        expect(await space.together(...(first === 'the run' ? both : both.reverse())), `${name}, ${first} first`).toEqual(['done', 'done']);
        if (first === 'they' && judged !== undefined) expect(got, name).toMatchObject(judged ? { claimed: true } : { claimed: false, reason: 'taken' });
        // As it was before the next one.
        if (name === 'deletes it') await space.restore(test);
        await query(`update public.run_tries set outcome = 'not_started', ended_at = now() where run_id = $1 and outcome is null`, [on.run]);
        for (const { id } of await query(`select ws.entity_id id from public.edges w join public.work_sessions ws on ws.entity_id = w.src_id where w.dst_id = $1 and ws.status not in ('exited','failed')`, [on.task('api-test')])) await world.session(id as string, 'exited');
        await query('update public.tasks set work_status = $2 where entity_id = $1 and work_status <> $2', [on.task('api-test'), 'open']);
        await world.work(on.task('api-test'), 'done');
      }
    }
  });
});

describe('483: the session of a try', () => {
  const session = async (tryId: string) => (await query('select session_id from public.run_tries where id = $1', [tryId]))[0]!.session_id as string | null;

  it('is the agent that was started for it, and nobody else\'s', async () => {
    const { run, id, task } = await going('Whose', [world.task('api'), world.task('web')]);
    const early = await world.spawn(task('api'));
    await world.session(early, 'failed');
    const tryId = await claimed(id('api'));
    const loop = ((await world.space.door('create_loop', world.space.spaceId, 'Report', null, 'every 10m', world.team.builder, null, '', '{}', true, null, null, null)).entity as { id: string }).id;
    const wrong: Record<string, string> = {
      'made before the claim': early,
      'on another task': await world.spawn(task('web')),
      'with another teammate': await world.spawn(task('api'), world.team.tester),
      'of another person': await world.spawn(task('api'), undefined, { by: world.space.other }),
      // It carries the name of the person its launcher works for.
      'started by an agent of the same person': await world.spawn(task('api'), undefined, { parent: await world.spawn(task('web')) }),
      'started by a loop of the same person': await world.spawn(task('api'), undefined, { loop }),
      'not a session at all': task('api'),
    };
    for (const [why, other] of Object.entries(wrong)) {
      await expect(job('record_run_try', tryId, other), why).rejects.toMatchObject({ code: 'invariant_violation', details: { reason: 'not_its_session' } });
    }
    expect(await job('recover_run_tries', run)).toBe(0);
    expect(await session(tryId)).toBeNull();

    const mine = await world.spawn(task('api'));
    await job('record_run_try', tryId, mine);
    await job('record_run_try', tryId, mine);
    expect(await session(tryId)).toBe(mine);
    await expect(job('record_run_try', tryId, await world.spawn(task('api')))).rejects.toMatchObject({ details: { reason: 'not_its_session' } });
  });

  it('is found again when the server went down before it was noted, and is not taken from another try', async () => {
    const { run, id, task } = await going('Lost and found', [world.task('api'), world.task('web')]);
    expect(await job('recover_run_tries', run)).toBe(0);
    const first = await claimed(id('api'));
    const mine = await world.spawn(task('api'));
    const helper = await world.spawn(task('api'), undefined, { parent: mine });
    expect(await job('recover_run_tries', run)).toBe(1);
    expect(await job('recover_run_tries', run)).toBe(0);
    expect(await session(first)).toBe(mine);
    for (const over of [mine, helper]) await world.session(over, 'failed');
    await settle(first, 'lost');
    // The first agent is still in the graph, at work on the same task. The next try does not get it.
    await query('update public.entities set created_at = clock_timestamp() + interval \'1 hour\' where id = $1', [mine]);
    const second = await claimed(id('api'));
    expect(await job('recover_run_tries', run)).toBe(0);
    await settle(second, 'not_started');
    await expect(job('record_run_try', second, await world.spawn(task('api')))).rejects.toMatchObject({ details: { reason: 'not_its_session' } });
  });

  it('is the first of two that could be it: the other one was started by hand after it', async () => {
    const { run, id, task } = await going('Two could be it', [world.task('api')]);
    const its = await claimed(id('api'));
    const [mine] = [await world.spawn(task('api')), await world.spawn(task('api'))];
    // Another run finds its own.
    const beside = await going('Beside it', [world.task('api')]);
    const theirs = await claimed(beside.id('api'));
    await world.spawn(beside.task('api'));
    expect(await job('recover_run_tries', run)).toBe(1);
    expect([await session(its), await session(theirs)]).toEqual([mine, null]);
  });
});

describe('483: a try ends', () => {
  it('with the mark that it was the run, once for each Stop, and with one outcome', async () => {
    const { run, id, task } = await going('Ends', [world.task('api')]);
    const tryId = await claimed(id('api'));
    const mine = await world.spawn(task('api'));
    await job('record_run_try', tryId, mine);
    const now = async () => (await read(run)).tries[0]!;
    await job('mark_run_try_ending', tryId, 'time', 'Its 3 hours were over.');
    await job('mark_run_try_ending', tryId, 'time', 'Its 3 hours were over.');
    expect(await now()).toMatchObject({ ending: 'time', endingAt: ISO, outcome: null });
    expect(await lines(run, 'end')).toEqual([{ key: `end:${id('api')}:1:time`, why: 'Its 3 hours were over.', n: 1 }]);

    for (let n = 0; n < 2; n += 1) {
      await state(run, 'stopped');
      await job('mark_run_try_ending', tryId, 'stop', 'The run was stopped.');
      await job('mark_run_try_ending', tryId, 'stop', 'The run was stopped.');
    }
    const stops = (await lines(run, 'end')).slice(1).map((l) => l.key);
    expect(stops).toEqual([expect.stringContaining(`end:${id('api')}:1:stop:`), `end:${id('api')}:1:stop:${(await read(run)).run.stateAt}`]);

    expect(await settle(tryId, 'timed_out', 'It took more than 3 hours.')).toBe(true);
    expect(await settle(tryId, 'lost', 'A second word.')).toBe(false);
    await job('mark_run_try_ending', tryId, 'lost', 'Too late.');
    expect(await now()).toMatchObject({ outcome: 'timed_out', said: 'It took more than 3 hours.', endedAt: ISO, ending: 'stop' });
    expect(await lines(run, 'settle')).toEqual([{ key: `settle:${id('api')}:1`, why: 'It took more than 3 hours.', n: 1 }]);
    expect((await lines(run, 'end')).length).toBe(3);
  });

  describe('and its agent comes back over the list of 480', () => {
    const HOURS = 5;
    /** A server that has been up for hours, and an agent of a run on it whose process has just ended. */
    async function ended(node: string, over: { kind?: string; ending?: string } = {}) {
      const on = await going(`Back on ${node}`, [world.task('api')]);
      const [, { id: start }] = (await query(
        `insert into public.telemetry_starts(node_id,started_at,reason) select $1, now() - make_interval(hours => h), 'requested' from unnest(array[$2::int * 2, $2::int]) h returning id`, [node, HOURS])) as [unknown, { id: number }];
      const tryId = await claimed(on.id('api'));
      const mine = await world.spawn(on.task('api'));
      await job('record_run_try', tryId, mine);
      await query(
        `insert into public.auth_sessions(account_id,kind,acting_as_team_member_id,work_session_id,token_hash,expires_at,space_id)
         select id, 'agent', $2, $1, $4, now() + interval '1 day', $3 from public.accounts where identity_id = 'craft-owner'`, [mine, world.team.builder, world.space.spaceId, randomBytes(32).toString('hex')]);
      await world.session(mine, 'running');
      if (over.ending) await job('mark_run_try_ending', tryId, over.ending, 'The run ended it.');
      await world.session(mine, 'failed', { kind: over.kind ?? 'crashed', reason: 'It hit an error.' });
      const facts = async () => (await read(on.run)).tries[0]!;
      const next = () => db.rpc<{ sessionId: string; identityId: string; wasWorking: boolean }[]>({ backgroundJob: 'execution.come-back', requestId: 'come-back' }, 'next_session_comebacks', [node, 10]);
      return { ...on, node, start, tryId, mine, facts, next, bring: () => job<boolean>('list_run_comeback', tryId, node, 'It hit an error.') };
    }

    it('once for one ending, as itself, and nobody speaks of a restart', async () => {
      const on = await ended('up-for-hours');
      const at = (await on.facts()).session!.endedAt;
      expect([await on.bring(), await on.bring()]).toEqual([true, true]);
      expect(await on.facts()).toMatchObject({ broughtBack: 1, ending: null, session: { comeBack: 'waiting' } });
      expect(await query('select start_id, listed_by from public.session_comebacks where session_id = $1', [on.mine])).toEqual([{ start_id: on.start, listed_by: 'run' }]);
      expect(await lines(on.run, 'bring_back')).toEqual([{ key: `bring_back:${on.mine}:${at}`, why: 'It hit an error.', n: 1 }]);
      // Given out hours after the server started, for the person it works for, to go on with its work.
      expect(await on.next()).toEqual([expect.objectContaining({ sessionId: on.mine, identityId: 'craft-owner', wasWorking: true })]);
      const said = async () => (await query('select ended_reason from public.work_sessions where entity_id = $1', [on.mine]))[0]!.ended_reason;
      expect(await said()).toBe('It hit an error.');
      await query(`update public.session_comebacks set state = 'back', settled_at = now() where session_id = $1`, [on.mine]);
      expect((await on.facts()).session).toMatchObject({ comeBack: null, backAt: ISO });
      // Observe counts what restarts ended and brought back. This is neither.
      const [observed] = await query(`select internal.telemetry_restarts(null, now() - interval '1 day', now(), true, $1) r`, [on.node]);
      expect((observed!.r as Row[]).map((r) => r.cameBack)).toEqual([0, 0]);
      expect(await said()).toBe('It hit an error.');
    });

    it('after a Stop it did not end by itself, and that does not count', async () => {
      const on = await ended('after-a-stop', { kind: 'stopped_by_operator', ending: 'stop' });
      expect((await on.facts()).ending).toBe('stop');
      expect(await on.bring()).toBe(true);
      expect(await on.facts()).toMatchObject({ broughtBack: 0, ending: null, endingAt: null, session: { comeBack: 'waiting' } });
      expect((await on.next()).map((n) => n.sessionId)).toEqual([on.mine]);
    });

    it('not when nobody will bring it back, and says so', async () => {
      const on = await ended('nobody');
      expect(await job('list_run_comeback', on.tryId, 'a-server-without-a-start', 'x')).toBe(false);
      await query(`insert into internal.node_policy(key,value) values('sessions_come_back','off') on conflict (key) do update set value = 'off'`);
      expect(await on.bring()).toBe(false);
      await query(`update internal.node_policy set value = 'on' where key = 'sessions_come_back'`);
      expect((await on.facts()).broughtBack).toBe(0);
      // The list gave up on this ending, and had brought it back from the one before.
      await on.bring();
      await query(`update public.session_comebacks set state = 'not_back', reason = 'An hour went by.' where session_id = $1`, [on.mine]);
      await query(`insert into public.session_comebacks(session_id,ended_at,start_id,was_working,state,settled_at) select session_id, ended_at - interval '1 hour', start_id, true, 'back', now() from public.session_comebacks where session_id = $1`, [on.mine]);
      expect(await on.bring()).toBe(false);
      const over = await ended('over');
      await settle(over.tryId, 'lost');
      expect(await over.bring()).toBe(false);
      expect(await query('select 1 from public.session_comebacks where session_id = $1', [over.mine])).toEqual([]);
      const alive = await going('Alive', [world.task('api')]);
      const tryId = await claimed(alive.id('api'));
      expect(await job('list_run_comeback', tryId, on.node, 'x'), 'no session yet').toBe(false);
      const lives = await world.spawn(alive.task('api'));
      await job('record_run_try', tryId, lives);
      expect(await job('list_run_comeback', tryId, on.node, 'x'), 'its process lives').toBe(false);
      await world.session(lives, 'exited');
      expect(await job('list_run_comeback', tryId, on.node, 'x')).toBe(true);
    });
  });
});

describe('483: what a person is asked', () => {
  const ask = (over: Partial<RunAsk> = {}): RunAsk => (
    { about: 'blocked', runTaskId: null, pullId: null, commit: null, says: 'It cannot go on.', level: 'normal', action: 'unblock', since: new Date(Date.now() - 60_000).toISOString(), memberId: null, ...over });
  const sync = (run: string, ...asks: RunAsk[]) => job<number>('sync_run_asks', run, json(asks));
  const asked = (entity: string): Promise<Row[]> => query(
    `select reason, assignee_id, requested_by, signal_key, level, points, action_type, origin, source_session_id from public.attention_requests where entity_id = $1 and status in ('open','acknowledged') order by created_at`, [entity]);
  const put = async (entity: string, status: 'resolved' | 'dismissed') => {
    const [open] = await query<{ id: string; version: number }>(`select id, version from public.attention_requests where entity_id = $1 and status = 'open'`, [entity]);
    await world.space.door('update_attention_request', open!.id, open!.version, null, null, status, null, null);
  };
  const [HEAD, NEXT] = ['a1'.repeat(20), 'c3'.repeat(20)];
  /** The watcher reads another commit on GitHub. */
  const push = (pr: string, head: string) => db.rpc({ identityId: 'craft-owner', nodeAdmin: false, backgroundJob: 'tracking.forge-watcher' }, 'apply_pull_request_facts', [pr, null, 'open', head, null, null, null, 'clean']);
  /** An agent asks a person to merge. */
  const request = (pr: string, session: string | null = null) => world.space.as({ ...world.space.agent, actorId: world.team.builder, ...(session ? { workSessionId: session } : {}) },
    (q) => q('select public.request_pull_request_merge($1,$2,$3)', [pr, HEAD, session]));

  it('is asked once, in new words when they change, and no longer when the reason is gone; after that it can be asked again', async () => {
    const { run, id, task } = await going('Asked', [world.task('api')]);
    const blocked = ask({ runTaskId: id('api') });
    const moved = async () => (await query('select activity_at from public.entities where id = $1', [task('api')]))[0]!.activity_at as Date;
    const [before, seq] = [await moved(), await lastSeq()];
    expect([await sync(run, blocked), await sync(run, blocked)]).toEqual([1, 0]);
    // The task moves up, and open screens read the run again.
    expect((await moved()).getTime()).toBeGreaterThan(before.getTime());
    expect(await query(`select 1 from public.workspace_events where space_id = $1 and seq > $2 and payload ->> 'derived' = 'run' and payload ->> 'id' = $3`, [world.space.spaceId, seq, run])).toHaveLength(1);
    expect(await asked(task('api'))).toEqual([{
      reason: 'It cannot go on.', assignee_id: world.space.ownerId, requested_by: world.team.builder, signal_key: `run:${id('api')}:blocked`,
      level: 'normal', points: 40, action_type: 'unblock', origin: 'system', source_session_id: null,
    }]);
    expect(await lines(run, 'ask')).toEqual([{ key: `ask:${id('api')}:blocked:${blocked.since}`, why: 'It cannot go on.', n: null }]);
    // Somebody has seen it. It is the same one all the same.
    await query(`update public.attention_requests set status = 'acknowledged' where entity_id = $1`, [task('api')]);
    expect(await sync(run, blocked)).toBe(0);
    expect(await sync(run, { ...blocked, says: ` It needs a login.${'!'.repeat(600)}` })).toBe(1);
    expect((await asked(task('api'))).map((r) => r.reason)).toEqual([`It needs a login.${'!'.repeat(483)}`]);
    expect([await sync(run), await sync(run)]).toEqual([1, 0]);
    expect(await asked(task('api'))).toEqual([]);
    expect(await sync(run, blocked)).toBe(1);
    expect(await query('select status, resolved_at is not null as ended from public.attention_requests where entity_id = $1 order by created_at', [task('api')])).toEqual([{ status: 'cleared', ended: true }, { status: 'open', ended: false }]);
  });

  it('is not asked again after a person put it away, until there is a new reason', async () => {
    const { run, id, task } = await going('Put away', [world.task('api')]);
    const quiet = ask({ about: 'quiet', runTaskId: id('api') });
    for (const status of ['resolved', 'dismissed'] as const) {
      const since = new Date().toISOString();
      expect(await sync(run, { ...quiet, since })).toBe(1);
      await put(task('api'), status);
      expect(await sync(run, { ...quiet, since })).toBe(0);
      expect(await asked(task('api'))).toEqual([]);
    }
  });

  it('asks the run\'s person, the one who is named, or the craft\'s owner; on the task, or on the run\'s story', async () => {
    const product = await world.product('Whom', [world.task('api'), world.task('mine', { owner: world.space.ownerId })]);
    const facts = await world.start(product, { by: world.space.other });
    const [api, mine] = ['api', 'mine'].map((key) => facts.tasks.find((t) => t.plan.key === key)!) as [RunFacts['tasks'][number], RunFacts['tasks'][number]];
    const asks = [
      ask({ about: 'look', runTaskId: api.id, action: 'review' }), ask({ about: 'yours', runTaskId: mine.id, memberId: world.space.ownerId }),
      ask({ about: 'room', level: 'high', says: 'No new agent starts.' }),
    ];
    await sync(facts.run.id, ...asks);
    expect(await asked(api.taskId)).toMatchObject([{ assignee_id: world.space.otherId, action_type: 'review' }]);
    expect(await asked(mine.taskId)).toMatchObject([{ assignee_id: world.space.ownerId, requested_by: world.space.ownerId }]);
    expect(await asked(facts.run.id)).toMatchObject([{ assignee_id: world.space.otherId, signal_key: `run:${facts.run.id}:room`, level: 'high', points: 70 }]);
    // Its person leaves: from now on it is the craft's owner.
    await left(world.space.otherId);
    expect(await sync(facts.run.id, ...asks)).toBe(2);
    expect((await asked(facts.run.id)).map((r) => r.assignee_id)).toEqual([world.space.ownerId]);
    // One who is named and has left is not asked either: nobody would see it.
    await sync(facts.run.id, ask({ about: 'yours', runTaskId: api.id, memberId: world.space.otherId }));
    expect((await asked(api.taskId)).map((r) => r.assignee_id)).toEqual([world.space.ownerId]);
    // When both are gone it lies there for whoever looks. To merge there is nobody to ask.
    await left(world.space.ownerId, world.space.otherId);
    const pull = await world.pull(api.taskId, HEAD);
    expect(await sync(facts.run.id, asks[2]!, ask({ about: 'merge', runTaskId: api.id, pullId: pull.id, commit: HEAD, action: 'approve' }))).toBe(2);
    expect((await asked(facts.run.id)).map((r) => r.assignee_id)).toEqual([null]);
    expect(await asked(pull.id)).toEqual([]);
  });

  it('to merge it is the request an agent would make: its key and its words, and one of the two only', async () => {
    const { run, id, task } = await going('Merge', [world.task('api'), world.task('web')]);
    const [mine, theirs] = [await world.pull(task('api'), HEAD), await world.pull(task('web'), HEAD)];
    const merge = (key: string, pullId: string) => ask({ about: 'merge', runTaskId: id(key), pullId, commit: HEAD, action: 'approve', level: 'high', says: 'Merge it?' });
    expect(await sync(run, merge('api', mine.id))).toBe(1);
    expect(await asked(mine.id)).toMatchObject([
      { reason: `Merge example/shop#${mine.number} at commit a1a1a1a? Only a person can.`, signal_key: `merge:${world.space.ownerId}`, assignee_id: world.space.ownerId, level: 'high' }]);
    expect(await sync(run)).toBe(1);
    expect(await asked(mine.id)).toEqual([]);

    // An agent asked first. That one is the agent's: the run neither asks beside it nor takes it away.
    const session = await world.spawn(task('web'));
    await request(theirs.id, session);
    expect(await sync(run, merge('web', theirs.id))).toBe(0);
    expect(await sync(run)).toBe(0);
    expect(await asked(theirs.id)).toMatchObject([{ source_session_id: session }]);
  });

  it('to merge for the commit that was judged, and no longer once there is another one, which an agent that asked is told instead', async () => {
    const { run, id, task } = await going('Which commit', ['api', 'web', 'docs'].map((key) => world.task(key)));
    const mine = await world.pull(task('api'), HEAD.toUpperCase());
    const merge = (commit: string | null, pullId = mine.id) => ask({ about: 'merge', runTaskId: id('api'), pullId, commit, action: 'approve', level: 'high' });
    for (const other of [NEXT, null]) expect(await sync(run, merge(other)), `${other}`).toBe(0);
    expect(await sync(run, merge(HEAD))).toBe(1);
    // Nobody waits for the next tick: the request goes with the commit.
    await push(mine.id, NEXT);
    expect(await asked(mine.id)).toEqual([]);
    expect(await query('select status, resolution_note note from public.attention_requests where entity_id = $1', [mine.id])).toEqual([{ status: 'cleared', note: 'The pull request has another commit.' }]);
    expect(await sync(run, merge(HEAD))).toBe(0);
    expect(await sync(run, merge(NEXT))).toBe(1);
    // Without a word about the commit nothing changes, and a request whose commit is judged no more goes at the next tick.
    await query('update public.pull_requests set head_sha = upper(head_sha) where entity_id = $1', [mine.id]);
    expect(await asked(mine.id)).toHaveLength(1);
    expect(await sync(run, merge(HEAD))).toBe(1);
    expect(await asked(mine.id)).toEqual([]);

    // Nobody knows its commit, and nobody knew it when it was judged.
    const unread = await world.pull(task('docs'), HEAD);
    await query('update public.pull_requests set head_sha = null where entity_id = $1', [unread.id]);
    expect([await sync(run, merge(HEAD, unread.id)), await sync(run, merge(null, unread.id))]).toEqual([0, 1]);

    // What an agent asked for stays, in new words (474). So does one about a pull request that no run has.
    const theirs = await world.pull(task('web'), HEAD);
    await request(theirs.id, await world.spawn(task('web')));
    const outside = await world.pull(await world.loose('Of no run'), HEAD);
    await request(outside.id);
    for (const pr of [theirs, outside]) {
      await push(pr.id, NEXT);
      expect((await asked(pr.id)).map((r) => r.reason)).toEqual([`Merge example/shop#${pr.number} at commit c3c3c3c? Only a person can.`]);
    }
  });

  it('writes nothing and locks nothing when nothing changed, and clears nothing of another run', async () => {
    const [one, two] = [await going('Quiet', [world.task('api'), world.task('web')]), await going('Beside it', [world.task('api')])];
    // An agent that is noted, one that is over, a request that is over, and one to merge that the other run made.
    await job('record_run_try', await claimed(one.id('api')), await world.spawn(one.task('api')));
    await settle(await claimed(one.id('web')), 'lost');
    const pull = await world.pull(two.task('api'), HEAD);
    const mine = ask({ runTaskId: one.id('api') });
    const theirs = [ask({ runTaskId: two.id('api') }), ask({ about: 'merge', runTaskId: two.id('api'), pullId: pull.id, commit: HEAD, action: 'approve' })];
    expect([await sync(one.run, mine, ask({ about: 'quiet', runTaskId: one.id('web') })), await sync(one.run, mine), await sync(two.run, ...theirs)]).toEqual([2, 1, 2]);
    // Who wrote a row, and who locked it last.
    const rows = () => query(`select xmin::text w, xmax::text l, story_id id from public.runs union all select xmin::text, xmax::text, id from public.attention_requests
      union all select xmin::text, xmax::text, space_id from public.space_event_seq order by 3`);
    const [seq, before] = [await lastSeq(), await rows()];
    expect([await job('recover_run_tries', one.run), await sync(one.run, mine), await sync(two.run, ...theirs), await job('write_run_log', one.run, '[]')]).toEqual([0, 0, 0, 0]);
    expect([await lastSeq(), await rows()]).toEqual([seq, before]);
  });

  it('tells open screens about a task that somebody has right now, and does not wait for it', async () => {
    const { run, id, task } = await going('Somebody has it', [world.task('api')]);
    const seq = await lastSeq();
    await world.db.transaction(async (client) => {
      await client.query('select 1 from public.entities where id = $1 for no key update', [task('api')]);
      expect(await sync(run, ask({ runTaskId: id('api') }))).toBe(1);
    });
    expect(await query(`select payload ->> 'derived' d from public.workspace_events where space_id = $1 and seq > $2 and payload ->> 'id' = $3`, [world.space.spaceId, seq, task('api')])).toEqual([{ d: 'run' }]);
  });

  it('never ends in a deadlock beside a person, an agent or the watcher of GitHub, and what was busy is asked at the next tick', async () => {
    const { space, team } = world;
    const others: Record<string, (task: string, pr: string, extra: string) => Promise<unknown>> = {
      'finishes the task': (task) => world.work(task, 'done'),
      'puts the request away': (task) => put(task, 'dismissed'),
      'writes on the task': (task) => space.as(space.owner, (q) => q('select public.w2_post_message_batch(array[$1]::uuid[],$2,null,$3,$3,null,null,$4)', [task, 'A word', [], cmid('word')])),
      'links another pull request': (task, _, extra) => query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'tracks',$4)`, [space.spaceId, task, extra, space.ownerId]),
      'starts an agent on it': (task) => world.spawn(task),
      'asks to merge the same pull request': (_, pr) => request(pr),
      'reads a new commit on GitHub': (_, pr) => push(pr, NEXT),
    };
    const spare = await world.loose('Spare');
    for (const [name, other] of Object.entries(others)) {
      for (const first of ['the run', 'they']) {
        const { run, id, task } = await going(`${name}, ${first} first`, [world.task('api')]);
        const [{ id: pr }, { id: extra }] = [await world.pull(task('api'), HEAD), await world.pull(spare, HEAD)];
        const on = { runTaskId: id('api') };
        const asks = [ask({ ...on, says: 'In other words.' }), ask({ ...on, about: 'quiet' }), ask({ ...on, about: 'merge', pullId: pr, commit: HEAD, action: 'approve', level: 'high' })];
        await sync(run, ask(on));
        const both = [() => sync(run, ...asks), () => other(task('api'), pr, extra)];
        const ended = await space.together(...(first === 'the run' ? both : both.reverse()));
        // 40001: the request they put away has just been reworded.
        expect(ended.filter((e) => !['done', '40001'].includes(e)), `${name}, ${first} first`).toEqual([]);
        await sync(run, ...asks);
        expect((await asked(task('api'))).map((r) => r.signal_key), name).toContain(`run:${id('api')}:quiet`);
        expect((await asked(pr)).map((r) => r.signal_key), name).toEqual(name.includes('new commit') ? [] : [`merge:${space.ownerId}`]);
      }
    }
  });
});

describe('483: which runs there are to look after', () => {
  const open = async () => (await db.query<{ run_id: string; space_id: string; identity_id: string | null }>(JOB, 'select run_id, space_id, identity_id from public.open_runs()'));
  const has = async (run: string) => (await open()).some((r) => r.run_id === run);

  it('those that go on or are paused, for their person, or for the craft\'s owner when they are gone', async () => {
    const product = await world.product('Looked after', [world.task('api')]);
    const { run } = await world.start(product, { by: world.space.other });
    const mine = async () => (await open()).find((r) => r.run_id === run.id);
    expect(await mine()).toEqual({ run_id: run.id, space_id: world.space.spaceId, identity_id: 'craft-other' });
    await left(world.space.otherId);
    expect((await mine())!.identity_id).toBe('craft-owner');
    await left(world.space.ownerId, world.space.otherId);
    expect((await mine())!.identity_id).toBeNull();
    await state(run.id, 'paused');
    expect(await has(run.id)).toBe(true);
    await state(run.id, 'finished');
    expect(await has(run.id)).toBe(false);
  });

  it('a stopped one, or one whose story was deleted, as long as an agent of it may be there', async () => {
    const { run, id, task } = await going('Stopped', [world.task('api')]);
    const tryId = await claimed(id('api'));
    await state(run, 'stopped');
    expect(await has(run), 'claimed, and its session not noted yet').toBe(true);
    const mine = await world.spawn(task('api'));
    await job('record_run_try', tryId, mine);
    for (const status of ['failed', 'exited'] as const) {
      expect(await has(run)).toBe(true);
      await world.session(mine, status, { kind: 'stopped_by_operator' });
      expect(await has(run), status).toBe(false);
      await world.space.as(world.space.owner, (q) => q('select public.execution_resume($1,500,null,$2,$3)', [mine, cmid('resume'), NODE]));
    }

    const gone = await going('Deleted run', [world.task('api')]);
    const its = await claimed(gone.id('api'));
    await world.space.remove(gone.run);
    expect(await has(gone.run)).toBe(true);
    await settle(its, 'not_started');
    expect(await has(gone.run)).toBe(false);
  });
});

describe('483: the log', () => {
  it('takes one line for one thing, and says how many were new', async () => {
    const { run, id } = await going('Noted', [world.task('api')], { mode: 'watch' });
    const line = (key: string, over: Row = {}) => ({ what: 'wait', key, why: 'It waits for a place.', acted: false, runTaskId: id('api'), n: 1, sessionId: null, ...over });
    const write = (...of: Row[]) => job<number>('write_run_log', run, json(of));
    expect([await write(line('a'), line('b')), await write(line('a'), line('c')), await write(line('a'), line('b'), line('c'))]).toEqual([2, 1, 0]);
    // Watching and acting are two things.
    expect(await write(line('a', { acted: true }))).toBe(1);
    expect(await write({ what: 'hold', key: 'h', why: '  ', acted: false })).toBe(1);
    expect((await lines(run, 'hold'))[0]!.why).toBe('No reason was given.');
    const told = await query(`select payload ->> 'derived' d from public.workspace_events where space_id = $1 and seq > $2 and payload ->> 'id' = $3`, [world.space.spaceId, await lastSeq() - 1, run]);
    expect(told).toEqual([{ d: 'run' }]);
  });
});

describe('483: the order in the log', () => {
  /** As the job, on a plan of the database that hashes and so keeps no order by itself. */
  const shuffled = (door: string, ...args: unknown[]) => world.job(async (q) => {
    await q('set local enable_nestloop = off');
    await q('set local enable_mergejoin = off');
    await q(`select public.${door}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
  });

  it('is the one the job gave: its lines, and what it asked', async () => {
    const keys = Array.from({ length: 24 }, (_, i) => `t${i}`);
    const { run, id } = await going('In order', keys.map((key) => world.task(key)));
    const line = (key: string) => ({ what: 'wait', key, why: 'It waits.', acted: true });
    await query(`insert into public.run_log(run_id,what,key,why,acted) select $1,'seen','before-'||n,'So many that the new lines are hashed',true from generate_series(1,5000) n`, [run]);
    await query('analyze public.run_log, public.run_tasks, public.attention_requests');
    await shuffled('write_run_log', run, json(keys.map(line)));
    expect((await lines(run, 'wait')).map((l) => l.key)).toEqual(keys);
    const since = new Date().toISOString();
    await shuffled('sync_run_asks', run, json(keys.map((key) => ({ about: 'blocked', runTaskId: id(key), pullId: null, says: key, level: 'normal', action: 'unblock', since, memberId: null }))));
    expect((await lines(run, 'ask')).map((l) => l.why)).toEqual(keys);
  });
});

describe('483: who may', () => {
  const none = randomUUID();
  const doors: Record<string, unknown[]> = {
    open_runs: [], claim_run_try: [none, NODE, 1, 'x', null], record_run_try: [none, none], recover_run_tries: [none], mark_run_try_ending: [none, 'stop', 'x'],
    settle_run_try: [none, 'lost', 'x'], list_run_comeback: [none, NODE, 'x'], sync_run_asks: [none, '[]'], write_run_log: [none, '[]'],
  };
  it.each(Object.entries(doors))('%s: the server\'s own job, and nobody else', async (door, args) => {
    const { spaceId, agentId } = world.space;
    const callers: DbClaims[] = [
      { identityId: 'craft-owner', authKind: 'browser' }, { identityId: 'craft-owner', authKind: 'browser', nodeAdmin: true }, { identityId: 'craft-owner', authKind: 'agent', actorId: agentId, sessionSpaceId: spaceId },
      { backgroundJob: 'execution.come-back' }, { backgroundJob: 'loops.execute-due', identityId: 'craft-owner', nodeAdmin: true }, { ...JOB, sessionSpaceId: spaceId, identityId: 'craft-owner' }, {},
    ];
    for (const claims of callers) await expect(db.rpc(claims, door, args), json(claims)).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'run_controller_only' } });
    // To the job itself they open, also when it names a person, as when it writes to an agent in their name. What is not there is told.
    for (const claims of [JOB, { ...JOB, identityId: 'craft-owner' }]) {
      const said = await db.rpc(claims, door, args).then(() => 'opened', (error: { code: string }) => error.code);
      expect(said).toBe(['open_runs', 'recover_run_tries', 'write_run_log'].includes(door) ? 'opened' : 'not_found');
    }
  });
});
