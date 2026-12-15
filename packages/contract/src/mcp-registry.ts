/**
 * THE OFFICIAL MCP REGISTRY (registry.modelcontextprotocol.io, data CC0), read
 * live: `mcp.registry.search` lists servers, `mcp.registry.resolve` turns one
 * into a connector definition an admin can add.
 *
 * The registry checks who published a name (GitHub account or domain) and
 * nothing else. It does not review what a server does, so an imported server is
 * an ordinary custom connector: an admin approves it, and a local command still
 * needs the admin's explicit trust.
 *
 * `mapRegistryServer` is the whole import rule, kept pure so it is tested here
 * and shared by the server. It pins the exact published version and refuses,
 * with a reason an admin can read, anything tm8 cannot run as published.
 */
import { z } from 'zod';
import { McpServerDefinitionSchema, type McpServerDefinition } from './mcp.js';

/** Where every registry read goes. The server holds no other registry host. */
export const MCP_REGISTRY_ORIGIN = 'https://registry.modelcontextprotocol.io';

// ---------------------------------------------------------------------------
// The registry's own record (server.json, schema 2025-12-11), read loosely: only
// the fields the import rule uses, and anything else passes through unread.
// ---------------------------------------------------------------------------
const Input = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  isRequired: z.boolean().optional(),
  isSecret: z.boolean().optional(),
  value: z.string().optional(),
  default: z.string().optional(),
  type: z.string().optional(),
  valueHint: z.string().optional(),
}).passthrough();
const Remote = z.object({ type: z.string(), url: z.string(), headers: z.array(Input).optional() }).passthrough();
const Package = z.object({
  registryType: z.string(),
  registryBaseUrl: z.string().optional(),
  identifier: z.string(),
  version: z.string().optional(),
  transport: z.object({ type: z.string() }).passthrough().optional(),
  packageArguments: z.array(Input).optional(),
  runtimeArguments: z.array(Input).optional(),
  environmentVariables: z.array(Input).optional(),
}).passthrough();
export const RegistryServerSchema = z.object({
  name: z.string().min(1).max(200),
  title: z.string().optional(),
  description: z.string().optional(),
  version: z.string().min(1).max(255),
  websiteUrl: z.string().optional(),
  repository: z.object({ url: z.string().optional() }).passthrough().optional(),
  remotes: z.array(Remote).optional(),
  packages: z.array(Package).optional(),
}).passthrough();
export type RegistryServer = z.infer<typeof RegistryServerSchema>;
export const RegistryOfficialMetaSchema = z.object({
  status: z.string(),
  isLatest: z.boolean().optional(),
  publishedAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();
export const RegistryEntrySchema = z.object({
  server: RegistryServerSchema,
  _meta: z.object({ 'io.modelcontextprotocol.registry/official': RegistryOfficialMetaSchema.optional() }).passthrough().optional(),
}).passthrough();
export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;

// ---------------------------------------------------------------------------
// What tm8 serves about a registry server.
// ---------------------------------------------------------------------------
/**
 * Who the registry says published the name. `io.github.<owner>/…` was proved
 * by a GitHub sign-in, a reverse-DNS name (`com.example/…`) by the domain.
 */
export const McpRegistryPublisherSchema = z.object({
  kind: z.enum(['github', 'domain']),
  /** The GitHub account, or the domain written forwards (`example.com`). */
  owner: z.string(),
}).strict();
export type McpRegistryPublisher = z.infer<typeof McpRegistryPublisherSchema>;

/** One server as search lists it: enough to choose, and why it cannot be imported if it cannot. */
export const McpRegistryItemSchema = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  version: z.string(),
  websiteUrl: z.string().optional(),
  publisher: McpRegistryPublisherSchema.nullable(),
  /** How tm8 would run it. */
  kind: z.enum(['remote', 'npm', 'pypi', 'unsupported']),
  /** Absent when tm8 can import it. */
  refusal: z.string().optional(),
  publishedAt: z.string().optional(),
}).strict();
export type McpRegistryItem = z.infer<typeof McpRegistryItemSchema>;

export const McpRegistrySearchResultSchema = z.object({
  items: z.array(McpRegistryItemSchema),
  nextCursor: z.string().nullable(),
}).strict();
export type McpRegistrySearchResult = z.infer<typeof McpRegistrySearchResultSchema>;

export const McpRegistryResolveResultSchema = McpRegistryItemSchema.extend({
  /** The connector to add, pinned to `version`. Absent when `refusal` says why. */
  definition: McpServerDefinitionSchema.optional(),
  /** A remote host that is not under the publisher's domain (shown, never refused). */
  hostOutsidePublisher: z.boolean().optional(),
  /**
   * What connecting asks of a person. `key`: the published key slot. For a
   * remote that publishes none, the server was asked: `oauth` (it answered 401),
   * `none` (it answered), or `unknown` (it did not answer usefully; the
   * connector is added without sign-in and its first check will tell).
   */
  signIn: z.enum(['key', 'oauth', 'none', 'unknown']).optional(),
}).strict();
export type McpRegistryResolveResult = z.infer<typeof McpRegistryResolveResultSchema>;

// ---------------------------------------------------------------------------
// Provenance: how a connector remembers the registry entry and version it came from.
// ---------------------------------------------------------------------------
const PROVENANCE_PREFIX = 'mcp-registry:';
export function registryProvenance(name: string, version: string): string {
  return `${PROVENANCE_PREFIX}${name}@${version}`;
}
/** `{name, version}` for a connector imported from the registry, else null. */
export function parseRegistryProvenance(provenance: string | undefined | null): { name: string; version: string } | null {
  if (!provenance?.startsWith(PROVENANCE_PREFIX)) return null;
  const rest = provenance.slice(PROVENANCE_PREFIX.length);
  // A registry name never holds '@' (it is `namespace/server`), so the FIRST one
  // splits it; a version may hold more ('1.0.0+build@x').
  const at = rest.indexOf('@');
  if (at <= 0 || at === rest.length - 1) return null;
  return { name: rest.slice(0, at), version: rest.slice(at + 1) };
}

// ---------------------------------------------------------------------------
// The import rule.
// ---------------------------------------------------------------------------
export function registryPublisher(name: string): McpRegistryPublisher | null {
  const namespace = name.split('/')[0] ?? '';
  const github = /^io\.github\.([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))$/.exec(namespace);
  if (github) return { kind: 'github', owner: github[1]! };
  const labels = namespace.split('.');
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))) return null;
  return { kind: 'domain', owner: labels.reverse().join('.').toLowerCase() };
}

/** Is `url`'s host the publisher's domain, or under it? GitHub-published names prove no host. */
export function hostUnderPublisher(url: string, publisher: McpRegistryPublisher | null): boolean {
  if (!publisher || publisher.kind !== 'domain') return false;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return host === publisher.owner || host.endsWith(`.${publisher.owner}`);
}

/** A tm8 connector name from the registry name's last part: `io.github.acme/Foo Bar` → `Foo-Bar`. */
export function registryConnectorName(name: string): string {
  const last = name.split('/').pop() ?? name;
  let cleaned = last.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[^A-Za-z]+/, '').replace(/-+$/, '').slice(0, 80);
  if (!cleaned) cleaned = 'registry-server';
  return cleaned.toLowerCase() === 'tm8' ? 'tm8-registry' : cleaned;
}

type Mapped =
  | { kind: 'remote'; definition: Omit<McpServerDefinition, 'approved'>; needsAuthProbe: boolean; url: string }
  | { kind: 'npm' | 'pypi'; definition: Omit<McpServerDefinition, 'approved'> }
  | { kind: McpRegistryItem['kind']; refusal: string };

const names = (inputs: readonly z.infer<typeof Input>[]) => inputs.map(input => input.name ?? '?').join(', ');

function mapRemote(remote: z.infer<typeof Remote>, base: Pick<McpServerDefinition, 'name' | 'provenance'>): Mapped {
  if (/[{}]/.test(remote.url)) return { kind: 'remote', refusal: 'Its address needs values filled in, which tm8 cannot ask for yet.' };
  if (/[?#]/.test(remote.url)) return { kind: 'remote', refusal: 'Its address carries a query string, which a connector address cannot have.' };
  const headers = remote.headers ?? [];
  const secrets = headers.filter(header => header.isSecret);
  if (secrets.length > 1) return { kind: 'remote', refusal: `It needs ${secrets.length} secret headers (${names(secrets)}); tm8 holds one key per connection.` };
  const settings = headers.filter(header => !header.isSecret && header.isRequired);
  if (settings.length) return { kind: 'remote', refusal: `It needs fixed header values (${names(settings)}), which a connector cannot store.` };
  const secret = secrets[0];
  if (secret && (!secret.name || !/^[A-Za-z][A-Za-z0-9-]*$/.test(secret.name))) return { kind: 'remote', refusal: 'Its key header has a name tm8 cannot send.' };
  // tm8 sends a key bare or after "Bearer ". Any other scheme ("Token {key}") would be sent wrong.
  const scheme = secret?.value?.match(/^([^{]*)\{/)?.[1]?.trim();
  if (scheme && !/^bearer$/i.test(scheme)) return { kind: 'remote', refusal: `It expects its key after "${scheme}", a scheme tm8 does not send.` };
  const definition = {
    ...base, transport: 'http' as const, url: remote.url, envKeys: [],
    headerKeys: secret ? [secret.name!] : [],
    auth: secret
      ? { type: 'api_key' as const, headerName: secret.name!,
          prefix: /^bearer\s/i.test(secret.value ?? '') || (secret.name!.toLowerCase() === 'authorization' && !secret.value) ? 'Bearer' as const : 'none' as const }
      : { type: 'none' as const },
  };
  return { kind: 'remote', definition, needsAuthProbe: !secret, url: remote.url };
}

function mapPackage(pkg: z.infer<typeof Package>, base: Pick<McpServerDefinition, 'name' | 'provenance'>): Mapped {
  const kind = pkg.registryType === 'npm' ? 'npm' : pkg.registryType === 'pypi' ? 'pypi' : 'unsupported';
  if (kind === 'unsupported') {
    return { kind, refusal: pkg.registryType === 'oci'
      ? 'It runs as a Docker image, which tm8 does not start.'
      : `It is published as a ${pkg.registryType} package, which tm8 does not run.` };
  }
  if ((pkg.transport?.type ?? 'stdio') !== 'stdio') return { kind, refusal: 'Its package serves over the network rather than as a local command.' };
  // An exact version starts with a number ("1.2.0", "1.0.0rc1", "2.0.0-beta.1"); "latest", "1.x" and ranges float.
  if (!pkg.version || !/^\d+(\.\d+)*([-+]?[0-9A-Za-z][0-9A-Za-z.+-]*)?$/.test(pkg.version)) return { kind, refusal: 'It does not pin an exact package version.' };
  // The identifier lands in npx/uvx argv: a leading '-' would be read as an option, not a package.
  const identifier = kind === 'npm' ? /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/ : /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  if (!pkg.identifier || pkg.identifier.length > 214 || !identifier.test(pkg.identifier)) return { kind, refusal: 'Its package name is not one tm8 will pass to the package runner.' };
  if (pkg.registryBaseUrl && !['https://registry.npmjs.org', 'https://pypi.org'].includes(pkg.registryBaseUrl.replace(/\/+$/, ''))) {
    return { kind, refusal: 'It comes from a package registry other than npm or PyPI.' };
  }
  if (pkg.runtimeArguments?.length) return { kind, refusal: 'It needs runtime options tm8 does not set.' };
  const args: string[] = [];
  for (const arg of pkg.packageArguments ?? []) {
    const fixed = arg.value ?? (arg.isRequired ? arg.default : undefined);
    if (fixed === undefined) {
      if (arg.isRequired) return { kind, refusal: `It needs arguments filled in (${arg.name ?? arg.valueHint ?? 'an argument'}).` };
      continue;
    }
    if (/[{}]/.test(fixed)) return { kind, refusal: `It needs arguments filled in (${arg.name ?? arg.valueHint ?? 'an argument'}).` };
    if (arg.type === 'named') { if (!arg.name) return { kind, refusal: 'It has an argument with no name.' }; args.push(arg.name, fixed); }
    else args.push(fixed);
  }
  const env = pkg.environmentVariables ?? [];
  const secrets = env.filter(variable => variable.isSecret);
  if (secrets.length > 1) return { kind, refusal: `It needs ${secrets.length} secrets (${names(secrets)}); tm8 holds one key per connection.` };
  // tm8 stores no non-secret values, so a required setting cannot be passed, filled in or not.
  const settings = env.filter(variable => !variable.isSecret && variable.isRequired);
  if (settings.length) return { kind, refusal: `It needs settings tm8 cannot store yet (${names(settings)}).` };
  const secret = secrets[0];
  if (secret && (!secret.name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(secret.name))) return { kind, refusal: 'Its key variable has a name tm8 cannot set.' };
  const pinned = kind === 'npm' ? `${pkg.identifier}@${pkg.version}` : `${pkg.identifier}==${pkg.version}`;
  const definition = {
    ...base, transport: 'stdio' as const,
    command: kind === 'npm' ? 'npx' : 'uvx',
    args: kind === 'npm' ? ['-y', pinned, ...args] : [pinned, ...args],
    envKeys: secret ? [secret.name!] : [], headerKeys: [],
    auth: secret ? { type: 'api_key' as const, envKey: secret.name! } : { type: 'none' as const },
  };
  return { kind, definition };
}

/**
 * How tm8 would run `server`: a remote it can reach, else a local package. A
 * remote is preferred, because it runs no code on tm8's machine. `needsAuthProbe`
 * marks a remote that declares no key: only asking it can tell "no sign-in"
 * from "OAuth", which `mcp.registry.resolve` does.
 */
export function mapRegistryServer(server: RegistryServer): Mapped {
  const base = { name: registryConnectorName(server.name), provenance: registryProvenance(server.name, server.version) };
  const remotes = server.remotes ?? [];
  const http = remotes.find(remote => remote.type === 'streamable-http');
  let mapped: Mapped | null = null;
  if (http) mapped = mapRemote(http, base);
  if (!mapped || 'refusal' in mapped) {
    const stdio = (server.packages ?? []).find(pkg => (pkg.transport?.type ?? 'stdio') === 'stdio' && ['npm', 'pypi'].includes(pkg.registryType));
    const fallback = stdio ?? server.packages?.[0];
    if (fallback) {
      const local = mapPackage(fallback, base);
      if (!mapped || !('refusal' in local)) mapped = local;
    }
  }
  if (!mapped) {
    return { kind: 'unsupported', refusal: remotes.length
      ? 'It only offers the older SSE transport, which tm8 does not connect to.'
      : 'It publishes no way to run it.' };
  }
  if ('refusal' in mapped) return mapped;
  const checked = McpServerDefinitionSchema.safeParse({ ...mapped.definition, approved: false });
  if (!checked.success) return { kind: mapped.kind, refusal: 'Its published settings do not make a valid connector.' };
  return mapped;
}

/** The search listing for one registry entry. */
export function registryItem(server: RegistryServer, publishedAt?: string): McpRegistryItem {
  const mapped = mapRegistryServer(server);
  return {
    name: server.name,
    title: (server.title?.trim() || server.name).slice(0, 200),
    description: (server.description ?? '').slice(0, 500),
    version: server.version,
    ...(server.websiteUrl && /^https:\/\//.test(server.websiteUrl) ? { websiteUrl: server.websiteUrl } : {}),
    publisher: registryPublisher(server.name),
    kind: mapped.kind,
    ...('refusal' in mapped ? { refusal: mapped.refusal } : {}),
    ...(publishedAt ? { publishedAt } : {}),
  };
}
