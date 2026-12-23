/**
 * AGENTS: the board, and the pull requests beside it. Two pages of one screen, each with an address of its own.
 *
 * The shell draws itself again on every live event of the Space. This has its own reads, so it is drawn again only when
 * something it was given has changed (`memo`).
 */
import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AGENTS_PAGES, type AgentsPage } from '../routes/types';
import { readAt } from '../observability/words';
import { BoardView } from './Board';
import { PullRequestsView } from './PullRequests';
import { AGENTS_TITLE } from './page-names';
import { Stale, waitingFor } from './parts';
import { useWork, type WorkReads } from './reads';
import { Doors, type WorkDoors } from './view';
import './agents-board.css';

export interface AgentsScreenProps {
  reads: WorkReads;
  page: AgentsPage;
  /** The reader, as a member of this Space. Null: not known, and then nothing is said to wait for "you". */
  viewerId: string | null;
  doors: WorkDoors;
  phone?: boolean;
  /** The frame's band above the content. It keeps naming the page when its head has scrolled away. */
  band?: HTMLElement | null;
}

const SAYS: Readonly<Record<AgentsPage, string>> = {
  board: 'The columns are worked out from facts. A card moves when its facts change, never by hand, and each card can say why it is where it is.',
  'pull-requests': 'tm8 asks GitHub about every open one that a task tracks, and sends what fails back to its agent. Only a person merges.',
};

export const AgentsScreen = memo(function AgentsScreen({ reads, page, viewerId, doors, phone = false, band }: AgentsScreenProps) {
  const scroller = useRef<HTMLDivElement>(null);
  // A new page starts at its top. Before the phone's shell, which on Back puts a page where it was in its own layout effect.
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [page]);
  const Shown = page === 'board' ? Board : PullRequests;
  return (
    <Doors.Provider value={doors}>
      {band ? createPortal(<span className="ab-band">{AGENTS_TITLE[page]}</span>, band) : null}
      <div className="ab-page" ref={scroller} data-testid="agents-screen" data-page={page}>
        <div className="ab-page__in"><Shown reads={reads} page={page} viewerId={viewerId} doors={doors} phone={phone} /></div>
      </div>
    </Doors.Provider>
  );
});

function Head({ page, doors, read }: { page: AgentsPage; doors: WorkDoors; read: string | undefined }) {
  return (
    <header className="ab-head">
      <div className="ab-head__row">
        <h1>{AGENTS_TITLE[page]}</h1>
        <nav className="ab-switch" aria-label="Agents or pull requests">
          {AGENTS_PAGES.map((to) => <button key={to} type="button" aria-current={to === page ? 'page' : undefined} onClick={() => doors.openPage(to)}>{AGENTS_TITLE[to]}</button>)}
        </nav>
      </div>
      <p>{SAYS[page]}{read ? <span className="ab-quiet"> Read at {readAt(read)}.</span> : null}</p>
    </header>
  );
}

type PageProps = Pick<AgentsScreenProps, 'reads' | 'page' | 'viewerId' | 'doors'> & { phone: boolean };
function Frame({ page, doors, live, children }: Pick<PageProps, 'page' | 'doors'> & { live: Parameters<typeof waitingFor>[0] & { data: { readAt: string } | null }; children: ReactNode }) {
  return (
    <>
      <Head page={page} doors={doors} read={live.data?.readAt} />
      {waitingFor(live)}
      {live.data ? <Stale live={live} at={live.data.readAt} /> : null}
      {children}
    </>
  );
}
function Board({ reads, page, viewerId, doors, phone }: PageProps) {
  const live = useWork(reads.board, null, reads.onMoved);
  return <Frame page={page} doors={doors} live={live}>{live.data ? <BoardView data={live.data} viewerId={viewerId} phone={phone} /> : null}</Frame>;
}
function PullRequests({ reads, page, doors }: PageProps) {
  const live = useWork(reads.pullRequests, null, reads.onMoved);
  return <Frame page={page} doors={doors} live={live}>{live.data ? <PullRequestsView data={live.data} /> : null}</Frame>;
}
