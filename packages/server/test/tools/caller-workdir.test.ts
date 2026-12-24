/**
 * ToolRuntime.run resolves the invoking session's cwd from its work_sessions
 * row. A scratch session's `workdir_path` is the pre-mint
 * `<dataDir>/scratch/pending`, which never exists: reading it raw made every
 * run from a scratch session (a WhatsApp-bridge coordinator, for one) fail
 * with an internal error, and with --cwd a "forbidden". A replayed
 * start_tool_session returns before any launch, so the cwd it received is the
 * whole assertion.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ToolDefinitionSchema, type ToolView } from '@tm8/contract';
import type { PtyHostService, SpawnService } from '@tm8/execution';
import type { Db, DbClaims } from '../../src/db/types.js';
import type { RequestIdentity } from '../../src/http/types.js';

const current = vi.hoisted(() => ({ tool: undefined as unknown }));
vi.mock('../../src/tools/views.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/tools/views.js')>(),
  loadTool: vi.fn(async () => current.tool),
}));
const { ToolRuntime } = await import('../../src/tools/runtime.js');

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

function toolView(): ToolView {
  const definition = ToolDefinitionSchema.parse({ name: 'probe', description: '', help: '', runtime: 'bash',
    source: 'exit 0', inputs: [], tm8Access: 'none', timeoutSeconds: 10 });
  return { id: randomUUID(), spaceId: randomUUID(), version: 1, executionVersion: 1, configRevision: 0,
    sourceSha256: 'a'.repeat(64), definition, config: {}, secretBindings: [] };
}

async function harness(row: { workdir_path: string | null; workdir_mode: string | null; session_kind?: string | null }) {
  const tool = toolView(); current.tool = tool;
  const dataDir = await mkdtemp(join(tmpdir(), 'tm8-caller-workdir-')); dirs.push(dataDir);
  const workSessionId = randomUUID();
  const started: unknown[][] = [];
  const db = {
    tx: async (_claims: DbClaims, fn: (q: unknown) => unknown) => fn({}),
    rpc: async (_claims: DbClaims, fn: string, args: unknown[] = []) => {
      if (fn === 'my_path_grants') return [];
      if (fn === 'start_tool_session') { started.push(args); return { entity: { id: randomUUID() }, __tm8_replayed: true }; }
      throw new Error(`unexpected rpc ${fn}`);
    },
    query: async (_claims: DbClaims, sql: string) => sql.includes('from public.work_sessions')
      ? [row] : [{ tool_version: 1, tool_source_sha256: tool.sourceSha256, tool_keep_open: false }],
  } as unknown as Db;
  const pty = { hasSession: () => false } as unknown as PtyHostService;
  const runtime = new ToolRuntime({ db, pty, spawnService: { mayNotStart: () => null } as SpawnService, dataDir,
    baseUrl: 'http://127.0.0.1:4610', nodeId: 'unit' });
  const claims: DbClaims = { identityId: 'agent-1', nodeAdmin: false, requestId: 'r', workSessionId };
  const identity = { authKind: 'agent', actorId: randomUUID(), sessionId: randomUUID() } as unknown as RequestIdentity;
  const run = (cwd?: string) => runtime.run(claims, identity,
    { toolId: tool.id, inputs: {}, keepOpen: false, clientMutationId: randomUUID(), ...(cwd ? { cwd } : {}) } as never);
  return { dataDir, workSessionId, started, run };
}

describe('ToolRuntime.run from a scratch session', () => {
  it('runs in <dataDir>/scratch/<session id>, not the pre-mint scratch/pending', async () => {
    const h = await harness({ workdir_path: '/data/scratch/pending', workdir_mode: 'scratch' });
    const own = join(h.dataDir, 'scratch', h.workSessionId); await mkdir(own, { recursive: true });
    await h.run();
    expect(h.started[0]![6]).toBe(await realpath(own));
  });

  it('accepts --cwd inside the session\'s own scratch dir', async () => {
    const h = await harness({ workdir_path: 'placeholder', workdir_mode: 'scratch' });
    const sub = join(h.dataDir, 'scratch', h.workSessionId, 'sub'); await mkdir(sub, { recursive: true });
    await h.run(sub);
    expect(h.started[0]![6]).toBe(await realpath(sub));
  });

  it('a missing project workdir is invalid_input naming --cwd, not an internal error', async () => {
    const h = await harness({ workdir_path: '/nonexistent/tm8-gone', workdir_mode: 'project' });
    await expect(h.run()).rejects.toMatchObject({ code: 'invalid_input' });
    expect(h.started).toHaveLength(0);
  });
});

/**
 * A tool session is the exception to the scratch rule: start_tool_session
 * records it as workdir_mode 'scratch' WITH its real launch cwd in
 * workdir_path (389_scheduled_tool_runs.sql), and it never has a
 * `<dataDir>/scratch/<id>` directory. A running tool's token binds
 * work_session_id to its own tool session, so a nested `tm8 tool run` must
 * resolve to that recorded cwd, as it did before the scratch derivation.
 */
describe('ToolRuntime.run from a tool session (nested tool run)', () => {
  it('runs in the tool session\'s recorded cwd, not <dataDir>/scratch/<session id>', async () => {
    const own = await mkdtemp(join(tmpdir(), 'tm8-tool-session-cwd-')); dirs.push(own);
    const h = await harness({ workdir_path: own, workdir_mode: 'scratch', session_kind: 'tool' });
    await h.run();
    expect(h.started[0]![6]).toBe(await realpath(own));
  });

  it('accepts --cwd inside the tool session\'s recorded cwd', async () => {
    const own = await mkdtemp(join(tmpdir(), 'tm8-tool-session-cwd-')); dirs.push(own);
    const sub = join(own, 'sub'); await mkdir(sub, { recursive: true });
    const h = await harness({ workdir_path: own, workdir_mode: 'scratch', session_kind: 'tool' });
    await h.run(sub);
    expect(h.started[0]![6]).toBe(await realpath(sub));
  });
});
