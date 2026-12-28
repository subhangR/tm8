/**
 * Search v1 — the indexer (DESIGN.md §8).
 *
 * Claims queued entities through `public.search_claim`, reads each one with
 * `public.search_read`, builds its document in this process and writes it back
 * with `public.search_apply`. Whatever goes wrong with one of them, also that it
 * takes too long, is counted on that one by `public.search_fail`. These doors
 * are node-admin only; the claims come from the scheduler, never
 * from a request.
 *
 * Nothing here calls a model or a network service. Embedding is a later stage
 * with its own claim (`embed-stage.ts`), so a node with no model still indexes.
 */
import type { Db, DbClaims, Querier } from '../db/types.js';
import { buildDocument, parseSource } from './document.js';

export interface ClaimedEntity {
  readonly entityId: string;
  readonly spaceId: string;
  readonly seq: number | string;
  readonly hash: string | null;
}

/** Reading one text may take this long. A longer one fails, like any other that cannot be read. */
const READ_LIMIT_MS = 5_000;

/** Work in a transaction of its own, of which no statement runs longer than `limitMs`. */
function within<T>(db: Db, claims: DbClaims, limitMs: number, work: (q: Querier) => Promise<T>): Promise<T> {
  return db.tx(claims, async (q) => {
    await q.query("select set_config('statement_timeout', $1, true)", [String(limitMs)]);
    return work(q);
  });
}

export interface IndexBatchResult {
  claimed: number;
  indexed: number;
  unchanged: number;
  removed: number;
  failed: number;
  /** Claims a newer write overtook; the entity is still queued and is read again. */
  stale: number;
}

export interface BackfillResult {
  done: boolean;
  enqueued: number;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The doors that write many rows give up when a writer holds one of them
 * (`lock_timeout` on the function) so they are never the other half of a
 * deadlock. That is not a failure: the next tick calls the door again.
 */
function isLockTimeout(error: unknown): boolean {
  return sqlstateOf(error) === '55P03';
}

function sqlstateOf(error: unknown): unknown {
  const candidate = error as { code?: unknown; details?: { sqlstate?: unknown } } | null;
  return candidate?.details?.sqlstate ?? candidate?.code;
}

function isStale(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && (raw as Record<string, unknown>)['stale'] === true;
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

/** Index one claimed entity. Throws on failure; the caller records it. */
export async function indexClaimed(
  db: Db, claims: DbClaims, item: ClaimedEntity, readLimitMs = READ_LIMIT_MS,
): Promise<'indexed' | 'unchanged' | 'removed' | 'stale'> {
  const source = parseSource(await within(db, claims, readLimitMs, (q) => q.rpc('public.search_read', [item.entityId])));
  if (source === null) {
    // Tombstoned, redacted, or a kind that is not indexed: drop any rows.
    const gone = await db.rpc(claims, 'public.search_apply', [item.entityId, item.seq, null]);
    return isStale(gone) ? 'stale' : 'removed';
  }
  const document = buildDocument(source, { entityId: item.entityId });
  if (item.hash !== null && item.hash === document.hash) {
    const same = await db.rpc(claims, 'public.search_apply', [
      item.entityId,
      item.seq,
      JSON.stringify({ unchanged: true, version: document.version }),
    ]);
    return isStale(same) ? 'stale' : 'unchanged';
  }
  const written = await db.rpc(claims, 'public.search_apply', [item.entityId, item.seq, JSON.stringify(document)]);
  return isStale(written) ? 'stale' : 'indexed';
}

/** Claim up to `limit` entities and index them. One failure does not stop the batch. */
export async function indexBatch(db: Db, claims: DbClaims, limit = 50, readLimitMs = READ_LIMIT_MS): Promise<IndexBatchResult> {
  const claimed = asArray(await db.rpc(claims, 'public.search_claim', [limit])) as ClaimedEntity[];
  const result: IndexBatchResult = { claimed: claimed.length, indexed: 0, unchanged: 0, removed: 0, failed: 0, stale: 0 };
  for (const item of claimed) {
    try {
      const outcome = await indexClaimed(db, claims, item, readLimitMs);
      result[outcome] += 1;
    } catch (error) {
      result.failed += 1;
      try {
        await db.rpc(claims, 'public.search_fail', [item.entityId, item.seq, messageOf(error)]);
      } catch {
        // The claim times out on its own and the entity is retried.
      }
    }
  }
  return result;
}

/** Queue the next slice of entities that were written before the index existed. */
export async function backfillStep(db: Db, claims: DbClaims, batch = 500): Promise<BackfillResult> {
  let raw: Record<string, unknown> | null;
  try {
    raw = (await db.rpc(claims, 'public.search_backfill', [batch])) as Record<string, unknown> | null;
  } catch (error) {
    if (isLockTimeout(error)) return { done: false, enqueued: 0 };
    throw error;
  }
  return { done: raw?.['done'] === true, enqueued: Number(raw?.['enqueued'] ?? 0) };
}

/** A recount reads every passage of a Space. Between two batches of the queue it may take this long, */
const QUICK_RECOUNT_MS = 3_000;
/** and in the repair pass, which nobody waits for, this long. */
const FULL_RECOUNT_MS = 2 * 60_000;

/** Recount one Space, or `null` when it took longer than `limitMs`: its flags stay then, and nothing has changed. */
async function recountSpace(
  db: Db, claims: DbClaims, spaceId: string, limitMs: number,
): Promise<{ updated: number; removed: number } | null> {
  try {
    const counted = await within(db, claims, limitMs, (q) => (
      q.rpc<Record<string, unknown> | null>('public.search_recount_terms', [spaceId])
    ));
    return { updated: Number(counted?.['updated'] ?? 0), removed: Number(counted?.['removed'] ?? 0) };
  } catch (error) {
    if (sqlstateOf(error) === '57014') return null;
    throw error;
  }
}

export interface RecountResult {
  spaces: string[];
  /** Too large to recount here: the repair pass does it. */
  tooLarge: string[];
  termsUpdated: number;
  termsRemoved: number;
}

/**
 * Recount the vocabulary of Spaces that lost content (a delete, a redaction)
 * since the last call, so the words leave typo correction soon and not at the
 * next repair pass. `skip` names Spaces not to do now; their flags stay and are
 * picked up by a later call.
 */
export async function recountFlagged(db: Db, claims: DbClaims, skip: readonly string[] = [], limit = 2): Promise<RecountResult> {
  const due = asArray(await db.rpc(claims, 'public.search_recount_due', [limit, skip.length > 0 ? [...skip] : null]));
  const result: RecountResult = { spaces: [], tooLarge: [], termsUpdated: 0, termsRemoved: 0 };
  for (const spaceId of due) {
    if (typeof spaceId !== 'string') continue;
    const counted = await recountSpace(db, claims, spaceId, QUICK_RECOUNT_MS);
    if (counted === null) {
      result.tooLarge.push(spaceId);
      continue;
    }
    result.spaces.push(spaceId);
    result.termsUpdated += counted.updated;
    result.termsRemoved += counted.removed;
  }
  return result;
}

export interface MaintenanceResult {
  requeued: number;
  dropped: number;
  retried: number;
  termsUpdated: number;
  termsRemoved: number;
  spaces: number;
}

/**
 * The repair pass: re-queue what the triggers could not have seen, drop rows
 * whose entity is gone, give failed entities another try, and recount the
 * typo-correction vocabulary, which only ever grows between passes. Spaces that
 * lost content come first; the others, whose counts only drifted, with `all`.
 */
export async function maintenance(db: Db, claims: DbClaims, signal?: AbortSignal, all = true): Promise<MaintenanceResult> {
  let raw: Record<string, unknown> = {};
  try {
    raw = ((await db.rpc(claims, 'public.search_reconcile', [2000])) ?? {}) as Record<string, unknown>;
  } catch (error) {
    // A writer held a row this pass wanted; the next pass repairs the same things.
    if (!isLockTimeout(error)) throw error;
  }
  const result: MaintenanceResult = {
    requeued: Number(raw['requeued'] ?? 0),
    dropped: Number(raw['dropped'] ?? 0),
    retried: Number(raw['retried'] ?? 0),
    termsUpdated: 0,
    termsRemoved: 0,
    spaces: 0,
  };
  const lostContent = asArray(await db.rpc(claims, 'public.search_recount_due', [50, null]));
  for (const spaceId of new Set([...lostContent, ...(all ? asArray(raw['spaces']) : [])])) {
    if (signal?.aborted) break;
    if (typeof spaceId !== 'string') continue;
    // One Space that takes too long does not cost the others their turn.
    const counted = await recountSpace(db, claims, spaceId, FULL_RECOUNT_MS);
    if (counted === null) continue;
    result.termsUpdated += counted.updated;
    result.termsRemoved += counted.removed;
    result.spaces += 1;
  }
  return result;
}
