/**
 * THE CRAFTS THAT EXIST TODAY, across 470 to 473.
 *
 * The chain stops below 470. A space fills with crafts the way one does now,
 * and everything a person, an agent or Run reads of them is kept. 470 to 473
 * apply. Then:
 *   - the same reads give the same answers, and no stored row moved;
 *   - the same use of a craft (made, given pages, renamed, moved, a page edited,
 *     removed, deleted, restored, Run) gives the same results and the same
 *     events, one for one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb, type Db } from '../../src/db/index.js';
import { PgEntityProjector } from '../../src/events/projector.js';
import { loadCraftPages, loadEntitySummariesByIds } from '../../src/facade/entity-read.js';
import { loadContextV2 } from '../../src/facade/services/w2/feed-context-v2.js';
import { loadDesignContextForTask } from '../../src/facade/spawn-design.js';
import { CraftSpace, cmid, type Row } from './craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let db: Db;
let space: CraftSpace;
let craft: string;
let nested: string;
let task: string;
let readBefore: unknown;
let storedBefore: unknown;
let usedBefore: unknown;

const runTask = (of: string): Promise<string> => space.as(space.owner, async (q) =>
  ((await q('select public.derive_task_for_entity($1,$2,null,false) r', [space.spaceId, of]))[0]!.r as { taskId: string }).taskId);

/** Both read paths, the open craft, what an agent reads, what Run is handed. */
async function reads(): Promise<unknown> {
  const { identityId } = space.owner;
  const read = await db.tx({ identityId }, async (q) => ({
    listed: await loadEntitySummariesByIds(q, [craft, nested], identityId),
    live: [...(await new PgEntityProjector().entitySummaries(q, [craft, nested])).values()],
    pages: await loadCraftPages(q, craft, identityId),
    agent: await loadContextV2(q, craft, { sections: null, totalBytes: 16_384 }),
  }));
  return { ...read, run: await loadDesignContextForTask(db, { identityId }, task) };
}

/** The rows themselves, whole. */
async function stored(): Promise<unknown> {
  const rows = (sql: string) => database.query(sql, [space.spaceId]);
  return {
    crafts: await rows('select to_jsonb(c) r from public.crafts c join public.entities e on e.id = c.entity_id where e.space_id = $1 order by c.entity_id'),
    entities: await rows('select to_jsonb(e) r from public.entities e where e.space_id = $1 order by e.id'),
    edges: await rows('select to_jsonb(g) r from public.edges g where g.space_id = $1 order by g.id'),
    versions: await rows('select v.version, v.snapshot from public.entity_versions v join public.entities e on e.id = v.entity_id where e.space_id = $1 order by v.entity_id, v.version'),
    events: await rows('select seq, event_type, payload from public.workspace_events where space_id = $1 order by seq'),
  };
}

/** One craft used in every way the product has today: what each step gave back, and the events it made. */
async function use(): Promise<unknown> {
  const [{ seq }] = (await database.query<{ seq: string }>('select last_seq::text seq from public.space_event_seq where space_id = $1', [space.spaceId])) as [{ seq: string }];
  const id = await space.blank('Used', 'A craft like any other');
  const doc = await space.doc('Notes', '');
  const graph = await space.graph('Plan', [{ id: 'n1', title: 'One task' }]);
  const inner = await space.blank('Inside');
  await space.addPage(id, doc);
  await space.addPage(id, graph);
  await space.addPage(id, inner);
  await space.addPage(id, graph, 0.5);
  await space.write(doc, 'First words');
  await space.write(doc, 'More words', space.agent);
  await space.as(space.owner, async (q) => q('select public.update_craft_entity($1,$2,null,$3,null,$4)', [id, await space.version(id), 'Used, renamed', cmid('rename')]));
  await space.removePage(id, inner);
  await space.remove(doc);
  const without = await space.pages(id);
  await space.restore(doc);
  const run = await loadDesignContextForTask(db, { identityId: space.owner.identityId }, await runTask(id));
  // `position` on an entity is its place among all the space's, so a second use of the space lands further on.
  const events = await database.query(
    `select event_type, case when event_type like 'entity.%' then payload - 'position' else payload end payload, client_mutation_id
       from public.workspace_events where space_id = $1 and seq > $2 order by seq`, [space.spaceId, seq]);
  const asked = await database.query('select 1 from public.attention_requests where space_id = $1', [space.spaceId]);
  return plain({ without, pages: await space.pages(id), summary: await space.as(space.owner, (q) => q('select internal.craft_summary($1) s', [id])), run, events, asked });
}

/** Ids by the order they first appear, times and mutation ids by name: two uses differ only in those. */
function plain(value: unknown): unknown {
  const ids = new Map<string, string>();
  return JSON.parse(JSON.stringify(value)
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
      if (!ids.has(id)) ids.set(id, `id-${ids.size + 1}`);
      return ids.get(id)!;
    })
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})/g, 'a time')
    .replace(/craft-space-\w+-\d+/g, 'a mutation'));
}

beforeAll(async () => {
  database = await createW1ScratchDatabase('crafts-before-470');
  const files = migrationFiles();
  database.apply(files.filter((file) => file < '470'));
  db = createDb(database.url);
  space = await CraftSpace.seed(database);

  craft = await space.blank('Invoice studio', 'Everything for invoices');
  nested = await space.blank('Deployment');
  const pages = [await space.doc('Build plan'), await space.graph('Parts', [{ id: 'a', title: 'A part' }]), nested, await space.doc('Requirements', '')];
  for (const page of pages) await space.addPage(craft, page);
  await space.addPage(craft, pages[3]!, 1.5);
  await space.addPage(nested, await space.doc('Runbook'));
  await space.write(pages[0]!, 'Written again');
  task = await runTask(craft);

  usedBefore = await use();
  readBefore = await reads();
  storedBefore = await stored();
  // These four and no later change: whoever changes blank crafts after this has their own proof to give.
  database.apply(files.filter((file) => file >= '470' && file < '474'));
});
afterAll(async () => {
  await db?.end();
  await database?.destroy();
}, 30_000);

describe('the crafts that exist today', () => {
  it('open, list and run as before', async () => {
    expect((readBefore as { pages: Row[] }).pages.map((p) => p.title)).toEqual(['Build plan', 'Requirements', 'Parts', 'Deployment']);
    expect((readBefore as { run: { snapshot: string } }).run.snapshot).toBe('loaded');
    expect(await reads()).toEqual(readBefore);
  });

  it('are the same rows, and no event was made of them', async () => {
    expect(await stored()).toEqual(storedBefore);
    expect(await database.query('select 1 from public.product_crafts')).toEqual([]);
  });

  it('are used as before: the same results and the same events', async () => {
    expect((usedBefore as { events: unknown[] }).events.length).toBeGreaterThan(20);
    expect(await use()).toEqual(usedBefore);
  });
});
