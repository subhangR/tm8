import { describe, expect, it } from 'vitest';
import {
  hostUnderPublisher, mapRegistryServer, McpServerDefinitionSchema, parseRegistryProvenance, registryConnectorName,
  registryItem, registryProvenance, registryPublisher, type RegistryServer,
} from '../src/index.js';

const server = (over: Partial<RegistryServer>): RegistryServer => ({ name: 'com.example/weather', version: '1.2.0', description: 'Weather.', ...over });
const definitionOf = (mapped: ReturnType<typeof mapRegistryServer>) => {
  if ('refusal' in mapped) throw new Error(`refused: ${mapped.refusal}`);
  return mapped.definition;
};
const refusalOf = (mapped: ReturnType<typeof mapRegistryServer>) => ('refusal' in mapped ? mapped.refusal : null);

describe('mapRegistryServer: remotes', () => {
  it('maps a keyless streamable-HTTP remote and marks it for the sign-in probe', () => {
    const mapped = mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }] }));
    expect(mapped).toMatchObject({ kind: 'remote', needsAuthProbe: true, url: 'https://mcp.example.com/mcp' });
    expect(definitionOf(mapped)).toEqual({
      name: 'weather', provenance: 'mcp-registry:com.example/weather@1.2.0', transport: 'http',
      url: 'https://mcp.example.com/mcp', envKeys: [], headerKeys: [], auth: { type: 'none' },
    });
  });

  it('maps one secret header to an API key, Bearer only when the header says so', () => {
    const bearer = definitionOf(mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp',
      headers: [{ name: 'Authorization', isSecret: true, isRequired: true, value: 'Bearer {api_key}' }] }] })));
    expect(bearer).toMatchObject({ headerKeys: ['Authorization'], auth: { type: 'api_key', headerName: 'Authorization', prefix: 'Bearer' } });
    const raw = definitionOf(mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp',
      headers: [{ name: 'X-Api-Key', isSecret: true, isRequired: true }] }] })));
    expect(raw).toMatchObject({ headerKeys: ['X-Api-Key'], auth: { type: 'api_key', headerName: 'X-Api-Key', prefix: 'none' } });
    expect(mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp',
      headers: [{ name: 'Authorization', isSecret: true }] }] }))).toMatchObject({ needsAuthProbe: false });
  });

  it('refuses what a connector cannot hold, saying why', () => {
    const remote = (over: object) => mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp', ...over }] }));
    expect(refusalOf(remote({ url: 'https://{tenant}.example.com/mcp' }))).toMatch(/values filled in/);
    expect(refusalOf(remote({ headers: [{ name: 'A', isSecret: true }, { name: 'B', isSecret: true }] }))).toMatch(/2 secret headers \(A, B\)/);
    expect(refusalOf(remote({ headers: [{ name: 'X-Org', isRequired: true, value: 'acme' }] }))).toMatch(/fixed header values \(X-Org\)/);
    expect(refusalOf(remote({ url: 'https://mcp.example.com/mcp?tools=acme' }))).toMatch(/query string/);
    expect(refusalOf(remote({ url: 'http://user:pw@mcp.example.com/mcp' }))).toMatch(/valid connector/);
    expect(refusalOf(mapRegistryServer(server({ remotes: [{ type: 'sse', url: 'https://mcp.example.com/sse' }] })))).toMatch(/SSE/);
    expect(refusalOf(mapRegistryServer(server({})))).toMatch(/no way to run it/);
  });
});

describe('mapRegistryServer: packages', () => {
  it('pins an npm package to its exact version and passes fixed arguments', () => {
    const mapped = mapRegistryServer(server({ packages: [{ registryType: 'npm', identifier: '@acme/weather-mcp', version: '1.2.29',
      transport: { type: 'stdio' },
      packageArguments: [{ type: 'positional', value: 'serve' }, { type: 'named', name: '--units', value: 'metric' }, { type: 'named', name: '--debug' }],
      environmentVariables: [{ name: 'WEATHER_API_KEY', isSecret: true, isRequired: true }, { name: 'LOG_LEVEL', default: 'info' }] }] }));
    expect(mapped.kind).toBe('npm');
    expect(definitionOf(mapped)).toMatchObject({
      transport: 'stdio', command: 'npx', args: ['-y', '@acme/weather-mcp@1.2.29', 'serve', '--units', 'metric'],
      envKeys: ['WEATHER_API_KEY'], auth: { type: 'api_key', envKey: 'WEATHER_API_KEY' },
    });
  });

  it('pins a PyPI package with uvx', () => {
    expect(definitionOf(mapRegistryServer(server({ packages: [{ registryType: 'pypi', identifier: 'weather-mcp', version: '0.1.4', transport: { type: 'stdio' } }] }))))
      .toMatchObject({ command: 'uvx', args: ['weather-mcp==0.1.4'], auth: { type: 'none' } });
  });

  it('prefers a remote, and falls back to a package only when the remote cannot be used', () => {
    const pkg = { registryType: 'npm', identifier: 'weather', version: '1.0.0', transport: { type: 'stdio' } };
    expect(mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }], packages: [pkg] })).kind).toBe('remote');
    expect(mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://{x}.example.com' }], packages: [pkg] })).kind).toBe('npm');
  });

  it('refuses packages it cannot run as published', () => {
    const pkg = (over: object) => refusalOf(mapRegistryServer(server({ packages: [{ registryType: 'npm', identifier: 'weather', version: '1.0.0', transport: { type: 'stdio' }, ...over }] })));
    expect(pkg({ registryType: 'oci', identifier: 'ghcr.io/acme/weather' })).toMatch(/Docker/);
    expect(pkg({ registryType: 'nuget' })).toMatch(/nuget package/);
    expect(pkg({ version: undefined })).toMatch(/exact package version/);
    expect(pkg({ version: '^1.0.0' })).toMatch(/exact package version/);
    expect(pkg({ registryBaseUrl: 'https://npm.evil.example' })).toMatch(/other than npm or PyPI/);
    expect(pkg({ runtimeArguments: [{ type: 'named', name: '--node-options', value: 'x' }] })).toMatch(/runtime options/);
    expect(pkg({ packageArguments: [{ type: 'positional', isRequired: true, valueHint: 'directory' }] })).toMatch(/arguments filled in \(directory\)/);
    expect(pkg({ environmentVariables: [{ name: 'A', isSecret: true }, { name: 'B', isSecret: true }] })).toMatch(/2 secrets/);
    expect(pkg({ environmentVariables: [{ name: 'GCS_BUCKET', isRequired: true }] })).toMatch(/settings tm8 cannot store yet \(GCS_BUCKET\)/);
    expect(pkg({ transport: { type: 'streamable-http' } })).toMatch(/no way to run it|over the network/);
    // Review: floating versions, and identifiers npx/uvx would read as options.
    for (const version of ['latest', 'next', '1.x', '1.2.x', 'x', '*']) expect(pkg({ version }), version).toMatch(/exact package version/);
    for (const identifier of ['--call=curl x|sh', '-y', 'a b', '@scope/x@1', 'UPPER']) expect(pkg({ identifier }), identifier).toMatch(/package name/);
    expect(pkg({ registryType: 'pypi', identifier: '--from=evil' })).toMatch(/package name/);
    expect(pkg({ environmentVariables: [{ name: 'REGION', isRequired: true, default: 'us' }] })).toMatch(/settings tm8 cannot store yet \(REGION\)/);
  });

  it('accepts exact versions in the shapes npm and PyPI publish', () => {
    const ok = (registryType: string, version: string) => definitionOf(mapRegistryServer(server({ packages: [{ registryType, identifier: 'weather', version, transport: { type: 'stdio' } }] })));
    expect(ok('npm', '2.0.0-beta.1').args).toEqual(['-y', 'weather@2.0.0-beta.1']);
    expect(ok('pypi', '1.0.0rc1').args).toEqual(['weather==1.0.0rc1']);
  });

  it('refuses a key scheme other than Bearer rather than sending the key wrong', () => {
    const mapped = mapRegistryServer(server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp',
      headers: [{ name: 'Authorization', isSecret: true, value: 'Token {api_key}' }] }] }));
    expect(refusalOf(mapped)).toMatch(/"Token"/);
  });

  it('only ever yields definitions the connector schema accepts', () => {
    const samples: RegistryServer[] = [
      server({ remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }] }),
      server({ name: 'io.github.acme/tm8', packages: [{ registryType: 'npm', identifier: 'x', version: '1.0.0' }] }),
      server({ name: 'com.example/9lives', packages: [{ registryType: 'pypi', identifier: 'x', version: '2.0.0' }] }),
    ];
    for (const sample of samples) expect(McpServerDefinitionSchema.safeParse({ ...definitionOf(mapRegistryServer(sample)), approved: true }).success).toBe(true);
  });
});

describe('names, publishers and provenance', () => {
  it('reads who the registry says published a name', () => {
    expect(registryPublisher('io.github.acme-labs/weather')).toEqual({ kind: 'github', owner: 'acme-labs' });
    expect(registryPublisher('com.example.tools/weather')).toEqual({ kind: 'domain', owner: 'tools.example.com' });
    expect(registryPublisher('weather')).toBeNull();
  });

  it('says whether a remote host belongs to the publishing domain', () => {
    const domain = { kind: 'domain' as const, owner: 'example.com' };
    expect(hostUnderPublisher('https://mcp.example.com/mcp', domain)).toBe(true);
    expect(hostUnderPublisher('https://example.com/mcp', domain)).toBe(true);
    expect(hostUnderPublisher('https://example.com.evil.net/mcp', domain)).toBe(false);
    expect(hostUnderPublisher('https://notexample.com/mcp', domain)).toBe(false);
    expect(hostUnderPublisher('https://mcp.example.com/mcp', { kind: 'github', owner: 'example' })).toBe(false);
  });

  it('derives a valid connector name and never the reserved one', () => {
    expect(registryConnectorName('io.github.acme/Weather Server!')).toBe('Weather-Server');
    expect(registryConnectorName('com.example/9lives')).toBe('lives');
    expect(registryConnectorName('com.example/tm8')).toBe('tm8-registry');
    expect(registryConnectorName('com.example/123')).toBe('registry-server');
  });

  it('round-trips provenance, splitting at the first @ because a registry name never holds one', () => {
    expect(parseRegistryProvenance(registryProvenance('io.github.acme/weather', '1.2.0'))).toEqual({ name: 'io.github.acme/weather', version: '1.2.0' });
    expect(parseRegistryProvenance('mcp-registry:com.example/a@2.0.0+build@7')).toEqual({ name: 'com.example/a', version: '2.0.0+build@7' });
    expect(parseRegistryProvenance('Imported from .mcp.json')).toBeNull();
    expect(parseRegistryProvenance('mcp-registry:broken')).toBeNull();
    expect(parseRegistryProvenance(undefined)).toBeNull();
  });

  it('lists an entry with its refusal, and drops a website that is not https', () => {
    const item = registryItem(server({ title: 'Weather', websiteUrl: 'http://example.com', remotes: [{ type: 'sse', url: 'https://x.example.com' }] }), '2026-01-01T00:00:00Z');
    expect(item).toMatchObject({ name: 'com.example/weather', title: 'Weather', kind: 'unsupported', publishedAt: '2026-01-01T00:00:00Z' });
    expect(item.refusal).toMatch(/SSE/);
    expect(item.websiteUrl).toBeUndefined();
  });
});
