/**
 * The job that looks after runs, while it only watches, against a real Postgres: what it writes down beside the agents that
 * people start by hand, through the doors that every start takes.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunFacts, RunPlanTask } from '@tm8/contract';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { loadConfig } from '../../src/http/config.js';
import { bootstrap } from '../../src/main.js';
import { RUN_CONTROLLER_JOB_NAME, createRunControllerJob, runControllerTick } from '../../src/runs/controller.js';
import { createRunPort } from '../../src/runs/port.js';
import type { MachineReading } from '../../src/telemetry/machine.js';
import type { Row } from '../db/craft-space.js';
import { NODE, RunWorld, type Start } from '../db/run-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const GB = 1024 ** 3;
const calm = { at: new Date(), cores: 8, load: 2, memoryUsed: 10 * GB, memoryTotal: 32 * GB, diskUsed: 80 * GB, diskTotal: 154 * GB } as MachineReading;

let world: RunWorld;
let db: Db;
/** The sessions whose process lives on this server. */
const live = new Set<string>();
const port = createRunPort({ nodeId: NODE, pty: { liveSessionIds: () => [...live] }, machine: { read: async () => calm } });
const tick = (over: { db?: Pick<Db, 'query' | 'rpc'> } = {}) => runControllerTick({ db, port, slots: 4, ...over }, { signal: new AbortController().signal });
const query = <R extends Row = Row>(sql: string, params: unknown[] = []) => world.db.query<R>(sql, params);

beforeAll(async () => {
  world = await RunWorld.create('run_watch');
  db = createDb(world.db.url, { max: 4 });
});
afterEach(async () => {
  live.clear();
  await query(`update public.runs set state = 'finished'`);
});
afterAll(async () => {
  await db?.end();
  await world?.destroy();
}, 30_000);

/** A run that watches, of a product of its own. */
async function watched(title: string, tasks: RunPlanTask[], over: Start = {}) {
  const { run, tasks: made } = await world.start(await world.product(title, tasks), { mode: 'watch', ...over });
  const task = (key: string): string => made.find((t) => t.plan.key === key)!.taskId;
  return { run: run.id, task, by: (key: string) => tasks.find((t) => t.key === key)!.owner };
}
type Watched = Awaited<ReturnType<typeof watched>>;
/** What the job wrote, in order: "start api 1". Who waits for what is left out. */
const log = async ({ run }: Watched, waits = false): Promise<string[]> => (await query<{ what: string; key: string | null; n: number | null; about: string }>(
  `select l.what, rt.key, l.n, l.key about from public.run_log l left join public.run_tasks rt on rt.id = l.run_task_id
    where l.run_id = $1 and l.what <> 'started' and not l.acted and (l.what <> 'wait' or $2) order by l.id`, [run, waits]))
  .map((l) => [l.what, l.key ?? 'run', l.n, l.what === 'ask' || l.what === 'wait' ? l.about.split(':')[2 + Number(l.what === 'wait') ] : null].filter((x) => x !== null).join(' '));

/** Somebody starts an agent on a task by hand, and it runs. */
async function byHand(on: Watched, key: string): Promise<string> {
  const session = await world.spawn(on.task(key), on.by(key));
  await world.session(session, 'running');
  live.add(session);
  return session;
}
/** The agent finishes its task and goes. A build has raised a pull request. */
async function finish(on: Watched, key: string, session: string, build = false): Promise<void> {
  if (build) {
    const [pull] = await query<{ id: string }>(
      `with e as (insert into public.entities(space_id,kind,position,created_by) values($1::uuid,'pull_request',0,$2) returning id)
       insert into public.pull_requests(entity_id,space_id,url,repo,number,state,head_ref,head_sha)
       select id,$1::uuid,'https://github.com/example/shop/pull/'||$3::integer,'example/shop',$3::integer,'open',$4,'abc1234' from e returning entity_id id`,
      [world.space.spaceId, world.space.ownerId, (number += 1), `tm8/${key}`]);
    await query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'tracks',$4)`, [world.space.spaceId, on.task(key), pull!.id, world.space.ownerId]);
  }
  await world.work(on.task(key), 'done');
  await world.session(session, 'exited', { kind: 'exited_clean' });
  live.delete(session);
  // tm8 reads GitHub after that: only then is the commit known that a test and a review judge.
  if (build) await query('update public.pull_requests set fetched_at = clock_timestamp() where head_ref = $1', [`tm8/${key}`]);
}
let number = 0;
const merge = (key: string) => query(`update public.pull_requests set state = 'merged' where head_ref = $1`, [`tm8/${key}`]);
const lastSeq = async () => (await query('select last_seq from public.space_event_seq where space_id = $1', [world.space.spaceId]))[0]!.last_seq;

it('asks one thing of the database while no run is open', async () => {
  const asked: string[] = [];
  const counted = {
    query: (...args: Parameters<Db['query']>) => { asked.push(args[1]); return db.query(...args); },
    rpc: (...args: Parameters<Db['rpc']>) => { asked.push(args[1]); return db.rpc(...args); },
  } as Pick<Db, 'query' | 'rpc'>;
  expect(await tick({ db: counted })).toMatchObject({ skipped: true });
  expect(asked).toEqual(['select run_id from public.open_runs()']);
});

it('watches a whole run: what it would do, beside what people do, and touches nothing', async () => {
  const on = await watched('Shop', [...world.part('api', { chain: 2 }), ...world.part('shop', { needs: ['api'] })]);
  await tick();
  expect(await log(on, true)).toEqual(['start api 1', 'wait api-review 1 work', 'wait api-test 1 work', 'wait shop 1 work', 'wait shop-review 1 work', 'wait shop-test 1 work']);

  for (const part of ['api', 'shop']) {
    const builder = await byHand(on, part);
    await tick();
    await finish(on, part, builder, true);
    // Two could start now. A run that acts starts the second one tick later, so both are due, whichever the lead takes first.
    await tick();
    const judges = [await byHand(on, `${part}-test`), await byHand(on, `${part}-review`)];
    await tick();
    for (const [i, judge] of ['test', 'review'].entries()) await finish(on, `${part}-${judge}`, judges[i]!);
    await tick();
    await merge(part);
    await tick();
  }
  const part = (key: string) => [
    `start ${key} 1`, `seen ${key} 1`, `settle ${key} 1`, `start ${key}-review 1`, `start ${key}-test 1`, `seen ${key}-test 1`, `seen ${key}-review 1`,
    `settle ${key}-review 1`, `settle ${key}-test 1`, `ask ${key} merge`,
  ];
  expect(await log(on)).toEqual([...part('api'), ...part('shop'), 'ask run accept']);

  // The six sessions are those that people started, nobody was asked anything, and no try was made of them.
  expect((await query(`select count(*)::int n from public.edges where type = 'working_on' and dst_id in (select task_id from public.run_tasks where run_id = $1)`, [on.run]))[0]!.n).toBe(6);
  expect(await query(`select 1 from public.attention_requests where signal_key like 'run:%' or signal_key like 'merge:%'`)).toEqual([]);
  expect(await query('select 1 from public.run_tries where run_id = $1', [on.run])).toEqual([]);
});

it('writes one line for one thing, however many ticks see it, and nothing at all without news', async () => {
  const on = await watched('Quiet', [world.task('api'), world.task('web')]);
  live.add(await byHand(on, 'api'));
  expect((await tick()).affected).toBeGreaterThan(0);
  const [lines, seq] = [await log(on, true), await lastSeq()];
  for (let i = 0; i < 3; i += 1) expect((await tick()).affected).toBe(0);
  expect([await log(on, true), await lastSeq()]).toEqual([lines, seq]);
});

it('tells how an agent ended: by itself, by hand, or because nobody knows yet', async () => {
  const on = await watched('Endings', ['crash', 'halt', 'lapse'].map((key) => world.task(key)));
  const [crash, halt] = [await byHand(on, 'crash'), await byHand(on, 'halt')];
  // Its process is not on this server, and the database still believes that it runs.
  live.delete(await byHand(on, 'lapse'));
  await world.session(crash, 'failed', { kind: 'crashed', reason: 'It hit an error.' });
  await world.space.door('stop_work_session', halt, null, null);
  await world.session(halt, 'exited', { kind: 'stopped_by_operator', reason: 'Stopped by Olive.' });
  live.clear();
  await tick();
  expect((await log(on)).filter((l) => !l.startsWith('seen'))).toEqual(['settle halt 1', 'bring_back crash 1', 'ask halt by_hand']);
});

it('warns an agent that is at work before its time is over, and ends it 15 minutes after that', async () => {
  const on = await watched('Time', [world.task('api')]);
  const session = await byHand(on, 'api');
  /** So many minutes ago somebody started it, and it has worked for the last five of them without a pause. */
  const since = async (minutes: number) => {
    await query(`update public.edges set created_at = now() - make_interval(mins => $2) where src_id = $1 and type = 'working_on'`, [session, minutes]);
    await query(`update public.work_sessions set status_changed_at = now() - interval '5 minutes' where entity_id = $1`, [session]);
  };
  await since(170);
  await tick();
  await since(185);
  await tick();
  expect(await log(on)).toEqual(['seen api 1', 'tell api 1']);
  // Nobody edits the log. Here the warning becomes 16 minutes old.
  await query('alter table public.run_log disable trigger user');
  await query(`update public.run_log set at = at - interval '16 minutes' where run_id = $1 and what = 'tell'`, [on.run]);
  await query('alter table public.run_log enable trigger user');
  await tick();
  expect(await log(on)).toEqual(['seen api 1', 'tell api 1', 'end api 1']);
});

it('says that a run is held, once for each time', async () => {
  const on = await watched('Held', [world.task('api')]);
  const state = (to: string) => query('update public.runs set state = $2, state_at = clock_timestamp() where story_id = $1', [on.run, to]);
  for (const to of ['paused', 'running', 'paused']) { await state(to); await tick(); await tick(); }
  expect(await log(on, true)).toEqual(['hold run', 'wait api 1 hold', 'start api 1', 'hold run']);
});

it('goes on with the next run when one goes wrong, and fails with its name', async () => {
  const broken = await watched('Broken', [world.task('api')]);
  const sound = await watched('Sound', [world.task('api')]);
  await query(`update public.run_tasks set plan = plan - 'files' where run_id = $1`, [broken.run]);
  await expect(tick()).rejects.toThrow(`run ${broken.run}: `);
  expect(await log(broken)).toEqual([]);
  expect(await log(sound)).toEqual(['start api 1']);
});

it('stops between two runs when tm8 goes down', async () => {
  const on = await watched('Going down', [world.task('api')]);
  const stopping = new AbortController();
  stopping.abort();
  await createRunControllerJob({ db, port, slots: 4 }).run({ name: '', firedAt: new Date(), logger: console as never, signal: stopping.signal });
  expect(await log(on)).toEqual([]);
});

it('is there only when TM8_RUNS says so, and works through the real claims', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'tm8-runs-'));
  const on = await watched('Booted', [world.task('api')]);
  try {
    for (const [mode, jobs] of [['off', []], ['watch', [RUN_CONTROLLER_JOB_NAME]]] as const) {
      vi.stubEnv('TM8_RUNS', mode);
      const config = loadConfig({ ...process.env, TM8_BIND: '127.0.0.1', TM8_DATABASE_URL: world.db.url, TM8_DATA_DIR: dataDir, TM8_AGENT_CMD: 'echo-agent' });
      const server = await bootstrap({ config: { ...config, port: 0 }, startBackgroundJobs: true });
      try {
        expect(server.scheduler!.status().jobs.map((job) => job.name).filter((name) => name.startsWith('runs.'))).toEqual(jobs);
        if (mode === 'watch') expect(await server.scheduler!.runNow(RUN_CONTROLLER_JOB_NAME)).toMatchObject({ detail: { runs: 1 } });
      } finally {
        await server.scheduler?.stop();
        await server.server.close();
        await server.db?.end();
      }
    }
    // Whether the machine of this test has room is not the question.
    expect(await log(on, true)).toContainEqual(expect.stringMatching(/^(start api 1|wait api 1 machine)$/));
  } finally {
    vi.unstubAllEnvs();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it('sees the facts as the contract has them', async () => {
  const on = await watched('Shape', [world.task('api')]);
  const session = await byHand(on, 'api');
  const read = await db.rpc<RunFacts>({ backgroundJob: 'runs.controller' }, 'read_run', [on.run, NODE]);
  expect(read.tries).toMatchObject([{ id: null, n: 1, session: { id: session, process: 'unknown' } }]);
});
