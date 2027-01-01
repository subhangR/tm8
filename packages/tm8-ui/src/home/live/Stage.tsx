/**
 * HOME ON A COMPUTER: everybody who works, live, in the view the person picked, with
 * the box over it. What waits for a person is theirs to open from the sidebar, and the
 * agent that asks is orange. The three views show the same people.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useTeammateLooks } from '../../bots/directory';
import { useWork, type WorkReads } from '../../agents-board/reads';
import { useNow } from '../../kit/time';
import type { HomeDoors } from '../port';
import type { Starting } from '../Work';
import { crewOf, numbered, saidOf, SMALL_TEAM, type Person, type Talk } from './crew';
import { FrontDesk } from './FrontDesk';
import { Office } from './Office';
import { NewsList, TalkList, TalkOpen, TalkRow, TeamList, Trades } from './Side';
import { Storyboard } from './Storyboard';
import './live.css';

const VIEWS = [{ id: 'office', name: 'Office' }, { id: 'board', name: 'Storyboard' }, { id: 'desk', name: 'Front desk' }] as const;
type View = (typeof VIEWS)[number]['id'];
const KEPT = 'tm8.home.view';
const keptView = (): View => { try { return VIEWS.find(({ id }) => id === localStorage.getItem(KEPT))?.id ?? 'office'; } catch { return 'office'; } };

/** So long one conversation is in front before the next one is. */
const TURN_MS = 7_000;
/** The conversation that is in front: the one somebody points at or has open, or else each in turn. */
function useFocus(talks: readonly Talk[], held: string | null): string | null {
  const [turn, setTurn] = useState<string | null>(null);
  const here = (key: string | null) => (talks.some((talk) => talk.key === key) ? key : null), stays = here(held) !== null;
  const keys = talks.map(({ key }) => key).sort().join(' ');
  useEffect(() => {
    const all = keys.split(' ');
    if (stays || all.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const next = setInterval(() => setTurn((had) => all[(all.indexOf(had ?? all[0]!) + 1) % all.length]!), TURN_MS);
    return () => clearInterval(next);
  }, [keys, stays]);
  return here(held) ?? here(turn) ?? talks[0]?.key ?? null;
}

const openOf = (doors: HomeDoors) => (one: Person) => (one.opens === 'page' ? doors.openEntity(one.id as EntityId) : doors.openSession(one.id));

export function Stage({ reads, doors, starting, box, chat }: { reads: WorkReads; doors: HomeDoors; starting: readonly Starting[]; box: ReactNode; chat?: ReactNode }) {
  const board = useWork(reads.board, null, reads.onMoved).data;
  const doing = useWork(reads.doing, null, reads.onTalk).data;
  const launched = useWork(reads.launched, null, reads.onMoved).data;
  const team = useTeammateLooks();
  const now = useNow();
  const [pick, setPick] = useState<string | null>(null);
  const numbers = useRef(new Map<string, number>());
  const found = crewOf({ board, doing, launched, starting, team, pick, now });
  const crew = { ...found, talks: numbered(found.talks, numbers.current) }, { talks } = crew;
  const [held, setHeld] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Talk | null>(null);
  /* It stays open when the two have been still for a while. */
  const opened = chosen && (talks.find(({ key }) => key === chosen.key) ?? chosen);
  const focus = useFocus(talks, held ?? chosen?.key ?? null);
  const talk = (one: Talk) => { setPick(null); setHeld(null); setChosen(one); };
  const news = crew.news.filter(({ key }) => !talks.some((one) => key === `talk/${one.key}`));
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
      {shown === 'office' ? <Office crew={crew} focus={focus} onHold={setHeld} onOpen={open} onNo3d={() => setNo3d(true)} /> : null}
      <div className="lv-top" data-over-office data-edge="top">
        <header className="lv-head">
          <p className="lv-title">{board ? title : ' '}</p>
          <p className="lv-rest">{board && crew.all.length > 0 ? <span className="lv-live">Live</span> : null}{board ? rest : ''}</p>
        </header>
        <div className="lv-views" role="group" aria-label="View">
          {VIEWS.map(({ id, name }) => <button key={id} type="button" aria-pressed={id === view} onClick={() => setView(id)}>{name}</button>)}
        </div>
        {team.size > SMALL_TEAM ? <Trades teams={crew.teams} pick={pick} onPick={(key) => { setChosen(null); setPick(key); }} /> : null}
        {talks.length > 0 ? <TalkRow talks={talks} focus={focus} onHold={setHeld} onOpen={talk} />
          : board && news[0] ? <p className="lv-line" data-kind={news[0].kind} key={news[0].key}><strong>{news[0].title}</strong><span>{news[0].words}</span></p> : null}
      </div>
      <aside className="lv-side" data-over-office data-edge="right" data-team={picked || opened ? '' : undefined} aria-label="Beside the office">
        {picked ? <TeamList team={picked} crew={crew} onOpen={open} onClose={() => setPick(null)} />
          : opened ? <TalkOpen key={opened.key} talk={opened} reads={reads} now={now} onOpen={open} onClose={() => setChosen(null)} />
            : <>{talks.length > 0 ? <TalkList talks={talks} focus={focus} onHold={setHeld} onOpen={talk} /> : null}{board && news.length > 0 ? <NewsList news={news} openSession={doors.openSession} /> : null}</>}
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
