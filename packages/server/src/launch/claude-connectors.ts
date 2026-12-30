/**
 * `launch.claudeConnectors` — the connectors of the caller's OWN claude.ai
 * account, with the state a session would find them in, for the launch dialog.
 *
 * ASKED OF CLAUDE CODE ITSELF, and not with `claude mcp list`. That command
 * says "Connected" for connectors a session then cannot open (measured on
 * 2.1.319: Google Drive, Calendar, Docs and four more). The control request
 * `mcp_status` answers what a session gets, tools counted, without a model
 * turn. It is what the Agent SDK's `mcpServerStatus()` sends.
 *
 * SLOW, SO REMEMBERED. Connecting them takes about ten seconds. The first ask
 * starts the check and answers at once with `checking: true`; the dialog asks
 * again until it is done. An answer older than `FRESH_MS` is still given, with
 * its age, while a new check runs. In memory only, one entry per login.
 *
 * NO SECRET PASSES HERE. Claude Code reads its own login; this reads names,
 * addresses, states and tool counts from its answer and nothing else.
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CollabError, type ClaudeConnectorState, type ClaudeConnectorsView } from '@tm8/contract';
import { CLAUDE_CONNECTOR_NAME_PREFIX, CLAUDE_CONNECTORS_UNAVAILABLE_WORDS, isConnectorPick, resolveAgentBinary, SpawnError, withAgentBinDirs, type SpawnService } from '@tm8/execution';

import type { DbClaims } from '../db/types.js';
import { claimsFor, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';

export type ClaudeConnectorRow = ClaudeConnectorsView['connectors'][number];
/** Asks the login of one config home; null is Claude Code's own default home. */
export type ReadClaudeConnectors = (configDir: string | null, env: NodeJS.ProcessEnv) => Promise<ClaudeConnectorRow[]>;

const FRESH_MS = 10 * 60_000;
const ANSWER_MS = 25_000;
const ASK_EVERY_MS = 700;

interface Known { rows: ClaudeConnectorRow[]; at: number }

/** One remembered answer and one running check per login. */
export class ClaudeConnectorsMemory {
  private readonly known = new Map<string, Known>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, string>();

  constructor(private readonly read: ReadClaudeConnectors, private readonly now: () => number = Date.now) {}

  view(login: { configDir: string | null; env: NodeJS.ProcessEnv }, again: boolean): Pick<ClaudeConnectorsView, 'connectors' | 'checkedAt' | 'checking' | 'problem'> {
    const key = login.configDir ?? '';
    const known = this.known.get(key);
    const problem = this.failed.get(key) ?? null;
    // A failed check is said once, and not started again by the poll that reads it.
    if (!this.running.has(key) && (again || (!known && !problem) || (known && this.now() - known.at > FRESH_MS && !problem))) {
      this.failed.delete(key);
      this.running.set(key, this.read(login.configDir, login.env)
        .then((rows) => { this.known.set(key, { rows, at: this.now() }); })
        .catch((error: unknown) => { this.failed.set(key, error instanceof Error ? error.message : String(error)); })
        .finally(() => { this.running.delete(key); }));
    }
    const checking = this.running.has(key);
    return {
      connectors: known?.rows ?? [],
      checkedAt: known ? new Date(known.at).toISOString() : null,
      checking,
      problem: checking ? null : problem,
    };
  }
}

const STATES: Readonly<Record<string, ClaudeConnectorState>> = { connected: 'ready', 'needs-auth': 'needs-sign-in', failed: 'failed', pending: 'no-answer', disabled: 'failed' };

/** `mcp_status` rows of the account's connectors, in the shape the dialog reads. */
export function claudeConnectorRows(servers: unknown): ClaudeConnectorRow[] {
  if (!Array.isArray(servers)) return [];
  return servers.flatMap((server: unknown): ClaudeConnectorRow[] => {
    const s = server as { name?: unknown; status?: unknown; scope?: unknown; config?: { url?: unknown } | null; tools?: unknown } | null;
    const pick = { name: String(s?.name ?? ''), url: String(s?.config?.url ?? '') };
    if (s?.scope !== 'claudeai' || !isConnectorPick(pick)) return [];
    return [{
      ...pick,
      label: pick.name.slice(CLAUDE_CONNECTOR_NAME_PREFIX.length),
      state: STATES[String(s.status)] ?? 'no-answer',
      tools: Array.isArray(s.tools) ? s.tools.length : null,
    }];
  }).sort((a, b) => a.label.localeCompare(b.label));
}

/** What the child needs to find its login, and nothing of tm8 or of a session this server runs in. */
const KEEP_ENV = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'];

export const readClaudeConnectors: ReadClaudeConnectors = async (configDir, parent) => {
  const path = withAgentBinDirs(parent.PATH ?? '', parent);
  const binary = resolveAgentBinary('claude', path);
  if (!binary) throw new Error('Claude Code is not installed on this server.');
  const env: Record<string, string> = { PATH: path, CLAUDE_CODE_DISABLE_ARTIFACT: '1' };
  for (const name of KEEP_ENV) if (parent[name]) env[name] = parent[name]!;
  // Only for a member's own home: naming the default home changes the Keychain entry Claude Code looks for.
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  const cwd = join(tmpdir(), 'tm8-claude-connectors');
  await mkdir(cwd, { recursive: true });

  return new Promise((resolve, reject) => {
    // No settings files, so no hooks, plugins or servers of the operator run for a look at the list.
    const child = spawn(binary, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', ''],
      { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    const started = Date.now();
    let rows: ClaudeConnectorRow[] = [];
    let seen = false;
    let timer: NodeJS.Timeout | undefined;
    let buffer = '';
    const end = (error?: Error) => {
      clearTimeout(timer);
      clearTimeout(limit);
      child.removeAllListeners();
      child.on('error', () => { /* already answered */ });
      child.kill();
      if (error) reject(error); else resolve(rows);
    };
    const limit = setTimeout(() => end(seen ? undefined : new Error('Claude Code did not answer in time.')), ANSWER_MS);
    const ask = (id: string, subtype: string) => { child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype } })}\n`); };
    child.stdin.on('error', () => { /* the exit below says it */ });
    child.on('error', (error) => end(error));
    child.on('exit', () => end(seen ? undefined : new Error('Claude Code stopped before it answered.')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let message: { type?: string; response?: { subtype?: string; request_id?: string; error?: string; response?: { mcpServers?: unknown } } };
        try { message = JSON.parse(line) as typeof message; } catch { continue; }
        if (message.type !== 'control_response') continue;
        if (message.response?.subtype !== 'success') { end(new Error(message.response?.error ?? 'Claude Code refused the question.')); return; }
        if (message.response.request_id === 'status') {
          rows = claudeConnectorRows(message.response.response?.mcpServers);
          seen = seen || rows.length > 0;
          // The account's list arrives a moment after the start; an account without any never sends one.
          const settled = rows.length > 0 ? rows.every((row) => row.state !== 'no-answer') : Date.now() - started > 8_000;
          if (settled) { seen = true; end(); return; }
        }
        timer = setTimeout(() => ask('status', 'mcp_status'), ASK_EVERY_MS);
      }
    });
    ask('start', 'initialize');
  });
};

export function registerClaudeConnectorsHandler(
  registry: HandlerRegistry,
  deps: { spawnService: Pick<SpawnService, 'claudeConnectorLogin'>; owner: FacadeDeps['owner']; memory?: ClaudeConnectorsMemory },
): void {
  const memory = deps.memory ?? new ClaudeConnectorsMemory(readClaudeConnectors);
  registry.register('launch.claudeConnectors', requireHumanSession(async (ctx): Promise<ClaudeConnectorsView> => {
    const spaceId = requireUuidParam(ctx, 'spaceId');
    const claims: DbClaims = claimsFor(await deps.owner(), ctx);
    const source = ctx.query.get('source');
    if (source !== null && source !== 'member' && source !== 'space' && source !== 'node') {
      throw new CollabError('invalid_input', 'source is member, space or node');
    }
    const none = { connectors: [], checkedAt: null, checking: false, problem: null };
    let login;
    try {
      login = await deps.spawnService.claudeConnectorLogin(claims, { spaceId, model: ctx.query.get('model'), source });
    } catch (error) {
      // No usable login at all: Launch says so in its own words, and there is nothing to list here.
      if (error instanceof SpawnError) return { ...none, login: null, unavailable: error.message };
      throw error;
    }
    if ('unavailable' in login) return { ...none, login: null, unavailable: CLAUDE_CONNECTORS_UNAVAILABLE_WORDS[login.unavailable] };
    return { ...memory.view(login, ctx.query.get('again') === 'true'), login: login.source, unavailable: null };
  }, 'your Claude connectors are shown to you only, in a session you signed in to'));
}
