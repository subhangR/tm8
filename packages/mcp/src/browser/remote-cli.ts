/** Trusted launch configuration, separate from model-visible tool arguments. */
import { createHash } from 'node:crypto';
import { openSync, closeSync, fstatSync, readFileSync, constants } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { BridgeCliApprovalVerifier } from './bridge-verifier.js';
import { createLocalBrowserRuntime } from './local-runtime.js';
import { createRemoteBrowserRuntime, type RemoteBrowserBinding, type RemoteBrowserRuntimeOptions } from './remote-runtime.js';
import { hostAllowed, normalisePolicy } from './policy.js';
import { serveGuardStdio } from './server.js';
import { StepRecorder } from './step-log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface RemoteLaunchConfig {
  binding: RemoteBrowserBinding;
  /** Absent means guarded local; remote must be explicitly selected. */
  transport?: 'local' | 'remote';
  local?: { proxyServer: string; executablePath?: string; scratchRoot?: string };
  expiresAt: string;
  endpoint: RemoteBrowserRuntimeOptions['endpoint'];
  publicOrigins: string[];
  publicEgressEnforced: true;
  authorization: { url: string; headers: Record<string,string> };
}
const blocked = () => new Error('General browser blocked: approved remote configuration or authorization unavailable');
const sameBinding = (a: RemoteBrowserBinding | undefined,b: RemoteBrowserBinding) => a?.taskId === b.taskId && a.sessionId === b.sessionId && a.ownerId === b.ownerId;
const validHeaders = (h: unknown): h is Record<string,string> => !!h && typeof h === 'object' && !Array.isArray(h)
  && Object.keys(h).length > 0 && Object.entries(h).every(([k,v]) => !!k && typeof v === 'string' && !!v && !/[\r\n]/.test(k+v));
/** O_NOFOLLOW, owner-only file and launch-pinned digest; changed files fail before CDP attach. */
export function readRemoteLaunchConfig(env: NodeJS.ProcessEnv, now = Date.now()): RemoteLaunchConfig {
  let fd: number | undefined;
  try {
    if (env.TM8_GENERAL_BROWSER !== '1' || env.TM8_GENERAL_BROWSER_READONLY !== '1'
      || !env.TM8_BROWSER_CONFIG_PATH || !isAbsolute(env.TM8_BROWSER_CONFIG_PATH)
      || !/^[a-f0-9]{64}$/.test(env.TM8_BROWSER_CONFIG_SHA256 ?? '')) throw blocked();
    fd = openSync(env.TM8_BROWSER_CONFIG_PATH, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 16_384 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) throw blocked();
    const bytes = readFileSync(fd);
    if (createHash('sha256').update(bytes).digest('hex') !== env.TM8_BROWSER_CONFIG_SHA256) throw blocked();
    const config = JSON.parse(bytes.toString('utf8')) as RemoteLaunchConfig;
    const b = config.binding;
    if (!b || b.taskId !== env.TM8_BROWSER_TASK_ID || b.sessionId !== env.TM8_BROWSER_SESSION_ID
      || b.ownerId !== env.TM8_BROWSER_OWNER_ID || !b.taskId || !b.sessionId || !b.ownerId
      || !Number.isFinite(Date.parse(config.expiresAt)) || Date.parse(config.expiresAt) <= now
      || Date.parse(config.expiresAt) > now + 20*60_000 || config.publicEgressEnforced !== true
      || !Array.isArray(config.publicOrigins) || !config.publicOrigins.length
      || !validHeaders(config.endpoint?.headers) || !validHeaders(config.authorization?.headers)) throw blocked();
    const hosts: unknown = JSON.parse(env.TM8_BROWSER_ALLOWED_HOSTS ?? 'null');
    if (!Array.isArray(hosts) || hosts.some(h => typeof h !== 'string')) throw blocked();
    const hostPolicy = normalisePolicy({taskId:b.taskId,allowedHosts:hosts});
    if (config.publicOrigins.some(raw => !hostAllowed(new URL(raw).hostname,hostPolicy.allowedHosts))) throw blocked();
    if (config.transport !== undefined && !['local','remote'].includes(config.transport)) throw blocked();
    if (config.transport !== 'remote') {
      const proxy = new URL(config.local?.proxyServer ?? '');
      if (proxy.protocol !== 'http:' || proxy.hostname !== '127.0.0.1' || !proxy.port || !proxy.username || !proxy.password
        || proxy.pathname !== '/' || proxy.search || proxy.hash
        || (config.local?.executablePath !== undefined && !isAbsolute(config.local.executablePath))
        || (config.local?.scratchRoot !== undefined && !isAbsolute(config.local.scratchRoot))) throw blocked();
    }
    const endpoint = new URL(config.endpoint.url), auth = new URL(config.authorization.url);
    const endpointHttpsOrigin = endpoint.origin.replace(/^wss:/, 'https:');
    if (!['https:','wss:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !Array.isArray(config.endpoint.allowedOrigins) || !config.endpoint.allowedOrigins.includes(endpoint.origin)
      || auth.protocol !== 'https:' || auth.origin !== endpointHttpsOrigin || auth.username || auth.password || auth.search || auth.hash) throw blocked();
    return config;
  } catch { throw blocked(); }
  finally { if (fd !== undefined) closeSync(fd); }
}

/** Gateway checks the exact binding against its live lease, never a model-provided boolean. */
export function remoteBindingAuthorizer(env: NodeJS.ProcessEnv, config: RemoteLaunchConfig, request: typeof fetch = fetch) {
  return async (binding: Readonly<RemoteBrowserBinding>): Promise<boolean> => {
    try {
      const current = readRemoteLaunchConfig(env);
      if (JSON.stringify(current) !== JSON.stringify(config) || !sameBinding(binding, config.binding)) return false;
      const response = await request(config.authorization.url, {
        method: 'POST', headers: { ...config.authorization.headers, 'content-type':'application/json' },
        body: JSON.stringify({ binding }), redirect:'error', signal:AbortSignal.timeout(5000),
      });
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 8192) return false;
      const reader = response.body?.getReader();
      if (!reader) return false;
      let total = 0; const chunks: Uint8Array[] = [];
      try { for (;;) { const item = await reader.read(); if (item.done) break; total += item.value.length; if (total > 8192) return false; chunks.push(item.value); } }
      finally { await reader.cancel().catch(() => {}); }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {ok?:unknown;binding?:RemoteBrowserBinding;expiresAt?:string};
      const until = Date.parse(result.expiresAt ?? '');
      return result.ok === true && sameBinding(result.binding,binding)
        && until > Date.now() && until <= Date.parse(config.expiresAt);
    } catch { return false; }
  };
}
export async function serveRemoteBrowser(env: NodeJS.ProcessEnv, input: Readable, output: Writable): Promise<void> {
  const config = readRemoteLaunchConfig(env);
  const policy = normalisePolicy({ taskId:config.binding.taskId, allowedHosts:config.publicOrigins.map(raw => new URL(raw).hostname) });
  const recorder = new StepRecorder(mkdtempSync(join(tmpdir(),'tm8-remote-browser-')));
  const common = {
    env, binding:config.binding, policy, recorder,
    publicOrigins:config.publicOrigins, publicEgressEnforced:config.publicEgressEnforced,
    authorizeBinding:remoteBindingAuthorizer(env,config), verifier:new BridgeCliApprovalVerifier(config.binding.taskId),
  };
  const runtime = config.transport === 'remote'
    ? await createRemoteBrowserRuntime({...common,endpoint:config.endpoint})
    : await createLocalBrowserRuntime({...common,...config.local!});
  try { await serveGuardStdio(runtime,input,output); }
  finally { await runtime.close(); }
}
