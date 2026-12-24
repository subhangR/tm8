/**
 * THE ATTENTION SELECTORS — pure functions over the store's state (Attention
 * v2, chapter 5 "UI: one module"). Every surface reads attention through these
 * four, via `useAttention()`: `chipFor(entity)`, `counts()`, `queue(filter)`,
 * `requestsFor(root)`. None of them fetch; the store feeds them.
 *
 * Definitions they settle ONCE for the whole UI (chapter 1):
 * - PENDING is `open` plus legacy `acknowledged`, read as open. The old inbox
 *   read `open` only and disagreed with the dock; that split ends here.
 * - A request counts against its ROLL-UP ROOT (`rootId`, else its own entity).
 *   An entity's chip covers requests rolled up to it AND requests pinned on it,
 *   the same rule as `attention_badges` (migration 255).
 * - COUNTS are distinct roots in the selected scope (actionable by default).
 *   `mine` needs an eligible request assigned to the viewer. FYI is available
 *   explicitly; unassigned is never mine. Seen never reduces either number.
 * - ORDER is level (urgent > high > normal > fyi), then unseen-by-me first,
 *   then total points desc, then oldest first.
 */
import type {
  AttentionLevel,
  AttentionRequest,
  AttentionRequestStatus,
  EntityAttentionSummary,
  EntityId,
} from '@tm8/contract';
import { tm8Asks } from '../domain/attention-kinds';
import type { NavView } from '../routes';

/** The one pending set. Legacy `acknowledged` is open (chapter 1). */
export const PENDING_STATUSES: readonly AttentionRequestStatus[] = ['open', 'acknowledged'];

export function isPending(row: Pick<AttentionRequest, 'status'>): boolean {
  return PENDING_STATUSES.includes(row.status);
}

const LEVEL_RANK: Readonly<Record<AttentionLevel, number>> = { fyi: 0, normal: 1, high: 2, urgent: 3 };

export function levelRank(level: AttentionLevel): number {
  return LEVEL_RANK[level];
}

/** A row with no level is a legacy row, and legacy rows default to `normal` (chapter 1). */
export function levelOf(row: Pick<AttentionRequest, 'level'>): AttentionLevel {
  return row.level ?? 'normal';
}

export function rootOf(row: Pick<AttentionRequest, 'rootId' | 'entityId'>): EntityId {
  return row.rootId ?? row.entityId;
}

/** Whether `row` shows on `entityId`'s chip: rolled up to it, or pinned on it. */
export function countsOn(row: Pick<AttentionRequest, 'rootId' | 'entityId'>, entityId: EntityId): boolean {
  return rootOf(row) === entityId || row.entityId === entityId;
}

/** The chip's inputs (chapter 4 "The chip"). */
export interface AttentionChip {
  level: AttentionLevel;
  /** `i` for FYI, `!` otherwise. */
  icon: 'i' | '!';
  /** grey for FYI, amber (`--pn-wait`) for normal/high, red (`--pn-block`) for urgent. */
  tone: 'fyi' | 'wait' | 'block';
  totalPoints: number;
  pendingCount: number;
  /** Age anchor: the oldest pending request. */
  oldestRequestedAt: string;
  latestReason: string;
}

export function chipLook(level: AttentionLevel): Pick<AttentionChip, 'icon' | 'tone'> {
  if (level === 'fyi') return { icon: 'i', tone: 'fyi' };
  if (level === 'urgent') return { icon: '!', tone: 'block' };
  return { icon: '!', tone: 'wait' };
}

/** The highest level among rows, or null for none. */
export function maxLevelOf(rows: readonly Pick<AttentionRequest, 'level'>[]): AttentionLevel | null {
  let best: AttentionLevel | null = null;
  for (const row of rows) {
    const level = levelOf(row);
    if (best === null || LEVEL_RANK[level] > LEVEL_RANK[best]) best = level;
  }
  return best;
}

/** A chip from request rows; null when there are none. */
export function chipFromRows(rows: readonly AttentionRequest[]): AttentionChip | null {
  if (rows.length === 0) return null;
  let totalPoints = 0;
  let oldest = rows[0]!;
  let latest = rows[0]!;
  for (const row of rows) {
    totalPoints += row.points;
    if (row.createdAt < oldest.createdAt) oldest = row;
    // Strictly-later wins, so equal timestamps keep a stable reason.
    if (row.createdAt > latest.createdAt) latest = row;
  }
  const level = maxLevelOf(rows) ?? 'normal';
  return {
    level,
    ...chipLook(level),
    totalPoints,
    pendingCount: rows.length,
    oldestRequestedAt: oldest.createdAt,
    latestReason: latest.reason,
  };
}

/**
 * A chip from the server badge. `maxLevel` is read loosely: migration 255's
 * `attention_badges` computes it, but the contract summary does not carry it
 * yet. When absent, the level comes from `rowsLevel` (the store's rows for this
 * entity), else `normal`.
 */
export function chipFromBadge(
  badge: EntityAttentionSummary | null | undefined,
  rowsLevel: AttentionLevel | null,
): AttentionChip | null {
  if (!badge || badge.pendingCount <= 0) return null;
  const loose = (badge as EntityAttentionSummary & { maxLevel?: AttentionLevel | null }).maxLevel;
  // The badge's own level wins when it carries one: it is the fresher of the
  // two (the rows refetch on a 2s throttle after the upsert that brought it).
  const level = loose ?? rowsLevel ?? 'normal';
  return {
    level,
    ...chipLook(level),
    totalPoints: badge.totalPoints,
    pendingCount: badge.pendingCount,
    oldestRequestedAt: badge.oldestRequestedAt,
    latestReason: badge.latestReason,
  };
}

export type AttentionFilter = 'mine' | 'all';
export type AttentionScope = 'actionable' | 'fyi' | 'all';

export function isActionable(row: Pick<AttentionRequest, 'level'>): boolean {
  return levelOf(row) !== 'fyi';
}

function inScope(row: AttentionRequest, scope: AttentionScope): boolean {
  return scope === 'all' || (scope === 'actionable' ? isActionable(row) : !isActionable(row));
}

export interface AttentionCounts {
  /** Roots with an eligible pending request assigned to the viewer. */
  mine: number;
  /** Every root with a pending request in the selected scope. */
  all: number;
}

/** One popover / queue row: one roll-up root with its requests combined. */
export interface AttentionQueueRow {
  rootId: EntityId;
  /** Hydrated lazily; null until known. Render the id, styled as an id, meanwhile. */
  title: string | null;
  kind: string | null;
  chip: AttentionChip;
  /** Newest first. */
  requests: readonly AttentionRequest[];
  /** The most recently raised request, retained for consumers needing chronology. */
  latest: AttentionRequest;
  /** Highest priority request in the selected scope: reason, action and Open agree. */
  primary: AttentionRequest;
  /** Every eligible request has been seen by the viewer (the row dims). */
  seen: boolean;
  /** At least one request is assigned to the viewer. */
  mine: boolean;
  /** Requests pinned somewhere other than the root (a session or form), i.e. rolled up. */
  rolledUp: number;
}

export interface EntityName {
  title: string;
  kind: string;
}

function newestFirst(a: AttentionRequest, b: AttentionRequest): number {
  return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

function priorityFirst(a: AttentionRequest, b: AttentionRequest): number {
  return LEVEL_RANK[levelOf(b)] - LEVEL_RANK[levelOf(a)]
    || Number(a.seenByMe === true) - Number(b.seenByMe === true)
    || b.points - a.points
    || a.createdAt.localeCompare(b.createdAt)
    || a.id.localeCompare(b.id);
}

/** Group pending rows by roll-up root. Settled roots are excluded by the caller. */
export function groupByRoot(rows: readonly AttentionRequest[]): Map<EntityId, AttentionRequest[]> {
  const byRoot = new Map<EntityId, AttentionRequest[]>();
  for (const row of rows) {
    if (!isPending(row)) continue;
    const root = rootOf(row);
    const list = byRoot.get(root);
    if (list) list.push(row);
    else byRoot.set(root, [row]);
  }
  return byRoot;
}

export function isMine(rows: readonly AttentionRequest[], viewerId: string | null | undefined): boolean {
  if (!viewerId) return false;
  return rows.some((row) => row.assigneeId != null && row.assigneeId === viewerId);
}

export function countsOf(
  byRoot: ReadonlyMap<EntityId, readonly AttentionRequest[]>,
  viewerId: string | null | undefined,
  scope: AttentionScope = 'actionable',
): AttentionCounts {
  let mine = 0;
  let all = 0;
  for (const rows of byRoot.values()) {
    const eligible = rows.filter((row) => inScope(row, scope));
    if (eligible.length === 0) continue;
    all += 1;
    if (isMine(eligible, viewerId)) mine += 1;
  }
  return { mine, all };
}

/** Whether a request is in a list: whose it is, and whether it asks for something or only informs. */
export function inList(row: AttentionRequest, filter: AttentionFilter, scope: AttentionScope, viewerId: string | null | undefined): boolean {
  return inScope(row, scope) && (filter !== 'mine' || isMine([row], viewerId));
}

/** The queue in chapter 1's order, optionally narrowed to the viewer's own. */
export function buildQueue(
  byRoot: ReadonlyMap<EntityId, readonly AttentionRequest[]>,
  options: {
    filter: AttentionFilter;
    viewerId: string | null | undefined;
    names: ReadonlyMap<EntityId, EntityName>;
    scope?: AttentionScope;
  },
): AttentionQueueRow[] {
  const out: AttentionQueueRow[] = [];
  for (const [rootId, group] of byRoot) {
    const eligible = group.filter((row) => inList(row, options.filter, options.scope ?? 'actionable', options.viewerId));
    const chip = chipFromRows(eligible);
    if (!chip) continue;
    const mine = isMine(eligible, options.viewerId);
    if (options.filter === 'mine' && !mine) continue;
    const requests = [...group].sort(newestFirst);
    const primary = [...eligible].sort(priorityFirst)[0]!;
    const about = tm8Asks(primary.signal)?.about;
    const name = about ? undefined : options.names.get(rootId);
    out.push({
      rootId,
      title: about ?? name?.title ?? null,
      kind: name?.kind ?? null,
      // Queue accessibility text describes the same request as the headline.
      chip: { ...chip, latestReason: primary.reason },
      requests,
      latest: requests[0]!,
      primary,
      seen: eligible.every((row) => row.seenByMe === true),
      mine,
      rolledUp: requests.filter((row) => row.entityId !== rootId).length,
    });
  }
  return out.sort((a, b) => LEVEL_RANK[b.chip.level] - LEVEL_RANK[a.chip.level]
    || Number(a.seen) - Number(b.seen)
    || b.chip.totalPoints - a.chip.totalPoints
    || a.chip.oldestRequestedAt.localeCompare(b.chip.oldestRequestedAt)
    || a.rootId.localeCompare(b.rootId));
}

/** Pending requests shown on `entityId` (own and rolled up), newest first. */
export function requestsOn(rows: readonly AttentionRequest[], entityId: EntityId): AttentionRequest[] {
  return rows.filter((row) => isPending(row) && countsOn(row, entityId)).sort(newestFirst);
}

/** Pending requests RAISED by a session or chat, wherever pinned (F1). */
export function requestsRaisedBy(rows: readonly AttentionRequest[], sessionId: EntityId): AttentionRequest[] {
  return rows.filter((row) => isPending(row) && row.sourceWorkSessionId === sessionId).sort(newestFirst);
}

/**
 * Where clicking a request takes you. A tm8 signal is about the thing it is
 * pinned on (a form opens the form, a conflict its worktree or session);
 * anything a session or chat raised opens THAT session, wherever the request
 * is pinned; otherwise the pinned entity.
 */
export function openTargetOf(
  row: Pick<AttentionRequest, 'entityId' | 'origin' | 'sourceWorkSessionId'>,
): EntityId {
  if (row.origin === 'system') return row.entityId;
  return row.sourceWorkSessionId ?? row.entityId;
}

/** What tm8 says about its own server: about no item, so a note on it reaches nobody, and there is no Undo. */
export function aboutServer(row: Pick<AttentionRequest, 'signal'>): boolean {
  return tm8Asks(row.signal)?.about !== undefined;
}

/**
 * The screen a request of tm8 is answered on, when that is not the page of the
 * thing it is pinned on: a craft's path, the settings of space links, Observe.
 */
export function screenOf(row: Pick<AttentionRequest, 'signal' | 'entityId'>): NavView | null {
  const door = tm8Asks(row.signal)?.door;
  if (door === 'craft') return { view: 'craft', craftId: row.entityId };
  if (door === 'server' || door === 'alerts') return { view: 'observe', page: door };
  return door === 'space-links' ? { view: 'settings', section: 'space-links' } : null;
}

/**
 * Where a row of the bell leads: to where it is answered. A question of a person or an agent to Needs you, at its item, as
 * from the board. What tm8 asks to its own screen, or null: to the thing it is pinned on (`openTargetOf`).
 */
export function viewOf(row: Pick<AttentionQueueRow, 'rootId' | 'primary'>): NavView | null {
  return row.primary.origin === 'system' ? screenOf(row.primary) : { view: 'needsYou', rootId: row.rootId };
}

/**
 * Who asks: a person, a teammate, or tm8, which puts its requests in the name of
 * the one they concern. Null when it is the session alone, as for a loop.
 */
export function askerOf(row: Pick<AttentionRequest, 'signal' | 'sourceWorkSessionId' | 'requestedBy'>): string | null {
  const whose = tm8Asks(row.signal)?.for;
  if (whose === 'tm8') return 'tm8';
  return whose === 'session' && row.sourceWorkSessionId ? null : row.requestedBy.displayName;
}

const ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g;

/** What tm8's own words name by id: what a loop wants to change. */
export function namedIn(row: Pick<AttentionRequest, 'signal' | 'reason'>): EntityId[] {
  return tm8Asks(row.signal)?.names ? [...new Set(row.reason.match(ID))] as EntityId[] : [];
}

/** Whether an answer to `a` fits `b`: all that is read of a request is the same. What else moves a version, as its points, nobody answers. */
export function readsTheSame(a: AttentionRequest, b: AttentionRequest): boolean {
  const read = (r: AttentionRequest) => JSON.stringify([r.reason, levelOf(r), r.assigneeId, r.requestedBy.id, r.sourceWorkSessionId]);
  return read(a) === read(b);
}

/** What waits on one item, as this person answers it: what is asked of them first, then by priority. */
export function toAnswer(row: Pick<AttentionQueueRow, 'requests'>, viewerId: string | null): AttentionRequest[] {
  const theirs = (request: AttentionRequest) => Number(isMine([request], viewerId));
  return [...row.requests].sort((a, b) => theirs(b) - theirs(a) || priorityFirst(a, b));
}

/**
 * tm8 asks for an approval of a product craft. The node leaves it open too,
 * whoever resolves what is beside it (473). Only this signal: tm8 also asks to
 * approve a merge, and that is no craft's.
 */
export function isCraftApproval(row: Pick<AttentionRequest, 'signal'>): boolean {
  return row.signal === 'craft_approval';
}

/**
 * What tm8 asks and one place alone answers: an approval in its craft, an
 * offered bridge and a proposed memory on the bridge's page. Resolve looks like
 * an answer and is none, so it leaves such a request where it is: it is not
 * offered for one alone, and beside others it says so (`leftByResolve`). The
 * node says which stay for this person (475): who may not decide a proposed
 * memory puts their own request away.
 */
export function answeredThere(row: Pick<AttentionRequest, 'signal' | 'staysOpen'>): boolean {
  return row.staysOpen ?? tm8Asks(row.signal)?.only !== undefined;
}

export function leftByResolve(rows: readonly Pick<AttentionRequest, 'signal' | 'staysOpen'>[]): string {
  return [...new Set(rows.filter(answeredThere).map((row) => tm8Asks(row.signal)?.only ?? 'What is answered in its own place stays.'))].join(' ');
}

/** `#a41f`: the short handle chapter 4 uses for a session. */
export function shortHandle(id: string): string {
  return `#${id.replace(/-/g, '').slice(-4)}`;
}

/** Compact age: `45s`, `12m`, `3h`, `2d`. */
export function formatAge(fromIso: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
