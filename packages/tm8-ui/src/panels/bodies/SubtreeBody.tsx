import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AcceptanceCriterion, EntityDetail, EntitySummary } from '@tm8/contract';
import type { SessionLiveness } from '../../data/seam';
import type { ContentBlockRef, KindConfig, StatusSource } from '../../domain';
import { KindIcon, getKind, isProcessRecordedLive, sessionRecordOf, sessionRowWord } from '../../domain';
import { Avatar, Chip, Eyebrow, Markdown } from '../../kit';
import type { FileUploadTask } from '../../files/upload';
import { ProseField, type TriggerOption } from '../../rich-input';
import { DisabledIconControl, NOT_WIRED_REASON, toReason } from '../honesty/DisabledWithReason';
import { HollowInline } from '../honesty/HollowValue';
import {
  CollapsibleSection,
  EmptySectionsToggle,
  useEmptySectionsRevealed,
  useFoldState,
  useRegisterEmptySection,
} from './CollapsibleSection';
import { MemorySetBlock, edgesOf, type MemoryAuthoring } from './MemorySetBlock';
import { MembershipBlock, type MembershipAuthoring } from './MembershipBlock';
import { PeerRowsBlock } from './PeerRowsBlock';
import './subtree-body.css';

/**
 * THE SUBTREE ARCHETYPE BODY — T0-4 frame 2, the `task` region.
 *
 * Anatomy, in the order D48.1 rules (grid → description → ACCEPTANCE →
 * SUBTREE → RUNS → LINKED). T0-4's own anatomy frame puts the description
 * ABOVE the grid and its 12-kinds card puts it below; the two disagree inside
 * one canvas, so the ledger's order wins rather than a coin toss. ACCEPTANCE
 * sits with the description because both are the task's OWN definition; the
 * three regions after it are its relations.
 *
 * IT IS AN ARCHETYPE, NOT A KIND. Nothing here knows what a task is. Every
 * per-kind decision is answered by the REGISTRY ROW of the entity in hand:
 *
 *   · which children are child WORK and which are RUNS — a kind whose row
 *     carries a `liveTreatment` is a kind whose rows present a seam liveness
 *     verdict, which is precisely what the RUNS region is for;
 *   · whether a child is DONE — its status value appears in its own kind's
 *     `done` lifecycle tier filter (D41/D56 made those tiers contract-shaped,
 *     so this reads real query values, not a list this file remembers);
 *   · the WORD for a status — `panel.statusPill.labels`, the D22 home;
 *   · the parent's row LABEL — so the grid reads "Project ⬒ tm8-ui" for a
 *     project parent and "Task ◻ …" for a task parent with no branch.
 *
 * Member-name reads (`state.priority`, `content.description`) are the
 * GenericBody idiom — structural questions about the shape in hand, never
 * "is this a task?" — and they are what keeps §15.2's guard green.
 *
 * ACCEPTANCE was the A2 deferral (D30, D48.2) and is now drawn — the reversal
 * is RULED, in D73, not taken in a render file. The criteria ride in
 * `content.acceptanceCriteria`, which the detail read has always hydrated, so
 * the panel was showing a task with none of the conditions that decide whether
 * it is finished. It is still a STRUCTURAL read — a content shape that carries
 * no criteria member gets no region, which is how the archetype stays free of
 * "is this a task?".
 *
 * WHAT IT DOES NOT DRAW, and why that is a ruling rather than an omission:
 *   · A `＋ add child…` that silently does nothing — R7: it renders disabled
 *     with its reason until a dispatch is wired.
 */

export interface SubtreeBodyProps {
  detail: EntityDetail;
  /**
   * The GenericBody block list, accepted so the wiring is a drop-in swap.
   * CONSUMED FOR `notice` ONLY: this archetype's regions come from the
   * entity's own structure, not from block composition. A subtree row that
   * declared any other block would render nothing — so the test file asserts
   * no such row exists rather than leaving it to be noticed on screen.
   */
  blocks?: readonly ContentBlockRef[];
  /**
   * Working-set authoring for the `memory-set` section. Absent ⇒ the set is
   * read-only rather than drawing dead controls. The body raises intent only;
   * the view performs the write, exactly as on the profile archetype.
   */
  memoryAuthoring?: MemoryAuthoring | null;
  /**
   * Collection-membership authoring for the `membership` section — the same
   * intent-only split as `memoryAuthoring`. Absent ⇒ the section is read-only.
   */
  membershipAuthoring?: MembershipAuthoring | null;
  /**
   * THE VERDICT, per run row — `seam.liveness.statusOf`, handed down.
   *
   * Never derived here and never read off the record beside it: a run row's
   * `state.status` says "running" for a session whose node restarted, and
   * rendering that word is the exact lie D6 exists to forbid. `undefined`
   * means NOT MEASURED, and renders hollow — never "not running".
   */
  livenessOf?: (sessionId: string) => SessionLiveness | undefined;
  onOpenEntity?: (id: string) => void;
  /**
   * The task's GIT section (tracked PRs/commits, provenance, gate verdict) —
   * self-fetching, composed by the host like the panel's debug/git surfaces,
   * because this body is presentational and never reaches for the seam.
   */
  gitSection?: ReactNode;
  /** Host-composed access reading; no permissions are derived by this body. */
  accessSection?: ReactNode;
  /** Wired ⇒ `＋ add child…` is live; absent ⇒ it renders disabled (R7). */
  onAddChild?: () => void;
  /** Current staged value; undefined means use the persisted description. */
  descriptionDraft?: string;
  /** Present only when this task can actually be patched. */
  onDescriptionChange?: (description: string) => void;
  /**
   * Leaving the description editor (Done) commits it. Without this, Done only
   * flipped to the preview — which renders the unsaved draft, so the task
   * looked saved while the node (and any session launched on it) had none.
   */
  onDescriptionCommit?: () => void;
  descriptionUnavailableReason?: string;
  /** Staged criteria; undefined means use the persisted ones. */
  criteriaDraft?: readonly AcceptanceCriterion[];
  /**
   * Handed the WHOLE next array, never one criterion — a SHAPE choice, and
   * NOT a concurrency defence. An earlier version of this comment claimed it
   * was one ("a caller given a single flip would rebuild from a stale copy");
   * that was false. `acceptanceCriteria` is patched as a unit, so the array is
   * rebuilt either way, and the array rebuilt HERE is `criteriaDraft ??
   * persisted` — the currently-RENDERED list, which may already be stale.
   * Handing it whole only moves where the stale copy is read; it centralises
   * the rebuild, which is worth doing, and prevents nothing.
   *
   * THE ACTUAL DEFENCE is `useTaskSave`'s `expectedVersion`, captured at the
   * FIRST edit and never re-read at save time: a write that lands while the
   * boxes are being ticked becomes a 409 the user answers, not a silent
   * overwrite. See that hook's `overwrite()` for the collection-specific edge
   * it refuses.
   */
  onCriteriaChange?: (next: AcceptanceCriterion[]) => void;
  /**
   * A reason present WINS over a handler. Passing both resolves to REFUSAL —
   * never a live, clickable box wearing a refusal tooltip.
   */
  criteriaUnavailableReason?: string;
  /**
   * Skills the description's `/` can REFERENCE (R1). Absent ⇒ `/` types plain
   * text, which is what it did before a host had a seam to read them from.
   */
  skillOptions?: readonly TriggerOption[];
  /**
   * Uploads a file against THIS task and writes its reference at the caret
   * (R4). Bound by the host, so this lane never learns the anchor. Absent ⇒
   * drop and paste in the description stay inert.
   */
  attach?: (file: File) => FileUploadTask;
  /** An upload landed — the host refetches so the attachment strip updates. */
  onAttached?: () => void;
  /**
   * The attachment tiles, BUILT by `EntityDetailPanel` (so the strip stays
   * kind-agnostic and no archetype can forget it) and PLACED here, at the
   * bottom of the description block — the 2026-08-16 addendum's position.
   * Never a fold, never part of the empty set.
   */
  attachmentSlot?: ReactNode;
  /** The phone page's Messages section, drawn just above LINKED (CONTRACT §5 ruling 8). */
  beforeLinked?: ReactNode;
  /**
   * Edges the attachment strip already draws as entity tiles (the attach
   * palette's links). They are kept out of LINKED and RUNS so one link is
   * drawn once: a session the palette related to this task is a reference,
   * not one of its runs.
   */
  stripEdgeIds?: ReadonlySet<string>;
  /** Both pages fold their properties. Pinned panels keep the stacked body. */
  layout?: 'two-column' | 'phone';
  /**
   * The rail's live controls — the host's `EntityControlStrip`, built where
   * the `ControlHost` is in hand. Opaque here for the reason `gitSection` is:
   * this body is presentational and the strip is registry-driven already.
   * The phone passes its existing chip band here.
   */
  rail?: ReactNode;
  /**
   * Rail rows drawn after the facts — the host's relations ("Depends on",
   * "Blocks"), which write edges and so are built where the link port is.
   * Two-column only.
   */
  railTail?: ReactNode;
  /**
   * The entity's conversation — the host's discussion surface, the same one
   * the Messages section draws — placed LAST in the main column (form
   * 01a1164f: "activity inline at the bottom"). Two-column only; absent ⇒ no
   * section, never an empty box.
   */
  activity?: ReactNode;
  /**
   * Writes the estimate in one gesture. Absent ⇒ the rail shows the value
   * read-only (or nothing, when there is none). Two-column only.
   */
  onPointsChange?: (next: number | null) => void;
  /**
   * The description block, built by the host when it owns the prose's save
   * flow (`TaskDescription` on the doc save path). Replaces the in-body
   * stance editor; the host places `attachmentSlot` inside it. Absent ⇒ the
   * stacked body's own `DescriptionEditor`, unchanged.
   */
  descriptionSlot?: ReactNode;
}

export function SubtreeBody({
  detail,
  blocks,
  livenessOf,
  onOpenEntity,
  onAddChild,
  descriptionDraft,
  onDescriptionChange,
  onDescriptionCommit,
  descriptionUnavailableReason,
  criteriaDraft,
  onCriteriaChange,
  criteriaUnavailableReason,
  memoryAuthoring,
  membershipAuthoring,
  gitSection,
  accessSection,
  skillOptions,
  attach,
  onAttached,
  attachmentSlot,
  beforeLinked,
  stripEdgeIds,
  layout,
  rail,
  railTail,
  activity,
  onPointsChange,
  descriptionSlot,
}: SubtreeBodyProps) {
  const twoColumn = layout === 'two-column';
  const page = layout != null;
  /* Read by the page's CSS: a self-fetching section (GIT) that cannot join
     the fold registry marks itself empty, and the stylesheet follows this. */
  const revealedEmpties = useEmptySectionsRevealed();
  const children = [...detail.hierarchy.children.items];
  const childWork = children.filter((c) => !isRunKind(c));
  const peers = peersOf(detail, stripEdgeIds);
  const runs = dedupe([...children.filter(isRunKind), ...peers.filter(isRunKind)]);
  const linked = dedupe(peers.filter((p) => !isRunKind(p)));
  const notices = (blocks ?? []).filter((b) => b.block === 'notice');
  /*
   * The memory working set, when the registry row declares it (085: a task
   * holds one exactly as a teammate does, and P2 injects it at spawn).
   *
   * ONE NAMED SECTION, not a generic block renderer. This body draws a fixed
   * anatomy on purpose and growing a `blocks.map` here would invite every
   * future block into a body that has no opinion about them — and a block it
   * did not know would then draw nothing, which is the failure this section
   * exists to fix, reintroduced one level up.
   */
  const memorySet = (blocks ?? []).find((b) => b.block === 'memory-set');
  /*
   * Provenance rows — today the loop that fired this task (`triggered_by`).
   * A SECOND named case, not a generic renderer: the body still knows every
   * block it draws by name, and `RENDERED_BLOCKS` in the test holds the two
   * lists together.
   */
  const peerRows = (blocks ?? []).filter((b) => b.block === 'peer-rows');
  /*
   * Collection membership — a THIRD named case, same rule as the two above:
   * the body knows every block it draws by name. Incoming `contains` edges
   * used to fall through `peersOf` into LINKED as anonymous chips (the exact
   * defect class the memory-set comment records); the section names them and
   * carries the add/remove intent.
   */
  const membership = (blocks ?? []).find((b) => b.block === 'membership');

  /*
   * EMPTINESS, per fold (approved design, 2026-08-16). A fold is empty when
   * it has NO DATA ROWS — a live, unused affordance ("＋ add child…") may hide
   * behind the reveal toggle, but a DISABLED-WITH-REASON affordance never
   * counts as empty: hiding a refusal hides its reason, the exact failure the
   * honesty rules exist to prevent. So each verdict below asks both "are there
   * rows?" and "would hiding this swallow a refusal?".
   */
  const memoryEdgeCount = memorySet ? edgesOf(detail, memorySet.params ?? {}).length : 0;
  const memoriesEmpty =
    memoryEdgeCount === 0 && (memoryAuthoring == null || !memoryAuthoring.refusal);
  const membershipEdgeCount = membership ? edgesOf(detail, membership.params ?? {}).length : 0;
  // MembershipBlock ALWAYS draws its add control — absent authoring renders it
  // disabled-with-reason — so only a LIVE authoring lane can leave the section
  // genuinely empty.
  const membershipEmpty =
    membershipEdgeCount === 0 && membershipAuthoring != null && !membershipAuthoring.refusal;

  const description = descriptionSlot ?? (
    <DescriptionEditor
      detail={detail}
      draft={descriptionDraft}
      onChange={onDescriptionChange}
      onCommit={onDescriptionCommit}
      unavailableReason={descriptionUnavailableReason}
      skillOptions={skillOptions}
      attach={attach}
      onAttached={onAttached}
      attachmentSlot={attachmentSlot}
    />
  );
  /* Keyed by entity: the `+N more` overflow must not ride from one task onto
     the next in the same panel slot. */
  const runsStrip = (
    <RunsStrip key={detail.id} runs={runs} livenessOf={livenessOf} onOpenEntity={onOpenEntity} />
  );
  const acceptance = (
    <AcceptanceSection
      detail={detail}
      draft={criteriaDraft}
      onChange={onCriteriaChange}
      unavailableReason={criteriaUnavailableReason}
      layout={layout}
    />
  );
  const rest = (
    <>
      <SubtreeSection
        detail={detail}
        childWork={childWork}
        onOpenEntity={onOpenEntity}
        onAddChild={onAddChild}
        page={page}
      />
      {gitSection ? (
        /*
         * The git section is SELF-FETCHING and opaque here, so this body
         * cannot measure its emptiness or its tracked-PR count — it defaults
         * OPEN (the roster's "open when tracked PRs exist", approximated
         * upward) and never joins the empty set: a pr_merged gate refusal
         * lives inside it, and a fold that hid one would be hiding a refusal.
         */
        <CollapsibleSection id="git" label="GIT" empty={false} defaultOpen>
          {gitSection}
        </CollapsibleSection>
      ) : null}
      {accessSection ? (
        <CollapsibleSection id="access" label="Access" empty={false}>
          {accessSection}
        </CollapsibleSection>
      ) : null}
      {page ? runsStrip : null}
      {memorySet ? (
        <CollapsibleSection
          id="memories"
          label={memorySet.label ?? 'MEMORIES'}
          count={memoryEdgeCount}
          empty={memoriesEmpty}
          testId="memory-set-section"
        >
          <MemorySetBlock
            detail={detail}
            params={memorySet.params ?? {}}
            onOpenEntity={onOpenEntity}
            authoring={memoryAuthoring}
          />
        </CollapsibleSection>
      ) : null}
      {peerRows.map((block, i) => (
        <CollapsibleSection
          id={i === 0 ? 'peers' : `peers-${i}`}
          label={block.label ?? 'RELATED'}
          count={edgesOf(detail, block.params ?? {}).length}
          empty={edgesOf(detail, block.params ?? {}).length === 0}
          testId="peer-rows-section"
          key={`${block.block}:${i}`}
        >
          <PeerRowsBlock detail={detail} params={block.params ?? {}} onOpenEntity={onOpenEntity} />
        </CollapsibleSection>
      ))}
      {membership ? (
        <CollapsibleSection
          id="collections"
          label={membership.label ?? 'COLLECTIONS'}
          count={membershipEdgeCount}
          empty={membershipEmpty}
          testId="membership-section"
        >
          <MembershipBlock
            detail={detail}
            params={membership.params ?? {}}
            onOpenEntity={onOpenEntity}
            authoring={membershipAuthoring}
          />
        </CollapsibleSection>
      ) : null}
      {beforeLinked}
      <LinkedSection linked={linked} onOpenEntity={onOpenEntity} />
      {notices.length > 0 ? (
        /* NEVER folded — a folded notice is a notice that was not delivered. */
        <div className="sb-notices" data-testid="subtree-notices">
          {notices.map((block, i) => {
            const text = typeof block.params?.text === 'string' ? block.params.text : null;
            return text ? (
              <p className="pn-notice" key={`${block.block}:${i}`}>
                {text}
              </p>
            ) : null;
          })}
        </div>
      ) : null}
      <EmptySectionsToggle />
    </>
  );

  /*
   * THE TASK PAGE (task 01a1163a; reworked in task 01a15e22).
   * The page is the writing — description, then what done means, then the
   * pieces, then everything the task is connected to, then its messages — in
   * ONE column the full width of the pane.
   *
   * THE PROPERTIES ARE ONE CLICK AWAY, NOT A RAIL (Subhang, 2026-10-21: "do we
   * need the right panel … hide it under some option that opens"). The rail
   * squeezed the messages into the middle of the pane; a `Details` row now
   * carries a one-line summary of the same facts and opens them in place. It
   * sits after messages on desktop (task 01a164e5). On phones it follows
   * acceptance so the state and assignee controls stay close to the work.
   * The controls stay mounted so a half-typed estimate survives a toggle.
   *
   * The name `two-column` is the registry's and is kept: it still means "the
   * workspace page layout", and renaming a registry value is a migration this
   * change does not need.
   */
  if (page) {
    const config = getKind(detail.kind);
    const category = config.list.categories?.find((tab) => tab.id === detail.category);
    const properties = (
      <DetailsDisclosure detail={detail}>
        {rail ?? null}
        <MetaGrid detail={detail} onOpenEntity={onOpenEntity} variant="rail" onPointsChange={onPointsChange} />
        {railTail ?? null}
      </DetailsDisclosure>
    );
    return (
      <div
        className={twoColumn ? 'pn-body sb-body sb-body--two-column' : 'pn-body sb-body'}
        role="region"
        aria-label={detail.title}
        data-testid="subtree-body"
        data-layout={layout}
        data-empties={revealedEmpties ? 'shown' : 'hidden'}
      >
        <div className="sb-layout">
          <div className="sb-main" data-testid="subtree-main">
            {category ? (
              <div className="sb-path">
                {config.labelPlural}
                <span aria-hidden>/</span>
                {category.label}
              </div>
            ) : null}
            {description}
            {acceptance}
            {twoColumn ? null : properties}
            {rest}
            {activity ? (
              /* Messages read from the top, oldest first, like the rest of the
                 page; the box grows with them up to a cap and then scrolls
                 itself, keeping its composer at its own bottom edge. */
              <section className="sb-activity" aria-label="Messages" data-testid="subtree-activity">
                <h2 className="sb-activity__label">Messages</h2>
                <div className="sb-activity__surface">{activity}</div>
              </section>
            ) : null}
          </div>
          {twoColumn ? properties : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className="pn-body pn-body--measured sb-body"
      id="tabpanel-content"
      role="tabpanel"
      aria-labelledby="tab-content"
      data-testid="subtree-body"
    >
      <MetaGrid detail={detail} onOpenEntity={onOpenEntity} />
      {description}
      {runsStrip}
      {acceptance}
      {rest}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The task page's Details row — the properties, folded under one line
// ---------------------------------------------------------------------------

/**
 * One line that says what the properties are — state, priority, who has it,
 * when it is due — and opens them in place. Member-name reads only (the
 * `MetaGrid` idiom), so it stays free of "is this a task?".
 *
 * The panel is HIDDEN, not unmounted, while closed: the controls inside own
 * open pickers and drafts, and the tests that drive them find them either way.
 */
function DetailsDisclosure({ detail, children }: { detail: EntityDetail; children: ReactNode }) {
  const [open, toggle] = useFoldState('details', false);
  const panelId = `${detail.id}-details`;
  return (
    <section className="sb-details" data-open={open ? 'true' : 'false'} data-testid="subtree-details">
      <button
        type="button"
        className="sb-details__head"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        data-testid="subtree-details-toggle"
      >
        <span className={open ? 'pn-fold__caret pn-fold__caret--open' : 'pn-fold__caret'} aria-hidden>
          ▸
        </span>
        <span className="sb-details__label">Details</span>
        <span className="sb-details__summary">{detailsSummary(detail).join(' · ')}</span>
      </button>
      <aside
        className="sb-rail"
        id={panelId}
        aria-label="Properties"
        data-testid="subtree-rail"
        hidden={!open}
      >
        {children}
      </aside>
    </section>
  );
}

function detailsSummary(detail: EntityDetail): string[] {
  const state = detail.state as unknown as Record<string, unknown>;
  const config = getKind(detail.kind);
  const parts: string[] = [];
  const statusKey = statusFieldOf(config);
  const status = statusKey ? state[statusKey] : undefined;
  if (typeof status === 'string' && status.length > 0) {
    parts.push(config.panel.statusPill?.labels?.[status] ?? status.replace(/_/g, ' '));
  }
  if (typeof state.priority === 'string' && state.priority.length > 0) {
    parts.push(`${state.priority} priority`);
  }
  if (Array.isArray(state.assignees)) {
    const names = (state.assignees as EntitySummary['createdBy'][]).map((a) => a.displayName);
    parts.push(names.length === 0 ? 'unassigned' : names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', '));
  }
  if (typeof state.dueDate === 'string' && state.dueDate.length > 0) {
    parts.push(`due ${state.dueDate.slice(0, 10)}`);
  }
  return parts;
}

// ---------------------------------------------------------------------------
// The composed metadata grid — T0-4 `grid-template-columns:1fr 1fr;gap:6px 12px`
// ---------------------------------------------------------------------------

/**
 * Members the grid never draws as a plain row, each for its own reason:
 *   · `kind` is the discriminator, not content;
 *   · the pill source is already in the header — one fact, one rendering, or
 *     the two drift the first time either is edited;
 *   · `acceptance` is the n/m SUMMARY of the criteria the ACCEPTANCE region
 *     draws in full — counting them twice is the same drift;
 *   · the rest have composed cells below.
 */
const COMPOSED_KEYS = new Set([
  'kind', 'acceptance', 'assignees', 'priority', 'dueDate', 'startDate', 'axes',
  /*
   * `completionGate` LEAVES THIS GRID for the header's chip row, and only when
   * it is not `none` (see `gateChipFor` in EntityDetailPanel).
   *
   * It rendered here for a reason worth writing down rather than repeating:
   * the generic scalar loop below prints any state key it is not told to skip,
   * and it prints on `renderScalar(value) != null` — a test for a NON-EMPTY
   * STRING. `'none'` is four characters long, so the cell dutifully announced,
   * on nearly every task ever created, that no gate applies. An absence is not
   * news.
   */
  'completionGate',
]);

function MetaGrid({
  detail,
  onOpenEntity,
  variant = 'grid',
  onPointsChange,
}: {
  detail: EntityDetail;
  onOpenEntity?: (id: string) => void;
  /** `rail` draws one labelled row per fact, in the two-column page's rail. */
  variant?: 'grid' | 'rail';
  /** Wired ⇒ the estimate is a field, written on commit (two-column only). */
  onPointsChange?: (next: number | null) => void;
}) {
  const state = detail.state as unknown as Record<string, unknown>;
  const content = detail.content as unknown as Record<string, unknown>;
  const config = getKind(detail.kind);
  const pillKey = statusFieldOf(config);
  const parent = detail.hierarchy.parent;

  const cells: { key: string; label: string; value: ReactNode }[] = [];

  /**
   * Fields the CONTROL STRIP now owns, and which this grid must therefore not
   * draw a second time.
   *
   * This is the D67 amendment's rule applied to the panel. The tile used to
   * carry static status / priority / assignee chips ABOVE a working control
   * strip, and the reported bug was "the buttons are broken" when in truth the
   * things that looked like buttons were `<span>`s and the real control was
   * elsewhere. The panel had the identical shape: a read-only `PRIORITY: HIGH`
   * tag and an avatar row in this grid. Now that the strip is mounted above,
   * repeating them here would rebuild that exact confusion.
   *
   * Derived from the SAME registry declarations the strip reads, so the grid
   * cannot fall out of step with it — a kind with no `assignControl` keeps its
   * read-only assignee row, because for that kind the row is the only truth
   * available and suppressing it would hide a fact rather than de-duplicate
   * one.
   */
  const controlled = new Set<string>(
    [
      ...(config.list.valueControls ?? []).map((c) => c.source),
      ...(config.list.dateControls ?? []).map((c) => c.source),
      ...(config.list.assignControl ? [config.list.assignControl.source] : []),
    ],
  );

  const assignees = Array.isArray(state.assignees) ? (state.assignees as EntitySummary['createdBy'][]) : [];
  if (assignees.length > 0 && !controlled.has('assignees')) {
    cells.push({
      key: 'assignees',
      label: assignees.length > 1 ? 'Assignees' : 'Assignee',
      value: (
        <span className="sb-actors">
          {assignees.map((actor) => (
            <span className="sb-actor" key={actor.id}>
              {/* Shape IS provenance (kit law): humans round, agents rounded-
                  square. The oracle's ◯ is that same round mark for a human. */}
              <Avatar actorId={actor.id} provenance={actor.isAgent ? 'agent' : 'human'} label={actor.displayName} size={15} src={actor.avatar ?? null} />
              <span className="sb-grid__strong">@{actor.displayName}</span>
            </span>
          ))}
        </span>
      ),
    });
  }

  if (typeof state.priority === 'string' && state.priority.length > 0 && !controlled.has('priority')) {
    cells.push({
      key: 'priority',
      label: 'Priority',
      // T0-4 draws the abbreviation `MED`. We render the value uppercased in
      // full: an abbreviation is a WORD, and D22 puts words in the registry —
      // inventing one in a render path is how two surfaces come to disagree.
      value: <span className="sb-tag">{state.priority.toUpperCase()}</span>,
    });
  }

  // The estimate lives in CONTENT, not state — the same member-name read the
  // description does one region below, and the reason the grid was silent
  // about a field the create and patch inputs have always carried.
  const points = typeof content.pointsEstimate === 'number' ? content.pointsEstimate : null;
  if (onPointsChange) {
    /* A WRITABLE ESTIMATE IS DRAWN EVEN WHEN UNSET: an absent value with a
       live field is an invitation, and the rail is where a property is set. */
    cells.push({
      key: 'pointsEstimate',
      label: 'Points',
      value: <PointsField key={`${detail.id}:${points ?? ''}`} value={points} onCommit={onPointsChange} />,
    });
  } else if (points !== null) {
    cells.push({
      key: 'pointsEstimate',
      label: 'Points',
      value: <span className="sb-grid__strong">{points}</span>,
    });
  }

  if (parent) {
    cells.push({
      key: 'parent',
      label: getKind(parent.kind).label,
      value: (
        <button type="button" className="sb-grid__link" onClick={() => onOpenEntity?.(parent.id)}>
          <span aria-hidden><KindIcon kind={parent.kind} /></span> {parent.title}
        </button>
      ),
    });
  }

  /* Suppressed on a kind whose strip now OWNS the date (task, via
     `dateControls`) for the D67 reason the `controlled` note above gives: the
     read-only cell beside a live picker of the same fact is the confusion, not
     the redundancy. A kind that declares no date control keeps this cell,
     because for that kind it is the only truth available. */
  /* Start date, same shape and same suppression as `Due` below. It is on
     `COMPOSED_KEYS` for the reason the rest of that set is: without it the
     fallback loop at the foot of this function would draw a raw `Start Date`
     cell UNDER the live picker — the precise duplication the suppression above
     exists to prevent, arriving through the generic path instead of this one. */
  if (typeof state.startDate === 'string' && state.startDate.length > 0 && !controlled.has('startDate')) {
    cells.push({ key: 'startDate', label: 'Start', value: <span className="sb-grid__mono">{state.startDate}</span> });
  }

  if (typeof state.dueDate === 'string' && state.dueDate.length > 0 && !controlled.has('dueDate')) {
    cells.push({ key: 'dueDate', label: 'Due', value: <span className="sb-grid__mono">{state.dueDate}</span> });
  }

  /*
   * THE ID CELL IS GONE — owner decision, 2026-09-07.
   *
   * It spent a measured 41.8px of every task on a 36-character token that means
   * nothing to a reader, next to a `Completion Gate` cell reading `none` on the
   * overwhelming majority of tasks. Together: one unreadable identifier and one
   * statement that nothing applies, across the full width of the panel, above
   * the description.
   *
   * IT IS NOT DELETED, IT MOVED. `Copy ID` sits in the panel's `⋯` overflow
   * beside `Copy link`, which is where an id is actually useful — the clipboard
   * — and is one click from anywhere in the panel. The developer who needs it
   * keeps it; everyone else stops paying vertical space for it.
   *
   * The grid survives for the scalars it still composes and already returns
   * null when no cells remain, so a task with nothing else to say loses the row
   * entirely — which is the 41.8px.
   *
   * THIS IS AN OPEN ARGUMENT IN THIS CODEBASE, not a settled rule, and the
   * decision was taken knowing it: `chat-home/EntityChip` treats a visible
   * raw id as the honest thing to show before a title resolves and has tests
   * pinning it, while
   * `views/HomeTrail.tsx` argues the exact opposite. Neither doctrine is being
   * overturned here — this is one surface, chosen by its owner.
   */

  if (isRecord(state.axes)) {
    for (const [axis, value] of Object.entries(state.axes)) {
      const rendered = renderScalar(value);
      if (rendered != null) {
        cells.push({
          key: `axis:${axis}`,
          label: humanizeKey(axis),
          value: <span className="sb-grid__strong">{rendered}</span>,
        });
      }
    }
  }

  // Whatever else the state carries — a custom kind's scalars land here rather
  // than being silently dropped for not being on a list written before it.
  for (const [key, value] of Object.entries(state)) {
    if (COMPOSED_KEYS.has(key) || key === pillKey) continue;
    const rendered = renderScalar(value);
    if (rendered != null) {
      cells.push({ key, label: humanizeKey(key), value: <span className="sb-grid__strong">{rendered}</span> });
    }
  }

  if (cells.length === 0) return null;
  return (
    <div className={variant === 'rail' ? 'sb-grid sb-grid--rail' : 'sb-grid'} data-testid="subtree-grid">
      {cells.map((cell) => (
        <div className="sb-grid__cell" key={cell.key}>
          <span className="sb-grid__label">{cell.label}</span> {cell.value}
        </div>
      ))}
    </div>
  );
}

/**
 * THE ESTIMATE, in place. Commits on Enter or blur — one gesture, one write —
 * and an emptied field clears the estimate (`null` is the server's clear).
 * Escape puts the saved value back. Remounted by its key when the saved value
 * changes, so an outside write is never hidden behind a stale draft.
 */
function PointsField({ value, onCommit }: { value: number | null; onCommit: (next: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? '' : String(value));
  const commit = () => {
    const trimmed = draft.trim();
    const next = trimmed === '' ? null : Number(trimmed);
    if (next !== null && (!Number.isFinite(next) || next < 0)) {
      setDraft(value === null ? '' : String(value));
      return;
    }
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      min={0}
      step={1}
      inputMode="numeric"
      className="sb-points"
      aria-label="Points estimate"
      placeholder="—"
      data-testid="subtree-points"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          setDraft(value === null ? '' : String(value));
        }
      }}
    />
  );
}

/**
 * THE DESCRIPTION HAS A STANCE — read by default, edit on request.
 *
 * A task description is markdown, like every other body in this app, and it
 * used to be a PERMANENTLY-MOUNTED textarea: there was no `<p>` to swap, so the
 * markdown pass that fixed the channel feed and the panel bodies could not
 * reach it. A reader therefore saw `## Plan` and `- step` as their own source,
 * in a field that looked like it was asking to be typed in even when the viewer
 * had no right to type.
 *
 * The stance is `ReaderSurface`'s, deliberately — same shape, one region
 * smaller: rendered markdown with an `Edit` entry, and the untouched textarea
 * behind it. THE EDITOR ITSELF IS UNCHANGED (user ruling): editing a task is
 * still plain markdown source in a growing field, not a rich-text surface.
 *
 * EXITING EDIT DISCARDS NOTHING, which is why there is no dirty refusal here
 * and there is one in `ReaderSurface`. The draft is held by the panel's save
 * bar, not by this component, so the preview renders the DRAFT and the save bar
 * keeps its unsaved-changes state exactly as before.
 */
function DescriptionEditor({
  detail,
  draft,
  onChange,
  onCommit,
  unavailableReason,
  skillOptions,
  attach,
  onAttached,
  attachmentSlot,
}: {
  detail: EntityDetail;
  draft?: string;
  onChange?: (description: string) => void;
  onCommit?: () => void;
  unavailableReason?: string;
  skillOptions?: readonly TriggerOption[];
  attach?: (file: File) => FileUploadTask;
  onAttached?: () => void;
  attachmentSlot?: ReactNode;
}) {
  const content = detail.content as unknown as Record<string, unknown>;
  const persisted =
    typeof content.description === 'string'
      ? content.description
      : typeof content.body === 'string'
        ? content.body
        : '';
  const value = draft ?? persisted;
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const [editing, setEditing] = useState(false);

  // A different entity in the same panel slot is a different task, and its
  // description is a different text — the stance must not ride across.
  useEffect(() => {
    setEditing(false);
  }, [detail.id]);

  // An EMPTY description has nothing to preview, so it opens as the editor and
  // keeps its "Add a description…" invitation. Typing latches the stance, or
  // the field would snap shut under the cursor on the first keystroke.
  const empty = value.trim() === '';
  const showEditor = editing || empty;

  // The field has no internal scroll. Its box follows scrollHeight, which
  // pushes every later task region downward in the body's normal document flow.
  useLayoutEffect(() => {
    const node = textarea.current;
    if (!node) return;
    node.style.height = '0px';
    node.style.height = `${node.scrollHeight}px`;
  }, [value, showEditor]);

  useLayoutEffect(() => {
    if (editing) textarea.current?.focus();
  }, [editing]);

  return (
    /* `data-attachment-drophost`: this body opts its description block in as
       the attachment strip's drop target — the strip finds the marker, never
       a body class name, so it stays agnostic of its host's anatomy. */
    <div className="sb-description" data-testid="task-description-editor" data-attachment-drophost="">
      <div className="sb-description__head">
        <h2 className="sb-description__label">Description</h2>
        <StanceControl
          editing={showEditor}
          // Nothing to leave the editor FOR while the text is empty, so the
          // verb is withheld rather than offered as a no-op.
          onToggle={onChange && !(showEditor && empty)
            ? () => {
              if (showEditor && draft !== undefined) onCommit?.();
              setEditing(!showEditor);
            }
            : undefined}
          unavailableReason={unavailableReason}
        />
      </div>
      {showEditor ? (
        /* A task description reaches every agent that opens the task, so the
           editor is the shared prose input: `/` references a skill and a
           dropped or pasted file lands as a reference AT THE CARET (R4).
           THE STANCE IS UNCHANGED — this is still plain markdown source in a
           growing field, per the user ruling; what changed is what the field
           can take in. */
        <ProseField
          value={value}
          onChange={(next) => {
            setEditing(true);
            onChange?.(next);
          }}
          label="Description"
          className="sb-description__input"
          rows={1}
          placeholder="Add a description…"
          readOnly={!onChange}
          {...(unavailableReason ? { title: unavailableReason } : {})}
          inputRef={(element) => { textarea.current = element; }}
          {...(skillOptions ? { skillOptions } : {})}
          {...(attach ? { attach } : {})}
          {...(onAttached ? { onAttached } : {})}
        />
      ) : (
        <Markdown source={value} className="pn-prose" testId="task-description-view" />
      )}
      {/* The attachment tiles are the LAST thing inside the description block
          (2026-08-16 addendum) — the files sit with the prose they belong to,
          and the whole block is their drop target. */}
      {attachmentSlot ?? null}
    </div>
  );
}

function StanceControl({
  editing,
  onToggle,
  unavailableReason,
}: {
  editing: boolean;
  onToggle?: () => void;
  unavailableReason?: string;
}) {
  const label = editing ? 'Done' : 'Edit';
  if (!onToggle) {
    // Not offered is not the same as not there: the verb keeps its place and
    // says why it is refused, per L6.
    if (editing) return null;
    return (
      <DisabledIconControl
        label="Edit description"
        reason={unavailableReason ? toReason(unavailableReason) : NOT_WIRED_REASON}
      >
        {label}
      </DisabledIconControl>
    );
  }
  return (
    <button
      type="button"
      className="sb-description__stance"
      data-testid="task-description-stance"
      onClick={onToggle}
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// ACCEPTANCE — the conditions that decide whether the work is finished
// ---------------------------------------------------------------------------

function AcceptanceSection({
  detail,
  draft,
  onChange,
  unavailableReason,
  layout,
}: {
  detail: EntityDetail;
  draft?: readonly AcceptanceCriterion[];
  onChange?: (next: AcceptanceCriterion[]) => void;
  unavailableReason?: string;
  /**
   * The two-column page's checklist: criteria are written here, not only
   * ticked — add, rename, reorder and remove (owner ruling, form 01a1164f).
   * Falls back to the tick-only rows whenever the list is not editable, so a
   * refusal still renders through the honesty vocabulary below.
   */
  layout?: SubtreeBodyProps['layout'];
}) {
  const content = detail.content as unknown as Record<string, unknown>;
  const persisted = content.acceptanceCriteria;
  /*
   * ABSENT MEMBER ⇒ NO REGION, and that is the archetype law rather than a
   * tidy-up: a content shape with no criteria member has no acceptance to be
   * silent about, so drawing an empty one would invent a concept for kinds
   * that do not have it. An EMPTY ARRAY is a different fact — the task has
   * none yet — and gets the region with its own quiet line.
   */
  if (!Array.isArray(persisted)) return null;
  const criteria = (draft ?? persisted) as readonly AcceptanceCriterion[];
  const completed = criteria.filter((c) => c.done).length;
  /*
   * A REASON WINS OVER A HANDLER. `disabled={!onChange}` alone left a caller
   * that passed BOTH with live, clickable boxes wearing a refusal tooltip —
   * the control saying one thing and doing another. Both arms of the refusal
   * are now the same decision.
   */
  const editable = onChange != null && unavailableReason == null;

  // The page always explains what done means, including the first add row.
  // Stacked panels group an unused checklist with their other empty sections.
  const hideEmpty = layout == null && criteria.length === 0;

  return (
    <CollapsibleSection
      id="acceptance"
      label="Acceptance criteria"
      count={criteria.length > 0 ? `${completed}/${criteria.length}` : undefined}
      empty={hideEmpty}
      defaultOpen={!hideEmpty}
      testId="acceptance-section"
    >
      {layout === 'two-column' && editable ? (
        <CriteriaEditor key={detail.id} criteria={criteria} onChange={onChange} />
      ) : criteria.length === 0 ? (
        <p className="pn-section__empty">No acceptance criteria on this yet.</p>
      ) : (
        <div className="sb-rows">
          {criteria.map((criterion, index) => {
            const text = (
              <span
                className={
                  criterion.done ? 'sb-criterion__text sb-criterion__text--done' : 'sb-criterion__text'
                }
              >
                {criterion.text}
              </span>
            );
            const rowProps = {
              className: 'sb-criterion',
              'data-testid': 'acceptance-row',
              'data-done': criterion.done ? 'true' : 'false',
            } as const;
            const key = criterion.id || `criterion-${index}`;

            /*
             * REFUSAL USES THE HONESTY VOCABULARY, not a native `disabled`
             * plus a `title`. DisabledWithReason rules the native attribute
             * out in terms: a natively disabled input is removed from the tab
             * order, so a keyboard-only user can never reach it and therefore
             * can never learn WHY — which defeats the whole treatment. The
             * same file's `add child…` control two regions down already does
             * this correctly; this region was reusing its cause—remedy STRING
             * and dropping it into a tooltip.
             */
            if (!editable) {
              return (
                <div key={key} {...rowProps}>
                  <DisabledIconControl
                    label={criterion.text}
                    glyph={criterion.done ? '☑' : '☐'}
                    reason={unavailableReason ? toReason(unavailableReason) : NOT_WIRED_REASON}
                  />
                  {text}
                </div>
              );
            }

            return (
              <label key={key} {...rowProps}>
                <input
                  type="checkbox"
                  className="sb-criterion__box"
                  checked={criterion.done}
                  onChange={(event) =>
                    onChange(
                      criteria.map((c, i) => (i === index ? withDone(c, event.target.checked) : c)),
                    )
                  }
                />
                {text}
              </label>
            );
          })}
        </div>
      )}
    </CollapsibleSection>
  );
}

/**
 * THE CHECKLIST, WRITTEN IN PLACE.
 *
 * EVERY GESTURE IS ONE WHOLE-LIST WRITE — a tick, an Enter in the add row, a
 * rename landing on blur, a move, a removal. There is no staged draft: the
 * host binds `onChange` to a commit, so the version guard in `useTaskSave`
 * turns a concurrent edit into a conflict card rather than a lost criterion.
 * A rename is held locally until it commits, so a keystroke is not a write.
 *
 * THE CLIENT MINTS THE ID. The server names an id-less criterion
 * `ac_<index+1>`, which is an index, not an identity: after a reorder or a
 * removal two criteria could trade names between writes, and a CLI tick by id
 * would land on the wrong one. Minting here keeps the id stable from birth.
 *
 * REORDER IS KEYBOARD-FIRST: Alt+↑/↓ in a row's field moves it, and the move
 * buttons beside it do the same for a pointer.
 */
function CriteriaEditor({
  criteria,
  onChange,
}: {
  criteria: readonly AcceptanceCriterion[];
  onChange: (next: AcceptanceCriterion[]) => void;
}) {
  const [adding, setAdding] = useState('');
  const rows = useRef<(HTMLTextAreaElement | null)[]>([]);
  const focusRow = (index: number) => {
    // After the write re-renders the list in its new order.
    requestAnimationFrame(() => rows.current[index]?.focus());
  };

  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= criteria.length) return;
    const next = [...criteria];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    onChange(next);
    focusRow(to);
  };
  const remove = (index: number) => onChange(criteria.filter((_, i) => i !== index));
  const rename = (index: number, text: string) => {
    const trimmed = text.trim();
    const current = criteria[index];
    if (!current || trimmed === current.text) return;
    // An emptied criterion is a removal, said the only way a text field can.
    if (trimmed === '') remove(index);
    else onChange(criteria.map((c, i) => (i === index ? { ...c, text: trimmed } : c)));
  };
  const add = () => {
    const text = adding.trim();
    if (text === '') return;
    onChange([...criteria, { id: mintCriterionId(criteria), text, done: false }]);
    setAdding('');
  };

  return (
    <div className="sb-rows sb-checklist" data-testid="acceptance-editor">
      {criteria.map((criterion, index) => (
        <div
          key={criterion.id || `criterion-${index}`}
          className="sb-criterion sb-criterion--authoring"
          data-testid="acceptance-row"
          data-done={criterion.done ? 'true' : 'false'}
        >
          <input
            type="checkbox"
            className="sb-criterion__box"
            aria-label={criterion.done ? `Reopen: ${criterion.text}` : `Done: ${criterion.text}`}
            checked={criterion.done}
            onChange={(event) =>
              onChange(criteria.map((c, i) => (i === index ? withDone(c, event.target.checked) : c)))
            }
          />
          <CriterionText
            key={`${criterion.id}:${criterion.text}`}
            text={criterion.text}
            done={criterion.done}
            inputRef={(el) => {
              rows.current[index] = el;
            }}
            onCommit={(text) => rename(index, text)}
            onMove={(by) => move(index, by)}
          />
          <span className="sb-criterion__tools">
            <button
              type="button"
              className="sb-criterion__tool"
              aria-label={`Move up: ${criterion.text}`}
              title="Move up (Alt+↑)"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="sb-criterion__tool"
              aria-label={`Move down: ${criterion.text}`}
              title="Move down (Alt+↓)"
              disabled={index === criteria.length - 1}
              onClick={() => move(index, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="sb-criterion__tool"
              aria-label={`Remove: ${criterion.text}`}
              title="Remove"
              data-testid="acceptance-remove"
              onClick={() => remove(index)}
            >
              ×
            </button>
          </span>
        </div>
      ))}
      <div className="sb-criterion sb-criterion--add">
        <span className="sb-criterion__plus" aria-hidden>
          ＋
        </span>
        <input
          className="sb-criterion__input"
          aria-label="Add a criterion"
          placeholder={criteria.length === 0 ? 'Add what “done” means…' : 'Add a criterion…'}
          data-testid="acceptance-add"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            } else if (event.key === 'Escape') {
              setAdding('');
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
}

function CriterionText({
  text,
  done,
  inputRef,
  onCommit,
  onMove,
}: {
  text: string;
  done: boolean;
  inputRef: (el: HTMLTextAreaElement | null) => void;
  onCommit: (text: string) => void;
  onMove: (by: -1 | 1) => void;
}) {
  const [draft, setDraft] = useState(text);
  return (
    <textarea
      rows={1}
      ref={inputRef}
      className={done ? 'sb-criterion__input sb-criterion__text--done' : 'sb-criterion__input'}
      aria-label="Criterion"
      data-testid="acceptance-text"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          setDraft(text);
        } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          if (draft.trim() !== text) onCommit(draft);
          else onMove(event.key === 'ArrowUp' ? -1 : 1);
        }
      }}
    />
  );
}

/**
 * The next id in the server's own `ac_<n>` vocabulary, one past the highest
 * number any current id ends in — readable in a CLI tick, and never one of
 * the ids already on the list.
 */
function mintCriterionId(criteria: readonly AcceptanceCriterion[]): string {
  let max = criteria.length;
  for (const criterion of criteria) {
    const match = /(\d+)$/.exec(criterion.id ?? '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  let n = max + 1;
  const taken = new Set(criteria.map((c) => c.id));
  while (taken.has(`ac_${n}`)) n += 1;
  return `ac_${n}`;
}

/**
 * FLIPPING ONE CRITERION, with its PROVENANCE kept truthful.
 *
 * `{...criterion, done}` — what this did — is wrong at the un-tick edge:
 * `doneBy`/`doneAt` survive verbatim beside `done:false`, so the record reads
 * "not done, completed by forge at 09:14". The server normalizer
 * (`entities-commands-tracking.ts:acceptanceCriteria`) passes both through
 * verbatim too, so nothing downstream corrects it. Un-ticking therefore DROPS
 * the stamp here.
 *
 * SETTING it on a tick is deliberately NOT done here: this client knows
 * neither the acting member id at this depth nor a clock anyone should trust.
 * That stamp belongs to the server, which has both, and is applied there.
 */
function withDone(criterion: AcceptanceCriterion, done: boolean): AcceptanceCriterion {
  return done ? { ...criterion, done: true } : { id: criterion.id, text: criterion.text, done: false };
}

// ---------------------------------------------------------------------------
// SUBTREE
// ---------------------------------------------------------------------------

function SubtreeSection({
  detail,
  childWork,
  onOpenEntity,
  onAddChild,
  page,
}: {
  detail: EntityDetail;
  childWork: readonly EntitySummary[];
  onOpenEntity?: (id: string) => void;
  onAddChild?: () => void;
  page: boolean;
}) {
  const total = detail.hierarchy.children.total;
  const config = getKind(detail.kind);
  const addChildReason = detail.capabilities.canAddChild
    ? null
    : (config.panel.capabilityReasons?.canAddChild ??
      'This entity does not accept children for you — the server withheld the capability.');
  const addChildLive = onAddChild != null && addChildReason == null;

  return (
    <CollapsibleSection
      id="subtree"
      label={page ? 'Subtasks' : 'SUBTREE'}
      count={childWork.length}
      /* Keep the first subtask action and any refusal easy to find. */
      empty={!page && childWork.length === 0 && addChildLive}
      defaultOpen={childWork.length > 0}
      testId="subtree-section"
    >
      {childWork.length === 0 ? (
        <p className="pn-section__empty">No child work under this yet.</p>
      ) : (
        <div className="sb-rows">
          {childWork.map((child) => (
            <SubtreeRow key={child.id} child={child} onOpenEntity={onOpenEntity} />
          ))}
        </div>
      )}
      {/* An honest partial page. `total` counts the whole subtree; only the
          hydrated items can be listed, and saying so beats a count nobody can
          reconcile with the rows under it. */}
      {typeof total === 'number' && total > detail.hierarchy.children.items.length ? (
        <p className="pn-section__empty">
          {detail.hierarchy.children.items.length} of {total} loaded.
        </p>
      ) : null}
      {addChildLive ? (
        <button type="button" className="sb-addchild" onClick={onAddChild}>
          ＋ add child…
        </button>
      ) : (
        <DisabledIconControl
          label="Add child"
          glyph="＋"
          reason={addChildReason ? toReason(addChildReason) : NOT_WIRED_REASON}
        >
          add child…
        </DisabledIconControl>
      )}
    </CollapsibleSection>
  );
}

function SubtreeRow({ child, onOpenEntity }: { child: EntitySummary; onOpenEntity?: (id: string) => void }) {
  const config = getKind(child.kind);
  const value = statusValueOf(child);
  /* PHASE 9/C3 — ONE definition of completed, the same one the list tile and
     the tab row use: `category === 'done'`. It used to scrape every string
     array out of the kind's `done` TIER filter and test the child's status
     word against it, which meant three different predicates on three kinds and
     none of them reachable for a status a space invented. `cancelled` is
     deliberately NOT struck: it stopped, it did not finish. */
  const done = child.category === 'done';
  const tone = value == null ? 'idle' : (config.panel.statusPill?.tones[value] ?? config.chip.tones?.[value] ?? 'idle');
  const word = value == null ? null : (config.panel.statusPill?.labels?.[value] ?? value.replace(/_/g, ' '));

  return (
    <button
      type="button"
      className="sb-row"
      data-testid="subtree-row"
      data-done={done ? 'true' : 'false'}
      onClick={() => onOpenEntity?.(child.id)}
    >
      <span className={`sb-dot sb-dot--${tone}${done ? ' sb-dot--filled' : ''}`} aria-hidden />
      <span className={done ? 'sb-row__title sb-row__title--done' : 'sb-row__title'}>{child.title}</span>
      {word ? <span className={`sb-word sb-word--${tone}`}>{word}</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// RUNS — one always-visible dot-chip cluster, still the two-source region
// (D6, brief §2.7). Replaces the old LIVE SESSION card row + full-width RUNS
// rows: live first and tinted, six chips shown, the rest behind `+N more`.
// ---------------------------------------------------------------------------

const RUN_CHIP_CAP = 6;

function RunsStrip({
  runs,
  livenessOf,
  onOpenEntity,
}: {
  runs: readonly EntitySummary[];
  livenessOf?: (sessionId: string) => SessionLiveness | undefined;
  onOpenEntity?: (id: string) => void;
}) {
  // The `+N more` chip expands the cluster IN PLACE, for this entity only
  // (the strip is keyed by entity id in the body above).
  const [expanded, setExpanded] = useState(false);
  const revealed = useEmptySectionsRevealed();
  useRegisterEmptySection(runs.length === 0);

  const verdictOf = (run: EntitySummary): SessionLiveness | undefined =>
    livenessOf ? livenessOf(run.id) : undefined;
  const measured = runs.filter((run) => verdictOf(run) != null).length;
  const liveCount = runs.filter((run) => verdictOf(run) === 'live').length;

  // Zero runs ⇒ the strip participates in the empty set.
  if (runs.length === 0 && !revealed) return null;

  /*
   * "RUNS · 1 LIVE" is only sayable when somebody actually looked. With no
   * verdicts in hand, "0 LIVE" would claim a measurement that never ran —
   * the same lie of precision the hollow-value law forbids for viewer counts.
   */
  const count =
    runs.length === 0
      ? `RUNS · ${runs.length}`
      : measured === 0
        ? `RUNS · ${runs.length} · LIVENESS UNVERIFIED`
        : `RUNS · ${runs.length} · ${liveCount} LIVE`;

  // Live first, then most recent (startedAt when the state carries one,
  // else the record's own createdAt).
  const stampOf = (run: EntitySummary): string => {
    const state = run.state as unknown as Record<string, unknown>;
    if (typeof state.startedAt === 'string') return state.startedAt;
    const summary = run as unknown as Record<string, unknown>;
    return typeof summary.createdAt === 'string' ? summary.createdAt : '';
  };
  const sorted = [...runs].sort((a, b) => {
    const rank = (verdictOf(a) === 'live' ? 0 : 1) - (verdictOf(b) === 'live' ? 0 : 1);
    return rank !== 0 ? rank : stampOf(b).localeCompare(stampOf(a));
  });
  const shown = expanded ? sorted : sorted.slice(0, RUN_CHIP_CAP);
  const overflow = sorted.length - shown.length;
  const liveShown = shown.filter((run) => verdictOf(run) === 'live');
  const restShown = shown.filter((run) => verdictOf(run) !== 'live');
  /* §5.7: a crashed or lost run still holding this task's claim asks for a
     decision — the work is open and nobody is running it. */
  const crashed = runs.some((run) => {
    const w = sessionRowWord(run.state, verdictOf(run));
    return w !== null && w.tone === 'block' && w.attention;
  });

  return (
    <section className="sb-section sb-runs" data-testid="runs-section">
      <Eyebrow faint>{count}</Eyebrow>
      {crashed ? (
        <p className="sb-runs__alert" data-testid="runs-crashed-hint">Session crashed, resume?</p>
      ) : null}
      {runs.length === 0 ? (
        <p className="pn-section__empty">No runs recorded against this.</p>
      ) : (
        <div className="sb-runs__chips">
          {liveShown.length > 0 ? (
            /* The MEASURED-LIVE cluster keeps its own testid (it renders only
               on a live verdict, exactly as the old promoted card did — D6:
               never off the stored status). `display: contents`, so the chips
               flow in the one cluster. */
            <span className="sb-runs__live" data-testid="live-session-section">
              {liveShown.map((run) => (
                <RunChip key={run.id} run={run} verdict="live" onOpenEntity={onOpenEntity} />
              ))}
            </span>
          ) : null}
          {restShown.map((run) => (
            <RunChip key={run.id} run={run} verdict={verdictOf(run)} onOpenEntity={onOpenEntity} />
          ))}
          {overflow > 0 ? (
            <button
              type="button"
              className="sb-runchip sb-runchip--more"
              onClick={() => setExpanded(true)}
            >
              +{overflow} more
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function RunChip({
  run,
  verdict,
  onOpenEntity,
}: {
  run: EntitySummary;
  verdict: SessionLiveness | undefined;
  onOpenEntity?: (id: string) => void;
}) {
  const config = getKind(run.kind);
  /* SPEC D1 §5.7: the run's ROW WORD — Working, Completed · receipt, Stopped,
     Crashed, Lost — from the derivation the session list uses. A live-recorded
     run with no verdict in hand still says "unverified" rather than Working:
     the word would claim a measurement nobody took. */
  const session = sessionRecordOf(run.state);
  const sessionWord = session && (verdict != null || !isProcessRecordedLive(session.status))
    ? sessionRowWord(run.state, verdict)
    : null;
  const outcomeTreatment = sessionWord
    ? {
        tone: sessionWord.tone === 'done' ? 'run' : sessionWord.tone,
        label: sessionWord.case === 'completed' && session?.receiptMessageId ? 'Completed · receipt' : sessionWord.word,
        shortLabel: undefined,
        reason: sessionWord.reason ?? undefined,
      }
    : undefined;
  const treatment = outcomeTreatment ?? (verdict != null ? config.list.liveTreatment?.(verdict) : undefined);
  const state = run.state as unknown as Record<string, unknown>;
  const model = typeof state.model === 'string' ? state.model : null;
  const live = verdict === 'live';
  const word = treatment ? treatment.shortLabel ?? treatment.label : null;
  /* The accessible name carries what the narrow chip cannot: title, model and
     the liveness word — so the model string is never lost to the ellipsis. */
  const name = [run.title, model, word ?? 'liveness unverified'].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      className={live ? 'sb-runchip sb-runchip--live' : sessionWord?.tone === 'block' ? 'sb-runchip sb-runchip--block' : 'sb-runchip'}
      data-session-case={sessionWord?.case}
      data-testid={live ? 'live-session-card' : 'run-row'}
      title={name}
      aria-label={name}
      onClick={() => onOpenEntity?.(run.id)}
    >
      <span className="sb-runchip__top">
        {/* The verdict dot is SOLID when live and a hollow ring otherwise —
            pulse belongs to the §9.2 activity signal, which this body is not
            handed, so an animated dot would present a fact nobody measured. */}
        <span
          className={live ? 'sb-runchip__dot sb-run__dot--run' : 'sb-runchip__dot sb-runchip__dot--ring'}
          aria-hidden
        />
        <span className="sb-runchip__title">{run.title}</span>
      </span>
      {treatment ? (
        <span
          className={`sb-word sb-word--${treatment.tone} sb-runchip__word`}
          title={treatment.reason ?? treatment.label}
        >
          {word}
        </span>
      ) : (
        <span className="sb-runchip__word">
          <HollowInline caption="No liveness verdict reached this panel for this run — the chip states that nothing was measured rather than guessing from the stored status.">
            — unverified
          </HollowInline>
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// LINKED
// ---------------------------------------------------------------------------

function LinkedSection({
  linked,
  onOpenEntity,
}: {
  linked: readonly EntitySummary[];
  onOpenEntity?: (id: string) => void;
}) {
  return (
    <CollapsibleSection
      id="linked"
      label="LINKED"
      count={linked.length}
      empty={linked.length === 0}
      testId="linked-section"
    >
      {linked.length === 0 ? (
        <p className="pn-section__empty">Nothing linked to this yet.</p>
      ) : (
        <div className="pn-chiprow">
          {linked.map((peer) => (
            <Chip key={peer.id} glyph={<KindIcon kind={peer.kind} />} onClick={() => onOpenEntity?.(peer.id)}>
              {peer.title}
            </Chip>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}

// ---------------------------------------------------------------------------
// Registry reads — every per-kind answer in this file comes through here
// ---------------------------------------------------------------------------

/**
 * `StatusSource` → the `EntityState` member it names.
 *
 * A VERBATIM TWIN of `chrome.tsx`'s private map, duplicated because that one
 * is not exported and this lane may not edit that file. Two copies of one
 * mapping can drift; the fix is an export from `detail/chrome.tsx`, proposed
 * to the coordinator rather than taken unilaterally.
 */
const STATUS_FIELD: Record<Exclude<StatusSource, 'none'>, string> = {
  status: 'status',
  sessionStatus: 'status',
  // A container's nine-value lifecycle also lands on `EntityState.status`.
  containerStatus: 'status',
  prState: 'state',
  profileStatus: 'status',
  memberRole: 'role',
  equipped: 'equipped',
};

function statusFieldOf(config: KindConfig): string | null {
  const source = config.panel.statusPill?.source ?? config.chip.tintBy;
  return source === 'none' ? null : STATUS_FIELD[source];
}

function statusValueOf(summary: EntitySummary): string | null {
  const field = statusFieldOf(getKind(summary.kind));
  if (!field) return null;
  const raw = (summary.state as unknown as Record<string, unknown>)[field];
  return typeof raw === 'string' ? raw : null;
}

/**
 * A kind belongs in RUNS when its registry row PRESENTS A LIVENESS VERDICT.
 * That is the definition the region needs — "these are the rows a seam verdict
 * speaks about" — and it is a registry fact, so a future kind that gains a
 * `liveTreatment` appears here without this file being touched.
 */
function isRunKind(summary: EntitySummary): boolean {
  return getKind(summary.kind).list.liveTreatment != null;
}

/**
 * THE EDGE TYPES THAT HAVE THEIR OWN SECTION, and therefore must not also be
 * swept into LINKED.
 *
 * THE FAILURE CLASS THIS SET EXISTS FOR — worth stating once, because it has
 * now recurred: `peersOf` pushes every endpoint of every group, which is
 * correct only while the edge registry is narrow. Twice a migration has widened
 * it underneath this function and given an edge BEHAVIOURAL semantics without
 * this file knowing:
 *
 *   · `remembers` (085 + P2) — a task's remembered memories are injected into
 *     every session spawned on it. It rendered as an anonymous LINKED chip.
 *   · `triggered_by` (086) — "this task exists because that loop fired". Run
 *     history and provenance, and it would have rendered the same way.
 *
 * A type-blind sweep cannot see either, and no declared-block guard can catch
 * it because nothing is declared. So each type that carries meaning gets a
 * NAMED SECTION and joins this set. Exactly these groups and nothing broader:
 * every other edge type still belongs in LINKED, which is what the test holds.
 *
 *   · `contains` (2026-08-12) — curated collection membership, the third
 *     recurrence of the class. It gets the COLLECTIONS section (the
 *     `membership` block) with add/remove, instead of an anonymous chip.
 */
const OWN_SECTION_EDGES: ReadonlySet<string> = new Set(['remembers', 'triggered_by', 'contains']);

function peersOf(detail: EntityDetail, skipEdges?: ReadonlySet<string>): EntitySummary[] {
  const out: EntitySummary[] = [];
  for (const group of [...detail.connections.outgoing, ...detail.connections.incoming]) {
    if (OWN_SECTION_EDGES.has(group.type)) continue;
    for (const edge of group.edges) {
      if (skipEdges?.has(edge.id)) continue;
      out.push(edge.source.id === detail.id ? edge.target : edge.source);
    }
  }
  return out;
}

function dedupe(items: readonly EntitySummary[]): EntitySummary[] {
  const seen = new Set<string>();
  const out: EntitySummary[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Scalars only; `null` skips the cell rather than printing the word "null". */
function renderScalar(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return null;
}

function humanizeKey(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
