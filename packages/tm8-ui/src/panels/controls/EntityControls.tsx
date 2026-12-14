/**
 * THE ENTITY CONTROL STRIP — state, value, assignment and the tombstone verb,
 * in ONE implementation, mounted by every surface that offers them.
 *
 * WHY THIS FILE EXISTS, and it is the same reason twice.
 *
 * D67's amendment (2026-08-04) removed a set of STATIC status / priority /
 * assignee chips from the expanded task tile because they sat above a second,
 * working control strip: "two status controls in one expand, and the one that
 * looked like the control was the dead one". The repair was to make the chips
 * the real controls and delete the copy — and the note it left behind is the
 * law this file enforces: "A second copy of the controls, shaped like chips,
 * is exactly the duplication that produced the bug."
 *
 * The DETAIL PANEL then turned out to hold the third copy. Its `MetaGrid`
 * rendered `priority`, `assignees` and `dueDate` as `<span>`s and its header
 * rendered `status` as a read-only `Pill`, so the surface a user lands on
 * the instant they press "+ New task" — the generic-create pattern commits the
 * entity immediately and opens its panel — was the one surface with no way to
 * set any of them. That is the defect as the user reported it: "while creating
 * a task I am not able to assign, edit priority".
 *
 * So the controls moved HERE, out of `EntityListPanel`, and both surfaces
 * mount them. Not a shared look — the same code. A third surface that wants a
 * state control gets these refusals, these capability gates and these words
 * without electing to.
 *
 * THE PORT IS NARROW ON PURPOSE. `EntityListPanelProps` has ~40 members and
 * this needs nine; a detail panel cannot and should not satisfy the other
 * thirty-one. `ControlHost` is a STRUCTURAL SUBSET, so `EntityListPanelProps`
 * satisfies it with no adapter and no cast (the same reasoning that made
 * `AuthoringCommands` a subset of `Seam['commands']` rather than a wrapper: an
 * adapter is a place an argument can be dropped, and a dropped argument is how
 * an inert control looks live).
 *
 * `ControlSubject` is likewise the SUBSET of an entity these controls read —
 * id, title, kind, state, deletedAt. `EntitySummary` satisfies it directly;
 * `EntityDetail` is projected onto it by the detail panel. Neither shape is
 * restated, and nothing here names a kind: the registry names the field
 * (`priority`), the edge (`assigned_to`) and the words, exactly as before.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import type {
  ActorSummary,
  Connections,
  EntityCapabilities,
  EntityKind,
  EntitySummary,
  ExecutionSessionsShareInput,
  StatusCategory,
  TaskAxis,
  TaskWorkflow,
} from '@tm8/contract';
import type { SessionLiveness } from '../../data/seam';
import type {
  ActionContext,
  ActionRef,
  AssignControl,
  DateControl,
  KindConfig,
  MembershipListControl,
  StateControl,
  StateOption,
  StatusPillSpec,
  ValueControl,
} from '../../domain';
import {
  KindIcon,
  PROCESS_CONTROL,
  actionGlyph,
  SHARING_CONTROL,
  REASONS,
  getKind,
  hasEnded,
  offWorkflowType,
  processControlFor,
  resolveAction,
  sessionControlsFor,
  sessionOutcomeOf,
  isSessionState,
  sharingControlFor,
  sessionSharingOf,
  workflowRefusalText,
  workflowTypeOf,
  workflowVocabularyOf,
} from '../../domain';
import { actorName } from '../../domain/actors';
import { Avatar, useMenuAnchor, type PillTone } from '../../kit';
import {
  CheckingPermission,
  DisabledAction,
  DisabledIconControl,
  NOT_WIRED_REASON,
  toReason,
  type UnavailableReason,
} from '../honesty/DisabledWithReason';
import { useDismissable } from '../useDismissable';
import { useMobileSurface } from '../../mobile/surface';

/**
 * The slice of an entity these controls READ. Every member is on both
 * `EntitySummary` and `EntityDetail`, so neither host converts anything.
 *
 * `state` is `unknown`-valued rather than the `EntityState` union because the
 * controls address it BY REGISTRY-DECLARED FIELD NAME (`control.source`) and
 * must not know which variant they are looking at — that is what keeps a kind
 * literal out of this file.
 */
export interface ControlSubject {
  id: string;
  title: string;
  kind: EntityKind;
  state: unknown;
  /** The tombstone bit every kind carries. Flips archive ⇄ restore. */
  deletedAt?: string | null;
  /**
   * WHICH TAB THIS ROW IS UNDER — `EntitySummary.category`, which arrives with
   * the row and is what the four tabs partition on.
   *
   * Here so a verb can refuse itself on a row that has already reached its
   * end, without asking the seam a second question. `terminate` is the case:
   * it used to be gated on a `live` LIVENESS verdict, which refused it on
   * every stale or unknown session — rows that are exactly the ones a user
   * needs to be able to retire (user report 2026-08-19).
   *
   * Optional and structural: every `EntitySummary` already carries it, so the
   * list hosts needed no change; only `subjectOf` in EntityDetailPanel, which
   * builds a subject by hand, had to start passing it.
   */
  category?: StatusCategory;
  /**
   * Who created the row — read by the sharing popover alone, to say that a
   * teammate-launched session has no human owner to exempt. Optional and
   * structural like `category`: every `EntitySummary` carries it.
   */
  createdBy?: { kind: string };
}

/**
 * ONE DIAL OR BOTH, exactly the RPC's coalescing shape: a key left out is left
 * alone server-side, so the popover sends only the dial that was clicked.
 */
export type SessionSharingPatch = Pick<ExecutionSessionsShareInput, 'shareMode' | 'driveMode'>;

/**
 * The members these controls need from a host. Optional handlers are
 * NOT-WIRED rather than absent-and-silent: a missing one renders the control
 * disabled with that reason, never as a live button that does nothing.
 */
export interface ControlHost {
  /**
   * The kind the SURFACE is showing, used only for the "this kind has no state
   * to set" refusal. Deliberately `string`, not `EntityKind`: a list can be
   * scoped to a custom `c:`-prefixed kind, and narrowing here would make
   * `EntityListPanelProps` stop satisfying this port.
   */
  kind: string;
  ctx: ActionContext;
  livenessOf?: (id: string) => SessionLiveness;
  capabilitiesOf?: (id: string) => EntityCapabilities | undefined;
  /**
   * ASK THE HOST TO LOAD THIS ROW'S DETAIL — the read `capabilitiesOf` is
   * backed by, and the reason the strip could not act on a list row at all.
   *
   * `EntityCapabilities` rides on `EntityDetail`, never on the `EntitySummary`
   * a `collections.query` returns. Every control below therefore renders
   * `CheckingPermission` while `capabilitiesOf(id)` is `undefined` — the
   * loading vocabulary, whose whole promise is "it resolves on its own".
   *
   * On a LIST ROW it did not resolve on its own. The only caller of the host's
   * detail read was `WorkspaceView.renderPanel`, i.e. an OPEN DETAIL PANEL, so
   * a row whose strip the user expanded from the list sat in the checking
   * state permanently: state, priority, assignment, Run and — the reported
   * defect — Archive were all inert spans that swallowed the click and issued
   * no request. Deleting a task from the task list simply did nothing.
   *
   * So the strip asks. It is injected rather than reached for, like every
   * other signal here (the panel never taps the seam), and it fires ONLY from
   * the mounted strip — one deliberate expand, one row — never per rendered
   * row, which would put a detail read behind every row of a 100-row list.
   * Absent ⇒ the controls keep their honest checking state, exactly as before.
   */
  onNeedDetail?: (entityId: string) => void;
  onAction?: (ref: ActionRef, entityId: string) => void;
  onSetState?: (entityId: string, next: string, via: ActionRef) => void;
  onArchive?: (ref: ActionRef, entityId: string) => void;
  /**
   * Session close. A dedicated prop for the same reason `onArchive` is one:
   * the list's `onAction` is the session-START dispatcher, so terminate has to
   * be handed its real executor or it draws live and does nothing.
   */
  onTerminate?: (entityId: string) => void;
  /**
   * Session RE-open — the other half of the tail slot, and a dedicated prop
   * for exactly the reason terminate is one: `props.onAction` is the
   * session-START dispatcher, whose switch has never known this verb, so a
   * resume routed through it would draw live and be swallowed.
   *
   * Absent ⇒ the swapped-in Resume renders its honest not-wired refusal
   * rather than a live button, which is `RowAction`'s fallback and not a
   * special case here.
   */
  onResume?: (entityId: string) => void;
  /**
   * The tick. A dedicated prop for exactly the reason the two above are.
   *
   * `complete` is declared in `list.rowActions` and so reached the general
   * `onAction`, which every host wires to `useSessionStart.onAction` — a
   * SWITCH over `SESSION_START_ACTIONS` whose `default:` returns. So the tick
   * passed its capability gate, drew live, dispatched, and was swallowed one
   * frame later by a dispatcher that has never known the verb. That is the
   * third and last of the three ways it was dead.
   *
   * It is NOT `onSetState(id, 'done', 'complete')` reached through the state
   * control: the same executor, yes, but the tick is a one-click verb on a
   * collapsed row where there is no state control to reach it through.
   */
  onComplete?: (entityId: string) => void;
  /**
   * SPEC D1 §5 — the session OUTCOME verbs: `complete-session` (the Complete
   * dialog), `close-process` (Stop on a ✓ row), `dismiss-session`,
   * `mark-lost`, and Terminate's dialog when the host routes it here. One
   * prop for all of them, keyed on the verb, because they share one executor
   * (`usePanelPrimaries.forEntity`). Absent ⇒ each renders its not-wired
   * refusal, exactly as `onTerminate` absent does.
   */
  onSessionVerb?: (ref: ActionRef, entityId: string) => void;
  /**
   * THE TWO SHARING DIALS (187) — `execution.sessions.share`.
   *
   * A dedicated prop for the same reason the three above are: `onAction` is
   * the session-START dispatcher, whose switch has never known this verb, so
   * a share routed through it would draw live and be swallowed.
   *
   * ONE prop for both dials, taking a PATCH that names only the dial the user
   * clicked — the equivalent of `tm8 session share` with one flag. Sending
   * both would reset the dial nobody touched to whatever this row last read.
   *
   * Absent ⇒ the control renders its honest not-wired refusal rather than a
   * live button, which is `RowSharingControl`'s fallback, same as `RowAction`'s.
   */
  onShareSession?: (entityId: string, patch: SessionSharingPatch) => void;
  /**
   * `label` rides along beside `source` because a failure notice is USER copy:
   * `source` is the wire field name, and titling a notice with it produced
   * "priority could not be changed" — lowercase mid-sentence. Both come off the
   * same registry `ValueControl`, whose `label` is required, so it is required
   * here too; an optional fourth argument would let a host silently drop it.
   *
   * `null` IS A CLEAR, and only a `dateControls` field can send one: a
   * `ValueControl`'s enum has nothing in the contract that clears it, while
   * `tasks.due_date` is nullable and "no due date" is a value the database
   * holds. It rides this executor rather than a second one because the PATCH
   * is identical — `content[source]`, version-guarded — and a parallel
   * executor would be a second place to forget the version guard.
   */
  onSetValue?: (entityId: string, source: string, next: string | null, label: string) => void;
  /**
   * A registry `axisControls` write — ONE axis of the row's `state.axes`
   * record. `null` clears the axis back to unset, which is a real state the
   * picker offers (`no <axis>`), unlike `onSetValue` whose fields have no
   * contract-level clear. The executor merges into the stored record before
   * patching, because the server replaces the jsonb wholesale.
   */
  onSetAxis?: (entityId: string, axisName: string, next: string | null, label: string) => void;
  /**
   * The space's axis registry, for the `axisControls` pickers — PER-SPACE
   * DATA from `spaceSettings().taskAxes`, hydrated by the host like the
   * assign roster. Empty means the space defines none, and the strip renders
   * no axis controls at all (an empty picker would fabricate a taxonomy).
   */
  taskAxes?: readonly TaskAxis[];
  /**
   * The space's workflow registry (W4, 132) — PER-SPACE DATA riding the same
   * `spaceSettings()` read as `taskAxes`, hydrated by the host the same way.
   * The state control uses it to NARROW for usability only: an option outside
   * the row's type vocabulary renders disabled-with-reason (never hidden —
   * "the control does not change shape"), and a CURRENT value outside it
   * draws the derived off-workflow mark. The DATABASE trigger remains the
   * gate; absent or empty means nothing narrows, which is today exactly.
   */
  taskWorkflows?: readonly TaskWorkflow[];
  onAssign?: (entityId: string, actorId: string, edgeType: string, assigned: boolean) => void;
  assignableActors?: readonly ActorSummary[];
  /**
   * Put this row into / take it out of ONE curated set (the registry's
   * `list.membership`, today the `contains` pair of migration 100). Per-set
   * and not a whole-array write, for the same reason `onAssign` is per-actor:
   * a whole-collection write silently clobbers a concurrent curator.
   */
  onMembership?: (entityId: string, setId: string, member: boolean) => void;
  /**
   * The sets the membership menu may offer — one bounded recency page of the
   * registry's `setKind`, hydrated by the host exactly like the assign
   * roster. Empty ⇒ not loaded (or none exist), and the control says which.
   */
  membershipSets?: readonly EntitySummary[];
  /**
   * The row's LIVE edges, for the ✓ marks: which sets currently contain it.
   * Backed by the host's `connectionsOf` projection — `undefined` until the
   * row's detail is hydrated, which `onNeedDetail` above already triggers.
   */
  connectionsOf?: (id: string) => Connections | undefined;
}

/**
 * D67 — THE EXPANDED ROW'S STATE + ARCHIVE STRIP, shared by every list style.
 *
 * USER RULING 2026-08-02: "in every entity list style, each entity should have
 * an option to change its state as a dropdown when the entity is expanded on
 * the entity list itself... there is also an archived state, and the archived
 * state UI state works on top of the archived state."
 *
 * ONE COMPONENT, THREE ANATOMIES. The control-card, the session tree and the
 * standard tile all mount THIS — so a task, a session and a doc get the same
 * strip from the same code, and adding a fourth anatomy cannot forget it.
 *
 * WHY ARCHIVE SITS BESIDE THE DROPDOWN RATHER THAN INSIDE IT. They are two
 * different layers, and the ruling names both: the dropdown writes the kind's
 * OWN state (a task's `status`), while archive writes the TOMBSTONE
 * (`entities.deleted_at`) that every kind shares and that the Archived
 * lifecycle tier queries as `deleted: 'only'`. Folding "Archived" into the
 * state list would claim it is a work status — it is not, a task keeps its
 * `status` across an archive/restore round-trip (verified on this node),
 * and only 5 of 19 kinds have a state list to fold it into at all.
 *
 * ARCHIVE FLIPS TO RESTORE ON `deletedAt`, which is a STRUCTURAL read of the
 * envelope, not a kind branch: every kind carries it.
 *
 * AMENDMENT 2026-08-04 — THE SAME STRIP, TWO LAYOUTS, AND WHY.
 *
 * The control-card used to draw its own STATIC status / priority / assignee
 * chips at the top of the expand and then mount this strip UNDERNEATH, which
 * put two status controls in one expand: three chips that looked like controls
 * and did nothing, over a dropdown that worked. The chips were never wired —
 * they were `<span>`s from the start — so the defect read as "the buttons are
 * broken" when in truth only one of them was ever a button.
 *
 * The repair is one strip with one of each control, laid out two ways:
 * `lines` (label above / beside its control) for the standard and session
 * anatomies, `chips` (the control IS the chip) for the control-card, which is
 * where the chips already were. Same components, same gates, same refusals —
 * `variant` decides only how they sit. A second copy of the controls, shaped
 * like chips, is exactly the duplication that produced the bug.
 */
/**
 * THE hover cluster, for all three tile anatomies:
 * `[archive] [collection] [tick] [run ▶] [copy] … [terminate ⏻] [chevron]`.
 *
 * ## Why a component and not three registry arrays
 *
 * The cluster used to be assembled inline at each anatomy's call site, and the
 * three drifted exactly as you would expect: the standard tile and the
 * control-card grew the membership icon on different days and in different
 * ORDER, and the session tile never rendered the registry at all — its
 * `rowActions: ['complete','terminate']` had gone unrendered since it was
 * declared. Order is a design ruling, and a ruling that lives in three JSX
 * literals is a ruling three files can break independently. It lives here now,
 * once — see `RULED_ORDER` and `TAIL_ORDER` below.
 *
 * Deriving the cluster into `list.rowActions` instead — the `applyLaunch`
 * shape — was the other candidate, and it does not work for these two verbs:
 *
 *   - **Collections** is not an `ActionRef` at all. It is `RowMembershipControl`
 *     driven by `list.membership`, a picker with its own popover, its own
 *     `onMembership` executor and its own three-way capability rendering. There
 *     is no bare verb to dispatch, and minting a `collect` ActionRef beside it
 *     would put TWO collections controls in one strip.
 *   - **Archive** must reach `props.onArchive`, not the general `onAction`
 *     dispatcher (see that prop's docblock — routing it through `onAction`
 *     lights unrelated header verbs). It also HIDES rather than disables, and a
 *     `rowActions` entry cannot hide itself.
 *
 * So `rowActions` stays what it is — the kind's own middle verbs, Run first —
 * and this component owns the invariant frame around them.
 *
 * ## The hover bar (user ask 2026-09-24)
 *
 * On the desktop the verbs render inside `.lp__hoverbar`, a toolbar that floats
 * on the tile's TOP EDGE on hover instead of sitting over the end of the title
 * row, so the title keeps its width while the pointer is on it. The disclosure
 * chevron stays in the row: it is the tile's own opener, not a verb.
 *
 * The phone shell gets NO wrapper, so its DOM — and every `__actions > *`
 * rule in `mobile-screens.css` that sizes and hides these verbs — is exactly
 * what it was. On a desktop shell without a fine pointer the wrapper exists
 * but is `display: contents`, so it is inert there too. The floating geometry
 * lives in panels.css under `(hover: hover) and (pointer: fine)`.
 *
 * The disclosure chevron is the `trailing` slot rather than part of the frame:
 * every anatomy genuinely has its own (different class, different state
 * source, and the control-card's is a `pn-tt__ind` that the CSS sizes apart).
 * Its POSITION is still fixed here, which is the part that was drifting.
 */
/**
 * THE RULED LEFT-TO-RIGHT ORDER of the cluster's registry verbs.
 *
 * OWNER RULING 2026-08-18: `[archive] [collection] [tick] [run ▶] [copy] …
 * [terminate ⏻] [chevron]`. Archive leads — it is the verb a user reaches for
 * on a row they have finished with, and it was buried at the far end behind
 * two verbs that act on the row rather than retiring it. The tick precedes
 * Run: completing is the commoner act on a task list, and Run is the one that
 * opens a sheet.
 *
 * A kind's `list.rowActions` still declares WHICH verbs it has; this decides
 * where they sit. The two are deliberately separate — the registry's array is
 * per-kind data and the order is one cross-kind ruling, so putting the ruling
 * in the arrays would be the same "one ruling, three literals" drift that made
 * this component exist. A verb named in neither list keeps its declared
 * position, between the ranked ones and the tail.
 */
const RULED_ORDER: readonly ActionRef[] = ['complete', 'complete-session', 'run'];

/**
 * The verbs that sit AFTER the anatomy's own affordances, hard right.
 *
 * ONE SLOT, TWO VERBS — THE PROCESS CONTROL (user ruling 2026-08-19). The slot
 * holds `terminate` while a run could still be answering and `resume` once it
 * has ended; `hasEnded` decides, and only ever one of them is drawn.
 *
 * It is declared as `['terminate']` and not as the pair because `TAIL_ORDER`
 * answers a POSITIONAL question — which of a kind's declared verbs sit hard
 * right — and `resume` is never declared by a kind (see the swap below, and
 * the ruling recorded on work_session's `rowActions`). Adding it here would
 * put a second, permanently refused control in the tail of every session row.
 *
 * Neither half is a lifecycle verb under this model — one kills a live PTY
 * this instant, the other boots a real agent process — so they are kept away
 * from the verbs that move a row through its life.
 */
const TAIL_ORDER: readonly ActionRef[] = ['terminate'];

/**
 * SPEC D1 §5 — the verbs `RowActionCluster` hands to `onSessionVerb`. Kept
 * beside `TAIL_ORDER` because they occupy the slots it orders on a session row.
 */
const SESSION_OUTCOME_VERBS: readonly ActionRef[] = [
  'complete-session',
  'close-process',
  'dismiss-session',
  'mark-lost',
  'reopen-session',
];

/** Rank within `RULED_ORDER`; unnamed verbs sort after all named ones, stably. */
const rankOf = (ref: ActionRef): number => {
  const at = RULED_ORDER.indexOf(ref);
  return at === -1 ? RULED_ORDER.length : at;
};

export function RowActionCluster({
  row,
  props,
  config,
  openFlow,
  onFlow,
  onOpenLaunch,
  anatomyActions,
  trailing,
}: {
  row: ControlSubject;
  props: ControlHost;
  config: KindConfig;
  openFlow?: ActionRef | null;
  onFlow?: (ref: ActionRef | null) => void;
  /** The launch config's escape to the full sheet, for `flow: 'launch'` verbs. */
  onOpenLaunch?: (entityId: string) => void;
  /**
   * The anatomy's OWN affordances — the session tile's Copy, today — handed
   * DOWN rather than drawn beside this cluster.
   *
   * They sit inside the ruled order (`… [run ▶] [copy] … [terminate ⏻] …`), so
   * an anatomy that renders them after the cluster cannot honour it: Copy would
   * land to the right of Terminate. This slot is what lets one component own
   * the whole sequence while the button that knows how to copy a session id
   * stays in the tile that knows the id.
   */
  anatomyActions?: ReactNode;
  /** The anatomy's own details disclosure — always last. */
  trailing?: ReactNode;
}) {
  const list = config.list;
  const { oneSurface } = useMobileSurface();
  const archived = row.deletedAt != null;
  const capabilities = props.capabilitiesOf?.(row.id);

  /**
   * HIDE on a definite refusal; RENDER (refused, with a reason) while unknown.
   *
   * The ruling is that Archive is absent exactly where the server refuses it,
   * and `canDelete` is the only thing allowed to decide that — never a kind
   * list in this package, which would be a second copy of a rule the DB
   * already owns and would rot the first time a kind changed. Measured against
   * `delete_entity` (migration 017): it refuses `member`, `message`,
   * `work_session`, `project` and `interaction_profile`, and the server's
   * capability rule now returns `canDelete: false` for exactly those five.
   *
   * `undefined` is NOT a refusal and must not hide, or the icon pops in a beat
   * after the row and the strip reflows under the pointer. Since capabilities
   * ride the summary this is a genuinely rare state — an entity in neither
   * cache, or a node too old to send the field — so the honest treatment is to
   * draw the slot and let `RowAction` refuse it with its reason. The row keeps
   * its geometry either way.
   */
  const archiveRefused = capabilities !== undefined && !capabilities.canDelete;

  const declared = list.rowActions ?? [];

  /**
   * HAS THIS ROW'S RUN ENDED — the process control's swap, and the one place
   * it is decided (user ruling 2026-08-19; see `TAIL_ORDER` above).
   *
   * SCOPED TO ROWS THAT HAVE A PROCESS, which is what `terminate` in the
   * declared list means. Without that guard `hasEnded` is true of every
   * completed TASK too — `category: 'done'`, and `livenessOf` answers nothing
   * live for a non-session — and the tick would vanish from every done task,
   * taking the untick with it. The ruling is about a finished RUN; a row with
   * no run cannot have finished one.
   *
   * It answers TWO questions, deliberately from one predicate:
   *   · the tail slot draws Resume instead of Terminate, and
   *   · the tick is not emitted at all.
   * The second is why this cannot be an availability verdict: `ActionAvailability`
   * has no `hidden`, and a `rowActions` entry cannot hide itself. Absence
   * rather than disabled-with-reason is the ruling — the tick on a finished
   * run has no SUBJECT to toggle, so there is no refusal to explain — and it
   * is the same ruling Archive already follows two blocks below.
   *
   * The 2→1 jitter when a hovered row dies is ACCEPTED, not designed around:
   * the shift is a welcome signal that the session just ended.
   */
  const rowProcess = {
    category: row.category,
    liveness: props.livenessOf?.(row.id),
    ...(isSessionState(row.state) ? { sessionState: row.state } : {}),
  };
  const endedRun = declared.includes(PROCESS_CONTROL.running) && hasEnded(rowProcess);
  /* SPEC D1 §5.2: a session row's verbs come from its outcome × process, not
     from the one-slot swap below. Null for every other kind. */
  const sessionVerbs = declared.includes(PROCESS_CONTROL.running)
    ? sessionControlsFor([PROCESS_CONTROL.running], rowProcess)
    : null;

  /* `sort` is stable in every engine this ships to (ES2019 requires it), which
     is what lets an unranked verb keep its declared position. */
  /**
   * THE WATCH DIAL'S CURRENT POSITION (187), read off the ROW.
   *
   * `state` is `unknown`-valued here on purpose (see `ControlSubject`), so
   * this reads the field by name the way every other control in this file
   * does rather than narrowing to the work_session arm and putting a kind
   * literal back into the component. A kind that has no `shareMode` reads
   * `undefined` and `sharingControlFor` leaves its verbs alone.
   */
  const shareMode = (row.state as unknown as Record<string, unknown>).shareMode;

  /* A session's Complete keeps the tick's ruled middle position (before Run);
     its other outcome verbs take the tail slot Terminate held. */
  const middle = (sessionVerbs
    ? [
        ...declared.filter((ref) => ref !== 'complete'),
        ...(declared.includes('complete') ? sessionVerbs.filter((ref) => ref === 'complete-session') : []),
      ]
    : declared)
    .filter((ref) => !TAIL_ORDER.includes(ref))
    .filter((ref) => !(endedRun && ref === 'complete'))
    .sort((a, b) => rankOf(a) - rankOf(b))
    /* The sharing swap, for the same structural reason the tail swaps below:
       the registry can declare one ref and the row decides which half. */
    .map((ref) => sharingControlFor(ref, typeof shareMode === 'string' ? shareMode : undefined));
  const tail = sessionVerbs
    ? sessionVerbs.filter((ref) => !(ref === 'complete-session' && declared.includes('complete')))
    : declared
      .filter((ref) => TAIL_ORDER.includes(ref))
      .map((ref) => processControlFor(ref, rowProcess));

  /**
   * The dedicated executor for a verb the general `onAction` cannot perform.
   *
   * THREE verbs are in this position, all for one reason (the sharing slot
   * was a fourth until it became a popover — see `verb` below): the list's
   * `onAction` is the session-START dispatcher (see the hosts:
   * `onAction={sessionStart.onAction}`), a switch whose `default:` returns. A
   * verb routed through it draws live — it passed its capability gate — and
   * does nothing. `archive` was given its own prop first, `terminate` second,
   * and the tick was left behind: it dispatched into that `default:` for as
   * long as it has existed.
   *
   * Returning `undefined` for an unwired verb is load-bearing: `RowAction`
   * falls back to `props.onAction`, and with neither it refuses with
   * NOT_WIRED_REASON rather than drawing a live control.
   */
  const executorFor = (ref: ActionRef): ((ref: ActionRef, entityId: string) => void) | undefined => {
    if (ref === 'terminate' && props.onTerminate) return (_ref, id) => props.onTerminate?.(id);
    if (ref === 'resume' && props.onResume) return (_ref, id) => props.onResume?.(id);
    if (ref === 'complete' && props.onComplete) return (_ref, id) => props.onComplete?.(id);
    /* Spec D1: the session outcome verbs share one executor. */
    if (SESSION_OUTCOME_VERBS.includes(ref) && props.onSessionVerb) return (r, id) => props.onSessionVerb?.(r, id);
    return undefined;
  };

  /* The sharing slot is a PICKER, not a one-click verb: it holds two dials and
     the typing one is a decision that wants its words beside it. Both halves
     of the slot open the same popover; the half still decides the trigger's
     mark, so a private and a shared session remain distinguishable at rest. */
  const verb = (ref: ActionRef) =>
    ref === SHARING_CONTROL.private || ref === SHARING_CONTROL.shared ? (
      <RowSharingControl key={ref} ref_={ref} row={row} props={props} />
    ) : (
    <RowAction
      key={ref}
      ref_={ref}
      row={row}
      props={props}
      openFlow={openFlow}
      onFlow={onFlow}
      onOpenLaunch={onOpenLaunch}
      onRun={executorFor(ref)}
    />
  );

  const verbs = (
    <>
      {/* ARCHIVE LEADS (owner ruling 2026-08-18). Still HIDDEN and not greyed
          where the server refuses deletion, which is every session row — so
          the first icon of the cluster genuinely differs between a task and a
          session, and that is the ruling working rather than a defect. */}
      {archiveRefused ? null : (
        <RowAction
          ref_={archived ? 'restore' : 'archive'}
          row={row}
          props={props}
          /* The dedicated executor, exactly as the expanded strip uses. */
          onRun={props.onArchive}
          glyph={archived ? <RestoreIcon /> : <BinIcon />}
        />
      )}
      {list.membership ? (
        <RowMembershipControl row={row} props={props} control={list.membership} variant="icon" />
      ) : null}
      {middle.map(verb)}
      {anatomyActions}
      {/* Spec D1 §5.2: a completed session shows a FIXED check — the work is
          done and cannot be unticked; reopening is the logged Resume (Q2 = B). */}
      {sessionVerbs && sessionOutcomeOf(row.state) === 'completed' ? (
        <span
          className="lp__rowaction lp__rowaction--fixed"
          data-testid="session-fixed-check"
          role="img"
          aria-label="Completed"
          title="Completed — reopen it with Reopen (resume), not by unticking"
        >
          ✓
        </span>
      ) : null}
      {tail.map(verb)}
    </>
  );

  return (
    <>
      {oneSurface ? verbs : <span className="lp__hoverbar">{verbs}</span>}
      {trailing}
    </>
  );
}

/**
 * DOES THIS HOST WIRE ANY CONTROL THIS KIND DECLARES — the second half of the
 * 2026-08-18 ruling, and the one that answers for a WHOLE band rather than a
 * slot.
 *
 * `ChannelView` and `GraphScreen` mount `EntityDetailPanel` with no `controls`
 * prop at all, so the strip fell back to `{ kind, ctx }` and every control in
 * it rendered NOT-WIRED. Measured on a channel through that exact shape: four
 * slots, four refusals, zero live — a 37px band that could not do anything at
 * all. Each refusal was individually honest; the band was the lie, because it
 * looked like a place where work happens.
 *
 * DECLARATION *AND* WIRING, and neither alone. The registry says which controls
 * the kind HAS; the host says which of them it can actually perform. A band is
 * worth its row only where those two overlap.
 *
 * NOT ON CAPABILITIES. `capabilitiesOf` is `undefined` until the row's detail
 * lands, so folding it in here would flap the whole band in and out as reads
 * settle. A control the viewer may not use still renders — refused, with its
 * reason — because that IS a thing they tried to do. This asks the stabler
 * question: is anyone home to receive the write.
 *
 * ARCHIVE IS DELIBERATELY NOT IN THE SET. Every kind has a tombstone, so
 * counting it would put a bare Archive bar under every panel in the app — the
 * exact outcome `controlsFor` was written to prevent (EntityDetailPanel.tsx).
 * This predicate NARROWS that gate; it never widens it, and callers keep both.
 */
export function stripHasLiveControl(props: ControlHost, config: KindConfig): boolean {
  const list = config.list;
  return (
    (list.stateControl !== undefined
      && list.stateControl.readOnlyReason === undefined
      && props.onSetState !== undefined)
    || ((list.valueControls?.length ?? 0) > 0 && props.onSetValue !== undefined)
    || ((list.dateControls?.length ?? 0) > 0 && props.onSetValue !== undefined)
    || (list.axisControls !== undefined
      && (props.taskAxes?.length ?? 0) > 0
      && props.onSetAxis !== undefined)
    || (list.assignControl !== undefined && props.onAssign !== undefined)
    || (list.membership !== undefined
      && props.onMembership !== undefined
      && props.connectionsOf !== undefined)
  );
}

export function EntityControlStrip({
  row,
  props,
  config,
  variant = 'lines',
  collapseEmptyDates = false,
  omitArchive = false,
  omitMembership = false,
  inlineEditors = false,
  trailing,
  stateOptionRefusal,
}: {
  row: ControlSubject;
  props: ControlHost;
  config: KindConfig;
  /** `chips` for the control-card anatomy; see the amendment note above. */
  variant?: 'lines' | 'chips';
  /**
   * Collapse a WHOLLY EMPTY set of date controls to one `＋ Add dates` verb.
   *
   * Used by the detail panel and phone list tiles to avoid spending their
   * narrow width on two empty date fields. Existing dates stay visible.
   */
  collapseEmptyDates?: boolean;
  /**
   * The HOST renders the tombstone verb somewhere better. Set by the detail
   * panel and phone tiles: as this strip's last child, Archive took `margin-left: auto`,
   * became the widest item in the row, and was therefore the one flex-wrap
   * ejected onto a second line — landing a few pixels under `✕` Close.
   */
  omitArchive?: boolean;
  /**
   * The HOST draws collection membership itself. The task page does, in its
   * COLLECTIONS section, so a second "In no collection or story" row among
   * the properties said the same absence twice (task 01a15e22).
   */
  omitMembership?: boolean;
  /** Status and priority show their VALUE and open a picker on click. */
  inlineEditors?: boolean;
  /**
   * A read-only fact the HOST wants shown on this row, rendered last. Kept as
   * an opaque node on purpose: this strip is registry-driven and may not learn
   * per-kind facts of its own (§15.2 — no kind literals in `panels/`).
   */
  trailing?: ReactNode;
  /** The host's own reason a state option is refused — see `RowStateControl`. */
  stateOptionRefusal?: (option: StateOption) => string | undefined;
}) {
  const list = config.list;
  const control = list.stateControl;
  const archived = row.deletedAt != null;
  const chips = variant === 'chips';

  /*
   * COLLAPSE ONLY A TOTAL ABSENCE, and only until the user asks otherwise. If
   * either date carries a value the controls render as they always have — a
   * value must never be behind a click. `datesOpen` is deliberately local and
   * unpersisted: revealing the fields is a step in one editing gesture, not a
   * preference worth remembering across entities.
   */
  const dateControls = list.dateControls ?? [];
  const [datesOpen, setDatesOpen] = useState(false);
  const everyDateEmpty =
    dateControls.length > 0 &&
    dateControls.every(
      (date) =>
        dateInputValue((row.state as unknown as Record<string, unknown>)[date.source]) === '',
    );
  /*
   * COLLAPSE ONLY WHAT IS ACTUALLY WRITABLE — the same three gates
   * `RowDateControl` applies, hoisted, because hiding a control also hides
   * whichever refusal it would have rendered. An unloaded capability set, a
   * `canEdit: false` refusal, or an unwired host must each still draw the real
   * control and say why it cannot be used; a `＋ Add dates` button in front of
   * a refusal would be an invitation this panel cannot honour.
   */
  const dateCaps = props.capabilitiesOf?.(row.id);
  const datesWritable =
    props.onSetValue != null &&
    (props.capabilitiesOf === undefined ||
      (dateCaps !== undefined && dateCaps.canEdit !== false));
  const datesCollapsed = collapseEmptyDates && everyDateEmpty && datesWritable && !datesOpen;

  /**
   * THE STRIP IS MOUNTED, SO THE ROW'S PERMISSIONS ARE NOW WORTH KNOWING.
   *
   * Every control below gates on `capabilitiesOf(row.id)`, which is `undefined`
   * until the host has read this row's DETAIL. In a list that read had no other
   * trigger, so the strip rendered permanently "checking permissions" and its
   * Archive swallowed the click — see `ControlHost.onNeedDetail`.
   *
   * IN AN EFFECT, NOT IN RENDER: this asks the host to fetch, which is a state
   * write, and React forbids one during render. The host's read is idempotent
   * and claim-guarded, so the re-run when `capabilitiesOf` changes identity
   * (every store update re-creates it) costs nothing — but the `undefined`
   * check keeps even that from being asked twice for a row already loaded.
   */
  const { onNeedDetail, capabilitiesOf } = props;
  const capabilities = capabilitiesOf?.(row.id);
  useEffect(() => {
    if (capabilities === undefined) onNeedDetail?.(row.id);
  }, [capabilities, onNeedDetail, row.id]);

  /**
   * A labelled control, in whichever of the two layouts this strip is drawn.
   *
   * In `chips` the label is the control's ACCESSIBLE name only. It is not
   * dropped — the chip's own text already reads "high" / "Ada +1", and a
   * visible "Priority:" in front of it is the noise the chip row exists to
   * avoid; a screen reader still gets the word from the control's aria-label.
   */
  const line = (label: string, node: ReactNode) =>
    chips ? (
      <Fragment key={label}>{node}</Fragment>
    ) : (
      <div className="lp__rowdetail-line" key={label}>
        <span className="lp__rowdetail-label">{label}</span>
        {node}
      </div>
    );

  return (
    <div
      className={chips ? 'lp__rowdetail lp__rowdetail--chips' : 'lp__rowdetail'}
      onClick={(e) => e.stopPropagation()}
    >
      {/* USER RULING 2026-08-18 — "just taking up height in most places".
          A kind that HAS no state gets no state slot, where it used to get a
          permanently dead `no state` badge. This is D67's own law applied to
          the disclosure rather than to the control: the collapsed row already
          carries the kind's status mark, so the strip's copy said the same
          thing a second time, in a slot, forever, on 14 of 19 kinds.

          IT IS NOT THE OTHER THREE REFUSALS. A kind that HAS a state still
          draws it when the node observes it (`readOnlyReason`), while
          permissions load, and when the host left the write unwired — those
          are things a user tried to do and must be told about. "This kind
          never had a state" is not; nothing was attempted and nothing can be.
          `RowStateControl` now REQUIRES a control, so the distinction is the
          compiler's rather than this call site's to remember. */}
      {control
        ? line(
            control.label,
            <RowStateControl
              row={row}
              props={props}
              control={control}
              pill={config.panel.statusPill}
              inlineEditors={inlineEditors}
              optionRefusal={stateOptionRefusal}
            />,
          )
        : null}

      {(list.valueControls ?? []).map((value) =>
        line(
          value.label,
          <RowValueControl row={row} props={props} control={value} inlineEditors={inlineEditors} />,
        ),
      )}

      {/* Directly after the enum pickers and before the axes, so the strip
          reads status → priority → due → axes: the kind's OWN registry-declared
          fields together, then the per-space vocabulary the host hydrates. */}
      {/* TWO EMPTY DATE BOXES WERE THE LOUDEST THING ON THE PANEL. A native
          `<input type="date">` renders its own `mm/dd/yyyy` placeholder, and
          the rule meant to hide it only DIMS it — dimming is not removing. So
          a task with no dates spent 250px of the strip, across its two widest
          controls, displaying a format hint twice. Collapsed, the same absence
          is one quiet verb; pressing it reveals the real inputs, unchanged. */}
      {datesCollapsed
        ? line(
            'Dates',
            <button
              type="button"
              className="lp__dateadd"
              data-testid="row-dates-add"
              title={`Set ${dateControls.map((d) => d.label.toLowerCase()).join(' or ')}`}
              onClick={(event) => {
                event.stopPropagation();
                setDatesOpen(true);
              }}
            >
              <span aria-hidden>＋</span>
              <span>Add dates</span>
            </button>,
          )
        : dateControls.map((date) =>
            line(date.label, <RowDateControl row={row} props={props} control={date} />),
          )}

      {/* One picker per axis the SPACE defines — none defined, none drawn.
          Registry presence only marks the kind whose state carries `axes`;
          the vocabulary is the host's `taskAxes` data. */}
      {list.axisControls
        ? (props.taskAxes ?? []).map((axis) =>
            line(axisLabel(axis.name), <RowAxisControl row={row} props={props} axis={axis} />),
          )
        : null}

      {list.assignControl
        ? line(
            list.assignControl.label,
            <RowAssignControl row={row} props={props} control={list.assignControl} />,
          )
        : null}

      {list.membership && !omitMembership
        ? line(
            list.membership.label,
            <RowMembershipControl row={row} props={props} control={list.membership} />,
          )
        : null}

      {trailing}

      {omitArchive ? null : line(
        'Archive',
        /* The tombstone verb. `restore` when this row is already archived —
           the Archived tier is where a user meets these rows, and a tier that
           could only put things IN would be a one-way door.

           A DRAWN BIN, and STILL THE WORD, in both layouts. The glyph is a
           presentational override at the one call site that already branches
           on `deletedAt`, so no action id is spelled twice. It replaces the
           def's '▢' — a typographic character sitting on its own baseline,
           which lands at a different optical height from the pills beside it.

           `wide` even in the chip row, though a bare icon would be tidier
           there: the refusal reuses this vocabulary, and the state control
           beside it refuses with a VISIBLE caption. Dropping the word would
           put two honesty vocabularies in one strip with the quieter one on
           the destructive verb — the exact regression the tests below hold,
           and the chip layout does not make it stop being true. */
        <RowAction
          ref_={archived ? 'restore' : 'archive'}
          row={row}
          props={props}
          onRun={props.onArchive}
          variant="wide"
          glyph={archived ? <RestoreIcon /> : <BinIcon />}
        />,
      )}
    </div>
  );
}

/**
 * A VALUE THAT OPENS ITS OWN EDITOR — the click-to-edit form of a picker.
 *
 * WHY THIS EXISTS. A native `<select>` and a native date input are the two
 * most operating-system-looking widgets available, and the detail panel showed
 * four of them permanently, mostly empty. That — not spacing — is why that
 * header did not read as designed. This shows the VALUE and keeps the
 * machinery one click away, which is the same capability in a quieter voice.
 *
 * IT IS AN OPT-IN, NOT A VARIANT RULE. The list's expanded row keeps its
 * native select: it is a dense editing surface where the OS widget is the
 * right tool, and thirty-odd tests drive it by `fireEvent.change`. Only the
 * detail panel asks for this.
 *
 * THE REFUSALS ARE NOT ROUTED THROUGH HERE. `CheckingPermission` and
 * `DisabledAction` still render exactly as they did, above this call — hiding
 * a control would hide the reason it is refused, which is the rule
 * `CollapsibleSection` states for empty sections and the one an earlier
 * attempt at this broke.
 */
function ChipMenu({
  testId,
  source,
  tone,
  ariaLabel,
  current,
  options,
  onPick,
}: {
  testId: string;
  source?: string;
  tone: string;
  ariaLabel: string;
  /** What the closed chip reads. */
  current: ReactNode;
  options: readonly { id: string; label: string; disabled?: boolean; reason?: string }[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useDismissable(open, ref, useCallback(() => setOpen(false), []));
  return (
    <span className="lp__chipmenu" ref={ref}>
      <button
        type="button"
        className={`lp__statesel lp__statesel--live lp__statesel--chip kit-pill--${tone}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId}
        {...(source ? { 'data-source': source } : {})}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((was) => !was);
        }}
      >
        <span className="lp__chiplabel">{current}</span>
        <span className="lp__chipmenu__caret" aria-hidden>▾</span>
      </button>
      {open ? (
        <div className="lp__chipmenu__menu" role="menu" data-testid={`${testId}-menu`}>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={false}
              className="lp__chipmenu__item"
              /* The OPTION'S OWN ID, so a test chooses a value the way the
                 registry names it rather than by whatever the label happens to
                 be cased as today. */
              data-option-id={o.id}
              disabled={o.disabled}
              /* THE REASON RIDES THE LABEL, not `title`: a `title` on a
                 disabled control is unreachable by touch, which is the defect
                 the option list below already fixed once. */
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onPick(o.id);
              }}
            >
              {o.disabled && o.reason ? `${o.label} — ${o.reason}` : o.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

/**
 * The picker for a registry-declared `ValueControl` — priority, today.
 *
 * THE REFUSALS ARE `RowStateControl`'s, MINUS THE ONE THAT CANNOT HAPPEN. No
 * `readOnlyReason` arm: a value control is by definition author-owned (an
 * observed field would be a badge, not a control), so there is no fourth
 * refusal to keep distinct. The other three — not-loaded, refused, not-wired —
 * are the same three, in the same vocabulary, for the same reason.
 */
function RowValueControl({
  row,
  props,
  control,
  inlineEditors = false,
}: {
  row: ControlSubject;
  props: ControlHost;
  control: ValueControl;
  /** Show the value and open the picker on click — see `ChipMenu`. */
  inlineEditors?: boolean;
}) {
  const selectId = useId();
  const raw = (row.state as unknown as Record<string, unknown>)[control.source];
  const current = typeof raw === 'string' ? raw : '';
  const chosen = control.options.find((o) => o.id === current);
  /* `data-source` on the REFUSED pill as well as on the live select: the two
     are the same control in two states, and a hook that only existed on the
     enabled one would let a refusal go unasserted. */
  const currentPill = (
    <span className={`lp__statesel kit-pill--${chosen?.tone ?? 'idle'}`} data-source={control.source}>
      {chosen?.label ?? control.emptyLabel}
    </span>
  );

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label={`Change ${control.label.toLowerCase()}`} />;
  }

  /**
   * `canEdit`, because this IS an entity edit: the value travels in the kind's
   * content patch, which the server authorizes as an edit and not as its own
   * verb. Asking the capability the write actually needs is what stops the
   * control being enabled for a viewer the node will refuse.
   */
  if (props.capabilitiesOf && props.capabilitiesOf(row.id)?.canEdit === false) {
    return (
      <DisabledAction label={`Change ${control.label.toLowerCase()}`} reason={toReason(REASONS.cannotEdit)}>
        {currentPill}
      </DisabledAction>
    );
  }

  if (!props.onSetValue) {
    return (
      <DisabledAction label={`Change ${control.label.toLowerCase()}`} reason={NOT_WIRED_REASON}>
        {currentPill}
      </DisabledAction>
    );
  }

  if (inlineEditors) {
    return (
      <ChipMenu
        testId="row-value-select"
        source={control.source}
        tone={chosen?.tone ?? 'idle'}
        ariaLabel={`Change ${control.label.toLowerCase()} for ${row.title}`}
        current={chosen?.label ?? control.emptyLabel}
        options={control.options.map((o) => ({ id: o.id, label: o.label }))}
        onPick={(next) => {
          if (next === current) return;
          props.onSetValue?.(row.id, control.source, next, control.label);
        }}
      />
    );
  }

  return (
    <span className="lp__statewrap">
      <select
        id={selectId}
        className={`lp__statesel lp__statesel--live kit-pill--${chosen?.tone ?? 'idle'}`}
        aria-label={`Change ${control.label.toLowerCase()} for ${row.title}`}
        data-testid="row-value-select"
        data-source={control.source}
        value={current}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const next = e.target.value;
          if (next === current) return;
          props.onSetValue?.(row.id, control.source, next, control.label);
        }}
      >
        {/* An UNSET field is a real state and gets a real option, so the select
            shows the truth instead of snapping to `low` and claiming a priority
            the record does not carry. It is not selectable back to: nothing in
            the contract clears the field. */}
        {chosen === undefined ? (
          <option value={current} disabled>
            {control.emptyLabel}
          </option>
        ) : null}
        {control.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/**
 * THE `YYYY-MM-DD` AN `<input type="date">` WILL ACCEPT, or `''`.
 *
 * The stored value reaches us in TWO shapes, and this is not defensiveness:
 * the read projection returns a date-only string (`entity-read.ts` `dateOnly`)
 * while the event projector returns a full ISO timestamp (`projector.ts`
 * `iso`), so a row hydrated from a live event carries `2026-09-01T00:00:00Z`
 * where the same row fetched by id carries `2026-09-01`. A date input silently
 * renders BLANK on a value it cannot parse, so without this the control would
 * go empty the moment an event echoed a save — reading as "the write cleared
 * it" one frame after a write that did not.
 *
 * Truncating rather than parsing is deliberate: a due date is a CALENDAR day,
 * and `new Date(...)` would push it across a day boundary for any viewer west
 * of the stored zero hour.
 */
function dateInputValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const head = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(head) ? head : '';
}

/**
 * The picker for a registry-declared `DateControl` — a task's due date, today.
 *
 * `RowValueControl`'s anatomy and its three refusals verbatim (not loaded,
 * refused, not wired), over a different input and with one write the enum
 * pickers do not have.
 *
 * WHY A NATIVE `<input type="date">` AND NOT A DRAWN CALENDAR. The kit has no
 * calendar, and a hand-rolled one is a month grid, a keyboard model, a locale
 * and a focus trap — four things to get wrong in a control that sits inside a
 * row. The native input already carries all four, plus the platform's own date
 * format for the viewer's locale, which is a fact this app has no business
 * deciding. The wire format is unaffected: the element's `value` is
 * `YYYY-MM-DD` regardless of how it is DISPLAYED, which is exactly what the
 * `date` column wants.
 *
 * CLEARING IS A REAL WRITE, and the one place this diverges from
 * `RowValueControl`. Emptying the field sends an explicit `null` — see
 * `ControlHost.onSetValue` and the `DateControl` docblock for why the server
 * reads nothing else as a clear. `RowAxisControl` has the same property for
 * the same reason and offers it as a `no <axis>` option; here the input's own
 * clear affordance already is one, so no synthetic option is invented.
 */
function RowDateControl({
  row,
  props,
  control,
}: {
  row: ControlSubject;
  props: ControlHost;
  control: DateControl;
}) {
  const inputId = useId();
  /* Read by registry-declared NAME off `state`, exactly as `RowValueControl`
     reads priority — so this file never learns that `dueDate` is the one field
     whose read half and write half live in different places. */
  const current = dateInputValue((row.state as unknown as Record<string, unknown>)[control.source]);
  const verb = `Set ${control.label.toLowerCase()}`;

  /* `data-source` on the REFUSED pill as well as on the live input, the same
     hook and the same reason as `RowValueControl`: the two are one control in
     two states, and a hook on only the enabled one lets a refusal go
     unasserted. */
  const currentPill = (
    <span className="lp__statesel kit-pill--idle" data-source={control.source}>
      {current === '' ? control.emptyLabel : current}
    </span>
  );

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label={verb} />;
  }

  /* `canEdit` — the value travels in the kind's content patch, which the
     server authorizes as an edit and not as its own verb. */
  if (props.capabilitiesOf && props.capabilitiesOf(row.id)?.canEdit === false) {
    return (
      <DisabledAction label={verb} reason={toReason(REASONS.cannotEdit)}>
        {currentPill}
      </DisabledAction>
    );
  }

  if (!props.onSetValue) {
    return (
      <DisabledAction label={verb} reason={NOT_WIRED_REASON}>
        {currentPill}
      </DisabledAction>
    );
  }

  return (
    /* `--date` SUPPRESSES THE WRAPPER'S CARET. That pseudo-element exists
       because a `<select>` styled as a pill loses its native affordance and
       becomes indistinguishable from the badge beside it; a date input keeps
       its own calendar indicator, so the caret would be a second, wrong glyph
       claiming it is a dropdown. */
    <span className="lp__statewrap lp__statewrap--date">
      <input
        id={inputId}
        type="date"
        className="lp__statesel lp__statesel--live lp__datesel kit-pill--idle"
        aria-label={`${verb} for ${row.title}`}
        data-testid="row-date-input"
        data-source={control.source}
        /* The unset field is marked STRUCTURALLY rather than by a second face:
           the stylesheet dims the browser's own `dd/mm/yyyy` placeholder off
           it, and the word the registry chose reaches a screen reader through
           `title` — which is also the sighted hover, so the two agree. */
        data-empty={current === '' ? 'true' : undefined}
        title={current === '' ? control.emptyLabel : undefined}
        value={current}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const next = e.target.value;
          if (next === current) return;
          /* An emptied box is a CLEAR, not a write of `''`: the column is
             `date`, and an empty string is not one. */
          props.onSetValue?.(row.id, control.source, next === '' ? null : next, control.label);
        }}
      />
    </span>
  );
}

/** User copy for an axis whose NAME is data ("type" → "Type"). */
function axisLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * The picker for ONE per-space task axis (`state.axes[name]`).
 *
 * `RowValueControl`'s anatomy and refusals, with three deliberate
 * differences, each forced by axes being DATA rather than registry config:
 *
 * 1. The vocabulary is the axis row's `axisValues`, straight from the node's
 *    own registry — the same list `internal.validate_task_axes` enforces, so
 *    the picker can only offer what the trigger will accept.
 * 2. UNSET IS SELECTABLE. `no <axis>` is a real option that clears the value,
 *    because clearing is a legal write here (the executor drops the key from
 *    the record), unlike priority where nothing in the contract clears.
 * 3. `axisValues: []` means FREE TEXT per the DB comment (001:537-550). This
 *    control is a picker and cannot offer an open vocabulary, so it refuses
 *    with that named reason instead of drawing an empty select that looks
 *    like "no legal values". The CLI (`tm8 task axis`) writes free text.
 */
function RowAxisControl({
  row,
  props,
  axis,
}: {
  row: ControlSubject;
  props: ControlHost;
  axis: TaskAxis;
}) {
  const selectId = useId();
  const label = axisLabel(axis.name);
  const record = (row.state as unknown as Record<string, unknown>).axes;
  const raw =
    record !== null && typeof record === 'object'
      ? (record as Record<string, unknown>)[axis.name]
      : undefined;
  const current = typeof raw === 'string' ? raw : '';
  const emptyLabel = `no ${axis.name}`;

  const currentPill = (
    <span className="lp__statesel kit-pill--idle" data-source={`axis:${axis.name}`}>
      {current || emptyLabel}
    </span>
  );

  if (axis.axisValues.length === 0) {
    return (
      <DisabledAction
        label={`Change ${axis.name}`}
        reason={{
          cause: `The ${axis.name} axis takes free text, not a fixed list`,
          remedy: 'set it from the CLI: sadhan task axis <task-id> ' + axis.name + ' <value>',
        }}
      >
        {currentPill}
      </DisabledAction>
    );
  }

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label={`Change ${axis.name}`} />;
  }

  /* `canEdit`, exactly as `RowValueControl`: the value travels in the kind's
     content patch, which the server authorizes as an edit. */
  if (props.capabilitiesOf && props.capabilitiesOf(row.id)?.canEdit === false) {
    return (
      <DisabledAction label={`Change ${axis.name}`} reason={toReason(REASONS.cannotEdit)}>
        {currentPill}
      </DisabledAction>
    );
  }

  if (!props.onSetAxis) {
    return (
      <DisabledAction label={`Change ${axis.name}`} reason={NOT_WIRED_REASON}>
        {currentPill}
      </DisabledAction>
    );
  }

  const known = axis.axisValues.includes(current);
  return (
    <span className="lp__statewrap">
      <select
        id={selectId}
        className="lp__statesel lp__statesel--live kit-pill--idle"
        aria-label={`Change ${axis.name} for ${row.title}`}
        data-testid="row-axis-select"
        data-source={`axis:${axis.name}`}
        value={current}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const next = e.target.value;
          if (next === current) return;
          props.onSetAxis?.(row.id, axis.name, next === '' ? null : next, label);
        }}
      >
        {/* Unset is a real, REACHABLE state here — the one honest difference
            from RowValueControl's disabled empty option. */}
        <option value="">{emptyLabel}</option>
        {/* A stored value outside today's vocabulary still shows the truth
            (the axis was re-valued since this task was written); it is
            offered only as the current state, not as a choice. */}
        {!known && current !== '' ? (
          <option value={current} disabled>
            {current}
          </option>
        ) : null}
        {axis.axisValues.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    </span>
  );
}

/**
 * THE MENU LEAVES ITS TILE — a portal with FIXED coordinates, measured on
 * open. The first fix for "the drop downs are going under the screen" flipped
 * an absolutely-positioned menu upward, and it was not enough, because the
 * menu could not leave the tile at all: `.pn-tt` carries `overflow: hidden`
 * AND `container-type: inline-size`, whose layout containment makes the tile
 * the containing block even for `position: fixed` — the menu was CLIPPED at
 * the card edge, which reads exactly like "going under the next task". The
 * hovered `.lp__tile`'s transform traps it the same way.
 *
 * So the menu renders through a PORTAL into the `.cv2-root` (its ancestor for
 * every themed `--pn-*` variable and `.cv2-root .lp__assignmenu` rule), with
 * viewport-fixed coordinates from the trigger's rect: below it by default,
 * ABOVE it when the space below is shorter than the menu's max-height and the
 * space above is taller. Fixed coordinates do not travel, so any outside
 * scroll or a resize closes the menu rather than letting it drift off its
 * row; scrolls INSIDE the menu (its own overflow-y) are its own business.
 *
 * The measurement itself now lives in `kit/useMenuAnchor` — the Board tab's
 * filter selects are the same affordance and must not carry a second copy of
 * this reasoning.
 */

/**
 * The assignee picker.
 *
 * IT WRITES EDGES, ONE AT A TIME. `state.assignees` is a projection of
 * `assigned_to` (server `entity-read.ts:551`), so there is no array to PUT —
 * each row in the menu is its own add or remove. That is also why it is not a
 * `<select multiple>`: a multi-select commits a whole collection, and a whole-
 * collection write silently drops an assignment another client made between
 * the read and the write.
 *
 * `canLink`, not `canEdit`: the server authorizes edge writes as linking.
 */
function RowAssignControl({
  row,
  props,
  control,
}: {
  row: ControlSubject;
  props: ControlHost;
  control: AssignControl;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open, boxRef, menuRef, close);

  const raw = (row.state as unknown as Record<string, unknown>)[control.source];
  const assigned: readonly ActorSummary[] = Array.isArray(raw)
    ? (raw.filter(
        (v): v is ActorSummary =>
          typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string',
      ) as ActorSummary[])
    : [];
  const assignedIds = new Set(assigned.map((a) => a.id));

  const face = (
    <span className="pn-badge pn-badge--assignees">
      <span className="pn-badge__people" aria-hidden>
        {assigned.length > 0
          ? assigned.slice(0, 3).map((actor) => (
              <Avatar
                key={actor.id}
                actorId={actor.id}
                provenance={actor.isAgent ? 'agent' : 'human'}
                label={actor.displayName}
                /* 15, not 20 — the avatar sits INSIDE a 24px chip and must not
                   be what sets the chip's height. 15 is the smallest step
                   `AvatarSize` offers. */
                size={15}
                src={actor.avatar ?? null}
              />
            ))
          : '♙'}
      </span>
      <span className="lp__chiplabel">
        {assigned.length === 0
          ? control.emptyLabel
          : assigned.length === 1
            ? actorName(assigned[0])
            : `${actorName(assigned[0])} +${assigned.length - 1}`}
      </span>
    </span>
  );

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label="Change assignment" />;
  }
  if (props.capabilitiesOf && props.capabilitiesOf(row.id)?.canLink === false) {
    return (
      <DisabledAction label="Change assignment" reason={toReason(REASONS.cannotLink)}>
        {face}
      </DisabledAction>
    );
  }
  if (!props.onAssign) {
    return (
      <DisabledAction label="Change assignment" reason={NOT_WIRED_REASON}>
        {face}
      </DisabledAction>
    );
  }

  /**
   * An EMPTY roster is not an empty space, and it must not read as one. The
   * host injects this list; nothing was injected means nothing was loaded, and
   * a menu drawn over it would say "there is nobody to assign" on a node full
   * of members.
   */
  // You cannot assign work to a process. `ActorSummary.kind` now honestly
  // carries run-shaped summaries (a session whose persona is unknown); those
  // may appear in actor payloads but are never OFFERABLE. The gate is the
  // registry's own `actorKinds` declaration — no kind literal here (§15.2) —
  // and it runs BEFORE the emptiness check, so a roster of only runs reads as
  // "not loaded", never as a menu of processes.
  const roster = (props.assignableActors ?? []).filter((actor) =>
    control.actorKinds.includes(actor.kind),
  );
  if (roster.length === 0) {
    return (
      <DisabledAction
        label="Change assignment"
        reason={{
          cause: 'The list of people and teammates for this space has not loaded.',
          remedy: 'It arrives with the space; if it does not, the node did not answer the members read.',
        }}
      >
        {face}
      </DisabledAction>
    );
  }

  // G6: a member who left keeps their edges (display-only), but the space
  // roster lists ACTIVE members only — so an assignee or channel member who
  // left would be ON in the face and absent from the menu, with no way to
  // take the edge off. They are offered after the roster, as "(left)" — and
  // for REMOVAL ONLY: an ended actor who is not already on the edge is never
  // offered (the edge is display-only, and the node may not refuse the add),
  // and the click below never sends an add for one.
  const rosterIds = new Set(roster.map((actor) => actor.id));
  const offered = [
    ...roster.filter((actor) => !actor.memberStatus || assignedIds.has(actor.id)),
    ...assigned.filter((actor) => actor.memberStatus && !rosterIds.has(actor.id)),
  ];

  return (
    <span className="lp__assignwrap" ref={boxRef}>
      <button
        type="button"
        className="lp__assignbtn"
        data-testid="row-assign-trigger"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Change assignment for ${row.title}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        {face}
      </button>
      {open && anchor ? createPortal(
        <span
          ref={menuRef}
          className="lp__assignmenu"
          style={anchor.style}
          role="group"
          aria-label={`Assign ${row.title}`}
        >
          {offered.map((actor) => {
            const on = assignedIds.has(actor.id);
            return (
              <button
                key={actor.id}
                type="button"
                className={on ? 'lp__assignopt lp__assignopt--on' : 'lp__assignopt'}
                data-testid="row-assign-option"
                data-actor={actor.id}
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!on && actor.memberStatus) return;
                  props.onAssign?.(row.id, actor.id, control.edgeType, !on);
                }}
              >
                <Avatar
                  actorId={actor.id}
                  provenance={actor.isAgent ? 'agent' : 'human'}
                  label={actor.displayName}
                  size={15}
                  src={actor.avatar ?? null}
                />
                <span className="lp__assignopt-name">{actorName(actor)}</span>
                <span className="lp__assignopt-mark" aria-hidden>
                  {on ? '✓' : ''}
                </span>
              </button>
            );
          })}
        </span>,
        anchor.host,
      ) : null}
    </span>
  );
}

/**
 * The curated-set picker — "Collections" on every list row (migration 100).
 *
 * THE SAME MECHANIC AS ASSIGNMENT, MIRRORED: one edge per menu row, toggled
 * individually, current state marked ✓. The differences are exactly the ones
 * the registry field's docblock names — the edge runs FROM the set TO this
 * row, so the current marks come from the row's INCOMING `connectionsOf`
 * projection rather than a state field, and the write goes through the
 * addItem/removeItem pair rather than the generic edge verbs.
 *
 * THE MENU IS A BOUNDED RECENCY PAGE, stated as such: `search.query` is
 * reserved, so the host hydrates one `collections.query` page of the set kind
 * and this menu offers that page — never "everything".
 *
 * NO ROW-CAPABILITY GATE beyond the loading state, deliberately: adding a row
 * to a set edits the SET (the `contains` edge hangs off the collection), so
 * the row's own `canEdit`/`canLink` answers the wrong question. The node
 * authorizes the write, and a refusal surfaces through the host's notice —
 * attempted-and-refused, the same posture as the board (§8.5).
 *
 * TWO ANATOMIES, ONE CONTROL (user ruling 2026-08-13: "every entity tile
 * should have option to add it to a collection"). `face` is the expanded
 * strip's labelled badge, exactly as before; `icon` is the COLLAPSED tile's
 * hover-cluster button — same menu, same gates, same refusal words, because a
 * second copy of a membership control is exactly the duplication D67 removed.
 * EXPORTED so the tile anatomies can mount the icon form directly.
 */
export function RowMembershipControl({
  row,
  props,
  control,
  variant = 'face',
}: {
  row: ControlSubject;
  props: ControlHost;
  control: MembershipListControl;
  /** `icon` for the collapsed tile's action cluster. */
  variant?: 'face' | 'icon';
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open, boxRef, menuRef, close);

  // The sets currently containing this row: its incoming edges of the
  // declared type, sources collected. Live — the projection advances with
  // edge events and detail refetches, so a just-added ✓ appears without a
  // second click.
  const connections = props.connectionsOf?.(row.id);
  const containing = new Map<string, string>();
  for (const group of connections?.incoming ?? []) {
    if (group.type !== control.edgeType) continue;
    for (const edge of group.edges) containing.set(edge.source.id, edge.source.title);
  }
  const names = [...containing.values()];

  const icon = variant === 'icon';
  const label = `Change ${control.label.toLowerCase()} for ${row.title}`;
  /* The icon form wears the set kind's own glyph — the same mark the lens
     trigger and the collection rows carry, so the affordance reads as "this
     row, into one of those". */
  const glyph = <KindIcon kind={control.setKind} />;
  const face = icon ? (
    <span aria-hidden>{glyph}</span>
  ) : (
    <span className="pn-badge pn-badge--membership" data-testid="row-membership-face">
      <span className="lp__chiplabel">
        {names.length === 0
          ? control.emptyLabel
          : names.length === 1
            ? names[0]
            : `${names[0]} +${names.length - 1}`}
      </span>
    </span>
  );

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return icon
      ? <CheckingPermission label={label} glyph={glyph} />
      : <CheckingPermission label={`Change ${control.label.toLowerCase()}`} />;
  }
  if (!props.onMembership || !props.connectionsOf) {
    return icon ? (
      <DisabledIconControl label={label} glyph={glyph} reason={NOT_WIRED_REASON} />
    ) : (
      <DisabledAction label={`Change ${control.label.toLowerCase()}`} reason={NOT_WIRED_REASON}>
        {face}
      </DisabledAction>
    );
  }

  /**
   * A set can never offer ITSELF as its own container — the node refuses the
   * self-edge, so offering it would be a menu row that can only fail.
   */
  const sets = (props.membershipSets ?? []).filter((candidate) => candidate.id !== row.id);
  if (sets.length === 0) {
    const reason = {
      cause: `No ${control.label.toLowerCase()} are loaded for this space.`,
      remedy: 'Create one from its own list first; the menu offers the most recent page once any exist.',
    };
    return icon ? (
      <DisabledIconControl label={label} glyph={glyph} reason={reason} />
    ) : (
      <DisabledAction label={`Change ${control.label.toLowerCase()}`} reason={reason}>
        {face}
      </DisabledAction>
    );
  }

  return (
    <span className="lp__assignwrap" ref={boxRef}>
      <button
        type="button"
        className={icon ? 'lp__rowaction' : 'lp__assignbtn'}
        data-testid="row-membership-trigger"
        title={icon ? label : undefined}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        {face}
      </button>
      {open && anchor ? createPortal(
        <span
          ref={menuRef}
          className="lp__assignmenu"
          style={anchor.style}
          role="group"
          aria-label={`${control.label} for ${row.title}`}
        >
          {sets.map((set) => {
            const on = containing.has(set.id);
            return (
              <button
                key={set.id}
                type="button"
                className={on ? 'lp__assignopt lp__assignopt--on' : 'lp__assignopt'}
                data-testid="row-membership-option"
                data-set={set.id}
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onMembership?.(row.id, set.id, !on);
                }}
              >
                <KindIcon kind={set.kind} />
                <span className="lp__assignopt-name">{set.title}</span>
                <span className="lp__assignopt-mark" aria-hidden>
                  {on ? '✓' : ''}
                </span>
              </button>
            );
          })}
        </span>,
        anchor.host,
      ) : null}
    </span>
  );
}

/* A real bin, not '▢'. Same reason the chevrons became SVG in
   `MaestroTaskTile`: a typographic glyph sits on its own font's baseline and
   lands at a different optical height from the chips beside it. */
export function BinIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden focusable="false" width="14" height="14">
      <path
        d="M3 4.5h10M6.5 4.5V3.2h3v1.3M4.4 4.5l.6 8.1h6l.6-8.1M6.7 6.8v3.6M9.3 6.8v3.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RestoreIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden focusable="false" width="14" height="14">
      <path
        d="M3.4 8a4.6 4.6 0 1 0 1.5-3.4M3 3v2.6h2.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The state dropdown, or the honest reason there is not one.
 *
 * THREE DISTINCT REFUSALS, kept apart because collapsing them is how a UI
 * starts lying about which thing is missing:
 *
 *   `readOnlyReason`   — it HAS a state, but the node observes it (sessions).
 *   capabilities absent — not refused, still LOADING (the CheckingPermission
 *                        vocabulary, never the disabled one).
 *   no `onSetState`    — the host did not wire the write; disabled-with-reason
 *                        rather than a select that silently drops the change.
 *
 * THERE WERE FOUR. The fourth was "this KIND has no state to set", drawn as a
 * dead `no state` badge for 14 of 19 kinds — removed by USER RULING 2026-08-18
 * (see the strip's own note). `control` is REQUIRED now rather than optional,
 * so that refusal cannot come back by a caller passing `undefined`: the two
 * call sites both hold a control already (the strip guards on it, and the
 * tile's dot is gated on `list.stateControl && !treatment`). The other three
 * survive because each is a thing a user tried to do.
 *
 * TWO ANATOMIES, ONE CONTROL — the same pairing `RowMembershipControl` makes,
 * for the same reason (user ruling 2026-08-16: "there is a status button on
 * the task tile... clicking on that should move it to done"). `select` is the
 * expanded strip's dropdown, unchanged; `dot` is the COLLAPSED tile's status
 * mark, which until now was an inert `<span>` that looked pressable and was
 * not. Same options, same gates, same refusal words — a second copy is exactly
 * the duplication D67 removed once already.
 *
 * THE MENU OFFERS THE WHOLE VOCABULARY, not a `done` toggle. `set_work_state`
 * accepts any value from any other, so a control that only ever wrote `done`
 * would misname itself on six of seven values and have no way back; and `done`
 * in particular routes through `complete`, which carries the acceptance gate —
 * a refusal needs somewhere to be SAID, which a bare dot has not got. The
 * unconditional one-click Complete already exists as a row action beside it.
 */
export function RowStateControl({
  row,
  props,
  control,
  pill,
  variant = 'select',
  glyph,
  inlineEditors = false,
  optionRefusal,
}: {
  row: ControlSubject;
  props: ControlHost;
  /** Show the value and open the picker on click — see `ChipMenu`. */
  inlineEditors?: boolean;
  /**
   * A HOST-KNOWN PRECONDITION on one option, drawn as W4's narrowing is:
   * disabled, with the reason in the option's own text. The detail panel uses
   * it for the acceptance gate — an option routed through `complete` while
   * criteria are still open (task 01a1163a, mockup r4: the Status field
   * "refuses Done and says why"). Usability only: the server's gate is the
   * real one, and a refusal it raises still surfaces as it always has.
   */
  optionRefusal?: (option: StateOption) => string | undefined;
  /** REQUIRED — see the note above; a kind with no state draws no control. */
  control: StateControl;
  /** The kind's existing value→word / value→tone map. The ONLY source for both. */
  pill: StatusPillSpec | undefined;
  /** `dot` for the collapsed tile's status mark. */
  variant?: 'select' | 'dot';
  /**
   * The tile's own status mark, passed in rather than drawn here: the tile
   * resolves which mark to draw against liveness precedence, and a refusal
   * must carry the SAME mark as the live control or the row changes shape at
   * the moment it refuses.
   */
  glyph?: ReactNode;
}) {
  const selectId = useId();
  const dot = variant === 'dot';
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open, boxRef, menuRef, close);
  const wordFor = (value: string): string =>
    pill?.labels?.[value] ?? value.replace(/_/g, ' ');
  const toneFor = (value: string): PillTone => pill?.tones?.[value] ?? 'idle';
  const label = `Change state for ${row.title}`;
  /* The refusal FORM follows the anatomy, not the reason: prose under a strip
     control, which has room for it; a tooltip on a 16px mark, which has not.
     Both are DisabledWithReason — the split is the one that primitive names. */
  const refuse = (reason: UnavailableReason, face: ReactNode) =>
    dot ? (
      <DisabledIconControl label={label} glyph={glyph} reason={reason} />
    ) : (
      <DisabledAction label="Change state" reason={reason}>
        {face}
      </DisabledAction>
    );

  // Structural read of the state envelope: the registry names the FIELD, so no
  // kind is named here and a new stateful kind needs no edit to this file.
  const state = row.state as unknown as Record<string, unknown>;
  const raw = state[control.source];
  const current = typeof raw === 'string' ? raw : '';
  const currentPill = (
    <span className={`lp__statesel kit-pill--${toneFor(current)}`}>
      {current === '' ? 'unknown' : wordFor(current)}
    </span>
  );

  /**
   * W4 — the workflow NARROWING, usability only (the trigger of 132 is the
   * gate). `vocabulary` is null when nothing narrows this row — no `type`
   * value, no rule for it, or no workflows at all — which is today exactly.
   * A forbidden option renders DISABLED-WITH-REASON, never hidden: the
   * registry's own ruling is that when a workflow lands "it narrows THIS
   * list; the control does not change shape".
   */
  const vocabulary = workflowVocabularyOf(props.taskWorkflows, row.state);
  const typeValue = workflowTypeOf(row.state);
  const barred = (id: string): boolean =>
    vocabulary !== null && id !== current && !vocabulary.includes(id);
  /** Why `option` cannot be chosen, or null — the workflow first, then the host. */
  const refusalOf = (option: StateOption): string | null =>
    option.id === current
      ? null
      : barred(option.id)
        ? `not in type ${typeValue}`
        : optionRefusal?.(option) ?? null;
  /**
   * OFF-WORKFLOW is a DERIVED fact (owner ruling): the CURRENT status sits
   * outside the type's vocabulary — reachable by re-typing — and is flagged,
   * never stored, never rewritten, never refused. The refusal FORM follows
   * the anatomy exactly as `refuse` above: a caption under the strip's
   * select, title text on the 16px tile mark.
   */
  const offType = offWorkflowType(props.taskWorkflows, row.state, current);
  const offWords = offType === null ? null : `off workflow — ${workflowRefusalText(offType, current)}`;

  if (control.readOnlyReason) {
    return refuse(toReason(control.readOnlyReason), currentPill);
  }

  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return dot ? (
      <CheckingPermission label={label} glyph={glyph} />
    ) : (
      <CheckingPermission label="Change state" />
    );
  }

  const availability = resolveAction(control.command).availability({
    ...props.ctx,
    entityId: row.id,
    kind: row.kind,
    capabilities: props.capabilitiesOf?.(row.id) ?? null,
    liveness: props.livenessOf?.(row.id),
  });

  if (availability.kind === 'disabled') {
    return refuse(toReason(availability.reason), currentPill);
  }

  if (!props.onSetState) {
    return refuse(NOT_WIRED_REASON, currentPill);
  }

  if (dot) {
    const word = current === '' ? 'unknown' : wordFor(current);
    return (
      <span className="lp__assignwrap" ref={boxRef}>
        <button
          type="button"
          className="lp__statedot"
          data-testid="row-state-trigger"
          /* The trigger carries the CURRENT value in its name and its tooltip,
             so a value the registry does not list — which the menu has no row
             for — is still stated rather than silently unrepresented. The
             off-workflow fact rides the same tooltip: a 16px mark has no room
             for a caption, so the tile's refusal form is title text. */
          title={offWords === null ? `${word} — change state` : `${word} — change state · ${offWords}`}
          aria-expanded={open}
          aria-haspopup="true"
          aria-label={offWords === null ? `${label}, currently ${word}` : `${label}, currently ${word}, ${offWords}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
        >
          {glyph}
        </button>
        {open && anchor
          ? createPortal(
              <span
                ref={menuRef}
                className="lp__assignmenu"
                style={anchor.style}
                /* Radio, not the membership menu's toggles: these values are
                   mutually exclusive, and exactly one is always true. */
                role="radiogroup"
                aria-label={`State for ${row.title}`}
              >
                {control.options.map((o) => {
                  const on = o.id === current;
                  const why = refusalOf(o);
                  const off = why !== null;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      className={on ? 'lp__assignopt lp__assignopt--on' : 'lp__assignopt'}
                      data-testid="row-state-option"
                      data-state={o.id}
                      aria-checked={on}
                      /* W4 — disabled-with-reason, never hidden: aria-disabled
                         (not `disabled`) so a keyboard user can still reach
                         the row, exactly as the honesty kit's refusals do. The
                         menu stays open on the dead click so the reason can be
                         read.

                         THE REASON IS VISIBLE NOW, not a `title`. It used to
                         rely on a hover tooltip, which a finger cannot produce
                         — so on touch this row was greyed out and mute. It is
                         written into the row itself rather than disclosed,
                         because it is one short uniform sentence and this row
                         lives inside a popover: a disclosure nested in a menu
                         is a second layer to dismiss for a fact that fits on
                         the line. Matches the `<select>` spelling below. */
                      aria-disabled={off ? 'true' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (off) return;
                        setOpen(false);
                        if (on) return;
                        // The option's own `via` wins, exactly as in the
                        // select: `done` must reach the completion verb.
                        props.onSetState?.(row.id, o.id, o.via ?? control.command);
                      }}
                    >
                      {/* WORDS ONLY, exactly as the select's options are. A
                          dot per row would have to invent a tone AND a fill
                          for a value no record holds — `renderBadge` derives
                          both from a row, and there is no row to derive them
                          from until the value is chosen. The mark stays where
                          it is a fact: on the trigger. */}
                      <span className="lp__assignopt-name">
                        {off ? `${wordFor(o.id)} — ${why}` : wordFor(o.id)}
                      </span>
                      <span className="lp__assignopt-mark" aria-hidden>
                        {on ? '✓' : ''}
                      </span>
                    </button>
                  );
                })}
              </span>,
              anchor.host,
            )
          : null}
      </span>
    );
  }

  /* CLICK-TO-EDIT, where the host asked for it. Same options, same `via`
     routing, same W4 narrowing carried into the item labels — only the widget
     changes. The refusal arms above are untouched and still render first. */
  if (inlineEditors) {
    return (
      <>
        <ChipMenu
          testId="row-state-select"
          tone={toneFor(current)}
          ariaLabel={`Change state for ${row.title}`}
          current={wordFor(current)}
          options={control.options.map((o) => ({
            id: o.id,
            label: wordFor(o.id),
            disabled: refusalOf(o) !== null,
            reason: refusalOf(o) ?? undefined,
          }))}
          onPick={(next) => {
            if (next === current) return;
            const chosen = control.options.find((o) => o.id === next);
            props.onSetState?.(row.id, next, chosen?.via ?? control.command);
          }}
        />
        {offWords !== null ? (
          <span className="hon-caption" role="note" data-testid="row-state-offworkflow">
            {offWords}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <>
    {/* The wrapper exists ONLY to own the caret: see `.lp__statewrap::after`.
        The select cannot draw its own, because the pill tone class it carries
        sets the `background` shorthand and would reset any background-image. */}
    <span className="lp__statewrap">
    <select
      id={selectId}
      className={`lp__statesel lp__statesel--live kit-pill--${toneFor(current)}`}
      aria-label={`Change state for ${row.title}`}
      data-testid="row-state-select"
      value={current}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const next = e.target.value;
        if (next === current) return;
        const chosen = control.options.find((o) => o.id === next);
        // The option's own `via` wins: `done` must reach the completion verb,
        // which carries the acceptance-criteria gate the work verb refuses.
        props.onSetState?.(row.id, next, chosen?.via ?? control.command);
      }}
    >
      {/* A value the registry does not list still shows, rather than the select
          silently snapping to its first option and MISREPORTING the record. */}
      {!control.options.some((o) => o.id === current) && current !== '' ? (
        <option value={current}>{wordFor(current)}</option>
      ) : null}
      {/* W4 — an option outside the row's type vocabulary is DISABLED with its
          reason attached, never hidden: "the control does not change shape"
          (the registry's own ruling), and the database trigger is the real gate
          behind this usability narrowing.

          THE REASON IS IN THE OPTION'S OWN LABEL, and it used to be in `title`.
          `title` on an `<option>` is rendered by NO browser — not as a tooltip
          on desktop, and certainly not in the native picker a phone opens. So
          this was not a touch defect that happened to also be ugly: the reason
          was unreachable on every platform, by every input, since it was
          written. A greyed-out row the user cannot interrogate is exactly the
          silent refusal L6 exists to forbid.

          Option TEXT is the one thing every select renders, native picker
          included, so the reason travels there. It is short and uniform by
          construction — `workflowRefusalText` is "type X does not allow Y" and Y
          is already this option's label — so the suffix says only the part the
          label does not: which type is refusing. */}
      {control.options.map((o) => (
        <option key={o.id} value={o.id} disabled={refusalOf(o) !== null}>
          {refusalOf(o) !== null ? `${wordFor(o.id)} — ${refusalOf(o)}` : wordFor(o.id)}
        </option>
      ))}
    </select>
    </span>
    {/* W4 — the derived off-workflow mark: caption voice, honesty kit. */}
    {offWords !== null ? (
      <span className="hon-caption" role="note" data-testid="row-state-offworkflow">
        {offWords}
      </span>
    ) : null}
    </>
  );
}


/**
 * THE SESSION'S SHARING, as a picker (187, 202) — the row's equivalent of
 * `tm8 session share --share none|space --drive owner|space`.
 *
 * TWO DIALS, ONE WRITE PER CLICK. Each radio sends only its own key, so
 * choosing who may type never resets who may watch; the RPC coalesces the
 * absent one, and this control never sends it.
 *
 * GATED EXACTLY AS `RowAction` gates the verb it replaced — not wired →
 * checking → the def's own availability — so the slot's refusal vocabulary
 * did not change when it grew a popover.
 *
 * THE TEAMMATE CASE IS SAID, NOT HIDDEN. A session a teammate launched has no
 * human owner. Until someone sets its sharing, every member who may act as
 * that teammate reaches it as its owner, whatever the dials say; the first
 * write ends that, and from then on the dials bind everyone — the person who
 * launched it included. The note is the popover's last line either way.
 */
const SHARE_WATCH: readonly { value: 'none' | 'space'; word: string }[] = [
  { value: 'none', word: 'Only its owner' },
  { value: 'space', word: 'Everyone in the space' },
];
const SHARE_TYPE: readonly { value: 'owner' | 'space'; word: string }[] = [
  { value: 'owner', word: 'Only its owner' },
  { value: 'space', word: 'Everyone who can watch' },
];

function sharingWords(watch: string, type: 'owner' | 'space'): string {
  const w = SHARE_WATCH.find((o) => o.value === watch)?.word ?? 'Named members';
  const t = SHARE_TYPE.find((o) => o.value === type)?.word ?? type;
  return `watch: ${w.toLowerCase()} · type: ${t.toLowerCase()}`;
}

export function RowSharingControl({
  ref_,
  row,
  props,
}: {
  ref_: ActionRef;
  row: ControlSubject;
  props: ControlHost;
}) {
  const def = resolveAction(ref_);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, [boxRef, menuRef], close);
  const anchor = useMenuAnchor(open, boxRef, menuRef, close);
  const headId = useId();

  const refuse = (reason: UnavailableReason) => (
    <DisabledIconControl label={def.label} glyph={actionGlyph(def)} reason={reason} />
  );
  if (!props.onShareSession) return refuse(NOT_WIRED_REASON);
  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label={def.label} glyph={actionGlyph(def)} />;
  }
  const availability = def.availability({
    ...props.ctx,
    entityId: row.id,
    kind: row.kind,
    capabilities: props.capabilitiesOf?.(row.id) ?? null,
    liveness: props.livenessOf?.(row.id),
    ...(row.category ? { category: row.category } : {}),
  });
  if (availability.kind === 'disabled') return refuse(toReason(availability.reason));

  const sharing = sessionSharingOf(row.state, row.createdBy);
  const watch = sharing?.watch ?? '';
  const type = sharing?.type ?? 'owner';
  const words = sharing ? sharingWords(watch, type) : 'sharing not reported';
  const send = (patch: SessionSharingPatch) => props.onShareSession?.(row.id, patch);

  const dial = <V extends string>(
    name: 'watch' | 'type',
    legend: string,
    options: readonly { value: V; word: string }[],
    current: string,
    key: keyof SessionSharingPatch,
  ) => (
    <span className="lp__sharedial" role="radiogroup" aria-label={legend} data-testid={`row-sharing-${name}`}>
      <span className="lp__sharelegend" aria-hidden>
        {legend}
      </span>
      {options.map((o) => {
        const on = o.value === current;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? 'lp__assignopt lp__assignopt--on' : 'lp__assignopt'}
            data-value={o.value}
            onClick={(e) => {
              e.stopPropagation();
              if (!on) send({ [key]: o.value } as SessionSharingPatch);
            }}
          >
            <span className="lp__assignopt-name">{o.word}</span>
            <span className="lp__assignopt-mark" aria-hidden>
              {on ? '✓' : ''}
            </span>
          </button>
        );
      })}
    </span>
  );

  const teammateNote =
    sharing?.launchedByTeammate !== true
      ? null
      : sharing.setAt === null
        ? 'A teammate launched this session, so it has no owner to hold it: every member can watch and type until someone sets its sharing here. Once set, it applies to everyone — you included.'
        : sharing.setAt === undefined
          ? null
          : 'A teammate launched this session, so these settings apply to every member — including whoever launched it.';

  return (
    /* `data-action` on the WRAPPER: it is the cluster's direct child, which is
       what the cluster's order is read off, and it names the slot once. */
    <span className="lp__assignwrap" ref={boxRef} data-action={ref_}>
      <button
        type="button"
        className="lp__rowaction"
        data-testid="row-sharing-trigger"
        title={`Sharing — ${words}`}
        aria-label={`Sharing for ${row.title}, ${words}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span aria-hidden>{actionGlyph(def)}</span>
      </button>
      {open && anchor
        ? createPortal(
            <span
              ref={menuRef}
              className="lp__assignmenu lp__sharemenu"
              style={anchor.style}
              role="group"
              aria-labelledby={headId}
              data-testid="row-sharing-menu"
            >
              <span className="lp__sharehead" id={headId}>
                Sharing for {row.title}
              </span>
              {dial('watch', 'Who can watch', SHARE_WATCH, watch, 'shareMode')}
              {watch === 'explicit' ? (
                <span className="lp__sharenote" role="note" data-testid="row-sharing-explicit">
                  Shared with named members, which is set from the CLI. Choosing an option here switches it to that option instead.
                </span>
              ) : null}
              {dial('type', 'Who can type', SHARE_TYPE, type, 'driveMode')}
              {watch === 'none' && type === 'space' ? (
                <span className="lp__sharenote" role="note">
                  Nobody else can watch, so nobody else can type either.
                </span>
              ) : null}
              {teammateNote ? (
                <span className="lp__sharenote" role="note" data-testid="row-sharing-teammate">
                  {teammateNote}
                </span>
              ) : null}
            </span>,
            anchor.host,
          )
        : null}
    </span>
  );
}

/**
 * Row quick-actions are the SAME ActionRefs as the panel primaries, ⌘Enter and
 * the palette rows (§2.5) — one verb, one availability rule, one reason
 * string, four surfaces. Capabilities come from server truth; ABSENT means
 * unknown, and unknown means not permitted rather than optimistically enabled.
 */
export function RowAction({
  ref_,
  row,
  props,
  openFlow,
  onFlow,
  onRun,
  onOpenLaunch,
  variant = 'icon',
  glyph,
}: {
  ref_: ActionRef;
  row: ControlSubject;
  props: ControlHost;
  openFlow?: ActionRef | null;
  onFlow?: (ref: ActionRef | null) => void;
  /**
   * The handler for THIS verb, when the host wired one separately from the
   * general `onAction`. Keeps one gating path (capabilities → checking →
   * disabled → enabled) for every row verb rather than a second copy beside it.
   */
  onRun?: (ref: ActionRef, entityId: string) => void;
  /**
   * Opens the FULL launch sheet for a `flow: 'launch'` verb. Since the flow
   * became the composer POPUP (2026-09-07) this is the fallback, not the
   * outranking path: Run opens the popup wherever a flow host exists, and the
   * sheet is reached through the popup's `full options ▸` — or directly, on a
   * host that mounts no flow, so Run never silently does nothing.
   */
  onOpenLaunch?: (entityId: string) => void;
  /**
   * `wide` carries the LABEL beside the glyph. The hover-revealed row cluster
   * is a fixed-width icon strip; inside an expanded detail strip there is room
   * for the word, and an archive control is not one to leave as a bare glyph.
   */
  variant?: 'icon' | 'wide';
  /**
   * A PRESENTATIONAL override for the action def's own `icon`, and nothing
   * more: same verb, same availability rule, same reason string, same handler.
   * It exists because the def's glyph is a text character sized for the 22px
   * hover cluster, and the archive control in a chip row needs a drawn bin at
   * the chips' optical height. The word still comes from `def.label`, so the
   * accessible name cannot drift from the action it dispatches.
   */
  glyph?: ReactNode;
}) {
  const def = resolveAction(ref_);
  const wide = variant === 'wide';
  const mark = glyph ?? actionGlyph(def);
  const ctx: ActionContext = {
    ...props.ctx,
    entityId: row.id,
    kind: row.kind,
    capabilities: props.capabilitiesOf?.(row.id) ?? null,
    liveness: props.livenessOf?.(row.id),
    /* The row's OWN tab, so a verb can refuse itself on a finished row without
       a second seam question. See `ControlSubject.category`. */
    ...(row.category ? { category: row.category } : {}),
    /* Spec D1: a session's process control asks its own status, not the
       category (which now follows the outcome). */
    ...(isSessionState(row.state) ? { sessionState: row.state } : {}),
  };

  /**
   * D44 — a flow verb opens its config instead of dispatching, so it is NOT
   * enabled-inert without `onAction`: clicking genuinely does something, and
   * the config states for itself whether it can commit. Asking the resolved
   * def for `flow` keeps this free of both kind and action-id literals.
   *
   * THE FLOW OUTRANKS THE SHEET NOW (owner's ask 2026-09-07: "when we hit
   * button — we pop up this screen"). The flow IS the canvas composer as a
   * modal popup — the full per-launch configuration one click away, which is
   * what the earlier straight-to-the-sheet ruling was buying when the flow was
   * a two-step tile expand. The sheet stays reachable as the popup's
   * `full options ▸` escape, and remains the DIRECT target only for hosts
   * with no flow mount.
   */
  const opensFlow = def.flow === 'launch' && onFlow != null;
  const opensSheet = def.flow === 'launch' && !opensFlow && onOpenLaunch != null;

  /**
   * A `wide` control refuses in the WIDE vocabulary too.
   *
   * The icon refusal is a bare glyph with a hover tooltip, which is right for
   * a 22px cluster button and wrong here: verified in Chrome, the disabled
   * Archive rendered as an unlabelled square directly beneath a STATE row that
   * printed its reason as visible text. Same strip, same refusal, two
   * different honesty vocabularies — and the quieter one was the destructive
   * verb. `DisabledAction` carries the word and the reason, matching the row
   * above it.
   */
  const refuse = (reason: UnavailableReason) =>
    wide ? (
      <DisabledAction label={def.label} reason={reason}>
        <span className="lp__rowaction lp__rowaction--wide lp__rowaction--off">
          <span aria-hidden>{mark}</span>
          <span className="lp__rowaction-label">{def.label}</span>
        </span>
      </DisabledAction>
    ) : (
      <DisabledIconControl label={def.label} glyph={mark} reason={reason} />
    );

  const run = onRun ?? props.onAction;
  if (!run && !opensFlow && !opensSheet) {
    return refuse(NOT_WIRED_REASON);
  }

  /**
   * Not-yet-loaded is not not-permitted. A capability SOURCE that has not
   * answered for this row yet renders in the loading vocabulary; only a
   * source that answered "no" renders the refusal. Without this split both
   * land on the same disabled button and a transient state reads as a
   * permanent one.
   */
  if (props.capabilitiesOf && props.capabilitiesOf(row.id) === undefined) {
    return <CheckingPermission label={def.label} glyph={mark} />;
  }

  const availability = def.availability(ctx);

  if (availability.kind === 'disabled') {
    return refuse(toReason(availability.reason));
  }
  const expanded = openFlow === ref_;
  return (
    <button
      type="button"
      className={[
        'lp__rowaction',
        wide ? 'lp__rowaction--wide' : '',
        expanded ? 'lp__rowaction--on' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      title={def.label}
      aria-label={def.label}
      /* The verb, on the element. CSS needs it (a destructive verb in the
         cluster must read as destructive without every anatomy hand-rolling a
         button), and a test asserting cluster ORDER needs something stabler
         than the label text. */
      data-action={ref_}
      aria-expanded={opensFlow ? expanded : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (opensSheet) {
          onOpenLaunch?.(row.id);
          return;
        }
        if (opensFlow) {
          onFlow?.(expanded ? null : ref_);
          return;
        }
        run?.(ref_, row.id);
      }}
    >
      <span aria-hidden>{mark}</span>
      {wide ? <span className="lp__rowaction-label">{def.label}</span> : null}
    </button>
  );
}
