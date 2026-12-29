/**
 * THE AGENTS OF HOME: who works; and of those that ended what broke, and the last. By the one rule of the agents' page
 * (`useNeedsYou().lists`), so whoever presses "See all" finds the number they came from; who needs the person stands above
 * and in neither list. A server without that page has the lists of the type instead (`OlderAgents`).
 */
import { useMemo, type ReactNode } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { roughly, rowWords, type Agent } from '../agents-board/agents';
import type { Doing } from '../agents-board/port';
import { useWork, type WorkReads } from '../agents-board/reads';
import { useNeedsYou } from '../attention';
import { AGENT_TYPE, KindIcon, plainName, STATE_TONE, SURFACE_ART, WORDS, type QueryFilter } from '../domain';
import { Avatar, EmptyState, listTime, Notice, Row, Rows, StateMark, useNow, VectorIcon } from '../kit';
import { useMobileSurface } from '../mobile/surface';
import type { GateData } from '../views/useGateData';
import { agentLine, ENDED, endedAt, isTerminal, teammateOf, WORKING } from './agent-line';
import type { HomeDoors } from './Home';
import { Part, Wait } from './Part';

const ROWS = 3;
/** Of what broke, beside the one that ended last: over is over, and only trouble is worth a second line here. */
const BROKEN = 2;
const NONE = { working: 'No agent is working.', ended: 'No agent has ended in the last days.' } as const;

export function Agents({ reads, doors }: { reads: WorkReads; doors: HomeDoors }) {
  const { lists, now, ready, agents, refresh } = useNeedsYou();
  const doing = useWork(reads.doing, null, reads.onStep).data;
  const ended = useMemo(() => {
    if (!lists) return [];
    const broken = new Set(lists.broken.map(({ id }) => id));
    const last = lists.ended.find(({ id }) => !broken.has(id));
    return [...lists.broken.slice(0, BROKEN), ...(last ? [last] : [])];
  }, [lists]);
  /* It is known what waits, and not who works: the read of the agents failed. */
  const failed = ready && agents === null;
  const rows = (some: readonly Agent[], name: string, none: string) => (
    !lists ? <Wait />
      : some.length === 0 ? <EmptyState>{none}</EmptyState>
        : <Rows label={name}>{some.map((agent) => <AgentRow key={agent.id} agent={agent} now={now} doing={doing?.get(agent.id)} onOpen={() => doors.openEntity(AGENT_TYPE, agent.id)} />)}</Rows>
  );
  if (failed) {
    return (
      <Part name={WORDS.agents} count={null} some={false} all={doors.openAgents} testId="home-working">
        <Notice title="The agents could not be loaded" actions={[{ label: WORDS.tryAgain, run: refresh }]}>They go on. Only this page did not get an answer.</Notice>
      </Part>
    );
  }
  return (
    <>
      <Part name={WORDS.working} count={lists?.working.length ?? null} some={Boolean(lists?.working.length)} all={doors.openAgents} testId="home-working">
        {rows(lists?.working.slice(0, ROWS) ?? [], WORDS.working, NONE.working)}
      </Part>
      <Part name={WORDS.ended} count={lists?.endedCount ?? null} some={ended.length > 0} all={doors.openAgents} testId="home-ended">
        {rows(ended, WORDS.ended, NONE.ended)}
      </Part>
    </>
  );
}

/** Its job, and how it stands: the step it takes this moment while it works, and since when once it rests or is over. */
function AgentRow({ agent, now, doing, onOpen }: { agent: Agent; now: number; doing: Doing | undefined; onOpen(): void }) {
  const { word } = rowWords(agent, now, doing);
  const mate = agent.session.teammate;
  return (
    <Line
      lead={mate ? <Avatar actorId={mate.id} provenance="agent" label={mate.title ?? 'A teammate without a name'} src={null} size={24} /> : <KindIcon kind={AGENT_TYPE} size={18} />}
      name={agent.name}
      stands={<StateMark tone={STATE_TONE[agent.word.tone]}>{agent.word.state === 'working' ? word : `${word} · ${roughly(now - agent.since)}`}</StateMark>}
      onOpen={onOpen}
    />
  );
}

/** On the phone its job has the whole width, and how it stands is under it. */
function Line({ lead, name, stands, onOpen }: { lead: ReactNode; name: string; stands: ReactNode; onOpen(): void }) {
  const { oneSurface: phone } = useMobileSurface();
  return <Row lead={lead} title={<span title={name}>{name}</span>} {...(phone ? { detail: stands } : { aside: stands })} onOpen={onOpen} testId="home-agent" />;
}

/** A server without the agents' page: the type's own lists, one read each. */
export function OlderAgents({ data, doors }: { data: GateData; doors: HomeDoors }) {
  return (
    <>
      <OlderList data={data} filter={WORKING} name={WORDS.working} none={NONE.working} doors={doors} testId="home-working" />
      <OlderList data={data} filter={ENDED} name={WORDS.ended} none="No agent has ended yet." ended doors={doors} testId="home-ended" />
    </>
  );
}

function OlderList({ data, filter, name, none, ended = false, doors, testId }: {
  data: GateData;
  filter: QueryFilter;
  name: string;
  none: string;
  ended?: boolean;
  doors: HomeDoors;
  testId: string;
}) {
  const now = useNow();
  const shown = data.rowsFor(AGENT_TYPE)(filter).slice(0, ended ? 1 : ROWS);
  const { total, loading } = data.pageStateOf(AGENT_TYPE)(filter);
  return (
    <Part name={name} count={total ?? null} some={shown.length > 0} all={doors.openAgents} testId={testId}>
      {shown.length > 0 ? (
        <Rows label={name}>
          {shown.map((agent) => <OlderRow key={agent.id} agent={agent} data={data} now={now} ended={ended} onOpen={() => doors.openEntity(AGENT_TYPE, agent.id)} />)}
        </Rows>
      ) : loading ? <Wait /> : <EmptyState>{none}</EmptyState>}
    </Part>
  );
}

function OlderRow({ agent, data, now, ended, onOpen }: { agent: EntitySummary; data: GateData; now: number; ended: boolean; onOpen(): void }) {
  const { word, tone } = agentLine(agent, data.livenessOf(agent.id), now);
  const when = ended ? listTime(endedAt(agent), now) : '';
  const who = teammateOf(agent);
  const name = plainName(agent);
  return (
    <Line
      lead={isTerminal(agent) ? <VectorIcon paths={SURFACE_ART.terminal} size={18} />
        : who ? <Avatar actorId={who.id} provenance="agent" label={who.displayName} src={who.avatar} size={24} />
          : <KindIcon kind={AGENT_TYPE} size={18} />}
      name={name}
      stands={<StateMark tone={tone}>{when ? `${word} · ${when}` : word}</StateMark>}
      onOpen={onOpen}
    />
  );
}
