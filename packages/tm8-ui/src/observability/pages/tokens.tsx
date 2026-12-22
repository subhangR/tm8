/** TOKENS AND COST. What am I spending, on what, and am I near a limit? */
import type { TelemetryTokens, TelemetryUsage } from '@tm8/contract';
import { Areas, Bars, HBars, num, type Hue } from '../charts';
import { LivePage, Panel, PanelGrid, Tiles, useDoors, type Tile } from '../panels/parts';
import { useLive, type ObserveReads } from '../reads';
import { compact, count, dayName, missingWords, modelName, money, percent, since, when } from '../words';

type Tokens = TelemetryUsage['totals'][number]['tokens'];
const PARTS = ['input', 'cacheRead', 'cacheWrite', 'output'] as const;
/** The parts that were reported, added up. Null: none was. A part that is missing is never a zero in it. */
function sumOf({ value }: Tokens, parts: readonly (keyof TelemetryTokens)[] = PARTS): number | null {
  const known = parts.flatMap((p) => value?.[p] ?? []);
  return known.length > 0 ? known.reduce((n, v) => n + v, 0) : null;
}
const isPartial = ({ value }: Tokens, parts: readonly (keyof TelemetryTokens)[] = PARTS): boolean => value !== null && parts.some((p) => value[p] === null);
/** Why some tokens are not there. A tool that says nothing about its use did not work for free. */
const reason = (t: Tokens): string => (t.value === null ? missingWords(t) : 'Not reported');
/** "17.7M", "at least 17.7M" when a part of it was not reported, or why there is no number. */
function used(t: Tokens): string {
  const sum = sumOf(t);
  return sum === null ? reason(t) : `${isPartial(t) ? 'at least ' : ''}${compact(sum)}`;
}
const tenth = (part: number, whole: number): string => `${(whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0).toFixed(1)}%`;

/* -------------------------------------------------------------------- tiles */

/** What goes into a model: all but what it wrote. */
const INTO = ['input', 'cacheRead', 'cacheWrite'] as const;

function tilesOf({ period, chat, loops, limitsSeen, loginsFailed }: TelemetryUsage): Tile[] {
  const loop = loops[0];
  const into = loop ? sumOf(loop.tokens, INTO) : null;
  const again = chat?.tokens.value?.cacheRead ?? null;
  const wrote = chat?.tokens.value?.output ?? null;
  return [
    ...(chat ? [
      { hue: 'violet' as const, big: chat.costUsd.value === null ? missingWords(chat.costUsd) : money(chat.costUsd.value), words: chat.costUsd.value === null, label: 'the dearest chat', sub: `${count(chat.answers.length, 'answer')}. ${chat.chat.title ?? 'A chat without a name'}` },
      { hue: 'magenta' as const, big: again === null ? reason(chat.tokens) : `${percent(again, sumOf(chat.tokens)!)}%`, words: again === null, label: 're-read from cache', sub: again === null ? 'In that chat' : `${compact(again)} of ${used(chat.tokens)} tokens in that chat` },
      { hue: 'blue' as const, big: wrote === null ? reason(chat.tokens) : compact(wrote), words: wrote === null, label: 'tokens written', sub: 'What its answers actually said' },
    ] : [{ hue: 'violet' as const, big: '0', label: 'chats with an answer', sub: since(period) }]),
    ...(loop ? [{
      hue: 'teal' as const, big: into === null ? reason(loop.tokens) : compact(into), words: into === null, label: into !== null && isPartial(loop.tokens, INTO) ? 'tokens in, or more' : 'tokens in',
      sub: `${loop.loop.title ?? 'A loop without a name'}, ${count(loop.runs, 'run')}`, to: 'delivery' as const,
    }] : []),
    { hue: 'orange', big: num(limitsSeen), label: limitsSeen === 1 ? 'provider limit hit' : 'provider limits hit', sub: since(period), to: 'security' },
    { hue: 'red', big: num(loginsFailed), label: loginsFailed === 1 ? 'login stopped working' : 'logins stopped working', sub: since(period), to: 'security' },
  ];
}

/* ------------------------------------------------------- the dearest chat */

/** Columns stay columns up to about this many. */
const ANSWERS = 24;

function AnswerCost({ data: { period, chat } }: { data: TelemetryUsage }) {
  const { toPage } = useDoors();
  const answers = chat?.answers ?? [];
  const from = Math.max(0, answers.length - ANSWERS);
  const failed = answers.filter((a) => a.failed).length;
  const bars = answers.slice(from).map((a, i) => {
    const broke = a.failed && a.costUsd.value === null;
    return {
      label: String(from + i + 1), caption: when(a.at), value: a.costUsd.value, hue: (a.failed ? 'red' : 'violet') as Hue,
      text: a.costUsd.value === null ? '' : money(a.costUsd.value), ...(broke ? { missing: 'Failed', ...toPage('security') } : a.costUsd.value === null ? { missing: missingWords(a.costUsd) } : {}),
    };
  });
  return (
    <Panel
      title="Cost of each answer in the dearest chat" span={7}
      sub={`${from > 0 ? `The newest ${ANSWERS} of ${count(answers.length, 'answer')}.` : `${count(answers.length, 'answer')}${failed ? `, ${failed} of them failed` : ''}.`} On a subscription this is the list price, not a bill.`}
      source="The cost of each answer, as the agent’s tool reported it." none={!chat && `No chat had an answer ${since(period)}.`}
      missing={answers.length > 0 && answers.every((a) => a.costUsd.value === null && !a.failed) && 'The tool this chat ran on reports no cost.'}
    >
      <Bars label="Cost of each answer in the dearest chat" bars={bars} what="Answer" captionHead="When" value="Cost" />
    </Panel>
  );
}

function TokenSplit({ data: { period, chat } }: { data: TelemetryUsage }) {
  const total = chat ? sumOf(chat.tokens) : null;
  const parts = [
    ['Re-read from cache', 'cacheRead', 'magenta'], ['Written to cache', 'cacheWrite', 'violet'], ['Answers written', 'output', 'blue'], ['New input', 'input', 'teal'],
  ] as const;
  const rows = parts.map(([label, part, hue]) => {
    const value = chat?.tokens.value?.[part] ?? null;
    if (value === null || total === null) return { label, value: null, hue, text: '', missing: 'Not reported' };
    return { label, value, hue, text: tenth(value, total), exact: `${num(value)} tokens`, note: `${tenth(value, total)} of the tokens`, also: tenth(value, total) };
  });
  return (
    <Panel
      title="Where those tokens went" sub={chat && `${count(chat.answers.length, 'answer')} used ${used(chat.tokens)} tokens.`} span={5} source="The tokens of each answer, as the agent’s tool reported them."
      note={`A long chat costs more because every step re-reads what came before.${chat && isPartial(chat.tokens) ? ' The shares are of the parts that were reported.' : ''}`}
      none={!chat && `No chat had an answer ${since(period)}.`} missing={chat && total === null && 'The tool this chat ran on reports no use.'}
    >
      <HBars label="Where the tokens of the dearest chat went" rows={rows} what="Where they went" value="Tokens" also="Share" />
    </Panel>
  );
}

/* --------------------------------------------------------------- everything */

const MODEL_HUES: readonly Hue[] = ['violet', 'blue', 'teal', 'amber', 'magenta', 'orange', 'green', 'slate'];

type PerDay = readonly (number | null)[];
const plus = (a: PerDay, b: PerDay): PerDay => a.map((v, i) => (v === null || b[i] === null ? v ?? b[i]! : v + b[i]!));
const heft = (v: PerDay): number => v.reduce<number>((n, x) => n + (x ?? 0), 0);

/**
 * One layer for each model, the biggest at the bottom. Two sizes of a model are one layer. A model that was counted both
 * ways is two, and past eight the small ones share a layer for each way: a Claude token and a Codex token are never
 * added up.
 */
export function layersOf(byModel: TelemetryUsage['byModel']): { name: string; values: PerDay }[] {
  const merge = (models: TelemetryUsage['byModel'], nameOf: (m: TelemetryUsage['byModel'][number]) => string) => {
    const layers = new Map<string, { name: string; counting: string; values: PerDay }>();
    for (const m of models) {
      const key = `${m.counting} ${nameOf(m)}`;
      const values = layers.get(key) ? plus(layers.get(key)!.values, m.tokens.values) : m.tokens.values;
      layers.set(key, { name: nameOf(m), counting: m.counting, values });
    }
    return [...layers.values()].sort((a, b) => heft(b.values) - heft(a.values));
  };
  const wayOf = (counting: string) => (counting === 'claude' ? 'Claude' : 'Codex');
  let layers = merge(byModel, (m) => modelName(m.model));
  if (layers.length > MODEL_HUES.length) {
    const kept = layers.slice(0, MODEL_HUES.length - 2);
    const isKept = (m: TelemetryUsage['byModel'][number]) => kept.some((k) => k.name === modelName(m.model) && k.counting === m.counting);
    layers = [...kept, ...merge(byModel.filter((m) => !isKept(m)), (m) => `Other models, counted by ${wayOf(m.counting)}`)];
  }
  return layers.map((l) => ({
    name: layers.some((o) => o !== l && o.name === l.name) ? `${l.name}, counted by ${wayOf(l.counting)}` : l.name, values: l.values,
  }));
}

/** Days of the period that have no totals. No sum on this page holds them. */
const gapsIn = ({ days, byModel }: TelemetryUsage): number => (byModel.length === 0 ? 0 : days.filter((_, i) => byModel.every((m) => m.tokens.values[i] === null)).length);

function TokensPerDay({ data }: { data: TelemetryUsage }) {
  const gaps = gapsIn(data);
  const layers = layersOf(data.byModel);
  const series = layers.map((l, i) => ({ name: l.name, hue: MODEL_HUES[i]!, values: l.values.map((v) => (v === null ? null : v / 1e6)) }));
  const unknown = layers.length > 0 && layers.every((l) => l.values.every((v) => v === null));
  const last = data.days.length - 1;
  return (
    <Panel
      title="Tokens per day by model" sub={`Millions of tokens, by the day they were used. Days are counted in UTC.`} span={7}
      source="The use of each session, counted on the day it ended, and of each answer in a chat. Claude and Codex count cached tokens differently, so they are never added into one total."
      legend={series.map(({ name, hue }) => ({ label: name, hue }))} missing={unknown && 'tm8 has no totals for these days.'}
      none={layers.length === 0 && `No use of tokens is recorded ${since(data.period)}.`}
      note={[
        gaps > 0 ? `The hatched ${gaps === 1 ? 'day has' : 'days have'} no totals.` : '',
        data.sessionsNotRead > 0 ? `${count(data.sessionsNotRead, 'ended session')} ${data.sessionsNotRead === 1 ? 'is' : 'are'} not in these numbers: tm8 does not know what ${data.sessionsNotRead === 1 ? 'it' : 'they'} used.` : '',
      ].filter(Boolean).join(' ')}
    >
      <Areas
        label="Tokens per day by model" what="Day" unit="M" total={false} series={series} at={data.days.map((_, i) => i)} domain={[0, Math.max(1, last)]}
        ticks={[0, Math.round(last / 2), last].map((i) => ({ at: i, label: dayName(data.days[i]!) }))} when={(i) => dayName(data.days[i]!)}
      />
    </Panel>
  );
}

const TEAM_HUES: readonly Hue[] = ['violet', 'blue', 'magenta', 'green', 'teal', 'orange', 'amber', 'slate'];

function TeamCost({ data }: { data: TelemetryUsage }) {
  const gaps = gapsIn(data);
  // The dearest first, then those whose tool says no price. Never as zero.
  const sorted = [...data.byTeammate].sort((a, b) => (b.costUsd.value ?? -1) - (a.costUsd.value ?? -1));
  const names = sorted.map((t) => t.teammate?.title ?? (t.teammate ? 'A teammate without a name' : 'No teammate recorded'));
  const wayOf = (t: (typeof sorted)[number]) => (t.counting === null ? 'not counted' : t.counting === 'claude' ? 'Claude' : 'Codex');
  const rows = sorted.slice(0, 10).map((t, i) => ({
    // A teammate that ran on both kinds of tool has a row for each.
    label: names.indexOf(names[i]!) !== names.lastIndexOf(names[i]!) ? `${names[i]}, ${wayOf(t)}` : names[i]!,
    value: t.costUsd.value, hue: (t.costUsd.value === null ? 'slate' : TEAM_HUES[Math.min(i, TEAM_HUES.length - 1)]) as Hue,
    text: t.costUsd.value === null ? '' : money(t.costUsd.value), ...(t.costUsd.value === null ? { missing: missingWords(t.costUsd) } : {}), also: used(t.tokens),
    note: [
      sumOf(t.tokens) !== null ? `${used(t.tokens)} tokens, counted the ${wayOf(t)} way` : t.tokens.missing === 'not_recorded' ? 'tm8 does not know what it used' : 'Its tool reports no use',
      t.sessionsNotRead ? `${count(t.sessionsNotRead, 'ended session')} not among them` : '',
    ].filter(Boolean).join('. '),
  }));
  return (
    <Panel
      title="Cost by teammate" span={5} source="The use of each session by its teammate, as the agent’s tool reported it. Codex reports no cost."
      sub={`${sorted.length > rows.length ? `The ${rows.length} dearest of ${sorted.length}. ` : ''}A cost that is missing says Not reported. It is never shown as zero.`}
      none={rows.length === 0 && `No use of tokens is recorded ${since(data.period)}.`}
      note={gaps > 0 && `${count(gaps, 'day')} of these ${data.days.length} ${gaps === 1 ? 'has' : 'have'} no totals, so what was used then is not in these numbers.`}
    >
      <HBars label="Cost by teammate" rows={rows} what="Teammate" value="Cost" also="Tokens" />
    </Panel>
  );
}

export function TokensPage({ reads, trouble }: { reads: ObserveReads; trouble?: string | undefined }) {
  const usage = useLive(reads.usage, null);
  return (
    <LivePage page="tokens" live={usage} trouble={trouble}>
      {(data) => (
        <>
          <Tiles tiles={tilesOf(data)} />
          <PanelGrid>
            <AnswerCost data={data} />
            <TokenSplit data={data} />
            <TokensPerDay data={data} />
            <TeamCost data={data} />
          </PanelGrid>
        </>
      )}
    </LivePage>
  );
}
