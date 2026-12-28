import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { generateKeyPair, exportJWK } from 'jose';
import { Api } from '../src/api.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';

export const SPACE = '11111111-1111-4111-8111-111111111111';
export const OTHER = '22222222-2222-4222-8222-222222222222';
export const ENTITY = '33333333-3333-4333-8333-333333333333';
export const IDENTITY = 'id_44444444-4444-4444-8444-444444444444';
export const SESSION = '55555555-5555-4555-8555-555555555555';
export const PINNED = '77777777-7777-4777-8777-777777777777';
/** A comment on the fixture item, and one on an item the connection may not read. */
export const MESSAGE = '88888888-8888-4888-8888-888888888888';
export const HIDDEN_MESSAGE = '99999999-9999-4999-8999-999999999999';
export const HIDDEN_ANCHOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const CALLBACK = 'https://assistant.example/callback';
export const ORIGIN = 'https://tm8.test';
export const RESOURCE = `${ORIGIN}/sadhan/mcp`;

export async function fixture() {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(privateKey), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
  const config: Config = { origin: ORIGIN, upstream: ORIGIN, database: ':memory:',
    encryptionKey: randomBytes(32), cookieKeys: [randomBytes(32).toString('hex')], jwks: { keys: [jwk] }, port: 17779, agentsByDefault: true };
  const store = new Store(':memory:', config.encryptionKey);
  const state = { spacePassword: '', down: undefined as 'busy' | 'unreachable' | undefined, active: true, member: true, writeCount: 0, lastWrite: undefined as unknown, foreign: false, version: 1, kind: 'doc',
    lastSearch: undefined as Record<string, string> | undefined };
  const calls: { path: string; method: string; token: string; body?: any }[] = [];
  const api = new Api(ORIGIN, async (input, init) => {
    const url = new URL(String(input)); const path = url.pathname;
    const headers = new Headers(init?.headers); const token = headers.get('authorization') ?? '';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method: init?.method ?? 'GET', token, body });
    assert.equal(init?.redirect, 'error');
    const ok = (data: unknown) => Response.json({ data });
    const fail = (status: number) => Response.json({ error: { code: 'test_error' } }, { status });
    if (state.down === 'unreachable') throw new TypeError('fetch failed');
    if (state.down === 'busy') return fail(503);
    if (path === '/v2/auth/login') {
      assert.deepEqual(Object.keys(body).sort(), ['kind', 'label', 'password', 'username']);
      return body.username === 'fixture' && body.password === 'fixture-password' ? ok({ token: 'tm8s_fixture_gate' }) : fail(401);
    }
    if (!state.active || !token.startsWith('Bearer tm8s_fixture_')) return fail(401);
    if (path === '/v2/auth/session') return ok({ authKind: 'bearer', account: { identityId: IDENTITY, username: 'fixture' },
      session: { sessionId: token.endsWith('_pin') ? PINNED : SESSION, kind: 'browser', spaceId: token.endsWith('_pin') ? SPACE : null, expiresAt: new Date(Date.now() + 86400000).toISOString().replace('Z', '+00:00') } });
    // Source contract: facade/handlers/spaces.ts spacesList returns an array.
    if (path === '/v2/spaces') return ok([{ id: SPACE, name: 'Fixture team' }]);
    // Enforced space sessions: only a pinned session may read a space directly.
    if (path === `/v2/spaces/${SPACE}`) return state.member && token.endsWith('_pin') ? ok({ id: SPACE, name: 'Fixture team' }) : fail(403);
    if (path === '/v2/auth/space/enter') {
      assert.ok(!('clientMutationId' in body));
      if (body.spaceId !== SPACE || !state.member) return fail(403);
      if (state.spacePassword && body.spacePassword !== state.spacePassword) return Response.json({ error: { code: 'forbidden',
        details: { reason: body.spacePassword ? 'space_password_rejected' : 'space_password_required' } } }, { status: 403 });
      return ok({ token: 'tm8s_fixture_pin', spaceId: SPACE,
        session: { sessionId: PINNED, kind: 'browser', spaceId: SPACE, expiresAt: new Date(Date.now() + 86400000).toISOString().replace('Z', '+00:00') } });
    }
    if (path === '/v2/auth/logout') return ok({ revoked: true, sessionId: SESSION });
    const item = { id: ENTITY, spaceId: state.foreign ? OTHER : SPACE, kind: state.kind, title: 'Fixture notes', version: state.version,
      state: { kind: 'doc', format: 'markdown' }, content: { kind: 'doc', format: 'markdown', body: 'Fixture content' } };
    if (path === `/v2/entities/${ENTITY}` && init?.method === 'GET') return ok(item);
    if (path === '/v2/collections/query') {
      // Source contract: CollectionResultSchema has query + page, not flat items.
      assert.equal(body.spaceId, SPACE); return ok({ query: body, page: { items: [item], nextCursor: 'next-fixture-page' } });
    }
    if (path === '/v2/search') {
      // Source contract: packages/contract/src/search.ts SearchResult. The query string names each key once; lists are comma-separated.
      for (const key of new Set(url.searchParams.keys())) assert.equal(url.searchParams.getAll(key).length, 1, key);
      assert.equal(url.searchParams.get('spaceId'), SPACE);
      state.lastSearch = Object.fromEntries(url.searchParams);
      const at = '2026-01-01T00:00:00.000Z';
      return ok({ schemaVersion: 'tm8.search.v1', mode: 'lexical', reranked: false, items: [
        { id: ENTITY, kind: 'doc', title: 'Fixture notes', snippet: 'Fixture content', at: 'Notes', status: 'in_progress', updatedAt: at, score: 0.91, matched: ['title', 'body'] },
        { id: MESSAGE, kind: 'message', title: '', snippet: 'A comment about the fixture', at: 'Fixture notes', anchorId: ENTITY, updatedAt: at, score: 0.6, matched: ['body'] },
        { id: HIDDEN_MESSAGE, kind: 'message', title: '', snippet: 'A comment on something else', at: 'Build server', anchorId: HIDDEN_ANCHOR, updatedAt: at, score: 0.4, matched: ['body'], duplicates: 1 },
      ], nextCursor: 'next-search-page', omitted: 0, budget: { requested: 4096, used: 700 }, index: { pending: 0, vectorCoverage: 1 },
      warnings: [{ code: 'corrected_terms', message: 'Searched for fixture.' }] });
    }
    if (path === '/v2/entities' || (path === `/v2/entities/${ENTITY}` && init?.method === 'PATCH')) {
      state.writeCount++; state.lastWrite = body;
      if (body.expectedVersion && body.expectedVersion !== state.version) return fail(409);
      return ok({ entity: { ...item, version: state.version + 1 } });
    }
    return fail(404);
  });
  const built = createApp(config, store, api);
  const server = built.app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const local = `http://127.0.0.1:${address.port}`;
  const cookies = new Map<string, string>();
  async function request(path: string, init: RequestInit = {}, browser = false) {
    const target = new URL(path, ORIGIN); assert.equal(target.origin, ORIGIN);
    const headers = new Headers(init.headers); headers.set('host', 'tm8.test'); headers.set('x-forwarded-proto', 'https');
    if (browser && cookies.size) headers.set('cookie', [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
    const response = await new Promise<Response>((resolve, reject) => {
      const request = httpRequest(`${local}${target.pathname}${target.search}`, { method: init.method ?? 'GET',
        headers: Object.fromEntries(headers.entries()) }, incoming => {
        const chunks: Buffer[] = [];
        incoming.on('data', chunk => chunks.push(chunk));
        incoming.on('end', () => {
          const resultHeaders = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) resultHeaders.append(incoming.rawHeaders[i]!, incoming.rawHeaders[i + 1]!);
          resolve(new Response([204, 304].includes(incoming.statusCode!) ? null : Buffer.concat(chunks), { status: incoming.statusCode, headers: resultHeaders }));
        });
      });
      request.on('error', reject); request.end(init.body?.toString());
    });
    if (browser) for (const value of response.headers.getSetCookie()) {
      const [pair] = value.split(';'); const index = pair!.indexOf('=');
      const name = pair!.slice(0, index); const val = pair!.slice(index + 1);
      if (val) cookies.set(name, val); else cookies.delete(name);
    }
    return response;
  }
  const postForm = (path: string, body: Record<string, string>, browser = false) => request(path, {
    method: 'POST', headers: { ...(browser ? { origin: ORIGIN } : {}), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
  }, browser);
  const csrf = (html: string) => { const match = html.match(/name="csrf" value="([a-f0-9]+)"/); assert.ok(match, html.slice(0, 200)); return match[1]!; };
  async function begin(scope = 'sadhan:read sadhan:write') {
    const registration = await request('/connect/reg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      client_name: 'Fixture assistant', scope: 'sadhan:read sadhan:write sadhan:agents', redirect_uris: [CALLBACK, 'https://claude.ai/api/mcp/auth_callback'], response_types: ['code'], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none',
    }) });
    assert.equal(registration.status, 201, await registration.clone().text());
    const client = await registration.json();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: CALLBACK, response_type: 'code',
      scope, resource: RESOURCE, code_challenge_method: 'S256', code_challenge: challenge, state: 'fixture-state' });
    const authorization = await request(`/connect/auth?${query}`, {}, true);
    assert.equal(authorization.status, 303, await authorization.clone().text());
    const interaction = authorization.headers.get('location')!;
    const signin = await request(interaction, {}, true);
    assert.equal(signin.status, 200, await signin.clone().text());
    const login = await postForm(`${interaction}/login`, { csrf: csrf(await signin.text()), username: 'fixture', password: 'fixture-password' }, true);
    assert.equal(login.status, 303, await login.clone().text());
    const consent = await request(login.headers.get('location')!, {}, true);
    assert.equal(consent.status, 200, await consent.clone().text());
    return { client, verifier, interaction, csrf: csrf(await consent.text()) };
  }
  async function authorize(scope?: string, form: Record<string, string> = {}) {
    const started = await begin(scope);
    const approved = await postForm(`${started.interaction}/approve`, { csrf: started.csrf, spaceId: SPACE, ...form }, true);
    assert.equal(approved.status, 303, await approved.clone().text());
    const resumed = await request(approved.headers.get('location')!, {}, true);
    assert.equal(resumed.status, 303, await resumed.clone().text());
    const callback = new URL(resumed.headers.get('location')!);
    assert.equal(callback.origin + callback.pathname, CALLBACK);
    assert.equal(callback.searchParams.get('state'), 'fixture-state');
    assert.ok(callback.searchParams.get('code'), callback.search);
    const code = callback.searchParams.get('code')!;
    const exchange = await postForm('/connect/token', { grant_type: 'authorization_code', code, client_id: started.client.client_id,
      code_verifier: started.verifier, redirect_uri: CALLBACK, resource: RESOURCE });
    assert.equal(exchange.status, 200, await exchange.clone().text());
    return { ...started, code, tokens: await exchange.json() };
  }
  return { ...built, config, store, api, state, calls, request, postForm, begin, authorize,
    close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); } };
}
