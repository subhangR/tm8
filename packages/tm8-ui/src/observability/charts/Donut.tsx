/**
 * RING: how one total divides into a few parts, with the number that matters in the middle.
 * Use it for two to seven parts of one whole. For more parts, or parts to compare closely, use bars.
 */
import { Chart, cx, hue, num, type ChartMark, type Drawn, type Go, type Hue, type NumberTable } from './core';

export interface DonutProps {
  label: string;
  /** A part of zero is in the table and not in the ring. */
  slices: readonly { name: string; value: number; hue: Hue; go?: Go }[];
  /** The number in the middle, and the words under it. */
  big: string;
  small: string;
  /** What is counted: "sessions", "tasks". */
  unit: string;
  /** Heading of the first column of the table behind the chart. */
  what?: string;
}

const TAU = Math.PI * 2;
const share = (part: number, whole: number): string => `${Math.round((part / whole) * 1000) / 10}%`;

function slice(cx0: number, cy0: number, outer: number, inner: number, a: number, b: number): string {
  const at = (t: number, r: number) => `${(cx0 + Math.cos(t) * r).toFixed(2)} ${(cy0 + Math.sin(t) * r).toFixed(2)}`;
  const wide = b - a > Math.PI ? 1 : 0;
  return `M${at(a, outer)}A${outer} ${outer} 0 ${wide} 1 ${at(b, outer)}L${at(b, inner)}A${inner} ${inner} 0 ${wide} 0 ${at(a, inner)}Z`;
}
/** The one part that is everything. An arc that ends where it starts draws nothing, so the ring is two halves. */
function ring(cx0: number, cy0: number, outer: number, inner: number): string {
  const circle = (r: number, sweep: 0 | 1) =>
    `M${cx0} ${cy0 - r}A${r} ${r} 0 1 ${sweep} ${cx0} ${cy0 + r}A${r} ${r} 0 1 ${sweep} ${cx0} ${cy0 - r}Z`;
  return circle(outer, 1) + circle(inner, 0);
}

function draw(p: DonutProps, width: number): Drawn {
  const size = Math.max(120, Math.min(width, 212));
  const outer = size / 2 - 5;
  const inner = outer * 0.64;
  const cx0 = width / 2;
  const cy0 = size / 2;
  const parts = p.slices.filter((s) => s.value > 0);
  const total = parts.reduce((sum, s) => sum + s.value, 0) || 1;
  let a = -Math.PI / 2;
  const arcs = parts.map((s) => {
    const b = a + (s.value / total) * TAU;
    const arc = { a, b, mid: (a + b) / 2 };
    a = b;
    return arc;
  });

  const marks: ChartMark[] = parts.map((s, i) => {
    const { mid } = arcs[i]!;
    const r = (outer + inner) / 2;
    return {
      key: String(i), x: cx0 + Math.cos(mid) * r - 8, y: cy0 + Math.sin(mid) * r - 8, w: 16, h: 16, row: 0, col: i, ownRing: true, go: s.go,
      tip: { title: s.name, rows: [{ hue: s.hue, label: `${num(s.value)} of ${num(total)} ${p.unit}`, value: share(s.value, total) }] },
    };
  });

  return {
    height: size, marks,
    paint: (active, how) => (
      <>
        {parts.map((s, i) => {
          const arc = arcs[i]!;
          const on = active === String(i);
          const edge = outer + (on ? 3 : 0);
          return (
            <path
              key={i} data-k={i}
              className={cx('ob-f ob-slice', hue(s.hue), active !== null && !on && 'is-dim', on && how === 'keys' && 'is-ringed')}
              d={parts.length === 1 ? ring(cx0, cy0, edge, inner) : slice(cx0, cy0, edge, inner, arc.a, arc.b)}
            />
          );
        })}
        <text className="ob-big" x={cx0} y={cy0 + 2} textAnchor="middle">{p.big}</text>
        <text className="ob-t" x={cx0} y={cy0 + 22} textAnchor="middle">{p.small}</text>
      </>
    ),
  };
}

export function Donut(p: DonutProps) {
  const total = p.slices.reduce((sum, s) => sum + s.value, 0);
  const table: NumberTable = {
    caption: p.label,
    columns: [
      { label: p.what ?? 'Part' },
      { label: p.unit.charAt(0).toUpperCase() + p.unit.slice(1), align: 'right' },
      { label: 'Share', align: 'right' },
    ],
    rows: [...p.slices.map((s) => [s.name, num(s.value), share(s.value, total || 1)]), ['Total', num(total), '100%']],
  };
  return <Chart label={p.label} tables={[table]} reserve={212} deps={[p.slices, p.big, p.small, p.unit]} draw={(w) => draw(p, w)} />;
}
