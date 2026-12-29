/** Migration 499: what the trims remove, and above all what they leave. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PgDb } from '../../src/db/client.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const identityId = 'retention-owner';
const claims = { identityId, nodeAdmin: true };
const busy = randomUUID();
const quiet = randomUUID();
const member = { [busy]: randomUUID(), [quiet]: randomUUID() };
let database: W1ScratchDatabase;
let db: PgDb;

beforeAll(async () => {
  database = await createW1ScratchDatabase('retention');
  database.apply(migrationFiles());
  db = new PgDb({ databaseUrl: database.url, role: 'tm8_app' });
  await database.transaction(async (q) => {
    await q.query('set local role tm8_graph_owner');
    await q.query('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [identityId]);
    await q.query("insert into public.accounts(id,identity_id,username,is_node_admin) values($1,$2,'retention-owner',true)", [randomUUID(), identityId]);
    for (const space of [busy, quiet]) {
      await q.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$3)', [space, 'Retention', identityId]);
      await q.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'member',$1)", [member[space], space]);
      await q.query("insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,'owner','Owner')", [member[space], space, identityId]);
    }
  });
});
afterAll(async () => { if (db) await db.end(); if (database) await database.destroy(); });

it('trims old events, but no merge of a pull request and not the newest event of a Space', async () => {
  const event = (space: string, seq: number, days: number, type = 'entity.upsert', to: string | null = null) => database.query(
    `insert into public.workspace_events(space_id,seq,event_type,payload,occurred_at,recipient_member_id)
     values($1,$2,$3,'{}',now()-make_interval(days=>$4),$5)`, [space, seq, type, days, to]);
  await database.query('delete from public.workspace_events');
  for (const [seq, days] of [[1, 50], [2, 45], [4, 40], [5, 31], [6, 29], [7, 0]] as const) await event(busy, seq, days);
  await event(busy, 3, 44, 'git.pr_state_changed');
  // Nothing happened here for long. The newest row is for one member, the one before it for everybody.
  await event(quiet, 1, 90); await event(quiet, 2, 80); await event(quiet, 3, 70, 'notification.created', member[quiet]!);
  const prune = (retain: string, batch: number) => db.rpc<number>(claims, 'prune_workspace_events', [retain, batch]);
  expect([await prune('30 days', 3), await prune('30 days', 3), await prune('30 days', 3)]).toEqual([3, 2, 0]);
  const left = async (space: string) => (await database.query<{ seq: string }>('select seq from public.workspace_events where space_id=$1 order by seq', [space])).map((r) => Number(r.seq));
  expect(await left(busy)).toEqual([3, 6, 7]);
  expect(await left(quiet)).toEqual([2, 3]);
  await database.query('update public.space_event_seq set last_seq = 100'); // Past the numbers used above.
  await expect(prune('6 days', 3)).rejects.toThrow('at least 7 days');
  await expect(db.rpc({ identityId: 'outsider' }, 'prune_workspace_events', ['30 days', 3])).rejects.toThrow();
});

it('trims an old version only beyond the newest ones, and never a kept one', async () => {
  const entity = async (versions: number, days: (v: number) => number, kept = 0) => {
    const id = randomUUID();
    await database.transaction(async (q) => {
      await q.query('set local role tm8_graph_owner');
      await q.query("insert into public.entities(id,space_id,kind,created_by,version) values($1,$2,'doc',$3,$4)", [id, busy, member[busy], versions]);
      for (let v = 1; v <= versions; v += 1) {
        await q.query("insert into public.entity_versions(entity_id,version,snapshot,changed_at,kept) values($1,$2,'{}',now()-make_interval(days=>$3),$4)", [id, v, days(v), v === kept]);
      }
    });
    return id;
  };
  const old = await entity(9, () => 200, 2);
  const recent = await entity(9, (v) => (v <= 2 ? 100 : 10));
  const few = await entity(3, () => 200);
  let after: string | null = null;
  let removed = 0;
  let steps = 0;
  for (let done = false; !done; steps += 1) {
    const step: { removed: number; after: string | null; done: boolean } = await db.rpc(claims, 'prune_entity_versions', ['90 days', after, 3, 2]);
    ({ after, done } = step);
    removed += step.removed;
  }
  expect(removed).toBe(5 + 2);
  expect(steps).toBeGreaterThan(3);
  const left = async (id: string) => (await database.query<{ version: number }>('select version from public.entity_versions where entity_id=$1 order by version', [id])).map((r) => r.version);
  expect(await left(old)).toEqual([2, 7, 8, 9]);
  expect(await left(recent)).toEqual([3, 4, 5, 6, 7, 8, 9]);
  expect(await left(few)).toEqual([1, 2, 3]);
  await expect(db.rpc(claims, 'prune_entity_versions', ['1 day'])).rejects.toThrow('at least 7 days');
  await expect(db.rpc({ identityId: 'outsider' }, 'prune_entity_versions', ['90 days'])).rejects.toThrow();
});
