/**
 * 491: the launches that a server has taken and not begun, as far as the database hears of them. That a real tm8 carries
 * them out, once: session-hosts.pg.test.ts.
 */
import { randomUUID } from 'node:crypto';

import type { SpawnRequest } from '@tm8/execution';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DbGraphPort } from '../../src/facade/execution-handlers.js';
import { formatToken, hashToken } from '../../src/identity/crypto.js';
import { McpSessionBindings } from '../../src/mcp/session-bindings.js';
import { TelemetryWorld } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const [ONE, TWO, THREE, FOUR, FIVE] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];

describe('a launch that a server has taken', () => {
  let world: TelemetryWorld, port: DbGraphPort, node = 0, mail: { serverId: string; credentialId: string };
  beforeAll(async () => {
    world = await TelemetryWorld.create('kept_launches');
    port = new DbGraphPort(world.db);
    const definition = { name: 'mail', transport: 'http', url: 'https://example.test/mcp', envKeys: [], headerKeys: ['Authorization'], auth: { type: 'api_key', headerName: 'Authorization' }, approved: true, defaultOn: true };
    const { entity } = await world.db.rpc<{ entity: { id: string } }>(world.claims('olu', 'A'), 'create_mcp_server_entity', [world.spaces.A, JSON.stringify(definition), null, randomUUID()]);
    mail = { serverId: entity.id, credentialId: randomUUID() };
    await world.db.rpc(world.claims('mia', 'A'), 'create_mcp_credential', [mail.credentialId, world.spaces.A, mail.serverId, 'Mine', Buffer.alloc(32, 7), Buffer.alloc(12, 3), 'api_key', null, false, 1]);
  });
  afterAll(() => world?.destroy());

  /** A new login for the agent of a session, or for the answer of a chat, both for Mia. */
  async function loginOf(id: string, inChat = false): Promise<{ id: string; token: string }> {
    const login = randomUUID(), secret = randomUUID() + randomUUID();
    await world.raw((c) => c.query(
      `insert into public.auth_sessions(id, account_id, kind, acting_as_team_member_id, work_session_id, runtime_chat_id, runtime_member_id, space_id, token_hash, expires_at)
       select $1, a.id, $2, $3, $4, $5, $6, $7, $8, now() + interval '1 day' from public.accounts a where a.identity_id = $9`,
      [login, inChat ? 'agent_runtime' : 'agent', world.teammates.A, inChat ? null : id, inChat ? id : null, inChat ? world.members['miaA'] : null, world.spaces.A, hashToken(secret), world.identity('mia')]));
    return { id: login, token: formatToken(login, secret) };
  }

  /** One that Mia asked for in Space A, taken by the process ONE of a server of its own. */
  async function taken() {
    const where = `launch:${String(node += 1)}`, id = await world.session('A', { node: where, status: 'spawning', startedAt: null });
    const request: Partial<SpawnRequest> = { spaceId: world.spaces.A, teamMemberId: world.teammates.A, title: 'Do this' };
    await world.db.rpc(world.claims('mia'), 'keep_launch', [id, JSON.stringify(request), JSON.stringify({ identityId: 'somebody else', requestId: 'r' }), ONE, null, null]);
    return { id, request, waits: async (by: string) => (await port.listKeptLaunches(where, by)).map(({ sessionId }) => sessionId), where };
  }
  const takeUp = (id: string, by: string, who: 'mia' | 'bo' = 'mia', workdirPath = '/new') =>
    port.takeUpLaunch(world.claims(who), { sessionId: id, by, workdirPath, baseRef: null });

  it('waits for the next process of that server, as whoever asked for it, and is begun once', async () => {
    const { id, request, waits, where } = await taken();
    expect([await waits(ONE), await waits(TWO), await port.listKeptLaunches('elsewhere', TWO)]).toEqual([[], [id], []]);
    expect(await port.listKeptLaunches(where, TWO)).toEqual([{ sessionId: id, request, checkout: null, auth: { identityId: world.identity('mia'), requestId: 'r' } }]);
    // Nobody else begins it, nor keeps anything for it.
    await expect(takeUp(id, TWO, 'bo')).rejects.toMatchObject({ code: 'not_found' });
    expect(await port.launchBegins(world.claims('bo'), id)).toBe(false);
    await expect(world.db.rpc(world.claims('bo'), 'keep_launch', [id, '{}', '{}', TWO, null, null])).rejects.toMatchObject({ code: 'forbidden' });

    await takeUp(id, TWO);
    await expect(takeUp(id, TWO)).rejects.toMatchObject({ code: 'not_found' });
    expect([await waits(TWO), await waits(THREE)]).toEqual([[], [id]]);
    expect([await port.launchBegins(world.claims('mia'), id), await port.launchBegins(world.claims('mia'), id), await waits(THREE)]).toEqual([true, false, []]);
  });

  it('is at its beginning again when it is taken up, in the folder that it has then', async () => {
    const { id, where } = await taken(), mia = world.claims('mia'), checkout = randomUUID();
    const phase = (bootPhase: string) => port.transition(mia, { sessionId: id, status: 'spawning', bootPhase: bootPhase as 'lane' });
    await phase('lane');
    await phase('briefing');
    await port.recordNativeSessionId(mia, id, randomUUID());
    await world.raw(async (c) => {
      await c.query(`update public.work_sessions set workdir_mode = 'worktree', workdir_path = '/old', base_ref = 'main' where entity_id = $1`, [id]);
      await world.entity(c, 'A', 'worktree', checkout);
      await c.query(`insert into public.worktree_allocations(worktree_entity_id, node_id, state, project_id, path, branch, attempts, lease_session_id, lease_acquired_at)
        values ($1, 'x', 'ready', $1, '/old', 'b', 0, $2, now())`, [checkout, id]);
    });
    const stands = async () => (await world.scratch.query(
      `select boot_phase, credential_binding, native_session_id, workdir_path, base_ref,
              (select count(*)::int from public.worktree_allocations a where a.lease_session_id = ws.entity_id) as checkouts
         from public.work_sessions ws where entity_id = $1`, [id]))[0];
    expect((await port.listKeptLaunches(where, TWO)).map((kept) => kept.checkout)).toEqual(['/old']);

    await takeUp(id, TWO, 'mia', '/old');
    expect(await stands()).toEqual({ boot_phase: 'admitted', credential_binding: 'pending', native_session_id: null, workdir_path: '/old', base_ref: 'main', checkouts: 1 });
    // Or it gets another folder, and holds the first no more.
    await takeUp(id, THREE);
    expect(await stands()).toMatchObject({ workdir_path: '/new', base_ref: 'main', checkouts: 0 });
    // All of a start can be written once more.
    await phase('lane');
    await port.recordNativeSessionId(mia, id, randomUUID());
    await phase('agent');
    expect(await stands()).toMatchObject({ boot_phase: 'agent' });
  });

  it('may wait for longer than a start may take, and is not taken for one that hangs', async () => {
    const { id } = await taken(), hangs = await world.session('A', { status: 'spawning', startedAt: null });
    await world.raw((c) => c.query(
      `update public.work_sessions set credential_binding = 'pending', status_changed_at = now() - interval '1 hour' where entity_id = any($1)`, [[id, hangs]]));
    const swept = async () => (await world.db.rpc<{ reaped: string[] }>(world.claims('ada'), 'credential_binding_sweep', [])).reaped;
    expect(await swept()).toEqual([hangs]);
    // Nor while the next process begins it.
    await takeUp(id, TWO);
    expect(await swept()).toEqual([]);
  });

  it.each(['an agent', 'a chat'])('goes on for the person behind it, with their connectors, when it was %s that asked and is gone by then', async (who) => {
    const { spaces: { A: spaceId }, teammates: { A: teamMemberId } } = world, inChat = who === 'a chat', where = `launch:${who}`, bindings = new McpSessionBindings(world.db);
    const asker = inChat ? await world.chat('A') : await world.session('A'), login = await loginOf(asker, inChat);
    await bindings.bind(world.claims('mia', 'A'), { sessionId: asker, spaceId, teamMemberId, agentToken: login.token });
    const asks = { ...world.claims('mia', 'A', { authKind: inChat ? 'agent_runtime' : 'agent', authSessionId: login.id, actorId: teamMemberId }), mcpSource: { authSessionId: login.id, sessionId: asker } };
    const { sessionId, keptFor } = await port.createWorkSession(asks, {
      spaceId, teamMemberId, parentSessionId: asker, taskIds: [], projectId: null, workdirMode: 'scratch', workdirPath: '/old', baseRef: null, mode: 'worker', model: null,
      agentTool: 'claude-code', title: 'Do this', nodeId: where, confirmUntrusted: false, clientMutationId: null, keep: { request: { spaceId, teamMemberId }, by: ONE },
    });
    await world.raw(async (c) => {
      await c.query('update public.auth_sessions set revoked_at = now() where id = $1', [login.id]);
      await c.query(`update public.work_sessions set status = 'failed', exited_at = now() where entity_id = $1`, [asker]);
    });

    const [kept] = await port.listKeptLaunches(where, TWO), auth = kept!.auth;
    expect(auth).toEqual(keptFor);
    await port.takeUpLaunch(auth, { sessionId, by: TWO, workdirPath: '/new', baseRef: null });
    await port.transition(auth, { sessionId, status: 'spawning', bootPhase: 'lane' });
    const begins = { sessionId, spaceId, teamMemberId, agentToken: (await loginOf(sessionId)).token, kept: true };
    // Mia's own account, of a connector that every agent of this Space has.
    expect(await bindings.bind(auth, begins)).toEqual([{ ...mail, serverKey: 'mail' }]);
    expect(await port.launchBegins(auth, sessionId)).toBe(true);
    // Who is behind it stands beside its request, and goes with it.
    await expect(bindings.bind(auth, begins)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('waits no more when somebody stopped it, when its person has no access any more, and after three tries', async () => {
    const stopped = await taken(), left = await taken(), again = await taken();
    await port.transition(world.claims('mia'), { sessionId: stopped.id, status: 'exited' });
    expect(await stopped.waits(TWO)).toEqual([]);

    for (const by of [TWO, THREE, FOUR]) {
      expect(await again.waits(by)).toEqual([again.id]);
      await takeUp(again.id, by);
    }
    expect(await again.waits(FIVE)).toEqual([]);

    await world.raw((c) => c.query(`update public.members set status = 'removed', left_at = now() where entity_id = $1`, [world.members['miaA']]));
    expect(await left.waits(TWO)).toEqual([]);
  });
});
