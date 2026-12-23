import { describe, expect, it } from 'vitest';
import type { CatalogTransport } from '../src/catalog-client.js';
import {
  CHAT_MODES, PLAN_DENIED_DIRECT_TOOLS, exposedToolNames, isReadOnlyMode, parseChatMode, toolPermission,
} from '../src/modes.js';
import { MCP_TOOL_NAMES, TM8_MCP_TOOLS, Tm8ToolRouter } from '../src/tools.js';

const transport: CatalogTransport = { invoke: async () => ({ ok: true }) };

describe('chat mode policy', () => {
  it('defaults invalid or absent values to Ask', () => {
    expect(parseChatMode(undefined)).toBe('ask');
    expect(parseChatMode('not-a-mode')).toBe('ask');
  });

  it('gives every mode but plan the WHOLE surface — the two carve-outs are gone', () => {
    // The defect this replaces: the mode label WAS the permission gate, so Ask
    // could not web-search, Explain could not reach tm8_overview and
    // Orchestrate could not read a repository file. Now unified all the way: no
    // tool is denied to any mode, including the `explain_*` presentation tools
    // that were once Explain's alone. Sweep every mode against every tool.
    for (const mode of CHAT_MODES.filter((m) => m !== 'plan')) {
      for (const tool of MCP_TOOL_NAMES) {
        expect([mode, tool, toolPermission(mode, tool)]).toEqual([mode, tool, 'allow']);
      }
      // Hierarchical tools are not narrowed per mode either.
      expect(toolPermission(mode, 'tm8_act', 'entities.delete')).toBe('allow');
      expect(toolPermission(mode, 'tm8_messages', 'messages.post')).toBe('allow');
      // exposedToolNames is now the identity filter: every mode exposes all.
      expect(exposedToolNames(mode, MCP_TOOL_NAMES)).toEqual([...MCP_TOOL_NAMES]);
    }
  });

  it('removed repo_bash entirely — native Bash covers shell', () => {
    expect(MCP_TOOL_NAMES as readonly string[]).not.toContain('repo_bash');
    // Calling the retired name is an unknown tool, not a mode denial.
    return new Tm8ToolRouter(transport, { mode: 'build' })
      .call('repo_bash', { command: 'echo no' })
      .then((result) => {
        expect(result).toMatchObject({
          isError: true,
          structuredContent: { error: { code: 'invalid_input' } },
        });
      });
  });

  it('exposes the inline presentation tools in EVERY mode now', () => {
    const presentation = ['explain_diagram', 'explain_graph', 'explain_code', 'explain_asset'];
    for (const tool of presentation) {
      for (const mode of CHAT_MODES) {  // plan too: rendering a plan is reading
        expect([mode, tool, toolPermission(mode, tool)]).toEqual([mode, tool, 'allow']);
      }
    }
    for (const mode of CHAT_MODES) {
      expect(exposedToolNames(mode, MCP_TOOL_NAMES)).toEqual(
        expect.arrayContaining(presentation),
      );
    }
    // The durable equivalents remain available in every mode too.
    expect(toolPermission('ask', 'doc_create')).toBe('allow');
    expect(toolPermission('orchestrate', 'artifact_create')).toBe('allow');
  });

  it('never puts oneOf/anyOf/allOf at the top level of a tool schema', () => {
    // The defect this pins: explain_code expressed "path XOR code" as a
    // top-level `oneOf`, and the Messages API rejects the WHOLE request with
    // `tools.N.custom.input_schema: input_schema does not support oneOf, allOf,
    // or anyOf at the top level` — so one bad schema killed every Chat turn in
    // every mode. Nested combinators are fine; the top level is not.
    for (const tool of TM8_MCP_TOOLS) {
      expect([tool.name, tool.inputSchema.type]).toEqual([tool.name, 'object']);
      for (const combinator of ['oneOf', 'anyOf', 'allOf']) {
        expect([tool.name, combinator, combinator in tool.inputSchema])
          .toEqual([tool.name, combinator, false]);
      }
    }
  });

  it('omits provider-native replacements from registration and invocation', async () => {
    const router = new Tm8ToolRouter(transport, {
      mode: 'build', hiddenTools: ['repo_read_file', 'repo_edit', 'web_fetch'],
    });
    expect(router.listedTools().map((tool) => tool.name)).not.toEqual(
      expect.arrayContaining(['repo_read_file', 'repo_edit', 'web_fetch']),
    );
    await expect(router.call('repo_edit', {
      path: 'x', oldText: 'a', newText: 'b',
    })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'invalid_input' } },
    });
  });

  describe('plan is read-only', () => {
    it('is the only read-only mode', () => {
      expect(CHAT_MODES.filter(isReadOnlyMode)).toEqual(['plan']);
    });

    it('denies every write, run, delegation and steering tool, and nothing that only reads', () => {
      const denied = MCP_TOOL_NAMES.filter((tool) => toolPermission('plan', tool) === 'deny');
      expect([...denied].sort()).toEqual([...PLAN_DENIED_DIRECT_TOOLS, 'tm8_act', 'tm8_delegate'].sort());
      for (const reads of ['tm8_overview', 'tm8_read', 'tm8_messages', 'repo_read_file', 'repo_glob', 'repo_grep',
        'git_status', 'git_diff', 'web_fetch', 'web_search', 'search', 'memory_search', 'session_transcript', 'session_tail',
        'skill_catalog', 'doc_create', 'doc_update', 'artifact_create', 'form_create', 'explain_diagram']) {
        expect([reads, toolPermission('plan', reads)]).toEqual([reads, 'allow']);
      }
      expect(exposedToolNames('plan', MCP_TOOL_NAMES)).toEqual(MCP_TOOL_NAMES.filter((t) => !denied.includes(t)));
    });

    it('lets plan read messages but not post them', () => {
      expect(toolPermission('plan', 'tm8_messages', 'messages.list')).toBe('allow');
      expect(toolPermission('plan', 'tm8_messages', 'messages.post')).toBe('deny');
      expect(toolPermission('plan', 'tm8_act', 'entities.create')).toBe('deny');
      expect(toolPermission('build', 'tm8_messages', 'messages.post')).toBe('allow');
    });

    it('refuses a denied call at the router, not just in the listing', async () => {
      const router = new Tm8ToolRouter(transport, { mode: 'plan' });
      const listed = router.listedTools().map((tool) => tool.name);
      for (const name of ['repo_edit', 'tm8_act', 'tm8_delegate', 'python_run']) expect(listed).not.toContain(name);
      for (const [name, args] of [
        ['repo_write', { path: 'x.txt', content: 'no' }],
        ['tm8_act', { operation: 'entities.create' }],
        ['tm8_delegate', {}],
        ['tm8_messages', { operation: 'messages.post' }],
      ] as const) {
        const result = await router.call(name, args);
        expect([name, result.isError]).toEqual([name, true]);
        expect([name, (result.structuredContent as { error: { code: string } }).error.code]).toEqual([name, 'mode_denied']);
      }
    });

    it('still lists the messages directory in plan, without messages.post', async () => {
      const router = new Tm8ToolRouter(transport, { mode: 'plan' });
      const result = await router.call('tm8_messages', {});
      expect(result.isError).not.toBe(true);
      const text = JSON.stringify(result.structuredContent);
      expect(text).toContain('messages.list');
      expect(text).not.toContain('messages.post');
    });
  });
});
