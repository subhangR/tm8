/** SECURITY. Who did what, what was refused, and which logins stopped working? For admins of the Space only. */
import type { TelemetrySecurity } from '@tm8/contract';
import { HBars, StackedBars, num, type Hue } from '../charts';
import { Blocks, DataTable, LivePage, Panel, PanelGrid, useDoors, type Chip } from '../panels/parts';
import { useLive, type ObserveReads } from '../reads';
import { STOPS, count, dayName, dayNumber, modelName, refusalName, since, when } from '../words';

function stopped(s: TelemetrySecurity['stops'][number]): string {
  const what = [s.sessions ? `${count(s.sessions, 'session')} ended` : '', s.chats ? `${count(s.chats, 'chat')} could not answer` : ''].filter(Boolean).join(' and ');
  return `${what || 'Nothing was running'}${s.model ? `, on ${modelName(s.model)}` : ''}.`;
}

function Logins({ data }: { data: TelemetrySecurity }) {
  return (
    <Panel
      title="Logins and limits" sub={`What stopped agents ${since(data.period)}.`} span={6} source="How sessions and answers ended, and what the provider said when it refused."
      note="When a provider’s limit ends is not recorded yet." none={data.stops.length === 0 && `No login and no limit stopped an agent ${since(data.period)}.`}
    >
      <DataTable
        label="Logins and limits" columns={[{ label: 'When', figures: true, quiet: true }, { label: 'What', quiet: true }, { label: 'What it stopped', quiet: true }]}
        rows={data.stops.map((s, i) => ({ key: `${s.at}${i}`, cells: [when(s.at), STOPS[s.kind], stopped(s)] }))}
      />
    </Panel>
  );
}

const NOT_KEPT = 'This server does not keep its connector calls that long.';

function ConnectorCalls({ data }: { data: TelemetrySecurity }) {
  const c = data.connectorCalls;
  const series = [
    { name: 'Succeeded', hue: 'green' as const, values: c.succeeded.values }, { name: 'Failed', hue: 'orange' as const, values: c.failed.values }, { name: 'Refused', hue: 'red' as const, values: c.refused.values },
  ];
  return (
    <Panel
      title="Connector calls by result" sub="Calls agents made to outside tools. Days are counted in UTC." span={6} source="tm8’s record of every connector call: its result, never what was in it."
      legend={series.map(({ name, hue }) => ({ label: name, hue }))} none={series.every((s) => s.values.every((v) => v === 0)) && `No agent called an outside tool ${since(data.period)}.`}
      missing={c.days.length > 0 && series.every((s) => s.values.every((v) => v === null)) && NOT_KEPT}
    >
      <StackedBars label="Connector calls by result" what="Day" height={232} totals={false} series={series} categories={c.days.map((d) => ({ label: dayNumber(d), long: dayName(d) }))} />
    </Panel>
  );
}

const REASON_HUES: readonly Hue[] = ['magenta', 'violet', 'red', 'slate'];

function Refusals({ data }: { data: TelemetrySecurity }) {
  // Two codes can mean one thing to a person. They are one row.
  const calls = new Map<string, number>();
  for (const r of data.refusals) calls.set(refusalName(r.reason), (calls.get(refusalName(r.reason)) ?? 0) + r.calls);
  const rows = [...calls].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, n], i) => ({
    label, value: n, hue: REASON_HUES[Math.min(i, REASON_HUES.length - 1)]!, text: num(n), exact: `${count(n, 'call')} refused`,
  }));
  const days = data.connectorCalls.refused.values;
  const recorded = days.filter((n) => n !== null).length;
  return (
    <Panel
      title="Why calls were refused" sub={`Connector calls tm8 refused ${since(data.period)}.`} span={5} source="tm8’s record of every connector call, and its reason for each refusal."
      missing={days.length > 0 && recorded === 0 && NOT_KEPT}
      none={rows.length === 0 && `No connector call was refused ${recorded < days.length ? `on the ${count(recorded, 'day')} that ${recorded === 1 ? 'is' : 'are'} recorded` : since(data.period)}.`}
    >
      <HBars label="Why connector calls were refused" rows={rows} what="Reason" value="Calls refused" />
    </Panel>
  );
}

/** What became of a request. `Done`: tm8 closed it itself, because it was approved, merged or no longer needed. */
const ANSWERS: Readonly<Record<TelemetrySecurity['approvals'][number]['answer'], Chip>> = {
  waiting: { hue: 'amber', text: 'Waiting' }, resolved: { hue: 'green', text: 'Answered' }, done: { hue: 'green', text: 'Done' },
  dismissed: { hue: 'slate', text: 'Dismissed' }, unknown: { hue: 'slate', text: 'Not known' },
};

function Approvals({ data }: { data: TelemetrySecurity }) {
  const { openEntity } = useDoors();
  return (
    <Panel
      title="Approvals" sub={`Requests to approve something ${since(data.period)}, and what became of them.`} span={7} source="Requests to approve that were sent to Needs you."
      note="Deployments are not recorded yet, so none is in this list." none={data.approvals.length === 0 && `Nobody asked for an approval ${since(data.period)}.`}
    >
      <DataTable
        label="Approvals" first={8} columns={[{ label: 'When', figures: true }, { label: 'What' }, { label: 'Asked by' }, { label: 'Answer' }]}
        rows={data.approvals.map((a) => ({
          key: a.id, cells: [when(a.at), { text: a.ask ?? a.entity.title ?? 'A request without words', open: () => openEntity(a.entity.id) }, a.askedBy?.title ?? NOBODY, ANSWERS[a.answer]],
        }))}
      />
    </Panel>
  );
}
const NOBODY = 'Not recorded';

/** The access rules, in words. They are the rules of the reads above, not a setting. */
function WhoSees() {
  return (
    <Panel title="Who can see what" span={12} source="The access rules of these reads. Prompts, file contents and secrets are never part of them.">
      <Blocks
        label="Who can see what"
        blocks={[
          { name: 'Space member', says: [{ text: 'Agents, tokens, delivery and alerts in their own Space' }] },
          { name: 'Space admin', says: [{ text: 'Also this page: logins, connector calls and approvals' }] },
          { name: 'Server admin', says: [{ text: 'Also the page Server, which is about the machine' }] },
        ]}
      />
    </Panel>
  );
}

export function SecurityPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const security = useLive(reads.security, null);
  return (
    <LivePage page="security" live={security} trouble={trouble}>
      {(data) => (
        <PanelGrid>
          <Logins data={data} />
          <ConnectorCalls data={data} />
          <Refusals data={data} />
          <Approvals data={data} />
          <WhoSees />
        </PanelGrid>
      )}
    </LivePage>
  );
}
