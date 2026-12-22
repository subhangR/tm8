/**
 * STACKED HORIZONTAL BARS: each row is split into the same named parts.
 * Use it when the rows are things and the parts are how each one divides: results by kind of work, checks by repository.
 * A part's number is written inside it only where it fits. Every number is in the tooltip and the table.
 */
import {
  Chart, HatchDefs, NOT_RECORDED, crisp, cx, fit, hue, num, useHatchId,
  type ChartMark, type Drawn, type Go, type Hue, type Measure, type NumberTable, type TipRow,
} from './core';

export interface HStackProps {
  label: string;
  /** `null` in `values`: not recorded for that part. It adds nothing to the bar, and the row says its total is not whole. */
  rows: readonly { label: string; values: Readonly<Record<string, number | null | undefined>>; go?: Go }[];
  keys: readonly { id: string; name: string; hue: Hue }[];
  /** Heading of the first column of the table behind the chart. */
  what?: string;
}

type Row = HStackProps['rows'][number];
/** A row with a part that was not recorded has no true total. It says how much is known. */
const KNOWN = ' known';
const GAP = 24;

const totalOf = (p: HStackProps, r: Row): number => p.keys.reduce((sum, k) => sum + (r.values[k.id] ?? 0), 0);
const isPartial = (p: HStackProps, r: Row): boolean => p.keys.some((k) => r.values[k.id] === null);
const totalText = (p: HStackProps, r: Row): string => num(totalOf(p, r)) + (isPartial(p, r) ? KNOWN : '');

function draw(p: HStackProps, width: number, m: Measure, hatch: string): Drawn {
  const top = Math.max(1, ...p.rows.map((r) => totalOf(p, r)));
  const labelW = Math.max(0, ...p.rows.map((r) => m(r.label, 'label')));
  const totalW = Math.max(0, ...p.rows.map((r) => m(totalText(p, r), 'value') + 10 + (isPartial(p, r) ? GAP : 0)));
  // Names sit beside the bars while that leaves the bars room. Long names in a narrow box move above them.
  const wide = labelW + 12 <= width * 0.42 && width - labelW - 12 - totalW >= 130;
  const left = wide ? Math.ceil(labelW) + 12 : 0;
  const full = Math.max(40, width - left - Math.ceil(totalW));
  const pitch = wide ? 32 : 48;
  const barH = wide ? 20 : 18;
  const barY = (i: number) => i * pitch + (wide ? 6 : 24);
  const height = p.rows.length * pitch;

  const marks: ChartMark[] = p.rows.map((r, i) => {
    const rows: TipRow[] = p.keys
      .filter((k) => r.values[k.id] !== undefined && r.values[k.id] !== 0)
      .map((k) => ({ hue: k.hue, label: k.name, value: r.values[k.id] === null ? NOT_RECORDED : num(r.values[k.id] ?? 0) }));
    if (rows.length !== 1) rows.push({ label: isPartial(p, r) ? 'Known so far' : 'Total', value: num(totalOf(p, r)), strong: rows.length > 0 });
    return { key: String(i), x: 0, y: i * pitch + 1, w: width, h: pitch - 2, row: i, col: 0, go: r.go, tip: { title: r.label, rows } };
  });

  return {
    height, marks,
    paint: (active) => (
      <>
        <HatchDefs id={hatch} />
        {p.rows.map((r, i) => {
          const y = barY(i);
          const partial = isPartial(p, r);
          let x = left;
          // One part and its total at the end would say the same number twice.
          const single = p.keys.filter((k) => (r.values[k.id] ?? 0) > 0).length === 1;
          return (
            <g key={i}>
              <rect className={cx('ob-band', active === String(i) && 'is-on')} x={0} y={i * pitch + 1} width={width} height={pitch - 2} rx={5} />
              {wide
                ? <text className="ob-l" x={left - 12} y={y + barH / 2} dy="0.35em" textAnchor="end">{r.label}</text>
                : <text className="ob-l is-strong" x={0} y={i * pitch + 15}>{fit(r.label, width, m, 'strong')}</text>}
              {p.keys.map((k) => {
                const v = r.values[k.id];
                if (!v) return null;
                const w = (full * v) / top;
                const text = num(v);
                const x0 = x;
                x += w;
                return (
                  <g key={k.id} className={hue(k.hue)}>
                    <rect className="ob-f" x={x0} y={y} width={Math.max(1.5, w - 1)} height={barH} rx={2.5} />
                    {!single && m(text, 'value') + 10 <= w && (
                      <text className="ob-on" x={x0 + (w - 1) / 2} y={y + barH / 2} dy="0.35em" textAnchor="middle">{text}</text>
                    )}
                  </g>
                );
              })}
              {partial && (
                <>
                  <rect x={x + 1} y={y} width={GAP - 5} height={barH} rx={2.5} fill={`url(#${hatch})`} />
                  <rect className="ob-void" x={x + 1.5} y={y + 0.5} width={GAP - 6} height={barH - 1} rx={2.5} />
                </>
              )}
              <text className="ob-v" x={x + 7 + (partial ? GAP - 2 : 0)} y={y + barH / 2} dy="0.35em">{totalText(p, r)}</text>
              <rect className="ob-hit" data-k={i} x={0} y={i * pitch} width={width} height={pitch} />
            </g>
          );
        })}
        {wide && <line className="ob-axis" x1={crisp(left) - 1} x2={crisp(left) - 1} y1={2} y2={height - 2} />}
      </>
    ),
  };
}

export function HStack(p: HStackProps) {
  const hatch = useHatchId();
  const table: NumberTable = {
    caption: p.label,
    columns: [
      { label: p.what ?? 'Name' },
      ...p.keys.map((k) => ({ label: k.name, align: 'right' as const })),
      { label: 'Total', align: 'right' },
    ],
    rows: p.rows.map((r) => [
      r.label,
      ...p.keys.map((k) => (r.values[k.id] === null ? NOT_RECORDED : num(r.values[k.id] ?? 0))),
      totalText(p, r),
    ]),
  };
  return <Chart label={p.label} tables={[table]} reserve={p.rows.length * 32} deps={[p.rows, p.keys]} draw={(w, m) => draw(p, w, m, hatch)} />;
}
