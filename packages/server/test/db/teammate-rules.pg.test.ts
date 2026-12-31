/**
 * A TEAMMATE'S RULES (513) against a real PostgreSQL, through the same doors the
 * CLI, the MCP tools and the app use, as `tm8_app` under the caller's claims.
 *
 * What must hold:
 *   · no rule, or `self`: an agent changes the working set as it always could;
 *   · `ask`: an agent's memory waits as a suggestion no launch reads, its owner
 *     is told once, and only a person's keep puts it in the working set;
 *   · `owner`: an agent is refused, with the reason;
 *   · neither rule is escaped by taking a memory away, rewording, replacing or
 *     deleting it, or by an agent rewriting its own rule;
 *   · a person is never asked.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/index.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const OWNER = 'rules-owner';
let database: W1ScratchDatabase;
let db: Db;
let space: string;
let member: string;
let mate: string;
let held: string;
let session: string;

const person = (): DbClaims => ({ identityId: OWNER, authKind: 'browser', requestId: randomUUID() });
const agent = (): DbClaims => ({ identityId: OWNER, authKind: 'agent', actorId: mate, sessionSpaceId: space, requestId: randomUUID() });
/** A tool run borrows its launcher's own sign-in; the session it runs in gives it away. */
const toolRun = (): DbClaims => ({ ...person(), actorId: mate, workSessionId: session });

type Row = Record<string, unknown>;
const admin = <R extends Row>(sql: string, params: unknown[] = []): Promise<R[]> => database.transaction(async (c) => {
  await c.query('set local role tm8_graph_owner');
  return (await c.query(sql, params)).rows as R[];
});
const newId = async () => (await admin<{ id: string }>('select internal.new_id()::text id'))[0]!.id;
async function entity(kind: string): Promise<string> {
  const id = await newId();
  await admin('insert into public.entities(id, space_id, kind, position, created_by) values ($1, $2, $3, 0, $4)', [id, space, kind, member]);
  return id;
}
async function teammate(name: string): Promise<string> {
  const id = await entity('team_member');
  await admin(`insert into public.team_members(entity_id, owner_member_id, name, role, identity) values ($1, $2, $3, '', 'persona')`, [id, member, name]);
  return id;
}
const memoryAs = async (claims: DbClaims, statement: string): Promise<string> => {
  const made = await db.rpc<{ entity: { id: string } }>(claims, 'create_memory', [space, statement, 'seen in review', 'this space', 'elsewhere']);
  return made.entity.id;
};
const link = (claims: DbClaims, src: string, dst: string, type = 'remembers', props: Row = {}) =>
  db.rpc<{ edge: { id: string } | null }>(claims, 'write_edge', [src, dst, type, JSON.stringify(props)]);
const edges = async (src = mate): Promise<{ id: string; dst: string; type: string }[]> =>
  admin(`select id::text, dst_id::text dst, type from public.edges where src_id = $1 and type in ('remembers', 'may_remember') order by type, dst_id`, [src]);
const pairs = async () => (await edges()).map((e) => `${e.type}:${e.dst}`).sort();
const waiting = () => admin<{ status: string; assignee: string; reason: string }>(
  `select status, assignee_id::text assignee, reason from public.attention_requests
    where entity_id = $1 and signal_key = 'memory_suggested:' || $1::text and status in ('open', 'acknowledged')`, [mate]);
const setRules = async (claims: DbClaims, capabilities: Row) => {
  const [{ version }] = await admin<{ version: number }>('select version from public.entities where id = $1', [mate]) as [{ version: number }];
  return db.rpc(claims, 'update_team_member', [mate, version, null, null, null, null, null, null, null, null, JSON.stringify(capabilities)]);
};
const rule = (value: string) => setRules(person(), { memory: { rule: value } });
const code = async (work: Promise<unknown>): Promise<string> => {
  try { await work; } catch (error) {
    const e = error as { code?: string; message: string };
    return `${e.code}: ${e.message}`;
  }
  return 'allowed';
};

beforeAll(async () => {
  database = await createW1ScratchDatabase('teammate_rules');
  database.apply(migrationFiles());
  db = createDb(database.url);
  await admin(`insert into public.user_profiles(identity_id, display_name) values ($1, 'Owner')`, [OWNER]);
  space = await newId();
  member = await newId();
  await database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    await c.query(`insert into public.spaces(id, name, created_by_identity) values ($1, 'Rules', $2)`, [space, OWNER]);
    await c.query(`insert into public.entities(id, space_id, kind, position, created_by) values ($1, $2, 'member', 0, $1)`, [member, space]);
    await c.query(`insert into public.members(entity_id, space_id, identity_id, role, display_name) values ($1, $2, $3, 'owner', 'Owner')`, [member, space, OWNER]);
  });
  session = await entity('work_session');
  await admin(`insert into public.work_sessions(entity_id, title, status) values ($1, 'Build', 'running')`, [session]);
});
afterAll(async () => { await db?.end(); await database?.destroy(); });

beforeEach(async () => {
  mate = await teammate('Draco');
  held = await memoryAs(person(), 'Screens are judged on a phone first');
  await link(person(), mate, held);
});

describe('on its own', () => {
  it.each([['unset', null], ['self', 'self']])('%s: an agent remembers and forgets for the teammate', async (_name, value) => {
    if (value) await rule(value);
    const learned = await memoryAs(agent(), 'The build needs the contract first');
    await link(agent(), mate, learned);
    expect(await pairs()).toEqual([`remembers:${held}`, `remembers:${learned}`].sort());
    await db.rpc(agent(), 'delete_edge', [(await edges()).find((e) => e.dst === held)!.id]);
    expect(await pairs()).toEqual([`remembers:${learned}`]);
    expect(await waiting()).toEqual([]);
  });
});

describe('ask me', () => {
  beforeEach(() => rule('ask'));

  it.each([['a session', agent], ['a tool run', toolRun]])('%s: what it learns waits, and its owner is told once', async (_name, who) => {
    const one = await memoryAs(who(), 'The build needs the contract first');
    const two = await memoryAs(who(), 'Wide tables scroll in their own box');
    await link(who(), mate, one);
    await link(who(), mate, two);
    expect(await pairs()).toEqual([`remembers:${held}`, `may_remember:${one}`, `may_remember:${two}`].sort());
    const said = await admin(`select summary ->> 'type' as type from public.activity where entity_id = $1 and verb = 'linked' order by created_at, id`, [mate]);
    expect(said.map((row) => row.type)).toEqual(['remembers', 'may_remember', 'may_remember']);
    expect(await waiting()).toEqual([{ status: 'open', assignee: member, reason: 'Draco has a memory to keep or drop' }]);
  });

  it('a person keeps one and drops the other; the notice goes with the last', async () => {
    const keep = await memoryAs(agent(), 'Keep this');
    const drop = await memoryAs(agent(), 'Drop this');
    await link(agent(), mate, keep);
    await link(agent(), mate, drop);
    await link(person(), mate, keep);
    expect(await pairs()).toEqual([`remembers:${held}`, `remembers:${keep}`, `may_remember:${drop}`].sort());
    expect(await waiting()).toHaveLength(1);
    await db.rpc(person(), 'delete_edge', [(await edges()).find((e) => e.dst === drop)!.id]);
    expect(await pairs()).toEqual([`remembers:${held}`, `remembers:${keep}`].sort());
    expect(await waiting()).toEqual([]);
  });

  it('an agent cannot keep its own suggestion, and suggesting what is known changes nothing', async () => {
    const learned = await memoryAs(agent(), 'Mine to keep?');
    await link(agent(), mate, learned);
    await link(agent(), mate, learned);
    await link(agent(), mate, held);
    expect(await pairs()).toEqual([`remembers:${held}`, `may_remember:${learned}`].sort());
  });

  it('an agent may take a suggestion back', async () => {
    const learned = await memoryAs(agent(), 'Never mind');
    await link(agent(), mate, learned);
    await db.rpc(agent(), 'delete_edge', [(await edges()).find((e) => e.dst === learned)!.id]);
    expect(await pairs()).toEqual([`remembers:${held}`]);
    expect(await waiting()).toEqual([]);
  });
});

describe('only me', () => {
  it('refuses an agent and says why', async () => {
    await rule('owner');
    const learned = await memoryAs(agent(), 'Let me in');
    const refused = await code(link(agent(), mate, learned));
    expect(refused).toContain('only a person changes what Draco remembers');
    expect(await code(link(agent(), mate, learned, 'may_remember'))).toContain('only a person');
    expect(await pairs()).toEqual([`remembers:${held}`]);
    await link(person(), mate, learned);
    expect(await pairs()).toContain(`remembers:${learned}`);
  });
});

describe.each(['ask', 'owner'])('%s: no way round', (value) => {
  beforeEach(() => rule(value));

  it('an agent cannot take away, reword, replace or delete what is remembered', async () => {
    const [{ version }] = await admin<{ version: number }>('select version from public.entities where id = $1', [held]) as [{ version: number }];
    expect(await code(db.rpc(agent(), 'delete_edge', [(await edges())[0]!.id]))).toContain('only a person');
    expect(await code(db.rpc(agent(), 'update_memory', [held, version, null, 'Something else']))).toContain('only a person');
    expect(await code(db.rpc(agent(), 'delete_entity', [held]))).toContain('only a person');
    const other = await memoryAs(agent(), 'Something else');
    expect(await code(link(agent(), other, held, 'supersedes', { reason: 'newer' }))).toContain('only a person');
    expect(await pairs()).toEqual([`remembers:${held}`]);
  });

  it('a person can do all of it', async () => {
    const other = await memoryAs(person(), 'Newer');
    expect(await code(link(person(), other, held, 'supersedes', { reason: 'newer' }))).toBe('allowed');
    expect(await code(db.rpc(person(), 'delete_edge', [(await edges())[0]!.id]))).toBe('allowed');
  });

  it('a memory nobody guarded holds is free', async () => {
    const other = await memoryAs(agent(), 'Loose');
    const newer = await memoryAs(agent(), 'Looser');
    expect(await code(link(agent(), newer, other, 'supersedes', { reason: 'newer' }))).toBe('allowed');
  });
});

describe('the rules themselves', () => {
  it('an agent cannot change them, and can still change the rest', async () => {
    await setRules(person(), { memory: { rule: 'owner' }, launch: { toolsOff: ['web'] } });
    expect(await code(setRules(agent(), {}))).toContain("only a person changes a teammate's rules");
    expect(await code(setRules(agent(), { memory: { rule: 'owner' }, launch: { toolsOff: [] } }))).toContain('only a person');
    expect(await code(setRules(agent(), { memory: { rule: 'owner' }, launch: { toolsOff: ['web'], readHints: true } }))).toBe('allowed');
  });

  it('refuses words it does not know', async () => {
    expect(await code(setRules(person(), { memory: { rule: 'sometimes' } }))).toContain('self, ask or owner');
    expect(await code(setRules(person(), { launch: { toolsOff: ['shell'] } }))).toContain('edit, web and helpers');
    expect(await code(setRules(person(), { launch: { toolsOff: 'web' } }))).toContain('edit, web and helpers');
  });
});
