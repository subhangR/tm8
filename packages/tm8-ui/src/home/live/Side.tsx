/**
 * BESIDE THE FLOOR: what happened last (who started, who started whom, who talked to
 * whom, who is through), or everybody of the trade that was picked. Where there is no
 * place for that, the last thing that happened stands in one line, and the conversations in a row.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWork, type WorkReads } from '../../agents-board/reads';
import type { Said } from '../../agents-board/port';
import { instant } from '../../observability/words';
import { past } from '../../agents-board/agents';
import { BotDrawing } from '../../bots/BotDrawing';
import type { Crew, Look, News, Person, Talk, Team } from './crew';

const Face = ({ look }: { look: Look }) => <span className="lv-face" aria-hidden="true"><BotDrawing job={look.job} company={look.company} tier={look.tier} effort={0} detail="small" /></span>;

export function NewsList({ news, openSession }: { news: readonly News[]; openSession(id: string): void }) {
  return (
    <section className="lv-news" aria-label="What happened last">
      <h2>Just now</h2>
      <ul>
        {news.map((one) => (
          <li key={one.key} data-kind={one.kind}>
            <button type="button" disabled={!one.open} onClick={() => { if (one.open) openSession(one.open); }}>
              <Face look={one.look} />
              <span className="lv-news__text"><strong>{one.title}</strong><span>{one.words}</span></span>
              <span className="lv-news__when">{one.when}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TeamList({ team, crew, onOpen, onClose }: { team: Team; crew: Crew; onOpen(person: Person): void; onClose(): void }) {
  const busy = new Map(crew.all.map((one) => [one.who, one]));
  /* Who works stands on top. */
  const people = [...team.people].sort((a, b) => Number(busy.has(b.who)) - Number(busy.has(a.who)));
  return (
    <section className="lv-team" aria-label={team.name}>
      <header><h2>{team.name}<span>{team.people.length}</span></h2><button type="button" onClick={onClose} aria-label="Close">×</button></header>
      <ul>
        {people.map((one) => {
          const at = busy.get(one.who);
          return (
            <li key={one.id} data-busy={at ? '' : undefined}>
              <button type="button" onClick={() => onOpen(at ?? one)}>
                <Face look={one.look} />
                <span className="lv-news__text"><strong>{one.name}</strong><span>{at ? at.words : one.about}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const toneOf = (n: number) => ({ '--tone': `var(--pn-office-talk-${n})` }) as React.CSSProperties;
const Two = ({ a, b }: { a: Person; b: Person }) => <span className="tk-two" aria-hidden="true"><Face look={a.look} /><Face look={b.look} /></span>;
export const Num = ({ n }: { n: number }) => <span className="tk-n" aria-hidden="true" style={toneOf(n)}>{n}</span>;

/** Who talks to whom now, and the last line of each. The number and the colour are the ones on the floor. */
export function TalkList({ talks, focus, onHold, onOpen }: { talks: readonly Talk[]; focus: string | null; onHold(key: string | null): void; onOpen(talk: Talk): void }) {
  return (
    <section className="lv-news tk" aria-label="Conversations">
      <h2>Conversations<span>{talks.length}</span></h2>
      <ul onMouseLeave={() => onHold(null)} onBlur={() => onHold(null)}>
        {[...talks].sort((x, y) => x.n - y.n).map((talk) => (
          <li key={talk.key} data-on={talk.key === focus || undefined} style={toneOf(talk.n)}>
            <button type="button" className="tk-one" onClick={() => onOpen(talk)} onMouseEnter={() => onHold(talk.key)} onFocus={() => onHold(talk.key)}>
              <Num n={talk.n} />
              <span className="lv-news__text"><strong>{talk.a.called} and {talk.b.called}</strong><span className="tk-words">{talk.words || 'They wrote to each other'}</span></span>
              <span className="lv-news__when">{talk.when}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The same in one row, where there is no place beside the floor. */
export function TalkRow({ talks, focus, onHold, onOpen }: Parameters<typeof TalkList>[0]) {
  return (
    <div className="lv-talks" role="group" aria-label="Conversations" onMouseLeave={() => onHold(null)}>
      {[...talks].sort((x, y) => x.n - y.n).map((talk) => (
        <button key={talk.key} type="button" data-on={talk.key === focus || undefined} style={toneOf(talk.n)} onClick={() => onOpen(talk)} onMouseEnter={() => onHold(talk.key)}><Num n={talk.n} />{talk.a.called} and {talk.b.called}</button>
      ))}
    </div>
  );
}

const LONG = 280;
function Line({ one, name, mine, now }: { one: Said; name: string; mine: boolean; now: number }) {
  const [all, setAll] = useState(false);
  const long = one.words.length > LONG;
  return (
    <li className="tk-said" data-side={mine ? 'a' : 'b'}>
      <span className="tk-who"><strong>{name}</strong>{past(instant(one.at), now)}{one.asks ? <em>Question</em> : null}{one.waiting ? <em>Not read yet</em> : null}</span>
      <p>{long && !all ? `${one.words.slice(0, LONG).trimEnd()}…` : one.words}</p>
      {long ? <button type="button" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</button> : null}
    </li>
  );
}

/** One conversation, word for word. */
export function TalkOpen({ talk, reads, now, onOpen, onClose }: { talk: Talk; reads: WorkReads; now: number; onOpen(person: Person): void; onClose(): void }) {
  const { a, b, n } = talk, [first, second] = talk.keys;
  const { data, failure } = useWork(reads.said, useMemo(() => [first, second] as const, [first, second]), reads.onTalk);
  const list = useRef<HTMLOListElement>(null), newest = data?.items.at(-1)?.id;
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [newest]);
  const more = data ? data.total - data.items.length : 0;
  return (
    <section className="lv-team tk-open" aria-label={`${a.called} and ${b.called}`} style={toneOf(n)}>
      <header><h2><Num n={n} />Conversation</h2><button type="button" onClick={onClose} aria-label="Close">×</button></header>
      <div className="tk-sides">
        {[a, b].map((one) => <button key={one.id} type="button" onClick={() => onOpen(one)}><Face look={one.look} /><span className="lv-news__text"><strong>{one.called}</strong><span>{one.name}</span></span></button>)}
      </div>
      {data ? (
        <ol ref={list}>
          {more > 0 ? <li className="tk-note">{more === 1 ? 'One earlier message' : `${more} earlier messages`}</li> : null}
          {data.items.map((one) => <Line key={one.id} one={one} mine={one.from === first} name={one.from === first ? a.called : b.called} now={now} />)}
        </ol>
      ) : <p className="tk-note" role="status">{failure ? 'These messages cannot be shown to you here.' : <><Two a={a} b={b} />Getting the messages</>}</p>}
    </section>
  );
}

/** The trades, each with how many are in it and how many of them work. */
export function Trades({ teams, pick, onPick }: { teams: readonly Team[]; pick: string | null; onPick(key: string | null): void }) {
  return (
    <div className="lv-trades" role="group" aria-label="Teams">
      {teams.map(({ key, name, face, people, working }) => (
        <button key={key} type="button" aria-pressed={key === pick} onClick={() => onPick(key === pick ? null : key)}>
          <span className="lv-face" aria-hidden="true"><BotDrawing job={face} company={people[0]!.look.company} tier={2} effort={0} detail="small" /></span>
          {name}<span className="lv-trades__n">{people.length}</span>
          {working > 0 ? <span className="lv-trades__on">{working} working</span> : null}
        </button>
      ))}
    </div>
  );
}
