/**
 * WHICH HELPERS OF A SESSION BELONG TOGETHER, by what their agent called them. "Builder: safe merging" and "Review: safe merging,
 * PR 12" are about safe merging. So the word for the job goes, and those whose names go on with the same word are one group,
 * named by the words they all begin with. Whoever is left stands alone, under its own name.
 *
 * A rule, and no reader: it is the same each time, and a helper can say in its name where it belongs.
 */

/** Words for a job. In front of a colon they say what somebody does, and not about what. */
const JOBS = /^(?:lead|leader|builder?|develop(?:er)?|coder|review(?:er)?|read(?:er)?|test(?:er)?|try|check(?:er)?|verif(?:y|ier)|design(?:er)?|architect|integrat(?:e|or)|fix(?:er)?|research(?:er)?|explorer?|writer?|plan(?:ner)?|audit(?:or)?|docs?|second|independent|final|new|senior|junior|[a-z]|\d+)$/i;
/** Words that say nothing about what it is about. */
const SMALL = /^(?:the|a|an|every|each|all|one|some|of|for|to|in|on|and|or|with|by|from|as|at|it|its|is|how|what|who|this|that|these|those|my|your|our|then|after|before|pr|\d+)$/i;

const wordsOf = (text: string): string[] => text.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean);
const plain = (word: string): string => word.toLowerCase().replace(/['’]s$/, '');

/** What a helper is about, word by word: "Run, lane B: the record" is about Run, "Review: Run part 2" about Run part 2. */
export function topicOf(name: string): string[] {
  const colon = name.indexOf(':');
  const job = colon > 0 && wordsOf(name.slice(0, colon)).every((word) => JOBS.test(word));
  // What stands before a colon and is no job is itself the topic, without its numbers: "Session host 5: ..."
  const about = job ? name.slice(colon + 1) : colon > 0 ? name.slice(0, colon) : name;
  const words = wordsOf(about.split(/[,;(]/, 1)[0]!);
  while (words.length > 1 && (SMALL.test(words[0]!) || (colon < 0 && JOBS.test(words[0]!)))) words.shift();
  while (words.length > 1 && /^\d+$/.test(words.at(-1)!)) words.pop();
  return words;
}

export interface HelperGroup {
  /** The word they share, or that a lonely one begins with. It stays when others join. */
  readonly key: string;
  readonly name: string;
}

/** The group of each helper. One without a name is in none. */
export function groupHelpers(helpers: readonly { readonly helper: string; readonly name: string | null }[]): Map<string, HelperGroup> {
  const byWord = new Map<string, { helper: string; name: string; topic: string[] }[]>();
  for (const { helper, name } of helpers) {
    if (name === null) continue;
    const topic = topicOf(name);
    if (topic.length === 0) continue;
    const word = plain(topic[0]!);
    byWord.set(word, [...(byWord.get(word) ?? []), { helper, name, topic }]);
  }
  const groups = new Map<string, HelperGroup>();
  for (const [word, members] of byWord) {
    const [first, ...others] = members;
    let shared = 1;
    while (others.length > 0 && first!.topic[shared] !== undefined && others.every((m) => m.topic[shared] !== undefined && plain(m.topic[shared]!) === plain(first!.topic[shared]!))) shared += 1;
    while (shared > 1 && SMALL.test(first!.topic[shared - 1]!)) shared -= 1;
    const name = others.length === 0 ? first!.name : first!.topic.slice(0, shared).join(' ');
    const group = { key: word, name: name.charAt(0).toUpperCase() + name.slice(1) };
    for (const { helper } of members) groups.set(helper, group);
  }
  return groups;
}
