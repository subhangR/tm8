import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { ProviderCatalog, PROVIDERS, mcpHttp, mcpResult, providerRequestHeaders } from '../src/index.js';

describe('reusable integration runtime', () => {
  it('enables all GitHub toolsets only at its reviewed resource identity', () => {
    expect(providerRequestHeaders('github', 'https://api.githubcopilot.com/mcp/')).toEqual({ 'X-MCP-Toolsets': 'all' });
    for (const resource of ['https://example.com/mcp/', 'https://api.githubcopilot.com/mcp/readonly', 'https://api.githubcopilot.com/mcp/?other=1']) {
      expect(providerRequestHeaders('github', resource)).toEqual({});
    }
    expect(providerRequestHeaders(undefined, 'https://api.githubcopilot.com/mcp/')).toEqual({});
  });
  it('accepts reviewed providers without adding enum cases, rejects duplicate identities', () => {
    const first = PROVIDERS[0];
    if (!first) throw new Error('Missing provider fixture');
    const extra = { ...first, id: 'example', endpoint: 'https://example.com/mcp' };
    expect(new ProviderCatalog([...PROVIDERS, extra]).get('example')?.endpoint).toBe(extra.endpoint);
    expect(() => new ProviderCatalog([extra, extra])).toThrow('Duplicate');
    expect(() => new ProviderCatalog([{ ...extra, endpoint: 'https://user:password@example.com/mcp' }])).toThrow('credentials');
  });

  it('performs real HTTP initialize, discovery and a safe read with SSE framing', async () => {
    const received: string[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const message = JSON.parse(Buffer.concat(chunks).toString());
      received.push(message.method);
      response.setHeader('content-type', 'text/event-stream');
      const result = message.method === 'initialize' ? { protocolVersion: '2025-03-26' }
        : message.method === 'tools/list' ? { tools: [{ name: 'read_status', inputSchema: { type: 'object' } }] }
        : { content: [{ type: 'text', text: 'ok' }] };
      response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 7, result })}\n\n`);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');
    const url = `http://127.0.0.1:${address.port}/mcp`;
    try {
      await expect(mcpHttp({ url, method: 'POST' })).rejects.toThrow('refused');
      const rpc = async (method: string) => mcpResult(await mcpHttp({ url, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 7, method }) }, true), 7);
      expect(await rpc('initialize')).toEqual({ protocolVersion: '2025-03-26' });
      expect(await rpc('tools/list')).toMatchObject({ tools: [{ name: 'read_status' }] });
      expect(await rpc('tools/call')).toMatchObject({ content: [{ text: 'ok' }] });
      expect(received).toEqual(['initialize', 'tools/list', 'tools/call']);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });

  it('does not confuse another response or error body with a tool result', () => {
    const response = { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: '2.0', id: 8, result: 'other' }) };
    expect(() => mcpResult(response, 7)).toThrow('invalid');
    expect(() => mcpResult({ ...response, body: JSON.stringify({ id: 7, error: { message: 'secret' } }) }, 7)).toThrow('MCP upstream request failed');
  });

  it('names a failure by status or code only, never by the provider body', () => {
    const failure = (run: () => unknown) => { try { run(); } catch (error) { return (error as Error).message; } return ''; };
    expect(failure(() => mcpResult({ status: 404, headers: {}, body: 'secret page' }, 1))).toBe('MCP upstream request failed: HTTP 404');
    expect(failure(() => mcpResult({ status: 200, headers: {}, body: JSON.stringify({ id: 1, error: { code: -32601, message: 'secret' } }) }, 1)))
      .toBe('MCP upstream request failed: JSON-RPC error -32601');
    expect(failure(() => mcpResult({ status: 200, headers: {}, body: JSON.stringify({ id: 1, error: { code: 'secret', message: 'secret' } }) }, 1)))
      .toBe('MCP upstream request failed');
  });

  it('reports a refused connection by its errno code', async () => {
    const server = createServer();
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    await new Promise<void>(resolve => server.close(() => resolve()));
    await expect(mcpHttp({ url: `http://127.0.0.1:${address.port}/mcp`, method: 'POST', body: '{}' }, true))
      .rejects.toThrow(/^MCP endpoint unavailable: ECONNREFUSED$/);
  });

  it('reports an unresolvable host by its code, not by the host name', async () => {
    await expect(mcpHttp({ url: 'http://tm8-probe-does-not-exist.invalid/mcp', method: 'POST', body: '{}' }, true))
      .rejects.toThrow(/^MCP endpoint unavailable: (ENOTFOUND|EAI_AGAIN)$/);
  });
});
