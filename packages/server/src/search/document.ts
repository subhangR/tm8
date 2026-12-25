/**
 * Search v1 — from an entity's source text to the rows the index stores
 * (DESIGN.md §5 to §7).
 *
 * `public.search_claim` hands the indexer one JSON source per entity; this
 * turns it into the document `public.search_apply` takes. Pure and
 * deterministic: no clock, no database, no model.
 *
 * The hashes are what make re-indexing cheap. A document whose hash is
 * unchanged is not rewritten at all, and a passage whose hash is unchanged
 * keeps its row and its vector while its neighbours are replaced.
 */
import { createHash } from 'node:crypto';

import { CHUNKER_VERSION, chunkText, type ChunkOptions, type TextFormat } from './chunk.js';
import { identifierLexemes } from './identifiers.js';

/** What `internal.search_source` returns for one entity. */
export interface SearchSource {
  readonly kind: string;
  readonly spaceId: string;
  readonly version: number;
  readonly title: string;
  readonly header: string;
  readonly body: string;
  readonly format: TextFormat;
  readonly anchorId: string | null;
  readonly anchorTitle: string | null;
}

export interface IndexedChunk {
  readonly ord: number;
  readonly hash: string;
  readonly heading: string;
  readonly body: string;
  readonly embed: boolean;
  readonly ids: string[];
}

export interface IndexedDocument {
  readonly version: number;
  readonly hash: string;
  readonly title: string;
  readonly header: string;
  readonly titleIds: string[];
  readonly anchorId: string | null;
  readonly chunks: IndexedChunk[];
}

/** Titles and headers are clipped; a pasted wall of text is not a title. */
const MAX_TITLE = 300;
const MAX_HEADER = 600;
/** Text beyond this is not read; the chunk cap would drop it anyway. */
const MAX_BODY = 1_000_000;
/** Identifier lexemes kept per passage and per title. */
const MAX_PASSAGE_IDS = 120;
const MAX_TITLE_IDS = 40;
/** A passage with less text than this says too little to embed. */
const MIN_EMBED_CHARS = 24;
/** Kinds that are a name and little else: found by keyword, not by meaning. */
const NO_EMBED_KINDS: ReadonlySet<string> = new Set(['member', 'team_member', 'label']);

function sha256(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max).trimEnd() : text;
}

/** Narrow the JSON a claim returned. Unknown shapes become an empty source. */
export function parseSource(raw: unknown): SearchSource | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['kind'] !== 'string' || typeof r['spaceId'] !== 'string') return null;
  const version = Number(r['version']);
  return {
    kind: r['kind'],
    spaceId: r['spaceId'],
    version: Number.isInteger(version) && version > 0 ? version : 1,
    title: typeof r['title'] === 'string' ? r['title'] : '',
    header: typeof r['header'] === 'string' ? r['header'] : '',
    body: typeof r['body'] === 'string' ? r['body'] : '',
    format: r['format'] === 'markdown' ? 'markdown' : 'text',
    anchorId: typeof r['anchorId'] === 'string' && r['anchorId'].length > 0 ? r['anchorId'] : null,
    anchorTitle: typeof r['anchorTitle'] === 'string' && r['anchorTitle'].length > 0 ? r['anchorTitle'] : null,
  };
}

/**
 * The text an embedding model reads for one passage (§7): the kind, the title
 * and the heading path in front of the body, so a passage that says "it widens
 * every ten seconds" is embedded knowing what "it" is.
 */
export function embeddingText(input: {
  kind: string;
  title: string;
  heading: string;
  body: string;
  anchorTitle?: string | null;
}): string {
  if (input.kind === 'message') {
    const where = input.anchorTitle ? `message in ${input.anchorTitle}` : 'message';
    return `${where}\n${input.body}`.trim();
  }
  const path = [input.title, input.heading].filter((part) => part.length > 0).join(' › ');
  return `${input.kind}: ${path}\n${input.body}`.trim();
}

function ownIds(entityId: string | undefined): string[] {
  if (!entityId) return [];
  const id = entityId.toLowerCase();
  // tm8 ids are time-ordered, so everything written in the same minute shares
  // a prefix. The last group is the part that tells two entities apart.
  const tail = id.slice(id.lastIndexOf('-') + 1);
  return tail.length >= 8 && tail !== id ? [id, tail] : [id];
}

export interface DocumentOptions extends ChunkOptions {
  /**
   * The entity's own id. It and its last group become title-weight identifiers,
   * so an id pasted into a longer question, or the tail of one, finds the entity.
   */
  entityId?: string;
}

export function buildDocument(source: SearchSource, options: DocumentOptions = {}): IndexedDocument {
  const title = clean(source.title, MAX_TITLE);
  const header = clean(source.header, MAX_HEADER);
  const anchorTitle = clean(source.anchorTitle ?? '', MAX_TITLE);
  const body = source.body.length > MAX_BODY ? source.body.slice(0, MAX_BODY) : source.body;
  const embeddable = !NO_EMBED_KINDS.has(source.kind);

  const passages = chunkText(body, source.format, options);
  // An entity with a title and no body is still one row: the title and header
  // live in every passage's tsvector, so there has to be a passage.
  if (passages.length === 0) passages.push({ ord: 0, heading: '', body: '' });

  const seen = new Map<string, number>();
  const chunks: IndexedChunk[] = passages.map((passage) => {
    const base = sha256([CHUNKER_VERSION, source.kind, title, header, anchorTitle, passage.heading, passage.body]);
    // Two identical passages in one document are two rows; the index is keyed
    // on (entity, hash), so the repeat carries its count.
    const repeat = seen.get(base) ?? 0;
    seen.set(base, repeat + 1);
    const hash = repeat === 0 ? base : sha256([base, repeat]);
    const text = `${passage.heading}\n${passage.body}`;
    return {
      ord: passage.ord,
      hash,
      heading: passage.heading,
      body: passage.body,
      embed: embeddable && (title.length + passage.heading.length + passage.body.trim().length) >= MIN_EMBED_CHARS,
      ids: identifierLexemes(text, MAX_PASSAGE_IDS),
    };
  });

  return {
    version: source.version,
    hash: sha256([CHUNKER_VERSION, source.kind, title, header, source.anchorId, anchorTitle, chunks.map((chunk) => chunk.hash)]),
    title,
    header,
    titleIds: [...new Set([...ownIds(options.entityId), ...identifierLexemes(`${title} ${header}`, MAX_TITLE_IDS)])],
    anchorId: source.anchorId,
    chunks,
  };
}
