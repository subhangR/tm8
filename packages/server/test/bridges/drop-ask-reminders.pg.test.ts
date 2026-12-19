/**
 * Migration 462: the bridge ask ledger (448, 452) is dropped. Reminders are tm8 loops and asks are tm8 tasks.
 *
 * Position-pinned: the chain is applied up to 461, a live and an ended bridge are given `policy.askReminders` and a
 * ledger row, then 462 is applied on top of that data. Afterwards:
 *   - no stored policy names askReminders (the ended bridge too, which the row guard would otherwise refuse);
 *   - the validator refuses askReminders as an unknown field again;
 *   - public.bridge_items and all ten 448/452 functions are gone.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 240_000 });

const DROP = '462_drop_bridge_ask_reminders.sql';
const GONE = [
  'bridge_set_ask_reminders', 'bridge_items_set_state', 'bridge_items_list', 'bridge_ask_reminders_settings',
  'bridge_items_mark_reminded', 'bridge_items_live_json', 'bridge_items_sync', 'bridge_ask_reminders_due',
  'bridge_item_rank', 'validate_ask_reminder_int',
];

let scratch: W1ScratchDatabase;
let db: Db;
const spaceId = randomUUID(), ownerMember = randomUUID(), teammate = randomUUID();
const ownerIdentity = `dar-${randomUUID()}`, ownerAccount = randomUUID(), connection = randomUUID();
const sessions = [randomUUID(), randomUUID()];
const bridges: string[] = [];

const human = (): DbClaims => ({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() });
const owner = <T>(sql: string, params: unknown[] = []) => scratch.transaction(async (c) => {
  await c.query('set local role tm8_graph_owner');
  return (await c.query(sql, params)).rows as T[];
});
const version = async (id: string) => Number((await owner<{ version: number }>('select version from public.entities where id = $1', [id]))[0]!.version);
const patchPolicy = async (id: string, policy: Record<string, unknown>) =>
  db.tx(human(), async (q) => q.rpc('update_bridge', [id, await version(id), JSON.stringify({ policy }), null, randomUUID()]));
const policies = async () => (await owner<{ entity_id: string; policy: Record<string, unknown> }>(
  'select entity_id, policy from public.bridges where entity_id = any($1::uuid[]) order by entity_id', [bridges]));

describe('462: the bridge ask ledger is dropped', () => {
  beforeAll(async () => {
    const before = migrationFiles().filter((f) => f < DROP);
    expect(migrationFiles()).toContain(DROP);
    for (const f of ['448_bridge_ask_reminders.sql', '452_bridge_follow_ups_no_expiry.sql']) expect(before).toContain(f);
    expect(before.at(-1)! < DROP && before.length + 1 === migrationFiles().filter((f) => f <= DROP).length).toBe(true);
    scratch = await createW1ScratchDatabase('bridges_drop_ask_reminders');
    scratch.apply(before);
    db = createDb(scratch.url, { max: 4 });
    await scratch.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.user_profiles(identity_id, display_name) values ($1,'Owner')`, [ownerIdentity]);
      await c.query(`insert into public.accounts(id, identity_id, username, is_node_admin) values ($1,$2,'dar',true)`, [ownerAccount, ownerIdentity]);
      await c.query(`insert into public.spaces(id, name, created_by_identity) values ($1,'DAR',$2)`, [spaceId, ownerIdentity]);
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'member',$1)`, [ownerMember, spaceId]);
      await c.query(`insert into public.members(entity_id, space_id, identity_id, role, display_name) values ($1,$2,$3,'owner','Owner')`,
        [ownerMember, spaceId, ownerIdentity]);
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'team_member',$3)`, [teammate, spaceId, ownerMember]);
      await c.query(`insert into public.team_members(entity_id, owner_member_id, name, role, identity) values ($1,$2,'Desk Bot','worker','persona')`,
        [teammate, ownerMember]);
      for (const s of sessions) {
        await c.query(`insert into public.entities(id, space_id, kind, created_by, visibility) values ($1,$2,'work_session',$3,'space')`,
          [s, spaceId, teammate]);
        await c.query(`insert into public.work_sessions(entity_id, title, status, share_mode, started_at) values ($1,'Desk','running','none',now())`, [s]);
      }
      await c.query(`insert into public.bridge_connections(id, provider, owner_account_id, label, status) values ($1,'whatsapp',$2,'+91 …4470','linked')`,
        [connection, ownerAccount]);
    });
    await db.tx(human(), (q) => q.rpc('offer_bridge_connection', [connection, spaceId, 'public', null, randomUUID()]));
    for (const [i, s] of sessions.entries()) {
      const created = await db.tx(human(), (q) =>
        q.rpc<{ entity: { id: string } }>('create_bridge', [spaceId, connection, `12036346${i}@g.us`,
          JSON.stringify({ kind: 'group', title: `Group ${i}`, memberCount: 4 }), s,
          JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }),
          teammate, null, null, true, null, null, randomUUID()]));
      bridges.push(created.entity.id);
    }
    // The live bridge has reminders on, the other had them switched off (null) and then ended. Both have a ledger row.
    await patchPolicy(bridges[0]!, { askReminders: { timezone: 'Asia/Dubai', remindEveryMin: 5 } });
    await patchPolicy(bridges[1]!, { askReminders: null });
    for (const b of bridges) {
      await owner(`insert into public.bridge_items(bridge_id, source_key, kind, excerpt, state, short_no, asked_at)
                   values ($1, 'msg:' || gen_random_uuid(), 'ask', 'send the deck', 'open', 1, now())`, [b]);
    }
    await owner('update public.bridges set ended_at = now() where entity_id = $1', [bridges[1]]);
    bridges.sort();
    expect((await policies()).every((p) => 'askReminders' in p.policy)).toBe(true);
    scratch.apply([DROP]);
  });

  afterAll(async () => { await db?.end(); await scratch?.destroy(); });

  it('strips askReminders from every stored policy, the ended bridge included, and keeps the rest', async () => {
    const rows = await policies();
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.policy).not.toHaveProperty('askReminders');
      expect(r.policy).toMatchObject({ trigger: 'mention', direction: 'both', voice: 'named' });
    }
    const [ended] = await owner<{ n: number }>('select count(*)::int as n from public.bridges where ended_at is not null and entity_id = any($1::uuid[])', [bridges]);
    expect(ended!.n).toBe(1);
  });

  it('the row guard is back on and the validator refuses askReminders as an unknown field', async () => {
    const [guard] = await owner<{ tgenabled: string }>(
      `select tgenabled from pg_trigger where tgname = 'bridges_guard' and tgrelid = 'public.bridges'::regclass`);
    expect(guard!.tgenabled).toBe('O');
    const live = (await owner<{ entity_id: string }>('select entity_id from public.bridges where ended_at is null and entity_id = any($1::uuid[])', [bridges]))[0]!.entity_id;
    await expect(patchPolicy(live, { askReminders: null })).rejects.toThrow(/unknown bridge policy field askReminders/);
    await expect(patchPolicy(live, { askReminders: { timezone: 'UTC' } })).rejects.toThrow(/unknown bridge policy field askReminders/);
    await patchPolicy(live, { resumeReport: { timezone: 'UTC' } });
  });

  it('drops public.bridge_items and the ten 448/452 functions', async () => {
    const [table] = await owner<{ t: string | null }>(`select to_regclass('public.bridge_items')::text as t`);
    expect(table!.t).toBeNull();
    const left = await owner<{ proname: string }>('select proname from pg_proc where proname = any($1::text[])', [GONE]);
    expect(left).toEqual([]);
  });
});
