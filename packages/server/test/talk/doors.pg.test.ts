/**
 * WHOSE WORDS MAY WHO READ: every door of Talk, over HTTP, asked by everybody who might try, and beside them the door that was
 * there before, `execution.transcript`. The two must never say different things about the same person and the same session.
 *
 *   mia           a member. One session runs on a private login of hers
 *   mia's agent   carries her identity, and reads what she may read
 *   olu, ada      own the Space, administer the server: that opens no private login
 *   bo, sam       in another Space, in none
 *   a link        a member's agent from another Space
 *   a bridge      the connector of a WhatsApp number
 */
import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { spaceLinkRefusal, talkParty, type TalkList, type TalkMap } from '@tm8/contract';
import type { DbClaims } from '../../src/db/types.js';
import { registerExecutionHandlers } from '../../src/facade/execution-handlers.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import type { RequestIdentity } from '../../src/http/types.js';
import { registerTalkHandlers } from '../../src/talk/handlers.js';
import { helper, onPrivateLogin, record, said, who } from '../db/talk-world.js';
import { TelemetryWorld, type Person, type SpaceName } from '../db/telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const ANNA = helper(1);
let world: TelemetryWorld; let server: FacadeServer; let url: string;
let open: string; let closed: string; let chat: string; let task: string;

/** `who[/space[/kind]]`: a person, the Space their session is in, and its kind. */
function identityOf(headers: IncomingHttpHeaders): RequestIdentity {
  const [person, space, kind = 'browser'] = String(headers.authorization).replace('Bearer ', '').split('/') as [Person, SpaceName | '', RequestIdentity['authKind']?];
  return {
    kind: 'bearer', identityId: world.identity(person), sessionId: randomUUID(), authKind: kind, nodeAdmin: person === 'ada' && !space,
    ...(space ? { sessionSpaceId: world.spaces[space] } : {}), ...(kind === 'link' ? { viaLinkId: randomUUID() } : {}),
  };
}
async function call(as: string, path: string, body?: unknown) {
  const response = await fetch(`${url}${path}`, { method: body === undefined ? 'GET' : 'PUT', headers: { authorization: `Bearer ${as}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text(); const answer = JSON.parse(text) as { data?: unknown; error?: { code: string; message: string; details?: { reason?: string } } };
  return { status: response.status, text, data: answer.data, error: answer.error };
}
const talk = (path = '', query: Record<string, string> = {}, space: SpaceName = 'A') => `/v2/spaces/${world.spaces[space]}/talk${path}?${new URLSearchParams(query)}`;
/** Every read, and with the session where it can take one. */
const reads = (session: string): [string, string][] => [
  ['talk.pairs', talk('/pairs')], ['talk.pairs of the session', talk('/pairs', { session })], ['talk.list', talk('/messages')], ['talk.list of the session', talk('/messages', { session })],
  ['talk.list by its words', talk('/messages', { words: 'words' })], ['talk.list of the helper', talk('/messages', { who: talkParty.helper(session, ANNA) })],
  ['talk.thread', talk('/thread', { a: talkParty.session(session), b: talkParty.helper(session, ANNA) })], ['talk.map', talk()], ['talk.map of the session', talk('', { session })],
];

beforeAll(async () => {
  world = await TelemetryWorld.create('talk_doors');
  [open, closed] = [await world.session('A', { title: 'Open' }), await world.session('A', { title: 'Closed' })];
  await onPrivateLogin(world, closed, 'mia');
  const at = new Date(Date.now() - 60_000).toISOString();
  for (const [id, is] of [[open, 'Open'], [closed, 'Private']] as const) {
    await record(world, id, {
      who: [who('', { step: `${is} step`, stepAt: at, lastSignAt: at, inStep: true, effort: 'max' }), who(ANNA, { name: `${is} helper`, step: `${is} step of a helper`, stepAt: at, lastSignAt: at })],
      models: [{ helper: ANNA, at, model: 'claude-opus-5-5' }, { helper: '', at, model: `claude-${is.toLowerCase()}-9` }],
      said: [said('b1', { kind: 'brief', to: null, at, summary: `${is} helper`, body: `${is} words of the lead.` }), said('m1', { from: ANNA, to: '', at, body: `${is} words of the helper.`, summary: `${is} summary` })],
      answers: [{ call: 'b1', helper: ANNA, refused: false }],
    });
  }
  chat = await world.chat('A', 'A chat of this Space');
  await world.raw(async (c) => {
    task = await world.entity(c, 'A', 'task');
    await c.query(`insert into public.tasks(entity_id, title) values ($1, 'A task of this Space')`, [task]);
    // The closed one writes to the open one. That stands in the open one, for everybody.
    const id = await world.entity(c, 'A', 'message', randomUUID(), { createdAt: new Date(at) });
    await c.query('insert into public.messages(entity_id, anchor_id, author_id, body, created_at) values ($1, $2, $3, $4, $5)', [id, open, world.teammates.A, 'Look at this, please.', at]);
    await world.edge(c, 'A', 'authored_from', id, closed);
    await c.query(`insert into public.session_message_deliveries(delivery_id, message_id, source_work_session_id, target_work_session_id, status, claimed_at, settled_at) values ($1, $2, $3, $4, 'delivered', now(), now())`, [randomUUID(), id, closed, open]);
  });
  const config = { host: '127.0.0.1', port: 0, databaseUrl: undefined, uiDir: undefined, maxBodyBytes: 1024, spaceSessions: 'agents' as const };
  const owner = async () => ({ identityId: 'nobody', accountId: 'nobody', isNodeAdmin: false }) as never;
  const registry = new HandlerRegistry();
  registerTalkHandlers(registry, { db: world.db, config, owner });
  registerExecutionHandlers(registry, { db: world.db, pty: {} as never, config: config as never, owner });
  server = createFacadeServer({ config, registry, identityResolver: identityOf });
  url = (await server.listen()).url;
});
afterAll(async () => { await server?.close(); await world?.destroy(); });

const INSIDE = ['mia/A', 'mia/A/cli', 'mia', 'olu/A', 'ada', 'ada/A', 'mia/A/agent', 'olu/A/agent'];
const HERS = (as: string): boolean => as.startsWith('mia');

describe('the words of a session', () => {
  it.each(INSIDE)('go to %s exactly when the transcript does', async (as) => {
    for (const [session, is] of [[open, 'Open'], [closed, 'Private']] as const) {
      const transcript = await call(as, `/v2/work-sessions/${session}/transcript`);
      const may = transcript.status === 200;
      expect(may, `${as} and the transcript of the session that is ${is}`).toBe(is === 'Open' || HERS(as));
      for (const [name, path] of reads(session)) {
        const answer = await call(as, path); const what = `${as}: ${name} (${is})`;
        // What was said, whom the agent started, and what they do now, are its words.
        const heard = [`${is} words`, `${is} helper`, `${is} summary`, `${is} step`].filter((words) => answer.text.includes(words));
        if (may) {
          expect(answer.status, what).toBe(200);
          if (name !== 'talk.map') expect(heard.length, what).toBeGreaterThan(0);
        } else {
          expect(heard, what).toEqual([]);
          if (/pairs of|list of the session|thread/.test(name)) expect(answer, what).toMatchObject({ status: 403, error: { code: 'forbidden', details: { reason: 'session_closed' } } });
        }
      }
    }
  });

  it('are closed to the others, and the map still says that it talks, and how much', async () => {
    for (const path of [talk(), talk('', { session: closed })]) {
      const map = (await call('olu/A', path)).data as TalkMap;
      // Nor when it last did something, how hard it thinks, or which model really answered: all of that is out of its record. The
      // model here is the one in its row.
      expect(map.parties.find((p) => p.key === talkParty.session(closed)), path).toMatchObject({
        open: false, title: 'Closed', step: null, effort: null, lastSignAt: null, inStep: false, model: 'claude-opus-5-5', models: ['claude-opus-5-5'], inside: { messages: 2, helpers: 1 } });
      expect(map.messages, path).toBe(path === talk() ? 5 : 2);
    }
    // How often somebody asks with other words tells nothing: what is closed is not counted.
    expect((await call('olu/A', talk('/messages', { words: 'Private' }))).data as TalkList).toMatchObject({ items: [], total: 0 });
  });

  it('do not say on which model it really runs, where it writes to somebody else', async () => {
    const paths = [talk('/messages', { who: talkParty.session(closed), session: open }), talk('/thread', { a: talkParty.session(open), b: talkParty.session(closed) }), talk('/pairs'), talk(), talk('/messages', { model: 'claude-private-9' })];
    for (const path of paths) {
      expect((await call('olu/A', path)).text, path).not.toContain('claude-private-9');
      if (path !== talk()) expect((await call('mia/A', path)).text, path).toContain('claude-private-9');
    }
    expect((await call('olu/A', paths[0]!)).data as TalkList).toMatchObject({ total: 1, items: [{ from: { model: 'claude-opus-5-5' }, to: { model: 'claude-open-9' } }] });
    expect((await call('olu/A', paths[4]!)).data as TalkList).toMatchObject({ total: 0 });
  });

  it.each(['bo/B', 'bo', 'sam', 'mia/B', 'bo/B/agent'])('go to nobody from outside: %s', async (as) => {
    for (const [name, path] of reads(open)) expect(await call(as, path), `${as}: ${name}`).toMatchObject({ status: 403, data: undefined });
    expect((await call(as, `/v2/work-sessions/${open}/transcript`)).status).toBeGreaterThanOrEqual(403);
  });

  it('do not lie in another Space by way of a session of one\'s own', async () => {
    const own = await world.session('B');
    expect(await call('bo/B', talk('/pairs', { session: open }, 'B'))).toMatchObject({ status: 404 });
    expect(await call('bo/B', talk('', { session: open }, 'B'))).toMatchObject({ status: 404 });
    expect((await call('bo/B', talk('', { session: own }, 'B'))).status).toBe(200);
  });
});

describe('a key somebody knows', () => {
  /** What none of these answers may hold: not a title, a name, a model, a time or another key. */
  const NOTHING = () => ['Open', 'Closed', 'A chat of this Space', 'A task of this Space', world.identity('mia'), 'claude', 'Helper', world.teammates.A, world.members.miaA!, 'startedAt'];
  const keysOfA = () => [talkParty.session(open), talkParty.session(closed), talkParty.helper(open, ANNA), talkParty.chat(chat), talkParty.person(world.members.miaA!), talkParty.teammate(world.teammates.A), talkParty.place(task)];

  it('of another Space tells nothing, not even that it is there', async () => {
    const bo = talkParty.person(world.members.boB!); const nobody = talkParty.session(randomUUID());
    for (const key of keysOfA()) for (const query of [{ a: key, b: bo }, { a: bo, b: key }, { a: key, b: nobody }, { a: key, b: talkParty.session(open) === key ? talkParty.helper(open, ANNA) : talkParty.session(open) }]) {
      const answer = await call('bo/B', talk('/thread', query, 'B')); const what = JSON.stringify(query);
      expect(answer, what).toMatchObject({ status: 404, data: undefined });
      for (const word of NOTHING()) expect(answer.text, `${what}: ${word}`).not.toContain(word);
    }
    for (const who of keysOfA()) expect((await call('bo/B', talk('/messages', { who }, 'B'))).data, who).toMatchObject({ items: [], parties: [], total: 0 });
    // The database refuses by itself, whoever calls it.
    const scope = await world.db.rpc<{ session: unknown; helpers: unknown[] }>(world.claims('ada'), 'read_talk_scope', [world.spaces.B, new Date(0).toISOString(), new Date().toISOString(), JSON.stringify({ session: open })])
      .catch((error: { code?: string }) => error.code);
    expect(scope).toBe('forbidden');
  });

  it('of something deleted or hidden tells nothing either, in one\'s own Space', async () => {
    const me = talkParty.person(world.members.miaA!); const gone: string[] = [];
    for (const how of [`deleted_at = now()`, `visibility = 'restricted'`]) {
      const session = await world.session('A', { title: 'A title nobody may see' }); const talked = await world.chat('A', 'A title nobody may see');
      await record(world, session, { who: [who(''), who(ANNA, { name: 'A title nobody may see' })], said: [said('b1', { at: new Date(Date.now() - 60_000).toISOString(), body: 'A title nobody may see' })] });
      await world.raw(async (c) => {
        const place = await world.entity(c, 'A', 'task');
        await c.query(`insert into public.tasks(entity_id, title) values ($1, 'A title nobody may see')`, [place]);
        await c.query(`update public.entities set ${how} where id = any ($1)`, [[session, talked, place]]);
        // One of them wrote to a session that is there.
        const id = await world.entity(c, 'A', 'message', randomUUID(), { createdAt: new Date(Date.now() - 50_000) });
        await c.query('insert into public.messages(entity_id, anchor_id, author_id, body, created_at) values ($1, $2, $3, $4, $5)', [id, open, world.teammates.A, 'From somebody who is gone.', new Date(Date.now() - 50_000)]);
        await world.edge(c, 'A', 'authored_from', id, session);
        gone.push(talkParty.session(session), talkParty.helper(session, ANNA), talkParty.chat(talked), talkParty.place(place));
      });
    }
    for (const key of gone) {
      const answer = await call('mia/A', talk('/thread', { a: key, b: me }));
      expect(answer, key).toMatchObject({ status: 404 });
      expect(answer.text, key).not.toContain('A title nobody may see');
    }
    // Not on the map either, as if they were somebody's private ones, and not in its numbers.
    const map = await call('mia/A', talk()); const map2 = map.data as TalkMap;
    expect(map.text).not.toContain('A title nobody may see');
    for (const key of gone) expect(map.text, key).not.toContain(key);
    // The five from before, and two from a teammate of whom nobody can say any more where it wrote them.
    expect(map2.messages).toBe(7);
    for (const path of [talk('/pairs'), talk('/messages'), talk('/messages', { words: 'nobody may' })]) expect((await call('mia/A', path)).text, path).not.toContain('A title nobody may see');
    for (const key of gone.filter((k) => k.startsWith('session.'))) for (const path of ['', '/pairs', '/messages']) expect((await call('mia/A', talk(path, { session: key.slice(8) }))).status, `${path} ${key}`).toBe(404);
  });
});

describe('a link and a bridge', () => {
  it.each(['mia/A/link', 'olu/A/link', 'mia/A/bridge_runtime', 'olu//bridge_runtime'])('get nothing at any door: %s', async (as) => {
    for (const session of [open, closed]) for (const [name, path] of reads(session)) expect(await call(as, path), `${as}: ${name}`).toMatchObject({ status: 403, data: undefined });
    expect((await call(as, talk('/recording'), { on: false })).status).toBe(403);
  });

  it('are refused by the database too, whoever calls it for them, and by the Space a link comes from', async () => {
    const [from, to] = [new Date(0).toISOString(), new Date().toISOString()];
    const doors: [string, unknown[]][] = [
      ['read_talk_scope', [world.spaces.A, from, to, '{}']], ['read_talk_pairs', [world.spaces.A, from, to, '{}', null, null, 9]], ['read_talk_messages', [world.spaces.A, from, to, '{}', null, null, 9]],
      ['read_talk_thread', [world.spaces.A, talkParty.session(open), talkParty.helper(open, ANNA), null, null, null, null, null, 9]], ['read_talk_map', [world.spaces.A, null, from, to, 300]],
      ['read_talk_pulls', [world.spaces.A, [1]]], ['set_space_talk', [world.spaces.A, false]],
    ];
    for (const claims of [world.claims('olu', 'A', { authKind: 'link', viaLinkId: randomUUID() }), world.claims('olu', 'A', { authKind: 'bridge_runtime' }), world.claims('bo'), world.claims('sam')] as DbClaims[]) {
      for (const [door, args] of doors) await expect(world.db.rpc(claims, door, args), `${claims.authKind} ${door}`).rejects.toMatchObject({ code: 'forbidden' });
    }
    for (const op of ['talk.pairs', 'talk.map', 'talk.list', 'talk.thread'] as const) expect(spaceLinkRefusal(op, 'read', undefined, true, true)).toBe('session_body');
    expect(spaceLinkRefusal('talk.recording.set', 'command', { on: false }, true, true)).toBe('session_body');
  });
});

describe('the switch', () => {
  it('is for a person who is an admin of the Space, and says so to everybody else', async () => {
    for (const as of ['mia/A', 'ada', 'olu/A/agent', 'olu/A/agent_runtime', 'bo/B']) expect((await call(as, talk('/recording'), { on: false })).status, as).toBe(403);
    const flag = async (as: string) => ((await call(as, talk())).data as TalkMap).recording;
    expect(await flag('mia/A')).toMatchObject({ on: true, mayChange: false });
    expect(await flag('olu/A')).toMatchObject({ on: true, mayChange: true });
    expect(await flag('olu/A/agent')).toMatchObject({ mayChange: false });
    expect((await call('olu/A', talk('/recording'), { on: false })).data).toMatchObject({ on: false, changedBy: { id: world.members.oluA }, mayChange: true });
    expect(await flag('mia/A')).toMatchObject({ on: false });
    // What was recorded stays, and can still be read.
    expect((await call('mia/A', talk('/messages', { session: open }))).text).toContain('Open words');
    expect((await call('olu/A', talk('/recording'), { on: true })).data).toMatchObject({ on: true });
    expect((await call('olu/A', talk('/recording'), { of: true })).status).toBe(400);
  });
});
