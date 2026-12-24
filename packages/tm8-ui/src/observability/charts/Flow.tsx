/**
 * FLOW: how the things in one set of groups end up in another, as bands whose width is the count.
 * Use it for one split followed into another, such as models into results. More than about eight groups a side is too many.
 * The arrow keys walk the groups on each side, and each group's tooltip lists every band that touches it.
 */
import { Chart, cx, fit, hue, num, type ChartMark, type Drawn, type Hue, type Measure, type NumberTable } from './core';

export interface FlowProps {
  label: string;
  from: readonly { name: string; hue: Hue }[];
  to: readonly { name: string; hue: Hue }[];
  /** From which group, to which group, how many. */
  links: readonly (readonly [from: number, to: number, value: number])[];
  /** What is counted: "sessions". */
  unit: string;
  /** Heading of the first column of the table behind the chart: what the groups on the left are. */
  fromHead?: string;
}

const HEIGHT = 320;
const NODE = 12;
const GAP = 10;
const PAD = 8;

/** Keep labels at least `min` apart, moving each as little as possible and none past the edges. */
function spread(wanted: readonly number[], min: number, lo: number, hi: number): number[] {
  const y = [...wanted];
  const last = y.length - 1;
  for (let i = 1; i <= last; i++) y[i] = Math.max(y[i]!, y[i - 1]! + min);
  if (last >= 0 && y[last]! > hi) y[last] = hi;
  for (let i = last - 1; i >= 0; i--) y[i] = Math.min(y[i]!, y[i + 1]! - min);
  if (last >= 0 && y[0]! < lo) {
    y[0] = lo;
    for (let i = 1; i <= last; i++) y[i] = Math.max(y[i]!, y[i - 1]! + min);
  }
  return y;
}

function draw(p: FlowProps, width: number, m: Measure): Drawn {
  const height = HEIGHT + PAD * 2;
  const sumFrom = p.from.map((_, i) => p.links.filter((l) => l[0] === i).reduce((s, l) => s + l[2], 0));
  const sumTo = p.to.map((_, j) => p.links.filter((l) => l[1] === j).reduce((s, l) => s + l[2], 0));
  const total = sumFrom.reduce((s, v) => s + v, 0) || 1;
  // A side takes the room its names need, up to a third of the box: the bands between them are the chart.
  const side = (nodes: readonly { name: string }[], sums: readonly number[]) => {
    const counts = sums.map((v) => m(num(v), 'value') + 5);
    const need = Math.max(0, ...nodes.map((nd, i) => m(nd.name, 'label') + counts[i]!));
    const room = Math.min(Math.ceil(need), Math.floor(width / 3));
    return { w: room + 9, names: nodes.map((nd, i) => fit(nd.name, room - counts[i]!, m)) };
  };
  const sideA = side(p.from, sumFrom);
  const sideB = side(p.to, sumTo);
  const x0 = sideA.w;
  const x1 = width - sideB.w - NODE;
  const k = Math.min((HEIGHT - GAP * (p.from.length - 1)) / total, (HEIGHT - GAP * (p.to.length - 1)) / total);
  const place = (sums: readonly number[]) => {
    let y = PAD + (HEIGHT - sums.reduce((s, v) => s + v, 0) * k - GAP * (sums.length - 1)) / 2;
    return sums.map((v) => { const at = { y, h: Math.max(2, v * k) }; y += v * k + GAP; return at; });
  };
  const a = place(sumFrom);
  const b = place(sumTo);
  const labelA = spread(a.map((nd) => nd.y + nd.h / 2), 15, PAD + 2, height - 6);
  const labelB = spread(b.map((nd) => nd.y + nd.h / 2), 15, PAD + 2, height - 6);
  const mid = (x0 + NODE + x1) / 2;
  const offA = a.map((nd) => nd.y);
  const offB = b.map((nd) => nd.y);
  const f = (v: number) => v.toFixed(1);
  const bands = p.links.map(([i, j, v], n) => {
    const t = Math.max(1.5, v * k);
    const ya = offA[i]! + (v * k - t) / 2;
    const yb = offB[j]! + (v * k - t) / 2;
    offA[i]! += v * k;
    offB[j]! += v * k;
    const there = `M${x0 + NODE} ${f(ya)}C${f(mid)} ${f(ya)} ${f(mid)} ${f(yb)} ${x1} ${f(yb)}`;
    const back = `V${f(yb + t)}C${f(mid)} ${f(yb + t)} ${f(mid)} ${f(ya + t)} ${x0 + NODE} ${f(ya + t)}Z`;
    return { n, i, j, v, t, d: there + back, y: (ya + yb) / 2 };
  });

  const total2 = (v: number) => ({ label: 'Total', value: `${num(v)} ${p.unit}`, strong: true });
  const marks: ChartMark[] = [
    ...p.from.map((nd, i): ChartMark => ({
      key: `a${i}`, x: 0, y: Math.min(a[i]!.y, labelA[i]! - 8), w: x0 + NODE, h: Math.max(a[i]!.h, 16), row: i, col: 0,
      tip: {
        title: nd.name,
        rows: [...p.links.filter((l) => l[0] === i).map((l) => ({ hue: p.to[l[1]]!.hue, label: p.to[l[1]]!.name, value: num(l[2]) })), total2(sumFrom[i]!)],
      },
    })),
    ...p.to.map((nd, j): ChartMark => ({
      key: `b${j}`, x: x1, y: Math.min(b[j]!.y, labelB[j]! - 8), w: width - x1, h: Math.max(b[j]!.h, 16), row: j, col: 1,
      tip: {
        title: nd.name,
        rows: [...p.links.filter((l) => l[1] === j).map((l) => ({ hue: p.from[l[0]]!.hue, label: p.from[l[0]]!.name, value: num(l[2]) })), total2(sumTo[j]!)],
      },
    })),
    ...bands.map((l): ChartMark => ({
      key: `l${l.n}`, x: mid - 2, y: l.y, w: 4, h: l.t, row: 0, col: 0, pointerOnly: true,
      tip: { title: `${p.from[l.i]!.name}, ${p.to[l.j]!.name.toLowerCase()}`, rows: [{ hue: p.to[l.j]!.hue, label: `${num(l.v)} ${p.unit}` }] },
    })),
  ];

  return {
    height, marks,
    paint: (active) => {
      const lit = (l: { n: number; i: number; j: number }) => active === `l${l.n}` || active === `a${l.i}` || active === `b${l.j}`;
      return (
        <>
          {bands.map((l) => (
            <path
              key={l.n} data-k={`l${l.n}`} d={l.d}
              className={cx('ob-band-flow', hue(p.to[l.j]!.hue), active !== null && (lit(l) ? 'is-on' : 'is-dim'))}
            />
          ))}
          {p.from.map((nd, i) => (
            <g key={i}>
              <rect className={cx('ob-f', hue(nd.hue))} x={x0} y={a[i]!.y} width={NODE} height={a[i]!.h} rx={2.5} />
              <text x={x0 - 8} y={labelA[i]} dy="0.35em" textAnchor="end">
                <tspan className="ob-l">{sideA.names[i]}</tspan><tspan className="ob-v" dx={5}>{num(sumFrom[i]!)}</tspan>
              </text>
              <rect className="ob-hit" data-k={`a${i}`} x={0} y={a[i]!.y - GAP / 2} width={x0 + NODE} height={a[i]!.h + GAP} />
            </g>
          ))}
          {p.to.map((nd, j) => {
            const centre = b[j]!.y + b[j]!.h / 2;
            const moved = Math.abs(labelB[j]! - centre) > 2.5;
            return (
              <g key={j}>
                <rect className={cx('ob-f', hue(nd.hue))} x={x1} y={b[j]!.y} width={NODE} height={b[j]!.h} rx={2.5} />
                {moved && <path className="ob-leader" d={`M${x1 + NODE + 1.5} ${f(centre)}L${x1 + NODE + 6} ${f(labelB[j]!)}`} />}
                <text x={x1 + NODE + 8} y={labelB[j]} dy="0.35em">
                  <tspan className="ob-l">{sideB.names[j]}</tspan><tspan className="ob-v" dx={5}>{num(sumTo[j]!)}</tspan>
                </text>
                <rect className="ob-hit" data-k={`b${j}`} x={x1} y={Math.min(b[j]!.y - GAP / 2, labelB[j]! - 7)} width={width - x1} height={Math.max(b[j]!.h + GAP, 14)} />
              </g>
            );
          })}
        </>
      );
    },
  };
}

export function Flow(p: FlowProps) {
  const table: NumberTable = {
    caption: p.label,
    columns: [{ label: p.fromHead ?? 'From' }, ...p.to.map((t) => ({ label: t.name, align: 'right' as const })), { label: 'Total', align: 'right' }],
    rows: p.from.map((from, i) => {
      const cells = p.to.map((_, j) => p.links.find((l) => l[0] === i && l[1] === j)?.[2] ?? 0);
      return [from.name, ...cells.map((v) => num(v)), num(cells.reduce((s, v) => s + v, 0))];
    }),
  };
  return <Chart label={p.label} tables={[table]} reserve={HEIGHT + PAD * 2} deps={[p.from, p.to, p.links, p.unit]} draw={(w, m) => draw(p, w, m)} />;
}
