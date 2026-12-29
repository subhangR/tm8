/**
 * ONE AGENT, one press from its line. First what a person came for: its question with the box to answer it, or what cut it
 * off, or what it and its helpers do at this moment, then its pull requests. Its process and its project are behind "More
 * about it", and its terminal and its conversation in its session.
 */
import { useEffect, type ReactNode } from 'react';
import { TALK_MODEL_NOT_KNOWN, agentState, pullRequestState, type AgentsBoard, type BoardSession, type WorkPullRequest } from '@tm8/contract';
import { RequestCard, useAttentionOptional } from '../attention';
import { agentTool } from '../domain/launch';
import { count, instant, modelName } from '../observability/words';
import { past, dayAndTime, isOver, nameOf, overAt, pullName, roughly, whoOf } from './agents';
import { ON_ITS_WAY, useActs, whyCutOff } from './CutOff';
import { Answer, BackToAll, Door, Facts, Fold, Key, Lines, Mark, Part, State } from './parts';
import { useWork, type WorkReads } from './reads';
import { useDoors } from './view';
import { checksLine } from './words';

export function AgentPage({ data, reads, sessionId, now, readAgain }: { data: AgentsBoard; reads: WorkReads; sessionId: string | undefined; now: number; readAgain(): void }) {
  const { openEntity } = useDoors();
  const s = data.sessions.find(({ id }) => id === sessionId);
  const open = (id: string) => <Key press={() => openEntity(id, 'work_session')}>Open its session</Key>;
  if (!s) return <Answer from="list" says={['This agent is not among those of the last 7 days.']}>{sessionId ? open(sessionId) : null}</Answer>;
  const { word, tone } = agentState(s);
  return (
    <div className="ab-one">
      <header className="ab-answer">
        <BackToAll />
        <div className="ab-answer__row">
          <div className="ab-one__name"><h1>{nameOf(s)}</h1><State word={word} tone={tone} strong /></div>
          {open(s.id)}
        </div>
        <p>{soFar(s, now)}</p>
        <p className="ab-quiet">{whoOf(s)}</p>
      </header>
      <Questions s={s} />
      <CameToAStop s={s} readAgain={readAgain} />
      {isOver(s) ? null : <AtThisMoment s={s} reads={reads} now={now} />}
      {s.pullRequests.length > 0 ? <PullRequests s={s} now={now} /> : null}
      <Fold title="More about it" aside="Task, project, process">{() => <More s={s} now={now} />}</Fold>
    </div>
  );
}

/** For how long, on what. The state beside the name says how it stands. */
function soFar(s: BoardSession, now: number): string {
  const on = s.task ? ` on “${s.task.title}”${s.tasks > 1 ? ` and ${count(s.tasks - 1, 'more task')}` : ''}` : '';
  if (isOver(s)) return `It ended ${past(overAt(s), now)}, after ${roughly(overAt(s) - instant(s.startedAt))}${on}.`;
  const up = roughly(now - instant(s.startedAt));
  return s.status === 'idle' ? `It has been quiet for ${roughly(now - instant(s.statusSince))}. It started ${past(instant(s.startedAt), now)}${on}.` : `It has worked for ${up}${on}.`;
}

/** What it asks, answered here the one way everything is (`RequestCard`). */
function Questions({ s }: { s: BoardSession }) {
  const { requests: doors } = useDoors();
  const attention = useAttentionOptional();
  const asked = (attention?.queue('all', 'actionable') ?? []).flatMap(({ requests }) => requests)
    .filter((r) => r.sourceWorkSessionId === s.id || r.entityId === s.id || r.id === s.ask?.id)
    .sort((a, b) => Number(b.assigneeId === attention?.viewerId) - Number(a.assigneeId === attention?.viewerId) || a.createdAt.localeCompare(b.createdAt));
  const about = asked.map((r) => r.entityId).join(' ');
  const readNames = attention?.readNames;
  useEffect(() => { if (about) readNames?.(about.split(' ')); }, [about, readNames]);
  // Before the questions are read, or where they cannot be, its words are better than nothing.
  if (asked.length === 0) return s.ask && attention?.status !== 'ready' ? <p className="ab-one__words">{s.ask.words}</p> : null;
  return (
    <div className="ab-one__asks">
      {asked.map((request, n) => (
        <RequestCard key={request.id} request={request} noun="work item" above={asked.slice(0, n).map(({ id }) => id).join()} gone={false} onPageOf={s.id} doors={doors} onAnswered={() => undefined} />
      ))}
    </div>
  );
}

/** Its last step, and that of each helper it has at work. Where nothing is recorded there is nothing to say, and no place for it. */
function AtThisMoment({ s, reads, now }: { s: BoardSession; reads: WorkReads; now: number }) {
  const known = useWork(reads.inside, s.id, reads.onStep).data;
  if (!known || (known.step === null && known.helpers.length === 0)) return null;
  const { step, helpers } = known;
  return (
    <Part title="At this moment">
      {step ? <p className="ab-one__words">{step.words} <span className="ab-quiet">{past(instant(step.at), now)}</span></p> : null}
      {helpers.length > 0 ? (
        <>
          <h3>{count(helpers.length, 'helper')} at work</h3>
          <Lines label="Its helpers, and what each does" items={helpers.map((h) => ({
            id: h.key, title: h.name ?? 'A helper without a name', sub: h.step?.words, who: h.model === null || h.model === TALK_MODEL_NOT_KNOWN ? undefined : modelName(h.model), meta: h.step ? past(instant(h.step.at), now) : null,
          }))} />
        </>
      ) : null}
    </Part>
  );
}

/** Its work is open and nobody is on it: a person says whether it goes on. */
function CameToAStop({ s, readAgain }: { s: BoardSession; readAgain(): void }) {
  const { busy, refused, act } = useActs(readAgain);
  const { key, word } = agentState(s);
  if (key !== 'cut' && key !== 'unstarted') return null;
  return (
    <section className="ab-stop" aria-label={word}>
      <p className="ab-one__words">{whyCutOff(s).replace(/^./, (c) => c.toUpperCase())}, and its work is still open.</p>
      {refused[s.id] ? <p className="ab-refused" role="alert">{refused[s.id]}</p> : null}
      {busy ? <p className="ab-note" role="status">{ON_ITS_WAY[busy.act]}</p> : (
        <p className="ab-keys">
          <Key look="main" press={() => void act('back', [s])}>Bring it back</Key>
          <Key press={() => void act('gone', [s])}>Let it go</Key>
        </p>
      )}
    </section>
  );
}

function PullRequests({ s, now }: { s: BoardSession; now: number }) {
  const { openEntity } = useDoors();
  const art = (pr: WorkPullRequest) => (pr.state === 'merged' || pullRequestState(pr, now).key === 'ready' ? 'merge' : 'pull');
  return (
    <Part title="Pull requests" count={s.pulls}>
      <Lines label="Its pull requests" items={s.pullRequests.map((pr) => {
        const { word, tone, why } = pullRequestState(pr, now);
        return {
          id: pr.id, mark: <Mark art={art(pr)} tone={tone} />, title: pullName(pr), sub: checksLine(pr) ?? why,
          meta: <State word={word} tone={tone} />, open: () => openEntity(pr.id, 'pull_request'),
        };
      })} />
      {s.pulls > s.pullRequests.length ? <p className="ab-note">The newest {s.pullRequests.length} are here.</p> : null}
    </Part>
  );
}

function More({ s, now }: { s: BoardSession; now: number }): ReactNode {
  const { openEntity, openSteps } = useDoors();
  const { task, project } = s;
  return (
    <Facts label={`More about ${nameOf(s)}`} stacked items={[
      { label: s.tasks > 1 ? `Newest of ${s.tasks} tasks` : 'Task', value: task ? <><Door open={() => openEntity(task.id, 'task')}>{task.title}</Door> <span className="ab-quiet">{task.status.replace(/_/g, ' ')}</span></> : 'None' },
      { label: 'Project', value: project ? <Door open={() => openEntity(project.id, 'project')}>{project.title ?? 'A project without a name'}</Door> : 'None' },
      { label: 'Agent tool', value: agentTool(s.agentTool)?.label ?? s.agentTool ?? 'Not recorded' },
      { label: 'Started', value: dayAndTime(instant(s.startedAt), now) },
      { label: 'Ended', value: s.endedAt ? dayAndTime(instant(s.endedAt), now) : 'Its process is open' },
      { label: `Why “${agentState(s).word}”`, value: agentState(s).why },
      openSteps ? { label: 'In Observe', value: <Door open={() => openSteps(s.id)}>What happened, step by step</Door> } : null,
    ]} />
  );
}
