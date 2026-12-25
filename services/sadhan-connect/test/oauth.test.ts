import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, RESOURCE, SPACE, CALLBACK, SESSION } from './fixture.js';
import { destination } from '../src/interactions.js';

test('browser sign-in, explicit space consent, PKCE exchange and authenticated MCP work end to end', async t => {
  const f = await fixture(); t.after(f.close);
  const missing = await f.request('/sadhan/mcp', { method: 'POST' });
  assert.equal(missing.status, 401); assert.match(missing.headers.get('www-authenticate')!, /resource_metadata/);
  const metadata = await (await f.request('/.well-known/oauth-protected-resource/sadhan/mcp')).json();
  assert.equal(metadata.resource, RESOURCE);
  const { tokens } = await f.authorize();
  assert.ok(tokens.access_token); assert.ok(tokens.refresh_token);
  const auth = await f.verifyAccessToken(tokens.access_token);
  assert.equal(auth.resource?.href, RESOURCE); assert.ok(auth.scopes.includes('sadhan:write'));
  const rpc = async (method: string, params?: unknown) => f.request('/sadhan/mcp', {
    method: 'POST', headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const initialized = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } });
  assert.equal(initialized.status, 200, await initialized.clone().text());
  const listed = await rpc('tools/list'); assert.equal(listed.status, 200, await listed.clone().text());
  const body = await listed.text(); assert.match(body, /sadhan_read_item/); assert.doesNotMatch(body, /tm8s_fixture/);
  assert.equal(body.match(/"title":"/g)?.length, 66, 'the Claude directory requires a title on every tool');
  const called = await rpc('tools/call', { name: 'sadhan_connected_space', arguments: {} });
  assert.equal(called.status, 200); assert.match(await called.text(), new RegExp(SPACE));
});

test('codes are single-use, refresh tokens rotate, and refresh revocation stops the grant', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.authorize();
  const replay = await f.postForm('/connect/token', { grant_type: 'authorization_code', code: flow.code,
    client_id: flow.client.client_id, code_verifier: flow.verifier, redirect_uri: CALLBACK, resource: RESOURCE });
  assert.equal(replay.status, 400);
  // Code replay may revoke its grant; use a separate grant for refresh checks.
  const fresh = await f.authorize();
  const rotated = await f.postForm('/connect/token', { grant_type: 'refresh_token', refresh_token: fresh.tokens.refresh_token,
    client_id: fresh.client.client_id, resource: RESOURCE });
  assert.equal(rotated.status, 200, await rotated.clone().text());
  const tokens = await rotated.json(); assert.notEqual(tokens.refresh_token, fresh.tokens.refresh_token);
  await f.verifyAccessToken(tokens.access_token);
  const revoked = await f.postForm('/connect/token/revocation', { token: tokens.refresh_token,
    token_type_hint: 'refresh_token', client_id: fresh.client.client_id });
  assert.equal(revoked.status, 200);
  await assert.rejects(f.verifyAccessToken(tokens.access_token));
});

test('redirect changes and missing PKCE are refused before sign-in; unsafe client URL metadata is rejected', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.begin();
  const query = new URLSearchParams({ client_id: flow.client.client_id, redirect_uri: 'https://different.example/callback',
    response_type: 'code', scope: 'sadhan:read', resource: RESOURCE });
  const redirect = await f.request(`/connect/auth?${query}`, {}, true);
  assert.equal(redirect.status, 400); assert.equal(redirect.headers.get('location'), null);
  query.set('redirect_uri', CALLBACK);
  const noPkce = await f.request(`/connect/auth?${query}`, {}, true);
  const location = noPkce.headers.get('location');
  assert.ok(noPkce.status === 400 || (location && new URL(location).searchParams.get('error') === 'invalid_request'));
  const registration = await f.request('/connect/reg', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [CALLBACK], jwks_uri: 'https://untrusted.example/keys' }) });
  assert.equal(registration.status, 400);
});

test('an OAuth read-only grant remains usable for reads but never authorizes writes', async t => {
  const f = await fixture(); t.after(f.close);
  const { tokens } = await f.authorize('sadhan:read');
  const verified = await f.verifyAccessToken(tokens.access_token);
  assert.deepEqual(verified.scopes, ['sadhan:read']);
  assert.equal(tokens.scope, 'sadhan:read');
});

test('connecting a second assistant preserves the first connection and revocation stays per grant', async t => {
  const f = await fixture(); t.after(f.close);
  const first = await f.authorize();
  const second = await f.authorize();
  await f.verifyAccessToken(first.tokens.access_token);
  await f.verifyAccessToken(second.tokens.access_token);
  const revoked = await f.postForm('/connect/token/revocation', { token: first.tokens.refresh_token,
    token_type_hint: 'refresh_token', client_id: first.client.client_id });
  assert.equal(revoked.status, 200);
  await assert.rejects(f.verifyAccessToken(first.tokens.access_token));
  await f.verifyAccessToken(second.tokens.access_token);
});

test('revoked tm8 login, lost membership, and invalid access token cannot access MCP', async t => {
  const f = await fixture(); t.after(f.close);
  const { tokens } = await f.authorize();
  await assert.rejects(f.verifyAccessToken('not-a-valid-token'));
  f.state.member = false; await assert.rejects(f.verifyAccessToken(tokens.access_token));
  f.state.member = true; f.state.active = false; await assert.rejects(f.verifyAccessToken(tokens.access_token));
});

test('interaction pages let a real browser post the forms and follow the redirect to the callback', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.begin();
  const page = await f.request(flow.interaction, {}, true);
  // no-referrer makes browsers send `Origin: null`; form-action also governs the redirect after a submit.
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.ok(page.headers.get('content-security-policy')!.includes(`form-action 'self' ${new URL(CALLBACK).origin};`));
});

test('a space password is asked for only when the space needs it, and a mistake can be retried', async t => {
  const f = await fixture(); t.after(f.close);
  f.state.spacePassword = 'fixture-space-password';
  const flow = await f.begin();
  const chooser = await (await f.request(flow.interaction, {}, true)).text();
  assert.doesNotMatch(chooser, /name="spacePassword"/);
  let csrf = chooser.match(/name="csrf" value="([a-f0-9]+)"/)![1]!;
  for (const [sent, problem] of [['', 'space_password_required'], ['wrong', 'space_password_rejected']] as const) {
    const refused = await f.postForm(`${flow.interaction}/approve`, { csrf, spaceId: SPACE, spacePassword: sent }, true);
    assert.equal(refused.status, 303);
    assert.match(refused.headers.get('location')!, new RegExp(`problem=${problem}`));
    const step = await (await f.request(refused.headers.get('location')!, {}, true)).text();
    assert.match(step, /name="spacePassword"/);
    csrf = step.match(/name="csrf" value="([a-f0-9]+)"/)![1]!;
  }
  const approved = await f.postForm(`${flow.interaction}/approve`, { csrf, spaceId: SPACE, spacePassword: 'fixture-space-password' }, true);
  assert.equal(approved.status, 303);
  assert.doesNotMatch(approved.headers.get('location')!, /problem=/);
});

test('the consent page names the account and can switch away from the browser login', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.begin();
  const chooser = await (await f.request(flow.interaction, {}, true)).text();
  assert.match(chooser, /Signed in as <strong>fixture<\/strong>/);
  const csrf = chooser.match(/name="csrf" value="([a-f0-9]+)"/)![1]!;
  const foreign = await f.request(`${flow.interaction}/switch`, { method: 'POST', headers: { origin: 'https://other.example',
    'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }) }, true);
  assert.equal(foreign.status, 403);
  const before = f.calls.filter(call => call.path === '/v2/auth/logout').length;
  const switched = await f.postForm(`${flow.interaction}/switch`, { csrf }, true);
  assert.equal(switched.status, 303);
  assert.equal(f.calls.filter(call => call.path === '/v2/auth/logout').length, before + 1);
  assert.match(await (await f.request(flow.interaction, {}, true)).text(), /name="username"/);
});

test('consent cancellation creates no OAuth code and rejects foreign-origin form posts', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.begin();
  const foreign = await f.request(`${flow.interaction}/approve`, { method: 'POST', headers: { origin: 'https://other.example',
    'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf: flow.csrf, spaceId: SPACE }) }, true);
  assert.equal(foreign.status, 403);
  const denied = await f.postForm(`${flow.interaction}/deny`, { csrf: flow.csrf }, true);
  assert.equal(denied.status, 303);
  const resumed = await f.request(denied.headers.get('location')!, {}, true);
  const callback = new URL(resumed.headers.get('location')!);
  assert.equal(callback.searchParams.get('error'), 'access_denied'); assert.equal(callback.searchParams.has('code'), false);
});

test('the public guide and privacy notice are served without sign-in and state what each permission allows', async t => {
  const f = await fixture(); t.after(f.close);
  const guide = await f.request('/connect/docs');
  assert.equal(guide.status, 200); assert.match(guide.headers.get('content-type')!, /text\/html/);
  const html = await guide.text();
  for (const part of ['Read', 'Create and edit', 'Run agents and chats', 'cannot reach passwords']) assert.ok(html.includes(part), part);
  assert.equal((await f.request('/connect/privacy')).status, 200);
  const listed = await f.request('/connect/docs.', { redirect: 'manual' });
  assert.equal(listed.status, 301); assert.equal(listed.headers.get('location'), '/connect/docs');
});

test('a connection keeps refreshing after the one-hour browser sign-in ends, until access is revoked', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.authorize();
  const refresh = (token: string) => f.postForm('/connect/token', { grant_type: 'refresh_token', refresh_token: token,
    client_id: flow.client.client_id, resource: RESOURCE });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 3600 * 1000 });
  const later = await refresh(flow.tokens.refresh_token);
  assert.equal(later.status, 200, await later.clone().text());
  const tokens = await later.json();
  await f.verifyAccessToken(tokens.access_token);
  f.state.active = false;
  await assert.rejects(f.verifyAccessToken(tokens.access_token));
});

test('running agents follows the box on the sign-in page, whatever the assistant asks for', async t => {
  const f = await fixture(); t.after(f.close);
  const all = 'sadhan:read sadhan:write sadhan:agents';
  const started = await f.begin(all);
  const page = await (await f.request(started.interaction, {}, true)).text();
  assert.match(page, /name="agents"[^>]* checked/);
  f.config.agentsByDefault = false;
  assert.doesNotMatch(await (await f.request(started.interaction, {}, true)).text(), /name="agents"[^>]* checked/);
  const plain = await f.authorize(all);
  assert.deepEqual((await f.verifyAccessToken(plain.tokens.access_token)).scopes.sort(), ['sadhan:read', 'sadhan:write']);
  const refreshed = await (await f.postForm('/connect/token', { grant_type: 'refresh_token', refresh_token: plain.tokens.refresh_token,
    client_id: plain.client.client_id, resource: RESOURCE })).json();
  assert.equal((await f.verifyAccessToken(refreshed.access_token)).scopes.includes('sadhan:agents'), false);
  const ticked = await f.authorize(all, { agents: 'on' });
  assert.ok((await f.verifyAccessToken(ticked.tokens.access_token)).scopes.includes('sadhan:agents'));
  // A tick cannot add a permission the assistant did not ask for.
  const forged = await f.authorize('sadhan:read', { agents: 'on' });
  assert.deepEqual((await f.verifyAccessToken(forged.tokens.access_token)).scopes, ['sadhan:read']);
});

test('signing in again after an expired connection asks for every permission, not just read', async t => {
  const f = await fixture(); t.after(f.close);
  const scopeOf = (response: Response) => response.headers.get('www-authenticate')!.match(/scope="([^"]+)"/)![1];
  const first = await f.request('/sadhan/mcp', { method: 'POST' });
  const expired = await f.request('/sadhan/mcp', { method: 'POST', headers: { authorization: 'Bearer no-longer-valid', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(expired.status, 401);
  assert.equal(scopeOf(expired), 'sadhan:read sadhan:write sadhan:agents'); assert.equal(scopeOf(expired), scopeOf(first));
  assert.match(expired.headers.get('www-authenticate')!, /resource_metadata=/);
});

test('full access starts unticked, needs the agents box, and is stored with the connection', async t => {
  const f = await fixture(); t.after(f.close);
  const all = 'sadhan:read sadhan:write sadhan:agents';
  const started = await f.begin(all);
  const page = await (await f.request(started.interaction, {}, true)).text();
  assert.match(page, /name="fullAccess" value="on">/);
  const stored = async (scope: string, form: Record<string, string>) => {
    const flow = await f.authorize(scope, form); const auth = await f.verifyAccessToken(flow.tokens.access_token);
    return f.store.get<any>('Connection', String(auth.extra!.connectionId));
  };
  assert.equal((await stored(all, { agents: 'on' })).fullAccess, false);
  assert.equal((await stored(all, { fullAccess: 'on' })).fullAccess, false);
  assert.equal((await stored('sadhan:read', { agents: 'on', fullAccess: 'on' })).fullAccess, false);
  const full = await stored(all, { agents: 'on', fullAccess: 'on' });
  assert.equal(full.fullAccess, true);
  // Only the id of the wider sign-in is kept.
  assert.equal(full.parentSessionId, SESSION); assert.equal(JSON.stringify(full).includes('tm8s_fixture_gate'), false);
});

test('the space password step keeps both agent boxes', async t => {
  const f = await fixture(); t.after(f.close); f.state.spacePassword = 'fixture-space-password';
  const flow = await f.begin('sadhan:read sadhan:write sadhan:agents');
  const asked = await f.postForm(`${flow.interaction}/approve`, { csrf: flow.csrf, spaceId: SPACE, agents: 'on', fullAccess: 'on' }, true);
  const page = await (await f.request(asked.headers.get('location')!, {}, true)).text();
  assert.match(page, /type="hidden" name="agents" value="on"/); assert.match(page, /type="hidden" name="fullAccess" value="on"/);
});

test('disconnecting ends the Sadhan session and the sign-in behind it', async t => {
  const f = await fixture(); t.after(f.close);
  const flow = await f.authorize(); f.calls.length = 0;
  const revoked = await f.postForm('/connect/token/revocation', { token: flow.tokens.refresh_token, token_type_hint: 'refresh_token', client_id: flow.client.client_id });
  assert.equal(revoked.status, 200);
  const logouts = f.calls.filter(call => call.path === '/v2/auth/logout');
  assert.equal(logouts.length, 1); assert.match(logouts[0]!.token, /tm8s_fixture_pin$/); assert.deepEqual(logouts[0]!.body, { sessionId: SESSION });
  await assert.rejects(f.verifyAccessToken(flow.tokens.access_token));
});

test('the sign-in page says where the request comes from and warns about an unknown app', async t => {
  const f = await fixture(); t.after(f.close);
  const started = await f.begin();
  const page = await (await f.request(started.interaction, {}, true)).text();
  assert.match(page, /role="alert">This request comes from <strong>assistant\.example<\/strong>, which Sadhan does not know/);
  assert.deepEqual(destination('https://claude.ai/api/mcp/auth_callback'), { text: 'claude.ai', known: true });
  assert.deepEqual(destination('http://localhost:4000/callback'), { text: 'an app on this computer', known: true });
  for (const fake of ['https://claude.ai.example/callback', 'https://notclaude.ai/callback', 'https://claude.ai:8443/callback']) assert.equal(destination(fake).known, false, fake);
});

test('a busy or restarting Sadhan is a retry, never a sign-out', async t => {
  const f = await fixture(); t.after(f.close);
  const { tokens } = await f.authorize();
  const list = () => f.request('/sadhan/mcp', { method: 'POST', headers: { authorization: `Bearer ${tokens.access_token}`,
    'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  for (const down of ['busy', 'unreachable'] as const) {
    f.state.down = down;
    const refused = await list();
    assert.equal(refused.status, 503, down);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    // Either of these would send the assistant to the sign-in page.
    assert.equal(refused.headers.get('www-authenticate'), null);
    assert.doesNotMatch(await refused.text(), /invalid_token|fetch failed|tm8s_/);
    f.state.down = undefined;
    assert.equal((await list()).status, 200, 'the same token works once Sadhan is back');
  }
  // Real refusals still end in a sign-in.
  f.state.member = false; assert.equal((await list()).status, 401);
  f.state.member = true; f.state.active = false; assert.equal((await list()).status, 401);
});

test('the terms page is public, and the ChatGPT domain token is served only when it is set', async t => {
  const f = await fixture(); t.after(f.close);
  const page = await f.request('/connect/terms');
  assert.equal(page.status, 200); assert.match(await page.text(), /Terms of use/);
  assert.equal((await f.request('/.well-known/openai-apps-challenge')).status, 404);
  f.config.openaiChallenge = 'tok_ChatGPT-123';
  const token = await f.request('/.well-known/openai-apps-challenge');
  assert.equal(token.status, 200); assert.match(token.headers.get('content-type') ?? '', /^text\/plain/); assert.equal(await token.text(), 'tok_ChatGPT-123');
});
