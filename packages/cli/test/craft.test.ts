import type { CraftProductState } from '@tm8/contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parseInvocation } from '../src/args.js';
import { renderContextBrief } from '../src/context-brief.js';
import { COLLECTION_COMMANDS } from '../src/commands/collection.js';
import { CRAFT_COMMANDS } from '../src/commands/craft.js';
import { commandDiscovery, discoveryFor } from '../src/discovery/operations.js';
import { createOutput } from '../src/output.js';
import type { CommandContext } from '../src/run.js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../src/discovery/observe.js', () => ({ clientFor: () => ({}), observedInvoke: invoke }));

const CRAFT = '11111111-1111-7111-8111-111111111111';
const BRIEF = '22222222-2222-7222-8222-222222222222';
const PROTOTYPE = '33333333-3333-7333-8333-333333333333';
let product: CraftProductState | undefined;

beforeEach(() => {
  product = { pages: [{ role: 'brief', entityId: BRIEF, version: 3 }, { role: 'prototype', entityId: PROTOTYPE, version: 5 }], approvals: [] };
  invoke.mockReset().mockImplementation(async (_client: unknown, op: string, request: { body?: Record<string, any> }) => {
    const entity = { id: CRAFT, kind: 'craft', state: { kind: 'craft', pageCount: 2, pageKinds: ['doc', 'artifact'], ...(product ? { product } : {}) } };
    if (op !== 'crafts.approvals.record') return entity;
    const { approval, decision, pages, note } = request.body!;
    return { patches: [], entity: { ...entity, state: { ...entity.state, product: {
      ...product, approvals: [{ id: 'a', approval, decision, pages, moved: [], note: note ?? null, by: { id: 'm', displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z' }] } } } };
  });
});

async function run(argv: string[], format: 'json' | 'human' = 'human') {
  const parsed = parseInvocation(argv);
  let stdout = '';
  const out = createOutput({ format, receipts: 'full', streams: { stdout: (chunk) => { stdout += String(chunk); }, stderr: () => {} } });
  const command = [...CRAFT_COMMANDS, ...COLLECTION_COMMANDS].find((c) => c.path.join(' ') === argv.slice(0, 2).join(' '))!;
  const code = await command.run({
    path: argv.slice(0, 2), args: parsed.positionals.slice(2), options: parsed.options, passthrough: [], ctx: {} as CommandContext['ctx'], out, argv: parsed.argv });
  return { code, stdout };
}
const sent = () => invoke.mock.calls.filter(([, op]) => op === 'crafts.approvals.record').map(([, , request]) => request);

/** The pages as a person names them: which page, at which version. */
const SEEN = `${BRIEF}@3,${PROTOTYPE}@5`;

describe('tm8 craft approve | ask-changes', () => {
  it('sends the versions the person named, for the pages the craft has', async () => {
    const { code, stdout } = await run(['craft', 'approve', CRAFT, '1', '--pages', SEEN, '--note', 'Good']);
    expect(code).toBe(0);
    expect(sent()).toEqual([{ params: { craftId: CRAFT }, body: {
      clientMutationId: expect.any(String), approval: 1, decision: 'approved', note: 'Good',
      pages: [{ role: 'brief', entityId: BRIEF, version: 3 }, { role: 'prototype', entityId: PROTOTYPE, version: 5 }] } }]);
    expect(stdout).toContain('1 Approve the prototype: approved.');
  });

  it('sends nothing until the versions are named, and says what they are', async () => {
    await expect(run(['craft', 'approve', CRAFT, '1'])).rejects.toMatchObject({ hint: `they are now --pages ${SEEN} (Brief, Prototype)` });
    await expect(run(['craft', 'approve', CRAFT, '2'])).rejects.toMatchObject({ hint: 'Approval 1 comes first.' });
    // A role does not name a page: another one may have taken it, at the same version.
    for (const pages of [BRIEF, `${BRIEF}@x`, 'brief@3']) await expect(run(['craft', 'approve', CRAFT, '1', '--pages', pages])).rejects.toThrow('--pages expects');
    expect(sent()).toEqual([]);
  });

  it('refuses a page that is not there any more, even when another one has its role at that version', async () => {
    product!.pages[1] = { role: 'prototype', entityId: '44444444-4444-7444-8444-444444444444', version: 5 };
    await expect(run(['craft', 'approve', CRAFT, '1', '--pages', SEEN])).rejects.toThrow(`${PROTOTYPE} has no role in this craft`);
    expect(sent()).toEqual([]);
  });

  it('asks for changes only with a note', async () => {
    await expect(run(['craft', 'ask-changes', CRAFT, '1', '--pages', SEEN])).rejects.toThrow('say what should change');
    await run(['craft', 'ask-changes', CRAFT, '1', '--pages', SEEN, '--note', 'Bigger numbers']);
    expect(sent()[0].body).toMatchObject({ decision: 'changes_asked', note: 'Bigger numbers' });
  });

  it('knows three approvals, and only product crafts', async () => {
    await expect(run(['craft', 'approve', CRAFT, '4', '--pages', SEEN])).rejects.toThrow('an approval is 1');
    product = undefined;
    await expect(run(['craft', 'approve', CRAFT, '1', '--pages', SEEN])).rejects.toThrow('not a product craft');
    expect(sent()).toEqual([]);
  });

  it('is found by both verbs, and told to be a person\'s', () => {
    expect(discoveryFor('crafts.approvals.record').command).toEqual(['craft', 'approve']);
    expect(commandDiscovery(['craft', 'ask-changes'])?.syntax).toContain('--note <text>');
  });
});

describe('a product craft elsewhere in the CLI', () => {
  it('collection add gives a page a role, and none takes it away', async () => {
    await run(['collection', 'add', CRAFT, BRIEF, '--role', 'brief'], 'json');
    await run(['collection', 'add', CRAFT, BRIEF, '--role', 'none'], 'json');
    expect(invoke.mock.calls.map(([, , request]) => request.body.role)).toEqual(['brief', null]);
    await expect(run(['collection', 'add', CRAFT, BRIEF, '--role', 'budget'], 'json')).rejects.toThrow('--role expects');
    await expect(run(['collection', 'add', CRAFT, BRIEF, PROTOTYPE, '--role', 'brief'], 'json')).rejects.toThrow('one entity');
  });

  it('entity context says what each page is for, and where the approvals stand', () => {
    const text = renderContextBrief({
      id: CRAFT, kind: 'craft', title: 'Dashboard', version: 1, status: 'to_do', asOfSeq: 1,
      pages: [
        { id: BRIEF, kind: 'doc', title: 'Brief', status: 'to_do', position: 1, role: 'brief', version: 3 },
        { id: PROTOTYPE, kind: 'artifact', title: 'Screens', status: 'to_do', position: 2, role: 'prototype', empty: true },
        { id: CRAFT, kind: 'graph', title: 'Architecture', status: 'to_do', position: 4, role: 'architecture', empty: true, how: 'One map in four views.' },
      ],
      approvals: [{ approval: 1, title: 'Approve the prototype', state: 'changes-asked', why: 'It is asked again when a page it covers changes.', note: 'Bigger\nnumbers…', noteTruncated: true }],
    });
    expect(text).toContain(`#1 doc Brief ${BRIEF} · brief, version 3`);
    expect(text).toContain(`#2 artifact Screens ${PROTOTYPE} · prototype, empty`);
    expect(text).toContain(`#4 graph Architecture ${CRAFT} · architecture, empty\n     how to write it: One map in four views.`);
    expect(text).toContain('Plan is the blueprint that Run builds. Architecture is a map: Run creates nothing from it.');
    expect(text).toContain('approvals (only a person answers):\n  1 Approve the prototype: changes-asked. It is asked again when a page it covers changes. note: "Bigger\\nnumbers…" [note truncated]');
    const blank = renderContextBrief({ id: CRAFT, kind: 'craft', title: 'Notes', version: 1, status: 'to_do', asOfSeq: 1, pages: [{ id: BRIEF, kind: 'doc', title: 'Brief', status: 'to_do', position: 1 }] });
    expect(blank).not.toMatch(/Architecture|approvals|how to write/);
  });
});
