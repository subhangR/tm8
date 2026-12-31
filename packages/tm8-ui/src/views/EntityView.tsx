/**
 * EntityView — the per-kind screen every rail kind-row opens.
 *
 * THE 2026-08-15 WORK-TAB RULING (Phase 3, refs/03-workspace.png), which
 * supersedes the 2026-07-31 centre-is-the-entity arrangement: the Work tab is
 * a THREE-PANE surface whose CENTRE is the collection.
 *
 *   CENTRE the entity list / board — the SAME `EntityListPanel` the workspace
 *          uses (search, filter chips, lifecycle tabs, sections, tiles),
 *          taking the width the detail column does not. The collection is the
 *          subject of this screen now; the rail beside it (MenuRail) holds the
 *          collections and views, so this list no longer needs to be one.
 *   RIGHT  the DETAIL PANEL — `EntityDetailPanel` at a viewer-set reading
 *          width, opened by selecting a row. Empty, it holds the space-wide
 *          attention triage rather than a blank.
 *   FAR RIGHT the AUX column, opened by clicking something INSIDE the detail:
 *          a linked entity, Discussion, or Connections. Absent until asked
 *          for; it never reserves space it is not using.
 *
 * WHY THE AUX COLUMN IS NOT A FOURTH TAB. Discussion and Connections are the
 * two tabs a reader wants BESIDE the document rather than instead of it —
 * "who said what about this paragraph" is a question you ask while looking at
 * the paragraph. Routing them out of the tab strip is what buys that, and it
 * is why `activeTab` is controlled here: the centre never navigates away from
 * Content on their account.
 *
 * GENERIC, ALL KINDS (§15.2). Nothing below asks which kind it is holding.
 * Docs are the kind this was verified against; tasks, teammates, sessions and
 * projects get the same three regions from the same code, because the only
 * per-kind facts on this screen — tiles, sections, filters, body archetype —
 * were already registry DATA before this change.
 *
 * ESC WALKS DOWN ONE RUNG PER PRESS: aux → detail → list.
 */
import { LoopsList } from '../loops/LoopsList';
import { projectRecordPort } from '../projects/project-record';
import { needsMeListSource } from '../attention/needs-me';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EntityId, EntityKind, ExecutionSpawnInput } from '@tm8/contract';
import {
  EntityDetailPanel,
  EntityListPanel,
  EmptyBody,
  NewContainerSheet,
  PANEL_TABS,
  countConnections,
  countMessages,
  panelActionContext,
  panelMenuItems,
  type ControlHost,
  type DetailReasons,
  type ListPicker,
  type PanelTab,
} from '../panels';
import { AttentionList, useAttentionOptional } from '../attention';
import { PanelResizer, useElementWidth, usePanelWidth } from '../kit';
import { ConnectionsTab } from '../panels/detail/tabs';
import type { ActionContext, ActionRef, CollectionMode, GroupByKey } from '../domain/types';
import { getKind } from '../domain/registry';
import { placeholderNameFor } from '../domain/title-grammar';
import { needsAttentionOf } from '../domain/needs-attention';
import {
  creatableKind,
  EditEntityDialog,
  EntityCreateControl,
  MemoryComposer,
  MemoryMarkComposer,
  placeholderTitleFor,
  useMemoryMarks,
  useMemoryWorkingSet,
  useNewTask,
} from '../authoring';
import { useEntityVerbs } from './useEntityVerbs';
import { screenKeyOf, useScreenStack } from '../stores/screenStackStore';
import { navStore } from '../stores/navStore';
import { EntityFab, MessagesDoorProvider, MobileSheet, useMobileSurface, type MessagesDoor } from '../mobile';
import { PhoneEntityList, openedFromList } from '../mobile-lists';
import { MESSAGES_ON_PAGE, PhoneEntityPage, PhoneMessages, hasPhoneScreen } from '../mobile-pages';
import { phoneBodyFor } from '../bridges/phone';
import type { SortKey } from '../domain';
import type { ListPick } from '../routes/types';
import type { Notice } from '../shell/notices';
import type { GateData } from './useGateData';
import { attachmentsFor } from '../files/port';
import { openEntityAndMarkRead } from './open-entity';
import { useLaunchPort } from './useLaunchPort';
import { mergePrPortFor } from './mergePrPort';
import { LaunchSheet, type DispatchSelection, type LaunchSelection } from './LaunchSheet';
import { composePanelActions, panelSessionControlsFor, usePanelPrimaries } from './usePanelPrimaries';
import { composeListActions, useChatAbout } from './useChatAbout';
import { useSessionStart } from './useSessionStart';
import { useNewContainerSheet } from './useNewContainerSheet';
import { useAddProjectSheet } from './useAddProjectSheet';
import { AddProjectSheet, addProjectPort } from '../projects';
import { useRowLifecycle } from './useRowLifecycle';
import { useMembershipSurface } from './membershipSurface';
import type { ContentSurface } from '../routes';
import { conversationSurfaceFor } from './conversationSurface';
import { channelFeedPortFromGateData } from './channel-feed-port';
import './entity-view.css';
import { debugSurfaceFor } from './debugSurface';
import { watchLiveFor } from './watchLive';
import { sessionStatsSurfaceFor } from './sessionStatsSurface';
import { sessionContextSurfaceFor } from './sessionContextSurface';
import { gitSurfaceFor } from './gitSurface';
import { changesSurfaceFor } from './changesSurface';
import { taskGitSectionFor } from './taskGitSection';
import { taskAccessSectionFor } from './taskAccessSection';
import { graphSurfaceFor } from './graphSurface';
import { storySurfaceFor } from './storySurface';
import { launchContextSurfaceFor } from './launchContextSurface';
import { crossSpaceRefsSurfaceFor } from './crossSpaceRefsSurface';
import { AuxEntityPanel } from './auxPanel';
import { EntityMap, LayoutSwitch, MapInspector, modelCaption } from '../entity-map';
import { nextMutationId } from '../authoring/commands';
import { opensInCraft, withEntityKind } from './openEntityOnPhone';
import { representedThreadMessageCount } from './message-thread';
import { useChatCounts } from '../entity-chat';

export interface EntityViewProps {
  data: GateData & { pull?: (id: string) => void };
  serverBaseUrl?: string;
  kind: string;
  reasons: DetailReasons;
  viewerMemberId?: string | null;
  onNotice(notice: Notice): void;
  /**
   * "Chat about this" — the row cluster's and the list header's verb, which is
   * a NAVIGATION to Home's composer with the subject bound. Supplied by the
   * shell (`chatAboutTarget`), because this screen takes navigation as a port
   * and must not reach the global store. Absent ⇒ the verb renders refused
   * with a reason rather than inert.
   */
  onChatAbout?(aboutId: EntityId | null): void;
  /** The rail row is the source of truth for WHICH kind; the in-panel kind
      switcher re-routes through it so the rail highlight never lies. */
  onKindChange?(kind: string): void;
  /**
   * Commits a quick-config spawn from a list tile's Run expand.
   *
   * This screen used to pass the list panel NO launch sources at all, so the
   * expand opened with an empty teammate select and an empty model select while
   * the identical panel in the workspace was fully populated. Reloading the page
   * returns to the workspace (GateApp's `activeTarget` starts there and is not
   * persisted), which is why the dropdowns "started working after a refresh".
   */
  onSpawn?(input: ExecutionSpawnInput): void | Promise<void>;
  /**
   * The full launch sheet, HERE TOO (user report 2026-08-09): tasks live on
   * this screen, and Run falling back to the inline expand exactly where
   * people launch from made the reorganized sheet unreachable in practice.
   * The shell owns the sheet state (same `useLaunchSheet` the workspace
   * uses); this screen only mounts the overlay and forwards the verbs.
   * All optional — a host that wires none keeps the honest inline fallback.
   */
  onLaunchOpen?(id: EntityId): void;
  launchSubjectId?: EntityId | null;
  launchRefusal?: { cause: string; detail: string } | null;
  launchInFlight?: boolean;
  onLaunchCancel?(): void;
  onLaunchSubmit?(config: LaunchSelection): void | Promise<unknown>;
  /** D5 — hand the subject to the dispatcher without forwarding launch config. */
  onLaunchDispatch?(request: DispatchSelection): void;
  /**
   * §1.1 mode wiring: the shell holds the layout mode (it is route state) and
   * this screen passes it through to the panel. Absent ⇒ the kind's registry
   * default. The general view switcher was removed (2026-08-19); the one thing
   * here that writes a mode back is the List | Map pair of a kind that
   * declares `list.map`, through `onMode`.
   */
  mode?: CollectionMode;
  /** Absent ⇒ the List | Map pair is not drawn: it would press and do nothing. */
  onMode?(mode: CollectionMode | undefined): void;
  /**
   * W3 — the board's grouping, route state exactly like `mode`: the shell
   * holds it and this screen passes it through. Absent ⇒ the panel's local
   * fallback seeded from registry.
   */
  groupBy?: GroupByKey;
  onGroupBy?(groupBy: GroupByKey): void;
  /**
   * The PHONE list's sort and narrowing — route state (`MenuTarget.sortBy` /
   * `.pick`), threaded like `groupBy`. Read only on the phone shell; the
   * desktop list keeps its own chips.
   */
  sortBy?: SortKey;
  pick?: ListPick;
  onListPick?(next: { sortBy?: SortKey; pick?: ListPick }): void;
  /**
   * PUSH AN ENTITY'S PAGE on the phone (`openEntityOnPhone`) — the generic
   * page's Linked rows use it. Phone only; the desktop never passes it.
   */
  onOpenEntityPage?(id: EntityId, kind: string): void;
}

/**
 * What the right column is showing. Two sorts rather than one id, because
 * "the doc's discussion" has no entity of its own to point at — flattening
 * them would mean inventing a synthetic id for a tab.
 */
type AuxTarget =
  | { sort: 'entity'; id: EntityId }
  | { sort: 'tab'; tab: 'discussion' | 'connections' };

/** The tabs that stay INSIDE the centre panel. The other two go right. */
const AUX_TABS = new Set<PanelTab>(['discussion', 'connections']);

/* ---------------------------------------------------------------------------
 * THE THREE REGIONS ARE NOW DRAGGABLE, AND THEIR FLOORS ARE THE LAW
 *
 * The widths below were literals in `entity-view.css` with a media-query ladder
 * stepping them down. That ladder is what the user reported as the bug: the
 * workspace's identical three-region layout has resizable side columns, so a
 * detail screen that refuses the same gesture reads as a broken control. The
 * literals move here because the DRAG has to clamp against them and a number
 * that lives in a stylesheet cannot be clamped against — CSS is now handed the
 * solved widths as custom properties instead, the same trade `WorkspaceGrid`
 * already makes with `--ws-left`.
 *
 * `EV_CENTER_MIN` is what makes the drag honest. The centre is the SUBJECT of
 * this screen (the 2026-07-31 ruling), so it is the one region a resize is
 * never allowed to eat; every max width below is derived from the measured root
 * minus this floor, never from a breakpoint.
 * ------------------------------------------------------------------------- */

/** Same reading width the workspace's stacked panel uses — same content. */
export const EV_AUX_MIN = 320;
export const EV_AUX_DEFAULT = 420;
/** The subject's floor — the LIST now (Phase 3): nothing outbids the centre. */
export const EV_CENTER_MIN = 420;
/** The detail column: a reading panel, floored where its bodies stay legible. */
export const EV_DETAIL_MIN = 380;
export const EV_DETAIL_DEFAULT = 560;

/**
 * THE CHROME BETWEEN THE COLUMNS IS PART OF THE BUDGET.
 *
 * A separator is 8px of real, occupied row (`.kit-resizer`), and each side
 * column paints a 1px hairline that ADDS to its width — no stylesheet in this
 * package sets `box-sizing: border-box` globally, so `.ev-list` and `.ev-aux`
 * are content-box and `width: 320px` occupies 321.
 *
 * Omitting these was a real arithmetic bug, not a rounding quibble: dragging to
 * `End` handed the centre `outer − EV_CENTER_MIN` of room that the chrome had
 * already spent, leaving 411px with one side column and 402px with both —
 * under the 420px floor this file declares. It is the WLT `Σb` term, which the
 * workspace's own solver takes as a parameter for exactly this reason.
 * (Reported by review of PR #213.)
 */
export const EV_RESIZER = 8;
export const EV_PANEL_BORDER = 1;
/** What one side column costs BEYOND its own width. */
const SIDE_CHROME = EV_RESIZER + EV_PANEL_BORDER;

const clampWidth = (want: number, min: number, max: number): number =>
  Math.min(Math.max(min, want), Math.max(min, max));

export function EntityView(props: EntityViewProps) {
  const { data, kind, reasons } = props;
  /** Attention v2: the shell's attention store, when one is mounted above. */
  const attentionApi = useAttentionOptional();

  /*
   * THE OPEN ENTITY LIVES OUTSIDE THIS COMPONENT (user report, 2026-07-31).
   * It was `useState` here, and the menu rail switches screens by swapping a
   * branch of GateApp's ternary — which unmounts this view and destroyed the
   * selection with it. The stack is keyed by THIS screen, so returning to it
   * restores what was open, and a different screen's stack is unreachable
   * from here.
   */
  /*
   * ONE SURFACE, OR THREE.
   *
   * Asked of the HOST, not of the window: `MobileShell` is only mounted when
   * `shellFor` says phone, so it already holds this answer and a second,
   * independently-timed copy here is how two shells drift apart. Off the phone
   * this is `false` and every branch it guards below is unreachable — which is
   * what lets this screen gain a phone arrangement without its desktop
   * arrangement being touched at all.
   */
  const { oneSurface } = useMobileSurface();

  /**
   * THE MAP HOLDS ITS OWN SELECTION. The screen stack's top is an ADDRESS
   * (`e/{id}`), and writing it would replace `mode=graph` with the entity's
   * page: opening a node would take the map away.
   */
  const mapMode = props.mode === 'graph' && getKind(kind).list.map != null;
  const [mapSelected, setMapSelected] = useState<EntityId | null>(null);
  /** The entity just created from the map, whose settings open on its name. */
  const [mapFresh, setMapFresh] = useState<EntityId | null>(null);

  const screen = useScreenStack(screenKeyOf.kind(kind));
  const selectedId = mapMode ? mapSelected : screen.selected;
  const setSelectedId = useCallback(
    (id: EntityId | null) => {
      if (mapMode) {
        setMapSelected(id);
        return;
      }
      if (id === null) screen.clear();
      else screen.open(id);
    },
    // `screen` is rebuilt each render; its key is the only identity that
    // matters and it is derived from `kind`.
    [kind, mapMode], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [aux, setAux] = useState<AuxTarget | null>(null);
  /*
   * A REFERENCE INSIDE THE PANEL — a body link, a chip in the discussion, a
   * story or graph node. The desktop opens it BESIDE the subject in the aux
   * column. The phone pushes its full page (t-chips, CONTRACT §4: no peek
   * sheet for entities), so Back returns to this page at the scroll left.
   */
  const openPhonePage = props.onOpenEntityPage;
  const openRelated = (id: EntityId) => {
    if (oneSurface && openPhonePage) {
      /* A ref tapped inside the Discussion or Connections sheet leaves it,
         AFTER the push: the push replaces the sheet's history marker, so
         closing it then takes nothing off history. Closed first, its
         `history.back()` would land after the push and undo it. */
      withEntityKind(id, (ref) => data.detailOf(ref)?.kind, (ref) => data.seam.entity(ref), (ref, entityKind) => {
        openPhonePage(ref, entityKind);
        setAux(null);
      });
      return;
    }
    setAux({ sort: 'entity', id });
  };
  /** For memoized callers (the board's card press), always this render's. */
  const openRelatedRef = useRef(openRelated);
  openRelatedRef.current = openRelated;
  /*
   * THE FOUR NARROWING CONTROLS, HELD HERE BECAUSE THEIR TRIGGERS MOVED HERE.
   *
   * `.lp__filterbar` is 101px of permanent chrome on a 844px phone — a fifth
   * of the screen spent on four chips that are used once a session. It is
   * `display: none` on the phone now and its four verbs hang off the floating
   * cluster below, so the list keeps that height. The BODIES still belong to
   * the panel (they are made of its filter specs, its people, its collections
   * and its sort keys), so only the "which one is open" answer is lifted —
   * the same route-vs-local shape `mode` and `groupBy` already use.
   *
   * ONE UNION, NOT FOUR BOOLEANS: on the phone each of these is a bottom
   * sheet, and two at once is two scrims.
   */
  const [picker, setPicker] = useState<ListPicker | null>(null);
  const [detailTab, setDetailTab] = useState<PanelTab>('content');
  const [contentSurfaces, setContentSurfaces] = useState<Record<string, ContentSurface>>({});
  /** In-flight read marks, so a double click on a row is one write. */
  const markingRead = useRef(new Set<EntityId>());

  /*
   * A kind switch is a NEW screen, and the rule that produced this effect
   * still holds: carrying a selection across kinds would show a doc in the
   * "Tasks" view's centre. It is now enforced STRUCTURALLY instead — a doc and
   * a task sit under different stack keys, so neither can reach the other's
   * selection and there is nothing to reset.
   *
   * What still must reset is the per-subject chrome: `aux` and `detailTab` are
   * about whichever entity was open, so they cannot survive into a screen
   * whose subject is a different entity. Clearing the SELECTION here is what
   * would now be wrong — it would wipe the stack this screen just restored.
   */
  useEffect(() => {
    setAux(null);
    setDetailTab('content');
    setMapSelected(null);
    setMapFresh(null);
  }, [kind]);

  useEffect(() => {
    data.ensureKind(kind);
  }, [data, kind]);

  const ctx = useMemo<ActionContext>(
    () => ({ spaceId: data.spaceId, viewerActorId: data.viewerActor?.id }),
    [data.spaceId, data.viewerActor],
  );

  /*
   * ATTACHMENTS, one port for the whole view. Memoized on the seam+space so
   * the panel's strip does not get a fresh `startUpload` identity on every
   * keystroke elsewhere in the view.
   */
  const attachments = useMemo(
    () => attachmentsFor(data.seam, data.spaceId),
    [data.seam, data.spaceId],
  );
  const config = getKind(kind);
  /**
   * THE LAYOUT MODE IS RESOLVED HERE, not twice.
   *
   * The panel applies the same registry fallback, and if the screen read
   * `props.mode` while the panel fell back on its own the two could disagree —
   * a board drawn inside a rail sized for a list. Resolving once and passing
   * the value down leaves the panel's fallback unreachable.
   */
  const mode = props.mode ?? config.defaultMode;
  /**
   * THE BOARD IS THE WHOLE SCREEN, not a body inside the 320px rail.
   *
   * A board's unit is a COLUMN and a column has a floor width, so the three
   * regions below reduce to one: the list panel takes the full width and the
   * centre is not rendered. Gated on `list.board` for the same reason the
   * panel's body is — without a board spec the mode has nothing to draw.
   */
  const boardMode = mode === 'board' && config.list.board != null;

  /*
   * THE COLUMN GEOMETRY — stored preference, measured clamp.
   *
   * Two numbers per column, deliberately: `detailPref.width` is what the
   * viewer ASKED for and outlives a narrow window, while `detailWidth` below
   * it is what currently FITS. Clamping on write instead would let one narrow
   * window silently overwrite a preference the viewer set on a wide one.
   */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const rootWidth = useElementWidth(rootRef);
  /* ONE detail width for every kind — it is a READING width, like the aux
     column's, not a per-collection preference the way the old list rail's was:
     the content in it (a detail panel) has the same measure whatever the kind. */
  const detailPref = usePanelWidth('entity.detail', EV_DETAIL_DEFAULT, EV_DETAIL_MIN);
  const auxPref = usePanelWidth('entity.aux', EV_AUX_DEFAULT, EV_AUX_MIN);

  /* On the board the list IS the whole screen — there is no detail column to
     size, so the drag does not apply. */
  const detailResizable = !boardMode;
  /*
   * BEFORE THE FIRST MEASUREMENT, THE WINDOW STANDS IN FOR THE ROOT.
   *
   * `rootWidth` is 0 until the observer fires (and stays 0 in environments with
   * no ResizeObserver at all). Falling back to the CURRENT width would be worse
   * than useless: it makes `maxWidth === width`, so the column can be narrowed
   * and never widened — a separator that only works one way. The window is a
   * genuine upper bound on any element inside it, so it is a loose but HONEST
   * ceiling for the one frame before the real number lands.
   */
  const outerWidth = rootWidth > 0
    ? rootWidth
    : (typeof window === 'undefined' ? 0 : window.innerWidth);
  /* Every term the centre list does NOT get: each side column's width, plus
     the separator + hairline that column costs on top of it (the WLT Σb term —
     see the SIDE_CHROME comment above). */
  const auxRoom = aux ? auxPref.width + SIDE_CHROME : 0;
  const detailMax = Math.max(
    EV_DETAIL_MIN,
    outerWidth - EV_CENTER_MIN - SIDE_CHROME - auxRoom,
  );
  const detailWidth = clampWidth(detailPref.width, EV_DETAIL_MIN, detailMax);
  const auxMax = Math.max(
    EV_AUX_MIN,
    outerWidth - EV_CENTER_MIN - SIDE_CHROME - (EV_DETAIL_MIN + SIDE_CHROME),
  );
  const auxWidth = clampWidth(auxPref.width, EV_AUX_MIN, auxMax);

  /* Stable identity so the feed hook's effects do not re-run every render. */
  const channelFeedPort = useMemo(
    () => channelFeedPortFromGateData(data, props.viewerMemberId),
    [data, props.viewerMemberId],
  );

  /* The list panel's Run expand, wired from the SAME source the workspace uses
     (`useLaunchPort`). Without this the expand rendered with `teammates ?? []`
     and the teammate and model selects were both empty. */
  const launchPort = useLaunchPort(data, {
    ...(props.onSpawn ? { onSpawn: props.onSpawn } : {}),
    ...(props.onLaunchOpen
      ? { onFullOptions: (id: string) => props.onLaunchOpen?.(id as EntityId) }
      : {}),
  });

  /* The panel action bar's executor. Same hook the workspace uses, so the
     Terminate button behaves identically wherever a session panel is opened. */
  /* A useCallback, not an inline arrow — see WorkspaceView for why an unstable
     reporter churns the whole dispatcher's identity every render. */
  const notifyTerminateFailed = useCallback(
    (_verb: ActionRef, _entityId: string, error: unknown) => {
      props.onNotice({
        id: 'session-terminate-failed',
        tone: 'error',
        title: 'Session could not be terminated',
        body: String((error as { message?: string })?.message ?? error),
        ttlMs: 6_000,
      });
    },
    [props.onNotice],
  );
  const primaries = usePanelPrimaries({
    seam: data.seam,
    reconcileCommand: data.reconcileCommand,
    onError: notifyTerminateFailed,
     /* The version the viewer is LOOKING AT — see `versionOf` on the hook. */
    versionOf: (id) => data.detailOf(id)?.version,
    /* Spec D1 §5.4/§5.5: opts in to the outcome dialogs (rendered at the root). */
    stateOf: (id) => data.detailOf(id)?.state,
  });

  /* D67 — the expanded row's state dropdown and archive control. Same executor
     the workspace uses, so a task behaves identically in both surfaces. */
  const rowLifecycle = useRowLifecycle({
    data,
    viewerMemberId: props.viewerMemberId,
    onNotice: props.onNotice,
  });

  /**
   * The PANEL's control strip, on the SAME executor as the list's.
   *
   * One host object, both surfaces: a task's state, priority and assignment
   * behave identically whether the user changes them from a row in the list or
   * from the panel that the ＋ New flow just opened. Wiring the panel to a
   * second executor is how the two would come to disagree about what a write
   * means — and the panel is where a just-created task is FIRST seen, so it is
   * the surface that most needs the controls to be real.
   *
   * `kind` is the list's kind: it feeds only the "this kind has no state to
   * set" refusal, and the strip reads the actual kind off the subject.
   */
  const controlHost = useMemo<ControlHost>(
    () => ({
      kind: config.kind,
      ctx,
      livenessOf: data.livenessOf,
      capabilitiesOf: (id) => data.capabilitiesOf(id),
      /* See WorkspaceView's copy: without this the expanded row's controls
         never learn their permissions and Archive never fires. */
      onNeedDetail: (id: string) => data.pull?.(id),
      onSetState: rowLifecycle.setState,
      onArchive: rowLifecycle.archive,
      onSetValue: rowLifecycle.setValue,
      onSetAxis: rowLifecycle.setAxis,
      taskAxes: data.taskAxes,
      taskWorkflows: data.taskWorkflows,
      onAssign: rowLifecycle.assign,
      assignableActors: rowLifecycle.assignable,
      onMembership: rowLifecycle.membership,
      membershipSets: rowLifecycle.membershipSets,
      /* The live projection, not `detail.connections`: the ✓ marks must move
         with the write the menu just made. */
      connectionsOf: data.connectionsOf,
      /* The row's sharing slot, and the detail panel's copy of it. */
      onShareSession: primaries.shareSession,
    }),
    [config.kind, ctx, data, rowLifecycle, primaries.shareSession],
  );

  /* Authoring mount 7a, EntityView host: +New in the list head creates for
     real and opens the new entity in the centre. quickCreate gates by
     registry data. */
  const createFlow = useNewTask({
    spaceId: data.spaceId,
    kind: config.kind,
    // "Untitled channel" is neither a legal channel name nor a unique one, and
    // the create commits before the user types. `placeholderNameFor` settles both.
    placeholderTitle: placeholderNameFor(config, placeholderTitleFor(config.label)),
    commands: data.seam.commands,
    onCreated: (id) => {
      if (mapMode) setMapFresh(id as EntityId);
      setSelectedId(id as EntityId);
    },
  });

  // Esc walks DOWN one level per press — the canvas's own law, extended one
  // rung now that there is a third region above the centre.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (aux === null && selectedId === null) return;
      // A focused terminal, an open sheet, or the doc editor's own esc-cancels
      // owns its Esc; only act when the event reaches the document unclaimed.
      if (event.defaultPrevented) return;
      /* A dialog over the map (a new memory) is the topmost rung. */
      if (mapMode && document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      if (aux !== null) {
        setAux(null);
        return;
      }
      /*
       * Esc still walks DOWN one rung per press, but the rung below the centre
       * is now the entity you opened this one FROM, not the bare list. Popping
       * an empty-but-for-one stack lands on the list exactly as before, so the
       * gesture is unchanged for anyone who never drilled in.
       */
      setAux(null);
      setDetailTab('content');
      if (mapMode) setMapSelected(null);
      else screen.pop();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // `screen.pop` is stable per key; `kind` is that key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, aux, kind, mapMode]);

  /** Opening is a read: it navigates and records a read mark, and never
      settles an attention request (Attention v2 — see `open-entity.ts`). */
  const openEntity = useCallback((id: EntityId, open: (id: EntityId) => void) => {
    openEntityAndMarkRead({
      entityId: id,
      open,
      commands: data.seam.commands,
      marking: markingRead.current,
      onRead: data.refreshCounts,
    });
  }, [data]);

  /**
   * A row in the LEFT list replaces the subject of the whole screen, so the
   * aux column — which is always ABOUT the old subject — must go with it.
   * Leaving it would put one entity's backlinks beside another's body.
   *
   * ON THE BOARD there is no centre to replace: the board IS the screen, so a
   * card opens the aux column instead. Routing it to the centre would set a
   * subject nothing renders — a click into a black hole.
   */
  const selectFromList = useCallback((id: string) => {
    if (boardMode) {
      openEntity(id as EntityId, (opened) => openRelatedRef.current(opened));
      return;
    }
    setAux(null);
    setDetailTab('content');
    openEntity(id as EntityId, setSelectedId);
  }, [openEntity, boardMode, setSelectedId]);

  /**
   * The session list's HEADER verbs (101) — the SAME hook the workspace calls,
   * for the reason `useLaunchPort`'s docblock gives: this screen mounts the
   * same `EntityListPanel`, and wiring only the workspace would leave
   * `▮ Terminal` dead here and working there, which reads from outside like
   * flaky state rather than like a missing call.
   *
   * `selectFromList` as `onOpen`, not `setSelectedId`: a terminal the member
   * just started should land the same way a row they clicked does, including
   * the board-mode branch.
   */
  const sessionStart = useSessionStart({
    spaceId: data.spaceId,
    seam: data.seam,
    reconcileCommand: data.reconcileCommand,
    /*
     * THE VANILLA TERMINAL TAKES THE SAME WORKING DIRECTORY A LAUNCH WOULD.
     *
     * `projectId` is optional on SessionStartHost and neither caller passed it,
     * so it arrived `undefined`, `projectId ?? null` sent null, and
     * `execution.terminal.start` minted a scratch directory — for EVERY terminal,
     * in every Space, however many trusted projects were linked. Not a default
     * anyone chose: the prop was simply never wired, so no arrangement of
     * projects could change the outcome.
     *
     * Same rule the launch sheet uses, so the terminal and a launched session
     * open in the same place rather than disagreeing.
     */
    projectId: data.launch.projects.find((p) => p.selectedByDefault && p.trusted)?.id ?? null,
    onOpen: selectFromList,
    onError: (_verb, error) => props.onNotice({
      id: 'terminal-start-failed',
      tone: 'error',
      title: 'Terminal could not be started',
      body: String((error as { message?: string })?.message ?? error),
      ttlMs: 8_000,
    }),
  });

  /**
   * THE LIST'S DISPATCHERS, COMPOSED — the session-start verbs and
   * `chat-about`, routed by which one names the verb.
   *
   * `wiredActions` is the union, so `HeaderActions` and `RowActionCluster`
   * draw exactly the verbs something behind them can perform; a verb in
   * neither list keeps its honest refusal rather than lighting up inert.
   */
  const chatAbout = useChatAbout({ open: props.onChatAbout });
  /**
   * THE CONTAINER BIRTH SHEET (Design §13.3). Same space-scoped shape as
   * `sessionStart` above, and a MODAL besides — see `useNewContainerSheet` for
   * the two obligations it honours and for why the orphan rule takes a
   * space-shaped form here rather than an entity-shaped one.
   *
   * `selectFromList` as `onOpen`, exactly as the terminal above: a container
   * the member just created should land the way a row they clicked does.
   */
  const newContainer = useNewContainerSheet({
    spaceId: data.spaceId,
    seam: data.seam,
    reconcileCommand: data.reconcileCommand,
    onOpen: selectFromList,
    onError: (_verb, error) => props.onNotice({
      id: 'container-create-failed',
      tone: 'error',
      title: 'Container could not be created',
      body: String((error as { message?: string })?.message ?? error),
      ttlMs: 6_000,
    }),
  });

  /* ONE `onAction` reaches the list panel, and two hooks perform verbs for it.
     Passing either alone would drop the other's verb back to
     disabled-with-reason — the defect both hooks were extracted to fix. */
  /* THE PROJECTS LIST'S BIRTH SHEET (task 01a13574): Add project — a
     folder, an upload or a GitHub clone. See `useAddProjectSheet`. */
  const addProject = useAddProjectSheet({
    spaceId: data.spaceId,
    available: Boolean(data.seam.spaceProjects),
  });
  const addProjectSeamPort = useMemo(() => addProjectPort(data.seam, data.spaceId), [data.seam, data.spaceId]);
  const listActions = composeListActions([
    { onAction: sessionStart.onAction, wiredActions: sessionStart.wiredActions },
    { onAction: chatAbout.onAction, wiredActions: chatAbout.wiredActions },
    { onAction: newContainer.onAction, wiredActions: newContainer.wiredActions },
        { onAction: addProject.onAction, wiredActions: addProject.wiredActions },
  ]);

  /**
   * Titles for the attention list. Attention spans every kind, so the left
   * list (one kind) is not enough — the graph hydration is the widest set of
   * summaries already in memory. A miss returns undefined and the inbox reads
   * the name over the wire rather than showing a guess.
   */
  const nameOf = useCallback((id: EntityId) => {
    const detail = data.detailOf(id);
    if (detail) return { title: detail.title, kind: detail.state.kind };
    const node = data.graph.nodes.find((row) => row.id === id);
    return node ? { title: node.title, kind: node.state.kind } : undefined;
  }, [data]);

  const detail = selectedId ? data.detailOf(selectedId) : null;
  const messages = selectedId ? data.messagesOf(selectedId) : undefined;
  if (selectedId && (
    !detail
    || messages === undefined
    || representedThreadMessageCount(messages) < detail.counters.messages
  )) props.data.pull?.(selectedId);

  // The aux entity's own detail. Hydration is the same read-through the
  // centre uses — an unhydrated id renders the panel's loading state rather
  // than an empty one pretending the entity has no content.
  const auxId = aux?.sort === 'entity' ? aux.id : null;
  const auxDetail = auxId ? data.detailOf(auxId) : null;
  if (auxId && !auxDetail) props.data.pull?.(auxId);

  /**
   * The panel action bar's executor — `edit` (the `editFields` dialog) and
   * `add-child` (a subchannel, when the open entity is a channel).
   *
   * SUBJECT-DRIVEN, NOT LIST-DRIVEN: it reads `detail`, so drilling from a task
   * list into a channel offers the channel's verbs and the channel's fields.
   * The created child opens exactly as `＋ New` opens a new root, so the two
   * creates land the user in the same place.
   */
  const verbs = useEntityVerbs({
    detail,
    spaceId: data.spaceId,
    commands: data.seam.commands,
    onCreated: (id) => {
      if (mapMode) setMapFresh(id);
      setSelectedId(id);
    },
    /* The topic lives in the DETAIL and the echo carries only the summary —
       without this the header renames and the hub body keeps the old topic. */
    onSaved: (id) => props.data.refetchDetail(id),
  });

  /**
   * The `remembers` working-set authoring for whatever the centre is showing.
   *
   * WHICH ENTITIES HOST ONE IS A REGISTRY QUESTION, not a kind check here: the
   * set is offered exactly where a row declares a `memory-set` block. 085
   * widened `remembers.src_kinds` to the wildcard, so adding that block to the
   * task row is all it takes to give tasks a working set — no edit in this file.
   *
   * `canEdit` is the server's own answer about this subject, so the controls
   * refuse for the same reason the node would rather than guessing.
   */
  const memorySetBlock = detail
    ? (getKind(detail.state.kind).panel.blocks ?? []).find((block) => block.block === 'memory-set')
    : undefined;
  const memorySetHost = memorySetBlock ? detail : null;
  const memoryWorkingSet = useMemoryWorkingSet({
    spaceId: data.spaceId,
    holderId: memorySetHost?.id ?? null,
    /* Both read off the block the registry declared — see the row's comment for
       why the authoring lane cannot carry these as literals. */
    memberKind: creatableKind(String(memorySetBlock?.params?.dstKind ?? '') as EntityKind),
    edgeType: String(memorySetBlock?.params?.edgeType ?? ''),
    refusal: memorySetHost && !memorySetHost.capabilities.canEdit
      ? 'The node refuses edits to this entity, so its working set is read-only here.'
      : null,
    commands: data.seam.commands,
    onChanged: (id) => props.data.refetchDetail(id),
    onError: (title, body) => props.onNotice({
      id: `memory-working-set:${String(memorySetHost?.id ?? 'none')}`,
      tone: 'error',
      title,
      body,
      ttlMs: 12_000,
    }),
  });

  /**
   * Collection-membership authoring, through the ONE composer every panel
   * host shares (`membershipSurface`, the `gitSurface` pattern) — hand-wiring
   * it per host is how four of the five mounts shipped without an add
   * control. Which panels offer it stays a registry question inside the
   * surface, and it serves BOTH mounts here: the centre and the aux column.
   */
  const membership = useMembershipSurface({
    spaceId: data.spaceId,
    seam: data.seam,
    refetchDetail: (id) => props.data.refetchDetail(id),
    onNotice: props.onNotice,
  });

  /**
   * Marking a memory (`supersedes` / `disputes`, 056 §5).
   *
   * OFFERED WHERE THE ROW DECLARES AN `epistemics` BLOCK — the same registry
   * test the working set uses, so no kind is named here either. The memory's
   * CURRENT version is threaded through because `disputes.props.pinnedVersion`
   * must pin it: a dispute pinned at an older version stops applying the moment
   * the content moves, so a guessed number authors a mark that does nothing.
   */
  const marksHost = detail
    && (getKind(detail.state.kind).panel.blocks ?? []).some((block) => block.block === 'epistemics')
    ? detail
    : null;
  const memoryMarks = useMemoryMarks({
    spaceId: data.spaceId,
    target: marksHost
      ? { id: marksHost.id, version: marksHost.version, title: marksHost.title }
      : null,
    memberKind: creatableKind(String(memorySetBlock?.params?.dstKind ?? 'memory') as EntityKind),
    commands: data.seam.commands,
    onChanged: (id) => props.data.refetchDetail(id),
    onError: (title, body) => props.onNotice({
      id: `memory-mark:${String(marksHost?.id ?? 'none')}`,
      tone: 'error',
      title,
      body,
      ttlMs: 12_000,
    }),
  });

  const panelActions = composePanelActions([
    { onAction: selectedId ? primaries.forEntity(selectedId) : undefined, wiredActions: primaries.wiredActions },
    { onAction: verbs.onAction, wiredActions: verbs.wiredActions },
    /* The header's Chat, beside Run (entity chat §3.2) — the same dispatcher
       the row's hover verb uses, so the two open the same chat. */
    { onAction: selectedId ? chatAbout.forEntity(selectedId) : undefined, wiredActions: chatAbout.wiredActions },
  ]);
  const chatCounts = useChatCounts(data.seam, selectedId);

  /*
   * THE PHONE PAGE (CONTRACT §5 rulings 7-8). A kind with a v1 phone screen
   * keeps the panel, and task, doc and session pages gain the Messages section
   * below the body and above Linked. Every other kind is the generic entity
   * page, whose Linked rows push their own pages.
   */
  const viewAllMessages = () => setAux({ sort: 'tab', tab: 'discussion' });
  const phoneMessages =
    oneSurface && selectedId && detail && MESSAGES_ON_PAGE.has(detail.kind) ? (
      <PhoneMessages
        className="pp-in-body"
        messages={messages}
        total={countMessages(detail, messages)}
        onViewAll={viewAllMessages}
      />
    ) : undefined;
  /* The same reading as a DOOR, for the session page: its terminal owns the
     screen down to the composer dock, so the section above would land under
     the dock. The terminal archetype skips the section and draws this in its
     surface row (`WorkSessionContent`). */
  const messagesCount = phoneMessages && detail ? countMessages(detail, messages) : null;
  const messagesDoor = useMemo<MessagesDoor | null>(
    () => (messagesCount === null ? null : { count: messagesCount, open: () => setAux({ sort: 'tab', tab: 'discussion' }) }),
    [messagesCount],
  );
  const genericPage =
    oneSurface && selectedId && detail && !hasPhoneScreen(detail.kind) ? (
      <PhoneEntityPage
        detail={detail}
        connections={data.connectionsOf(selectedId)}
        messages={messages}
        onOpenEntity={(id, entityKind) => props.onOpenEntityPage?.(id as EntityId, entityKind)}
        onViewAllMessages={viewAllMessages}
        downloadHref={attachments?.downloadHref}
        bodySlot={phoneBodyFor(detail, data.seam.commands, (id) =>
          withEntityKind(id, (ref) => data.detailOf(ref)?.kind, (ref) => data.seam.entity(ref), (ref, entityKind) => props.onOpenEntityPage?.(ref, entityKind)))}
      />
    ) : null;

  const detailPanel = genericPage ?? (selectedId ? (
    <EntityDetailPanel
      {...(phoneMessages ? { beforeLinked: phoneMessages } : {})}
      detail={detail ?? null}
      serverBaseUrl={props.serverBaseUrl}
      loading={!detail}
      host="stack"
      reasons={reasons}
      ctx={{ ...ctx, entityId: selectedId }}
      controls={controlHost}
      /* Terminate comes from `primaries`, edit and add-child from `verbs` —
         see `composePanelActions` for why neither can be passed alone. */
      onAction={panelActions.onAction}
      wiredActions={panelActions.wiredActions}
      /* Resume, its guard, Mark lost and the outcome verbs on the session canvas. */
      {...panelSessionControlsFor(primaries, selectedId)}
      primaryCounts={chatCounts}
      memoryAuthoring={memoryWorkingSet.authoring}
      membershipAuthoring={membership.authoringFor(detail)}
      onMarkMemory={memoryMarks.begin}
      launch={launchPort}
      mergePr={mergePrPortFor(data.seam)}
      /* The tombstone's way back. `restore` is the same verb the strip's
         archive control flips to, through the same executor — so an archived
         task reopens from wherever the user meets it. */
      onRestore={() => rowLifecycle.archive('restore', selectedId)}
      pinned={false}
      // Pinning belongs to the workspace's stack economy; here the panel HAS
      // a permanent slot, so the verb is refused with the true reason rather
      // than hidden (L6).
      pinRefusal="Pinning lives in the Workspace — this view keeps the panel beside the list already"
      liveness={data.livenessOf(selectedId)}
      livenessOf={data.livenessOf}
      /* The block signal reaches BOTH content surfaces through this one prop —
         a session that needs you must not be visible only to whichever surface
         happens to be selected. Evaluated through the shared predicate so this
         view and the entity list can never disagree about the same session. */
      needsAttention={detail ? needsAttentionOf(detail, data.livenessOf) : false}
      attachments={attachments}
      onAttachmentUploaded={() => props.data.refetchDetail(selectedId)}
      viewerMemberId={props.viewerMemberId}
      contentSurface={contentSurfaces[selectedId] ?? null}
      onContentSurfaceChange={(surface) => {
        setContentSurfaces((current) => ({ ...current, [selectedId]: surface }));
      }}
      /* The archetype fork lives in `conversationSurfaceFor` now, shared by ALL five
         EntityDetailPanel hosts — this host was once the one that missed it
         ("feed scope session_chat_v1 is not applicable to a channel anchor"),
         and three others repeated the miss until the fork moved out. */
      conversationSurface={conversationSurfaceFor(detail, selectedId, {
        seam: data.seam,
        spaceId: data.spaceId,
        connection: data.connection,
        livenessOf: data.livenessOf,
        channelFeedPort,
        viewerMemberId: props.viewerMemberId,
        nodeKey: data.nodeKey,
        skillOptions: data.skillOptions,
        onOpenEntity: (id) => openRelated(id),
        onSwitchToTerminal: () => {
          setContentSurfaces((current) => ({ ...current, [selectedId]: 'terminal' }));
        },
      })}
      discussionSurface={conversationSurfaceFor(detail, selectedId, {
        seam: data.seam,
        spaceId: data.spaceId,
        connection: data.connection,
        livenessOf: data.livenessOf,
        channelFeedPort,
        viewerMemberId: props.viewerMemberId,
        nodeKey: data.nodeKey,
        skillOptions: data.skillOptions,
        onOpenEntity: (id) => openRelated(id),
        onSwitchToTerminal: () => {
          setContentSurfaces((current) => ({ ...current, [selectedId]: 'terminal' }));
        },
      }, 'discussion')}
      debugSurface={detail ? debugSurfaceFor(data.seam, selectedId, data.livenessOf) : undefined}
      onWatchLive={watchLiveFor(data.seam, data.reconcileCommand, (id) => openRelated(id))}
      sessionStatsSurface={detail ? sessionStatsSurfaceFor(data.seam, selectedId) : undefined}
      sessionContextSurface={detail ? sessionContextSurfaceFor(data.seam, selectedId, data.livenessOf) : undefined}
      gitSurface={detail ? gitSurfaceFor(data.seam, selectedId, data.livenessOf) : undefined}
      changesSurface={detail ? changesSurfaceFor(data.seam, selectedId, data.livenessOf) : undefined}
      taskGitSection={taskGitSectionFor(data.seam, detail, (id) => openRelated(id as EntityId))}
      taskAccessSection={taskAccessSectionFor(data.seam, detail, (id) => openRelated(id as EntityId))}
      storySurface={
        detail
          ? storySurfaceFor(data.seam, selectedId, (id) => openRelated(id as EntityId), data.launch.teammates, {
              /* The aux column IS "beside the story" here; its subject is the
                 story's selection, so closing the column clears it. */
              selectedId: aux?.sort === 'entity' ? aux.id : null,
            })
          : undefined
      }
      graphSurface={
        detail
          ? graphSurfaceFor(data.seam, selectedId, data.livenessOf, (id) =>
              openRelated(id as EntityId),
            )
          : undefined
      }
      crossSpaceRefsSurface={detail ? crossSpaceRefsSurfaceFor(data.seam, selectedId) : undefined}
      launchContextSurface={
        detail
          ? launchContextSurfaceFor(data.seam, selectedId, (id) => openRelated(id as EntityId))
          : undefined
      }
      messages={messages}
      connections={data.connectionsOf(selectedId)}
      linkedPullRequests={data.linkedPullRequestsOf?.(selectedId) ?? []}
      linkedPullRequestsOf={data.linkedPullRequestsOf}
      /* `post` now carries what the composer can express: the body, the ids
         the `@` picker committed, and the files it staged. Spread whole so a
         field added to `DiscussionPostInput` cannot be silently dropped by
         this adapter — which is exactly how `mentionIds` went unsent for as
         long as it did. */
      mentionOptions={data.mentionOptions}
      skillOptions={data.skillOptions}
      /* GAP-2 (data-wiring handover): the save path — inline title + Save +
         conflict card, and now the doc editor behind the reader archetype —
         is live only where the host hands down the seam's commands.
         AuthoringCommands is a structural subset, no cast. */
      projectRecords={projectRecordPort(data.seam, data.spaceId)}
      commands={data.seam.commands}
      onSaved={data.reconcileCommand}
      streaming={data.activity[selectedId] ?? false}
      /* THE AUX ROUTE. A reference inside the body opens BESIDE the document
         rather than replacing it — the whole point of the third column. The
         subject of the screen is only ever changed from the left list. */
      onOpenEntity={(id) => openRelated(id as EntityId)}
      activeTab={detailTab}
      onTabChange={(tab) => {
        if (AUX_TABS.has(tab)) setAux({ sort: 'tab', tab: tab as 'discussion' | 'connections' });
        else setDetailTab(tab);
      }}
      onClose={() => {
        setSelectedId(null);
        setAux(null);
      }}
      /* ⤢ OPEN FULL VIEW, only for a kind whose registry row built one
         (`panel.fullView`, PR 1004): the Z4 route `e/{id}?full=1`, carrying
         this screen as its origin so ⤡ / Esc come back here with the entity
         still open. Every other kind passes nothing, as before. */
      {...(detail && getKind(detail.kind).panel.fullView && selectedId
        ? {
            onPromote: () =>
              navStore.getState().navigate({
                view: 'entity',
                entityId: selectedId,
                origin: config.slug ? { slug: config.slug, mode: props.mode ?? null } : null,
                full: true,
              }),
          }
        : {})}
    />
  ) : null);

  /** The whole collection: a map with a missing page is a wrong map. */
  const mapRows = mapMode ? data.rowsFor(kind)() : [];
  const mapPage = mapMode ? data.pageStateOf(kind)() : null;
  useEffect(() => {
    if (mapPage?.hasMore && !mapPage.loading) data.loadMore(kind)();
  }, [data, kind, mapPage?.hasMore, mapPage?.loading]);

  const needDetail = useCallback((id: string) => data.pull?.(id), [data]);
  const layoutSwitch = config.list.map && props.onMode ? (
    <LayoutSwitch
      label={`${config.labelPlural} layout`}
      mapped={mapMode}
      onChange={(mapped) => props.onMode?.(mapped ? 'graph' : undefined)}
    />
  ) : null;

  const openMappedPage = () => {
    if (!selectedId) return;
    if (openPhonePage && oneSurface) {
      /* After the push, never before: see `openRelated`. */
      openPhonePage(selectedId, kind);
      setMapSelected(null);
      return;
    }
    navStore.getState().navigate({
      view: 'entity',
      entityId: selectedId,
      origin: config.slug ? { slug: config.slug, mode: 'graph' } : null,
    });
  };

  const inspector = mapMode && selectedId ? (
    <MapInspector
      detail={detail ?? null}
      config={config}
      rows={mapRows}
      fresh={mapFresh === selectedId}
      detailOf={(id) => data.detailOf(id as EntityId) ?? null}
      need={needDetail}
      commands={data.seam.commands}
      {...(data.launch.loadLaunchDefaults ? { loadDefaults: data.launch.loadLaunchDefaults } : {})}
      memoryAuthoring={memoryWorkingSet.authoring}
      onSaved={(id) => {
        setMapFresh(null);
        props.data.refetchDetail(id);
      }}
      onLink={async (parentId) => {
        if (!detail) return;
        const result = await data.seam.commands.moveEntity(selectedId, {
          parentId,
          position: mapRows.filter((row) => row.parentId === parentId).length,
          expectedVersion: detail.version,
          clientMutationId: nextMutationId(),
        });
        data.reconcileCommand(result);
        props.data.refetchDetail(selectedId);
      }}
      {...(config.list.quickCreate ? { onAddChild: () => verbs.onAction('add-child') } : {})}
      onSelect={(id) => selectFromList(id)}
      onOpenEntity={(id) => {
        openRelated(id as EntityId);
        if (oneSurface) setMapSelected(null);
      }}
      onOpenPage={openMappedPage}
      {...(oneSurface ? {} : { onClose: () => { setSelectedId(null); setAux(null); } })}
    />
  ) : null;

  const map = mapMode ? (
    <section className="em-map" id="entity-view-list" aria-label={`${config.labelPlural} map`}>
      <div className="em-bar">
        <span className="em-bar__count" aria-live="polite">
          {mapPage?.loading && mapRows.length === 0
            ? 'Loading…'
            : `${mapRows.length} ${(mapRows.length === 1 ? config.label : config.labelPlural).toLowerCase()}`}
        </span>
        {layoutSwitch}
        {config.list.quickCreate ? (
          <button type="button" className="em-btn em-btn--main" onClick={() => void createFlow.create()}>
            New {config.label.toLowerCase()}
          </button>
        ) : null}
      </div>
      <EntityMap
        rows={mapRows}
        loading={mapPage?.loading ?? false}
        selectedId={selectedId}
        onSelect={(id) => {
          setMapFresh(null);
          selectFromList(id);
        }}
        noun={config.label.toLowerCase()}
        nouns={config.labelPlural.toLowerCase()}
        verb={config.list.map!.verb}
        captionOf={modelCaption}
        covered={oneSurface}
        {...(config.list.quickCreate ? { onCreate: () => void createFlow.create() } : {})}
      />
    </section>
  ) : null;

  /*
   * The aux column's CONTAINER, chosen by arrangement.
   *
   * A function rather than two copies of the column, because the column's body
   * is ~60 lines of ports wired to this screen's state. Two copies would be two
   * things to keep in step, and the one that drifts would be the phone's —
   * the arrangement nobody has open while they work.
   */
  const wrapAux = (column: ReactNode): ReactNode =>
    oneSurface ? (
      <MobileSheet
        title={aux ? auxCrumb(aux, auxDetail?.title) : 'Related'}
        size={auxSheetSize(aux)}
        onDismiss={() => setAux(null)}
        testId="entity-view-aux-sheet"
      >
        {column}
      </MobileSheet>
    ) : (
      column
    );

  return (
    <div
      className="ev-root"
      ref={rootRef}
      data-testid="entity-view"
      data-kind={kind}
      data-mode={selectedId ? 'detail' : 'list'}
      data-aux={aux ? aux.sort : 'none'}
      data-layout={boardMode ? 'board' : mapMode ? 'map' : 'columns'}
      /* The solved widths reach the stylesheet as custom properties rather than
         as inline widths on each column, so the CSS keeps owning the floors and
         the borders while this file owns the arithmetic. */
      style={{
        '--ev-detail': `${detailWidth}px`,
        '--ev-aux': `${auxWidth}px`,
        '--ev-detail-min': `${EV_DETAIL_MIN}px`,
        '--ev-aux-min': `${EV_AUX_MIN}px`,
      } as React.CSSProperties}
    >
      {/* Spec D1 §5.4/§5.5 — the session outcome dialogs, at the root for the
          same reason as the edit dialog below. */}
      {primaries.dialog}
      {/* AT THE VIEW ROOT, NOT INSIDE THE PANEL. The dialog is `position:
          fixed` over a scrim, so nesting it in the panel's own overflow
          context would clip it against a column it is supposed to cover. */}
      <EditEntityDialog
        flow={verbs.edit}
        fields={verbs.editFields}
        title={verbs.editTitle}
        skillOptions={data.skillOptions}
        /* The dialog edits the entity this view has open, so its multiline
           fields upload against that entity's own id. Absent while nothing
           is selected — an upload needs an anchor, and there is none. */
        attach={
          selectedId && attachments
            ? (file: File) => attachments.startUpload(file, selectedId as EntityId)
            : undefined
        }
        onAttached={() => selectedId && data.refetchDetail(selectedId)}
      />
      {/* The full launch sheet, overlaying this screen the same way it
          overlays the workspace centre (`.ls` is absolute against the view
          root). Mounted only while the shell holds a subject. */}
      {props.launchSubjectId && (
        <LaunchSheet
          refusal={props.launchRefusal}
          launching={props.launchInFlight}
          subjectId={props.launchSubjectId}
          fromChip="◔ Run ▸"
          fromCaption="subject pre-associated — the session links to it"
          teammates={data.launch.teammates}
          projects={data.launch.projects}
          profiles={data.launch.profiles}
          memories={data.launch.memories}
          loadLaunchDefaults={data.launch.loadLaunchDefaults}
          skillCandidates={data.launch.skillCandidates}
          referenceCandidates={data.launch.referenceCandidates}
          loadSkillPreview={data.launch.loadSkillPreview}
          jev={data.launch.jev}
          spaceId={data.spaceId}
          capacity={data.launch.capacity}
          loadCredentialStatus={data.seam.credentials.status}
          loadSpaceCredentials={data.seam.credentials.space.list}
          loadSpacePolicy={data.seam.credentials.space.policy}
          loadSpaceReadiness={data.seam.credentials.space.readiness}
          onCancel={() => props.onLaunchCancel?.()}
          onLaunch={(config) => props.onLaunchSubmit?.(config)}
          onDispatch={props.onLaunchDispatch}
        />
      )}
      {/*
        THE CONTAINER BIRTH SHEET, in the same overlay slot the launch sheet
        uses and for the same reason: fixed over a scrim, so it belongs at the
        VIEW ROOT and not inside the panel's overflow context.

        Mounted only while open, so the form's draft state is discarded on
        dismiss rather than persisting invisibly into the next open — a sheet
        that reopens holding a profile someone chose ten minutes ago is
        offering a configuration nobody is looking at.
      */}
      {newContainer.isOpen && (
        <div className="pn-ncs-scrim" role="presentation" onClick={newContainer.close}>
          <div
            className="pn-ncs-host"
            role="dialog"
            aria-modal="true"
            aria-label="New container"
            /* The scrim dismisses; the sheet must not. Without this a click on
               any control inside bubbles to the scrim and closes the form
               under the viewer's own cursor. */
            onClick={(event) => event.stopPropagation()}
          >
            <NewContainerSheet
              spaceId={data.spaceId}
              /* `name`, not `title` — `LaunchProject` is the launch vocabulary
                 and the scratch entry has no entity behind it. Filtered to
                 real projects: a container mounts a working directory, and the
                 scratch row names a server-owned temp dir there is nothing to
                 mount. */
              projects={data.launch.projects
                .filter((project) => !project.scratch)
                .map((project) => ({
                  id: project.id as EntityId,
                  title: project.name,
                  trusted: project.trusted,
                }))}
              onCreate={newContainer.create}
              onCancel={newContainer.close}
            />
          </div>
        </div>
      )}
      {addProject.isOpen && addProjectSeamPort && (
        <div className="pn-ncs-scrim" role="presentation" onClick={addProject.close}>
          <div
            className="pn-ncs-host"
            role="dialog"
            aria-modal="true"
            aria-label="Add project"
            onClick={(event) => event.stopPropagation()}
          >
            <AddProjectSheet
              nodeLabel="this node"
              port={addProjectSeamPort}
              onAdded={(id) => {
                addProject.close();
                if (id) (selectFromList)(id as EntityId);
              }}
              onCancel={addProject.close}
            />
          </div>
        </div>
      )}
      {/* Same reason as the dialog above: fixed over a scrim, so it belongs at
          the view root and not inside the panel's overflow context. */}
      <MemoryComposer
        composer={memoryWorkingSet.composer}
        holderLabel={memorySetHost?.title ?? 'this entity'}
        skillOptions={data.skillOptions}
      />
      <MemoryMarkComposer
        composer={memoryMarks.composer}
        targetTitle={marksHost?.title ?? 'this memory'}
        skillOptions={data.skillOptions}
      />
      {/* THE CENTRE (Phase 3): the collection itself. The old collapse-to-a-
          strip control retired with the flip — the list is the SUBJECT of the
          screen now, and collapsing the subject would leave the screen with
          nothing the viewer came for. The detail column is the one that opens
          and closes, and it closes through its own ✕. */}
      {/*
        ONE SURFACE: THE LIST IS THE SCREEN, OR IT IS NOT THE SCREEN.

        Not `display: none` — the list stays MOUNTED under a hidden column and
        that is the wrong trade twice over. `display: none` drops the layout box
        and takes the scroll offset with it, so the list is reset to the top
        anyway; and a mounted list keeps its rows, its polling and its
        subscriptions live behind a detail the viewer is actually reading. If
        scroll restoration is wanted later it has to be state that survives an
        unmount, which is a separate piece of work and not a side effect of
        hiding a column.
      */}
      {/*
        THE PHONE LIST (t-lists). One row anatomy for every kind, built to the
        phone entity-lists mockup, in place of the desktop tile list squeezed
        to 390px. It reads through the SAME source the desktop list does —
        `needsMeListSource` over `rowsFor` — so a "Needs me" filter means the
        same rows on both shells. Its header carries ⚙ and ＋, which is why
        the floating create button and the narrowing cluster below are gone
        from this shell.
      */}
      {map}
      {/* The sheet makes everything behind it inert, the memory composer at this
          root included, so it steps aside while a memory is being written. */}
      {oneSurface && inspector && !memoryWorkingSet.composer.open ? (
        <MobileSheet title={detail?.title ?? config.label} onDismiss={() => setSelectedId(null)} testId="entity-map-sheet">
          {inspector}
        </MobileSheet>
      ) : null}
      {mapMode ? null : (<>
      {oneSurface && !selectedId ? (
        <PhoneEntityList
          {...(layoutSwitch ? { layoutSwitch } : {})}
          config={config}
          spaceId={data.spaceId}
          {...needsMeListSource(attentionApi, kind, data, {
            rowsFor: data.rowsFor(kind),
            pageStateOf: data.pageStateOf(kind),
            loadMore: data.loadMore(kind),
          })}
          {...(data.countsFor(kind)?.total !== undefined ? { total: data.countsFor(kind)!.total } : {})}
          {...(data.viewerActor?.id ? { viewerActorId: data.viewerActor.id } : {})}
          {...(props.pick !== undefined ? { pick: props.pick } : {})}
          {...(props.sortBy !== undefined ? { sortBy: props.sortBy } : {})}
          {...(props.onListPick ? { onPick: props.onListPick } : {})}
          onOpen={opensInCraft(kind) ? (id) => openEntity(id as EntityId, (opened) => props.onOpenEntityPage?.(opened, kind)) : selectFromList}
          {...(!opensInCraft(kind) && config.list.quickCreate ? { onCreate: () => void createFlow.create() } : {})}
          capabilitiesOf={data.capabilitiesOf}
          onTerminate={primaries.terminate}
          onComplete={rowLifecycle.complete}
          onArchive={(id) => rowLifecycle.archive('archive', id)}
        />
      ) : null}
      {oneSurface ? null : (
      <section className="ev-list" id="entity-view-list" aria-label={`${config.labelPlural} list`}>
        {layoutSwitch ? <div className="em-bar em-bar--list">{layoutSwitch}</div> : null}
        {/* A kind whose list is its own table (`list.surface`): the loops
            table reads `loops.list`, whose rows carry what a summary cannot. */}
        {config.list.surface === 'loops' ? (
          <LoopsList
            spaceId={data.spaceId}
            client={data.seam.commands.loops ?? null}
            sources={data.seam.commands.loopForm ?? data.seam}
            onOpen={selectFromList}
            selectedId={selectedId}
          />
        ) : (
        <EntityListPanel
          kind={kind}
          rowsForKind={data.rowsFor}
          /* ATTENTION v2: "Needs me" reads the attention queue (needs-me.ts). */
          {...needsMeListSource(attentionApi, kind, data, {
            rowsFor: data.rowsFor(kind),
            pageStateOf: data.pageStateOf(kind),
            loadMore: data.loadMore(kind),
          })}
          boardFor={data.boardFor(kind) as never}
          mode={mode}
          groupBy={props.groupBy}
          onGroupBy={props.onGroupBy}
          /* The open narrowing control. Held here because its TRIGGERS moved
             here (see the state's own note) — the bodies are still the
             panel's, and it still renders them. */
          picker={picker}
          onPicker={setPicker}
          members={data.members}
          ctx={ctx}
          createSlot={
            config.list.quickCreate ? (
              <EntityCreateControl
                config={config}
                immediate={createFlow}
                spaceId={data.spaceId}
                commands={data.seam.commands}
                files={data.seam.files}
                onCreated={(id, result) => {
                  data.reconcileCommand(result);
                  setSelectedId(id);
                }}
              />
            ) : undefined
          }
          liveIds={data.liveIds}
          livenessOf={data.livenessOf}
          activity={data.activity}
          messagePulses={data.messagePulses}
          linkedPullRequestsOf={data.linkedPullRequestsOf}
          // Capability truth rides the SUMMARY (WorkspaceView states the rule
          // in full). `data.capabilitiesOf` is the one authority — summary
          // first, detail as fallback. Absence still means refused; it is just
          // no longer the permanent state of every collapsed row.
          capabilitiesOf={data.capabilitiesOf}
          onNeedDetail={(id) => data.pull?.(id)}
          selectedId={selectedId}
          onSelect={selectFromList}
          onKindChange={props.onKindChange}
          onSetState={rowLifecycle.setState}
          onArchive={rowLifecycle.archive}
          onComplete={rowLifecycle.complete}
          /* The session row's ⏻, from the SAME executor the detail panel's
             Terminate uses. It was drawn here and on Home with no handler at
             all — live, gated on liveness, and inert — because only
             WorkspaceView passed one. A verb with a dedicated prop is dead on
             every host that forgets it, so all three pass it now. */
          onTerminate={primaries.terminate}
          onSessionVerb={primaries.sessionVerb}
          onSessionBulk={primaries.sessionBulk}
          onShareSession={primaries.shareSession}
          onResume={primaries.resume}
          onSetValue={rowLifecycle.setValue}
          onSetAxis={rowLifecycle.setAxis}
          taskAxes={data.taskAxes}
          taskWorkflows={data.taskWorkflows}
          onAssign={rowLifecycle.assign}
          assignableActors={rowLifecycle.assignable}
          onMembership={rowLifecycle.membership}
          membershipSets={rowLifecycle.membershipSets}
          connectionsOf={data.connectionsOf}
          /* The SAME sources the workspace passes. `onFullOptions` rides in
             when the shell wired `onLaunchOpen` — this screen mounts the
             sheet itself now — and stays absent otherwise, keeping the
             honest disabled-with-reason state on hosts without one. */
          launch={launchPort}
          /* The header verbs (101) — see the same pair in `WorkspaceView`. */
          onAction={listActions.onAction}
          wiredActions={listActions.wiredActions}
        />
        )}
      </section>
      )}
      </>)}

      {/* The phone's create is the list header's ＋ now (PhoneEntityList) —
          the same `createFlow`, so there is still one create path. */}

      {/*
        ── THE ENTITY'S OWN FAB — what the phone's tab row became ────────────

        User ruling 2026-08-20. The panel bar cost ~90px of a 844px screen to
        carry two navigational tabs and the kind's primary verbs; the tabs are
        gone on this shell and their contents are here.

        MOUNTED AT THE VIEW ROOT, BESIDE THE CREATE FAB, and that is the same
        positioning argument `.ev-fab` records: the layer is `position: absolute`
        against `.ev-root`, never `fixed`, because the frame SHRINKS by
        `--mobile-keyboard-inset` and a fixed control stays where the viewport
        was — under the soft keyboard. Mounting it inside the panel would have
        resolved that `inset: 0` against a scrolling body instead.

        IT CANNOT CO-EXIST WITH THE CREATE FAB. That one is gated
        `!selectedId` and this one on `selectedId`: the list and the entity are
        two different screens on this shell, never both.

        WHAT IT CONTAINS IS `panelMenuItems`' ANSWER and nothing this file
        decides — registry data, the same refusal precedence the desktop action
        bar asks, and the same counts the desktop tab strip is given. No kind is
        named here and no action id is (§15.2).
      */}
      {oneSurface && selectedId && detail && !mapMode ? (
        <EntityFab
          label={`${getKind(detail.kind).label} actions`}
          items={panelMenuItems({
            config: getKind(detail.kind),
            /* Filled from the detail, so Terminate can see that a session has
               ended — the same context the panel's own action bar is given. */
            ctx: panelActionContext(
              detail,
              { ...ctx, entityId: selectedId },
              data.livenessOf(selectedId),
            ),
            counts: {
              discussion: countMessages(detail, messages),
              connections: countConnections(detail, data.connectionsOf(selectedId)),
            },
            /* THE EXISTING ROUTE, NOT A SECOND ONE. `onTabChange` already sends
               both aux tabs to `setAux({sort:'tab'})`, and `wrapAux` wraps that
               column in a `MobileSheet` on this shell. The menu is a new door
               into it. */
            onSelectTab: (tab) =>
              setAux({ sort: 'tab', tab: tab as 'discussion' | 'connections' }),
            onAction: panelActions.onAction,
            wiredActions: panelActions.wiredActions,
            /* The Chat row's count, as the desktop header draws it (§3.2). */
            primaryCounts: chatCounts,
            /* D44's precedence: where the host mounts the full launch sheet, Run
               opens it directly rather than the 300px inline expand, which
               `mobile/CONTRACT.md` §4 rules does not survive a 390px screen —
               and which now has no bar left to anchor to. */
            ...(launchPort?.onFullOptions
              ? { onOpenLaunch: launchPort.onFullOptions, launchSubjectId: selectedId }
              : {}),
          })}
        />
      ) : null}

      {/* The narrowing cluster is the phone list's ⚙ sheet now (PhoneEntityList). */}

      {/* The detail column's drag handle — the control the panel it sizes
          hangs on, exactly as in the workspace. `side="right"` because the
          column it controls sits to the handle's right.

          NOT ON ONE SURFACE. It resizes a column against its neighbour, and
          there is no neighbour. It measured 8x384 in the tap census — the
          single worst target on Tasks, and a control a thumb can only be
          disappointed by. */}
      {boardMode || oneSurface || (mapMode && !selectedId) ? null : (
        <PanelResizer
          side="right"
          label={`${config.label} detail`}
          controls="entity-view-detail"
          width={detailWidth}
          minWidth={EV_DETAIL_MIN}
          maxWidth={detailMax}
          disabled={!detailResizable}
          onResize={detailPref.setWidth}
          onReset={detailPref.reset}
        />
      )}

      {/* NOT RENDERED ON THE BOARD. The board took this width; a column that
          is only display:none would still mount the open entity's panel — its
          chat surface, its terminal, its polling — behind an invisible region. */}
      {/*
        ON ONE SURFACE THIS RENDERS ONLY WHILE SOMETHING IS OPEN.

        The empty-state arm below is the defect stated in one expression. With
        nothing selected it mounts the attention list, whose copy is written for a
        column sitting BESIDE a list — "…your attention.", "…the list to open it
        here." On the phone there was no list beside it, so that text was drawn
        under the 200px list card and bled out of the right edge: a sentence
        about a control the viewer could not see, pointing at a place that was
        not there.

        Withheld rather than hidden, for the same reason the list is: an
        invisible list still reads the space-wide attention store on
        every phone screen, and the phone is where that costs the most.
      */}
      {boardMode || (oneSurface && !selectedId) || (mapMode && (oneSurface || !selectedId)) ? null : (
        <main
          className="ev-detail"
          aria-label={`${config.label} detail`}
          data-testid="entity-view-detail"
          /* Slides in from the right only when its own list row pushed it. */
          {...(oneSurface && selectedId && openedFromList(data.spaceId, kind, selectedId)
            ? { 'data-phone-enter': 'push' }
            : {})}
        >
          {/* The empty detail column is the space-wide triage list, not a
              placeholder: every entity waiting on a human, its requests
              combined into one row. Deliberately NOT filtered to `kind` —
              attention lives on entities, so a doc waiting on you must show
              while the Tasks list is open. */}
          {inspector ? inspector : detailPanel ? <MessagesDoorProvider value={messagesDoor}>{detailPanel}</MessagesDoorProvider> : (attentionApi ? (
            /* Attention v2 (chapter 4): the SAME list as the top-bar popover.
               A host rendered without the shell's store shows an empty column. */
            <div className="att-centre" data-testid="attention-inbox">
              <div className="att-centre__inner">
                <AttentionList nameOf={nameOf} onOpen={selectFromList} />
              </div>
            </div>
          ) : null)}
        </main>
      )}

      {aux && !oneSurface ? (
        <PanelResizer
          side="right"
          label="Related"
          controls="entity-view-aux"
          width={auxWidth}
          minWidth={EV_AUX_MIN}
          maxWidth={auxMax}
          onResize={auxPref.setWidth}
          onReset={auxPref.reset}
        />
      ) : null}

      {/*
        THE THIRD COLUMN, AS A SHEET.

        Same panel, same ports, same body — only its CONTAINER changes. The
        desktop promise of this column is that a reference opens BESIDE what
        you are reading so you do not lose your place; a phone has no "beside",
        and a sheet is that promise kept differently: the detail stays mounted
        underneath and the reference covers it temporarily.

        Which is why it is a SHEET and not a pushed screen. A push would put a
        referenced entity into the screen stack, and backing out of it would
        then walk that stack instead of returning the viewer to the paragraph
        they tapped from.

        THE COLUMN'S OWN HEAD IS NOT RENDERED HERE — the sheet draws one. Two
        crumb rows stacked, with two ✕s and an `esc` chip on a device that has
        no Escape key, is the clearest possible sign of a desktop column dropped
        into a phone without being reconsidered.

        NOT RENDERED rather than hidden. `mobile-screens.css` also carries a
        `display: none` for it, and that rule is correct as far as the eye is
        concerned — but jsdom loads no stylesheets, so NO vitest in this package
        can see it. "Exactly one header, exactly one close control" was
        therefore a claim nothing could hold, and two headers had already
        shipped here once. Declining to render it is the same result stated
        where a test can read it, which is what `aux-sheet-chrome.test.tsx`
        asserts.
      */}
      {aux ? wrapAux(
        <aside className="ev-aux" id="entity-view-aux" aria-label="Related" data-testid="entity-view-aux">
          {oneSurface ? null : (
            <div className="ev-aux__head">
              <span className="ev-aux__crumb">{auxCrumb(aux, auxDetail?.title)}</span>
              <span className="ev-aux__spacer" />
              <span className="ev-aux__esc">esc</span>
              <button
                type="button"
                className="ev-aux__close"
                aria-label="Close related panel"
                data-testid="entity-view-aux-close"
                onClick={() => setAux(null)}
              >
                ✕
              </button>
            </div>
          )}
          <div className="ev-aux__body">
            {aux.sort === 'entity' ? (
              /* The mount moved to `auxPanel.tsx` so a second host can render
                 the SAME panel; the ports below are this screen's own, shared
                 with the centre mount exactly as before. Drilling from the aux
                 REPLACES the aux, it does not open a fourth column — three
                 regions is the ruling, and that rule travels with the mount. */
              <AuxEntityPanel
                host={{
                  data,
                  reasons,
                  ctx,
                  controls: controlHost,
                  primaries,
                  membership,
                  launchPort,
                  rowLifecycle,
                  attachments,
                  chatAbout,
                  serverBaseUrl: props.serverBaseUrl,
                  viewerMemberId: props.viewerMemberId,
                }}
                entityId={aux.id}
                onOpenEntity={(id) => openRelated(id)}
                onClose={() => setAux(null)}
              />
            ) : detail && aux.tab === 'discussion' ? (
              /*
               * THE SIXTH CONVERSATION MOUNT, and the one no guard could see:
               * it renders a tab body directly rather than through
               * `EntityDetailPanel`, so `panel-host-wiring.test.ts` never
               * scanned it. It drew the tab's own renderer over `messages.list`
               * while the panel one column over drew `entities.feed` — the same
               * conversation, two readings, on one screen.
               *
               * Now the same composition as everywhere else, on `selectedId` —
               * this arm is the `{sort:'tab'}` variant, which HAS no id of its
               * own: it is the selected entity's discussion, moved out of the
               * tab strip so it can sit beside the document rather than
               * replace it. (`AuxTarget`'s two sorts exist precisely because a
               * tab has no entity to point at.)
               */
              conversationSurfaceFor(detail, selectedId as EntityId, {
                seam: data.seam,
                spaceId: data.spaceId,
                connection: data.connection,
                livenessOf: data.livenessOf,
                channelFeedPort,
                viewerMemberId: props.viewerMemberId,
                nodeKey: data.nodeKey,
                skillOptions: data.skillOptions,
                onOpenEntity: (id) => openRelated(id),
                onSwitchToTerminal: () => {
                  setContentSurfaces((current) => ({ ...current, [selectedId as EntityId]: 'terminal' }));
                },
              }, 'discussion')
            ) : detail && aux.tab === 'connections' ? (
              <ConnectionsTab
                detail={detail}
                connections={data.connectionsOf(detail.id)}
                onOpenEntity={(id) => openRelated(id as EntityId)}
                /* The same canvas the panel's own Connections tab offers. A
                   surface present in one column and missing from the other
                   would read as a defect in the entity rather than a choice
                   about this column — and the column is wide enough to be a
                   real second reading of the same edges. */
                graph={graphSurfaceFor(data.seam, detail.id, data.livenessOf, (id) =>
                  openRelated(id as EntityId),
                )}
              />
            ) : (
              <EmptyBody sentence="The entity this panel belongs to is no longer open." />
            )}
          </div>
        </aside>,
      ) : null}
    </div>
  );
}

function auxCrumb(aux: AuxTarget, title: string | undefined): string {
  /* The tab's own word, not its route id — the column header must say
     "Messages" where the tab strip does, not the codec's `discussion`. */
  if (aux.sort === 'tab') return PANEL_TABS.find((t) => t.id === aux.tab)?.label ?? aux.tab;
  return title ?? 'loading…';
}

/**
 * HOW MUCH OF THE PHONE FRAME THIS AUX TARGET NEEDS.
 *
 * The criterion is a COMPOSER, not a tab name — Discussion is the full-height
 * one because it is the aux target you type into. The default sheet is 88% of
 * a frame that is already `100dvh` minus the measured keyboard inset, so with
 * the keyboard up "88%" is 88% of what the keyboard left: a composer, its foot
 * row, and about two visible messages. Connections has nothing to type into and
 * keeps the strip of screen underneath, which is what distinguishes a sheet
 * from a navigation.
 *
 * The entity sort is `'default'` for the same reason and not by omission: it
 * mounts `AuxEntityPanel`, a reading surface whose own composer — if the entity
 * has one — lives behind that panel's tabs rather than under the sheet's foot.
 */
function auxSheetSize(aux: AuxTarget | null): 'default' | 'full' {
  return aux?.sort === 'tab' && aux.tab === 'discussion' ? 'full' : 'default';
}
