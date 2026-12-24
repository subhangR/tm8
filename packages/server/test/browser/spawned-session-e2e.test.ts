/**
 * THE WHOLE PATH, end to end, with nothing stubbed between the credential and
 * the pixels: a spawned work session's env is composed by the real launch
 * boundary (`prepareGeneralBrowserSurface`), handed to the real built MCP child
 * (`packages/mcp/dist/browser/cli.js serve-simple`), which calls the real tm8
 * route (`createConfiguredSimpleBrowser`) over loopback HTTP, is bound as a
 * session-scoped job, launches real Chromium and screenshots a public page.
 *
 * Only two things are fixtures, and neither is on the path under test: the Db
 * (one row saying the work session is running) and the identity resolver (the
 * `agent` identity a real work-session bearer resolves to, per migration 303).
 *
 * This is the test that would have caught the 2026-12-06 'Connection closed'
 * regression, which the per-package unit tests could not see: the descriptor
 * was well-formed and the route was correct, and the child still died between
 * them.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareGeneralBrowserSurface } from '@tm8/execution';
import { createConfiguredSimpleBrowser } from '../../src/browser/configured-simple.js';
import type { Db } from '../../src/db/types.js';
import type { RequestIdentity } from '../../src/http/types.js';

const sessionId = '01a24d2f-aef4-799e-b6ef-0886488aaa65';
const ownerId = '01a0fb41-20a0-72de-a54c-227b37b27bde';
const token = 'tm8a_01a24d2f0000700000000000000000000000e2e';
const cliPath = fileURLToPath(new URL('../../../mcp/dist/browser/cli.js', import.meta.url));
const chromium = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const ready = existsSync(cliPath) && Boolean(chromium && existsSync(chromium));

const children: ChildProcessWithoutNullStreams[] = [];
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const close of cleanups.splice(0)) await close();
});

/** The real route, over loopback, in front of a work session the Db reports as running. */
async function tm8Route(live = { value: true }) {
  const dir = mkdtempSync(join(tmpdir(), 'spawned-browser-e2e-'));
  const db = {
    async query(_claims: unknown, sql: string) {
      return sql.includes('work_sessions') && live.value ? [{ spaceId: 'space-1', ok: true }] : [];
    },
    async rpc() { throw new Error('no rpc expected'); },
    async tx() { throw new Error('no tx expected'); },
    async end() { /* nothing to close */ },
  } as unknown as Db;
  // What `resolveBearerIdentity` returns for a work-session credential.
  const identity = {
    kind: 'bearer', authKind: 'agent', identityId: ownerId, sessionId: 'auth-session',
    workSessionId: sessionId, sessionSpaceId: 'space-1', apiScope: 'write',
  } as unknown as RequestIdentity;
  let stop = async (): Promise<void> => {};
  const boot = async (port: number): Promise<number> => {
    const { service, route } = createConfiguredSimpleBrowser({
      db, dataDir: dir,
      resolveIdentity: async headers => headers.authorization === `Bearer ${token}`
        ? identity : { kind: 'anonymous' } as RequestIdentity,
    });
    const server = createServer((req, res) => {
      void route(req, res).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } });
    });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    stop = async () => {
      service.close();
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    };
    return (server.address() as { port: number }).port;
  };
  cleanups.push(() => stop());
  const port = await boot(0);
  // `stop` and `boot` are a restart of tm8: the same data, the same port, another process as far as the route can tell.
  return { baseUrl: `http://127.0.0.1:${port}`, live, stop: () => stop(), boot: () => boot(port) };
}

function run(env: Record<string, string>) {
  const child = spawn(process.execPath, [cliPath, 'serve-simple'], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/tmp', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  }) as ChildProcessWithoutNullStreams;
  children.push(child);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += String(chunk); });
  const pending = new Map<number, (value: Record<string, unknown>) => void>();
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    let message: { id?: number } & Record<string, unknown>;
    try { message = JSON.parse(line) as typeof message; } catch { return; }
    if (typeof message.id === 'number') pending.get(message.id)?.(message);
  });
  let nextId = 1;
  return {
    stderr: () => stderr,
    rpc(method: string, params?: unknown, timeoutMs = 60000): Promise<Record<string, unknown>> {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method} timed out; stderr: ${stderr}`)), timeoutMs);
        pending.set(id, value => { clearTimeout(timer); resolve(value); });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
      });
    },
  };
}

/** Exactly what SpawnService hands the PTY, for this session. */
async function spawnedEnv(baseUrl: string) {
  const surface = await prepareGeneralBrowserSurface(
    async () => { throw new Error('remote broker must not run in simple mode'); },
    { identityId: ownerId },
    { sessionId, spaceId: 'space-1', teamMemberId: ownerId, taskIds: [], cwd: '/tmp', resume: false },
    { TM8_BROWSER_SIMPLE: '1', ...(chromium ? { TM8_BROWSER_EXECUTABLE_PATH: chromium } : {}) },
    { baseUrl, token },
  );
  return surface!.descriptor.env;
}

describe.skipIf(!ready)('a spawned session really browses, through the real tm8 route', () => {
  it('opens a public page and returns a screenshot of it', async () => {
    const { baseUrl } = await tm8Route();
    const child = run(await spawnedEnv(baseUrl));

    const init = await child.rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' },
    });
    expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('tm8-browser');

    const navigated = await child.rpc('tools/call',
      { name: 'browser_navigate', arguments: { url: 'https://example.com/' } }, 120000);
    const nav = navigated.result as { isError?: boolean; content: { text?: string }[] };
    expect(nav.isError, JSON.stringify(nav.content)).not.toBe(true);
    expect(JSON.stringify(nav.content)).toContain('example.com');

    const shot = await child.rpc('tools/call', { name: 'browser_take_screenshot', arguments: {} }, 120000);
    const image = (shot.result as { content: { type: string; data?: string }[] }).content
      .find(part => part.type === 'image');
    const png = Buffer.from(image!.data!, 'base64');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.byteLength).toBeGreaterThan(1000);
    const proof = join(mkdtempSync(join(tmpdir(), 'spawned-browser-proof-')), 'example-com.png');
    writeFileSync(proof, png);
    console.log(`screenshot proof: ${proof} (${png.byteLength} bytes)`);
  }, 180000);

  it('keeps its page while tm8 restarts, and carries out what was asked meanwhile', async () => {
    const tm8 = await tm8Route();
    const child = run(await spawnedEnv(tm8.baseUrl));
    await child.rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' },
    });
    const navigated = await child.rpc('tools/call',
      { name: 'browser_navigate', arguments: { url: 'https://example.com/' } }, 120000);
    expect(JSON.stringify(navigated.result)).toContain('Example Domain');

    await tm8.stop();
    let answered = false;
    const asked = child.rpc('tools/call', { name: 'browser_snapshot', arguments: {} }, 120000)
      .finally(() => { answered = true; });
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(answered).toBe(false);
    await tm8.boot();
    const snapshot = (await asked).result as { isError?: boolean };
    expect(snapshot.isError, JSON.stringify(snapshot)).not.toBe(true);
    expect(JSON.stringify(snapshot)).toContain('Example Domain');
  }, 180000);

  it('stops navigating once the work session is no longer running', async () => {
    // The capability ends with the run: no orphan browser outlives its agent.
    const live = { value: true };
    const { baseUrl } = await tm8Route(live);
    const child = run(await spawnedEnv(baseUrl));
    await child.rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' },
    });
    live.value = false;
    const navigated = await child.rpc('tools/call',
      { name: 'browser_navigate', arguments: { url: 'https://example.com/' } }, 120000);
    const nav = navigated.result as { isError?: boolean; content: { text?: string }[] };
    expect(nav.isError).toBe(true);
    // Not merely refused: the runtime tears the browser down, so the dead
    // session cannot keep a Chromium alive on the node either.
    expect(JSON.stringify(nav.content)).toContain('The disposable browser was closed');
  }, 180000);
});
