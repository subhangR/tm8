/**
 * Search v1 — snippets (DESIGN.md §10.8).
 *
 * The window of a passage that holds the most of the query's words, cut on
 * word boundaries, as plain text. No markup: a snippet is for an agent to read
 * and decide on, and every character of it costs context.
 */

const ELLIPSIS = '…';

/** A light stem so "bands" finds "band" and "matching" finds "matched". */
function stem(needle: string): string {
  const cut = needle.replace(/(?:ing|ed|es|s)$/u, '');
  return cut.length >= 4 ? cut : needle;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Clip to `max` characters on a word boundary, with an ellipsis when cut. */
export function clip(text: string, max: number): string {
  const flat = collapseWhitespace(text);
  if (flat.length <= max) return flat;
  const hard = flat.slice(0, Math.max(1, max - 1));
  const space = hard.lastIndexOf(' ');
  return `${(space > max * 0.6 ? hard.slice(0, space) : hard).trimEnd()}${ELLIPSIS}`;
}

interface Occurrence { at: number; needle: number }

function occurrences(text: string, needles: readonly string[]): Occurrence[] {
  const found: Occurrence[] = [];
  needles.forEach((needle, index) => {
    if (needle.length < 2) return;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(stem(needle))}`, 'giu');
    let hits = 0;
    for (const match of text.matchAll(pattern)) {
      found.push({ at: match.index ?? 0, needle: index });
      hits += 1;
      if (hits >= 200) break;
    }
  });
  return found.sort((a, b) => a.at - b.at);
}

/**
 * The best `max` characters of `body` for `needles`. Returns '' when `max` is
 * 0 or the passage is empty. With no needle in the text (a match by meaning),
 * the snippet is the start of the passage.
 */
export function cutSnippet(body: string, needles: readonly string[], max: number): string {
  if (max <= 0) return '';
  const text = collapseWhitespace(body);
  if (text.length === 0) return '';
  if (text.length <= max) return text;

  const found = occurrences(text, needles);
  let start = 0;
  if (found.length > 0) {
    const lead = Math.floor(max / 5);
    let best = { distinct: -1, total: -1, start: 0 };
    // The window only moves forward, so each hit enters it once and leaves it once.
    // Looking at all hits for each window took seconds for a passage and a query
    // made for each other.
    const inside = new Map<number, number>();
    let first = 0;
    let next = 0;
    for (const anchor of found) {
      const from = Math.max(0, Math.min(anchor.at - lead, text.length - max));
      for (; next < found.length && found[next]!.at < from + max; next += 1) {
        inside.set(found[next]!.needle, (inside.get(found[next]!.needle) ?? 0) + 1);
      }
      for (; found[first]!.at < from; first += 1) {
        const left = inside.get(found[first]!.needle)! - 1;
        if (left === 0) inside.delete(found[first]!.needle);
        else inside.set(found[first]!.needle, left);
      }
      if (inside.size > best.distinct || (inside.size === best.distinct && next - first > best.total)) {
        best = { distinct: inside.size, total: next - first, start: from };
      }
    }
    start = best.start;
  }

  let end = Math.min(text.length, start + max);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    const first = found.find((hit) => hit.at >= start);
    if (space !== -1 && space + 1 < end && (!first || space + 1 <= first.at)) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > start + max * 0.5) end = space;
  }
  const middle = text.slice(start, end).trim();
  return `${start > 0 ? ELLIPSIS : ''}${middle}${end < text.length ? ELLIPSIS : ''}`;
}
