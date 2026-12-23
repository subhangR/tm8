// @vitest-environment jsdom
/**
 * THE CHARTS' HARD CASES. The approved design drew ten tidy rows. A real Space hands these charts nothing at all, one
 * thing, a hole in the middle, and names of a hundred letters. What must hold in every one of them:
 *   - a value tm8 does not have is said, never drawn as 0 and never bridged,
 *   - one value is still a picture,
 *   - no word leaves the box of its chart.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { Areas, Bars, Donut, DotGrid, Flow, Gauge, HBars, HStack, Lines, StackedBars, Timeline, squareIs } from '.';
import { fit, niceScale } from './core';
import { chartWidth, textWidth, useChartLayout, wordsOutside } from './chart.testkit';

useChartLayout();
afterEach(cleanup);

const LONG = 'Rewrite the onboarding flow so that a new member of the Space sees what every agent is doing right now';
const cells = (container: HTMLElement): string[][] =>
  [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent ?? ''));
const drawn = (container: HTMLElement): string => container.querySelector('.ob-svg:not(.ob-ruler)')?.textContent ?? '';
const time = { domain: [0, 4] as const, ticks: [{ at: 0, label: 'Start' }, { at: 4, label: 'Now' }], when: (at: number) => `Hour ${at}` };

describe('nothing recorded', () => {
  it('a bar with no value is a hatch and words, not a short bar', () => {
    const { container } = render(<HBars label="Cost" rows={[
      { label: 'Ada', value: 12, hue: 'blue', text: '$12' },
      { label: 'Codex', value: null, hue: 'slate', text: '', missing: 'Not reported' },
    ]} />);
    expect(container.querySelectorAll('.ob-f')).toHaveLength(1);
    expect(container.querySelectorAll('.ob-void')).toHaveLength(1);
    expect(drawn(container)).toContain('Not reported');
    expect(cells(container)).toEqual([['Ada', '$12'], ['Codex', 'Not reported']]);
  });

  it('a column with no value is a cross and the reason, not a column of zero', () => {
    const { container } = render(<Bars label="Cost of each answer" what="Answer" captionHead="When" value="Cost" bars={[
      { label: '1', caption: '22 Dec 10:42', value: 8.17, hue: 'violet', text: '$8.17' },
      { label: '2', caption: '22 Dec 10:50', value: null, hue: 'red', text: '', missing: 'Failed' },
      { label: '3', caption: '22 Dec 10:58', value: null, hue: 'violet', text: '' },
    ]} />);
    expect(container.querySelectorAll('.ob-f')).toHaveLength(1);
    expect(container.querySelectorAll('.ob-cross')).toHaveLength(2);
    expect(cells(container)).toEqual([['1', '22 Dec 10:42', '$8.17'], ['2', '22 Dec 10:50', 'Failed'], ['3', '22 Dec 10:58', 'Not recorded']]);
  });

  it('a day with nothing recorded is hatched and says so, and a day of zero is a zero', () => {
    const { container } = render(<StackedBars label="Calls" categories={[{ label: '1' }, { label: '2' }, { label: '3' }]} series={[
      { name: 'Worked', hue: 'green', values: [null, 0, 4] },
      { name: 'Failed', hue: 'red', values: [null, 0, null] },
    ]} />);
    expect(cells(container)).toEqual([
      ['1', 'Not recorded', 'Not recorded', 'Not recorded'],
      ['2', '0', '0', '0'],
      ['3', '4', 'Not recorded', '4 known'],
    ]);
    // One hatch for the whole first day, one on top of the third, none on the second.
    expect(container.querySelectorAll('.ob-void')).toHaveLength(2);
  });

  it('a part that is not recorded keeps the total from pretending to be whole', () => {
    const { container } = render(<HStack label="Checks" keys={[{ id: 'a', name: 'Passing', hue: 'green' }, { id: 'b', name: 'Unknown', hue: 'red' }]} rows={[
      { label: 'tm8', values: { a: 5, b: null } },
    ]} />);
    expect(cells(container)).toEqual([['tm8', '5', 'Not recorded', '5 known']]);
    expect(drawn(container)).toContain('5 known');
  });

  it('a line breaks at a hole, says what the hole is, and never bridges it', () => {
    chartWidth(900);
    const { container } = render(<Lines label="CPU" {...time} at={[0, 1, 2, 3, 4]} unit="%" series={[{ name: 'CPU', hue: 'orange', fill: true, values: [10, 20, null, 30, 40] }]} />);
    expect(container.querySelectorAll('.ob-line')).toHaveLength(2);
    expect(drawn(container)).toContain('Not recorded');
    expect(cells(container)[2]).toEqual(['Hour 2', 'Not recorded']);
  });

  it('a line with no sample at all is one hatched box, not a flat line at zero', () => {
    const { container } = render(<Lines label="CPU" {...time} at={[0, 1, 2, 3, 4]} series={[{ name: 'CPU', hue: 'orange', values: [null, null, null, null, null] }]} />);
    expect(container.querySelector('.ob-line')).toBeNull();
    expect(drawn(container)).toContain('Not recorded');
  });

  it('stacked areas break at a day that was not recorded instead of falling to zero', () => {
    const { container } = render(<Areas label="Tokens" {...time} at={[0, 1, 2, 3, 4]} unit="M" series={[
      { name: 'Opus', hue: 'blue', values: [1, 2, null, 3, 4] },
      { name: 'GPT', hue: 'teal', values: [1, 1, null, 0, 1] },
    ]} />);
    // Two layers on each side of the hole.
    expect(container.querySelectorAll('.ob-layer')).toHaveLength(4);
    expect(cells(container)[2]).toEqual(['Hour 2', 'Not recorded', 'Not recorded']);
    expect(cells(container)[3]).toEqual(['Hour 3', '3M', '0M']);
  });

  it('a day one layer did not report is a hatched hole in that layer: it is not zero, and the others keep their place', () => {
    chartWidth(900);
    const series = (opus: (number | null)[]) => [
      { name: 'Opus', hue: 'blue' as const, values: opus, says: opus.map((v) => (v === null ? 'Not reported' : undefined)) }, { name: 'GPT', hue: 'teal' as const, values: [5, 5, 5, 5, 5] },
    ];
    const whole = render(<Areas label="Tokens" {...time} at={[0, 1, 2, 3, 4]} unit="M" series={series([20, 20, 20, 20, 20])} />).container;
    const { container } = render(<Areas label="Tokens" {...time} at={[0, 1, 2, 3, 4]} unit="M" series={series([20, 20, null, 20, 20])} />);
    // Opus in two pieces, GPT in one, and the hole between the pieces is hatched.
    expect(container.querySelectorAll('.ob-layer.ob-h-blue')).toHaveLength(2);
    expect(container.querySelectorAll('.ob-layer.ob-h-teal')).toHaveLength(1);
    expect(container.querySelectorAll('.ob-hole')).toHaveLength(1);
    expect(container.querySelector('.ob-layer.ob-h-teal')!.getAttribute('d')).toBe(whole.querySelector('.ob-layer.ob-h-teal')!.getAttribute('d'));
    expect(cells(container)[2]).toEqual(['Hour 2', 'Not reported', '5M']);
  });

  it('a gauge with no reading says so, to the eye and to a screen reader', () => {
    const { container, getByRole } = render(<Gauge part={null} big="" small="swap in use" hue="red" />);
    expect(getByRole('img', { name: 'swap in use: not recorded' })).toBeTruthy();
    expect(container.querySelector('.ob-gauge__value')).toBeNull();
    expect(container.textContent).toContain('Not recorded');
  });
});

describe('one value', () => {
  it('a ring with one part is a whole ring: an arc that ends where it starts would draw nothing', () => {
    const { container } = render(<Donut label="Ends" unit="sessions" big="5" small="finished" slices={[
      { name: 'Finished', value: 5, hue: 'green' }, { name: 'Crashed', value: 0, hue: 'orange' },
    ]} />);
    const paths = [...container.querySelectorAll('.ob-slice')];
    expect(paths).toHaveLength(1);
    // Two half circles outside and two inside.
    expect(paths[0]!.getAttribute('d')!.match(/A/g)).toHaveLength(4);
    // The part of zero is still in the numbers.
    expect(cells(container)).toEqual([['Finished', '5', '100%'], ['Crashed', '0', '0%'], ['Total', '5', '100%']]);
  });

  it('one sample is a dot, and one day of an area is a narrow column', () => {
    const one = { ...time, at: [2] };
    const line = render(<Lines label="CPU" {...one} series={[{ name: 'CPU', hue: 'orange', values: [50] }]} />);
    expect(line.container.querySelectorAll('circle.ob-f')).toHaveLength(1);
    const area = render(<Areas label="Tokens" {...one} series={[{ name: 'Opus', hue: 'blue', values: [5] }]} />);
    const d = area.container.querySelector('.ob-layer')!.getAttribute('d')!;
    const xs = [...d.matchAll(/[ML]([\d.]+) /g)].map((m) => Number(m[1]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(6);
  });

  it('one session and no restart is a timeline, and a session still going ends at now', () => {
    chartWidth(900);
    const { container } = render(<Timeline
      label="Sessions" lanes={[{ id: 'a', name: 'tm8' }]} markers={[]} domain={[0, 100]} ticks={[{ at: 0, label: '15 Dec', short: '15' }]}
      laneHead="Project" countHead="Sessions" tables={[]}
      spans={[{ key: 's1', lane: 'a', start: 50, end: null, hue: 'blue', tip: { title: 'Session' } }]}
    />);
    const bar = container.querySelector('.ob-span')!;
    expect(Number(bar.getAttribute('x')) + Number(bar.getAttribute('width'))).toBeCloseTo(899);
    expect(container.querySelector('.ob-restart')).toBeNull();
  });

  it('a timeline names its first day when there is room, and leaves the other names whole when there is not', () => {
    chartWidth(900);
    const days = (first: number) => {
      const { container } = render(<Timeline
        label="Sessions" lanes={[{ id: 'a', name: 'tm8' }]} markers={[]} spans={[]} tables={[]} domain={[0, 100]} laneHead="Project" countHead="Sessions"
        ticks={[{ at: 0, label: '15 Dec', short: '15' }, { at: first, label: '16 Dec', short: '16' }, { at: first + 20, label: '17 Dec', short: '17' }]}
      />);
      return [...container.querySelectorAll('.ob-svg:not(.ob-ruler) .ob-t')].map((t) => t.textContent).filter((t) => /Dec|^\d+$/.test(t!));
    };
    expect(days(20)).toEqual(['15 Dec', '16 Dec', '17 Dec']);
    expect(days(4)).toEqual(['16 Dec', '17 Dec']);
  });

  it('nothing at all still draws, with no number that is not a number', () => {
    const { container } = render(<>
      <StackedBars label="Calls" categories={[]} series={[{ name: 'Worked', hue: 'green', values: [] }]} />
      <HBars label="Cost" rows={[]} />
      <Bars label="Cost of each answer" what="Answer" captionHead="When" value="Cost" bars={[]} />
      <HStack label="Checks" keys={[]} rows={[]} />
      <Donut label="Ends" unit="sessions" big="0" small="finished" slices={[]} />
      <DotGrid label="Tasks" unit="tasks" groups={[]} />
      <Flow label="Models" unit="sessions" from={[]} to={[]} links={[]} />
      <Lines label="CPU" {...time} at={[]} series={[]} />
    </>);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });
});

describe('very long names', () => {
  it('cuts a name to its room and marks the cut', () => {
    const m = (t: string) => textWidth(t);
    expect(fit('Short', 100, m)).toBe('Short');
    const cut = fit(LONG, 140, m);
    expect(cut.endsWith('…')).toBe(true);
    expect(textWidth(cut)).toBeLessThanOrEqual(140);
    expect(fit(LONG, 3, m)).toBe('…');
  });

  it.each([280, 480, 960])('keeps every word inside a chart %ipx wide, and the whole name in its table', (box) => {
    chartWidth(box);
    const { container } = render(<>
      <HBars label="Context" rows={[{ label: LONG, value: 5, hue: 'blue', text: '615k' }, { label: 'b', value: 1, hue: 'blue', text: '1k' }]} />
      <HStack label="Work" keys={[{ id: 'a', name: 'Finished', hue: 'green' }]} rows={[{ label: LONG, values: { a: 5 } }]} />
      <Flow label="Models" unit="sessions" from={[{ name: LONG, hue: 'blue' }]} to={[{ name: LONG, hue: 'green' }]} links={[[0, 0, 12]]} />
      <Timeline
        label="Sessions" lanes={[{ id: 'a', name: LONG }]} domain={[0, 100]} ticks={[{ at: 0, label: '15 Dec', short: '15' }, { at: 98, label: '22 Dec', short: '22' }]}
        markers={[{ at: 60, count: 128, tip: { title: 'Restart' } }]} laneHead="Project" countHead="Sessions"
        spans={[{ key: 's1', lane: 'a', start: 5, end: 60, cutAt: 60, hue: 'red', tip: { title: LONG } }]}
        tables={[{ caption: 'Sessions', columns: [{ label: 'Session' }], rows: [[LONG]] }]}
      />
    </>);
    expect(wordsOutside(container, box)).toEqual([]);
    const tables = [...container.querySelectorAll('table')];
    expect(tables).toHaveLength(4);
    for (const table of tables) expect(table.textContent).toContain(LONG);
  });
});

describe('many things', () => {
  it('stands for several things with one square past a few hundred, and still shows the few', () => {
    expect(squareIs(410)).toBe(1);
    expect(squareIs(12_000)).toBe(20);
    const { container } = render(<DotGrid label="Tasks" unit="tasks" groups={[
      { name: 'Live agent', count: 2, hue: 'blue', strong: true }, { name: 'No live agent', count: 11_998, hue: 'violet' },
    ]} />);
    expect(container.querySelectorAll('.ob-f')).toHaveLength(1);
    expect(container.querySelectorAll('.ob-f-soft')).toHaveLength(600);
    expect(cells(container)).toEqual([['Live agent', '2'], ['No live agent', '11,998'], ['Total', '12,000']]);
  });

  it('writes the numbers of many columns only where they have room, and keeps every one in the table', () => {
    chartWidth(280);
    const bars = Array.from({ length: 24 }, (_, i) => ({ label: String(i + 1), caption: `22 Dec ${i}:00`, value: 1000 + i, hue: 'violet' as const, text: `$${1000 + i}.00` }));
    const { container } = render(<Bars label="Cost of each answer" what="Answer" captionHead="When" value="Cost" bars={bars} />);
    expect(wordsOutside(container, 280)).toEqual([]);
    const written = [...container.querySelectorAll<SVGTextElement>('.ob-svg:not(.ob-ruler) .ob-v')].map((t) => ({ x: Number(t.getAttribute('x')), w: textWidth(t.textContent) }));
    expect(written.length).toBeGreaterThan(1);
    for (let i = 1; i < written.length; i++) expect(written[i]!.x - written[i]!.w / 2).toBeGreaterThan(written[i - 1]!.x + written[i - 1]!.w / 2);
    expect(cells(container)).toHaveLength(24);
  });

  it('counts climb in whole steps', () => {
    expect(niceScale(3, 4, true).ticks).toEqual([0, 1, 2, 3]);
    expect(niceScale(0).ticks).toEqual([0, 1]);
  });
});

describe('reading a chart', () => {
  const open = vi.fn();
  const rows = [
    { label: 'Ada', value: 12, hue: 'blue' as const, text: '$12' },
    { label: 'Ben', value: 4, hue: 'teal' as const, text: '$4', go: { name: 'this session', open } },
  ];
  afterEach(() => open.mockClear());

  it('with the arrow keys: each value is said, Enter opens, Escape lets go', () => {
    const { container, getByRole } = render(<HBars label="Cost by teammate" rows={rows} />);
    const chart = getByRole('group', { name: 'Cost by teammate' });
    expect(chart.tabIndex).toBe(0);
    const said = () => container.querySelector('[aria-live]')!.textContent;
    fireEvent.keyDown(chart, { key: 'ArrowDown' });
    expect(said()).toBe('Ada. $12');
    fireEvent.keyDown(chart, { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    fireEvent.keyDown(chart, { key: 'ArrowDown' });
    expect(said()).toBe('Ben. $4. Press Enter to open this session');
    expect(container.querySelector('.ob-ring')).not.toBeNull();
    fireEvent.keyDown(chart, { key: 'Enter' });
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(chart, { key: 'Escape' });
    expect(said()).toBe('');
  });

  const finger = (on: Element) => fireEvent.pointerDown(on, { pointerType: 'touch', pressure: 0.5 });

  it('with a finger: the first touch reads the value, the second opens it', () => {
    const { container } = render(<HBars label="Cost by teammate" rows={rows} />);
    const [ada, ben] = [container.querySelector('[data-k="0"]')!, container.querySelector('[data-k="1"]')!];
    finger(ben); fireEvent.click(ben);
    expect(open).not.toHaveBeenCalled();
    const tip = document.querySelector<HTMLElement>('.ob-tip')!;
    expect(within(tip).getByText('Touch again to open this session')).toBeTruthy();
    // Another mark is a first touch again.
    finger(ada); fireEvent.click(ada);
    finger(ben); fireEvent.click(ben);
    expect(open).not.toHaveBeenCalled();
    finger(ben); fireEvent.click(ben);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('with a finger: opens when the touch ends, so the click that follows cannot press what came instead', () => {
    const { container } = render(<HBars label="Cost by teammate" rows={rows} />);
    const ben = container.querySelector('[data-k="1"]')!;
    finger(ben); fireEvent.click(ben);
    finger(ben);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(ben);
    expect(open).toHaveBeenCalledTimes(1);
    // A finger that lands to scroll the page ends without a click, and opens nothing.
    finger(ben); fireEvent.pointerCancel(ben, { pointerType: 'touch' });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('with a mouse: one click opens', () => {
    const { container } = render(<HBars label="Cost by teammate" rows={rows} />);
    const ben = container.querySelector('[data-k="1"]')!;
    fireEvent.pointerMove(ben, { pointerType: 'mouse' });
    fireEvent.pointerDown(ben, { pointerType: 'mouse' });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(ben);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a finger elsewhere puts the value away', () => {
    const { container } = render(<HBars label="Cost by teammate" rows={rows} />);
    fireEvent.pointerDown(container.querySelector('[data-k="0"]')!, { pointerType: 'touch' });
    expect(document.querySelector('.ob-tip')).not.toBeNull();
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(document.querySelector('.ob-tip')).toBeNull();
  });
});
