/**
 * GateApp — the complete T0-1 master screen, composed (R5 THE GATE).
 *
 * Boot order matters and is deliberate: identity/spaces/menu resolve before
 * anything renders content, the rail falls back to the shipped default when the
 * seam has no menu row (which is the fixture path, so the gate exercises
 * fail-closed for real), and the workspace mounts only once a space exists.
 *
 * The three lanes keep their authority: geometry sizes, navStore owns panel
 * state and the URL, the panels own anatomy. This file is composition only.
 */
import { LaunchOptionsProvider, useLaunchOptionsPort } from '../new-session/launch-options';
import { EntitySeenProvider } from '../seen-entities/EntitySeen';
import { DetailFreshnessProvider } from '../panels/detail/freshness';
import { McpProvider } from '../mcp/context';
import { McpSettings } from '../mcp/McpSettings';
import { PendingFormsProvider, usePendingFormsStoreFor } from '../forms/pending';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { BridgeProvider, ChatMode, EntityId, EntitySummary, ProjectTrustLevel, SpaceId } from '@tm8/contract';
import { startFolderImport } from '../files-explorer/folder-import';
import {
  MenuRail,
  NOTICE_TTL_MS,
  NoticeHost,
  SpaceSwitcher,
  SpaceTabBar,
  SpaceTabBarLegacy,
  VIEW_PRESENTATION,
  topBarVersion,
  setTopBarVersion,
  groupIdOfTarget,
  isRaillessGroup,
  primaryTargetOfGroup,
  rowsOfGroup,
  useNotices,
  type KindPresenter,
  type MenuDynamicGroup,
  type MenuTarget,
  type ShellTab,
} from '../shell';
import type { NavPort } from '../shell/nav-port';
import { registerNoticeSink } from '../terminal/notifications';
import { registerPasteWarningHost } from '../vault/paste-warning';
import { screenKeyOf, screenStackStore, topOf, useScreenStackStore } from '../stores/screenStackStore';
import type { ScreenKey } from '../stores/screenStackStore';
import { insideTalk, isDirectlyBelow } from '../stores/phoneHistory';
import { openEntityOnPhone, withEntityKind, type NavigateOptions } from './openEntityOnPhone';
import { withMode } from '../entity-map/with-mode';
import { attachRouter, navStore, routeOf, selectAutoOpenSession, useNavStore } from '../stores/navStore';
import { chatAboutTarget } from './useChatAbout';
import { EntityChatDock, EntityChatSlot, openEntityChat, type EntityChatSlotProps } from '../entity-chat';
import { UNADDRESSED_HASH, createBrowserTarget, type RouterTarget } from '../routes';
import { forgetSpaceScopedPanels } from '../auth/session-reset';
import { fetchNodeClaim, readCachedNodeClaim } from '../auth/session';
import { CommandPalette, type PaletteView } from '../shell/CommandPalette';
import { CopyLinkControl } from '../share';
import { useShellKind } from '../mobile';
import { MobileShell, type OpenByKind, type PlacedScreen } from './MobileShell';
import { isUnbuiltViewRef } from './view-ref-screens';
import { PromptsOverlay } from '../prompts';
import { ProjectGitScreen } from '../git/ProjectGitScreen';
import { BoardScreen } from '../board';
import { BoardV2Screen } from '../board-v2';
import {
  isWorkspaceKind,
  openInWorkspace,
  openProjectFileInWorkspace,
  queueWorkArrival,
  queueWorkKey,
  runWorkKey,
  useWorkspaceBridge,
  createWorkspaceListStore,
  getWorkspaceListStore,
  openWorkspaceSwitcher,
  WorkspacePrompts,
  WorkspaceSwitcher,
  TabWorkspaceView,
  showWorkspaceHome,
  useWorkspaceShareRoute,
  type WorkspaceGateHandles,
} from '../tab-workspace';
import { FILE_PALETTE_SCOPE, parseFilePaletteRef, recentFilePaletteViews } from '../project-file/palette';
import { useProjectNames } from '../project-file/projects';
import { useRecentProjectFiles } from '../project-file/recent';
import {
  CraftHeaderSwitcher,
  CraftScreen,
  CraftsHome,
  craftSourceFromSeam,
  craftsSourceFromSeam,
  craftTabsKey,
  lastCraftKey,
  readLastCraft,
  writeLastCraft,
  localOpenCraftsPort,
  serverOpenCraftsPort,
  PhoneCraft,
  type CraftTarget,
} from '../craft';
import { CraftLaunchScope } from '../new-session/launch-scope';
import { HelpScreen } from '../help';
import { NewSessionScreen } from '../new-session';
import { createKeyboardController, hintFor, NEW_KINDS, type KeyboardController, type KeyCommand, type Platform } from '../keyboard';
import { ShortcutsOverlay } from '../shell/ShortcutsOverlay';
import { allKinds, CHANNEL_KIND, CRAFT_KIND, KIND_ART, KindIcon, VIEW_ART, landingOfRoute, navViewOfName, routeViewOf } from '../domain';
import type { Landing } from '../domain/nav-targets';
import type { NavView, TalkPlace } from '../routes';
import { build, defaultRoute, emptyPanels, workRedirectOf, type WorkRedirect } from '../routes';
import { getKind } from '../domain';
import { buildSpawnInput, launchTitleFor, newLaunchMutationId } from '../domain/launch';
import type { DispatchSelection, LaunchSelection } from './LaunchSheet';
import type { DetailReasons } from '../panels';
import { BootLoader, VectorIcon, usePanelFlag } from '../kit';
import { CatchBoundary } from '../panels/detail/CatchBoundary';
import {
  authoredFromHollowReason,
  presenceHollowReason,
} from '../fixtures';
import type { IdentityView, Seam } from '../data/seam';
import { adminAccessFor } from './admin-access';
import { JoinScreen, arriveInSpace, clearPendingJoin, newJoinMutationId } from '../join';
import { useGateData } from './useGateData';
import { useSidePanelKinds } from './useSidePanelKinds';
import { useLaunchSheet } from './useLaunchSheet';
import { REFERENCE_KINDS } from '../domain/launch-selection';
import type { HomeGate } from './HomeScreen';
import { useLaunchPort } from './useLaunchPort';
import { setLaunchLanding } from './useLaunchHandoff';
import { useTheme } from '../theme/useTheme';
import { useStyleSync } from '../theme/useStyleSync';
import { useCustomKindsSync } from '../data/custom-kinds';
import { StylePicker } from '../theme/StylePicker';
import { StyleEditorHost } from '../theme/StyleEditorHost';
import { AccountMenu, AuthFlow, authTokenFor, noteServerOrigin, signOut, useAuthActions } from '../auth';
import { spaceSessionFor } from '../auth/space-sessions';
import { WorkspaceView } from './WorkspaceView';
import { EntityView } from './EntityView';
import { kindBySlug, slugOfKind } from '../domain';
import { GraphScreen } from '../graph';
import { AGENTS_TITLE, LazyAgentsScreen, workReads, type WorkDoors } from '../agents-board';
import { SYMPHONY_TITLE, LazySymphonyScreen } from '../symphony';
import { LazyObserveScreen, LazyObserveUnserved, ObserveNav, observeReads, pageOf, talkReads, type MenuRow, type ObserveAccess, type ObservePlace } from '../observability';
import { AddServerDialog, LOCAL_SERVER, type AddServerInput, type UiServer } from '../servers';
import { ChannelView } from './ChannelView';
import { channelFeedPortFromGateData } from './channel-feed-port';
import { SettingsShell, SpaceAdminPage, SETTINGS_SECTIONS, ownerRoleRef, settingsPortFromSeam } from '../settings-space';
import { settingsNavGroups, settingsNavKeyOfRoute, settingsNavTargetOfKey } from '../settings-space/nav';
import { FrameNav } from '../shell/FrameNav';
import { NodeAdminPage } from '../settings-node/NodeAdminPage';
import type { SettingsShellProps } from '../settings-space';
import { governancePortFromSeam } from '../settings-governance';
import { CustomKindsSettings } from './CustomKindsSettings';
import { FilesExplorerScreen, filesExplorerPortFromSeam } from '../files-explorer';
import { InboxView } from './InboxView';
import { StatusStrip } from '../status-strip';
import { AttentionProvider, AttentionTopSegment, AttentionUndoToast, NeedsYouPage, type NeedsYouDoors } from '../attention';
import { MessagesView } from './MessagesView';
import { nodeKeyOf } from '../data/launch-cache';
import {
  CredentialsSection,
  CredentialsSetupDialog,
  FilesystemAccessSection,
  NodeCredentialsSection,
  SpaceCredentialsSection,
  credentialSetupState,
  credentialsPortFromSeam,
  credentialsSharePortFromSeam,
  spaceCredentialsPortFromSeam,
  filesystemAccessPortFromSeam,
  serviceKeysPortFromSeam,
  readSetupDismissed,
  setupNudgeOf,
  shouldOfferSetup,
  mayOfferSetupOnBoot,
  writeSetupDismissed,
} from '../settings-credentials';
import { SpaceLinksSection, spaceLinksPortFromSeam } from '../settings-space-links';
import { BridgesSection } from '../bridges';
import { McpTokensSection } from '../settings-mcp-tokens';
import { SavedLoginsSection } from '../saved-logins';
import { OBSERVE_PLACE, readLastSpace, readLastTarget, WORK_PLACE, writeLastTarget } from './last-place';
import { desktopModes } from '../shell/desktop-modes';
import { AppFrame, useFrameSlots, type AppFrameProps } from '../shell/AppFrame';
import { isPinnedRailEnabled } from '../tab-workspace/view/navigatorFlag';
import { RAIL_BELL_ART } from '../tab-workspace/view/railArt';
import { FullViewScreen, hasFullView } from './entity-full/FullViewScreen';
import {
  NewSpaceProjectDialog,
  ProjectBranchesSection,
  type ProjectBranchesPort,
  type ProjectOnboardingPort,
} from '../projects';

/**
 * §5.1's ruled side-panel defaults: left=tasks, right=sessions. These are the
 * only kind names in the shell layer; §15.2 wants them in `domain/` beside the
 * registry (the D18 precedent for SHIPPED_DEFAULT_MENU) — flagged to
 * fe-coordinator for routing rather than moved across a lane boundary here.
 */
const DEFAULT_LEFT_KIND = 'task';
/**
 * SESSIONS STAY HERE (user report 2026-08-01, third pass).
 *
 * This briefly defaulted to `channel`, to fix channels being invisible on
 * arrival after they left the rail. That traded one missing collection for
 * another: the workspace has TWO docks and three collections that want to be
 * on screen, so pointing a dock at channels took sessions off the screen, and
 * the next report was "I don't see sessions". The dock is not the place to
 * solve channel visibility — reverted rather than left to rotate the problem.
 */
const DEFAULT_RIGHT_KIND = 'work_session';
/**
 * The green ● in the rail counts running PTYs, which is a SESSION fact and
 * nothing else. It used to be spelled `ref === DEFAULT_RIGHT_KIND`, which was
 * only ever true by coincidence — the moment the right dock defaulted to
 * another kind, that kind would have inherited a live count it has no meaning
 * for. Named for what it is instead.
 */
const LIVE_COUNT_KIND = 'work_session';

/** The three-panel workspace — the handoff destination entity opens use. */
const WORKSPACE_TARGET: MenuTarget = { type: 'view', ref: 'workspace' };

/* WHICH TOP BAR THIS DEVICE GETS (R21) — read ONCE, at module scope, and that
   is deliberate. Both bars mount at the top of the tree above the router, so
   swapping them under a live tree would remount every screen below; the flag is
   therefore a boot-time fact and `setTopBarVersion` reloads. Reading it here
   rather than in a hook also keeps it out of every render.

   `SpaceTabBarLegacy` is the bar as it stood at origin/main 4790333c, kept
   verbatim for one release so that "go back" returns the bar that was there
   rather than a reconstruction of it. See `shell/topbar-version.ts` for why the
   UI-2.0 switch is NOT this control. */
/* The pinned-rail layout (the default since 2026-10-18) owns the frame: a
   device's old `topbar=legacy` rollback no longer brings back the top bar
   under it — that is what left Craft and Observe on the old bar. */
const LEGACY_BAR = !isPinnedRailEnabled() && topBarVersion() === 'legacy';
const TopBar = LEGACY_BAR ? SpaceTabBarLegacy : SpaceTabBar;
/**
 * The PHONE's landing with no remembered place: its Home (`PhoneHome`). The
 * desktop Home dashboard is removed (navigator design, decision 2) — every
 * desktop arrival at `dashboard` lands in the workspace (Work) instead.
 */
const HOME_TARGET: MenuTarget = { type: 'view', ref: 'dashboard' };

/** Board v2's client-appended tab seat — not a menu group id (see shellTabs). */
const BOARD_V2_TAB_ID = 'board-v2';
/** Work's (the tabs view's) client-appended seat — same pattern as Board v2. */
const WORKSPACE_TABS_TAB_ID = 'workspace-tabs';

/**
 * THE DESKTOP MODES (D31, 2026-10-06; Settings joined as the fourth in round
 * 2, R2-D2): Home · Craft · Observe · Settings, in that order, and nothing
 * else in the selector. Keyed by GROUP id, not view ref: Work is the
 * client-added tabs seat, Craft is the `craft` group, Observe is the `graph`
 * group, Settings the `settings` group (the last two client-added when a menu
 * lacks them).
 * The labels are the modes' own, whatever the menu calls the groups. Glyphs:
 * Design Advisor R39 (existing art, 14px).
 */
const SETTINGS_GROUP_ID = 'settings';
/** Observe's seat in the stored menu. The graph is one page of the mode; the others are route-only (`/observe/…`). */
const OBSERVE_GROUP_ID = 'graph';
const VIEW_GROUP_ORDER: readonly string[] = [WORKSPACE_TABS_TAB_ID, 'craft', OBSERVE_GROUP_ID, SETTINGS_GROUP_ID];
const VIEW_GROUP_LABEL: Record<string, string> = {
  /*
   * WORK, named Work again (coordinator, 2026-10-16). The Craft redesign
   * renamed this mode to "Home" while a Home DASHBOARD still existed beside
   * it; with the dashboard removed (bccf73741) the mode selector was the only
   * thing still called Home, and it named a workspace, not a home.
   */
  [WORKSPACE_TABS_TAB_ID]: 'Work',
  craft: 'Craft',
  graph: 'Observe',
  [SETTINGS_GROUP_ID]: 'Settings',
};
const VIEW_GROUP_ART: Record<string, readonly string[]> = {
  [WORKSPACE_TABS_TAB_ID]: VIEW_ART.workspace,
  craft: VIEW_ART.craft,
  graph: VIEW_ART.graph,
  [SETTINGS_GROUP_ID]: VIEW_ART.settings,
};
/** The frame's top-band title for a screen no menu group claims (Inbox, Messages…). */
const FRAME_VIEW_TITLE: Partial<Record<string, string>> = {
  inbox: 'Inbox',
  messages: 'Messages',
  files: 'Files',
  git: 'Git',
  settings: 'Settings',
  help: 'Help',
  channels: 'Channels',
  feed: 'Feed',
};

/** Observe inside the app frame: its controls, counts and actions portal into the frame's hosts. */
function FramedGraphScreen(props: ComponentProps<typeof GraphScreen>) {
  const slots = useFrameSlots();
  return <GraphScreen {...props} hosts={slots.panel || slots.top || slots.strip ? slots : undefined} />;
}

/** A page of Observe inside the app frame: the frame's band names it. */
function FramedObserveScreen(props: ComponentProps<typeof LazyObserveScreen>) {
  return <LazyObserveScreen {...props} band={useFrameSlots().top} />;
}
/** The agents and the pull requests, named by the frame's band too. */
function FramedAgentsScreen(props: ComponentProps<typeof LazyAgentsScreen>) {
  return <LazyAgentsScreen {...props} band={useFrameSlots().top} />;
}

/** Needs you inside the app frame: its list stands in the frame's panel. */
function FramedNeedsYou(props: ComponentProps<typeof NeedsYouPage>) {
  const { panel, top } = useFrameSlots();
  return <NeedsYouPage {...props} panel={panel} band={top} />;
}

/** The shell body inside the app frame on the three-mode desktop; bare otherwise. */
function FramedBody({
  framed,
  spaceId,
  children,
  ...frame
}: Omit<AppFrameProps, 'spaceId'> & { framed: boolean; spaceId: string | null | undefined }) {
  if (!framed || !spaceId) return <>{children}</>;
  return (
    <AppFrame {...frame} spaceId={spaceId}>
      {children}
    </AppFrame>
  );
}

/**
 * Groups RETIRED from the desktop (D31): Home (`chats`), the old Work
 * (`work`) and the legacy Board (`board`). Hidden client-side, so no menu
 * migration: the contract's DEFAULT_MENU_GROUP_SPINE and migrations
 * 029/180/184/186 still seed them, and their removal is a later cleanup.
 */
const RETIRED_GROUP_IDS: readonly string[] = ['chats', 'work', 'board'];
/**
 * The pre-D31 selector, for the legacy desktop (`shell/desktop-modes.ts`),
 * minus Home: the Home dashboard is removed on every desktop, so its group
 * (`chats`) is hidden here too.
 */
const LEGACY_VIEW_GROUP_ORDER: readonly string[] = [WORKSPACE_TABS_TAB_ID, 'work', BOARD_V2_TAB_ID, 'graph'];
const LEGACY_VIEW_GROUP_ART: Record<string, readonly string[]> = {
  [WORKSPACE_TABS_TAB_ID]: VIEW_ART.workspace,
  work: VIEW_ART.workspace,
  [BOARD_V2_TAB_ID]: VIEW_ART.board,
  graph: VIEW_ART.graph,
};
function legacyViewTabs(groups: readonly { id: string; label: string }[]): { viewTabs: ShellTab[]; shellTabs: ShellTab[] } {
  const tabs: ShellTab[] = groups
    .filter((group) => group.id !== 'chats')
    .map((group) => ({ id: group.id, label: group.label }));
  const workIndex = tabs.findIndex((tab) => tab.id === 'work');
  tabs.splice(workIndex >= 0 ? workIndex + 1 : Math.min(1, tabs.length), 0, { id: BOARD_V2_TAB_ID, label: 'Board' });
  tabs.unshift({ id: WORKSPACE_TABS_TAB_ID, label: 'Workspace' });
  const viewTabs = LEGACY_VIEW_GROUP_ORDER.flatMap((id) => {
    const tab = tabs.find((t) => t.id === id);
    return tab ? [{ ...tab, glyph: <VectorIcon paths={LEGACY_VIEW_GROUP_ART[id]} size={13} /> }] : [];
  });
  return { viewTabs, shellTabs: tabs.filter((tab) => !LEGACY_VIEW_GROUP_ORDER.includes(tab.id)) };
}

/** A row of a menu group in Observe's list. Never the name of one of its pages. */
const rowKeyOf = (target: MenuTarget | null | undefined): string => `${target?.type}:${target?.ref}`;

/** Work, the desktop's default landing (D31). */
const WORK_VIEW: NavView = { view: 'tabs' };
/** Observe opens on the page that says what to look at first; on a phone, on its list of pages. */
const OBSERVE_VIEW: NavView = { view: 'observe', page: 'overview' };
const OBSERVE_LIST: NavView = { view: 'observe', page: null };
const TALK_VIEW: NavView = { view: 'observe', page: 'talk' };
const NEEDS_YOU: NavView = { view: 'needsYou' };
const AGENTS_VIEW: NavView = { view: 'agents', page: 'list' };


/**
 * Put each palette row's keyboard shortcut on it, read from the contract —
 * never a second copy of a key. A row with no advertised binding shows none.
 */
function withShortcutHints(platform: Platform, views: PaletteView[]): PaletteView[] {
  return views.map((view) => {
    const [scope, ref] = view.id.split(':', 2) as [string, string];
    const slug = scope === 'kind' ? slugOfKind(ref) : null;
    const hint =
      scope === 'new'
        ? ref === 'tab'
          ? hintFor('work.newTab', undefined, platform)
          : hintFor('work.create', ref, platform)
        : scope === 'workspace'
          ? hintFor('workspace.switcher', undefined, platform)
        : scope === 'help'
          ? hintFor('help.open', undefined, platform)
          : scope === 'view' && ref === 'craft'
            ? hintFor('work.craft.toggle', undefined, platform)
            : scope === 'view'
              ? hintFor('nav.view', ref, platform)
              : slug
                ? hintFor('nav.kind', slug, platform)
                : null;
    return hint ? { ...view, hint } : view;
  });
}

/** Stands in for the workspace list before a space and viewer are known. */
const NO_WORKSPACE_LIST = createWorkspaceListStore();

/** Work keyboard commands that take you TO Work when pressed elsewhere. */
const WORK_FROM_ANYWHERE: ReadonlySet<string> = new Set([
  'work.create',
  'work.newTab',
  'list.create',
  'work.browser.focus',
  /* All kinds is a door to a kind's LIST, so it makes sense from anywhere for
     the same reason `l t` does: it lands on Work and opens there. */
  'work.nav.kinds',
]);

/**
 * `Ctrl+]` from outside a terminal: back into the terminal on screen. xterm
 * focuses through its hidden textarea; the first VISIBLE one is the terminal
 * the viewer is looking at (pooled, hidden terminals have no layout box).
 */
function focusVisibleTerminal(): boolean {
  const areas = document.querySelectorAll<HTMLTextAreaElement>('.xterm .xterm-helper-textarea');
  for (const area of areas) {
    const term = area.closest<HTMLElement>('.xterm');
    if (term && term.offsetParent !== null && term.getClientRects().length > 0) {
      area.focus();
      return true;
    }
  }
  return false;
}
/** Remembered view refs that are retired on the desktop and restore as Work. */
const RETIRED_VIEW_REFS: ReadonlySet<string> = new Set(['dashboard', 'workspace', 'board']);

/*
 * THE VIEW-REF CLASSIFICATION NOW LIVES IN `view-ref-screens.ts`.
 *
 * Moved by the shell contract (DEF-012). It is not this module's private fact:
 * the phone's refusal card must derive its copy from the SAME table this switch
 * derives its branches from, or the two disagree — which is exactly what
 * happened on `feed`, where the card claimed the link "still works on a
 * desktop" about a ref this table classifies `unbuilt`. `MobileShell` cannot
 * import it from here (this module imports `MobileShell`), so the shared fact
 * got a home both renderings can reach. The table, its docblock and its
 * `satisfies Record<MenuViewRef, …>` guard are unchanged — only their address.
 */

/**
 * A target that reached the end of the render switch unmatched.
 *
 * LOUD IN DEV, HONEST IN PRODUCTION — the two halves of not lying about it.
 * `console.error` fires once per mount (an effect, not a render) so a test can
 * assert the shout and a developer cannot miss it; the card is what a user
 * sees, and it names the target rather than drawing a screen that was never
 * asked for.
 */
/**
 * Do these two routes name THE SAME PLACE?
 *
 * Deliberately not a deep equality. The screen→URL sync compares what it would
 * write against what the address already says, and the two are built by
 * different code paths (`parse` vs `routeViewOf`), so the fields they can
 * legitimately disagree about are exactly the ones that must NOT trigger a
 * write: `q`, which only a pasted URL ever carries, and `mode`, which
 * `routeViewOf` echoes back from the target it was handed. Comparing those too
 * would make the loop rewrite the address on arrival — dropping a viewer's
 * filter and re-asserting a collection mode nothing asked it to assert, which
 * is the ruling R22 must stay free to change.
 */
function sameDestination(a: NavView, b: NavView): boolean {
  if (a.view !== b.view) return false;
  if (a.view === 'entity' && b.view === 'entity') return a.entityId === b.entityId;
  if (a.view === 'kind' && b.view === 'kind') return a.slug === b.slug;
  return true;
}

function UnroutedTargetCard({ target }: { target: MenuTarget | null }) {
  const described = target === null ? 'null' : JSON.stringify(target);
  useEffect(() => {
    console.error(
      `GateApp: no screen for target ${described}. The render switch fell through. ` +
        'This is a routing defect — the workspace is NOT being drawn for it.',
    );
  }, [described]);
  return (
    <div className="ev-root" data-testid="unrouted-target">
      <p className="evt-empty" style={{ margin: 24 }}>
        {`This build has no screen for where you asked to go (${described}). That is a bug, not an empty screen — nothing is hidden behind this card. Pick a destination from the rail to carry on.`}
      </p>
    </div>
  );
}

export interface GateAppProps {
  activeServer?: UiServer;
  servers?: readonly UiServer[];
  onSelectServer?(id: string): void;
  onAddServer?(input: AddServerInput): Promise<unknown>;
  /** Test injection port, forwarded to `useGateData` — see `GateOptions.seam`. */
  seam?: Seam;
  /**
   * Where the router reads and writes the address, defaulting to the real one.
   *
   * A port rather than a flag, so a test drives the SAME mount the browser gets
   * — `createMemoryTarget` is a full history stack with back/forward, which is
   * the only way to assert the history discipline at all. There is deliberately
   * no way to switch the router OFF: an app that is addressable only sometimes
   * is an app whose links work only sometimes.
   */
  routerTarget?: RouterTarget;
  /**
   * A join code this boot arrived with, already parked by `App`.
   *
   * It lands HERE, below the auth gate, because redeeming needs both an
   * identity (which the gate has now ensured) and a seam (which `useGateData`
   * constructs and App.tsx deliberately keeps at this level so a second one
   * cannot open a duplicate connection). This is the only layer where both are
   * true.
   *
   * It is also where the need is sharpest: an account that just accepted its
   * first invite has NO spaces, and boot's honest answer for that is "this
   * node has no spaces" — a dead end for the one person holding the thing that
   * fixes it.
   */
  pendingJoin?: string | null;
}

/**
 * WHETHER THIS BOOT ARRIVED WITH AN ADDRESSABLE ROUTE — the R3 precedence fact,
 * written down as a fact.
 *
 * `pending` only until the router has read the address once, which happens in a
 * layout effect on the first commit.
 */
type BootRoute = 'pending' | 'addressable' | 'none';

/**
 * A TARGET'S SCREEN KEY — one derivation, exported, for every site that needs it.
 *
 * `kind` screens have hosted a stack since the router mounted. VIEW screens could
 * not, and that was a WIRING GAP rather than a decision: `screenKeyOf.view`
 * already existed and `CraftScreen` already used it — for surviving unmount, in
 * memory, with the open entity never reaching the URL. The key existed, the
 * screen existed, and only the route<->stack loop skipped it.
 *
 * A PURE MODULE FUNCTION RATHER THAN A `useCallback` INSIDE THE COMPONENT, and
 * that is the whole reason it is here: it has no dependencies, so a hook bought
 * nothing, and a second module needing the same derivation would otherwise have
 * to write its own. Two spellings of "which key does this target use" is the
 * failure this file family keeps finding in other guises — one fact, two
 * implementations, drifting silently. Lane B flagged that its own
 * `openEntityOnPhone` will be the fourth site; this is the answer to that.
 *
 * `entity` targets deliberately get NO key. An entity target IS the leaf; what it
 * would stack has not been ruled, and inventing an answer in a shared helper is
 * how a design decision gets made by accident.
 */
export function screenKeyOfTarget(target: MenuTarget | null): ScreenKey | null {
  if (!target) return null;
  if (target.type === 'kind') return screenKeyOf.kind(target.ref);
  if (target.type === 'view') return screenKeyOf.view(target.ref);
  return null;
}

const PERSONAL_SETTINGS_SECTIONS = SETTINGS_SECTIONS
  .filter(({ id }) => id !== 'node-credentials' && id !== 'filesystem-access')
  .map(({ id }) => id);

function SettingsPage({ admin, identity, ...props }: SettingsShellProps & { admin: boolean; identity: IdentityView | null }) {
  return admin
    ? <SpaceAdminPage {...props} identity={identity} />
    : <SettingsShell {...props} sectionIds={PERSONAL_SETTINGS_SECTIONS} />;
}

export function GateApp(props: GateAppProps = {}) {
  // null when this GateApp is not inside an <AuthGate> — the shell tests, and
  // any host that has not mounted the gate.
  const authActions = useAuthActions();
  const authAccount = authActions?.account ?? null;
  // Revoking this browser's own session from Settings → Sessions signs out.
  // The gate's sign-out when there is a gate; the standalone one otherwise.
  const signOutHere = authActions?.signOut ?? signOut;

  // Boot hydrates the RULED defaults; the viewer's persisted choice is applied
  // after, because the persistence is scoped per (viewer, space) and the space
  // id only exists once the seam has answered. Passing a placeholder id here
  // would silently disable persistence altogether — the storage key would never
  // match the one the next session reads.
  const activeServer = props.activeServer ?? LOCAL_SERVER;

  /** The join code this boot arrived with, dismissable. See `GateAppProps`. */
  const [joinCode, setJoinCode] = useState<string | null>(props.pendingJoin ?? null);

  const data = useGateData({
    leftKind: DEFAULT_LEFT_KIND,
    rightKind: DEFAULT_RIGHT_KIND,
    serverBaseUrl: activeServer.routeBaseUrl,
    // The gate's per-server pass rides on every seam request. Read per call,
    // so sign-in/out takes effect without rebuilding the seam; App keys this
    // component on the server id, so a server switch remounts with the right
    // store entry anyway.
    getAuthToken: () => authTokenFor(activeServer.id),
    // W3: on an enforcing server, a space switch mints a pinned session and
    // the transport presents it; elsewhere the pass above is all there is.
    spaceSession: spaceSessionFor(activeServer.id),
    cursorScope: `${activeServer.id}:${authAccount?.accountId ?? 'anonymous'}`,
    ...(props.seam ? { seam: props.seam } : {}),
  });
  /* Forms waiting on sessions (decision 11): one store per space, read by
     every session tile's chip and the session panel's banner. */
  const pendingFormsStore = usePendingFormsStoreFor(data.seam, data.spaceId);
  /* Attention v2 (chapter 5): ONE attention store per shell, above both the
     desktop and the phone trees, so every chip, count and list reads the same
     rows and a Resolve anywhere settles everywhere. */
  const mcpPort = useMemo(() => data.spaceId ? data.seam.mcp?.(data.spaceId) ?? null : null, [data.seam, data.spaceId]);
  const launchOptions = useLaunchOptionsPort(data.seam, data.spaceId ?? '', data.launch.profiles);
  const withPendingForms = (node: ReactNode) => (
    <PendingFormsProvider store={pendingFormsStore}>
      <AttentionProvider seam={data.seam} spaceId={data.spaceId} viewerId={data.viewerActor?.id ?? null}>
        <EntitySeenProvider scope={`${data.spaceId}:${data.viewerActor?.id ?? ''}`}
          commands={data.seam.commands} refreshCounts={data.refreshCounts}>
          {/* Content freshness, above BOTH the desktop and the phone trees for
              the same reason the stores above it are: every panel that mounts
              on an id — in a stack, an aux column, the canvas or a phone
              sheet — re-reads that id's content when someone else edits it,
              and none of them has to know how. */}
          <DetailFreshnessProvider
            staleDetails={data.staleDetails}
            freshenDetail={data.freshenDetail}
          >
            <McpProvider key={data.spaceId} port={mcpPort}>
              <LaunchOptionsProvider port={launchOptions}>{node}</LaunchOptionsProvider>
            </McpProvider>
          </DetailFreshnessProvider>
        </EntitySeenProvider>
      </AttentionProvider>
    </PendingFormsProvider>
  );
  const kinds = useSidePanelKinds({
    viewerId: 'viewer',
    spaceId: data.spaceId,
    defaultLeft: DEFAULT_LEFT_KIND,
    defaultRight: DEFAULT_RIGHT_KIND,
  });

  // A kind chosen after boot (or restored from storage) may never have been
  // queried — hydrate it on demand rather than rendering an empty panel that
  // looks like "this kind has no rows".
  // Not before the space is ready: opening it starts from a clean slate, so a
  // read sent earlier is dropped and boot sends it again (01a2af25).
  useEffect(() => {
    if (!data.ready) return;
    data.ensureKind(kinds.leftKind);
    data.ensureKind(kinds.rightKind);
  }, [data.ready, data.ensureKind, kinds.leftKind, kinds.rightKind]);

  // A pass minted from the in-workspace sign-in must be keyed by this server's
  // ORIGIN, not the `name:<id>` fallback. Normally the registry caches the
  // origin while listing connections, but that read can itself be the thing
  // that failed — so the mapping is written here, from the server row in hand,
  // before the frame can mint anything.
  useEffect(() => {
    if (data.authRequired && activeServer.id !== LOCAL_SERVER.id) {
      noteServerOrigin(activeServer.id, activeServer.baseUrl);
    }
  }, [data.authRequired, activeServer.id, activeServer.baseUrl]);
  const notices = useNotices();

  // The terminal lives many levels down and fires notices from xterm event
  // handlers, so it reaches the queue through a registered sink rather than a
  // prop drilled through everything in between (terminal/notifications.ts).
  useEffect(() => registerNoticeSink(notices.push), [notices.push]);

  // Theme: PERSISTED, with a prefers-color-scheme default (LLD §11). It was an
  // unpersisted useState seeded to light, so every reload discarded the
  // viewer's choice. The control's home is still the account menu (D1).
  const { theme, setTheme, toggle: toggleTheme } = useTheme();
  /* Styles (spec v8 §1.6, §3.6): the viewer's prefs, the space default and the
     live style events. One owner for both shells, like the theme above. */
  useStyleSync(data.seam, data.spaceId || null, data.viewerActor?.id ?? null);
  /* The space's `c:*` kinds join the registry, so the Home and Work rails,
     the kind switchers and the drawer list them (registerCustomKinds). */
  useCustomKindsSync(data.seam, data.spaceId);
  /**
   * THE MENU RAIL STARTS COLLAPSED, and remembers what the viewer did next.
   *
   * The solver reads this as `menuCollapsedByUser` and never re-expands a rail
   * the viewer collapsed (geometry.ts §5.1 step 1) — so the default has to be a
   * PREFERENCE rather than a solved state, which is why it lives here and not
   * in the geometry module.
   *
   * Revision 11 flipped this to EXPANDED with an argument that only held while
   * COLLAPSED MEANT ICON-ONLY: a rail of unlabelled 48px glyphs is a rail you
   * have to learn, so paying 117px for legible navigation was the better deal.
   * The collapsed rail now keeps every word under its mark at 72px (owner
   * ruling, 2026-08-16), which settles that trade the other way — the whole map
   * is still readable on first paint and the screen keeps 93px.
   *
   * The viewer's persisted choice still wins; this is only where a fresh
   * profile starts.
   */
  const [menuCollapsed, setMenuCollapsed] = usePanelFlag('menu-rail-collapsed', true);
  const [addServerOpen, setAddServerOpen] = useState(false);
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  /* `null` = the credential status has not been read yet, so the flow has not
     decided anything. It is deliberately three-valued: `false` is "read, and
     this member is finished", and only that closes the question. */
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  /* Read once, from the address this tab was opened on: a link to one item, or
     a touch screen, never gets the setup flow put over it (mayOfferSetupOnBoot). */
  const [setupMayInterrupt] = useState(() => typeof window === 'undefined'
    || mayOfferSetupOnBoot(window.location, window.matchMedia?.('(pointer: coarse)').matches === true));
  /* The account-menu row's sentence. Null = nothing to say (finished, or
     never read). It is refreshed when the flow closes so a member who has
     just connected everything does not keep being told they have not. */
  const [setupNudge, setSetupNudge] = useState<string | null>(null);
  const [promptsOpen, setPromptsOpen] = useState(false);
  /**
   * WHICH SCREEN IS SHOWING — now DERIVED from `navStore`, not held here.
   *
   * IT USED TO BE A `useState` IN THIS COMPONENT, and that is the single fact
   * that made the app unaddressable. The route codec, `attachRouter` and the
   * whole `NavView` grammar have existed and been tested for a long time, but
   * `navStore.view` had no readers and `navStore.navigate` had no callers: the
   * store mirrored a field nothing rendered from. Mounting the router against
   * that would have faithfully written a URL describing state no screen
   * consults — the address bar would change while the page did not.
   *
   * So the store is now the single source of truth and this is a projection of
   * it. `landingOfRoute` is total over `NavView`, so every route resolves to a
   * screen; `null` means the route named something unresolvable, which the
   * fallthrough card reports rather than silently drawing the workspace.
   *
   * `last-place` still works and is unchanged in spirit — but it is now a
   * FALLBACK consulted when nothing more authoritative said where to go, not
   * the authority itself. That distinction is what lets a shared link win.
   */
  const { shell } = useShellKind();
  /* D31: the three desktop modes, unless this device rolled back to the
     legacy desktop (`shell/desktop-modes.ts`). Never on the phone (D16). */
  const [modes] = useState(desktopModes);
  /* Under the pinned-rail layout the three modes are the rail's own icons, so
     a stale `desktop-modes=legacy` rollback is ignored there too. */
  const threeModes = shell !== 'mobile' && (isPinnedRailEnabled() || modes === 'three');
  /* THE LAUNCH HAND-OFF LANDS IN WORK (task 01a182d2), which only the
     three-mode desktop has; elsewhere a popup keeps its in-card state. Read at
     press time, so an effect is early enough. */
  useEffect(() => {
    setLaunchLanding(threeModes ? 'work' : null);
    return () => setLaunchLanding(null);
  }, [threeModes]);
  const threeModesRef = useRef(threeModes);
  threeModesRef.current = threeModes;
  const navView = useNavStore((s) => s.view);

  /**
   * A remembered target that has NO ROUTE, kept so the switch can say so.
   *
   * THE REGRESSION THIS EXISTS TO PREVENT, which was caught by
   * `render-switch-honesty.test.tsx` rather than by inspection. Deriving the
   * screen from `navStore` means a target must become a `NavView` to be
   * rendered at all — so the obvious restore path, `routeViewOf(remembered) ??
   * {view:'workspace'}`, SILENTLY SWALLOWS a target it cannot map and draws the
   * workspace. That is exactly the silent-wrong-screen failure Phase 0.5
   * removed, reintroduced one layer further back.
   *
   * `last-place` validates the SHAPE of what it reads but never the ref, so a
   * corrupt or stale record is a real source of these. It is held apart from
   * the store deliberately: `NavView` has no member for "unrecognised", and
   * inventing one would put an unroutable thing into the URL.
   */
  const [unroutableTarget, setUnroutableTarget] = useState<MenuTarget | null>(null);

  /**
   * DEF-002 — A BARE `e/{id}` DEEP LINK RESOLVES, INSTEAD OF OPENING NOTHING.
   *
   * ── THE DEFECT ────────────────────────────────────────────────────────────
   *
   * `#/s/{space}/e/{id}` — the form a person pastes into a message — landed on
   * "This link doesn't name a screen this build has" while the IDENTICAL id
   * with `?origin=tasks` rendered a full detail surface. The id was never the
   * problem; the bare form was simply not resolved. A phone is where links are
   * RECEIVED, which is why this is filed against the phone even though the
   * parse it fails in is shared.
   *
   * ── WHY IT LIVES HERE AND NOT IN `landingOfRoute` ────────────────────────
   *
   * `landingOfRoute` is right to return null: resolving the no-origin form
   * needs the entity's KIND, and the kind is a READ. Its own comment says so,
   * and a pure function cannot do a read. So the resolution belongs to the
   * first caller that can — this one.
   *
   * ── THE RULE IT APPLIES IS ALREADY THIS CODEBASE'S ───────────────────────
   *
   * §2.2's canonical-reload rule, which `EntityFullView.companionOf` already
   * implements for LEAVING an entity: with no origin, the companion screen is
   * resolved from the entity's kind. This is that same rule applied on ARRIVAL,
   * producing exactly what `?origin=` would have produced — the kind's
   * collection, with the entity seeded onto it. The two directions now agree
   * rather than one of them being a dead end.
   *
   * ── IT IS DELIBERATELY NOT PHONE-ONLY, AND THAT WAS RULED ────────────────
   *
   * Resolving this for the phone alone would fork route→screen between the two
   * shells, which is the one thing `mobile/no-router-fork.test.ts` exists to
   * prevent: two shells that disagree about where a link lands are two
   * products. So the desktop gets it too. Its `e/{id}` arm (ruling M1, the
   * "full view isn't built yet" card further down) stays exactly where the rule
   * genuinely yields nothing — `slugOfKind` returns null for the `special` and
   * `anchored` strategies (`voice_channel`, `message`), which have no `k/` view
   * BY DESIGN and so have nowhere to collapse to. That card's own copy says
   * "Open the entity from its collection in the meantime", which is precisely
   * what this now does without asking.
   *
   * NULL WHILE THE READ IS IN FLIGHT, and that is correct rather than a gap:
   * an unresolved link renders the honest card for the moment it is unresolved,
   * and re-renders into the screen when the kind lands. Guessing a screen
   * before knowing the kind is the misroute this whole chain was repaired for.
   */
  const landing = useMemo<Landing | null>(() => {
    /* `?full=1` is the Z4 full view (PR 1004), not the kind screen: it has its
       own arm below, so no landing resolves for it here. */
    if (navView.view === 'entity' && navView.full) return null;
    const direct = landingOfRoute(navView);
    if (direct) return direct;
    if (navView.view !== 'entity' || navView.origin) return null;
    const kind = data.detailOf(navView.entityId)?.kind ?? null;
    if (!kind) return null;
    /* The kind must have a `k/` view to collapse to. `slugOfKind` answering
       null is a FACT ABOUT THE KIND, not a broken link — see `companionOf`. */
    if (!slugOfKind(kind)) {
      /* THE PHONE'S GENERIC ENTITY PAGE (CONTRACT §5 ruling 7): a kind with no
         list still has a page on the phone, so its bare link lands on it
         rather than on a refusal. The desktop keeps its answer. */
      return shell === 'mobile' ? { target: { type: 'entity', ref: navView.entityId, kind }, openEntity: null } : null;
    }
    return { target: { type: 'kind', ref: kind }, openEntity: navView.entityId };
  }, [navView, data, shell]);

  /*
   * ASK FOR THE KIND, ONCE, when the address named an entity and nothing in
   * the cache knows what it is. Without this the resolution above would wait
   * forever on a read nobody started: a cold arrival from a pasted link is by
   * definition the case where the entity is in no list page yet.
   *
   * `pull` early-returns on an entity it already holds, so this is idempotent
   * and the dependency list can stay honest about what wakes it.
   */
  useEffect(() => {
    if (navView.view !== 'entity' || (navView.origin && !navView.full)) return;
    if (data.detailOf(navView.entityId)) return;
    data.pull(navView.entityId);
  }, [navView, data]);

  const activeTarget = useMemo<MenuTarget | null>(
    () => unroutableTarget ?? landing?.target ?? null,
    [unroutableTarget, landing],
  );

  /**
   * EVERY user navigation goes through here, so there is no second write path
   * that can forget to remember the place.
   *
   * A target with no route (`routeViewOf` returns null) is a misroute at the
   * source and is refused rather than navigated to — see `nav-targets.ts`. It
   * is not silently swallowed: refusing here is what keeps the store's view and
   * the rendered screen from diverging.
   */
  const nodeKey = nodeKeyOf(activeServer.routeBaseUrl);
  /** CONTRACT §5 ruling 6: on the phone a link to the entry directly below acts as Back. True when it did. */
  const backTo = useCallback((view: NavView): boolean => {
    if (!isDirectlyBelow(view) || !routerRef.current?.back) return false;
    routerRef.current.back();
    return true;
  }, []);
  const navigateTo = useCallback((target: MenuTarget, opts?: NavigateOptions) => {
    const open = opts?.open ?? null;
    /* `open` names the entity to show ON the target, as ONE address: a kind
       target with `open` is `e/{id}?origin={slug}`, so opening an entity is a
       single history entry rather than the list's address followed by the
       entity's. An `entity` target for a kind with no list goes to its bare
       `e/{id}`, the phone's generic page. */
    const view =
      routeViewOf(target, open) ??
      (open && target.type === 'entity' ? ({ view: 'entity', entityId: open, origin: null } as const) : null);
    if (!view) {
      console.error('[nav] refusing a target with no route', target);
      return;
    }
    setUnroutableTarget(null);
    /* Asked only for an `open` (the phone's push); nothing else changes. */
    if (open && backTo(view)) return;
    navStore.getState().navigate(view);
    if (data.spaceId) writeLastTarget(nodeKey, data.spaceId, target);
  }, [nodeKey, data.spaceId, backTo]);

  /**
   * BACK — `history.back()` through the transport, for the phone's ‹ when the
   * entry below is one this tab wrote (CONTRACT §5 ruling 1). The inbound read
   * then reconciles the screen stacks, exactly as the system Back does.
   */
  const goBack = useCallback(() => {
    routerRef.current?.back?.();
  }, []);

  /**
   * REPLACE — the phone's Up when there is nothing of ours below (a cold link:
   * ruling 4, or the drawer's Chat floor: ruling 3). The page is swapped for
   * its parent with no new entry, so the system Back still leaves honestly.
   */
  const replaceTo = useCallback((target: MenuTarget) => {
    const view = routeViewOf(target);
    if (!view) {
      console.error('[nav] refusing a replace target with no route', target);
      return;
    }
    setUnroutableTarget(null);
    coldEntry.current = false;
    if (target.type === 'kind') screenStackStore.getState().clear(screenKeyOf.kind(target.ref));
    if (data.spaceId) writeLastTarget(nodeKey, data.spaceId, target);
    navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
  }, [nodeKey, data.spaceId]);

  /**
   * STEP UP — a navigation that knows it is LEAVING somewhere, and honours R15.
   *
   * `navigateTo` always PUSHES, which is right for going somewhere and wrong for
   * coming back out. The phone header's chevron means UP, and R15 says the first
   * step up from a COLD ARRIVAL must be a REPLACE: land on a pasted link and
   * history depth is 1, so if up pushed, the phone's own back gesture would
   * return you to the thing you just left and trap you in a two-item loop with
   * no exit — on the exact entry path a shared link creates.
   *
   * That concession already existed, but only inside the kind-screen step-up
   * effect below, which never runs for an ENTITY target. So the chevron this
   * enables (see `MobileShell`, the entity arm) would have re-created the very
   * trap R15 was written to prevent. Exposed as a verb rather than duplicated in
   * the shell, because history belongs to this module: the shell forks and the
   * router does not.
   *
   * Spent ONCE, like the other consumer — after the first step up the viewer has
   * a real history and every later navigation is an ordinary push.
   */
  const stepUpTo = useCallback((target: MenuTarget) => {
    const view = routeViewOf(target);
    if (!view) {
      console.error('[nav] refusing a step-up target with no route', target);
      return;
    }
    setUnroutableTarget(null);
    if (data.spaceId) writeLastTarget(nodeKey, data.spaceId, target);
    if (coldEntry.current) {
      coldEntry.current = false;
      navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
      return;
    }
    navStore.getState().navigate(view);
  }, [nodeKey, data.spaceId]);

  /**
   * Navigate to a destination expressed as a ROUTE rather than as a screen.
   *
   * Everything a viewer can click already holds a `MenuTarget`, but the
   * keyboard holds route strings, so it needs the other direction. It still
   * ends up in `navigateTo` — one user-navigation path, one place that
   * remembers your place, one `push` entry — and it inherits that function's
   * refusal for free. `null` in means the ref named nothing, which is REPORTED,
   * never defaulted: a chord that quietly went Home instead of to the screen it
   * promised would be the same silent-wrong-screen failure this lane exists to
   * remove.
   */
  const navigateToRouteView = useCallback((view: NavView | null, ref: string) => {
    const target = view ? landingOfRoute(view)?.target : null;
    if (!target) {
      console.error('[nav] no destination for keyboard ref', ref);
      return;
    }
    navigateTo(target);
  }, [navigateTo]);

  /**
   * THE ROUTER, MOUNTED. This is the line the whole lane exists for.
   *
   * `attachRouter` has been built and tested for a long time and had never had
   * a non-test caller, so the app had no URL state at all: no shareable link,
   * no reload-to-where-you-were, no back button. Everything below is wiring; it
   * writes no routing logic of its own.
   *
   * BELOW THE AUTH GATE, STRUCTURALLY. `App.tsx` renders
   * `<AuthGate><ConnectedGateApp/></AuthGate>` and `AuthGate` does not render
   * children at all while signed out, so this effect cannot run for a viewer
   * who is not in. That is what makes "login → page" need no capture-and-replay
   * mechanism: the address bar is never touched, so the destination is still
   * sitting there after sign-in. Mounted ABOVE the gate, the store→URL loop
   * would rewrite a signed-out recipient's deep link before they could sign in
   * — see `signed-out-hash.test.tsx`, which is the law, not a preference.
   *
   * PER ACTIVE SERVER, for free: `App.tsx` keys `GateApp` by `activeServer.id`,
   * so a server switch remounts this component and therefore this effect.
   *
   * A LAYOUT EFFECT, and that is the R3 precedence guarantee rather than a
   * performance choice. React runs every layout effect before any passive
   * effect of the same commit, so the address is read and hydrated before ANY
   * other effect in this tree observes the store. The alternative — a passive
   * effect declared above the restore effect — would work today and would be an
   * ORDERING ACCIDENT, which is the class of bug this lane exists to remove.
   */
  const [bootRoute, setBootRoute] = useState<BootRoute>('pending');
  /** R15's fact — see the step-up sync below, which is the only reader. */
  const coldEntry = useRef(false);
  /* The notice sink, read through a ref so remounting the router is not coupled
     to the identity of a callback that changes on every render. */
  const noticeSink = useRef(notices.push);
  noticeSink.current = notices.push;
  /* Same reason: the nav port's promote asks the entity's kind (PR 1004)
     without re-memoising the port on every data change. */
  const detailOfRef = useRef(data.detailOf);
  detailOfRef.current = data.detailOf;
  const routerTarget = props.routerTarget;
  /** The live transport, for the one caller that must write the address from
      outside the sync loop — see `resetAddress`. */
  const routerRef = useRef<RouterTarget | null>(null);
  useLayoutEffect(() => {
    const target = routerTarget ?? createBrowserTarget();
    routerRef.current = target;
    /* Latched from `onSpacePicker`, which `attachRouter` fires synchronously
       during its own initial read when the hash carries no addressable space.
       So this is settled by the time `attachRouter` returns. */
    let addressable = true;
    const detach = attachRouter(target, {
      lastActiveSpaceId: readLastSpace(nodeKey) as SpaceId | null,
      onNotice: (notice) => {
        noticeSink.current({
          id: `route:${notice.kind}`,
          tone: notice.kind === 'dropped' ? 'warn' : 'info',
          title: notice.kind === 'dropped' ? 'Part of that link was dropped' : 'Not built yet',
          body: notice.text,
          ttlMs: NOTICE_TTL_MS,
        });
      },
      /* "THE HASH CARRIED NO ADDRESSABLE SPACE." There is no separate space
         picker screen in this shell — `SpaceTabBar` is always mounted above the
         centre and IS the picker. So the honest response is not to render
         something; it is to record that this boot has no route, which is
         exactly what lets last-place apply below. */
      onSpacePicker: () => {
        addressable = false;
      },
      homeIsTabs: () => threeModesRef.current,
    });
    setBootRoute(addressable ? 'addressable' : 'none');
    /* R15's fact, read at the only moment it is true. A depth of 1 means this
       entry IS the whole history — the viewer got here by pasting, not by
       walking — so the first step up must replace rather than push. A target
       that cannot report depth is treated as a walk, which is the safe side:
       an unnecessary push costs one back press, a wrong replace loses an entry
       nobody can get back. */
    coldEntry.current = addressable && (target.historyDepth?.() ?? 2) <= 1;
    return () => {
      routerRef.current = null;
      detach();
    };
  }, [nodeKey, routerTarget]);

  /**
   * THE ADDRESS OF A SPACE ON THE SERVER YOU JUST LEFT ADDRESSES NOTHING HERE.
   *
   * A REAL BUG THE MOUNT INTRODUCES, found while working T9's lifecycle
   * clause rather than by a test. Switching Server re-keys `GateApp`, so the
   * router detaches and a fresh one mounts and READS THE ADDRESS — which still
   * names a Space on the Server just left. That hash is addressable, so R3
   * honours it, the boot refuses to restore last-place, and the reconciliation
   * then tells the viewer "that link points at another Space" about a link
   * nobody clicked. Correct machinery, nonsense sentence.
   *
   * Space ids are not portable across Servers (`servers/server-key.ts`: named
   * Servers are same-origin relay routes, so the same hash resolves against
   * whichever Server is active). So the honest reset is to the unaddressable
   * form: this boot carried no route, and last-place applies on the new node.
   *
   * Written LAST in the switch handler so it is the final address write —
   * `leaveSpaceContext` above it schedules a debounced replace, and the
   * remount's detach cancels that timer before it can fire.
   *
   * ONLY the Server switch. Changing Space WITHIN a node keeps the address
   * meaningful and `setSpace` rewrites it correctly.
   */
  const resetAddress = useCallback(() => {
    routerRef.current?.setHash(UNADDRESSED_HASH, { replace: true });
  }, []);

  /**
   * SEED THE SCREEN STACK FROM THE ADDRESS — the landing algorithm's second
   * half, and the part that makes `e/{id}?origin=tasks` mean what §2.2 says it
   * means: "the Tasks screen, with THAT entity open".
   *
   * `landingOfRoute` returns both halves because a route names two things at
   * once; the target drives the render switch above and `openEntity` belongs to
   * `screenStackStore`, which has no `MenuTarget` representation at all.
   *
   * HYDRATING THIS STORE FROM THE ADDRESS BAR IS NOT A VIOLATION OF ITS
   * "IN-MEMORY ONLY" RULING. That ruling forbids PERSISTING the stacks — a
   * reload must not resurrect a selection out of storage — and the store's
   * header comment says so while also naming this exact route grammar as the
   * thing that would encode it properly. The address bar is not storage; it is
   * the request, and reading the request is what hydration is.
   *
   * Keyed on the view rather than done once at mount, so back/forward and a
   * pasted hash re-seed by the same path as the boot did.
   *
   * NOT THE LAST WORD ON WHAT `e/{id}` DRAWS. Ruling M1 (2026-08-14) says that
   * route means the Z4 entity FULL VIEW, and no such host exists in this tree
   * yet; `landingOfRoute`'s kind-screen-plus-seed is the shape that could be
   * built today, not the shape the frozen spec asks for. Seeding the stack is
   * right either way — an entity the address names has to be open somewhere —
   * so nothing here asserts that the kind screen is the final destination.
   *
   * IT ALSO CARRIES THE SPACE RESET, and the order inside one effect is the
   * point: a route naming a DIFFERENT space is a context switch, and the reset
   * has to happen before the seed or it would wipe the entity it just seeded.
   * Two effects would have made that an ordering accident.
   */
  const navSpaceId = useNavStore((s) => s.spaceId);
  const routedSpace = useRef<string | null>(null);
  useEffect(() => {
    /* A URL-DRIVEN SPACE CHANGE IS THE FOURTH ENTRY POINT INTO THIS RESET.
       Entity ids are space-scoped and both stores are module-level, so pasting
       a hash that names another space would otherwise restore screens holding
       entities from the space you just left — the exact failure the three
       hand-written copies of this reset were collapsed to prevent.

       ONLY the screen stacks, deliberately, and this is where the router path
       and `leaveSpaceContext` legitimately differ. `hydrate` has ALREADY
       replaced navStore's panels with the ones the route named, so clearing
       them here would delete the `?p=`/`?pin=` the link asked for — it would
       reset away the very thing being navigated to. The invariant both paths
       share is "no state from the old space survives"; navStore satisfies it by
       replacement here and by clearing there. */
    if (navSpaceId && routedSpace.current !== null && routedSpace.current !== navSpaceId) {
      screenStackStore.getState().clearAll();
    }
    if (navSpaceId) routedSpace.current = navSpaceId;

    /* THE RESOLVED landing, not `landingOfRoute` again — otherwise a bare
       `e/{id}` would derive a target (above) and never seed the entity onto
       it, landing the viewer on the right collection with the thing they
       followed the link for not open. DEF-002 is only half fixed without
       this line, and the half that would be missing is the visible half. */
    if (!landing?.openEntity) return;
    /* Only a kind screen can host one today: `landingOfRoute` produces an
       `openEntity` for the `entity` route alone, and that route's target is
       always a kind. Narrowed rather than assumed. */
    /* Both halves of this loop now cover VIEW targets as well as kind ones.
       Previously narrowed to `kind` with the note that "only a kind screen can
       host one today" — which was true of what `landingOfRoute` could produce,
       not of what a screen can host. A view companion changes the first without
       changing the second. */
    const seedKey = screenKeyOfTarget(landing.target);
    if (!seedKey) return;
    screenStackStore.getState().open(seedKey, landing.openEntity);
  }, [navView, navSpaceId, landing]);

  /**
   * THE OTHER DIRECTION: THE ENTITY A SCREEN HAS OPEN BECOMES PART OF THE
   * ADDRESS.
   *
   * Without this the mount is half a feature. `screenStackStore` holds what a
   * kind screen is showing and nothing ever put it in the URL, so drilling into
   * a task left the address saying `k/tasks`: the address bar could not be
   * copied to share what was on screen, and a reload came back to the list.
   * `routeViewOf`'s `openEntity` parameter exists for exactly this and had no
   * caller — "what makes an open entity shareable at all", in its own words.
   *
   * IT IS THE SAME LOOP AS THE SEED ABOVE, RUN BACKWARDS, so it has to be
   * idempotent or the two would push history at each other forever.
   * `sameDestination` is the fixed point: the seed reopens what the address
   * already named, this sees no change, and neither writes.
   *
   * `q` SURVIVES BY BEING LEFT ALONE. `routeViewOf` always emits `q: null`, so
   * comparing only the destination means a filtered collection keeps its filter
   * while an entity is open on top of it. Same for `mode`, deliberately: this
   * never re-asserts one, which is what keeps R22 open.
   */
  const openOnScreen = useScreenStackStore((s) =>
    (() => {
      const key = screenKeyOfTarget(activeTarget);
      return key ? topOf(s, key) : null;
    })(),
  );
  /**
   * R15 — A COLD ENTRY'S FIRST STEP UP IS A REPLACE, NEVER A PUSH.
   *
   * Land on a pasted `e/{id}` and there is nothing behind you: history depth is
   * 1, so the back affordance cannot mean BACK and can only mean UP. If up
   * pushed, back would return to the entity and the viewer would be trapped
   * in a two-item loop with no exit — on the EXACT entry path a shared link
   * creates, which is the one path this whole lane is for.
   *
   * Depth comes from the transport because the two cases are indistinguishable
   * from the address: arriving at `k/tasks` by pasting and by walking up from
   * an entity produce the same string and opposite meanings for `‹`.
   *
   * Spent ONCE. After the first step the viewer has a real history and every
   * later navigation is an ordinary push. Declared with the mount, which is the
   * only moment the fact is readable.
   */
  useEffect(() => {
    const openKey = screenKeyOfTarget(activeTarget);
    if (!activeTarget || !openKey) return;
    /* READ THE STORE, NOT THE RENDERED VALUE — and this is a correctness fix,
       not a style choice. The seed effect above runs in the same pass as this
       one and opens the entity the address named; `openOnScreen` is this
       render's snapshot, so it is still null when this runs. Acting on it would
       make the mount navigate AWAY from the route it had just landed on, and —
       worse — spend R15's one-shot concession doing it, so the real step up
       later would push and trap the viewer anyway.

       `openOnScreen` stays in the deps because it is what WAKES this effect
       when the stack changes; it is never what the effect acts on. */
    const open = topOf(screenStackStore.getState(), openKey);
    const next = routeViewOf(activeTarget, open);
    if (!next || sameDestination(navView, next)) return;
    const steppingUp = navView.view === 'entity' && next.view !== 'entity';
    if (steppingUp && coldEntry.current) {
      coldEntry.current = false;
      navStore.setState((s) => ({ view: next, history: 'replace', revision: s.revision + 1 }));
      return;
    }
    navStore.getState().navigate(next);
  }, [activeTarget, openOnScreen, navView]);

  /**
   * `?session={id}` — THE OTHER HALF OF THE GRAMMAR THAT HAD NO CONSUMER.
   *
   * `selectAutoOpenSession` was written, tested and never called by anything.
   * So a link to a live session parsed cleanly, survived the round trip, and
   * landed the recipient on an EMPTY WORKSPACE — the param was carried
   * faithfully and meant nothing. Same shape as `attachRouter` itself: built,
   * correct, unreached.
   *
   * The selector already carries the §2.2 rule — it auto-opens only when `p`
   * and `pin` are both absent, so a link that names its panels explicitly wins
   * over the shorthand.
   *
   * REPLACE, NOT `push()`. The store's `push` action is for a viewer opening
   * something; this is hydration finishing the job the address asked for, and
   * it must not manufacture a back entry the viewer never created. It settles
   * in one pass: once the id is on the stack the centre is no longer empty, so
   * the selector returns null and this cannot re-fire.
   */
  const autoOpenSession = useNavStore(selectAutoOpenSession);
  useEffect(() => {
    if (!autoOpenSession) return;
    navStore.setState((s) => ({
      stack: [...s.stack.filter((id) => id !== autoOpenSession), autoOpenSession],
      history: 'replace',
      revision: s.revision + 1,
    }));
  }, [autoOpenSession]);

  /**
   * THE LINK'S SPACE OUTRANKS THE REMEMBERED SPACE.
   *
   * `useGateData` picks the boot space from `last-space`, which is right for
   * every boot that did not come from a URL and wrong for every boot that did:
   * a link into Space B opened by someone whose last space was A would render
   * A's content under B's address. The two have to be reconciled, and the
   * address wins — that is what "share a link" means.
   *
   * A link naming a Space the node does not list for this viewer is NOT an
   * error to swallow. It is said out loud and the boot demoted to `none`, which
   * re-runs the restore below and lands them where they were. Silently showing
   * them a different Space under that address is the failure this lane removes.
   */
  const spaceSettled = useRef(false);
  useEffect(() => {
    if (spaceSettled.current || bootRoute !== 'addressable') return;
    const linkSpace = navStore.getState().spaceId;
    if (!linkSpace || linkSpace === data.spaceId) {
      spaceSettled.current = true;
      return;
    }
    // Still booting: the space list is the only thing that can answer this.
    if (data.spaces.length === 0) return;
    spaceSettled.current = true;
    if (data.spaces.some((space) => space.id === linkSpace)) {
      data.selectSpace(linkSpace as SpaceId);
      return;
    }
    noticeSink.current({
      id: 'route:unknown-space',
      tone: 'warn',
      title: 'That link points at another Space',
      body: 'This node does not list that Space for you, so it could not be opened. You are where you left off.',
      ttlMs: NOTICE_TTL_MS,
    });
    setBootRoute('none');
  }, [bootRoute, data.spaces, data.spaceId, data.selectSpace]);

  // Restore once per space. Deliberately NOT paired with a persisting effect:
  // an effect watching `activeTarget` would run in the same pass as this one,
  // still holding the outgoing space's target, and overwrite the very record
  // this just read.
  const restoredSpace = useRef<string | null>(null);
  useEffect(() => {
    /* R3 — THE PRECEDENCE RULE, AND THE WHOLE POINT OF THE FEATURE.
       An addressable hash present at boot OUTRANKS last-place FOR THAT BOOT.
       This effect fires when `data.spaceId` lands ASYNCHRONOUSLY, which is
       strictly after the router has synchronously hydrated the link — so
       without this the link ARRIVES FIRST AND LOSES, and every shared link is
       discarded by a restore nobody asked for. last-place applies only when the
       address carried nothing addressable.

       `restoredSpace` is claimed for the LINK's space rather than for the space
       showing right now: the reconciliation above may still be switching to it,
       and that switch must not re-enter here and restore over the link. */
    if (bootRoute === 'pending') return;
    if (bootRoute === 'addressable') {
      restoredSpace.current = navStore.getState().spaceId;
      return;
    }
    if (!data.spaceId || restoredSpace.current === data.spaceId) return;
    restoredSpace.current = data.spaceId;
    /* The store learns the space here too. `hydrate` is the only other writer
       and it only runs for a parsed hash, so without this the store's spaceId
       stays empty on every boot that did not come from a URL — and the router
       discards URLs built with no space. */
    navStore.getState().setSpace(data.spaceId);
    const stored = readLastTarget(nodeKey, data.spaceId);
    /* D31: the desktop lands on Work — with nothing remembered, with Work
       remembered, and with a retired view (Home, the old Work, Board)
       remembered. Home is gone from every desktop, so the legacy desktop
       treats a remembered `dashboard` the same way. The phone has a Home of its
       own, and lands there. */
    const retired =
      stored?.type === 'view' && (threeModes ? RETIRED_VIEW_REFS.has(stored.ref) : stored.ref === 'dashboard');
    if (shell !== 'mobile' && (!stored || stored.type === 'work' || retired)) {
      setUnroutableTarget(null);
      navStore.setState((s) => ({ view: WORK_VIEW, history: 'replace', revision: s.revision + 1 }));
      return;
    }
    if (stored?.type === 'observe') {
      setUnroutableTarget(null);
      navStore.setState((s) => ({ view: shell === 'mobile' ? OBSERVE_LIST : OBSERVE_VIEW, history: 'replace', revision: s.revision + 1 }));
      return;
    }
    const remembered = !stored || stored.type === 'work' ? HOME_TARGET : stored;
    const view = stored?.type === 'work' ? WORK_VIEW : routeViewOf(remembered);
    if (!view) {
      /* Unroutable: SAY SO rather than substituting the workspace. Storage is
         the only place these come from, and a stale record must not quietly
         put you somewhere you did not ask to be. */
      setUnroutableTarget(remembered);
      return;
    }
    setUnroutableTarget(null);
    /* `replace`, not `push`: restoring where you already were is not a
       navigation and must not leave a back-button entry. */
    navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
    /* `bootRoute` IS A DEPENDENCY, and leaving it out was a real hole rather
       than a lint nit. The ordinary path happens to work without it, because
       this effect re-runs when `data.spaceId` lands and closes over whatever
       `bootRoute` had become by then. The DEMOTION path does not: when the link
       names a Space this node does not list, the reconciliation above flips
       `addressable` → `none` and NOTHING ELSE CHANGES — so without this the
       effect would never re-run and last-place would never restore, leaving the
       viewer on a screen the refused link chose. */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the modes are read at restore time only
  }, [nodeKey, data.spaceId, bootRoute]);

  /**
   * LEAVING THIS (space, server) FOR ANOTHER — the one path.
   *
   * WHY IT IS ONE FUNCTION NOW. This exact four-line body was written out
   * THREE times: the space tab bar's `onSelectSpace`, the rail's
   * `onSelectServer`, and `NewSpaceProjectDialog`'s `onCreated`. Three copies
   * of an invariant is three chances for the next context switch to be added
   * with two of the four lines, and the failure it guards is silent: entity ids
   * are SPACE-SCOPED while both stores are module-level, so a missed reset
   * restores panels belonging to the space you just left. It does not throw. It
   * shows you somebody else's rows.
   *
   * The interim workspace target is part of the reset and not an afterthought:
   * the restore effect above replaces it once the new space id lands, so this
   * is what is on screen for the frames in between.
   *
   * THERE IS NOW A FOURTH ENTRY POINT AND IT DOES NOT CALL THIS FUNCTION: a
   * hash naming another Space. Not an oversight and not a fourth copy — the two
   * paths share the INVARIANT ("no state from the old Space survives") and
   * satisfy it by different mechanisms, because `hydrate` has already replaced
   * navStore's panels with the ones the route named. Calling this there would
   * reset away the very panels being navigated to, which is a worse bug than
   * the one it would be guarding. The screen-stack half is identical and is
   * done in the seeding effect above, next to the reason. Anyone adding a fifth
   * switch should call this one; anyone adding a second URL-driven one should
   * read that effect first.
   */
  const leaveSpaceContext = useCallback(() => {
    /* THE BODY MOVED, THE DISCIPLINE DID NOT. `forgetSpaceScopedPanels` is
       these three lines, verbatim, in `auth/session-reset.ts` — because SIGN-OUT
       is a fifth entry point into this same act and the natural home for its
       reset is the module that knows a session ended. This function remains the
       one path a space/server switch takes; it now shares its body with the one
       path a session end takes, which is what stops the two from drifting. */
    forgetSpaceScopedPanels();
    /* REPLACE, NOT `navigate`, AND THE MOUNT IS WHAT MAKES IT MATTER.
       This was `navigate({view:'workspace'})`, which is a PUSH. That was inert
       while nothing mirrored the store to the URL; with the router mounted it
       writes a history entry for the space you are LEAVING — `#/s/{old}/workspace`
       — because the store still holds the old space id at this instant and only
       learns the new one afterwards. Back would then land the viewer in a space
       they had left, on a screen they never visited: this is the INTERIM state
       the restore effect replaces a frame later, not a destination.

       `setSpace`'s own docblock already rules this exact case ("choosing a space
       is not a navigation WITHIN a space, and it must not leave a back-button
       entry that returns you to a space you have already left"). The reset half
       simply had not been brought under it, because until now it could not be
       observed. */
    /* D31: the interim is the shell's own landing — Work on the desktop,
       Home on the phone — never the retired old Work. */
    navStore.setState((s) => ({
      view: threeModes ? WORK_VIEW : shell === 'mobile' ? { view: 'home' } : { view: 'workspace' },
      history: 'replace',
      revision: s.revision + 1,
    }));
  }, [shell, threeModes]);
  const projectOnboardingPort = useMemo<ProjectOnboardingPort | null>(() => {
    const setup = data.seam.projectSetup;
    if (!setup) return null;
    const folderUploads = data.seam.projectFolderUploads;
    return {
      ...setup,
      createMemory: (input) => data.seam.commands.createEntity(input),
      // The dialog's Upload radio exists only when the node serves the
      // lifecycle ops; the import itself is the SAME `startFolderImport` the
      // Files explorer uses, so one folder-upload implementation serves both
      // surfaces and they cannot drift.
      ...(folderUploads
        ? {
            importFolder: (input: {
              spaceId: SpaceId;
              projectName: string;
              destinationParent: string;
              rootName: string;
              trust: ProjectTrustLevel;
              files: readonly { file: File; relativePath: string }[];
            }) => {
              const task = startFolderImport(
                {
                  folderUploads,
                  putBytes: (grant, bytes) => data.seam.files.putBytes(grant, bytes),
                  directories: (path?: string) => setup.directories(path),
                  spaceId: input.spaceId,
                  projectName: input.projectName,
                  destinationParent: input.destinationParent,
                  trust: input.trust,
                },
                [...input.files],
                input.rootName,
              );
              return {
                result: task.result.then((outcome) => outcome.project),
                cancel: task.cancel,
              };
            },
          }
        : {}),
    };
  }, [data.seam]);

  // The viewer's node-admin standing, resolved once per seam. Connecting a
  // local folder (projects.create / projects.folderUploads.*) is
  // node-admin-only on this server, so the onboarding dialog and the Files
  // explorer gate those controls up front instead of committing to a refusal.
  // `null` is unknown (read failed or in flight) and never treated as a
  // denial. Promise.resolve() so a seam whose identity read throws
  // synchronously degrades to unknown instead of taking down the shell.
  const accountId = authAccount?.accountId ?? null;
  const [viewerAuthority, setViewerAuthority] = useState<{
    seam: Seam; accountId: string | null; identity: IdentityView;
  } | null>(null);
  const viewerIdentity = viewerAuthority?.seam === data.seam && viewerAuthority.accountId === accountId
    ? viewerAuthority.identity : null;
  const adminAccess = adminAccessFor(viewerIdentity, data.spaceId);
  const viewerIsNodeAdmin = viewerIdentity ? adminAccess.node : null;
  useEffect(() => {
    let alive = true;
    setViewerAuthority(null);
    Promise.resolve()
      .then(() => data.seam.identity())
      .then((identity) => alive && setViewerAuthority({ seam: data.seam, accountId, identity }))
      .catch(() => alive && setViewerAuthority(null));
    return () => {
      alive = false;
    };
  }, [data.seam, accountId]);

  const stack = useNavStore((s) => s.stack);
  const pinned = useNavStore((s) => s.pinned);
  const contentSurface = useNavStore((s) => s.contentSurface);
  // Hydration resolves the active-space display actor through the same
  // identity read that supplies the account face. Reuse its canonical member
  // id here: a second resolver/read would let the two surfaces disagree.
  const viewerMemberId = data.viewerActor?.id ?? null;
  /* Multiple workspaces (API doc 01a115c4 §10): the switcher's list, fed by
     the bridge. Nothing shows until the node has proved it knows workspaces. */
  const workspaceSpaceId = data.ready && data.spaceId ? data.spaceId : null;
  const workspaceList = useMemo(
    () => (workspaceSpaceId && viewerMemberId ? getWorkspaceListStore(viewerMemberId, workspaceSpaceId) : NO_WORKSPACE_LIST),
    [workspaceSpaceId, viewerMemberId],
  );
  const workspacesCapable = useStore(workspaceList, (s) => s.capable);
  /* An agent's Switch/Stay and Delete/Keep asks (D8), in the notice region. */
  const workspacePromptsEl = workspaceSpaceId ? (
    <WorkspacePrompts
      store={workspaceList}
      spaceId={workspaceSpaceId}
      manage={data.seam.workspaceBridge?.manage}
      notify={(title) => notices.push({ id: 'workspace-manage', tone: 'info', title, body: '', ttlMs: NOTICE_TTL_MS })}
    />
  ) : null;
  /* Workspace Copy link (Spec A §4/§12): `tabs?tab=<active entity id>`; null elsewhere. */
  const workspaceShareRoute = useWorkspaceShareRoute(viewerMemberId, data.spaceId || null, navView.view === 'tabs');
  /* The graph screen's narrow port cannot build a channel feed port itself,
     so the shell builds the one adapter (same seam every other host wraps)
     and hands it down with the chat wiring. */
  const graphChatFeedPort = useMemo(
    () => channelFeedPortFromGateData(data, viewerMemberId),
    [data, viewerMemberId],
  );

  // D44/D51 launch sheet. Transient client state — never the URL (§11), so a
  // shared link cannot open someone else's half-configured spawn surface.
  // Obligation 2 rides here: `hostedIds` is what clears the sheet when its
  // subject stops being hosted, by ANY route out (pop, close, promote, or a
  // hydration nobody dispatched).
  const launch = useLaunchSheet({ hostedIds: [...pinned, ...stack] });
  /* T5-5 annotation 6 (Surface Audit): a spawn refusal renders IN the sheet,
     never as a toast. The sheet therefore stays OPEN through the spawn and
     closes only on success; the refusal state lives here because the sheet
     is stateless about outcomes by design. */
  const [launchRefusal, setLaunchRefusal] = useState<{ cause: string; detail: string } | null>(null);
  // A disabled button only takes effect after React commits the next render.
  // The ref closes the smaller same-tick window too, so a double click cannot
  // open two concurrent spawn transactions for the same launch.
  const launchInFlight = useRef(false);
  const [launching, setLaunching] = useState(false);

  // D44: the sheet's Launch PERFORMS — one submit path for EVERY host of the
  // sheet (workspace centre AND the kind screens), so a refusal renders in
  // the sheet identically wherever it was opened.
  /* Returns the launch's settlement, so the sheet can release what its press
     held (lane E); the refusal itself is shown through `launchRefusal`. */
  const submitLaunch = (config: LaunchSelection): Promise<void> | undefined => {
    if (launchInFlight.current) return undefined;
    launchInFlight.current = true;
    setLaunching(true);
    setLaunchRefusal(null);
    const subject = data.detailOf(config.subjectId);
    return data
      .spawn(
        buildSpawnInput({
          clientMutationId: newLaunchMutationId(),
          spaceId: data.spaceId,
          config,
          // Any kind: the server derives the task anchor (064).
          taskIds: [config.subjectId],
          // A session subject is CONTINUED: the new session is not its namesake.
          title: subject ? launchTitleFor(subject) : undefined,
        }),
      )
      .then((sessionId) => {
        launch.close();
        /* D11 (task 01a006f8): a launch submitted FROM HOME stays in Home —
           the new session takes region B and the left column flips to
           Sessions. Everywhere else keeps the workspace hand-off. */
        if (shell === 'mobile') {
          /*
           * DEF-004's SECOND HALF — WHERE A PHONE LAUNCH ARRIVES.
           *
           * The `else` below hands off to the WORKSPACE, and the workspace is
           * refused forever on a phone (owner ruling). So without this arm the
           * flow completed and then threw the viewer onto the "no phone layout"
           * card, with the session they had just started nowhere on screen —
           * and the notice underneath it said "the live terminal is open in the
           * workspace", which on this shell is not true. Opening the launch
           * door without this would have finished the journey at a wall.
           *
           * It lands on the SESSIONS SCREEN with the new session OPEN, which is
           * the phone's own arrangement of what the workspace hand-off does:
           * `navigateTo` writes the address (one router, both shells) and the
           * screen stack is what "opened" means on a phone — the same pair the
           * cold-link hydration above uses, so a launched session is reached
           * exactly as a pasted link to one would be.
           *
           * `nav.push` is deliberately NOT called here: it is the desktop panel
           * stack, and pushing onto a stack this shell does not render would
           * leave a phantom entry for the desktop to find later.
           */
          navigateTo({ type: 'kind', ref: LIVE_COUNT_KIND });
          screenStackStore
            .getState()
            .open(screenKeyOf.kind(LIVE_COUNT_KIND), sessionId as EntityId);
        } else {
          navigateTo(WORKSPACE_TARGET);
          nav.push(sessionId);
        }
        notices.push({
          id: 'launch-done',
          tone: 'info',
          title: 'Session launched',
          /* THE NOTICE NAMES WHERE THE SESSION ACTUALLY IS, per shell. It said
             "in the workspace" unconditionally, which on a phone pointed at the
             one screen this build refuses — a true-sounding sentence sending a
             reader somewhere that does not exist for them. Two arms because
             there are two destinations, one per shell. */
          body:
            shell === 'mobile'
              ? 'The new session is open in Sessions.'
              : 'The live terminal is open in the workspace.',
          ttlMs: 6000,
        });
      })
      .catch((error: unknown) =>
        // A refusal is a FACT about the node and it renders IN THE SHEET
        // beside the config that provoked it — the sheet stays open,
        // nothing toasts (T5-5 annotation 6).
        setLaunchRefusal({
          cause: 'Launch refused',
          detail: String((error as { message?: string })?.message ?? error),
        }),
      )
      .finally(() => {
        launchInFlight.current = false;
        setLaunching(false);
      });
  };

  /* D5: dispatch stores/delivers the subject only. The dispatcher chooses the
     teammate and memories later, so none of the sheet's launch config crosses
     this boundary and success never navigates to a terminal. */
  const submitDispatch = (request: DispatchSelection) => {
    setLaunchRefusal(null);
    void data.seam.commands
      .dispatch({
        clientMutationId: newLaunchMutationId(),
        spaceId: data.spaceId,
        subjectId: request.subjectId,
      })
      .then((result) => {
        launch.close();
        notices.push({
          id: 'dispatch-done',
          tone: result.delivery === 'delivered' ? 'info' : 'warn',
          title: result.delivery === 'delivered'
            ? 'Handed to the dispatcher'
            : 'Dispatch request stored, not delivered',
          body: result.delivery === 'delivered'
            ? `${result.dispatcherSpawned ? 'Spawned the dispatcher and sent' : 'Sent'} the request. It picks the teammate and the memories, then replies on the task.`
            : 'The dispatcher session did not receive it. The request is stored on the task and is not lost, but nothing is running yet.',
          ttlMs: 8000,
        });
      })
      .catch((error: unknown) =>
        setLaunchRefusal({
          cause: 'Dispatch refused',
          detail: String((error as { message?: string })?.message ?? error),
        }),
      );
  };

  /*
   * Read memories only when a launch is actually being configured (D3a).
   *
   * NOT AT BOOT: the sheet is the one surface that offers them, and hydrating a
   * whole kind on every boot for a picker most launches never open is a query
   * bought for nobody. `ensureKind` guards on its own cache, so re-opening the
   * sheet costs nothing.
   *
   * Until it lands `data.launch.memories` is undefined, and the sheet draws
   * that as UNKNOWN rather than as an empty space — the two are different
   * facts and only one of them is a measurement.
   */
  useEffect(() => {
    if (!launch.subjectId) return;
    data.ensureKind('memory');
    /* The References group's add pool (I9) — the same on-open rule. */
    for (const kind of REFERENCE_KINDS) data.ensureKind(kind);
  }, [launch.subjectId, data]);

  /* GraphScreen takes its launch sources as a PROP (its data port is
     deliberately narrow), so the shell builds them here — from the same hook
     every other screen uses, so its Run config cannot be the one that shows
     an empty teammate list. */
  const graphLaunchPort = useLaunchPort(data, {
    onSpawn: async (input) => {
      const sessionId = await data.spawn(input);
      navigateTo(WORKSPACE_TARGET);
      nav.push(sessionId);
    },
  });

  // Bind A1a's store to my narrow port. This is the adapter nav-port.ts exists
  // for: shell drives a small, explicit surface rather than the whole store.
  const nav = useMemo<NavPort>(() => {
    const actions = navStore.getState();
    return {
      stack,
      pinned,
      push: (id) => actions.push(id),
      pop: () => actions.pop(),
      close: (id) => actions.close(id),
      pin: (id) => actions.pin(id),
      unpin: (id) => actions.unpin(id),
      /**
       * PROMOTE IS REFUSED WHILE Z4 HAS NO HOST, AND REFUSING IS THE FIX.
       *
       * `navStore.promote` clears the id from stack AND pins and sets
       * `{view:'entity', entityId, origin:null}` — from the workspace there is
       * no `origin` to carry. So the panel was destroyed and the screen was
       * replaced by the unrecognised card, in one click, with no way back to
       * either. It is a real regression on this branch: the write is old, but
       * making `navStore` authoritative (68dc93fd) made it visible, and no test
       * covered it.
       *
       * Doing the state change and drawing an honest card instead would still
       * destroy the panel, so the guard has to be here, before the store. Said
       * out loud rather than swallowed: a control that silently does nothing is
       * the failure mode this codebase keeps removing. It comes back the moment
       * the M1 host exists, and nothing here presumes what that host looks like.
       */
      promote: (id) => {
        /* PR 1004: a kind that BUILT its full view promotes for real, to
           `e/{id}?full=1`. Every other kind keeps the refusal below. */
        if (hasFullView(detailOfRef.current(id)?.kind)) {
          navStore.getState().navigate({ view: 'entity', entityId: id, origin: null, full: true });
          return;
        }
        noticeSink.current({
          id: 'z4-unbuilt',
          tone: 'warn',
          title: 'Full view isn’t built yet',
          body: 'The panel stays where it is. Opening an entity on its own screen is coming; nothing was lost.',
          ttlMs: NOTICE_TTL_MS,
        });
      },
      applyNormalization: (next) => actions.applyNormalization(next),
      surfaceOf: (id) => contentSurface[id] ?? null,
      setContentSurface: (id, surface) => actions.setContentSurface(id, surface),
    };
  }, [stack, pinned, contentSurface]);

  /* A Settings row (space credential, space link) opens its own managed panel
     (task 01a0e24d): same handoff as the attention segment, into the
     workspace. */
  const openFromSettings = useCallback((id: string) => {
    navigateTo(WORKSPACE_TARGET);
    nav.push(id as EntityId);
  }, [navigateTo, nav]);

  /**
   * GAP #0 (Surface Audit final): the palette and the C6 controller were
   * NEVER MOUNTED while the UI's own copy taught "/ opens the palette" —
   * a plain promise in visible copy, silently broken. This mounts the REAL
   * controller (keyboard/controller.ts, chords guaranteed:true) as the one
   * window keydown route; the old hand-rolled ⌘\ listener retired into it.
   */
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  /* The `?` overlay: every shortcut, read from the keyboard contract. */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const keyboardRef = useRef<KeyboardController | null>(null);
  /**
   * THE SINK TAKES THE REF, AND THAT ONE ARGUMENT IS THE WHOLE BUG.
   *
   * `keyboard/contract.ts` declares nine `g` chords `guaranteed: true`
   * (`g.home` … `g.settings`), and `controller.ts` has ALWAYS passed
   * `binding.ref` as `onCommand`'s second argument. This sink was typed
   * `(command) => void` and the controller was constructed with
   * `onCommand: (command) => commandSink.current(command)`, so the ref was
   * dropped at the boundary. Every one of the nine chords fired a `nav.view` or
   * `nav.kind` command carrying a destination that nothing could receive, and
   * none of them has ever worked.
   */
  const commandSink = useRef<(command: string, ref?: string) => void>(() => undefined);
  if (keyboardRef.current === null) {
    keyboardRef.current = createKeyboardController({
      onCommand: (command, ref) => commandSink.current(command, ref),
    });
  }
  commandSink.current = (command: string, ref?: string) => {
    if (command === 'palette.open') setPaletteOpen(true);
    if (command === 'menu.toggle') setMenuCollapsed((collapsed) => !collapsed);
    /* THROUGH THE ROUTE VOCABULARY, NEVER BY HAND-ASSEMBLING A `MenuTarget`.
       A chord's ref is a route view name or a kind SLUG — see `navViewOfName`
       for the two mismatches that make the obvious spelling wrong. */
    if (command === 'nav.view' && ref) navigateToRouteView(navViewOfName(ref), ref);
    if (command === 'nav.kind' && ref) {
      navigateToRouteView({ view: 'kind', slug: ref, mode: null, q: null }, ref);
    }
    if (command === 'help.open') setShortcutsOpen(true);
    /* `g w`: a no-op with a notice while the socket is down (S13). */
    if (command === 'workspace.switcher') {
      const opened = openWorkspaceSwitcher(workspaceList, (title) =>
        noticeSink.current({ id: 'kbd-workspace', tone: 'info', title, body: '', ttlMs: 4_000 }));
      /* The workspace switcher is Home's (Craft redesign §2): from where it is
         not shown, `g w` goes to Home and opens it there. */
      if (opened && !workspaceSwitcherShown) navStore.getState().navigate(WORK_VIEW);
    }
    /* Esc in a text field LEAVES it. The controller has always emitted this and
       consumed the key, but nothing acted on it, so Esc did nothing at all and
       every single-key shortcut stayed unreachable from a field. */
    if (command === 'text.blur') (document.activeElement as HTMLElement | null)?.blur?.();
    if (command === 'terminal.toggle' && !focusVisibleTerminal()) {
      noticeSink.current({ id: 'kbd-terminal', tone: 'info', title: 'No terminal on screen', body: '', ttlMs: 4_000 });
    }
    if (command === 'work.craft.toggle') {
      if (navView.view === 'craft') navStore.getState().navigate(WORK_VIEW);
      else openCraftMode();
      return;
    }
    if (command.startsWith('work.') || command === 'list.create') {
      const key = { command: command as KeyCommand, ref };
      /* Work acts on its own commands while it is on screen. From any other
         view, the ones that make sense from anywhere (`n t`, `l t`, `c`)
         land on Work and run there once it has restored its tabs; the rest
         (`]`, `w`, `t f`…) are about tabs that are not on screen. */
      if (!runWorkKey(key) && shell !== 'mobile' && WORK_FROM_ANYWHERE.has(command)) {
        queueWorkKey(key);
        navStore.getState().navigate(WORK_VIEW);
      }
    }
  };
  useEffect(() => {
    const kb = keyboardRef.current;
    if (!kb) return;
    const onKeyDown = (event: KeyboardEvent) => {
      /* A surface that already acted on this key (a mention popup's Esc, a
         menu's arrows) has the last word: the shell never acts on it twice. */
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      /* xterm types into a hidden TEXTAREA, but a focused terminal is not a
         text field: it owns every key (Esc included — vim and agents need it)
         and leaves on its own Ctrl+] / Ctrl+`, which it stops before here. */
      const terminalFocused = !!target?.closest?.('.xterm');
      const textEntry =
        !terminalFocused &&
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      /* A surface that binds plain keys of its own marks itself, and the shell
         asks for the MARKER, never for a kind (§15.2): a canvas's `g`, `t` and
         `/` are tools, not chords and palette. `closest` is optional-chained
         because a keydown can target the document itself. */
      const surfaceOwnsKeys = !!target?.closest?.('[data-owns-keys]');
      kb.setContext({
        textEntry,
        surfaceOwnsKeys,
        terminalFocused,
        terminalSurface: 'terminal',
        modalDepth:
          paletteOpen || shortcutsOpen || promptsOpen || (launch.isModalOpen?.() ?? false) ? 1 : 0,
      });
      // Legacy ⌘\ stays honored even if the binding table names it
      // differently — losing a shipped shortcut would be its own regression.
      if (event.key === '\\' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setMenuCollapsed((collapsed) => !collapsed);
        return;
      }
      const result = kb.handle({
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
      });
      if (result.handled && result.consumed) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, shortcutsOpen, promptsOpen, launch, setMenuCollapsed]);

  /**
   * Kind refs resolve through the DOMAIN REGISTRY (§15.2) — shell never maps a
   * kind itself. `getKind` falls back to the `c:*` row on a miss, so the
   * identity check is what makes an unknown ref unrenderable rather than
   * silently generic (A1a's landing note).
   */
  /**
   * "CHAT ABOUT THIS" — the shell's half of the row-cluster verb.
   *
   * The verb is a NAVIGATION (see `useChatAbout`), and navigation is the
   * shell's job: the two screens that draw the verb take navigation as a port
   * and must not reach the store themselves. One function, handed to both, so
   * the tile in the workspace and the tile on a kind screen cannot land in
   * different places.
   */
  const openChatAbout = useCallback((aboutId: EntityId | null) => {
    /* WITH a subject it opens the CHAT SLOT on the current surface (entity
       chat §3.2) — its latest chat, else the composer. The subject-less form
       (a list header) is still bare Home's new conversation. */
    if (aboutId) void openEntityChat(data.seam, aboutId);
    else navStore.getState().navigate(chatAboutTarget(null));
  }, [data.seam]);

  /* The chat slot's ports (entity chat §3.3). OPENING the subject lands where
     each surface opens an entity: Home's Trail roots on it, anywhere else the
     workspace raises it — the same two gestures a row click makes. */
  const openChatSubject = useCallback((id: EntityId) => {
    if (navStore.getState().view.view === 'home') navStore.getState().openCenter(id);
    else {
      navigateTo(WORKSPACE_TARGET);
      navStore.getState().push(id);
    }
  }, [navigateTo]);
  const chatSubjectOf = useCallback((id: EntityId) => {
    const detail = data.detailOf(id);
    return detail ? { title: detail.title, kind: detail.kind } : undefined;
  }, [data]);
  const chatTeammateLabel = useCallback(
    (id: EntityId) => data.launch.teammates.find((teammate) => teammate.id === id)?.name ?? null,
    [data.launch.teammates],
  );
  /* ONE set of slot ports for every desktop host — the interim dock, Home and
     Work — so they cannot disagree about where the subject chip leads. */
  const chatSlotProps: EntityChatSlotProps = {
    seam: data.seam,
    spaceId: data.spaceId,
    nodeKey,
    skillOptions: data.skillOptions,
    viewerName: data.viewerActor?.displayName,
    viewerMemberId,
    onOpenEntity: openChatSubject,
    onOpenSubject: openChatSubject,
    subjectOf: chatSubjectOf,
    teammateLabel: chatTeammateLabel,
  };

  const presentKind = useCallback<KindPresenter>((ref) => {
    const row = getKind(ref);
    if (row.kind !== ref) return null;
    // `live` stays SESSIONS-ONLY and keeps its meaning: the green dot is the
    // count of PTYs actually running, from the liveness snapshot. It is not a
    // count of rows, and no other kind has an equivalent, so no other kind
    // gets one.
    const live = ref === LIVE_COUNT_KIND ? data.liveIds.length : undefined;
    // The rail's own numbers, from `spaces.counts`. Absent (a node that cannot
    // serve them, or a not-yet-completed first read) means NO number — never a
    // fabricated zero, which would assert the space is empty.
    const counts = data.countsFor(ref);
    return {
      label: row.labelPlural,
      icon: <KindIcon kind={ref} />,
      live,
      ...(counts ? { badge: counts.total, unseen: counts.unseen } : {}),
    };
  }, [data.liveIds.length, data.countsFor]);

  // Channels left the rail entirely (user ruling 2026-08-01): they are
  // entities, so they live in the Entity List Panel with every other
  // collection — `channel` is `strategy: 'collection'` in the registry now and
  // the panel's kind switcher offers it with no wiring here. What remains is
  // the CHANNEL ROUTE: `#/s/{space}/channels` (and the palette row that opens
  // it) still resolve to the space's first channel and its full-screen
  // ChannelView, so a deep link and a bookmark keep working.
  const channelEntities = data.rowsFor('channel')(undefined);

  /**
   * THE BRIDGE IS EMPTY NOW (176), and that is the change.
   *
   * It carried two injected readers — `listThreads` over `spaces.home`'s
   * bespoke `chatThreads` projection, and `configureThread` over
   * `chat.threads.start` — because a chat was not an entity: it had no kind to
   * list by and no door of its own that a port could reach. Both are ordinary
   * seam calls in `real-port.ts` now (`entities.list kind=chat` and
   * `chat.start`), so the host injects nothing and the port cannot be
   * half-wired. The object stays so a later override (`readParts`) has a place.
   */
  const chatBridge = useMemo(() => ({}), []);

  // The same grammar for VOICE: "Voice" is a label, the space's voice_channel
  // entities are the rows. The glyph comes from the REGISTRY row (as
  // `presentKind` does above) rather than being authored here — a second
  // authored glyph beside the registry's would drift the moment either moves.
  const voiceKind = getKind('voice_channel');
  const voiceEntities = data.rowsFor(voiceKind.kind)(undefined);
  const voiceGroup = useMemo<MenuDynamicGroup>(() => ({
    /* Revision 11: live rooms hang beneath the CHATS group's authored rows
       (Channels · Messages) instead of replacing a dedicated Voice group —
       appended, so the authored conversation rows stay. No emptyLabel: a
       space with no live rooms shows the two rows and nothing else, rather
       than a line promising rooms it does not have. */
    replaceConfiguredItems: false,
    items: voiceEntities.map((entity) => {
      const state = entity.state as unknown as { participantCount?: number };
      return {
        id: entity.id,
        kind: entity.kind,
        parentId: entity.parentId,
        label: entity.title,
        icon: <KindIcon kind={entity.kind} />,
        // `live` renders the green ● n treatment. An EMPTY room gets no badge:
        // "● 0" would present nobody-is-here as a presence signal.
        ...(state.participantCount ? { live: state.participantCount } : {}),
      };
    }),
  }), [voiceEntities]);

  // The settings screen's one seam adapter (settings-space/port.ts). Memoized
  // on the same (seam, space) pair the shell booted with; null until a space
  // exists, which is also when the Settings rail row can first be clicked.
  // The Files explorer's one seam adapter (files-explorer/port.ts) — the same
  // host-wires-the-seam rule as settings below; null until a space exists.
  const filesExplorerPort = useMemo(
    () => (data.spaceId ? filesExplorerPortFromSeam(data.seam, data.spaceId, viewerIsNodeAdmin) : null),
    [data.seam, data.spaceId, viewerIsNodeAdmin],
  );

  const settingsPort = useMemo(
    () => {
      if (!data.spaceId) return null;
      const port = settingsPortFromSeam(data.seam, data.spaceId, { signOut: signOutHere });
      const saveMenu = port.saveMenu;
      return {
        ...port,
        ...(saveMenu ? {
          saveMenu: async (...args: Parameters<typeof saveMenu>) => {
            const saved = await saveMenu(...args);
            data.refreshMenu();
            return saved;
          },
        } : {}),
      };
    },
    [data.seam, data.spaceId, data.refreshMenu, signOutHere],
  );
  const governancePort = useMemo(
    () => data.spaceId ? governancePortFromSeam(data.seam, data.spaceId) : null,
    [data.seam, data.spaceId],
  );

  // The credentials section's own adapter, built the same way and on the same
  // pair. It is a SECOND port rather than four more methods on the settings
  // one because `settings-credentials/` is a separate module meeting the shell
  // at its `sections` slot — the seam that lets two lanes mount into one screen
  // without editing each other's files.
  const credentialsPort = useMemo(
    () => (data.spaceId ? credentialsPortFromSeam(data.seam, data.spaceId) : null),
    [data.seam, data.spaceId],
  );
  const credentialsSharePort = useMemo(
    () => data.spaceId ? credentialsSharePortFromSeam(data.seam, data.spaceId) : undefined,
    [data.seam, data.spaceId],
  );
  // Service keys (TypeSafe, for ✦ Ask Jev) ride the same section; account-
  // scoped, so no space is bound.
  const serviceKeysPort = useMemo(() => serviceKeysPortFromSeam(data.seam), [data.seam]);
  // SC-5: the space's own credentials and the node's fallback policy. One
  // port for both sections, bound to the same (seam, space) pair.
  const spaceCredentialsPort = useMemo(
    () => (data.spaceId
      ? spaceCredentialsPortFromSeam(data.seam, data.spaceId, ownerRoleRef(), async () => (await fetchNodeClaim())?.mode ?? readCachedNodeClaim()?.mode ?? null)
      : null),
    [data.seam, data.spaceId],
  );
  // 282: node folder grants. Node-level, so no space is bound; null off-node.
  const filesystemAccessPort = useMemo(() => filesystemAccessPortFromSeam(data.seam), [data.seam]);
  /* §10.7: the member's own MCP tokens for external clients. Bound to the SEAM
     ALONE — no space id — because a token is node-level and carries a Space
     array; `mcp.tokens.*` takes no space in its path. */
  const mcpTokensPort = useMemo(() => data.seam.mcpTokens?.() ?? null, [data.seam]);
  const savedLoginsPort = useMemo(() => (data.spaceId ? data.seam.savedLogins?.(data.spaceId) ?? null : null), [data.seam, data.spaceId]);
  // W6: links from this space to the viewer's other spaces, on the same pair.
  const spaceLinksPort = useMemo(
    () => (data.spaceId ? spaceLinksPortFromSeam(data.seam, data.spaceId) : null),
    [data.seam, data.spaceId],
  );

  /* SHOULD THE FLOW OPEN ITSELF? Read ONCE PER `GateApp` MOUNT — which is
     keyed on `activeServer.id`, so a server switch re-asks and a SPACE switch
     deliberately does not. Never on a timer, and never again after the member
     has answered.

     THREE THINGS MUST BE TRUE BEFORE ANYONE IS INTERRUPTED, and each refusal
     below prevents a different way of being wrong. There must be an account
     (an unauthenticated shell has nobody to set up); the member must not have
     already said Later; and the node's own answer must be READABLE — a status
     that measured nothing is our instrumentation failing, not a member who
     skipped a step, and `shouldOfferSetup` refuses it for us.

     The read is fire-and-forget and its failure is SILENT here on purpose: if
     `credentials.status` refuses, the member simply is not interrupted, and
     the same refusal is stated in full the moment they open the flow from the
     account menu. A boot-blocking error card for a convenience would be the
     louder of two wrong answers. */
  useEffect(() => {
    if (setupOpen !== null) return;
    if (!credentialsPort || !authAccount) return;
    let live = true;
    void credentialsPort.load().then(
      (status) => {
        if (!live) return;
        const dismissed = readSetupDismissed(nodeKey, authAccount.handle);
        setSetupOpen(setupMayInterrupt && shouldOfferSetup(status, dismissed));
        setSetupNudge(setupNudgeOf(credentialSetupState(status)));
      },
      () => { if (live) setSetupOpen(false); },
    );
    return () => { live = false; };
  }, [credentialsPort, authAccount, nodeKey, setupOpen, setupMayInterrupt]);

  /* Re-read after the flow closes, so the menu row stops nagging the moment
     the member is actually finished. Read-only: it never re-opens the dialog
     — the member has just answered that question, and answering it for them
     again would be the loop this flow is built to avoid. */
  const refreshSetupNudge = useCallback(() => {
    if (!credentialsPort) return;
    void credentialsPort.load().then(
      (status) => setSetupNudge(setupNudgeOf(credentialSetupState(status))),
      () => undefined,
    );
  }, [credentialsPort]);

  // The branch-topology section for the shell's externally-owned `projects`
  // slot (seam Amendment 5). The spaceId is closed over HERE so the section's
  // port stays two reads and nothing else — the same host-wires-the-seam rule
  // the settings port follows.
  const branchesPort = useMemo<ProjectBranchesPort | null>(
    () =>
      data.spaceId
        ? {
            projects: () => data.seam.projects(data.spaceId!),
            branches: (projectId) => data.seam.projectBranches(projectId),
          }
         : null,
    [data.seam, data.spaceId],
  );

  const reasons = useMemo<DetailReasons>(
    () => ({
      presenceHollow: presenceHollowReason,
      versionHistory: 'Version history isn’t available yet.',
      provenanceHollow: authoredFromHollowReason,
      shareUnavailable: 'Sharing into a session isn’t available yet.',
      withdrawUnavailable: 'Withdrawing a handoff isn’t available yet.',
    }),
    [],
  );

  /* Palette data. Results search WHAT THE APP HAS READ (the hydrated kind
     caches) — honest scope for the fixture path; a seam-side text search is
     the upgrade path and this stays correct when it lands. */
  const paletteResults = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return [];
    const seen = new Set<string>();
    const out: EntitySummary[] = [];
    for (const row of allKinds()) {
      for (const item of data.rowsFor(row.kind)(undefined)) {
        if (seen.has(item.id)) continue;
        if (item.title.toLowerCase().includes(q)) {
          seen.add(item.id);
          out.push(item);
          if (out.length >= 12) return out;
        }
      }
    }
    return out;
  }, [paletteQuery, data.rowsFor]);

  const kbPlatform = keyboardRef.current?.getContext().platform ?? 'other';
  /* The viewer's recent project files (#1102's Recent source for files): ⌘K
     rows that open a read-only file tab in Work. Desktop only, like Work. */
  const recentFiles = useRecentProjectFiles(shell === 'mobile' ? null : viewerMemberId, data.spaceId);
  const projectNames = useProjectNames(data.seam, data.spaceId);
  const workBoard = data.seam.commands.workBoard;
  const paletteViews = useMemo<PaletteView[]>(
    () => withShortcutHints(kbPlatform, [
      /* D31: the three modes lead, in selector order. The Home dashboard and
         the old Work are retired on the desktop and have no row; `route:work`
         is Work, which is route-only (no MenuTarget names it). Its label is
         `VIEW_GROUP_LABEL`'s — one word for the mode in both doors. */
      ...(threeModes
        ? [
            { id: 'route:work', label: 'Work', glyph: <VectorIcon paths={VIEW_ART.workspace} /> },
            { id: 'view:craft', label: 'Craft', glyph: <VectorIcon paths={VIEW_ART.craft} /> },
            { id: 'route:observe', label: 'Observe', glyph: <VectorIcon paths={VIEW_ART.graph} /> },
            { id: 'view:settings', label: 'Settings', glyph: <VectorIcon paths={VIEW_ART.settings} /> },
            /* The graph is a page of Observe, and still found by its own name. */
            { id: 'view:graph', label: 'Graph', glyph: <VectorIcon paths={VIEW_ART.graph} /> },
          ]
        : [
            /* No Home row: the Home dashboard is removed on every desktop. */
            { id: 'route:work', label: 'Workspace', glyph: <VectorIcon paths={VIEW_ART.workspace} /> },
            { id: 'view:workspace', label: 'Work', glyph: <VectorIcon paths={VIEW_ART.workspace} /> },
            { id: 'view:graph', label: 'Graph', glyph: <VectorIcon paths={VIEW_ART.graph} /> },
          ]),
      { id: 'route:needs-you', label: 'Needs you', glyph: <VectorIcon paths={RAIL_BELL_ART} /> },
      ...(workBoard
        ? [
            { id: 'route:agents', label: AGENTS_TITLE.list, glyph: <VectorIcon paths={VIEW_ART.board} /> },
            /* The kind's own row, "Pull requests", is further down and opens the plain list. */
            { id: 'route:pull-requests', label: 'Pull requests by what they need', glyph: <VectorIcon paths={KIND_ART.pull_request} /> },
          ]
        : []),
      { id: 'view:channels', label: 'Channels', glyph: <VectorIcon paths={VIEW_ART.channels} /> },
      // Both rows are now MOUNTED views, so the palette offers them as live
      // destinations. A palette row for a ref that falls through to the
      // unbuilt-view card would be discovery pointing at a placeholder.
      { id: 'view:messages', label: 'Messages', glyph: <VectorIcon paths={VIEW_ART.messages} /> },
      { id: 'view:inbox', label: 'Inbox', glyph: <VectorIcon paths={VIEW_ART.inbox} /> },
      /* The rail's retired tools face was these screens' only door (task
         01a122ea-b5d9); the palette carries them now. */
      { id: 'view:files', label: 'Files', glyph: <VectorIcon paths={VIEW_ART.files} /> },
      { id: 'view:git', label: 'Git', glyph: <VectorIcon paths={VIEW_ART.git} /> },
      { id: 'view:help', label: 'Help', glyph: <VectorIcon paths={VIEW_ART.help} /> },
      ...allKinds()
        /* The channel kind's row would repeat "Channels": the view row above is its door. */
        .filter((row) => !row.kind.startsWith('c:') && row.kind !== CHANNEL_KIND)
        .map((row) => ({ id: `kind:${row.kind}`, label: row.labelPlural, glyph: <KindIcon kind={row.kind} /> })),
      /* The creation drafts and the help overlay, as rows: the palette is
         where a shortcut is discovered, so each carries its key. */
      ...(shell === 'mobile'
        ? []
        : [
            { id: 'new:tab', label: 'New tab', glyph: '＋' },
            ...NEW_KINDS.map(({ kind, label }) => ({ id: `new:${kind}`, label, glyph: <KindIcon kind={kind} /> })),
          ]),
      ...(workspacesCapable ? [{ id: 'workspace:switch', label: 'Switch workspace…', glyph: '◫' }] : []),
      { id: 'help:shortcuts', label: 'Keyboard shortcuts', glyph: '⌨' },
      ...recentFilePaletteViews(recentFiles, projectNames, paletteQuery),
    ]),
    [threeModes, shell, kbPlatform, workspacesCapable, recentFiles, projectNames, paletteQuery, workBoard],
  );
  const openPaletteView = useCallback((id: string) => {
    const [scope, ref] = id.split(':', 2) as [string, string];
    if (scope === 'route' && ref === 'work') {
      navStore.getState().navigate(WORK_VIEW);
    } else if (scope === 'route' && ref === 'observe') {
      navStore.getState().navigate(OBSERVE_VIEW);
    } else if (scope === 'route' && ref === 'needs-you') {
      navStore.getState().navigate(NEEDS_YOU);
    } else if (scope === 'route' && ref === 'agents') {
      navStore.getState().navigate(AGENTS_VIEW);
    } else if (scope === 'route' && ref === 'pull-requests') {
      navStore.getState().navigate({ view: 'agents', page: 'pull-requests' });
    } else if (scope === 'view' && ref === 'channels' && channelEntities[0]) {
      navigateTo({ type: 'entity', ref: channelEntities[0].id, kind: channelEntities[0].kind });
    } else if (scope === 'view') {
      navigateTo({ type: 'view', ref: ref as never });
    }
    if (scope === 'kind') navigateTo({ type: 'kind', ref });
    if (scope === 'new') commandSink.current(ref === 'tab' ? 'work.newTab' : 'work.create', ref === 'tab' ? undefined : ref);
    if (scope === 'help') setShortcutsOpen(true);
    // After the palette has closed and handed focus back, so the list keeps it.
    if (scope === 'workspace') setTimeout(() => commandSink.current('workspace.switcher'), 0);
    if (scope === FILE_PALETTE_SCOPE) {
      const file = parseFilePaletteRef(ref);
      /* Like an entity pick: outside Work the route carries it (Work opens
         `?fp=&f=` on mount); inside, it opens as a kept tab. */
      if (file && navStore.getState().view.view !== 'tabs') navStore.getState().navigate({ view: 'tabs', file });
      else if (file && viewerMemberId) openProjectFileInWorkspace(viewerMemberId, data.spaceId, file);
    }
    setPaletteOpen(false);
  }, [channelEntities, navigateTo, viewerMemberId, data.spaceId]);

  /* The resolved menu's groups are the tabs, with one route-only seat for the
     new Board — then split in two (task 01a0dc6d, owner-ruled 2026-09-26):
     the VIEWS of the space ride one segmented pill, every other group is an
     ordinary tab after it. The shipped result is exactly:
       [ Home | Work | Board | Graph ]  Craft  Settings  Help
     The partition is CLIENT-SIDE by group id and deliberately so: no
     MenuConfig change, no migration. A customized menu is never rewritten —
     a group id outside `VIEW_GROUP_ORDER` (renamed, custom, or the legacy
     `board`) simply stays a tab, and a view group a space removed is absent
     (but Observe and Settings, below). */
  const telemetry = data.seam.telemetry;
  const { viewTabs, shellTabs } = useMemo<{ viewTabs: ShellTab[]; shellTabs: ShellTab[] }>(
    () => {
      if (!threeModes) return legacyViewTabs(data.menu.config.groups);
      /* D31: Home, the old Work and the legacy Board leave the desktop; Board
         v2's seat is no longer appended. Their routes still decode (and
         redirect into Work, `workRedirectOf`). */
      const tabs: ShellTab[] = data.menu.config.groups
        .filter((group) => !RETIRED_GROUP_IDS.includes(group.id))
        .map((group) => ({ id: group.id, label: group.label }));
      /* WORK (tabs view, Spec A §2) — the route-only seat, client-added. */
      tabs.unshift({ id: WORKSPACE_TABS_TAB_ID, label: VIEW_GROUP_LABEL[WORKSPACE_TABS_TAB_ID]! });
      /* OBSERVE and SETTINGS are modes (R2-D2), so a menu that dropped their
         groups still has them: the seats are client-added, like Work's. Observe
         without its pages is only the graph, which a menu may leave out. */
      for (const id of telemetry ? [OBSERVE_GROUP_ID, SETTINGS_GROUP_ID] : [SETTINGS_GROUP_ID]) {
        if (!tabs.some((tab) => tab.id === id)) tabs.push({ id, label: VIEW_GROUP_LABEL[id]! });
      }
      const views = VIEW_GROUP_ORDER.flatMap((id) => {
        const tab = tabs.find((t) => t.id === id);
        return tab
          ? [{ ...tab, label: VIEW_GROUP_LABEL[id] ?? tab.label, glyph: <VectorIcon paths={VIEW_GROUP_ART[id]} size={14} /> }]
          : [];
      });
      /* Craft stays in `shellTabs` too, under its mode name: Work's rail draws
         it in its tools group (brief item 1), and the top bar filters the
         modes out of its own tab row. */
      const tools = tabs
        .filter((tab) => !VIEW_GROUP_ORDER.includes(tab.id) || tab.id === 'craft')
        .map((tab) => (tab.id === 'craft' ? { ...tab, label: VIEW_GROUP_LABEL.craft! } : tab));
      return { viewTabs: views, shellTabs: tools };
    },
    [data.menu.config, threeModes, telemetry],
  );
  /* Voice rooms are DYNAMIC rows with no menu item to match, so the group
     that hosts them (channels; `chats` in pre-125 menus) claims their entity
     targets here. */
  const conversationGroupId = useMemo(
    () => data.menu.config.groups.find((g) => g.id === 'channels' || g.id === 'chats')?.id ?? null,
    [data.menu.config],
  );
  /* A KIND'S MAP (`k/{slug}?mode=graph`): a screen of Work beside its lists, as
     the agents board is. Work's browser column has no room to draw one. */
  const onKindMap = navView.view === 'kind' && navView.mode === 'graph' && kindBySlug(navView.slug)?.list.map != null;
  const activeGroupId = useMemo(() => {
    /* Board v2 has no menu group — its tab is the client-appended seat, so it
       is claimed off the ROUTE, exactly as its screen mount is. */
    if (navView.view === 'boardV2') return BOARD_V2_TAB_ID;
    if (navView.view === 'tabs' || navView.view === 'needsYou' || navView.view === 'agents') return WORKSPACE_TABS_TAB_ID;
    if (navView.view === 'observe') return OBSERVE_GROUP_ID;
    /* A kind's list is Home's (Craft redesign §2): the rail opens it from any
       mode, and a kind Home's browser does not host yet keeps its own list
       screen — still under the Home mode, never a mode of its own. */
    if (threeModes && navView.view === 'kind') return WORKSPACE_TABS_TAB_ID;
    const direct = groupIdOfTarget(data.menu.config, activeTarget ?? null);
    if (direct) return direct;
    if (threeModes && activeTarget?.type === 'view' && activeTarget.ref === 'settings') return SETTINGS_GROUP_ID;
    if (threeModes && activeTarget?.type === 'view' && activeTarget.ref === 'graph') return OBSERVE_GROUP_ID;
    if (activeTarget?.type === 'entity' && voiceEntities.some((e) => e.id === activeTarget.ref)) {
      return conversationGroupId;
    }
    /* No group claims the target (e.g. Inbox, whose door is the bell): no
       tab reads current, and no rail pretends to contain it. */
    return null;
  }, [navView.view, data.menu.config, activeTarget, voiceEntities, conversationGroupId, threeModes]);
  const activeGroup = data.menu.config.groups.find((g) => g.id === activeGroupId) ?? null;
  /* The rail is the active tab's contents. A group that IS its own one screen
     (Graph, Settings, Files — single childless view item) draws no rail. */
  const railConfig = useMemo(
    () =>
      activeGroup && !isRaillessGroup(activeGroup)
        ? { ...data.menu.config, groups: [activeGroup] }
        : null,
    [data.menu.config, activeGroup],
  );
  /* THE LAST CRAFT (Subhang 2026-10-18): Craft on the rail reopens the craft
     and page you were last in, in this space, on this device. Nothing
     remembered, or the craft is gone, lands on the full-screen Crafts home.
     Pressed inside a craft it leads out of it, to all of them. */
  const lastCraftStoreKey = lastCraftKey(nodeKey, data.spaceId);
  useEffect(() => {
    if (navView.view !== 'craft') return;
    writeLastCraft(lastCraftStoreKey, navView.craftId ? { craftId: navView.craftId, pageId: navView.pageId } : null);
  }, [navView, lastCraftStoreKey]);
  const openCraftMode = useCallback(() => {
    const from = navStore.getState().view;
    const last = from.view === 'craft' ? null : readLastCraft(lastCraftStoreKey);
    const home = () => navigateTo({ type: 'view', ref: 'craft' as never });
    if (!last) return home();
    data.seam.entity(last.craftId).then(
      () => {
        /* A click elsewhere while the read was out wins. */
        if (navStore.getState().view !== from) return;
        navStore.getState().navigate({ view: 'craft', craftId: last.craftId, ...(last.pageId ? { pageId: last.pageId } : {}) });
      },
      (error: unknown) => {
        if (navStore.getState().view !== from) return;
        if ((error as { code?: unknown } | null)?.code !== 'not_found') {
          /* Unreadable for now, not gone: the craft says so and offers Retry. */
          navStore.getState().navigate({ view: 'craft', craftId: last.craftId });
          return;
        }
        writeLastCraft(lastCraftStoreKey, null);
        home();
      },
    );
  }, [lastCraftStoreKey, data.seam, navigateTo]);
  const openTab = useCallback(
    (id: string) => {
      if (id === 'craft') {
        openCraftMode();
        return;
      }
      if (id === BOARD_V2_TAB_ID) {
        /* Route-only destination — no MenuTarget exists for it, so it cannot
           go through `navigateTo` (which would refuse a target with no
           route). The store write IS the navigation; the router serializes
           `#/s/{s}/board-v2` from it. */
        navStore.getState().navigate({ view: 'boardV2' });
        return;
      }
      if (id === WORKSPACE_TABS_TAB_ID) {
        navStore.getState().navigate({ view: 'tabs' });
        return;
      }
      /* The legacy desktop has a Graph tab, not an Observe mode: there it still opens the graph. */
      if (id === OBSERVE_GROUP_ID && threeModes) {
        navStore.getState().navigate(OBSERVE_VIEW);
        return;
      }
      const group = data.menu.config.groups.find((g) => g.id === id);
      const target = group ? primaryTargetOfGroup(group) : id === SETTINGS_GROUP_ID ? { type: 'view' as const, ref: 'settings' as const } : null;
      if (target) navigateTo(target);
    },
    [data.menu.config, navigateTo, openCraftMode, threeModes],
  );
  /* The Workspace (tabs) view's handles — stable, so its context does not
     churn its runtime wiring on every GateApp render. */
  const openPaletteOverlay = useCallback(() => setPaletteOpen(true), []);
  const navigateRouteView = useCallback((view: NavView) => navStore.getState().navigate(view), []);
  /* OBSERVE: one set of readers for this Space, so the list of pages and the page beside it share every answer. */
  const observe = useMemo(() => (telemetry && data.spaceId ? observeReads(telemetry, data.spaceId as SpaceId) : null), [telemetry, data.spaceId]);
  const standingKnown = viewerIdentity !== null;
  const observeAccess = useMemo<ObserveAccess>(
    () => ({ spaceAdmin: standingKnown ? adminAccess.space : null, serverAdmin: standingKnown ? adminAccess.node : null }),
    [standingKnown, adminAccess.space, adminAccess.node],
  );
  const openObserve = useCallback((place: ObservePlace, sessionId?: string, how?: { replace: boolean }) => {
    /* The graph is a place of the menu, so it is remembered as one: coming back lands on it, as on the pages. */
    if (place === 'graph') return navigateTo({ type: 'view', ref: 'graph' });
    const view: NavView = { view: 'observe', page: place, ...(sessionId ? { sessionId: sessionId as EntityId } : {}) };
    if (how?.replace) navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
    else navigateRouteView(view);
  }, [navigateTo, navigateRouteView]);
  /* TALK, a page of it with reads and places of its own. */
  const talkPort = data.seam.talk;
  const talkOver = useMemo(() => (talkPort && data.spaceId ? talkReads(talkPort, data.spaceId) : null), [talkPort, data.spaceId]);
  const talkPlace = navView.view === 'observe' ? navView.talk : undefined;
  const openTalk = useCallback((place: TalkPlace, how?: { replace: boolean }) => {
    const view: NavView = { view: 'observe', page: 'talk', ...(Object.keys(place).length > 0 ? { talk: place } : {}) };
    if (how?.replace) navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
    else navigateRouteView(view);
  }, [navigateRouteView]);
  const talk = useMemo(() => (talkOver ? { reads: talkOver, place: talkPlace, open: openTalk, viewerId: viewerMemberId } : undefined), [talkOver, talkPlace, openTalk, viewerMemberId]);
  /* What a page of Observe names, a craft on the phone or a request in its bell, opens where this shell opens that kind.
     Who does not know the kind has it read once, and nothing changes until it is known: the address of an entity alone
     would show a card for "not built". */
  const openByKind = useCallback<OpenByKind>((id, kind, go = (open) => open()) => {
    const from = navStore.getState().view;
    withEntityKind(
      id as EntityId,
      (ref) => kind ?? detailOfRef.current(ref)?.kind,
      (ref) => data.seam.entity(ref).catch((error: unknown) => {
        noticeSink.current({
          id: 'observe-open', tone: 'warn', title: 'That could not be opened', body: `The server said: ${error instanceof Error ? error.message : String(error)}`, ttlMs: NOTICE_TTL_MS,
        });
        throw error;
      }),
      (ref, known) => {
        /* A click elsewhere while the read was out wins. */
        if (navStore.getState().view !== from) return;
        go(() => {
          if (threeModes && isWorkspaceKind(known)) navigateRouteView({ view: 'tabs', tab: ref });
          else if (threeModes && known === CRAFT_KIND) navigateRouteView({ view: 'craft', craftId: ref });
          else openEntityOnPhone(navigateTo, ref, known);
        });
      },
    );
  }, [data.seam, threeModes, navigateRouteView, navigateTo]);
  const openTaskList = useCallback(() => navigateTo({ type: 'kind', ref: DEFAULT_LEFT_KIND }), [navigateTo]);
  /* What else this Space has in the group of its menu that holds the graph: it stands under the graph in Observe's list. */
  const besideGraph = useMemo(
    () => (activeGroup ? rowsOfGroup(activeGroup) : []).flatMap(({ target, depth }): MenuRow[] => {
      const label = target.type === 'view' ? VIEW_PRESENTATION[target.ref]?.label : getKind(target.ref).labelPlural;
      return label && target.ref !== 'graph' ? [{ key: rowKeyOf(target), label, depth, open: () => navigateTo(target) }] : [];
    }),
    [activeGroup, navigateTo],
  );
  const observeScreen = (how: { phone?: boolean; withNav?: boolean }) => {
    if (navView.view !== 'observe') return null;
    if (!observe) return <LazyObserveUnserved onOpen={openObserve} />;
    return (
      <FramedObserveScreen
        key={data.spaceId}
        {...how}
        reads={observe}
        page={navView.page}
        sessionId={navView.sessionId}
        access={observeAccess}
        onOpen={openObserve}
        onOpenEntity={openByKind}
        onOpenTasks={openTaskList}
        talk={talk}
      />
    );
  };
  /* NEEDS YOU: the page behind the bell, over the same attention store. */
  const pickNeedsYou = useCallback((rootId: EntityId | null, how?: { replace: boolean }) => {
    const view: NavView = { view: 'needsYou', ...(rootId ? { rootId } : {}) };
    if (how?.replace) navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
    else navigateRouteView(view);
  }, [navigateRouteView]);
  /* The screen a request is answered on, from the bell and from the page. A craft opens as every link to one does. */
  const openRequestScreen = useCallback((view: NavView) => {
    if (view.view === 'craft' && view.craftId) openByKind(view.craftId, CRAFT_KIND);
    else navigateRouteView(view);
  }, [openByKind, navigateRouteView]);
  const needsYouDoors = useMemo<NeedsYouDoors>(() => ({
    openEntity: openByKind,
    openView: openRequestScreen,
    memberName: (id) => data.members.find((member) => member.id === id)?.displayName,
  }), [openByKind, openRequestScreen, data.members]);
  const needsYouScreen = navView.view === 'needsYou'
    ? <FramedNeedsYou key={data.spaceId} rootId={navView.rootId ?? null} onPick={pickNeedsYou} doors={needsYouDoors} />
    : null;
  /* THE AGENTS and the pull requests (2026-12-23): screens of Work, over one set of readers for this Space. */
  const agents = useMemo(() => (workBoard && data.spaceId ? workReads(workBoard, data.spaceId) : null), [workBoard, data.spaceId]);
  const { reconcileCommand } = data;
  const agentsDoors = useMemo<WorkDoors>(() => ({
    openEntity: openByKind,
    openPage: (page, sessionId) => navigateRouteView({ view: 'agents', page, ...(sessionId ? { sessionId: sessionId as EntityId } : {}) }),
    openSteps: observe ? (sessionId) => openObserve('agent', sessionId) : undefined,
    requests: needsYouDoors,
    bringBack: (id) => data.seam.commands.resume(id as EntityId, { clientMutationId: crypto.randomUUID() }).then(reconcileCommand),
    letGo: (id) => data.seam.commands.terminate(id as EntityId, { outcome: 'stop', clientMutationId: crypto.randomUUID() }).then(reconcileCommand),
  }), [openByKind, navigateRouteView, observe, openObserve, needsYouDoors, data.seam, reconcileCommand]);
  const agentsScreen = navView.view === 'agents' && agents ? (
    <FramedAgentsScreen key={data.spaceId} reads={agents} page={navView.page} sessionId={navView.sessionId} viewerId={viewerMemberId}
      who={`${nodeKey}.${data.spaceId ?? ''}.${viewerMemberId ?? ''}`} doors={agentsDoors} />
  ) : null;
  const agentsBoard = agents ? { open: () => navigateRouteView(AGENTS_VIEW), current: navView.view === 'agents' } : undefined;
  /* TM8 SYMPHONY, a page over the whole app: it has the window to itself, with a bar of its own (`symphony/SymphonyScreen`). */
  const symphonyNotice = useCallback((text: string) => notices.push({ id: `symphony:${Date.now()}`, tone: 'info', title: 'Task', body: text, ttlMs: 6000 }), [notices.push]); // eslint-disable-line react-hooks/exhaustive-deps
  const goInSymphony = useCallback<ComponentProps<typeof LazySymphonyScreen>['onGo']>((page, id, how) => {
    const view: NavView = { view: 'symphony', page, ...(id ? { id } : {}) };
    if (how?.replace) navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
    else navigateRouteView(view);
  }, [navigateRouteView]);
  /* From the bar into another Space, straight to what was pressed there. Its last place does not come back over it. */
  const enterSpace = useCallback((space: SpaceId, view: NavView) => {
    leaveSpaceContext();
    restoredSpace.current = space;
    navStore.getState().setSpace(space);
    navStore.getState().navigate(view);
    data.selectSpace(space);
  }, [leaveSpaceContext, data.selectSpace]); // eslint-disable-line react-hooks/exhaustive-deps
  const goSymphony = useCallback(() => navigateRouteView({ view: 'symphony', page: 'tasks' }), [navigateRouteView]);
  const symphonyScreen = navView.view === 'symphony' && agents && data.spaceId ? (
    <LazySymphonyScreen key={data.spaceId} page={navView.page} id={navView.id} reads={agents} doors={needsYouDoors} onGo={goInSymphony} onEnter={enterSpace} onBringBack={agentsDoors.bringBack}
      host={{ data, reasons, serverBaseUrl: activeServer.routeBaseUrl, viewerMemberId, onNotice: symphonyNotice }} />
  ) : null;
  /* HOME, on both shells: the readers of the Agents page and the doors of Needs you. */
  const home = useMemo<HomeGate>(() => ({
    agents,
    who: `${nodeKey}.${data.spaceId ?? ''}.${viewerMemberId ?? ''}`,
    viewerId: viewerMemberId,
    doors: needsYouDoors,
    ...(agents ? { openAgents: () => navigateRouteView(AGENTS_VIEW) } : {}),
  }), [agents, nodeKey, data.spaceId, viewerMemberId, needsYouDoors, navigateRouteView]);
  /* The phone's chat screen, over its Home. */
  const openChatScreen = useCallback(() => navigateRouteView({ view: 'home', root: { type: 'chats', threadId: null } }), [navigateRouteView]);
  /* Secure Vault's paste warning (vault/paste-warning.ts): the seam reports it and this shell shows it.
     It offers to open the vault only where the settings below mount a vault section. */
  useEffect(() => registerPasteWarningHost({
    push: notices.push,
    ...(data.spaceId && activeServer.id === LOCAL_SERVER.id
      ? { openVault: () => navigateRouteView({ view: 'settings', section: 'vault' }) }
      : {}),
  }), [notices.push, navigateRouteView, data.spaceId, activeServer.id]);
  /* The crafts of the Space, for their home and for the switcher in the bar, and the door into one of them. */
  const craftsSource = useMemo(() => craftsSourceFromSeam(data.seam, data.spaceId as SpaceId), [data.seam, data.spaceId]);
  const openCraft = useCallback(
    (craftId: EntityId) => navStore.getState().navigate({ view: 'craft', craftId }),
    [],
  );
  /* The viewer's open-craft tabs in the Craft top bar. */
  const openCraftsPort = useMemo(
    () =>
      !workspaceSpaceId || !viewerMemberId
        ? null
        : data.seam.craftWorkspaces
          ? serverOpenCraftsPort(data.seam.craftWorkspaces, workspaceSpaceId)
          : localOpenCraftsPort(craftTabsKey(nodeKey, workspaceSpaceId, viewerMemberId)),
    [data.seam.craftWorkspaces, nodeKey, workspaceSpaceId, viewerMemberId],
  );
  const craftSource = useMemo(
    () => craftSourceFromSeam(data.seam, data.spaceId as SpaceId, (patches) => reconcileCommand({ patches })),
    [data.seam, data.spaceId, reconcileCommand],
  );
  /* No craft ⇒ the Crafts home; otherwise exactly the craft and page asked for. */
  const navigateCraft = useCallback(
    ({ craftId, pageId }: CraftTarget) => {
      const view: NavView = { view: 'craft', ...(craftId ? { craftId } : {}), ...(craftId && pageId ? { pageId } : {}) };
      if (shell !== 'mobile' || !backTo(view)) navStore.getState().navigate(view);
    },
    [shell, backTo],
  );
  /** What the phone's header calls the craft, or the page of it, on the screen. The screen reads it, and tells. */
  const [phoneCraftTitle, setPhoneCraftTitle] = useState<string | null>(null);
  const craftNotice = useCallback(
    (text: string) =>
      notices.push({ id: `crf:${Date.now()}`, tone: 'info', title: 'Craft', body: text, ttlMs: 6000 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notices.push],
  );
  /* A product's full design on one page. */
  const openDesign = useCallback(
    (craftId: EntityId) => navStore.getState().navigate({ view: 'craft', craftId, design: true }),
    [],
  );
  /* The tm8 mark goes Home: on the desktop to the Workspace with no tab in front, and every tab kept. */
  const goHomeTarget = useCallback(() => {
    if (shell === 'mobile') return navigateTo(HOME_TARGET);
    if (viewerMemberId && data.spaceId) showWorkspaceHome(viewerMemberId, data.spaceId);
    navStore.getState().navigate(WORK_VIEW);
  }, [shell, navigateTo, viewerMemberId, data.spaceId]);
  const openInboxView = useCallback(() => navigateTo({ type: 'view', ref: 'inbox' }), [navigateTo]);

  /* Spec C (doc 01a1111d-589e): this window is a live Workspace instance that
     the human's own agents and CLI can drive through the node. The bridge owns
     the registered dialogs below; it never opens anything else. */
  useWorkspaceBridge({
    port: data.seam.workspaceBridge,
    spaceId: data.ready && data.spaceId ? data.spaceId : null,
    viewerId: viewerMemberId,
    view: navView.view,
    dialogs: {
      palette: { open: paletteOpen, setOpen: setPaletteOpen, available: true },
      prompts: { open: promptsOpen, setOpen: setPromptsOpen, available: true },
      agentTools: { open: setupOpen === true, setOpen: setSetupOpen, available: !!credentialsPort },
      newSpace: { open: newSpaceOpen, setOpen: setNewSpaceOpen, available: !!projectOnboardingPort },
      addServer: { open: addServerOpen, setOpen: setAddServerOpen, available: !!props.onAddServer },
    },
    otherModalOpen: launch.isModalOpen?.() ?? false,
    showWorkspace: () => navStore.getState().navigate({ view: 'tabs' }),
    titleOf: (entityId) => data.detailOf(entityId)?.title ?? undefined,
    notify: notices.push,
  });

  /*
   * D31 — RETIRED DESKTOP ADDRESSES LAND IN WORK.
   *
   * Home, the old Work (`/workspace`), Board, and — for kinds Work hosts —
   * `k/{slug}` and `e/{id}` are answered by ONE table, `workRedirectOf` in the
   * codec, and applied HERE because only here is the shell known: the phone
   * has its own Home and chat screen there and is never redirected. Every
   * redirect is a replace, so an old link leaves no back entry to bounce on.
   *
   * This also catches the in-app navigations that still say "old Work, then
   * push an entity" (`navigateTo(WORKSPACE_TARGET); nav.push(id)`): both
   * writes land before this effect runs, so the entity opens as a Work tab.
   */
  const desktopRedirect = useMemo<WorkRedirect | null>(() => {
    /* The legacy desktop keeps its old Work and Board, but not Home: the Home
       dashboard is removed (navigator design, decision 2), so `/home` and
       every stored or linked `dashboard` lands in Work on every desktop. */
    if (!threeModes && (shell === 'mobile' || navView.view !== 'home')) return null;
    const state = navStore.getState();
    const redirect = workRedirectOf({ ...routeOf(state), target: navView });
    if (!redirect?.onlyForWorkKinds) return redirect;
    /* `k/{slug}` and `e/{id}` move only when Work hosts the kind; the other
       kinds keep their screens. An entity whose kind is not read yet waits
       (the landing effect above is already reading it). */
    if (onKindMap) return null;
    if (navView.view === 'kind') return isWorkspaceKind(kindBySlug(navView.slug)?.kind) ? redirect : null;
    if (navView.view === 'entity') return isWorkspaceKind(data.detailOf(navView.entityId)?.kind) ? redirect : null;
    return null;
  }, [threeModes, shell, navView, onKindMap, data]);
  useEffect(() => {
    if (!desktopRedirect || !data.spaceId || !viewerMemberId) return;
    const state = navStore.getState();
    const browserKind = desktopRedirect.browserSlug ? (kindBySlug(desktopRedirect.browserSlug)?.kind ?? null) : null;
    queueWorkArrival(viewerMemberId, data.spaceId, {
      open: desktopRedirect.open,
      activate: desktopRedirect.activate,
      trail: desktopRedirect.trail,
      browserKind: isWorkspaceKind(browserKind) ? browserKind : null,
      chat: desktopRedirect.chat,
    });
    const to: NavView =
      desktopRedirect.to.view === 'tabs' && desktopRedirect.activate
        ? { view: 'tabs', tab: desktopRedirect.activate }
        : desktopRedirect.to;
    /* `hydrate` replaces the old panel params with none: they are tabs now. */
    navStore.getState().hydrate({ spaceId: state.spaceId, target: to, panels: emptyPanels() });
  }, [desktopRedirect, data.spaceId, viewerMemberId]);

  /* A CRAFT OPENS CRAFT MODE (task 01a14c16): every other kind opens as a
     Work tab, and the one kind Work leaves out has its own screen, so an
     `e/{id}` naming a craft — a link, a pasted URL, a Work tab's drill — lands
     there rather than on the legacy entity shell. A replace, like the Work
     redirect above, so Back does not bounce. The phone has no strip beside a
     craft, so what the strip holds is on the craft's own page there: the one
     under its list, `e/{id}?origin=crafts`, one press from the craft. */
  const craftEntityId =
    navView.view === 'entity' && data.detailOf(navView.entityId)?.kind === CRAFT_KIND && (threeModes || (shell === 'mobile' && !navView.origin))
      ? navView.entityId
      : null;
  useEffect(() => {
    if (!craftEntityId) return;
    const state = navStore.getState();
    state.hydrate({ spaceId: state.spaceId, target: { view: 'craft', craftId: craftEntityId }, panels: emptyPanels() });
  }, [craftEntityId]);

  /* D31 audit bug: Work was never remembered, so a reload or a space switch
     never came back to it. Every way into Work passes through this route. */
  useEffect(() => {
    if (navView.view === 'tabs' && data.spaceId) writeLastTarget(nodeKey, data.spaceId, WORK_PLACE);
    if (navView.view === 'observe' && data.spaceId) writeLastTarget(nodeKey, data.spaceId, OBSERVE_PLACE);
  }, [navView.view, nodeKey, data.spaceId]);

  /*
   * THE SHELL FORK. Chosen by pointer type and width, never by user agent —
   * `mobile/shell-for.ts` owns that predicate and is unit-tested away from the
   * DOM.
   *
   * It forks HERE, above the chrome and BELOW everything that decides where you
   * are. `navStore`, the codec and the browser history are already settled by
   * this point and are shared by both branches, which is the whole of "the
   * shell forks and the router does not": a link resolves to the same
   * `activeTarget` on a phone as on a desktop, and only the arrangement differs.
   *
   * Placed after the router mount effect deliberately — a fork above it would
   * give the two shells two mounts, and two mounts are two histories.
   */
  /* The workspace switcher sits in Home's switcher slot only (Craft redesign
     §2). An open flag with no switcher on screen would latch and pop it open
     the next time Home mounts it, so it never outlives the slot. Needs you and
     the agents board have no tabs, so there is no workspace to switch there. */
  const workspaceSwitcherShown = !threeModes || (activeGroupId === WORKSPACE_TABS_TAB_ID && navView.view !== 'needsYou' && navView.view !== 'agents' && !onKindMap);
  const workspaceSwitcherOpen = useStore(workspaceList, (s) => s.open);
  useEffect(() => {
    if (!workspaceSwitcherShown && workspaceSwitcherOpen) workspaceList.setState({ open: false });
  }, [workspaceSwitcherShown, workspaceSwitcherOpen, workspaceList]);
  /**
   * THE ONE SETTINGS MOUNT, for both shells. The desktop draws it in the
   * workspace; the phone draws the same element `stacked` (a grouped list,
   * then one section per screen) rather than a second wiring of the dozen
   * ports below, which would drift the first time a section was added.
   */
  function settingsPageFor({ framed, stacked, onOpenAppearance }: { framed: boolean; stacked: boolean; onOpenAppearance?: (() => void) | undefined }) {
    /* Node scope is `NodeAdminPage`'s, never this mount's. */
    if (!settingsPort || (navView.view === 'settings' && navView.scope === 'node')) return null;
    return (
      <SettingsPage
        /* `/settings/<section>` opens on that section — e.g. the Jev
           launch surface's "add your TypeSafe key" link lands on
           credentials. Keyed so arriving by a new address re-opens. */
        key={`${data.spaceId}:${accountId}:${navView.view === 'settings' ? `${navView.scope ?? 'personal'}:${navView.section ?? 'default'}` : 'default'}`}
        {...(navView.view === 'settings' && navView.section
          ? { initialSection: navView.section }
          : {})}
        port={settingsPort}
        admin={navView.view === 'settings' && navView.scope === 'space'}
        framed={framed}
        /* The phone's back verb leaves the section for the list, by address,
           so the system back gesture and the ‹ chevron agree. */
        {...(stacked ? {
          stacked: true,
          ...(onOpenAppearance ? { onOpenAppearance } : {}),
          onSectionClear: () => navigateRouteView({ view: 'settings', section: null,
            ...(navView.view === 'settings' && navView.scope === 'space' ? { scope: 'space' as const } : {}),
          }),
        } : {})}
        identity={viewerIdentity}
        onSectionChange={(section) => navigateRouteView({ view: 'settings', section,
          ...(navView.view === 'settings' && navView.scope === 'space' ? { scope: 'space' as const } : {}),
        })}
        onOpenSpaceAdmin={adminAccess.space ? () => navigateRouteView({ view: 'settings', scope: 'space', section: null }) : undefined}
        onOpenNodeAdmin={adminAccess.node ? () => navigateRouteView({ view: 'settings', scope: 'node', section: null }) : undefined}
        /* The Overview's server rows open their own node page. */
        onOpenNodeSection={adminAccess.node ? (section) => navigateRouteView({ view: 'settings', scope: 'node', section }) : undefined}
        nodeKey={nodeKeyOf(activeServer.routeBaseUrl)}
        /* W2 -> W1/W3: an axis write must reach the workspace's own
           pickers and board options; axis rows are not entities, so no
           event will do it. */
        onAxesChanged={data.refreshTaskAxes}
        /* G6: after a leave the viewer is no longer a member, so every
           read of this space refuses. Same pairing as every switch:
           leave the space context, THEN drop and move. */
        onLeftSpace={(spaceId) => {
          leaveSpaceContext();
          data.forgetSpace(spaceId);
        }}
        sections={
          credentialsPort || branchesPort || spaceCredentialsPort || spaceLinksPort || governancePort || mcpTokensPort || savedLoginsPort
            ? {
                connectors: <McpSettings />,
                ...(governancePort ? { kinds: <CustomKindsSettings
                  port={governancePort}
                  spaceName={data.spaces.find((space) => space.id === data.spaceId)?.name ?? 'Space'}
                  canCreate={adminAccess.space}
                /> } : {}),
                ...(spaceLinksPort
                  ? { 'space-links': <SpaceLinksSection port={spaceLinksPort} onOpen={openFromSettings} /> }
                  : {}),
                /* §4.2: the bridges' management home, on the seam's own
                   `commands.bridges` (absent on a seam without it, and the
                   shell then states the section is not mounted). */
                ...(data.seam.commands.bridges && data.spaceId
                  ? { bridges: <BridgesSection port={data.seam.commands.bridges} spaceId={data.spaceId} onOpen={openFromSettings} /> }
                  : {}),
                ...(mcpTokensPort ? { 'mcp-tokens': <McpTokensSection port={mcpTokensPort} /> } : {}),
                /* Secure vault: the viewer's saved website logins in this space
                   (466). Keyed on the space, so a switch drops an open form and
                   nothing read in one space is still on screen in the next. */
                ...(savedLoginsPort
                  ? { vault: <SavedLoginsSection key={data.spaceId} port={savedLoginsPort} /> }
                  : {}),
                ...(spaceCredentialsPort
                  ? {
                      /* Status only on the phone (mockup 01a14cc4): adding,
                         sharing and policy are desktop work. */
                      'space-credentials': <SpaceCredentialsSection port={spaceCredentialsPort} serverBaseUrl={activeServer.routeBaseUrl} onOpen={openFromSettings} statusOnly={stacked} />,
                      'node-credentials': <NodeCredentialsSection port={spaceCredentialsPort} />,
                      'filesystem-access': <FilesystemAccessSection port={filesystemAccessPort} />,
                    }
                  : {}),
                ...(branchesPort
                  ? { projects: <ProjectBranchesSection port={branchesPort} /> }
                  : {}),
                ...(credentialsPort
                  ? {
                      credentials: (
                        <CredentialsSection
                          port={credentialsPort}
                          sharePort={credentialsSharePort}
                          serviceKeysPort={serviceKeysPort}
                          serverBaseUrl={activeServer.routeBaseUrl}
                          /* Settings is the OTHER reader of the same
                             derivation. Without this, connecting GitHub
                             here left the account-menu nudge still
                             saying it was not connected until a reload.

                             DERIVED FROM THE VALUE IT HANDS OVER, never
                             re-read: `credentials.status` shells out on
                             the node once per provider, and a refresh
                             that called it again would double the cost
                             of every write on this screen. */
                          onStatusRead={(status) =>
                            setSetupNudge(setupNudgeOf(credentialSetupState(status)))
                          }
                        />
                      ),
                    }
                  : {}),
              }
            : undefined
        }
      />
    );
  }

  /** What the app shows an entity with inside Craft: beside a page on the desktop, as the page on the phone. */
  const craftPanelHost = { data, reasons, serverBaseUrl: activeServer.routeBaseUrl, viewerMemberId, onNotice: craftNotice };

  /**
   * WHAT ONLY THE ADDRESS NAMES, ON THE PHONE: Needs you; the agents board, with the pull requests beside it; Observe,
   * the desktop's own pages one at a time with the list of them as the first; and Craft, its home, a craft, or one of its
   * pages. Up swaps the page for the one above it, so the system Back still leaves honestly (CONTRACT §5 ruling 4).
   */
  function placedOnPhone(): PlacedScreen | null {
    const upTo = (label: string, view: NavView) =>
      ({ label, run: () => navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 })) });
    if (navView.view === 'needsYou') return { route: navView, title: 'Needs you', screen: needsYouScreen, up: null };
    if (navView.view === 'symphony' && symphonyScreen) return { route: navView, title: SYMPHONY_TITLE[navView.page], screen: symphonyScreen, up: null };
    if (navView.view === 'agents' && agents) return { route: navView, title: AGENTS_TITLE[navView.page], screen: agentsScreen, up: null };
    if (navView.view === 'observe') {
      const title = navView.page ? pageOf(navView.page).title : 'Observe';
      const up = insideTalk(navView.talk).length > 0 ? upTo('Up to Talk', TALK_VIEW) : navView.page ? upTo('Up to Observe', OBSERVE_LIST) : null;
      return { route: navView, title, screen: observeScreen({ phone: true }), up };
    }
    if (navView.view !== 'craft') return null;
    const { craftId, pageId } = navView;
    if (!craftId) {
      const home = <CraftsHome source={craftsSource} onOpenCraft={openCraft} doors={needsYouDoors} onNotice={craftNotice} />;
      return { route: navView, title: VIEW_PRESENTATION.craft.label, screen: home, up: null };
    }
    return {
      route: navView,
      title: phoneCraftTitle ?? VIEW_PRESENTATION.craft.label,
      screen: (
        <PhoneCraft
          key={craftId}
          seam={data.seam}
          source={craftSource}
          craftId={craftId}
          pageId={pageId}
          viewerId={data.viewerActor?.id}
          panelHost={craftPanelHost}
          chatHost={{
            spaceId: data.spaceId as SpaceId, nodeKey, bridge: chatBridge, skillOptions: data.skillOptions,
            viewerName: data.viewerActor?.displayName, viewerId: data.viewerActor?.id,
          }}
          onNavigate={navigateCraft}
          onOpenEntity={openByKind}
          onOpenOwnPage={(id) => navigateTo({ type: 'kind', ref: CRAFT_KIND }, { open: id })}
          onTitle={setPhoneCraftTitle}
          onNotice={craftNotice}
        />
      ),
      up: pageId ? upTo('Up to the craft', { view: 'craft', craftId }) : upTo('Up to Crafts', { view: 'craft' }),
    };
  }

  if (shell === 'mobile' && data.spaceId) {
    /* `data-shell` MARKS THE ROOT SO THE PHONE CAN DECLINE THE ZOOM LEVER.
       `app.css` puts `zoom: 1.1` on every `.cv2-root` — a user-ruled taste
       experiment for a desktop window, and wrong at 390px, where it spends a
       tenth of the viewport and makes the frame's own `100dvh` render taller
       than the screen. `mobile-chrome.css` resets it on this attribute alone
       (owner ruling: scoped off the phone, NOT removed — the desktop shell and
       its `calc(100vh / 1.1)` reciprocal are untouched). A marker rather than a
       `:has()` selector because a `:has()` that stops matching fails silently
       back to a zoomed phone. */
    return withPendingForms(
      <div className="cv2-root" data-shell="mobile" data-theme={theme === 'dark' ? 'dark' : undefined}>
        <MobileShell
          data={data}
          spaceId={data.spaceId}
          activeTarget={activeTarget}
          navigateTo={navigateTo}
          openEntity={openOnScreen}
          serverBaseUrl={activeServer.routeBaseUrl}
          reasons={reasons}
          onNotice={notices.push}
          nodeKey={nodeKey}
          /* THE SAME BRIDGE THE DESKTOP HOME GETS, and its absence here was the
             phone reproducing the exact defect `chatBridge`'s own docblock was
             written for: "without this bridge the shipped home rendered a
             disabled composer blaming the node for operations it serves." The
             desktop took that fix at both of its mount sites; this third one,
             added later by the mobile lane, never did. Two amber refusals and a
             dead Send on the phone's default screen — none of it true, on a
             node that serves both operations. */
          chatBridge={chatBridge}
          /* Settings on the phone (audit E1): the desktop's own mount, drawn
             stacked. Node admin keeps the refusal card — it is a node
             operator's console, not something done from a phone. */
          settingsScreen={
            activeTarget?.type === 'view' && activeTarget.ref === 'settings'
              ? (openAccount) => settingsPageFor({ framed: false, stacked: true, onOpenAppearance: openAccount })
              : null
          }
          onOpenObserve={() => navigateRouteView(OBSERVE_LIST)}
          onOpenNeedsYou={() => navigateRouteView(NEEDS_YOU)}
          onOpenView={openRequestScreen}
          home={{ gate: home, chatOpen: navView.view === 'home' && navView.root?.type === 'chats', openChat: openChatScreen }}
          agentsBoard={agentsBoard}
          symphony={agents ? { open: goSymphony, current: navView.view === 'symphony' } : undefined}
          placed={placedOnPhone()}
          openByKind={openByKind}
          {...(viewerMemberId ? { viewerMemberId } : {})}
          {...(data.spaces.find((sp) => sp.id === data.spaceId)?.name
            ? { spaceLabel: data.spaces.find((sp) => sp.id === data.spaceId)?.name }
            : {})}
          /* DEF-003 — THE ACCOUNT AFFORDANCE'S INPUTS.
             The phone had no way to sign out, switch space or change theme,
             because `AccountMenu` and `SpaceSwitcher` are mounted on the
             DESKTOP branch below and nowhere else. The phone gets the same
             VERBS through its own arrangement (a sheet, not an anchored
             popover) rather than a second copy of the desktop's chrome.

             `onSelectSpace` carries the whole pairing — leave the space
             context, THEN select — because that ordering is the privacy-lane
             invariant recorded at the `SpaceSwitcher` mount below, and an
             invariant with two spellings is an invariant with one bug. */
          viewerActor={data.viewerActor}
          spaces={data.spaces}
          onStepUp={stepUpTo}
          onBack={goBack}
          onReplace={replaceTo}
          onSelectSpace={(id) => {
            leaveSpaceContext();
            data.selectSpace(id);
          }}
          theme={theme}
          onThemeChange={setTheme}
          stylePicker={
            <StylePicker seam={data.seam} spaceId={data.spaceId || null} members={data.members} variant="sheet" />
          }
          /*
           * DEF-004 — THE LAUNCH FLOW, HANDED TO THE PHONE.
           *
           * The identical set this component already passes three times on the
           * desktop branch below (WorkspaceView, EntityView). The
           * phone branch had none of them, so `EntityView`'s launch port never
           * received `onFullOptions`, a row's `Run ▸` had no sheet to open, and
           * `launchSubjectId` was never set on the one screen a phone can
           * launch from. Not a workspace problem: EVERY phone route missed it.
           *
           * `onSpawn` IS DELIBERATELY NOT AMONG THEM, and that is the one place
           * this fork cannot be a copy. The desktop's spawn handler ends
           * `navigateTo(WORKSPACE_TARGET); nav.push(sessionId)` — and the
           * workspace is refused forever on a phone, so reusing it would land
           * a viewer who just launched a session on the "no phone layout" card,
           * with the session they started nowhere in sight. The phone's answer
           * to "where does a launch go" is below, in `onLaunchSubmit`'s own
           * arrival, and it goes to a screen this shell actually has.
           */
          onLaunchOpen={(id) => launch.open(id)}
          /* The Chat verb — it opens the slot, which the phone draws as a
             full-screen sheet (entity chat §3.1). */
          onChatAbout={openChatAbout}
          launchSubjectId={launch.subjectId}
          launchRefusal={launchRefusal}
          launchInFlight={launching}
          onLaunchCancel={() => {
            setLaunchRefusal(null);
            launch.close();
          }}
          onLaunchSubmit={submitLaunch}
          onLaunchDispatch={submitDispatch}
          notices={
            <NoticeHost notices={notices.notices} onDismiss={notices.dismiss}>
              {workspacePromptsEl}
            </NoticeHost>
          }
        />
        <AttentionUndoToast />
        <StyleEditorHost seam={data.seam} spaceId={data.spaceId || null} members={data.members} />
      </div>
    );
  }

  /**
   * A HELD JOIN CODE TAKES THE WHOLE SCREEN, ahead of the workspace and ahead
   * of every boot state — including "this node has no spaces", which is
   * precisely the state a first-time invitee is in and the one place a spinner
   * or an error card would strand them.
   *
   * After every hook above, so hook order is identical on both branches;
   * `JoinScreen` owns its own state and does its own reads.
   */
  /* A boot error the reader must see. A node that is only warming up (busy, or
     not answering for less than the warm-up grace) keeps the ordinary loading
     screen instead of the outage card; see `boot-warmup.ts`. */
  const bootBlocking = data.bootError !== null && !data.bootWarming;

  if (joinCode !== null) {
    return (
      <div className="cv2-root" data-theme={theme === 'dark' ? 'dark' : undefined}>
        <JoinScreen
          code={joinCode}
          onPreview={(code) => data.seam.previewInvite(code)}
          // Offered only when somebody is actually signed in — `redeem_invite`
          // requires an identity, so with no account there is nothing to click
          // and the screen names the missing step instead.
          {...(authAccount
            ? {
                onRedeem: (code: string, spacePassword?: string) =>
                  data.seam.commands.redeemInvite({
                    code,
                    clientMutationId: newJoinMutationId(),
                    ...(spacePassword ? { spacePassword } : {}),
                  }),
                // Bridges D60: a pinned invite makes the member; the number
                // links when they send this code from it, in the group.
                onBeginLink: (provider: string) =>
                  data.seam.commands.beginBridgeLink(provider as BridgeProvider),
              }
            : {})}
          onJoined={(spaceId) => {
            clearPendingJoin();
            // A FULL RELOAD, not a state flip — and until 01a0baf5 the line
            // here said so while doing the opposite. `location.assign` to a
            // url that differs only in its FRAGMENT does not reload anything,
            // and `capturePendingJoin` has already stripped the path to `/`,
            // so a successful join left the viewer staring at a disabled
            // "Joining…" button over a membership that had already committed.
            // `arriveInSpace` sets the address and then loads it. See
            // `join/arrive.ts` for the measurement.
            arriveInSpace(spaceId);
          }}
          onDismiss={() => {
            clearPendingJoin();
            setJoinCode(null);
          }}
        />
      </div>
    );
  }

  /* THE STATUS STRIP (task 01a0dc78): host metrics + live sessions and
     chats. The lead slot is the attention segment's seat (task 01a0dc79-0015).
     Rendered in ONE place per bar — never both. */
  const statusStrip = (placement: 'row' | 'bar') =>
    data.spaceId ? (
      <StatusStrip
        seam={data.seam}
        spaceId={data.spaceId as SpaceId}
        placement={placement}
        leadSlot={
          /* Attention v2 (chapter 4): `! mine · all` and the one list, read
             from the shell's attention store. */
          <AttentionTopSegment
            onOpenEntity={(id) => {
              navigateTo(WORKSPACE_TARGET);
              nav.push(id as EntityId);
            }}
            onOpenView={openRequestScreen}
            {...(navView.view === 'needsYou' ? {} : { pageHref: build(defaultRoute(data.spaceId, NEEDS_YOU)).hash })}
          />
        }
      />
    ) : null;

  /* The space switcher and account menu ELEMENTS, built once and mounted by
     whichever chrome is up: the top bar, or the Workspace view's own left
     header and rail (Spec A §2–§4), which renders without the top bar. */
  const switcherEl = (
    <SpaceSwitcher
      servers={props.servers ?? [activeServer]}
      activeServerId={activeServer.id}
      spaces={data.spaces}
      activeSpaceId={(data.spaceId as SpaceId) || null}
      collapsed={false}
      onSelectServer={(id) => {
        leaveSpaceContext();
        resetAddress();
        props.onSelectServer?.(id);
      }}
      onSelectSpace={(id) => {
        leaveSpaceContext();
        data.selectSpace(id);
      }}
      onAddServer={props.onAddServer ? () => setAddServerOpen(true) : undefined}
      onAddSpace={projectOnboardingPort ? () => setNewSpaceOpen(true) : undefined}
    />
  );
  const workspaceSwitcherEl = workspaceSpaceId ? (
    <WorkspaceSwitcher
      store={workspaceList}
      spaceId={workspaceSpaceId}
      manage={data.seam.workspaceBridge?.manage}
      notify={(title) => notices.push({ id: 'workspace-manage', tone: 'info', title, body: '', ttlMs: NOTICE_TTL_MS })}
    />
  ) : null;
  /* THE MODE-AWARE SWITCHER SLOT (Craft redesign §2): the header reads
     space · mode · switcher, and the switcher is the current mode's own —
     Home switches workspaces, Craft switches crafts. One table, keyed by the
     mode's group id; a mode with no row (Observe, Settings) draws none. */
  /* Craft's switcher + the viewer's open-craft tabs (doc 01a1255d §3). */
  const craftSwitcherEl: ReactNode = workspaceSpaceId ? (
    <CraftHeaderSwitcher
      source={craftsSource}
      openCrafts={openCraftsPort}
      currentCraftId={navView.view === 'craft' ? navView.craftId ?? null : null}
      onOpenHome={() => navigateCraft({})}
      onOpenCraft={openCraft}
      openTabs={!isPinnedRailEnabled()}
      onNotice={craftNotice}
    />
  ) : null;
  const modeSwitcherEl: ReactNode = threeModes
    ? (({ [WORKSPACE_TABS_TAB_ID]: workspaceSwitcherShown ? workspaceSwitcherEl : null, craft: craftSwitcherEl } as Record<string, ReactNode>)[activeGroupId ?? ''] ?? null)
    : workspaceSwitcherEl;
  const accountEl =
    authAccount && data.viewerActor ? (
      <AccountMenu
        actor={data.viewerActor}
        onOpenSpaceAdmin={adminAccess.space ? () => navigateRouteView({ view: 'settings', scope: 'space', section: null }) : undefined}
        onOpenNodeAdmin={adminAccess.node ? () => navigateRouteView({ view: 'settings', scope: 'node', section: null }) : undefined}
        theme={theme}
        onThemeChange={setTheme}
        stylePicker={
          <StylePicker seam={data.seam} spaceId={data.spaceId || null} members={data.members} />
        }
        agentToolsNudge={setupNudge}
        {...(credentialsPort ? { onOpenAgentTools: () => setSetupOpen(true) } : {})}
        /* R21 — THE UTILITY GROUP, and it is wired ONLY for the current
           bar. On the legacy bar these three verbs are still in the row
           itself, and handing them to the menu as well would draw every
           one of them twice. One control, one home, in both bars. */
        {...(LEGACY_BAR
          ? {}
          : {
              onOpenInbox: () => navigateTo({ type: 'view', ref: 'inbox' }),
              onOpenPrompts: () => setPromptsOpen(true),
              utilityRows: (
                <>
                  {data.spaceId ? (
                    <CopyLinkControl
                      className="auth-menu__row auth-menu__row--live"
                      spaceId={data.spaceId}
                      target={activeTarget ?? WORKSPACE_TARGET}
                      openEntity={openOnScreen}
                      {...(workspaceShareRoute ? { routeView: workspaceShareRoute } : navView.view === 'observe' || navView.view === 'needsYou' || navView.view === 'agents' ? { routeView: navView } : {})}
                    />
                  ) : null}
                  {/* THE ROLLBACK, and the only control that performs
                      it. Deliberately the last row of the group and
                      deliberately plain: it is an escape hatch for one
                      release, not a feature. */}
                  <button
                    type="button"
                    className="auth-menu__row auth-menu__row--live"
                    data-testid="use-previous-topbar"
                    title="Go back to the previous top bar on this device"
                    onClick={() => {
                      setTopBarVersion('legacy');
                      window.location.reload();
                    }}
                  >
                    <span className="auth-menu__glyph" aria-hidden>
                      ↩
                    </span>
                    Use the previous top bar
                  </button>
                </>
              ),
            })}
      />
    ) : undefined;

  /* THE APP FRAME (chat + Observe shell alignment): on the three-mode
     desktop every screen that is not Work renders inside Work's chrome — the
     left header and icon rail — and the top bar is not drawn. The legacy bar
     (the rollback) and a boot that never became ready keep the top bar. */
  const framed = threeModes && !LEGACY_BAR && data.ready && !!data.spaceId;
  /* TM8 Symphony has the window to itself from the first moment, also while a Space is still being read.
     A Space that cannot be opened says why on its card, with the app's own bar over it as the way out. */
  const bootFailed = bootBlocking && !data.ready;
  const inSymphony = navView.view === 'symphony' && !bootFailed;
  const onGraph = activeTarget?.type === 'view' && activeTarget.ref === 'graph' && navView.view !== 'newSession' && navView.view !== 'boardV2';
  /* A Space may have put more than the graph into that group of its menu. Those screens are Observe's too. */
  const observing = onGraph || (activeGroupId === OBSERVE_GROUP_ID && navView.view !== 'newSession');
  /* The pages of Observe, beside each of them. The graph's own controls need the column, so there they are one row. */
  const observeNavEl = framed && observing && observe ? (
    <ObserveNav
      reads={observe}
      access={observeAccess}
      current={navView.view === 'observe' ? navView.page ?? 'overview' : onGraph ? 'graph' : rowKeyOf(activeTarget)}
      more={besideGraph}
      onOpen={openObserve}
      folded={onGraph}
    />
  ) : null;
  const frameTitle =
    (activeGroupId ? VIEW_GROUP_LABEL[activeGroupId] ?? activeGroup?.label : undefined) ??
    (activeTarget?.type === 'view' ? FRAME_VIEW_TITLE[activeTarget.ref] : undefined) ??
    (navView.view === 'newSession' ? 'New session' : navView.view === 'boardV2' ? 'Board' : 'tm8');
  const goToWork = () => navStore.getState().navigate(WORK_VIEW);
  const menuRailEl = railConfig ? (
    <MenuRail
      config={railConfig}
      /* In the frame's panel the column IS the panel: never folded to icons. */
      collapsed={framed ? false : menuCollapsed}
      onToggle={() => setMenuCollapsed((c) => !c)}
      activeTarget={activeTarget}
      onNavigate={navigateTo}
      presentKind={presentKind}
      /* Live voice rooms hang beneath the conversation cluster —
         `channels` since 125, `chats` in pre-125 hand-edited menus. */
      dynamicGroups={{ channels: voiceGroup, chats: voiceGroup }}
    />
  ) : null;

  /* SETTINGS in the frame (R2-D3/D4): one nav for personal, space admin and
     node admin in the panel; the section body fills the content. */
  const settingsFramed = framed && activeTarget?.type === 'view' && activeTarget.ref === 'settings' && !!settingsPort;
  const settingsNavEl = settingsFramed ? (
    <FrameNav
      label="Settings"
      filterPlaceholder="Filter settings"
      variant="settings"
      groups={settingsNavGroups(adminAccess)}
      current={navView.view === 'settings' ? settingsNavKeyOfRoute(navView) : settingsNavKeyOfRoute({ section: null })}
      onSelect={(key) => {
        const target = settingsNavTargetOfKey(key);
        if (!target) return;
        navigateRouteView(target.scope === 'node'
          ? { view: 'settings', scope: 'node', section: target.section }
          : { view: 'settings', section: target.section });
      }}
    />
  ) : null;

  /* The craft's chats and sessions fill the second panel. */
  const craftFramed = framed && activeTarget?.type === 'view' && activeTarget.ref === 'craft';
  /* THE PINNED-ONLY RAIL (task 01a14a17-34f6): Craft draws Work's shell. The
     panel is the craft's chats and sessions while a craft is open. The Crafts
     home is FULL-SCREEN (Subhang 2026-10-18): no second panel beside it — a
     "Craft chats" shell with nothing selected read as half empty. The band
     still leads with the crafts ▾ switcher. */
  const craftPinned = craftFramed && isPinnedRailEnabled();
  const craftPanel = craftFramed && navView.view === 'craft' && navView.craftId ? 'host' : null;

  const workspaceGate: WorkspaceGateHandles = {
    data,
    reasons,
    serverBaseUrl: activeServer.routeBaseUrl,
    viewerMemberId,
    onNotice: notices.push,
    openPalette: openPaletteOverlay,
    navigateTo,
    navigateView: navigateRouteView,
    goHome: goHomeTarget,
    ...(agents ? { goSymphony } : {}),
    openInbox: openInboxView,
    viewTabs,
    shellTabs,
    home,
    agentsBoard,
    atViewRoot: !(threeModes && (navView.view === 'kind' || navView.view === 'needsYou' || navView.view === 'agents' || (navView.view === 'craft' && navView.craftId !== undefined))),
    activeViewTabId: activeGroupId,
    activeScreenRef: activeTarget?.type === 'view' ? activeTarget.ref : null,
    atNeedsYou: navView.view === 'needsYou',
    onSelectViewTab: openTab,
    switcherSlot: switcherEl,
    modeSwitcherSlot: modeSwitcherEl,
    accountSlot: accountEl,
  };

  return withPendingForms(
    /* `shell-scope` is the height link, not a style hook: it hands `.shell-root`
       a containing block that is exactly the viewport, so the shell can size
       with a percentage instead of a viewport unit. Chrome and Safari disagree
       about what `vh` means inside `zoom` and agree about what `%` means — see
       the table over `.cv2-root.shell-scope` in shell.css. It rides beside
       `cv2-root` rather than on it because `cv2-root` is re-opened as a theme
       scope INSIDE this shell, where a 100% height would be wrong. */
    <div
      className="cv2-root shell-scope"
      data-theme={theme === 'dark' ? 'dark' : undefined}
    >
      <div className="shell-root">
        {desktopRedirect && !(data.authRequired || bootBlocking) ? (
          /* D31: a retired address is redirecting into Work this frame; the
             retired screen is never mounted on the way. A boot that failed
             never resolves the redirect (it waits on the viewer), so it falls
             through to the boot cards below — bare /home is still the
             default address, so a sign-in lands there routinely. */
          <BootLoader label="opening the workspace" />
        ) : navView.view === 'tabs' && (data.ready || !(data.authRequired || bootBlocking)) ? (
          /* WORK (tabs view, Spec A §2–§3): full-bleed, and the ONLY view
             that renders WITHOUT the top bar — its own left header and rail
             carry the view selector, space switcher, palette and account. */
          /* The store is keyed by (viewer, space), so it mounts only once
             the viewer is known — the identity read lands after `ready`, and
             mounting earlier would swap stores under the first clicks. */
          data.ready && data.spaceId && viewerMemberId ? (
            <CatchBoundary label="view">
              <TabWorkspaceView
                viewerId={viewerMemberId}
                spaceId={data.spaceId}
                {...(navView.tab ? { routeTab: navView.tab } : {})}
                {...(navView.file ? { routeFile: navView.file } : {})}
                gate={workspaceGate}
              />
            </CatchBoundary>
          ) : (
            <BootLoader label="loading Home" />
          )
        ) : (
        <>
        {/* D31: Work is the landing, so a boot that fails (sign-in, a refused
            Space, an unreachable node) on the Work route lands here, where
            the honest boot cards are. */}
        {framed || inSymphony ? null : <TopBar
          /* ONE ROW (owner, 2026-09-26): on the current bar the status strip
             is the right zone's lead, and the tabs move left beside the
             switcher. The legacy bar ignores the slot. */
          statusSlot={LEGACY_BAR ? undefined : statusStrip('bar')}
          /* R1 (2026-08-15): the identity block lives in the TOP ROW now.
             Still ONE control — the single-home rule holds, only the address
             changed; the old read-only server label is not restored. The
             invariant on onSelectServer (privacy-lane agreement, 2026-08-15):
             leaveSpaceContext THEN resetAddress, together, in this order,
             wherever this control lives. */
          switcherSlot={switcherEl}
          workspaceSwitcherSlot={modeSwitcherEl}
          /* R2: the menu's groups, as tabs. */
          viewTabs={viewTabs}
          tabs={threeModes ? shellTabs.filter((tab) => !VIEW_GROUP_ORDER.includes(tab.id)) : shellTabs}
          activeTabId={activeGroupId}
          onSelectTab={openTab}
          /* Revision 13: no group owns `dashboard`, so no tab leads back to
             the conversation surface — the MARK does. Not an extra door: the
             tab it replaces was retired in the same change. */
          onGoHome={goHomeTarget}
          onOpenInbox={() => navigateTo({ type: 'view', ref: 'inbox' })}
          accountInitial="A"
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenPrompts={() => setPromptsOpen(true)}
          // D1: theme's one home is the account menu. No tab-bar toggle.
          onOpenAccount={toggleTheme}
          // T3-3, user-ordered 2026-07-29: the real account menu — signed-in
          // name, theme, sign-out — replaces the avatar ONCE THERE IS AN
          // ACCOUNT. Undefined otherwise, so a GateApp rendered without an
          // AuthGate (every existing test) keeps the avatar fallback and its
          // behaviour is unchanged.
          /* COPY LINK — the affordance that makes the routing usable by a
             person. The app has been addressable since the router mounted and
             offered its address to nobody; this is where a viewer gets it.

             It names WHAT IS ON SCREEN: the active target, plus the entity open
             on that screen if there is one, so a link to a task you are reading
             reopens that task rather than the list it came from. `openOnScreen`
             already existed for the reverse direction (drill in, address
             updates) and is the same fact read the other way.

             Rendered only with a Space, because a link with no Space addresses
             nothing — `copyLinkUrl` would return null and the control would be
             a button that cannot perform, which is the shape this codebase
             refuses everywhere else. */
          /* Only the LEGACY bar draws this; the current bar hosts copy-link
             as a row in the account menu. Passing it to both is harmless —
             `SpaceTabBar` renders `shareSlot` only when it is also hosting the
             other utilities — but it is passed conditionally anyway, so the
             intent is readable rather than inferred from another file. */
          shareSlot={
            data.spaceId ? (
              <CopyLinkControl
                spaceId={data.spaceId}
                target={activeTarget ?? WORKSPACE_TARGET}
                openEntity={openOnScreen}
              />
            ) : undefined
          }
          accountSlot={accountEl}
        />}

        {/* The legacy bar has no seat for the strip, so it keeps its own row. */}
        {LEGACY_BAR && !inSymphony ? statusStrip('row') : null}

        <FramedBody
          framed={framed && !symphonyScreen}
          gate={workspaceGate}
          spaceId={data.spaceId}
          viewerId={viewerMemberId}
          title={frameTitle}
          /* Observe's list has the rows of its menu group too, so it comes before a group's rail. */
          panel={(onGraph ? observeNavEl && 'host' : observeNavEl) ?? (railConfig ? menuRailEl : settingsNavEl ?? craftPanel ?? (onGraph || needsYouScreen ? 'host' : null))}
          panelHead={onGraph ? observeNavEl : null}
          strip={onGraph}
          goToWork={goToWork}
          /* CRAFT PHASE 1 (design doc 01a1465d-a2b7 §9): `CraftSidePanel` is a
             working surface, not a list, so it keeps its own column and the
             merged navigator starts as the 48px strip beside it — Craft looks
             exactly as it does today. Phase 2 puts the craft's pages and
             chats in the slot and is explicitly out of scope. */
          /* Every screen sits in Work's shell; the modes below only name themselves. */
          {...(isPinnedRailEnabled() ? { pinnedMode: 'screen' } : {})}
          {...(craftFramed ? { panelPlacement: 'column' as const, navCollapsedDefault: true } : {})}
          {...(settingsFramed ? { pinnedMode: 'settings' } : {})}
          {...(observing ? { pinnedMode: 'graph' } : {})}
          {...(craftPinned ? { pinnedMode: 'craft' } : {})}
          {...(needsYouScreen ? { pinnedMode: 'needs-you' } : {})}
          /* Four columns need the width, so the board has no panel beside it, as the Crafts home has none. */
          {...(navView.view === 'agents' ? { pinnedMode: 'agents' } : {})}
          {...(onKindMap ? { pinnedMode: 'kind-map' } : {})}
        >
        <div className="shell-body">
          {/* THE CHAT SLOT's interim host (entity chat §3.1): a sheet from the
              right over any surface that does not host the slot in its own
              layout — see `surfaceHostsChatSlot`. Fixed-position, so where it
              sits in this tree does not matter. */}
          {data.ready ? (
            <EntityChatDock {...chatSlotProps} />
          ) : null}
          {/* R2: the rail is the ACTIVE TAB's contents — one group, no
              group-spine listing. Null when the active group is its own one
              screen (Graph / Settings / Files) or nothing claims the target.
              The identity block left the rail head for the top row (R1). */}
          {railConfig && !framed ? menuRailEl : null}

          {/* The REAL error boundary wraps the whole view region: a crashed
              screen renders the designed error state with retry; the rail and
              tab bar above stay live for navigating away. */}
          <CatchBoundary label="view">
          {/*
            NEW SESSION is matched on the ROUTE, not on `activeTarget`, and it
            is the only arm in this chain that is. That is deliberate: every
            other screen here is a `MenuViewRef` — a rail destination — and
            `activeTarget` is derived from `landingOfRoute(...).target`, which
            can only speak that vocabulary. New Session is reached from a quick
            action and from the sessions empty state, never from the rail, so
            making it a `MenuViewRef` would mean a contract enum, a menu
            revision and a DB migration bought purely to satisfy this lookup —
            and would then put a seat in the rail nobody asked for.
            `landingOfRoute` returns `target: null` for it (a real screen with
            no rail representation), so nothing highlights and no stack is
            touched, which is exactly right.
          */}
          {data.ready && navView.view === 'newSession' ? (
            <NewSessionScreen
              spaceId={data.spaceId as SpaceId}
              commands={data.seam.commands}
              spawn={data.spawn}
              launch={data.launch}
              serverBaseUrl={activeServer.routeBaseUrl}
              onSessionReady={(sessionId) => {
                /* REPLACE, not push: the prompt this screen carried has been
                   consumed, so Back must return where the user came FROM
                   rather than to a create screen that would re-create it. */
                navigateTo(WORKSPACE_TARGET);
                nav.push(sessionId);
              }}
            />
          ) : data.ready && navView.view === 'boardV2' ? (
            /* ▦▦ Board v2 (Kind/Status/Category/Workflow) — the universal
               board: any kind, category columns. ROUTE-matched like New
               Session (no MenuViewRef, no migration) while it runs beside
               the shipping Board; its tab is the client-appended one in
               `shellTabs` below. */
            <BoardV2Screen
              data={data}
              viewerMemberId={viewerMemberId}
              onNotice={notices.push}
              reasons={reasons}
              serverBaseUrl={activeServer.routeBaseUrl}
              /* A card press opens the detail INSIDE the board now, so no
                 `onOpenEntity` is handed down: the old handler navigated to the
                 workspace, which unmounted the board and took the kind, the
                 filters, the search and the scroll with it — the same reason
                 Craft stopped passing one. Nothing is stubbed in its place. */
            />
          ) : data.ready && navView.view === 'observe' ? (
            /* ◉ Observe's pages (2026-12-22). ROUTE-matched like the two above: the mode's seat in the menu is the
               graph's, whose arm is further down. No frame (the legacy desktop) ⇒ the list of pages is drawn here. */
            observeScreen({ withNav: !framed })
          ) : data.ready && needsYouScreen ? (
            needsYouScreen
          ) : symphonyScreen && !bootFailed ? (
            symphonyScreen
          ) : data.ready && agentsScreen ? (
            agentsScreen
          ) : data.ready &&
            activeTarget?.type === 'entity' &&
            activeTarget.kind === voiceKind.kind ? (
            /* THE MISROUTE FIX. The branch below tested only `type === 'entity'`
               with NO kind check, so EVERY entity target rendered ChannelView —
               a voice rail row would have opened a message feed against a room
               that has none, and the feed would have looked empty rather than
               wrong. Guarded here, above it, because the rail now emits voice
               entity targets.

               The room UI itself is being built separately; until it lands this
               SAYS SO, in the same idiom as `unbuilt-view` below. An honest
               placeholder is the correct state — silently borrowing another
               kind's screen is the failure class this replaces. */
            <div className="ev-root" data-testid="unbuilt-voice-view">
              <p className="evt-empty" style={{ margin: 24 }}>
                {'Voice room — not built yet. This channel exists, but its room UI does not exist in this build; nothing is hidden here.'}
              </p>
            </div>
          ) : data.ready && activeTarget?.type === 'entity' ? (
            <ChannelView
              data={data}
              channelId={activeTarget.ref as EntityId}
              serverBaseUrl={activeServer.routeBaseUrl}
              reasons={reasons}
              onNotice={notices.push}
              viewerMemberId={viewerMemberId}
              /* The same verb every other screen commits, so the panel beside
                 the feed launches for real instead of refusing. */
              onSpawn={async (input) => {
                const sessionId = await data.spawn(input);
                navigateTo(WORKSPACE_TARGET);
                nav.push(sessionId);
              }}
            />
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'graph' ? (
            /* ◉ Graph follows the D65 pattern exactly:
               an activated menu view replaces the centre WHOLESALE — full
               width, no side lists; node C1 clicks open the Z3 aside inside
               the screen. Its initial lens comes from graph.query; durable
               entity/edge events keep the projected nodes current. */
            <FramedGraphScreen
              data={data}
              /* The peek aside's door into Work: the entity opens as a tab. */
              onOpenInWork={(id) => {
                const kind = data.detailOf(id)?.kind;
                if (isWorkspaceKind(kind)) navStore.getState().navigate({ view: 'tabs', tab: id });
                else if (kind === CRAFT_KIND) openCraft(id);
                else nav.push(id);
              }}
              serverBaseUrl={activeServer.routeBaseUrl}
              reasons={reasons}
              nodes={data.graph.nodes}
              edges={data.graph.edges}
              now={data.graph.now}
              loading={data.graph.loading}
              error={data.graph.error}
              onRetry={data.graph.refresh}
              window={data.graph.window}
              onChooseWindow={data.graph.setWindow}
              atCeiling={data.graph.atCeiling}
              nodeLimit={data.graph.limit}
              launch={graphLaunchPort}
              onNotice={notices.push}
              chat={{
                channelFeedPort: graphChatFeedPort,
                connection: data.connection,
                viewerMemberId,
                nodeKey,
                skillOptions: data.skillOptions,
              }}
            />
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'git' ? (
            /* ⎇ Git (Git UI wave) — git elevated out of Settings: branch
               topology per project, live worktree lanes with owning-session
               click-through, and the contention map. Lane click-through
               lands in the workspace with the session panel pushed, the
               same handoff the spawn path performs. */
            <ProjectGitScreen
              seam={data.seam}
              spaceId={data.spaceId as SpaceId}
              onOpenEntity={(id) => {
                navigateTo(WORKSPACE_TARGET);
                nav.push(id as EntityId);
              }}
            />
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'messages' ? (
            /* ✉ Messages — one browser over every conversation in the space,
               whatever entity it is anchored on. Follows the D65 posture the
               Graph, Files and Git rows established: an activated menu view
               replaces the centre WHOLESALE, no side lists.

               The cross-entity reading is the SERVER's, not this screen's:
               `entities.feed` resolves the right scope per anchor kind, so
               selecting a task and selecting a session run the same call. */
            <MessagesView
              seam={data.seam}
              spaceId={data.spaceId as SpaceId}
              viewerActorId={viewerMemberId ?? undefined}
              onOpenEntity={(id) => {
                /* A lens, not a terminus — leaving a conversation for the
                   entity it lives on lands in the workspace with the panel
                   pushed, the same handoff Git's lane click-through performs. */
                navigateTo(WORKSPACE_TARGET);
                nav.push(id as EntityId);
              }}
            />
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'board' ? (
            /* ▦ Board (Board tab wave) — the task kanban as its own tab, the
               D65 posture again: full width, no side lists, the columns ARE
               the navigation. A card is a door — opening one performs the
               same workspace handoff Git's lane click-through does. */
            <BoardScreen
              data={data}
              viewerMemberId={viewerMemberId}
              onNotice={notices.push}
              onOpenEntity={(id) => {
                navigateTo(WORKSPACE_TARGET);
                nav.push(id as EntityId);
              }}
            />
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            activeTarget.ref === 'craft' &&
            !(navView.view === 'craft' && navView.craftId) ? (
            /* ✎ Craft: bare `/craft` is its home. Every door into Craft (the
               view selector, the Workspace rail's craft tool) lands here, and
               a row opens `/craft/{id}`. */
            <CraftsHome source={craftsSource} onOpenCraft={openCraft} doors={needsYouDoors} onNotice={craftNotice} />
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            activeTarget.ref === 'craft' &&
            navView.view === 'craft' &&
            navView.craftId ? (
            /* ✎ Craft → Designs: one design at `/craft/{design}[/{page}[/{nested}]]`
               — its chats on the left, its pages as tabs, the Workspace action
               strip split between the page and the design. The page bodies are
               the Workspace's own, hosted in a private runtime (`workspaceGate`
               is the same handle bundle the Workspace view gets). */
            <CraftLaunchScope key={navView.craftId} craftId={navView.craftId}>
            <CraftScreen
              key={navView.craftId}
              seam={data.seam}
              spaceId={data.spaceId as SpaceId}
              nodeKey={nodeKey}
              source={craftSource}
              crafts={craftsSource}
              craftId={navView.craftId}
              pageId={navView.pageId}
              design={navView.design}
              onNavigate={navigateCraft}
              onOpenDesign={openDesign}
              framed={craftFramed}
              gate={workspaceGate}
              bridge={chatBridge}
              skillOptions={data.skillOptions}
              viewerName={data.viewerActor?.displayName}
              viewerId={data.viewerActor?.id}
              /* An entity opened from the chat lands in a column over the page,
                 so the design survives the press. */
              panelHost={craftPanelHost}
              onNotice={craftNotice}
            />
            </CraftLaunchScope>
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'help' ? (
            /* ? Help (2026-08-19; STATIC since 2026-08-20) — the field guide.
               Its 55 plates ship WITH the app as vendored artifact bundles, so
               this branch needs no seam, no space id and no panel host: the
               reader whose graph is unreachable is exactly the reader who needs
               the manual. `help/help-set.ts` carries the ruling that reversed
               the original graph-driven design. */
            <HelpScreen />
          ) : data.ready && activeTarget?.type === 'view' && activeTarget.ref === 'inbox' ? (
            /* ◹ Inbox — the finished screen that was never mounted. Nothing
               was built for this branch; `src/inbox/` has been complete and
               unreferenced, and `GateApp` drew the unbuilt-view card over it.
               See `views/InboxView.tsx` for the full account. */
            <InboxView
              seam={data.seam}
              onOpenEntity={(id) => {
                navigateTo(WORKSPACE_TARGET);
                nav.push(id as EntityId);
              }}
            />
          ) : data.ready &&
            navView.view === 'entity' &&
            navView.full &&
            (!data.detailOf(navView.entityId) || hasFullView(data.detailOf(navView.entityId)?.kind)) ? (
            /* THE Z4 FULL VIEW, MOUNTED — for the kinds that built one
               (`panel.fullView`, PR 1004). Until the kind is known the screen
               draws EntityFullView's own resolving state; a kind that did not
               opt in falls through to the "full view isn't built yet" card
               below, exactly as before. */
            <FullViewScreen
              key={navView.entityId}
              data={data}
              reasons={reasons}
              entityId={navView.entityId}
              origin={navView.origin}
              hops={navView.hops ?? null}
              kinds={navView.kinds ?? null}
              serverBaseUrl={activeServer.routeBaseUrl}
              viewerMemberId={viewerMemberId}
              onNotice={notices.push}
              onSpawn={async (input) => {
                const sessionId = await data.spawn(input);
                navigateTo(WORKSPACE_TARGET);
                nav.push(sessionId);
              }}
              onLaunchOpen={(id) => launch.open(id)}
              onChatAbout={openChatAbout}
            />
          ) : data.ready && activeTarget?.type === 'kind' ? (
            /* D65: a rail KIND row opens its EntityView — wide list, Z3 aside
               on row click, Z4 full on promote. The workspace stays the one
               three-panel exception below. CHANNELS is a contract VIEW ref
               but IS the channel EntityView (Surface Audit: it fell through
               to the workspace silently — the misroute-honesty class). */
            <EntityView
              data={data}
              viewerMemberId={viewerMemberId}
              serverBaseUrl={activeServer.routeBaseUrl}
              kind={activeTarget.ref}
              reasons={reasons}
              onNotice={notices.push}
              onChatAbout={openChatAbout}
              onKindChange={(next) => navigateTo({ type: 'kind', ref: next })}
              /* §1.1 — the shell HOLDS the layout mode, so it survives
                 re-renders of this ternary and a kind switch resets it
                 honestly (a new target has no mode yet). It rides on the
                 target, so remembering the target remembers the layout.
                 READ-ONLY since the view switcher was removed (2026-08-19):
                 a mode now enters only from a `?mode=` address or a menu
                 target that carries one. */
              {...(activeTarget.mode !== undefined ? { mode: activeTarget.mode } : {})}
              onMode={(mode) => {
                if (activeTarget.type === 'kind') navigateTo(withMode(activeTarget, mode));
              }}
              /* W3 — the board's grouping rides the target exactly as `mode`
                 does, so a grouped board survives reload and its URL is the
                 board someone else opens. */
              {...(activeTarget.groupBy !== undefined ? { groupBy: activeTarget.groupBy } : {})}
              onGroupBy={(g) => {
                if (activeTarget.type !== 'kind') return;
                navigateTo({ ...activeTarget, groupBy: g });
              }}
              /* The same verb the workspace's tiles commit. Passing it is what
                 makes the tile's `Launch ▸` a live control here instead of a
                 disabled-with-reason one; the sources behind it come from
                 `useLaunchPort` inside the view. */
              onSpawn={async (input) => {
                const sessionId = await data.spawn(input);
                navigateTo(WORKSPACE_TARGET);
                nav.push(sessionId);
              }}
              /* The full sheet on the kind screen too — Run on a task tile
                 goes straight here (user report 2026-08-09: tasks are
                 launched FROM this screen, and the sheet only existing in
                 the workspace made "full options" permanently disabled
                 exactly where launching happens). */
              onLaunchOpen={(id) => launch.open(id)}
              launchSubjectId={launch.subjectId}
              launchRefusal={launchRefusal}
              launchInFlight={launching}
              onLaunchCancel={() => {
                setLaunchRefusal(null);
                launch.close();
              }}
              onLaunchSubmit={submitLaunch}
              onLaunchDispatch={submitDispatch}
            />
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            activeTarget.ref === 'files' &&
            filesExplorerPort ? (
            /* ▤ File browser (Library group) — the dedicated Files explorer.
               A VIEW ref, deliberately distinct from the `file` KIND row in
               the same group (owner ruling R9: entity files and the file
               browser are both first-class destinations). */
            <FilesExplorerScreen
              port={filesExplorerPort}
              onNotice={(text) =>
                notices.push({
                  id: `fx:${Date.now()}`,
                  tone: 'info',
                  title: 'Files',
                  body: text,
                  ttlMs: 6000,
                })
              }
            />
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            activeTarget.ref === 'settings' &&
            settingsPort ? (
            /* ⛭ Settings — the T2 shell, mounted at last (identity-display
               lane, 2026-08-01): this ref rendered the unbuilt-view card while
               the whole module sat built and unmounted in settings-space/.
               Sections owned by other modules are injected below. Scoped
               admin pages resolve authority before mounting their content. */
            navView.view === 'settings' && navView.scope === 'node' ? (
              <NodeAdminPage
                key={`${data.spaceId}:${accountId}:node:${navView.section ?? 'default'}`}
                seam={data.seam}
                spaceId={data.spaceId}
                identity={viewerIdentity}
                nodeName={activeServer.label}
                initialSection={navView.section ?? undefined}
                onSectionChange={(section) => navigateRouteView({ view: 'settings', scope: 'node', section })}
                framed={settingsFramed}
              />
            ) : settingsPageFor({ framed: settingsFramed, stacked: false })
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            (isUnbuiltViewRef(activeTarget.ref) ||
              /* Mounted screens whose PORT this server did not serve. The
                 screen exists; the capability behind it does not, on this node.
                 They land here rather than on the unrecognised card because the
                 ref is real and recognised — what is missing is the port, and
                 the branches above already declined for exactly that reason. */
              (activeTarget.ref === 'files' && !filesExplorerPort) ||
              (activeTarget.ref === 'settings' && !settingsPort)) ? (
            /* Unbuilt view refs SAY SO — rendering the workspace under a
               highlighted Dashboard row was a silent lie about where you are
               (same audit, same class).

               `inbox` LEFT THIS SET on 2026-08-13: its screen was finished all
               along and is now mounted above, so the card no longer covers it.

               THE TEST USED TO BE `ref !== 'workspace'`, which is a catch-all
               wearing a whitelist's name: it absorbed every ref the chain had
               not matched, including refs that do not exist. The set is now
               ENUMERATED in `VIEW_REF_SCREENS`, so an unrecognised ref falls to
               the loud card below instead of being told it is merely coming
               soon. */
            <div className="ev-root" data-testid="unbuilt-view">
              <p className="evt-empty" style={{ margin: 24 }}>
                {`${activeTarget.ref} isn’t built yet — its designed screen is coming. Nothing is hidden here; it does not exist in this build.`}
              </p>
            </div>
          ) : data.ready &&
            activeTarget?.type === 'view' &&
            activeTarget.ref === 'workspace' ? (
            /* THE WORKSPACE, MATCHED EXPLICITLY. This was `: data.ready ?` — a
               bare else that made the workspace the destination of every
               mistake in this chain. See `VIEW_REF_SCREENS`. */
            <WorkspaceView
              data={data}
              viewerMemberId={viewerMemberId}
              serverBaseUrl={activeServer.routeBaseUrl}
              onChatAbout={openChatAbout}
              /* Work hosts the slot in its centre (§3.1); the dock stands
                 aside here — see `surfaceHostsChatSlot`. */
              chatSlot={<EntityChatSlot {...chatSlotProps} />}
              nav={nav}
              leftKind={kinds.leftKind}
              rightKind={kinds.rightKind}
              leftWidth={kinds.leftWidth}
              rightWidth={kinds.rightWidth}
              onLeftKindChange={kinds.setLeftKind}
              onRightKindChange={kinds.setRightKind}
              onResizeSidePanel={kinds.resizePanel}
              onResetSidePanelWidth={kinds.resetPanelWidth}
              onLaunchOpen={(id) => launch.open(id)}
              launchSubjectId={launch.subjectId}
              launchRefusal={launchRefusal}
              launchInFlight={launching}
              isModalOpen={launch.isModalOpen}
              onLaunchCancel={() => {
                setLaunchRefusal(null);
                launch.close();
              }}
              // D44: the sheet's Launch PERFORMS. A brass primary that cannot
              // do its verb reads as working at a glance and only corrects
              // itself after a click — the same misleading-glance shape as a
              // transient refusal wearing the permanent form. The honest fix
              // is to wire it, not to grey it out.
              onLaunchDispatch={submitDispatch}
              onLaunchSubmit={submitLaunch}
              onSpawn={async (input) => {
                const sessionId = await data.spawn(input);
                navigateTo(WORKSPACE_TARGET);
                nav.push(sessionId);
              }}
              menuCollapsed={menuCollapsed}
              reasons={reasons}
              onNotice={notices.push}
              onPinRefusal={(_id: EntityId, refusal: string) =>
                notices.push({
                  id: 'pin-refused',
                  tone: 'warn',
                  title: 'Panel not pinned',
                  body: refusal,
                  ttlMs: 6000,
                })
              }
            />
          ) : data.ready && navView.view === 'entity' ? (
            /* `e/{id}` IS A SPECIFIED ROUTE WITH NO HOST YET — NOT AN
               UNRECOGNISED ONE, AND THE DIFFERENCE IS THE WHOLE POINT OF THIS
               ARM.

               Ruling M1 (2026-08-14): `e/{id}` means the Z4 entity FULL VIEW.
               That host does not exist anywhere in this tree, and no lane owns
               building it yet. Until it does, the route can be parsed, carried
               and shared but not drawn.

               `landingOfRoute` returns null for the no-`origin` form — resolving
               it needs the entity's KIND, which is a read, so a pure mapping
               cannot do it — and null lands on the unrecognised card below.
               That card says "this build has no screen for that", which about a
               frozen, specified route is simply false: the route is right and
               the screen is missing. This is the unbuilt-view idiom instead,
               which is the honest sentence and the one the reader can act on.

               IT IS ALSO WHAT PROMOTE USED TO DESTROY THE SCREEN WITH.
               `navStore.promote` writes `{view:'entity', origin:null}` and, from
               the workspace, has no `origin` to carry — so one click on Z4
               removed the panel AND replaced the whole screen with the loud
               unrecognised card. Phase 1 did not introduce that write; it made
               an already-latent one visible by making the store authoritative.
               The port refuses the promote now (see `nav.promote`), and this arm
               is the safety net for the same route arriving from a pasted link,
               where there is no port to refuse it. */
            <div className="ev-root" data-testid="entity-full-view-unbuilt">
              <p className="evt-empty" style={{ margin: 24 }}>
                The full view for a single entity isn’t built yet. This link is a real
                address and it has been kept — there is just no screen behind it in this
                build. Open the entity from its collection in the meantime.
              </p>
            </div>
          ) : data.ready ? (
            /* NOTHING MATCHED, AND THAT IS NOW SAYABLE. Everything the chain
               above understands has its own arm; reaching here means the target
               is one this build has no screen for — `null`, or a shape that came
               from storage or an inventing caller. It used to render the
               workspace. See `VIEW_REF_SCREENS`. */
            <UnroutedTargetCard target={activeTarget} />
          ) : data.authRequired ? (
            /* The active server answered the boot read with "authentication
               is required". That is not an unreachable node and not an empty
               workspace — it is a sign-in, so the gate's own login frame
               renders HERE, scoped to this server (the auth verbs resolve the
               active server per call). The real sign-in writes the pass and
               notifies; the parked boot read resumes off that, so no onDone
               wiring is needed. `rootScope="inherit"` because this already
               sits inside the shell's `.cv2-root` — see AuthFlow. */
            <AuthFlow
              frame={undefined}
              initialFrame="1d"
              rootScope="inherit"
              onDone={() => {
                // Unreachable outside the dev bypass: the verbs sign in by
                // writing the session, and boot resumes off the store.
              }}
            />
          ) : bootBlocking && data.bootError ? (
            /* GAP-1 (data-wiring handover): with the real seam now the
               default, an unreachable node is a NORMAL state and must be
               STATED — never a spinner that resolves for nobody, never a
               silent fall-back to fixtures. THREE distinct honest states share
               this card: a node that could not be reached (boot keeps retrying
               in the background), a node that answered with zero spaces
               (nothing to retry — there is nothing to open), and a node that
               answered this Space's reads with a REFUSAL. */
            data.bootError.startsWith('this node has no spaces') ? (
              /* A NODE WITH ZERO SPACES IS NOT AN ERROR — it is a brand-new
                 install meeting its first user, and it must NOT wear the outage
                 skin. This used to render inside `.shell-boot role="alert"` (a
                 mono status strip built for failures) with a `gov-btn--ink`
                 CTA whose only stylesheet is `settings-governance/governance.css`
                 — a file a first-time user has never caused to load, so the
                 primary call to action fell back to a raw browser button. It is
                 now its own welcome surface, styled with the shell's own tokens,
                 and it says what a Space IS before asking the reader to make one. */
              <div className="shell-welcome" data-testid="welcome-no-spaces">
                <div className="shell-welcome__card">
                  <span className="shell-welcome__eyebrow">Welcome to tm8</span>
                  <h1 className="shell-welcome__title">Create your first Space</h1>
                  <p className="shell-welcome__body">
                    A Space is a sharing boundary — its own graph of tasks and docs, its
                    own members, and its own tabs. Everything you and your agents make
                    lives in one, and you can create more anytime.
                  </p>
                  <p className="shell-welcome__body">
                    Connecting a project folder points the Space at a directory on this
                    machine, so the work your agents do is saved there as real files you
                    can open. A Space works without one — you can add a project later.
                  </p>
                  {projectOnboardingPort ? (
                    <button
                      type="button"
                      className="shell-welcome__cta"
                      onClick={() => setNewSpaceOpen(true)}
                    >
                      Create Space &amp; add project
                    </button>
                  ) : (
                    <p className="shell-welcome__note">{data.bootError}</p>
                  )}
                </div>
              </div>
            ) : data.bootErrorCode === 'forbidden' ? (
              /* A REFUSAL IS AN ANSWER, AND IT MUST NOT WEAR THE OUTAGE'S
                 HEADLINE. `forbidden` used to render as "can't reach the tm8
                 node … this clears itself the moment the node answers", and the
                 node had already answered: waiting changes nothing. The reader
                 is then told the exact opposite of what to do — wait on a card
                 that will never clear, instead of switching Space or asking for
                 access. Reported verbatim as a node-reachability bug, which is
                 how a Space that refused `spaces.settings` stayed misdiagnosed.

                 `forbidden` ONLY, deliberately. It is the one code that means
                 "the node answered about THIS Space, and said no"; every other
                 non-transport failure is somebody else's sentence to write, and
                 claiming them here would trade one wrong headline for another.

                 The tab bar above this card is live, so "open a different
                 Space" is an instruction the reader can act on right here.
                 Boot keeps retrying underneath, which is why this promises
                 nothing about waiting but still heals the moment access lands. */
              <div className="shell-boot" role="alert">
                <strong>The node refused this Space.</strong>
                <div>{data.bootError}</div>
                <div>The workspace is empty because the read was refused — not because there is nothing in it.</div>
                <div>Waiting will not clear this. Open a different Space above, or ask a Space admin for access to this one.</div>
              </div>
            ) : (
              <div className="shell-boot" role="alert">
                <strong>Can’t reach the tm8 node.</strong>
                <div>{data.bootError}</div>
                <div>The workspace is empty because nothing could be read — not because there is nothing in it.</div>
                <div>Retrying automatically — this clears itself the moment the node answers.</div>
              </div>
            )
          ) : (
            <BootLoader label="loading Home" />
          )}
          </CatchBoundary>
        </div>
        </FramedBody>
        </>
        )}

        <CommandPalette
          open={paletteOpen}
          results={paletteResults}
          views={paletteViews}
          ctx={{ spaceId: data.spaceId }}
          onQueryChange={setPaletteQuery}
          onOpenEntity={(id) => {
            /* On the desktop a pick opens as a Work tab (W2-H; D31: from any
               mode, landing on Work). Kinds Work does not host keep the old
               verb. */
            const kind = paletteResults.find((row) => row.id === id)?.kind ?? data.detailOf(id)?.kind;
            let inWorkspace = false;
            if (isWorkspaceKind(kind) && (threeModes || navView.view === 'tabs')) {
              /* Outside Work the route carries it: Work opens `?tab=` on mount,
                 after restoring the viewer's own tabs. */
              if (navView.view !== 'tabs') {
                navStore.getState().navigate({ view: 'tabs', tab: id as EntityId });
                inWorkspace = true;
              } else if (viewerMemberId) {
                inWorkspace = openInWorkspace(viewerMemberId, data.spaceId, kind, id);
              }
            }
            /* A craft opens Craft mode, its own screen (task 01a14c16). */
            if (!inWorkspace && kind === CRAFT_KIND && threeModes) {
              openCraft(id as EntityId);
              inWorkspace = true;
            }
            if (!inWorkspace) nav.push?.(id as EntityId);
            setPaletteOpen(false);
          }}
          onOpenView={openPaletteView}
          onDismiss={() => setPaletteOpen(false)}
        />
        <PromptsOverlay open={promptsOpen} onClose={() => setPromptsOpen(false)} />
        <ShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        <NoticeHost notices={notices.notices} onDismiss={notices.dismiss}>
          {workspacePromptsEl}
        </NoticeHost>
        <AddServerDialog
          open={addServerOpen}
          onDismiss={() => setAddServerOpen(false)}
          onAdd={async (input) => {
            if (!props.onAddServer) throw new Error('Adding Servers is unavailable.');
            await props.onAddServer({ ...input, spaceId: data.spaceId ?? null });
          }}
        />
        {credentialsPort ? (
          <CredentialsSetupDialog
            open={setupOpen === true}
            port={credentialsPort}
            serverBaseUrl={activeServer.routeBaseUrl}
            /* DISMISS and CLOSE are different answers and are recorded
               differently. Later is a standing preference — it is written down,
               so a reload does not ask again. Close is "I am done with this
               window", which is what Done and Escape mean, and it records
               nothing: a member who finished is finished on the measurement,
               and a member who closed without finishing gets asked next boot. */
            onDismiss={() => {
              if (authAccount) writeSetupDismissed(nodeKey, authAccount.handle);
              setSetupOpen(false);
              refreshSetupNudge();
            }}
            onClose={() => {
              setSetupOpen(false);
              refreshSetupNudge();
            }}
          />
        ) : null}
        {projectOnboardingPort ? (
          <NewSpaceProjectDialog
            key={activeServer.id}
            open={newSpaceOpen}
            nodeLabel={activeServer.label}
            viewerIsNodeAdmin={viewerIsNodeAdmin}
            port={projectOnboardingPort}
            onDismiss={() => setNewSpaceOpen(false)}
            onCreated={(space) => {
              /* A newly created Space is a context switch like any other — the
                 brief that scoped this work named only the two switch handlers,
                 and this third copy is exactly the drift the one path removes. */
              leaveSpaceContext();
              data.acceptSpace(space);
              setNewSpaceOpen(false);
            }}
          />
        ) : null}
      </div>
      <AttentionUndoToast />
      <StyleEditorHost seam={data.seam} spaceId={data.spaceId || null} members={data.members} />
    </div>
  );
}
