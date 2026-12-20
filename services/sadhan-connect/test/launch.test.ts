import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Api } from '../src/api.js';
import { stepId } from '../src/launch.js';
import { fitEffort, modelId, MODELS } from '../src/models.js';
import { createTools } from '../src/tools.js';
import { ENTITY, IDENTITY, SPACE } from './fixture.js';

const TASK = '88888888-8888-4888-8888-888888888888', RUN = '99999999-9999-4999-8999-999999999999', PICK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const catalog = new URL('../../../packages/contract/src/launch-models.ts', import.meta.url);

/** A tm8 that answers like the real one: spawn says yes at once, and the session row says later how the boot went. */
async function server(over: { jev?: unknown; session?: object; spawn?: () => Response; busyReads?: number } = {}) {
  const calls: { path: string; body: any }[] = []; let busy = over.busyReads ?? 0;
  const ok = (data: unknown) => Response.json({ data });
  const item = (id: string, kind: string, title: string, state: object, content: object = {}) => ({ id, spaceId: SPACE, kind, title, version: 1, state: { kind, ...state }, content: { kind, ...content } });
  const worker = item(ENTITY, 'team_member', 'Worker', { model: 'claude-opus-5-5[1m]' }, { role: 'Does the work', identity: 'Long text' });
  const picked = item(PICK, 'team_member', 'Reviewer', { model: 'claude-opus-5-5' });
  const skill = item(PICK, 'skill', 'release-check', { description: 'Check a release', provider: 'tm8' }, { content: 'a'.repeat(20000) + 'END' });
  let reads: object = worker;
  const api = new Api('https://tm8.test', async (input, init) => {
    const path = new URL(String(input)).pathname, body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === '/v2/auth/session') return ok({ authKind: 'bearer', account: { identityId: IDENTITY, username: 'fixture' },
      session: { sessionId: ENTITY, kind: 'browser', spaceId: SPACE, expiresAt: new Date(Date.now() + 600000).toISOString() } });
    if (path === `/v2/spaces/${SPACE}`) return busy-- > 0 ? Response.json({ error: {} }, { status: 503 }) : ok({});
    calls.push({ path, body });
    if (path.endsWith('/launch/suggest')) return over.jev ? ok(over.jev) : Response.json({ error: {} }, { status: 503 });
    if (path === '/v2/entities') return ok({ entity: item(TASK, 'task', body.title, {}) });
    if (path === '/v2/execution/spawn') return over.spawn?.() ?? ok({ patches: [], entity: item(RUN, 'work_session', 'Run', { status: 'spawning' }) });
    if (path === `/v2/entities/${RUN}`) return ok(item(RUN, 'work_session', 'Run', over.session ?? { status: 'running', bootPhase: 'live' }));
    if (path === `/v2/entities/${TASK}`) return ok(item(TASK, 'task', 'Task', {}));
    if (path === '/v2/collections/query') return ok({ page: { items: [body.kinds[0] === 'skill' ? skill : worker], nextCursor: null } });
    return ok(path.endsWith(PICK) ? (reads === skill ? skill : picked) : worker);
  });
  const built = await createTools(api, { token: 'tm8s_fixture_pin', spaceId: SPACE, identityId: IDENTITY, spaceName: 'Fixture', clientId: 'fixture',
    expiresAt: new Date(Date.now() + 600000).toISOString() }, ['sadhan:read', 'sadhan:agents']);
  const client = new Client({ name: 'fixture', version: '1' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.connect(b), client.connect(a)]);
  return { calls, client, readSkill: () => { reads = skill; }, close: async () => { await client.close(); await built.close(); },
    sent: (path: string) => calls.filter(call => call.path === path).map(call => call.body),
    start: async (args: object) => { const result = await client.callTool({ name: 'sadhan_start_session', arguments: { mutationId: ENTITY, ...args } });
      return { error: result.isError ? (result.content as any)[0].text as string : undefined, value: result.structuredContent as any }; } };
}
const MEMORY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', DOC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const rank = (...ids: [string, boolean][]) => ({ status: 'ok', value: { items: ids.map(([entityId, suggested]) => ({ entityId, suggested })) } });
const jev = { groups: { teammates: rank([PICK, true]),
  model: { status: 'ok', value: { model: 'claude-sonnet-5-5', effort: 'high', reasons: ['Small change'], tier: 'standard' } },
  memories: rank([MEMORY, true], [DOC, false]), skills: rank([PICK, false]), references: { status: 'failed', reason: 'timeout' } } };

test('the model list is the one tm8 launches from', { skip: !existsSync(catalog) }, async () => {
  const { LAUNCH_MODEL_CATALOG } = await import(catalog.href);
  assert.deepEqual(MODELS.map(row => [...row]), LAUNCH_MODEL_CATALOG.map((row: any) => [row.model, row.label, row.efforts.join(' ')]));
});

test('a model can be named the way people say it, and gets an effort it has', () => {
  assert.equal(modelId('Grok 4.6'), 'grok-4.6'); assert.equal(modelId('opus 5.5'), 'claude-opus-5-5'); assert.equal(modelId('GPT-6 Astra'), 'gpt-6-astra');
  assert.equal(modelId('claude-opus-5-5[1m]'), 'claude-opus-5-5[1m]'); assert.equal(modelId('my-own-model'), 'my-own-model');
  assert.equal(fitEffort('grok-4.6', 'max').effort, 'xhigh'); assert.equal(fitEffort('grok-4.6', 'high').note, undefined);
  assert.equal(fitEffort('grok-4.20-0309-reasoning', 'high').effort, undefined); assert.equal(fitEffort('my-own-model', 'max').effort, 'max');
  assert.match(stepId(ENTITY, 'task'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/); assert.equal(stepId(ENTITY, 'a'), stepId(ENTITY, 'a'));
});

test('"launch Grok 4.6 on max" starts Grok, with no teammate named, and says the effort changed', async t => {
  const s = await server({ jev }); t.after(s.close);
  const { error, value } = await s.start({ model: 'Grok 4.6', effort: 'max', instructions: 'Report the sessions.\nBriefly.' });
  assert.equal(error, undefined); assert.equal(value.status, 'running'); assert.equal(value.model, 'grok-4.6'); assert.equal(value.effort, 'xhigh');
  assert.match(value.notes[0], /does not have max effort/); assert.deepEqual(value.chosenByJev, ['teammate']);
  const [spawn] = s.sent('/v2/execution/spawn');
  assert.deepEqual([spawn.model, spawn.reasoningEffort, spawn.accessMode, spawn.teamMemberId, spawn.taskIds], ['grok-4.6', 'xhigh', 'auto', PICK, [TASK]]);
  assert.equal(s.sent('/v2/entities')[0].title, 'Report the sessions.');
  assert.deepEqual(s.sent(`/v2/spaces/${SPACE}/launch/suggest`)[0].groups, ['teammates', 'memories', 'skills', 'references'], 'Jev never overrules a named model');
  assert.deepEqual(spawn.selection, { memoryIds: [MEMORY] }, 'only what Jev picked; a group it skipped or failed keeps its usual context');
  assert.deepEqual(value.contextFromJev, { memories: 1, skills: 0, documents: 0 });
});

test('Jev chooses what was left open, picks context even for a named teammate, and is not needed', async t => {
  const s = await server({ jev }); t.after(s.close);
  const open = await s.start({ newTaskTitle: 'Fix it' });
  assert.deepEqual([open.value.model, open.value.effort, open.value.teammate.name], ['claude-sonnet-5-5', 'high', 'Reviewer']);
  assert.deepEqual(open.value.chosenByJev, ['teammate', 'model', 'effort']);
  const named = await s.start({ teammateId: ENTITY, taskId: TASK });
  assert.deepEqual([named.value.model, named.value.chosenByJev], ['claude-opus-5-5[1m]', []]);
  const asked = s.sent(`/v2/spaces/${SPACE}/launch/suggest`);
  assert.deepEqual([asked.length, asked[1].groups, asked[1].teamMemberId], [2, ['memories', 'skills', 'references'], ENTITY]);
  assert.equal('model' in s.sent('/v2/execution/spawn')[1], false); assert.deepEqual(s.sent('/v2/execution/spawn')[1].selection, { memoryIds: [MEMORY] });
  const down = await server(); t.after(down.close);
  const alone = await down.start({ instructions: 'Fix it' });
  assert.deepEqual([alone.value.status, alone.value.teammate.name, alone.value.chosenByJev], ['running', 'Worker', []]);
  assert.equal('selection' in down.sent('/v2/execution/spawn')[0], false, 'without Jev the agent gets its usual context');
});

test('a launch that dies while booting is a failure with its reason, and the task is kept', async t => {
  const s = await server({ jev, session: { status: 'failed', bootPhase: 'failed', endedReason: 'Failed to launch: Connect your own Grok key. Bearer abc.def /home/tm8/x/y 0123456789abcdef0123456789abcdef' } }); t.after(s.close);
  const { error } = await s.start({ model: 'grok-4.6', instructions: 'x' });
  assert.match(error!, /did not start: Failed to launch: Connect your own Grok key\. Bearer \(hidden\) \(path\) \(hidden\)\. The task is saved/); assert.match(error!, new RegExp(TASK));
  const refused = await server({ jev, spawn: () => Response.json({ error: { code: 'invalid_input', message: 'No folder /home/tm8/secret/x for xai-abcdefghijklmnop' } }, { status: 400 }) }); t.after(refused.close);
  assert.match((await refused.start({ instructions: 'x' })).error!, /No folder \(path\) for \(hidden\)/);
  const busy = await server({ jev, spawn: () => Response.json({ error: {} }, { status: 503 }) }); t.after(busy.close);
  assert.match((await busy.start({ instructions: 'x' })).error!, /may or may not have started.*the same mutationId/);
  const gone = await server({ jev, session: { status: 'exited' } }); t.after(gone.close);
  assert.match((await gone.start({ instructions: 'x' })).value.notes.join(' '), /already ended/);
});

test('plan mode on Grok says what it cannot do, and one busy read is tried again', async t => {
  const s = await server({ jev, busyReads: 1 }); t.after(s.close);
  const { value } = await s.start({ model: 'grok-4.6', access: 'plan', instructions: 'x' });
  assert.match(value.notes.join(' '), /can only read files/);
  assert.match((await s.start({})).error!, /Say what to work on/);
});

test('teammates and skills are listed briefly, and a skill is read in full', async t => {
  const s = await server(); t.after(s.close); const call = async (name: string, args = {}) => (await s.client.callTool({ name, arguments: args })).structuredContent as any;
  assert.deepEqual((await call('sadhan_list_teammates')).teammates, [{ id: ENTITY, name: 'Worker', model: 'claude-opus-5-5[1m]', role: 'Does the work' }]);
  assert.deepEqual((await call('sadhan_list_skills', { name: 'release' })).skills, [{ id: PICK, name: 'release-check', description: 'Check a release', source: 'tm8' }]);
  s.readSkill(); const first = await call('sadhan_use_skill', { id: PICK }); assert.equal(first.nextOffset, 20000);
  assert.equal((await call('sadhan_use_skill', { id: PICK, offset: 20000 })).instructions, 'END');
});

test('every skill in the space is offered as a prompt, read from the server when picked', async t => {
  const s = await server(); t.after(s.close); s.readSkill();
  const { prompts } = await s.client.listPrompts();
  assert.deepEqual(prompts.map(p => [p.name, p.title, p.description]), [['release-check', 'release-check', 'Check a release']]);
  const got = await s.client.getPrompt({ name: 'release-check', arguments: { task: 'Check 2.1' } });
  const text = (got.messages[0]!.content as { text: string }).text;
  assert.match(text, /^Use the Sadhan skill "release-check"/); assert.match(text, /END\n\nThe work: Check 2\.1$/);
});
