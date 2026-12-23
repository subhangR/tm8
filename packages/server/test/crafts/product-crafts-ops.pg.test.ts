/**
 * Product crafts over authenticated HTTP, through the whole facade: made with
 * `entities.create`, given roles with `collections.addItem`, answered with
 * `crafts.approvals.record`, and read on both read paths and by an agent.
 */
import { randomUUID } from 'node:crypto';
import { AttentionRequestSchema, CRAFT_PAGE_ROLES, EntityContextResultSchema, EntityDetailSchema, craftApprovals, type CraftPageVersion, type CraftProductState } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/index.js';
import type { Db } from '../../src/db/types.js';
import { PgEntityProjector } from '../../src/events/projector.js';
import { registerFacadeHandlers } from '../../src/facade/index.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createSessionIdentityResolver } from '../../src/http/identity-resolver.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import { formatToken, generateSecret, hashToken } from '../../src/identity/crypto.js';
import { CraftSpace } from '../db/craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let db: Db;
let server: FacadeServer;
let base: string;
let space: CraftSpace;
/** Bearer tokens: the owner at a screen, the owner's agent in a session, and a tool the owner ran. */
const token = { person: '', agent: '', tool: '' };

beforeAll(async () => {
  database = await createW1ScratchDatabase('product-crafts-ops');
  database.apply(migrationFiles());
  db = createDb(database.url);
  space = await CraftSpace.seed(database);
  const account = randomUUID();
  await database.transaction(async (c) => {
    await c.query('set local role tm8_graph_owner');
    await c.query(`insert into public.accounts(id,identity_id,username,display_name) values($1,'craft-owner','craft-owner','Olive')`, [account]);
    const session = async (kind: string, teammate: string | null, work: string | null): Promise<string> => {
      const [id, secret] = [randomUUID(), generateSecret()];
      await c.query(
        `insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,space_id,token_hash,expires_at)
         values($1,$2,$3,$4,$5,$6,$7,now() + interval '1 hour')`, [id, account, kind, teammate, work, space.spaceId, hashToken(secret)]);
      return formatToken(id, secret);
    };
    const work = randomUUID();
    await c.query(`insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'work_session',0,$3)`, [work, space.spaceId, space.ownerId]);
    await c.query(`insert into public.work_sessions(entity_id,title,node_id,workdir_mode,status) values($1,'A session','n','scratch','running')`, [work]);
    token.person = await session('browser', null, null);
    token.agent = await session('agent', space.agentId, work);
  });
  // A tool the owner runs gets the owner's own kind of token (323), through the doors every run goes through.
  const olive = { identityId: 'craft-owner', authKind: 'browser', sessionSpaceId: space.spaceId };
  const tool = await db.rpc<{ entity: { id: string } }>(olive, 'create_tool_entity', [space.spaceId, {
    name: 'answer', description: 'Answers', help: 'None', runtime: 'bash', source: 'true', tm8Access: 'write', timeoutSeconds: 900, inputs: [],
  }, null, randomUUID()]);
  const run = await db.rpc<{ entity: { id: string } }>(olive, 'start_tool_session', [
    space.spaceId, tool.entity.id, await space.version(tool.entity.id), {}, false, 'n', '/tmp', 100, null, randomUUID()]);
  const secret = generateSecret();
  const issued = await db.rpc<{ id: string }>(olive, 'issue_tool_session_human_session', [
    run.entity.id, hashToken(secret), new Date(Date.now() + 3_600_000).toISOString(), 'write', null]);
  token.tool = formatToken(issued.id, secret);
  const owner = async () => ({ identityId: 'craft-owner', accountId: account, username: 'craft-owner', isNodeAdmin: false, isOwner: false });
  const config = { host: '127.0.0.1', port: 0, uiDir: undefined, maxBodyBytes: 1024 * 1024, databaseUrl: database.url, disableAutoOwner: true };
  const registry = new HandlerRegistry();
  registerFacadeHandlers(registry, { db, config, owner });
  server = createFacadeServer({ config, registry, identityResolver: createSessionIdentityResolver({ db, owner }) });
  base = (await server.listen()).url;
});
afterAll(async () => {
  await server?.close();
  await db?.end();
  await database?.destroy();
});

async function call(method: string, path: string, body?: Record<string, unknown>, as: keyof typeof token = 'person') {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${token[as]}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify({ clientMutationId: randomUUID(), ...body }) } : {}),
  });
  return { status: response.status, json: await response.json() as any };
}
const ok = (result: { status: number; json: any }) => {
  expect([200, 201], JSON.stringify(result.json)).toContain(result.status);
  return result.json.data;
};
const refused = (result: { status: number; json: any }, status: number, code: string) => {
  expect([result.status, result.json.error?.code], JSON.stringify(result.json)).toEqual([status, code]);
  return result.json.error as { message: string; details?: Record<string, any> };
};

const makeCraft = async (title: string, content: Record<string, unknown> = {}, as: keyof typeof token = 'person') =>
  ok(await call('POST', '/v2/entities', { spaceId: space.spaceId, kind: 'craft', title, content }, as)).entity;
const read = async (id: string) => EntityDetailSchema.parse(ok(await call('GET', `/v2/entities/${id}`))) as any;
const productOf = async (id: string): Promise<CraftProductState> => (await read(id)).state.product;
const place = (craft: string, entityId: string, body: Record<string, unknown> = {}, as: keyof typeof token = 'person') =>
  call('POST', `/v2/collections/${craft}/items`, { entityId, ...body }, as);
const writeDoc = async (id: string, body: string) => ok(await call('PATCH', `/v2/entities/${id}`, { expectedVersion: await space.version(id), content: { body } }));
const answer = (craft: string, approval: number, decision: string, pages: CraftPageVersion[], more: Record<string, unknown> = {}, as: keyof typeof token = 'person') =>
  call('POST', `/v2/crafts/${craft}/approvals`, { approval, decision, pages, ...more }, as);
/** The pages an approval covers, as the screen has them. */
const onScreen = async (craft: string, approval: number): Promise<CraftPageVersion[]> => {
  const product = await productOf(craft);
  return product.pages.filter((p) => craftApprovals(product)[approval - 1]!.covers.includes(p.role)) as CraftPageVersion[];
};
/** A product with its brief and prototype written. */
async function withPrototype(title: string): Promise<{ craft: string; brief: string }> {
  const craft = (await makeCraft(title, { craftType: 'product' })).id as string;
  const brief = (await productOf(craft)).pages.find((p) => p.role === 'brief')!.entityId;
  await writeDoc(brief, 'What we build');
  ok(await place(craft, await space.doc('Screens'), { role: 'prototype' }));
  return { craft, brief };
}

describe('making a craft', () => {
  it('a product opens with its pages in order, each empty and in its role', async () => {
    const made = await makeCraft('Dashboard', { craftType: 'product', description: 'See what every agent does' });
    const craft = await read(made.id);
    expect(craft.content.description).toBe('See what every agent does');
    const pages = CRAFT_PAGE_ROLES.filter((r) => r.kind !== 'artifact');
    expect(craft.content.pages.map((p: any) => [p.pageRole, p.kind, p.title])).toEqual(pages.map((r) => [r.role, r.kind, r.name]));
    // Run makes real tasks of every `entity` graph in a craft: only the build plan is one.
    expect(craft.content.pages.filter((p: any) => p.kind === 'graph').map((p: any) => [p.pageRole, p.state.graphType])).toEqual([['architecture', 'architecture'], ['plan', 'entity']]);
    // Nothing is written on any of them, so none has a version to name.
    expect(craft.state.product).toEqual({
      pages: craft.content.pages.map((p: any) => ({ role: p.pageRole, entityId: p.id, version: null })), approvals: [] });
    expect(made.state).toEqual(craft.state);
  });

  it('a craft made as before is what it was before', async () => {
    for (const content of [{ description: '' }, { craftType: 'blank' }]) {
      const craft = await read((await makeCraft('As today', content)).id);
      expect(craft.state).toEqual({ kind: 'craft', pageCount: 0, pageKinds: [] });
      expect(craft.content).toEqual({ kind: 'craft', description: '', pages: [] });
    }
  });

  it('keeps the type it was made with', async () => {
    const craft = await makeCraft('Stays blank');
    refused(await call('PATCH', `/v2/entities/${craft.id}`, { expectedVersion: craft.version, content: { craftType: 'product' } }), 400, 'invalid_input');
    refused(await call('POST', '/v2/entities', { spaceId: space.spaceId, kind: 'craft', title: 'Odd', content: { craftType: 'service' } }), 400, 'invalid_input');
  });
});

describe('the architecture page', () => {
  it('is written as a map, tells the agent what is wrong with it, and is approved with the rest of the design', async () => {
    const { craft } = await withPrototype('Mapped');
    ok(await answer(craft, 1, 'approved', await onScreen(craft, 1)));
    const pages = Object.fromEntries((await productOf(craft)).pages.map((p) => [p.role, p.entityId]));
    const context = EntityContextResultSchema.parse(ok(await call('GET', `/v2/entities/${craft}/context?schema=v2`, undefined, 'agent'))) as any;
    // How to write a page is told for the pages that have a guide.
    const guided = (told: any) => told.pages.filter((p: any) => p.how).map((p: any) => p.role);
    expect(guided(context)).toEqual(['solution', 'architecture', 'infrastructure']);

    const draw = async (nodes: unknown[], edges: unknown[] = []) =>
      ok(await call('PATCH', `/v2/entities/${pages['architecture']}`, { expectedVersion: await space.version(pages['architecture']!), content: { nodes, edges } }, 'agent'));
    const machine = { id: 'z', spec: { kind: 'place', title: 'The machine' } };
    await draw([machine, { id: 'api', spec: { kind: 'part', title: 'API', hint: 'Answers', in: 'cellar', network: { open: 'internet' } } }]);
    const { content } = await read(pages['architecture']!);
    expect(content).toMatchObject({ graphType: 'architecture', nodes: [machine, { spec: { network: { open: 'internet' } } }] });
    expect(content.findings.map((f: any) => [f.code, f.severity])).toEqual([['map_placed', 'warning'], ['map_doors', 'warning'], ['map_view', 'info'], ['map_view', 'info']]);

    for (const role of ['solution', 'infrastructure']) await writeDoc(pages[role]!, `## ${role}`);
    ok(await answer(craft, 2, 'approved', await onScreen(craft, 2)));
    // And after the first patch as well: a map is written view by view, and a page can still be another kind of graph.
    const written = EntityContextResultSchema.parse(ok(await call('GET', `/v2/entities/${craft}/context?schema=v2`, undefined, 'agent'))) as any;
    expect(guided(written)).toEqual(['solution', 'architecture', 'infrastructure']);
    expect(written.pages.find((p: any) => p.role === 'architecture')).toMatchObject({ version: 2 });

    // What the map says is what was approved.
    await draw([machine, { id: 'api', spec: { kind: 'part', title: 'API', hint: 'Answers', in: 'z', network: { open: 'inside' } } }]);
    expect(craftApprovals(await productOf(craft))[1]!.state).toMatchObject({ key: 'changed', why: 'Architecture went from version 2 to version 3 after it was approved.' });

    // An older product has a Mermaid graph there. Its agent is told how to make the map of it.
    const patchPage = async (content: Record<string, unknown>) =>
      ok(await call('PATCH', `/v2/entities/${pages['architecture']}`, { expectedVersion: await space.version(pages['architecture']!), content }, 'agent'));
    await patchPage({ graphType: 'mermaid', source: 'graph TD; web-->api', nodes: [], edges: [] });
    const older = EntityContextResultSchema.parse(ok(await call('GET', `/v2/entities/${craft}/context?schema=v2`, undefined, 'agent'))) as any;
    const { how } = older.pages.find((p: any) => p.role === 'architecture');
    expect(how).toContain('`source: null`');
    await patchPage({ graphType: 'architecture', source: null, nodes: [machine] });
    expect((await read(pages['architecture']!)).content.findings.filter((f: any) => f.severity === 'error')).toEqual([]);
  });
});

describe('giving a page a role', () => {
  it('adds the page in its place, names the role on the page, and takes it away with null', async () => {
    const { id: craft } = await makeCraft('Roles', { craftType: 'product' });
    const screens = await space.doc('Screens');
    ok(await place(craft, screens, { role: 'prototype' }, 'agent'));
    const pages = async () => (await read(craft)).content.pages.map((p: any) => [p.id, p.pagePosition, p.pageRole]);
    expect((await pages())[1]).toEqual([screens, 2, 'prototype']);
    ok(await place(craft, screens, { role: null }));
    expect((await pages())[1]).toEqual([screens, 2, undefined]);
  });

  it('says which page has the role already', async () => {
    const { id: craft } = await makeCraft('Taken', { craftType: 'product' });
    const [brief] = (await read(craft)).content.pages;
    const error = refused(await place(craft, await space.doc('Another brief'), { role: 'brief' }), 409, 'conflict');
    expect(error.details).toMatchObject({ reason: 'role_taken', role: 'brief', entityId: brief.id });
    refused(await place(craft, await space.doc('Odd'), { role: 'budget' }), 400, 'invalid_input');
    refused(await place((await makeCraft('Blank')).id, await space.doc('A page'), { role: 'brief' }), 400, 'invalid_input');
  });
});

describe('answering an approval', () => {
  it('records a person\'s answer, about the versions on their screen', async () => {
    const { craft, brief } = await withPrototype('Approved');
    const pages = await onScreen(craft, 1);
    const result = ok(await answer(craft, 1, 'approved', pages, { note: 'Good' }));
    expect(craftApprovals(result.entity.state.product).map((a) => a.state.key)).toEqual(['approved', 'not-ready', 'not-ready']);
    expect((await productOf(craft)).approvals).toEqual([expect.objectContaining({
      approval: 1, decision: 'approved', pages, note: 'Good', by: { id: space.ownerId, displayName: 'Olive' } })]);

    await writeDoc(brief, 'What we build now');
    const [first] = craftApprovals(await productOf(craft));
    expect(first!.state.why).toBe('Brief went from version 2 to version 3 after it was approved.');
  });

  it('refuses an agent and a tool, whatever they send', async () => {
    const { craft } = await withPrototype('Not theirs');
    const pages = await onScreen(craft, 1);
    for (const as of ['agent', 'tool'] as const) {
      refused(await answer(craft, 1, 'approved', pages, {}, as), 403, 'forbidden');
      refused(await answer(craft, 1, 'changes_asked', pages, { note: 'Bigger' }, as), 403, 'forbidden');
    }
    expect((await productOf(craft)).approvals).toEqual([]);
  });

  it('says in words why it cannot be answered', async () => {
    const { id: craft } = await makeCraft('Too early', { craftType: 'product' });
    const guess = [{ role: 'brief' as const, entityId: randomUUID(), version: 1 }];
    const early = refused(await answer(craft, 1, 'approved', guess), 409, 'conflict');
    expect([early.message, early.details?.reason]).toEqual(['Not written yet: Brief, Prototype.', 'not_ready']);
    expect(refused(await answer(craft, 2, 'approved', guess), 409, 'conflict').message).toBe('Approval 1 comes first.');
  });

  it('refuses what the person did not see, and gives what is there now', async () => {
    const { craft, brief } = await withPrototype('Moved');
    const seen = await onScreen(craft, 1);
    await writeDoc(brief, 'Written while they read');
    const error = refused(await answer(craft, 1, 'approved', seen), 409, 'conflict');
    expect(error.details).toMatchObject({ reason: 'page_changed', pages: await onScreen(craft, 1) });
  });

  it('needs a note to ask for changes, and tells an agent what was asked', async () => {
    const { craft } = await withPrototype('Sent back');
    const pages = await onScreen(craft, 1);
    refused(await answer(craft, 1, 'changes_asked', pages), 400, 'invalid_input');
    ok(await answer(craft, 1, 'changes_asked', pages, { note: 'Bigger numbers' }));
    const context = EntityContextResultSchema.parse(ok(await call('GET', `/v2/entities/${craft}/context?schema=v2`, undefined, 'agent'))) as any;
    expect(context.pages.map((p: any) => [p.role, p.version ?? (p.empty && 'empty')])).toEqual(
      CRAFT_PAGE_ROLES.map((r) => [r.role, ({ brief: 2, prototype: 1 } as Record<string, number>)[r.role] ?? 'empty']));
    expect(context.approvals).toEqual([
      { approval: 1, title: 'Approve the prototype', state: 'changes-asked', why: 'It is asked again when a page it covers changes.', note: 'Bigger numbers' },
      { approval: 2, title: 'Approve the full design', state: 'not-ready', why: 'Approval 1 comes first.' },
      { approval: 3, title: 'Approve the start of the build', state: 'not-ready', why: 'Approval 1 comes first.' },
    ]);
  });
});

describe('the request to approve', () => {
  it('says what tm8 raised it for: its type alone is not enough, others ask to approve something too', async () => {
    const { craft } = await withPrototype('Asked for');
    ok(await call('POST', `/v2/entities/${craft}/attention-requests`, { reason: 'Approve these words', actionType: 'approve' }, 'agent'));
    const { items } = ok(await call('GET', `/v2/attention-requests?spaceId=${space.spaceId}&entityId=${craft}`));
    expect(items.map((item: unknown) => AttentionRequestSchema.parse(item)).map((r: any) => [r.reason, r.actionType, r.origin, r.signal]).sort()).toEqual([
      ['Approve the prototype', 'approve', 'system', 'craft_approval'], ['Approve these words', 'approve', 'agent', null]]);
  });
});

describe('a long note', () => {
  it('is whole on the craft, and cut in an agent\'s default read, which says so', async () => {
    const { craft } = await withPrototype('Long note');
    const note = `Start ${'and more '.repeat(440)}`.trim();
    ok(await answer(craft, 1, 'changes_asked', await onScreen(craft, 1), { note }));
    expect((await productOf(craft)).approvals[0]!.note).toBe(note);
    const context = EntityContextResultSchema.parse(ok(await call('GET', `/v2/entities/${craft}/context?schema=v2`, undefined, 'agent'))) as any;
    expect(context.approvals[0]).toMatchObject({ state: 'changes-asked', noteTruncated: true });
    expect(context.approvals[0].note).toMatch(/^Start and more .*…$/);
    expect(context.approvals[0].note.length).toBeLessThanOrEqual(600);
  });
});

describe('both read paths', () => {
  it('say the same of a product with an answer', async () => {
    const { craft } = await withPrototype('Twins');
    ok(await answer(craft, 1, 'approved', await onScreen(craft, 1)));
    const live = await db.tx({ identityId: 'craft-owner' }, async (q) => (await new PgEntityProjector().entitySummaries(q, [craft])).get(craft));
    expect(live!.state).toEqual((await read(craft)).state);
    expect((live!.state as { product?: CraftProductState }).product!.approvals).toHaveLength(1);
  });
});
