/**
 * HOME ON A COMPUTER: everybody who works, live, in the view the person picked, with
 * the box over it. What waits for a person is theirs to open from the sidebar, and the
 * agent that asks is orange. The three views show the same people.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useTeammateLooks } from '../../bots/directory';
import { useWork, type WorkReads } from '../../agents-board/reads';
import { useNow } from '../../kit/time';
import type { HomeDoors } from '../port';
import type { Starting } from '../Work';
import { crewOf, saidOf, SMALL_TEAM, type Person } from './crew';
import { FrontDesk } from './FrontDesk';
import { Office } from './Office';
import { NewsList, TeamList, Trades } from './Side';
import { Storyboard } from './Storyboard';
import './live.css';

const VIEWS = [{ id: 'office', name: 'Office' }, { id: 'board', name: 'Storyboard' }, { id: 'desk', name: 'Front desk' }] as const;
type View = (typeof VIEWS)[number]['id'];
const KEPT = 'tm8.home.view';
const keptView = (): View => { try { return VIEWS.find(({ id }) => id === localStorage.getItem(KEPT))?.id ?? 'office'; } catch { return 'office'; } };

const openOf = (doors: HomeDoors) => (one: Person) => (one.opens === 'page' ? doors.openEntity(one.id as EntityId) : doors.openSession(one.id));

export function Stage({ reads, doors, starting, box, chat }: { reads: WorkReads; doors: HomeDoors; starting: readonly Starting[]; box: ReactNode; chat?: ReactNode }) {
  const board = useWork(reads.board, null, reads.onMoved).data;
  const doing = useWork(reads.doing, null, reads.onTalk).data;
  const launched = useWork(reads.launched, null, reads.onMoved).data;
  const team = useTeammateLooks();
  const now = useNow();
  const [pick, setPick] = useState<string | null>(null);
  const crew = crewOf({ board, doing, launched, starting, team, pick, now });
  const picked = crew.teams.find(({ key }) => key === pick);
  const [view, setView] = useState<View>(keptView);
  const [other, setOther] = useState(false);
  const [no3d, setNo3d] = useState(false);
  useEffect(() => { try { localStorage.setItem(KEPT, view); } catch { /* It holds until the page closes. */ } }, [view]);
  const open = openOf(doors);
  const { title, rest } = saidOf(crew);
  /* Without 3D the same people stand on the storyboard. */
  const shown: View = view === 'office' && no3d ? 'board' : view;

  return (
    <div className="lv" data-view={shown} data-testid="home-stage">
      {shown === 'office' ? <Office crew={crew} onOpen={open} onNo3d={() => setNo3d(true)} /> : null}
      <div className="lv-top" data-over-office data-edge="top">
        <header className="lv-head">
          <p className="lv-title">{board ? title : ' '}</p>
          <p className="lv-rest">{board && crew.all.length > 0 ? <span className="lv-live">Live</span> : null}{board ? rest : ''}</p>
        </header>
        <div className="lv-views" role="group" aria-label="View">
          {VIEWS.map(({ id, name }) => <button key={id} type="button" aria-pressed={id === view} onClick={() => setView(id)}>{name}</button>)}
        </div>
        {team.size > SMALL_TEAM ? <Trades teams={crew.teams} pick={pick} onPick={setPick} /> : null}
        {board && crew.news[0] ? <p className="lv-line" data-kind={crew.news[0].kind} key={crew.news[0].key}><strong>{crew.news[0].title}</strong><span>{crew.news[0].words}</span></p> : null}
      </div>
      <aside className="lv-side" data-over-office data-edge="right" data-team={picked ? '' : undefined} aria-label="Beside the office">
        {picked ? <TeamList team={picked} crew={crew} onOpen={open} onClose={() => setPick(null)} /> : board && crew.news.length > 0 ? <NewsList news={crew.news} openSession={doors.openSession} /> : null}
      </aside>
      {shown === 'board' ? <Storyboard crew={crew} onOpen={open} openAgents={doors.openAgents} /> : null}
      {shown === 'desk' ? <FrontDesk crew={crew} onOpen={open} /> : null}
      <div className="lv-box" data-over-office data-edge="bottom">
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
      <Office crew={crew} small onNo3d={() => setNo3d(true)} onOpen={openOf(doors)} />
    </div>
  );
}
