/**
 * Through the whole HTTP frame, with a UI bundle on disk, as a node really runs. The routes' own
 * suites mount them alone, which is how `/browser-input` was broken on every node with a UI and no
 * test noticed: the bundle's fallback answered the link before the route was asked.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CollabError } from '@tm8/contract';
import { createSimpleBrowserRoute } from '../../src/browser/simple-route.js';
import { BrowserSimpleService } from '../../src/browser/simple-service.js';
import { HandlerRegistry } from '../../src/facade/index.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import { createStaticHandler } from '../../src/http/static.js';
import type { IdentityResolver } from '../../src/http/types.js';
import { createSavedLoginsRoute } from '../../src/saved-logins/route.js';
import type { SavedLoginStore } from '../../src/saved-logins/store.js';

const SPACE = '00000000-0000-4000-8000-00000000000a', LOGIN = '00000000-0000-4000-8000-0000000000b1';
const calls: Array<[string, ...unknown[]]> = [];
let server: FacadeServer; let base: string; let service: BrowserSimpleService;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'saved-logins-http-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>the app</title>');
  /** As the node resolves them: no credential on loopback is the owner, unless the caller opts out of that. */
  const resolveIdentity: IdentityResolver = async (headers, ctx) => {
    const token = String(headers.authorization ?? '').replace('Bearer ', '');
    if (token === '') return ctx?.disableAutoOwner ? { kind: 'anonymous' } : { kind: 'auto-owner', identityId: 'owner', authKind: 'browser' };
    if (token === 'person') return { kind: 'bearer', authKind: 'browser', identityId: 'owner', sessionId: 's', sessionSpaceId: SPACE };
    if (token === 'agent' || token === 'cli') return { kind: 'bearer', authKind: token, identityId: 'owner', sessionId: 's', sessionSpaceId: SPACE };
    throw new CollabError('unauthenticated', 'invalid token');
  };
  const store = {
    list: async (...a: unknown[]) => { calls.push(['list', ...a]); return []; }, remove: async (...a: unknown[]) => { calls.push(['remove', ...a]); },
    save: async (...a: unknown[]) => { calls.push(['save', ...a]); return { id: LOGIN }; }, update: async (...a: unknown[]) => { calls.push(['update', ...a]); return { id: LOGIN }; },
  } as unknown as SavedLoginStore;
  service = new BrowserSimpleService({ file: join(dir, 'jobs.json'), captureOrigin: 'https://tm8.example.com', authorize: async () => true, notice: async () => {} });
  server = createFacadeServer({
    config: { host: '127.0.0.1', port: 0, uiDir: undefined, maxBodyBytes: 1024 * 1024, databaseUrl: undefined },
    registry: new HandlerRegistry(), staticHandler: createStaticHandler(dir), identityResolver: resolveIdentity,
    simpleBrowserRoute: createSimpleBrowserRoute({ service, captureOrigin: 'https://tm8.example.com', resolveIdentity, binding: async () => null }),
    savedLoginsRoute: createSavedLoginsRoute({ store, agentsCanUse: true }),
  });
  ({ url: base } = await server.listen());
});
afterAll(async () => { service.close(); await server.close(); });

const call = async (method: string, path: string, token = '', body?: unknown) => {
  const response = await fetch(`${base}${path}`, { method, headers: { 'x-tm8-client': 'test', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
  return { status: response.status, text: await response.text(), headers: response.headers };
};

describe('a one-time link', () => {
  it('opens the entry page, not the app', async () => {
    const page = await call('GET', '/browser-input');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Add your login for'); expect(page.text).not.toContain('the app');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
  it('leaves every other address to the app', async () => {
    for (const path of ['/', '/browser-inputs', '/s/x/settings/vault']) expect((await call('GET', path)).text, path).toContain('the app');
  });
});

describe('the saved-logins API', () => {
  const list = `/v2/spaces/${SPACE}/saved-logins`, one = `/v2/saved-logins/${LOGIN}`;
  const typed = { site: 'shop.com', username: 'me', password: 'pw-sentinel' };
  it('is a person\'s: not the loopback owner\'s, an agent\'s or a terminal\'s', async () => {
    for (const [token, status] of [['', 401], ['nobody', 401], ['agent', 403], ['cli', 403]] as const) {
      for (const [method, path, body] of [['GET', list], ['POST', list, typed], ['PATCH', one, { label: 'x' }], ['DELETE', one]] as const) {
        expect((await call(method, path, token, body)).status, `${token || 'loopback'} ${method}`).toBe(status);
      }
    }
    expect(calls).toEqual([]);
  });
  it('lists, adds, changes and deletes for the signed-in person', async () => {
    expect(JSON.parse((await call('GET', list, 'person')).text).data).toEqual({ logins: [], agentsCanUse: true });
    const added = await call('POST', list, 'person', typed);
    expect(added.status).toBe(201); expect(added.text).not.toContain('pw-sentinel'); expect(added.headers.get('cache-control')).toBe('no-store');
    await call('PATCH', one, 'person', { visibility: 'space' }); await call('DELETE', one, 'person');
    const claims = expect.objectContaining({ identityId: 'owner', authKind: 'browser', sessionSpaceId: SPACE });
    expect(calls).toEqual([['list', claims, SPACE], ['save', claims, SPACE, { ...typed, label: '', codeKey: '', visibility: null }],
      ['update', claims, LOGIN, { label: null, visibility: 'space', forgetCodeKey: false }], ['remove', claims, LOGIN]]);
  });
  it('refuses a broken body without quoting it', async () => {
    const broken = await call('POST', list, 'person', '{"password":"pw-sentinel"');
    expect(broken.status).toBe(400); expect(broken.text).not.toContain('pw-sentinel');
    expect((await call('PUT', list, 'person', typed)).status).toBe(404);
    expect((await call('GET', '/v2/spaces/not-an-id/saved-logins', 'person')).status).toBe(404);
  });
});
