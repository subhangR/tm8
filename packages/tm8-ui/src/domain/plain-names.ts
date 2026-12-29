/**
 * NAMES A PERSON READS. A title can be an id: something was filed by a machine and nobody named it. No list shows one.
 */
import type { EntitySummary } from '@tm8/contract';
import { getKind } from './registry';
import { typeWords } from './words';

const ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;

/** The title of an entry, and what it is where nobody gave it one: "A task without a name". */
export function plainName(entry: Pick<EntitySummary, 'title' | 'kind'>): string {
  const name = entry.title.replace(ID, '').trim();
  if (name) return name;
  const type = typeWords(getKind(entry.kind)).one.toLowerCase();
  return `${/^[aeiou]/.test(type) ? 'An' : 'A'} ${type} without a name`;
}

/** The ids a sentence names, to read their names. */
export function idsIn(text: string): string[] {
  return [...new Set(text.match(ID) ?? [])];
}

/** A sentence on one line, with what it names by id in words. */
export function plainSentence(text: string, nameOf: (id: string) => string | null | undefined): string {
  return text.replace(ID, (id) => nameOf(id) ?? 'one without a name').replace(/\s+/g, ' ').trim();
}
