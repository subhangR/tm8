/**
 * Search v1 — query parsing (DESIGN.md §10.1).
 *
 * Turns what a caller typed into the parts the legs need: plain words, quoted
 * phrases, excluded words, and exact identifiers. Deterministic; no model.
 *
 * The query text is never handed to Postgres as query syntax. Words reach
 * `websearch_to_tsquery` stripped to letters and digits, phrases reach it
 * quoted, and identifiers travel as bound lexemes.
 */
import { extractIdentifiers, isEntityId, type IdentifierKind } from './identifiers.js';

export interface QueryIdentifier {
  /** The exact lexeme the index holds. */
  readonly lexeme: string;
  readonly kind: IdentifierKind;
  readonly raw: string;
  /** Match by lexeme prefix: a shortened hash or id still finds the whole one. */
  readonly prefix: boolean;
  /** The words inside it, used when the exact handle is nowhere. */
  readonly parts: readonly string[];
}

export interface ParsedQuery {
  /** Whitespace-normalised input. */
  readonly normalized: string;
  /** Positive plain words, lowercased, in order, without repeats. */
  readonly terms: readonly string[];
  readonly phrases: readonly string[];
  /** Words or phrases a hit must not hold. */
  readonly excluded: readonly string[];
  readonly identifiers: readonly QueryIdentifier[];
  /** Set when the whole query is one entity id. */
  readonly entityId: string | null;
  /** Every token is an exact handle: an exact-match question, not a topical one. */
  readonly identifierOnly: boolean;
  /** The positive part as text, for the title leg, the embedder and the reranker. */
  readonly plain: string;
  /** True when there is nothing positive to search for. */
  readonly empty: boolean;
}

/** Most words one query contributes; the rest are ignored. */
export const MAX_QUERY_TERMS = 24;

const EDGE_PUNCTUATION = /^[\s"'`“”‘’([{<,;:!?]+|[\s"'`“”‘’)\]}>,;:!?.]+$/g;
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
/** Handles that are exact-match questions on their own. A lone CamelCase word is still a word. */
const EXACT_KINDS: ReadonlySet<IdentifierKind> = new Set(['uuid', 'hex', 'number', 'key', 'path', 'file', 'dotted', 'snake']);

/**
 * The words Postgres's English dictionary drops. A question typed in full
 * ("how many runners do we have") is mostly these; when not every word can be
 * matched they must not outvote the two words that carry the question.
 */
const STOP_WORDS: ReadonlySet<string> = new Set((
  'i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers herself '
  + 'it its itself they them their theirs themselves what which who whom this that these those am is are was were be '
  + 'been being have has had having do does did doing a an the and but if or because as until while of at by for with '
  + 'about against between into through during before after above below to from up down in out on off over under again '
  + 'further then once here there when where why how all any both each few more most other some such no nor not only '
  + 'own same so than too very s t can will just don should now'
).split(' '));

export function isStopWord(word: string): boolean {
  return STOP_WORDS.has(word.toLowerCase());
}

function wholeIdentifier(token: string): QueryIdentifier | null {
  const found = extractIdentifiers(token, 8).filter((id) => id.index === 0 && id.raw.length === token.length);
  const first = found[0];
  if (!first) return null;
  return {
    lexeme: first.lexeme,
    kind: first.kind,
    raw: first.raw,
    prefix: first.kind === 'hex',
    parts: first.parts.filter((part) => part !== first.lexeme),
  };
}

function words(text: string): string[] {
  return [...text.toLowerCase().matchAll(WORD)].map((match) => match[0].replace(/['’]/g, "'"));
}

export function parseQuery(input: string): ParsedQuery {
  const normalized = input.normalize('NFC').replace(/\s+/g, ' ').trim();
  const terms: string[] = [];
  const phrases: string[] = [];
  const excluded: string[] = [];
  const identifiers: QueryIdentifier[] = [];
  const plain: string[] = [];
  const seenTerms = new Set<string>();
  const seenIds = new Set<string>();

  const addTerm = (term: string): void => {
    if (term === 'or' || term === 'and' || term.length === 0 || seenTerms.has(term)) return;
    if (seenTerms.size >= MAX_QUERY_TERMS) return;
    seenTerms.add(term);
    terms.push(term);
  };

  if (isEntityId(normalized)) {
    const id = normalized.toLowerCase();
    return {
      normalized, terms: [], phrases: [], excluded: [],
      identifiers: [{ lexeme: id, kind: 'uuid', raw: normalized, prefix: false, parts: [id.slice(0, 8)] }],
      entityId: id, identifierOnly: true, plain: normalized, empty: false,
    };
  }

  // An unbalanced quote is punctuation, not the start of a phrase.
  const balanced = (normalized.match(/"/g)?.length ?? 0) % 2 === 0 ? normalized : normalized.replace(/"/g, ' ');
  for (const match of balanced.matchAll(/(-?)"([^"]*)"|(\S+)/g)) {
    if (match[2] !== undefined) {
      const phraseWords = words(match[2]);
      if (phraseWords.length === 0) continue;
      const phrase = phraseWords.join(' ');
      if (match[1] === '-') {
        excluded.push(phrase);
      } else if (phraseWords.length === 1) {
        addTerm(phrase);
        plain.push(phrase);
      } else {
        if (!phrases.includes(phrase)) phrases.push(phrase);
        plain.push(match[2].trim());
      }
      continue;
    }

    let token = match[3] ?? '';
    const negative = token.length > 1 && token.startsWith('-') && /[\p{L}\p{N}]/u.test(token[1] ?? '');
    if (negative) token = token.slice(1);
    token = token.replace(EDGE_PUNCTUATION, '');
    if (token.length === 0) continue;

    if (negative) {
      const negated = words(token).join(' ');
      if (negated.length > 0) excluded.push(negated);
      continue;
    }

    plain.push(token);
    const identifier = wholeIdentifier(token);
    if (identifier) {
      if (!seenIds.has(identifier.lexeme)) {
        seenIds.add(identifier.lexeme);
        identifiers.push(identifier);
      }
      continue;
    }
    for (const word of words(token)) addTerm(word);
  }

  const identifierOnly = identifiers.length > 0 && terms.length === 0 && phrases.length === 0
    && identifiers.every((id) => EXACT_KINDS.has(id.kind));
  return {
    normalized,
    terms,
    phrases,
    excluded: [...new Set(excluded)].slice(0, 8),
    identifiers: identifiers.slice(0, 8),
    entityId: null,
    identifierOnly,
    plain: plain.join(' '),
    empty: terms.length === 0 && phrases.length === 0 && identifiers.length === 0,
  };
}

/** The positive words and phrases as websearch text: words ANDed, phrases quoted. */
export function strictText(terms: readonly string[], phrases: readonly string[]): string {
  return [...terms, ...phrases.map((phrase) => `"${phrase}"`)].join(' ');
}

/**
 * The strings to look for when cutting a snippet: the query's own words, the
 * words inside its phrases and identifiers, and any corrections that were
 * searched instead.
 */
export function needlesOf(parsed: ParsedQuery, extra: readonly string[] = []): string[] {
  const out = new Set<string>();
  for (const term of parsed.terms) out.add(term);
  for (const phrase of parsed.phrases) for (const word of phrase.split(' ')) out.add(word);
  for (const identifier of parsed.identifiers) {
    out.add(identifier.raw.toLowerCase());
    for (const part of identifier.parts) out.add(part);
  }
  for (const word of extra) out.add(word.toLowerCase());
  return [...out].filter((needle) => needle.length > 1);
}
