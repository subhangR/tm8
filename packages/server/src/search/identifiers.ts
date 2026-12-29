/**
 * Search v1 — identifiers (DESIGN.md §5.2).
 *
 * Agents search for exact handles as often as for words: entity ids and their
 * 8-character prefixes, commit hashes, `#1618`, file paths, `search.query`,
 * `snake_case`, `camelCase`. Postgres's default text parser splits or mangles
 * many of these, so the indexer extracts them with fixed patterns and adds each
 * one to the tsvector as an exact lexeme. The query parser runs the SAME
 * extraction, which is what makes an exact handle match exactly.
 *
 * Pure and deterministic: no I/O, no model.
 */

export type IdentifierKind = 'uuid' | 'hex' | 'number' | 'key' | 'path' | 'file' | 'dotted' | 'snake' | 'camel';

export interface Identifier {
  /** The exact lexeme, lowercased. */
  readonly lexeme: string;
  readonly kind: IdentifierKind;
  /** The identifier as written. */
  readonly raw: string;
  /** Start offset in the scanned text. */
  readonly index: number;
  /**
   * The words inside the identifier (`search.query` → `search`, `query`).
   * Added to the index as lexemes too, and used by the query as the looser
   * alternative when the exact handle does not occur anywhere.
   */
  readonly parts: readonly string[];
}

/** A lexeme longer than this is not a handle anybody types. */
const MAX_LEXEME = 200;

/**
 * An unbroken run longer than this holds no handle either: it is a ruler of
 * dashes, a key, an encoded file. It is taken out before the patterns run,
 * because they look at a run again from each of its characters: a document full
 * of dashes took seconds, in which the server did nothing else.
 */
const LONG_RUN = /(?<![\w.@~/-])[\w.@~/-]{401,}/g;

const PATTERNS: ReadonlyArray<readonly [IdentifierKind, RegExp]> = [
  ['uuid', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi],
  // A commit hash or id prefix: 7 to 40 hex characters with at least one digit
  // and one letter, so plain words ("defaced") and plain numbers stay words.
  ['hex', /\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gi],
  ['number', /(?<![\w&#])#\d{1,9}\b/g],
  // A tracker key or error code as written in capitals: `SUP-2291`, `E2E-14`.
  // Postgres reads the `-2291` as a negative number, so the pair is kept whole here.
  ['key', /\b[A-Z][A-Z0-9]{1,9}-\d{1,9}\b/g],
  ['path', /(?<![\w@:])(?:[\w.@~-]+\/)+[\w.@-]*\w/g],
  ['dotted', /\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+\b/g],
  // What `dotted` does not cover: names with a hyphen or a leading digit.
  ['file', /\b\w[\w-]*(?:\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{0,7}\b/g],
  ['snake', /\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+\b/g],
  ['camel', /\b[a-z][a-z0-9]*(?:[A-Z][a-z0-9]+)+\b|\b(?:[A-Z][a-z0-9]+){2,}\b/g],
];

/** `searchQuery` → `search`, `query`; `HTTPServer` is left whole. */
function camelParts(token: string): string[] {
  return token
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(' ')
    .map((part) => part.toLowerCase())
    .filter((part) => part.length > 1);
}

function partsOf(kind: IdentifierKind, raw: string): string[] {
  switch (kind) {
    case 'uuid':
      // The first group is what people paste as a short id.
      return [raw.slice(0, 8).toLowerCase()];
    case 'hex':
      return [];
    case 'number':
      return [raw.slice(1)];
    case 'key':
      return raw.toLowerCase().split('-').filter((part) => part.length > 1);
    case 'path': {
      const segments = raw.split('/').filter((segment) => segment.length > 0);
      const base = segments[segments.length - 1];
      const out = base ? [base.toLowerCase()] : [];
      for (const segment of segments) {
        for (const word of segment.split(/[^A-Za-z0-9]+/)) {
          if (word.length > 1) out.push(word.toLowerCase());
        }
      }
      return out;
    }
    case 'file':
    case 'dotted':
    case 'snake':
      return raw
        .split(/[^A-Za-z0-9]+/)
        .flatMap((word) => (/[a-z][A-Z]/.test(word) ? [word.toLowerCase(), ...camelParts(word)] : [word.toLowerCase()]))
        .filter((word) => word.length > 1);
    case 'camel':
      return camelParts(raw);
  }
}

/**
 * Every identifier in `text`, in order of appearance. The same span can yield
 * more than one (a path is also a file name); duplicates by lexeme are dropped.
 */
export function extractIdentifiers(text: string, limit = 400): Identifier[] {
  const found: Identifier[] = [];
  const seen = new Set<string>();
  // Blanks of the same length: `index` still counts in the text as given.
  const scanned = text.replace(LONG_RUN, (run) => ' '.repeat(run.length));
  for (const [kind, pattern] of PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of scanned.matchAll(pattern)) {
      const raw = match[0];
      const lexeme = raw.toLowerCase();
      if (lexeme.length > MAX_LEXEME || seen.has(lexeme)) continue;
      // "e.g" and "i.e" are not file names.
      if (kind === 'file' || kind === 'dotted') {
        if (/^(?:e\.g|i\.e|etc\.[a-z]+|vs\.[a-z]+)$/i.test(raw)) continue;
        if (raw.length < 4) continue;
        // "…ends one.Sentence two" is a missing space, not a name.
        if (/^[a-z]+\.[A-Z][a-z]+$/.test(raw)) continue;
      }
      seen.add(lexeme);
      found.push({ lexeme, kind, raw, index: match.index ?? 0, parts: partsOf(kind, raw) });
    }
  }
  found.sort((a, b) => a.index - b.index || a.lexeme.localeCompare(b.lexeme));
  return found.length > limit ? found.slice(0, limit) : found;
}

/**
 * The lexemes to store for a text: each identifier whole, plus its parts.
 * Order is stable (appearance, then parts) so the same text always yields the
 * same list — the chunk hash depends on it only through the text itself.
 */
export function identifierLexemes(text: string, limit = 400): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (lexeme: string): void => {
    if (lexeme.length === 0 || lexeme.length > MAX_LEXEME || seen.has(lexeme)) return;
    seen.add(lexeme);
    out.push(lexeme);
  };
  for (const identifier of extractIdentifiers(text, limit)) {
    push(identifier.lexeme);
    for (const part of identifier.parts) push(part);
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

const FULL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the whole string is one entity id. */
export function isEntityId(text: string): boolean {
  return FULL_UUID.test(text.trim());
}
