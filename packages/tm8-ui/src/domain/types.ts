/**
 * THE KIND REGISTRY — type vocabulary (LLD §2.1–§2.5).
 *
 * L2: per-kind divergence lives in registry DATA. A per-kind behavior with no
 * field in this file is a SPEC DEFECT, never an inline `if (kind === …)`.
 * Everything here is data-shaped on purpose: the two universal primitives read
 * these shapes and branch on nothing.
 *
 * Contract vocabulary is consumed VERBATIM (`QueryFilter`, `SortKey`,
 * `CollectionMode` are the contract's own anonymous `CollectionQuery` members,
 * not invented symbols) so a config can be executed by the seam without
 * translation.
 */
import type {
  CollectionQuery,
  CoreEntityKind,
  CustomEntityKind,
  EntityCapabilities,
  EntityId,
  EntityKind,
  EntitySummary,
  SpaceId,
  StatusCategory,
} from '@tm8/contract';
import type { SessionLiveness } from '../data/seam';
import type { PillTone } from '../kit';
import type { KindArt } from './kind-art';
import type { LaunchMode } from './launch';

// ---------------------------------------------------------------------------
// Contract-derived vocabulary (cite the member, never an invented type)
// ---------------------------------------------------------------------------

/** The contract's anonymous `CollectionQuery['filters']` member. */
export type QueryFilter = NonNullable<CollectionQuery['filters']>;
/** The contract's `CollectionQuery['sort']` union. */
export type SortKey = NonNullable<CollectionQuery['sort']>;
/** The six collection layouts — the contract's `CollectionQuery['layout']` union. */
export type CollectionMode = NonNullable<CollectionQuery['layout']>;
/** The contract's `CollectionQuery['groupBy']` union (board axis picker, D2). */
export type GroupByKey = NonNullable<CollectionQuery['groupBy']>;

/**
 * A serialized route hash (`#/s/{spaceId}/…`). Declared here rather than in
 * `routes/` because the import DAG runs domain ← routes: `routeBuilder` needs
 * the type and the registry may not import the codec.
 */
export type Hash = string;

/**
 * A glyph reference — a literal text character.
 *
 * This WAS how kinds were marked everywhere. It is now the fallback half of a
 * pair: `KindConfig.iconArt` carries the drawn mark the UI renders, and this
 * carries the character a string-only surface can still print. Actions
 * (`ActionDef.icon`) remain text-only — a verb's mark sits inside a 22px
 * control next to its own word, which is a different problem from telling
 * twenty KINDS apart at a glance.
 */
export type IconRef = string;

// ---------------------------------------------------------------------------
// Z1 / Z2 presentation specs
// ---------------------------------------------------------------------------

/**
 * The closed set of `EntityState` / `EntityBadges` sources a tile or card may
 * present. Closed on purpose: §15.1's behavior↔field matrix walks it, and a
 * display need outside this list is a new source (data), never a branch.
 */
export type TileBadgeSource =
  // task
  | 'status'
  | 'priority'
  | 'assignees'
  | 'acceptance'
  | 'dueDate'
  | 'axes'
  // graph-wide badges (EntityBadges)
  | 'blocked'
  | 'pulls'
  | 'workingActors'
  | 'restricted'
  // work_session
  | 'sessionStatus'
  | 'agentTool'
  | 'model'
  | 'shareMode'
  // 187 — the OTHER dial. Its own badge rather than a clause inside
  // `shareMode`'s, because the two are independent: a session can be
  // watchable by the space with drive still held by its owner, and folding
  // them into one word would make the common case unreadable and the
  // uncommon one invisible.
  | 'driveMode'
  // other kinds
  | 'channelTopic'
  | 'unread'
  | 'workingAgents'
  | 'docFormat'
  | 'childCount'
  | 'entityActor'
  | 'createdBy'
  | 'memberRole'
  | 'score'
  | 'taskDoneCount'
  | 'owner'
  | 'liveWork'
  | 'repository'
  | 'prState'
  | 'sha'
  | 'mimeType'
  | 'sizeBytes'
  | 'level'
  | 'missing'
  | 'skillRoot'
  | 'equipped'
  | 'collectionType'
  | 'itemCount'
  | 'projectVersion'
  | 'profileStatus'
  | 'profileVersions'
  | 'messageAuthor'
  // chat (migration 176). `model` above already resolves for a chat — the
  // source reads `state.model` and a chat state carries one — so only the
  // facts no other kind has get their own members here.
  | 'chatMode'
  | 'chatTurnState'
  | 'chatLastTurnAt'
  | 'customFields'
  // container (Containers P0, Design §13.1). FOUR NEW SOURCES, and each needs
  // three edits, not one: a member here, a `renderBadge` arm in
  // `panels/list/tile-badges.ts`, and a `HANDLED_SOURCES` entry beside it.
  // A source with only the first ships as DEAD DATA — the registry row reads
  // correct and the tile draws nothing — which is the defect `HANDLED_SOURCES`
  // and its coverage test exist to make loud.
  | 'containerStatus'
  | 'profile'
  | 'provider'
  | 'isolation'
  // credential (W10a): who can use it — `public` or `private`. Off the
  // state's allow-list; the row carries no secret, hint or login to read.
  | 'visibility'
  // tool (Tools v2): what it runs, what it asks for, how its last run went.
  // Each has a `renderBadge` arm and a `HANDLED_SOURCES` entry.
  | 'toolRuntime'
  | 'toolInputs'
  | 'toolSecrets'
  | 'toolLastRun'
  | 'toolLastRunAt'
  | 'toolVersion'
  // counters, present on every summary
  | 'points'
  | 'messages';

/**
 * One row's progress as `tile.progress` reports it. The bands follow
 * `StoryProgress`: disjoint, and `done + inProgress + blocked <= work`.
 * `noun` names what is counted, for the tooltip ("3 of 8 tasks done").
 */
export interface TileProgress {
  done: number;
  work: number;
  inProgress?: number;
  blocked?: number;
  noun?: string;
  /**
   * 307: a points-weighted percent (floored). When set the bar fills to it and
   * the figure reads `N%`; the bands above are not drawn.
   */
  percent?: number;
  /** Text after the figure: own criteria (`3/4`) or weighted points (`5/9 pts`). */
  detail?: string;
  /** A short flag after the figure — a done task whose subtree is not: `subtasks open`. */
  marker?: string;
  /** The tooltip, replacing the generated one. */
  label?: string;
}

export interface TileBadgeSpec {
  source: TileBadgeSource;
  /** Suppress the badge entirely when the source carries no value (default true). */
  hideWhenEmpty?: boolean;
}

/**
 * The declarative pulse binding (F1). NOT a function of `EntitySummary`:
 * presence comes from the §9.2 pool terminal-activity signal, gated on a
 * `live` verdict from `seam.liveness.statusOf`. Deriving a pulse from summary
 * recency is the forbidden inference class (D6).
 */
export interface PulseBinding {
  signal: 'terminal-activity';
  gate: 'live';
}

/**
 * The `EntityState` scalar a status pill / Z1 chip tint reads. `'none'` = the
 * kind has no status axis and renders no pill.
 */
export type StatusSource =
  | 'status'
  | 'sessionStatus'
  /** A container's nine-value lifecycle (§11.1). Reads `EntityState.status`. */
  | 'containerStatus'
  | 'prState'
  | 'profileStatus'
  | 'memberRole'
  | 'equipped'
  | 'none';

/** Z1 — kind chip: glyph + state tint mapping. */
export interface ChipSpec {
  glyph: IconRef;
  /** Which state scalar drives the tint. */
  tintBy: StatusSource;
  /** value → tone. A value absent from the map renders the neutral `idle` tone. */
  tones?: Readonly<Record<string, PillTone>>;
}

/** Z2 — summary card: 2–4 fields off `EntityState` (asserted by §15.1). */
export interface CardSpec {
  fields: readonly CardFieldRef[];
}

export type CardFieldRef = TileBadgeSource | 'excerpt' | 'activityAt' | 'createdBy' | 'parent';

/** Header status pill: which state scalar feeds it, and the color WORD per value. */
export interface StatusPillSpec {
  source: StatusSource;
  tones: Readonly<Record<string, PillTone>>;
  /** Display word per value; falls back to the raw value humanized. */
  labels?: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Filters & sort
// ---------------------------------------------------------------------------

/** One filter chip in the list/collection filter row. */
export interface FilterSpec {
  id: string;
  label: string;
  /** Chip options; the selected option's filter merges into the CollectionQuery. */
  options: readonly FilterOption[];
  /** Chips whose options combine rather than replace (status is multi, assignee is not). */
  multi?: boolean;
}

export interface FilterOption {
  id: string;
  label: string;
  filter: QueryFilter;
}

/**
 * THE VIEWER, WRITTEN AS DATA.
 *
 * "Assigned to me" and "Needs me" are the two filters the user asked for, and
 * both name a person the registry cannot know: the registry is a static module
 * evaluated once at import, and the viewer is a per-session fact. Writing them
 * as a `kind === … ? myId : …` branch is exactly what §15.2 forbids, and
 * passing the id into the registry would make it a function of the session.
 *
 * So the option's filter carries this SENTINEL where an actor id goes, and the
 * panel substitutes the real id at merge time. The vocabulary stays data, the
 * identity stays runtime, and neither one learns about the other.
 *
 * UNRESOLVED IS REFUSED, NEVER SILENT. A viewer-scoped option offered with no
 * id to put in it would query `assigneeIds: ['@me']` and return zero rows —
 * "you have nothing assigned" instead of "I do not know who you are". The
 * panel disables the option and says so.
 */
export const VIEWER_ACTOR = '@me';

/** Does this option's filter name the viewer, and so need an id to be usable? */
export function needsViewer(filter: QueryFilter): boolean {
  return Object.values(filter as Record<string, unknown>).some((value) =>
    Array.isArray(value) ? value.includes(VIEWER_ACTOR) : value === VIEWER_ACTOR,
  );
}

export interface SortSpec {
  key: SortKey;
  label: string;
  /** Exactly one entry per kind carries this (asserted by §15.1). */
  default?: boolean;
}

/**
 * Paging truth for ONE (filter, sort) read, supplied by the shell.
 *
 * Declared here rather than beside the hook that produces it because both the
 * producer (`useGateData`) and the consumer (`EntityListPanel`) need it, and
 * the panel must not import from `views/` — the dependency runs the other way.
 */
export interface ListPageState {
  /** The server left a cursor: there are rows beyond the ones delivered. */
  hasMore: boolean;
  /** A page is in flight (including the first, before anything has arrived). */
  loading: boolean;
  /**
   * Exact size of the whole match, when the server volunteered one.
   *
   * Absent is the normal case today — the facade does not populate
   * `Page.total` — and absent MUST render as `N+` while `hasMore`, never as
   * `N`. That conflation is the defect: a 601-row Done tab reported `50`
   * because the first page was full and nobody asked what full meant.
   */
  total?: number;
}

/** How many rows a list is showing, said honestly. */
export function countLabel(shown: number, page?: ListPageState): string {
  if (page?.total !== undefined) return String(page.total);
  return page?.hasMore ? `${shown}+` : String(shown);
}

// ---------------------------------------------------------------------------
// Liveness presentation (never derivation — R-UI-5, §10.2.2)
// ---------------------------------------------------------------------------

/**
 * How a `SessionLiveness` VERDICT presents. The verdict comes exclusively from
 * `seam.liveness.statusOf`; this shape only decides how it looks and whether
 * the row's click target may attach to a terminal. `unknown` is neutral, never
 * live (D6).
 */
export interface LiveTreatment {
  /**
   * The WORD the VERDICT alone justifies. Status is always color + word
   * (C8/L10). A live session with no bytes moving reads `running` — `live` is
   * the live-session BAR's count word (`● N live`), never a row's.
   */
  label: string;
  tone: PillTone;
  /** The steady verdict dot. `pulse` belongs to the activity source, not here. */
  dot: 'solid' | null;
  /** May the row open a live terminal host? */
  attachable: boolean;
  /** Honest explanation for the degraded verdicts (rendered as the disabled reason). */
  reason?: string;
  /**
   * The word to show INSTEAD of `label` while the §9.2 pool activity signal is
   * firing — the second source, gated on this same `live` verdict (F1, D6).
   * Present only on verdicts where streaming is possible, so activity can
   * REFINE a live verdict and can never promote a non-live one: a verdict with
   * no `streamingLabel` has no streaming presentation to reach for.
   */
  streamingLabel?: string;
  /**
   * The compact form for width-constrained slots — the 220px/200px panel
   * floors and the 34px chrome strip's 9.5px pill. Consumers render
   * `shortLabel ?? label`, so a verdict whose label already fits needs none.
   *
   * The canvas rules this, it is not an invention: T0-3 frame 4 draws the
   * 220px Sessions panel with the word `stale` and captions it "state word
   * survives; 'node restarted' moves to detail". The long form is never lost —
   * it stays on `title` and in the detail body, so a hover or a screen reader
   * still reaches the full sentence.
   *
   * Why it lives HERE and not in a compact branch: D22 — the words live in the
   * registry, not in a render path. Otherwise every width-constrained surface
   * re-derives its own abbreviation and they drift.
   */
  shortLabel?: string;
}

// ---------------------------------------------------------------------------
// Actions (§2.5) — the single place a verb exists
// ---------------------------------------------------------------------------

/**
 * Closed vocabulary. Tile quick-actions, panel primaries, ⌘Enter and palette
 * rows all resolve through it, so the same verb is never wired twice. The
 * trailing group is the R7 deferred set: they exist so the palette can render
 * them disabled-with-reason (never hidden, never built).
 */
export type ActionRef =
  // entity verbs
  | 'open'
  | 'create'
  | 'complete'
  | 'set-state'
  // D67 — archive is the TOMBSTONE (`entities.delete` / `entities.restore`),
  // the one lifecycle bit every kind shares. Named `archive` rather than
  // `delete` because that is what the Archived lifecycle tier reads back:
  // the tier is `deleted: 'only'`, so the verb and the tab describe one act.
  | 'archive'
  | 'restore'
  | 'pull'
  | 'link'
  // Opens the kind's `editFields` dialog. A SEPARATE VERB from the inline
  // title editor on purpose: inline edit reaches exactly one member (the
  // title) with one gesture, and a kind whose shape needs more than that —
  // a channel's optional topic, the members roster that lands next — has
  // nowhere to put the rest. Rendered only where `editFields` is declared,
  // so a kind that has nothing to edit does not grow an empty dialog.
  | 'edit'
  | 'add-child'
  | 'react'
  | 'grant-points'
  // execution verbs (R-UI-6)
  | 'run'
  | 'coordinate'
  | 'launch-session'
  // A VANILLA TERMINAL (101) — a shell session with no agent attached. Its own
  // verb rather than `launch-session` with a null tool, because it opens no
  // launch config: there is no teammate, model or profile to choose, so the
  // two-clicks-to-launch rule that governs a spawn has nothing to show in
  // between and the verb commits directly.
  | 'start-terminal'
  | 'terminate'
  // SPEC D1 §5 — the session OUTCOME verbs. `complete-session` opens the
  // Complete dialog (receipt + claim check), not the task tick; `close-process`
  // is Terminate on a session whose work is already settled (no dialog);
  // `follow-up` starts a follow-up session for a completed one (§4.5, D4);
  // `dismiss-session` sets outcome `stopped` on an Interrupted row; `mark-lost`
  // records a stale session's process as lost (§5.6); `reopen-session` is the
  // logged resume of a COMPLETED session (Q2 = B), confirmed first. `sessionVerbsOf` in
  // `domain/session-outcome.ts` picks which of them a row offers.
  | 'complete-session'
  | 'close-process'
  | 'follow-up'
  | 'reopen-session'
  | 'dismiss-session'
  | 'mark-lost'
  // THE OTHER HALF OF THE PROCESS CONTROL. Terminate ends a run; this brings
  // an ended one back with the agent's own conversation restored
  // (`execution.resume`, a v1 catalog operation since the contract was
  // written). The two share ONE slot and their gates are exact complements —
  // see `hasEnded` in `domain/actions.ts`, which both consult.
  //
  // NOT wrapped in `launching()`, and the distinction is the same one
  // `start-terminal` draws next door: a resume RESTORES a configuration
  // rather than choosing one. Persona, project, tasks, model and workdir are
  // re-read from the graph and the posture comes off the recorded manifest,
  // so a launch config would open a card asking for things already decided.
  | 'resume'
  | 'prompt-session'
  // THE SHARING CONTROL (187) — `execution.sessions.share`; the WATCH dial picks the half.
  //
  // Two refs for one slot, on the `terminate`/`resume` model next door: the
  // verb a row offers depends on the row's OWN `shareMode`, and
  // `ActionAvailability` has no `hidden`, so a single ref could only ever
  // render one label. `sharingControlFor` in `domain/actions.ts` picks
  // between them, and the component that holds the row calls it — the same
  // derivation, for the same reason, as the process control.
  //
  // BOTH DIALS, since 187's follow-through: the slot no longer fires on
  // click. It opens `RowSharingControl`, a popover with the watch dial and the
  // drive dial as labelled radiogroups — the "surface that can ask the
  // question properly" the drive dial was waiting for. The ref still names
  // the slot and gates it; it no longer says which way a click goes.
  | 'share-session'
  | 'unshare-session'
  // §8 share-into-session (seam-deferred, §10.7)
  | 'share-into-session'
  | 'withdraw-handoff'
  // chrome
  | 'toggle-theme'
  // B10 (git placement map §4.3): merge the PR — the sanctioned landing
  // path for a lane, deferred until a forge WRITE client exists.
  | 'merge-pr'
  // R7 deferred discovery rows (§4.2 disposition table)
  //
  // `graph-view` was a member here until 2026-08-15. Graph shipped as a route
  // and a rail destination, never as a verb, so retiring its deferral removed
  // the ref outright instead of promoting it — see `domain/actions.ts`.
  | 'undo'
  | 'version-history'
  | 'leaderboard'
  | 'awards'
  | 'saved-views'
  | 'search-results'
  | 'activity-screen'
  | 'add-server'
  // T0-4 kind primaries (Surface Audit 2026-07-29: drawn in the canvas,
  // absent from this union — the vocabulary edit precedes any registry
  // wiring, because a verb that cannot exist as DATA cannot surface).
  | 'equip'
  | 'refresh'
  | 'untrust'
  | 'unlink'
  | 'set-as-default'
  | 'mark-read'
  | 'quote'
  /**
   * OPEN A CHAT ABOUT THIS ROW (chat as an entity, 2026-09-03).
   *
   * A chat is an entity with an `about` edge to whatever it concerns, and
   * `about` accepts every dst kind (`edge_types`, migration 056: `array['*']`),
   * so this verb is universal by the same derivation `run` is — see
   * `applyChatAbout` in the registry. Deriving it there rather than writing it
   * into nineteen `rowActions` arrays is what keeps "which kinds can you chat
   * about?" a question with one answer.
   *
   * IT NAVIGATES; IT DOES NOT SPAWN. `chat.start` needs a teammate, a model
   * and a mode, and a row cluster has nowhere to ask for them — so the verb
   * opens Home's new-conversation composer with the subject already bound
   * (`/home/chat?about={id}`), and the human commits it there. That is the
   * same two-clicks-to-launch rule `launch-session` follows, reached through
   * the address instead of an expand: the composer IS the configuration, and
   * the subject survives a reload and a paste.
   */
  | 'chat-about'
  /*
   * CONTAINER LIFECYCLE (Containers P0, Design §13.1). Five panel primaries
   * and one birth verb.
   *
   * NAMESPACED `container-*` RATHER THAN REUSING `run` / `terminate`, and the
   * reason is not tidiness. Those two verbs already mean something exact —
   * `run` opens the launch config and spawns an AGENT SESSION, `terminate`
   * ends one — and a container is the HOST a session runs inside, with its own
   * nine-value lifecycle. Reusing them would put one word on two acts, which is
   * the failure `coordinate`-vs-`run` was split to fix (see `launchMode`).
   *
   * `container-screen` is DEFERRED in P0 and says so through its own
   * availability, not through absence: the screen surface is a later phase, so
   * the verb renders disabled-with-reason (R7) rather than being hidden. A
   * verb that is coming must be visible and refused, never missing.
   */
  | 'container-start'
  | 'container-stop'
  | 'container-destroy'
  | 'container-terminal'
  | 'container-screen'
  | 'new-container'
  /*
   * THE PROJECT BIRTH VERB (task 01a13574). A project is not a generic
   * entity create — the node refuses `entities.create` for the kind — so the
   * Projects list's ＋ opens the Add project sheet: a folder on the node, an
   * uploaded folder, or a GitHub clone.
   */
  | 'add-project';

export type ActionAvailability = { kind: 'available' } | { kind: 'disabled'; reason: string };

/**
 * Outcome of a state write, for surfaces that must render the refusal INLINE
 * where the act happened (board §1.5: column-header reason, no toasts). The
 * dropdown path keeps its notice; the board asks for the outcome instead.
 */
export type SetStateOutcome = { ok: true } | { ok: false; reason: string };

/**
 * Everything an action needs to decide availability and to run, with NO seam
 * import: the shell injects `dispatch`, so `domain/` stays free of `data/`
 * beyond the `SessionLiveness` verdict type.
 */
export interface ActionContext {
  spaceId: SpaceId;
  entityId?: EntityId;
  kind?: EntityKind;
  /** Server truth (`EntityDetail.capabilities`). Absent ⇒ unknown, not permitted. */
  capabilities?: EntityCapabilities | null;
  /** Seam verdict for work_session targets. Never computed here. */
  liveness?: SessionLiveness;
  /**
   * The target's CATEGORY — which of the four tabs it is under. Server truth,
   * arriving on the row (`EntitySummary.category`); never derived here.
   *
   * Distinct from `liveness`, and the distinction is the point. Liveness is
   * "is a process answering right now"; category is "has this reached its
   * end". A stale session is not live and is not finished, and `terminate`
   * needs the second question, not the first — gating it on liveness left
   * every stale and unknown session with a dead Terminate button, which is
   * exactly the row that needs retiring (user report 2026-08-19).
   */
  category?: StatusCategory;
  /**
   * Spec D1: the work_session's own state arm (outcome + process), when the
   * target is one. The process control and the outcome verbs read it through
   * `domain/session-outcome.ts`; absent ⇒ the category/liveness rule above.
   */
  sessionState?: unknown;
  /**
   * WHO IS LOOKING — the viewer's own actor id in this space, resolved by the
   * shell from the identity read.
   *
   * The one input the viewer-scoped filters (`VIEWER_ACTOR`) need. Optional
   * because it genuinely can be unknown (identity not read yet, or a fixture
   * seam with no memberships), and those filters then refuse rather than
   * quietly matching nobody.
   */
  viewerActorId?: EntityId;
  /**
   * Ops the facade has already refused this session (LLD §10.3 gate 2):
   * catalog op name → the honest reason. One probe per op, cached by the shell.
   */
  opUnavailable?: Readonly<Record<string, string>>;
  /** Injected executor; actions never import the seam. */
  dispatch?: ActionDispatch;
}

export interface ActionIntent {
  action: ActionRef;
  entityId?: EntityId;
  payload?: unknown;
}

export type ActionDispatch = (intent: ActionIntent) => Promise<void>;

export interface ActionDef {
  id: ActionRef;
  label: string;
  icon: IconRef;
  /**
   * A DRAWN mark for the verb, on the `KIND_ART` grid. Present, it replaces
   * `icon` wherever a surface can draw (`actionGlyph`); `icon` remains the
   * text fallback. Set where the verb shares a kind's meaning — `chat-about`
   * wears the chat mark, so chat is one picture everywhere.
   */
  art?: KindArt;
  availability(ctx: ActionContext): ActionAvailability;
  run(ctx: ActionContext): Promise<void> | void;
  /**
   * D44: this verb opens a CONFIGURATION FLOW before it dispatches. `run` is
   * still the single entry point — surfaces call it and the shell opens the
   * flow — so the tile button, the panel primary, ⌘Enter and the palette row
   * all reach the same launch config rather than one of them firing a bare
   * spawn. A verb without `flow` dispatches immediately, as before.
   *
   * `'merge-pr'` (B10) joins for a different reason than `'launch'`: not
   * configuration, but CONFIRMATION. `tracking.pr.merge` refuses from facts
   * this context does not carry — PR state, mergeability, CI — and widening
   * `ActionContext` with them would put one kind's words on the shared type
   * every verb sees (§15.2). So the action bar's verb gates on op availability
   * only, and the flow surface owns the fact-refusals: the click that
   * discovers a refusal is the click that reads it.
   */
  flow?: 'launch' | 'merge-pr';
  /**
   * The session mode this flow verb commits, when it is not the default.
   *
   * DATA, because the alternative is a surface asking `ref === 'coordinate'` —
   * an action-id literal of exactly the kind §15.2 keeps out of components.
   * Every launch verb shares ONE config, and before this existed the config
   * seeded `mode: 'worker'` unconditionally: pressing **Coordinate** opened
   * Run's card and spawned a WORKER. The button named one thing and did
   * another. A verb that omits this gets the config's own default.
   */
  launchMode?: LaunchMode;
}

// ---------------------------------------------------------------------------
// ListConfig (§2.2) — EntityListPanel behavior as data
// ---------------------------------------------------------------------------

export interface ListSection {
  id: string;
  label: string;
  filter: QueryFilter;
  collapsedByDefault?: boolean;
}

/**
 * ONE CATEGORY TAB — the To Do · In Progress · Done · Cancelled row the panel
 * draws on EVERY kind.
 *
 * PHASE 7 REPLACED `LifecycleTier`. Three things changed, and each was a lie
 * the old shape could tell:
 *
 *   1. **The id is a `StatusCategory`.** It used to be
 *      `'open' | 'done' | 'archived'` — three ids that named neither a
 *      contract member nor each other's opposite, and whose meaning was
 *      whatever each kind's `filter` happened to say. Now the tab IS the
 *      category, the closed four, identical on every kind, and the filter is
 *      the mechanical `{ category: [id] }` that follows from it.
 *   2. **`archived` is not one of them.** Archived is `deleted_at`, an axis
 *      ORTHOGONAL to status — an archived task still has a status, and keeps
 *      it across an archive/restore round-trip (design invariant 2). A tab row
 *      is a partition: putting archived in it said "archived INSTEAD OF done",
 *      and made the archive of an in-progress task unreachable from either
 *      tab. It is a FILTER now (`FilterRow`'s `archived` spec), so it composes
 *      with any category rather than replacing one.
 *   3. **`cancelled` has its own tab.** It used to ride inside Done, which
 *      told a user that abandoned work and finished work are the same
 *      outcome. RULED (sub-doc 7 §3.4): cancelled work becomes permanently
 *      visible, deliberately.
 *
 * A tab is a different axis from a `ListSection`: the tab is the category band
 * you are looking at, the sections are triage grouping WITHIN it. T0-1 draws
 * both at once — tabs above, group headers below — so neither supersedes the
 * other.
 *
 * A KIND WITH NO WORKFLOW MAY DECLARE ITS OWN TABS. The ruled four are the
 * default, not a requirement. A skill is a file on disk, seeded `done` as a
 * resolution predicate, so its four-tab row always opened on an empty To Do
 * and kept everything under Done (user report on task 01a0ccd9: "they dont
 * make sense"). A skill tabs by the facts it does have (All · Equipped · Not
 * equipped · Missing files), so the id is a plain string. Only the ruled four
 * are `StatusCategory` literals, and only those get a `CategoryGlyph`. Tabs
 * that overlap rather than partition name their total with
 * `ListConfig.tabTotal`.
 */
export interface StatusCategoryTab {
  id: StatusCategory | (string & {});
  label: string;
  filter: QueryFilter;
  /**
   * Spec D1 §5.3: a tab whose count is a call to act (sessions' Interrupted).
   * Its count renders as a red badge whenever it is above zero.
   */
  alert?: boolean;
}

/**
 * THE SHAPE OF A KIND'S ONE SIGNAL (`ListConfig.tile.signal`).
 *
 *   avatar   — the assignee / owner face the kind's badge sources already
 *              resolve. Drawn by the tile from its existing `avatar` slot, so
 *              a row has exactly one answer to "whose face is this".
 *   liveness — the seam's verdict: a filled dot while the process is up, a
 *              ring while it waits on the viewer, ✓ / ✕ once it ended. NOT the
 *              record's status field (R-UI-5).
 *   count    — a number on `state[field]`; zero and absence both draw nothing.
 *   presence — a busy/idle dot, busy being `state[field]` present.
 */
export type TileSignalSpec =
  | { from: 'avatar' }
  | { from: 'liveness' }
  | { from: 'count'; field: string; label: string }
  | { from: 'presence'; field: string };

export interface ListConfig {
  /**
   * A kind whose list is its own surface rather than the generic tile list.
   * `loops`: the loops table (loops/LoopsList.tsx), whose columns read the
   * `loops.list` view, which an entity summary does not carry.
   */
  surface?: 'loops';
  /** task: current / completed. */
  sections?: readonly ListSection[];
  /**
   * To Do · In Progress · Done · Cancelled — the closed four, universal across
   * every kind (D41, and PHASE 7's four-tab ruling).
   *
   * Counts are NOT a field here. Each tab's count is its own query's
   * `CollectionResult.page.total` — a SERVER AGGREGATE since phase 7 — which
   * feeds the tab label, the footer line and the kind-selector total from ONE
   * source. A count field would be a second source that could disagree with
   * the query it claims to summarise.
   */
  categories?: readonly StatusCategoryTab[];
  /**
   * The tab whose count IS the kind's total, for a tab row that OVERLAPS
   * rather than partitions (skills: All · Equipped · Not equipped · Missing
   * files). Omitted means the tabs partition the kind: the selector total is
   * their sum and the footer lists each band. When set, the selector total is
   * this tab's count, and the footer is dropped, because a line of overlapping
   * counts reads as a breakdown that adds up.
   */
  tabTotal?: string;
  /**
   * WHICH of those four the panel OPENS ON, before the viewer has ever picked
   * a tab for this kind. Omitted means the first one, which is `to_do`.
   *
   * WHY THIS IS A PER-KIND FACT and not a constant. `categories` is one shared
   * array precisely because the four buckets mean the same thing everywhere —
   * that ruling is right and this does not touch it. What is NOT universal is
   * where a kind's population SITS in them, and that follows from who writes
   * the status:
   *
   *   AUTHORED kinds (task, doc, project, pull_request) are born `to_do` and a
   *   human moves them along. Landing on To Do lands on the backlog, which is
   *   the whole point of opening the list.
   *
   *   OBSERVED kinds have their category derived from something the user does
   *   not author. A work_session's comes from the PROCESS (migration 155:
   *   spawning→to_do, running/idle→in_progress, exited/failed→done), and
   *   `spawning` is a sub-second birth transient. So To Do is not this kind's
   *   backlog — it is a bucket nothing is ever caught in, and a running
   *   session is structurally incapable of appearing there.
   *
   * Measured on the launch node, 477 sessions: To Do 0, In Progress 6, Done
   * 471. Every other kind in the space had a populated To Do. So the sessions
   * surface opened on the one permanently-empty tab it has, and the report
   * this fixes ("doesn't show me live sessions") is that emptiness.
   *
   * RESOLVED AGAINST `categories`, never trusted blind: a value naming a tab
   * this kind does not declare falls back to the first, so the panel cannot be
   * pointed at a band it has no button for.
   */
  defaultCategory?: StatusCategory | (string & {});
  /** task subtree; session coordinator→worker. */
  /**
   * `messagePulse` binds the tree's hairlines to live message provenance: a
   * message from one row to another sweeps the wires between them. It is a
   * BINDING, not a predicate — like `tile.pulse`, it subscribes to a signal the
   * panel is handed and never derives one. Requires `guideLines`, since it
   * animates the wire those draw.
   */
  tree?: { by: 'hierarchy'; guideLines: boolean; messagePulse?: boolean };
  /**
   * THE MAP (`?mode=graph`): the whole collection drawn as a graph of its own
   * hierarchy, with each entity's settings beside it (`entity-map/`). Presence
   * IS the declaration, as for `board`; a kind without it keeps the list.
   *
   * What travels down the parent link differs by kind, so the words do too:
   * `link` names the parent from the child's side ("Builds on"), `verb` is the
   * same thing mid-sentence, and `passes` says what a child gets from it.
   * `rules` adds who may change its memories and which tools it goes without
   * (`capabilities`, contract `teammate-rules`), for a kind that launches.
   */
  map?: { by: 'hierarchy'; link: string; verb: string; passes: string; rules?: true };
  /**
   * THE ROWS THIS LIST'S ROWS LAUNCHED, nested under them (331). Names the
   * kind loaded alongside the list (`work_session`) through
   * `launchedRowsFilter`; each drawn with ITS kind's anatomy. Needs `tree`.
   */
  launches?: string;
  tile: {
    badges: readonly TileBadgeSpec[];
    /**
     * Registry-selected card anatomy. `control-card` is the Maestro-shaped
     * work surface: a strong command row with an expandable facts/config
     * region. The component still knows presentation data, never entity kinds.
     */
    anatomy?: 'standard' | 'control-card' | 'session-tree';
    /** The two-source law: pool activity signal, gated on a `live` verdict (F1). */
    pulse?: PulseBinding;
    /**
     * A done-of-total figure drawn as a small bar at the row's right edge
     * (standard anatomy). A projection of what the row already carries — the
     * tile never fetches for it — and `null` means "no figure for this row",
     * which draws nothing rather than an empty bar.
     */
    progress?: (row: EntitySummary) => TileProgress | null;
    /**
     * THE ONE SIGNAL this kind's row draws (design doc 01a1465d §6, approved
     * 2026-10-16). Absent ⇒ the row draws none, which is the answer for
     * docs, artifacts, memories, files and most of the registry.
     *
     * Declared here rather than derived in the tile because WHICH fact is a
     * kind's live one is a registry judgment: a chat's is its unread count, a
     * session's is whether the process is up. The renderer
     * (`panels/list/TileSignal.tsx`) knows the four SHAPES and no kinds.
     */
    signal?: TileSignalSpec;
    /**
     * The row IS an agent, so it leads with its own face (its bot) where other
     * kinds lead with the kind's icon. A list of teammates drew the same icon on
     * every row, which told no two of them apart.
     */
    face?: boolean;
  };
  /** '● N live'. The count is rows ∩ the seam liveness snapshot, never a derivation. */
  liveCount?: {
    filter: QueryFilter;
    label: (n: number) => string;
    /**
     * Spec D1 §5.3: "● N running equals the Running tab count". When set, the
     * header number IS that tab's own count (its server total), whichever tab
     * is open — not rows ∩ the live set of the open tab.
     */
    tab?: string;
    /**
     * A second header chip naming an alerting tab's count ("⚠ M interrupted"),
     * which switches to that tab when pressed. Rendered only above zero.
     */
    alertTab?: { tab: string; label: (n: number) => string };
  };
  quickCreate: boolean;
  quickLaunch?: ActionRef;
  /**
   * A second header verb, rendered BESIDE `quickLaunch` (user ruling
   * 2026-08-12: "these options should be on the top of sessions entity list
   * panel", "beside launch session").
   *
   * Separate from `quickLaunch` rather than a list, because the two are not
   * interchangeable: `quickLaunch` carries `flow: 'launch'` and EXPANDS a
   * config, while this one commits on click. Collapsing them into one array
   * would put that difference in the reader's head instead of in the type.
   */
  quickStart?: ActionRef;
  primaryActions?: readonly ActionRef[];
  filters: readonly FilterSpec[];
  sort: readonly SortSpec[];
  /** 'NEEDS YOU' grouping — designed-but-dormant (R8). Consumes the verdict. */
  needsAttentionGroup?: (summary: ListRowFacts, live: SessionLiveness) => boolean;
  /** Presentation of the seam verdict — never its computation (R-UI-5). */
  liveTreatment?: (live: SessionLiveness) => LiveTreatment;
  /** WLT §3 'inline status/edit' on tiles; both capability-gated per row. */
  inlineEdit?: { status?: boolean; title?: boolean };
  /** WLT §3 'inline complete' + the R-UI-6 verbs, kind-scoped. */
  rowActions?: readonly ActionRef[];
  /**
   * The expanded row's STATE PICKER (D67, user ruling 2026-08-02: "in every
   * entity list style, each entity should have an option to change its state
   * as a dropdown when the entity is expanded on the entity list itself").
   *
   * Absent means this kind HAS NO SETTABLE STATE, and the expanded row states
   * that rather than drawing a dead control — 14 of 19 core kinds carry no
   * state field at all, and a dropdown over an empty vocabulary would be the
   * fabrication L6 forbids.
   */
  stateControl?: StateControl;
  /**
   * OTHER settable enum fields the expanded row offers — priority, today.
   *
   * SEPARATE FROM `stateControl` because the two are written differently and
   * the difference is not cosmetic: a state goes through a COMMAND VERB
   * (`entities.commands.work` / `complete`, unversioned, with side effects on
   * the actor's `working_on` edge), while these go through the kind's ordinary
   * content PATCH and are therefore version-guarded. Folding them into one
   * control would force one dispatch rule onto two operations with different
   * guarantees, and the 409 path would have nowhere to live.
   *
   * A plural list rather than a `priorityControl` field, because nothing here
   * is about priority: it is "an enum member of `EntityState` this kind lets a
   * user set", and the second one must not need a new prop.
   */
  valueControls?: readonly ValueControl[];
  /**
   * Settable DATE fields the expanded row and the detail panel offer — a
   * task's due date, today. Absent ⇒ this kind has no date to set.
   *
   * A plural list for the same reason `valueControls` is one: nothing here is
   * about due dates specifically, and a second date field (a start date, a
   * review-by) must not need a new prop. See `DateControl` for why it is not
   * a `ValueControl`.
   */
  dateControls?: readonly DateControl[];
  /**
   * The expanded row's ASSIGNEE picker. Absent ⇒ this kind is not assignable.
   *
   * Assignment is neither a state nor a content field: `state.assignees` is a
   * PROJECTION of `assigned_to` edges (server `entity-read.ts:551`), so it is
   * written by creating and deleting edges, not by patching the entity. Its
   * own declaration, for the same reason `valueControls` is not `stateControl`.
   */
  assignControl?: AssignControl;
  /**
   * The expanded row's PER-SPACE AXIS pickers (`state.axes`, migration 001's
   * `task_axes` registry).
   *
   * SEPARATE FROM `valueControls` because the vocabulary is not the registry's
   * to declare: a `ValueControl` carries a static `options` list, while an
   * axis's legal values are PER-SPACE DATA the host reads from the node
   * (`spaceSettings().taskAxes`) and hands over as `ControlHost.taskAxes`.
   * Presence here only marks the kind whose state carries the `axes` record;
   * a space with no axes renders no control at all, and a second axis arrives
   * by server data alone — no registry edit, which is the whole point.
   *
   * The write is also different from `valueControls`: the server stores axes
   * as ONE jsonb the patch replaces wholesale (`update_task_content`:
   * `axes = coalesce(p_axes, axes)`, 038), so the executor merges the record
   * before writing — one axis moves and the others survive.
   */
  axisControls?: { source: 'axes' };
  /**
   * Board mode (A2, doc 06 §1). Presence IS the declaration — a kind without
   * this field keeps its switcher position honestly disabled.
   *
   * Deliberately ONLY the grouping axis. Column vocabulary and ORDER come from
   * `stateControl.options`; header words and tones from `panel.statusPill` —
   * the same single sources the state picker and the collapsed row's pill
   * already read, so the picker, the pill and the column cannot drift. A label
   * or tone field here would be the second copy that disagrees first.
   */
  board?: { groupBy: GroupByKey };
  /**
   * Curated-set membership on the LIST surface (the `contains` pair,
   * migration 101): the expanded row's "Collections" picker, and the list's
   * collection LENS — pick a set and the list narrows to its members via the
   * contract's `filters.edge` clause, which the server already executes.
   *
   * ITS OWN FIELD, NOT `assignControl`, because the write is different in
   * kind: an assignment is an edge FROM this row to an actor, written by the
   * generic edge verbs; membership is an edge FROM the set TO this row,
   * written by the `collections.addItem`/`removeItem` pair (auto-position,
   * pair-addressed remove). Folding them together would force one dispatch
   * rule onto two operations — the same reason `valueControls` is not
   * `stateControl`.
   */
  membership?: MembershipListControl;
}

/**
 * The list surface's membership declaration. The panel never spells the edge
 * or the set kind itself — a kind whose rows can be curated declares them
 * here, and the hosts hydrate `setKind` exactly as they hydrate the assign
 * roster's `actorKinds`.
 */
export interface MembershipListControl {
  /** User copy for the control and the lens chip ("Collections"). */
  label: string;
  /** Shown when the row is in no set. Not an option: absence is not a value. */
  emptyLabel: string;
  /** The edge a membership IS. `contains` runs set → member (incoming here). */
  edgeType: string;
  /** The kind whose rows are the curated sets. Hosts hydrate it as data. */
  setKind: string;
  /**
   * Further kinds whose rows are sets under the SAME edge, hydrated alongside
   * `setKind`. 282: a story's roots are its `contains` targets, so lensing a
   * list by a story is the collection lens pointed at a story ("Tasks in this
   * story"), and putting a row in one from the picker adds a root.
   */
  alsoSetKinds?: readonly string[];
}

/** One value in a `ValueControl`'s vocabulary. */
export interface ValueOption {
  id: string;
  label: string;
  tone: PillTone;
}

export interface ValueControl {
  /**
   * Which `EntityState` member carries the current value — read structurally,
   * and written back under the SAME name in the kind's content patch. One
   * name, so the control cannot read one field and write another.
   */
  source: string;
  label: string;
  /** Shown when the field is unset. Not an option: null is not a value. */
  emptyLabel: string;
  /**
   * The settable vocabulary in reading order. Unlike `StateControl` these
   * carry their own label and tone, because no `statusPill` spec exists for
   * them — there is no second source here to disagree with.
   */
  options: readonly ValueOption[];
}

/**
 * A settable CALENDAR DATE on the strip — a task's due date, today.
 *
 * SEPARATE FROM `valueControls` for the reason the registry's own `editFields`
 * note gives: a `ValueControl` is "an enum member of `EntityState` this kind
 * lets a user set" and renders a picker over declared `options`. A date has no
 * vocabulary to declare, so folding it in would mean either an `options` list
 * nobody can write or a picker branching on whether its own vocabulary is
 * real — the same "one dispatch rule over two operations" this file refuses
 * everywhere else.
 *
 * THE WRITE IS `valueControls`', though, and deliberately: `content[source]`,
 * version-guarded, through the same `onSetValue` executor. What differs is the
 * INPUT, not the patch, and a second executor would be a second place for the
 * version guard to be forgotten.
 *
 * CLEARING IS A REAL WRITE HERE, unlike a `ValueControl` whose fields have no
 * contract-level clear: `tasks.due_date` is nullable, so "no due date" is a
 * value the database holds. Emptying the box sends an explicit `null`, which
 * is the only thing `update_task_content`'s `coalesce` reads as a clear.
 */
export interface DateControl {
  /**
   * Which `EntityState` member carries the current value — read structurally,
   * and written back under the SAME name in the kind's content patch.
   *
   * `dueDate` is the app's one field whose halves live apart: the server
   * projects the column onto `state` and leaves it out of `contentOf`. That
   * asymmetry is invisible from here because BOTH sides already name `source`
   * — the strip reads `state[source]` exactly as `RowValueControl` does, and
   * the executor writes `content[source]` exactly as it does for priority.
   */
  source: string;
  label: string;
  /** Shown when the field is unset. Not an option: null is not a value. */
  emptyLabel: string;
}

export interface AssignControl {
  /** The `EntityState` member carrying the current `ActorSummary[]`. */
  source: string;
  label: string;
  /** Shown when nobody is assigned. */
  emptyLabel: string;
  /** The edge type an assignment IS. The panel never spells this itself. */
  edgeType: string;
  /**
   * Which kinds may appear in the menu. DATA, because the HOST has to hydrate
   * them and the host is not allowed a kind literal either: the roster is the
   * union of this list across every kind that declares an assign control, so a
   * kind that becomes assignable arrives by registry entry alone.
   */
  actorKinds: readonly string[];
}

/**
 * One selectable state, and how it is written.
 *
 * `via` exists because a state's value does not imply its command. A task's
 * `done` is refused by the work verb outright (`set_work_state`: "completion
 * goes through complete_task") because completion has an acceptance-criteria
 * GATE, so a dropdown that wrote it through the same call as `working` would
 * surface a server refusal as a mystery. Declaring the routing as DATA lets
 * the panel dispatch the right verb without knowing which kind it is holding.
 */
export interface StateOption {
  id: string;
  /** Route this value through a different verb than the control's default. */
  via?: ActionRef;
  /**
   * Which of the closed four this state belongs to — DATA, added by phase 7.
   *
   * The board needs it: its columns are `stateControl.options` ∩ the open
   * CATEGORY TAB, and before the tabs became categories the intersection was
   * computed by reading the tab's own `filter.status` array, i.e. by two
   * different declarations of the same partition agreeing. They do not agree
   * any more — the tab declares `{ category: [...] }` — and re-deriving it in
   * the panel would be the seventh bucketing of statuses this program exists
   * to retire. The option says which bucket it is in, once, beside its id.
   *
   * OPTIONAL: a control whose options carry no category has no per-category
   * board partition to make, and every option shows on every tab. That is the
   * honest fallback for a kind whose states this build cannot bucket.
   */
  category?: StatusCategory;
}

export interface StateControl {
  /**
   * Which `EntityState` member carries the CURRENT value. Read structurally,
   * so the panel never names a kind to find the field it is editing.
   *
   * PHASE 9 collapsed this union to ONE member. It used to read
   * `'workStatus' | 'status'` — a task's position and a session's runtime
   * liveness under two names — and the vocabulary sweep renamed the task arm
   * to `status`, which is what it always was. Both kinds now answer the same
   * structural read, which is the point: the panel reaches for a member, not
   * for a kind.
   */
  source: 'status';
  /**
   * The `CollectionQuery.filters` key that asks the SERVER for rows at one of
   * this control's option values — DATA, because `source` no longer
   * distinguishes them. A task's settable values live on `filters.status`, a
   * work_session's observed ones on `filters.sessionStatus`; before Phase 9
   * the two filters were inferred from two distinct `source` names, and
   * collapsing those names would otherwise have made a session's board read
   * ask for a task filter it does not answer.
   *
   * OPTIONAL: a kind whose states are not exactly queryable simply omits it,
   * and the board falls back to category columns and says why (`planFor`).
   */
  filterKey?: 'status' | 'sessionStatus';
  label: string;
  /** The verb every option dispatches through unless it declares its own `via`. */
  command: ActionRef;
  /**
   * The SETTABLE vocabulary, in reading order — ids only.
   *
   * DELIBERATELY NOT carrying its own label and tone. The kind ALREADY
   * declares `panel.statusPill.{tones,labels}` for these same values, and the
   * badge on the collapsed row is painted from it; a second copy here would be
   * two sources for one fact, free to disagree the first time someone retones
   * `blocked` in one of them. The picker reads the pill spec, so the option in
   * the dropdown and the badge above it cannot drift.
   */
  options: readonly StateOption[];
  /**
   * Set when the kind HAS a state but the user may not author it — a work
   * session's status is OBSERVED (spawning → running → exited), never chosen.
   * The expanded row then shows the current value read-only with this reason,
   * which is a different statement from having no state at all.
   */
  readOnlyReason?: string;
}

/**
 * The subset of `EntitySummary` a row predicate may read. Deliberately narrow:
 * a predicate that wants more is asking to derive something the seam owns.
 */
export interface ListRowFacts {
  id: EntityId;
  kind: EntityKind;
  activityAt: string;
  /** `EntityState.status` where the kind has one (work_session), else null. */
  status: string | null;
  /** Unresolved hard-dependency count off `EntityBadges.blocked`. */
  blockedCount: number;
  /**
   * The work_session's whole state arm, when the row is one (Spec D1): the
   * attention predicate needs the outcome and the ending, not only `status`.
   */
  sessionState?: unknown;
}

// ---------------------------------------------------------------------------
// PanelConfig (§2.3) + generic content blocks (§2.4)
// ---------------------------------------------------------------------------

export type BodyArchetype =
  | 'subtree'
  | 'reader'
  | 'hub'
  | 'profile'
  | 'generic'
  // F4 (#648): a file-backed body with its equipment. Named for what the
  // body SHOWS, never after a kind (§15.2 no-branching).
  | 'equipment'
  /** Stored source, declared inputs, configuration and recorded executions. */
  | 'scripted'
  | 'terminal'
  // Surface wave (kind-bodies-2): project's governed body and
  // interaction_profile's restricted body.
  | 'governed'
  | 'restricted'
  /**
   * THE BODY *IS* THE CONVERSATION (chat as an entity, 2026-09-03).
   *
   * Not `hub`: a hub renders its front-door regions and hangs the feed
   * BENEATH them, which is right for a channel — a channel has a topic, a
   * roster and a description that the conversation is about. A chat has none
   * of that. Its title is generated from its first turn and its content
   * arm is literally `{ kind: 'chat' }` (contract: "A chat has NO content
   * beyond its summary"), so a fields block above the transcript would be a
   * header printing the same sentence the first bubble already says.
   *
   * Not `terminal` either: that arm mounts `WorkSessionContent`, a five-surface
   * strip over a live PTY. A chat has one surface.
   *
   * So the arm returns the host's conversation surface and nothing else.
   * `composition: 'chat'` rides along and does the rest — no attachment strip,
   * no attention section, no footer under a body that ends at its composer.
   */
  | 'conversation'
  /**
   * The MACHINE archetype (Containers P0, Design §13.2) — a container's panel.
   *
   * A NEW ARCHETYPE AND NOT A SPECIAL CASE OF `terminal`, which is the reading
   * that would seem cheapest and is wrong. The terminal archetype is a session:
   * one live PTY canvas, with the transcript/git/debug/graph surfaces beside it
   * and `WorkSessionContent` owning the switch. A machine is a HOST that a
   * session may run inside — its surfaces are a screen, an exec terminal and a
   * log stream, it has a nine-value lifecycle a session does not have, and it
   * outlives every session bound to it. Folding it into `terminal` would put a
   * `kind === 'container'` branch inside `WorkSessionContent`, which is exactly
   * the per-kind switch §15.2 keeps out of components.
   */
  | 'machine';

/**
 * WHICH conversation a kind's panel mounts — REGISTRY DATA, so no component
 * and no host asks what kind it is holding (§15.2).
 *
 * The values are the `ConversationSurfaceKind`s `views/conversationSurface.tsx`
 * can compose, minus the two a kind never declares for itself: `'discussion'`
 * is the tab EVERY entity has (the host asks for it explicitly), and a host
 * may still override any of these per call.
 *
 * Absent ⇒ the archetype default: a hub gets its channel feed, everything else
 * gets the session transcript.
 */
export type PanelConversationSurface = 'channel-feed' | 'chat-thread' | 'transcript';

export type ContentBlockKind =
  | 'fields'
  | 'link-summary'
  | 'file-preview'
  // The blueprint canvas — a `graph` row's vertices AND edges drawn from the
  // ONE content object it stores (R1), so the picture is a pure fold of the
  // row and needs no seam, no per-node reads and no host wiring. Craft's
  // studio is where you EDIT a blueprint; this block is where every other
  // surface can SEE it, so a graph stops rendering two different ways.
  | 'blueprint'
  // The Excalidraw canvas (194). Unlike `blueprint`, which is read-only
  // because Craft owns editing a graph, this block IS the editor: a drawing
  // has no studio screen of its own, so the panel is where it is drawn. The
  // component behind it is lazily imported — Excalidraw is ~47 MB unpacked
  // and must never enter the main chunk.
  //
  // NAMED `canvas`, NOT `drawing`, and the difference is load-bearing: a block
  // id that spells a kind name makes `case 'drawing':` in a component
  // indistinguishable from a kind literal, which §15.2 forbids and its scanner
  // cannot tell apart. The block is also the thing a FUTURE second canvas
  // format would reuse, so naming it after one kind was wrong anyway.
  | 'canvas'
  // The story page (283): hero, stats, graph, roots, team, feed and rail, one
  // block because the page IS the body. The live read arrives from the host as
  // `storySurface` (views/storySurface.tsx); without one the block draws the
  // static read of the row. NAMED `storyline`, NOT `story`, for the same
  // §15.2 reason `canvas` is not `drawing`.
  | 'storyline'
  // Artifact viewer: the artifact kind's rendered bundle, in-block. The iframe
  // SHIPS here and autoruns when the detail opens (owner ruling 2026-08-16,
  // superseding the earlier click-gate); the sandbox posture is unchanged —
  // exactly `allow-scripts`, nothing else — and the preview URL is an opaque
  // server-minted capability, origin-agnostic and never parsed or built by the
  // UI. Full posture on `ArtifactPreviewBlock` in GenericBody.
  | 'artifact-preview'
  | 'items'
  | 'lifecycle'
  | 'notice'
  // Surface wave (kind-bodies-2): the governed body's four blocks…
  | 'path-row'
  | 'trust-card'
  | 'live-sessions'
  | 'unlink-footer'
  // …the project page's git and filterable work list (task 01a15a00)…
  | 'git-status'
  | 'work-list'
  // …and the restricted body's five.
  | 'status-banner'
  | 'preview'
  | 'field-rows'
  | 'restrictions'
  | 'pin-provenance'
  // The loop page (design 01a182d4 §6): the status header with its controls
  // (Run now, Pause…, Enable|Disable, Edit, Delete), one section of the
  // definition read back in words (`params.section`: what | schedule |
  // settings), and the runs table over `loops.runs.list`. Registry data, so
  // GenericBody never asks for a kind.
  | 'loop-header'
  | 'loop-definition'
  | 'loop-runs'
  // The bridge page (BRIDGE-ENTITY-DESIGN §4.4): the header (status pill as
  // Pause/Resume, the ⋯ menu) and the Conversation · People · Routing ·
  // Memory · Loops · Health tabs over ONE `bridges.get` read. One block, not
  // six, so the header and the Routing tab can never show two versions.
  | 'bridge-page'
  // The page of a pull request (`agents-board/PullRequestPage`): what stops the merge, its checks one by one, and
  // whose work it is. One block over one read, so its parts can never show two versions.
  | 'pull-request-page'
  // Forms (209, FORMS-DESIGN §10): the questionnaire — Fill / Build /
  // Responses over the forms seam (`src/forms`). Named for what it draws, not
  // for the kind, for the same §15.2 reason `canvas` is.
  | 'questionnaire'
  // The kind's Settings home (`KindConfig.settingsHome`) as a link out of the
  // panel. Reads the registry row, not params, so the list header and the
  // panel can never name two different sections for one kind.
  | 'settings-home'
  // Collection membership over the `contains` edge, both directions: a
  // collection's ITEMS (outgoing) and an entity's COLLECTIONS (incoming).
  // Edge-typed like `memory-set`; which side it is on is registry params.
  | 'membership'
  // Profile wave: the six blocks ProfileBody draws (T0-4 MEMBER lines 400–448,
  // AGENT lines 452–496). `items` above is reused deliberately — one block
  // name, one meaning, two renderers (GenericBody and ProfileBody).
  | 'identity'
  | 'bio'
  | 'stat-tiles'
  | 'field-grid'
  | 'live-work'
  | 'session-rows'
  // The teammate's bot in 3D, what it stands for, and the picker (src/bots).
  | 'bot'
  // The `equips` edge as editable rows + picker (skills/SkillEquipment); the
  // view supplies it, ProfileBody only places it.
  | 'skill-equipment'
  // …plus the org tree: a teammate's place in the entity hierarchy, which
  // db/migrations/002_identity.sql:110 rules IS the org tree (leader = parent).
  | 'org-tree'
  // …plus the memory working set: the memories an entity `remembers` (056,
  // 084, 085). Named for the EDGE it reads and not for a kind, because 085
  // widened `remembers.src_kinds` to the wildcard — the same block row serves
  // a teammate and a task.
  | 'memory-set'
  // …the epistemic standing of an entity: every `badges.staleness` reason it
  // carries, the verification caveat, and the mark verbs (056 §5).
  | 'epistemics'
  // …and the plainest edge block there is: the peers on the other end of a
  // named edge type, each labelled with its KIND. Needed because 085 made
  // `remembers` a mixed-kind list, where the kind is the only distinguisher.
  | 'peer-rows'
  // …and the MANAGED block (task 01a0e24d): a record read through a seam noun,
  // its facts, and the per-item verbs `actions.list` says are live. The spec is
  // `PanelConfig.managed`, because verb slots are a list and block params are
  // scalars.
  | 'managed'
  // …and the CONNECTOR block: an `mcp_server` entity's own page — status,
  // tools, connections, configuration, used-by and recent calls — drawn from
  // the MCP catalog read (mcp/ConnectorEntityBlock), not from the envelope.
  | 'mcp-connector';

export interface ContentBlockRef {
  block: ContentBlockKind;
  /** Section eyebrow above the block. */
  label?: string;
  /** Block parameters — the 'new display need = a new block parameter' seam. */
  params?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * WHERE A MANAGED PANEL READS ITS RECORD: a seam NOUN, never a kind (§15.2).
 * Each read is one the server already masks (the credential's own visibility
 * rule for the key hint and the vendor login); the panel invents no read.
 */
export type ManagedSource = 'spaceCredentials' | 'spaceLinks' | 'servers';

/** One fact row. `key` is a dotted path into the record; `words` maps a raw value to prose. */
export interface ManagedFact {
  key: string;
  label: string;
  words?: Readonly<Record<string, string>>;
  /** Draws the value as a status pill in this tone; a value with no tone stays plain text. */
  tones?: Readonly<Record<string, PillTone>>;
  /**
   * How the value reads: `time` is an instant (relative, absolute on hover),
   * `hint` the last characters of a masked secret (drawn behind dots — the
   * value itself is already masked by the server), `entity` an entity id the
   * panel can open.
   */
  format?: 'time' | 'hint' | 'entity';
}

/**
 * THE MANAGED PANEL'S HEADER: which record facts name it. Every member is a
 * dotted key into the record; a fact the header draws is not repeated in the
 * details list below it.
 */
export interface ManagedHeader {
  /** The name. Falls back to the entity title when the record has none. */
  title: string;
  /** A fact whose value is a credential provider id, drawn as that provider's mark. */
  mark?: string;
  /** Facts drawn as one quiet line under the name, in order. */
  subtitle?: readonly string[];
  /** The fact drawn as the status pill (its `words` and `tones` come from `facts`). */
  status?: string;
}

/**
 * ONE LIFECYCLE STEP. `at` is a dotted key to an instant on the record. A step
 * whose `when` does not hold is not drawn; one whose instant is null is drawn
 * hollow with `pending`, or not at all when `pending` is absent.
 */
export interface ManagedStep {
  label: string;
  at: string;
  when?: { key: string; values: readonly string[] };
  pending?: string;
  tone?: PillTone;
}

/**
 * ONE VERB SLOT. The registry names WHICH operations a panel offers and in what
 * order: presentation data, like `rowActions`. Whether each is live comes only
 * from `actions.list`: listed → live; listed but refused (the trailing `true`)
 * → "only a person can do this"; unlisted → `reason`.
 */
export interface ManagedVerb {
  operation: string;
  label: string;
  /** Why it is off when discovery does not list it. The server's word is final; this is the sentence. */
  reason: string;
  /** Destructive: asks once before it runs. */
  confirm?: string;
  /** Takes one line of text (a new label), prefilled from `input.key` on the record. */
  input?: { key: string; label: string };
  /** Sends the OTHER value of a two-valued fact (a visibility, a boolean). */
  flip?: { key: string; values: readonly [string | boolean, string | boolean]; labels?: readonly [string, string] };
  /** Not run here: the verb's form lives on the kind's Settings home (a secret is never typed into a panel). */
  settingsHome?: true;
}

/** A read the panel shows as a list, only while its operation is listed. */
export interface ManagedRead {
  operation: string;
  label: string;
  /** Dotted path to the row array in the result; absent → the result is the array. */
  rowsAt?: string;
  columns: readonly ManagedFact[];
  empty: string;
}

export interface ManagedPanelSpec {
  source: ManagedSource;
  facts: readonly ManagedFact[];
  /** Whose it is, from an account-id fact. Never names another person. */
  owner?: { key: string; mine: string; other: string; none: string };
  verbs: readonly ManagedVerb[];
  reads?: readonly ManagedRead[];
  /**
   * The inline login terminal (ac_8). Drawn only for a record whose `when.key`
   * is one of `when.values` (a login-shaped credential); live only while
   * `operation` is listed. `providerKey` names the fact the terminal logs into.
   */
  loginTerminal?: {
    operation: string;
    label: string;
    reason: string;
    providerKey: string;
    when: { key: string; values: readonly string[] };
  };
  /** Standing statements about the kind: server truth that no verb can change (e.g. remote forwarding is off). */
  notices?: readonly string[];
  header?: ManagedHeader;
  /** The LIFECYCLE section, in order. */
  timeline?: readonly ManagedStep[];
  /**
   * When the record read finds nothing (a revoked credential is not listed),
   * draw the entity's own envelope instead — `state` plus its title and
   * timestamps, the allow-list the server already returns on every read — under
   * this sentence. Absent ⇒ "not visible to you", as before.
   */
  envelopeNote?: string;
}

export interface PanelConfig {
  archetype: BodyArchetype;
  /** The `managed` block's spec (verb slots, facts, reads). */
  managed?: ManagedPanelSpec;
  /** generic archetype: ordered blocks (§2.4). */
  blocks?: readonly ContentBlockRef[];
  primaries?: readonly ActionRef[];
  statusPill?: StatusPillSpec;
  /**
   * L6 wording for capabilities the SERVER turns off. Server truth
   * (`EntityDetail.capabilities`) decides ON/OFF; this only supplies the
   * honest sentence.
   */
  capabilityReasons?: Partial<Record<keyof EntityCapabilities, string>>;
  /**
   * Git UI wave: the subtree body mounts the git section (tracked PRs,
   * commit provenance, completion-gate honesty) when the REGISTRY says so —
   * archetype law, never `kind === 'task'` in a component (§15.2).
   */
  gitSection?: boolean;
  /**
   * WATCH LIVE — the panel offers `◉ Watch live` when the entity's description
   * carries a `live: <command>` line (`panels/detail/LiveScreenButton.tsx`).
   */
  liveScreen?: boolean;
  /**
   * THE PAGE LAYOUT of the embedded body (task 01a1163a, scope settled with
   * the owner in form 01a1164f): `'two-column'` puts the writing in a
   * wide main column and every property in a sticky rail beside it.
   *
   * What it changes, all derived from this one field so no component asks the
   * kind (§15.2):
   *   · the control strip moves from the band above the body into the rail,
   *     drawn as labelled rows rather than chips;
   *   · the composed metadata grid joins the rail too, so a fact is drawn once;
   *   · the title in the host's title bar is a live field at rest, not a
   *     double-click rename;
   *   · criteria are written one gesture at a time (tick, add, edit, reorder,
   *     remove), never staged behind a Save pill.
   *
   * Absent ⇒ the stacked body every other kind keeps. Narrow panels stack the
   * rail above the main column (CSS), so this is a desktop decision only.
   */
  layout?: 'two-column';
  /**
   * EDGES THE RAIL DRAWS AS PROPERTIES, with add and remove in place — the
   * task page's "Depends on" and "Blocks" (mockup r6). Same row shape as
   * `attachPalette`: the one kind the picker searches, the edge a pick
   * writes, and which end the open entity is, so one edge type read from
   * both ends gives two rows. Read only by a `layout: 'two-column'` page;
   * there the rows own their edges, so LINKED does not draw them again.
   * Elsewhere they stay in LINKED, as before.
   */
  railRelations?: readonly AttachPaletteRow[];
  /**
   * THE BODY OWNS ITS OWN BOTTOM EDGE, and this says which way.
   *
   * EITHER value means the panel mounts no AttachmentStrip, no attention
   * section and no PanelFooter beneath the body. Terminal panels already skip
   * all three through the archetype arm; this flag states the same reason
   * structurally for kinds that share the shape without sharing the archetype.
   *
   *   · 'chat'  — the body is a conversation that ENDS at its composer. The
   *     composer's ＋ already owns attach, so a strip below it is duplication.
   *   · 'frame' — the body is a VIEWPORT onto something else, and the panel
   *     exists to show it (owner ruling 2026-08-20, the artifact screen). Its
   *     controls ride the panel bar instead of a row of their own, and it takes
   *     every pixel between that bar and the panel edge.
   *   · 'canvas' — the body IS the whole panel, from the top edge down (task
   *     01a101c5, the story view). No title row, no tab row: the panel's verbs
   *     float over the body's top-right corner, the body is the only tab, and
   *     the kind's messages ride the body as a section of their own.
   *
   * Absent ⇒ the ordinary stacked body, which keeps all three. The gates read
   * PRESENCE rather than each value, so a third composition cannot arrive and
   * silently inherit a footer nobody chose for it.
   */
  composition?: 'chat' | 'frame' | 'canvas';
  /**
   * `false` ⇒ a Workspace tab draws no title bar over this body (task
   * 01a12506, the drawing). The body starts directly under the tab strip and
   * the tab's own label names it; renaming stays on the strip's Edit. Absent ⇒
   * the 36px title bar every other tab has.
   */
  titleBar?: false;
  /**
   * The kind's conversation surface, when it is not the archetype's default.
   *
   * DATA rather than a fork in the composer, for the reason `launchMode` is
   * data on an `ActionDef`: without it `defaultConversationSurfaceKind` would
   * have to read `detail.kind === 'chat'`, and a kind literal outside
   * `domain/` is a build failure (§15.2). It also means a host can keep
   * asking for a surface EXPLICITLY — the parameter still wins — so this
   * changes what a kind gets by default and nothing else.
   */
  conversation?: PanelConversationSurface;
  /**
   * The kind's chat surface reads THREAD ROOTS and opens a reply branch in a
   * side pane (the Slack-thread model). REGISTRY DATA, not a kind literal: the
   * hosts that mount a chat surface pass this through, and the surface itself
   * never asks what kind its anchor is. Absent ⇒ the flat conversation the
   * session surface draws, replies inline where they landed.
   */
  threads?: boolean;
  /**
   * THE ATTACH PALETTE (task 01a0cfb0): the chip row under the description,
   * one chip per row, in this order after the leading ＋ Attach. Each row
   * names the kind its picker searches and the graph link it writes, so
   * `files/AttachPalette.tsx` holds no kind literal and no edge-type literal
   * (§15.2).
   * Absent ⇒ no palette, and the strip keeps its lone ＋ tile.
   */
  attachPalette?: readonly AttachPaletteRow[];
  z4?: { immersive?: boolean };
  /**
   * THE FULL VIEW IS BUILT FOR THIS KIND (PR 1004, coordinator ruling
   * 2026-10-02). The parked Z4 mechanism — ⤢ promote, the `e/{id}` route,
   * `EntityFullView` — is mounted ONLY for kinds that set this; every other
   * kind keeps the "full view isn't built yet" card and the refused promote.
   * A kind that opts in also gets a stage that FOLLOWS the app theme, which
   * narrows §12's always-dark Z4 stage to the kinds that did not.
   */
  fullView?: boolean;
}

/** One chip of the attach palette (see `PanelConfig.attachPalette`). */
export interface AttachPaletteRow {
  /** The one kind this chip's picker searches, and the only kind it links. */
  kind: string;
  /** The chip's word, plural ("Docs"). */
  label: string;
  /** The edge the pick writes. Must accept `kind` in the DB edge registry. */
  edgeType: string;
  /**
   * Which end the ANCHOR is. `outgoing`: anchor → picked, as with `remembers`,
   * `equips` and `relates_to`. `incoming`: picked → anchor, as with
   * `attached_to`, whose source is the attachment.
   */
  direction: 'outgoing' | 'incoming';
  /**
   * The picker also offers "＋ New …":
   *   · 'composer' opens the host's existing create dialog for the kind (the
   *     memory composer, which writes its own link);
   *   · 'attached' creates the entity with `attachTo` on this row's edge in
   *     the same command, then opens it.
   * Absent ⇒ pick-only.
   */
  create?: 'composer' | 'attached';
  /**
   * Set when two linked peers of this kind with the same title COLLIDE
   * downstream. Skills do: a spawn loads only the first of two same-name task
   * skills and declares the other skipped. The picker marks a candidate whose
   * normalized title matches one already linked through this row, with this
   * sentence, so the collision shows at attach time, not only at Run.
   */
  titleCollision?: string;
}

// ---------------------------------------------------------------------------
// The registry row (§2.1)
// ---------------------------------------------------------------------------

/** WLT §2.1 route strategies. */
export type RouteStrategy = 'collection' | 'special' | 'anchored';

/** The single custom-kind fallback row. */
export const CUSTOM_KIND_FALLBACK = 'c:*' as const;
export type CustomKindFallback = typeof CUSTOM_KIND_FALLBACK;

/**
 * ONE FIELD IN THE `edit` DIALOG.
 *
 * The two targets are NOT interchangeable and the split is the contract's, not
 * a style choice: `PatchEntityInput` carries `title` as its own member and
 * everything else inside `content`, which the server then routes to the kind's
 * update RPC (`update_channel(p_name, p_topic)`, entities-commands-tracking.ts
 * :1114). A field that named `content.title` would be silently dropped.
 *
 * `required` is about the SERVER'S constraint, not about taste. A channel's
 * name is its `channels.name` column — `not null`, check-constrained, unique
 * per space — so an empty one is a refusal, and the dialog says so before
 * spending a round trip. `topic` is `not null default ''`, which is exactly
 * what makes it OPTIONAL here: omitting it is a real, storable value.
 */
export interface EditFieldSpec {
  /** `'title'` patches `PatchEntityInput.title`; `'content'` patches `content[source]`. */
  target: 'title' | 'content';
  /** The member name inside `content`. Required when `target` is `'content'`. */
  source?: string;
  /**
   * WHERE THE CURRENT VALUE IS READ FROM, when that is not where it is WRITTEN.
   *
   * Defaults to `'content'`, because for almost every field the two are the
   * same place: a channel's topic is patched as `content.topic` and read back
   * from `EntityDetail.content.topic`.
   *
   * `dueDate` is the exception, and it is the server's asymmetry rather than
   * one invented here. `contentOf` builds a task's content from description,
   * acceptanceCriteria and pointsEstimate ONLY (`entity-read.ts:1502-1508`),
   * while `stateOf` is what projects `due_date` (`:1112`) — so the field is
   * patched through `content.dueDate` and readable only from `state.dueDate`.
   *
   * THIS IS NOT COSMETIC. Seeding the dialog from `content` for a field that
   * lives in `state` yields a BLANK box on a task that has a due date, and an
   * emptied date field is an explicit `null` — so merely opening the dialog and
   * pressing Save would silently clear it. Naming the read side is what makes
   * that unrepresentable rather than a comment someone has to remember.
   */
  readFrom?: 'content' | 'state';
  label: string;
  /** Empty is refused in the dialog rather than at the server. */
  required?: boolean;
  /** Coerce every keystroke through `titleNormalizerFor`'s grammar. */
  grammar?: 'slug';
  placeholder?: string;
  /** Draw a textarea rather than an input. */
  multiline?: boolean;
  /**
   * The wire value represented by the draft string.
   *
   * `nullable-text` turns an empty draft into an explicit `null` (the loop
   * door's clear flag); `json-object` parses before Save and refuses arrays or
   * invalid JSON visibly. (There is no `schedule` type: a loop is edited by its
   * own form, and only the server computes a next run.)
   *
   * `date` IS A CALENDAR DAY, NOT A TIMESTAMP, and that is the server's shape
   * rather than a simplification made here: `tasks.due_date` is a `date`
   * column, `entity-read.ts` projects it through `dateOnly()`, and
   * `handlers/collections.ts` sorts it as `::date`. A control offering a time
   * would invent precision the column cannot hold. Like `nullable-text` an
   * empty draft is an explicit `null` — which is the ONLY way to clear one,
   * since `update_task_content` COALESCEs an absent `dueDate` to the stored
   * value (`handlers/entities.ts:682-685`).
   */
  valueType?: 'text' | 'nullable-text' | 'json-object' | 'date';
}

/** A kind's Settings home: the section that manages it, and the link's words. */
export interface SettingsHome {
  section: 'space-credentials' | 'space-links' | 'connectors' | 'bridges';
  label: string;
}

export interface KindConfig {
  /** This kind supports direct MCP catalog equipment editing. Server permissions still decide access. */
  mcpEquipment?: boolean;
  /** A core kind, the `c:*` fallback row, or a registered custom kind (`registerCustomKinds`). */
  kind: CoreEntityKind | CustomKindFallback | CustomEntityKind;
  label: string;
  labelPlural: string;
  /**
   * The TEXT fallback mark. Still required — it is what a plain-string surface
   * (a `title=` tooltip, a palette row, a console dump) can show — but it is
   * no longer what the UI DRAWS. `iconArt` is.
   */
  icon: IconRef;
  /**
   * The DRAWN mark: SVG path data on a 16×16 grid (`domain/kind-art.ts`),
   * rendered by `KindIcon`.
   *
   * This is a data field for the reason the module header gives — per-kind
   * divergence lives in registry DATA (L2), and an icon is the purest case of
   * it. It is REQUIRED rather than optional so that adding a kind cannot
   * silently ship the ◇ fallback: totality is asserted in `registry.test.ts`,
   * along with uniqueness, which is the actual defect this field was added to
   * end — thirteen of the twenty text glyphs were the same small lozenge.
   */
  iconArt: KindArt;
  /**
   * The grammar the SERVER enforces on this kind's title, when it is narrower
   * than free text. Absent means free text.
   *
   * `'slug'` is `channels.name`'s check constraint (001_core_graph.sql:503,
   * and 053:61 for voice_channels): `^[a-z0-9][a-z0-9_-]{0,79}$`. For these
   * kinds the name IS the title — `internal.create_envelope` stores no title
   * column, so the read side derives one from `channels.name`. The RPC only
   * `lower(btrim())`s it, which fixes CASE and not SPACES, so "Untitled
   * channel" was refused by Postgres with an opaque `invariant_violation` at
   * both create and rename. Stating the grammar as registry data lets the
   * editor show the real name while it is being typed instead.
   */
  titleGrammar?: 'slug';
  /**
   * The fields the `edit` verb's dialog offers, in the order it draws them.
   *
   * REGISTRY DATA, and it has to be. The dialog is ONE component serving every
   * kind — `src/authoring/` is scanned by `no-kind-literals.test.ts`, which
   * fails the build on the string `'channel'` appearing anywhere in that lane,
   * so a hand-written per-kind form cannot live where the save flow lives. The
   * kind declares its shape here and the component renders whatever it is
   * handed, exactly as `list` and `panel` already work.
   *
   * ABSENT MEANS NO DIALOG, not an empty one: `edit` is filtered out of the
   * action bar for a kind that declares nothing, so no kind grows a verb that
   * opens onto nothing.
   */
  editFields?: readonly EditFieldSpec[];
  /**
   * Where a human MANAGES this kind, when that is a Settings section rather
   * than the entity itself. Home lists every kind (owner ruling 2026-09-27),
   * including ones whose doors are human-only and live in Settings — a
   * credential is added and rotated in Space credentials, a link is signed in
   * and removed in Space links. The Home list header and the `settings-home`
   * panel block both link here, so the list is never a door-less dead end.
   */
  settingsHome?: SettingsHome;
  /**
   * A kind whose required create payload cannot be produced by the immediate
   * placeholder flow. Presence selects the staged, scheduler-aware form while
   * `list.quickCreate` continues to decide whether the header has a create
   * affordance at all.
   */
  createForm?: 'scheduled-work' | 'file-upload' | 'skill-file' | 'tool-definition';
  /**
   * NEW CREATES THE RECORD AT ONCE, NOT A FORM (Kalai, 2026-10-07: instant
   * create for every kind whose only required field is its title). The draft
   * tab creates it under its placeholder title and becomes its tab:
   *
   * - `'editor'` lands in the body's editor with the caret in the title (a doc);
   * - `'title'` lands on its page with the title selected, so typing names it.
   *
   * Left untitled and untouched, it is deleted once no tab holds it
   * (`useAbandonedSweep`). Absent ⇒ New opens this kind's create form.
   */
  createInstant?: 'editor' | 'title';
  /**
   * The create control ALSO offers "with header…" beside the immediate ＋: the
   * optional "When should an agent open this?" / "What does it hold?" fields,
   * sent as `header` on the same `entities.create` (I9a). The immediate flow
   * is untouched. Only a kind that can carry an authored header may set it
   * (`headerAuthorable`, asserted by the registry test).
   */
  createHeader?: boolean;
  /** WLT §2.1; null for channel (special — reserved word) AND message (anchored). */
  slug: string | null;
  strategy: RouteStrategy;
  /** strategy='special' (channel). */
  routeBuilder?: (spaceId: SpaceId, id: EntityId) => Hash;
  defaultMode: CollectionMode;
  /**
   * Hidden BY CONFIG, never hard-coded away. `'graph'` is never a member:
   * R7 requires it visible-and-disabled in the switcher, which is a different
   * state from hidden (asserted by §15.1).
   */
  hiddenModes: readonly CollectionMode[];
  chip: ChipSpec;
  card: CardSpec;
  list: ListConfig;
  panel: PanelConfig;
  palette?: { createLabel?: string; primaryAction?: ActionRef };
  /**
   * Can a session be launched ON this kind — the Run button.
   *
   * DERIVED, NOT DECLARED. A kind config does not set this; `applyLaunch` in
   * the registry writes it from the `NOT_LAUNCHABLE` denylist, which is the one
   * authority, and derives `list.rowActions`, `panel.primaries` and
   * `palette.primaryAction` from the same answer so the three cannot disagree.
   *
   * It was declared per-row when `task` was the only launchable kind, and the
   * cost of that showed up as absence: launching is open to every kind the
   * server will derive a task for (migration 064; `work_session` too since 200), but
   * eleven kinds simply never set the flag and so never grew a Run button.
   * Making the permissive case the default turns a forgotten flag from a
   * silently missing feature into a deliberate opt-out.
   *
   * The subject need not be a task. The server derives a task to anchor the
   * session on and the launched entity is what the agent is pointed at.
   */
  launchable?: boolean;
}

/** Every custom kind resolves to the fallback row; `c:{name}` → `c-{name}`. */
export function customKindSlug(kind: CustomEntityKind): string {
  return `c-${kind.slice(2)}`;
}
