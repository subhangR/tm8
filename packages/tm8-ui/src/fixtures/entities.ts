import type {
  ActorSummary,
  ContainerShareMode,
  ContainerStatus,
  EntityCapabilities,
  EntityCounters,
  EntityDetail,
  EntitySummary,
  Hierarchy,
  Connections,
  Page,
  StatusCategory,
} from '@tm8/contract';
import { LABEL_DEFAULT_COLOUR } from '@tm8/contract';
import { ada, noor, forge, scout } from './actors';
import { FORM_FIXTURE_FORMS, FORM_FIXTURE_IDS } from '../forms/fixtures';
import { STORY_FIXTURE } from '../story/fixture';

/**
 * Contract-shaped fixture dataset (A0). Shaped by EntitySummary/EntityDetail
 * from @tm8/contract — THE LAW — and zod-validated in fixtures.test.ts.
 *
 * Coverage requirements (fe-coordinator brief):
 * - all 15 core kinds + one custom (`c:*`) kind for the generic archetype;
 * - worst-case content: UUID-length titles, long excerpts, large counters;
 * - every honesty state:
 *     · stale session — status 'running' on the record but activity long
 *       past; whether a live PTY backs it is UNKNOWN until the liveness
 *       read lands (charter R3), and the UI must say so, not guess;
 *     · NEEDS YOU — in_review + a pull held by the viewer's actor;
 *     · delivery facets — PullState contentStale / discussionMoved in every
 *       combination;
 *     · tombstone — deletedAt set.
 */

export const FIXTURE_SPACE_ID = 'sp-atelier';

/** Stable "now" for fixtures — keep deterministic, never Date.now(). */
export const FIXTURE_NOW = '2026-07-28T12:00:00.000Z';

const T = {
  older: '2026-07-20T09:00:00.000Z',
  old: '2026-07-27T18:30:00.000Z',
  morning: '2026-07-28T09:15:00.000Z',
  staleEdge: '2026-07-28T11:05:00.000Z',
  recent: '2026-07-28T11:58:20.000Z',
};

function counters(over: Partial<EntityCounters> = {}): EntityCounters {
  return { likes: 0, dislikes: 0, stars: 0, points: 0, messages: 0, viewerReaction: null, ...over };
}

const CAPS_FULL: EntityCapabilities = {
  canEdit: true, canDelete: true, canAddChild: true, canLink: true,
  canPull: true, canReact: true, canGrantPoints: true, canComplete: true,
};

const CAPS_READONLY: EntityCapabilities = {
  canEdit: false, canDelete: false, canAddChild: false, canLink: false,
  canPull: false, canReact: true, canGrantPoints: false, canComplete: false,
};

function page<Item>(items: Item[], total = items.length): Page<Item> {
  return { items, nextCursor: null, total };
}

const NO_CONNECTIONS: Connections = { outgoing: [], incoming: [], unresolvedHardDependencyCount: 0 };

function hierarchy(parent: EntitySummary | null = null, children: EntitySummary[] = [], path: EntitySummary[] = []): Hierarchy {
  return { parent, children: page(children), path };
}

type SummaryOver = Partial<Omit<EntitySummary, 'state' | 'kind'>> & Pick<EntitySummary, 'id' | 'kind' | 'title' | 'state'>;

/**
 * `EntitySummary.category` DERIVED FROM THE ROW'S STATUS — the fixture's
 * mirror of what the database does for real.
 *
 * `entities.status_category` is maintained by a trigger off the entity's
 * workflow state (migration 149), so on a live node EVERY row carries one and
 * no client ever computes it. A fixture that omitted the key was therefore
 * modelling a node that predates phase 1, and every surface keyed on the
 * category — the four tabs, the completed strikethrough, the subtree mark —
 * read `undefined` and rendered "no status" for a task that plainly had one.
 * That is a fixture lying about the server, which is the one thing a fixture
 * may not do.
 *
 * The mapping is the RULED one (`internal.work_status_category`, and its two
 * judgement calls: `pulled → to_do`, `blocked → in_progress`) plus the session
 * lifecycle's, where `failed` is `done` — a run that ended, badly, is not a run
 * somebody cancelled.
 *
 * A ROW WITH NO STATUS WORD FALLS BACK TO ITS KIND'S SEED, AND THAT REVERSES
 * WHAT THIS COMMENT USED TO SAY. It used to read: "absence means this entity
 * has no position in a workflow, and inventing `to_do` for it would file it
 * under a tab nobody put it in." That was true of a phase-1 node, where only
 * task and work_session had statuses at all.
 *
 * PHASE 5 (migration 152) ended it. Birth widened from `kind = 'task'` to
 * EVERY kind, the backfill gave every pre-existing row of every kind a status
 * — soft-deleted rows included, because "a restored entity with a NULL status
 * would be the one row in the graph the four tabs cannot show" (152 §5) — and
 * the file ends by REFUSING TO APPLY if any row is left behind:
 *
 *     raise exception '152: % entities have a status but no category'
 *
 * So absent-category is not a state a live node can be in; it is a state the
 * database now guarantees against, and `migrations apply clean` re-proves that
 * on every CI run. Inventing `to_do` is precisely what the SERVER does.
 *
 * Omitting the key was therefore this fixture doing the one thing the
 * paragraph above says a fixture may not do — lying about the server — for the
 * seventeen kinds that carry no status word. It rendered them into a four-tab
 * partition where an absent axis matches no present clause, so they appeared
 * under NO tab and the channel list came up empty (gate.test.tsx).
 *
 * The fallback mirrors 152's seeding table exactly: the facts-about-the-past
 * kinds seed `done` (`internal.kind_seeds_done`, 152:215-218), `pull_request`
 * seeds from the forge state it already carries, everything else seeds `to_do`.
 */
const FIXTURE_STATUS_CATEGORY: Readonly<Record<string, StatusCategory>> = {
  // task
  open: 'to_do',
  pulled: 'to_do',
  working: 'in_progress',
  in_review: 'in_progress',
  blocked: 'in_progress',
  done: 'done',
  cancelled: 'cancelled',
  // work_session. `spawning -> to_do` mirrors migration 155's
  // `internal.session_status_category`, and it is not a taste call there
  // either: `execution_resume` returns an exited session to `spawning`, which
  // under `in_progress` would be the `done -> in_progress` move 149 refuses
  // outright. This entry said `in_progress` after 155 landed — the fixture
  // lying about the server in exactly the way this file's header forbids.
  spawning: 'to_do',
  running: 'in_progress',
  idle: 'in_progress',
  exited: 'done',
  failed: 'done',
  /*
   * container (migration 177, Design §11.1) — MIRRORING THE SESSION MAPPING
   * ABOVE, transition for transition, because the two lifecycles have the same
   * shape: asked-for, alive, over.
   *
   *   requested / provisioning  → to_do        (the session's `spawning`)
   *   running / paused / stopping / destroying → in_progress
   *   stopped / destroyed       → done         (the session's `exited`)
   *   failed                    → done         (already mapped, shared word)
   *
   * `stopped` lands under DONE for `exited`'s reason and not because the row
   * is finished forever: both can come back (`containers.start`,
   * `execution.resume`), and both have no live runtime until they do.
   *
   * `destroying` is IN PROGRESS rather than done — it is a transition with a
   * provider call still running, and filing it under Done would show a machine
   * as gone while it is still being torn down.
   *
   * THIS IS THE SHIPPED SERVER MAPPING, verbatim — no longer the UI's reading.
   *
   * It began as a guess and is worth recording as one, because the checking is
   * what made it true. Asked of lane A, it walked a container through all nine
   * statuses on a live chain and found `status_category` STUCK at `to_do`
   * through `destroyed` — and `status_id` pinned at the generic "To Do" state
   * with it. Both halves stuck, which is the `work_session` empty-tab defect
   * (477 sessions, To Do 0 / In Progress 6 / Done 471) arriving a second time.
   *
   * The mapping below was then ruled and implemented, including both of the
   * judgement calls: `stopped` → `done` for `exited`'s reason (both can come
   * back, neither has a live runtime until they do), and `destroying` →
   * `in_progress` because a provider call is still in flight.
   *
   * ONE THING CHANGED ON THE WAY IN, and it is why containers carry no
   * workflow state: `category_transition_allowed('done','in_progress')` is
   * FALSE, so with `stopped = done` the legal `stopped → running` transition
   * would raise inside `set_container_status` and abort the door. Lane A
   * brute-forced all 4^9 mappings — every consistent one required
   * `stopped = in_progress`. The resolution keeps this mapping and writes
   * `entities.status_category` DIRECTLY, clearing `status_id`:
   * `validate_status_transition` is `before update of status_id`, so writing
   * the category alone never fires it.
   *
   * So a container's `status_id` is NULL BY DESIGN. Its lifecycle is
   * node-owned (single writer `set_container_status`) and the category is a
   * projection for the tabs, not an authority.
   */
  requested: 'to_do',
  provisioning: 'to_do',
  paused: 'in_progress',
  stopping: 'in_progress',
  stopped: 'done',
  destroying: 'in_progress',
  destroyed: 'done',
};

/**
 * Kinds whose rows are FACTS ABOUT THE PAST: existence IS completion, so 152
 * births and backfills them into `done` rather than `to_do`. Mirrors
 * `internal.kind_seeds_done` (152:215-218) member for member.
 */
const FIXTURE_KIND_SEEDS_DONE: ReadonlySet<string> = new Set([
  'commit',
  'message',
  'file',
  'memory',
  'artifact',
]);

/** 152's `pull_request` arm: the category agrees with the forge state the row
 * already carries rather than contradicting it on day one. */
const FIXTURE_PR_STATE_CATEGORY: Readonly<Record<string, StatusCategory>> = {
  merged: 'done',
  closed: 'cancelled',
};

function categoryOf(over: SummaryOver): { category: StatusCategory } {
  if (over.category !== undefined) return { category: over.category };
  const state = over.state as unknown as Record<string, unknown>;
  const status = state.status;
  if (typeof status === 'string') {
    const category = FIXTURE_STATUS_CATEGORY[status];
    if (category !== undefined) return { category };
  }
  if (over.kind === 'pull_request' && typeof state.state === 'string') {
    return { category: FIXTURE_PR_STATE_CATEGORY[state.state] ?? 'to_do' };
  }
  return { category: FIXTURE_KIND_SEEDS_DONE.has(over.kind) ? 'done' : 'to_do' };
}

function summary(over: SummaryOver): EntitySummary {
  return {
    spaceId: FIXTURE_SPACE_ID,
    parentId: null,
    position: 0,
    visibility: 'space',
    version: 1,
    activityAt: T.morning,
    createdAt: T.older,
    updatedAt: T.morning,
    deletedAt: null,
    createdBy: ada,
    counters: counters(),
    badges: {},
    ...categoryOf(over),
    ...over,
  };
}

// ---------------------------------------------------------------------------
// channel — the container most summaries hang off
// ---------------------------------------------------------------------------

export const channelDesign = summary({
  id: 'ch-design',
  kind: 'channel',
  title: 'design',
  excerpt: 'Where the tm8-ui build coordinates.',
  // A HUMAN AND AN AGENT, deliberately. `has_member` (migration 080) admits
  // both, and a roster fixture with only people would let a members row that
  // silently drops agents look correct here.
  state: {
    kind: 'channel', topic: 'tm8-ui build', members: [ada, forge],
    unreadCount: 12, workingAgentCount: 2,
  },
  counters: counters({ messages: 148 }),
});

// ---------------------------------------------------------------------------
// voice_channel — the rail's dynamic Voice group needs something to show
// ---------------------------------------------------------------------------

/**
 * TWO rooms on purpose, covering both halves of the `live` treatment: the rail
 * renders the green "● n" only when `participantCount > 0`, and a fixture set
 * with occupied rooms only would make the empty case unobservable.
 */
export const voiceStandup = summary({
  id: 'vc-standup',
  kind: 'voice_channel',
  title: 'standup',
  state: { kind: 'voice_channel', participantCount: 3 },
});

export const voiceLounge = summary({
  id: 'vc-lounge',
  kind: 'voice_channel',
  title: 'lounge',
  state: { kind: 'voice_channel', participantCount: 0 },
});

// ---------------------------------------------------------------------------
// tasks — worst case, NEEDS YOU, live work, blocked, tombstone
// ---------------------------------------------------------------------------

/**
 * Worst-case row: UUID-length title (36 chars, no spaces — must ellipsize,
 * never wrap panels apart), long excerpt, big counters, and the full
 * delivery-facet spread: three pulls covering contentStale-only,
 * discussionMoved-only, and both. Viewer = ada, whose pull has both facets
 * AND status in_review → this row is the NEEDS YOU fixture.
 */
export const taskUuidTitle = summary({
  id: 'task-4f8c2a9e',
  kind: 'task',
  title: '4f8c2a9e-77b1-4e3d-9c2f-a1b0d3e5f6a7',
  excerpt:
    'Imported by an agent from a crash report; the title is the raw incident UUID. ' +
    'Long excerpt on purpose: list rows and Z2 cards must clamp this to their line ' +
    'budget without pushing siblings around, in both themes, at every panel width ' +
    'down to the 320px floor.',
  parentId: channelDesign.id,
  position: 1,
  version: 7,
  activityAt: T.recent,
  updatedAt: T.recent,
  createdBy: forge,
  counters: counters({ likes: 41, dislikes: 3, stars: 12, points: 120, messages: 87, viewerReaction: 'star' }),
  state: {
    kind: 'task',
    status: 'in_review',
    priority: 'urgent',
    axes: { area: 'ui', wave: 'w5' },
    dueDate: '2026-07-30',
    assignees: [ada, forge],
    /*
     * THE SUMMARY OF THE DETAIL'S OWN CRITERIA, and it has to be: this row's
     * `fixtureDetails` entry carries four criteria of which two are done. It
     * said 6/4 while the detail said 2/4, which nothing could see until the
     * ACCEPTANCE region was drawn — and then the list tile read "4/6 criteria"
     * beside a panel reading "ACCEPTANCE · 2/4" ON ONE SCREEN. One screen,
     * one story: change the criteria below and change this with them.
     */
    acceptance: { total: 4, completed: 2 },
    // 082's opt-in gate, ON for this task: with PR #212 open, `complete`
    // would refuse — the detail's git section states that before the click.
    completionGate: 'pr_merged',
  },
  badges: {
    pulls: [
      // both facets — the viewer's own pull; with in_review this is NEEDS YOU
      { actor: ada, localId: 'wt-ada-1', pinnedVersion: 5, contentStale: true, discussionMoved: true, status: 'in_review', pulledAt: T.old },
      // contentStale only
      { actor: forge, localId: null, pinnedVersion: 6, contentStale: true, discussionMoved: false, status: 'working', pulledAt: T.morning },
      // discussionMoved only
      { actor: scout, localId: null, pinnedVersion: 7, contentStale: false, discussionMoved: true, status: null, pulledAt: T.staleEdge },
    ],
  },
});

export const taskGuideLines = summary({
  id: 'task-guide-lines',
  kind: 'task',
  title: 'Session tree guide lines',
  excerpt: 'Depth × 14px x-offsets, hairline in line-2, solid vs pulsing dots per streaming state.',
  parentId: channelDesign.id,
  position: 2,
  version: 3,
  activityAt: T.recent,
  createdBy: noor,
  counters: counters({ messages: 9, points: 12 }),
  state: {
    kind: 'task',
    status: 'working',
    priority: 'medium',
    axes: { area: 'ui' },
    dueDate: null,
    assignees: [forge],
    acceptance: { total: 3, completed: 1 },
  },
  // workingActors is filled after sessionLive exists (LiveWork references a task summary).
});

/**
 * THE QUEUE — a task nobody has started.
 *
 * Added by phase 7, and it closes a gap that had been invisible: NOT ONE task
 * fixture carried a `to_do` status (the set was in_review, working, blocked,
 * cancelled). While `Open` was one tab spanning to_do AND in_progress that
 * never showed, because the three in-flight rows filled it. The four ruled
 * tabs split that tab in half, and the half with nothing in it is the one the
 * panel OPENS ON — so every fixture-driven tasks list rendered "No tasks here
 * yet" over three tasks that exist.
 *
 * A fixture set that cannot represent unstarted work cannot exercise the
 * default view of the most-used list in the product.
 */
export const taskQueued = summary({
  id: 'task-queued',
  kind: 'task',
  title: 'Name the empty states',
  excerpt: 'Every list needs a sentence for the case where the answer is nothing.',
  parentId: channelDesign.id,
  position: 1,
  state: {
    kind: 'task',
    status: 'open',
    priority: 'low',
    axes: { area: 'ui' },
    dueDate: null,
    assignees: [],
    acceptance: { total: 0, completed: 0 },
  },
});

export const taskBlocked = summary({
  id: 'task-blocked',
  kind: 'task',
  title: 'Wire palette to real command registry',
  parentId: channelDesign.id,
  position: 3,
  state: {
    kind: 'task',
    status: 'blocked',
    priority: 'high',
    axes: {},
    assignees: [],
    acceptance: { total: 0, completed: 0 },
  },
  badges: { blocked: { unresolvedHardDependencyCount: 1, waitingOn: [taskGuideLines] } },
});

/** Tombstone: deletedAt set. Honest UI keeps the corpse addressable. */
export const taskTombstone = summary({
  id: 'task-tombstone',
  kind: 'task',
  title: 'Spike: CRDT for doc bodies',
  parentId: channelDesign.id,
  position: 4,
  deletedAt: T.old,
  activityAt: T.old,
  updatedAt: T.old,
  state: {
    kind: 'task',
    status: 'cancelled',
    priority: 'low',
    axes: {},
    assignees: [],
    acceptance: { total: 2, completed: 0 },
  },
});

// ---------------------------------------------------------------------------
// work sessions — live, STALE (running-but-unproven), exited, failed
// ---------------------------------------------------------------------------

export const sessionLive = summary({
  /* UUIDv7-shaped, unlike its slug-id neighbours, and that is load-bearing:
     the chat surface's payload walk only recognises real graph ids (UUIDv7 —
     payload-walk.ts), so THIS session is the one a chat fixture thread can
     spawn and a host-level test can follow from ledger row to terminal. */
  id: '019f0000-0000-7000-8000-000000000031',
  kind: 'work_session',
  title: 'forge · sadhan UI kit',
  parentId: taskGuideLines.id,
  activityAt: T.recent,
  updatedAt: T.recent,
  createdBy: forge,
  state: {
    kind: 'work_session',
    status: 'running',
    agentTool: 'claude-code',
    model: 'claude-fable-5',
    shareMode: 'space',
    startedAt: T.morning,
    exitedAt: null,
    /* The persona behind the run. Its neighbours below deliberately carry
       none, on the same reasoning as `sessionKind`: absence is a shape the
       server really produces, and a roster where every session is attributed
       would let a renderer that assumes one pass the whole suite. */
    teammate: forge,
  },
});

/**
 * THE stale-session honesty fixture: the record says 'running' but nothing
 * has been heard since 11:05. Until the liveness read exists (charter R3)
 * the UI must render "running per record · unverified", never a live dot.
 */
export const sessionStale = summary({
  id: 'ws-scout-stale',
  kind: 'work_session',
  title: 'scout · fixture sweep',
  parentId: taskUuidTitle.id,
  activityAt: T.staleEdge,
  updatedAt: T.staleEdge,
  createdBy: scout,
  state: {
    kind: 'work_session',
    status: 'running',
    agentTool: 'claude-code',
    model: 'claude-sonnet-5',
    shareMode: 'space',
    startedAt: T.morning,
    exitedAt: null,
  },
});

export const sessionExited = summary({
  id: 'ws-forge-exited',
  kind: 'work_session',
  title: 'forge · tokens transplant',
  parentId: taskGuideLines.id,
  activityAt: T.old,
  updatedAt: T.old,
  createdBy: forge,
  state: {
    kind: 'work_session',
    status: 'exited',
    agentTool: 'claude-code',
    model: 'claude-fable-5',
    shareMode: 'none',
    startedAt: T.older,
    exitedAt: T.old,
  },
});

/**
 * A CREDENTIAL LOGIN TERMINAL — the session that must never appear in a
 * session list (082, architect Ruling 16).
 *
 * It is in `fixtureSummaries` ON PURPOSE, and that placement is the test. Every
 * surface that lists work sessions draws from this roster, so if any of them
 * stops filtering, this row appears and that surface's own count assertion goes
 * red — including surfaces written by lanes that never heard of credentials.
 * A fixture kept out of the roster would have proven only that a helper works.
 *
 * Its neighbours above deliberately carry NO `sessionKind` at all: they are the
 * pre-082 shape, and their continued visibility is what proves absence means
 * `agent` rather than "not an agent".
 */
export const sessionCredentialLogin = summary({
  id: 'ws-credential-login',
  kind: 'work_session',
  title: 'anthropic · login',
  activityAt: T.recent,
  updatedAt: T.recent,
  // `ada` the ACTOR, not `memberAda` the entity — the latter is declared far
  // below and reaching it from here is a temporal dead zone, which fails as a
  // module-load error across ~50 unrelated files rather than as a bad fixture.
  createdBy: ada,
  state: {
    kind: 'work_session',
    status: 'running',
    agentTool: 'claude-code',
    model: null,
    shareMode: 'none',
    startedAt: T.recent,
    exitedAt: null,
    sessionKind: 'credential',
  },
});

export const sessionFailed = summary({
  id: 'ws-scout-failed',
  kind: 'work_session',
  title: 'scout · doomed spike',
  parentId: taskTombstone.id,
  activityAt: T.old,
  state: {
    kind: 'work_session',
    status: 'failed',
    agentTool: 'claude-code',
    model: null,
    shareMode: 'explicit',
    startedAt: T.old,
    exitedAt: T.old,
  },
});

// Live-work badge now that both sides exist. The nested task ref is a plain
// serialized snapshot — wire data is JSON and can never be cyclic — so the
// ref must NOT carry the badge that points back at its carrier (a real
// reference cycle here sent zod into infinite recursion; caught by vitest).
const taskGuideLinesRef: EntitySummary = { ...taskGuideLines, badges: {} };
taskGuideLines.badges = {
  // `via.sessionId` names the session the work runs IN — the same claim the
  // `ge-working-live` graph edge makes from the session's side. The task's
  // side is the one that survives a bounded graph page, which is why a session
  // tile reads its PR chips through here.
  workingActors: [{
    actor: { ...forge, via: { sessionId: sessionLive.id } },
    task: taskGuideLinesRef,
    startedAt: T.morning,
    note: 'porting guide lines',
  }],
};

// ---------------------------------------------------------------------------
// remaining core kinds
// ---------------------------------------------------------------------------

export const docLayoutSpec = summary({
  id: 'doc-layout-spec',
  kind: 'doc',
  title: 'Layout spec',
  excerpt: 'C_min formula, floors, route grammar.',
  parentId: channelDesign.id,
  counters: counters({ stars: 5, messages: 22 }),
  state: { kind: 'doc', format: 'markdown', childCount: 4 },
  badges: { restricted: true },
});

/* The Layout spec's four chapters — the ORACLE'S OWN outline (T0-4 reader
   frame: Shell regions, C_min formula, Floors, Responsive). They exist so
   the reader body's TOC chips render POPULATED on the live screen; the
   honest count-without-children absence state stays visible on any doc
   whose detail carries no children (ReaderBody handover, fixture need 2). */
export const docChapterShell = summary({
  id: 'doc-chapter-shell',
  kind: 'doc',
  title: 'Shell regions',
  excerpt: 'Tab bar, rail, three columns.',
  parentId: docLayoutSpec.id,
  counters: counters({}),
  state: { kind: 'doc', format: 'markdown', childCount: 0 },
});
export const docChapterCmin = summary({
  id: 'doc-chapter-cmin',
  kind: 'doc',
  title: 'C_min formula',
  excerpt: 'The floor arithmetic.',
  parentId: docLayoutSpec.id,
  counters: counters({}),
  state: { kind: 'doc', format: 'markdown', childCount: 0 },
});
export const docChapterFloors = summary({
  id: 'doc-chapter-floors',
  kind: 'doc',
  title: 'Floors',
  excerpt: 'Refuse the pin, keep the reason.',
  parentId: docLayoutSpec.id,
  counters: counters({}),
  state: { kind: 'doc', format: 'markdown', childCount: 0 },
});
export const docChapterResponsive = summary({
  id: 'doc-chapter-responsive',
  kind: 'doc',
  title: 'Responsive',
  excerpt: 'What compacts, in order.',
  parentId: docLayoutSpec.id,
  counters: counters({}),
  state: { kind: 'doc', format: 'markdown', childCount: 0 },
});

export const messageInThread = summary({
  id: 'msg-standup',
  kind: 'message',
  title: 'Ada: kit gallery is up on 4612',
  parentId: channelDesign.id,
  activityAt: T.recent,
  createdBy: ada,
  state: {
    kind: 'message',
    anchorId: taskGuideLines.id,
    rootMessageId: null,
    author: ada,
    messageBatchId: null,
    editedAt: T.recent,
  },
});

/**
 * C-5: NULL-PROVENANCE message — authored by an AGENT, exactly where a
 * "from this session" chip is expected, but authored_from is null (backend
 * gap G2, D7.3). The gate screen proves the hollow chip on this row.
 */
export const messageAgentNullProvenance = summary({
  id: 'msg-forge-report',
  kind: 'message',
  title: 'forge: kit primitives extracted, byte-equality test green',
  parentId: channelDesign.id,
  activityAt: T.recent,
  createdBy: forge,
  state: {
    kind: 'message',
    anchorId: taskGuideLines.id,
    rootMessageId: null,
    author: forge,
    messageBatchId: 'batch-forge-7',
  },
});

/**
 * THREADS (slice 2) — a CHANNEL-anchored root with a real branch, plus an
 * unreplied root, so the fixture seam exercises both footer states and the
 * thread pane. Before these, no fixture message was anchored on a channel at
 * all (HANDOVER GAP-3's first evidence), so the roots-only channel read and
 * the branch read had nothing real to return.
 */
export const channelThreadRoot = summary({
  id: 'msg-chan-root',
  kind: 'message',
  title: 'Do we ship the thread pane behind the registry flag first?',
  parentId: channelDesign.id,
  createdAt: T.morning,
  activityAt: T.recent,
  createdBy: ada,
  state: {
    kind: 'message',
    anchorId: channelDesign.id,
    rootMessageId: null,
    author: ada,
    messageBatchId: null,
  },
});

export const channelThreadReply1 = summary({
  id: 'msg-chan-reply-1',
  kind: 'message',
  title: 'Yes — registry row only, the surface never asks the kind.',
  parentId: channelDesign.id,
  createdAt: T.staleEdge,
  activityAt: T.staleEdge,
  createdBy: forge,
  state: {
    kind: 'message',
    anchorId: channelDesign.id,
    rootMessageId: channelThreadRoot.id,
    author: forge,
    messageBatchId: null,
  },
});

export const channelThreadReply2 = summary({
  id: 'msg-chan-reply-2',
  kind: 'message',
  title: 'Agreed. Footer stays persistent — an unseen thread is a lost thread.',
  parentId: channelDesign.id,
  createdAt: T.recent,
  activityAt: T.recent,
  createdBy: ada,
  state: {
    kind: 'message',
    anchorId: channelDesign.id,
    rootMessageId: channelThreadRoot.id,
    author: ada,
    messageBatchId: null,
  },
});

/** A root with NO replies — the no-footer state, beside the footered one. */
export const channelThreadQuietRoot = summary({
  id: 'msg-chan-quiet',
  kind: 'message',
  title: 'Standup moves to 09:30 tomorrow.',
  parentId: channelDesign.id,
  createdAt: T.recent,
  activityAt: T.recent,
  createdBy: forge,
  state: {
    kind: 'message',
    anchorId: channelDesign.id,
    rootMessageId: null,
    author: forge,
    messageBatchId: null,
  },
});

export const memberAda = summary({
  id: 'ent-member-ada',
  kind: 'member',
  title: 'Ada',
  state: { kind: 'member', role: 'owner', score: 340, taskDoneCount: 27 },
});

/**
 * A SECOND human, at the least-privileged role.
 *
 * Added with 114 (the membership verbs). Before it, the fixture dataset had
 * exactly one member — the owner — so a members table drawn against it could
 * only ever show a locked row, and the role control had nothing to act on that
 * the rules would allow. One owner plus one member is the smallest population
 * in which promote, demote, the owner lock and the last-owner floor are all
 * observable.
 */
export const memberNoor = summary({
  id: 'ent-member-noor',
  kind: 'member',
  title: 'Noor',
  state: { kind: 'member', role: 'member', score: 90, taskDoneCount: 6 },
});

export const teamMemberForge = summary({
  id: 'ent-tm-forge',
  kind: 'team_member',
  title: 'forge',
  excerpt: 'A0 foundation engineer for packages/tm8-ui.',
  createdBy: ada,
  state: {
    kind: 'team_member',
    owner: ada,
    model: 'claude-fable-5',
    agentTool: 'claude-code',
    liveWork: { actor: forge, task: { ...taskGuideLines, badges: {} }, startedAt: T.morning, note: null },
  },
});

// ---------------------------------------------------------------------------
// memory — the 056 working set (084 moved it off jsonb, 085 widened the holder)
// ---------------------------------------------------------------------------

/**
 * THREE MEMORIES, chosen to cover the three states a working set can be in,
 * because the honest rendering of this surface is entirely about which state a
 * row is in and a one-memory fixture proves none of it:
 *
 *   · CLEAN — no `staleness` badge. Which, per `contract.ts:174`, means
 *     UNFLAGGED and specifically NOT verified: a verified-clean memory ships
 *     exactly this same empty badge bag (`entity-read.ts:1326` drops the whole
 *     badge when `reasons` is empty), so this row is also the fixture for "the
 *     UI cannot tell verified from unexamined".
 *   · DISPUTED — still injected at spawn, carrying its marker.
 *   · SUPERSEDED — the one that matters. It is REMEMBERED and it is NOT
 *     INJECTED (`execution-handlers.ts:162` skips it), and without this row
 *     nothing in the suite can catch a working-set list that draws all rows
 *     alike and thereby overstates the teammate's context.
 *
 * The scope fields live in `state` and not `content` on purpose — that is where
 * the contract puts them (`contract.ts:141`) so they arrive with every summary.
 */
export const memoryTokens = summary({
  id: 'ent-mem-tokens',
  kind: 'memory',
  title: 'tokens.css is verbatim — a byte-equality test guards it',
  excerpt: 'tokens.css is verbatim — a byte-equality test guards it',
  createdBy: forge,
  state: {
    kind: 'memory',
    mechanism: 'Ran the tokens-verbatim suite and diffed the emitted file against the source bytes.',
    subjectScope: 'packages/tm8-ui/src/styles/tokens.css on this branch',
    doesNotEstablish: 'that the token VALUES are correct — only that nothing rewrites the file.',
    measuredAt: T.old,
  },
});

export const memoryDisputed = summary({
  id: 'ent-mem-disputed',
  kind: 'memory',
  title: 'The fixture seam drops fields it does not know',
  excerpt: 'The fixture seam drops fields it does not know',
  createdBy: scout,
  state: {
    kind: 'memory',
    mechanism: 'Traced groupBy from a component prop to the fixture seam and found no carrier.',
    subjectScope: 'data/fixtures/seam-fixture.ts as of this revision',
    doesNotEstablish: 'that the REAL seam drops them — it does not.',
    measuredAt: T.old,
  },
  badges: {
    staleness: {
      reasons: ['disputed'],
      disputed: { openCount: 2, latestAt: T.staleEdge },
    },
  },
});

export const memorySuperseded = summary({
  id: 'ent-mem-superseded',
  kind: 'memory',
  title: 'Panels have a border-box reset',
  excerpt: 'Panels have a border-box reset',
  createdBy: forge,
  state: {
    kind: 'memory',
    mechanism: 'Read panels.css and assumed the reset from the layout behaving.',
    subjectScope: 'the panel stack as of an earlier revision',
    doesNotEstablish: 'anything about the shell, which was never measured.',
    measuredAt: T.older,
  },
  badges: {
    staleness: {
      reasons: ['superseded'],
      superseded: { byId: memoryTokens.id, headId: memoryTokens.id, depthTruncated: false },
    },
  },
});

// ---------------------------------------------------------------------------
// loop — a schedule plus a spawn config (086); run history IS its edges
// ---------------------------------------------------------------------------

/**
 * The seeded Dreamer loop (P5) and a BROKEN one, because a fixture set where
 * every loop is healthy renders a panel in which none of the honesty states
 * can be seen.
 *
 * `teamMemberId: null` is MEANINGFUL and not merely absent — the contract says
 * so: it means firings route through the dispatcher rather than naming a
 * runner. `lastError` on the second is the state a scheduler leaves behind
 * when a firing fails WITHOUT disabling the loop, which is the case a panel
 * that only draws `enabled` would render as perfectly fine.
 */
export const loopDreamer = summary({
  id: 'ent-loop-dreamer',
  kind: 'loop',
  title: 'Dreamer sweep',
  excerpt: 'Walk every teammate\u2019s memories and mark what has gone stale.',
  createdBy: ada,
  state: {
    kind: 'loop',
    action: 'dispatch',
    schedule: 'every 1d',
    timezone: 'UTC',
    enabled: true,
    pausedUntil: null,
    teamMemberId: null,
    toolId: null,
    subjectId: null,
    nextRunAt: '2026-07-29T09:00:00.000Z',
    lastRunAt: T.old,
    lastError: null,
  },
});

export const loopFailing = summary({
  id: 'ent-loop-failing',
  kind: 'loop',
  title: 'Nightly conformance',
  excerpt: 'Run the conformance suite against the node.',
  createdBy: ada,
  state: {
    kind: 'loop',
    action: 'spawn',
    schedule: 'every 12h',
    timezone: 'UTC',
    enabled: true,
    pausedUntil: null,
    teamMemberId: teamMemberForge.id,
    toolId: null,
    subjectId: null,
    nextRunAt: '2026-07-28T21:00:00.000Z',
    lastRunAt: T.staleEdge,
    // Enabled AND failing — the scheduler records the error without disabling,
    // so "enabled" alone is not a health claim.
    lastError: 'spawn refused: no session slots free',
  },
});

// ---------------------------------------------------------------------------
// bridge — a provider conversation bound to a chat, session or channel (395)
// ---------------------------------------------------------------------------

type BridgeState = Extract<EntitySummary['state'], { kind: 'bridge' }>;

const BRIDGE_POLICY_MENTION: BridgeState['policy'] = {
  trigger: 'mention', direction: 'both', outbound: 'replies', whoMayTrigger: 'linked', voice: 'named',
  style: 'short and readable: lead with the answer',
};

function bridgeState(over: Partial<BridgeState>): BridgeState {
  return {
    kind: 'bridge',
    provider: 'whatsapp',
    connectionId: '0b9f3c1e-6b1a-4c55-9a51-7d3a0c1b9494',
    // 421 (B1b-5, D32): every bridge rides a space credential for its number.
    connectionCredentialId: '019f0000-0000-7000-8000-0000000000c1',
    conversation: { externalId: '1203630xxxx@g.us', kind: 'group', title: 'Infra', memberCount: 14 },
    /* Target ids are UUIDs: the contract's bridge arm validates them. The
       chat and channel here are the bridge's own targets, not fixture rows. */
    target: { kind: 'chat', id: '019f0000-0000-7000-8000-0000000000b1', title: 'Infra main' },
    policy: BRIDGE_POLICY_MENTION,
    status: 'live',
    health: {
      connection: 'linked', lastInboundAt: T.morning, lastOutboundAt: T.morning, queued: 0, failed24h: 0, detail: null,
    },
    people: { participants: 9, linked: 3, guestsSeen7d: 4 },
    handles: 2,
    retentionDays: null,
    teammateId: '019f0000-0000-7000-8000-0000000000b2',
    purpose: 'Deploys, incidents and the on-call rota',
    quietHours: { start: '22:00', end: '08:00' },
    workerPosting: true,
    workers: { wake: 'directed' },
    pausedAt: null,
    endedAt: null,
    ...over,
  };
}

/**
 * Three bridges, one per status a list must tell apart (status is colour AND
 * word): a live group, a paused channel, and a degraded DM whose connection
 * the runtime lost — the row that has to say why.
 */
export const bridgeInfra = summary({
  id: 'ent-bridge-infra',
  kind: 'bridge',
  title: 'Infra',
  excerpt: 'Deploys, incidents and the on-call rota',
  createdBy: ada,
  state: bridgeState({}),
});

export const bridgeDeploys = summary({
  id: 'ent-bridge-deploys',
  kind: 'bridge',
  title: '#deploys',
  createdBy: ada,
  state: bridgeState({
    provider: 'slack',
    connectionId: '5d3e8a10-2f4b-4c7e-8a9d-0c1f2e3d4a5b',
    conversation: { externalId: 'C04DEPLOYS', kind: 'channel', title: '#deploys', memberCount: 31 },
    target: { kind: 'channel', id: '019f0000-0000-7000-8000-0000000000b3', title: 'deploys' },
    policy: { ...BRIDGE_POLICY_MENTION, trigger: 'none', outbound: 'all', style: null },
    status: 'paused',
    pausedAt: T.old,
    people: { participants: 22, linked: 1, guestsSeen7d: 0 },
    handles: 0,
    teammateId: null,
    purpose: null,
    quietHours: null,
  }),
});

export const bridgeRahul = summary({
  id: 'ent-bridge-rahul',
  kind: 'bridge',
  title: 'Rahul',
  createdBy: noor,
  state: bridgeState({
    conversation: { externalId: '+91 ···· 0001', kind: 'dm', title: 'Rahul', memberCount: 2 },
    target: { kind: 'work_session', id: '019f0000-0000-7000-8000-000000000031', title: 'forge · sadhan UI kit' },
    status: 'degraded',
    health: {
      connection: 'offline', lastInboundAt: T.old, lastOutboundAt: T.old, queued: 3, failed24h: 1,
      detail: 'The runtime has not checked in for 4 minutes',
    },
    people: { participants: 1, linked: 1, guestsSeen7d: 0 },
    handles: 1,
    retentionDays: 90,
    quietHours: null,
  }),
});

/**
 * scout's persona entity. Needed as the SUBJECT of the T5-5 capacity line
 * ("scout — 1 live session already"): a capacity statement needs a teammate
 * to be about, and forge alone cannot exercise the has-sessions/has-none
 * split.
 */
export const teamMemberScout = summary({
  id: 'ent-tm-scout',
  kind: 'team_member',
  title: 'scout',
  excerpt: 'Fixture sweep and review agent.',
  createdBy: noor,
  state: {
    kind: 'team_member',
    owner: noor,
    model: 'claude-sonnet-5',
    agentTool: 'claude-code',
    liveWork: null,
  },
});

/** PR marked stale by the connector — its own honesty flag, distinct from delivery facets. */
export const prTransplant = summary({
  id: 'pr-212',
  kind: 'pull_request',
  title: 'PR #212 · feat(ui): tokens + kit foundation',
  createdBy: forge,
  state: {
    kind: 'pull_request',
    repository: 'subhang/tm8',
    number: 212,
    state: 'open',
    url: 'https://github.com/subhang/tm8/pull/212',
    fetchedAt: T.old,
    stale: true,
  },
});

// The SAME link the `ge-tracks-pr` graph edge states, restated on the tracking
// task's own row — which is what the server's `badges.pullRequests` projection
// does on every read. Assigned here rather than beside the other badges above
// because `prTransplant` is declared further down the file, and a fixture that
// duplicated its facts instead of referencing it would drift.
//
// This is the fact a tile renders after a hard reload, when the bounded graph
// page has not seated the PR node or its edge.
taskGuideLines.badges.pullRequests = [{
  entityId: prTransplant.id,
  repository: 'subhang/tm8',
  number: 212,
  title: prTransplant.title,
  state: 'open',
  // Nothing has observed this PR's checks or mergeability — `null`, never a
  // green verdict. See `LinkedPullRequestBadge`.
  ciStatus: null,
  mergeState: null,
  url: 'https://github.com/subhang/tm8/pull/212',
  headRef: null,
}];

export const commitFoundation = summary({
  id: 'commit-a0',
  kind: 'commit',
  title: 'feat(tm8-ui): A0 foundation',
  createdBy: forge,
  state: {
    kind: 'commit',
    repository: 'subhang/tm8',
    sha: '9b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c',
    message: 'feat(tm8-ui): A0 foundation — tokens verbatim, kit, fixtures',
    committedAt: T.morning,
    // A HYDRATED commit, which is the interesting fixture: `url` and
    // `stale: false` are what make the panel's link-summary row render `open ↗`
    // and withhold the stale badge. Before the projection carried them, a
    // commit could do neither — the reported "commits are not synced" symptom
    // was invisible on the commit surface itself.
    author: 'subhangR',
    url: 'https://github.com/subhang/tm8/commit/9b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c',
    fetchedAt: T.morning,
    stale: false,
  },
});

export const fileScreenshot = summary({
  id: 'file-gate-shot',
  kind: 'file',
  title: 'gate-screen-side-by-side.png',
  createdBy: ada,
  state: { kind: 'file', name: 'gate-screen-side-by-side.png', mimeType: 'image/png', sizeBytes: 4_812_339 },
});

export const spellDeploy = summary({
  id: 'spell-deploy',
  kind: 'spell',
  title: 'deploy-preview',
  state: { kind: 'spell', description: 'Builds and serves a preview of the current branch.', equipped: true },
});

export const skillReview = summary({
  id: 'skill-review',
  kind: 'skill',
  title: 'code-review',
  state: { kind: 'skill', description: 'Adversarial review checklist.', equipped: false,
    provider: 'tm8', level: 'space', frontmatter: {}, missing: false, changedOnDisk: false },
});

export const collectionInbox = summary({
  id: 'coll-triage',
  kind: 'collection',
  title: 'Triage',
  state: { kind: 'collection', collectionType: 'manual', itemCount: 3 },
});

/** C-5: EMPTY collection — the empty-state rendering must be designed, not accidental. */
export const collectionEmpty = summary({
  id: 'coll-empty',
  kind: 'collection',
  title: 'Parked for later',
  state: { kind: 'collection', collectionType: 'manual', itemCount: 0 },
});

export const projectTm8Ui = summary({
  id: 'ent-proj-tm8ui',
  kind: 'project',
  title: 'tm8-ui',
  state: { kind: 'project', projectId: 'proj-tm8ui', materializedVersion: 12 },
});

export const profileHouseStyle = summary({
  id: 'ip-house-style',
  kind: 'interaction_profile',
  title: 'House style',
  state: {
    kind: 'interaction_profile',
    status: 'active',
    currentDraftVersion: 4,
    activeVersion: 3,
    activeHash: 'sha256:2f7c1a9e',
    retiredAt: null,
  },
});

/**
 * Credential (W10a) — a space credential's card. Facts only: the secret, its
 * hint and the vendor login never reach an entity, so there is nothing else
 * a fixture could honestly carry.
 */
const fixtureMcpDefinition = {
  name: 'fixture_calendar', transport: 'http' as const, url: 'https://mcp.example.test/calendar',
  envKeys: [], headerKeys: [], auth: { type: 'none' as const }, approved: true, enabled: true,
};
export const mcpCalendar = summary({
  id: 'mcp-calendar', kind: 'mcp_server', title: 'Fixture calendar',
  excerpt: 'Shared calendar tools; credentials are selected separately.',
  state: { kind: 'mcp_server', definition: fixtureMcpDefinition },
});

const fixtureToolDefinition = { name: 'fixture-tool', description: 'Stored tool fixture', help: '',
  runtime: 'bash' as const, source: 'true', inputs: [], tm8Access: 'none' as const, timeoutSeconds: 900 };
export const toolFixture = summary({ id: 'tool-fixture', kind: 'tool', title: 'Fixture tool',
  excerpt: 'Stored source and declared inputs.', state: {kind: 'tool', definition: fixtureToolDefinition} });

/** Craft (304/322) — an ordered set of pages; its pages are `contains` edges. */
export const designCheckout = summary({
  id: 'design-checkout', kind: 'craft', title: 'Checkout redesign',
  excerpt: 'The new checkout, page by page.',
  state: { kind: 'craft', pageCount: 0, pageKinds: [] },
});

export const credentialTeamKey = summary({
  id: 'cred-team-anthropic',
  kind: 'credential',
  title: 'Team Anthropic key',
  state: { kind: 'credential', provider: 'anthropic', shape: 'api_key', visibility: 'public', status: 'active', ownerAccountId: null },
});

/** Custom kind — lands on the generic archetype with zero special-casing. */
export const customRitual = summary({
  id: 'c-ritual-standup',
  kind: 'c:ritual',
  title: 'Morning standup',
  state: { kind: 'c:ritual', fields: { cadence: 'daily', hour: 9, active: true, notes: null } },
});

/**
 * Artifact — a versioned static-web bundle. Revision 3, not 1, so the
 * revision switcher has a real history to list; published by an AGENT so the
 * viewer's publisher chrome exercises the agent wording rather than only the
 * human one.
 */
/**
 * Drawing — a hand-drawn canvas as an entity (migration 194).
 *
 * `elementCount` is 6 rather than 0 because an EMPTY canvas is the one state
 * that proves nothing: a list row showing "0" and a row whose state failed to
 * project look identical. Six is a small real sketch, which is also what makes
 * the tile's count worth drawing at all.
 */
export const drawingLoginFlow = summary({
  id: 'drawing-login-flow',
  kind: 'drawing',
  title: 'Login flow sketch',
  excerpt: 'excalidraw',
  createdBy: ada,
  state: { kind: 'drawing', format: 'excalidraw', elementCount: 6 },
});

/**
 * Story — everything around one idea, and where it stands (migration 283).
 * The state and page are the story page's own fixture (`story/fixture.ts`,
 * artifact 01a0fc3e rev 4 in the published contract shape), so the panel's
 * `storyline` block draws the same story here as on /story-dev.html.
 */
export const storyAsAnEntity = summary({
  // The page's own id: the page names the story as its depth -1 node, and the
  // live read finds the story's status there.
  id: STORY_FIXTURE.id,
  kind: 'story',
  title: STORY_FIXTURE.title,
  excerpt: STORY_FIXTURE.description.slice(0, 120),
  createdBy: ada,
  category: 'in_progress',
  state: STORY_FIXTURE.state,
});

/**
 * Style — a published, read-only space style (migration 284). The document is
 * a built-in foundation with NO vars: a fixture carrying colour values would
 * put raw colour literals in `src/` (§14), and the row facts this fixture
 * exists to exercise — title, pusher, version — do not need any.
 */
export const styleMidnight = summary({
  id: 'style-midnight',
  kind: 'style',
  title: 'Midnight',
  excerpt: 'The dark house style',
  createdBy: ada,
  state: {
    kind: 'style',
    doc: { schemaVersion: 1, foundation: 'builtin:atelier-dark', vars: {}, css: null },
    resolvedHash: null,
    pushedBy: ada.id,
    pushedAt: '2026-10-02T09:00:00.000Z',
    sourceOwnerIdentityId: 'fixture-identity-ada',
    tags: ['dark'],
  },
});

/**
 * The seeded `bug` label (410, D29: a bug is a task labelled `bug`). Its
 * colour is the contract's default rather than a literal: a fixture carrying
 * colour values would put raw colour literals in `src/` (§14).
 */
export const labelBug = summary({
  id: 'label-bug',
  kind: 'label',
  title: 'bug',
  excerpt: 'Something is broken',
  createdBy: ada,
  state: { kind: 'label', name: 'bug', colour: LABEL_DEFAULT_COLOUR, description: 'Something is broken', archivedAt: null },
});

/**
 * Forms — question sets an agent asked a human (migration 209). The five
 * fixture forms live in `forms/fixtures.ts` with their responses (the forms
 * seam serves those); here they become rows, so every state the questionnaire
 * draws — open with a revision chain, a draft answer, a draft form, closed,
 * cancelled — is one click away in the fixture app.
 */
const formSummaries: EntitySummary[] = FORM_FIXTURE_FORMS.map((f) => summary({
  id: f.id,
  kind: 'form',
  title: f.title,
  version: f.version,
  excerpt: f.content.questions.map((q) => q.title).join(' · '),
  createdBy: f.id === FORM_FIXTURE_IDS.onboarding ? ada : forge,
  state: { kind: 'form', status: f.content.status, questionCount: f.content.questions.length },
}));

export const formMigrationStrategy = formSummaries.find((s) => s.id === FORM_FIXTURE_IDS.migration)!;

export const artifactPulseBoard = summary({
  id: 'artifact-pulse-board',
  kind: 'artifact',
  title: 'Pulse board',
  excerpt: 'Single-file status dashboard published from the forge lane.',
  createdBy: forge,
  state: { kind: 'artifact', revisionNumber: 3 },
});

// ---------------------------------------------------------------------------
// roster
/**
 * chat — a conversation with a teammate, as an entity (migration 176).
 *
 * TWO ROWS, because the chat state carries TWO INDEPENDENT AXES and one row
 * cannot show that they are independent. `runtimeState` is the durable claim
 * about the headless child; `turnState` is the queue. The pair that matters is
 * the second one: a chat whose node restarted with work still waiting is
 * `stopped` AND `queued`, and a surface that folded them would have no way to
 * say "your message is still coming" — it would draw that chat as idle.
 *
 * `turnCount` is TURNS, not replies. A chat is flat: every message is anchored
 * on the chat with no thread root, and the user->agent pairing lives in
 * `chat_turns`. There is no reply count to project.
 */
export const chatLaunchPlan = summary({
  id: 'ent-chat-launch',
  kind: 'chat',
  title: 'Plan the launch sequence',
  excerpt: 'Walk me through what still has to land before we ship.',
  createdBy: ada,
  state: {
    kind: 'chat',
    teammateId: teamMemberForge.id,
    model: 'claude-opus-5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    mode: 'plan',
    workdirMode: 'scratch',
    projectId: null,
    runtimeState: 'live',
    turnState: 'running',
    turnCount: 6,
    lastTurnAt: T.morning,
  },
});

export const chatStoppedWithWork = summary({
  id: 'ent-chat-stopped',
  kind: 'chat',
  title: 'Audit the release blockers',
  excerpt: 'Which of the open PRs actually block the cut?',
  createdBy: ada,
  state: {
    kind: 'chat',
    teammateId: teamMemberForge.id,
    model: 'claude-opus-5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    mode: 'ask',
    workdirMode: 'project',
    projectId: 'proj-tm8-ui',
    // THE PAIR THAT PROVES THE AXES ARE INDEPENDENT: no hot child survives a
    // node restart, so the runtime is honestly 'stopped' — and a turn is still
    // queued behind it. Neither field can say this alone.
    runtimeState: 'stopped',
    turnState: 'queued',
    turnCount: 2,
    lastTurnAt: T.old,
  },
});

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// container — ONE PER STATUS (migration 177, Design §11.1)
// ---------------------------------------------------------------------------

/**
 * THE SIX CAPABILITY BOOLEANS, DERIVED FROM STATUS — lane B's `capabilitiesOf`
 * (freeze part 2/4), restated here so the fixture cannot disagree with the
 * server about which button a status permits.
 *
 * A HAND-WRITTEN TABLE OF NINE ROWS WOULD BE THE WRONG SHAPE. The panel test
 * asserts "each status shows the right primaries", and if both the fixture and
 * the test read the same nine hand-written rows the test proves only that two
 * copies of one table agree. Derived from the status here, asserted against
 * the RULE in the test, the two disagree the moment either drifts.
 */
export function containerCapsFor(
  status: ContainerStatus,
  opts: { nonTerminalSurface?: boolean; live?: boolean; shareMode?: ContainerShareMode } = {},
): EntityCapabilities {
  /*
   * TRANSCRIBED FROM THE IMPLEMENTATION, not from the freeze message that
   * announced it: `capabilitiesOf`'s container arm in
   * `packages/server/src/facade/entity-read.ts` (lane B, head `d0ef9969`).
   *
   * IT WAS COPIED FROM THE MESSAGE FIRST, AND FOUR MEMBERS DIVERGED — one of
   * them permissively, which is the direction that matters:
   *
   *   canDelete   server hard `false`; this inherited `true` from CAPS_FULL.
   *               `archive` gates exactly on it, so EVERY container fixture
   *               asserted a container is archivable and no test in this
   *               package could catch a UI that wrongly offered Archive. The
   *               fixture was on the wrong side of the bug.
   *   canControl  had `&& mayDrive === true`, an ACTOR term the server's
   *               signature cannot express — `capabilitiesOf(row)` takes no
   *               viewer. See the note at `mayDrive` below: the published
   *               server omits the term entirely and lane B has an unpushed
   *               fix narrowing it to `share_mode === 'space'`.
   *   canDestroy  server ANDs `live`; this omitted it.
   *   canEdit     server is `live`; this inherited unconditional `true`.
   *
   * `live` is `row.deleted_at === null` (entity-read.ts:1954), and `attachable`
   * is `surfaces.some(k => k !== 'terminal')` — the exec PTY is reached through
   * `containers.terminal.start`, not a surface grant, so it does not make a
   * container attachable.
   *
   * A FIXTURE THAT RESTATES A SERVER RULE IS A COPY and needs the same audit as
   * any other copy. Nothing in this package could have caught the drift: the
   * type system cannot check a fixture against a server it does not import,
   * so only a cross-tree diff finds it.
   */
  const live = opts.live !== false;
  const attachable = opts.nonTerminalSurface === true;
  const running = status === 'running';
  const canAttach = running && attachable;
  /*
   * `canControl` — AND THE PUBLISHED AUTHORITY AND THE INTENDED ONE DISAGREE,
   * so this encodes the stricter of the two deliberately.
   *
   *   published (`origin/tm8/01a0652a` @ d0ef9969):  running && attachable
   *   lane B's stated fix, NOT YET PUSHED:           … && share_mode === 'space'
   *
   * I verified the published half by reading the file; the second half is
   * lane B's word, and I could not check it because the commit is local to
   * its tree. Recorded as unverified rather than folded in silently.
   *
   * ENCODING THE STRICTER ONE IS SAFE UNDER BOTH. Every container fixture here
   * carries `shareMode: 'space'`, where the two predicates agree exactly — so
   * this changes no fixture today. If the fix does not land and someone adds a
   * non-`space` fixture, this is stricter than the server, which is a FALSE
   * NEGATIVE: a hidden control someone could have used, rather than a button
   * that 403s at `grant_surface_attach`. That is the direction this program
   * has chosen everywhere else, so it is the one to be wrong in.
   *
   * `'space'` is the only value the ROW can settle: `capabilitiesOf(row)` takes
   * no viewer identity, so `'none'` (creator) and `'explicit'` (a named list)
   * are unanswerable from the row alone.
   */
  const mayDrive = (opts.shareMode ?? 'space') === 'space';
  return {
    ...CAPS_FULL,
    canEdit: live,
    canDelete: false,
    canStart: status === 'stopped',
    canStop: running || status === 'paused',
    canDestroy: live && status !== 'destroying' && status !== 'destroyed',
    canAttach,
    canControl: canAttach && mayDrive,
    canExec: running,
  };
}

const CONTAINER_STATUSES: readonly ContainerStatus[] = [
  'requested', 'provisioning', 'running', 'paused', 'stopping',
  'stopped', 'destroying', 'destroyed', 'failed',
];

function containerSummary(status: ContainerStatus): EntitySummary {
  return summary({
    id: `ent-ctr-${status}`,
    kind: 'container',
    title: `build box (${status})`,
    excerpt: 'A shell container on the launch node.',
    createdBy: ada,
    state: {
      kind: 'container',
      status,
      profile: 'shell',
      provider: 'fake',
      isolation: 'container',
      // NOT nullable: the create door refuses a null `p_node_id` (22023), so a
      // container always has a home node.
      nodeId: 'node-launch',
      // P0's fake provider offers the exec PTY and nothing else. A fixture
      // listing a `screen` here would make `canAttach` reachable on a surface
      // no lane has built.
      surfaces: ['terminal'],
      ephemeral: status !== 'stopped',
      shareMode: 'space',
      startedAt: status === 'running' || status === 'paused' ? T.morning : null,
      expiresAt: null,
    },
  });
}

/** One per status, in §11.1 order. The panel sweep renders every one. */
export const containerFixtures: readonly EntitySummary[] =
  CONTAINER_STATUSES.map(containerSummary);

/** `running` — the one most surfaces want a representative of. */
export const containerRunning = containerFixtures[2]!;

export const fixtureSummaries: EntitySummary[] = [
  channelDesign, voiceStandup, voiceLounge,
  taskQueued, taskUuidTitle, taskGuideLines, taskBlocked, taskTombstone,
  sessionLive, sessionStale, sessionExited, sessionFailed, sessionCredentialLogin,
  docLayoutSpec, docChapterShell, docChapterCmin, docChapterFloors, docChapterResponsive,
  messageInThread, messageAgentNullProvenance,
  channelThreadRoot, channelThreadReply1, channelThreadReply2, channelThreadQuietRoot,
  memberAda, memberNoor, teamMemberForge,
  teamMemberScout,
  memoryTokens, memoryDisputed, memorySuperseded,
  loopDreamer, loopFailing,
  bridgeInfra, bridgeDeploys, bridgeRahul,
  chatLaunchPlan, chatStoppedWithWork,
  prTransplant, commitFoundation, fileScreenshot,
  spellDeploy, skillReview, collectionInbox, collectionEmpty, projectTm8Ui,
  profileHouseStyle, credentialTeamKey, mcpCalendar, toolFixture, designCheckout, customRitual, artifactPulseBoard, drawingLoginFlow,
  storyAsAnEntity,
  styleMidnight,
  labelBug,
  ...formSummaries,
  ...containerFixtures,
];

// ---------------------------------------------------------------------------
// details — one representative EntityDetail per core kind (+ custom)
// ---------------------------------------------------------------------------

/**
 * EDGES DO NOT ALL HAPPEN AT ONCE, and the fixture used to say they did:
 * every edge carried `createdAt: T.older, updatedAt: T.morning`, identically.
 *
 * That was invisible while the Connections tab discarded both fields. Now that
 * the tab orders by time and stamps each row, one shared instant would make
 * every fixture row read as the same moment — and, worse, would make every
 * relation report "linked, then updated", because `createdAt !== updatedAt`
 * uniformly. A fixture that cannot tell two moments apart cannot demonstrate a
 * surface whose subject is when things happened.
 *
 * So each edge gets its OWN instant, derived from its id: a stable, spread
 * sequence walking back from `T.recent`. Deterministic (no clock, no random),
 * distinct per edge, and `updatedAt === createdAt` unless a caller says
 * otherwise — an edge that was never re-written must not claim it was.
 */
let edgeSeq = 0;
function edge(id: string, type: string, source: EntitySummary, target: EntitySummary, createdBy: ActorSummary, extra: { resolved?: boolean; hard?: boolean; createdAt?: string; updatedAt?: string } = {}) {
  // 11 minutes apart, newest first — far enough to read as distinct times,
  // close enough that the whole set stays inside one plausible afternoon.
  const at = new Date(Date.parse(T.recent) - edgeSeq * 11 * 60_000).toISOString();
  edgeSeq += 1;
  return { id, type, source, target, props: {}, createdBy, createdAt: at, updatedAt: at, ...extra };
}

function detail(base: EntitySummary, rest: Pick<EntityDetail, 'content'> & Partial<Pick<EntityDetail, 'hierarchy' | 'connections' | 'capabilities'>>): EntityDetail {
  return {
    ...base,
    hierarchy: hierarchy(),
    connections: NO_CONNECTIONS,
    capabilities: CAPS_FULL,
    ...rest,
  };
}

/**
 * SESSION → TEAM_MEMBER `relates_to` edges — the capacity source.
 *
 * Per bridge: launch capacity derives from these EDGES, not from
 * `createdBy` (which the contract never states records the persona rather
 * than the initiating human — so joining on it would be a guess). An edge is
 * an explicit statement of the relationship, which is why capacity reads it.
 *
 * Deliberately covering BOTH halves of the honest split: forge's edge points
 * at a session the liveness snapshot lists as LIVE, scout's at one that is
 * STALE. A capacity line that counted record-running sessions would report
 * scout busy; counting the liveness intersection reports it free. The fixture
 * exists so that difference is observable rather than assumed — same law as
 * the '● N live' count.
 *
 * D9: endpoints are serialized SNAPSHOTS with badges stripped, never
 * back-references into the graph.
 */
const snap = (e: EntitySummary): EntitySummary => ({ ...e, badges: {} });

export const sessionTeammateEdges = {
  forge: edge('edge-ran-forge', 'relates_to', snap(sessionLive), snap(teamMemberForge), ada),
  scout: edge('edge-ran-scout', 'relates_to', snap(sessionStale), snap(teamMemberScout), noor),
};

export const fixtureDetails: Record<string, EntityDetail> = {
  [channelDesign.id]: detail(channelDesign, {
    content: {
      kind: 'channel',
      topic: 'tm8-ui build',
      pinned: [docLayoutSpec],
      autoTabs: [
        { key: 'feed', label: 'Feed', count: 148, query: { spaceId: FIXTURE_SPACE_ID, parentId: 'ch-design', layout: 'feed' } },
        { key: 'tasks', label: 'Tasks', count: 4, query: { spaceId: FIXTURE_SPACE_ID, kinds: ['task'], subtreeOf: 'ch-design', layout: 'list' } },
        { key: 'docs', label: 'Docs', count: 1, query: { spaceId: FIXTURE_SPACE_ID, kinds: ['doc'], subtreeOf: 'ch-design', layout: 'list' } },
      ],
    },
    hierarchy: hierarchy(null, [taskUuidTitle, taskGuideLines, taskBlocked, docLayoutSpec]),
  }),

  [taskUuidTitle.id]: detail(taskUuidTitle, {
    content: {
      kind: 'task',
      description:
        'Reproduce and fix the crash captured by incident 4f8c2a9e-77b1-4e3d-9c2f-a1b0d3e5f6a7. ' +
        'The description is deliberately long enough to exercise the reader column measure and ' +
        'prove the detail panel scrolls its own body rather than the whole stack.',
      acceptanceCriteria: [
        { id: 'ac-1', text: 'Crash reproduced under fixture data', done: true, doneBy: forge.id, doneAt: T.morning },
        { id: 'ac-2', text: 'Root cause written up in the doc', done: true, doneBy: forge.id, doneAt: T.morning },
        { id: 'ac-3', text: 'Fix behind a test', done: false },
        { id: 'ac-4', text: 'Reviewed by a human', done: false },
      ],
      pointsEstimate: 8,
    },
    hierarchy: hierarchy(channelDesign, [sessionStale], [channelDesign]),
    connections: {
      outgoing: [
        { type: 'blocks', direction: 'outgoing', label: 'blocks', edges: [edge('edge-blocks-1', 'blocks', taskUuidTitle, taskBlocked, ada, { hard: true, resolved: false })] },
        // The git trail: the task tracks a PR and a commit (mirrors graph.ts).
        { type: 'tracks', direction: 'outgoing', label: 'tracks', edges: [
          edge('edge-tracks-pr', 'tracks', snap(taskUuidTitle), snap(prTransplant), forge),
          edge('edge-tracks-commit', 'tracks', snap(taskUuidTitle), snap(commitFoundation), forge),
        ] },
      ],
      incoming: [{ type: 'references', direction: 'incoming', label: 'referenced by', edges: [edge('edge-ref-1', 'references', docLayoutSpec, taskUuidTitle, noor)] }],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [docLayoutSpec.id]: detail(docLayoutSpec, {
    content: {
      kind: 'doc',
      body: '# Layout spec\n\nC_min = max(320, V·320 + max(0, V−1)·8).\n\n> Floors are law — 02 §6. A panel below its floor is a bug, not a compromise.\n\nFloors are floors: refuse the pin, keep the reason visible.',
      format: 'markdown',
    },
    hierarchy: hierarchy(
      channelDesign,
      [docChapterShell, docChapterCmin, docChapterFloors, docChapterResponsive],
      [channelDesign],
    ),
    capabilities: CAPS_READONLY, // restricted doc: viewer can look (summary-level), not touch
  }),

  [messageInThread.id]: detail(messageInThread, {
    content: {
      kind: 'message',
      body: 'kit gallery is up on **4612** — both themes, all primitives. @forge take a look before you wire the shell.',
      mentions: [{ entityId: teamMemberForge.id, kind: 'team_member', display: 'forge' }],
      attachments: [{ fileEntityId: fileScreenshot.id, name: 'gate-screen-side-by-side.png', mime: 'image/png' }],
    },
    hierarchy: hierarchy(channelDesign, [], [channelDesign]),
  }),

  [memberAda.id]: detail(memberAda, {
    content: { kind: 'member', teamMembers: [teamMemberForge], work: [taskUuidTitle] },
  }),

  [memberNoor.id]: detail(memberNoor, {
    content: { kind: 'member', teamMembers: [], work: [] },
  }),

  [teamMemberForge.id]: detail(teamMemberForge, {
    content: {
      kind: 'team_member',
      identity: 'You are the A0 foundation engineer for packages/tm8-ui.',
      // EMPTY, and that is the fixture's point: migration 084 moved every
      // entry into the graph and emptied this column on every real row. A
      // fixture that kept a string here would let a jsonb reader look correct
      // in jsdom forever. The working set is the `remembers` edges below.
      memories: [],
      capabilities: { canSpawnSessions: true },
      commandPermissions: { bash: 'allow' },
      equipped: [spellDeploy, skillReview],
      work: [taskGuideLines],
    },
    connections: {
      incoming: [
        { type: 'relates_to', direction: 'incoming', label: 'sessions', edges: [sessionTeammateEdges.forge] },
      ],
      // The working set, holder-side: `remembers` is OUTGOING from whoever
      // holds it (056 registers src member|team_member|work_session → memory;
      // 085 widened src to the wildcard). Three edges, three epistemic states
      // — including one superseded memory that is remembered and will NOT be
      // injected, which is the case the surface exists to tell apart.
      outgoing: [
        {
          type: 'remembers',
          direction: 'outgoing',
          label: 'remembers',
          edges: [
            edge('edge-remembers-1', 'remembers', teamMemberForge, memoryTokens, forge),
            edge('edge-remembers-2', 'remembers', teamMemberForge, memoryDisputed, forge),
            edge('edge-remembers-3', 'remembers', teamMemberForge, memorySuperseded, forge),
          ],
        },
      ],
      unresolvedHardDependencyCount: 0,
    },
  }),

  /**
   * A chat's CONTENT is empty by ruling (R5): the working directory and the
   * native runtime session id are the two facts a client might want here, and
   * both stay server-side. The arm exists so the discriminated union is total,
   * and the fixture says so rather than inventing a payload to look fuller.
   */
  [chatLaunchPlan.id]: detail(chatLaunchPlan, {
    content: { kind: 'chat' },
    /**
     * WRITTEN OUT, NOT SPREAD FROM `CAPS_FULL` — and the first draft of this
     * fixture got it wrong, which is the argument.
     *
     * `detail()` defaults to `CAPS_FULL`, so a kind that says nothing here
     * asserts all eight verbs are permitted. For `chat` FIVE of the eight are
     * false on the server, and the fixture claimed them anyway: a spread with
     * no override list fails OPEN by construction, so a member you do not think
     * about does not read as missing, it reads as `true`.
     *
     * Each value below is read off `facade/entity-read.ts` `capabilitiesOf`,
     * not guessed:
     *   canEdit        false — `chat` is not in the `editable` set; there is no
     *                          patch door for a chat in Wave 1.
     *   canAddChild    false — not in `hierarchical`.
     *   canPull        false — not in `pullable`.
     *   canGrantPoints false — member / team_member only.
     *   canComplete    false — keyed on the completion SURFACE (a work status),
     *                          which a chat does not have.
     *   canDelete/canLink/canReact  true — the live-only rules.
     */
    capabilities: {
      canEdit: false,
      canDelete: true,
      canAddChild: false,
      canLink: true,
      canPull: false,
      canReact: true,
      canGrantPoints: false,
      canComplete: false,
    },
    connections: {
      // The two edges a chat is born with (176 §7): its teammate binding, and
      // the entity it was opened ABOUT — which replaced anchoring the whole
      // transcript on somebody else's row.
      incoming: [],
      outgoing: [
        {
          type: 'relates_to',
          direction: 'outgoing',
          label: 'teammate',
          edges: [edge('edge-chat-teammate', 'relates_to', chatLaunchPlan, teamMemberForge, ada)],
        },
        {
          type: 'about',
          direction: 'outgoing',
          label: 'about',
          edges: [edge('edge-chat-about', 'about', chatLaunchPlan, taskQueued, ada)],
        },
      ],
      unresolvedHardDependencyCount: 0,
    },
  }),

  // 395: a bridge's content is the same derived facts as its state.
  [bridgeInfra.id]: detail(bridgeInfra, { content: { ...(bridgeInfra.state as Extract<EntitySummary['state'], { kind: 'bridge' }>) } }),

  [loopDreamer.id]: detail(loopDreamer, {
    content: {
      kind: 'loop',
      action: 'dispatch',
      schedule: 'every 1d',
      timezone: 'UTC',
      enabled: true,
      pausedUntil: null,
      teamMemberId: null,
      toolId: null,
      subjectId: null,
      prompt: 'Walk every teammate\u2019s remembers set and mark what has gone stale.',
      config: {},
      toolInputs: {},
      concurrency: 'skip',
      maxRuntimeSeconds: null,
      retry: { attempts: 0, delaySeconds: 300 },
      nextRunAt: '2026-07-29T09:00:00.000Z',
      lastRunAt: T.old,
      lastError: null,
    },
    connections: {
      // RUN HISTORY: inbound triggered_by is the only record 086 keeps.
      incoming: [
        {
          type: 'triggered_by',
          direction: 'incoming',
          label: 'runs',
          edges: [edge('edge-triggered-1', 'triggered_by', taskGuideLines, loopDreamer, ada)],
        },
      ],
      outgoing: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [loopFailing.id]: detail(loopFailing, {
    content: {
      kind: 'loop',
      action: 'spawn',
      schedule: 'every 12h',
      timezone: 'UTC',
      enabled: true,
      pausedUntil: null,
      teamMemberId: teamMemberForge.id,
      toolId: null,
      subjectId: null,
      prompt: 'Run the conformance suite and report on the anchor.',
      config: {},
      toolInputs: {},
      concurrency: 'skip',
      maxRuntimeSeconds: null,
      retry: { attempts: 0, delaySeconds: 300 },
      nextRunAt: '2026-07-28T21:00:00.000Z',
      lastRunAt: T.staleEdge,
      lastError: 'spawn refused: no session slots free',
    },
  }),

  [memoryTokens.id]: detail(memoryTokens, {
    content: {
      kind: 'memory',
      statement: memoryTokens.title,
      mechanism: memoryTokens.state.kind === 'memory' ? memoryTokens.state.mechanism : '',
      subjectScope: memoryTokens.state.kind === 'memory' ? memoryTokens.state.subjectScope : '',
      doesNotEstablish: memoryTokens.state.kind === 'memory' ? memoryTokens.state.doesNotEstablish : '',
      measuredAt: T.old,
    },
    connections: {
      // Holder-side edges arrive INCOMING on the memory: this is the "who
      // remembers this" list the detail surface draws.
      incoming: [
        {
          type: 'remembers',
          direction: 'incoming',
          label: 'remembered by',
          edges: [edge('edge-remembers-1', 'remembers', teamMemberForge, memoryTokens, forge)],
        },
      ],
      outgoing: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [memoryDisputed.id]: detail(memoryDisputed, {
    content: {
      kind: 'memory',
      statement: memoryDisputed.title,
      mechanism: memoryDisputed.state.kind === 'memory' ? memoryDisputed.state.mechanism : '',
      subjectScope: memoryDisputed.state.kind === 'memory' ? memoryDisputed.state.subjectScope : '',
      doesNotEstablish: memoryDisputed.state.kind === 'memory' ? memoryDisputed.state.doesNotEstablish : '',
      measuredAt: T.old,
    },
    connections: {
      incoming: [
        {
          type: 'remembers',
          direction: 'incoming',
          label: 'remembered by',
          edges: [edge('edge-remembers-2', 'remembers', teamMemberForge, memoryDisputed, forge)],
        },
      ],
      outgoing: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [memorySuperseded.id]: detail(memorySuperseded, {
    content: {
      kind: 'memory',
      statement: memorySuperseded.title,
      mechanism: memorySuperseded.state.kind === 'memory' ? memorySuperseded.state.mechanism : '',
      subjectScope: memorySuperseded.state.kind === 'memory' ? memorySuperseded.state.subjectScope : '',
      doesNotEstablish: memorySuperseded.state.kind === 'memory' ? memorySuperseded.state.doesNotEstablish : '',
      measuredAt: T.older,
    },
    connections: {
      incoming: [
        {
          type: 'remembers',
          direction: 'incoming',
          label: 'remembered by',
          edges: [edge('edge-remembers-3', 'remembers', teamMemberForge, memorySuperseded, forge)],
        },
        // The mark that makes it superseded, from the successor's side.
        {
          type: 'supersedes',
          direction: 'incoming',
          label: 'superseded by',
          edges: [edge('edge-supersedes-1', 'supersedes', memoryTokens, memorySuperseded, forge)],
        },
      ],
      outgoing: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [prTransplant.id]: detail(prTransplant, {
    content: { kind: 'pull_request', diffStat: { additions: 1240, deletions: 86 }, checks: 'green' },
  }),

  [commitFoundation.id]: detail(commitFoundation, {
    content: { kind: 'commit', filesChanged: 21 },
    connections: {
      // 082 provenance: the commit was produced IN the live session.
      outgoing: [{ type: 'authored_from', direction: 'outgoing', label: 'made during', edges: [
        edge('edge-authored-from-1', 'authored_from', snap(commitFoundation), snap(sessionLive), forge),
      ] }],
      incoming: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [fileScreenshot.id]: detail(fileScreenshot, {
    content: { kind: 'file', downloadUrl: '/v2/files/file-gate-shot' },
  }),

  [spellDeploy.id]: detail(spellDeploy, {
    content: { kind: 'spell', body: 'bun run build && bun run preview' },
  }),

  [skillReview.id]: detail(skillReview, {
    content: { kind: 'skill', body: 'Attack the diff for duplication, kind-branching, floor violations.' },
  }),

  [sessionStale.id]: detail(sessionStale, {
    content: {
      kind: 'work_session',
      nodeId: 'node-local',
      launchProjectId: 'proj-tm8ui',
      workingOn: [taskUuidTitle],
      transcriptDoc: null,
    },
    hierarchy: hierarchy(taskUuidTitle, [], [channelDesign, taskUuidTitle]),
    connections: {
      outgoing: [
        { type: 'relates_to', direction: 'outgoing', label: 'ran as', edges: [sessionTeammateEdges.scout] },
      ],
      incoming: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  /*
   * AN ENDED SESSION WITH A DETAIL — HANDOVER-SessionAnatomy.md §8 F1.
   *
   * `sessionStale` was the ONLY work_session with a detail arm, and stale is the
   * one ended-ish state whose canvas is NOT the exited fallback. So the exited
   * canvas — the verdict word, the exit facts line, Resume, and now the
   * post-mortem — could not be opened on the fixture seam at all. Its `state`
   * already carries both timestamps (`T.older` → `T.old`), which is what makes
   * `ran … · ended …` a real line here rather than the "duration not recorded"
   * degradation.
   *
   * `sessionFailed` gets one too (F2), and it is NOT redundant: the verdict
   * `presentSession` hands the canvas is `not-running` for BOTH, and the fork
   * between "exited" and "failed" is read off the DETAIL's own
   * `state.status`. Without a failed detail there is no way to reach the
   * failed interior at all — from a test or from the app — which is exactly
   * how D3 survived this long.
   */
  [sessionExited.id]: detail(sessionExited, {
    content: {
      kind: 'work_session',
      nodeId: 'node-local',
      launchProjectId: 'proj-tm8ui',
      workingOn: [taskGuideLines],
      transcriptDoc: null,
    },
    hierarchy: hierarchy(taskGuideLines, [], [channelDesign, taskGuideLines]),
    connections: { outgoing: [], incoming: [], unresolvedHardDependencyCount: 0 },
  }),

  [sessionFailed.id]: detail(sessionFailed, {
    content: {
      kind: 'work_session',
      nodeId: 'node-local',
      launchProjectId: 'proj-tm8ui',
      workingOn: [taskTombstone],
      transcriptDoc: null,
    },
    hierarchy: hierarchy(taskTombstone, [], [taskTombstone]),
    connections: { outgoing: [], incoming: [], unresolvedHardDependencyCount: 0 },
  }),

  [teamMemberScout.id]: detail(teamMemberScout, {
    content: {
      kind: 'team_member',
      identity: 'You sweep fixtures and review diffs.',
      memories: [],
      capabilities: { canSpawnSessions: true },
      commandPermissions: { bash: 'ask' },
      equipped: [skillReview],
      work: [],
    },
    connections: {
      // The capacity read from the teammate's side: which sessions ran as it.
      incoming: [
        { type: 'relates_to', direction: 'incoming', label: 'sessions', edges: [sessionTeammateEdges.scout] },
      ],
      outgoing: [],
      unresolvedHardDependencyCount: 0,
    },
  }),

  [messageAgentNullProvenance.id]: detail(messageAgentNullProvenance, {
    content: {
      kind: 'message',
      body: 'Kit primitives extracted from T0-1/T0-3/T0-4; tokens byte-equality test guards the transplant.',
      mentions: [],
      attachments: [],
    },
    hierarchy: hierarchy(channelDesign, [], [channelDesign]),
  }),

  [collectionInbox.id]: detail(collectionInbox, {
    content: { kind: 'collection', description: 'Hand-picked triage queue.', items: [taskBlocked, prTransplant, messageInThread] },
  }),

  [collectionEmpty.id]: detail(collectionEmpty, {
    content: { kind: 'collection', description: 'Nothing parked right now.', items: [] },
  }),

  [projectTm8Ui.id]: detail(projectTm8Ui, {
    content: { kind: 'project', projectId: 'proj-tm8ui', repoUrl: 'https://github.com/subhang/tm8', materializedVersion: 12 },
  }),

  [profileHouseStyle.id]: detail(profileHouseStyle, {
    content: {
      kind: 'interaction_profile',
      status: 'active',
      templateKey: 'house-style',
      templateVersion: 2,
      resolvedHash: 'sha256:2f7c1a9e',
      generatedByTeamMemberId: teamMemberForge.id,
    },
  }),

  [toolFixture.id]: detail(toolFixture, {content: {kind: 'tool', definition: fixtureToolDefinition}, capabilities: CAPS_READONLY}),

  [mcpCalendar.id]: detail(mcpCalendar, {
    content: { kind: 'mcp_server', definition: fixtureMcpDefinition },
    capabilities: CAPS_READONLY,
  }),

  [designCheckout.id]: detail(designCheckout, {
    content: { kind: 'craft', description: 'The new checkout, page by page.', pages: [] },
  }),

  [credentialTeamKey.id]: detail(credentialTeamKey, {
    content: { kind: 'credential', provider: 'anthropic', shape: 'api_key', visibility: 'public', status: 'active', ownerAccountId: null },
  }),

  [labelBug.id]: detail(labelBug, {
    content: { kind: 'label', name: 'bug', colour: LABEL_DEFAULT_COLOUR, description: 'Something is broken', archivedAt: null },
  }),

  [styleMidnight.id]: detail(styleMidnight, {
    content: {
      kind: 'style',
      description: 'The dark house style',
      doc: { schemaVersion: 1, foundation: 'builtin:atelier-dark', vars: {}, css: null },
      resolvedHash: null,
      pushedBy: ada.id,
      pushedAt: '2026-10-02T09:00:00.000Z',
      sourceOwnerIdentityId: 'fixture-identity-ada',
      tags: ['dark'],
    },
    // Read-only by construction (284): new versions arrive only by push.
    capabilities: CAPS_READONLY,
  }),

  [customRitual.id]: detail(customRitual, {
    content: { kind: 'c:ritual', fields: { cadence: 'daily', hour: 9, active: true, notes: null } },
  }),

  /*
   * The scene is REAL Excalidraw element JSON, not a placeholder: the panel
   * hands `elements` straight to the library with no translation, so a fixture
   * carrying an invented shape would render a canvas that cannot exist and
   * would hide exactly the bugs a fixture is for. Two boxes and an arrow —
   * the smallest thing that is recognisably a drawing.
   *
   * NO COLOURS. Excalidraw stores element colours as raw hex — that is its
   * format, not this app's palette, and there is no tm8 token that could
   * legitimately stand in for a persisted `strokeColor`. They are simply left
   * out: they are optional members the library defaults, nothing here asserts
   * them, and including them would put raw hex in `src/` for no gain (§14).
   */
  // A form's content is its whole question set, in order, with settings at
  // their defaults except the ones the form chose (FORMS-DESIGN §3).
  ...Object.fromEntries(FORM_FIXTURE_FORMS.map((f) => [
    f.id,
    detail(formSummaries.find((s) => s.id === f.id)!, { content: { kind: 'form', ...f.content } }),
  ])),
  [storyAsAnEntity.id]: detail(storyAsAnEntity, {
    content: { kind: 'story', description: STORY_FIXTURE.description, page: STORY_FIXTURE.page },
  }),
  [drawingLoginFlow.id]: detail(drawingLoginFlow, {
    content: {
      kind: 'drawing',
      format: 'excalidraw',
      elements: [
        {
          id: 'fx-box-form', type: 'rectangle', x: 40, y: 60, width: 180, height: 100,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 101, version: 4, versionNonce: 991, isDeleted: false, groupIds: [],
        },
        {
          id: 'fx-box-home', type: 'rectangle', x: 340, y: 60, width: 180, height: 100,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 102, version: 4, versionNonce: 992, isDeleted: false, groupIds: [],
        },
        {
          id: 'fx-arrow', type: 'arrow', x: 230, y: 110, width: 100, height: 0,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 103, version: 3, versionNonce: 993, isDeleted: false, groupIds: [],
          points: [[0, 0], [100, 0]],
        },
        {
          id: 'fx-label-form', type: 'text', x: 70, y: 100, width: 120, height: 25,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 104, version: 2, versionNonce: 994, isDeleted: false, groupIds: [],
          text: 'Sign in', fontSize: 20, fontFamily: 1, textAlign: 'left', verticalAlign: 'top',
        },
        {
          id: 'fx-label-home', type: 'text', x: 380, y: 100, width: 120, height: 25,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 105, version: 2, versionNonce: 995, isDeleted: false, groupIds: [],
          text: 'Home', fontSize: 20, fontFamily: 1, textAlign: 'left', verticalAlign: 'top',
        },
        {
          id: 'fx-note', type: 'text', x: 40, y: 200, width: 400, height: 22,
          angle: 0, fillStyle: 'solid',
          strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
          seed: 106, version: 2, versionNonce: 996, isDeleted: false, groupIds: [],
          text: 'on success only', fontSize: 16, fontFamily: 1, textAlign: 'left', verticalAlign: 'top',
        },
      ],
      appState: { gridSize: null },
      // Always empty in phase 1 — the doors refuse a non-empty files map.
      files: {},
    },
  }),

  [artifactPulseBoard.id]: detail(artifactPulseBoard, {
    content: {
      kind: 'artifact',
      description: 'A one-page dashboard: build state, open lanes and the merge queue at a glance.',
      currentRevisionNumber: 3,
      entrypoint: 'index.html',
      manifestSha256: '9b3f2a10c4d5e6f7a8b9c0d1e2f30415263748596a7b8c9d0e1f2a3b4c5d6e7f',
      fileCount: 1,
      totalSizeBytes: 4096,
    },
  }),

  /*
   * ONE CONTAINER DETAIL PER STATUS — nine of them, spread in below.
   *
   * Nine rather than one because the panel's whole job on this kind is to say
   * WHAT STATE THE MACHINE IS IN and which verbs that state permits, so a
   * single `running` fixture would leave eight of the nine renderings
   * unexercised — including `destroyed`, where the row is soft-deleted, and
   * `failed`, where an error string has to reach the reader.
   *
   * `capabilities` is DERIVED per row by `containerCapsFor`, never written out,
   * so the fixture states lane B's rule rather than a transcription of it.
   */
  ...Object.fromEntries(
    containerFixtures.map((row) => {
      const status = (row.state as { status: ContainerStatus }).status;
      return [row.id, detail(row, {
        capabilities: containerCapsFor(status),
        content: {
          kind: 'container',
          image: 'ghcr.io/tm8/shell:1',
          spec: {
            profile: 'shell',
            image: 'ghcr.io/tm8/shell:1',
            cpus: 2,
            memMiB: 4096,
            diskMiB: 20480,
            /* READ FLAVOUR — `{ guest, ro }` and no host path (AMENDMENT 1,
               ruling R5). A mount cannot be round-tripped: the create sheet
               may SEND a host path, nothing ever reads one back. */
            mounts: [{ guest: '/workspace', ro: false }],
            env: { TM8_SPACE: 'fixture' },
            ports: [],
            network: { preset: 'balanced', allow: ['github.com'] },
            surfaces: { terminal: { enabled: true } },
            labels: { 'tm8.container': row.id, 'tm8.space': FIXTURE_SPACE_ID },
          },
          lifecycle: {
            ephemeral: status !== 'stopped',
            ttlSeconds: null,
            idleHibernateSeconds: null,
            graceSeconds: 600,
            snapshotOnStop: false,
          },
          /* `screen` IS DELIBERATELY ABSENT on every row. `surfaceDetail` is a
             `Partial<Record<…>>`, so a body reading `surfaceDetail.screen`
             without a guard breaks here in jsdom rather than on a real
             container that has no screen. */
          surfaceDetail: { terminal: { live: status === 'running' } },
          error: status === 'failed'
            ? 'provider "fake" refused: no image satisfies profile shell at isolation microvm'
            : null,
          usage: status === 'running' ? { cpuPct: 12, memMiB: 812, diskMiB: 2048 } : null,
          exposed: [],
        },
      })] as const;
    }),
  ),
};
