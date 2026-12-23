/**
 * DOT GRID: one square for each thing, so a count is seen as a quantity and not only read as a number.
 * Use it when a few stand against many: 2 tasks with a live agent out of 410.
 * Past a few hundred things a square stands for several of them (`squareIs`), and the panel says so.
 */
import { Chart, cx, hue, num, type ChartMark, type Drawn, type Go, type Hue, type NumberTable } from './core';

export interface DotGridProps {
  label: string;
  /** In drawing order. `strong` groups are drawn at full strength, the others stand back. */
  groups: readonly { name: string; count: number; hue: Hue; strong?: boolean; go?: Go }[];
  /** What is counted: "tasks". */
  unit: string;
}

/** More squares than this and the grid is a wall: taller than the screen, and slow to draw. */
const MOST_SQUARES = 600;
const totalOf = (groups: DotGridProps['groups']): number => groups.reduce((sum, g) => sum + g.count, 0);

/** How many things one square stands for. */
export const squareIs = (total: number): number => Math.max(1, Math.ceil(total / MOST_SQUARES));

function draw(p: DotGridProps, width: number): Drawn {
  const total = totalOf(p.groups);
  const each = squareIs(total);
  // A group that exists has a square, however few it is of the whole. That is what this chart is for.
  const groups = p.groups.filter((g) => g.count > 0).map((g) => ({ ...g, squares: Math.max(1, Math.round(g.count / each)) }));
  const count = groups.reduce((sum, g) => sum + g.squares, 0);
  const gap = width < 300 ? 2 : 3;
  // Squares of about ten pixels, eight in a narrow box, in as many columns as fill the width exactly.
  const cols = Math.max(8, Math.floor((width + gap) / ((width < 300 ? 8 : 10) + gap)));
  const d = (width - gap * (cols - 1)) / cols;
  const pitch = d + gap;
  let next = 0;
  const placed = groups.map((g) => { const from = next; next += g.squares; return { ...g, from, to: next - 1 }; });

  const marks: ChartMark[] = placed.map((g, k) => {
    const r0 = Math.floor(g.from / cols);
    const r1 = Math.floor(g.to / cols);
    const oneRow = r0 === r1;
    return {
      key: String(k), row: k, col: 0, go: g.go,
      x: oneRow ? (g.from % cols) * pitch : 0,
      y: r0 * pitch,
      w: oneRow ? g.squares * pitch - gap : width,
      h: (r1 - r0 + 1) * pitch - gap,
      tip: { title: g.name, rows: [{ hue: g.hue, label: `${num(g.count)} of ${num(total)} ${p.unit}` }] },
    };
  });

  return {
    height: Math.ceil(count / cols) * pitch - gap, marks,
    paint: (active) => (
      <>
        {placed.map((g, k) => Array.from({ length: g.squares }, (_, j) => {
          const i = g.from + j;
          return (
            <rect
              key={i} data-k={k}
              className={cx(g.strong ? 'ob-f' : 'ob-f-soft', hue(g.hue), active !== null && active !== String(k) && 'is-dim')}
              x={(i % cols) * pitch} y={Math.floor(i / cols) * pitch} width={d} height={d} rx={2.5}
            />
          );
        }))}
      </>
    ),
  };
}

export function DotGrid(p: DotGridProps) {
  const table: NumberTable = {
    caption: p.label,
    columns: [{ label: 'Group' }, { label: p.unit.charAt(0).toUpperCase() + p.unit.slice(1), align: 'right' }],
    rows: [...p.groups.map((g) => [g.name, num(g.count)]), ['Total', num(totalOf(p.groups))]],
  };
  return <Chart label={p.label} tables={[table]} reserve={160} deps={[p.groups, p.unit]} draw={(w) => draw(p, w)} />;
}
