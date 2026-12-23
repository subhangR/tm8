/**
 * THE PARTS AN OBSERVE PAGE IS MADE OF. A panel is one question about tm8 with its answer: a title, one line of
 * explanation, and the chart or table. It is in exactly one of three states:
 *   - it has numbers, and they are live,
 *   - it says "Not recorded" and, in one line, what is missing (`missing`),
 *   - there is nothing to show and that is the answer (`none`): "No loop is switched on."
 * It never draws an empty chart, and never a 0 for a number tm8 does not have.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { TroubleMark } from '../../kit';
import { VectorIcon } from '../../kit/VectorIcon';
import type { TelemetryPeriod } from '@tm8/contract';
import type { ObservePage } from '../../routes/types';
import { Gauge, Legend, NumbersTable, ObserveView, PanelNumbers, cx, hue, type GaugeProps, type Go, type Hue, type LegendItem, type NumberTable } from '../charts';
import { REFUSAL, pageOf } from '../page-list';
import type { Live } from '../reads';
import { setView, useView } from '../view';
import { readAt, since, when } from '../words';
import './panels.css';

/* ---------------------------------------------------------- where things lead */

/** The verbs of the shell a page may use. `canOpen` is false for a page this person may not see: nothing leads there. */
export interface ObserveDoors {
  openPage(page: ObservePage): void;
  /** One session, on the page One agent. */
  openSession(id: string): void;
  /** Puts the session that is on the page into its address. Not a step: Back still leaves the page. */
  keepSession(id: string): void;
  /** Anything else, where tm8 opens it. Give its kind when the answer said it, and it opens without a question. */
  openEntity(id: string, kind?: string): void;
  /** The list of tasks. */
  openTasks(): void;
  canOpen(page: ObservePage): boolean;
}
export const Doors = createContext<ObserveDoors | null>(null);
export function useDoors() {
  const doors = useContext(Doors)!;
  return useMemo(() => ({
    ...doors,
    /** A chart mark that leads to a page, or nothing when this person may not open it. */
    toPage: (page: ObservePage, name = pageOf(page).title): { go: Go } | Record<string, never> =>
      (doors.canOpen(page) ? { go: { name, open: () => doors.openPage(page) } } : {}),
    toSession: (id: string): { go: Go } => ({ go: { name: 'this session', open: () => doors.openSession(id) } }),
  }), [doors]);
}

/* --------------------------------------------------------------------- head */

export interface PageHeadProps {
  title: string;
  /** The question the page answers. */
  asks: string;
  trouble?: string | undefined;
  /** What the numbers cover and when they were read. */
  covers?: ReactNode;
  children?: ReactNode;
}
/** The head of a page: its name, what is wrong on it, its question, and what its numbers cover. */
export function PageHead({ title, asks, trouble, covers, children }: PageHeadProps) {
  return (
    <header className="ob-head">
      <div className="ob-head__row">
        <h1 className="ob-head__title">{title}</h1>
        {trouble ? <TroubleMark>{trouble}</TroubleMark> : null}
        <div className="ob-head__actions">{children}</div>
      </div>
      <p className="ob-head__asks">{asks}</p>
      {covers ? <p className="ob-head__covers">{covers}</p> : null}
    </header>
  );
}

/** "Sources" and "Numbers": show where every panel's numbers come from, and the table behind every chart. Kept from page to page. */
export function ViewSwitches({ charts = true }: { charts?: boolean }) {
  const view = useView();
  return (
    <>
      <button type="button" className="pn-btn" aria-pressed={view.sources} title="Where the numbers of every panel come from" onClick={() => setView({ sources: !view.sources })}>Sources</button>
      {charts && <button type="button" className="pn-btn" aria-pressed={view.numbers} title="The numbers behind every chart, as tables" onClick={() => setView({ numbers: !view.numbers })}>Numbers</button>}
    </>
  );
}

/* --------------------------------------------------------- a page on live data */

/** "This Space only, since 15 Dec. Read at 14:02." */
const coverWords = (period: TelemetryPeriod): string =>
  (period.spaceId ? `This Space only, ${since(period)}.` : `Every Space on this server, since ${when(period.from)}.`) + ` Read at ${readAt(period.to)}.`;

/** Why there is nothing to see, in words, and what can be done about it. */
export function NothingHere({ first, then, action }: { first: string; then: string; action?: Door | undefined }) {
  return (
    <div className="ob-refused" role="status">
      <p>{first}</p>
      <p>{then}</p>
      {action && <button type="button" className="pn-btn" onClick={action.open}>{action.text}</button>}
    </div>
  );
}
/** This server, or this build of the seam, has no telemetry to ask for. */
export const Unserved = ({ action }: { action?: Door }) => (
  <NothingHere first="This tm8 server does not keep these numbers yet." then="It needs a newer version of tm8." action={action} />
);
export function Refused({ page }: { page: ObservePage }) {
  const { openPage } = useDoors();
  const { only } = pageOf(page);
  const { who, why } = only ? REFUSAL[only] : { who: 'You cannot see these numbers.', why: 'The server turned this read down for your account.' };
  // Overview itself is refused to somebody who just left the Space. A button to it would lead nowhere.
  return <NothingHere first={who} then={why} action={page === 'overview' ? undefined : { text: 'Open Overview', open: () => openPage('overview') }} />;
}

/** What is said in place of numbers while there are none, or null when there are some. */
export function waiting(live: Live<unknown>): ReactNode {
  const { failure } = live;
  if (live.data !== null) return null;
  if (!failure) return <p className="ob-loading" role="status">Reading…</p>;
  if (failure.kind === 'unserved') return <Unserved />;
  return <NothingHere first="These numbers could not be read." then={`The server said: ${failure.text}`} action={{ text: 'Try again', open: live.retry }} />;
}

/** A read that failed leaves the last numbers on screen. This says of when they are, and asks again on request. */
export function Stale({ live, at }: { live: Live<unknown>; at: string | number }) {
  if (!live.failure) return null;
  return (
    <p className="ob-stale" role="status">
      The newest read failed, so these are the numbers of {readAt(at)}.
      <button type="button" className="pn-btn" onClick={live.retry}>Try again</button>
    </p>
  );
}

/** Hands the page's two switches to its panels. Only this listens to them, so a press redraws the panels and not the page. */
export function ViewProvider({ children }: { children: ReactNode }) {
  return <ObserveView.Provider value={useView()}>{children}</ObserveView.Provider>;
}

export interface LivePageProps<T> {
  page: ObservePage;
  live: Live<T>;
  /** What is wrong here, or how to tell it from the page's own numbers. */
  trouble?: string | undefined | ((data: T) => string | undefined);
  /** False on a page without a chart: there are no numbers behind anything to switch on. */
  charts?: boolean;
  children: (data: T) => ReactNode;
}
/** One page: its head, and its panels once their numbers are here. */
export function LivePage<T extends { period: TelemetryPeriod }>({ page, live, trouble, charts = true, children }: LivePageProps<T>) {
  const { title, asks } = pageOf(page);
  const { data, failure } = live;
  const wrong = typeof trouble === 'function' ? (data ? trouble(data) : undefined) : trouble;
  return (
    <ViewProvider>
      <PageHead title={title} asks={asks} trouble={wrong} covers={data ? coverWords(data.period) : undefined}>
        {data ? <ViewSwitches charts={charts} /> : null}
      </PageHead>
      {failure?.kind === 'refused' ? <Refused page={page} /> : waiting(live)}
      {data && (
        <div className="ob-stack">
          <Stale live={live} at={data.period.to} />
          {children(data)}
        </div>
      )}
    </ViewProvider>
  );
}

/* -------------------------------------------------------------------- panel */

export interface PanelProps {
  title: string;
  sub?: ReactNode;
  /** Where tm8 reads this. Shown when the page's Sources switch is on. */
  source: string;
  /** Columns of twelve on a wide screen. */
  span: 3 | 4 | 5 | 6 | 7 | 12;
  /** On a medium screen. Default: half for a narrow panel, all for a wide one. */
  md?: 6;
  legend?: readonly LegendItem[];
  note?: ReactNode;
  /** The numbers of a panel that draws no `Chart` of its own: the row of gauges. */
  numbers?: NumberTable;
  /** What is not recorded, in one line. */
  missing?: string | false | null;
  /** Nothing to show, and that is the answer. */
  none?: string | false | null;
  /** The panel's own read, when it is not the page's. Until it answers the panel says so, and when it fails later too. */
  live?: Live<{ period: TelemetryPeriod }>;
  children?: ReactNode;
}

export function Panel({ title, sub, source, span, md, legend, note, numbers, missing, none, live, children }: PanelProps) {
  const view = useContext(ObserveView);
  const [open, setOpen] = useState(view.numbers);
  useEffect(() => setOpen(view.numbers), [view.numbers]);
  // A chart inside says "I have numbers", so the button is only drawn where it does something.
  const [charts, setCharts] = useState(0);
  const announce = useCallback(() => { setCharts((n) => n + 1); return () => setCharts((n) => n - 1); }, []);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const forCharts = useMemo(() => ({ shown: open, announce, place }), [open, announce, place]);
  const titleId = useId();
  const unread = live ? waiting(live) : null;
  const filled = !unread && !missing && !none;
  const hasNumbers = filled && (charts > 0 || numbers !== undefined);
  return (
    <article className={cx('ob-panel', `ob-panel--${span}`, md && `ob-panel--md${md}`)} aria-labelledby={titleId}>
      <header className="ob-panel__head">
        <h2 id={titleId} className="ob-panel__title">{title}</h2>
        {sub && filled && <p className="ob-panel__sub">{sub}</p>}
      </header>
      {unread}
      {live?.data && <Stale live={live} at={live.data.period.to} />}
      {!unread && missing && <p className="ob-absent"><strong>Not recorded.</strong> {missing}</p>}
      {!unread && !missing && none && <p className="ob-none">{none}</p>}
      {filled && <PanelNumbers.Provider value={forCharts}>{children}</PanelNumbers.Provider>}
      {filled && legend && legend.length > 0 && <Legend items={legend} />}
      {filled && note && <p className="ob-note">{note}</p>}
      <div ref={setPlace} className="ob-panel__numbers">
        {filled && numbers && <NumbersTable table={numbers} shown={open} />}
      </div>
      {(hasNumbers || view.sources) && (
        <footer className="ob-panel__foot">
          {hasNumbers && (
            <button type="button" className="pn-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide numbers' : 'Show numbers'}</button>
          )}
          {view.sources && <p className="ob-panel__source"><b>Comes from:</b> {source}</p>}
        </footer>
      )}
    </article>
  );
}

/** Twelve columns. Panels say how many they take. */
export function PanelGrid({ children }: { children: ReactNode }) {
  return <div className="ob-grid12">{children}</div>;
}

/* -------------------------------------------------------------------- table */

/** A coloured word in a table. The colour repeats what the word says. */
export interface Chip { hue: Hue; text: string }
/** Words that open the thing they name. */
export interface Door { text: string; open(): void }
export type Cell = string | Chip | Door;

export interface Column {
  label: string;
  align?: 'right';
  /** Times and counts: figures of one width, never broken over two lines. */
  figures?: boolean;
  /** The heading says nothing the cells do not. It is still read out, and it labels the value on a phone. */
  quiet?: boolean;
  /** The first thing to read in each row. */
  strong?: boolean;
}

function Shown({ cell }: { cell: Cell }) {
  if (typeof cell === 'string') return <>{cell}</>;
  if ('open' in cell) return <button type="button" className="ob-door" onClick={cell.open}>{cell.text}</button>;
  return <span className={cx('ob-chip', hue(cell.hue))}>{cell.text}</span>;
}

/**
 * A table of words. In a narrow panel each row is a small block with its headings beside the values. A long table
 * shows its first rows, and a button that says how many there are.
 */
export function DataTable({ columns, rows, label, first = 12 }: { columns: readonly Column[]; rows: readonly { key: string; cells: readonly Cell[] }[]; label: string; first?: number }) {
  const [all, setAll] = useState(false);
  const headless = columns.every((c) => c.quiet);
  const shown = all ? rows : rows.slice(0, first);
  return (
    <div className="ob-table-wrap">
      <table className="ob-table" aria-label={label}>
        <thead className={headless ? 'ob-sr' : undefined}>
          <tr>
            {columns.map((c) => (
              <th key={c.label} scope="col" className={cx(c.align === 'right' && 'is-right')}>
                {c.quiet && !headless ? <span className="ob-sr">{c.label}</span> : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, j) => {
                const c = columns[j]!;
                const chip = typeof cell !== 'string' && 'hue' in cell;
                return (
                  <td
                    key={c.label} data-label={!c.quiet && j > 0 ? c.label : undefined}
                    className={cx(c.figures && 'is-fig', c.align === 'right' && 'is-right', c.strong && 'is-strong', chip && 'is-chip')}
                  >
                    <Shown cell={cell} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > first && (
        <button type="button" className="pn-btn ob-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the first ${first}` : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------- a few, side by side */

export interface Block {
  name: string;
  /** What there is to say about it, a line each: "Asked for: max". */
  says: readonly { label?: string; text: string }[];
  chip?: Chip;
}
/** A few things of one kind, side by side where there is room and one under the other where there is not. */
export function Blocks({ blocks, label }: { blocks: readonly Block[]; label: string }) {
  return (
    <ul className="ob-blocks" aria-label={label}>
      {blocks.map((b) => (
        <li key={b.name}>
          <strong>{b.name}</strong>
          {b.says.map((line, i) => <p key={i}>{line.label && <span>{line.label}: </span>}{line.text}</p>)}
          {b.chip && <Shown cell={b.chip} />}
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------------- tiles */

export interface Tile {
  hue: Hue;
  /** The number, or a word where there is none: "Not reported". */
  big: string;
  words?: boolean;
  label: string;
  sub: string;
  /** The page that explains the number. Not given on that page itself: a tile that opened it would do nothing. */
  to?: ObservePage;
}

/** "This leads somewhere." The mark a row of tm8's lists has. */
const LEADS_ON = ['M6 4l4 4-4 4'];

/** The filled tiles: one big number each. */
export function Tiles({ tiles }: { tiles: readonly Tile[] }) {
  const doors = useDoors();
  return (
    <ul className="ob-tiles" data-count={tiles.length}>
      {tiles.map((t) => {
        const inner = (
          <>
            <span className={cx('ob-tile__big', t.words && 'is-words')}>{t.big}</span>
            <span className="ob-tile__label">{t.label}</span>
            <span className="ob-tile__sub">{t.sub}</span>
          </>
        );
        const { go } = t.to ? doors.toPage(t.to) : { go: undefined };
        return (
          <li key={t.label}>
            {go
              ? <button type="button" className={cx('ob-tile', hue(t.hue))} onClick={go.open}>{inner}<span className="ob-sr">. Opens {go.name}</span><span className="ob-tile__go"><VectorIcon paths={LEADS_ON} /></span></button>
              : <div className={cx('ob-tile', hue(t.hue))}>{inner}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/* --------------------------------------------------------- what needs a look */

/** One line each: a mark, the fact, and a button to where it can be seen. */
export function NeedList({ needs }: { needs: readonly { id: string; hue: Hue; lead: string; rest: string; door?: Door | undefined }[] }) {
  return (
    <ul className="ob-needs">
      {needs.map((n) => (
        <li key={n.id}>
          <i className={cx('ob-needs__mark', hue(n.hue))} aria-hidden="true" />
          <p className="ob-needs__text"><strong>{n.lead}</strong>{n.rest}</p>
          {n.door && <button type="button" className="pn-btn" onClick={n.door.open}>{n.door.text}</button>}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------- gauges */

/** Several readings of one moment, side by side. Their numbers share one table, which the panel shows. */
export function GaugeRow({ gauges }: { gauges: readonly (GaugeProps & { id: string })[] }) {
  return <div className="ob-gauges">{gauges.map(({ id, ...g }) => <Gauge key={id} {...g} />)}</div>;
}
