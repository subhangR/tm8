// @tm8/execution — the claude.ai connectors ONE session may use.
//
// A Claude Code session signed in with a claude.ai account can load the
// connectors of that account (Gmail, Drive, Figma…). tm8 keeps every one of
// them out: `--strict-mcp-config` on both harness surfaces (D3, D4, G17, see
// harness-surface.ts). A person may switch some on for one launch, and then
// the session gets exactly those.
//
// HOW, and why not the obvious ways (probed on Claude Code 2.1.319):
//   - `--strict-mcp-config` also stops Claude Code from fetching the account's
//     connectors at all, so a session with a pick runs WITHOUT it.
//   - What keeps everything else out instead is `allowedMcpServers` in the
//     flag-level settings, by ADDRESS (`serverUrl`, the documented form for a
//     claude.ai connector) plus the exact command of each tm8 bridge. A set
//     list blocks whatever is not on it: the other connectors, `~/.claude.json`,
//     a repo's `.mcp.json`, plugin servers, and a connector added tomorrow.
//   - A deny list alone would have to name what to keep out, so a connector
//     nobody has listed yet would be let in. It is used only on top, for a
//     server that shares an address with a chosen connector and would win over
//     it (a plugin's Figma over the account's Figma).
//
// ALLOWLISTS MERGE across settings files, so a repo's own `allowedMcpServers`
// could widen this one. Such a launch is refused (`assertNoWiderAllowlist`).
//
// WHO: the agent acts with the person's own account, so only a person switches
// them on, only for a login that is theirs: their own Agent login, or the
// node's login when they are the node's admin. Never a space's login. A child
// session never inherits them; a resume keeps them only for the same person.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import type { CredentialSource } from './types.js';

/** One connector as Claude Code names it: `claude.ai Gmail` and its address. */
export interface ClaudeConnectorPick {
  name: string;
  url: string;
}

/** The pick as a session carries and records it. Names and addresses, never a secret. */
export interface ClaudeConnectorChoice {
  /** The identity whose account the session acts with. */
  by: string;
  picks: ClaudeConnectorPick[];
}

export const CLAUDE_CONNECTOR_NAME_PREFIX = 'claude.ai ';

/** Env that signs Claude Code in some other way; it then fetches no connectors (documented). */
const OTHER_SIGN_IN = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_PROFILE',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
] as const;

/** Why a login gives a launch no claude.ai connectors. */
export type ClaudeConnectorsUnavailable =
  | 'other-tool'
  | 'space-login'
  | 'not-node-admin'
  | 'not-a-claude-login'
  | 'someone-else';

/** Stored or requested JSON, narrowed; null when it names no connector. */
export function asClaudeConnectorChoice(value: unknown): ClaudeConnectorChoice | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { by, picks } = value as { by?: unknown; picks?: unknown };
  if (typeof by !== 'string' || by === '' || !Array.isArray(picks)) return null;
  const kept = picks.flatMap((pick: unknown): ClaudeConnectorPick[] => {
    const p = pick as { name?: unknown; url?: unknown } | null;
    return typeof p?.name === 'string' && typeof p.url === 'string' && isConnectorPick({ name: p.name, url: p.url })
      ? [{ name: p.name, url: p.url }] : [];
  });
  return kept.length > 0 ? { by, picks: kept } : null;
}

/**
 * An address goes into a list where `*` is a wildcard and `${VAR}` expands, so
 * neither may arrive here: a pick is one https address, spelled out.
 */
export function isConnectorPick(pick: ClaudeConnectorPick): boolean {
  if (!pick.name.startsWith(CLAUDE_CONNECTOR_NAME_PREFIX) || pick.name.trim() !== pick.name) return false;
  if (/[*${}\s]/.test(pick.url)) return false;
  try {
    const url = new URL(pick.url);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hostname !== '';
  } catch {
    return false;
  }
}

/** Whether a launch on this login may use its account's connectors; null when it may. */
export function claudeConnectorsUnavailable(input: {
  agentTool: string;
  /** An operator wrapper or a direct API session: tm8 does not run the plain `claude`. */
  plainClaude: boolean;
  source: CredentialSource;
  /** The launcher's own home, when the session runs on it. */
  memberHome: { apiKey?: string } | null;
  nodeAdmin: boolean;
  env: NodeJS.ProcessEnv;
}): ClaudeConnectorsUnavailable | null {
  if (input.agentTool !== 'claude-code' || !input.plainClaude) return 'other-tool';
  if (input.source === 'space') return 'space-login';
  if (input.source === 'member') return input.memberHome && !input.memberHome.apiKey ? null : 'not-a-claude-login';
  if (!input.nodeAdmin) return 'not-node-admin';
  return OTHER_SIGN_IN.some((name) => (input.env[name] ?? '').trim() !== '') ? 'not-a-claude-login' : null;
}

export const CLAUDE_CONNECTORS_UNAVAILABLE_WORDS: Readonly<Record<ClaudeConnectorsUnavailable, string>> = {
  'other-tool': 'Only a Claude Code session on a Claude model has them.',
  'space-login': 'This session runs on the space’s Claude login. Only your own login has your connectors.',
  'not-node-admin': 'This session runs on the server’s Claude login, which is not yours. Connect your own under Settings → Agent logins.',
  'not-a-claude-login': 'This session runs on an API key, not on a claude.ai login, so it has no connectors.',
  'someone-else': 'They belong to the person who started this session.',
};

/** The two lists of the flag-level settings; see the head of this file. */
export function claudeConnectorSettings(
  picks: readonly ClaudeConnectorPick[],
  bridges: Readonly<Record<string, { command: string; args: readonly string[] }>>,
  shadowedBy: readonly string[] = [],
): { allowedMcpServers: Record<string, unknown>[]; deniedMcpServers?: { serverName: string }[] } {
  return {
    allowedMcpServers: [
      ...picks.map(({ url }) => ({ serverUrl: url })),
      ...Object.values(bridges).map(({ command, args }) => ({ serverCommand: [command, ...args] })),
    ],
    ...(shadowedBy.length > 0 ? { deniedMcpServers: shadowedBy.map((serverName) => ({ serverName })) } : {}),
  };
}

/**
 * A settings file with its own `allowedMcpServers` adds to ours, so the session
 * would get more than was chosen. Returns the first such file, or null.
 */
export function widerAllowlist(configDir: string, workdir: string, home: string = homedir()): string | null {
  const files = [join(configDir, 'settings.json')];
  const stop = resolve(home);
  for (let dir = resolve(workdir); dir !== stop; dir = dirname(dir)) {
    files.push(join(dir, '.claude', 'settings.json'), join(dir, '.claude', 'settings.local.json'));
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) break;
  }
  return files.find((file) => {
    const settings = readJson(file);
    return Array.isArray(settings?.allowedMcpServers) && settings.allowedMcpServers.length > 0;
  }) ?? null;
}

/**
 * Plugin servers at the address of a chosen connector. In a terminal session
 * the plugin's definition wins over the account's connector, and it has its own
 * sign-in, so the chosen connector would silently be missing.
 */
export function pluginServersAt(configDir: string, urls: readonly string[]): string[] {
  const wanted = new Set(urls.map(bareUrl));
  const names: string[] = [];
  for (const { plugin, root } of pluginRoots(configDir)) {
    for (const file of [join(root, '.mcp.json'), join(root, '.claude-plugin', 'plugin.json')]) {
      const json = readJson(file);
      const servers = (json?.mcpServers ?? (file.endsWith('.mcp.json') ? json : null)) as Record<string, unknown> | null;
      if (!servers || typeof servers !== 'object') continue;
      for (const [server, config] of Object.entries(servers)) {
        const url = (config as { url?: unknown } | null)?.url;
        if (typeof url === 'string' && wanted.has(bareUrl(url))) names.push(`plugin:${plugin}:${server}`);
      }
    }
  }
  return [...new Set(names)].sort();
}

const bareUrl = (url: string): string => url.replace(/\/+$/, '').toLowerCase();

/** Every plugin folder of a config home: marketplace installs and the claude.ai-synced ones. */
function pluginRoots(configDir: string): { plugin: string; root: string }[] {
  const out: { plugin: string; root: string }[] = [];
  const installed = readJson(join(configDir, 'plugins', 'installed_plugins.json'))?.plugins;
  for (const [id, installs] of Object.entries((installed ?? {}) as Record<string, unknown>)) {
    for (const install of Array.isArray(installs) ? installs : []) {
      const root = (install as { installPath?: unknown } | null)?.installPath;
      if (typeof root === 'string') out.push({ plugin: id.split('@')[0]!, root });
    }
  }
  const synced = join(configDir, 'plugins', 'synced');
  for (const bucket of dirs(synced)) for (const folder of dirs(join(synced, bucket))) {
    // The folder carries a generation (`sales~g3`), so the name is the plugin's own.
    const root = join(synced, bucket, folder);
    const name = readJson(join(root, '.claude-plugin', 'plugin.json'))?.name;
    if (typeof name === 'string' && name !== '') out.push({ plugin: name, root });
  }
  return out;
}

function dirs(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  } catch {
    return [];
  }
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
