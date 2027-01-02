/** 516 against a real Postgres: who may be in a voice room, asked by the voice worker and by nobody else. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

let database: W1ScratchDatabase;
let here: { spaceId: string; memberId: string };
let other: { spaceId: string; memberId: string };
let room: string;

async function space(identityId: string): Promise<{ spaceId: string; memberId: string }> {
  return database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    const ids = (await client.query<{ spaceId: string; memberId: string }>(`select internal.new_id()::text "spaceId", internal.new_id()::text "memberId"`)).rows[0]!;
    await client.query('insert into public.user_profiles(identity_id,display_name) values($1,$1) on conflict do nothing', [identityId]);
    await client.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$2)', [ids.spaceId, identityId]);
    await client.query(`insert into public.entities(id,space_id,kind,parent_id,position,created_by) values($1,$2,'member',null,0,$1)`, [ids.memberId, ids.spaceId]);
    await client.query(`insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,'owner',$3)`, [ids.memberId, ids.spaceId, identityId]);
    return ids;
  });
}

const facts = (id: string, members: string[], claims: Record<string, string>) => database.transaction(async (client) => {
  await client.query('set local role tm8_app');
  for (const [name, value] of Object.entries(claims)) await client.query('select set_config($1,$2,true)', [name, value]);
  return (await client.query<{ facts: { spaceId: string; members: string[] } | null }>('select internal.voice_room_facts($1,$2) as facts', [id, members])).rows[0]!.facts;
});
const WORKER = { 'tm8.background_job': 'voice.rooms' };

beforeAll(async () => {
  database = await createW1ScratchDatabase('voice_rooms');
  database.apply(migrationFiles());
  here = await space('voice-ada');
  other = await space('voice-bo');
  room = await database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    const id = (await client.query<{ id: string }>('select internal.new_id()::text id')).rows[0]!.id;
    await client.query(`insert into public.entities(id,space_id,kind,parent_id,position,created_by) values($1,$2,'voice_channel',null,0,$3)`, [id, here.spaceId, here.memberId]);
    await client.query(`insert into public.voice_channels(entity_id,space_id,name) values($1,$2,'general')`, [id, here.spaceId]);
    return id;
  });
});
afterAll(async () => { await database?.destroy(); });

describe('who may be in a voice room', () => {
  it('names the Space and only its own members, in a Space that the node has no part in', async () => {
    expect(await facts(room, [here.memberId, other.memberId, 'not-an-id'], WORKER)).toEqual({ spaceId: here.spaceId, members: [here.memberId] });
    expect(await facts(room, [], WORKER)).toEqual({ spaceId: here.spaceId, members: [] });
    expect(await facts('not-a-room', [here.memberId], WORKER)).toBeNull();
  });

  it('answers the voice worker alone: no person, no other job, no session of one Space', async () => {
    for (const claims of [{}, { 'tm8.identity_id': 'voice-ada', 'tm8.node_admin': 'true' }, { 'tm8.background_job': 'bridges.runtime' }, { ...WORKER, 'tm8.session_space_id': here.spaceId }]) {
      await expect(facts(room, [here.memberId], claims as Record<string, string>)).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('does not name who has left, and knows no deleted room', async () => {
    const change = (sql: string, params: unknown[]) => database.transaction(async (client) => { await client.query('set local role tm8_graph_owner'); await client.query(sql, params); });
    await change(`update public.members set status='left', left_at=now() where entity_id=$1`, [here.memberId]);
    expect(await facts(room, [here.memberId], WORKER)).toEqual({ spaceId: here.spaceId, members: [] });
    await change('update public.entities set deleted_at=now() where id=$1', [room]);
    expect(await facts(room, [here.memberId], WORKER)).toBeNull();
  });
});
