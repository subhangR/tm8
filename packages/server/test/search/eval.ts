/**
 * The search evaluation: load tools/search-eval/fixture.json into one Space
 * through the real write doors, index it, run every query through the engine
 * and score the answers (docs/features/search/DESIGN.md §15).
 *
 * Shared by the keyword run and the vector run, which differ only in the
 * capabilities the engine is given.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { SearchQuery, SearchResult } from '@tm8/contract';

import type { Db, DbClaims } from '../../src/db/types.js';
import type { SearchEngine } from '../../src/search/query.js';
import { createDoc, createMemory, createTask, postMessage, supersede, type SearchWorld } from './world.js';

export interface EvalEntity { key: string; kind: 'doc' | 'task' | 'memory'; title: string; body: string }
export interface EvalMessage { key: string; anchor: string; body: string }
export interface EvalQuery {
  id: string;
  class: string;
  q: string;
  relevant: string[];
  kinds?: string[];
  within?: string;
  note?: string;
}
export interface EvalFixture {
  version: number;
  description: string;
  entities: EvalEntity[];
  messages: EvalMessage[];
  supersedes: Array<{ newer: string; older: string }>;
  queries: EvalQuery[];
}

export const EVAL_K = 8;

export function loadEvalFixture(): EvalFixture {
  const path = fileURLToPath(new URL('../../../../tools/search-eval/fixture.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as EvalFixture;
}

export interface SeededEval {
  /** fixture key -> entity or message id */
  idOf: Map<string, string>;
  /** id -> fixture key */
  keyOf: Map<string, string>;
  /** message key -> the key of the entity it is on */
  anchorOf: Map<string, string>;
}

export async function seedEvalFixture(db: Db, world: SearchWorld, fixture: EvalFixture): Promise<SeededEval> {
  const { a, spaceA } = world;
  const idOf = new Map<string, string>();
  const keyOf = new Map<string, string>();
  const anchorOf = new Map<string, string>();
  const remember = (key: string, id: string): void => { idOf.set(key, id); keyOf.set(id, key); };
  for (const entity of fixture.entities) {
    if (entity.kind === 'doc') remember(entity.key, await createDoc(db, a, spaceA, entity.title, entity.body));
    else if (entity.kind === 'task') remember(entity.key, await createTask(db, a, spaceA, entity.title, entity.body));
    else remember(entity.key, await createMemory(db, a, spaceA, entity.title));
  }
  for (const pair of fixture.supersedes) {
    await supersede(db, a, idOf.get(pair.newer)!, idOf.get(pair.older)!);
  }
  for (const message of fixture.messages) {
    remember(message.key, await postMessage(db, a, idOf.get(message.anchor)!, message.body, world.memberA));
    anchorOf.set(message.key, message.anchor);
  }
  return { idOf, keyOf, anchorOf };
}

export interface QueryOutcome {
  id: string;
  class: string;
  q: string;
  /** Keys of the hits, in order; a hit outside the fixture is its raw id. */
  got: string[];
  relevant: string[];
  /** Share of the relevant answers that are in the first K hits. */
  recall: number;
  /** 1 / rank of the first relevant hit, 0 when none is in the first K. */
  reciprocalRank: number;
  bytes: number;
  mode: string;
  reranked: boolean;
  warnings: string[];
}

export interface ClassScore {
  class: string;
  queries: number;
  recall: number;
  mrr: number;
  zeroResult: number;
}

export interface EvalReport {
  outcomes: QueryOutcome[];
  classes: ClassScore[];
  overall: ClassScore;
  /** Questions with no right answer that came back empty, over how many there are. */
  noAnswerEmpty: number;
  noAnswerTotal: number;
  medianBytes: number;
  maxBytes: number;
  medianMs: number;
  p95Ms: number;
}

const mean = (values: number[]): number => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const quantile = (values: number[], q: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
};

/**
 * A hit answers the question when it is one of the listed answers. For an
 * answer that is a message, the engine may show one message per thread (the
 * rest fold under it), so another message of the same thread, shown for that
 * thread, counts as that answer too.
 */
function matchedAnswer(hit: SearchResult['items'][number], query: EvalQuery, seeded: SeededEval): string | null {
  const key = seeded.keyOf.get(hit.id);
  if (key && query.relevant.includes(key)) return key;
  if (hit.kind === 'message' && typeof hit.anchorId === 'string') {
    const anchorKey = seeded.keyOf.get(hit.anchorId);
    const sameThread = query.relevant.find((answer) => seeded.anchorOf.get(answer) === anchorKey);
    if (sameThread) return sameThread;
  }
  return null;
}

export async function runEval(
  engine: SearchEngine,
  claims: DbClaims,
  spaceId: string,
  fixture: EvalFixture,
  seeded: SeededEval,
  extra: Partial<SearchQuery> = {},
): Promise<EvalReport> {
  const outcomes: QueryOutcome[] = [];
  const timings: number[] = [];
  for (const query of fixture.queries) {
    const request: SearchQuery = {
      spaceId,
      q: query.q,
      limit: EVAL_K,
      ...(query.kinds ? { kinds: query.kinds as SearchQuery['kinds'] } : {}),
      ...(query.within ? { within: seeded.idOf.get(query.within)! } : {}),
      ...extra,
    };
    const started = performance.now();
    const result = await engine.search(claims, request);
    timings.push(performance.now() - started);
    const found = new Set<string>();
    let reciprocalRank = 0;
    result.items.slice(0, EVAL_K).forEach((hit, index) => {
      const answer = matchedAnswer(hit, query, seeded);
      if (!answer) return;
      found.add(answer);
      if (reciprocalRank === 0) reciprocalRank = 1 / (index + 1);
    });
    outcomes.push({
      id: query.id,
      class: query.class,
      q: query.q,
      got: result.items.map((hit) => seeded.keyOf.get(hit.id) ?? hit.id),
      relevant: query.relevant,
      recall: query.relevant.length === 0 ? 0 : found.size / Math.min(query.relevant.length, EVAL_K),
      reciprocalRank,
      bytes: Buffer.byteLength(JSON.stringify(result), 'utf8'),
      mode: result.mode,
      reranked: result.reranked,
      warnings: (result.warnings ?? []).map((warning) => warning.code),
    });
  }

  const answerable = outcomes.filter((outcome) => outcome.relevant.length > 0);
  const score = (name: string, rows: QueryOutcome[]): ClassScore => ({
    class: name,
    queries: rows.length,
    recall: mean(rows.map((row) => row.recall)),
    mrr: mean(rows.map((row) => row.reciprocalRank)),
    zeroResult: mean(rows.map((row) => (row.got.length === 0 ? 1 : 0))),
  });
  const classNames = [...new Set(answerable.map((outcome) => outcome.class))];
  const noAnswer = outcomes.filter((outcome) => outcome.relevant.length === 0);
  return {
    outcomes,
    classes: classNames.map((name) => score(name, answerable.filter((outcome) => outcome.class === name))),
    overall: score('all', answerable),
    noAnswerEmpty: noAnswer.filter((outcome) => outcome.got.length === 0).length,
    noAnswerTotal: noAnswer.length,
    medianBytes: quantile(outcomes.map((outcome) => outcome.bytes), 0.5),
    maxBytes: Math.max(...outcomes.map((outcome) => outcome.bytes)),
    medianMs: quantile(timings, 0.5),
    p95Ms: quantile(timings, 0.95),
  };
}

const pct = (value: number): string => value.toFixed(3);

/** A Markdown table of the report, the form docs/features/search/VERIFY.md keeps. */
export function formatEvalReport(title: string, report: EvalReport): string {
  const lines = [
    `### ${title}`,
    '',
    '| Class | Questions | Recall@8 | MRR@8 | Zero results |',
    '|---|---|---|---|---|',
    ...report.classes.map((row) => `| ${row.class} | ${row.queries} | ${pct(row.recall)} | ${pct(row.mrr)} | ${pct(row.zeroResult)} |`),
    `| **all answerable** | ${report.overall.queries} | ${pct(report.overall.recall)} | ${pct(report.overall.mrr)} | ${pct(report.overall.zeroResult)} |`,
    '',
    `Questions with no right answer that came back empty: ${report.noAnswerEmpty} of ${report.noAnswerTotal}.`,
    `Response size: median ${report.medianBytes} bytes, largest ${report.maxBytes} bytes.`,
    `Time per search on this machine: median ${report.medianMs.toFixed(1)} ms, 95th percentile ${report.p95Ms.toFixed(1)} ms.`,
  ];
  return lines.join('\n');
}

/** The questions that did not put a right answer first, for tuning. */
export function formatMisses(report: EvalReport): string {
  return report.outcomes
    .filter((outcome) => outcome.relevant.length > 0 && (outcome.reciprocalRank < 1 || outcome.recall < 1))
    .map((outcome) => `${outcome.id} [${outcome.class}] rr=${outcome.reciprocalRank.toFixed(2)} recall=${outcome.recall.toFixed(2)} q=${JSON.stringify(outcome.q)}\n   want ${outcome.relevant.join(', ')}\n   got  ${outcome.got.slice(0, EVAL_K).join(', ') || '(nothing)'}${outcome.warnings.length ? `\n   warn ${outcome.warnings.join(', ')}` : ''}`)
    .join('\n');
}
