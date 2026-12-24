/**
 * 489: what the agents inside a session write to each other, as the database keeps it.
 *
 * On trial: whose words a reader gets, who may write them down, that nothing is there twice, that no token gets in, and that
 * off means off. The recorder that fills it is in test/talk/recorder.pg.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { cleanTalkText } from '@tm8/execution';
import type { DbClaims } from '../../src/db/types.js';
import { TALK_WORKER, agentOf, helper, onPrivateLogin, read, record, said, talkEvents, talkOf, who } from './talk-world.js';
import { NODE, TelemetryWorld } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const TABLES = ['space_talk', 'session_talk_records', 'session_helpers', 'session_models', 'session_talk'] as const;
const ANNA = helper(1); const BEN = helper(2);
const at = (seconds: number): string => new Date(Date.parse('2026-12-22T10:00:00.000Z') + seconds * 1000).toISOString();
// Made up, in the shape of a key.
const KEY = ['sk', 'ant', 'made0up0key0of0nobody0at0all'].join('-');

let world: TelemetryWorld;
beforeAll(async () => { world = await TelemetryWorld.create('session_talk'); });
afterAll(async () => { await world?.destroy(); });

const open = (claims: DbClaims, id: string) => world.db.rpc<boolean>(claims, 'session_words_open', [id]);
const helpers = (id: string) => world.scratch.query<{ helper: string; name: string | null; step: string | null; finished: boolean | null; started_by: string | null; started_at: Date | null; place: string }>(
  'select * from public.session_helpers where session_id = $1 order by helper', [id]);

describe('whose words a reader gets', () => {
  it('those of a session of their Space, for a person and for an agent, and of no other', async () => {
    const id = await world.session('A');
    for (const claims of [world.claims('mia', 'A'), world.claims('olu'), world.claims('ada'), agentOf(world, 'mia')]) expect(await open(claims, id)).toBe(true);
    for (const claims of [world.claims('bo'), world.claims('sam'), agentOf(world, 'bo', 'B'), world.claims('mia', 'B'), {} as DbClaims]) expect(await open(claims, id)).toBe(false);
    expect(await open(world.claims('mia'), randomUUID())).toBe(false);
  });

  it('never those of a session on the private login of somebody else, whoever asks', async () => {
    const id = await world.session('A');
    await onPrivateLogin(world, id, 'mia');
    expect(await open(world.claims('mia', 'A'), id)).toBe(true);
    expect(await open(agentOf(world, 'mia'), id)).toBe(true);
    // Olu owns the Space, and Ada administers the server.
    for (const claims of [world.claims('olu'), world.claims('ada'), agentOf(world, 'olu')]) expect(await open(claims, id)).toBe(false);
  });

  it('not those of a session that was deleted, nor of anything that is no session', async () => {
    const id = await world.session('A'); const chat = await world.chat('A');
    await world.raw((c) => c.query('update public.entities set deleted_at = now() where id = $1', [id]));
    expect(await open(world.claims('mia'), id)).toBe(false);
    expect(await open(world.claims('mia'), chat)).toBe(false);
  });

  it.each(TABLES)('%s: nobody reads or writes it directly, not even a server admin', async (table) => {
    for (const claims of [world.claims('ada'), world.claims('olu'), agentOf(world, 'mia')]) {
      for (const sql of [`select 1 from public.${table}`, `delete from public.${table}`, `insert into public.${table} default values`]) {
        await expect(world.db.tx(claims, (q) => q.query(sql)), sql).rejects.toMatchObject({ code: 'forbidden' });
      }
    }
  });

  it("opens the recorder's doors to the server's own job alone", async () => {
    const id = await world.session('A');
    for (const [door, args] of [['next_session_talk', [NODE, 14, 5]], ['record_session_talk', [id, null, 'read', '{}']]] as const) {
      for (const claims of [world.claims('ada'), agentOf(world, 'ada'), { backgroundJob: 'telemetry' } as DbClaims, { ...TALK_WORKER, sessionSpaceId: world.spaces.A }]) {
        await expect(world.db.rpc(claims, door, [...args]), door).rejects.toMatchObject({ code: 'forbidden' });
      }
    }
  });
});

describe('what is written down', () => {
  it('is there once, however often its record is read', async () => {
    const id = await world.session('A');
    const what = { who: [who(''), who(ANNA)], said: [said('toolu_1'), said('toolu_2', { from: ANNA, to: '' })], models: [{ helper: '', at: at(0), model: 'claude-opus-5-6' }] };
    expect(await record(world, id, what)).toMatchObject({ said: 2, arrived: 0, left: [] });
    expect(await record(world, id, what)).toMatchObject({ said: 0 });
    expect((await talkOf(world, id)).map((r) => [r.key, r.from_helper, r.to_helper, r.body])).toEqual([
      ['toolu_1', '', ANNA, 'The words of toolu_1.'], ['toolu_2', ANNA, '', 'The words of toolu_2.']]);
    // The same key in another session is another message.
    expect(await record(world, await world.session('A'), what)).toMatchObject({ said: 2 });
  });

  it('knows a helper by the answer to its brief: its name, who started it, and when', async () => {
    const id = await world.session('A');
    await record(world, id, { who: [who('')], said: [said('toolu_b', { kind: 'brief', to: null, summary: 'Builder: the table', body: 'Build the table.' })] });
    expect((await talkOf(world, id))[0]).toMatchObject({ to_helper: null, arrived: null, purpose: 'task', asks: false });
    await record(world, id, { answers: [{ call: 'toolu_b', helper: ANNA, refused: false }] });
    expect((await talkOf(world, id))[0]).toMatchObject({ to_helper: ANNA, arrived: true });
    expect((await helpers(id))[1]).toMatchObject({ helper: ANNA, name: 'Builder: the table', started_by: '', started_at: new Date(at(0)) });
    // What the tool notes about it later fills in what is missing, and what is not said again stays.
    await record(world, id, { who: [who(ANNA, { name: 'Builder: the table', finished: true, step: 'Run the tests', stepAt: at(9), lastSignAt: at(9) })] });
    await record(world, id, { who: [who(ANNA, { place: 300 })] });
    expect((await helpers(id))[1]).toMatchObject({ finished: true, step: 'Run the tests', place: '300', started_by: '' });
  });

  it('says of a name whose it is, or that nobody has it', async () => {
    const id = await world.session('A');
    await record(world, id, {
      who: [who('')], said: [said('toolu_1', { to: null, sentTo: 'Builder' }), said('toolu_2', { to: null, sentTo: 'Builder 9' })],
      answers: [{ call: 'toolu_1', helper: ANNA, refused: false }, { call: 'toolu_2', helper: null, refused: true }],
    });
    expect((await talkOf(world, id)).map((r) => [r.to_helper, r.sent_to, r.arrived])).toEqual([[ANNA, null, null], [null, 'Builder 9', false]]);
  });

  it('counts a message as arrived when its receiver has it, the oldest of the same words first', async () => {
    const id = await world.session('A');
    const receipt = { to: ANNA, at: at(60), text: 'The coordinator sent a message while you were working:\nThe words of twins.\n\nAddress this.' };
    // The record of the receiver can be read before that of the sender.
    expect(await record(world, id, { who: [who('')], receipts: [receipt] })).toEqual({ said: 0, arrived: 0, left: [receipt] });
    const twins = [said('toolu_1', { body: 'The words of twins.' }), said('toolu_2', { body: 'The words of twins.', at: at(5) }), said('toolu_3', { to: BEN, body: 'The words of twins.' })];
    expect(await record(world, id, { said: twins, receipts: [receipt] })).toMatchObject({ said: 3, arrived: 1, left: [] });
    expect((await talkOf(world, id)).map((r) => [r.key, r.arrived])).toEqual([['toolu_1', true], ['toolu_3', null], ['toolu_2', null]]);
    // Not by a receipt from before it was sent.
    expect(await record(world, id, { receipts: [{ ...receipt, at: at(2) }] })).toMatchObject({ arrived: 0 });
    expect(await record(world, id, { receipts: [receipt] })).toMatchObject({ arrived: 1 });
    // A report is read where it arrived.
    await record(world, id, { said: [said('report_1', { kind: 'report', from: ANNA, to: '' })] });
    expect((await talkOf(world, id)).find((r) => r.kind === 'report')).toMatchObject({ arrived: true });
  });

  it('keeps each change of the model, and nothing when it stays the same', async () => {
    const id = await world.session('A');
    const models = () => world.scratch.query<{ since: Date; model: string }>('select since, model from public.session_models where session_id = $1 order by since', [id]);
    const on = (model: string, second: number) => ({ helper: '', at: at(second), model });
    await record(world, id, { who: [who('')], models: [on('opus', 0)] });
    await record(world, id, { models: [on('opus', 10)] });
    await record(world, id, { models: [on('opus', 20), on('fable', 30), on('opus', 40)] });
    await record(world, id, { models: [on('opus', 50)] });
    expect((await models()).map((m) => [m.model, m.since.toISOString()])).toEqual([['opus', at(0)], ['fable', at(30)], ['opus', at(40)]]);
  });

  it('refuses a text with a token in it, and the server that reads it keeps its place', async () => {
    const id = await world.session('A');
    await record(world, id, { who: [who('', { place: 10 })] });
    for (const over of [{ body: `Use ${KEY}.` }, { summary: KEY }, { to: null, sentTo: KEY }]) {
      await expect(record(world, id, { who: [who('', { place: 20 })], said: [said('toolu_1', over)] })).rejects.toMatchObject({ code: 'invariant_violation' });
    }
    await expect(record(world, id, { who: [who('', { place: 20, step: `Try ${KEY}` })] })).rejects.toMatchObject({ code: 'invariant_violation' });
    expect(await talkOf(world, id)).toEqual([]);
    expect(await helpers(id)).toMatchObject([{ place: '10' }]);
    // A word that only looks a little like one.
    await record(world, id, { said: [said('toolu_1', { body: 'The branch is task-0123456789abcdef0123456789.' })] });
    expect(await talkOf(world, id)).toHaveLength(1);
  });

  it.each([
    ['message', 'All done. Which name should it have?', true, 'question'],
    ['message', 'Which one?\n1. a\n2. b\n3. c\n4. d', true, 'question'],
    ['message', 'Unless you say no, I take the second way.', true, 'question'],
    ['report', 'Built.\n\nMay I go on with the page?', true, 'question'],
    ['message', 'I asked: why? It was late. Then I went on. All is built.', false, null],
    ['message', 'See https://x.test/a?b=1 for it.', false, null],
    ['report', '**Verdict: needs changes.** Two findings.\n\nThe first is long.', false, 'verdict'],
    ['report', 'Pushed.', false, 'progress'],
    ['report', 'All of it is built. '.repeat(40), false, null],
    ['brief', 'Will you build it?', false, 'task'],
  ])('tells what a %s is for by its words: %j', async (kind, body, asks, purpose) => {
    const id = await world.session('A');
    await record(world, id, { who: [who('')], said: [said('toolu_1', { kind, body, chars: body.length })] });
    expect((await talkOf(world, id))[0]).toMatchObject({ asks, purpose });
  });

  it('goes with its session', async () => {
    const id = await world.session('A');
    await record(world, id, { who: [who(''), who(ANNA)], said: [said('toolu_1')], models: [{ helper: ANNA, at: at(0), model: 'opus' }] });
    await world.scratch.transaction((c) => c.query('delete from public.work_sessions where entity_id = $1', [id]));
    for (const table of TABLES.slice(1)) expect(await world.scratch.query(`select 1 from public.${table} where session_id = $1`, [id]), table).toEqual([]);
    expect(await record(world, id, {})).toEqual({ gone: true });
  });
});

describe('the event', () => {
  it('names the session when something new was said or arrived, once for each write, and holds no text', async () => {
    const id = await world.session('A');
    await record(world, id, { who: [who('')], said: [said('toolu_1'), said('toolu_2')] });
    await record(world, id, { who: [who('', { step: 'Run the tests' })] });
    expect(await talkEvents(world, id)).toEqual([{ payload: { type: 'session.talk_changed', sessionId: id }, subject_ids: [id], recipient_member_id: null }]);
    await record(world, id, { receipts: [{ to: ANNA, at: at(9), text: 'The words of toolu_1.' }] });
    expect(await talkEvents(world, id)).toHaveLength(2);
  });

  it('also comes when a session that somebody opened is read to its end, and nobody had said a word', async () => {
    const id = await world.session('A', { exitedAt: new Date() });
    expect(await world.db.rpc(world.claims('mia', 'A'), 'ask_session_talk', [id])).toBe(true);
    await record(world, id, { who: [who('')] }, 'read');
    expect(await talkEvents(world, id)).toHaveLength(1);
    await record(world, id, { who: [who('')] }, 'read');
    expect(await talkEvents(world, id)).toHaveLength(1);
  });
});

describe('the switch', () => {
  const flip = (claims: DbClaims, on: boolean, space: 'A' | 'B' = 'B') => world.db.rpc<Record<string, unknown>>(claims, 'set_space_talk', [world.spaces[space], on]);

  it('is for a person who is an admin of the Space, and for no agent', async () => {
    for (const claims of [world.claims('mia', 'A'), world.claims('ada'), agentOf(world, 'olu'), world.claims('olu', 'A', { authKind: 'agent_runtime' }),
      world.claims('olu', 'A', { authKind: 'link', viaLinkId: randomUUID() }), world.claims('bo')]) {
      await expect(flip(claims, false, 'A')).rejects.toMatchObject({ code: 'forbidden' });
    }
    // Switching on what was never off changes nothing.
    expect(await flip(world.claims('olu', 'A'), true, 'A')).toEqual({ on: true, notBefore: null, changedAt: null, changedBy: null, mayChange: true });
  });

  it('means off from that moment on, and what was said meanwhile is not read later', async () => {
    const id = await world.session('B');
    await record(world, id, { who: [who('')], said: [said('toolu_1')] });
    expect(await flip(world.claims('bo'), false)).toMatchObject({ on: false, notBefore: null, changedBy: { id: world.members['boB'] } });
    // What the recorder has just read, and wants to write now.
    expect(await record(world, id, { who: [who('')], said: [said('toolu_2')] })).toEqual({ off: true });
    expect(await world.db.rpc(TALK_WORKER, 'next_session_talk', [NODE, 14, 20])).not.toContainEqual(expect.objectContaining({ sessionId: id }));
    expect(await world.db.rpc(world.claims('bo'), 'ask_session_talk', [id])).toBe(false);
    expect(await talkOf(world, id)).toHaveLength(1);

    const on = await flip(world.claims('bo'), true);
    expect(on).toMatchObject({ on: true, notBefore: on.changedAt });
    const later = new Date(Date.parse(on.changedAt as string) + 1000).toISOString();
    expect(await record(world, id, { who: [who('')], said: [said('toolu_2'), said('toolu_3', { at: later })] })).toMatchObject({ said: 1 });
    expect((await talkOf(world, id)).map((r) => r.key)).toEqual(['toolu_1', 'toolu_3']);
    // Pressed twice: still from the first moment.
    expect(await flip(world.claims('bo'), true)).toMatchObject({ notBefore: on.notBefore });

    // What a helper was started for and what it did last are words as well.
    const before = new Date(Date.parse(on.changedAt as string) - 1000).toISOString(); const doing = { step: 'A step from then', stepAt: before, lastSignAt: before, inStep: true };
    await record(world, id, { who: [who(ANNA, { name: 'Started while it was off', ...doing }), who(BEN, { name: 'Started later', step: 'A step from now', stepAt: later })],
      said: [said('b1', { kind: 'brief', at: before, summary: 'Started while it was off' }), said('b2', { kind: 'brief', at: later, to: null, summary: 'Started later' })],
      answers: [{ call: 'b1', helper: ANNA, refused: false }, { call: 'b2', helper: BEN, refused: false }] });
    expect(await helpers(id)).toMatchObject([{ helper: '' }, { helper: ANNA, name: null, step: null }, { helper: BEN, name: 'Started later', step: 'A step from now' }]);
  });

  it('means off at once: whoever is told so knows that nothing is under way any more, also the very first time', async () => {
    for (const round of ['first', 'second']) {
      const id = await world.session('A'); const c = await world.scratch.pool.connect(); let told = false;
      try {
        await c.query('begin');
        await c.query(`select set_config('tm8.background_job', 'talk', true)`);
        await c.query('select public.record_session_talk($1, null, $2, $3)', [id, 'reading', read({ who: [who('')], said: [said('toolu_1', { at: new Date(Date.now() + 60_000).toISOString() })] })]);
        const off = flip(world.claims('olu', 'A'), false, 'A').then((r) => { told = true; return r; });
        await new Promise((resolve) => { setTimeout(resolve, 400); });
        expect(told, round).toBe(false);
        await c.query('commit');
        expect(await off).toMatchObject({ on: false });
        expect(await record(world, id, { said: [said('toolu_2')] })).toEqual({ off: true });
        expect(await talkOf(world, id)).toHaveLength(1);
        await flip(world.claims('olu', 'A'), true, 'A');
      } finally {
        c.release();
      }
    }
    await world.scratch.query('delete from public.space_talk where space_id = $1', [world.spaces.A]);
  });
});

describe('tokens', () => {
  const secret = 'Made0up1secret2of3nobody4at5all6xyz7ABCDEFG'; const id = '0f8fad5b-d9cb-469f-a165-70867728950e'; // Made up.
  it.each([
    ['Take', KEY], ['Take', `tm8s_${id}.${secret}`], ['Take', `tm8m_${id}.${secret}`], ['Take', `tm8g_${secret}`], ['Take', `tm8pair_${secret}`], ['Take', `[credential-redacted].${secret}`],
    ['{"out":"x\\n', KEY], ['{"out":"x\\u000a', KEY], ['https://x.test/?key%3D', KEY], ['(', `ghp_${'a1'.repeat(12)}`], ['Take', `xoxb-${'1a'.repeat(8)}`],
  ])('are refused in the same shapes as the server takes them out: %s %s', async (before, token) => {
    const text = before === 'Take' ? `Take ${token} for it.` : `${before}${token}"}`;
    const has = async (t: string) => (await world.scratch.query<{ has: boolean }>('select internal.talk_has_token($1) as has', [t]))[0]!.has;
    expect(await has(text)).toBe(true);
    const clean = cleanTalkText(text).text;
    expect(clean).not.toContain(token.split('.').at(-1)!);
    expect(await has(clean)).toBe(false);
  });

  it('are not every long word', async () => {
    for (const text of ['The branch is task-0123456789abcdef0123456789.', 'tm8_talk_dev and tm8s_ and tm8_w1_scratch_0123456789abcdef', 'See [credential-redacted].', `sha ${'0f'.repeat(32)}`]) {
      expect((await world.scratch.query<{ has: boolean }>('select internal.talk_has_token($1) as has', [text]))[0]!.has, text).toBe(false);
      expect(cleanTalkText(text)).toMatchObject({ text, hidden: 0 });
    }
  });
});

describe('what is read next', () => {
  const node = 'next-1'; const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const next = (older = 20, days = 14) => world.db.rpc<{ sessionId: string; live: boolean; asked: boolean; places: Record<string, number> }[]>(TALK_WORKER, 'next_session_talk', [node, days, older]);

  it('is what runs, then what somebody waits for, then what has just ended, then what is old, the newest first', async () => {
    const live = await world.session('A', { node }); const elsewhere = await world.session('A', { node: 'other' });
    const [old, older, ancient] = [await world.session('A', { node, exitedAt: ago(5) }), await world.session('A', { node, exitedAt: ago(50) }), await world.session('A', { node, exitedAt: ago(24 * 20) })];
    const ended = await world.session('A', { node, exitedAt: ago(1) }); const asked = await world.session('A', { node, exitedAt: ago(24 * 90) });
    const shell = await world.session('A', { node, kind: 'shell' });
    await record(world, ended, { who: [who('')] });
    await world.db.rpc(world.claims('mia', 'A'), 'ask_session_talk', [asked]);
    expect((await next()).map((n) => n.sessionId)).toEqual([live, asked, ended, old, older]);
    expect((await next(1)).map((n) => n.sessionId)).toEqual([live, asked, ended, old]);
    expect((await next(0)).map((n) => [n.sessionId, n.live, n.asked])).toEqual([[live, true, false], [asked, false, true], [ended, false, false]]);
    for (const id of [elsewhere, ancient, shell]) expect((await next()).map((n) => n.sessionId)).not.toContain(id);

    await record(world, ended, { who: [who('')] }, 'read'); await record(world, asked, {}, 'none'); await record(world, live, {}, 'none');
    // One that runs can still begin a record. One that has ended cannot.
    expect((await next(0)).map((n) => n.sessionId)).toEqual([live]);
    await world.raw((c) => c.query(`update public.work_sessions set status = 'exited', exited_at = now() where entity_id = $1`, [live]));
    expect(await next(0)).toEqual([]);
  });

  it('comes with how far each file is read, as long as it is the same record', async () => {
    const id = await world.session('A', { node: 'next-2' }); const native = randomUUID();
    await world.raw((c) => c.query('update public.work_sessions set native_session_id = $2 where entity_id = $1', [id, native]));
    await record(world, id, { who: [who('', { place: 70 }), who(ANNA, { place: 5_000_000_000 })] }, 'reading', native);
    const places = async () => (await world.db.rpc<{ places: object }[]>(TALK_WORKER, 'next_session_talk', ['next-2', 14, 0]))[0]!.places;
    expect(await places()).toEqual({ '': 70, [ANNA]: 5_000_000_000 });
    await world.raw((c) => c.query('update public.work_sessions set native_session_id = $2 where entity_id = $1', [id, randomUUID()]));
    expect(await places()).toEqual({});
  });

  it('is asked for by whoever may read the session, and by nobody else', async () => {
    const ask = (claims: DbClaims, id: string) => world.db.rpc<boolean>(claims, 'ask_session_talk', [id]);
    const id = await world.session('A', { exitedAt: ago(900) });
    await onPrivateLogin(world, id, 'mia');
    for (const claims of [world.claims('olu'), world.claims('bo'), world.claims('sam')]) await expect(ask(claims, id)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await ask(world.claims('mia'), id)).toBe(true);
    // It is read, so there is nothing to wait for.
    await record(world, id, { who: [who('')] }, 'read');
    expect(await ask(world.claims('mia'), id)).toBe(false);
    expect(await ask(world.claims('mia'), await world.session('A', { kind: 'shell' }))).toBe(false);
  });
});
