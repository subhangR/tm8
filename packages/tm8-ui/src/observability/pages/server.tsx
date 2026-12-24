/** SERVER. Is the machine healthy, and what did each restart cost? For server admins only. */
import type { TelemetryMachine, TelemetryNumber, TelemetrySeries, TelemetryServer } from '@tm8/contract';
import { clockTime, relTime, useNow } from '../../kit/time';
import { HBars, Lines, StackedBars, num, type GaugeProps, type Hue, type LineSeries } from '../charts';
import { cameBack, costOf, leavesOut, restartLine, roomLine } from '../needs';
import { DataTable, GaugeRow, LivePage, NeedList, Panel, PanelGrid } from '../panels/parts';
import { FIVE_MINUTES, useLive, type Live, type ObserveReads } from '../reads';
import { count, gigabytes, instant, jobName, jobState, missingWords, percent, restartWhy, when } from '../words';

/** The page's own rhythm: the server is sampled every quarter of a minute. */
const HALF_A_MINUTE = 30_000;

/* ---------------------------------------------------------------- right now */

/** Green has room, amber is filling, red is full. The number says how much. */
const fullness = (part: number): Hue => (part >= 0.9 ? 'red' : part >= 0.75 ? 'amber' : 'green');

function gaugesOf(m: TelemetryMachine): (GaugeProps & { id: string; name: string })[] {
  const pair = (id: string, name: string, used: TelemetryNumber, total: TelemetryNumber, words: string) => {
    if (used.value === null || total.value === null) return { id, name, part: null, big: missingWords(used), small: words, hue: 'slate' as const };
    if (total.value === 0) return { id, name, part: 0, big: 'None', small: 'this machine has no swap', hue: 'green' as const };
    const part = used.value / total.value;
    return { id, name, part, big: `${percent(used.value, total.value)}%`, small: `${gigabytes(used.value)} of ${gigabytes(total.value)} GB${words === 'memory' ? '' : ` ${words}`}`, hue: fullness(part) };
  };
  const load = m.load.value;
  const waiting = m.waitingPercent.value;
  return [
    {
      id: 'load', name: 'Load', part: load === null ? null : load / m.cores, big: load === null ? missingWords(m.load) : num(load), small: `load on ${count(m.cores, 'core')}`,
      hue: load !== null && load > m.cores ? 'red' : load !== null && load > m.cores * 0.75 ? 'amber' : 'green',
    },
    pair('memory', 'Memory', m.memoryUsedBytes, m.memoryTotalBytes, 'memory'),
    pair('swap', 'Swap', m.swapUsedBytes, m.swapTotalBytes, 'swap'),
    pair('disk', 'Disk', m.diskUsedBytes, m.diskTotalBytes, 'disk'),
    { id: 'waiting', name: 'Work waiting', part: waiting === null ? null : waiting / 100, big: waiting === null ? missingWords(m.waitingPercent) : `${num(Math.round(waiting))}%`, small: 'waiting for a core', hue: waiting !== null && waiting >= 50 ? 'red' : waiting !== null && waiting >= 10 ? 'amber' : 'green' },
  ];
}

function RightNow({ machine }: { machine: TelemetryMachine }) {
  const gauges = gaugesOf(machine);
  const waiting = machine.waitingPercent.value;
  return (
    <Panel
      title={`The server at ${clockTime(machine.at)}`} span={12} source="The load, memory, disk with tm8’s data and waiting time the operating system reports."
      note={waiting !== null && waiting >= 1 ? `Work waited for a free core during ${num(Math.round(waiting))}% of the last minute.` : undefined}
      numbers={{
        caption: 'The server now', columns: [{ label: 'Reading' }, { label: 'Value', align: 'right' }, { label: 'What it is' }],
        rows: gauges.map((g) => [g.name, g.big, g.small]),
      }}
    >
      <GaugeRow gauges={gauges} />
    </Panel>
  );
}

/* ----------------------------------------------------------------- restarts */

/** The colour of a bar says how much a restart cost. */
const COST: readonly { from: number; hue: Hue; label: string }[] = [
  { from: 6, hue: 'red', label: '6 or more' },
  { from: 3, hue: 'orange', label: '3 to 5' },
  { from: 1, hue: 'amber', label: '1 or 2' },
  { from: 0, hue: 'slate', label: 'None' },
];

function RestartCost({ week }: { week: Live<TelemetryServer> }) {
  const restarts = week.data?.restarts ?? [];
  const { ended, back, unknown } = costOf(restarts);
  const cost = (n: number) => COST.find((c) => n >= c.from)!;
  // The newest ones, oldest first, as they happened. One whose number is not recorded has no bar.
  const rows = restarts.slice(-12).map((r) => {
    const n = r.sessionsEnded.value;
    return {
      label: when(r.at), value: n, hue: n === null ? 'slate' as const : cost(n).hue, note: restartWhy(r), also: restartWhy(r),
      ...(n === null ? { text: '', missing: missingWords(r.sessionsEnded) } : { text: String(n), exact: `${count(n, 'session')} ended${r.cameBack ? `, ${cameBack(r.cameBack)}` : ''}${r.wentOn ? `, ${num(r.wentOn)} went on` : ''}` }),
    };
  });
  return (
    <Panel
      title="Sessions ended by each restart" span={6} live={week} source="tm8’s record of each time it started, and the sessions that ended with the one before."
      sub={`${count(restarts.length, 'restart')} in the last 7 days, ${count(ended, 'session')} in every Space together.${back ? ` ${cameBack(back)}.` : ''}${leavesOut(unknown)}${restarts.length > rows.length ? ` The newest ${rows.length}.` : ''}`}
      legend={COST.filter((c) => rows.some((r) => r.value !== null && cost(r.value) === c)).map((c) => ({ label: c.label, hue: c.hue }))} none={restarts.length === 0 && 'tm8 did not restart in the last 7 days.'}
    >
      <HBars label="Sessions ended by each server restart" rows={rows} what="Restart" value="Sessions ended" also="Why" />
    </Panel>
  );
}

/* ------------------------------------------------------------------- curves */

const HOUR = 3_600_000;
/** Whole hours for the axis: about four on a day, so a label never stands on its neighbour. */
function hoursOf(from: number, to: number): { at: number; label: string }[] {
  const step = Math.max(1, Math.round((to - from) / HOUR / 4));
  const first = new Date(from);
  first.setMinutes(60, 0, 0);
  const out: { at: number; label: string }[] = [];
  for (let t = first.getTime(); t <= to; t += step * HOUR) out.push({ at: t, label: clockTime(t) });
  return out;
}

function Curves({ data, title, sub, source, series, unit, max }: {
  data: TelemetryServer; title: string; sub: string; source: string; unit: string; max?: number;
  series: readonly { name: string; hue: Hue; of: TelemetrySeries; fill?: boolean }[];
}) {
  const lines: LineSeries[] = series.map(({ name, hue, of, fill }) => ({ name, hue, values: of.values, ...(fill ? { fill } : {}) }));
  const recorded = lines.some((l) => l.values.some((v) => v !== null));
  const [from, to] = [instant(data.period.from), instant(data.period.to)];
  return (
    <Panel title={title} sub={sub} source={source} span={6} legend={lines.map(({ name, hue }) => ({ label: name, hue }))} missing={!recorded && 'tm8 has no readings from the last 24 hours.'}>
      <Lines
        label={title} series={lines} at={data.times.map(instant)} domain={[from, to]} ticks={hoursOf(from, to)} when={(at) => when(at)} unit={unit} what="From" {...(max ? { max } : {})}
      />
    </Panel>
  );
}

/* ------------------------------------------------------------------- errors */

/** The steps of the read are minutes wide. A count is easier to read by the hour. */
function hourly(times: readonly string[], series: readonly (readonly (number | null)[])[]): { hours: number[]; sums: (number | null)[][] } {
  const hourOf = (at: string) => new Date(instant(at)).setMinutes(0, 0, 0);
  const hours = [...new Set(times.map(hourOf))];
  const sums = series.map((values) => hours.map((h) => {
    const known = values.filter((v, i): v is number => v !== null && hourOf(times[i]!) === h);
    return known.length ? known.reduce((n, v) => n + v, 0) : null;
  }));
  return { hours, sums };
}

function Errors({ data }: { data: TelemetryServer }) {
  const kinds = [
    ['Database', 'red', data.errors.database], ['Timed out', 'amber', data.errors.timedOut], ['Refused', 'violet', data.errors.refused], ['Other', 'slate', data.errors.other],
  ] as const;
  const { hours, sums } = hourly(data.times, kinds.map(([, , s]) => s.values));
  const series = kinds.map(([name, hue], i) => ({ name, hue, values: sums[i]! }));
  return (
    <Panel
      title="Errors by type" sub="Requests that failed, by the hour. Refused means tm8 said no to the caller." span={6} source="tm8’s own count of the requests it answered."
      legend={series.map(({ name, hue }) => ({ label: name, hue }))} missing={series.every((s) => s.values.every((v) => v === null)) && 'tm8 has no count of the requests of the last 24 hours.'}
    >
      <StackedBars label="Errors by type, by the hour" what="Hour" height={232} totals={false} series={series} categories={hours.map((h) => ({ label: clockTime(h), short: String(new Date(h).getHours()).padStart(2, '0'), long: when(h) }))} />
    </Panel>
  );
}

/* --------------------------------------------------------------------- jobs */

function Jobs({ data }: { data: TelemetryServer }) {
  const now = useNow();
  // What failed last time first, then what has failed before, then the rest by name.
  const jobs = [...data.jobs].sort((a, b) => Number(b.lastRunFailed) - Number(a.lastRunFailed) || b.failures - a.failures || jobName(a.name).localeCompare(jobName(b.name)));
  return (
    <Panel
      title="Background jobs" sub={`What tm8 does by itself. Counted since ${when(data.jobsSince)}.`} span={12} source="tm8’s scheduler: the runs of each job, kept over a restart."
      none={jobs.length === 0 && 'No job is registered on this server.'}
    >
      <DataTable
        label="Background jobs" first={8}
        columns={[{ label: 'Job' }, { label: 'Last run', figures: true }, { label: 'Runs', figures: true, align: 'right' }, { label: 'Failures', figures: true, align: 'right' }, { label: 'State' }]}
        rows={jobs.map((j) => ({ key: j.name, cells: [jobName(j.name), j.lastRunAt ? relTime(j.lastRunAt, now) : 'Never', num(j.runs), num(j.failures), jobState(j)] }))}
      />
    </Panel>
  );
}

export function ServerPage({ reads }: { reads: ObserveReads }) {
  const day = useLive(reads.server, 1, HALF_A_MINUTE);
  const week = useLive(reads.server, 7, FIVE_MINUTES);
  return (
    // What is wrong is told from this page's own reading, as the line below the head is, and not from Overview's.
    <LivePage page="server" live={day} trouble={(data) => roomLine(data.machine).word || undefined}>
      {(data) => (
        <>
          <NeedList needs={[roomLine(data.machine), restartLine(data.comeBack)]} />
          <PanelGrid>
            <RightNow machine={data.machine} />
            <RestartCost week={week} />
            <Curves
              data={data} title="CPU, memory and swap" sub="The last 24 hours." unit="%" max={100} source="A reading of the machine every 15 seconds, averaged for each step."
              series={[{ name: 'CPU', hue: 'orange', of: data.cpuPercent, fill: true }, { name: 'Memory', hue: 'teal', of: data.memoryPercent }, { name: 'Swap', hue: 'red', of: data.swapPercent }]}
            />
            <Curves
              data={data} title="How fast tm8 answers" sub="Milliseconds. Half of the requests are faster than the lower line, 95% are faster than the upper one." unit=" ms" source="The time tm8 took for each request, counted each minute."
              series={[{ name: 'Slow requests', hue: 'magenta', of: data.slowMs, fill: true }, { name: 'Typical request', hue: 'blue', of: data.typicalMs }]}
            />
            <Errors data={data} />
            <Jobs data={data} />
          </PanelGrid>
        </>
      )}
    </LivePage>
  );
}
