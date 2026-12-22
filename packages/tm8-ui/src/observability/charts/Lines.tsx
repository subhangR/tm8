/**
 * LINES and STACKED AREAS over time.
 *
 * `Lines`: one or more values that share a scale, each its own line. A series with `fill` gets a light area under it.
 * `Areas`: parts of a whole stacked on each other, so the top edge is the total.
 *
 * Both are read by moving along the time axis: the pointer, a finger or the arrow keys pick one moment, and the
 * tooltip lists every series at that moment. A value that was not recorded breaks the drawing and the hole is hatched.
 * It is never drawn at zero, and never bridged: a line across a hole says the values in it were known.
 */
import type { ReactNode } from 'react';
import {
  Chart, HatchDefs, NOT_RECORDED, crisp, cx, hue, niceScale, num, thin, useHatchId,
  type ChartMark, type Drawn, type Hue, type How, type Measure, type NumberTable, type TipRow,
} from './core';

export interface LineSeries {
  name: string;
  hue: Hue;
  /** One for each moment in `at`. `null`: not recorded. */
  values: readonly (number | null)[];
  /** `Lines` only: a light area between the line and the baseline. */
  fill?: boolean;
}

export interface LinesProps {
  label: string;
  series: readonly LineSeries[];
  /** Where each sample sits on the time axis, in order, in the unit of `domain`. */
  at: readonly number[];
  /** The two ends of the time axis. */
  domain: readonly [number, number];
  /** Labels on the time axis, placed where they truly fall. */
  ticks: readonly { at: number; label: string }[];
  /** Names one moment for the tooltip and the table: "14:30", "15 Dec". */
  when: (at: number) => string;
  /** Written after each value: "%", "M", " ms". */
  unit?: string;
  /** Writes a value on the scale, when the unit alone is not enough: 1000 as "1M". */
  tick?: (value: number) => string;
  /** The top of the scale. Default: a round number above the largest value. */
  max?: number;
  /** A level worth knowing, drawn as a dashed line with its name. */
  threshold?: { value: number; label: string };
  height?: number;
  /** Heading of the first column of the table behind the chart. */
  what?: string;
}

export interface AreasProps extends Omit<LinesProps, 'max' | 'threshold'> {
  /** Add a total to the tooltip and the table. Leave it out when the parts must not be added up. Default: yes. */
  total?: boolean;
}

const known = (v: number | null | undefined): v is number => v !== null && v !== undefined;
const words = (p: LinesProps, v: number | null | undefined): string => (known(v) ? num(v) + (p.unit ?? '') : NOT_RECORDED);

/** Stretches of samples in a row for which `yes` holds. */
function stretches(n: number, yes: (i: number) => boolean): [from: number, to: number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!yes(i)) continue;
    const last = out[out.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

/* -------------------------------------------------------------------- frame */

interface Frame { left: number; right: number; top: number; base: number; ticks: number[]; x: (i: number) => number; y: (v: number) => number; xOf: (at: number) => number }

/** A short unit such as "%" is written on the scale. A word such as " ms" is left to the tooltip. */
function scaleText(p: LinesProps, v: number): string {
  if (p.tick) return p.tick(v);
  const unit = p.unit ?? '';
  return v === 0 || unit.startsWith(' ') ? num(v) : num(v) + unit;
}

function frame(p: LinesProps, max: number, width: number, height: number, m: Measure): Frame {
  const scale = niceScale(max);
  const left = Math.ceil(Math.max(...scale.ticks.map((t) => m(scaleText(p, t), 'tick')))) + 8;
  const right = width - 8;
  const top = 12;
  const base = height - 24;
  const [from, to] = p.domain;
  const xOf = (at: number) => left + ((right - left) * (at - from)) / (to - from || 1);
  return { left, right, top, base, ticks: scale.ticks, xOf, x: (i) => xOf(p.at[i]!), y: (v) => top + (base - top) * (1 - v / scale.top) };
}

function axes(p: LinesProps, f: Frame, m: Measure): ReactNode {
  // A time label is centred on its moment, unless that would push it past an edge. One that would touch its neighbour
  // is left out, but never the first or the last: an axis keeps its ends.
  const placed = p.ticks.map((t) => {
    const w = m(t.label, 'tick');
    return { ...t, w, line: f.xOf(t.at), x: Math.max(f.left, Math.min(f.xOf(t.at) - w / 2, f.right - w)) };
  });
  const keep = thin(placed, 10);
  return (
    <>
      {f.ticks.map((t) => (
        <g key={t}>
          <line className={t === 0 ? 'ob-axis' : 'ob-grid'} x1={f.left} x2={f.right} y1={crisp(f.y(t))} y2={crisp(f.y(t))} />
          <text className="ob-t" x={f.left - 8} y={f.y(t)} dy="0.35em" textAnchor="end">{scaleText(p, t)}</text>
        </g>
      ))}
      {placed.filter((_, i) => keep[i]).map((t) => (
        <g key={t.at}>
          <line className="ob-axis" x1={crisp(t.line) - 1} x2={crisp(t.line) - 1} y1={f.base} y2={f.base + 4} />
          <text className="ob-t" x={t.x} y={f.base + 17}>{t.label}</text>
        </g>
      ))}
    </>
  );
}

/** The holes: moments for which no series has a value, from the last known sample before each to the first after it. */
function holes(p: LinesProps, f: Frame, m: Measure, hatch: string): ReactNode {
  const n = p.at.length;
  return stretches(n, (i) => p.series.every((s) => !known(s.values[i]))).map(([a, b]) => {
    const x0 = a === 0 ? f.left : f.x(a - 1);
    const x1 = b === n - 1 ? f.right : f.x(b + 1);
    return (
      <g key={a}>
        <rect x={x0} y={f.top} width={x1 - x0} height={f.base - f.top} fill={`url(#${hatch})`} />
        {m(NOT_RECORDED, 'tick') + 12 < x1 - x0 && (
          <text className="ob-t ob-on-hatch" x={(x0 + x1) / 2} y={(f.top + f.base) / 2} dy="0.35em" textAnchor="middle">{NOT_RECORDED}</text>
        )}
      </g>
    );
  });
}

/** One hit area for each sample, from halfway to the one before to halfway to the one after. */
function columns(p: LinesProps, f: Frame, height: number): ReactNode {
  const n = p.at.length;
  return p.at.map((_, i) => {
    const x0 = i === 0 ? 0 : (f.x(i - 1) + f.x(i)) / 2;
    const x1 = i === n - 1 ? f.right + 8 : (f.x(i) + f.x(i + 1)) / 2;
    return <rect key={i} className="ob-hit" data-k={i} x={x0} y={0} width={Math.max(0, x1 - x0)} height={height} />;
  });
}

/** The moment being read: a line down the chart and a dot on each value. */
function cursor(p: LinesProps, f: Frame, i: number, how: How | null, dots: readonly (number | null)[]): ReactNode {
  return (
    <g>
      <line className={cx('ob-cursor', how === 'keys' && 'is-keys')} x1={crisp(f.x(i)) - 1} x2={crisp(f.x(i)) - 1} y1={f.top} y2={f.base} />
      {dots.map((v, j) => (v === null ? null : <circle key={j} className={cx('ob-dot', hue(p.series[j]!.hue))} cx={f.x(i)} cy={f.y(v)} r={4} />))}
    </g>
  );
}

const point = (x: number, y: number, first: boolean) => `${first ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;

function markAt(p: LinesProps, f: Frame, i: number, highest: number | null, rows: TipRow[]): ChartMark {
  const yTop = highest === null ? f.top : f.y(highest);
  return { key: String(i), x: f.x(i) - 1, y: yTop - 6, w: 2, h: f.base - yTop + 6, row: 0, col: i, ownRing: true, tip: { title: p.when(p.at[i]!), rows } };
}

/* -------------------------------------------------------------------- lines */

function drawLines(p: LinesProps, width: number, m: Measure, hatch: string): Drawn {
  const height = p.height ?? 232;
  const all = p.series.flatMap((s) => s.values.filter(known));
  const f = frame(p, p.max ?? Math.max(1, ...all, p.threshold?.value ?? 0), width, height, m);
  const marks = p.at.map((_, i) => {
    const here = p.series.map((s) => s.values[i]).filter(known);
    return markAt(p, f, i, here.length ? Math.max(...here) : null, p.series.map((s) => ({ hue: s.hue, label: s.name, value: words(p, s.values[i]) })));
  });
  return {
    height, marks,
    paint: (active, how) => (
      <>
        <HatchDefs id={hatch} />
        {axes(p, f, m)}
        {holes(p, f, m, hatch)}
        {p.series.map((s) => (
          <g key={s.name} className={hue(s.hue)}>
            {stretches(p.at.length, (i) => known(s.values[i])).map(([a, b]) => {
              if (a === b) return <circle key={a} className="ob-f" cx={f.x(a)} cy={f.y(s.values[a]!)} r={2.5} />;
              const d = Array.from({ length: b - a + 1 }, (_, k) => point(f.x(a + k), f.y(s.values[a + k]!), k === 0)).join('');
              return (
                <g key={a}>
                  {s.fill && <path className="ob-wash" d={`${d}L${f.x(b).toFixed(1)} ${f.base}L${f.x(a).toFixed(1)} ${f.base}Z`} />}
                  <path className="ob-line" d={d} />
                </g>
              );
            })}
          </g>
        ))}
        {p.threshold && (
          <g>
            <line className="ob-limit" x1={f.left} x2={f.right} y1={crisp(f.y(p.threshold.value))} y2={crisp(f.y(p.threshold.value))} />
            <text className="ob-v" x={f.right} y={f.y(p.threshold.value) - 7} textAnchor="end">{p.threshold.label}</text>
          </g>
        )}
        {active !== null && cursor(p, f, Number(active), how, p.series.map((s) => s.values[Number(active)] ?? null))}
        {columns(p, f, height)}
      </>
    ),
  };
}

export function Lines(p: LinesProps) {
  const hatch = useHatchId();
  const table: NumberTable = {
    caption: p.label,
    columns: [{ label: p.what ?? 'When' }, ...p.series.map((s) => ({ label: s.name, align: 'right' as const }))],
    rows: p.at.map((at, i) => [p.when(at), ...p.series.map((s) => words(p, s.values[i]))]),
  };
  return <Chart label={p.label} tables={[table]} reserve={p.height ?? 232} deps={[p.series, p.at, p.ticks, p.height]} draw={(w, m) => drawLines(p, w, m, hatch)} />;
}

/* -------------------------------------------------------------------- areas */

/** What the known parts add up to at one moment. `null` when none of them is known. */
const sumAt = (p: AreasProps, i: number): number | null => {
  const here = p.series.map((s) => s.values[i]).filter(known);
  return here.length ? here.reduce((sum, v) => sum + v, 0) : null;
};
/** A total that leaves an unknown part out says so. */
const totalWords = (p: AreasProps, i: number): string => words(p, sumAt(p, i)) + (sumAt(p, i) !== null && p.series.some((s) => !known(s.values[i])) ? ' known' : '');

function drawAreas(p: AreasProps, width: number, m: Measure, hatch: string): Drawn {
  const height = p.height ?? 244;
  const n = p.at.length;
  const f = frame(p, Math.max(1, ...p.at.map((_, i) => sumAt(p, i) ?? 0)), width, height, m);
  // The lower edge of each layer at each sample. An unknown part adds no height.
  const floors: number[][] = [];
  let floor = p.at.map(() => 0);
  for (const s of p.series) { floors.push(floor); floor = floor.map((v, i) => v + (s.values[i] ?? 0)); }

  const marks = p.at.map((_, i) => {
    // The tooltip lists the layers from the top down, as they are drawn.
    const rows: TipRow[] = [...p.series].reverse().map((s) => ({ hue: s.hue, label: s.name, value: words(p, s.values[i]) }));
    if (p.total !== false && sumAt(p, i) !== null) rows.push({ label: 'Total', value: totalWords(p, i), strong: true });
    return markAt(p, f, i, sumAt(p, i), rows);
  });

  return {
    height, marks,
    paint: (active, how) => {
      const on = active === null ? -1 : Number(active);
      return (
        <>
          <HatchDefs id={hatch} />
          {axes(p, f, m)}
          {holes(p, f, m, hatch)}
          {stretches(n, (i) => sumAt(p, i) !== null).map(([a, b]) => p.series.map((s, j) => {
            const lo = floors[j]!;
            // One day by itself has no width. It is drawn as a narrow column.
            const xs = a === b ? [f.x(a) - 3, f.x(a) + 3] : Array.from({ length: b - a + 1 }, (_, k) => f.x(a + k));
            const at = (k: number) => (a === b ? a : a + k);
            const up = xs.map((x, k) => point(x, f.y(lo[at(k)]! + (s.values[at(k)] ?? 0)), k === 0)).join('');
            const down = xs.map((x, k) => point(x, f.y(lo[at(k)]!), false)).reverse().join('');
            return <path key={`${a}-${s.name}`} className={cx('ob-layer', hue(s.hue))} d={`${up}${down}Z`} />;
          }))}
          {on >= 0 && cursor(p, f, on, how, p.series.map((s, j) => ((s.values[on] ?? 0) > 0 ? floors[j]![on]! + s.values[on]! : null)))}
          {columns(p, f, height)}
        </>
      );
    },
  };
}

export function Areas(p: AreasProps) {
  const hatch = useHatchId();
  const withTotal = p.total !== false;
  const table: NumberTable = {
    caption: p.label,
    columns: [
      { label: p.what ?? 'When' },
      ...p.series.map((s) => ({ label: s.name, align: 'right' as const })),
      ...(withTotal ? [{ label: 'Total', align: 'right' as const }] : []),
    ],
    rows: p.at.map((at, i) => [p.when(at), ...p.series.map((s) => words(p, s.values[i])), ...(withTotal ? [totalWords(p, i)] : [])]),
  };
  return <Chart label={p.label} tables={[table]} reserve={p.height ?? 244} deps={[p.series, p.at, p.ticks, p.total, p.height]} draw={(w, m) => drawAreas(p, w, m, hatch)} />;
}
