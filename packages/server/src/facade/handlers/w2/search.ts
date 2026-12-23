/**
 * `search.query` — the one search operation (docs/features/search/DESIGN.md).
 *
 * `GET /v2/search`. Query-string only; list parameters are comma-separated
 * because a repeated key is `invalid_input` on this node. The handler parses,
 * builds the caller's claims and hands over to the engine: every permission
 * decision is made in SQL, under those claims.
 */
import { CollabError, SearchQuerySchema, type SearchQuery } from '@tm8/contract';

import type { OperationHandler, RequestContext } from '../../../http/types.js';
import { SearchEngine } from '../../../search/query.js';
import { claimsFor } from '../../context.js';
import type { FacadeDeps } from '../../deps.js';
import type { HandlerRegistry } from '../../registry.js';

const LIST_KEYS = ['kinds', 'status', 'labels', 'include'] as const;
const INTEGER_KEYS = ['limit', 'snippetChars', 'totalBytes'] as const;

/** `'50'` → `50`, `'abc'` → `NaN` so the schema rejects it rather than SQL. */
function integer(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return /^-?\d+$/.test(value) ? Number.parseInt(value, 10) : Number.NaN;
}

export function parseSearchQuery(query: URLSearchParams): SearchQuery {
  const raw: Record<string, unknown> = {};
  for (const key of new Set(query.keys())) {
    const values = query.getAll(key);
    if (values.length > 1) {
      throw new CollabError('invalid_input', `${key} must not be repeated; separate values with commas`);
    }
    raw[key] = values[0];
  }
  for (const key of LIST_KEYS) {
    if (typeof raw[key] === 'string') {
      raw[key] = (raw[key] as string).split(',').map((value) => value.trim()).filter((value) => value.length > 0);
    }
  }
  for (const key of INTEGER_KEYS) {
    if (key in raw) raw[key] = integer(raw[key]);
  }
  if (typeof raw['rerank'] === 'string') {
    raw['rerank'] = raw['rerank'] === 'true' ? true : raw['rerank'] === 'false' ? false : raw['rerank'];
  }
  const parsed = SearchQuerySchema.safeParse(raw);
  if (!parsed.success) {
    throw new CollabError('invalid_input', 'search query failed contract validation', {
      details: { issues: parsed.error.issues },
    });
  }
  return parsed.data;
}

export function searchQuery(deps: FacadeDeps, engine: SearchEngine): OperationHandler {
  return async (ctx: RequestContext) => {
    const owner = await deps.owner();
    const query = parseSearchQuery(ctx.query);
    return engine.search(claimsFor(owner, ctx), query);
  };
}

/** The search family's one registration seam. */
export function registerSearchHandlers(registry: HandlerRegistry, deps: FacadeDeps): void {
  const engine = new SearchEngine({ db: deps.db, ...(deps.search ? { capabilities: deps.search } : {}) });
  registry.registerAll({ 'search.query': searchQuery(deps, engine) });
}
