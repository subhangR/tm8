/**
 * 176 — A CHAT IS THE PARENT OF WHAT IT SPAWNS, AND THE MANIFEST SAYS SO.
 *
 * Two facts meet in `execution.spawn` and neither is expressible by the client:
 *
 *   1. `parentSessionId` may come from the CALLER'S OWN CREDENTIAL. A chat
 *      runtime dispatching through `tm8_delegate` holds an `agent_runtime`
 *      bearer whose row records `runtime_chat_id`; before 176 there was no id
 *      to name and every worker a chat spawned was born an orphan. That
 *      derivation landed in Wave 1 with no test of its own — this file is it,
 *      and it asserts on the argument that reaches `public.execution_spawn`,
 *      because that positional is what the graph actually persists.
 *
 *   2. WHAT that parent is. `loadSpawnContext` resolves the parent's kind in
 *      the same transaction as the persona, so the manifest's coordinator block
 *      can tell a worker whether its return address is a work session or a
 *      chat. Read from `public.entities` under the caller's RLS and never from
 *      the request: a client-supplied kind would be a claim about someone
 *      else's row.
 *
 * The fake `Db` answers by SQL SHAPE rather than by call order, so a query
 * added to the loader cannot silently take another one's answer.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Db, DbClaims, Querier } from '../src/db/types.js';
import { DbGraphPort, registerExecutionHandlers } from '../src/facade/execution-handlers.js';
import { HandlerRegistry } from '../src/facade/registry.js';
import { CollabError, type OperationName } from '@tm8/contract';
import type { RequestContext, RequestIdentity } from '../src/http/types.js';
import { trackBoots } from './admitted-spawn.js';

const SPACE = '11111111-1111-4111-8111-111111111111';
const TEAMMATE = '22222222-2222-4222-8222-222222222222';
const SESSION = '44444444-4444-4444-8444-444444444444';
const PARENT_SESSION = '55555555-5555-4555-8555-555555555555';
const CHAT = '66666666-6666-4666-8666-666666666666';
const AUTH_SESSION = '77777777-7777-4777-8777-777777777777';

/** The positional `execution_spawn` takes the parent on — 007's declared order. */
const PARENT_ARG_INDEX = 16;

class SpawnDb implements Db {
  readonly rpcCalls: Array<{ fn: string; args: readonly unknown[] }> = [];
  /** Every `public.entities` kind lookup the loader made, in order. */
  readonly kindLookups: unknown[][] = [];

  constructor(private readonly parentKind: string | null = 'work_session') {}

  async tx<T>(claims: DbClaims, run: (q: Querier) => Promise<T>): Promise<T> {
    const q: Querier = {
      query: async <R>(sql: string, args: readonly unknown[] = []): Promise<R[]> => {
        // Visible teammate, with no equipped connectors in this parentage fixture.
        if (sql.includes('internal.is_space_member($2::uuid)') && sql.includes('as allowed')) {
          return [{ allowed: (args[0] === TEAMMATE || args[0] === SESSION) && args[1] === SPACE }] as R[];
        }
        if (sql.includes('from public.team_members')) {
          return [{
            entity_id: TEAMMATE, name: 'Draco', role: 'PTY engineer',
            identity: 'terminal seam', memories: [], model: 'opus',
            agent_tool: 'claude-code', mode: 'worker', permission_mode: null,
            avatar: null, capabilities: {}, command_permissions: {},
          }] as R[];
        }
        // The parent-kind read: `public.entities` with no other table joined.
        if (sql.includes('from public.entities e') && sql.includes('select e.kind')) {
          this.kindLookups.push([...args]);
          return (this.parentKind === null ? [] : [{ kind: this.parentKind }]) as R[];
        }
        return [];
      },
      rpc: async <T2>(fn: string, rpcArgs: readonly unknown[] = []): Promise<T2> =>
        this.rpc<T2>(claims, fn, rpcArgs),
    };
    return run(q);
  }

  async rpc<T>(_claims: DbClaims, fn: string, args: readonly unknown[] = []): Promise<T> {
    this.rpcCalls.push({ fn, args });
    if (fn === 'public.execution_spawn') {
      return { entity: { id: SESSION }, patches: [], __tm8_replayed: false } as T;
    }
    if (fn === 'internal.w2_resolve_interaction_profile_for_launch') {
      return {
        profileId: null, profileVersion: null, templateKey: 'tm8.chat.core',
        templateVersion: 1, resolvedHash: 'core-hash', source: 'core_default',
        snapshot: { profile: { source: 'core_default' } },
      } as T;
    }
    // 256 (W7p): the spawn port re-resolves the minted token to read its
    // via_link stamp. The real mint always resolves; no link here.
    if (fn === 'resolve_auth_session') return { sessionId: AUTH_SESSION, identityId: 'owner-identity', kind: 'agent', spaceId: SPACE, workSessionId: SESSION, viaLinkId: null } as T;
    if (fn === 'public.issue_work_session_agent_session') return { id: AUTH_SESSION } as T;
    if (fn === 'internal.w2_record_interaction_profile_pin') {
      return {
        workSessionId: SESSION, pinRevision: 1, profileId: null, profileVersion: null,
        templateKey: 'tm8.chat.core', templateVersion: 1, resolvedHash: 'core-hash',
        source: 'core_default', createdAt: '2026-09-03T00:00:00.000Z',
      } as T;
    }
    if (fn === 'read_account_git_credential') return null as T;
    // As 206's read_space_credential_for_spawn answers a space with no default:
    // P0002, which the Db maps to a CollabError carrying the reason.
    if (fn === 'read_space_credential_for_spawn') {
      throw new CollabError('not_found', 'this space has no default credential', { details: { reason: 'no_default' } });
    }
    return {} as T;
  }

  async query<R>(): Promise<R[]> { return []; }
  async end(): Promise<void> {}
}

/**
 * A `claude` on PATH that never runs. The spawn gate resolves the agent binary
 * before it builds a command; without one the launch dies at `agent CLI
 * 'claude-code' was not found` and never reaches the assertions.
 */
async function stubClaudeOnPath(): Promise<string> {
  const binDir = await mkdtemp(join(tmpdir(), 'tm8-chatparent-bin-'));
  await writeFile(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  vi.stubEnv('PATH', `${binDir}:${process.env['PATH'] ?? ''}`);
  return binDir;
}

function spawnCtx(identity: RequestIdentity, body: Record<string, unknown>): RequestContext {
  return {
    op: {} as never,
    opName: 'execution.spawn' as OperationName,
    params: {},
    query: new URLSearchParams(),
    body,
    requestId: 'req-chat-parent',
    identity,
    headers: {},
    method: 'POST',
    path: '/v2/execution/spawn',
  };
}

describe('execution.spawn — the parent a chat runtime cannot name (176)', () => {
  let dataDir: string | undefined;
  let binDir: string | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
    if (binDir) await rm(binDir, { recursive: true, force: true });
    dataDir = undefined;
    binDir = undefined;
  });

  /**
   * `parentKind` is a parameter because the guard below is BLIND to it, and a
   * property you cannot vary is a property you have not tested. It defaults to
   * 'chat' so every pre-existing case behaves exactly as before.
   */
  async function runSpawn(
    identity: RequestIdentity,
    body: Record<string, unknown> = {},
    parentKind: string | null = 'chat',
  ) {
    binDir = await stubClaudeOnPath();
    dataDir = await mkdtemp(join(tmpdir(), 'tm8-chatparent-data-'));
    const db = new SpawnDb(parentKind);
    const registry = new HandlerRegistry();
    const runtime = registerExecutionHandlers(registry, {
      db,
      pty: {
        beginPromptHandoff: vi.fn(),
        spawnIfAbsent: vi.fn(() => ({ reused: false })),
        waitForBootSettlement: vi.fn(async () => null),
        liveSessionIds: () => [],
      } as never,
      dataDir,
      config: { host: '127.0.0.1', port: 4616 } as never,
      owner: async () => ({
        identityId: 'owner-identity', accountId: 'owner-account', username: 'owner',
        isNodeAdmin: true, isOwner: true,
      }),
    });
    // The handler answers at admission (404); the boot runs on behind it and
    // is waited for before the test's directories are removed.
    const settled = trackBoots(runtime.spawnService);
    const handler = registry.get('execution.spawn' as OperationName);
    expect(handler).toBeDefined();
    // The RESPONSE is rendered by re-reading the new work_session through the
    // ordinary entity path, which this fake Db does not serve — it exists to
    // record RPC arguments, not to be a database. The spawn itself has already
    // happened by then, so the recorded `execution_spawn` call is the subject
    // either way; a refusal BEFORE the RPC (the root-spawn case below) is a
    // different outcome and stays visible because no call is recorded.
    try {
      await handler?.(spawnCtx(identity, {
        spaceId: SPACE,
        teamMemberId: TEAMMATE,
        mode: 'coordinated-worker',
        model: 'opus',
        agentTool: 'claude-code',
        accessMode: 'acceptEdits',
        ...body,
      }));
    } catch (error) {
      if (!(error instanceof Error) || !/no such entity/.test(error.message)) throw error;
    } finally {
      await settled();
    }
    return db;
  }

  it('parents the worker on the calling chat when the request names no parent', async () => {
    const db = await runSpawn({
      kind: 'bearer',
      identityId: 'chat-identity',
      authKind: 'agent_runtime',
      runtimeChatId: CHAT,
    });

    const spawn = db.rpcCalls.find(({ fn }) => fn === 'public.execution_spawn');
    expect(spawn?.args[PARENT_ARG_INDEX]).toBe(CHAT);
  });

  /**
   * B10 — A CHAT RUNTIME MAY NAME ITS OWN CHAT AND NOTHING ELSE.
   *
   * This case asserted the opposite until #578, and the sentence it inherited
   * from 176 is worth quoting, because it is still true of the caller it was
   * written about: "an EXPLICIT parentSessionId still wins — a HUMAN driving
   * execution.spawn through a chat's credential may legitimately parent the
   * worker elsewhere, and silently overriding a stated parent would make the
   * argument a lie."
   *
   * No human ever drives an `agent_runtime` credential. It lives in the chat's
   * MCP server process and is handed to the model; a person driving spawn
   * arrives as `browser` or `cli`, and those are untouched — `resolveSpawnParentId`
   * returns their explicit parent verbatim, which `chat/scope.test.ts` pins for
   * all three non-runtime principals. The sentence outlived its reason.
   *
   * The substantive half: a worker's parent IS its `<coordination>` return
   * address, the block this file exists to get right. A chat naming a parent it
   * does not own sends its worker's result somewhere the chat cannot read it —
   * the failure the coordinator prompt names outright ("never the worker's own
   * id, which sends the result where you will never read it").
   */
  it('refuses an explicit parent that is not the chat this credential runs', async () => {
    // The harness answers the parent-kind read with 'chat', so this id IS a
    // rival chat here — the case B10 is about, not a peripheral one.
    await expect(runSpawn(
      { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime', runtimeChatId: CHAT },
      { parentSessionId: PARENT_SESSION },
    )).rejects.toThrow(/may only name the chat this runtime credential runs/);
  });

  it('refuses it whatever the parent turns out to BE — the guard never asks', async () => {
    // BLIND TO KIND, demonstrated rather than asserted in prose. Reading the
    // entity and relenting for a work session would hand a leaked per-chat
    // token the power B10 warns about — hanging a worker, and therefore its
    // return address, off any session tree in the Space. It would also make the
    // guard depend on a read whose failure mode `loadSpawnContext` deliberately
    // makes LENIENT (an unresolvable kind folds to work_session), and a guard
    // must not inherit a lenient default.
    for (const kind of ['work_session', 'channel', null]) {
      await expect(runSpawn(
        { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime', runtimeChatId: CHAT },
        { parentSessionId: PARENT_SESSION },
        kind,
      ), `parent kind ${String(kind)}`).rejects.toThrow(/may only name the chat/);
    }
  });

  it('lets a chat runtime name its OWN chat, so the field is not a trap', async () => {
    // Passing the ambient value explicitly must behave identically to omitting
    // it, or the guard would punish a caller for being explicit about the very
    // thing the server was going to do anyway.
    const db = await runSpawn(
      { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime', runtimeChatId: CHAT },
      { parentSessionId: CHAT },
    );

    const spawn = db.rpcCalls.find(({ fn }) => fn === 'public.execution_spawn');
    expect(spawn?.args[PARENT_ARG_INDEX]).toBe(CHAT);
  });

  it('derives story inheritance provenance only from the bearer session', async () => {
    const db = await runSpawn(
      { kind: 'bearer', identityId: 'owner-identity', workSessionId: PARENT_SESSION },
      { storyId: CHAT, sourceWorkSessionId: SESSION },
      'work_session',
    );
    const spawn = db.rpcCalls.find(({ fn }) => fn === 'public.execution_spawn');
    expect(spawn?.args[PARENT_ARG_INDEX]).toBe(PARENT_SESSION);
    expect(spawn?.args[18]).toBe(CHAT);
    expect(spawn?.args[19]).toBe(PARENT_SESSION);
  });

  it('does not treat a human request body as authenticated session provenance', async () => {
    const db = await runSpawn(
      { kind: 'auto-owner', identityId: 'owner-identity' },
      { parentSessionId: PARENT_SESSION, sourceWorkSessionId: PARENT_SESSION },
      'work_session',
    );
    const spawn = db.rpcCalls.find(({ fn }) => fn === 'public.execution_spawn');
    expect(spawn?.args[PARENT_ARG_INDEX]).toBe(PARENT_SESSION);
    expect(spawn?.args[19]).toBeNull();
  });

  it.each([{ taskIds: [] }, { newTask: { title: 'Work' } }, { forceNewTask: false }])(
    'refuses explicit story/task conflicts before launch: %j', async conflict => {
      await expect(runSpawn({ kind: 'auto-owner', identityId: 'owner-identity' }, {
        storyId: CHAT, ...conflict,
      })).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'story_spawn_conflict' } });
    },
  );

  it('parents nothing for a non-bearer caller, which has no runtime chat at all', async () => {
    // `coordinated-worker` needs a return address, so a root spawn from the
    // owner UI is refused rather than launched parentless — the refusal IS the
    // evidence that no ambient parent was invented, and it happens BEFORE any
    // row is created, so nothing was recorded.
    await expect(runSpawn({ kind: 'auto-owner', identityId: 'owner-identity' }))
      .rejects.toThrow(/parentSessionId/);
  });

  /**
   * 321 (Craft doc §4) — WHO BINDS A SESSION ABOUT A CRAFT AT SPAWN. An about
   * edge written in the spawn transaction lets the session's agent command the
   * caller's craft workspace, so the handler names who may write one: a person
   * (`aboutEntityId`), or a chat runtime for its own sessions, whose chat comes
   * from the verified auth row and never from the body.
   */
  const ABOUT = '88888888-8888-4888-8888-888888888888';
  const aboutCall = (db: SpawnDb) => db.rpcCalls.find(({ fn }) => fn === 'public.work_session_about');

  it.each([
    ['a worker agent token', { kind: 'bearer', identityId: 'owner-identity', authKind: 'agent', workSessionId: PARENT_SESSION }],
    ['a runtime token whose row names no chat', { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime' }],
  ] as const)('refuses aboutEntityId from %s, before anything is spawned', async (_label, identity) => {
    let db: SpawnDb | undefined;
    await expect((async () => { db = await runSpawn(identity as RequestIdentity, { aboutEntityId: ABOUT, parentSessionId: PARENT_SESSION }, 'work_session'); })())
      .rejects.toMatchObject({ code: 'forbidden', details: { reason: 'about_not_allowed' } });
    expect(db).toBeUndefined();
  });

  /** An agent's bearer carries its launcher's identity; it must not hand itself, or a child, their mailbox. */
  it.each([
    ['a worker agent token', { kind: 'bearer', identityId: 'owner-identity', authKind: 'agent', workSessionId: PARENT_SESSION }],
    ['a chat', { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime' }],
  ] as const)('refuses claudeConnectors from %s', async (_label, identity) => {
    await expect(runSpawn(identity as RequestIdentity, {
      claudeConnectors: [{ name: 'claude.ai Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1' }], parentSessionId: PARENT_SESSION,
    }, 'work_session')).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'claude_connectors_not_allowed' } });
  });

  it('refuses a pattern in place of an address, from a person too', async () => {
    await expect(runSpawn({ kind: 'bearer', identityId: 'owner-identity', authKind: 'cli' }, {
      claudeConnectors: [{ name: 'claude.ai Gmail', url: 'https://*' }], parentSessionId: PARENT_SESSION,
    }, 'work_session')).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'claude_connectors_invalid' } });
  });

  it('binds a person\'s aboutEntityId in the spawn transaction, with no chat', async () => {
    const db = await runSpawn(
      { kind: 'bearer', identityId: 'owner-identity', authKind: 'cli' },
      { aboutEntityId: ABOUT, parentSessionId: PARENT_SESSION },
      'work_session',
    );
    expect(aboutCall(db)?.args).toEqual([SESSION, ABOUT, null]);
  });

  it('takes a chat runtime\'s chat from its auth row, not from the body', async () => {
    const db = await runSpawn(
      { kind: 'bearer', identityId: 'chat-identity', authKind: 'agent_runtime', runtimeChatId: CHAT },
      { aboutFromChatId: PARENT_SESSION },
    );
    expect(aboutCall(db)?.args).toEqual([SESSION, null, CHAT]);
  });

  it('binds nothing for a worker token that names no about', async () => {
    const db = await runSpawn(
      { kind: 'bearer', identityId: 'owner-identity', authKind: 'agent', workSessionId: PARENT_SESSION },
      {},
      'work_session',
    );
    expect(db.rpcCalls.some(({ fn }) => fn === 'public.execution_spawn')).toBe(true);
    expect(aboutCall(db)).toBeUndefined();
  });
});

describe('loadSpawnContext resolves what the parent IS (176)', () => {
  const auth = { identityId: 'identity-1' };
  const input = { spaceId: SPACE, teamMemberId: TEAMMATE };

  it('reads the parent kind from the graph, scoped to the space, under the caller claims', async () => {
    const db = new SpawnDb('chat');
    const context = await new DbGraphPort(db).loadSpawnContext(auth, {
      ...input,
      parentSessionId: CHAT,
    });

    expect(context.parentKind).toBe('chat');
    expect(db.kindLookups).toEqual([[CHAT, SPACE]]);
  });

  it('names a work_session parent as such', async () => {
    const db = new SpawnDb('work_session');
    const context = await new DbGraphPort(db).loadSpawnContext(auth, {
      ...input,
      parentSessionId: PARENT_SESSION,
    });
    expect(context.parentKind).toBe('work_session');
  });

  it('costs no query at all for a root spawn', async () => {
    const db = new SpawnDb('chat');
    const context = await new DbGraphPort(db).loadSpawnContext(auth, input);

    expect(context.parentKind).toBeNull();
    expect(db.kindLookups).toEqual([]);
  });

  it('answers null — never a guess — for a parent RLS hides or a kind it does not know', async () => {
    for (const stored of [null, 'channel']) {
      const db = new SpawnDb(stored);
      const context = await new DbGraphPort(db).loadSpawnContext(auth, {
        ...input,
        parentSessionId: CHAT,
      });
      expect(context.parentKind).toBeNull();
    }
  });
});

/**
 * Bridges D22 (399, B1b-3): a session launched for a bridge gets its
 * bridgeOrigins launch context and provenance edges in the SPAWN'S OWN
 * transaction (the 321 about-edge pattern), so its worker can never create
 * anything before them.
 */
describe('createWorkSession writes bridge origins in the spawn transaction (399)', () => {
  class TxSpawnDb extends SpawnDb {
    readonly inTx: Array<{ fn: string; inTx: boolean }> = [];
    private depth = 0;
    override async tx<T>(claims: DbClaims, run: (q: Querier) => Promise<T>): Promise<T> {
      this.depth += 1;
      try { return await super.tx(claims, run); } finally { this.depth -= 1; }
    }
    override async rpc<T>(claims: DbClaims, fn: string, args: readonly unknown[] = []): Promise<T> {
      this.inTx.push({ fn, inTx: this.depth > 0 });
      return super.rpc<T>(claims, fn, args);
    }
  }
  const input = {
    spaceId: SPACE, teamMemberId: TEAMMATE, parentSessionId: null, taskIds: [], projectId: null,
    workdirMode: 'scratch' as const, workdirPath: '/tmp/x', baseRef: null, mode: 'worker' as never, model: null,
    agentTool: null, title: null, nodeId: null, confirmUntrusted: false, clientMutationId: null,
  };
  const origin = {
    bridgeId: '99999999-9999-4999-8999-999999999999', messageId: '77777777-7777-4777-8777-777777777777',
    providerMessageId: 'wamid.1', sender: { participant: 'Rahul' }, command: '/work',
  };

  it('calls bridge_launch_origins after execution_spawn, both inside one tx', async () => {
    const db = new TxSpawnDb('chat');
    await new DbGraphPort(db).createWorkSession({ identityId: 'owner-identity' }, { ...input, bridgeOrigins: [origin] });
    const calls = db.inTx.filter(c => c.fn === 'public.execution_spawn' || c.fn === 'public.bridge_launch_origins');
    expect(calls).toEqual([{ fn: 'public.execution_spawn', inTx: true }, { fn: 'public.bridge_launch_origins', inTx: true }]);
    expect(db.rpcCalls.find(c => c.fn === 'public.bridge_launch_origins')?.args).toEqual([SESSION, JSON.stringify([origin])]);
    expect(db.rpcCalls.some(c => c.fn === 'public.work_session_about')).toBe(false);
  });

  it('writes no origins and opens no extra tx for an ordinary spawn', async () => {
    const db = new TxSpawnDb('chat');
    await new DbGraphPort(db).createWorkSession({ identityId: 'owner-identity' }, input);
    expect(db.rpcCalls.some(c => c.fn === 'public.bridge_launch_origins')).toBe(false);
    expect(db.inTx.find(c => c.fn === 'public.execution_spawn')?.inTx).toBe(false);
  });
});
