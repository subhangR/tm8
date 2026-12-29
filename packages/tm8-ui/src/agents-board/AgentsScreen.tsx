/**
 * THE AGENTS and the pull requests beside them. Several pages of one screen, each with an address of its own, over reads
 * the whole app shares: a page that is opened from another is there at once.
 *
 *   list, board   the one list of the agents. The board was a second way to see the same; its address opens the list
 *   cut-off       the same, and of what has ended only what broke: each with its word, the last one first
 *   agent         how far one agent is
 *   pull-requests what tm8 follows on GitHub
 *
 * The shell draws itself again on every live event of the Space. This has its own reads, so it is drawn again only when
 * something it was given has changed (`memo`).
 */
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EntityId } from '@tm8/contract';
import { useAttentionOptional } from '../attention';
import { useNeedsYou, useOpenAsks } from '../attention/needs-you-store';
import type { AgentsPage } from '../routes/types';
import { WORDS } from '../domain/words';
import { Button, EmptyState, Notice } from '../kit';
import { readAt } from '../observability/words';
import { AgentPageDoorsContext, AgentProgress } from './AgentProgress';
import { AgentsList } from './AgentsList';
import { nameOf } from './agents';
import { useLastLook } from './last-looked';
import { AGENTS_TITLE } from './page-names';
import { Stale, waitingFor, whyNothing } from './parts';
import { PullRequestsView } from './PullRequests';
import { useAgents, useWork, type WorkReads } from './reads';
import { Doors, useDoors, type WorkDoors } from './view';
import './agents-board.css';
import './agents-list.css';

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
      {page === 'agent' && sessionId ? <One key={sessionId} id={sessionId} /> : (
        <div className="ab-page" ref={scroller} data-testid="agents-screen" data-page={page}>
          <div className="ab-page__in">{page === 'pull-requests' ? <PullRequests reads={props.reads} /> : <All {...props} page={page} />}</div>
        </div>
      )}
    </Doors.Provider>
  );
});

const List = memo(AgentsList);
function All({ reads, page, viewerId, who }: Omit<AgentsScreenProps, 'doors' | 'band'>) {
  const attention = useAttentionOptional();
  const { requests } = useDoors();
  const asks = useOpenAsks(attention);
  /* A way to ask for names that stays the same while the members do not change. */
  const [names] = useState(() => ({ of: requests.memberName }));
  names.of = requests.memberName;
  const [memberName] = useState(() => (id: string) => names.of(id));
  const { data, agents, failure, now, retry } = useAgents(reads, { viewerId, asks, memberName }, true);
  const look = useLastLook(who);
  // Who reads is known a moment after the Space. Before that nobody can say what needs them.
  if (!data || !agents || viewerId === null) {
    if (!failure) return <EmptyState>Loading the agents</EmptyState>;
    const failed = failure.kind === 'failed';
    const [first, then] = failed ? ['The agents could not be loaded', 'They go on. Only this page did not get an answer.'] : whyNothing(failure);
    return <Notice title={first} actions={failed ? [{ label: WORDS.tryAgain, run: retry }] : []}>{then}</Notice>;
  }
  return (
    <>
      <Stale live={{ data, answered: true, failure, retry }} at={data.board.readAt} />
      <List agents={agents} board={data.board} reads={reads} look={look} now={now} onlyBroken={page === 'cut-off'} />
    </>
  );
}

/** One agent at an address of its own: the same as the first view of its page, with the way back and the way to its terminal. */
function One({ id }: { id: string }) {
  const { openEntity, openPage } = useDoors();
  const { source } = useNeedsYou();
  const page = useMemo(() => ({ openEntity: (entity: EntityId, kind?: string) => openEntity(entity, kind ?? 'work_session'), show: () => openEntity(id, 'work_session') }), [openEntity, id]);
  if (!source) return <div className="ab-page" data-testid="agents-screen" data-page="agent"><EmptyState>Loading the agent</EmptyState></div>;
  return (
    <div className="al-one" data-testid="agents-screen" data-page="agent">
      <AgentPageDoorsContext.Provider value={page}>
        <AgentProgress source={source} id={id} head={(agent) => (
          <div className="al-one__head">
            <Button look="quiet" className="al-back" onClick={() => openPage('list')}>All agents</Button>
            <div><h1>{nameOf(agent.session)}</h1><Button onClick={() => openEntity(id, 'work_session')}>Open its terminal</Button></div>
          </div>
        )} />
      </AgentPageDoorsContext.Provider>
    </div>
  );
}

function PullRequests({ reads }: { reads: WorkReads }) {
  const live = useWork(reads.pullRequests, null, reads.onMoved);
  const { openPage } = useDoors();
  return (
    <>
      <Button look="quiet" className="al-back" onClick={() => openPage('list')}>All agents</Button>
      {waitingFor(live)}
      {live.data ? <><Stale live={live} at={live.data.readAt} /><PullRequestsView data={live.data} /><p className="al-quiet">Read from GitHub at {readAt(live.data.readAt)}</p></> : null}
    </>
  );
}
