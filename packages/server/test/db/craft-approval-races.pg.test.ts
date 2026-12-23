/**
 * TWO AT ONCE around an approval. A page is saved, labelled, moved, swapped or
 * deleted while a person answers; the craft is renamed or deleted; a chat about
 * it starts; somebody else answers. Every pair runs in both orders from a
 * standing start (`CraftSpace.together`).
 *
 * None may end in a deadlock (40P01): the person would read "internal server
 * error" for a yes that is right. What they may read is that a page has just
 * changed. What each locks, and in which order, is in 470 (`craft_lock`) and 473.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CraftSpace, type PageVersion } from './craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let space: CraftSpace;
let label: string;

beforeAll(async () => {
  database = await createW1ScratchDatabase('craft-races');
  database.apply(migrationFiles());
  space = await CraftSpace.seed(database);
  label = ((await space.door('create_label', space.spaceId, 'Later', null, '', null)).entity as { id: string }).id;
});
afterAll(async () => {
  await database?.destroy();
}, 30_000);

interface Ready { craft: string; brief: string; prototype: string; notes: string; seen: PageVersion[] }
/** A product whose first approval waits, and a doc that is not its page. */
async function ready(title: string): Promise<Ready> {
  const craft = await space.product(title, ['brief', 'prototype'].map((role) => ({ role, kind: 'doc', title: role })));
  const [brief, prototype] = (await space.pages(craft)).map((page) => page.id) as [string, string];
  await database.query(`update public.documents set body = 'Written' where entity_id = any($1)`, [[brief, prototype]]);
  return { craft, brief, prototype, notes: await space.doc('Notes'), seen: await space.covered(craft, 1) };
}

const MINE: Record<string, (on: Ready) => Promise<unknown>> = {
  answer: ({ craft, seen }) => space.approve(craft, 1, { pages: seen }),
  // Emptied, the approval can no longer be answered, so this one also puts the request away.
  save: ({ brief }) => space.write(brief, ''),
};
const THEIRS: Record<string, (on: Ready) => Promise<unknown>> = {
  'saves the other page': ({ prototype }) => space.write(prototype, 'In other words'),
  'labels a page': async ({ prototype }) => space.door('set_entity_labels', prototype, await space.version(prototype), null, [label], []),
  'moves a page in the tree': async ({ prototype }) => space.door('move_entity', prototype, null, 7, await space.version(prototype), null),
  'deletes a page': ({ prototype }) => space.remove(prototype),
  'takes a role away': ({ craft, prototype }) => space.role(craft, prototype, null),
  'takes a page out': ({ craft, prototype }) => space.removePage(craft, prototype),
  'takes the role of that same page away': ({ craft, brief }) => space.role(craft, brief, null),
  'adds a page': ({ craft, notes }) => space.addPage(craft, notes),
  'starts a chat about the craft': ({ craft }) => space.chat(craft),
  'renames the craft': async ({ craft }) => space.door('update_craft_entity', craft, await space.version(craft), null, 'Another name', null),
  'labels the craft': async ({ craft }) => space.door('set_entity_labels', craft, await space.version(craft), null, [label], []),
  'deletes the craft': ({ craft }) => space.remove(craft),
  'asks something on the craft': ({ craft }) => space.ask(craft, 'Which colour?'),
  'puts the request away': ({ craft }) => space.putAway(craft),
  'resolves what else waits on the craft': ({ craft }) => space.door('resolve_entity_attention', craft, null, null),
  'asks for changes': ({ craft, seen }) => space.askForChanges(craft, 1, 'Shorter', { by: space.other, pages: seen }),
};
/** A pair in both orders, each on a craft of its own: what each of the two ended with. */
async function bothWays(name: string, mine: (on: Ready) => Promise<unknown>, theirs: (on: Ready) => Promise<unknown>): Promise<string[]> {
  const ended: string[] = [];
  for (const first of ['I', 'they']) {
    const on = await ready(`${name}, ${first} first`);
    const [a, b] = await (first === 'I' ? space.together(() => mine(on), () => theirs(on)) : space.together(() => theirs(on), () => mine(on)));
    ended.push(`${name}, ${first} first: ${a}, ${b}`);
  }
  return ended;
}
const deadlocks = (ended: string[]) => ended.filter((line) => line.includes('40P01'));

describe('two at once', () => {
  it('answering, or saving a page, while somebody else writes: never a deadlock', async () => {
    const ended: string[] = [];
    for (const [mine, does] of Object.entries(MINE)) {
      for (const [theirs, they] of Object.entries(THEIRS)) ended.push(...await bothWays(`I ${mine}, somebody ${theirs}`, does, they));
    }
    expect(ended).toHaveLength(64);
    expect(deadlocks(ended)).toEqual([]);
    // What a person may read instead is a conflict that says what happened. 40001: the request they put away was just settled.
    expect(new Set(ended.flatMap((line) => line.split(': ')[1]!.split(', ')))).toEqual(new Set(['done', 'TCC01 page_changed', 'TCC01 not_ready', '40001']));
  });

  it('taking a page out while its role is taken away', async () => {
    expect(deadlocks(await bothWays('I take it out, somebody takes its role', THEIRS['takes a page out']!, THEIRS['takes a role away']!))).toEqual([]);
  });

  it('two people save a page of two products, and both products are answered', async () => {
    const [one, two] = [await ready('Shared, one'), await ready('Shared, two')];
    // The same doc is the runbook of one and the test plan of the other, so it moves no approval of theirs, only both crafts.
    const shared = await space.doc('Shared', 'Written');
    await space.role(one.craft, shared, 'runbook');
    await space.role(two.craft, shared, 'tests');
    for (let turn = 0; turn < 4; turn += 1) {
      const all = [
        () => space.write(shared, `Saved by one, ${turn}`), () => MINE.answer!(one),
        () => space.write(shared, `Saved by the other, ${turn}`, space.other), () => MINE.answer!(two),
      ];
      const ended = await space.together(...all.slice(turn), ...all.slice(0, turn));
      expect(deadlocks(ended)).toEqual([]);
      // One of the two saves is told that the page moved on (40001). An answer already given stands.
      expect(new Set(ended)).toEqual(new Set(turn === 0 ? ['done', '40001'] : ['done', '40001', 'TCC01 already_approved']));
    }
  });
});
