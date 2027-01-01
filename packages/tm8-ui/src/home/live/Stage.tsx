/**
 * HOME ON A COMPUTER: everybody who works, live, in the view the person picked, with
 * the question that waits and the box over it. The three views show the same people.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useTeammateLooks } from '../../bots/directory';
import { useWork, type WorkReads } from '../../agents-board/reads';
import { useNow } from '../../kit/time';
import type { HomeDoors } from '../port';
import type { Starting } from '../Work';
import { crewOf, saidOf, type Person } from './crew';
import { FrontDesk } from './FrontDesk';
import { Office } from './Office';
import { Storyboard } from './Storyboard';
import './live.css';

const VIEWS = [{ id: 'office', name: 'Office' }, { id: 'board', name: 'Storyboard' }, { id: 'desk', name: 'Front desk' }] as const;
type View = (typeof VIEWS)[number]['id'];
const KEPT = 'tm8.home.view';
const keptView = (): View => { try { return VIEWS.find(({ id }) => id === localStorage.getItem(KEPT))?.id ?? 'office'; } catch { return 'office'; } };

export function Stage({ reads, doors, starting, needs, box, chat }: { reads: WorkReads; doors: HomeDoors; starting: readonly Starting[]; needs: ReactNode; box: ReactNode; chat?: ReactNode }) {
  const board = useWork(reads.board, null, reads.onMoved).data;
  const doing = useWork(reads.doing, null, reads.onStep).data;
  const team = useTeammateLooks();
  const now = useNow();
  const crew = crewOf({ board, doing, starting, team, now });
  const [view, setView] = useState<View>(keptView);
  const [other, setOther] = useState(false);
  const [no3d, setNo3d] = useState(false);
  useEffect(() => { try { localStorage.setItem(KEPT, view); } catch { /* It holds until the page closes. */ } }, [view]);
  const open = (one: Person) => (one.mood === 'free' ? doors.openEntity(one.id as EntityId) : doors.openSession(one.id));
  const { title, rest } = saidOf(crew);
  /* Without 3D the same people stand on the storyboard. */
  const shown: View = view === 'office' && no3d ? 'board' : view;

  return (
    <div className="lv" data-view={shown} data-testid="home-stage">
      {shown === 'office' ? <Office crew={crew} onOpen={open} onNo3d={() => setNo3d(true)} /> : null}
      <header className="lv-head" data-over-office>
        <p className="lv-title">{board ? title : ' '}</p>
        <p className="lv-rest">{board && crew.all.length > 0 ? <span className="lv-live">Live</span> : null}{board ? rest : ''}</p>
      </header>
      <div className="lv-views" role="group" aria-label="View" data-over-office>
        {VIEWS.map(({ id, name }) => <button key={id} type="button" aria-pressed={id === view} onClick={() => setView(id)}>{name}</button>)}
      </div>
      <div className="lv-needs" data-over-office>{needs}</div>
      {shown === 'board' ? <Storyboard crew={crew} onOpen={open} openAgents={doors.openAgents} /> : null}
      {shown === 'desk' ? <FrontDesk crew={crew} onOpen={open} /> : null}
      <div className="lv-box" data-over-office>
        {shown === 'desk' ? <p className="lv-ask">What should we do next?</p> : null}
        {chat && !other ? chat : box}
        {chat ? <button type="button" className="lv-other" onClick={() => setOther(!other)}>{other ? 'Back to chat' : 'Launch an agent, or add a task or a doc'}</button> : null}
      </div>
    </div>
  );
}

/** The same floor on a phone, in a card. The steps are not read there: the lists under it bring them when they are opened. */
export function PocketOffice({ reads, doors, starting }: { reads: WorkReads; doors: HomeDoors; starting: readonly Starting[] }) {
  const board = useWork(reads.board, null, reads.onMoved).data;
  const team = useTeammateLooks();
  const now = useNow();
  const [no3d, setNo3d] = useState(false);
  const crew = crewOf({ board, doing: null, starting, team, now });
  if (no3d || !board || crew.all.length + crew.lounge.length === 0) return null;
  return (
    <div className="lv-pocket" data-testid="home-pocket-office">
      <Office crew={crew} small onNo3d={() => setNo3d(true)} onOpen={(one) => (one.mood === 'free' ? doors.openEntity(one.id as EntityId) : doors.openSession(one.id))} />
    </div>
  );
}
