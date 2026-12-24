/**
 * What in the talk of agents may need a person (`talk.open`). Each of its rules is a fact, so each has the case that is one, and
 * beside it the one that only looks like it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { talkParty, type TalkList, type TalkOpen } from '@tm8/contract';
import { HandlerRegistry } from '../../src/facade/registry.js';
import type { RequestContext } from '../../src/http/types.js';
import { registerTalkHandlers } from '../../src/talk/handlers.js';
import { helper, onPrivateLogin, record, said, who } from '../db/talk-world.js';
import { TelemetryWorld, type Person } from '../db/telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
let world: TelemetryWorld; const registry = new HandlerRegistry();

beforeAll(async () => {
  world = await TelemetryWorld.create('talk_open');
  registerTalkHandlers(registry, { db: world.db, owner: async () => ({ identityId: 'nobody', isNodeAdmin: false }) } as never);
});
afterAll(async () => { await world?.destroy(); });

async function ask<T>(name: 'talk.open' | 'talk.list', query: Record<string, string> = {}, as: Person = 'mia'): Promise<T> {
  const claims = world.claims(as, 'A');
  return await registry.get(name)!({
    opName: name, params: { spaceId: world.spaces.A }, query: new URLSearchParams(query), requestId: 'talk',
    identity: { kind: 'bearer', identityId: claims.identityId, authKind: claims.authKind, sessionSpaceId: claims.sessionSpaceId },
  } as unknown as RequestContext) as T;
}
/** Each test has the Space to itself. */
async function space(): Promise<void> {
  await world.raw(async (c) => {
    for (const table of ['session_talk', 'session_helpers', 'session_models', 'session_talk_records', 'session_message_deliveries', 'activity', 'edges', 'messages', 'tasks', 'commits', 'pull_requests', 'chats', 'session_space_credentials', 'work_sessions']) await c.query(`delete from public.${table}`);
    await c.query(`delete from public.entities where kind not in ('member', 'team_member')`);
  });
}
/** A session with three helpers, and what they say to each other. */
async function talk(rows: Record<string, unknown>[], over: { helpers?: Record<string, unknown>[]; startedAt?: string; exitedAt?: string; title?: string } = {}): Promise<string> {
  const session = await world.session('A', { title: over.title ?? 'Build the map', startedAt: new Date(over.startedAt ?? ago(600)), ...(over.exitedAt ? { exitedAt: new Date(over.exitedAt) } : {}) });
  const helpers = [1, 2, 3].map((n) => who(helper(n), { name: `Helper ${n}`, lastSignAt: ago(1), ...over.helpers?.[n - 1] }));
  await record(world, session, { who: [who('', { lastSignAt: ago(1) }), ...helpers], said: rows });
  return session;
}
const question = (key: string, minutes: number, over: Record<string, unknown> = {}) => said(key, { from: helper(1), to: '', at: ago(minutes), body: 'The table stands. Which name does it have?', asks: true, ...over });
const answer = (key: string, minutes: number, over: Record<string, unknown> = {}) => said(key, { from: '', to: helper(1), at: ago(minutes), body: 'Call it talk.', ...over });

describe('no answer', () => {
  it('is a question that was the last word between two, a quarter of an hour ago, from somebody who is still at work', async () => {
    await space();
    await talk([question('q1', 40), question('q2', 10, { from: helper(2) }), question('q3', 30, { from: helper(3) }), answer('a3', 29, { to: helper(3) })]);
    const open = await ask<TalkOpen>('talk.open');
    expect(open.noAnswer.map((m) => [m.from.name, m.to?.name, m.text])).toEqual([['Helper 1', 'Helper', 'The table stands. Which name does it have?']]);
    expect(open).toMatchObject({ questions: 3, slowest: { question: { from: { name: 'Helper 3' } } } });
    expect(Math.round((Date.parse(open.slowest!.answeredAt) - Date.parse(open.slowest!.question.at)) / 60_000)).toBe(1);
  });

  it('is not one of somebody who has finished, whose session has ended, or who said something else after it', async () => {
    await space();
    await talk([question('q1', 40), question('q2', 40, { from: helper(2) }), said('n2', { from: helper(2), to: '', at: ago(39), body: 'I found it.' })], { helpers: [{ finished: true }] });
    await talk([question('q1', 40)], { exitedAt: ago(30) });
    expect((await ask<TalkOpen>('talk.open')).noAnswer).toEqual([]);
  });

  it('is not one of yesterday that was answered this morning', async () => {
    await space();
    await talk([question('q1', 400), answer('a1', 100), question('q2', 400, { from: helper(2) })]);
    const open = await ask<TalkOpen>('talk.open', { from: ago(500), to: ago(300) });
    expect(open.noAnswer.map((m) => m.from.name)).toEqual(['Helper 2']);
  });
});

describe('in circles', () => {
  const round = (n: number, start: number) => Array.from({ length: n }, (_, i) => said(`r${start}-${i}`, { from: i % 2 ? helper(2) : helper(1), to: i % 2 ? helper(1) : helper(2), at: ago(start - i * 2), body: 'Look again.' }));

  it('are more than ten messages between two within half an hour, by turns', async () => {
    await space();
    await talk(round(12, 60));
    const open = await ask<TalkOpen>('talk.open');
    expect(open.inCircles.map((c) => [[c.a.name, c.b.name].sort(), c.messages])).toEqual([[['Helper 1', 'Helper 2'], 12]]);
    expect(open.busiest).toMatchObject({ messages: 12 });
  });

  it('are not ten, nor one that talks alone, nor many in a whole day', async () => {
    await space();
    await talk([...round(10, 60), ...Array.from({ length: 14 }, (_, i) => said(`s${i}`, { from: helper(3), to: '', at: ago(80 - i) })), ...Array.from({ length: 14 }, (_, i) => said(`d${i}`, { from: i % 2 ? '' : helper(1), to: i % 2 ? helper(1) : '', at: ago(500 - i * 20) }))]);
    const open = await ask<TalkOpen>('talk.open');
    expect(open.inCircles).toEqual([]);
    expect(open.busiest).toMatchObject({ a: { name: 'Helper 3' }, messages: 14 });
  });

  it.each([
    ['their task moved', async (session: string) => {
      await world.raw(async (c) => {
        const task = await world.entity(c, 'A', 'task');
        await c.query(`insert into public.tasks(entity_id, title) values ($1, 'The map')`, [task]);
        await world.edge(c, 'A', 'working_on', session, task);
        await c.query(`insert into public.activity(space_id, entity_id, actor_id, verb, summary, created_at) values ($1, $2, $3, 'work.changed', '{}', $4)`, [world.spaces.A, task, world.members.miaA, ago(50)]);
      });
    }],
    ['they committed something', async (session: string) => {
      await world.raw(async (c) => {
        const commit = await world.entity(c, 'A', 'commit', randomUUID(), { createdAt: new Date(ago(50)) });
        await world.edge(c, 'A', 'authored_from', commit, session);
      });
    }],
    ['their pull request was merged', async (session: string) => {
      await world.raw(async (c) => {
        const pull = await world.entity(c, 'A', 'pull_request', randomUUID(), { createdAt: new Date(ago(500)) });
        await c.query(`insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state, state_changed_at) values ($1, $2, 'https://github.com/octo/widgets/pull/1', 'octo/widgets', 1, 'A change', 'merged', $3)`, [pull, world.spaces.A, ago(50)]);
        await world.edge(c, 'A', 'authored_from', pull, session);
      });
    }],
  ] as [string, (session: string) => Promise<void>][])('are none when %s in that time', async (_what, happens) => {
    await space();
    const session = await talk(round(12, 60));
    await happens(session);
    expect((await ask<TalkOpen>('talk.open')).inCircles).toEqual([]);
  });

  it('are still some when their pull request was only read again', async () => {
    await space();
    const session = await talk(round(12, 60));
    await world.raw(async (c) => {
      const pull = await world.entity(c, 'A', 'pull_request', randomUUID(), { createdAt: new Date(ago(500)) });
      await c.query(`insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state, updated_at) values ($1, $2, 'https://github.com/octo/widgets/pull/1', 'octo/widgets', 1, 'A change', 'open', $3)`, [pull, world.spaces.A, ago(50)]);
      await world.edge(c, 'A', 'authored_from', pull, session);
    });
    expect((await ask<TalkOpen>('talk.open')).inCircles).toHaveLength(1);
  });
});

it('no sign: a helper in the middle of a step for twenty minutes, in a process that is still the same', async () => {
  await space();
  const still = { lastSignAt: ago(25), inStep: true };
  const session = await talk([], { helpers: [still, { lastSignAt: ago(15), inStep: true }, { lastSignAt: ago(25), inStep: false }] });
  await talk([], { helpers: [{ ...still, finished: true }], title: 'Finished' });
  await talk([], { helpers: [still], exitedAt: ago(5), title: 'Ended' });
  const restarted = await talk([], { helpers: [still], title: 'Begun anew' });
  await world.raw((c) => c.query(`insert into public.activity(space_id, entity_id, actor_id, verb, summary, created_at) values ($1, $2, $3, 'restored', '{}', $4)`, [world.spaces.A, restarted, world.members.miaA, ago(10)]));
  const closed = await talk([], { helpers: [still], title: 'On a private login' });
  await onPrivateLogin(world, closed, 'mia');
  const names = async (as: Person) => (await ask<TalkOpen>('talk.open', {}, as)).noSign.map((q) => [q.party.key, q.party.title]).sort();
  expect(await names('olu')).toEqual([[talkParty.helper(session, helper(1)), 'Build the map']]);
  expect((await names('mia')).map(([, title]) => title).sort()).toEqual(['Build the map', 'On a private login']);
});

it('did not arrive: what failed, and what nobody knows the end of', async () => {
  await space();
  const session = await talk([said('x1', { from: helper(1), to: null, sentTo: 'Helper 9', at: ago(40), body: 'Are you there' }), answer('x2', 40, { body: 'Taken long ago?' }), answer('x3', 5)]);
  await record(world, session, { answers: [{ call: 'x1', helper: null, refused: true }] });
  const open = await ask<TalkOpen>('talk.open');
  expect(open.notArrived.map((m) => [m.text, m.arrived, m.whyNot]).sort()).toEqual([['Are you there', 'no', 'no_such_agent'], ['Taken long ago?', 'unknown', null]]);
});

describe('in your name', () => {
  it('puts what the person wrote before beside it, for the agents that work for them and for nobody else\'s', async () => {
    await space();
    const chat = await world.chat('A', 'Plan the map');
    const session = await talk([said('c1', { at: ago(30), to: helper(1), body: 'The owner wants blue. Begin.' }), said('c2', { at: ago(29), to: helper(2), body: 'the owner wants  blue. You too.' }), said('c3', { at: ago(28), to: helper(3), body: 'Take blue.' })]);
    await world.raw(async (c) => {
      await world.edge(c, 'A', 'launched_by', session, chat);
      for (const [n, minutes, anchor, body] of [[1, 90, chat, 'One'], [2, 80, chat, 'Two'], [3, 70, chat, 'Three'], [4, 60, session, 'Blue or green, I do not mind.'], [5, 20, chat, 'Too late to count']] as const) {
        const id = await world.entity(c, 'A', 'message', randomUUID(), { createdAt: new Date(ago(minutes)) });
        await c.query('insert into public.messages(entity_id, anchor_id, author_id, body, created_at) values ($1, $2, $3, $4, $5)', [id, anchor, world.members.miaA, body, ago(minutes)]);
        // The third was written by an agent, in the name of its person.
        if (n === 3) await world.edge(c, 'A', 'authored_from', id, session);
      }
    });
    const open = await ask<TalkOpen>('talk.open');
    expect(open.inYourName.map((x) => [x.sentence.toLowerCase().replace(/\s+/g, ' '), x.messages.map((m) => m.to?.name), x.yours.map((y) => y.text)])).toEqual([
      ['the owner wants blue.', ['Helper 1', 'Helper 2'], ['One', 'Two', 'Blue or green, I do not mind.']]]);
    expect((await ask<TalkList>('talk.list', { only: 'in_your_name' })).total).toBe(2);
    // The same session, asked by the owner of the Space: it does not work for them.
    expect((await ask<TalkOpen>('talk.open', {}, 'olu')).inYourName).toEqual([]);
    expect((await ask<TalkList>('talk.list', { only: 'in_your_name' }, 'olu')).total).toBe(0);
  });
});

it('of a Space where nobody talks says nothing, and does not fail', async () => {
  await space();
  expect(await ask<TalkOpen>('talk.open')).toMatchObject({ notArrived: [], inYourName: [], noAnswer: [], inCircles: [], noSign: [], questions: 0, slowest: null, busiest: null, parties: [] });
});
