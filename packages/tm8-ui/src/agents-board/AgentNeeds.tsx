/**
 * WHAT AN AGENT NEEDS OF A PERSON, WITH THE BUTTONS THAT GIVE IT: finished work to accept or send back, a used-up account,
 * a restart, a broken one. The same on the page of the agent and in the list of what waits, where one item can hold several
 * agents that need the same. A question is answered by the card of its request (`attention/RequestCard`).
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useNeedsYou } from '../attention/needs-you-store';
import type { NeedsYouDoors } from '../attention/RequestCard';
import { limitEndWords, sessionRecordOf } from '../domain/session-outcome';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import { askToStart } from '../new-session/start-request';
import { recordedWords, type AgentActs } from './acts';
import { past, whoOf, type Agent } from './agents';
import { Changes, Criteria, OwnWords, PullRequests, refusalOf, useAsked, useChanges, useOwnWords } from './WorkDone';
import './agent-needs.css';

export interface AgentNeedsProps {
  /** The last one first. Several: they need the same, and one press gives it to all. */
  agents: readonly Agent[];
  now: number;
  doors: NeedsYouDoors;
  /** It stands on the page of the agent, which has its words and its changes below. */
  onItsPage?: boolean;
  /** It was given, and the item is about to go. */
  onDone?(): void;
}

/** One press after the other. What the server says against it stays beside the button. */
export function useAct(onDone?: () => void) {
  const { refresh } = useNeedsYou();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const working = useRef(false);
  const run = async (what: string, act: () => Promise<unknown>): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setBusy(what);
    setProblem(null);
    try {
      await act();
      onDone?.();
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : String(error));
    }
    working.current = false;
    setBusy(null);
    refresh();
  };
  return { busy, problem, run };
}
/** The same for each of several. The first that fails ends it, and says which it was. */
export const eachOf = (agents: readonly Agent[], act: (agent: Agent) => Promise<unknown>) => async (): Promise<void> => {
  for (const [i, agent] of agents.entries()) {
    try { await act(agent); } catch (error) {
      if (agents.length === 1) throw error;
      throw new Error(`${agent.name}: ${error instanceof Error ? error.message : String(error)}${i > 0 ? ` (${i} of ${agents.length} are done)` : ''}`);
    }
  }
};

/**
 * The words and the buttons. On the page of the agent they are the one thing to do there, and lie on the plate, but for one
 * that broke: that is told with a red lamp above, and asks nothing of its own. In a list the line above them is the plate.
 */
const Ask = ({ plate = false, children }: { plate?: boolean | undefined; children: ReactNode }) => <div className={plate ? 'an-ask kit-plate' : 'an-ask'}>{children}</div>;
const Problem = ({ children }: { children: string | null }) => (children ? <p className="an-problem" role="alert">{children}</p> : null);
/** Something to know that nobody needs at first sight. */
function Behind({ name, children }: { name: string; children: ReactNode }) {
  return <details className="an-behind"><summary>{name}</summary>{children}</details>;
}

/** Those it is about, where there are several. */
function Those({ agents, doors }: { agents: readonly Agent[]; doors: NeedsYouDoors }) {
  if (agents.length < 2) return null;
  return (
    <ul className="an-those">
      {agents.map((agent) => (
        <li key={agent.id}>
          <button type="button" className="wd-door" onClick={() => doors.openEntity(agent.id as EntityId, 'work_session')}>{agent.name}</button>
          <span className="wd-quiet">{whoOf(agent.session)}</span>
        </li>
      ))}
    </ul>
  );
}
const ToPage = ({ agent, doors, onItsPage }: { agent: Agent; doors: NeedsYouDoors; onItsPage: boolean | undefined }) =>
  (onItsPage ? null : <Button look="quiet" onClick={() => doors.openEntity(agent.id as EntityId, 'work_session')}>Open the agent</Button>);

export function AgentNeeds(props: AgentNeedsProps) {
  const { acts } = useNeedsYou();
  const [agent] = props.agents;
  if (!agent || !acts) return null;
  switch (agent.word.case) {
    case 'limit': return <UsedUp {...props} acts={acts} />;
    case 'cut_off': return <CutOff {...props} acts={acts} />;
    case 'idle': case 'idle_no_tasks': return agent.word.press === 'go-on' ? <CutOff {...props} acts={acts} /> : null;
    case 'ready': case 'finished_not_closed': return <LookAtWork {...props} acts={acts} />;
    default: return <Broke {...props} acts={acts} />;
  }
}
type With = AgentNeedsProps & { acts: AgentActs };

/* ---------------------------------------------------------- finished work */

/**
 * Looked at, and accepted or sent back, in one place: what the agent says it did, what it changed, what it was asked for,
 * and the two answers. Sent back it goes on with what is missing.
 */
function LookAtWork({ agents, now, doors, onItsPage, onDone, acts }: With) {
  const agent = agents[0]!;
  const { source } = useNeedsYou();
  const { busy, problem, run } = useAct(onDone);
  const [missing, setMissing] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!missing?.trim()) { setEmpty(true); field.current?.focus(); return; }
    void run('back', () => acts.sendBack(agent, missing.trim()));
  };
  const label = useId();
  return (
    <div className="an" data-testid="look-at-work">
      {!onItsPage && source ? <ItsWork agent={agent} now={now} doors={doors} /> : null}
      {agents.length > 1 ? <p className="wd-quiet">{agents.length - 1} more of this name ended the same way.</p> : null}
      {missing === null ? (
        <Ask plate={onItsPage}>
          {onItsPage ? <p className="an-words">{agent.word.reason}</p> : null}
          <div className="an-keys">
            <Button look="primary" refused={busy ? 'It is on its way' : null} onClick={() => void run('accept', () => acts.accept(agent))}>{busy === 'accept' ? 'Accepting…' : 'Accept'}</Button>
            <Button refused={busy ? 'It is on its way' : null} onClick={() => { setMissing(''); requestAnimationFrame(() => field.current?.focus()); }}>Send back</Button>
            <ToPage agent={agent} doors={doors} onItsPage={onItsPage} />
          </div>
        </Ask>
      ) : (
        <form className="an-form" onSubmit={send}>
          <label htmlFor={label}>What is missing?</label>
          <textarea id={label} ref={field} data-keeps-draft rows={3} value={missing} readOnly={busy !== null} onChange={(e) => { setMissing(e.target.value); setEmpty(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }} />
          {empty ? <Problem>Say what is missing, so that the agent knows what to do.</Problem> : null}
          <div className="an-keys">
            <Button type="submit" look="primary">{busy === 'back' ? 'Sending back…' : 'Send back'}</Button>
            <Button look="quiet" onClick={() => setMissing(null)}>Cancel</Button>
          </div>
        </form>
      )}
      <Problem>{problem}</Problem>
    </div>
  );
}

/** What it says, what it was asked for and what it changed, short enough to decide on. */
function ItsWork({ agent, now, doors }: { agent: Agent; now: number; doors: NeedsYouDoors }) {
  const source = useNeedsYou().source!;
  const said = useOwnWords(source, agent.id, { live: false, not: refusalOf(agent) });
  const asked = useAsked(source, agent.id, agent.since);
  const diff = useChanges(source, agent.id, agent.since);
  const criteria = (asked ?? []).flatMap((task) => task.criteria);
  const pulls = agent.session.pullRequests;
  return (
    <>
      {said === undefined ? <p className="wd-quiet">Reading what it did</p> : said && said.length > 0 ? <OwnWords said={said} now={now} first={1} /> : <p className="wd-quiet">It wrote nothing down about its work.</p>}
      {criteria.length > 0 ? <Criteria criteria={criteria} /> : null}
      {pulls.length > 0 ? <PullRequests pulls={pulls} now={now} open={(id) => doors.openEntity(id as EntityId, 'pull_request')} /> : null}
      {diff?.available && diff.stat.filesChanged > 0 ? <div className="an-changes"><Changes diff={diff} /></div> : null}
    </>
  );
}

/* ------------------------------------------------- stopped from outside */

/** A running agent keeps its model and its login. So whoever wants another starts a new one for each, and that goes on with the work of this. */
const goOnWith = (agents: readonly Agent[], open: 'model' | 'login', doors: NeedsYouDoors): void => {
  askToStart({ from: agents.map(({ id, name, session }) => ({ id, name, taskId: session.task?.id ?? null, teamMemberId: session.teammate?.id ?? null })), open });
  doors.openView({ view: 'newSession' });
};

function UsedUp({ agents, now, doors, onItsPage, onDone, acts }: With) {
  const { busy, problem, run } = useAct(onDone);
  const [agent] = agents as [Agent];
  const several = agents.length > 1;
  const kept = sessionRecordOf(agent.record?.state);
  const ends = kept?.limitEndsAt ? limitEndWords(kept.limitEndsAt, now) : null;
  const said = recordedWords(agent);
  return (
    <div className="an" data-testid="account-used-up">
      <Ask plate={onItsPage}>
      <p className="an-words">{agent.word.reason} {several ? 'They cannot' : 'It cannot'} go on before that.</p>
      <Those agents={agents} doors={doors} />
      <div className="an-keys">
        <Button look="primary" onClick={() => goOnWith(agents, 'model', doors)}>Go on with another model</Button>
        <Button onClick={() => goOnWith(agents, 'login', doors)}>Use another login</Button>
        <Button refused={busy ? 'It is on its way' : null} onClick={() => void run('stop', eachOf(agents, ({ id }) => acts.letGo(id)))}>{busy ? 'Stopping…' : several ? `Stop all ${agents.length}` : WORDS.agentVerbs.stop}</Button>
        <ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />
      </div>
      </Ask>
      <p className="wd-quiet">{several ? 'Either way a new agent takes over from each of them, and first reads what it did. These end.' : 'Either way a new agent takes over, and first reads what this one did. This one ends.'} {ends ? `Or wait: after ${ends} you are asked whether ${several ? 'they' : 'it'} should go on.` : ''}</p>
      <Problem>{problem}</Problem>
      {said ? <Behind name="What the provider said"><p className="wd-quiet">“{said}”</p></Behind> : null}
    </div>
  );
}

function CutOff({ agents, doors, onItsPage, onDone, acts }: With) {
  const { busy, problem, run } = useAct(onDone);
  const [agent] = agents as [Agent];
  const several = agents.length > 1;
  return (
    <div className="an" data-testid="cut-off">
      <Ask plate={onItsPage}>
      <p className="an-words">{agent.word.case === 'cut_off' ? several ? agent.word.reason!.replace('It came back', 'tm8 restarted while they worked. They came back').replace('waits', 'wait') : `tm8 restarted while it worked. ${agent.word.reason}` : agent.word.reason}</p>
      <Those agents={agents} doors={doors} />
      <div className="an-keys">
        <Button look="primary" refused={busy ? 'It is on its way' : null} onClick={() => void run('go', eachOf(agents, acts.goOn))}>{busy === 'go' ? 'Telling…' : several ? `Tell all ${agents.length} to go on` : 'Tell it to go on'}</Button>
        <Button refused={busy ? 'It is on its way' : null} onClick={() => void run('stop', eachOf(agents, ({ id }) => acts.letGo(id)))}>{busy === 'stop' ? 'Stopping…' : several ? 'Stop them' : WORDS.agentVerbs.stop}</Button>
        <ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />
      </div>
      </Ask>
      <p className="wd-quiet">{several ? 'Each is' : 'It is'} told to look first at what its last step left behind.</p>
      <Problem>{problem}</Problem>
    </div>
  );
}

/* ---------------------------------------------------------- broken ones */

function Broke({ agents, now, doors, onItsPage, onDone, acts }: With) {
  const { source } = useNeedsYou();
  const { busy, problem, run } = useAct(onDone);
  const [agent] = agents as [Agent];
  const { word, session } = agent;
  const names = new Set(agents.map(({ name }) => name));
  const several = names.size > 1;
  const said = recordedWords(agent);
  const login = word.press === 'login';
  /* Those of one name are one piece of work: the last one goes on, and the others are not asked about any more. */
  const again = () => (several ? eachOf(agents, ({ id }) => acts.again(id))() : acts.again(agent.id).then(() => eachOf(agents.slice(1), ({ id }) => acts.letGo(id))()));
  return (
    <div className="an" data-testid="broke">
      <p className="an-words">{several ? null : `${agents.length > 1 ? `${agents.length} times, the last ${past(agent.since, now)}. ` : ''}`}{word.reason}{several || session.endedAt === null || word.case === 'ended' ? null : ' Its work is still open.'}</p>
      {several ? <Those agents={agents} doors={doors} /> : null}
      {!onItsPage && !several && source ? <LastWord agent={agent} now={now} /> : null}
      <div className="an-keys">
        {login ? <Button look="primary" onClick={() => doors.openView({ view: 'settings', section: 'credentials' })}>Connect a login</Button> : null}
        <Button look={login ? 'plain' : 'primary'} refused={busy ? 'It is on its way' : null} onClick={() => void run('again', again)}>{busy === 'again' ? 'Starting…' : several ? `Start all ${agents.length} again` : WORDS.agentVerbs.again}</Button>
        <Button refused={busy ? 'It is on its way' : null} onClick={() => void run('stop', eachOf(agents, ({ id }) => acts.letGo(id)))}>{busy === 'stop' ? 'Letting go…' : agents.length > 1 ? 'Let them go' : WORDS.agentVerbs.letGo}</Button>
        <ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />
      </div>
      <Problem>{problem}</Problem>
      {said ? <Behind name="What tm8 wrote down"><p className="wd-quiet">{said}</p></Behind> : null}
    </div>
  );
}
/** How far it was: the last thing it wrote. */
function LastWord({ agent, now }: { agent: Agent; now: number }) {
  const said = useOwnWords(useNeedsYou().source!, agent.id, { live: false, not: refusalOf(agent) });
  return said && said.length > 0 ? <OwnWords said={said.slice(0, 1)} now={now} first={1} /> : null;
}
