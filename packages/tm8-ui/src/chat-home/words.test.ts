/**
 * THE CHAT'S OWN WORDS hold to the word list (`domain/words.ts`): none of the retired
 * ones, no name out of the code.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { retiredWordsIn } from '../domain/words';
import * as words from './words';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Every text of a table, with where it stands. A sentence that takes names or numbers is said with some. */
function said(value: unknown, at: string): [at: string, text: string][] {
  if (typeof value === 'function') return said((value as (...of: unknown[]) => unknown)(2, 2, 2), at);
  if (typeof value === 'string') return [[at, value]];
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => said(inner, `${at}.${key}`));
  return [];
}

/** The sentences written in a file: every text in quotes that has a space in it. */
function sentencesOf(file: string): [at: string, text: string][] {
  const code = readFileSync(join(HERE, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/'([^'\n]*)'|`([^`\n]*)`/g)]
    .map((found): [string, string] => [file, (found[1] ?? found[2]!).replace(/\$\{[^}]*\}/g, '2')])
    .filter(([, text]) => text.trim().includes(' '));
}

describe('the words of the chat', () => {
  const all = [...Object.entries(words).flatMap(([name, table]) => said(table, name)), ...sentencesOf('answers.ts')];

  it('are all read here', () => { expect(all.length).toBeGreaterThan(250); });

  it('use none of the retired ones', () => {
    expect(all.flatMap(([at, text]) => retiredWordsIn(text).map((word) => `${at}: "${word}" in "${text}"`))).toEqual([]);
  });

  it('name nothing as the code does', () => {
    expect(all.filter(([, text]) => /\w_\w|[a-z][A-Z]|\b(?:undefined|null|NaN)\b|\[object/.test(text.replace(/tm8|OpenAI/g, '')))).toEqual([]);
  });
});
