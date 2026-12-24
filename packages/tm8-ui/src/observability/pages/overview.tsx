/** OVERVIEW. Is anything wrong, and what should I look at first? */
import { useMemo } from 'react';
import type { TelemetryAlertList, TelemetryOverview, TelemetryRestart, TelemetrySession, TelemetrySessionList } from '@tm8/contract';
import { shortDate } from '../../kit/time';
import { DotGrid, Donut, StackedBars, Timeline, num, squareIs, type NumberTable, type TimelineSpan } from '../charts';
import { cameBack, costOf, needsOf, type Need } from '../needs';
import { LivePage, NeedList, Panel, PanelGrid, Tiles, useDoors, type Door, type Tile } from '../panels/parts';
import { FIVE_MINUTES, useLive, type Live, type ObserveReads } from '../reads';
import {
  RESULTS, compact, count, dayName, dayNumber, instant, lasted, missingWords, modelName, money, percent, readAt, restartWhy, resultOf, resultsIn, since, when, workId, workName,
} from '../words';

/* ------------------------------------------------------------ what needs a look */

function Needs({ data, alerts }: { data: TelemetryOverview; alerts: Live<TelemetryAlertList> }) {
  const { openPage, openTasks, canOpen } = useDoors();
  // Each fact leads to the page that shows it. Without the right to see the server, a restart leads to what it ended.
  const door: Record<Need['id'], Door> = {
    restarts: canOpen('server') ? { text: 'See restarts', open: () => openPage('server') } : { text: 'See agents', open: () => openPage('agents') },
    room: { text: 'See server', open: () => openPage('server') },
    tasks: { text: 'See tasks', open: openTasks },
    alerts: { text: 'See alerts', open: () => openPage('alerts') },
  };
  const needs = needsOf(data, alerts.data).map((n) => ({ ...n, id: n.id as string, door: door[n.id] }));
  // "Nothing" also says that no alert is open, so it waits for them, and those of an hour ago do not say it.
  if (alerts.failure) needs.push({ id: 'unread', hue: 'slate', lead: `The alerts could not be read${alerts.data ? ` since ${readAt(alerts.data.period.to)}` : ''}.`, rest: '', word: '', door: door.alerts });
  if (needs.length > 0) return <NeedList needs={needs} />;
  return alerts.data
    ? <NeedList needs={[{ id: 'none', hue: 'green', lead: 'Nothing needs a look.', rest: ' No session was lost in a restart, every task marked working has a live agent and no alert is open.' }]} />
    : <p className="ob-loading" role="status">Reading the alerts…</p>;
}

/* ------------------------------------------------------------------------ tiles */

function tilesOf({ period, sessions: { started, results }, restarts, loops, dearestChat, machine }: TelemetryOverview): Tile[] {
  // Restarts, manual stops and live sessions say nothing about how well an agent did.
  const judged = started - results.restart - results.stopped - results.live;
  // The sessions that restarts ended in the period, whenever those began: the count of the line above.
  const { cut, ended, back, lost, unknown } = costOf(restarts);
  const uncounted = ended === 0 && unknown > 0;
  const cost = dearestChat?.costUsd;
  const noSwap = machine?.swapTotalBytes.value === 0;
  const swap = machine && machine.swapUsedBytes.value !== null && machine.swapTotalBytes.value !== null
    ? percent(machine.swapUsedBytes.value, machine.swapTotalBytes.value) : null;
  const memory = machine && machine.memoryUsedBytes.value !== null && machine.memoryTotalBytes.value !== null
    ? `Memory is at ${percent(machine.memoryUsedBytes.value, machine.memoryTotalBytes.value)}%` : 'Memory is not recorded';
  return [
    { hue: 'blue', big: compact(started), label: started === 1 ? 'session started' : 'sessions started', sub: since(period), to: 'agents' },
    { hue: 'green', big: compact(results.finished), label: 'finished', sub: `Of ${count(judged, 'session')}, leaving out restarts, manual stops and live ones`, to: 'agents' },
    {
      hue: 'red', big: uncounted ? 'Not recorded' : compact(lost), words: uncounted, label: 'lost in restarts',
      sub: cut ? `In ${count(cut, 'server restart')}${back ? `, ${cameBack(back)}` : ''}${unknown ? `, ${unknown} more not recorded` : ''}` : unknown ? `In ${count(unknown, 'server restart')}` : 'No restart ended a session', to: 'server',
    },
    loops.on === 0
      ? { hue: 'amber', big: '0', label: 'loops switched on', sub: 'A loop starts work on a schedule', to: 'delivery' }
      : { hue: 'amber', big: `${loops.neverRan} of ${loops.on}`, label: 'loops never ran', sub: loops.failing ? `${count(loops.failing, 'loop')} failed three times in a row` : 'None keeps failing', to: 'delivery' },
    !dearestChat || !cost
      ? { hue: 'violet', big: '0', label: 'chats with an answer', sub: since(period), to: 'tokens' }
      : {
        hue: 'violet', big: cost.value === null ? missingWords(cost) : money(cost.value), words: cost.value === null, label: 'for one chat',
        sub: `${count(dearestChat.answers, 'answer')}, as the provider reported it`, to: 'tokens',
      },
    ...(machine ? [{
      hue: 'teal' as const, big: noSwap ? 'No swap' : swap === null ? 'Not recorded' : `${swap}%`, words: noSwap || swap === null, label: noSwap ? 'on this machine' : 'of swap in use',
      sub: memory, to: 'server' as const,
    }] : []),
  ];
}

/* -------------------------------------------------------------- every agent, in time */

/** More lanes than this and the chart is a list. The smallest ones share the last lane. */
const MOST_LANES = 9;
const REST = 'rest';

function lanesOf(items: readonly TelemetrySession[]): { lanes: { id: string; name: string }[]; laneOf: (s: TelemetrySession) => string } {
  const groups = new Map<string, { id: string; name: string; n: number }>();
  for (const s of items) {
    const id = workId(s.work);
    const g = groups.get(id) ?? { id, name: workName(s.work), n: 0 };
    g.n += 1;
    groups.set(id, g);
  }
  const sorted = [...groups.values()].sort((a, b) => b.n - a.n);
  const kept = sorted.length > MOST_LANES ? sorted.slice(0, MOST_LANES - 1) : sorted;
  const folded = sorted.length - kept.length;
  const ids = new Set(kept.map((g) => g.id));
  return {
    lanes: [...kept.map(({ id, name }) => ({ id, name })), ...(folded ? [{ id: REST, name: `${folded} smaller ones` }] : [])],
    laneOf: (s) => (ids.has(workId(s.work)) ? workId(s.work) : REST),
  };
}

const HOUR = 3_600_000;
/** The restart that ended a session: the one nearest to its end, if there is one within the hour. */
function cutBy(s: TelemetrySession, restarts: readonly TelemetryRestart[]): number | undefined {
  if (s.result !== 'restart' || s.endedAt === null) return undefined;
  const end = instant(s.endedAt);
  const near = restarts.map((r) => instant(r.at)).sort((a, b) => Math.abs(a - end) - Math.abs(b - end))[0];
  return near !== undefined && Math.abs(near - end) <= HOUR ? near : undefined;
}

/** The midnights within the period, in the reader's own days. */
function midnights(from: number, to: number): number[] {
  const out: number[] = [];
  const day = new Date(from);
  day.setHours(24, 0, 0, 0);
  for (; day.getTime() < to; day.setDate(day.getDate() + 1)) out.push(day.getTime());
  return out;
}

/** How long a session ran, up to `now` when it still does. Null for one that never began. */
const ranFor = (s: TelemetrySession, now: number): number | null => (s.result === 'never_launched' ? null : (s.endedAt ? instant(s.endedAt) : now) - instant(s.startedAt));

/** The table of the sessions behind the timeline. */
function tableOf({ items, period }: TelemetrySessionList): NumberTable {
  const now = instant(period.to);
  return {
    caption: 'Sessions',
    columns: [{ label: 'Session' }, { label: 'Kind of work' }, { label: 'Model' }, { label: 'Started' }, { label: 'Ran', align: 'right' }, { label: 'How it ended' }],
    rows: items.map((s) => {
      const time = ranFor(s, now);
      return [s.title ?? 'A session without a name', workName(s.work), modelName(s.model), when(s.startedAt), time === null ? '' : lasted(time), resultOf(s.result).name];
    }),
  };
}

/** The timeline: its bars, its lanes and the restarts that cross them. */
function fleetOf(list: TelemetrySessionList, restarts: readonly TelemetryRestart[], { toPage, toSession }: ReturnType<typeof useDoors>) {
  // The read gives the newest ones. With more than it gives, the axis begins at the oldest of them: a week that looks
  // empty until Saturday would say that nothing ran.
  const oldest = list.items[list.items.length - 1];
  const all = !oldest || list.started <= list.items.length;
  const from = instant(all ? list.period.from : oldest.startedAt);
  // One with no number may have ended some, so it is marked too.
  const cuts = restarts.filter((r) => r.sessionsEnded.value !== 0 && instant(r.at) >= from);
  const { lanes, laneOf } = lanesOf(list.items);
  const now = instant(list.period.to);
  const spans = list.items.map((s): TimelineSpan => {
    const result = resultOf(s.result);
    const time = ranFor(s, now);
    const cutAt = cutBy(s, cuts);
    return {
      key: s.id, lane: laneOf(s), start: instant(s.startedAt), end: s.endedAt ? instant(s.endedAt) : null, hue: result.hue, ...toSession(s.id),
      ...(cutAt === undefined ? {} : { cutAt }),
      tip: {
        title: s.title ?? 'A session without a name', rows: [{ hue: result.hue, label: result.name }],
        note: `${modelName(s.model)}. Started ${when(s.startedAt)}${time === null ? '' : s.endedAt ? `, ran ${lasted(time)}` : `, up for ${lasted(time)}`}.`,
      },
    };
  });
  const markers = cuts.map((r) => ({
    at: instant(r.at), count: r.sessionsEnded.value, ...toPage('server'),
    tip: {
      title: 'Server restart', note: [when(r.at), restartWhy(r)].filter(Boolean).join('. '),
      rows: [
        { hue: 'red' as const, label: r.sessionsEnded.value === null ? 'What it ended is not recorded' : `${count(r.sessionsEnded.value, 'session')} ended` },
        ...(r.cameBack ? [{ hue: 'green' as const, label: cameBack(r.cameBack) }] : []),
      ],
    },
  }));
  const table: NumberTable = {
    caption: 'Server restarts', columns: [{ label: 'Server restart' }, { label: 'Why' }, { label: 'Sessions ended', align: 'right' }],
    rows: cuts.map((r) => [when(r.at), restartWhy(r) || 'Server admins only', r.sessionsEnded.value ?? missingWords(r.sessionsEnded)]),
  };
  const ticks = [from, ...midnights(from, now)].map((t) => ({ at: t, label: shortDate(t), short: String(new Date(t).getDate()) }));
  return { all, cuts, table, axis: { lanes, spans, markers, ticks, domain: [from, now] as const } };
}

function Fleet({ live, data: { period, restarts } }: { live: Live<TelemetrySessionList>; data: TelemetryOverview }) {
  const doors = useDoors();
  const list = live.data;
  // Up to five hundred bars and as many rows. They are made for a new answer, and not because the page is drawn again.
  const fleet = useMemo(() => list && fleetOf(list, restarts, doors), [list, restarts, doors]);
  const table = useMemo(() => list && tableOf(list), [list]);
  const frame = { source: 'The start and the end tm8 records for every session, and its record of each start of the server.', span: 12 as const };
  if (!list || !fleet || !table) return <Panel {...frame} title={`Every agent ${since(period)}`} live={live} />;

  const { all, cuts } = fleet;
  return (
    <Panel
      {...frame} title={all ? `Every agent ${since(period)}` : `The newest ${num(list.items.length)} agents`} live={live} legend={RESULTS.filter((r) => list.items.some((s) => s.result === r.id)).map((r) => ({ label: r.name, hue: r.hue }))}
      sub={`${all ? '' : `The newest ${num(list.items.length)} of ${count(list.started, 'session')} ${since(list.period)}. `}Each bar is one session. A red line is a server restart, and its number is how many sessions it ended.${cuts.some((r) => r.sessionsEnded.value === null) ? ' With a question mark that is not recorded.' : ''}`}
      none={list.items.length === 0 && `No agent session started ${since(list.period)}.`}
    >
      <Timeline
        label={`Timeline of ${count(list.items.length, 'agent session')}, with ${count(cuts.length, 'server restart')} marked`}
        {...fleet.axis} tables={[fleet.table, table]} laneHead="Kind of work" countHead="Sessions"
      />
    </Panel>
  );
}

/* ------------------------------------------------------------------- the other three */

function Endings({ data }: { data: TelemetryOverview }) {
  const { toPage } = useDoors();
  const { started, results } = data.sessions;
  const leads: Partial<Record<(typeof RESULTS)[number]['id'], object>> = { restart: toPage('server'), login_revoked: toPage('security'), live: toPage('agents') };
  return (
    <Panel
      title="How sessions ended" span={4}
      sub={`${started === 1 ? 'The one session' : `The ${num(started)} sessions`} that started ${since(data.period)}. A restart can also end an older one.`}
      source="How each session ended, as tm8 recorded it. A crash in the same moment as a server restart counts as the restart."
      legend={resultsIn([results]).map((r) => ({ label: r.name, hue: r.hue, count: results[r.id] }))} none={started === 0 && `No agent session started ${since(data.period)}.`}
    >
      <Donut
        label="How sessions ended" unit="sessions" what="How it ended" big={compact(results.finished)} small={`of ${compact(started)} finished`}
        slices={RESULTS.map((r) => ({ name: r.name, value: results[r.id], hue: r.hue, ...leads[r.id] }))}
      />
    </Panel>
  );
}

function PerDay({ data }: { data: TelemetryOverview }) {
  const { started, byDay } = data.sessions;
  const unknown = byDay.some((d) => d.results.unknown > 0);
  const series = [
    { name: 'Finished', hue: 'green' as const, values: byDay.map((d) => d.results.finished) },
    { name: 'Stopped or live', hue: 'slate' as const, values: byDay.map((d) => d.results.stopped + d.results.live) },
    { name: 'Lost in a restart', hue: 'red' as const, values: byDay.map((d) => d.results.restart) },
    { name: 'Other failure', hue: 'orange' as const, values: byDay.map((d) => d.results.crashed + d.results.login_revoked + d.results.never_launched) },
    ...(unknown ? [{ name: resultOf('unknown').name, hue: resultOf('unknown').hue, values: byDay.map((d) => d.results.unknown) }] : []),
  ];
  return (
    <Panel
      title="Sessions per day" sub="By the day they started. Days are counted in UTC." span={5} md={6} source="The start and the end tm8 records for every session."
      legend={series.map(({ name, hue }) => ({ label: name, hue }))} none={started === 0 && `No agent session started ${since(data.period)}.`}
    >
      <StackedBars label="Sessions per day by result" what="Day" series={series} categories={byDay.map((d) => ({ label: dayNumber(d.day), long: dayName(d.day) }))} />
    </Panel>
  );
}

function WorkingTasks({ data: { tasks } }: { data: TelemetryOverview }) {
  const { openTasks } = useDoors();
  const alone = tasks.working - tasks.withLiveAgent;
  const each = squareIs(tasks.working);
  const go = { name: 'the tasks', open: openTasks };
  return (
    <Panel
      title="Tasks marked working" sub={`${each === 1 ? 'One square is one task' : `One square is ${each} tasks`}. Blue has a live agent.`} span={3}
      source="Tasks with the status working, and the sessions that are live on them at this moment."
      legend={[{ label: 'Live agent', hue: 'blue', count: tasks.withLiveAgent }, { label: 'No live agent', hue: 'violet', count: alone, soft: true }]}
      none={tasks.working === 0 && 'No task is marked working.'}
    >
      <DotGrid
        label={`${tasks.withLiveAgent} of ${count(tasks.working, 'task')} marked working have a live agent`} unit="tasks"
        groups={[{ name: 'Live agent', count: tasks.withLiveAgent, hue: 'blue', strong: true, go }, { name: 'No live agent', count: alone, hue: 'violet', go }]}
      />
    </Panel>
  );
}

export function OverviewPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const overview = useLive(reads.overview, null);
  const sessions = useLive(reads.sessions, null, FIVE_MINUTES);
  const alerts = useLive(reads.alerts, null);
  return (
    <LivePage page="overview" live={overview} trouble={trouble}>
      {(data) => (
        <>
          <Needs data={data} alerts={alerts} />
          <Tiles tiles={tilesOf(data)} />
          <PanelGrid>
            <Fleet live={sessions} data={data} />
            <Endings data={data} />
            <PerDay data={data} />
            <WorkingTasks data={data} />
          </PanelGrid>
        </>
      )}
    </LivePage>
  );
}
