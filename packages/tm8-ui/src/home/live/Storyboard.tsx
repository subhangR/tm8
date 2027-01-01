/** THE STORYBOARD: a picture for each agent, with what it does right now. The one that moved last is the largest. */
import { BotDrawing } from '../../bots/BotDrawing';
import type { Crew, Person } from './crew';

const FRAMES = 10;

export function Storyboard({ crew, onOpen, openAgents }: { crew: Crew; onOpen(person: Person): void; openAgents?: (() => void) | undefined }) {
  const rooms = new Map(crew.rooms.flatMap((room, n) => room.people.map((one) => [one.id, { name: room.name, n: n % 6 + 1 }] as const)));
  const working = crew.all.length > 0;
  const shown = (working ? crew.all : crew.lounge).slice(0, FRAMES), more = crew.all.length - shown.length;
  return (
    <ul className="sb" aria-label="Storyboard" data-testid="home-storyboard">
      {shown.map((one, n) => {
        const room = rooms.get(one.id);
        return (
          <li key={one.id} className="sb-frame" data-mood={one.mood} data-lead={(n === 0 && working) || undefined} style={{ '--tint': `var(--pn-office-room-${room?.n ?? n % 6 + 1})` } as React.CSSProperties}>
            <button type="button" onClick={() => onOpen(one)}>
              <span className="sb-top"><span className="sb-room">{room?.name ?? (one.mood === 'free' ? 'Lounge' : 'Other projects')}</span>{one.when ? <span>{one.when}</span> : null}</span>
              <span className="sb-art" aria-hidden="true">
                <span className="sb-sun" />
                <span className="sb-bot"><BotDrawing job={one.look.job} company={one.look.company} tier={one.look.tier} effort={0} detail="full" /></span>
                <span className="sb-desk"><span className="sb-lid" /></span>
              </span>
              <span className="sb-words" key={one.words}>{one.words}</span>
              <span className="sb-who"><strong>{one.name}</strong><span>{[one.about, one.helpers > 0 ? `${one.helpers} ${one.helpers === 1 ? 'helper' : 'helpers'}` : ''].filter(Boolean).join(' · ')}</span></span>
            </button>
          </li>
        );
      })}
      {more > 0 && openAgents ? <li className="sb-frame sb-more"><button type="button" onClick={openAgents}><strong>{more} more</strong><span>See all agents</span></button></li> : null}
    </ul>
  );
}
