/**
 * What an agent is told about the design pages of a product (`@tm8/prompt`), against what tm8 reads and draws
 * (`@tm8/contract` architecture.ts). A word that is renamed on one side fails here, not on a person's map.
 */
import { ARCHITECTURE_WORDS, CRAFT_APPROVALS, architectureFindings, readArchitecture } from '@tm8/contract';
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

describe('how an agent writes the design pages', () => {
  it('there is a guide for each page of the full design, short enough to read in passing', () => {
    expect(Object.keys(CRAFT_PAGE_GUIDES)).toEqual(CRAFT_APPROVALS[1]!.covers);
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
    const example = /`(\{id: [^`]*is: "person"[^`]*\})`/.exec(guide)?.[1];
    expect(example).toBeTruthy();
    /* It is a part that tm8 reads whole and finds nothing wrong with. */
    const node = JSON.parse(example!.replace(/([{,]\s*)(\w+):/g, '$1"$2":'));
    const [part] = readArchitecture({ nodes: [node], edges: [] }).parts;
    expect(part).toMatchObject({ is: 'person', place: 'internet', extra: [] });
    expect(architectureFindings({ nodes: [node], edges: [] }).filter((finding) => finding.severity !== 'info')).toEqual([]);
  });

  it('says where a price comes from, and what to write where there is none', () => {
    expect(CRAFT_PAGE_GUIDES['infrastructure']).toContain('who quoted it and when');
    expect(CRAFT_PAGE_GUIDES['infrastructure']).toContain('"Not priced yet"');
  });
});
