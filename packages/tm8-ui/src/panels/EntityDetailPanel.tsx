import { McpEquipment } from '../mcp/McpEquipment';
import { PendingFormsBanner } from '../forms/PendingFormsBanner';
import { AttentionBlock } from '../attention/AttentionBlock';
import { EntityAttentionControl } from '../attention/EntityAttentionControl';
import { SkillBody } from '../skills/SkillBody';
import { SkillEquipment } from '../skills/SkillEquipment';
import type { SkillPort } from '../skills/port';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type {
  CommandResult,
  Connections,
  EntityDetail,
  HandoffView,
  MessageView,
  PullRequestState,
  TrackingPrMergeResult,
  WorkSessionInteractionProfileProjection,
} from '@tm8/contract';
import type { SessionLiveness } from '../data/seam';
import { useMobileSurface } from '../mobile';
import type { ContentSurface } from '../routes';
import type { ActionContext, ActionRef, ContentBlockRef, KindConfig, StateOption } from '../domain';
import { getKind, headerAuthorable, isConversationEdge, newLaunchMutationId, resolveAction, sessionSharingOf, SHARING_CONTROL, sharingControlFor } from '../domain';
/* The Run/Coordinate flow opens the canvas composer as a modal tile now —
   design import 2026-09-07. */
import { LaunchComposerPopup } from '../new-session';
import type { LaunchSources } from './EntityListPanel';
import {
  AuthoringHost,
  SaveControls,
  useTaskSave,
  type AuthoringCommands,
  type HeaderCommands,
  type TaskSaveHandle,
} from '../authoring';
import {
  ActionBar,
  PanelFooter,
  PanelHeader,
  PanelIdentityItems,
  PanelOverflow,
  PanelWindowControls,
  TabStrip,
  panelActionContext,
  type PanelHost,
  type PanelTab,
} from './detail/chrome';
/*
 * THE CHIP BAND'S PHONE GEOMETRY — a separate stylesheet, imported by the
 * component that renders `.pn-controls`, for the coordination reason
 * `panel-bar-phone.css` states at length: `panels.css` is shared and has lane
 * work in flight in it, and one file per change is how this program avoids a
 * shared-file merge conflict. Every rule inside is scoped
 * `.cv2-root[data-shell='mobile']`.
 */
import './detail/panel-controls-phone.css';
import {
  ErrorBody,
  LoadingBody,
  PermissionLostPanel,
  StalePinBanner,
  TombstoneBody,
} from './detail/PanelStates';
import { useDetailFreshness } from './detail/freshness';
import { ConnectionsTab } from './detail/tabs';
import { CatchBoundary } from './detail/CatchBoundary';
import { HeaderSection } from './detail/HeaderSection';
import { LiveScreenButton, liveCommandOf } from './detail/LiveScreenButton';
import {
  BinIcon, EntityControlStrip, RestoreIcon, RowAction, RowSharingControl, stripHasLiveControl,
  type ControlHost, type ControlSubject,
} from './controls/EntityControls';
import { GenericBody, type ArtifactPreviewCommands } from './bodies/GenericBody';
import { TerminalBody } from './bodies/TerminalBody';
import { Markdown } from '../kit/Markdown';
import { part } from '../kit/part';
import { SubtreeBody, type SubtreeBodyProps } from './bodies/SubtreeBody';

import { RailRelations, relationLinks } from './bodies/RailRelations';
import { ReaderSurface } from './bodies/ReaderSurface';
import type { DocCommands } from '../doc-edit';
import { clearLiveTitle, freshDocTitle, isFreshArrival, noteFreshArrived, noteFreshDocEmpty, setLiveTitle } from '../doc-edit';
import { HubBody } from './bodies/HubBody';
import { entityPatchInput } from '../authoring/commands';
import { ProfileBody, type MemoryAuthoring } from './bodies/ProfileBody';
import type { MembershipAuthoring } from './bodies/MembershipBlock';
import type { MemoryMarkKind } from '../domain/memory';
import { GovernedWithRecord } from './bodies/GovernedWithRecord';
import type { ProjectRecordPort } from '../projects/project-record';
import { MachineBody } from './bodies/MachineBody';
import type { ManagedPort } from '../managed/port';
import { RestrictedBody } from './bodies/RestrictedBody';
import { useSessionShowsTerminal, WorkSessionContent } from './bodies/WorkSessionContent';
import { bootingSessionOf } from '../launch-handoff';
import { AttachmentStrip } from '../files/AttachmentStrip';
import { attachedFiles } from '../files/model';
import type { AttachmentsPort } from '../files/port';
import { AttachPalette } from '../files/AttachPalette';
import { paletteLinks, stripLinks } from '../files/palette';
import type { TriggerOption } from '../rich-input';
import type { MergeDoor } from '../agents-board';
import { LinkedPullRequestChips, pullRequestFactsOf, type LinkedPullRequestFacts } from '../pull-requests';
import { TransferControl } from '../transfer';
import { MergePullRequestFlow, type MergeInput } from './pull-requests/MergePullRequestFlow';
import { useSeenCommit } from './pull-requests/useSeenCommit';
import { useAlwaysDarkTheme } from '../theme/useAlwaysDarkTheme';

const ToolBody = part('This tool', () => import('../tools/ToolBody').then((m) => m.ToolBody));
/* The editor of a description is there a moment after its text. */
export const TaskDescription = part('The editor', () => import('./bodies/TaskDescription').then((m) => m.TaskDescription), ({ detail, fileHref, attachmentSlot }) => (
  <div className="sb-description sb-description--rich" data-stance="reading" aria-busy="true">
    <div className="sb-description__head"><h2 className="sb-description__label">Description</h2></div>
    <Markdown source={descriptionOf(detail)} {...(fileHref ? { fileHref } : {})} />
    {attachmentSlot ?? null}
  </div>
));
function descriptionOf(detail: EntityDetail): string {
  const { description } = detail.content as { description?: unknown };
  return typeof description === 'string' ? description : '';
}

/**
 * EntityDetailPanel — one of the two universal primitives (L3).
 *
 * ONE COMPONENT RENDERS EVERY KIND. The anatomy is fixed (header → action bar
 * → tabs → footer); the ONLY per-kind region is the Content body, and which
 * body that is comes from `registry(kind).panel.archetype` — registry DATA.
 * There is no `kind ===` anywhere in this file, and there cannot be: §15.2
 * fails the build on one.
 *
 * THREE TABS ALWAYS — Content · Connections · Discussion, fixed order, every
 * kind, no exceptions (user ruling 2026-08-19; see `PANEL_TABS` for why
 * Connections leads and why Activity was removed). It costs almost nothing
 * because two of the three are kind-agnostic by construction (detail/tabs.tsx).
 *
 * THE SAME INSTANCE SERVES EVERY HOST. `host` ('stack' | 'pinned' | 'peek' |
 * 'z4') changes width and chrome only — never anatomy — so a panel is the
 * same recognisable object in the peek stack, a pinned column and full view.
 *
 * A1 SCOPE: the `terminal` archetype is fully built (it is the gate's session
 * panel); the other five archetypes render the GENERIC body over their
 * registry blocks. The archetype-specific bodies (subtree, reader, hub,
 * profile) are A2 fan-out — they slot in at the one switch below without
 * touching the chrome, which is the whole point of the anatomy being fixed.
 */

/**
 * When an archetype has no dedicated body yet, render its real scalar content
 * rather than a placeholder. An honest partial beats a "coming soon".
 */
const DEFAULT_BLOCKS: readonly ContentBlockRef[] = [{ block: 'fields' }];

/**
 * The narrowest panel that can seat a `composition: 'frame'` body's controls in
 * the panel bar without the tab labels paying for them — see `barHasRoom`.
 *
 * ADDED UP FROM MEASUREMENTS, not chosen: the three tabs want 233px and the end
 * cluster with the viewer's controls in it is 278px. `.pn-panelbar` adds no
 * padding of its own (measured: 280 + 278 = 558 = the panel's whole width), so
 * 511 — rounded to 520. Below it the block keeps its controls and spends a row
 * on them, the arrangement it had before the bar existed.
 *
 * IT IS AN UNZOOMED NUMBER, and that is the whole reason this comment is long.
 * `.cv2-root` carries a CSS zoom, so `getBoundingClientRect` comes back SCALED
 * while `offsetWidth`/`clientWidth`/`scrollWidth` do not — the same panel reads
 * 616 one way and 558 the other. Every part width above is an `offsetWidth`, and
 * `ResizeObserver`'s `contentRect` is in that same unzoomed system, which is why
 * `barHasRoom` observes rather than measuring a rect. A threshold compared
 * against a rect is wrong by the zoom factor, in the direction that silently
 * keeps the controls in a bar too narrow to hold them.
 */
const FRAME_CONTROLS_MIN_PANEL_PX = 520;

/**
 * Does this kind declare anything for the strip to draw?
 *
 * REGISTRY DATA, NOT A KIND LIST. A doc declares none of the three and gets no
 * strip; a task declares all three and gets all three; a kind that grows a
 * second `ValueControl` tomorrow gets it here with no edit to this file. The
 * archive verb alone is NOT enough to mount the strip — every kind has a
 * tombstone, so keying on that would put a bare Archive bar under every panel
 * in the app, which is a redesign and not this fix.
 *
 * AND NEITHER IS AN OBSERVED STATE — USER RULING 2026-08-06, on the session
 * panel: remove the bar above the terminal. A `stateControl` carrying
 * `readOnlyReason` is a state the node REPORTS, not one a user authors; drawn
 * in the strip it is a badge that looks like a control, sitting next to an
 * Archive the panel is not otherwise asking for. The session's status is
 * already in the header pill — and there it carries the LIVENESS verdict the
 * strip's copy never had (`StatusPillFor`), so the band was the less truthful
 * of the two renderings as well as the more expensive one.
 *
 * This is still registry data and still no archetype gate: a kind whose state
 * becomes authorable gets its band back by dropping `readOnlyReason`.
 */
function controlsFor(config: KindConfig): boolean {
  const list = config.list;
  return (
    (list.stateControl !== undefined && list.stateControl.readOnlyReason === undefined) ||
    (list.valueControls?.length ?? 0) > 0 ||
    list.assignControl !== undefined
  );
}

/**
 * Project an `EntityDetail` onto the subset the controls read.
 *
 * The two shapes already agree member for member — this exists so the port
 * stays a SUBSET rather than growing an `EntityDetail` dependency, and so the
 * compiler checks the projection instead of a cast hiding a renamed field.
 */
/**
 * THE COMPLETION GATE, SAID ONLY WHEN IT SAYS SOMETHING.
 *
 * It rode the metadata grid as `Completion Gate none` on nearly every task,
 * because the grid's generic loop prints any non-empty string and `'none'` is
 * four characters. A gate that is not set is not a fact worth a row; a gate
 * that IS set changes whether `complete` will be refused, so it belongs beside
 * the status it constrains.
 *
 * NO KIND BRANCH: the field is read off state by name, so a kind that never
 * carries one renders nothing and this file learns no kind literals (§15.2).
 * The word comes from a table rather than the wire value — `pr_merged` is a
 * machine token and this is a reading surface.
 */
const GATE_WORDS: Readonly<Record<string, string>> = { pr_merged: 'PR merged' };

function gateChipFor(detail: EntityDetail): ReactNode {
  const raw = (detail.state as unknown as Record<string, unknown>).completionGate;
  if (typeof raw !== 'string' || raw === '' || raw === 'none') return null;
  const word = GATE_WORDS[raw] ?? raw.replace(/_/g, ' ');
  return (
    <span
      className="pn-gate"
      data-testid="panel-completion-gate"
      title={`Completion gate: ${word} — this task cannot be completed until that holds.`}
    >
      Gate · {word}
    </span>
  );
}

/**
 * WHY A STATE OPTION IS REFUSED BEFORE IT IS PICKED (mockup r4: the Status
 * field "refuses Done and says why"). An option routed through `complete`
 * meets the server's acceptance gate (migration 151), and the criteria are in
 * the detail already, so an open one is said in the picker instead of as a
 * refusal after the click. Read structurally — a content shape with no
 * criteria member refuses nothing — and usability only: the server's gate,
 * and the completion gate this panel cannot evaluate, still have the last word.
 */
function stateOptionRefusalFor(detail: EntityDetail): ((option: StateOption) => string | undefined) | undefined {
  const criteria = (detail.content as unknown as Record<string, unknown>).acceptanceCriteria;
  if (!Array.isArray(criteria)) return undefined;
  const open = criteria.filter((c) => !(c as { done?: unknown }).done).length;
  if (open === 0) return undefined;
  const words = `${open} acceptance ${open === 1 ? 'criterion is' : 'criteria are'} still open`;
  return (option) => (option.via === 'complete' ? words : undefined);
}

function subjectOf(detail: EntityDetail): ControlSubject {
  return {
    id: detail.id,
    title: detail.title,
    kind: detail.kind,
    state: detail.state,
    deletedAt: detail.deletedAt,
    /* Which tab this row is under. `terminate` refuses itself on a row that
       has already ended, and the LIST hosts get this for free because they
       pass an `EntitySummary` straight through — this hand-built subject is
       the one place that has to say it. */
    category: detail.category,
    /* The sharing picker's teammate note reads who launched the session; the
       list gets it off the summary, this hand-built subject has to carry it. */
    createdBy: detail.createdBy,
  };
}

export interface DetailReasons {
  /** D7.2 — presence is measured-empty; the viewers footer is hollow. */
  presenceHollow: string;
  /** R7 — version history is deferred; `v{n}` is its disabled home. */
  versionHistory: string;
  /** D7.3 — `authored_from` is null until backend S2. */
  provenanceHollow: string;
  /** §10.7 — handoffs.send is not in the stamped seam. */
  shareUnavailable: string;
  /** §10.7 — handoffs.withdraw is not in the stamped seam. */
  withdrawUnavailable: string;
}

/**
 * What the merge confirm needs from its host. The commit is not among it: that
 * is a fact of the pull request the panel already holds.
 */
export interface MergePrSources {
  /** Commits the merge through the seam. */
  onMerge: (entityId: string, input: MergeInput) => Promise<TrackingPrMergeResult>;
  /** The viewer's GitHub login, for attribution. Null ⇒ not known here. */
  githubLogin?: string | null;
}

export interface EntityDetailPanelProps {
  detail?: EntityDetail | null;
  /** Same-origin route prefix for the tm8 server hosting this entity. */
  serverBaseUrl?: string;
  host?: PanelHost;
  breadcrumb?: string;
  reasons: DetailReasons;
  ctx: ActionContext;

  /** Panel states. `permissionLost` replaces the WHOLE panel — see below. */
  loading?: boolean;
  error?: string | null;
  permissionLost?: boolean;
  /** A pinned panel whose pulled version has drifted from live content. */
  stalePin?: { pinnedVersion: number; liveVersion: number };

  /** Tab data. Absent ⇒ that tab renders its designed empty state. */
  messages?: readonly MessageView[];
  connections?: Connections;
  authoredFrom?: Readonly<Record<string, string | null>>;
  /** Observer-backed PR facts linked to this subject by tracking edges. */
  linkedPullRequests?: readonly LinkedPullRequestFacts[];
  /**
   * The same facts BY ID, for rows this panel draws about OTHER entities —
   * today the membership block's member tiles, which carry the same PR chips
   * their own list gives them. Absent ⇒ tiles render without chips, exactly
   * like a list whose host wired none.
   */
  linkedPullRequestsOf?: (id: string) => readonly LinkedPullRequestFacts[];
  /**
   * THE PHONE PAGE'S MESSAGES SECTION (CONTRACT §5 ruling 8): drawn below the
   * body and above LINKED. A subtree body places it before its LINKED section;
   * every other archetype draws it after the body. Absent everywhere but the
   * phone's task, doc and session pages.
   */
  beforeLinked?: ReactNode;

  /** work_session inputs — ignored by every other archetype. */
  handoffs?: readonly HandoffView[];
  liveness?: SessionLiveness;
  /** Verdicts for RELATED session rows (SubtreeBody RUNS, ProfileBody RECENT
      SESSIONS) — same seam source as `liveness`, per-id. Optional: an absent
      map renders those rows' liveness as unverified, never as live. */
  livenessOf?: (id: string) => SessionLiveness;
  /**
   * Working-set authoring for the `memory-set` block (056/084/085). Absent ⇒
   * the block renders the set READ-ONLY rather than drawing dead controls; the
   * panel does not perform the writes itself, it only forwards the intent.
   */
  memoryAuthoring?: MemoryAuthoring | null;
  /**
   * Collection-membership authoring for the `membership` block (migration
   * 100). Same intent-only contract as `memoryAuthoring`: absent ⇒ the block
   * renders read-only rather than drawing dead controls.
   */
  membershipAuthoring?: MembershipAuthoring | null;
  /**
   * Begin a `supersedes`/`disputes` mark against the open memory (056 §5).
   * Absent ⇒ the `epistemics` block states that marking is unwired rather than
   * hiding the verbs, which would claim the memory cannot be marked.
   */
  onMarkMemory?: ((mark: MemoryMarkKind) => void) | null;
  /** The composer's dispatcher — absent ⇒ composer disabled-with-reason. */
  /**
   * THE TRIGGER SUBJECTS, for every rich input this panel mounts — the
   * Discussion composer's `@` and `/`, and the doc editor's `/`.
   *
   * `undefined` means the capability is ABSENT and the sigil types as plain
   * text; `[]` is a measured zero and keeps the picker able to say so. The
   * panel holds no seam of its own, so a host that has one wires these and a
   * host that does not gets an input which is honest about what it can do —
   * which is the whole reason the Discussion placeholder could advertise an
   * `@` that was never implemented.
   */
  mentionOptions?: readonly TriggerOption[];
  skillOptions?: readonly TriggerOption[];
  /**
   * Resume this exited/failed work session. Absent ⇒ the exited card renders
   * its Resume button DISABLED with a reason, never hidden — a missing button
   * would claim the session is unresumable rather than unwired.
   */
  onResumeSession?: () => void;
  /** True while that resume is in flight. */
  resumingSession?: boolean;
  /**
   * Record a STALE session as exited — the record says running, liveness says
   * no PTY. Absent ⇒ the stale card renders its chip DISABLED with a reason,
   * on the same L6 grounds as `onResumeSession`: a hidden chip would claim the
   * session cannot be cleared rather than that this surface cannot clear it.
   */
  onMarkSessionExited?: () => void;
  /**
   * SPEC D1 §5.6 — the outcome verbs an ended session's canvas offers beside
   * Resume (Complete, Stop for good), for THIS panel's session. Absent ⇒ they
   * render refused, as Resume does.
   */
  onSessionVerb?: (ref: ActionRef) => void;
  /** Resolve an actor id to a display name — "Stopped by Subhang" (§5.6). */
  actorNameOf?: (actorId: string) => string | undefined;
  streaming?: boolean;
  needsAttention?: boolean;
  /** Viewer-local presentation state for the work-session Content panes. */
  contentSurface?: ContentSurface | null;
  viewerMemberId?: string | null;
  /**
   * WATCH LIVE — open a terminal for the viewer with a task's live-test command
   * on their clipboard (`LiveScreenButton`). Absent ⇒ no button, even on a task
   * an agent is testing: a host that cannot open a terminal must not offer one.
   */
  onWatchLive?: (detail: EntityDetail, command: string) => void;
  /**
   * The CONVERSATION surface — composed by the host via `conversationSurfaceFor`
   * and mounted by two structurally different arms: the session panel's
   * Transcript pane and a hub's feed. Named for the slot rather than its
   * occupant, which is what let the session panel repoint from chat to
   * transcript without touching a single host.
   */
  conversationSurface?: ReactNode;
  /**
   * THE DISCUSSION TAB'S CONVERSATION. Same host contract as every other
   * seam-backed surface here: the panel is presentational and cannot reach a
   * feed, so the host composes it through `conversationSurfaceFor(…, 'discussion')`
   * and hands it in. `panel-host-wiring.test.ts` asserts all five hosts do.
   *
   * It replaces the tab's own renderer and composer, which read `messages.list`
   * — the `anchored` predicate ALONE, and without paging. On a session that is
   * a strict subset of what the same conversation showed one tab over, and it
   * was the always-visible one.
   */
  discussionSurface?: ReactNode;
  /** The DEBUG surface (session CLI journal). Self-fetching; host wires the seam. */
  debugSurface?: ReactNode;
  /** The GIT surface (worktree status/diff/verbs rail). Same contract as Debug. */
  gitSurface?: ReactNode;
  /**
   * The CHANGES surface (review changed files, stage a selection, commit it).
   * Same contract as Debug and Git: self-fetching, host wires the seam through
   * `views/changesSurface.tsx`.
   */
  changesSurface?: ReactNode;
  /** The task detail's git section (tracked PRs/commits + gate verdict). */
  taskGitSection?: ReactNode;
  /** Viewer-scoped task resources, recorded run access and current capabilities. */
  taskAccessSection?: ReactNode;
  /** The GRAPH surface (what the session is connected to). Same contract as Debug. */
  graphSurface?: ReactNode;
  /**
   * THE STORY PAGE, live (`views/storySurface.tsx`). Same contract as Debug:
   * self-fetching, host wires the seam. Drawn by the `storyline` block only;
   * absent ⇒ that block draws the row's static read.
   */
  storySurface?: ReactNode;
  /**
   * A session's LAUNCH CONTEXT section, drawn at the top of its Connections
   * tab. Same contract as Debug (`views/launchContextSurface.tsx`); rendered
   * for work sessions only.
   */
  launchContextSurface?: ReactNode;
  /**
   * The entity's IN OTHER SPACES chips — its cross-space references (279).
   * Self-fetching, host wires the seam (`views/crossSpaceRefsSurface.tsx`);
   * draws nothing while the entity has none.
   */
  crossSpaceRefsSurface?: ReactNode;
  /**
   * THE EXITED SESSION'S POST-MORTEM — tokens, messages, tools, models and the
   * files it touched, read from the agent's own transcript. Same contract as
   * Debug: self-fetching, host wires the seam (`views/sessionStatsSurface.tsx`).
   *
   * It lands INSIDE the terminal archetype's canvas rather than in a tab of its
   * own, because the slot it fills is the one the ended session already owns:
   * the fallback that until now said "Session exited" and nothing else. A host
   * that passes nothing gets exactly that screen back, unchanged.
   */
  sessionStatsSurface?: ReactNode;
  /**
   * The live context number on the panel bar — `views/sessionContextSurface.tsx`.
   * Rendered for the terminal archetype only, first in the end cluster, on the
   * EXISTING bar row (user ruling: no new row, no taller bar). Not on the phone
   * shell, whose end cluster collapses when empty and would grow a row for it.
   */
  sessionContextSurface?: ReactNode;
  /**
   * ATTACHMENTS — bytes and an uploader for the strip in the Content body.
   *
   * ONE prop for every kind, deliberately: `attached_to` is an edge type and
   * the server attaches a file to any entity id at all, so a per-kind prop
   * would be a restriction the backend does not have. Absent ⇒ the strip
   * renders read-only if the entity already has attachments and renders
   * NOTHING if it has none — no dead dropzone, no empty box.
   *
   * `AttachmentsPort` is a structural port over the seam (`files/port.ts`), so
   * a host writes `attachmentsPortFromSeam(seam, spaceId)` and nothing else.
   */
  attachments?: AttachmentsPort | null;
  /**
   * The space's project folder records (path, trust, git, `projects.update`)
   * for the governed body. Absent ⇒ path and trust render as not loaded.
   */
  projectRecords?: ProjectRecordPort | null;
  /** An upload landed; the host refetches so the new edge appears. */
  onAttachmentUploaded?: () => void;
  onContentSurfaceChange?: (surface: ContentSurface) => void;

  /**
   * THE EXECUTOR FOR EDITS. Absent ⇒ every save affordance on a kind that CAN
   * be edited renders disabled-with-reason ("saving is not wired here"),
   * which is L6: the control is visible, dead, and says why. It is never a
   * live-looking title that swallows keystrokes.
   *
   * `AuthoringCommands` is a structural subset of `Seam['commands']`, so a
   * host assigns `seam.commands` with NO cast and no adapter — an adapter
   * being precisely where an argument gets dropped (D57.1).
   *
   * `patchEntity` rides along as OPTIONAL rather than required because the two
   * flows are genuinely different commands: `patchTask` writes a task's state
   * axes, `patchEntity` writes a doc's title and body. `Seam['commands']`
   * carries both, so every real host assigns it unchanged; a host that wires
   * only the task half gets a reader panel whose `Edit` is
   * disabled-with-reason, which is the honest report of what it wired.
   */
  commands?: ({ tools?: import("../tools/port").ToolPort; loops?: import("../loops/api").LoopsClient; skills?: SkillPort; managed?: ManagedPort } & AuthoringCommands & Partial<DocCommands> & Partial<ArtifactPreviewCommands> & Partial<HeaderCommands>) | null;
  /** A save landed. The durable event carries only a summary, so the host
      must receive this result to reconcile heavy detail fields such as the
      task description into its detail cache. */
  onSaved?: (result: CommandResult) => void;
  /** Conflict resolution chose TAKE THEIRS and the node handed back its
      detail. Optional because the event stream has already put their version
      in the store — this is the host's chance to do more than that. */
  onReloadDetail?: (current: EntityDetail) => void;
  /** This id was just created by the ＋ New flow: open with the title focused
      ("Z3 opens, title in inline-edit focus"). */
  justCreated?: boolean;

  /**
   * THE CONTROL STRIP'S HOST — state, priority and assignment on the panel.
   *
   * THE SAME `ControlHost` THE LIST PASSES, and the same components behind it.
   * Before this prop existed the panel drew `status` as a read-only header
   * pill and `priority` / `assignees` as `<span>`s in the meta grid, so the
   * surface the generic-create pattern opens the instant you press "+ New
   * task" was the one surface where none of the three could be set. That is
   * the reported defect ("while creating a task I am not able to assign, edit
   * priority"), and it is fixed by MOUNTING the existing controls rather than
   * by growing a third copy of them (`controls/EntityControls.tsx` carries the
   * full argument).
   *
   * Absent ⇒ the strip still renders and every control refuses with
   * "not wired here". A missing host is never a hidden control: hiding it
   * would claim the kind has no state to set, which is a different fact.
   */
  controls?: ControlHost | null;
  /**
   * Undo the tombstone. Absent ⇒ the tombstone's Restore button renders
   * DISABLED with a reason instead of enabled-and-inert — it was the latter
   * for the whole of this panel's life, because `TombstoneBody` has always
   * drawn the button and nothing ever passed the handler. An archived task
   * therefore had no way back, which is the second half of the reported
   * defect ("after a task is archived I am not able to move it to open").
   */
  onRestore?: () => void;

  activeTab?: PanelTab;
  onTabChange?: (tab: PanelTab) => void;
  pinned?: boolean;
  pinRefusal?: string;
  onPin?: () => void;
  onPromote?: () => void;
  onClose?: () => void;
  /**
   * THE EXECUTOR FOR PANEL PRIMARIES — Terminate, and every other verb the
   * registry names in `panel.primaries` that commits directly.
   *
   * Absent ⇒ the action bar renders those verbs DISABLED-WITH-REASON rather
   * than enabled-inert (R5 #9). It was absent at EVERY one of this panel's
   * five mounts for the whole of its life, which is the reported defect: the
   * Terminate button above a live terminal, and Run on a task, were drawn and
   * permanently greyed out. The verbs and their executors both existed; only
   * this prop was missing.
   */
  onAction?: (ref: ActionRef) => void;
  /**
   * Which primaries `onAction` can actually perform. Absent ⇒ all of them.
   * A host that wires Terminate and has no `add-child` executor names the one
   * it has, and the other keeps its honest refusal. See `ActionBar`.
   */
  wiredActions?: readonly ActionRef[];
  /**
   * Counts drawn beside primaries in the header bar — today only the Chat
   * button's `❝ Chat · 3` (entity chat design 01a0da4e §3.2). The host
   * measures (`useChatsAbout`); the bar only draws. See `ActionBar`.
   */
  primaryCounts?: Partial<Record<ActionRef, number>> | undefined;
  /**
   * THE LAUNCH SOURCES for Run's inline configuration — the SAME `LaunchSources`
   * the list panel takes, so the two surfaces cannot drift into two different
   * spawn semantics.
   *
   * Run does not commit on click: it carries `flow: 'launch'` in registry data,
   * so it expands the config and the config commits. That makes it independent
   * of `onAction` — a host with launch sources and no dispatcher still has a
   * working Run. Absent ⇒ Run falls back to the disabled-with-reason path.
   */
  launch?: LaunchSources | null;
  /**
   * THE FORGE WRITE DOOR for `Merge…` (B10), shaped like `launch`: the verb
   * carries `flow: 'merge-pr'` in registry data, so it expands the confirm and
   * the confirm commits. Absent ⇒ Merge falls back to the disabled-with-reason
   * path, exactly as Run does without launch sources.
   *
   * A HOST WIRES THIS FOR EVERY KIND; the flow renders only when the subject
   * actually reads as a pull request, which `pullRequestFactsOf` decides from
   * the row's own shape. No kind literal enters this file (§15.2).
   */
  mergePr?: MergePrSources | null;
  /** Open a recorded execution in its terminal tab. */
  onOpenToolSession?: (id: string) => void;
  onOpenEntity?: (id: string) => void;
  onRetry?: () => void;
  /**
   * EMBEDDED CHROME — the Workspace tab host (Spec A §8). Present ⇒ the panel
   * draws no `PanelHeader` title row and no tab row / canvas bar: the tab and
   * the host's floating group own those jobs. The bar's verbs portal into
   * `verbsSlot` and the overflow's Rename and destructive items into
   * `menuSlot`, so every verb keeps its one implementation, permissions and
   * confirmations. The section is the controlled `activeTab`.
   * Absent ⇒ every existing host, unchanged.
   */
  embeddedChrome?: EmbeddedChrome | null;
  /** No Connectors over the body: the host draws the control itself (Workspace's
      plug button), or shows the page only to be read (a craft on a phone). */
  omitConnectors?: boolean;
}

export interface EmbeddedChrome {
  /** The kind's own verbs (the bar minus `commonActions`, save, transfer,
      sharing). Null ⇒ not mounted yet; nothing is drawn. */
  verbsSlot: HTMLElement | null;
  /** The body's own controls: the session surface switch, a frame's
      controls, a reader's toolbar, the forms-waiting chip. */
  kindSlot: HTMLElement | null;
  /** The verbs every kind shares (`commonActions`, e.g. Run). */
  commonVerbsSlot: HTMLElement | null;
  /** A session's live context reading, for the host to read as text. */
  statsSlot: HTMLElement | null;
  /** Where a reader's outline renders (the host's Outline popover). */
  outlineSlot?: HTMLElement | null;
  /** The host's title bar: the entity title, double-click to rename. */
  titleSlot?: HTMLElement | null;
  /** Where the rarely used half of a reader's toolbar goes (Download PDF). Absent ⇒ it stays beside Edit. */
  kindRestSlot?: HTMLElement | null;
  /** The host's title is the only one: a body that opens by repeating it leaves that line out. */
  titleOnce?: boolean;
  /** The host draws this row on a phone as well, so the title goes there and the panel draws no head of its own. */
  onPhone?: boolean;
  /** No presence / author / version footer row (the host shows the byline). */
  omitFooter?: boolean;
  /** Primaries drawn in `commonVerbsSlot` rather than `verbsSlot`. */
  commonActions?: readonly ActionRef[];
  /** The top of the host's open ⋯ menu (Rename). Null ⇒ closed. */
  menuSlot: HTMLElement | null;
  /** The end of the host's open ⋯ menu, after its own items (destructive verbs). */
  dangerSlot: HTMLElement | null;
  /** Primaries the host draws itself (Workspace's own Chat toggle). */
  omitActions?: readonly ActionRef[];
  /** Called after a Rename commits, so the host can close its menu. */
  onMenuDone?: () => void;
}

export function EntityDetailPanel(props: EntityDetailPanelProps) {
  /* Called first, above every early return: a hook must run on every render. */
  const alwaysDarkTheme = useAlwaysDarkTheme();
  /* DEF-004 — see the `onOpenLaunch` spread on the ActionBar below. Read from
     the host's context and never from the window: `GateApp` has already made
     the shell decision once. `false` on every desktop path by construction. */
  const { oneSurface } = useMobileSurface();
  /* Which surface a session panel is showing: only the terminal is dark. */
  const sessionOnTerminal = useSessionShowsTerminal(
    props.detail && getKind(props.detail.kind).panel.archetype === 'terminal' ? props.detail.id : null,
    props.viewerMemberId,
    props.contentSurface ?? null,
  );
  const {
    detail,
    host = 'stack',
    breadcrumb,
    reasons,
    ctx,
    loading,
    error,
    permissionLost,
    stalePin,
    activeTab,
    onTabChange,
    onClose,
  } = props;
  /* THIS PANEL IS AN OPEN VIEW OF ONE ID, which is the whole qualification the
     content re-read needs. Mounted ⇒ the content behind `detail.id` is kept
     fresh across other people's edits; unmounted ⇒ nothing is asked for.
     One call here serves every archetype below — the doc reader, the drawing
     canvas, the artifact viewer — because all of them render through it.
     Above the early returns, with the other unconditional hooks. */
  useDetailFreshness(detail?.id);

  const [uncontrolledTab, setUncontrolledTab] = useState<PanelTab>('content');
  /*
   * THE PHONE'S BODY IS ALWAYS THE CONTENT TAB — user ruling 2026-08-20.
   *
   * With the strip gone there is no way to SELECT connections or discussion as
   * a body on this shell, and they are not meant to be one: both already open
   * as a `MobileSheet` over the panel (`EntityView`'s aux column), which is the
   * arrangement the ruling improves rather than rebuilds.
   *
   * CLAMPED HERE RATHER THAN AT THE HOST, because `activeTab` is a CONTROLLED
   * prop and `EntityView` drives it from state shared with the desktop. A host
   * whose `onTabChange` routes both aux tabs to a sheet can still leave
   * `activeTab` holding one of them — a back press, a restored route, a second
   * mount — and the body would then render a Connections list UNDER the sheet
   * showing the same connections. The clamp reads the arrangement, so no host
   * has to remember it.
   */
  /* A `composition: 'canvas'` body is the ONLY tab on every shell: there is no
     tab row to select another, and its messages ride the body (task 01a101c5).
     Read off the DETAIL because `config` resolves below the early returns. */
  const canvas = detail ? getKind(detail.kind).panel.composition === 'canvas' : false;
  const tab: PanelTab = oneSurface || canvas ? 'content' : (activeTab ?? uncontrolledTab);

  /**
   * USER RULING 2026-07-31 — the [ TERMINAL | CHAT ] switch belongs on the top
   * row's right edge, not on a row of its own above the canvas. The panel bar
   * is rendered here and the switch is owned by WorkSessionContent two levels
   * down, so the bar publishes an empty slot NODE and the body portals into
   * it. A callback ref into STATE, not a plain ref: the portal target has to be
   * a rendered value, and a ref mutation would not re-render the body, so the
   * slot would sit empty until something unrelated happened to update.
   *
   * ABOVE EVERY EARLY RETURN, for the reason the save flow below states — hooks
   * do. Placed next to the archetype check it serves, this was a live React
   * #310 the moment a permission-lost or detail-less panel rendered first.
   */
  const [surfaceSlot, setSurfaceSlot] = useState<HTMLDivElement | null>(null);

  /**
   * IS THERE ROOM IN THE BAR FOR THE FRAME'S CONTROLS? — measured, not assumed.
   *
   * `.pn-tabs` is the only flexible child of `.pn-panelbar` and its scrollbar is
   * hidden, so anything the end cluster takes is paid for by the TAB LABELS with
   * nothing on screen saying it happened. MEASURED in Chrome on the artifact
   * panel: the cluster goes 102px → 278px when the viewer's controls join it,
   * and the three tabs need 233px. At a 616px panel that fits with room to
   * spare; at a 428px one it does not, and Connections and Discussion are
   * scrolled clean out of the document view.
   *
   * So the panel decides, from its own width, and the block DEGRADES: with no
   * slot it draws the controls in place above the frame, which is one ~34px row
   * — a fair price for a panel that can still be navigated. That fallback is the
   * same path a fixture or the dev harness takes, so it is the tested one rather
   * than a special case invented here.
   *
   * A MEASUREMENT AND NOT A MEDIA QUERY, because the panel is a column inside a
   * stack: its width is a layout outcome, not the viewport's. Two panels of
   * different widths can be on screen at once and a media query would give them
   * the same answer.
   */
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);
  const [barHasRoom, setBarHasRoom] = useState(false);
  /* Read off the DETAIL rather than off `config`, because `config` is resolved
     below the early returns and this is a hook — hooks go above them all. */
  const framed = detail ? getKind(detail.kind).panel.composition === 'frame' : false;
  useEffect(() => {
    /*
     * ONLY THE ONE COMPOSITION THAT USES THE ANSWER, and only where the
     * platform can give one.
     *
     * The `framed` gate is not an optimisation — it is the blast radius. Every
     * kind renders this component, so an unconditional observer put a
     * ResizeObserver on nineteen panels to answer a question one of them asks.
     * MEASURED: jsdom does not implement ResizeObserver, and the unconditional
     * version threw `ReferenceError` out of 113 tests across 12 files that have
     * nothing to do with artifacts.
     *
     * The feature check is the same fact stated for the runtime: where there is
     * no observer, `barHasRoom` keeps its initial FALSE and the block draws its
     * controls in place. That is the arrangement that is always correct, just
     * not always the roomiest — the right way round for a fallback.
     */
    if (!framed || panelEl === null || typeof ResizeObserver === 'undefined') return;
    const measure = (width: number) => setBarHasRoom(width >= FRAME_CONTROLS_MIN_PANEL_PX);
    /* `clientWidth`, NOT a rect — the threshold is an unzoomed number and
       `.cv2-root`'s zoom would scale a rect out of that system. See the
       constant's docblock; this is the first-paint answer, before the observer's
       own callback arrives. */
    measure(panelEl.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) measure(entry.contentRect.width);
    });
    ro.observe(panelEl);
    return () => ro.disconnect();
  }, [framed, panelEl]);

  /*
   * THE CANVAS BAR'S FOOTPRINT, published to the body as two custom
   * properties on the panel (task 01a101c5). The verbs float over the body's
   * top-right corner, and the body's own floating chrome (the story graph's
   * header chip and view row) has to stop short of them — by the bar's REAL
   * width, which varies with the verbs the kind and the host wire. `offset*`
   * rather than a rect: the lengths are consumed inside the same `.cv2-root`
   * zoom scope, where a rect would arrive pre-multiplied. No observer (jsdom)
   * ⇒ the properties stay unset and the CSS fallbacks hold.
   */
  const [canvasBarEl, setCanvasBarEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (canvasBarEl === null || panelEl === null || typeof ResizeObserver === 'undefined') return;
    const publish = () => {
      panelEl.style.setProperty('--pn-canvas-bar-w', `${canvasBarEl.offsetWidth}px`);
      panelEl.style.setProperty('--pn-canvas-bar-h', `${canvasBarEl.offsetHeight}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(canvasBarEl);
    return () => ro.disconnect();
  }, [canvasBarEl, panelEl]);

  /**
   * D44 — which flow verb's config is expanded on the action bar, if any.
   *
   * ABOVE EVERY EARLY RETURN for the same reason `surfaceSlot` is: hooks do.
   *
   * `actionBarRef` is the DISMISSAL BOUNDS, and it has to contain both the
   * trigger and the card. The config dismisses on outside mousedown, so with
   * bounds covering only the card, Run's own mousedown would dismiss it a
   * moment before its click re-opened it — and the toggle could never close.
   */
  const [flowRef, setFlowRef] = useState<ActionRef | null>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);

  /**
   * THE CONFIG BELONGS TO ONE ENTITY, AND ONLY `PanelStack` KEYS ITS PANELS.
   *
   * `EntityView`, `ChannelView` and `GraphScreen` each mount ONE panel and
   * change `selectedId` underneath it, so this component's state survives the
   * switch. The card dismisses on outside mousedown and on Escape; a BACK
   * PRESS fires neither. So it stayed open across the navigation and
   * `subject={detail}` silently re-pointed it at whatever entity arrived —
   * press Launch and you spawn against something the card never named. When
   * the new kind has no launch verb the trigger is gone too, leaving a config
   * nothing owns.
   *
   * Adjusted DURING RENDER rather than in an effect, deliberately: an effect
   * would paint one frame of the previous entity's config over the new
   * entity first, which is the same lie for 16ms. Keyed on IDENTITY alone —
   * anything broader (a counter tick, a streamed message) would slam the card
   * shut mid-edit, which is a worse bug than the one it fixes.
   *
   * "Identity" INCLUDES absence: `detail` going momentarily undefined for the
   * same entity — a cache refetch — also closes it. Stated because the rule
   * above reads narrower than the code, and this is the honest description.
   * Kept rather than special-cased: the config is a commitment surface, and
   * leaving one open over a loading skeleton is the same claim-without-a-
   * subject the reset exists to prevent.
   */
  const [flowSubjectId, setFlowSubjectId] = useState(detail?.id);
  /** What the page of a pull request knows against its merge. The confirmation says the same (`MergeDoor`). */
  const [mergeDoubt, setMergeDoubt] = useState<string | null>(null);
  if (detail?.id !== flowSubjectId) {
    setFlowSubjectId(detail?.id);
    if (flowRef !== null) setFlowRef(null);
    if (mergeDoubt !== null) setMergeDoubt(null);
  }

  /**
   * WHAT THE MERGE CONFIRM IS ABOUT — the pull request's own state, or null
   * when this row does not read as a pull request at all.
   *
   * Asked of `pullRequestFactsOf`, which decides from the row's own SHAPE and
   * answers null for everything else. That is what keeps the merge flow out of
   * this file's knowledge of kinds (§15.2): the panel never asks what the
   * entity is, only whether a PR reader could make sense of it.
   */
  const mergeSubject = detail && pullRequestFactsOf(detail) ? (detail.state as PullRequestState) : null;
  const [seenCommit, lookAtCommit] = useSeenCommit(detail?.id ?? null, mergeSubject?.headSha ?? null);
  const selectTab = (t: PanelTab) => {
    setUncontrolledTab(t);
    onTabChange?.(t);
  };

  /**
   * THE SAVE FLOW LIVES HERE, above every early return, because hooks do.
   *
   * `useTaskSave` tolerates a null detail by design (a panel legitimately
   * renders before its detail hydrates) and reports the reason through
   * `unavailable` instead of throwing, so the call is unconditional and the
   * loading panel below is unaffected.
   *
   * WHAT IT BUYS: `expectedVersion` is captured when the FIRST edit is made,
   * not re-read at save time. A write that lands while the user is typing
   * therefore produces a 409 the user can answer — reload or overwrite — where
   * the read-at-save-time version would have overwritten the other writer with
   * no conflict ever firing. The conflict is not an error path bolted on; it
   * is the designed consequence of holding the version the edit was based on.
   */
  const editableConfig = detail ? getKind(detail.kind) : null;
  const titleArrival = useTitleArrival(detail ?? null);
  const save = useTaskSave({
    detail: detail ?? null,
    commands: props.commands ?? null,
    onSaved: (result) => props.onSaved?.(result),
    onReload: (current) => props.onReloadDetail?.(current),
    editRefusal: editableConfig?.panel.capabilityReasons?.canEdit,
  });
  /** The refusal as ONE sentence. Three copies of this expression drifted the
      moment any one of them was reworded, so there is one. */
  const saveRefusal = refusalSentence(save);
  /**
   * A LAUNCH READS THE TASK FROM THE NODE, NOT FROM THIS PANEL.
   *
   * The description (and every other inline edit) is STAGED here until Save,
   * and the staged text is what the panel shows — so a task typed and left
   * unsaved looked saved, and the session it launched opened an empty task.
   * Every launch surface this panel opens therefore saves the staged edits
   * first, and stays shut when that save does not land (the Save controls
   * then show the refusal or conflict, with the draft intact).
   */
  const saveBeforeLaunch = async (): Promise<boolean> => !save.dirty || save.save();
  const openFlow = (ref: ActionRef | null) => {
    if (ref === null || !save.dirty || resolveAction(ref).flow !== 'launch') {
      setFlowRef(ref);
      return;
    }
    void saveBeforeLaunch().then((saved) => {
      if (saved) setFlowRef(ref);
    });
  };
  /**
   * DOES THIS PANEL OFFER A SAVE AT ALL?
   *
   * The registry's `inlineEdit` says what a kind WANTS to be editable; the
   * seam's `capabilities.canEdit` says what the server will actually accept,
   * and the two can disagree. `chat` is the case that exposed it: its list
   * declares `inlineEdit: { title: true }`, and the server's `capabilitiesOf`
   * (facade/entity-read.ts) has a hardcoded `editable` kind set that does not
   * contain `chat` — so every chat panel drew an enabled Save beside "You
   * cannot edit this — the server refuses edits here", permanently.
   *
   * THE DISTINCTION THAT MATTERS is between a refusal that could change and
   * one that cannot. A missing command executor is a WIRING fact: D28 says
   * show the control, disabled, carrying its reason, because the surface could
   * be mounted with one. `canEdit === false` is a fact about the KIND — no
   * viewer, no mount and no permission makes it true — so a control for it is
   * not honesty, it is a promise the product can never keep.
   *
   * Hence the server's answer gates the control's EXISTENCE while `save`'s own
   * `unavailable` keeps gating its enabled-ness. `titleEditable` above already
   * consulted `save.unavailable`; this is the same question asked one level
   * up, and the two lines below are the only ones that never asked it.
   */
  const editsPossible = detail?.capabilities.canEdit !== false;

  /**
   * PERMISSION-LOST SHORT-CIRCUITS EVERYTHING, and it must come first.
   * Rendering the normal chrome and swapping only the body would leak the
   * title, the kind and the counts — which is the exact failure mode. There is
   * no partial version of this state.
   */
  if (permissionLost) return <PermissionLostPanel onClose={onClose} />;

  if (!detail) {
    return (
      <div className={`pn-panel pn-panel--${host}`} data-testid="entity-detail-panel">
        <LoadingBody />
      </div>
    );
  }

  const config = getKind(detail.kind);
  const isTombstone = detail.deletedAt != null;

  /**
   * THE DARK-SHELL LAW (T0-1, in situ). The work_session panel is dark in its
   * ENTIRETY — crumb, header, action bar, tab strip, body and footer — not
   * just the strip and the canvas. Measured off T0-1's Z3 session markup:
   * every hairline is #2C2719, the title is #EFE9DB, the controls are #8C8470
   * hovering to #302A1D, and the exited fallback sits on #1B1810 rather than
   * paper.
   *
   * WHY IT WAS WRONG BEFORE, recorded because the provenance matters: D24
   * ruled that panel chrome follows the theme and only the strip and host stay
   * dark, citing T0-2's #exited frame, which draws a LIGHT exited session
   * panel. That is a standalone COMPONENT frame; the COMPOSED canvas draws the
   * same state dark. Generalising from the component canvas to the composed
   * one is exactly the error D38 names — made before D38 was written, and not
   * caught when it was.
   *
   * The mechanism is unchanged (D16/D24): a nested `.cv2-root[data-theme=
   * "dark"]` scope re-declares the real dark tokens through tokens.css's own
   * selector. Only the BOUNDARY moves — from strip+host to the whole panel —
   * so there is still zero duplicated hex and it still cannot drift.
   *
   * Keyed on the ARCHETYPE, a registry field: no kind literal (§15.2).
   */
  const isTerminal = config.panel.archetype === 'terminal';
  /*
   * ONLY WHILE THE TERMINAL IS THE SURFACE (user ruling 2026-10-07, task
   * 01a11567). The dark scope exists for the composed terminal canvas; the
   * same panel's Links and Messages sections are ordinary reading surfaces,
   * and painting them with the terminal's ramp left a black page sitting in a
   * light-themed app, inconsistent with everything beside it. `tab` is the
   * clamped section above, so the scope follows the section exactly: switch
   * to Links and the panel takes the theme, switch back and the terminal is
   * dark again. The workspace's own terminal background rule in
   * `tab-workspace/view/content.css` is scoped the same way.
   */
  /*
   * …AND ONLY WHILE THE TERMINAL SURFACE IS THE ONE ON SCREEN (Subhang,
   * 2026-10-18, task 01a14c39): "the transcript must follow the app theme like
   * chat does". The transcript — and every other in-panel surface — is a
   * reading surface drawn with the app's tokens exactly as chat-home is; the
   * frame, header and side column go with it. The terminal keeps the
   * always-dark scope, whose theme the active style decides
   * (`--pn-term-chrome`), so a style with a light terminal still has one.
   */
  const alwaysDark = isTerminal && tab === 'content' && sessionOnTerminal;

  /**
   * THE BODY ENDS THE PANEL — the trailing regions are off.
   *
   * ONE PREDICATE for the attachment strip and the footer, because they are
   * one decision: does anything belong between this body and the panel's
   * bottom edge? The terminal archetype has always
   * answered no through its own arm; `composition` is how a kind answers no
   * WITHOUT being a terminal, and it is read as PRESENCE rather than value by
   * design — a third composition arriving must not silently inherit a footer
   * nobody chose for it. Today: `chat` (a conversation ends at its composer)
   * and `frame` (an artifact viewport takes the pixels).
   */
  const bodyOwnsBottom = isTerminal || config.panel.composition != null;

  /**
   * THE PHONE READS A DOCUMENT FULL SCREEN (owner ruling 2026-10-19). The
   * phone header already names it, so the panel's title row, the attachment
   * drop zone and the presence footer were three bands of chrome around a body
   * that barely showed. They go on the phone only; Messages and Connections
   * stay one tap away on the entity's action button.
   */
  const phoneReader = oneSurface && config.panel.archetype === 'reader';

  /**
   * THE CONTROLS RIDE THE PANEL BAR — the same slot, for the second reason.
   *
   * `pn-panelbar__surface` was opened for the work session's five surface
   * chips; `composition: 'frame'` is the other kind of body that has controls
   * belonging to a viewport rather than to a row above it. The slot is
   * `display: contents`, so an unused one costs no box, and the body portals
   * into it only if it is there (see `WorkSessionContent`'s `switchSlot`, the
   * pattern this follows) — a mount that renders no slot still gets its
   * controls, in place, rather than losing them.
   */
  const controlsRideBar = isTerminal || config.panel.composition === 'frame';

  /** A const, so the guard below narrows inside the commit callback too. */
  const mergePr = props.mergePr;
  /**
   * A body's own door to the bar's merge confirmation. The keyboard goes along: to the bar's button, which the
   * confirmation follows. A phone has no bar, so there is nothing to open there.
   */
  const mergeVerb = config.panel.primaries?.find((ref) => resolveAction(ref).flow === 'merge-pr');
  const merge: MergeDoor | undefined = mergeVerb && mergePr && mergeSubject && !oneSurface
    ? {
        open: () => {
          openFlow(mergeVerb);
          setTimeout(() => actionBarRef.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus(), 0);
        },
        onDoubt: setMergeDoubt,
      }
    : undefined;

  /**
   * THE CONTROL STRIP — ONE ROW, UNDER THE TABS.
   *
   * USER RULING 2026-08-05, on the task panel, verbatim: "the top part is
   * showing the drop downs in vertical, they should be in a single row … below
   * the tabs (task, discussion, connections, activity) a row with these drop
   * downs." (That ruling named the tab row as it stood then; the row is now
   * task · connections · discussion, and the strip's place under it is
   * unchanged.)
   *
   * Two things were wrong and they are separate:
   *
   *  1. THE LAYOUT. The panel mounted the strip in its DEFAULT `lines`
   *     variant — `.lp__rowdetail` is `flex-direction: column`, one labelled
   *     line per control — so four controls became four stacked rows filling
   *     the top of the panel. `chips` is the layout the same strip already
   *     uses in the control-card, where the control IS the chip: one row,
   *     labels as accessible names, archive pushed to the far end.
   *
   *  2. THE PLACE. It sat between the title and the tabs. Below the tabs it
   *     reads as what it is — the axes of the thing the tabs are about — and
   *     it is still reachable from every tab, which is why it is rendered
   *     here rather than gated on the Content tab.
   *
   * NO ARCHETYPE KEEPS THE OLD POSITION, and the SESSION now keeps no band at
   * all — USER RULING 2026-08-06, on the bar above the terminal: remove it.
   *
   * The history is worth one paragraph because it is two rulings deep. A first
   * pass left the terminal archetype in the stacked `lines` variant ABOVE the
   * tabs, reasoning that a terminal owns its full height below them (user
   * ruling 2026-07-31, "terminal all the way, till the component bottom"). A
   * second ruling (2026-08-05) moved it into the chip band with everything
   * else, which was cheaper — ~34px instead of ~90px — but still spent the row
   * on two things a session cannot do: its state is observed, not chosen, and
   * archive is not the verb anyone opens a live terminal to reach.
   *
   * So the band is gone for the session, and it is `controlsFor` above that
   * removes it — on the registry's own `readOnlyReason`, not on `isTerminal`.
   * There is still no archetype literal in this decision, which is what keeps
   * a seventh archetype from arriving and having to remember it.
   *
   * NOT ON A TOMBSTONE. A deleted entity cannot be edited (the server refuses,
   * and `useTaskSave` already says "restore it before editing"), and its ONE
   * live verb is restore — which `TombstoneBody` owns below. Rendering the
   * strip here too would put two restore controls in one panel, which is the
   * duplication D67 removed from the tile.
   *
   * AND NOT WHERE NOTHING IS WIRED — USER RULING 2026-08-18. `controlsFor` asks
   * the REGISTRY what this kind has; `stripHasLiveControl` asks THIS HOST what
   * it can actually perform, and the band needs both. Two mounts below pass no
   * `controls` prop at all (`ChannelView`, `GraphScreen`), so every control in
   * the fallback host rendered not-wired and the band spent 37px on four
   * refusals. The gate only ever NARROWS: a band that renders today renders
   * only where at least one of its controls can be used.
   */
  const controlHost = props.controls ?? { kind: detail.kind, ctx: props.ctx };
  /*
   * THE TWO-COLUMN PAGE MOVES THE STRIP INTO THE BODY'S RAIL (registry
   * `panel.layout`, task 01a1163a): the same controls, drawn as labelled rows
   * beside the writing instead of a chip band above it. Built here, where the
   * `ControlHost` is in hand, and handed to the body as an opaque slot.
   *
   * ONLY ON THE WORKSPACE PAGE, AND ONLY ON ITS CONTENT. The layout is a page
   * layout: a pinned side panel is a column a few hundred pixels wide, and the
   * other sections (Connections, Activity) have no rail to carry the controls.
   * Both keep the chip band, so the controls stay reachable from every tab —
   * the 2026-08-05 ruling `panel-controls.test` pins.
   */
  const twoColumn =
    config.panel.layout === 'two-column' && props.embeddedChrome != null && tab === 'content';
  // Phone pages keep their chip editors and staged saves, but put properties
  // under Details with the other facts instead of above the description.
  const phonePage = oneSurface && config.panel.layout === 'two-column' && !props.embeddedChrome &&
    tab === 'content' && !isTombstone && !loading && !error;
  const stripLive = controlsFor(config) && stripHasLiveControl(controlHost, config) && !isTombstone;
  const railStrip =
    twoColumn && stripLive ? (
      <EntityControlStrip
        row={subjectOf(detail)}
        props={controlHost}
        config={config}
        variant="lines"
        inlineEditors
        trailing={gateChipFor(detail)}
        stateOptionRefusal={stateOptionRefusalFor(detail)}
        omitArchive
        omitMembership
      />
    ) : null;
  const strip =
    !twoColumn && stripLive ? (
      <EntityControlStrip
        row={subjectOf(detail)}
        props={controlHost}
        config={config}
        variant="chips"
        /* Two empty date boxes were 250px of the strip spent rendering a format
           hint twice; see the prop's own note. Collapses only when BOTH are
           unset and both are actually writable. */
        collapseEmptyDates
        /* Status and priority show their value and open a picker on click —
           no native `<select>` remains in this header at rest. */
        inlineEditors
        /* The gate rides the metadata line now, and only when it is set. */
        trailing={gateChipFor(detail)}
        stateOptionRefusal={stateOptionRefusalFor(detail)}
        /* Moved to `PanelOverflow` beside the window controls. The list's
           control card keeps its Archive; only this host opts out, because
           only this host has somewhere better to put it. */
        omitArchive
      />
    ) : null;
  const controlBand = strip ? (
    <div className="pn-controls" data-testid="panel-controls">
      <div className="pn-controls__measure">{strip}</div>
    </div>
  ) : null;

  /*
   * EMBEDDED: SUPPORTED VERBS ONLY (Spec A §8). The floating group has no room
   * for a refused verb that no host can ever perform here, so a primary is
   * kept only where this host's dispatcher, or a flow it can expand, performs
   * it. Registry refusals (wrong state) still render disabled-with-reason.
   */
  const embedded = props.embeddedChrome ?? null;
  const formsBanner = isTerminal && !isTombstone && !embedded ? (
    <PendingFormsBanner
      sessionId={detail.id}
      onResume={props.liveness !== 'live' ? props.onResumeSession : undefined}
      resuming={props.resumingSession}
    />
  ) : null;
  const supportedPrimaries = embedded
    ? (config.panel.primaries ?? []).filter((ref) => {
        if (embedded.omitActions?.includes(ref)) return false;
        const flow = resolveAction(ref).flow;
        if (flow === 'launch' && props.launch) return true;
        if (flow === 'merge-pr' && mergePr) return true;
        if (!props.onAction) return false;
        return props.wiredActions ? props.wiredActions.includes(ref) : true;
      })
    : null;
  const withPrimaries = (primaries: readonly ActionRef[]): KindConfig => ({
    ...config,
    panel: { ...config.panel, primaries: [...primaries] },
  });
  /* Embedded: the kind's own verbs and the shared ones render as two bars
     (the host's top and bottom sections); one flow popup, on whichever bar
     holds the open verb. */
  const commonRefs = embedded?.commonActions ?? [];
  const barConfig: KindConfig = supportedPrimaries
    ? withPrimaries(supportedPrimaries.filter((ref) => !commonRefs.includes(ref)))
    : config;
  const commonBarConfig: KindConfig | null = supportedPrimaries
    ? withPrimaries(supportedPrimaries.filter((ref) => commonRefs.includes(ref)))
    : null;
  const flowInCommonBar = flowRef !== null && commonRefs.includes(flowRef);
  /* WATCH LIVE rides beside Run — in the embedded host's bottom bar when Run
     moved there, else in the kind bar. */
  const liveCommand = props.onWatchLive ? liveCommandOf(detail, config.panel.liveScreen) : null;
  const liveButton = liveCommand && props.onWatchLive ? (
    <LiveScreenButton command={liveCommand} onWatch={(command) => props.onWatchLive?.(detail, command)} />
  ) : null;
  const liveInCommonBar = Boolean(
    embedded?.commonVerbsSlot && commonBarConfig && (commonBarConfig.panel.primaries?.length ?? 0) > 0 && !oneSurface,
  );

  const flowSurface = (
          flowRef && resolveAction(flowRef).flow === 'merge-pr' && mergePr && mergeSubject ? (
            <MergePullRequestFlow
              key={flowRef}
              pr={mergeSubject}
              seen={seenCommit}
              onLook={lookAtCommit}
              doubt={mergeDoubt}
              githubLogin={mergePr.githubLogin ?? null}
              onMerge={(input) => mergePr.onMerge(detail.id, input)}
              onDismiss={() => setFlowRef(null)}
              boundsRef={actionBarRef}
            />
          ) : flowRef && resolveAction(flowRef).flow === 'launch' && props.launch ? (
            <LaunchComposerPopup
              subject={detail}
              /* The mode is the VERB's, read off the registry — so
                 Coordinate commits a coordinator and not Run's worker,
                 and no component here has to name either verb. */
              /* THE CARD BELONGS TO ONE VERB, SO THE VERB IS ITS IDENTITY.
                 `mode` and `verbLabel` are props, but parts of the config
                 are STATE seeded once. Without this key, pressing
                 Coordinate then Run could reuse the instance over stale
                 refusal/pending state; the popup ALSO treats the verb's
                 mode as prop-authoritative, so the payload follows the
                 pressed button either way. Belt and key. */
              key={flowRef}
              verbLabel={resolveAction(flowRef).label}
              {...(resolveAction(flowRef).launchMode
                ? { mode: resolveAction(flowRef).launchMode }
                : {})}
              spaceId={props.launch.spaceId || ctx.spaceId}
              teammates={props.launch.teammates}
              projects={props.launch.projects}
              capacity={props.launch.capacity}
              jev={props.launch.jev}
              loadInstalledPlugins={props.launch.loadInstalledPlugins}
              selection={props.launch.selection}
              profileFor={props.launch.profileFor}
              upload={props.launch.upload}
              onDispatch={props.launch.dispatch ? (note, key) => props.launch!.dispatch!(detail.id, note, key) : undefined}
              jevKeyStatus={props.launch.jevKeyStatus}
              sessionsSince={props.launch.sessionsSince}
              onSpawn={props.launch.onSpawn}
              onLaunchStarted={props.launch.onLaunchStarted}
              loadDescription={
                props.launch.descriptionOf
                  ? () => props.launch!.descriptionOf!(detail.id)
                  : undefined
              }
              canEditSubject={Boolean(props.launch.onUpdateEntity)}
              onDismiss={() => setFlowRef(null)}
              newClientMutationId={() =>
                props.launch?.mutationId(detail.id) ?? newLaunchMutationId()
              }
            />
          ) : null
  );

  /** The panel bar's end cluster: the tab row's right edge, or — on a canvas — the floating bar. */
  const barEnd = (
    /*
     * THE PHONE'S END CLUSTER IS THE SAVE AFFORDANCE AND TRANSFER, and
     * everything else in it has moved into the floating action menu —
     * user ruling 2026-08-20. `TabStrip` renders no strip at all on this
     * shell (see its `oneSurface` branch), so what is passed here is the
     * whole of the region.
     *
     * SAVECONTROLS STAY INLINE, DELIBERATELY. A pending unsaved title
     * edit hidden inside a closed menu is a data-loss shape, not a layout
     * choice: the user cannot see that there is something to save, and
     * the two verbs that answer it are two taps away behind a control
     * that gives no sign it is holding them.
     *
     * TRANSFER STAYS INLINE TOO, and it is the ONE verb that could not
     * follow the others. `TransferControl` renders NOTHING unless a
     * remote server is registered and the kind is transferable — its
     * docblock argues at length that this is the deliberate exception to
     * disabled-with-reason, because on a single-server node "transfer to
     * another server" is not a deferred feature but a concept that does
     * not apply. A menu row obeys the opposite rule: present, dimmed,
     * carrying its reason. Moving it would either overrule that decision
     * or force this file to re-implement an async, kind-aware gate that
     * `src/transfer` owns (§15.2). It self-gates to null, so where it
     * does not apply the row collapses with it.
     *
     * BOTH ARMS OMIT THE SURFACE SLOT. `WorkSessionContent` declines the
     * slot on a phone anyway (`ridesPanelBar`), so passing one here has
     * had no effect on this shell since `099c3a03`; not passing it is the
     * same fact said in the direction that cannot rot.
     */
    oneSurface ? (
      <>
        {editsPossible && (config.list.inlineEdit?.title || config.list.inlineEdit?.status) ? (
          <SaveControls save={save} />
        ) : null}
        <TransferControl detail={detail} />
      </>
    ) : (
    <>
      {/* Embedded: the reading and the surface chips ride the head (R14). */}
      {isTerminal && props.sessionContextSurface && !embedded ? props.sessionContextSurface : null}
      {controlsRideBar && !embedded ? (
        <div
          className="pn-panelbar__surface"
          ref={setSurfaceSlot}
          data-testid="panel-surface-slot"
        />
      ) : null}
      {/* THE SESSION'S SHARING SLOT — the row cluster's picker, mounted
          again rather than copied, so a session opened from its row keeps
          the control it had there. Declared by the kind's `rowActions`
          (registry data, never a kind literal) and drawn only where the
          host can perform it: a panel whose host wired no sharing gets no
          refused icon in a bar that has no room for one. Desktop arm only;
          the phone arm is `oneSurface`, where anchored popovers are ruled
          out (CONTRACT.md §4). */}
      {config.list.rowActions?.includes(SHARING_CONTROL.private) && controlHost.onShareSession ? (
        <RowSharingControl
          ref_={sharingControlFor(SHARING_CONTROL.private, sessionSharingOf(detail.state, detail.createdBy)?.watch)}
          row={subjectOf(detail)}
          props={controlHost}
        />
      ) : null}
      {liveInCommonBar ? null : liveButton}
      <ActionBar
        barRef={flowInCommonBar ? undefined : actionBarRef}
        config={barConfig}
        /* The terminal archetype is the only bar that ALSO carries the
           five surface chips, so it is the only one whose primaries have
           to give up their words. Registry data, never a kind literal. */
        markPrimaries={isTerminal}
        iconVerbs={embedded !== null}
        /* Filled from the detail — see `panelActionContext`, which is
           also what the phone's action menu asks, so the bar and the menu
           cannot form different opinions about the same verb. */
        ctx={panelActionContext(detail, ctx, props.liveness)}
        onAction={props.onAction}
        wiredActions={props.wiredActions}
        primaryCounts={props.primaryCounts}
        openFlow={flowRef}
        /* Only when the host actually has launch sources. Without them
           the expand would render an empty teammate select over an
           un-committable Launch — a config that cannot configure is a
           worse answer than the honest "not wired here" refusal. */
        /* Wired when the host can serve AT LEAST ONE flow. Without any,
           the expand would open an empty card — and a config that cannot
           configure is a worse answer than the honest "not wired here"
           refusal. Which surface opens is decided below, by the verb. */
        onFlow={props.launch || mergePr ? openFlow : undefined}
        /*
         * DEF-004 — RUN OPENS THE FULL SHEET WHERE THE HOST MOUNTS ONE.
         *
         * The list row has had this precedence since D44 ("the sheet
         * OUTRANKS the inline expand"); the detail panel did not, so the
         * SAME VERB on the SAME ENTITY behaved differently depending on
         * which surface you pressed it from.
         *
         * It matters most on a phone, and that is why it arrives now. The
         * inline expand is `.pn-actions__flow` — absolute, 300px wide,
         * anchored to a 30px bar — and CONTRACT.md §4 rules that anchored
         * popovers "do not survive the trip to a 390px header". The full
         * sheet now HAS a phone arrangement; the quick config does not.
         * On a phone the detail panel is also the surface where Run is
         * reliably reachable at all: the list row's cluster is
         * hover-revealed.
         *
         * Spread, never defaulted: absent leaves the expand exactly as it
         * was for every host without a sheet.
         *
         * GATED ON `oneSurface`, AND THAT IS A SCOPE DECISION RATHER THAN
         * A TECHNICAL ONE — stated because the unconditional version is
         * arguably the better product and I am deliberately not shipping
         * it here. Applying this precedence everywhere would make the
         * desktop detail panel agree with the desktop LIST ROW, which has
         * had the rule since D44; today they disagree, and that
         * inconsistency is real. But it is a DESKTOP behaviour change, in
         * a shell that is in daily use, with no row behind it, no
         * evidence, and nobody having asked — in a program scoped to
         * coarse-pointer phones. Widening it is a separate decision for
         * whoever owns the desktop; it is filed as an observation, not
         * smuggled in under a phone fix.
         */
        {...(oneSurface && props.launch?.onFullOptions
          ? {
              onOpenLaunch: (entityId: string) => {
                void saveBeforeLaunch().then((saved) => {
                  if (saved) props.launch?.onFullOptions?.(entityId);
                });
              },
              launchSubjectId: detail.id,
            }
          : {})}
        flowSurface={flowInCommonBar ? null : flowSurface}
      />
      {editsPossible && (config.list.inlineEdit?.title || config.list.inlineEdit?.status) ? (
        <SaveControls save={save} />
      ) : null}
      {/* Cross-server transfer (user ruling 2026-08-18: panel, not tile).
          Self-gating: renders nothing unless a remote server connection
          is registered, so the single-server case never sees it. Kind
          awareness lives in src/transfer, not here (§15.2). */}
      <TransferControl detail={detail} />
      {/* THE TOMBSTONE VERB, ONE CLICK BACK. It used to ride the control
          strip as the last chip and, being the widest item there, was the
          one flex-wrap ejected — onto its own line, directly under `✕`. A
          destructive verb should not be a same-size neighbour of the
          control you press when you are done looking. The control itself
          is unchanged: same `RowAction`, same host, same `onArchive`,
          same refusal vocabulary. */}
      {strip !== null && !embedded ? (
        <PanelOverflow>
          {/* The id and the link the metadata row used to spend a
              measured 41.8px stating on every task. */}
          <PanelIdentityItems entityId={detail.id} spaceId={props.ctx.spaceId} />
          <span className="pn-overflow__rule" />
          <RowAction
            ref_={detail.deletedAt != null ? 'restore' : 'archive'}
            row={subjectOf(detail)}
            props={controlHost}
            onRun={controlHost.onArchive}
            variant="wide"
            glyph={detail.deletedAt != null ? <RestoreIcon /> : <BinIcon />}
          />
        </PanelOverflow>
      ) : null}
      {embedded ? null : (
        <PanelWindowControls
          onPromote={props.onPromote}
          onClose={onClose}
          /* Same crowding, same gate: the surface-chip bar gives up ⤢ on a
             desktop. The control itself refuses this on a phone, where ✕
             is already gone — see `promoteHidden`. */
          promoteHidden={isTerminal}
        />
      )}
    </>
    )
  );

  /* EMBEDDED: the shared verbs (Run) in the host's bottom section — the same
     ActionBar, executors, flows and refusals as the kind bar. */
  const commonBar =
    embedded?.commonVerbsSlot && commonBarConfig && (commonBarConfig.panel.primaries?.length ?? 0) > 0 && !oneSurface
      ? createPortal(
          <>
          {liveButton}
          <ActionBar
            barRef={flowInCommonBar ? actionBarRef : undefined}
            config={commonBarConfig}
            iconVerbs="lead"
            ctx={panelActionContext(detail, ctx, props.liveness)}
            onAction={props.onAction}
            wiredActions={props.wiredActions}
            primaryCounts={props.primaryCounts}
            openFlow={flowRef}
            onFlow={props.launch || mergePr ? openFlow : undefined}
            flowSurface={flowInCommonBar ? flowSurface : null}
          />
          </>,
          embedded.commonVerbsSlot,
        )
      : null;

  /* EMBEDDED ⋯ ITEMS: Rename rides the same save flow as the header's title
     editor; the destructive verb is the overflow's own `RowAction`. */
  const titleEditable = (config.list.inlineEdit?.title ?? false) && save.unavailable === null;
  /* The footer's facts, kept when the host drops the footer row. */
  const byline = `by ${detail.createdBy.displayName} · v${detail.version}`;
  const embeddedMenu = (
    <>
      {embedded?.menuSlot && embedded.omitFooter
        ? createPortal(
            <div className="pn-overflow__meta" role="none" data-testid="panel-byline">
              {byline}
            </div>,
            embedded.menuSlot,
          )
        : null}
      {embedded?.menuSlot && titleEditable
        ? createPortal(
            <EmbeddedRenameItem
              title={detail.title}
              onCommit={async (title) => {
                await save.commitNow({ title });
                embedded.onMenuDone?.();
              }}
            />,
            embedded.menuSlot,
          )
        : null}
      {/* Delete in the ⋯ menu for EVERY kind the host can archive, not only
          kinds with a chip strip: a doc or a craft has no controls and still
          deletes. `RowAction` hides it where `canDelete` refuses. */}
      {embedded?.dangerSlot && controlHost.onArchive !== undefined && !isTombstone
        ? createPortal(
            <>
              <span className="pn-overflow__rule" />
              <RowAction
                ref_={detail.deletedAt != null ? 'restore' : 'archive'}
                row={subjectOf(detail)}
                props={controlHost}
                onRun={controlHost.onArchive}
                variant="wide"
                glyph={detail.deletedAt != null ? <RestoreIcon /> : <BinIcon />}
              />
            </>,
            embedded.dangerSlot,
          )
        : null}
    </>
  );

  return (
    <section
      /*
       * The dark scope is applied to the PANEL ITSELF, not by wrapping it.
       *
       * d806c90 wrapped this section in <AlwaysDark>, which is a
       * `display: contents` element — no box, so no layout impact, which is
       * why it looked free. It is not free: `display: contents` removes the
       * element from the BOX tree but NOT from the DOM, so a direct-child
       * selector stops matching. The shell's `.shell-stack__col > *`
       * flex-grow rule then applied to the wrapper (which generates no box
       * and cannot grow) instead of the panel, and session panels alone took
       * their content width and left the stage empty. That is R5 #7's
       * re-opening, and it was mine.
       *
       * `.cv2-root[data-theme="dark"]` is tokens.css's own selector, so
       * putting both on this element opens exactly the same token scope with
       * one fewer node and no relationship for a sibling's CSS to lose.
       */
      className={`${alwaysDark ? 'cv2-root ' : ''}pn-panel pn-panel--${host}${canvas ? ' pn-panel--canvas' : ''}${isTombstone ? ' pn-panel--tombstone' : ''}`}
      data-theme={alwaysDark ? alwaysDarkTheme : undefined}
      data-always-dark={alwaysDark ? 'true' : undefined}
      /* Measured by `barHasRoom` above — a frame body's controls only ride the
         bar where the tabs are not the ones paying for them. */
      ref={setPanelEl}
      data-testid="entity-detail-panel"
      data-host={host}
      data-archetype={config.panel.archetype}
      /* Embedded (Workspace tab): a document scrolls as one column with its
         head; a body that owns its height (terminal, chat, frame, canvas)
         keeps its own scroll under the head. */
      data-embedded-flow={embedded ? (bodyOwnsBottom || canvas ? 'fill' : 'document') : undefined}
      data-embedded-section={embedded ? tab : undefined}
      /* THE PANEL IS THE FALLBACK DROP TARGET (2026-08-18). With the empty ＋
         tile gone, drop is the attach path — and the only body that had marked
         itself a drophost was `subtree`, so every other kind would have had no
         path at all. Marking the panel gives all of them one; a body with a
         better-placed target (the task description block) still wins, because
         the strip binds to its CLOSEST marked ancestor, not to this one. The
         listeners only exist where the strip mounts, so terminal and chat
         panels — which never mount it — stay inert. */
      data-attachment-drophost=""
      /* A labelled region: panels are landmarks, and a screen-reader user
         moving between three pinned columns needs them named. */
      aria-label={`${config.label}: ${detail.title}`}
    >
      {embeddedMenu}
      {commonBar}
      {embedded?.titleSlot && (!oneSurface || embedded.onPhone)
        ? createPortal(
            <EmbeddedTitle
              entityId={detail.id}
              title={detail.title}
              byline={byline}
              editable={titleEditable}
              arrival={titleArrival && titleEditable}
              /* The two-column page edits in place, the title first among
                 them: a live field at rest, and Enter carries on into the
                 description, as the doc's title does. */
              live={config.panel.layout === 'two-column' && titleEditable}
              onEnter={twoColumn ? () => focusDescription(panelEl) : undefined}
              onCommit={async (title) => {
                await save.commitNow({ title });
              }}
            />,
            embedded.titleSlot,
          )
        : null}
      {embedded?.verbsSlot && (!oneSurface || embedded.onPhone) ? createPortal(barEnd, embedded.verbsSlot) : null}
      {canvas || embedded || phoneReader ? null : <PanelHeader
        detail={detail}
        config={config}
        breadcrumb={breadcrumb}
        liveness={props.liveness}
        /* The strip below renders this kind's state as a live picker, so the
           header's read-only pill would say the same word twice in two
           consecutive right-aligned clusters. Suppress the record pill only —
           `deleted` and the liveness verdict still outrank this. */
        statusInControls={strip !== null && config.list.stateControl != null}
        /* THE TITLE is editable only where registry data and the seam both
           permit it. The visual treatment stays plain by user direction; the
           actual click/keyboard editor is still mounted only when writable. */
        titleEditable={titleEditable}
        titleLockReason={editsPossible && config.list.inlineEdit?.title ? saveRefusal : undefined}
        autoFocusTitle={props.justCreated || titleArrival}
        supplemental={
          (props.linkedPullRequests?.length ?? 0) > 0 ? (
            <LinkedPullRequestChips
              pullRequests={props.linkedPullRequests ?? []}
              placement="detail"
            />
          ) : undefined
        }
        onCommitTitle={(title) => void save.commitNow({ title })}
      />}

      {stalePin ? (
        <StalePinBanner pinnedVersion={stalePin.pinnedVersion} liveVersion={stalePin.liveVersion} />
      ) : null}

      {/* Forms this session asked the viewer to answer, with Fill inline
          (decision 11). Resume is offered for a queued answer only where this
          panel already offers it: a session that is not running. The phone
          draws it under the session's surface row instead (`formsBanner`). */}
      {oneSurface ? null : formsBanner}

      {/* THE CANVAS HAS NO TAB ROW (task 01a101c5): the same end cluster floats
          over the body's top-right corner instead, so Run, Chat, Edit, ⤢ and ✕
          keep their one implementation. The phone keeps `TabStrip`, which on
          that shell is already only the save affordance — the verbs live in the
          floating action menu there. */}
      {embedded && (!oneSurface || embedded.onPhone) ? null : canvas && !oneSurface ? (
        <div className="pn-canvas-bar" data-testid="panel-canvas-bar" ref={setCanvasBarEl}>
          {barEnd}
        </div>
      ) : (
        <TabStrip
          active={tab}
          contentLabel={config.label}
          counts={{
            discussion: countMessages(detail, props.messages),
            connections: countConnections(detail, props.connections),
          }}
          end={barEnd}
          onSelect={selectTab}
        />
      )}

      {/* Session attention belongs only to its right strip, including requests
          raised on other roots. Other archetypes keep their existing dock. */}
      {isTerminal ? (isTombstone ? null : embedded ? (
        embedded.kindSlot ? createPortal(
          <EntityAttentionControl key={detail.id} entityId={detail.id} onOpenEntity={props.onOpenEntity} />,
          embedded.kindSlot,
        ) : null
      ) : (
        <div className="att-session-strip" role="toolbar" aria-label="Session attention" aria-orientation="vertical">
          <EntityAttentionControl key={detail.id} entityId={detail.id} onOpenEntity={props.onOpenEntity} />
        </div>
      )) : <div className="att-block-dock">
        {isTombstone ? null : (
          <AttentionBlock
            excludeRaisedBy={isTerminal || config.panel.archetype === 'conversation' ? detail.id : null}
            key={detail.id}
            entityId={detail.id}
            badges={detail.badges}
            noun={config.label.toLowerCase()}
            onOpenEntity={props.onOpenEntity}
          />
        )}
      </div>}

      {/* The band is gated on the strip alone: a kind with no controls (a doc
          declares none) would otherwise draw an empty padded row with a
          hairline under the tabs. No archetype gate — see `strip` above. */}
      {embedded ? (
        <>
          {/* THE EMBEDDED BODY HAS NO HEAD ROW (Subhang, round 4): the title is
              the tab's, and every action lives in the host's action strip. The
              property pills are the body's first content, in its measure. */}
          {strip ? (
            <div className="pn-embedded-head" data-testid="panel-embedded-head">
              <div className="pn-embedded-head__pills" data-testid="panel-controls">
                {strip}
              </div>
            </div>
          ) : null}
          {/* The session's forms-waiting chip and live reading ride the strip. */}
          {embedded.kindSlot && isTerminal && !isTombstone && !oneSurface
            ? createPortal(
                <PendingFormsBanner
                  variant="chip"
                  sessionId={detail.id}
                  onResume={props.liveness !== 'live' ? props.onResumeSession : undefined}
                  resuming={props.resumingSession}
                />,
                embedded.kindSlot,
              )
            : null}
          {embedded.statsSlot && isTerminal && props.sessionContextSurface
            ? createPortal(props.sessionContextSurface, embedded.statsSlot)
            : null}
        </>
      ) : phonePage ? null : controlBand}

      {/* The error boundary wraps the BODY only: header, tabs and footer stay
          live so close, expand and Esc keep working through a failed render.
          TWO layers, honestly distinct: the `error` PROP is the caller
          reporting a data failure; CatchBoundary is the REAL
          componentDidCatch for a body that throws while rendering — until
          it existed, "never white-screens" was a comment, not a mechanism
          (Surface Audit). */}
      {error ? (
        <ErrorBody errorText={error} onRetry={props.onRetry} />
      ) : loading ? (
        <LoadingBody />
      ) : (
        <CatchBoundary label={`${config.label.toLowerCase()} body`}>
          {/* THE CONFLICT AND REFUSAL CARDS RIDE IN THE BODY, never the
              header — a card carrying a cause, an aftermath and two real
              moves cannot live in a 30px row. `AuthoringHost` renders nothing
              at all while the save is clean, so this costs the body no height
              in the ordinary case. */}
          <AuthoringHost save={save}>
            {/* NOT OVER A BODY THAT OWNS ITS HEIGHT ON A PHONE (`bodyOwnsBottom`):
                the block took the top of a session's transcript and terminal,
                above the surface row that is the page's header there. */}
            {tab === "content" && !isTombstone && config.mcpEquipment && !props.omitConnectors && !(oneSurface && bodyOwnsBottom) && <McpEquipment key={detail.id} targetId={detail.id} />}
            {/*
              ATTACHMENTS RIDE IN THE CONTENT BODY — not in a fifth tab. D3
              fixes the panel at four tabs for every kind (user ruling
              2026-08-01), and the content body is the one region allowed to
              vary. The element is BUILT here rather than inside each
              archetype arm so it is genuinely kind-agnostic: one construction
              serves task, doc, work_session and every custom kind, and no
              future archetype can forget to include it.

              THREE EXCLUSIONS, all structural, none a kind check, and two of
              them now ride ONE predicate (`bodyOwnsBottom`, above): a tombstone
              shows only its tombstone, and every other exclusion is the same
              question — does anything belong between this body and the panel's
              bottom edge? The terminal archetype answers no (a live PTY canvas
              with a strip stapled under it is not a design, it is a leak), and
              so does any declared `composition`: 'chat' ends at its composer,
              where the ＋ already owns attach, and 'frame' is a viewport the
              panel exists to fill.

              PLACEMENT is the body's (2026-08-16 addendum): the subtree
              archetype consumes the slot inside its description block; every
              other archetype keeps today's placement, after the body. One
              structural boolean, beside the three exclusions above.
            */}
            {(() => {
              /* THE ATTACH PALETTE (task 01a0cfb0): registry rows, so only a
                 kind that declares `panel.attachPalette` gets one. Its links
                 are read off this anchor's own edges, drawn as tiles in the
                 strip (minus the edge types a block owns, e.g. `remembers`),
                 and kept out of LINKED/RUNS by edge id. */
              const paletteRows = config.panel.attachPalette ?? [];
              const port = props.attachments;
              const allLinks = paletteRows.length > 0 ? paletteLinks(detail, paletteRows) : [];
              const tiles = stripLinks(allLinks, config.panel.blocks);
              const stripEdgeIds = new Set(tiles.map((link) => link.edgeId));
              const paletteOn = paletteRows.length > 0 && Boolean(port?.search && port?.link)
                && detail.capabilities.canLink;
              const renderPalette = paletteOn
                ? (attachChip: ReactNode) => (
                    <AttachPalette
                      anchorId={detail.id}
                      rows={paletteRows}
                      linkedIds={new Set(allLinks.map((link) => link.peer.id))}
                      links={allLinks}
                      search={(kind, text) => port!.search!(kind, text)}
                      link={(row, peer) => port!.link!(
                        row.direction === 'outgoing'
                          ? { srcId: detail.id, dstId: peer.id, type: row.edgeType }
                          : { srcId: peer.id, dstId: detail.id, type: row.edgeType },
                      )}
                      createFor={(row) => {
                        if (row.create === 'composer') {
                          const authoring = props.memoryAuthoring;
                          return authoring && !authoring.refusal ? () => authoring.onAdd() : undefined;
                        }
                        if (row.create === 'attached' && port?.createAttached && row.direction === 'incoming') {
                          return async (title: string) => {
                            const id = await port.createAttached!(
                              row.kind,
                              detail.id,
                              title || `Untitled ${getKind(row.kind).label.toLowerCase()}`,
                              row.edgeType,
                            );
                            props.onAttachmentUploaded?.();
                            props.onOpenEntity?.(id);
                          };
                        }
                        return undefined;
                      }}
                      onLinked={props.onAttachmentUploaded}
                      attachChip={attachChip}
                    />
                  )
                : undefined;
              const attachmentSlot =
                tab === 'content' && !isTombstone && !bodyOwnsBottom && !phoneReader ? (
                  <AttachmentStrip
                    anchorId={detail.id}
                    files={attachedFiles(detail)}
                    downloadHref={props.attachments?.downloadHref}
                    startUpload={props.attachments?.startUpload}
                    projectFolder={props.attachments?.projectFolder}
                    /* Create a blank drawing attached HERE, then open it — a
                       canvas nobody is looking at is not what "add a drawing"
                       means. The refetch is `onAttachmentUploaded`, the same
                       one an upload and a detach share, because all three
                       change the same thing: this anchor's `attached_to`
                       edges. */
                    createDrawing={props.attachments?.createDrawing ? async () => {
                      const id = await props.attachments!.createDrawing!(detail.id, 'Untitled drawing');
                      props.onAttachmentUploaded?.();
                      props.onOpenEntity?.(id);
                    } : undefined}
                    onUploaded={props.onAttachmentUploaded}
                    onDetach={props.attachments?.detach}
                    /* A detach and an upload change the SAME thing — the
                       anchor's `attached_to` edges — so they share one
                       refetch, and a host cannot wire adding without also
                       wiring removing. */
                    onDetached={props.onAttachmentUploaded}
                    linked={tiles}
                    onOpenEntity={props.onOpenEntity}
                    palette={renderPalette}
                  />
                ) : null;
              const bodyConsumesSlot = config.panel.archetype === 'subtree';
              /* THE RAIL'S RELATIONS (PR3): registry rows, read only on the
                 two-column page, written through the same link port as the
                 palette. Their edges are the rail's there, so LINKED skips
                 them by edge id, the way it skips the strip's tiles. */
              const relationRows = twoColumn ? config.panel.railRelations ?? [] : [];
              const relationEdgeIds = relationRows.flatMap((row) =>
                relationLinks(detail, row).map((link) => link.edgeId),
              );
              const bodySkipEdgeIds =
                relationEdgeIds.length > 0
                  ? new Set([...(attachmentSlot ? stripEdgeIds : []), ...relationEdgeIds])
                  : attachmentSlot
                    ? stripEdgeIds
                    : undefined;
              const railTail =
                relationRows.length > 0 ? (
                  <RailRelations
                    detail={detail}
                    rows={relationRows}
                    port={
                      port?.search && port.link
                        ? {
                            search: (kind, text) => port.search!(kind, text),
                            link: (input) => port.link!(input),
                            unlink: (edgeId) => port.detach(edgeId),
                          }
                        : null
                    }
                    refusal={detail.capabilities.canLink ? null : 'The node refuses new links on this task'}
                    onChanged={props.onAttachmentUploaded}
                    onOpenEntity={props.onOpenEntity}
                  />
                ) : null;
              /* ATTENTION HISTORY IS NO LONGER HERE. It was a section in this
                 body for every archetype that could take one, with a second
                 mount on the Connections tab for the ones that could not — two
                 homes, one invariant, and a test whose whole job was proving no
                 kind got both. The dock retired the pair: it is panel chrome
                 now, rendered once below the body, so it is on screen at every
                 scroll offset, on every tab, for every kind. See the mount
                 above the footer. */
              return (
                <>
                  <PanelBody
                    {...props}
                    detail={detail}
                    tab={tab}
                    save={save}
                    surfaceSlot={embedded ? embedded.kindSlot : surfaceSlot}
                    barSlot={embedded ? embedded.kindSlot : barHasRoom ? surfaceSlot : null}
                    attachmentSlot={bodyConsumesSlot ? attachmentSlot : null}
                    stripEdgeIds={bodySkipEdgeIds}
                    onSelectTab={selectTab}
                    subtreeLayout={twoColumn ? 'two-column' : phonePage ? 'phone' : undefined}
                    railSlot={phonePage ? controlBand : railStrip}
                    railTailSlot={railTail}
                    formsBanner={oneSurface ? formsBanner : null}
                    merge={merge}
                  />
                  {bodyConsumesSlot ? null : attachmentSlot}
                  {/* Not under a terminal: it owns the screen down to its
                      composer dock, so this would sit below the dock, out of
                      reach. The session draws a Messages door in its own row.
                      Not under a phone doc either: it reads full screen
                      (`phoneReader`). */}
                  {bodyConsumesSlot || isTerminal || phoneReader ? null : props.beforeLinked}
                </>
              );
            })()}
          </AuthoringHost>
        </CatchBoundary>
      )}

      {/* USER RULING 2026-07-31 — "terminal all the way, till the component
          bottom." The footer is the last strip between the canvas and the
          panel edge, so terminal panels do without it. It stays for every
          other archetype: the reading it carries (presence · author · version)
          is honest chrome for a document, and only the terminal has a primary
          surface whose whole value is the pixels this row was taking.
          A declared `composition` joins the exclusion for the same structural
          reason: a conversation ends at its composer and an artifact frame ends
          at the panel edge, not at a chrome strip below either. */}
      {bodyOwnsBottom || phoneReader || embedded?.omitFooter ? null : (
        <PanelFooter
          detail={detail}
          presenceHollowReason={reasons.presenceHollow}
          versionHistoryReason={reasons.versionHistory}
        />
      )}
    </section>
  );

}

/**
 * A record New just created at once (`createInstant: 'title'`) lands with its
 * title selected (Kalai, 2026-10-07: "the new task detail screen, with the
 * title selected"). True from the render that first sees it, and for the rest
 * of this panel's life on that record; the effect spends the registry's
 * arrival and records the version it arrived at, which the abandoned sweep
 * compares against. Asked of registry data, never of a kind name (§15.2).
 */
function useTitleArrival(detail: EntityDetail | null): boolean {
  const id = detail?.id ?? null;
  const fresh = detail !== null && getKind(detail.kind).createInstant === 'title' && isFreshArrival(detail.id);
  const [arrivedId, setArrivedId] = useState<string | null>(null);
  const version = detail?.version ?? null;
  useEffect(() => {
    if (!fresh || id === null) return;
    noteFreshArrived(id, version);
    setArrivedId(id);
    // Spent once, at the version it arrived with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh, id]);
  return id !== null && (fresh || arrivedId === id);
}

/**
 * The embedded host's title bar text (Subhang, round 5): one line, the full
 * title in its tooltip; double-click renames inline through the panel's save
 * flow — the same path as ⋯ Rename. Enter saves, Escape cancels.
 *
 * ON ARRIVAL (a record New just created) it starts as the field, its
 * placeholder title selected, so typing names it. While it is a field the tab
 * follows what is typed (`setLiveTitle`), the abandoned sweep hears whether it
 * is still untitled, and a name typed but never entered is saved when the
 * field goes (the tab closed under it) rather than lost.
 *
 * LIVE (the two-column page, task 01a1163a): the field IS the title at rest —
 * no double-click, styled as the title until it has focus. It follows the
 * saved title until typed in, commits on Enter or blur, and Enter then hands
 * the caret on (`onEnter`), the way the doc's title hands it to the body.
 */
function EmbeddedTitle({
  entityId,
  title,
  byline,
  editable,
  arrival = false,
  live = false,
  onEnter,
  onCommit,
}: {
  entityId: string;
  title: string;
  byline: string;
  editable: boolean;
  arrival?: boolean;
  live?: boolean;
  onEnter?: () => void;
  onCommit: (title: string) => Promise<void>;
}) {
  const [draft, setDraftState] = useState<string | null>(() => (arrival ? title : null));
  const committing = useRef(false);
  const field = useRef<HTMLInputElement | null>(null);
  const pending = useRef<{ draft: string | null; title: string; onCommit: typeof onCommit }>({ draft, title, onCommit });
  pending.current = { draft, title, onCommit };

  const setDraft = (next: string | null) => {
    setDraftState(next);
    if (next === null) {
      clearLiveTitle(entityId);
      return;
    }
    setLiveTitle(entityId, next.trim() === '' ? title : next);
    const created = freshDocTitle(entityId);
    noteFreshDocEmpty(entityId, next.trim() === '' || next.trim() === created);
  };

  useEffect(() => {
    if (arrival) field.current?.select();
    return () => {
      clearLiveTitle(entityId);
      const { draft: left, title: saved, onCommit: commitLeft } = pending.current;
      const next = left?.trim() ?? '';
      if (!committing.current && next !== '' && next !== saved) void commitLeft(next);
    };
    // Mount and unmount only: the selection is the arrival's, once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (draft === null && !live) {
    return (
      <span
        className="pn-embedded-title"
        title={`${title}\n${byline}${editable ? '\nDouble-click to rename' : ''}`}
        data-testid="panel-embedded-title"
        onDoubleClick={editable ? () => setDraft(title) : undefined}
      >
        {title}
      </span>
    );
  }
  const commit = () => {
    if (committing.current || draft === null) return;
    const next = draft.trim();
    if (next === '' || next === title) {
      setDraft(null);
      return;
    }
    committing.current = true;
    void onCommit(next).finally(() => {
      committing.current = false;
      setDraft(null);
    });
  };
  return (
    <input
      ref={field}
      className={live ? 'pn-embedded-title pn-embedded-title--live' : 'pn-embedded-title pn-embedded-title--editing'}
      aria-label={live ? 'Title' : 'Rename'}
      data-testid="panel-embedded-title-input"
      /* A live field does not take the caret on every open — only a record
         that just arrived, whose placeholder is there to be typed over. */
      autoFocus={!live || arrival}
      value={draft ?? title}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          onEnter?.();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
          if (live) e.currentTarget.blur();
        }
      }}
      onBlur={commit}
    />
  );
}

/**
 * Enter in the title carries on into the description (two-column page). The
 * description opens as its editor when empty — a new task's — and otherwise
 * reads until asked, so a read stance is asked first and the field focused on
 * the next frame, once it exists.
 */
function focusDescription(panel: HTMLElement | null): void {
  const block = panel?.querySelector<HTMLElement>('[data-testid="task-description-editor"]');
  if (!block) return;
  // The page's rich editor is always mounted: the caret goes straight in.
  const rich = block.querySelector<HTMLElement>('[data-testid="doc-rich"]');
  if (rich) {
    rich.focus();
    return;
  }
  const field = () => block.querySelector<HTMLTextAreaElement>('textarea');
  const now = field();
  if (now) {
    now.focus();
    return;
  }
  block.querySelector<HTMLButtonElement>('[data-testid="task-description-stance"]')?.click();
  requestAnimationFrame(() => field()?.focus());
}

/**
 * Rename in an embedded host's ⋯ menu: a row that turns into a title input.
 * Enter commits through the panel's save flow; Escape cancels.
 */
function EmbeddedRenameItem({ title, onCommit }: { title: string; onCommit: (title: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  /* Enter commits and unmounts the input, which can also fire blur: one commit. */
  const committing = useRef(false);
  if (draft === null) {
    return (
      <button
        type="button"
        className="pn-overflow__item"
        role="menuitem"
        data-testid="panel-rename"
        onClick={() => setDraft(title)}
      >
        Rename
      </button>
    );
  }
  const commit = () => {
    if (committing.current) return;
    const next = draft.trim();
    if (next === '' || next === title) {
      setDraft(null);
      return;
    }
    committing.current = true;
    void onCommit(next).finally(() => {
      committing.current = false;
      setDraft(null);
    });
  };
  return (
    <input
      className="pn-overflow__rename"
      aria-label="Rename"
      data-testid="panel-rename-input"
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
        }
      }}
      onBlur={commit}
    />
  );
}

/**
 * The save refusal rendered as ONE sentence, in the cause—remedy voice every
 * `toReason()` consumer splits back apart. It reads the same in the title
 * lock, the description editor and the acceptance boxes because there is one
 * expression rather than three copies of it.
 */
function refusalSentence(save: TaskSaveHandle): string | undefined {
  return save.unavailable
    ? `${save.unavailable.cause} — ${save.unavailable.remedy}`
    : undefined;
}

function PanelBody(
  props: EntityDetailPanelProps & {
    detail: EntityDetail;
    tab: PanelTab;
    save: TaskSaveHandle;
    /** The panel bar's slot node for the terminal/chat switch. Null elsewhere. */
    surfaceSlot?: HTMLElement | null;
    /** The SAME node, offered to a `composition: 'frame'` body only when the bar
        has room for its controls — see `barHasRoom`. Null ⇒ draw them in place. */
    barSlot?: HTMLElement | null;
    /** The attachment tiles, built by the panel; the subtree body places them
        inside its description block. Null for every other archetype. */
    attachmentSlot?: ReactNode;
    /** Edges the strip draws as entity tiles; the subtree body skips them. */
    stripEdgeIds?: ReadonlySet<string>;
    /** The panel's own tab switch, for a body that links to another tab. */
    onSelectTab?: (tab: PanelTab) => void;
    /** The panel's verdict on `panel.layout` for this host and tab. */
    subtreeLayout?: SubtreeBodyProps['layout'];
    /** The phone's chips or the workspace's property rows. */
    railSlot?: ReactNode;
    /** Rail rows after the facts (the relations), two-column only. */
    railTailSlot?: ReactNode;
    /** The phone's pending-forms banner, for the session body to draw. */
    formsBanner?: ReactNode;
    /** The bar's merge confirmation. */
    merge?: MergeDoor;
  },
) {
  const { detail, tab, reasons, onOpenEntity, save } = props;
  const config = getKind(detail.kind);
  const saveRefusal = refusalSentence(save);
  const startUpload = props.attachments?.startUpload;

  if (tab === 'discussion') {
    /*
     * ONE CONVERSATION SURFACE, host-composed. The tab's own renderer and
     * composer are gone: they read `messages.list` (the `anchored` predicate
     * alone) and did not page, which made the always-visible reading a strict
     * subset of the one behind the Chat chip.
     *
     * NO FALLBACK RENDERER. A host that forgets this prop gets the same honest
     * alert every other seam-backed surface uses, and `panel-host-wiring.test.ts`
     * fails the build before it can ship. A second renderer kept "just in case"
     * is how the two readings diverged in the first place.
     */
    return props.discussionSurface ?? (
      <p className="pn-surface-host-missing" role="alert">
        This entity&rsquo;s Messages surface is unavailable in this view.
      </p>
    );
  }
  if (tab === 'connections') {
    return (
      <>
        <ConnectionsTab
          detail={detail}
          connections={props.connections}
          onOpenEntity={onOpenEntity}
          /* The message summary row's way to the messages themselves. */
          onOpenDiscussion={props.onSelectTab ? () => props.onSelectTab?.('discussion') : undefined}
          /* The SAME surface the session's Graph chip renders, offered here for
             every kind — see the tab's docblock. (The old comment here claimed
             "sessions never reach this arm"; they do, and always did — this
             body has no early return for the terminal archetype, and every host
             passes `graphSurface` unconditionally. So a session has two
             entrances to one canvas. Left as-is: it is pre-existing and closing
             it is a ruling about the session chip row, not about tab order.) */
          graph={props.graphSurface}
          /* Only a session has a launch: the terminal archetype, by registry data. */
          launchContext={config.panel.archetype === 'terminal' ? props.launchContextSurface : undefined}
          taskAccess={props.taskAccessSection}
          crossSpaceRefs={detail.deletedAt ? undefined : props.crossSpaceRefsSurface}
          /* The authored selection header, for the kinds that can carry one —
             asked of the domain, never spelled here (§15.2). A tombstone has
             nothing left to select. */
          header={
            headerAuthorable(detail.kind) && !detail.deletedAt ? (
              <HeaderSection detail={detail} commands={props.commands} onSaved={props.onSaved} />
            ) : undefined
          }
        />
      </>
    );
  }

  // Content. A deleted entity keeps its chrome and its place; only the body
  // becomes the tombstone, because references to it must stay resolvable.
  if (detail.deletedAt) {
    return (
      <TombstoneBody
        deletedBy={detail.createdBy}
        canRestore={detail.capabilities.canDelete}
        onRestore={props.onRestore}
        restoreUnavailableReason={
          detail.capabilities.canDelete && !props.onRestore
            ? 'restoring is not wired on this surface'
            : undefined
        }
      />
    );
  }

  /**
   * THE ONLY PER-KIND SWITCH IN THE PANEL — and it is on ARCHETYPE, a
   * registry field, not on kind. Fifteen kinds, six archetypes, one switch.
   */
  if (config.panel.archetype === 'terminal') {
    const interactionProfile = (
      detail.content as unknown as {
        interactionProfile?: WorkSessionInteractionProfileProjection | null;
      }
    ).interactionProfile ?? null;
    return (
      <WorkSessionContent
        sessionId={detail.id}
        viewerMemberId={props.viewerMemberId}
        profile={interactionProfile}
        boot={bootingSessionOf(detail)}
        requestedSurface={props.contentSurface}
        onSurfaceChange={props.onContentSurfaceChange}
        switchSlot={props.surfaceSlot}
        belowSwitch={props.formsBanner}
        terminal={
          /*
           * THE "transcript ↗" CHIP BECOMES REAL HERE.
           *
           * `TerminalBody` has drawn that chip on every exited session since it
           * was written, and no host ever supplied `onOpenTranscript` — an
           * ENABLED button with `onClick={undefined}`, which is exactly the
           * enabled-inert control this panel's honesty rules ban everywhere
           * else. It could not be supplied before now: there was no transcript
           * surface to open, and an exited session's own words were reachable
           * only by digging through the Debug journal.
           *
           * Opening it is just selecting the surface. The host already
           * round-trips that choice back as `requestedSurface` — the same path,
           * in the other direction, as the conversation surface's own way back
           * to the terminal.
           */
          <TerminalBody
            detail={detail}
            serverBaseUrl={props.serverBaseUrl}
            liveness={props.liveness ?? 'unknown'}
            streaming={props.streaming}
            needsAttention={props.needsAttention}
            /* `handoffs`, the two share reasons and `onOpenEntity` are no
               longer passed: `TerminalBody` stopped accepting them when the
               session-details drawer was removed (user ruling 2026-08-19).
               They are still read here for the rest of the panel. */
            livenessLabel={config.list.liveTreatment?.(props.liveness ?? 'unknown').label}
            livenessReason={config.list.liveTreatment?.(props.liveness ?? 'unknown').reason}
            {...(props.sessionStatsSurface
              ? { statsSurface: props.sessionStatsSurface }
              : {})}
            {...(props.onContentSurfaceChange
              ? { onOpenTranscript: () => props.onContentSurfaceChange?.('transcript') }
              : {})}
            {...(props.onResumeSession ? { onResume: props.onResumeSession } : {})}
            {...(props.resumingSession ? { resuming: props.resumingSession } : {})}
            {...(props.onMarkSessionExited
              ? { onMarkExited: props.onMarkSessionExited }
              : {})}
            {...(props.onSessionVerb ? { onSessionVerb: props.onSessionVerb } : {})}
            {...(props.actorNameOf ? { actorName: props.actorNameOf } : {})}
          />
        }
        transcript={props.conversationSurface ?? (
          /* Surface-generic on purpose: the slot is composed by the host and
             its occupant is a registry decision, so this copy must stay true
             whichever surface a host forgot to wire. */
          <p className="pn-surface-host-missing" role="alert">
            This session&rsquo;s conversation surface is unavailable in this view.
          </p>
        )}
        debug={props.debugSurface ?? (
          <p className="pn-surface-host-missing" role="alert">
            The debug journal host is unavailable in this view.
          </p>
        )}
        git={props.gitSurface ?? (
          <p className="pn-surface-host-missing" role="alert">
            The session git host is unavailable in this view.
          </p>
        )}
        changes={props.changesSurface ?? (
          <p className="pn-surface-host-missing" role="alert">
            The session changes host is unavailable in this view.
          </p>
        )}
        graph={props.graphSurface ?? (
          <p className="pn-surface-host-missing" role="alert">
            The session graph host is unavailable in this view.
          </p>
        )}
        launchContext={props.launchContextSurface ?? (
          <p className="pn-surface-host-missing" role="alert">
            The session launch context host is unavailable in this view.
          </p>
        )}
      />
    );
  }

  /* The four remaining archetype arms (Surface Audit 2026-07-29: five
     finished bodies had ZERO importers — the switch was the unowned edit).
     Same law as the terminal arm: ARCHETYPE, a registry field, never kind. */
  if (config.panel.archetype === 'subtree') {
    const twoColumn = props.subtreeLayout === 'two-column';
    return (
      <SubtreeBody
        detail={detail}
        blocks={config.panel.blocks}
        livenessOf={props.livenessOf}
        onOpenEntity={onOpenEntity}
        memoryAuthoring={props.memoryAuthoring}
        membershipAuthoring={props.membershipAuthoring}
        descriptionDraft={typeof save.edits.description === 'string' ? save.edits.description : undefined}
        onDescriptionChange={
          save.unavailable ? undefined : (description) => save.edit({ description })
        }
        onDescriptionCommit={save.unavailable ? undefined : () => void save.save()}
        descriptionUnavailableReason={saveRefusal}
        criteriaDraft={save.edits.acceptanceCriteria}
        onCriteriaChange={
          save.unavailable
            ? undefined
            : twoColumn
              /* The two-column checklist writes each gesture — see
                 `PanelConfig.layout` — under the same version guard. */
              ? (acceptanceCriteria) => void save.commitNow({ acceptanceCriteria })
              : (acceptanceCriteria) => save.edit({ acceptanceCriteria })
        }
        criteriaUnavailableReason={saveRefusal}
        layout={props.subtreeLayout}
        rail={props.railSlot}
        railTail={props.railTailSlot}
        /* The page reads top to bottom into its conversation; the Messages
           section draws the same surface for every other host and tab. */
        activity={twoColumn ? props.discussionSurface : undefined}
        onPointsChange={
          twoColumn && !save.unavailable
            ? (pointsEstimate) => void save.commitNow({ pointsEstimate })
            : undefined
        }
        gitSection={config.panel.gitSection ? props.taskGitSection : undefined}
        accessSection={props.taskAccessSection}
        skillOptions={props.skillOptions}
        /* Same binding as the Discussion composer and the doc editor: the
           anchor is this entity, so a file inserted into the description is
           also a listed attachment on the same record. */
        attach={startUpload ? (file: File) => startUpload(file, detail.id) : undefined}
        onAttached={props.onAttachmentUploaded}
        attachmentSlot={props.attachmentSlot}
        stripEdgeIds={props.stripEdgeIds}
        beforeLinked={props.beforeLinked}
        descriptionSlot={
          twoColumn ? (
            /* THE PAGE'S PROSE RIDES THE DOC SAVE FLOW (PR2 of task 01a1163a):
               one rich editor, always mounted, autosaving through
               `patchTask` — the same editor and the same save path as a doc,
               not a second one. The stacked body keeps its stance editor on
               this panel's own save bar. */
            <TaskDescription
              key={detail.id}
              detail={detail}
              commands={props.commands ?? null}
              editRefusal={config.panel.capabilityReasons?.canEdit}
              onSaved={props.onSaved}
              onReload={props.onReloadDetail}
              fileHref={props.attachments?.downloadHref}
              attach={startUpload ? (file: File) => startUpload(file, detail.id) : undefined}
              onAttached={props.onAttachmentUploaded}
              skillOptions={props.skillOptions}
              attachmentSlot={props.attachmentSlot}
            />
          ) : undefined
        }
      />
    );
  }
  if (config.panel.archetype === 'reader') {
    /* T5-3 MOUNT: the reader archetype is read AND write. `ReaderSurface`
       holds the doc save handle (a hook, so it cannot live in this switch) and
       renders ReaderBody or DocEditor depending on stance. Absent `commands`
       ⇒ Edit is disabled-with-reason, which is the pre-mount behaviour
       preserved rather than a new dead control. */
    return (
      <ReaderSurface
        detail={detail}
        blocks={config.panel.blocks ?? []}
        historyUnavailableReason={reasons.versionHistory}
        onOpenEntity={onOpenEntity}
        commands={props.commands ?? null}
        onSaved={props.onSaved}
        onReloadDetail={props.onReloadDetail}
        /* THE SAME RESOLVER THE STRIP USES, and deliberately the same one: a
           file the strip can download is a file the document can show inline.
           Absent host port ⇒ absent here ⇒ `Markdown` states each internal
           image rather than guessing a transport path. */
        fileHref={props.attachments?.downloadHref}
        /* The anchor is bound HERE so `doc-edit/` never learns which entity it
           is uploading against — and it is the document's own id, so an
           inserted image is also a listed attachment on the same record. */
        attach={
          startUpload ? (file: File) => startUpload(file, detail.id) : undefined
        }
        onAttached={props.onAttachmentUploaded}
        /* `DocEditor`/`DocSplitView` have threaded `skillOptions` since the
           lift; this is the panel host finally supplying the data. Absent ⇒
           `/` types plain text in the source, which is what it did before. */
        skillOptions={props.skillOptions}
        /* Embedded (Workspace): the reader's Edit / Download ride the host's
           action strip instead of a toolbar row above the document. */
        {...(props.embeddedChrome
          ? {
              toolbarSlot: props.embeddedChrome.kindSlot,
              outlineSlot: props.embeddedChrome.outlineSlot ?? null,
              titleSlot: props.embeddedChrome.titleSlot ?? null,
              ...(props.embeddedChrome.kindRestSlot !== undefined ? { toolbarRestSlot: props.embeddedChrome.kindRestSlot } : {}),
              ...(props.embeddedChrome.titleOnce ? { titleOnce: true } : {}),
            }
          : {})}
      />
    );
  }
  if (config.panel.archetype === 'conversation') {
    /*
     * THE BODY IS THE CONVERSATION AND NOTHING ELSE (chat as an entity).
     *
     * The hub arm below renders front-door regions and hangs the feed beneath
     * them, which is right for a channel and wrong for a chat: a chat's title
     * is generated from its first turn and its content arm is literally
     * `{ kind: 'chat' }`, so anything drawn above the transcript would be a
     * header repeating the first bubble.
     *
     * `composition: 'chat'` on the same row is what removes the strip and the
     * footer below — the body ends at its composer,
     * whose ＋ already owns attach.
     *
     * The missing-host alert is the terminal arm's honesty, kept: every host
     * wires the slot through `conversationSurfaceFor`, so this is the tripwire
     * for the next one that forgets rather than a panel that silently renders
     * an empty box where a conversation should be.
     */
    return props.conversationSurface ? (
      <div className="pn-conversation-body">{props.conversationSurface}</div>
    ) : (
      <p className="pn-surface-host-missing" role="alert">
        This conversation is unavailable in this view.
      </p>
    );
  }
  if (config.panel.archetype === 'hub') {
    /*
     * THE HUB'S REDIRECT CAME HOME (user ruling 2026-08-01).
     *
     * HubBody's thesis was "content is the front door, never the feed", and it
     * ended with a note pointing at the surface that DID render the feed. That
     * surface was the rail's channel screen. Channels now live in the Entity
     * List Panel and open HERE, so the note would point at nothing and the
     * front door would be the only room in the house.
     *
     * So when the host supplies a feed, the hub renders its front-door regions
     * AND the live feed beneath them. When it does not, HubBody is unchanged —
     * a hub kind with no feed host still gets exactly what it always got.
     * `conversationSurface` is the same prop the terminal arm consumes: one host slot
     * for "the live conversation for this entity", not a second channel-shaped
     * one.
     */
    return (
      <>
        <HubBody
          detail={detail}
          blocks={config.panel.blocks ?? []}
          messages={props.messages}
          hasFeed={props.conversationSurface != null}
          onOpenEntity={onOpenEntity}
        />
        {props.conversationSurface ? (
          <div className="pn-hub-feed">{props.conversationSurface}</div>
        ) : (
          /* The terminal arm's honesty, extended here: a hub without a feed
             host used to render NOTHING below the front door — a channel you
             could neither read nor post to, with no sign anything was missing.
             All hosts now wire the slot via `conversationSurfaceFor`, so this alert is
             the tripwire for the next host that forgets. */
          <p className="pn-surface-host-missing" role="alert">
            This channel&rsquo;s conversation surface is unavailable in this view.
          </p>
        )}
      </>
    );
  }
  if (config.panel.archetype === 'profile') {
    const patchEntity = props.commands?.patchEntity;
    return (
      <ProfileBody
        detail={detail}
        blocks={config.panel.blocks ?? []}
        livenessOf={props.livenessOf}
        onOpenEntity={onOpenEntity}
        memoryAuthoring={props.memoryAuthoring}
        onMarkMemory={props.onMarkMemory}
        skillEquipment={<SkillEquipment detail={detail} port={props.commands?.skills} onOpenEntity={onOpenEntity} />}
        onPickBot={patchEntity ? async (avatar) => {
          props.onSaved?.(await patchEntity(detail.id, entityPatchInput({ content: { avatar } }, detail.version)));
        } : undefined}
      />
    );
  }

  if (config.panel.archetype === 'scripted') return <ToolBody detail={detail} port={props.commands?.tools} onOpenSession={props.onOpenToolSession} />;

  if (config.panel.archetype === 'equipment') return <SkillBody detail={detail} port={props.commands?.skills} onOpenEntity={onOpenEntity} />;

  if (config.panel.archetype === 'governed') {
    return (
      <GovernedWithRecord
        detail={detail}
        blocks={config.panel.blocks ?? []}
        port={props.projectRecords ?? null}
        livenessOf={props.livenessOf}
        onOpenEntity={onOpenEntity}
      />
    );
  }
  /*
   * THE MACHINE ARM (Containers P0, Design §13.2).
   *
   * `liveness` and NOT `detail.content` — R-UI-5. The prop is already threaded
   * to this component for the terminal arm, and it is the SAME seam verdict:
   * a container's runtime is probed the way a session's PTY is. Passing the
   * recorded status here instead would make the LIVE dot a second rendering of
   * the pill sitting next to it, which is precisely the ghost the two-source
   * law exists to expose.
   *
   * REMOVING THIS ARM is lane D's negative control: `MachineBody` stops
   * mounting and `GenericBody` renders in its place, because the chain falls
   * through. That is what proves the fallback is real rather than assumed.
   */
  if (config.panel.archetype === 'machine') {
    return (
      <MachineBody
        detail={detail}
        {...(props.liveness ? { liveness: props.liveness } : {})}
      />
    );
  }
  if (config.panel.archetype === 'restricted') {
    return (
      <RestrictedBody
        detail={detail}
        blocks={config.panel.blocks ?? []}
        onOpenEntity={onOpenEntity}
      />
    );
  }

  return (
    <GenericBody
      detail={detail}
      blocks={config.panel.blocks ?? DEFAULT_BLOCKS}
      onOpenEntity={onOpenEntity}
      serverBaseUrl={props.serverBaseUrl}
      /* The panel bar's end slot, for a block whose controls belong to the bar
         rather than to a row above itself — `composition: 'frame'`. Null for
         every other kind AND for a panel too narrow to seat them (`barHasRoom`),
         and a block that gets null renders its controls in place — so this is an
         ARRANGEMENT and never a requirement. */
      barSlot={props.barSlot}
      storySurface={props.storySurface}
      /* The canvas body's messages section — the Messages tab it no longer
         has, mounted as the SAME host-composed surface (task 01a101c5). */
      messagesSurface={config.panel.composition === 'canvas' ? props.discussionSurface : undefined}
      commands={props.commands}
      merge={props.merge}
      onSaved={props.onSaved}
      downloadHref={props.attachments?.downloadHref}
      membership={props.membershipAuthoring}
      /* The membership block's member TILES (user ruling 2026-08-13): a
         collection's items draw the kind's own list tile, so they need a
         list-shaped host. `ControlHost` is a STRUCTURAL SUBSET of
         `EntityListPanelProps` (the EntityControls reasoning, reused), so the
         panel's own control-strip host doubles as the tile host with no
         adapter. `kind` here is nominal — the block re-points it per row. */
      membersHost={{
        kind: detail.kind,
        rowsFor: () => [],
        ctx: props.ctx,
        ...(props.controls ?? {}),
        ...(props.livenessOf ? { livenessOf: props.livenessOf } : {}),
        ...(props.launch ? { launch: props.launch } : {}),
        ...(props.linkedPullRequestsOf
          ? { linkedPullRequestsOf: props.linkedPullRequestsOf }
          : {}),
        ...(onOpenEntity ? { onSelect: onOpenEntity } : {}),
      }}
    />
  );
}

/**
 * THE MESSAGES TAB'S COUNT — the server's trigger-owned `counters.messages`,
 * not the length of whatever `messages.list` page the host happens to hold.
 *
 * The loaded list is a PAGE: absent until something pulls it (so the tab drew
 * no number at all), and short of the total whenever the thread is longer
 * than one page. The counter is on every detail read and moves with
 * `counter.changed`. The loaded length only wins when it is larger — a post
 * that has landed locally before its counter event has.
 */
export function countMessages(detail: EntityDetail, messages?: readonly unknown[]): number {
  const counted = typeof detail.counters?.messages === 'number' ? detail.counters.messages : 0;
  return Math.max(counted, messages?.length ?? 0);
}

/** Exported for the phone's action menu, which must show the SAME number the
    tab strip shows on a desktop — two derivations of one count is how the two
    surfaces start disagreeing about the same entity. */
export function countConnections(detail: EntityDetail, connections?: Connections): number {
  const groups = [
    ...(connections?.outgoing ?? detail.connections.outgoing),
    ...(connections?.incoming ?? detail.connections.incoming),
  ];
  /* Messages posted on or from this entity are the Discussion tab's count, not
     this one's — the Connections tab summarises them as a single row. */
  return groups.reduce(
    (n, g) =>
      n +
      g.edges.filter((e) => {
        const peer = e.source.id === detail.id ? e.target : e.source;
        return !isConversationEdge(g.type, g.direction, peer.kind);
      }).length,
    0,
  );
}
