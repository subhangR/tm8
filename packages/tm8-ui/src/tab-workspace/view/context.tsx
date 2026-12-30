/**
 * The ONE shared seam every Workspace view component reads (fixed in Wave 0
 * so Wave 1/2 workers never change props across files): the runtime
 * (store + dispatch), the viewer and space, and the GateApp handles.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { MenuTarget, Notice, ShellTab } from '../../shell';
import type { DetailReasons } from '../../panels';
import type { NavView } from '../../routes/types';
import type { HomeGate } from '../../views/HomeScreen';
import type { GateData } from '../../views/useGateData';
import type { WorkspaceRuntime } from '../runtime/dispatch';
import { getBrowserSourceStore } from '../runtime/browserSourceStore';
import { useWorkspaceStore, type WorkspaceStore } from '../runtime/store';
import { useStore } from 'zustand';
import type { CommandEnvelope, Result, TypedCommand, WorkspaceState } from '../runtime/types';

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
  /** TM8 Symphony, the page over all Spaces: where the logo leads. Absent: this server cannot serve it, and the logo leads Home. */
  goSymphony?: (() => void) | undefined;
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
  /** What Home shows and where it leads: the page the content shows while no tab is in front. */
  home: HomeGate;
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
  /** The kind Work's browser shows; null outside Work, or while a non-entity source shows (no rail kind reads current). */
  currentKind: string | null;
  /** The non-entity browser source Work shows (`adapters/browserSources.ts`); null for a kind's list, and outside Work. */
  currentSource: string | null;
  /** A rail kind press: Work swaps its browser; elsewhere it goes to Work with that browser. */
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
  const currentSource = useStore(sources, (s) => s.source);
  const currentKind = currentSource === null ? browserKind : null;
  const frame = useMemo<ShellFrameValue>(
    () => ({
      gate,
      spaceId,
      currentKind,
      currentSource,
      panelWidth,
      selectKind: (kind) => {
        sources.getState().setSource(null);
        dispatch({ command: 'workspace.browser.set', args: { browserId: 'main', kind }, source: 'click' });
      },
      selectSource: (sourceId) => sources.getState().setSource(sourceId),
      createKind: (kind) => dispatch({ command: 'workspace.drafts.open', args: { kind }, source: 'click' }),
    }),
    [gate, spaceId, currentKind, currentSource, panelWidth, dispatch, sources],
  );
  return <ShellFrameContext.Provider value={frame}>{children}</ShellFrameContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside TabWorkspaceView');
  return value;
}

/** Subscribe to a slice of the mounted workspace state. */
export function useWorkspaceState<T>(selector: (state: WorkspaceState) => T): T {
  return useWorkspaceStore(useWorkspace().store, selector);
}
