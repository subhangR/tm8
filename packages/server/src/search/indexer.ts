/**
 * Search v1 — the indexer (DESIGN.md §8).
 *
 * Claims queued entities through `public.search_claim`, builds each one's
 * document in this process and writes it back with `public.search_apply`. All
 * three doors are node-admin only; the claims come from the scheduler, never
 * from a request.
 *
 * Nothing here calls a model or a network service. Embedding is a later stage
 * with its own claim (`embed-stage.ts`), so a node with no model still indexes.
 */
import type { Db, DbClaims } from '../db/types.js';
import { buildDocument, parseSource } from './document.js';

export interface ClaimedEntity {
  readonly entityId: string;
  readonly spaceId: string;
  readonly seq: number | string;
  readonly hash: string | null;
  readonly source: unknown;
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
  const candidate = error as { code?: unknown; details?: { sqlstate?: unknown } } | null;
  return candidate?.details?.sqlstate === '55P03' || candidate?.code === '55P03';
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
  db: Db, claims: DbClaims, item: ClaimedEntity,
): Promise<'indexed' | 'unchanged' | 'removed' | 'stale'> {
  const source = parseSource(item.source);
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
export async function indexBatch(db: Db, claims: DbClaims, limit = 50): Promise<IndexBatchResult> {
  const claimed = asArray(await db.rpc(claims, 'public.search_claim', [limit])) as ClaimedEntity[];
  const result: IndexBatchResult = { claimed: claimed.length, indexed: 0, unchanged: 0, removed: 0, failed: 0, stale: 0 };
  for (const item of claimed) {
    try {
      const outcome = await indexClaimed(db, claims, item);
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

export interface RecountResult {
  spaces: string[];
  termsUpdated: number;
  termsRemoved: number;
}

/**
 * Recount the vocabulary of Spaces that lost content (a delete, a redaction)
 * since the last call, so the words leave typo correction soon and not at the
 * next repair pass. `skip` names Spaces recounted too recently to do again;
 * their flags stay and are picked up by a later call.
 */
export async function recountFlagged(db: Db, claims: DbClaims, skip: readonly string[] = [], limit = 2): Promise<RecountResult> {
  const due = asArray(await db.rpc(claims, 'public.search_recount_due', [limit, skip.length > 0 ? [...skip] : null]));
  const result: RecountResult = { spaces: [], termsUpdated: 0, termsRemoved: 0 };
  for (const spaceId of due) {
    if (typeof spaceId !== 'string') continue;
    const counted = ((await db.rpc(claims, 'public.search_recount_terms', [spaceId])) ?? {}) as Record<string, unknown>;
    result.spaces.push(spaceId);
    result.termsUpdated += Number(counted['updated'] ?? 0);
    result.termsRemoved += Number(counted['removed'] ?? 0);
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
 * typo-correction vocabulary, which only ever grows between passes.
 */
export async function maintenance(db: Db, claims: DbClaims, signal?: AbortSignal): Promise<MaintenanceResult> {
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
  for (const spaceId of asArray(raw['spaces'])) {
    if (signal?.aborted) break;
    if (typeof spaceId !== 'string') continue;
    const counted = ((await db.rpc(claims, 'public.search_recount_terms', [spaceId])) ?? {}) as Record<string, unknown>;
    result.termsUpdated += Number(counted['updated'] ?? 0);
    result.termsRemoved += Number(counted['removed'] ?? 0);
    result.spaces += 1;
  }
  return result;
}
