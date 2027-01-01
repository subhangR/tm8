/** The connectors of a person's own claude.ai account: off everywhere, on one by one, and only for that person. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  asClaudeConnectorChoice, claudeConnectorsUnavailable, isConnectorPick, pluginServersAt, widerAllowlist,
} from '../src/spawn/claude-connectors.js';
import { buildAgentCommand, resolveLaunchConfig, type ResolvedLaunchConfig } from '../src/spawn/manifest.js';

const GMAIL = { name: 'claude.ai Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1' };
const FIGMA = { name: 'claude.ai Figma', url: 'https://mcp.figma.com/mcp' };
const launch = (over: Partial<ResolvedLaunchConfig> = {}): ResolvedLaunchConfig => ({
  mode: 'worker', model: 'claude-opus-5-5', agentTool: 'claude-code', permissionMode: 'bypassPermissions', accessMode: 'fullAccess',
  reasoningEffort: null, credentialSource: null, credentialSources: {} as never, ...over,
} as ResolvedLaunchConfig);
const settingsOf = (command: string) => JSON.parse(/--settings '([^']+)'/.exec(command)![1]!) as Record<string, unknown>;

describe('the command of a session', () => {
  it('without a pick is strict, on both surfaces, and names no connector', () => {
    for (const harnessSurface of ['minimal', 'inherit'] as const) {
      const command = buildAgentCommand(launch({ harnessSurface }), {});
      expect(command).toContain('--strict-mcp-config');
      expect(command).not.toContain('allowedMcpServers');
    }
  });

  it('with a pick is a closed list of exactly the chosen addresses, on both surfaces', () => {
    for (const harnessSurface of ['minimal', 'inherit'] as const) {
      const command = buildAgentCommand(launch({ harnessSurface, harnessChoice: { claudeConnectors: { by: 'me', picks: [GMAIL] } } }), {});
      expect(command).not.toContain('--strict-mcp-config');
      expect(command).toContain('--mcp-config');
      expect(settingsOf(command).allowedMcpServers).toEqual([{ serverUrl: GMAIL.url }]);
      expect(settingsOf(command).deniedMcpServers).toBeUndefined();
    }
  });

  it('keeps the session’s own tm8 connectors, by their exact command', () => {
    const plain = buildAgentCommand(launch({ generalBrowser: { descriptor: { command: 'node', args: ['b.js', '--x'], env: {} } } as never }), {});
    expect(plain).toContain('--strict-mcp-config');
    const command = buildAgentCommand(launch({
      generalBrowser: { descriptor: { command: 'node', args: ['b.js', '--x'], env: {} } } as never,
      harnessChoice: { claudeConnectors: { by: 'me', picks: [GMAIL] } },
    }), {});
    expect(settingsOf(command).allowedMcpServers).toEqual([{ serverUrl: GMAIL.url }, { serverCommand: ['node', 'b.js', '--x'] }]);
  });

  it('turns away a plugin server that would win over a chosen connector', () => {
    const command = buildAgentCommand(launch({ harnessSurface: 'inherit', harnessChoice: { claudeConnectors: { by: 'me', picks: [FIGMA] } } }), {}, {
      connectorShadows: ['plugin:product-management:figma'],
    });
    expect(settingsOf(command).deniedMcpServers).toEqual([{ serverName: 'plugin:product-management:figma' }]);
  });
});

describe('who gets them', () => {
  const context = { teamMember: { id: 't', capabilities: {}, agentTool: 'claude-code', model: 'claude-opus-5-5', mode: 'worker' }, tasks: [], project: null, parentLaunch: null } as never;
  const request = { spaceId: 's', teamMemberId: 't', agentTool: 'claude-code', model: 'claude-opus-5-5' } as never;
  const pick = { by: 'me', picks: [GMAIL] };

  it('comes from the request, beside a harness pick', () => {
    const config = resolveLaunchConfig({ ...(request as object), harnessSurface: 'inherit', claudeConnectors: pick } as never, context, {});
    expect(config.harnessChoice).toEqual({ surface: 'inherit', claudeConnectors: pick });
  });

  it('is never inherited: a child or a session started from another gets none', () => {
    const config = resolveLaunchConfig(request, context, {}, { accessMode: null, permissionMode: null, harnessChoice: { surface: 'inherit', claudeConnectors: pick } } as never);
    expect(config.harnessChoice).toEqual({ surface: 'inherit' });
  });

  it('means nothing to another tool', () => {
    const config = resolveLaunchConfig({ ...(request as object), agentTool: 'codex', model: 'gpt-6.2-sol', claudeConnectors: pick } as never, context, {});
    expect(config.harnessChoice?.claudeConnectors).toBeUndefined();
  });

  const login = { agentTool: 'claude-code', plainClaude: true, source: 'member' as const, memberHome: {}, nodeAdmin: false, env: {} };
  it.each([
    ['their own login', {}, null],
    ['the space’s login', { source: 'space' as const }, 'space-login'],
    ['the server’s login, not its admin', { source: 'node' as const, memberHome: null }, 'not-node-admin'],
    ['the server’s login, its admin', { source: 'node' as const, memberHome: null, nodeAdmin: true }, null],
    ['an API key in the server’s environment', { source: 'node' as const, memberHome: null, nodeAdmin: true, env: { ANTHROPIC_API_KEY: 'x' } }, 'not-a-claude-login'],
    ['their own API key', { memberHome: { apiKey: 'x' } }, 'not-a-claude-login'],
    ['Codex', { agentTool: 'codex' }, 'other-tool'],
  ])('%s', (_name, over, expected) => {
    expect(claudeConnectorsUnavailable({ ...login, ...over })).toBe(expected);
  });
});

describe('what may be named', () => {
  it.each([
    'http://gmailmcp.googleapis.com/mcp', 'https://*.googleapis.com/mcp', 'https://*', 'https://${HOME}/mcp', 'https://a:b@mcp.figma.com', 'not an address',
  ])('refuses %s', (url) => { expect(isConnectorPick({ name: 'claude.ai X', url })).toBe(false); });
  it('refuses a name that is not a claude.ai connector', () => { expect(isConnectorPick({ ...GMAIL, name: 'tm8' })).toBe(false); });
  it('reads a stored pick strictly', () => {
    expect(asClaudeConnectorChoice({ by: 'me', picks: [GMAIL, { name: 'claude.ai All', url: 'https://*' }] })).toEqual({ by: 'me', picks: [GMAIL] });
    expect(asClaudeConnectorChoice({ picks: [GMAIL] })).toBeNull();
    expect(asClaudeConnectorChoice({ by: 'me', picks: [] })).toBeNull();
  });
});

describe('what could widen or hide them', () => {
  const put = (path: string, value: unknown) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, JSON.stringify(value)); };

  it('finds a repo’s own allowlist, up to the git root and no further', () => {
    const root = mkdtempSync(join(tmpdir(), 'cc-'));
    const work = join(root, 'repo', 'packages', 'a');
    mkdirSync(work, { recursive: true });
    mkdirSync(join(root, 'repo', '.git'));
    put(join(root, '.claude', 'settings.json'), { allowedMcpServers: [{ serverUrl: 'https://*' }] });
    expect(widerAllowlist(join(root, 'home'), work, '/nowhere')).toBeNull();
    put(join(root, 'repo', '.claude', 'settings.json'), { allowedMcpServers: [{ serverUrl: 'https://*' }] });
    expect(widerAllowlist(join(root, 'home'), work, '/nowhere')).toBe(join(root, 'repo', '.claude', 'settings.json'));
  });

  it('names the plugin server at the same address, by the plugin’s own name', () => {
    const home = mkdtempSync(join(tmpdir(), 'cc-'));
    const plugin = join(home, 'plugins', 'synced', 'b', 'product-management~g3');
    put(join(plugin, '.claude-plugin', 'plugin.json'), { name: 'product-management' });
    put(join(plugin, '.mcp.json'), { mcpServers: { figma: { type: 'http', url: 'https://mcp.figma.com/mcp/' }, linear: { url: 'https://mcp.linear.app/mcp' } } });
    expect(pluginServersAt(home, [FIGMA.url])).toEqual(['plugin:product-management:figma']);
  });
});
