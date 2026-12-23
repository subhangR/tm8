/** ONE AGENT. What happened in this session, step by step? */
import { useEffect } from 'react';
import type { TelemetrySession, TelemetrySessionDetail, TelemetrySessionList } from '@tm8/contract';
import { clockTime, shortDate, useNow } from '../../kit/time';
import { HBars, num, type Hue } from '../charts';
import { Blocks, DataTable, NothingHere, PageHead, Panel, PanelGrid, Stale, ViewSwitches, useDoors, waiting, type Cell } from '../panels/parts';
import { pageOf } from '../page-list';
import { FIVE_MINUTES, useLive, type Live, type ObserveReads } from '../reads';
import { STEPS, count, instant, lasted, missingWords, modelName, readAt, resultOf, since, when } from '../words';

/** How many sessions the list offers. The rest are a click away on Overview's timeline. */
const OFFERED = 50;
const nameOf = (s: TelemetrySession): string => s.title ?? 'A session without a name';

function Pick({ list, open }: { list: TelemetrySessionList; open: TelemetrySession }) {
  const { openSession } = useDoors();
  const newest = list.items.slice(0, OFFERED);
  // The one on screen may be older than the newest fifty, or have started before the week began.
  const offered = newest.some((s) => s.id === open.id) ? newest : [open, ...newest];
  return (
    <label className="ob-pick">
      Session
      <select className="ls__select" value={open.id} onChange={(e) => openSession(e.target.value)}>
        {offered.map((s) => <option key={s.id} value={s.id}>{`${nameOf(s)}, ${when(s.startedAt)}`}</option>)}
      </select>
    </label>
  );
}

function Facts({ session: s }: { session: TelemetrySession }) {
  const now = useNow();
  const time = lasted((s.endedAt ? instant(s.endedAt) : now) - instant(s.startedAt));
  const context = s.contextTokens.value === null ? missingWords(s.contextTokens) : `${num(s.contextTokens.value)}${s.contextWindow.value === null ? ' tokens' : ` of ${num(s.contextWindow.value)}`}`;
  const facts = [
    ['Session', nameOf(s)],
    ['Model', modelName(s.model)],
    [s.endedAt ? 'Ran' : 'Up for', s.result === 'never_launched' ? 'Never' : `${time}${s.endedAt ? ` on ${shortDate(s.startedAt)}` : ''}`],
    ['Result', resultOf(s.result).name],
    ['Context at the end', s.endedAt ? context : 'Read when it ends'],
  ] as const;
  return <dl className="ob-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

const SETTING = { model: 'Model', effort: 'Effort', project: 'Project', folder: 'Folder' } as const;
function Launch({ launch, byLoop }: { launch: TelemetrySessionDetail['launch']; byLoop: boolean }) {
  const wrong = launch?.filter((r) => !r.same).length ?? 0;
  const words = (setting: string, value: string | null) => (value === null ? 'Not set' : setting === 'model' ? modelName(value) : value);
  return (
    <Panel
      title="Asked for and started with" span={12} source="The settings of the loop, and the record of the start of the session."
      sub={wrong === 0 ? 'It started with everything the loop asked for.' : `${count(wrong, 'setting')} ${wrong === 1 ? 'is' : 'are'} not what the loop asked for.`}
      missing={launch === null && (byLoop ? 'A loop started this session, and tm8 no longer knows what the loop asked for then.' : 'Only a loop keeps what it asked for apart from what the session got, and no loop started this one.')}
    >
      <Blocks
        label="Asked for and started with"
        blocks={(launch ?? []).map((r) => ({
          name: SETTING[r.setting], says: [{ label: 'Asked for', text: words(r.setting, r.asked) }, { label: 'Started with', text: words(r.setting, r.started) }],
          chip: r.same ? { hue: 'green', text: 'Match' } : { hue: 'red', text: 'Wrong' },
        }))}
      />
    </Panel>
  );
}

function Steps({ steps, session }: { steps: TelemetrySessionDetail['steps']; session: TelemetrySession }) {
  const { openEntity } = useDoors();
  const said: Partial<Record<TelemetrySessionDetail['steps'][number]['step'], string>> = {
    started: `As ${modelName(session.model)}${session.teammate?.title ? `, ${session.teammate.title}` : ''}`, ended: resultOf(session.result).name,
  };
  const what = (s: TelemetrySessionDetail['steps'][number]): Cell => {
    const { entity } = s;
    return entity ? { text: entity.title ?? 'Something without a name', open: () => openEntity(entity.id, entity.kind) } : said[s.step] ?? 'Something you may not open';
  };
  // A session that ran into another day needs the day beside each time.
  const at = steps.some((s) => shortDate(s.at) !== shortDate(session.startedAt)) ? when : clockTime;
  return (
    <Panel
      title="Steps" sub="What tm8 saw this session do. Tests the agent ran by itself are not among them." span={7}
      source="The session’s start and end, what it made, asked and completed, and its pull requests." none={steps.length === 0 && 'tm8 saw this session do nothing.'}
    >
      <DataTable
        label="Steps" first={15} columns={[{ label: 'Time', figures: true, quiet: true }, { label: 'Step', quiet: true }, { label: 'What happened', quiet: true }]}
        rows={steps.map((s, i) => ({ key: `${i}`, cells: [at(s.at), STEPS[s.step], what(s)] }))}
      />
    </Panel>
  );
}

const TOOL_HUES: readonly Hue[] = ['teal', 'blue', 'violet', 'green', 'amber', 'magenta', 'orange', 'slate'];
function Tools({ tools, live }: { tools: TelemetrySessionDetail['tools']; live: boolean }) {
  const all = tools ?? [];
  const rows = all.slice(0, 12).map((t, i) => ({ label: t.name, value: t.calls, hue: TOOL_HUES[Math.min(i, TOOL_HUES.length - 1)]!, text: num(t.calls), exact: count(t.calls, 'call') }));
  return (
    <Panel
      title="What it used" sub={all.length > rows.length ? `Tool calls: the ${rows.length} most used of ${all.length} tools.` : 'Tool calls in this session.'} span={5}
      source="The session’s transcript, counted when the session ends." none={tools?.length === 0 && 'It called no tool.'}
      missing={tools === null && (live ? 'tm8 counts the tool calls when a session ends, and this one is still live.' : 'tm8 could not read the transcript of this session.')}
    >
      <HBars label="Tool calls by tool" rows={rows} what="Tool" value="Calls" />
    </Panel>
  );
}

/** The head of the page, with when the session on it was read. */
function Head({ id, read }: { id?: string | undefined; read?: string | undefined }) {
  const { openEntity } = useDoors();
  const { title, asks } = pageOf('agent');
  return (
    <PageHead title={title} asks={asks} covers={read && `Read at ${readAt(read)}.`}>
      {id && <button type="button" className="pn-btn" onClick={() => openEntity(id, 'work_session')}>Open the session</button>}
      {id && <ViewSwitches />}
    </PageHead>
  );
}

/** Why the session that was asked for is not there. */
function NoSuch({ live }: { live: Live<unknown> }) {
  const { failure } = live;
  if (!failure) return <p className="ob-loading" role="status">Reading…</p>;
  return failure.kind === 'failed'
    ? <NothingHere first="This session could not be read." then={`The server said: ${failure.text}`} action={{ text: 'Try again', open: live.retry }} />
    : <NothingHere first="tm8 has no such session, or you may not see it." then="It may be from another Space. Pick one on Overview’s timeline." />;
}

function Chosen({ reads, id, list }: { reads: ObserveReads; id: string; list: TelemetrySessionList | null }) {
  const detail = useLive(reads.session, id);
  const { data } = detail;
  return (
    <>
      <Head id={id} read={data?.readAt} />
      {data ? (
        <div className="ob-stack">
          <Stale live={detail} at={data.readAt} />
          {list && <Pick list={list} open={data.session} />}
          <Facts session={data.session} />
          <PanelGrid>
            <Steps steps={data.steps} session={data.session} />
            <Tools tools={data.tools} live={data.session.endedAt === null} />
            <Launch launch={data.launch} byLoop={data.session.work.kind === 'loop'} />
          </PanelGrid>
        </div>
      ) : <NoSuch live={detail} />}
    </>
  );
}

/** Without a session in the address the newest one is shown. */
export function AgentPage({ reads, sessionId }: { reads: ObserveReads; sessionId?: string | undefined }) {
  const { keepSession } = useDoors();
  const sessions = useLive(reads.sessions, null, FIVE_MINUTES);
  const list = sessions.data;
  // The newest that this visit was told. What another page read hours ago names a session of hours ago.
  const now = sessions.answered ? list : null;
  const newest = now?.items[0]?.id ?? now?.live[0]?.id;
  const id = sessionId ?? newest;
  // It stays the one that was opened. Without this a newer session would take its place under the reader's eyes, and a
  // link to this page would show somebody else another session.
  useEffect(() => { if (!sessionId && newest) keepSession(newest); }, [sessionId, newest, keepSession]);
  if (id && sessions.failure?.kind !== 'unserved') return <Chosen key={id} reads={reads} id={id} list={list} />;
  return (
    <>
      <Head />
      {now
        ? <NothingHere first="There is no session to show." then={`No agent session started in this Space ${since(now.period)}.`} />
        : waiting({ ...sessions, data: null })}
    </>
  );
}
