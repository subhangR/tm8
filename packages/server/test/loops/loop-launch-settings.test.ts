/**
 * A loop starts its session with every setting its form offers. Effort, project, folder, mode, memories, login and
 * profile were stored, shown, and then left out of the start (PLAN 1.3). One that cannot be met is still left out, and
 * the run says so: nobody sits there to choose another, and the loop ran before.
 */
import { describe, expect, it } from 'vitest';
import { SpawnError, type AdmitOptions, type SpawnRequest, type UnmetSetting } from '@tm8/execution';
import { CollabError, type LoopSpawnConfig } from '@tm8/contract';
import { BudgetExceededError } from '@tm8/prompt';

import { createLoopExecutorPort } from '../../src/facade/execution-handlers.js';
import type { DueLoop } from '../../src/scheduler/jobs/loops.js';

const ID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

interface Server {
  /** What this start could not have, as `SpawnService.unmetSetting` says it. */
  unmet?: (request: SpawnRequest) => UnmetSetting | null;
  /** Refuses a start that all of it could be had for. */
  refuses?: (request: SpawnRequest) => Error | null;
  /** Not before its agent had begun. */
  agentBegan?: boolean;
  /** The memories that are there. */
  memories?: string[];
}

/** Fires a loop with this stored config, and gives what the spawner was asked for and what the run says. */
async function fire(config: unknown, { unmet = () => null, refuses = () => null, agentBegan = false, memories = [ID(5), ID(6)] }: Server = {}) {
  const asked: SpawnRequest[] = [];
  const judged: SpawnRequest[] = [];
  const query = async (_claims: unknown, sql: string, args: unknown[] = []) =>
    (sql.includes('public.memories') ? memories.filter((id) => (args.flat() as string[]).includes(id)).map((id) => ({ id })) : []);
  const port = createLoopExecutorPort({
    db: { query, rpc: async () => ({ taskId: ID(9) }), tx: async (_claims: unknown, run: (tx: unknown) => unknown) => run({ query: async () => [], rpc: async () => [] }) } as never,
    pty: { liveSessionIds: () => [] } as never,
    spawnService: {
      unmetSetting: async (_claims: unknown, request: SpawnRequest) => { judged.push(request); return unmet(request); },
      spawn: async (_claims: unknown, request: SpawnRequest, _facts: unknown, options?: AdmitOptions) => {
        asked.push(request);
        if (agentBegan) options?.agentBegins?.();
        const refusal = refuses(request);
        if (refusal) throw refusal;
        return { sessionId: ID(8) };
      },
    } as never,
    resolveOwner: async () => { throw new Error('the port resolved the owner'); },
  });
  const launched = await port.fire({
    entityId: ID(1), spaceId: ID(2), title: 'Nightly', action: 'spawn', teamMemberId: ID(3), subjectId: null, prompt: '', config,
  } as unknown as DueLoop, { identityId: 'armer', nodeAdmin: false, requestId: 'test' }, new Date('2026-12-23T10:00:00Z'), 'run-1')
    .catch((error: unknown) => error as Error);
  return { asked, judged, launched, started: asked.at(-1)!, says: launched instanceof Error ? undefined : launched.leftOut };
}

describe('what a loop asks for is what its session is started with', () => {
  it('passes every setting on', async () => {
    const config: Required<LoopSpawnConfig> = {
      model: 'claude-opus-5-5', agentTool: 'claude-code', reasoningEffort: 'max', accessMode: 'plan', mode: 'coordinator',
      projectId: ID(4) as never, workdir: { mode: 'worktree', baseRef: 'origin/main' }, memoryIds: [ID(5) as never],
      credentialSource: 'space', interactionProfileId: ID(6) as never,
    };
    const { started, says } = await fire(config);
    expect(started).toMatchObject(config);
    expect(says).toBeNull();
  });

  it('asks for nothing that the loop left open, and for no judgement', async () => {
    const { started, judged, says } = await fire({});
    expect(started).toMatchObject({ model: null, agentTool: null, reasoningEffort: null, accessMode: null, mode: null, projectId: null });
    for (const key of ['workdir', 'memoryIds', 'credentialSource', 'interactionProfileId']) expect(started).not.toHaveProperty(key);
    expect([judged, says]).toEqual([[], null]);
  });
});

describe('a loop that ran before runs on, without what it cannot have, and says so', () => {
  it('a setting that cannot be met, and keeps the others', async () => {
    const { asked, started, says } = await fire({ reasoningEffort: 'ultra', accessMode: 'plan', credentialSource: 'space' }, {
      unmet: ({ reasoningEffort, credentialSource }) => (reasoningEffort ? { setting: 'reasoningEffort', why: 'claude-opus-5-5 does not take reasoning effort ultra.' }
        : credentialSource ? { setting: 'credentialSource', why: 'This Space has no GitHub login that can be used.' } : null) });
    expect(started).toMatchObject({ reasoningEffort: null, accessMode: 'plan' });
    expect(started).not.toHaveProperty('credentialSource');
    expect(says).toBe('It ran with the usual reasoning effort. claude-opus-5-5 does not take reasoning effort ultra. '
      + 'It ran on the login that tm8 chooses. This Space has no GitHub login that can be used.');
    expect(asked, 'it was judged beforehand, so no start failed for it').toHaveLength(1);
  });

  it.each(['projectId', 'workdir'] as const)('a folder it cannot have: it works in an empty one, as before, and never in a folder it did not ask for (%s)', async (setting) => {
    const { started, says } = await fire({ projectId: ID(4), workdir: { mode: 'worktree' }, reasoningEffort: 'max' }, {
      unmet: ({ projectId, workdir }) => (projectId || workdir ? { setting, why: 'The folder of the project is not on this server.' } : null) });
    expect(started).toMatchObject({ projectId: null, reasoningEffort: 'max' });
    expect(started).not.toHaveProperty('workdir');
    expect(says).toBe('It ran in an empty folder. The folder of the project is not on this server.');
  });

  it('a model of another tool: neither the one nor the other', async () => {
    const { started } = await fire({ model: 'gpt-5.6-sol', agentTool: 'claude-code' }, {
      unmet: ({ model }) => (model ? { setting: 'model', why: 'gpt-5.6-sol runs on codex, not on claude-code.' } : null) });
    expect(started).toMatchObject({ model: null, agentTool: null });
  });

  it('settings from before they were checked, which tm8 does not know', async () => {
    const { started, says } = await fire({ maxTurns: 20, accessMode: 'bypassPermissions', reasoningEffort: 'max' });
    expect(started).toMatchObject({ accessMode: null, reasoningEffort: 'max' });
    expect(started).not.toHaveProperty('maxTurns');
    expect(says).toBe('It has a setting that tm8 does not know: maxTurns. It has a setting that tm8 does not know: accessMode bypassPermissions.');
  });

  it.each([['coordinated-worker', 'worker'], ['coordinated-coordinator', 'coordinator']])('the mode %s: nobody coordinates a loop', async (mode, runsAs) => {
    const { started, says } = await fire({ mode });
    expect(started.mode).toBe(runsAs);
    expect(says).toBe(`It ran as a ${runsAs}. No session coordinates a loop.`);
  });

  it('a memory that is gone', async () => {
    const { started, says } = await fire({ memoryIds: [ID(5), ID(7), ID(6)] });
    expect(started.memoryIds).toEqual([ID(5), ID(6)]);
    expect(says).toBe('It ran without a memory that is not there any more.');
    expect((await fire({ memoryIds: [ID(5)] }, { memories: [] })).started).not.toHaveProperty('memoryIds');
  });

  it('and a folder that tm8 cannot read is not the folder of the project', async () => {
    const { started, says } = await fire({ projectId: ID(4), workdir: { mode: 'shared' } });
    expect(started.projectId).toBeNull();
    expect(says).toBe('It has a setting that tm8 does not know: workdir {"mode":"shared"}. It ran in an empty folder. tm8 does not know the folder it asks for.');
  });

  it('a question that fails stops it no more than a setting', async () => {
    const { started, says } = await fire({ reasoningEffort: 'max' }, { unmet: () => { throw new Error('nobody answers'); } });
    expect(started).toMatchObject({ reasoningEffort: 'max' });
    expect(says).toBeNull();
  });

  const noCopy = new SpawnError('git worktree add failed for tm8/0f3', 'conflict', { reason: 'worktree_add_failed' });

  it.each<[string, Error]>([['a copy that Git refuses', noCopy], ['more than fits into the first message', new BudgetExceededError('combinedInitialInjection', 67_316, 32_768)]])(
    'and one that is refused although nothing was found wrong is started once more as it was before: %s', async (_name, refusal) => {
      const config = { model: 'claude-opus-5-5', accessMode: 'plan', projectId: ID(4), reasoningEffort: 'max' };
      const { asked, started, says } = await fire(config, { refuses: ({ projectId }) => (projectId ? refusal : null) });
      expect(asked).toHaveLength(2);
      expect(started).toMatchObject({ model: 'claude-opus-5-5', accessMode: 'plan', projectId: null, reasoningEffort: null });
      expect(started.clientMutationId, 'another start, not a replay of the first').not.toBe(asked[0]!.clientMutationId);
      expect(says).toBe(`It ran without its own settings, because the start with them failed: ${refusal.message}.`);
    });

  it.each<[string, Error, Server]>([
    // The next run is started with the settings it asks for.
    ['no place', new CollabError('limit_exceeded', 'session concurrency cap reached'), {}],
    ['a database that is away', new CollabError('upstream_unavailable', 'internal database error'), {}],
    ['trouble nobody has a name for', new Error('Connection terminated unexpectedly'), {}],
    ['somebody stopped it', new SpawnError('work session x was stopped while it was starting (at lane)', 'conflict', { reason: 'boot_cancelled' }), {}],
    // The first agent may have done the work.
    ['an agent that did not say that it had its prompt', new SpawnError('initial task prompt did not settle as delivered', 'internal',
      { reason: 'first_prompt_settlement_timeout' }), { agentBegan: true }],
    ['an agent that was refused a moment after it began', new SpawnError('space credential x was deleted', 'conflict',
      { reason: 'credential_not_usable' }), { agentBegan: true }],
  ])('but not a second time where the settings are not the reason: %s', async (_name, trouble, server) => {
    const { asked, launched } = await fire({ reasoningEffort: 'max' }, { refuses: () => trouble, ...server });
    expect([asked.length, launched]).toEqual([1, trouble]);
  });

  it('nor one that asks for nothing of its own', async () => {
    const { asked, launched } = await fire({ model: 'claude-opus-5-5' }, { refuses: () => noCopy });
    expect([asked.length, launched]).toEqual([1, noCopy]);
  });
});
