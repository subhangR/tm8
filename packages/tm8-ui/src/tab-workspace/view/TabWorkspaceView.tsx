/**
 * The Workspace view root, mounted by GateApp for the `tabs` route
 * (Spec A §3, Spec B §7). Owns the runtime wiring: hooks, persistence, URL
 * sync, dev hook.
 *
 * THE FRAME (28 December 2026), for everybody who has not opted out
 * (`navigatorFlag.ts`): the top over the whole width, the bar with its words,
 * the list of the type that was pressed, and what is on the screen: the open
 * tab, or Home. The classic grid (left header | strip over rail | browser |
 * content) and the merged navigator stay for devices that stored the choice.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import { canCreateKind } from '../adapters/registry';
import { getWorkspaceRuntime } from '../runtime/dispatch';
import { installDevHook } from '../runtime/devHook';
import { initPersistence } from '../runtime/persistence';
import { rememberHome } from '../runtime/home';
import { initUrlSync, type RouteFile } from '../runtime/url';
import { drainWorkArrival, onWorkArrival } from '../runtime/arrival';
import { onLaunchTabQueued } from '../runtime/launchTabs';
import { landQueuedLaunches } from '../../views/useLaunchHandoff';
import { LaunchPageHostProvider } from './LaunchPageHostProvider';
import { getBrowserSourceStore } from '../runtime/browserSourceStore';
import { getPlaceStore } from '../runtime/placeStore';
import { getRailStore } from '../runtime/railStore';
import { activeTab } from '../runtime/selectors';
import { getWorkspaceListStore } from '../bridge/workspaceList';
import { PanelResizer } from '../../kit/PanelResizer';
import { VectorIcon } from '../../kit/VectorIcon';
import { isWorkspaceKind, type KindId } from '../runtime/types';
import { noticeOfToast } from './toastNotice';
import { Browser } from './Browser';
import { Navigator } from './Navigator';
import { browserBounds, isNavigatorEnabled, isPinnedRailEnabled } from './navigatorFlag';
import { ContentHost } from './ContentHost';
import { useWorkspaceStore } from '../runtime/store';
import { WorkspaceProvider, usePlace, useWorkspace, type WorkspaceContextValue, type WorkspaceGateHandles } from './context';
import { AppTop } from './AppTop';
import { LeftHeader, ViewSelector } from './LeftHeader';
import { PlacesBar } from './PlacesBar';
import { ScopeRepairBanner } from './RestoreOffer';
import { RevealPrompt } from './RevealPrompt';
import { TabStrip } from './TabStrip';
import { useAbandonedSweep } from './useAbandonedSweep';
import { useCollapseKey } from './railParts';
import { WorkspaceRail } from './WorkspaceRail';
import { useWorkspaceKeys } from './useWorkspaceKeys';
import './workspace.css';

export interface TabWorkspaceViewProps {
  viewerId: string;
  spaceId: string;
  /** The route's `?tab=` entity id, if any. */
  routeTab?: string | undefined;
  /** The route's `?fp=&f=` project file, if any. */
  routeFile?: RouteFile | undefined;
  gate: WorkspaceGateHandles;
}

export function TabWorkspaceView({ viewerId, spaceId, routeTab, routeFile, gate }: TabWorkspaceViewProps) {
  const runtime = useMemo(() => getWorkspaceRuntime(viewerId, spaceId), [viewerId, spaceId]);
  const layout = useWorkspaceStore(runtime.store, (s) => s.layout);
  /* The icon rail's expanded flag pushes the browser: 48 → 200px. The width
     transition runs only around a toggle, never during a browser drag. */
  const railExpanded = useStore(getRailStore(spaceId), (s) => s.expanded);
  /* THE MERGED NAVIGATOR (`tm8.ui.navigator`, design doc 01a1465d-a2b7): one
     column in place of the rail + browser pair. Read once per mount — a flag
     that changed under a live view would swap the whole left side mid-session,
     and the flag is set from the console before a reload. */
  const navigator = useMemo(() => isNavigatorEnabled(), []);
  const navCollapsedStored = useStore(getRailStore(spaceId), (s) => s.collapsed);
  const navCollapsed = navigator && (navCollapsedStored ?? false);
  const framed = useMemo(() => isPinnedRailEnabled(), []);
  const place = usePlace(spaceId);
  const { list: listOpen, filters, openList, hideList } = place;
  const bounds = useMemo(() => browserBounds(), []);
  const [railAnimating, setRailAnimating] = useState(false);
  const railMounted = useRef(false);
  useEffect(() => {
    if (!railMounted.current) {
      railMounted.current = true;
      return;
    }
    setRailAnimating(true);
    const timer = window.setTimeout(() => setRailAnimating(false), 400);
    return () => window.clearTimeout(timer);
  }, [railExpanded]);

  const { onNotice, navigateView } = gate;
  useEffect(
    () =>
      runtime.setHooks({
        canCreate: canCreateKind,
        /* Spec C: tab/scope/layout commands from the bridge need this view. */
        viewMounted: () => true,
        toast: (toast) => onNotice(noticeOfToast(toast)),
      }),
    [runtime, onNotice],
  );
  useEffect(() => installDevHook(runtime), [runtime]);
  useAbandonedSweep(runtime, gate.data);
  useEffect(() => initPersistence(runtime, { viewerId, spaceId }), [runtime, viewerId, spaceId]);
  useEffect(() => rememberHome(runtime), [runtime]);
  /* The URL carries only an entity id; its kind comes from the data layer.
     A cold id is fetched once and polled briefly (the read lands in `data`). */
  const dataRef = useRef(gate.data);
  dataRef.current = gate.data;
  const resolveKind = useMemo(
    () =>
      async (entityId: string): Promise<KindId | undefined> => {
        const kindNow = () => dataRef.current.detailOf(entityId)?.kind;
        if (!kindNow()) dataRef.current.refetchDetail(entityId);
        for (let waited = 0; waited < 8000 && !kindNow(); waited += 200) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const kind = kindNow();
        return isWorkspaceKind(kind) ? kind : undefined;
      },
    [],
  );
  useEffect(
    () => initUrlSync(runtime, {
      viewerId, spaceId, routeTab, routeFile, navigateView, resolveKind, place: framed ? getPlaceStore(spaceId) : undefined,
      /* A craft is no tab: it has a mode of its own. */
      opensElsewhere: (entityId) => {
        const kind = dataRef.current.detailOf(entityId)?.kind;
        return kind !== undefined && !isWorkspaceKind(kind);
      },
    }),
    // routeTab is read at mount; later changes arrive through hashchange (workstream I).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runtime, viewerId, spaceId, navigateView, resolveKind],
  );
  /* D31: a redirected address's other tabs, browser kind, trail and chat —
     after the restore above, so a redirect never displaces the saved tabs. */
  useEffect(() => {
    const ctx = {
      viewerId,
      spaceId,
      resolveKind,
      titleOf: (id: string) => dataRef.current.detailOf(id)?.title ?? '',
    };
    drainWorkArrival(runtime, ctx);
    return onWorkArrival(() => drainWorkArrival(runtime, ctx));
  }, [runtime, viewerId, spaceId, resolveKind]);
  /* Launches pressed on another screen (task 01a182d2): their tabs open here,
     behind the restore for the same reason the arrivals above wait for it. */
  useEffect(() => {
    landQueuedLaunches(runtime);
    return onLaunchTabQueued(() => landQueuedLaunches(runtime));
  }, [runtime]);
  /* Keyboard commands from the shell (tabs, drafts, browser, the tab's
     controls) — installed AFTER the restore and arrivals above, so a command
     queued from another view lands on the restored tabs. */
  useWorkspaceKeys(runtime, onNotice);

  const value = useMemo<WorkspaceContextValue>(
    () => ({ runtime, store: runtime.store, dispatch: runtime.dispatch, viewerId, spaceId, gate }),
    [runtime, viewerId, spaceId, gate],
  );

  /* The workspace switcher lives in the left header, which is not drawn while
     the navigation is expanded away. `g w` there would set an open flag with
     no switcher on screen — a latch that pops it open on restore — so an open
     request brings the navigation back and the switcher shows at once. */
  const switcherOpen = useStore(getWorkspaceListStore(viewerId, spaceId), (s) => s.open);
  useEffect(() => {
    if (layout.expanded && switcherOpen) {
      runtime.dispatch({ command: 'workspace.layout.set', args: { expanded: false }, source: 'keyboard' });
    }
  }, [layout.expanded, switcherOpen, runtime]);

  /* What was put away from beside this tab comes back as it was. Where none was, it is the list the tab stands in: beside an
     agent the agents, beside a chat the chats. */
  const putAwayFrom = useRef<string | null>(null);
  const toggleList = useCallback(() => {
    const tab = activeTab(runtime.store.getState());
    if (listOpen) {
      putAwayFrom.current = tab?.id ?? null;
      hideList();
      return;
    }
    const same = tab === null || putAwayFrom.current === tab.id;
    if (!same && 'kind' in tab) {
      getBrowserSourceStore(spaceId).getState().setSource(null);
      runtime.dispatch({ command: 'workspace.browser.set', args: { browserId: 'main', kind: tab.kind }, source: 'click' });
    }
    openList(same && filters);
  }, [listOpen, hideList, openList, filters, runtime, spaceId]);
  const showBar = useCallback(
    () => runtime.dispatch({ command: 'workspace.layout.set', args: { expanded: false }, source: 'click' }),
    [runtime],
  );

  const setBrowserWidth = useCallback(
    (browserWidth: number) =>
      runtime.dispatch({ command: 'workspace.layout.set', args: { browserWidth: Math.round(browserWidth) }, source: 'click' }),
    [runtime],
  );

  const style = {
    '--tws-browser-w': `${layout.browserWidth}px`,
    /* The navigator rides the same persisted width (§10: the stored field is
       still `browserWidth`), and the collapsed strip is the rail's 48px. */
    '--tws-nav-w': navCollapsed ? 'var(--tws-rail-w-collapsed)' : `${layout.browserWidth}px`,
    '--tws-rail-w': railExpanded ? 'var(--tws-rail-w-expanded)' : 'var(--tws-rail-w-collapsed)',
  } as CSSProperties;
  const resizer = (
    <div className={navigator ? 'tws-resizer tws-nav-resizer' : 'tws-resizer'}>
      <PanelResizer
        side="left"
        label={framed ? 'List' : navigator ? 'Navigator' : 'Work browser'}
        width={layout.browserWidth}
        minWidth={bounds.min}
        maxWidth={bounds.max}
        onResize={setBrowserWidth}
        onReset={() => setBrowserWidth(bounds.initial)}
      />
    </div>
  );
  return (
    <WorkspaceProvider value={value}>
      <LaunchPageHostProvider>
      <div
        className={framed ? 'tws-root fr-root' : 'tws-root'}
        data-expanded={layout.expanded || undefined}
        data-nav={navigator || undefined}
        data-nav-collapsed={navCollapsed || undefined}
        data-rail-expanded={(!framed && railExpanded) || undefined}
        data-rail-animating={(!framed && railAnimating) || undefined}
        style={style}
        data-testid="tab-workspace"
      >
        {framed ? (
          <>
            {/* A list with a tab beside it, or one that was put away for the tab. On Home there is none to put away. */}
            <AppTop
              list={layout.expanded || !(listOpen || place.tab) ? null : { open: listOpen, onToggle: toggleList }}
              onShowBar={layout.expanded ? showBar : undefined}
            >
              <TabStrip />
            </AppTop>
            <ListKey onToggle={toggleList} />
            {layout.expanded ? null : <PlacesBar />}
            {layout.expanded || !listOpen ? null : <><Browser />{resizer}</>}
          </>
        ) : (
          <>
            {layout.expanded ? null : <LeftHeader />}
            <TabStrip leading={layout.expanded ? <RestoreNavigation /> : undefined} />
            {/* ONE COLUMN OR TWO. With the navigator on, the kind's list is the
                navigator's lower slot (§2); with it off, the rail and the browser
                are the two columns they have always been. */}
            {layout.expanded ? null : navigator ? (
              <Navigator slot={<Browser />} />
            ) : (
              <>
                <WorkspaceRail />
                <Browser />
              </>
            )}
            {layout.expanded || navCollapsed ? null : resizer}
          </>
        )}
        <ContentHost />
        <ScopeRepairBanner />
        <RevealPrompt />
      </div>
      </LaunchPageHostProvider>
    </WorkspaceProvider>
  );
}

/** ⌘\ puts the list away and brings it back, as the button over it does. */
function ListKey({ onToggle }: { onToggle(): void }) {
  useCollapseKey(onToggle);
  return null;
}

/* "sidebar-show": a panel outline with its left column drawn in. */
const SIDEBAR_SHOW_ART = ['M2.5 3.5h11v9h-11z', 'M6 3.5v9', 'M3.8 6h1M3.8 8h1'];

/** Spec A §14: the strip's far-left cluster while the navigation is expanded away. */
function RestoreNavigation() {
  const { dispatch } = useWorkspace();
  return (
    <div className="tws-restore" role="group" aria-label="Navigation">
      <button
        type="button"
        className="tws-icon-btn"
        aria-label="Restore navigation"
        title="Restore navigation"
        data-testid="tws-restore"
        onClick={() => dispatch({ command: 'workspace.layout.set', args: { expanded: false }, source: 'click' })}
      >
        <VectorIcon paths={SIDEBAR_SHOW_ART} size={16} />
      </button>
      <ViewSelector variant="more" />
    </div>
  );
}

