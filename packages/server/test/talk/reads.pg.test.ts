/**
 * The reads of Talk, through the handlers the server mounts, on a small Space whose agents really wrote to each other: a
 * coordinator with three helpers, a second session, a chat, and people.
 *
 * On trial: that the page gets who, on which model, and every word, in order. Who may ask is in doors.pg.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { TALK_HEAD, TALK_TAIL, talkParty, type TalkList, type TalkMap, type TalkPairs, type TalkThread } from '@tm8/contract';
import type { DbClaims } from '../../src/db/types.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import type { RequestContext } from '../../src/http/types.js';
import { registerTalkHandlers } from '../../src/talk/handlers.js';
import { helper, record, said, who } from '../db/talk-world.js';
import { NODE, TelemetryWorld } from '../db/telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const [ANNA, BEN, CARL] = [helper(1), helper(2), helper(3)];
/** Minutes before now. */
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

// Made up, in the shape of a key.
const KEY = ['sk', 'ant', 'made0up0key0of0nobody0at0all'].join('-');

let world: TelemetryWorld; const registry = new HandlerRegistry();
/** What the recorder would find each time it is told to look now. */
const looks: Promise<{ asked_at: Date | null }[]>[] = [];
let lead: string; let other: string; let chat: string; let task: string; let old: string;
const key = { lead: '', anna: '', ben: '', carl: '', other: '', chat: '' };

beforeAll(async () => {
  world = await TelemetryWorld.create('talk_reads');
  registerTalkHandlers(registry, { db: world.db, owner: async () => ({ identityId: 'nobody', isNodeAdmin: false }) } as never, {
    nodeId: NODE, recordNow: () => { looks.push(world.scratch.query('select asked_at from public.session_talk_records where session_id = $1', [old])); } });
  lead = await world.session('A', { title: 'Build the map', model: 'claude-opus-5-6[1m]', startedAt: new Date(ago(600)) });
  other = await world.session('A', { title: 'Read the map', model: null, startedAt: new Date(ago(300)) });
  chat = await world.chat('A', 'Plan the map');
  old = await world.session('A', { title: 'From before', startedAt: new Date(ago(3000)), exitedAt: new Date(ago(2000)) });
  Object.assign(key, { lead: talkParty.session(lead), anna: talkParty.helper(lead, ANNA), ben: talkParty.helper(lead, BEN), carl: talkParty.helper(lead, CARL), other: talkParty.session(other), chat: talkParty.chat(chat) });
  task = await world.raw(async (c) => {
    const id = await world.entity(c, 'A', 'task');
    await c.query(`insert into public.tasks(entity_id, title) values ($1, 'Draw the map')`, [id]);
    await world.edge(c, 'A', 'working_on', lead, id);
    return id;
  });
  const start = (call: string, to: string, name: string, minutes: number) => said(call, { kind: 'brief', to, at: ago(minutes), summary: name, body: `${name}. Go on.` });
  await record(world, lead, {
    who: [who('', { step: 'Read the plan', stepAt: ago(2), lastSignAt: ago(2), inStep: true, effort: 'max' }), who(ANNA, { name: 'Builder: the table', effort: 'max', lastSignAt: ago(3), inStep: true, step: 'Run the tests', stepAt: ago(3) }),
      who(BEN, { name: 'Review: the table', finished: true, lastSignAt: ago(20) }), who(CARL, { name: 'Designer: the door', lastSignAt: ago(400) })],
    models: [{ helper: '', at: ago(500), model: 'claude-opus-5-6' }, { helper: '', at: ago(40), model: 'claude-fable-5-2' }, { helper: ANNA, at: ago(200), model: 'claude-opus-5-5' }],
    said: [
      start('b1', ANNA, 'Builder: the table', 201), start('b2', BEN, 'Review: the table', 150), start('b3', CARL, 'Designer: the door', 450),
      // Anna and the lead: a talk of ten, then a break of more than an hour, then two more, one of them in this hour.
      ...Array.from({ length: 9 }, (_, n) => said(`a${n}`, { from: n % 2 ? '' : ANNA, to: n % 2 ? ANNA : '', at: ago(199 - n * 5), body: `Word ${n} of the first talk.\nAnd more of it.` })),
      said('n1', { from: ANNA, to: '', at: ago(70), body: '## The table **stands**\nLook at #7 and https://github.com/octo/widgets/pull/8.', chars: 60 }),
      said('n2', { from: '', to: ANNA, at: ago(30), summary: 'One question', body: 'Which name does it have?', asks: true }),
      said('d1', { from: ANNA, to: BEN, at: ago(25), body: 'It is ready for you.' }),
      said('x1', { from: ANNA, to: null, sentTo: 'Builder 9', at: ago(24), body: 'Are you there?' }),
      said('r1', { kind: 'report', from: BEN, to: '', at: ago(20), body: 'Verdict: good.', chars: 14 }),
    ],
    answers: [{ call: 'b1', helper: ANNA, refused: false }, { call: 'b2', helper: BEN, refused: false }, { call: 'b3', helper: CARL, refused: false }, { call: 'x1', helper: null, refused: true }],
    receipts: [{ to: ANNA, at: ago(29), text: 'Which name does it have?' }],
  });
  const message = (from: { session?: string; chat?: string; person?: string }, anchor: string, body: string, minutes: number, to: string[] = [], status = 'delivered') => world.raw(async (c) => {
    const id = await world.entity(c, 'A', 'message', randomUUID(), { createdAt: new Date(ago(minutes)) });
    await c.query('insert into public.messages(entity_id, anchor_id, author_id, body, created_at) values ($1, $2, $3, $4, $5)', [id, anchor, from.person ?? world.teammates.A, body, ago(minutes)]);
    const origin = from.session ?? from.chat;
    if (origin) await world.edge(c, 'A', 'authored_from', id, origin);
    for (const target of to) {
      await c.query(`insert into public.session_message_deliveries(delivery_id, message_id, source_work_session_id, target_work_session_id, status, failure_reason, claimed_at, settled_at)
        values ($1, $2, $3, $4, $5, $6, now(), case when $5 in ('pending', 'dispatching') then null else now() end)`, [randomUUID(), id, from.session ?? null, target, status, status === 'delivered' ? null : 'session_not_live']);
    }
    return id;
  });
  await message({ session: lead }, other, 'Please read the map.', 50, [other]);
  await message({ session: other }, lead, 'I have read it. **Fine.**', 45, [lead]);
  await message({ session: lead }, task, 'The map is drawn.', 44, [other]);
  await message({ session: other }, old, 'Are you still there?', 43, [old], 'failed_permanent');
  await message({ chat }, lead, 'Begin with the table.', 590, [lead]);
  await message({ session: lead }, chat, 'The table stands.', 15);
  // The talk with people is not the talk of agents.
  await message({ person: world.members.miaA! }, lead, 'Secret words of a person to the lead', 14, [lead]);
  await message({ person: world.members.miaA! }, chat, 'Secret words of a person to a chat', 13);
  await message({ chat }, chat, 'The chat answers its person', 12);
  await world.raw(async (c) => {
    for (const [number, repo] of [[7, 'octo/widgets'], [8, 'octo/widgets'], [8, 'octo/other']] as const) {
      const id = await world.entity(c, 'A', 'pull_request');
      await c.query(`insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state) values ($1, $2, $3, $4, $5, 'A change', 'open')`,
        [id, world.spaces.A, `https://github.com/${repo}/pull/${number}`, repo, number]);
    }
  });
});
afterAll(async () => { await world?.destroy(); });

async function ask<T>(name: 'talk.pairs' | 'talk.list' | 'talk.thread' | 'talk.map' | 'talk.recording.set', query: Record<string, string> = {}, over: { claims?: DbClaims; body?: unknown; space?: 'A' | 'B' } = {}): Promise<T> {
  const claims = over.claims ?? world.claims('mia', 'A');
  return await registry.get(name)!({
    opName: name, params: { spaceId: world.spaces[over.space ?? 'A'] }, query: new URLSearchParams(query), body: over.body, requestId: 'talk',
    identity: { kind: 'bearer', identityId: claims.identityId, authKind: claims.authKind, sessionSpaceId: claims.sessionSpaceId },
  } as unknown as RequestContext) as T;
}
const inWords = (pairs: TalkPairs) => pairs.items.map((p) => `${p.a.name} · ${p.a.model} | ${p.b.name} · ${p.b.model}: ${p.messages.map((m) => `${m.from === p.a.key ? '>' : '<'} ${m.words}`).join(' / ')}`);

describe('talk.pairs', () => {
  it('gives the conversations of the last hour, whole, with name and model on both sides, the last one first', async () => {
    const pairs = await ask<TalkPairs>('talk.pairs', { from: ago(60) });
    expect(inWords(pairs)).toEqual([
      'Helper · claude-fable-5-2 | Helper · claude-opus-5-5: > The table stands.',
      'Review: the table · not_known | Helper · claude-fable-5-2: > Verdict: good.',
      'Builder: the table · claude-opus-5-5 | Review: the table · not_known: > It is ready for you.',
      'Builder: the table · claude-opus-5-5 | Helper · claude-fable-5-2: > The table stands / < One question',
      'Helper · not_known | Helper · claude-opus-5-5: > Are you still there?',
      // The lead ran on another model then, four minutes before it was changed.
      'Helper · claude-opus-5-6 | Helper · not_known: > Please read the map. / < I have read it. Fine. / > The map is drawn.',
    ]);
    // The one about the table began before this hour, and is whole.
    expect(pairs).toMatchObject({ total: 6, next: null, agents: 6, me: talkParty.person(world.members.miaA!), recording: { on: true, mayChange: false } });
    expect(pairs.items.map((p) => p.a.title)).toEqual(['Build the map', 'Build the map', 'Build the map', 'Build the map', 'Read the map', 'Build the map']);
    expect(JSON.stringify(pairs)).not.toContain('Secret words');
    expect(pairs.items[4]!.messages[0]).toMatchObject({ arrived: 'no' });
  });

  it('begins a new conversation after a break of an hour and with a task, and shortens a long one in the middle', async () => {
    const pairs = await ask<TalkPairs>('talk.pairs', { who: key.anna, session: lead });
    expect(pairs.items.map((p) => [p.count, p.messages.length])).toEqual([[1, 1], [2, 2], [10, TALK_HEAD + TALK_TAIL]]);
    expect(pairs.items[2]!.messages.map((m) => m.words)).toEqual([
      // What it was started with, and not once more what it is called.
      'Builder: the table. Go on.', 'Word 0 of the first talk.', 'Word 1 of the first talk.', 'Word 4 of the first talk.', 'Word 5 of the first talk.', 'Word 6 of the first talk.', 'Word 7 of the first talk.', 'Word 8 of the first talk.']);
    expect(pairs.items[2]!.messages[0]).toMatchObject({ kind: 'brief', purpose: 'task', from: key.lead, arrived: 'yes' });
    // A session has several helpers, and each belongs to those it is about the same with.
    expect(pairs.groups.map((g) => [g.key, g.name])).toEqual([['table', 'Table']]);
    expect(pairs.parties.find((p) => p.key === key.anna)).toMatchObject({ group: 'table', number: 2, startedBy: key.lead, state: 'at_work', step: { words: 'Run the tests' }, models: ['claude-opus-5-5'] });
    expect(pairs.parties.find((p) => p.key === key.lead)).toMatchObject({ group: null, models: ['claude-fable-5-2', 'claude-opus-5-6'], record: 'live', worksFor: talkParty.person(world.members.miaA!) });
  });

  it('goes on from a key without leaving anything out, and finds words whole', async () => {
    const all = (await ask<TalkPairs>('talk.pairs')).items; const found = []; let before: string | null = null;
    do { const page: TalkPairs = await ask<TalkPairs>('talk.pairs', { limit: '2', ...(before ? { before } : {}) }); found.push(...page.items); before = page.next; expect(page.total).toBe(all.length); } while (before);
    expect(found).toEqual(all);
    const words = await ask<TalkPairs>('talk.pairs', { words: 'word 5 OF' });
    expect(words.items.map((p) => p.count)).toEqual([10]);
    expect((await ask<TalkPairs>('talk.pairs', { words: 'designer' })).items.map((p) => p.b.name)).toEqual(['Designer: the door']);
    expect((await ask<TalkPairs>('talk.pairs', { words: '100%' })).items).toEqual([]);
  });

  it('says when somebody wrote last, for an hour in which nobody did', async () => {
    const quiet = await ask<TalkPairs>('talk.pairs', { from: ago(5) });
    expect(quiet).toMatchObject({ items: [], parties: [], total: 0, messages: 0, agents: 0 });
    expect(Math.round((Date.now() - Date.parse(quiet.lastAt!)) / 60_000)).toBe(15);
  });
});

describe('talk.list', () => {
  const words = (list: TalkList) => list.items.map((m) => m.text.split('\n')[0]);

  it('gives every message in full, the newest first, with the model of its moment on both sides', async () => {
    const list = await ask<TalkList>('talk.list', { who: key.anna, from: ago(80) });
    expect(list.items.map((m) => [m.from.name, m.from.model, m.to?.name ?? m.sentTo, m.to?.model])).toEqual([
      ['Builder: the table', 'claude-opus-5-5', 'Builder 9', undefined], ['Builder: the table', 'claude-opus-5-5', 'Review: the table', 'not_known'],
      ['Helper', 'claude-fable-5-2', 'Builder: the table', 'claude-opus-5-5'], ['Builder: the table', 'claude-opus-5-5', 'Helper', 'claude-opus-5-6']]);
    expect(list.items[0]).toMatchObject({ to: null, sentTo: 'Builder 9', arrived: 'no', whyNot: 'no_such_agent' });
    expect(list.items[2]).toMatchObject({ summary: 'One question', text: 'Which name does it have?', asks: true, purpose: 'question', arrived: 'yes' });
    // Two repositories have a number 8, and only an address says which.
    expect(list.items[3]!.pulls.map((p) => `${p.repository}#${p.number}`)).toEqual(['octo/widgets#7', 'octo/widgets#8']);
  });

  it('tells what stands on a task, whom it went to, and what never arrived', async () => {
    const list = await ask<TalkList>('talk.list', { session: other });
    expect(words(list)).toEqual(['Are you still there?', 'The map is drawn.', 'I have read it. **Fine.**', 'Please read the map.']);
    expect(list.items[0]).toMatchObject({ arrived: 'no', whyNot: 'session_not_live', place: null });
    expect(list.items[1]).toMatchObject({ place: { id: task, kind: 'task', title: 'Draw the map' }, to: { key: key.other } });
  });

  it.each([
    ['of one kind', { kind: 'report' }, ['Verdict: good.']],
    ['that ask something', { only: 'asks', from: ago(60) }, ['Are you still there?', 'Are you there?', 'Which name does it have?'].sort()],
    ['between helpers', { only: 'direct' }, ['It is ready for you.']],
    // The last one is in no record of its receiver, who has gone on since.
    ['that did not arrive, or nobody knows', { only: 'not_arrived', from: ago(60) }, ['Are you still there?', 'Are you there?', 'It is ready for you.']],
    ['with a verdict', { purpose: 'verdict' }, ['Verdict: good.']],
    ['of a model, on either side', { model: 'claude-fable-5-2', from: ago(35) }, ['The table stands.', 'Verdict: good.', 'Which name does it have?']],
    ['with these words', { words: 'PLEASE read' }, ['Please read the map.']],
    ['of a session with these words in its title', { words: 'read the MAP', from: ago(44.5) }, ['Are you still there?', 'The map is drawn.']],
    ['of the agents on a task', { task: 'TASK', from: ago(22) }, ['The table stands.', 'Verdict: good.']],
    ['of a group of the Space', { group: 'task.TASK', from: ago(22) }, ['The table stands.', 'Verdict: good.']],
    ['between two groups', { group: 'session.OTHER', withGroup: 'task.TASK', from: ago(48) }, ['I have read it. **Fine.**', 'The map is drawn.']],
  ] as [string, Record<string, string>, string[]][])('finds those %s', async (_what, query, expected) => {
    const filled = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, v.replace('TASK', task).replace('OTHER', other)]));
    expect(words(await ask<TalkList>('talk.list', filled)).sort()).toEqual([...expected].sort());
  });

  it('gives what a person wrote to a session only when asked for that person, and never a chat', async () => {
    const all = await ask<TalkList>('talk.list');
    expect(JSON.stringify(all)).not.toContain('Secret words');
    const mine = await ask<TalkList>('talk.list', { who: talkParty.person(world.members.miaA!) });
    expect(words(mine)).toEqual(['Secret words of a person to the lead']);
  });
});

describe('a token in a message between two sessions, which tm8 keeps as it was written', () => {
  const messages = async (query: Record<string, string>) => (await ask<TalkList>('talk.list', { from: ago(2.5), ...query })).items;
  beforeAll(async () => {
    for (const [body, minutes] of [[`Take ${KEY} for the harbour.`, 2], [`${'long words '.repeat(89)}${KEY}`, 1.9]] as const) {
      await world.raw(async (c) => {
        const id = await world.entity(c, 'A', 'message', randomUUID(), { createdAt: new Date(ago(minutes)) });
        await c.query('insert into public.messages(entity_id, anchor_id, author_id, body, created_at) values ($1, $2, $3, $4, $5)', [id, other, world.teammates.A, body, ago(minutes)]);
        await world.edge(c, 'A', 'authored_from', id, lead);
      });
    }
  });
  afterAll(() => world.raw(async (c) => {
    const { rows } = await c.query<{ id: string }>(`select entity_id as id from public.messages where created_at > now() - interval '3 minutes'`);
    for (const [table, column] of [['edges', 'src_id'], ['messages', 'entity_id'], ['entities', 'id']]) await c.query(`delete from public.${table} where ${column} = any ($1)`, [rows.map((r) => r.id)]);
  }));

  it('is taken out on the way to the page, counted, and found by nobody who looks for it', async () => {
    const list = await messages({});
    expect(list.map((m) => [m.text, m.hidden, m.cut])).toEqual([[`${'long words '.repeat(89)}[credential-redacted]`, 1, false], ['Take [credential-redacted] for the harbour.', 1, false]]);
    for (const path of [ask('talk.pairs', { from: ago(2.5) }), ask('talk.thread', { a: key.lead, b: key.other }), ask('talk.map', { from: ago(2.5) })]) expect(JSON.stringify(await path)).not.toContain('made0up');
    for (const words of [KEY, 'sk-ant', 'made0up']) expect(await messages({ words }), words).toEqual([]);
    expect(await messages({ words: 'for the harbour' })).toHaveLength(1);
    expect(await messages({ only: 'hidden' })).toHaveLength(2);
  });
});

describe('talk.thread', () => {
  it('gives what two of them wrote, whenever it was, the oldest first, and from one message on', async () => {
    const all = await ask<TalkThread>('talk.thread', { a: key.anna, b: key.lead });
    expect(all).toMatchObject({ total: 12, older: null, newer: null, a: { name: 'Builder: the table' }, b: { name: 'Helper', title: 'Build the map' } });
    expect(all.items.map((m) => m.kind)).toEqual(['brief', ...Array.from({ length: 11 }, () => 'message')]);
    const from = await ask<TalkThread>('talk.thread', { a: key.lead, b: key.anna, at: all.items[4]!.id, limit: '3' });
    expect(from.items).toEqual(all.items.slice(4, 7));
    expect((await ask<TalkThread>('talk.thread', { a: key.lead, b: key.anna, before: from.older!, limit: '3' })).items).toEqual(all.items.slice(1, 4));
    expect((await ask<TalkThread>('talk.thread', { a: key.lead, b: key.anna, after: from.newer!, limit: '100' })).items).toEqual(all.items.slice(7));
    expect((await ask<TalkThread>('talk.thread', { a: key.lead, b: key.anna, limit: '2' })).items).toEqual(all.items.slice(-2));
  });

  it('also between two sessions, with a chat, and of two who never wrote to each other', async () => {
    expect((await ask<TalkThread>('talk.thread', { a: key.lead, b: key.other })).items.map((m) => m.text)).toEqual(['Please read the map.', 'I have read it. **Fine.**', 'The map is drawn.']);
    expect((await ask<TalkThread>('talk.thread', { a: key.chat, b: key.lead })).items.map((m) => [m.from.kind, m.text])).toEqual([['chat', 'Begin with the table.'], ['session', 'The table stands.']]);
    expect(await ask<TalkThread>('talk.thread', { a: key.ben, b: key.carl })).toMatchObject({ items: [], total: 0, older: null, newer: null, firstAt: null });
  });
});

describe('talk.map', () => {
  it('folds what is said inside a session, and draws lines between sessions, chats and the people they work for', async () => {
    const map = await ask<TalkMap>('talk.map');
    expect(map).toMatchObject({ session: null, stepSeconds: 300, messages: 23, groups: expect.arrayContaining([expect.objectContaining({ key: `task.${task}`, name: 'Draw the map' })]) });
    // Between two sessions either can stand first.
    const lines = map.lines.map((l) => `${l.a.kind} ${l.b.kind} ${l.a.kind === l.b.kind ? [l.fromA, l.fromB].sort().join('+') : `${l.fromA}+${l.fromB}`}`);
    expect(lines.sort()).toEqual(['chat session 1+1', 'person session 1+0', 'session session 0+1', 'session session 1+2']);
    const inside = map.parties.find((p) => p.key === key.lead)!.inside!;
    expect(inside).toMatchObject({ helpers: 3, atWork: 2, messages: 17 });
    expect(inside.steps.reduce((n, [, m]) => n + m, 0)).toBe(17);
    expect(JSON.stringify(map)).not.toContain('Builder: the table');
  });

  it('shows the inside of one session: its helpers by what they are about, and how often a person wrote to its agent', async () => {
    const map = await ask<TalkMap>('talk.map', { session: lead });
    expect(map.lines.map((l) => [l.a.name, l.b.name, l.fromA + l.fromB])).toEqual(expect.arrayContaining([['Helper', 'Builder: the table', 12], ['Helper', 'Review: the table', 2], ['Builder: the table', 'Review: the table', 1]]));
    expect(map.lines.find((l) => l.a.kind === 'person')).toMatchObject({ a: { name: world.identity('mia') }, b: { key: key.lead }, fromA: 1, about: [] });
    expect(map.groups.map((g) => g.name).sort()).toEqual(['Designer: the door', 'Table']);
    expect(map.parties.find((p) => p.key === key.ben)).toMatchObject({ state: 'finished', group: 'table' });
    // Its last sign is hours old, and its session has run without a break: nobody stopped it.
    expect(map.parties.find((p) => p.key === key.carl)).toMatchObject({ state: 'at_work' });
  });

  it('reads a session from before when somebody opens it', async () => {
    expect((await ask<TalkMap>('talk.map')).parties.find((p) => p.key === talkParty.session(old))).toMatchObject({ record: 'waiting', state: 'stopped' });
    expect(looks).toEqual([]);
    expect((await ask<TalkMap>('talk.map', { session: old })).parties.find((p) => p.key === talkParty.session(old))).toMatchObject({ record: 'reading' });
    // The recorder looks when the request is there for it to see, and not a moment before.
    expect(looks).toHaveLength(1);
    expect(await looks[0]).toEqual([{ asked_at: expect.any(Date) }]);
  });

  it('promises nothing of a session whose record is on another server', async () => {
    const elsewhere = await world.session('A', { title: 'On another server', node: 'another:1', startedAt: new Date(ago(3000)), exitedAt: new Date(ago(2000)) });
    const before = looks.length;
    for (let n = 0; n < 2; n += 1) expect((await ask<TalkMap>('talk.map', { session: elsewhere })).parties.find((p) => p.key === talkParty.session(elsewhere))).toMatchObject({ record: 'none' });
    expect(looks).toHaveLength(before);
    expect(await world.scratch.query('select 1 from public.session_talk_records where session_id = $1', [elsewhere])).toEqual([]);
  });
});

it('refuses what is no question', async () => {
  for (const [name, query] of [['talk.pairs', { colour: 'blue' }], ['talk.list', { before: 'made-up' }], ['talk.list', { from: ago(1), to: ago(2) }], ['talk.list', { from: ago(60 * 24 * 40) }], ['talk.thread', { a: key.lead, b: key.lead }]] as const) {
    await expect(ask(name, query as Record<string, string>), name).rejects.toMatchObject({ code: 'invalid_input' });
  }
  await expect(ask('talk.list', { session: randomUUID() })).rejects.toMatchObject({ code: 'not_found' });
});
