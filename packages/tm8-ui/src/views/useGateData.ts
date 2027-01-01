import { createRealFormsPort } from '../forms/real-port';
import { setDefaultFormsPort } from '../forms/seam';
import type { SkillPort } from '../skills/port';
import type { JevPort } from '../jev/port';
import type { SkillPreviewResult } from '@tm8/contract';
import { REFERENCE_KINDS, referenceCandidateRow, skillCandidateRow, type LaunchContextRow } from '../domain/launch-selection';
import type { LoadLaunchDefaults } from '../launch-selection/port';
/**
 * Gate boot: seam → domain store → the selectors the views hand to the panels.
 *
 * This is the ONLY place the shell touches the seam. Everything below it —
 * WorkspaceView, the panels, the rail — receives plain functions and arrays and
 * has no idea whether a fixture or a real node produced them, which is the
 * point of the seam being transport-shaped (LLD §10.1, C-3).
 *
 * Two laws it exists to enforce, both easy to break by accident elsewhere:
 *
 *  - **Liveness comes ONLY from `seam.liveness.statusOf`** (R-UI-5, §10.2.2).
 *    Nothing here derives a verdict from `activityAt` recency or any other
 *    summary field; `unknown` is returned when there is no snapshot, and
 *    `unknown` renders neutral, never live (D6).
 *  - **No kind literal reaches shell code** (§15.2). The panels are told WHICH
 *    kind to render by the caller, and the live set arrives from the seam's
 *    liveness snapshot — which IS the set of live session ids by the C-1
 *    definition, so the shell never issues a kind-filtered query to find them
 *    (B7).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  ActorSummary,
  AttentionRequestMutationResult,
  CollectionQuery,
  CommandResult,
  MessageBatchResult,
  Cursor,
  EdgeView,
  ExecutionSpawnInput,
  EntityCapabilities,
  EntityDetail,
  EntityId,
  MessageView,
  Page,
  PostMessageInput,
  EntitySummary,
  SpaceSettingsView,
  SpaceId,
  SpaceKindCounts,
  SpaceSummary,
  ProjectResource,
} from '@tm8/contract';
import { CollabError } from '@tm8/contract';
import { BOOT_WARMUP_GRACE_MS, bootIsWarming, isBusyRefusal } from './boot-warmup';
import { subscribeToSession } from '../auth/session';
import {
  loadSkillTriggerOptions,
  type SkillTriggerOption,
  type TriggerOption,
} from '../rich-input';
import type { ConnectionState, LivenessSnapshot, Seam, SessionLiveness } from '../data/seam';
import {
  browserWebSocketFactory,
  fixtureSeam,
  createRealSeam,
  type RealControls,
} from '../data';
import { isRealSeamEnabled } from './realSeamFlag';
import {
  ROW_QUERY_CACHE_CAP,
  createRecencyLedger,
  evictRowKeys,
} from './row-cache';
import {
  EVENT_REFRESH_CONCURRENCY,
  EVENT_REFRESH_MAX_WAIT_MS,
  EVENT_REFRESH_QUIET_MS,
  createCoalescedTrigger,
  runLimited,
} from './event-refresh';
import { createDomainStore, projectRows, selectConnectionsOf, type DomainStoreHandle } from '../data/project/domain-store';
import { resolveGraphEdges } from '../data/project/graph-edges';
import {
  CACHED_LAUNCH_KINDS,
  nodeKeyOf,
  readLaunchCache,
  writeLaunchCache,
} from '../data/launch-cache';
import { publishTeammateLooks } from '../bots/directory';
import { readLaunchRecents, rememberLaunchPick } from '../data/launch-recents';
import { launchDefaultsLoader } from '../data/launch-defaults-cache';
import { DEFAULT_WINDOW, windowSpec } from '../graph/model';
import { readLastSpace, writeLastSpace } from './last-place';
import { resolveMenu, type ResolvedMenu } from '../shell/menu-resolve';
import { toSessionRow } from '../terminal';
import { terminalActivitySource, useTerminalActivityMap } from '../terminal/activity';
import { useMessagePulses, type MessagePulse } from '../panels/list/useMessagePulses';
import { freshEntities } from '../domain/freshEntities';
import type { BoardSnapshot } from '../panels';
import {
  CORE_CHAT_LAUNCH_PRESENTATION,
  orderTeammatesByRecency,
  teammateLaunchModel,
  type LaunchCapacity,
  type LaunchMemory,
  type LaunchProfile,
  type LaunchProject,
  type LaunchTeammate,
} from '../domain/launch';
import { memoryEpistemics, memoryScopeOf } from '../domain/memory';
import { representedThreadMessageCount } from './message-thread';
import { SPACES_KEY, ofSpace, type Kept, type KeptStore } from '../data/kept';
import type { SpaceSessionHandle } from '../auth/space-sessions';
import {
  indexLinkedPullRequests,
  type LinkedPullRequestFacts,
} from '../pull-requests';

/** Frozen so an empty result keeps referential identity across renders. */
const EMPTY_ROWS: readonly EntitySummary[] = Object.freeze([]);
const EMPTY_LINKED_PULL_REQUESTS: readonly LinkedPullRequestFacts[] = Object.freeze([]);


/**
 * How many times one entity's detail or thread may be re-read after a FAILED
 * read. Eight attempts, spaced by `readRetryDelayMs`, spans several minutes —
 * deliberately longer than the 503 storm that produced this defect, because a
 * budget that expires DURING the storm strands the panel exactly as the old
 * never-retry rule did, just more slowly.
 *
 * The delay is consulted from RENDER, not from a timer: `renderPanel` calls
 * `pull` whenever the detail is missing, so the next render at or after
 * `nextAt` IS the retry. Nothing here schedules work of its own.
 */
const READ_MAX_ATTEMPTS = 8;

/**
 * Did the node give a FINAL answer about this entity? A 404/403/400 is not a
 * transient condition — the node looked and told us. Re-asking cannot change
 * it, and re-asking from a render-time caller is the unbounded loop wearing a
 * different hat. Anything else (a served 503, a proxy 502/504, an unreachable
 * node, the http client's own timeout abort) is worth another look.
 */
function isTerminalReadError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === 'not_found' || code === 'forbidden' || code === 'invalid_input';
}

/**
 * Backoff for a failed detail/thread read, on the same principle as
 * `bootRetryDelayMs`: an OVERLOADED node must be probed slowly, because the
 * retry is itself the load that is keeping it down. An unreachable node or a
 * timeout costs it nothing, so that ladder starts fast and stays tighter.
 */
function readRetryDelayMs(attempt: number, error: unknown): number {
  return isOverloadResponse(error)
    ? Math.min(3_000 * 2 ** (attempt - 1), 60_000)
    : Math.min(700 * 2 ** (attempt - 1), 15_000);
}

/**
 * One failed read's budget. `terminal` records that the node gave a FINAL
 * answer, which is what keeps a 404 from being forgiven by an unrelated
 * success later.
 */
interface ReadFailure {
  attempts: number;
  nextAt: number;
  terminal: boolean;
  /** Optional freshness generation for reads whose truth can advance. */
  revision?: number;
}

/** Detail and thread budgets are separate records under one map. */
function readKey(half: 'd' | 'm', id: string): string {
  return `${half}:${id}`;
}

function readBlocked(
  failures: Map<string, ReadFailure>,
  key: string,
  revision?: number,
): boolean {
  const failure = failures.get(key);
  if (failure === undefined) return false;
  // A newer message counter is a different read target. A stale response for
  // count N must not back off the first attempt to fetch N+1.
  if (revision !== undefined && failure.revision !== revision) {
    failures.delete(key);
    return false;
  }
  return failure.attempts >= READ_MAX_ATTEMPTS || Date.now() < failure.nextAt;
}

function recordReadFailure(
  failures: Map<string, ReadFailure>,
  key: string,
  error: unknown,
  revision?: number,
): void {
  // A terminal answer spends the whole budget at once: the node told us what it
  // knows and asking again cannot change it. Retrying a 404 from a render-time
  // caller is the unbounded loop with extra steps.
  const terminal = isTerminalReadError(error);
  const attempts = terminal ? READ_MAX_ATTEMPTS : (failures.get(key)?.attempts ?? 0) + 1;
  failures.set(key, {
    attempts,
    terminal,
    nextAt: Date.now() + readRetryDelayMs(attempts, error),
    ...(revision === undefined ? {} : { revision }),
  });
}

/**
 * A read just succeeded, so the node serves reads again. Budgets spent against
 * a node that was failing are evidence from a world that no longer exists —
 * drop them so those panels get another chance. This, rather than a socket
 * reconnect, is the signal that matches the failure this exists for: the WS
 * heartbeat never touches the DB pool, so the socket typically SURVIVES the
 * 503 storm that spends these budgets.
 */
function forgiveExhaustedReads(failures: Map<string, ReadFailure>): void {
  for (const [key, failure] of failures) {
    if (!failure.terminal && failure.attempts >= READ_MAX_ATTEMPTS) failures.delete(key);
  }
}

export interface GateGraphData {
  nodes: readonly EntitySummary[];
  edges: readonly EdgeView[];
  loading: boolean;
  error: string | null;
  now: string;
  refresh: () => void;
  /** The time window the canvas is READING, not filtering — see `loadGraph`. */
  window: string;
  setWindow: (id: string) => void;
  /** The page filled, so the window holds more than the canvas can show. */
  atCeiling: boolean;
  limit: number;
}

/**
 * How many nodes the canvas asks for. The server's own ceiling is higher; this
 * is the number the picture stays readable at, and it is exported so the
 * surface can say "the 150 most recent" rather than implying it got everything.
 */
const GRAPH_NODE_LIMIT = 150;

/** Order-independent key: two equal filters must not produce two cache rows. */
function stableKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableKey(v)}`).join(',')}}`;
}

/**
 * One read's worth of list: the ids the server returned, IN ITS ORDER, plus
 * the two facts that make paging expressible.
 *
 * `nextCursor: null` is the server saying "that was all". It is deliberately
 * NOT the same as the key being absent, which means "nobody has asked yet" —
 * conflating the two is what let a saturated 50-row first page report itself
 * as the whole collection.
 */
interface RowPage {
  ids: readonly EntityId[];
  nextCursor: Cursor | null;
  loading: boolean;
  /**
   * The server's count of the WHOLE match, when it volunteers one.
   * `Page.total` is optional in the contract and the facade does not populate
   * it today, so this is almost always `undefined` and callers must fall back
   * to "at least this many". Read through `pageStateOf`, never guessed at.
   */
  total?: number;
}

/** A kind that answered with nothing, or refused. Frozen: an empty result must
    keep referential identity or every consumer's memo churns. */
const EMPTY_PAGE: RowPage = Object.freeze({
  ids: Object.freeze([]) as readonly EntityId[],
  nextCursor: null,
  loading: false,
});

/**
 * The three coordinates that identify a list read, carried STRUCTURALLY.
 *
 * The previous code round-tripped them through the cache key and parsed them
 * back out with `key.split('::')` + `JSON.parse`, which is wrong the moment a
 * filter value contains `::` and gets worse with every coordinate added.
 * Keeping the record means the key can stay a pure identity function.
 */
interface PendingRead {
  kind: string;
  filter: unknown;
  sort?: CollectionQuery['sort'];
}

/** What a list needs to render its footer and decide whether to fetch more. */
export interface ListPageState {
  hasMore: boolean;
  loading: boolean;
  /** Exact size of the match, when the server volunteered it; else absent and
      the caller must say "N+" rather than invent a number. */
  total?: number;
  /** The rows are those of last time, and from when. Absent: they were read by this page. */
  asOf?: number;
}

/**
 * IDENTITY OF A READ. Two requests share rows exactly when all three
 * coordinates agree — which is also precisely when the server would answer
 * them identically, cursors included (a keyset cursor is bound to its query's
 * fingerprint, so a cursor from one sort is refused by another).
 */
const rowsKey = (kind: string, filter: unknown, sort: CollectionQuery['sort']): string =>
  `${kind}::${filter === undefined ? '*' : stableKey(filter)}::${sort ?? '*'}`;

/** The one place a list read is turned into a wire query. */
const queryFor = (space: SpaceId, read: PendingRead, cursor?: Cursor): CollectionQuery =>
  ({
    spaceId: space,
    kinds: [read.kind],
    ...(read.filter ? { filters: read.filter } : {}),
    ...(read.sort ? { sort: read.sort } : {}),
    ...(cursor ? { cursor } : {}),
  }) as unknown as CollectionQuery;

/**
 * Did the node ANSWER this failure, and was the answer "I am overloaded"?
 *
 * The distinction the boot retry runs on. `CollabError.status` cannot carry
 * it — the class recomputes 503 from the code, so a connection refused and a
 * served 503 look identical there. Only `details.httpStatus` (set by the
 * transport exactly when a response arrived) records that the node was
 * reachable and drowning rather than absent. 502/504 are the proxy saying the
 * same thing on the backend's behalf.
 */
function isOverloadResponse(error: unknown): boolean {
  const details = (error as { details?: Record<string, unknown> } | null | undefined)?.details;
  const status = details?.['httpStatus'];
  return status === 502 || status === 503 || status === 504;
}

/**
 * Backoff for the boot reads, and THE FIX for the request storm's feedback
 * half: against an OVERLOADED node the retry itself is the load.
 *
 * An unreachable node costs nothing to probe — a fast 1s→15s ladder gets the
 * workspace back the moment the node returns, and "retry forever" stays
 * correct because unreachable is a normal, transient state (restart, sleep,
 * a blip). A node answering 503 is the opposite case: it is up, saturated,
 * and every request we add holds its pool down. Measured on staging before
 * this existed: boot retries were ~50 req/s sustained and the node never
 * converged, because the retry rate exceeded the drain rate. So overload
 * starts at 5s and backs off to a 60s ceiling — still forever, never a
 * permanent error card, but slow enough that the node can drain.
 */
function bootRetryDelayMs(attempt: number, error: unknown): number {
  return isOverloadResponse(error)
    ? Math.min(5_000 * 2 ** attempt, 60_000)
    : Math.min(1_000 * 2 ** attempt, 15_000);
}

/**
 * Is re-asking THIS read worth anything?
 *
 * `unauthenticated` is a node ANSWERING that it refuses this credential, and
 * `not_found`/`forbidden`/`invalid_input` are the node answering that it looked.
 * No amount of re-asking changes a final answer, so these are handed back to the
 * whole-hydrate loop, which owns them exactly as it did before this split — the
 * `unauthenticated` park on the session store is that loop's job, not this one's,
 * and a per-read retry that swallowed it would spin forever against a refusal.
 *
 * Everything else — a served 503, a proxy 502/504, an unreachable node, the
 * transport's own timeout abort — is the transient class this fix exists for.
 */
function isRetryableBootError(error: unknown): boolean {
  if (error instanceof CollabError && error.code === 'unauthenticated') return false;
  return !isTerminalReadError(error);
}

/** A backoff wait that a cancelled boot can abandon instead of outliving. */
function sleepUntil(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** What `retryBootRead` needs from the hook to retry one read in place. */
interface BootReadContext {
  /** The generation guard. False ⇒ this boot is stale; stop, do not re-issue. */
  isCurrent: () => boolean;
  /** Aborted on unmount, so a backoff wait never outlives the component. */
  signal?: AbortSignal;
  /** Surfaces the failure while the retry keeps working. */
  onFailure: (error: unknown) => void;
  /**
   * Attempt budget. Omitted ⇒ FOREVER, which is the right answer for a read
   * that gates the workspace: an unreachable node is normal and transient, and
   * a boot that gives up turns every blip into an error card only a reload
   * clears. A read that runs AFTER first paint passes a budget instead — see
   * `recovering` in `hydrate`.
   */
  maxAttempts?: number;
}

/**
 * RETRY THE FAILED READ, NOT THE WORLD.
 *
 * Boot's gating reads used to share one fate: `Promise.all` rejects on the first
 * failure, and the space-open loop answered by resetting the store and re-running
 * the WHOLE of `hydrate` — so one slow read that tripped the transport timeout
 * discarded every good response alongside it and re-issued the lot against the
 * node that was already struggling, after up to 15s (60s on a 503) of dead wait.
 *
 * Wrapping each read here keeps every success. The read that failed is the only
 * one re-issued, and it is re-issued on the SAME overload-aware ladder — the
 * retry-forever posture of the gate is unchanged, it is simply no longer a
 * re-boot.
 *
 * This STRICTLY REDUCES the self-inflicted load the ladder exists to bound. The
 * old path put the whole read set on the wire per cycle whatever failed; the new
 * one puts as many reads as actually failed, and every fan-out it sits inside is
 * already bounded by `BOOT_READ_CONCURRENCY`.
 *
 * The generation guard is re-checked on BOTH sides of the wait: a retry is a new
 * resume point, and a space switched during the backoff must not be written into
 * by the read that wakes up after it.
 *
 * WHY THE BOOT READS DO NOT GET A SHORTER TIMEOUT THAN
 * `DEFAULT_REQUEST_TIMEOUT_MS`, which was the obvious companion change — fail a
 * wedged read fast into the path above instead of stalling the whole gate.
 * Rejected, on evidence:
 *
 *   1. There is no latency at which "slow" and "broken" separate. Measured on
 *      prod 2026-08-19, N identical concurrent `collections.query`, median:
 *      N=1 0.32s, N=8 0.64s, N=16 1.33s, N=24 2.03s, N=32 2.20s. The curve is
 *      LINEAR from N=4 with no cliff — these reads are CPU-bound on a 4-core
 *      box, so latency tracks concurrency and nothing else. A shorter deadline
 *      is therefore a bet on how many tabs and agents are booting at once, and
 *      the honest read of a linear curve is that the bet has no safe value. The
 *      absolute numbers move with the box's load (the parent analysis measured
 *      the same shape at ~2.8x these figures on a busier hour), which is exactly
 *      the point: a fixed threshold cannot track a moving multiplier.
 *   2. It would misfire precisely when it costs most. Several tabs booting
 *      together is both the case that makes reads slow and the case where
 *      converting slow into failed adds retries to a node that is already the
 *      bottleneck — the feedback loop `bootRetryDelayMs` exists to damp.
 *   3. `timeoutMs` is a property of the whole HTTP client, not of a request
 *      (see `createHttpClient`). Per-read deadlines would mean threading a new
 *      option through `RequestOptions`, `ops`, and every gating call site — real
 *      surface area spent on a change the measurements do not support.
 */
async function retryBootRead<T>(run: () => Promise<T>, ctx: BootReadContext): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error: unknown) {
      // A stale or final failure belongs to the caller, unchanged.
      if (!ctx.isCurrent() || !isRetryableBootError(error)) throw error;
      if (ctx.maxAttempts !== undefined && attempt + 1 >= ctx.maxAttempts) throw error;
      // HONESTY AND SELF-HEALING ARE NOT TRADED AGAINST EACH OTHER: on the gate
      // the reason renders while this loop keeps working, exactly as it did when
      // the whole hydrate was the unit of retry. A partial failure must not go
      // silent just because it now costs less to recover from.
      ctx.onFailure(error);
      await sleepUntil(bootRetryDelayMs(attempt, error), ctx.signal);
      if (!ctx.isCurrent()) throw error;
    }
  }
}

/**
 * `Promise.all` with a concurrency bound, for the boot reads that genuinely
 * need one request per item. The pool behind `/v2` is small (8 by default)
 * and shared by every tab; an unbounded fan-out of N kind queries plus one
 * connections read per teammate is how boot saturated it. Two at a time keeps
 * boot latency close to parallel while leaving the pool room to serve
 * everything that is not us.
 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index] as T);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Boot's request-concurrency bound for per-item reads. See `mapLimit`. */
const BOOT_READ_CONCURRENCY = 2;

/**
 * Kinds that are OPTION SETS rather than paged lists — the teammate picker and
 * the interaction-profile picker have to offer every row that exists, so their
 * boot read asks for the whole set instead of taking the server default.
 */
const LAUNCH_SOURCE_KINDS = new Set(['team_member', 'interaction_profile']);

/** The server's own `MAX_LIMIT`. Asking for more is an invalid_input refusal. */
const MAX_COLLECTION_LIMIT = 200;

/**
 * One launch row seeded from the browser cache, remembered so hydrate can
 * retract it. The version is the retraction's PRECONDITION — see `seededIds`.
 */
interface SeededRow {
  id: string;
  version: number;
}

/** Trailing debounce for persisting the launch cache. See its effect. */
const LAUNCH_CACHE_DEBOUNCE_MS = 1000;

export interface GateData {
  ready: boolean;
  spaceId: SpaceId;
  spaces: SpaceSummary[];
  /** Real membership of the active space, never inferred from result authors. */
  members: readonly ActorSummary[];
  /**
   * The space's task-axis registry, from the same `spaceSettings()` boot read
   * that carries membership — the axis pickers' vocabulary and the board's
   * axis group-by options are PER-SPACE DATA, never registry config. Empty
   * means the space defines none (or the read is not in yet), and the strip
   * renders no axis controls for it.
   */
  taskAxes: readonly import('@tm8/contract').TaskAxis[];
  /**
   * The space's workflow registry (W4, 132), off the SAME `spaceSettings()`
   * read — one row per `type` value naming the statuses its tasks may move
   * to. The strip narrows its options with it and the status board
   * pre-flights drops against it; empty means nothing narrows.
   */
  taskWorkflows: readonly import('@tm8/contract').TaskWorkflow[];
  /**
   * Re-read the axis registry NOW — after Settings > Axes lands a write, so a
   * new axis appears as a W1 picker (and a W3 group-by option) without a
   * reload. Axis writes emit no workspace event (`task_axes` rows are not
   * entities), so the event stream cannot do this on its own.
   */
  refreshTaskAxes: () => void;
  /** Re-read the space menu after a successful admin edit. */
  refreshMenu: () => void;
  /**
   * THE TWO TRIGGER SUBJECTS every rich input in this shell picks from.
   *
   * `mentionOptions` is the space's own membership projected into the picker's
   * shape — no second read, because `members` is already the authoritative
   * answer to "who can be mentioned here" and a mention id must be a member or
   * a team member for the write to be accepted.
   *
   * `skillOptions` is its own read (`loadSkillTriggerOptions`), and it keeps
   * the primitive's central distinction: `undefined` ⇒ the capability is not
   * established (not read yet, or the read failed) and `/` types plain text;
   * `[]` ⇒ a measured zero, so the control stays and the picker says there
   * are none. A failed read measured NOTHING and must not answer as a zero.
   */
  mentionOptions: readonly TriggerOption[];
  skillOptions: readonly SkillTriggerOption[] | undefined;
  /** The active identity's member actor in this space, when one is bound. */
  viewerActor: ActorSummary | null;
  menu: ResolvedMenu;
  connection: ConnectionState;
  /** Set when the first read failed — the reason, honestly held. */
  bootError: string | null;
  /**
   * The node's own error CODE for that failure, or `null` when the failure
   * carried none (a synthesized boot state, or a throw that is not a
   * `CollabError`).
   *
   * `bootError` alone cannot tell a REFUSAL from an OUTAGE, and the two call
   * for opposite things from the reader. `upstream_unavailable` is the node not
   * answering — transient, nothing to do but wait, and the boot loop's retry
   * genuinely does clear it. `forbidden` is the node having answered and said
   * no: waiting does not clear that, and telling someone it will is worse than
   * saying nothing, because they wait.
   *
   * Not hypothetical. A Space whose reads refused with `forbidden: not a member
   * of this space` was reported as "can't reach the tm8 node", by a reader
   * copying the only headline this shell would show them.
   */
  bootErrorCode: string | null;
  /**
   * The boot read failed, but only the way a node that is starting up fails:
   * it answered busy, or has not answered for less than the warm-up grace.
   * The shell keeps its loader up instead of the outage card. See `boot-warmup.ts`.
   */
  bootWarming: boolean;
  /**
   * The active server ANSWERED the boot read with `unauthenticated`. A node
   * that refuses the credential is a different fact from a node that cannot be
   * reached: the cure is a sign-in, not a retry — so while this is set the
   * boot loop waits on the session store instead of the backoff timer, and the
   * host renders the sign-in frame for this server instead of the retry card.
   */
  authRequired: boolean;
  /** Live set, verbatim from the seam snapshot. The ONLY source for `● N live`. */
  liveIds: readonly string[];
  /** THE verdict. Never computed in the UI. */
  livenessOf: (id: string) => SessionLiveness;
  /**
   * Rows for a (kind, filter, sort) triple — hydrated once, then served from
   * memory and kept current by the event stream.
   *
   * `sort` is a coordinate of the READ, not a post-hoc arrangement: the order
   * is Postgres's (`collections.ts` SORTS) and reaches the client only as the
   * order of the page. A caller that wants a different order must ask for it
   * here; there is no client-side re-sort of a server-ordered page.
   */
  rowsFor: (
    kind: string,
  ) => (filter?: unknown, sort?: CollectionQuery['sort']) => readonly EntitySummary[];
  /** Is there another page for this exact read, and is one in flight? */
  pageStateOf: (
    kind: string,
  ) => (filter?: unknown, sort?: CollectionQuery['sort']) => ListPageState;
  /** Append the next keyset page for this exact read. Idempotent while in flight. */
  loadMore: (kind: string) => (filter?: unknown, sort?: CollectionQuery['sort']) => void;
  /**
   * The BOARD's grouped read for a (kind, filter, groupBy) triple (A2).
   *
   * Same `collections.query`, plus `groupBy` — columns are the server's
   * `CollectionResult.groups`; the client never groups (L3). `undefined`
   * means in flight (the board renders skeletons). Kept current from the
   * durable stream: any event re-arms the cached keys, debounced, and the
   * stale snapshot keeps rendering until the fresh one lands — never a flash
   * of empty columns.
   */
  boardFor: (
    kind: string,
  ) => (filter: unknown, groupBy: string) => BoardSnapshot | undefined;
  /**
   * The rail's counters for one kind, or `undefined` when there is no answer
   * yet (not read, or a node that cannot serve them).
   *
   * `undefined` and `{ total: 0 }` are DIFFERENT and both are meaningful: the
   * first draws no number at all, the second draws a real zero. Collapsing
   * them would let an unavailable counter read as "this space is empty".
   */
  countsFor: (kind: string) => { total: number; unseen: number } | undefined;
  /** What was read of this server before, by this page or on an earlier visit. Absent: nothing is kept (no account, tests). */
  kept?: KeptStore | undefined;
  /** Re-read the counters now — after a local action that changed what is seen. */
  refreshCounts: () => void;
  detailOf: (id: string) => EntityDetail | undefined;
  /**
   * Server capability truth for one entity — SUMMARY FIRST, detail as fallback.
   *
   * THE ONE AUTHORITY, so a surface cannot accidentally consult a weaker
   * source. Every host used to inline `detailOf(id)?.capabilities`, which is
   * detail-only: a row straight off a list page is not in the detail cache, so
   * this answered `undefined` — "unknown" — and `capabilityGate` correctly
   * refused every gated verb on it. Run, Archive and Collections were drawn
   * and dead on every collapsed tile, and only an EXPANDED row ever asked for
   * the detail that would have freed them.
   *
   * The server now projects capabilities onto `EntitySummary` (same helper as
   * the detail projection, no extra query), so the row arrives already knowing
   * what it permits. Detail stays the fallback for two live cases: a node too
   * old to send the summary field, and an entity held in the detail cache
   * without a list row behind it.
   *
   * Still returns `undefined` when NEITHER source has an answer, and that
   * distinction is load-bearing — it is what `CheckingPermission` renders.
   * Absent is not "denied", and it is certainly not "allowed".
   */
  capabilitiesOf: (id: string) => EntityCapabilities | undefined;
  /**
   * Re-read one entity's detail NOW, whether or not it is already cached — for
   * a local write whose effect lives on the detail rather than in a counter.
   *
   * The attachment strip is the case that named it: an `attached_to` edge lands
   * on `detail.connections`, nothing about it bumps a counter, and the panel
   * that must show it is by definition the one whose detail is already cached.
   * `pull` cannot serve that (see its docblock) — it would early-return.
   *
   * REQUIRED, not optional. A host that forgets it draws a control that appears
   * to work and changes nothing, which is the defect this replaced; making it
   * required means the typechecker says so at the mount site.
   */
  refetchDetail: (id: string) => void;
  /**
   * CONTENT FRESHNESS, the two halves of it. `staleDetails` maps an id to the
   * version the node has announced while this client still holds an older
   * read; `freshenDetail` re-reads one such id, coalesced per id.
   *
   * Published as data rather than performed here because only a MOUNTED view
   * knows it is open, and re-reading every marked entity would spend the
   * node's capacity on panels nobody has on screen. `useDetailFreshness` is
   * the consumer, and `EntityDetailPanel` is where it is called — one place,
   * so every content-bearing kind converges without its body knowing this
   * exists. Optional so the dev harnesses and fixtures can mount a panel
   * without wiring a node.
   */
  staleDetails?: Readonly<Record<string, number>>;
  freshenDetail?: (id: string) => void;
  /** Live edge projection for a hydrated entity; unlike detail.connections it advances with events. */
  connectionsOf: (id: string) => import('@tm8/contract').Connections | undefined;
  /** Pool byte-activity, scripted in Phase 1 (§9.2 stub) — NEVER liveness. */
  activity: Readonly<Record<string, boolean>>;
  /**
   * Messages that JUST arrived, sender included, for the session tree's wire
   * pulse. Transient by construction: entries expire on their own, and this is
   * empty in the steady state. Not liveness, and not a substitute for the
   * thread — the durable message is in `messagesByAnchor` either way.
   */
  messagePulses: readonly MessagePulse[];
  /** Server-hydrated graph lens, projected live through entity/edge events. */
  graph: GateGraphData;
  /** Live task → tracked-PR facts projected from graph nodes and edges. */
  linkedPullRequestsOf?: (id: string) => readonly LinkedPullRequestFacts[];
  /** Launch resources from the active seam; never presentation fixtures. */
  launch: {
    /** ✦ Ask Jev's port, when the active seam carries one. */
    jev?: JevPort;
    loadSkillPreview?: (input: Parameters<SkillPort['preview']>[1]) => Promise<SkillPreviewResult>;
    teammates: readonly LaunchTeammate[];
    projects: readonly LaunchProject[];
    profiles: readonly LaunchProfile[];
    /**
     * Spawn-time memory hand-off (D3a). OPTIONAL on purpose: absent means the
     * `memory` kind has not been hydrated into this client, which is not the
     * same fact as "this space has no memories" — and the sheet renders those
     * two differently.
     */
    memories?: readonly LaunchMemory[];
    /** `launch.defaults` (I9): what a launch loads per selection group. */
    loadLaunchDefaults?: LoadLaunchDefaults;
    /** The launch's add pools (I9). Absent: not read into this client. */
    skillCandidates?: readonly LaunchContextRow[];
    referenceCandidates?: readonly LaunchContextRow[];
    capacity?: LaunchCapacity;
  };
  /** Hydrate a kind the viewer selected after boot. Idempotent. */
  ensureKind: (kind: string) => void;
  /** Switch the active space and hydrate its own menu, channels, and data. */
  selectSpace: (spaceId: SpaceId) => void;
  /** Add and immediately open a Space returned by the onboarding saga. */
  acceptSpace: (space: SpaceSummary) => void;
  /**
   * Drop a Space the viewer is no longer a member of (G6: they left it) and,
   * if it was open, open the next one. With none left, say so the way boot
   * does — zero spaces is a state, not a wait.
   */
  forgetSpace: (spaceId: SpaceId) => void;
  /**
   * D44: launch runs through the active seam's command path. Command patches
   * reconcile immediately and the durable event stream remains authoritative.
   */
  /** Spawn and return the authoritative work-session id for immediate focus. */
  spawn: (input: ExecutionSpawnInput) => Promise<EntityId>;
  /** The composer's dispatcher (Surface Audit): seam postMessage, then the
      anchor's thread re-read so the echo is on screen, not implied. */
  /**
   * RETURNS THE COMMAND RESULT, not void. The chat mutation journal settles a
   * pending row against the stored message ids, so a write that answers
   * nothing can only be settled by the event echo — later, and not at all if
   * that event is missed. Callers that do not need the result ignore it.
   */
  postMessage: (input: PostMessageInput) => Promise<CommandResult | MessageBatchResult>;
  /** The thread for an entity, hydrated by pull(). Absent = no read ran. */
  messagesOf: (id: string) => readonly MessageView[] | undefined;
  /** Reconcile a command's authoritative detail and every summary patch. */
  reconcileCommand: (result: CommandResult | AttentionRequestMutationResult) => void;
  seam: Seam;
  /**
   * WHICH NODE this browser is talking to — `nodeKeyOf(serverBaseUrl)`, the
   * key every per-node browser store is filed under (the launch cache, the
   * remembered space and target, the editable model catalog).
   *
   * ON THE DATA OBJECT because five panel hosts need it and only one of them
   * (GateApp) sits close enough to `activeServer` to derive it. Before this,
   * `GateApp` computed it locally and passed it down prop by prop; a host that
   * wanted it and was not on that path — the chat surface a panel body mounts
   * — had no way to ask, and defaulting to `'local'` would have silently
   * served one node's custom models on another.
   */
  nodeKey: string;
  domain: DomainStoreHandle;
}

/** Kinds the gate screen hydrates up front: the two workspace side panels. */
/** What is kept of a Space so that the next visit begins with it: what the frame needs, and the lists that were on the screen. */
interface LastTime {
  settings: SpaceSettingsView;
  viewerId: string | null;
  lists: Readonly<Record<string, { rows: readonly EntitySummary[]; total?: number | undefined }>>;
}
const LISTS_KEPT = 12;
const ROWS_KEPT = 60;
/** The first time soon, for a visit that is over in a moment. */
const KEEP_FIRST_MS = 600;
const KEEP_AFTER_MS = 2_000;

/** So many pages of a Space are held while the person is in another one. */
const DETAILS_ASIDE = 12;

/** The Space to begin with: the one the address names, or the one that was open last, or the first. */
function beginWith(list: readonly SpaceSummary[], addressed: string | null | undefined, nodeKey: string): SpaceSummary | undefined {
  const of = (id: string | null | undefined) => (id ? list.find((space) => space.id === id) : undefined);
  return of(addressed) ?? of(readLastSpace(nodeKey)) ?? list[0];
}

export interface GateOptions {
  leftKind: string;
  rightKind: string;
  /** Relative same-origin base. Named Servers use the local node's relay. */
  serverBaseUrl?: string;
  /**
   * The viewer's `tm8s_…` pass for the active server, read per request by the
   * transport. Omitted ⇒ requests carry no Authorization header and a
   * loopback node answers as the auto-owner (T-L7).
   */
  getAuthToken?: () => string | null;
  /**
   * W3 pinned space sessions for the active server. Every space the hook
   * opens is entered first (`auth.space.enter` on an enforcing server, a
   * no-op elsewhere), and the transport asks it for the credential.
   */
  spaceSession?: SpaceSessionHandle;
  /** Stable node/viewer scope for cursor persistence; contains no credential. */
  cursorScope?: string;
  /** Where lists are kept for the next visit (`data/kept.ts`). Absent: nothing is kept. */
  kept?: KeptStore | undefined;
  /** The Space that the address names, for a page that begins with one. It comes before the one that was open last. */
  addressedSpace?: string | null | undefined;
  /**
   * THE SEAM INJECTION PORT.
   *
   * Omitted — which is what every screen does — the hook constructs the seam
   * the flag selects, once, for the app's lifetime. Passing one is how a test
   * drives the event stream by hand: `onEvent` is the input side of the whole
   * live-update loop, and with no way to feed it, the only assertions
   * available are about reads, which is exactly the half that was already
   * working. Read once, on the same first render as the flag, for the same
   * reason: two seams would mean two event streams and one divided cache.
   */
  seam?: Seam;
}

/*
 * THE RETURN TYPE INCLUDES `pull`, WHICH IT ALWAYS RETURNED.
 *
 * The memo below is built as `GateData & { pull }` and this annotation was a
 * bare `GateData`, so the widening threw the field away at the boundary: every
 * caller that needed it had to re-assert it, and `MobileShellProps` carries a
 * `GateData & { pull?: ... }` intersection for exactly that reason. Stating it
 * here instead means callers stop re-declaring a fact this hook already knows.
 * Nothing about what is RETURNED changes — only what the type says about it.
 */
export function useGateData(options: GateOptions): GateData & { pull: (id: string) => void } {
  // One seam and one domain store for the app's lifetime. `useRef` rather than
  // `useMemo` because StrictMode may discard a memo, and a second seam would
  // mean a second event stream and a silently divided cache.
  /**
   * ONE SEAM FOR THE APP'S LIFETIME, and the flag is read ONCE at first render.
   *
   * `useRef` rather than `useMemo` because StrictMode may discard a memo, and a
   * second seam would mean a second event stream and a silently divided cache.
   * The flag read is inside the same guard for the same reason: swapping seams
   * mid-session would leave one stream still delivering into a store the other
   * is reconciling, so the flag is deliberately NOT reactive. CHANGING IT
   * REQUIRES A RELOAD — that is the contract, not an oversight.
   *
   * REAL BY DEFAULT since 2026-07-29 (`realSeamFlag.ts` carries the rules and
   * the reasoning): an un-opted browser session talks to the node. There is no
   * fall-back path — if the node is unreachable the boot read below rejects
   * and `bootError` holds the reason, because quietly substituting fixtures
   * would put invented entities on screen wearing the real ones' chrome.
   */
  const seamRef = useRef<Seam | null>(null);
  const ownsSeamRef = useRef(options.seam === undefined);
  if (seamRef.current === null) {
    seamRef.current = options.seam
      ? options.seam
      : isRealSeamEnabled()
      ? createRealSeam({
          ...(options.serverBaseUrl
            ? {
                baseUrl: options.serverBaseUrl,
                wsUrl: `${location.origin.replace(/^http/i, 'ws')}${options.serverBaseUrl}/v2/ws`,
              }
            : {}),
          // The local Server stays default-relative. A named Server uses the
          // same-origin relay above, so browser CORS never becomes transport.
          ...(options.getAuthToken ? { getAuthToken: options.getAuthToken } : {}),
          ...(options.spaceSession ? { spaceSession: options.spaceSession } : {}),
          ...(options.cursorScope ? { cursorScope: options.cursorScope } : {}),
          fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
          webSocketFactory: browserWebSocketFactory(WebSocket),
          origin: location.origin,
        })
      : fixtureSeam();
  }
  const seam = seamRef.current;
  // The questionnaire block's port rides the same seam, registered once for
  // its lifetime: the real `forms.*` port, or (a seam without the ops) the
  // honest unavailable port. Never fixtures.
  const formsPortRef = useRef(false);
  if (!formsPortRef.current) {
    formsPortRef.current = true;
    const formsOps = seam.commands.forms;
    setDefaultFormsPort(formsOps
      ? () => createRealFormsPort({
          ops: formsOps,
          entity: (id) => seam.entity(id as EntityId),
          onEvent: (cb) => seam.onEvent(cb),
        })
      : null);
  }
  const retainedEntityIdsRef = useRef<ReadonlySet<string>>(new Set());

  const domainRef = useRef<DomainStoreHandle | null>(null);
  if (domainRef.current === null) {
    domainRef.current = createDomainStore(seam, {
      retainedEntityIds: () => retainedEntityIdsRef.current,
    });
  }
  const domain = domainRef.current;
  const spaceGeneration = useRef(0);

  const [ready, setReady] = useState(false);
  /* The page is open on what was there last time, and the Space itself is not. Until it is, nothing is read for a list: what
     happened between such a read and the moment from which events come would be in neither. */
  const [early, setEarly] = useState(false);
  const [before, setBefore] = useState<Kept<LastTime> | null>(null);
  const settingsNow = useRef<SpaceSettingsView | null>(null);
  const [bootRevision, setBootRevision] = useState(0);
  /* The Spaces of last time, and the one to begin with, so that what is read of a Space is asked for at once and not after
     the list of them. The list is read all the same, and has the last word (see the effect that reads it). */
  const { kept, addressedSpace } = options;
  const [spaces, setSpaces] = useState<SpaceSummary[]>(() => kept?.peek<SpaceSummary[]>(SPACES_KEY)?.data ?? []);
  const [members, setMembers] = useState<readonly ActorSummary[]>([]);
  const [taskAxes, setTaskAxes] = useState<readonly import('@tm8/contract').TaskAxis[]>([]);
  const [taskWorkflows, setTaskWorkflows] = useState<readonly import('@tm8/contract').TaskWorkflow[]>([]);
  const [skillOptions, setSkillOptions] = useState<readonly SkillTriggerOption[] | undefined>(
    undefined,
  );
  const [viewerActor, setViewerActor] = useState<ActorSummary | null>(null);
  const [spaceId, setSpaceId] = useState<SpaceId>(() => beginWith(spaces, addressedSpace, nodeKeyOf(options.serverBaseUrl))?.id ?? ('' as SpaceId));
  const [menu, setMenu] = useState<ResolvedMenu>(() => resolveMenu(null));
  const [connection, setConnection] = useState<ConnectionState>(() => seam.getConnection());
  const [liveIds, setLiveIds] = useState<readonly string[]>([]);
  // WHO "ME" IS comes from `viewerActor` above, which `hydrate` already
  // resolves as the membership matching THIS space. The viewer-scoped filter
  // chips read `viewerActor?.id`; a second identity read here would be a
  // second source of the same truth, free to disagree with the first.
  // Undefined until the first successful read, and again for a node that
  // cannot serve them — DISTINCT from `{}` (a space that genuinely has no
  // entities). The rail draws no number in the first case and a real zero in
  // the second, so an unavailable counter never masquerades as an empty space.
  const [kindCounts, setKindCounts] = useState<SpaceKindCounts | undefined>(undefined);
  const [executionCapacity, setExecutionCapacity] = useState<LivenessSnapshot['capacity']>();
  const [linkedProjects, setLinkedProjects] = useState<readonly ProjectResource[]>([]);
  const [spaceDefaultProfileId, setSpaceDefaultProfileId] = useState<EntityId | null>(null);
  /**
   * The teammates this browser has actually launched in this space, most recent
   * first. React STATE rather than a read inside the launch memo, because the
   * memo has to re-run when a spawn appends to it — a `readLaunchRecents` call
   * in there would be invisible to the dependency array and the roster would
   * not reorder until the next space switch.
   *
   * Seeded per space in the space-open effect below, beside the launch cache it
   * is keyed like. `[]` until then, which orders the roster alphabetically —
   * the correct answer for a viewer who has not launched anything here yet.
   */
  const [launchRecents, setLaunchRecents] = useState<readonly string[]>([]);
  /**
   * The same value, readable from `spawn` without making it depend on it. See
   * the record site for why that dependency would be expensive and why the
   * write cannot live inside a `setLaunchRecents` updater.
   */
  const launchRecentsRef = useRef<readonly string[]>([]);
  /**
   * THE GRAPH READ'S ANSWER, KEPT — which it previously was not.
   *
   * `loadGraph` ingested a bounded response into the shared domain store and
   * then threw the response away; the canvas rendered every same-space value in
   * that store instead. Since every other read writes into the same store, the
   * canvas was unbounded BY CONSTRUCTION and grew as the viewer browsed — the
   * measured cause of "it shows a lot of entities". Holding `nodeIds` makes the
   * canvas exactly what the graph read returned.
   *
   * IDS, not summaries, per the row law below: the ids are the SELECTION and
   * the store is the truth, so an entity that changes while the canvas is open
   * redraws without a re-read.
   *
   * `activeSince` is the window that was ASKED FOR, and `atCeiling` says the
   * page filled — together they are the difference between "this is the last
   * day" and "this is as much of the last day as one page holds".
   */
  const [graphLoad, setGraphLoad] = useState<{
    phase: 'loading' | 'ready' | 'error';
    error: string | null;
    now: string;
    nodeIds: readonly string[];
    activeSince: string | null;
    atCeiling: boolean;
  }>(() => ({
    phase: 'loading',
    error: null,
    now: new Date().toISOString(),
    nodeIds: [],
    activeSince: null,
    atCeiling: false,
  }));
  const [graphWindow, setGraphWindow] = useState<string>(DEFAULT_WINDOW);
  const graphEventIds = useRef(new Set<string>());
  /**
   * ROWS ARE IDS NOW, NOT SUMMARIES — and that one change is what closed the
   * live loop.
   *
   * This used to hold the summaries a read returned. A cached row was then a
   * PHOTOGRAPH: correct at read time and frozen after it, so the only way to
   * see a change was to take the photograph again, which is why every update
   * path in this file was a re-read. The event stream reduced correctly into
   * the domain store the whole time and nothing rendered it.
   *
   * Splitting the two questions fixes it. This map answers the one the store
   * genuinely cannot — WHICH entities the server put in this (kind, filter)
   * list, in what order — and the store answers WHAT each of them currently
   * is. `projectRows` joins them on every render, so an event that changes an
   * entity changes the list, with no read and nothing to invalidate.
   */
  const [rows, setRows] = useState<Record<string, RowPage>>({});
  /**
   * Access order over `rows` keys, and the claims/in-flight sets an eviction
   * has to release with them. See `row-cache.ts` — the short version is that an
   * unbounded `rows` map pins `retainedEntityIds` open and makes the entity cap
   * unreachable, and that evicting a key without dropping its CLAIM produces a
   * list that renders empty forever.
   */
  const rowRecency = useRef(createRecencyLedger());
  /** The queue of render-recorded misses awaiting the drain effect below. */
  const pending = useRef(new Map<string, PendingRead>());
  /**
   * A missing read stays claimed until its cache entry exists.
   *
   * `pending` is only the queue waiting for the drain effect. That effect has
   * to clear the queue before it starts the requests, otherwise a later tick
   * would dispatch the same batch again. But clearing the queue used to make
   * every request look UNCLAIMED while it was in flight. Each response first
   * updates the shared entity store, which re-renders the screen; during that
   * render the sibling reads still had no cache entry and were queued again.
   * With several bands in flight their responses continually re-armed one
   * another — the production shape was hundreds of successful identical
   * `collections.query` calls until Chrome exhausted its own request budget.
   *
   * This set is the lifetime claim. A success or terminal empty result writes
   * the cache, so the claim can remain until that cache entry goes away — a
   * space switch clears both, and so does an LRU eviction (`releaseRowKey`),
   * because a claim outliving its page is a list that never reads again.
   *
   * DECLARED HERE, above `absorb`, only so the write path can release it.
   */
  const claimedReads = useRef(new Set<string>());
  /**
   * Keys with a `loadMore` page in flight. Guarded on a ref, not on `rows`: a
   * scroll sentinel fires several times inside one frame, and state written by
   * the first call is not visible to the second. Each of them would spend the
   * SAME cursor, fetch the same page and append nothing — the list stops
   * growing while looking busy. Also the LRU's pin set: evicting a key
   * mid-append would leave the appended page with no rows before it.
   */
  const pagesInFlight = useRef(new Set<string>());
  /**
   * FIRST PAGES ON THEIR WAY, by row key, whoever asked: boot, `ensureKind`, or
   * the drain of what `rowsFor` missed. Each used to know only of its own
   * reads, so a page that asks for a kind AND draws it read that list twice —
   * the start page does it for 13 kinds — and the panels' lists were read again
   * right after boot had read them (01a2af25, measured on a production build).
   */
  const listReads = useRef(new Set<string>());
  /**
   * THE COORDINATES OF EVERY LIVE ROW KEY, kept so a cached read can be ASKED
   * AGAIN. `pending` cannot serve this — the drain effect clears it before it
   * dispatches — and the key is a pure identity function, so it cannot be
   * parsed back into a read (that is exactly what `PendingRead`'s docblock
   * refuses to do). Read by the total re-probe below.
   */
  const rowReads = useRef(new Map<string, PendingRead>());

  /** An evicted key must take its claim with it, or `rowsFor` returns
      `EMPTY_ROWS` for it forever — the claim is what suppresses the re-read. */
  const releaseRowKey = useCallback((key: string) => {
    claimedReads.current.delete(key);
    pending.current.delete(key);
    rowReads.current.delete(key);
  }, []);

  /** Bound the row-query cache on every write. See `row-cache.ts`. */
  const boundRows = useCallback(
    (next: Record<string, RowPage>): Record<string, RowPage> =>
      evictRowKeys(
        next,
        rowRecency.current,
        ROW_QUERY_CACHE_CAP,
        pagesInFlight.current,
        releaseRowKey,
      ) as Record<string, RowPage>,
    [releaseRowKey],
  );
  const activity = useTerminalActivityMap(terminalActivitySource);
  const messagePulses = useMessagePulses(seam);
  // Which items glow as new or play their exit (domain/freshEntities.ts). The
  // domain store applies events on a 16ms batch, so a deleted row is already
  // marked leaving by the time it drops out of a list.
  useEffect(() => freshEntities.attach(seam), [seam]);

  /**
   * The event stream's own projection, subscribed. `useSyncExternalStore` and
   * not a `useEffect` + `setState` mirror: a mirror renders one frame behind
   * and tears under concurrent rendering, and the whole claim of this file is
   * that the screen agrees with the stream.
   */
  const entities = useSyncExternalStore(
    domain.store.subscribe,
    () => domain.store.getState().entities,
  );
  const details = useSyncExternalStore(
    domain.store.subscribe,
    () => domain.store.getState().details,
  );
  const edgeProjection = useSyncExternalStore(
    domain.store.subscribe,
    () => domain.store.getState().edges,
  );
  const messagesByAnchor = useSyncExternalStore(
    domain.store.subscribe,
    () => domain.store.getState().messagesByAnchor,
  );
  /**
   * Content the store knows is behind (`DomainState.staleDetails`). Subscribed
   * here and published on `GateData` so the panel that is MOUNTED on an id —
   * the only honest answer to "is this view open?" — can notice its own
   * staleness. The map's identity changes only when a mark is added or
   * answered, so a steady event burst over entities nobody is looking at
   * re-renders nothing below this.
   */
  const staleDetails = useSyncExternalStore(
    domain.store.subscribe,
    () => domain.store.getState().staleDetails,
  );
  /**
   * The ids some rendered projection still references — the set
   * `enforceCacheBounds` refuses to evict.
   *
   * MEMOISED, and that is a fix rather than a tidy-up. This used to be rebuilt
   * on EVERY render of this hook: a fresh `Set` over every id in every cached
   * page plus the graph plus the detail and thread keys, allocated per render,
   * while an event burst renders at frame rate. It is now recomputed only when
   * one of the four caches it reads actually changes.
   *
   * EVERY INPUT MUST BE BOUNDED BY SOMETHING THAT IS NOT THIS SET — `rows` by
   * `ROW_QUERY_CACHE_CAP` (see `row-cache.ts`), `nodeIds` by
   * `GRAPH_NODE_LIMIT`, `details` by `DETAIL_CACHE_CAP`. A retained set built
   * from an unbounded input protects an unbounded number of entities, which is
   * the same as having no cap at all.
   *
   * `messagesByAnchor` IS DELIBERATELY ABSENT, and leaving it in was a real
   * defect found in review. Its cap skips retained keys, so including its own
   * keys here made every anchor that survived one render permanently
   * unevictable: `MESSAGE_ANCHOR_CACHE_CAP` died under slow accretion — each
   * entry up to `MESSAGES_CAP` full `MessageView`s — and the resulting
   * unbounded key population fed straight back into the ENTITY sweep's
   * protected set, re-opening the exact defect this whole change exists to
   * close. A cache may not be the reason it is allowed to grow.
   *
   * THE OPEN THREAD IS STILL PINNED, via `details`. `pull` reads an anchor's
   * detail and its thread TOGETHER and re-arms either half whose cache entry
   * has gone (`pull`'s first lines), so an anchor with a thread on screen has
   * a cached detail by construction — and if that ever stops being true, the
   * re-arm refetches rather than leaving the panel empty.
   */
  const retainedEntityIds = useMemo(
    () =>
      new Set([
        ...Object.values(rows).flatMap((page) => page.ids),
        ...graphLoad.nodeIds,
        ...Object.keys(details),
      ]),
    [rows, graphLoad.nodeIds, details],
  );
  // The store reads this ref synchronously at commit time, from outside React.
  retainedEntityIdsRef.current = retainedEntityIds;

  /** Every read lands in the store FIRST, then leaves its ordering here. Both
      halves matter: skipping the ingest would leave `projectRows` joining ids
      against entities it has never seen, and the list would render empty.

      `append` is what makes a second page a CONTINUATION rather than a
      replacement: the keyset cursor already excludes everything on page 1, so
      absorbing a page 2 non-appending would leave the list showing rows 51-100
      and nothing before them. */
  const absorb = useCallback(
    (key: string, page: Page<EntitySummary>, append = false, generation = spaceGeneration.current) => {
      if (generation !== spaceGeneration.current) return;
      domain.store.getState().ingestSummaries([...page.items]);
      // A page that just landed is the most recently USED key by definition —
      // stamp before the bound runs, or the write could evict itself.
      rowRecency.current.touch(key);
      setRows((current) => {
        if (generation !== spaceGeneration.current) return current;
        const prior = append ? current[key]?.ids : undefined;
        const ids = page.items.map((item) => item.id);
        return boundRows({
          ...current,
          [key]: {
            // De-duplicated on append: a row that changed between two page
            // reads can legitimately appear in both, and a duplicate id
            // renders the same row twice with a colliding React key.
            ids: prior ? [...prior, ...ids.filter((id) => !prior.includes(id))] : ids,
            nextCursor: page.nextCursor ?? null,
            loading: false,
            ...(page.total === undefined ? {} : { total: page.total }),
          },
        });
      });
    },
    [domain, boundRows],
  );

  const loadGraph = useCallback(
    async (
      space: SpaceId,
      windowId: string = DEFAULT_WINDOW,
      generation = spaceGeneration.current,
    ) => {
      if (generation !== spaceGeneration.current) return;
      setGraphLoad((current) => ({ ...current, phase: 'loading', error: null }));
      // The window is sent as an ABSOLUTE instant so the node never has to
      // agree with this browser about what "now" is. `null` is all time.
      const ms = windowSpec(windowId).ms;
      const activeSince = ms === null ? null : new Date(Date.now() - ms).toISOString();
      try {
        const result = await seam.graph({
          spaceId: space,
          layout: 'graph',
          limit: GRAPH_NODE_LIMIT,
          ...(activeSince === null ? {} : { filters: { activeSince } }),
        });
        if (generation !== spaceGeneration.current) return;
        const store = domain.store.getState();
        store.ingestSummaries(result.nodes);
        // `graph.query` sends endpoint IDS (`GraphEdgeView`), because every
        // endpoint is already in `result.nodes` — the summaries used to ride
        // along a second time and were ~75% of the response. The normalized
        // edge family this store shares with the event feed is still keyed on
        // full `EdgeView`s, so resolve the ids here, at the one boundary that
        // has the nodes in hand, rather than teaching every edge consumer two
        // shapes. `resolveGraphEdges` drops nothing silently: an id the server
        // did not send (which its own filter makes impossible) is skipped and
        // counted, never turned into a half-built edge.
        const graphEdgeSet = resolveGraphEdges(result.nodes, result.edges);
        store.ingestEdges(graphEdgeSet.edges);
        if (graphEdgeSet.unresolved.length > 0) {
          console.warn(
            `graph.query returned ${graphEdgeSet.unresolved.length} edge(s) whose endpoints were not in nodes`,
            graphEdgeSet.unresolved,
          );
        }
        setGraphLoad({
          phase: 'ready',
          error: null,
          now: new Date().toISOString(),
          nodeIds: [...new Set([
            ...result.nodes.map((node) => node.id),
            ...graphEventIds.current,
          ])].slice(-GRAPH_NODE_LIMIT),
          activeSince,
          // A full page is the only evidence available that the window holds
          // more: there is no count-by-query read to ask for the true total.
          atCeiling: result.nodes.length >= GRAPH_NODE_LIMIT,
        });
      } catch (error: unknown) {
        if (generation !== spaceGeneration.current) return;
        setGraphLoad({
          phase: 'error',
          error: String((error as { message?: string })?.message ?? error),
          now: new Date().toISOString(),
          nodeIds: [],
          activeSince,
          atCeiling: false,
        });
      }
    },
    [seam, domain],
  );

  /**
   * A BOUNDED SNAPSHOT MUST STILL BE LIVE.
   *
   * Scoping the canvas to what the graph read returned would otherwise freeze
   * it: an entity created after the read is not in `nodeIds`, so a task born
   * while the canvas is open would not appear until a manual refresh. That is
   * the opposite of what a "last hour" view is for.
   *
   * A DURABLE EVENT IS NOT BROWSING, and that distinction is the whole point.
   * The old canvas grew because every READ wrote into the shared store and the
   * canvas rendered the store — so opening a doc list put docs on the graph.
   * An `entity.upsert` is the space telling us something just happened, which
   * is precisely what any of these windows selects for. So arrivals extend the
   * selection and reads do not, and the next graph read replaces the list
   * wholesale rather than accumulating on top of it.
   */
  useEffect(() => {
    if (!spaceId) return undefined;
    const arrivals = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (arrivals.size === 0) return;
      const ids = [...arrivals];
      arrivals.clear();
      setGraphLoad((current) => {
        const known = new Set(current.nodeIds);
        const added = ids.filter((id) => !known.has(id));
        return added.length === 0
          ? current
          : { ...current, nodeIds: [...current.nodeIds, ...added].slice(-GRAPH_NODE_LIMIT) };
      });
    };
    const unsubscribe = seam.onEvent((event) => {
      if (event.type !== 'entity.upsert') return;
      const arrival = (event as { entity?: { id?: string; spaceId?: string } }).entity;
      if (!arrival?.id || arrival.spaceId !== spaceId) return;
      graphEventIds.current.delete(arrival.id);
      graphEventIds.current.add(arrival.id);
      if (graphEventIds.current.size > GRAPH_NODE_LIMIT) {
        const oldest = graphEventIds.current.values().next().value as string | undefined;
        if (oldest) graphEventIds.current.delete(oldest);
      }
      arrivals.add(arrival.id);
      if (timer === undefined) timer = setTimeout(flush, 16);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [seam, spaceId]);

  const [bootError, setBootError] = useState<string | null>(null);
  // Set from the SAME error as `bootError`, at every site, so the message and
  // the code can never describe two different failures. See the field's
  // docblock for why the code has to survive the trip.
  const [bootErrorCode, setBootErrorCode] = useState<string | null>(null);
  const [bootBusy, setBootBusy] = useState(false);
  const [bootFailingSince, setBootFailingSince] = useState<number | null>(null);
  const [bootNow, setBootNow] = useState(() => Date.now());
  /** Every failed boot read reports here, so the message, the code and the warm-up facts never disagree. */
  const reportBootFailure = useCallback((error: unknown) => {
    setBootError(String((error as { message?: string })?.message ?? error));
    setBootErrorCode(error instanceof CollabError ? error.code : null);
    setBootBusy(isBusyRefusal(error));
    const now = Date.now();
    setBootFailingSince((since) => since ?? now);
    setBootNow(now);
  }, []);
  // A cleared or synthesized boot error ends the failing streak.
  useEffect(() => {
    if (bootError === null || bootErrorCode !== 'upstream_unavailable') setBootFailingSince(null);
  }, [bootError, bootErrorCode]);
  // Re-render once the grace runs out, even if no retry lands exactly then.
  useEffect(() => {
    if (bootFailingSince === null || bootBusy) return;
    const left = bootFailingSince + BOOT_WARMUP_GRACE_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setBootNow(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [bootFailingSince, bootBusy]);
  const bootWarming =
    bootError !== null &&
    bootIsWarming({ code: bootErrorCode, busy: bootBusy, failingSinceMs: bootFailingSince, nowMs: bootNow });
  const [authRequired, setAuthRequired] = useState(false);

  /** What the settings of a Space say that the page needs: its menu, its people, its axes. */
  const applySettings = useCallback((settings: SpaceSettingsView) => {
    setMenu(resolveMenu(settings.menu ?? null));
    // Rolling/fixture seams from before membership projection may omit the
    // array. Treat that as unread membership, never as a fabricated actor.
    setMembers((settings.members ?? []).map((member) => member.actor));
    // Same posture as membership: a settings shape from before the axes
    // projection reads as "none defined", never as a fabricated axis.
    setTaskAxes(settings.taskAxes ?? []);
    // W4 rides the same read with the same posture.
    setTaskWorkflows(settings.taskWorkflows ?? []);
    setSpaceDefaultProfileId(settings.defaultInteractionProfileId);
  }, []);

  /**
   * Hydration is written as ONE idempotent, re-runnable function from day one
   * (§10.2.5): `onResync` means catch-up integrity was lost, and the only
   * honest response is to re-run the reads rather than patch around the gap.
   *
   * IT IS SPLIT IN TWO, AND THE SPLIT IS THE POINT.
   *
   * What `hydrate` AWAITS is what first paint genuinely cannot render without:
   * the space's settings and the rows of the two VISIBLE panels, beside each other.
   * Everything else resolves after `setReady(true)` — see `deferred` at the
   * end of this function and its call site in the space-open effect.
   *
   * Boot used to await eleven reads. Four of them carry comments in this very
   * file saying they are an ENHANCEMENT and must never cost the boot — and
   * were then `await`ed inside the `Promise.all` that gates `ready`. FAILING
   * cost the boot nothing; SUCCEEDING SLOWLY cost it up to a second. Two more
   * (`team_member`, `interaction_profile` at `MAX_COLLECTION_LIMIT`) are the
   * complete option sets behind the launch sheet's pickers — a set nobody can
   * see until they open the sheet, measured at 0.33s of every boot.
   *
   * Nothing is dropped. Every read still happens, with the same soft-fail
   * posture it had; it happens AFTER the workspace opens instead of before.
   *
   * THE THIRD PROPERTY, ADDED ALONGSIDE THE SPLIT: a failed read retries ITSELF.
   * Both halves route through `retryBootRead`, which re-issues only the read that
   * failed. `hydrate` remains ONE idempotent, re-runnable function — `onResync`
   * still re-runs all of it, and the whole-reset path in the space-open effect
   * still owns `openSpace` failures and FINAL answers. The two halves differ only
   * in what a failure is allowed to cost, which is exactly the split's logic:
   *
   *   `gating`     — retries FOREVER and shows `bootError` while it works. The
   *                  workspace is not open; giving up would strand it.
   *   `recovering` — retries on a BUDGET and says nothing. The workspace is
   *                  already open, nothing is waiting on these, and an unbounded
   *                  invisible background loop is worse than one that stops.
   */
  const hydrate = useCallback(
    async (space: SpaceId, generation = spaceGeneration.current, signal?: AbortSignal) => {
      const isCurrent = () =>
        generation === spaceGeneration.current && signal?.aborted !== true;
      /** A read the workspace cannot open without. Retries forever, visibly. */
      const gating = <T,>(run: () => Promise<T>): Promise<T> =>
        retryBootRead(run, {
          isCurrent,
          signal,
          onFailure: (error: unknown) => {
            if (!isCurrent()) return;
            reportBootFailure(error);
          },
        });
      /* A read that runs AFTER first paint. Retries on a budget, silently, and
         still resolves to `undefined` when the budget runs out — so each unit
         below keeps EXACTLY the soft-fail posture it has today and none of them
         can reach the space-open effect's catch and restart a boot that already
         succeeded.

         WHY BOUNDED HERE AND FOREVER ON THE GATE. The gate retries forever
         because an unreachable node is normal and transient and a boot that
         gives up leaves an error card only a reload clears — there is a user
         staring at a spinner. Past `setReady(true)` none of that holds: the
         workspace is open and usable, nothing is blocked, and `bootError` is
         deliberately NOT set, so a forever loop here would be an invisible,
         unbounded background load against a node that may be permanently unable
         to answer. `READ_MAX_ATTEMPTS` on the same overload-aware ladder spans
         several minutes — ample for a blip, and it terminates.

         WHY IT DOES NOT SET `bootError`. These run after the workspace opened.
         Painting a boot error over a working workspace because the linked-project
         list is late would be a new and dishonest error surface.

         WHAT HAPPENS WHEN THE BUDGET IS EXHAUSTED, stated so it is not left to be
         discovered. The unit resolves `undefined` and keeps exactly the soft-fail
         posture it would have had with a bare `.catch`: the linked-projects list
         stays empty, the viewer's face stays absent, the pickers keep serving the
         seeded (stale) option set. Nothing is retried again by this closure.

         THAT STATE IS RECOVERABLE, and by triggers that occur on their own rather
         than only by reload. The space-open effect re-runs `hydrate` — deferred
         half included, on a fresh budget — whenever `spaceId`, `seam` or
         `bootRevision` changes. So:
           - `onResync` bumps `bootRevision` (see its effect below), and a resync
             is exactly what a dropped-then-recovered connection produces — the
             same class of outage that exhausted the budget in the first place;
           - switching space and back re-runs it;
           - switching server remounts the hook (App.tsx keys GateApp by server id).
         Each of those resets these surfaces first, so the re-run repopulates from
         a clean slate rather than merging into a half-filled one. */
      const recovering = <T,>(run: () => Promise<T>): Promise<T | undefined> =>
        retryBootRead(run, {
          isCurrent,
          signal,
          maxAttempts: READ_MAX_ATTEMPTS,
          onFailure: () => {},
        }).catch(() => undefined);
      const settingsRead = gating(() => seam.spaceSettings(space));
      const identityRead = recovering(() => seam.identity());
      const load = async (kind: string, limit?: number) => {
        const query = { spaceId: space, kinds: [kind], ...(limit ? { limit } : {}) } as unknown as CollectionQuery;
        // Same key shape rowsFor reads: an unfiltered, unsorted read is the
        // all-defaults key.
        const key = rowsKey(kind, undefined, undefined);
        // Not for a space that was left: its queued reads still run, and must
        // not mark the new space's lists as on their way.
        if (generation === spaceGeneration.current) listReads.current.add(key);
        try {
          const result = await seam.query(query);
          rowReads.current.set(key, { kind, filter: undefined });
          absorb(key, result.page, false, generation);
          return result.page.items;
        } catch (error) {
          // A miss recorded meanwhile was left to this read. Hand it back, or
          // its claim would keep that list empty until the next resync.
          if (generation === spaceGeneration.current && claimedReads.current.delete(key)) setPendingTick((n) => n + 1);
          throw error;
        } finally {
          if (generation === spaceGeneration.current) listReads.current.delete(key);
        }
      };
      // BOUNDED, not `Promise.all`: these are the collections.query calls that
      // boot fires per kind, and unbounded they arrive at the node together —
      // with the graph read above already in flight, ONE tab's boot approached
      // the whole pool, and two tabs exceeded it. Only the panels' actual rows
      // justify a per-kind query on the GATE at all; the rail's counters come
      // from the one-query `spaces.counts` read, deferred below.
      const panelKinds = [...new Set([options.leftKind, options.rightKind])];
      const gatedRead = mapLimit(panelKinds, BOOT_READ_CONCURRENCY, async (kind) => {
        // A panel kind that is ALSO a launch source keeps the launch limit.
        // The two roles are independent: `team_member` on the left panel is
        // still the picker's complete option set, and taking the server's
        // default here would silently shorten it. See the deferred read below
        // for why that limit exists at all.
        // Retried PER KIND. One panel kind's query failing used to cost the
        // other panel's rows and the settings read with it; now it costs one
        // request. `mapLimit` still bounds how many can be in flight, so a
        // finer-grained retry cannot become a faster storm.
        const items = await gating(() =>
          load(kind, LAUNCH_SOURCE_KINDS.has(kind) ? MAX_COLLECTION_LIMIT : undefined),
        );
        return { kind, items };
      });
      /* Beside each other: neither needs the other's answer, and one after the other they were two ways to the server. */
      const [settings, gated] = await Promise.all([settingsRead, gatedRead]);
      if (!isCurrent()) return;
      /* THE MENU RIDES `spaces.settings`; THERE IS NO SECOND READ.
         `hydrate` used to call BOTH `seam.menu(space)` and
         `seam.spaceSettings(space)`, and `SpaceSettingsView.menu` is the same
         `MenuConfig`, off the same `space_menu_configs` row (server
         `identity-spaces.ts` reads the table directly; `spaces.menu.get` reads
         it through `get_space_menu`). Verified identical on the wire. ~12ms,
         but a whole round trip and a whole pool slot per boot.

         THE FAILURE POSTURES RECONCILE, and in the safe direction. The worry
         is that `menu` soft-failed independently while `settings` does not, so
         folding one into the other could turn a menu problem into a boot
         failure. It cannot: `spaces.settings` ALREADY throws
         `upstream_unavailable` when that row is missing, and again when the
         assembled view (menu included) fails `SpaceSettingsViewSchema`. Every
         condition the separate soft-fail was protecting against already failed
         the boot through `settings`, on main, before this change. The
         independent catch was decorative.

         `resolveMenu` still absorbs the rest: a seam that omits `menu`
         entirely (rolling nodes, fixture seams) reads as `absent` and lands on
         the shipped default, exactly as a null from the deleted read did. */
      applySettings(settings);
      settingsNow.current = settings;
      /* Who the viewer is in this Space. Work is theirs, so it cannot begin without it, and it is not kept waiting for the lists. */
      const memberActors = (settings.members ?? []).map((member) => member.actor);
      void identityRead.then((identity) => {
        if (!isCurrent()) return;
        const viewerMemberId = identity?.memberships.find((membership) => membership.spaceId === space)?.memberId;
        setViewerActor(memberActors.find((member) => member.id === viewerMemberId) ?? null);
      });


      /* EVERYTHING BELOW THIS LINE HAPPENS AFTER FIRST PAINT.
         Returned rather than started here, so the ordering is visible at the
         call site: the space-open effect runs `setReady(true)` and THEN calls
         this. Nothing in it is awaited by boot, and nothing in it can fail
         boot — see the error posture note inside. */
      return () => {
        void (async () => {
          /* THE DEFERRED SET IS BOUNDED TOO. "After paint" must not mean "all
             at once": these reads share the same 8-connection pool as the
             gating ones, and the tab that just opened is now also rendering.
             One queue at `BOOT_READ_CONCURRENCY`, launch kinds FIRST so the
             tombstone pass below unblocks as early as the bound allows.

             ERROR POSTURE. Every unit absorbs its own rejection, and the queue
             itself is `void`ed. This is not laziness about errors — the
             space-open effect's `catch` treats a `hydrate` rejection as a BOOT
             FAILURE and re-runs `openSpace` + the entire hydrate behind a
             backoff. A deferred read reaching that catch would restart a boot
             that had already succeeded. Each read keeps exactly the soft-fail
             posture it had on the gate: absent counts leave the rail blank,
             an unreadable identity leaves the viewer's face absent, and
             neither becomes a new error surface.

             `projects` is the one whose posture CHANGES, and only in the
             forgiving direction: it used to reject into that catch and cost a
             whole re-boot. Off the gate it cannot, so a failed read leaves the
             linked-projects list empty instead of restarting the workspace. */
          const deferredLaunchKinds = [...LAUNCH_SOURCE_KINDS].filter(
            (kind) => !panelKinds.includes(kind),
          );
          const launchLoads: Array<{ kind: string; items: EntitySummary[] }> = [];
          /* A LAUNCH READ THAT DID NOT ANSWER IS NOT AN EMPTY ANSWER.
             The tombstone pass below reads "the server did not return it" as
             "it was deleted". That inference is only sound when the server
             actually spoke. On the gate this was free: a rejecting launch read
             took `hydrate` down and the pass never ran. Off the gate the
             rejection is absorbed, so without this flag a single transient
             blip would leave `returned` empty and retract the viewer's whole
             seeded picker. */
          let launchReadFailed = false;
          const units: Array<() => Promise<void>> = [
            /* The graph is one screen and the longest read there is: 2.3 s on a busy Space, in which nothing was on the
               page. It says by itself where it stands (`graphLoad`), so its screen waits and no other. */
            () => loadGraph(space, DEFAULT_WINDOW, generation),
            ...deferredLaunchKinds.map((kind) => async () => {
              // LAUNCH SOURCES ASK FOR THE WHOLE SET, EXPLICITLY. An unbounded
              // collections.query takes the server's DEFAULT_LIMIT of 50, and
              // these two kinds are not a list the viewer pages through — they
              // are the COMPLETE option set behind the teammate and profile
              // pickers. Past 50 teammates the 51st simply stops being
              // offerable, with no error and no reason shown: the picker looks
              // complete and is not.
              //
              // Which is also why they do not gate: 0.33s of every boot, for
              // 200 rows nobody can see until they open the launch sheet.
              //
              // RECOVERED rather than merely absorbed: a failure here does not
              // corrupt anything (`launchReadFailed` keeps the seed standing
              // instead of retracting the picker), but it does leave the option
              // set STALE for the session, and nothing else ever re-reads it.
              const items = await recovering(() => load(kind, MAX_COLLECTION_LIMIT));
              if (items === undefined) {
                launchReadFailed = true;
                return;
              }
              if (isCurrent()) launchLoads.push({ kind, items });
            }),
            // `refresh()` RESOLVES the snapshot; there is no accessor to read
            // one back. Holding the latest is this layer's job by design
            // (A1c), which is why every renderer below takes `liveIds` as a
            // plain array. Live dots are not a reason to hold the workspace
            // shut — they light up when the snapshot lands.
            //
            // NOT RETRIED, DELIBERATELY. This read SELF-HEALS: `liveness.onChange`
            // publishes every cadence snapshot into the same two setters below,
            // so a failed initial refresh is corrected by the next tick. Live dots
            // come on late, not never. A retry here would add requests to buy a
            // result that is already arriving.
            async () => {
              const snapshot = await seam.liveness.refresh(space).catch(() => undefined);
              if (!snapshot || !isCurrent()) return;
              setLiveIds(snapshot.liveEntityIds);
              setExecutionCapacity(snapshot.capacity);
            },
            // SOFT-FAILS to `undefined`. The rail's numbers are an
            // enhancement: a node that cannot answer this should render a rail
            // with no counts, never a workspace that refuses to open. Absent
            // counters are also why the rail draws nothing rather than `0` on
            // a miss — see `countsFor`.
            // `Promise.resolve().then(...)` rather than a bare call: it
            // converts a SYNCHRONOUS throw into a rejection the `.catch` can
            // absorb.
            //
            // NOT RETRIED, DELIBERATELY, for the same reason as liveness above:
            // this read SELF-HEALS. The durable stream drives a debounced re-read
            // on any entity event, and `refreshCounts()` fires after local
            // actions, so a failed initial read is corrected by the next event in
            // the space. Until then the rail draws NOTHING rather than zeros,
            // which is `countsFor`'s documented posture and not a new surface.
            async () => {
              const counts = await Promise.resolve()
                .then(() => seam.counts(space))
                .catch(() => undefined);
              if (counts && isCurrent()) setKindCounts(counts);
            },
            /* RECOVERED, AND THIS ONE IS A REPAIR RATHER THAN AN IMPROVEMENT.
               `projects` is the single read whose recoverability the gate split
               reduced: on main it had no `.catch`, so a failure rejected into the
               space-open effect's catch and bought a full retry that would
               eventually succeed. Taking it off the gate removed that — correctly,
               because a late linked-projects list must not restart a workspace —
               but it left the list empty for the session with no second writer.

               Retrying the read itself restores the recoverability without
               restoring the cost: the workspace keeps its paint, and the list
               fills in when the node answers. This is deliberately the same
               machinery as every other retry in this file rather than a bespoke
               one — see the note on `recovering`. */
            async () => {
              const projects = await recovering(() => seam.projects(space));
              if (projects && isCurrent()) setLinkedProjects(projects);
            },
          ];
          await mapLimit(units, BOOT_READ_CONCURRENCY, (unit) => unit());
          if (!isCurrent()) return;

          const loaded = [...gated, ...launchLoads];
          const unnamedProfiles = loaded
            .filter((entry) => entry.kind === 'interaction_profile')
            .flatMap((entry) => entry.items)
            .filter((profile) => profile.state.kind === 'interaction_profile' && profile.title.trim().length === 0);
          // Older nodes returned Interaction Profile collection rows with an
          // empty envelope title even though the canonical entity detail
          // already knew the versioned draft name. Resolve only those
          // compatibility rows. A current node returns the name in the summary
          // and pays zero extra reads.
          await mapLimit(unnamedProfiles, BOOT_READ_CONCURRENCY, async (profile) => {
            const detail = await seam.entity(profile.id).catch(() => undefined);
            if (detail && isCurrent()) domain.store.getState().ingestDetail(detail);
          });
          if (!isCurrent()) return;
          /* THE AUTHORITATIVE SET REPLACES THE SEED — including the rows it
             does NOT contain.

             `ingestSummaries` MERGES, so a teammate deleted while this browser
             was closed would be seeded from cache, survive hydrate untouched,
             and stay in the picker for the whole session. Nothing else would
             ever remove it: the server cannot send an `entity.deleted` event
             for something that was deleted before this client connected.

             So the seeded ids the launch reads did not return are tombstoned
             explicitly. The launch memo already drops `deletedAt !== null`, so
             this is the same mechanism a live deletion uses rather than a
             second code path.

             THE PASS MOVED WITH THE READS IT DEPENDS ON. It cannot run on the
             gate any more, because the reads that produce `returned` no longer
             do; running it early would tombstone every seeded row on the
             grounds that a read still in flight had not returned it — deleting
             the whole picker on every boot. It reads `gated` as well as
             `launchLoads` because a launch kind that is also a panel kind was
             loaded on the gate.

             AND IT IS NOW VERSION-GUARDED, because deferring widened a window.
             On the gate this pass ran BEFORE `releaseBufferedEvents()`, so no
             event could have touched a seeded row. It now runs with the event
             stream live, and "the launch read did not return it" stops being
             proof the row is gone — an `entity.upsert` may have arrived for it
             in between, and tombstoning over that would hide a row the server
             had just re-asserted. So a seed is only tombstoned while the store
             still holds it at the EXACT version the seed wrote. Anything that
             moved the row since is a fresher statement than this pass has, and
             it is left alone. (This also closes a hole that predates the
             deferral: `graph.query` can ingest a newer `team_member` row that
             no launch read returns, and the unguarded pass tombstoned it.) */
          /* NO VERDICT WITHOUT THE EVIDENCE. A launch read that rejected makes
             both halves of this block unsound — the tombstone pass would
             retract rows nobody asked about, and `writeLaunchCache` would
             persist a set missing a whole kind, turning one blip into a
             permanently short picker. So both are skipped and the seed is left
             STANDING: `seededIds` keeps its entry, the cache keeps its rows,
             and the pickers keep offering what they were seeded with.

             The cost of that choice, stated: a teammate deleted while the
             browser was closed can linger in the picker until the next boot
             whose launch read succeeds. That is the failure mode the seeding
             comment already accepts — a stale option refuses at spawn with the
             node's own reason. Emptying the picker on a transient read failure
             is the worse of the two. */
          if (launchReadFailed) return;
          const launchRows = loaded
            .filter((entry) => CACHED_LAUNCH_KINDS.has(entry.kind))
            .flatMap((entry) => entry.items);
          const returned = new Set(launchRows.map((row) => row.id));
          const orphaned = (seededIds.current.get(space) ?? []).filter((seed) => !returned.has(seed.id));
          if (orphaned.length > 0) {
            const store = domain.store.getState();
            const stale = orphaned
              .map((seed) => ({ seed, row: store.entities[seed.id as EntityId] }))
              .filter((pair): pair is { seed: SeededRow; row: EntitySummary } =>
                pair.row !== undefined
                && pair.row.deletedAt === null
                && pair.row.version === pair.seed.version)
              .map(({ row }) => ({ ...row, deletedAt: new Date().toISOString() }));
            if (stale.length > 0) store.ingestSummaries(stale);
          }
          seededIds.current.delete(space);

          // Persisted from the READ, not the store: the cache must only ever
          // hold rows the server actually returned.
          writeLaunchCache(nodeKeyOf(options.serverBaseUrl), space, launchRows);

          /* THE PER-TEAMMATE READ IS GONE, NOT MOVED.

             This used to be one `entities.connections` request PER TEAMMATE,
             to find the single `defaults_to_profile` edge each may have, and
             it was AWAITED before `hydrate` returned — so the workspace sat
             behind a read whose count was linear in the size of the space.
             Measured on the real app: 136 round trips over 129 teammates,
             866ms to 3831ms of a 3.9s boot, while every read a workspace
             actually needs was done at 866ms.

             The node now projects the answer onto the row itself as
             `state.defaultProfileId` (server `entity-read.ts`, via the batch
             edge query `loadRelations` already runs — zero extra queries), so
             the launch memo below reads it straight off the summary it already
             had. N requests became none, rather than N requests moved off the
             critical path. Note the difference from what this block does: that
             loop was DELETED, these reads are RESCHEDULED. */
        })();
      };
    },
    [seam, options.leftKind, options.rightKind, options.serverBaseUrl, absorb, loadGraph, domain],
  );

  /**
   * Rows seeded from the browser cache, per space, awaiting hydrate's verdict.
   * A ref because it is bookkeeping BETWEEN two effects, never rendered.
   *
   * The VERSION rides along with the id because the tombstone pass now runs
   * with the event stream live: "still at the version I seeded" is what makes
   * "the launch read did not return it" mean deleted rather than merely
   * overtaken. See that pass in `hydrate`'s deferred block.
   */
  const seededIds = useRef(new Map<string, SeededRow[]>());

  // Fetch the viewer's spaces. Opening and hydrating the selected space
  // is a separate effect below so the tab bar is a real switch, not a painted
  // control whose handler discards the id.
  //
  // THE READ RETRIES FOREVER, and the backoff is OVERLOAD-AWARE
  // (`bootRetryDelayMs`): 15s cap while the node is unreachable, 60s cap the
  // moment it answers 503 — because against a saturated pool the retry IS the
  // load, and a loop that treats "drowning" like "absent" never converges
  // (measured: ~50 req/s sustained, self-inflicted). An unreachable node is a
  // NORMAL state (see the bootError note below), and it is also usually a
  // TRANSIENT one — the node restarts, the pool un-wedges, the laptop wakes.
  // A boot that tries once turns every transient into a permanent error card
  // that only a manual reload clears. The error is still surfaced on every
  // failed attempt (`bootError` renders while the retry loop keeps working),
  // so honesty and self-healing are not traded against each other. The HTTP
  // transport bounds each attempt (DEFAULT_REQUEST_TIMEOUT_MS), so this loop
  // can never stack concurrent requests.
  useEffect(() => {
    let cancelled = false;
    let delayHandle: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      for (let attempt = 0; !cancelled; attempt++) {
        try {
          const list = await seam.spaces();
          if (cancelled) return;
          setAuthRequired(false);
          setSpaces(list);
          /* A Space that is not in it is not this person's any more, whatever was kept of it. */
          kept?.drop((key) => key.includes('/') && !list.some((space) => key.startsWith(`${space.id}/`)));
          kept?.put(SPACES_KEY, list);
          if (list.length === 0) {
            setSpaceId('' as SpaceId);
            // ZERO SPACES IS A STATE, NOT A WAIT. This used to `return` and
            // leave the spinner up forever — an empty node looked identical
            // to a hung one. There is nothing to open, so say so and stop.
            setBootError(
              'this node has no spaces yet — the workspace has nothing to open. Create a space, then reload.',
            );
            setBootErrorCode(null);
            return;
          }
          setBootError(null);
          setBootErrorCode(null);
          // THE SPACE THIS BROWSER LAST HAD OPEN ON THIS NODE WINS.
          //
          // `first.id` alone meant every remount landed on the node's first
          // space — and a server switch REMOUNTS this hook (App.tsx keys
          // GateApp by server id), so a round trip out to a Server and back
          // silently threw your place away. The remembered id is a preference,
          // never an assertion: it is only honoured when the node's own list
          // still contains it, so a deleted or no-longer-visible space falls
          // back to the first exactly as before.
          //
          // And before it the one that the address names: opening another one
          // first, to leave it a moment later, was a whole boot for nothing.
          const chosen = beginWith(list, addressedSpace, nodeKeyOf(options.serverBaseUrl))!;
          setSpaceId((now) => (list.some((space) => space.id === now) ? now : chosen.id));
          return;
        } catch (error: unknown) {
          // AN UNREACHABLE NODE IS A NORMAL STATE, not a crash.
          //
          // `ready` stays false and the failure is HELD rather than swallowed:
          // the shell keeps its loading state and the reason is available,
          // which is the honest rendering of "we could not reach the node" —
          // never an empty workspace that looks like a space with nothing in
          // it. (With the fixture seam this could never happen; found as an
          // unhandled rejection the first time the real flag met a down node.)
          if (cancelled) return;
          // A node that ANSWERED with "unauthenticated" is not unreachable —
          // it is refusing this browser's credential (or its absence). No
          // retry can change that answer; only a new pass can. So the loop
          // parks on the session store and re-reads the moment a sign-in (or
          // sign-out, or another tab's change) lands, instead of hammering a
          // refusal on a timer.
          const unauthenticated =
            error instanceof CollabError && error.code === 'unauthenticated';
          setAuthRequired(unauthenticated);
          reportBootFailure(error);
          await new Promise<void>((resolve) => {
            if (unauthenticated) {
              unsubscribe = subscribeToSession(() => {
                unsubscribe?.();
                unsubscribe = undefined;
                resolve();
              });
            } else {
              delayHandle = setTimeout(resolve, bootRetryDelayMs(attempt, error));
            }
          });
        }
      }
    })();
    return () => {
      cancelled = true;
      if (delayHandle !== undefined) clearTimeout(delayHandle);
      unsubscribe?.();
    };
  }, [seam]); // eslint-disable-line react-hooks/exhaustive-deps

  const openedSpace = useRef<SpaceId | null>(null);
  // Read through a ref: the handle is per server, and App remounts this tree
  // on a server switch, so it never changes under a live effect.
  const spaceSessionRef = useRef(options.spaceSession);
  spaceSessionRef.current = options.spaceSession;
  useEffect(() => {
    if (!spaceId) return;
    const generation = ++spaceGeneration.current;
    let cancelled = false;
    const previous = openedSpace.current;
    // Also close on a same-space resync/StrictMode restart. A prepareSpace
    // begun by an obsolete generation may not have registered the space yet;
    // the post-await generation check below closes that late open as well.
    if (previous) seam.closeSpace(previous);
    if (previous && previous !== spaceId) domain.discardBufferedEvents();
    openedSpace.current = spaceId;

    // One selected space owns this cache. Resetting here prevents details,
    // messages and graph indexes from accumulating across space switches.
    // The pages that were open last are put aside first, for the way back.
    if (previous && previous !== spaceId) {
      kept?.put(ofSpace(previous, 'details'), Object.values(domain.store.getState().details).slice(-DETAILS_ASIDE), { disk: false });
    }
    domain.store.getState().reset();
    const aside = kept?.peek<EntityDetail[]>(ofSpace(spaceId, 'details'))?.data ?? [];
    if (previous && previous !== spaceId && aside.length > 0) {
      for (const detail of aside) domain.store.getState().ingestDetail(detail);
      // Marked as behind, since nobody told this page of a save meanwhile: a panel that opens on one shows it, reads it
      // again at once, and says that it is an older one when that takes long (`PageAge`).
      domain.store.setState({ staleDetails: Object.fromEntries(aside.map((detail) => [detail.id, detail.version])) });
    }
    domain.beginEventBuffering();

    setReady(false);
    setEarly(false);
    setBefore(null);
    settingsNow.current = null;
    setBootError(null);
    setBootErrorCode(null);
    // Row claims and row cache have the same lifetime. Keeping a claim across
    // this reset would make the new space render an unhydrated key forever;
    // clearing only the claim would reintroduce duplicate in-flight reads.
    claimedReads.current.clear();
    pending.current.clear();
    rowReads.current.clear();
    listReads.current.clear();
    pagesInFlight.current.clear();
    pulledDetails.current.clear();
    for (const id of Object.keys(domain.store.getState().details)) pulledDetails.current.add(id);
    pulledMessages.current.clear();
    detailReadsInFlight.current.clear();
    messageReadsInFlight.current.clear();
    readFailures.current.clear();
    setRows({});
    rowRecency.current.clear();
    graphEventIds.current.clear();
    // A space switch or resync invalidates every grouped read with the rows.
    setBoards({});
    pendingBoards.current.clear();
    setMembers([]);
    setTaskAxes([]);
    setTaskWorkflows([]);
    setViewerActor(null);
    setMenu(resolveMenu(null));
    setLiveIds([]);
    setExecutionCapacity(undefined);
    // Back to "unknown", not to `{}`: the previous space's numbers must not
    // survive the switch, and a zero would be a claim about the new space we
    // have not read yet.
    setKindCounts(undefined);
    setLinkedProjects([]);
    setSpaceDefaultProfileId(null);
    /* No teammate-defaults map to clear any more: the per-teammate default now
       rides `state.defaultProfileId` on the summary itself, so it is reset by
       the same store reset that clears every other row on a space switch. */

    // SEED THE OPTION SETS BEFORE THE FIRST READ IS EVEN SENT.
    //
    // Deliberately here, in the space-open effect, and not once at mount: the
    // cache is per space, so switching spaces has to re-seed from the NEW
    // space's set rather than leave the previous space's teammates on offer.
    //
    // This only writes `entities`. It writes no `rows` entry, so it cannot put
    // a row in any LIST — the seed reaches exactly the consumers that scan the
    // store for an option set, which is the launch pickers. `hydrate` below
    // replaces all of it with the server's answer moments later; until then a
    // populated picker beats an empty one, and a stale option refuses at spawn
    // with the node's own reason rather than silently doing the wrong thing.
    /* The roster ORDER, re-read for the same reason the option set is: recents
       are keyed per space, so carrying the previous space's order across would
       rank this space's picker by launches that did not happen in it. Set
       unconditionally — an empty answer must CLEAR the outgoing space's order,
       not leave it standing. */
    const recents = readLaunchRecents(nodeKeyOf(options.serverBaseUrl), spaceId);
    launchRecentsRef.current = recents;
    setLaunchRecents(recents);

    const seeded = readLaunchCache(nodeKeyOf(options.serverBaseUrl), spaceId);
    if (seeded) {
      // Remembered so hydrate can tombstone whichever of them the server no
      // longer returns. Without this the seed would be unretractable. The
      // version comes along because the retraction is conditional on it.
      seededIds.current.set(spaceId, seeded.map((row) => ({ id: row.id, version: row.version })));
      domain.store.getState().ingestSummaries(seeded);
    }

    /* LAST TIME, in the frame that the new answers are on their way in. It is shown, and nothing else: no row of it goes
       into the store, its lists say from when they are (`pageStateOf`), and each is replaced by the read of its own. */
    let opened = false;
    const beginWithLast = (last: Kept<LastTime> | null) => {
      if (!last || cancelled || opened || generation !== spaceGeneration.current || settingsNow.current) return;
      applySettings(last.data.settings);
      setViewerActor((last.data.settings.members ?? []).map((member) => member.actor).find((member) => member.id === last.data.viewerId) ?? null);
      setBefore(last);
      setEarly(true);
      setReady(true);
    };
    const lastKey = ofSpace(spaceId, 'gate');
    if (kept?.peek(lastKey)) beginWithLast(kept.peek<LastTime>(lastKey));
    else if (kept?.has(lastKey)) void kept.take<LastTime>(lastKey).then(beginWithLast);

    // Same retry law as the spaces read above, including the overload-aware
    // backoff — hydration is the HEAVY read set (a dozen-plus requests), so a
    // fast retry of it against a 503ing node is the storm's worst case:
    // hydration failure is surfaced immediately AND retried with capped
    // backoff, because "the node blinked while I switched spaces" must not
    // strand the workspace on an error card (or, before the transport timeout
    // existed, on a spinner) until reload.
    let delayHandle: ReturnType<typeof setTimeout> | undefined;
    /* Cancellation for the per-read retries inside `hydrate`, on BOTH sides of
       the split. The generation counter alone is not enough: an UNMOUNT sets
       `cancelled` without bumping the generation, so a read retrying in place
       would keep its backoff timer alive past the component — and the deferred
       half runs after this effect's async body has already returned, so it has
       no other teardown signal at all. Aborting here ends the wait and the loop. */
    const bootAbort = new AbortController();
    void (async () => {
      for (let attempt = 0; !cancelled; attempt++) {
        try {
          // W3: the pinned session for this space exists before any read of
          // it. A refused mint lands in the catch below like any gating read.
          await spaceSessionRef.current?.enterSpace(spaceId);
          if (cancelled || generation !== spaceGeneration.current) return;
          await seam.openSpace(spaceId);
          opened = true;
          if (!cancelled && generation === spaceGeneration.current) setEarly(false);
          if (cancelled || generation !== spaceGeneration.current) {
            if (openedSpace.current !== spaceId) seam.closeSpace(spaceId);
            return;
          }
          const deferred = await hydrate(spaceId, generation, bootAbort.signal);
          if (cancelled || generation !== spaceGeneration.current) {
            if (openedSpace.current !== spaceId) seam.closeSpace(spaceId);
            return;
          }
          await domain.releaseBufferedEvents();
          if (!cancelled && generation === spaceGeneration.current) {
            setBootError(null);
            setBootErrorCode(null);
            setReady(true);
            // THE NON-GATING READS START HERE, AFTER `ready`, ON PURPOSE.
            // `hydrate` hands them back rather than starting them itself so
            // this ordering is a statement in the boot sequence and not a
            // detail buried in a callback. `deferred` is undefined when
            // hydrate returned early on a stale generation — there is then
            // nothing to populate, because nothing is looking at it.
            deferred?.();
          }
          return;
        } catch (error: unknown) {
          /* WHAT STILL REACHES HERE, now that a transient read retries itself:
             an `openSpace` failure (nothing was fetched, so there is nothing to
             preserve), and a FINAL answer from a gating read — `unauthenticated`,
             404/403/400 — which `isRetryableBootError` hands back deliberately.
             Both want the old full-reset re-run, so it is kept verbatim. The
             deferred half can never reach here: every unit absorbs its own
             rejection, which is what stops a late read restarting a live boot.

             ON THE BUFFER, which is the subtle half. `beginEventBuffering` only
             sets the flag and cancels the pending flush — it does NOT clear
             `queuedEvents` (see `domain-store.ts`). Only `discardBufferedEvents`
             drops events, and that is reached solely on a real space switch. So
             the queue has always SURVIVED this reset, and the re-arm below exists
             to re-raise the flag that `releaseBufferedEvents` would have lowered,
             not to start a fresh buffer.

             That is exactly why the partial-retry path needs no buffering work of
             its own: the bracket armed at effect setup is still armed (nothing
             between here and `releaseBufferedEvents` lowers it), and the queue
             keeps accumulating across the retry. Keeping it is not merely safe,
             it is REQUIRED — those events describe mutations to the rows the
             partial retry deliberately kept, and the server cannot re-send an
             event this client already received, so discarding them would strand
             those rows stale with no later correction. The queue also grows for a
             SHORTER window than before, because recovery is now one read rather
             than a re-boot.

             THE BRACKET ENDS AT `releaseBufferedEvents`, WHICH IS BEFORE THE
             DEFERRED HALF RUNS, and that is correct rather than incidental. A
             retry in the deferred half is a read racing a LIVE stream, not a
             buffered one — which is precisely the condition the tombstone pass
             was version-guarded for when it moved off the gate. A recovered
             launch read is therefore reconciled against the store's current
             version, exactly like the first attempt would have been. */
          if (cancelled || generation !== spaceGeneration.current) return;
          seam.closeSpace(spaceId);
          // It could not be opened, and that is what the page has to say, whatever there was last time.
          setReady(false);
          setEarly(false);
          setBefore(null);
          reportBootFailure(error);
          await new Promise<void>((resolve) => {
            delayHandle = setTimeout(resolve, bootRetryDelayMs(attempt, error));
          });
          if (cancelled || generation !== spaceGeneration.current) return;
          domain.store.getState().reset();
          domain.beginEventBuffering();
        }
      }
    })();
    return () => {
      cancelled = true;
      bootAbort.abort();
      if (delayHandle !== undefined) clearTimeout(delayHandle);
    };
  }, [seam, spaceId, hydrate, domain, bootRevision]);

  // React StrictMode runs an effect setup/cleanup/setup probe. Defer owned
  // resource disposal by one task so the second setup can cancel the probe,
  // while a real unmount still closes sockets, timers and store listeners.
  const lifecycleEpoch = useRef(0);
  useEffect(() => {
    const epoch = ++lifecycleEpoch.current;
    return () => {
      setTimeout(() => {
        if (lifecycleEpoch.current !== epoch) return;
        const opened = openedSpace.current;
        if (opened) seam.closeSpace(opened);
        domain.dispose();
        if (ownsSeamRef.current) seam.dispose();
      }, 0);
    };
  }, [seam, domain]);

  const selectSpace = useCallback((next: SpaceId) => {
    if (next === spaceId || !spaces.some((space) => space.id === next)) return;
    setSpaceId(next);
  }, [spaceId, spaces]);

  // The one place the choice is recorded, so boot's pick and the tab bar's pick
  // are remembered by the same rule and neither can drift from the other.
  useEffect(() => {
    if (!spaceId) return;
    writeLastSpace(nodeKeyOf(options.serverBaseUrl), spaceId);
  }, [spaceId, options.serverBaseUrl]);

  const acceptSpace = useCallback((space: SpaceSummary) => {
    setSpaces((current) => current.some((candidate) => candidate.id === space.id)
      ? current.map((candidate) => candidate.id === space.id ? space : candidate)
      : [...current, space]);
    setBootError(null);
    setBootErrorCode(null);
    setSpaceId(space.id);
  }, []);

  const forgetSpace = useCallback((gone: SpaceId) => {
    const remaining = spaces.filter((space) => space.id !== gone);
    setSpaces(remaining);
    if (spaceId !== gone) return;
    const next = remaining[0];
    if (next) {
      setSpaceId(next.id);
    } else {
      setBootError('you are not a member of any space on this node — ask for an invite, or create a space.');
      setBootErrorCode(null);
    }
  }, [spaces, spaceId]);

  // Connection honesty, rendered once in the shell and selected everywhere
  // (§10.2.4). `polling` is a degraded-but-advancing state, not an outage.
  useEffect(() => seam.onConnection(setConnection), [seam]);

  /**
   * Keep the real seam's liveness evidence fresh for the lifetime of this data
   * shell. Liveness is consumed globally (session rows, the live bar, home,
   * graph and terminal gating), so the shell itself is the correct visibility
   * boundary: tying this only to LiveTerminal would let its 90s snapshot expire,
   * classify the selected session as `unknown`, and unmount the very terminal
   * that would otherwise have kept the cadence alive.
   *
   * `RealControls` is deliberately an implementation extension rather than a
   * widening of the transport-neutral Seam. Fixture/injected seams simply have
   * no control and need no interval. The cleanup is StrictMode-safe because the
   * liveness manager's setter is idempotent.
   */
  useEffect(() => {
    const controls = (seam as Seam & { realControls?: RealControls }).realControls;
    if (!controls) return undefined;
    controls.setSessionSurfaceVisible(true);
    return () => controls.setSessionSurfaceVisible(false);
  }, [seam]);

  // Each cadence read publishes the fresh live set through this subscription.
  useEffect(
    () => seam.liveness.onChange((snapshot) => {
      setLiveIds(snapshot.liveEntityIds);
      setExecutionCapacity(snapshot.capacity);
    }),
    [seam],
  );

  /**
   * Counters follow the DURABLE STREAM, which is what makes them live: any
   * create/archive can change a total, and a personal entity.seen event
   * refreshes unseen counts across this member's browsers. Edits never reset seen.
   *
   * Debounced with a TRAILING timer rather than issuing one read per event. A
   * burst is the normal case here — a spawn, a bulk import, or an agent
   * writing a run of messages — and one count query per event would turn a
   * busy space into a self-inflicted request flood for a number that is only
   * ever read at a glance.
   */
  useEffect(() => {
    if (!spaceId) return undefined;
    // A same-space resync advances the hydration generation. Recreate this
    // subscription with bootRevision so future reads use the new generation.
    const generation = spaceGeneration.current;
    let active = true;
    const trigger = createCoalescedTrigger({
      quietMs: EVENT_REFRESH_QUIET_MS,
      maxWaitMs: EVENT_REFRESH_MAX_WAIT_MS,
      run: () => Promise.resolve()
        .then(() => seam.counts(spaceId))
        .then((counts) => {
          if (active && generation === spaceGeneration.current) setKindCounts(counts);
        })
        .catch(() => undefined),
    });
    const unsubscribe = seam.onEvent(() => trigger.note());
    return () => {
      active = false;
      trigger.dispose();
      unsubscribe();
    };
  }, [seam, spaceId, bootRevision]);

  /**
   * KEEP THE CACHE CURRENT FROM THE DURABLE STREAM.
   *
   * Boot writes the authoritative set; this keeps it true for the rest of the
   * session, so a teammate created, renamed, re-modelled or deleted while the
   * tab is open is already correct in the picker on the NEXT load rather than
   * only after that load's read returns.
   *
   * Safe to dump from the store precisely BECAUSE hydrate tombstones orphaned
   * seeds above: every live launch-kind row in the store is one the server
   * either just returned or just sent an event for. Without that pruning this
   * would re-persist stale rows forever.
   *
   * Debounced and trailing, for the same reason the counters read is: a spawn
   * or a bulk import is a BURST, and one JSON serialisation of the whole option
   * set per event would be a self-inflicted main-thread cost for a value only
   * read at the next boot.
   */
  useEffect(() => {
    if (!ready || !spaceId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const persist = () => {
      timer = undefined;
      const rows = Object.values(domain.store.getState().entities).filter(
        (row) => row.spaceId === spaceId && row.deletedAt === null && CACHED_LAUNCH_KINDS.has(row.state.kind),
      );
      writeLaunchCache(nodeKeyOf(options.serverBaseUrl), spaceId, rows);
    };
    const unsubscribe = domain.store.subscribe(() => {
      if (timer) return;
      timer = setTimeout(persist, LAUNCH_CACHE_DEBOUNCE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [ready, spaceId, domain, options.serverBaseUrl]);

  /* And the frame and its lists, for the next visit: what this page has read, and never what it was given to begin with. */
  const listsNow = useRef({ rows, entities, viewerId: viewerActor?.id ?? null });
  listsNow.current = { rows, entities, viewerId: viewerActor?.id ?? null };
  useEffect(() => {
    if (!kept || !ready || early || !spaceId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keep = () => {
      timer = undefined;
      const settings = settingsNow.current;
      const now = listsNow.current;
      if (!settings) return;
      const lists = Object.entries(now.rows).filter(([, page]) => page.ids.length > 0).slice(-LISTS_KEPT).map(([key, page]) => [key, {
        rows: page.ids.slice(0, ROWS_KEPT).flatMap((id) => { const row = now.entities[id as EntityId]; return row && row.deletedAt === null ? [row] : []; }),
        ...(page.total === undefined ? {} : { total: page.total }),
      }] as const);
      kept.put(ofSpace(spaceId, 'gate'), { settings, viewerId: now.viewerId, lists: Object.fromEntries(lists) } satisfies LastTime);
    };
    const note = () => { timer ??= setTimeout(keep, KEEP_AFTER_MS); };
    timer = setTimeout(keep, kept.peek<LastTime>(ofSpace(spaceId, 'gate'))?.before === false ? KEEP_AFTER_MS : KEEP_FIRST_MS);
    const stop = domain.store.subscribe(note);
    return () => { clearTimeout(timer); stop(); };
  }, [kept, ready, early, spaceId, domain, rows]);

  // Catch-up integrity lost ⇒ restart the full open/reset/hydrate lifecycle.
  // Buffer immediately because React runs the restarted effect after this
  // callback returns; events arriving in that gap still belong after snapshot.
  useEffect(
    () =>
      seam.onResync((space) => {
        if (space !== spaceId) return;
        spaceGeneration.current += 1;
        domain.beginEventBuffering();
        seam.invalidateSpaceBaseline?.(space);
        setReady(false);
        setBootRevision((revision) => revision + 1);
      }),
    [seam, spaceId, domain],
  );

  const livenessOf = useCallback(
    (id: string): SessionLiveness => {
      // O(1) off the projection, where it used to be a flatten-and-scan of
      // every cached list. Same evidence, one lookup — and the projection is
      // the fresher of the two, so a session whose status just changed is
      // asked about with the status the node last sent.
      const summary = entities[id as EntityId];
      // No row ⇒ no evidence ⇒ 'unknown'. Never optimistically 'live'.
      if (!summary) return 'unknown';
      // The recorded status lives on `state`, NOT as a top-level `status`:
      // tasks carry `state.status`, sessions carry `state.status` (seam
      // Amendment 1). Reading a top-level field that does not exist yielded
      // `null` for every row, so `statusOf` answered 'not-running' for ALL of
      // them — while the bar, which reads the seam's live set directly, said
      // "1 live". The screen contradicted itself. Caught in the browser, not by
      // any test. `toSessionRow` projects STRUCTURALLY ('status' in state), so
      // this stays kind-literal-free.
      const recorded = toSessionRow(summary).recordedStatus
        ?? (summary.state as unknown as { status?: string | null }).status
        ?? null;
      return seam.liveness.statusOf({ id: summary.id, status: recorded as never });
    },
    [seam, entities],
  );

  /** Detail and Discussion hydrate independently. A command can populate the
      detail cache before the panel ever reads its messages, so one shared id
      guard would make that thread permanently look empty. */
  const pulledDetails = useRef(new Set<string>());
  /** Generation owning an active detail read; distinct from a completed claim. */
  const detailReadsInFlight = useRef(new Map<string, number>());
  /** Last message-count generation requested per anchor. Unlike detail, a
      thread can become stale while its panel remains open. Recording the
      observed count permits one new read when the server counter advances,
      without turning a failed read into a render-time request loop. */
  const pulledMessages = useRef(new Map<string, number>());
  /** Generation owning an active thread read; prevents render-time duplicates. */
  const messageReadsInFlight = useRef(new Map<string, number>());
  useEffect(() => {
    for (const id of pulledDetails.current) {
      if (details[id as EntityId] === undefined) pulledDetails.current.delete(id);
    }
    for (const id of pulledMessages.current.keys()) {
      if (messagesByAnchor[id as EntityId] === undefined) pulledMessages.current.delete(id);
    }
  }, [details, messagesByAnchor]);
  /**
   * Failed reads, per id, so a read that FAILED can be retried without becoming
   * a request loop. Both halves of that sentence are load-bearing:
   *
   * - Never retrying strands the panel. A claim is taken BEFORE the await, so a
   *   read that rejects leaves the id claimed with nothing cached, `needsDetail`
   *   permanently false, and `loading={!detail}` permanently true. The owner's
   *   session recorded 13 x 503 and 23 x 499 against 452 x 200: the node was
   *   healthy for almost every read, and one failure per entity was enough.
   * - Retrying without a bound is the loop the guard was written to prevent —
   *   `renderPanel` calls `pull` FROM RENDER whenever the detail is missing, so
   *   an entity that can never be read would be re-requested every render.
   *
   * So a failure is remembered with an attempt count and an earliest-next-try
   * stamp. Bounded attempts, spaced by backoff, then it stops for good.
   */
  const readFailures = useRef(new Map<string, ReadFailure>());
  /**
   * The latest `rows`, for callbacks that only GUARD on it. `ensureKind`
   * used to take `rows` as a dependency — but calling it WRITES `rows` (via
   * `absorb`/`setRows`), so its identity churned on its own writes, and every
   * effect and memo holding it re-fired per write. On a healthy node the
   * per-key guards made that mere churn; against a node that was 503ing, the
   * churn re-entered effects exactly when the caches were empty and multiplied
   * the retry storm. A read-through ref breaks the cycle: the guard still sees
   * the CURRENT rows at call time, and the callback's identity depends only on
   * the space and the seam.
   */
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  /**
   * Hydrate a kind the viewer has just selected. The side-panel selectors are
   * live (LLD §3.1), so a kind can be asked for that boot never loaded — this
   * fetches it once and leaves it cached. Re-entrant by the `rows` guard and
   * `listReads`, so a re-render mid-flight does not issue a second query.
   */
  const ensureKind = useCallback(
    (kind: string) => {
      const key = rowsKey(kind, undefined, undefined);
      if (!spaceId || early || rowsRef.current[key] || listReads.current.has(key)) return;
      listReads.current.add(key);
      const generation = spaceGeneration.current;
      const query = { spaceId, kinds: [kind] } as unknown as CollectionQuery;
      rowReads.current.set(key, { kind, filter: undefined });
      void seam
        .query(query)
        .then((result) => absorb(key, result.page, false, generation))
        .catch(() => {
          if (generation !== spaceGeneration.current) return;
          // A kind that will not load renders as an honestly empty panel
          // rather than a spinner that never resolves.
          rowRecency.current.touch(key);
          setRows((current) => boundRows({ ...current, [key]: EMPTY_PAGE }));
        })
        .finally(() => { if (generation === spaceGeneration.current) listReads.current.delete(key); });
    },
    [seam, spaceId, early, absorb, boundRows],
  );

  useEffect(() => {
    if (!ready) return;
    ensureKind(options.leftKind);
    ensureKind(options.rightKind);
  }, [ready, options.leftKind, options.rightKind, ensureKind]);

  /**
   * RE-READ ONE ANCHOR'S DETAIL, UNCONDITIONALLY — the invalidating half that
   * `pull` deliberately is not.
   *
   * WHY IT CANNOT BE `pull`. `pull` is a cache-FILL primitive: its `needsDetail`
   * is `details[id] === undefined && !pulledDetails.has(id)`, and it early-returns
   * when neither half is stale. AN OPEN PANEL ALWAYS HAS ITS DETAIL CACHED —
   * that is why it renders at all — so `pull(id)` on an open panel is a no-op by
   * construction. That early return is load-bearing (`renderPanel` calls `pull`
   * FROM RENDER, so widening its staleness rule is a request loop against the
   * node), which is why the invalidating path is a SECOND verb rather than a
   * relaxed first one.
   *
   * WHAT MAKES IT SAFE TO BE UNCONDITIONAL: this is only ever called from an
   * EVENT HANDLER for a write that already landed — an attachment uploaded, a
   * link cut, a session spawned. One completed mutation, one read. It is never
   * called from render, so there is no loop to bound and no budget to spend.
   *
   * NOT COALESCED, deliberately. Two uploads landing 200ms apart are two
   * different facts, and handing the second one the first one's in-flight
   * promise would answer it with a read that predates its own edge — the exact
   * class of staleness this function exists to end.
   *
   * DETAIL ONLY. An attachment edge does not touch the thread, and re-reading
   * messages here would spend a round-trip on data that did not change.
   */
  const refetchDetail = useCallback(
    async (id: string) => {
      const generation = spaceGeneration.current;
      const detail = await seam.entity(id as never).catch(() => undefined);
      if (!detail || generation !== spaceGeneration.current) return;
      const current = domain.store.getState().entities[id as EntityId];
      if (current && current.version > detail.version) {
        pulledDetails.current.delete(id);
        return;
      }
      // The id is now genuinely cached, so `pull` may keep early-returning for
      // it, and a read that ANSWERED clears its own failure record — the same
      // rule `pull` follows for the same reason.
      pulledDetails.current.add(id);
      readFailures.current.delete(readKey('d', id));
      domain.store.getState().ingestDetail(detail);
    },
    [seam, domain],
  );

  /**
   * RE-READ BECAUSE THE STORE SAYS THIS CONTENT IS BEHIND — the event-driven
   * twin of `refetchDetail`, which answers a local action instead.
   *
   * COALESCED, where `refetchDetail` deliberately is not. The two differ in
   * what a second caller MEANS. Two uploads 200ms apart are two facts and the
   * second must not be answered by a read that predates its own edge; but two
   * views of one stale doc are the SAME fact asked twice, and a second request
   * for it is pure duplicate load on the node. So an id with a read in flight
   * joins that read rather than starting another, and the split-view, the aux
   * panel and the canvas all showing one doc cost one round trip between them.
   *
   * NEVER CALLED FROM RENDER. Its callers are effects keyed on the ANNOUNCED
   * VERSION (`useDetailFreshness`), so the request is caused by an event that
   * already landed, exactly like `refetchDetail`'s. That is also what bounds
   * it: a read that lands clears the mark, and a read that FAILS leaves the
   * mark unchanged — so the effect does not re-fire and a node that cannot
   * serve this entity is asked once per version, not once per frame. The
   * panel keeps rendering the content it has, which is the honest outcome.
   */
  const freshenInFlight = useRef(new Map<string, Promise<void>>());
  const freshenDetail = useCallback(
    (id: string) => {
      const inFlightReads = freshenInFlight.current;
      if (inFlightReads.has(id)) return;
      const read = refetchDetail(id).finally(() => {
        if (inFlightReads.get(id) === read) inFlightReads.delete(id);
      });
      inFlightReads.set(id, read);
    },
    [refetchDetail],
  );

  const spawn = useCallback(
    async (input: ExecutionSpawnInput) => {
      const result = await seam.commands.spawn(input);
      domain.store.getState().ingestSummaries(result.patches);
      if (result.entity) domain.store.getState().ingestDetail(result.entity);
      domain.store.getState().reconcile(input.clientMutationId);

      /* RECORD THE PICK — the one place every launch surface passes through, so
         the sheet, the quick config and New Session all feed one order without
         any of them knowing this exists.

         AFTER the await, deliberately. A refused spawn is not a launch, and
         moving a persona to the top of the roster for a session that never
         started would leave the picker recommending whatever failed most
         recently.

         AGAINST `input.spaceId`, not the active one. Every caller today builds
         the input from `data.spaceId` so the two agree, but the input is what
         the node was actually told, and keying off the hook's space would write
         this space's ids under another space's key the moment that stops being
         true. The in-memory order is only usable as the base when the spawn IS
         into the active space; otherwise the stored list for that space is.

         Read through a REF, and written outside any state updater: a React
         updater must be pure, and `rememberLaunchPick` touches localStorage —
         StrictMode double-invokes updaters in dev. Taking the base from a ref
         also keeps `spawn` from depending on the state it writes, which would
         re-create it after every launch and invalidate every memo below it. */
      if (input.teamMemberId) {
        const nodeKey = nodeKeyOf(options.serverBaseUrl);
        const active = input.spaceId === spaceId;
        const base = active ? launchRecentsRef.current : readLaunchRecents(nodeKey, input.spaceId);
        const next = rememberLaunchPick(nodeKey, input.spaceId, input.teamMemberId, base);
        if (active) {
          launchRecentsRef.current = next;
          setLaunchRecents(next);
        }
      }

      const sessionId = result.entity?.id
        ?? result.patches.find((patch) => patch.state.kind === 'work_session')?.id;
      if (!sessionId) {
        throw new Error('execution.spawn returned no work-session entity');
      }

      /* THE ANCHOR'S DETAIL IS NOW STALE, AND ONLY A RE-READ FIXES IT.
         Spawn writes a `working_on` edge from the new session to every id in
         `taskIds`. That edge lives on the ANCHOR's `connections`, which is a
         SNAPSHOT taken when its detail was read (`files/model.ts` states the
         same rule for attachments) — no event converges it, and `pull` is a
         cache-fill that early-returns on an already-cached detail. So the
         panel the user launched FROM kept rendering "no runs recorded"
         against a run that exists, until a full page reload. `patches` cannot
         close this: it carries SUMMARIES, and a summary has no connections.

         NOT AWAITED, for the reason the next comment gives: the terminal opens
         on the command result, not one round-trip later. The RUNS region
         re-renders when the read lands. */
      for (const taskId of input.taskIds ?? []) void refetchDetail(taskId);

      // The command result opens the caller's terminal immediately. The
      // durable entity.upsert event independently converges other clients;
      // neither path needs a browser refresh or a post-command full hydrate.
      return sessionId;
    },
    [seam, domain, refetchDetail, spaceId, options.serverBaseUrl],
  );

  /* THE LAUNCH PORT'S LOADERS — built once per seam, space and node, never per
     graph event. The `launch` memo below re-derives the roster and the add
     pools from `entities`, which changes on every event; built in there, each
     loader was a new function per event, so every launch surface downstream
     saw a "new" port mid-open and its reads had to hide behind refs. The
     defaults loader is the cached one (data/launch-defaults-cache.ts): its
     `peek` lets the card draw its strip on the first frame. */
  const launchNodeKey = nodeKeyOf(options.serverBaseUrl);
  /* Read through a getter: the loader keeps one identity while the viewer
     resolves, so an open card is never re-read just because boot finished. */
  const launchViewerId = useRef<string | null>(null);
  launchViewerId.current = viewerActor?.id ?? null;
  const launchLoaders = useMemo(() => {
    const defaultsPort = seam.commands.launchDefaults;
    const skills = seam.commands.skills;
    return {
      ...(seam.commands.jev ? { jev: seam.commands.jev } : {}),
      ...(defaultsPort
        ? { loadLaunchDefaults: launchDefaultsLoader((input) => defaultsPort.defaults(spaceId, input), launchNodeKey, spaceId, () => launchViewerId.current) }
        : {}),
      ...(skills ? { loadSkillPreview: (input: Parameters<SkillPort['preview']>[1]) => skills.preview(spaceId, input) } : {}),
    };
  }, [seam, spaceId, launchNodeKey]);

  /* The avatars' roster (src/bots/directory). Every teammate, launchable or not. */
  useEffect(() => {
    publishTeammateLooks(new Map(Object.values(entities).flatMap((row) => (
      row.spaceId === spaceId && row.state.kind === 'team_member'
        ? [[row.id as string, { name: row.title, model: row.state.model ?? null, avatar: row.state.avatar ?? null }] as const]
        : []
    ))));
  }, [entities, spaceId]);

  const launch = useMemo<GateData['launch']>(() => {
    const summaries = Object.values(entities).filter((row) => row.spaceId === spaceId && row.deletedAt === null);
    const teammates: LaunchTeammate[] = summaries.flatMap((row) => {
      if (row.state.kind !== 'team_member') return [];
      const launchable = teammateLaunchModel(row.state.model, row.state.agentTool);
      if (!launchable) return [];
      const name = row.title || row.id;
      return [{
        id: row.id,
        name,
        initial: name.slice(0, 1).toUpperCase(),
        model: launchable.model,
        ...(launchable.note ? { modelNote: launchable.note } : {}),
        agentTool: row.state.agentTool ?? '',
        owner: row.state.owner.displayName,
        liveSessions: null,
        /* ABSENT MEANS "NO DEFAULT OF ITS OWN", NOT "NOT LOADED YET" — that is
           the field's stated contract, and it is strictly better than the map
           this replaced, which could not tell those two apart while its
           requests were still in flight. `spaceDefaultProfileId` remains the
           fallback for a teammate that declares none. */
        ...(row.state.defaultProfileId
          ? { defaultProfileId: row.state.defaultProfileId }
          : {}),
        ...(row.state.mode !== undefined ? { mode: row.state.mode } : {}),
      }];
    });
    const profiles: LaunchProfile[] = summaries.flatMap((row) => {
      if (row.state.kind !== 'interaction_profile') return [];
      return [{
        id: row.id,
        name: row.title || row.id,
        version: row.state.activeVersion ?? row.state.currentDraftVersion,
        status: row.state.status,
        isSpaceDefault: row.id === spaceDefaultProfileId,
        /* The template facts stay constant — one static template ships, and
           profiles are validated against it before launch. The SURFACE does
           not: it is the profile's own choice now, so the picker reads it
           from the projection instead of asserting Chat for everyone. A draft
           with no opinion still falls back to the template's Chat, which is
           what it will actually do once pinned. */
        ...CORE_CHAT_LAUNCH_PRESENTATION,
        initialContentSurface:
          row.state.initialContentSurface ?? CORE_CHAT_LAUNCH_PRESENTATION.initialContentSurface,
      }];
    });
    const projects: LaunchProject[] = linkedProjects.map((project, index) => ({
      id: project.id,
      name: project.name,
      trusted: project.trust === 'trusted',
      /* Only a node admin is sent the path (W11); a member's row says trusted alone. */
      detail: project.trust === 'trusted'
        ? (project.workingDir ? `trusted · ${project.workingDir}` : 'trusted')
        : '',
      ...(project.trust === 'untrusted'
        ? { reason: "untrusted — can't host sessions · trust it in Node settings" }
        : {}),
      selectedByDefault: index === 0 && project.trust === 'trusted',
    }));
    /*
     * MEMORIES, and the reason this is `undefined` rather than `[]` when the
     * kind has not been hydrated.
     *
     * `entities` holds whatever has been read into this client, so an empty
     * result here has two possible causes — the space genuinely has no
     * memories, or nobody has asked for the kind — and they are different
     * facts. Returning `[]` would let the picker say "this space has no
     * memories" on the strength of a read that never happened. The `rows`
     * cache settles it: `memory::*::*` exists only once `ensureKind` has actually
     * run the query, which is the same key every list panel hydrates through.
     */
    const memoryRows = summaries.filter((row) => row.state.kind === 'memory');
    const memories: LaunchMemory[] | undefined = rows[rowsKey('memory', undefined, undefined)]
      ? memoryRows.map((row) => {
          const mark = memoryEpistemics(row.badges);
          const scope = memoryScopeOf(row);
          return {
            id: row.id,
            statement: row.title || row.excerpt || row.id,
            subjectScope: scope?.subjectScope ?? 'scope not recorded',
            mark: mark.word,
            /* NOT `mark.injected`. That flag is the WORKING-SET rule, where
               spawn drops superseded rows. An explicitly picked id is the
               opposite case: `execution-handlers.ts:167` injects it because the
               caller named THAT memory. Reusing the working-set flag here would
               tell the viewer their pick will be ignored when it will not. */
            injectedWhenPicked: true,
            detail: mark.full,
          };
        })
      : undefined;
    /* THE ADD POOLS for the launch's selection groups (I9). Same rule as
       memories: a kind nobody has hydrated is UNKNOWN, not empty, so the
       reference pool exists only once at least one reference kind was read,
       and holds only the kinds that were. */
    /* `rowsKey`, not a hand-spelled key: the row keys grew a sort segment
       (`kind::*::*`) and the literal `${kind}::*` never matched again, so on a
       real node both pools read as never-hydrated forever. */
    const referenceKinds = REFERENCE_KINDS.filter((kind) => rows[rowsKey(kind, undefined, undefined)]);
    const referenceCandidates = referenceKinds.length > 0
      ? summaries.filter((row) => referenceKinds.includes(row.state.kind)).map(referenceCandidateRow)
      : undefined;
    const skillCandidates = skillOptions?.map(skillCandidateRow);
    const capacity = executionCapacity
      ? {
          slotsFree: Math.max(0, executionCapacity.total - executionCapacity.used),
          slotsTotal: executionCapacity.total,
          ...(executionCapacity.ghosts !== undefined ? { ghosts: executionCapacity.ghosts } : {}),
        }
      : undefined;
    return {
      /* ORDERED HERE, at the one place the roster is derived, so every launch
         surface inherits it: the sheet's radiogroup, the quick config's select
         behind every Run, and New Session — which has no picker at all and
         takes `teammates[0]` as the teammate. Sorting in the surfaces instead
         would be three call sites that can drift, and would leave whichever one
         nobody remembered on the old insertion order. */
      ...launchLoaders,
      ...(skillCandidates ? { skillCandidates } : {}),
      ...(referenceCandidates ? { referenceCandidates } : {}),
      teammates: orderTeammatesByRecency(teammates, launchRecents),
      projects,
      profiles,
      ...(memories ? { memories } : {}),
      ...(capacity ? { capacity } : {}),
    };
  }, [entities, spaceId, linkedProjects, executionCapacity, spaceDefaultProfileId, rows, launchRecents, launchLoaders, skillOptions]);

  /* Surface Audit 2026-07-29: the composer rendered ENABLED and wired to
     nothing — inviting an action it could not perform, the worst honesty
     class on the board. Same passthrough shape as spawn: the seam command,
     then the anchor's own thread re-read (postAndRefresh below) so the echo
     is on screen.

     THIS USED TO RE-RUN hydrate() — the FULL boot read set (menu, liveness,
     projects, settings, graph, four kind queries, one connections read per
     teammate) after EVERY message sent. Against a pool of 8 that is a
     self-inflicted burst of a dozen-plus transactions per keystrokeful of
     chat, and it is redundant: the durable event stream (message.created,
     counter.changed) converges every summary a post can touch, and the
     thread re-read shows the echo. The command result plus the stream IS the
     convergence path — the same rule spawn() already follows. */
  const postMessage = useCallback(
    (input: PostMessageInput) => seam.commands.postMessage(input),
    [seam],
  );

  /**
   * THE FILTER REACHES THE SEAM (D57's fifth layer).
   *
   * This previously read `(kind) => () => rows[kind] ?? []`: the type promised
   * a filter parameter and the implementation never bound it, so every tier —
   * Open, Done, Archived — received the SAME pre-hydrated array. Four sessions
   * rendered as twelve, one set counted three times, and the seam's executor
   * clause could not run because nothing ever called it with a filter.
   *
   * Nothing could see it. `(filter: unknown)` is a signature that PROMISES
   * acceptance, and an implementation ignoring its argument is type-legal, so
   * tsc is structurally blind to it. Panel tests inject their own `rowsFor`;
   * executor tests call the seam directly. The gap sat exactly between two
   * suites that were both green.
   *
   * Now keyed per (kind, filter, SORT) — the hydration key LLD §3.1 specifies
   * — and an unseen key hydrates on demand. It returns [] until that resolves,
   * which is honest: not-yet-loaded is a real state and it is not the same as
   * empty.
   *
   * THE SORT IS PART OF THE KEY, AND THAT IS THE WHOLE OF WHY IT WORKS. The
   * order is decided by Postgres (`collections.ts` SORTS) and arrives as the
   * ORDER OF `page.items`; there is nowhere else for it to live. Keying on the
   * filter alone would have made "Priority" and "Due date" the same cache
   * entry, so the second one asked for would silently serve the first one's
   * rows — the same class of defect as `rowsFor` ignoring its filter, one
   * argument later.
   *
   * AND IT IS LIVE. The key still decides WHICH read answered; `projectRows`
   * decides what those rows currently say, whether the stream has added one,
   * and — under the same sort — WHERE the arrival belongs. An unread key is
   * still `[]` and still schedules its read; the projection augments the read
   * path, it never stands in for it, or a kind nobody has asked for would
   * render as confidently empty.
   */
  // `pending` and `claimedReads` are declared above `absorb`, because the row
  // cache's LRU eviction has to release a claim along with the page it drops.
  const [pendingTick, setPendingTick] = useState(0);

  /**
   * ONE PROJECTION PER KEY PER DATA GENERATION.
   *
   * `projectRows` builds a new array, and `rowsFor` is called from render — so
   * without this the same key would hand every consumer a fresh identity on
   * every render, and the `useMemo`/`useEffect` deps downstream (WorkspaceView's
   * roster, GateApp's palette, useHomeData's three lists) would churn without
   * end. The Map is re-created only when the ids or the entities change, which
   * makes "the data did not change" and "the array is the same array" the same
   * statement. Pinned by a test, because the failure is a render loop nobody
   * would attribute to this file.
   */
  const projected = useMemo(() => new Map<string, readonly EntitySummary[]>(), [rows, entities, spaceId]);

  const rowsFor = useCallback(
    (kind: string) =>
      (filter?: unknown, sort?: CollectionQuery['sort']): readonly EntitySummary[] => {
        const key = rowsKey(kind, filter, sort);
        // THE RECENCY STAMP, and the reason it is safe from render: the ledger
        // is a plain Map behind a ref. Nothing subscribes to it, so writing it
        // here cannot schedule a render — and it is the ONLY place that knows a
        // list is still on screen. Stamping at write time instead would make
        // the LRU a write-order queue and evict the list being looked at in
        // favour of one nobody has opened since boot.
        rowRecency.current.touch(key);
        const page = rows[key];
        if (page === undefined) {
          // Record the miss; the effect below performs the read. Requesting
          // from inside render must never dispatch, so this only marks intent.
          if (!claimedReads.current.has(key)) {
            claimedReads.current.add(key);
            pending.current.set(key, { kind, filter, sort });
            rowReads.current.set(key, { kind, filter, sort });
            queueMicrotask(() => setPendingTick((n) => n + 1));
          }
          return before?.data.lists[key]?.rows ?? EMPTY_ROWS;
        }
        const hit = projected.get(key);
        if (hit) return hit;
        const out = projectRows({ ordered: page.ids, entities, kind, spaceId, filter, sort });
        projected.set(key, out);
        return out;
      },
    [rows, entities, spaceId, projected, before],
  );

  /**
   * WHETHER THERE IS MORE, AND WHETHER IT IS COMING — the two facts a list
   * needs to say `50+` honestly instead of `50`.
   *
   * A key nobody has read yet reports `loading`, never `hasMore: false`: the
   * difference between "there is no more" and "we have not asked" is exactly
   * the distinction a saturated first page erased, and reporting the first
   * while meaning the second is how a 182-row list came to call itself 50.
   */
  const pageStateOf = useCallback(
    (kind: string) =>
      (filter?: unknown, sort?: CollectionQuery['sort']): ListPageState => {
        const key = rowsKey(kind, filter, sort);
        rowRecency.current.touch(key);
        const page = rows[key];
        const last = page === undefined ? before?.data.lists[key] : undefined;
        if (page === undefined) return { hasMore: false, loading: true, ...(before && last ? { asOf: before.at, ...(last.total === undefined ? {} : { total: last.total }) } : {}) };
        return {
          hasMore: page.nextCursor !== null,
          loading: page.loading,
          ...(page.total === undefined ? {} : { total: page.total }),
        };
      },
    [rows, before],
  );

  /**
   * Fetch the next keyset page for a (kind, filter, sort) and APPEND it.
   *
   * Guarded on a ref, not on `rows`: a scroll sentinel fires several times
   * inside one frame, and state written by the first call is not visible to
   * the second. Each of them would spend the SAME cursor, fetch the same page
   * and append nothing — the list stops growing while looking busy.
   */
  const loadMore = useCallback(
    (kind: string) =>
      (filter?: unknown, sort?: CollectionQuery['sort']): void => {
        if (!spaceId) return;
        const key = rowsKey(kind, filter, sort);
        const page = rowsRef.current[key];
        if (!page || page.nextCursor === null || pagesInFlight.current.has(key)) return;
        pagesInFlight.current.add(key);
        const generation = spaceGeneration.current;
        const cursor = page.nextCursor;
        setRows((current) => {
          const live = current[key];
          return live ? { ...current, [key]: { ...live, loading: true } } : current;
        });
        void seam
          .query(queryFor(spaceId, { kind, filter, sort }, cursor))
          .then((result) => absorb(key, result.page, true, generation))
          // The rows already fetched stay; only the attempt to extend them
          // failed. Clearing `nextCursor` stops an endless retry at the
          // sentinel and lets the count stop claiming there is more.
          .catch(() => {
            if (generation !== spaceGeneration.current) return;
            setRows((current) => {
              const live = current[key];
              return live
                ? { ...current, [key]: { ...live, loading: false, nextCursor: null } }
                : current;
            });
          })
          .finally(() => pagesInFlight.current.delete(key));
      },
    [seam, spaceId, absorb],
  );

  // Drains the misses recorded during render. Each (kind, filter, sort) key is
  // read once and cached; `onResync` clearing `rows` re-arms every key. A miss
  // that boot or `ensureKind` has answered since, or is answering, is not read
  // again: see `listReads`.
  useEffect(() => {
    if (!ready || early || !spaceId || pending.current.size === 0) return;
    const reads = [...pending.current.entries()];
    const generation = spaceGeneration.current;
    pending.current.clear();
    for (const [key, read] of reads) {
      if (rowsRef.current[key] !== undefined || listReads.current.has(key)) continue;
      listReads.current.add(key);
      void seam
        .query(queryFor(spaceId, read))
        .then((result) => absorb(key, result.page, false, generation))
        .catch(() => {
          if (generation === spaceGeneration.current) {
            rowRecency.current.touch(key);
            setRows((current) => boundRows({ ...current, [key]: EMPTY_PAGE }));
          }
        })
        .finally(() => { if (generation === spaceGeneration.current) listReads.current.delete(key); });
    }
  }, [ready, early, spaceId, seam, pendingTick, absorb, boundRows]);

  /**
   * KEEP `total` LIVE — the half of a list the event stream could not reach.
   *
   * `projectRows` keeps a list's ROWS current: `category` rides every
   * `entity.upsert` (projector.ts mirrors `ENTITY_COLUMNS` for exactly this
   * reason), so a session going `running -> exited` leaves the In Progress tab
   * and joins Done without a read. `total` had no such path. It is written in
   * ONE place — `absorb`, i.e. only when a page is FETCHED — and `countLabel`
   * returns `String(page.total)` VERBATIM, ignoring the projected rows. So
   * every tab number, the footer line and the kind-selector total were a
   * snapshot of the moment the panel first loaded, frozen until a resync or a
   * space switch.
   *
   * That is the reported defect: the session list's In Progress tab kept
   * saying 2 while the rows under it emptied out. Boards (below) and the rail
   * counters (above) were both given this re-arm; lists were left out, and the
   * miss is invisible in any test that does not let a row CHANGE CATEGORY
   * after the first page has landed.
   *
   * `limit: 1`, NOT a page refetch. `queryTotal` runs `count(*)` over the
   * query's WHERE with the cursor clause and the limit both excluded, so a
   * one-row request returns the identical number for one row's worth of
   * assembly. It also cannot disturb paging: this writes `total` and NOTHING
   * else, so a key the user has scrolled 200 rows into keeps all 200 ids and
   * its `nextCursor`. Re-absorbing a fresh page 1 would have thrown them away.
   *
   * Debounced and trailing, exactly like its two siblings and for the same
   * reason: a spawn or an agent's run of writes is a BURST, and one count per
   * event per open list is a self-inflicted flood for numbers read at a glance.
   */
  useEffect(() => {
    if (!spaceId) return undefined;
    const trigger = createCoalescedTrigger({
      quietMs: EVENT_REFRESH_QUIET_MS,
      maxWaitMs: EVENT_REFRESH_MAX_WAIT_MS,
      run: async () => {
        const generation = spaceGeneration.current;
        const probes: (() => Promise<unknown>)[] = [];
        // Only keys that actually HOLD a page. A key still in flight has no
        // total to correct, and its own response is about to write a fresh one.
        for (const [key, read] of rowReads.current) {
          if (rowsRef.current[key] === undefined) continue;
          probes.push(() => seam
            .query({ ...queryFor(spaceId, read), limit: 1 } as CollectionQuery)
            .then((result) => {
              if (generation !== spaceGeneration.current) return;
              const total = result.page.total;
              if (total === undefined) return;
              setRows((current) => {
                const live = current[key];
                // Identity is load-bearing: `projected` is memoised on `rows`,
                // so writing an equal total would rebuild every list's row
                // array on every event burst.
                if (!live || live.total === total) return current;
                return { ...current, [key]: { ...live, total } };
              });
            })
            .catch(() => undefined));
        }
        // Bounded: one tab with a full row cache must not hold 64 pooled
        // connections at once (see event-refresh.ts for the measurement).
        await runLimited(probes, EVENT_REFRESH_CONCURRENCY);
      },
    });
    const unsubscribe = seam.onEvent(() => trigger.note());
    return () => {
      trigger.dispose();
      unsubscribe();
    };
  }, [seam, spaceId]);

  // -- Board reads (A2) -------------------------------------------------------
  //
  // Same key-miss-then-drain shape as `rowsFor` above, for the same reason:
  // requesting from inside render must never dispatch. A separate cache
  // because the answer is a different SHAPE — the server's groups, not a row
  // array — and because its refresh rule differs: group membership is
  // server-computed, so a state change must re-run the grouped read rather
  // than re-project rows locally (the client never groups, L3).
  const [boards, setBoards] = useState<Readonly<Record<string, BoardSnapshot>>>({});
  const pendingBoards = useRef(new Set<string>());
  const [boardTick, setBoardTick] = useState(0);
  const boardKeys = useRef<readonly string[]>([]);
  boardKeys.current = Object.keys(boards);

  const boardFor = useCallback(
    (kind: string) =>
      (filter: unknown, groupBy: string): BoardSnapshot | undefined => {
        const key = `${kind}::${groupBy}::${filter === undefined ? '*' : stableKey(filter)}`;
        const hit = boards[key];
        if (hit === undefined && !pendingBoards.current.has(key)) {
          pendingBoards.current.add(key);
          queueMicrotask(() => setBoardTick((n) => n + 1));
        }
        return hit;
      },
    [boards],
  );

  // ONE grouped read of one board key, written into `boards` unless the space
  // moved on underneath it. Returned as a promise so the event re-read can
  // await it — see the trigger below for why that matters.
  const fetchBoard = useCallback(
    (space: SpaceId, key: string, generation: number): Promise<void> => {
      const [kind, groupBy, filterPart] = key.split('::');
      const query = {
        spaceId: space,
        kinds: [kind],
        groupBy,
        ...(filterPart && filterPart !== '*' ? { filters: JSON.parse(filterPart) } : {}),
      } as unknown as CollectionQuery;
      return seam
        .query(query)
        .then((result) => {
          if (generation !== spaceGeneration.current) return;
          setBoards((current) => ({
            ...current,
            [key]: {
              groups: result.groups ?? [],
              nextCursor: result.page.nextCursor,
              // The resolved query names the limit it applied; the honesty
              // banner needs the number, not a guess.
              limit: result.query.limit ?? result.page.items.length,
            },
          }));
        })
        .catch((error: unknown) => {
          if (generation !== spaceGeneration.current) return;
          // A failed REFRESH keeps the last good board: the next round retries,
          // and an incident (a queue-full 503 lands exactly when the node is
          // busy) must not turn every open board into an error panel. Only a
          // key with nothing good to show gets the error snapshot.
          setBoards((current) => current[key] !== undefined && current[key].error === undefined ? current : ({
            ...current,
            [key]: {
              groups: [],
              nextCursor: null,
              limit: 0,
              error: String((error as { message?: string })?.message ?? error),
              retry: () => {
                setBoards(({ [key]: _gone, ...rest }) => rest);
                pendingBoards.current.add(key);
                setBoardTick((n) => n + 1);
              },
            },
          }));
        });
    },
    [seam],
  );

  // First reads and retries: the keys `boardFor` missed on.
  useEffect(() => {
    if (!ready || !spaceId || pendingBoards.current.size === 0) return;
    const keys = [...pendingBoards.current];
    const generation = spaceGeneration.current;
    pendingBoards.current.clear();
    for (const key of keys) void fetchBoard(spaceId, key, generation);
  }, [ready, spaceId, fetchBoard, boardTick]);

  const boardsReady = useRef(ready);
  boardsReady.current = ready;

  // Keep the board current from the durable stream, debounced like the
  // counters read: any event re-reads every cached key. The STALE snapshot
  // keeps rendering until the fresh one lands — a refetch must never flash
  // skeletons over a board someone is dragging on.
  //
  // The round AWAITS its reads, through `runLimited`. It used to only mark
  // every key pending and bump `boardTick`, so the drain effect above fired
  // every cached board's grouped query at once and the round "finished"
  // before any of them had: the single-flight guarded nothing, boards are
  // never evicted, and under a continuous stream with grouped reads slower
  // than the 2s ceiling the waves overlapped again (PR #769 review, M1).
  useEffect(() => {
    if (!spaceId) return undefined;
    const trigger = createCoalescedTrigger({
      quietMs: EVENT_REFRESH_QUIET_MS,
      maxWaitMs: EVENT_REFRESH_MAX_WAIT_MS,
      run: async () => {
        // Not ready means a reset is under way, and a reset clears `boards`.
        if (!boardsReady.current) return;
        // A key already pending is about to be read by the drain effect.
        const keys = boardKeys.current.filter((key) => !pendingBoards.current.has(key));
        if (keys.length === 0) return;
        const generation = spaceGeneration.current;
        await runLimited(
          // Checked as each task STARTS: disposing the trigger does not cancel
          // a running round, and a space switch would otherwise still send the
          // old space's queued reads only to discard their answers.
          keys.map((key) => () =>
            generation === spaceGeneration.current ? fetchBoard(spaceId, key, generation) : Promise.resolve()),
          EVENT_REFRESH_CONCURRENCY,
        );
      },
    });
    const unsubscribe = seam.onEvent(() => trigger.note());
    return () => {
      trigger.dispose();
      unsubscribe();
    };
  }, [seam, spaceId, fetchBoard]);

  const detailOf = useCallback((id: string) => details[id as EntityId], [details]);
  // Summary first — see the docblock on `GateData.capabilitiesOf`. Both reads
  // are subscribed snapshots, so this re-creates (and re-gates every consumer)
  // exactly when either source changes.
  const capabilitiesOf = useCallback(
    (id: string): EntityCapabilities | undefined =>
      entities[id as EntityId]?.capabilities ?? details[id as EntityId]?.capabilities,
    [entities, details],
  );
  const connectionsOf = useCallback(
    (id: string) => selectConnectionsOf(id as EntityId)(domain.store.getState()),
    // edgeProjection/details are subscribed snapshots: their identity changes
    // re-create this callback and therefore re-render every consumer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [domain, edgeProjection, details],
  );

  const reconcileCommand = useCallback(
    (result: CommandResult | AttentionRequestMutationResult) => {
      const store = domain.store.getState();
      if ('affectedCount' in result) {
        store.ingestSummaries([result.entity]);
        return;
      }
      if (result.patches.length > 0) store.ingestSummaries(result.patches);
      if (result.entity) store.ingestDetail(result.entity);
    },
    [domain],
  );

  /**
   * FILL a panel's cache — never invalidate it. Safe to call from render, and
   * `renderPanel` does exactly that, which is why the early return below is
   * load-bearing rather than an optimisation.
   *
   * THE COROLLARY, stated because it was missed once: `pull` CANNOT refresh an
   * open panel. Its detail is cached (that is why it renders) and an edge
   * change bumps no message counter, so both halves read fresh and this
   * returns without a request. A local write that must be re-read goes through
   * `refetchDetail`.
   */
  const pull = useCallback(
    async (id: string) => {
      const generation = spaceGeneration.current;
      const state = domain.store.getState();
      // Bounded caches may evict an entry while its old read-claim survives.
      // Cache absence re-arms that half so reopening an evicted panel refetches.
      if (
        state.details[id as EntityId] === undefined
        && !detailReadsInFlight.current.has(id)
      ) pulledDetails.current.delete(id);
      if (
        state.messagesByAnchor[id as EntityId] === undefined
        && !messageReadsInFlight.current.has(id)
      ) pulledMessages.current.delete(id);
      const needsDetail = state.details[id as EntityId] === undefined
        && !pulledDetails.current.has(id)
        && !detailReadsInFlight.current.has(id);
      const cachedMessages = state.messagesByAnchor[id as EntityId];
      const messageCount = state.entities[id as EntityId]?.counters.messages
        ?? state.details[id as EntityId]?.counters.messages
        ?? cachedMessages?.length
        ?? -1;
      const messagesStale = cachedMessages === undefined
        || representedThreadMessageCount(cachedMessages) < messageCount;
      const needsMessages = messagesStale
        && pulledMessages.current.get(id) !== messageCount
        && !messageReadsInFlight.current.has(id);
      if (!needsDetail && !needsMessages) return;
      // Each half carries its OWN budget. Detail and thread already hydrate
      // independently, and a 404 on the detail must not also silence this
      // anchor's thread for the rest of the page — they are different reads
      // about different things and they fail for different reasons.
      const readDetail = needsDetail && !readBlocked(readFailures.current, readKey('d', id));
      const readMessages = needsMessages
        && !readBlocked(readFailures.current, readKey('m', id), messageCount);
      if (!readDetail && !readMessages) return;
      if (readDetail) detailReadsInFlight.current.set(id, generation);
      if (readMessages) messageReadsInFlight.current.set(id, generation);
      // Each rejection is CAPTURED next to the read that produced it, not
      // merged: "the node is drowning" and "there is no such entity" are both
      // failures, they must not be retried the same way, and one half's answer
      // must not be attributed to the other. Downstream still reads `undefined`.
      let detailError: unknown;
      let threadError: unknown;
      let [detail, thread] = await Promise.all([
        readDetail
          ? seam.entity(id as never).catch((error: unknown) => { detailError = error; return undefined; })
          : Promise.resolve(undefined),
        // The thread rides the same pull: a composer that posts into a tab
        // that never READS is only half a fix (Surface Audit). A read error
        // leaves the id absent — the tab renders its designed empty state
        // rather than a fabricated zero.
        readMessages
          ? seam.messages(id as never).catch((error: unknown) => { threadError = error; return undefined; })
          : Promise.resolve(undefined),
      ]);
      if (generation !== spaceGeneration.current) {
        if (detailReadsInFlight.current.get(id) === generation) detailReadsInFlight.current.delete(id);
        if (messageReadsInFlight.current.get(id) === generation) messageReadsInFlight.current.delete(id);
        return;
      }
      if (detailReadsInFlight.current.get(id) === generation) detailReadsInFlight.current.delete(id);
      if (messageReadsInFlight.current.get(id) === generation) messageReadsInFlight.current.delete(id);
      const currentVersion = domain.store.getState().entities[id as EntityId]?.version;
      if (detail && currentVersion !== undefined && currentVersion > detail.version) {
        detailError = new Error(`stale detail version ${detail.version}; current is ${currentVersion}`);
        detail = undefined;
      }
      const latestState = domain.store.getState();
      const latestCachedMessages = latestState.messagesByAnchor[id as EntityId];
      const latestMessageCount = latestState.entities[id as EntityId]?.counters.messages
        ?? latestState.details[id as EntityId]?.counters.messages
        ?? latestCachedMessages?.length
        ?? -1;
      if (
        thread
        && thread.nextCursor == null
        && latestMessageCount >= 0
        && representedThreadMessageCount(thread.items) < latestMessageCount
      ) {
        threadError = new Error(
          `stale thread represented ${representedThreadMessageCount(thread.items)} of ${latestMessageCount} messages`,
        );
        thread = undefined;
      }
      /* WHAT FAILED, AND WHETHER IT MAY BE ASKED AGAIN.
         A claim is taken before the await so concurrent renders issue ONE
         request. If the read then rejects, the claim is RELEASED — otherwise
         the id is remembered as read while nothing was cached, which is
         precisely what left the panel spinning — and the failure is recorded so
         the release is bounded by attempts and spaced by backoff. */
      const detailFailed = readDetail && detail === undefined;
      const threadFailed = readMessages && thread === undefined;
      if (detailFailed) recordReadFailure(readFailures.current, readKey('d', id), detailError);
      if (threadFailed) {
        recordReadFailure(
          readFailures.current,
          readKey('m', id),
          threadError,
          latestMessageCount,
        );
      }
      if (detailFailed) pulledDetails.current.delete(id);
      if (threadFailed) pulledMessages.current.delete(id);
      if (readDetail && !detailFailed) pulledDetails.current.add(id);
      if (readMessages && !threadFailed) pulledMessages.current.set(id, latestMessageCount);
      // A half that ANSWERED clears its own record — a failure an hour from now
      // gets a full budget rather than inheriting a spent one — and is also
      // evidence about the NODE, not just this id: it just served a read, so
      // every id whose budget was spent against a node that was failing is
      // given another chance. Terminal records are left alone; a 404 does not
      // become readable because some other entity did.
      if (readDetail && !detailFailed) readFailures.current.delete(readKey('d', id));
      if (readMessages && !threadFailed) readFailures.current.delete(readKey('m', id));
      if ((readDetail && !detailFailed) || (readMessages && !threadFailed)) {
        forgiveExhaustedReads(readFailures.current);
      }
      /* THE DETAIL GOES INTO THE STORE, not beside it. `entity.upsert` then
         overlays the fresher envelope onto it (reducers.mergeSummary keeps the
         heavy sections), so an open panel shows a title someone else changed
         without anyone re-reading — the same loop the lists get, for free.
         The re-entrancy guard moved to a ref because the store's `details` is
         no longer this hook's state: guarding on it would re-arm the read
         every time an event touched the entity. */
      /* A FAILED READ IS RE-ARMED, BUT ONLY A BOUNDED NUMBER OF TIMES (see
         `readFailures`). The older rule here — never re-arm — was written
         against the right hazard and picked the wrong side of it: `renderPanel`
         calls `pull` FROM RENDER whenever the detail is missing, so clearing
         the guard unconditionally on failure IS an unbounded request loop. But
         never clearing it means one 503 strands that entity's panel for the
         life of the page, which is the defect this replaced. The bound is what
         lets both be false at once. `onResync` still clears the claims, the
         same "catch-up integrity was lost, re-run the reads" rule the rest of
         this hook obeys. */
      if (detail) domain.store.getState().ingestDetail(detail);
      if (thread) domain.store.getState().ingestMessages(id as EntityId, [...thread.items]);
    },
    [seam, domain],
  );

  /** Post, then re-read THAT anchor's thread so the echo is visible truth. */
  const postAndRefresh = useCallback(
    async (input: PostMessageInput) => {
      const generation = spaceGeneration.current;
      const result = await postMessage(input);
      const anchor = input.anchorIds[0];
      if (!anchor) return result;
      const thread = await seam.messages(anchor as never).catch(() => undefined);
      if (thread && generation === spaceGeneration.current) {
        domain.store.getState().ingestMessages(anchor, [...thread.items]);
      }
      return result;
    },
    [postMessage, seam, domain],
  );

  const graphNodes = useMemo(
    () =>
      graphLoad.phase === 'error'
        ? EMPTY_ROWS
        : graphLoad.nodeIds
            .map((id) => entities[id])
            .filter(
              (entity): entity is EntitySummary =>
                entity !== undefined && entity.spaceId === spaceId,
            ),
    [graphLoad.phase, graphLoad.nodeIds, entities, spaceId],
  );
  const graphEdges = useMemo(() => {
    if (graphLoad.phase === 'error') return [];
    const nodeIds = new Set(graphNodes.map((node) => node.id));
    return Object.values(edgeProjection).filter(
      (edge) => nodeIds.has(edge.source.id) && nodeIds.has(edge.target.id),
    );
  }, [graphLoad.phase, graphNodes, edgeProjection]);
  const linkedPullRequests = useMemo(
    // Use the normalized edge family, not the graph screen's endpoint filter.
    // A freshly opened detail may hydrate a tracks edge whose PR endpoint did
    // not fit in the bounded graph page; the edge snapshot is still a valid
    // enriched read and the index deliberately falls back to it.
    () => indexLinkedPullRequests(graphNodes, Object.values(edgeProjection)),
    [graphNodes, edgeProjection],
  );
  const linkedPullRequestsOf = useCallback(
    (id: string): readonly LinkedPullRequestFacts[] =>
      linkedPullRequests.get(id) ?? EMPTY_LINKED_PULL_REQUESTS,
    [linkedPullRequests],
  );
  const refreshGraph = useCallback(() => {
    if (spaceId) void loadGraph(spaceId, graphWindow);
  }, [spaceId, loadGraph, graphWindow]);
  // Choosing a window is a READ, not a client-side filter — which is the whole
  // point of it being a window rather than a rank. State lives here, above the
  // read, so the canvas cannot drift from what was asked for.
  const chooseGraphWindow = useCallback(
    (next: string) => {
      setGraphWindow(next);
      if (spaceId) void loadGraph(spaceId, next);
    },
    [spaceId, loadGraph],
  );
  const graph = useMemo<GateGraphData>(
    () => ({
      nodes: graphNodes,
      edges: graphEdges,
      loading: graphLoad.phase === 'loading',
      error: graphLoad.error,
      now: graphLoad.now,
      refresh: refreshGraph,
      window: graphWindow,
      setWindow: chooseGraphWindow,
      atCeiling: graphLoad.atCeiling,
      limit: GRAPH_NODE_LIMIT,
    }),
    [graphNodes, graphEdges, graphLoad, refreshGraph, graphWindow, chooseGraphWindow],
  );

  // Exposed through the returned object so views can request a panel's detail
  const countsFor = useCallback(
    (kind: string) => kindCounts?.[kind as keyof SpaceKindCounts],
    [kindCounts],
  );

  const refreshCounts = useCallback(() => {
    if (!spaceId) return;
    const generation = spaceGeneration.current;
    void Promise.resolve()
      .then(() => seam.counts(spaceId))
      .then((counts) => {
        if (generation === spaceGeneration.current) setKindCounts(counts);
      })
      .catch(() => undefined);
  }, [seam, spaceId]);

  /**
   * THE `/` SUBJECT, read once per space rather than once per composer.
   *
   * Its own effect and not part of `hydrate`: a skill list is an enhancement
   * to every input box, never a boot gate, and folding it into the boot read
   * set would let a node that cannot answer it hold the workspace at
   * `ready === false`. Reset to `undefined` on the way in so a previous
   * space's skills can never be offered under a new space's `/`.
   */
  useEffect(() => {
    if (!spaceId) return;
    let current = true;
    setSkillOptions(undefined);
    void loadSkillTriggerOptions({ port: seam, spaceId }).then(
      (skills) => {
        // An empty page IS an answer — the measured zero that earns the
        // control and the "no matches" line.
        if (current) setSkillOptions(skills);
      },
      () => {
        // A failed read measured nothing, so the capability stays
        // unestablished and `/` keeps typing plain text. `[]` here would
        // report an outage as an empty catalog.
        if (current) setSkillOptions(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [seam, spaceId]);

  /**
   * Membership in the picker's shape. `isAgent` is the actor's own flag, so
   * the meta line distinguishes a teammate from a person without this layer
   * naming a kind.
   */
  const mentionOptions = useMemo<readonly TriggerOption[]>(
    () => members.map((member) => ({
      id: member.id,
      display: member.displayName,
      meta: member.isAgent ? 'agent' : 'member',
    })),
    [members],
  );

  const menuScope = useRef({ seam, spaceId });
  menuScope.current = { seam, spaceId };
  const refreshMenu = useCallback(() => {
    const current = () => menuScope.current.seam === seam && menuScope.current.spaceId === spaceId;
    if (!spaceId || !current()) return;
    const generation = spaceGeneration.current;
    void seam.spaceSettings(spaceId).then((settings) => {
      if (current() && generation === spaceGeneration.current) setMenu(resolveMenu(settings.menu ?? null));
    }).catch(() => undefined);
  }, [seam, spaceId]);

  /** See `GateData.refreshTaskAxes` — axis writes emit no workspace event. */
  const refreshTaskAxes = useCallback(() => {
    if (!spaceId) return;
    void seam
      .spaceSettings(spaceId)
      .then((settings) => {
        setTaskAxes(settings.taskAxes ?? []);
        // W4 — the workflows ride the SAME round trip, so the one refresh
        // keeps both registries current together (a workflow write from
        // Settings reuses this exact callback).
        setTaskWorkflows(settings.taskWorkflows ?? []);
      })
      .catch(() => undefined);
  }, [seam, spaceId]);

  // without reaching for the seam themselves.
  const data = useMemo<GateData & { pull: (id: string) => void }>(
    () => ({
      ready,
      spaceId,
      spaces,
      members,
      taskAxes,
      taskWorkflows,
      refreshTaskAxes,
      refreshMenu,
      mentionOptions,
      skillOptions,
      viewerActor,
      menu,
      connection,
      bootError,
      bootErrorCode,
      bootWarming,
      authRequired,
      liveIds,
      livenessOf,
      rowsFor,
      boardFor,
      pageStateOf,
      loadMore,
      countsFor,
      kept,
      refreshCounts,
      detailOf,
      capabilitiesOf,
      refetchDetail: (id: string) => void refetchDetail(id),
      staleDetails,
      freshenDetail,
      connectionsOf,
      activity,
      messagePulses,
      graph,
      linkedPullRequestsOf,
      launch,
      ensureKind,
      selectSpace,
      acceptSpace,
      forgetSpace,
      spawn,
      postMessage: postAndRefresh,
      messagesOf: (id: string) => messagesByAnchor[id as EntityId],
      reconcileCommand,
      seam,
      nodeKey: nodeKeyOf(options.serverBaseUrl),
      domain,
      pull: (id: string) => void pull(id),
    }),
    [ready, spaceId, spaces, members, taskAxes, taskWorkflows, refreshTaskAxes, refreshMenu, mentionOptions, skillOptions, viewerActor, menu, connection, bootError, bootErrorCode, bootWarming, authRequired, liveIds, livenessOf, rowsFor, boardFor, pageStateOf, loadMore, countsFor, kept, refreshCounts, detailOf, refetchDetail, staleDetails, freshenDetail, connectionsOf, activity, messagePulses, graph, linkedPullRequestsOf, launch, ensureKind, selectSpace, acceptSpace, forgetSpace, spawn, postAndRefresh, messagesByAnchor, reconcileCommand, seam, options.serverBaseUrl, domain, pull],
  );

  return data;
}
