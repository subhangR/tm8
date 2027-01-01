/** `filters.unseen`: the rows behind `space_kind_counts.unseen`, each person's own, on the schema as it is now. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { CollectionQuery } from '@tm8/contract';
import type { Querier } from '../../src/db/types.js';
import { queryCollection } from '../../src/facade/handlers/collections.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const A = 'unseen-member-a';
const B = 'unseen-member-b';
const OUTSIDER = 'unseen-outsider';
const space = randomUUID();
const a = randomUUID();
const b = randomUUID();
const old = randomUUID();
let db: W1ScratchDatabase;

const as = <T>(identity: string, fn: (q: Querier) => Promise<T>): Promise<T> => db.transaction(async (client) => {
  await client.query('set local role tm8_app');
  await client.query(`select set_config('tm8.identity_id', $1, true), set_config('tm8.actor_id', '', true),
    set_config('tm8.node_admin', 'false', true), set_config('tm8.auth_kind', 'browser', true),
    set_config('tm8.request_id', 'req-unseen', true)`, [identity]);
  return fn({
    query: async <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> =>
      (await client.query(sql, [...params])).rows as R[],
    rpc: async <R>(name: string, args: readonly unknown[] = []): Promise<R> => {
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unsafe test RPC ${name}`);
      const holders = args.map((_, index) => '$' + String(index + 1)).join(', ');
      return (await client.query(`select public.${name}(${holders}) result`, [...args])).rows[0]?.result as R;
    },
  });
});

const add = async (visibility = 'space'): Promise<string> => {
  const id = randomUUID();
  await db.query(`insert into public.entities(id, space_id, kind, created_by, visibility)
    values ($1, $2, 'doc', $3, $4)`, [id, space, a, visibility]);
  await db.query(`insert into public.documents(entity_id, title) values ($1, 'A doc')`, [id]);
  return id;
};

const listed = async (identity: string, unseen = true): Promise<string[]> => {
  const query = {
    spaceId: space, kinds: ['doc'], filters: { unseen }, sort: 'createdAt_desc', limit: 50,
  } as unknown as CollectionQuery;
  const result = await as(identity, (q) => queryCollection(q, query, identity));
  return result.page.items.map((item) => item.id as string);
};

const counted = async (identity: string): Promise<number> => {
  const rows = await as(identity, (q) =>
    q.query<{ unseen: number }>(`select unseen from public.space_kind_counts($1) where kind = 'doc'`, [space]));
  return rows[0]?.unseen ?? 0;
};

describe.sequential('what a person has not opened yet, as a list', () => {
  beforeAll(async () => {
    db = await createW1ScratchDatabase('unseen_filter');
    db.apply(migrationFiles());
    await db.transaction(async (q) => {
      await q.query('set local role tm8_graph_owner');
      await q.query(`insert into public.user_profiles(identity_id, display_name) values ($1, 'A'), ($2, 'B')`, [A, B]);
      await q.query(`insert into public.spaces(id, name, created_by_identity) values ($1, 'Unseen', $2)`, [space, A]);
      await q.query(`insert into public.entities(id, space_id, kind, created_by, visibility)
        values ($1, $3, 'member', $1, 'space'), ($2, $3, 'member', $2, 'space')`, [a, b, space]);
      await q.query(`insert into public.members(entity_id, space_id, identity_id, role, display_name)
        values ($1, $3, $4, 'owner', 'A'), ($2, $3, $5, 'member', 'B')`, [a, b, space, A, B]);
      await q.query(`insert into public.entities(id, space_id, kind, created_by, created_at)
        values ($1, $2, 'doc', $3, now() - interval '1 day')`, [old, space, a]);
      await q.query(`insert into public.documents(entity_id, title) values ($1, 'From before')`, [old]);
    });
  });
  afterAll(async () => { await db?.destroy(); }, 30_000);

  it('has what came after the person did, and is as long as the number in the rail', async () => {
    const first = await add();
    const second = await add();
    expect((await listed(A)).sort()).toEqual([first, second].sort());
    expect(await counted(A)).toBe(2);
    expect(await listed(A, false)).toContain(old);
  });

  it('loses what is opened, and only for who opened it', async () => {
    const id = await add();
    const before = await listed(B);
    expect(before).toContain(id);
    await as(A, (q) => q.rpc('mark_entity_seen', [id, randomUUID()]));
    expect(await listed(A)).not.toContain(id);
    expect(await listed(B)).toEqual(before);
    expect((await listed(A)).length).toBe(await counted(A));
  });

  it('shows nothing that a person may not read, and nothing to who is no member', async () => {
    const hidden = await add('restricted');
    expect(await listed(B)).not.toContain(hidden);
    expect(await listed(OUTSIDER)).toEqual([]);
  });
});
