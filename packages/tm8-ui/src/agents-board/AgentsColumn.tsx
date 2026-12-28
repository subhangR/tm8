/**
 * THE AGENTS BESIDE ONE OF THEM: the three lists of their page in a narrow column, so that whoever looks at one agent is one
 * press from the next. A press opens that agent, and its page has what it needs at the top. Only what is about several
 * agents at once, or about something else, is answered on the page Needs you.
 *
 * Narrow means fewer words, not smaller ones. The heading says that they work, so their lines have the job and since when.
 * Where the state differs from line to line, it stands under the job.
 */
import { useState, type ReactNode, type Ref } from 'react';
import type { EntityId } from '@tm8/contract';
import type { NeedsYouItem } from '../attention/needs-you-items';
import { useNeedsYou } from '../attention/needs-you-store';
import { NO_NAME } from '../attention/attention-selectors';
import { STATE_TONE } from '../domain/session-outcome';
import { WORDS } from '../domain/words';
import { Button, EmptyState, ListHeading, Notice, Row, StateMark } from '../kit';
import { absTime } from '../kit/time';
import { instant } from '../observability/words';
import { roughly, rowWords, type Agent } from './agents';
import { Face } from './row';
import './agents-column.css';

/** What is seen of a list before "Show all". */
const NEEDS = 6;
const WORKING = 12;
const ENDED = 6;

export interface AgentsColumnProps {
  /** The agent that is open beside this. */
  openId: string | null;
  openAgent(id: EntityId): void;
  /** To the page Needs you, with this item open. */
  openItem(id: EntityId): void;
  /** To the page with all of them. */
  openAll(): void;
  startAgent(): void;
  /** On the part that scrolls. */
  bodyRef?: Ref<HTMLDivElement>;
}

export function AgentsColumn({ openId, openAgent, openItem, openAll, startAgent, bodyRef }: AgentsColumnProps) {
  const { lists, agents, ready, now, refresh } = useNeedsYou();
  const failed = ready && agents === null;
  return (
    <div className="ac" data-testid="agents-column">
      <header className="ac-head">
        <h2>{WORDS.agents}</h2>
        <Button onClick={startAgent}>{WORDS.startAgent}</Button>
      </header>
      <div className="ac-body" ref={bodyRef}>
        {failed ? <Notice title="The agents could not be loaded" actions={[{ label: WORDS.tryAgain, run: refresh }]}>They go on. Only this list did not get an answer.</Notice>
          : !lists ? <EmptyState>Loading the agents</EmptyState>
            : lists.needs.length + lists.working.length + lists.ended.length === 0 ? <EmptyState>No agent is here yet.</EmptyState> : (
              <>
                <Part name={WORDS.agentsNeedYou} count={lists.needs.length} all={lists.needs} first={NEEDS} open={(item) => item.agents.some(({ id }) => id === openId)}>
                  {(item) => <Item key={item.id} item={item} now={now} openId={openId} openAgent={openAgent} openItem={openItem} />}
                </Part>
                <Part name={WORDS.working} count={lists.working.length} all={lists.working} first={WORKING} open={({ id }) => id === openId}>
                  {(agent) => <One key={agent.id} agent={agent} now={now} current={agent.id === openId} open={openAgent} />}
                </Part>
                <Part name={WORDS.ended} count={lists.endedCount} all={lists.ended} first={ENDED} open={({ id }) => id === openId} onAll={openAll}>
                  {(agent) => <One key={agent.id} agent={agent} now={now} current={agent.id === openId} open={openAgent} broke={lists.broken.includes(agent)} />}
                </Part>
              </>
            )}
      </div>
    </div>
  );
}

/** One of the lists. The open one is always seen, also when it stands far down. `onAll`: where all of them are. */
function Part<T>({ name, count, all, first, open, onAll, children }: { name: string; count: number; all: readonly T[]; first: number; open(one: T): boolean; onAll?(): void; children(one: T): ReactNode }) {
  const [more, setMore] = useState(false);
  if (count === 0) return null;
  const shown = all.filter((one, n) => more || n < first || open(one));
  return (
    <section className="ac-part" aria-label={name}>
      <ListHeading count={count}>{name}</ListHeading>
      <ul className="kit-rows" aria-label={name}>{shown.map(children)}</ul>
      {count > shown.length || more ? <Button look="quiet" className="ac-more" onClick={onAll ?? (() => setMore(!more))}>{more ? 'Show less' : `Show all ${count}`}</Button> : null}
    </section>
  );
}

const Since = ({ at, now }: { at: number; now: number }) => <time dateTime={new Date(at).toISOString()} title={absTime(at)}>{roughly(now - at)}</time>;

function Item({ item, now, openId, openAgent, openItem }: { item: NeedsYouItem; now: number } & Pick<AgentsColumnProps, 'openId' | 'openAgent' | 'openItem'>) {
  // What one agent asks on itself, or how that one stands.
  const one = item.agents.length === 1 && (item.row === null || item.id === item.agents[0]!.id) ? item.agents[0]!.id as EntityId : null;
  return (
    <li className="ac-item" data-session-node={one ?? undefined}>
      <Row lead={<Face who={item.who} />} title={<span title={item.about ?? undefined}>{item.about ?? NO_NAME}</span>} detail={<StateMark tone={item.tone}>{item.word}</StateMark>} aside={<Since at={instant(item.at)} now={now} />}
        current={one !== null && one === openId} onOpen={() => (one ? openAgent(one) : openItem(item.id))} testId="agents-column-row" />
    </li>
  );
}

function One({ agent, now, current, open, broke = false }: { agent: Agent; now: number; current: boolean; open(id: EntityId): void; broke?: boolean }) {
  const mate = agent.session.teammate;
  const { word } = rowWords(agent, now);
  // The heading has said it, unless this one starts, rests, or broke.
  const says = agent.list === 'ended' ? broke : agent.word.case !== 'working';
  return (
    <li className="ac-item" data-session-node={agent.id}>
      <Row lead={<Face who={mate ? { id: mate.id, name: mate.title ?? 'A teammate without a name', isAgent: true } : null} />} title={<span title={agent.name}>{agent.name}</span>}
        {...(says ? { detail: <StateMark tone={STATE_TONE[agent.word.tone]}>{word}</StateMark> } : {})} aside={<Since at={agent.since} now={now} />}
        current={current} onOpen={() => open(agent.id as EntityId)} testId="agents-column-row" />
    </li>
  );
}
