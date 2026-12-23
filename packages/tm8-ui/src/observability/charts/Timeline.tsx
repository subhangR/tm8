/**
 * TIMELINE: every stretch of work as a bar, grouped in lanes, on one time axis, with the moments that cut across all of
 * them. Bars that overlap ran at the same time. A marker is a line through every lane with a count on top: here, a
 * server restart and the number of sessions it ended. Pointing at a marker lights up the bars it ended.
 *
 * Bars can be a few pixels long, so a pointer or a finger picks the nearest one. The arrow keys walk a lane in time
 * order and step between lanes. The markers are the first row.
 */
import {
  Chart, crisp, cx, fit, hue,
  type ChartMark, type Drawn, type Go, type Hue, type Measure, type NumberTable, type Tip,
} from './core';

export interface TimelineSpan {
  key: string;
  lane: string;
  start: number;
  /** `null`: still going at the end of the axis. */
  end: number | null;
  hue: Hue;
  tip: Tip;
  /** The marker that ended it, by its time. */
  cutAt?: number;
  go?: Go;
}

export interface TimelineProps {
  label: string;
  lanes: readonly { id: string; name: string }[];
  spans: readonly TimelineSpan[];
  /** `count` null: it is not known, and the badge is a question mark. */
  markers: readonly { at: number; count: number | null; tip: Tip; go?: Go }[];
  /** The first and the last moment on the axis. */
  domain: readonly [number, number];
  /** Lines down every lane with a label under them: the days. `short` is used on a narrow screen. */
  ticks: readonly { at: number; label: string; short: string }[];
  /** What the lanes are, and what the number beside each one counts: "Kind of work", "Sessions". */
  laneHead: string;
  countHead: string;
  /** The numbers behind it. */
  tables: readonly NumberTable[];
}

const BAR = 8;
const GAP = 2;
const badgeText = (count: number | null): string => (count === null ? '?' : String(count));

function draw(p: TimelineProps, width: number, m: Measure): Drawn {
  const wide = width >= 620;
  const [t0, t1] = p.domain;
  const inLane = new Map(p.lanes.map((lane) => [lane.id, p.spans.filter((s) => s.lane === lane.id).sort((a, b) => a.start - b.start)]));
  const counts = p.lanes.map((lane) => inLane.get(lane.id)!.length);
  // The names take the room they need, up to a quarter of the box: the bars are the chart.
  const nameW = Math.ceil(Math.min(width / 4, Math.max(m(p.laneHead, 'tick'), ...p.lanes.map((lane) => m(lane.name, 'strong')))));
  const countW = Math.ceil(Math.max(m(p.countHead, 'tick'), ...counts.map((c) => m(String(c), 'label'))));
  const gutter = wide ? nameW + 16 + countW + 14 : 0;
  const x = (t: number) => gutter + ((width - gutter - 1) * (Math.max(t0, Math.min(t, t1)) - t0)) / (t1 - t0 || 1);

  // Markers: a badge on top of each line, as wide as its count. Badges that would touch step down a level.
  const r = Math.ceil(Math.max(wide ? 9 : 8, ...p.markers.map((mk) => m(badgeText(mk.count), 'value') / 2 + 3)));
  const lastAt: number[] = [];
  const badges = p.markers.map((mk, i) => {
    const bx = x(mk.at);
    let level = lastAt.findIndex((prev) => bx - prev >= r * 2 + 3);
    if (level < 0) level = lastAt.push(bx) - 1;
    lastAt[level] = bx;
    return { ...mk, i, x: bx, level };
  });
  const cy = (level: number) => r + 1 + level * (r * 2 + 3);
  const head = (p.markers.length ? lastAt.length * (r * 2 + 3) : wide ? 12 : 0) + (wide ? 8 : 4);

  // Lanes: bars in a lane are packed into as few rows as their overlaps allow.
  let y = head;
  const bars: { s: TimelineSpan; x: number; y: number; w: number; lane: number; order: number }[] = [];
  const padTop = wide ? 9 : 26;
  const lanes = p.lanes.map((lane, li) => {
    const ends: number[] = [];
    const top = y;
    inLane.get(lane.id)!.forEach((s, order) => {
      const a = x(s.start);
      const b = Math.max(a + 3, x(s.end ?? t1));
      let row = ends.findIndex((e) => e <= a - 1);
      if (row < 0) row = ends.push(0) - 1;
      ends[row] = b;
      bars.push({ s, x: a, y: top + padTop + row * (BAR + GAP), w: b - a, lane: li, order });
    });
    const h = Math.max(wide ? 30 : 0, padTop + Math.max(1, ends.length) * (BAR + GAP) - GAP + 9);
    y += h;
    return { ...lane, top, h, count: counts[li]!, barsTop: top + padTop - 4 };
  });
  const bottom = y;
  const height = bottom + 24;
  // On a narrow screen each lane has its name on a line of its own. No line is drawn through a name: the lines that
  // cross every lane are broken at each name.
  const through = (at: number, from: number, to: number): string => {
    const xx = crisp(at) - 1;
    if (wide) return `M${xx} ${from}V${to}`;
    return (from < head ? `M${xx} ${from}V${head}` : '')
      + lanes.map((lane) => `M${xx} ${lane.barsTop}V${lane.top + lane.h}`).join('')
      + (to > bottom ? `M${xx} ${bottom}V${to}` : '');
  };

  // Day labels sit to the right of their line. The chart may begin in the middle of its first day: that name gives way
  // when it has no room. The last one may run out of room too: it then ends at the edge, or is left out.
  const room = (i: number): number => { const next = p.ticks[i + 1]; return next ? x(next.at) - x(p.ticks[i]!.at) : Infinity; };
  const useShort = p.ticks.some((t, i) => i > 0 && m(t.label, 'tick') + 10 > room(i));
  let edge = -Infinity;
  const days = p.ticks.map((t, i) => {
    const text = useShort ? t.short : t.label;
    const w = m(text, 'tick');
    const lx = Math.min(x(t.at) + 5, width - w);
    const show = lx >= edge + 6 && (i > 0 || w + 10 <= room(0));
    if (show) edge = lx + w;
    return { ...t, text, line: x(t.at), x: lx, show };
  });

  const marks: ChartMark[] = [
    ...badges.map((b): ChartMark => ({ key: `m${b.i}`, x: b.x - r, y: cy(b.level) - r, w: r * 2, h: r * 2, row: 0, col: b.i, tip: b.tip, go: b.go })),
    ...bars.map((b): ChartMark => ({ key: b.s.key, x: b.x, y: b.y, w: b.w, h: BAR, row: 1 + b.lane, col: b.order, tip: b.s.tip, go: b.s.go })),
  ];

  const hit = (px: number, py: number): string | null => {
    for (const b of badges) if (Math.hypot(px - b.x, py - cy(b.level)) <= r + 3) return `m${b.i}`;
    let best: string | null = null;
    let bestD = 7;
    for (const b of bars) {
      const dx = px < b.x ? b.x - px : px > b.x + b.w ? px - (b.x + b.w) : 0;
      const dy = py < b.y ? b.y - py : py > b.y + BAR ? py - (b.y + BAR) : 0;
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = b.s.key; }
    }
    if (best !== null && bestD < 1.5) return best;
    if (py > head - 4 && py < bottom) for (const b of badges) if (Math.abs(px - b.x) <= 3) return `m${b.i}`;
    return best;
  };

  return {
    height, marks, hit,
    paint: (active, how) => {
      const marker = badges.find((b) => active === `m${b.i}`);
      const state = (s: TimelineSpan): string | false => {
        if (active === null) return false;
        if (marker) return s.cutAt !== marker.at && 'is-dim';
        if (s.key !== active) return 'is-dim';
        return how === 'pointer' && 'is-on';
      };
      return (
        <>
          {wide && (
            <>
              <text className="ob-t" x={0} y={head - 8}>{p.laneHead}</text>
              <text className="ob-t" x={gutter - 14} y={head - 8} textAnchor="end">{p.countHead}</text>
            </>
          )}
          {lanes.map((lane) => (
            <g key={lane.id}>
              <line className="ob-grid" x1={0} x2={width} y1={crisp(lane.top) - 1} y2={crisp(lane.top) - 1} />
              {wide ? (
                <>
                  <text className="ob-l is-strong" x={0} y={lane.top + lane.h / 2} dy="0.35em">{fit(lane.name, nameW, m, 'strong')}</text>
                  <text className="ob-l is-quiet" x={gutter - 14} y={lane.top + lane.h / 2} dy="0.35em" textAnchor="end">{lane.count}</text>
                </>
              ) : (
                <text x={0} y={lane.top + 16}>
                  <tspan className="ob-l is-strong">{fit(lane.name, width - countW - 12, m, 'strong')}</tspan>
                  <tspan className="ob-l is-quiet" dx={6}>{lane.count}</tspan>
                </text>
              )}
            </g>
          ))}
          <line className="ob-axis" x1={0} x2={width} y1={crisp(bottom) - 1} y2={crisp(bottom) - 1} />
          {days.map((d) => (
            <g key={d.at}>
              <path className="ob-grid" d={through(d.line, head, bottom + 5)} />
              {d.show && <text className="ob-t" x={d.x} y={bottom + 17}>{d.text}</text>}
            </g>
          ))}
          {bars.map((b) => (
            <rect key={b.s.key} className={cx('ob-f ob-span', hue(b.s.hue), state(b.s))} x={b.x} y={b.y} width={b.w} height={BAR} rx={2.5} />
          ))}
          {badges.map((b) => (
            <g key={b.i} className={cx('ob-restart', marker?.i === b.i && 'is-on')}>
              <path d={through(b.x, cy(b.level) + r, bottom)} />
              <circle cx={b.x} cy={cy(b.level)} r={r} />
              <text x={b.x} y={cy(b.level)} dy="0.36em" textAnchor="middle">{badgeText(b.count)}</text>
            </g>
          ))}
        </>
      );
    },
  };
}

export function Timeline(p: TimelineProps) {
  return (
    <Chart
      label={p.label} tables={p.tables} reserve={320}
      deps={[p.lanes, p.spans, p.markers, p.domain, p.ticks]} draw={(w, m) => draw(p, w, m)}
    />
  );
}
