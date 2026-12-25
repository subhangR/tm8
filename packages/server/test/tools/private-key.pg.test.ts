/**
 * Who may change a tool that holds a private key, and who answers a form: over HTTP on the production composition, with
 * real logins of people and agents and real tool runs.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ToolView } from '@tm8/contract';
import { formatToken, generateSecret, hashToken } from '../../src/identity/crypto.js';
import { addSpaceMember, ownerOfSpace, startWsE2eNode, type WsE2eNode } from '../events/ws-e2e-harness.js';

vi.setConfig({ testTimeout: 60000, hookTimeout: 300000 });
interface Person { identityId: string; memberId: string; account: string; teammate: string; login: string; agent: string }
interface Answer { status: number; data?: any; error?: { code: string; message: string } }
type Call = [method: string, path: string, body?: Record<string, unknown>];

let node: WsE2eNode, space: string, kim: Person, sam: Person, caller: string;
/** No login: the harness takes the call as the owner of the server, who made the Space. */
const OWNER = '';
const KIMS = "This tool holds Kim's private key, so only they can change it. Take the key out first.";
const NOT_BY_A_RUN = "This tool holds a private key, so a tool run can't change it. Change it yourself, or let an agent do it.";
const PERSON_ONLY = 'only a person signed in to tm8 can do this, not an agent or a tool run';
/** Prints the answer to every call it is given, one per line. */
const CALLER = `import json, os, urllib.error, urllib.request
for method, path, body in json.loads(os.environ['CALLS']):
    request = urllib.request.Request(os.environ['SERVER'] + path, method=method, data=json.dumps(body).encode(),
        headers={'Authorization': 'Bearer ' + os.environ['TM8_AGENT_TOKEN'], 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request) as answer: print('answer:', answer.status)
    except urllib.error.HTTPError as error: print('answer:', error.code, json.load(error)['error']['message'])
`;

async function call(login: string, ...[method, path, body]: Call): Promise<Answer> {
  const response = await fetch(`${node.baseUrl}${path}`, { method,
    headers: { ...(login ? { authorization: `Bearer ${login}` } : {}), 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: JSON.stringify({ clientMutationId: randomUUID(), ...body }) }) });
  return { status: response.status, ...await response.json() as object };
}
async function ok(login: string, ...request: Call) {
  const answer = await call(login, ...request);
  expect(answer.status, JSON.stringify(answer)).toBeLessThan(300);
  return answer.data;
}
/** Runs the caller tool as `login`, and gives what it was answered. */
async function run(login: string, calls: Call[]): Promise<string[]> {
  const { sessionId } = await ok(login, 'POST', `/v2/tools/${caller}/run`, { keepOpen: false, inputs: { server: node.baseUrl,
    calls: calls.map(([method, path, body]) => [method, path, { clientMutationId: randomUUID(), ...body }]) } });
  return vi.waitFor(async () => {
    const view = await ok(login, 'GET', `/v2/tool-runs/${sessionId}`);
    expect(view.state).toBe('exited');
    const answers = [...(view.outputTail as string).matchAll(/^answer: (.*?)\r?$/gm)].map(line => line[1]!);
    expect(answers, view.outputTail).toHaveLength(calls.length);
    return answers;
  }, { timeout: 30000, interval: 100 });
}

/** As the person: rows that only the server writes. */
async function rowsAs<T>(identityId: string, write: (query: (sql: string, params: unknown[]) => Promise<unknown>) => Promise<T>): Promise<T> {
  return node.database.transaction(async q => {
    await q.query('set local role tm8_graph_owner');
    await q.query("select set_config('tm8.identity_id',$1,true),set_config('tm8.auth_kind','browser',true)", [identityId]);
    return write((sql, params) => q.query(sql, params));
  });
}
/** A login of the person's account: their own, or the one of a session they started with a teammate. */
async function loginOf(who: Pick<Person, 'identityId' | 'memberId' | 'account'>, teammate: string | null): Promise<string> {
  const id = randomUUID(), secret = generateSecret(), session = teammate && randomUUID();
  await rowsAs(who.identityId, async query => {
    if (session) {
      await query("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'work_session',0,$3)", [session, space, teammate]);
      await query("insert into public.work_sessions(entity_id,title,status,share_mode) values($1,'Work','running','none')", [session]);
      await query("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'participates_in',$2)", [space, teammate, session]);
    }
    await query(`insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,space_id,token_hash,expires_at)
      values($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour')`, [id, who.account, session ? 'agent' : 'browser', teammate, session, session && space, hashToken(secret)]);
  });
  return formatToken(id, secret);
}
async function person(name: string): Promise<Person> {
  const who = { ...await addSpaceMember(node.rpcDb, space, (await ownerOfSpace(node.database, space)).identityId, name), account: randomUUID() };
  const teammate = randomUUID();
  await rowsAs(who.identityId, async query => {
    await query('insert into public.accounts(id,identity_id,username,display_name) values($1,$2,$3,$3)', [who.account, who.identityId, name]);
    await query("insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'team_member',0,$3)", [teammate, space, who.memberId]);
    await query("insert into public.team_members(entity_id,owner_member_id,name,role,identity) values($1,$2,$3,'','persona')", [teammate, who.memberId, `Teammate of ${name}`]);
  });
  return { ...who, teammate, login: await loginOf(who, null), agent: await loginOf(who, teammate) };
}

const definition = (extra: Partial<ToolView['definition']> = {}) => ({ name: `tool-${randomUUID()}`, description: '', help: '', runtime: 'bash',
  source: 'exit 0', tm8Access: 'none', timeoutSeconds: 30,
  inputs: [{ name: 'message', type: 'string' }, { name: 'key', type: 'secret' }, { name: 'second', type: 'secret' }], ...extra });
const view = (tool: string): Promise<ToolView> => ok(OWNER, 'GET', `/v2/tools/${tool}`);
/** Every way to change a tool, for the version it has now. */
async function changes(tool: string): Promise<{ byAnybody: Call[]; byPeople: Call[] }> {
  const { version: expectedVersion, definition: before } = await view(tool), at = `/v2/tools/${tool}`;
  return {
    byAnybody: [
      ...([{ source: 'exit 1' }, { runtime: 'python' }, { inputs: [...before.inputs, { name: `more_${randomUUID().slice(0, 8)}`, type: 'string' }] },
        { inputs: before.inputs.filter(input => input.name !== 'key') }, { tm8Access: 'write' }, { timeoutSeconds: 31 }, { help: 'Other' }] as const)
        .map((change): Call => ['PATCH', at, { expectedVersion, definition: { ...before, ...change } }]),
      ['PUT', `${at}/config`, { expectedVersion, inputName: 'message', value: 'other' }],
      ['POST', `${at}/config/unset`, { expectedVersion, inputName: 'message' }],
    ],
    byPeople: ['key', 'second'].map((inputName): Call => ['POST', `${at}/secrets/bind`, { expectedVersion, inputName, value: 'another-key' }]),
  };
}
async function toolOf(login: string, key: boolean): Promise<string> {
  const { id, version } = await ok(login, 'POST', `/v2/spaces/${space}/tools`, { definition: definition() }) as ToolView;
  const set = await ok(login, 'PUT', `/v2/tools/${id}/config`, { expectedVersion: version, inputName: 'message', value: 'mine' }) as ToolView;
  if (key) await ok(login, 'POST', `/v2/tools/${id}/secrets/bind`, { expectedVersion: set.version, inputName: 'key', value: 'private-key-of-the-test' });
  return id;
}
async function expectLocked(login: string, tool: string, kind: 'person' | 'agent', actorId?: string) {
  const before = await view(tool), { byAnybody, byPeople } = await changes(tool);
  for (const [method, path, body] of kind === 'person' ? [...byAnybody, ...byPeople] : byAnybody) {
    expect(await call(login, method, path, { ...body, actorId }), JSON.stringify(body)).toMatchObject({ status: 403, error: { code: 'forbidden', message: KIMS } });
  }
  expect(await view(tool)).toEqual(before);
}
/** One change after the other, each for the version the last one left. */
async function expectOpen(login: string, tool: string, kind: 'person' | 'agent') {
  const count = async () => { const all = await changes(tool); return kind === 'person' ? [...all.byAnybody, ...all.byPeople] : all.byAnybody; };
  for (let at = 0; at < (await count()).length; at += 1) {
    const change = (await count())[at]!;
    // Without its input the key would be gone, and the rest would be tried on a tool without one.
    if ((change[2]?.definition as ToolView['definition'] | undefined)?.inputs.every(input => input.name !== 'key')) continue;
    await ok(login, ...change);
  }
}

beforeAll(async () => {
  node = await startWsE2eNode('private_key');
  space = (await ok(OWNER, 'POST', '/v2/spaces', { name: 'Keys and answers' })).space.id;
  [kim, sam] = [await person('Kim'), await person('Sam')];
  caller = (await ok(sam.login, 'POST', `/v2/spaces/${space}/tools`, { definition: definition({ runtime: 'python', source: CALLER, tm8Access: 'write',
    inputs: [{ name: 'calls', type: 'json', required: true }, { name: 'server', type: 'string', required: true }] }) })).id;
});
afterAll(async () => { await node?.close(); });

describe('a tool that holds a private key', () => {
  it.each([['another member', 'person', () => sam.login], ['an agent of another member', 'agent', () => sam.agent],
    ['the owner of the Space', 'person', () => OWNER]] as const)('is not changed by %s, through any way there is', async (_who, kind, login) => {
    await expectLocked(login(), await toolOf(kim.login, true), kind);
  });

  it('has no second way in: the general edit of an entry takes no tools', async () => {
    const tool = await toolOf(kim.login, true), before = await view(tool);
    for (const change of [{ title: 'other-name' }, { content: { definition: { ...before.definition, source: 'exit 1' } } }]) {
      expect((await call(sam.login, 'PATCH', `/v2/entities/${tool}`, { expectedVersion: before.version, ...change })).status).toBeGreaterThanOrEqual(400);
    }
    expect(await view(tool)).toEqual(before);
  });

  it('is not changed by another member who acts as a teammate of the owner of the key: the account counts', async () => {
    const tool = await toolOf(kim.login, true);
    await expectLocked(sam.login, tool, 'person', kim.teammate);
    await expectLocked(await loginOf(sam, kim.teammate), tool, 'agent');
    // The other way round it is still Kim's agent, whoever's teammate it is.
    await expectOpen(await loginOf(kim, sam.teammate), tool, 'agent');
  });

  it.each([['the owner of the key', 'person', () => kim.login], ['their agent', 'agent', () => kim.agent]] as const)('is changed by %s', async (_who, kind, login) => {
    await expectOpen(login(), await toolOf(kim.login, true), kind);
  });

  it('is changed by everybody once a person has taken the key out', async () => {
    const tool = await toolOf(kim.login, true);
    await ok(sam.login, 'POST', `/v2/tools/${tool}/secrets/unbind`, { expectedVersion: (await view(tool)).version, inputName: 'key' });
    await expectOpen(sam.agent, tool, 'agent');
    expect((await view(tool)).secretBindings).toEqual([]);
  });

  it('is changed by whom the key is shared with, by everybody while it is public, and by nobody else again after that', async () => {
    const tool = await toolOf(kim.login, true), key = `/v2/space-credentials/${(await view(tool)).secretBindings[0]!.credentialId}`;
    await ok(kim.login, 'POST', `${key}/shares`, { granteeAccountId: sam.memberId });
    await expectOpen(sam.agent, tool, 'agent');
    await expectLocked(OWNER, tool, 'person');
    await ok(kim.login, 'PUT', `${key}/visibility`, { visibility: 'public' });
    await expectOpen(OWNER, tool, 'agent');
    await ok(kim.login, 'PUT', `${key}/visibility`, { visibility: 'private' });
    await expectLocked(OWNER, tool, 'person');
  });

  it('is open to everybody when the key was revoked: nothing is left of it', async () => {
    const tool = await toolOf(kim.login, true);
    await ok(kim.login, 'DELETE', `/v2/space-credentials/${(await view(tool)).secretBindings[0]!.credentialId}`);
    await expectOpen(sam.login, tool, 'agent');
  });

  it('keeps the version it was checked at: a change that is under way when a key is saved does not get through', async () => {
    const tool = await toolOf(kim.login, false), before = await view(tool);
    const edit = (expectedVersion: number) => call(sam.login, 'PATCH', `/v2/tools/${tool}`, { expectedVersion, definition: { ...before.definition, source: 'exit 1' } });
    let waiting: Promise<Answer>, early: Answer;
    await rowsAs(kim.identityId, async query => {
      await query('select public.create_tool_credential($1,$2,$3,$4,$5,$6,$7,$8,$9,null,$10)', [randomUUID(), space, tool, 'key', `Key ${randomUUID()}`, 'hint',
        Buffer.alloc(32, 7), Buffer.alloc(12, 8), before.version, randomUUID()]);
      early = await edit(before.version + 1); // The version that the key is about to make.
      waiting = edit(before.version);
      await vi.waitFor(async () => {
        expect(await node.database.query("select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock'")).not.toHaveLength(0);
      }, { timeout: 20000 });
    });
    expect(early!).toMatchObject({ status: 409, error: { code: 'version_conflict' } });
    expect(await waiting!).toMatchObject({ status: 409, error: { code: 'version_conflict' } });
    expect(await view(tool)).toMatchObject({ definition: before.definition, version: before.version + 1, secretBindings: [{ inputName: 'key' }] });
    expect(await edit(before.version + 1)).toMatchObject({ status: 403, error: { message: KIMS } });
  });

  it.each([['the owner of the key', () => kim.login], ['their agent', () => kim.agent]])('is not changed by a tool run, also one started by %s', async (_who, login) => {
    const tool = await toolOf(kim.login, true), before = await view(tool), { byAnybody, byPeople } = await changes(tool);
    expect(await run(login(), [...byAnybody, ...byPeople])).toEqual([...byAnybody.map(() => `403 ${NOT_BY_A_RUN}`),
      ...byPeople.map(() => expect.stringMatching(/^403 /))]);
    expect(await view(tool)).toEqual(before);
    const without = await toolOf(kim.login, false);
    expect(await run(login(), [(await changes(without)).byAnybody[0]!])).toEqual(['200']);
  });
});

describe('an answer in a form', () => {
  const question = { key: 'ok', type: 'single_choice', title: 'Go ahead?', required: true, config: { options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] } };
  const formFor = async (respondents: 'humans' | 'anyone') => (await ok(sam.login, 'POST', '/v2/forms',
    { spaceId: space, title: `For ${respondents}`, questions: [question], open: true, settings: { respondents } })).entity.id as string;
  const save = (form: string, value: string): Call => ['PUT', `/v2/forms/${form}/responses/mine`, { answers: { ok: { value } } }];
  const send = (form: string, value: string): Call => ['POST', `/v2/forms/${form}/responses/submit`, { answers: { ok: { value } } }];
  const discard = (form: string): Call => ['DELETE', `/v2/forms/${form}/responses/mine`];
  const answers = (form: string) => node.database.query<{ respondent_id: string; status: string; value: string }>(
    "select respondent_id,status,answers#>>'{ok,value}' as value from public.form_responses where form_id=$1 order by created_at", [form]);

  it.each(['humans', 'anyone'] as const)('is given, changed and thrown away by the person, never by a tool run of theirs (%s)', async respondents => {
    const form = await formFor(respondents), refused = `403 ${PERSON_ONLY}`;
    expect(await run(kim.login, [save(form, 'yes'), send(form, 'yes')])).toEqual([refused, refused]);
    expect(await answers(form)).toEqual([]);
    await ok(kim.login, ...save(form, 'no'));
    expect(await run(kim.login, [save(form, 'yes'), send(form, 'yes'), discard(form)])).toEqual([refused, refused, refused]);
    expect(await answers(form)).toEqual([{ respondent_id: kim.memberId, status: 'draft', value: 'no' }]);
    await ok(kim.login, ...discard(form));
    await ok(kim.login, ...send(form, 'no'));
    expect(await run(kim.login, [send(form, 'yes')])).toEqual([refused]);
    await ok(kim.login, ...send(form, 'yes'));
    expect((await answers(form)).map(answer => [answer.respondent_id, answer.value])).toEqual([[kim.memberId, 'no'], [kim.memberId, 'yes']]);
  });

  it('is not given by an agent or a run of theirs where the form is for people, and is their own where it is for everybody', async () => {
    const people = await formFor('humans'), everybody = await formFor('anyone');
    expect(await call(kim.agent, ...send(people, 'yes'))).toMatchObject({ status: 403, error: { code: 'form_respondent_not_allowed' } });
    expect(await run(kim.agent, [save(people, 'yes'), send(people, 'yes'), discard(people)])).toEqual([
      expect.stringMatching(/^403 this form does not accept responses/), expect.stringMatching(/^403 this form does not accept responses/), '200']);
    expect(await answers(people)).toEqual([]);
    expect(await run(kim.agent, [send(everybody, 'yes')])).toEqual(['200']);
    expect((await answers(everybody)).map(answer => answer.respondent_id)).not.toContain(kim.memberId);
  });
});
