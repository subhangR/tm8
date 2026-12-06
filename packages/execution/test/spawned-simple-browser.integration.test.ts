/**
 * The spawn path's simple browser, against the REAL MCP child.
 *
 * WHY THIS EXISTS. On 2026-12-06 every spawned session reported the browser
 * server as 'Connection closed'. Nothing was wrong with the descriptor the unit
 * tests cover: `serve-simple` refuses to start at all without the loopback host
 * pair (`packages/mcp/src/browser/simple-host.ts`), and only the chat path was
 * supplying it. A composed descriptor that looks right and a child that dies in
 * its own boot are indistinguishable from inside this package, so these tests
 * spawn the child and read what it does.
 *
 * The host here is a throwaway loopback server, never a tm8 server.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareGeneralBrowserSurface } from '../src/spawn/general-browser.js';

const sessionId = '01a24d2f-aef4-799e-b6ef-0886488aaa65';
const ownerId = '01a0fb41-20a0-72de-a54c-227b37b27bde';
const token = 'tm8a_01a24d2f0000700000000000000000000integration';
const context = { sessionId, spaceId: 'space-1', teamMemberId: ownerId, taskIds: [], cwd: '/tmp', resume: false };
const cliPath = fileURLToPath(new URL('../../mcp/dist/browser/cli.js', import.meta.url));

/** Built, not transpiled on the fly: this is the file a real launch executes. */
const built = existsSync(cliPath);
const describeBuilt = built ? describe : describe.skip;

/**
 * A real browser is a prerequisite, not a mock seam: `createSimpleBrowserRuntime`
 * launches Chromium while it is being constructed, so a child cannot finish its
 * MCP handshake without one. Point TM8_BROWSER_EXECUTABLE_PATH at a launcher
 * (on the prod node, prod-data/browser-runtime/chrome) to enable the e2e.
 */
const chromium = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(chromium && existsSync(chromium));

interface Call { operation: string; jobId: unknown; authorization: string | undefined }

/** Stands in for /v2/browser-simple. Records what the child presented. */
async function host(options: { authorize: boolean }): Promise<{
  baseUrl: string; calls: Call[]; close(): Promise<void>; server: Server;
}> {
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk as Buffer));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      calls.push({ operation: String(body.operation), jobId: body.jobId, authorization: req.headers.authorization });
      const authorized = options.authorize && req.headers.authorization === `Bearer ${token}`
        && req.url === '/v2/browser-simple';
      res.writeHead(authorized ? 200 : 403, { 'content-type': 'application/json' });
      res.end(JSON.stringify(authorized
        ? (body.operation === 'authorize' ? { ok: true } : { ok: true })
        : { error: 'Browser requester, input or session unavailable' }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${port}`, calls, server,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

/** Compose the child env exactly as the launch boundary does, then run the child. */
async function composedChild(grant: { baseUrl: string; token: string } | undefined) {
  const surface = await prepareGeneralBrowserSurface(
    async () => { throw new Error('broker must not run'); },
    { identityId: ownerId },
    context,
    { TM8_BROWSER_SIMPLE: '1', ...(chromium ? { TM8_BROWSER_EXECUTABLE_PATH: chromium } : {}) },
    grant,
  );
  return surface;
}

const children: ChildProcessWithoutNullStreams[] = [];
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
    try { message = JSON.parse(line); } catch { return; }
    if (typeof message.id === 'number') pending.get(message.id)?.(message);
  });
  let nextId = 1;
  return {
    child,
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

afterEach(() => { for (const child of children.splice(0)) child.kill('SIGKILL'); });

describeBuilt('spawned session simple browser, real MCP child', () => {
  it('reaches the composed loopback host and presents this session\'s own token', async () => {
    // The child calls `start` BEFORE it launches Chromium, so this proves the
    // whole URL+token path over real HTTP without needing a browser.
    const server = await host({ authorize: false });
    try {
      const surface = await composedChild({ baseUrl: server.baseUrl, token });
      expect(surface!.descriptor.env.TM8_BROWSER_HOST_URL).toBe(server.baseUrl);
      const child = run(surface!.descriptor.env);
      const [code] = await once(child.child, 'exit') as [number | null];
      expect(code).not.toBe(0);
      expect(server.calls).toHaveLength(1);
      expect(server.calls[0]!.operation).toBe('start');
      expect(server.calls[0]!.authorization).toBe(`Bearer ${token}`);
      expect(String(server.calls[0]!.jobId)).toMatch(/^[0-9a-f-]{36}$/);
      // A refusal names the capability and reflects no token.
      expect(child.stderr()).toContain('requester/restart host refused');
      expect(child.stderr()).not.toContain(token);
    } finally { await server.close(); }
  }, 60000);

  it('fails closed with a clear error when the host pair is missing', async () => {
    const server = await host({ authorize: true });
    try {
      // What every spawned session got before this fix: no grant, no surface.
      expect(await composedChild(undefined)).toBeNull();
      // And the child a composed-anyway descriptor would have produced.
      const child = run({
        TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_SESSION_ID: sessionId, TM8_BROWSER_OWNER_ID: ownerId,
      });
      const [code] = await once(child.child, 'exit') as [number | null];
      expect(code).toBe(2);
      expect(child.stderr()).toContain('Browser requester/restart host is unavailable');
      expect(server.calls).toHaveLength(0);
    } finally { await server.close(); }
  }, 60000);

  it.skipIf(!hasChromium)('connects, opens a public page and returns a screenshot', async () => {
    const server = await host({ authorize: true });
    const child = run((await composedChild({ baseUrl: server.baseUrl, token }))!.descriptor.env);
    try {
      const init = await child.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('tm8-browser');
      const tools = await child.rpc('tools/list');
      const names = (tools.result as { tools: { name: string }[] }).tools.map(tool => tool.name);
      expect(names).toContain('browser_navigate');

      const navigated = await child.rpc('tools/call', { name: 'browser_navigate', arguments: { url: 'https://example.com/' } }, 120000);
      const navResult = navigated.result as { isError?: boolean; content: { type: string; text?: string }[] };
      expect(navResult.isError, JSON.stringify(navResult.content)).not.toBe(true);
      expect(JSON.stringify(navResult.content)).toContain('example.com');

      const shot = await child.rpc('tools/call', { name: 'browser_take_screenshot', arguments: {} }, 120000);
      const image = (shot.result as { content: { type: string; data?: string }[] }).content
        .find(part => part.type === 'image');
      expect(image?.data).toBeTruthy();
      const png = Buffer.from(image!.data!, 'base64');
      // Real PNG bytes, not an error string.
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(png.byteLength).toBeGreaterThan(1000);
      const proof = join(mkdtempSync(join(tmpdir(), 'spawned-browser-proof-')), 'example-com.png');
      writeFileSync(proof, png);
      // eslint-disable-next-line no-console -- the artifact path is the point of this test.
      console.log(`screenshot proof: ${proof} (${png.byteLength} bytes)`);

      // Every navigation re-authorized against the host; nothing was ambient.
      expect(server.calls.filter(call => call.operation === 'authorize').length).toBeGreaterThan(0);
      expect(server.calls.every(call => call.authorization === `Bearer ${token}`)).toBe(true);
    } finally {
      child.child.stdin.end();
      await server.close();
    }
  }, 180000);
});
