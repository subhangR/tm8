/**
 * Local vectors end to end against a real database and a stand-in model
 * program: the database turns vectors on for the program's model, the
 * indexer's spare time embeds passages, and `search.query` finds a reworded
 * question by meaning. The stand-in's vectors are a hashed bag of words with a
 * synonym table (see fake-embed-host.mjs); this file tests the plumbing, not
 * the quality of a real model.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SearchResultSchema, type SearchQuery, type SearchResult } from '@tm8/contract';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { ModelHost, type HostInfo } from '../../src/search/model-host.js';
import { createSearchCapabilities, SearchEngine, type SearchCapabilities } from '../../src/search/query.js';
import { VectorRuntime, type EmbedHost } from '../../src/search/vectors.js';
import { buildSearchWorld, createDoc, createTask, drain, postMessage, type SearchWorld } from '../search/world.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const FAKE = fileURLToPath(new URL('../search/fake-embed-host.mjs', import.meta.url));

let database: W1ScratchDatabase;
let db: Db;
let world: SearchWorld;
let hasVector = false;
let capabilities: SearchCapabilities;
let engine: SearchEngine;
let host: ModelHost;
let runtime: VectorRuntime;
const ids: Record<string, string> = {};
const never = new AbortController().signal;

async function search(q: string, extra: Partial<SearchQuery> = {}, claims: DbClaims = world.a): Promise<SearchResult> {
  const result = await engine.search(claims, { spaceId: world.spaceA, q, ...extra });
  expect(SearchResultSchema.safeParse(result).success, JSON.stringify(SearchResultSchema.safeParse(result))).toBe(true);
  return result;
}

const idsOf = (result: SearchResult): string[] => result.items.map((item) => item.id);

async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function startHost(env: Record<string, string> = {}, onReady?: (info: HostInfo) => void): ModelHost {
  return new ModelHost({
    command: process.execPath, args: [FAKE], env: { ...process.env, ...env }, backoffMs: 20, ...(onReady ? { onReady } : {}),
  });
}

function newRuntime(embedHost: EmbedHost, caps: SearchCapabilities, rerank = true): VectorRuntime {
  return new VectorRuntime({ db, claims: async () => world.worker, host: embedHost, capabilities: caps, rerank, idleCheckMs: 0 });
}

/** Run the embedding stage the way the indexer job does, until nothing is left. */
async function embedAll(target: VectorRuntime = runtime): Promise<number> {
  let total = 0;
  for (let round = 0; round < 50; round += 1) {
    const stored = await target.embedStage(world.worker, never, 4_000);
    total += stored;
    if (stored === 0) return total;
  }
  throw new Error('the embedding stage did not finish');
}

async function indexState(): Promise<{ embeddable: number; embedded: number; model: { id: number; name: string; dims: number } | null; vectors: unknown }> {
  return db.rpc(world.a, 'public.search_index_state', [world.spaceA]);
}

beforeAll(async () => {
  database = await createW1ScratchDatabase('search_vectors');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  hasVector = (await db.query<{ n: string }>({ nodeAdmin: false }, "select count(*)::text as n from pg_available_extensions where name = 'vector'"))[0]?.n === '1';
  world = await buildSearchWorld(db, 'vec');
  capabilities = createSearchCapabilities({ budgetMs: 5_000 });
  engine = new SearchEngine({ db, capabilities });

  const { a, spaceA } = world;
  ids['fleet'] = await createDoc(db, a, spaceA, 'Fleet budget', 'Automobile costs are reviewed by finance every quarter.');
  ids['gateway'] = await createDoc(db, a, spaceA, 'Edge notes', 'The edge proxy turns sluggish during the nightly batch window.');
  ids['postmortem'] = await createTask(db, a, spaceA, 'Write the postmortem', 'Authentication had forty minutes of downtime on Tuesday.');
  ids['billing'] = await createTask(db, a, spaceA, 'Monthly export', 'Send invoices to the finance team as CSV.');
  ids['reply'] = await postMessage(db, a, ids['billing']!, 'The payments export also needs the tax column.', world.memberA);
  for (let i = 0; i < 12; i += 1) {
    ids[`filler${i}`] = await createDoc(db, a, spaceA, `Roadmap item ${i}`, `Milestone ${i} covers onboarding, theming and keyboard shortcuts number ${i}.`);
  }
  ids['other'] = await createDoc(db, world.b, world.spaceB, 'Other fleet', 'Automobile costs of the other space.');
  await drain(db, world.worker);
}, 300_000);

afterAll(async () => {
  host?.stop();
  await db?.end();
  await database?.destroy();
}, 180_000);

describe('search with local vectors', () => {
  it('answers with keywords alone until a model host is ready', async () => {
    const result = await search('car price');
    expect(result.mode).toBe('lexical');
    expect(idsOf(result)).not.toContain(ids['fleet']);
    expect(await newRuntime({ ready: () => false, info: () => null, warm() {}, embed: async () => null, rerank: async () => null }, createSearchCapabilities())
      .embedStage(world.worker, never, 1000)).toBe(0);
  });

  it('turns vectors on when the host and the database agree on a model', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    let state: Awaited<ReturnType<VectorRuntime['setup']>> = null;
    let settled = false;
    host = startHost({}, (info) => {
      void runtime.setup(info).then((value) => { state = value; settled = true; });
    });
    runtime = newRuntime(host, capabilities);
    host.warm();
    await until(() => settled);
    expect(state).toMatchObject({ available: true, dims: 64, index: true });
    expect(runtime.vectors()).toMatchObject({ dims: 64 });
    expect(capabilities.embedder).toBe(runtime.embedder);
    expect(capabilities.reranker).toBe(runtime.reranker);
    const index = await indexState();
    expect(index.model).toMatchObject({ name: 'fake-bag-of-words', dims: 64 });
    expect(index.embedded).toBe(0);
    expect(index.embeddable).toBeGreaterThan(15);
  });

  it('embeds every passage in the indexer\'s spare time', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const stored = await embedAll();
    const index = await indexState();
    // The stage embeds every space's passages; the state door counts this space's.
    expect(stored).toBeGreaterThanOrEqual(index.embeddable);
    expect(index.embedded).toBe(index.embeddable);
    expect(await runtime.embedStage(world.worker, never, 4_000)).toBe(0);
  });

  it('finds a reworded question by meaning, inside the caller\'s space only', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const result = await search('car price', { rerank: false });
    expect(result.mode).toBe('hybrid');
    expect(result.items[0]!.id).toBe(ids['fleet']);
    expect(result.items[0]!.matched).toEqual(['semantic']);
    expect(result.items[0]!.snippet).toContain('Automobile costs');
    expect(idsOf(result)).not.toContain(ids['other']);
    // The caller is told the words themselves are nowhere: the hit is by meaning.
    expect(result.warnings?.map((warning) => warning.code)).toEqual(['unmatched_terms']);

    const outage = await search('sign-in outage', { rerank: false });
    expect(outage.items[0]!.id).toBe(ids['postmortem']);

    // Unrelated passages are not dragged in just because vectors always have a nearest neighbour.
    expect(idsOf(result).some((id) => id === ids['filler3'])).toBe(false);
  });

  it('finds a reply by meaning and names what it was written on', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const result = await search('payment tax', { rerank: false, kinds: ['message'] });
    expect(result.items[0]!.id).toBe(ids['reply']);
    expect(result.items[0]!.matched).toContain('semantic');
  });

  it('keeps keyword hits and adds the meaning to them', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const result = await search('sluggish proxy', { rerank: false });
    expect(result.items[0]!.id).toBe(ids['gateway']);
    expect(result.items[0]!.matched).toEqual(expect.arrayContaining(['body', 'semantic']));
  });

  it('skips vectors when asked for keywords, and for an identifier', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const lexical = await search('car price', { mode: 'lexical' });
    expect(lexical.mode).toBe('lexical');
    expect(idsOf(lexical)).not.toContain(ids['fleet']);
    const byId = await search(ids['fleet']!);
    expect(byId.mode).toBe('lexical');
    expect(idsOf(byId)).toEqual([ids['fleet']]);
  });

  it('reranks the shortlist with the host\'s cross-encoder unless told not to', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const ranked = await search('finance costs');
    expect(ranked.items.length).toBeGreaterThan(1);
    expect(ranked.reranked).toBe(true);
    expect(ranked.items[0]!.id).toBe(ids['fleet']);
    expect((await search('finance costs', { rerank: false })).reranked).toBe(false);
  });

  it('embeds a new write on the next tick', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    ids['fresh'] = await createDoc(db, world.a, world.spaceA, 'Queue notes', 'Workers show lag when the broker restarts.');
    await drain(db, world.worker);
    expect(await embedAll()).toBeGreaterThan(0);
    const result = await search('slow workers', { rerank: false });
    expect(idsOf(result)).toContain(ids['fresh']);
  });

  it('asks the host once for a question it has already embedded', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    let asked = 0;
    const counting: EmbedHost = {
      ready: () => host.ready(), info: () => host.info(), warm: () => host.warm(),
      embed: (role, texts, request) => { asked += 1; return host.embed(role, texts, request); },
      rerank: (query, passages, timeoutMs) => host.rerank(query, passages, timeoutMs),
    };
    const caps = createSearchCapabilities();
    const cached = newRuntime(counting, caps);
    await cached.setup(host.info()!);
    const first = await cached.embedder.embedQuery('  car   price ', 2_000);
    const second = await cached.embedder.embedQuery('car price', 2_000);
    expect(asked).toBe(1);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ modelId: runtime.vectors()!.modelId, minSimilarity: 0.2 });
  });

  it('says the model is loading, and answers with keywords, when the host is not up', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    let warmed = 0;
    let up = true;
    const sleepy: EmbedHost = {
      ready: () => up, info: () => host.info(), warm: () => { warmed += 1; },
      embed: async () => null, rerank: async () => null,
    };
    const caps = createSearchCapabilities({ budgetMs: 2_000 });
    const sleeping = newRuntime(sleepy, caps);
    await sleeping.setup(host.info()!);
    expect(caps.embedder).toBe(sleeping.embedder);
    up = false; // the host stopped after being idle

    const result = await new SearchEngine({ db, capabilities: caps }).search(world.a, { spaceId: world.spaceA, q: 'sluggish proxy' });
    expect(result.mode).toBe('lexical');
    expect(result.items[0]!.id).toBe(ids['gateway']);
    expect(result.warnings?.map((warning) => warning.code)).toContain('vectors_warming');
    expect(warmed).toBeGreaterThan(0);
  });

  it('answers on time with keywords when the host is slower than the budget', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const slow = startHost({ FAKE_EMBED_DELAY_MS: '700' });
    try {
      slow.warm();
      await until(() => slow.ready());
      const caps = createSearchCapabilities({ budgetMs: 300 });
      const slowRuntime = newRuntime(slow, caps);
      await slowRuntime.setup(slow.info()!);
      const fast = new SearchEngine({ db, capabilities: caps });
      const started = Date.now();
      const result = await fast.search(world.a, { spaceId: world.spaceA, q: 'sluggish nightly proxy' });
      expect(Date.now() - started).toBeLessThan(650);
      expect(result.mode).toBe('lexical');
      expect(result.reranked).toBe(false);
      expect(result.items[0]!.id).toBe(ids['gateway']);
      // The answer the host was still working on is kept for the next time the question is asked.
      await until(() => slow.state() === 'ready');
      await new Promise((resolve) => setTimeout(resolve, 800));
      const again = await slowRuntime.embedder.embedQuery('sluggish nightly proxy', 50);
      expect(again).toMatchObject({ modelId: runtime.vectors()!.modelId });
    } finally {
      slow.stop();
    }
  });

  it('starts over when the host runs a different model', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    const before = runtime.vectors()!.modelId;
    const next = startHost({ FAKE_EMBED_REVISION: 'r2' });
    try {
      next.warm();
      await until(() => next.ready());
      const caps = createSearchCapabilities({ budgetMs: 5_000 });
      const switched = newRuntime(next, caps);
      const state = await switched.setup(next.info()!);
      expect(state).toMatchObject({ available: true });
      expect(switched.vectors()!.modelId).not.toBe(before);
      expect((await indexState()).embedded).toBe(0);

      // The runtime that still holds the old model notices on its next tick
      // and stops using vectors; it does not switch the model back.
      expect(await runtime.embedStage(world.worker, never, 4_000)).toBe(0);
      expect(runtime.vectors()).toBeNull();
      expect(capabilities.embedder).toBeNull();
      expect(await runtime.embedStage(world.worker, never, 4_000)).toBe(0);
      expect((await indexState()).model).toMatchObject({ id: switched.vectors()!.modelId });

      expect(await embedAll(switched)).toBeGreaterThan(15);
      const result = await new SearchEngine({ db, capabilities: caps }).search(world.a, { spaceId: world.spaceA, q: 'car price', rerank: false });
      expect(result.mode).toBe('hybrid');
      expect(result.items[0]!.id).toBe(ids['fleet']);
    } finally {
      next.stop();
    }
  });

  it('leaves the reranker on and vectors off when the database has no pgvector', async () => {
    const caps = createSearchCapabilities();
    const info: HostInfo = { embed: { name: 'm', revision: 'r', dims: 64 }, rerank: { name: 'x', revision: 'y' } };
    const stub: EmbedHost = { ready: () => true, info: () => info, warm() {}, embed: async () => null, rerank: async () => [0.5] };
    const noVectorDb = {
      rpc: async () => ({ available: false, reason: 'pgvector is not installed on this database server' }),
    } as unknown as Db;
    const noVector = new VectorRuntime({ db: noVectorDb, claims: async () => world.worker, host: stub, capabilities: caps, rerank: true });
    expect(await noVector.setup(info)).toMatchObject({ available: false });
    expect(caps.embedder).toBeNull();
    expect(caps.reranker).toBe(noVector.reranker);
    expect(await noVector.embedStage(world.worker, never, 1_000)).toBe(0);

    // With TM8_SEARCH_RERANK=off the reranker is never offered to the engine.
    const quiet = createSearchCapabilities();
    await new VectorRuntime({ db: noVectorDb, claims: async () => world.worker, host: stub, capabilities: quiet, rerank: false }).setup(info);
    expect(quiet.reranker).toBeNull();
  });
});

describe('reranking', () => {
  /** An engine whose reranker scores a passage by the first rule that matches it. */
  function engineWith(rules: [RegExp, number][], fallback: number): { engine: SearchEngine; seen: string[][] } {
    const seen: string[][] = [];
    const reranker = {
      score: async (_query: string, passages: readonly string[]) => {
        seen.push([...passages]);
        return passages.map((passage) => rules.find(([pattern]) => pattern.test(passage))?.[1] ?? fallback);
      },
    };
    return { engine: new SearchEngine({ db, capabilities: createSearchCapabilities({ reranker, budgetMs: 5_000 }) }), seen };
  }
  const ask = async (target: SearchEngine, q: string, extra: Partial<SearchQuery> = {}): Promise<SearchResult> =>
    target.search(world.a, { spaceId: world.spaceA, q, mode: 'lexical', limit: 20, ...extra });

  it('lifts the hit the reranker judges relevant and leaves the rest in order', async () => {
    const plain = await ask(new SearchEngine({ db }), 'onboarding theming');
    expect(plain.reranked).toBe(false);
    expect(plain.items.length).toBeGreaterThanOrEqual(12);
    const seventh = plain.items[6]!.id;

    const { engine: lifted, seen } = engineWith([[new RegExp(`Milestone ${plain.items[6]!.title.match(/\d+/)![0]} `), 0.97]], 0.02);
    const result = await ask(lifted, 'onboarding theming');
    expect(result.reranked).toBe(true);
    expect(seen).toHaveLength(1);
    expect(result.items[0]!.id).toBe(seventh);
    expect(idsOf(result).slice(1)).toEqual(idsOf(plain).filter((id) => id !== seventh));
    const scores = result.items.map((item) => item.score);
    expect([...scores].sort((x, y) => y - x)).toEqual(scores);
  });

  it('keeps the order it was given when the reranker cannot tell the hits apart', async () => {
    const plain = await ask(new SearchEngine({ db }), 'onboarding theming');
    const { engine: flat } = engineWith([], 0.4);
    const result = await ask(flat, 'onboarding theming');
    expect(result.reranked).toBe(true);
    expect(idsOf(result)).toEqual(idsOf(plain));
  });

  it('never moves a hit whose title is the query, whatever the reranker thinks of its text', async () => {
    const { engine: hostile } = engineWith([[/Roadmap item 3\b/, 0]], 0.99);
    const result = await ask(hostile, 'roadmap item 3');
    expect(result.reranked).toBe(true);
    expect(result.items[0]!.id).toBe(ids['filler3']);
  });

  it('answers without the reranker when it fails or is asked not to', async () => {
    const failing = { score: async () => { throw new Error('reranker down'); } };
    const engineFailing = new SearchEngine({ db, capabilities: createSearchCapabilities({ reranker: failing, budgetMs: 5_000 }) });
    const plain = await ask(new SearchEngine({ db }), 'onboarding theming');
    const result = await ask(engineFailing, 'onboarding theming');
    expect(result.reranked).toBe(false);
    expect(idsOf(result)).toEqual(idsOf(plain));

    const { engine: unused, seen } = engineWith([], 0.5);
    expect((await ask(unused, 'onboarding theming', { rerank: false })).reranked).toBe(false);
    expect(seen).toHaveLength(0);
  });
});
