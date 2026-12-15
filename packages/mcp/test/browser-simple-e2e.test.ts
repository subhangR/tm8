/**
 * The SIMPLE browser against REAL headless Chromium and a throwaway loopback server.
 *
 * WHY THIS EXISTS. Full mode's whole point is a page whose form only exists after its scripts
 * have run (the e-Arrival form loaded blank under the old script-less browser). A mocked
 * Playwright page cannot show that: it has no script engine, so `javaScriptEnabled:true` in a
 * launch-options assertion proves nothing about whether a form can be filled and submitted.
 * This test renders the form with JavaScript, fills it, submits it, and then reads what the
 * server actually received.
 *
 * It also proves the boundary that did NOT move, from inside the browser: the page's own
 * scripts try to reach loopback and the cloud-metadata address, and neither request arrives.
 *
 * The server is a throwaway `node:http` listener on 127.0.0.1 with an ephemeral port - never a
 * tm8 server, never prod. Chromium reaches it only because `--host-resolver-rules` maps the
 * fixture's public-looking name to it; the runtime's own DNS preflight is given a matching
 * public answer through its `resolve` seam. Both are test seams, not product behaviour.
 *
 * Needs a Chromium: set TM8_BROWSER_EXECUTABLE_PATH (on the prod node,
 * prod-data/browser-runtime/chrome). Skipped without one, so ordinary CI is unaffected.
 */
import { afterEach, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
import type { SimpleBrowserHost } from '../src/browser/simple-host.js';
import { StepRecorder } from '../src/browser/step-log.js';

const executablePath = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(executablePath && existsSync(executablePath));
/** Public-looking (not a reserved TLD), so the runtime's own policy treats it as the open web. */
const HOST = 'form.e2e.example';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

interface Fixture {
  requests: string[];
  posted: Array<Record<string, string>>;
  port: number;
  server: Server;
}

/** A form that exists ONLY after the page's script has run, plus two forbidden fetches. */
async function serve(): Promise<Fixture> {
  const requests: string[] = [];
  const posted: Array<Record<string, string>> = [];
  let port = 0;
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk as Buffer));
    request.on('end', () => {
      if (request.method === 'POST' && request.url === '/apply') {
        const fields = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
        posted.push(fields);
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(`<!doctype html><p>Application received for ${fields.travellerName ?? ''}</p>`);
        return;
      }
      if (request.url === '/private') {
        response.writeHead(200, { 'content-type': 'text/html' });
        // The site's own script echoes the field into page text. With JavaScript off this could
        // not happen; with it on, the private-page masking is the only thing stopping it.
        response.end(`<!doctype html><html><body><div id="root"></div><script>
          var root = document.getElementById('root');
          var field = document.createElement('input');
          field.type = 'password'; field.setAttribute('aria-label', 'Account password');
          var echo = document.createElement('p');
          echo.id = 'echo'; echo.textContent = 'nothing typed yet';
          field.addEventListener('input', function (event) { echo.textContent = 'you typed ' + event.target.value; });
          var go = document.createElement('button');
          go.type = 'submit'; go.textContent = 'Sign in';
          root.appendChild(field); root.appendChild(echo); root.appendChild(go);
        </script></body></html>`);
        return;
      }
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(`<!doctype html><html><body><div id="root">loading</div><script>
          var root = document.getElementById('root');
          root.textContent = '';
          var form = document.createElement('form');
          form.method = 'POST'; form.action = '/apply';
          var field = document.createElement('input');
          field.name = 'travellerName'; field.setAttribute('aria-label', 'Traveller name');
          var go = document.createElement('button');
          go.type = 'submit'; go.textContent = 'Submit application';
          form.appendChild(field); form.appendChild(go); root.appendChild(form);
          var note = document.createElement('p');
          note.textContent = 'e-Arrival fixture rendered by script';
          root.appendChild(note);
          fetch('http://127.0.0.1:${port}/leak-loopback').catch(function () {});
          fetch('http://169.254.169.254/leak-metadata').catch(function () {});
        </script></body></html>`);
        return;
      }
      response.writeHead(404).end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as { port: number }).port;
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  return { requests, posted, get port() { return port; }, server } as Fixture;
}

async function runtimeFor(port: number, host?: SimpleBrowserHost) {
  const dir = mkdtempSync(join(tmpdir(), 'simple-browser-e2e-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const runtime = await createSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' },
    binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' },
    recorder: new StepRecorder(dir),
    ...(host ? { host } : {}),
    executablePath: executablePath!,
    // DNS preflight seam: the fixture name answers as ordinary public address space.
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: (profile, options) => chromium.launchPersistentContext(profile, {
      ...options,
      args: [
        ...(options?.args ?? []),
        `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}`,
        // Keep the fixture on http: an HTTPS upgrade attempt would only add a failed probe.
        '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstModeV2',
      ],
    }),
  });
  cleanups.push(() => runtime.close().catch(() => {}));
  return { runtime, dir };
}

it.skipIf(!hasChromium)('renders a script-built form, fills and submits it, and the server receives the POST', async () => {
  const fixture = await serve();
  const { runtime } = await runtimeFor(fixture.port);

  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/` });
  expect(opened.isError, JSON.stringify(opened.content)).not.toBe(true);
  const page = String(opened.content[0]!.text);
  // JavaScript ran: neither the note nor the field exists in the served HTML.
  expect(page).toContain('e-Arrival fixture rendered by script');
  expect(page).not.toContain('loading');
  const ref = /textbox "Traveller name" \[ref=(e\d+)\]/.exec(page)?.[1];
  const submit = /button "Submit application \(submit\)" \[ref=(e\d+)\]/.exec(page)?.[1];
  expect(ref, page).toBeTruthy();
  expect(submit, page).toBeTruthy();

  const typed = await runtime.callTool('browser_type', { target: ref, text: 'Jane Traveller' });
  expect(typed.isError, JSON.stringify(typed.content)).not.toBe(true);

  const submitted = await runtime.callTool('browser_click', { target: submit });
  expect(submitted.isError, JSON.stringify(submitted.content)).not.toBe(true);

  // The claim this test exists for: the server received the agent's POST, with the typed value.
  expect(fixture.posted).toEqual([{ travellerName: 'Jane Traveller' }]);
  expect(fixture.requests).toContain('POST /apply');
  // The server's own echo comes back, with the agent's typed value still scrubbed out of
  // everything the model is shown -- submitting freely did not loosen that.
  const landed = String(submitted.content[0]!.text);
  expect(landed).toContain('Application received for [input hidden]');
  expect(landed).not.toContain('Jane Traveller');

  // ... and the page's own scripts reached neither loopback nor the metadata address.
  expect(fixture.requests.filter(line => line.includes('leak'))).toEqual([]);

  // A private destination is still refused outright, before any navigation.
  const loopback = await runtime.callTool('browser_navigate', { url: `http://127.0.0.1:${fixture.port}/` });
  expect(loopback.isError).toBe(true);
  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/', 'http://[::1]/']) {
    expect((await runtime.callTool('browser_navigate', { url })).isError, url).toBe(true);
  }
  expect(fixture.requests.filter(line => line === 'GET /')).toHaveLength(1);
}, 180000);

it.skipIf(!hasChromium)('masks a real private page even while the site\'s own script echoes the field', async () => {
  const fixture = await serve();
  const SENTINEL = 'no-save-e2e-sentinel';
  let captured = 0;
  const host: SimpleBrowserHost = {
    start: async () => {},
    authorize: async () => true,
    finish: async () => {},
    requestInput: async () => ({ id: 'handoff-1', url: 'https://capture.example.com/browser-input#handoff-1' }),
    takeInput: async () => { captured += 1; return Buffer.from(SENTINEL, 'utf8'); },
    inputComplete: async () => {},
  };
  const { runtime, dir } = await runtimeFor(fixture.port, host);

  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/private` });
  expect(opened.isError, JSON.stringify(opened.content)).not.toBe(true);
  const page = String(opened.content[0]!.text);
  // The script ran and the field is reported as private, with no secure value anywhere near it.
  expect(page).toContain('nothing typed yet');
  const ref = /"Private input \(secure handoff required\)" \[ref=(e\d+)\]/.exec(page)?.[1];
  expect(ref, page).toBeTruthy();

  // Typing a private field directly is still refused; only the handoff may fill it.
  expect((await runtime.callTool('browser_type', { target: ref, text: 'ordinary text' })).isError).toBe(true);

  const handed = await runtime.callTool('browser_secure_input', { target: ref });
  expect(handed.isError, JSON.stringify(handed.content)).not.toBe(true);
  expect(captured).toBe(1);
  expect(JSON.stringify(handed)).not.toContain(SENTINEL);

  // The site's script has now echoed the secret into page text. The snapshot must not.
  const after = await runtime.callTool('browser_snapshot', {});
  const text = JSON.stringify(after);
  expect(text).not.toContain(SENTINEL);
  expect(text).toContain('[private page control]');
  expect(text).toContain('private page content hidden');

  // The screenshot masks the whole body, and nothing private reaches the evidence log.
  const shot = await runtime.callTool('browser_take_screenshot', {});
  const image = shot.content.find(part => part.type === 'image') as { data?: string } | undefined;
  expect(Buffer.from(image!.data!, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(JSON.stringify(shot)).not.toContain(SENTINEL);
  expect(readFileSync(join(dir, 'actions.jsonl'), 'utf8')).not.toContain(SENTINEL);

  // Submitting is free in general; a page that took a private entry is still not the agent's to
  // activate - the user finishes it themselves.
  const clicked = await runtime.callTool('browser_click', { target: ref });
  expect(clicked.isError).toBe(true);
}, 180000);
