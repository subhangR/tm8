/**
 * Search v1 — the query pipeline (DESIGN.md §10).
 *
 *   parse → vocabulary → keyword (strict, then relaxed) → titles → vectors
 *         → fuse → collapse to entities → priors → fold duplicates
 *         → rerank → cut to the byte budget
 *
 * Every step is deterministic and none of them calls a language model. The
 * legs are SECURITY DEFINER doors (511) that check membership and apply the
 * entity policy themselves; this file never reads the index tables directly.
 *
 * The keyword leg always runs. The vector leg and the reranker are optional
 * capabilities of the node: without them, or when they would not finish inside
 * the request's time budget, the answer is the keyword answer and says so.
 */
import { createHash } from 'node:crypto';

import {
  CollabError, decodeCursor, encodeCursor,
  SEARCH_DEFAULT_LIMIT, SEARCH_DEFAULT_SNIPPET_CHARS, SEARCH_DEFAULT_TOTAL_BYTES, SEARCH_MAX_RANK,
  SEARCH_SCHEMA_VERSION, SEARCH_TITLE_CHARS,
  type EntityKind, type ResultWarning, type SearchHit, type SearchMatch, type SearchQuery, type SearchResult,
  type StatusCategory,
} from '@tm8/contract';

import type { Db, DbClaims, Querier } from '../db/types.js';
import { isStopWord, needlesOf, parseQuery, strictText, type ParsedQuery } from './parse.js';
import { clip, collapseWhitespace, cutSnippet } from './snippet.js';

// ---------------------------------------------------------------------------
// Capabilities a node may or may not have
// ---------------------------------------------------------------------------

export interface QueryVector {
  modelId: number;
  vector: number[];
  /** Cosine similarity below which a neighbour is noise for this model. */
  minSimilarity?: number;
}

export interface QueryEmbedder {
  /**
   * The query's vector; `'warming'` when the model is not loaded yet (the
   * request does not wait for it); `null` when this node has no vectors.
   */
  embedQuery(text: string, timeoutMs: number): Promise<QueryVector | 'warming' | null>;
}

export interface Reranker {
  /** One relevance score per passage, higher is better; `null` when it cannot answer in time. */
  score(query: string, passages: readonly string[], timeoutMs: number): Promise<number[] | null>;
}

/** Every ranking constant in one place, so the eval harness can move them. */
export interface SearchTuning {
  rrfK: number;
  lexicalWeight: number;
  vectorWeight: number;
  titleWeight: number;
  /** Share of an entity's second-best passage added to its best. */
  secondPassageShare: number;
  exactTitle: number;
  titleContains: number;
  identifierMatch: number;
  cancelled: number;
  /** Largest boost a just-updated entity gets; decays with `recencyHalfLifeDays`. */
  recencyBoost: number;
  recencyHalfLifeDays: number;
  /** Multiplier per kind; kinds not listed are 1. */
  kindWeights: Readonly<Record<string, number>>;
  /** A relaxed hit must hold at least this share of the query's weight. */
  relaxedCoverage: number;
  /** What a stop word weighs in the relaxed match, as a share of its own rarity. */
  stopWordWeight: number;
  /** Title trigram similarity below this is not a title match. */
  titleSimilarity: number;
  /** A neighbour further than this below the best neighbour's similarity is dropped. */
  vectorMargin: number;
  /** Passages fetched per leg. */
  candidates: number;
  /** How many of the best hits the reranker reads. */
  rerankTop: number;
  /**
   * The reranker's share of a reranked hit's place; the rest is the place the
   * hit already had. Below 1 so that hits the reranker cannot tell apart keep
   * their order, and one it likes a little does not leap over one that
   * matched far better.
   */
  rerankWeight: number;
  /** Messages on one anchor fold into one hit from this many. */
  messageRollup: number;
}

export const DEFAULT_TUNING: SearchTuning = Object.freeze({
  rrfK: 60,
  lexicalWeight: 1,
  vectorWeight: 1,
  titleWeight: 1,
  secondPassageShare: 0.1,
  exactTitle: 1.6,
  titleContains: 1.2,
  identifierMatch: 1.3,
  cancelled: 0.75,
  recencyBoost: 0.08,
  recencyHalfLifeDays: 45,
  // None by default: ranks are fused reciprocally, where a 10% factor is worth
  // seven places, and a comment that answers the question is the answer.
  kindWeights: Object.freeze({}),
  relaxedCoverage: 0.34,
  stopWordWeight: 0.1,
  titleSimilarity: 0.35,
  vectorMargin: 0.18,
  candidates: 100,
  rerankTop: 30,
  rerankWeight: 0.7,
  messageRollup: 3,
});

/**
 * What this node can do beyond keyword search. One mutable object, read on
 * every request: the model host starts after the server does, and a capability
 * that arrives (or goes away) takes effect on the next search.
 */
export interface SearchCapabilities {
  embedder: QueryEmbedder | null;
  reranker: Reranker | null;
  /** Whole-request time budget. The strict keyword search ignores it; everything after obeys it. */
  budgetMs: number;
  /** Whether this node indexes at all (`TM8_SEARCH_INDEXER`). */
  indexing: boolean;
}

export function createSearchCapabilities(initial: Partial<SearchCapabilities> = {}): SearchCapabilities {
  return {
    embedder: initial.embedder ?? null, reranker: initial.reranker ?? null,
    budgetMs: initial.budgetMs ?? 800, indexing: initial.indexing ?? true,
  };
}

export interface SearchEngineOptions {
  db: Db;
  capabilities?: SearchCapabilities;
  tuning?: Partial<SearchTuning>;
  now?: () => number;
}

// ---------------------------------------------------------------------------
// Rows the doors return
// ---------------------------------------------------------------------------

interface KeywordRow {
  chunk_id: string;
  entity_id: string;
  ord: number;
  score: number;
  in_title: boolean;
  in_header: boolean;
  in_body: boolean;
}

interface TitleRow { entity_id: string; similarity: number; is_exact: boolean; is_contained: boolean }
interface NearestRow { chunk_id: string; entity_id: string; ord: number; distance: number }

interface VocabEntry {
  term: string;
  ndoc: number;
  known: boolean;
  suggestions: { term: string; ndoc: number; similarity: number }[];
}

/**
 * No single statement of a search runs longer than this. A search holds one of
 * the server's few database connections all the while, and in a large Space a
 * word that stands in every passage took longer than its answer is worth.
 */
const STATEMENT_LIMIT_MS = 2_000;

const ranTooLong = (error: unknown): boolean => (
  (error as { details?: { sqlstate?: unknown } } | null)?.details?.sqlstate === '57014'
);

const tooLong = (): CollabError => new CollabError(
  'upstream_unavailable', 'this search took too long and was stopped; try again, use a rarer word, or narrow it by kind',
  { details: { reason: 'search_too_long', sqlstate: '57014' } },
);

interface IndexState {
  /** Every entity written before search was switched on has been read once. */
  complete: boolean;
  pending: number;
  docs: number;
  embeddable: number;
  embedded: number;
}

interface HydratedEntity {
  id: string;
  kind: string;
  title: string;
  header: string;
  anchorId: string | null;
  anchorTitle: string | null;
  status: string | null;
  updatedAt: string;
  createdAt: string;
  chunkCount: number;
  superseded: boolean;
}

interface HydratedChunk { chunkId: string; entityId: string; ord: number; heading: string; body: string }

// ---------------------------------------------------------------------------
// Working state
// ---------------------------------------------------------------------------

interface Passage {
  chunkId: string;
  entityId: string;
  score: number;
  matched: Set<SearchMatch>;
  /** From the strict keyword query, the vector leg or the title leg: not a some-of-the-words hit. */
  solid: boolean;
}

interface Candidate {
  entityId: string;
  score: number;
  bestChunkId: string | null;
  matched: Set<SearchMatch>;
  solid: boolean;
  title: TitleRow | null;
  duplicates: number;
}

interface Ranked extends Candidate {
  entity: HydratedEntity;
  chunk: HydratedChunk | null;
}

/** One alternative of the relaxed query: a word, a phrase or an identifier. */
interface Unit {
  text: string;
  ids: string[];
  prefixes: string[];
  weight: number;
  isId: boolean;
  stopWord?: boolean;
}

const CURSOR_FINGERPRINT_CHARS = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function fold(text: string): string {
  return collapseWhitespace(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase());
}

function fingerprint(query: SearchQuery, parsed: ParsedQuery): string {
  const sorted = (values: readonly string[] | undefined): string[] => [...(values ?? [])].sort();
  const payload = JSON.stringify([
    query.spaceId, parsed.normalized.toLowerCase(), sorted(query.kinds), sorted(query.status), sorted(query.labels),
    query.within ?? null, query.author ?? null, query.updatedAfter ?? null, query.updatedBefore ?? null,
    query.mode ?? 'auto', query.rerank ?? true, sorted(query.include),
  ]);
  return createHash('sha256').update(payload).digest('hex').slice(0, CURSOR_FINGERPRINT_CHARS);
}

function offsetOf(cursor: string | undefined, print: string): number {
  if (cursor === undefined) return 0;
  const keys = decodeCursor(cursor).k;
  const offset = keys[1];
  if (keys.length !== 2 || keys[0] !== print || typeof offset !== 'number' || !Number.isInteger(offset)
      || offset < 0 || offset > SEARCH_MAX_RANK) {
    throw new CollabError('invalid_cursor', 'invalid cursor: it does not continue this search');
  }
  return offset;
}

function filtersOf(query: SearchQuery): string {
  const filters: Record<string, unknown> = {};
  if (query.kinds) filters['kinds'] = query.kinds;
  if (query.status) filters['status'] = query.status;
  if (query.labels) filters['labels'] = query.labels;
  if (query.within) filters['within'] = query.within;
  if (query.author) filters['author'] = query.author;
  if (query.updatedAfter) filters['updatedAfter'] = new Date(query.updatedAfter).toISOString();
  if (query.updatedBefore) filters['updatedBefore'] = new Date(query.updatedBefore).toISOString();
  return JSON.stringify(filters);
}

function requireUuid(value: string | undefined, name: string): void {
  if (value !== undefined && !UUID.test(value)) {
    throw new CollabError('invalid_input', `${name} must be an entity id`);
  }
}

/** Robertson–Spärck Jones weight: rare words count for more. */
function idf(ndoc: number, total: number): number {
  const n = Math.max(0, Math.min(ndoc, total));
  return Math.log(1 + (total - n + 0.5) / (n + 0.5));
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export class SearchEngine {
  private readonly db: Db;
  private readonly capabilities: SearchCapabilities;
  private readonly tuning: SearchTuning;
  private readonly now: () => number;

  constructor(options: SearchEngineOptions) {
    this.db = options.db;
    this.capabilities = options.capabilities ?? createSearchCapabilities();
    this.tuning = { ...DEFAULT_TUNING, ...options.tuning };
    this.now = options.now ?? Date.now;
  }

  async search(claims: DbClaims, query: SearchQuery): Promise<SearchResult> {
    const started = this.now();
    const { embedder, reranker, budgetMs } = this.capabilities;
    const left = (): number => budgetMs - (this.now() - started);

    if (!UUID.test(query.spaceId)) throw new CollabError('invalid_input', 'spaceId must be a space id');
    requireUuid(query.within, 'within');
    requireUuid(query.author, 'author');
    for (const label of query.labels ?? []) requireUuid(label, 'labels');

    const parsed = parseQuery(query.q);
    const limit = query.limit ?? SEARCH_DEFAULT_LIMIT;
    const requested = query.totalBytes ?? SEARCH_DEFAULT_TOTAL_BYTES;
    const snippetChars = query.snippetChars ?? SEARCH_DEFAULT_SNIPPET_CHARS;
    const print = fingerprint(query, parsed);
    const offset = offsetOf(query.cursor, print);
    const filters = filtersOf(query);
    const include = new Set(query.include ?? []);
    const warnings: ResultWarning[] = [];
    const useVectors = (query.mode ?? 'auto') === 'auto' && embedder !== null && !parsed.identifierOnly && !parsed.empty;

    // Started before the transaction so the model works while the keyword legs run.
    const vectorPromise = useVectors
      ? embedder!.embedQuery(parsed.plain, Math.max(50, left() - 150)).catch(() => null)
      : Promise.resolve(null);

    const gathered = await this.db.tx(claims, async (q) => {
      await q.query("select set_config('statement_timeout', $1, true)", [String(STATEMENT_LIMIT_MS)]);
      // First door: refuses a caller who is not a member of the Space.
      const state = await this.indexState(q, query.spaceId);

      if (parsed.entityId !== null) {
        const direct = await this.hydrate(q, query.spaceId, [], [parsed.entityId]);
        const entity = direct.entities[0];
        if (entity && this.passesFilters(entity, query)) {
          return { state, direct: { entity, chunk: direct.chunks[0] ?? null }, ranked: [] as Ranked[], hybrid: false, needles: [] as string[] };
        }
      }

      const missing = !state.complete ? 'this node is still reading what was written before it had search, so older content'
        : !this.capabilities.indexing && state.pending > 0 ? 'this node does not index at the moment, so newer content' : null;
      if (missing !== null) {
        warnings.push({
          code: 'index_incomplete',
          message: `${missing} can be missing here; do not conclude from this answer that something does not exist`,
        });
      }

      const want = Math.min(SEARCH_MAX_RANK, offset + limit);
      const fetch = Math.min(400, Math.max(this.tuning.candidates, want * 3));
      const lexical = parsed.empty
        ? { passages: [] as Passage[], corrected: [] as string[], cut: false }
        : await this.keywordLeg(q, query.spaceId, parsed, filters, fetch, want, state, warnings, left);
      const titles = parsed.empty ? [] : await this.titleLeg(q, query.spaceId, parsed, filters);

      let nearest: NearestRow[] = [];
      let hybrid = false;
      const vector = await vectorPromise;
      if (vector === 'warming') {
        warnings.push({ code: 'vectors_warming', message: 'the embedding model is still loading; these are keyword results' });
      } else if (vector !== null) {
        nearest = await this.vectorLeg(q, query.spaceId, vector, filters, fetch);
        hybrid = nearest.length > 0;
      }

      const candidates = this.fuse(lexical.passages, nearest, titles);
      const top = candidates.slice(0, SEARCH_MAX_RANK + 60);
      const chunkIds = top.map((c) => c.bestChunkId).filter((id): id is string => id !== null);
      const bare = top.filter((c) => c.bestChunkId === null).map((c) => c.entityId);
      const hydrated = top.length > 0 ? await this.hydrate(q, query.spaceId, chunkIds, bare) : { entities: [], chunks: [] };
      const entities = new Map(hydrated.entities.map((entity) => [entity.id, entity]));
      const chunksById = new Map(hydrated.chunks.map((chunk) => [chunk.chunkId, chunk]));
      const firstChunk = new Map<string, HydratedChunk>();
      for (const chunk of hydrated.chunks) {
        const held = firstChunk.get(chunk.entityId);
        if (!held || chunk.ord < held.ord) firstChunk.set(chunk.entityId, chunk);
      }

      const ranked: Ranked[] = [];
      for (const candidate of top) {
        const entity = entities.get(candidate.entityId);
        if (!entity) continue;
        const chunk = (candidate.bestChunkId !== null ? chunksById.get(candidate.bestChunkId) : undefined)
          ?? firstChunk.get(candidate.entityId) ?? null;
        ranked.push({ ...candidate, entity, chunk });
      }
      return { state, direct: null, ranked, hybrid, needles: needlesOf(parsed, lexical.corrected), cut: lexical.cut };
    }).catch((error: unknown) => { throw ranTooLong(error) ? tooLong() : error; });

    const index = {
      pending: gathered.state.pending,
      vectorCoverage: gathered.state.embeddable > 0
        ? Math.round(Math.min(1, gathered.state.embedded / gathered.state.embeddable) * 100) / 100
        : 0,
    };

    if (gathered.direct) {
      const hit = this.hitOf({
        entityId: gathered.direct.entity.id, score: 1, bestChunkId: null, matched: new Set<SearchMatch>(['id']),
        solid: true, title: null, duplicates: 0, entity: gathered.direct.entity, chunk: gathered.direct.chunk,
      }, 1, [], snippetChars);
      return this.shape({ items: [hit], more: false, offset: 0, print, requested, mode: 'lexical', reranked: false, index, warnings });
    }

    if (gathered.cut) {
      // An empty list would say that there is nothing, and nobody has looked.
      if (gathered.ranked.length === 0) throw tooLong();
      warnings.push({
        code: 'search_cut_short',
        message: 'this search was stopped before every word was looked up, so results can be missing; use fewer or rarer words, or narrow it by kind',
      });
    }

    let ranked = this.applyPriors(gathered.ranked);
    if (!include.has('superseded')) ranked = ranked.filter((item) => !item.entity.superseded);
    // Inside one entity the caller is asking for its messages one by one.
    if (!query.within) ranked = this.rollUpMessages(ranked);
    if (!include.has('duplicates')) ranked = this.foldDuplicateTitles(ranked);

    let reranked = false;
    const wantRerank = (query.rerank ?? true) && reranker !== null && !parsed.identifierOnly && !parsed.empty;
    let scores = this.normalise(ranked);
    if (wantRerank && ranked.length > 1 && left() > 60) {
      const head = ranked.slice(0, this.tuning.rerankTop);
      const passages = head.map((item) => this.rerankText(item));
      const relevance = await reranker!.score(parsed.plain, passages, left() - 20).catch(() => null);
      if (relevance !== null && relevance.length === head.length) {
        const order = this.rerankOrder(head, relevance);
        const tail = ranked.slice(head.length);
        ranked = [...order.map((entry) => entry.item), ...tail];
        scores = this.rerankedScores(order.map((entry) => entry.value), tail);
        reranked = true;
      }
    }

    ranked = ranked.slice(0, SEARCH_MAX_RANK);
    const page = ranked.slice(offset, offset + limit);
    if (page.some((item) => !item.solid)) {
      warnings.push({
        code: 'relaxed_to_any',
        message: 'not every result holds every word of the query; results that hold only some of them rank below the rest',
      });
    }
    const items = page.map((item, i) => this.hitOf(item, scores[offset + i] ?? 0, gathered.needles, snippetChars));
    return this.shape({
      items, more: ranked.length > offset + limit, offset, print, requested,
      mode: gathered.hybrid ? 'hybrid' : 'lexical', reranked, index, warnings,
    });
  }

  // -------------------------------------------------------------------------
  // Legs
  // -------------------------------------------------------------------------

  private async indexState(q: Querier, spaceId: string): Promise<IndexState> {
    const raw = (await q.rpc<Record<string, unknown> | null>('public.search_index_state', [spaceId])) ?? {};
    return {
      complete: raw['backfilled'] === true,
      pending: asNumber(raw['pending']),
      docs: asNumber(raw['docs']),
      embeddable: asNumber(raw['embeddable']),
      embedded: asNumber(raw['embedded']),
    };
  }

  private async keyword(
    q: Querier, spaceId: string, text: string, ids: readonly string[], prefixes: readonly string[],
    any: boolean, filters: string, limit: number, excluded: readonly string[],
  ): Promise<KeywordRow[]> {
    const rows = await q.query<KeywordRow>(
      'select chunk_id::text, entity_id::text, ord, score, in_title, in_header, in_body'
      + ' from public.search_keyword($1::uuid, $2, $3::text[], $4::text[], $5, $6::jsonb, $7, $8::text[])',
      [spaceId, text, [...ids], [...prefixes], any, filters, limit, [...excluded]],
    );
    return rows.map((row) => ({ ...row, score: asNumber(row.score), ord: asNumber(row.ord) }));
  }

  private async keywordLeg(
    q: Querier, spaceId: string, parsed: ParsedQuery, filters: string, fetch: number, want: number,
    state: IndexState, warnings: ResultWarning[], left: () => number,
  ): Promise<{ passages: Passage[]; corrected: string[]; cut: boolean }> {
    // Which words does this Space know, and what are the near misses?
    const vocabRaw = parsed.terms.length > 0
      ? await q.rpc<VocabEntry[] | null>('public.search_vocab', [spaceId, [...parsed.terms]])
      : [];
    const vocab = new Map((Array.isArray(vocabRaw) ? vocabRaw : []).map((entry) => [entry.term, entry]));

    const strictTerms: string[] = [];
    const corrections: { from: string; to: string[] }[] = [];
    const unmatched: string[] = [];
    for (const term of parsed.terms) {
      const entry = vocab.get(fold(term));
      if (!entry || entry.known) {
        strictTerms.push(term);
      } else if (entry.suggestions.length > 0) {
        corrections.push({ from: term, to: entry.suggestions.map((s) => s.term) });
        strictTerms.push(entry.suggestions[0]!.term);
      } else {
        unmatched.push(term);
      }
    }
    if (corrections.length > 0) {
      warnings.push({
        code: 'corrected_terms',
        message: `searched ${corrections.map((c) => `"${c.to[0]}" for "${c.from}"`).join(', ')}`,
      });
    }
    if (unmatched.length > 0) {
      const words = unmatched.map((term) => `"${term}"`).join(', ');
      warnings.push({
        code: 'unmatched_terms',
        // Only an index that has read everything can say what is nowhere.
        message: state.complete && state.pending === 0
          ? `nothing in this space holds ${words}` : `not in what is indexed so far: ${words}`,
      });
    }

    const exactIds = parsed.identifiers.filter((id) => !id.prefix).map((id) => id.lexeme);
    const prefixes = parsed.identifiers.filter((id) => id.prefix).map((id) => id.lexeme);
    const hasIds = parsed.identifiers.length > 0;
    const passages = new Map<string, Passage>();

    const record = (row: KeywordRow, score: number, solid: boolean, viaId: boolean): void => {
      const matched = new Set<SearchMatch>();
      if (viaId) matched.add('id');
      if (row.in_title && !viaId) matched.add('title');
      if (row.in_header) matched.add('header');
      if (row.in_body) matched.add('body');
      if (matched.size === 0) matched.add(viaId ? 'id' : 'body');
      const held = passages.get(row.chunk_id);
      if (held) {
        for (const m of matched) held.matched.add(m);
        held.score += score;
        held.solid ||= solid;
        return;
      }
      passages.set(row.chunk_id, { chunkId: row.chunk_id, entityId: row.entity_id, score, matched, solid });
    };

    // Strict: every word, every phrase, every identifier. Pointless when a word is nowhere.
    let strict: KeywordRow[] = [];
    if (unmatched.length === 0) {
      strict = await this.keyword(
        q, spaceId, strictText(strictTerms, parsed.phrases), exactIds, prefixes, false, filters, fetch, parsed.excluded,
      );
    }
    // Strict hits keep their order; the offset keeps every one of them above every relaxed hit.
    strict.forEach((row, i) => record(row, 1_000 + (strict.length - i) + row.score, true, hasIds));

    const strictEntities = new Set(strict.map((row) => row.entity_id)).size;
    const units = this.relaxedUnits(parsed, strictTerms, corrections, vocab, state);
    let cut = false;
    // With one word left of the query, its hits would hold too little of what was asked.
    if (strictEntities < want && units.length > 1) {
      // The rarest word is looked up first. The common ones after it, which say
      // the least and cost the most, only while there is time.
      let total = 0;
      const coverage = new Map<string, { row: KeywordRow; weight: number; rank: number; viaId: boolean }>();
      // Looking up "the" reads most of a Space and changes no order. Stop words
      // are looked up only where the query has nothing else.
      const telling = units.filter((unit) => !unit.stopWord);
      for (const unit of telling.length > 0 ? telling : units) {
        cut = total > 0 && left() <= 0;
        if (cut) break;
        // A look-up that is stopped takes back itself alone. Without the
        // savepoint it would end the search, and what was found with it: with
        // eight people searching at once, all eight got an error.
        let rows: KeywordRow[];
        await q.query('savepoint one_word');
        try {
          rows = await this.keyword(
            q, spaceId, unit.text, unit.ids, unit.prefixes, false, filters, Math.min(fetch, 120), parsed.excluded,
          );
          await q.query('release savepoint one_word');
        } catch (error) {
          if (!ranTooLong(error)) throw error;
          await q.query('rollback to savepoint one_word');
          cut = true;
          break;
        }
        total += unit.weight;
        for (const row of rows) {
          const held = coverage.get(row.chunk_id);
          if (held) {
            held.weight += unit.weight;
            held.rank += unit.weight * Math.min(1, row.score);
            held.viaId ||= unit.isId;
            held.row = {
              ...held.row,
              in_title: held.row.in_title || row.in_title,
              in_header: held.row.in_header || row.in_header,
              in_body: held.row.in_body || row.in_body,
            };
          } else {
            coverage.set(row.chunk_id, { row, weight: unit.weight, rank: unit.weight * Math.min(1, row.score), viaId: unit.isId });
          }
        }
      }
      for (const hit of coverage.values()) {
        if (passages.has(hit.row.chunk_id)) continue;
        const share = total > 0 ? hit.weight / total : 0;
        if (share < this.tuning.relaxedCoverage) continue;
        // Coverage first, closeness second: always below 1,000, so below every strict hit.
        record(hit.row, share * 100 + (total > 0 ? hit.rank / total : 0), false, hit.viaId);
      }
    }

    const ordered = [...passages.values()].sort((a, b) => b.score - a.score || (a.chunkId < b.chunkId ? -1 : 1));
    return { passages: ordered, corrected: corrections.flatMap((c) => c.to), cut };
  }

  /** The alternatives of the relaxed query, heaviest (rarest) first, at most eight. */
  private relaxedUnits(
    parsed: ParsedQuery, strictTerms: readonly string[], corrections: readonly { from: string; to: string[] }[],
    vocab: ReadonlyMap<string, VocabEntry>, state: IndexState,
  ): Unit[] {
    const total = Math.max(1, state.docs);
    const top = idf(1, total);
    const units: Unit[] = [];
    const corrected = new Map(corrections.map((c) => [c.to[0]!, c]));
    for (const term of strictTerms) {
      const correction = corrected.get(term);
      if (correction) {
        // A misspelled word stands for all of its near words.
        const ndoc = correction.to.reduce((sum, alt) => sum + (vocab.get(fold(correction.from))?.suggestions.find((s) => s.term === alt)?.ndoc ?? 1), 0);
        units.push({ text: correction.to.join(' or '), ids: [], prefixes: [], weight: idf(ndoc, total) * 0.9, isId: false });
        continue;
      }
      const entry = vocab.get(fold(term));
      const ndoc = entry?.ndoc ?? 0;
      // A word every document holds tells the ranking little, and a stop word
      // ("how", "do", "we") almost nothing: a question typed in full must be
      // answered by the words that carry it.
      const stopWord = isStopWord(term);
      const weight = (ndoc > 0 ? idf(ndoc, total) : top * 0.5) * (stopWord ? this.tuning.stopWordWeight : 1);
      units.push({ text: term, ids: [], prefixes: [], weight, isId: false, stopWord });
    }
    for (const phrase of parsed.phrases) {
      units.push({ text: `"${phrase}"`, ids: [], prefixes: [], weight: top * 1.2, isId: false });
    }
    for (const identifier of parsed.identifiers) {
      units.push({
        text: '', ids: identifier.prefix ? [] : [identifier.lexeme], prefixes: identifier.prefix ? [identifier.lexeme] : [],
        weight: top * 1.2, isId: true,
      });
      // When the exact handle is nowhere, the words inside it are the next best thing.
      if (identifier.parts.length > 1) {
        units.push({ text: identifier.parts.join(' '), ids: [], prefixes: [], weight: top * 0.5, isId: false });
      }
    }
    return units.sort((a, b) => b.weight - a.weight).slice(0, 8);
  }

  private async titleLeg(q: Querier, spaceId: string, parsed: ParsedQuery, filters: string): Promise<TitleRow[]> {
    const text = parsed.plain.replace(/"/g, ' ').trim();
    if (text.length < 3) return [];
    const rows = await q.query<TitleRow>(
      'select entity_id::text, similarity, is_exact, is_contained from public.search_titles($1::uuid, $2, $3::jsonb, $4)',
      [spaceId, text, filters, 50],
    );
    return rows
      .map((row) => ({ ...row, similarity: asNumber(row.similarity) }))
      .filter((row) => row.is_exact || row.is_contained || row.similarity >= this.tuning.titleSimilarity);
  }

  private async vectorLeg(q: Querier, spaceId: string, vector: QueryVector, filters: string, fetch: number): Promise<NearestRow[]> {
    const rows = await q.query<NearestRow>(
      'select chunk_id::text, entity_id::text, ord, distance from public.search_nearest($1::uuid, $2, $3::real[], $4::jsonb, $5)',
      [spaceId, vector.modelId, vector.vector, filters, Math.min(fetch, 200)],
    );
    const near = rows.map((row) => ({ ...row, distance: asNumber(row.distance, 2), ord: asNumber(row.ord) }));
    const best = near[0];
    if (!best) return [];
    const floor = Math.max(vector.minSimilarity ?? 0, (1 - best.distance) - this.tuning.vectorMargin);
    return near.filter((row) => 1 - row.distance >= floor);
  }

  private async hydrate(
    q: Querier, spaceId: string, chunkIds: readonly string[], entityIds: readonly string[],
  ): Promise<{ entities: HydratedEntity[]; chunks: HydratedChunk[] }> {
    const rows = await q.query<{ doc: { entities?: HydratedEntity[]; chunks?: HydratedChunk[] } | null }>(
      'select public.search_hydrate($1::uuid, $2::bigint[], $3::uuid[]) as doc',
      [spaceId, [...chunkIds], [...entityIds]],
    );
    const doc = rows[0]?.doc ?? {};
    return {
      entities: doc.entities ?? [],
      chunks: (doc.chunks ?? []).map((chunk) => ({ ...chunk, chunkId: String(chunk.chunkId) })),
    };
  }

  // -------------------------------------------------------------------------
  // Ranking
  // -------------------------------------------------------------------------

  /** Reciprocal rank fusion over passages, then the best passage (plus a share of the second) per entity. */
  private fuse(lexical: readonly Passage[], nearest: readonly NearestRow[], titles: readonly TitleRow[]): Candidate[] {
    const { rrfK, lexicalWeight, vectorWeight, titleWeight, secondPassageShare } = this.tuning;
    const passages = new Map<string, Passage>();
    lexical.forEach((passage, rank) => {
      passages.set(passage.chunkId, { ...passage, matched: new Set(passage.matched), score: lexicalWeight / (rrfK + rank + 1) });
    });
    nearest.forEach((row, rank) => {
      const score = vectorWeight / (rrfK + rank + 1);
      const held = passages.get(row.chunk_id);
      if (held) {
        held.score += score;
        held.matched.add('semantic');
        held.solid = true;
      } else {
        passages.set(row.chunk_id, {
          chunkId: row.chunk_id, entityId: row.entity_id, score, matched: new Set<SearchMatch>(['semantic']), solid: true,
        });
      }
    });

    const byEntity = new Map<string, Passage[]>();
    for (const passage of passages.values()) {
      const list = byEntity.get(passage.entityId);
      if (list) list.push(passage); else byEntity.set(passage.entityId, [passage]);
    }
    const candidates = new Map<string, Candidate>();
    for (const [entityId, list] of byEntity) {
      list.sort((a, b) => b.score - a.score);
      const best = list[0]!;
      const matched = new Set<SearchMatch>();
      for (const passage of list) for (const m of passage.matched) matched.add(m);
      candidates.set(entityId, {
        entityId,
        score: best.score + (list[1]?.score ?? 0) * secondPassageShare,
        bestChunkId: best.chunkId,
        matched,
        solid: list.some((passage) => passage.solid),
        title: null,
        duplicates: 0,
      });
    }
    titles.forEach((row, rank) => {
      const score = titleWeight / (rrfK + rank + 1);
      const held = candidates.get(row.entity_id);
      if (held) {
        held.score += score;
        held.title = row;
        held.matched.add('title');
        held.solid = true;
      } else {
        candidates.set(row.entity_id, {
          entityId: row.entity_id, score, bestChunkId: null, matched: new Set<SearchMatch>(['title']),
          solid: true, title: row, duplicates: 0,
        });
      }
    });
    return [...candidates.values()].sort((a, b) => b.score - a.score || (a.entityId < b.entityId ? -1 : 1));
  }

  private applyPriors(ranked: readonly Ranked[]): Ranked[] {
    const t = this.tuning;
    const now = this.now();
    const out = ranked.map((item) => {
      let factor = t.kindWeights[item.entity.kind] ?? 1;
      if (item.title?.is_exact) factor *= t.exactTitle;
      else if (item.title?.is_contained) factor *= t.titleContains;
      if (item.matched.has('id') && item.solid) factor *= t.identifierMatch;
      if (item.entity.status === 'cancelled') factor *= t.cancelled;
      const ageDays = Math.max(0, (now - Date.parse(item.entity.updatedAt)) / 86_400_000);
      if (Number.isFinite(ageDays)) factor *= 1 + t.recencyBoost * Math.pow(0.5, ageDays / t.recencyHalfLifeDays);
      // A some-of-the-words hit never outranks a hit that holds them all.
      return { ...item, score: item.score * factor * (item.solid ? 1 : 0.5) };
    });
    return out.sort((a, b) => Number(b.solid) - Number(a.solid) || b.score - a.score || (a.entityId < b.entityId ? -1 : 1));
  }

  /** Several messages on one anchor fold into the best of them. */
  private rollUpMessages(ranked: readonly Ranked[]): Ranked[] {
    const groups = new Map<string, Ranked[]>();
    for (const item of ranked) {
      if (item.entity.kind !== 'message' || !item.entity.anchorId) continue;
      const list = groups.get(item.entity.anchorId);
      if (list) list.push(item); else groups.set(item.entity.anchorId, [item]);
    }
    const dropped = new Set<string>();
    const folded = new Map<string, number>();
    for (const list of groups.values()) {
      if (list.length < this.tuning.messageRollup) continue;
      const keep = list[0]!;
      folded.set(keep.entityId, list.length - 1);
      for (const other of list.slice(1)) dropped.add(other.entityId);
    }
    return ranked
      .filter((item) => !dropped.has(item.entityId))
      .map((item) => (folded.has(item.entityId) ? { ...item, duplicates: item.duplicates + folded.get(item.entityId)! } : item));
  }

  /** Entities of one kind with one title fold into the best of them. */
  private foldDuplicateTitles(ranked: readonly Ranked[]): Ranked[] {
    const first = new Map<string, Ranked>();
    const out: Ranked[] = [];
    for (const item of ranked) {
      const title = fold(item.entity.title);
      if (title.length === 0) {
        out.push(item);
        continue;
      }
      const key = `${item.entity.kind}\u0000${title}`;
      const held = first.get(key);
      if (held) {
        held.duplicates += 1 + item.duplicates;
        continue;
      }
      const copy = { ...item };
      first.set(key, copy);
      out.push(copy);
    }
    return out;
  }

  private normalise(ranked: readonly Ranked[]): number[] {
    const max = ranked.reduce((m, item) => Math.max(m, item.score), 0);
    return ranked.map((item) => (max > 0 ? item.score / max : 0));
  }

  /**
   * The order after a rerank. A cross-encoder judges how well a passage
   * answers a question; it knows nothing of titles, identifiers or recency.
   * So its relevance (0..1) is blended with the place the hit already had,
   * and a hit whose title is the query, or that holds the pasted identifier,
   * keeps its place at the top whatever the reranker thinks of its text.
   */
  private rerankOrder(head: readonly Ranked[], relevance: readonly number[]): { item: Ranked; value: number }[] {
    const max = head.reduce((m, item) => Math.max(m, item.score), 0);
    const weight = this.tuning.rerankWeight;
    return head
      .map((item, index) => {
        const prior = max > 0 ? item.score / max : 0;
        const pinned = item.title?.is_exact === true || (item.matched.has('id') && item.solid);
        const judged = Math.min(1, Math.max(0, relevance[index] ?? 0));
        return { item, index, pinned, prior, value: pinned ? 1 : weight * judged + (1 - weight) * prior };
      })
      // Pinned hits first, in the order they had; then by blended value; ties keep their order.
      .sort((a, b) => (Number(b.pinned) - Number(a.pinned))
        || (a.pinned ? b.prior - a.prior : b.value - a.value)
        || (a.index - b.index))
      .map(({ item, value }) => ({ item, value }));
  }

  /** After a rerank: the reranked head spans 0.5..1 by its blended value, the best at 1; the tail keeps its order below it. */
  private rerankedScores(values: readonly number[], tail: readonly Ranked[]): number[] {
    const max = values.reduce((m, value) => Math.max(m, value), 0);
    const head = values.map((value) => (max > 0 ? 0.5 + 0.5 * value / max : 1));
    const tailMax = tail.reduce((m, item) => Math.max(m, item.score), 0);
    return [...head, ...tail.map((item) => (tailMax > 0 ? 0.49 * item.score / tailMax : 0))];
  }

  private rerankText(item: Ranked): string {
    const where = [item.entity.title, item.chunk?.heading ?? ''].filter((part) => part.length > 0).join(' › ')
      || (item.entity.anchorTitle ? `message in ${item.entity.anchorTitle}` : item.entity.kind);
    return `${where}\n${collapseWhitespace(item.chunk?.body ?? item.entity.header).slice(0, 2_000)}`.trim();
  }

  private passesFilters(entity: HydratedEntity, query: SearchQuery): boolean {
    // The id short-circuit honours the cheap filters; scope filters fall through to the normal path.
    if (query.within || query.labels || query.author) return false;
    if (query.kinds && !query.kinds.includes(entity.kind as EntityKind)) return false;
    if (query.status && (entity.status === null || !query.status.includes(entity.status as StatusCategory))) return false;
    if (query.updatedAfter && Date.parse(entity.updatedAt) < Date.parse(query.updatedAfter)) return false;
    if (query.updatedBefore && Date.parse(entity.updatedAt) >= Date.parse(query.updatedBefore)) return false;
    return true;
  }

  // -------------------------------------------------------------------------
  // Shape
  // -------------------------------------------------------------------------

  private hitOf(item: Ranked, score: number, needles: readonly string[], snippetChars: number): SearchHit {
    const { entity, chunk } = item;
    const hit: SearchHit = {
      id: entity.id,
      kind: entity.kind as EntityKind,
      title: clip(entity.title, SEARCH_TITLE_CHARS),
      updatedAt: entity.updatedAt,
      score: Math.round(Math.max(0, Math.min(1, score)) * 100) / 100,
      matched: (['id', 'title', 'header', 'body', 'semantic'] as const).filter((m) => item.matched.has(m)),
    };
    if (snippetChars > 0) {
      const source = chunk && chunk.body.trim().length > 0 ? chunk.body : entity.header;
      const snippet = cutSnippet(source, needles, snippetChars);
      if (snippet.length > 0) hit.snippet = snippet;
    }
    const at = entity.kind === 'message' ? (entity.anchorTitle ?? '') : (chunk?.heading ?? '');
    if (at.length > 0) hit.at = clip(at, 120);
    if (entity.anchorId) hit.anchorId = entity.anchorId;
    if (entity.status) hit.status = entity.status as StatusCategory;
    if (item.duplicates > 0) hit.duplicates = item.duplicates;
    return hit;
  }

  /** Best first until the byte budget is spent; what did not fit is counted and continued by the cursor. */
  private shape(input: {
    items: SearchHit[]; more: boolean; offset: number; print: string; requested: number;
    mode: 'lexical' | 'hybrid'; reranked: boolean; index: SearchResult['index']; warnings: ResultWarning[];
  }): SearchResult {
    const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
    const result: SearchResult = {
      schemaVersion: SEARCH_SCHEMA_VERSION,
      mode: input.mode,
      reranked: input.reranked,
      items: [],
      // The longest cursor this response can carry, so the measured size is a ceiling.
      nextCursor: encodeCursor([input.print, SEARCH_MAX_RANK]),
      omitted: input.items.length,
      budget: { requested: input.requested, used: input.requested },
      index: input.index,
      ...(input.warnings.length > 0 ? { warnings: input.warnings } : {}),
    };
    let used = bytes(result);
    for (const [i, hit] of input.items.entries()) {
      let size = bytes(hit) + (i > 0 ? 1 : 0);
      if (used + size > input.requested && i === 0 && hit.snippet !== undefined) {
        // One hit that does not fit is a useless answer; shorten its snippet before giving up.
        const room = input.requested - used - (size - Buffer.byteLength(hit.snippet, 'utf8'));
        if (room >= 40) hit.snippet = clip(hit.snippet, Math.floor(room / 3));
        else delete hit.snippet;
        size = bytes(hit);
      }
      if (used + size > input.requested) break;
      result.items.push(hit);
      used += size;
    }
    if (result.items.length === 0 && input.items.length > 0) {
      throw new CollabError('context_budget_too_small', 'totalBytes is too small for one search result', {
        details: { requested: input.requested, needed: used + bytes(input.items[0]) },
      });
    }
    result.omitted = input.items.length - result.items.length;
    const next = input.offset + result.items.length;
    result.nextCursor = (result.omitted > 0 || input.more) && next < SEARCH_MAX_RANK
      ? encodeCursor([input.print, next])
      : null;
    result.budget = { requested: input.requested, used: 0 };
    result.budget.used = bytes(result);
    // `used` is counted with itself in place; one more pass settles a digit-count change.
    result.budget.used = bytes(result);
    return result;
  }
}
