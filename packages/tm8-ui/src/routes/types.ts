/**
 * Route grammar types (LLD §6, WLT §2.2 verbatim).
 *
 * Everything navigational is a URL (L8). The codec is FRESH: the old
 * `collab-v2/shell/router.ts:buildHash` is CONDEMNED (channel-route asymmetry,
 * SPEC-FINAL C-7) and is never imported, adapted, or consulted for shape.
 */
import type { EntityId, MenuViewRef, SpaceId } from '@tm8/contract';
import type { CollectionMode, GroupByKey, QueryFilter, SortKey } from '../domain';

/**
 * The Settings sections an address can open directly (`/settings/{section}`).
 * `space-credentials` and `space-links` are the SETTINGS HOMES the registry
 * names for the `credential` and `space_link` kinds (`KindConfig.settingsHome`):
 * their Home list and detail panel link here, because the human-only doors
 * (add, rotate, sign in, remove) live in those sections and nowhere else.
 */
export const SETTINGS_ROUTE_SECTIONS = [
  'overview', 'projects', 'menu', 'connectors', 'credentials', 'mcp-tokens', 'configs', 'space-credentials', 'space-links',
  'bridges', 'vault',
  'profile', 'account', 'my-sessions', 'linked-identities', 'members', 'invites', 'sessions', 'sharing',
  'axes', 'workflows', 'models', 'chat-defaults', 'kinds', 'danger',
  'node-credentials', 'filesystem-access',
] as const;
export type SettingsRouteSection = (typeof SETTINGS_ROUTE_SECTIONS)[number];
export const NODE_ADMIN_ROUTE_SECTIONS = ['credentials', 'filesystem', 'accounts', 'restarts', 'configuration'] as const;
export type NodeAdminRouteSection = (typeof NODE_ADMIN_ROUTE_SECTIONS)[number];

/**
 * The pages of the Observe mode that have an address of their own (`/observe/{page}`). The graph is a page of it too,
 * and keeps the address it always had, `/graph`.
 */
export const OBSERVE_PAGES = ['overview', 'talk', 'agents', 'agent', 'tokens', 'server', 'delivery', 'security', 'alerts'] as const;
export type ObservePage = (typeof OBSERVE_PAGES)[number];

/**
 * WHERE IN TALK (`/observe/talk`). Without a view it is who talks now, and with `line` too, with the conversation of these two
 * chosen. `earlier` is the conversations one after the other, and `messages` every message. What narrows that one down is in the
 * address too, so it can be linked to and Back finds it again. The page itself knows the words of `what` and `since`; one it
 * does not know is as if it were not there.
 */
export interface TalkPlace {
  view?: 'line' | 'earlier' | 'messages';
  /** The inside of one session. In the address it is `in`, because `session` there belongs to the panels. */
  session?: string;
  /** A group of agents by its key, `session` with it when they are helpers of one. */
  group?: string;
  who?: string;
  what?: string;
  since?: string;
  words?: string;
  /** The two of a conversation (`TalkPartyKey`). */
  a?: string;
  b?: string;
}

/** The agents (`/agents`), the same as a board, those that were cut off, one of them, and the pull requests beside them. */
export const AGENTS_PAGES = ['list', 'board', 'cut-off', 'agent', 'pull-requests'] as const;
export type AgentsPage = (typeof AGENTS_PAGES)[number];

/** TM8 Symphony (`/symphony`): the tasks, a new one, a chat, the teammates, and the Space as a town. */
export const SYMPHONY_PLACES = ['tasks', 'new', 'launch', 'chats', 'items', 'teammates', 'town'] as const;
export type SymphonyPlace = (typeof SYMPHONY_PLACES)[number];

/**
 * The three outer panel tabs, fixed order — the vocabulary of `t=`.
 *
 * `activity` was a member until 2026-08-19 and is deliberately NOT given a
 * `LEGACY_*` alias below: unlike `chat`→`transcript`, it was not renamed, it
 * was removed, and there is no current spelling to forward a link to. A URL
 * still carrying it decodes to the default tab and the codec REPORTS the drop,
 * which is the honest reading — the addressed surface no longer exists.
 */
export type PanelTab = 'content' | 'connections' | 'discussion';
export const PANEL_TABS: readonly PanelTab[] = ['content', 'connections', 'discussion'];

/**
 * Per-panel content surface, meaningful only for work_session panels. NEVER
 * expands the `t` vocabulary. Phase 1 preserves-and-clamps (D12).
 */
/*
 * Per-panel content surface. Named for work_session's five, and since
 * migration 177 it also carries the container's — `terminal` is SHARED (a
 * session's PTY and a container's exec PTY are the same surface word), and
 * `screen` and `logs` are the machine's own.
 *
 * ONE UNION RATHER THAN TWO, deliberately: the codec parses this slot
 * generically off `CONTENT_SURFACES` and clamps anything it does not know, so
 * a second per-kind vocabulary would need a second parse path and a second
 * clamp — and the panel that reads it is one component either way.
 */
export type ContentSurface =
  | 'terminal' | 'transcript' | 'changes' | 'git' | 'debug' | 'graph' | 'context'
  | 'screen' | 'logs';
export const CONTENT_SURFACES: readonly ContentSurface[] = [
  'terminal',
  'transcript',
  // `changes` is the REVIEW surface — which files changed, what is in them,
  // what goes into the next commit. `git` next to it is the LANE surface —
  // which branch this is, how far it has moved, and the verbs that move it.
  // Two questions, two surfaces; folding them made one panel with two jobs.
  'changes',
  'git',
  'debug',
  'graph',
  // A session's LAUNCH CONTEXT — every selection that went into its launch.
  // It was a section of the Links page; with Links moved to the side column it
  // is one of the session's own surfaces (task 01a122b9).
  'context',
  // container (Design §13.1: content surfaces `screen | terminal | logs`)
  'screen',
  'logs',
];

/**
 * RETIRED TOKENS THAT STILL DECODE. `chat` was this slot's name until the
 * session panel's surface became the agent transcript, and links carrying it
 * are already in people's hands — in pasted URLs, in bookmarks, in messages in
 * this app's own channels.
 *
 * The preserve-don't-rewrite ruling (DECISIONS.md) is why this exists and also
 * why it is one-directional: an old token is ACCEPTED on the way in and is
 * never EMITTED on the way out, so a link keeps working while the vocabulary
 * still retires. A URL that arrives as `chat` leaves as `transcript` the next
 * time the route is written.
 */
export const LEGACY_CONTENT_SURFACES: Readonly<Record<string, ContentSurface>> = {
  chat: 'transcript',
};

/** `origin = {slug}[.{mode}]`, registry-validated. */
export interface Origin {
  slug: string;
  mode: CollectionMode | null;
}

/** `q` codec v1 payload — a strict subset of `CollectionQuery`. */
export interface QValue {
  v: 1;
  filters?: QueryFilter;
  sortBy?: SortKey;
  groupBy?: GroupByKey;
  /**
   * The phone list's narrowing, as the CHOICES the reader made rather than the
   * filter they compile to: `cat` is a status-tab id (or `all` / `open`), `on`
   * is `specId:optionId` pairs from the kind's own `list.filters`. Kept as
   * choices because a filter cannot be read back into which boxes were ticked
   * (a tab and an archived option both write `deleted`). Additive: a build
   * that does not know `pick` ignores it and keeps `filters`/`sortBy`.
   */
  pick?: ListPick;
}

/** See `QValue.pick`. */
export interface ListPick {
  cat?: string;
  on?: readonly string[];
}

/**
 * The Cockpit stages that are NOT an entity.
 *
 * The Cockpit's centre berth holds one of three things: the conversation, an
 * entity (addressed by the panel stack), or one of these. Only these need a
 * name in the route, because the other two already have addresses.
 */
export type CockpitStage = 'fleet' | 'graph';
export const COCKPIT_STAGES: ReadonlySet<CockpitStage> = new Set(['fleet', 'graph']);

/**
 * The unified Home's ROOT (task 01a00932, UNIFIED-HOME-DESIGN.md D1): which
 * population its left column lists — one collection kind (by slug, the same
 * registry-validated vocabulary `origin` uses) or the chat threads, with the
 * open conversation optionally addressed. Absent ⇒ the viewer's remembered
 * root (D15 memory), which is what keeps a bare `/home` link personal.
 */
export type HomeRootTarget =
  | { type: 'kind'; slug: string }
  | {
      type: 'chats';
      threadId: EntityId | null;
      /**
       * `?stage=` — which COCKPIT STAGE is up: the fleet this conversation
       * orchestrates, or its entity graph. The other occupant of that berth
       * is an entity, which is addressed by the panel stack rather than here,
       * so this names only the stages that are not entities.
       *
       * A URL rather than component state, for the reason `?graph=full` was
       * one before it: Back closes the stage, a reload restores it, and a
       * viewer can SEND someone the fleet of a conversation. A stage nobody
       * can link to is a stage nobody shares.
       *
       * LOSSY-TOLERANT, inherited verbatim from the parameter it replaces: any
       * unrecognised value is silently ignored at parse and degrades to the
       * plain conversation. A stale or foreign link must never crash and must
       * never announce itself.
       *
       * REPLACES `graph`/`gf`. The Cockpit ruling retires the fullscreen graph
       * dialog and the facet rail that edited `gf`, and `gf` was OPAQUE to
       * this layer by design — carrying an unreadable parameter forward for a
       * UI that no longer exists is how dead vocabulary outlives its feature.
       */
      stage?: CockpitStage | null;
      /**
       * `?about=` — the entity a NEW conversation started here is about,
       * written as an `about` edge by `chat.start`.
       *
       * IT IS AN ADDRESS BECAUSE THE VERB THAT SETS IT IS A NAVIGATION.
       * "Chat about this" sits on a row's action cluster and on the Chats
       * list header, and neither has anywhere to ask for a teammate, a model
       * and a mode — so the verb opens Home's composer with the subject bound
       * and the human commits it there. Carrying that binding in component
       * state would lose it on a reload and make it unshareable, which is the
       * same argument `?stage=` above makes for itself.
       *
       * ONLY MEANINGFUL WITH NO `threadId`. It configures the composer, and an
       * OPEN conversation's subject is already decided — so a link carrying
       * both names a thread and an intention that cannot both be honoured.
       * Parse keeps it (round-trip fidelity, the preserve rule) and the Home
       * screen ignores it once a thread is selected.
       *
       * LOSSY-TOLERANT like `?stage=`: any value that is not a plausible id is
       * simply not carried, and a subject that no longer exists resolves to a
       * chip that says so rather than blocking the composer.
       */
      aboutId?: EntityId | null;
    };

/** Where the view host points. One member per WLT §2.2 route line. */
export type NavView =
  | { view: 'home'; root?: HomeRootTarget | null }
  | { view: 'feed' }
  | { view: 'inbox' }
  | { view: 'workspace' }
  | { view: 'kind'; slug: string; mode: CollectionMode | null; q: QValue | null }
  /*
   * `originView` — THE COMPANION THAT IS A VIEW RATHER THAN A COLLECTION.
   *
   * `origin` names a KIND's collection and is registry-validated against a
   * slug, which is right for every screen the rail reaches by kind. It has no
   * way to name a VIEW: `messages`, `inbox` and `dashboard` are `MenuViewRef`s,
   * not kinds, so a view screen could not carry an open entity in its address
   * and both halves of the route<->stack loop skipped it.
   *
   * ADDITIVE RATHER THAN A WIDENED `Origin`, deliberately. Making `Origin` a
   * union would be tidier and would touch every consumer that reads
   * `origin.slug` — `companionOf`, `landingOfRoute`, `routeViewOf`, the codec —
   * and this lands on the router, which is the highest-risk file in this
   * program and cannot be captured until the instrument queue clears. A second
   * optional field breaks nothing that exists today and is deletable if the
   * union is later preferred.
   *
   * MUTUALLY EXCLUSIVE WITH `origin` BY CONSTRUCTION, not by assertion: the
   * codec reads ONE `origin=` parameter and decides which shape it is from the
   * `v-` prefix, so an address cannot carry both.
   */
  | {
      view: 'entity';
      entityId: EntityId;
      origin: Origin | null;
      originView?: MenuViewRef | null;
      /*
       * PR 1004 (story page). `full` = the Z4 full view (`?full=1`) — the bare
       * and origin-bearing forms already mean "the kind screen with this entity
       * open", so the full view needs its own mark. Drawn only for kinds whose
       * registry row sets `panel.fullView`. `hops` / `kinds` are the story
       * graph's view filter (`?hops=2&kinds=task,doc`), carried so a reload
       * and a shared link keep them. All three are omitted when unset, so
       * every address that existed before builds the same bytes.
       */
      full?: boolean;
      hops?: 1 | 2 | 3 | null;
      kinds?: readonly string[] | null;
    }
  | { view: 'channels' }
  | { view: 'channel'; channelId: EntityId; msg: EntityId | null }
  | { view: 'settings'; section: SettingsRouteSection | null; scope?: 'space' }
  | { view: 'settings'; section: NodeAdminRouteSection | null; scope: 'node' }
  /*
   * The four screens that rendered from the rail with NO route line, added by
   * the 2026-08-14 amendment to WLT §2.1/§2.2.
   *
   * These were not new features and this was not a widening of the app's
   * surface: `graph`, `files`, `git` and `messages` have been live
   * `MenuViewRef` members in `@tm8/contract` and live branches in `GateApp`'s
   * render switch. What they lacked was addressability — so their screens
   * could not be reloaded into, shared, or reached with the back button, and a
   * viewer sitting on the Graph had a URL claiming they were somewhere else.
   *
   * WLT §2.3 froze `ViewRef` as a "CLOSED v1 union" of six. The contract enum
   * already carried ten. The spec was the stale artefact here, not the code.
   */
  | { view: 'graph' }
  /*
   * OBSERVE'S PAGES (2026-12-22): what agents and the server are doing. `page`
   * null is the mode itself: its list of pages on a phone, Overview on a
   * desktop. `sessionId` is the session One agent shows (`/observe/agent/{id}`);
   * without one it shows the newest. `talk` is where in Talk, absent on its
   * first page.
   *
   * ROUTE-ONLY like `boardV2`, and for its reason: the stored menu already has
   * the seat of this mode (the `graph` group), and a second `MenuViewRef` would
   * cost a menu revision and a migration to say what the client can say.
   */
  | { view: 'observe'; page: ObservePage | null; sessionId?: EntityId; talk?: TalkPlace }
  /*
   * THE AGENTS and the pull requests by what they need (2026-12-23).
   * Route-only like Observe's pages. They are screens of Work, whose own route
   * is the tabs view, and their door is a button on the rail. `sessionId` is
   * the agent that the page `agent` shows (`/agents/agent/{id}`).
   */
  | { view: 'agents'; page: AgentsPage; sessionId?: EntityId }
  /*
   * TM8 SYMPHONY (2026-12-31): an interface of its own over the whole app, with one bar that holds every Space and its
   * tasks. Route-only, and no mode of the shell: it is drawn without the shell's frame. `id` is the task that is open
   * (`/symphony/tasks/{id}`), the one whose launch is being set up (`/symphony/launch/{id}`), the chat (`/symphony/chats/{id}`), the
   * doc, artifact or pull request (`/symphony/items/{id}`), or the task a new one goes under (`/symphony/new/{id}`).
   */
  | { view: 'symphony'; page: SymphonyPlace; id?: EntityId }
  | { view: 'files' }
  | { view: 'git' }
  | { view: 'messages' }
  /*
   * NEEDS YOU (2026-12-23): everything that waits for a person. Route-only like
   * Observe's pages: a screen of Work whose doors are the bell and the palette.
   * `rootId` is the open item, by the entity its requests count on.
   */
  | { view: 'needsYou'; rootId?: EntityId }
  /* The task Board (2026-08-16): a whole-centre kanban screen, flat segment,
     no parameters of its own — same posture as the four above. */
  | { view: 'board' }
  /*
   * Craft (2026-08-16; the `design` kind 2026-10-06, renamed `craft` by 322).
   * Bare `/craft` is the crafts home. `/craft/{craft}` opens one craft,
   * `/craft/{craft}/{page}` a page of it, and `/craft/{craft}/{page}/{nestedPage}`
   * a page of a craft that is itself a page (at most two page rows, so no deeper
   * segment). Each key is present only when the one before it is: the codec
   * drops a page without a craft, and a nested page without a page.
   * `/craft/{craft}/design` is a product's full design on one page.
   */
  | { view: 'craft'; craftId?: EntityId; pageId?: EntityId; design?: true }
  /*
   * The Help shelf (2026-08-19): whole-centre contents + reader. Addressable
   * even though Help is not in the default tab spine — its door is a bar
   * control, and a screen without a URL could not be linked to at all.
   *
   * `plate` (2026-08-20, the static Help library): WHICH of the 55 plates is
   * open, as its registry slug. Shaped exactly like `settings/{section}` — an
   * optional trailing segment, absent when the reader is on the contents.
   *
   * A SEGMENT AND NOT COMPONENT STATE, for the reason every other screen-level
   * selection here is one: a plate is the unit people SEND each other. Held in
   * `useState` it could not be linked to, could not be reloaded into, and Back
   * would leave Help entirely instead of returning to the previous plate.
   *
   * LOSSY-TOLERANT: an unknown slug decodes to `null` rather than failing the
   * route, so a link to a plate that has since been renumbered or retired opens
   * the contents instead of a broken screen.
   */
  | { view: 'help'; plate: string | null }
  /*
   * BOARD V2 (2026-08-18, Kind/Status/Category/Workflow program): the
   * universal board — any entity kind, columns = the four status categories
   * (or one kind's workflow states). Whole-centre, flat segment.
   *
   * ROUTE-ONLY like `newSession`, and for the same reason: a `MenuViewRef`
   * costs a contract enum widening, a menu revision and a DB migration
   * (`menu_view_registry`, the seeder parity pin). While v2 runs BESIDE the
   * shipping Board its tab is appended client-side by the shell instead —
   * when v2 replaces Board by a later decision, THAT change takes the
   * migration and this member migrates into `MenuViewRef`.
   */
  | { view: 'boardV2' }
  /*
   * WORKSPACE TABS (2026-10-06, Spec A/B): the tabbed entity workspace.
   * Route-only and client-added exactly like `boardV2`. `tab` is the entity
   * id of the active tab (`?tab=`); absent while a draft, the chooser or no
   * tab is active. `file` (`?fp=<projectId>&f=<path>`, 2026-10-07) is the
   * active read-only project file tab instead; the path is project-relative.
   */
  | { view: 'tabs'; tab?: EntityId; file?: { projectId: string; path: string } }
  /*
   * NEW SESSION (2026-08-16): the create screen that mints a task from a typed
   * prompt and spawns on it. Flat segment, no parameters.
   *
   * ROUTE-ONLY, AND DELIBERATELY NOT A `MenuViewRef`. The rail members above
   * are contract enum entries and adding one costs a menu revision and a
   * migration. This screen is reached from a quick action and from the
   * sessions empty state, not from the rail, so it needs addressability and
   * nothing else — `VIEW_REF_ROUTE` stays total over `MenuViewRef` without it.
   *
   * It carries no id because the screen exists BEFORE the thing it creates:
   * once the session is spawned the app replaces this route with the session's
   * own, so a New Session URL is never a link to a particular session.
   */
  | { view: 'newSession' }
  /*
   * A VOICE ROOM. Added 2026-08-14 to close a latent break, not to add a
   * feature.
   *
   * `domain/registry.ts:923` has emitted `#/s/{spaceId}/voice/{id}` since voice
   * channels shipped, and this codec could not parse it — the registry has been
   * handing out a link the app cannot read. The grammar always meant to carry
   * this route; only the codec was missing.
   *
   * It surfaced when deriving the shell's active target from `navStore` was
   * attempted: that requires EVERY reachable target to have a `NavView`, and
   * the rail genuinely emits voice targets. Without this member the derivation
   * silently drops the voice rooms.
   *
   * `voice_channel` keeps `strategy: 'special'` with `slug: null` — a room is
   * not a feed and gets NO `k/` collection view. One room, one route.
   */
  | { view: 'voice'; voiceChannelId: EntityId };

/** The panel-engine state the URL mirrors (LLD §11: the URL owns all of it). */
export interface PanelState {
  /** `p` — bottom→top. On Home the stack IS the Trail: the whole walk, of
   *  which `cursor` names the entry that renders (task 01a0c864 U2/U8). */
  stack: EntityId[];
  /** `pin` — pin order. */
  pinned: EntityId[];
  /**
   * `pc` — WHERE IN THE TRAIL the viewer stands, as the ENTITY'S OWN ID.
   *
   * `null` ⇒ THE TOP, and that default is the compatibility guarantee: every
   * link that exists today carries no `pc`, so it parses and renders exactly
   * as it does today (U8/D2).
   *
   * An id rather than an index because `normalize` can REMOVE an entry from
   * `stack` — it cross-filters against pins — and an index would then aim one
   * place to the left, at a real entity, with nothing to detect. An id
   * re-resolves to the same entity across that shift, and when the entity
   * itself was removed it is simply ABSENT: the cursor clamps to the top under
   * the standard drop notice rather than landing somewhere wrong.
   *
   * Well-defined only because the Trail cannot repeat an entity (a revisit
   * moves the cursor, ruled 2026-09-22). The two rules hold each other up.
   */
  cursor: EntityId | null;
  /** `t` — omitted pairs default to `content`. */
  tabs: Record<EntityId, PanelTab>;
  /** `contentSurface` — preserved verbatim, including Phase-2 `chat` (D12). */
  contentSurface: Record<EntityId, ContentSurface>;
  /** `session` — auto-opens only when `p` and `pin` are both absent. */
  session: EntityId | null;
  /**
   * `ca` / `ct` — THE CHAT SLOT (entity chat, design 01a0da4e §3.1): a chat
   * ABOUT one entity, open beside whatever the surface is showing.
   *
   * SEPARATE FROM `stack`, and that is the reason it exists at all: the stack
   * holds entity ids, and a chat that has not been started yet has none.
   * `thread: 'new'` is that chat — the composer with the subject bound — and
   * it becomes the created id (a REPLACE, never a push) the moment the first
   * message lands.
   *
   * Every layout reads this one field and places it its own way (Home's third
   * column, Work's centre, the phone's sheet); none of them owns a copy.
   * `null` ⇒ no chat is open, and the params are omitted.
   */
  chat: ChatSlot | null;
}

/** The chat slot's value — see `PanelState.chat`. */
export interface ChatSlot {
  /** The entity the chat is about. Always a real id. */
  about: EntityId;
  /** An existing chat about `about`, or `'new'` for the composer. */
  thread: EntityId | 'new';
}

export interface Route {
  spaceId: SpaceId;
  target: NavView;
  panels: PanelState;
}

/**
 * The classes a drop notice may name. R4-7: the notice names the CLASS, never
 * a raw ID, and one notice covers a whole settle.
 */
export type DropClass =
  | 'tabs'
  | 'cursor'
  | 'pins'
  | 'stack'
  | 'query'
  | 'origin'
  | 'mode'
  | 'session'
  | 'anchor'
  | 'chat';

export const DROP_CLASS_COPY: Readonly<Record<DropClass, string>> = {
  tabs: 'tab and surface state',
  /* NOT folded into `stack`: when `pc` is unreadable the Trail itself arrives
     whole and only the POSITION in it is lost. A notice saying open panels
     were dropped would name a loss that did not happen, which is worse than
     naming none — R4-7 asks the class to be actionable, not merely present. */
  cursor: 'your place in the trail',
  pins: 'pinned panels',
  stack: 'open panels',
  query: 'filter state',
  origin: 'where you came from',
  mode: 'layout choice',
  session: 'the session to open',
  anchor: 'the message anchor',
  chat: 'the open chat',
};

/**
 * The ONE generalized notice (R4-7): class-naming, no raw IDs. The NoticeHost
 * renders a single line per settle no matter how many params were discarded.
 *
 * IT NEVER NAMED THE CLASS, WHICH IS THE ONE THING R4-7 REQUIRES OF IT. The
 * sentence was a fixed string and `dropped` was accepted and ignored, so
 * `DROP_CLASS_COPY` — the table sitting directly above, written for exactly
 * this — had no reader at all. "Some state wasn't carried" is the sentence a
 * reader can do nothing with: it does not say whether they lost a filter they
 * can retype or three pinned panels they cannot reconstruct, which is the whole
 * difference between an inconvenience and a link they should ask to be resent.
 *
 * COMPOSED FROM THE TABLE, never restated beside it. A reworded entry has to
 * change this sentence too, and composition is what guarantees it does — the
 * same rule `attachRouter` applies to `REASONS` for the deferred-feature
 * notice, and the drift class this codebase keeps finding when it does not.
 *
 * Still ONE line for a whole settle, and still no raw ids: a viewer cannot act
 * on `ent_01H8…` and printing one leaks identifiers into a surface built to be
 * shared.
 */
export function dropNoticeText(dropped: readonly DropClass[]): string | null {
  if (dropped.length === 0) return null;
  /* Deduped and ordered by the table, not by arrival: the same class can be
     dropped by more than one tier in one settle, and a sentence whose word
     order depends on the drop order would read differently for the same loss. */
  const named = (Object.keys(DROP_CLASS_COPY) as DropClass[])
    .filter((cls) => dropped.includes(cls))
    .map((cls) => DROP_CLASS_COPY[cls]);
  if (named.length === 0) return null;
  const list =
    named.length === 1
      ? named[0]
      : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  /* CAUSE-NEUTRAL, DELIBERATELY. One function serves two callers: `parse`
     discards params that were UNPARSEABLE, `build` drops them to respect the
     2048 cap. The old sentence hedged across both with "too long or malformed",
     and naming one cause here would make the notice confidently wrong half the
     time. The CLASS is what R4-7 requires and what the reader can act on; the
     cause is not knowable at this seam and is not claimed. */
  return `Some of this link couldn’t be carried: ${list}.`;
}

export interface ParseOutcome {
  /** `null` ⇒ no addressable space in the hash: render the space picker. */
  route: Route | null;
  /** Params discarded atomically because they were unparseable. */
  dropped: DropClass[];
}

export interface BuildOutcome {
  hash: string;
  /** Params dropped whole to respect the 2048 cap, in the ruled order. */
  dropped: DropClass[];
}

export const MAX_HASH_LENGTH = 2048;

/**
 * THE ADDRESS THAT NAMES NOTHING — what the bar reads when this browser is not
 * pointed at anybody's space.
 *
 * `parse` returns a null route for it (the space picker renders) and
 * `createBrowserTarget` already treats an absent hash as this string, so it is
 * the one form that means "no destination" rather than "a destination that
 * failed to load". It was written as a bare `'#/'` literal in three places
 * before it had a name — the Server-switch address reset, both transport
 * fallbacks — and the sign-out reset made it four. A route the app can WRITE is
 * the codec's business (L8: never hand-assemble a hash), even when the route is
 * the empty one.
 */
export const UNADDRESSED_HASH = '#/';

export function emptyPanels(): PanelState {
  return { stack: [], pinned: [], cursor: null, tabs: {}, contentSurface: {}, session: null, chat: null };
}
