/** THE NAME THAT PEOPLE SAY TO BE ANSWERED in a voice room, and what speech writes instead of it. One list, for the page, the server and the decision model. */

/**
 * As the models wrote it when it was spoken in English, Hindi and Telugu (tried with recorded voices on 2 January 2027), and as
 * they wrote it in a real room that day: TMIT, TMID, TMI, TMA, DM8, "tear meet", టీమేడ్. "Team" and "teammate" are not here:
 * people say those and mean them.
 */
export const TM8_HEARD_AS: readonly string[] = [
  'TM', 'TM 8', 'T M 8', 'TM eight', 'TM ate', 'TMAT', 'TMET', 'TM AT', 'TMA', 'HM8', 'HM 8', 'TMIT', 'TMID', 'TMI', 'DM8', 'tear meet',
  'TM मैच', 'टीएम', 'टीएम एट', 'टीएम मैथ', 'टीएमएथ', 'टीएमएट', 'टीएम 8', 'टीएम8', 'टी एम एट', 'टीएमआई', 'टीएमआईटी', 'टीएमआईडी', 'डीएम8', 'टियर मीट',
  'టీఎం', 'టీఎం ఎయిట్', 'టీఎం 8', 'టీఎం8', 'టిఎం ఎయిట్', 'టిఎం8', 'టీ ఎం ఎయిట్', 'TM ఎయిట్', 'టీఎంఎయిట్', 'టీఎంఐ', 'టీఎంఐటీ', 'టీఎంఐటి', 'టీఎంఐడి', 'టీఎం ఐటీ', 'టీమేడ్', 'డీఎం8', 'డీఎం ఎయిట్', 'టియర్ మీట్',
];

/* Telugu and Hindi write their endings onto a word ("tm8లో", "Jeffకి", "టీఎంలో"), and it is still that word. */
const AFTER_LATIN = '(?![\\p{Script=Latin}\\p{M}\\p{N}])';
const AFTER_INDIC = '(?=\\u200c?(?:లో|కి|కు|ని|ను|తో)?(?![\\p{L}\\p{M}\\p{N}]))';

/** Finds these as whole words, in any script; the longest first, and a space also where a "-" is. Null: there is nothing to look for. */
export function wholeWords(words: readonly string[], flags = 'iu'): RegExp | null {
  const all = [...new Set(words.map((one) => one.trim().replace(/[\s-]+/g, ' ')).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (all.length === 0) return null;
  const any = all.map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+') + (/[\p{Script=Telugu}\p{Script=Devanagari}]$/u.test(one) ? AFTER_INDIC : AFTER_LATIN)).join('|');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${any})`, flags);
}
