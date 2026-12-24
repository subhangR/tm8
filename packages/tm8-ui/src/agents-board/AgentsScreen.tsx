/**
 * THE AGENTS and the pull requests beside them. Several pages of one screen, each with an address of its own, over reads
 * they share: a page that is opened from another is there at once.
 *
 * The shell draws itself again on every live event of the Space. This has its own reads, so it is drawn again only when
 * something it was given has changed (`memo`).
 */
import { memo, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAttentionOptional } from '../attention';
import type { AgentsPage } from '../routes/types';
import { useNow } from '../kit/time';
import { readAt } from '../observability/words';
import { AgentPage } from './AgentPage';
import { AgentsList } from './AgentsList';
import { CutOffView } from './CutOff';
import { useLastLook } from './last-looked';
import { AGENTS_TITLE } from './page-names';
import { Answer, Key, Stale, Switch, waitingFor, whyNothing } from './parts';
import { PullRequestsView } from './PullRequests';
import { useWork, type WorkReads } from './reads';
import { Doors, type WorkDoors } from './view';
import './agents-board.css';

export interface AgentsScreenProps {
  reads: WorkReads;
  page: AgentsPage;
  /** The agent that the page `agent` shows. */
  sessionId?: string | undefined;
  /** The reader, as a member of this Space. Null: not known yet. */
  viewerId: string | null;
  /** The reader on their server and in this Space: when they last looked is kept under it. */
  who: string;
  doors: WorkDoors;
  /** The frame's band above the content. It keeps naming the page when its head has scrolled away. */
  band?: HTMLElement | null;
}

export const AgentsScreen = memo(function AgentsScreen({ doors, band, ...props }: AgentsScreenProps) {
  const { page, sessionId } = props;
  const scroller = useRef<HTMLDivElement>(null);
  // A new page starts at its top. Before the phone's shell, which on Back puts a page where it was in its own layout effect.
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [page, sessionId]);
  return (
    <Doors.Provider value={doors}>
      {band ? createPortal(<span className="ab-band">{AGENTS_TITLE[page]}</span>, band) : null}
      <div className="ab-page" ref={scroller} data-testid="agents-screen" data-page={page}>
        <div className="ab-page__in">{page === 'pull-requests' ? <PullRequests reads={props.reads} /> : <Agents {...props} page={page} />}</div>
      </div>
    </Doors.Provider>
  );
});

function Agents({ reads, page, sessionId, viewerId, who }: Omit<AgentsScreenProps, 'doors' | 'band' | 'page'> & { page: Exclude<AgentsPage, 'pull-requests'> }) {
  const live = useWork(reads.board, null, reads.onMoved);
  const look = useLastLook(who);
  const now = useNow();
  const { data, failure, readAgain } = live;
  // Who reads is known a moment after the Space. Before that nobody can say what needs them.
  if (!data || viewerId === null) {
    if (!failure) return <Answer says={['Reading the agents of this Space.']} />;
    const failed = failure.kind === 'failed';
    const [first, then] = failed ? ['tm8 could not read the agents.', 'The agents themselves go on. This page only reads them.'] : whyNothing(failure);
    return (
      <>
        <Answer says={[first]} />
        <p className="ab-note" role="status">{then}</p>
        {failed ? <p className="ab-more"><Key press={live.retry}>Try again</Key></p> : null}
      </>
    );
  }
  return (
    <>
      <Stale live={live} at={data.readAt} />
      {page === 'agent' ? <AgentPage key={sessionId} data={data} reads={reads} sessionId={sessionId} now={now} readAgain={readAgain} />
        : page === 'cut-off' ? <CutOffView data={data} now={now} readAgain={readAgain} />
        : <All page={page} data={data} reads={reads} viewerId={viewerId} look={look} now={now} />}
    </>
  );
}

const List = memo(AgentsList);
/**
 * All agents, with what the store behind the bell says still waits: what was answered a moment ago is gone from the page
 * before the board is read again. That store moves with every event of the Space, and only what waits is handed on.
 */
function All(props: Omit<Parameters<typeof AgentsList>[0], 'waits'>) {
  const attention = useAttentionOptional();
  const waits = attention?.status === 'ready' ? attention.queue('all', 'all').flatMap(({ requests }) => requests.map(({ id }) => id)).sort().join(' ') : null;
  return <List {...props} waits={waits} />;
}

const PAGES = [{ page: 'list', name: AGENTS_TITLE.list }, { page: 'pull-requests', name: AGENTS_TITLE['pull-requests'] }] as const;
function PullRequests({ reads }: { reads: WorkReads }) {
  const live = useWork(reads.pullRequests, null, reads.onMoved);
  return (
    <>
      <header className="ab-head">
        <div className="ab-head__row"><h1>{AGENTS_TITLE['pull-requests']}</h1><Switch label="Agents or pull requests" page="pull-requests" pages={PAGES} /></div>
        <p>tm8 asks GitHub about every open one that a task tracks, and sends what fails back to its agent. Only a person merges.{live.data ? <span className="ab-quiet"> Read at {readAt(live.data.readAt)}.</span> : null}</p>
      </header>
      {waitingFor(live)}
      {live.data ? <><Stale live={live} at={live.data.readAt} /><PullRequestsView data={live.data} /></> : null}
    </>
  );
}
