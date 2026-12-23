/** ALERTS. What should interrupt me, and what should not? */
import type { TelemetryAlert } from '@tm8/contract';
import { num } from '../charts';
import { DataTable, LivePage, Panel, PanelGrid, type Chip } from '../panels/parts';
import { useLive, type ObserveReads } from '../reads';
import { ALERTS, count, since, when } from '../words';

function stateOf(a: TelemetryAlert): Chip {
  if (a.state.value === 'open') return { hue: 'red', text: 'Open' };
  if (a.state.value === 'quiet') return { hue: 'green', text: 'Quiet' };
  return { hue: 'slate', text: a.state.missing === 'not_allowed' ? 'Server admins only' : 'Not recorded' };
}

/** "10 times, 33 sessions. Last on 21 Dec 20:55." */
function often(a: TelemetryAlert): string {
  const words = ALERTS[a.id];
  if (a.times.value === null) return a.times.missing === 'not_allowed' ? 'It is about the machine, not about this Space' : words.never ?? 'Nothing recorded for it yet';
  if (a.times.value === 0) return 'Not once';
  const n = a.affected.value;
  const touched = !n ? '' : words.chats ? `, ${num(n)} ${n === 1 ? 'session or chat' : 'sessions or chats'}` : `, ${count(n, 'session')}`;
  return `${count(a.times.value, words.one)}${touched}.${a.lastAt ? ` Last on ${when(a.lastAt)}.` : ''}`;
}

export function AlertsPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const alerts = useLive(reads.alerts, null);
  return (
    <LivePage page="alerts" live={alerts} trouble={trouble}>
      {(data) => (
        <PanelGrid>
          <Panel
            title="Twelve alerts" sub={`The third column shows how often each one was true ${since(data.period)}, or how many it is true of now.`} span={12}
            source="The same numbers as the other pages, checked against the limit in the first column." note="tm8 shows these here and tells nobody: sending an alert to Needs you or to WhatsApp is not built yet."
          >
            <DataTable
              label="Alerts" columns={[{ label: 'Alert', strong: true }, { label: 'Area' }, { label: 'How often' }, { label: 'State' }]}
              rows={data.items.map((a) => ({ key: a.id, cells: [ALERTS[a.id].name, ALERTS[a.id].area, often(a), stateOf(a)] }))}
            />
          </Panel>
        </PanelGrid>
      )}
    </LivePage>
  );
}
