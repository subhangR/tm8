/**
 * A loop starts its session with every setting its form offers. Effort, project, folder, mode, memories, login and
 * profile were stored, shown, and then left out of the start (PLAN 1.3).
 */
import { describe, expect, it } from 'vitest';
import type { SpawnRequest } from '@tm8/execution';
import type { LoopSpawnConfig } from '@tm8/contract';

import { createLoopExecutorPort } from '../../src/facade/execution-handlers.js';
import type { DueLoop } from '../../src/scheduler/jobs/loops.js';

const ID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

/** Fires a loop with this stored config, and gives what the spawner was asked for. */
async function fired(config: unknown): Promise<SpawnRequest> {
  let asked: SpawnRequest | undefined;
  const q = { query: async () => [], rpc: async () => [] };
  const port = createLoopExecutorPort({
    db: { ...q, rpc: async () => ({ taskId: ID(9) }), tx: async (_claims: unknown, run: (tx: typeof q) => unknown) => run(q) } as never,
    pty: { liveSessionIds: () => [] } as never,
    spawnService: { spawn: async (_claims: unknown, request: SpawnRequest) => { asked = request; return { sessionId: ID(8) }; } } as never,
    resolveOwner: async () => { throw new Error('the port resolved the owner'); },
  });
  await port.fire({
    entityId: ID(1), spaceId: ID(2), title: 'Nightly', action: 'spawn', teamMemberId: ID(3), subjectId: null, prompt: '', config,
  } as unknown as DueLoop, { identityId: 'armer', nodeAdmin: false, requestId: 'test' }, new Date('2026-12-23T10:00:00Z'), 'run-1');
  return asked!;
}

describe('what a loop asks for is what its session is started with', () => {
  it('passes every setting on', async () => {
    const config: Required<LoopSpawnConfig> = {
      model: 'claude-opus-5-5', agentTool: 'claude-code', reasoningEffort: 'max', accessMode: 'plan', mode: 'coordinator',
      projectId: ID(4) as never, workdir: { mode: 'worktree', baseRef: 'origin/main' }, memoryIds: [ID(5) as never],
      credentialSource: 'space', interactionProfileId: ID(6) as never,
    };
    expect(await fired(config)).toMatchObject(config);
  });

  it('asks for nothing that the loop left open', async () => {
    const asked = await fired({});
    expect(asked).toMatchObject({ model: null, agentTool: null, reasoningEffort: null, accessMode: null, mode: null, projectId: null });
    for (const key of ['workdir', 'memoryIds', 'credentialSource', 'interactionProfileId']) expect(asked).not.toHaveProperty(key);
  });

  it('starts nothing on settings it does not understand, and names them', async () => {
    await expect(fired({ reasoningEffort: 'turbo' })).rejects.toMatchObject({
      code: 'invalid_input', message: expect.stringContaining('config.reasoningEffort'),
    });
  });
});
