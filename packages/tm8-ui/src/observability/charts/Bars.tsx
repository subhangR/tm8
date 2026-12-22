/**
 * COLUMNS: one value after another in a fixed order, each with its number written on top: the answers of one chat.
 * A column with no value is not a short column. It gets a cross on the baseline and the reason in words.
 * With many columns only the numbers that have room are written. Every number is in the tooltip and the table.
 */
import { Chart, NOT_RECORDED, crisp, cx, hue, roundedTop, thin, type ChartMark, type Drawn, type Go, type Hue, type Measure, type NumberTable } from './core';

export interface BarsProps {
  label: string;
  bars: readonly {
    /** Under the column: "7". */
    label: string;
    /** In the tooltip and the table: "22 Dec 10:42". */
    caption: string;
    /** `null`: there is no number. Give the reason in `missing`. */
    value: number | null;
    hue: Hue;
    /** Written above the column: "$8.17". */
    text: string;
    /** "Failed", "Not reported". */
    missing?: string;
    go?: Go;
  }[];
  /** Headings of the table behind the chart. */
  what: string;
  captionHead: string;
  value: string;
}

const HEIGHT = 224;
const TOP = 26;
const BOTTOM = 24;

function draw(p: BarsProps, width: number, m: Measure): Drawn {
  const band = width / Math.max(1, p.bars.length);
  const col = Math.max(3, Math.min(band * 0.64, 72));
  const top = Math.max(1e-9, ...p.bars.map((b) => b.value ?? 0));
  const base = HEIGHT - BOTTOM;
  const y = (v: number) => Math.min(TOP + (base - TOP) * (1 - v / top), base - 3);
  const x = (i: number) => band * i + (band - col) / 2;
  const words = p.bars.map((b) => (b.value === null ? (b.missing ?? NOT_RECORDED) : b.text));
  // Over the middle of its column, and never out of the chart: the first and the last may be wider than theirs.
  const placed = (texts: readonly string[], kind: 'value' | 'label') => texts.map((t, i) => { const w = m(t, kind); return { x: Math.max(0, Math.min(band * (i + 0.5) - w / 2, width - w)), w }; });
  const wordAt = placed(words, 'value');
  const labelAt = placed(p.bars.map((b) => b.label), 'label');
  const showWords = thin(wordAt, 6);
  const showLabels = thin(labelAt, 6);
  const middle = (at: { x: number; w: number }) => at.x + at.w / 2;

  const marks: ChartMark[] = p.bars.map((b, i) => {
    const yTop = b.value === null ? base - 16 : y(b.value);
    return {
      key: String(i), x: x(i), y: yTop, w: col, h: base - yTop, row: 0, col: i, go: b.go,
      tip: { title: `${p.what} ${b.label}`, rows: [{ hue: b.hue, label: words[i]! }], note: b.caption },
    };
  });

  return {
    height: HEIGHT, marks,
    paint: (active) => (
      <>
        <line className="ob-axis" x1={0} x2={width} y1={crisp(base)} y2={crisp(base)} />
        {p.bars.map((b, i) => {
          const mid = band * (i + 0.5);
          return (
            <g key={i} className={hue(b.hue)}>
              <rect className={cx('ob-band', active === String(i) && 'is-on')} x={band * i + 1} y={4} width={Math.max(1, band - 2)} height={HEIGHT - 6} rx={5} />
              {b.value === null
                ? <path className="ob-cross" d={`M${mid - 5} ${base - 11}l10 10m0 -10l-10 10`} />
                : <path className="ob-f" d={roundedTop(x(i), y(b.value), col, base - y(b.value), 4)} />}
              {showWords[i] && <text className={cx('ob-v', b.value === null && 'ob-ink')} x={middle(wordAt[i]!)} y={b.value === null ? base - 22 : y(b.value) - 8} textAnchor="middle">{words[i]}</text>}
              {showLabels[i] && <text className="ob-l" x={middle(labelAt[i]!)} y={base + 17} textAnchor="middle">{b.label}</text>}
              <rect className="ob-hit" data-k={i} x={band * i} y={0} width={band} height={HEIGHT} />
            </g>
          );
        })}
      </>
    ),
  };
}

export function Bars(p: BarsProps) {
  const table: NumberTable = {
    caption: p.label,
    columns: [{ label: p.what }, { label: p.captionHead }, { label: p.value, align: 'right' }],
    rows: p.bars.map((b) => [b.label, b.caption, b.value === null ? (b.missing ?? NOT_RECORDED) : b.text]),
  };
  return <Chart label={p.label} tables={[table]} reserve={HEIGHT} deps={[p.bars, p.what]} draw={(w, m) => draw(p, w, m)} />;
}
