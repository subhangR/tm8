/** EARLIER: the conversations one after the other, each of them drawn, the one that spoke last first. */
import { useEffect, useMemo, useState } from 'react';
import type { TalkPair, TalkPairsQuery } from '@tm8/contract';
import { dayLabel } from '../../kit';
import { Drawn } from './Drawn';
import { PAIR, joined, useConversations, wider, type Ask, type Since } from './reads';
import { useRoom } from './room';
import { Older, QUIET, unread } from './states';
import { namesIn, whoIn } from './words';

/** So many at first, and so many more with every press. */
const STEP = 5;

/** What is known already, each where it stands, also when it goes on. What is newer than all of it goes on top, what is older under it. */
function together(news: readonly TalkPair[], known: readonly TalkPair[]): readonly TalkPair[] {
  const now = new Map(news.map((p) => [PAIR.id(p), p])); const had = new Set(known.map(PAIR.id));
  const more = news.filter((p) => !had.has(PAIR.id(p))); const newest = known[0] ? PAIR.at(known[0]) : '';
  return [...more.filter((p) => PAIR.at(p) > newest), ...known.map((p) => now.get(PAIR.id(p)) ?? p), ...more.filter((p) => PAIR.at(p) <= newest)];
}

export function Earlier() {
  const { reads, me, go } = useRoom();
  const [wanted, want] = useState(STEP);
  // It begins with the last hour, or with the first time in which anybody wrote. A longer one is read again only every minute.
  const [since, setSince] = useState<Since | null>(null);
  const { live, items, parties, hasMore, loading, failed, more } = useConversations(reads, useMemo<Ask<TalkPairsQuery>>(() => ({ since, limit: 40 }), [since]), { follow: since === null, atLeast: wanted });
  const [known, know] = useState({ from: items, list: items, parties });
  if (known.from !== items) know({ from: items, list: together(items, known.list), parties: joined(parties, known.parties) });
  const { list } = known;

  // As many as are wanted are fetched, from a longer time if need be. So a press always shows something, or there is nothing more.
  const { data, answered, failure, retry } = live;
  const further = data ? wider(data.since) : null;
  const short = list.length < wanted;
  const stuck = failed || (data === null && failure !== null);
  useEffect(() => {
    if (short && answered && !loading && !stuck && !hasMore && further) setSince(further);
  }, [short, answered, loading, stuck, hasMore, further]);
  const atEnd = data !== null && !hasMore && !further && list.length <= wanted;

  const names = useMemo(() => namesIn(list.flatMap((p) => [p.a, p.b]), me), [list, me]);
  const who = useMemo(() => whoIn(known.parties), [known.parties]);
  const nothing = unread(live);
  if (list.length === 0 && nothing) return <>{nothing}</>;
  return (
    <>
      <button type="button" className="tk-up" onClick={() => go({})}>Now</button>
      <h1 className="tk-says">{list.length === 0 && atEnd ? QUIET : 'Earlier conversations'}</h1>
      {data && <Older live={live} at={data.readAt} />}
      <div className="tk-list">
        {list.slice(0, wanted).map((pair, i) => {
          const day = dayLabel(PAIR.at(pair)); const before = list[i - 1];
          return (
            <section key={PAIR.id(pair)}>
              {day !== (before && dayLabel(PAIR.at(before))) && <h2 className="tk-list__day">{day}</h2>}
              <Drawn pair={pair} who={who} names={names} />
            </section>
          );
        })}
        {!atEnd && (stuck
          ? <button type="button" className="pn-btn tk-more" onClick={failed ? more : retry}>It could not be read. Try again</button>
          : <button type="button" className="pn-btn tk-more" disabled={short} onClick={() => want(wanted + STEP)}>{short ? 'Reading…' : 'Show more'}</button>)}
      </div>
    </>
  );
}
