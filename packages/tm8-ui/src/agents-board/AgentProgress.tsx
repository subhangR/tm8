/**
 * HOW FAR AN AGENT IS, in plain words, before its terminal: how it stands, what it needs, what it does now, what it did,
 * what it changed and what it was asked for. This is the first thing on the page of an agent, and the whole page at its
 * address in the agents (`#/s/{space}/agents/agent/{id}`).
 *
 * Every word is the agent's own, tm8's record of it, or a count. Where nothing is recorded there is no section for it.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { TALK_MODEL_NOT_KNOWN, type BoardSession, type EntityDetail, type EntityId, type EntitySummary } from '@tm8/contract';
import { useAttentionOptional } from '../attention/attention-store';
import { CloseAll } from '../attention/CloseAll';
import { useNeedsYou, type AgentSource } from '../attention/needs-you-store';
import { RequestCard, type NeedsYouDoors } from '../attention/RequestCard';
import { STATE_TONE, atWords, sessionRecordOf, startedAgainAt } from '../domain/session-outcome';
import { EmptyState, StateMark, useNow } from '../kit';
import { useMobileSurface } from '../mobile';
import { count, instant, modelName } from '../observability/words';
import { navStore } from '../stores/navStore';
import { AgentNeeds } from './AgentNeeds';
import { agentsOf, isOver, nameOf, overAt, past, roughly, type Agent } from './agents';
import { workReads, type WorkReads } from './reads';
import { Changes, Criteria, OwnWords, PullRequests, Section, refusalOf, useAsked, useChanges, useOnce, useOwnWords } from './WorkDone';
import './agent-progress.css';

/** What the page around it can open. Its host is a panel, a phone page or the agents' own screen. */
export interface AgentPageDoors {
  openEntity?: ((id: EntityId, kind?: string) => void) | undefined;
  /** To another view of the same agent: every line that changed, or its terminal. */
  show?: ((view: 'changes' | 'terminal') => void) | undefined;
}
export const AgentPageDoorsContext = createContext<AgentPageDoors>({});

/** An agent the board does not have, because it ended long ago: the same facts, out of its own record. */
function sessionOf(detail: EntitySummary): BoardSession {
  const rec = sessionRecordOf(detail.state)!;
  const ended = rec.status === 'exited' || rec.status === 'failed';
  const teammate = (detail.state as { teammate?: { id: string; displayName: string } | null }).teammate;
  return {
    id: detail.id, title: detail.title, teammate: teammate ? { id: teammate.id, title: teammate.displayName } : null, model: rec.model, agentTool: null, project: null, status: rec.status as BoardSession['status'],
    statusSince: detail.activityAt, outcome: rec.outcome, endedKind: rec.endedKind, startedAt: rec.startedAt ?? detail.createdAt, endedAt: ended ? rec.exitedAt ?? detail.updatedAt : null,
    task: null, tasks: 2, ask: null, asks: 0, pullRequests: [], pulls: 0,
  };
}

/** The agent by its id, with its whole record: from the board where it is there, and else from the record alone. */
function useAgent(source: AgentSource, id: string): { agent: Agent | null | undefined; now: number } {
  const { agents, now: server, ready } = useNeedsYou();
  const here = useNow();
  const now = server || here;
  const onBoard = agents?.find((agent) => agent.id === id);
  const detail = useOnce<EntityDetail>(() => source.entity(id as EntityId), `${id} ${onBoard?.word.case ?? ''} ${onBoard?.session.statusSince ?? ''}`);
  const viewerId = useAttentionOptional()?.viewerId ?? null;
  const agent = useMemo(() => {
    if (!detail || detail.state.kind !== 'work_session') return onBoard;
    const session = onBoard?.session ?? sessionOf(detail);
    const [one] = agentsOf({ board: { spaceId: detail.spaceId, readAt: '', since: '', sessions: [session], total: 1, ended: 0 }, live: onBoard && !onBoard.word.sure ? null : new Set([id]), at: 0 },
      { recordOf: () => detail, viewerId, asks: null, memberName: () => null, now });
    return onBoard ? { ...onBoard, record: detail } : one;
  }, [detail, onBoard, viewerId, now, id]);
  return { agent: agent ?? (detail === undefined || !ready ? undefined : null), now };
}

/** `figures`: what it used, counted. For whoever asks, one press away. */
export function AgentProgress({ source, id, figures, head }: { source: AgentSource; id: string; figures?: ReactNode; /** Above everything, where the page has no head of its own. */ head?(agent: Agent): ReactNode }) {
  const { agent, now } = useAgent(source, id);
  const page = useContext(AgentPageDoorsContext);
  const { oneSurface } = useMobileSurface();
  const doors = useMemo<NeedsYouDoors>(() => ({
    openEntity: (entity, kind) => { if (page.openEntity) page.openEntity(entity, kind); else navStore.getState().navigate({ view: 'entity', id: entity } as never); },
    openView: (view) => navStore.getState().navigate(view),
    memberName: () => null,
  }), [page]);
  if (agent === undefined) return <div className="ap"><EmptyState>Reading how far it is</EmptyState></div>;
  if (agent === null) return <div className="ap"><EmptyState>This agent is gone, or it is not for you to see.</EmptyState></div>;
  return (
    <div className="ap" data-testid="agent-progress" data-case={agent.word.case}>
      <div className="ap__in">
        {/* On a phone the views stand where a laptop has the name, so the page says it. */}
        {head ? head(agent) : oneSurface ? <h1 className="ap-name">{nameOf(agent.session)}</h1> : null}
        <Standing agent={agent} now={now} doors={doors} />
        <Needs agent={agent} now={now} doors={doors} />
        <Now agent={agent} now={now} source={source} />
        <Did agent={agent} now={now} source={source} doors={doors} />
        <Changed agent={agent} now={now} source={source} doors={doors} show={page.show} />
        <WasAsked agent={agent} source={source} doors={doors} />
        {figures ? <Figures>{figures}</Figures> : null}
      </div>
    </div>
  );
}

/** What it used, counted out of its whole record. That takes a moment, so it is read when somebody opens it. */
function Figures({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="ap-figures" onToggle={(event) => setOpen(event.currentTarget.open)}><summary>What it used</summary>{open ? children : null}</details>;
}

/** The state, and in one line for how long, who does it on which model, in which project, and who started it. */
function Standing({ agent, now, doors }: { agent: Agent; now: number; doors: NeedsYouDoors }) {
  const { session: s, word, record } = agent;
  const viewerId = useAttentionOptional()?.viewerId ?? null;
  const kept = sessionRecordOf(record?.state);
  const again = kept && startedAgainAt(kept);
  const starter = record?.createdBy;
  /* What never began to work has no time that it worked. */
  const took = word.case === 'failed_start' || word.case === 'failed_resume' ? null : roughly(overAt(s) - instant(s.startedAt));
  const rests = word.case === 'idle' || word.case === 'idle_no_tasks';
  const long = (at: number) => (now - at < 60_000 ? 'for a moment' : `for ${roughly(now - at)}`);
  const since = isOver(s) ? `${past(overAt(s), now)}${took === null || took === 'just now' ? '' : `, after ${took}`}` : word.state === 'working' ? long(instant(s.startedAt)) : rests ? long(agent.since) : past(agent.since, now);
  const quiet = !isOver(s) && word.state === 'idle' && word.press === null;
  return (
    <header className="ap-standing">
      <p className="ap-standing__state"><StateMark tone={STATE_TONE[word.tone]}>{rests ? 'Idle' : word.word}</StateMark> <span>{since}</span></p>
      {quiet || !word.sure ? <p className="ap-quiet">{word.reason}</p> : null}
      <p className="ap-quiet">
        {[s.teammate?.title, modelName(s.model) ? `on ${modelName(s.model)}` : null].filter(Boolean).join(', ')}
        {s.project ? <>, in <button type="button" className="wd-door" onClick={() => doors.openEntity(s.project!.id as EntityId, 'project')}>{s.project.title ?? 'a project without a name'}</button></> : null}
        {starter ? `. Started by ${starter.id === viewerId ? 'you' : starter.displayName}${again && !quiet ? `, and started again ${atWords(again, now)}` : ''}` : ''}.
      </p>
    </header>
  );
}

function Needs({ agent, now, doors }: { agent: Agent; now: number; doors: NeedsYouDoors }) {
  const api = useAttentionOptional();
  const [, setWriting] = useState(0);
  const asked = (api?.queue('all', 'actionable') ?? []).flatMap(({ requests }) => requests).filter((r) => r.sourceWorkSessionId === agent.id || r.entityId === agent.id)
    .sort((a, b) => Number(b.assigneeId === api?.viewerId) - Number(a.assigneeId === api?.viewerId) || a.createdAt.localeCompare(b.createdAt));
  const about = asked.map((r) => r.entityId).join(' ');
  const readNames = api?.readNames;
  useEffect(() => { if (about) readNames?.(about.split(' ')); }, [about, readNames]);
  /* What it needs is offered to everybody who opens its page: whoever may not do it hears so from the server. */
  const waits = agent.word.case === 'waiting' ? agent.session.ask?.id : null;
  const helps = agent.word.press !== null || ['limit', 'cut_off', 'ready', 'finished_not_closed', 'crashed', 'credential', 'lost', 'ended', 'failed_start', 'failed_resume'].includes(agent.word.case);
  if (asked.length === 0 && !helps) return null;
  return (
    <section className="ap-needs" aria-label="What it needs">
      {asked.map((request, n) => (
        <RequestCard key={request.id} request={request} noun="agent" above={asked.slice(0, n).map(({ id }) => id).join()} head={n === 0 ? 'plate' : 'plain'} gone={false} onPageOf={agent.id} dated={request.id !== waits} doors={doors} onWriting={() => setWriting((n) => n + 1)} onAnswered={() => undefined} />
      ))}
      {asked.length > 1 ? <CloseAll requests={asked} /> : null}
      {asked.length === 0 ? <AgentNeeds agents={[agent]} now={now} doors={doors} onItsPage /> : null}
    </section>
  );
}

/** Its last step, and what each helper it has at work does. */
function Now({ agent, now, source }: { agent: Agent; now: number; source: AgentSource }) {
  const reads = useReads(source, agent.record?.spaceId);
  return reads && !isOver(agent.session) && agent.word.state === 'working' ? <Steps agent={agent} now={now} reads={reads} /> : null;
}
function Steps({ agent, now, reads }: { agent: Agent; now: number; reads: WorkReads }) {
  const [tick, setTick] = useState(0);
  useEffect(() => reads.onStep(() => setTick((n) => n + 1)), [reads]);
  const known = useOnce(() => reads.inside(agent.id), tick);
  const [last, setLast] = useState(known);
  if (known && known !== last) setLast(known);
  const shown = known ?? last;
  if (!shown || (shown.step === null && shown.helpers.length === 0)) return null;
  return (
    <Section title="Now">
      {shown.step ? <p className="ap-step">{shown.step.words} <span>{past(instant(shown.step.at), now)}</span></p> : null}
      {shown.helpers.length > 0 ? (
        <ul className="ap-helpers" aria-label={count(shown.helpers.length, 'helper')}>
          {shown.helpers.map((h) => <li key={h.key}><span>{h.name ?? 'A helper'}{h.model && h.model !== TALK_MODEL_NOT_KNOWN ? <span className="wd-quiet"> on {modelName(h.model)}</span> : null}</span><span className="wd-quiet">{h.step ? `${h.step.words}, ${past(instant(h.step.at), now)}` : 'at work'}</span></li>)}
        </ul>
      ) : null}
    </Section>
  );
}
const useReads = (source: AgentSource, spaceId: string | undefined): WorkReads | null => {
  const board = source.commands.workBoard;
  return useMemo(() => (board && spaceId ? workReads(board, spaceId) : null), [board, spaceId]);
};

const SAID_FIRST = 3;
/** `Observe` has each step it took, also those it says nothing about. A server without it has no such door. */
function Did({ agent, now, source, doors }: { agent: Agent; now: number; source: AgentSource; doors: NeedsYouDoors }) {
  const said = useOwnWords(source, agent.id, { live: !isOver(agent.session), not: refusalOf(agent) });
  const steps = source.telemetry ? <button type="button" className="wd-more" onClick={() => doors.openView({ view: 'observe', page: 'agent', sessionId: agent.id as EntityId })}>Every step, in Observe</button> : null;
  if (!said || said.length === 0) return steps ? <p className="ap-steps">{steps}</p> : null;
  return <Section title="What it did, in its own words"><OwnWords said={said} now={now} first={SAID_FIRST} />{steps}</Section>;
}

function Changed({ agent, now, source, doors, show }: { agent: Agent; now: number; source: AgentSource; doors: NeedsYouDoors; show: AgentPageDoors['show'] }) {
  const diff = useChanges(source, agent.id, agent.since);
  const pulls = agent.session.pullRequests;
  const files = diff?.available && diff.stat.filesChanged > 0 ? diff : null;
  if (!files && pulls.length === 0) return null;
  return (
    <Section title="What it changed">
      {pulls.length > 0 ? <PullRequests pulls={pulls} now={now} open={(id) => doors.openEntity(id as EntityId, 'pull_request')} /> : null}
      {agent.session.pulls > pulls.length ? <p className="wd-quiet">These are the newest {pulls.length} of {agent.session.pulls} pull requests.</p> : null}
      {files ? <Changes diff={files} open={show ? () => show('changes') : undefined} /> : null}
    </Section>
  );
}

function WasAsked({ agent, source, doors }: { agent: Agent; source: AgentSource; doors: NeedsYouDoors }) {
  const record = agent.record as (EntityDetail & { state: { offeredTaskIds?: string[] } }) | undefined;
  const given = [...(record?.content?.kind === 'work_session' ? record.content.workingOn.map((task) => task.id) : []), ...(record?.state.offeredTaskIds ?? []), ...(agent.session.task ? [agent.session.task.id] : [])];
  const asked = useAsked(source, agent.id, `${agent.since} ${given.length}`, [...new Set(given)]);
  if (!asked || asked.length === 0) return null;
  return (
    <Section title="What it was asked for">
      {asked.map((task) => (
        <div key={task.id} className="ap-asked">
          <button type="button" className="wd-door" onClick={() => doors.openEntity(task.id as EntityId, 'task')}>{task.title}</button>
          {task.words ? <p>{task.words}</p> : null}
          {task.criteria.length > 0 ? <Criteria criteria={task.criteria} /> : null}
        </div>
      ))}
    </Section>
  );
}
