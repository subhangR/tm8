/**
 * The search evaluation with local models: the same set as
 * search-eval.pg.test.ts, answered three ways (keywords only, keywords and
 * vectors, and those with the reranker) through the real model program.
 *
 * It needs real models, which are not in the repository, so it runs only when
 * asked:
 *
 *   cd services/embed && npm ci --omit=dev --ignore-scripts
 *   bin/tm8-embed pull --models /some/dir
 *   cd ../../packages/server
 *   TM8_SEARCH_EVAL_MODELS=/some/dir TM8_SEARCH_EVAL_REPORT=/tmp/eval-hybrid.md \
 *     npx vitest run test/db/search-eval-hybrid.pg.test.ts
 *
 * The gates here are the ones that must hold for any sound model: adding
 * vectors must not cost exact lookups, and must not cost recall elsewhere.
 * How much paraphrases gain is the number to read in the report.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { ModelHost, type HostInfo } from '../../src/search/model-host.js';
import { createSearchCapabilities, SearchEngine } from '../../src/search/query.js';
import { embedCommand, embedProgramArgs, VectorRuntime } from '../../src/search/vectors.js';
import {
  formatEvalReport, formatMisses, loadEvalFixture, runEval, seedEvalFixture, type EvalReport, type SeededEval,
} from '../search/eval.js';
import { buildSearchWorld, drain, type SearchWorld } from '../search/world.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 1_800_000, hookTimeout: 3_600_000 });

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const PROGRAM = join(REPO, 'services', 'embed', 'bin', 'tm8-embed');
const modelsDir = process.env.TM8_SEARCH_EVAL_MODELS?.trim() ?? '';
const enabled = modelsDir !== '' && existsSync(join(REPO, 'services', 'embed', 'node_modules', 'onnxruntime-node'));

const fixture = loadEvalFixture();
let database: W1ScratchDatabase;
let db: Db;
let world: SearchWorld;
let seeded: SeededEval;
let host: ModelHost | undefined;
let info: HostInfo | null = null;
let vectorsOn = false;
let embedMs = 0;
let embedded = 0;
let keyword: EvalReport;
let hybrid: EvalReport;
let reranked: EvalReport | null = null;
const never = new AbortController().signal;

const scoreOf = (report: EvalReport, name: string) => report.classes.find((row) => row.class === name)!;
const outside = (report: EvalReport, skip: string) => {
  const rows = report.outcomes.filter((outcome) => outcome.relevant.length > 0 && outcome.class !== skip);
  return rows.reduce((sum, row) => sum + row.recall, 0) / rows.length;
};

beforeAll(async () => {
  if (!enabled) return;
  database = await createW1ScratchDatabase('search_eval_hybrid');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  world = await buildSearchWorld(db, 'evalh');
  seeded = await seedEvalFixture(db, world, fixture);
  await drain(db, world.worker);

  // A generous budget: this measures what the models find, not whether this
  // machine is fast enough. The timings in the report say what it cost.
  const capabilities = createSearchCapabilities({ budgetMs: 10_000 });
  const engine = new SearchEngine({ db, capabilities });
  keyword = await runEval(engine, world.a, world.spaceA, fixture, seeded, { mode: 'lexical' });

  const start = embedCommand(PROGRAM);
  host = new ModelHost({
    command: start.command,
    args: [...start.args, ...embedProgramArgs({ modelsDir, embedThreads: Number(process.env.TM8_SEARCH_EMBED_THREADS ?? 2), rerank: true })],
    env: { ...process.env },
    startTimeoutMs: 300_000,
    onReady: (value) => { info = value; },
  });
  host.warm();
  const deadline = Date.now() + 300_000;
  while (info === null) {
    if (Date.now() > deadline) throw new Error(`the model program did not become ready; run: ${PROGRAM} check --models ${modelsDir}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const runtime = new VectorRuntime({ db, claims: async () => world.worker, host, capabilities, rerank: false, idleCheckMs: 0 });
  const state = await runtime.setup(info);
  vectorsOn = state?.available === true;
  if (vectorsOn) {
    const started = Date.now();
    for (;;) {
      const stored = await runtime.embedStage(world.worker, never, 30_000);
      embedded += stored;
      if (stored === 0) break;
    }
    embedMs = Date.now() - started;
  }
  hybrid = await runEval(engine, world.a, world.spaceA, fixture, seeded);

  if (info.rerank) {
    const withRerank = new VectorRuntime({ db, claims: async () => world.worker, host, capabilities, rerank: true, idleCheckMs: 0 });
    await withRerank.setup(info);
    reranked = await runEval(engine, world.a, world.spaceA, fixture, seeded);
  }

  const text = [
    `Models: ${info.embed.name} (${info.embed.revision}, ${info.embed.dims} dimensions)${info.rerank ? `, reranker ${info.rerank.name} (${info.rerank.revision})` : ', no reranker'}.`,
    vectorsOn
      ? `Embedded ${embedded} passages in ${(embedMs / 1000).toFixed(1)} s (${embedded ? (embedMs / embedded).toFixed(0) : '0'} ms each).`
      : 'pgvector is not available on this database server, so the embedding model was not used.',
    '',
    formatEvalReport('Keywords only', keyword),
    '',
    formatEvalReport('Keywords and vectors', hybrid),
    '',
    ...(reranked ? [formatEvalReport('Keywords, vectors and the reranker', reranked), ''] : []),
    '#### Not first, with everything on',
    '',
    formatMisses(reranked ?? hybrid),
    '',
  ].join('\n');
  // eslint-disable-next-line no-console
  console.log(text);
  if (process.env.TM8_SEARCH_EVAL_REPORT) writeFileSync(process.env.TM8_SEARCH_EVAL_REPORT, text);
}, 3_600_000);

afterAll(async () => {
  host?.stop();
  await db?.end();
  await database?.destroy();
}, 180_000);

describe.skipIf(!enabled)('search evaluation with local models', () => {
  it('used the vector leg wherever it could', ({ skip }) => {
    if (!vectorsOn) skip('pgvector is not available on this database server');
    expect(embedded).toBeGreaterThan(0);
    expect(hybrid.outcomes.filter((outcome) => outcome.mode === 'hybrid').length).toBeGreaterThan(0);
  });

  it('vectors do not cost exact lookups', () => {
    for (const report of [hybrid, ...(reranked ? [reranked] : [])]) {
      for (const name of ['exact_identifier', 'exact_title']) {
        expect(scoreOf(report, name).recall, name).toBeGreaterThanOrEqual(0.98);
      }
    }
  });

  it('vectors do not cost recall outside paraphrases', () => {
    expect(outside(hybrid, 'paraphrase')).toBeGreaterThanOrEqual(outside(keyword, 'paraphrase') - 0.02);
    if (reranked) expect(outside(reranked, 'paraphrase')).toBeGreaterThanOrEqual(outside(keyword, 'paraphrase') - 0.02);
  });

  it('paraphrases do no worse with vectors than without', () => {
    expect(scoreOf(hybrid, 'paraphrase').recall).toBeGreaterThanOrEqual(scoreOf(keyword, 'paraphrase').recall);
  });
});
