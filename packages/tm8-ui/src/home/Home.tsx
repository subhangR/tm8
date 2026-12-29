/**
 * HOME (28 December 2026), in four parts:
 *
 *   1. what needs the person: the first of it on the one plate of the page, the next ones quiet under it;
 *   2. one box: a chat, or an agent that starts (`Box.tsx`);
 *   3. the tasks that were touched last (`Tasks.tsx`);
 *   4. the agents that work, and of those that ended what broke and the last (`Agents.tsx`).
 *
 * The same page on the laptop and on the phone; its host says where its doors lead (`HomeDoors`). One thing on it is the
 * next one to do: the first question, and when nothing waits, the box. On the laptop the names stand on one edge and what
 * they hold on another, 840 wide like the box; on the phone a name stands over what it holds.
 *
 * A list here is a look, not the list: three rows, how many there are in all, and one door to all of them. So it is a
 * dozen rows at the most. Nothing on it is made up. A number stands only once the server has given it, a list that could
 * not be read says so, and an agent that tm8 has not confirmed reads "Checking".
 */
import { useEffect, useId, useMemo, type ReactNode } from 'react';
import { roughly } from '../agents-board/agents';
import { workReads } from '../agents-board/reads';
import { useAttentionOptional, useNeedsYou, type NeedsYouItem } from '../attention';
import { AGENT_TYPE, idsIn, KindIcon, plainSentence, WORDS } from '../domain';
import { Avatar, EmptyState, Notice, Row, Rows, StateMark } from '../kit';
import { useMobileSurface } from '../mobile/surface';
import type { GateData } from '../views/useGateData';
import { Agents, OlderAgents } from './Agents';
import { Box } from './Box';
import { Part, Wait } from './Part';
import { Tasks } from './Tasks';
import './home.css';

const NEEDS = 3;

export interface HomeDoors {
  openEntity(kind: string, id: string): void;
  /** The list of a type. */
  openList(kind: string): void;
  /** Needs you, at one of the things that wait or at the first. */
  openNeedsYou(item: string | null): void;
  /** All agents. */
  openAgents(): void;
}

export interface HomeProps {
  data: GateData;
  doors: HomeDoors;
  /** One line above everything: tabs to bring back. */
  notices?: ReactNode;
  /** One line under the lists: what is not set up yet. It never stands over what needs the person. */
  setup?: ReactNode;
}

export function Home({ data, doors, notices, setup }: HomeProps) {
  const board = data.seam.commands.workBoard;
  const { spaceId } = data;
  const reads = useMemo(() => (board && spaceId ? workReads(board, spaceId) : null), [board, spaceId]);
  /* The phone's top has a name on every page. On the laptop the open tabs stand where it would, so the page says it. */
  const { oneSurface: phone } = useMobileSurface();
  return (
    <div className="hm" data-testid="home">
      <div className="hm-col">
        {phone ? null : <h1 className="kit-hidden">{WORDS.home}</h1>}
        <div className="hm-notices">{notices}</div>
        <NeedsYou doors={doors} />
        <Box key={`box:${spaceId}`} data={data} doors={doors} />
        <Tasks data={data} doors={doors} />
        {reads ? <Agents key={`agents:${spaceId}`} reads={reads} doors={doors} /> : <OlderAgents data={data} doors={doors} />}
        <div className="hm-notices">{setup}</div>
      </div>
    </div>
  );
}

function NeedsYou({ doors }: { doors: HomeDoors }) {
  const id = useId();
  const { oneSurface: phone } = useMobileSurface();
  const { items, count, ready, refresh, now } = useNeedsYou();
  const api = useAttentionOptional();
  const shown = items.slice(0, NEEDS);
  /* A question may name an entry by its id. A person reads its name. */
  const named = shown.flatMap((item) => idsIn(item.says)).join(' ');
  const readNames = api?.readNames;
  useEffect(() => {
    if (named) readNames?.(named.split(' '));
  }, [named, readNames]);
  const seeAll = () => doors.openNeedsYou(null);

  if (api?.status === 'error') {
    return (
      <Part name={WORDS.needsYou} count={null} some={false} all={seeAll} testId="home-needs-you">
        <Notice title="What waits for you could not be loaded" actions={[{ label: WORDS.tryAgain, run: refresh }]}>
          Something may be waiting all the same.
        </Notice>
      </Part>
    );
  }
  /* Nothing waits: one line without a heading and without the plate, and the box under it is the first thing on the page.
     The same while it is being read, so nothing moves when the answer is that nothing waits. */
  if (shown.length === 0) {
    return (
      <section className="hm-quiet" aria-label={WORDS.needsYou} data-testid="home-needs-you">
        {ready ? <EmptyState testId="home-nothing-waits">{WORDS.nothingWaits}</EmptyState> : <Wait />}
      </section>
    );
  }
  const need = (item: NeedsYouItem) => (
    <Need key={item.id} first={item === shown[0]} item={item} now={now || Date.now()} nameOf={(ref) => api?.nameOf(ref)?.title} onOpen={() => doors.openNeedsYou(item.id)} />
  );
  /* On the phone it stands on the plate, beside the name; on the laptop under it, where the next ones begin. */
  const door = <button type="button" className="kit-listhead__door" onClick={seeAll}>See all</button>;
  const number = count.toLocaleString('en');
  return (
    <section className="hm-needs" aria-labelledby={id} data-testid="home-needs-you">
      <div className="hm-needs__plate kit-plate">
        <div className="hm-needs__head">
          <h2 className="hm-needs__name" id={id}>
            {WORDS.needsYou}{' '}
            {ready ? <span className="hm-needs__count" data-digits={number.length}>{number}</span> : null}
          </h2>
          {phone ? door : null}
        </div>
        <Rows label={WORDS.needsYou}>{need(shown[0]!)}</Rows>
      </div>
      <div className="hm-needs__next">
        {phone ? null : door}
        {shown.length > 1 ? <Rows label="The next ones">{shown.slice(1).map(need)}</Rows> : null}
      </div>
    </section>
  );
}

/**
 * A question is its own title, as it was asked. An agent that stopped is called by its job, and its word says how; several
 * that stopped for one reason are one line, with that reason. The first one is the thing to do now, and looks like it.
 */
function Need({ item, first, now, nameOf, onOpen }: { item: NeedsYouItem; first: boolean; now: number; nameOf(id: string): string | undefined; onOpen(): void }) {
  /* On the phone the title has the whole width and as many lines as a question needs, and the rest stands under it. */
  const { oneSurface: phone } = useMobileSurface();
  const { who } = item;
  const asked = item.kind === 'question';
  const title = asked ? plainSentence(item.says, nameOf)
    : item.agents.length > 1 ? [item.about, item.says].filter(Boolean).join('. ')
      : item.about ?? item.says;
  const since = roughly(now - Date.parse(item.at));
  const rest = asked ? [who?.name, since].filter(Boolean).join(' · ') : <StateMark tone={item.tone}>{`${item.word} · ${since}`}</StateMark>;
  return (
    <Row
      first={first}
      lead={who ? <Avatar actorId={who.id} provenance={who.isAgent ? 'agent' : 'human'} label={who.name} src={who.avatar ?? null} size={first ? 32 : 24} /> : <KindIcon kind={AGENT_TYPE} size={first ? 24 : 18} />}
      title={<span title={title}>{title}</span>}
      {...(phone || first ? { detail: rest } : { aside: rest })}
      onOpen={onOpen}
      testId="home-ask"
    />
  );
}
