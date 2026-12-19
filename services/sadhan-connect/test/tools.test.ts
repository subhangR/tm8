import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createTools } from '../src/tools.js';
import { fixture, ENTITY, SPACE, IDENTITY } from './fixture.js';

async function connected(f: Awaited<ReturnType<typeof fixture>>, scopes: string[]) {
  const server = createTools(f.api, { token: 'tm8s_fixture_pin', spaceId: SPACE, identityId: IDENTITY,
    spaceName: 'Fixture team', clientId: 'fixture', expiresAt: new Date(Date.now() + 600000).toISOString() }, scopes);
  const client = new Client({ name: 'fixture', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

test('read tools page results and never return another space or expose a raw API operation', async t => {
  const f = await fixture(); t.after(f.close);
  const c = await connected(f, ['sadhan:read']); t.after(c.close);
  const tools = await c.client.listTools(); assert.equal(tools.tools.length, 6);
  assert.equal(tools.tools.some(tool => /exec|credential|invoke|spawn/.test(tool.name)), false);
  const listed = await c.client.callTool({ name: 'sadhan_list_items', arguments: {} });
  assert.equal(listed.isError, undefined); assert.equal((listed.structuredContent as any).nextCursor, 'next-fixture-page');
  const read = await c.client.callTool({ name: 'sadhan_read_item', arguments: { id: ENTITY, offset: 0, limit: 7 } });
  assert.equal((read.structuredContent as any).text, 'Fixture'); assert.equal((read.structuredContent as any).nextOffset, 7);
  f.state.foreign = true;
  assert.equal((await c.client.callTool({ name: 'sadhan_read_item', arguments: { id: ENTITY } })).isError, true);
});

test('read-only consent blocks writes; granted writes preserve mutation IDs and reject stale versions', async t => {
  const f = await fixture(); t.after(f.close);
  const r = await connected(f, ['sadhan:read']); t.after(r.close);
  const input = { id: ENTITY, title: 'Updated', expectedVersion: 1, mutationId: '66666666-6666-4666-8666-666666666666' };
  assert.equal((await r.client.callTool({ name: 'sadhan_rename_item', arguments: input })).isError, true);
  assert.equal(f.state.writeCount, 0);
  const w = await connected(f, ['sadhan:read', 'sadhan:write']); t.after(w.close);
  assert.equal((await w.client.callTool({ name: 'sadhan_rename_item', arguments: input })).isError, undefined);
  assert.equal((f.state.lastWrite as any).clientMutationId, input.mutationId);
  f.state.version = 2;
  assert.equal((await w.client.callTool({ name: 'sadhan_rename_item', arguments: input })).isError, true);
  assert.equal(f.state.writeCount, 1);
  assert.equal((await w.client.callTool({ name: 'sadhan_create_item', arguments: { kind: 'task', title: 'Task', text: '',
    summary: 'Task summary', whenToUse: 'When checking this task', parentId: ENTITY, mutationId: input.mutationId } })).isError, true);
  assert.equal(f.state.writeCount, 1);
});
