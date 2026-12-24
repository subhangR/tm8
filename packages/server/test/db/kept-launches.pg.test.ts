/**
 * 491: the launches that a server has taken and not begun, as far as the database hears of them. That a real tm8 carries
 * them out, once: session-hosts.pg.test.ts.
 */
import { randomUUID } from 'node:crypto';

import type { SpawnRequest } from '@tm8/execution';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DbGraphPort } from '../../src/facade/execution-handlers.js';
import { TelemetryWorld } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const [ONE, TWO, THREE, FOUR, FIVE] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];

describe('a launch that a server has taken', () => {
  let world: TelemetryWorld, port: DbGraphPort, node = 0;
  beforeAll(async () => {
    world = await TelemetryWorld.create('kept_launches');
    port = new DbGraphPort(world.db);
  });
  afterAll(() => world?.destroy());

  /** One that Mia asked for in Space A, taken by the process ONE of a server of its own. */
  async function taken() {
    const where = `launch:${String(node += 1)}`, id = await world.session('A', { node: where, status: 'spawning', startedAt: null });
    const request: Partial<SpawnRequest> = { spaceId: world.spaces.A, teamMemberId: world.teammates.A, title: 'Do this' };
    await world.db.rpc(world.claims('mia'), 'keep_launch', [id, JSON.stringify(request), JSON.stringify({ identityId: 'somebody else', requestId: 'r' }), ONE]);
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
    await expect(world.db.rpc(world.claims('bo'), 'keep_launch', [id, '{}', '{}', TWO])).rejects.toMatchObject({ code: 'forbidden' });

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

  it('is begun also when a chat asked for it, whose answer has ended with the last server', async () => {
    const chat = await world.chat('A'), login = randomUUID(), where = 'launch:chat', { spaces: { A: spaceId }, teammates: { A: teamMemberId } } = world;
    await world.raw((c) => c.query(
      `insert into public.auth_sessions(id, account_id, kind, acting_as_team_member_id, runtime_chat_id, runtime_member_id, space_id, token_hash, expires_at)
       select $1::uuid, a.id, 'agent_runtime', $2, $3, $4, $5, md5($1::uuid::text) || md5('x'), now() + interval '1 day' from public.accounts a where a.identity_id = $6`,
      [login, teamMemberId, chat, world.members['miaA'], spaceId, world.identity('mia')]));
    const asks = { ...world.claims('mia', 'A', { authKind: 'agent_runtime', authSessionId: login, actorId: teamMemberId }), mcpSource: { authSessionId: login, sessionId: chat } };
    const { sessionId } = await port.createWorkSession(asks, {
      spaceId, teamMemberId, parentSessionId: chat, taskIds: [], projectId: null, workdirMode: 'scratch', workdirPath: '/old', baseRef: null, mode: 'worker', model: null,
      agentTool: 'claude-code', title: 'Do this', nodeId: where, confirmUntrusted: false, clientMutationId: null, keep: { request: { spaceId, teamMemberId }, by: ONE },
    });
    await world.raw((c) => c.query('update public.auth_sessions set revoked_at = now() where id = $1', [login]));

    const [kept] = await port.listKeptLaunches(where, TWO);
    await port.takeUpLaunch(kept!.auth, { sessionId, by: TWO, workdirPath: '/new', baseRef: null });
    await port.transition(kept!.auth, { sessionId, status: 'spawning', bootPhase: 'lane' });
    expect(await port.launchBegins(kept!.auth, sessionId)).toBe(true);
    // Its agent works for the same person and as the same teammate. What only the answer itself could do is over.
    expect(kept!.auth).toEqual({ identityId: world.identity('mia'), actorId: teamMemberId, sessionSpaceId: spaceId, authKind: 'agent', nodeAdmin: false, requestId: 'telemetry' });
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
