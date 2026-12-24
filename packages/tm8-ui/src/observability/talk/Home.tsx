/**
 * THE FIRST SCREEN OF TALK: one sentence, one graph of everybody who talked in the last hour, and one conversation. A press on a
 * line or on an agent shows that conversation instead. What is older, and every single message, are one press away.
 *
 * It is live. What is new appears by itself, and what somebody reads stays: the conversation on screen grows, but another one
 * takes its place only when they choose it.
 */
import { useMemo, useState } from 'react';
import { parseTalkParty, type TalkPair, type TalkPairsQuery } from '@tm8/contract';
import { useNow } from '../../kit';
import { count, readAt } from '../words';
import { Drawn } from './Drawn';
import { Graph } from './Graph';
import { NAMES_MAX, agentsOf, graphOf, newestOf, sessionOf, type Inside } from './nodes';
import { PAIR, joined, useConversations, useTalkRead, type Ask } from './reads';
import { useRoom } from './room';
import { NotThere, Older, QUIET, Recording, unread } from './states';
import { ending, isOf, namesIn, whoIn, type Names, type Who } from './words';

type Pairs = Ask<TalkPairsQuery>;
const HOUR: Pairs = { since: 'hour', limit: 100 };
const LAST: Pairs = { since: null, limit: 40 };
const LAST_HOUR = { since: 'hour' } as const;
/** The sentence and the graph are about all of the hour, and not only about the first page of it. */
const ALL = { atLeast: Infinity };
const ONE = { atLeast: 1 };

/**
 * "9 agents talked in the last hour. No question of that hour waits for an answer." It speaks of the questions of that hour, because
 * these are what it knows. While a part of them is still on its way, it says nothing about them.
 */
function sentence(pairs: readonly TalkPair[], complete: boolean, who: Who, names: Names, now: number): string {
  const waits = newestOf(pairs).filter((p) => ending(p, who, names, now).tone === 'wait').length;
  const questions = !complete ? '' : waits === 0 ? ' No question of that hour waits for an answer.' : ` ${count(waits, 'question')} of that hour ${waits === 1 ? 'waits' : 'wait'} for an answer.`;
  return `${count(agentsOf(pairs).size, 'agent')} talked in the last hour.${questions}`;
}
/** The one session whose agent and helpers all of these are, when there is only one. */
function onlySession(pairs: readonly TalkPair[]): string | null {
  const ids = new Set([...agentsOf(pairs).keys()].map(sessionOf));
  return ids.size === 1 ? [...ids][0]! : null;
}
/** Where the conversation of a link is looked for when it is not one of the last hour: with the one of the two who talks to fewer. */
const linked = (a: string, b: string): Pairs => ({ since: 'month', limit: 100, who: [b, a].find((key) => parseTalkParty(key)?.kind === 'helper') ?? a });

export function Home() {
  const { reads, me, place: { a, b, group, session }, go } = useRoom();
  const now = useNow();
  const ask = useMemo<Pairs>(() => ({ ...HOUR, ...(session ? { session } : {}), ...(group ? { group } : {}) }), [session, group]);
  const all = useConversations(reads, ask, ALL);
  const { data } = all.live;
  // Too many for their names, and all of one session: then the groups are those of its helpers.
  const crowd = data && !session && !all.hasMore && agentsOf(all.items).size > NAMES_MAX ? onlySession(all.items) : null;
  const within = useConversations(reads, useMemo<Pairs>(() => (crowd ? { ...HOUR, session: crowd } : ask), [ask, crowd]), ALL);
  const { items, parties, groups, hasMore } = crowd && within.live.data ? within : all;

  /*
   * WHICH CONVERSATION. The one the address names, or the newest one when the page opened. From then on it is this very
   * conversation, also when the two begin a new one or when an hour has gone by. A press on their line brings what they are at now.
   */
  const named = a && b ? `${a} ${b}` : '';
  const isNamed = (p: TalkPair): boolean => !a || !b || isOf(p, a, b);
  const nobody = data !== null && items.length === 0;
  const elsewhere = data !== null && !all.hasMore && named !== '' && !items.some(isNamed);
  const old = useConversations(reads, useMemo<Pairs>(() => (elsewhere ? linked(a!, b!) : nobody ? LAST : ask), [elsewhere, nobody, a, b, ask]), elsewhere ? undefined : ONE);
  const [kept, keep] = useState<{ named: string; pair: TalkPair } | null>(null);
  const mine = kept?.named === named ? kept.pair : undefined;
  const found = [...items, ...old.items].find((p) => (mine ? PAIR.id(p) === PAIR.id(mine) : isNamed(p)));
  if (found && found !== mine) keep({ named, pair: found });
  const { answered, failure, retry } = old.live;
  // Asked for, and not there. A refusal is an answer too, and only a read that failed can be tried again.
  const without = data !== null && !all.hasMore && !found && !mine;
  const isGone = without && (answered || (failure !== null && failure.kind !== 'failed'));
  const isUnread = without && !isGone && failure !== null;
  const shown = found ?? mine ?? (isGone ? items[0] : undefined);

  const who = useMemo(() => whoIn(joined(parties, old.parties)), [parties, old.parties]);
  const names = useMemo(() => namesIn([...items, ...old.items, ...(shown ? [shown] : [])].flatMap((p) => [p.a, p.b]), me), [items, old.items, shown, me]);
  const inside = useMemo<Inside>(() => (crowd ? { session: crowd } : { session, group }), [crowd, session, group]);
  const graph = useMemo(() => graphOf({ pairs: items, groups, who, names, now, inside }), [items, groups, who, names, now, inside]);
  const closed = useTalkRead(reads, reads.map, LAST_HOUR, false).data?.parties.filter((p) => !p.open).length ?? 0;

  // The groups of a crowd are asked for after it is known to be one. Its names do not flash up before.
  const nothing = unread(crowd && !within.live.failure ? within.live : all.live, session ? <NotThere open={() => go({})} /> : undefined);
  if (nothing || !data) return <>{nothing}</>;
  const locked = closed > 0 && <p className="tk-note">{closed === 1 ? '1 session talks' : `${closed} sessions talk`} where you may not read.</p>;
  const ways = (
    <nav className="tk-ways" aria-label="More of Talk">
      <button type="button" className="ob-door" onClick={() => go({ view: 'earlier' })}>Earlier</button>
      <button type="button" className="ob-door" onClick={() => go({ view: 'messages' })}>All messages</button>
    </nav>
  );
  if (nobody && !shown && !isUnread && (data.lastAt === null || (isGone && !named))) {
    // Notes on tasks are no conversation, but they are messages. Without anything there is nowhere to lead to.
    return (
      <>
        <h1 className="tk-says">{QUIET}</h1>
        <p className="tk-note">The next one stands here as soon as it begins.</p>
        {locked}
        <Recording recording={data.recording} />
        {data.lastAt !== null && ways}
      </>
    );
  }
  const show = (pair: TalkPair) => {
    keep({ named: `${pair.a.key} ${pair.b.key}`, pair });
    go({ view: 'line', a: pair.a.key, b: pair.b.key, ...(session ? { session } : {}), ...(group ? { group } : {}) }, { replace: true });
  };
  const name = group ? groups.find((g) => g.key === group)?.name : undefined;
  const last = shown && !named ? readAt(PAIR.at(shown)) : null;
  const words = !nobody ? sentence(items, !hasMore, who, names, now)
    : closed > 0 ? `No conversation to read in the last hour.${last ? ` This is the last one, from ${last}.` : ''}`
      : `Nobody talked in the last hour.${last ? ` This is the last conversation, from ${last}.` : ''}`;
  return (
    <>
      <div className="tk-top">
        {(group ?? session) && <button type="button" className="tk-up" onClick={() => go({})}>Everybody</button>}
        <h1 className="tk-says">{name ? `${name}: ${words}` : words}</h1>
        <Older live={all.live} at={data.readAt} />
        {!nobody && <Graph graph={graph} lit={shown} onShow={show} onInto={(place) => go(place)} />}
        {graph.more > 0 && <p className="tk-note">{count(graph.more, 'more agent')} talked. They stand under Earlier.</p>}
      </div>
      <div className="tk-talk">
        {named && isGone && <p className="tk-note" role="status">This link leads to a conversation that is not here, or that you may not read.</p>}
        {isUnread && <p className="tk-note" role="status">{named ? 'The conversation of this link' : 'The last conversation'} could not be read. <button type="button" className="ob-door" onClick={retry}>Try again</button></p>}
        {shown && <Drawn key={PAIR.id(shown)} pair={shown} who={who} names={names} />}
      </div>
      <div className="tk-foot">
        {locked}
        <Recording recording={data.recording} />
        {ways}
      </div>
    </>
  );
}
