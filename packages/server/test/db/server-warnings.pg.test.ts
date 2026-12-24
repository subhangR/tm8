/**
 * 488: who hears that the server is in trouble, and how often. Ada administers the server and is a plain member of Space A.
 * On trial: that nobody else learns that there is anything, not the owner of the Space, an agent of hers, a link or a tool.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { DbClaims } from '../../src/db/types.js';
import { AttentionService } from '../../src/facade/services/attention/index.js';
import type { RequestContext } from '../../src/http/types.js';
import { NODE, TelemetryWorld, type SpaceName } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const FULL = 'The disk with tm8’s data is nearly full';
let world: TelemetryWorld;
let service: AttentionService;
let ada: string;
beforeAll(async () => {
  world = await TelemetryWorld.create('server_warnings');
  service = new AttentionService({ db: world.db, owner: async () => ({ identityId: 'nobody' }) } as never, NODE);
  ada = world.members.adaA!;
});
afterAll(async () => { await world?.destroy(); });
beforeEach(() => world.raw((c) => c.query('delete from public.server_states')));

/** The server looks at its disk. Without a level: there is no such disk any more. */
const look = (level?: string, words: string | null = null, node = NODE) => world.worker((q) => q.rpc('note_server_states',
  [node, JSON.stringify(level ? [{ kind: 'data_disk', level, words, free: 1 }] : [])]));
const context = (claims: DbClaims, over: object) => ({ params: {}, requestId: randomUUID(), identity: { kind: 'bearer', ...claims }, ...over }) as unknown as RequestContext;
const list = async (claims: DbClaims, space: SpaceName, query: Record<string, string> = {}) =>
  (await service.list(context(claims, { query: new URLSearchParams({ spaceId: world.spaces[space], ...query }) }))).items;
const words = async (space: SpaceName = 'A') => (await list(world.claims('ada', space), space)).map((item) => item.reason);
const putAway = async (space: SpaceName, on: string, requests?: { id: string; version: number }[]) => (await service.resolveEntity(context(world.claims('ada', space),
  { params: { entityId: on }, body: { clientMutationId: randomUUID(), ...(requests ? { requests } : {}) } }))).affectedCount;

/** All that could speak of it: the list, one entity's part of it, the badge, the tables, the events and the activity of the Space, the alerts, and the doors. */
async function reads(claims: DbClaims, space: SpaceName) {
  const ask = (sql: string, ...args: unknown[]) => world.db.query<Record<string, unknown>>(claims, sql, args).catch((error: { code: string }) => [{ refused: error.code }]);
  return {
    list: await list(claims, space), one: await list(claims, space, { entityId: ada }), badge: await ask('select * from public.attention_badges($1)', [ada]),
    table: await ask('select * from public.attention_requests'), states: await ask('select * from public.server_states'),
    events: await ask('select event_type, payload from public.workspace_events order by seq'), activity: await ask('select * from public.activity'),
    alerts: await ask('select public.read_telemetry_alerts($1, $2, $3, $4)', world.spaces[space], '2026-12-01', '2027-01-01', NODE),
    door: await ask('select * from public.read_server_warnings($1, $2)', NODE, world.spaces[space]),
    away: await ask('select public.put_away_server_warnings($1, $2, null)', NODE, ada),
  };
}

it('tells the server admin, as a request of theirs, and nobody else learns that there is anything', async () => {
  const others: [string, DbClaims, SpaceName][] = [
    ['the owner of the Space', world.claims('olu', 'A'), 'A'], ['a member', world.claims('mia', 'A'), 'A'],
    ['the admin, in a Space they are not in', world.claims('ada', 'B'), 'B'],
    ['a link', world.claims('ada', 'A', { authKind: 'link', viaLinkId: randomUUID() }), 'A'],
    ['an agent of the admin', world.claims('ada', 'A', { authKind: 'agent' }), 'A'],
    ['a tool run of the admin', world.claims('ada', 'A', { authKind: 'cli', workSessionId: randomUUID() }), 'A'],
  ];
  const before = await Promise.all(others.map(([, claims, space]) => reads(claims, space)));
  await look('urgent', FULL);
  await look('high', 'Of another server', 'another-server');
  // What acts with the admin's own identity gets the event that has her screens read again. It names her, and nothing else.
  const touch = { event_type: 'entity.activity_touched', payload: { id: ada, kind: 'member', activity_at: expect.any(String) } };
  for (const [i, [who, claims, space]] of others.entries()) {
    const theirs = claims.identityId === world.identity('ada') && space === 'A' ? [touch, touch] : [];
    expect(await reads(claims, space), who).toEqual({ ...before[i]!, events: [...before[i]!.events, ...theirs] });
  }
  expect(await world.scratch.query('select 1 from public.attention_requests'), 'no row that another function could find').toEqual([]);

  const mine = await list(world.claims('ada', 'A'), 'A');
  expect(mine).toEqual([expect.objectContaining({
    entityId: ada, rootId: ada, assigneeId: ada, spaceId: world.spaces.A, reason: FULL, level: 'urgent', points: 95, status: 'open', version: 1,
    origin: 'system', signal: 'server.data_disk', staysOpen: false, seenByMe: false, sourceWorkSessionId: null,
  })]);
  expect([await list(world.claims('ada'), 'B'), await list(world.claims('ada', 'A'), 'A', { status: 'resolved' })]).toEqual([[], []]);
});

it('is one item, in every Space of the admin, until it is put away or fine again', async () => {
  await look('high', 'It fills up');
  const first = await list(world.claims('ada', 'A'), 'A');
  await look('high', 'It fills up');
  expect(await list(world.claims('ada', 'A'), 'A')).toEqual(first);
  const inB = await world.raw(async (c) => {
    const id = await world.entity(c, 'B', 'member');
    await c.query(`insert into public.members(entity_id, space_id, identity_id, role) values ($1, $2, $3, 'member')`, [id, world.spaces.B, world.identity('ada')]);
    return id;
  });
  const both = async () => [await words('A'), await words('B')];
  expect(await both()).toEqual([['It fills up'], ['It fills up']]);

  // An answer is for the words that were read, and for every Space.
  const { id } = first[0]!;
  expect([await putAway('B', inB, [{ id, version: 2 }]), await putAway('B', inB, [{ id, version: 1 }])]).toEqual([0, 1]);
  await look('high', 'It fills up');
  expect(await both()).toEqual([[], []]);
  await look('urgent', FULL);
  expect(await both()).toEqual([[FULL], [FULL]]);
  expect(await putAway('A', ada)).toBe(1);
  await look('high', 'Less bad');
  expect(await words(), 'who put it away is told of worse, not of better').toEqual([]);
  await look('fine');
  await look('high', 'Again');
  expect(await words()).toEqual(['Again']);

  // Whoever left a Space, or does not run the server any more, has none from then on.
  const change = (sql: string) => world.raw((c) => c.query(sql, [world.identity('ada')]));
  await change(`update public.members set status = 'removed', left_at = now() where identity_id = $1 and space_id = '${world.spaces.B}'`);
  expect(await both()).toEqual([['Again'], []]);
  await change('update public.accounts set is_node_admin = false where identity_id = $1');
  expect(await words()).toEqual([]);
  await change('update public.accounts set is_node_admin = true where identity_id = $1');
  await look();
  expect(await words(), 'the disk is not there any more').toEqual([]);
});

it('is an alert in Observe for as long as it lasts, and unknown where nobody could look', async () => {
  const alerts = () => world.as('ada', 'A', (q) => q.rpc<Record<string, unknown>>('read_telemetry_alerts', [world.spaces.A, '2026-01-01', '2126-01-01', NODE]));
  const seen = [await alerts()];
  for (const level of ['fine', 'high', 'urgent', 'fine']) { await look(level, level === 'fine' ? null : FULL + level); seen.push(await alerts()); }
  const [once, lastAt] = [{ times: 1, open: true, lastAt: expect.any(String) }, expect.any(String)];
  expect(seen.map((all) => all.disk_low)).toEqual([null, { times: 0, open: false, lastAt: null }, once, once, { times: 1, open: false, lastAt }]);
  expect(seen.map((all) => all.copy_failed)).toEqual([null, null, null, null, null]);
});
