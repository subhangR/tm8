/**
 * WHAT EVERY OBSERVE CHART SHARES.
 *
 * A chart is drawn in SVG at the width of its box, in real pixels, so its text is the size the tokens say. `Chart`
 * measures the box, asks the chart to lay itself out, and adds what a picture alone lacks:
 *  - a tooltip for the pointer, for a finger and for the arrow keys,
 *  - the same values read out to a screen reader,
 *  - a table of the numbers behind it, always there for a screen reader and shown on request.
 *
 * A chart knows nothing of where its numbers come from or where a mark leads: it is handed values, and a verb.
 */
import {
  createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/** The nine chart colours of `styles/canvas-extra.css`. */
export const HUES = ['blue', 'teal', 'green', 'amber', 'orange', 'red', 'magenta', 'violet', 'slate'] as const;
export type Hue = (typeof HUES)[number];

/** What a chart, its tooltip and its table all say for a value tm8 does not have. Never 0. */
export const NOT_RECORDED = 'Not recorded';

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');
/** Sets the colour of a mark. The fill, stroke or text then comes from one class in `charts.css`. */
export const hue = (h: Hue): string => `ob-h-${h}`;

/* ------------------------------------------------------------------ numbers */

const GROUPED = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
/** "614,629", "7.1". Never a long tail of decimals. */
export const num = (v: number): string => GROUPED.format(Math.round(v * 100) / 100);

/**
 * Round axis steps: 1, 2, 2.5, 5 or 10 times a power of ten, with the top at or above `max`.
 * `whole`: the values are counts, so a step is never a fraction and never 2.5 of something.
 */
export function niceScale(max: number, steps = 4, whole = false): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] };
  const raw = max / steps;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / power;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * power;
  if (whole) {
    // The smallest of 1, 2, 5, 10, 20, 50 ... that needs no more than five steps.
    const options: number[] = [];
    for (let k = 1; k <= max * 10; k *= 10) options.push(k, 2 * k, 5 * k);
    step = options.find((o) => o * 5 >= max) ?? 1;
  }
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Number(v.toFixed(6)));
  return { top, ticks };
}

/** A line of one pixel is sharp only on a half pixel. */
export const crisp = (v: number): number => Math.round(v) + 0.5;

/* ---------------------------------------------------------------- measuring */

/**
 * The four ways a chart writes: `tick` on a scale, `label` for a name, `strong` for a name that leads,
 * `value` for a number. Each is one class in `charts.css`.
 */
export type TextKind = 'tick' | 'label' | 'strong' | 'value';
const TEXT_CLASS: Record<TextKind, string> = { tick: 'ob-t', label: 'ob-l', strong: 'ob-l is-strong', value: 'ob-v' };
const TEXT_KINDS = Object.keys(TEXT_CLASS) as TextKind[];
/** Width of a piece of text in pixels, exactly as the chart will draw it. */
export type Measure = (text: string, kind?: TextKind) => number;

/**
 * Text is measured by the browser itself, on hidden lines of chart text inside the chart: same font, same figures of
 * one width, same size as the tokens say. There is one line for each kind of text and its class never changes: a line
 * that changed class would be measured in the instant of the change, and where a style takes any time at all to
 * change, that reads the old size.
 */
function makeMeasure(ruler: () => SVGSVGElement | null): Measure {
  const seen = new Map<string, number>();
  return (text, kind = 'label') => {
    const key = kind + text;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const node = ruler()?.querySelector<SVGTextElement>(`[data-kind="${kind}"]`);
    if (!node) return text.length * (kind === 'tick' ? 6.4 : 7.2);
    node.textContent = text;
    const width = node.getComputedTextLength();
    seen.set(key, width);
    return width;
  };
}

/**
 * A name as long as its room allows, ending in "…" when it had to be cut. Session, branch and repository names are
 * whatever a person or an agent typed, and a picture cannot wrap them: without this one long name pushes the bars out
 * of the chart. The whole name is always in the tooltip and in the table.
 */
export function fit(text: string, room: number, m: Measure, kind: TextKind = 'label'): string {
  if (m(text, kind) <= room) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (m(`${text.slice(0, mid).trimEnd()}…`, kind) <= room) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

/**
 * Which labels of a row to draw so that none touch. The first and the last stay, because an axis needs its ends.
 * Each label says where it starts and how wide it is.
 */
export function thin(labels: readonly { x: number; w: number }[], gap = 8): boolean[] {
  const show = labels.map(() => false);
  const n = labels.length;
  const first = labels[0];
  const last = labels[n - 1];
  if (!first || !last) return show;
  show[0] = true;
  if (n > 1 && last.x >= first.x + first.w + gap) show[n - 1] = true;
  let edge = first.x + first.w;
  for (let i = 1; i < n - 1; i++) {
    const l = labels[i]!;
    const next = show[n - 1] ? last.x : Infinity;
    if (l.x >= edge + gap && l.x + l.w + gap <= next) { show[i] = true; edge = l.x + l.w; }
  }
  return show;
}

/* ------------------------------------------------------------------- shapes */

export interface TipRow {
  hue?: Hue | undefined;
  label: string;
  value?: string;
  /** Set apart from the rows above it: a total. */
  strong?: boolean;
}
/** What a mark says when you point at it, touch it or reach it with the arrow keys. */
export interface Tip {
  title: string;
  rows?: readonly TipRow[];
  note?: string | undefined;
}

/** Where a mark leads, and what that place is called: "Server", "this session". Only for a place that shows the thing itself. */
export interface Go {
  name: string;
  open(): void;
}

/** One thing in a chart that has a value: a bar, a slice, a day. */
export interface ChartMark {
  key: string;
  /** Its box in chart pixels. The tooltip points at it and the keyboard ring goes round it. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Arrow keys: left and right move along a row, up and down move between rows. */
  row: number;
  col: number;
  tip: Tip;
  /** Where Enter, a click or a second touch goes. */
  go?: Go | undefined;
  /** The chart draws its own ring for this mark, because a box round it would be wrong. */
  ownRing?: boolean;
  /** Reached by pointer only. Its numbers are also on a mark the keys can reach. */
  pointerOnly?: boolean;
}

/** The numbers behind a chart. */
export interface NumberTable {
  caption: string;
  columns: readonly { label: string; align?: 'right' }[];
  rows: readonly (readonly (string | number)[])[];
}

export type How = 'keys' | 'pointer';
export interface Drawn {
  height: number;
  marks: readonly ChartMark[];
  /** Draws the chart. `active` is the mark being read, if any. */
  paint: (active: string | null, how: How | null) => ReactNode;
  /** Which mark is at a point, for charts whose marks are too small to hit exactly. */
  hit?: (x: number, y: number) => string | null;
}

/* --------------------------------------------------- what the panel decided */

/**
 * Lets a chart tell its panel that it has numbers to show, and learn whether to show them.
 * `place` is where the panel wants the tables: under its colour key, not between the chart and the key.
 */
export const PanelNumbers = createContext<{ shown: boolean; announce: () => () => void; place: HTMLElement | null } | null>(null);

function useNumbers(has: boolean): { shown: boolean; place: HTMLElement | null } {
  const panel = useContext(PanelNumbers);
  const announce = panel?.announce;
  useEffect(() => (has && announce ? announce() : undefined), [has, announce]);
  return { shown: panel?.shown ?? false, place: panel?.place ?? null };
}

/* -------------------------------------------------------------------- chart */

/** The width of a box, kept up to date. Zero until it has been measured. */
function useWidth(): [(el: HTMLDivElement | null) => void, number, HTMLDivElement | null] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const set = (w: number) => setWidth((old) => (Math.abs(old - Math.floor(w)) >= 1 ? Math.floor(w) : old));
    set(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver((entries) => { const e = entries[0]; if (e) set(e.contentRect.width); });
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, width, el];
}

const say = (tip: Tip, go?: Go): string =>
  [
    tip.title,
    ...(tip.rows ?? []).map((r) => (r.value === undefined ? r.label : `${r.label}: ${r.value}`)),
    tip.note,
    go ? `Press Enter to open ${go.name}` : '',
  ].filter(Boolean).join('. ').replace(/\.\./g, '.');

function nextMark(marks: readonly ChartMark[], from: ChartMark | undefined, key: string): ChartMark | undefined {
  const all = marks.filter((m) => !m.pointerOnly);
  if (all.length === 0) return undefined;
  if (key === 'Home') return all[0];
  if (key === 'End') return all[all.length - 1];
  const forward = key === 'ArrowRight' || key === 'ArrowDown';
  if (!from) return forward ? all[0] : all[all.length - 1];
  const at = all.findIndex((m) => m.key === from.key);
  const inOrder = all[at + (forward ? 1 : -1)] ?? from;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const row = all.filter((m) => m.row === from.row && (forward ? m.col > from.col : m.col < from.col));
    if (row.length === 0) return inOrder;
    return row.reduce((best, m) => (Math.abs(m.col - from.col) < Math.abs(best.col - from.col) ? m : best));
  }
  const rows = all.filter((m) => (forward ? m.row > from.row : m.row < from.row));
  if (rows.length === 0) return all.some((m) => m.row !== from.row) ? from : inOrder;
  const nearest = rows.reduce((best, m) => (Math.abs(m.row - from.row) < Math.abs(best.row - from.row) ? m : best)).row;
  const mid = from.x + from.w / 2;
  return rows
    .filter((m) => m.row === nearest)
    .reduce((best, m) => (Math.abs(m.x + m.w / 2 - mid) < Math.abs(best.x + best.w / 2 - mid) ? m : best));
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

export interface ChartProps {
  /** What the chart shows, for someone who cannot see it. */
  label: string;
  /** Lays the chart out for a width. Called again only when the width or `deps` change. */
  draw: (width: number, measure: Measure) => Drawn;
  deps: readonly unknown[];
  /** The numbers behind it. */
  tables: readonly NumberTable[];
  /** Room kept before the first measure, so the page does not jump. */
  reserve?: number;
}

export function Chart({ label, draw, deps, tables, reserve = 120 }: ChartProps) {
  const [setBox, width, box] = useWidth();
  const ruler = useRef<SVGSVGElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const measure = useMemo(() => makeMeasure(() => ruler.current), []);
  // `draw` closes over the chart's props, which `deps` lists. It is a new function on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const drawn = useMemo(() => (width > 0 && box ? draw(width, measure) : null), [width, measure, box, ...deps]);
  const [active, setActive] = useState<{ key: string; how: How; px?: number } | null>(null);
  const touched = useRef(false);
  /** The press that is under way may open the mark it is on. */
  const opens = useRef(true);
  const hintId = useId();
  const numbers = useNumbers(tables.length > 0);

  const marks = drawn?.marks ?? [];
  const mark = active ? marks.find((m) => m.key === active.key) : undefined;
  const reading = mark?.key ?? null;
  const how = mark && active ? active.how : null;
  // A timeline can hold five hundred bars. They are built again for another mark, and not for every move of the pointer
  // or because something else on the page changed.
  const picture = useMemo(() => drawn?.paint(reading, how), [drawn, reading, how]);
  const clear = useCallback(() => setActive(null), []);

  // A tooltip is tied to a place on the screen. When the page moves, or a finger lands elsewhere, it goes.
  useEffect(() => {
    if (!active) return;
    const away = (e: Event) => { if (touched.current && box && e.target instanceof Node && !box.contains(e.target)) clear(); };
    window.addEventListener('scroll', clear, { capture: true, passive: true });
    document.addEventListener('pointerdown', away);
    return () => {
      window.removeEventListener('scroll', clear, { capture: true });
      document.removeEventListener('pointerdown', away);
    };
  }, [active, box, clear]);

  const at = (e: PointerEvent<HTMLDivElement>): { key: string | null; px: number } => {
    if (!svg.current || !drawn) return { key: null, px: 0 };
    const r = svg.current.getBoundingClientRect();
    const scale = r.width > 0 ? width / r.width : 1;
    const px = (e.clientX - r.left) * scale;
    const py = (e.clientY - r.top) * scale;
    if (drawn.hit) return { key: drawn.hit(px, py), px };
    const el = e.target instanceof Element ? e.target.closest('[data-k]') : null;
    return { key: el?.getAttribute('data-k') ?? null, px };
  };
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const { key, px } = at(e);
    setActive((old) => {
      if (key === null) return old?.how === 'pointer' ? null : old;
      const same = old && old.key === key && old.how === 'pointer' && Math.abs((old.px ?? 0) - px) < 3;
      return same ? old : { key, how: 'pointer', px };
    });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' && e.buttons === 0 && e.pressure === 0) return;
    touched.current = e.pointerType !== 'mouse';
    point(e);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    touched.current = e.pointerType !== 'mouse';
    const { key, px } = at(e);
    // A finger has no hover: the first touch reads the value, and only a second one on the same mark opens it.
    opens.current = !touched.current || (key !== null && active?.key === key);
    if (key === null) return clear();
    setActive({ key, how: 'pointer', px });
  };
  const onPointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') setActive((old) => (old?.how === 'pointer' ? null : old));
  };
  // Opened by the click, which ends a touch, and never when the finger lands. The page would change under it, and the
  // click that follows would press whatever came in its place. A finger that only scrolls the page sends no click.
  const onClick = () => { if (mark?.go && opens.current) mark.go.open(); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && active) { e.stopPropagation(); return clear(); }
    if (e.key === 'Enter' && mark?.go) return mark.go.open();
    if (!ARROWS.includes(e.key)) return;
    const next = nextMark(marks, active?.how === 'keys' ? mark : undefined, e.key);
    if (!next) return;
    e.preventDefault();
    setActive({ key: next.key, how: 'keys' });
  };

  const hasKeys = marks.some((m) => !m.pointerOnly);
  const height = drawn ? Math.ceil(drawn.height) : reserve;
  const verb = how === 'keys' ? 'Press Enter' : touched.current ? 'Touch again' : 'Click';
  const tablesEl = tables.map((t) => <NumbersTable key={t.caption} table={t} shown={numbers.shown} />);
  return (
    <div className="ob-chart">
      <div
        ref={setBox}
        className="ob-plot"
        role={hasKeys ? 'group' : 'img'}
        aria-roledescription={hasKeys ? 'chart' : undefined}
        aria-label={label}
        aria-describedby={hasKeys ? hintId : undefined}
        tabIndex={hasKeys ? 0 : undefined}
        data-link={mark?.go ? '' : undefined}
        style={{ minHeight: height }}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerLeave={onPointerLeave}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onBlur={() => setActive((old) => (old?.how === 'keys' ? null : old))}
      >
        {drawn && (
          <svg ref={svg} className="ob-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
            {picture}
            {mark && how === 'keys' && !mark.ownRing && (
              <rect className="ob-ring" x={mark.x - 3} y={mark.y - 3} width={Math.max(mark.w, 1) + 6} height={Math.max(mark.h, 1) + 6} rx={5} />
            )}
          </svg>
        )}
        <svg ref={ruler} className="ob-svg ob-ruler" aria-hidden="true" focusable="false">
          {TEXT_KINDS.map((kind) => <text key={kind} className={TEXT_CLASS[kind]} data-kind={kind} />)}
        </svg>
        {hasKeys && <span id={hintId} className="ob-sr">Use the arrow keys to read each value. A table with the same numbers follows.</span>}
        {hasKeys && <span className="ob-sr" aria-live="polite">{mark && how === 'keys' ? say(mark.tip, mark.go) : ''}</span>}
        {hasKeys && !mark && <span className="ob-plot__hint" aria-hidden="true">Arrow keys read the values</span>}
      </div>
      {mark && active && box && svg.current && (
        <Tooltip
          tip={mark.tip} mark={mark} px={active.how === 'pointer' ? active.px : undefined}
          box={box} svg={svg.current} width={width}
          open={mark.go ? `${verb} to open ${mark.go.name}` : undefined}
        />
      )}
      {numbers.place ? createPortal(tablesEl, numbers.place) : tablesEl}
    </div>
  );
}

/* ------------------------------------------------------------------ tooltip */

interface TooltipProps { tip: Tip; mark: ChartMark; px?: number | undefined; box: HTMLElement; svg: SVGSVGElement; width: number; open?: string | undefined }

function Tooltip({ tip, mark, px, box, svg, width, open }: TooltipProps) {
  const ref = useRef<HTMLDivElement>(null);
  // It is drawn in the nearest tm8 root, so it has the tokens of that root and is never cut off by a scrolling panel.
  const host = box.closest('.cv2-root') ?? document.body;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Everything is worked out in the page's own pixels, so a zoomed root does not shift the tooltip.
    const r = svg.getBoundingClientRect();
    const scale = r.width > 0 && width > 0 ? r.width / width : 1;
    const left0 = r.left / scale;
    const top0 = r.top / scale;
    const viewW = window.innerWidth / scale;
    const viewH = window.innerHeight / scale;
    const ax = left0 + (px === undefined ? mark.x + mark.w / 2 : Math.min(Math.max(px, mark.x), mark.x + mark.w));
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const above = top0 + mark.y - h - 10;
    const below = top0 + mark.y + mark.h + 10;
    const top = above >= 8 ? above : below + h <= viewH - 8 ? below : Math.max(8, viewH - h - 8);
    el.style.left = `${Math.round(Math.min(Math.max(ax - w / 2, 8), Math.max(8, viewW - w - 8)))}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.visibility = 'visible';
  });
  return createPortal(
    <div ref={ref} className="ob-tip" aria-hidden="true">
      <strong className="ob-tip__title">{tip.title}</strong>
      {tip.rows && tip.rows.length > 0 && (
        <span className="ob-tip__rows">
          {tip.rows.map((r, i) => (
            <span key={i} className={cx('ob-tip__row', r.strong && 'is-strong')}>
              {r.hue ? <i className={cx('ob-sw', hue(r.hue))} /> : <i />}
              <span>{r.label}</span>
              {r.value !== undefined && <b>{r.value}</b>}
            </span>
          ))}
        </span>
      )}
      {tip.note && <span className="ob-tip__note">{tip.note}</span>}
      {open && <span className="ob-tip__go">{open}</span>}
    </div>,
    host,
  );
}

/* -------------------------------------------------------------------- table */

/**
 * The numbers behind a chart, as a real table. Hidden, it is still there for a screen reader. Shown, it never scrolls
 * sideways: when its columns do not fit the box, each row becomes a small block with its headings beside the values.
 * It is still one table to copy. It is the longest thing on a page, so it is drawn again only for other numbers.
 */
export const NumbersTable = memo(function NumbersTable({ table, shown }: { table: NumberTable; shown: boolean }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [stacked, setStacked] = useState(false);
  // The width the table needs as a table. Known once it has been seen not to fit, and asked again for new numbers.
  const needs = useRef(0);
  useLayoutEffect(() => { needs.current = 0; setStacked(false); }, [table]);
  useLayoutEffect(() => {
    if (!box || !shown) return;
    const check = () => {
      if (!stacked && box.scrollWidth > box.clientWidth + 1) needs.current = box.scrollWidth;
      setStacked(needs.current > box.clientWidth + 1);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(check);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box, shown, table, stacked]);
  return (
    <div
      ref={setBox}
      className={cx('ob-numbers', !shown && 'ob-sr')}
      {...(shown ? { tabIndex: 0, role: 'region', 'aria-label': `${table.caption}, as a table` } : {})}
    >
      <table className={cx('ob-nt', shown && stacked && 'ob-nt--stack')}>
        <caption className="ob-sr">{table.caption}</caption>
        <thead>
          <tr>{table.columns.map((c) => <th key={c.label} scope="col" className={c.align === 'right' ? 'is-num' : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (j === 0
                ? <th key={j} scope="row" className={String(cell).length <= 14 ? 'is-short' : undefined}>{cell}</th>
                : (
                  <td key={j} data-label={table.columns[j]?.label} className={table.columns[j]?.align === 'right' ? 'is-num' : undefined}>
                    {typeof cell === 'number' ? num(cell) : cell}
                  </td>
                )))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

/* ------------------------------------------------------------------- legend */

export interface LegendItem {
  label: string;
  hue: Hue;
  /** A count shown beside the label, as in "Finished 48". */
  count?: number;
  /** The chart draws this group pale, so the key is pale too. */
  soft?: boolean;
}

export function Legend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="ob-legend" aria-label="Colour key">
      {items.map((item) => (
        <li key={item.label}>
          <i className={cx('ob-sw', item.soft && 'ob-sw--soft', hue(item.hue))} />
          <span>{item.label}</span>
          {item.count !== undefined && <b>{num(item.count)}</b>}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------- small shared parts */

/** An id for the hatch of one chart: `useId` may hold characters a `url(#…)` cannot. */
export function useHatchId(): string {
  return `ob-hatch-${useId().replace(/[^a-z0-9]/gi, '')}`;
}

/** The diagonal lines that mean "nothing was recorded here". One per chart that needs it. */
export function HatchDefs({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line className="ob-hatch__line" x1="0" y1="0" x2="0" y2="6" />
      </pattern>
    </defs>
  );
}

/** A rectangle with only its right corners rounded: a bar that starts on an axis. */
export function roundedRight(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.max(0, Math.min(r, w, h / 2));
  return `M${x} ${y}H${x + w - q}Q${x + w} ${y} ${x + w} ${y + q}V${y + h - q}Q${x + w} ${y + h} ${x + w - q} ${y + h}H${x}Z`;
}

/** A rectangle with only its top corners rounded: the top of a column. */
export function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.max(0, Math.min(r, w / 2, h));
  return `M${x} ${y + h}V${y + q}Q${x} ${y} ${x + q} ${y}H${x + w - q}Q${x + w} ${y} ${x + w} ${y + q}V${y + h}Z`;
}
