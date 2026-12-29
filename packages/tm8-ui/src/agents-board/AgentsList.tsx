/**
 * THE AGENTS, in three lists: who needs me, who works, who has ended. One line for each agent, and every line reads the
 * same way: its job, how it stands, whose work it is, since when.
 *
 * What needs the person is the same list as on the page Needs you, with the same answers in place. What works stands under
 * it, with the step each agent takes at this moment. What has ended is folded after the newest five, however many there
 * are, and a search finds the old ones.
 */
import { useEffect, useMemo, useState } from 'react';
import { groupOf, type AgentsBoard, type EntityId, type PullRequestList } from '@tm8/contract';
import { NeedsYouList } from '../attention/NeedsYouList';
import { useNeedsYou } from '../attention/needs-you-store';
import { STATE_TONE, sessionRowWord } from '../domain/session-outcome';
import { WORDS } from '../domain/words';
import { Button, EmptyState, ListHeading, Row, Rows } from '../kit';
import { count, dayName, instant } from '../observability/words';
import { eachOf, useAct } from './AgentNeeds';
import { dayAndTime, dayWord, daysOf, findIn, rowWords, type Agent } from './agents';
import { Ending } from './Ending';
import { listsOf, type AgentLists } from './lists';
import type { LastLook } from './last-looked';
import type { Doing, FoundAgent } from './port';
import { useWork, type WorkReads } from './reads';
import { AgentLine, Face, Who } from './row';
import { useDoors } from './view';

/** What is read from the top. The rest is one press away. */
const WORKING = 12;
const ENDED = 5;
const FOUND = 20;
const BROKE = 'What broke';

export interface AgentsListProps {
  agents: readonly Agent[];
  board: AgentsBoard;
  reads: WorkReads;
  look: LastLook;
  now: number;
  /** Of what has ended only what broke, from the start. */
  onlyBroken: boolean;
}

export function AgentsList({ agents, board, reads, look, now, onlyBroken }: AgentsListProps) {
  const { openPage, requests } = useDoors();
  const [words, setWords] = useState('');
  const { items } = useNeedsYou();
  const lists = useMemo(() => listsOf(agents, items, board), [agents, items, board]);
  const { needs, working } = lists;
  const doing = useWork(reads.doing, null, reads.onStep).data;
  const pulls = useWork(reads.pullRequests, null, reads.onMoved).data;
  const over = <Ended lists={lists} since={board.since} look={look} now={now} onlyBroken={onlyBroken} />;
  return (
    <>
      <header className="al-top">
        <label className="al-find">
          <span className="kit-hidden">Search every agent</span>
          <input type="search" value={words} placeholder="Search every agent" onChange={(e) => setWords(e.target.value)} />
        </label>
        <Button look="primary" onClick={() => requests.openView({ view: 'newSession' })}>{WORDS.startAgent}</Button>
      </header>
      {words.trim() ? <Found words={words.trim()} agents={agents} find={reads.find} now={now} /> : (
        <>
          {/* Whoever came for what broke has it first. */}
          {onlyBroken ? over : null}
          {needs.length > 0 ? <Needs items={needs} /> : null}
          <Working agents={working} doing={doing} now={now} />
          {onlyBroken ? null : over}
          {pulls ? <p className="al-pulls"><button type="button" className="wd-door" onClick={() => openPage('pull-requests')}>Pull requests</button> <span>{pullsLine(pulls, now)}</span></p> : null}
        </>
      )}
    </>
  );
}

/** "2 are ready to merge, 1 needs a fix": what a person can do there now. */
function pullsLine({ open }: PullRequestList, now: number): string {
  const n = (group: string) => open.filter((pr) => groupOf(pr, now) === group).length;
  const [ready, fix] = [n('merge'), n('fix')];
  const said = [ready > 0 ? `${ready} ${ready === 1 ? 'is' : 'are'} ready to merge` : '', fix > 0 ? `${fix} ${fix === 1 ? 'needs' : 'need'} a fix` : ''].filter(Boolean).join(', ');
  return said || (open.length === 0 ? 'none is open' : `${open.length} open, none needs you`);
}

function Needs({ items }: { items: Parameters<typeof NeedsYouList>[0]['items'] }) {
  const { requests } = useDoors();
  const [open, setOpen] = useState<EntityId | null>(null);
  return (
    <section className="al-part" aria-label={WORDS.agentsNeedYou}>
      <ListHeading count={items.length}>{WORDS.agentsNeedYou}</ListHeading>
      <NeedsYouList label={WORDS.agentsNeedYou} items={items} open={open} onOpen={setOpen} doors={requests} onAnswered={(item, last) => { if (last && open === item) setOpen(null); }} />
    </section>
  );
}

/** One agent on one line. A press opens it. */
export function AgentRow({ agent, now, doing }: { agent: Agent; now: number; doing?: Doing | undefined }) {
  const { openEntity } = useDoors();
  const { word, rest } = rowWords(agent, now, doing);
  const stepping = agent.word.case === 'working' && doing?.step;
  return (
    <Row
      lead={<Face who={agent.session.teammate ? { id: agent.session.teammate.id, name: agent.session.teammate.title ?? 'A teammate without a name', isAgent: true } : null} />}
      title={<AgentLine name={agent.name} word={stepping ? '' : word} rest={stepping ? [word, rest].filter(Boolean).join(', ') : rest} tone={STATE_TONE[agent.word.tone]} spoken="Working" />}
      aside={<Who name={agent.session.teammate?.title} since={agent.since} now={now} />}
      onOpen={() => openEntity(agent.id, 'work_session')}
      testId="agent-row"
    />
  );
}

function Working({ agents, doing, now }: { agents: readonly Agent[]; doing: ReadonlyMap<string, Doing> | null; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? agents : agents.slice(0, WORKING);
  return (
    <section className="al-part ag-list" aria-label={WORDS.working}>
      <ListHeading count={agents.length}>{WORDS.working}</ListHeading>
      {agents.length === 0 ? <EmptyState>No agent is working.</EmptyState> : (
        <Rows label={WORDS.working}>{shown.map((agent) => <AgentRow key={agent.id} agent={agent} now={now} doing={doing?.get(agent.id)} />)}</Rows>
      )}
      {agents.length > WORKING ? <More all={all} n={agents.length} first={WORKING} press={() => setAll(!all)} /> : null}
    </section>
  );
}
const More = ({ all, n, first, press }: { all: boolean; n: number; first: number; press(): void }) =>
  <Button look="quiet" className="al-more" aria-expanded={all} onClick={press}>{all ? `Show the first ${first}` : `Show all ${n.toLocaleString('en')}`}</Button>;

function Ended({ lists: { ended, endedCount, faults, faultsCount }, since, look, now, onlyBroken }: { lists: AgentLists; since: string; look: LastLook; now: number; onlyBroken: boolean }) {
  const [only, setOnly] = useState(onlyBroken);
  const [all, setAll] = useState(onlyBroken);
  const [agents, total] = only ? [faults, faultsCount ?? faults.length] : [ended, endedCount];
  const fresh = look.first || only ? 0 : agents.filter((a) => a.since > look.at).length;
  return (
    <section className="al-part ag-list" aria-label={only ? BROKE : WORDS.ended}>
      <ListHeading count={only ? faultsCount : total} door={only ? { label: 'All that ended', onOpen: () => { setOnly(false); setAll(false); } } : faults.length > 0 ? { label: 'Only what broke', onOpen: () => { setOnly(true); setAll(true); } } : null}>{only ? BROKE : WORDS.ended}</ListHeading>
      {fresh > 0 ? <p className="al-quiet">{fresh} since you last looked, {dayAndTime(look.at, now)}</p> : null}
      {only ? <LetGo agents={agents} /> : null}
      {agents.length === 0 ? <EmptyState>{only ? 'Nothing that broke is left.' : 'No agent has ended in the last days.'}</EmptyState>
        : !all ? <Rows label={WORDS.ended}>{agents.slice(0, ENDED).map((agent) => <AgentRow key={agent.id} agent={agent} now={now} />)}</Rows>
        : daysOf(agents).map((day) => (
          <div key={day.at} className="al-day">
            <h3>{dayWord(day.at, now)}</h3>
            <Rows label={`${WORDS.ended}, ${dayWord(day.at, now)}`}>{day.agents.map((agent) => <AgentRow key={agent.id} agent={agent} now={now} />)}</Rows>
          </div>
        ))}
      {agents.length > ENDED ? <More all={all} n={agents.length} first={ENDED} press={() => setAll(!all)} /> : null}
      {all && !only && total > agents.length ? <p className="al-quiet">{total.toLocaleString('en')} ended since {dayName(since.slice(0, 10))}, and the last {agents.length} are here. The search finds the others.</p> : null}
    </section>
  );
}

const asItStood = ({ id, since }: Agent): string => `${id} ${since}`;

/**
 * All that broke, for whoever wants none of it any more: one by one that is a press on each page. It takes the agents that
 * are this reader's question, as Needs you does, and no work of somebody else. How many others stand here is said beside it.
 */
function LetGo({ agents }: { agents: readonly Agent[] }) {
  const { acts } = useNeedsYou();
  const { busy, problem, run } = useAct();
  /* Those that were let go from here, each as it stood. They are asked about no more, also before the list is read again. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const own = agents.filter((agent) => agent.word.theirs && !gone.has(asItStood(agent)));
  const others = agents.filter(({ word }) => !word.theirs);
  const starters = new Set(others.map(({ record }) => record?.createdBy.displayName ?? 'somebody else'));
  if (!acts) return null;
  const end = (all: readonly Agent[]) => void run('end', eachOf(all, async (agent) => { await acts.letGo(agent.id); setGone((was) => new Set([...was, asItStood(agent)])); }));
  return (
    <div className="al-letgo">
      {own.length > 1 ? (
        <Ending agents={own} busy={busy} onEnd={end}
          after={others.length > 0 ? <span className="wd-quiet">{others.length} more {others.length === 1 ? 'was' : 'were'} started by {starters.size === 1 ? [...starters][0] : 'others'}.</span> : null} />
      ) : null}
      {/* The lines are gone with the press, so it is said where they went. */}
      <p className="wd-quiet" role="status">{gone.size > 0 && !busy ? `${count(gone.size, 'agent')} ${gone.size === 1 ? 'counts' : 'count'} as stopped now.` : ''}</p>
      {problem ? <p className="an-problem" role="alert">{problem}</p> : null}
    </div>
  );
}

/** What the board has is found at once, by its task, its teammate and its project too. Older ones are found by their name, a moment later. */
function Found({ words, agents, find, now }: { words: string; agents: readonly Agent[]; find: WorkReads['find']; now: number }) {
  const { openEntity } = useDoors();
  const [older, setOlder] = useState<{ words: string; found: FoundAgent[] | null } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let over = false;
    const got = (found: FoundAgent[] | null) => { if (!over) setOlder({ words, found }); };
    const timer = setTimeout(() => find(words).then(got, () => got(null)), 250);
    return () => { over = true; clearTimeout(timer); };
  }, [words, find]);
  const here = useMemo(() => findIn(agents, words).sort((a, b) => Number(a.list === 'ended') - Number(b.list === 'ended') || b.since - a.since), [agents, words]);
  const known = new Set(here.map(({ id }) => id));
  const answered = older?.words === words;
  const old = (older?.found ?? []).filter(({ id }) => !known.has(id));
  const n = here.length + old.length;
  const rows = [
    ...here.map((agent) => <AgentRow key={agent.id} agent={agent} now={now} />),
    ...old.map((a) => {
      // Nobody has asked the server whether one that is still recorded as running runs.
      const word = sessionRowWord({ kind: 'work_session', ...a, exitedAt: a.endedAt }, 'unknown', { now })!;
      return (
        <Row key={a.id} testId="agent-row" lead={<Face who={null} />} title={<AgentLine name={a.title} word={word.word} tone={STATE_TONE[word.tone]} />} aside={a.endedAt ? <Who since={instant(a.endedAt)} now={now} /> : null}
          onOpen={() => openEntity(a.id, 'work_session')} />
      );
    }),
  ];
  return (
    <section className="al-part ag-list" aria-label="Agents found">
      <p className="al-quiet" role="status">
        {!answered ? 'Searching' : older.found === null ? 'The older ones could not be searched.' : n === 0 ? `No agent has “${words}” in its name, its task or its teammate.` : count(n, 'agent')}
      </p>
      {n > 0 ? <Rows label="Agents found">{all ? rows : rows.slice(0, FOUND)}</Rows> : null}
      {n > FOUND ? <More all={all} n={n} first={FOUND} press={() => setAll(!all)} /> : null}
    </section>
  );
}
