/**
 * `search.query` — ranked full-text and semantic search across one Space
 * (docs/features/search/DESIGN.md §11).
 *
 * One operation, built for agents: a compact, byte-budgeted, ranked list where
 * each hit says what matched and where, so a caller can decide which entity to
 * read next without reading any of them.
 */
import { z } from 'zod';

import type { EntityId, EntityKind, ResultWarning, SpaceId, StatusCategory } from './contract.js';
import {
  CursorSchema, EntityIdSchema, EntityKindSchema, ResultWarningSchema, SpaceIdSchema, StatusCategorySchema,
} from './schemas.js';

export const SEARCH_SCHEMA_VERSION = 'tm8.search.v1' as const;

/** The longest query text. Longer text is refused, not clipped. */
export const SEARCH_MAX_QUERY_CHARS = 512;
export const SEARCH_DEFAULT_LIMIT = 8;
export const SEARCH_MAX_LIMIT = 50;
export const SEARCH_DEFAULT_SNIPPET_CHARS = 200;
export const SEARCH_MAX_SNIPPET_CHARS = 600;
export const SEARCH_DEFAULT_TOTAL_BYTES = 4_096;
export const SEARCH_MIN_TOTAL_BYTES = 1_024;
export const SEARCH_MAX_TOTAL_BYTES = 32_768;
/** Paging stops at this rank: past it, refine the query. */
export const SEARCH_MAX_RANK = 200;
/** A hit's title is clipped to this many characters. */
export const SEARCH_TITLE_CHARS = 80;

export type SearchMode = 'auto' | 'lexical';
export type SearchInclude = 'superseded' | 'duplicates';
/**
 * Why a hit is in the list. `id` is an exact identifier (an entity id or its
 * prefix, a commit hash, `#1618`, a path, a symbol name); `title`, `header`
 * and `body` are word matches in that part; `semantic` is a match by meaning,
 * possibly with no word in common.
 */
export type SearchMatch = 'id' | 'title' | 'header' | 'body' | 'semantic';

export interface SearchQuery {
  spaceId: SpaceId;
  /** 1..512 characters. `"quoted phrases"` and `-excluded` words are understood. */
  q: string;
  /** Default: every indexed kind. */
  kinds?: EntityKind[];
  status?: StatusCategory[];
  /** Label ids; a hit carries all of them. */
  labels?: EntityId[];
  /** The entity, its descendants, and messages anchored on them. */
  within?: EntityId;
  /** The member that created the entity. */
  author?: EntityId;
  /** ISO instants, compared with the entity's `updatedAt`. */
  updatedAfter?: string;
  updatedBefore?: string;
  /** `auto` uses the best ranking this node can run; `lexical` forces keyword-only. */
  mode?: SearchMode;
  /** Default true where a reranker is available. */
  rerank?: boolean;
  include?: SearchInclude[];
  /** Default 8, at most 50. */
  limit?: number;
  /** Default 200; 0 turns snippets off; at most 600. */
  snippetChars?: number;
  /** Default 4096; 1024..32768. Measured as minified DTO bytes. */
  totalBytes?: number;
  cursor?: string;
}

export interface SearchHit {
  id: EntityId;
  kind: EntityKind;
  /** Clipped to 80 characters. */
  title: string;
  /** The passage that matched, cut around the query's words. Plain text. */
  snippet?: string;
  /** Where in the entity: a heading path, or the anchor's title for a message. */
  at?: string;
  /** Messages only: the entity the message is on. */
  anchorId?: EntityId;
  status?: StatusCategory;
  updatedAt: string;
  /** 0..1 within this response, two decimals. Not comparable across responses. */
  score: number;
  matched: SearchMatch[];
  /** How many similar hits were folded into this one. */
  duplicates?: number;
}

export interface SearchResult {
  schemaVersion: typeof SEARCH_SCHEMA_VERSION;
  /** What ran: `hybrid` when the vector leg contributed, else `lexical`. */
  mode: 'lexical' | 'hybrid';
  reranked: boolean;
  items: SearchHit[];
  nextCursor: string | null;
  /** Hits on this page that the byte budget cut. `nextCursor` continues from the first of them. */
  omitted: number;
  budget: { requested: number; used: number };
  /**
   * Index health for this Space. `pending` is how many entities are not in the
   * index yet, or could not be read, so an empty result can be told apart from
   * "not indexed yet".
   * `vectorCoverage` is the share (0..1) of embeddable passages that have a vector.
   */
  index: { pending: number; vectorCoverage: number };
  /**
   * For example `corrected_terms`, `relaxed_to_any`, `vectors_warming`. `index_incomplete` says that older content
   * is not in the index yet, and `search_cut_short` that not every word was looked up in time: with either, a
   * missing hit is no sign that something does not exist.
   */
  warnings?: ResultWarning[];
}

const IsoInstantSchema = z.string().refine(
  (value) => /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?([Zz]|[+-]\d{2}:?\d{2})?)?$/.test(value) && !Number.isNaN(Date.parse(value)),
  { message: 'expected an ISO date or instant' },
);

function unique<T extends z.ZodTypeAny>(item: T, max: number) {
  return z.array(item).min(1).max(max).refine((values) => new Set(values).size === values.length, { message: 'values must be unique' });
}

export const SearchQuerySchema: z.ZodType<SearchQuery> = z.object({
  spaceId: SpaceIdSchema,
  q: z.string().max(SEARCH_MAX_QUERY_CHARS).refine((value) => value.trim().length > 0, { message: 'q must not be empty' }),
  kinds: unique(EntityKindSchema, 32).optional(),
  status: unique(StatusCategorySchema, 4).optional(),
  labels: unique(EntityIdSchema, 16).optional(),
  within: EntityIdSchema.optional(),
  author: EntityIdSchema.optional(),
  updatedAfter: IsoInstantSchema.optional(),
  updatedBefore: IsoInstantSchema.optional(),
  mode: z.enum(['auto', 'lexical']).optional(),
  rerank: z.boolean().optional(),
  include: unique(z.enum(['superseded', 'duplicates']), 2).optional(),
  limit: z.number().int().min(1).max(SEARCH_MAX_LIMIT).optional(),
  snippetChars: z.number().int().min(0).max(SEARCH_MAX_SNIPPET_CHARS).optional(),
  totalBytes: z.number().int().min(SEARCH_MIN_TOTAL_BYTES).max(SEARCH_MAX_TOTAL_BYTES).optional(),
  cursor: CursorSchema.optional(),
}).strict();

export const SearchHitSchema: z.ZodType<SearchHit> = z.object({
  id: EntityIdSchema,
  kind: EntityKindSchema,
  title: z.string(),
  snippet: z.string().optional(),
  at: z.string().optional(),
  anchorId: EntityIdSchema.optional(),
  status: StatusCategorySchema.optional(),
  updatedAt: z.string(),
  score: z.number().min(0).max(1),
  matched: z.array(z.enum(['id', 'title', 'header', 'body', 'semantic'])),
  duplicates: z.number().int().positive().optional(),
}).strict();

export const SearchResultSchema: z.ZodType<SearchResult> = z.object({
  schemaVersion: z.literal(SEARCH_SCHEMA_VERSION),
  mode: z.enum(['lexical', 'hybrid']),
  reranked: z.boolean(),
  items: z.array(SearchHitSchema),
  nextCursor: CursorSchema.nullable(),
  omitted: z.number().int().nonnegative(),
  budget: z.object({ requested: z.number().int().positive(), used: z.number().int().nonnegative() }).strict(),
  index: z.object({ pending: z.number().int().nonnegative(), vectorCoverage: z.number().min(0).max(1) }).strict(),
  warnings: z.array(ResultWarningSchema).min(1).optional(),
}).strict();
