import { describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_VIEWS, architectureChecks, architectureFindings, readArchitecture,
  type ArchitectureCheck, type ArchitectureViewId,
} from '../src/index.js';

type Json = Record<string, unknown>;
const place = (id: string, title: string, more: Json = {}) => ({ id, spec: { kind: 'place', title, ...more } });
const part = (id: string, title: string, at: string | undefined, more: Json = {}) => ({ id, spec: { kind: 'part', title, ...(at ? { in: at } : {}), ...more } });
const threat = (id: string, title: string, more: Json = {}) => ({ id, spec: { kind: 'threat', title, ...more } });

/** A shop: people come in through nginx, the server keeps its orders in a store. Every view is written. */
const shop = () => ({
  graphType: 'architecture',
  nodes: [
    place('z-machine', 'The machine', { hint: 'One rented server' }),
    place('z-data', 'Database', { in: 'z-machine' }),
    part('p-screens', 'Screens', 'internet', {
      is: 'person', hint: 'The shop in a browser', network: { listens: 'Nothing, it only calls', open: 'nothing' },
      security: { letsIn: 'Anyone', holds: 'Nothing' }, infrastructure: { runs: 'Your browser', ships: 'The build', back: 'The previous build', change: 'new' },
    }),
    part('p-nginx', 'nginx', 'z-machine', {
      is: 'door', hint: 'The public address', network: { listens: 'Port 443', open: 'internet' },
      security: { letsIn: 'Everyone, it passes the sign-in on', holds: 'Nothing' }, infrastructure: { runs: 'The machine', ships: 'No change', change: 'there' },
    }),
    part('p-api', 'Shop API', 'z-machine', {
      hint: 'Takes orders', network: { listens: 'Port 8080', open: 'inside' },
      security: { letsIn: 'A signed-in person', holds: 'Nothing' }, infrastructure: { runs: 'The machine', ships: 'The build', back: 'The previous build', change: 'new' },
    }),
    part('p-orders', 'Orders', 'z-data', {
      is: 'store', hint: 'Every order', network: { listens: 'Port 5432', open: 'inside' },
      security: { letsIn: 'The API only', holds: 'Names and addresses' }, infrastructure: { runs: 'The database', ships: 'A change that adds a table', back: 'Leave it unused', change: 'new' },
    }),
    threat('r-1', 'Someone reads another person’s orders', { answer: 'The API checks the owner on every read', connections: [2, 3] }),
  ],
  edges: [
    { n: 1, src: 'p-screens', dst: 'p-nginx', note: 'A person orders', network: { how: 'HTTPS', port: 443 }, security: { who: 'A signed-in person', guard: 'person' } },
    { n: 2, src: 'p-nginx', dst: 'p-api', note: 'The same request', network: { how: 'HTTP', port: '8080' }, security: { who: 'A signed-in person', guard: 'person' } },
    { n: 3, src: 'p-api', dst: 'p-orders', note: 'The order', network: { how: 'Database connection', port: '5432' }, security: { who: 'The API’s login', guard: 'login' } },
  ],
});
type Shop = ReturnType<typeof shop>;
/** The shop with one node changed, by id. */
const withNode = (id: string, change: (spec: Json) => void): Shop => {
  const made = shop();
  change((made.nodes as { id: string; spec: Json }[]).find((node) => node.id === id)!.spec);
  return made;
};
const check = (content: unknown, id: ArchitectureCheck['id']) => architectureChecks(readArchitecture(content)).find((one) => one.id === id)!;
const says = (content: unknown, id: ArchitectureCheck['id']) => check(content, id).problems.map((problem) => problem.says);
const codes = (content: unknown) => architectureFindings(content).map((finding) => finding.code);

describe('readArchitecture: one graph, four views', () => {
  it('reads places, parts, connections and threats from nodes and edges', () => {
    const map = readArchitecture(shop());
    expect(map.places.map((one) => [one.id, one.name, one.hint, one.within])).toEqual([['z-data', 'Database', null, 'z-machine'], ['z-machine', 'The machine', 'One rented server', null]]);
    expect(map.parts.map((one) => [one.id, one.is, one.place])).toEqual([['p-api', 'part', 'z-machine'], ['p-nginx', 'door', 'z-machine'], ['p-orders', 'store', 'z-data'], ['p-screens', 'person', 'internet']]);
    expect(map.parts[0]).toMatchObject({
      name: 'Shop API', does: 'Takes orders', network: { listens: 'Port 8080', open: 'inside' }, security: { letsIn: 'A signed-in person', holds: 'Nothing' },
      infrastructure: { runs: 'The machine', ships: 'The build', back: 'The previous build', change: 'new' }, extra: [],
    });
    /* A port is often written as a number. */
    expect(map.connections[0]).toMatchObject({ n: 1, from: 'p-screens', to: 'p-nginx', flows: 'A person orders', network: { how: 'HTTPS', port: '443' }, security: { who: 'A signed-in person', guard: 'person' } });
    expect(map.connections.map((one) => one.crosses)).toEqual(['wall', 'inside', 'inside']);
    /* Whoever calls the door from inside calls the public address: it goes out, and comes in there like anybody else. */
    const { nodes, edges } = shop();
    const called = (...more: Json[]) => readArchitecture({ nodes, edges: [...edges, ...more] }).connections.slice(3).map((one) => one.crosses);
    expect(called({ n: 4, src: 'p-api', dst: 'p-nginx' }, { n: 5, src: 'p-orders', dst: 'p-nginx' })).toEqual(['wall', 'wall']);
    /* The door of a place that is in another one does not lead outside. */
    const inner = nodes.map((node) => (node.id === 'p-nginx' ? { ...node, spec: { ...node.spec, in: 'z-data' } } : node));
    expect(readArchitecture({ nodes: inner, edges: [{ n: 1, src: 'p-api', dst: 'p-nginx' }] }).connections[0]!.crosses).toBe('inside');
    expect(map.threats).toEqual([{ id: 'r-1', name: 'Someone reads another person’s orders', answer: 'The API checks the owner on every read', connections: [2, 3], extra: [] }]);
    expect(ARCHITECTURE_VIEWS.map((view) => map.written[view.id])).toEqual([true, true, true, true]);
  });

  it('says nothing about what nobody wrote', () => {
    const map = readArchitecture({ nodes: [part('p-api', 'Shop API', 'internet'), part('p-log', 'Log', 'internet')], edges: [{ src: 'p-api', dst: 'p-log' }] });
    expect(map.parts[0]).toMatchObject({ is: 'part', does: null, network: { listens: null, open: null }, security: { letsIn: null, holds: null }, infrastructure: { runs: null, ships: null, back: null, change: null } });
    expect(map.connections[0]).toMatchObject({ flows: null, network: { how: null, port: null }, security: { who: null, guard: null } });
    expect(map.written).toEqual({ system: true, network: false, security: false, infrastructure: false });
    expect(readArchitecture({}).written.system).toBe(false);
  });

  it('is the same map whatever order the lists are in: an approval does not keep it', () => {
    const { nodes, edges } = shop();
    const turned = { nodes: [...nodes].reverse(), edges: [edges[1], edges[2], edges[0]] };
    expect(readArchitecture(turned)).toEqual(readArchitecture({ nodes, edges }));
    expect(architectureChecks(readArchitecture(turned))).toEqual(architectureChecks(readArchitecture({ nodes, edges })));
    /* Also where tm8 has to choose the numbers itself. */
    const unnumbered = edges.map(({ n: _n, ...edge }) => edge);
    expect(readArchitecture({ nodes, edges: [...unnumbered].reverse() }).connections).toEqual(readArchitecture({ nodes, edges: unnumbered }).connections);
  });

  it('reads the layout, the linked things and the other members of the row as what they are: not part of the map', () => {
    const plain = readArchitecture(shop());
    const { nodes, edges } = shop();
    const linked = nodes.map((node) => ({ ...node, ref: '01a29f47-6171-730d-9c71-dce18a076171' }));
    expect(readArchitecture({ nodes: linked, edges, layout: { 'p-api': { x: 9, y: 9 } } })).toEqual(plain);
  });

  it('is the same map when the links of two nodes are exchanged, also where the nodes have no id: an approval would not see it', () => {
    const [api, store] = ['01a29f47-6171-730d-9c71-dce18a076171', '01a29f47-6171-730d-9c71-dce18a076172'];
    const drawn = (first: string, second: string) => readArchitecture({
      nodes: [{ ref: first, ...part('', 'API', 'internet', { is: 'door' }), id: undefined }, { ref: second, ...part('', 'Card numbers', 'internet', { is: 'store' }), id: undefined }, part('p-web', 'Browser', 'internet')],
      edges: [{ n: 1, src: 'p-web', dst: api, note: 'Orders' }],
    });
    expect(drawn(store, api)).toEqual(drawn(api, store));
  });

  it('never throws: whatever the row holds is read as far as it can be', () => {
    for (const odd of [null, 7, 'x', {}, { nodes: 'x', edges: 7 }, { nodes: [null, 3, 'a', { spec: 7 }, { spec: { kind: 'part', network: 'HTTPS', in: 4 } }], edges: [null, 3, { src: 1 }, { src: 'a', dst: 'b', n: 'x' }] }]) {
      expect(() => architectureFindings(odd)).not.toThrow();
    }
  });
});

describe('what is written and cannot be drawn is said, not dropped', () => {
  it('names a node that is no place, part or threat, a second node with the same id, and a connection to nothing', () => {
    const content = shop();
    (content.nodes as unknown[]).push({ id: 't-build', spec: { kind: 'task', title: 'Build it' } }, part('p-api', 'Another API', 'internet'), { id: 'loose', ref: '01a29f47-6171-730d-9c71-dce18a076171' });
    (content.edges as unknown[]).push({ n: 4, src: 'p-api', dst: 'p-cache' }, { n: 5, src: 'p-api', dst: 'z-data' }, { n: 6, src: 'p-api' });
    const map = readArchitecture(content);
    expect(map.parts.map((one) => one.name)).toEqual(['Shop API', 'nginx', 'Orders', 'Screens']);
    expect(map.connections.map((one) => one.n)).toEqual([1, 2, 3]);
    expect(says(content, 'drawn')).toEqual([
      '“loose” does not say what it is: place, part or threat.',
      '“Another API” has the id p-api, which another node has already.',
      '“Build it” is written as “task”: the map draws places, parts and threats.',
      'Connection 4 goes from “Shop API” to p-cache, which is not on the map.',
      'Connection 5 goes from “Shop API” to “Database”, which is a place: name a part in it.',
      'Connection 6 starts at “Shop API” and does not say where it goes.',
    ]);
    expect(codes(content).filter((code) => code === 'map_drawn')).toHaveLength(6);
  });

  it('a Mermaid source left on the row is one of them', () => {
    expect(says({ ...shop(), source: 'flowchart LR' }, 'drawn')).toEqual(['A Mermaid source is written here too. The map does not draw it.']);
    expect(says({ ...shop(), source: null }, 'drawn')).toEqual([]);
  });

  it('keeps every member it does not know beside its part or connection', () => {
    const content = withNode('p-api', (spec) => { spec.cost = { month: 40 }; spec.network = { ...(spec.network as Json), protocol: 'HTTP/2' }; spec.security = 'strict'; });
    (content.edges[0] as Json).type = 'calls';
    const map = readArchitecture(content);
    expect(map.parts[0]!.extra).toEqual([{ name: 'cost', value: '{"month":40}' }, { name: 'network.protocol', value: 'HTTP/2' }, { name: 'security', value: 'strict' }]);
    expect(map.connections[0]!.extra).toEqual([{ name: 'type', value: 'calls' }]);
    expect(architectureFindings(content).filter((finding) => finding.code === 'map_extra').map((finding) => [finding.severity, finding.nodes])).toEqual([['info', ['p-api']], ['info', []]]);
  });

  it('says on the check what is written beside the drawing, and which numbers it had to give: nobody should have to look for it', () => {
    const content = withNode('p-api', (spec) => { spec.warning = 'No sign-in yet'; spec.network = { ...(spec.network as Json), password: 'none' }; });
    (content.nodes[1]!.spec as Json).region = 'Bangalore';
    (content.nodes.at(-1)!.spec as Json).seen = 'Twice';
    (content.nodes as unknown[]).push(place('internet', 'Internet', { owner: 'Nobody' }));
    (content.edges as Json[])[1]!.cost = 40;
    (content.edges as Json[])[2]!.n = 1;
    expect(says(content, 'drawn')).toEqual([
      '“Screens” to “nginx” has the number 1, which another connection has: the map numbers it 3.',
      '“Internet” also says owner: Nobody.',
      '“Database” also says region: Bangalore.',
      '“Shop API” also says network.password: none and warning: No sign-in yet.',
      'Connection 2 also says cost: 40.',
      '“Someone reads another person’s orders” also says seen: Twice.',
    ]);
    expect(check(content, 'drawn').problems.map((problem) => [problem.parts, problem.connections])).toEqual([[[], [3]], [[], []], [[], []], [['p-api'], []], [[], [2]], [[], [2, 3]]]);
  });

  it('a word it does not know is not taken for another one', () => {
    const content = withNode('p-api', (spec) => { spec.is = 'database'; spec.network = { open: 'yes' }; spec.infrastructure = { change: 'none' }; });
    (content.edges[0] as Json).security = { guard: 'password' };
    const map = readArchitecture(content);
    expect(map.parts[0]).toMatchObject({ is: 'part', network: { open: null }, infrastructure: { change: null } });
    expect(says(content, 'drawn')).toEqual([
      '“Shop API” has `is: database`. The words for it are part, person, door, store or outside.',
      '“Shop API” has `network.open: yes`. The words for it are internet, inside or nothing.',
      '“Shop API” has `infrastructure.change: none`. The words for it are new, changed or there.',
      'Connection 1 has `security.guard: password`. The words for it are person, token, login, key, open or out.',
    ]);
  });
});

describe('places', () => {
  it('a part with no place, or an unknown one, is not put anywhere', () => {
    const content = shop();
    (content.nodes as unknown[]).push(part('p-mail', 'Mail', undefined), part('p-cache', 'Cache', 'z-cache'));
    expect(readArchitecture(content).parts.filter((one) => one.place === null).map((one) => one.id)).toEqual(['p-cache', 'p-mail']);
    expect(says(content, 'placed')).toEqual(['“Cache” stands in z-cache, which is not a place on the map.', '“Mail” does not say where it stands: write `in`.']);
    expect(says(shop(), 'placed')).toEqual([]);
  });

  it('places that stand in each other stand on their own', () => {
    const map = readArchitecture({ nodes: [place('a', 'A', { in: 'c' }), place('b', 'B', { in: 'a' }), place('c', 'C', { in: 'b' }), place('d', 'D', { in: 'nowhere' })], edges: [] });
    /* Broken at one of them, and always at the same one. */
    expect(map.places.map((one) => [one.id, one.within])).toEqual([['a', null], ['b', 'a'], ['c', 'b'], ['d', null]]);
    expect(architectureChecks(map).find((one) => one.id === 'placed')!.problems.map((problem) => problem.says)).toEqual([
      '“A” stands in “C”, which stands in it.', '“D” stands in nowhere, which is not a place on the map.']);
  });

  it('a place with the id internet names the ground', () => {
    expect(readArchitecture(shop()).ground).toEqual({ name: 'Internet', hint: 'Anyone can reach this side', extra: [] });
    const named = readArchitecture({ nodes: [place('internet', 'The outside world', { hint: 'Not ours', in: 'z' }), part('p', 'P', 'internet')], edges: [] });
    expect(named.ground).toEqual({ name: 'The outside world', hint: 'Not ours', extra: [{ name: 'in', value: 'z' }] });
    expect(named.places).toEqual([]);
  });
});

describe('the numbers of the connections', () => {
  it('are the ones that are written, and tm8 numbers the rest after them', () => {
    const edges = [{ n: 7, src: 'a', dst: 'b' }, { src: 'b', dst: 'a' }, { n: 7, src: 'b', dst: 'c' }, { n: 0, src: 'c', dst: 'a' }, { n: 2, src: 'a', dst: 'c' }];
    const content = { nodes: ['a', 'b', 'c'].map((id) => part(id, id.toUpperCase(), 'internet')), edges };
    expect(readArchitecture(content).connections.map((one) => [one.n, one.from, one.to])).toEqual([[2, 'a', 'c'], [7, 'a', 'b'], [8, 'b', 'a'], [9, 'b', 'c'], [10, 'c', 'a']]);
    expect(architectureFindings(content).filter((finding) => finding.code === 'map_number').map((finding) => finding.message)).toEqual([
      '“B” to “A” has no number (`n`): the map numbers it 8.', '“B” to “C” has the number 7, which another connection has: the map numbers it 9.', '“C” to “A” has no number (`n`): the map numbers it 10.']);
  });
});

describe('architectureChecks: what tm8 can tell from the map alone', () => {
  it('all pass on a map that is whole', () => {
    const checks = architectureChecks(readArchitecture(shop()));
    expect(checks.filter((one) => one.problems.length > 0)).toEqual([]);
    expect(checks.every((one) => one.ready)).toBe(true);
    expect(architectureFindings(shop())).toEqual([]);
    /* Every view is checked for something. */
    expect(new Set(checks.map((one) => one.view)).size).toBe(4);
  });

  it('only a door is open to the internet', () => {
    expect(check(shop(), 'doors')).toMatchObject({ text: 'Only “nginx” is open to the internet', parts: ['p-nginx'] });
    const open = withNode('p-orders', (spec) => { spec.network = { listens: 'Port 5432', open: 'internet' }; });
    expect(check(open, 'doors').text).toBe('Only a door is open to the internet');
    expect(says(open, 'doors')).toEqual(['“Orders” is open to the internet and is not a door.']);
    expect(says(open, 'stores')).toEqual(['“Orders” is open to the internet.']);
    const shut = withNode('p-nginx', (spec) => { spec.network = { open: 'nothing' }; });
    expect(check(shut, 'doors').text).toBe('Nothing of ours is open to the internet');
    /* What someone else opens is theirs. */
    expect(says(withNode('p-api', (spec) => { spec.is = 'outside'; spec.network = { open: 'internet' }; }), 'doors')).toEqual([]);
  });

  it('nobody reaches a store from the internet, and what comes in comes through a door that says so', () => {
    const content = shop();
    (content.edges as unknown[]).push({ n: 4, src: 'p-screens', dst: 'p-orders' }, { n: 5, src: 'p-screens', dst: 'p-api' });
    expect(says(content, 'stores')).toEqual(['Connection 4 goes from “Screens” straight to “Orders”.']);
    expect(says(content, 'entry')).toEqual(['Connection 5 comes from the internet to “Shop API”, which is not a door.']);
    const silent = withNode('p-nginx', (spec) => { spec.network = { listens: 'Port 443' }; });
    expect(says(silent, 'entry')).toEqual(['Connection 1 comes from the internet to “nginx”, which does not say that it is open to the internet.']);
    /* A map with no store has nothing to say about one. */
    expect(check({ nodes: [part('a', 'A', 'internet', { network: { open: 'nothing' } })], edges: [] }, 'stores')).toBeUndefined();
  });

  it('what a part does not say is not known: it is never taken for closed', () => {
    const silent = withNode('p-orders', (spec) => { spec.network = { listens: '0.0.0.0:5432' }; });
    expect(says(silent, 'doors')).toEqual(['“Orders” does not say what it is open to.']);
    expect(check(silent, 'doors').text).toBe('Only a door is open to the internet');
    expect(says(silent, 'stores')).toEqual(['“Orders” does not say what it is open to.']);
    /* What someone else opens is theirs to say. */
    expect(says(withNode('p-api', (spec) => { spec.is = 'outside'; delete spec.network; }), 'doors')).toEqual([]);

    /* Nor is it known where a caller comes from that does not say where it stands. */
    const content = shop();
    (content.nodes as unknown[]).push(part('p-partner', 'Partner', undefined, { is: 'outside' }));
    (content.edges as unknown[]).push({ n: 4, src: 'p-partner', dst: 'p-orders' }, { n: 5, src: 'p-partner', dst: 'p-api' }, { n: 6, src: 'p-partner', dst: 'p-nginx' });
    expect(says(content, 'stores')).toEqual(['Connection 4 goes from “Partner” straight to “Orders”, and nobody said where “Partner” stands.']);
    expect(says(content, 'entry')).toEqual(['Connection 5 comes from “Partner” to “Shop API”, which is not a door, and nobody said where “Partner” stands.']);
  });

  it('a caller in a place of its own comes from outside, like anybody on the internet', () => {
    const content = shop();
    (content.nodes as unknown[]).push(place('z-laptop', 'The laptop'), place('z-room', 'Its browser', { in: 'z-laptop' }), part('p-admin', 'Back office', 'z-room', { is: 'person', network: { open: 'nothing' } }));
    (content.edges as unknown[]).push({ n: 4, src: 'p-admin', dst: 'p-orders' }, { n: 5, src: 'p-admin', dst: 'p-api' }, { n: 6, src: 'p-admin', dst: 'p-nginx' }, { n: 7, src: 'p-api', dst: 'p-admin' });
    expect(says(content, 'stores')).toEqual(['Connection 4 goes from “Back office” straight to “Orders”.']);
    expect(says(content, 'entry')).toEqual([
      'Connection 5 comes from “The laptop” to “Shop API”, which is not a door.', 'Connection 7 comes from “The machine” to “Back office”, which is not a door.']);
  });

  it('a store of ours that stands on the internet is a problem, whatever it says about itself', () => {
    for (const network of [{ open: 'inside' }, { open: 'nothing' }, {}]) {
      const content = withNode('p-orders', (spec) => { spec.in = 'internet'; spec.network = network; });
      expect(says(content, 'stores')).toEqual(['“Orders” stands on the internet.']);
    }
    expect(says(withNode('p-orders', (spec) => { spec.in = 'internet'; spec.is = 'outside'; }), 'doors')).toEqual([]);
  });

  it('every part and connection says what each written view asks', () => {
    const content = shop();
    (content.nodes as unknown[]).push(part('p-mail', 'Mail', 'internet', { is: 'outside' }), part('p-job', 'Night job', 'z-machine', { infrastructure: { runs: 'The machine' } }));
    (content.edges as unknown[]).push({ n: 4, src: 'p-job', dst: 'p-mail' });
    expect(says(content, 'said')).toEqual(['“Night job” and “Mail” do not say what they do.', 'Connection 4 does not say what flows.']);
    expect(says(content, 'joined')).toEqual(['Connection 4 does not say how it connects.']);
    expect(says(content, 'guarded')).toEqual(['Connection 4 does not say who may use it.']);
    /* Where someone else runs their service is not asked, and what is there already needs no way back. */
    expect(says(content, 'runs')).toEqual(['“Night job” does not say how to go back.']);
    expect(check(content, 'guarded').problems[0]).toMatchObject({ parts: [], connections: [4] });
  });

  it('a threat has an answer and a connection it is about', () => {
    const content = shop();
    (content.nodes as unknown[]).push(threat('r-2', 'The login leaks', { connections: [3, 12] }), threat('r-3', 'The server is full', { answer: 'Old orders move out' }));
    expect(says(content, 'answered')).toEqual(['“The login leaks” names connection 12, which is not on the map.', '“The server is full” names no connection.', '“The login leaks” has no answer.']);
    expect(readArchitecture(content).threats[1]!.connections).toEqual([3]);
    expect(check({ nodes: [part('a', 'A', 'internet', { security: { holds: 'x' } })], edges: [] }, 'answered')).toBeUndefined();
  });

  it('does not judge a view nobody has written', () => {
    const { nodes, edges } = shop();
    const bare = {
      nodes: nodes.filter((node) => node.spec.kind !== 'threat').map(({ id, spec }) => { const { network: _n, security: _s, infrastructure: _i, ...rest } = spec as Json; return { id, spec: rest }; }),
      edges: edges.map(({ network: _n, security: _s, ...edge }) => edge),
    };
    const checks = architectureChecks(readArchitecture(bare));
    expect([...new Set(checks.filter((one) => one.ready).map((one) => one.view))]).toEqual(['system']);
    /* The agent is told how to write it. The person sees that nobody did. */
    const told = architectureFindings(bare);
    expect(told.map((finding) => [finding.code, finding.severity])).toEqual([['map_view', 'info'], ['map_view', 'info'], ['map_view', 'info']]);
    expect(told[0]!.message).toBe('The Network view is not written. It is `network: {listens, open}` on a part and `network: {how, port}` on a connection.');
  });
});

describe('architectureFindings: what an agent reads back after each patch', () => {
  it('puts errors first, then warnings, then notes, and points at nodes and edges by their keys', () => {
    const content = withNode('p-api', (spec) => { spec.owner = 'Ada'; delete spec.hint; });
    (content.edges as unknown[]).push({ n: 4, src: 'p-api', dst: 'nowhere' });
    const found = architectureFindings(content);
    expect(found.map((finding) => [finding.code, finding.severity])).toEqual([['map_drawn', 'error'], ['map_said', 'warning'], ['map_extra', 'info']]);
    expect(found[0]!.edges).toEqual(['p-api:nowhere:']);
    expect(found[1]!.nodes).toEqual(['p-api']);
  });

  it('knows its views by the names the graph uses', () => {
    expect(ARCHITECTURE_VIEWS.map((view): ArchitectureViewId => view.id)).toEqual(['system', 'network', 'security', 'infrastructure']);
  });
});
