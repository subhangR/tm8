/**
 * The ONE shared seam every Workspace view component reads (fixed in Wave 0
 * so Wave 1/2 workers never change props across files): the runtime
 * (store + dispatch), the viewer and space, and the GateApp handles.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { SetupOffer } from '../../home';
import type { MenuTarget, Notice, ShellTab } from '../../shell';
import type { DetailReasons } from '../../panels';
import type { NavView } from '../../routes/types';
import type { GateData } from '../../views/useGateData';
import type { WorkspaceRuntime } from '../runtime/dispatch';
import { getBrowserSourceStore } from '../runtime/browserSourceStore';
import { getPlaceStore, type PlaceState } from '../runtime/placeStore';
import { activeTab } from '../runtime/selectors';
import { useWorkspaceStore, type WorkspaceStore } from '../runtime/store';
import { useStore } from 'zustand';
import type { CommandEnvelope, Result, TabRecord, TypedCommand, WorkspaceState } from '../runtime/types';
import { isPinnedRailEnabled } from './navigatorFlag';

/** What GateApp hands the Workspace view (Spec B §7 "GateApp"). */
export interface WorkspaceGateHandles {
  /** The data seam: viewer, space, members, entity reads, events, commands. */
  data: GateData;
  reasons: DetailReasons;
  serverBaseUrl: string | undefined;
  viewerMemberId: string | null;
  onNotice(notice: Notice): void;
  /** Opens the existing ⌘K palette. */
  openPalette(): void;
  /** Navigate to a menu target (leaves Workspace for other views). */
  navigateTo(target: MenuTarget): void;
  /** Write a route view directly (route-only views such as `boardV2`). */
  navigateView(view: NavView): void;
  /** The tm8 mark: Home, with the tabs kept. */
  goHome(): void;
  openInbox(): void;
  /** The view selector (Work · Design · Observe, D31) and the other shell tabs (Design, Settings, Help…). */
  viewTabs: ShellTab[];
  shellTabs: ShellTab[];
  activeViewTabId: string | null;
  /**
   * False when the current mode is shown by one of its sub-screens rather
   * than its own root — a kind's list screen under Home (Craft redesign §2) —
   * so picking the current mode in the view menu still goes to its root.
   */
  atViewRoot?: boolean;
  /** The view the shell shows (`inbox`, `settings`, `files`…), or null on an entity: the rail's screens read current off it. */
  activeScreenRef?: string | null | undefined;
  /** The page Needs you is on the screen: the bell reads current, and its list does not lead there again. */
  atNeedsYou?: boolean;
  onSelectViewTab(id: string): void;
  /** The agents board (`/agents`), a screen of Work with no kind and no menu row of its own. Absent: no server to read it from. */
  agentsBoard?: { open(): void; current: boolean } | undefined;
  /** The existing SpaceSwitcher element, ready to mount. */
  switcherSlot: ReactNode;
  /**
   * THE MODE-AWARE SWITCHER, after the mode selector (Craft redesign §2: the
   * header reads space · mode · switcher). The host picks it per mode: the
   * workspace switcher in Home, the craft switcher in Craft, none elsewhere.
   */
  modeSwitcherSlot?: ReactNode;
  /** The screen's name when it is not one of the three modes (Inbox, Messages…): the view selector's label. */
  screenLabel?: string | undefined;
  /** The existing AccountMenu element (with Inbox and Copy link rows), or undefined without an account. */
  accountSlot: ReactNode;
  /** What this person has not connected, for the line on Home. Null: nothing, or they said "Not now". */
  setup?: SetupOffer | null;
}

export interface WorkspaceContextValue {
  runtime: WorkspaceRuntime;
  store: WorkspaceStore;
  dispatch(env: CommandEnvelope | TypedCommand): Result;
  viewerId: string;
  spaceId: string;
  gate: WorkspaceGateHandles;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ value, children }: { value: WorkspaceContextValue; children: ReactNode }) {
  return (
    <WorkspaceContext.Provider value={value}>
      <WorkspaceFrame value={value}>{children}</WorkspaceFrame>
    </WorkspaceContext.Provider>
  );
}

/**
 * THE SHARED FRAME (chat + Observe shell alignment, 2026-10-06): the left
 * header, the icon rail and its status cluster read THIS, not the Work store,
 * so every desktop screen mounts the same chrome. Work provides it from its
 * store (below); every other screen gets it from `AppFrame` (shell/).
 */
export interface ShellFrameValue {
  gate: WorkspaceGateHandles;
  spaceId: string;
  /** Home is on the screen: Work with no tab shown and no list open. */
  atHome?: boolean;
  /** The kind Work's browser shows; null outside Work, while it is closed, or while a non-entity source shows (no rail kind reads current). */
  currentKind: string | null;
  /** The non-entity browser source Work shows (`adapters/browserSources.ts`); null for a kind's list, and outside Work. */
  currentSource: string | null;
  /** A type was asked for by name: its whole list, with its filters, beside what is open. From another screen it goes to Work with it. */
  selectKind(kind: string): void;
  /** A rail source press: Work shows that source in its browser; elsewhere it goes to Work with it. */
  selectSource(sourceId: string): void;
  /**
   * ＋ New, for the navigator's own New control (§5). In Work this is the
   * `workspace.drafts.open` the list toolbar's ＋ already ran; on a framed
   * screen there is no mounted Work runtime, so it QUEUES the shell's
   * `work.create` and navigates — the mechanism `keys.ts` already uses for a
   * command that makes sense from anywhere.
   */
  createKind(kind: string): void;
  /** One entry, opened where Work shows it: as a tab. From another screen it goes to Work with it. */
  openEntity(kind: string, entityId: string): void;
  /** Home, from any screen. The open tabs stay open. */
  goHome(): void;
  /** Width of the column beside the rail (Work's browser, a screen's panel). */
  panelWidth: number;
}

export const ShellFrameContext = createContext<ShellFrameValue | null>(null);

export function useShellFrame(): ShellFrameValue {
  const value = useContext(ShellFrameContext);
  if (!value) throw new Error('useShellFrame must be used inside TabWorkspaceView or AppFrame');
  return value;
}

function WorkspaceFrame({ value, children }: { value: WorkspaceContextValue; children: ReactNode }) {
  const browserKind = useWorkspaceStore(value.store, (s) => s.browsers.main.kind);
  const panelWidth = useWorkspaceStore(value.store, (s) => s.layout.browserWidth);
  const { dispatch, gate, spaceId } = value;
  const sources = useMemo(() => getBrowserSourceStore(spaceId), [spaceId]);
  const chosenSource = useStore(sources, (s) => s.source);
  const place = usePlace(spaceId);
  const { openList, goHome } = place;
  const hasTab = useWorkspaceStore(value.store, (s) => activeTab(s) !== null);
  const currentSource = place.list ? chosenSource : null;
  const currentKind = place.list && chosenSource === null ? browserKind : null;
  const atHome = !place.list && !place.named && !(place.tab && hasTab);
  const frame = useMemo<ShellFrameValue>(
    () => ({
      gate,
      spaceId,
      atHome,
      currentKind,
      currentSource,
      panelWidth,
      selectKind: (kind) => {
        sources.getState().setSource(null);
        dispatch({ command: 'workspace.browser.set', args: { browserId: 'main', kind }, source: 'click' });
        openList(true);
      },
      selectSource: (sourceId) => {
        sources.getState().setSource(sourceId);
        openList();
      },
      createKind: (kind) => dispatch({ command: 'workspace.drafts.open', args: { kind }, source: 'click' }),
      openEntity: (kind, entityId) => dispatch({ command: 'workspace.tabs.open', args: { kind, entityId }, source: 'click' }),
      goHome,
    }),
    [gate, spaceId, atHome, currentKind, currentSource, panelWidth, dispatch, sources, openList, goHome],
  );
  return <ShellFrameContext.Provider value={frame}>{children}</ShellFrameContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside TabWorkspaceView');
  return value;
}

/** In the classic layouts the list is always on the screen, and so is the tab in front. With none in front, Home is (`runtime/home.ts`). */
const CLASSIC: PlaceState = {
  tab: true,
  list: true,
  filters: true,
  named: null,
  name: () => undefined,
  goHome: () => undefined,
  openList: () => undefined,
  hideList: () => undefined,
  showTab: () => undefined,
  leaveTab: () => undefined,
};

/** Where the person is in Work: whether a tab is on the screen, and whether a list stands beside it. */
export function usePlace(spaceId: string): PlaceState {
  const store = useMemo(() => getPlaceStore(spaceId), [spaceId]);
  const place = useStore(store);
  return useMemo(() => isPinnedRailEnabled(), []) ? place : CLASSIC;
}

/** The same, read once: for a key press, which must not act on a tab that is not on the screen. */
export function isTabShown(spaceId: string): boolean {
  return !isPinnedRailEnabled() || getPlaceStore(spaceId).getState().tab;
}

/** The tab on the screen. Null while Home or a list alone is there, also with tabs open in the top. */
export function useShownTab(): TabRecord | null {
  const { spaceId } = useWorkspace();
  const tab = useWorkspaceState(activeTab);
  return usePlace(spaceId).tab ? tab : null;
}

/** Subscribe to a slice of the mounted workspace state. */
export function useWorkspaceState<T>(selector: (state: WorkspaceState) => T): T {
  return useWorkspaceStore(useWorkspace().store, selector);
}
