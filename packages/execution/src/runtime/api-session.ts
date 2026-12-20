/**
 * Terminal entry point for a Grok or Kimi work session (task launches and
 * standalone sessions): the provider's own Responses API, called directly with
 * the member's key, with no other vendor's CLI in between.
 *
 * Tools: the session's MCP servers (tm8's connectors, the browser), plus a
 * small built-in set for working in the session's checkout. `safe` and `plan`
 * get only the read-only ones; every other posture gets writes and a shell,
 * with writes kept inside the working directory unless the posture is
 * `fullAccess`.
 *
 * The key arrives in the variable spawn already sets for this provider
 * (`apiKeyBackendKeyVar`). It is read once, then removed from this process's
 * environment, so neither the shell tool nor any MCP server inherits it.
 */
import { execFile, spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { redactSecretTokens, REDACTION_MARKER } from '../spawn/secret-redaction.js';
import { sessionMcpServers, type SessionMcpCommands } from '../spawn/session-mcp.js';
import { apiKeyBackendKeyVar } from '../credentials/api-key-credentials.js';
import { McpStdioClient } from './mcp-stdio-client.js';
import { API_SESSION_TRANSCRIPT_ENV, ApiSessionTranscript } from './api-session-transcript.js';
import { DirectApiClient, DIRECT_API_PROVIDERS, type DirectApiProvider, type FunctionTool as DirectApiTool } from './provider-responses.js';

export type ApiSessionAccess = 'fullAccess' | 'safe' | 'plan' | 'auto' | 'acceptEdits';

export interface ApiSessionOptions {
  provider: DirectApiProvider;
  model: string;
  effort: string | null;
  access: ApiSessionAccess;
  servers: SessionMcpCommands;
}

const OUTPUT_CAP = 30_000;
const SHELL_DEFAULT_MS = 120_000;
const SHELL_MAX_MS = 600_000;
/** Every provider routing variable a session env may carry; none reaches a tool. */
const PROVIDER_ENV = /^(ANTHROPIC|OPENAI|XAI|MOONSHOT|GROQ|DEEPSEEK)_|^CLAUDE_CODE_OAUTH_TOKEN$|^TM8_DIRECT_API_KEY$/;

export function keyVarFor(provider: DirectApiProvider): string {
  return apiKeyBackendKeyVar(provider === 'grok' ? 'grok' : 'kimi');
}

/** The environment tools run with: this one, minus every provider credential. */
export function toolEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PROVIDER_ENV.test(name)));
}

const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD)$/;
/** `NAME_KEY=value`, as a dotenv file or a process environment writes it. Code such as `KEY=process.env.X` does not match. */
const SECRET_ASSIGNMENT = /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=["']?)[A-Za-z0-9_+/=-]{16,}/g;

/**
 * Everything a tool returns is sent to the model's provider and kept in the
 * transcript, so credentials are masked first: this session's own by value,
 * and others by shape. It stops a key leaving by accident (a Grok session
 * looking for the CLI read `/proc/self/environ`, which still holds what
 * `toolEnv` removes). It is not a sandbox: a shell can re-encode what it reads.
 */
export function secretMask(...envs: NodeJS.ProcessEnv[]): (text: string) => string {
  const values = [...new Set(envs.flatMap(env => Object.entries(env).flatMap(([name, value]) =>
    SECRET_NAME.test(name) && value && value.length >= 12 ? [value] : [])))].sort((a, b) => b.length - a.length);
  return text => redactSecretTokens(values.reduce((out, value) => out.split(value).join(REDACTION_MARKER), text))
    .replace(SECRET_ASSIGNMENT, `$1${REDACTION_MARKER}`);
}

function cap(text: string): string {
  return text.length <= OUTPUT_CAP ? text : `${text.slice(0, OUTPUT_CAP)}\n… [${text.length - OUTPUT_CAP} more characters cut]`;
}

const str = (value: unknown, name: string): string => {
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  return value;
};

/** Sign-in files, by name, wherever they are. */
const KEY_FILE = /(^|\/)(\.ssh|\.gnupg|\.aws|\.netrc|\.git-credentials|\.credentials\.json|\.codex\/auth\.json|\.config\/gh)(\/|$)|^\/(etc\/tm8|proc)(\/|$)/;
const KEY_NAMES = ['.ssh', '.gnupg', '.aws'];

/**
 * Where the server keeps sign-in data. The read tools run inside this process, so they refuse it outright; the
 * session's own checkout and every other folder (skills, other projects) read as before.
 */
export async function refuseKeyFile(full: string, cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  const real = await realpath(full).catch(() => full);
  const inside = (folder: string) => { const rel = relative(folder, real); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };
  if (inside(await realpath(cwd).catch(() => cwd))) return;
  const data = env.TM8_MANIFEST_PATH ? dirname(dirname(env.TM8_MANIFEST_PATH)) : null;
  const folders = await Promise.all([...(data ? [resolve(data, 'credentials')] : []), ...(env.HOME ? [resolve(env.HOME, 'secrets')] : [])]
    .map(folder => realpath(folder).catch(() => folder)));
  if (KEY_FILE.test(real) || /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]*)?$/.test(real) || folders.some(inside)) {
    throw new Error(`${full} holds sign-in data, which this session may use but not read`);
  }
}

/** Built-in tools for a session's checkout. Exported for tests. */
export function builtinTools(cwd: string, access: ApiSessionAccess, env: NodeJS.ProcessEnv, mask = secretMask(env)): {
  tools: DirectApiTool[];
  run: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ text: string; isError: boolean }> | null;
} {
  const readOnly = access === 'safe' || access === 'plan';
  const at = (path: string) => (isAbsolute(path) ? path : resolve(cwd, path));
  const writable = (path: string) => {
    const full = at(path);
    const rel = relative(cwd, full);
    if (access !== 'fullAccess' && (rel.startsWith('..') || isAbsolute(rel))) {
      throw new Error(`${path} is outside the working directory; this session may only write inside ${cwd}`);
    }
    return full;
  };
  const tools: DirectApiTool[] = [
    { name: 'read_file', description: 'Read a text file. Lines are numbered from 1. Use offset/limit for large files.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 } }, required: ['path'] } },
    { name: 'list_dir', description: 'List a directory (names; a trailing / marks a directory).',
      parameters: { type: 'object', properties: { path: { type: 'string' } } } },
    { name: 'search', description: 'Search file contents recursively for a regular expression (grep -rnE). Returns path:line:text.',
      parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] } },
  ];
  if (!readOnly) tools.push(
    { name: 'write_file', description: 'Create or overwrite a file with the given content.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
    { name: 'edit_file', description: 'Replace old_string with new_string in a file. old_string must match exactly and be unique unless replace_all is true.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_string', 'new_string'] } },
    { name: 'shell', description: `Run a bash command in the working directory (${cwd}) and return its combined output and exit code. The tm8 CLI is available here.`,
      parameters: { type: 'object', properties: { command: { type: 'string' }, timeout_ms: { type: 'integer', minimum: 1000, maximum: SHELL_MAX_MS } }, required: ['command'] } },
  );
  const run = (name: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const handlers: Record<string, () => Promise<string>> = {
      read_file: async () => {
        const path = at(str(args['path'], 'path'));
        await refuseKeyFile(path, cwd, env);
        const lines = (await readFile(path, 'utf8')).split('\n');
        const offset = typeof args['offset'] === 'number' ? args['offset'] : 1;
        const limit = typeof args['limit'] === 'number' ? args['limit'] : 2000;
        return lines.slice(offset - 1, offset - 1 + limit).map((line, i) => `${offset + i}\t${line}`).join('\n');
      },
      list_dir: async () => {
        const dir = at(typeof args['path'] === 'string' ? args['path'] : '.');
        await refuseKeyFile(dir, cwd, env);
        const names = await readdir(dir, { withFileTypes: true });
        return names.map(entry => entry.name + (entry.isDirectory() ? '/' : '')).sort().join('\n') || '(empty)';
      },
      search: async () => {
        const target = at(typeof args['path'] === 'string' ? args['path'] : '.');
        await refuseKeyFile(target, cwd, env);
        // A search from a parent folder skips the same places. Inside the checkout nothing is skipped.
        const outside = relative(cwd, target).startsWith('..') || isAbsolute(relative(cwd, target));
        const skip = outside ? [...KEY_NAMES.map(name => `--exclude-dir=${name}`), '--exclude=.env', '--exclude=.env.local', '--exclude=.env.production', '--exclude=.netrc',
          '--exclude=.git-credentials', '--exclude=.credentials.json', '--exclude=auth.json', '--exclude=hosts.yml'] : [];
        return new Promise<string>((done) => execFile('grep', ['-rnIE', '--exclude-dir=node_modules', '--exclude-dir=.git', ...skip, '--', str(args['pattern'], 'pattern'), target],
          { cwd, maxBuffer: 4 * 1024 * 1024, signal, env },
          (error, stdout) => done(stdout || (error && (error as { code?: unknown }).code === 1 ? 'No matches.' : String(error?.message ?? 'No matches.')))));
      },
      write_file: async () => {
        const path = writable(str(args['path'], 'path'));
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, str(args['content'], 'content'));
        return `Wrote ${relative(cwd, path) || path}.`;
      },
      edit_file: async () => {
        const path = writable(str(args['path'], 'path'));
        const before = await readFile(path, 'utf8');
        const old = str(args['old_string'], 'old_string');
        const count = old === '' ? 0 : before.split(old).length - 1;
        if (count === 0) throw new Error('old_string was not found in the file');
        if (count > 1 && args['replace_all'] !== true) throw new Error(`old_string occurs ${count} times; add context or set replace_all`);
        const next = args['replace_all'] === true ? before.split(old).join(str(args['new_string'], 'new_string'))
          : before.replace(old, () => str(args['new_string'], 'new_string'));
        await writeFile(path, next);
        return `Edited ${relative(cwd, path) || path} (${args['replace_all'] === true ? count : 1} replacement${count > 1 && args['replace_all'] === true ? 's' : ''}).`;
      },
      shell: () => new Promise<string>((done) => {
        const timeout = Math.min(typeof args['timeout_ms'] === 'number' ? args['timeout_ms'] : SHELL_DEFAULT_MS, SHELL_MAX_MS);
        const child = spawn('/bin/bash', ['-c', str(args['command'], 'command')], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        let out = '';
        const add = (chunk: Buffer) => { if (out.length < OUTPUT_CAP * 2) out += chunk.toString('utf8'); };
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ } };
        const timer = setTimeout(kill, timeout);
        signal.addEventListener('abort', kill, { once: true });
        child.on('error', (error) => { clearTimeout(timer); done(`Could not run the command: ${error.message}`); });
        child.on('close', (code, sig) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', kill);
          done(`${out}${out.endsWith('\n') || !out ? '' : '\n'}[exit ${code ?? sig}]`);
        });
      }),
    };
    const handler = handlers[name];
    if (!handler || !tools.some(tool => tool.name === name)) return null;
    return handler().then(text => ({ text: cap(mask(text)), isError: false }),
      (error: unknown) => ({ text: mask(error instanceof Error ? error.message : String(error)), isError: true }));
  };
  return { tools, run };
}

/**
 * Splits terminal input into prompts. A bracketed paste (the host frames a
 * multi-line prompt this way once the session asks for it) is one prompt,
 * newlines and all; outside a paste, Enter ends a prompt.
 */
export class PromptReader {
  private buffer = '';
  private pasting = false;
  constructor(private readonly onPrompt: (text: string) => void) {}

  feed(chunk: string): void {
    let rest = chunk;
    while (rest.length > 0) {
      if (this.pasting) {
        const end = rest.indexOf('\x1b[201~');
        if (end < 0) { this.buffer += rest; return; }
        this.buffer += rest.slice(0, end);
        rest = rest.slice(end + 6);
        this.pasting = false;
        continue;
      }
      const start = rest.indexOf('\x1b[200~');
      const enter = rest.search(/[\r\n]/);
      if (start >= 0 && (enter < 0 || start < enter)) {
        this.buffer += rest.slice(0, start);
        rest = rest.slice(start + 6);
        this.pasting = true;
        continue;
      }
      if (enter < 0) { this.buffer += rest; return; }
      this.buffer += rest.slice(0, enter);
      rest = rest.slice(enter + 1);
      const text = this.buffer.replace(/\r/g, '\n').trim();
      this.buffer = '';
      if (text) this.onPrompt(text);
    }
  }
}

const clean = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

export async function runApiSession(options: ApiSessionOptions, system: string, initial: string): Promise<void> {
  const keyVar = keyVarFor(options.provider);
  const apiKey = process.env[keyVar];
  if (!apiKey) throw new Error(`Connect your own ${DIRECT_API_PROVIDERS[options.provider].label} key in Settings → Agent logins.`);
  const transcript = new ApiSessionTranscript(process.env[API_SESSION_TRANSCRIPT_ENV], process.env.TM8_SESSION_ID ?? null);
  const env = toolEnv(process.env);
  const mask = secretMask({ ...process.env });
  for (const name of Object.keys(process.env)) if (PROVIDER_ENV.test(name)) delete process.env[name];
  const cwd = process.cwd();
  const out = (text: string) => process.stdout.write(text);

  const servers: McpStdioClient[] = [];
  const routes = new Map<string, { client: McpStdioClient; tool: string }>();
  const tools: DirectApiTool[] = [];
  for (const descriptor of sessionMcpServers(options.servers, env, cwd)) {
    const client = new McpStdioClient(descriptor, env);
    try {
      await client.initialize();
      for (const tool of await client.listTools()) {
        const name = `mcp__${descriptor.name}__${tool.name}`;
        if (name.length > 64 || !/^[A-Za-z0-9_-]+$/.test(name)) continue;
        routes.set(name, { client, tool: tool.name });
        tools.push({ name, description: tool.description, parameters: tool.inputSchema });
      }
      servers.push(client);
    } catch {
      client.kill();
      out(`(the ${descriptor.name} tool server could not start; continuing without it)\n`);
    }
  }
  const builtin = builtinTools(cwd, options.access, env, mask);
  tools.push(...builtin.tools);

  let thinking = false;
  const started = new Set<string>();
  const client = new DirectApiClient({
    provider: options.provider, apiKey, model: options.model, reasoningEffort: options.effort, instructions: system, tools,
    executeTool: async (name, args, signal) => {
      const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
      const own = builtin.run(name, input, signal);
      if (own) return own;
      const route = routes.get(name);
      if (!route) return { text: `Unknown tool ${name}`, isError: true };
      return route.client.callTool(route.tool, input, signal);
    },
    onEvent(event) {
      if (event.kind === 'thinking') {
        if (!thinking) out('\x1b[2m(thinking…)\x1b[0m\n');
        thinking = true;
        return;
      }
      thinking = false;
      if (event.kind === 'text') {
        out(clean(event.delta));
        transcript.assistantText(event.delta);
        return;
      }
      out(`\n· ${event.name} — ${event.state}\n`);
      if (event.state === 'running' || !started.has(event.callId)) {
        transcript.flush({ id: event.callId, name: event.name, input: event.args });
        started.add(event.callId);
      }
      if (event.state !== 'running') transcript.toolResult(event.callId, event.result, event.state === 'failed');
    },
  });

  const queue: string[] = [];
  let current: AbortController | null = null;
  let closed = false;
  let wake: (() => void) | null = null;
  const enqueue = (text: string) => { queue.push(text); wake?.(); };
  const reader = new PromptReader(enqueue);
  // Ask the host to frame multi-line prompts as one paste.
  out('\x1b[?2004h');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => reader.feed(chunk));
  process.stdin.on('end', () => { closed = true; wake?.(); });
  process.on('SIGINT', () => { if (current) current.abort(); else { closed = true; wake?.(); } });
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { closed = true; current?.abort(); wake?.(); });

  out(`tm8 · ${DIRECT_API_PROVIDERS[options.provider].label} · ${options.model}${options.effort ? ` · ${options.effort}` : ''}\n`);
  if (initial.trim()) queue.push(initial);
  try {
    while (!closed) {
      const text = queue.shift();
      if (text === undefined) {
        out('› ');
        await new Promise<void>((done) => { wake = done; });
        wake = null;
        continue;
      }
      if (text === '/exit') break;
      current = new AbortController();
      thinking = false;
      transcript.user(text);
      try {
        const outcome = await client.runTurn(text, current.signal);
        transcript.flush();
        out(outcome === 'completed' ? '\n' : '\n(turn interrupted)\n');
      } catch (error) {
        out(`\n${error instanceof Error ? error.message : String(error)}\n`);
      } finally {
        current = null;
      }
    }
  } finally {
    out('\x1b[?2004l');
    await Promise.all(servers.map(server => server.close().catch(() => {})));
  }
}

/** True when `path` is an existing directory; used by the entry below. */
async function isDir(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

if (process.argv[1] && /api-session\.(js|ts)$/.test(process.argv[1])) {
  void (async () => {
    if (!(await isDir(process.cwd()))) throw new Error('The session working directory is missing.');
    await runApiSession(JSON.parse(process.argv[2]!) as ApiSessionOptions, process.argv[3] ?? '', process.argv[4] ?? '');
    process.exit(0);
  })().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Could not start the session.');
    process.exitCode = 1;
  });
}
