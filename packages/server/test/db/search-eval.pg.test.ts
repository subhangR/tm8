/**
 * The search quality gate for keyword mode (docs/features/search/DESIGN.md
 * §15): the evaluation set in tools/search-eval, indexed through the real
 * doors, must be answered at or above the thresholds below with no model on
 * the node. The vector run is search-vectors.pg.test.ts.
 *
 * `TM8_SEARCH_EVAL_REPORT=<path>` also writes the tables and the missed
 * questions to that file.
 */
import { writeFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDb } from '../../src/db/client.js';
import type { Db } from '../../src/db/types.js';
import { SearchEngine } from '../../src/search/query.js';
import {
  formatEvalReport, formatMisses, loadEvalFixture, runEval, seedEvalFixture, type EvalReport, type SeededEval,
} from '../search/eval.js';
import { buildSearchWorld, drain, type SearchWorld } from '../search/world.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 900_000 });

const fixture = loadEvalFixture();
let database: W1ScratchDatabase;
let db: Db;
let world: SearchWorld;
let seeded: SeededEval;
let report: EvalReport;

const scoreOf = (name: string) => report.classes.find((row) => row.class === name)!;

beforeAll(async () => {
  database = await createW1ScratchDatabase('search_eval');
  database.apply(migrationFiles());
  db = createDb(database.url, { max: 4 });
  world = await buildSearchWorld(db, 'eval');
  seeded = await seedEvalFixture(db, world, fixture);
  await drain(db, world.worker);
  report = await runEval(new SearchEngine({ db }), world.a, world.spaceA, fixture, seeded);
  const text = `${formatEvalReport('Keyword mode (no model on the node)', report)}\n\n${formatMisses(report)}\n`;
  // eslint-disable-next-line no-console
  console.log(text);
  if (process.env.TM8_SEARCH_EVAL_REPORT) writeFileSync(process.env.TM8_SEARCH_EVAL_REPORT, text);
}, 900_000);

afterAll(async () => {
  await db?.end();
  await database?.destroy();
}, 180_000);

describe('search evaluation, keyword mode', () => {
  it('every search ran in keyword mode', () => {
    expect(new Set(report.outcomes.map((outcome) => outcome.mode))).toEqual(new Set(['lexical']));
  });

  it('exact lookups find their answer', () => {
    for (const name of ['exact_identifier', 'exact_title']) {
      expect(scoreOf(name).recall, name).toBeGreaterThanOrEqual(0.98);
    }
  });

  it('meets the overall gates outside paraphrases, which need vectors', () => {
    const rows = report.outcomes.filter((outcome) => outcome.relevant.length > 0 && outcome.class !== 'paraphrase');
    const recall = rows.reduce((sum, row) => sum + row.recall, 0) / rows.length;
    const mrr = rows.reduce((sum, row) => sum + row.reciprocalRank, 0) / rows.length;
    const zero = rows.filter((row) => row.got.length === 0).length / rows.length;
    expect(recall).toBeGreaterThanOrEqual(0.9);
    expect(mrr).toBeGreaterThanOrEqual(0.7);
    expect(zero).toBeLessThanOrEqual(0.03);
  });

  it('keeps the median response within the default byte budget', () => {
    expect(report.medianBytes).toBeLessThanOrEqual(4096);
  });
});
