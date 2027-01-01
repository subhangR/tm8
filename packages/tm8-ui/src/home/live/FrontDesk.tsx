/** THE FRONT DESK: the box in the middle, and the whole company standing behind it. */
import { BotDrawing } from '../../bots/BotDrawing';
import type { Crew, Person } from './crew';

const MOST = 21;

export function FrontDesk({ crew, onOpen }: { crew: Crew; onOpen(person: Person): void }) {
  const all = [...crew.all, ...crew.lounge].slice(0, MOST);
  /* Each row has one more than the row in front of it, and who moved last stands in front. */
  const front = Math.max(3, Math.ceil(all.length / 3) - 1);
  const rows = [all.slice(0, front), all.slice(front, front * 2 + 1), all.slice(front * 2 + 1)].filter((row) => row.length > 0).reverse();
  return (
    <div className="fd" aria-label="The company" role="group" data-testid="home-front-desk">
      {rows.map((row, r) => (
        <ul key={rows.length - r} className="fd-row" data-back={rows.length - 1 - r}>
          {row.map((one, n) => (
            <li key={one.id} className="fd-one" data-mood={one.mood} style={{ '--n': n } as React.CSSProperties}>
              <button type="button" onClick={() => onOpen(one)} aria-label={`${one.name}. ${one.words}`}>
                <span className="of-says"><strong>{one.name}</strong><span className="of-says__words">{one.words}</span><span className="of-says__more">{[one.about, one.when].filter(Boolean).join(' · ')}</span></span>
                <BotDrawing job={one.look.job} company={one.look.company} tier={one.look.tier} effort={0} detail="full" />
              </button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
