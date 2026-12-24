/**
 * EVERY MESSAGE, the newest first: who to whom, both with their model, and its first line. A press opens the whole text in its
 * place. Here and only here is the search, and what narrows the list down. All of that is in the address.
 */
import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { TALK_KINDS, TALK_PURPOSES, type TalkKind, type TalkListQuery, type TalkMessage, type TalkPart, type TalkParty, type TalkPurpose, type TalkSide } from '@tm8/contract';
import { clockTime, dayLabel } from '../../kit';
import type { TalkPlace } from '../../routes/types';
import { count } from '../words';
import { PERIODS, joined, sinceOf, useMessages, useTalkRead, type Ask, type Since } from './reads';
import { useRoom } from './room';
import { Older, Recording, unread } from './states';
import { Text } from './Text';
import { arrival, lineOf, modelOf, namesIn, type Names } from './words';

const LIMIT = 40;
/** How long the search waits for the next letter. */
const TYPING_MS = 300;

/** What kind of message, or which part of them. */
const WHAT = [
  { id: 'task', label: 'Tasks given' }, { id: 'question', label: 'Questions' }, { id: 'report', label: 'Reports' },
  { id: 'direct', label: 'Between helpers' }, { id: 'not_arrived', label: 'Did not arrive' },
] as const;
const whatOf = (word: string | undefined): Pick<TalkListQuery, 'kind' | 'purpose' | 'only'> => {
  if (!WHAT.some((w) => w.id === word)) return {};
  if (TALK_PURPOSES.includes(word as TalkPurpose)) return { purpose: word as TalkPurpose };
  return TALK_KINDS.includes(word as TalkKind) ? { kind: word as TalkKind } : { only: word as TalkPart };
};
/** Without what says nothing. */
const said = <T extends object>(all: T): T => Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as T;

/** From when, as a part of the sentence on top. */
function When({ since, onChange }: { since: Since; onChange(since: Since): void }) {
  return (
    <select className="tk-pick" aria-label="From when" value={since} onChange={(e) => onChange(e.target.value as Since)}>
      {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </select>
  );
}

function Name({ side, name }: { side: TalkSide; name: string }) {
  const model = modelOf(side);
  return <span><b>{name}</b>{model && <span className="tk-row__model"> · {model}</span>}</span>;
}

/** A day can have thousands of them, so one is drawn again only when it opens. */
const Row = memo(function Row({ message, from, to }: { message: TalkMessage; from: string; to: string }) {
  const [open, setOpen] = useState(false);
  const lost = arrival(message); const line = lineOf(message);
  return (
    <li className="tk-row">
      <button type="button" className="tk-row__press" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tk-row__who"><span><Name side={message.from} name={from} /> <span className="tk-row__to">to</span> {message.to ? <Name side={message.to} name={to} /> : <b>“{message.sentTo}”</b>}</span><time className="tk-when" dateTime={message.at}>{clockTime(message.at)}</time></span>
        <span className="tk-row__line">{line}</span>
        {lost && <span className="tk-lost">{lost}</span>}
      </button>
      {open && <Text message={message} line={line} />}
    </li>
  );
});

/** Who can be chosen, by their names. */
function people(parties: readonly TalkParty[], names: Names, me: string | null): { key: string; name: string }[] {
  return parties.filter((p) => p.kind !== 'place' && (p.kind !== 'person' || p.key === me))
    .map((p) => ({ key: p.key, name: [names(p), modelOf(p)].filter(Boolean).join(' · ') })).sort((a, b) => a.name.localeCompare(b.name));
}

export function Messages() {
  const { reads, place, go, me } = useRoom();
  const ask = useMemo<Ask<TalkListQuery>>(() => {
    const { who, words, what } = place;
    return { since: sinceOf(place.since), limit: LIMIT, ...said({ who, words, ...whatOf(what) }) };
  }, [place]);
  const { live, items, parties, hasMore, loading, failed, more } = useMessages(reads, ask);
  const narrow = (some: Partial<TalkPlace>) => go(said({ ...place, ...some }), { replace: true });

  const [typed, setTyped] = useState(place.words ?? '');
  const words = typed.trim();
  const waits = words !== (place.words ?? '');
  useEffect(() => {
    if (!waits) return;
    const id = setTimeout(() => narrow({ words }), TYPING_MS);
    return () => clearTimeout(id);
    // Only another letter starts the wait anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, waits]);

  // The names to choose from are those of the time, and not only of the messages on this page.
  const { data } = live;
  const talked = useTalkRead(reads, reads.pairs, useMemo(() => ({ since: sinceOf(place.since), limit: 100 }), [place.since]), false).data;
  const all = useMemo(() => joined(parties, talked?.parties ?? []), [talked, parties]);
  const names = useMemo(() => namesIn([...all, ...items.flatMap((m) => [m.from, ...(m.to ? [m.to] : [])])], me), [all, items, me]);
  const choice = useMemo(() => people(all, names, me), [all, names, me]);
  const nothing = unread(live);
  return (
    <>
      <button type="button" className="tk-up" onClick={() => go({})}>Now</button>
      <div className="tk-find" role="search">
        <input type="search" className="tk-find__words" aria-label="Search the words" placeholder="Search the words" value={typed} maxLength={200} onChange={(e) => setTyped(e.target.value)} />
        <select className="tk-find__pick" aria-label="Who wrote or got it" value={place.who ?? ''} onChange={(e) => narrow({ who: e.target.value })}>
          <option value="">Everybody</option>
          {place.who && !choice.some((p) => p.key === place.who) && <option value={place.who}>Somebody who has not talked now</option>}
          {choice.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
        </select>
        <select className="tk-find__pick" aria-label="What kind of message" value={WHAT.find((w) => w.id === place.what)?.id ?? ''} onChange={(e) => narrow({ what: e.target.value })}>
          <option value="">Everything</option>
          {WHAT.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
        </select>
      </div>
      {nothing ?? (data && (
        <>
          <h1 className="tk-says">{data.total === 0 ? 'No message ' : `${count(data.total, 'message')} `}<When since={data.since} onChange={(since) => narrow({ since })} /></h1>
          <Older live={live} at={data.readAt} />
          <ol className="tk-rows">
            {items.map((m, i) => {
              const day = dayLabel(m.at);
              return <Fragment key={m.id}>{day !== (i > 0 ? dayLabel(items[i - 1]!.at) : null) && <li className="tk-day">{day}</li>}<Row message={m} from={names(m.from)} to={m.to ? names(m.to) : ''} /></Fragment>;
            })}
          </ol>
          {hasMore && <button type="button" className="pn-btn tk-more" disabled={loading} onClick={more}>{loading ? 'Reading…' : failed ? 'It could not be read. Try again' : 'Show older'}</button>}
          {talked && <Recording recording={talked.recording} always />}
        </>
      ))}
    </>
  );
}
