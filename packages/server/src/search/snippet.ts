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

/**
 * As many are looked at in one passage, shared out among the words. The best
 * window is found by comparing each with every other, so with a limit for each
 * word alone, a passage and a query made for it took seconds for one page.
 */
const MOST_OCCURRENCES = 200;

function occurrences(text: string, needles: readonly string[]): Occurrence[] {
  const found: Occurrence[] = [];
  const most = Math.ceil(MOST_OCCURRENCES / Math.max(1, needles.length));
  needles.forEach((needle, index) => {
    if (needle.length < 2) return;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(stem(needle))}`, 'giu');
    let hits = 0;
    for (const match of text.matchAll(pattern)) {
      found.push({ at: match.index ?? 0, needle: index });
      hits += 1;
      if (hits >= most) break;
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
    for (const anchor of found) {
      const from = Math.max(0, Math.min(anchor.at - lead, text.length - max));
      const to = from + max;
      const inside = found.filter((hit) => hit.at >= from && hit.at < to);
      const distinct = new Set(inside.map((hit) => hit.needle)).size;
      if (distinct > best.distinct || (distinct === best.distinct && inside.length > best.total)) {
        best = { distinct, total: inside.length, start: from };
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
