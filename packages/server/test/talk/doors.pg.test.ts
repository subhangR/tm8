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
let open: string; let closed: string;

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
  ['talk.open', talk('/open')],
];

beforeAll(async () => {
  world = await TelemetryWorld.create('talk_doors');
  [open, closed] = [await world.session('A', { title: 'Open' }), await world.session('A', { title: 'Closed' })];
  await onPrivateLogin(world, closed, 'mia');
  const at = new Date(Date.now() - 60_000).toISOString();
  for (const [id, is] of [[open, 'Open'], [closed, 'Private']] as const) {
    await record(world, id, {
      who: [who('', { step: `${is} step`, stepAt: at, lastSignAt: at }), who(ANNA, { name: `${is} helper`, step: `${is} step of a helper`, stepAt: at, lastSignAt: at })], models: [{ helper: ANNA, at, model: 'claude-opus-5-5' }],
      said: [said('b1', { kind: 'brief', to: null, at, summary: `${is} helper`, body: `${is} words of the lead.` }), said('m1', { from: ANNA, to: '', at, body: `${is} words of the helper.`, summary: `${is} summary` }),
        said('x1', { from: ANNA, to: null, sentTo: 'Nobody', at, body: `${is} words to nobody.` })],
      answers: [{ call: 'b1', helper: ANNA, refused: false }, { call: 'x1', helper: null, refused: true }],
    });
  }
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
      expect(map.parties.find((p) => p.key === talkParty.session(closed)), path).toMatchObject({ open: false, title: 'Closed', step: null, inside: { messages: 3, helpers: 1 } });
      expect(map.messages, path).toBe(path === talk() ? 6 : 3);
    }
    // How often somebody asks with other words tells nothing: what is closed is not counted.
    expect((await call('olu/A', talk('/messages', { words: 'Private' }))).data as TalkList).toMatchObject({ items: [], total: 0 });
  });

  it.each(['bo/B', 'bo', 'sam', 'mia/B', 'bo/B/agent'])('go to nobody from outside: %s', async (as) => {
    for (const [name, path] of reads(open)) expect(await call(as, path), `${as}: ${name}`).toMatchObject({ status: 403, data: undefined });
    expect((await call(as, `/v2/work-sessions/${open}/transcript`)).status).toBeGreaterThanOrEqual(403);
  });

  it('do not lie in another Space by way of a session of one\'s own', async () => {
    const own = await world.session('B');
    expect(await call('bo/B', talk('/pairs', { session: open }, 'B'))).toMatchObject({ status: 404 });
    expect(await call('bo/B', talk('', { session: open }, 'B'))).toMatchObject({ status: 404 });
    const thread = await call('bo/B', talk('/thread', { a: talkParty.session(open), b: talkParty.helper(open, ANNA) }, 'B'));
    expect(thread.text).not.toContain('Open words');
    expect((await call('bo/B', talk('/messages', { who: talkParty.session(open) }, 'B'))).data).toMatchObject({ items: [], parties: [] });
    expect((await call('bo/B', talk('', { session: own }, 'B'))).status).toBe(200);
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
      ['read_talk_open', [world.spaces.A, from, to, 9]], ['read_talk_pulls', [world.spaces.A, [1]]], ['set_space_talk', [world.spaces.A, false]],
    ];
    for (const claims of [world.claims('olu', 'A', { authKind: 'link', viaLinkId: randomUUID() }), world.claims('olu', 'A', { authKind: 'bridge_runtime' }), world.claims('bo'), world.claims('sam')] as DbClaims[]) {
      for (const [door, args] of doors) await expect(world.db.rpc(claims, door, args), `${claims.authKind} ${door}`).rejects.toMatchObject({ code: 'forbidden' });
    }
    for (const op of ['talk.pairs', 'talk.map', 'talk.list', 'talk.thread', 'talk.open'] as const) expect(spaceLinkRefusal(op, 'read', undefined, true, true)).toBe('session_body');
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
