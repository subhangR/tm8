#!/usr/bin/env node
/** Run only after owner approves the configured staging CDP service. No endpoint argv. */
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRemoteBrowserRuntime } from '../../packages/mcp/dist/browser/remote-runtime.js';
import { StepRecorder } from '../../packages/mcp/dist/browser/step-log.js';

const env = process.env;
const dir = resolve(env.TM8_GENERAL_BROWSER_PROBE_OUT || '/tmp/tm8-general-browser-probe');
let runtime;
try {
  if (env.TM8_GENERAL_BROWSER_STAGING_APPROVED !== '1' || env.TM8_GENERAL_BROWSER_PUBLIC_EGRESS_ENFORCED !== '1') throw new Error();
  const binding = { taskId: env.TM8_GENERAL_BROWSER_TASK_ID, sessionId: env.TM8_GENERAL_BROWSER_SESSION_ID, ownerId: env.TM8_GENERAL_BROWSER_OWNER_ID };
  if (Object.values(binding).some(v => !v)) throw new Error();
  const endpoint = env.TM8_GENERAL_BROWSER_CDP_URL;
  if (!endpoint || !env.TM8_GENERAL_BROWSER_CDP_ORIGIN) throw new Error();
  const headers = JSON.parse(env.TM8_GENERAL_BROWSER_CDP_HEADERS_JSON || '{}');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  runtime = await createRemoteBrowserRuntime({ env, binding,
    policy: { taskId: binding.taskId, allowedHosts: ['example.com'] },
    recorder: new StepRecorder(dir),
    endpoint: { url: endpoint, headers, allowedOrigins: [env.TM8_GENERAL_BROWSER_CDP_ORIGIN] },
    publicOrigins: ['https://example.com'], publicEgressEnforced: true,
    authorizeBinding: async b => Object.keys(binding).every(k => binding[k] === b[k]) && env.TM8_GENERAL_BROWSER_STAGING_APPROVED === '1',
  });
  const nav = await runtime.callTool('browser_navigate', { url: 'https://example.com/' });
  const snapshot = await runtime.callTool('browser_snapshot', {});
  const text = snapshot.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  if (nav.isError || snapshot.isError || !text.includes('- Page Title: Example Domain') || !/heading "Example Domain"/.test(text)) throw new Error();
  const shot = await runtime.callTool('browser_take_screenshot', {});
  const data = shot.content.find(c => c.type === 'image' && c.mimeType === 'image/png')?.data;
  if (shot.isError || typeof data !== 'string') throw new Error();
  const png = Buffer.from(data, 'base64');
  if (!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error();
  await writeFile(resolve(dir, 'example.png'), png, { mode: 0o600 });
  await runtime.close(); runtime = undefined;
  await writeFile(resolve(dir, 'receipt.json'), JSON.stringify({ at: new Date().toISOString(), binding, capability: 'public-staging-readonly', url: 'https://example.com/', title: 'Example Domain', heading: 'Example Domain', screenshot: 'example.png', sha256: createHash('sha256').update(png).digest('hex'), ownedContextClosed: true, defaultContextUsed: false }, null, 2), { mode: 0o600 });
  console.log(`PASS: read-only staging receipt in ${dir}`);
} catch {
  console.error('BLOCKED/FAIL: approved staging configuration or read-only probe unavailable; no readiness claim.');
  process.exitCode = 1;
} finally {
  if (runtime) await runtime.close().catch(() => { process.exitCode = 1; });
}
