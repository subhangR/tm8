/**
 * Syntax colours for chat and document code fences, from the same CodeMirror
 * language packs the file viewer already loads (`project-file/codemirror.ts`).
 *
 * Loaded lazily: a fence renders its plain source at once, and the coloured
 * spans replace it when the grammar arrives. The text is identical, so nothing
 * moves. A language with no pack, or a pack that fails to load, stays plain.
 */
import type { EditorLanguage } from '../project-file/language';
import { LANGUAGE_LABELS } from '../project-file/language';

const BY_FENCE: Record<string, EditorLanguage> = {
  ts: 'typescript', tsx: 'typescript', typescript: 'typescript', mts: 'typescript',
  js: 'javascript', jsx: 'javascript', javascript: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  json: 'json', jsonc: 'json', json5: 'json',
  md: 'markdown', markdown: 'markdown',
  css: 'css', scss: 'css',
  html: 'html', htm: 'html', svg: 'xml', xml: 'xml',
  py: 'python', python: 'python',
  yml: 'yaml', yaml: 'yaml',
  sql: 'sql', psql: 'sql', postgres: 'sql', postgresql: 'sql',
  sh: 'shell', bash: 'shell', zsh: 'shell', shell: 'shell', console: 'shell', shellscript: 'shell',
  go: 'go', golang: 'go',
  rs: 'rust', rust: 'rust',
};

/** The language a fence's info string names, or null when no pack covers it. */
export function fenceLanguage(info: string | null | undefined): EditorLanguage | null {
  return info ? BY_FENCE[info.toLowerCase()] ?? null : null;
}

/** A readable label for a fence's info string (`ts` → `TypeScript`). */
export function fenceLabel(info: string): string {
  const language = fenceLanguage(info);
  return language ? LANGUAGE_LABELS[language] : info;
}

export interface Token {
  readonly text: string;
  /** `tok-keyword tok-…` classes from `classHighlighter`; empty for plain text. */
  readonly cls: string;
}

const cache = new Map<string, readonly Token[]>();

/** Tokens for `code`, or null when the language has no grammar here. */
export async function highlight(code: string, language: EditorLanguage): Promise<readonly Token[] | null> {
  const key = `${language}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [{ languageExtension }, { highlightCode, classHighlighter }] = await Promise.all([
    import('../project-file/codemirror'),
    import('@lezer/highlight'),
  ]);
  const support = (await languageExtension(language)) as { language?: { parser?: { parse(input: string): unknown } } } & { parser?: { parse(input: string): unknown } };
  const parser = support?.language?.parser ?? support?.parser;
  if (!parser) return null;
  const tokens: Token[] = [];
  highlightCode(code, parser.parse(code) as Parameters<typeof highlightCode>[1], classHighlighter,
    (text, cls) => tokens.push({ text, cls }),
    () => tokens.push({ text: '\n', cls: '' }));
  if (cache.size > 200) cache.clear();
  cache.set(key, tokens);
  return tokens;
}
