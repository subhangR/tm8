/**
 * STACKED COLUMNS: one column for each day or hour, split by kind.
 * Use it for counts over time where the total matters and so does its make-up.
 * A whole column is one thing to point at: its tooltip lists every part and the total.
 * A column with nothing recorded is hatched from top to bottom. It is never an empty place that reads as zero.
 */
import {
  Chart, HatchDefs, NOT_RECORDED, crisp, cx, hue, niceScale, num, roundedTop, useHatchId,
  type ChartMark, type Drawn, type Go, type Hue, type Measure, type NumberTable, type TipRow,
} from './core';

export interface StackedBarsProps {
  label: string;
  /** `short` is used when the full labels do not fit. `long` names the column in the tooltip and the table. */
  categories: readonly { label: string; short?: string; long?: string }[];
  /** `null` in a series: not recorded for that column. It adds nothing to the stack and the tooltip says so. */
  series: readonly { name: string; hue: Hue; values: readonly (number | null)[] }[];
  /** Write the total above each column. Default: yes. */
  totals?: boolean;
  height?: number;
  /** Heading of the first column of the table behind the chart: "Day", "Hour". */
  what?: string;
  /** Where every column leads, when they all lead to the same place. */
  go?: Go;
}

function draw(p: StackedBarsProps, width: number, m: Measure, hatch: string): Drawn {
  const n = p.categories.length;
  const height = p.height ?? 244;
  const sums = p.categories.map((_, i) => p.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  // A column with nothing recorded is not a column of zero. One with a part missing has no true total.
  const empty = p.categories.map((_, i) => p.series.every((s) => s.values[i] === null));
  const partial = p.categories.map((_, i) => !empty[i] && p.series.some((s) => s.values[i] === null));
  const scale = niceScale(Math.max(0, ...sums), 4, true);
  const left = Math.ceil(Math.max(...scale.ticks.map((t) => m(num(t), 'tick')))) + 8;
  const right = 2;
  const band = (width - left - right) / Math.max(1, n);
  // Totals are written only when every one of them fits over its own column.
  const totalW = Math.max(0, ...sums.map((s) => m(num(s), 'value')));
  const showTotals = p.totals !== false && totalW + 4 <= band;
  const topPad = showTotals ? 22 : 10;
  const bottom = 24;
  const col = Math.max(3, Math.min(band * 0.72, 44));
  const y = (v: number) => topPad + (height - topPad - bottom) * (1 - v / scale.top);
  const x = (i: number) => left + band * i + (band - col) / 2;

  // Column names: all of them if they fit, their short form if that fits, otherwise every second or third one, counted back from the last.
  const fullW = Math.max(0, ...p.categories.map((c) => m(c.label, 'tick')));
  const shortW = Math.max(0, ...p.categories.map((c) => m(c.short ?? c.label, 'tick')));
  const useShort = fullW + 8 > band;
  const every = Math.max(1, Math.ceil(((useShort ? shortW : fullW) + 8) / band));

  const marks: ChartMark[] = p.categories.map((c, i) => {
    const rows: TipRow[] = empty[i]
      ? [{ label: NOT_RECORDED }]
      : p.series.map((s) => ({ hue: s.hue, label: s.name, value: s.values[i] === null ? NOT_RECORDED : num(s.values[i] ?? 0) }));
    if (!empty[i] && p.series.length > 1) rows.push({ label: partial[i] ? 'Known so far' : 'Total', value: num(sums[i]!), strong: true });
    const top = empty[i] ? topPad : y(sums[i]!);
    return {
      key: String(i), x: x(i), y: Math.min(top, y(0) - 4), w: col, h: Math.max(4, y(0) - top), row: 0, col: i, go: p.go,
      tip: { title: c.long ?? c.label, rows },
    };
  });

  return {
    height, marks,
    paint: (active) => (
      <>
        <HatchDefs id={hatch} />
        {scale.ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? 'ob-axis' : 'ob-grid'} x1={left} x2={width - right} y1={crisp(y(t))} y2={crisp(y(t))} />
            <text className="ob-t" x={left - 8} y={y(t)} dy="0.35em" textAnchor="end">{num(t)}</text>
          </g>
        ))}
        {p.categories.map((c, i) => {
          let acc = 0;
          const last = p.series.reduce((at, s, j) => ((s.values[i] ?? 0) > 0 ? j : at), -1);
          const shown = (n - 1 - i) % every === 0;
          const top = y(sums[i]!);
          return (
            <g key={i}>
              <rect
                className={cx('ob-band', active === String(i) && 'is-on')}
                x={left + band * i + 1} y={topPad - 6} width={Math.max(1, band - 2)} height={height - topPad - bottom + 6} rx={4}
              />
              {empty[i] && (
                <>
                  <rect x={x(i)} y={topPad} width={col} height={y(0) - topPad} fill={`url(#${hatch})`} />
                  <rect className="ob-void" x={x(i) + 0.5} y={topPad + 0.5} width={col - 1} height={y(0) - topPad - 1} />
                </>
              )}
              {p.series.map((s, j) => {
                const v = s.values[i] ?? 0;
                if (v <= 0) return null;
                const y1 = y(acc + v);
                const h = Math.max(1, y(acc) - y1 - (acc > 0 ? 1 : 0));
                acc += v;
                return j === last && !partial[i]
                  ? <path key={j} className={cx('ob-f', hue(s.hue))} d={roundedTop(x(i), y1, col, h, 3)} />
                  : <rect key={j} className={cx('ob-f', hue(s.hue))} x={x(i)} y={y1} width={col} height={h} />;
              })}
              {partial[i] && (
                <>
                  <rect x={x(i)} y={top - 11} width={col} height={10} fill={`url(#${hatch})`} />
                  <rect className="ob-void" x={x(i) + 0.5} y={top - 10.5} width={col - 1} height={9} />
                </>
              )}
              {showTotals && !empty[i] && !partial[i] && <text className="ob-v" x={x(i) + col / 2} y={top - 7} textAnchor="middle">{num(sums[i]!)}</text>}
              {shown && <text className="ob-t" x={x(i) + col / 2} y={height - 7} textAnchor="middle">{useShort ? (c.short ?? c.label) : c.label}</text>}
              <rect className="ob-hit" data-k={i} x={left + band * i} y={0} width={band} height={height} />
            </g>
          );
        })}
      </>
    ),
  };
}

export function StackedBars(p: StackedBarsProps) {
  const hatch = useHatchId();
  const many = p.series.length > 1;
  const totalCell = (i: number): string => {
    if (p.series.every((s) => s.values[i] === null)) return NOT_RECORDED;
    const sum = num(p.series.reduce((acc, s) => acc + (s.values[i] ?? 0), 0));
    return p.series.some((s) => s.values[i] === null) ? `${sum} known` : sum;
  };
  const table: NumberTable = {
    caption: p.label,
    columns: [
      { label: p.what ?? 'When' },
      ...p.series.map((s) => ({ label: s.name, align: 'right' as const })),
      ...(many ? [{ label: 'Total', align: 'right' as const }] : []),
    ],
    rows: p.categories.map((c, i) => [
      c.long ?? c.label,
      ...p.series.map((s) => (s.values[i] === null ? NOT_RECORDED : num(s.values[i] ?? 0))),
      ...(many ? [totalCell(i)] : []),
    ]),
  };
  return (
    <Chart
      label={p.label} tables={[table]} reserve={p.height ?? 244}
      deps={[p.categories, p.series, p.totals, p.height]} draw={(w, m) => draw(p, w, m, hatch)}
    />
  );
}
