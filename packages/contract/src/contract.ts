/**
 * @tm8/contract — DTO + command types. THE LAW.
 *
 * §1 of this file is a near-verbatim transcription of the Collab V2 UI's
 * `types/contract.ts` (vendored at docs/history/collab-v2/ui-snapshot/ui-types-contract.ts.txt),
 * itself transcribed from docs/history/collab-v2/UI-DATA-CONTRACT.md. Keep the diff
 * against that snapshot ~zero so the W3 UI transplant is mechanical.
 *
 * §2 is the tm8 extension block (docs/architecture/03-ENTITY-GRAPH-DELTAS):
 * `work_session` + `collection` core kinds, custom (`c:*`) kinds, and the
 * `execution.*` operation family (R16). Extensions are additive — they widen
 * unions, never reshape inherited members.
 *
 * Zod schemas for every shape live in ./schemas.ts, compile-bound to these
 * types. Recursive DTOs (EntitySummary, MessageView, NavChannelNode) make full
 * z.infer impossible, so the types here are the declaration and the schemas
 * are constrained to them — drift fails the build.
 */

import type { EffectiveSkills, SkillReference } from './skill-reference.js';
import type { McpSelection, McpServerEntity } from './mcp.js';
import type { ToolEntity, ToolRun } from './tools.js';
import type { EntityLabelsPatch, LabelEntity } from './labels.js';
import type { LoopAction, LoopConcurrency } from './loops.js';
import type { OperationName } from './catalog.js';
import type { FormQuestionRow, FormSectionRow, FormSettings, FormStatus } from './forms.js';
import type { RelevanceLevel } from './launch-suggest.js';
import type { ArchitectureFindingCode } from './architecture.js';
import type { CoherenceCode, CoherenceFinding } from './orchestration.js';
import type { EntityHeaderView, HeaderTextInput } from './selection-header.js';
import type { EntityContextStory, StoryContent, StoryState } from './story.js';
import type { CraftContent, CraftState, EntityContextCraftApproval, EntityContextCraftPage } from './craft.js';
import type { CraftPageRole } from './craft-product.js';
import type { LaunchModelEffort } from './launch-models.js';
import type { WorkspacePrompt, WorkspaceSummary, WorkspaceSummaryCauseKind, WorkspaceWindowCap } from './workspace-bridge.js';
import type { TaskProgress } from './progress.js';
import type { ResolvedStyle, StyleClamp, StyleDoc, StyleWarning } from './style.js';

// ===========================================================================
// §1 — Inherited contract (UI snapshot, near-verbatim)
// ===========================================================================

export type EntityId = string;
export type SpaceId = string;
export type Cursor = string;

/** tm8: the inherited 11 kinds + the two promoted core kinds (03 §1). */
export type CoreEntityKind =
  | 'channel' | 'task' | 'message' | 'member' | 'team_member'
  | 'doc' | 'file' | 'spell' | 'skill' | 'pull_request' | 'commit'
  | 'work_session' | 'collection' | 'project' | 'interaction_profile'
  | 'voice_channel'
  | 'memory'
  | 'artifact'
  | 'worktree'
  | 'loop'
  // Craft P1 (2026-08-16, rulings R1-R3 on task 01a00a0b): the general
  // diagram/flow primitive. ONE ROW holds vertices AND edges — a lean,
  // self-contained blueprint; referenced entities stay outside, the flow
  // between them lives inside the row. Content-discriminated `graphType`
  // ('entity' = orchestratable blueprint, 'mermaid' = durable diagram source,
  // 'architecture' = one map in four views, more later). It never writes real
  // public.edges while being crafted.
  | 'graph'
  // Chat as an Entity (2026-09-03, migration 176). A conversation with a
  // teammate is the ANCHOR of its own transcript, a spawn parent, and an
  // `authored_from` destination — everything a work session already was, which
  // is the whole point (ruling R-B). It is deliberately NOT creatable through
  // `entities.create`: `chat.start` is the only door, because a chat is born
  // with a runtime binding (teammate, model, working directory) that a generic
  // create could not supply.
  | 'chat'
  // Containers (TM8-CONTAINERS-DESIGN §3.1, migration 177): a machine an
  // agent runs IN or drives. It is an entity so hierarchy, edges, messages
  // and attention all work on it for free; the RUNTIME behind it is not.
  | 'container'
  // Drawings (migration 194, 2026-09-17): a hand-drawn canvas as an entity.
  // The scene is Excalidraw's own three parts — elements, appState, files —
  // and `format` is a SLUG, not a closed list, so a second canvas format
  // later costs no migration (135's R3 lesson). Phase 1 is single-writer and
  // refuses embedded images; both are rulings, not omissions.
  | 'drawing'
  // Forms (migration 209, FORMS-DESIGN v3): a question set an agent asks a
  // human, with validated, revisioned responses delivered back to the
  // requesting session. Born only from `forms.create` (W1).
  | 'form'
  // Space credentials (W10a, doc 13): the same-id entity of a
  // space_credentials row. Born only from credentials.space.create or a
  // login start, under a SQL guard; never moved, deleted or restored through
  // the generic doors. The secret, hint and vendor login are never on it.
  | 'credential'
  // Space links (migrations 250/251, Phase 1b W6): a home space's link to a
  // target space. Every home member sees the link; each member's stored
  // session for the target is their own sealed row. Born only from
  // `spaceLinks.add`.
  | 'space_link'
  // A remote tm8 server a space link points at (W8). Registered with W6's kinds.
  | 'server'
  // Stories (migration 283, 2026-10-02): a title, a description and a status;
  // things put in by hand as `contains` edges are its roots, and everything
  // connected to them follows. Progress and the page are computed at read
  // time, never stored. See ./story.ts.
  | 'story'
  // Space styles (migration 284, styles spec 01a0fc22 v8 §3.3): a published,
  // READ-ONLY theme in a space. Born and re-versioned only by `styles.push`;
  // `entities.create`/`entities.patch` refuse it. Personal styles are NOT
  // entities (they live in `personal_styles`, owner-only).
  | 'style' | 'mcp_server' | 'tool'
  // Crafts (migration 304 as `design`, renamed by 322 on 2026-10-10): an ordered set of
  // PAGES, each any entity, held as ordered `contains` edges. See ./craft.ts.
  | 'craft'
  // Bridges (migration 395, BRIDGE-ENTITY-DESIGN §3.1): one provider
  // conversation bound to one chat, session or channel. Born only from
  // `bridges.create`; ended only by `bridges.remove`. See ./bridges.ts.
  | 'bridge'
  // Labels (migration 410, BRIDGE-ENTITY-DESIGN §3.8): a flat, space-level
  // name/colour/description. Born only from `labels.create`; entities carry
  // label ids on the envelope (`EntitySummary.labels`). See ./labels.ts.
  | 'label';

/** A credential entity's visibility (W10a): who may launch on it. */
export type CredentialVisibility = 'private' | 'public';

/** tm8: runtime-registered custom kinds are namespaced (T-L4). */
export type CustomEntityKind = `c:${string}`;

export type EntityKind = CoreEntityKind | CustomEntityKind;

export type WorkStatus = 'open' | 'pulled' | 'working' | 'in_review'
  | 'done' | 'blocked' | 'cancelled';

/**
 * The four lifecycle buckets every status maps to. CLOSED FOREVER.
 *
 * Statuses are open and (from a later phase) user-defined; a workflow may name
 * as many as it likes. This union is the ONLY status concept anything outside
 * a workflow may read — tabs, filters, rollups and "is it finished" all branch
 * on the category, never on a status NAME. That asymmetry is the whole point:
 * a space that renames `in_review` to `Awaiting Sign-off` must not break a
 * single caller, and a space that invents `Triaging` must land somewhere the
 * product already understands.
 *
 * `cancelled` is deliberately its own arm rather than a flavour of `done`.
 * Abandoned work and finished work are the same thing only to a progress bar;
 * to a person reading a list they are opposites, and folding them lost that.
 *
 * ARCHIVED IS NOT HERE, and never will be. Archival is `deletedAt` — an
 * orthogonal axis an entity carries ACROSS a status, not a status it occupies.
 * The existing `LifecycleTier` (`open`/`done`/`archived`) is this abstraction
 * built wrong, mixing the two axes into one three-valued field.
 */
export type StatusCategory = 'to_do' | 'in_progress' | 'done' | 'cancelled';

export type Visibility = 'space' | 'restricted';

export interface ActorSummary {
  id: EntityId;
  /**
   * `work_session` joined 2026-08-05: most `working_on` edges are sourced from
   * a RUN, not a person, and the two-value union forced the resolver to mint
   * them as `{kind:'member', displayName:'Member'}` — a false human. A
   * session-sourced actor now resolves to its PERSONA (kind `team_member`,
   * plus `via`) when `participates_in` names one, and is otherwise typed as
   * what it is. The ONE deliberate non-additive change in the board/people
   * wave; adjudicated twice independently.
   */
  kind: 'member' | 'team_member' | 'work_session' | 'bridge';
  displayName: string;
  avatar?: string | null;
  role?: string | null;
  ownerMemberId?: EntityId;       // present for a team_member
  isAgent: boolean;
  /**
   * Present when this actor was RESOLVED THROUGH a work_session: the summary
   * is the persona, and `via.sessionId` is the run it acted through. Additive;
   * a consumer that ignores it renders the persona and is still truthful.
   */
  via?: {
    sessionId?: EntityId;
    /**
     * Bridges (395, design §3.7) — the second deliberate non-additive change,
     * for the same reason as `work_session`: a linked participant's message is
     * `{kind:'member', via:{bridgeId}}`; a guest's is `{kind:'bridge', id:
     * <bridge>, via:{bridgeId, participant}}`. No member is invented for a
     * stranger. A consumer that ignores `via` still renders a true author.
     */
    bridgeId?: EntityId;
    participant?: { displayName: string; avatar?: string | null };
  };
  /**
   * Present only when the membership behind this actor has ENDED (migration
   * 232): a `member` who left or was removed, or a `team_member` whose owner
   * did. The actor and everything they authored still render; the client adds
   * "(left)". Absent means active. Additive.
   */
  memberStatus?: 'left' | 'removed';
}

export interface EntityCounters {
  likes: number;
  dislikes: number;
  stars: number;
  points: number;
  messages: number;
  /** Author-kind split (112); optional while older counter events replay. */
  humanMessages?: number;
  agentMessages?: number;
  /**
   * Attached docs / held memories (108), ADDITIVE and OPTIONAL: a rolling
   * node that predates the columns omits them and a client renders NOTHING —
   * absence is not zero, it is "this server never counted". Zero also
   * renders nothing on a tile: a count badge exists to say something is
   * there. Trigger-owned like every counter; RPCs never write them.
   */
  docs?: number;
  memories?: number;
  /**
   * Tracked pull requests / attached artifacts / attached drawings (329),
   * under the same additive-optional law as `docs`/`memories`.
   */
  prs?: number;
  artifacts?: number;
  drawings?: number;
  /** Work sessions this entity launched (`launched_by`, 331), same law. */
  sessions?: number;
  /** Server-computed from the caller's reaction edge — always present (DEV-10). */
  viewerReaction: 'like' | 'dislike' | 'star' | null;
}

export interface EntitySummary {
  id: EntityId;
  spaceId: SpaceId;
  kind: EntityKind;
  title: string;                  // kind-specific display title, never an ID
  excerpt?: string;
  parentId: EntityId | null;
  position: number;
  visibility: Visibility;
  version: number;
  activityAt: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  createdBy: ActorSummary;
  counters: EntityCounters;
  state: EntityState;             // discriminator-specific Z1/Z2 fields
  badges: EntityBadges;
  /**
   * What the RPCs will actually permit on this row — the SAME fact
   * `EntityDetail` carries, projected onto the summary so a TILE can reach it.
   *
   * ## Why the summary needs it at all
   *
   * Every capability-gated row action resolves through `capabilityGate`, which
   * refuses whenever capabilities are absent ("absent ⇒ not permitted", and
   * that rule is correct — an optimistic all-true would claim a permission
   * nobody granted). But a list row is an `EntitySummary`, and capabilities
   * lived only on `EntityDetail`, so the client's only source was the detail
   * cache. A freshly-paged row is not in that cache, so on a collapsed tile
   * EVERY such verb — Run, Archive, Collections — sat permanently refused, and
   * the only thing that asked for a detail was the EXPANDED strip. The verb
   * was drawn, and dead, and the honest refusal made it look deliberate.
   *
   * This is the `badges.workingActors` / `LinkedPullRequestBadge` ruling again,
   * for the same reason: a fact that arrives WITH the row it describes has no
   * hydration lottery. Any tile that renders at all can gate honestly.
   *
   * ## Why it costs nothing
   *
   * `capabilitiesOf` is a pure function of the entity row the summary is
   * already assembled from — kind, liveness and work_status, nothing else. It
   * adds no query and cannot introduce an N+1, and because it reads only a row
   * that already cleared RLS it cannot widen what a viewer sees.
   *
   * ## OPTIONAL, deliberately
   *
   * Additive like `docs`/`memories`/`assignments` and under the same law: a
   * rolling node that predates this omits the key, and ABSENCE IS NOT A
   * VERDICT — it means "this server never told us", which the client already
   * renders as `CheckingPermission`, i.e. exactly today's behaviour. Required
   * here would make an older node's every list read fail `.strict()` parsing,
   * turning a missing affordance into a blank panel.
   */
  capabilities?: EntityCapabilities;
  /**
   * Live direct-child count (`parent_id`, not deleted) — the TRUE number a
   * list tile's child subscript draws, where the rows on screen may be one
   * page and one status tab of them (task 01a14b92). Optional for the same
   * rolling-node reason as `capabilities`: absent = never counted, and the
   * tile falls back to the children it has loaded.
   */
  childCount?: number;
  /**
   * Which of the four lifecycle buckets this entity currently sits in —
   * denormalized from its status onto the envelope, because this is the
   * predicate every tab, filter and rollup reads.
   *
   * ## OPTIONAL, and what ABSENCE means
   *
   * Absent means **this entity has no status** — not "unknown", not "to do".
   * Today only `task` rows carry one, so a doc, a channel and a commit all
   * omit the key, and that is the honest report: they have no position in any
   * workflow to project. A later phase gives every kind a workflow and the
   * field becomes near-universal; until then a defaulted `'to_do'` would put
   * twenty kinds into a bucket nobody put them in.
   *
   * It is also optional for the rolling-node reason `capabilities` is: a node
   * that predates the column omits the key, and `.strict()` parsing must keep
   * accepting that rather than turning an older server's every list read into
   * a parse failure.
   *
   * ## Why it rides the SUMMARY
   *
   * Same ruling as `capabilities` and `badges.workingActors`: a fact that
   * arrives WITH the row it describes has no hydration lottery. A category tab
   * that had to wait for a detail read would be wrong on every collapsed tile.
   */
  category?: StatusCategory;
  /**
   * The label ids this entity carries (410, `entities.labels`), in the order
   * they were added. IDS, not names: a label is renamed in one place. Resolve
   * them with `labels.list` (an archived label is still a valid id here).
   *
   * OPTIONAL and spread-when-non-empty: absent means no labels, which is also
   * what a node that predates the column reports.
   */
  labels?: EntityId[];
}

/** Provenance for one task's current `assigned_to` edge. */
export interface TaskAssignment {
  assignee: ActorSummary;
  assignedBy: ActorSummary | null;
  assignedAt: string;
}

export type CoreEntityState =
  | McpServerEntity
  | ToolEntity
  | LabelEntity
  | { kind: 'task'; status: WorkStatus; priority: 'low'|'medium'|'high'|'urgent';
      axes: Record<string, string>; dueDate?: string | null; startDate?: string | null;
      assignees: ActorSummary[];
      /** Additive: absent on payloads produced before assignment provenance shipped. */
      assignments?: TaskAssignment[];
      acceptance: { total: number; completed: number };
      /** 307: points-weighted subtree progress; additive, absent on older payloads. */
      progress?: TaskProgress;
      /**
       * 082's opt-in completion gate, ADDITIVE and OPTIONAL. 'pr_merged'
       * means `complete` will REFUSE while a tracked PR is unmerged or
       * CI-red — projected so the UI can say that on the button
       * (DisabledWithReason) instead of drawing a verb that bounces.
       * Absent ⇒ an older node; render nothing, assume nothing.
       */
      completionGate?: 'none' | 'pr_merged' }
  | { kind: 'channel'; topic: string; members: ActorSummary[]; unreadCount: number;
      workingAgentCount: number }
  | { kind: 'doc'; format: 'markdown'|'mermaid'|'excalidraw'; childCount: number }
  | { kind: 'message'; anchorId: EntityId; rootMessageId: EntityId | null; author: ActorSummary;
      messageBatchId: string | null; editedAt?: string | null; redactedAt?: string | null }
  | { kind: 'member'; role: 'owner'|'admin'|'member'; score: number; taskDoneCount: number;
      /** 232: present only when this membership has ended. Absent means active. Additive. */
      memberStatus?: 'left' | 'removed' }
  /* `defaultProfileId` is the teammate's own `defaults_to_profile` target, and
     it is ADDITIVE and OPTIONAL like `model`/`agentTool` above.

     IT EXISTS SO THAT READING IT IS NOT A REQUEST. Every consumer that wants a
     teammate's default profile has the teammate row already; before this field
     the only way to answer was `entities.connections(teammate.id)`, once per
     teammate, and a launch picker wants the answer for ALL of them. That made
     it an N+1 on the one read whose count scales with the space — measured at
     136 round trips and ~3s of a 3.9s workspace boot. The edge rides the batch
     edge query `loadRelations` already runs for the page, so this costs zero
     extra queries.

     ABSENT OR `null` MEANS THE TEAMMATE HAS NO DEFAULT OF ITS OWN — the space
     default applies. It never means "not loaded yet"; that distinction is the
     whole point of projecting it onto the row rather than resolving it later. */
  | { kind: 'team_member'; owner: ActorSummary; model?: string | null; agentTool?: string | null;
      liveWork?: LiveWork | null; defaultProfileId?: EntityId | null;
      /* `mode` and `permissionMode` are ADDITIVE and OPTIONAL. They project
         `team_members.mode` (CHECKed: worker | coordinator | coordinated-worker |
         coordinated-coordinator | dispatcher) and `team_members.permission_mode`
         (plain text, no CHECK) so a picker can filter teammates by role —
         "coordinators only" for an orchestrate chat — without a per-teammate
         round trip. `null` means the row has no value; ABSENT means an older
         node that does not project the column, and a consumer must treat the
         teammate as unfiltered rather than as a non-coordinator. */
      mode?: TeamMemberMode | null; permissionMode?: string | null;
      /** ADDITIVE and OPTIONAL: `team_members.avatar`. An image URL, or `bot:<job>` for a
          picked bot. The row carries it so a list can draw the pick; absent = older node. */
      avatar?: string | null }
  // `ciStatus`/`mergeState` are ADDITIVE and OPTIONAL (forge observer).
  // `null` means this node has no verdict — nothing has observed the pull
  // request yet, or the observer runs unauthenticated — and a consumer renders
  // NOTHING for it. `mergeState: 'unknown'` is the DIFFERENT claim that GitHub
  // said it was still computing the merge. Absence is not a verdict.
  | { kind: 'pull_request'; repository: string; number: number; state: string;
      url?: string; fetchedAt?: string | null; stale: boolean;
      /**
       * 306 (P0e): when tracking last ASKED the provider about this PR, whatever
       * it answered. `fetchedAt` is when facts last changed. `stale` is true
       * when it was never polled, or is open and unpolled for over an hour.
       */
      lastPolledAt?: string | null;
      ciStatus?: 'passing' | 'failing' | 'pending' | null;
      mergeState?: 'clean' | 'conflicted' | 'unknown' | null;
      /**
       * The PR's source branch, from the forge observer (103's `head_ref`),
       * ADDITIVE and OPTIONAL like the two facts above and under the same
       * law: `null` means the observer never told us, and a consumer renders
       * NOTHING for it. Carried on the summary because it is the mechanical
       * association key — a PR whose `headRef` equals a session's
       * `checkoutBranch` is that session's PR without anyone remembering to
       * link it (107), at LOWER confidence than authored_from/in_worktree.
       */
      headRef?: string | null;
      /**
       * The commit the branch was at when tm8 last read it. `ciStatus` is
       * about this commit and no other (474), and it is the one a merge names.
       */
      headSha?: string | null }
  /*
   * A commit mirror. `url`/`fetchedAt`/`stale` are here for the same reason the
   * pull request arm above carries them, and they were missing: the panel's
   * link-summary row reads `state.url` and `state.stale` for BOTH kinds, so a
   * commit could never render its `open ↗` link — although `public.commits.url`
   * held one — and could never show that it was unsynced. The reported bug's
   * own symptom was unobservable on the entity it was about.
   *
   * `stale` is required and not optional, matching the pull request arm: "we
   * have never fetched this" is a fact the projection always knows, and an
   * absent boolean would read as false, which is the one wrong answer.
   *
   * `author` is ADDITIVE ONLY and changes nothing on screen today — the panel's
   * DETAILS block renders from `content`, which already carries every column of
   * `public.commits`, so the author has always been visible there. It is
   * mirrored onto `state` for typed consumers, consistent with `message`, `sha`
   * and `committedAt`, which are duplicated from content for the same reason.
   */
  | { kind: 'commit'; repository: string; sha: string; message: string;
      committedAt?: string | null; author?: string | null;
      url?: string; fetchedAt?: string | null; stale: boolean }
  | { kind: 'file'; name: string; mimeType: string; sizeBytes: number }
  | { kind: 'spell'; description?: string; equipped: boolean }
  | ({ kind: 'skill'; description?: string; equipped: boolean; changedOnDisk: boolean } & SkillReference)
  // tm8 additions (03 §1) — see §2 for the enums.
  | { kind: 'work_session'; skills?: EffectiveSkills; status: WorkSessionStatus; agentTool: string | null;
      model: string | null; shareMode: WorkSessionShareMode;
      /**
       * OPTIONAL, AND ITS ABSENCE MEANS `owner` — the same degrade-to-the-old-
       * behaviour rule `sessionKind` states below. A node that predates 187, or
       * a payload cached before the column shipped, carries no value here, and
       * `owner` is exactly what every such session did.
       *
       * Never render a drive affordance on absence: "we do not know" must read
       * as "no" for a write capability.
       */
      driveMode?: WorkSessionDriveMode;
      /**
       * WHEN A HUMAN LAST SET THIS SESSION'S DIALS, OR null IF NOBODY HAS — 202.
       * Only `set_work_session_sharing` writes it.
       *
       * It matters only on an agent-launched session (`createdBy` a teammate).
       * There, 075 lets any active member act as the teammate, and while this is
       * null that arm still opens BOTH gates: every member may watch and type,
       * whatever the two dials above say. Once it is set the dials hold, for
       * every member. On a member-launched session the dials always held, and
       * this is bookkeeping.
       *
       * OPTIONAL: a pre-202 node omits it, and that node is enforcing the
       * null case for every session — so absence and null read the same way.
       */
      sharingSetAt?: string | null;
      startedAt: string | null; exitedAt: string | null;
      /**
       * THE BOOT, AS THE NODE RECORDS IT (task 01a182bb) — the last phase a
       * launch reached (`work_sessions.boot_phase`) and when it got there.
       * OPTIONAL: absent on a node that records no boot, and the launching
       * page then derives its phases from `status` alone.
       */
      bootPhase?: WorkSessionBootPhase;
      bootPhaseAt?: string;
      /**
       * WHAT KIND OF SESSION THIS IS — the discriminator that lets a client
       * tell a private credential login terminal from ordinary work (083), and
       * a vanilla shell from an agent (101).
       *
       * OPTIONAL, AND ITS ABSENCE IS LOAD-BEARING. A node that predates 083,
       * or a row hydrated from a payload cached before the column shipped,
       * carries no value here. Absence therefore means `agent` — the pre-083
       * behaviour — so a frozen server degrades to showing everything rather
       * than to showing nothing.
       *
       * Session lists hide credential and tool runs with a deny-list, NEVER AS
       * `=== 'agent'`. SQL surfaces test the positive (`session_kind =
       * 'agent'`, credential-catalog.ts:506) because the database column is
       * NOT NULL; TypeScript surfaces must test the INVERSE, because here the
       * field can be missing. `=== 'agent'` passes every test written against
       * fresh data and silently blanks the session list for anyone holding an
       * older payload.
       *
       * 101 IS THE CASE THAT COMMENT WAS WRITTEN FOR. `shell` — a vanilla
       * terminal with no agent attached — is a third value, and every
       * allow-list filter anywhere in the tree drops it while continuing to
       * pass every test.
       *
       * 101's header carries an audit of every SQL surface that branches on
       * this column, including the one that had to change. It does NOT
       * enumerate the TypeScript ones — those were checked and are deny-lists,
       * but "checked once" is not a list you can rely on. If you add a FOURTH
       * value, re-derive BOTH sides yourself; do not read either as covered.
       */
      sessionKind?: WorkSessionKind;
      /** The pinned tool run; PTY status is independent of its outcome. */
      toolRun?: ToolRun;
      /**
       * THE SESSION'S LANE FACTS (107) — "what am I working on, git-wise",
       * answerable from every list/tile read without a second fetch and
       * without requiring a worktree. Both ADDITIVE and OPTIONAL; a node
       * that predates 107 omits them and a consumer renders NO lane claim.
       *
       * `checkoutBranch` is the branch of the checkout the session works in,
       * captured at spawn and refreshed opportunistically. `null` is a
       * MEASURED absence — no repo (scratch), a detached HEAD, or a git read
       * that failed — and renders nothing, never a default.
       *
       * `workdirMode` is the honesty that goes WITH the branch: 'worktree'
       * means the branch is this session's own attributable lane; 'project'
       * means a SHARED checkout — the branch is not exclusively yours and
       * any terminal can move it; 'scratch' means no project repo at all.
       * It is projected as a fact rather than derived from the `in_worktree`
       * edge because the bounded graph page can miss an edge (the exact
       * defect the linked-PR index's badge pass exists to patch) — a mode
       * badge that flickers to 'shared' when an edge misses the page would
       * be a lie about attribution.
       */
      checkoutBranch?: string | null;
      workdirMode?: WorkSessionWorkdirMode;
      /**
       * WHY THIS SESSION ENDED (171). ADDITIVE and OPTIONAL, like the lane
       * facts above: a node that predates 171 omits them and a consumer
       * renders no ending claim.
       *
       * Until 171 the only ending facts a client could see were `status` and
       * `exitedAt`. That is how the 2026-08-22 11:04 incident hid: a deploy
       * SIGKILLed the server with four live agents, and all four were recorded
       * as ordinary exits. `exitCode` was NULL (it always is on that path) and
       * the `error` column — which did hold an accurate reason — is not on
       * this object at all. Four unexplained deaths were indistinguishable
       * from four clean finishes.
       *
       * `endedReason` is ONE PLAIN-ENGLISH SENTENCE, written for a person who
       * is not a developer: "Stopped by a server restart at 11:04." Never a
       * signal name, exit code, or stack trace. Render it verbatim.
       *
       * `endedKind` is the closed vocabulary for code to branch on. It exists
       * chiefly so `out_of_memory` stays RECOGNISABLE rather than folded in
       * with every other ending — under the standing policy, resource
       * exhaustion is the one involuntary death that is allowed to happen, so
       * it is the one a client must be able to single out. It is kernel
       * evidence (the cgroup `oom_kill` counter), not an inference from a
       * signal number.
       *
       * `null` on either is a MEASURED absence — a pre-171 row, or a session
       * that has not ended — and renders nothing, never a default. Both are
       * cleared when a session is resumed: the ending belonged to the run that
       * ended, not to the one now starting.
       */
      endedKind?: WorkSessionEndedKind | null;
      endedReason?: string | null;
      /**
       * IS THE WORK FINISHED (Spec D1 §3, migration 299) — a second field,
       * deliberately separate from `status`, which only says whether the
       * PROCESS is alive. `open` until `session complete` (with a receipt) or an
       * operator's Stop settles it; no process event — exit, crash, restart,
       * reaper, terminate — ever writes it. `completed` is a STATUS MARKER,
       * not a gate (owner ruling, 6 Oct): the session may keep messaging and
       * working, and resume or claiming a new task reopens it (logged,
       * `outcomeSource` names who reopened it). `stopped` reopens through resume.
       *
       * Additive: absent = a node that predates 299 (treat as `open`).
       */
      outcome?: WorkSessionOutcome;
      outcomeAt?: string | null;
      /** The actor (member or teammate) who completed or stopped it. */
      outcomeBy?: string | null;
      /** The close-out message `session complete` recorded. Only on `completed`. */
      receiptMessageId?: string | null;
      outcomeSource?: WorkSessionOutcomeSource | null;
      /** The operator's note when stopping ("Not needed any more"). */
      outcomeNote?: string | null;
      /**
       * Spec D1 R1 (301): tasks OFFERED to this session — handed to it and not
       * withdrawn — that it has never claimed. Not claims: no robot, no
       * `working_on`, until the session runs `task transition --claim`.
       */
      offeredTaskIds?: string[];
      /**
       * 330: the chat or session that launched this one — its `launched_by`
       * edge. Lineage is an edge, not `parentId` (a chat is not a session's
       * parent). Absent = a node that predates the field; null = launched by
       * a person, with no chat or session behind it.
       */
      launchedBy?: string | null;
      /**
       * WHO IS RUNNING THIS SESSION — the persona resolved through the
       * session's most recent `participates_in` edge, the SAME hop
       * `loadActors` attributes messages by. Carried on the summary so a
       * session row can name the teammate and the tool together without a
       * second graph read.
       *
       * ADDITIVE AND OPTIONAL, and its two absences are different claims.
       * A MISSING KEY is a node that predates this field. An explicit `null`
       * is a measured absence: a run with no participating team_member — a
       * human at a terminal, or a shell — for which a consumer renders the
       * tool alone and invents no persona.
       */
      teammate?: ActorSummary | null }
  | { kind: 'collection'; collectionType: string; itemCount: number }
  | { kind: 'project'; projectId: ProjectId; materializedVersion: number }
  | { kind: 'interaction_profile'; status: InteractionProfileStatus;
      currentDraftVersion: number; activeVersion: number | null;
      activeHash: string | null; retiredAt: string | null;
      /** The draft's surface choice, absent when the draft has no opinion. */
      initialContentSurface?: 'terminal' | 'chat' }
  /** Roster count is a live read from the ephemeral voice-participants store, never stored. */
  | { kind: 'voice_channel'; participantCount: number }
  /**
   * The scope fields ride in `state` so they arrive on EVERY summary read, in
   * the same payload as the title — a value cannot travel away from the
   * conditions that produced it. The statement itself is content; summaries
   * carry it through the excerpt.
   */
  | { kind: 'memory'; mechanism: string; subjectScope: string;
      doesNotEstablish: string; measuredAt: string | null }
  /** Publish drives version advancement; `revisionNumber` is the current bundle revision. */
  | { kind: 'artifact'; revisionNumber: number }
  /**
   * Semantic lifecycle only (forward-only: active → merged|abandoned → deleted).
   * Operational disk health (preparing/ready/missing/…) deliberately does NOT
   * appear here — it lives in `worktree_allocations`, which is not entity-backed
   * and never bumps the entity version (WORKTREE-DESIGN.md §3).
   */
  | { kind: 'worktree'; status: WorktreeStatus; branch: string; baseRef: string;
      baseCommitOid: string; projectId: ProjectId }
  /**
   * Scheduling state rides in `state` so a list can show "enabled, next at X"
   * without a second read. `teamMemberId: null` is MEANINGFUL — it means the
   * firing routes through the dispatcher rather than naming a runner.
   */
  | { kind: 'loop'; action: LoopAction; schedule: string; timezone: string; enabled: boolean;
      pausedUntil: string | null; teamMemberId: EntityId | null; toolId: EntityId | null;
      subjectId: EntityId | null; nextRunAt: string | null; lastRunAt: string | null;
      lastError: string | null }
  /**
   * Craft P1: enough for a list row — which type of graph, and how big. The
   * vertices and edges themselves are content, not state: a summary never
   * needs them and they can be large.
   */
  | { kind: 'graph'; graphType: string; nodeCount: number; edgeCount: number }
  /**
   * A drawing's row facts: which canvas format, and how big. The elements
   * themselves are content, never state — a list row never needs them and a
   * scene is the largest payload any kind carries.
   */
  | { kind: 'drawing'; format: string; elementCount: number }
  /**
   * A story's computed summary (283): roots, trail size, progress (ruled, by
   * task, rolled up over child stories), live sessions, pending attention,
   * last activity. Computed by `internal.story_summary` on BOTH read paths.
   */
  | StoryState
  /** A craft's page count and page kinds in order (304/322), `internal.craft_summary` on BOTH read paths. */
  | CraftState
  /** A form's row facts (209): where it is in its lifecycle, and how long. */
  | { kind: 'form'; status: FormStatus; questionCount: number }
  /** A space credential's row facts (W10a). Never the secret, hint or login. */
  | { kind: 'credential'; provider: string; shape: string; visibility: CredentialVisibility;
      status: string; ownerAccountId: string | null }
  /**
   * Space links (250, W6): no row facts on the entity. A link's target and
   * every member's status are `spaceLinks.list`'s answer, never a list row's —
   * a join here would widen the shared entity read for a settings screen.
   * `server` has no detail row until W8.
   */
  | { kind: 'space_link' }
  | { kind: 'server' }
  /** A bridge's facts (395): state and content are the same derived view. */
  | ({ kind: 'bridge' } & import('./bridges.js').BridgeFacts)
  /**
   * A space style's row facts (284, spec §4.3). The FULL document rides on the
   * state on purpose (sign-off decision): `entity.upsert` after a push is how
   * every viewer on the style repaints, and carrying the doc means no fetch.
   * A doc is bounded (≤ 200 vars of ≤ 512 chars, css ≤ 16 KiB).
   */
  | { kind: 'style'; doc: StyleDoc; resolvedHash: string | null; pushedBy: EntityId;
      pushedAt: string; sourceOwnerIdentityId: string; tags: string[] }
  /**
   * A chat's row facts (176). Everything here answers a question a list row
   * asks — who is it with, what is it running, is it busy — without a second
   * read, which is the same rule `capabilities` and `category` ride on.
   *
   * `runtimeState` is the DURABLE claim about the headless child: 'cold' means
   * one has never started, 'live' that a node holds it, 'stopped' that the next
   * turn takes the lazy-resume path. `turnState` is the QUEUE, which is a
   * different fact: a chat can be 'stopped' with a queued turn waiting, and
   * that pair is exactly what "the node restarted, your message is still
   * coming" looks like. Neither is derivable from the other.
   */
  | { kind: 'chat'; teammateId: EntityId; model: string; provider: string; agentTool: string;
      mode: ChatMode; workdirMode: ChatWorkdirMode; projectId: EntityId | null;
      credentialSelection?: ChatCredentialSelection;
      credentialIntent?: import('./chat-runtime.js').ChatCredentialIntent;
      reasoningEffort?: import('./launch-models.js').LaunchModelEffort | null;
      configRevision?: number;
      runtime?: import('./chat-runtime.js').ChatRuntimeState;
      runtimeState: 'cold' | 'live' | 'stopped';
      turnState: 'idle' | 'queued' | 'running';
      turnCount: number; lastTurnAt: string | null;
      /**
       * The thread's LAST KNOWN context reading (Chat Context): the newest
       * main-thread request's occupancy, persisted in `chats.context` as the
       * runtime reports it, so a reload or a cold chat still has a number.
       * The live value rides the `chat.context` frame. Null when never read;
       * absent from an older server.
       */
      context?: SessionTranscriptContext | null;
      /**
       * What the chat is ABOUT — its `about` edge's target, with the kind and
       * title a list tile needs to draw it (entity chat §3.6). Batched per
       * page by the server (`loadChatSubjects`), so the Chats list shows each
       * chat's subject without a read per row.
       *
       * `null` means NO SUBJECT (a bare Home chat, or a subject the reader
       * cannot see or that was deleted). ABSENT means the answering door did
       * not compute it — a client must not read absence as "no subject".
       */
      about?: { id: EntityId; kind: EntityKind; title: string } | null;
      /**
       * Whether THE VIEWER may change this chat's model (`chat.setModel`, 276),
       * answered by the server under the viewer's claims from the two conjuncts
       * `set_chat_model` refuses on: the viewer's identity configured the chat,
       * and the session is not pinned to another space. Per viewer, like
       * `capabilities`: two members reading one chat get different answers.
       *
       * ABSENT means the answering door did not compute it (a server older
       * than the field). A client must read absence as UNKNOWN and must not
       * lock on it — absent is not "someone else's chat".
       *
       * It does not say WHICH models: the catalog and `agentTool` decide that
       * per model. Nor does it cover `spaceLinks.invoke`, which refuses
       * `chat.setModel` for every caller that arrives over a link.
       */
      canSetModel?: boolean }
  /**
   * Containers (§4.2). Hot and small — this arrives on EVERY list row, so it
   * carries the surface KINDS that are live and not their detail; the panel
   * hydrates `surfaceDetail` from content.
   *
   * `nodeId` is `string`, NOT `string | null`: the create door refuses a null
   * `p_node_id` with `22023`, so a container always has a home node and a
   * consumer never has to render "nowhere".
   *
   * `startedAt`/`expiresAt` null are MEASURED absences — never started, and
   * no TTL — and render nothing, never a default.
   */
  | { kind: 'container'; status: ContainerStatus; profile: ContainerProfile;
      provider: string; isolation: ContainerIsolationClass; nodeId: string;
      surfaces: ContainerSurfaceKind[]; ephemeral: boolean;
      shareMode: ContainerShareMode;
      startedAt: string | null; expiresAt: string | null };

/** tm8 (T-L4): custom-kind Z1/Z2 fields are the schema-validated scalars. */
export interface CustomEntityState { kind: CustomEntityKind; fields: Record<string, CustomFieldValue> }

export type TeamMemberMode =
  | 'worker' | 'coordinator' | 'coordinated-worker' | 'coordinated-coordinator' | 'dispatcher';

export type EntityState = CoreEntityState | CustomEntityState;

export interface EntityBadges {
  /** Up to three most-recent distinct human message authors and the unique total. */
  humanMessageAuthors?: { actors: ActorSummary[]; total: number };
  /** Derived from unresolved rows in `attention_requests`; never stored on the entity. */
  attention?: EntityAttentionSummary;
  blocked?: { unresolvedHardDependencyCount: number; waitingOn: EntitySummary[] };
  pulls?: PullState[];
  workingActors?: LiveWork[];
  /**
   * Whether anyone is really on a `working` or `blocked` task (P0g, owner
   * policy 6 Oct 2026: flag only, never an automatic status change). Derived
   * from the task's active `working_on` claims on every read. ABSENT for any
   * other status, and on a node predating the field.
   */
  liveSession?: TaskLiveSession;
  /**
   * The pull requests this task `tracks` — or, on a work_session or chat,
   * the PRs it `tracks` or that are `authored_from` it (the same set its `prs`
   * counter counts) — projected onto the row's OWN summary. Newest-first by
   * link recency, capped — see `LinkedPullRequestBadge`.
   *
   * ABSENT MEANS NO CLAIM, never "no linked PRs". A node predating this field
   * omits it, and a reader must fall back to the graph rather than render an
   * emptiness the server never asserted.
   */
  pullRequests?: LinkedPullRequestBadge[];
  /**
   * True when the cap dropped links. A SIBLING rather than a wrapper object
   * because `pullRequests` is read exactly like `workingActors` — absent flag
   * means nothing was dropped.
   */
  pullRequestsTruncated?: boolean;
  /**
   * Additive: the latest `completed_by` edge, readable at last — the house
   * pattern (written by the completion command, and it IS an ending). Detail
   * header line "Completed by {actor} {date}" and the Z2 card field.
   */
  completedBy?: { actor: ActorSummary; at: string };
  restricted?: boolean;
  /**
   * Derived at read time from mark edges and versions; never stored.
   * ABSENT MEANS UNFLAGGED — it does NOT mean verified or current.
   */
  staleness?: EntityStaleness;
}

/**
 * A pull request a task tracks, carried ON THE TASK'S OWN SUMMARY.
 *
 * ## WHY THIS EXISTS AT ALL, given the `tracks` edge already says it
 *
 * The edge is the truth; this is the truth a TILE can reach. A client
 * re-hydrates its edge projection from a BOUNDED graph page, so after a hard
 * reload a freshly linked PR renders its chip only if the new edge AND the
 * pull_request summary both won a seat on that page — measured 2026-08-13:
 * they routinely did not, and the chip appeared only once the task detail was
 * opened and fetched the edge directly. A fact that arrives with the row it
 * describes has no such lottery: any tile that renders at all can render its
 * chips.
 *
 * This is the same ruling `badges.workingActors` already makes, for the same
 * reason — and it is a PROJECTION, never storage. The edge and the
 * `pull_requests` mirror remain the only writable truth; this is recomputed
 * from them on every read, by ONE loader both assemblers call.
 *
 * `ciStatus`/`mergeState` keep the meaning `EntityState`'s `pull_request` arm
 * gives them: `null` is "nothing observed this PR", NOT a passing verdict.
 * `headRef` is the branch, which is also how a session claims a PR it has no
 * edge to.
 */
export interface LinkedPullRequestBadge {
  /** The pull_request entity's id — the dedup key wherever these merge with edge-sourced facts. */
  entityId: EntityId;
  repository: string;
  number: number;
  /** The PR's title, already resolved to `repo#number` when the mirror has none. */
  title: string;
  /** Lifecycle word, same vocabulary as the `pull_request` EntityState arm. */
  state: string;
  url: string | null;
  ciStatus: 'passing' | 'failing' | 'pending' | null;
  mergeState: 'clean' | 'conflicted' | 'unknown' | null;
  /** Source branch, or null when no observer has told us one. */
  headRef: string | null;
}

/**
 * Derived at read time from mark edges (`supersedes`, `disputes`, `verifies`,
 * `based_on`, `copy_of`) and pinned versions; never stored. ABSENT MEANS
 * UNFLAGGED — it does NOT mean verified or current. `verified` is present only
 * when a verifying edge exists, and `verified.current` is false once the
 * target's content has moved past the version that was verified. Every value
 * is viewer-independent.
 */
export interface EntityStaleness {
  /** Every reason that applies, in display-precedence order (superseded > disputed > basisDeleted > basisMoved). Never empty — the badge is absent instead. */
  reasons: ('superseded' | 'disputed' | 'basisDeleted' | 'basisMoved')[];
  superseded?: { byId: EntityId; headId: EntityId | null; depthTruncated: boolean };
  disputed?: { openCount: number; latestAt: string };
  basisDeleted?: { count: number };
  basisMoved?: { count: number };
  verified?: { at: string; atVersion: number; current: boolean;
               independenceBasis: 'session' | 'actor' };
}

/**
 * Attention v2 (chapter 1): `acknowledged` is LEGACY — read as `open`, never
 * written again (Seen moved to the per-person `attention_seen` table).
 * `dismissed` means the raising agent withdrew it; `cleared` means tm8 settled
 * its own `system` row because the condition ended.
 */
export type AttentionRequestStatus = 'open' | 'acknowledged' | 'resolved' | 'dismissed' | 'cleared';

/** How loud a request is. Default `normal`; points derive from it when omitted. */
export type AttentionLevel = 'fyi' | 'normal' | 'high' | 'urgent';

/** What the raiser wants the human to do. Default `decide`. */
export type AttentionActionType = 'decide' | 'approve' | 'unblock' | 'review' | 'fyi';

/**
 * Who raised a request, derived from the CALLER, never from input: an agent
 * persona is `agent`, a member is `human`, tm8's own writers are `system`.
 * The public create never produces `system`.
 */
export type AttentionOrigin = 'agent' | 'human' | 'system';

/** Points a request gets from its level when the raiser gives none (chapter 1). */
export const ATTENTION_LEVEL_POINTS: Readonly<Record<AttentionLevel, number>> = {
  fyi: 10,
  normal: 40,
  high: 70,
  urgent: 95,
};

/** Compact aggregate carried by every entity summary and used to prioritize lists. */
export interface EntityAttentionSummary {
  pendingCount: number;
  totalPoints: number;
  maxPoints: number;
  latestReason: string;
  oldestRequestedAt: string;
}

/** A generic attention item can target any present or future entity kind. */
export interface AttentionRequest {
  id: string;
  spaceId: SpaceId;
  entityId: EntityId;
  reason: string;
  points: number;
  status: AttentionRequestStatus;
  version: number;
  requestedBy: ActorSummary;
  acknowledgedBy: ActorSummary | null;
  resolvedBy: ActorSummary | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  // Attention v2 (chapter 1). OPTIONAL until the v2 migration and the S4
  // server verbs land, so a server that does not emit them still validates.
  /** Whether the VIEWER has marked this request seen. Per person; never changes status. */
  seenByMe?: boolean;
  /** The roll-up root it counts against: itself, or the task of a work session / form. */
  rootId?: EntityId;
  /** The name of that root, as the list read it, so that a reader needs no read for each. Null: it cannot be read. Only in the list. */
  root?: { kind: string; title: string } | null;
  level?: AttentionLevel;
  actionType?: AttentionActionType;
  /** The member it is assigned to; null when unassigned (counts only in "all"). */
  assigneeId?: EntityId | null;
  /** The work session OR chat that raised it (F1); null for humans and legacy rows. */
  sourceWorkSessionId?: EntityId | null;
  /** Whether that raising session or chat is still live; false when there is none. */
  sourceSessionLive?: boolean;
  origin?: AttentionOrigin;
  /**
   * What tm8 raised it for: the first word of its signal key, as `craft_approval`,
   * `merge` or `form`. Null for a request of a person or an agent. `actionType`
   * says what is asked, and many ask to approve; only this says of what.
   */
  signal?: string | null;
  /**
   * Whether Resolve leaves it open for the VIEWER, because one place alone
   * answers it: an approval in its craft (473), an offered bridge and a proposed
   * memory on the bridge's page (475). Who may not decide a proposed memory puts
   * their own request away. Absent on a node from before 475.
   */
  staysOpen?: boolean;
  /** The Resolve that settled it, so Undo can reopen exactly that set. */
  resolutionBatchId?: string | null;
}

export interface AttentionRequestListQuery {
  spaceId: SpaceId;
  entityId?: EntityId;
  /**
   * Omitted means OPEN (Attention v2): `open` plus legacy `acknowledged`,
   * which is read as open. Pass a status to read history.
   */
  status?: AttentionRequestStatus;
  minPoints?: number;
  limit?: number;
  cursor?: string;
}

export type AttentionRequestPage = Page<AttentionRequest>;

export interface AttentionRequestMutationResult {
  request: AttentionRequest | null;
  entity: EntitySummary;
  affectedCount: number;
  /**
   * Set by a Resolve (and echoed by Unresolve): the batch the settled rows
   * share, which is what Undo sends back. Optional until S4.
   */
  resolutionBatchId?: string | null;
  /**
   * Of a Resolve that named its `requests`: the ids of those that are still
   * open on the roll-up root. What one place alone answers is not among them
   * (`AttentionRequest.staysOpen`).
   */
  leftOpen?: string[];
}

export interface PullState {
  actor: ActorSummary;
  localId?: string | null;
  pinnedVersion: number;
  contentStale: boolean;          // pinnedVersion < entity.version
  discussionMoved: boolean;       // activity changed after the pull
  status?: string | null;
  pulledAt: string;
}

export interface LiveWork { actor: ActorSummary; task: EntitySummary; startedAt: string; note?: string | null }

/**
 * `badges.liveSession` (P0g). `state`:
 * - `live`: a session with an open outcome and a live process holds an active claim;
 * - `session_down`: the only session claims belong to sessions whose process is
 *   gone (crashed, lost, exited) but whose outcome is still open: "Session crashed";
 * - `person`: no session, but a person holds a claim and acted on the task in the
 *   last 7 days;
 * - `person_idle`: a person holds a claim with no activity from them for 7 days:
 *   "No activity 7d";
 * - `no_session`: no active claim at all: "No live session".
 * `since` is when that state began, when known (the claim start, the session's
 * process change, the holder's last activity, or the latest claim end).
 */
export type TaskLiveSessionState = 'live' | 'session_down' | 'person' | 'person_idle' | 'no_session';
export interface TaskLiveSession {
  state: TaskLiveSessionState;
  since: string | null;
  /** The session behind `live` / `session_down`, else null. */
  sessionId: EntityId | null;
}

export interface EntityDetail extends EntitySummary {
  content: EntityContent;
  hierarchy: Hierarchy;
  connections: Connections;
  capabilities: EntityCapabilities;
  /**
   * The entity's AUTHORED selection header, on `entities.get` and on the
   * result of `entities.header.set/clear`. Absent when none is authored (the
   * header version is then 0): a native/derived header restates fields the
   * detail already carries. Header text is graph content: untrusted.
   */
  header?: EntityHeaderView;
  /**
   * Present only when the read normalised something the caller sent — an
   * unknown `header` mode read as `authored` (I9a). Absent otherwise, so a
   * read that asks nothing odd is byte-identical to one that never could.
   */
  warnings?: ResultWarning[];
}

/**
 * Safe viewer-side projection of the immutable work-session Interaction
 * Profile pin. Agent prompt/tool policy and credentials are intentionally not
 * representable in this shape.
 */
export interface WorkSessionInteractionProfileProjection {
  pinRevision: number;
  templateKey: string;
  templateVersion: number;
  compatibility: 'supported' | 'unknown_template';
  chatEnabled: boolean;
  initialContentSurface: 'terminal' | 'chat';
  feedPolicy: FeedPolicy;
  composerPolicy: ComposerInteractionPolicy;
}

/**
 * Craft P1 — the lean blueprint vocabulary (rulings R1-R3, task 01a00a0b).
 *
 * DELIBERATELY A SKETCH, NOT A PROGRAM SCHEMA. A node is either a REFERENCE
 * to an existing entity (`id`) or a SPEC for one that does not exist yet
 * (`{kind, title, hint?}` — the orchestrating agent writes the real body when
 * it materializes, R2). `key` is row-local so specs can be wired before they
 * exist. Edges carry the registered edge vocabulary as INTENT — the agent
 * treats them as instruction, never as a schema-validated DAG. Everything is
 * optional beyond the discriminants and validation is soft: unknown members
 * pass through so future graph types cost no contract change.
 */
export interface GraphNodeSpec { kind?: string; title?: string; hint?: string; [extra: string]: unknown }
/**
 * THE PINNED NODE SHAPE (Craft P1, settled 2026-08-16 — read this before
 * writing a blueprint row).
 *
 *   id    the ROW-LOCAL key. Edges' `src`/`dst` name it. Not an entity id.
 *   ref   the entity id, when this node points at something that REALLY EXISTS.
 *   spec  {kind,title,hint} when the node does NOT exist yet.
 *
 * A node is a REFERENCE **iff it carries `ref`**; otherwise it is a SPEC.
 * Entity-hood is never inferred from `id` — that inference is precisely the
 * defect this pin removes: writers universally reach for `id` as the node's
 * local identity (11 of 11 nodes on the first real blueprint row did, and none
 * carried `key`), so a reader treating `id` as an entity id turned every spec
 * into a broken reference reading "unavailable entity".
 *
 * LEGACY ALIASES, accepted forever, never written: `key` for `id` (it wins
 * when both are present, because that is the key old edges named) and
 * `entityId` for `ref`. One migration branch covers rows written before the
 * pin: no `ref`, no `spec`, and an `id` in UUID form ⇒ `id` is the ref. A node
 * carrying `spec` is never subject to it.
 */
export interface GraphNode {
  /** Row-local key — the edge namespace. */
  id?: string;
  /** The referenced entity. Present ⇔ this node is a reference. */
  ref?: EntityId;
  spec?: GraphNodeSpec;
  /** @deprecated legacy alias for `id`; still honored, and it wins over `id`. */
  key?: string;
  /** @deprecated legacy alias for `ref`. */
  entityId?: EntityId;
  [extra: string]: unknown;
}
export interface GraphEdgeSpec { src?: string; dst?: string; type?: string; note?: string; [extra: string]: unknown }

export type CoreEntityContent =
  | McpServerEntity
  | ToolEntity
  | LabelEntity
  | { kind: 'task'; description: string; acceptanceCriteria: AcceptanceCriterion[];
      pointsEstimate?: number | null }
  | { kind: 'channel'; topic: string; pinned: EntitySummary[]; autoTabs: ChannelTab[] }
  | { kind: 'doc'; body: string; format: 'markdown'|'mermaid'|'excalidraw' }
  | { kind: 'message'; body: string; mentions: Mention[]; attachments: FileAttachment[] }
  | { kind: 'member'; teamMembers: EntitySummary[]; work: EntitySummary[] }
  | { kind: 'team_member'; identity: string; memories: unknown[]; capabilities: Record<string, unknown>;
      commandPermissions: Record<string, unknown>; equipped: EntitySummary[]; work: EntitySummary[] }
  | { kind: 'pull_request' | 'commit' | 'file' | 'spell' | 'skill'; [key: string]: unknown }
  // tm8 additions (03 §1, §4).
  | { kind: 'work_session'; nodeId: string | null;
      /** Immutable launch-root provenance; associations are `in_project` edges. */
      launchProjectId: ProjectId | null;
      workingOn: EntitySummary[]; transcriptDoc: EntitySummary | null;
      /** Null means no readable immutable pin, so Terminal is the only surface. */
      interactionProfile?: WorkSessionInteractionProfileProjection | null }
  | { kind: 'collection'; description: string; items: EntitySummary[] }
  | { kind: 'project'; projectId: ProjectId; repoUrl?: string | null;
      materializedVersion: number }
  | { kind: 'interaction_profile'; status: InteractionProfileStatus;
      templateKey: string; templateVersion: number; resolvedHash: string | null;
      generatedByTeamMemberId: EntityId | null }
  | { kind: 'voice_channel' }
  | { kind: 'memory'; statement: string; mechanism: string; subjectScope: string;
      doesNotEstablish: string; measuredAt: string | null }
  /** The current bundle revision, projected; the bytes are served via preview/export, not here. */
  | { kind: 'artifact'; description: string | null; currentRevisionNumber: number;
      entrypoint: string; manifestSha256: string; fileCount: number; totalSizeBytes: number }
  | { kind: 'worktree'; projectId: ProjectId; path: string; branch: string;
      baseRef: string; baseCommitOid: string; status: WorktreeStatus;
      statusChangedAt: string | null }
  /** Loops design §2.3: the state arm plus everything a firing is configured with. */
  | { kind: 'loop'; action: LoopAction; schedule: string; timezone: string; enabled: boolean;
      pausedUntil: string | null; teamMemberId: EntityId | null; toolId: EntityId | null;
      subjectId: EntityId | null; prompt: string; config: Record<string, unknown>;
      toolInputs: Record<string, unknown>; concurrency: LoopConcurrency;
      maxRuntimeSeconds: number | null; retry: { attempts: number; delaySeconds: number };
      nextRunAt: string | null; lastRunAt: string | null; lastError: string | null }
  /**
   * Craft P1: the whole graph in one row (R1). `graphType` discriminates
   * (R3): 'entity' uses nodes/edges/layout; 'mermaid' uses `source`;
   * 'architecture' uses nodes/edges (architecture.ts); future types choose
   * their own members. All four carry on every read — an arm a type does not
   * use is simply empty. `layout` is presentation only.
   */
  /**
   * A chat has NO content beyond its summary (R5). The working directory and
   * the native runtime session id are the two facts a client could want here
   * and the two that stay server-side, so the arm exists to satisfy the
   * discriminated union and says so rather than inventing a payload.
   */
  | { kind: 'chat' }
  | { kind: 'graph'; graphType: string; nodes: GraphNode[]; edges: GraphEdgeSpec[];
      layout: Record<string, { x: number; y: number }>; source: string | null;
      /**
       * What is wrong with the row, DERIVED ON READ — never stored, never
       * snapshotted, never hashed: `checkGraphCoherence` for an 'entity' graph,
       * `architectureFindings` for an 'architecture' one, absent on other types.
       * The craft agent reads it after each patch.
       */
      findings?: CoherenceFinding<CoherenceCode | ArchitectureFindingCode>[] }
  /**
   * The whole Excalidraw scene in one row (194 D2).
   *
   * The three members are Excalidraw's own, passed through unchanged so the
   * editor can hand `elements`/`appState` straight back to it with no
   * translation layer to drift. They are deliberately UNTYPED beyond their
   * containers: an element is ~30 fields of Excalidraw's private shape and
   * pinning it here would make every upstream release a contract change.
   *
   * `files` is the embedded-image map. It is always `{}` today — the doors
   * refuse a non-empty one by name — and phase 2 fills it after splitting
   * image bytes to `public.files`.
   */
  | { kind: 'drawing'; format: string; elements: Record<string, unknown>[];
      appState: Record<string, unknown>; files: Record<string, unknown> }
  /** A story's description, plus the computed page on a detail read (283). */
  | StoryContent
  /** A craft's description, plus its ordered pages on a detail read (304/322). */
  | CraftContent
  /**
   * A form (209), everything its panel needs in one read: settings with
   * defaults applied, and sections and questions in order. Responses are not
   * content — they page through `forms.responses.*`.
   */
  | { kind: 'form'; status: FormStatus; description: string | null; settings: FormSettings;
      structureVersion: number; sections: FormSectionRow[]; questions: FormQuestionRow[];
      openedAt: string | null; closedAt: string | null }
  /** Space links (250, W6): content is `spaceLinks.list`'s; see EntityState. */
  | { kind: 'space_link' }
  | { kind: 'server' }
  /** A bridge (395): the same facts as its state (`internal.bridge_view`). */
  | ({ kind: 'bridge' } & import('./bridges.js').BridgeFacts)
  /** A space style (284): the same facts as its state plus the description. */
  | { kind: 'style'; description: string | null; doc: StyleDoc; resolvedHash: string | null;
      pushedBy: EntityId; pushedAt: string; sourceOwnerIdentityId: string; tags: string[] }
  /**
   * A space credential (W10a): the same allow-list as its state. The sealed
   * secret, key hint and vendor login never reach an entity read.
   */
  | { kind: 'credential'; provider: string; shape: string; visibility: CredentialVisibility;
      status: string; ownerAccountId: string | null }
  /**
   * Containers (§4.2), hydrated in the panel.
   *
   * THERE IS NO `runtimeRef` HERE, and there must never be one (R5). This arm
   * is embedded in the command result by `internal.command_entity` (007:36),
   * so every member of it reaches the client; the door subtracts
   * `runtime_ref` and `host_spec` for exactly that reason. Runtime ids are
   * reachable through `containers.providers.list` and `containers.logs`,
   * which are node-side reads with their own authorization.
   *
   * `surfaceDetail` is PARTIAL: a container with no `adb` surface omits the
   * key rather than carrying a fake one, so every read of it must guard.
   *
   * `usage` is folded in from `container_runtime_state` AT READ TIME and is
   * null when no sample exists. Heartbeats deliberately never touch the
   * entity (§15, the migration-165 lesson): a 10 s periodic UPDATE on the
   * detail row would emit `entity.upsert` per container and starve live
   * renames. Do not read freshness off `version`.
   */
  | { kind: 'container'; image: string; spec: ContainerSpec;
      lifecycle: ContainerLifecycle;
      surfaceDetail: Partial<Record<ContainerSurfaceKind, {
        live: boolean; geometry?: ContainerGeometry; meta?: Record<string, unknown> }>>;
      error: string | null;
      usage: ContainerUsage | null;
      exposed: Array<{ port: number; url: string }> };

export interface CustomEntityContent { kind: CustomEntityKind; fields: Record<string, CustomFieldValue> }

export type EntityContent = CoreEntityContent | CustomEntityContent;

export interface AcceptanceCriterion { id: string; text: string; done: boolean; doneBy?: EntityId; doneAt?: string }
export interface Mention { entityId: EntityId; kind: 'member'|'team_member'; display: string }
export interface FileAttachment { fileEntityId: EntityId; name: string; mime: string }

export interface Hierarchy { parent: EntitySummary | null; children: Page<EntitySummary>; path: EntitySummary[] }

export interface Connections {
  outgoing: EdgeGroup[];
  incoming: EdgeGroup[];
  unresolvedHardDependencyCount: number;
}

/**
 * `summary` replaces `edges` for a group that is counted, not listed: a
 * credential's incoming `runs_on` (the sessions that ran on it) is listed only
 * by `operation`, which applies its own gate.
 *
 * With `operation: 'entities.connections'` the group is the messages on an
 * entity, of which `edges` has the newest: `count` is how many there are, each
 * message in one group only, and `nextCursor` reads on from there.
 */
export interface EdgeGroupSummary { count: number; operation: string }
export interface EdgeGroup { type: string; direction: 'outgoing'|'incoming'; label: string; edges: EdgeView[]; nextCursor?: Cursor; summary?: EdgeGroupSummary }

export interface EdgeView { id: string; type: string; source: EntitySummary; target: EntitySummary; props: Record<string, unknown>;
  createdBy: ActorSummary; createdAt: string; updatedAt: string; resolved?: boolean; hard?: boolean }

/**
 * `graph.query`'s edge projection: the same edge facts as `EdgeView`, but the
 * endpoints are IDS rather than embedded summaries.
 *
 * WHY A SECOND SHAPE. A graph result carries its endpoints ALREADY — every
 * edge `graph.query` returns has both endpoints in the same response's `nodes`
 * array, because the query only admits an edge when both endpoints survived
 * node selection (`queryGraph`, and the `visibleEdgeRows` filter that re-checks
 * it). Embedding the summaries again made the endpoints THREE QUARTERS of the
 * payload: measured on a real 150-node space, 998 KB of a 1 356 KB response
 * was `source` + `target`, every byte a duplicate of a node already present.
 *
 * The invariant is the contract: a consumer resolves `sourceId`/`targetId`
 * against `nodes` and is guaranteed a hit. `EdgeView` is unchanged and still
 * the shape everywhere an endpoint is NOT already in hand — `entities.connections`,
 * the event feed, command results.
 */
export interface GraphEdgeView { id: string; type: string; sourceId: EntityId; targetId: EntityId;
  props: Record<string, unknown>;
  createdBy: ActorSummary; createdAt: string; updatedAt: string; resolved?: boolean; hard?: boolean }

/** Flat `entities.connections` query; cursors bind this complete fingerprint. */
export interface EntityConnectionsQuery {
  types?: string[];
  direction?: 'incoming' | 'outgoing' | 'both';
  peerIds?: EntityId[];
  peerKinds?: EntityKind[];
  createdByIds?: EntityId[];
  createdAfter?: string;
  createdBefore?: string;
  sort?: 'createdAt' | 'updatedAt' | 'type';
  order?: 'asc' | 'desc';
  cursor?: Cursor;
  limit?: number;
}

export type EntityConnectionsPage = Page<EdgeView>;

export interface EntityCapabilities { canEdit: boolean; canDelete: boolean; canAddChild: boolean; canLink: boolean;
  canPull: boolean; canReact: boolean; canGrantPoints: boolean; canComplete: boolean;
  /**
   * Additive: the state ids the viewer may move this entity to, when a
   * transition matrix EXISTS for its type. ABSENT means "no matrix — fall
   * back to the registry vocabulary"; PRESENT is authoritative narrowing
   * (doc 06 §1.5). Today no server matrix exists, so no server populates it;
   * the field lands with the contract so both old and new servers are legal.
   */
  allowedTransitions?: string[];
  /**
   * CONTAINER VERBS (§15), derived from status + share_mode + actor.
   *
   * ADDITIVE AND OPTIONAL, structurally exactly like `allowedTransitions`
   * above — and WITH THE OPPOSITE MEANING WHEN ABSENT. Read that sentence
   * twice before adding a seventh member here.
   *
   *   `allowedTransitions` absent  → NO MATRIX; fall back to the registry
   *                                  vocabulary, which is MORE permissive.
   *   a capability boolean absent  → NOT PERMITTED. Deny.
   *
   * Two members of one interface, the same shape, opposite defaults. The
   * reason they differ: `allowedTransitions` narrows a permission that
   * already exists, so having nothing to say means "do not narrow". These
   * GRANT a permission that otherwise does not exist, so having nothing to
   * say means "no grant". A reader who reaches for the neighbouring
   * precedent gets the wrong answer, which is why this is spelled out.
   *
   * Concretely, a consumer has three states and must treat them as:
   *   `true`      → the control is live.
   *   `false`     → disabled, with the registry's `capabilityReasons` sentence.
   *   `undefined` → disabled, "capabilities not loaded". NEVER as `true`.
   *
   * Do not "simplify" `?? false` into `?? true`, and do not delete the
   * `undefined` arm as dead code because today's server always populates
   * these: absence is legal in the contract, and an older server is a legal
   * peer. They are absent on every non-container kind by design.
   *
   * They gate the BUTTON, not the DOT. Liveness comes from
   * `seam.liveness.statusOf` (R-UI-5): `canAttach: true` says the viewer is
   * ALLOWED to open the screen, not that pixels are flowing.
   */
  canStart?: boolean;
  canStop?: boolean;
  canDestroy?: boolean;
  canAttach?: boolean;
  canControl?: boolean;
  canExec?: boolean }

export interface Page<T> { items: T[]; nextCursor: Cursor | null; total?: number }

export interface ChannelTab { key: 'feed'|'tasks'|'docs'|'team'|'prs'|string; label: string; count: number;
  query: CollectionQuery }

// ---------------------------------------------------------------------------
// Collection and graph DTOs (§2.1)
// ---------------------------------------------------------------------------

export interface CollectionQuery {
  spaceId: SpaceId;
  kinds?: EntityKind[];
  subtreeOf?: EntityId;
  parentId?: EntityId | null;
  filters?: {
    status?: WorkStatus[]; axes?: Record<string, string[]>; assigneeIds?: EntityId[];
    /**
     * Additive (Board tab wave, 2026-08-16): tasks at any of these priorities.
     * Same kind-narrowing semantics as `status` — priority lives on the
     * task arm only, so a non-task row never matches.
     */
    priority?: ('low'|'medium'|'high'|'urgent')[];
    /** Tasks with any current assignment performed by one of these actors. */
    assignedByIds?: EntityId[];
    edge?: { type: string; direction: 'incoming'|'outgoing'; entityId: EntityId };
    skillProvider?: string; skillLevel?: string; skillRoot?: string; skillMissing?: boolean;
    /** Skills (or spells) that some actor currently equips: an incoming `equips` edge from anyone. */
    skillEquipped?: boolean;
    /**
     * Additive: what the caller has never opened from a list, by the rule of
     * `KindCounts.unseen`: created since this member's baseline, with no seen
     * mark of theirs (313). For a caller who is no member of the Space there
     * is nothing. Only `true` narrows.
     */
    unseen?: boolean;
    readyToPull?: boolean; inReviewForActorId?: EntityId; mentionedActorId?: EntityId;
    /**
     * Additive (board/people wave): entities this actor WORKED, resolved
     * through the second hop — a `working_on` edge whose source is the actor
     * itself OR a work_session the actor `participates_in`. A plain
     * `filters.edge` on `working_on` matches only person-sourced edges (15%
     * of the live data) and silently misses the rest; this is the honest
     * form, so the "Worked by" filter may ship (doc 06 §3.2's gate).
     */
    workedByActorId?: EntityId;
    /**
     * Additive (327, the chat's created-here strip): the ROOTS made in this
     * chat or work session — entities whose server-recorded `authored_from`
     * names it (a session also counts when it is the session's parent, so a
     * pre-327 spawn is not lost). An entity whose parent was ALSO made there
     * is not a root and is left to the parent's subtree. Messages and forms
     * never count: every post in a chat carries `authored_from` too.
     * Rollup (task 01a14a91): what a session spawned under it (at any depth)
     * made counts as made here as well.
     */
    createdIn?: EntityId;
    /**
     * Additive (331, the chat list's launched sessions): work_sessions whose
     * `launched_by` edge (330) names ANY of these chats or sessions. Bounded
     * (at most 200 ids) — it is one list page's launchers, never a space.
     */
    launchedBy?: EntityId[];
    /**
     * Additive (tile children, task 01a14b92): rows whose `parent_id` is ANY
     * of these — the children an expanded list row draws, whatever their
     * status, so a status tab filters roots and the children ride along.
     * Bounded like `launchedBy`: one list page's expanded rows.
     */
    parentIn?: EntityId[];
    /**
     * Additive (task 01a14b92): these rows by id — the parents a status tab
     * shows as CONTEXT above the children that matched it, so a subtask whose
     * parent is done is not orphaned in In progress. Bounded the same way.
     */
    idIn?: EntityId[];
    /**
     * Facade-defined server-preset expansions BEYOND the doc'd filter list
     * (flagged upstream): they make the `getHome` preset queries reproducible
     * on re-execution. Actor scope = the actor's member + owned team_members.
     * `inFlightForActorId` = tasks that stable pulled / is working on (not
     * done/cancelled); `needsActorId` = has an OPEN attention request
     * assigned to exactly this actor (a member), pinned to it or rolled up to
     * it (Attention v2, G1/Q17; it no longer means review or mentions, and it
     * is NOT widened to owned team_members).
     */
    inFlightForActorId?: EntityId; needsActorId?: EntityId;
    /**
     * A22 (additive): only `work_session` rows in these statuses. While
     * present the query returns work_sessions exclusively — the same
     * kind-narrowing semantics `status` has for tasks (a NULL state axis
     * never matches). Combining it with `status` is REFUSED as
     * `invalid_input` (schema refinement): the filters are kind-disjoint, so
     * the pair could only ever produce the always-empty set, and a confident
     * zero is worse than a refusal that names the mechanism.
     */
    sessionStatus?: WorkSessionStatus[];
    /**
     * 301 (Spec D1 §5.3): work_sessions whose OUTCOME is one of these. Same
     * kind-narrowing as `sessionStatus` (NULL for every non-session row). The
     * session tabs are this crossed with `sessionStatus`: Running = any
     * outcome but stopped with a live-recorded process; Interrupted = open
     * with an ended process; Completed = completed with an ended process;
     * Stopped = stopped.
     */
    sessionOutcome?: WorkSessionOutcome[];
    /**
     * Additive: entities whose `activityAt` is at or after this instant — a
     * TIME WINDOW, expressed as an absolute ISO timestamp rather than a
     * duration so the server never has to agree with the caller about "now".
     *
     * The graph canvas is why this exists. `activityAt_desc` is already the
     * default sort, so a bounded read has always returned a RANK window ("the
     * newest N"), and a rank window cannot answer "what happened today" — the
     * caller learns how many things it got, never how far back they reach. A
     * clock predicate makes the window a property of the QUERY, so a client
     * offering "last hour / last day / last week" is describing what it asked
     * for instead of describing what happened to arrive.
     *
     * Still bounded by `limit` like every other read: a window wider than the
     * page returns its most recent page, and a full page is the caller's
     * signal that more of the window exists.
     */
    activeSince?: string;
    /**
     * Entities in any of these lifecycle buckets — the closed, kind-neutral
     * form of `status`, and the predicate the four category tabs run.
     *
     * The two filters are NOT alternatives with the same reach. `status`
     * names task-only literals, so it can only ever describe tasks; `category`
     * asks a question every kind will eventually answer, and asking it today
     * simply returns the kinds that already can. That makes it the filter a
     * generic list may hold while `status` stays the task board's.
     *
     * Same kind-narrowing semantics as `status` and `priority`, by the
     * same mechanism: an entity with no status has a NULL category, and
     * `NULL = any(...)` is never true — so the filter's PRESENCE restricts the
     * result to entities that have a status at all. In this phase that means
     * tasks. Combining it with `status` is legal and means what it reads
     * as (intersection), because both name the same rows.
     *
     * An ARRAY, not a scalar, so "To Do or In Progress" — the in-flight
     * question the codebase currently answers six incompatible ways — is one
     * query rather than a client-side union of two pages.
     */
    category?: StatusCategory[];
    deleted?: 'exclude'|'only'|'include';
    /**
     * Additive (2026-09-15): memories whose statement, mechanism, subject
     * scope or does-not-establish text contains ANY of these terms as a
     * case-insensitive substring — any-of, like every other array filter
     * here. Same kind-narrowing semantics as `status`: the four columns live
     * on the memory arm only, so while present the query returns memories
     * exclusively.
     *
     * It exists because the MCP `memory_search` tool scanned a summary's
     * title/excerpt — a ~200-char prefix of a statement that averages 1,752
     * chars on the launch node — and so could not reach 71% of the words it
     * held. Memory-only on purpose: nothing searches another kind's text yet,
     * and a predicate over columns nobody asked for is a feature, not a fix.
     */
    terms?: string[];
    /**
     * Additive (2026-09-23, task attach palette): entities whose TITLE
     * contains this text as a case-insensitive substring. Kind-neutral — pair
     * it with `kinds` to search one kind by title, which is what an entity
     * picker needs and what `search.query`, then a reserved slot, did not yet
     * deliver. `search.query` is built now and ranks across a whole Space;
     * this stays the plain title filter on a list.
     * Trimmed and non-empty: a blank needle matches everything.
     */
    titleContains?: string;
    /**
     * Additive (2026-10-02, task 01a0fb05 — the attach palette's search):
     * entities where EVERY word of this text appears, case-insensitively, in
     * the title or in a short description (skill, spell, artifact,
     * collection). Words split on whitespace and on the separators names are
     * written with (`-` `_` `.` `/` `:`), so "skill creator" finds
     * `skill-creator` and "creator skill" finds it too — the literal
     * `titleContains` finds neither. Trimmed and non-empty; a text with no
     * word in it (only separators) falls back to the literal title match.
     */
    words?: string;
    /**
     * Additive (410, labels): entities carrying ALL of these label ids
     * (`entities.labels @> …`, GIN-indexed). Kind-neutral.
     */
    labels?: EntityId[];
    /** Additive (410): entities carrying ANY of these label ids (`&&`). */
    labelsAny?: EntityId[];
  };
  layout?: 'list'|'board'|'tree'|'feed'|'gallery'|'graph';
  /** `priority` added 2026-08-16 (Board tab wave) — same additive posture as the rest of the union. */
  groupBy?: 'status'|'assignee'|'priority'|`axis:${string}`;
  sort?: 'activityAt_desc'|'updatedAt_desc'|'createdAt_desc'|'position'|'dueDate'|'startDate'|'priority'|'progress';
  cursor?: Cursor; limit?: number;
  /**
   * Additive (S5, mobile LLD §5.1 "one query per list"): the rows under this
   * page, down to `depth` levels, in the same trip. Level 1 reads the children
   * of the page's rows with `childCount > 0`; level 2 reads the children of
   * level 1's. Each level is the rows the step query
   * `{spaceId, kinds, filters: {parentIn: <those ids>}, sort, limit: 200}`
   * returns (the three trips a list made before), cut to the first
   * `perParent` rows of each parent in the same sort order. Children ride
   * along whatever their status: the page's `filters` pick the page only.
   * See `CollectionTreeOption` for the bounds; `CollectionResult.tree` holds
   * the levels.
   */
  tree?: CollectionTreeOption;
}

/**
 * S5 tree bounds, enforced by `CollectionQuerySchema`. A level holds at most
 * `COLLECTION_TREE_LEVEL_MAX` rows, so the next level's parents are never more
 * than the 200 ids `filters.parentIn` allows; the page itself is bounded by
 * `limit` (at most 200).
 */
export const COLLECTION_TREE_MAX_DEPTH = 2;
export const COLLECTION_TREE_LEVEL_MAX = 200;

export interface CollectionTreeOption {
  /** How many levels under the page to read: 1 or 2. Deeper rows stay unread; their parent's `childCount` says how many. */
  depth: 1 | 2;
  /**
   * At most this many children of each parent, 1 to 200. Default 200: no cut
   * beyond the level's own 200, which is exactly what the step query returns.
   * The echoed `query` carries the resolved value.
   */
  perParent?: number;
}

export interface CollectionResult {
  query: CollectionQuery; page: Page<EntitySummary>; groups?: CollectionGroup[];
  /** Present exactly when the query asked for `tree`: one level per depth, 1 first. */
  tree?: CollectionTree;
}
export interface CollectionTree { levels: CollectionTreeLevel[] }
export interface CollectionTreeLevel {
  depth: 1 | 2;
  /**
   * The rows whose children this level read: the rows one level up (the page
   * for level 1) with `childCount > 0`. Empty when none has children; the
   * level is then read from nothing and holds nothing.
   */
  parentIds: EntityId[];
  /**
   * The children, each with its own `childCount`, in the page's sort order:
   * at most `perParent` per parent and at most `COLLECTION_TREE_LEVEL_MAX` in
   * all. A parent's `childCount` minus its rows here is the number not shown.
   */
  items: EntitySummary[];
  /** True when the level's 200-row bound cut rows the per-parent bound kept. */
  capped: boolean;
}
export interface CollectionGroup {
  key: string; label: string; items: EntitySummary[]; nextCursor?: Cursor;
  /**
   * Additive: the group's TRUE size under the query's filters, independent of
   * the page window. Fills the board's column headers with real counts and
   * retires the "{n} shown" hedge; groups themselves stay page-scoped until
   * per-group cursors exist.
   */
  total?: number;
}
/** `tree` is a collection page's: a graph lens has no page for it to hang from, and `GraphQuerySchema` refuses it. */
export interface GraphQuery extends Omit<CollectionQuery, 'tree'> { focusId?: EntityId; hops?: number; edgeTypes?: string[]; mode?: 'free'|'dependency' }
export interface GraphResult { nodes: EntitySummary[]; edges: GraphEdgeView[]; clusters: { parentId: EntityId; childIds: EntityId[] }[];
  layout?: Record<EntityId, { x: number; y: number }> }

// ---------------------------------------------------------------------------
// Thread, activity, and presence reads (§3)
// ---------------------------------------------------------------------------

export interface MessageView extends EntitySummary {
  state: Extract<CoreEntityState, { kind: 'message' }>;
  content: Extract<CoreEntityContent, { kind: 'message' }>;
  replyCount: number; replies?: Page<MessageView>; pending?: boolean;
  /**
   * The thread footer's other two facts — "· 2h ago · Bhargav, Opus 5".
   *
   * `lastReplyAt` is null on a root with no replies: there IS no last reply,
   * which is a different fact from not having looked. `replyParticipants` are
   * the distinct authors of the branch, ordered by their first reply so a
   * facepile does not reshuffle between reads. Both ride the same grouped query
   * as `replyCount`, so a root that carries one carries all three.
   *
   * Optional because a MessageView is also built client-side for an optimistic
   * echo, where no branch has been read.
   */
  lastReplyAt?: string | null; replyParticipants?: ActorSummary[];
  /** Structured runtime output, appended durably in stream order. */
  parts?: MessagePart[];
  /**
   * True while this message is a chat turn's agent message and that turn has
   * not completed (`chat_turns.state` in `queued`/`running`). The stored body
   * is then the claim placeholder, not content — parts-aware surfaces should
   * draw the streaming parts and suppress the body. Server-set; absent
   * everywhere else.
   */
  turnInFlight?: boolean;
  /**
   * The work session or chat this message was authored FROM (the recorder-owned
   * `authored_from` edge), when there is one. Absent on first-party messages.
   * Rides every message read so a paged transcript needs no second read for
   * it — the chat surface used to pull a whole `entities.feed` page for this.
   */
  sourceWorkSessionId?: EntityId;
  /**
   * The bridge this message crossed, with its participant, trust and delivery
   * badge (BRIDGE-ENTITY-DESIGN §4.5, D4). Absent on a message no bridge
   * touched; optional under the rolling-node rule.
   */
  bridge?: import('./bridges.js').MessageBridgeView;
}

// ---------------------------------------------------------------------------
// Chat threads and structured turn parts (TM8 Chat C1-C4)
// ---------------------------------------------------------------------------

export type MessagePart =
  | MessageThinkingPart
  | MessageTextPart
  | MessageToolCallPart
  | MessageToolResultPart
  | MessageUsagePart
  | MessageErrorPart
  | MessageDonePart;

interface MessagePartBase {
  seq: number;
  createdAt: string;
}

export interface MessageThinkingPart extends MessagePartBase {
  kind: 'thinking';
  payload: { text: string };
}

export interface MessageTextPart extends MessagePartBase {
  kind: 'text';
  payload: {
    text: string;
    /** Native item identity and revision support corrected final snapshots. */
    itemId?: string;
    revision?: number;
    operation?: 'append' | 'replace';
    phase?: 'commentary' | 'final' | 'unknown';
  };
}

export interface MessageToolCallPart extends MessagePartBase {
  kind: 'tool_call';
  payload: {
    id: string;
    name: string;
    args: unknown;
    state: 'running' | 'completed' | 'error';
  };
}

export interface MessageToolResultPart extends MessagePartBase {
  kind: 'tool_result';
  payload: { tool_call_id: string; content: unknown; is_error: boolean };
}

/** Unknown provider facts stay absent. In particular, absent cost is not zero. */
export interface ChatTurnUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  total_cost_usd?: number;
}

export interface MessageUsagePart extends MessagePartBase {
  kind: 'usage';
  payload: ChatTurnUsage;
}

export interface MessageErrorPart extends MessagePartBase {
  kind: 'error';
  payload: { code: string; message: string };
}

export interface MessageDonePart extends MessagePartBase {
  kind: 'done';
  payload: { reason: 'success' | 'error' | 'interrupted' | 'closed' };
}

/** One write-once runtime binding for a human-authored message-thread root.
 *  `craft` joined 2026-08-16 (Craft P1): the blueprint-sketching mode — edits
 *  a graph entity's row, never the real graph; style-only like every mode. */
export type ChatMode = 'ask' | 'explain' | 'plan' | 'build' | 'orchestrate' | 'craft';

/**
 * WHERE a chat thread works, named rather than inferred (2026-08-21).
 *
 * The same vocabulary `work_sessions.workdir_mode` has always used, minus
 * `worktree`: that lane exists in the schema and has zero rows on any live
 * node, so chat does not offer what nobody has exercised. Widening this union
 * later costs one forward migration and one option in the composer.
 *
 *  * `project` — the linked project's `working_dir` AS IT STANDS, including
 *    anything uncommitted. No clone, no branch, and no requirement that the
 *    directory be a git repository at all.
 *  * `scratch` — a server-owned empty per-thread directory. Chosen explicitly,
 *    or defaulted to only when the Space links no project whatsoever.
 */
export type ChatWorkdirMode = 'project' | 'scratch';

/**
 * `chat.start` — the ONE door a chat is born from (176).
 *
 * It replaced `chat.threads.start`, which configured an ALREADY-POSTED root
 * message: the caller posted, then bound a thread to what it had posted, and
 * the chat was that message for the rest of its life. Here the chat entity is
 * created and its opening message is posted in one transaction, so there is no
 * window in which a chat exists without its first turn, and no id that means
 * "the message this conversation started from" rather than "the conversation".
 *
 * `aboutId` replaces the anchor the composer used to have to supply. A chat
 * anchors its own transcript now, so the entity a chat was opened ABOUT — the
 * Craft blueprint, the task, the pull request — is a relation (`about`), which
 * a human can see and correct, rather than a hidden binding column.
 */
/** Model credentials for one chat; secrets never travel in this selection. */
export interface ChatCredentialSelection {
  source: 'auto' | LaunchCredentialSource;
  /** Only for source=space. Absent means the space default. */
  credentialId?: EntityId;
}
export interface SetChatCredentialsInput {
  credentialSelection: ChatCredentialSelection;
  expectedConfigRevision?: number;
  clientMutationId?: string;
}
export interface SetChatCredentialsResult extends SetChatCredentialsInput {
  chatId: EntityId;
  configRevision?: number;
  credentialIntent?: import('./chat-runtime.js').ChatCredentialIntent;
  appliesAt?: 'next_claim';
}

/** Stop the chat's running turn. Queued turns behind it still run. */
export type InterruptChatInput = Record<string, never>;
export interface InterruptChatResult {
  chatId: EntityId;
  /** `requested`: the running turn will end and its done frame says how. `not_running`: nothing to stop. */
  disposition: 'requested' | 'not_running';
}

export interface StartChatInput {
  credentialSelection?: ChatCredentialSelection;
  reasoningEffort?: import('./launch-models.js').LaunchModelEffort | null;
  mcpSelections?: McpSelection[];
  spaceId: SpaceId;
  teammateId: EntityId;
  model: string;
  mode: ChatMode;
  workdirMode: ChatWorkdirMode;
  /**
   * Required when `workdirMode` is `project`, refused otherwise. The server
   * resolves the actual path from `projects.working_dir` — a caller never names
   * a directory for a project chat, so the id and the path cannot disagree.
   */
  projectId?: EntityId | null;
  /** Defaults to the opening body, trimmed to 240 characters. */
  title?: string | null;
  /** The opening turn. A chat is never created empty. */
  body: string;
  attachmentIds?: EntityId[];
  /** The entity this chat is about; written as an `about` edge. */
  aboutId?: EntityId | null;
  /** The opening turn's Coordinator team (328) — see `PostMessageInput.team`. */
  team?: ChatTurnTeam;
  clientMutationId: string;
}

export interface StartChatResult {
  chat: EntitySummary;
  /** The opening message, already queued as turn one. */
  messageId: EntityId;
  /**
   * Non-fatal notes on the start, never present empty. `vault_paste_redacted` (VAULT_PASTE_WARNING_CODE)
   * means the server's paste guard replaced secret-shaped text in the opening message or the title before
   * storing it.
   */
  warnings?: ResultWarning[];
}

/**
 * Atomically change the desired model, effort and optional credential choice.
 * Turns claimed after this mutation use its configuration revision; an active
 * turn retains its immutable snapshot. The catalog selects the harness and
 * inference provider. Switching harnesses keeps the tm8 conversation through
 * verified native resume or a bounded portable history seed.
 */
export interface SetChatModelInput {
  /**
   * A model admitted by the launch catalog and the chat adapter registry.
   *
   * The chat is addressed by the PATH (`/v2/chats/:id/model`) and so is absent
   * here, like every other `:id`-addressed command: two places to name the same
   * chat is two places for them to disagree.
   */
  model: string;
  reasoningEffort?: import('./launch-models.js').LaunchModelEffort | null;
  credentialSelection?: ChatCredentialSelection;
  expectedConfigRevision?: number;
  clientMutationId?: string;
}

export interface SetChatModelResult {
  chatId: EntityId;
  model: string;
  /** Server-resolved from the catalog; decides which API-key backend is used. */
  provider: string;
  agentTool?: string;
  reasoningEffort?: import('./launch-models.js').LaunchModelEffort | null;
  credentialSelection?: ChatCredentialSelection;
  credentialIntent?: import('./chat-runtime.js').ChatCredentialIntent;
  configRevision?: number;
  appliesAt?: 'next_claim';
}

export interface ChatTurnDeltaFrame {
  type: 'chat.turn.delta';
  chatId: EntityId;
  messageId: EntityId;
  seq: number;
  part: MessagePart;
}

export interface ChatTurnDoneFrame {
  type: 'chat.turn.done';
  chatId: EntityId;
  messageId: EntityId;
  usage: ChatTurnUsage | null;
}

export type ChatTurnFrame = ChatTurnDeltaFrame | ChatTurnDoneFrame;

/**
 * `chat.context` — the chat's context reading after one request (Chat Context).
 *
 * NOT a turn frame and NOT a message part: it is a fact about the THREAD, of
 * which only the latest matters, so it is published beside the turn stream
 * rather than appended to it (a part per request would fill the history). The
 * same reading is persisted on the chat row; see the chat state's `context`.
 */
export interface ChatContextFrame {
  type: 'chat.context';
  chatId: EntityId;
  context: SessionTranscriptContext;
}

/**
 * `chat.step` — what a chat is waiting for before its answer begins.
 *
 * A frame type of its own, for the reason `chat.context` has one: a reader takes
 * every turn frame that is not a delta as the end of the turn. It is live
 * information only. Nothing stores it, and a missed one is not sent again.
 */
export interface ChatStepFrame {
  type: 'chat.step';
  chatId: EntityId;
  turnId: EntityId;
  /** `connecting` waits for the chat's connectors; `thinking` means the model has the message. */
  step: 'starting' | 'connecting' | 'thinking';
  /** How many of the chat's connectors have answered. Not in `starting`. */
  connectors?: { ready: number; total: number };
  /** Names of the connectors left out because they failed a moment ago. */
  leftOut?: string[];
}

export interface ActivityItem { id: string; entityId?: EntityId | null; actor?: ActorSummary | null;
  verb: string; summary: Record<string, unknown>; createdAt: string; refId?: string | null;
  workSessionId?: EntityId | null }

export interface PresenceSnapshot { viewers: ActorSummary[]; typingActorIds: EntityId[]; updatedAt: string }

/** tm8 voice channels (LiveKit): one roster row per connected participant. */
export interface VoiceParticipant { memberId: EntityId; name: string }

/**
 * Server to client: who is in the voice rooms of a Space NOW, as the voice
 * server tells it. Always the whole Space, so a lost frame costs nothing and
 * nobody stays on the list after a reconnect. Sent to everybody who subscribes
 * to the Space, once on `subscribe` and again on each change. A node without
 * voice never sends it, which is how a client knows that it has none.
 *
 * Not a WorkspaceEvent: it has no seq and is in no log.
 */
export interface VoiceRoomsFrame {
  type: 'voice.rooms';
  spaceId: SpaceId;
  /** Only rooms with somebody in them. */
  rooms: { voiceChannelId: EntityId; participants: VoiceParticipant[] }[];
}

/** When the talk of a voice room is handed to its session. To be spoken to always does. */
export interface VoiceTalkSettings {
  /** The running session behind the room. Null: none, and then nothing leaves the room. */
  sessionId: EntityId | null;
  /** When the decision model says that they turned to something else. */
  onSubject: boolean;
  /** When something was said that is work, a question or a decision, after a short silence. */
  onWork: boolean;
  /** When nobody has spoken for so many seconds. */
  afterPauseSec: number | null;
  everyMin: number | null;
  /** When the last one has left. */
  atEnd: boolean;
  /** Which decision model is asked about each sentence. Null: the one the Space has a key for, Jev first. */
  decides: VoiceDecider | null;
  /** What it answers to besides "tm8", in any script. */
  wakeWords: string[];
}

export type VoiceDecider = 'jev' | 'gemini';
/** Why the talk was handed to the session. */
export type VoiceHandover = 'called' | 'work' | 'subject' | 'pause' | 'time' | 'end';

/** So sure must the decision model be, 0 to 1: that they speak to tm8, that the subject ended, that it is work, and that it is work to write down. */
export const VOICE_SURE = { called: 0.65, closed: 0.8, work: 0.7, card: 0.85, lasting: 0.8 } as const;

/**
 * Where a spoken line is. Sent to the session: when, and why then. Else why not: `deciding`, the model is asked; `soon`, it goes
 * after a short silence; `busy`, it goes when the session has answered; `later`, it goes with the next handover; `talk`, small
 * talk, which goes only along with something else; `nobody`, no session is connected; `trouble`, the session was not reached;
 * `long`, too much was said for one message, and the newest went.
 */
export type VoiceLineState =
  | { sent: true; at: string; why: VoiceHandover }
  | { sent: false; because: 'deciding' | 'soon' | 'busy' | 'later' | 'talk' | 'nobody' | 'trouble' | 'long' };

/** One thing that happened behind the talk of a voice room: what was asked of a model, what it answered, what followed. */
export type VoiceEvent = { id: string; at: string } & (
  | { what: 'heard'; name: string; text: string; typed: boolean }
  /** `answer` null: it did not answer, and `why` says why. The numbers are how sure it is, 0 to 1. */
  | {
      what: 'decided'; by: VoiceDecider; text: string; ms: number; usd: number; why: string | null; wrong: boolean;
      answer: { kind: 'task' | 'decision' | 'question' | 'talk'; sure: number; forName: string | null; taskTitle: string | null; called: number; closed: number; lasting: number } | null;
      /** What code did with it. `unsure`: not sure enough for a card. `twice`: there is such a card or task. `passing`: something to do right now in the talk, and no task. `short`: too few words for a task. `kept`: it goes with the next handover. */
      then: ('card' | 'unsure' | 'twice' | 'passing' | 'short' | 'called' | 'subject' | 'kept' | 'nothing')[];
    }
  | { what: 'sent'; why: VoiceHandover; lines: number; body: string }
  | { what: 'held'; why: VoiceHandover; because: 'talk' | 'busy' | 'nobody' }
  | { what: 'answered'; text: string; ms: number | null }
  | { what: 'card'; by: VoiceDecider | 'claude'; title: string }
  | { what: 'pressed'; name: string; title: string; end: 'done' | 'no' }
  | { what: 'trouble'; text: string }
);

/** Something tm8 proposes in a voice room. It is done by the page of the person who presses it. */
export interface VoiceCard {
  id: string;
  kind: 'task' | 'add';
  title: string;
  text: string;
  /** The sentence it came from. */
  from: string | null;
  by: VoiceDecider | 'claude';
  forId: EntityId | null;
  /** As it was said, also where nobody of that name was found. */
  forName: string | null;
  /** `add`: the task that exists. */
  taskId: EntityId | null;
  taskTitle: string | null;
  state: 'open' | 'done' | 'no';
  entityId: EntityId | null;
  endedBy: string | null;
}

/**
 * What was said in a voice room and what came of it, as ONE person in the room
 * reads it: `GET /v2/voice/talk/<room>`, and the answer of every POST to it.
 */
export interface VoiceTalkState {
  on: boolean;
  onBy: string | null;
  settings: VoiceTalkSettings;
  /** Whether a decision model answers here. Null: nobody has spoken yet. */
  judges: boolean | null;
  session: { id: EntityId; title: string; status: string } | null;
  /** It was spoken to and has not answered yet. */
  waits: boolean;
  lines: { id: string; memberId: EntityId; name: string; text: string; at: string; typed: boolean; state: VoiceLineState }[];
  cards: VoiceCard[];
  /** Open cards that are shown to somebody else. */
  others: number;
  said: { id: string; text: string; at: string }[];
  /** What happened, oldest first. Only the newest are kept. */
  events: VoiceEvent[];
  /** So many questions are with the decision model now. */
  deciding: number;
  /** Since when it has been spoken to without an answer. */
  waitsSince: string | null;
  /** So many sentences the session has not been sent. */
  unsent: number;
  /** Since the room was entered: how often the decision model was asked, how often it did not answer, what that cost, and how many answers people marked as wrong. */
  spent: { asked: number; failed: number; usd: number; wrong: number };
}

export type VoiceTalkInput =
  | { do: 'listen'; on: boolean }
  /** `level`: how loud, 0 to 1. Of two microphones that heard one sentence, the louder one's line stays. */
  | { do: 'say'; text: string; level: number; typed?: boolean }
  | { do: 'catch' }
  | { do: 'set'; settings: Partial<VoiceTalkSettings> }
  | { do: 'card'; id: string; end: 'done' | 'no'; entityId?: EntityId | null }
  /** An answer of the decision model, by the id of its event. */
  | { do: 'wrong'; id: string; wrong: boolean };

/** The topic under which the voice server tells the pages in a room that the talk has moved. */
export const VOICE_TALK_TOPIC = 'tm8.talk';

// ---------------------------------------------------------------------------
// Realtime event contract (§5)
//
// ⚠ AM-2 §3 AMENDMENT INSIDE §1 (flagged for the UI team): the event shape
// here deliberately DIVERGES from the UI snapshot. The bare `eventId` field is
// replaced by a mandatory envelope `{spaceId, seq, occurredAt, schemaVersion}`
// on every event, and `clientMutationId?` widens to ALL mutation-derived
// variants (not just entity/edge). Dedupe/ordering key = (spaceId, seq).
// This is the only intentional §1 divergence besides the `limit_exceeded`
// taxonomy code below.
// ---------------------------------------------------------------------------

/** Bump when the event envelope or a payload shape changes incompatibly. */
export const WORKSPACE_EVENT_SCHEMA_VERSION = 1;

/**
 * AM-2 §3: the envelope every WorkspaceEvent carries on the multiplexed
 * socket and the poll fallback. `seq` is a per-space monotonic sequence
 * assigned by the durable event log — it is the client's dedupe key, ordering
 * key, and the basis of the `events.poll` `since` cursor. For the ephemeral
 * presence/typing events (DEV-4, never on the durable stream) `seq` is
 * channel-local and MUST NOT be used as a durable cursor.
 */
export interface WorkspaceEventEnvelope {
  spaceId: SpaceId;
  /** Per-space monotonic; gaps allowed, order is authoritative. */
  seq: number;
  occurredAt: string;
  schemaVersion: number;
}

/**
 * Every event carries its full typed payload — there are NO bare-entity-id
 * variants that force a refetch (AM-2 §3). `clientMutationId` is present on
 * every event derived from a ledgered mutation and echoes the originating
 * command's id for optimistic reconciliation (DEV-9); presence/typing are
 * client-synthesized and never carry one.
 */
export type WorkspaceEvent = WorkspaceEventEnvelope & (
 | { type: 'entity.seen'; entityId: EntityId; seenAt: string; clientMutationId?: string }
 | { type: 'entity.upsert'|'entity.deleted'; entity: EntitySummary; clientMutationId?: string }
 /**
  * The entity's recency hint moved and NOTHING ELSE did — an edge was written
  * to it, a message landed on it. It is deliberately NOT an `EntitySummary`:
  * carrying one would defeat the point, which is that 34% of all entity events
  * were full 462-byte snapshots of a row whose only mover was a timestamp
  * (migration 165 has the census).
  *
  * A consumer that folds this must guard on `activityAt`, NOT on `version` —
  * the whole class of events is defined by `version` NOT having changed, so a
  * version guard compares a field this event never moves.
  *
  * `kind` rides along so a consumer can act without a lookup; the client's
  * session-liveness cadence keys on `work_session` and holds no entity cache
  * at that layer.
  */
 | { type: 'entity.activity_touched'; id: EntityId; kind: EntityKind; activityAt: string;
     clientMutationId?: string }
 | { type: 'edge.upsert'|'edge.deleted'; edge: EdgeView; clientMutationId?: string }
 /**
  * Spec D1 §4.6 (299). The two halves of a session's state move separately and
  * say so separately: the OUTCOME of the work, and the PROCESS. Both come from
  * triggers on `work_sessions`, so every writer emits them. They do not replace
  * the session's `entity.upsert` (which still carries the full summary); they
  * are the signal a consumer listens to for the from -> to.
  */
 | { type: 'session.outcome_changed'; sessionId: EntityId; from: WorkSessionOutcome; to: WorkSessionOutcome;
     outcomeBy: EntityId | null; receiptMessageId: EntityId | null;
     outcomeSource: WorkSessionOutcomeSource | null; clientMutationId?: string }
 | { type: 'session.process_changed'; sessionId: EntityId; from: WorkSessionStatus; to: WorkSessionStatus;
     endedKind: WorkSessionEndedKind | null; endedReason: string | null;
     /** 403: the node that recorded this ending itself (a ghost, a lost or auto-closed session). Absent otherwise. */
     endedByNode?: string;
     clientMutationId?: string }
 /**
  * 489: something was said inside this session, between its agent and a helper or between helpers. It names the session and
  * holds no text: whether a reader may read that, the reads of Talk decide (talk.ts).
  */
 | { type: 'session.talk_changed'; sessionId: EntityId; clientMutationId?: string }
 /**
  * A `working_on` claim ended (Spec D1 §6.3 R4). The edge row is KEPT with
  * `props.endedAt`/`props.endReason` (its own `edge.upsert` carries that); this
  * names the ending so the map can play it without diffing props.
  */
 | { type: 'edge.ended'; edgeId: string; edgeType: 'working_on'; sourceId: EntityId; targetId: EntityId;
     endReason: ClaimEndReason; endedAt: string; clientMutationId?: string }
 | { type: 'message.created'|'message.updated'|'message.deleted'; anchorId: EntityId;
     // ENVELOPE provenance, sitting next to `anchorId` (the target): the SENDER
     // work session the message was authored FROM, so a consumer can animate a
     // message travelling from session A to session B. It is the recorder-owned
     // `authored_from` edge's `dst_id`, hydrated live at map time — it is NOT on
     // `CoreEntityState kind:'message'` and NOT on MessageView, because it is a
     // fact about the delivery envelope, not about the message entity. Optional
     // and nullable: human-authored messages have no `authored_from` edge, and
     // rows captured before this field must stay valid under `assertWorkspaceEvent`.
     sourceWorkSessionId?: EntityId | null;
     message: MessageView; clientMutationId?: string }
 | { type: 'counter.changed'; entityId: EntityId; counters: EntityCounters; clientMutationId?: string }
 | { type: 'activity.created'; activity: ActivityItem; clientMutationId?: string }
 | { type: 'notification.created'|'notification.read'; notification: NotificationItem; clientMutationId?: string }
 | { type: 'menu.updated'; menu: MenuConfig; clientMutationId?: string }
 | { type: 'space.default_channel.updated'; channelId: EntityId | null;
     settingsRevision: number; clientMutationId?: string }
 // Styles (284, spec §4.3). RPC-authored passthrough rows. The first two are
 // RECIPIENT-TARGETED: one row per active membership of the owner, with
 // `recipient_member_id` set, so a personal style or a preference never reaches
 // another member's socket. `doc` is null on a delete.
 | { type: 'personal_style.updated'; id: string; version: number; doc: StyleDoc | null;
     resolvedHash: string | null; deleted: boolean; clientMutationId?: string }
 | { type: 'identity.style_prefs.updated'; currentStyle: string; darkStyle: string | null;
     followOs: boolean; revision: number; currentHash: string | null; clientMutationId?: string }
 | { type: 'space.style_default.updated'; defaultStyle: string; revision: number;
     clientMutationId?: string }
 // Git facts on the durable stream (Tier 4 git×graph). RPC-authored
 // passthrough rows: the SQL authors (db/migrations/083) build these payloads
 // contract-shaped, discriminant included — see mapper.ts
 // RPC_AUTHORED_PASSTHROUGH for the membership rules they satisfy.
 | { type: 'git.commit_recorded'; commitEntityId: EntityId; repo: string; sha: string;
     provider: string; clientMutationId?: string }
 | { type: 'git.pr_state_changed'; prEntityId: EntityId; repo: string; number: number;
     previousState: 'open'|'merged'|'closed'|'draft'; state: 'open'|'merged'|'closed'|'draft';
     headSha?: string | null; clientMutationId?: string }
 | { type: 'git.worktree_status_changed'; worktreeEntityId: EntityId; projectId: string;
     branch: string; previousStatus: 'active'|'merged'|'abandoned'|'deleted';
     status: 'active'|'merged'|'abandoned'|'deleted'; clientMutationId?: string }
 | { type: 'project.association.corrected'; result: EdgeCorrectionResult; clientMutationId?: string }
 | { type: 'handoff.prepared'|'handoff.delivery_settled'|'handoff.recorded'|'handoff.withdrawn';
     handoff: HandoffView; clientMutationId?: string }
 | { type: 'message.delivery_reserved'|'message.delivery_settled';
     delivery: MessageDeliveryRecord; clientMutationId?: string }
 | { type: 'message.attachments.updated'; message: MessageView; clientMutationId?: string }
 | { type: 'interaction_profile.proposed'|'interaction_profile.updated'|'interaction_profile.activated'|'interaction_profile.retired';
     profile: InteractionProfileView; clientMutationId?: string }
 | { type: 'interaction_profile.validated'; validation: ProfileValidationView; clientMutationId?: string }
 | { type: 'interaction_profile.default_updated';
     target: { type: 'team_member'; value: TeammateProfileDefaultView }
       | { type: 'space'; value: SpaceProfileDefaultView };
     clientMutationId?: string }
 | { type: 'work_session.profile_pinned'|'work_session.profile_repinned';
     pin: InteractionProfilePinView; clientMutationId?: string }
 | { type: 'presence.changed'; entityId: EntityId; presence: PresenceSnapshot }
 | { type: 'typing.changed'; anchorId: EntityId; typingActorIds: EntityId[] });

/**
 * DEV-4: presence/typing are CLIENT-SYNTHESIZED, ephemeral events. They stay in
 * the WorkspaceEvent union but NEVER ride the durable `subscribe` stream — they
 * arrive only on the separate `subscribePresence` channel.
 */
export type PresenceWorkspaceEvent =
  Extract<WorkspaceEvent, { type: 'presence.changed' | 'typing.changed' }>;

/** The durable event stream (`subscribe`) emits exactly these. */
export type DurableWorkspaceEvent = Exclude<WorkspaceEvent, PresenceWorkspaceEvent>;

// ---------------------------------------------------------------------------
// The CLIENT→SERVER control channel on the same socket (§5)
//
// Everything above this line travels server→client. This block is the only
// traffic that travels the other way, and it is being ADDED to complete three
// requirements the contract had already adopted but could not express:
//
//   1. Semantic delivery of AUTHORIZED durable events. `events.subscribe` is
//      ONE multiplexed socket for the whole workspace (T-L10), so the server
//      cannot know which Spaces a connection wants until the connection says
//      so. Without `subscribe`/`unsubscribe` the fan-out has no recipients and
//      every durable event is delivered to nobody.
//   2. Reconnect/replay reconciliation. A client that dropped and returned must
//      be able to name the last seq it durably applied, or it silently loses
//      the gap — `resume`.
//   3. Presence. `presence` toggles the ephemeral channel. Note this is not a
//      new idea: the DEV-4 note above ALREADY says presence events "arrive only
//      on the separate `subscribePresence` channel", naming a client-driven
//      toggle that had no wire shape to be driven by.
//
// A query string on the upgrade cannot serve these: it is evaluated ONCE, so it
// can express an initial subscribe and a resume cursor but can NEVER express
// subscribing to an additional Space, unsubscribing, or toggling presence on a
// live socket without tearing the socket down and rebuilding it.
//
// DELIBERATELY NOT HERE, and flagged rather than decided: (a) a server→client
// acknowledgement telling a client its subscribe was refused — without it an
// unauthorized subscribe is indistinguishable from an authorized-but-quiet
// Space; (b) a `schemaVersion` on control frames. Both are real questions and
// both would widen this beyond the three adopted requirements, so they are
// raised for arbitration instead of being settled here.
// ---------------------------------------------------------------------------

/**
 * How many Spaces one `subscribe`/`unsubscribe` frame may name.
 *
 * The wire is untrusted input: without a bound, one frame can ask the server to
 * allocate and authorize an unbounded set. Bounded for the same reason
 * `events.poll` clamps `limit` rather than trusting it.
 */
export const MAX_CONTROL_FRAME_SPACES = 100;

/**
 * A control frame sent BY A CLIENT to the server over `events.subscribe`.
 *
 * `subscribe` and `resume` are deliberately separate frames rather than one
 * `subscribe {since?}`. They are different requests: `subscribe` is idempotent
 * membership in the fan-out, `resume` is a replay of stored events from a
 * cursor. Merging them would make every re-subscribe implicitly re-replay, and
 * would leave a client that is ALREADY subscribed and has merely detected a gap
 * with no way to ask for the gap without a redundant subscribe.
 *
 * Subscribing is NOT a way around read authorization: the server authorizes
 * every named Space against the same membership predicate that guards
 * `spaces.get`, and a Space the caller may not read is never added to the
 * connection's fan-out set.
 */
export type WorkspaceControlFrame =
  /** Add these Spaces to this connection's durable fan-out set. */
  | { type: 'subscribe'; spaceIds: SpaceId[] }
  /** Remove these Spaces from it. */
  | { type: 'unsubscribe'; spaceIds: SpaceId[] }
  /** Toggle the ephemeral presence channel for the Spaces already subscribed (DEV-4). */
  | { type: 'presence'; on: boolean }
  /**
   * Replay stored events for `spaceId` after `since`.
   *
   * `since` is the per-Space `seq` from the AM-2 §3 envelope — the last seq the
   * client durably applied — not a timestamp and not an opaque cursor.
   */
  | { type: 'resume'; spaceId: SpaceId; since: number }
  /**
   * Announce this caller's ephemeral presence at `entityId` (requirement 3).
   *
   * WHY THIS EXISTS, since it is the frame that is easiest to mistake for scope
   * growth: a presence-channel TOGGLE with no presence WRITER satisfies the
   * channel and not the requirement — `presence.get` would have no source and
   * would return empty viewers for every entity forever, which is the same
   * "green badge over an absence" construct `poll.ts` refuses for `events.poll`.
   * The toggle says "send me presence"; this says "here is some".
   *
   * `spaceId` is what gets AUTHORIZED. It is not trusted as a fact about where
   * `entityId` lives: the store is keyed by `(spaceId, entityId)` and
   * `presence.get` resolves an entity's REAL Space before reading, so a caller
   * that names the wrong Space writes into a bucket nobody ever reads. The lie
   * is self-neutralizing and costs no extra read on the write path.
   *
   * Ephemeral by construction (DEV-4): this never produces a durable row, never
   * advances the durable cursor, and is not replayable.
   */
  | { type: 'presence.set'; spaceId: SpaceId; entityId: EntityId; viewing: boolean; typing: boolean }
  /**
   * Tell me when the agent of this session has said something: a
   * `transcript.grew` frame at once, and one whenever there is more. Allowed to
   * whoever may read `execution.transcript` of it, and asked again while it
   * goes on. Goes on until `transcript.unwatch` or the end of the socket.
   *
   * SEND IT ONLY TO A SERVER WHOSE TRANSCRIPT PAGE CARRIED `end`. An older one
   * answers a frame it does not know as a refused `subscribe`.
   */
  | { type: 'transcript.watch'; sessionId: EntityId }
  | { type: 'transcript.unwatch'; sessionId: EntityId }
  /**
   * Workspace remote bridge (Spec C §1): announce or refresh this window as a
   * live Workspace instance. Authorized like `subscribe`; the member is derived
   * from the socket's identity, never sent. Re-sent on change and as a heartbeat.
   */
  | {
      type: 'workspace.register';
      spaceId: SpaceId;
      instanceId: string;
      windowId: string;
      focused: boolean;
      visible: boolean;
      view: string;
      mounted: boolean;
      revision: number;
      lastFocusedAt?: string;
      /** `multiWorkspace`: this window keeps per-workspace queues (S9/S10). Absent: an old window. */
      caps?: WorkspaceWindowCap[];
      /** The workspace the window shows; null = the synthetic "Main". */
      workspaceId?: string | null;
    }
  /** Give up an instance. Unauthorized, like `unsubscribe`. */
  | { type: 'workspace.unregister'; instanceId: string }
  /**
   * The window's answer to a forwarded `workspace.command`. Honoured only on
   * the connection that owns `instanceId`.
   */
  | { type: 'workspace.result'; instanceId: string; requestId: string; result: Record<string, unknown> }
  /**
   * Spec D §3: a command this window committed locally, for the node to apply
   * to the stored workspace. `ids` are the ids its reducer minted, in order, so
   * the node's reduce produces the identical result. Accepted only from a
   * registered window on a human (browser / auto-owner) socket.
   */
  | {
      type: 'workspace.apply';
      spaceId: SpaceId;
      instanceId: string;
      requestId: string;
      env: Record<string, unknown>;
      ids: string[];
      /**
       * The workspace the window committed it in (R9): a string applies there,
       * null means the synthetic "Main" it saw, absent is an old window (S9:
       * the active workspace).
       */
      workspaceId?: string | null;
    }
  /** Spec D §6: the one-time import of this browser's legacy workspace state. */
  | {
      type: 'workspace.import';
      spaceId: SpaceId;
      instanceId: string;
      state: Record<string, unknown>;
      drafts: { draftId: string; kind: string; values: Record<string, unknown> }[];
      /** Only null: an import only ever creates the first workspace. */
      workspaceId?: null;
    }
  /** Spec D §3: a debounced draft write (per-field, last writer wins). */
  | {
      type: 'workspace.draft.patch';
      spaceId: SpaceId;
      instanceId: string;
      draftId: string;
      kind: string;
      fields: Record<string, { v?: unknown; base: number }>;
      /** Must own the draft; absent: the draft's owner. */
      workspaceId?: string;
    };

/** Spec D §3, node → the identity's windows only: the stored workspace after a commit. */
export interface WorkspaceStateFrame {
  type: 'workspace.state';
  spaceId: SpaceId;
  revision: number;
  /** Null when this identity has no workspace row in the space yet. */
  state: Record<string, unknown> | null;
  /** Whose state this is; null = the synthetic "Main". Old windows ignore it. */
  workspaceId: string | null;
  /** Whether it is the active workspace. A window without `multiWorkspace` only ever gets the active one. */
  active: boolean;
  /**
   * What caused this commit: the window command it answers (`instanceId`), or
   * for an HTTP write (an agent or the CLI) who made it (`actor`), so the UI
   * can name them (API doc §7.3).
   */
  cause?: {
    instanceId?: string;
    requestId: string;
    result: Record<string, unknown>;
    actor?: { actorClass: 'human' | 'agent'; actorName?: string };
  };
}

/** Spec D §3, node → the sending window only: a command it sent that did not commit. */
export interface WorkspaceAppliedFrame {
  type: 'workspace.applied';
  spaceId: SpaceId;
  requestId: string;
  /** The workspace the command resolved to; absent when it was refused before resolving. */
  workspaceId?: string | null;
  result: Record<string, unknown>;
}

/** Spec D §3, node → the identity's windows: one draft's values after a write. */
export interface WorkspaceDraftFrame {
  type: 'workspace.draft';
  spaceId: SpaceId;
  /** The workspace that owns the draft. */
  workspaceId: string | null;
  draftId: string;
  kind?: string;
  revision: number;
  /** `{name: {v, r}}` — each field's value and revision. Absent when deleted. */
  fields?: Record<string, { v: unknown; r: number }>;
  deleted?: boolean;
  /** The window whose write this was (it already shows the values). */
  sourceInstanceId?: string;
}

/**
 * Multiple workspaces (API doc 01a115c4 §7.3), node → the identity's CAPABLE
 * windows only: the active workspace changed. The new active state and its
 * drafts follow, then a `workspace.summary`.
 */
export interface WorkspaceSwitchedFrame {
  type: 'workspace.switched';
  spaceId: SpaceId;
  workspaceId: string;
  previousWorkspaceId: string | null;
  listRevision: number;
  at: string;
}

/** §7.3, capable windows only: the workspace list after any change to it. Drop one older than the last seen `listRevision`. */
export interface WorkspaceSummaryFrame {
  type: 'workspace.summary';
  spaceId: SpaceId;
  listRevision: number;
  activeWorkspaceId: string | null;
  items: WorkspaceSummary[];
  cause?: { kind: WorkspaceSummaryCauseKind; workspaceId: string; actorClass: 'human' | 'agent'; actorName?: string };
}

/** §7.3, capable windows only: an agent's Switch/Stay or Delete/Keep prompt, on open and on every state change (D8). */
export interface WorkspacePromptFrame {
  type: 'workspace.prompt';
  spaceId: SpaceId;
  prompt: WorkspacePrompt;
}

/** §7.3, the sending capable window only: its `workspace.draft.patch` was not written. */
export interface WorkspaceDraftRejectedFrame {
  type: 'workspace.draft.rejected';
  spaceId: SpaceId;
  workspaceId: string | null;
  draftId: string;
  reason: 'workspace_not_found' | 'not_found' | 'limit_exceeded' | 'payload_too_large';
}

/**
 * Server → ONE client: run a Workspace command in that window (Spec C §1).
 * Sent to the connection that owns `instanceId`, never fanned out. The window
 * dispatches it with `source: 'remote'` and answers with `workspace.result`.
 */
export interface WorkspaceBridgeCommandFrame {
  type: 'workspace.command';
  requestId: string;
  instanceId: string;
  command: string;
  args?: unknown;
  expectedRevision?: number;
  /** The resolved target workspace (API doc §7.3). */
  workspaceId?: string | null;
  /** Who is behind the call: an agent session, or the human's own CLI. */
  actorClass: 'human' | 'agent';
  /** The calling actor's display name, for the window's "<name> opened …" notice. */
  actorName?: string;
}

/**
 * The ONLY server→client message on this socket that is not a `WorkspaceEvent`.
 *
 * Without it a refused `subscribe` is indistinguishable from a Space that is
 * simply quiet, and a client would wait forever on events it will never be sent
 * — the same "cannot tell 'not allowed' from 'nothing here'" defect that makes
 * an always-empty read dishonest. The authorizer is the thing that must ship
 * with the control protocol, and this is the only side of it a client can see.
 *
 * `type` is namespaced `control.*`, which cannot collide with any
 * `WorkspaceEvent` variant, so a client discriminates on `type` as it already
 * does and never has to parse two competing shapes.
 */
export interface WorkspaceControlAck {
  type: 'control.refused';
  /** Present when the refusal was about a watched session. */
  sessionId?: EntityId;
  /** Which frame was refused. */
  frame: WorkspaceControlFrame['type'];
  /** Present when the refusal was about a specific Space. */
  spaceId?: SpaceId;
  /** `forbidden` = the authorizer said no. `malformed` = it was not a valid frame. */
  reason: 'forbidden' | 'malformed';
}

// Facade-defined: notification row backing the Inbox screen (route matrix:
// "notification rows with target EntitySummary, actor, kind, read state and
// timestamp").
export interface NotificationItem {
  id: string;
  spaceId: SpaceId;
  kind: 'mention' | 'assignment' | 'award' | 'unblock' | 'review_request' | 'stale' | string;
  actor?: ActorSummary | null;
  target?: EntitySummary | null;
  message?: string;
  recipient: ActorSummary;
  readAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Commands / mutation contract (§4)
// ---------------------------------------------------------------------------

/**
 * Closed error set (04-COMMUNICATION-MODEL §4, adopted via DEV-8).
 *
 * ⚠ AM-2 §4 AMENDMENT INSIDE §1 (flagged for the UI team): `limit_exceeded`
 * is added for governance caps — a refusal because a countable resource limit
 * is at capacity (e.g. the execution.spawn per-node/per-space session
 * concurrency cap). Distinct from `rate_limited` (request-frequency
 * throttling): same 429 status, retryable once capacity frees.
 */
/** Closed W0-dossier error subset used by the adopted amendment family. */
export type ErrorCode =
  | 'invalid_input' | 'forbidden' | 'not_found' | 'conflict'
  | 'invariant_violation' | 'limit_exceeded' | 'not_implemented';

export type AmendmentErrorReason =
  | 'use_message_send' | 'automated_wake_limit' | 'session_contact_forbidden'
  | 'handoff_forbidden' | 'message_batch_identity_mismatch'
  | 'feed_scope_not_applicable' | 'feed_item_not_in_scope'
  | 'project_not_linked' | 'project_association_cap' | 'project_over_cap'
  | 'menu_revision_conflict' | 'menu_upgrade_required'
  | 'profile_not_validated' | 'profile_referenced_default' | 'profile_retired'
  | 'profile_principal_required' | 'profile_capture_mode_reserved'
  | 'attachment_edge_owned';

/** Typed fields admitted by the W0 amendment family on `error.details`. */
export interface ErrorDetails {
  reason: string;
  currentVersion?: number;
  currentRevision?: number;
  currentMenu?: MenuConfig;
  activeLinks?: number;
  deliveryId?: string;
}

export type CommandErrorCode =
  | 'invalid_input' | 'invalid_cursor'
  | 'unauthenticated' | 'forbidden' | 'not_found'
  | 'version_conflict' | 'conflict' | 'invariant_violation'
  | 'payload_too_large' | 'rate_limited' | 'limit_exceeded'
  | 'not_implemented' | 'upstream_unavailable'
  | 'not_community_admin'
  /** c904 §2.5: the never-drop core does not fit the caller's `totalBytes`. */
  | 'context_budget_too_small'
  /**
   * Forms (FORMS-DESIGN §6). `form_answers_invalid` carries
   * `FormAnswersInvalidDetails` ({reason, issues[{key, code, message}]}).
   */
  | 'form_answers_invalid' | 'form_not_open' | 'form_structure_frozen'
  | 'form_response_limit' | 'form_respondent_not_allowed';

export const ERROR_STATUS: Record<CommandErrorCode, number> = {
  invalid_input: 400, invalid_cursor: 400,
  unauthenticated: 401, forbidden: 403, not_found: 404,
  version_conflict: 409, conflict: 409, invariant_violation: 409,
  payload_too_large: 413, rate_limited: 429, limit_exceeded: 429,
  not_implemented: 501, upstream_unavailable: 503,
  not_community_admin: 403,
  context_budget_too_small: 422,
  form_answers_invalid: 422, form_not_open: 409, form_structure_frozen: 409,
  form_response_limit: 409, form_respondent_not_allowed: 403,
};

export const RETRYABLE_BY_DEFAULT = new Set<CommandErrorCode>(['rate_limited', 'limit_exceeded', 'upstream_unavailable']);

let requestSeq = 0;

/**
 * Typed command failure mirroring the wire error body
 * `{ error: { code, message, details?, requestId, retryable } }` (04 §4).
 * `status` is the HTTP mapping; a `version_conflict` carries
 * `current: EntityDetail`.
 */
export class CollabError extends Error {
  readonly code: CommandErrorCode;
  readonly status: number;
  readonly requestId: string;
  readonly retryable: boolean;
  readonly current?: EntityDetail;
  readonly details?: Record<string, unknown>;

  constructor(code: CommandErrorCode, message: string,
              opts: { current?: EntityDetail; details?: Record<string, unknown>; retryable?: boolean } = {}) {
    super(message);
    this.name = 'CollabError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    requestSeq += 1;
    this.requestId = `req_${requestSeq.toString(36).padStart(6, '0')}`;
    this.retryable = opts.retryable ?? RETRYABLE_BY_DEFAULT.has(code);
    this.current = opts.current;
    this.details = opts.details;
  }
}

export function isCollabError(e: unknown): e is CollabError {
  return e instanceof CollabError;
}

/**
 * Facade-defined: opaque undo handle returned by cheaply-invertible commands,
 * redeemable at `undo()` within a 5-minute TTL (DEV-11, 04 §5).
 */
export interface UndoToken { token: string; label: string; expiresAt?: string }

/**
 * An advisory the server attached to a SUCCESSFUL command: something the
 * caller asked for was normalised or not stored, and why. Never a refusal.
 */
export interface ResultWarning { code: string; message: string }

export interface CommandResult {
  entity?: EntityDetail;
  edge?: EdgeView;
  activity?: ActivityItem;
  patches: EntitySummary[];
  undo?: UndoToken;
  /** Present only when the server has something to say (e.g. `header_not_stored`). */
  warnings?: ResultWarning[];
}

/** Common envelope on every command (§4 preamble). */
export interface CommandContext {
  actorId?: EntityId;
  clientMutationId?: string;
  /**
   * Work session that originated this command. The database authorizes the
   * claimed session against the resolved actor before recording provenance.
   */
  workSessionId?: EntityId;
}

/** A node-local, named route to another tm8 Server. Credentials are a later transport concern. */
export interface ServerConnection {
  id: string;
  name: string;
  baseUrl: string;
  username?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServerConnectionCreateInput extends CommandContext {
  clientMutationId: string;
  name: string;
  baseUrl: string;
  username?: string | null;
}

export interface ServerConnectionDeleteInput extends CommandContext {
  clientMutationId: string;
}

/** Private, per-identity contact details. Omit a key to keep it, send null to clear it.
 * The contact email is independent of account and shared profile email. */
export interface IdentityProfileContacts {
  email?: string | null;
  phone?: string | null;
  linkedin?: string | null;
  github?: string | null;
}

/**
 * `identity.profile.update` — the caller writes their own profile.
 *
 * Deliberately NO `actorId`: a profile belongs to an identity, not to a
 * per-space actor, so acting-as is meaningless here and `--as` must be
 * refused rather than ignored. There is likewise no field naming whose
 * profile to write — the subject is always the bound identity.
 *
 * All fields optional; only provided fields are written. `globalId` carries
 * the cross-server display binding in `issuer:subject` shape. It is a display
 * claim, never an authorization input (Identity v2 invariant I6).
 */
export interface IdentityProfileUpdateInput {
  clientMutationId: string;
  displayName?: string;
  avatar?: string;
  /** Legacy shared profile email. Private edits belong in contacts.email. */
  email?: string;
  globalId?: string;
  contacts?: IdentityProfileContacts;
}

/** The display profile only. Private contacts never enter the command result or replay ledger. */
export interface IdentityProfileView {
  identityId: string;
  displayName: string | null;
  avatar: string | null;
  email: string | null;
  globalId: string | null;
}

/**
 * `TM8_SPACE_SESSIONS` — which sessions this server pins to one space (W3):
 * `off` pins none, `agents` (the default) pins agent sessions, `enforce` also
 * requires a human to enter a space (`auth.space.enter`) before acting in it.
 */
export type SpaceSessionsMode = 'off' | 'agents' | 'enforce';

/** `identity.get` — who the caller is, and how this server gates spaces. */
export interface IdentityGetResult {
  identityId: string;
  accountId: string;
  username: string;
  /** Only requested by settings with includeContacts=true on a human session. */
  contacts?: IdentityProfileContacts;
  displayName: string | null;
  avatar: string | null;
  email: string | null;
  globalId: string | null;
  isNodeAdmin: boolean;
  isOwner: boolean;
  status: string;
  actingAs: string | null;
  memberships: Array<{ spaceId: string; memberId: string; role: string }>;
  /**
   * The node's space-sessions mode, so a client knows up front whether a
   * space pin is required instead of discovering it from a 403. A node that
   * predates the field omits it; read absent as "unknown", not `agents`.
   */
  spaceSessions?: SpaceSessionsMode;
  /**
   * The caller's style preference (styles spec §4.1), embedded so the shell
   * learns it in the round trip it already makes. `null` = never chosen: the
   * viewer gets the space default. Absent on a node that predates styles.
   */
  stylePrefs?: StylePrefsView | null;
}

// ---------------------------------------------------------------------------
// auth.* — local accounts (Identity v2 Stage 1, doc 4 §6).
//
// None of these extend CommandContext: an actor is a per-space authoring
// persona and has no meaning on the authentication surface, and auth commands
// are deliberately outside the idempotency ledger (a session row is not a
// graph mutation; a retried login mints a second session, which is correct).
// Strict schemas therefore refuse `actorId`/`clientMutationId` on the wire.
// ---------------------------------------------------------------------------

/**
 * Whether a command operation's DTO accepts `clientMutationId` at all.
 *
 * The paragraph above is the rule; this is the rule stated once so a caller can
 * ask instead of assuming. It exists because a transport that supplies an id
 * for the DTOs that require one must not supply it to the DTOs that forbid it —
 * doing so made every `auth.signup`/`auth.login`/`auth.logout` fail contract
 * validation with `Unrecognized key(s): 'clientMutationId'` whenever the
 * command ledger was disabled, which is the default.
 */
export function commandAcceptsClientMutationId(opName: string): boolean {
  return !opName.startsWith('auth.');
}

/**
 * How a session authenticates thereafter. `agent` and `agent_runtime` are
 * internal mints, never accepted by `auth.login`. `link` (W6, 250) is a
 * member's stored session for a linked space, minted by `spaceLinks.login`.
 */
export type AuthSessionKindView = 'browser' | 'cli' | 'agent' | 'agent_runtime' | 'link';

/** The session half of every auth response. The token itself appears exactly once, at issuance. */
export interface AuthSessionView {
  sessionId: string;
  kind: AuthSessionKindView;
  /** Persona-scoped agent sessions only; null for human sessions. */
  actingAsTeamMemberId: string | null;
  /** Present only for a chat runtime: the requesting human member. */
  runtimeMemberId?: string | null;
  /** Pre-176 chat runtimes only: the root message whose process owned it. */
  runtimeThreadRootId?: string | null;
  /** Present only for a chat runtime: the chat entity whose process owns it. */
  runtimeChatId?: string | null;
  label: string | null;
  /**
   * The one space this session may act in (226 `auth_sessions.space_id`). Null
   * for a human gate session; set for agent kinds and for a session minted by
   * `auth.space.enter`.
   */
  spaceId?: string | null;
  /** Present at issuance; `auth.session.get` verifies live rather than re-reading the row. */
  createdAt?: string;
  expiresAt: string;
}

/** The account half of every auth response. Never carries credential material. */
export interface AuthAccountView {
  accountId: string;
  identityId: string;
  username: string;
  displayName: string | null;
  isNodeAdmin: boolean;
  isOwner: boolean;
}

/**
 * `auth.signup` — node-admin creates a local account. NEVER open
 * self-registration: provisioning is the server owner's decision (doc 4 §6).
 * The password is hashed server-side (scrypt); it is transported in the
 * request body, which is why TLS is a hard prerequisite for real deployments
 * (review finding F8).
 */
export interface AuthSignupInput {
  username: string;
  password: string;
  displayName?: string;
  email?: string;
  /** Node-level role — accounts, invites, limits. Never widens `can_act_as`. */
  isNodeAdmin?: boolean;
}

export interface AuthSignupResult {
  account: AuthAccountView;
}

/** `auth.login` — exchange a local credential for a `tm8s_…` bearer token. */
export interface AuthLoginInput {
  username: string;
  password: string;
  /** Defaults to `browser`. `agent` is refused — agent tokens are minted at spawn. */
  kind?: 'browser' | 'cli';
  /** Free-form label shown in session listings (e.g. a device name). */
  label?: string;
}

export interface AuthLoginResult {
  /** `tm8s_<sessionId>.<secret>` — returned exactly once, never recoverable. */
  token: string;
  account: AuthAccountView;
  session: AuthSessionView;
}

/**
 * `auth.space.enter` — mint a session PINNED to one space (plan 01a0d9eb W3).
 *
 * The caller presents a gate session (a human `browser`/`cli` session with no
 * space) or is the loopback auto-owner, and must be a member of `spaceId`. The
 * new session has the caller's kind, is bound to `spaceId` for its whole life
 * (`tm8.session_space_id`), never carries node-admin power (K6), and expires no
 * later than the gate session it came from. A pinned session cannot enter
 * another space: go back to the gate token for that.
 *
 * A `browser` result also replaces the `tm8_session` cookie, so the browser's
 * WebSocket follows the space the UI switched to. On this one operation an
 * explicit `Authorization` wins over a conflicting cookie (the cookie is the
 * previous space's pinned session; the header is the gate).
 */
export interface AuthSpaceEnterInput {
  spaceId: string;
  /** Free-form label shown in session listings. */
  label?: string;
  /**
   * W5 (K2): the member's space password, required when the space has
   * `requireSpacePassword` on (or the member's login there is locked). A
   * missing one is refused `forbidden` with `details.reason =
   * 'space_password_required'`; a wrong or locked one with
   * `'space_password_rejected'`. Never stored or logged.
   */
  spacePassword?: string;
}

export interface AuthSpaceEnterResult {
  /** `tm8s_<sessionId>.<secret>` — returned exactly once, never recoverable. */
  token: string;
  spaceId: string;
  session: AuthSessionView;
}

/**
 * `auth.logout` — revoke the presented bearer session, or (node admin / same
 * account) an explicitly named one. A loopback auto-owner request carries no
 * session; naming none is then an `invalid_input`.
 */
export interface AuthLogoutInput {
  /** Defaults to the session presented in the Authorization header. */
  sessionId?: string;
}

export interface AuthLogoutResult {
  sessionId: string;
  revoked: boolean;
}

/**
 * `auth.sessions.list` (plan 01a0d9eb W4, migration 232). Without `spaceId`:
 * the caller's own live sessions, every kind and space. With `spaceId`: every
 * live session PINNED to that space, whoever owns it — space admins only (a
 * session pinned elsewhere is refused). Humans only; never carries a token.
 */
export interface AuthSessionsListInput {
  spaceId?: string;
}

/** Where a session came from — derived from the row, never stored. */
export type AuthSessionOrigin = 'login' | 'space_enter' | 'spawn' | 'chat' | 'link';

export interface AuthSessionListing {
  sessionId: string;
  /**
   * `bridge_runtime` (395/398): the connector runtime's session. 398 keeps it
   * out of `list_auth_sessions`, but the kind is a real `auth_sessions` kind,
   * so a listing row naming it still validates.
   */
  kind: AuthSessionKindView | 'bridge_runtime';
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  label: string | null;
  /** Null for a gate session. */
  spaceId: string | null;
  spaceName: string | null;
  /** The gate session `auth.space.enter` minted this one from; revoking it ends this too. */
  parentSessionId: string | null;
  origin: AuthSessionOrigin;
  /** The work session (`spawn`) or chat (`chat`) the session was minted for. */
  originEntityId: string | null;
  owner: { identityId: string; displayName: string | null };
  /** True for the session that made this request. */
  current: boolean;
}

export interface AuthSessionsListResult {
  /** Echoes the input: null for the caller's own list. */
  spaceId: string | null;
  sessions: AuthSessionListing[];
}

/**
 * `auth.sessions.revoke` — end one session the caller could list: their own,
 * or one pinned to a space they administer. Revoking a gate session also
 * revokes the sessions `auth.space.enter` minted from it, and every open event
 * socket opened with any of them is closed (1008). A session the caller cannot
 * list answers `not_found`, like a missing one.
 */
export interface AuthSessionsRevokeResult {
  sessionId: string;
  /** False when the session was already revoked. */
  revoked: boolean;
  /** This session plus the children revoked with it, by this call. */
  revokedSessionIds: string[];
}

/** `auth.session.get` — who am I, on this server, and how am I authenticated. */
export interface AuthSessionGetResult {
  /** `bearer` for token callers; `auto-owner` for the loopback degenerate case. */
  authKind: 'bearer' | 'auto-owner';
  account: AuthAccountView;
  /** null for the loopback auto-owner, which authenticates without a session row. */
  session: AuthSessionView | null;
}

/**
 * How this node is configured to admit people (`TM8_NODE_MODE`, design D4).
 *
 * `single` — a loopback caller with no credential is resolved as the owner, so
 * the operator sees no gate on the server's own machine. `multi` — the
 * auto-owner arm is off and everyone signs in, everywhere.
 *
 * It is CONFIG, never a graph row: the mode gates a security arm, and before a
 * node is claimed "node admin" means anyone who reaches loopback — precisely
 * the population the mode exists to constrain. Converting is an env edit and a
 * restart, which is why no operation writes this.
 */
export type NodeModeView = 'single' | 'multi';

/**
 * How this node holds projects (space-scoped projects design §3, doc 01a0fb62).
 * `shared`: a loopback-only single node — folders are used in place and one
 * folder may serve several spaces. `isolated`: every other node — a folder
 * belongs to one space, and members reach node paths only through a path grant.
 * DERIVED from the gate posture the server writes to `internal.node_policy` at
 * boot; there is deliberately no separate setting.
 */
export type ProjectIsolation = 'shared' | 'isolated';

/**
 * How account #1 may be created on THIS node, right now. `claim` while
 * unclaimed; `invite` once claimed (an invite code authorizes its bearer);
 * `admin` when only a node admin may provision (`auth.signup`).
 */
export type NodeSignupPath = 'claim' | 'invite' | 'admin';

/**
 * `auth.claim.status` — the bootstrap read, and the ONLY question a browser
 * can ask before it knows who anybody is.
 *
 * ANONYMOUS-READABLE BY DESIGN. It tells the person who just installed the node
 * the single thing they need, and tells an attacker nothing they could not
 * learn by attempting a claim. Requiring identity would make the gate unable to
 * choose a frame without already being signed in — the bootstrap circularity
 * this whole surface exists to break. It deliberately does NOT report whether a
 * live claim token exists: that is a fact about the operator's filesystem, and
 * reporting it would tell a stranger whether a claim is currently winnable.
 */
export interface AuthClaimStatusResult {
  /** True once any active account has a credential. See `public.node_is_claimed()`. */
  claimed: boolean;
  mode: NodeModeView;
  signupPath: NodeSignupPath;
  /**
   * Whether this node keeps each space's projects apart. Read from the
   * policy the server wrote at boot (`internal.node_policy`, 234), never a
   * flag of its own; an unreadable policy answers `isolated`.
   */
  projectIsolation: ProjectIsolation;
  /**
   * Whether THIS CALLER must present the setup token to claim. False on a
   * claimed node and for the loopback auto-owner, who already acts as owner and
   * claims without one. A fact about the caller, never about whether a token
   * exists. Optional so an older node's answer still parses; absent means true.
   */
  tokenRequired?: boolean;
}

/**
 * `meta.get` (GET /v2/meta) — what this node speaks, so a client can learn it
 * in one read instead of probing operation by operation (TM8 Mobile s-lld §4,
 * version signals), and a node can tell a client it is too old, in words,
 * before that client signs in.
 *
 * ANONYMOUS-READABLE BY DESIGN, like `auth.claim.status` and `/health`. A client
 * asks while it adds a server, before it has sent a password, and the answer
 * decides whether it may sign in at all ("This app is too old for <node>").
 * Requiring a credential would put that check after the password it exists to
 * stop. Every field is a fact about the build and how this node composed it,
 * identical for every caller: no member, space, session or setting is in it.
 *
 * NOT `.strict()` on the wire (`MetaGetResultSchema`): the reader may be older
 * than the node, and an old client must still parse a newer node's answer,
 * because learning that it is too old is why it asks.
 */
export interface MetaGetResult {
  /** `CONTRACT_VERSION`, the same value `/health` reports. */
  contractVersion: string;
  /**
   * Lowercase hex SHA-256 of `JSON.stringify(OPERATIONS)`: the digest every
   * `tm8 help` shard prints after `catalog sha256:`. Equal digests mean equal
   * catalogs, row for row, flags included.
   */
  catalogSha256: string;
  /** `WORKSPACE_EVENT_SCHEMA_VERSION`: the `schemaVersion` this node's events carry. */
  eventSchemaVersion: number;
  /**
   * The operations this node mounts, in catalog order: every catalog row whose
   * status is `v1` and that has a handler here (a socket row: the server frame's
   * upgrade path). A row that is not listed is never served here: a `reserved`
   * or unmounted row answers 501 `not_implemented`, and a row this node's
   * catalog lacks answers 404. A listed row can still refuse when called, 501
   * included: a few families mount every row and answer `not_implemented`, with
   * a reason, while a switch they need is off on this node (`TM8_CONTAINERS=off`,
   * no tool runtime, no LiveKit), so a client keeps its per-operation 501 cache.
   * Derived from the catalog and the handler registry on every read, never kept
   * by hand. Names, not `OperationName`s: a newer node lists operations an older
   * reader's catalog does not know.
   */
  features: string[];
  /**
   * The oldest version of each client this node serves. The key is the product
   * token of the client's `x-tm8-client` value, the text before its first `/`
   * (`tm8-mobile` in `tm8-mobile/1.2.3 (ios; build 42)`). The value is
   * `MAJOR.MINOR.PATCH`, compared number by number with the version after that
   * `/`. A client the map does not name has no minimum here.
   *
   * THE REFUSAL IS THE CLIENT'S. The node states the minimum here and nowhere
   * else: it never parses `x-tm8-client` and refuses no request for its version.
   * A client older than its entry stops before it signs in and says why.
   */
  minClients: Record<string, string>;
}

/**
 * `auth.claim` — the first-run ceremony. The TOKEN is the authorization, which
 * is what lets it work from a phone, over a tailnet, or through a reverse
 * proxy, none of which are loopback.
 *
 * It sets a credential on the EXISTING owner account rather than creating one:
 * `identity_id` is preserved, so every row the auto-owner created before the
 * claim becomes the claimant's, permanently and correctly (design D2).
 *
 * Claiming SIGNS YOU IN — the result is `auth.login`'s shape, not a bare
 * acknowledgement. A ceremony that ends at a sign-in card asking you to re-type
 * what you just chose is a seam the person has to notice.
 */
export interface AuthClaimInput {
  /**
   * The `tm8c_…` plaintext from the boot log or `<dataDir>/setup-token`.
   * Omitted only by the loopback auto-owner, who claims without one; from any
   * other caller an omitted token is `unauthenticated`.
   */
  token?: string;
  username: string;
  password: string;
  displayName?: string;
  email?: string;
  /** Defaults to `browser`. `agent` is refused — agent tokens are minted at spawn. */
  kind?: 'browser' | 'cli';
}

export interface AuthClaimResult {
  /** `tm8s_<sessionId>.<secret>` — returned exactly once, never recoverable. */
  token: string;
  account: AuthAccountView;
  session: AuthSessionView;
}

/**
 * `auth.claim.reissue` — rotate the first-run claim token when the printed one
 * is lost (design §3.1, §4.3).
 *
 * ON-BOX BY CONSTRUCTION. The handler admits only the loopback auto-owner arm,
 * and the fresh secret is written to the 0600 `<dataDir>/setup-token`. The
 * plaintext is returned here too, but only ever over that loopback-gated
 * response — the same trust boundary that already lets a loopback caller act as
 * owner without a password. On a CLAIMED node the operation is inert (a claimed
 * node's token can authorize nothing), and it refuses rather than minting a
 * token that would only ever be dead.
 */
export interface AuthClaimReissueResult {
  /** The fresh `tm8c_…` plaintext. Returned only to an on-box loopback caller. */
  token: string;
  /** The claim URL the operator can open, fragment-carried like the boot log's. */
  claimUrl: string;
  /** The 0600 file the durable copy was written to, or null if the write failed. */
  tokenPath: string | null;
}

/**
 * `auth.password.change` — rotate your OWN credential (design §10.3).
 *
 * CHANGE, NOT RESET: the current password is required and proven server-side, so
 * an open session cannot silently re-credential the account. There is
 * deliberately no reset-without-the-old-password variant — that needs an
 * out-of-band capability, and an unauthenticated one would hand the node to
 * anyone who can reach it. The write is `set_account_credential` under the
 * caller's own claims (an account may set its own credential without node
 * admin); every OTHER live session for the account is then revoked, the one
 * making the change spared.
 */
export interface AuthPasswordChangeInput {
  currentPassword: string;
  newPassword: string;
}

export interface AuthPasswordChangeResult {
  accountId: string;
  /**
   * How many OTHER live sessions were revoked. The session making the change is
   * deliberately kept, so a caller is not logged out of the shell or browser
   * they just used. A loopback auto-owner carries no session, so nothing is
   * spared and the count is every live bearer session for the account.
   */
  revokedOtherSessions: number;
}

/**
 * `auth.invite.signup` — join a space by redeeming an invite that also CREATES
 * your account (design D5, §4.4, §5.3).
 *
 * CLAIM-FREE, and the INVITE CODE is the authorization: the invited person has
 * no account until this call, so no claim can be bound. `signup_via_invite`
 * validates the invite, creates the account (never an admin, never an owner —
 * §7.3), creates the member row and consumes the invite ATOMICALLY. Signing up
 * SIGNS YOU IN — the result is `auth.login`'s shape plus the space you joined,
 * so the operator never sets or learns your password.
 */
export interface AuthInviteSignupInput {
  /** `inv_…` — the code handed to the invited person out of band. */
  code: string;
  username: string;
  password: string;
  displayName?: string;
  email?: string;
  /** Defaults to `browser`. `agent` is refused — agent tokens are minted at spawn. */
  kind?: 'browser' | 'cli';
  /**
   * W5 (K2): the space password for the space the invite joins. Required when
   * `auth.invite.resolve` answered `requiresSpacePassword: true`.
   */
  spacePassword?: string;
}

export interface AuthInviteSignupResult {
  /** `tm8s_<sessionId>.<secret>` — returned exactly once, never recoverable. */
  token: string;
  account: AuthAccountView;
  session: AuthSessionView;
  /** The space the invite joined you to. */
  spaceId: SpaceId;
  /** The member row created for you in that space. */
  memberId: EntityId;
}

// ---------------------------------------------------------------------------
// credentials.* — Tier B per-member vendor credentials (sub-doc 11 §D).
//
// NONE of these extend `CommandContext`, and the omission is the point rather
// than an oversight. `CommandContext` carries `actorId`, which exists so a
// caller can act AS a teammate — and a credential operation is the one thing
// that must never be performed on someone else's behalf (finding D2). The
// defence is now stated three times, in three layers that fail independently:
// `start_credential_session` builds its envelope from
// `internal.current_member_id` and never `internal.resolve_actor` (083);
// `W2CredentialSessionsService.start` throws if the claims envelope carries an
// `actorId` at all; and the strict schemas over these DTOs REFUSE `actorId` on
// the wire rather than ignoring it, so the field cannot even arrive.
//
// They DO accept `clientMutationId`, because `commandAcceptsClientMutationId`
// admits everything outside `auth.*` and a transport that supplies one to a
// schema that forbids it fails validation — the exact bug that paragraph
// documents.
// ---------------------------------------------------------------------------

/**
 * The providers the credential surface can represent.
 *
 * File-shaped providers live in `account_agent_credentials`, while a GitHub
 * token is string-shaped and belongs in 093's `account_git_credentials`.
 * `credential_sessions.provider` carries both shapes because availability is a
 * runtime fact: a declared provider whose CLI is absent is reported as
 * unavailable and refused before a login terminal is created.
 */
export type CredentialProviderName =
  | 'anthropic'
  | 'openai'
  | 'github'
  | 'gemini'
  | 'antigravity'
  | 'hermes'
  | 'cursor'
  | 'kimi'
  | 'groq'
  | 'grok'
  | 'deepseek';

/**
 * Per-model routing for a credential that serves models through an existing
 * agent tool. Kimi uses Claude Code, and Grok and legacy Groq use Codex.
 * The server derives the routing view and launch route from the same table.
 */
export interface CredentialRoutingView {
  /** The agent tool this provider's models run on, e.g. `claude-code`. */
  agentTool: string;
  /**
   * Always `backend`: THIS provider serves its own models on `agentTool`.
   *
   * There was a second role, `displaced`, for the native provider's card while
   * a backend outranked it account-wide. Routing is per model now, so a native
   * provider is never displaced and its card carries no routing.
   */
  role: 'backend';
  /**
   * The native provider that keeps serving every other model on `agentTool`,
   * e.g. `anthropic` for Kimi.
   */
  counterpart: CredentialProviderName;
  /**
   * Whether this provider is connected right now, as opposed to what would
   * happen if it were. A `kimi` card that nobody has connected still carries
   * routing with `active: false`, because what connecting it does is exactly
   * what a member needs to know BEFORE they press Connect.
   */
  active: boolean;
}

/** One provider's card on the Connections screen. */
export interface CredentialConnectionView {
  provider: CredentialProviderName;
  /** The only field the UI may branch a "Connected" badge on. */
  connected: boolean;
  /**
   * The vendor-side account name, when the login verb can learn one.
   *
   * For anthropic this is populated post-R4-amendment: tm8 now runs `claude
   * auth login` (whose grant includes `user:profile`), because the previously
   * ruled `claude setup-token` PRINTS a token without persisting a login, so
   * the finish probe could never see a completed flow. Rows minted under the
   * old verb remain NULL here — the UI must still branch on presence and
   * render "Connected — inference access" for them, never "Connected as null".
   */
  login: string | null;
  authMethod: string | null;
  /**
   * The stored row's lifecycle, PLUS one value the database never holds.
   *
   * `active | stale | revoked` are `account_agent_credentials.status`. The
   * fourth, `unavailable`, is a NODE measurement — this provider's CLI is not
   * installed here — and is deliberately carried in the same field because the
   * UI's question is a single one ("what may I say about this provider?") and a
   * second nullable field would let a caller render a state that contradicts
   * this one. It is never persisted in that column, and migration 181 does not
   * widen the CHECK to admit it.
   *
   * When it is set, `connected` is always false: a stored credential whose
   * consumer cannot be found is not a usable connection. The row itself is
   * untouched and reappears the moment the binary is installed.
   */
  status: 'active' | 'stale' | 'revoked' | 'unavailable' | null;
  connectedAt: string | null;
  lastVerifiedAt: string | null;
  /**
   * Which models this provider serves on which tool, or `null` for the six
   * providers that are not a backend for another tool.
   *
   * Nullable rather than optional for the same reason `login` is: "this
   * provider has no routing" is a permanent fact about anthropic, openai,
   * github, gemini, hermes and cursor, and a UI that rendered "missing"
   * differently from "null" would draw two cards for one state.
   */
  routing: CredentialRoutingView | null;
}

/**
 * `credentials.status` — the merged view, and an honest account of its own
 * completeness.
 *
 * The two credential stores are split by SHAPE, so this reads two tables and
 * one of them MAY NOT EXIST during a rolling upgrade:
 * `account_git_credentials` ships on main in migration 093.
 * `gitCredentialStore` therefore reports what actually happened rather than
 * letting an absent table read as "not connected" — a missing table and a
 * member who has not connected GitHub are different facts, and collapsing them
 * would put a confident "Not connected" in front of someone who IS connected on
 * a node where the table exists.
 */
export interface CredentialsStatusView {
  /** One entry per provider in `CredentialProviderName` — always all of them. */
  providers: CredentialConnectionView[];
  /**
   * `present` — the table exists and was read.
   * `absent`  — the table does not exist on this node; the github entry's
   *             `connected` is false because it is UNKNOWN, not because it was
   *             measured false.
   */
  gitCredentialStore: 'present' | 'absent';
}

/**
 * `credentials.delete` — Disconnect, which TERMINATES (R3).
 *
 * The provider travels in the PATH, not the body: it is the resource being
 * addressed. There is no field naming whose credential to delete — the subject
 * is always the bound identity's own account, which the RPC derives itself.
 */
export interface CredentialsDeleteInput {
  clientMutationId?: string;
}

/**
 * What Disconnect actually managed to do, stated per step.
 *
 * Best-effort by ruling: a kill that fails is REPORTED and never undoes the
 * revoke. Callers must render both truths R3 requires — "this stops N running
 * sessions" AND "to fully revoke, rotate the credential at the vendor" —
 * because a process that already read the secret still holds it in memory.
 * `revoked` being true while `failures` is non-empty is the normal, correct
 * outcome of a partial disconnect, not a contradiction.
 */
export interface CredentialsDeleteResult {
  provider: CredentialProviderName;
  /** Step 1. True when the index row was removed (or was already absent). */
  revoked: boolean;
  /** Step 2 — the login terminal for this (account, provider), if one was live. */
  terminatedCredentialSessionIds: string[];
  /** Step 3 — the account's live agent sessions that carried this provider. */
  terminatedAgentSessionIds: string[];
  /** Non-fatal failures, in the order they happened. Never empties the above. */
  failures: Array<{ step: 'revoke' | 'credentialSession' | 'agentSession'; sessionId?: string; reason: string }>;
}

/**
 * `credentials.loginSessions.start` — open the login terminal.
 *
 * NO COMMAND FIELD, NO ARGS FIELD, NO FLAGS FIELD, and that absence is the
 * security control. This starts a PTY running as the tm8 OS user from a
 * settings form in a browser; a client-supplied command there is remote code
 * execution with a pleasant user interface. argv comes from
 * `CREDENTIAL_LOGIN_COMMANDS`, a fixed server-side table keyed by provider. A
 * field that does not exist cannot be forwarded by a later refactor, which is a
 * stronger guarantee than any assertion about a value.
 */
export interface CredentialsLoginSessionStartInput {
  spaceId: SpaceId;
  provider: CredentialProviderName;
  /** Terminal geometry only — the one client input, and it cannot reach argv. */
  cols?: number;
  rows?: number;
  /**
   * Log into a SPACE credential instead of your own (206, SC-4); anthropic
   * and openai only. `label` opens a new pending credential (any member,
   * D1); `credentialId` logs in again onto an existing login credential (its
   * creator or a space admin, D11). Exactly one. A refusal is `conflict` with
   * `details.reason` `login_open` (with `expiresAt`) or `label_taken`.
   */
  spaceCredential?: { label: string; credentialId?: never } | { credentialId: string; label?: never };
  clientMutationId?: string;
}

export interface CredentialsLoginSessionStartResult {
  workSessionId: EntityId;
  spaceId: SpaceId;
  provider: CredentialProviderName;
  /** Shorter than the vendor's device-code lifetime, so the terminal dies first. */
  expiresAt: string;
  /** The exact table entry that WAS launched. Recorded so a caller can assert it. */
  command: string;
  /** A space login: the new pending credential, or the one being logged into. */
  spaceCredential?: SpaceCredentialView;
}

/**
 * `credentials.loginSessions.finish` — close the terminal and record what the
 * PROBE established. The work session id travels in the path.
 */
export interface CredentialsLoginSessionFinishInput {
  clientMutationId?: string;
}

/**
 * NOTHING HERE IS DERIVED FROM AN EXIT CODE. A member who opens the terminal,
 * reads the device code and closes the tab exits 0 with nothing captured —
 * indistinguishable at the process level from one who completed the flow. So
 * `connected` is the probe's answer, and `stored` is a SEPARATE fact.
 *
 * `stored: false` with `connected: true` is a real and expected state on this
 * line: a verified GitHub login has nowhere to go, because its string-shaped
 * store (079) is not present here. Reporting it plainly is the whole reason the
 * two fields are not collapsed into one.
 */
export interface CredentialsLoginSessionFinishResult {
  workSessionId: EntityId;
  provider: CredentialProviderName;
  connected: boolean;
  login: string | null;
  authMethod: string | null;
  status: 'active' | 'stale' | 'revoked';
  /** True only when a metadata row was actually written. */
  stored: boolean;
  /** Whether this node's PTY was killed, as the PTY itself reported it. */
  terminated: boolean;
  /**
   * A space login: the credential as the PROBED finish left it (I6). Render
   * from its `status`, not from `connected`.
   */
  spaceCredential?: SpaceCredentialView;
}

/**
 * A key tm8 uses ON THE SERVER, on the member's behalf — NOT an agent
 * credential.
 *
 * `typesafe` is the TypeSafe key behind Jev. It is used only when this member
 * presses ✦ Ask Jev (`launch.suggest`), and it is never injected into a spawned
 * session's environment, manifest, credential home or PTY. That is why it is
 * its own union rather than a ninth `CredentialProviderName`: every consumer of
 * that union (login terminals, probes, spawn injection, disconnect's session
 * kill) is about agents, and a provider that is not one would have to be
 * special-cased out of each of them. Here it cannot be special-cased IN.
 */
export type ServiceKeyProviderName = 'typesafe';

/** One service key as the Settings screen may show it. Never the key itself. */
export interface ServiceKeyView {
  provider: ServiceKeyProviderName;
  /** A key is stored for this member. */
  connected: boolean;
  /** The stored key's last four characters, so a member can recognise it. Null when none is stored. */
  keyHint: string | null;
  updatedAt: string | null;
  /**
   * With no key of their own, whether this member's Ask Jev would still work
   * because the NODE has one (`TYPESAFE_API_KEY` in the server's environment).
   * A boolean only — the node's key is never described.
   */
  nodeFallback: boolean;
}

/**
 * `credentials.serviceKeys.status`. `store: 'absent'` means migration 203 is
 * not applied on this node, so `connected: false` is UNKNOWN, not measured.
 */
export interface CredentialsServiceKeysStatusView {
  keys: ServiceKeyView[];
  store: 'present' | 'absent';
}

/**
 * `credentials.serviceKeys.put` — paste or replace. The provider rides the
 * path; the key is the body's one field and is never echoed back.
 */
export interface CredentialsServiceKeyPutInput {
  apiKey: string;
  clientMutationId?: string;
}

/** `credentials.serviceKeys.delete` — idempotent; the provider rides the path. */
export interface CredentialsServiceKeyDeleteInput {
  clientMutationId?: string;
}

export interface CredentialsServiceKeyDeleteResult {
  provider: ServiceKeyProviderName;
  /** True when a stored key was removed or none was stored. */
  revoked: boolean;
}

// ---------------------------------------------------------------------------
// Space credentials (206, design 01a0cfa8) — `credentials.space.*`, `node.credentials.*`
// ---------------------------------------------------------------------------

/**
 * The providers a space may own a credential for AND a launch may bind (D2,
 * D10). Policies, sessions and the spawn reader speak only this set.
 */
export type SpaceCredentialProviderName = 'anthropic' | 'openai' | 'github';

/**
 * SERVER-ONLY providers (server_only_space_credentials, spec 01a0e248 decision 10): stored as a space
 * credential, spent by the server on a member's behalf (`typesafe` is ✦ Ask
 * Jev's key, `gemini` decides in voice rooms), and never handed to a session — the spawn reader refuses them
 * in SQL and in TS, and `session_space_credentials` cannot hold one.
 */
export type ServerOnlyCredentialProviderName = 'typesafe' | 'gemini' | 'mcp' | 'tool' | 'whatsapp';

/** Every provider a space credential row can carry: launchable or server-only. */
export type SpaceCredentialStoredProviderName = SpaceCredentialProviderName | ServerOnlyCredentialProviderName;

/**
 * `login` is a vendor CLI login in a space home; `api_key` and `token` are
 * pasted strings; `connection` is a bridge connection offered to the space
 * (provider whatsapp, 421): its bytes are sealed on the node, never in a column.
 */
export type SpaceCredentialShape = 'login' | 'api_key' | 'token' | 'connection';

/** `pending` is a login that has not finished; `stale` failed its last probe. */
export type SpaceCredentialStatus = 'pending' | 'active' | 'stale' | 'revoked';

/** A launch source as a policy names it (D4/D5). */
export type CredentialPolicySource = 'member' | 'space' | 'node';

/**
 * One space credential as a member may see it: metadata only (I5). The secret
 * is never on this type — `keyHint` is its last four characters at most, and
 * `status` is the probed DB row's, never a file on disk (I6).
 */
export interface SpaceCredentialView {
  id: string;
  spaceId: string;
  provider: SpaceCredentialStoredProviderName;
  shape: SpaceCredentialShape;
  label: string;
  isDefault: boolean;
  status: SpaceCredentialStatus;
  /** Null once the creator's account is gone: the space owns it (D12). */
  createdByAccountId: string | null;
  /** The vendor account the key belongs to, when the probe named one (a GitHub login, D10). */
  displayLogin: string | null;
  keyHint: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  lastProbeAt: string | null;
  /**
   * Doc 13 §7 (W10a/W10b). Null = space-owned. The server always sets these
   * three; they are optional only so a view built before them still types.
   */
  ownerAccountId?: string | null;
  /** `private`: only the owner may launch on it. Space-owned is always `public`. */
  visibility?: SpaceCredentialVisibilityName;
  /** An owned public credential's consent to be the space default. */
  mayBeSpaceDefault?: boolean;
  /**
   * 992 (task 01a10201): the caller is a grantee of this PRIVATE credential —
   * they may launch on it; its login and key hint stay masked. Optional for
   * the same reason as the three above.
   */
  sharedWithMe?: boolean;
}

/** Who may launch on a space credential (doc 13 §3a). */
export type SpaceCredentialVisibilityName = 'private' | 'public';

/** `credentials.space.list`. Revoked tombstones are not listed. */
export interface CredentialsSpaceListView {
  spaceId: string;
  credentials: SpaceCredentialView[];
}

/**
 * `credentials.space.create` — paste an API key (anthropic/openai) or a token
 * (github). The vendor is asked before anything is stored, and a key it
 * refuses is never written. A login-shaped credential starts elsewhere.
 */
export interface CredentialsSpaceCreateInput {
  provider: SpaceCredentialStoredProviderName;
  shape: 'api_key' | 'token';
  label: string;
  secret: string;
  /**
   * E1: an owned credential's visibility, OR `spaceOwned: true` — never both.
   * Neither keeps the pre-W10b contract: space-owned, public, and claimable
   * by its creator. The contract never takes an account id (I1): the owner
   * is always the caller.
   */
  visibility?: SpaceCredentialVisibilityName;
  spaceOwned?: boolean;
  /** An owned public credential may also be the space default (§3e). */
  mayBeSpaceDefault?: boolean;
  clientMutationId?: string;
}

/**
 * `credentials.space.setVisibility` — the owner only; a space-owned credential
 * has no visibility to change. Going private clears both default flags in the
 * same statement and kills every live session another member launched on it.
 */
export interface CredentialsSpaceSetVisibilityInput {
  visibility: SpaceCredentialVisibilityName;
  clientMutationId?: string;
}

export interface CredentialsSpaceSetVisibilityResult {
  credential: SpaceCredentialView;
  terminatedAgentSessionIds: string[];
  failures: Array<{ sessionId: string; reason: string }>;
}

/**
 * `credentials.space.share` (992) — the OWNER shares their PRIVATE credential
 * with one active member of its space, who may then launch on it (pinned or as
 * their own default). The secret, key hint and vendor login stay masked for
 * the grantee. A public or space-owned credential needs no share.
 */
export interface CredentialsSpaceShareInput {
  /** The grantee's account id, or their member entity id in the credential's space. */
  granteeAccountId: string;
  clientMutationId?: string;
}

/** One grantee of a private space credential. */
export interface SpaceCredentialShareView {
  granteeAccountId: string;
  grantedByAccountId: string;
  createdAt: string;
  /** The grantee's member entity in the credential's space; null once they left. Absent on an older server. */
  granteeMemberId?: string | null;
  granteeDisplayName?: string | null;
}

export interface CredentialsSpaceShareResult extends SpaceCredentialShareView {
  credentialId: string;
  spaceId: string;
  /** False when it was already shared with this member (idempotent). */
  shared: boolean;
}

/**
 * `credentials.space.unshare` — the owner or a space admin. Clears the
 * grantee's own default on it and kills the grantee's live sessions on it.
 */
export interface CredentialsSpaceUnshareResult {
  credentialId: string;
  granteeAccountId: string;
  /** False when there was no share to withdraw. */
  unshared: boolean;
  terminatedAgentSessionIds: string[];
  failures: Array<{ sessionId: string; reason: string }>;
}

/** `credentials.space.shares` — every grantee to the owner or an admin; a member sees only their own row. */
export interface CredentialsSpaceSharesView {
  credentialId: string;
  shares: SpaceCredentialShareView[];
}

/**
 * `credentials.space.spaceDefaultConsent` — the owner allows (or withdraws)
 * their public credential as the space default. Withdrawing clears the
 * space default in the same statement.
 */
export interface CredentialsSpaceDefaultConsentInput {
  allowed: boolean;
  clientMutationId?: string;
}

/**
 * `credentials.space.addMine` (W10d, doc 13 §7 step 2) — "Add to this space as
 * private": the server reads the CALLER'S own server-level credential for
 * `provider`, probes it, and re-seals it in TypeScript as a new private space
 * credential the caller owns. Only a string-shaped personal credential can be
 * re-sealed (today the GitHub token, 093); a Claude or Codex login is a file
 * whose refresh token breaks if copied (SC-8 §5), so it takes a fresh sign-in
 * instead. One space per call: there is no bulk add (R4). The body never
 * carries a secret and the answer is metadata only (I5).
 */
export interface CredentialsSpaceAddMineInput {
  provider: 'github';
  label: string;
  clientMutationId?: string;
}

/** `credentials.space.myDefault.set|clear` — the caller's own default, per space and provider. */
export interface CredentialsSpaceMyDefaultResult {
  spaceId: string;
  /** server_only_space_credentials: `typesafe` too — a member may pick their own Ask Jev key. */
  provider: SpaceCredentialStoredProviderName;
  credentialId: string | null;
}

/** How a launch picked its space credential (§6c); null on rows recorded before it. */
export type SpaceCredentialPickName = 'pinned' | 'my_default' | 'space_default';

/**
 * `credentials.space.usage` — launches on a credential: the owner; admins too
 * for a public or space-owned one.
 */
export interface CredentialsSpaceUsageView {
  credentialId: string;
  sessions: Array<{
    workSessionId: string;
    provider: SpaceCredentialProviderName;
    source: SpaceCredentialPickName | null;
    credentialId: string;
    ownerAccountId: string | null;
    launcherAccountId: string | null;
    agentSessionId: string | null;
    status: string;
    recordedAt: string;
    updatedAt: string;
  }>;
}

/** `credentials.space.rekey` — creator or space admin; the next spawn uses it (D7). */
export interface CredentialsSpaceRekeyInput {
  secret: string;
  clientMutationId?: string;
}

export interface CredentialsSpaceRenameInput {
  label: string;
  clientMutationId?: string;
}

/** `credentials.space.setDefault` and `credentials.space.delete` carry no fields. */
export interface CredentialsSpaceCommandInput {
  clientMutationId?: string;
}

/**
 * `credentials.space.delete` (design §5): the row is revoked first, then every
 * live session recorded on it is killed WHOEVER launched it, then the file
 * home is removed. Best effort after the revoke, which is never rolled back:
 * `failures` names each step that did not complete.
 */
export interface CredentialsSpaceDeleteResult {
  credentialId: string;
  /** False when the credential was already revoked. */
  revoked: boolean;
  terminatedLoginSessionIds: string[];
  terminatedAgentSessionIds: string[];
  failures: Array<{
    step: 'loginSession' | 'agentSession' | 'files';
    sessionId?: string;
    reason: string;
  }>;
}

/** A provider's space policy. `allowedSources: null` means no policy: every source is allowed. */
export interface SpaceCredentialPolicyEntry {
  provider: SpaceCredentialProviderName;
  allowedSources: CredentialPolicySource[] | null;
}

/** A provider's node policy. `allowNode: null` means no policy: node fallback is allowed. */
export interface NodeCredentialPolicyEntry {
  provider: SpaceCredentialProviderName;
  allowNode: boolean | null;
}

/** `credentials.space.policy.get` — the space's policy, and the node's that bounds it. */
export interface CredentialsSpacePolicyView {
  spaceId: string;
  providers: SpaceCredentialPolicyEntry[];
  node: NodeCredentialPolicyEntry[];
}

/**
 * `credentials.space.readiness` (credentials R1/S7, doc 01a0e248 §10.4, §8.3 Q1)
 * — TWO thresholds, never one tick. `canLaunch`: per provider, the caller's auto
 * ladder finds an ACTIVE credential (their own my_default, else the space
 * default) and the space policy allows the `space` source. `canPoll`: an ACTIVE,
 * SPACE-OWNED, PUBLIC github credential exists — background readers never use a
 * member's credential (§10.5). `stale` never counts in either. Metadata only.
 * In release 1 nothing refuses on it; the launch picker only warns.
 */
export type CredentialReadinessLaunchReason = 'no_credential' | 'stale' | 'policy_excludes_space';
export type CredentialReadinessPollReason = 'no_space_owned_credential' | 'stale';

export interface CredentialReadinessProvider {
  ready: boolean;
  via: 'my_default' | 'space_default' | null;
  credentialId: string | null;
  myDefaultId: string | null;
  spaceDefaultId: string | null;
  spaceSourceAllowed: boolean;
  /** Every active credential of this provider in the space, whoever owns it — §8.3 Q1's predicate. */
  activeCredentials: number;
  reason: CredentialReadinessLaunchReason | null;
}

export interface CredentialsSpaceReadinessView {
  spaceId: string;
  canLaunch: {
    ready: boolean;
    missing: SpaceCredentialProviderName[];
    providers: Record<SpaceCredentialProviderName, CredentialReadinessProvider>;
  };
  canPoll: {
    ready: boolean;
    missing: SpaceCredentialProviderName[];
    credentialId: string | null;
    activeSpaceOwnedCredentials: number;
    reason: CredentialReadinessPollReason | null;
  };
  /** R1/S7b: the space's R2 seeding verdict over the providers it USES (migration 370). */
  seeding: CredentialSeedingView;
}

/**
 * R1/S7b (task 01a0e75e, doc 01a0e248 §8.3/S9): the R2 seeding gate, per
 * provider the space USES — never the caller's answer. Used providers are
 * derived from agent sessions in the last 30 days (their manifests'
 * `effectiveCredentialSources`; a session with a manifest but no map infers
 * anthropic from claude-code/claude and openai from codex); github is also used for polling when the space
 * has a github.com project. `launch` needs an ACTIVE space default the policy
 * lets run; `poll` needs an ACTIVE space-owned public github credential. A
 * space with no agent session in the window is `idle` and never red.
 */
export type CredentialSeedingNeed = 'launch' | 'poll';
export type CredentialSeedingLaunchReason = 'policy_excludes_space' | 'stale' | 'no_default' | 'no_credential';
export type CredentialSeedingState = 'green' | 'red' | 'idle';

export interface CredentialSeedingProvider {
  ready: boolean;
  needs: CredentialSeedingNeed[];
  launchReason: CredentialSeedingLaunchReason | null;
  pollReason: CredentialReadinessPollReason | null;
  /** The first failing need's reason; null when ready. */
  reason: CredentialSeedingLaunchReason | CredentialReadinessPollReason | null;
}

export interface CredentialSeedingView {
  /** The window as Postgres prints an interval, e.g. `30 days`. */
  window: string;
  agentSessions: number;
  /** Agent sessions in the window with no effective-source record: counted, not guessed at. */
  sessionsWithoutRecord: number;
  githubProjects: number;
  usedProviders: SpaceCredentialProviderName[];
  /** One entry per USED provider only. */
  providers: Partial<Record<SpaceCredentialProviderName, CredentialSeedingProvider>>;
  missing: SpaceCredentialProviderName[];
  state: CredentialSeedingState;
  /** The R2 gate flag: `state !== 'red'`. */
  readyForCut: boolean;
}

/** `credentials.space.policy.set` — space admin. The provider rides the path. */
export interface CredentialsSpacePolicySetInput {
  allowedSources: CredentialPolicySource[] | null;
  clientMutationId?: string;
}

export interface CredentialsSpacePolicySetResult {
  spaceId: string;
  provider: SpaceCredentialProviderName;
  allowedSources: CredentialPolicySource[] | null;
}

/** One provider's node fallback as a node admin sees it (D9). */
export interface NodeCredentialStatusEntry extends NodeCredentialPolicyEntry {
  /**
   * The server's environment carries this provider's key (for example
   * `ANTHROPIC_API_KEY`). A boolean only — the key is never described.
   */
  envKeyPresent: boolean;
}

/** `node.credentials.status` — node admin. */
export interface NodeCredentialsStatusView {
  providers: NodeCredentialStatusEntry[];
}

/**
 * `node.metrics.get` — node admin. Host metrics for the machine this tm8
 * server runs on, measured at request time. Every figure is a measurement;
 * a figure the host cannot supply is `null`, never a guess or a zero.
 */
export interface NodeMetricsView {
  /** When the figures were taken. */
  sampledAt: string;
  cpu: {
    /**
     * Busy share of all cores, 0–100, over the window since the previous read
     * (or a short in-request window on the first read).
     */
    percent: number | null;
    /** Logical cores. */
    cores: number;
  };
  memory: {
    totalBytes: number;
    /**
     * In use by the host, excluding reclaimable cache. On macOS this is read
     * from `vm_stat`, because the kernel's "free" figure there leaves out
     * inactive and purgeable pages and would read near 100% on a healthy
     * machine.
     */
    usedBytes: number;
  };
  /** 1, 5 and 15 minute load averages. `null` on hosts without them (Windows). */
  loadAverage: [number, number, number] | null;
  /** The volume holding the server's data directory. `null` when it cannot be read. */
  disk: { path: string; totalBytes: number; usedBytes: number } | null;
  /** The tm8 server process itself. */
  process: { rssBytes: number; heapUsedBytes: number; uptimeSeconds: number };
  /** Host uptime. */
  hostUptimeSeconds: number;
}

/** `node.credentials.policy.set` — node admin. `null` removes the policy. */
export interface NodeCredentialsPolicySetInput {
  allowNode: boolean | null;
  clientMutationId?: string;
}

/**
 * A filesystem path grant (migration 282, design doc 01a0fb62 §4): a node
 * admin lets ONE account browse ONE canonical root and select a folder in it.
 * Node admins hold an implicit grant of every `TM8_PROJECT_ROOTS` entry, which
 * is never stored.
 */
export interface PathGrantView {
  id: string;
  accountId: string;
  /** Canonical (realpath) directory. */
  rootPath: string;
  /** `select`: browse the subtree and select a folder in it. Nothing reads files through a grant. */
  mode: 'select';
  grantedAt: string;
  /** Absent while the grant is live. */
  revokedAt?: string;
  note?: string;
  /** Who it is addressed to — on the node-admin list only. */
  grantee?: NodeAccountView;
  /** Who granted it — on the node-admin list only; absent once that account is gone. */
  grantedBy?: { accountId: string; username: string };
}

/** `node.pathGrants.list` (node admin) and `identity.pathGrants.list` (your own, live only). */
export interface PathGrantListView {
  grants: PathGrantView[];
}

/** `node.pathGrants.create` — node admin. Granting an existing (account, root) again re-opens it. */
export interface PathGrantCreateInput {
  accountId: string;
  /** Absolute; realpath'd and required inside `TM8_PROJECT_ROOTS` before it is stored. */
  rootPath: string;
  note?: string;
  clientMutationId?: string;
}

/** `node.pathGrants.revoke` — node admin. The grant is the path; revoking a revoked grant is a no-op. */
export interface PathGrantRevokeInput {
  clientMutationId?: string;
}

/** One account on this node, for addressing a grant. */
export interface NodeAccountView {
  accountId: string;
  username: string;
  displayName?: string;
  status: 'active' | 'disabled';
  /** Node admin or owner: already holds every root implicitly. */
  isNodeAdmin?: boolean;
}

/** `node.accounts.list` — node admin. */
export interface NodeAccountListView {
  accounts: NodeAccountView[];
}

/** Where a config knob's effective value came from. */
export type ConfigSource = 'env' | 'persona' | 'profile' | 'default' | 'code';

/** How a config knob is changed: an env edit and restart, a persona or profile edit, or a code change. */
export type ConfigChangeRoute = 'env' | 'persona' | 'profile' | 'code';

/**
 * A knob's effective value. A secret is `secret` with presence only — the
 * server never serializes its value. `unobservable` is a value read in another
 * process (the `tm8` CLI's own shell), which the server cannot see.
 */
export type ConfigValue =
  | { kind: 'value'; text: string }
  | { kind: 'unset' }
  | { kind: 'secret'; present: boolean }
  | { kind: 'unobservable'; reason: string };

export interface ConfigKnobView {
  name: string;
  group: string;
  summary: string;
  value: ConfigValue;
  source: ConfigSource;
  /** The value used when nothing sets it, as text; `null` when there is none. */
  default: string | null;
  /** `path/to/file.ts:line`, relative to the repository root. */
  definedAt: string;
  change: ConfigChangeRoute;
}

/** One teammate's or one interaction profile's knobs. */
export interface ConfigSubjectView {
  id: EntityId;
  name: string;
  knobs: ConfigKnobView[];
}

/**
 * `spaces.configs` — every knob that shapes tm8's behaviour, read-only.
 * `node` (the server's environment) is shown to a node admin on a human
 * session only; everything else follows the caller's space access.
 */
export interface SpaceConfigsView {
  spaceId: SpaceId;
  node: { visible: true; knobs: ConfigKnobView[] } | { visible: false; reason: string };
  cli: ConfigKnobView[];
  code: ConfigKnobView[];
  teammates: ConfigSubjectView[];
  profiles: ConfigSubjectView[];
}

export interface CreateTaskInput extends CommandContext {
  spaceId: SpaceId;
  title: string;
  description?: string;
  axes?: Record<string, string>;
  parentId?: EntityId | null;
  position?: number;
  priority?: 'low'|'medium'|'high'|'urgent';
  acceptanceCriteria?: Array<Pick<AcceptanceCriterion, 'text'> & Partial<AcceptanceCriterion>>;
  pointsEstimate?: number | null;
  dueDate?: string | null;
  startDate?: string | null;
  /** Creates the task and the edge atomically (channel-create / promote-message). */
  attachTo?: { entityId: EntityId; edgeType: 'attached_to' | 'relates_to' };
}

export interface PatchTaskInput extends CommandContext {
  expectedVersion: number;
  title?: string;
  description?: string;
  axes?: Record<string, string>;
  status?: WorkStatus;
  priority?: 'low'|'medium'|'high'|'urgent';
  acceptanceCriteria?: AcceptanceCriterion[];
  pointsEstimate?: number | null;
  dueDate?: string | null;
  /** Explicit `null` CLEARS, exactly as `dueDate` does. */
  startDate?: string | null;
}

/**
 * POST /v2/entities — the ONLY create form (DEV-1): discriminated `kind` plus
 * kind-typed fields inside `content`. Tasks route through here too (their
 * payload fields — description, axes, priority, acceptanceCriteria,
 * pointsEstimate, dueDate — travel inside `content`); messages keep
 * `postMessage` and members are not client-creatable.
 * tm8: `work_session` is not client-creatable either — it is born only from
 * `execution.spawn` (03 §1.1); custom `c:*` kinds create through here.
 */
/** The kinds `entities.create` accepts — named so a caller can narrow to it. */
export type CreatableEntityKind = Exclude<
  EntityKind,
  'message' | 'member' | 'work_session' | 'project' | 'interaction_profile' | 'artifact' | 'worktree'
  // `chat` joins that list for the same reason `work_session` is on it: it is
  // born only from its own door (`chat.start`), never from a generic create.
  | 'chat'
  // `container` is born ONLY from `containers.create`, which reserves the
  // record and then provisions a runtime (§8.4). A generic create would
  // produce a container record with no machine behind it — a row that
  // renders, lists and counts while every verb on it fails.
  | 'container'
  // `form` is born ONLY from `forms.create`, which writes its questions,
  // sections and the requesting-session edge in one call (FORMS-DESIGN §6).
  | 'form'
  // `credential` is human-only and born under a SQL guard from
  // credentials.space.* (W10a); no generic door writes one.
  | 'credential'
  // `space_link` is born ONLY from `spaceLinks.add` (W6), which checks the
  // caller belongs to both spaces; `server` has no door in W6.
  | 'space_link'
  | 'server'
  // `style` is born ONLY from `styles.push` (284): a space style is read-only
  // and every version is a deliberate publish from a personal style.
  | 'style'
  // `bridge` is born ONLY from `bridges.create` (395): a human space admin who
  // owns the connection, with the target checked and the edge written.
  | 'bridge'
  // `label` is born ONLY from `labels.create` (410), which checks the name is
  // free in the space; it is archived, never deleted.
  | 'label'
>;

export interface CreateEntityInput extends CommandContext {
  clientMutationId: string;
  spaceId: SpaceId;
  kind: CreatableEntityKind;
  title: string;
  parentId?: EntityId | null;
  position?: number;
  content?: Record<string, unknown>;
  attachTo?: { entityId: EntityId; edgeType: 'attached_to' | 'relates_to' };
  connections?: InitialConnectionInput[];
  /**
   * An authored selection header, written in the same transaction as the
   * entity (`entities.header.set` semantics). Only kinds that can carry one
   * (team_member, doc, artifact, drawing, file, task, collection, story, tool, loop) accept it.
   */
  header?: HeaderTextInput;
  /**
   * Label ids to put on the new entity, written in the same transaction
   * (410). Each must be a live, unarchived label in the same space.
   */
  labels?: EntityId[];
}

/** Atomic initial edge created in the same transaction as its source entity. */
export interface InitialConnectionInput {
  type: string;
  targetId: EntityId;
  props?: Record<string, unknown>;
}

export interface PatchEntityInput extends CommandContext {
  expectedVersion: number;
  title?: string;
  content?: Record<string, unknown>;
  /**
   * Label ids to add and remove (410), under the same `expectedVersion`. Any
   * kind may carry labels; a labels-only patch needs no content arm.
   */
  labels?: EntityLabelsPatch;
}

/** POST /v2/entities/:entityId/attention-requests. */
export interface CreateAttentionRequestInput extends CommandContext {
  clientMutationId: string;
  reason: string;
  /** An override for fine ordering; when omitted it derives from `level` (ATTENTION_LEVEL_POINTS). */
  points?: number;
  /** Default `normal`. */
  level?: AttentionLevel;
  /** Default `decide`. */
  actionType?: AttentionActionType;
  /** A member of the same space. No default: unassigned counts only in "all". */
  assigneeId?: EntityId;
  // NEVER input: the raising session (stamped from the bearer,
  // `workSessionId ?? runtimeChatId`, F1a), `origin` (derived from the
  // caller), and `signal_key` (internal writers only).
}

/** PATCH /v2/attention-requests/:requestId. */
export interface UpdateAttentionRequestInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  reason?: string;
  points?: number;
  status?: AttentionRequestStatus;
  resolutionNote?: string;
}

/** A request as a person read it: these words and no others. */
export interface AttentionRequestRead {
  id: string;
  version: number;
}

/** POST /v2/entities/:entityId/attention-requests/resolve. */
export interface ResolveEntityAttentionInput extends CommandContext {
  clientMutationId: string;
  resolutionNote?: string;
  /**
   * The requests this answers, as the person read them (475). One that changed
   * since stays open, and so does every other one; `leftOpen` on the result says
   * which. Without it: every open request on the roll-up root.
   */
  requests?: AttentionRequestRead[];
  /**
   * Attention v2: a CLIENT-generated uuid naming this Resolve, so the UI can
   * settle rows in place and offer Undo before the server replies. The server
   * generates one when absent and echoes it on the result.
   */
  resolutionBatchId?: string;
}

/**
 * POST /v2/entities/:entityId/attention-requests/seen (Attention v2).
 * `entityId` may be ANY entity: the server maps it to its roll-up root and
 * marks every open request on that root (own and rolled-up) seen by the
 * CALLER only. Status and counts never change. Result: `request` null,
 * `entity` the root, `affectedCount` the rows newly seen.
 */
export interface MarkAttentionSeenInput extends CommandContext {
  clientMutationId: string;
}

/**
 * Attention v2 S6: a SYSTEM signal tm8 raises on a caller's behalf. A CLOSED
 * vocabulary: the caller names the situation, never a signal key, level or
 * type; the server builds the key (`conflict:<worktreeId>:<flow>`) and fixes level /
 * type from the kind (conflict = high / review). Only `conflict` exists today;
 * the permission prompt is deferred (F2).
 */
export interface AttentionSignal {
  kind: 'conflict';
  /** The worktree the merge, cherry-pick or stash pop conflicted in. */
  worktreeId: EntityId;
  /**
   * Which CLI flow conflicted. The key is `conflict:<worktreeId>:<flow>`, so
   * only a clean run of the SAME flow clears it (ch2).
   */
  flow: AttentionSignalFlow;
}

export type AttentionSignalFlow = 'merge' | 'cherry_pick' | 'stash_pop';

/**
 * POST /v2/entities/:entityId/attention-signals (Attention v2 S6). The CLI's
 * conflict rail. `entityId` must be the worktree, a session in it, or a task
 * linked to either. Raises an origin=system request attributed to the caller,
 * or returns the open one with the same key (`affectedCount` 0). CLI only: not
 * in MCP tm8_act; agents and chats raise through attentionRequests.create.
 */
export interface RaiseAttentionSignalInput extends CommandContext {
  clientMutationId: string;
  signal: AttentionSignal;
  reason: string;
}

/**
 * POST /v2/entities/:entityId/attention-signals/clear (Attention v2 S6).
 * Clears (status `cleared`, no delivery) the open request with the signal's
 * key anywhere in `entityId`'s space. Idempotent: nothing open is
 * `affectedCount` 0.
 */
export interface ClearAttentionSignalInput extends CommandContext {
  clientMutationId: string;
  signal: AttentionSignal;
}

/**
 * POST /v2/attention-requests/batches/:batchId/unresolve (Attention v2).
 * Undo of one Resolve: only rows of that batch still `resolved` go back to
 * open, and their pending note deliveries are cancelled (zero messages).
 * Only the member who resolved the batch (`forbidden` otherwise), and only
 * within 8s of the resolve (`conflict` with reason `undo_window_closed`
 * after). Result: `request` null, `entity` the root, `affectedCount` the
 * rows reopened, `resolutionBatchId` the batch.
 */
export interface UnresolveAttentionBatchInput extends CommandContext {
  clientMutationId: string;
}

/**
 * POST /v2/attention-requests/:requestId/withdraw (Attention v2).
 * The raising agent takes back its own request: the caller's actor must be
 * the row's `requestedBy`, and only an `origin: 'agent'` row that is still
 * open qualifies (system and human rows are refused). The row goes to
 * `dismissed` and nothing is delivered. Result: `request` the dismissed row.
 */
export interface WithdrawAttentionRequestInput extends CommandContext {
  clientMutationId: string;
  expectedVersion?: number;
}

export interface MoveEntityInput extends CommandContext {
  parentId: EntityId | null;      // same kind or null
  position: number;
  expectedVersion: number;
}

export interface CreateEdgeInput extends CommandContext {
  srcId: EntityId; dstId: EntityId; type: string; props?: Record<string, unknown>;
}
export interface PatchEdgeInput extends CommandContext { props: Record<string, unknown> }

/**
 * Membership sugar over the `contains` edge (collection → entity). The
 * collection id travels in the path; omitting `position` appends after the
 * current maximum. Re-adding an existing member updates its position rather
 * than duplicating it.
 */
export interface CollectionAddItemInput extends CommandContext {
  entityId: EntityId;
  position?: number;
  /**
   * Product crafts only (470): what this page is for. One page has each role,
   * so a role another page has is refused (`role_taken`). A new page goes to
   * the place of its role; a page already in the craft stays where it is.
   * `null` takes the role away.
   */
  role?: CraftPageRole | null;
}

export type PlacementIntent = 'attach'|'assign'|'depend'|'subtask'|'embed'|'reparent';
export interface PlacementInput extends CommandContext {
  sourceId: EntityId;
  targetId: EntityId;
  intent: PlacementIntent;
  embedMessage?: string;
}

/** Canonical post-batch DTO after deprecated singular-anchor normalization. */
export interface PostMessageInput extends CommandContext {
  clientMutationId: string;
  anchorIds: EntityId[];
  /**
   * Canonical conversation origin for a multi-anchor post.  A session-target
   * copy uses this anchor's sibling message as its durable reply destination;
   * it must never infer the origin from array order.
   */
  conversationAnchorId?: EntityId | null;
  /**
   * CLI/session reply projection.  When present `anchorIds` is the canonical
   * empty array and the Server derives both the destination anchor and parent
   * from the immutable route recorded for this delivered message copy.
   */
  replyToMessageId?: EntityId;
  body: string;
  parentMessageId?: EntityId | null;
  mentionIds?: EntityId[];
  attachmentIds?: EntityId[];
  /**
   * Work sessions to WAKE with this message without making them anchors of it
   * — the @tag poke on a threaded reply, where a second anchor is impossible
   * (a reply has exactly one anchor, equal to its parent's). Each id must be a
   * live work_session in the message's space; the copy is delivered through
   * the 072/076 route table with the thread root on the envelope, so the poked
   * session reads and answers the thread it was tagged into.
   */
  pokeSessionIds?: EntityId[];
  /**
   * Optional per-turn chat mode chosen at send time. Only meaningful when the
   * post targets a chat thread; the Server stamps it onto the message so the
   * enqueued chat turn runs under it (else the thread's default mode applies).
   */
  mode?: ChatMode;
  /**
   * Optional per-turn Coordinator team chosen at send time. Only meaningful
   * when the post targets a chat thread: the Server stores it beside the turn
   * and writes it into the agent's prompt as a `[team: …]` line, so it never
   * appears in the message body or the transcript. Omitted ⇒ no team line.
   */
  team?: ChatTurnTeam;
  /**
   * Bridges §4.5, D76: *Reply here only*. True keeps this message, and every
   * copy of its batch, in tm8: no bridge sends it, even a reply to a bridged
   * message, which crosses by default (§2.3). Omitted ⇒ the outbound rule.
   */
  hereOnly?: boolean;
}

/** One owner a Coordinator may hand work to: a teammate, or a model-only worker. */
export interface ChatTurnTeamMember {
  /** Display name — the teammate's name, or `Worker` for a model-only worker. */
  name: string;
  /** Present for a picked teammate. */
  teammateId?: EntityId;
  /** Model label as the composer shows it, e.g. `Claude Opus 5.5 (1M)`. */
  model?: string;
  effort?: LaunchModelEffort;
}

export interface ChatTurnTeam {
  members: ChatTurnTeamMember[];
}

/** Accepted only at the versioned input migration boundary. */
export type PostMessageWireInput = Omit<PostMessageInput, 'anchorIds'> & {
  anchorIds?: EntityId[];
  /** @deprecated Normalize to a one-element `anchorIds` array. */
  anchorId?: EntityId;
};

/**
 * What one named session's live copy did. See `MessageBatchResult.delivery`.
 *
 * `accepted` is not `delivered`: the durable reservation exists and the write
 * is in flight, and the terminal outcome settles later on the delivery row.
 */
export interface MessageDeliveryDisposition {
  targetMessageId: string;
  targetWorkSessionId: string;
  status: 'accepted' | 'skipped' | 'undelivered';
  /**
   * Stable slug on `skipped` / `undelivered`; never raw error text. On `accepted` only `dialog_open`: the message is
   * kept, and typed once the dialog in that session's terminal is answered (`detail` says it in words).
   */
  reason?: string;
  /** Present on `accepted`, to follow the row to its settlement. */
  deliveryId?: string;
  /**
   * D2 (301/302): one plain sentence for the sender when there is something to
   * say beyond the slug — e.g. `recipient_session_closed`: "session <id> is
   * closed (completed, process exited); not delivered live".
   */
  detail?: string;
}

export interface MessageBatchResult {
  messageBatchId: string;
  messages: MessageView[];
  /**
   * Per-target delivery outcome, present exactly when this batch named at least
   * one work session. A stored message is NOT a delivered one: a post can route
   * to a live agent and still put nothing on its terminal, and before this
   * field existed that case was indistinguishable from success. Absent means
   * the batch owed nobody a live copy — not that delivery failed.
   */
  delivery?: MessageDeliveryDisposition[];
  /**
   * 398 (Bridges): the provider delivery of each message in this batch that a
   * bridge carries or refused, read after commit. `refused` names the reason
   * (`bridge_paused`, `direction_in`, `worker_posting_off`, `rate_limited`
   * with `retryAfterMs`, …): the message is stored in tm8 either way. Absent
   * when no message of the batch crosses a bridge.
   */
  bridgeDelivery?: import('./bridges.js').BridgeDelivery[];
  /**
   * Advisories on a stored batch, e.g. `task_still_working` (P0g): the sending
   * session holds an anchored task that is still `working`. Absent when none.
   */
  warnings?: ResultWarning[];
}

export interface PatchMessageInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  body: string;
  mentions?: Mention[];
}

export interface DeleteMessageInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
}

export interface ReactionInput extends CommandContext {
  reaction: 'like'|'dislike'|'star';
  enabled: boolean;
}

export interface GrantPointsInput extends CommandContext {
  amount: number;
  reason: 'grant'|'award'|'seed';
  referenceId?: EntityId;
}

export interface CompleteTaskInput extends CommandContext {
  expectedVersion: number;
  completerIds: EntityId[];
}

export interface PullInput extends CommandContext { localId?: string | null; pinnedVersion: number }
/**
 * A status transition writes the status and nothing else. `claim: true` also
 * records the caller as `working_on` the task (with `startedAt`/`note` on that
 * edge); without it no edge is created — an auditor moving a task to
 * `in_review` is not its worker (#32). An edge the caller already holds
 * follows the transition either way.
 */
export interface WorkInput extends CommandContext { status: WorkStatus; startedAt?: string; note?: string | null; claim?: boolean }

export interface TrackingRefreshInput extends CommandContext { entityIds?: EntityId[] }

/**
 * POST /v2/tracking/pr/:id/merge — merge the PR a `pull_request` entity
 * mirrors, ON THE FORGE, as the acting member. ONLY A PERSON MERGES: an agent
 * session is refused, and the member it acts for is asked on the pull request.
 *
 * The server refuses before any network unless the OBSERVED facts allow it
 * (`mergeBlockOf`): open, no conflict, a whole commit, and a stored member
 * GitHub credential for the actor. With that credential it then asks GitHub for
 * the checks of that commit, and merges only what passed. Every merge names a
 * commit, so a branch that moved after review answers `head_moved`. A merge is
 * recorded from GitHub's answer: the pull request reads `merged` right away.
 */
export interface TrackingPrMergeInput extends CommandContext {
  clientMutationId: string;
  /** The commit to merge: the one the person looked at, whole, or short for the head tm8 last read. Default: that head. */
  headSha?: string;
  /**
   * The person merges although GitHub gives no check results for this commit.
   * It never lets a merge past checks that failed or are still running.
   */
  allowUnknownChecks?: boolean;
  commitTitle?: string;
}
export interface TrackingPrMergeResult {
  entityId: EntityId;
  repo: string;
  number: number;
  merged: true;
  /** The merge commit the forge created. */
  mergeSha: string;
}

/**
 * POST /v2/entities/:id/commands/link-pr (DEV-3): creates/upserts the
 * pull_request entity for `url` and the `tracks` edge atomically.
 */
export interface LinkPrInput extends CommandContext { clientMutationId: string; url: string; projectId?: ProjectId }

/** POST /v2/entities/:id/commands/link-commit — analogous to link-pr (01 §6). */
export interface LinkCommitInput extends CommandContext { clientMutationId: string; url: string; projectId?: ProjectId }

/**
 * `projects.contention` (GET /v2/projects/:projectId/contention) — the
 * file-contention map over a project's ACTIVE worktrees. Lanes an RLS-visible
 * node cannot read are reported as SKIPPED with the reason, never silently
 * omitted; `pairs` lists only overlapping lane pairs, so empty means no
 * contention observed.
 */
export interface ContentionLane {
  worktreeId: string;
  branch: string;
  path: string;
  sessionId: string | null;
  touchedCount: number;
  touchedPaths: string[];
  skipped: string | null;
}

export interface ContentionPair {
  aWorktreeId: string;
  bWorktreeId: string;
  aBranch: string;
  bBranch: string;
  overlappingPaths: string[];
}

export interface ContentionReport {
  projectId: string;
  generatedAt: string;
  lanes: ContentionLane[];
  /** Only pairs that actually overlap; empty means no contention observed. */
  pairs: ContentionPair[];
}

/** POST /v2/entities/:id/commands/gate — 083's opt-in completion gate. 'pr_merged' makes complete refuse while a tracked PR is unmerged or CI-red. */
export interface GateTaskInput extends CommandContext { expectedVersion: number; gate: 'none' | 'pr_merged' }

/**
 * POST /v2/entities/:id/commands/tick — set `done` on the named acceptance
 * criteria, merged by `id` into the stored list. Criteria not named are left
 * exactly as stored; an id the task does not carry is refused, never ignored.
 * `done` defaults to true (tick); `false` unticks.
 */
export interface TickCriteriaInput extends CommandContext {
  expectedVersion: number;
  criterionIds: string[];
  done?: boolean;
}

export interface TaskAxisInput extends CommandContext {
  name: string;
  axisValues: string[];
  kind: 'default'|'manual';
  position: number;
}

/** POST /v2/spaces/:spaceId/task-workflows — upsert on (space, typeValue). */
export interface TaskWorkflowInput extends CommandContext {
  typeValue: string;
  statuses: WorkStatus[];
}

/**
 * POST /v2/spaces/:spaceId/workflows — upsert on (space, kind, name).
 *
 * WHOLE-DOCUMENT, not per-state CRUD. The invariants are about a workflow as a
 * whole — exactly one initial state, unique positions, transitions whose
 * endpoints are its own states — so one door makes them a property of a single
 * statement. Per-row doors would make "delete In Review" legal only in the same
 * transaction as whatever replaces it, and quadruple the catalog surface to buy
 * a UI nobody has asked for.
 *
 * `states` REPLACES the state set. A state that entities are sitting in cannot
 * be dropped (`entities.status_id` is ON DELETE RESTRICT) and the call refuses
 * rather than stripping the status off live work.
 */
export interface WorkflowInput extends CommandContext {
  name: string;
  /** The kind this workflow governs. `null` is reserved for the built-in default. */
  kind: string | null;
  states: WorkflowStateInput[];
  /**
   * OVERRIDES, not rules. Omit entirely and the workflow still works: the ruled
   * category-level defaults apply to every state. See `WorkflowTransition`.
   */
  transitions?: WorkflowTransitionInput[];
}

export interface WorkflowStateInput {
  name: string;
  category: StatusCategory;
  /** 1-based. Defaults to array order. Ties are impossible — unique per workflow. */
  position?: number;
  /** EXACTLY ONE per workflow, and it must be `to_do`. Where an entity is born. */
  isInitial?: boolean;
  /**
   * At most one per (workflow, category), and only a TIEBREAK: the default state
   * of a category is the `isDefault` one, or the lowest-position one. Leaving it
   * unset is the point — a freshly authored workflow resolves with no flags.
   */
  isDefault?: boolean;
}

/** Endpoints are state NAMES: a caller authoring a workflow has no ids yet. */
export interface WorkflowTransitionInput {
  /** Absent or `null` = ANY source state. */
  from?: string | null;
  to: string;
  conditions?: Record<string, unknown>;
}

export interface SavedViewInput extends CommandContext {
  name: string;
  shareMode: 'private'|'space';
  query: CollectionQuery;
  graphLayout?: Record<EntityId, { x: number; y: number }>;
}

/** POST /v2/spaces — default visibility is 'private' (01 §2, D-fix). */
export interface CreateSpaceInput extends CommandContext {
  name: string;
  description?: string;
  visibility?: 'private' | 'public';
  githubRepo?: string | null;
}

/** PATCH /v2/spaces/:spaceId */
export interface UpdateSpaceInput extends CommandContext {
  name?: string;
  description?: string;
  githubRepo?: string | null;
  /**
   * 187 — the posture NEW sessions spawned into this space are given. Neither
   * key touches a session that already exists: each carries its own pair, and
   * a space default that reached backwards would retroactively open terminals
   * their owners never offered.
   *
   * Optional in the PATCH sense, like every key here: absent means "leave it",
   * so a caller changing the name cannot reset a sharing posture it never
   * mentioned.
   */
  sessionShareDefault?: 'none' | 'space';
  sessionDriveDefault?: WorkSessionDriveMode;
  /**
   * 301 (Spec D1, owner ruling Q3): minutes a COMPLETED session's process may
   * stay idle before the node closes it (recorded `exited_clean`). 0 = never.
   * Default 30. Writable through `spaces.update` by a space admin.
   */
  sessionAutoCloseMinutes?: number;
}

/**
 * PATCH /v2/spaces/:spaceId/members/:memberId — the space-role writer (118).
 *
 * The subject is the PATH, never the body: a member id in a body is a field a
 * handler has to remember to check against the space it was reached through,
 * and 118's `set_member_role` names both in one predicate so a cross-space id
 * is "not found here" rather than found-and-updated. The body carries only the
 * new role.
 *
 * `owner` is in the union because an owner may transfer ownership; SQL, not
 * this type, decides who may use it (only an owner) and refuses to leave a
 * space with none.
 */
export interface UpdateMemberRoleInput extends CommandContext {
  role: SpaceMemberRole;
}

/** The three roles `public.members.role` has admitted since 002. */
export type SpaceMemberRole = 'owner' | 'admin' | 'member';

/**
 * POST /v2/spaces/:spaceId/invites.
 *
 * `role` is what REDEMPTION confers, and it excludes `owner` in the type rather
 * than at the edges: a code travels out of band, so it is worth exactly what
 * the channel it was sent over is worth, and ownership is not something a
 * forwarded link may confer. Absent means `member` — the value every invite
 * minted before 114 already had.
 */
export interface CreateInviteInput extends CommandContext {
  role?: Exclude<SpaceMemberRole, 'owner'>;
  maxUses?: number;
  expiresAt?: string | null;
  /** Bridges B3 (417, D60): a one-use invite for this bridge participant; redeeming it links the joiner. */
  bridgeParticipant?: import('./bridges.js').BridgeInviteParticipant;
}

/**
 * POST /v2/auth/invite/resolve — the request body for `auth.invite.resolve`.
 *
 * A body rather than a path parameter, and that is the whole reason this type
 * exists at all: the code is a bearer capability, and a capability in a URL is
 * a capability in an access log.
 */
export interface ResolveInviteInput {
  code: string;
}

/** POST /v2/invites/redeem — join as the CURRENT caller. */
export interface RedeemInviteInput extends CommandContext {
  code: string;
  /**
   * W5 (K2): the space password to set when the space requires one and this
   * account has none there yet. Ignored otherwise; never overwrites a login.
   */
  spacePassword?: string;
}

/** One row of the invite list, as `spaces.settings` and the invite ops project it. */
export type SpaceInviteView = SpaceSettings['invites'][number];

/** What `spaces.invites.redeem` answers. `joined` is false for an existing member. */
export interface InviteRedemption {
  spaceId: SpaceId;
  memberId: EntityId;
  joined: boolean;
}

/**
 * GET /v2/invites/:code — what a join code lets you join, answered before the
 * holder is anybody on this node (118).
 *
 * A DISCRIMINATED UNION rather than one optional-heavy shape, because the whole
 * point of this read is that a dead code discloses less than a live one, and an
 * interface with six optional fields cannot express "these are absent BY RULE".
 * `unknown` carries nothing at all: no space, no inviter, not even a hint that
 * some other code would have worked.
 *
 * `member` added 2026-09-19 (195, additive union widening). It is the answer
 * for a caller who is ALREADY in the Space the code names, and it precedes
 * every dead status because a membership outlives the link that granted it —
 * the reported bug was a member being told "this invite is used up" about a
 * Space they had joined ninety seconds earlier with that very code. It carries
 * the id and name of a Space the reader is a member of, so it discloses
 * nothing a dozen other reads would not; a stranger never sees it.
 */
export type InvitePreview =
  | { status: 'unknown' }
  | { status: 'revoked' | 'expired' | 'exhausted'; spaceName: string }
  | { status: 'member'; spaceId: SpaceId; spaceName: string }
  | {
      status: 'valid';
      spaceId: SpaceId;
      spaceName: string;
      /** The role redemption confers. Never `owner` — an invite cannot mint one. */
      role: Exclude<SpaceMemberRole, 'owner'>;
      /** The inviter's display name, or `null` when they have never set one. */
      invitedBy: string | null;
      expiresAt: string | null;
      /** W5 (K2): joining sets a space password; ask for one. */
      requiresSpacePassword?: boolean;
      /**
       * Bridges D60: the invite was made for one group participant. Joining
       * grants membership only; the join page then hands the new member a
       * `/link TM8-…` code to send from that number in the group.
       */
      bridgeLink?: { provider: string; masked: string };
    };

// ---------------------------------------------------------------------------
// W5 (K2, decision 30): space passwords — the setting and the admin ops (P5).
// ---------------------------------------------------------------------------

/**
 * PUT /v2/spaces/:spaceId/space-password — turn the space's password
 * requirement on or off. Human space admins only; turning it ON is an owner's
 * act, refused (409 `space_password_requires_enforce`) unless the node runs
 * TM8_SPACE_SESSIONS=enforce, and refused while any owner of the space lacks
 * an active space password. It needs the caller's own space password
 * (`password`) unless they already have one, so the owner is never locked
 * out; members without one are refused entry until an admin resets theirs.
 * Turning it off always works.
 */
export interface SpacePasswordSetRequiredInput {
  required: boolean;
  password?: string;
}

/**
 * `revokedSessionIds`: turning it on ends every browser/cli session pinned to
 * the space (they were entered without a password); empty when turning it off.
 */
export interface SpacePasswordSetRequiredResult {
  spaceId: SpaceId;
  requireSpacePassword: boolean;
  revokedSessionIds: string[];
}

/** POST /v2/spaces/:spaceId/members/:memberId/space-password/reset — admin sets a new one. */
export interface SpacePasswordResetInput {
  password: string;
}

/** POST /v2/spaces/:spaceId/members/:memberId/space-password/lock — lock or unlock. */
export interface SpacePasswordLockInput {
  locked: boolean;
}

/** What reset and lock answer. `revokedSessionIds`: the member's sessions pinned to the space, ended. */
export interface SpacePasswordAdminResult {
  spaceId: SpaceId;
  memberId: EntityId;
  status: 'active' | 'locked';
  revokedSessionIds: string[];
}

// ---------------------------------------------------------------------------
// W0 dossier: Space menu and shared settings revision
// ---------------------------------------------------------------------------

/** `graph` added 2026-07-29 (additive union widening, R4) for the ◉ Graph view.
 * `files` added 2026-08-10 (same R4 posture) for the dedicated Files explorer —
 * a VIEW, distinct from the `file` KIND row (owner ruling R9, task 019fe5d6:
 * entity files and the file browser are different and both stay reachable).
 * `git` (Git UI wave, 2026-08-09): the project git screen — branch topology,
 * worktree lanes and the contention map, elevated out of Settings. Additive
 * union widening, the same R4 posture as `graph` and `worktree`. */
/** `messages` added 2026-08-13 (same R4 additive widening) for the Messages
 * surface — the cross-thread conversation screen. It is a VIEW, not the
 * `message` KIND: `message` stays excluded from `MenuKindRef` because it is
 * anchored, slugless and has no collection list, which is precisely why the
 * conversation surface needs a view ref of its own to be addressable. */
/** `board` added 2026-08-16 (same R4 additive widening) for the task Board —
 * the full-screen kanban over the task collection (switchable grouping,
 * priority/assignee filters). A VIEW: it renders the `task` KIND's rows, so
 * no kind ref moves; the tab is a presentation of an existing collection. */
/** `craft` added 2026-08-16 (Craft P1, same R4 additive widening): the
 * split-pane blueprint studio — a craft-mode chat anchored to a `graph`
 * entity beside a canvas rendering that entity's row. A VIEW over the new
 * `graph` kind's rows; the kind itself stays an ordinary collection kind. */
/** `help` added 2026-08-19 (same R4 additive widening): the Help shelf — a
 * curated reading order over `artifact` rows, read from the Space's own graph
 * (a `collection` and its ordered `contains` edges), rendered through the
 * existing artifact-preview path. A VIEW over an existing kind, so no kind ref
 * moves. It is menu-ELIGIBLE but NOT in the shipped default spine: the seven
 * default groups are surfaces you inhabit and Help is a reference you consult,
 * so its default door is a control on the tab bar (the `inbox` precedent). The
 * registry row exists all the same, because an operator who places Help in
 * their own menu must not be refused by the server validator. */
export type MenuViewRef = 'dashboard' | 'feed' | 'inbox' | 'workspace' | 'graph' | 'channels' | 'files' | 'settings' | 'git' | 'messages' | 'board' | 'craft' | 'help';
/**
 * tm8: `worktree` became menu-VISIBLE 2026-07-31 (additive union widening,
 * same R4 posture as `graph`). Menu presence is list navigation only — a
 * worktree is still born exclusively from the provisioning saga (worktree
 * design §2.7): generic create is refused server-side and the UI registry row
 * carries `quickCreate: false`, which is the same visible-but-not-creatable
 * posture `project` and `artifact` already hold. The former exclusion here
 * enforced the CREATE rule with a VISIBILITY lever, and the cost was a whole
 * kind unreachable from the rail.
 */
/**
 * `channel` un-excluded 2026-08-01, in lockstep with `MenuKindRefSchema` and
 * for the same reason `worktree` was un-excluded on 2026-07-31: the exclusion
 * described a kind that no longer exists in that form.
 *
 * It was here because `channel` was `strategy: 'special'` with no `k/` route —
 * a reserved word the rail could not address as a collection. The user ruling
 * of 2026-08-01 made it a real collection kind with the slug `channels`, so it
 * now has exactly the same list view every other menu-eligible kind has, and
 * the rail must be able to name it. `message` stays excluded: it is anchored,
 * has no slug, and still has no collection view.
 */
export type MenuKindRef = Exclude<EntityKind, 'message'>;

export type MenuLeaf =
  | { type: 'view'; ref: MenuViewRef }
  | { type: 'kind'; ref: MenuKindRef };

export type MenuItem =
  | { type: 'view'; ref: MenuViewRef; children?: MenuLeaf[] }
  | { type: 'kind'; ref: MenuKindRef };

export interface MenuGroup {
  id: string;
  label: string;
  items: MenuItem[];
}

/**
 * The ordered collection rows beneath the default Workspace caret.
 *
 * Like `DEFAULT_MENU_GROUP_SPINE`, this joins the server seeder and client
 * fallback without making either implementation import the other. The frozen
 * menu DTO caps caret children at 8; this list intentionally fills that cap.
 */
export const DEFAULT_MENU_WORKSPACE_KIND_SPINE = [
  // 2026-08-14 (single-home ruling): `channel` left the Workspace caret for the
  // Chats group (`DEFAULT_MENU_CHATS_SPINE`) — conversation surfaces and entity
  // collections stopped sharing one cluster. `file` takes the freed slot, so
  // the Library group could fold into Workspace without losing the file rows.
  'task',
  'work_session',
  'doc',
  'team_member',
  'memory',
  'artifact',
  'loop',
  'file',
] as const satisfies readonly MenuKindRef[];

/**
 * The ordered rows in the default Channels group (five-tab ruling R2/R4,
 * 2026-08-15; formerly the Chats group of the single-home ruling): the
 * conversation surfaces, clustered — the channel collection and the
 * cross-entity Messages browser (D2: `messages` moved here rather than dying
 * with the retired `chats` group). Live voice rooms are appended beneath them
 * at runtime (GateApp's dynamic group), exactly as the old Voice group worked.
 * Same twin-joining job as the other spines: the server seeder and the client
 * fallback each prove their copy against this list.
 */
export const DEFAULT_MENU_CHANNELS_SPINE = [
  { type: 'kind', ref: 'channel' },
  { type: 'view', ref: 'messages' },
] as const satisfies readonly MenuItem[];

/**
 * The three dev-tracking collections. R3 (2026-08-15): "code is not a
 * top-level anything" — the `code` group is retired and these become ordinary
 * Work rows beside the Workspace caret, with the `git` view surviving as a
 * plain Work row too (D1). The constant keeps its name because the pre-125
 * defaults in persisted Space menus still carry it as the Code caret and the
 * upgrade migrations characterize against that shape.
 */
export const DEFAULT_MENU_CODE_KIND_SPINE = [
  'project',
  'pull_request',
  'worktree',
] as const satisfies readonly MenuKindRef[];

/**
 * The ordered items of the default Work group under the five-tab ruling
 * (R2/R3/D1, 2026-08-15): the Workspace caret with its eight kinds, then the
 * three dev collections as ordinary rows and the git topology view as a plain
 * row. No `files` view here — the File browser is its own TAB (user
 * amendment, same day) and menu refs are globally unique, so the row cannot
 * also live in Work; the `file` KIND stays in the Workspace caret (owner
 * ruling R9's two doors, now on two tabs). One list so the seeder (migration
 * 125) and the client fallback prove the whole group against a single truth.
 */
export const DEFAULT_MENU_WORK_ITEM_SPINE = [
  {
    type: 'view',
    ref: 'workspace',
    children: DEFAULT_MENU_WORKSPACE_KIND_SPINE.map((ref) => ({ type: 'kind' as const, ref })),
  },
  ...DEFAULT_MENU_CODE_KIND_SPINE.map((ref) => ({ type: 'kind' as const, ref })),
  { type: 'view', ref: 'git' },
] satisfies readonly MenuItem[];

/**
 * The ordered rows in the default Library group.
 *
 * This joins the client fallback and the database seeder at the exact seam
 * that caused the production flash-and-disappear regression: revision 8 added
 * the Files explorer to the client default, while migration 094 still served
 * the older three-kind Library group from persisted Space menus.
 */
/**
 * 2026-08-14 (single-home ruling): the Library GROUP left the shipped default —
 * the Files explorer view and the `file` kind row moved into Workspace, and
 * `spell` / `collection` became palette-and-kind-switcher destinations (free
 * refs the menu editor can put back). The constant stays exported because the
 * pre-11 defaults in persisted Space menus still carry this exact shape and
 * the upgrade migrations characterize against it.
 */
export const DEFAULT_MENU_LIBRARY_SPINE = [
  { type: 'view', ref: 'files' },
  { type: 'kind', ref: 'file' },
  { type: 'kind', ref: 'spell' },
  { type: 'kind', ref: 'collection' },
] as const satisfies readonly MenuItem[];

/**
 * The default menu's group spine — ONE shared truth for its two twins.
 *
 * The server seeder (`internal.w1_default_menu_payload()`, last redefined in
 * db/migrations/164) and the client shipped default (tm8-ui
 * `SHIPPED_DEFAULT_MENU`) each carry a hand-written copy of the default
 * menu's groups, and the ids DIFFER in one place for historical reasons
 * (`work` server-side, `workspace` client-side). Until 2026-07-31 nothing
 * joined the copies: migration 059 rewrote the seeder from a stale base and
 * silently dropped the voice group, every suite stayed green, and the stable
 * DEPLOYMENT was what caught it. The two parity tests
 * (packages/server/test/db/menu-seeder-parity.pg.test.ts and tm8-ui's
 * menu.test.ts) now each pin their own side against THIS constant, so adding
 * or removing a group is one edit here that both tests immediately enforce —
 * pinned to one truth instead of to each other.
 *
 * Additive export only: no schema, operation, or DTO changes ride on it.
 */
export const DEFAULT_MENU_GROUP_SPINE = [
  // 2026-08-15 (five-tab ruling R2, plus the same-day Files amendment): the
  // groups ARE the top-level tabs —
  //   home | work | graph | channels | files | settings
  // drawn in the top row by the shell; the rail renders only the ACTIVE
  // group's contents. R3 retired the `code` group: project / pull_request /
  // worktree became ordinary Work rows and the git view survives as a plain
  // Work row (D1). R4 renamed `chats` to `channels` — Home is the chat view,
  // Channels is the channel kind's own tab (`messages` rides with it, D2).
  // The File browser view is its own tab (user amendment) — it left Work
  // because menu refs are globally unique. Nothing was deleted: every ref
  // keeps its route, its chord and its menu-editor eligibility.
  //
  // (The pre-125 rail history — six intent clusters, Chats group, Code caret —
  // is characterized by migrations 122-124 and their parity tests.)
  //
  // LATER THE SAME DAY (conversation-axis ruling, migration 126): the `home`
  // GROUP is retired, leaving —
  //   work | graph | channels | files | settings
  // Home stopped being a destination and became the CONTAINER: the
  // conversation surface the shell falls back to. A tab for it, plus a rail
  // row inside that tab repeating its own name, were two more doors to the
  // place you were already standing in. The `dashboard` VIEW REF is
  // untouched — still registered, still routable, still the
  // no-remembered-place landing, still offerable through the menu editor.
  // A rail edit, not a feature removal: the same posture 125 took toward
  // `chats` and `code`.
  //
  // AND REVERSED THE SAME DAY (user ruling, migration 127): a group leads
  // `dashboard` again, now named CHATS —
  //   chats | work | graph | channels | files | settings
  // 126 read the redundancy correctly and drew the wrong conclusion from it.
  // The duplicated door was the RAIL ROW, not the tab: standing on the
  // conversation surface, the rail drew one row repeating the tab's own name.
  // Retiring the group deleted the tab too, which left the brand mark as the
  // only way back to conversations — a door with no label, discoverable only
  // by guessing. So the tab returns and the RAIL is what stays gone:
  // `dashboard` joins the railless view refs (tm8-ui `menu-resolve.ts`), and
  // the surface is exactly two panes — the conversation LIST is the
  // navigation, and it belongs to the screen.
  //
  // The id is `chats` on both sides. It is free: 125 RENAMED the old `chats`
  // group to `channels` (it was the channel collection's group, never this
  // surface's), so nothing else claims it and no space can hold both.
  // 2026-08-16 LATER (unified Home, task 01a00932, migration 134): the
  // `work` and `channels` GROUPS retire and `chats` is relabelled HOME —
  //   chats(Home) | board | graph | files | settings
  // Home's screen lists chat threads OR any collection kind (the root
  // column + registry-driven icon rail), so a Work tab beside it would be a
  // second door to every list Home already owns, and Channels' contents
  // await the redesigned Collab surface (a later feature). Nothing was
  // deleted: `workspace`, `git`, `messages` and every retired kind ref keep
  // their routes, their chords and their menu-editor eligibility — the same
  // rail-edit posture as 125/126/127.
  { serverId: 'chats', clientId: 'chats' },
  // 2026-09-03 (chat as an entity, migration 180): CHATS became a tab of its
  // own, seated after Home —
  //   chats(Home) | conversations(Chats) | work | craft | graph | codebrain | settings | help
  // Migration 176 gave a chat the core kind `chat`; that tab listed it, and it
  // was the only group in this spine whose single item was a KIND ref rather
  // than a view, so it drew a rail.
  //
  // 2026-09-05 (migration 184): AND IT LEAVES AGAIN, one day later —
  //   chats(Home) | work | craft | graph | codebrain | settings | help
  // 180 was right that the chat entity LIST (tiles with the turn state, the
  // lifecycle tabs, sort, in-panel search, the row-action cluster) is a second
  // arrangement over the same conversations and earns a door of its own — the
  // R9 posture the Board tab takes toward `task`. It was wrong about the
  // ADDRESS. The place a collection kind's list is addressed in this product
  // is Home's ICON RAIL (tm8-ui `domain/home-rail.ts`), which has been
  // eligible to carry `chat` since 176 and now leads with it. So the door
  // moved and the tab was the duplicate: the no-kind-rows law of revision 17
  // holds again, and the eighth of the eight group seats
  // `internal.w2_normalize_menu_payload` allows (071:61 — `> 8` raises 22023)
  // is free once more.
  //
  // The row is REMOVED rather than commented out because this spine is the one
  // truth both parity tests read: a stale entry here is a group both the
  // seeder and the client default would be forced to carry. `chat` stays
  // menu-eligible, so a space can put the group back through the menu editor —
  // a rail edit, not a feature removal (125/126/127).
  // 2026-08-16 LATER STILL (user ruling, migration 140): a WORK tab returns
  // beside Home —
  //   chats(Home) | work | board | craft | graph | files | settings
  // 134 retired the group on the reasoning that Home's root column already
  // lists every collection kind, so Work was a second door to the same
  // lists. That was true of 134's Work group, which was a RAIL of rows
  // (Workspace caret + the three dev kinds + git). It is not true of this
  // one: the group holds the single childless `workspace` VIEW, so the tab
  // is the three-panel workspace itself — left panel, center entity, right
  // panel — which is a LAYOUT Home does not offer, not a duplicate list.
  //
  // The group is re-minted rather than restored, so its id is `work` on BOTH
  // sides. The historical `work`/`workspace` divergence noted above belongs
  // to the pre-134 group; nothing persists under the old client id, so there
  // is no reason to carry the asymmetry into a group being created fresh.
  //
  // Railless BY SHAPE: one childless view item, so tm8-ui's
  // `isRaillessGroup` answers true and the workspace renders full-bleed
  // beside the tab row ('workspace' joined RAILLESS_VIEW_REFS in the same
  // change). Pre-134 menus that still carry the OLD Work group are
  // untouched by that set — their `workspace` item has eight caret
  // children, and the rule keys on the shape, so they keep their rail.
  { serverId: 'work', clientId: 'work' },
  // 2026-08-16 (Board tab wave, migration 130): the task kanban is its own
  // full-bleed tab — a railless group holding the single `board` VIEW, the
  // same posture as graph/files/chats. It PRESENTS the task collection; the
  // `task` kind stays a Home root, so this is a second door to tasks, not a
  // move (the R9 two-doors posture files set).
  // 2026-08-20 (Help library ruling, migration 164): the legacy Board menu
  // group leaves the shipped spine. Its MenuViewRef, route and registry row
  // remain; tm8-ui inserts the route-only Board v2 screen into this position
  // and labels that tab exactly "Board".
  // { serverId: 'board', clientId: 'board' },
  // 2026-08-16 (Craft P1, migration 137): the blueprint studio joins beside
  // Board — a railless group holding the single `craft` VIEW (chat + canvas
  // over one `graph` entity's row). Placed between Board and Graph: it sits
  // with the other full-bleed work surfaces, and tab position is a one-line
  // edit here if the pending position ruling says otherwise.
  { serverId: 'craft', clientId: 'craft' },
  { serverId: 'graph', clientId: 'graph' },
  // 2026-09-15 (CodeBrain removed, migration 186): the tab 173 seated here is
  // gone, and `codebrain` has left the MenuViewRef union above with it. #610
  // deleted the 2.0 UI package that held the only CodeBrain SCREEN, which left
  // the ref addressable but unrenderable — `view-ref-screens.ts` marked it
  // `unbuilt`, and the shipped row carried a tab that could only report its own
  // absence. Files and Board (commented out around this line) kept their refs
  // when they left the spine because their screens still exist; this one has
  // none to keep. The registry row and the check-constraint entry go in 186.
  // { serverId: 'codebrain', clientId: 'codebrain' },
  // Files is no longer a shipped tab, but remains a legal customized-menu ref.
  // { serverId: 'files', clientId: 'files' },
  { serverId: 'settings', clientId: 'settings' },
  // Help is a first-class final tab. Migration 160 already registered the
  // view; 164 places it in the default spine.
  { serverId: 'help', clientId: 'help' },
] as const;

export interface MenuConfigPayload {
  schemaVersion: 1;
  groups: MenuGroup[];
}

export interface MenuConfig extends MenuConfigPayload {
  revision: number;
}

export interface UpdateMenuInput {
  clientMutationId: string;
  expectedRevision: number;
  payload: MenuConfigPayload;
}

export interface SetDefaultChannelInput {
  clientMutationId: string;
  expectedSettingsRevision: number;
  channelId: EntityId | null;
}

// ---------------------------------------------------------------------------
// Facade-defined read shapes for route-matrix rows without inline DTOs (§3)
// ---------------------------------------------------------------------------

/** GET /v2/spaces */
export interface SpaceSummary {
  id: SpaceId;
  name: string;
  description: string;
  memberCount: number;
  /**
   * `null` ⇒ NOT MEASURED on the path that produced this summary, which is
   * every path that produces one. Counting unread means scanning
   * `public.messages` under an RLS policy that applies two SECURITY DEFINER
   * `internal.entity_readable()` calls per row, and `spaces.list` is the
   * request that gates workspace boot. The server-side reasoning, with the
   * measurements, is on `SPACE_COLUMNS` in `facade/handlers/spaces.ts`.
   *
   * It is `null` rather than `0` because those are different statements and
   * only one of them is true. A `0` renders identically to "you are caught up"
   * and nothing catches it. `null` renders as nothing and forces every consumer
   * to say which it meant — the same rule `messages-model.ts` states for
   * per-anchor unread ("a row rendering `0 unread` would claim a measurement
   * nobody took").
   *
   * The measured per-space number is `SpaceNavigation.unreadTotal` below, a
   * lazy per-space read off the boot path. A `number` is still legal here so an
   * older node's response validates unchanged.
   */
  unreadTotal: number | null;
  githubRepo?: string | null;
  createdAt: string;
  /**
   * The posture NEW sessions spawned into this space are born with (187).
   *
   * Both are OPTIONAL so an older node's response still validates, and both are
   * DEFAULTS rather than current state: changing one never moves a session that
   * already exists, so nobody's open terminal changes posture because an admin
   * edited a setting. Writable through `spaces.update` by a space admin.
   */
  sessionShareDefault?: 'none' | 'space';
  sessionDriveDefault?: WorkSessionDriveMode;
  /**
   * 301 (Spec D1, owner ruling Q3): minutes a COMPLETED session's process may
   * stay idle before the node closes it (recorded `exited_clean`). 0 = never.
   * Default 30. Writable through `spaces.update` by a space admin.
   */
  sessionAutoCloseMinutes?: number;
}

/** GET /v2/spaces/:spaceId/navigation */
export interface SpaceNavigation {
  spaceId: SpaceId;
  viewer: ActorSummary;
  unreadTotal: number;
  channels: NavChannelNode[];
}
export interface NavChannelNode { entity: EntitySummary; childCount: number; children: NavChannelNode[] }

export interface EntitySeenResult { entityId: EntityId; seenAt: string }

/**
 * Per-viewer rail counts. `total` counts all readable, non-archived entities.
 * `unseen` counts entities created since this member's rollout/join baseline
 * that they have never activated in an entity list. Seen is permanent; message
 * read cursors, edits, and ordinary detail navigation do not affect it.
 */
export interface KindCounts { total: number; unseen: number }

/**
 * GET /v2/spaces/:spaceId/counts — the menu rail's per-kind numbers.
 *
 * PARTIAL BY CONSTRUCTION: the underlying read groups by kind, so a kind with
 * no rows in this space is ABSENT rather than present with zeroes. Consumers
 * must treat a missing key as "no entities", which is also what lets a custom
 * `c:*` kind appear here without a schema change.
 */
export type SpaceKindCounts = Partial<Record<EntityKind, KindCounts>>;

/**
 * Home — the My Work snapshot.
 *
 * `chatThreads` is GONE (176). It was a bespoke projection over `chat_threads`
 * that existed only because a chat had no kind to list by; a chat is an entity
 * now, so the list is `entities.list kind=chat` like every other list in the
 * product, with the same paging, filtering and permissions.
 */
export interface HomeSnapshot {
  readyToPull: CollectionResult;
  inFlight: CollectionResult;
  needsMe: CollectionResult;
  activity: Page<ActivityItem>;
}

/** GET /v2/spaces/:spaceId/task-axes */
export interface TaskAxis {
  id: string;
  spaceId: SpaceId;
  name: string;
  axisValues: string[];
  kind: 'default'|'manual';
  position: number;
}

/**
 * GET /v2/spaces/:spaceId/task-workflows (W4, 132).
 *
 * One row per (space, `type` value): the SUBSET of work statuses tasks of
 * that type may be moved TO. `{open, working, done}` are STRUCTURAL — the
 * schema requires them in every vocabulary (creation, the spawn door, and
 * completion must never be authorable out of existence) — so the narrowable
 * set is exactly {pulled, in_review, blocked, cancelled}. Enforcement is a
 * trigger on `tasks`; a task whose status falls outside its type's
 * vocabulary (after a type change) is off-workflow: a DERIVED fact, flagged
 * by clients, never stored and never rewritten.
 */
export interface TaskWorkflow {
  id: string;
  spaceId: SpaceId;
  /** The `type` AXIS value this rule governs (strictly `type`, by ruling). */
  typeValue: string;
  statuses: WorkStatus[];
}

/**
 * GET /v2/spaces/:spaceId/workflows — a named set of states and transitions.
 *
 * SUPERSEDES `TaskWorkflow`, which stays in place read-only until phase 6. The
 * difference that matters: a `TaskWorkflow` is a SUBSET of seven hardcoded
 * statuses, and a `Workflow` is an open set of user-named states each carrying
 * one of the four closed CATEGORIES. Today the statuses are hardcoded and the
 * subset is data; here the categories are hardcoded and the statuses are data.
 */
export interface Workflow {
  id: string;
  /** `null` for THE built-in default workflow — one global row, no space owns it. */
  spaceId: SpaceId | null;
  name: string;
  /** `null` = governs any kind. Only the built-in default is allowed to say that. */
  kind: string | null;
  states: WorkflowState[];
  /**
   * OVERRIDES. Empty is the NORMAL case and means "the ruled category-level
   * defaults apply", not "nothing is allowed" — a twelve-state workflow with an
   * empty array here works with zero configuration, which is the entire design.
   */
  transitions: WorkflowTransition[];
}

export interface WorkflowState {
  id: string;
  workflowId: string;
  /** OPEN and user-defined. Nothing outside a workflow may branch on it. */
  name: string;
  /** The closed four. The only status concept anything outside a workflow reads. */
  category: StatusCategory;
  position: number;
  isInitial: boolean;
  isDefault: boolean;
}

export interface WorkflowTransition {
  id: string;
  workflowId: string;
  /** `null` = ANY source state. */
  fromStateId: string | null;
  toStateId: string;
  /**
   * Preconditions on entering the TARGET state (acceptance criteria, the
   * `pr_merged` gate). Empty until phase 4 moves them off `complete_task`.
   */
  conditions: Record<string, unknown>;
}

/** GET /v2/spaces/:spaceId/leaderboard */
export interface LeaderboardRow { actor: ActorSummary; score: number; rank: number }

/** GET /v2/spaces/:spaceId/awards — point events with task/completer. */
export interface PointEventView {
  id: string;
  recipient: ActorSummary;
  actor: ActorSummary;
  amount: number;
  reason: 'grant'|'award'|'seed';
  onEntity: EntitySummary | null;   // what the points were granted on
  ref: EntitySummary | null;        // e.g. the task that generated an award
  createdAt: string;
}

/** GET /v2/spaces/:spaceId/settings */
export interface SpaceSettings {
  space: SpaceSummary;
  members: Array<{ actor: ActorSummary; role: SpaceMemberRole; joinedAt: string }>;
  /** `role` (118) is the role redemption confers — 'admin' or 'member', never 'owner'. */
  invites: Array<{ id: string; code: string; role: Exclude<SpaceMemberRole, 'owner'>; maxUses: number; uses: number; expiresAt: string | null; revoked: boolean }>;
  taskAxes: TaskAxis[];
  /**
   * W4 ride-along: the same one settings round trip that carries `taskAxes`
   * carries the workflows keyed on them — the two are curated together and
   * read together. Optional so pre-132 fixtures read as "none defined".
   */
  taskWorkflows?: TaskWorkflow[];
}

/** Member-authorized settings projection returned by A03 and settings reads. */
export interface SpaceSettingsView extends SpaceSettings {
  menu: MenuConfig;
  defaultChannelId: EntityId | null;
  defaultInteractionProfileId: EntityId | null;
  settingsRevision: number;
}

/** POST /v2/saved-views */
export interface SavedView {
  id: string;
  spaceId: SpaceId;
  name: string;
  shareMode: 'private'|'space';
  query: CollectionQuery;
  graphLayout?: Record<EntityId, { x: number; y: number }>;
  createdBy: ActorSummary;
  createdAt: string;
}

/**
 * GET /v2/actions?contextEntityId=&scope=contextual|all — palette action
 * descriptors. With a context entity the default (`contextual`) lists only the
 * operations on that entity, most relevant first; `all` appends the Space-level
 * and global ones. Without a context entity every row is global.
 */
export interface PaletteAction {
  id: string;
  label: string;
  kind: 'navigate' | 'create' | 'link' | 'pull' | 'status' | string;
  operation: OperationName;
  targetEntityId?: EntityId;
  targetVersion?: number;
  capabilityEpoch: string;
  authzTarget: 'server' | 'space' | 'project' | 'entity' | 'session';
  exposure: 'public' | 'composite' | 'internal' | 'reserved';
  helpRef: string;
}

export interface ActionDiscoveryResult {
  actorId: EntityId;
  targetEntityId?: EntityId;
  targetVersion?: number;
  capabilityEpoch: string;
  actions: PaletteAction[];
}

/**
 * `tm8.actions.v2` — the same answer as `ActionDiscoveryResult`, factored.
 *
 * Every `PaletteAction` repeats the target, its version and the epoch, and
 * carries `id`, `label` and `helpRef`, which are pure functions of `operation`
 * and the target. Here each is stated once and a row carries only what varies:
 * `[operation, kind, authzTarget, exposure]`, plus a trailing `true` (`refused`)
 * on a row the door will refuse this caller, in `columns` order.
 * The shape is reversible for every v1 field — `expandActionRows`
 * (./actions.ts) rebuilds every original `PaletteAction` exactly — so nothing
 * is lost, only no longer repeated. `refused` and the header's `human` are
 * v2-only and are dropped by the expansion.
 *
 * `refused` is the conclusion `binding.humanOnly && !human`, joined once on
 * the server so no consumer repeats it: the op is listed because its refusal
 * has a remedy (ask a person to do it), and an agent reading the rows
 * naively still learns not to invoke it. It is not a reason vocabulary.
 *
 * Requested with `schema=v2` on `actions.list` (`actionsSchema=v2` on
 * `entities.context`). Only v2 pages: `limit` (default 20, max 100) and a
 * keyset `cursor` bound to the `capabilityEpoch` it was issued under.
 */
export const ACTION_ROW_COLUMNS = ['operation', 'kind', 'authzTarget', 'exposure', 'refused'] as const;

/**
 * `refused` is present, as `true`, only on a row the door will refuse THIS
 * caller (the op is human-only and the session is not human); a row that
 * will not be refused ends after `exposure`. Absent-when-false keeps a
 * human's page byte-identical to before and an agent's within its size gate.
 */
export type ActionRow =
  | [
    operation: OperationName,
    kind: PaletteAction['kind'],
    authzTarget: PaletteAction['authzTarget'],
    exposure: PaletteAction['exposure'],
  ]
  | [
    operation: OperationName,
    kind: PaletteAction['kind'],
    authzTarget: PaletteAction['authzTarget'],
    exposure: PaletteAction['exposure'],
    refused: true,
  ];

/** The row's `refused` column: true only when the door will refuse this caller. */
export function isRefusedActionRow(row: ActionRow): boolean {
  return row[4] === true;
}

export interface ActionRows {
  schema: 'tm8.actions.v2';
  actorId: EntityId;
  /** Absent in global discovery (no context entity), exactly as in v1. */
  target?: { id: EntityId; kind: string; version: number };
  capabilityEpoch: string;
  /**
   * Mirrors `internal.require_human_auth_kind()`: true iff the session's auth
   * kind is in `HUMAN_AUTH_KINDS` (`browser` | `cli`). Fails closed. It is not
   * "is this a person": a `link` session is `false`.
   */
  human: boolean;
  columns: typeof ACTION_ROW_COLUMNS;
  rows: ActionRow[];
  /** Rows in the requested scope before paging or byte caps. */
  total: number;
}

export interface ActionDiscoveryPage extends ActionRows {
  /** Continues in `actions.list?cursor=`; null when the scope is exhausted. */
  nextCursor: Cursor | null;
}

/** What `actions.list` returns: the v1 inventory, or the v2 page when `schema=v2` asked for it. */
export type ActionListResult = ActionDiscoveryResult | ActionDiscoveryPage;

export type Unsubscribe = () => void;

// ===========================================================================
// §2 — tm8 extensions (03-ENTITY-GRAPH-DELTAS, R7–R10, R16–R17, R29)
// ===========================================================================

// --- work_session (03 §1.1) -------------------------------------------------

/** Single writer: the execution block's transition function (R29). */
export type WorkSessionStatus = 'spawning' | 'running' | 'idle' | 'exited' | 'failed';
/**
 * The phases a launch's boot passes through, in order, or its failure —
 * `work_sessions.boot_phase`. Each step names the fact REACHED: `lane` is
 * "checkout ready", `briefing` "prompt composed", `agent` "process started".
 */
export type WorkSessionBootPhase = 'admitted' | 'lane' | 'briefing' | 'agent' | 'live' | 'failed';

/**
 * Worktree SEMANTIC lifecycle, forward-only: active → merged|abandoned → deleted.
 * `merged`/`abandoned` are recorded human/agent claims (the server can refuse a
 * false merge claim but cannot observe one); `deleted` means the working
 * directory has been removed from disk — the graph node itself is soft-deleted
 * separately, after the transition.
 */
export type WorktreeStatus = 'active' | 'merged' | 'abandoned' | 'deleted';

/**
 * Graph-side announce/authorize state for live terminal sharing (T-L10). Gates
 * WATCHING a session's PTY bytes.
 *
 * `explicit` IS INERT AND HAS ALWAYS BEEN. `grant_stream_attach` tests only
 * `= 'none'`, so a session set to `explicit` behaves exactly like `space` — the
 * whole space may watch — and no per-person list is consulted anywhere, because
 * none exists. The value is kept so stored rows stay legal; a real per-person
 * share has to BUILD the list check, and setting this value is not that.
 */
export type WorkSessionShareMode = 'none' | 'space' | 'explicit';

/**
 * Who may TYPE into a session's PTY (187). Deliberately a second dial rather
 * than another `WorkSessionShareMode` value: watching a terminal and driving it
 * are different grants, and the common posture — the space may watch, only the
 * owner may type — cannot be said with one flag.
 *
 * `owner` is the creator plus anyone who may act as the creator, which under
 * 075 means any member of the space may drive a TEAMMATE-launched session. That
 * is a persona right, not a sharing setting, and `owner` does not revoke it.
 */
export type WorkSessionDriveMode = 'owner' | 'space';

/**
 * What a work_session IS, mirroring 083's `work_sessions.session_kind` as
 * widened by 101, 177 and 318.
 *
 * `agent` is ordinary work. `credential` is a private login terminal minted by
 * `credentials.loginSessions.start` so a member can authenticate an agent tool
 * against their own account — it is not work, and it must not sit in session
 * lists pretending to be. See the note on `EntityState`'s work_session arm for
 * why every client filter must be written as the INVERSE of the SQL one.
 *
 * `shell` is a VANILLA TERMINAL (101): a real PTY running the node's login
 * shell and nothing else. It has no persona, no manifest, no agent token and
 * `agentTool === null` — which is why `agentTool` being null must never be
 * read as "a broken agent session". Unlike `credential` it IS ordinary work
 * from a listing's point of view: a member started it deliberately and expects
 * to find it in the session list, so the deny-list filters that hide
 * `credential` must continue to SHOW this.
 */
// Tool runs belong in the tool's history; their PTY may remain live after exit.
export type WorkSessionKind = 'agent' | 'credential' | 'shell' | 'container_exec' | 'tool';

/**
 * Where a session's working directory lives — `work_sessions.workdir_mode`'s
 * CHECK verbatim (001, widened by 015). Projected in the summary state (107)
 * as the honesty that accompanies `checkoutBranch`: 'worktree' is the
 * session's own attributable lane, 'project' is a SHARED checkout whose
 * branch is not exclusively the session's, 'scratch' has no project repo.
 */
export type WorkSessionWorkdirMode = 'project' | 'worktree' | 'scratch';

/**
 * WHAT CLASS OF ENDING a session had — `work_sessions.ended_kind`'s CHECK
 * verbatim (171). The machine-readable half of the ending; `endedReason`
 * carries the sentence a person reads.
 *
 *   completed            — the agent finished on its own terms, exit 0.
 *   stopped_by_operator  — somebody asked it to stop.
 *   server_restart       — the server process it lived in went away: a deploy,
 *                          a restart, a crash of the host. The agent did not
 *                          choose this and nothing was wrong with it.
 *   out_of_memory        — killed for memory. KERNEL EVIDENCE, from the
 *                          cgroup's `oom_kill` counter, never inferred from a
 *                          signal number. Kept as its own value because under
 *                          the standing policy resource exhaustion is the ONE
 *                          involuntary death that may legitimately happen, so
 *                          it must never be folded in with the others.
 *   crashed              — the agent's own process died badly: a non-zero exit
 *                          or a signal that was not a managed stop.
 *   unknown              — an ending was observed but nothing explains it.
 *                          Deliberately available: an honest "we do not know"
 *                          beats picking the nearest plausible value.
 */
export type WorkSessionEndedKind =
  // 299: renamed from `completed`. A clean exit (code 0) says nothing about
  // the work — whether it finished is `outcome`, not this.
  | 'exited_clean'
  | 'stopped_by_operator'
  | 'server_restart'
  | 'out_of_memory'
  | 'crashed'
  // 177: the two endings a CONTAINER causes. `container_stopped` is
  // orderly — the machine an exec session lived in was stopped, so the
  // session ended with it and nothing was wrong. `runtime_lost` is the
  // involuntary one: reconciliation found the runtime gone underneath a
  // session that was still running. They stay distinct for the same
  // reason `out_of_memory` does — folding them together would hide the
  // only one of the two that means something broke.
  | 'container_stopped'
  | 'runtime_lost'
  // 299: the ghost reaper found the record live and no process for N minutes.
  | 'lost'
  // 299: credential containment. Was recorded as `stopped_by_operator`,
  // though no operator chose it.
  | 'credential_revoked'
  | 'unknown';

/**
 * IS THE WORK FINISHED — `work_sessions.outcome` (299, Spec D1 §3). Separate
 * from `WorkSessionStatus`, which is the process. Crashes, restarts, lost and
 * revoked credentials are process facts: the outcome stays `open`.
 */
export type WorkSessionOutcome = 'open' | 'completed' | 'stopped';
/** Who settled the outcome: the session itself, an operator, or the 299 backfill. */
export type WorkSessionOutcomeSource = 'self' | 'operator' | 'backfill';
/**
 * Why a `working_on` claim ended (Spec D1 §6.3 R4). Ended claims keep their
 * edge row with `props.endedAt` and `props.endReason`; reads of current work
 * skip them.
 */
export type ClaimEndReason =
  | 'task_done'
  | 'task_cancelled'
  | 'released'
  | 'session_completed'
  | 'session_stopped'
  | 'task_reset'
  | 'backfill';


// --- containers (TM8-CONTAINERS-DESIGN §4, migration 177) -------------------

/**
 * The nine statuses. SINGLE WRITER: `public.set_container_status` — the guard
 * trigger refuses a direct `update containers set status` with `23514`, the
 * same shape as the worktree status guard (057:100-119). The legal edges live
 * in `internal.container_transition_allowed`, not here.
 */
export type ContainerStatus =
  | 'requested' | 'provisioning' | 'running' | 'paused' | 'stopping'
  | 'stopped' | 'destroying' | 'destroyed' | 'failed';

/** A profile is a promise about surfaces plus a default image (§9). */
export type ContainerProfile =
  | 'shell' | 'desktop' | 'browser' | 'android' | 'ios' | 'dind' | 'custom';

/**
 * Ordered WEAKEST TO STRONGEST — the isolation policy (§12.1) compares two of
 * these, so the order of this union is load-bearing and `CONTAINER_ISOLATION_RANK`
 * below is the machine-readable half. A new class must be inserted at its real
 * strength, never appended.
 */
export type ContainerIsolationClass =
  | 'process' | 'container' | 'gvisor' | 'microvm' | 'vm';

/**
 * What you can attach to. `terminal` is the exec PTY — it is reached through
 * `containers.terminal.start`, which mints a real work_session, NOT through
 * `containers.attach`. That is why `ContainersAttachInput.surface` is a
 * narrower union than this type.
 */
export type ContainerSurfaceKind =
  | 'terminal' | 'screen' | 'browser' | 'adb' | 'docker' | 'http';

export type ContainerNetworkPreset = 'open' | 'balanced' | 'locked';

/**
 * THE SAME VOCABULARY AS `work_sessions.share_mode`, deliberately (§4.2) — an
 * alias, not a parallel enum, so one share control serves both kinds.
 *
 * IT IS NOT THE EXPOSED-PORT VOCABULARY. `ContainerPortShare` has `link` and
 * no `explicit`; this one has `explicit` and no `link`. They read alike and
 * mean different things, so they stay two types.
 */
export type ContainerShareMode = WorkSessionShareMode;

/** Exposed-port sharing (§6.5). See the warning on `ContainerShareMode`. */
export type ContainerPortShare = 'none' | 'space' | 'link';

/**
 * INPUT side only. `host` is a node-local absolute path.
 *
 * R5 (Design v4 §3.1): host paths and native runtime identifiers stay
 * server-side — `internal.command_entity` (007:36) embeds `entity_content` in
 * the command result a client receives, so anything in the read arm reaches
 * the client. The door splits an incoming spec, routing `mounts[].host` into
 * the server-only `containers.host_spec`. A mount therefore CANNOT round-trip:
 * you send a host path and you never read one back.
 */
export interface ContainerMountInput { host: string; guest: string; ro: boolean }

/** READ side. What `ContainerSpec.mounts` carries — no host path, by R5. */
export interface ContainerMount { guest: string; ro: boolean }

export interface ContainerNetworkPolicy { preset: ContainerNetworkPreset; allow: string[] }
export interface ContainerSurfaceSpec { enabled: boolean; port?: number }

/** The RESOLVED spec, as stored and as read back. */
export interface ContainerSpec {
  profile: ContainerProfile;
  image?: string;
  cpus: number;
  memMiB: number;
  diskMiB?: number;
  /** Guest paths only (R5). */
  mounts: ContainerMount[];
  /** NON-secret only — the contract REFUSES known secret-looking keys. */
  env: Record<string, string>;
  ports: number[];
  network: ContainerNetworkPolicy;
  surfaces: Partial<Record<ContainerSurfaceKind, ContainerSurfaceSpec>>;
  /** Always includes `tm8.container=<entityId>` and `tm8.space=<spaceId>`. */
  labels: Record<string, string>;
}

/**
 * What a CALLER may send. Every member optional; the node fills the rest from
 * the profile catalog. `profile` is NOT here — it is a top-level field of
 * `ContainersCreateInput`, because it selects the defaults this partial
 * overrides and so cannot itself be one of them.
 */
export interface ContainerSpecInput {
  image?: string;
  cpus?: number;
  memMiB?: number;
  diskMiB?: number;
  /** Input flavour: carries the host path. */
  mounts?: ContainerMountInput[];
  env?: Record<string, string>;
  ports?: number[];
  network?: ContainerNetworkPolicy;
  surfaces?: Partial<Record<ContainerSurfaceKind, ContainerSurfaceSpec>>;
  labels?: Record<string, string>;
}

/**
 * Every member REQUIRED on the read side. `ttlSeconds` and
 * `idleHibernateSeconds` are explicitly nullable and `null` means NO TTL / NO
 * idle hibernation — a measured absence, never "not loaded".
 */
export interface ContainerLifecycle {
  ephemeral: boolean;
  ttlSeconds: number | null;
  idleHibernateSeconds: number | null;
  /** How long a stopped ephemeral machine survives so a human can read it (§11.2). */
  graceSeconds: number;
  snapshotOnStop: boolean;
}

/** The input flavour of `ContainerLifecycle` — all optional, same meanings. */
export interface ContainerLifecycleInput {
  ephemeral?: boolean;
  ttlSeconds?: number | null;
  idleHibernateSeconds?: number | null;
  graceSeconds?: number;
  snapshotOnStop?: boolean;
}

export interface ContainerUsage { cpuPct: number; memMiB: number; diskMiB: number }
export interface ContainerGeometry { w: number; h: number; dpr: number }

/**
 * §5's provider descriptor, as `containers.providers.list` returns it.
 *
 * `probe` IS PRODUCED BY DOING — actually creating and destroying a tiny
 * container — never by checking for a binary on PATH. That is the whole point
 * of the field: `ok: false` with a `detail` is the honest answer a node gives
 * when docker is installed and not working, which a PATH check calls healthy.
 */
export interface ContainerProviderDescriptor {
  id: string;
  isolation: ContainerIsolationClass;
  profiles: ContainerProfile[];
  surfaces: ContainerSurfaceKind[];
  features: { pause: boolean; snapshot: boolean; fork: boolean; expose: boolean; nested: boolean; gpu: boolean };
  limits: { maxContainers: number; maxCpus: number; maxMemMiB: number };
  probe: { ok: boolean; detail: string; measuredAt: string };
}

/**
 * The execution block's error codes (§4.3), mapped to the closed taxonomy in
 * the handler layer exactly as `SpawnError.code` is.
 */
export type ContainerErrorCode =
  | 'invalid_spec' | 'not_found' | 'forbidden' | 'policy'
  | 'state' | 'budget' | 'no_provider' | 'runtime' | 'timeout';

/** Isolation strength, machine-readable. See `ContainerIsolationClass`. */
export const CONTAINER_ISOLATION_RANK: Record<ContainerIsolationClass, number> = {
  process: 0, container: 1, gvisor: 2, microvm: 3, vm: 4,
};

/** The nine statuses as a value, for exhaustive iteration in tests and UI. */
export const CONTAINER_STATUSES = [
  'requested', 'provisioning', 'running', 'paused', 'stopping',
  'stopped', 'destroying', 'destroyed', 'failed',
] as const satisfies readonly ContainerStatus[];

export const CONTAINER_PROFILES = [
  'shell', 'desktop', 'browser', 'android', 'ios', 'dind', 'custom',
] as const satisfies readonly ContainerProfile[];

export const CONTAINER_SURFACE_KINDS = [
  'terminal', 'screen', 'browser', 'adb', 'docker', 'http',
] as const satisfies readonly ContainerSurfaceKind[];

// --- containers: operation inputs and results (§4.2) ------------------------

export interface ContainersCreateInput extends CommandContext {
  clientMutationId: string;
  spaceId: SpaceId;
  title?: string | null;
  profile: ContainerProfile;
  /** null = the node picks the best provider satisfying policy (§12.1). */
  provider?: string | null;
  /** null = the serving node; else a `server_connections` name it can reach. */
  nodeId?: string | null;
  image?: string | null;
  spec?: ContainerSpecInput;
  lifecycle?: ContainerLifecycleInput;
  shareMode?: ContainerShareMode;
  /** Nesting: the parent must be a RUNNING `dind`/microvm container, same space. */
  parentId?: EntityId | null;
  templateId?: EntityId | null;
  /** When set, the project's working dir mounts at /workspace (rw) + `mounts` edge. */
  projectId?: EntityId | null;
  /** Required when `projectId` is untrusted — the same gate as `execution.spawn`. */
  confirmUntrusted?: true;
  /** Default TRUE: create and start in one call. */
  start?: boolean;
}

/** start | stop | pause | resume. */
export interface ContainersLifecycleInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  timeoutMs?: number;
}

export interface ContainersDestroyInput extends ContainersLifecycleInput {
  force?: boolean;
  keepSnapshot?: boolean;
}

export interface ContainersUpdateInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  title?: string;
  lifecycle?: ContainerLifecycleInput;
  shareMode?: ContainerShareMode;
  labels?: Record<string, string>;
}

export interface ContainersPolicySetInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  network: ContainerNetworkPolicy;
}

export interface ContainersRunInput extends CommandContext {
  clientMutationId: string;
  argv: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  timeoutMs?: number;
  user?: string;
}

export interface ContainersRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  timedOut: boolean;
}

/**
 * NO `argv` MEMBER, and this is deliberate. The exec terminal runs the image's
 * own login shell, which is the same RCE boundary `execution.terminal.start`
 * already draws. An argv here would let any caller with terminal permission
 * run an arbitrary command as a different boundary than the one reviewed.
 */
export interface ContainersTerminalStartInput extends CommandContext {
  clientMutationId: string;
  title?: string;
  cwd?: string;
  cols?: number;
  rows?: number;
}

export interface ContainersTerminalStartResult {
  workSessionId: EntityId;
  containerId: EntityId;
}

export interface ContainersAttachInput extends CommandContext {
  clientMutationId: string;
  /** NOT `terminal` (that is `containers.terminal.start`) and NOT `http`. */
  surface: 'screen' | 'browser' | 'adb' | 'docker';
  mode: 'view' | 'drive';
}

/**
 * THE TOKEN TRAVELS ONLY IN THE SUBPROTOCOL `tm8-grant.<token>`, NEVER IN THE
 * URL — `ptyTransport` already refuses token-bearing URLs, so a URL-token dial
 * does not degrade, it fails.
 */
export interface SurfaceAttachGrant {
  containerId: EntityId;
  surface: ContainerSurfaceKind;
  encoding: 'rfb' | 'frames' | 'cdp' | 'adb' | 'docker';
  url: string;
  protocol: 'ws';
  mode: 'view' | 'drive';
  token: string;
  expiresAt: string;
  geometry?: ContainerGeometry;
}

/**
 * The vocabulary is deliberately the INTERSECTION of Anthropic's computer-use
 * tool, Playwright and adb (§7.2), so a computer-use model wires in without a
 * translation layer. Do not add an action only one driver can serve.
 */
export interface ContainersComputerInput extends CommandContext {
  clientMutationId: string;
  action: 'screenshot' | 'click' | 'double_click' | 'right_click' | 'move'
    | 'drag' | 'type' | 'key' | 'scroll' | 'wait' | 'goto' | 'text';
  x?: number;
  y?: number;
  to?: { x: number; y: number };
  text?: string;
  keys?: string;
  dx?: number;
  dy?: number;
  ms?: number;
  url?: string;
  /** Default true: return a screenshot after the action. */
  screenshot?: boolean;
  /** Store the screenshot as an artifact revision on the container. */
  keep?: boolean;
  /** 0.25–1; default node-chosen so the long edge is <= 1568 px. */
  scale?: number;
}

export interface ContainersComputerResult {
  ok: boolean;
  screenshot?: { mime: 'image/png' | 'image/jpeg'; base64: string; w: number; h: number; scale: number };
  text?: string;
  artifactRevision?: { artifactId: EntityId; revisionNumber: number };
}

export interface ContainersBrowserEndpointInput extends CommandContext {
  clientMutationId: string;
  ttlSeconds?: number;
}

/**
 * `wsEndpoint` is a BEARER-BOUND URL (`/v2/containers/:id/cdp/<grantId>`) —
 * the one documented exception to subprotocol-only grants (§16.1), because
 * Playwright's `connectOverCDP` cannot send a subprotocol. Multi-use, <= 1 h,
 * bound to actor + container, revoked on stop, never logged.
 */
export interface ContainersBrowserEndpointResult {
  wsEndpoint: string;
  expiresAt: string;
  cdpVersion: string;
}

export interface ContainersExposeInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  port: number;
  share?: ContainerPortShare;
}

export interface ContainersExposeResult {
  port: number;
  url: string;
  shareToken?: string;
}

export interface ContainersUnexposeInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  port: number;
}

export interface ContainersSnapshotInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  name?: string;
  makeTemplate?: boolean;
}

export interface ContainersForkInput extends CommandContext {
  clientMutationId: string;
  title?: string;
  lifecycle?: ContainerLifecycleInput;
  spec?: ContainerSpecInput;
}

export interface ContainersPoolsSetInput extends CommandContext {
  clientMutationId: string;
  expectedVersion: number;
  /** 0–8 warm children kept ready on a template container. */
  warm: number;
}

export interface ContainersProvidersListResult {
  nodeId: string;
  providers: ContainerProviderDescriptor[];
  images: Array<{ profile: ContainerProfile; ref: string; digest: string | null; cached: boolean }>;
  caps: { containers: number; live: number };
}

export interface ContainersLogsResult {
  containerId: EntityId;
  lines: Array<{ ts: string; stream: 'stdout' | 'stderr'; text: string }>;
  truncated: boolean;
}

// --- projects — linked resources, NOT an entity kind (AM-2 §1, T-D17) -------

/**
 * A project is a repo/workingDir reference linked to spaces many-to-many
 * (T-D17: workspace = root container of one server instance; space = sharing
 * boundary; projects = linked resources). It deliberately is NOT an entity —
 * no hierarchy, edges, messages, or reactions — so it lives as a resource DTO
 * + the `projects.*` op family, and rides `space_projects` in the schema.
 */
export type ProjectId = string;

/**
 * Governance: `untrusted` projects are spawn-restricted — the execution block
 * refuses (or sandboxes, later) sessions whose cwd resolves into them;
 * `trusted` is the explicit opt-in for full agent execution.
 */
export type ProjectTrustLevel = 'trusted' | 'untrusted';

/** Per-project spawn defaults, overridable per `execution.spawn` call. */
export interface ProjectDefaults {
  model?: string | null;
  agentTool?: string | null;
  mode?: 'worker' | 'coordinator' | 'coordinated-worker' | 'coordinated-coordinator' | 'dispatcher' | null;
}

export interface ProjectResource {
  id: ProjectId;
  name: string;
  repoUrl?: string | null;
  /**
   * Absolute path on the owning node; path-traversal/symlink-guarded
   * (10-SECURITY-MODEL). W11 (migration 234): the folder is the gate's, so the
   * path is present ONLY for a gate (node) admin and absent for every member.
   */
  workingDir?: string;
  /**
   * W11: the space's own project entity for this folder, when the read was
   * made in a space (`projects.list?spaceId=`, `projects.get` by a member).
   */
  projectEntityId?: EntityId | null;
  spaceId?: SpaceId | null;
  trust: ProjectTrustLevel;
  defaults: ProjectDefaults;
  /** Migration/remediation state for the 16-active-link cap. */
  linkFrozen?: boolean;
  activeLinkCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** POST /v2/projects — workspace-scoped (node-level), then linked to spaces. */
export interface ProjectCreateInput extends CommandContext {
  name: string;
  workingDir: string;
  repoUrl?: string | null;
  /** Defaults to 'untrusted' — trust is an explicit grant. */
  trust?: ProjectTrustLevel;
  defaults?: ProjectDefaults;
  /**
   * Create `workingDir` when it is one missing child beneath an allowed,
   * existing project-browse directory. False/absent never mutates the
   * filesystem; it only records the supplied path, preserving the original
   * projects.create contract for CLI and migration callers.
   */
  ensureWorkingDir?: boolean;
}

// --- browser-originated project folder upload ------------------------------

/** Frozen deployment-independent ceilings carried by every folder grant. */
export const PROJECT_FOLDER_UPLOAD_MAX_FILES = 1_000;
export const PROJECT_FOLDER_UPLOAD_MAX_DIRECTORIES = 2_000;
export const PROJECT_FOLDER_UPLOAD_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const PROJECT_FOLDER_UPLOAD_MAX_PATH_BYTES = 1_024;

/**
 * A source entry selected in the browser. `relativePath` always uses `/` and
 * is relative to the selected folder; an absolute client path has no field in
 * this contract. Hidden names are ordinary names. Symlinks have no member in
 * this union and are therefore rejected rather than dereferenced.
 */
export type ProjectFolderUploadEntry =
  | {
      kind: 'directory';
      relativePath: string;
    }
  | {
      kind: 'file';
      relativePath: string;
      sizeBytes: number;
      checksumSha256: string;
      mime: string;
    };

/** POST /v2/spaces/:spaceId/project-folder-uploads */
export interface ProjectFolderUploadInitInput extends CommandContext {
  clientMutationId: string;
  projectName: string;
  /** Absolute path selected from the SERVER directory browser. */
  destinationParent: string;
  /** One new child name beneath destinationParent, never a path. */
  rootName: string;
  /** Off by default: importing bytes does not imply execution trust. */
  trust?: ProjectTrustLevel;
  /**
   * 'create' (default) reserves a NEW root and refuses an existing one.
   * 'merge' re-uploads into an EXISTING root (R8): matching paths are
   * replaced, new paths added, and the result reports `replacedCount`.
   */
  mode?: 'create' | 'merge';
  entries: ProjectFolderUploadEntry[];
}

export interface ProjectFolderUploadFileGrant extends FileUploadGrant {
  relativePath: string;
}

export interface ProjectFolderUploadGrant {
  folderUploadId: string;
  expiresAt: string;
  maxFiles: number;
  maxDirectories: number;
  maxTotalBytes: number;
  maxPathBytes: number;
  files: ProjectFolderUploadFileGrant[];
}

export interface ProjectFolderUploadCompleteInput extends CommandContext {
  clientMutationId: string;
}

export interface ProjectFolderUploadAbortInput extends CommandContext {
  clientMutationId: string;
}

/** Confirmation returned after the root exists and its project is linked. */
export interface ProjectFolderUploadResult {
  folderUploadId: string;
  spaceId: SpaceId;
  project: ProjectResource;
  rootName: string;
  fileCount: number;
  directoryCount: number;
  totalBytes: number;
  /** Files that already existed and were replaced in place (R8; 0 for mode 'create'). */
  replacedCount: number;
}

/** One local branch in a project's working directory. */
export interface ProjectBranch {
  name: string;
  /** Tip commit oid. */
  head: string;
  /** Tip commit date, ISO-8601. */
  lastCommitAt: string;
  subject: string;
  /** Configured upstream (`origin/feat/x`), or null when there is none. */
  upstream: string | null;
  /** Commits on this branch that the default branch does not have. */
  ahead: number;
  /** Commits on the default branch that this branch does not have. */
  behind: number;
  isDefault: boolean;
  /** Checked out in the project's working directory right now. */
  isCurrent: boolean;
  /** `ahead === 0` — the default branch already contains all of it. */
  merged: boolean;
  /** No commit newer than `staleAfterDays`. */
  stale: boolean;
}

/**
 * GET /v2/projects/:projectId/branches — branch topology for a project's
 * working directory, read with argv-only git. A READ: nothing here checks
 * anything out or writes a ref.
 *
 * `defaultBranchSource` ships WITH `defaultBranch` because `main` is a
 * convention, not a rule. A consumer rendering "12 behind main" needs to know
 * whether the trunk came from the remote's own HEAD or was guessed from
 * whatever happened to be checked out.
 */
export interface ProjectBranchTopology {
  projectId: ProjectId;
  /** Gate (node) admins only (W11); absent for members. */
  workingDir?: string;
  defaultBranch: string;
  defaultBranchSource: 'origin_head' | 'local_conventional' | 'current_branch';
  branches: ProjectBranch[];
  /** True when the branch cap cut the list short — the read is bounded. */
  truncated: boolean;
  staleAfterDays: number;
}

/**
 * The tm8 work session a commit's `authored_from` provenance edge names
 * (082's `record_session_commit` mints the edge; this type is the read side).
 *
 * ABSENT FACTS ARE ABSENT CLAIMS: consumers receive `null` when no edge
 * exists — the commit was not made by a tm8 session, and nothing here is ever
 * inferred from an author-name or timestamp match.
 */
export interface CommitSessionAttribution {
  /** The commit-mirror entity the sha resolved to. */
  commitEntityId: string;
  sessionId: EntityId;
  sessionTitle: string;
  agentTool: string | null;
  /** The teammate the session was spawned as, when the graph names one. */
  teamMemberId: string | null;
  teamMemberName: string | null;
}

/** One revision of a path, with its provenance join. */
export interface ProjectFileRevision {
  /** Full commit oid. */
  oid: string;
  author: string;
  authorEmail: string;
  /** Committer date, ISO-8601. */
  committedAt: string;
  subject: string;
  /** Lines added for this path at this revision; null for binary. */
  additions: number | null;
  deletions: number | null;
  /** The path AT that revision — history follows renames. */
  path: string;
  /** `authored_from` join; null = no tm8 session recorded this commit. */
  session: CommitSessionAttribution | null;
}

/**
 * GET /v2/projects/:projectId/file-history?path= — the revisions of one path
 * in the project's working directory, argv-only git, path from the QUERY but
 * the directory always from the project row (the branches read's law).
 */
/** The patch one selected revision applied to the path, byte-capped honestly. */
export interface ProjectRevisionDiff {
  oid: string;
  diff: string;
  truncated: boolean;
}

export interface ProjectFileHistory {
  projectId: ProjectId;
  /** Gate (node) admins only (W11); absent for members. */
  workingDir?: string;
  path: string;
  revisions: ProjectFileRevision[];
  /** True when the revision cap cut the walk short — the read is bounded. */
  truncated: boolean;
  /** Present only when the request named a `?diffOid=`; null otherwise. */
  diff: ProjectRevisionDiff | null;
}

/** A contiguous run of lines last touched by one commit. */
export interface ProjectBlameHunk {
  /** Full commit oid; the all-zero oid marks not-yet-committed lines. */
  oid: string;
  /** 1-based first line in the CURRENT file. */
  startLine: number;
  lineCount: number;
  author: string;
  /** ISO-8601; empty for uncommitted lines. */
  committedAt: string;
  summary: string;
  uncommitted: boolean;
  /** `authored_from` join; null = no tm8 session recorded this commit. */
  session: CommitSessionAttribution | null;
}

/**
 * GET /v2/projects/:projectId/blame?path= — working-tree blame of one path,
 * line-ranges grouped into hunks, each joined to the session provenance graph.
 *
 * Bounded: `blamedLines` ≤ the line cap; `totalLines` is MEASURED, so a cut
 * can say exactly how many lines it holds back (`totalLines - blamedLines`).
 * The cap bounds rendering, never disclosure.
 */
export interface ProjectFileBlame {
  projectId: ProjectId;
  /** Gate (node) admins only (W11); absent for members. */
  workingDir?: string;
  path: string;
  hunks: ProjectBlameHunk[];
  blamedLines: number;
  totalLines: number;
  truncated: boolean;
}

/** One selectable child in the node-local project directory browser. */
export interface ProjectDirectoryEntry {
  name: string;
  path: string;
}

/**
 * GET /v2/project-directories — a bounded, root-confined view of directories
 * on the tm8 node. Files are deliberately absent: this is a project-root
 * picker, not a general filesystem API.
 */
export interface ProjectDirectoryListing {
  roots: string[];
  path: string;
  parentPath: string | null;
  separator: '/' | '\\';
  directories: ProjectDirectoryEntry[];
  truncated: boolean;
}

/** One readable regular file inside a connected project's working directory. */
export interface ProjectFileEntry {
  name: string;
  path: string;
  sizeBytes: number;
  modifiedAt: string;
  /** Extension-derived; `application/octet-stream` when nothing is recognised. */
  mime: string;
  /** False when the file exceeds the deployment's per-blob ceiling. */
  attachable: boolean;
}

/**
 * GET /v2/projects/:projectId/files — a bounded view of ONE directory inside a
 * connected project's working directory. Unlike `projects.directories.list`
 * this is confined to a single project rather than to `TM8_PROJECT_ROOTS` at
 * large, and it does list files, because attaching one is the point.
 */
export interface ProjectFileListing {
  projectId: string;
  workingDir: string;
  path: string;
  /** Null at the working directory itself — the browser cannot walk above it. */
  parentPath: string | null;
  separator: '/' | '\\';
  directories: ProjectDirectoryEntry[];
  files: ProjectFileEntry[];
  truncated: boolean;
  /** The effective per-blob ceiling, so a picker can explain a refusal. */
  maxSizeBytes: number;
}

/**
 * POST /v2/projects/:projectId/files/attach — read one node-local file out of
 * a connected project folder and record it as a `file` entity, optionally
 * attached to targets. The bytes never travel through the browser: a browser
 * file input cannot name an absolute path, so a connected folder can only be
 * read by the node that holds it. The result is the same `CommandResult` as
 * `files.uploadComplete`, because this drives that same upload ledger.
 */
export interface ProjectFileAttachInput extends CommandContext {
  clientMutationId: string;
  spaceId: SpaceId;
  /** Absolute path of a regular file inside the project's working directory. */
  path: string;
  /** Overrides the on-disk basename as the file entity's name. */
  name?: string;
  /** Overrides the extension-derived MIME type. */
  mime?: string;
  /** Finalized `file -> attached_to -> target` edges, as in files.uploadComplete. */
  targets?: EntityId[];
}

/**
 * GET /v2/projects/:projectId/files/content?path=… — one file out of a
 * connected project folder, inline. This is a READ for a viewer, distinct from
 * `projects.files.attach`: nothing is copied into the Space and no entity is
 * minted. The inline ceiling is deliberately smaller than the attach ceiling —
 * a viewer never needs a whole blob buffered into a JSON body.
 */
export interface ProjectFileReadResult {
  projectId: string;
  /** Canonical path — what was actually opened, after symlink resolution. */
  path: string;
  name: string;
  /**
   * Extension-derived, with `text/html` and `image/svg+xml` reported as
   * `text/plain`: an inline read must never hand a UI a type it would render
   * as active content.
   */
  mime: string;
  sizeBytes: number;
  /** `utf8` when the bytes decode cleanly as text; `base64` otherwise. */
  encoding: 'utf8' | 'base64';
  content: string;
  /** True when `sizeBytes` exceeded the inline ceiling and `content` is a prefix. */
  truncated: boolean;
}


/** The wrapper returned by spaces.create after its default member/channel saga. */
export interface CreateSpaceResult {
  space: SpaceSummary;
  memberId: EntityId;
  defaultChannelId: EntityId;
}

/** PATCH /v2/projects/:projectId */
export interface ProjectUpdateInput extends CommandContext {
  name?: string;
  workingDir?: string;
  repoUrl?: string | null;
  trust?: ProjectTrustLevel;
  defaults?: ProjectDefaults;
}

/**
 * POST /v2/spaces/:spaceId/projects — link (M2M); unlink is the DELETE binding.
 * Decision 29: a folder already granted to another space is refused ("this
 * folder belongs to another space") except on a loopback-only `single` node.
 */
export interface ProjectLinkInput extends CommandContext {
  projectId: ProjectId;
}

// --- W11 (migration 234): space-owned projects over gate-owned folders -------
//
// A FOLDER (the `projects` row: path, trust, repo_url) is the gate's; a gate
// admin grants it to exactly ONE space. The space's PROJECT is an entity of
// that space (kind `project`) that references the grant and never carries the
// path.

/** One project of a space, as any member of it reads it. Never a path. */
export interface SpaceProject {
  /** The space's project entity id. */
  id: EntityId;
  spaceId: SpaceId;
  /** The granted folder (`projects.id`), the id spawn and chats still key on. */
  folderId: ProjectId;
  name: string;
  repoUrl?: string | null;
  trust: ProjectTrustLevel;
  defaults: ProjectDefaults;
  materializedVersion: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * POST /v2/spaces/:spaceId/projects/create — a space admin names the space's
 * project. Exactly one of:
 *   - `folderId`: a folder already granted to the space;
 *   - `workingDir`: a folder on the node, registered and granted in the same
 *     step (migration 326). For a space admin who is not a node admin the path
 *     must lie inside an explicitly configured `TM8_PROJECT_ROOTS`.
 */
/**
 * `spaces.projects.create`. Three shapes: `folderId` names the project on a
 * folder already granted to the Space; `workingDir` registers that folder (a
 * leading `~/` is the node's home); NEITHER registers the home default
 * `~/<projectDirName(name)>`, creating it when missing (`project-home.ts`).
 */
export interface SpaceProjectCreateInput extends CommandContext {
  folderId?: ProjectId;
  workingDir?: string;
  /** With `workingDir`: create it when it is one missing child of an allowed directory. */
  ensureWorkingDir?: boolean;
  /** Without `folderId`. Only a node admin may register a folder `trusted`. */
  trust?: ProjectTrustLevel;
  /** Defaults to the folder's name; required without `folderId`. */
  name?: string;
}

/** POST /v2/spaces/:spaceId/projects/clone — clone a GitHub repository onto the node as a job. */
export interface ProjectCloneInput extends CommandContext {
  /** `https://github.com/owner/repo(.git)`, `github.com/owner/repo` or `owner/repo`. Never with credentials in it. */
  repoUrl: string;
  /** An existing directory inside the caller's allowed project roots. */
  destinationParent: string;
  /** The one new directory created beneath `destinationParent`; defaults to the repository name. */
  directoryName?: string;
  /** The space's project name; defaults to the repository name. */
  name?: string;
  /** Check out this branch instead of the remote's default. */
  branch?: string;
  /** Only a node admin may register the clone `trusted`. */
  trust?: ProjectTrustLevel;
}

export type ProjectCloneJobStatus = 'queued' | 'cloning' | 'registering' | 'succeeded' | 'failed';

/** Whose GitHub credential the clone used: the caller's, the space's, the node's, or none (public). */
export type ProjectCloneCredentialSource = 'member' | 'space' | 'node' | 'none';

export interface ProjectCloneJob {
  id: string;
  spaceId: SpaceId;
  /** The normalized remote recorded on the project; never carries a credential. */
  repoUrl: string;
  directoryName: string;
  /** Present only for a gate (node) admin, as with every folder path. */
  workingDir?: string;
  status: ProjectCloneJobStatus;
  credentialSource: ProjectCloneCredentialSource | null;
  /** The branch checked out from the remote's HEAD, once the clone has landed. */
  defaultBranch: string | null;
  /** The space's project, once `succeeded`. */
  project: SpaceProject | null;
  /** Why it `failed`; credential material is redacted before it is stored. */
  error: { code: string; message: string } | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

/** One repository the caller's GitHub login can reach (`github.repos.list`). */
export interface GitHubRepoSummary {
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  description: string | null;
  defaultBranch: string;
  cloneUrl: string;
  htmlUrl: string;
  pushedAt: string | null;
}

/**
 * `github.repos.list`: read with the caller's own Agent-logins GitHub token,
 * never the node's. `connected: false` means the caller has no GitHub login.
 */
export interface GitHubReposListResult {
  connected: boolean;
  login: string | null;
  repos: GitHubRepoSummary[];
  /** True when the listing stopped at the server's page cap. */
  truncated: boolean;
}

export interface GateFolderGrant {
  spaceId: SpaceId;
  spaceName: string;
  /** The space's project entity for this folder (null if not materialized). */
  projectId: EntityId | null;
  grantedBy: string | null;
  grantedAt: string;
}

/** A folder on this server, as a gate (node) admin reads it. */
export interface GateFolder {
  id: ProjectId;
  name: string;
  workingDir: string;
  repoUrl?: string | null;
  trust: ProjectTrustLevel;
  defaults: ProjectDefaults;
  /** One entry normally; two or more only on folders linked twice before 234. */
  grants: GateFolderGrant[];
  createdAt: string;
  updatedAt: string;
}

/** POST /v2/gate/folders — register a folder (inside TM8_PROJECT_ROOTS), optionally granting it to one space. */
export interface GateFolderCreateInput extends CommandContext {
  name: string;
  workingDir: string;
  repoUrl?: string | null;
  trust?: ProjectTrustLevel;
  defaults?: ProjectDefaults;
  /** Grant the folder to this space in the same step. */
  spaceId?: SpaceId;
  /** Create `workingDir` when it is one missing child beneath an allowed directory. */
  ensureWorkingDir?: boolean;
}

export interface GateFolderCreateResult {
  folder: GateFolder;
  created: boolean;
}

export interface CorrectProjectAssociationInput {
  clientMutationId: string;
  projectId: ProjectId;
  expectedArtifactVersion: number;
}

export interface EdgeCorrectionResult {
  artifactId: EntityId;
  projectId: ProjectId;
  outcome: 'removed' | 'demoted' | 'unchanged';
  edge: EdgeView | null;
}

/**
 * Publicly supported spawn targets.
 *
 * Intent in, never paths (worktree design §7.1): no variant carries a `path`,
 * and `baseRef` is a SYMBOLIC ref the server resolves and validates. A client
 * cannot supply a commit OID either — that would let it pin a commit the server
 * never checked against the repository.
 *
 * `worktree` was absent from this union for as long as the node could not
 * create one, and this type was the only thing holding that line (§7.4's third
 * prohibition: the database would have accepted it). It is present now because
 * the manager, the provisioning saga and the reconciler landed together, which
 * is the condition §7.4 names.
 */
export type SpawnWorkdir =
  | { mode: 'project' }
  | { mode: 'scratch' }
  | { mode: 'worktree'; baseRef?: string };

/** Provider-neutral launch controls. The execution layer maps these to each
 * agent CLI's native flags; keeping them typed here prevents a UI choice from
 * being displayed but silently discarded at the facade boundary. */
export type LaunchReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
/**
 * `auto` is the posture a session gets when the request names none — the agent
 * runs what it judges safe and escalates the rest. It is listed here so a caller
 * can PIN it (the omitted-field default is resolved by the execution layer, and
 * a client that wants the posture on the record rather than inherited says so).
 */
export type LaunchAccessMode = 'safe' | 'acceptEdits' | 'auto' | 'plan' | 'fullAccess';
/**
 * `space` (design 01a0cfa8 §4) launches on a credential the SPACE holds, which
 * any member may use (D3). It is resolved server-side against the caller's own
 * membership at spawn and again at resume. A client names at most a space
 * credential's id (`spaceCredentialIds`), never an account (I1).
 */
export type LaunchCredentialSource = 'member' | 'space' | 'node';
/**
 * Which credentials a launch may pick a SOURCE for (member's vs the node's).
 *
 * Defined FROM `CredentialProviderName` rather than restating it. It was a
 * restated union and it drifted exactly as you would expect: it still read
 * three providers after the credential set grew to five, so a launch could not
 * express a Gemini choice the credentials screen had already offered. An alias
 * cannot drift.
 */
export type LaunchCredentialProvider = CredentialProviderName;
export type LaunchCredentialSources = Partial<Record<LaunchCredentialProvider, LaunchCredentialSource>>;
/** Providers a SPACE can hold a credential for (206 `space_credentials.provider`). */
export type SpaceCredentialProvider = 'anthropic' | 'openai' | 'github';
/**
 * A pinned space credential per provider (D6a). Meaningful only where the SAME
 * request sets that provider's source to `space`; an id with any other source
 * is refused rather than ignored. Absent means the space's current default.
 */
export type LaunchSpaceCredentialIds = Partial<Record<SpaceCredentialProvider, EntityId>>;

// --- execution.* operation family (R16) ------------------------------------

/**
 * execution.spawn — the only way a `work_session` is born. The server-side
 * SpawnService (R27) reads the graph through this contract, creates the
 * work_session entity + `working_on` edges + manifest in one transaction, and
 * emits the spawn request to the server-hosted PTY (AM-1: server PTY is the
 * ONLY spawn path — there is no desktop shell). Result: `CommandResult` whose
 * `entity` is the new work_session detail.
 *
 * Governance minimums (AM-2 §4):
 * - The server enforces a session concurrency cap (per node and per space);
 *   a spawn over the cap is refused with `429 limit_exceeded` (retryable
 *   once a session exits) — never queued silently.
 * - `execution.terminate` is THE cancellation path — there is no separate
 *   cancel operation.
 * - Every `execution.*` command is recorded in the command_ledger like any
 *   other mutation — the ledger is the execution audit trail.
 */
/**
 * One count ceiling per `SpawnSelection` group (design 01a0d348 §10 Q5.7).
 * It equals Ask Jev's candidate pool (`CANDIDATE_LIMIT`, which is defined
 * from this), because nothing outside that pool can be ticked on the launch
 * sheet. It is a safety ceiling, not the selection rule: the byte budget is
 * the real limit, so a selection that fits its budget is never refused by a
 * count.
 */
export const SPAWN_SELECTION_GROUP_LIMIT = 240;

/** The `SpawnSelection` groups: each one is either absent (defaults) or an exact set. */
export type SpawnSelectionGroup = 'memories' | 'skills' | 'references';

/**
 * Why a launch left a selection group to its defaults (design 01a0d348 §5.2).
 * `jev-failed` / `jev-pending`: Ask Jev's group failed or had not answered;
 * `not-asked`: the launch sheet never asked; `cli`: `tm8 session spawn`,
 * including the dispatcher. Client-supplied and audit-only: it is recorded in
 * `manifest.context.groups` and never changes what the session loads.
 */
export type SpawnSelectionDefaultReason = 'jev-failed' | 'jev-pending' | 'not-asked' | 'cli';

/** Entity kinds `SpawnSelection.referenceIds` may name. */
export const SPAWN_SELECTION_REFERENCE_KINDS = ['doc', 'artifact', 'drawing', 'file', 'task'] as const;
export type SpawnSelectionReferenceKind = (typeof SPAWN_SELECTION_REFERENCE_KINDS)[number];

/**
 * `execution.spawn.selection` — the exact sets a session carries (design
 * 01a0d348 §5.1). Every group is optional: an ABSENT group means that group's
 * edge-driven defaults, a PRESENT group is the exact set, and every default it
 * leaves out is recorded as `not-selected`. At least one group is required.
 * Each group holds at most `SPAWN_SELECTION_GROUP_LIMIT` ids. Selection never
 * writes edges.
 */
export interface SpawnSelection {
  /** Memory entities, same space. Replaces the teammate's and tasks' `remembers` sets. */
  memoryIds?: EntityId[];
  /** Skill entities, same space. Replaces the equipped skills. */
  skillIds?: EntityId[];
  /**
   * Docs, artifacts, drawings, files and tasks, same space. Replaces the spawn
   * tasks' `attached_to` / `relates_to` references and file attachments.
   */
  referenceIds?: EntityId[];
  /**
   * Teammates, same space (launch card v3, Decision 7): rendered as the
   * `teammates` group of `<context_index>` — the group a dispatcher uses for
   * its roster — budgeted by `contextBudgets.teammates`. Replaces the tasks'
   * linked teammates. Only `team_member` entities the caller can read: a
   * readable non-teammate is `invalid_input` (`details.reason:
   * 'teammate_kind_not_allowed'`), a missing or unreadable id `not_found`,
   * both naming the ids in `details.ids`; a resume leaves such an id out,
   * recorded `unavailable` in the launch record, never refusing. The
   * launch teammate itself is removed silently, never refused. IGNORED by a
   * dispatcher launch, whose teammates group stays its full roster; the
   * launch record says so (`manifest.context.groups.teammates.reason:
   * 'dispatcher-roster'`, `ignored`).
   */
  teammateIds?: EntityId[];
}

/** A claude-code lane's harness surface — see `ExecutionSpawnInput.harnessSurface`. */
export type LaunchHarnessSurface = 'minimal' | 'inherit';

export interface ExecutionSpawnInput extends CommandContext {
  mcpSelections?: McpSelection[];
  clientMutationId: string;
  spaceId: SpaceId;
  /** The persona to run; authorization resolves through its owner (T-L7). */
  teamMemberId: EntityId;
  /**
   * The work_session issuing this spawn. The server persists it as the new
   * session entity's homogeneous `parentId`, which is the spawn tree's source
   * of truth. Human-launched sessions omit it and remain roots.
   */
  parentSessionId?: EntityId;
  /** Tasks the session works on — become `working_on` edges. */
  taskIds?: EntityId[];
  /** Direct story anchor, exclusive with taskIds, newTask and forceNewTask. Creates no task. */
  storyId?: EntityId;
  /**
   * What the session is ABOUT: written as `session -[about]-> aboutEntityId`
   * in the spawn transaction, after checking the caller can read it. Only an
   * edge written at spawn binds the session to it (e.g. a craft's workspace,
   * Craft doc 01a1255d §4); one added later binds nothing.
   */
  aboutEntityId?: EntityId;
  /**
   * When a `taskIds` entry is a non-task entity, mint a NEW derived task for
   * it even when an open one exists — the "start a different piece of work
   * here" gesture. Ignored for ids that already name tasks (the 064 fast
   * path). Default false = reuse the one open derivation.
   */
  forceNewTask?: boolean;
  /**
   * Create the task this session works on IN THE SAME REQUEST (launch v3 gap
   * 4). Exclusive with `taskIds` and `forceNewTask` — otherwise `invalid_input`
   * with `details.reason = 'new_task_conflict'`. The task is created with
   * assignee = `teamMemberId`, project = `projectId` (when given), status
   * `working`, in the same transaction as the spawn's ledger entry: a refused
   * spawn leaves no task, and a retry with the same `clientMutationId` replays
   * the same task and the same session. Its id comes back as `createdTaskId`.
   * `title` is trimmed, 1..200 chars.
   */
  newTask?: ExecutionNewTask;
  /**
   * AM-2 §1: typed project reference (replaces the untyped `projectRef`).
   * The project must be linked to `spaceId` and pass its trust gate.
   * Omitted/null = a projectless scratch session in a server-managed temp dir.
   */
  projectId?: ProjectId | null;
  /** Working-directory semantics; default `{ mode: 'project' }`. */
  workdir?: SpawnWorkdir;
  /** Explicit consent carrier for untrusted Projects and scratch roots. */
  confirmUntrusted?: true;
  /** Optional active profile override; human-principal authorization is server-owned. */
  interactionProfileId?: EntityId;
  mode?: 'worker' | 'coordinator' | 'coordinated-worker' | 'coordinated-coordinator' | 'dispatcher';
  model?: string | null;
  agentTool?: string | null;
  reasoningEffort?: LaunchReasoningEffort;
  accessMode?: LaunchAccessMode;
  /** Independent source selection per vendor. An absent key means auto. */
  credentialSources?: LaunchCredentialSources;
  /**
   * Backward-compatible global source used only when a provider-specific key
   * is absent. New clients should send `credentialSources`.
   * @deprecated
   */
  credentialSource?: LaunchCredentialSource;
  /** Pin a specific space credential per provider; see `LaunchSpaceCredentialIds`. */
  spaceCredentialIds?: LaunchSpaceCredentialIds;
  title?: string;
  /** Extra prompt context appended to the composed manifest. */
  promptExtra?: string | null;
  /**
   * Memory entities (kind `memory`, same space) appended to the persona's
   * working set for THIS session only — a spawn-time memory hand-off. They are
   * rendered into the manifest's `agent.memory` alongside the teammate's own
   * `remembers` set; nothing is written to the graph.
   */
  memoryIds?: EntityId[];
  /**
   * The EXACT memory, skill and reference sets for this session, as ticked in
   * the launch UI (design 01a0d348 §5.1). Each group it names replaces that
   * group's defaults (the teammate's and tasks' `remembers` sets, the equipped
   * skills, the tasks' linked references); a group it omits keeps its
   * defaults; absent altogether, the launch behaves exactly as it always has.
   * A selected entity that is not a default rides this session only — no
   * edges are written — and a default left unticked is audited as
   * `not-selected`.
   *
   * Refused together with `memoryIds` (`invalid_input`), so a spawn field has
   * only one meaning: `memoryIds` ADDS to the working set, `selection` IS it.
   */
  selection?: SpawnSelection;
  /**
   * Why each group this launch does NOT select was left to its defaults, for
   * the `manifest.context.groups` audit (design 01a0d348 §5.2). Audit-only:
   * it never changes what loads. A reason for a group `selection` names is
   * refused (`invalid_input`). Absent groups record `no-selection`.
   */
  selectionReasons?: Partial<Record<SpawnSelectionGroup, SpawnSelectionDefaultReason>>;
  /**
   * This launch's override of the pinned profile's `contextBudgets` (design
   * 01a0d348 §10 Q5.4, the launch sheet's meter): each key replaces the
   * profile's (else the node default) for this session only. Lenient: budgets
   * that cannot fit the prompt are recorded with a warning, never refused, and
   * the launch trim still bounds the prompt. Recorded as
   * `manifest.launch.contextBudgets` (resume replays it) and
   * `manifest.context.budgets.launch`.
   */
  contextBudgets?: import('./context-budgets.js').ContextBudgets;
  /**
   * The Ask Jev run (`launch.suggest` `runId`) that informed this launch.
   * After a successful spawn the server links `jev_runs.session_id` and writes
   * `launch.jevRunId` on the manifest. Execution passes it through and never
   * interprets it; spawn never calls Jev.
   */
  jevRunId?: EntityId;
  /**
   * This launch's harness surface for a claude-code lane, chosen in the launch
   * UI's ··· menu: `minimal` (lean — no claude.ai connectors, only chosen
   * plugins) or `inherit` (everything the account has installed). Outranks the
   * teammate's `capabilities.launch.harnessSurface` and the node's
   * `TM8_HARNESS_SURFACE`; absent means the teammate/node default. Recorded as
   * `launch.harnessChoice`, so resume and child sessions keep it. Ignored for
   * every other tool.
   */
  harnessSurface?: LaunchHarnessSurface;
  /**
   * The plugins a lean launch keeps, `<name>@<marketplace>` or a bare name —
   * REPLACES the teammate's `capabilities.launch.plugins` for this launch
   * (plugins of equipped plugin skills stay on regardless). Absent means the
   * teammate's list. Since F3 (design 01a0d348 §3.5) the launch composer sends
   * a picked plugin that has skill entities as those skills in
   * `selection.skillIds` instead, so this carries MCP-only plugins, or the whole
   * pick when the composer cannot name the plugin's skills.
   */
  plugins?: string[];
  /**
   * Connectors of the caller's OWN claude.ai account this session may use
   * (`launch.claudeConnectors` lists them). Absent: none, as always. The
   * session gets exactly these and acts with the caller's account, so only a
   * person names them, and only for a claude-code session on their own Claude
   * login (or the node's, for its admin); anything else is refused. Recorded as
   * `launch.harnessChoice.claudeConnectors`; a resume by the same person keeps
   * them, a child session never gets them.
   */
  claudeConnectors?: import('./claude-connectors.js').ClaudeConnectorPick[];
  /**
   * The terminal geometry the client has measured for the pane this session
   * will be shown in, so the PTY BOOTS at the real width instead of the 80x24
   * default. Load-bearing, not cosmetic: a full-screen agent TUI lays its
   * entire frame out for the width it is given at startup, and the browser can
   * only correct that afterwards via a resize round trip — which the PTY socket
   * suppresses when the fitted size happens to match what it already has,
   * leaving the 80-column frame frozen on screen until a human resizes the
   * window. Omitted (a headless or non-visual caller) keeps the 80x24 default.
   */
  cols?: number;
  rows?: number;
}

/** `execution.spawn.newTask` — see `ExecutionSpawnInput.newTask`. */
export interface ExecutionNewTask {
  /** Trimmed, 1..200 chars. */
  title: string;
}

/** Upper bound on `newTask.title` (after trimming) on spawn and dispatch. */
export const EXECUTION_NEW_TASK_TITLE_MAX = 200;

/**
 * What `execution.spawn` answers with: the usual command result, plus the id
 * of the task it created when the request carried `newTask`.
 */
export interface ExecutionSpawnResult extends CommandResult {
  /** Present only when the request carried `newTask`. */
  createdTaskId?: EntityId;
  /**
   * What the new session actually launched with — the RESOLVED posture, not
   * an echo of the request, which may name none of it. ABSENT AT ADMISSION
   * (404): `execution.spawn` answers before the boot resolves the credentials,
   * so a current server never carries it here. Read it from `execution.launch`
   * (`SessionLaunchRecord.launch`) once the session's manifest is recorded —
   * by the time it is `running`. Only a server older than admission answers
   * with it.
   */
  launch?: ExecutionSpawnLaunch;
  /** Where this request's time went, phase by phase. Absent from a server that predates it. */
  timings?: ExecutionSpawnTimings;
}

/**
 * The wall clock of one `execution.spawn`, in milliseconds. DIAGNOSTIC ONLY:
 * the phase names are the server's internal steps and change when those
 * steps do, so nothing may branch on them. Phases that ran concurrently
 * overlap and need not sum to `totalMs`.
 */
export interface ExecutionSpawnTimings {
  totalMs: number;
  phases: Record<string, number>;
}

/**
 * Which link of the launch precedence chain chose the access mode:
 * `requested` (this request named it), `env` (the node's
 * `TM8_PERMISSION_MODE`), `inherited` (the parent session's posture),
 * `persona` (the teammate's default), `default` (built-in) or `dispatcher`
 * (a dispatcher always runs `fullAccess`).
 */
export type SpawnAccessModeSource = 'requested' | 'env' | 'inherited' | 'persona' | 'default' | 'dispatcher';

/** How a space credential was picked: the request's pin, the launcher's own default, or the space default. */
export type SpawnSpaceCredentialPick = 'pinned' | 'my_default' | 'space_default';

/** One provider's effective credential source. Ids only — never a secret. */
export interface ExecutionSpawnCredential {
  provider: CredentialProviderName;
  source: LaunchCredentialSource;
  /** The space credential used; present only when `source` is `space`. */
  spaceCredentialId?: EntityId;
  /** How that space credential was chosen, when the spawn path recorded it. */
  spacePick?: SpawnSpaceCredentialPick;
}

/** The resolved launch facts `execution.spawn` answers with. */
export interface ExecutionSpawnLaunch {
  accessMode: LaunchAccessMode;
  accessModeSource: SpawnAccessModeSource;
  /** Null for a root spawn. */
  parentSessionId: EntityId | null;
  /** One row per provider the launch resolved, ordered by provider. */
  credentials: ExecutionSpawnCredential[];
}

/**
 * execution.terminal.start — POST /v2/execution/terminal (101).
 *
 * A VANILLA TERMINAL: the shell you get without `claude-code` or `codex` in
 * front of it. It mints a `work_session` with `sessionKind: 'shell'` and
 * `agentTool: null`, and starts a PTY on the node's login shell.
 *
 * WHY THIS IS NOT `execution.spawn` WITH A NULL `agentTool`. Spawn's whole body
 * is agent setup: it REQUIRES a `teamMemberId` and authorizes through the
 * persona, composes a manifest and two prompts, mints a `TM8_AGENT_TOKEN`,
 * resolves and pins an interaction profile, runs the workspace-trust probes and
 * charges the node's agent concurrency cap. A vanilla terminal wants none of
 * it, and there is no persona to authorize through. Threading a
 * `skipEverything` flag through that path would leave every one of those steps
 * one wrong branch away from running for a session that has no agent — which is
 * at best wasted work and at worst a spurious trust prompt. So this is its own
 * small door, exactly as `credentials.loginSessions.start` is.
 *
 * WHAT IT DELIBERATELY DOES NOT ACCEPT: a command, an argv, or any flags. The
 * PTY runs as the tm8 OS user; a client-supplied command there is remote code
 * execution with a pleasant user interface. The shell is resolved server-side
 * and the caller cannot influence it — the absence of the field is the control,
 * because a field that does not exist cannot be forwarded by a later refactor.
 * This mirrors `CredentialLaunchRequest`, and for the same reason.
 */
export interface ExecutionTerminalStartInput extends CommandContext {
  clientMutationId: string;
  spaceId: SpaceId;
  /**
   * The project whose root the shell opens in. Omitted/null = a projectless
   * scratch directory the server owns, the same fallback `execution.spawn`
   * takes.
   *
   * ALWAYS THE PROJECT ROOT, NEVER A PROVISIONED WORKTREE. A worktree exists so
   * concurrent AGENTS do not collide on one checkout; a human opening a
   * terminal means the directory they named, and silently landing them in
   * `…/worktrees/<uuid>` would be answering a question they did not ask.
   */
  projectId?: ProjectId | null;
  /** Explicit consent carrier for untrusted Projects, as spawn's is. */
  confirmUntrusted?: true;
  /** Defaults to a server-composed title; never the shell's path. */
  title?: string;
  /** Initial terminal geometry. Advisory — the client resizes on attach. */
  cols?: number;
  rows?: number;
}

/**
 * execution.dispatch — POST /v2/execution/dispatch (DESIGN §4.3, D2/D4).
 *
 * Route `subjectId` to the space's resident dispatcher, which picks the
 * teammate and the memories and then spawns. Deliberately carries NO launch
 * configuration: the moment a caller can name the teammate, it is spawning,
 * not dispatching.
 */
export interface ExecutionDispatchInput extends CommandContext {
  clientMutationId: string;
  spaceId: EntityId;
  /**
   * Any launchable entity; derived to a task server-side via 064. Exactly one
   * of `subjectId` and `newTask` — otherwise `invalid_input` with
   * `details.reason = 'new_task_conflict'`.
   */
  subjectId?: EntityId;
  /**
   * Create the task to dispatch in the same request (launch v3 gap 4). Status
   * `working`, no assignee (routing is the dispatcher's job), filed under
   * `projectId` when given — filing only, it does not steer routing. A retry
   * with the same `clientMutationId` replays the same task. The result's
   * `taskId` is the created task and `taskCreated` is true.
   */
  newTask?: ExecutionDispatchNewTask;
  /**
   * The dispatcher session to route to (launch v3 gap 5). When it is a live
   * dispatcher in this space the request goes to it; when it is no longer live
   * the server falls back exactly as without it (newest live dispatcher, else
   * start the resident one) and the result says what really happened. A
   * session that is not a dispatcher, or is in another space, is refused:
   * `invalid_input`, `details.reason = 'not_a_dispatcher'`.
   */
  dispatcherSessionId?: EntityId;
  /**
   * The kind of session the dispatcher should start for the task; carried in
   * the routing request. Default `worker`.
   */
  kind?: ExecutionDispatchKind;
  /**
   * Mint a NEW derived task for `subjectId` even when an open one exists —
   * "start a different piece of work in this thread". Without it, one open
   * derivation is reused, and SEVERAL open derivations refuse with their ids
   * so a client must name one rather than let the server guess.
   */
  forceNewTask?: boolean;
  /** Free-text steer for the dispatcher, carried in the trusted envelope. */
  note?: string;
}

/** `execution.dispatch.newTask` — see `ExecutionDispatchInput.newTask`. */
export interface ExecutionDispatchNewTask {
  /** Trimmed, 1..200 chars. */
  title: string;
  /** The project the task is filed under. Filing only, never routing. */
  projectId?: ProjectId;
}

/** `execution.dispatch.kind` — the session kind the dispatcher should start. */
export type ExecutionDispatchKind = 'worker' | 'coordinator' | 'dispatcher';

/** What `execution.dispatch` answers with — see the handler for the states. */
export interface ExecutionDispatchResult {
  /**
   * The task the subject derived to, or the task `newTask` created; the
   * dispatcher's anchor for this request.
   */
  taskId: EntityId;
  /** True when this request created `taskId` from `newTask`. */
  taskCreated: boolean;
  /** The dispatcher session the request was delivered to. */
  dispatcherSessionId: EntityId;
  /** True when this call had to spawn the dispatcher rather than reuse one. */
  dispatcherSpawned: boolean;
  /** The stored request message. Absent only if delivery was not attempted. */
  requestMessageId?: EntityId;
  /** Honest delivery outcome; `undelivered` still leaves a durable message. */
  delivery: 'delivered' | 'undelivered';
}

/**
 * One row of `execution.dispatchers`. `title` and `purpose` are UNTRUSTED text
 * (a session title and a teammate's purpose), for display only.
 */
export interface ExecutionDispatcherRow {
  sessionId: EntityId;
  teamMemberId: EntityId;
  teammateName: string;
  title: string;
  purpose: string | null;
  /** Probed against the node's PTY map, never read off `work_sessions.status`. */
  live: boolean;
  /** Requests waiting on this dispatcher; null when it is not cheap to compute. */
  queuedCount: number | null;
}

/**
 * execution.dispatchers — GET /v2/spaces/:spaceId/execution/dispatchers.
 * The space's dispatcher sessions, newest first, stopped ones included with
 * `live: false`. Membership-gated: a space the caller cannot read is
 * `not_found`.
 */
export interface ExecutionDispatchers {
  dispatchers: ExecutionDispatcherRow[];
}

/**
 * execution.prompt (R17): PTY delivery, not graph state — the message is
 * injected into the live session's PTY and marked delivered. Targets a
 * work_session entity: POST /v2/entities/:id/commands/prompt.
 */
export interface ExecutionPromptInput extends CommandContext {
  message: string;
}

/**
 * execution.terminate — POST /v2/entities/:id/commands/terminate. This IS the
 * cancellation path (AM-2 §4): graceful stop by default, `force` kills the
 * PTY. Terminations are ledgered like every execution.* command.
 */
export interface ExecutionTerminateInput extends CommandContext {
  force?: boolean;
  /**
   * Spec D1 §4.2. What terminating an OPEN session does to the work: `stop`
   * (end it without completing: claims released, outcome `stopped`) or
   * `complete` (run `execution.complete` first, then close). Omitted on an
   * open session → `stop`. A completed or stopped session needs neither —
   * terminate then only closes the process.
   */
  outcome?: 'stop' | 'complete';
  /** With `outcome: 'complete'`: the close-out message (else the latest on the anchor). */
  receiptMessageId?: string;
  /** With `outcome: 'stop'`: why ("Not needed any more"). */
  note?: string;
  /**
   * Spec D1 §5.6 "Mark lost": record that the process is gone (`failed /
   * lost`) — the ghost reaper, now, for this one session. A process fact only:
   * needs no `outcome`, and is refused (`conflict` / `process_live`) while the
   * node still holds a live process for it.
   */
  markLost?: boolean;
}

/**
 * execution.complete — POST /v2/entities/:id/commands/complete-session
 * (Spec D1 §4.1). Settles the outcome as `completed`: the claim check first
 * (`claims_open`, listing each task still working), then the receipt rule
 * (`receipt_required` / `receipt_not_on_anchor`), then every remaining claim
 * ends with `session_completed`. Then a live process closes at once as
 * `exited_clean` — after the reply when the session completes itself — unless
 * `closeProcess: false`, or the session still has live sessions it launched
 * (the auto-close job closes it later). Idempotent on an already-completed
 * session; refused on a stopped one (`session_stopped`). Completion is a
 * status marker: a later claim or a resume reopens the session.
 */
export interface ExecutionCompleteInput extends CommandContext {
  receiptMessageId?: string;
  /** Absent ⇒ close a live agent process; `false` keeps it open; `true` always closes. */
  closeProcess?: boolean;
}

/**
 * entities.commands.release — POST /v2/entities/:id/commands/release
 * (Spec D1 §6.3 R4). Ends the caller's own claim on a task with a hand-off
 * note; the task keeps its status. Inside an agent session the claim is the
 * session's.
 */
export interface ReleaseInput extends CommandContext {
  note: string;
}

/**
 * execution.resume — POST /v2/entities/:id/commands/resume. Bring a terminal
 * (`exited`/`failed`) work_session back to life by relaunching its agent
 * against the provider's OWN conversation id (`claude --resume <uuid>` /
 * `codex resume <id>`), so the agent returns with its full prior conversation.
 *
 * Everything else about the session — persona, project, tasks, model, workdir —
 * is re-read from the graph, never re-supplied by the caller: a resume is the
 * same session continuing, not a new launch with overrides. Sessions whose
 * agent tool has no resume-by-id contract (or that predate native-id capture)
 * are refused, never silently restarted fresh.
 */
export interface ExecutionResumeInput extends CommandContext {
  clientMutationId: string;
  /** Same geometry contract as `ExecutionSpawnInput` — a resume re-spawns the PTY. */
  cols?: number;
  rows?: number;
}

/**
 * execution.streams.attach (T-L10): the graph announces and authorizes; bytes
 * flow client↔home-server over the WS bridge. Returns a grant, never bytes.
 */
export interface ExecutionStreamsAttachInput extends CommandContext {
  mode: 'view' | 'drive';
}

/**
 * execution.sessions.share (187): turn one session's two dials.
 *
 * Both fields are optional and a `null`/absent field MERGES — naming only
 * `driveMode` leaves `shareMode` alone — but at least one must be present, so a
 * request that would be a no-op is a 400 rather than a silent success.
 *
 * `shareMode` is NARROWER than {@link WorkSessionShareMode} on purpose: reading
 * a session may return `'explicit'`, writing one may not. Nothing in this schema
 * consults a per-person list, so the gate treats `'explicit'` as `'space'` while
 * the badge renders "shared: explicit" — a stored row that says one thing and
 * behaves as another. It stays readable so existing rows round-trip, and stays
 * unwritable until the list it names actually exists.
 */
export interface ExecutionSessionsShareInput extends CommandContext {
  shareMode?: Exclude<WorkSessionShareMode, 'explicit'>;
  driveMode?: WorkSessionDriveMode;
  /** Optimistic concurrency against the session entity's version, when given. */
  expectedVersion?: number;
}

export interface StreamAttachGrant {
  workSessionId: EntityId;
  /** WebSocket URL to attach to (server-relative or absolute). */
  url: string;
  protocol: 'ws';
  mode: 'view' | 'drive';
  /** One-shot PTY capability, returned once and never embedded in `url`. */
  token: string;
  expiresAt: string;
}

/**
 * execution.git* — the session git rail (Git UI wave).
 *
 * The #76 verbs (checkpoint/rollback/stage/commit/merge) run argv git on the
 * machine where the CLI runs; a browser has no such machine, so these six
 * operations put the SAME verbs behind the facade, executed by the node that
 * holds the session's worktree. The worktree path is resolved server-side
 * from the graph (`in_worktree` edge → `public.worktrees` row) — no request
 * ever names a filesystem path, mirroring `execution.journal`'s discipline.
 *
 * A session without a worktree answers `available: false` with a named
 * reason, never a 500 — the UI renders that reason (DisabledWithReason),
 * because a dead panel with no explanation is the failure mode this wave
 * exists to remove.
 */
export interface ExecutionGitCheckpointInput extends CommandContext {
  /** Optional checkpoint message; the server defaults to a timestamped one. */
  message?: string;
}

export interface ExecutionGitRollbackInput extends CommandContext {
  /** Checkpoint ref: full oid, short oid, or a symbolic ref. */
  to: string;
  /**
   * Untracked files may exist in NO commit, so deleting them is the one
   * unrecoverable act in a rollback — they, and only they, gate on force.
   */
  force?: boolean;
}

export interface ExecutionGitCommitInput extends CommandContext {
  message: string;
  /** Pathspecs to stage before committing. */
  paths?: string[];
  /** Stage everything (git add -A) before committing. */
  all?: boolean;
}

/**
 * execution.gitStage — stage or UNSTAGE paths in the session's worktree.
 *
 * WHY A VERB OF ITS OWN when `execution.gitCommit` already stages what it is
 * about to commit. Because review is not commit. A reviewer moves files in and
 * out of the index while deciding what belongs in one change, and the only way
 * to do that through `gitCommit` is to commit — which is the decision they have
 * not made yet. Staging that can only be expressed by committing is not
 * staging.
 *
 * UNSTAGE IS A MIXED RESET AND NOTHING ELSE: `git reset -q HEAD -- <paths>`.
 * It moves the index back to HEAD for those paths and never touches a byte in
 * the working tree. `--hard` is absent from this verb at every layer and must
 * stay absent: rollback is the verb that discards work, it gates on `force`,
 * and it says so. An unstage that could delete an agent's edits would be the
 * same verb wearing a safer word.
 *
 * THE ANSWER IS THE POST-OPERATION STATUS, not an acknowledgement. A client
 * that repainted from its own optimistic guess would drift from the worktree
 * the moment a concurrent agent turn wrote a file, so the result carries the
 * same `files` / `dirty` shape `execution.gitStatus` returns, read AFTER the
 * index moved.
 */
export type ExecutionGitStageInput = CommandContext & {
  action: 'stage' | 'unstage';
  /** Pathspecs, each guarded (no absolute, no `..`, no leading dash). */
  paths?: string[];
  /** The whole worktree: `git add -A` / `git reset HEAD`. */
  all?: boolean;
  /**
   * PART of one file instead of all of it — `git add -p` without the prompt.
   * Mutually exclusive with `paths` and `all`; naming two scopes is a refusal,
   * not a merge, because there is no honest way to rank them.
   *
   * INDICES, NEVER PATCH TEXT. The server re-derives the diff and slices it
   * itself. A patch accepted from a client and fed to `git apply --cached` is
   * a write primitive for any path in the repository — `--cached` writes the
   * index, so such a patch would not even have to touch the working tree to
   * put content into the next commit. An index into a diff the server just
   * computed cannot express that.
   *
   * The indices are 1-based and come from `execution.gitDiff`'s `hunks`, read
   * in the scope that matches the action: `unstaged` to stage, `staged` to
   * unstage. Out of range is a refusal — never a clamp, never a partial apply.
   */
  hunks?: {
    path: string;
    /** 1-based, from the matching `gitDiff` read. Order and repeats do not matter. */
    indices: number[];
    /**
     * `hunkDigest` from that read, echoed back.
     *
     * An agent lane can write the file between render and click, and the
     * indices would still be IN RANGE while pointing at different code. The
     * digest is what turns that into a refusal instead of a wrong stage.
     * Optional so a scripted caller can opt out; a UI should always send it.
     */
    digest?: string;
  };
};

export interface SessionGitStageResult {
  sessionId: EntityId;
  worktreeId: EntityId;
  action: 'stage' | 'unstage';
  branch: string;
  /**
   * The paths git was ACTUALLY given, so a client can assert what moved.
   *
   * For `stage` that is the request. For `unstage` it can be LONGER: a staged
   * rename is one porcelain row (`path` new, `origPath` old) over two index
   * entries, and resetting only the requested half leaves a staged deletion
   * the reviewer never asked for. The server expands the rename and says so
   * here rather than echoing a request that understates what it did.
   *
   * EMPTY when `all` is true: `git add -A` and `git reset HEAD` are given no
   * pathspecs, and this field reports argv, not intent. Read `all` for that.
   */
  paths: string[];
  all: boolean;
  /** The staged half AFTER the operation — what a commit would write now. */
  staged: SessionGitFile[];
  /** Full porcelain status AFTER the operation, capped like gitStatus. */
  files: SessionGitFile[];
  filesTruncated: boolean;
  dirty: { staged: number; unstaged: number; untracked: number; total: number };
  /**
   * Present only for a hunk request. `applied` is the selection after
   * de-duplication and `total` is how many hunks the file had, so a client can
   * say "2 of 5" without a second read — and can tell a full-file result from
   * a partial one, which the porcelain alone does not distinguish.
   */
  hunkSelection?: { path: string; applied: number; total: number };
  checkedAt: string;
}

/**
 * Merge the session's BASE REF forward into the session branch. The other
 * direction (session branch → base) is deliberately absent at every layer:
 * base is checked out in the user's primary tree or nowhere, and a session
 * verb that mutates the user's checkout is prohibited — landing on base goes
 * through a PR. A content conflict is an ANSWER (status 'conflict' with the
 * conflicted paths, worktree restored clean), never an error or a stranded
 * mid-merge state.
 */
export interface ExecutionGitMergeInput extends CommandContext {
  /** Ref to merge FROM; defaults to the session's recorded base ref. */
  fromRef?: string;
  message?: string;
}

/** One changed path in a session worktree, `git status --porcelain` shaped. */
export interface SessionGitFile {
  /** Two-column XY status ("M ", " M", "??", "A ", …). */
  status: string;
  path: string;
  /** Present for renames/copies: the path the content came from. */
  origPath?: string;
}

/**
 * execution.gitStatus — GET /v2/work-sessions/:workSessionId/git/status.
 * Branch, dirty counts and ahead/behind the session's base, read live from
 * the worktree with capped file lists.
 */
export interface SessionGitStatus {
  sessionId: EntityId;
  available: boolean;
  /** Named reason when unavailable — the UI renders this, verbatim. */
  unavailableReason: 'no_worktree' | 'worktree_not_active' | 'worktree_unreadable' | null;
  worktreeId: EntityId | null;
  branch: string | null;
  /** The symbolic base ref when the session recorded one. */
  baseRef: string | null;
  /** The resolved base commit the counts are measured against. */
  baseOid: string | null;
  headOid: string | null;
  /** Commits on HEAD that base lacks; null when the base could not resolve. */
  ahead: number | null;
  /** Commits on base that HEAD lacks; null when the base could not resolve. */
  behind: number | null;
  dirty: { staged: number; unstaged: number; untracked: number; total: number };
  /** Capped at the server's file cap; `filesTruncated` says when it cut. */
  files: SessionGitFile[];
  filesTruncated: boolean;
  /**
   * The worktree's stash entries (additive, Tier 2 completion) — the stash
   * LIST rides on this read so `execution.gitStash` needs no read half.
   * Absent (not empty) when the worktree is unavailable.
   */
  stashes?: SessionGitStashEntry[];
  checkedAt: string;
}

/**
 * One selectable hunk of a single-file diff — the unit `execution.gitStage`
 * takes an index into.
 *
 * ONLY EVER PRESENT FOR `staged` AND `unstaged` SCOPE, and only when `path`
 * narrowed the read to one file. The `session` scope is measured from the
 * MERGE-BASE, so its hunks have a pre-image that is not the index and cannot
 * be handed to `git apply --cached` — offering them would be offering a
 * selection the stage verb must then refuse. Absent is the honest answer.
 */
export interface SessionGitDiffHunk {
  /** 1-based, and stable only within the read that produced it. */
  index: number;
  /** The text after the closing `@@` — git's guess at the enclosing function. */
  heading: string;
  /** Pre-image start line, which is the side a reviewer is looking at. */
  oldStart: number;
  newStart: number;
  /** The hunk verbatim, header included, so a client need not re-split `diff`. */
  text: string;
}

/** Per-file numstat digest — always complete even when the diff text is cut. */
export interface SessionGitDiffFile {
  path: string;
  /** null for binary files (git numstat prints "-"). */
  additions: number | null;
  deletions: number | null;
}

/**
 * execution.gitDiff — GET /v2/work-sessions/:workSessionId/git/diff.
 * "What did this session change": working tree vs the merge-base of the
 * session's base ref, so upstream drift on base never pollutes the answer.
 * The digest (`stat`, `files`) is always complete; the unified `diff` text is
 * capped by `maxBytes` with `diffTruncated` saying so — digest+partial, the
 * transcript precedent.
 *
 * NARROWING IT: `scope` and `path`. Both are optional and both default to
 * exactly the whole-session read described above, so every existing caller is
 * unchanged. They exist because a REVIEWER asks two questions this read could
 * not answer:
 *
 *   · "show me this ONE file" — and slicing the session diff client-side
 *     cannot do it, because the text is byte-capped: a file past the cap is
 *     not truncated in the payload, it is absent from it. So the narrowing
 *     has to happen before the cap, which means server-side;
 *   · "show me what is STAGED" vs "what is not" — the index/worktree split
 *     the session diff deliberately flattens. `git diff --cached` and
 *     `git diff` are different questions and only git can answer them.
 *
 * An UNTRACKED path is not compared the same way in all three scopes. It sits
 * in the working tree and in neither the index nor HEAD, so:
 *
 *   · `session` asks what this lane changed, and the answer is the whole file.
 *     The server produces it with `git diff --no-index` against /dev/null — a
 *     real unified diff of a whole new file rather than a blank panel over a
 *     file that plainly changed;
 *   · `staged` (index vs HEAD) and `unstaged` (working tree vs index) have
 *     nothing to compare: a commit would write none of it. Both answer EMPTY
 *     — `diff: ''`, `files: []`, a zeroed `stat` — and that is the truthful
 *     answer to those two questions, not a gap in the read.
 */
export type SessionGitDiffScope =
  /** Working tree vs the merge-base of the session's base ref. The default. */
  | 'session'
  /** Index vs HEAD — exactly what a commit would write. */
  | 'staged'
  /** Working tree vs index — what is NOT staged. */
  | 'unstaged';

export interface SessionGitDiff {
  sessionId: EntityId;
  available: boolean;
  unavailableReason: 'no_worktree' | 'worktree_not_active' | 'worktree_unreadable' | null;
  branch: string | null;
  baseRef: string | null;
  baseOid: string | null;
  /** The commit the diff is measured from (merge-base of base and HEAD). */
  mergeBaseOid: string | null;
  headOid: string | null;
  stat: { filesChanged: number; additions: number; deletions: number };
  files: SessionGitDiffFile[];
  filesTruncated: boolean;
  /** Unified diff text, capped at `maxBytes`. */
  diff: string;
  diffTruncated: boolean;
  /**
   * The scope this answer was measured in — ECHOED, never inferred. A client
   * that asked for `staged` and rendered whatever came back would show the
   * session diff under a "Staged" heading the day the param is dropped.
   */
  scope: SessionGitDiffScope;
  /** The single path this answer was narrowed to, or null for the whole tree. */
  path: string | null;
  /**
   * The selectable hunks of this file, or null when there are none to offer.
   *
   * Null rather than `[]`, and the distinction carries weight: `[]` would say
   * "this file has zero hunks", which is never true of a file that appears in
   * a diff. Null says the read cannot offer a selection at all — wrong scope,
   * no `path`, an untracked or binary file, or a diff the byte cap cut, where
   * the hunks parsed from a half-file would be a selection over text the
   * reviewer never saw the end of.
   */
  hunks: SessionGitDiffHunk[] | null;
  /**
   * Pins `hunks` to the bytes they were read from. Echo it back in
   * `execution.gitStage`; the server refuses the selection if the file moved
   * underneath it. Null exactly when `hunks` is null.
   *
   * It covers hunk BODY text only — an edit elsewhere in the file renumbers
   * every later `@@` header without changing the hunk the reviewer approved,
   * and refusing that would make hunk staging unusable in a live agent lane,
   * which is the only place it is used.
   */
  hunkDigest: string | null;
  /**
   * True when `path` names a file git is not tracking — recorded neither in
   * the index nor in HEAD.
   *
   * A CLASSIFICATION of the path, never a claim about how the diff was
   * produced. It is true in all three scopes, including the two that answer
   * empty, and only `session` reaches `--no-index`. That is precisely what
   * makes it useful: it is how a client tells a `staged` answer that is empty
   * BECAUSE the file is untracked from one that is empty because the file is
   * unchanged. The UI says so: "new file, not yet tracked" is a different fact
   * from "a file with 400 added lines".
   */
  untracked: boolean;
  checkedAt: string;
}

/**
 * One file a session's own checkout changed — working tree vs the merge-base
 * of HEAD and the remote's default branch, so committed and uncommitted work
 * both count.
 */
export interface SessionCheckoutFile {
  /** Relative to the checkout root. */
  path: string;
  /** A added · M modified · D deleted · R renamed (path = destination) · ? untracked. */
  change: 'A' | 'M' | 'D' | 'R' | '?';
  /** null when git cannot count lines (binary, or an untracked file too big to count). */
  additions: number | null;
  deletions: number | null;
  /** True when the working tree still differs from HEAD here — not yet committed. */
  uncommitted: boolean;
}

/** A git checkout discovered inside a session's working directory. */
export interface SessionCheckout {
  /** Its directory relative to the session's working directory ('.' for the dir itself). The identity `execution.gitCheckoutDiff` takes. */
  name: string;
  /** True for a project-mode session's SHARED checkout — the changes are not only this session's. */
  shared: boolean;
  /** False when git could not read it; every list below is then empty. */
  readable: boolean;
  branch: string | null;
  /** `remote.origin.url` with any embedded credentials removed. */
  remote: string | null;
  /** The ref the files are measured against (e.g. `origin/main`); null = uncommitted vs HEAD only. */
  baseRef: string | null;
  mergeBaseOid: string | null;
  headOid: string | null;
  /** Commits on HEAD that `baseRef` lacks. */
  ahead: number | null;
  /** `git status` entries — edits not yet committed. */
  uncommitted: number;
  lastCommitAt: string | null;
  files: SessionCheckoutFile[];
  filesTruncated: boolean;
  /** Over ALL changed files, not only the returned ones. */
  stat: { filesChanged: number; additions: number; deletions: number };
}

/**
 * execution.gitCheckouts — GET /v2/work-sessions/:workSessionId/git/checkouts.
 * For a session WITHOUT a tm8 worktree: every git checkout found in its own
 * working directory (two levels down at most), read-only. A worktree session
 * answers `available:false, unavailableReason:'has_worktree'` — its lane is
 * `execution.gitStatus`'s.
 */
export interface SessionCheckouts {
  sessionId: EntityId;
  available: boolean;
  unavailableReason: 'has_worktree' | 'no_workdir' | 'workdir_missing' | 'node_has_no_data_dir' | null;
  /** Most recently committed first. */
  checkouts: SessionCheckout[];
  checkoutsTruncated: boolean;
  checkedAt: string;
}

/**
 * execution.gitCheckoutDiff — GET /v2/work-sessions/:workSessionId/git/checkouts/diff?checkout=&path=.
 * One file's diff in one discovered checkout. Both names must come from the
 * listing; anything else is `not_found`.
 */
export interface SessionCheckoutDiff {
  sessionId: EntityId;
  checkout: string;
  path: string;
  change: SessionCheckoutFile['change'];
  additions: number | null;
  deletions: number | null;
  baseRef: string | null;
  /** Unified diff text, capped at `maxBytes`. */
  diff: string;
  diffTruncated: boolean;
  checkedAt: string;
}

export interface SessionGitCheckpointResult {
  sessionId: EntityId;
  worktreeId: EntityId;
  /** The checkpoint ref — a full commit oid on the session's branch. */
  oid: string;
  branch: string;
  /** false when the tree was already clean and HEAD itself is the checkpoint. */
  created: boolean;
  files: SessionGitFile[];
}

export interface SessionGitRollbackResult {
  sessionId: EntityId;
  worktreeId: EntityId;
  /** Where HEAD (and the branch) now point. */
  oid: string;
  branch: string;
  /** HEAD before the rollback — the reflog keeps it reachable. */
  previousOid: string;
  /** Untracked paths deleted because `force` said to. */
  deletedUntracked: string[];
}

export interface SessionGitCommitResult {
  sessionId: EntityId;
  worktreeId: EntityId;
  oid: string;
  branch: string;
  files: SessionGitFile[];
}

/**
 * execution.gitCherryPick — apply commits onto the session's branch, in the
 * session's worktree. A conflict obeys merge's law exactly: the pick (the
 * WHOLE sequence, for multi-commit picks) is aborted, the abort is verified
 * server-side, and the conflicted paths come back as data.
 */
export interface ExecutionGitCherryPickInput extends CommandContext {
  /** Commitishes to apply, oldest first. */
  commits: string[];
}

export type SessionGitCherryPickResult =
  | { sessionId: EntityId; worktreeId: EntityId; status: 'picked'; branch: string; fromOids: string[]; newOids: string[] }
  | { sessionId: EntityId; worktreeId: EntityId; status: 'conflict'; branch: string; fromOids: string[]; conflictedPaths: string[] };

/**
 * execution.gitBranch — create/rename/delete a branch in the session's
 * worktree. Refusals the server owns: a branch checked out in ANY worktree
 * (the user's primary tree included), the project's default/base branch, and
 * an unmerged delete without `force` — the refusal names what "unmerged" was
 * measured against (the worktree's HEAD branch).
 */
export type ExecutionGitBranchInput = CommandContext & (
  | { action: 'create'; name: string; from?: string }
  | { action: 'rename'; from: string; to: string }
  | { action: 'delete'; name: string; force?: boolean }
);

export type SessionGitBranchResult =
  | { sessionId: EntityId; worktreeId: EntityId; action: 'create'; name: string; oid: string }
  | { sessionId: EntityId; worktreeId: EntityId; action: 'rename'; from: string; to: string; oid: string }
  | {
      sessionId: EntityId; worktreeId: EntityId; action: 'delete'; name: string;
      /** The deleted tip — reachable by this oid until gc; the receipt says so. */
      deletedOid: string;
      /** What "unmerged" was measured against. */
      measuredAgainst: string;
      forced: boolean;
    };

/**
 * execution.gitStash — push/pop/drop per session worktree (the stash LIST
 * rides on execution.gitStatus as `stashes`). Push stores untracked files
 * (`-u`) with no force gate — storing is the safe direction of rollback's
 * untracked asymmetry. A conflicted pop aborts (verified), RETAINS the entry
 * and answers the conflicted paths as data. Drop destroys an entry and
 * therefore gates on `force`, returning the oid that stays reachable until gc.
 */
export type ExecutionGitStashInput = CommandContext & (
  | { action: 'push'; message?: string }
  | { action: 'pop'; index?: number }
  | { action: 'drop'; index: number; force?: boolean }
);

export type SessionGitStashResult =
  | { sessionId: EntityId; worktreeId: EntityId; action: 'push'; status: 'stashed'; oid: string; branch: string; files: SessionGitFile[] }
  | { sessionId: EntityId; worktreeId: EntityId; action: 'push'; status: 'clean'; branch: string }
  | { sessionId: EntityId; worktreeId: EntityId; action: 'pop'; status: 'popped'; oid: string; branch: string; files: SessionGitFile[] }
  | { sessionId: EntityId; worktreeId: EntityId; action: 'pop'; status: 'conflict'; oid: string; branch: string; conflictedPaths: string[] }
  | { sessionId: EntityId; worktreeId: EntityId; action: 'drop'; droppedOid: string; subject: string };

/** One stash entry, as listed on execution.gitStatus. */
export interface SessionGitStashEntry {
  index: number;
  oid: string;
  subject: string;
  date: string;
}

/** A conflict is data with the worktree restored clean — see the input's doc. */
export type SessionGitMergeResult =
  | { sessionId: EntityId; worktreeId: EntityId; status: 'merged' | 'up_to_date'; oid: string; fromRef: string; fromOid: string }
  | { sessionId: EntityId; worktreeId: EntityId; status: 'conflict'; fromRef: string; fromOid: string; conflictedPaths: string[] };

/**
 * voice.token.create — POST /v2/entities/:id/commands/voice-token. Mints a
 * LiveKit access token scoped to one voice_channel entity (room = entity id).
 * Audio never touches tm8-server; this grant is the sole authorization the
 * browser needs to connect directly to the LiveKit SFU (voice plan §2).
 */
export type CreateVoiceTokenInput = CommandContext;

export interface VoiceTokenGrant {
  voiceChannelId: EntityId;
  /** LiveKit ws URL the client connects to directly. */
  url: string;
  /** HS256 LiveKit access token (room join grant). */
  token: string;
  roomName: string;
  identity: string;
  expiresAt: string;
}

/**
 * A21 — `execution.liveness` (shape C-1): "is there actually a live PTY?"
 *
 * Recorded `work_sessions.status` and in-process PTY truth can disagree
 * between boots (ghost reconciliation runs only at startup), so a
 * status=running row is not evidence of a live terminal. This read answers
 * from the ONE authority — the node's in-process PTY map — scoped to the
 * sessions of one space the caller can read.
 *
 * `nodeBootId` is stable for the life of the server process and rotates on
 * restart: a client comparing it across reads can tell "same node, session
 * genuinely gone" from "node restarted — recorded statuses are stale until
 * reconciliation" (the R-UI-5 honesty states). `checkedAt` is stamped at
 * read time; liveness is a point-in-time observation, never a promise.
 */
export interface ExecutionLiveness {
  /** work_session entity ids of THIS space with a live PTY right now. */
  liveEntityIds: EntityId[];
  nodeBootId: string;
  checkedAt: string;
  /**
   * Node-wide admission truth used by execution.spawn's concurrency gate.
   *
   * `ghosts` (403): how many of `used` are recorded against THIS node while it
   * holds no process for them — dead rows the reaper will retire, which still
   * count until it does. Lets a full cap say why. Present only when the read
   * asks for it (`?ghosts=1`), so a client that does not know the field gets
   * the same bytes as before; absent from a node that does not report it.
   * Never a reason to read `used` differently.
   */
  capacity: { used: number; total: number; ghosts?: number };
  /**
   * The durable event high-water mark for this space — `space_event_seq
   * .last_seq`, read under the CALLER's claims, exactly as the WS `subscribe`
   * path already reads it.
   *
   * It rides this read rather than getting its own because a client opening a
   * space needs the mark and `nodeBootId` together (the mark is only meaningful
   * within one boot, which is what `nodeBootId` identifies), and this read is
   * already on that path — so carrying it here costs ZERO extra round trips.
   * Without it a client has no way to ASK where the log ends, and the only
   * remaining way to find out is to page the whole retained log and throw every
   * payload away.
   *
   * `null` means the mark CANNOT BE ESTABLISHED, never "this space has no
   * events" — the `space_event_seq` row is member-readable, so an unbound or
   * non-member identity simply gets no row. A consumer must fall back to an
   * explicit cursor-carrying scan on null; treating it as 0 would replay the
   * entire retained log. See `DurableSeqSource.latest` for the full argument.
   */
  eventHwm: number | null;
  /**
   * How many of THIS space's work sessions are live by BOTH truths: the id is
   * in this process's PTY map (`liveEntityIds`) AND the recorded
   * `work_sessions.status` is `spawning`, `running` or `idle`. Either truth
   * alone overcounts: the PTY map can still hold a session whose record says
   * it exited, and a record can say `running` about a PTY this boot never
   * started. Optional because an older node omits it; absence is "unknown",
   * never zero.
   */
  liveSessionCount?: number;
  /**
   * This space's chats whose durable `runtimeState` is `live` (the headless
   * child is up) — the chat parallel of `liveSessionCount`. Exact, counted in
   * SQL, never a capped page. Optional for the same older-node reason.
   */
  liveChatCount?: number;
  /** Of `liveChatCount`, those with a turn `running` or `queued` right now. */
  workingChatCount?: number;
}

// --- execution.journal — the session CLI command journal --------------------

/**
 * ONE `tm8` INVOCATION, as the CLI recorded it on its way out.
 *
 * Every `tm8` command a teammate runs is its own short-lived process that
 * already knows its session (`TM8_SESSION_ID` is injected at spawn), so it
 * appends one of these to `<dataDir>/journals/<sessionId>.jsonl` and exits.
 * No daemon, no database, no IPC.
 *
 * WHAT THE TOKEN FIELDS ARE, AND ARE NOT. They are BYTE-DERIVED ESTIMATES of
 * text crossing the CLI boundary, never the provider's reported usage. They
 * exclude the system prompt and the conversation, so they can NEVER be
 * presented as the session's token spend. `chars` counts are exact and are the
 * ground truth; the estimate is derived from them by `estimator`.
 */
export interface SessionJournalRecord {
  /** Record schema version — readers must ignore fields they do not know. */
  v: 1;
  /** Per-process counter. Pair with `startedAt` to order across processes. */
  seq: number;
  /**
   * Who this invocation was, decided AT WRITE TIME: a spawned agent, a test
   * harness, or a human. OPTIONAL because records predating the field exist
   * and must stay valid — readers fall back to heuristics for those. Without
   * this split the corpus is unreadable: 2,737 of 3,018 measured records were
   * the CLI integration suite inheriting `TM8_JOURNAL_PATH` from a parent
   * agent, inverting the headline failure rate.
   */
  class?: 'agent' | 'harness' | 'human';
  sessionId: EntityId;
  spaceId: EntityId | null;
  teamMemberId: EntityId | null;
  pid: number;
  startedAt: string;
  durationMs: number;
  command: {
    /** Resolved command path, e.g. `['message','send']`. Empty if unparsed. */
    path: string[];
    argv: string[];
    cwd: string;
  };
  input: { stdinChars: number };
  output: {
    stdoutChars: number;
    stderrChars: number;
    /** Bounded head of stdout. `truncated` says whether bytes were dropped. */
    stdoutSample: string;
    stderrSample: string;
    truncated: boolean;
  };
  /** One entry per HTTP call this invocation made. Often 1, sometimes 0 or N. */
  calls: SessionJournalCall[];
  /**
   * Present only on an `entity context` read: the `schemaVersion` the Server
   * returned (e.g. `tm8.entity-context.v1`), or `null` when the response
   * carried none. Joined with the manifest's `promptVersion`, it lets
   * first-read metrics tell a v2 context read from the c761 snapshot (spec
   * ca8d §6.3, c761 Q27). OPTIONAL: every other command, and every record
   * written before the field, omits it.
   */
  contextRead?: { schemaVersion: string | null };
  result: { exitCode: number; error: string | null };
  tokens: {
    /** Names how the estimate was derived. Never omit it. */
    estimator: 'chars/4';
    /** Command line + stdin — tokens the agent EMITTED. */
    agentToCli: number;
    /** stdout + stderr — tokens the agent will CONSUME next turn. */
    cliToAgent: number;
  };
}

export interface SessionJournalCall {
  operation: string;
  method: string;
  path: string;
  /** The node actually addressed — `--server` can retarget mid-session. */
  baseUrl: string;
  /** null when the transport failed and no response was ever produced. */
  status: number | null;
  requestChars: number;
  responseChars: number;
  durationMs: number;
}

/**
 * A bounded window over one session's journal, plus totals over the WHOLE file.
 *
 * Totals are computed across every record, records are only a window — so the
 * headline number stays honest even when the table is truncated.
 */
export interface SessionJournalPage {
  sessionId: EntityId;
  /**
   * false when there is no journal file: a session spawned before this feature,
   * or one launched with journaling off. A real, common state that must render
   * as an explained empty rather than as a zero.
   */
  available: boolean;
  /** Present only when `available` is false. Machine-readable reason. */
  unavailableReason: 'no_journal_file' | 'unreadable' | null;
  totals: {
    invocations: number;
    failed: number;
    agentToCliEst: number;
    cliToAgentEst: number;
    estimator: 'chars/4';
    /** Records the reader could not parse — surfaced, never silently dropped. */
    malformed: number;
  };
  /** Oldest-first within the window. */
  records: SessionJournalRecord[];
  hasMore: boolean;
}

/**
 * How ONE session was configured at the instant it was launched — the other
 * half of the debug surface, alongside `SessionJournalPage`.
 *
 * The journal answers "what did this agent DO"; this answers "what was this
 * agent TOLD". Both are needed to explain a session's behaviour, and until
 * this existed the second question had no answer anywhere outside the node's
 * own filesystem.
 *
 * EVERY FIELD IS A STORED FACT, never a re-derivation. In particular the two
 * prompts are the bytes that went onto the child's argv, read back out of
 * `session_manifests`, and NOT the output of running the composer again — a
 * recomposed prompt describes the build doing the reading, not the launch
 * being inspected, and the two diverge silently.
 */
/** Resolved work-session connector bindings; account metadata is current and viewer-filtered. */
export interface SessionConnectorAccounts {
  available: boolean;
  unavailableReason: 'not_recorded' | 'read_failed' | null;
  entries: Array<{
    serverId: EntityId;
    serverName: string;
    credentialRequired: boolean;
    /** Null when no account was required, or its metadata is no longer readable. */
    account: {
      id: string;
      label: string;
      accountLabel: string | null;
      grantedScopes: string[];
      usable: boolean;
      status: string | null;
      reason: string;
    } | null;
  }>;
  /** Hidden connectors are counted without disclosing ids or names. */
  hiddenCount: number;
}

export interface SessionLaunchRecord {
  sessionId: EntityId;
  /**
   * false when the session has no manifest row at all: a spawn that failed
   * before recording one, or a session whose row was never written. Renders as
   * an explained empty, never as a blank configuration.
   */
  available: boolean;
  /** Present only when `available` is false. Machine-readable reason. */
  unavailableReason: 'no_manifest_row' | null;
  /**
   * The composed spawn manifest EXACTLY as stored: persona, resolved launch
   * posture, command-network policy, workdir/project + trust, the pinned
   * interaction profile, and the task list.
   *
   * DELIBERATELY UNTYPED. This is a JSON document written by whatever build
   * spawned the session, and a strict schema here would refuse to show a
   * manifest an older or newer build wrote — on the one surface whose entire
   * job is to show what is actually there. Readers pick out the keys they know
   * and render the rest verbatim.
   */
  manifest: Record<string, unknown> | null;
  /**
   * Environment variable NAMES handed to the agent process. Values are
   * structurally absent (S15) — they are injected from the node's OS
   * environment at spawn and never travel back into Postgres — so a reader
   * must present these as names, never as configuration that can be inspected.
   */
  envVarNames: string[];
  /**
   * The two prompts, on the two channels they actually travel on: `system`
   * configures the agent (`--append-system-prompt` / `developer_instructions`)
   * and `task` is its first user turn (the CLI positional).
   */
  prompts: {
    system: string | null;
    task: string | null;
    /**
     * Why both are null. `not_recorded` means this session was launched before
     * prompts were persisted, and the text is unrecoverable — it existed only
     * in the spawn process's memory and on the child's argv.
     */
    unavailableReason: 'not_recorded' | null;
  };
  /** When the manifest row was written — i.e. when the session was launched. */
  recordedAt: string | null;
  /**
   * Every entity selection that went into the launch, projected from
   * `manifest` for the session's Connections tab. Null when there is no
   * manifest. Unlike `manifest`, this is filtered for the viewer.
   */
  launchContext: SessionLaunchContext | null;
  /**
   * Recorded resolved connector/account pins, projected through existing viewer
   * metadata gates. A resume can update the binding. Never inferred from current
   * defaults; absent on older servers. Account status/scopes are current metadata.
   */
  connectorAccounts?: SessionConnectorAccounts;
  /**
   * The spawn receipt's posture rows — the resolved access mode and where it
   * came from, the credential each provider ran on, the parent — rebuilt from
   * the recorded manifest, exactly as `execution.spawn` reported them when it
   * answered only once the session ran (404). Absent when no manifest was
   * recorded, and on a manifest that predates the access-mode source.
   */
  launch?: ExecutionSpawnLaunch;
}

/**
 * `execution.bootState` (404): how far a session's boot has got, read from its
 * row. `bootPhase`/`bootPhaseAt` are absent on a row written before boot
 * phases; `endedReason` says why a session that ended, ended.
 */
export interface WorkSessionBootState {
  sessionId: EntityId;
  status: WorkSessionStatus;
  bootPhase?: WorkSessionBootPhase;
  bootPhaseAt?: string;
  endedReason: string | null;
}

/** What an entity was in the launch. */
export type LaunchContextRole =
  | 'teammate'
  | 'task'
  | 'memory'
  | 'skill'
  | 'reference'
  | 'attachment'
  | 'coordinator';

/**
 * Why it was in the launch. `launch` means it was named on the launch itself
 * (teammate, tasks, coordinator); `teammate` and `task` mean it came from that
 * teammate's or task's graph; `jev` means Ask Jev suggested it; `requested`
 * means it was named by id and matches neither.
 */
export type LaunchContextSource = 'launch' | 'teammate' | 'task' | 'jev' | 'requested';

export interface LaunchContextEntry {
  entityId: EntityId;
  role: LaunchContextRole;
  /** The entity's kind now. */
  kind: string;
  /** The entity's title now. Graph-authored text: render it as data. */
  title: string;
  source: LaunchContextSource;
  /** The launch task a reference, attachment or skill came through. */
  viaTaskId: EntityId | null;
  /** Skills only: loaded natively by the harness, or listed in the index. */
  skillLoad: 'native' | 'indexed' | null;
  /** Ask Jev's rating, when the launch came from a Jev run that rated it. */
  jev: { level: RelevanceLevel; score: number } | null;
}

/**
 * A launch's selections, filtered for the viewer: an entity the viewer cannot
 * read (or that has been deleted) is counted in `hiddenCount`, never named.
 */
export interface SessionLaunchContext {
  entries: LaunchContextEntry[];
  hiddenCount: number;
  /**
   * Memories the manifest recorded only as text: every memory of a launch
   * that predates `manifest.context.memoryIds`, and the legacy id-less
   * remainder of one that does not. Shown only to a viewer who can read the
   * launch's teammate, and counted in `hiddenCount` otherwise. That gate is
   * exact for the legacy remainder, which lives on the teammate row, but on a
   * pre-`memoryIds` launch it is coarse: those strings also include
   * task-remembered and requested memories, and ones since deleted, which
   * cannot be checked one by one without ids. The raw `manifest` on the same
   * record carries the same text.
   */
  unlinkedMemories: string[];
  /**
   * Skills the launch indexed that have no graph entity (e.g. found on the
   * filesystem only), so there is no row to show. Counted so nothing drops
   * silently.
   */
  unlinkedSkillCount: number;
}

/**
 * ONE turn of an agent's conversation, read back out of the agent CLI's OWN
 * transcript and normalised across tools.
 *
 * WHY THIS IS NOT THE PTY. The terminal ring (`OutputBuffer`) holds ANSI frames
 * — repaints, cursor moves, spinners — capped at 1 MiB and discarded when the
 * process exits or the node restarts. It answers "what does the screen look
 * like". This answers "what did the agent SAY", survives exit, and is written
 * by the agent itself at no cost to us. A coordinator needs the second one.
 *
 * `source` is deliberately only user/assistant. Tool CALLS are counted (see
 * `SessionTranscriptStats.toolCalls`) but their arguments and output are NOT
 * carried: they are the bulk of a transcript by volume, they are the most
 * likely place for a secret to sit, and a coordinator reads this to decide
 * whether a worker is on track — a job the prose answers and the tool spam
 * does not.
 */
export interface SessionTranscriptEntry {
  /** ISO 8601. Null when the underlying record carried no timestamp. */
  at: string | null;
  source: 'user' | 'assistant';
  text: string;
  /** True when `text` was cut to the caller's `maxChars` budget. */
  truncated: boolean;
  /**
   * The same for one message in every answer: where its record begins in the
   * file, and which message of that record it is. Absent from an older server.
   */
  id?: string;
}

/**
 * Aggregates over the WINDOW THAT WAS READ, never over the whole conversation.
 *
 * The reader deliberately tails a bounded slice of a file that can reach tens
 * of megabytes, so these are honest counts of what was parsed and NOT the
 * session's lifetime totals. `partial` says which of the two you are holding.
 * Presenting a tail's token count as a session's spend is the exact dishonesty
 * this field exists to prevent.
 */
export interface SessionTranscriptStats {
  /** False only when the whole file fit inside the read budget. */
  partial: boolean;
  /**
   * SPEECH turns in the parsed window, counted on the same rule in both
   * dialects: exactly the `entries` this window produced, before the caller's
   * `last` slice. So `userMessages + assistantMessages` is the number of turns
   * the window held, and never disagrees with the list rendered beside it.
   *
   * NOT a count of native records. A claude tool result is a `type:'user'`
   * record and a claude tool call is a `type:'assistant'` record with no text
   * block; counting records reported 32/52 for a window holding 2 human turns
   * and 12 prose replies, and meant something different again on the codex
   * side, where tool traffic is `function_call` rather than a message.
   */
  userMessages: number;
  assistantMessages: number;
  /** Tool invocations in the window. These are NOT turns — see above. */
  toolCalls: number;
  /**
   * Provider-reported usage summed over the parsed window, when the transcript
   * carries it. Claude records it per assistant turn; Codex reports it as a
   * running total, so these can be null for a tool that does not say.
   */
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  /** Descending by count. Names as the agent wrote them. */
  tools: { name: string; count: number }[];
  /** Distinct model ids seen, in first-seen order. */
  models: string[];
}

/**
 * The "is this worker stuck" signal, ported from maestro's LogDigestService
 * because it is the single thing that made an unattended fleet supervisable.
 *
 * A working agent alternates prose and tool calls. An agent that has made many
 * tool calls and said NOTHING for a long time is usually looping — retrying a
 * failing command, or grinding a search that will not converge. Neither the PTY
 * (still emitting bytes) nor the process table (still alive) can see it.
 *
 * This is a HEURISTIC and is reported as evidence, not as a verdict: the two
 * raw numbers travel with it so a reader can disagree.
 */
export interface SessionTranscriptStuck {
  /** Since the last assistant prose, not since the last byte of any kind. */
  silentMs: number;
  toolCallsSinceText: number;
}

/**
 * A bounded window over one session's agent transcript.
 *
 * Same honesty contract as `SessionJournalPage`: a session with no readable
 * transcript is a REAL and common state (it predates this feature, it ran a
 * tool with no transcript format, or it died before its first turn) and must
 * render as an explained empty rather than as a zero.
 */
export interface SessionTranscriptPage {
  sessionId: EntityId;
  available: boolean;
  /**
   * Present only when `available` is false.
   * - `no_native_session_id` — the session predates native-id capture, so its
   *   transcript cannot be identified. Unrecoverable, not an error.
   * - `unsupported_agent_tool` — the tool has no transcript format tm8 reads
   *   (an operator `TM8_AGENT_CMD` wrapper, echo-agent).
   * - `no_transcript_file` — the id is known but no file exists: the agent
   *   never wrote a turn, or its transcript has been cleaned up.
   * - `unreadable` — the file exists and could not be read (permissions, I/O).
   */
  unavailableReason:
    | 'no_native_session_id'
    | 'unsupported_agent_tool'
    | 'no_transcript_file'
    | 'unreadable'
    | null;
  /** Exact bounded set of candidate files/directories checked when unavailable. */
  searchedPaths: string[];
  /** Which transcript dialect was parsed. Null when unavailable. */
  agentTool: 'claude-code' | 'codex' | 'antigravity' | null;
  /** Oldest-first. The NEWEST `last` entries, so a tail reads in order. */
  entries: SessionTranscriptEntry[];
  stats: SessionTranscriptStats | null;
  /** Null when the heuristic does not fire — never a zeroed object. */
  stuck: SessionTranscriptStuck | null;
  /** Newest turn of any kind, including ones not carried in `entries`. */
  lastActivityAt: string | null;
  /** Lines the reader could not parse — surfaced, never silently dropped. */
  malformed: number;
  /**
   * THE PAGE-BACK CURSOR: the byte offset, in the agent's own transcript file,
   * of the record behind the FIRST entry in `entries`. Pass it back as the
   * `before` query parameter to read the window immediately older than this
   * one. Null only when the page is unavailable — there is no cursor into a
   * file that was never opened.
   *
   * A BYTE offset, deliberately, where `SessionJournalPage` pages on a line
   * ordinal: the journal reads its whole file and can afford an ordinal, while
   * this reader exists to avoid reading a file that can run to tens of
   * megabytes, so an ordinal would reintroduce a full scan on every page. A
   * transcript is APPEND-ONLY, so a byte offset never moves and costs one seek
   * to reach.
   *
   * Consecutive windows ABUT — no record read twice, none skipped — because
   * the offset names a record boundary. That is what lets a client accumulate
   * older pages by plain concatenation, with no dedupe.
   */
  windowStart: number | null;
  /**
   * True iff transcript exists BEFORE this window: `windowStart > 0`.
   *
   * Named `hasOlder` rather than the journal's `hasMore` because here "more"
   * has exactly one direction. False is an EARNED claim, not a default: it
   * says this window reaches the first byte of the file, so its first turn
   * really is where the session began.
   */
  hasOlder: boolean;
  /**
   * Present only when the caller asked (`files=1`) AND the dialect supports
   * it (claude-code). WHAT THIS IS: the file writes the harness OBSERVED this
   * session's agent make through its Edit/Write tools, parsed from the whole
   * transcript — attribution git cannot give in a shared tree. WHAT IT IS
   * NOT: a git diff. Changes made through shell commands are invisible to
   * tool-call parsing, and a later session may have rewritten the same lines;
   * `source: 'transcript'` is the label that keeps the claim honest.
   */
  fileChanges?: SessionFileChanges | null;
  /**
   * The LATEST REQUEST'S context reading — what the session panel's toolbar
   * number shows. Absent from an older server; null on a page that cannot
   * speak about now (a page-back, or an unavailable transcript). See
   * `SessionTranscriptContext`, and keep it apart from `stats`, which are
   * window aggregates and can never be an occupancy.
   */
  context?: SessionTranscriptContext | null;
  /**
   * HOW FAR THIS ANSWER GOES: the position in the file behind the last record
   * it covers. Send it back as `after`, and the next answer goes on exactly
   * there. A server that sends it also takes `transcript.watch`. Null when the
   * page is unavailable, absent from an older server.
   */
  end?: number | null;
  /**
   * What `entries` go on from, with nothing in between: the `after` that was
   * asked for, or 0 when that conversation is over and this is the beginning
   * of the next. Null: they are simply the newest ones, also when `after` was
   * asked for and the file it counted in is gone.
   */
  after?: number | null;
  /**
   * Which conversation the positions count in. An agent can begin a new one in
   * the same session (`/clear`), and that is another file. Opaque.
   */
  conversation?: string | null;
  /** The conversation this one took over from, to be read with `conversation`. Null: there was none before. */
  earlier?: string | null;
}

/**
 * Server to client, to those who watch the session (`transcript.watch`): its
 * transcript goes up to `end` now. NEVER A WORD OF IT, only the position. The
 * client asks `execution.transcript` for everything after its own position, so
 * a frame that got lost costs time and never a message, and each word is read
 * through the one door that checks who may read it.
 *
 * Also sent every few seconds when nothing changed: a client that hears
 * nothing for longer knows that nobody is watching for it any more.
 */
export interface TranscriptGrewFrame {
  type: 'transcript.grew';
  sessionId: EntityId;
  /** Null: there is no transcript yet. */
  conversation: string | null;
  end: number;
}

/** So often a watcher hears something, whatever happens. */
export const TRANSCRIPT_PULSE_MS = 10_000;

/**
 * ONE REQUEST'S context usage, read from the newest usage-bearing record in the
 * tail window. A SNAPSHOT, not a live view: the agent's context has grown by
 * whatever it said and was told since, and the next request's report is what
 * will show it.
 *
 * Every count is null when unknown and 0 only when the provider said 0. The
 * numerator and denominator of the cache ratio (`cacheReadTokens` /
 * `requestInputTokens`) and `observedAt` all come from the SAME record, so a
 * reader can divide them; nothing here is a cumulative total.
 *
 * - claude: used = input + cache_read + cache_creation of the latest
 *   main-thread assistant message (sub-agent sidechains are other contexts).
 * - codex: used = `last_token_usage.input_tokens`, which already INCLUDES
 *   `cached_input_tokens` — adding them would count the cache twice.
 */
export interface SessionTranscriptContext {
  /** Input tokens of the latest request — the context it was sent with. */
  usedTokens: number | null;
  /** The context window, only where something authoritative reported it. */
  capacityTokens: number | null;
  /** Input served from cache on that same request. Cache WRITES are not reuse. */
  cacheReadTokens: number | null;
  /** The cache ratio's denominator: that same request's total input. */
  requestInputTokens: number | null;
  /** Model named on the sampled request. */
  model: string | null;
  /** The provider record's own timestamp — never the time of this read. */
  observedAt: string | null;
  source: 'claude_request_usage' | 'codex_request_usage' | null;
  /**
   * `provider` — the transcript reported the window beside the usage (codex).
   * `runtime` — the session was launched on a model whose id names its window
   *   (`…[1m]`) and the sample came from that same model.
   */
  capacitySource: 'provider' | 'runtime' | null;
  /**
   * Why there is no reading, when there is none.
   * - `not_reported` — the window holds no usage-bearing request.
   * - `incomplete_usage` — the latest request's usage is missing a part.
   * - `sample_outside_window` — the tail is partial and holds no request; the
   *   next request repairs it.
   * - `awaiting_new_sample` — the context was compacted, or the model changed,
   *   after the latest sample, so that sample no longer describes it.
   */
  unavailableReason:
    | 'not_reported'
    | 'incomplete_usage'
    | 'sample_outside_window'
    | 'awaiting_new_sample'
    | null;
}

/** One observed Edit/Write, with its text capped but its counts exact. */
export interface SessionFileHunk {
  tool: 'edit' | 'write' | 'multiedit' | 'notebook';
  linesAdded: number;
  linesRemoved: number;
  /** Null when the text exceeded the per-hunk cap — the counts above stay exact. */
  oldText: string | null;
  newText: string | null;
}

export interface SessionFileChange {
  path: string;
  edits: number;
  linesAdded: number;
  linesRemoved: number;
  hunks: SessionFileHunk[];
  hunksTruncated: boolean;
  /**
   * True when the agent's MOST RECENT turn wrote this file.
   *
   * The counts beside it stay session-wide on purpose: "the agent has edited
   * this file four times, most recently in the turn you just read" is the
   * useful sentence, and two competing sets of numbers on one row is not.
   *
   * It inherits every honesty boundary of `source: 'transcript'` — it is what
   * the harness OBSERVED through tool calls. A file the agent rewrote with a
   * shell command in that same turn is not flagged, because nothing recorded
   * it. This flag can therefore be a FALSE NEGATIVE and must never be
   * rendered as "the agent did not touch this"; it is only ever evidence that
   * it DID.
   */
  lastTurn: boolean;
}

export interface SessionFileChanges {
  files: SessionFileChange[];
  totalAdded: number;
  totalRemoved: number;
  filesTruncated: boolean;
  /** The provenance label the UI must carry: observed tool calls, not git. */
  source: 'transcript';
  /**
   * How many agent turns the transcript contains, where a TURN is the work
   * following one real user prompt.
   *
   * 1 for a session nobody has replied to yet, including an autonomous run
   * that was never prompted a second time — there, the whole session is the
   * one turn, and every file it touched is correctly `lastTurn`.
   *
   * A prompt is a MAIN-THREAD `user` record that is not a tool result, not a
   * compaction summary, and not meta — the same definition `session-usage`
   * counts prompts by. The exclusions are not tidying: the harness re-injects
   * a compaction summary AS a user turn, so counting it would start a fresh
   * "last turn" that the agent never worked in, and a panel reading from it
   * would report that the agent had changed nothing.
   */
  turns: number;
}

// --- files.* blob lifecycle (AM-2 §2, 03 §6) --------------------------------

/**
 * Blob storage model (03 §6): bytes live on local disk under the node's data
 * dir (object storage on hubs) at `spaces/<spaceId>/…`, brokered exclusively
 * by tm8-server routes carrying the SAME membership checks as the graph —
 * graph RLS and blob authz must never disagree. Blobs are part of a space's
 * backup/export.
 *
 * Lifecycle: `uploadInit` reserves an upload slot and returns a grant;
 * the client PUTs the raw bytes to `uploadUrl`; `uploadComplete` verifies
 * size + checksum and creates the `file` entity (the graph-side record) in
 * one transaction; `uploadAbort` (or grant expiry) releases the slot.
 *
 * GC/retention: orphaned upload slots (never completed) are GC'd after grant
 * expiry; blob bytes are GC'd when their `file` entity is hard-purged after
 * the soft-delete retention window — a soft-deleted file's bytes remain
 * restorable until then.
 */

/** Deployment-configurable ceiling; grants carry the effective value. */
export const FILE_MAX_SIZE_BYTES_DEFAULT = 1024 * 1024 * 1024;

/** Blob checksums are SHA-256, lowercase hex. */
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

/** POST /v2/files/uploads */
export interface FileUploadInitInput extends CommandContext {
  spaceId: SpaceId;
  name: string;
  mime: string;
  /** Declared size; uploadComplete refuses a mismatch (payload_too_large above the limit). */
  sizeBytes: number;
  /** SHA-256 of the blob, lowercase hex; verified at uploadComplete. */
  checksumSha256: string;
  /** Optional anchor: on complete, the file entity is `attached_to` this entity. */
  entityId?: EntityId | null;
}

export interface FileUploadGrant {
  uploadId: string;
  /** PUT target for the raw bytes (server-relative or absolute). */
  uploadUrl: string;
  token?: string | null;
  expiresAt: string;
  /** The deployment's effective per-blob size limit. */
  maxSizeBytes: number;
}

/**
 * POST /v2/files/uploads/:uploadId/complete — verifies size + checksum,
 * creates the `file` entity; result is a CommandResult whose `entity` is the
 * new file detail. POST /v2/files/uploads/:uploadId/abort releases the slot.
 * Both take only the command context (ids travel in the path).
 */
export interface FileUploadCompleteInput extends CommandContext {
  clientMutationId: string;
  /** Finalized `file -> attached_to -> target` edges created atomically. */
  targets?: EntityId[];
}
export type FileUploadAbortInput = CommandContext;

/**
 * GET /v2/files/:fileEntityId/download — the authorized, entity-scoped byte
 * stream. NOTE: this is the one read that returns raw bytes, NOT the DEV-6
 * JSON envelope (content-type/content-length from file state; errors still
 * use the wire error body). `bridge.fetchBlob` — cross-node blob fetch over
 * the asymmetric bridge — is RESERVED for Phase 2 and must answer an honest
 * 501 until built (DEV-13).
 */

// --- W0 amendment DTOs -------------------------------------------------------

export interface AddMessageAttachmentsInput {
  clientMutationId: string;
  expectedVersion: number;
  fileEntityIds: EntityId[];
}
export type RemoveMessageAttachmentsInput = AddMessageAttachmentsInput;

export interface MessageDeliveryQuery {
  cursor?: Cursor;
  limit?: number;
}

export type MessageDeliveryStatus =
  | 'pending' | 'dispatching' | 'delivered' | 'failed_retryable'
  | 'failed_permanent' | 'unknown' | 'expired' | 'cancelled';

export interface MessageDeliveryRecord {
  deliveryId: string;
  messageId: EntityId;
  sourceWorkSessionId: EntityId | null;
  targetWorkSessionId: EntityId;
  status: MessageDeliveryStatus;
  attemptNo: number;
  failureReason: string | null;
  reservedAt: string;
  claimedAt: string | null;
  settledAt: string | null;
  updatedAt: string;
}

/**
 * One chat turn this message queued (176).
 *
 * A chat's delivery ledger is `chat_turns`, not `session_message_deliveries`:
 * the latter's target column FKs `work_sessions` and a chat delivery cannot be
 * a row in it (blocker B3). Without this arm, `messages.delivery.get` — and
 * therefore `tm8 message send --wait settled` — would report "no deliveries"
 * for a message that DID wake a chat, which is a worse answer than none.
 */
export interface MessageChatTurnRecord {
  chatId: EntityId;
  turnId: string;
  state: 'queued' | 'running' | 'completed' | 'error';
}

export interface MessageDeliveryView {
  message: MessageView;
  deliveries: MessageDeliveryRecord[];
  /**
   * ADDITIVE and OPTIONAL, under the rolling-node rule every additive field
   * here carries: a node that predates 176 omits the key, and its absence means
   * "this node cannot tell you", never "this message woke no chat".
   */
  chatTurns?: MessageChatTurnRecord[];
}

export type HandoffDeliveryStatus = 'prepared' | 'dispatching' | 'delivered' | 'refused' | 'unknown';
export type HandoffRecordStatus = 'pending' | 'recorded' | 'failed' | 'withdrawn';

export interface ShareProjectionEnvelope {
  entityId: EntityId;
  kind: EntityKind;
  title: string;
  contentVersion: number;
  sourceSpaceId: SpaceId;
  body: string;
  bodyBytes: number;
  truncated: boolean;
  omittedFields: string[];
}

export interface SendHandoffInput {
  clientMutationId: string;
  sourceEntityId: EntityId;
}

export interface HandoffListQuery {
  deliveryStatus?: HandoffDeliveryStatus[];
  recordStatus?: HandoffRecordStatus[];
  cursor?: Cursor;
  limit?: number;
}

export interface WithdrawHandoffInput {
  clientMutationId: string;
  expectedRecordVersion: number;
  reason?: string;
}

export interface HandoffView {
  handoffId: string;
  sourceEntityId: EntityId;
  targetWorkSessionId: EntityId;
  deliveryStatus: HandoffDeliveryStatus;
  recordStatus: HandoffRecordStatus;
  sourceSnapshot: ShareProjectionEnvelope;
  envelopeHash: string;
  sourceMissing: boolean;
  recordVersion: number;
  withdrawnBy: ActorSummary | null;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FeedScope =
  | 'direct_v1'
  | 'session_chat_v1'
  | 'channel_threads_v1'
  | 'thread_v1'
  | 'task_discussion_v1';
export type FeedVia =
  | 'subject'
  | 'anchored'
  | 'authored'
  | 'replies'
  | 'caused'
  | 'thread'
  | 'derived_thread'
  | 'derived_task'
  | 'derived_session';

export interface EntityFeedQuery {
  scope?: 'default' | FeedScope;
  order?: 'newest' | 'oldest';
  around?: `message:${string}` | `activity:${string}`;
  cursor?: Cursor;
  limit?: number;
}

export interface DeliverySummary {
  deliveryId: string;
  targetWorkSessionId: EntityId;
  /** Readable canonical session summary for direct navigation from a feed. */
  targetWorkSession?: EntitySummary | null;
  status: MessageDeliveryStatus;
  attemptNo: number;
  failureReason: string | null;
  updatedAt: string;
}

export interface FeedItemBase {
  itemId: string;
  createdAt: string;
  sortId: string;
  via: FeedVia[];
  actor: ActorSummary | null;
  sourceWorkSessionId: EntityId | null;
  anchor: EntitySummary | null;
  logicalOperationId: string | null;
}

export type FeedItem =
  | (FeedItemBase & { itemKind: 'message'; message: MessageView; delivery: DeliverySummary[];
      /** Work-session siblings in this message batch (channel tag/spawn targets). */
      linkedWorkSessions?: EntitySummary[] })
  | (FeedItemBase & { itemKind: 'activity'; activity: ActivityItem });

export interface EntityFeedPage {
  resolvedScope: FeedScope;
  predicates: FeedVia[];
  items: FeedItem[];
  nextCursor: Cursor | null;
  previousCursor?: Cursor | null;
}

export type EntityContextSection = 'summary' | 'hierarchy' | 'connections' | 'messages' | 'activity' | 'actions';

/**
 * The v2 section names (c904 §2.10), then every core field a default v2 read
 * returns (#12, #33). `summary` is accepted as an alias of `assignment`,
 * `children`/`parent` of `hierarchy`, `acceptanceWrite` of `acceptance` and
 * `parentMessage` of `anchor`; `activity` is not a v2 section. v1 keeps
 * `EntityContextSection`.
 */
export type EntityContextV2Section =
  | 'assignment' | 'summary' | 'hierarchy' | 'blockers' | 'connections' | 'messages' | 'actions'
  | 'acceptance' | 'acceptanceWrite' | 'header' | 'assignees' | 'gate' | 'children' | 'parent'
  | 'story' | 'tasks' | 'anchor' | 'parentMessage' | 'attachments' | 'pages';

export interface EntityContextQuery {
  /**
   * Which DTO to return. Absent means v1 until the rollout step (M2/S5) flips
   * the default; `v1` stays reachable after it.
   */
  schema?: 'v1' | 'v2';
  /** v1 accepts `EntityContextSection`; v2 accepts `EntityContextV2Section`. */
  sections?: Array<EntityContextSection | EntityContextV2Section>;
  totalBytes?: number;
  /** v1 only. v2 budgets are total-only (c904 Q17). */
  sectionBytes?: number;
  /**
   * v2 only, with `sections: ['assignment']`: the UTF-8 byte offset of a body
   * page (c904 §2.4). Taken from the server's `assignment.expand`, never
   * computed by the caller.
   */
  offset?: number;
  /** `v2` returns the actions section as `ActionRows`; `v1` (default) as `PaletteAction[]`. */
  actionsSchema?: 'v1' | 'v2';
  /**
   * v2 only: continues the ONE paged section in `sections` (hierarchy,
   * blockers, connections, messages or story — a story cursor continues one
   * list of the story card). Context-owned: the token binds entity,
   * section, edge-type filter (or story list) and order, and is never an `entities.children`
   * or `entities.connections` cursor.
   */
  cursor?: string;
  /** v2 only, with `sections=connections` alone: one edge type, `anchored_to` included. */
  edgeType?: string;
  /**
   * v2 only. `resolved` (I9a): carry the RESOLVED selection header — the
   * native or derived one (version 0) when none is authored — and load it on
   * an explicit-sections read too. Absent or `authored`: the default, the
   * header only when one is authored, so a default read stays byte-identical.
   * Any other value is read as `authored`, with a `warnings[]` entry naming
   * the valid modes (instruct, don't refuse).
   */
  header?: string;
}

/**
 * Which selection header an entity read carries (I9a). `authored` (the
 * default): only an authored one, so reads of the entities nobody has written
 * a header for stay byte-identical (headers design §9.5). `resolved`: the
 * header launches actually read — authored, else native, else derived (at
 * version 0) — so a person can see what an unwritten header falls back to.
 */
export type EntityHeaderReadMode = 'authored' | 'resolved';

/**
 * GET /v2/entities/:id query. `header` is an {@link EntityHeaderReadMode};
 * any other value is read as `authored`, with a `warnings[]` entry.
 */
export interface GetEntityQuery {
  header?: string;
}

export interface EntityContextView {
  schemaVersion: 'tm8.entity-context.v1';
  root: EntitySummary;
  content?: { excerpt: string; source: 'entity' | 'message' | 'file'; truncated: boolean };
  parents: EntitySummary[];
  children: EntitySummary[];
  edges: EdgeView[];
  messages: MessageView[];
  /**
   * `PaletteAction[]` under `actionsSchema=v1` (default), `ActionRows` under
   * `v2` — or `[]` under either when the section was not requested or the
   * byte budget left no action row (then `truncated` is true).
   */
  actions: PaletteAction[] | ActionRows;
  provenance: { operation: OperationName; fetchedAt: string; eventSeq: number };
  cursors: Record<string, Cursor | null>;
  byteSize: number;
  truncated: boolean;
}

// ---------------------------------------------------------------------------
// entities.context v2 — `tm8.entity-context.v2` (specs c761 §3, c904 §2)
// ---------------------------------------------------------------------------

/** The MCP twin of an `expand` string: the same read as an operation call. */
export interface EntityContextExpandOp {
  operation: OperationName;
  params: Record<string, unknown>;
}

/**
 * A reference row (parent, child, session task, connection endpoint). `title`
 * is capped at 80 code points, the ellipsis included. A ref the root names but
 * the caller cannot read is `{id, unreadable:true}` and nothing else.
 */
export type EntityContextRef =
  | {
      id: EntityId;
      kind: string;
      title: string;
      status: string;
      titleTruncated?: true;
      deleted?: true;
    }
  | { id: EntityId; unreadable: true };

/** An unresolved `depends_on` target (c761 §3.3). */
export interface EntityContextBlocker {
  id: EntityId;
  title: string;
  status: string;
  resolved: false;
  titleTruncated?: true;
  deleted?: true;
}

export interface EntityContextAssignee {
  id: EntityId;
  name: string;
  /** Only on the caller's own row. */
  you?: true;
  /** Who assigned it, and when; absent when the edge never recorded them. */
  by?: string;
  at?: string;
}

/** Latest-N, emitted oldest→newest. `text` and `from` carry their caps. */
export type EntityContextMessage =
  | {
      id: EntityId;
      from: string;
      fromTruncated?: true;
      at: string;
      text: string;
      truncated?: true;
      replyTo?: EntityId;
      toMe?: true;
    }
  | { id: EntityId; from: string; fromTruncated?: true; at: string; redacted: true };

export interface EntityContextConnection {
  type: string;
  dir: 'out' | 'in';
  other: EntityContextRef;
  resolved?: boolean;
}

export type EntityContextGate =
  | 'none'
  | {
      kind: 'pr_merged';
      /** A tracked PR the caller cannot read is `{id, unreadable:true}` (c761 §6). */
      prs: Array<{ url: string; state: string; ci: string | null } | { id: string; unreadable: true }>;
      more?: true;
    };

export interface EntityContextAssignment {
  text: string;
  /** UTF-8 bytes of the WHOLE body, not of `text`. */
  bytes: number;
  complete: boolean;
  offset?: number;
  expand?: string;
  expandOp?: EntityContextExpandOp;
}

export interface EntityContextOmitted {
  section: string;
  kept: number;
  more: boolean;
  totalAtLeast?: number;
  reason: 'budget' | 'rowLimit' | 'fetchLimit';
  /**
   * The page that continues this list. Absent only while that page's consumer
   * has not shipped (section cursors: M2/S3b) — never a dead pointer (c904 Q12).
   */
  expand?: string;
  expandOp?: EntityContextExpandOp;
}

export interface EntityContextNotLoaded {
  section: string;
  /** Absent only while the expand's bounded consumer has not shipped (actions: #669). */
  expand?: string;
  expandOp?: EntityContextExpandOp;
}

export interface EntityContextError {
  section: string;
  code: string;
  retry: boolean;
}

export interface EntityContextV2View {
  schemaVersion: 'tm8.entity-context.v2';
  id: EntityId;
  kind: string;
  title: string;
  version: number;
  status: string;
  asOfSeq: number;
  /** Nearest parent only; `null` for a root entity. */
  parent?: EntityContextRef | null;
  // task
  priority?: string | null;
  gate?: EntityContextGate;
  assignees?: EntityContextAssignee[];
  assignment?: EntityContextAssignment;
  acceptance?: Array<{ id: string; done: boolean; text: string }>;
  /**
   * The write for `acceptance`: `acceptance` is the READ name, and the stored
   * member is `acceptanceCriteria`, so the list alone does not say how to
   * change it. Present while any criterion is unticked; `write` is the exact
   * command (unticked ids and current version filled in), `writeOp` its
   * operation call.
   */
  acceptanceWrite?: { write: string; writeOp: EntityContextExpandOp };
  /**
   * The AUTHORED selection header (headers design 01a0d31e §7), on the
   * default read. Core: never trimmed. Absent when none is authored, so the
   * header version is 0; its `version` is what `tm8 entity header set|clear
   * --expect-version` takes.
   */
  header?: EntityHeaderView;
  blockers?: EntityContextBlocker[];
  children?: EntityContextRef[];
  // doc
  outline?: Array<{ level: number; text: string; offset: number }>;
  outlineTruncated?: true;
  /**
   * skill, file, artifact (design 01a0d348 §4.1): the one call that fetches
   * the body, which never rides in the envelope — it lives outside it (a
   * file's bytes, an artifact bundle, a skill's filesystem body).
   */
  bodyFetch?: { expand: string };
  // work_session
  teammate?: string | null;
  agentTool?: string | null;
  model?: string | null;
  checkoutBranch?: string | null;
  startedAt?: string | null;
  exitedAt?: string | null;
  endedKind?: string | null;
  endedReason?: string | null;
  /** 299 (Spec D1): open | completed | stopped — the work, not the process. */
  outcome?: string | null;
  receiptMessageId?: string | null;
  /** 404: the last phase the launch's boot reached (`WorkSessionBootPhase`), while it boots or when it failed. */
  bootPhase?: string | null;
  tasks?: EntityContextRef[];
  /**
   * 330 (chat and work_session): the sessions this one launched — their
   * `launched_by` edges — live first. Not `children`: a launched session has
   * no parent.
   */
  launchedSessions?: EntityContextRef[];
  // chat
  runtimeState?: string | null;
  turnState?: string | null;
  turnCount?: number | null;
  lastTurnAt?: string | null;
  mode?: string | null;
  // project
  projectId?: string | null;
  // story (283): the page projected small for an agent.
  story?: EntityContextStory;
  // craft (304/322): its pages in page order (kind, title, id, position).
  pages?: EntityContextCraftPage[];
  // product craft (472): its three approvals as they stand. Loaded with `pages`.
  approvals?: EntityContextCraftApproval[];
  // message
  anchor?: EntityContextRef;
  parentMessage?: EntityContextRef | null;
  attachments?: Array<{ id: EntityId; name: string; bytes: number | null }>;
  // sections loaded only on request
  connections?: EntityContextConnection[];
  messages?: EntityContextMessage[];
  omitted: EntityContextOmitted[];
  notLoaded: EntityContextNotLoaded[];
  errors: EntityContextError[];
  /**
   * Present only when the read normalised something the caller sent — an
   * unknown `header` mode read as `authored` (I9a). Counted in the budget.
   */
  warnings?: ResultWarning[];
  budget: { requested: number; used: number };
}

/** `entities.context` answers v1 or v2, as `schema` selected. */
export type EntityContextResult = EntityContextView | EntityContextV2View;

export interface ClosedPromptPolicy {
  kernelTemplate: string;
  manifestMaxBytes: number;
  kernelMaxBytes: number;
  initialContextMaxBytes: number;
  rollingControlMaxBytes: number;
  allowedInjectionKinds: string[];
  untrustedEncoding: 'escaped-xml';
}

export interface ToolDiscoveryPolicy {
  rootHelpRef: 'tm8://help';
  preloadNouns: string[];
  semanticSearchEnabled: boolean;
  semanticMaxMatches: number;
  nounShardMaxBytes: number;
  commandShardMaxBytes: number;
  entityContextDefaultBytes: number;
  providerToolRegistrationAllowlist?: OperationName[];
}

export interface FeedPolicy {
  scope: FeedScope;
  pageSize: number;
  bodyExcerptBytes: number;
}

export interface ComposerInteractionPolicy {
  schemaRef: string;
  supportsReply: boolean;
  supportsAttachments: boolean;
  allowedAttachmentKinds: string[];
  operationBindings: OperationName[];
}

export interface InteractionProfileDraft {
  name: string;
  templateKey: string;
  templateVersion: number;
  promptPolicy: ClosedPromptPolicy;
  toolDiscoveryPolicy: ToolDiscoveryPolicy;
  feedPolicy: FeedPolicy;
  providerCaptureMode: 'explicit-only';
  composerPolicy: ComposerInteractionPolicy;
  /** Which Content surface a session pinned to this profile opens on. Absent
      means "defer to the pinned static template", which is what every draft
      written before this field existed meant implicitly. */
  initialContentSurface?: 'terminal' | 'chat';
  /** @deprecated Accepted and ignored (launch card v3, owner answer
      `index_always`): every launch renders `<context_index>`, whatever this
      says and whatever the node's `TM8_CONTEXT_INDEX` says. Kept so earlier
      drafts stay valid. */
  contextIndex?: boolean;
  /** Per-kind prompt byte budgets (§10 Q5); absent keys take the node default. */
  contextBudgets?: import('./context-budgets.js').ContextBudgets;
  /** Per-kind Jev score floors for the budget fill (§10 Q5; applied by Ask Jev, not spawn). */
  contextFloors?: import('./context-budgets.js').ContextFloors;
}

export type InteractionProfileStatus = 'draft' | 'active' | 'retired';

export interface ProposeInteractionProfileInput {
  clientMutationId: string;
  spaceId: SpaceId;
  draft: InteractionProfileDraft;
}
export interface UpdateInteractionProfileDraftInput {
  clientMutationId: string;
  expectedVersion: number;
  draft: InteractionProfileDraft;
}
export interface ValidateInteractionProfileInput { clientMutationId: string; expectedVersion: number }
export interface PreviewInteractionProfileInput { profileVersion: number }
export interface ActivateInteractionProfileInput {
  clientMutationId: string;
  validatedVersion: number;
  validatedHash: string;
  confirm: true;
}
export interface RetireInteractionProfileInput {
  clientMutationId: string;
  expectedVersion: number;
  confirm: true;
}
export interface SetTeammateProfileDefaultInput {
  clientMutationId: string;
  expectedVersion: number;
  profileId: EntityId | null;
}
export interface SetSpaceProfileDefaultInput {
  clientMutationId: string;
  expectedSettingsRevision: number;
  profileId: EntityId | null;
  confirmAgentGenerated?: true;
}

export interface InteractionProfileView {
  profileId: EntityId;
  spaceId: SpaceId;
  status: InteractionProfileStatus;
  currentDraftVersion: number;
  validatedVersion: number | null;
  validatedHash: string | null;
  activeVersion: number | null;
  activeHash: string | null;
  generatedByTeamMemberId: EntityId | null;
  retiredAt: string | null;
  version: number;
  draft: InteractionProfileDraft;
  /**
   * Advisory notes on a save (propose / updateDraft) that did not refuse it:
   * `context_budgets_over_ceiling` when `contextBudgets` promise more than the
   * initial-context ceiling holds beside the frame baseline (design 01a0d348
   * §10 Q5.6 — warned at save, trimmed and recorded at launch).
   */
  warnings?: ResultWarning[];
}

export interface ProfileValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface ProfileValidationView {
  profileId: EntityId;
  profileVersion: number;
  status: 'valid' | 'invalid';
  validatedHash: string | null;
  issues: ProfileValidationIssue[];
}

/** Sanitized, non-interactive projection: no prompt/tool/capture policy. */
export interface InteractionProfilePreview {
  profileId: EntityId;
  profileVersion: number;
  name: string;
  templateKey: string;
  templateVersion: number;
  feedPolicy: FeedPolicy;
  composerPolicy: ComposerInteractionPolicy;
  validatedHash: string | null;
  generatedByTeamMemberId: EntityId | null;
}

export interface TeammateProfileDefaultView {
  teamMemberId: EntityId;
  defaultInteractionProfileId: EntityId | null;
  version: number;
}

export interface SpaceProfileDefaultView {
  spaceId: SpaceId;
  defaultInteractionProfileId: EntityId | null;
  settingsRevision: number;
}

export interface InteractionProfilePinView {
  workSessionId: EntityId;
  pinRevision: number;
  profileId: EntityId | null;
  profileVersion: number | null;
  templateKey: string;
  templateVersion: number;
  resolvedHash: string;
  source: 'spawn_override' | 'teammate_default' | 'space_default' | 'core_default';
  createdAt: string;
}

export type InboxRecipient =
  | { type: 'member'; memberId: EntityId }
  | { type: 'team_member'; teamMemberId: EntityId };

export interface InboxListQuery {
  recipient?: InboxRecipient;
  spaceId?: SpaceId;
  unread?: boolean;
  cursor?: Cursor;
  limit?: number;
}

export interface InboxMarkReadInput {
  clientMutationId: string;
  recipient?: InboxRecipient;
}

// --- custom entity kinds (T-L4, R7–R9) --------------------------------------

/** Scalars ONLY (R8) — relations are edges, full stop. */
export type CustomFieldType = 'text' | 'number' | 'bool' | 'date' | 'enum';
export type CustomFieldValue = string | number | boolean | null;

export interface CustomFieldDef {
  name: string;
  type: CustomFieldType;
  required?: boolean;
  /** For `enum` fields. */
  values?: string[];
}

/** A row of the `entity_kinds` registry, as read by the KindRegistry. */
export interface EntityKindDef {
  id: string;
  kind: EntityKind;
  origin: 'core' | 'custom';
  /** Custom kinds are space-scoped; core kinds are global (null) [R7]. */
  spaceId: SpaceId | null;
  icon?: string | null;
  fieldSchema: CustomFieldDef[];
  /** Which universal capabilities are surfaced (all default on). */
  capabilities: Record<string, boolean>;
  createdBy?: EntityId | null;
  createdAt: string;
}

/** POST /v2/spaces/:spaceId/entity-kinds — custom kinds only (`c:*`). */
export interface EntityKindCreateInput extends CommandContext {
  kind: CustomEntityKind;
  icon?: string | null;
  fieldSchema: CustomFieldDef[];
  capabilities?: Record<string, boolean>;
}

/**
 * PATCH /v2/spaces/:spaceId/entity-kinds/:kind — additive-or-relaxing by
 * default (R9); a tightening edit is refused unless run as an explicit
 * admin backfill (`allowTightening`).
 */
export interface EntityKindUpdateInput extends CommandContext {
  icon?: string | null;
  fieldSchema?: CustomFieldDef[];
  capabilities?: Record<string, boolean>;
  allowTightening?: boolean;
}

// ---------------------------------------------------------------------------
// events.changes — the scoped change feed (spec doc 01a0cf35 §3)
// ---------------------------------------------------------------------------
//
// "Did anything I care about change since seq N?" answered as ONE line per
// changed entity rather than a replay of every event with its hydrated body.
// The digest names WHAT moved (`changes[]`) and WHO moved it (`actors[]`); the
// current state is one `tm8 entity context <id>` away, and exactly what happened
// is `--events` (thin rows) or `tm8 event list --entity <id>`.

/** The fewest bytes a caller may budget. 2 × the worst single entity + envelope headroom (§3.3). */
export const EVENT_CHANGES_MIN_TOTAL_BYTES = 8_192;
/** The most bytes a caller may budget — the same ceiling as `entities.context`. */
export const EVENT_CHANGES_MAX_TOTAL_BYTES = 32_768;
/** The default budget, measured as minified DTO bytes. */
export const EVENT_CHANGES_DEFAULT_TOTAL_BYTES = 16_384;
/** Rows one request examines before it stops with `more: true`. */
export const EVENT_CHANGES_MAX_EXAMINED = 2_000;
/** Entities one digest page carries before it stops with `more: true`. */
export const EVENT_CHANGES_MAX_ENTITIES = 50;
/** A scope that resolves to more ids than this is refused (`scope_too_large`), never truncated. */
export const EVENT_CHANGES_MAX_SCOPE_IDS = 1_000;
/** Newest messages listed per task / doc / project (and any other) anchor. */
export const EVENT_CHANGES_MESSAGE_CAP = 3;
/** Newest messages listed per chat or session anchor. */
export const EVENT_CHANGES_CHAT_MESSAGE_CAP = 10;
/** Title and excerpt bounds. */
export const EVENT_CHANGES_TITLE_CHARS = 80;
export const EVENT_CHANGES_EXCERPT_CHARS = 120;
// A first group that exceeds the budget only because its titles/excerpts are
// multi-byte is cut to fit in UTF-8 bytes (marked `truncated`) before it is
// refused with `digest_group_too_large`.

/**
 * `details.reason` values an `events.changes` refusal carries. `CommandErrorCode`
 * is a closed union, so these ride an existing code (`invalid_cursor`,
 * `invalid_input`, `payload_too_large`) and the CLI renders `<reason>: <hint>`.
 */
export type EventChangesRefusal = 'index_incomplete' | 'scope_too_large' | 'digest_group_too_large';

/** The selectors, echoed back as the request resolved them. Absent keys were not given. */
export interface EventChangesScope {
  entity?: EntityId[];
  anchor?: EntityId[];
  subtree?: EntityId[];
  kind?: string[];
  change?: string[];
}

/** Set when `after` reached below the oldest retained event: that range is unknown, not unchanged. */
export interface EventChangesGap {
  after: number;
  oldestRetained: number;
}

/** One new message, rolled up under its anchor. The excerpt is untrusted content. */
export interface EventChangeMessage {
  id: EntityId;
  author: string | null;
  /** The thread root this message replies under, or null for a root message. */
  replyTo: EntityId | null;
  /** The message mentions the caller. */
  toMe: boolean;
  excerpt: string;
  truncated: boolean;
}

/**
 * One changed entity. `v` is the current version, read in the same snapshot as
 * the scan: valid as `--expect-version` for a mutation, and it may be newer than
 * `through` when `more` is set.
 */
export interface EventChangeEntry {
  id: EntityId;
  kind: string;
  /** Null only for a hard-deleted entity reported from its captured spine. */
  title: string | null;
  /**
   * Absent when it is the one `--subtree` root the request named (every direct
   * child would repeat it); `null` means no parent.
   */
  parentId?: EntityId | null;
  v: number | null;
  /** Tasks and work sessions only, and only when this window created the entity or moved its status. */
  status?: string;
  /** The last examined seq that changed this entity. */
  lastSeq: number;
  /** Closed vocabulary — see `tm8 help event changes`. */
  changes: string[];
  actors: string[];
  /** Present when new messages rolled up under this entity. Newest first. */
  messages?: EventChangeMessage[];
  /** Exact count of new messages examined; absent (see `messagesTotalAtLeast`) when `more` is set. */
  messagesTotal?: number;
  /** A lower bound, when the page stopped early (`more: true`). */
  messagesTotalAtLeast?: number;
  /** Rows were trimmed to the per-anchor cap; `messagesNext` pages the rest. */
  messagesMore?: boolean;
  /** `tm8 entity context <anchor-id> --sections messages --cursor <c>`: the context's own messages-section cursor. */
  messagesNext?: string;
}

/** One `--events` row: exactly what happened, with ids instead of bodies. */
export interface EventChangeThinRow {
  seq: number;
  type: string;
  id: EntityId | string;
  kind?: string;
  v?: number;
  edge?: string;
  src?: EntityId;
  dst?: EntityId;
  anchor?: EntityId;
  entity?: EntityId;
  verb?: string;
  status?: string;
  actor?: string | null;
}

/**
 * The digest. "Unchanged" means ONLY `changed.length === 0 && !more && !gap`:
 * a short result is never "caught up". `through` is the cursor to resume from
 * (`--after <through>`), and `next` is that command spelled out.
 *
 * `scope` and `next` are omitted on an unchanged poll so that the answer a
 * poller sees most often stays under 100 bytes.
 */
export interface EventChangesView {
  scope?: EventChangesScope;
  since: number;
  through: number;
  more: boolean;
  gap: EventChangesGap | null;
  unresolved: EntityId[];
  changed?: EventChangeEntry[];
  /** `--events` only, in place of `changed`. */
  events?: EventChangeThinRow[];
  next?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLES — persistence, push / pull / use (styles spec 01a0fc22 v8 §3-§4,
// migration 284). The DOCUMENT shape and the resolver live in `style.ts`; this
// section is only the wire shapes of the `styles.*`, `identity.stylePrefs.*`
// and `spaces.styleDefault.*` operations.
//
// REFERENCES ARE TYPED STRINGS: `builtin:<slug>`, `personal:<uuid>`,
// `space:<uuid>`. They are plain `string` here and validated by
// `StyleRefStringSchema`, so the wire layer never depends on how the resolver
// spells its ref type.
// ─────────────────────────────────────────────────────────────────────────────

/** Where a personal style was pulled from, and how far upstream has moved since. */
export interface StylePulledFrom {
  id: EntityId;
  version: number;
  /** The space style's CURRENT version, or null when it is removed / invisible. */
  upstreamVersion: number | null;
}

/** A personal style in full (owner only). */
export interface PersonalStyleView {
  id: string;
  ref: string;
  title: string;
  description: string | null;
  tags: string[];
  version: number;
  doc: StyleDoc;
  resolvedHash: string | null;
  publishedAs: EntityId | null;
  /**
   * The space-style version this personal style's LAST push produced; null
   * when `publishedAs` is null. Send it as `styles.push`'s `expectedVersion`
   * to learn (409, `details.currentVersion` + `pushedBy`) that someone pushed
   * over you since (spec §9.2).
   */
  publishedVersion: number | null;
  pulledFrom: StylePulledFrom | null;
  createdAt: string;
  updatedAt: string;
}

/** A personal style as `styles.personal.list` rows it. */
export interface PersonalStyleSummary {
  id: string;
  ref: string;
  title: string;
  foundation: string;
  varCount: number;
  hasCss: boolean;
  tags: string[];
  version: number;
  resolvedHash: string | null;
  publishedAs: EntityId | null;
  /** As on `PersonalStyleView`. */
  publishedVersion: number | null;
  pulledFrom: StylePulledFrom | null;
  updatedAt: string;
}

/** A space style in full. */
export interface SpaceStyleView {
  id: EntityId;
  ref: string;
  spaceId: SpaceId;
  title: string;
  description: string | null;
  tags: string[];
  version: number;
  doc: StyleDoc;
  resolvedHash: string | null;
  pushedBy: EntityId;
  pushedAt: string;
  sourceOwnerIdentityId: string;
  sourcePersonalStyleId: string | null;
}

/** One `styles.list` row: built-ins first, then the space's styles. */
export interface StyleListRow {
  origin: 'builtin' | 'space';
  /** Entity id for a space style; the `builtin:<slug>` id for a built-in. */
  id: string;
  ref: string;
  title: string;
  foundation: string;
  varCount: number;
  hasCss: boolean;
  tags: string[];
  /** Entity version for a space style; `builtinRevision` for a built-in. */
  version: number;
  resolvedHash: string | null;
  pushedBy: EntityId | null;
  pushedAt: string | null;
  isDefault: boolean;
  inUseByMe: boolean;
  canPush: boolean;
}

export interface StylesListResult {
  items: StyleListRow[];
  /** The space default ref; flagged when it points at a removed style. */
  defaultStyle: string;
  defaultDangling: boolean;
}

export interface PersonalStylesListResult {
  items: PersonalStyleSummary[];
}

/** `styles.get`: any of the three ref forms, with the resolved table. */
export interface StyleGetResult {
  origin: 'builtin' | 'personal' | 'space';
  ref: string;
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  version: number;
  doc: StyleDoc;
  resolvedHash: string | null;
  resolved: ResolvedStyle;
  warnings: StyleWarning[];
  personal?: PersonalStyleView;
  space?: SpaceStyleView;
}

export interface PersonalStyleWriteResult {
  style: PersonalStyleView;
  warnings: StyleWarning[];
  clamped: StyleClamp[];
}

export interface SpaceStyleWriteResult {
  style: SpaceStyleView;
  warnings: StyleWarning[];
  clamped: StyleClamp[];
}

export interface PersonalStyleCreateInput {
  clientMutationId: string;
  title?: string;
  description?: string | null;
  foundation?: string;
  vars?: Record<string, string>;
  css?: string | null;
  tags?: string[];
  /** Copy a built-in or a space style instead of supplying a doc (same as pull). */
  from?: string;
}

export interface PersonalStyleUpdateInput {
  clientMutationId: string;
  expectedVersion: number;
  title?: string;
  description?: string | null;
  foundation?: string;
  /** MERGE PATCH: a key set to `null` is removed; absent keys are untouched. */
  vars?: Record<string, string | null>;
  /** Replace the whole map instead of merging (`--vars-replace`). */
  varsReplace?: Record<string, string>;
  css?: string | null;
  tags?: string[];
}

export interface PersonalStyleDeleteInput {
  clientMutationId: string;
  expectedVersion?: number;
}

export interface StylePushInput {
  clientMutationId: string;
  personalStyleId: string;
  spaceId: SpaceId;
  /** Omitted → the personal style's `publishedAs`, else a first push. */
  targetStyleId?: EntityId;
  expectedVersion?: number;
  title?: string;
  actorId?: EntityId;
}

export interface StylePullInput {
  clientMutationId: string;
  title?: string;
}

export interface StyleRemoveInput {
  clientMutationId: string;
  expectedVersion?: number;
  actorId?: EntityId;
}

export interface StylesResolveInput {
  doc: StyleDoc;
}

export interface StylesResolveResult {
  resolved: ResolvedStyle;
  warnings: StyleWarning[];
  clamped: StyleClamp[];
}

export interface StylesExportResult {
  ref: string;
  format: 'css' | 'json';
  only: 'set' | 'all';
  text: string;
}

/** What the prefs row keeps so a style survives losing access to its source (§3.4). */
export interface StylePrefsSnapshot {
  current: StyleDoc | null;
  dark: StyleDoc | null;
  currentHash: string | null;
  currentTitle: string | null;
}

export interface StylePrefsView {
  currentStyle: string;
  darkStyle: string | null;
  followOs: boolean;
  trustedCss: EntityId[];
  snapshot: StylePrefsSnapshot;
  revision: number;
  updatedAt: string;
}

/** `identity.stylePrefs.get`: `prefs` is null until the person first chooses. */
export interface StylePrefsGetResult {
  prefs: StylePrefsView | null;
}

export interface StylePrefsSetInput {
  clientMutationId: string;
  expectedRevision?: number;
  currentStyle?: string;
  darkStyle?: string | null;
  followOs?: boolean;
  trustedCss?: { add?: EntityId[]; remove?: EntityId[] };
}

export interface StylePrefsSetResult {
  prefs: StylePrefsView;
  resolved: { current: ResolvedStyle; dark: ResolvedStyle | null };
}

export interface SpaceStyleDefaultView {
  spaceId: SpaceId;
  /** `builtin:factory-light` (`BUILTIN_STYLE_IDS.light`) when no row exists (revision 0). */
  defaultStyle: string;
  setBy: EntityId | null;
  revision: number;
  updatedAt: string | null;
}

export interface SpaceStyleDefaultSetInput {
  clientMutationId: string;
  expectedRevision?: number;
  defaultStyle: string;
}
