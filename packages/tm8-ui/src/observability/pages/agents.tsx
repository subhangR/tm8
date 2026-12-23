/** AGENTS. What are my agents doing, and how do they behave? */
import type { TelemetrySessionList } from '@tm8/contract';
import { useNow } from '../../kit/time';
import { Flow, HBars, HStack, num, type Hue } from '../charts';
import { DataTable, LivePage, Panel, PanelGrid, useDoors } from '../panels/parts';
import { useLive, type ObserveReads } from '../reads';
import { RESULTS, compact, count, instant, lasted, modelName, percent, resultsIn, since, sum, workId, workName } from '../words';

const nothing = (data: TelemetrySessionList): string => `No agent session started ${since(data.period)}.`;

/** Rows past the first `most` are one row, so a Space with forty projects is still a picture. */
function fold<T>(rows: readonly T[], most: number, join: (rest: readonly T[]) => T): T[] {
  return rows.length > most ? [...rows.slice(0, most - 1), join(rows.slice(most - 1))] : [...rows];
}
const added = (all: readonly TelemetrySessionList['byWork'][number]['results'][]) =>
  Object.fromEntries(RESULTS.map((r) => [r.id, all.reduce((n, counts) => n + counts[r.id], 0)])) as TelemetrySessionList['byWork'][number]['results'];

function ByWork({ data }: { data: TelemetrySessionList }) {
  const rows = fold(
    data.byWork.map((w) => ({ key: workId(w.work), label: workName(w.work), values: w.results })), 10,
    (rest) => ({ key: 'rest', label: `${rest.length} smaller ones`, values: added(rest.map((r) => r.values)) }),
  );
  const keys = resultsIn(rows.map((r) => r.values));
  return (
    <Panel
      title="How each kind of work ends" sub={`Sessions that started ${since(data.period)}. An assistant is meant to stay up, so every restart cuts it off.`} span={7}
      source="How each session ended, grouped by what it was: a chat bridge, a loop, or the project it worked in."
      legend={keys.map((k) => ({ label: k.name, hue: k.hue }))} none={data.started === 0 && nothing(data)}
    >
      <HStack label="Results by kind of work" rows={rows} keys={keys} what="Kind of work" />
    </Panel>
  );
}

function LiveNow({ data }: { data: TelemetrySessionList }) {
  const { openSession } = useDoors();
  const now = useNow();
  return (
    <Panel
      title="Live now" sub={`${count(data.live.length, 'session')} ${data.live.length === 1 ? 'is' : 'are'} running at this moment.`} span={5}
      source="Sessions with a running process at this moment."
      none={data.live.length === 0 && 'No agent is running at this moment.'}
      note="No agent tool tells tm8 what it is doing yet, so every state reads No signal."
    >
      <DataTable
        label="Live now" first={8}
        columns={[{ label: 'Agent' }, { label: 'Model' }, { label: 'Up for', figures: true }, { label: 'State' }]}
        rows={data.live.map((s) => ({
          key: s.id,
          cells: [{ text: s.title ?? 'A session without a name', open: () => openSession(s.id) }, modelName(s.model), lasted(now - instant(s.startedAt)), { hue: 'slate', text: 'No signal' }],
        }))}
      />
    </Panel>
  );
}

const MODEL_HUES: readonly Hue[] = ['blue', 'teal', 'violet', 'amber', 'magenta', 'orange', 'green', 'slate'];

function ModelResult({ data }: { data: TelemetrySessionList }) {
  // Two sizes of one model are one model here.
  const byName = new Map<string, TelemetrySessionList['byWork'][number]['results'][]>();
  for (const m of data.byModel) byName.set(modelName(m.model), [...(byName.get(modelName(m.model)) ?? []), m.results]);
  const models = fold(
    [...byName].map(([name, all]) => ({ name, results: added(all) })).sort((a, b) => sum(b.results) - sum(a.results)), MODEL_HUES.length,
    (rest) => ({ name: `${rest.length} other models`, results: added(rest.map((m) => m.results)) }),
  );
  const to = resultsIn(models.map((m) => m.results));
  const links = models.flatMap((m, i) => to.flatMap((r, j) => (m.results[r.id] > 0 ? [[i, j, m.results[r.id]] as const] : [])));
  return (
    <Panel
      title="Model to result" sub="Follow a model on the left to how its sessions ended." span={6} source="The model each session ran, and how it ended."
      note="Restarts hit long sessions hardest, so do not read this as a model score." none={data.started === 0 && nothing(data)}
    >
      <Flow label="Flow from model to how the session ended" unit="sessions" fromHead="Model" from={models.map((m, i) => ({ name: m.name, hue: MODEL_HUES[i]! }))} to={to} links={links} />
    </Panel>
  );
}

/** The colour of a bar says how full the agent was: every further step re-reads all of it. */
const BANDS: readonly { over: number; hue: Hue; label: string }[] = [
  { over: 600_000, hue: 'red', label: 'Over 600k' },
  { over: 500_000, hue: 'orange', label: 'Over 500k' },
  { over: 300_000, hue: 'teal', label: 'Over 300k' },
  { over: -1, hue: 'green', label: '300k or less' },
];

function Context({ data }: { data: TelemetrySessionList }) {
  const { toSession } = useDoors();
  const fullest = data.items
    .flatMap((s) => (s.contextTokens.value === null ? [] : [{ s, tokens: s.contextTokens.value }]))
    .sort((a, b) => b.tokens - a.tokens).slice(0, 10);
  const band = (tokens: number) => BANDS.find((b) => tokens > b.over)!;
  const rows = fullest.map(({ s, tokens }) => ({
    label: s.title ?? 'A session without a name', value: tokens, hue: band(tokens).hue, text: compact(tokens), exact: `${num(tokens)} tokens`, ...toSession(s.id),
    ...(s.contextWindow.value === null ? {} : { note: `${percent(tokens, s.contextWindow.value)}% of the ${compact(s.contextWindow.value)} that fit` }),
  }));
  // Only the newest sessions come one by one. The fullest of them may not be the fullest of all.
  const all = data.started <= data.items.length;
  const which = fullest.length === 1 ? 'the one session' : `the ${fullest.length} fullest${all ? ' sessions' : ''}`;
  return (
    <Panel
      title="How full the agent was at the end" sub={`Tokens in context at the last step: ${which} ${all ? since(data.period) : `of the newest ${num(data.items.length)} sessions`}.`} span={6}
      source="The last step of each session’s transcript, read when the session ends."
      legend={BANDS.filter((b) => rows.some((r) => r.hue === b.hue)).map((b) => ({ label: b.label, hue: b.hue }))}
      note="Every tool call re-reads the whole context. At 600,000 tokens, one more command costs another 600,000 cached tokens."
      none={data.started === 0 && nothing(data)} missing={fullest.length === 0 && 'tm8 reads this when a session ends, and has it for none of these.'}
    >
      <HBars label="Context in use at the end of the fullest sessions" rows={rows} what="Session" value="In context at the end" />
    </Panel>
  );
}

export function AgentsPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const sessions = useLive(reads.sessions, null);
  return (
    <LivePage page="agents" live={sessions} trouble={trouble}>
      {(data) => (
        <PanelGrid>
          <ByWork data={data} />
          <LiveNow data={data} />
          <ModelResult data={data} />
          <Context data={data} />
        </PanelGrid>
      )}
    </LivePage>
  );
}
