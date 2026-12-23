import { describe, expect, it } from 'vitest';
import * as contract from '@tm8/contract';
import { getOperation, OPERATIONS, type OperationName } from '@tm8/contract';
import type { CatalogInvokeOptions, CatalogTransport } from '../src/catalog-client.js';
import {
  MCP_MAPPED_OPERATIONS,
  MCP_TOOL_NAMES,
  TM8_MCP_TOOLS,
  Tm8ToolRouter,
} from '../src/tools.js';

class RecordingTransport implements CatalogTransport {
  readonly calls: Array<{ operation: OperationName; options: CatalogInvokeOptions }> = [];
  result: unknown = { ok: true };

  async invoke(operation: OperationName, options: CatalogInvokeOptions = {}): Promise<unknown> {
    this.calls.push({ operation, options });
    return this.result;
  }
}

describe('tool curation', () => {
  it('publishes the five graph groups and the full direct surface', () => {
    expect(TM8_MCP_TOOLS.map((tool) => tool.name)).toEqual([...MCP_TOOL_NAMES]);
    expect(MCP_TOOL_NAMES.slice(0, 5)).toEqual([
      'tm8_overview',
      'tm8_read',
      'tm8_act',
      'tm8_delegate',
      'tm8_messages',
    ]);
    expect(MCP_TOOL_NAMES).toContain('repo_read_file');
    expect(MCP_TOOL_NAMES).toContain('session_transcript');
    expect(MCP_TOOL_NAMES).toContain('doc_create');
    expect(MCP_TOOL_NAMES).toContain('web_search');
    expect(MCP_TOOL_NAMES).toContain('memory_search');
    expect(MCP_TOOL_NAMES).toContain('search');
    expect(MCP_TOOL_NAMES).toContain('git_diff');
    expect(MCP_TOOL_NAMES).toContain('repo_multi_edit');
  });

  it('maps every next-level operation to the closed catalog without adding a row', () => {
    const catalogNames = new Set(OPERATIONS.map((operation) => operation.name));
    for (const operation of MCP_MAPPED_OPERATIONS) {
      expect(catalogNames.has(operation), operation).toBe(true);
      expect(getOperation(operation).name).toBe(operation);
    }
    expect(OPERATIONS.some((operation) => operation.name === 'mcp.servers.list')).toBe(true);
  });

  it('has no credential or authentication operation in any group', () => {
    expect(
      MCP_MAPPED_OPERATIONS.filter(
        (operation) => operation.startsWith('credentials.') || operation.startsWith('auth.'),
      ),
    ).toEqual([]);
  });

  it('opens one group directory without making a server call', async () => {
    const transport = new RecordingTransport();
    const result = await new Tm8ToolRouter(transport).call('tm8_read', {});

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.schemaVersion).toBe('tm8.mcp.directory.v1');
    expect(result.structuredContent.tool).toBe('tm8_read');
    expect(transport.calls).toEqual([]);
  });

  it('dispatches a selected read with catalog params and repeated queries', async () => {
    const transport = new RecordingTransport();
    const result = await new Tm8ToolRouter(transport).call('tm8_read', {
      operation: 'entities.context',
      params: { id: '019fa297-64e3-7000-8000-000000000001' },
      query: { sections: 'summary,actions', tag: ['one', 'two'] },
    });

    expect(result.isError).toBeUndefined();
    expect(transport.calls).toEqual([
      {
        operation: 'entities.context',
        options: {
          params: { id: '019fa297-64e3-7000-8000-000000000001' },
          query: { schema: 'v2', actionsSchema: 'v2', sections: 'summary,actions', tag: ['one', 'two'] },
        },
      },
    ]);
  });

  it('lists search.query as a read whose template is a query the contract accepts (docs/features/search/DESIGN.md §13.2)', async () => {
    const directory = await new Tm8ToolRouter(new RecordingTransport()).call('tm8_read', {});
    const rows = directory.structuredContent.operations as Array<{
      operation: string; summary: string; request: { params?: unknown; query?: Record<string, string>; body?: unknown };
      catalog: { method: string; path: string; kind: string; status: string };
    }>;
    const row = rows.find((item) => item.operation === 'search.query')!;
    expect(row.catalog).toMatchObject({ method: 'GET', path: '/v2/search', kind: 'read', status: 'v1' });
    // Only what every call needs is templated: a filter shown here would be copied into calls that did not mean it.
    expect(row.request).toEqual({ query: { spaceId: '<space-id>', q: '<words>', limit: '8' } });
    expect(contract.SearchQuerySchema.safeParse({
      spaceId: '019fa297-64e3-7000-8000-000000000001', q: row.request.query!.q, limit: Number(row.request.query!.limit),
    }).success).toBe(true);
    // The optional keys are described, and the lists as ONE comma-separated string: this door refuses a repeated key.
    for (const word of ['kinds', 'status', 'labels', 'within', 'cursor', 'comma-separated', 'index.pending']) expect(row.summary).toContain(word);
  });

  it('dispatches search.query with its query string as given', async () => {
    const transport = new RecordingTransport();
    const query = { spaceId: '019fa297-64e3-7000-8000-000000000001', q: '"rating band" -elo', kinds: 'task,doc', limit: '5' };
    const result = await new Tm8ToolRouter(transport, { mode: 'plan' }).call('tm8_read', { operation: 'search.query', query });
    expect(result.isError).toBeUndefined();
    expect(transport.calls).toEqual([{ operation: 'search.query', options: { query } }]);
    expect(result.structuredContent).toMatchObject({ tool: 'tm8_read', operation: 'search.query' });
  });

  it('reads entities.context as v2 by default; schema "v1" is the escape (c761 §9)', async () => {
    const transport = new RecordingTransport();
    const router = new Tm8ToolRouter(transport);
    const id = '019fa297-64e3-7000-8000-000000000001';
    await router.call('tm8_read', { operation: 'entities.context', params: { id } });
    await router.call('tm8_read', { operation: 'entities.context', params: { id }, query: { schema: 'v1' } });
    expect(transport.calls.map((call) => call.options.query?.schema)).toEqual(['v2', 'v1']);
  });

  it('runs an expandOp passed back verbatim: path params split out by the catalog path (c904 Q19)', async () => {
    const transport = new RecordingTransport();
    const router = new Tm8ToolRouter(transport);
    const id = '019fa297-64e3-7000-8000-000000000001';
    const page = await router.call('tm8_read', {
      expandOp: { operation: 'entities.context', params: { id, sections: ['assignment'], offset: 15342 } },
    });
    expect(page.isError).toBeUndefined();
    await router.call('tm8_read', {
      expandOp: { operation: 'actions.list', params: { contextEntityId: id, schema: 'v2' } },
    });
    expect(transport.calls).toEqual([
      {
        operation: 'entities.context',
        options: { params: { id }, query: { schema: 'v2', actionsSchema: 'v2', sections: 'assignment', offset: '15342' } },
      },
      { operation: 'actions.list', options: { query: { schema: 'v2', contextEntityId: id } } },
    ]);
    const mixed = await router.call('tm8_read', {
      operation: 'entities.context',
      expandOp: { operation: 'entities.context', params: { id } },
    });
    expect(mixed.isError).toBe(true);
    const missing = await router.call('tm8_read', { expandOp: { operation: 'entities.context', params: {} } });
    expect(missing.isError).toBe(true);
    expect(transport.calls).toHaveLength(2);
  });

  it('asks for tm8.actions.v2 rows by default, and honours a shape the model names', async () => {
    const transport = new RecordingTransport();
    const router = new Tm8ToolRouter(transport);
    await router.call('tm8_read', {
      operation: 'actions.list',
      query: { contextEntityId: '019fa297-64e3-7000-8000-000000000001' },
    });
    await router.call('tm8_read', {
      operation: 'actions.list',
      query: { contextEntityId: '019fa297-64e3-7000-8000-000000000001', schema: 'v1' },
    });
    await router.call('tm8_read', { operation: 'actions.list' });

    expect(transport.calls.map((call) => call.options.query)).toEqual([
      { schema: 'v2', contextEntityId: '019fa297-64e3-7000-8000-000000000001' },
      { schema: 'v1', contextEntityId: '019fa297-64e3-7000-8000-000000000001' },
      { schema: 'v2' },
    ]);
  });

  it('entity writes ask for a tm8.receipt.v1 by default, and full:true returns the full result (spec 01a0d044 §9.12)', async () => {
    const transport = new RecordingTransport();
    const router = new Tm8ToolRouter(transport, { mode: 'build' });
    const id = '019fa297-64e3-7000-8000-000000000001';
    await router.call('tm8_act', { operation: 'entities.patch', params: { id }, body: { expectedVersion: 2, title: 't' } });
    await router.call('tm8_act', { operation: 'entities.commands.complete', params: { id }, body: { expectedVersion: 2, completerIds: [id] } });
    await router.call('tm8_act', { operation: 'entities.patch', params: { id }, body: { expectedVersion: 2, title: 't' }, full: true });
    // A non-receipt write is untouched.
    await router.call('tm8_act', { operation: 'entities.delete', params: { id }, body: { expectedVersion: 2 } });

    expect(transport.calls.map((call) => call.options.query)).toEqual([
      { return: 'receipt' },
      { return: 'receipt' },
      undefined,
      undefined,
    ]);
  });

  it('full must be a boolean', async () => {
    const transport = new RecordingTransport();
    const result = await new Tm8ToolRouter(transport, { mode: 'build' }).call('tm8_act', {
      operation: 'entities.patch', params: { id: '019fa297-64e3-7000-8000-000000000001' }, body: {}, full: 'yes',
    });
    expect(result.isError).toBe(true);
    expect(transport.calls).toEqual([]);
  });

  it('mints a mutation id for operations whose frozen body requires one', async () => {
    const transport = new RecordingTransport();
    await new Tm8ToolRouter(transport, { mode: 'build' }).call('tm8_messages', {
      operation: 'messages.post',
      body: {
        anchorIds: ['019fa297-64e3-7000-8000-000000000001'],
        body: 'hello',
      },
    });

    const body = transport.calls[0]?.options.body as Record<string, unknown>;
    expect(body.anchorIds).toEqual(['019fa297-64e3-7000-8000-000000000001']);
    expect(body.body).toBe('hello');
    expect(body.clientMutationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses an operation outside the selected group before transport', async () => {
    const transport = new RecordingTransport();
    const result = await new Tm8ToolRouter(transport, { mode: 'build' }).call('tm8_act', {
      operation: 'credentials.status',
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      schemaVersion: 'tm8.mcp.error.v1',
      error: {
        code: 'invalid_input',
        message: 'credentials.status is not available through tm8_act; call tm8_act with {} for its directory',
        retryable: false,
      },
    });
    expect(transport.calls).toEqual([]);
  });

  it('searches the local hierarchy without exposing credential operations', async () => {
    const transport = new RecordingTransport();
    const result = await new Tm8ToolRouter(transport, { mode: 'orchestrate' }).call('tm8_overview', { query: 'delegate work' });
    const matches = result.structuredContent.matches as Array<{ operation: string }>;

    expect(matches.some((match) => match.operation === 'execution.dispatch')).toBe(true);
    expect(matches.some((match) => match.operation.startsWith('credentials.'))).toBe(false);
    expect(transport.calls).toEqual([]);
  });
});

/**
 * 176/Wave 2 — the tool surface tells a chat its own address.
 *
 * A guide is the only thing a model reads before its first call, so a template
 * value is not decoration: whatever the guide shows is what gets sent. Two of
 * those values were actively wrong for a chat, in the same way — they described
 * a world where only work sessions had ids:
 *
 *   `mode: 'worker'`   — spawns a worker with NO coordinator, so its report is
 *                        lost when it exits. `resolveCoordinatorSessionId`
 *                        returns null for every mode but the coordinated pair.
 *   `<anchor-id>`      — reads as "some entity", and a model that reads it that
 *                        way posts its report onto a task, where nothing wakes.
 */
describe('chat addressing in the tool surface', () => {
  async function directory(tool: string): Promise<Array<{
    operation: string;
    summary: string;
    request: { params?: Record<string, string>; body?: Record<string, unknown> };
  }>> {
    const result = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build' }).call(tool, {});
    return result.structuredContent.operations as never;
  }

  it("spawns coordinated by default, so a worker's report comes back", async () => {
    const spawn = (await directory('tm8_delegate')).find((item) => item.operation === 'execution.spawn');
    // THE TEMPLATE VALUE, not merely a mention of the mode in prose.
    expect(spawn?.request.body?.mode).toBe('coordinated-worker');
    expect(spawn?.summary).toContain('reports back');
    // And it says to leave the parent alone, because the server fills it from
    // the bearer's own session row — an id the model does not have and must not
    // guess.
    expect(spawn?.summary).toContain('parentSessionId');
    expect(spawn?.request.body).not.toHaveProperty('parentSessionId');
  });

  it('shows a chat id as an anchor everywhere a session id is one', async () => {
    const messages = await directory('tm8_messages');
    const post = messages.find((item) => item.operation === 'messages.post');
    const list = messages.find((item) => item.operation === 'messages.list');
    for (const guide of [post, list]) {
      expect(guide).toBeDefined();
      const template = JSON.stringify(guide!.request);
      expect(template).toContain('work-session');
      expect(template).toContain('chat id');
    }
    expect(post?.summary).toContain("a chat's id to reach that chat");
    // The failure mode named, not just the success: anchoring on a task stores
    // and wakes nothing, which is the defect this whole wave exists to close.
    expect(post?.summary).toContain('anchoring on a task or a document only stores the message');
  });

  it('names the running chat in the overview, and omits it when unset', async () => {
    const CHAT = '019fa297-64e3-7000-8000-0000000000c1';
    const withChat = await new Tm8ToolRouter(new RecordingTransport(), {
      mode: 'build', chatId: CHAT,
    }).call('tm8_overview', {});
    const chat = withChat.structuredContent.chat as { id: string; address: string; delegation: string };
    expect(chat.id).toBe(CHAT);
    expect(chat.address).toContain('anchoring a message on this id');
    expect(chat.delegation).toContain("coordinated-worker'");
    // The credential's binding is stated as a fact about the TOKEN. Saying so
    // is honest — the server enforces it (B10) — and a page that claimed it
    // without the server enforcing it would be worse than silence.
    expect((withChat.structuredContent.security as { boundChatId?: string }).boundChatId).toBe(CHAT);

    // An older per-chat config file has no TM8_CHAT_ID. The surface must then
    // say NOTHING rather than invent a value from the cwd or the filename —
    // both of which carried a root message id before 176 and were wrong.
    const without = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build' }).call('tm8_overview', {});
    expect(without.structuredContent).not.toHaveProperty('chat');
    expect(without.structuredContent.security).not.toHaveProperty('boundChatId');
    // A blank or whitespace variable is the same as unset, not an empty id.
    const blank = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build', chatId: '  ' }).call('tm8_overview', {});
    expect(blank.structuredContent).not.toHaveProperty('chat');
  });

  it('tells the delegate and messages groups apart by what each reaches', async () => {
    const result = await new Tm8ToolRouter(new RecordingTransport(), { mode: 'build' }).call('tm8_overview', {});
    const groups = result.structuredContent.groups as Array<{ tool: string; purpose: string }>;
    const purpose = (tool: string) => groups.find((group) => group.tool === tool)?.purpose ?? '';
    expect(purpose('tm8_delegate')).toContain('coordinated-worker');
    expect(purpose('tm8_messages')).toContain('chat');
  });
});

describe('forms through MCP (FORMS-DESIGN §9)', () => {
  const forms = OPERATIONS.filter((operation) => operation.name.startsWith('forms.'));

  it('routes every forms.* verb: reads through tm8_read, commands through tm8_act', async () => {
    expect(forms.length).toBeGreaterThan(0);
    for (const operation of forms) {
      const transport = new RecordingTransport();
      const router = new Tm8ToolRouter(transport);
      const tool = operation.kind === 'read' ? 'tm8_read' : 'tm8_act';
      const result = await router.call(tool, { operation: operation.name, params: {}, body: {} });
      expect(result.isError, `${tool} refused ${operation.name}: ${JSON.stringify(result.structuredContent)}`).not.toBe(true);
      expect(transport.calls.map((c) => c.operation)).toEqual([operation.name]);
    }
  });

  it('mints a clientMutationId for every forms.* command, which the contract requires', async () => {
    for (const operation of forms.filter((o) => o.kind === 'command')) {
      const transport = new RecordingTransport();
      await new Tm8ToolRouter(transport).call('tm8_act', { operation: operation.name, params: {}, body: {} });
      expect(transport.calls[0]?.options.body, operation.name).toMatchObject({ clientMutationId: expect.any(String) });
    }
  });
});

describe('space links through MCP (task 01a14650)', () => {
  const HOME = '01a14645-b4ca-712e-a5c3-2de97bdb9c82';
  const LINK = '01a14646-55ec-762f-b67f-ffaed2d7d101';
  const TARGET = '01a0fb3d-558e-7d92-b370-d0601112607a';
  const view = (mine: Record<string, unknown>) => ({
    id: LINK,
    homeSpaceId: HOME,
    targetSpaceId: TARGET,
    targetServerId: null,
    targetSpaceName: null,
    createdAt: '2026-10-16T19:52:57.066Z',
    statusSummary: { signedIn: 1, signedOut: 0, left: 0, unreachable: 0 },
    mine,
  });

  it('lists the home Space\'s links from an agent: id, target, alias and status, no session id', async () => {
    const transport = new RecordingTransport();
    transport.result = [view({
      memberId: '01a14645-b4cb-7d2c-a1dd-ff5294d2d98d',
      status: 'signed_in',
      allowSpawn: true,
      spawnBudget: 3,
      alias: 'tm8-dev',
      sessionId: 'a622880c-c664-4950-99eb-2b54212330bd',
      expiresAt: '2027-01-14T19:53:05.807Z',
      lastUsedAt: null,
    })];
    const result = await new Tm8ToolRouter(transport, { mode: 'build' }).call('tm8_read', {
      operation: 'spaceLinks.list',
      params: { spaceId: HOME },
    });

    expect(result.isError).toBeUndefined();
    expect(transport.calls).toEqual([{ operation: 'spaceLinks.list', options: { params: { spaceId: HOME } } }]);
    const [link] = result.structuredContent.data as Array<ReturnType<typeof view>>;
    expect(link).toMatchObject({
      id: LINK,
      targetSpaceId: TARGET,
      mine: { alias: 'tm8-dev', status: 'signed_in', expiresAt: '2027-01-14T19:53:05.807Z', allowSpawn: true },
    });
    expect(link!.mine).not.toHaveProperty('sessionId');
  });

  it('scrubs a token-shaped string from any spaceLinks result before it reaches the model', async () => {
    const transport = new RecordingTransport();
    const secret = `tm8s_${'A'.repeat(40)}`;
    transport.result = [view({ status: 'signed_in', alias: 'tm8-dev', note: `stored ${secret}` })];
    const result = await new Tm8ToolRouter(transport).call('tm8_read', {
      operation: 'spaceLinks.list',
      params: { spaceId: HOME },
    });

    const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    expect(text).not.toContain(secret);
    expect(text).toContain('[redacted]');
    // Ids and timestamps are not token-shaped and survive.
    expect(text).toContain(LINK);
    expect(text).toContain(TARGET);
  });

  it('reads one link\'s audit', async () => {
    const transport = new RecordingTransport();
    transport.result = [];
    const result = await new Tm8ToolRouter(transport).call('tm8_read', {
      operation: 'spaceLinks.audit',
      params: { linkId: LINK },
    });
    expect(result.isError).toBeUndefined();
    expect(transport.calls.map((call) => call.operation)).toEqual(['spaceLinks.audit']);
  });

  it('keeps every human-only link write off the agent surface and names what the human runs', async () => {
    const humanOnly = OPERATIONS.filter((op) => op.name.startsWith('spaceLinks.') && op.humanOnly === true);
    expect(humanOnly.map((op) => op.name)).toEqual(expect.arrayContaining([
      'spaceLinks.add', 'spaceLinks.login', 'spaceLinks.relogin', 'spaceLinks.logout',
      'spaceLinks.remove', 'spaceLinks.setSpawn',
      'spaceLinks.inbound.revoke', 'spaceLinks.inbound.restore', 'spaceLinks.inbound.grant',
    ]));
    for (const op of humanOnly) {
      expect(MCP_MAPPED_OPERATIONS, op.name).not.toContain(op.name);
      for (const tool of ['tm8_read', 'tm8_act', 'tm8_delegate', 'tm8_messages']) {
        const transport = new RecordingTransport();
        const result = await new Tm8ToolRouter(transport).call(tool, { operation: op.name, params: {} });
        expect(result.isError, `${tool} ${op.name}`).toBe(true);
        expect(transport.calls).toEqual([]);
        const message = (result.structuredContent.error as { message: string }).message;
        expect(message).toContain(`${op.name} is human-only: ask your human to`);
      }
    }
    const login = await new Tm8ToolRouter(new RecordingTransport()).call('tm8_act', { operation: 'spaceLinks.login' });
    expect((login.structuredContent.error as { message: string }).message)
      .toBe('spaceLinks.login is human-only: ask your human to run `tm8 link login <alias|link-id>`');
  });

  it('does not curate spaceLinks.invoke: routing into a linked Space is not on this surface yet', () => {
    expect(MCP_MAPPED_OPERATIONS).not.toContain('spaceLinks.invoke');
    expect(MCP_MAPPED_OPERATIONS.filter((op) => op.startsWith('spaceLinks.')).sort())
      .toEqual(['spaceLinks.audit', 'spaceLinks.list']);
  });
});

describe('loops through MCP (design 01a182d4 §8)', () => {
  const loops = OPERATIONS.filter((operation) => operation.name.startsWith('loops.'));
  const directory = async (tool: 'tm8_read' | 'tm8_act') => {
    const result = await new Tm8ToolRouter(new RecordingTransport()).call(tool, {});
    return (result.structuredContent.operations as Array<{ operation: string; summary: string; request: { body?: Record<string, unknown> } }>);
  };

  it('lists all thirteen loops.* operations: reads in tm8_read, commands in tm8_act', async () => {
    expect(loops).toHaveLength(13);
    const read = (await directory('tm8_read')).map((item) => item.operation);
    const act = (await directory('tm8_act')).map((item) => item.operation);
    for (const operation of loops) {
      expect(operation.kind === 'read' ? read : act, operation.name).toContain(operation.name);
      expect(MCP_MAPPED_OPERATIONS).toContain(operation.name);
    }
  });

  it('routes every loops.* verb to its catalog operation', async () => {
    for (const operation of loops) {
      const transport = new RecordingTransport();
      const tool = operation.kind === 'read' ? 'tm8_read' : 'tm8_act';
      const result = await new Tm8ToolRouter(transport).call(tool, { operation: operation.name, params: {}, body: {} });
      expect(result.isError, `${tool} refused ${operation.name}: ${JSON.stringify(result.structuredContent)}`).not.toBe(true);
      expect(transport.calls.map((c) => c.operation)).toEqual([operation.name]);
    }
  });

  it('mints a clientMutationId for every loops command (the doors replay one they have seen)', async () => {
    for (const operation of loops.filter((o) => o.kind === 'command')) {
      const transport = new RecordingTransport();
      await new Tm8ToolRouter(transport).call('tm8_act', { operation: operation.name, params: {}, body: {} });
      expect(transport.calls[0]?.options.body, operation.name).toMatchObject({ clientMutationId: expect.any(String) });
    }
  });

  it('every template body is one the server accepts, and the summaries teach the schedule grammar', async () => {
    const schemas: Record<string, { safeParse(value: unknown): { success: boolean; error?: unknown } }> = {
      'loops.create': contract.LoopCreateInputSchema,
      'loops.update': contract.LoopUpdateInputSchema,
      'loops.enable': contract.LoopEnableInputSchema,
      'loops.disable': contract.LoopDisableInputSchema,
      'loops.pause': contract.LoopPauseInputSchema,
      'loops.resume': contract.LoopResumeInputSchema,
      'loops.runNow': contract.LoopRunNowInputSchema,
      'loops.runs.stop': contract.LoopRunStopInputSchema,
      'loops.schedule.preview': contract.LoopSchedulePreviewInputSchema,
    };
    // Placeholders become real ids; a command also carries the id the router mints.
    const filled = (value: unknown): unknown => typeof value === 'string' && /^<[a-z-]+-id>$/.test(value)
      ? '019fe999-0000-7000-8000-00000000f001'
      : Array.isArray(value) ? value.map(filled)
        : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(v)])) : value;
    const guides = [...await directory('tm8_read'), ...await directory('tm8_act')].filter((item) => item.operation.startsWith('loops.'));
    for (const item of guides) {
      const schema = schemas[item.operation];
      if (!schema) continue;
      const body = filled({ ...(item.request.body ?? {}), ...(getOperation(item.operation as OperationName).kind === 'command' ? { clientMutationId: 'mcp-1' } : {}) });
      const parsed = schema.safeParse(body);
      expect(parsed.success, `${item.operation}: ${JSON.stringify(parsed.error)}`).toBe(true);
    }
    const summaries = guides.map((item) => item.summary).join(' ');
    expect(summaries).toContain('every <n>m|h|d');
    expect(summaries).toContain('IANA');
    expect(summaries).toMatch(/Dispatcher/);
    expect(summaries).toMatch(/loop_run_overlap/);
  });
});
