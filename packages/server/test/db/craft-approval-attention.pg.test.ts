/**
 * 473 against a real Postgres: an approval that waits asks the craft's owner,
 * stops asking when it is answered, and every open screen hears of both.
 */
import { CRAFT_APPROVALS } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CraftSpace, type Row } from './craft-space.js';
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

  it('asks nobody about a deleted craft', async () => {
    const { craft } = await space.readyProduct('Deleted');
    await space.remove(craft);
    expect(await asked(craft)).toEqual([]);
    await space.restore(craft);
    expect(await reasons(craft)).toEqual(['Approve the prototype']);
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

describe('473: open screens hear of it', () => {
  it('of an answer, whether or not a request was still open', async () => {
    const { craft } = await space.readyProduct('Heard');
    await database.query(`update public.attention_requests set status = 'dismissed' where entity_id = $1`, [craft]);
    expect(await told(craft, () => space.askForChanges(craft, 1, 'Bigger'))).toEqual([{ event_type: 'entity.upsert', derived: 'approvals' }]);
    expect((await told(craft, () => space.approve(craft, 1))).length).toBeGreaterThan(0);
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
