/**
 * A small world for search tests, built through the real write doors as
 * `tm8_app`, so the index is filled by the same triggers and the same indexer
 * a running node uses.
 */
import { randomUUID } from 'node:crypto';

import type { Db, DbClaims } from '../../src/db/types.js';
import { backfillStep, indexBatch } from '../../src/search/indexer.js';

export interface SearchWorld {
  /** A node admin: what the indexer job runs as. */
  worker: DbClaims;
  a: DbClaims;
  b: DbClaims;
  spaceA: string;
  spaceB: string;
  memberA: string;
  memberB: string;
}

const ROOT = 'identity-search-root';
const cmid = (label: string): string => `${label}-${randomUUID()}`;

interface CommandResult { entity: { id: string; version: number } }

export async function buildSearchWorld(db: Db, tag: string): Promise<SearchWorld> {
  const root: DbClaims = { identityId: ROOT, nodeAdmin: true };
  await db.rpc(root, 'public.ensure_account', [ROOT, `root-${tag}`, 'Root', null, true, true]);
  const idA = `identity-${tag}-a`;
  const idB = `identity-${tag}-b`;
  await db.rpc(root, 'public.ensure_account', [idA, `${tag}-a`, 'Owner A', null, false, false]);
  await db.rpc(root, 'public.ensure_account', [idB, `${tag}-b`, 'User B', null, false, false]);
  const spaceA = await db.rpc<{ space: { id: string }; memberId: string }>(
    { identityId: idA, nodeAdmin: false }, 'public.create_space', ['Space A', `${tag}-first`, 'private'],
  );
  const spaceB = await db.rpc<{ space: { id: string }; memberId: string }>(
    { identityId: idB, nodeAdmin: false }, 'public.create_space', ['Space B', `${tag}-second`, 'private'],
  );
  return {
    worker: root,
    a: { identityId: idA, nodeAdmin: false },
    b: { identityId: idB, nodeAdmin: false },
    spaceA: spaceA.space.id,
    spaceB: spaceB.space.id,
    memberA: spaceA.memberId,
    memberB: spaceB.memberId,
  };
}

export async function createDoc(
  db: Db, claims: DbClaims, spaceId: string, title: string, body: string, format: 'markdown' | 'excalidraw' = 'markdown',
): Promise<string> {
  const result = await db.rpc<CommandResult>(claims, 'public.create_document', [spaceId, title, null, body, format]);
  return result.entity.id;
}

export async function createTask(db: Db, claims: DbClaims, spaceId: string, title: string, description = ''): Promise<string> {
  const result = await db.rpc<CommandResult>(claims, 'public.create_task', [spaceId, title, null, description]);
  return result.entity.id;
}

export async function createMemory(db: Db, claims: DbClaims, spaceId: string, statement: string): Promise<string> {
  const result = await db.rpc<CommandResult>(claims, 'public.create_memory', [
    spaceId, statement, 'read of the working tree', 'the test world only', 'does not establish runtime behaviour',
    null, null, null, null, cmid('mem'),
  ]);
  return result.entity.id;
}

export async function supersede(db: Db, claims: DbClaims, newer: string, older: string): Promise<void> {
  await db.rpc(claims, 'public.write_edge', [newer, older, 'supersedes', JSON.stringify({ reason: 'remeasured' }), null, cmid('edge')]);
}

export async function postMessage(db: Db, claims: DbClaims, anchorId: string, body: string, actor: string): Promise<string> {
  const result = await db.rpc<{ messageIds: string[] }>(claims, 'public.w2_post_message_batch', [
    [anchorId], body, null, [], [], null, actor, cmid('post'),
  ]);
  return result.messageIds[0]!;
}

/**
 * Run the indexer until the queue is empty and the walk over what was written
 * before the index is done. Returns how many entities it wrote.
 */
export async function drain(db: Db, worker: DbClaims): Promise<number> {
  let written = 0;
  for (let round = 0; round < 200; round += 1) {
    const batch = await indexBatch(db, worker, 100);
    written += batch.indexed + batch.removed + batch.unchanged;
    if (batch.failed > 0) throw new Error(`the indexer failed on ${batch.failed} entit${batch.failed === 1 ? 'y' : 'ies'}`);
    if (batch.claimed === 0 && (await backfillStep(db, worker)).done) return written;
  }
  throw new Error('the index queue did not drain');
}
