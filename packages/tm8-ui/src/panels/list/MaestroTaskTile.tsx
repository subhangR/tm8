import type { ReactNode, RefObject } from 'react';
import type { ActorSummary } from '@tm8/contract';
import type { PillTone } from '../../kit';
import { Avatar } from '../../kit';
import { actorName } from '../../domain/actors';
import { useMobileSurface } from '../../mobile/surface';
import { useFreshGlow } from '../../domain/useFreshGlow';
import { ChildCountToggle } from './ChildCountBadge';
import './maestro-task-tile.css';

export interface TaskTileProgress {
  done: number;
  total: number;
}

export interface MaestroTaskTileProps {
  /* React 19 widened `useRef<T>(null)` to `RefObject<T | null>`; a prop typed
     `RefObject<T>` can no longer receive one. The null is real — the ref is
     null before mount — so the type is corrected to admit it rather than
     cast at the call sites, which would move a real case into a blind spot. */
  rootRef: RefObject<HTMLDivElement | null>;
  id: string;
  title: string;
  depth: number;
  selected: boolean;
  attention: boolean;
  attentionReason?: string;
  /** Attention v2: the chip that replaces the words, when the store has one. */
  attentionChip?: ReactNode;
  /** The chip's tone, so the tint follows the level (urgent red, FYI grey edge). */
  attentionTone?: 'fyi' | 'wait' | 'block';
  /* NO `completed` PROP. The tile took one, turned it into `pn-tt--completed`
     and struck the title through — and `category === 'done'` is the server's
     RESOLUTION predicate, which `152_universal_status.sql` seeds the fact kinds
     (commit, message, file, memory, artifact) into on purpose. Every artifact
     row rendered as completed work. The mark is gone for every kind, so the
     prop is gone with it rather than left as a dead hook; completion is said by
     `status` below, which the Done tab and the status glyph already read. */
  /** `deletedAt != null` — this task was FILED AWAY, at whatever status. This
      is the ONE axis the tile still paints, and it is never a category (C2).
      The session tile has carried this distinction all along. */
  archived: boolean;
  childCount: number;
  childrenExpanded: boolean;
  onToggleChildren?: () => void;
  /** `↑ parent`, after the title, when this root's parent is not listed. */
  parentCrumb?: ReactNode;
  /** Drawn only to hold subtasks that matched the tab (task 01a14b92). */
  context?: boolean;
  onSelect?: () => void;
  status: {
    label: string;
    title?: string;
    tone: PillTone;
    hollow: boolean;
    streaming: boolean;
  };
  /**
   * The status mark as a live CONTROL, when the host has one to give. Absent ⇒
   * the mark stays the read-only dot it has always been, so a kind whose state
   * nothing may write cannot end up with a status that looks pressable — which
   * is the exact defect this prop exists to fix for the kinds that do.
   *
   * The control is handed its glyph rather than drawing one: tone and
   * hollowness are resolved HERE, against the liveness precedence this tile's
   * host owns, and a refused control must wear the same mark as a live one.
   */
  statusControl?: ReactNode;
  /**
   * The Workspace browser's leading icon (`rowLead="icon"`). Present ⇒ it
   * replaces the chevron slot AND the status mark (the status control with
   * it); the visually-hidden status word stays. Absent ⇒ as before.
   */
  lead?: ReactNode;
  /**
   * Acceptance criteria done of total, drawn as a trailing `3/8` on the
   * collapsed row. The lead mode drops the status mark, so without this the
   * Work browser's task rows said nothing about how far along a task is.
   * Absent, or `total === 0`, draws nothing: no criteria is not 0%.
   */
  progress?: TaskTileProgress | null;
  assignees: readonly ActorSummary[];
  /**
   * Provenance, shown only when nobody is assigned. Almost every task in a
   * real space is unassigned, so an assignee-only avatar slot renders a list
   * with no faces at all — while `createdBy` is never null. The fallback is
   * labelled "created by" rather than reusing the assignee wording, because
   * showing a creator as an assignee would be a lie.
   */
  creator: ActorSummary | null;
  /** Compact facts that stay visible on the collapsed tile. */
  badges?: ReactNode;
  /**
   * THE QUIET ROW'S THREE NEW SLOTS (task 01a1469f, design doc 01a1465d §6).
   * Handed in as nodes rather than derived here, because every one of them is
   * a fact about the ENTITY and this component knows no kind: `urgent` is the
   * only priority a row still shows, `time` is the row's own clock, and
   * `rowMenu` is the `⋯` that takes the time's place on hover.
   *
   * The ORDER they land in is this component's business and not the host's,
   * which is the same reason `actions` is one slot rather than three.
   */
  urgent?: ReactNode;
  time?: ReactNode;
  rowMenu?: ReactNode;
  actions: ReactNode;
  detailsExpanded: boolean;
  flowOpen: boolean;
  onToggleDetails(): void;
  children?: ReactNode;
}

/**
 * Direct tm8 port of Maestro's `TaskTile` / `pn-tt` component. The layout and
 * class anatomy stay Maestro's; its props are deliberately view-model shaped
 * so the registry adapter can supply tm8 data without this component knowing
 * an entity kind or inventing Maestro-only fields.
 */
export function MaestroTaskTile(props: MaestroTaskTileProps) {
  const {
    rootRef,
    id,
    title,
    depth,
    selected,
    attention,
    attentionReason,
    attentionChip,
    attentionTone,
    archived,
    childCount,
    childrenExpanded,
    onToggleChildren,
    parentCrumb,
    context = false,
    onSelect,
    status,
    statusControl,
    urgent,
    time,
    rowMenu,
    lead,
    progress,
    assignees,
    creator,
    badges,
    actions,
    detailsExpanded,
    flowOpen,
    onToggleDetails,
    children,
  } = props;
  const { oneSurface } = useMobileSurface();
  const hasChildren = childCount > 0 && onToggleChildren != null;
  const glow = useFreshGlow(id);
  const attentionMark = attentionChip ?? (
    attention ? <span className="pn-tt__attention" title={attentionReason}>Needs attention</span> : null
  );
  // In the workspace sidebar a parent link or attention chip can consume
  // most of the title's line. Group them with the other facts below it.
  const facts = lead && (parentCrumb || attentionMark)
    ? <>{parentCrumb}{attentionMark}{badges}</>
    : badges;

  return (
    <div
      {...glow.attrs}
      ref={rootRef}
      className={[
        'pn-tt',
        archived ? 'pn-tt--archived' : '',
        selected ? 'pn-tt--active' : '',
        attention ? 'pn-tt--attention' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-attention-tone={attention ? attentionTone : undefined}
      data-testid="list-tile"
      /* The flight layer's anchor, on all three anatomies (PR #591 review).
         No control-card kind opts into `tree.messagePulse` today, so this is
         dead weight right now — and that is exactly why it is here: without
         it, enabling the flight for such a kind resolves routes normally and
         then silently drops EVERY measurement, which reads as "the animation
         does not work" rather than as a missing attribute. */
      data-flight-anchor={id}
      data-depth={depth}
      data-tree="true"
      data-children={childCount || undefined}
      data-context={context ? 'true' : undefined}
      data-details={detailsExpanded ? 'open' : undefined}
      data-flow={flowOpen ? 'open' : undefined}
      data-streaming={status.streaming ? 'true' : 'false'}
      data-anatomy="control-card"
    >
      <div className="pn-tt__main" onClick={onSelect}>
        {lead ? (
          <span className="pn-tt__status pn-tt__status--lead">
            {lead}
            <span className="pn-tt__status-text">{status.label}</span>
          </span>
        ) : (
          <>
        {/* THE CHEVRON SLOT IS A SPACER NOW. The children are the count on
            the status mark's corner (task 01a14b92), so this keeps the column
            the status mark lines up in and stops being a control — two
            controls with the accessible name "Expand X, 2 children" on one row
            read as one broken control. */}
        <span className="pn-tt__arrow pn-tt__arrow--empty" aria-hidden>
          <ChevronRight />
        </span>

        {/* The visually-hidden word stays in BOTH forms: it is the row's own
            read-out of the fact, and a status a sighted user reads as a dot
            must not become unreadable to a screen reader merely because the
            dot has become pressable. The wrapper's `title` does go when a
            control is present — the control carries its own, and two native
            tooltips on one 16px target is one too many.

            The subtask count rides this icon's corner, as the sub-session
            count rides the agent icon — it used to sit in a `display: none`
            node beside a chevron that was drawn OVER this dot. */}
        <span className="pn-tt__status" title={statusControl ? undefined : (status.title ?? status.label)}>
          {statusControl ?? (
            <MaestroStatusGlyph
              tone={status.tone}
              hollow={status.hollow}
              streaming={status.streaming}
            />
          )}
          <span className="pn-tt__status-text">{status.label}</span>
          {/* The children, on the status mark's corner — the disclosure. The
              mark itself is the state picker here, so the count is the button
              (task 01a14b92: one rule for every tree kind, no `▸ N` chip). */}
          {hasChildren ? (
            <ChildCountToggle
              count={childCount}
              expanded={childrenExpanded}
              rowTitle={title}
              onToggle={onToggleChildren}
            />
          ) : null}
        </span>
          </>
        )}

        {urgent}

        <button
          type="button"
          className="pn-tt__title"
          title={title}
          aria-current={selected ? 'true' : undefined}
          onClick={(event) => {
            event.stopPropagation();
            onSelect?.();
          }}
        >
          {title}
          {glow.srSuffix ? <span className="sr-only">{glow.srSuffix}</span> : null}
        </button>

        {!lead && parentCrumb}

        <TaskProgressFigure progress={progress} />

        {assignees.length > 0 ? (
          <div className="pn-tt__inline">
            <span
              className="pn-av-group"
              role="img"
              aria-label={`Assigned to ${assignees.map((actor) => actorName(actor)).join(', ')}`}
              title={`Assigned to ${assignees.map((actor) => actorName(actor)).join(', ')}`}
            >
              {assignees.slice(0, 3).map((actor) => (
                <Avatar
                  key={actor.id}
                  actorId={actor.id}
                  provenance={actor.isAgent ? 'agent' : 'human'}
                  label={actor.displayName}
                  src={actor.avatar}
                  /* 15, not 20 — nothing in this row may exceed the 17px that
                     sets a session row's height, or the row grows past the
                     shared floor for the one reason CSS alone cannot fix. */
                  size={15}
                />
              ))}
            </span>
          </div>
        ) : creator ? (
          <div className="pn-tt__inline">
            <span
              className="pn-av-group pn-av-group--creator"
              role="img"
              aria-label={`Created by ${actorName(creator)}, unassigned`}
              title={`Created by ${actorName(creator)} · unassigned`}
            >
              <Avatar
                actorId={creator.id}
                provenance={creator.isAgent ? 'agent' : 'human'}
                label={creator.displayName}
                src={creator.avatar}
                size={15}
              />
            </span>
          </div>
        ) : null}

        {!lead && attentionMark}

        {/* THE TIME, AND THE `⋯` THAT TAKES ITS SLOT ON HOVER (§6). Both are
            `flex: none` in the same trailing position and only one is drawn at
            a time, so the row's width is identical hovered and not. */}
        {time}
        {rowMenu}

        <div className="pn-tt__actions lp__cluster">
          {!oneSurface || detailsExpanded ? actions : null}
          <button
            type="button"
            className={detailsExpanded ? 'pn-tt__ind pn-tt__ind--open' : 'pn-tt__ind'}
            aria-label={`${detailsExpanded ? 'Collapse' : 'Expand'} details for ${title}`}
            aria-expanded={detailsExpanded}
            onClick={(event) => {
              event.stopPropagation();
              onToggleDetails();
            }}
          >
            <ChevronDown />
          </button>
        </div>
      </div>

      {facts ? <div className="pn-tt__badges">{facts}</div> : null}

      {detailsExpanded ? (
        <div className="pn-tt__meta" onClick={(event) => event.stopPropagation()}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** The row's `done/total` criteria figure; nothing when there are no criteria. */
export function TaskProgressFigure({ progress }: { progress?: TaskTileProgress | null }) {
  if (!progress || progress.total <= 0) return null;
  const done = Math.max(0, Math.min(progress.done, progress.total));
  const complete = done >= progress.total;
  const label = `${done} of ${progress.total} acceptance criteria done`;
  return (
    <span
      className={complete ? 'pn-tt__progress pn-tt__progress--done' : 'pn-tt__progress'}
      role="img"
      aria-label={label}
      title={label}
      data-testid="task-progress"
      data-complete={complete ? 'true' : 'false'}
    >
      {done}/{progress.total}
    </span>
  );
}

/**
 * The status mark is a DOT, not a ring.
 *
 * It used to be a 16px ring with a smaller ring or centre pip inside it, which
 * read as a heavy checkbox and dominated a 13px title. A running task now
 * shows exactly what the eye is looking for — one green dot — and a not-yet-
 * started one shows the same dot hollowed out. Tone carries the meaning
 * (`run` is green), so nothing here hard-codes a colour.
 */
export function MaestroStatusGlyph({
  tone,
  hollow,
  streaming,
}: {
  tone: PillTone;
  hollow: boolean;
  streaming: boolean;
}) {
  return (
    <span
      className={[
        'pn-stat',
        `pn-stat--${tone}`,
        hollow ? 'pn-stat--hollow' : 'pn-stat--solid',
        streaming ? 'pn-stat--streaming' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-hidden
    >
      <span className="pn-stat__dot" />
    </span>
  );
}

/*
 * Chevrons are SVG, not the text glyphs `›` and `⌄`. Typographic arrows sit on
 * their own font's baseline, so the disclosure caret and the details caret
 * landed at different optical heights from the dot beside them — the visible
 * "icons aren't aligned" defect. A path in a square viewBox centres exactly.
 */
function ChevronRight() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M6 3.5L10.5 8L6 12.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M3.5 6L8 10.5L12.5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
