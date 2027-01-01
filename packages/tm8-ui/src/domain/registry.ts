/**
 * THE KIND REGISTRY — the spine (LLD §2).
 *
 * One module drives routes, origin validation, palette entries, menu-ref
 * validation, both universal primitives, and the Z4 layouts. Totality over
 * `CoreEntityKindSchema` (16 kinds) is asserted by `registry.test.ts` — the
 * WLT §2.1 law — plus the single `c:*` fallback row that makes every custom
 * kind land on the generic archetype for free.
 *
 * Slugs, reserved words and route strategies follow WLT §2.1 exactly.
 *
 * D13 (2026-07-28): per-kind `defaultMode`/`hiddenModes` values are authored
 * here from kind semantics — neither WLT nor TM8-UI-SPEC-FINAL supplies any
 * per-kind registry DATA; both stop at the shape. `'graph'` is NEVER a member
 * of `hiddenModes` for any kind: R7 requires it visible-and-disabled in the
 * switcher, which is a different state from hidden-by-config.
 *
 * Chip glyphs were text placeholders in the canvases' own idiom, and this
 * header always said replacing them would be a DATA edit here that touched no
 * component. That edit landed: every row now carries `iconArt` — a drawn mark
 * on a 16×16 grid (`kind-art.ts`), rendered by `KindIcon`. The text `icon`
 * stays as the fallback a string-only surface can print. No component changed
 * shape to receive it, exactly as promised.
 */
import { normalizeKindAlias, type CoreEntityKind, type CustomEntityKind, type EntityKind } from '@tm8/contract';
import type {
  ActionRef,
  AssignControl,
  CollectionMode,
  ContentBlockRef,
  DateControl,
  FilterSpec,
  KindConfig,
  ListConfig,
  StatusCategoryTab,
  ListRowFacts,
  LiveTreatment,
  MembershipListControl,
  QueryFilter,
  SortSpec,
  StateControl,
  ValueControl,
} from './types';
import { CUSTOM_KIND_FALLBACK, VIEWER_ACTOR } from './types';
import { KIND_ART } from './kind-art';
import { CRAFT_KIND } from './craft';
/* The container refusals live with the verbs that raise them, so the sentence
   a button refuses with and the sentence this row declares are one string. */
import { CONTAINER_CAPABILITY_REASONS } from './actions';
import type { SessionLiveness } from '../data/seam';
import { SESSION_TABS, sessionNeedsAttentionOf } from './session-outcome';
import { storyTileProgress, taskTileProgress } from './progress';

/** WLT §2.1 reserved words — never a kind slug. */
export const RESERVED_SLUGS: readonly string[] = [
  'home',
  'feed',
  'inbox',
  'workspace',
  'settings',
  'space-admin',
  'node-admin',
  'channel',
  'e',
  'k',
];

export const ALL_MODES: readonly CollectionMode[] = ['list', 'board', 'tree', 'feed', 'gallery', 'graph'];

// ---------------------------------------------------------------------------
// Shared filter / sort vocabulary (contract-shaped — the seam executes these
// without translation)
// ---------------------------------------------------------------------------

const NOT_DELETED: QueryFilter = { deleted: 'exclude' };

/* TASK_OPEN_STATUSES / TASK_CLOSED_STATUSES ARE GONE (phase 9's rename table).
   They were a hand-kept bucketing of task status LITERALS — one of the six
   incompatible bucketings the program set out to retire — and every reader of
   them now reads `filters.category` instead, which is the same partition
   expressed once, on the server, for every kind. A space that names its own
   statuses is bucketed correctly without editing this file. */

/**
 * The per-status refinement chip — FINER than the tab row, never a rival to it.
 * The tabs partition by category; this narrows to one status inside one.
 *
 * EACH OPTION CARRIES ITS CATEGORY ALONGSIDE ITS STATUS, and that second
 * member is doing real work. `narrow()` detects a contradiction by
 * INTERSECTING ARRAYS UNDER THE SAME KEY, so before phase 7 — when the tab
 * also spoke `status` — picking `Done` on the Open tab produced an empty
 * intersection and the panel said "these two contradict this tab" instead of
 * going quietly blank. The tabs speak `category` now, and a `status` chip
 * beside a `category` tab is two different keys: the merge would succeed, the
 * server would answer honestly with nothing, and the user would be back in
 * front of the unexplained empty list this refusal was built for.
 *
 * Declaring the category makes the relationship VISIBLE TO THE EXISTING RULE
 * rather than adding a new one. On its own tab it narrows to itself and costs
 * nothing (`['done'] ∩ ['done']`); on any other tab the intersection is empty
 * and the refusal fires exactly as it always did.
 *
 * The mapping mirrors `TASK_STATE_CONTROL`'s and, through it, migration 147's.
 */
const statusFilter: FilterSpec = {
  id: 'status',
  label: 'Status',
  multi: true,
  options: [
    { id: 'open', label: 'Open', filter: { status: ['open'], category: ['to_do'] } },
    { id: 'pulled', label: 'Pulled', filter: { status: ['pulled'], category: ['to_do'] } },
    { id: 'working', label: 'Working', filter: { status: ['working'], category: ['in_progress'] } },
    {
      id: 'in_review',
      label: 'In review',
      filter: { status: ['in_review'], category: ['in_progress'] },
    },
    { id: 'blocked', label: 'Blocked', filter: { status: ['blocked'], category: ['in_progress'] } },
    { id: 'done', label: 'Done', filter: { status: ['done'], category: ['done'] } },
    {
      id: 'cancelled',
      label: 'Cancelled',
      filter: { status: ['cancelled'], category: ['cancelled'] },
    },
  ],
};

/**
 * D67 — the task state picker the expanded row draws.
 *
 * ORDER IS THE WORKFLOW as this node actually enforces it, which is to say:
 * barely. `set_work_state` accepts ANY of these from ANY current value — there
 * is no transition matrix in the database — so this list is a vocabulary in
 * reading order, not a state machine, and it must not pretend otherwise by
 * hiding options that "cannot" come next. When a real workflow lands (keyed on
 * the `type` axis, space-scoped like `task_axes`), it narrows THIS list; the
 * control does not change shape.
 *
 * `done` routes through `complete`, the only operation permitted to write it,
 * and it carries a real gate: every acceptance criterion must be checked
 * first. `cancelled` does NOT — the work verb writes it directly, and it also
 * DELETES the actor's `working_on` edge, exactly as `open` does.
 */
/**
 * The task priority picker.
 *
 * TONES MATCH `tile-badges.ts:PRIORITY_TONE` VALUE FOR VALUE. The collapsed
 * row's tag and this picker paint the same fact, and D67's "the picker and the
 * badge cannot disagree" rule applies here for the same reason it applies to
 * state — it is just enforced by matching data rather than by sharing a
 * `statusPill` spec, because priority has no pill spec to share.
 *
 * The vocabulary is `PatchTaskInput['priority']` exactly. It is written through
 * the ordinary content patch, so it is VERSION-GUARDED: a stale row earns a
 * 409 the user is told about, rather than a last-write-wins overwrite.
 */
const TASK_PRIORITY_CONTROL: ValueControl = {
  source: 'priority',
  label: 'Priority',
  emptyLabel: 'no priority',
  /* Ascending, and UPPER-CASE to the letter of `tile-badges.ts`, which renders
     the same fact as `v.toUpperCase()`. The tones already match value for
     value; matching the WORD too is the other half of "the picker and the
     badge cannot disagree" — a control reading `urgent` beside a badge reading
     `URGENT` is two spellings of one fact, and the tile draws both. */
  options: [
    { id: 'low', label: 'LOW', tone: 'idle' },
    { id: 'medium', label: 'MEDIUM', tone: 'idle' },
    { id: 'high', label: 'HIGH', tone: 'block' },
    { id: 'urgent', label: 'URGENT', tone: 'block' },
  ],
};

/**
 * THE DUE DATE ON THE STRIP — user report 2026-08-28: "the task detail panel
 * should have an option to select due date. is it already there in the model,
 * i dont see it in the entity detail panel."
 *
 * It WAS in the model, end to end, and the answer to why they could not see it
 * is the whole reason this control exists. Two facts compounded:
 *
 *   1. The only write surface was the `editFields` dialog behind the panel
 *      header's `Edit` verb — one more field in a form, beside `Title`, where
 *      nothing about the panel suggests a date lives.
 *   2. `MetaGrid` draws a `Due` cell only when the field is SET, so on a task
 *      with no due date — every task, until someone opens that dialog — the
 *      panel says nothing about due dates at all. An unset optional field
 *      rendered as absence is indistinguishable from an unmodelled one, which
 *      is exactly the inference the report makes.
 *
 * So the due date joins status / priority / assignees ON THE STRIP, which is
 * where a user goes to set a task's attributes and where they looked. The
 * dialog row STAYS: it is the same registry `source` and the same patch, and
 * removing it would take the field off the create-adjacent surface to gain
 * nothing. This is not the duplication D67's amendment forbids — that was a
 * dead COPY of a live control on one surface; both of these write.
 */
const TASK_DUE_CONTROL: DateControl = {
  source: 'dueDate',
  label: 'Due date',
  /* Not "none": the strip's empty faces name their FIELD (`no priority`,
     `no assignee`), so a row of them reads as a list of unset things rather
     than a column of the same word four times. */
  emptyLabel: 'no due date',
};

/**
 * THE START DATE — migration 172, and the reason `dateControls` was written as
 * a LIST rather than a `dueControl` singleton one commit earlier.
 *
 * Everything that makes the due date work is field-agnostic already:
 * `RowDateControl` reads `state[control.source]`, the executor patches
 * `content[source]`, the css keys off `lp__datesel`, and `MetaGrid` suppresses
 * whatever `controlled` holds. So this is DATA, not a second control — which is
 * the whole test of whether that generalisation was real.
 *
 * `start_date` is nullable exactly as `due_date` is, so clearing is the same
 * explicit `null` through the same executor onto `p_clear_start_date`.
 */
const TASK_START_CONTROL: DateControl = {
  source: 'startDate',
  label: 'Start date',
  emptyLabel: 'no start date',
};

/**
 * Assignment is an EDGE, and this is the only place that says which one.
 *
 * `assigned_to` is registered in the database with its legal endpoint kinds,
 * and `internal.validate_edge` enforces them — so declaring the type here and
 * letting the node refuse an illegal pairing is one rule in one place, rather
 * than a client-side copy free to drift from the registry that decides.
 */
const TASK_ASSIGN_CONTROL: AssignControl = {
  source: 'assignees',
  label: 'Assigned',
  emptyLabel: 'Unassigned',
  edgeType: 'assigned_to',
  /* Both, because a task is assignable to a person OR to an agent, and the
     tile has always drawn the two in one row of avatars. The node validates
     the pairing regardless; this decides only who the menu offers. */
  actorKinds: ['member', 'team_member'],
};

/**
 * Channel membership, and it is the SAME control as assignment because it is
 * the same mechanic: pick an actor, write one edge, remove it by edge id. Only
 * three literals differ, and all three are data.
 *
 * `has_member` is registered by migration 080 as channel → {member,
 * team_member} and `internal.validate_edge` enforces those endpoints, so this
 * declares the type and lets the node refuse anything illegal — one rule in
 * one place, exactly as `TASK_ASSIGN_CONTROL` above.
 *
 * The label is MEMBERS, not "Assigned": a member belongs to a channel and is
 * not accountable for it. `state.members` is its own field for the same
 * reason.
 */
const CHANNEL_MEMBER_CONTROL: AssignControl = {
  source: 'members',
  label: 'Members',
  emptyLabel: 'No members',
  edgeType: 'has_member',
  actorKinds: ['member', 'team_member'],
};

const TASK_STATE_CONTROL: StateControl = {
  source: 'status',
  filterKey: 'status',
  label: 'State',
  command: 'set-state',
  /* `category` MIRRORS `internal.work_status_category()` (migration 147) and
     the server's `WORK_STATUS_CATEGORY` — the ruled mapping, including its two
     judgement calls: `pulled` is `to_do` (claimed is not started) and
     `blocked` is `in_progress` (started, and stuck is not un-started). */
  options: [
    { id: 'open', category: 'to_do' },
    { id: 'pulled', category: 'to_do' },
    { id: 'working', category: 'in_progress' },
    { id: 'in_review', category: 'in_progress' },
    { id: 'blocked', category: 'in_progress' },
    { id: 'done', category: 'done', via: 'complete' },
    { id: 'cancelled', category: 'cancelled' },
  ],
};

/**
 * A work session HAS a status and may not have it set. The lifecycle is
 * OBSERVED — the node reports spawning → running → idle → exited/failed from
 * the process itself — so the expanded row shows the current value read-only
 * with this reason. That is a different statement from a kind with no state at
 * all, and collapsing the two would tell a doc and a session the same lie.
 */
const SESSION_STATE_CONTROL: StateControl = {
  source: 'status',
  filterKey: 'sessionStatus',
  label: 'State',
  command: 'set-state',
  /* A session's OBSERVED lifecycle, bucketed — for an OPEN session.

     SPEC D1 §3.2: the category now comes from the OUTCOME first —
     completed → done, stopped → cancelled — and only an open session's comes
     from its process: spawning → to_do, everything else (running, idle,
     exited, failed) → in_progress. An open session whose process ended is
     unfinished: someone has to resume, complete or stop it, so it is NOT done.
     That is why `exited` and `failed` moved here from `done` (they were done
     under 155, when a crash filed itself as finished).

     THIS TABLE IS A MIRROR. The WRITER is `internal.session_category`
     (db/migrations/302_session_outcome_and_claims.sql), the server's own copy
     is `sessionCategory` (packages/server/src/facade/status.ts), and the
     outcome-aware version on this side is `sessionCategoryOf`
     (domain/session-outcome.ts). Nothing here computes a row's tab;
     `EntitySummary.category` arrives with the row. These categories only
     narrow the STATUS FILTER CHIP, and the session list no longer shows the
     category tabs at all (it has Running · Interrupted · Completed · Stopped).

     `spawning` stays `to_do` (155): `public.execution_resume` returns an
     ended session to `spawning`, and under `to_do` that is the ruled reopen. */
  options: [
    { id: 'spawning', category: 'to_do' },
    { id: 'running', category: 'in_progress' },
    { id: 'idle', category: 'in_progress' },
    { id: 'exited', category: 'in_progress' },
    { id: 'failed', category: 'in_progress' },
  ],
  readOnlyReason:
    'A session’s state is observed, not chosen — the node reports it from the process. Use Terminate to stop a live session.',
};

const readyToPullFilter: FilterSpec = {
  id: 'ready-to-pull',
  label: 'Ready to pull',
  options: [{ id: 'ready', label: 'Ready to pull', filter: { readyToPull: true } }],
};

/**
 * THE `deleted` CHIP IS BACK, AS `archivedFilter`, AND PHASE 7 IS WHY.
 *
 * It was deleted for a good reason that has now stopped being true. It used to
 * name the same axis the TAB ROW named — Open and Done carried
 * `deleted: 'exclude'`, Archived carried `deleted: 'only'` — and since
 * `deleted` is a scalar the two controls could only agree or overrule each
 * other. Choosing `Deleted only` on the Open tab silently showed archived rows
 * under a tab labelled Open. A chip that can only contradict the tab is not a
 * filter, it is a second control for one axis.
 *
 * Phase 7 removed the archive TAB, because archived is `deleted_at` and status
 * is a workflow position — orthogonal axes, and a tab row is a partition of
 * ONE axis. With the tabs now unanimously `deleted: 'exclude'`, the chip is
 * the only control naming `deleted`, and it composes instead of contradicting:
 * "archived, in progress" is a question the old tab row could not ask at all.
 *
 * One control per axis, still. The axis just moved.
 */

/**
 * VIEWER-SCOPED CHIPS, on every collection kind.
 *
 * `assigneeIds` is an `assigned_to` EDGE server-side, not a task column, so
 * "Assigned to me" is meaningful for anything that can be assigned. Likewise
 * `needsActorId` is the union of "awaiting my review" and "mentions me", and
 * the mention half applies to every kind that can anchor a message.
 *
 * Both carry `VIEWER_ACTOR` where an id belongs; the panel substitutes the
 * real one and refuses the option when it has none. The sentinel never reaches
 * the wire — the server `assertUuid`s these members, so a leak would surface
 * as a loud `invalid_input`, not as a quiet empty list.
 */
const assigneeFilter: FilterSpec = {
  id: 'assignee',
  label: 'Assignee',
  options: [{ id: 'mine', label: 'Assigned to me', filter: { assigneeIds: [VIEWER_ACTOR] } }],
};

const attentionFilter: FilterSpec = {
  id: 'attention',
  label: 'Needs me',
  options: [{ id: 'needs-me', label: 'Needs me', filter: { needsActorId: VIEWER_ACTOR } }],
};

/**
 * Tasks get the sharper second option too. `inReviewForActorId` adds
 * `t.work_status = 'in_review'` to the predicate, so it is genuinely
 * task-only: offering it on docs would render a control that can never match.
 * Not `multi` — the two options are nested senses of the same question, and
 * unioning them would just restate `Needs me`.
 */
const taskAttentionFilter: FilterSpec = {
  id: 'attention',
  label: 'Needs me',
  options: [
    ...attentionFilter.options,
    { id: 'in-review', label: 'In review for me', filter: { inReviewForActorId: VIEWER_ACTOR } },
  ],
};

const BY_ACTIVITY: SortSpec = { key: 'activityAt_desc', label: 'Recent activity', default: true };
const BY_UPDATED: SortSpec = { key: 'updatedAt_desc', label: 'Recently modified', default: true };
const BY_CREATED: SortSpec = { key: 'createdAt_desc', label: 'Newest' };
const BY_POSITION: SortSpec = { key: 'position', label: 'Manual order' };
const BY_DUE: SortSpec = { key: 'dueDate', label: 'Due date' };
const BY_START: SortSpec = { key: 'startDate', label: 'Start date' };
const BY_PRIORITY: SortSpec = { key: 'priority', label: 'Priority' };
/* 307: least progress first (points-weighted; rows without a figure last). */
const BY_PROGRESS: SortSpec = { key: 'progress', label: 'Progress' };

/**
 * Offering a sort BESIDE the default one. Exactly one entry per kind may carry
 * `default` (§15.1, pinned by `registry.test.ts`), and both `BY_ACTIVITY` and
 * `BY_UPDATED` declare it so that either can be a kind's default — so any list
 * offering both must demote one HERE rather than at the pin.
 */
const also = (spec: SortSpec): SortSpec => ({ ...spec, default: false });

/**
 * THE FOUR SORTS EVERY ENTITY CAN ANSWER.
 *
 * The DATE sorts and `priority` are missing on purpose: server-side all three
 * coalesce absent values to a sentinel (`9999-12-31`, rank 3), so on a kind
 * with no due date every row ties and the list falls through to its id
 * tiebreak. That renders as "sorted" and is shuffled — the same class of lie
 * as a saturated page calling itself complete. A kind opts INTO them by
 * having them.
 */
const DEFAULT_SORT: readonly SortSpec[] = [BY_ACTIVITY, also(BY_UPDATED), BY_CREATED, BY_POSITION];

/**
 * COLLECTION MEMBERSHIP ON EVERY LIST (migration 101). `contains` is
 * registered collection → `*` (001:921), so any kind's rows can be curated —
 * which is why this rides `baseList` rather than being declared kind by kind.
 * One declaration powers two affordances: the expanded row's Collections
 * picker (add/remove this row) and the list's collection lens (narrow the
 * list to one set's members via `filters.edge`).
 */
const COLLECTION_MEMBERSHIP: MembershipListControl = {
  label: 'Collections & stories',
  emptyLabel: 'In no collection or story',
  edgeType: 'contains',
  setKind: 'collection',
  // The story filter on every list (282): a story holds its roots through the
  // same `contains` edge, so it is a lens and a picker target like a collection.
  alsoSetKinds: ['story'],
};

/**
 * The entity side of the `membership` BLOCK — which collections hold this
 * entity, and the affordance to add it to one. INCOMING because `contains`
 * runs collection → entity. One constant, many rows: the task's subtree
 * section and every generic body's COLLECTIONS section must be the same
 * declaration, or the two surfaces drift into two renderings of one fact.
 */
const COLLECTIONS_BLOCK: ContentBlockRef = {
  block: 'membership',
  label: 'COLLECTIONS',
  params: {
    edgeType: 'contains',
    direction: 'incoming',
    pickerKind: 'collection',
    addLabel: '+ add to collection',
    empty: 'In no collection yet.',
  },
};

/** The shape every kind gets before its own divergence is layered on. */
function baseList(
  overrides: Partial<Omit<ListConfig, 'categories'>> &
    Pick<ListConfig, 'tile'> & {
      /**
       * `null` means THIS KIND HAS NO WORKFLOW TO PROJECT — see the fact-kind
       * ruling below. Omitted still means "the ruled four".
       */
      categories?: readonly StatusCategoryTab[] | null;
    },
): ListConfig {
  return {
    quickCreate: true,
    sort: DEFAULT_SORT,
    // Universal for the same reason: `contains` accepts every dst kind, so
    // every list can be lensed by a collection and every row added to one.
    membership: COLLECTION_MEMBERSHIP,
    ...overrides,
    /* APPENDED AFTER THE OVERRIDES, DELIBERATELY. `filters` is a whole-array
       override — task and work_session both replace it — so a default entry
       is not a default at all, it is a suggestion two kinds ignore. The
       archive filter is universal by the same ruling the tabs are (it is the
       tab that was removed), so it is layered on top where a kind cannot drop
       it by declaring its own chips. Last in the row on purpose: it is an
       envelope disposition, not a property of the work. */
    filters: [...(overrides.filters ?? [assigneeFilter, attentionFilter]), archivedFilter],
    /* APPENDED AFTER THE OVERRIDES for the same reason `filters` is, and
       carrying the one ruling that changed here.

       D41 used to read: a kind opts INTO a richer partition, never out of
       having tabs at all. That was right while the four buckets meant one
       thing. Phase 5 (migration 152) gave them a second job — `is_resolved`
       answers `status_category = 'done'` — and for the five FACT KINDS the two
       jobs came apart. `152_universal_status.sql` seeds commit, message, file,
       memory and artifact to `done` deliberately, because a fact about the past
       must not block a `depends_on` forever. That `done` is a resolution
       predicate, NOT a lifecycle position: a memory is a recorded observation,
       not an intention, and it was never `to_do`.

       So those kinds were handed a four-stage tab row for a workflow they do
       not have — and, because the row defaults to `tabs[0]`, every one of them
       opened on To Do and showed NOTHING. All 24 memories in the production
       space were invisible on arrival; that is the bug this fixes, and it was a
       filter the whole time, not a failed read.

       `null` is therefore now an available state, and it means what absence
       always should have: no workflow to project, so no row. Every consumer
       already degrades correctly — `CategoryTabs` returns null for empty tabs,
       and `EntityTree` falls back to the unfiltered `{deleted:'exclude'}`. */
    categories:
      overrides.categories === null ? undefined : (overrides.categories ?? CATEGORY_TABS),
  };
}


// ---------------------------------------------------------------------------
// Category tabs (D41 + PHASE 7) — the closed four, identical on every kind
// ---------------------------------------------------------------------------

/**
 * THE FOUR TABS. One declaration, every kind, because `filters.category` asks
 * a question every kind can now answer (phase 5 gave all twenty a workflow).
 *
 * THIS FILE USED TO HOLD THREE DIFFERENT TAB ROWS — `TASK_TIERS` keyed on
 * `status` literals, `SESSION_TIERS` keyed on `sessionStatus` literals, and
 * `statelessTiers()` keyed on categories — that were meant to mean the same
 * thing and could not, because two of them named a per-kind vocabulary. A
 * session that FAILED counted as Done; a task that was CANCELLED counted as
 * Done; a custom status nobody listed counted as neither. The category is the
 * one axis every kind shares, so it is the one axis the tab row runs on, and a
 * space that invents `Triaged` files it under a tab without touching this file.
 *
 * `deleted: 'exclude'` on all four: archived rows are reached through the
 * ARCHIVE FILTER, which composes with whichever category tab is open. See
 * `archivedFilter` below and `StatusCategoryTab`'s docblock for why archived
 * cannot be a tab.
 */
const CATEGORY_TABS: readonly StatusCategoryTab[] = [
  { id: 'to_do', label: 'To Do', filter: { category: ['to_do'], deleted: 'exclude' } },
  {
    id: 'in_progress',
    label: 'In Progress',
    filter: { category: ['in_progress'], deleted: 'exclude' },
  },
  { id: 'done', label: 'Done', filter: { category: ['done'], deleted: 'exclude' } },
  { id: 'cancelled', label: 'Cancelled', filter: { category: ['cancelled'], deleted: 'exclude' } },
];

/**
 * The skill kind's own tab row, in place of the ruled four; see the skill
 * entry. Each tab keeps `deleted: 'exclude'` so the Archived chip composes
 * with it exactly as it does with a category tab.
 */
const SKILL_TABS: readonly StatusCategoryTab[] = [
  { id: 'all', label: 'All', filter: { deleted: 'exclude' } },
  { id: 'equipped', label: 'Equipped', filter: { skillEquipped: true, deleted: 'exclude' } },
  { id: 'not_equipped', label: 'Not equipped', filter: { skillEquipped: false, deleted: 'exclude' } },
  { id: 'missing', label: 'Missing files', filter: { skillMissing: true, deleted: 'exclude' } },
];

/**
 * ARCHIVED, AS A FILTER CHIP — the other half of retiring the archive tab.
 *
 * `deleted` is a SCALAR clause, so `narrow()`'s later-wins rule lets this
 * option override the `exclude` every category tab carries; picking it inside
 * the In Progress tab asks for archived in-progress rows, which the tab row
 * could never express. Not `multi`: `deleted` takes one value, and offering
 * two mutually exclusive options as though they combined would be a lie about
 * the query.
 *
 * Two options rather than one toggle because "only archived" and "archived
 * too" are different questions and the row should not make the user guess
 * which one a single chip means.
 */
const archivedFilter: FilterSpec = {
  id: 'archived',
  label: 'Archived',
  options: [
    { id: 'only', label: 'Archived only', filter: { deleted: 'only' } },
    { id: 'include', label: 'Include archived', filter: { deleted: 'include' } },
  ],
};

// ---------------------------------------------------------------------------
// work_session liveness presentation (R-UI-5: PRESENTS the seam verdict,
// never computes it)
// ---------------------------------------------------------------------------

const sessionLiveTreatment = (live: SessionLiveness): LiveTreatment => {
  switch (live) {
    case 'live':
      // T0-3 Sessions panel + T0-2 chrome strip: a live row reads `running`,
      // and `streaming` only while bytes are actually moving. `live` is the
      // live-session bar's count word (`● N live`), not a row's.
      return {
        label: 'running',
        tone: 'run',
        dot: 'solid',
        attachable: true,
        streamingLabel: 'streaming',
      };
    case 'stale':
      return {
        label: 'stale — node restarted',
        // T0-3 frame 4 rules this word at the 220px floor, verbatim.
        shortLabel: 'stale',
        tone: 'wait',
        dot: null,
        attachable: false,
        reason:
          'The record says this session is running, but the node has no live PTY for it — the node restarted since it started. Its terminal cannot be reattached.',
      };
    case 'not-running':
      return {
        // No shortLabel, deliberately: 11 chars already fits the compact
        // budget, and the tempting abbreviation `exited` would be a LIE —
        // `exited` is a WorkSessionStatus value, while `not-running` is a
        // liveness verdict. A session can be not-running without ever having
        // exited (never spawned, failed to start). Do not "shorten" this one.
        label: 'not running',
        tone: 'idle',
        dot: null,
        attachable: false,
        reason: 'This session is not running — there is no terminal to attach to.',
      };
    case 'unknown':
    default:
      return {
        label: 'running per record · unverified',
        // D27: the 9.5px chrome-strip pill cannot take the sentence. NOT
        // 'running' — the compact form must still refuse to claim life.
        shortLabel: 'unverified',
        tone: 'idle',
        dot: null,
        attachable: false,
        reason:
          'No fresh liveness snapshot from this node: the record claims running, and that claim is unverified. Unverified is never shown as live.',
      };
  }
};

/**
 * 'NEEDS YOU' grouping — the server fact plus ONE derived one (Spec D1 §5.1).
 *
 * It stays dormant for LIVE sessions, deliberately: 'idle' means the PTY
 * produced no output recently, which is QUIET, not BLOCKED, and the one time
 * this fired on idle the whole list banded as NEEDS ATTENTION. The server's
 * `summary.badges.attention` (which the call site ORs in) is still the only
 * thing that can raise a live row.
 *
 * What D1 adds is a RECORDED fact, not a liveness inference: an OPEN session
 * whose process has ENDED — crashed, lost, credential disconnected, ended
 * without completing, failed to start. Its work is unfinished and nobody is
 * running it, so someone has to resume, complete or stop it (§5.1 rows 7-11).
 * A completed session's crash is a grey fact and never fires (scenario 3).
 */
const sessionNeedsAttention = (row: ListRowFacts, _live: SessionLiveness): boolean =>
  row.sessionState !== undefined && sessionNeedsAttentionOf(row.sessionState);

// ---------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------

const ROWS: readonly KindConfig[] = [
  // -- task -----------------------------------------------------------------
  {
    kind: 'task',
    mcpEquipment: true,
    label: 'Task',
    labelPlural: 'Tasks',
    createInstant: 'title',
    icon: '◻',
    iconArt: KIND_ART.task,
    /*
     * NO `editFields`, AND SO NO EDIT DIALOG (task 01a1163a, owner ruling in
     * form 01a1164f: "no Edit dialog"). The dialog was the first write surface
     * for the two dates, and it was the right one while it was the only one.
     * It no longer is: the two-column page (`panel.layout`) edits title, both
     * dates and every other property in place, so a dialog repeating three of
     * them was a second door to the same fields, and it carried their
     * split-half `readFrom: 'state'` bookkeeping for nothing. §15.1 pins the
     * `edit` verb to this list, so dropping it drops the verb by derivation.
     */
    slug: 'tasks',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: [],
    chip: {
      glyph: '◻',
      tintBy: 'status',
      tones: {
        open: 'idle',
        pulled: 'info',
        working: 'run',
        in_review: 'wait',
        blocked: 'block',
        done: 'idle',
        cancelled: 'idle',
      },
    },
    card: { fields: ['status', 'priority', 'assignees', 'acceptance'] },
    list: baseList({
      /* THE `Current` / `Completed` SECTIONS ARE GONE (phase 7).
         They partitioned the task list on exactly the axis the tab row now
         partitions it on, so under four category tabs they were the deleted
         `deleted` chip's defect again in a different control: every row in the
         Done tab fell into a `Completed` section that is `collapsedByDefault`,
         so opening Done would have shown a collapsed heading and no work. One
         control per axis — the tabs own this one. Sections remain in the type
         for triage grouping that is NOT the status axis. */
      tree: { by: 'hierarchy', guideLines: true },
      tile: {
        anatomy: 'control-card',
        badges: [
          { source: 'status' },
          { source: 'priority' },
          { source: 'axes' },
          { source: 'assignees' },
          { source: 'acceptance' },
          { source: 'blocked' },
          { source: 'pulls' },
          { source: 'workingActors' },
        ],
        progress: taskTileProgress,
        /* §6: a task's live fact is WHO HAS IT. */
        signal: { from: 'avatar' },
      },
      primaryActions: ['run', 'coordinate'],
      filters: [assigneeFilter, taskAttentionFilter, statusFilter, readyToPullFilter],
      /* `BY_START` beside `BY_DUE`, in the order the two dates read: a task
         starts and then it is due. Both are offered because the task kind is
         the one that HAS them — the opt-in the `DEFAULT_SORT` note describes. */
      sort: [...DEFAULT_SORT, BY_START, BY_DUE, BY_PRIORITY, BY_PROGRESS],
      inlineEdit: { status: true, title: true },
      stateControl: TASK_STATE_CONTROL,
      valueControls: [TASK_PRIORITY_CONTROL],
      /* Start before due — the order they read as a pair, and the order the
         strip draws them in. */
      dateControls: [TASK_START_CONTROL, TASK_DUE_CONTROL],
      /* The per-space `type` taxonomy (and any axis the space defines). The
         vocabulary is server data, not a static options list — see the
         `ListConfig.axisControls` docblock for why this is not a
         `ValueControl`. */
      axisControls: { source: 'axes' },
      assignControl: TASK_ASSIGN_CONTROL,
      // A2: the board's DEFAULT grouping — the field the state picker
      // writes. Since W3 this is a seed, not a pin: the board's own picker
      // offers `status`, `assignee`, and `axis:<name>` per axis the
      // SPACE defines, and the choice rides the route (`q.groupBy`). The
      // server computes the groups (collections.ts groupItems); the client
      // never groups (L3).
      board: { groupBy: 'status' },
      // D44: every task ROW gets Run, not just the panel primary. It resolves
      // to the same ActionRef the panel and palette use, and its `flow:'launch'`
      // marker means the row opens the launch config rather than bare-spawning.
      rowActions: ['run', 'complete'],
    }),
    panel: {
      archetype: 'subtree',
      /* THE ATTACH PALETTE (task 01a0cfb0, decisions on 01a0008f). One chip
         per kind, each writing the link that kind already means to a task.
         Every pair was checked against the DB edge registry: `remembers`
         src * (090), `equips` src task (001), `attached_to` src
         file|doc|artifact (052) and drawing (194), `relates_to` * → *. */
      attachPalette: [
        { kind: 'memory', label: 'Memories', edgeType: 'remembers', direction: 'outgoing', create: 'composer' },
        { kind: 'drawing', label: 'Drawings', edgeType: 'attached_to', direction: 'incoming', create: 'attached' },
        { kind: 'doc', label: 'Docs', edgeType: 'attached_to', direction: 'incoming', create: 'attached' },
        { kind: 'artifact', label: 'Artifacts', edgeType: 'attached_to', direction: 'incoming' },
        {
          kind: 'skill',
          label: 'Skills',
          edgeType: 'equips',
          direction: 'outgoing',
          /* A spawn keeps the first of two same-name task skills (name key as
             in execution's `skillIdentityKey`) and skips the other. */
          titleCollision: 'A skill with this name is already equipped here. A Run loads only the first one.',
        },
        // Links, never assigns: an assignee is a task field, not an edge.
        { kind: 'team_member', label: 'Teammates', edgeType: 'relates_to', direction: 'outgoing' },
        // Context for a spawned session, by id only (never a transcript).
        { kind: 'work_session', label: 'Sessions', edgeType: 'relates_to', direction: 'outgoing' },
      ],
      /* The task's memory working set (085 widened `remembers.src_kinds` to
         the wildcard; P2 auto-injects a spawn task's remembered memories).
         Declared as the SAME block the teammate row uses — `SubtreeBody`
         renders it as one named section, so the two hosts cannot drift into
         two renderings of one fact. Before this existed these edges fell
         through `peersOf` into LINKED as anonymous chips. */
      blocks: [
        {
          block: 'memory-set',
          label: 'MEMORIES',
          params: { edgeType: 'remembers', direction: 'outgoing', dstKind: 'memory' },
        },
        /* WHY THIS TASK EXISTS, when a loop made it (086 `triggered_by`,
           src task|work_session → dst loop). Provenance, not a generic link:
           without its own row it would fall through `peersOf` into LINKED as
           an anonymous chip — the same defect `remembers` had, which is why
           both edge types now sit in `OWN_SECTION_EDGES`. */
        {
          block: 'peer-rows',
          label: 'TRIGGERED BY',
          params: {
            edgeType: 'triggered_by',
            direction: 'outgoing',
            empty: 'Not triggered by a loop — this task was created directly.',
          },
        },
        /* The entity side of collection membership (2026-08-12): which
           collections hold this task, and the affordance to add it to one.
           Same defect class as `remembers`/`triggered_by` before their own
           rows: without this the edge fell through `peersOf` into LINKED as
           an anonymous chip, and nothing could write one. */
        COLLECTIONS_BLOCK,
      ],
      /*
       * The detail header keeps Run. Coordinate and Complete remain available
       * from their task-specific surfaces. `edit` LEFT with `editFields`
       * (above): the page edits every field in place, and §15.1 would refuse
       * the verb without the list anyway.
       */
      primaries: ['run'],
      /* An agent testing this task live writes `live: <command>`; the panel
         lights a blinking Watch live beside Run. */
      liveScreen: true,
      // Git UI wave: tasks carry the git section (tracked PRs, provenance,
      // gate honesty). A registry field, so the panel never asks the kind.
      gitSection: true,
      /* The writing in a wide column, the properties in a rail beside it —
         see `PanelConfig.layout`. */
      layout: 'two-column',
      /* What this task waits on and what waits on it: one `depends_on` edge
         (src task → dst task, the CLI's `task depends_on task`) read from
         each end. */
      railRelations: [
        { kind: 'task', label: 'Depends on', edgeType: 'depends_on', direction: 'outgoing' },
        { kind: 'task', label: 'Blocks', edgeType: 'depends_on', direction: 'incoming' },
      ],
      statusPill: {
        source: 'status',
        tones: {
          open: 'idle',
          pulled: 'info',
          working: 'run',
          in_review: 'wait',
          blocked: 'block',
          done: 'idle',
          cancelled: 'idle',
        },
        labels: { in_review: 'in review' },
      },
    },
    palette: { createLabel: 'New task', primaryAction: 'run' },
  },

  // -- work_session ---------------------------------------------------------
  {
    kind: 'work_session',
    label: 'Session',
    labelPlural: 'Sessions',
    icon: '▸',
    iconArt: KIND_ART.work_session,
    slug: 'sessions',
    strategy: 'collection',
    defaultMode: 'list',
    // 'board' joined the moment board mode rendered (doc 06 §1.6): server
    // grouping guards on `state.kind === 'task'` (collections.ts groupItems),
    // so a sessions board would render one dishonest "open" column. It comes
    // back when `groupBy:'sessionStatus'` lands, as a drag-disabled board —
    // session status is observed, never chosen.
    hiddenModes: ['board', 'gallery'],
    chip: {
      glyph: '▸',
      tintBy: 'sessionStatus',
      tones: { spawning: 'wait', running: 'run', idle: 'info', exited: 'idle', failed: 'block' },
    },
    card: { fields: ['sessionStatus', 'agentTool', 'model', 'activityAt'] },
    list: baseList({
      /**
       * OPEN ON THE LIVE ONES — the reported defect, stated as data.
       *
       * A session's category is OBSERVED, not authored: 155 derives it from the
       * process (spawning→to_do, running/idle→in_progress, exited/failed→done).
       * `spawning` is the sub-second gap between "asked for" and "started", so
       * To Do holds a session only by accident of timing, and NEVER holds a
       * running one. Landing there is landing on an empty screen — 477 sessions
       * on the launch node, To Do 0 / In Progress 6 / Done 471 — which is
       * exactly the report: "doesn't show me live sessions."
       *
       * SPEC D1 §5.3 keeps the answer and changes the tab it names: the list
       * opens on RUNNING (process alive or not yet verified dead), which is
       * the question "what is running" asked directly rather than through
       * the category.
       */
      defaultCategory: 'running',
      /* SPEC D1 §5.3 (owner decision, 6 Oct): sessions get their OWN tab row,
         Running · Interrupted · Completed · Stopped, in place of the shared
         four — split first on "is the process alive", then on the outcome.
         The four partition every session (stale rows are recorded live, so
         they stay in Running), so the counts still add up to the kind total.
         The shared category stays underneath for story progress and the
         cross-kind views. */
      categories: SESSION_TABS,
      tree: { by: 'hierarchy', guideLines: true, messagePulse: true },
      tile: {
        anatomy: 'session-tree',
        badges: [
          { source: 'sessionStatus' },
          { source: 'createdBy' },
          { source: 'agentTool' },
          { source: 'model' },
          { source: 'shareMode' },
          { source: 'driveMode' },
          { source: 'workingActors' },
        ],
        pulse: { signal: 'terminal-activity', gate: 'live' },
        /* The node's verdict, never `state.status` (R-UI-5). */
        signal: { from: 'liveness' },
      },
      /* §5.3 header: "● N running" IS the Running tab's count, and
         "⚠ M interrupted" links to the Interrupted tab. */
      liveCount: {
        filter: NOT_DELETED,
        label: (n) => `● ${n} running`,
        tab: 'running',
        alertTab: { tab: 'interrupted', label: (n) => `⚠ ${n} interrupted` },
      },
      // Sessions are LAUNCHED, not created: `quickLaunch` below is the real
      // affordance, so the inherited quickCreate:true only mounted a Create
      // control that refuses. Same defect class as the rowActions note below —
      // "Keeping this true mounted a refused Save control whose full reason
      // squeezed Discussion/Connections/Activity out of the compact panel
      // row" — ruled once already; a refused control is not a control.
      quickCreate: false,
      quickLaunch: 'launch-session',
      // Beside it, not beneath it (user ruling 2026-08-12). A vanilla terminal
      // is the OTHER way to get a session, so it belongs in the same header
      // slot as the way you get an agent one — not buried in a row action,
      // where you would have to already have a session to find out how to
      // start one.
      quickStart: 'start-terminal',
      filters: [assigneeFilter, attentionFilter],
      sort: DEFAULT_SORT,
      needsAttentionGroup: sessionNeedsAttention,
      liveTreatment: sessionLiveTreatment,
      // A session title IS an authoring surface, as of 085 — the spawn-time
      // default (the first linked task's title) is a guess, and two sessions on
      // one task were called the same thing forever.
      //
      // WHY THIS WAS FALSE BEFORE, and what actually changed: keeping it true
      // mounted a REFUSED Save control whose full reason squeezed
      // Discussion/Connections/Activity out of the compact panel row. That
      // refusal was `capabilities.canEdit === false` — the node had no patch
      // door for a work_session — and `SaveControls` renders a permanent
      // disabled-with-reason in exactly that state. With the door open the
      // control renders NULL while clean, so the compact row is unaffected and
      // the earlier ruling's premise no longer holds.
      inlineEdit: { title: true },
      /**
       * THE TICK IS BACK, AND NOW IT IS A REAL VERB — USER RULING 2026-08-19:
       * "we need the tick mark there, tick marks the session done, but does not
       * close it … i want to mark sessions done, but not close them to revisit
       * later, this is through the tick mark."
       *
       * #423 removed `complete` from this array, and the removal was right for
       * the reasons it gave: the server refused the affordance, the door
       * selected `where kind = 'task'`, and there was nothing for it to write.
       * All three were true. NONE of them was a statement that the verb is
       * meaningless for a session — they were a statement that nobody had
       * built it. Migration 156 and the session arm of `entities.commands.
       * complete` build it, so the ruling that removed it ("a refused control
       * is not a control") no longer applies: it is not refused.
       *
       * SPEC D1 REPLACES THE 2026-08-19 TOGGLE. The tick now means "the WORK
       * is finished" — `session complete`, with a receipt and the claim check
       * (§4.1, §5.5) — and it is one-way: a completed row shows a fixed check
       * that cannot be unticked. Reopening is a separate, logged act — Resume on
       * a completed session whose process has closed (Q2 = B, owner 6 Oct) —
       * never an untick. It still does not close the process; the Complete
       * dialog's "Also close the process" does that.
       *
       * PER-ROW VERBS. These three slots are what the kind HAS; which verbs a
       * given row offers is its outcome × process (§5.2), resolved by
       * `sessionControlsFor` (domain/actions.ts): Complete · Terminate while
       * working, Stop on a ✓ row whose process is open, Follow-up once it has
       * closed, Resume on a stopped one, and Resume · Complete · Dismiss on an
       * interrupted one. Terminate on an OPEN session opens the §5.4 dialog.
       *
       * `resume` IS NOT IN THIS ARRAY, and that is a decision rather than an
       * omission. `rowActions` is STATIC per-kind data and `ActionAvailability`
       * has no `hidden` (a rowActions entry cannot hide itself), so a fifth
       * entry here would render a permanently refused Resume beside a live
       * Terminate on every running session — the "a refused control is not a
       * control" ruling that took the tick out in the first place. The swap is
       * per-ROW state, so the component that sees the row owns it; this array
       * keeps saying which verbs the kind HAS.
       *
       * `share-session` follows the identical reading (187). Declared here in
       * its PRIVATE half, because that is the state a session is in before
       * anyone has decided anything about it; `sharingControlFor` swaps it to
       * `unshare-session` from the row's own `shareMode`, and `unshare-session`
       * is absent from this array for exactly the reason `resume` is.
       */
      rowActions: ['complete', 'share-session', 'terminate'],
      stateControl: SESSION_STATE_CONTROL,
    }),
    panel: {
      archetype: 'terminal',
      // USER RULING 2026-07-29: terminal panels use the same compact two-row
      // geometry as tasks. Keep the destructive session verb at the right of
      // the tab row, where it does not squeeze the title/tabs/window controls
      // or the terminal canvas. (This note used to add "Complete remains
      // available from rowActions" — it does not, and never did: see the
      // rowActions block above for the three things that refused it.)
      //
      // ONE ENTRY, TWO VERBS — the process control, exactly as in the row
      // cluster: `ActionBar` draws Resume in this slot once the run has ended.
      // The panel had the identical hole and it is the worse place for it, a
      // user who opens a dead session looks here first. Declared as the one
      // verb for the same reason `rowActions` omits `resume`: this array is
      // static per-kind and listing both would put a permanently refused
      // control beside the live one.
      //
      // SPEC D1 §5.6: the slot now expands to the row's outcome verbs
      // (`sessionControlsFor`) — Complete · Terminate while working, Close
      // process on a ✓ session, Resume · Complete · Dismiss when interrupted.
      primaries: ['terminate'],
      statusPill: {
        source: 'sessionStatus',
        tones: { spawning: 'wait', running: 'run', idle: 'info', exited: 'idle', failed: 'block' },
      },
      // Already excluded from strip/footer via the terminal archetype arm;
      // the flag states the reason structurally: this body ends at a composer.
      composition: 'chat',
      z4: { immersive: true },
    },
    palette: { createLabel: 'Launch session', primaryAction: 'launch-session' },
  },

  // -- doc ------------------------------------------------------------------
  {
    kind: 'doc',
    label: 'Doc',
    labelPlural: 'Docs',
    createInstant: 'editor',
    icon: '▤',
    iconArt: KIND_ART.doc,
    slug: 'docs',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board'],
    chip: { glyph: '▤', tintBy: 'none' },
    card: { fields: ['docFormat', 'childCount', 'activityAt'] },
    list: baseList({
      tree: { by: 'hierarchy', guideLines: true },
      tile: { badges: [{ source: 'docFormat' }, { source: 'childCount' }, { source: 'messages' }] },
      // A doc's default is when it was last EDITED, not last touched — the
      // only kind that inverts the pair, which is why it lists them itself.
      sort: [BY_UPDATED, also(BY_ACTIVITY), BY_CREATED, BY_POSITION],
      inlineEdit: { title: true },
    }),
    panel: { archetype: 'reader', primaries: ['add-child'] },
    palette: { createLabel: 'New doc' },
    // A doc is what a launch most often reads, so its create offers the header.
    createHeader: true,
  },

  // -- channel (COLLECTION as of 2026-08-01 — user ruling) ------------------
  //
  // Was `special` + `slug: null` for as long as channels lived in the rail as
  // their own section. The user ruling moved them into the Entity List Panel:
  // a channel is an entity, it is listed and opened exactly like a task or a
  // doc, so it is a collection kind and the panel's kind switcher (which reads
  // `collectionKinds()`) offers it without any per-kind wiring.
  //
  // THE SLUG IS PLURAL BY NECESSITY, not by style: `channel` is a WLT §2.1
  // RESERVED word (it is the `#/s/{space}/channel/{id}` route segment), so it
  // can never be a kind slug. `channels` is not reserved and the collection
  // route it produces — `#/s/{space}/k/channels` — is a different path from
  // the `#/s/{space}/channels` view ref, which keeps working.
  //
  // `routeBuilder` deliberately KEEPS the singular channel route: that is
  // where a single channel is addressed, and it did not change just because
  // the collection got a home.
  {
    kind: 'channel',
    label: 'Channel',
    labelPlural: 'Channels',
    createInstant: 'title',
    icon: '#',
    iconArt: KIND_ART.channel,
    titleGrammar: 'slug',
    /**
     * NAME AND TOPIC, AND DELIBERATELY NOTHING ELSE (user ruling 2026-08-07,
     * task 019fd744 "feature/Channels" items 1/3/5/6).
     *
     * The ticket is a list of things a channel is NOT: not stateful, not
     * assigned, not prioritised, no acceptance criteria, no subtree, no runs,
     * no attachments. Those were never channel fields — `＋ New channel`
     * created a TASK until #42, and a task panel is what the reporter was
     * looking at. What was missing once that was fixed is the other half:
     * `channels.topic` has been readable in the hub body since the archetype
     * landed and writable from nowhere in the app.
     *
     * TOPIC IS OPTIONAL because the column is `not null default ''` (001:504)
     * — an omitted topic is a value the database already stores, not a hole.
     * `update_channel` COALESCEs a null topic to the existing one (007:1095),
     * so clearing it sends `''` and not `null`.
     *
     * MEMBERS ARE STILL NOT AN `editFields` ENTRY, and now for a different
     * reason than when this comment was written. The edge exists (`has_member`,
     * migration 080) and membership IS settable — through
     * `list.assignControl`, the same actor picker that assigns a task, because
     * membership is the same mechanic: one edge, one actor, removed by edge id.
     * An `editFields` row would be a second way to write the same edge, with
     * its own dirty-state and its own bugs. A member added there would also be
     * written by a DIFFERENT verb than the dialog's `patch_entity`, so a failed
     * save would leave the roster changed and the name not — two writes wearing
     * one Save button.
     *
     * Adding members AT CREATION is `CreateEntityInput.connections`, which
     * `attachInitialConnections` writes inside the create transaction.
     */
    editFields: [
      {
        target: 'title',
        label: 'Name',
        required: true,
        grammar: 'slug',
        placeholder: 'design-review',
      },
      {
        target: 'content',
        source: 'topic',
        label: 'Topic',
        placeholder: 'What is this channel about?',
        multiline: true,
      },
    ],
    slug: 'channels',
    strategy: 'collection',
    routeBuilder: (spaceId, id) => `#/s/${spaceId}/channel/${id}`,
    defaultMode: 'list',
    hiddenModes: ['board', 'gallery'],
    chip: { glyph: '#', tintBy: 'none' },
    card: { fields: ['channelTopic', 'unread', 'workingAgents'] },
    list: baseList({
      tree: { by: 'hierarchy', guideLines: true },
      tile: {
        badges: [{ source: 'unread' }, { source: 'workingAgents' }, { source: 'messages' }],
        signal: { from: 'count', field: 'unreadCount', label: 'unread' },
      },
      inlineEdit: { title: true },
      assignControl: CHANNEL_MEMBER_CONTROL,
    }),
    // composition:'chat' — the hub body is a conversation ending at its
    // composer: no AttachmentStrip (the composer's + owns attach) and no
    // PanelFooter below it.
    /**
     * `add-child` IS THE SUBCHANNEL VERB (user ruling 2026-08-07). The graph
     * has always allowed it — `entities.parentId` is kind-agnostic and this
     * row's `tree: { by: 'hierarchy' }` already draws the nesting — but the
     * verb rendered disabled-with-reason on every panel in the app because no
     * host ever passed an `onAction`. It is wired now (`views/useEntityVerbs`),
     * so the channel that is open is the parent of what it creates.
     */
    /**
     * `threads: true` — a channel reads as THREAD ROOTS (`channel_threads_v1`)
     * and opens each branch in a thread pane (slice 2 of the Slack-threads
     * programme). Registry data rather than a kind check in the surface: the
     * session chat mounts the SAME ChannelScreen and must keep its flat,
     * replies-inline read (threading sessions is explicitly out of scope —
     * channels end-to-end first).
     */
    panel: { archetype: 'hub', composition: 'chat', threads: true, primaries: ['edit', 'add-child'] },
    palette: { createLabel: 'New channel' },
  },

  // -- voice_channel (special strategy — a ROOM, not a feed) ----------------
  //
  // Deliberately `special` + `slug: null`, exactly like `channel`: that keeps
  // it OUT of `collectionKinds()`, so it is neither a list-kind switcher entry
  // nor a menu-editor row. The rail supplies voice rows from a DYNAMIC group
  // over the space's live voice entities, the same way Collab v2 supplies
  // channel rows — a `k/` collection list would be a second, divergent home.
  //
  // Adapted from `channel` rather than copied: a voice channel carries NO
  // message feed and NO topic (its contract content arm is `{ kind }` and
  // nothing else), so `channelTopic` / `unread` / `messages` have no honest
  // source here and are absent instead of rendering empty.
  {
    kind: 'voice_channel',
    label: 'Voice channel',
    labelPlural: 'Voice channels',
    // A placeholder in the canvases' own monochrome text idiom (see the module
    // header): a speaker glyph from the pictograph block tofus in the system
    // font, so the audio note stands in until the canvas-extracted set lands.
    icon: '♪',
    iconArt: KIND_ART.voice_channel,
    titleGrammar: 'slug',
    slug: null,
    strategy: 'special',
    routeBuilder: (spaceId, id) => `#/s/${spaceId}/voice/${id}`,
    defaultMode: 'list',
    hiddenModes: ['board', 'gallery'],
    chip: { glyph: '♪', tintBy: 'none' },
    card: { fields: ['workingActors', 'activityAt'] },
    list: baseList({
      tree: { by: 'hierarchy', guideLines: true },
      tile: { badges: [{ source: 'workingActors' }] },
      inlineEdit: { title: true },
    }),
    // `hub` matches `channel`'s archetype, but WITHOUT `add-child`: a voice
    // room has no child-authoring surface to promise.
    panel: { archetype: 'hub' },
    palette: { createLabel: 'New voice channel' },
  },

  // -- message (anchored strategy — no k/ view) -----------------------------
  {
    kind: 'message',
    label: 'Message',
    labelPlural: 'Messages',
    icon: '✉',
    iconArt: KIND_ART.message,
    slug: null,
    strategy: 'anchored',
    // Canonical route = the containing channel + ?msg=. Parent missing ⇒
    // e/{messageId} with a tombstone banner and NO companion (WLT §2.1).
    defaultMode: 'feed',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '✉', tintBy: 'none' },
    card: { fields: ['messageAuthor', 'excerpt', 'activityAt'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'messageAuthor' }, { source: 'points' }] },
      sort: [BY_CREATED, BY_ACTIVITY],
      // A FACT KIND (migration 152 `kind_seeds_done`): born `done` as a
      // resolution predicate, with no lifecycle to project. No tab row.
      categories: null,
    }),
    panel: { archetype: 'generic', blocks: [{ block: 'fields', label: 'MESSAGE' }] },
  },

  // -- member ---------------------------------------------------------------
  {
    kind: 'member',
    label: 'Member',
    labelPlural: 'Members',
    icon: '◍',
    iconArt: KIND_ART.member,
    slug: 'members',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: {
      glyph: '◍',
      tintBy: 'memberRole',
      tones: { owner: 'brand', admin: 'info', member: 'idle' },
    },
    card: { fields: ['memberRole', 'score', 'taskDoneCount'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'entityActor' }, { source: 'memberRole' }, { source: 'score' }, { source: 'taskDoneCount' }] },
    }),
    panel: {
      archetype: 'profile',
      statusPill: { source: 'memberRole', tones: { owner: 'brand', admin: 'info', member: 'idle' } },
      /* T0-4 MEMBER frame (oracle lines 400–448). The anatomy IS this list —
         ProfileBody carries no kind branch, so the human frame and the agent
         frame below differ only in the blocks their row declares. */
      blocks: [
        {
          block: 'identity',
          params: { provenance: 'human', tagKey: 'role', caption: 'human member', presence: true },
        },
        {
          block: 'stat-tiles',
          params: { tiles: 'taskDoneCount=tasks done,score=points,teamMembers=teammates' },
        },
        { block: 'items', label: 'TEAMMATES OWNED', params: { source: 'teamMembers' } },
        { block: 'items', label: 'CURRENT WORK', params: { source: 'work', statusKey: 'status' } },
      ],
    },
  },

  // -- team_member ----------------------------------------------------------
  {
    kind: 'team_member',
    mcpEquipment: true,
    label: 'Teammate',
    labelPlural: 'Teammates',
    icon: '◆',
    iconArt: KIND_ART.team_member,
    slug: 'teammates',
    strategy: 'collection',
    defaultMode: 'list',
    /* `tree` is NOT hidden: db/migrations/002_identity.sql:110 rules that the
       org tree IS the entity hierarchy (leader = parent), so the generic
       EntityTree — which builds from `parentId` and roots orphans rather than
       dropping them — renders the team structure with no teammate-specific
       code. A flat team draws one flat level, which is the honest picture of a
       team nobody has given a leader. */
    hiddenModes: ['board'],
    chip: { glyph: '◆', tintBy: 'none' },
    card: { fields: ['owner', 'model', 'liveWork'] },
    list: baseList({
      tile: {
        badges: [{ source: 'entityActor' }, { source: 'owner' }, { source: 'agentTool' }, { source: 'model' }, { source: 'liveWork' }],
        /* Busy is `state.liveWork` being present — the same field the card
           reads two lines up, so the dot and the card cannot disagree. */
        signal: { from: 'presence', field: 'liveWork' },
        face: true,
      },
      inlineEdit: { title: true },
      tree: { by: 'hierarchy', guideLines: true },
      /* Memories, skills and connectors all resolve through the parent chain
         at spawn, so the org tree is also the map of who knows what. */
      map: {
        by: 'hierarchy',
        link: 'Builds on',
        verb: 'builds on',
        passes: 'Its memories, skills and connectors come down from the teammate it builds on.',
        rules: true,
      },
    }),
    panel: {
      archetype: 'profile',
      primaries: ['coordinate'],
      /* T0-4 AGENT frame (oracle lines 452–496), verbatim in order… */
      blocks: [
        /* ADDITION, above the frame: who this is, as a bot you can turn and change. */
        { block: 'bot' },
        { block: 'bio', params: { source: 'identity' } },
        /* `memories=Memories` is GONE from this grid, and its removal is a fix
           rather than a trim: `FieldValue` prints an array as its length, the
           source was the `team_members.memories` jsonb, and migration 084
           emptied that column after moving every entry into the graph. The cell
           could only ever print `0` — a measurement-shaped zero for a column
           nobody writes. The real working set is the `memory-set` block below,
           read from the `remembers` edges 084/085 established. */
        {
          block: 'field-grid',
          params: { fields: 'model=Model,agentTool=Tool,owner=Owner' },
        },
        { block: 'live-work', params: { source: 'liveWork' } },
        /* No label: the block draws its own `SKILLS · n` head with the
           `+ Equip skill` verb beside it. */
        { block: 'skill-equipment' },
        /* The working set that spawn actually injects (`loadSpawnContext`).
           Edge-backed and kind-free: 085 widened `remembers.src_kinds` to the
           wildcard, so this identical row on a task panel needs no new code. */
        {
          block: 'memory-set',
          label: 'MEMORIES',
          /* `dstKind` is what the authoring flow creates when this set gains a
             member. It is DATA here and not a literal in the authoring lane
             because §15.2 is enforced there by `no-kind-literals.test.ts`: the
             create/save flows must reach a kind through the registry, so the
             row that declares the block also declares what the block authors. */
          params: { edgeType: 'remembers', suggestedType: 'may_remember', direction: 'outgoing', dstKind: 'memory', count: true },
        },
        {
          block: 'session-rows',
          label: 'RECENT SESSIONS',
          params: { edgeType: 'relates_to', direction: 'incoming' },
        },
        /* …then one ADDITION the oracle does not draw, appended so the frame
           above stays contiguous and oracle-exact: this teammate's place in
           the org tree, read from `hierarchy` and never written. */
        { block: 'org-tree', label: 'TEAM' },
      ],
    },
    palette: { createLabel: 'New teammate' },
  },

  // -- pull_request ---------------------------------------------------------
  {
    kind: 'pull_request',
    label: 'Pull request',
    labelPlural: 'Pull requests',
    icon: '⑂',
    iconArt: KIND_ART.pull_request,
    slug: 'pulls',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['tree', 'gallery'],
    chip: {
      glyph: '⑂',
      tintBy: 'prState',
      tones: { open: 'run', draft: 'idle', merged: 'brand', closed: 'idle' },
    },
    card: { fields: ['prState', 'repository', 'activityAt'] },
    list: baseList({
      quickCreate: false,
      tile: {
        badges: [{ source: 'prState' }, { source: 'repository' }, { source: 'messages' }],
        /* §6 pairs PR with task: the face that owns it. */
        signal: { from: 'avatar' },
      },
    }),
    panel: {
      archetype: 'generic',
      // B10 (git placement map §4.3): "Merge…" is the ActionBar PRIMARY — the
      // missing counterpart to the session rail's deliberate exclusion of
      // landing-on-base. It renders disabled with its named reason until a
      // forge WRITE client exists (the tracker is read-only today).
      primaries: ['merge-pr'],
      blocks: [{ block: 'pull-request-page' }, COLLECTIONS_BLOCK],
      statusPill: {
        source: 'prState',
        tones: { open: 'run', draft: 'idle', merged: 'brand', closed: 'idle' },
      },
    },
  },

  // -- commit ---------------------------------------------------------------
  {
    kind: 'commit',
    label: 'Commit',
    labelPlural: 'Commits',
    icon: '◉',
    iconArt: KIND_ART.commit,
    slug: 'commits',
    strategy: 'collection',
    defaultMode: 'feed',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '◉', tintBy: 'none' },
    card: { fields: ['repository', 'sha', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'repository' }, { source: 'sha' }] },
      sort: [BY_CREATED, BY_ACTIVITY],
      // A FACT KIND (migration 152 `kind_seeds_done`): born `done` as a
      // resolution predicate, with no lifecycle to project. No tab row.
      categories: null,
    }),
    panel: {
      archetype: 'generic',
      blocks: [
        { block: 'link-summary', label: 'COMMIT' },
        { block: 'fields', label: 'DETAILS' },
        COLLECTIONS_BLOCK,
      ],
    },
  },

  // -- file -----------------------------------------------------------------
  {
    kind: 'file',
    label: 'File',
    labelPlural: 'Files',
    icon: '▣',
    iconArt: KIND_ART.file,
    slug: 'files',
    strategy: 'collection',
    defaultMode: 'gallery',
    hiddenModes: ['board'],
    chip: { glyph: '▣', tintBy: 'none' },
    card: { fields: ['mimeType', 'sizeBytes', 'createdBy'] },
    list: baseList({
      tree: { by: 'hierarchy', guideLines: true },
      tile: { badges: [{ source: 'mimeType' }, { source: 'sizeBytes' }] },
      inlineEdit: { title: true },
      // A FACT KIND (migration 152 `kind_seeds_done`): born `done` as a
      // resolution predicate, with no lifecycle to project. No tab row.
      categories: null,
    }),
    panel: {
      archetype: 'generic',
      blocks: [
        { block: 'file-preview', label: 'PREVIEW' },
        { block: 'fields', label: 'DETAILS' },
        COLLECTIONS_BLOCK,
      ],
    },
    // The create door for a `file` is an UPLOAD, not a placeholder row. The
    // generic immediate-create flow commits an entity titled "Untitled file"
    // with no blob behind it: it lists in the browser, offers a Download link
    // and 404s when that link is followed, because `files.download` joins onto
    // `public.files` and finds nothing. Three such orphans exist in the
    // production space, all created by pressing this very button.
    createForm: 'file-upload',
    palette: { createLabel: 'Upload file' },
  },

  // -- spell ----------------------------------------------------------------
  {
    kind: 'spell',
    label: 'Spell',
    labelPlural: 'Spells',
    icon: '✧',
    iconArt: KIND_ART.spell,
    slug: 'spells',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: { glyph: '✧', tintBy: 'equipped', tones: { true: 'run', false: 'idle' } },
    card: { fields: ['equipped', 'excerpt', 'activityAt'] },
    list: baseList({
      tile: { badges: [{ source: 'equipped' }] },
      inlineEdit: { title: true },
    }),
    panel: {
      archetype: 'generic',
      blocks: [
        { block: 'fields', label: 'DEFINITION' },
        { block: 'items', label: 'EQUIPPED BY' },
        COLLECTIONS_BLOCK,
      ],
    },
    palette: { createLabel: 'New spell' },
  },

  // -- skill ----------------------------------------------------------------
  {
    kind: 'skill',
    label: 'Skill',
    labelPlural: 'Skills',
    icon: '✦',
    iconArt: KIND_ART.skill,
    slug: 'skills',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: { glyph: '✦', tintBy: 'equipped', tones: { true: 'run', false: 'idle' } },
    card: { fields: ['equipped', 'excerpt', 'activityAt'] },
    list: baseList({
      tile: { badges: [{ source: 'provider' }, { source: 'level' }, { source: 'skillRoot' }, { source: 'equipped' }, { source: 'missing' }] },
      filters: [
        { id: 'provider', label: 'Provider', options: ['agents', 'claude', 'codex', 'hermes', 'tm8'].map(value => ({ id: value, label: value, filter: { skillProvider: value } })) },
        { id: 'level', label: 'Level', options: ['project', 'user', 'nested', 'system', 'admin', 'plugin', 'synced', 'session', 'space'].map(value => ({ id: value, label: value, filter: { skillLevel: value } })) },
        { id: 'equipped', label: 'Equipped', options: [{ id: 'mine', label: 'Equipped by me', filter: { edge: { type: 'equips', direction: 'incoming', entityId: VIEWER_ACTOR } } }] },
      ],
      inlineEdit: { title: false },
      // NOT THE RULED FOUR. A skill is a file on disk, seeded `done` as a
      // resolution predicate (like the fact kinds above), so To Do / In
      // Progress / Cancelled were permanently empty and every skill sat under
      // Done (user ruling, task 01a0ccd9). It tabs by what a skill does have:
      // whether anyone equips it and whether its files are still on disk. The
      // bands overlap (a missing skill can still be equipped), so `All`
      // carries the total. The old `Missing` filter chip is now a tab.
      categories: SKILL_TABS,
      tabTotal: 'all',
    }),
    panel: {
      archetype: 'equipment',
      blocks: [
        { block: 'fields', label: 'DEFINITION' },
        { block: 'items', label: 'EQUIPPED BY' },
        COLLECTIONS_BLOCK,
      ],
    },
    createForm: 'skill-file',
    palette: { createLabel: 'New skill' },
  },

  // -- collection -----------------------------------------------------------
  {
    kind: 'collection',
    label: 'Collection',
    labelPlural: 'Collections',
    createInstant: 'title',
    icon: '▦',
    iconArt: KIND_ART.collection,
    slug: 'collections',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board'],
    chip: { glyph: '▦', tintBy: 'none' },
    card: { fields: ['collectionType', 'itemCount', 'activityAt'] },
    list: baseList({
      tile: { badges: [{ source: 'collectionType' }, { source: 'itemCount' }] },
      inlineEdit: { title: true },
    }),
    panel: {
      archetype: 'generic',
      blocks: [
        /* ITEMS stopped being the inert `content.items` chip list on
           2026-08-12: membership is a `contains` edge and this block writes
           it (add via picker, remove per row). `count: true` puts the edge
           count in the eyebrow, so the tile's itemCount badge and this label
           read the same fact. */
        {
          block: 'membership',
          label: 'ITEMS',
          params: { edgeType: 'contains', direction: 'outgoing', count: true, addLabel: '+ add entity' },
        },
        { block: 'fields', label: 'DETAILS' },
      ],
    },
    palette: { createLabel: 'New collection' },
  },

  // -- project (restricted: generic create/patch/delete/move refused) -------
  {
    kind: 'project',
    label: 'Project',
    labelPlural: 'Projects',
    icon: '⬢',
    iconArt: KIND_ART.project,
    slug: 'projects',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⬢', tintBy: 'none' },
    card: { fields: ['projectVersion', 'activityAt', 'createdBy'] },
    list: baseList({
      /* NOT `quickCreate`: the node refuses a generic create for a project.
         The birth verb is `add-project` — local folder, upload or GitHub clone
         (task 01a13574). */
      quickCreate: false,
      quickStart: 'add-project',
      tile: { badges: [{ source: 'projectVersion' }] },
    }),
    panel: {
      /* kind-bodies-2 handover, applied verbatim: the GOVERNED body. */
      archetype: 'governed',
      /* The project page (task 01a15a00): the folder everything starts in,
         its trust, its git, then everything recorded in it with a kind
         filter. `work-list` replaced `live-sessions` — sessions are one of
         its filters, with the same liveness word. The unlink footer is off
         the page until `projects.unlink` has an executor: a dead button was
         all it drew. */
      blocks: [
        { block: 'path-row', label: 'WORKING FOLDER' },
        { block: 'trust-card', params: { action: 'untrust' } },
        { block: 'git-status', label: 'GIT' },
        { block: 'work-list', label: 'IN THIS PROJECT' },
      ],
      capabilityReasons: {
        canEdit: 'Projects are materialized from the node registry — they cannot be edited from a space.',
        canDelete: 'Projects are materialized from the node registry — unlink instead of deleting.',
      },
    },
  },

  // -- interaction_profile (restricted lifecycle family) -------------------
  {
    kind: 'interaction_profile',
    label: 'Interaction profile',
    labelPlural: 'Interaction profiles',
    icon: '⌬',
    iconArt: KIND_ART.interaction_profile,
    slug: 'interaction-profiles',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: {
      glyph: '⌬',
      tintBy: 'profileStatus',
      tones: { draft: 'idle', active: 'run', retired: 'idle' },
    },
    card: { fields: ['profileStatus', 'profileVersions', 'activityAt'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'profileStatus' }, { source: 'profileVersions' }] },
    }),
    panel: {
      /* kind-bodies-2 handover, applied verbatim: the RESTRICTED body. */
      archetype: 'restricted',
      blocks: [
        { block: 'status-banner', params: {
            source: 'status',
            draft: 'preview only — activate to offer it at launch.',
            retired: 'sessions pinned to it keep running — new launches can’t pick it.',
          } },
        { block: 'preview', label: 'PREVIEW' },
        { block: 'field-rows', params: { fields: 'voice=VOICE,risk=RISK,tools=TOOLS' } },
        { block: 'items', label: 'DEFAULT FOR', params: { source: 'defaultFor' } },
        { block: 'restrictions' },
        { block: 'pin-provenance', params: { countSource: 'pinnedBy' } },
      ],
      statusPill: {
        source: 'profileStatus',
        tones: { draft: 'idle', active: 'run', retired: 'idle' },
      },
      capabilityReasons: {
        canEdit:
          'Interaction profiles change through their own lifecycle operations (draft → activate → retire), not through generic edits.',
        canDelete: 'Interaction profiles are retired, never deleted — the version history is the record.',
      },
    },
  },

  // -- memory (scope-carrying claims; staleness derived server-side) --------
  {
    kind: 'memory',
    label: 'Memory',
    labelPlural: 'Memories',
    icon: '◈',
    iconArt: KIND_ART.memory,
    slug: 'memories',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '◈', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'messages' }] },
      // A FACT KIND (migration 152 `kind_seeds_done`): born `done` as a
      // resolution predicate, with no lifecycle to project. No tab row.
      categories: null,
    }),
    /*
     * PROFILE, not generic — and this is the archetype working as designed
     * rather than a teammate surface being borrowed.
     *
     * `ProfileBody`'s own docblock states the rule: the anatomy IS the ordered
     * block list the registry row carries, there is no `kind ===` in it, and
     * "a third profile-shaped kind is a registry row, not an edit here". A
     * memory needs exactly what that body already draws — prose, a fact grid,
     * edge-backed rows — plus the two blocks added with it (`epistemics`,
     * `peer-rows`), which are equally kind-free.
     *
     * The generic `fields` block could not carry any of it: it cannot render a
     * staleness badge, cannot list edge peers, and cannot offer a verb.
     */
    panel: {
      archetype: 'profile',
      blocks: [
        /* The claim itself, as prose. `statement` is CONTENT — the only 056
           field that is, since the four scope fields ride in `state` so they
           travel with every summary. */
        { block: 'bio', params: { source: 'statement' } },
        /* The conditions the claim is true under. `lookup` reads state before
           content, and these are state, so they arrive without a second read.
           `doesNotEstablish` is here and not hidden behind a disclosure: it is
           the field that stops a memory being over-applied, which is the whole
           reason 056 made it required. */
        {
          block: 'field-grid',
          label: 'SCOPE',
          params: {
            fields: 'subjectScope=Ranges over,mechanism=Measured by,doesNotEstablish=Does not establish,measuredAt=Measured at',
          },
        },
        { block: 'epistemics', label: 'STANDING' },
        /* WHO HOLDS IT. Mixed kinds since 085 widened `remembers` src to the
           wildcard — teammates, tasks and sessions all land in one list, and
           each row names its kind because the edge no longer distinguishes
           them. Injection follows these edges, so this is also the answer to
           "who will be told this". */
        {
          block: 'peer-rows',
          label: 'REMEMBERED BY',
          params: {
            edgeType: 'remembers',
            direction: 'incoming',
            count: true,
            empty: 'Nobody remembers this yet — it exists as a claim but no working set carries it, so no session will be told it.',
          },
        },
        /* AUTHORSHIP IS A DIFFERENT EDGE (D10). The server writes
           `authored_from` when a session creates a memory, and it is kept
           separate from `remembers` precisely so consolidation can move working
           sets around without rewriting who wrote what. Never inferred from a
           holder's kind. */
        {
          block: 'peer-rows',
          label: 'AUTHORED IN',
          params: {
            edgeType: 'authored_from',
            direction: 'outgoing',
            empty: 'No authoring session recorded — written outside a session, or before authorship was tracked.',
          },
        },
      ],
    },
    palette: { createLabel: 'New memory' },
  },

  // -- graph (Craft P1: ONE ROW holds vertices AND edges — the blueprint) --
  {
    kind: 'graph',
    label: 'Graph',
    labelPlural: 'Graphs',
    icon: '⬡',
    iconArt: KIND_ART.graph,
    slug: 'graphs',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⬡', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      // The generic placeholder flow CAN mint a graph: title + the 'entity'
      // default type is a valid empty blueprint the craft chat then grows.
      quickCreate: true,
      tile: { badges: [{ source: 'messages' }] },
    }),
    /*
     * GENERIC, WITH THE CANVAS FIRST — this reverses the P1 ruling that the
     * canvas "lives on the Craft screen, not in the side panel".
     *
     * That ruling was made for a real reason, but the reason was the HEADER,
     * not the canvas: the studio's pane header cost one row and the panel's
     * cost three, so nobody would spend a Craft column on panel chrome. With
     * the studio's header and the panel bar both at 30px the objection is
     * gone, and what remains is the plain fact that a graph was rendering two
     * different ways — a picture in Craft, a fields list everywhere else.
     *
     * It is CHEAP because R1 made it cheap: one row holds the vertices AND
     * the edges, so `blueprintView` is a pure fold of `detail.content` with
     * no seam, no per-node connections read and no host prop to wire through
     * five mount sites. The block is READ-ONLY; Craft remains the place a
     * blueprint is edited, and `edit` is still the door.
     */
    panel: {
      archetype: 'generic',
      /*
       * THE TAB IS THE GRAPH (task 01a14c16, owner ruling 2026-10-18): only
       * the canvas, with its own find, zoom, minimap and legend — the way a
       * drawing's tab is the drawing. A `frame` takes the attachment strip
       * and footer off, `titleBar: false` the title row. Nothing is stranded:
       * GRAPH held only `graphType`, which the block now speaks for (a mermaid
       * row draws its source); COLLECTIONS' `contains` edges are listed under
       * Links in the side column, as Messages and Chat are; Edit, Run and the
       * ⋯ menu ride the action strip.
       */
      composition: 'frame',
      titleBar: false,
      blocks: [{ block: 'blueprint' }],
      /* §15.1: declared fields must be reachable — edit is the door. */
      primaries: ['edit'],
    },
    editFields: [
      { target: 'title', label: 'Title', required: true, placeholder: 'Launch flow' },
    ],
  },

  /*
   * -- drawing (migration 194: an Excalidraw canvas as an entity) --
   *
   * THE CANVAS IS THE BODY. `graph` reasoned its way to putting a picture
   * first and this row inherits that conclusion, but goes one step further:
   * the blueprint block is READ-ONLY because Craft's studio is where a graph
   * is edited, and a drawing has no studio. The panel is the only place it is
   * ever drawn, so the block is the editor.
   *
   * `quickCreate` is on: a drawing's empty state is a legitimate starting
   * point — a title and a blank canvas is exactly what "new drawing" means,
   * unlike a kind that needs a runtime binding before it means anything.
   *
   * `primaries: ['edit']` covers the TITLE only. The scene is saved by the
   * canvas itself under the ordinary version guard, not through the edit
   * sheet, which is why no scene field is declared here (§15.1 requires every
   * declared field to be reachable, and a 40-shape scene is not a form input).
   */
  {
    kind: 'drawing',
    label: 'Drawing',
    labelPlural: 'Drawings',
    createInstant: 'title',
    icon: '✎',
    iconArt: KIND_ART.drawing,
    slug: 'drawings',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: { glyph: '✎', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: true,
      inlineEdit: { title: true },
      tile: { badges: [{ source: 'messages' }] },
    }),
    panel: {
      archetype: 'generic',
      /*
       * THE TAB IS THE CANVAS (task 01a12506, owner ruling 2026-10-10): only
       * the drawing, from under the tab bar to the bottom of the screen. A
       * `frame` takes the attachment strip and footer off and hands the body's
       * controls (here, the save status) to the action strip; `titleBar: false`
       * takes the title row off. Nothing is stranded by the two blocks
       * leaving: DRAWING held only `format`, always "excalidraw", and
       * COLLECTIONS' `contains` edges are listed under Links in the side column.
       */
      composition: 'frame',
      titleBar: false,
      blocks: [{ block: 'canvas' }],
      primaries: ['edit'],
    },
    editFields: [
      { target: 'title', label: 'Title', required: true, placeholder: 'Login wireframe' },
    ],
  },

  /*
   * -- story (migration 283: everything around one idea, and where it stands) --
   *
   * THE PAGE IS THE BODY (artifact 01a0fc3e rev 4). Things are put in by hand
   * as `contains` edges — the roots — and everything connected to a root
   * follows; progress, the graph, the team and what is happening are all
   * computed by the server at read time. One `storyline` block draws the whole
   * page: hero, four stats, graph, team, roots, child stories, live feed and
   * rail. The live read rides the host's `storySurface`; a host without a seam
   * still gets the static read of the row.
   *
   * No FIELDS block and no membership block: the roots card IS the membership
   * (add a root / take one out), and every scalar a fields dump would show is
   * in the hero.
   *
   * `quickCreate` is on: a title is a legitimate start — the empty page says
   * what to put in. Description is the one content field, multiline.
   */
  {
    kind: 'story',
    label: 'Story',
    labelPlural: 'Stories',
    createInstant: 'title',
    icon: '❧',
    iconArt: KIND_ART.story,
    slug: 'stories',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'gallery'],
    chip: { glyph: '❧', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: true,
      // A child story nests under its parent (#16): `parentId` is the story
      // hierarchy, so a flat list showed every child beside the roots and
      // read as "many root stories". Children start collapsed.
      tree: { by: 'hierarchy', guideLines: true },
      tile: {
        badges: [{ source: 'messages' }],
        // 307: the points-weighted percent and done/total points at the
        // row's right edge — the same `weighted` the story page's ring reads.
        // Child stories carry their own bar on their own rows.
        progress: storyTileProgress,
        /* A story is work with owners, like a task. */
        signal: { from: 'avatar' },
      },
      sort: [...DEFAULT_SORT, BY_PROGRESS],
      inlineEdit: { title: true },
    }),
    panel: {
      archetype: 'generic',
      blocks: [{ block: 'storyline' }],
      primaries: ['edit'],
      // ⤢ opens the story full screen at `e/{id}` (PR 1004): the graph wants
      // the width, and the page is a place you stay on.
      fullView: true,
      // The graph starts at the panel's top edge: no title row, no tabs, no
      // attach strip; messages are a section under the story (task 01a101c5).
      composition: 'canvas',
    },
    editFields: [
      { target: 'title', label: 'Title', required: true, placeholder: 'Story as an Entity' },
      {
        target: 'content',
        source: 'description',
        label: 'Description',
        placeholder: 'What is this story about, and what does done look like?',
        multiline: true,
      },
    ],
    palette: { createLabel: 'New story' },
  },

  /*
   * -- craft (an ordered set of pages; `design` until migration 322) --
   *
   * A page is ANY entity, held as an ordered `contains` edge; the page is the
   * doc or graph itself and opens normally anywhere else. Its own screen is
   * Craft (`/craft/{id}`); everywhere else a craft gets the GENERIC panel:
   * the description, then the collections it sits in. Launchable like every
   * kind not opted out (Run anchors a session on the craft).
   *
   * `quickCreate` is on: a title is a legitimate start — the craft agent adds
   * the first page.
   */
  {
    kind: 'craft',
    label: 'Craft',
    labelPlural: 'Crafts',
    icon: '❐',
    iconArt: KIND_ART.craft,
    slug: 'crafts',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: { glyph: '❐', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: true,
      tile: { badges: [{ source: 'messages' }] },
      inlineEdit: { title: true },
    }),
    panel: {
      archetype: 'generic',
      blocks: [{ block: 'fields', label: 'CRAFT' }, COLLECTIONS_BLOCK],
      primaries: ['edit'],
    },
    editFields: [
      { target: 'title', label: 'Title', required: true, placeholder: 'Pricing page launch' },
      {
        target: 'content',
        source: 'description',
        label: 'Description',
        placeholder: 'What is this craft for?',
        multiline: true,
      },
    ],
    palette: { createLabel: 'New craft' },
  },

  /*
   * -- form (migration 209: a question set an agent asks a human) --
   *
   * THE QUESTIONNAIRE IS THE BODY (Forms W1, FORMS-DESIGN §10). One block
   * carries the three things a form is for: Fill (the respondent's answers,
   * autosaved, amendable), Build (the author's questions, sections and
   * settings, frozen at the first submitted response) and Responses (the
   * current answers and their delivery). The block reads the question set off
   * the row and everything else through the forms seam, so W3 swaps fixtures
   * for the real `forms.*` ops without touching this row.
   *
   * No FIELDS block: every setting a fields dump would show is in Build, where
   * it can also be changed, and a second rendering of the same facts would be
   * one more place to disagree.
   *
   * `quickCreate` is off: a form is born from `forms.create` with its whole
   * question set, never from a bare title.
   */
  {
    kind: 'form',
    label: 'Form',
    labelPlural: 'Forms',
    icon: '☑',
    iconArt: KIND_ART.form,
    slug: 'forms',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree'],
    chip: { glyph: '☑', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'messages' }] },
    }),
    panel: {
      archetype: 'generic',
      blocks: [{ block: 'questionnaire' }, COLLECTIONS_BLOCK],
    },
  },

  {
    kind: 'tool', label: 'Tool', labelPlural: 'Tools', icon: '⌘', iconArt: KIND_ART.tool,
    slug: 'tools', strategy: 'collection', defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⌘', tintBy: 'none' }, card: { fields: ['excerpt', 'toolLastRun', 'toolRuntime', 'activityAt'] },
    /* A tool is born from its DEFINITION (`tools.create`: name, runtime,
       source, inputs…), never from a bare title, so New opens the staged
       `tool-definition` form (Tools v2 §3.1): `ToolCreateControl` in the list
       header and the palette, `ToolDraftBody` in the New tab. */
    // Tools v2: the last run's outcome in the status slot, then what it runs and asks for.
    list: baseList({ quickCreate: true, tile: { badges: [
      { source: 'toolLastRun' }, { source: 'toolRuntime' }, { source: 'toolInputs' }, { source: 'toolSecrets' },
      { source: 'toolLastRunAt' }, { source: 'toolVersion' },
    ] } }),
    createForm: 'tool-definition',
    palette: { createLabel: 'New tool' },
    panel: { archetype: 'scripted', blocks: [COLLECTIONS_BLOCK] },
  },

  // Catalog definitions are managed separately from their private accounts.
  {
    kind: 'mcp_server',
    label: 'Connector',
    labelPlural: 'Connectors',
    icon: '⚿',
    iconArt: KIND_ART.mcp_server,
    slug: 'connectors',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⚿', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt'] },
    settingsHome: { section: 'connectors', label: 'Manage connectors and accounts' },
    list: baseList({ quickCreate: false, tile: { badges: [] } }),
    /* The connector itself (status, tools, connections, configuration, used
       by, recent calls); its own small "Manage connectors" link replaces the
       full-width `settings-home` door. */
    panel: { archetype: 'generic', blocks: [{ block: 'mcp-connector' }, COLLECTIONS_BLOCK] },
  },

  /*
   * -- credential (W10a: a space credential's same-id envelope) --
   *
   * The honest minimum, as chat's Wave 1 was: `registry.test.ts` asserts
   * totality over `CoreEntityKindSchema`. Credentials are managed in Space
   * settings → Credentials (human-only doors); this row only lets an entity
   * read of one render as a named thing. `quickCreate` is off — no generic
   * door can create one, and the SQL guard refuses it anyway.
   *
   * A HOME ROOT since 2026-09-27 (owner ruling: Home lists every kind). The
   * tile and the panel draw ONLY the envelope's allow-list — provider and
   * visibility off `state`, whose server arm (`credentialFactsOf`) never
   * reads the secret, the key hint or the vendor login. `settingsHome` is
   * the door back to where a credential is actually added and rotated.
   */
  {
    kind: 'credential',
    label: 'Credential',
    labelPlural: 'Credentials',
    icon: '⚿',
    iconArt: KIND_ART.credential,
    slug: 'credentials',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⚿', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt'] },
    settingsHome: { section: 'space-credentials', label: 'Manage in Space credentials' },
    list: baseList({ quickCreate: false, tile: { badges: [{ source: 'provider' }, { source: 'visibility' }] } }),
    /*
     * THE MANAGED PANEL (task 01a0e24d). Per-item verbs live here; Settings
     * keeps create, add and policy, and its rows open this panel. The facts
     * are `list_space_credentials`' own, masked by the server (a private
     * credential's key hint and login are its owner's alone), so a null fact
     * is simply absent. Copy never says "node" or "member" (doc 01a0e248 §6).
     */
    panel: {
      archetype: 'generic',
      /* No eyebrow: the managed block's own header names it. */
      blocks: [{ block: 'managed' }, { block: 'settings-home' }, COLLECTIONS_BLOCK],
      managed: {
        source: 'spaceCredentials',
        owner: { key: 'ownerAccountId', mine: 'You', other: 'Owned by someone else', none: 'This space' },
        /* THE PAGE'S SHAPE (task 01a18e53): a header that names it (provider
           mark, name, provider · kind, status, owner), then DETAILS — the facts
           the header does not already draw — then LIFECYCLE. None of it is a
           secret: `keyHint` is the server's last four characters at most, and
           a private credential's hint and login are masked to its owner. */
        header: { title: 'label', mark: 'provider', subtitle: ['provider', 'shape'], status: 'status' },
        facts: [
          { key: 'label', label: 'Name' },
          { key: 'provider', label: 'Provider',
            words: { anthropic: 'Anthropic', openai: 'OpenAI', github: 'GitHub', typesafe: 'Typesafe', mcp: 'MCP connector', tool: 'Tool' } },
          { key: 'shape', label: 'Kind', words: { login: 'Subscription login', api_key: 'API key', token: 'Token' } },
          { key: 'status', label: 'Status',
            words: { pending: 'Signing in', active: 'Active', stale: 'Needs attention', revoked: 'Revoked' },
            tones: { pending: 'info', active: 'run', stale: 'wait', revoked: 'idle' } },
          { key: 'visibility', label: 'Who may use it', words: { public: 'Everyone in this space', private: 'Its owner, and anyone they share it with' } },
          { key: 'isDefault', label: 'Space default', words: { true: 'Yes', false: 'No' } },
          { key: 'keyHint', label: 'Key ends in', format: 'hint' },
          { key: 'displayLogin', label: 'Signed in as' },
        ],
        timeline: [
          { label: 'Created', at: 'createdAt' },
          { label: 'Last verified', at: 'lastProbeAt', when: { key: 'status', values: ['pending', 'active'] },
            pending: 'Not verified yet', tone: 'run' },
          { label: 'Failed its last check', at: 'lastProbeAt', when: { key: 'status', values: ['stale'] }, tone: 'wait' },
          /* Not on a revoked one: its envelope does not carry the instant, and
             "never used" would be a claim nothing measured. */
          { label: 'Last used', at: 'lastUsedAt', when: { key: 'status', values: ['pending', 'active', 'stale'] },
            pending: 'No session has used it yet', tone: 'run' },
          { label: 'Revoked', at: 'updatedAt', when: { key: 'status', values: ['revoked'] }, tone: 'idle' },
        ],
        envelopeNote: 'Revoked credentials leave Space credentials, so this page shows what the credential itself still records.',
        verbs: [
          { operation: 'credentials.space.rename', label: 'Rename', input: { key: 'label', label: 'Name' },
            reason: 'Only its owner can rename it: for a credential this space owns, its creator or a space admin' },
          { operation: 'credentials.space.myDefault.set', label: 'Use as my default',
            reason: 'Only its owner, or someone it is shared with, can make it their default, and only while it is active' },
          { operation: 'credentials.space.setDefault', label: 'Make the space default',
            reason: 'Only its manager can make it the space default: its owner, or for a credential this space owns, its creator or a space admin' },
          { operation: 'credentials.space.setVisibility', label: 'Change who may use it',
            flip: { key: 'visibility', values: ['private', 'public'], labels: ['Make private', 'Make public'] },
            reason: 'Only its owner can change who may use it' },
          { operation: 'credentials.space.spaceDefaultConsent', label: 'Space default consent',
            flip: { key: 'mayBeSpaceDefault', values: [false, true], labels: ['Stop allowing as the space default', 'Allow as the space default'] },
            reason: 'Only its owner can allow it to be the space default' },
          { operation: 'credentials.space.claim', label: 'Claim as mine',
            reason: 'Only its creator can claim a credential nobody owns yet' },
          { operation: 'credentials.space.rekey', label: 'Replace the key in Space credentials', settingsHome: true,
            reason: 'Only its owner can replace the key: for a credential this space owns, its creator or a space admin' },
          { operation: 'credentials.space.delete', label: 'Revoke', confirm: 'Revoking stops every session using it.',
            reason: 'Only its owner or a space admin can revoke it' },
        ],
        loginTerminal: {
          operation: 'credentials.loginSessions.start', label: 'Log in again', providerKey: 'provider',
          when: { key: 'shape', values: ['login'] },
          reason: 'Only its owner can log it in again: for a credential this space owns, its creator or a space admin',
        },
        reads: [{
          operation: 'credentials.space.usage', label: 'SESSIONS', rowsAt: 'sessions', empty: 'No session has used it yet.',
          columns: [
            { key: 'workSessionId', label: 'Session', format: 'entity' },
            { key: 'source', label: 'Picked as', words: { pinned: 'Pinned', my_default: 'Their default', space_default: 'Space default' } },
            { key: 'status', label: 'Status',
              words: { spawning: 'Starting', running: 'Running', idle: 'Idle', exited: 'Ended', failed: 'Failed', terminated: 'Stopped' },
              tones: { spawning: 'wait', running: 'run', idle: 'info', exited: 'idle', failed: 'block', terminated: 'idle' } },
            { key: 'recordedAt', label: 'When', format: 'time' },
          ],
        }],
      },
    },
  },

  /*
   * -- chat (migration 176: a conversation with a teammate, as an entity) --
   *
   * WAVE 2 MAKES THIS THE REAL ROW. Wave 1 shipped the honest minimum — a
   * generic fields body and a one-badge tile — because `registry.test.ts`
   * asserts totality over `CoreEntityKindSchema` and a kind with no row is a
   * build failure. The surfaces are here now.
   *
   *   * `panel.archetype: 'conversation'` — the body IS the transcript and its
   *     composer, with nothing above it. See the archetype's own docblock in
   *     `types.ts` for why this is neither `hub` (which hangs a feed beneath
   *     front-door regions a chat does not have) nor `terminal`.
   *   * `panel.conversation: 'chat-thread'` — WHICH conversation, as registry
   *     DATA, so `defaultConversationSurfaceKind` never reads a kind literal.
   *   * `composition: 'chat'` — the body ends at its composer, so no strip, no
   *     attention section, no footer under it. The same declaration `channel`
   *     and `work_session` carry, for the same reason.
   *   * `panel.threads` is ABSENT, i.e. false: a chat is FLAT (176 §1.3 — every
   *     turn is a root message on the chat and the user→agent pairing lives in
   *     `chat_turns`). A thread pane here would offer to branch a conversation
   *     the data model cannot branch.
   *   * `quickCreate: false` — a chat is born from `chat.start`, which needs a
   *     teammate, a model and a mode. The placeholder-only generic flow cannot
   *     supply them, and `chat` is excluded from `CreatableEntityKind` for
   *     exactly that reason. A refused Create control is not a control (the
   *     `work_session` ruling above, same shape). The list header points at the
   *     composer instead — see `quickLaunch` below.
   *   * `rowActions` names NO verbs of its own. `run` arrives by derivation
   *     (`applyLaunch`) and `chat-about` by derivation (`applyChatAbout`), and
   *     a chat has no third verb a row can perform: it cannot be completed
   *     (no category vocabulary of its own) and it cannot be terminated (the
   *     runtime is stopped from the composer, which knows whether a turn is in
   *     flight).
   *
   * THE TILE PRINTS WHAT THE ROW ACTUALLY CARRIES. `model`, `mode`,
   * `turnState` and `lastTurnAt` are all on `state` (contract `kind: 'chat'`).
   * The TEAMMATE'S NAME is not — the state carries `teammateId` and nothing
   * else, and a tile that rendered a uuid would be worse than one that renders
   * nothing. The name is visible where the conversation is (the thread header
   * resolves it through `listTeammates`), and putting it on the row needs one
   * server-side join in `entity-read.ts`'s chat arm. Recorded rather than
   * faked.
   */
  {
    kind: 'chat',
    label: 'Chat',
    labelPlural: 'Chats',
    icon: '❝',
    iconArt: KIND_ART.chat,
    slug: 'chats',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '❝', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: {
        badges: [
          { source: 'chatTurnState' },
          { source: 'model' },
          { source: 'chatMode' },
          { source: 'chatLastTurnAt' },
          { source: 'messages' },
        ],
        signal: { from: 'count', field: 'unreadCount', label: 'unread' },
      },
      // The header verb is the ONE door a chat is actually born through, and
      // it is `chat-about` rather than `create` for the same reason
      // `quickCreate` is false: the composer is the configuration.
      //
      // `quickStart`, NOT `quickLaunch` — the two are not interchangeable and
      // the difference is exactly this verb's shape: `quickLaunch` carries
      // `flow: 'launch'` and EXPANDS the spawn config in place, while this one
      // commits on click (it navigates to the composer). Declared as
      // `quickLaunch` it would open a five-section execution card for a chat.
      //
      // At the HEADER there is no row, so the verb opens a chat about nothing
      // — which is bare Home's new conversation, the honest reading of "start
      // a chat" from a list of chats. See the action's availability: a subject
      // is optional, not required.
      quickStart: 'chat-about',
      inlineEdit: { title: true },
      /* The sessions a chat launched nest under it (Subhang 2026-10-17, "for
         now": a chat has no sub-chats yet). Data stays as 330 left it — the
         `launched_by` edge, no parent_id — read in `domain/launched-by.ts`. */
      tree: { by: 'hierarchy', guideLines: true },
      launches: 'work_session',
    }),
    panel: {
      archetype: 'conversation',
      conversation: 'chat-thread',
      composition: 'chat',
      /* The thread IS the tab (Subhang, 2026-10-18): the 36px title row sat
         empty over the transcript, and the tab's own label names the chat. */
      titleBar: false,
    },
  },

  // -- container (a machine as an entity; migration 177, Design §13.1) --------
  //
  // THE ONLY PLACE THE KIND IS SPELLED. Everything a container looks like —
  // the chip tint, the tile badges, the panel body, the verbs on the bar — is
  // read from this row. `EntityDetailPanel` has NO kind switch: the body comes
  // from `panel.archetype`, and a kind literal outside `domain/` fails the
  // §15.2 build guard. So a change of appearance is an edit HERE, never a
  // branch in a component.
  {
    kind: 'container',
    label: 'Container',
    labelPlural: 'Containers',
    /*
     * `◫`, NOT the `▣` Design §13.1 names. That glyph is already `file`'s
     * (registry.ts:1376), and while the artwork test only guards the DRAWN
     * mark, shipping a duplicate text glyph would re-open the exact defect the
     * icon set was rebuilt to close — two kinds indistinguishable in every
     * string-only surface. `◫` is a divided box, which is what KIND_ART.container
     * draws, so the fallback and the artwork say the same thing.
     */
    icon: '◫',
    iconArt: KIND_ART.container,
    slug: 'containers',
    strategy: 'collection',
    defaultMode: 'list',
    // Board is hidden for work_session's reason, and it applies twice over
    // here: server grouping guards on `state.kind === 'task'`, and a
    // container's status is OBSERVED (the single writer is
    // `public.set_container_status`), so a drag-to-move board column would be
    // a control that cannot commit. Gallery has no image to draw.
    hiddenModes: ['board', 'gallery'],
    /*
     * ALL NINE STATUSES ARE KEYED. A value absent from this map renders the
     * neutral `idle` tone — silently, and NO vitest can see it, because jsdom
     * loads no stylesheets. The map is therefore asserted AS DATA in
     * `registry.test.ts` rather than by reading a rendered colour.
     */
    chip: {
      glyph: '◫',
      tintBy: 'containerStatus',
      tones: {
        requested: 'wait',
        provisioning: 'wait',
        running: 'run',
        paused: 'info',
        stopping: 'wait',
        stopped: 'idle',
        destroying: 'wait',
        destroyed: 'idle',
        failed: 'block',
      },
    },
    card: { fields: ['containerStatus', 'profile', 'provider', 'activityAt'] },
    list: baseList({
      // Same reading as work_session's: a container's category is OBSERVED,
      // and the question this list opens on is "what is running".
      defaultCategory: 'in_progress',
      // Nesting is real (a dind/microvm container may parent children), so the
      // tree is the honest arrangement rather than a flat list.
      tree: { by: 'hierarchy', guideLines: true },
      tile: {
        anatomy: 'session-tree',
        badges: [
          { source: 'containerStatus' },
          { source: 'profile' },
          { source: 'provider' },
          { source: 'isolation' },
          { source: 'createdBy' },
          { source: 'shareMode' },
        ],
        /*
         * NO `pulse` IN P0, and its absence is deliberate rather than
         * forgotten. Design §13.1 asks for `{ signal: 'surface-activity',
         * gate: 'live' }`, but `PulseBinding.signal` is the closed value
         * `'terminal-activity'` and NOTHING emits a surface signal until the
         * surfaces exist (P1/P2). Declaring a pulse now would bind a tile
         * animation to a pool no producer writes to — dead data that reads as
         * a working feature, which is the failure `HANDLED_SOURCES` exists to
         * make loud one field over. The surface lane adds the signal and this
         * binding together.
         */
      },
      liveCount: { filter: NOT_DELETED, label: (n) => `● ${n} running` },
      /*
       * NOT `quickCreate`. The birth verb is `containers.create`, NEVER
       * `entities.create`: `container` joins `CreatableEntityKind`'s exclusion
       * and the node refuses a generic create with "owned by the container
       * lifecycle", exactly as it does for `work_session`. The placeholder flow
       * `quickCreate: true` mounts would therefore be a Create control that
       * always refuses, and a refused control is not a control (the ruling
       * already made for work_session's row).
       */
      quickCreate: false,
      quickStart: 'new-container',
      filters: [attentionFilter],
      sort: DEFAULT_SORT,
      inlineEdit: { title: true },
    }),
    panel: {
      /*
       * A NEW ARCHETYPE (§13.2), and explicitly not a special case of
       * `terminal` — see the `'machine'` member's own note in `types.ts` for
       * why folding it in would put a kind branch inside `WorkSessionContent`.
       */
      archetype: 'machine',
      /*
       * `frame`: the body is a VIEWPORT onto a machine and the panel exists to
       * show it, so no attachment strip and no footer are stapled underneath.
       *
       * READ `MachineBody`'s stylesheet before adding a floored region here.
       * The artifact panel — the other `frame` kind — shipped a section with
       * `min-height: 0` above a child holding a 420px floor, and on a short
       * panel THE FRAME PAINTED STRAIGHT OVER THE BLOCK BELOW IT. MachineBody
       * carries no px floor for exactly that reason.
       */
      composition: 'frame',
      primaries: [
        'container-start',
        'container-stop',
        'container-destroy',
        'container-terminal',
        'container-screen',
      ],
      statusPill: {
        source: 'containerStatus',
        // The chip's map, restated: the pill and the chip must never disagree
        // about what `failed` looks like. `registry.test.ts` asserts they are
        // equal rather than trusting two hand-kept copies.
        tones: {
          requested: 'wait',
          provisioning: 'wait',
          running: 'run',
          paused: 'info',
          stopping: 'wait',
          stopped: 'idle',
          destroying: 'wait',
          destroyed: 'idle',
          failed: 'block',
        },
      },
      /*
       * L6 wording for the capabilities the SERVER turns off. Server truth
       * decides ON/OFF; these only supply the honest sentence.
       */
      capabilityReasons: CONTAINER_CAPABILITY_REASONS,
      z4: { immersive: true },
    },
    palette: { createLabel: 'New container', primaryAction: 'new-container' },
    /*
     * NO `editFields`, DELIBERATELY — and §15.1 is what forced the decision
     * rather than taste: a kind that declares fields must also offer `edit` in
     * `panel.primaries`, or the fields are unreachable and `registry.test.ts`
     * says so by name.
     *
     * Adding `edit` would have bought nothing and cost a slot. The only member
     * a dialog could offer is the TITLE, which `inlineEdit: { title: true }`
     * above already reaches in one gesture — so the dialog would be a second
     * door to a member that has one. The other three things
     * `containers.update` patches (lifecycle, shareMode, labels) cannot go in
     * a dialog at all: they are version-guarded commands carrying
     * `expectedVersion`, and the edit dialog sends a bare `entities.patch`.
     *
     * The bar is already at six with the derived `run`. A seventh control that
     * opens onto one field the panel edits in place is the kind of accumulation
     * that pushed the panel tabs off their own row once before.
     */
  },

  // -- loop (a schedule + a spawn config; each firing edges back triggered_by) --
  {
    kind: 'loop',
    label: 'Loop',
    labelPlural: 'Loops',
    icon: '↻',
    iconArt: KIND_ART.loop,
    createForm: 'scheduled-work',
    /* Title only, so the Edit verb is offered; the edit dialog opens the loop
       form itself (pickers + server schedule preview, `loops.update`), never
       raw id or JSON fields. */
    editFields: [
      { target: 'title', label: 'Title', required: true, placeholder: 'Daily project sweep' },
    ],
    slug: 'loops',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '↻', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      // The loop form creates through `loops.create`; the placeholder-only
      // generic flow cannot create a loop (a schedule is required).
      quickCreate: true,
      surface: 'loops',
      tile: { badges: [{ source: 'messages' }] },
    }),
    /*
     * GENERIC, because a loop is the one kind a human OPERATES rather than
     * reads, and only the generic body is handed a command executor.
     *
     * The page (design 01a182d4 §6) is four kinds of block over ONE
     * `loops.get` read: `loop-header` (status pill, next run, last error,
     * armer, and the verbs beside the facts they change), the definition read
     * back in words in three sections (no raw ids, no raw JSON — which is why
     * the generic `fields` block is gone from this row), and `loop-runs`, the
     * run history from `loops.runs.list`. That table replaced the `peer-rows`
     * RUNS block: edges cannot say skipped, failed to launch or timed out.
     * The `triggered_by` edges themselves still show under connections.
     */
    panel: {
      archetype: 'generic',
      primaries: ['edit'],
      blocks: [
        { block: 'loop-header' },
        { block: 'loop-definition', label: 'WHAT IT RUNS', params: { section: 'what' } },
        { block: 'loop-definition', label: 'SCHEDULE', params: { section: 'schedule' } },
        { block: 'loop-definition', label: 'SETTINGS', params: { section: 'settings' } },
        { block: 'loop-runs', label: 'RUNS' },
        COLLECTIONS_BLOCK,
      ],
    },
    palette: { createLabel: 'New loop' },
  },

  // -- artifact (versioned bundle; bytes served via preview/export, not here) --
  {
    kind: 'artifact',
    label: 'Artifact',
    labelPlural: 'Artifacts',
    icon: '❖',
    iconArt: KIND_ART.artifact,
    slug: 'artifacts',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '❖', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    // Generic create is refused for artifacts server-side (contract create
    // resource excludes the kind) — they are born from a publish RPC, so no
    // quickCreate and no generic palette create, exactly like `project`.
    list: baseList({
      quickCreate: false,
      tile: { badges: [] },
      // A FACT KIND (migration 152 `kind_seeds_done`): born `done` as a
      // resolution predicate, with no lifecycle to project. No tab row.
      categories: null,
    }),
    panel: {
      /*
       * THE PANEL IS THE FRAME, AND NOW IT IS ONLY THE FRAME — owner ruling
       * 2026-08-20, closing what the 2026-08-18 ruling started.
       *
       * That pass took the banner, the PREVIEW eyebrow and the empty ＋ tile,
       * and the screen still read as a small window with a filing cabinet under
       * it: DETAILS (five rows of manifest bookkeeping), COLLECTIONS (chips
       * plus an add control), the attachment strip and the footer together held
       * ~320px below a frame floored at 420. `composition: 'frame'` retires the
       * last three at once, and the two blocks come off here.
       *
       * NOTHING IS STRANDED BY THE TWO BLOCKS LEAVING, which is why they could
       * go rather than shrink:
       *   · COLLECTIONS was `contains`/incoming — the same edge the CONNECTIONS
       *     TAB lists, so the membership is still on screen, one tab over. The
       *     WRITE side lives on the collection's own panel ("+ add entity",
       *     membership/outgoing), so adding an artifact to a collection is
       *     untouched.
       *   · Of DETAILS' rows, revision · file count · total size are already in
       *     the frame's accessible name, and entrypoint · manifest sha256 ride
       *     the revision picker's tooltip (see `ArtifactPreviewBlock`).
       *
       * The viewer block still carries NO label: an eyebrow reading PREVIEW
       * over a frame that is visibly a preview is a row of height spent on a
       * word, and this panel's whole job is the frame.
       */
      archetype: 'generic',
      composition: 'frame',
      blocks: [{ block: 'artifact-preview' }],
    },
  },

  // -- worktree (server-provisioned Git checkout; lifecycle rides patch) ----
  {
    kind: 'worktree',
    label: 'Worktree',
    labelPlural: 'Worktrees',
    icon: '⎇',
    iconArt: KIND_ART.worktree,
    slug: 'worktrees',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⎇', tintBy: 'none' },
    card: { fields: ['activityAt', 'createdBy'] },
    // Worktrees are born only from the server's provisioning saga (generic
    // create is refused server-side, same posture as `artifact`/`project`):
    // no quickCreate, no palette create. Status pill deferred with Phase 5 —
    // it needs a `worktreeStatus` StatusSource wired through the shared
    // status-key maps, which is UI-lane work, not registry data.
    list: baseList({
      quickCreate: false,
      tile: { badges: [] },
    }),
    panel: {
      archetype: 'generic',
      blocks: [
        { block: 'fields', label: 'CHECKOUT' },
        COLLECTIONS_BLOCK,
      ],
      capabilityReasons: {
        canEdit:
          'A worktree accepts exactly one edit: the forward-only status transition (merged / abandoned / deleted). Every other field is immutable after creation.',
      },
    },
  },

  // -- bridge (395, BRIDGE-ENTITY-DESIGN §4: a provider conversation, here) ---
  {
    kind: 'bridge',
    label: 'Bridge',
    labelPlural: 'Bridges',
    icon: '⌒',
    iconArt: KIND_ART.bridge,
    slug: 'bridges',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'gallery', 'tree'],
    chip: { glyph: '⌒', tintBy: 'none' },
    /* §4.7 names four bridge-specific card fields (provider, target, status,
       people); the card renderer reads only the generic ones today, so the
       row carries those and the list's words come from Settings → Bridges.
       D46. */
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    // Born only from `bridges.create` (generic create is refused server-side,
    // human-only, in the wizard); connections, pause and remove live in the
    // Settings home, so Home's list and the panel link there.
    settingsHome: { section: 'bridges', label: 'Manage in Bridges' },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'messages' }] },
    }),
    /* GENERIC, because a bridge is operated (paused, routed, retargeted)
       through `bridges.*`, and only the generic body is handed a command
       executor. One `bridge-page` block draws the header and the six tabs
       over one read; the panel's Connections tab sits beside it. */
    panel: {
      archetype: 'generic',
      blocks: [
        { block: 'bridge-page' },
        { block: 'settings-home' },
      ],
    },
  },

  // -- space_link (250, W6: managed from Space settings, not browsed) --------
  {
    kind: 'space_link',
    label: 'Space link',
    labelPlural: 'Space links',
    icon: '⛓',
    iconArt: KIND_ART.space_link,
    slug: 'space-links',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⛓', tintBy: 'none' },
    card: { fields: ['activityAt', 'createdBy'] },
    // Born only from `spaceLinks.add` (generic create is refused server-side);
    // the Space settings section is where a link is signed in, out or removed,
    // and where the P8 warning lives — so Home's list and panel link there.
    settingsHome: { section: 'space-links', label: 'Manage in Space links' },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'createdBy' }] },
    }),
    // The managed panel (task 01a0e24d): every link verb acts on the caller's
    // OWN sign-in row (251/256), so the labels say "your"/"me".
    panel: {
      archetype: 'generic',
      blocks: [{ block: 'managed', label: 'LINK' }, { block: 'settings-home' }],
      managed: {
        source: 'spaceLinks',
        facts: [
          { key: 'targetSpaceName', label: 'Links to' },
          { key: 'mine.status', label: 'Your sign-in',
            words: { signed_in: 'Signed in', signed_out: 'Signed out', left: 'You left that space', unreachable: 'Unreachable' } },
          { key: 'mine.allowSpawn', label: 'Agents may start sessions there', words: { true: 'Yes', false: 'No' } },
          { key: 'mine.lastUsedAt', label: 'Last used', format: 'time' },
          { key: 'statusSummary.signedIn', label: 'Signed in, everyone' },
          { key: 'createdAt', label: 'Created', format: 'time' },
        ],
        verbs: [
          { operation: 'spaceLinks.login', label: 'Sign in', reason: 'Only someone in this space can sign in on its links' },
          { operation: 'spaceLinks.relogin', label: 'Sign in again', reason: 'You have not signed in on this link before: sign in first' },
          { operation: 'spaceLinks.logout', label: 'Sign out', reason: 'You are not signed in on this link' },
          { operation: 'spaceLinks.setSpawn', label: 'Agent sessions',
            flip: { key: 'mine.allowSpawn', values: [true, false], labels: ['Let agents start sessions there', 'Stop agents starting sessions there'] },
            reason: 'Only someone in this space can change their own link settings' },
          { operation: 'spaceLinks.remove', label: 'Remove me from this link',
            confirm: 'This deletes your sign-in on this link. Everyone else keeps theirs.',
            reason: 'Only someone in this space can remove themselves from its links' },
        ],
        reads: [{
          operation: 'spaceLinks.audit', label: 'AGENT USE', empty: 'No agent has acted through this link.',
          columns: [
            { key: 'op', label: 'Operation' },
            { key: 'result', label: 'Result' },
            { key: 'reason', label: 'Why' },
            { key: 'workSessionId', label: 'Session' },
          ],
        }],
      },
    },
  },

  // -- server (250 registers it; W8 gives it a detail row) ------------------
  {
    kind: 'server',
    label: 'Server',
    labelPlural: 'Servers',
    icon: '◎',
    iconArt: KIND_ART.server,
    slug: 'servers',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '◎', tintBy: 'none' },
    // The tile's title is the server's own name and its excerpt the base URL
    // (entity-read `titleOf`/`excerptOf`); no Settings home yet.
    card: { fields: ['excerpt', 'activityAt'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'createdBy' }] },
    }),
    // The managed panel (task 01a0e24d). The notice is server truth no verb
    // can change: `DisabledRemoteInvokeForwarder` refuses every remote invoke
    // with `remote_links_disabled`, and there is no runtime switch (ac_7).
    panel: {
      archetype: 'generic',
      blocks: [{ block: 'managed', label: 'SERVER' }],
      managed: {
        source: 'servers',
        notices: [
          'Remote forwarding is off: agents here cannot act on this server through a link. This build refuses every remote call (remote_links_disabled), and turning it on is a code change, not a setting.',
        ],
        facts: [
          { key: 'name', label: 'Name' },
          { key: 'baseUrl', label: 'Address' },
          { key: 'username', label: 'Account' },
          { key: 'reachStatus', label: 'Reachable',
            words: { unknown: 'Not checked yet', reachable: 'Reachable', unreachable: 'Unreachable', offline: 'Offline' } },
          { key: 'reachCheckedAt', label: 'Last checked', format: 'time' },
        ],
        verbs: [
          { operation: 'servers.probe', label: 'Check reachability', reason: 'Only someone in this space can check its servers' },
          { operation: 'servers.remove', label: 'Remove server', confirm: 'Removing it drops it from this space.',
            reason: 'Only whoever added it or a space admin can remove it' },
        ],
      },
    },
  },

  /*
   * -- style (migration 284: a published, read-only space style) --
   *
   * MINIMAL BY DESIGN: this row registers the kind so lists, panels and the
   * rail can show a space style. Choosing and editing styles happen in the
   * account menu's picker and the style editor, not here. A space style is
   * READ-ONLY — new versions arrive only by `styles.push` — so there is no
   * quick create, no edit sheet and no `primaries`.
   */
  {
    kind: 'style',
    label: 'Style',
    labelPlural: 'Styles',
    icon: '◐',
    iconArt: KIND_ART.style,
    slug: 'styles',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '◐', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'createdBy' }] },
    }),
    panel: { archetype: 'generic', blocks: [{ block: 'fields', label: 'STYLE' }] },
  },

  /*
   * -- label (410: a space-wide tag — name, colour, description; D27) --
   *
   * MINIMAL BY DESIGN, like `style`: the row registers the kind so lists,
   * panels and the rail can show a label. Labels are made, renamed and
   * archived through `tm8 label` (`labels.*`, the only door — generic create
   * is refused) and, later, a Settings section; so no quick create, no edit
   * sheet, no `primaries`, and no launch. A label is archived, never deleted.
   */
  {
    kind: 'label',
    label: 'Label',
    labelPlural: 'Labels',
    /* A pentagon tag, like the drawn mark (`KIND_ART.label`). It was '⌂', which reads
       as a house (#1424 review); same block as '⬢'/'⬡', so the same font coverage. */
    icon: '⬠',
    iconArt: KIND_ART.label,
    slug: 'labels',
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: ['board', 'tree', 'gallery'],
    chip: { glyph: '⬠', tintBy: 'none' },
    card: { fields: ['excerpt', 'activityAt', 'createdBy'] },
    list: baseList({
      quickCreate: false,
      tile: { badges: [{ source: 'createdBy' }] },
    }),
    panel: { archetype: 'generic', blocks: [{ block: 'fields', label: 'LABEL' }] },
  },

  // -- the single custom-kind fallback row ----------------------------------
  {
    kind: CUSTOM_KIND_FALLBACK,
    label: 'Item',
    labelPlural: 'Items',
    icon: '◇',
    iconArt: KIND_ART.custom,
    // Slug is computed per custom kind (`c:{name}` → `c-{name}`); the fallback
    // row itself has none.
    slug: null,
    strategy: 'collection',
    defaultMode: 'list',
    hiddenModes: [],
    chip: { glyph: '◇', tintBy: 'none' },
    card: { fields: ['customFields', 'activityAt', 'createdBy'] },
    list: baseList({
      tile: { badges: [{ source: 'customFields' }] },
      inlineEdit: { title: true },
    }),
    panel: {
      archetype: 'generic',
      /* Custom kinds get the COLLECTIONS section for free, like everything
         else on this row: `contains` accepts any dst kind, custom included. */
      blocks: [{ block: 'fields', label: 'FIELDS' }, COLLECTIONS_BLOCK],
    },
  },
];

/**
 * The ONE authority for "which kinds cannot launch" — a DENYLIST, because the
 * answer is "all of them".
 *
 * `derive_task_for_entity` (064) derives a "Work on: <title>" task for every
 * live kind, so the backend's answer to "can I point an agent at this?" is yes.
 * Expressing that as ~20 hand-written `launchable: true` rows made the common
 * case the one you had to remember, and the flag was in fact missing from
 * eleven kinds that the server would have happily launched — Run simply did
 * not appear on them.
 *
 * Inverted, `launchable` stops being an input a row can forget and becomes
 * DERIVED OUTPUT of this set (see below), so a new kind is launchable by
 * default and opting out is a deliberate, visible edit in one place.
 *
 * EMPTY, and the set stays so that opting out remains a one-line edit here.
 *
 *   · `work_session` was the one refusal, and it was the backend's: 064 raised
 *     for it on the reading that "a session is a run — it is not something you
 *     run". Migration 200 lifts it on the owner's ask ("sessions also should
 *     have a play button … it spawns another session with context of this
 *     session"): ▶ on a session derives a "Continue: <title>" task that points
 *     back at it and tells the new agent to read its transcript and wait. The
 *     launch popup treats that subject as CONTINUED, not edited — see
 *     `continuesSubject` in `domain/launch.ts`.
 *   · `graph` and `loop` were here briefly, carried over from the `launchable:
 *     false` rows this set replaced. Owner ruling 2026-08-17: both launch.
 *     Their old rationale argued that Run MEANS something else on those kinds
 *     — but that is an argument about which verb should be PRIMARY, not about
 *     whether an agent can be pointed at the row.
 */
// `bridge` (BRIDGE-ENTITY-DESIGN §3.1, `spawnable: false`): you do not RUN a
// bridge — agents answer through its target, and workers post on it by handle.
// `label` (410): a tag on other entities — there is nothing to run.
const NOT_LAUNCHABLE: ReadonlySet<string> = new Set<string>(['bridge', 'label']);

/**
 * `run` — the launch action, in every place that renders one.
 *
 * The Run button is drawn from three independent arrays — `list.rowActions` (the
 * tile), `panel.primaries` (the detail header) and `palette.primaryAction` — and
 * before this every one of them was hand-written under `kind: 'task'`. That made
 * "which kinds can launch?" a question with three possible answers and no
 * authority, and adding a kind meant remembering all three. Deriving them here
 * means a kind cannot end up half-wired.
 *
 * Additive and idempotent: a row that already names `run` keeps its own ordering
 * (task lists `['run','complete']`, which is deliberate — Run leads), and a
 * denied row is returned untouched rather than rebuilt.
 *
 * `launchable` is written here rather than read here: it is the derived answer
 * to `NOT_LAUNCHABLE`, kept on the config so a consumer can still ask a kind
 * whether it launches without importing the set.
 */
function applyLaunch(row: KindConfig): KindConfig {
  if (NOT_LAUNCHABLE.has(row.kind)) return { ...row, launchable: false };
  row = { ...row, launchable: true };
  const withRun = (actions: readonly ActionRef[] | undefined): ActionRef[] =>
    actions?.includes('run') ? [...actions] : ['run', ...(actions ?? [])];
  return {
    ...row,
    list: { ...row.list, rowActions: withRun(row.list.rowActions) },
    panel: { ...row.panel, primaries: withRun(row.panel.primaries) },
    palette: { ...row.palette, primaryAction: row.palette?.primaryAction ?? 'run' },
  };
}

/**
 * `chat-about` — "open a chat about this", on every row that can BE talked
 * about, which is every row.
 *
 * DERIVED FOR THE SAME REASON `run` IS. The verb is drawn from the tile's
 * `list.rowActions`, and writing it into nineteen arrays by hand would make
 * "which kinds can you open a chat about?" a question with nineteen possible
 * answers and no authority — the exact drift `applyLaunch` was extracted to
 * end. Here it has one answer, and it is the graph's: `about` is registered
 * with `dst_kinds = array['*']` (migration 056:203), so every kind is a legal
 * subject and no per-kind list belongs in this package.
 *
 * TWO EXCLUSIONS, both structural rather than editorial:
 *
 *   · `message` — `strategy: 'anchored'` with `slug: null`. It has no
 *     collection surface, so it has no tile for the verb to sit on; declaring
 *     it would be a control on a list that does not exist.
 *   · `chat` itself — the verb OPENS a chat, and a chat about a chat is a
 *     nesting nobody asked for. Its row still gets the HEADER verb
 *     (`quickStart`), which is where starting a conversation belongs on a list
 *     of conversations.
 *
 * Appended LAST rather than prepended: `run` leads the cluster by ruling
 * (`RULED_ORDER`), and an unranked verb keeps its declared position, so this
 * lands after the kind's own verbs and before the tail's process control.
 * Idempotent — a row that already names it keeps its own ordering.
 */
const NO_CHAT_ABOUT: ReadonlySet<string> = new Set(['message', 'chat']);

function applyChatAbout(row: KindConfig): KindConfig {
  if (NO_CHAT_ABOUT.has(row.kind)) return row;
  const declared = row.list.rowActions ?? [];
  const rowActions: ActionRef[] = declared.includes('chat-about') ? [...declared] : [...declared, 'chat-about'];
  return {
    ...row,
    mcpEquipment: true,
    list: { ...row.list, rowActions },
    panel: { ...row.panel, primaries: withChatBesideRun(row.panel.primaries) },
  };
}

/**
 * THE CHAT BUTTON IN THE DETAIL HEADER — straight after Run (entity chat
 * design 01a0da4e §3.2). Same two exclusions as the row verb, so it lands on
 * every kind including `work_session` (Q6 kept it there, labelled plain
 * "Chat"). Placed BY POSITION rather than appended: the header is Run's
 * cluster, and the ruling is that Chat sits beside Run, ahead of the kind's
 * own verbs. A kind with no `run` gets it first. Idempotent.
 */
function withChatBesideRun(primaries: readonly ActionRef[] | undefined): ActionRef[] {
  const list = [...(primaries ?? [])];
  if (list.includes('chat-about')) return list;
  const at = list.indexOf('run');
  list.splice(at + 1, 0, 'chat-about');
  return list;
}

const KINDS: readonly KindConfig[] = ROWS.map(applyLaunch).map(applyChatAbout);

const BY_KIND: ReadonlyMap<string, KindConfig> = new Map(KINDS.map((row) => [row.kind, row]));

const FALLBACK = BY_KIND.get(CUSTOM_KIND_FALLBACK) as KindConfig;

/**
 * Registry lookup. Takes a plain string so unvalidated URL/server values can be
 * passed directly; a MISS falls back to the `c:*` row and never throws — that
 * is how custom kinds land on the generic archetype for free (LLD §2.3).
 */
export function getKind(kind: string): KindConfig {
  // `design` (renamed `craft` by 322) still resolves until KIND_ALIAS_UNTIL.
  return BY_KIND.get(normalizeKindAlias(kind)) ?? CUSTOM_BY_KIND.get(kind) ?? FALLBACK;
}

// -- the space's custom kinds, learned at runtime ----------------------------
//
// The rows above are static, so a `c:*` kind the space created (`tm8 kind
// create`) used to exist only behind a hand-typed `k/c-{name}` address: every
// list that enumerates kinds — the Home rail, the Work rail, the kind
// switchers, the mobile drawer — reads `collectionKinds()`, which never named
// one. `registerCustomKinds` adds one row per custom kind, each the `c:*`
// fallback row with its own kind, label and slug, and bumps a version that
// `useCustomKindsVersion` re-renders on.
let CUSTOM: readonly KindConfig[] = [];
let CUSTOM_BY_KIND: ReadonlyMap<string, KindConfig> = new Map();
let customVersion = 0;
const customListeners = new Set<() => void>();

/** `c:incident_report` → `Incident report`. */
function customKindLabel(kind: string): string {
  const words = kind.slice(2).replace(/[_-]+/g, ' ').trim();
  return words.length === 0 ? FALLBACK.label : words[0]!.toUpperCase() + words.slice(1);
}

/** One registry row for a custom kind: the fallback archetype, addressed. */
function customKindRow(kind: CustomEntityKind, icon: string | null | undefined): KindConfig {
  const label = customKindLabel(kind);
  return {
    ...FALLBACK,
    kind,
    label,
    labelPlural: label.endsWith('s') ? label : `${label}s`,
    ...(icon ? { icon, chip: { ...FALLBACK.chip, glyph: icon } } : {}),
    slug: `c-${kind.slice(2)}`,
  };
}

/**
 * Replace the registered custom kinds with this space's. Takes the
 * `entityKinds.list` rows as-is: core rows and anything not `c:{name}` are
 * ignored, so the caller never filters. A no-op when nothing changed.
 */
export function registerCustomKinds(defs: readonly { kind: string; icon?: string | null }[]): void {
  const rows = defs
    .filter((def): def is { kind: CustomEntityKind; icon?: string | null } =>
      def.kind.startsWith('c:') && def.kind.length > 2 && def.kind !== CUSTOM_KIND_FALLBACK && !BY_KIND.has(def.kind))
    .map((def) => customKindRow(def.kind, def.icon))
    .sort((a, b) => a.label.localeCompare(b.label));
  const same = rows.length === CUSTOM.length
    && rows.every((row, i) => row.kind === CUSTOM[i]!.kind && row.icon === CUSTOM[i]!.icon);
  if (same) return;
  CUSTOM = rows;
  CUSTOM_BY_KIND = new Map(rows.map((row) => [row.kind, row]));
  customVersion += 1;
  for (const listener of customListeners) listener();
}

/** Subscribe to custom-kind registration (for `useSyncExternalStore`). */
export function subscribeCustomKinds(listener: () => void): () => void {
  customListeners.add(listener);
  return () => customListeners.delete(listener);
}

/** Bumps on every registration that changed the set. */
export function customKindsVersion(): number {
  return customVersion;
}

/** Every row, fallback included. */
export function allKinds(): KindConfig[] {
  return [...KINDS, ...CUSTOM];
}

/** Rows the list-panel kind selector offers: `strategy === 'collection'`. */
export function collectionKinds(): KindConfig[] {
  return [
    ...KINDS.filter((row) => row.strategy === 'collection' && row.kind !== CUSTOM_KIND_FALLBACK),
    ...CUSTOM,
  ];
}

/** Slug → row, for the `k/{slug}` route and `origin` validation. */
export function kindBySlug(slug: string): KindConfig | null {
  // An old `k/designs` link lands on crafts until KIND_ALIAS_UNTIL.
  const wanted = slug === 'designs' ? 'crafts' : slug;
  return KINDS.find((row) => row.slug === wanted) ?? CUSTOM.find((row) => row.slug === wanted) ?? null;
}

/** The `c:{name}` → `c-{name}` slug for a custom kind, collision-checked by callers. */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.includes(slug);
}

/** The kind a slug addresses, custom kinds included. */
export function kindOfSlug(slug: string): EntityKind | null {
  const row = kindBySlug(slug);
  if (row) return row.kind as CoreEntityKind;
  if (slug.startsWith('c-') && slug.length > 2) return `c:${slug.slice(2)}` as EntityKind;
  return null;
}

/** The slug that addresses a kind (custom kinds computed), or null when it has none. */
export function slugOfKind(kind: string): string | null {
  if (kind.startsWith('c:') && kind.length > 2) return `c-${kind.slice(2)}`;
  return BY_KIND.get(kind)?.slug ?? null;
}
