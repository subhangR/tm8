import { describe, expect, it } from 'vitest';
import { McpRegistryClient } from '../../src/mcp/registry.js';

const meta = (over: object = {}) => ({ 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true, publishedAt: '2026-11-01T00:00:00Z', ...over } });
const remote = (name: string, url: string, extra: object = {}) => ({ server: { name, version: '1.0.0', description: 'd', remotes: [{ type: 'streamable-http', url, ...extra }] }, _meta: meta() });

function registry(routes: Record<string, unknown>, status = 200) {
  const seen: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    seen.push(url);
    const path = url.slice('https://registry.modelcontextprotocol.io'.length);
    if (!(path in routes)) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(routes[path]), { status });
  }) as typeof fetch;
  return { fetchImpl, seen };
}

describe('McpRegistryClient.search', () => {
  it('asks for the latest versions only, drops removed ones, and says which it cannot import', async () => {
    const { fetchImpl, seen } = registry({
      '/v0.1/servers?version=latest&limit=30&search=weather': { servers: [
        remote('com.example/weather', 'https://mcp.example.com/mcp'),
        { ...remote('com.example/old', 'https://old.example.com/mcp'), _meta: meta({ status: 'deleted' }) },
        { server: { name: 'com.example/sse', version: '2.0.0', remotes: [{ type: 'sse', url: 'https://sse.example.com' }] }, _meta: meta() },
        { not: 'a record' },
      ], metadata: { nextCursor: 'com.example/sse:2.0.0' } },
    });
    const result = await new McpRegistryClient({ fetch: fetchImpl }).search('weather', null);
    expect(seen).toEqual(['https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=30&search=weather']);
    expect(result.nextCursor).toBe('com.example/sse:2.0.0');
    expect(result.items.map(item => [item.name, item.kind, item.refusal ?? null])).toEqual([
      ['com.example/weather', 'remote', null],
      ['com.example/sse', 'unsupported', expect.stringMatching(/SSE/)],
    ]);
  });

  it('answers a repeat search from memory for five minutes, then asks again', async () => {
    let now = 0;
    const { fetchImpl, seen } = registry({ '/v0.1/servers?version=latest&limit=30&search=x': { servers: [], metadata: {} } });
    const client = new McpRegistryClient({ fetch: fetchImpl, now: () => now });
    await client.search('x', null); now += 4 * 60_000; await client.search('x', null);
    expect(seen).toHaveLength(1);
    now += 2 * 60_000; await client.search('x', null);
    expect(seen).toHaveLength(2);
  });

  it('says the registry is unavailable, in words, when it fails', async () => {
    const { fetchImpl } = registry({ '/v0.1/servers?version=latest&limit=30': {} }, 503);
    await expect(new McpRegistryClient({ fetch: fetchImpl }).search('', null)).rejects.toMatchObject({ code: 'upstream_unavailable', message: expect.stringMatching(/HTTP 503/) });
    const down = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    await expect(new McpRegistryClient({ fetch: down }).search('', null)).rejects.toMatchObject({ code: 'upstream_unavailable' });
  });
});

describe('McpRegistryClient body cap', () => {
  it('refuses a body past 2 MiB, by header or while reading', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024 + 1);
    const declared = (async () => new Response('{}', { headers: { 'content-length': String(big.length) } })) as typeof fetch;
    await expect(new McpRegistryClient({ fetch: declared }).search('', null)).rejects.toMatchObject({ code: 'upstream_unavailable', message: expect.stringMatching(/more than/) });
    const streamed = (async () => new Response(new Blob([big]).stream())) as typeof fetch;
    await expect(new McpRegistryClient({ fetch: streamed }).search('', null)).rejects.toMatchObject({ code: 'upstream_unavailable', message: expect.stringMatching(/more than/) });
  });
});

describe('McpRegistryClient.resolve', () => {
  const path = (name: string) => `/v0.1/servers/${encodeURIComponent(name)}/versions/latest`;

  it('asks a keyless remote once: 401 makes it an OAuth connector', async () => {
    const probes: string[] = [];
    const { fetchImpl } = registry({ [path('com.example/weather')]: remote('com.example/weather', 'https://mcp.example.com/mcp') });
    const client = new McpRegistryClient({ fetch: fetchImpl, probe: async input => { probes.push(`${input.method} ${input.url}`); return { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"' }, body: '' }; } });
    const resolved = await client.resolve('com.example/weather');
    expect(probes).toEqual(['POST https://mcp.example.com/mcp']);
    expect(resolved).toMatchObject({ signIn: 'oauth', hostOutsidePublisher: false,
      definition: { name: 'weather', transport: 'http', url: 'https://mcp.example.com/mcp', auth: { type: 'oauth2' }, approved: false,
        provenance: 'mcp-registry:com.example/weather@1.0.0' } });
  });

  it('does not call a bare 401 OAuth: it may only want a token', async () => {
    const { fetchImpl } = registry({ [path('com.example/weather')]: remote('com.example/weather', 'https://mcp.example.com/mcp') });
    const resolved = await new McpRegistryClient({ fetch: fetchImpl, probe: async () => ({ status: 401, headers: {}, body: '' }) }).resolve('com.example/weather');
    expect(resolved).toMatchObject({ signIn: 'unknown', definition: { auth: { type: 'none' } } });
  });

  it('marks an open remote as needing no sign-in, and one that does not answer as unknown', async () => {
    const { fetchImpl } = registry({ [path('com.example/open')]: remote('com.example/open', 'https://other.host.net/mcp') });
    const open = await new McpRegistryClient({ fetch: fetchImpl, probe: async () => ({ status: 200, headers: {}, body: '{"jsonrpc":"2.0","id":1,"result":{}}' }) }).resolve('com.example/open');
    expect(open).toMatchObject({ signIn: 'none', hostOutsidePublisher: true, definition: { auth: { type: 'none' } } });
    const silent = await new McpRegistryClient({ fetch: fetchImpl, probe: async () => { throw new Error('MCP endpoint refused'); } }).resolve('com.example/open');
    expect(silent).toMatchObject({ signIn: 'unknown', definition: { auth: { type: 'none' } } });
  });

  it('does not probe a server that publishes its key slot, nor a local package', async () => {
    const { fetchImpl } = registry({
      [path('com.example/keyed')]: remote('com.example/keyed', 'https://mcp.example.com/mcp', { headers: [{ name: 'X-Api-Key', isSecret: true }] }),
      [path('io.github.acme/files')]: { server: { name: 'io.github.acme/files', version: '0.3.0', packages: [{ registryType: 'npm', identifier: '@acme/files', version: '0.3.0', transport: { type: 'stdio' } }] }, _meta: meta() },
    });
    const client = new McpRegistryClient({ fetch: fetchImpl, probe: async () => { throw new Error('must not probe'); } });
    expect(await client.resolve('com.example/keyed')).toMatchObject({ signIn: 'key', definition: { auth: { type: 'api_key', headerName: 'X-Api-Key' } } });
    const local = await client.resolve('io.github.acme/files');
    expect(local).toMatchObject({ kind: 'npm', signIn: 'none', definition: { command: 'npx', args: ['-y', '@acme/files@0.3.0'] } });
    expect(local.hostOutsidePublisher).toBeUndefined();
  });

  it('returns the refusal and no definition for a server tm8 cannot run', async () => {
    const { fetchImpl } = registry({ [path('com.example/sse')]: { server: { name: 'com.example/sse', version: '1.0.0', remotes: [{ type: 'sse', url: 'https://x.example.com' }] }, _meta: meta() } });
    const resolved = await new McpRegistryClient({ fetch: fetchImpl }).resolve('com.example/sse');
    expect(resolved.refusal).toMatch(/SSE/);
    expect(resolved.definition).toBeUndefined();
  });

  it('refuses a name the registry does not have, or no longer lists as current', async () => {
    const { fetchImpl } = registry({ [path('com.example/gone')]: { ...remote('com.example/gone', 'https://x.example.com/mcp'), _meta: meta({ status: 'deprecated' }) } });
    const client = new McpRegistryClient({ fetch: fetchImpl });
    await expect(client.resolve('com.example/missing')).rejects.toMatchObject({ code: 'not_found' });
    await expect(client.resolve('com.example/gone')).rejects.toMatchObject({ code: 'not_found', message: expect.stringMatching(/deprecated/) });
  });
});
