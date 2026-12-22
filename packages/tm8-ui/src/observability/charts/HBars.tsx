/**
 * HORIZONTAL BARS: one bar for each row, the value written at its end.
 * Use it to compare a handful of named things. With `track` each bar sits on the full scale, so it reads as "of the maximum".
 * A row with no value draws no bar: it draws the hatch that means "nothing here" and says why in words.
 */
import {
  Chart, HatchDefs, NOT_RECORDED, crisp, cx, fit, hue, roundedRight, useHatchId,
  type ChartMark, type Drawn, type Go, type Hue, type Measure, type NumberTable,
} from './core';

export interface HBarsRow {
  label: string;
  /** `null`: tm8 does not have this number. Give the reason in `missing`. */
  value: number | null;
  hue: Hue;
  /** Written at the end of the bar: "$184", "615k". */
  text: string;
  /** "Not reported", "Not recorded". Shown instead of a bar. */
  missing?: string;
  /** The value in full, for the tooltip and the table: "614,629 tokens". Default: `text`. */
  exact?: string;
  /** One more line in the tooltip. */
  note?: string;
  /** One more column in the table, under the heading `also`. */
  also?: string;
  go?: Go;
}

export interface HBarsProps {
  label: string;
  rows: readonly HBarsRow[];
  /** The value at the far end. Default: the largest value. */
  max?: number;
  track?: boolean;
  /** Headings of the table behind the chart. */
  what?: string;
  value?: string;
  also?: string;
}

function draw(p: HBarsProps, width: number, m: Measure, hatch: string): Drawn {
  const top = p.max ?? Math.max(1, ...p.rows.map((r) => r.value ?? 0));
  const labelW = Math.max(0, ...p.rows.map((r) => m(r.label, 'label')));
  const textW = Math.max(0, ...p.rows.map((r) => (r.value === null ? 0 : m(r.text, 'value'))));
  const right = Math.ceil(textW) + 10;
  // Names sit beside the bars while that leaves the bars room. Long names in a narrow box move above them.
  const wide = labelW + 12 <= width * 0.42 && width - labelW - 12 - right >= 110;
  const left = wide ? Math.ceil(labelW) + 12 : 0;
  const full = Math.max(40, width - left - right);
  const pitch = wide ? 30 : 46;
  const barH = wide ? 18 : 16;
  const barY = (i: number) => i * pitch + (wide ? 6 : 24);
  const height = p.rows.length * pitch;

  const marks: ChartMark[] = p.rows.map((r, i) => ({
    key: String(i), x: 0, y: i * pitch + 1, w: width, h: pitch - 2, row: i, col: 0, go: r.go,
    tip: {
      title: r.label,
      rows: [r.value === null ? { label: r.missing ?? NOT_RECORDED } : { hue: r.hue, label: r.exact ?? r.text }],
      note: r.note,
    },
  }));

  return {
    height, marks,
    paint: (active) => (
      <>
        <HatchDefs id={hatch} />
        {p.rows.map((r, i) => {
          const y = barY(i);
          const w = r.value === null ? 0 : Math.max(2, (full * r.value) / top);
          return (
            <g key={i}>
              <rect className={cx('ob-band', active === String(i) && 'is-on')} x={0} y={i * pitch + 1} width={width} height={pitch - 2} rx={5} />
              {wide
                ? <text className="ob-l" x={left - 12} y={y + barH / 2} dy="0.35em" textAnchor="end">{r.label}</text>
                : <text className="ob-l is-strong" x={0} y={i * pitch + 15}>{fit(r.label, width, m, 'strong')}</text>}
              {p.track && r.value !== null && <rect className="ob-track" x={left} y={y} width={full} height={barH} rx={4} />}
              {r.value === null ? (
                <>
                  <rect x={left} y={y} width={30} height={barH} rx={3} fill={`url(#${hatch})`} />
                  <rect className="ob-void" x={left + 0.5} y={y + 0.5} width={29} height={barH - 1} rx={3} />
                  <text className="ob-l is-quiet" x={left + 38} y={y + barH / 2} dy="0.35em">{r.missing ?? NOT_RECORDED}</text>
                </>
              ) : (
                <>
                  {p.track
                    ? <rect className={cx('ob-f', hue(r.hue))} x={left} y={y} width={Math.min(w, full)} height={barH} rx={4} />
                    : <path className={cx('ob-f', hue(r.hue))} d={roundedRight(left, y, w, barH, 3)} />}
                  <text className="ob-v" x={(p.track ? left + full : left + w) + 8} y={y + barH / 2} dy="0.35em">{r.text}</text>
                </>
              )}
              <rect className="ob-hit" data-k={i} x={0} y={i * pitch} width={width} height={pitch} />
            </g>
          );
        })}
        {!p.track && wide && <line className="ob-axis" x1={crisp(left) - 1} x2={crisp(left) - 1} y1={2} y2={height - 2} />}
      </>
    ),
  };
}

export function HBars(p: HBarsProps) {
  const hatch = useHatchId();
  const table: NumberTable = {
    caption: p.label,
    columns: [
      { label: p.what ?? 'Name' },
      { label: p.value ?? 'Value', align: 'right' },
      ...(p.also ? [{ label: p.also, align: 'right' as const }] : []),
    ],
    rows: p.rows.map((r) => [
      r.label,
      r.value === null ? (r.missing ?? NOT_RECORDED) : (r.exact ?? r.text),
      ...(p.also ? [r.also ?? ''] : []),
    ]),
  };
  return <Chart label={p.label} tables={[table]} reserve={p.rows.length * 30} deps={[p.rows, p.max, p.track]} draw={(w, m) => draw(p, w, m, hatch)} />;
}
