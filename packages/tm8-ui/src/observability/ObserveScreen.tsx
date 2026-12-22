/**
 * OBSERVE: the approved dashboard on live data. One page of it, as the address names it.
 *
 * WHO MAY SEE A PAGE is asked twice. A person known not to have the right is told so here, in words, and nothing is
 * read. Everybody else's read goes to the server, which decides for itself and is believed.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { ObservePage } from '../routes/types';
import { isRefused, mayOpen, pageOf, type ObserveAccess } from './page-list';
import { ObserveNav, PagesScreen, useTroubles, type ObservePlace } from './ObserveNav';
import { AgentPage } from './pages/agent';
import { AgentsPage } from './pages/agents';
import { AlertsPage } from './pages/alerts';
import { DeliveryPage } from './pages/delivery';
import { OverviewPage } from './pages/overview';
import { SecurityPage } from './pages/security';
import { ServerPage } from './pages/server';
import { TokensPage } from './pages/tokens';
import { Doors, PageHead, Refused, type ObserveDoors } from './panels/parts';
import type { ObserveReads } from './reads';

const SCREENS = {
  overview: OverviewPage, agents: AgentsPage, agent: AgentPage, tokens: TokensPage, server: ServerPage, delivery: DeliveryPage, security: SecurityPage, alerts: AlertsPage,
} as const;

export interface ObserveScreenProps {
  reads: ObserveReads;
  /** Null: the mode itself. A phone shows the list of pages, a desktop its first page. */
  page: ObservePage | null;
  sessionId?: string | undefined;
  access: ObserveAccess;
  onOpen(place: ObservePlace, sessionId?: string): void;
  onOpenEntity(id: string): void;
  onOpenTasks(): void;
  /** One surface at a time: the list of pages is a screen, not a column. */
  phone?: boolean;
  /** Draw the list of pages here: this desktop has no frame to put it in. */
  withNav?: boolean;
}

export function ObserveScreen({ reads, page, sessionId, access, onOpen, onOpenEntity, onOpenTasks, phone = false, withNav = false }: ObserveScreenProps) {
  const doors = useMemo<ObserveDoors>(() => ({
    openPage: (to) => onOpen(to),
    openSession: (id) => onOpen('agent', id),
    openEntity: onOpenEntity,
    openTasks: onOpenTasks,
    canOpen: (to) => mayOpen(to, access),
  }), [onOpen, onOpenEntity, onOpenTasks, access]);
  const shown = page ?? (phone ? null : 'overview');
  // A new page starts at its top. The scroller stays, so it has to be told.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [shown, sessionId]);
  return (
    <Doors.Provider value={doors}>
      {withNav ? <ObserveNav reads={reads} access={access} current={shown ?? 'overview'} onOpen={onOpen} /> : null}
      <div className="ob-page" ref={scroller} data-testid="observe-screen" data-page={shown ?? 'pages'}>
        <div className="ob-page__in">
          {shown === null
            ? <PagesScreen reads={reads} access={access} onOpen={onOpen} />
            : isRefused(shown, access)
              ? <><PageHead title={pageOf(shown).title} asks={pageOf(shown).asks} /><Refused page={shown} /></>
              : <Page page={shown} reads={reads} sessionId={sessionId} />}
        </div>
      </div>
    </Doors.Provider>
  );
}

function Page({ page, reads, sessionId }: { page: ObservePage; reads: ObserveReads; sessionId?: string | undefined }) {
  const troubles = useTroubles(reads);
  const Screen = SCREENS[page];
  return <Screen key={page} reads={reads} trouble={troubles[page]} sessionId={sessionId} />;
}

/** What is said where this server, or this build of the seam, has no telemetry to ask for. */
export function ObserveUnserved() {
  return (
    <div className="ob-page" data-testid="observe-unserved">
      <div className="ob-page__in">
        <PageHead title="Observe" asks="What your agents and the tm8 server are doing." />
        <div className="ob-refused" role="status"><p>This tm8 server does not keep these numbers yet.</p><p>It needs a newer version of tm8.</p></div>
      </div>
    </div>
  );
}
