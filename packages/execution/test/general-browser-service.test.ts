import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
// No real PTY is needed: this test stops at the authorization boundary.
vi.mock('node-pty', () => ({}));
import { SpawnService } from '../src/spawn/SpawnService.js';
import type { PtyHostService } from '../src/pty/PtyHostService.js';
import { FakeGraph } from './fake-graph.js';

it('invokes the trusted worker provider with graph context and refuses before process launch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm8-browser-provider-'));
  const auth = { identityId: 'identity-1', actorId: 'actor-1' };
  const spawn = vi.fn();
  const provider = vi.fn(async () => { throw new Error('browser profile refused'); });
  const sessionId = '55555555-5555-4555-8555-555555555555';
  const graph = new FakeGraph({ workingDir: dir, sessionId });
  const service = new SpawnService({
    graph, pty: { spawnIfAbsent: spawn, kill: vi.fn(), hasSession: () => false } as unknown as PtyHostService,
    baseUrl: 'http://localhost:4610', dataDir: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TM8_AGENT_CMD: 'echo-agent',
      TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' },
    generalBrowserProvider: provider,
  });
  try {
    await expect(service.spawn(auth, { spaceId: '11111111-1111-4111-8111-111111111111',
      teamMemberId: '22222222-2222-4222-8222-222222222222', taskIds: ['33333333-3333-4333-8333-333333333333'],
      projectId: '44444444-4444-4444-8444-444444444444' })).rejects.toThrow('browser profile refused');
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider.mock.calls[0]).toEqual([auth, expect.objectContaining({
      sessionId, spaceId: '11111111-1111-4111-8111-111111111111',
      teamMemberId: '22222222-2222-4222-8222-222222222222', taskIds: ['33333333-3333-4333-8333-333333333333'],
      cwd: dir, resume: false,
    })]);
    expect(spawn).not.toHaveBeenCalled();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
