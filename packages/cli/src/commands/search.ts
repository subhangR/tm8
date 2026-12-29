/**
 * `tm8 search query <text>` — ranked search across one Space (`search.query`,
 * docs/features/search/DESIGN.md §11 and §13.1).
 *
 * A READ BY GET. Every field travels in the query string, and the Server
 * refuses a repeated key, so each list (`kinds`, `status`, `labels`) is sent
 * as ONE comma-separated value. That is also what lets the call ride a space
 * link, which carries one value per query key.
 *
 * ONLY WHAT THE CALLER NAMED IS SENT. `SearchQuery` is `.strict()` and its
 * defaults (limit 8, 200-character snippets, a 4096-byte budget) are the
 * Server's. A default copied here would go stale the day the Server's moved,
 * and would turn "the caller did not ask" into a request that did.
 *
 * THE HUMAN VIEW IS TWO LINES PER HIT:
 *
 *   <id>  <kind>  <title> › <at>   <score>
 *       <snippet>
 *
 * The id is printed IN FULL. Ids are time-ordered, so entities written in the
 * same minute share their leading characters, and a prefix is not an argument
 * `tm8 entity get` accepts. Warnings go to stderr; `--format json` is the
 * contract DTO, warnings included.
 */
import {
  EntityKindSchema,
  SEARCH_MAX_LIMIT,
  SEARCH_MAX_QUERY_CHARS,
  SEARCH_MAX_SNIPPET_CHARS,
  SEARCH_MAX_TOTAL_BYTES,
  SEARCH_MIN_TOTAL_BYTES,
  normalizeKindAlias,
  type SearchHit,
  type SearchResult,
  type StatusCategory,
} from '@tm8/contract';

import { requireSpace } from '../context.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { refuseMutationId } from '../mutation.js';
import { clientFor, observedInvoke } from '../discovery/observe.js';
import { commandDiscovery } from '../discovery/operations.js';
import type { CommandContext, CommandModule } from '../run.js';
import { assertKnownOptions, warningLines } from './entity.js';
import { resolveLabelIds } from './label.js';

/** Exhaustive by type: a category added to the contract fails this build. */
const STATUS_CATEGORY: Record<StatusCategory, true> = {
  to_do: true,
  in_progress: true,
  done: true,
  cancelled: true,
};
const STATUS_CATEGORIES = Object.keys(STATUS_CATEGORY);

/**
 * A list flag, given once per value or as one comma-separated value; the two
 * spellings may be mixed. Duplicates collapse, because the Server refuses a
 * list that repeats a value.
 */
function listOption(cmd: CommandContext, name: string): string[] {
  const values = cmd.options
    .values(name)
    .flatMap((raw) => raw.split(','))
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return [...new Set(values)];
}

/**
 * An integer flag, range-checked here: the bounds are the contract's own
 * constants, so an out-of-range value is a typo that a round trip would only
 * answer with the same numbers.
 */
function rangedInteger(cmd: CommandContext, name: string, min: number, max: number): number | undefined {
  const value = cmd.options.integer(name);
  if (value === undefined) return undefined;
  if (value < min || value > max) {
    throw new CliError(`--${name} expects ${min}..${max}, got ${value}`, EXIT_USAGE);
  }
  return value;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

/**
 * `--after` / `--before`: a date (`2026-12-01`, read as the start of that day
 * in UTC) or an RFC 3339 instant with its offset. Either way an RFC 3339
 * instant in UTC is what is sent.
 *
 * An instant WITHOUT an offset is refused: it would be read in this host's
 * zone, which need not be the caller's. So is a date that does not exist
 * (`2026-02-30`), which `Date.parse` would otherwise roll into March.
 */
function instantOption(cmd: CommandContext, name: string): string | undefined {
  const raw = cmd.options.value(name);
  if (raw === undefined) return undefined;
  const refuse = (): never => {
    throw new CliError(
      `--${name} expects a date or an RFC 3339 instant with its offset, got ${JSON.stringify(raw)}`,
      EXIT_USAGE,
      { hint: `for example --${name} 2026-12-01 or --${name} 2026-12-01T09:00:00Z` },
    );
  };
  const dateOnly = DATE_ONLY.exec(raw);
  const match = dateOnly ?? INSTANT.exec(raw);
  if (!match) return refuse();
  const [year, month, day] = match.slice(1, 4).map(Number) as [number, number, number];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    return refuse();
  }
  const at = dateOnly ? calendar.getTime() : Date.parse(raw);
  if (Number.isNaN(at)) return refuse();
  return new Date(at).toISOString();
}

function kindsOption(cmd: CommandContext): string[] {
  const kinds = [...new Set(listOption(cmd, 'kind').map(normalizeKindAlias))];
  for (const kind of kinds) {
    if (EntityKindSchema.safeParse(kind).success) continue;
    throw new CliError(`--kind ${kind} is not a kind`, EXIT_USAGE, {
      hint: '`tm8 kind list` shows every kind',
    });
  }
  return kinds;
}

/**
 * `--status` here is the status CATEGORY, the four values every kind's
 * workflow maps onto. `tm8 entity query --status` filters the task work
 * status instead, so a value from that list is refused with both named.
 */
function statusOption(cmd: CommandContext): string[] {
  const status = listOption(cmd, 'status');
  for (const value of status) {
    if (STATUS_CATEGORIES.includes(value)) continue;
    throw new CliError(`--status ${value} is not a status category`, EXIT_USAGE, {
      hint: `one of: ${STATUS_CATEGORIES.join('|')}; the task work status is a filter of \`tm8 entity query --status\``,
    });
  }
  return status;
}

/** A newline or a run of spaces inside a field would break the two-line shape. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function hitLines(hit: SearchHit): string[] {
  let head = `${hit.id}  ${hit.kind}  ${oneLine(String(hit.title ?? ''))}`;
  if (typeof hit.duplicates === 'number' && hit.duplicates > 0) head += ` (+${hit.duplicates} similar)`;
  if (typeof hit.at === 'string' && hit.at.trim().length > 0) head += ` › ${oneLine(hit.at)}`;
  head += `   ${Number(hit.score).toFixed(2)}`;
  const lines = [head];
  if (typeof hit.snippet === 'string' && hit.snippet.trim().length > 0) lines.push(`    ${oneLine(hit.snippet)}`);
  return lines;
}

/**
 * The human view of a `SearchResult`. `mode`, `reranked`, `budget` and `index`
 * are left to `--format json`: they describe the run, not a hit that a
 * follow-up command takes.
 */
export function renderSearchResult(dto: SearchResult): string {
  const items = Array.isArray(dto?.items) ? dto.items : [];
  const lines = items.flatMap(hitLines);
  if (lines.length === 0) lines.push('no results');
  if (typeof dto?.omitted === 'number' && dto.omitted > 0) {
    lines.push(`omitted: ${dto.omitted} (over the byte budget; --cursor continues from the first of them)`);
  }
  if (typeof dto?.nextCursor === 'string' && dto.nextCursor.length > 0) {
    lines.push(`next-cursor: ${dto.nextCursor}`);
  }
  return lines.join('\n');
}

async function searchQuery(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('search query', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, [
    'kind', 'status', 'label', 'within', 'author', 'after', 'before',
    'limit', 'bytes', 'snippet', 'no-snippets', 'lexical', 'no-rerank', 'cursor',
  ]);

  const text = cmd.args.join(' ').trim();
  if (text === '') {
    const syntax = commandDiscovery(cmd.path)?.syntax;
    throw new CliError('tm8 search query requires the text to search for', EXIT_USAGE, {
      hint: syntax ? `syntax: ${syntax}` : 'run `tm8 help search query` for this command\'s contract',
    });
  }
  if (text.length > SEARCH_MAX_QUERY_CHARS) {
    throw new CliError(
      `the search text is ${text.length} characters; at most ${SEARCH_MAX_QUERY_CHARS} are accepted`,
      EXIT_USAGE,
      { hint: 'a long text is refused, not clipped: search for its distinctive words or a "quoted phrase"' },
    );
  }

  const kinds = kindsOption(cmd);
  const status = statusOption(cmd);
  const within = cmd.options.value('within');
  const author = cmd.options.value('author');
  const updatedAfter = instantOption(cmd, 'after');
  const updatedBefore = instantOption(cmd, 'before');
  const limit = rangedInteger(cmd, 'limit', 1, SEARCH_MAX_LIMIT);
  const totalBytes = rangedInteger(cmd, 'bytes', SEARCH_MIN_TOTAL_BYTES, SEARCH_MAX_TOTAL_BYTES);
  const noSnippets = cmd.options.bool('no-snippets');
  if (noSnippets && cmd.options.has('snippet')) {
    throw new CliError('--snippet and --no-snippets contradict each other; pass one', EXIT_USAGE);
  }
  const snippetChars = noSnippets ? 0 : rangedInteger(cmd, 'snippet', 0, SEARCH_MAX_SNIPPET_CHARS);
  const cursor = cmd.options.value('cursor');

  const spaceId = requireSpace(cmd.ctx);
  // Names resolve as they do for `entity query --label`: an id passes through,
  // a name costs one `labels.list`, and an archived label still filters.
  const labelRefs = cmd.options.values('label');
  const labels = labelRefs.length > 0
    ? [...new Set(await resolveLabelIds(cmd, labelRefs, { includeArchived: true }))]
    : [];

  const query: Record<string, string> = { spaceId, q: text };
  if (kinds.length > 0) query.kinds = kinds.join(',');
  if (status.length > 0) query.status = status.join(',');
  if (labels.length > 0) query.labels = labels.join(',');
  if (within !== undefined) query.within = within;
  if (author !== undefined) query.author = author;
  if (updatedAfter !== undefined) query.updatedAfter = updatedAfter;
  if (updatedBefore !== undefined) query.updatedBefore = updatedBefore;
  // Sent only when asked for: with neither key, the Server picks the best
  // ranking it can run and reranks where it is able to.
  if (cmd.options.bool('lexical')) query.mode = 'lexical';
  if (cmd.options.bool('no-rerank')) query.rerank = 'false';
  if (limit !== undefined) query.limit = String(limit);
  if (snippetChars !== undefined) query.snippetChars = String(snippetChars);
  if (totalBytes !== undefined) query.totalBytes = String(totalBytes);
  if (cursor !== undefined) query.cursor = cursor;

  const data = await observedInvoke<SearchResult>(clientFor(cmd.ctx), 'search.query', { query });
  cmd.out.data(data, renderSearchResult);

  // Structured output carries `warnings` and `index` in the DTO. The human
  // view keeps stdout to hits, so these two are said on stderr.
  if (cmd.out.format === 'human') {
    for (const line of warningLines(data)) cmd.out.warn(line);
    const pending = data?.index?.pending;
    if ((data?.items?.length ?? 0) === 0 && typeof pending === 'number' && pending > 0) {
      cmd.out.note(
        `${pending} ${pending === 1 ? 'entity is' : 'entities are'} waiting to be indexed and cannot match before that`,
      );
    }
  }
  return EXIT_OK;
}

export const SEARCH_COMMANDS: CommandModule[] = [
  { path: ['search', 'query'], run: searchQuery },
];
