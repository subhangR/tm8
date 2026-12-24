/**
 * 470 against a real Postgres: a craft can be a PRODUCT, and a product craft's
 * pages have ROLES.
 */
import { CRAFT_ROLE_KINDS } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CraftSpace, ROLES, cmid, refusal, type Sql } from './craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const PAGES = [
  { role: 'brief', kind: 'doc', title: 'Brief' },
  { role: 'architecture', kind: 'graph', title: 'Architecture' },
  { role: 'runbook', kind: 'doc', title: 'Runbook' },
];

let database: W1ScratchDatabase;
let space: CraftSpace;

beforeAll(async () => {
  database = await createW1ScratchDatabase('product-crafts');
  database.apply(migrationFiles());
  space = await CraftSpace.seed(database);
});
afterAll(async () => {
  await database?.destroy();
}, 30_000);

const ownerOf = async (craft: string): Promise<string | undefined> =>
  (await database.query<{ owner_id: string }>('select owner_id from public.product_crafts where craft_id = $1', [craft]))[0]?.owner_id;

describe('470: a craft is blank or a product', () => {
  it('a craft made as before is blank', async () => {
    expect(await ownerOf(await space.blank('As today'))).toBeUndefined();
  });

  it('a product is made with its pages in order, each in its role', async () => {
    const craft = await space.product('Dashboard', PAGES);
    expect(await ownerOf(craft)).toBe(space.ownerId);
    const pages = await space.pages(craft);
    // The place of a page is the place of its role, so the prototype's stays free.
    expect(pages.map(({ position, role }) => [position, role])).toEqual([[1, 'brief'], [4, 'architecture'], [8, 'runbook']]);
    const made = await database.query('select id, kind from public.entities where id = any($1) and deleted_at is null', [pages.map((p) => p.id)]);
    expect(pages.map((p) => made.find((e) => e.id === p.id)?.kind)).toEqual(['doc', 'graph', 'doc']);
  });

  it('makes a graph page of the type it is asked for', async () => {
    const craft = await space.product('Two graphs', [
      { role: 'architecture', kind: 'graph', title: 'Architecture', graphType: 'mermaid' }, { role: 'plan', kind: 'graph', title: 'Build plan' }]);
    expect(await database.query(
      `select c.props ->> 'pageRole' role, g.graph_type type from public.edges c join public.graphs g on g.entity_id = c.dst_id
        where c.src_id = $1 order by role`, [craft])).toEqual([{ role: 'architecture', type: 'mermaid' }, { role: 'plan', type: 'entity' }]);
  });

  it('belongs to the person whose agent made it', async () => {
    const craft = await space.product('Made by an agent', [], space.agent);
    expect(await ownerOf(craft)).toBe(space.ownerId);
    const [row] = await database.query('select created_by from public.entities where id = $1', [craft]);
    expect(row!.created_by).toBe(space.agentId);
  });

  it('is made once however often it is asked for', async () => {
    const id = cmid('twice');
    const first = await space.product('Once', PAGES, space.owner, id);
    expect(await space.product('Once', PAGES, space.owner, id)).toBe(first);
    expect(await space.pages(first)).toHaveLength(3);
  });

  it('is one command: every event of its making has its mutation id', async () => {
    const id = cmid('events');
    const [{ seq }] = (await database.query<{ seq: string }>('select last_seq seq from public.space_event_seq where space_id = $1', [space.spaceId])) as [{ seq: string }];
    const craft = await space.product('Its events', PAGES, space.owner, id);
    const events = await database.query('select client_mutation_id id, payload from public.workspace_events where space_id = $1 and seq > $2 order by seq', [space.spaceId, seq]);
    expect(events[0]).toMatchObject({ payload: { id: craft } });
    expect(events.length).toBeGreaterThan(6);
    expect(new Set(events.map((event) => event.id))).toEqual(new Set([id]));
  });

  it('reads the events of its own making, and not the whole log of the server', async () => {
    // A space with a long life. On a real one this took more than the 12 seconds a statement may, and no product could be made (493).
    await database.query(
      `insert into public.workspace_events(space_id, seq, event_type, payload) select $1, -g, 'entity.upsert', jsonb_build_object('id', g) from generate_series(1, 20000) g`, [space.spaceId]);
    await database.query('analyze public.workspace_events');
    // How often this connection has read the whole table. It counts since before this transaction, so the difference says it.
    const whole = async (q: Sql) => (await q(`select seq_scan::integer as times from pg_stat_xact_user_tables where relname = 'workspace_events'`))[0]!.times as number;
    const [before, after] = await space.as(space.owner, async (q) => {
      const had = await whole(q);
      await q(`select public.create_product_craft($1, 'In a long life', null, '', $2, null, null, $3)`, [space.spaceId, JSON.stringify(PAGES), cmid('long-life')]);
      return [had, await whole(q)];
    });
    expect(after - before).toBe(0);
    await database.query('delete from public.workspace_events where seq < 0');
  });

  it('refuses a page it cannot make empty, and makes nothing', async () => {
    const error = await refusal(space.product('No artifact', [{ role: 'prototype', kind: 'artifact', title: 'Prototype' }]));
    expect(error.code).toBe('22023');
    expect(await database.query(`select 1 from public.crafts where title = 'No artifact'`)).toEqual([]);
  });

  it('is refused to someone outside the space', async () => {
    const outsider = { identityId: 'nobody', authKind: 'browser' };
    expect((await refusal(space.product('Not theirs', [], outsider))).code).toBe('42501');
  });
});

describe('470: a page has a role', () => {
  it('goes in at the place of its role, and keeps the place it has', async () => {
    const craft = await space.product('Places', PAGES);
    const prototype = await space.doc('Screens');
    await space.role(craft, prototype, 'prototype');
    expect((await space.pages(craft)).map((p) => p.role)).toEqual(['brief', 'prototype', 'architecture', 'runbook']);

    const notes = await space.doc('Notes');
    await space.addPage(craft, notes);
    expect((await space.pages(craft)).at(-1)).toEqual({ id: notes, position: 9, role: null });
    await space.role(craft, notes, 'solution');
    expect((await space.pages(craft)).at(-1)).toEqual({ id: notes, position: 9, role: 'solution' });
    await space.role(craft, notes, 'solution', 3);
    expect((await space.pages(craft)).map((p) => p.role)).toEqual(['brief', 'prototype', 'solution', 'architecture', 'runbook']);
  });

  it('keeps its role when it is moved, and gives it up when told to', async () => {
    const craft = await space.product('Moves', PAGES);
    const [brief] = await space.pages(craft);
    await space.addPage(craft, brief!.id, 6);
    expect((await space.pages(craft)).map((p) => p.role)).toEqual(['architecture', 'brief', 'runbook']);
    await space.role(craft, brief!.id, null);
    expect((await space.pages(craft)).find((p) => p.id === brief!.id)).toEqual({ id: brief!.id, position: 6, role: null });
  });

  it('takes every role there is, and no other', async () => {
    const craft = await space.product('Every role');
    for (const role of ROLES) await space.role(craft, await space.doc(role), role);
    expect((await space.pages(craft)).map((p) => p.role)).toEqual(ROLES);
    expect((await refusal(space.role(craft, await space.doc('Extra'), 'budget'))).code).toBe('22023');
  });

  it('is one page for each role, and says which page has it', async () => {
    const craft = await space.product('One each', PAGES);
    const [brief] = await space.pages(craft);
    const rival = await space.doc('Another brief');
    const error = await refusal(space.role(craft, rival, 'brief'));
    expect(error).toMatchObject({ code: 'TCC01', detail: { reason: 'role_taken', role: 'brief', entityId: brief!.id } });
    await space.removePage(craft, brief!.id);
    await space.role(craft, rival, 'brief');
    expect((await space.pages(craft))[0]).toMatchObject({ id: rival, role: 'brief' });
  });

  it('takes a deleted page\'s role back, and the page returns without one', async () => {
    const craft = await space.product('Deleted brief', PAGES);
    const [brief] = await space.pages(craft);
    await space.remove(brief!.id);
    const next = await space.doc('The next brief');
    await space.role(craft, next, 'brief');
    await space.restore(brief!.id);
    expect((await space.pages(craft)).filter((p) => [brief!.id, next].includes(p.id)))
      .toEqual(expect.arrayContaining([{ id: brief!.id, position: 1, role: null }, { id: next, position: 1, role: 'brief' }]));
  });

  it('gives a role to one of two that ask at the same time', async () => {
    const craft = await space.product('A race');
    const rivals = [await space.doc('Left'), await space.doc('Right')];
    const outcomes = await Promise.allSettled(rivals.map((page) => space.role(craft, page, 'plan')));
    expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await space.pages(craft)).filter((p) => p.role === 'plan')).toHaveLength(1);
  });

  it('is only for a page that cannot change without its version moving', async () => {
    const craft = await space.product('What can have one');
    const made = (door: string) => space.as(space.owner, async (q) => (await q(`select public.${door}($1,'Changes by itself') #>> '{entity,id}' id`, [space.spaceId]))[0]!.id as string);
    const can: Record<string, string> = {
      doc: await space.doc('Doc'), graph: await space.graph('Graph'), drawing: await space.drawing('Drawing', []),
      artifact: await space.publish('Artifact', '<p>1</p>'), file: await space.file('notes.txt', 'Notes'),
    };
    expect(Object.keys(can)).toEqual(CRAFT_ROLE_KINDS);
    for (const page of Object.values(can)) {
      await space.role(craft, page, 'brief');
      await space.role(craft, page, null);
    }
    const cannot = {
      craft: await space.blank('Craft'), story: await made('create_story_entity'), collection: await made('create_collection'), task: await made('create_task'),
    };
    for (const [kind, page] of Object.entries(cannot)) {
      const error = await refusal(space.role(craft, page, 'brief'));
      expect([error.code, error.message]).toEqual(['22023', expect.stringMatching(
        new RegExp(`^only a doc, a graph, a drawing, an artifact or a file can have a role: a ${kind} changes without its version moving`))]);
    }
  });

  it('is not for a blank craft, and not for a page that is a craft', async () => {
    const doc = await space.doc('A page');
    expect((await refusal(space.role(await space.blank('Blank'), doc, 'brief'))).code).toBe('22023');
    const craft = await space.product('Holds a craft');
    const nested = await space.blank('Nested');
    expect((await refusal(space.role(craft, nested, 'brief'))).code).toBe('22023');
    await space.addPage(craft, nested);
    expect((await space.pages(craft)).map((p) => p.id)).toEqual([nested]);
  });

  it('holds for the general edge doors too', async () => {
    const craft = await space.product('Side door', PAGES);
    const write = async (src: string, role: unknown) => {
      const page = await space.doc('Through the side');
      await space.as(space.owner, (q) => q('select public.write_edge($1,$2,$3,$4,null,$5)', [src, page, 'contains', { pageRole: role }, cmid('edge')]));
    };
    await write(craft, 'plan');
    expect((await space.pages(craft)).map((p) => p.role)).toContain('plan');
    expect((await refusal(write(craft, 'brief'))).code).toBe('23505');
    expect((await refusal(write(craft, 'budget'))).code).toBe('22023');
    expect((await refusal(write(craft, 7))).code).toBe('22023');
    expect((await refusal(write(await space.blank('Blank side door'), 'brief'))).code).toBe('22023');
  });
});
