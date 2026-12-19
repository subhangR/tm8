/**
 * The simple browser's whole ordinary-action set, end to end, for BOTH requesters it serves:
 * a spawned work session and a chat turn. Each run composes the child's env the way its launch
 * boundary does (`prepareGeneralBrowserSurface` for a spawn, `generalBrowserSurface` with the
 * chat's runtime grant for a chat turn, as `harness-composition.ts` does), starts the real built
 * MCP child (`packages/mcp/dist/browser/cli.js serve-simple`), which calls the real tm8 route
 * (`createConfiguredSimpleBrowser`) over loopback HTTP, and drives real Chromium through
 * navigate, snapshot, type, click, screenshot and an ordinary form submit on a public page.
 *
 * Fixtures, none on the path under test: the Db (rows saying the requester is live) and the
 * identity resolver (the identity each bearer resolves to). Needs network and
 * TM8_BROWSER_EXECUTABLE_PATH; skipped otherwise.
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
import { generalBrowserSurface, prepareGeneralBrowserSurface } from '@tm8/execution';
import { createConfiguredSimpleBrowser } from '../../src/browser/configured-simple.js';
import type { Db } from '../../src/db/types.js';
import type { RequestIdentity } from '../../src/http/types.js';

const sessionId = '01a28ddc-0000-7000-8000-00000000e2e1';
const chatId = '01a28ddc-0000-7000-8000-00000000e2e2';
const ownerId = '01a0fb41-20a0-72de-a54c-227b37b27bde';
const bridgeId = '01a28ddc-0000-7000-8000-00000000e2e3';
const token = 'tm8a_01a28ddc0000700000000000000000000000e2e';
const cliPath = fileURLToPath(new URL('../../../mcp/dist/browser/cli.js', import.meta.url));
const chromium = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const ready = existsSync(cliPath) && Boolean(chromium && existsSync(chromium));
const FORM = 'https://httpbin.org/forms/post';

const children: ChildProcessWithoutNullStreams[] = [];
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const close of cleanups.splice(0)) await close();
});

type Requester = 'spawned session' | 'chat turn';

/** The real route, over loopback, in front of a live requester of the given kind. */
async function tm8Route(requester: Requester) {
  const dir = mkdtempSync(join(tmpdir(), 'simple-actions-e2e-'));
  const db = {
    async query(_claims: unknown, sql: string) {
      if (requester === 'spawned session') return sql.includes('work_sessions') ? [{ spaceId: 'space-1', ok: true }] : [];
      if (!sql.includes('chat_turns')) return [];
      if (sql.includes('select true as ok')) return [{ ok: true }];
      return [{ spaceId: 'space-1', ownerId, chatId, replyTo: 'message-1', memberId: 'member-1', bridgeId }];
    },
    async rpc() { return { delivery: { status: 'pending' } }; },
    async tx() { throw new Error('no tx expected'); },
    async end() { /* nothing to close */ },
  } as unknown as Db;
  // What `resolveBearerIdentity` returns for a work-session credential / a chat runtime grant.
  const identity = (requester === 'spawned session'
    ? { kind: 'bearer', authKind: 'agent', identityId: ownerId, sessionId: 'auth-session', workSessionId: sessionId, sessionSpaceId: 'space-1', apiScope: 'write' }
    : { kind: 'bearer', authKind: 'agent_runtime', identityId: ownerId, sessionId: 'auth-session', runtimeChatId: chatId, sessionSpaceId: 'space-1', apiScope: 'write' }
  ) as unknown as RequestIdentity;
  const { service, route } = createConfiguredSimpleBrowser({
    db, dataDir: dir,
    resolveIdentity: async headers => headers.authorization === `Bearer ${token}` ? identity : { kind: 'anonymous' } as RequestIdentity,
  });
  // A chat job browses only while its WhatsApp bridge runtime has said hello.
  if (requester === 'chat turn') await service.bridgeHello('runtime-1', 'boot-1', [bridgeId]);
  const server = createServer((req, res) => {
    void route(req, res).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(async () => {
    service.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** The env each launch boundary hands the child. */
async function childEnv(requester: Requester, baseUrl: string): Promise<Record<string, string>> {
  const node = { TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_EXECUTABLE_PATH: chromium! };
  const surface = requester === 'spawned session'
    ? await prepareGeneralBrowserSurface({ identityId: ownerId },
      { sessionId, spaceId: 'space-1', teamMemberId: ownerId, taskIds: [], cwd: '/tmp', resume: false }, node, { baseUrl, token })
    : generalBrowserSurface({ env: { ...node, TM8_BROWSER_HOST_URL: baseUrl, TM8_BROWSER_HOST_TOKEN: token },
      sessionId: chatId, taskIds: [], ownerId, cwd: '/tmp' });
  return surface!.descriptor.env;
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
  const rpc = (method: string, params?: unknown, timeoutMs = 120000): Promise<Record<string, unknown>> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out; stderr: ${stderr}`)), timeoutMs);
      pending.set(id, value => { clearTimeout(timer); resolve(value); });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
    });
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await rpc('tools/call', { name, arguments: args })).result as { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
    return { ...result, text: result.content.filter(c => c.type === 'text').map(c => c.text).join('\n') };
  };
  return { rpc, call };
}

/** The ref of the first snapshot line with this role whose label contains `label`. */
function ref(snapshot: string, role: string, label: string): string {
  const line = snapshot.split('\n').find(l => l.includes(`- ${role} `) && l.includes(label));
  const found = line && /\[ref=(e\d+)\]/.exec(line)?.[1];
  if (!found) throw new Error(`no ${role} "${label}" in snapshot:\n${snapshot}`);
  return found;
}

describe.skipIf(!ready).each<Requester>(['spawned session', 'chat turn'])('simple browser in a %s', requester => {
  it('navigates, snapshots, types, clicks, screenshots and submits an ordinary form', async () => {
    const child = run(await childEnv(requester, await tm8Route(requester)));
    const init = await child.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('tm8-browser');
    const tools = ((await child.rpc('tools/list')).result as { tools: { name: string }[] }).tools.map(t => t.name);
    expect(tools).toEqual(expect.arrayContaining(['browser_navigate', 'browser_snapshot', 'browser_click', 'browser_type', 'browser_take_screenshot', 'browser_secure_input']));
    expect(tools).not.toContain('browser_payment');

    const steps: string[] = [];
    const nav = await child.call('browser_navigate', { url: FORM });
    expect(nav.isError, nav.text).not.toBe(true);
    steps.push('navigate ok');

    const snap = await child.call('browser_snapshot');
    expect(snap.isError, snap.text).not.toBe(true);
    expect(snap.text).toContain('Submit order');
    steps.push('snapshot ok');

    const typed = await child.call('browser_type', { target: ref(snap.text, 'textbox', 'Customer name'), text: 'Asha Rao' });
    expect(typed.isError, typed.text).not.toBe(true);
    steps.push('type ok');

    const clicked = await child.call('browser_click', { target: ref(snap.text, 'radio', 'Medium') });
    expect(clicked.isError, clicked.text).not.toBe(true);
    steps.push('click ok');

    const shot = await child.call('browser_take_screenshot');
    const png = Buffer.from(shot.content.find(c => c.type === 'image')!.data!, 'base64');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const proof = join(mkdtempSync(join(tmpdir(), 'simple-actions-proof-')), 'form.png');
    writeFileSync(proof, png);
    steps.push(`screenshot ok (${png.byteLength} bytes, ${proof})`);

    const submitted = await child.call('browser_click', { target: ref(snap.text, 'button', 'Submit order') });
    expect(submitted.isError, submitted.text).not.toBe(true);
    // httpbin echoes the POSTed form: the submit really went through, with what was typed and picked.
    expect(submitted.text).toContain('httpbin.org/post');
    expect(submitted.text).toContain('Asha Rao');
    expect(submitted.text).toContain('medium');
    steps.push('submit ok (server echoed custname and size)');
    console.log(`[${requester}] ${steps.join(' | ')}`);
  }, 300000);
});
