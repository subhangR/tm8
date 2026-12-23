/**
 * What an agent is told about the pages of a product (`@tm8/prompt`), against what tm8 reads and draws (`@tm8/contract`
 * architecture.ts and run/plan.ts). A word that is renamed on one side fails here, not on a person's map or in a run.
 */
import { ARCHITECTURE_WORDS, CRAFT_APPROVALS, CRAFT_STEPS, architectureFindings, readArchitecture, readRunPlan } from '@tm8/contract';
import { CRAFT_PAGE_GUIDES } from '@tm8/prompt';
import { describe, expect, it } from 'vitest';

const guide = CRAFT_PAGE_GUIDES['architecture']!;

/** A map with every member the map knows, and no other. */
const WHOLE = {
  nodes: [
    { id: 'z-machine', spec: { kind: 'place', title: 'The machine', hint: 'One rented server' } },
    { id: 'z-data', spec: { kind: 'place', title: 'Database', in: 'z-machine' } },
    ...[{ id: 'p-door', is: 'door', at: 'z-machine', open: 'internet' }, { id: 'p-orders', is: 'store', at: 'z-data', open: 'inside' }].map(({ id, is, at, open }) => ({
      id, spec: { kind: 'part', title: id, hint: 'What it does', in: at, is, network: { listens: 'Port 443', open }, security: { letsIn: 'Everyone', holds: 'Nothing' },
        infrastructure: { runs: 'The machine', ships: 'The build', back: 'The previous build', change: 'new' } } })),
    { id: 'r-1', spec: { kind: 'threat', title: 'Someone reads all orders', answer: 'The owner is checked on every read', connections: [1] } },
  ],
  edges: [{ n: 1, src: 'p-door', dst: 'p-orders', note: 'An order', network: { how: 'HTTPS', port: '443' }, security: { who: 'A signed-in person', guard: 'person' } }],
};
const members = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(members)
  : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([name, inner]) => [name, ...members(inner)]) : []);

/** An example in a guide, as what it stands for. */
const exampleOf = (text: string, start: RegExp): any => JSON.parse(new RegExp(`\`(${start.source}[^\`]*)\``).exec(text)![1]!.replace(/([{,]\s*)(\w+):/g, '$1"$2":'));

describe('how an agent writes the design pages', () => {
  it('there is a guide for each page of the full design and of the build, short enough to read in passing', () => {
    expect(Object.keys(CRAFT_PAGE_GUIDES)).toEqual([...CRAFT_APPROVALS[1]!.covers, ...CRAFT_APPROVALS[2]!.covers]);
    for (const text of Object.values(CRAFT_PAGE_GUIDES)) expect(text.length).toBeLessThanOrEqual(1200);
  });

  it('names every member the map knows, and every word it chooses from', () => {
    const map = readArchitecture(WHOLE);
    expect([...map.places, ...map.parts, ...map.connections, ...map.threats].flatMap((one) => one.extra)).toEqual([]);
    expect(architectureFindings(WHOLE)).toEqual([]);
    for (const name of new Set(members(WHOLE))) expect([name, new RegExp(`\\b${name}\\b`).test(guide)]).toEqual([name, true]);
    for (const [name, words] of Object.entries(ARCHITECTURE_WORDS)) expect(guide).toContain(`${name}: "${words.join('|')}"`);
    expect(guide).toContain('`content.findings`');
  });

  it('says what each word for a part means, and shows a person: it is what somebody uses, not somebody', () => {
    for (const word of ARCHITECTURE_WORDS.is) expect([word, new RegExp(`\\b${word}: [a-z]`).test(guide)]).toEqual([word, true]);
    /* It is a part that tm8 reads whole and finds nothing wrong with. */
    const node = exampleOf(guide, /\{id: "p-web"/);
    const [part] = readArchitecture({ nodes: [node], edges: [] }).parts;
    expect(part).toMatchObject({ is: 'person', place: 'internet', extra: [] });
    expect(architectureFindings({ nodes: [node], edges: [] }).filter((finding) => finding.severity !== 'info')).toEqual([]);
  });

  it('says where a price comes from, and what to write where there is none', () => {
    expect(CRAFT_PAGE_GUIDES['infrastructure']).toContain('who quoted it and when');
    expect(CRAFT_PAGE_GUIDES['infrastructure']).toContain('"Not priced yet"');
  });
});

describe('how an agent writes the build plan and the test plan', () => {
  const [plan, tests] = [CRAFT_PAGE_GUIDES['plan']!, CRAFT_PAGE_GUIDES['tests']!];

  it('the task it shows is one that a run takes as it stands, with a test and a review as it says', () => {
    const build = exampleOf(plan, /\{id: "t-api"/);
    const judge = (id: string, step: string) => ({ id, spec: { kind: 'task', title: id, step, of: build.id, done: [{ says: 'All of it holds', run: 'pnpm test' }] } });
    const nodes = [build, judge('t-api-test', 'test'), judge('t-api-review', 'pr'), { id: 'tm-api', ref: '01a00000-0000-7000-8000-0000000000a1' }, { id: 'tm-qa', ref: '01a00000-0000-7000-8000-0000000000b1' }];
    const edges = [[build.id, 'tm-api'], ['t-api-test', 'tm-qa'], ['t-api-review', 'tm-qa']].map(([src, dst]) => ({ src, dst, type: 'assigned_to' }));
    const read = readRunPlan({ graphType: 'entity', nodes, edges });
    expect([read.problems, read.unused]).toEqual([[], []]);
    expect(read.tasks[0]).toMatchObject({ key: 't-api', title: 'Orders API', hint: 'Every call with its errors', step: 'build', files: ['src/api/'], done: [{ says: 'Orders come back', run: 'pnpm test orders' }] });
  });

  it('names every member a run reads, every step, and the command that checks it', () => {
    for (const name of ['kind', 'title', 'hint', 'step', 'files', 'done', 'says', 'run', 'of', 'model', 'effort', 'ref', 'assigned_to', 'depends_on']) expect([name, new RegExp(`\\b${name}\\b`).test(plan)]).toEqual([name, true]);
    expect(plan).toContain(`\`step\`: ${CRAFT_STEPS.slice(0, -1).map((step) => step.id).join(', ')} or ${CRAFT_STEPS.at(-1)!.id}.`);
    for (const text of [plan, tests]) expect(text).toContain('run `tm8 run check <craft-id>`');
  });
});
