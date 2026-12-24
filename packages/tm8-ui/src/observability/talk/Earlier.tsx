/** EARLIER: the conversations one after the other, each of them drawn, the one that spoke last first. */
import { useMemo, useState } from 'react';
import type { TalkPairsQuery } from '@tm8/contract';
import { dayLabel } from '../../kit';
import { Drawn } from './Drawn';
import { useConversations, wider, type Ask } from './reads';
import { useRoom } from './room';
import { Older, unread } from './states';
import { whoIn } from './words';

/** So many at first, and so many more with every press. */
const STEP = 5;
const FIRST: Ask<TalkPairsQuery> = { since: null, limit: 40 };

export function Earlier() {
  const { reads, go } = useRoom();
  // It begins with the last hour, or with the first time in which anybody wrote, and goes further back on request.
  const [back, setBack] = useState(FIRST);
  const { live, items, hasMore, loading, failed, more } = useConversations(reads, back);
  const [shown, setShown] = useState(STEP);
  const [kept, keep] = useState(items);
  const { data } = live;
  // While a longer time is on its way, what was there stays.
  const list = items.length >= kept.length ? items : kept;
  if (list !== kept) keep(list);
  const who = useMemo(() => whoIn(data?.parties ?? []), [data]);
  const nothing = unread(live);
  if (list.length === 0 && nothing) return <>{nothing}</>;
  const further = data ? wider(data.since) : null;
  const next = () => {
    setShown((n) => n + STEP);
    if (shown + STEP < list.length) return;
    if (hasMore) more(); else if (further) setBack({ ...FIRST, since: further });
  };
  return (
    <>
      <button type="button" className="tk-up" onClick={() => go({})}>Now</button>
      <h1 className="tk-says">{list.length === 0 ? 'No agent has written to another yet.' : 'Earlier conversations'}</h1>
      {data && <Older live={live} at={data.readAt} />}
      <div className="tk-list">
        {list.slice(0, shown).map((pair, i) => {
          const day = dayLabel(pair.messages.at(-1)!.at); const before = list[i - 1];
          return (
            <section key={pair.messages[0]!.id}>
              {day !== (before && dayLabel(before.messages.at(-1)!.at)) && <h2 className="tk-list__day">{day}</h2>}
              <Drawn pair={pair} who={who} />
            </section>
          );
        })}
        {(list.length > shown || hasMore || further) && list.length > 0 && <button type="button" className="pn-btn tk-more" disabled={loading || !live.answered} onClick={next}>{failed ? 'It could not be read. Try again' : 'Show more'}</button>}
      </div>
    </>
  );
}
