/**
 * `mcp.registry.search` and `mcp.registry.resolve`: the official MCP Registry,
 * read live (contract/mcp-registry.ts has the import rule).
 *
 * LIVE, NOT MIRRORED. The registry holds tens of thousands of entries and a
 * full copy takes over ten minutes to page through; a Space searches it a few
 * times when adding a connector. So each search is one registry request, kept
 * for five minutes, and nothing is stored.
 *
 * Both operations are for a person in Settings (humanOnly): an agent cannot use
 * them to make this node fetch from hosts the registry names. `resolve` sends
 * ONE unauthenticated `initialize` to a remote the registry lists, through the
 * same public-address guard as every connector call, to tell OAuth from no
 * sign-in. It never registers a client or sends a credential.
 */
import { CollabError, mapRegistryServer, McpRegistryResolveResultSchema, McpRegistrySearchResultSchema, MCP_REGISTRY_ORIGIN,
  RegistryEntrySchema, registryItem, hostUnderPublisher, registryPublisher,
  type McpRegistryResolveResult, type McpRegistrySearchResult, type RegistryEntry } from '@tm8/contract';
import { mcpHttp, type McpHttpInput, type McpHttpResult } from '@tm8/integrations';
import type { HandlerRegistry } from '../facade/registry.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';

const PAGE = 30;
const MAX_BODY = 2 * 1024 * 1024;
const CACHE_MS = 5 * 60_000;
const CACHE_KEYS = 200;

export interface RegistryPorts {
  /** The registry fetch. Tests answer it locally; production uses `fetch`. */
  fetch?: typeof fetch;
  /** The probe of a listed remote. Production uses the guarded `mcpHttp`. */
  probe?: (input: McpHttpInput) => Promise<McpHttpResult>;
  now?: () => number;
}

export class McpRegistryClient {
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  constructor(private readonly ports: RegistryPorts = {}) {}

  private now() { return this.ports.now?.() ?? Date.now(); }

  private async get(path: string): Promise<unknown | null> {
    const hit = this.cache.get(path);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.value;
    let response: Response;
    try {
      response = await (this.ports.fetch ?? fetch)(`${MCP_REGISTRY_ORIGIN}${path}`, {
        headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new CollabError('upstream_unavailable', 'The MCP Registry did not answer. Try again in a moment.');
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new CollabError('upstream_unavailable', `The MCP Registry answered HTTP ${response.status}. Try again in a moment.`);
    const text = await readCapped(response);
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new CollabError('upstream_unavailable', 'The MCP Registry sent something that was not JSON.'); }
    if (this.cache.size >= CACHE_KEYS) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(path, { at: this.now(), value });
    return value;
  }

  async search(query: string, cursor: string | null): Promise<McpRegistrySearchResult> {
    const params = new URLSearchParams({ version: 'latest', limit: String(PAGE) });
    if (query) params.set('search', query);
    if (cursor) params.set('cursor', cursor);
    const body = await this.get(`/v0.1/servers?${params}`) as { servers?: unknown[]; metadata?: { nextCursor?: unknown } } | null;
    const items = [];
    for (const raw of body?.servers ?? []) {
      const entry = RegistryEntrySchema.safeParse(raw);
      if (!entry.success || !current(entry.data)) continue;
      items.push(registryItem(entry.data.server, official(entry.data)?.publishedAt));
    }
    const next = body?.metadata?.nextCursor;
    return McpRegistrySearchResultSchema.parse({ items, nextCursor: typeof next === 'string' && next ? next : null });
  }

  async resolve(name: string): Promise<McpRegistryResolveResult> {
    const raw = await this.get(`/v0.1/servers/${encodeURIComponent(name)}/versions/latest`);
    const entry = raw === null ? null : RegistryEntrySchema.safeParse(raw);
    if (!entry?.success || entry.data.server.name !== name) throw new CollabError('not_found', 'The MCP Registry has no server by that name.');
    if (!current(entry.data)) throw new CollabError('not_found', 'The MCP Registry lists that server as removed or deprecated.');
    const { server } = entry.data;
    const item = registryItem(server, official(entry.data)?.publishedAt);
    const mapped = mapRegistryServer(server);
    if ('refusal' in mapped) return McpRegistryResolveResultSchema.parse(item);
    let definition = mapped.definition;
    let signIn: McpRegistryResolveResult['signIn'] = definition.auth.type === 'api_key' ? 'key' : 'none';
    let hostOutsidePublisher: boolean | undefined;
    if (mapped.kind === 'remote' && 'url' in mapped) {
      hostOutsidePublisher = !hostUnderPublisher(mapped.url, registryPublisher(server.name));
      if (mapped.needsAuthProbe) {
        signIn = await this.signIn(mapped.url);
        if (signIn === 'oauth') definition = { ...definition, auth: { type: 'oauth2' } };
      }
    }
    return McpRegistryResolveResultSchema.parse({ ...item, definition: { ...definition, approved: false }, signIn,
      ...(hostOutsidePublisher === undefined ? {} : { hostOutsidePublisher }) });
  }

  /**
   * One unauthenticated `initialize`. A 401 with a Bearer challenge is MCP's
   * OAuth signal (tm8's discovery then follows `resource_metadata`, or the
   * well-known path without it); a bare 401 may just want a token, so it is
   * `unknown`. A JSON-RPC answer means no sign-in.
   */
  private async signIn(url: string): Promise<'oauth' | 'none' | 'unknown'> {
    try {
      const answer = await (this.ports.probe ?? (input => mcpHttp(input)))({
        url, method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-03-26' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
          params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'tm8-registry-check', version: '1' } } }),
      });
      const challenge = Object.entries(answer.headers).find(([name]) => name.toLowerCase() === 'www-authenticate')?.[1] ?? '';
      if (answer.status === 401 && /^\s*bearer\b/i.test(challenge)) return 'oauth';
      if (answer.status >= 200 && answer.status < 300 && /"(result|jsonrpc)"/.test(answer.body)) return 'none';
      return 'unknown';
    } catch {
      return 'unknown';
    }
  }
}

/** The body as text, refused once it passes MAX_BODY bytes, without buffering past the cap. */
async function readCapped(response: Response): Promise<string> {
  const tooBig = () => new CollabError('upstream_unavailable', 'The MCP Registry sent more than tm8 reads.');
  if (Number(response.headers.get('content-length') ?? 0) > MAX_BODY) throw tooBig();
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw tooBig(); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function official(entry: RegistryEntry) { return entry._meta?.['io.modelcontextprotocol.registry/official']; }
/** Only an active, latest version is offered; a record with no registry metadata is not trusted to be either. */
function current(entry: RegistryEntry): boolean {
  const meta = official(entry);
  return meta?.status === 'active' && meta.isLatest !== false;
}

export function registerMcpRegistryHandlers(registry: HandlerRegistry, client = new McpRegistryClient()): void {
  registry.registerAll({
    'mcp.registry.search': requireHumanSession(async ctx => {
      const query = (ctx.query.get('q') ?? '').trim();
      const cursor = ctx.query.get('cursor');
      if (query.length > 100) throw new CollabError('invalid_input', 'Search for 100 characters or fewer.');
      // The registry refuses (422) a search shorter than three characters; say so instead of "unavailable".
      if (query && query.length < 3) throw new CollabError('invalid_input', 'Search for at least 3 characters, or leave the search empty to list recent servers.');
      if (cursor !== null && (cursor.length > 300 || !cursor)) throw new CollabError('invalid_input', 'cursor is not one this search returned');
      return client.search(query, cursor);
    }),
    'mcp.registry.resolve': requireHumanSession(async ctx => {
      const name = (ctx.query.get('name') ?? '').trim();
      if (!/^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/.test(name) || name.length > 200) throw new CollabError('invalid_input', 'name must be a registry server name, such as io.github.owner/server');
      return client.resolve(name);
    }),
  });
}
