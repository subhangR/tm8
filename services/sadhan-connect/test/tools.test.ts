import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Api } from '../src/api.js';
import { createTools } from '../src/tools.js';
import { fixture, ENTITY, SPACE, IDENTITY, MESSAGE } from './fixture.js';

async function connected(f: Awaited<ReturnType<typeof fixture>>, scopes: string[], fullAccess?: boolean) {
  const server = await createTools(f.api, { token: 'tm8s_fixture_pin', spaceId: SPACE, identityId: IDENTITY,
    spaceName: 'Fixture team', clientId: 'fixture', expiresAt: new Date(Date.now() + 600000).toISOString(), fullAccess }, scopes);
  const client = new Client({ name: 'fixture', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

test('read tools page results and never return another space or expose a raw API operation', async t => {
  const f = await fixture(); t.after(f.close);
  const c = await connected(f, ['sadhan:read']); t.after(c.close);
  const tools = await c.client.listTools(); assert.equal(tools.tools.length, 66);
  assert.equal(tools.tools.some(tool => /exec|credential|invoke|spawn/.test(tool.name)), false);
  const listed = await c.client.callTool({ name: 'sadhan_list_items', arguments: {} });
  assert.equal(listed.isError, undefined); assert.equal((listed.structuredContent as any).nextCursor, 'next-fixture-page');
  const read = await c.client.callTool({ name: 'sadhan_read_item', arguments: { id: ENTITY, offset: 0, limit: 7 } });
  assert.equal((read.structuredContent as any).text, 'Fixture'); assert.equal((read.structuredContent as any).nextOffset, 7);
  f.state.foreign = true;
  assert.equal((await c.client.callTool({ name: 'sadhan_read_item', arguments: { id: ENTITY } })).isError, true);
});

test('search returns ranked hits from the connected space, and a message only when its item may be read', async t => {
  const f = await fixture(); t.after(f.close);
  const c = await connected(f, ['sadhan:read']); t.after(c.close);
  const found = await c.client.callTool({ name: 'sadhan_search', arguments: { query: 'fixture notes', kinds: ['doc', 'message'], limit: 5 } });
  assert.equal(found.isError, undefined);
  assert.deepEqual(f.state.lastSearch, { spaceId: SPACE, q: 'fixture notes', kinds: 'doc,message', limit: '5' });
  const result = found.structuredContent as any;
  // The third hit is a comment on an item outside what a connection may read, so it is left out.
  assert.deepEqual(result.items, [
    { id: ENTITY, kind: 'doc', title: 'Fixture notes', snippet: 'Fixture content', at: 'Notes', status: 'in_progress', updatedAt: '2026-01-01T00:00:00.000Z', score: 0.91 },
    { id: MESSAGE, kind: 'message', title: '', snippet: 'A comment about the fixture', at: 'Fixture notes', anchorId: ENTITY, updatedAt: '2026-01-01T00:00:00.000Z', score: 0.6 },
  ]);
  assert.equal(result.nextCursor, 'next-search-page');
  assert.deepEqual(result.warnings, [{ code: 'corrected_terms', message: 'Searched for fixture.' }]);
  // With no kinds asked for, the readable kinds are named one by one; nothing that holds access settings is searched.
  assert.equal((await c.client.callTool({ name: 'sadhan_search', arguments: { query: 'fixture', cursor: 'next-search-page' } })).isError, undefined);
  const kinds = f.state.lastSearch!.kinds!.split(',');
  for (const kind of ['task', 'doc', 'memory', 'message']) assert.ok(kinds.includes(kind), kind);
  assert.equal(kinds.some(kind => /credential|server|bridge|space_link|tool|container/.test(kind)), false);
  assert.equal(f.state.lastSearch!.limit, '8'); assert.equal(f.state.lastSearch!.cursor, 'next-search-page');
});

test('agents at work can be listed by state, by where their work stands and by who started them', async t => {
  const f = await fixture(); t.after(f.close);
  const c = await connected(f, ['sadhan:read']); t.after(c.close);
  const queries = () => f.calls.filter(call => call.path === '/v2/collections/query').map(call => call.body);
  const list = (args: Record<string, unknown>) => c.client.callTool({ name: 'sadhan_list_items', arguments: args });
  // Any agent filter means agents at work, with or without the kind.
  assert.equal((await list({ agentState: 'running' })).isError, undefined);
  assert.equal((await list({ kind: 'work_session', agentWork: 'open', title: 'import' })).isError, undefined);
  assert.deepEqual(queries().map(q => [q.kinds, q.filters]), [
    [['work_session'], { sessionStatus: ['running'] }],
    [['work_session'], { titleContains: 'import', sessionOutcome: ['open'] }],
  ]);
  // A task filter and an agent filter never match the same item, so the pair is refused before Sadhan is asked.
  const before = queries().length;
  for (const args of [{ agentState: 'running', status: 'working' }, { agentWork: 'open', kind: 'task' }, { startedBy: ENTITY, kind: 'doc' }]) {
    const refused = await list(args); assert.equal(refused.isError, true, JSON.stringify(args));
  }
  assert.match(String((await list({ agentWork: 'open', kind: 'task' }) as any).content[0].text), /only filter agents at work/);
  assert.equal(queries().length, before);
  // Whoever started them has to be a chat or an agent in this space: the fixture's item is a document.
  assert.equal((await list({ startedBy: ENTITY })).isError, true);
  f.state.kind = 'chat';
  assert.equal((await list({ startedBy: ENTITY, agentState: 'idle' })).isError, undefined);
  assert.deepEqual(queries().at(-1).filters, { sessionStatus: ['idle'], launchedBy: [ENTITY] });
  assert.deepEqual(queries().at(-1).kinds, ['work_session']);
  f.state.foreign = true;
  assert.equal((await list({ startedBy: ENTITY })).isError, true);
  assert.equal(queries().length, before + 1);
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
    // People read these in the plugin's tool list, so field names and tool names belong in the fields.
    assert.doesNotMatch(tool.description!, /sadhan_|\b[a-z]+[A-Z]|\b[a-z]+_[a-z]+\b(?<!team_member)/, tool.name);
    for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) assert.equal(typeof tool.annotations?.[hint], 'boolean', tool.name);
    assert.equal(tool.annotations?.readOnlyHint, /_(list|read|search|item_history|connected_space)/.test(tool.name), tool.name);
    assert.equal(tool.annotations?.readOnlyHint && tool.annotations.destructiveHint, false, tool.name); }
  const labelled = (hint: 'destructiveHint' | 'openWorldHint', value: boolean) => tools.filter(tool => !tool.annotations?.readOnlyHint && tool.annotations?.[hint] === value).map(tool => tool.name.slice(7)).sort();
  // A new write tool is destructive until someone decides it only adds, and says so here too.
  assert.deepEqual(labelled('destructiveHint', false), ['add_form_question', 'add_github_project', 'add_to_collection', 'create_channel', 'create_collection',
    'create_craft', 'create_diagram', 'create_drawing', 'create_file', 'create_form', 'create_item', 'create_label', 'create_loop', 'create_memory', 'create_page',
    'create_skill', 'create_story', 'create_teammate', 'link_items', 'restore_item']);
  assert.deepEqual(labelled('openWorldHint', true), ['add_github_project', 'resume_session', 'run_loop', 'send_to_agent', 'set_loop_enabled', 'start_chat', 'start_session', 'update_loop']);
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

test('a session gets full access only when the connection allows it, and auto when the user did not say', async t => {
  const sent: any[] = []; let kind = 'team_member'; let config: unknown;
  const api = new Api('https://tm8.test', async (input, init) => {
    const path = new URL(String(input)).pathname; const ok = (data: unknown) => Response.json({ data });
    if (path === '/v2/auth/session') return ok({ authKind: 'bearer', account: { identityId: IDENTITY, username: 'fixture' },
      session: { sessionId: ENTITY, kind: 'browser', spaceId: SPACE, expiresAt: new Date(Date.now() + 600000).toISOString() } });
    if (path === '/v2/entities' && init?.method === 'POST') return ok({ entity: { id: ENTITY } }); // the task a session works on
    // Jev and the skill list are not what this test is about: they answer busy, and the launch goes on without them.
    if (path.endsWith('/launch/suggest') || path === '/v2/collections/query') return Response.json({ error: {} }, { status: 503 });
    if (path === '/v2/execution/spawn') { sent.push(JSON.parse(String(init?.body))); return ok({ patches: [] }); }
    if (init?.method !== 'GET') { sent.push({ path, ...JSON.parse(String(init?.body)) }); return ok({}); }
    return ok({ id: ENTITY, spaceId: SPACE, kind, title: 'Helper', version: 1, content: { kind, config } });
  });
  const c = await connected({ api } as any, ['sadhan:read', 'sadhan:agents'], true); t.after(c.close);
  const start = (more: object) => c.client.callTool({ name: 'sadhan_start_session', arguments: { teammateId: ENTITY, newTaskTitle: 'Ship it',
    instructions: 'Commit, open a PR, merge it and deploy.', mutationId: ENTITY, ...more } });
  assert.equal((await start({ access: 'fullAccess', projectId: ENTITY })).isError, undefined);
  assert.equal(sent[0].accessMode, 'fullAccess'); assert.equal(sent[0].promptExtra, 'Commit, open a PR, merge it and deploy.');
  assert.equal(sent[0].projectId, ENTITY);
  await start({}); assert.equal(sent[1].accessMode, 'auto');

  const limited = await connected({ api } as any, ['sadhan:read', 'sadhan:write', 'sadhan:agents']); t.after(limited.close);
  const call = (name: string, args: object) => limited.client.callTool({ name, arguments: { mutationId: ENTITY, ...args } });
  const refused = async (name: string, args: object) => { const before = sent.length; const result = await call(name, args);
    assert.equal(result.isError, true, name); assert.match((result.content as any)[0].text, /full access/, name); assert.equal(sent.length, before, name); };
  await refused('sadhan_start_session', { teammateId: ENTITY, newTaskTitle: 'Ship it', access: 'fullAccess' });
  await refused('sadhan_create_loop', { title: 'Nightly', teammateId: ENTITY, schedule: '0 1 * * *', instructions: 'x', access: 'fullAccess' });
  // A loop that was given full access in Sadhan may be switched off, not run or changed.
  kind = 'loop'; config = { accessMode: 'fullAccess' };
  await refused('sadhan_run_loop', { id: ENTITY });
  await refused('sadhan_update_loop', { id: ENTITY, expectedVersion: 1, instructions: 'x' });
  await refused('sadhan_set_loop_enabled', { id: ENTITY, expectedVersion: 1, enabled: true });
  assert.equal((await call('sadhan_set_loop_enabled', { id: ENTITY, expectedVersion: 1, enabled: false })).isError, undefined);
  config = { accessMode: 'auto' };
  assert.equal((await call('sadhan_run_loop', { id: ENTITY })).isError, undefined);
});

test('restoring an item needs the same permission as deleting it', async t => {
  const sent: string[] = []; let kind = 'skill'; let spaceId = SPACE;
  const api = new Api('https://tm8.test', async (input, init) => {
    const path = new URL(String(input)).pathname; const ok = (data: unknown) => Response.json({ data });
    if (path === '/v2/auth/session') return ok({ authKind: 'bearer', account: { identityId: IDENTITY, username: 'fixture' },
      session: { sessionId: ENTITY, kind: 'browser', spaceId: SPACE, expiresAt: new Date(Date.now() + 600000).toISOString() } });
    if (path === '/v2/collections/query') {
      assert.deepEqual(JSON.parse(String(init?.body)).filters, { idIn: [ENTITY], deleted: 'include' });
      return ok({ page: { items: [{ id: ENTITY, spaceId, kind, title: 'Trashed', version: 2 }] } });
    }
    if (path === `/v2/entities/${ENTITY}`) return Response.json({ error: { code: 'not_found' } }, { status: 404 }); // as tm8 answers for the trash
    if (init?.method === 'POST') sent.push(path);
    return ok({ id: SPACE, name: 'Fixture team' });
  });
  const c = await connected({ api } as any, ['sadhan:read', 'sadhan:write']); t.after(c.close);
  const restore = () => c.client.callTool({ name: 'sadhan_restore_item', arguments: { id: ENTITY, mutationId: ENTITY } });
  assert.equal((await restore()).isError, true); assert.deepEqual(sent, []);
  kind = 'doc'; spaceId = IDENTITY.slice(3); assert.equal((await restore()).isError, true); assert.deepEqual(sent, []);
  spaceId = SPACE; assert.equal((await restore()).isError, undefined); assert.equal(sent.length, 1);
});
