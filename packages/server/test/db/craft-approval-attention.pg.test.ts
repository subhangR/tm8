/**
 * 473 against a real Postgres: an approval that waits asks the craft's owner,
 * stops asking when it is answered, and every open screen hears of both.
 */
import { CRAFT_APPROVALS } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CraftSpace, refusal, type Row } from './craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let space: CraftSpace;

beforeAll(async () => {
  database = await createW1ScratchDatabase('craft-attention');
  database.apply(migrationFiles());
  space = await CraftSpace.seed(database);
});
afterAll(async () => {
  await database?.destroy();
}, 30_000);

/** What a craft asks for right now. */
const asked = (craft: string): Promise<Row[]> => database.query(
  `select id, reason, assignee_id, action_type, level, origin, requested_by from public.attention_requests
    where entity_id = $1 and status in ('open', 'acknowledged') order by created_at`, [craft]);
const reasons = async (craft: string): Promise<string[]> => (await asked(craft)).map((r) => r.reason as string);

/** The full events of a craft that `work` made. A touch of its activity is not one: no screen redraws on it. */
async function told(craft: string, work: () => Promise<unknown>): Promise<Row[]> {
  const [{ seq }] = (await database.query<{ seq: string }>('select last_seq seq from public.space_event_seq where space_id = $1', [space.spaceId])) as [{ seq: string }];
  await work();
  return database.query(
    `select event_type, payload ->> 'derived' derived from public.workspace_events
      where space_id = $1 and seq > $2 and payload ->> 'id' = $3 and event_type = 'entity.upsert'`, [space.spaceId, seq, craft]);
}

describe('473: an approval that waits asks the craft\'s owner', () => {
  it('asks once, from the moment every page it covers is written', async () => {
    const craft = await space.product('Asked', [{ role: 'brief', kind: 'doc', title: 'Brief' }], space.agent);
    const [brief] = await space.pages(craft);
    await space.role(craft, await space.doc('Screens', 'Clickable', space.agent), 'prototype', null, space.agent);
    expect(await asked(craft)).toEqual([]);
    await space.write(brief!.id, 'What we build', space.agent);
    const [request, ...more] = await asked(craft);
    expect(more).toEqual([]);
    expect(request).toMatchObject({
      reason: 'Approve the prototype', assignee_id: space.ownerId, action_type: 'approve', level: 'normal', origin: 'system', requested_by: space.agentId,
    });
    await space.write(brief!.id, 'What we build, in other words', space.agent);
    expect((await asked(craft)).map((r) => r.id)).toEqual([request!.id]);
  });

  it('stops when it is answered, and asks for the next one when that can be', async () => {
    const { craft } = await space.readyProduct('One by one');
    for (const { n, title } of CRAFT_APPROVALS) {
      expect(await reasons(craft)).toEqual([title]);
      await space.approve(craft, n);
    }
    expect(await asked(craft)).toEqual([]);
    const settled = await database.query('select status, resolved_by from public.attention_requests where entity_id = $1', [craft]);
    expect(settled).toEqual(Array(3).fill({ status: 'cleared', resolved_by: null }));
  });

  it('asks again when an approved page changes, and waits for a change that was asked for', async () => {
    const { craft, pages } = await space.readyProduct('Again');
    await space.approve(craft, 1);
    await space.write(pages.brief!, 'Changed my mind');
    // The next approval waits for this one now, so only this one is asked.
    expect(await reasons(craft)).toEqual(['Approve the prototype again: a page it covers changed']);
    await space.askForChanges(craft, 1, 'Put it back');
    expect(await asked(craft)).toEqual([]);
    await space.write(pages.brief!, 'Back as it was');
    expect(await reasons(craft)).toEqual(['Approve the prototype']);
  });

  it('stops while it cannot be answered: a page taken out, deleted or emptied', async () => {
    const { craft, pages } = await space.readyProduct('Comes and goes');
    const asks = async (work: Promise<unknown>): Promise<boolean> => { await work; return (await asked(craft)).length > 0; };
    expect(await asks(space.role(craft, pages.brief!, null))).toBe(false);
    expect(await asks(space.role(craft, pages.brief!, 'brief'))).toBe(true);
    expect(await asks(space.remove(pages.brief!))).toBe(false);
    expect(await asks(space.restore(pages.brief!))).toBe(true);
    expect(await asks(space.write(pages.brief!, ''))).toBe(false);
    expect(await asks(space.write(pages.brief!, 'Written again'))).toBe(true);
    expect(await asks(space.removePage(craft, pages.prototype!))).toBe(false);
  });

  it('stays away once a person puts it away, until the next answer on the craft', async () => {
    const { craft, pages } = await space.readyProduct('Put away');
    const state = async () => (await database.query<{ state: string }>('select state from internal.craft_approval_states($1) where approval = 1', [craft]))[0]!.state;
    for (const status of ['resolved', 'dismissed'] as const) {
      expect(await reasons(craft)).toEqual(['Approve the prototype']);
      await space.putAway(craft, status);
      await space.write(pages.brief!, `Said again, ${status}`);
      await space.write(pages.brief!, '');
      await space.write(pages.brief!, `And once more, ${status}`);
      expect(await asked(craft)).toEqual([]);
      // The craft itself still says that it waits.
      expect(await state()).toBe('waiting');
      await space.askForChanges(craft, 1, 'Shorter');
      await space.write(pages.brief!, `Short, ${status}`);
    }
    expect(await reasons(craft)).toEqual(['Approve the prototype']);
  });

  it('is put away by a person only: an agent or a tool run cannot take the question from them', async () => {
    const { craft } = await space.readyProduct('Not for an agent');
    const tool = { ...space.owner, authKind: 'cli', workSessionId: '01a29f47-634f-7379-a63d-93cf1d9d2501' };
    for (const by of [space.agent, tool]) {
      for (const status of ['resolved', 'dismissed'] as const) {
        expect(await refusal(space.putAway(craft, status, by))).toMatchObject({
          code: '42501', message: expect.stringContaining('only a person'), detail: { reason: 'human_session_required' } });
      }
    }
    expect(await reasons(craft)).toEqual(['Approve the prototype']);
  });

  it('is left alone when everything on the craft is resolved: that settles the other questions, for a person and for an agent', async () => {
    const { craft } = await space.readyProduct('Another question');
    for (const by of [space.owner, space.agent]) {
      const question = `Which colour, ${by.authKind}?`;
      await space.ask(craft, question, by);
      expect(await reasons(craft)).toEqual(['Approve the prototype', question]);
      const [{ done }] = (await space.as(by, (q) => q(`select public.resolve_attention_root($1) ->> 'affectedCount' done`, [craft]))) as [{ done: string }];
      expect(done).toBe('1');
      expect(await reasons(craft)).toEqual(['Approve the prototype']);
    }
  });

  it('asks nobody about a deleted craft', async () => {
    const { craft } = await space.readyProduct('Deleted');
    const shown = () => space.as(space.owner, (q) => q(`select reason from public.attention_requests where entity_id = $1 and status = 'open'`, [craft]));
    await space.remove(craft);
    expect(await shown()).toEqual([]);
    await space.restore(craft);
    expect(await shown()).toEqual([{ reason: 'Approve the prototype' }]);
  });

  it('asks the whole space when the owner has left it', async () => {
    const { craft, pages } = await space.readyProduct('Ownerless');
    await database.query('update public.product_crafts set owner_id = $2 where craft_id = $1', [craft, space.otherId]);
    await database.query(`update public.members set status = 'left', left_at = now() where entity_id = $1`, [space.otherId]);
    await space.write(pages.brief!, '');
    await space.write(pages.brief!, 'Back');
    expect((await asked(craft)).map((r) => r.assignee_id)).toEqual([null]);
    await database.query(`update public.members set status = 'active', left_at = null where entity_id = $1`, [space.otherId]);
  });

  it('asks once when both pages are written at the same moment', async () => {
    const craft = await space.product('Together');
    const pages = [await space.doc('Brief', ''), await space.doc('Prototype', '')];
    await space.role(craft, pages[0]!, 'brief');
    await space.role(craft, pages[1]!, 'prototype');
    await Promise.all(pages.map((page) => space.write(page, 'At once')));
    expect(await reasons(craft)).toEqual(['Approve the prototype']);
  });
});

describe('473: its requests are like any other of tm8\'s own', () => {
  /** What one write did to a craft: its request, its events, and whether it rose in the list of crafts. */
  const did = async (craft: string, work: () => Promise<unknown>) => {
    const activity = async () => (await database.query('select activity_at::text at from public.entities where id = $1', [craft]))[0]!.at as string;
    const before = await activity();
    const events = await told(craft, work);
    const rows = await database.query('select * from public.attention_requests where entity_id = $1', [craft]);
    expect(rows).toHaveLength(1);
    const { id: _id, entity_id: _craft, signal_key: _key, created_at: _made, updated_at: _changed, resolved_at, ...row } = rows[0]!;
    return { row: { ...row, resolved: resolved_at !== null }, events, rose: (await activity()) > before };
  };
  const asTm8 = (sql: string, ...params: unknown[]) => database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    await client.query(`select set_config('tm8.identity_id',$1,true), set_config('tm8.actor_id',$2,true)`, [space.agent.identityId, space.agentId]);
    await client.query(`select internal.${sql}`, params);
  });

  it('raised and cleared as 266 does it, which the sync cannot call: the row, the event, the craft\'s activity', async () => {
    const twin = await space.product('As 266 does it');
    const raised = await did(twin, () => asTm8(`raise_attention_signal($1,$2,'test:twin','Approve the prototype','normal','approve',$3)`, space.spaceId, twin, space.agentId));
    const cleared = await did(twin, () => asTm8(`clear_attention_signal($1,'test:twin',$2)`, space.spaceId, twin));
    expect(raised).toMatchObject({ events: [{ event_type: 'entity.upsert', derived: null }], rose: true });

    const craft = await space.product('As the sync does it', [{ role: 'brief', kind: 'doc', title: 'Brief' }]);
    const [brief] = await space.pages(craft);
    await space.role(craft, await space.doc('Screens'), 'prototype');
    // It asks the owner. 266 asks nobody in particular.
    const owned = ({ row, ...rest }: typeof raised) => ({ ...rest, row: { ...row, assignee_id: space.ownerId } });
    expect(await did(craft, () => space.write(brief!.id, 'What we build', space.agent))).toEqual(owned(raised));
    expect(await did(craft, () => space.approve(craft, 1))).toEqual(owned(cleared));
  });
});

describe('473: open screens hear of it', () => {
  it('of an answer, whether or not a request was still open', async () => {
    const { craft } = await space.readyProduct('Heard');
    await space.putAway(craft);
    expect(await told(craft, () => space.askForChanges(craft, 1, 'Bigger'))).toEqual([{ event_type: 'entity.upsert', derived: 'approvals' }]);
    // This one also asks for the next approval, which is a change of its own.
    expect(await told(craft, () => space.approve(craft, 1))).toEqual([{ event_type: 'entity.upsert', derived: null }]);
  });

  it('of a new version of a page with a role, and of no other page', async () => {
    const { craft, pages } = await space.readyProduct('Versions');
    expect(await told(craft, () => space.write(pages.runbook!, 'More'))).toHaveLength(1);
    const notes = await space.doc('Notes');
    await space.addPage(craft, notes);
    expect(await told(craft, () => space.write(notes, 'More'))).toEqual([]);
  });

  it('once for each thing done, however many pages it moves', async () => {
    let craft = '';
    const events = await database.query('select max(seq) seq from public.workspace_events');
    craft = await space.product('Many pages', ['brief', 'solution', 'tests', 'runbook'].map((role) => ({ role, kind: 'doc', title: role })));
    const upserts = await database.query(
      `select payload ->> 'derived' derived from public.workspace_events where seq > $1 and payload ->> 'id' = $2 and event_type = 'entity.upsert'`,
      [events[0]!.seq, craft]);
    // Its birth, and its pages.
    expect(upserts).toEqual([{ derived: null }, { derived: 'approvals' }]);
  });
});

describe('470 to 473: what the rest of tm8 pays', () => {
  const OURS = ['craft_page_moves', 'craft_lock', 'craft_page_role_guard', 'craft_approvals_changed', 'craft_approvals_sync', 'craft_product'];
  /** What a statement called of 470 to 473, and how often it looked into `edges`. A row lock of theirs is taken in `craft_lock` and nowhere else. */
  const cost = (work: string, ...params: unknown[]) => database.transaction(async (client) => {
    // The tables of a test are so small that Postgres would read them whole.
    await client.query("set local track_functions = 'all'; set local enable_seqscan = off");
    await client.query(`select set_config('tm8.identity_id',$1,true), set_config('tm8.auth_kind','browser',true)`, [space.owner.identityId]);
    const count = async () => (await client.query<{ calls: Record<string, number>; lookups: number }>(
      `select coalesce((select jsonb_object_agg(funcname, calls) from pg_stat_xact_user_functions where funcname = any($1)), '{}') calls,
              (select sum(pg_stat_get_xact_numscans(indexrelid))::int from pg_index where indrelid = 'public.edges'::regclass) lookups`, [OURS])).rows[0]!;
    // The counters are the connection's, so what it did before is taken off.
    const before = await count();
    await client.query(`select ${work}`, params);
    const after = await count();
    return {
      calls: Object.fromEntries(Object.entries(after.calls).map(([name, n]) => [name, n - (before.calls[name] ?? 0)]).filter(([, n]) => n !== 0)),
      lookups: after.lookups - before.lookups,
    };
  });

  it('a page without a role: one lookup by index, and no lock; a task, a session or a chat: nothing', async () => {
    const doc = await space.doc('Notes');
    await space.addPage(await space.blank('Holds notes'), doc);
    expect(await cost(`public.update_document($1,1,null,null,'Saved')`, doc)).toEqual({ calls: { craft_page_moves: 1 }, lookups: 1 });
    const task = ((await space.as(space.owner, (q) => q('select public.create_task($1,$2) r', [space.spaceId, 'Can have no role'])))[0]!.r.entity as { id: string }).id;
    expect((await cost('public.move_entity($1,null,7,1,null)', task)).calls).toEqual({});
    // The same save of a page with a role takes its craft first, and settles it after.
    const { pages } = await space.readyProduct('Pays for itself');
    expect((await cost(`public.update_document($1,1,null,null,'Saved')`, pages.runbook)).calls).toMatchObject({ craft_page_moves: 1, craft_lock: 1, craft_approvals_sync: 1 });
  });

  it('a blank craft: nothing, when it is given a page, renamed or read', async () => {
    const craft = await space.blank('Costs nothing');
    const doc = await space.doc('Its page');
    for (const [work, ...params] of [
      ['public.set_collection_item($1,$2)', craft, doc], [`public.update_craft_entity($1,1,null,'Renamed')`, craft], ['internal.craft_summary($1)', craft],
    ] as [string, ...string[]][]) expect((await cost(work, ...params)).calls).toEqual({});
    expect((await cost('internal.craft_summary($1)', await space.product('Read'))).calls).toEqual({ craft_product: 1 });
  });
});
