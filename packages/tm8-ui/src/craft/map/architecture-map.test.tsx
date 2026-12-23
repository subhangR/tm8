// @vitest-environment jsdom
/**
 * THE ARCHITECTURE MAP ON THE SCREEN: four views of one graph, what is written about a part in all of them, and what nobody
 * wrote. Where things stand is map-layout.test.ts; what is right and wrong with a map is the contract's architecture.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { ARCHITECTURE_VIEWS } from '@tm8/contract';
import { ArchitectureMap, type ArchitectureMapProps } from './ArchitectureMap';
import { DASHBOARD, TOOL } from './architecture.fixture';

afterEach(cleanup);

type Json = Record<string, any>;
const mount = (over: Partial<ArchitectureMapProps> = {}) => {
  const view = render(<ArchitectureMap content={DASHBOARD} {...over} />);
  const button = (name: RegExp) => view.getAllByRole('button', { name })[0]!;
  return {
    ...view, button,
    open: (name: string) => fireEvent.click(view.getByRole('tab', { name: new RegExp(`^${name}`) })),
    part: (name: string) => within(view.getByTestId('map-drawing')).getByRole('button', { name: new RegExp(`^${name}\\.`) }),
    facts: () => view.getByRole('complementary', { name: 'What is picked' }),
    section: (name: string) => view.getByRole('region', { name }),
  };
};
/** The dashboard with one node or connection changed. */
const changed = (change: (nodes: Json[], edges: Json[]) => void) => {
  const copy = structuredClone(DASHBOARD) as { nodes: Json[]; edges: Json[] };
  change(copy.nodes, copy.edges);
  return copy;
};

describe('the four views', () => {
  it('say different things about the same parts, which do not move', () => {
    const map = mount();
    expect(map.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['System', 'Network', 'Security', 'Infrastructure']);
    const at = () => map.part('Read API').querySelector('.cr-map-box')!.getAttribute('d');
    const stood = at();
    expect(map.getByText('What are the parts, and what flows between them?')).toBeTruthy();
    expect(map.part('Read API').getAttribute('aria-label')).toBe('Read API. The server, in The server machine. Answers the screens');
    for (const [view, says] of [['Network', 'Port 8080, inside the machine'], ['Security', 'Holds: Nothing'], ['Infrastructure', 'New. The build, at a quiet time']] as const) {
      map.open(view);
      expect(map.part('Read API').getAttribute('aria-label')).toContain(says);
      expect(at()).toBe(stood);
    }
  });

  it('list the parts as the drawing is read, and each place before what is in it: the graph keeps no order', () => {
    const map = mount({ content: changed((nodes) => { nodes.reverse(); }) });
    expect(within(map.section('Parts')).getAllByRole('button').map((row) => row.querySelector('.cr-map-row-name')!.firstChild!.textContent)).toEqual([
      'Dashboard screens', 'WhatsApp', 'nginx', 'Outside check', 'Agent sessions', 'Read API', 'Recorders', 'Totals job', 'Alerts', 'Telemetry tables']);
    expect([...map.section('The places').querySelectorAll('dt')].map((one) => one.textContent)).toEqual([
      'Internet', 'The server machine', 'The server, in The server machine', 'Database, in The server machine']);
  });

  it('show every word that is written, somewhere: a person approves all of it', () => {
    const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(texts)
      : value && typeof value === 'object' ? Object.entries(value).filter(([name]) => !['id', 'kind', 'in', 'is', 'open', 'change', 'guard', 'src', 'dst', 'graphType'].includes(name)).flatMap(([, inner]) => texts(inner)) : []);
    const content = changed((nodes, edges) => { nodes[3]!.spec.owner = 'Ada, until spring'; nodes[1]!.spec.region = 'Bangalore'; edges[4]!.network.retries = 'Three times'; });
    const map = mount({ content });
    let seen = '';
    for (const { name } of ARCHITECTURE_VIEWS) {
      map.open(name);
      seen += map.container.textContent;
    }
    /* What the map does not know is beside its part, its place and its connection. */
    fireEvent.click(map.part('Dashboard screens'));
    seen += map.container.textContent;
    fireEvent.click(map.button(/^Connection 5,/));
    seen += map.container.textContent;
    expect(texts(content).filter((text) => !seen.toLowerCase().includes(text.toLowerCase()))).toEqual([]);
  });

  it('a view that nobody wrote says so, and the chat can be asked for it', () => {
    const onAsk = vi.fn();
    const map = mount({ content: TOOL, onAsk });
    expect(map.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['System', 'Networknot written', 'Securitynot written', 'Infrastructurenot written']);
    map.open('Security');
    expect(map.getByTestId('map-empty').textContent).toContain('Nobody has written the Security view yet.');
    expect(map.queryByTestId('map-drawing')).toBeNull();
    fireEvent.click(map.getByRole('button', { name: 'Ask the chat for it' }));
    expect(onAsk).toHaveBeenCalledWith(expect.stringMatching(/^Write the Security view of this craft’s architecture map: who each part lets in/));
    cleanup();
    const empty = mount({ content: { nodes: [{ id: 't', spec: { kind: 'task', title: 'Build it' } }], edges: [] } });
    expect(empty.getByTestId('map-empty').textContent).toContain('Nothing is on this map yet.');
    expect(empty.getByTestId('map-empty').textContent).toContain('“Build it” is written as “task”');
    expect(empty.queryByRole('button', { name: 'Ask the chat for it' })).toBeNull();
    cleanup();
    const beside = mount({ content: { nodes: [{ id: 'internet', spec: { kind: 'place', title: 'Internet', owner: 'Nobody' } }], edges: [] } });
    expect(beside.getByTestId('map-empty').textContent).toContain('“Internet” also says owner: Nobody.');
  });

  it('sets a number of three digits smaller, so that it stays in its mark', () => {
    const map = mount({ content: changed((nodes, edges) => { edges[0]!.n = 118; }) });
    const numbers = [...map.getByTestId('map-drawing').querySelectorAll('.cr-map-n')].map((one) => [one.textContent, one.hasAttribute('data-long')]);
    expect(numbers.filter(([, long]) => long)).toEqual([['118', true]]);
    expect(numbers).toHaveLength(10);
  });

  it('what nobody wrote reads "Not written", never 0 and never a guess', () => {
    const map = mount({ content: changed((nodes, edges) => { delete nodes[8]!.spec.network; edges[0]!.network = {}; }) });
    map.open('Network');
    expect(map.part('Read API').getAttribute('aria-label')).toContain('Not written');
    /* A part that does not say what it is open to may be open to everybody: that is a problem, not a blank. */
    expect(within(map.section('Parts')).getByRole('button', { name: /^Problem: ?Read API/ }).textContent).toContain('Not writtenNot written');
    expect(within(map.section('Connections')).getAllByRole('button')[0]!.textContent).toContain('Not written');
    expect(map.section('What listens').textContent).toContain('1 of 10 parts do not say what they are open to.');
  });
});

describe('picking', () => {
  it('a part shows what is written about it in all four views, and its connections', () => {
    const map = mount();
    fireEvent.click(map.part('Outside check'));
    const facts = map.facts();
    for (const text of ['The server machine', 'Asks “are you up?” every 30 seconds', 'Nothing, it only calls', 'Its own database login: add results, nothing else', 'Remove the service', 'To nginx', 'To Telemetry tables']) expect(facts.textContent).toContain(text);
    /* The rest dims. What it is connected to does not. */
    expect(map.part('nginx').hasAttribute('data-dim')).toBe(false);
    expect(map.part('Totals job').hasAttribute('data-dim')).toBe(true);
    fireEvent.click(within(facts).getByRole('button', { name: /To nginx/ }));
    expect(map.facts().textContent).toContain('Outside check to nginx');
    expect(map.facts().textContent).toContain('No sign-in. It learns only up or down');
    fireEvent.click(within(map.facts()).getByRole('button', { name: 'Close and show the checks' }));
    expect(map.queryByRole('complementary', { name: 'What is picked' })).toBeNull();
  });

  it('works with the keyboard: along a line, Enter, and Escape', () => {
    const map = mount();
    const drawing = map.getByTestId('map-drawing');
    map.part('Dashboard screens').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement!.getAttribute('aria-label')).toContain('Connection 1,');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(map.part('nginx'));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(map.facts().textContent).toContain('nginx');
    expect(within(drawing).getAllByRole('button').filter((one) => one.getAttribute('tabindex') === '0')).toHaveLength(1);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(map.queryByRole('complementary', { name: 'What is picked' })).toBeNull();
  });

  it('a threat lights up the connections it is about, and is left with its view', () => {
    const map = mount();
    map.open('Security');
    fireEvent.click(within(map.section('Threats and answers')).getByRole('button', { name: /A member reads another/ }));
    expect(map.part('Read API').hasAttribute('data-dim')).toBe(false);
    expect(map.part('WhatsApp').hasAttribute('data-dim')).toBe(true);
    map.open('System');
    expect(map.part('WhatsApp').hasAttribute('data-dim')).toBe(false);
  });

  it('takes what was pressed in the chat: a part, or a threat with its view', () => {
    const onWanted = vi.fn();
    const map = mount({ wanted: 'p-api', onWanted });
    expect(map.facts().textContent).toContain('Read API');
    expect(onWanted).toHaveBeenCalledTimes(1);
    map.rerender(<ArchitectureMap content={DASHBOARD} wanted="r-2" onWanted={onWanted} />);
    expect(map.getByRole('tab', { name: 'Security' }).getAttribute('aria-selected')).toBe('true');
    expect(within(map.section('Threats and answers')).getByRole('button', { name: /An agent reports false state/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('goes away with the part, when a new version of the map has it no more', () => {
    const map = mount();
    fireEvent.click(map.part('Agent sessions'));
    map.rerender(<ArchitectureMap content={changed((nodes, edges) => { nodes.splice(nodes.findIndex((node) => node.id === 'p-agents'), 1); edges.splice(3, 1); })} />);
    expect(map.queryByRole('complementary', { name: 'What is picked' })).toBeNull();
    expect(map.part('Totals job').hasAttribute('data-dim')).toBe(false);
  });
});

describe('what tm8 checks', () => {
  it('shows what is wrong first, marks the part, and opens the view it belongs to', () => {
    const map = mount({ content: changed((nodes) => { nodes.find((node) => node.id === 'p-tables')!.spec.network.open = 'internet'; }) });
    const checks = map.section('What tm8 checks on this map');
    expect(checks.textContent).toContain('2 problems, 8 passed. It goes by what is written here, not by what runs.');
    const [first] = within(checks).getAllByRole('button');
    expect(first!.textContent).toContain('Only a door is open to the internet');
    expect(checks.textContent).toContain('“Telemetry tables” is open to the internet and is not a door.');
    expect(map.part('Telemetry tables').getAttribute('aria-label')).toContain('Problem');
    fireEvent.click(first!);
    expect(map.getByRole('tab', { name: 'Network' }).getAttribute('aria-selected')).toBe('true');
    expect(map.part('Read API').hasAttribute('data-dim')).toBe(true);
    fireEvent.click(map.part('Telemetry tables'));
    expect(map.facts().textContent).toContain('“Telemetry tables” is open to the internet and is not a door.');
  });

  it('says what is written beside the drawing, and which number it changed, with nothing picked: a person approves that too', () => {
    const map = mount({ content: changed((nodes, edges) => {
      nodes.find((node) => node.id === 'p-api')!.spec.warning = 'Everybody on the internet can read this';
      edges[0]!.password = 'none';
      edges.at(-1)!.n = 9;
    }) });
    const checks = map.section('What tm8 checks on this map').textContent;
    expect(checks).toContain('“Read API” also says warning: Everybody on the internet can read this.');
    expect(checks).toContain('Connection 1 also says password: none.');
    expect(checks).toMatch(/has the number 9, which another connection has: the map numbers it 10\./);
    expect(map.part('Read API').getAttribute('aria-label')).toContain('Problem');
  });

  it('stands before the long lists, also in a wide window: they are a stop for each part and each connection', () => {
    const before = (map: ReturnType<typeof mount>) => {
      const [checks, connections, parts] = ['What tm8 checks on this map', 'Connections', 'Parts'].map(map.section) as [HTMLElement, HTMLElement, HTMLElement];
      return [connections, parts].every((list) => (checks.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    };
    expect(before(mount())).toBe(true);
    cleanup();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 1200, width: 1200, top: 0, bottom: 900, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    const wide = mount();
    vi.restoreAllMocks();
    expect(wide.getByTestId('architecture-map').hasAttribute('data-wide')).toBe(true);
    expect(before(wide)).toBe(true);
    /* What is picked takes the place of the checks, and a screen reader is told where that is. */
    fireEvent.click(wide.part('Read API'));
    expect(wide.facts().compareDocumentPosition(wide.section('Connections')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wide.getByRole('status').textContent).toBe('Read API is picked. What is written about it follows the drawing.');
  });

  it('does not judge a view that nobody wrote', () => {
    const map = mount({ content: TOOL });
    expect(map.section('What tm8 checks on this map').textContent).toContain('3 passed.');
    expect(map.queryByText(/passed in the other views/)).toBeNull();
  });
});

describe('the pages beside it', () => {
  it('leads to staging, backup and cost where the craft has that page', () => {
    const onOpenInfrastructure = vi.fn();
    const map = mount({ view: 'infrastructure', onOpenInfrastructure });
    fireEvent.click(map.getByRole('button', { name: 'Open Infrastructure and cost' }));
    expect(onOpenInfrastructure).toHaveBeenCalled();
    cleanup();
    expect(mount({ view: 'infrastructure' }).queryByRole('button', { name: 'Open Infrastructure and cost' })).toBeNull();
  });

  it('opens on the view it is asked for, and says which one is on the screen', () => {
    const onView = vi.fn();
    const map = mount({ view: 'security', onView });
    expect(map.getByRole('tab', { name: 'Security' }).getAttribute('aria-selected')).toBe('true');
    map.open('Network');
    expect(onView).toHaveBeenCalledWith('network');
    map.rerender(<ArchitectureMap content={DASHBOARD} view="infrastructure" onView={onView} />);
    expect(map.getByRole('tab', { name: 'Infrastructure' }).getAttribute('aria-selected')).toBe('true');
  });
});
