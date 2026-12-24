/**
 * OBSERVE: the approved dashboard on live data. One page of it, as the address names it.
 *
 * WHO MAY SEE A PAGE is asked twice. A person known not to have the right is told so here, in words, and nothing is
 * read. Everybody else's read goes to the server, which decides for itself and is believed.
 */
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { talkParty } from '@tm8/contract';
import type { ObservePage, TalkPlace } from '../routes/types';
import { isRefused, mayOpen, pageOf, type ObserveAccess, type ObservePlace } from './page-list';
import { ObserveNav } from './ObserveNav';
import { PagesScreen } from './PagesScreen';
import { AgentPage } from './pages/agent';
import { AgentsPage } from './pages/agents';
import { AlertsPage } from './pages/alerts';
import { DeliveryPage } from './pages/delivery';
import { OverviewPage } from './pages/overview';
import { SecurityPage } from './pages/security';
import { ServerPage } from './pages/server';
import { TokensPage } from './pages/tokens';
import { Doors, PageHead, Refused, Unserved, type ObserveDoors } from './panels/parts';
import type { ObserveReads } from './reads';
import type { TalkReads } from './talk/reads';
import { TalkPage } from './talk/TalkPage';
import { useTroubles } from './troubles';

const SCREENS = {
  overview: OverviewPage, agents: AgentsPage, agent: AgentPage, tokens: TokensPage, server: ServerPage, delivery: DeliveryPage, security: SecurityPage, alerts: AlertsPage,
} as const;

export interface TalkHost { reads: TalkReads; place: TalkPlace | undefined; open(place: TalkPlace, how?: { replace: boolean }): void; viewerId: string | null }

export interface ObserveScreenProps {
  reads: ObserveReads;
  /** Null: the mode itself. A phone shows the list of pages, a desktop its first page. */
  page: ObservePage | null;
  sessionId?: string | undefined;
  access: ObserveAccess;
  /** `replace`: the same page under a better address, and no step for Back. */
  onOpen(place: ObservePlace, sessionId?: string, how?: { replace: boolean }): void;
  onOpenEntity(id: string, kind?: string): void;
  onOpenTasks(): void;
  /** Talk has reads and places of its own: where in it the address is, the way to another one, and who is looking. Absent: there is nothing to read it from. */
  talk?: TalkHost | undefined;
  /** One surface at a time: the list of pages is a screen, not a column. */
  phone?: boolean;
  /** Draw the list of pages here: this desktop has no frame to put it in. */
  withNav?: boolean;
  /** The frame's band above the content. It keeps naming the page when its own head has scrolled away. */
  band?: HTMLElement | null;
}

/**
 * The shell draws itself again on every live event of the Space. A page here has its own reads and can hold five hundred
 * sessions, so it is drawn again only when something it was given has changed (`memo`).
 */
export const ObserveScreen = memo(function ObserveScreen({
  reads, page, sessionId, access, onOpen, onOpenEntity, onOpenTasks, talk, phone = false, withNav = false, band,
}: ObserveScreenProps) {
  const doors = useMemo<ObserveDoors>(() => ({
    openPage: (to) => onOpen(to),
    openSession: (id) => onOpen('agent', id),
    keepSession: (id) => onOpen('agent', id, { replace: true }),
    openEntity: onOpenEntity,
    openTasks: onOpenTasks,
    canOpen: (to) => mayOpen(to, access),
  }), [onOpen, onOpenEntity, onOpenTasks, access]);
  const shown = page ?? (phone ? null : 'overview');
  // In Talk a conversation is chosen on the page itself, which then stays where it is.
  const { view, group, session } = talk?.place ?? {};
  const list = view === 'line' ? undefined : view;
  // A new page starts at its top. The scroller stays, so it has to be told: before the phone's shell, which on Back
  // puts a page where it was, does that in its own layout effect.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [shown, sessionId, list, group, session]);
  return (
    <Doors.Provider value={doors}>
      {band && shown ? createPortal(<span className="ob-band">{pageOf(shown).title}</span>, band) : null}
      {withNav ? <ObserveNav reads={reads} access={access} current={shown ?? 'overview'} onOpen={onOpen} /> : null}
      <div className="ob-page" ref={scroller} data-testid="observe-screen" data-page={shown ?? 'pages'}>
        <div className="ob-page__in">
          {shown === null
            ? <PagesScreen reads={reads} access={access} onOpen={onOpen} />
            : isRefused(shown, access)
              ? <><PageHead title={pageOf(shown).title} asks={pageOf(shown).asks} /><Refused page={shown} /></>
              : shown !== 'talk'
                ? <Page page={shown} reads={reads} sessionId={sessionId} />
                : talk
                  ? <TalkPage reads={talk.reads} me={talk.viewerId ? talkParty.person(talk.viewerId) : null} place={talk.place} onOpen={talk.open} openEntity={onOpenEntity} phone={phone} />
                  : <><PageHead title={pageOf(shown).title} asks={pageOf(shown).asks} /><Unserved /></>}
        </div>
      </div>
    </Doors.Provider>
  );
});

function Page({ page, reads, sessionId }: { page: Exclude<ObservePage, 'talk'>; reads: ObserveReads; sessionId?: string | undefined }) {
  const troubles = useTroubles(reads);
  const Screen = SCREENS[page];
  return <Screen key={page} reads={reads} trouble={troubles[page]} sessionId={sessionId} />;
}

export interface ObserveUnservedProps { onOpen(place: ObservePlace): void }
/** The mode where there is nothing to read its pages from. The graph needs none of it. */
export function ObserveUnserved({ onOpen }: ObserveUnservedProps) {
  return (
    <div className="ob-page" data-testid="observe-unserved">
      <div className="ob-page__in">
        <PageHead title="Observe" asks="What your agents and the tm8 server are doing." />
        <Unserved action={{ text: 'Open the graph', open: () => onOpen('graph') }} />
      </div>
    </div>
  );
}
