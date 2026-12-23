/**
 * The real model program (`services/embed`, `tm8-embed serve`) under the
 * server's own client, against a real database: the two halves were written
 * apart, and this file is where they are proven to speak the same protocol.
 *
 * It runs the two tiny ONNX models the program's own tests use (a few
 * kilobytes, committed), so it needs no download. It is skipped where the
 * program's dependencies are not installed (`npm ci` in `services/embed`) or
 * the database server has no pgvector. It says nothing about the quality of a
 * full model.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { ModelHost, type HostInfo } from '../../src/search/model-host.js';
import { createSearchCapabilities, SearchEngine, type SearchCapabilities } from '../../src/search/query.js';
import { embedProgramArgs, findEmbedProgram, VectorRuntime } from '../../src/search/vectors.js';
import { buildSearchWorld, createDoc, drain, type SearchWorld } from '../search/world.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const EMBED = join(REPO, 'services', 'embed');
const installed = existsSync(join(EMBED, 'node_modules', 'onnxruntime-node'));

const FILES = { 'onnx/model.onnx': {}, 'tokenizer.json': {}, 'tokenizer_config.json': {} };
const MANIFEST = {
  defaults: { embed: 'tiny-embed', rerank: 'tiny-rerank' },
  models: {
    'tiny-embed': { kind: 'embed', files: FILES, onnx: 'onnx/model.onnx', dims: 8, pooling: 'mean', maxTokens: 64, minSimilarity: 0.3 },
    'tiny-rerank': { kind: 'rerank', files: FILES, onnx: 'onnx/model.onnx', maxTokens: 64 },
  },
};

let database: W1ScratchDatabase;
let db: Db;
let world: SearchWorld;
let hasVector = false;
let modelsDir = '';
let program = '';
let host: ModelHost | undefined;
let runtime: VectorRuntime;
let capabilities: SearchCapabilities;
let engine: SearchEngine;
const ids: Record<string, string> = {};
const never = new AbortController().signal;

async function until(check: () => boolean, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

beforeAll(async () => {
  if (!installed) return;
  database = await createW1ScratchDatabase('search_real_host');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  hasVector = (await db.query<{ n: string }>({ nodeAdmin: false }, "select count(*)::text as n from pg_available_extensions where name = 'vector'"))[0]?.n === '1';
  world = await buildSearchWorld(db, 'real');
  capabilities = createSearchCapabilities({ budgetMs: 5_000 });
  engine = new SearchEngine({ db, capabilities });

  // The server finds the checkout's own copy of the program once its dependencies are installed.
  program = findEmbedProgram({ embedBin: undefined }, { PATH: '', HOME: '' }, REPO) ?? '';
  modelsDir = mkdtempSync(join(tmpdir(), 'tm8-real-host-'));
  writeFileSync(join(modelsDir, 'models.json'), JSON.stringify(MANIFEST));
  execFileSync(process.execPath, [program, 'pull', '--models', modelsDir, '--from', join(EMBED, 'test', 'fixtures')], { stdio: 'pipe' });

  const { a, spaceA } = world;
  ids['fleet'] = await createDoc(db, a, spaceA, 'Fleet budget', 'Automobile cost is reviewed every quarter.');
  ids['edge'] = await createDoc(db, a, spaceA, 'Edge notes', 'The proxy turns sluggish after a password reset.');
  ids['pets'] = await createDoc(db, a, spaceA, 'Office pets', 'A cat and a dog live in the garden.');
  await drain(db, world.worker);
}, 300_000);

afterAll(async () => {
  host?.stop();
  await db?.end();
  await database?.destroy();
  if (modelsDir) rmSync(modelsDir, { recursive: true, force: true });
}, 180_000);

describe.skipIf(!installed)('search with the real model program', () => {
  it('starts the program the way the server does and hears which models it runs', async () => {
    expect(program).toBe(join(EMBED, 'bin', 'tm8-embed'));
    let info: HostInfo | null = null;
    host = new ModelHost({
      command: program,
      args: embedProgramArgs({ modelsDir, embedThreads: 1, rerank: true }),
      env: { ...process.env },
      onReady: (value) => { info = value; },
    });
    host.warm();
    await until(() => info !== null);
    expect(info).toMatchObject({
      embed: { name: 'tiny-embed', dims: 8, minSimilarity: 0.3, maxChars: 2000 },
      rerank: { name: 'tiny-rerank' },
    });
    expect(info!.embed.revision).toMatch(/^[0-9a-f]{12}$/);
    expect(host.ready()).toBe(true);
  });

  it('embeds and reranks through the server client', async () => {
    const vectors = await host!.embed('passage', ['car price', 'automobile cost', 'garden flower'], { timeoutMs: 10_000, lane: 'query' });
    expect(vectors).toHaveLength(3);
    const [car, automobile, garden] = vectors!;
    const dot = (x: readonly number[], y: readonly number[]): number => x.reduce((sum, value, i) => sum + value * y[i]!, 0);
    expect(car).toHaveLength(8);
    expect(dot(car!, automobile!)).toBeGreaterThan(0.99);
    expect(dot(car!, garden!)).toBeLessThan(0.01);
    const scores = await host!.rerank('car', ['a relevant car', 'an unrelated garden'], 10_000);
    expect(scores![0]).toBeGreaterThan(0.9);
    expect(scores![1]).toBeLessThan(0.1);
  });

  it('finds a reworded question by meaning, end to end', async ({ skip }) => {
    if (!hasVector) skip('pgvector is not installed on this database server');
    runtime = new VectorRuntime({ db, claims: async () => world.worker, host: host!, capabilities, rerank: true, idleCheckMs: 0 });
    const state = await runtime.setup(host!.info()!);
    expect(state).toMatchObject({ available: true, dims: 8, index: true, model: { name: 'tiny-embed' } });

    let stored = 0;
    for (let round = 0; round < 20; round += 1) {
      const count = await runtime.embedStage(world.worker, never, 4_000);
      stored += count;
      if (count === 0) break;
    }
    expect(stored).toBeGreaterThanOrEqual(3);

    const keyword = await engine.search(world.a, { spaceId: world.spaceA, q: 'car price', mode: 'lexical' });
    expect(keyword.items.map((item) => item.id)).not.toContain(ids['fleet']);

    const result = await engine.search(world.a, { spaceId: world.spaceA, q: 'car price' });
    expect(result.mode).toBe('hybrid');
    expect(result.items[0]?.id).toBe(ids['fleet']);
    expect(result.items[0]?.matched).toEqual(['semantic']);
    expect(result.items.map((item) => item.id)).not.toContain(ids['pets']);

    const slow = await engine.search(world.a, { spaceId: world.spaceA, q: 'slow login' });
    expect(slow.items[0]?.id).toBe(ids['edge']);
  });

  it('stops the program when the server lets go of it', async () => {
    host!.stop();
    expect(host!.ready()).toBe(false);
    expect(await host!.embed('query', ['car'], { timeoutMs: 200, lane: 'query' })).toBeNull();
  });
});
