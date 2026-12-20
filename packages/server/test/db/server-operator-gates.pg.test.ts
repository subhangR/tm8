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

it("465: an admin's tool run is not the admin, and an agent's token ends with its session", async () => {
  const agentSession = randomUUID(), hash = 'a'.repeat(64);
  await scratch.transaction(async c => {
    await c.query('set local role tm8_graph_owner');
    await c.query("select set_config('tm8.work_session_transition','on',true)");
    const { rows: [who] } = await c.query('select m.entity_id member, a.id account from public.members m join public.accounts a on a.identity_id=m.identity_id where m.identity_id=$1', [admin]);
    const mate = randomUUID();
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'team_member',$3)", [mate, spaceId, who.member]);
    await c.query("insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Helper')", [mate, who.member]);
    await c.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'work_session',$3)", [agentSession, spaceId, who.member]);
    await c.query("insert into public.work_sessions(entity_id,title,node_id,workdir_mode,status) values($1,'Agent','n','scratch','running')", [agentSession]);
    await c.query(`insert into public.auth_sessions(account_id,kind,acting_as_team_member_id,work_session_id,token_hash,expires_at,space_id)
      values($1,'agent',$2,$3,$4,now()+interval '7 days',$5)`, [who.account, mate, agentSession, hash, spaceId]);
  });
  const tool = await as<{ entity: { id: string; version: number } }>(member, 'create_tool_entity', [spaceId, { name: 'by-a-member', description: 'x', help: 'x',
    runtime: 'bash', source: 'true', tm8Access: 'write', timeoutSeconds: 900, inputs: [] }, null, randomUUID()]);
  const run = await as<{ entity: { id: string } }>(admin, 'start_tool_session', [spaceId, tool.entity.id, tool.entity.version, {}, false, 'n', '/tmp', 8, null, randomUUID()]);
  const inRun = (fn: string, args: unknown[]) => db.tx({ identityId: admin, authKind: 'cli', sessionSpaceId: spaceId, workSessionId: run.entity.id, requestId: randomUUID() }, q => q.rpc(fn, args));
  await refused(inRun('start_shell_session', [spaceId, null, 'shell', null, null, false, 50, null, randomUUID()]), /not a tool run/);
  await refused(inRun('create_mcp_server_entity', [spaceId, JSON.stringify(stdio('from-a-run')), null, randomUUID()]), /not a tool run/);
  await inRun('create_mcp_server_entity', [spaceId, JSON.stringify(http('http-from-a-run')), null, randomUUID()]);

  const resolves = async () => (await db.tx({}, q => q.rpc<unknown>('resolve_auth_session', [hash]))) !== null;
  const end = (status: string, ago: string | null) => scratch.transaction(async c => {
    await c.query('set local role tm8_graph_owner');
    await c.query("select set_config('tm8.work_session_transition','on',true)");
    await c.query('alter table public.work_sessions disable trigger user');
    await c.query('update public.work_sessions set status=$2, exited_at=now()-$3::interval where entity_id=$1', [agentSession, status, ago]);
    await c.query('alter table public.work_sessions enable trigger user');
  });
  expect(await resolves()).toBe(true);
  await end('exited', '1 minute'); expect(await resolves(), 'its last calls still work').toBe(true);
  for (const status of ['exited', 'failed']) { await end(status, '11 minutes'); expect(await resolves(), status).toBe(false); }
  await end('running', null); expect(await resolves(), 'a resumed session works again').toBe(true);
});
