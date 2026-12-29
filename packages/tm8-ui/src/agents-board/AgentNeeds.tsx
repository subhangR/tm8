/**
 * WHAT AN AGENT NEEDS OF A PERSON, WITH THE BUTTONS THAT GIVE IT: finished work to accept or send back, a used-up account,
 * a restart, a broken one. The same on the page of the agent and in the list of what waits, where one item can hold several
 * agents that need the same. A question is answered by the card of its request (`attention/RequestCard`).
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useNeedsYou } from '../attention/needs-you-store';
import type { NeedsYouDoors } from '../attention/RequestCard';
import { accountNameOf, limitEndWords, sessionRecordOf } from '../domain/session-outcome';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import { count } from '../observability/words';
import { askToStart } from '../new-session/start-request';
import { recordedWords, type AgentActs } from './acts';
import { past, whoOf, type Agent } from './agents';
import { Ending } from './Ending';
import { Changes, Criteria, OwnWords, PullRequests, refusalOf, useAsked, useChanges, useOwnWords } from './WorkDone';
import './agent-needs.css';

export interface AgentNeedsProps {
  /** The last one first. Several: they need the same, and one press gives it to all. */
  agents: readonly Agent[];
  now: number;
  doors: NeedsYouDoors;
  /** It stands on the page of the agent, which has its words and its changes below. */
  onItsPage?: boolean;
  /** It was given, and the item is about to go. `said`: what became of it, in a sentence, for where the item stood. */
  onDone?(said: string): void;
}

/** One press after the other. What the server says against it stays beside the button. `said`: what is done when it is done. */
export function useAct(onDone?: (said: string) => void) {
  const { refresh } = useNeedsYou();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const working = useRef(false);
  const run = async (what: string, act: () => Promise<unknown>, said = ''): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setBusy(what);
    setProblem(null);
    try {
      await act();
      onDone?.(said);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : String(error));
    }
    working.current = false;
    setBusy(null);
    refresh();
  };
  return { busy, problem, run };
}
/** "3 agents were told to go on.", and one of them by its name. Those of one name are one piece of work. */
export const became = (agents: readonly Agent[], one: string, several = one.replace(/^was /, 'were ')): string =>
  (new Set(agents.map(({ name }) => name)).size > 1 ? `${count(agents.length, 'agent')} ${several}.` : `${agents[0]?.name ?? 'It'} ${one}.`);
export const ended = (agents: readonly Agent[]): string => (agents.some(({ session }) => session.endedAt === null) ? became(agents, 'was stopped') : became(agents, 'counts as stopped now', 'count as stopped now'));

/** The same for each of several. One that fails does not keep the others from it: it is said which it was, and how many. */
export const eachOf = (agents: readonly Agent[], act: (agent: Agent) => Promise<unknown>) => async (): Promise<void> => {
  const failed: string[] = [];
  for (const agent of agents) {
    try { await act(agent); } catch (error) {
      if (agents.length === 1) throw error;
      failed.push(`${agent.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed.length > 0) throw new Error(`${failed.length} of ${agents.length} did not. ${failed[0]}`);
};

/**
 * The words and the buttons. Where the agent asks something of a person, they are the one thing to do on its page and lie on
 * the plate. One that broke or whose account is used up has stopped: that is told with a red lamp above, and asks nothing of
 * its own. In a list the line above them is the plate.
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
    case 'cut_off': case 'limit_over': return <GoOn {...props} acts={acts} />;
    case 'idle': case 'idle_no_tasks': return null;
    case 'ready': case 'finished_not_closed': return <LookAtWork key={agent.id} {...props} acts={acts} />;
    default: return <Broke {...props} acts={acts} />;
  }
}
type With = AgentNeedsProps & { acts: AgentActs };

/* ---------------------------------------------------------- finished work */

/**
 * What a press on Accept changes, and what it does not: that the work is good does not bring it into the project. That is said
 * in words that also hold for somebody who has never merged anything, and then with the pull request that it takes.
 */
export function acceptDoes({ session: s }: Pick<Agent, 'session'>): string {
  const open = s.pullRequests.filter(({ state }) => state === 'open' || state === 'draft');
  const over = s.task?.status === 'done' || s.task?.status === 'cancelled';
  const tasks = s.tasks > 1 ? 'the tasks it handed in' : s.tasks === 1 && !over ? 'its task' : null;
  const does = s.endedAt !== null ? `marks ${tasks ? `${tasks} and the agent` : 'the agent'} as done` : tasks ? `marks ${tasks} as done and closes the agent` : 'closes the agent';
  return `Accept ${does}.${open.length === 0 ? '' : ` What it changed is not in the project yet: that comes when somebody merges ${open.length === 1 ? `pull request #${open[0]!.number}` : 'its pull requests'}.`}`;
}

/**
 * Looked at, and accepted or sent back, in one place: what the agent says it did, what it changed, what it was asked for,
 * and the two answers. Sent back it goes on with what is missing. What is written there is kept until it is sent, also when
 * the person closes the field or looks at something else.
 */
function LookAtWork({ agents, now, doors, onItsPage, onDone, acts }: With) {
  const agent = agents[0]!;
  const { source, unsent } = useNeedsYou();
  const { busy, problem, run } = useAct(onDone);
  const [missing, setMissing] = useState(() => unsent.get(agent.id) ?? '');
  const [writing, setWriting] = useState(missing !== '');
  const [empty, setEmpty] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const write = (words: string) => {
    setMissing(words);
    setEmpty(false);
    if (words) unsent.set(agent.id, words); else unsent.delete(agent.id);
  };
  const answer = (what: string, act: () => Promise<void>, said: string) => void run(what, async () => { await act(); unsent.delete(agent.id); }, became([agent], said));
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!missing.trim()) { setEmpty(true); field.current?.focus(); return; }
    answer('back', () => acts.sendBack(agent, missing.trim()), 'was sent back');
  };
  const show = (form: boolean) => {
    setWriting(form);
    requestAnimationFrame(() => (form ? field.current : keys.current?.querySelector<HTMLElement>('[data-back]'))?.focus());
  };
  const label = useId();
  return (
    <div className="an" data-testid="look-at-work">
      {!onItsPage && source ? <ItsWork agent={agent} now={now} doors={doors} /> : null}
      {agents.length > 1 ? <p className="wd-quiet">{agents.length - 1} more of this name ended the same way.</p> : null}
      {!writing ? (
        <>
          <Ask plate={onItsPage}>
            {onItsPage ? <p className="an-words">{agent.word.reason}</p> : null}
            <div className="an-keys" ref={keys}>
              <Button look="primary" refused={busy ? 'It is on its way' : null} onClick={() => answer('accept', () => acts.accept(agent), 'was accepted')}>{busy === 'accept' ? 'Accepting…' : 'Accept'}</Button>
              <Button data-back="" refused={busy ? 'It is on its way' : null} onClick={() => show(true)}>Send back</Button>
              <ToPage agent={agent} doors={doors} onItsPage={onItsPage} />
            </div>
          </Ask>
          <p className="wd-quiet">{acceptDoes(agent)}</p>
        </>
      ) : (
        <form className="an-form" onSubmit={send}>
          <label htmlFor={label}>What is missing?</label>
          <textarea id={label} ref={field} data-keeps-draft rows={3} value={missing} readOnly={busy !== null} onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }} />
          {empty ? <Problem>Say what is missing, so that the agent knows what to do.</Problem> : null}
          <div className="an-keys">
            <Button type="submit" look="primary">{busy === 'back' ? 'Sending back…' : 'Send back'}</Button>
            <Button look="quiet" onClick={() => show(false)}>Cancel</Button>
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

/** The account is used up, and nothing goes on before its limit ends. */
function UsedUp({ agents, now, doors, onItsPage, onDone, acts }: With) {
  const { busy, problem, run } = useAct(onDone);
  const [agent] = agents as [Agent];
  const several = agents.length > 1;
  const kept = sessionRecordOf(agent.record?.state);
  const ends = kept?.limitEndsAt ? limitEndWords(kept.limitEndsAt, now) : null;
  const said = recordedWords(agent);
  return (
    <div className="an" data-testid="account-used-up">
      <p className="an-words">{agent.word.reason} {several ? 'They cannot' : 'It cannot'} go on before that.</p>
      <Those agents={agents} doors={doors} />
      <Ending agents={agents} busy={busy} onEnd={(all) => void run('end', eachOf(all, ({ id }) => acts.letGo(id)), ended(all))} after={<ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />}>
        <Button look="primary" onClick={() => goOnWith(agents, 'model', doors)}>Go on with another model</Button>
        <Button onClick={() => goOnWith(agents, 'login', doors)}>Use another login</Button>
      </Ending>
      <p className="wd-quiet">{several ? 'Either way a new agent takes over from each of them, and first reads what it did. These end.' : 'Either way a new agent takes over, and first reads what this one did. This one ends.'} {ends ? `Or wait: after ${ends} you are asked whether ${several ? 'they' : 'it'} should go on.` : ''}</p>
      <Problem>{problem}</Problem>
      {said ? <Behind name="What the provider said"><p className="wd-quiet">“{said}”</p></Behind> : null}
    </div>
  );
}

/** "It came back at 21:22 and waits to be told to go on.", of several. */
const ofSeveral = (reason: string): string => reason.replace(/^It (is )?/, (_, is) => (is ? 'They are ' : 'They ')).replace('waits', 'wait');

/** What stopped them is over, a restart or a limit, and they stand still until somebody says so. */
function GoOn({ agents, doors, onItsPage, onDone, acts }: With) {
  const { busy, problem, run } = useAct(onDone);
  const [agent] = agents as [Agent];
  const several = agents.length > 1;
  const account = accountNameOf(agent.session.model);
  const was = agent.word.case === 'cut_off' ? `tm8 restarted while ${several ? 'they' : 'it'} worked.` : `${account ? `The ${account}` : several ? 'Their' : 'Its'} account works again.`;
  return (
    <div className="an" data-testid="go-on">
      <Ask plate={onItsPage}>
        <p className="an-words">{was} {several ? ofSeveral(agent.word.reason!) : agent.word.reason}</p>
        <Those agents={agents} doors={doors} />
        <Ending agents={agents} busy={busy} onEnd={(all) => void run('end', eachOf(all, ({ id }) => acts.letGo(id)), ended(all))} after={<ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />}>
          <Button look="primary" refused={busy ? 'It is on its way' : null} onClick={() => void run('go', eachOf(agents, acts.goOn), became(agents, 'was told to go on'))}>{busy === 'go' ? 'Telling…' : several ? `Tell all ${agents.length} to go on` : 'Tell it to go on'}</Button>
        </Ending>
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
      <Ending agents={agents} busy={busy} onEnd={(all) => void run('end', eachOf(all, ({ id }) => acts.letGo(id)), ended(all))} after={<ToPage agent={agent} doors={doors} onItsPage={onItsPage || several} />}>
        {login ? <Button look="primary" onClick={() => doors.openView({ view: 'settings', section: 'credentials' })}>Connect a login</Button> : null}
        <Button look={login ? 'plain' : 'primary'} refused={busy ? 'It is on its way' : null} onClick={() => void run('again', again, became(agents, 'was started again'))}>{busy === 'again' ? 'Starting…' : several ? `Start all ${agents.length} again` : WORDS.agentVerbs.again}</Button>
      </Ending>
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
