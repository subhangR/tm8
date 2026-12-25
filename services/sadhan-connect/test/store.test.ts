import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';

test('OAuth state survives restart and stores neither opaque IDs nor upstream credentials in plaintext', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sadhan-store-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'oauth.sqlite'); const key = randomBytes(32);
  let store = new Store(path, key);
  await store.put('AccessToken', 'synthetic-opaque-token-id', { upstream: 'synthetic-private-upstream-session', grantId: 'grant-one' }, 600);
  store.close();
  for (const file of readdirSync(dir)) {
    const bytes = readFileSync(join(dir, file));
    assert.equal(bytes.includes('synthetic-opaque-token-id'), false);
    assert.equal(bytes.includes('synthetic-private-upstream-session'), false);
  }
  store = new Store(path, key); t.after(() => store.close());
  assert.equal((await store.get<{ upstream: string }>('AccessToken', 'synthetic-opaque-token-id'))?.upstream, 'synthetic-private-upstream-session');
  await store.revokeGrant('grant-one'); assert.equal(await store.get('AccessToken', 'synthetic-opaque-token-id'), undefined);
});

test('pending consent is consumed atomically, expiry is enforced, and used authorization codes stay marked', async t => {
  const store = new Store(':memory:', randomBytes(32)); t.after(() => store.close());
  await store.put('Pending', 'one', { test: true }, 600);
  const [first, second] = await Promise.all([store.take('Pending', 'one'), store.take('Pending', 'one')]);
  assert.ok(first); assert.equal(second, undefined);
  await store.put('AccessToken', 'expired', {}, -1); assert.equal(await store.get('AccessToken', 'expired'), undefined);
  await store.put('AuthorizationCode', 'code', { grantId: 'g' }, 600);
  store.consume('AuthorizationCode', 'code');
  assert.ok((await store.get('AuthorizationCode', 'code'))?.consumed);
});

test('a revoked or expired connection is reported once, after its records are gone', async t => {
  const store = new Store(':memory:', randomBytes(32)); t.after(() => store.close());
  const ended: unknown[] = [];
  store.onEnded = async connection => { ended.push([connection.grantId, await store.get('Connection', String(connection.grantId))]); throw new Error('Sadhan is down'); };
  for (const id of ['one', 'two']) { await store.put('Connection', id, { grantId: id }, 600); await store.put('AccessToken', `t-${id}`, { grantId: id }, 600); }
  await store.revokeGrant('one'); await store.revokeGrant('one');
  assert.deepEqual(ended, [['one', undefined]]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3600 * 1000 });
  await store.sweep(); await store.sweep();
  assert.deepEqual(ended, [['one', undefined], ['two', undefined]]);
});

test("ChatGPT's one shared registration is kept, and every other registration still expires after thirty days", async t => {
  const store = new Store(':memory:', randomBytes(32)); t.after(() => store.close());
  const clients = new (store.adapter())('Client'); const chatgpt = 'https://chatgpt.com/connector/oauth/abc';
  await clients.upsert('chatgpt', { redirect_uris: [chatgpt] });
  await clients.upsert('other', { redirect_uris: ['https://assistant.example/callback'] });
  await clients.upsert('mixed', { redirect_uris: [chatgpt, 'https://assistant.example/callback'] });
  await clients.upsert('lookalike', { redirect_uris: ['https://chatgpt.com.example/callback'] });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 86400_000 });
  assert.deepEqual((await clients.find('chatgpt'))?.redirect_uris, [chatgpt]);
  for (const id of ['other', 'mixed', 'lookalike']) assert.equal(await clients.find(id), undefined, id);
});
