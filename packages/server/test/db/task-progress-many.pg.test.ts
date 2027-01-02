/** 514 against a real Postgres: the progress of many tasks in one read is, task for task, what 307 says of each. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const TASKS = 160;
let database: W1ScratchDatabase;
let ids: string[] = [];

/** The same numbers on every run. */
const dice = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };

describe('514 task_progress_many', () => {
  beforeAll(async () => {
    database = await createW1ScratchDatabase('task_progress_many');
    database.apply(migrationFiles());
    const roll = dice(514);
    const pick = <T,>(of: readonly T[]): T => of[Math.floor(roll() * of.length)]!;
    await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      const made = (await c.query<{ ids: string[] }>('select array(select internal.new_id() from generate_series(1, $1)) ids', [TASKS + 2])).rows[0]!.ids;
      const [space, anchor, ...tasks] = made as [string, string, ...string[]];
      ids = tasks;
      await c.query(`insert into public.user_profiles(identity_id, display_name) values ('many-probe', 'probe')`);
      await c.query(`insert into public.spaces(id, name, created_by_identity) values ($1, 'probe', 'many-probe')`, [space]);
      await c.query(`insert into public.entities(id, space_id, kind, position, created_by) values ($1, $2, 'member', 0, $1)`, [anchor, space]);
      for (const [n, id] of tasks.entries()) {
        /* Trees of every depth, and a third of them roots. */
        const parent = n > 0 && roll() > 0.33 ? tasks[Math.floor(roll() * n)]! : null;
        await c.query(`insert into public.entities(id, space_id, kind, position, created_by, parent_id) values ($1, $2, 'task', $3, $4, $5)`, [id, space, n + 1, anchor, parent]);
        const of = pick([0, 0, 1, 3, 7]);
        const criteria = Array.from({ length: of }, (_, i) => ({ id: `ac${i}`, text: 'c', done: roll() > 0.5 }));
        await c.query(`insert into public.tasks(entity_id, title, points_estimate, acceptance_criteria) values ($1, $2, $3, $4)`, [id, `t${n}`, pick([null, 0, 1, 3, 8]), JSON.stringify(criteria)]);
        await c.query('update public.entities set status_category = $2, deleted_at = $3 where id = $1', [id, pick(['to_do', 'in_progress', 'done', 'cancelled']), roll() > 0.95 ? new Date() : null]);
      }
    });
  });
  afterAll(() => database?.destroy());

  it('says of each what task_progress says of it', async () => {
    const rows = await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      return (await c.query<{ id: string; one: unknown; many: unknown }>(
        `select want.id, internal.task_progress(want.id) as one, many.progress as many
           from unnest($1::uuid[]) want(id) left join internal.task_progress_many($1::uuid[]) many on many.task_id = want.id`, [ids])).rows;
    });
    expect(rows).toHaveLength(TASKS);
    for (const row of rows) expect(row.many, row.id).toEqual(row.one);
    /* The trees were worth asking about. */
    expect(rows.filter((row) => Number((row.one as { openSubtasks: number }).openSubtasks) > 1).length).toBeGreaterThan(10);
  });

  it('asked for one twice, and for one that is no task, says each once and leaves the other out', async () => {
    const rows = await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      return (await c.query<{ task_id: string }>('select task_id from internal.task_progress_many($1::uuid[])', [[ids[0], ids[0], '00000000-0000-7000-8000-000000000000']])).rows;
    });
    expect(rows.map((row) => row.task_id)).toEqual([ids[0]]);
  });
});
