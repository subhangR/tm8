/**
 * THE PULL REQUESTS BY WHAT THEY NEED. The shell draws itself again on every live event of the Space. This has its own
 * reads, so it is drawn again only when something it was given has changed (`memo`).
 */
import { memo } from 'react';
import { createPortal } from 'react-dom';
import { readAt } from '../observability/words';
import { Stale, waitingFor } from './parts';
import { PullRequestsView } from './PullRequests';
import { useWork, type WorkReads } from './reads';
import { Doors, type WorkDoors } from './view';
import './agents-board.css';

export interface PullRequestsScreenProps {
  reads: WorkReads;
  doors: WorkDoors;
  /** The frame's band above the content. It keeps naming the page when its head has scrolled away. */
  band?: HTMLElement | null;
}

export const PullRequestsScreen = memo(function PullRequestsScreen({ reads, doors, band }: PullRequestsScreenProps) {
  const live = useWork(reads.pullRequests, null, reads.onMoved);
  return (
    <Doors.Provider value={doors}>
      {band ? createPortal(<span className="ab-band">Pull requests</span>, band) : null}
      <div className="ab-page" data-testid="pull-requests-screen">
        <div className="ab-page__in">
          <header className="ab-head">
            <div className="ab-head__row"><h1>Pull requests</h1></div>
            <p>tm8 asks GitHub about every open one that a task tracks, and sends what fails back to its agent. Only a person merges.{live.data ? <span className="ab-quiet"> Read at {readAt(live.data.readAt)}.</span> : null}</p>
          </header>
          {waitingFor(live)}
          {live.data ? <><Stale live={live} at={live.data.readAt} /><PullRequestsView data={live.data} /></> : null}
        </div>
      </div>
    </Doors.Provider>
  );
});
