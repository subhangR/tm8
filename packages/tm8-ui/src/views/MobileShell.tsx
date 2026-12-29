/**
 * MobileShell — the phone-shaped shell, and the SECOND renderer of one shared
 * navigation state.
 *
 * THE LAW THIS FILE LIVES UNDER, and the reason it is a shell and not an app:
 *
 *     THE SHELL FORKS AND THE ROUTER DOES NOT.
 *
 * One `navStore`, one codec, one browser history, two renderings. Nothing here
 * reads or writes `location`, touches `history`, or builds a `Route` — it
 * navigates by the SAME `navigateTo` the desktop shell uses, so the address is
 * produced in exactly one place for both shells. `mobile/no-router-fork.test.ts`
 * enforces that mechanically rather than trusting this docblock, because the
 * failure it prevents is invisible by inspection: two history models cannot
 * agree about what BACK means, and a phone whose back button disagrees with its
 * URL is a phone whose shared links do not work.
 *
 * WHY A SEPARATE SWITCH RATHER THAN THE DESKTOP ONE, RESHAPED. The desktop
 * centre is a three-column arrangement with a panel stack and pins. A phone has
 * one surface. That is not the same screen at a different width — it is a
 * different arrangement of the same state, which is exactly what the two-shell
 * ruling says. Reusing the SCREENS (`EntityView`, `ChannelView`, the chat home,
 * the inbox) while replacing the CHROME is the line: the screens are shared, the
 * arrangement is not.
 *
 * WHAT A SHARED LINK LANDS ON HERE. Every route the desktop understands resolves
 * to the same `activeTarget` on a phone, because both shells derive it from the
 * one store through `landingOfRoute`. So `#/s/{space}/k/tasks` opens the Tasks
 * list, `#/s/{space}/e/{id}?origin=tasks` opens that entity, and a route with no
 * phone screen SAYS SO rather than silently drawing something else — the same
 * honesty rule the desktop switch was repaired to follow.
 */
import { AttentionHeaderButton, AttentionSheet } from '../attention/AttentionSheet';
import { useNeedsYou } from '../attention';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createPortal } from 'react-dom';
import type { ActorSummary, EntityId, EntityKind, MenuViewRef, SpaceId } from '@tm8/contract';
import { MobileFrame, MobileSurfaceProvider, type PhoneUp } from '../mobile';
import { MobileNewSheet } from '../mobile/MobileNewSheet';
import { MobileTabBar, type MobilePlace } from '../mobile/MobileTabBar';
import { MobileAccountSheet } from '../mobile/MobileAccountSheet';
import '../mobile/mobile-chrome.css';
import '../mobile/mobile-screens.css';
import '../mobile/mobile-noscroll.css';
import { CopyLinkControl } from '../share';
import { Avatar, BootLoader, VectorIcon } from '../kit';
import type { Theme } from '../theme/useTheme';
import { isUnbuiltViewRef } from './view-ref-screens';
import {
  barTypes, CHANNEL_KIND, CHATS_ROOT_LIST_KIND, getKind, isAgentType, KindIcon, PHONE_BAR_TYPES, PHONE_INSTEAD, placeholderNameFor, placeName, plainName,
  slugOfKind, typeWords, VIEW_ART, WORDS,
  type KindArt,
} from '../domain';
import { creatableKind, createdIdOf, newEntityInput, placeholderTitleFor } from '../authoring';
import { getRailStore } from '../tab-workspace/runtime/railStore';
import { RAIL_BELL_ART } from '../tab-workspace/view/railArt';
import { screenKeyOf, screenStackStore, useScreenStack } from '../stores/screenStackStore';
import { VIEW_PRESENTATION, type MenuTarget } from '../shell';
import { homeDoor, NoScreen, noScreenWords, Opening, type NoScreenReason } from '../shell/NoScreen';
import { CatchBoundary } from '../panels/detail/CatchBoundary';
import type { DetailReasons } from '../panels';
import type { Notice } from '../shell';
import { ChatMore } from './ChatMore';
import { EntityView } from './EntityView';
import type { DispatchSelection, LaunchSelection } from './LaunchSheet';
import { ChannelView } from './ChannelView';
import { InboxView } from './InboxView';
import { openEntityOnPhone, withEntityKind, type NavigateOptions } from './openEntityOnPhone';
import { readFleetEntity } from '../chat-home/fleet/use-fleet-entities';
import { PhoneEntityPage } from '../mobile-pages';
import { phoneBodyFor } from '../bridges/phone';
import { usePagePlace } from '../mobile/usePagePlace';
import { useEdgeSwipe } from '../mobile/useEdgeSwipe';
import { backStepOf, phoneHistory, recordInbound, resetToHomeFloor, topEntry, usePhoneHistory } from '../stores/phoneHistory';
import { ChatHomeSurface, type ChatHomeSurfaceProps } from '../chat-home';
import { HelpScreen } from '../help';
import type { ChatThreadSummary } from '../chat-home/types';
import type { ChatHomeL2Bridge } from '../chat-home/real-port';
import { MobileDrawer, anyUnseen } from '../mobile/MobileDrawer';
import { usePresence } from '../mobile/layerMotion';
import { useOpenAfterClose, useOverlayEntry } from '../stores/overlayHistory';
import { EntityChatSlot, useChatSlot } from '../entity-chat';
import { navStore, useNavStore } from '../stores/navStore';
import type { NavView } from '../routes';
import { MobileThreadsSheet } from '../mobile/MobileThreadsSheet';
import type { GateData } from './useGateData';

/**
 * A screen built by `GateApp`, as Settings is, at a place that only the address knows: a page of Observe, Needs you, the
 * agents board, or a craft and its pages. No `activeTarget` says which, so the title, the address to copy and the way up
 * travel with it. `up` is null where nothing is above it.
 */
export interface PlacedScreen {
  route: NavView;
  title: string;
  screen: ReactNode;
  up: { label: string; run: () => void } | null;
}

export type OpenByKind = (id: string, kind?: string | null, go?: (open: () => void) => void) => void;

export interface MobileShellProps {
  data: GateData & { pull?: (id: string) => void };
  spaceId: SpaceId;
  activeTarget: MenuTarget | null;
  /** `opts.open` shows an entity ON the target as one address — see `openEntityOnPhone`. */
  navigateTo(target: MenuTarget, opts?: NavigateOptions): void;
  openEntity: EntityId | null;
  serverBaseUrl?: string;
  reasons: DetailReasons;
  onNotice(notice: Notice): void;
  viewerMemberId?: string | null;
  notices?: ReactNode;
  nodeKey: string;
  /**
   * The chat surface's L2 wiring — the space-wide thread read and the
   * write-once thread configuration. NOT optional in spirit: without it
   * `createChatHomePortFromSeam` refuses BOTH operations with a message that
   * blames the node, so a host that forgets it ships a screen that lies. It is
   * declared optional only because the fixture harnesses mount this shell with
   * no server behind it, and there the refusal is the truth.
   */
  chatBridge?: ChatHomeL2Bridge;
  spaceLabel?: string;
  /**
   * The Settings screen, built by `GateApp` from the same mount (and the same
   * ports) the desktop uses, in its `stacked` arrangement. Absent or null ⇒
   * the refusal card, which is still the truth where no port was served.
   *
   * A function of the shell's own account-sheet opener, because Settings has
   * no Appearance section: its Appearance row points at `MobileAccountSheet`,
   * where light / dark already lives, rather than copying it (mockup 01a14cc4).
   */
  settingsScreen?: ((openAccount: (() => void) | undefined) => ReactNode) | null;

  /**
   * HOME (`/home`), built by `GateApp`: the first page. Over it stand a new chat (`/home/chat`) and the conversations
   * (`/home/chat/{id}`). Absent, in a harness, the shell has only its chat there.
   */
  home?: ReactNode;
  /**
   * The bar of places stands under the pages, and every page has a header, the chat too. Without it, on the classic
   * layout, the drawer is the navigation.
   */
  bar?: boolean;
  /**
   * Why this space did not open, as a page: the server refused, or does not answer. Without it the phone went on
   * saying that it was loading. Until there is a space the bar has nowhere to lead and stands down.
   */
  trouble?: ReactNode;
  /** A bare link to an entry: it is being read, or nothing could be read of it. */
  arriving?: 'reading' | 'missing' | null;
  /** Observe, Needs you, the agents board or Craft, when the address names a place of theirs. */
  placed?: PlacedScreen | null;
  /** The drawer's door to Observe. */
  onOpenObserve?: () => void;
  /** The drawer's door to the agents board. */
  agentsBoard?: { open(): void; current: boolean } | undefined;
  /** The page Needs you, for the drawer and the bell's sheet. */
  onOpenNeedsYou?: () => void;
  /** Any other screen by its address, for what the bell's sheet leads to. */
  onOpenView?: (view: NavView) => void;
  /**
   * Opens what a request leads to, and says when that fails. `go` is given what opens it, once its kind is known.
   * Absent in a harness without the gate, where the bell opens nothing.
   */
  openByKind?: OpenByKind;

  /*
   * THE ACCOUNT AFFORDANCE'S INPUTS — DEF-003.
   *
   * All optional, and the header renders the control only when there is
   * something behind it. A trigger that opened a sheet with no identity, no
   * spaces to move between and no sign-out verb would be the enabled-inert
   * defect this ledger files three separate rows about.
   */
  /** The active space's actor — the face and display name in the sheet. */
  viewerActor?: ActorSummary | null;
  /** Every space this viewer can move to, for the switcher. */
  spaces?: readonly { id: string; name?: string | undefined }[];
  /**
   * Switch space. The HOST supplies the whole verb, because the desktop mount
   * pairs it with `leaveSpaceContext()` first and that pairing is a
   * privacy-lane invariant, not an implementation detail of one shell.
   */
  onSelectSpace?: (id: SpaceId) => void;
  /**
   * Navigate UP, honouring R15's replace-on-cold-arrival concession. Supplied by
   * the host because history belongs to the host — this shell must never build a
   * `Route` or touch `history` (`no-router-fork.test.ts` enforces it). Absent ⇒
   * the entity chevron is not drawn, per the honest-absence rule.
   */
  onStepUp?: (target: MenuTarget) => void;
  /**
   * BACK, through the host's router (`history.back()`): the ‹ when the entry
   * below is one this tab wrote (CONTRACT §5 rulings 1 and 5).
   */
  onBack?: () => void;
  /**
   * REPLACE the page with `target`: the ‹ on a cold link (Up to the kind's
   * list, ruling 4) or over the drawer's Chat floor (ruling 3).
   */
  onReplace?: (target: MenuTarget) => void;
  /** Theme, controlled by the host so the phone writes the same state the root
      stamp reads — a second `useTheme()` here would be a second truth. */
  theme?: Theme;
  onThemeChange?: (theme: Theme) => void;
  /** The style picker (styles spec §9.1), drawn under the appearance toggle. */
  stylePicker?: ReactNode;

  /*
   * DEF-004 — THE LAUNCH FLOW'S INPUTS, AND WHY THEIR ABSENCE WAS THE DEFECT.
   *
   * The kind arm below passes `EntityView` everything it needs to LIST and to
   * OPEN, and passed it nothing at all about launching. `EntityView` already
   * mounts the full `LaunchSheet` on `launchSubjectId` and already builds its
   * sources through `useLaunchPort`; with `onLaunchOpen` absent the port omits
   * `onFullOptions`, so a row's `Run ▸` had no sheet to open and the subject
   * was never set. The result is the row as filed: NO phone route reaches the
   * launch flow. Not only `workspace` — every route, because the one screen a
   * phone can launch from was wired for everything except launching.
   *
   * The workspace being refused forever (owner ruling) is what leaves no other
   * door, and is why this is a row rather than a nice-to-have.
   *
   * THESE ARE THE SAME SEVEN GateApp ALREADY PASSES on its desktop branch — to
   * `WorkspaceView`, to `HomeView` and to `EntityView` itself. This arm is
   * being given an existing contract, not a new one, which is the whole reason
   * a shell-owned file can take a lane's change: there is nothing here to
   * design.
   *
   * ALL OPTIONAL, AND THAT IS LOAD-BEARING RATHER THAN CAUTIOUS. Every one is
   * spread at the call site, never defaulted: `RowAction` decides whether Run
   * opens a sheet by asking whether `onOpenLaunch` EXISTS, so a
   * `?? (() => undefined)` would switch its honest refusal off and leave a
   * live-looking control that swallows the press — the identical failure the
   * switch below documents for `onOpenEntity`. A host that wires none of these
   * gets Run rendered refused-with-reason, which is true.
   */
  onLaunchOpen?(id: EntityId): void;
  /**
   * THE CHAT VERB (entity chat §3.2) — the shell's `openChatAbout`, the same
   * one the desktop screens get. It opens the chat slot, which this shell
   * draws as a full-screen sheet (§3.1, Phone row). Absent ⇒ the verb renders
   * refused with its reason rather than inert.
   */
  onChatAbout?(aboutId: EntityId | null): void;
  launchSubjectId?: EntityId | null;
  launchRefusal?: { cause: string; detail: string } | null;
  launchInFlight?: boolean;
  onLaunchCancel?(): void;
  onLaunchSubmit?(config: LaunchSelection): void | Promise<unknown>;
  onLaunchDispatch?(request: DispatchSelection): void;
}

/*
 * ── THE TAB BAR IS GONE, AND THE DRAWER IS WHERE IT WENT ──────────────────
 *
 * `TABS` used to live here: five destinations, drawn in the frame's `tabBar`
 * region. Owner ruling 1 (2026-08-19) removed it, and the reason is a
 * measurement rather than a taste. A tab bar is a PROMISE that the places it
 * names are the places you go; this space registers 19 collection kinds and 12
 * view refs — 31 destinations — and the bar reached five of them, 16%. Docs,
 * Projects, PRs, Worktrees, Commits, Files, Artifacts, Memories, Collections,
 * Spells, Skills, Loops, Teammates, Members, Graphs, Board, Craft, Code and
 * Settings were unreachable on a phone except by pasting a URL, and the bar
 * spent ~49px plus the home-indicator inset on every screen to say so.
 *
 * THE FRAME'S `tabBar` REGION STAYS. It is a frame slot, and removing a region
 * is a different change with a different blast radius; this shell simply stops
 * filling it, and `MobileFrame` already renders every optional region
 * conditionally, so an unfilled slot leaves no dead chrome.
 *
 * WHAT REPLACES IT is `MobileDrawer` — the DESKTOP RAIL, not a phone menu:
 * same `VIEW_PRESENTATION` words, same registry marks, same order. See that
 * file's head for the whole account.
 */

/** The chevron's own geometry, on `VectorIcon`'s 16x16 grid. */
const CHEVRON_UP_ART: KindArt = ['M10.4 3.6 5.6 8l4.8 4.4'];
const CHEVRON_DOWN_ART: KindArt = ['M4.4 6.4 8 10l3.6-3.6'];

/** ☰, on the same 16x16 grid. The short third rule is what distinguishes it
 *  from a list icon at a glance, and it is drawn rather than typed so it
 *  inherits `currentColor` and the shell's stroke weight like every other
 *  mark in this header. */
const MENU_ART: KindArt = ['M2.5 4.25h11', 'M2.5 8h11', 'M2.5 11.75h7'];
const MORE_ART: KindArt = ['M4 8h.01', 'M8 8h.01', 'M12 8h.01'];
const PLUS_ART: KindArt = ['M8 3.25v9.5', 'M3.25 8h9.5'];

/**
 * The screen's own name, for the header.
 *
 * ── IT MATTERS MORE NOW, NOT LESS (owner ruling 6) ────────────────────────
 *
 * With the tab bar gone there is no highlighted tab saying where you are, so
 * the header is the ONLY thing that names the screen — on every mobile screen
 * EXCEPT the chat screen, which stays bare because a blank canvas with a
 * composer needs no caption (PR #427 removed the eyebrow and title there for
 * exactly that reason).
 *
 * THE `TABS` LOOKUP THAT USED TO LEAD THIS FUNCTION IS GONE, and nothing was
 * lost with it: it returned "Home" for `dashboard`, "Tasks" for `task`,
 * "Inbox" for `inbox`, and the two lookups below already answer identically —
 * `VIEW_PRESENTATION.dashboard.label` IS "Home" and `getKind('task')
 * .labelPlural` IS "Tasks". The tab list was a third copy of two registries,
 * and deleting it makes the header read from the same tables the drawer and
 * the desktop rail read from, which is ruling 2 applied to the header.
 *
 * `VIEW_PRESENTATION` is the registry the desktop rail names its rows from, so
 * `settings` reads "Settings" and `files` reads "File browser" — the same word
 * the viewer saw on the desktop they copied the link off. Falling through to
 * the bare ref (which is what the header did first, and what the screenshot
 * caught: a lowercase `settings` under the Space name) puts an internal slug in
 * the one place the screen states where you are. The page that says a screen is
 * not here uses the same name.
 */
function onHomeAddress(activeTarget: MenuTarget | null): boolean {
  return activeTarget?.type === 'view' && activeTarget.ref === 'dashboard';
}
const HOME: MenuTarget = { type: 'view', ref: 'dashboard' };

function titleOf(activeTarget: MenuTarget | null, nameOfEntity?: (target: { ref: string; kind: string }) => string | null): string {
  if (!activeTarget) return 'Not found';

  /*
   * DEF-034 — AN ENTITY SCREEN IS NAMED BY THE ENTITY, NOT BY ITS ID.
   *
   * This function used to fall through to `activeTarget.ref` for every entity
   * target, and on the channel route `ref` IS the uuid. Both phone captures
   * show `019fdc27-6dce-729a-b6c4-0bc5f6740974` as the screen title, with the
   * real channel name in a SECOND header directly beneath it — three stacked
   * chrome rows before any content, and the topmost one saying nothing a person
   * can read. Confirmed at 390 AND 430, which is what rules out the hydration
   * artifact that invalidates other claims on this surface.
   *
   * THE FALLBACK IS THE KIND, NEVER THE ID. If the name is not resolvable yet —
   * a cold arrival from a pasted link, before the read lands — the header says
   * "Channel". That is less information than the name and it is still TRUE,
   * where a uuid is neither. An id is not a title; `EntitySummary.title` even
   * says so in the contract ("kind-specific display title, never an ID").
   */
  if (activeTarget.type === 'entity') {
    const name = nameOfEntity?.(activeTarget);
    if (name) return name;
    const row = getKind(activeTarget.kind);
    if (row.kind === activeTarget.kind) return row.label;
    return 'Entity';
  }

  if (activeTarget.type === 'view') {
    const view = VIEW_PRESENTATION[activeTarget.ref];
    if (view) return view.label;
  }
  if (activeTarget.type === 'kind') {
    /* THE SAME LOOKUP THE RAIL USES, INCLUDING ITS MISS CHECK. `getKind` falls
       back to the `c:*` custom row rather than throwing, so a ref naming no
       registered kind comes back with a row whose `kind` is NOT the ref — and
       taking its label would print a generic word for an address the build does
       not understand. The identity test is what keeps an unknown ref honest,
       and it is copied from `GateApp`'s `presentKind` rather than reinvented. */
    const row = getKind(activeTarget.ref);
    if (row.kind === activeTarget.ref) return row.labelPlural;
  }
  return activeTarget.ref;
}

/**
 * ── THE HOSTED CHAT COLUMN'S STATE, AND IT BELONGS TO ONE PROJECT ──────────
 *
 * Reported by Subhang: "when project is switched chat list doesn't get
 * updated". Two of the three causes were on the chat screen; this is the
 * third, and it is the one this shell owns.
 *
 * `threads` and `threadId` are SPACE-SCOPED — a row's `rootId` is an entity id
 * and entity ids mean nothing outside the space that minted them — but nothing
 * reset them on a switch, so the drawer went on drawing the previous project's
 * conversations and `routeThreadId` went on naming one of its roots, which the
 * screen would then try to open in a space that has never heard of it.
 *
 * `leaveSpaceContext()` (`GateApp.tsx`) is the one path a space switch takes
 * and its docblock is explicit about the failure — "it does not throw, it
 * shows you somebody else's rows". It resets the two MODULE-LEVEL stores it
 * knows about, and this state is neither, so it cannot reach here. Its
 * INVARIANT is what applies: no state from the old Space survives.
 *
 * RESET DURING RENDER, not in an effect, and not as a preference: an effect
 * would let one frame commit and PAINT the old project's rows under the new
 * project's header before correcting itself — the visible half of the very bug
 * being fixed. React re-runs this hook's owner immediately on a render-phase
 * set, before children render and before anything reaches the screen, so those
 * rows are never drawn at all. (React's own documented shape for adjusting
 * state when a prop changes.)
 *
 * A HOOK RATHER THAN FOUR LINES INLINE because the invariant is the point and
 * an invariant that cannot be tested is a comment. `MobileShell` needs a whole
 * seam to render, so the shell itself is not a thing a unit test stands up —
 * this is, and `views/mobile-space-switch.test.tsx` holds it to the rule.
 */
export function useSpaceScopedChat(spaceId: SpaceId): {
  threads: readonly ChatThreadSummary[];
  setThreads: (next: readonly ChatThreadSummary[]) => void;
  threadsKnown: boolean;
  threadId: EntityId | null;
  setThreadId: (next: EntityId | null) => void;
} {
  const [threads, setThreadsState] = useState<readonly ChatThreadSummary[]>([]);
  /*
   * HAS THE CHAT SCREEN ANSWERED YET? `threads` cannot say: `[]` is both "no
   * conversations" and "not asked yet", and the drawer's Conversations counter
   * has to tell them apart or it will draw a `0` on every boot until the first
   * publish lands. Absent is not zero, one more time.
   *
   * IT LIVES IN THIS HOOK, NOT BESIDE THE SHELL'S OTHER FLAGS, for the same
   * reason `threads` does: a space switch clears the rows, and a "known" that
   * outlived them would make the counter assert `0` conversations about a
   * project nobody has asked about yet — the boot bug, wearing a switch.
   */
  const [threadsKnown, setThreadsKnown] = useState(false);
  const [threadId, setThreadId] = useState<EntityId | null>(null);
  const [chatSpaceId, setChatSpaceId] = useState<SpaceId>(spaceId);
  if (chatSpaceId !== spaceId) {
    setChatSpaceId(spaceId);
    setThreadsState([]);
    setThreadsKnown(false);
    setThreadId(null);
  }
  /* A PUBLISH IS THE ANSWER. The screen calling this at all is what makes the
     count known; the rows it carries are the count. */
  const setThreads = useCallback((next: readonly ChatThreadSummary[]) => {
    setThreadsState(next);
    setThreadsKnown(true);
  }, []);
  return { threads, setThreads, threadsKnown, threadId, setThreadId };
}

const lastChatKey = (spaceId: string) => `tm8.phone.chat:${spaceId}`;
function lastChat(spaceId: string): EntityId | null {
  try {
    return window.localStorage.getItem(lastChatKey(spaceId)) as EntityId | null;
  } catch {
    return null;
  }
}
function keepLastChat(spaceId: string, id: string): void {
  try {
    window.localStorage.setItem(lastChatKey(spaceId), id);
  } catch {
    // No storage: Chats opens the list.
  }
}

export function MobileShell(props: MobileShellProps) {
  const { data, activeTarget, navigateTo, spaceId } = props;

  /*
   * THE UP AFFORDANCE, on the store's blessed seam and nothing else.
   *
   * `useScreenStack` is a hook, so it is called UNCONDITIONALLY with a key that
   * is empty when the active target hosts no stack — an absent key selects an
   * empty stack, which is the same answer as "nothing is open" without a
   * conditional hook. Only a KIND screen hosts a stack today, exactly as
   * `backContract.intentOfRoute` decides it.
   *
   * WHY `pop()` AND NOT `history.back()`. The chevron means UP, not BACK. It
   * pops the screen stack — the desktop's Esc — and `GateApp`'s step-up sync
   * turns that into the address write, which for a cold arrival from a pasted
   * link is a REPLACE. So a viewer who followed a shared link taps up, lands on
   * the list with no phantom history entry, and their phone's own back gesture
   * then honestly leaves the app. `history.back()` here would exit the app at
   * that depth instead of showing the list, and it would be a second thing that
   * decides what BACK means. There is one history, and this is not it.
   */
  const stackKey = activeTarget?.type === 'kind' ? screenKeyOf.kind(activeTarget.ref) : '';
  const screenStack = useScreenStack(stackKey);

  /*
   * UP FOR AN ENTITY SCREEN — a SYNTHESIZED parent, not a pop.
   *
   * THE GAP THIS CLOSES. `stackKey` is empty for anything that is not a KIND
   * target, so an `entity` target selects the empty stack, `selected` is null,
   * and THE CHEVRON DID NOT RENDER AT ALL. A cold arrival on a channel link —
   * `#/s/{space}/e/{channelId}`, the single most shared address in this product
   * — had no up affordance whatsoever. The tab bar was the only navigation, and
   * it does not mean "up", it means "go to a destination".
   *
   * The existing mechanism was never wrong; it was UNDEFINED here. Pop needs a
   * stack, and only a kind screen hosts one. An entity's parent is not on a
   * stack — it is a FACT ABOUT THE ENTITY: its kind's collection. So this
   * derives that parent instead of popping to it.
   *
   * IT IS A STEP-UP, NOT A NAVIGATION, and the distinction is R15. `navigateTo`
   * pushes; pushing here would put the entity behind you, so the phone's back
   * gesture would return to it and trap a link-follower in a two-item loop with
   * no exit — the exact failure R15 exists to prevent, re-created on the exact
   * entry path it was written for. `onStepUp` carries the replace concession.
   *
   * NOT DRAWN WHEN THE KIND HAS NO COLLECTION. `slugOfKind` is null for the
   * `special` and `anchored` strategies (`voice_channel`, `message`), which have
   * no `k/` view BY DESIGN — so there is genuinely nowhere up to go, and a
   * chevron there would be a control that cannot perform. Absent, not inert.
   */
  const upTarget: MenuTarget | null =
    activeTarget?.type === 'entity' && slugOfKind(activeTarget.kind)
      ? { type: 'kind', ref: activeTarget.kind }
      : null;
  /*
   * WHAT ‹ DOES (CONTRACT §5 rulings 1-6, owner 2026-10-18), read off the
   * phone's projection of the one history (`stores/phoneHistory.ts`):
   *
   *   - an entry of ours is directly below → BACK, `history.back()` through the
   *     host. The page below returns with its scroll and draft, and the system
   *     Back and this button can never disagree, because they are one action.
   *   - the drawer's Home floor is below (ruling 3), or this is a chat, which stands over Home → replace with Home.
   *   - nothing of ours below (a cold link, ruling 4) and an entity is open →
   *     UP, which REPLACES the page with its kind's list.
   *
   * With the bar an open entry leads up to its list first, a conversation to the chats, and a page the bar leads to has
   * no ‹: the bar is there.
   *
   * A host that wires neither verb (fixtures, older harnesses) keeps the
   * original stack pop / step-up below, unchanged.
   */
  const backStep = usePhoneHistory(backStepOf);
  const framed = props.bar === true;
  /* WHICH OF THE THREE AT HOME'S ADDRESS, and the address says it: `/home`, a new chat, or a conversation (`home` above).
     Nothing stands under Home, so it has no way back. */
  const onDashboard = onHomeAddress(activeTarget) && !props.placed;
  const chats = useNavStore((s) => s.view.view === 'home' && s.view.root?.type === 'chats');
  const addressed = useNavStore((s) => (s.view.view === 'home' && s.view.root?.type === 'chats' ? s.view.root.threadId : null));
  const atHome = onDashboard && props.home !== undefined && !chats;
  const chatting = onDashboard && !atHome;
  const upList: MenuTarget | null =
    activeTarget?.type === 'kind' && screenStack.selected ? { type: 'kind', ref: activeTarget.ref }
      : framed && addressed ? { type: 'kind', ref: CHATS_ROOT_LIST_KIND } : upTarget;
  const overHome = chatting ? props.home !== undefined && !(framed && addressed) : backStep === 'home' && !framed;
  /* Up from an agent is the agents' own page, as their place on the bar is, and not the list of the type behind it. */
  const stepUp = (to: MenuTarget) => {
    if (to.type !== 'kind' || !isAgentType(to.ref) || !props.agentsBoard) return props.onReplace?.(to);
    screenStackStore.getState().clear(screenKeyOf.kind(to.ref));
    navStore.setState((s) => ({ view: { view: 'agents', page: 'list' }, history: 'replace', revision: s.revision + 1 }));
  };
  const chevron: { label: string; run: () => void } | null =
    atHome
      ? null
      : backStep === 'back' && props.onBack
        ? { label: 'Back', run: props.onBack }
        : overHome && props.onReplace
          ? { label: 'Back to Home', run: () => props.onReplace?.(HOME) }
          : upList && props.onReplace
            ? { label: `Up to ${getKind(upList.ref).labelPlural}`, run: () => stepUp(upList) }
            : (props.placed?.up ?? null);
  const showUp = chevron !== null || Boolean(screenStack.selected) || Boolean(upTarget && props.onStepUp);
  const goBack = chevron?.run ?? null;
  /*
   * DEF-034's lookup, SUMMARY FIRST and detail as the fallback — the same order
   * `capabilitiesOf` documents and for the same reason. A channel reached from
   * the rail is already a row in the list read; one reached from a pasted link
   * may only ever exist in the detail cache. Asking one source alone answers
   * `undefined` for the other arrival, which is precisely the cold-link case
   * this row is about.
   */
  const nameOfEntity = (target: { ref: string; kind: string }) => {
    const row = data.rowsFor(target.kind)(undefined).find((r) => r.id === target.ref) ?? data.detailOf(target.ref);
    /* The header never names an id: what nobody gave a name says so. */
    return row ? plainName(row) : null;
  };
  /* A DOCUMENT OPEN ON ITS LIST IS NAMED BY ITSELF (owner ruling 2026-10-19):
     the reader page drops its own title row on the phone, so the header's one
     line is ‹ and the doc's name rather than ‹ and "Docs". */
  const openReader =
    activeTarget?.type === 'kind' && screenStack.selected && getKind(activeTarget.ref).panel.archetype === 'reader'
      ? nameOfEntity({ ref: screenStack.selected, kind: activeTarget.ref })
      : null;
  /* A conversation and an agent are named by themselves, and their pages draw no second title (mobile-tabbar.css): an agent
     has four views, and its name stands at one place over all of them. Every other page has its own title, large, and keeps
     the name of its list up here. */
  const openAgent = framed && (activeTarget?.type === 'entity' ? isAgentType(activeTarget.kind) : activeTarget?.type === 'kind' && isAgentType(activeTarget.ref) && screenStack.selected !== null);
  const openConversation = framed && activeTarget?.type === 'kind' && activeTarget.ref === CHATS_ROOT_LIST_KIND && screenStack.selected !== null;
  const openItself = (openAgent || openConversation) && activeTarget?.type === 'kind' && screenStack.selected
    ? nameOfEntity({ ref: screenStack.selected, kind: activeTarget.ref }) : null;
  const title = props.placed?.title
    ?? (atHome ? props.spaceLabel ?? 'tm8' : null)
    ?? (framed && chatting ? (addressed ? nameOfEntity({ ref: addressed, kind: CHATS_ROOT_LIST_KIND }) ?? getKind(CHATS_ROOT_LIST_KIND).label : 'New chat') : null)
    ?? openItself ?? openReader
    ?? (!activeTarget && props.arriving === 'reading' ? props.spaceLabel ?? 'tm8' : titleOf(activeTarget, nameOfEntity));
  const [accountOpen, setAccountOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const openAfterNew = useOpenAfterClose(newOpen);
  /* The chat whose More is open, by its id: with another chat on the screen it is closed by itself. */
  const [chatMore, setChatMore] = useState<EntityId | null>(null);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const openAfterBell = useOpenAfterClose(attentionOpen);

  /*
   * THE SHEET HOST — always mounted, so a screen has somewhere to portal to.
   *
   * A ref would not do: the host element has to be in STATE, because a screen
   * deciding whether to render its sheet reads this on the render AFTER the
   * host mounts, and a ref mutation notifies nobody. With a ref the first
   * sheet a viewer opened would portal into `null` and simply not appear —
   * once, per mount, which is the hardest possible version of this bug to
   * catch. `useState` as a callback ref re-renders when the node arrives.
   *
   * Kept mounted rather than rendered on demand for the same reason a portal
   * was chosen at all: `createPortal` needs its container to EXIST before the
   * content that targets it renders, and an on-demand host inverts that order.
   * `mobile-screens.css` makes the empty host `pointer-events: none`, so an
   * always-present full-frame overlay costs nothing.
   */
  const [sheetHost, setSheetHost] = useState<HTMLDivElement | null>(null);
  /* The right end of the header, for the same reasons in state and handed down as an element. */
  const [headerHost, setHeaderHost] = useState<HTMLSpanElement | null>(null);

  /*
   * ── PUSH AND POP FEEL LIKE PUSH AND POP (t-nav) ─────────────────────────
   *
   * The content region is the frame's, found from the sheet host the frame
   * already gives this shell (both live in one `.mobile-frame`). Three things
   * hang off it, all keyed to the TOP ENTRY of the phone's stack:
   *
   *   - the slide: a push comes in from the right over 280ms, a pop returns
   *     from a 28% parallax (the entity-lists mockup's numbers). List↔entity
   *     on one kind screen is left to the phone list's own slide (t-lists),
   *     so nothing slides twice. Reduced motion: no travel.
   *   - each entry's scroll and composer draft (ruling 5, `usePagePlace`).
   *   - the iOS-standalone edge swipe (ruling 2, `useEdgeSwipe`).
   */
  const [contentEl, setContentEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setContentEl(sheetHost?.closest('.mobile-frame')?.querySelector<HTMLElement>('.mobile-frame__content') ?? null);
  }, [sheetHost]);
  const topSeq = usePhoneHistory((s) => topEntry(s)?.seq ?? null);
  /* Home is an entry like any other, also when a visit starts there or the bar has just cleared the stack: what is
     opened from it comes Back to it, and not up to a list the person never saw. */
  useEffect(() => {
    if (framed && atHome && topSeq === null) recordInbound({ view: 'home' });
  }, [framed, atHome, topSeq]);
  usePagePlace(contentEl, topSeq);
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  const swipeBack = useCallback(() => goBackRef.current?.(), []);
  useEdgeSwipe(contentEl, goBack ? swipeBack : null);
  const screenNow = { kind: activeTarget?.type === 'kind' ? activeTarget.ref : null, open: screenStack.selected };
  const screenThen = useRef(screenNow);
  useLayoutEffect(() => {
    const then = screenThen.current;
    screenThen.current = screenNow;
    if (topSeq === null || !contentEl) return;
    const op = phoneHistory.getState().lastOp;
    if (op !== 'push' && op !== 'pop') return;
    if (then.kind !== null && then.kind === screenNow.kind && (then.open === null || screenNow.open === null)) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const page = contentEl.firstElementChild as HTMLElement | null;
    page?.animate?.(
      op === 'push'
        ? [{ transform: 'translateX(100%)' }, { transform: 'none' }]
        : [{ transform: 'translateX(-28%)', opacity: 0.6 }, { transform: 'none', opacity: 1 }],
      { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    // Once per arrival on an entry; `screenNow` is read, not watched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topSeq, contentEl]);

  /*
   * ── THE CHAT SCREEN IS ONE SURFACE, AND ITS INVENTORY LIVES IN A SHEET ────
   *
   * The chat (`PhoneChat`, in the `dashboard` arm below) is one step over
   * Home. The desktop screen puts its thread inventory in a permanent left column; at
   * 390px that column has nowhere to be, so it collapsed ON TOP of the
   * conversation — a `Chats ＋` strip, a full-width search field, a refusal
   * card and a two-column empty state, all above the composer, before a single
   * word of the conversation. A phone has ONE surface; the inventory is not it.
   *
   * SO THE COLUMN IS HOSTED, NOT HIDDEN. `ChatHomeScreen` already has the seam
   * for exactly this — `soloConversation` is what Craft passes when the thread
   * column belongs to the host — and it publishes the list back through
   * `onThreadsChange` and takes the selection back through `routeThreadId`.
   * Nothing is lost and nothing is duplicated: the same rows, in a sheet, one
   * tap away behind the header's ☰. That is the shell's own law (screens are
   * shared, the ARRANGEMENT is not) applied to the one screen that had not had
   * it applied yet.
   *
   * THE SELECTION IS LOCAL STATE AND NOT AN ADDRESS, and that is a known gap
   * rather than a preference: the phone has no `?thread=` route today, so a
   * chosen thread survives neither a reload nor a shared link. Making it
   * addressable is a route change in `nav-targets`/`landingOfRoute` — shared
   * with the desktop, since one codec serves both shells — and it is
   * deliberately not smuggled in here.
   *
   * ── `threadId` MIRRORS THE SCREEN'S SELECTION, IT DOES NOT MERELY PROPOSE ONE
   *
   * It used to be write-only: the shell pushed a selection down through
   * `routeThreadId` and never heard what the screen actually landed on. Two of
   * the screen's own behaviours make a selection the shell did not choose —
   * cold start opens the most recent conversation, and a first send adopts the
   * root it just created — and after either of them the shell believed `null`
   * while a real conversation was on screen.
   *
   * THAT IS WHY "New conversation" DID NOTHING (reported on task 01a01c3f:
   * "New conversation is not creating a new conversation and replacing current
   * chat"). The verb is `setThreadId(null)`, and from a state React already
   * held as `null` that is not a change: no re-render, no new `routeThreadId`,
   * so the screen's adopt effect — which keys on exactly that prop — never ran
   * and the open conversation stayed open. The button was correct and inert.
   *
   * `onSelectionChange` closes the loop, and it fixes the drawer's highlight in
   * the same stroke: with the shell holding the REAL selection, the row for the
   * conversation you are reading is the row that reads as current. Feedback
   * only — the screen adopts `routeThreadId`, publishes the resolved selection
   * back, and a publish that matches what was pushed sets no state, so the two
   * settle in one round rather than ringing.
   */
  const [drawerOpen, setDrawerOpen] = useState(false);
  /*
   * THE DRAWER'S BACK ENTRY AND ITS EXIT (task t-layers). Android Back pops
   * the drawer's same-URL marker and closes it; every other close goes
   * through `closeDrawer`, which takes the marker off again. `usePresence`
   * keeps it mounted through the slide out (none under reduced motion).
   */
  const closeDrawer = useOverlayEntry(drawerOpen, () => setDrawerOpen(false));
  const drawerPresence = usePresence(drawerOpen);
  /*
   * THE CONVERSATION LIST'S OWN SURFACE (task 01a0a5f2).
   *
   * It used to be the drawer's first section, rendered inline, and it grew
   * until every entity kind in the app sat below it. `MobileThreadsSheet`'s
   * head carries the reasoning; what matters here is that the state is the
   * SHELL'S, like `drawerOpen` and `accountOpen` beside it, so the sheet is a
   * sibling of the screen rather than a child and survives the screen changing
   * underneath it.
   */
  const [chatsOpen, setChatsOpen] = useState(false);
  /* THE CONVERSATION INVENTORY, SCOPED TO THE PROJECT IT CAME FROM. The hook
     above this component owns the invariant and says why it is a hook; the
     shell's only job is to hold nothing else. `threadsKnown` rides along
     INSIDE it rather than sitting here, because a space switch has to clear
     it with the rows it describes — see the hook's own note. */
  const { threads, setThreads, threadId, setThreadId } =
    useSpaceScopedChat(spaceId);
  /* The classic chat screen, which has no header. With the bar every page has one. */
  const onChatScreen = chatting && !framed;
  /* A new chat, asked for from another screen: the classic chat screen would open the last one there was. */
  const [freshChat, setFreshChat] = useState(false);
  /* A CONVERSATION, OR A NEW ONE. With the bar each is a page with its address; the classic screen holds which one it is. */
  const goToChat = (id: EntityId | null) => {
    setThreadId(id);
    setFreshChat(id === null);
    if (props.home === undefined) {
      if (!chatting) navigateTo(HOME);
      return;
    }
    const threadId = framed ? id : null;
    if (!chatting || addressed !== threadId) navStore.getState().navigate({ view: 'home', root: { type: 'chats', threadId } });
  };

  /*
   * THE DRAWER IS TOP-LEVEL NAVIGATION (CONTRACT §5 ruling 3, 2026-10-18): a
   * drawer destination — a kind tree's item or See all, a pin, a foot row —
   * RESETS the stack to [Home, destination] rather than pushing on top of
   * whatever was open. Home is the shell's floor (the `dashboard` root), so the
   * reset is: empty every screen's entity stack, then navigate. An item then
   * opens as the ONLY entry on its kind's screen, so Up lands on that kind's
   * list and the next Up on Home, never on an entity left open before.
   *
   * Browser history still gets its ordinary push (ruling 1: Back is real
   * history and is never fought); what resets is the in-app stack Up walks.
   */
  /* THE DRAWER'S "NEEDS YOU" COUNT — what waits for this person, as the page it
     leads to counts it. What waits for others is behind the bell. */
  const needsYou = useNeedsYou();
  /* Not known is not nothing: until it is ready the bar has no number, and nothing here says that something waits. */
  const needsYouCount = needsYou.ready ? needsYou.count : 0;
  const resetScreenStacks = useCallback(() => {
    screenStackStore.getState().clearAll();
    /* The ‹ stack too: what follows lands as the only entry above Home. */
    resetToHomeFloor();
  }, []);
  const drawerNavigateTo = useCallback(
    (target: MenuTarget) => {
      resetScreenStacks();
      navigateTo(target);
    },
    [navigateTo, resetScreenStacks],
  );

  const openChat = (id: EntityId) => {
    resetScreenStacks();
    goToChat(id);
  };
  const openNewChat = () => {
    /* From Home it opens over Home, which stays below it: ‹ leads back there, also from the conversation it becomes. */
    if (!atHome) resetScreenStacks();
    goToChat(null);
  };
  const onSelection = (id: EntityId | null) => {
    if (!framed) setThreadId(id);
    /* Its first message gave a new chat an id. The conversation takes the place of the empty page, so Back does not lead
       to one with nothing in it. */
    else if (id && chatting && !addressed) navStore.setState((s) => ({ view: { view: 'home', root: { type: 'chats', threadId: id } }, history: 'replace', revision: s.revision + 1 }));
    /* "Start a new chat" on somebody else's: the page leaves that chat, and so do its name and its address. */
    else if (id === null && addressed) openNewChat();
  };

  /* THE LAST CONVERSATION is one press away: the bar's Chats opens it, and ‹ leads from it to the list. */
  const chatNow = addressed ?? (activeTarget?.type === 'kind' && activeTarget.ref === CHATS_ROOT_LIST_KIND ? screenStack.selected : null);
  useEffect(() => {
    if (chatNow) keepLastChat(spaceId, chatNow);
  }, [spaceId, chatNow]);
  const pins = useStore(useMemo(() => getRailStore(spaceId), [spaceId]), (s) => s.pins);
  const openType = (kind: string) => {
    const inChats = activeTarget?.type === 'kind' && activeTarget.ref === CHATS_ROOT_LIST_KIND;
    const last = kind === CHATS_ROOT_LIST_KIND && !inChats ? lastChat(spaceId) : null;
    if (last) return openChat(last);
    resetScreenStacks();
    if (isAgentType(kind) && props.agentsBoard) props.agentsBoard.open();
    else navigateTo({ type: 'kind', ref: kind });
  };
  const typeOnScreen = (kind: string) =>
    (activeTarget?.type === 'kind' && activeTarget.ref === kind) || (isAgentType(kind) && props.agentsBoard?.current === true);

  /*
   * ── UNSEEN HAD TO SURVIVE THE TAB BAR (owner ruling 5) ──────────────────
   *
   * Inbox left the always-visible row, so without this the drawer would be a
   * strictly worse Inbox and the whole change would be a regression. The ☰
   * carries the indicator; the drawer's kind rows carry their own numbers.
   *
   * THREE-VALUED, and that is the point: `null` means nothing could be counted
   * — `useGateData` swallows a failed `spaces.counts` so the counters can never
   * cost the boot — and a dot there would claim an all-clear nobody
   * established. ABSENT IS NOT ZERO, and it is not "unread" either.
   */
  const unseen = anyUnseen(data.countsFor);
  /*
   * THE CHAT SCREEN HAS NO HEADER (task t-topbar, product ruling over audit
   * B2), so the attention segment that lives in the header has nowhere to sit
   * there. Its number rides on the floating ☰: a request waiting on YOU is a
   * reason to open the menu, whose first row leads to it. Mine only — "waiting
   * on someone" is not a reason to interrupt the one screen with no chrome.
   */
  const waiting = onChatScreen ? needsYouCount : 0;
  const menuLabel = [
    'Navigation',
    unseen === true ? 'unread items' : null,
    waiting > 0 ? `${waiting} ${waiting === 1 ? 'needs' : 'need'} you` : null,
  ]
    .filter(Boolean)
    .join(', ');

  /* ☰ — ON EVERY SCREEN (owner ruling 4), because it is the only navigation
     this shell has left. In the header everywhere but chat; FLOATING over the
     transcript on chat, where there is no header to hold it.

     IT CARRIES THE UNREAD FACT. `unseen === true` draws the indicator;
     `false` and `null` both draw nothing, and they are different states for a
     reason the `unseen` block above states in full. */
  const menuButton = (
    <button
      type="button"
      className={onChatScreen ? 'mobile-header__menu mobile-float-menu' : 'mobile-header__menu'}
      data-testid="mobile-drawer-menu"
      aria-haspopup="dialog"
      aria-expanded={drawerOpen}
      aria-label={menuLabel}
      onClick={() => setDrawerOpen(true)}
    >
      <VectorIcon paths={MENU_ART} size={20} strokeWidth={1.6} />
      {/* Waiting-on-you outranks unread. */}
      {waiting > 0 ? (
        <span className="mobile-header__count" aria-hidden>{waiting > 99 ? '99+' : waiting}</span>
      ) : unseen === true ? (
        <span className="mobile-header__dot" aria-hidden />
      ) : null}
    </button>
  );

  /* NO HEADER ON THE CHAT SCREEN (task t-topbar). The transcript runs to the
     top edge under a floating ☰; New chat is in the drawer, and the account
     is the drawer's foot row. Every other screen keeps the header, where the
     title is the only thing that names the screen. */
  const upLabel = chevron?.label ?? `Up to ${upTarget ? getKind(upTarget.ref).labelPlural : title}`;
  const runUp = () => {
    if (chevron) {
      chevron.run();
      return;
    }
    if (screenStack.selected) {
      screenStack.pop();
      return;
    }
    if (upTarget) props.onStepUp?.(upTarget);
  };
  /*
   * THE SAME ‹ FOR A SCREEN THAT HIDES THIS HEADER (the immersive session
   * page). The press reads the latest closure through a ref, so the context
   * value changes only when the label or the presence does, not every render.
   */
  const runUpRef = useRef(runUp);
  runUpRef.current = runUp;
  const upForScreen = useMemo<PhoneUp | null>(
    () => (showUp && !onChatScreen ? { label: upLabel, run: () => runUpRef.current() } : null),
    [showUp, onChatScreen, upLabel],
  );
  /*
   * THE BAR stands where a person chooses where to go. An open entry, a conversation and a craft have the whole height
   * and ‹, and with it the header's two buttons stand down, so the name of what is open has its line.
   */
  const inside = chatting || Boolean(screenStack.selected) || activeTarget?.type === 'entity'
    || (props.placed?.route.view === 'craft' && props.placed.route.craftId !== undefined);
  /* No space, so no place to lead to and nothing to make. The person's face stays: the other spaces and signing out. */
  const shut = !data.ready && Boolean(props.trouble);
  const places: MobilePlace[] = [
    {
      id: 'home', word: WORDS.home, icon: <VectorIcon paths={VIEW_ART.dashboard} size={22} />, current: atHome,
      open: () => drawerNavigateTo(HOME),
    },
    {
      id: 'needs-you', word: WORDS.needsYou, icon: <VectorIcon paths={RAIL_BELL_ART} size={22} />,
      count: needsYou.ready ? needsYouCount : null, says: needsYouCount === 1 ? '1 thing waits for you' : `${needsYouCount} things wait for you`,
      current: props.placed?.route.view === 'needsYou',
      open: () => {
        resetScreenStacks();
        props.onOpenNeedsYou?.();
      },
    },
    ...barTypes(pins, PHONE_BAR_TYPES).map((config): MobilePlace => ({
      id: config.kind, word: placeName(config), icon: <KindIcon kind={config.kind} size={22} />, current: typeOnScreen(config.kind),
      open: () => openType(config.kind),
    })),
  ];
  places.push({
    id: 'more', word: WORDS.more, icon: <VectorIcon paths={MORE_ART} size={22} strokeWidth={2} />, opens: 'dialog',
    current: !places.some((place) => place.current), open: () => setDrawerOpen(true),
  });
  const header = onChatScreen ? null : (
    <div className="mobile-header" data-names={openAgent ? 'agent' : openConversation && openItself ? 'conversation' : undefined} data-place={(framed && !inside) || undefined}>
      {framed ? null : menuButton}
      {/* Rendered ONLY when something is open. A chevron at a screen root would
          be dead chrome that either does nothing or leaves the app; the ☰
          beside it is the navigation there. The two coexist and mean different
          things — ☰ goes to a destination, the chevron goes UP one screen —
          which is exactly the distinction the tab bar could never draw. */}
      {showUp ? (
        <button
          type="button"
          className="mobile-header__back"
          /* The label names WHERE UP GOES, which for an entity is its
             collection and for an open entity on a kind screen is that screen.
             "Up to Tasks" is a promise the press then keeps. */
          aria-label={upLabel}
          data-testid="mobile-header-back"
          onClick={runUp}
        >
          <VectorIcon paths={CHEVRON_UP_ART} size={20} strokeWidth={1.6} />
        </button>
      ) : null}
      {/* The chat screen has no header at all now (see `header` above); on
          every screen that does, the title names something nothing else on
          the screen can (a channel, an entity, a refusal). */}
      {atHome && !framed ? (
        /* Home is named by its Space, and there the Space is changed. */
        props.viewerActor ? (
          <button
            type="button"
            className="mobile-header__home"
            data-testid="mobile-header-space"
            aria-haspopup="dialog"
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen(true)}
          >
            <span>{props.spaceLabel ?? 'tm8'}</span>
            <VectorIcon paths={CHEVRON_DOWN_ART} size={14} strokeWidth={1.6} />
          </button>
        ) : <span className="mobile-header__home"><span>{props.spaceLabel ?? 'tm8'}</span></span>
      ) : (
      <span className="mobile-header__titles">
        {framed ? null : <span className="mobile-header__space">{props.spaceLabel ?? 'tm8'}</span>}
        {/*
          DEF-033 — THE `title=` IS GONE, AND NOT REPLACED WITH ANOTHER TOOLTIP.

          It read `title={title}` and its comment said truncation must hide text
          rather than destroy it. The intent was right; the mechanism is dead on
          the device this shell exists for. `title=` renders on HOVER, and a
          phone has no hover — so the one recourse a truncated header offered
          was unreachable by every user of it. The shell was shipping exactly
          the pattern DEF-032 asks the lanes to remove.

          Nothing is destroyed by removing it: the title is now the entity's
          NAME rather than its uuid (see `titleOf`), the same string is on the
          screen below, and the full address is one tap away in Copy link. A
          truncated name that is legible-as-far-as-it-goes is an honest fold. A
          tooltip nobody can open is decoration that claims to be a recourse.
        */}
        {/* The name of the page, as in the top of the laptop: the first heading a screen reader finds. */}
        <h1 className="mobile-header__title">{title}</h1>
      </span>
      )}
      {/* COPY LINK IS IN THE DRAWER NOW (owner ruling, 2026-08-19).
          It sat here beside the title, and the reasoning held — the thing being
          shared is a PAGE — but the header is 53px shared by five things and
          this is the one of them nobody reaches for in a session. It is a verb
          about the current screen, which is exactly what the drawer is a list
          of, and it costs the title band nothing there. The `onChatScreen`
          exemption travels with it (see `share` below): the chat screen's page
          is the space's front door, an address every viewer already has. */}
      {/*
        DEF-003 — THE ACCOUNT AFFORDANCE.

        Rendered only when the host handed down something to put behind it. On a
        `GateApp` mounted without an auth gate (every existing test) there is no
        actor and no sign-out verb, so there is no control — the same rule
        `auth/AccountMenu` follows when it returns null outside a gate.
      */}
      {/* ATTENTION v2 (chapter 4 "Phone", tab 7): the top-bar segment as one
          button — the mine count — opening the same list as a sheet. Renders
          nothing when no request is open or no attention module is mounted. */}
      {framed ? null : <AttentionHeaderButton expanded={attentionOpen} onOpen={() => setAttentionOpen(true)} />}
      {/* More, of the entry that is open: the page of the entry puts it here (`EntityMore`). */}
      {inside && !chatNow ? <span ref={setHeaderHost} className="mobile-header__more" /> : null}
      {/* A chat's own Messages and Links. A new one has none yet, and no address to have them at. */}
      {framed && chatNow ? (
        <button type="button" className="mobile-header__new" aria-haspopup="dialog" aria-expanded={chatMore === chatNow} data-testid="mobile-chat-more" onClick={() => setChatMore(chatNow)}>
          {WORDS.more}
        </button>
      ) : null}
      {framed && !inside && !shut ? (
        <button type="button" className="mobile-header__new" aria-haspopup="dialog" aria-expanded={newOpen} data-testid="mobile-new" onClick={() => setNewOpen(true)}>
          <VectorIcon paths={PLUS_ART} size={16} strokeWidth={1.8} />
          {WORDS.new}
        </button>
      ) : null}
      {props.viewerActor && !(framed && inside) ? (
        <button
          type="button"
          className="mobile-header__account"
          data-testid="mobile-account-menu"
          aria-haspopup="dialog"
          aria-expanded={accountOpen}
          aria-label="Account, space and appearance"
          onClick={() => setAccountOpen(true)}
        >
          <Avatar
            actorId={props.viewerActor.id}
            provenance={props.viewerActor.isAgent ? 'agent' : 'human'}
            label={props.viewerActor.displayName}
            size={22}
            src={props.viewerActor.avatar ?? null}
          />
        </button>
      ) : null}
    </div>
  );

  /* The chat screen stands over Home and has no header, so its way back floats beside the ☰. */
  const floatBack = onChatScreen && chevron ? (
    <button type="button" className="mobile-float-back" aria-label={chevron.label} data-testid="mobile-float-back" onClick={runUp}>
      <VectorIcon paths={CHEVRON_UP_ART} size={20} strokeWidth={1.6} />
    </button>
  ) : null;

  return (
    /* NO `tabBar`. The region is still a frame slot and `MobileFrame` renders
       it conditionally, so an unfilled one leaves no dead band — see the block
       where `TABS` used to be for why it is unfilled. */
    <MobileFrame
      {...(header ? { header } : { float: <>{menuButton}{floatBack}</> })}
      {...(framed && !inside && !shut ? { tabBar: <MobileTabBar places={places} /> } : {})}
      notices={props.notices}
      sheet={<div className="msheet-host" ref={setSheetHost} />}
    >
      {/* INSIDE THE BOUNDARY, so a screen that throws while a sheet is open
          still loses only the screen. The host itself is a frame region and
          sits outside — a boundary that took the sheet host down with the
          screen would leave the next screen unable to open one at all. */}
      <CatchBoundary label="mobile-view">
        <MobileSurfaceProvider sheetHost={sheetHost} headerHost={headerHost} up={upForScreen}>
          {screenFor(props, {
            soloConversation: true,
            home: atHome ? props.home : undefined,
            /* With the bar: the conversation in the address, or an empty one. The classic screen opens the latest there is,
               unless a new one was asked for. */
            routeThreadId: framed ? addressed : threadId,
            coldStart: framed || freshChat ? 'composer' : 'latest',
            /* THE PUBLISH ITSELF MARKS THE COUNT KNOWN — inside the hook, so
               that a space switch cannot leave the flag behind. */
            onThreadsChange: setThreads,
            onSelectionChange: onSelection,
            openAccount: props.viewerActor ? () => setAccountOpen(true) : undefined,
          })}
          {/* THE DRAWER. Rendered beside the screen rather than inside it,
              exactly like the account sheet below: it portals through the
              surface context, and a panel that unmounted with its screen could
              not survive the screen changing under it — which for a NAVIGATION
              panel is the whole job, since navigating is what changes the
              screen.

              PICKING A CONVERSATION ALSO NAVIGATES. The thread selection is
              shell state (there is still no `?thread=` route, see above), so a
              thread picked from the Docs screen has to send the viewer to the
              chat screen or the pick would silently do nothing visible. */}
          {drawerPresence.mounted ? (
            <MobileDrawer
              closing={drawerPresence.closing}
              spaceLabel={props.spaceLabel ?? 'tm8'}
              spaceId={spaceId}
              {...(framed ? { onBar: barTypes(pins, PHONE_BAR_TYPES).map((config) => config.kind) } : {})}
              activeTarget={activeTarget}
              navigateTo={drawerNavigateTo}
              countsFor={data.countsFor}
              /* The header's Copy link, re-hosted. Built HERE because the
                 address is the shell's answer — `activeTarget` and the open
                 entity are shell state — and handed over as an element so the
                 drawer does not acquire a second opinion about routing. */
              share={
                onDashboard ? null : (
                  <CopyLinkControl
                    spaceId={spaceId}
                    target={activeTarget ?? { type: 'view', ref: 'workspace' }}
                    openEntity={props.openEntity}
                    {...(props.placed ? { routeView: props.placed.route } : {})}
                  />
                )
              }
              /* THE TREES READ THE SAME ROWS THE PHONE LIST DRAWS — the
                 unfiltered read, hydrated per kind when its section opens. */
              rowsOf={(kind) => data.rowsFor(kind)(undefined)}
              ensureKind={data.ensureKind}
              livenessOf={data.livenessOf}
              onOpenEntity={(id, kind) => {
                resetScreenStacks();
                openEntityOnPhone(navigateTo, id, kind);
              }}
              /* PICKING A CONVERSATION ALSO NAVIGATES, exactly as the
                 conversation list's pick does below, and it stands over Home,
                 the stack's floor. */
              onOpenChat={openChat}
              onOpenChats={() => (framed ? drawerNavigateTo({ type: 'kind', ref: CHATS_ROOT_LIST_KIND }) : setChatsOpen(true))}
              observing={props.placed?.route.view === 'observe'}
              {...(props.onOpenObserve ? { onOpenObserve: () => { resetScreenStacks(); props.onOpenObserve?.(); } } : {})}
              {...(props.home !== undefined && !framed ? { home: { current: atHome, open: () => drawerNavigateTo(HOME) } } : {})}
              {...(props.agentsBoard ? { agentsBoard: { current: props.agentsBoard.current, open: () => { resetScreenStacks(); props.agentsBoard?.open(); } } } : {})}
              needsYouCount={needsYouCount}
              {...(props.onOpenNeedsYou ? { onOpenAttention: () => { resetScreenStacks(); props.onOpenNeedsYou?.(); } } : {})}
              onNewThread={() => {
                resetScreenStacks();
                goToChat(null);
                closeDrawer();
              }}
              {...(props.viewerActor
                ? {
                    onOpenAccount: () => setAccountOpen(true),
                    accountName: props.viewerActor.displayName,
                  }
                : {})}
              onDismiss={closeDrawer}
            />
          ) : null}
          {/*
            THE ACCOUNT SHEET IS RENDERED INSIDE THE PROVIDER, because
            `MobileSheet` portals through the surface context and there is no
            host to portal into outside it. It is a sibling of the SCREEN rather
            than a child, so it survives a screen change — and it is inside the
            boundary, so a screen that throws while the sheet is open still
            loses only the screen.

            THE OPTIONAL VERBS ARE SPREAD, NEVER DEFAULTED. A
            `?? (() => undefined)` would hand the sheet a handler that exists
            and does nothing, switching off the very checks that keep its
            controls honest — the exact failure this file's switch docblock
            documents below for `onOpenEntity`. Absent stays absent.
          */}
          {/* THE CHAT SLOT, as a full-screen sheet (entity chat §3.1). A
              sibling of the screen for the drawer's reason: it outlives the
              screen under it, which is what lets Back close it and show the
              entity again. */}
          <PhoneChatSheet shell={props} sheetHost={sheetHost} />
          {attentionOpen ? (
            <BellSheet
              onDismiss={() => setAttentionOpen(false)}
              openByKind={props.openByKind}
              openView={props.onOpenView}
              openPage={props.placed?.route.view === 'needsYou' ? undefined : props.onOpenNeedsYou}
              openAfter={(open) => {
                openAfterBell(open);
                setAttentionOpen(false);
              }}
            />
          ) : null}
          {framed && chatNow && chatMore === chatNow ? (
            <ChatMore
              data={data}
              chatId={chatNow}
              viewerMemberId={props.viewerMemberId}
              onDismiss={() => setChatMore(null)}
              /* The page first and then the sheet away: closed first, its step back would undo the page. */
              onOpenEntity={(id) => withEntityKind(id, (ref) => data.detailOf(ref)?.kind, (ref) => data.seam.entity(ref), (ref, kind) => {
                openEntityOnPhone(navigateTo, ref, kind);
                setChatMore(null);
              })}
            />
          ) : null}
          {newOpen ? (
            <MobileNewSheet
              onDismiss={() => setNewOpen(false)}
              onStartAgent={props.onOpenView ? () => {
                openAfterNew(() => props.onOpenView?.({ view: 'newSession' }));
                setNewOpen(false);
              } : undefined}
              onNewChat={() => {
                openAfterNew(openNewChat);
                setNewOpen(false);
              }}
              /* What the ＋ of a list does: the entry is there at once, under a name to write over, and open. */
              onMake={async (kind) => {
                const config = getKind(kind);
                const made = await data.seam.commands.createEntity(newEntityInput(spaceId, creatableKind(kind)!, placeholderNameFor(config, placeholderTitleFor(config.label)), null));
                data.reconcileCommand(made);
                const id = createdIdOf(made);
                if (id === null) throw new Error(`the ${typeWords(config).one.toLowerCase()} was made, but not which one it is. You find it in its list.`);
                openAfterNew(() => openEntityOnPhone(navigateTo, id, kind));
                setNewOpen(false);
              }}
            />
          ) : null}
          {/* THE CONVERSATION LIST. A sibling of the screen for the drawer's
              own reason — it must survive the screen changing, because picking
              a conversation from the Docs screen IS a screen change. */}
          {chatsOpen ? (
            <MobileThreadsSheet
              threads={threads}
              selectedThreadId={threadId}
              onSelectThread={(id) => {
                /* PICKING ALSO NAVIGATES. Thread selection is shell state
                   (there is still no `?thread=` route), so a conversation
                   picked from the Docs screen has to send the viewer to the
                   chat screen or the pick would silently do nothing visible. */
                goToChat(id);
                setChatsOpen(false);
              }}
              onNewThread={() => {
                goToChat(null);
                setChatsOpen(false);
              }}
              onDismiss={() => setChatsOpen(false)}
            />
          ) : null}
          {accountOpen && props.viewerActor ? (
            <MobileAccountSheet
              actor={props.viewerActor}
              spaces={props.spaces ?? []}
              activeSpaceId={spaceId}
              {...(props.onSelectSpace ? { onSelectSpace: props.onSelectSpace } : {})}
              {...(props.theme && props.onThemeChange
                ? { theme: props.theme, onThemeChange: props.onThemeChange }
                : {})}
              {...(props.stylePicker ? { stylePicker: props.stylePicker } : {})}
              onDismiss={() => setAccountOpen(false)}
            />
          ) : null}
        </MobileSurfaceProvider>
      </CatchBoundary>
    </MobileFrame>
  );
}

/**
 * Route → phone screen. Total over what the phone can render, and HONEST about
 * what it cannot.
 *
 * The desktop switch used to end in a silent fallthrough to the workspace, and
 * repairing that was the change that made this whole lane safe to build on. This
 * switch does not repeat the mistake: an arrangement with no phone screen says
 * so and offers the tabs, rather than drawing something the address does not
 * name.
 */
/**
 * What the chat screen needs from the shell that the ROUTE does not carry: the
 * hosted-column arrangement, the selected thread, and the way the list gets
 * back out to the sheet that draws it. A second parameter rather than three
 * more `MobileShellProps` — these are the shell's own internal state, not
 * something a host wires, and putting them on the public props would invite one.
 */
/**
 * THE PHONE'S CHAT SLOT HOST — `EntityChatSlot`, and nothing but it, covering
 * the whole frame (§3.1, Phone row).
 *
 * Portalled into the frame's always-mounted sheet host rather than drawn as a
 * `MobileSheet`: that sheet brings its own title and ✕, and the slot's panel
 * already carries both (the subject chip and Close). It inherits the frame's
 * keyboard shrink the same way `MobileSheet`'s full variant does — `inset: 0`
 * against a frame that is already measured without the keyboard.
 *
 * Back closes it: opening the slot PUSHED an entry, so the phone's own back
 * gesture pops the slot off the address and the screen underneath is the
 * entity the chat was opened from.
 */
function PhoneChatSheet({ shell, sheetHost }: { shell: MobileShellProps; sheetHost: HTMLDivElement | null }) {
  const slot = useChatSlot();
  if (!slot || !sheetHost) return null;
  const { data } = shell;
  /* A tap on the subject (or an entity link in the chat) uncovers the screen
     first — the chat is on top of everything — and only then navigates, when
     the entity is not already the screen underneath. */
  const open = (id: EntityId) => {
    navStore.getState().closeChat();
    if (id === shell.openEntity) return;
    withEntityKind(
      id,
      (ref) => data.detailOf(ref)?.kind,
      (ref) => data.seam.entity(ref),
      (ref, kind) => openEntityOnPhone(shell.navigateTo, ref, kind),
    );
  };
  return createPortal(
    <div
      className="ecp-phone"
      role="dialog"
      aria-modal="true"
      aria-label="Chat"
      data-testid="entity-chat-phone-sheet"
    >
      <EntityChatSlot
        seam={data.seam}
        spaceId={shell.spaceId}
        nodeKey={shell.nodeKey}
        skillOptions={data.skillOptions}
        viewerName={shell.viewerActor?.displayName}
        viewerMemberId={shell.viewerMemberId}
        onOpenEntity={open}
        onOpenSubject={open}
        subjectOf={(id) => {
          const detail = data.detailOf(id);
          return detail ? { title: detail.title, kind: detail.kind } : undefined;
        }}
        teammateLabel={(id) => data.launch.teammates.find((teammate) => teammate.id === id)?.name ?? null}
      />
    </div>,
    sheetHost,
  );
}

/**
 * THE BELL'S SHEET. What a request leads to opens once the sheet is gone, and so
 * does the page with the same list. A sheet that the person closed opens nothing
 * any more, however late its answer comes.
 */
function BellSheet({ onDismiss, openByKind, openView, openPage, openAfter }: {
  onDismiss(): void;
  openByKind: OpenByKind | undefined;
  openView: ((view: NavView) => void) | undefined;
  openPage: (() => void) | undefined;
  openAfter(open: () => void): void;
}) {
  const there = useRef(false);
  useEffect(() => {
    there.current = true;
    return () => {
      there.current = false;
    };
  }, []);
  return (
    <AttentionSheet
      onDismiss={onDismiss}
      {...(openView ? { onOpenView: (view: NavView) => openAfter(() => openView(view)) } : {})}
      {...(openPage ? { onOpenPage: () => openAfter(openPage) } : {})}
      onOpenEntity={(id, kind) =>
        openByKind?.(id, kind, (open) => {
          if (there.current) openAfter(open);
        })
      }
    />
  );
}

interface ChatHosting {
  readonly soloConversation: true;
  /** Home, while it is on the screen instead of a conversation. */
  readonly home: ReactNode | undefined;
  /** What the chat opens on where no conversation is named: an empty one, or the last there was. */
  readonly coldStart: 'composer' | 'latest';
  readonly routeThreadId: EntityId | null;
  readonly onThreadsChange: (threads: readonly ChatThreadSummary[]) => void;
  /** The screen's RESOLVED selection coming back up — see the block over
   *  `threadId` for why a one-way push left "New conversation" inert. */
  readonly onSelectionChange: (rootId: EntityId | null) => void;
  /** Opens the account sheet; absent where the shell has no viewer to show. */
  readonly openAccount: (() => void) | undefined;
}

/** The chat screen. What it opens on is decided once, as it mounts: later a changed answer would read the chats again. */
function PhoneChat({ coldStart, ...screen }: ChatHomeSurfaceProps & { coldStart: ChatHosting['coldStart'] }) {
  const [start] = useState(coldStart);
  return <ChatHomeSurface {...screen} coldStart={start} />;
}

function screenFor(props: MobileShellProps, chat: ChatHosting): ReactNode {
  const { data, activeTarget, reasons, onNotice } = props;
  if (!data.ready && props.trouble) return props.trouble;
  if (!data.ready)
    return (
      /*
       * DEF-038 — "Loading…" IS NOT AN HONEST LOADING STATE ON A PHONE.
       *
       * This shell hydrates by paging the space's whole event log: over 25s on
       * a large space, and on cellular the reader is looking at one word on
       * blank paper for all of it with nothing saying whether it is working.
       * It has already cost this program evidence — one capture in the
       * before-run photographed exactly this and is VOID, and a second came
       * back under-hydrated at 390 against 626 chars at 430 on the same build.
       *
       * WHAT IS FIXED HERE AND WHAT IS NOT, stated plainly rather than implied.
       * The PAGING STRATEGY is not fixed here; it lives in `src/data/` and it
       * is a real piece of work that nobody owns yet — `connection.ts`
       * `prepareSpace()` walks the space's whole event log 500 rows at a time,
       * SERIALLY, before `ready` can flip, and this space's log is ~100k rows,
       * which is ~200 round trips a phone pays over cellular. What is fixed
       * here is the shell's own honesty while it pays them.
       *
       * AND HONEST NO LONGER MEANS STATIC. Two sentences on blank paper for
       * thirty seconds is honest and still reads as a dead app: nothing on the
       * screen MOVES, so there is no evidence the wait is a wait rather than a
       * hang. The desktop gate has answered this since the kit landed —
       * `BootLoader`, the tm8 wordmark with the ribbon 8 turning on its own
       * axis — and the phone, the device that waits LONGEST, was the one
       * surface not using it.
       *
       * `BootLoader`'s own header scopes it to boot and boot only, and this IS
       * boot: `data.ready` is false because `openSpace` + `hydrate` have not
       * returned, so there is no space, no menu and no geometry a skeleton
       * could honestly trace. Same state, same component. It carries its own
       * `role="status"` + live region, so a screen reader is still told rather
       * than left on a silent screen.
       *
       * The wrapper is not decoration. `main.mobile-frame__content` is a
       * BLOCK (see `mobile-screens.css` §1), so `.kit-boot`'s `flex: 1`
       * resolves to nothing there and the mark would sit jammed against the
       * header instead of centred. `.mobile-boot` is the flex column that
       * gives it a height to fill — the same trick `.mobile-empty` uses, kept
       * separate because that class also styles a first-child statement in
       * the serif and would restyle the loader's own parts.
       */
      <div className="mobile-boot" data-testid="mobile-loading">
        <BootLoader label="Opening your space" detail="A large space takes a while on a slow connection." />
      </div>
    );
  if (props.placed) return props.placed.screen;
  if (!activeTarget) {
    if (props.arriving === 'reading') return <Opening />;
    return (
      <NoScreen
        {...noScreenWords(props.arriving === 'missing' ? 'gone' : 'nowhere', '')}
        door={homeDoor(() => props.navigateTo({ type: 'view', ref: 'dashboard' }))}
        testId="mobile-unrouted"
      />
    );
  }

  if (activeTarget.type === 'kind') {
    return (
      <EntityView
        data={data}
        kind={activeTarget.ref}
        reasons={reasons}
        onNotice={onNotice}
        {...(props.serverBaseUrl ? { serverBaseUrl: props.serverBaseUrl } : {})}
        {...(props.viewerMemberId ? { viewerMemberId: props.viewerMemberId } : {})}
        onKindChange={(next) => props.navigateTo({ type: 'kind', ref: next })}
        onOpenEntityPage={(id, kind) => openEntityOnPhone(props.navigateTo, id, kind)}
        /*
         * DEF-045 — THE LAYOUT MODE IS ROUTE STATE, AND THIS ARM WAS DROPPING IT.
         *
         * `EntityView` declares `mode` and `groupBy`/`onGroupBy`, the desktop
         * host threads them, and this arm passed none of them: a phone URL
         * carrying `mode=board` rendered the LIST. The address and the screen
         * disagreed, on the one device where the address is how the screen was
         * arrived at.
         *
         * `nav-targets.ts` has carried `mode` on a kind view all along; it was
         * threaded on one shell and dropped on the other. This is the same law
         * this file opens with — one navigation state, two renderings — and the
         * phone rendering was quietly holding a second copy of part of it.
         *
         * THE WRITE HALF IS GONE (2026-08-19): the layout toggle was removed
         * from every entity list, on this shell and the desktop alike, so the
         * address is the only thing that can ask for a mode. That also retires
         * DEF-013, which was that toggle's touch target.
         */
        {...(activeTarget.mode !== undefined ? { mode: activeTarget.mode } : {})}
        {...(activeTarget.groupBy !== undefined ? { groupBy: activeTarget.groupBy } : {})}
        onGroupBy={(g) => props.navigateTo({ ...activeTarget, groupBy: g })}
        /* THE PHONE LIST'S SORT AND NARROWING ARE ROUTE STATE (t-lists), the
           same as `groupBy` above: a sorted, filtered list survives a reload
           and travels with a shared link. Defaults are left out of the
           address, so an untouched list keeps its plain `k/` URL. */
        {...(activeTarget.sortBy !== undefined ? { sortBy: activeTarget.sortBy } : {})}
        {...(activeTarget.pick !== undefined ? { pick: activeTarget.pick } : {})}
        onListPick={(next) => {
          const { sortBy: _sort, pick: _pick, ...rest } = activeTarget;
          props.navigateTo({ ...rest, ...next });
        }}
        /*
         * DEF-004 — THE PHONE'S DOOR INTO LAUNCH, and it is THIS arm because
         * there is nowhere else it could be.
         *
         * The workspace is refused forever by owner ruling, and this is the
         * only phone screen that hosts a list of launchable entities. So the
         * route is: the Tasks tab → a task row's `Run ▸` → the full sheet.
         *
         * ONE TAP, NOT TWO, and that falls out of a rule that already exists
         * rather than a phone special case. `RowAction` reads
         * "the sheet OUTRANKS the inline expand": where a host mounted the
         * full sheet, Run opens it directly and the tile never expands into the
         * anchored quick-config card. That card is a desktop popover — it hangs
         * off a 22px cluster button and does not survive the trip to 390px —
         * so the phone wanting to skip it and the existing rule wanting to skip
         * it are the same want, and no branch here has to say so.
         *
         * NOT THE LIST HEADER. `useSessionStart` omits `launch-session` from
         * its wired actions deliberately and permanently — a list header has no
         * subject to name — so the Sessions header draws no launch control at
         * all, by design and not by omission. The subject comes from a ROW.
         *
         * Every one is spread, so a host that wires none of them leaves Run
         * refused-with-reason instead of live-looking and inert.
         */
        {...(props.onLaunchOpen ? { onLaunchOpen: props.onLaunchOpen } : {})}
        {...(props.onChatAbout ? { onChatAbout: props.onChatAbout } : {})}
        {...(props.launchSubjectId !== undefined ? { launchSubjectId: props.launchSubjectId } : {})}
        {...(props.launchRefusal !== undefined ? { launchRefusal: props.launchRefusal } : {})}
        {...(props.launchInFlight !== undefined ? { launchInFlight: props.launchInFlight } : {})}
        {...(props.onLaunchCancel ? { onLaunchCancel: props.onLaunchCancel } : {})}
        {...(props.onLaunchSubmit ? { onLaunchSubmit: props.onLaunchSubmit } : {})}
        {...(props.onLaunchDispatch ? { onLaunchDispatch: props.onLaunchDispatch } : {})}
      />
    );
  }

  if (activeTarget.type === 'entity') {
    /*
     * DEF-035 — THE KIND CHECK THE DESKTOP ALREADY HAS AND THIS SWITCH DID NOT.
     *
     * This arm tested `type === 'entity'` and nothing else, so EVERY entity
     * target rendered `ChannelView` — a voice room would have opened a message
     * feed against something that has none, and the feed would have looked
     * EMPTY rather than wrong. That is the misroute class this file's own
     * docblock says the desktop switch was repaired for; the repair landed
     * there (`GateApp`'s `voiceKind` guard) and not here.
     *
     * `landingOfRoute` carries the kind on the target explicitly, and its
     * comment says why: "Carrying the kind explicitly is what stops the
     * `type === 'entity'` branch from rendering a message feed for something
     * that has none." The fact was already on the target; this arm just was not
     * reading it.
     *
     * EVIDENCE STATUS, because it belongs beside the code and not only in the
     * ledger: this is the one row in the ledger NOT grounded in a capture. No
     * voice-room route was driven by the before-run. It is filed and fixed on a
     * code seam, honestly labelled as such, and the row does not close until
     * the build service drives a voice-room target and confirms this guard.
     *
     * The copy is the desktop's, verbatim, on purpose — two shells refusing the
     * same thing in two different sentences is how a product starts sounding
     * like two products.
     */
    if (activeTarget.kind !== CHANNEL_KIND) {
      /* THE GENERIC ENTITY PAGE (CONTRACT §5 ruling 7) — a kind with no phone
         screen and no list (a voice room, a message) still opens as a page:
         what it is, what it says, what it links to. It replaced the "doesn't
         have a phone screen" card, which stopped the reader at the door. */
      const detail = data.detailOf(activeTarget.ref);
      if (!detail) props.data.pull?.(activeTarget.ref);
      return (
        <PhoneEntityPage
          detail={detail}
          connections={data.connectionsOf(activeTarget.ref)}
          messages={data.messagesOf(activeTarget.ref)}
          onOpenEntity={(id, kind) => openEntityOnPhone(props.navigateTo, id as EntityId, kind)}
          downloadHref={(id) => data.seam.files.downloadHref(id as EntityId)}
          bodySlot={phoneBodyFor(detail, data.seam.commands, (id) =>
            withEntityKind(
              id,
              (ref) => data.detailOf(ref)?.kind,
              (ref) => readFleetEntity(ref, (r) => data.seam.entity(r)),
              (ref, kind) => openEntityOnPhone(props.navigateTo, ref, kind),
            ))}
        />
      );
    }
    return (
      <ChannelView
        data={data}
        channelId={activeTarget.ref as EntityId}
        reasons={reasons}
        onNotice={onNotice}
        {...(props.serverBaseUrl ? { serverBaseUrl: props.serverBaseUrl } : {})}
        /* EVERY CHIP PUSHES THE ENTITY'S PAGE (CONTRACT §4 ruling 1), as on the
           chat transcript: one push, no aside peek, Back is the channel. */
        onOpenEntityPage={(id) =>
          withEntityKind(
            id,
            (ref) => data.detailOf(ref)?.kind,
            (ref) => readFleetEntity(ref, (r) => data.seam.entity(r)),
            (ref, kind) => openEntityOnPhone(props.navigateTo, ref, kind),
          )
        }
      />
    );
  }

  /*
   * DEF-005 — THE PHONE CAN NOW OPEN AN ARBITRARY ENTITY, AND THE REASON IT
   * COULD NOT IS WORTH KEEPING RATHER THAN DELETING.
   *
   * What stood here before was a correct diagnosis with the wrong conclusion.
   * The diagnosis: `InboxScreen` renders its rows disabled-WITH-REASON, and
   * `EntityChip` renders an inert badge, by asking whether the callback EXISTS
   * — so passing `() => undefined` is not "no handler", it is a handler that
   * does nothing, and it switches the honest states off and turns every inbox
   * row into a live-looking control that swallows the press. That is exactly
   * right and it is why nothing is defaulted below.
   *
   * The conclusion — "wiring them for real is a phone workspace, not a
   * callback" — read the desktop's IMPLEMENTATION as the requirement. The
   * desktop opens an entity by navigating to the workspace and pushing a bare
   * id onto its panel stack, and the workspace is refused forever on a phone,
   * so the move looked impossible. But the phone already has the two halves it
   * needs and has had since the gate landed: a KIND SCREEN THAT HOSTS A STACK,
   * and the header chevron that pops it (CONTRACT.md §5). Navigate to the kind
   * and seed the id onto that screen's stack, which is precisely what the gate's
   * own DEF-002 fix does for a pasted `e/{id}` link (`GateApp.tsx:657`). The
   * shared store is the seam; `mobile/index.ts` says so in terms.
   *
   * WHAT IT COST TO GET WRONG, recorded because the shape is the point: the
   * before-run scored the inbox a PASS. Rows that cannot be opened have nothing
   * under 44px, `entity-detail-bare-link` reported `tapUnder44 = 0 of 6`, and
   * absence measured as health on one of the five destinations the tab bar
   * promises.
   *
   * `openEntityOnPhone` returns FALSE for a kind with no `k/` screen — the
   * `special`/`anchored` strategies have no route by design — and the reader is
   * told so out loud. Silence there would be RULE R13's failure verbatim: a
   * control that renders, presses and does nothing.
   *
   * Chat's chips are the other consumer this row named; they are wired on the
   * `dashboard` arm below (t-chips), through the same seam.
   */
  switch (activeTarget.ref) {
    case 'inbox':
      return (
        <InboxView
          seam={data.seam}
          /* Every kind opens now (ruling 7): a kind with no phone screen
             gets the generic entity page, so the E3 toast is gone. */
          onOpenEntity={(id, kind) => openEntityOnPhone(props.navigateTo, id, kind)}
        />
      );
    case 'help':
      /* HELP IS ON THE PHONE, and that is the point of it. The refusal card
         says "this still works on a desktop" — an honest thing to say about a
         three-pane workspace and an absurd one to say about the screen that
         explains what tm8 is. It is also the only screen here whose content is
         a DOCUMENT, which is the one shape a narrow column suits.
         `stacked` makes it one column: the contents, then a page over them
         with a back verb. */
      return <HelpScreen stacked />;
    case 'settings':
      /* SETTINGS IS ON THE PHONE (audit E1). Chat defaults, credentials and
         members are things people do from a phone, and the desktop shell's
         sections already lay out in one column; `stacked` gives them a list
         to start from and a way back. */
      {
        const screen = props.settingsScreen?.(chat.openAccount);
        if (screen) return screen;
      }
      return <RefusalCard reason="not-served" view="settings" navigateTo={props.navigateTo} />;
    case 'dashboard':
      if (chat.home !== undefined) return chat.home;
      return (
        <PhoneChat
          coldStart={chat.coldStart}
          seam={data.seam}
          spaceId={props.spaceId}
          nodeKey={props.nodeKey}
          {...(props.chatBridge ? { bridge: props.chatBridge } : {})}
          /* ONE SURFACE: the thread column is the header's sheet, not a band
             stacked above the conversation. See `ChatHosting` and the state
             that builds it. */
          soloConversation={chat.soloConversation}
          routeThreadId={chat.routeThreadId}
          onThreadsChange={chat.onThreadsChange}
          onSelectionChange={chat.onSelectionChange}
          viewerName={props.viewerActor?.displayName}
          viewerAvatar={props.viewerActor?.avatar}
          {...(props.viewerActor ? { viewerId: props.viewerActor.id } : {})}
          skillOptions={data.skillOptions}
          /* EVERY CHIP PUSHES THE ENTITY'S PAGE (t-chips, CONTRACT §4): a ref
             or tool-call chip in the transcript, a created-here row, the
             `about` chip. One push, so Back is the transcript at the scroll
             left. The kind is the read the chip already made (cached). */
          onOpenEntity={(id) =>
            withEntityKind(
              id,
              (ref) => data.detailOf(ref)?.kind,
              (ref) => readFleetEntity(ref, (r) => data.seam.entity(r)),
              (ref, kind) => openEntityOnPhone(props.navigateTo, ref, kind),
            )
          }
        />
      );
    default:
      /* The graph, Git, the file browser and Messages have no phone layout; Feed is on no device. Two different
         sentences, and which one is said follows `view-ref-screens.ts`, the table the laptop reads too. */
      return <RefusalCard reason={isUnbuiltViewRef(activeTarget.ref) ? 'not-built' : 'too-wide'} view={activeTarget.ref} navigateTo={props.navigateTo} />;
  }
}

/**
 * NOT ON THE PHONE: the screen by its name, why it is not here, and the nearest thing a phone does have
 * (`PHONE_INSTEAD`), or Home. It never opens that other thing by itself: what stands at an address is what the address
 * says, or a sentence about it.
 */
function RefusalCard({ reason, view, navigateTo }: { reason: NoScreenReason; view: MenuViewRef; navigateTo(target: MenuTarget): void }): ReactNode {
  const instead = reason === 'too-wide' ? PHONE_INSTEAD[view] : undefined;
  return (
    <div data-testid="mobile-not-on-phone" data-refusal={reason}>
      <NoScreen
        {...noScreenWords(reason, VIEW_PRESENTATION[view].label)}
        door={instead
          ? { label: instead.label, run: () => navigateTo(instead.target), testId: 'mobile-refusal-out' }
          : homeDoor(() => navigateTo({ type: 'view', ref: 'dashboard' }))}
      />
    </div>
  );
}
