import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Api } from '../src/api.js';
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
  const tools = await c.client.listTools(); assert.equal(tools.tools.length, 62);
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

test('every agent tool needs the agents permission, and no tool reaches credentials or access settings', async t => {
  const f = await fixture(); t.after(f.close);
  const c = await connected(f, ['sadhan:read', 'sadhan:write']); t.after(c.close);
  const { tools } = await c.client.listTools();
  assert.equal(tools.some(tool => /credential|password|token|invite|role|bridge|terminal/.test(tool.name)), false);
  for (const tool of tools) { assert.ok(tool.title, tool.name); assert.ok(tool.name.length <= 64);
    assert.equal(tool.annotations?.readOnlyHint, !tool.annotations?.destructiveHint, tool.name); }
  const id = ENTITY, mutationId = '66666666-6666-4666-8666-666666666666', expectedVersion = 1; const before = f.calls.length;
  const agents: Record<string, Record<string, unknown>> = {
    sadhan_create_teammate: { name: 'A', instructions: 'x', mutationId }, sadhan_update_teammate: { id, expectedVersion, role: 'x', mutationId },
    sadhan_create_skill: { name: 'A', description: 'x', instructions: 'x', mutationId }, sadhan_update_skill: { id, expectedVersion, description: 'x', mutationId },
    sadhan_set_teammate_skill: { teammateId: id, skillId: id, equipped: true, mutationId }, sadhan_start_session: { teammateId: id, taskId: id, mutationId },
    sadhan_start_chat: { teammateId: id, message: 'x', model: 'm', mutationId }, sadhan_send_to_agent: { id, message: 'x', mutationId },
    sadhan_create_loop: { title: 'A', teammateId: id, schedule: '* * * * *', instructions: 'x', mutationId }, sadhan_update_loop: { id, expectedVersion, title: 'x', mutationId },
    sadhan_set_loop_enabled: { id, expectedVersion, enabled: true, mutationId }, sadhan_run_loop: { id, mutationId }, sadhan_list_project_folders: {},
    sadhan_add_github_project: { repository: 'a/b', folder: '/x', mutationId },
    sadhan_stop_agent: { id, mutationId }, sadhan_resume_session: { id, mutationId } };
  for (const [name, args] of Object.entries(agents)) {
    const result = await c.client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name); assert.match((result.content as any)[0].text, /may not run agents/, name);
  }
  assert.equal(f.calls.length, before, 'a refused tool never reaches Sadhan'); assert.equal(f.state.writeCount, 0);
});

test('a session gets the access the user asked for, and auto when they did not say', async t => {
  const sent: any[] = [];
  const api = new Api('https://tm8.test', async (input, init) => {
    const path = new URL(String(input)).pathname; const ok = (data: unknown) => Response.json({ data });
    if (path === '/v2/auth/session') return ok({ authKind: 'bearer', account: { identityId: IDENTITY, username: 'fixture' },
      session: { sessionId: ENTITY, kind: 'browser', spaceId: SPACE, expiresAt: new Date(Date.now() + 600000).toISOString() } });
    if (path === '/v2/execution/spawn') { sent.push(JSON.parse(String(init?.body))); return ok({ started: true }); }
    return ok({ id: ENTITY, spaceId: SPACE, kind: 'team_member', title: 'Helper', version: 1 });
  });
  const c = await connected({ api } as any, ['sadhan:read', 'sadhan:agents']); t.after(c.close);
  const start = (more: object) => c.client.callTool({ name: 'sadhan_start_session', arguments: { teammateId: ENTITY, newTaskTitle: 'Ship it',
    instructions: 'Commit, open a PR, merge it and deploy.', mutationId: ENTITY, ...more } });
  assert.equal((await start({ access: 'fullAccess', projectId: ENTITY })).isError, undefined);
  assert.equal(sent[0].accessMode, 'fullAccess'); assert.equal(sent[0].promptExtra, 'Commit, open a PR, merge it and deploy.');
  assert.equal(sent[0].projectId, ENTITY);
  await start({}); assert.equal(sent[1].accessMode, 'auto');
});
