/**
 * `search.query` end to end against a real database: the write doors fill the
 * queue, the indexer fills the index, the engine answers under the caller's
 * claims. Vectors are not involved here; see search-vectors.pg.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SearchResultSchema, type SearchQuery, type SearchResult } from '@tm8/contract';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import { parseSearchQuery } from '../../src/facade/handlers/w2/search.js';
import { runSearchIndexerTick } from '../../src/scheduler/jobs/search-indexer.js';
import { createSearchCapabilities, SearchEngine, type Reranker } from '../../src/search/query.js';
import {
  buildSearchWorld, createDoc, createMemory, createTask, drain, postMessage, supersede, type SearchWorld,
} from '../search/world.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let db: Db;
let world: SearchWorld;
let engine: SearchEngine;
const ids: Record<string, string> = {};

const para = (seed: string, words: number): string => Array.from({ length: words }, (_, i) => `${seed}${i}`).join(' ');

async function search(q: string, extra: Partial<SearchQuery> = {}, claims: DbClaims = world.a): Promise<SearchResult> {
  const result = await engine.search(claims, { spaceId: world.spaceA, q, ...extra });
  // Every response is a valid contract DTO.
  expect(SearchResultSchema.safeParse(result).success, JSON.stringify(SearchResultSchema.safeParse(result))).toBe(true);
  return result;
}

const idsOf = (result: SearchResult): string[] => result.items.map((item) => item.id);
const codesOf = (result: SearchResult): string[] => (result.warnings ?? []).map((warning) => warning.code);

beforeAll(async () => {
  database = await createW1ScratchDatabase('search_engine');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  world = await buildSearchWorld(db, 'srch');
  engine = new SearchEngine({ db });

  const { a, spaceA } = world;
  ids['design'] = await createDoc(db, a, spaceA, 'Matchmaking design', [
    '# Rating bands', 'Players are matched within a rating band that widens every ten seconds of waiting.',
    '# Lobbies', 'A lobby holds eight players. See parseRatingBand in match/bands.ts for the widening rule.',
  ].join('\n\n'));
  ids['runbook'] = await createDoc(db, a, spaceA, 'Ingest runbook', [
    'When the ingest queue stalls, run restart_ingest_worker and watch the lag graph.',
    'The fix shipped in commit 3f9a2b7c1d and is tracked as #1618. Support filed it as SUP-2291.',
  ].join('\n\n'));
  ids['login'] = await createTask(db, a, spaceA, 'Fix flaky login test', 'The login test fails when the session cookie expires mid-run.');
  ids['billing'] = await createTask(db, a, spaceA, 'Billing export', 'Export invoices to CSV every month for the finance team.');
  ids['dupA'] = await createTask(db, a, spaceA, 'Weekly sync notes', 'Notes about the kangaroo project from week one.');
  ids['dupB'] = await createTask(db, a, spaceA, 'Weekly sync notes', 'Notes about the kangaroo project from week two, with more kangaroo detail.');
  ids['memOld'] = await createMemory(db, a, spaceA, 'The deploy pipeline takes forty minutes on the staging cluster.');
  ids['memNew'] = await createMemory(db, a, spaceA, 'The deploy pipeline takes twelve minutes on the staging cluster after caching.');
  await supersede(db, a, ids['memNew']!, ids['memOld']!);
  for (let i = 0; i < 4; i += 1) {
    ids[`msg${i}`] = await postMessage(db, a, ids['billing']!, `Reminder ${i}: the quarterly zebra audit needs the billing export.`, world.memberA);
  }
  ids['long'] = await createDoc(db, a, spaceA, 'Platform handbook', [
    '# Intro', para('intro', 250), '# Caching', `${para('cache', 120)} The warm cache halves cold start latency for the gateway. ${para('more', 120)}`,
    '# Appendix', para('appendix', 250),
  ].join('\n\n'));
  for (let i = 0; i < 14; i += 1) {
    ids[`filler${i}`] = await createDoc(db, a, spaceA, `Gateway note ${i}`, `Gateway latency observation number ${i}. ${para(`g${i}x`, 40)}`);
  }
  ids['other'] = await createDoc(db, world.b, world.spaceB, 'Matchmaking secrets', 'Rating band internals of the other space.');
  await drain(db, world.worker);
}, 300_000);

afterAll(async () => {
  await db?.end();
  await database?.destroy();
}, 180_000);

describe('search.query', () => {
  it('finds a document by a word in its body, with a snippet and where it matched', async () => {
    const result = await search('widens waiting');
    expect(result.schemaVersion).toBe('tm8.search.v1');
    expect(result.mode).toBe('lexical');
    expect(result.reranked).toBe(false);
    const hit = result.items[0]!;
    expect(hit.id).toBe(ids['design']);
    expect(hit.kind).toBe('doc');
    expect(hit.title).toBe('Matchmaking design');
    expect(hit.at).toBe('Rating bands');
    expect(hit.snippet).toContain('widens every ten seconds');
    expect(hit.matched).toContain('body');
    expect(hit.score).toBe(1);
    expect(result.index.pending).toBe(0);
    expect(result.budget.used).toBe(Buffer.byteLength(JSON.stringify(result)));
    expect(result.warnings).toBeUndefined();
  });

  it('never returns another space, and refuses a non-member', async () => {
    const result = await search('matchmaking rating band');
    expect(idsOf(result)).toContain(ids['design']);
    expect(idsOf(result)).not.toContain(ids['other']);
    await expect(engine.search(world.b, { spaceId: world.spaceA, q: 'matchmaking' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(engine.search({ nodeAdmin: false }, { spaceId: world.spaceA, q: 'matchmaking' })).rejects.toBeTruthy();
  });

  it('answers a full entity id with that entity, and finds one by its tail', async () => {
    const full = await search(ids['login']!);
    expect(idsOf(full)).toEqual([ids['login']]);
    expect(full.items[0]!.matched).toEqual(['id']);

    // The id inside a longer question, and the tail that tells ids apart.
    const inside = await search(`what is the status of ${ids['login']!}`);
    expect(inside.items[0]!.id).toBe(ids['login']);
    const tail = await search(ids['login']!.slice(-12));
    expect(idsOf(tail)).toEqual([ids['login']]);
    expect(tail.items[0]!.matched).toContain('id');

    // Another space's id is not an oracle: it falls through to an ordinary, empty search.
    expect((await search(ids['other']!)).items).toEqual([]);
  });

  it('matches exact handles: a symbol, a commit prefix, an issue number, a path', async () => {
    expect((await search('restart_ingest_worker')).items[0]!.id).toBe(ids['runbook']);
    expect((await search('3f9a2b7')).items[0]!.id).toBe(ids['runbook']);
    expect((await search('#1618')).items[0]!.id).toBe(ids['runbook']);
    // A tracker key: whole, in lower case, and by its number alone.
    for (const q of ['SUP-2291', 'sup-2291', '2291']) expect(idsOf(await search(q)), q).toEqual([ids['runbook']]);
    expect((await search('match/bands.ts')).items[0]!.id).toBe(ids['design']);
    expect((await search('parseRatingBand')).items[0]!.id).toBe(ids['design']);
    expect((await search('restart_ingest_worker')).items[0]!.matched).toContain('id');
  });

  it('puts an exact title first and finds a partial or misspelled title', async () => {
    expect((await search('Fix flaky login test')).items[0]!.id).toBe(ids['login']);
    expect((await search('flaky login')).items[0]!.id).toBe(ids['login']);
    expect((await search('ingest runbok')).items[0]!.id).toBe(ids['runbook']);
    expect((await search('login test flaky')).items[0]!.id).toBe(ids['login']);
  });

  it('corrects a misspelled word and says what it searched', async () => {
    const result = await search('matchmakng lobby');
    expect(result.items[0]!.id).toBe(ids['design']);
    expect(result.warnings?.map((w) => w.code)).toContain('corrected_terms');
    expect(result.warnings?.find((w) => w.code === 'corrected_terms')?.message).toContain('"matchmaking" for "matchmakng"');
  });

  it('relaxes to some of the words when nothing holds them all, and says so', async () => {
    const result = await search('ingest queue stalls zebra audit');
    expect(idsOf(result)).toContain(ids['runbook']);
    expect(result.warnings?.map((w) => w.code)).toContain('relaxed_to_any');

    // A word that is nowhere is reported, and the rest still answers.
    const unknown = await search('ingest runbook qqqzzzxxx');
    expect(unknown.items[0]!.id).toBe(ids['runbook']);
    expect(unknown.warnings?.map((w) => w.code)).toEqual(expect.arrayContaining(['unmatched_terms']));
  });

  it('ranks a hit that holds every word above one that holds some', async () => {
    const result = await search('gateway latency cache', { limit: 20 });
    expect(result.items[0]!.id).toBe(ids['long']);
    expect(result.items[0]!.at).toBe('Caching');
    expect(result.items[0]!.snippet).toContain('warm cache halves cold start latency');
  });

  it('honours excluded words and phrases', async () => {
    expect(idsOf(await search('rating -matchmaking'))).not.toContain(ids['design']);
    expect(idsOf(await search('"rating band"'))).toContain(ids['design']);
    expect(idsOf(await search('"band rating"'))).not.toContain(ids['design']);
    expect((await search('-matchmaking')).items).toEqual([]);
  });

  it('filters by kind, and searches messages with their anchor', async () => {
    const tasks = await search('login', { kinds: ['task'] });
    expect(idsOf(tasks)).toEqual([ids['login']]);
    expect(tasks.items[0]!.status).toBe('to_do');
    expect((await search('login', { kinds: ['doc'] })).items).toEqual([]);

    const messages = await search('zebra audit', { kinds: ['message'] });
    expect(messages.items).toHaveLength(1);
    const hit = messages.items[0]!;
    expect(hit.kind).toBe('message');
    expect(hit.anchorId).toBe(ids['billing']);
    expect(hit.at).toBe('Billing export');
    // Four messages on one task fold into one hit.
    expect(hit.duplicates).toBe(3);
    expect(hit.snippet).toContain('zebra audit');

    const within = await search('zebra', { within: ids['billing']! });
    expect(within.items.every((item) => item.anchorId === ids['billing'] || item.id === ids['billing'])).toBe(true);
    // Inside one entity its messages are listed one by one, not folded.
    const inside = within.items.filter((item) => item.kind === 'message');
    expect(inside).toHaveLength(4);
    expect(inside.every((item) => item.duplicates === undefined || item.duplicates === 0)).toBe(true);
  });

  it('folds entities with one title into one hit unless asked not to', async () => {
    const folded = await search('kangaroo');
    expect(folded.items).toHaveLength(1);
    expect(folded.items[0]!.duplicates).toBe(1);
    expect(folded.items[0]!.id).toBe(ids['dupB']);
    const all = await search('kangaroo', { include: ['duplicates'] });
    expect(idsOf(all).sort()).toEqual([ids['dupA'], ids['dupB']].sort());
  });

  it('hides a superseded memory unless asked for it', async () => {
    const current = await search('deploy pipeline staging', { kinds: ['memory'] });
    expect(idsOf(current)).toEqual([ids['memNew']]);
    const all = await search('deploy pipeline staging', { kinds: ['memory'], include: ['superseded'] });
    expect(idsOf(all).sort()).toEqual([ids['memNew'], ids['memOld']].sort());
  });

  it('pages with a cursor that only continues its own search', async () => {
    const first = await search('gateway latency observation', { limit: 5 });
    expect(first.items).toHaveLength(5);
    expect(first.nextCursor).not.toBeNull();
    const second = await search('gateway latency observation', { limit: 5, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(5);
    expect(idsOf(second).some((id) => idsOf(first).includes(id))).toBe(false);
    expect(second.items[0]!.score).toBeLessThanOrEqual(first.items[4]!.score);

    await expect(search('another query', { cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'invalid_cursor' });
    await expect(search('gateway latency observation', { cursor: 'not-a-cursor' })).rejects.toMatchObject({ code: 'invalid_cursor' });
    await expect(search('gateway latency observation', { kinds: ['doc'], cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'invalid_cursor' });
  });

  it('stops at the byte budget, counts what it cut, and continues from there', async () => {
    const tight = await search('gateway latency observation', { limit: 20, totalBytes: 1024 });
    expect(tight.budget.requested).toBe(1024);
    expect(tight.budget.used).toBeLessThanOrEqual(1024);
    expect(tight.budget.used).toBe(Buffer.byteLength(JSON.stringify(tight)));
    expect(tight.items.length).toBeGreaterThan(0);
    expect(tight.omitted).toBeGreaterThan(0);
    expect(tight.nextCursor).not.toBeNull();
    const next = await search('gateway latency observation', { limit: 20, totalBytes: 1024, cursor: tight.nextCursor! });
    expect(idsOf(next).some((id) => idsOf(tight).includes(id))).toBe(false);

    const bare = await search('gateway latency observation', { limit: 20, totalBytes: 1024, snippetChars: 0 });
    expect(bare.items.every((item) => item.snippet === undefined)).toBe(true);
    expect(bare.items.length).toBeGreaterThan(tight.items.length);

    // A long snippet that would not fit alone is shortened, not refused.
    const one = await search('warm cache halves cold start', { limit: 1, totalBytes: 1024, snippetChars: 600 });
    expect(one.items).toHaveLength(1);
    expect(one.budget.used).toBeLessThanOrEqual(1024);
  });

  it('reports index health, so "nothing" can be told from "not indexed yet"', async () => {
    const id = await createDoc(db, world.a, world.spaceA, 'Freshly written wombat page', 'Nothing has indexed this wombat yet.');
    const before = await search('wombat');
    expect(before.items).toEqual([]);
    expect(before.index.pending).toBeGreaterThan(0);
    await drain(db, world.worker);
    const after = await search('wombat');
    expect(after.items[0]!.id).toBe(id);
    expect(after.index.pending).toBe(0);
    expect(after.index.vectorCoverage).toBe(0);
  });

  it('says so until older content has been read, and does not claim that a word is nowhere', async () => {
    // A node that has just got search: this document was written before, and the walk has not reached it.
    const id = await createDoc(db, world.a, world.spaceA, 'Hosting', 'Pay the quokka invoice before Friday.');
    await database.query('delete from internal.search_queue where entity_id = $1', [id]);
    await database.query(`delete from internal.search_state where key in ('backfill.done', 'backfill.cursor')`);
    const before = await search('quokka');
    expect(before.items).toEqual([]);
    expect(before.index.pending).toBe(0);
    expect(before.warnings?.map((warning) => warning.code)).toEqual(['index_incomplete', 'unmatched_terms']);
    expect(before.warnings?.[1]?.message).toBe('not in what is indexed so far: "quokka"');

    await drain(db, world.worker);
    const after = await search('quokka');
    expect(idsOf(after)).toEqual([id]);
    expect(after.warnings).toBeUndefined();
    expect((await search('quagga')).warnings?.[0]?.message).toBe('nothing in this space holds "quagga"');
  });

  it('stops a statement that takes too long, and says what to do', async () => {
    const [keyword] = await database.query<{ def: string }>(
      `select pg_get_functiondef(oid) as def from pg_proc where proname = 'search_keyword'`,
    );
    await database.query(keyword!.def.replace(/AS \$function\$[\s\S]*\$function\$/, 'AS $function$ begin perform pg_sleep(30); end $function$')
      .replace(/LANGUAGE sql/i, 'LANGUAGE plpgsql'));
    const started = Date.now();
    try {
      await expect(search('matchmaking')).rejects.toMatchObject({
        code: 'upstream_unavailable', retryable: true, message: expect.stringContaining('use a rarer word'),
      });
    } finally {
      await database.query(keyword!.def);
    }
    expect(Date.now() - started).toBeLessThan(8_000);
    expect((await search('matchmaking')).items.length).toBeGreaterThan(0);
  });

  it('keeps what it has found when the look-up of one more word is stopped, and never calls that nothing', async () => {
    // Many searches at once made each of them slow. The word that ran into the limit ended the search, and the hits with it.
    const slowAt = (word: string): SearchEngine => new SearchEngine({
      db: {
        ...db,
        tx: <T>(claims: DbClaims, work: (q: Querier) => Promise<T>): Promise<T> => db.tx(claims, (q) => work({
          rpc: q.rpc,
          query: <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> => q.query<R>(
            sql.includes('public.search_keyword(') && params[1] === word ? sql.replace('from public', ', pg_sleep(30) from public') : sql, params,
          ),
        })),
      } as Db,
      capabilities: createSearchCapabilities({ budgetMs: 60_000 }),
    });
    const query = { spaceId: world.spaceA, q: 'kangaroo gateway zebra' };
    const whole = await engine.search(world.a, query);
    expect(idsOf(whole)).toContain(ids['dupB']);
    expect(codesOf(whole)).not.toContain('search_cut_short');

    const result = await slowAt('gateway').search(world.a, query);
    expect(idsOf(result)).toContain(ids['dupB']);
    expect(codesOf(result)).toContain('search_cut_short');

    // The first word already took too long: nothing was found, because nobody looked.
    await expect(slowAt('kangaroo').search(world.a, query)).rejects.toMatchObject({ code: 'upstream_unavailable', retryable: true });
  });

  it('does not say that a word is nowhere while anything is missing from the index', async () => {
    const said = async (word: string, on = engine): Promise<string[]> => (
      (await on.search(world.a, { spaceId: world.spaceA, q: word })).warnings ?? []).map((warning) => `${warning.code}: ${warning.message}`);
    expect(await said('tardigrade')).toEqual(['unmatched_terms: nothing in this space holds "tardigrade"']);

    // Written a moment ago, and written while the indexer is switched off.
    const id = await createDoc(db, world.a, world.spaceA, 'New', 'The tardigrade report.');
    expect(await said('tardigrade')).toEqual(['unmatched_terms: not in what is indexed so far: "tardigrade"']);
    const off = new SearchEngine({ db, capabilities: createSearchCapabilities({ indexing: false }) });
    expect((await said('tardigrade', off))[0]).toMatch(/^index_incomplete: this node does not index at the moment/);

    // Set aside after five attempts: it is not waiting, and it is not in the index.
    await database.query('update internal.search_queue set attempts = 5 where entity_id = $1', [id]);
    expect(await said('tardigrade')).toEqual(['unmatched_terms: not in what is indexed so far: "tardigrade"']);
    expect((await search('tardigrade')).index.pending).toBe(1);

    await database.query('update internal.search_queue set attempts = 0 where entity_id = $1', [id]);
    await drain(db, world.worker);
    expect(idsOf(await search('tardigrade'))).toEqual([id]);
    expect(await said('quagga', off)).toEqual(['unmatched_terms: nothing in this space holds "quagga"']);
  });

  it('looks up the rarest word first, and the common ones only while there is time', async () => {
    const late = new SearchEngine({ db, capabilities: createSearchCapabilities({ budgetMs: 0 }) });
    const query = { spaceId: world.spaceA, q: 'kangaroo gateway latency observation nosuchphrase' };
    const result = await late.search(world.a, query);
    expect(idsOf(result)).toContain(ids['dupB']);
    expect(codesOf(result)).toContain('search_cut_short');
  });

  it('reorders the head with a reranker when the node has one, and can be told not to', async () => {
    // Prefers the passage with the most digits: an order no keyword ranking would produce.
    const reranker: Reranker = {
      score: async (_query, passages) => passages.map((passage) => (passage.includes('observation number 7.') ? 10 : 0)),
    };
    const ranked = new SearchEngine({ db, capabilities: createSearchCapabilities({ reranker }) });
    const result = await ranked.search(world.a, { spaceId: world.spaceA, q: 'gateway latency observation', limit: 5 });
    expect(result.reranked).toBe(true);
    expect(result.items[0]!.id).toBe(ids['filler7']);
    expect(result.items[0]!.score).toBe(1);
    const scores = result.items.map((item) => item.score);
    expect([...scores].sort((x, y) => y - x)).toEqual(scores);

    const plain = await ranked.search(world.a, { spaceId: world.spaceA, q: 'gateway latency observation', limit: 5, rerank: false });
    expect(plain.reranked).toBe(false);
    // An exact-handle question is never reranked.
    expect((await ranked.search(world.a, { spaceId: world.spaceA, q: '#1618' })).reranked).toBe(false);
    // A reranker that fails or gives up leaves the keyword order in place.
    const broken = new SearchEngine({ db, capabilities: createSearchCapabilities({ reranker: { score: async () => { throw new Error('down'); } } }) });
    expect((await broken.search(world.a, { spaceId: world.spaceA, q: 'gateway latency observation' })).reranked).toBe(false);
  });

  it('refuses malformed input before it reaches the database', async () => {
    await expect(engine.search(world.a, { spaceId: 'nope', q: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(search('x', { within: 'nope' })).rejects.toMatchObject({ code: 'invalid_input' });
    for (const q of ["'; drop table public.search_docs; --", 'a & b | !c', '((', ':*', '\\', '%_%']) {
      await search(q);
    }
  });
});

describe('the indexer job', () => {
  const terms = async (word: string): Promise<number> => {
    const rows = await database.query<{ n: string }>(
      'select count(*)::text as n from public.search_terms where space_id = $1 and term = $2', [world.spaceA, word],
    );
    return Number(rows[0]!.n);
  };

  it('takes the words of deleted content out of the vocabulary, once per gap for a Space', async () => {
    const options = { db, claims: async () => world.worker, recounted: new Map<string, number>(), recountGapMs: 60_000 };
    const signal = new AbortController().signal;
    const first = await createDoc(db, world.a, world.spaceA, 'Pangolin ledger', 'The pangolin ledger is kept by hand.');
    const second = await createDoc(db, world.a, world.spaceA, 'Narwhal ledger', 'The narwhal ledger is kept by machine.');
    await runSearchIndexerTick(options, signal);
    expect(await terms('pangolin')).toBe(1);
    expect(await terms('narwhal')).toBe(1);

    await db.rpc(world.a, 'public.delete_entity', [first, world.memberA, `del-${first}`]);
    const tick = await runSearchIndexerTick(options, signal);
    expect(tick).toMatchObject({ detail: { recounted: 1 } });
    expect(await terms('pangolin')).toBe(0);
    expect(options.recounted.has(world.spaceA)).toBe(true);

    // A second delete inside the gap waits: a recount reads the whole Space.
    await db.rpc(world.a, 'public.delete_entity', [second, world.memberA, `del-${second}`]);
    await runSearchIndexerTick(options, signal);
    expect(await terms('narwhal')).toBe(1);

    // Once the gap has passed the next quiet tick picks it up.
    options.recounted.set(world.spaceA, Date.now() - 61_000);
    const later = await runSearchIndexerTick(options, signal);
    expect(later).toMatchObject({ detail: { recounted: 1 } });
    expect(await terms('narwhal')).toBe(0);
    expect((await search('narwhal')).items).toEqual([]);
  });

  it('indexes a drawing whatever its flags hold', async () => {
    const tick = () => runSearchIndexerTick({ db, claims: async () => world.worker }, new AbortController().signal);
    const scene = (text: string, isDeleted: unknown): string => JSON.stringify({ elements: [{ type: 'text', text, isDeleted }] });

    // Nothing checks what a drawing holds. One flag that is no boolean stopped the index of every Space.
    const odd = await createDoc(db, world.b, world.spaceB, 'Odd drawing', scene('walrus migration', 'maybe'), 'excalidraw');
    const erased = await createDoc(db, world.b, world.spaceB, 'Tidy drawing', scene('beluga leftovers', true), 'excalidraw');
    await tick();
    expect(idsOf(await search('walrus', { spaceId: world.spaceB }, world.b))).toEqual([odd]);
    expect(idsOf(await search('beluga', { spaceId: world.spaceB }, world.b))).toEqual([]);
  });

  /** What the queue says of an entity that is still in it. */
  const waiting = (id: string) => database.query<{ attempts: number; claimed_at: string | null; last_error: string }>(
    'select attempts, claimed_at, last_error from internal.search_queue where entity_id = $1', [id],
  );

  it.each([
    ['cannot be read', `perform 'maybe'::boolean`, /invalid input syntax for type boolean/],
    // A limit on the whole claim would have taken back the attempt of all its entities, again and again.
    ['takes too long to read', 'perform pg_sleep(20)', /too busy/],
  ])('an entity that %s waits alone, and is set aside after five attempts', async (name, trouble, said) => {
    const tick = () => runSearchIndexerTick(
      { db, claims: async () => world.worker, readLimitMs: 400 }, new AbortController().signal,
    );
    const drawing = await createDoc(db, world.b, world.spaceB, 'Drawing', '{"elements":[{"type":"text","text":"harbour"}]}', 'excalidraw');
    await tick();
    const [reader] = await database.query<{ def: string }>(
      `select pg_get_functiondef('internal.search_scene_text(jsonb)'::regprocedure) as def`,
    );
    await database.query(`create or replace function internal.search_scene_text(p_elements jsonb) returns text
      language plpgsql immutable as $$ begin ${trouble}; return null; end $$`);
    try {
      await database.query('update public.entities set version = version + 1 where id = $1', [drawing]);
      const word = name.startsWith('cannot') ? 'okapi' : 'numbat';
      const page = await createDoc(db, world.a, world.spaceA, 'Written after it', `A page about the ${word} survey.`);
      await tick();
      expect(idsOf(await search(word))).toEqual([page]);
      for (let i = 0; i < 6; i += 1) await tick();
      expect(await waiting(drawing)).toEqual([{ attempts: 5, claimed_at: null, last_error: expect.stringMatching(said) }]);
    } finally {
      await database.query(reader!.def);
    }
    // Saved again, it gets another chance.
    await database.query('update public.entities set version = version + 1 where id = $1', [drawing]);
    await tick();
    expect(await waiting(drawing)).toEqual([]);
  });

  it('takes the name of what a message is about without reading the thing itself', async () => {
    // A drawing holds its pictures: 50 comments on one of 7 MB meant reading it 50 times.
    const comments = [
      await postMessage(db, world.a, ids['design']!, 'The narrowboat clause is still open.', world.memberA),
      await postMessage(db, world.a, ids['billing']!, 'The narrowboat invoice is attached.', world.memberA),
    ];
    const [content] = await database.query<{ def: string }>(
      `select pg_get_functiondef('internal.entity_content(uuid)'::regprocedure) as def`,
    );
    await database.query(`create or replace function internal.entity_content(target uuid) returns jsonb
      language plpgsql stable as $$ begin raise exception 'the whole entity was read'; end $$`);
    try {
      await runSearchIndexerTick({ db, claims: async () => world.worker }, new AbortController().signal);
    } finally {
      await database.query(content!.def);
    }
    const found = await search('narrowboat', { include: ['duplicates'] });
    expect(idsOf(found).sort()).toEqual([...comments].sort());
    expect(found.items.map((item) => item.at).sort()).toEqual(['Billing export', 'Matchmaking design']);
  });

  it('does not deadlock with a write that holds the entity and then queues it again', async () => {
    // What a writer does: lock the entity's row, change it, and (from the
    // trigger) touch its queue row. The indexer must not sit on the queue row
    // while it waits for the entity, or Postgres ends one of the two.
    await drain(db, world.worker);
    const target = await createDoc(db, world.a, world.spaceA, 'Okapi ledger', 'The okapi ledger is kept in pencil.');
    const claimed = (await db.rpc(world.worker, 'public.search_claim', [200])) as Array<{ entityId: string; seq: number }>;
    const item = claimed.find((row) => row.entityId === target);
    expect(item, 'the new document was not claimed').toBeDefined();

    let settled = false;
    let applying: Promise<unknown> | undefined;
    await database.transaction(async (writer) => {
      await writer.query('select 1 from public.entities where id = $1 for update', [target]);
      applying = db.rpc(world.worker, 'public.search_apply', [target, item!.seq, null]).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 400));
      // The indexer is waiting for the entity, and holds nothing the writer needs.
      expect(settled).toBe(false);
      await writer.query(`set local lock_timeout = '3s'`);
      await writer.query('select internal.search_enqueue($1, $2)', [target, world.spaceA]);
    });

    // The writer committed first, so the indexer's claim is out of date.
    expect(await applying).toMatchObject({ stale: true });
    const queued = await database.query<{ n: string }>(
      'select count(*)::text as n from internal.search_queue where entity_id = $1 and claimed_at is null', [target],
    );
    expect(Number(queued[0]!.n)).toBe(1);
    await drain(db, world.worker);
    expect(idsOf(await search('okapi pencil'))).toContain(target);
  });

  it('answers "stale" at once when a write is queueing the entity again, without waiting for it', async () => {
    await drain(db, world.worker);
    const target = await createDoc(db, world.a, world.spaceA, 'Quokka ledger', 'The quokka ledger is kept in chalk.');
    const claimed = (await db.rpc(world.worker, 'public.search_claim', [200])) as Array<{ entityId: string; seq: number }>;
    const item = claimed.find((row) => row.entityId === target)!;

    await database.transaction(async (writer) => {
      // The writer's trigger has touched the queue row and has not committed.
      await writer.query('select internal.search_enqueue($1, $2)', [target, world.spaceA]);
      const started = Date.now();
      const answer = await db.rpc(world.worker, 'public.search_apply', [target, item.seq, null]);
      expect(answer).toMatchObject({ stale: true });
      expect(Date.now() - started).toBeLessThan(2_000);
    });
    await drain(db, world.worker);
    expect(idsOf(await search('quokka chalk'))).toContain(target);
  });
});

describe('parseSearchQuery', () => {
  const parse = (text: string): SearchQuery => parseSearchQuery(new URLSearchParams(text));
  const space = '01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071';

  it('reads comma-separated lists, integers and booleans', () => {
    expect(parse(`spaceId=${space}&q=rating+band&kinds=task,doc&status=to_do,done&include=superseded&limit=5&snippetChars=0&totalBytes=2048&rerank=false&mode=lexical`)).toEqual({
      spaceId: space, q: 'rating band', kinds: ['task', 'doc'], status: ['to_do', 'done'], include: ['superseded'],
      limit: 5, snippetChars: 0, totalBytes: 2048, rerank: false, mode: 'lexical',
    });
  });

  it('refuses repeated keys, unknown keys and out-of-range values', () => {
    for (const bad of [
      `spaceId=${space}&q=a&kinds=task&kinds=doc`, `spaceId=${space}&q=a&nope=1`, `spaceId=${space}`, `q=a`,
      `spaceId=${space}&q=`, `spaceId=${space}&q=+++`, `spaceId=${space}&q=a&limit=0`, `spaceId=${space}&q=a&limit=51`,
      `spaceId=${space}&q=a&limit=abc`, `spaceId=${space}&q=a&totalBytes=100`, `spaceId=${space}&q=a&status=open`,
      `spaceId=${space}&q=a&rerank=maybe`, `spaceId=${space}&q=a&updatedAfter=yesterday`, `spaceId=${space}&q=${'x'.repeat(513)}`,
      `spaceId=${space}&q=a&include=superseded,superseded`,
    ]) {
      expect(() => parse(bad), bad).toThrowError(expect.objectContaining({ code: 'invalid_input' }));
    }
  });
});
