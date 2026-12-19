import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DIRECT_API_KEY_ENV,
  DirectApiHarnessAdapter,
  type HarnessSession,
  type LaunchMaterial,
} from '../src/runtime/index.js';
import { DirectApiClient, modelIdentity, providerErrorDetail } from '../src/runtime/provider-responses.js';
import { McpStdioClient } from '../src/runtime/mcp-stdio-client.js';
import { command, config, input, Recorder } from './harness-test-support.js';

const fakeMcp = fileURLToPath(new URL('./fixtures/fake-mcp-server.mjs', import.meta.url));

/** A scripted provider: each request takes the next reply. A reply is SSE events or an HTTP error. */
type Reply = { events: Record<string, unknown>[] } | { status: number; body: string } | { hang: true };

let root: string;
let server: Server;
let baseUrl: string;
let replies: Reply[];
let requests: { headers: IncomingMessage['headers']; body: Record<string, unknown> }[];
let sessions: HarnessSession[];

function sse(res: ServerResponse, events: Record<string, unknown>[]) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of events) res.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

const completed = (usage = { input_tokens: 10, output_tokens: 5 }) => ({ type: 'response.completed', response: { status: 'completed', usage } });
const textReply = (text: string): Reply => ({ events: [
  { type: 'response.output_text.delta', item_id: 'msg1', delta: text.slice(0, 3) },
  { type: 'response.output_text.delta', item_id: 'msg1', delta: text.slice(3) },
  { type: 'response.output_item.done', item: { type: 'message', id: 'msg1', role: 'assistant', content: [{ type: 'output_text', text }] } },
  completed(),
] });
const callReply = (name: string, args: Record<string, unknown>, callId = 'call1'): Reply => ({ events: [
  { type: 'response.output_item.done', item: { type: 'function_call', id: 'fc1', call_id: callId, name, arguments: JSON.stringify(args) } },
  completed(),
] });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tm8-direct-api-'));
  replies = [];
  requests = [];
  sessions = [];
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      requests.push({ headers: req.headers, body: JSON.parse(raw || '{}') });
      const reply = replies.shift() ?? { status: 500, body: '{"error":"no scripted reply"}' };
      if ('hang' in reply) return;
      if ('status' in reply) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(reply.body);
      } else sse(res, reply.events);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/v1`;
});

afterEach(async () => {
  await Promise.all(sessions.map((s) => s.close('shutdown')));
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});

function material(env: Record<string, string> = {}): LaunchMaterial {
  return {
    harness: 'api',
    command: process.execPath,
    argvPrefix: [],
    cwd: root,
    modelConfigDir: root,
    env: { [DIRECT_API_KEY_ENV]: 'xai-test-key-0000000000000000', GH_TOKEN: 'gh-visible-to-tools', ...env },
    instructionText: 'trusted policy',
    providerConfig: {},
    mcpConfigPath: join(root, 'mcp.json'),
    mcpServers: [{
      name: 'tm8', command: process.execPath, args: [fakeMcp], cwd: root,
      env: { FAKE_MCP_ENV_OUT: join(root, 'mcp-env.json') },
    }],
    nativeTools: [],
    allowedTools: ['mcp__tm8__echo', 'mcp__tm8__fail', 'mcp__tm8__slow'],
  };
}

async function open(provider: 'grok' | 'moonshot' = 'grok', m = material()) {
  const data = input(m);
  const runtimeConfig = config('api', { target: { harness: 'api', provider, model: 'grok-4.6', reasoningEffort: provider === 'grok' ? 'high' : null, serviceTier: null } });
  const session = await new DirectApiHarnessAdapter({ nodeId: 'node1', baseUrlFor: () => baseUrl }).open({ ...data, config: runtimeConfig });
  sessions.push(session);
  return { session, runtimeConfig, record: new Recorder(session) };
}

describe('direct provider runner', () => {
  it('streams an answer from the provider itself, with the member key as a bearer and no CLI in between', async () => {
    replies.push(textReply('Hello there'));
    const { session, runtimeConfig, record } = await open();
    expect(await session.submit(command(runtimeConfig, 'say hi'))).toMatchObject({ delivery: 'sent' });
    await record.terminal();
    const text = record.events.filter((e) => e.payload.kind === 'text').map((e) => (e.payload as { text: string }).text).join('');
    expect(text).toBe('Hello there');
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({ outcome: 'completed' });
    const [request] = requests;
    expect(request!.headers.authorization).toBe('Bearer xai-test-key-0000000000000000');
    expect(request!.body).toMatchObject({ model: 'grok-4.6', instructions: `${modelIdentity('grok', 'grok-4.6')}\n\ntrusted policy`, stream: true, store: false, reasoning: { effort: 'high' } });
    // xAI's own hosted search tools; only function tools besides them, never Codex namespaces.
    const tools = request!.body.tools as { type: string; name?: string }[];
    expect(tools.filter((t) => t.type !== 'function').map((t) => t.type)).toEqual(['web_search', 'x_search']);
    expect(tools.filter((t) => t.type === 'function').map((t) => t.name).sort()).toEqual(['mcp__tm8__echo', 'mcp__tm8__fail', 'mcp__tm8__slow']);
    expect(record.events.find((e) => e.payload.kind === 'usage')?.payload).toMatchObject({ usage: { inputTokens: 10, outputTokens: 5 } });
  });

  it('sends streamed reasoning as one thinking block per reasoning item, not one per token', async () => {
    replies.push({ events: [
      ...['Let ', 'me ', 'think', '.'].map((delta) => ({ type: 'response.reasoning_summary_text.delta', item_id: 'rs1', delta })),
      ...['Second ', 'pass'].map((delta) => ({ type: 'response.reasoning_summary_text.delta', item_id: 'rs2', delta })),
      ...textReply('Done').events,
    ] });
    const { session, runtimeConfig, record } = await open('moonshot');
    await session.submit(command(runtimeConfig, 'think'));
    await record.terminal();
    const thinking = record.events.filter((e) => e.payload.kind === 'thinking').map((e) => (e.payload as { text: string }).text);
    expect(thinking).toEqual(['Let me think.', 'Second pass']);
  });

  it('runs a tool the model calls through MCP and sends its output back in the same turn', async () => {
    replies.push(callReply('mcp__tm8__echo', { text: 'ping' }), textReply('Tool said echo:ping'));
    const { session, runtimeConfig, record } = await open();
    await session.submit(command(runtimeConfig, 'use the tool'));
    await record.terminal();
    expect(requests).toHaveLength(2);
    const followUp = requests[1]!.body.input as Record<string, unknown>[];
    expect(followUp.at(-1)).toEqual({ type: 'function_call_output', call_id: 'call1', output: 'echo:ping' });
    const tools = record.events.filter((e) => e.payload.kind === 'tool').map((e) => (e.payload as { tool: { state: string; name: string; origin: string; result: unknown } }).tool);
    expect(tools.map((t) => t.state)).toEqual(['running', 'completed']);
    expect(tools.at(-1)).toMatchObject({ name: 'mcp__tm8__echo', origin: 'mcp', result: 'echo:ping' });
    expect(record.events.find((e) => e.payload.kind === 'usage')?.payload).toMatchObject({ usage: { inputTokens: 20, outputTokens: 10 } });
  });

  it('keeps history across turns and sends Moonshot only its own hosted search, with no reasoning effort', async () => {
    replies.push(textReply('first'), textReply('second'));
    const { session, runtimeConfig, record } = await open('moonshot');
    await session.submit(command(runtimeConfig, 'one', 1));
    await record.terminal(1);
    await session.submit(command(runtimeConfig, 'two', 2));
    await record.terminal(2);
    const second = requests[1]!.body;
    expect(second.reasoning).toBeUndefined();
    expect((second.tools as { type: string }[]).filter((t) => t.type !== 'function').map((t) => t.type)).toEqual(['web_search']);
    expect((second.input as { role?: string; content?: { text: string }[] }[]).filter((i) => i.role === 'user')
      .map((i) => i.content?.[0]?.text)).toEqual(['one', 'two']);
    expect((second.input as Record<string, unknown>[])[0]).toEqual({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'one' }] });
  });

  it('names the provider and its reason when a request is refused, and redacts secrets in it', async () => {
    replies.push({ status: 400, body: JSON.stringify({ error: 'tools[2].type: unknown variant `namespace` for key xai-AAAAAAAAAAAAAAAAAAAAAAAAAAAA' }) });
    const { session, runtimeConfig, record } = await open();
    await session.submit(command(runtimeConfig, 'say hi'));
    await record.terminal();
    const failure = record.events.find((e) => e.payload.kind === 'failure')?.payload as { failure: { safeMessage: string; code: string } };
    expect(failure.failure.code).toBe('provider_error');
    expect(failure.failure.safeMessage).toContain('Grok (xAI) refused the request (400)');
    expect(failure.failure.safeMessage).toContain('unknown variant `namespace`');
    expect(failure.failure.safeMessage).not.toContain('xai-AAAA');
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({ outcome: 'failed' });
  });

  it('reports a rejected key as a credential problem', async () => {
    replies.push({ status: 401, body: '{"error":"Incorrect API key provided"}' });
    const { session, runtimeConfig, record } = await open();
    await session.submit(command(runtimeConfig, 'say hi'));
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'failure')?.payload).toMatchObject({ failure: { code: 'credential_unavailable' } });
  });

  it('cancels a running turn, including a tool call in flight', async () => {
    replies.push(callReply('mcp__tm8__slow', {}));
    const { session, runtimeConfig, record } = await open();
    const turn = command(runtimeConfig, 'slow please');
    await session.submit(turn);
    await record.until((events) => events.some((e) => e.payload.kind === 'tool'));
    expect(await session.cancel(turn.attempt, 'user')).toMatchObject({ disposition: 'requested' });
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({ outcome: 'interrupted' });
  });

  it('starts tool servers at open but lists their tools at the first send, after dispatch, and only once', async () => {
    // A connector answers a chat runtime only after dispatch, so listing at
    // open failed every chat that had one selected.
    replies.push(textReply('first'), textReply('second'));
    const log = join(root, 'mcp-log');
    const m = material();
    const { session, runtimeConfig, record } = await open('grok', { ...m, mcpServers: m.mcpServers.map((s) => ({ ...s, env: { ...s.env, FAKE_MCP_LOG: log } })) });
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual(['initialize']);
    await session.submit(command(runtimeConfig, 'one', 1));
    await record.terminal(1);
    await session.submit(command(runtimeConfig, 'two', 2));
    await record.terminal(2);
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual(['initialize', 'tools/list']);
    for (const request of requests) {
      expect((request.body.tools as { name?: string }[]).flatMap((t) => (t.name ? [t.name] : [])))
        .toEqual(['mcp__tm8__echo', 'mcp__tm8__fail', 'mcp__tm8__slow']);
    }
  });

  it('fails the turn, not the open, when a tool server will not list its tools, and lists afresh next turn', async () => {
    replies.push(textReply('second'));
    const m = material();
    const { session, runtimeConfig, record } = await open('grok', { ...m, mcpServers: m.mcpServers.map((s) => ({ ...s, env: { ...s.env, FAKE_MCP_LIST_FAILS: '1' } })) });
    await session.submit(command(runtimeConfig, 'one', 1));
    await record.terminal(1);
    expect(requests).toHaveLength(0);
    expect(record.events.find((e) => e.payload.kind === 'failure')?.payload).toMatchObject({
      failure: { code: 'spawn_failed', stage: 'stream', safeMessage: 'The tm8 tool server did not list its tools.' },
    });
    await session.submit(command(runtimeConfig, 'two', 2));
    await record.terminal(2);
    expect(requests).toHaveLength(1);
    expect((requests[0]!.body.tools as { name?: string }[]).flatMap((t) => (t.name ? [t.name] : [])))
      .toEqual(['mcp__tm8__echo', 'mcp__tm8__fail', 'mcp__tm8__slow']);
  });

  it('answers without a tool server that will not start, and tells the model it is missing', async () => {
    replies.push(textReply('Hello there'));
    const base = material();
    const { session, runtimeConfig, record } = await open('grok', {
      ...base,
      // The browser exits at start in a chat that has no WhatsApp requester.
      mcpServers: [{ name: 'browser', command: process.execPath, args: ['-e', 'process.exit(1)'], cwd: root, env: {} }, ...base.mcpServers],
      allowedTools: [...base.allowedTools, 'mcp__browser__*'],
    });
    await session.submit(command(runtimeConfig, 'who are you'));
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({ outcome: 'completed' });
    const tools = requests[0]!.body.tools as { type: string; name?: string }[];
    expect(tools.filter((t) => t.type === 'function').map((t) => t.name).sort()).toEqual(['mcp__tm8__echo', 'mcp__tm8__fail', 'mcp__tm8__slow']);
    expect(requests[0]!.body.instructions).toContain('could not start in this chat: browser.');
  });

  it("still refuses to open without tm8's own tool server", async () => {
    const base = material();
    await expect(open('grok', { ...base, mcpServers: [{ ...base.mcpServers[0]!, args: ['-e', 'process.exit(1)'] }] }))
      .rejects.toMatchObject({ failure: { code: 'spawn_failed', stage: 'open', safeMessage: 'The tm8 tool server could not start.' } });
  });

  it('never hands the provider key to tool servers, and refuses to open without one', async () => {
    replies.push(textReply('ok'));
    await open();
    const envNames = JSON.parse(await readFile(join(root, 'mcp-env.json'), 'utf8')) as string[];
    expect(envNames).not.toContain(DIRECT_API_KEY_ENV);
    expect(envNames).toContain('GH_TOKEN');
    const keyless = material({ [DIRECT_API_KEY_ENV]: ' ' });
    await expect(new DirectApiHarnessAdapter({ nodeId: 'node1', baseUrlFor: () => baseUrl })
      .open({ ...input(keyless), config: config('api', { target: { harness: 'api', provider: 'grok', model: 'grok-4.6', reasoningEffort: null, serviceTier: null } }) }))
      .rejects.toMatchObject({ failure: { code: 'credential_unavailable' } });
  });

  it('refuses a provider with no direct route', async () => {
    await expect(new DirectApiHarnessAdapter({ nodeId: 'node1' })
      .open({ ...input(material()), config: config('api', { target: { harness: 'api', provider: 'openai', model: 'gpt', reasoningEffort: null, serviceTier: null } }) }))
      .rejects.toMatchObject({ failure: { code: 'invalid_config' } });
  });
});

describe('DirectApiClient', () => {
  const noTools = async () => ({ text: '', isError: false });

  it('shows provider-hosted searches as steps and treats a failed tool as data for the model', async () => {
    replies.push(
      { events: [{ type: 'response.output_item.done', item: { type: 'web_search_call', id: 'ws1', status: 'completed', action: { query: 'news' } } },
        { type: 'response.output_item.done', item: { type: 'function_call', id: 'f', call_id: 'c9', name: 'broken', arguments: '{}' } }, completed()] },
      textReply('done'),
    );
    const events: unknown[] = [];
    const client = new DirectApiClient({ provider: 'grok', apiKey: 'k', model: 'm', reasoningEffort: null, instructions: '', tools: [],
      executeTool: async () => { throw new Error('tool exploded'); }, onEvent: (e) => events.push(e), baseUrl });
    expect(await client.runTurn('hi', new AbortController().signal)).toBe('completed');
    expect(events).toContainEqual(expect.objectContaining({ kind: 'tool', name: 'web_search', hosted: true, state: 'completed' }));
    expect(events).toContainEqual(expect.objectContaining({ kind: 'tool', name: 'broken', state: 'failed', result: 'tool exploded' }));
    expect((requests[1]!.body.input as unknown[]).at(-1)).toEqual({ type: 'function_call_output', call_id: 'c9', output: 'tool exploded' });
  });

  it('stops a turn that never stops calling tools, and drops the failed turn from history', async () => {
    for (let i = 0; i < 3; i++) replies.push(callReply('loop', {}, `c${i}`));
    replies.push(textReply('fresh'));
    const client = new DirectApiClient({ provider: 'grok', apiKey: 'k', model: 'm', reasoningEffort: null, instructions: '', tools: [],
      executeTool: noTools, onEvent: () => {}, baseUrl, maxSteps: 3 });
    await expect(client.runTurn('loop forever', new AbortController().signal)).rejects.toThrow('kept calling tools past 3 rounds');
    await client.runTurn('next', new AbortController().signal);
    expect(requests.at(-1)!.body.input).toEqual([{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'next' }] }]);
  });

  it('fails a stream that ends without a completion event', async () => {
    replies.push({ events: [{ type: 'response.output_text.delta', item_id: 'm', delta: 'half' }] });
    const client = new DirectApiClient({ provider: 'moonshot', apiKey: 'k', model: 'm', reasoningEffort: null, instructions: '', tools: [],
      executeTool: noTools, onEvent: () => {}, baseUrl });
    await expect(client.runTurn('hi', new AbortController().signal)).rejects.toThrow('Kimi (Moonshot) ended the response before finishing it');
  });

  it('extracts and caps provider error text', () => {
    expect(providerErrorDetail('{"error":{"message":"bad model"}}')).toBe('bad model');
    expect(providerErrorDetail('plain  text\nbody')).toBe('plain text body');
    expect(providerErrorDetail('x'.repeat(1000))).toHaveLength(300);
    expect(providerErrorDetail('key opaque-session-key-123 rejected', ['opaque-session-key-123'])).toBe('key [credential-redacted] rejected');
    expect(providerErrorDetail('bad gsk_ABCDEFGHIJKLMNOPQRST')).toBe('bad [credential-redacted]');
  });
});

describe('McpStdioClient', () => {
  it('lists tools, calls them and reports tool errors', async () => {
    const client = new McpStdioClient({ name: 'fake', command: process.execPath, args: [fakeMcp], env: {}, cwd: null }, process.env);
    try {
      await client.initialize();
      expect((await client.listTools()).map((t) => t.name)).toEqual(['echo', 'fail', 'slow']);
      expect(await client.callTool('echo', { text: 'a' })).toEqual({ text: 'echo:a', isError: false });
      expect(await client.callTool('fail', {})).toEqual({ text: 'it broke', isError: true });
      await expect(client.callTool('nope', {})).rejects.toThrow('unknown tool nope');
    } finally {
      await client.close();
    }
  });
});

describe('CitationFilter', () => {
  it('drops inline search citations, even when a link is split across deltas, and keeps ordinary links', async () => {
    const { CitationFilter } = await import('../src/runtime/provider-responses.js');
    const f = new CitationFilter();
    const out = ['Nvidia paused shipments', ' [[', '1]](https://tech', 'crunch.com/a) and', ' see [docs](https://x.dev) [2](https://a.b/c).', ' Done [3'].map(d => f.feed(d)).join('') + f.end();
    expect(out).toBe('Nvidia paused shipments and see [docs](https://x.dev). Done [3');
  });
});
