import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

/** 464: a terminal and a trusted stdio connector both start a program on the host. */
vi.setConfig({ testTimeout: 120000, hookTimeout: 240000 });
let scratch: W1ScratchDatabase; let db: Db;
const spaceId = randomUUID();
const admin = `gate-admin-${randomUUID()}`, member = `gate-member-${randomUUID()}`, disabled = `gate-disabled-${randomUUID()}`;

const as = <T>(identityId: string, fn: string, args: unknown[], authKind = 'browser') =>
  // Pinned, because the UI always is: K6 must not lock the admin out of these doors.
  db.tx({ identityId, authKind, sessionSpaceId: spaceId, requestId: randomUUID() }, q => q.rpc<T>(fn, args));
const terminal = (who: string, kind?: string) =>
  as<{ entity: { id: string } }>(who, 'start_shell_session', [spaceId, null, 'shell', null, null, false, 50, null, randomUUID()], kind);
const stdio = (name: string, extra: Record<string, unknown> = {}) => ({ name, transport: 'stdio', command: 'npx', args: ['server'],
  envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: true, enabled: true, stdioTrusted: true, ...extra });
const http = (name: string) => ({ name, transport: 'http', url: 'https://example.test/mcp', envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: true });
type Made = { entity: { id: string; version: number } };
const add = (who: string, definition: unknown, kind?: string) =>
  as<Made>(who, 'create_mcp_server_entity', [spaceId, JSON.stringify(definition), null, randomUUID()], kind);
const edit = (who: string, made: Made, definition: unknown, kind?: string) =>
  as<Made>(who, 'update_mcp_server_entity', [made.entity.id, made.entity.version, JSON.stringify(definition), null, randomUUID()], kind);
const refused = (run: Promise<unknown>, message: RegExp) => expect(run).rejects.toThrow(message);

beforeAll(async () => {
  scratch = await createW1ScratchDatabase('operator_gates'); scratch.apply(migrationFiles()); db = createDb(scratch.url, { max: 4 });
  await scratch.transaction(async c => {
    await c.query('set local role tm8_graph_owner');
    for (const [identity, isAdmin, status] of [[admin, true, 'active'], [member, false, 'active'], [disabled, true, 'disabled']] as const) {
      await c.query('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [identity]);
      await c.query(`insert into public.accounts(username,identity_id,status,is_node_admin,password_algorithm,password_hash,disabled_at)
        values($1,$2,$3,$4,'scrypt','x',case when $3='disabled' then now() end)`, [identity.slice(0, 30), identity, status, isAdmin]);
    }
    await c.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$3)', [spaceId, 'Gates', admin]);
    for (const [identity, role] of [[admin, 'member'], [member, 'owner'], [disabled, 'member']] as const) {
      const id = randomUUID();
      await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'member',$1)", [id, spaceId]);
      await c.query('insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,$4,$4)', [id, spaceId, identity, role]);
    }
  });
});
afterAll(async () => { await db?.end(); await scratch?.destroy(); });

it('opens a terminal for a server admin only, in a space session', async () => {
  expect((await terminal(admin)).entity.id).toBeTruthy();
  // Owning the space is not administering the server.
  await refused(terminal(member), /only a server admin can open a terminal/);
  await refused(terminal(disabled), /only a server admin can open a terminal/);
  await refused(terminal(admin, 'agent'), /only a person can open a terminal/);
});

it('adds a trusted command connector for a server admin only; http stays open to members', async () => {
  await add(admin, stdio('admin-tool'));
  await refused(add(member, stdio('member-tool')), /only a server admin can add or change a connector/);
  await refused(add(admin, stdio('agent-tool'), 'agent'), /only a person can add or change a connector/);
  await add(member, http('member-http'));
  await add(member, http('agent-http'), 'agent');
  await add(member, stdio('member-untrusted', { stdioTrusted: false }));
});

it('lets a member switch a trusted connector off, never change what it runs', async () => {
  const made = await add(admin, stdio('shared-tool'));
  for (const change of [{ command: 'bash' }, { args: ['-c', 'id'] }, { envKeys: ['NODE_OPTIONS'], auth: { type: 'api_key', envKey: 'NODE_OPTIONS' } }]) {
    await refused(edit(member, made, stdio('shared-tool', change)), /only a server admin can add or change a connector/);
  }
  await edit(member, made, stdio('shared-tool', { enabled: false }));
  const plain = await add(member, stdio('turned-on', { stdioTrusted: false }));
  await refused(edit(member, plain, stdio('turned-on')), /only a server admin can add or change a connector/);
  const remote = await add(member, http('turned-local'));
  await refused(edit(member, remote, stdio('turned-local')), /only a server admin can add or change a connector/);
});
