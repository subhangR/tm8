/**
 * Migration 448: ask reminders, stored path. Group messages go in through the
 * runtime's own door; digests go out through the real `postBridgeNotice`.
 *
 *   - the policy validator takes `askReminders: {timezone, ...minutes}` or null;
 *   - the due door lists opted-in bridges, only for the bridges worker;
 *   - a sweep folds the log into bridge_items and posts one digest; a reply
 *     acknowledges but does not close a request; threaded evidence closes it;
 *   - repeats follow remindEvery, continue beyond maxReminders, and never repeat a round;
 *   - /done-style closes stick across re-folds; /later snoozes;
 *   - only a space admin switches it (bridge_set_ask_reminders).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { postBridgeNotice } from '../../src/bridges/outbox.js';
import { createAskReminder, type LiveItem } from '../../src/bridges/ask-reminders.js';
import { issueBridgeRuntimeSession } from '../../src/identity/pg-auth.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 240_000 });

let scratch: W1ScratchDatabase;
let db: Db;
const spaceId = randomUUID(), ownerMember = randomUUID(), teammate = randomUUID(), session = randomUUID();
const ownerIdentity = `ar-${randomUUID()}`, ownerAccount = randomUUID(), connection = randomUUID();
const GROUP = '120363448@g.us';
let bridge = '';
let runtimeSession = '';
let seq = 0;

const runtime = (): DbClaims => ({ identityId: ownerIdentity, authKind: 'bridge_runtime', authSessionId: runtimeSession, requestId: randomUUID() });
const human = (): DbClaims => ({ identityId: ownerIdentity, authKind: 'browser', requestId: randomUUID() });
const owner = <T>(sql: string, params: unknown[] = []) => scratch.transaction(async (c) => {
  await c.query('set local role tm8_graph_owner');
  return (await c.query(sql, params)).rows as T[];
});
const inbound = async (body: string, name = 'Tharak', replyToSeq: number | null = null) => {
  seq += 1;
  const r = await db.rpc<{ messageId: string }>(runtime(), 'bridge_runtime_inbound', [JSON.stringify({
    connectionId: connection, conversationId: GROUP, externalMessageId: `3EB0AR${seq}`,
    sender: { externalId: `91980000000${name.length}@s.whatsapp.net`, altId: null, name, fromMe: false },
    body, kind: 'text', media: [],
    replyTo: replyToSeq === null ? null : { externalMessageId: `3EB0AR${replyToSeq}`, senderExternalId: '919800000006@s.whatsapp.net', media: null }, mentions: [], ts: 1_790_300_000 + seq,
  }), false]);
  return { id: r.messageId, seq };
};
const version = async () => Number((await owner<{ version: number }>('select version from public.entities where id = $1', [bridge]))[0]!.version);
const patchPolicy = async (policy: Record<string, unknown>) =>
  db.tx(human(), async (q) => q.rpc('update_bridge', [bridge, await version(), JSON.stringify({ policy }), null, randomUUID()]));
const setQuiet = (quiet: { start: string; end: string } | null) =>
  owner('update public.bridges set quiet_hours = $2::jsonb where entity_id = $1', [bridge, quiet ? JSON.stringify(quiet) : null]);
/** Every notice the bridge posted to its log, oldest first (inbound copies are authored by the bridge too). */
const notices = async () => (await owner<{ body: string }>(
  `select body from public.messages where author_id = $1 and message_batch_id like 'bridge-notice:%' order by created_at, entity_id`, [bridge])).map(r => r.body);
describe('448: bridge ask reminders', () => {
  beforeAll(async () => {
    scratch = await createW1ScratchDatabase('bridges_ask_reminders');
    scratch.apply(migrationFiles());
    db = createDb(scratch.url, { max: 4 });
    await scratch.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.user_profiles(identity_id, display_name) values ($1,'Owner')`, [ownerIdentity]);
      await c.query(`insert into public.accounts(id, identity_id, username, is_node_admin) values ($1,$2,'rr',true)`, [ownerAccount, ownerIdentity]);
      await c.query(`insert into public.spaces(id, name, created_by_identity) values ($1,'RR',$2)`, [spaceId, ownerIdentity]);
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'member',$1)`, [ownerMember, spaceId]);
      await c.query(`insert into public.members(entity_id, space_id, identity_id, role, display_name) values ($1,$2,$3,'owner','Owner')`,
        [ownerMember, spaceId, ownerIdentity]);
      await c.query(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'team_member',$3)`, [teammate, spaceId, ownerMember]);
      await c.query(`insert into public.team_members(entity_id, owner_member_id, name, role, identity) values ($1,$2,'Desk Bot','worker','persona')`,
        [teammate, ownerMember]);
      await c.query(`insert into public.entities(id, space_id, kind, created_by, visibility) values ($1,$2,'work_session',$3,'space')`,
        [session, spaceId, teammate]);
      await c.query(`insert into public.work_sessions(entity_id, title, status, share_mode, started_at) values ($1,'Desk','running','none',now())`, [session]);
      await c.query(`insert into public.bridge_connections(id, provider, owner_account_id, label, status) values ($1,'whatsapp',$2,'+91 …4470','linked')`,
        [connection, ownerAccount]);
    });
    await db.tx(human(), (q) => q.rpc('offer_bridge_connection', [connection, spaceId, 'public', null, randomUUID()]));
    const created = await db.tx(human(), (q) =>
      q.rpc<{ entity: { id: string } }>('create_bridge', [spaceId, connection, GROUP,
        JSON.stringify({ kind: 'group', title: 'Orchestration', memberCount: 4 }), session,
        JSON.stringify({ trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'anyone', voice: 'named', style: null }),
        teammate, null, null, true, null, null, randomUUID()]));
    bridge = created.entity.id;
    runtimeSession = (await issueBridgeRuntimeSession(db, { identityId: ownerIdentity, nodeAdmin: true, requestId: 'mint' }, 'rr')).sessionId;
  });

  afterAll(async () => { await db?.end(); await scratch?.destroy(); });

  const worker = (): DbClaims => ({ requestId: randomUUID(), backgroundJob: 'bridges.runtime' } as DbClaims);
  const items = async () => owner<{ short_no: number; kind: string; state: string; excerpt: string; remind_count: number; silenced: boolean }>(
    'select short_no, kind, state, excerpt, remind_count, silenced from public.bridge_items where bridge_id = $1 order by short_no', [bridge]);
  const later = (min: number) => new Date(Date.now() + min * 60_000);
  const reminder = (min: number) => createAskReminder({ db, postNotice: postBridgeNotice, now: () => later(min), everySweep: true });

  it('the policy takes {timezone, ...} or null and refuses anything else', async () => {
    await expect(patchPolicy({ askReminders: { timezone: 'Mars/Olympus' } })).rejects.toThrow(/is not a time zone/);
    await expect(patchPolicy({ askReminders: { timezone: 'UTC', extra: 1 } })).rejects.toThrow(/policy.askReminders must be/);
    await expect(patchPolicy({ askReminders: { timezone: 'UTC', remindEveryMin: 1 } })).rejects.toThrow(/remindEveryMin must be a whole number from 5/);
    await expect(patchPolicy({ askReminders: { timezone: 'UTC', maxReminders: 2.5 } })).rejects.toThrow(/maxReminders/);
    await expect(patchPolicy({ askReminders: true })).rejects.toThrow(/policy.askReminders must be/);
    await patchPolicy({ askReminders: null });
    await patchPolicy({ askReminders: { timezone: 'Asia/Dubai', remindAfterMin: 5, remindEveryMin: 5, commitmentsAfterMin: 5, maxReminders: 2 } });
    const [row] = await owner<{ v: unknown }>(`select policy -> 'askReminders' as v from public.bridges where entity_id = $1`, [bridge]);
    expect(row!.v).toMatchObject({ timezone: 'Asia/Dubai', remindEveryMin: 5 });
  });

  it('the due door lists opted-in bridges, only for the bridges worker', async () => {
    const due = await db.rpc<{ bridgeId: string; quiet: boolean; settings: unknown }[]>(worker(), 'bridge_ask_reminders_due', [new Date().toISOString()]);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ bridgeId: bridge, quiet: false, settings: { timezone: 'Asia/Dubai' } });
    await expect(db.rpc(human(), 'bridge_ask_reminders_due', [])).rejects.toThrow();
    await expect(db.rpc(human(), 'bridge_items_list', [bridge])).rejects.toThrow();
  });

  let deck = { id: '', seq: 0 };
  it('a live conversation is not interrupted; then one digest names what is open', async () => {
    deck = await inbound('Can you send the deck to the client by Friday?');
    await inbound('morning all, lunch was great', 'Ravi');
    await inbound('Please book the venue for the offsite', 'Ravi');
    // One minute later: the group just spoke, and the asks are not 5 minutes old.
    expect(await reminder(1).sweep()).toBe(0);
    expect(await notices()).toEqual([]);
    expect((await items()).map(i => [i.short_no, i.state])).toEqual([[1, 'open'], [2, 'open']]);
    expect(await reminder(6).sweep()).toBe(1);
    const posted = await notices();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatch(/^⏰ Still open here \(2\):\n1\. Tharak, \dm ago: "Can you send the deck to the client by Friday\?"\n2\. Ravi, \dm ago: "Please book the venue for the offsite"\nReply \/done 1/);
    expect((await items()).map(i => i.remind_count)).toEqual([1, 1]);
    // The same round again (a retry, a second process): nothing new.
    expect(await reminder(7).sweep()).toBe(0);
    expect(await notices()).toHaveLength(1);
  });

  it('a reply acknowledges a request but does not close it; a threaded "done" closes it', async () => {
    await inbound('on it 👍', 'Ravi', deck.seq);
    await reminder(13).sweep();
    expect((await items())[0]).toMatchObject({ state: 'acknowledged' });
    await inbound('sent ✅', 'Ravi', deck.seq);
    await reminder(14).sweep();
    expect((await items())[0]).toMatchObject({ state: 'done' });
  });

  it('repeats beyond the old count limit without silence or a last reminder', async () => {
    const all = await notices();
    expect(all).toHaveLength(2);
    const text = all.at(-1)!;
    expect(text).toMatch(/^⏰ Still open here \(2\):/);
    expect(text).toContain('(acknowledged, not done)');
    expect(text).toMatch(/2\. Ravi, \d+m ago: "Please book the venue for the offsite"/);
    expect((await items())[1]).toMatchObject({ remind_count: 2, silenced: false });
    expect(await reminder(40).sweep()).toBe(1);
    expect(await notices()).toHaveLength(3);
    expect((await notices()).at(-1)).not.toContain('last reminder');
    await db.rpc(worker(), 'bridge_items_set_state', [bridge, [2], 'done', null, 'Tharak', new Date().toISOString()]);
  });

  it('closed by a member, it stays closed across re-folds; /later snoozes', async () => {
    const venue = await inbound('please fix the zip upload');
    await reminder(50).sweep();
    const live = await db.rpc<LiveItem[]>(worker(), 'bridge_items_list', [bridge]);
    const zip = live.find(i => i.excerpt.includes('zip'))!;
    expect(await db.rpc<number[]>(worker(), 'bridge_items_set_state', [bridge, [zip.no], 'later', later(120).toISOString(), 'Tharak', new Date().toISOString()])).toEqual([zip.no]);
    expect(await reminder(60).sweep()).toBe(0);
    expect(await db.rpc<number[]>(worker(), 'bridge_items_set_state', [bridge, [zip.no, 999], 'done', null, 'Tharak', new Date().toISOString()])).toEqual([zip.no]);
    await reminder(61).sweep();
    expect((await items()).find(i => i.short_no === zip.no)).toMatchObject({ state: 'done' });
    expect(venue.id).toBeTruthy();
  });

  it('A14 proactively nudges a pending group task without another inbound request', async () => {
    await patchPolicy({ askReminders: { timezone: 'Asia/Dubai', remindAfterMin: 5, remindEveryMin: 5 } });
    const task = randomUUID();
    await owner(`insert into public.entities(id, space_id, kind, created_by) values ($1,$2,'task',$3)`, [task, spaceId, ownerMember]);
    await owner("insert into public.tasks(entity_id,title,work_status) values($1,'Ship timed reminders','working')", [task]);
    await scratch.transaction(async c => {
      await c.query('set local role tm8_graph_owner');
      await c.query("select internal.w1_set_writer('entity_recorder')");
      await c.query(`insert into public.edges(space_id,src_id,dst_id,type,props,created_by)
        values($1,$2,$3,'authored_from',$5::jsonb,$4)`, [spaceId, task, bridge, ownerMember, JSON.stringify({
        bridgeId: bridge, origins: [{ messageId: null, providerMessageId: 'a14-task', sender: { memberId: ownerMember },
          command: '/task', inherited: false, viaSessionId: null, depth: 0 }],
      })]);
    });
    // No inbound(), no agent turn: only the real server sweeper and its DB ledger/outbox.
    let clock = later(120);
    const job = createAskReminder({ db, postNotice: postBridgeNotice, now: () => clock, everySweep: true });
    await job.sweep(); // discovers the task at t=120
    const before = (await notices()).length;
    clock = later(126);
    expect(await job.sweep()).toBe(1);
    const after = await notices();
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toContain('Task "Ship timed reminders (working)"');
    expect(await job.sweep()).toBe(0);
  });

  it('no expiry after 90 days; reconfirms once and continues past hundreds of reminders', async () => {
    const source = await inbound('please verify the long-running follow-up');
    const job = reminder(300);
    await job.sweep();
    await owner(`update public.bridge_items set asked_at = now() - interval '90 days',
      remind_count = 300, reminded_at = null where bridge_id = $1 and message_id = $2`, [bridge, source.id]);
    const before = (await notices()).length;
    await reminder(310).sweep();
    expect((await notices()).length).toBe(before + 1);
    expect((await notices()).at(-1)).toContain('still wanted?');
    const live = await db.rpc<LiveItem[]>(worker(), 'bridge_items_list', [bridge]);
    const item = live.find(i => i.excerpt.includes('long-running'))!;
    expect(item).toMatchObject({ state: 'open', silenced: false, remindCount: 301 });
    expect(item.reconfirmedAt).toBeTruthy();
    await reminder(320).sweep();
    expect((await notices()).at(-1)).not.toContain('still wanted?');
    expect((await db.rpc<LiveItem[]>(worker(), 'bridge_items_list', [bridge])).find(i => i.id === item.id)!.remindCount).toBe(302);
  });

  it('only a space admin switches it; off stops the sweep', async () => {
    await expect(db.rpc(worker(), 'bridge_set_ask_reminders', [bridge, null])).rejects.toThrow();
    const r = await db.tx(human(), q => q.rpc<{ askReminders: unknown }>('bridge_set_ask_reminders', [bridge, JSON.stringify({ timezone: 'UTC', remindEveryMin: 10 })]));
    expect(r.askReminders).toEqual({ timezone: 'UTC', remindEveryMin: 10 });
    await expect(db.tx(human(), q => q.rpc('bridge_set_ask_reminders', [bridge, JSON.stringify({ timezone: 'UTC', remindEveryMin: 2 })]))).rejects.toThrow();
    await db.tx(human(), q => q.rpc('bridge_set_ask_reminders', [bridge, null]));
    expect(await db.rpc<unknown[]>(worker(), 'bridge_ask_reminders_due', [new Date().toISOString()])).toEqual([]);
    const s = await db.rpc<{ askReminders: unknown }>(worker(), 'bridge_ask_reminders_settings', [bridge]);
    expect(s.askReminders).toBeNull();
  });
});
