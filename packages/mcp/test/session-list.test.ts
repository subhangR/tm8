import { describe, expect, it } from 'vitest';
import { CollectionQuerySchema, type OperationName } from '@tm8/contract';
import type { CatalogInvokeOptions, CatalogTransport } from '../src/catalog-client.js';
import { DIRECT_TOOLS } from '../src/direct-tools.js';
import { toolPermission } from '../src/modes.js';
import { MCP_TOOL_NAMES, Tm8ToolRouter } from '../src/tools.js';

/**
 * WHO LAUNCHED WHAT, FROM INSIDE A CHAT.
 *
 * A coordinator that spawned workers could steer one (`session_followup`), read
 * one (`session_transcript`) and stop one (`session_stop`), but could not ask
 * which sessions exist or which of them it launched: the only read was
 * `collections.query`, whose guide showed a task filter, and the launcher is a
 * `launched_by` edge that `entities.children` does not follow. These tests pin
 * the read, and the words around it that used to say "parented".
 */

const SPACE = '019fa297-64e3-7000-8000-0000000000a1';
const CHAT = '019fa297-64e3-7000-8000-0000000000c1';
const WORKER = '019fa297-64e3-7000-8000-0000000000d1';
const OTHER = '019fa297-64e3-7000-8000-0000000000d2';

class RecordingTransport implements CatalogTransport {
  readonly calls: Array<{ operation: OperationName; options: CatalogInvokeOptions }> = [];
  result: unknown = { page: { items: [] } };

  async invoke(operation: OperationName, options: CatalogInvokeOptions = {}): Promise<unknown> {
    this.calls.push({ operation, options });
    return this.result;
  }
}

function router(transport: CatalogTransport, options: { chatId?: string; spaceId?: string | null; mode?: 'build' | 'plan' } = {}) {
  return new Tm8ToolRouter(transport, {
    mode: options.mode ?? 'build',
    ...(options.spaceId === null ? {} : { spaceId: options.spaceId ?? SPACE }),
    ...(options.chatId ? { chatId: options.chatId } : {}),
  });
}

describe('session_list', () => {
  it('is published, read-only, and allowed in plan mode', () => {
    expect(MCP_TOOL_NAMES).toContain('session_list');
    const tool = DIRECT_TOOLS.find((item) => item.name === 'session_list');
    expect(tool?.annotations.readOnlyHint).toBe(true);
    expect(toolPermission('plan', 'session_list')).toBe('allow');
    // The description is the only place a model meets the two axes and the
    // launcher before it calls, so it names all three.
    expect(tool?.description).toContain('launchedBy');
    expect(tool?.description).toContain('PROCESS');
    expect(tool?.description).toContain('WORK');
    expect(tool?.description).toContain('not a parent');
  });

  it('asks for every work session in the thread Space, with a query the contract accepts', async () => {
    const transport = new RecordingTransport();
    const result = await router(transport).call('session_list', {});
    expect(result.isError).toBeUndefined();
    expect(transport.calls.map((call) => call.operation)).toEqual(['collections.query']);
    const body = transport.calls[0]!.options.body as Record<string, unknown>;
    expect(body).toEqual({ spaceId: SPACE, kinds: ['work_session'], limit: 50 });
    expect(CollectionQuerySchema.safeParse(body).success).toBe(true);
    expect(result.structuredContent).toMatchObject({ tool: 'session_list', sessions: [] });
    expect(result.structuredContent).not.toHaveProperty('nextCursor');
  });

  it('filters by process, by work and by launcher, and the filtered query is contract-valid', async () => {
    const transport = new RecordingTransport();
    await router(transport).call('session_list', {
      status: ['running', 'idle', 'running'], outcome: ['open'], launchedBy: [WORKER, WORKER], limit: 5, cursor: 'c1',
    });
    const body = transport.calls[0]!.options.body as Record<string, unknown>;
    expect(body).toEqual({
      spaceId: SPACE,
      kinds: ['work_session'],
      limit: 5,
      cursor: 'c1',
      filters: { sessionStatus: ['running', 'idle'], sessionOutcome: ['open'], launchedBy: [WORKER] },
    });
    expect(CollectionQuerySchema.safeParse(body).success).toBe(true);
  });

  it('mine means THIS chat, added to any launcher already named', async () => {
    const transport = new RecordingTransport();
    const bound = router(transport, { chatId: CHAT });
    await bound.call('session_list', { mine: true });
    await bound.call('session_list', { mine: true, launchedBy: [WORKER, CHAT] });
    await bound.call('session_list', { mine: false });
    const filters = transport.calls.map((call) => (call.options.body as { filters?: unknown }).filters);
    expect(filters).toEqual([{ launchedBy: [CHAT] }, { launchedBy: [WORKER, CHAT] }, undefined]);
  });

  it('refuses mine when the runtime did not name its chat, and says what to pass instead', async () => {
    const transport = new RecordingTransport();
    const result = await router(transport).call('session_list', { mine: true });
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });
    expect(JSON.stringify(result.structuredContent)).toContain('launchedBy');
    expect(transport.calls).toEqual([]);
  });

  it('refuses a value outside either enum, a bad launcher, limit or flag before any server call', async () => {
    const transport = new RecordingTransport();
    const bound = router(transport, { chatId: CHAT });
    for (const args of [
      { status: ['working'] },
      { outcome: ['done'] },
      { status: 'running' },
      { launchedBy: [] },
      { launchedBy: [7] },
      { limit: 0 },
      { limit: 101 },
      { mine: 'yes' },
    ]) {
      const result = await bound.call('session_list', args);
      expect([args, result.isError]).toEqual([args, true]);
      expect((result.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    }
    expect(transport.calls).toEqual([]);
  });

  it('fails closed without a thread Space rather than listing some other one', async () => {
    const transport = new RecordingTransport();
    const result = await router(transport, { spaceId: null }).call('session_list', {});
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'thread_scope_unavailable' } } });
    expect(transport.calls).toEqual([]);
  });

  it('returns the facts that place a session and nothing else, with the cursor for the next page', async () => {
    const transport = new RecordingTransport();
    transport.result = {
      page: {
        nextCursor: 'next-1',
        items: [
          {
            id: WORKER, kind: 'work_session', title: 'Fix the importer', spaceId: SPACE, content: { prompt: 'long' },
            state: {
              status: 'running', outcome: 'open', launchedBy: CHAT, agentTool: 'claude-code',
              teammate: { id: 't1', displayName: 'Asha' }, pid: 4242, worktreePath: '/tmp/w',
            },
          },
          // An older row: `runtimeState` in place of `status`, no outcome, and a
          // person as the launcher, which is null and still present.
          { id: OTHER, title: '', state: { runtimeState: 'exited', launchedBy: null } },
          'not a row',
        ],
      },
    };
    const result = await router(transport).call('session_list', {});
    expect(result.structuredContent).toEqual({
      schemaVersion: 'tm8.mcp.result.v1',
      tool: 'session_list',
      nextCursor: 'next-1',
      sessions: [
        { id: WORKER, title: 'Fix the importer', status: 'running', outcome: 'open', teammate: 'Asha', agentTool: 'claude-code', launchedBy: CHAT },
        { id: OTHER, title: null, status: 'exited', outcome: null, teammate: null, agentTool: null, launchedBy: null },
        { id: null, title: null, status: null, outcome: null, teammate: null, agentTool: null, launchedBy: null },
      ],
    });
  });
});

describe('launcher, not parent, in the words a model reads', () => {
  async function directory(tool: string): Promise<Array<{ operation: string; summary: string; request: { body?: Record<string, unknown> } }>> {
    const result = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build' }).call(tool, {});
    return result.structuredContent.operations as never;
  }

  it('never says a spawned worker is parented on the chat', async () => {
    const overview = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build', chatId: CHAT }).call('tm8_overview', {});
    const delegate = await directory('tm8_delegate');
    for (const text of [JSON.stringify(overview.structuredContent), JSON.stringify(delegate)]) {
      expect(text).not.toMatch(/parented|parents the worker/);
    }
    const spawn = delegate.find((item) => item.operation === 'execution.spawn')!;
    expect(spawn.summary).toContain('coordinator');
    expect(spawn.summary).toContain('launcher');
    expect(spawn.summary).toContain('not a parent');
    expect(spawn.summary).toContain('session_list');
    const chat = overview.structuredContent.chat as { delegation: string };
    expect(chat.delegation).toContain('coordinator');
    expect(chat.delegation).toContain('session_list');
  });

  it('says that completing a session closes its process, and when it does not', async () => {
    const complete = (await directory('tm8_delegate')).find((item) => item.operation === 'execution.complete')!;
    expect(complete.summary).toContain('closes the session\'s process');
    expect(complete.summary).toContain('closeProcess');
    expect(complete.summary).toContain('execution.resume');
  });

  it('teaches the session filters where a model looks for a query, and finds the read by search', async () => {
    const query = (await directory('tm8_read')).find((item) => item.operation === 'collections.query')!;
    for (const word of ['work_session', 'sessionStatus', 'sessionOutcome', 'launchedBy', 'session_list']) {
      expect([word, query.summary.includes(word)]).toEqual([word, true]);
    }
    // The template stays the task query: one body, valid as shown.
    expect(CollectionQuerySchema.safeParse({ ...query.request.body, spaceId: SPACE }).success).toBe(true);
    const found = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build' }).call('tm8_overview', { query: 'launched' });
    const matches = found.structuredContent.matches as Array<{ operation: string }>;
    expect(matches.map((item) => item.operation)).toContain('collections.query');
    const direct = found.structuredContent.directTools as Array<{ tool: string }>;
    expect(direct.map((item) => item.tool)).toContain('session_list');
  });
});
