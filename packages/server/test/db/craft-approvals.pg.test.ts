/**
 * 471 and 472 against a real Postgres: a person approves a product's pages by
 * version. The door, the record, and the state worked out from both.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { CRAFT_APPROVALS, CRAFT_PAGE_ROLES, CraftStateSchema, applyGraphLinks, craftApprovals, graphNodeKey, readArchitecture } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CraftSpace, ROLES, cmid, refusal, type Caller, type Row } from './craft-space.js';
import { REPO_ROOT, createW1ScratchDatabase, migrationFiles, psqlPath, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let space: CraftSpace;

beforeAll(async () => {
  database = await createW1ScratchDatabase('craft-approvals');
  database.apply(migrationFiles());
  space = await CraftSpace.seed(database);
});
afterAll(async () => {
  await database?.destroy();
}, 30_000);

const records = (craft: string) => database.query(
  `select approval, decision, (select jsonb_agg(p - 'print') from jsonb_array_elements(pages) p) pages, note, decided_by
     from public.craft_approvals where craft_id = $1 order by decided_at`, [craft]);

/** The states of the three approvals. The database's rule and the contract's must agree every time one is asked. */
async function states(craft: string): Promise<string[]> {
  const rule = craftApprovals(CraftStateSchema.parse(await space.summary(craft)).product!);
  expect(await database.query('select approval, state, ready from internal.craft_approval_states($1)', [craft]))
    .toEqual(rule.map((a) => ({ approval: a.n, state: a.state.key, ready: a.waitsFor === null })));
  return rule.map((a) => a.state.key);
}

describe('472: only a person answers an approval', () => {
  it('refuses an agent, a tool run and a caller of no kind, and writes nothing', async () => {
    const { craft } = await space.readyProduct('Not by an agent');
    const callers: Caller[] = [
      space.agent,
      { ...space.owner, authKind: 'agent_runtime' },
      { ...space.owner, authKind: 'link' },
      { ...space.owner, authKind: '' },
      // A tool a person runs holds that person's own token, and anyone may have written the tool.
      { ...space.owner, authKind: 'cli', workSessionId: space.agentId },
    ];
    for (const by of callers) {
      expect((await refusal(space.approve(craft, 1, { by }))).code).toBe('42501');
      expect((await refusal(space.askForChanges(craft, 1, 'Bigger', { by }))).code).toBe('42501');
    }
    expect(await records(craft)).toEqual([]);
  });

  it('takes any person of the space, and nobody from outside it', async () => {
    const { craft, pages } = await space.readyProduct('By a person');
    expect((await refusal(space.approve(craft, 1, { by: { identityId: 'nobody', authKind: 'browser' } }))).code).toBe('42501');
    await space.approve(craft, 1, { by: { ...space.other, authKind: 'cli' }, note: '  Looks right  ' });
    expect(await records(craft)).toEqual([{
      approval: 1, decision: 'approved', note: 'Looks right', decided_by: space.otherId,
      pages: [{ role: 'brief', entityId: pages.brief, version: 1 }, { role: 'prototype', entityId: pages.prototype, version: 1 }],
    }]);
  });

  it('keeps what was answered: no role can write past the door, and nobody edits or removes an answer', async () => {
    const { craft } = await space.readyProduct('Kept');
    await space.approve(craft, 1);
    const asApp = (sql: string) => refusal(space.as(space.owner, (q) => q(sql, [craft])));
    expect((await asApp(`insert into public.craft_approvals(craft_id,approval,decision,pages,decided_by) values($1,2,'approved','[]',$1)`)).code).toBe('42501');
    expect((await asApp(`update public.craft_approvals set decision = 'changes_asked' where craft_id = $1`)).code).toBe('42501');
    // Not even the tables' owner.
    expect((await refusal(database.query(`update public.craft_approvals set note = 'Edited' where craft_id = $1`, [craft]))).code).toBe('42501');
    expect((await refusal(database.query('delete from public.craft_approvals where craft_id = $1', [craft]))).code).toBe('42501');
    // They go only with the craft itself.
    await database.query('delete from public.entities where id = $1', [craft]);
    expect(await records(craft)).toEqual([]);
  });

  it('is read by the people of the space only', async () => {
    const { craft } = await space.readyProduct('Read by us');
    await space.approve(craft, 1);
    const read = (caller: Caller) => space.as(caller, (q) => q('select 1 from public.craft_approvals where craft_id = $1', [craft]));
    expect(await read(space.other)).toHaveLength(1);
    expect(await read({ identityId: 'nobody', authKind: 'browser' })).toEqual([]);
  });
});

describe('472: what an answer needs', () => {
  it('comes one after the other', async () => {
    const { craft } = await space.readyProduct('In order');
    expect(await refusal(space.approve(craft, 2))).toMatchObject({ code: 'TCC01', detail: { reason: 'not_ready' } });
    expect((await refusal(space.askForChanges(craft, 2, 'Too early'))).code).toBe('TCC01');
    await space.approve(craft, 1);
    expect((await refusal(space.approve(craft, 3))).code).toBe('TCC01');
    await space.approve(craft, 2);
    await space.approve(craft, 3);
    expect(await states(craft)).toEqual(['approved', 'approved', 'approved']);
  });

  it('waits until something is written on every page it covers', async () => {
    const craft = await space.product('Empty pages');
    const brief = await space.doc('Brief', ' \n ');
    await space.role(craft, brief, 'brief');
    await space.role(craft, await space.doc('Prototype'), 'prototype');
    expect((await refusal(space.approve(craft, 1))).detail).toMatchObject({ reason: 'not_ready' });
    await space.write(brief, 'What we build');
    expect(await states(craft)).toEqual(['waiting', 'not-ready', 'not-ready']);

    const solution = [await space.doc('Solution'), await space.graph('Empty map'), await space.doc('Cost')];
    await space.approve(craft, 1);
    for (const [i, role] of ['solution', 'architecture', 'infrastructure'].entries()) await space.role(craft, solution[i]!, role);
    expect(await states(craft)).toEqual(['approved', 'not-ready', 'not-ready']);
  });

  it('is about the pages the person saw', async () => {
    const { craft, pages } = await space.readyProduct('Seen');
    const seen = await space.covered(craft, 1);
    await space.write(pages.prototype!, 'One more screen');
    expect(await refusal(space.approve(craft, 1, { pages: seen }))).toMatchObject({
      code: 'TCC01', detail: { reason: 'page_changed', pages: await space.covered(craft, 1) } });
    // Another page in the same role at the same version is not what they saw either.
    const { craft: swapped, pages: old } = await space.readyProduct('Swapped');
    const before = await space.covered(swapped, 1);
    await space.role(swapped, old.brief!, null);
    await space.role(swapped, await space.doc('Another brief'), 'brief');
    expect((await refusal(space.approve(swapped, 1, { pages: before }))).detail).toMatchObject({ reason: 'page_changed' });
    // Nor is half of it.
    expect((await refusal(space.approve(craft, 1, { pages: [(await space.covered(craft, 1))[0]!] }))).detail).toMatchObject({ reason: 'page_changed' });
    expect([...await records(craft), ...await records(swapped)]).toEqual([]);
  });

  it('says what should change', async () => {
    const { craft } = await space.readyProduct('A note');
    for (const note of ['', '  ']) expect((await refusal(space.askForChanges(craft, 1, note))).code).toBe('22023');
    await space.askForChanges(craft, 1, 'Bigger numbers');
    expect((await records(craft))[0]).toMatchObject({ decision: 'changes_asked', note: 'Bigger numbers' });
  });

  it('is one of three approvals of a product, answered in one of two ways', async () => {
    const { craft } = await space.readyProduct('Odd answers');
    expect((await refusal(space.approve(craft, 4, { pages: [] }))).code).toBe('22023');
    expect((await refusal(space.answer(craft, 1, 'perhaps' as 'approved'))).code).toBe('22023');
    expect((await refusal(space.approve(await space.blank('Blank'), 1, { pages: [] }))).code).toBe('22023');
  });

  it('is recorded once however often it is sent, and a standing yes is not given twice', async () => {
    const { craft } = await space.readyProduct('Once');
    const id = cmid('once');
    await space.approve(craft, 1, { id });
    await space.approve(craft, 1, { id });
    expect(await records(craft)).toHaveLength(1);
    expect((await refusal(space.approve(craft, 1))).detail).toMatchObject({ reason: 'already_approved' });
  });
});

describe('472: the state is worked out, never stored', () => {
  it('goes from waiting to approved, changed, sent back and waiting again', async () => {
    const { craft, pages } = await space.readyProduct('A life');
    expect(await states(craft)).toEqual(['waiting', 'not-ready', 'not-ready']);
    await space.approve(craft, 1);
    expect(await states(craft)).toEqual(['approved', 'waiting', 'not-ready']);
    await space.write(pages.prototype!, 'Another colour');
    expect(await states(craft)).toEqual(['changed', 'not-ready', 'not-ready']);
    await space.askForChanges(craft, 1, 'Not that colour');
    expect(await states(craft)).toEqual(['changes-asked', 'not-ready', 'not-ready']);
    await space.write(pages.prototype!, 'The old colour');
    expect(await states(craft)).toEqual(['waiting', 'not-ready', 'not-ready']);
    await space.approve(craft, 1);
    // A yes can be taken back, and a no.
    await space.askForChanges(craft, 1, 'One more thing');
    expect(await states(craft)).toEqual(['changes-asked', 'not-ready', 'not-ready']);
    await space.approve(craft, 1);
    expect(await states(craft)).toEqual(['approved', 'waiting', 'not-ready']);
  });

  it('is the same in the contract, whatever is done to a craft', async () => {
    const { craft, pages } = await space.readyProduct('Walk');
    let seed = 470;
    const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const seen = new Set<string>();
    for (let step = 0; step < 120; step += 1) {
      const role = ROLES[pick(7)]!;
      const approval = 1 + pick(3);
      await [
        () => space.write(pages[role]!, `Step ${step}`),
        () => space.write(pages[role]!, ''),
        async () => space.role(craft, pages[role]!, null).then(async () => space.role(craft, pages[role] = await space.doc(role), role)),
        () => space.remove(pages[role]!).then(async () => { (await states(craft)).forEach((s) => seen.add(s)); return space.restore(pages[role]!); }),
        () => space.approve(craft, approval).catch(() => undefined),
        () => space.approve(craft, approval).catch(() => undefined),
        () => space.askForChanges(craft, approval, 'Again').catch(() => undefined),
      ][pick(7)]!();
      (await states(craft)).forEach((s) => seen.add(s));
    }
    expect([...seen].sort()).toEqual(['approved', 'changed', 'changes-asked', 'not-ready', 'waiting']);
  });

  it('names the same roles and pages in the database and in the contract', async () => {
    const [{ covers }] = (await database.query<{ covers: string[][] }>(
      'select array_agg(to_jsonb(internal.craft_approval_covers(n)) order by n) covers from generate_series(1,3) n')) as [{ covers: string[][] }];
    expect(covers).toEqual(CRAFT_APPROVALS.map((a) => a.covers));
    const [{ places }] = (await database.query<{ places: number[] }>(
      'select array_agg(internal.craft_role_order(r) order by o) places from unnest($1::text[]) with ordinality u(r, o)', [ROLES])) as [{ places: number[] }];
    expect(places).toEqual(CRAFT_PAGE_ROLES.map((_, i) => i + 1));
  });

  it('is told with who answered, when, and what they said', async () => {
    const { craft, pages } = await space.readyProduct('Told');
    await space.write(pages.brief!, 'Second words');
    await space.askForChanges(craft, 1, 'Shorter', { by: space.other });
    const { product, ...asBefore } = CraftStateSchema.parse(await space.summary(craft));
    expect(asBefore).toEqual({ kind: 'craft', pageCount: 8, pageKinds: Array(8).fill('doc') });
    expect(product!.pages.map((p) => [p.role, p.version])).toEqual(ROLES.map((role) => [role, role === 'brief' ? 2 : 1]));
    expect(product!.approvals).toEqual([{
      id: expect.any(String), approval: 1, decision: 'changes_asked', note: 'Shorter', by: { id: space.otherId, displayName: 'Oren' },
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      pages: [{ role: 'brief', entityId: pages.brief, version: 2 }, { role: 'prototype', entityId: pages.prototype, version: 1 }], moved: [],
    }]);
  });
});

describe('472: a yes is about what the person read, not about a version number', () => {
  const versions = async (craft: string, approval: number) => (await space.covered(craft, approval)).map((page) => page.version);
  /** What the door goes by, and which pages moved to a person who reads the craft with that person's own access. */
  const said = async (craft: string, approval = 1) => [(await states(craft))[approval - 1],
    CraftStateSchema.parse(await space.summary(craft)).product!.approvals[approval - 1]!.moved];

  it('stands when a page is labelled or moved in the tree', async () => {
    const { craft, pages } = await space.readyProduct('Labelled');
    await space.approve(craft, 1);
    const label = ((await space.door('create_label', space.spaceId, 'Reviewed', null, '', null)).entity as { id: string }).id;
    await space.door('set_entity_labels', pages.brief, 1, null, [label], []);
    await space.door('move_entity', pages.prototype, null, 7, 1, null);
    expect(await versions(craft, 1)).toEqual([2, 2]);
    expect(await states(craft)).toEqual(['approved', 'waiting', 'not-ready']);
    // The answer still names the versions the person looked at.
    expect(CraftStateSchema.parse(await space.summary(craft)).product!.approvals[0]).toMatchObject({ moved: [], pages: [{ role: 'brief', version: 1 }, { role: 'prototype', version: 1 }] });
  });

  it('goes back when the title or the text changes, and stands again when that is undone', async () => {
    const { craft, pages } = await space.readyProduct('Said');
    await space.approve(craft, 1);
    const rename = async (title: string) => space.door('update_document', pages.brief, await space.version(pages.brief!), null, title, null, null);
    for (const [change, undo] of [
      [() => space.write(pages.brief!, 'Something else'), () => space.write(pages.brief!, 'Written')],
      [() => rename('Another name'), () => rename('brief')],
    ] as const) {
      await change();
      expect(await said(craft)).toEqual(['changed', ['brief']]);
      await undo();
      expect(await said(craft)).toEqual(['approved', []]);
    }
  });

  it('stands when a Run writes what it made into the plan, and when the plan is laid out anew', async () => {
    const { craft, pages } = await space.readyProduct('Run');
    const made = await space.doc('What the Run made');
    const nodes = [
      { id: 't-api', spec: { kind: 'task', title: 'Build the API', hint: 'Read only' } }, { spec: { kind: 'doc', title: 'A node with no id' } },
      { id: 'tm-lead', ref: space.agentId },
    ];
    const edges = [{ src: 't-api', dst: 'tm-lead', type: 'assigned_to' }];
    const plan = await space.graph('Build plan', nodes, edges);
    await space.role(craft, pages.plan!, null);
    await space.role(craft, plan, 'plan');
    for (const n of [1, 2, 3]) await space.approve(craft, n);

    await space.redraw(plan, { nodes: applyGraphLinks(nodes, { 't-api': made, '#1': made }).nodes });
    await space.redraw(plan, { layout: { 't-api': { x: 40, y: 80 } } });
    await space.redraw(plan, { nodes: [...nodes].reverse().map((node) => (node.spec ? { ...node, id: node.id ?? '#1', ref: made } : node)) });
    expect(await versions(craft, 3)).toEqual([4, 1]);
    expect(await states(craft)).toEqual(['approved', 'approved', 'approved']);

    for (const change of [
      { nodes: [{ ...nodes[0]!, spec: { ...nodes[0]!.spec!, title: 'Build two APIs' } }, ...nodes.slice(1)] },
      { nodes: [...nodes.slice(0, 2), { id: 'tm-lead', ref: space.ownerId }] },
      { nodes: [...nodes, { id: 't-more', spec: { kind: 'task', title: 'One more' } }] },
      { edges: [{ ...edges[0]!, note: 'Only at night' }] },
      // What nobody thought of here counts too: an agent reads a node and an edge whole.
      { nodes: [{ ...nodes[0]!, instructions: 'Also drop the old tables' }, ...nodes.slice(1)] },
      { edges: [{ ...edges[0]!, when: 'always' }] },
      { title: 'Another plan' },
    ]) {
      await space.redraw(plan, change);
      expect(await said(craft, 3)).toEqual(['changed', ['plan']]);
      await space.redraw(plan, { title: 'Build plan', nodes, edges });
      expect(await said(craft, 3)).toEqual(['approved', []]);
    }

    // Of two nodes with one id the canvas shows the first as that id, so their order says something.
    const twins = ['Open the firewall', 'Close the firewall'].map((title) => ({ id: 't-twin', spec: { kind: 'task', title } }));
    await space.redraw(plan, { nodes: twins });
    await space.approve(craft, 3);
    await space.redraw(plan, { nodes: [...twins].reverse() });
    expect(await said(craft, 3)).toEqual(['changed', ['plan']]);
  });

  it('covers every word an architecture map shows, and stands when nothing it shows has changed', async () => {
    const { craft, pages } = await space.readyProduct('Mapped');
    const map = {
      nodes: [
        { id: 'z-machine', spec: { kind: 'place', title: 'The machine', hint: 'One rented server' } }, { id: 'z-data', spec: { kind: 'place', title: 'Database', in: 'z-machine' } },
        { id: 'p-door', spec: { kind: 'part', title: 'nginx', hint: 'The public address', in: 'z-machine', is: 'door', network: { listens: 'Port 443', open: 'internet' }, security: { letsIn: 'Everyone', holds: 'Nothing' } } },
        { id: 'p-orders', spec: { kind: 'part', title: 'Orders', in: 'z-data', is: 'store', infrastructure: { runs: 'The database', ships: 'A new table', back: 'Leave it unused', change: 'new' }, cost: 'Not known to the map' } },
        { id: 'r-1', spec: { kind: 'threat', title: 'Someone reads all orders', answer: 'The owner is checked on every read', connections: [1] } },
      ] as Row[],
      edges: [{ n: 1, src: 'p-door', dst: 'p-orders', note: 'An order', network: { how: 'SQL', port: 5432 }, security: { who: 'Its own login', guard: 'login' }, when: 'Not known to the map' }] as Row[],
    };
    const graph = await space.graph('Architecture', map.nodes, map.edges);
    await space.role(craft, pages.architecture!, null);
    await space.role(craft, graph, 'architecture');
    for (const n of [1, 2]) await space.approve(craft, n);
    const print = async () => (await database.query<{ print: string }>('select internal.craft_page_print($1) print', [graph]))[0]!.print;
    const [approved, shown] = [await print(), JSON.stringify(readArchitecture(map))];

    const turned = { nodes: [...map.nodes].reverse().map((node) => ({ ...node, ref: space.agentId })), edges: map.edges, layout: { 'p-door': { x: 40, y: 80 } } };
    expect(JSON.stringify(readArchitecture(turned))).toBe(shown);
    await space.redraw(graph, turned);
    expect(await said(craft, 2)).toEqual(['approved', []]);

    /** The same map once for every text and number in it, with that one changed. */
    const changed = (value: unknown, path: string): [string, unknown][] => (typeof value === 'string' ? [[path, `${value} now`]] : typeof value === 'number' ? [[path, value + 1]]
      : Object.entries(value as Row).flatMap(([name, inner]) => changed(inner, `${path}.${name}`)
        .map(([at, other]): [string, unknown] => [at, Array.isArray(value) ? value.map((one, i) => (String(i) === name ? other : one)) : { ...(value as Row), [name]: other }])));
    const others = changed(map, 'map') as [string, typeof map][];
    expect(others.length).toBeGreaterThan(40);
    for (const [path, other] of others) {
      expect([path, JSON.stringify(readArchitecture(other)) === shown]).toEqual([path, false]);
      await space.redraw(graph, other);
      expect([path, await print() === approved]).toEqual([path, false]);
    }
    expect(await said(craft, 2)).toEqual(['changed', ['architecture']]);
    await space.redraw(graph, map);
    expect(await said(craft, 2)).toEqual(['approved', []]);
  });

  it('stands only as long as the same thing is drawn, also when the links of two nodes are exchanged', async () => {
    const { craft, pages } = await space.readyProduct('Swapped');
    const [api, store] = [await space.doc('API'), await space.doc('Orders')];
    /* Two nodes that say what they are, are linked to something, and have no id. An edge names one by its link. */
    const swap = (nodes: Row[]) => nodes.map((node) => ({ ...node, ref: node['ref'] === api ? store : api }));
    const map: Row[] = [{ ref: api, spec: { kind: 'part', title: 'API', in: 'internet', is: 'door' } }, { ref: store, spec: { kind: 'part', title: 'Card numbers', in: 'internet', is: 'store' } }];
    const edges = [{ n: 1, src: 'p-web', dst: api, note: 'Orders' }];
    const web = { id: 'p-web', spec: { kind: 'part', title: 'Browser', in: 'internet', is: 'person' } };
    const plan: Row[] = [{ ref: api, spec: { kind: 'task', title: 'Build the API' } }, { ref: store, spec: { kind: 'task', title: 'Delete the backups' } }];
    const drawn = { architecture: await space.graph('Architecture', [web, ...map], edges), plan: await space.graph('Build plan', plan, [{ src: api, dst: store, type: 'depends_on' }]) };
    for (const [role, graph] of Object.entries(drawn)) {
      await space.role(craft, pages[role]!, null);
      await space.role(craft, graph, role);
    }
    for (const n of [1, 2, 3]) await space.approve(craft, n);

    await space.redraw(drawn.architecture, { nodes: [web, ...swap(map)] });
    await space.redraw(drawn.plan, { nodes: swap(plan) });
    expect(await said(craft, 2)).toEqual(['approved', []]);
    expect(await said(craft, 3)).toEqual(['approved', []]);
    /* So what stands on the screen has to be the same as before. */
    expect(readArchitecture({ nodes: [web, ...swap(map)], edges })).toEqual(readArchitecture({ nodes: [web, ...map], edges }));
    expect(swap(plan).map(graphNodeKey)).toEqual(plan.map(graphNodeKey));
  });

  it('is about the files of an artifact and of a file, and about what is drawn', async () => {
    const craft = await space.product('Other pages');
    const [screens, brief] = [await space.publish('Screens', '<p>One</p>'), await space.file('brief.txt', 'What we build')];
    await space.role(craft, screens, 'prototype');
    await space.role(craft, brief, 'brief');
    await space.approve(craft, 1);
    await space.publish('Screens', '<p>One</p>', screens);
    expect(await said(craft)).toEqual(['approved', []]);
    await space.publish('Screens', '<p>Two</p>', screens);
    expect(await said(craft)).toEqual(['changed', ['prototype']]);
    await space.approve(craft, 1);
    for (const [name, type, moved] of [
      ['another.txt', 'text/plain', ['changed', ['brief']]], ['brief.txt', 'text/html', ['changed', ['brief']]], ['brief.txt', 'text/plain', ['approved', []]],
    ] as const) {
      await space.door('update_file_entity', brief, await space.version(brief), null, name, type);
      expect(await said(craft)).toEqual(moved);
    }

    const box = { id: 'a', type: 'rectangle', x: 10, version: 4, versionNonce: 7, updated: 1 };
    const drawing = await space.drawing('Map', [box]);
    await space.role(craft, brief, null);
    await space.role(craft, drawing, 'brief');
    await space.approve(craft, 1);
    const draw = async (elements: unknown[], view: unknown = null) => space.door('update_drawing_entity', drawing, await space.version(drawing), null, null, null,
      JSON.stringify(elements), view && JSON.stringify(view), null);
    await draw([{ ...box, version: 6, versionNonce: 9, updated: 2 }], { gridSize: 20 });
    expect(await said(craft)).toEqual(['approved', []]);
    await draw([{ ...box, x: 11 }]);
    expect(await said(craft)).toEqual(['changed', ['brief']]);
  });
});

describe('471: an approved version stays readable', () => {
  it('is not overwritten by a save that waited for the approval, and not pruned', async () => {
    const { craft, pages } = await space.readyProduct('Saved meanwhile');
    await space.write(pages.brief!, 'What was approved');
    const seen = await space.covered(craft, 1);
    expect(await space.together(() => space.approve(craft, 1, { pages: seen }), () => space.write(pages.brief!, 'Saved a moment later'))).toEqual(['done', 'done']);
    for (let i = 0; i < 3; i += 1) await space.write(pages.brief!, `Saved again ${i}`);
    const texts = async () => (await database.query(
      `select version, snapshot #>> '{content,body}' body from public.entity_versions where entity_id = $1 order by version`, [pages.brief])).map((row) => [row.version, row.body]);
    expect(await texts()).toEqual([[2, 'What was approved'], [6, 'Saved again 2']]);
    await database.query('select internal.prune_entity_versions(1)');
    expect(await texts()).toEqual([[2, 'What was approved'], [6, 'Saved again 2']]);
  });

  it('is not folded into the edit that follows it', async () => {
    const { craft, pages } = await space.readyProduct('Readable');
    await space.write(pages.brief!, 'What was approved');
    await space.approve(craft, 1);
    await space.write(pages.brief!, 'What came after');
    await space.write(pages.brief!, 'And after that');
    const versions = await database.query(
      `select version, snapshot #>> '{content,body}' body from public.entity_versions where entity_id = $1 order by version`, [pages.brief]);
    // Quick edits by one person still fold into one version, as they always did.
    expect(versions).toEqual([{ version: 2, body: 'What was approved' }, { version: 4, body: 'And after that' }]);
  });
});

describe('the last of it', () => {
  it('goes with its space: scripts/purge-spaces.sql', async () => {
    const { craft } = await space.readyProduct('Purged');
    await space.approve(craft, 1);
    const run = spawnSync(psqlPath(), ['--no-psqlrc', '-q', '-v', `space_a=${space.spaceId}`, '-v', `space_b=${space.spaceId}`, '-v', 'identity=craft-owner',
      database.url, '-f', join(REPO_ROOT, 'scripts/purge-spaces.sql'), '-c', 'commit'], { encoding: 'utf8' });
    expect([run.status, run.stderr.split('\n').filter((line) => line.includes('ERROR'))]).toEqual([0, []]);
    expect(await database.query('select 1 from public.product_crafts union all select 1 from public.craft_approvals')).toEqual([]);
  });
});
