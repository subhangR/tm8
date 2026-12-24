/**
 * THE AGENTS AS A BOARD, for whoever wants to see all of them by where their work stands. Four columns that are worked out
 * from facts, and a card of two lines. Nobody moves a card: it moves when its facts change.
 */
import { useMemo } from 'react';
import { LANES, type AgentsBoard } from '@tm8/contract';
import { lanesOf, nameOf, type Card } from './agents';
import { Door, State, useFirst } from './parts';
import { useDoors } from './view';

/** A column is read from the top. What comes after this many is one press away. */
const IN_A_COLUMN = 6;

function Column({ name, empty, cards }: { name: string; empty: string; cards: readonly Card[] }) {
  const { openPage } = useDoors();
  const { shown, more } = useFirst(cards, IN_A_COLUMN);
  return (
    <section className="ab-col" aria-label={`${name}, ${cards.length}`}>
      <h2>{name}<span className="ab-count">{cards.length}</span></h2>
      {cards.length === 0 ? <p className="ab-note">{empty}</p> : (
        <ul>
          {shown.map(({ session, standing, time }) => (
            <li key={session.id}>
              <button type="button" className="ab-card" onClick={() => openPage('agent', session.id)}>
                <span className="ab-line__title">{nameOf(session)}</span>
                <span className="ab-card__line"><State word={standing.word} tone={standing.tone} /><span className="ab-line__meta">{time}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
  );
}

export function BoardView({ data, viewerId, now }: { data: AgentsBoard; viewerId: string; now: number }) {
  const { openPage } = useDoors();
  const lanes = useMemo(() => lanesOf(data.sessions, viewerId, now), [data, viewerId, now]);
  const over = lanes.ended.length;
  return (
    <>
      <div className="ab-cols">{LANES.map(({ id, name, empty }) => <Column key={id} name={name} empty={empty} cards={lanes[id]} />)}</div>
      {over > 0 ? <p className="ab-note">{over} ended and need nobody. They are in <Door open={() => openPage('list')}>the list</Door>, under their day.</p> : null}
    </>
  );
}
