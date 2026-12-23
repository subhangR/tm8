/** DELIVERY. Is work moving, and where does it stop? */
import type { TelemetryDelivery } from '@tm8/contract';
import { Donut, HBars, HStack, num, type Hue } from '../charts';
import { DataTable, LivePage, Panel, PanelGrid, useDoors, type Chip } from '../panels/parts';
import { useLive, type ObserveReads } from '../reads';
import { LOOP_STATES, compact, count, missingWords, percent, since, when } from '../words';

const CHECKS = [
  { id: 'unknown', name: 'No check seen', hue: 'red' },
  { id: 'failing', name: 'Failing', hue: 'orange' },
  { id: 'pending', name: 'Still running', hue: 'amber' },
  { id: 'passing', name: 'Passing', hue: 'green' },
] as const satisfies readonly { id: keyof TelemetryDelivery['pullRequests'][number]['checks']; name: string; hue: Hue }[];

function PullRequests({ data: { period, pullRequests } }: { data: TelemetryDelivery }) {
  const total = pullRequests.reduce((n, r) => n + r.total, 0);
  const unread = pullRequests.reduce((n, r) => n + r.checks.unknown, 0);
  const rows = [...pullRequests].sort((a, b) => b.total - a.total).slice(0, 10).map((r) => ({ label: r.repo ?? 'Other Spaces', values: r.checks }));
  const keys = CHECKS.filter((c) => rows.some((r) => r.values[c.id] > 0));
  return (
    <Panel
      title="Pull requests and their checks" span={6} source="The pull requests tm8 follows, and the last answer it got about the checks of each."
      sub={`${num(total)} ${total === 1 ? 'is' : 'are'} open or changed ${since(period)}.${unread ? ` For ${num(unread)} of them tm8 has seen no check.` : ''}${pullRequests.length > rows.length ? ` The ${rows.length} busiest repositories.` : ''}`}
      legend={keys.map((k) => ({ label: k.name, hue: k.hue }))} none={total === 0 && `No pull request is open or changed ${since(period)}.`}
      note={unread > 0 && 'An agent is not told when a check fails that tm8 does not see. A repository has to be connected for that.'}
    >
      <HStack label="Pull requests by repository and state of their checks" rows={rows} keys={keys} what="Repository" />
    </Panel>
  );
}

type Loop = TelemetryDelivery['loops'][number];
/** It has not run and was not due yet. The server calls it fine, because nothing is wrong: there is nothing to judge. */
const isNew = (l: Loop): boolean => l.state === 'fine' && l.recent.runs === 0;
const NEW: Chip = { hue: 'blue', text: 'New' };

/** What a loop's state means, in the numbers it was worked out from. */
function loopStory(l: Loop): string {
  const nobody = l.canRun ? '' : ' tm8 has nobody to run it as.';
  const { runs, finished } = l.recent;
  if (isNew(l)) return `Has not run yet.${l.nextRunAt ? ` Due ${when(l.nextRunAt)}.` : ''}${nobody}`;
  switch (l.state) {
    case 'never_ran': return `It was due and has not run once.${nobody}`;
    case 'at_risk': return `${l.nextRunAt ? `Due ${when(l.nextRunAt)}.` : 'Not due yet.'}${nobody}`;
    case 'failing': return `None of its last ${Math.min(3, runs)} runs finished.${nobody}`;
    default: return `Finished ${finished} of its last ${count(runs, 'run')}.${nobody}`;
  }
}

function Loops({ data: { loops } }: { data: TelemetryDelivery }) {
  const { openEntity } = useDoors();
  return (
    <Panel title="Loops" sub={`${count(loops.length, 'loop')} ${loops.length === 1 ? 'is' : 'are'} switched on, the worst first.`} span={6} source="The loops that are switched on, and the last seven runs of each." none={loops.length === 0 && 'No loop is switched on.'}>
      <DataTable
        label="Loops" first={8} columns={[{ label: 'Loop' }, { label: 'What happened' }, { label: 'State', quiet: true }]}
        rows={loops.map((l) => ({ key: l.loop.id, cells: [{ text: l.loop.title ?? 'A loop without a name', open: () => openEntity(l.loop.id, 'loop') }, loopStory(l), isNew(l) ? NEW : LOOP_STATES[l.state]] }))}
      />
    </Panel>
  );
}

function Proof({ data: { doneTasks: d } }: { data: TelemetryDelivery }) {
  const slices = ([['All criteria ticked', d.allTicked, 'green'], ['Some still open', d.someOpen, 'red'], ['No criteria set', d.noCriteria, 'amber']] as const).map(([name, value, hue]) => ({ name, value, hue }));
  return (
    <Panel
      title="Done tasks with proof" sub={d.total === 1 ? 'The one task ever marked done.' : `All ${count(d.total, 'task')} ever marked done.`} span={5} md={6} source="The criteria on every task marked done, whenever that was."
      legend={slices.filter((s) => s.value > 0).map((s) => ({ label: s.name, hue: s.hue, count: s.value }))} none={d.total === 0 && 'No task is marked done.'}
    >
      <Donut label="Done tasks with and without proof" unit="tasks" what="Done tasks" big={`${percent(d.allTicked, d.total)}%`} small={`of ${compact(d.total)} have proof`} slices={slices} />
    </Panel>
  );
}

function LeadTime({ data: { period, leadTime: t } }: { data: TelemetryDelivery }) {
  const row = (label: string, hours: typeof t.buildHours, hue: Hue) => ({
    label, value: hours.value, hue, text: hours.value === null ? '' : `${num(Math.round(hours.value * 10) / 10)} h`, ...(hours.value === null ? { missing: missingWords(hours) } : {}),
  });
  return (
    <Panel
      title="Time from start to merged" span={7} md={6} source="When each session started, when its pull request was opened and when it was merged, as tm8 saw them."
      sub={`The middle value over the ${count(t.pullRequests, 'pull request')} merged ${since(period)}.`} none={t.pullRequests === 0 && `tm8 saw no pull request merged ${since(period)}.`}
      note="How much of the open time was testing, review, fixing or waiting for a yes is not recorded yet."
    >
      <HBars label="Time from start to merged" what="Part" value="Hours" rows={[row('Start of the session to pull request', t.buildHours, 'blue'), row('Pull request to merge', t.openHours, 'amber')]} />
    </Panel>
  );
}

export function DeliveryPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const delivery = useLive(reads.delivery, null);
  return (
    <LivePage page="delivery" live={delivery} trouble={trouble}>
      {(data) => (
        <PanelGrid>
          <PullRequests data={data} />
          <Loops data={data} />
          <Proof data={data} />
          <LeadTime data={data} />
        </PanelGrid>
      )}
    </LivePage>
  );
}
