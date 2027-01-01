/**
 * BESIDE THE FLOOR: what happened last (who started, who started whom, who talked to
 * whom, who is through), or everybody of the trade that was picked. Where there is no
 * place for that, the last thing that happened stands in one line.
 */
import { BotDrawing } from '../../bots/BotDrawing';
import type { Crew, Look, News, Person, Team } from './crew';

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
