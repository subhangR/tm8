/**
 * Search v1 — chunking (DESIGN.md §7).
 *
 * Cuts an entity's text into passages a keyword match can point at and an
 * embedding model can represent. Deterministic and pure: the same text always
 * yields the same passages, which is what lets the indexer keep an unchanged
 * passage (and its vector) when a long document is edited in one place.
 *
 * Split points, in order of preference: markdown headings, blank lines, list
 * items, sentence ends, then a hard cut. A fenced code block is kept whole when
 * it fits. No model is involved.
 */

/** Part of every content hash: bump it and every entity re-indexes lazily. */
export const CHUNKER_VERSION = 1;

export interface ChunkOptions {
  /** Preferred passage size in characters (about 300 tokens). */
  readonly target?: number;
  /** No passage is longer than this. */
  readonly max?: number;
  /** A passage shorter than this absorbs what follows when it fits. */
  readonly min?: number;
  /** Carried over when a paragraph had to be cut mid-way. */
  readonly overlap?: number;
  /** Per-entity cap; text beyond it is not indexed. */
  readonly maxChunks?: number;
}

export interface TextChunk {
  readonly ord: number;
  /** The headings above the passage, `Design › Matchmaking`, or ''. */
  readonly heading: string;
  readonly body: string;
}

export type TextFormat = 'markdown' | 'text';

const DEFAULTS = { target: 1200, max: 2000, min: 200, overlap: 150, maxChunks: 400 } as const;

interface Block {
  readonly type: 'heading' | 'text' | 'code';
  readonly text: string;
  /** For a heading block: the full path including itself. */
  readonly path: string;
}

const FENCE = /^\s{0,3}(```|~~~)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** A longer line that begins with `#` is text. */
const MAX_HEADING = 300;

/**
 * `## Rating bands ##` is level 2, "Rating bands"; null for a line that is no
 * heading.
 *
 * Read step by step, not with one pattern for the whole line. In such a pattern
 * the title, the spaces and the closing marks can share the same characters in
 * very many ways: one line of `# a`, 4,000 spaces and an `x` took half a minute,
 * and the server does nothing else while a text is cut.
 */
function headingOf(line: string): { level: number; title: string } | null {
  const marks = /^\s{0,3}(#{1,6})(?=\s)/.exec(line);
  if (!marks) return null;
  const rest = line.slice(marks[0].length).trim();
  let end = rest.length;
  while (end > 0 && rest[end - 1] === '#') end -= 1;
  const title = rest.slice(0, end).trimEnd();
  return title.length > MAX_HEADING ? null : { level: marks[1]!.length, title };
}

function parseBlocks(text: string, format: TextFormat): Block[] {
  const blocks: Block[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  let fence = '';
  /** The headings above the next block. One text for all blocks under them, not one for each. */
  let path = '';

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    const body = paragraph.join('\n').trim();
    if (body.length > 0) blocks.push({ type: 'text', text: body, path });
    paragraph = [];
  };

  for (const line of text.split('\n')) {
    if (code !== null) {
      code.push(line);
      if (line.trimStart().startsWith(fence)) {
        blocks.push({ type: 'code', text: code.join('\n'), path });
        code = null;
      }
      continue;
    }
    if (format === 'markdown') {
      const fenceMatch = FENCE.exec(line);
      if (fenceMatch) {
        flushParagraph();
        fence = fenceMatch[1] ?? '```';
        code = [line];
        continue;
      }
      const heading = headingOf(line);
      if (heading) {
        flushParagraph();
        const { level, title } = heading;
        while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) stack.pop();
        if (title.length > 0) stack.push({ level, text: title });
        path = stack.map((entry) => entry.text).join(' › ');
        blocks.push({ type: 'heading', text: title, path });
        continue;
      }
    }
    if (line.trim().length === 0) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.trimEnd());
  }
  // An unterminated fence is still text.
  if (code !== null) blocks.push({ type: 'code', text: code.join('\n'), path });
  flushParagraph();
  return blocks;
}

/**
 * A heading with nothing under it is text itself: a message that says only
 * `# Deploy is done`, or an outline. A heading is stored with the passage below
 * it, so without this its words would be nowhere.
 */
function keepBareHeadings(blocks: readonly Block[]): Block[] {
  return blocks.map((block, index) => {
    if (block.type !== 'heading' || block.text.length === 0) return block;
    const next = blocks[index + 1];
    if (next && (next.type !== 'heading' || next.path.startsWith(`${block.path} › `))) return block;
    return { type: 'text', text: block.text, path: block.path.slice(0, Math.max(0, block.path.length - block.text.length - 3)) };
  });
}

/** Greedy pack: units joined with `joiner`, each group at most `target` long. */
function pack(units: readonly string[], joiner: string, target: number): string[] {
  const groups: string[] = [];
  let current = '';
  for (const unit of units) {
    if (current.length === 0) {
      current = unit;
    } else if (current.length + joiner.length + unit.length <= target) {
      current += joiner + unit;
    } else {
      groups.push(current);
      current = unit;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/** Cut at the last whitespace before `limit`, or exactly at `limit`. */
function hardCut(text: string, limit: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let at = rest.lastIndexOf(' ', limit);
    const newline = rest.lastIndexOf('\n', limit);
    if (newline > at) at = newline;
    if (at < limit * 0.5) at = limit;
    pieces.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest.length > 0) pieces.push(rest);
  return pieces;
}

/** The tail of `text` to repeat at the head of the next piece, on a word boundary. */
function overlapTail(text: string, overlap: number): string {
  if (overlap <= 0 || text.length <= overlap) return '';
  const tail = text.slice(text.length - overlap);
  const space = tail.search(/\s/);
  return (space >= 0 ? tail.slice(space + 1) : tail).trim();
}

/** Split one block that is longer than `max`. */
function splitLong(block: Block, target: number, max: number, overlap: number): string[] {
  if (block.type === 'code') {
    // Code: line groups, no overlap (a repeated line reads as a duplicate).
    return pack(block.text.split('\n').flatMap((line) => hardCut(line, max)), '\n', target);
  }

  // List items first: each item is a natural unit and needs no overlap.
  const lines = block.text.split('\n');
  const items: string[] = [];
  for (const line of lines) {
    if (LIST_ITEM.test(line) || items.length === 0) items.push(line);
    else items[items.length - 1] += `\n${line}`;
  }
  if (items.length > 1 && items.every((item) => item.length <= max)) {
    return pack(items, '\n', target);
  }

  // Sentences, then a hard cut for a sentence that is itself too long. These
  // cuts fall inside a paragraph, so each piece carries the tail of the last.
  const sentences = block.text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'([])|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)
    .flatMap((sentence) => hardCut(sentence, target));
  const pieces = pack(sentences, ' ', target);
  return pieces.map((piece, index) => {
    if (index === 0) return piece;
    const tail = overlapTail(pieces[index - 1] ?? '', overlap);
    return tail.length > 0 && tail.length + 1 + piece.length <= max ? `${tail} ${piece}` : piece;
  });
}

/**
 * Cut `text` into passages. Returns `[]` for empty text; the caller decides
 * what an entity with a title and no body looks like.
 */
export function chunkText(text: string, format: TextFormat = 'text', options: ChunkOptions = {}): TextChunk[] {
  const target = options.target ?? DEFAULTS.target;
  const max = Math.max(options.max ?? DEFAULTS.max, target);
  const min = Math.min(options.min ?? DEFAULTS.min, target);
  const overlap = options.overlap ?? DEFAULTS.overlap;
  const maxChunks = options.maxChunks ?? DEFAULTS.maxChunks;

  const normalised = text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  if (normalised.length === 0) return [];

  const chunks: Array<{ heading: string; body: string }> = [];
  let heading = '';
  let parts: string[] = [];
  let length = 0;

  const flush = (): void => {
    if (parts.length === 0) return;
    chunks.push({ heading, body: parts.join('\n\n') });
    parts = [];
    length = 0;
  };
  const add = (piece: string): void => {
    length += (parts.length > 0 ? 2 : 0) + piece.length;
    parts.push(piece);
  };

  for (const block of keepBareHeadings(parseBlocks(normalised, format))) {
    if (block.type === 'heading') {
      if (length >= min) {
        flush();
        heading = block.path;
      } else if (length === 0) {
        heading = block.path;
      } else if (block.text.length > 0) {
        // A short passage keeps going under its first heading; the next
        // heading's words stay searchable as a line of the passage.
        add(block.text);
      }
      continue;
    }

    if (block.text.length > max) {
      flush();
      if (heading.length === 0) heading = block.path;
      const pieces = splitLong(block, target, max, overlap);
      pieces.forEach((piece, index) => {
        add(piece);
        if (index < pieces.length - 1) flush();
      });
      continue;
    }

    const joined = length + (parts.length > 0 ? 2 : 0) + block.text.length;
    if (parts.length === 0 || joined <= target || (length < min && joined <= max)) {
      if (parts.length === 0 && heading.length === 0) heading = block.path;
      add(block.text);
    } else {
      flush();
      heading = block.path;
      add(block.text);
    }
  }
  flush();

  return chunks.slice(0, maxChunks).map((chunk, ord) => ({ ord, heading: chunk.heading, body: chunk.body }));
}
