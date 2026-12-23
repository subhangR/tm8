/**
 * Reading what stands in a graph's nodes and edges, and naming it in a sentence. A graph is lean by law (orchestration.ts):
 * a member can hold anything, so nothing here throws. Used by the architecture map and by the build plan, and not exported.
 */
export type Row = Record<string, unknown>;

export const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
export const rowOf = (value: unknown): Row => (isRow(value) ? value : {});
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const textOf = (value: unknown): string | null => {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
};
export const nothing = (value: unknown): boolean => value === null || value === undefined || value === '';

/** By code units, so every reader puts them in the same order. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const quoted = (name: string): string => `“${name}”`;
export const join = (words: readonly string[], last = 'and'): string =>
  (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`);
