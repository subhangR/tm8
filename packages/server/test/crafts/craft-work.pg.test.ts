/**
 * What a list of crafts says of each beside the craft itself: who works on it now, which open requests come from it, and
 * whether it is a page of another craft. Read as the app reads it, with `collections.query`, under the reader's own claims.
 */
import { randomUUID } from 'node:crypto';
import { CollectionResultSchema, type CraftState, type CraftWork } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Querier } from '../../src/db/types.js';
import { queryCollection } from '../../src/facade/handlers/collections.js';
import { TelemetryWorld, type Person, type SessionFacts, type SpaceName } from '../db/telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let world: TelemetryWorld;
beforeAll(async () => { world = await TelemetryWorld.create('craft_work'); });
afterAll(async () => { await world?.destroy(); });

/* ----------------------------------------------------------------- fixtures */

const make = (space: SpaceName, kind: 'craft' | 'doc' | 'task', title: string) => world.raw(async (c) => {
  const id = await world.entity(c, space, kind);
  await c.query(`insert into public.${kind === 'craft' ? 'crafts' : kind === 'doc' ? 'documents' : 'tasks'}(entity_id, title) values ($1, $2)`, [id, title]);
  return id;
});
const craft = (title: string, space: SpaceName = 'A') => make(space, 'craft', title);
const link = (type: string, from: string, to: string, props: unknown = {}, space: SpaceName = 'A') => world.raw((c) => world.edge(c, space, type, from, to, props));
/** A session somebody started on `subject`: tm8 makes a task for it, and the session works on that (064). */
async function launchedOn(subject: string, facts: SessionFacts = {}, claim: unknown = {}): Promise<string> {
  const [session, task] = [await world.session('A', facts), await make('A', 'task', 'Work on it')];
  await link('derived_from', task, subject);
  await link('working_on', session, task, claim);
  return session;
}
async function chatAbout(subject: string, answering: boolean): Promise<string> {
  const chat = await world.chat('A');
  await link('about', chat, subject);
  await world.answer(chat, new Date());
  if (answering) await world.raw((c) => c.query(`update public.chat_turns set state = 'running', completed_at = null where chat_id = $1`, [chat]));
  return chat;
}
const ask = (on: string, from: string | null = null, status = 'open', space: SpaceName = 'A') => world.raw(async (c) => (await c.query<{ id: string }>(
  `insert into public.attention_requests(space_id, entity_id, reason, points, status, requested_by, source_session_id, origin, action_type, level)
   values ($1, $2, 'Which colour?', 1, $3, $4, $5, 'agent', 'decide', 'normal') returning id`, [world.spaces[space], on, status, world.teammates[space], from])).rows[0]!.id);
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);

/** The crafts of a Space as a person's list has them, by id, and every statement it took. */
async function list(as: Person = 'mia', space: SpaceName = 'A', kinds = ['craft']) {
  const asked: string[] = [];
  const result = CollectionResultSchema.parse(await world.as(as, space, (q) => {
    const counted: Querier = { query: (sql, params) => { asked.push(sql); return q.query(sql, params); }, rpc: (fn, args) => q.rpc(fn, args) };
    return queryCollection(counted, { spaceId: world.spaces[space], kinds, limit: 100 } as never, world.identity(as));
  }));
  return { asked, work: new Map(result.page.items.map((item) => [item.id, (item.state as CraftState).work])) };
}
const workOf = async (id: string): Promise<CraftWork> => (await list()).work.get(id)!;
const agentsOf = async (id: string) => (await workOf(id)).agents.map((agent) => agent.id);

/* -------------------------------------------------------------------- tests */

describe('who works on a craft now', () => {
  it('whoever runs about it, for it, for one of its pages, or was sent by one of these; the last to start first', async () => {
    const [it_, page] = [await craft('Planner'), await make('A', 'doc', 'Brief')];
    await link('contains', it_, page);
    const about = await world.session('A', { startedAt: hoursAgo(4) });
    await link('about', about, it_);
    const forIt = await launchedOn(it_, { startedAt: hoursAgo(3), status: 'idle' });
    const forPage = await launchedOn(page, { startedAt: hoursAgo(2), status: 'spawning' });
    const sent = await world.session('A', { startedAt: hoursAgo(1) });
    await link('launched_by', sent, about);
    expect(await agentsOf(it_)).toEqual([sent, forPage, forIt, about]);
    expect((await workOf(it_)).agents[0]!.teammate).toEqual({ id: world.teammates.A, title: 'Helper' });
  });

  it('each once, however many ways lead there, and also somebody without a teammate', async () => {
    const it_ = await craft('Twice');
    const session = await launchedOn(it_, { teammateId: null });
    await link('about', session, it_);
    expect((await workOf(it_)).agents).toEqual([{ id: session, teammate: null }]);
  });

  it('not who ended, whose work is done, who left its task, who works elsewhere, and no plain terminal', async () => {
    const [it_, other] = [await craft('Quiet'), await craft('Busy')];
    for (const facts of [{ status: 'exited', exitedAt: hoursAgo(1) }, { status: 'idle', outcome: 'completed' }, { status: 'running', kind: 'shell' }] as SessionFacts[]) {
      await link('about', await world.session('A', facts), it_);
    }
    await launchedOn(it_, {}, { endedAt: hoursAgo(1).toISOString() });
    const elsewhere = await launchedOn(other);
    expect((await workOf(it_)).agents).toEqual([]);
    expect(await agentsOf(other)).toEqual([elsewhere]);
  });

  it('a chat works on it while it answers, and not between two answers', async () => {
    const it_ = await craft('Talked about');
    await chatAbout(it_, false);
    const answering = await chatAbout(it_, true);
    expect((await workOf(it_)).agents).toEqual([{ id: answering, teammate: { id: world.teammates.A, title: 'Helper' } }]);
  });
});

describe('what is asked about a craft', () => {
  it('on it, on a page of it, and by whoever works on it or did', async () => {
    const [it_, page] = [await craft('Asked'), await make('A', 'doc', 'Brief')];
    await link('contains', it_, page);
    const [works, chat] = [await launchedOn(it_), await chatAbout(it_, false)];
    const gone = await world.session('A', { status: 'exited', exitedAt: hoursAgo(1) });
    await link('about', gone, it_);
    const expected = [await ask(it_), await ask(page), await ask(works, works), await ask(await make('A', 'task', 'Another task'), chat), await ask(gone, gone)];
    // What is about something else, and what was answered.
    await ask(await make('A', 'task', 'Something else'));
    await ask(it_, works, 'resolved');
    expect([...(await workOf(it_)).requests].sort()).toEqual([...expected].sort());
  });
});

describe('the list', () => {
  it('says which crafts are a page of another craft; to be in a collection is not that', async () => {
    const [parent, page, kept, collection] = [await craft('Launch'), await craft('Its backend'), await craft('Kept'), randomUUID()];
    await world.raw(async (c) => { await world.entity(c, 'A', 'collection', collection); });
    await link('contains', parent, page);
    await link('contains', collection, kept);
    const { work } = await list();
    expect([parent, page, kept].map((id) => work.get(id)!.nested)).toEqual([false, true, false]);
  });

  it('tells nobody of another Space', async () => {
    const [here, there] = [await craft('Here'), await craft('There', 'B')];
    const secret = await world.session('B');
    // An edge across Spaces, as a link to a craft elsewhere could leave one.
    await link('about', secret, here, {}, 'B');
    await ask(secret, secret, 'open', 'B');
    expect(await workOf(here)).toEqual({ agents: [], requests: [], nested: false });
    expect((await list('bo', 'B')).work.get(there)).toEqual({ agents: [], requests: [], nested: false });
  });

  it('takes one more query for all crafts together, and none where no craft is listed', async () => {
    const [one, many] = [await list(), (await Promise.all(Array.from({ length: 30 }, (_, i) => craft(`One of many ${i}`))), await list())];
    expect(many.work.size).toBe(one.work.size + 30);
    const own = (asked: string[]) => asked.filter((sql) => sql.includes('crafts.work'));
    expect([own(one.asked).length, own(many.asked).length]).toEqual([1, 1]);
    expect(many.asked.length).toBe(one.asked.length);
    expect(own((await list('mia', 'A', ['doc'])).asked)).toEqual([]);
  });
});
