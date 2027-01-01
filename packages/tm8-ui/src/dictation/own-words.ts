/**
 * THE PERSON'S OWN WORDS. Names are what speech gets wrong, so they are a list: the model is told to expect them, and what it
 * still hears wrong is put right afterwards. One line for each: the word, and after a colon what it is heard as.
 */
const KEY = 'tm8.dictation.words';

export const FIRST_WORDS = `Jev: Jeff
Ask Jev: ask Joe, ask Java
Utho: Atho, Athro, Otho, Uto, Utto, Utah
lvlup: level up
tm8: TM 8, T M 8, TM eight
worktree: work tree, water tree
typecheck: type check
Claude Code: cloud code
Opus: Opas
Sonnet: son it, sonet
Haiku
Fable
Codex
Symphony`;

export interface OwnWord { word: string; heardAs: readonly string[] }

export function readWords(text: string): OwnWord[] {
  return text.split('\n').flatMap((line) => {
    const [word = '', ...rest] = line.split(':');
    if (!word.trim()) return [];
    return [{ word: word.trim(), heardAs: rest.join(':').split(',').map((one) => one.trim()).filter(Boolean) }];
  });
}

export const keptWords = (): string => { try { return localStorage.getItem(KEY) ?? FIRST_WORDS; } catch { return FIRST_WORDS; } };
export const keepWords = (text: string) => { try { if (text.trim() === FIRST_WORDS) localStorage.removeItem(KEY); else localStorage.setItem(KEY, text); } catch { /* This browser keeps nothing: it stands until the page is closed. */ } };

/** What the model is told to expect. */
export const hints = (words: readonly OwnWord[]) => words.map(({ word }) => word).join(', ');

const plain = (text: string) => text.toLowerCase().replace(/[\s-]+/g, ' ');

/** Writes them as the person does. The longest goes first, so "ask Joe" is not half of something else. */
export function corrector(words: readonly OwnWord[]): (text: string) => string {
  const right = new Map<string, string>();
  for (const { word, heardAs } of words) for (const one of [word, ...heardAs]) if (!right.has(plain(one))) right.set(plain(one), word);
  if (right.size === 0) return (text) => text;
  const any = [...right.keys()].sort((a, b) => b.length - a.length)
    .map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+')).join('|');
  const find = new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, 'giu');
  return (text) => text.replace(find, (found) => right.get(plain(found)) ?? found);
}
