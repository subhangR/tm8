#!/usr/bin/env node
// Validates tools/search-eval/fixture.json: shape, references, and the per-class
// rules that make each query's expected answer mechanically checkable.
// Dependency-free. Exits 1 with one line per problem, 0 when everything holds.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, 'fixture.json');

const ENTITY_KINDS = ['doc', 'task', 'memory'];
const FILTER_KINDS = ['doc', 'task', 'memory', 'message'];
const KIND_PREFIX = { doc: 'doc-', task: 'task-', memory: 'mem-', message: 'msg-' };
const CLASS_MINIMUM = {
  exact_identifier: 12,
  exact_title: 10,
  partial_title: 10,
  reordered_title: 8,
  typo: 10,
  body_word: 12,
  paraphrase: 12,
  message_content: 10,
  memory_subject: 10,
  filtered: 10,
  multi_word: 8,
  no_answer: 8,
};
const STOPWORDS = new Set(
  ('a an and are as at be been but by can did do does for from had has have how i if in into is it its just many me more most much my no not of on or our out over ' +
    'so some than that the their them then there these they this those to too under up us was we were what when where which who whom whose why will with would you your ' +
    'about after again also any before between both during each ever every here once only other same should such through until very while').split(' '),
);

const errors = [];
const fail = (msg) => errors.push(msg);

let fixture;
try {
  fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
} catch (err) {
  console.error(`cannot read ${fixturePath}: ${err.message}`);
  process.exit(1);
}

const isStr = (v) => typeof v === 'string';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tokens = (s) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const KEY_RE = /^[a-z0-9-]+$/;

// ---- 1. top-level shape -------------------------------------------------------
if (!isObj(fixture)) fail('fixture: top level must be an object');
const top = isObj(fixture) ? fixture : {};
if (top.version !== 1) fail('fixture.version must be the number 1');
if (!isStr(top.description) || !top.description.trim()) fail('fixture.description must be a non-empty string');
for (const field of ['entities', 'messages', 'supersedes', 'queries']) {
  if (!Array.isArray(top[field])) fail(`fixture.${field} must be an array`);
}
const entities = Array.isArray(top.entities) ? top.entities : [];
const messages = Array.isArray(top.messages) ? top.messages : [];
const supersedes = Array.isArray(top.supersedes) ? top.supersedes : [];
const queries = Array.isArray(top.queries) ? top.queries : [];

// ---- 2. entities and messages --------------------------------------------------
/** key -> { key, kind, title, body, anchor?, text, words, titleWords } */
const items = new Map();
const register = (key, item, where) => {
  if (items.has(key)) fail(`${where}: duplicate key "${key}"`);
  else items.set(key, item);
};

entities.forEach((e, i) => {
  const where = `entities[${i}]${isObj(e) && isStr(e.key) ? ` (${e.key})` : ''}`;
  if (!isObj(e)) return fail(`${where}: must be an object`);
  if (!isStr(e.key) || !KEY_RE.test(e.key)) return fail(`${where}: key must match [a-z0-9-]+`);
  if (!ENTITY_KINDS.includes(e.kind)) return fail(`${where}: kind must be one of ${ENTITY_KINDS.join(', ')}`);
  if (!e.key.startsWith(KIND_PREFIX[e.kind])) fail(`${where}: key of a ${e.kind} must start with "${KIND_PREFIX[e.kind]}"`);
  if (!isStr(e.title) || !e.title.trim()) fail(`${where}: title must be a non-empty string`);
  if (!isStr(e.body)) fail(`${where}: body must be a string (may be empty)`);
  const title = isStr(e.title) ? e.title : '';
  const body = isStr(e.body) ? e.body : '';
  register(e.key, { key: e.key, kind: e.kind, title, body }, where);
});

messages.forEach((m, i) => {
  const where = `messages[${i}]${isObj(m) && isStr(m.key) ? ` (${m.key})` : ''}`;
  if (!isObj(m)) return fail(`${where}: must be an object`);
  if (!isStr(m.key) || !KEY_RE.test(m.key)) return fail(`${where}: key must match [a-z0-9-]+`);
  if (!m.key.startsWith(KIND_PREFIX.message)) fail(`${where}: key of a message must start with "msg-"`);
  if (!isStr(m.body) || !m.body.trim()) fail(`${where}: body must be a non-empty string`);
  if (!isStr(m.anchor)) fail(`${where}: anchor must be a string`);
  register(m.key, { key: m.key, kind: 'message', title: '', body: isStr(m.body) ? m.body : '', anchor: m.anchor }, where);
});

for (const it of items.values()) {
  it.text = `${it.title}\n${it.body}`.toLowerCase();
  it.words = new Set(tokens(it.text));
  it.titleWords = new Set(tokens(it.title));
  if (it.kind === 'message') {
    const anchor = items.get(it.anchor);
    if (!anchor || anchor.kind === 'message') fail(`messages (${it.key}): anchor "${it.anchor}" is not an entity key`);
  }
}
const allWords = new Set();
for (const it of items.values()) for (const w of it.words) allWords.add(w);

// ---- 3. supersedes -------------------------------------------------------------
const olderKeys = new Set();
supersedes.forEach((s, i) => {
  const where = `supersedes[${i}]`;
  if (!isObj(s) || !isStr(s.newer) || !isStr(s.older)) return fail(`${where}: needs string fields "newer" and "older"`);
  for (const side of ['newer', 'older']) {
    const it = items.get(s[side]);
    if (!it) fail(`${where}: ${side} key "${s[side]}" does not exist`);
    else if (it.kind !== 'memory') fail(`${where}: ${side} key "${s[side]}" is not a memory`);
  }
  if (s.newer === s.older) fail(`${where}: newer and older are the same key`);
  olderKeys.add(s.older);
});

// ---- 4. queries ----------------------------------------------------------------
const stem = (word) => {
  let w = word;
  if (w.endsWith('ies') && w.length > 5) return `${w.slice(0, -3)}y`;
  for (const suffix of ['ations', 'ation', 'ments', 'ment', 'ings', 'ing', 'ers', 'er', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 4) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  return w;
};
const sameStem = (a, b) => {
  const sa = stem(a);
  const sb = stem(b);
  if (sa === sb) return true;
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return short.length >= 5 && long.startsWith(short);
};
const contentWords = (q) => tokens(q).filter((w) => w.length > 3 && !STOPWORDS.has(w));
const passesFilter = (it, query) => {
  if (Array.isArray(query.kinds) && !query.kinds.includes(it.kind)) return false;
  if (isStr(query.within) && !(it.key === query.within || it.anchor === query.within)) return false;
  return true;
};
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const list = (set) => [...set].sort().join(', ') || '(none)';

const queryIds = new Set();
const classCounts = Object.fromEntries(Object.keys(CLASS_MINIMUM).map((c) => [c, 0]));
let paraphraseBodyOverlap = 0;

queries.forEach((query, i) => {
  const where = `queries[${i}]${isObj(query) && isStr(query.id) ? ` (${query.id})` : ''}`;
  if (!isObj(query)) return fail(`${where}: must be an object`);
  if (!isStr(query.id) || !/^q\d{3,}$/.test(query.id)) fail(`${where}: id must look like q001`);
  else if (queryIds.has(query.id)) fail(`${where}: duplicate query id`);
  else queryIds.add(query.id);
  if (!isStr(query.q) || !query.q.trim()) return fail(`${where}: q must be a non-empty string`);
  if (!isStr(query.class) || !(query.class in CLASS_MINIMUM)) return fail(`${where}: unknown class "${query.class}"`);
  classCounts[query.class] += 1;
  if ('note' in query && !isStr(query.note)) fail(`${where}: note must be a string when present`);
  if (!Array.isArray(query.relevant) || !query.relevant.every(isStr)) return fail(`${where}: relevant must be an array of keys`);
  if (new Set(query.relevant).size !== query.relevant.length) fail(`${where}: relevant lists a key twice`);
  const relevantItems = [];
  for (const key of query.relevant) {
    const it = items.get(key);
    if (!it) fail(`${where}: relevant key "${key}" does not exist`);
    else relevantItems.push(it);
  }
  const relevant = new Set(relevantItems.map((it) => it.key));

  if ('kinds' in query) {
    if (!Array.isArray(query.kinds) || query.kinds.length === 0 || !query.kinds.every((k) => FILTER_KINDS.includes(k))) {
      fail(`${where}: kinds must be a non-empty array drawn from ${FILTER_KINDS.join(', ')}`);
    }
  }
  if ('within' in query) {
    const anchor = isStr(query.within) ? items.get(query.within) : undefined;
    if (!anchor || anchor.kind === 'message') fail(`${where}: within "${query.within}" is not an entity key`);
  }
  if (query.class !== 'filtered' && ('kinds' in query || 'within' in query)) {
    fail(`${where}: kinds/within are only allowed on the filtered class`);
  }

  const q = query.q.trim();
  const qLower = q.toLowerCase();
  const qWords = tokens(q);

  if (query.class === 'no_answer') {
    if (query.relevant.length !== 0) fail(`${where}: no_answer must have an empty relevant list`);
    const present = qWords.filter((w) => w.length > 4 && allWords.has(w));
    if (present.length) fail(`${where}: no_answer words occur in the fixture: ${present.join(', ')}`);
    return;
  }
  if (query.relevant.length === 0) fail(`${where}: relevant must not be empty for class ${query.class}`);

  switch (query.class) {
    case 'exact_identifier': {
      const containing = new Set([...items.values()].filter((it) => it.text.includes(qLower)).map((it) => it.key));
      if (!sameSet(containing, relevant)) {
        fail(`${where}: "${q}" occurs in {${list(containing)}} but relevant is {${list(relevant)}}`);
      }
      break;
    }
    case 'exact_title': {
      const titled = [...items.values()].filter((it) => it.kind !== 'message' && it.title.trim().toLowerCase() === qLower);
      if (titled.length !== 1) fail(`${where}: expected exactly one entity titled "${q}", found ${titled.length}`);
      else if (!(relevant.size === 1 && relevant.has(titled[0].key))) fail(`${where}: relevant must be exactly ["${titled[0].key}"]`);
      break;
    }
    case 'partial_title': {
      const best = relevantItems[0];
      if (best && !qWords.every((w) => best.titleWords.has(w))) fail(`${where}: every query word must come from the title of ${best.key}`);
      if (best && qWords.length >= best.titleWords.size) fail(`${where}: query should use only part of the title of ${best.key}`);
      break;
    }
    case 'reordered_title': {
      const best = relevantItems[0];
      if (best) {
        const titleSeq = tokens(best.title);
        if (!qWords.every((w) => best.titleWords.has(w))) fail(`${where}: every query word must come from the title of ${best.key}`);
        if (titleSeq.join(' ').includes(qWords.join(' '))) fail(`${where}: query words are in the same order as the title of ${best.key}`);
      }
      break;
    }
    case 'typo': {
      const unknown = qWords.filter((w) => w.length >= 6 && !allWords.has(w));
      if (unknown.length === 0) fail(`${where}: typo query needs a misspelled word of 6+ letters that occurs nowhere in the fixture`);
      break;
    }
    case 'body_word': {
      for (const it of relevantItems) {
        const inTitle = qWords.filter((w) => w.length > 3 && it.titleWords.has(w));
        if (inTitle.length) fail(`${where}: words ${inTitle.join(', ')} occur in the title of ${it.key}`);
        const inBody = qWords.filter((w) => w.length > 3 && it.words.has(w));
        if (inBody.length === 0) fail(`${where}: no query word occurs in the body of ${it.key}`);
      }
      break;
    }
    case 'paraphrase': {
      for (const it of relevantItems) {
        const titleHits = contentWords(q).filter((w) => [...it.titleWords].some((t) => t.length > 3 && sameStem(w, t)));
        if (titleHits.length) fail(`${where}: shares a word stem with the title of ${it.key}: ${titleHits.join(', ')}`);
      }
      const best = relevantItems[0];
      if (best) paraphraseBodyOverlap += contentWords(q).filter((w) => [...best.words].some((t) => t.length > 3 && sameStem(w, t))).length;
      break;
    }
    case 'message_content': {
      for (const it of relevantItems) if (it.kind !== 'message') fail(`${where}: relevant key ${it.key} is not a message`);
      break;
    }
    case 'memory_subject': {
      for (const it of relevantItems) {
        if (it.kind !== 'memory') fail(`${where}: relevant key ${it.key} is not a memory`);
        if (olderKeys.has(it.key)) fail(`${where}: relevant key ${it.key} has been superseded; list only the newer memory`);
      }
      break;
    }
    case 'filtered': {
      if (!('kinds' in query) && !('within' in query)) fail(`${where}: filtered query needs kinds and/or within`);
      for (const it of relevantItems) if (!passesFilter(it, query)) fail(`${where}: relevant key ${it.key} does not pass the filter`);
      const outside = [...items.values()].filter((it) => !passesFilter(it, query) && qWords.every((w) => it.words.has(w)));
      if (outside.length === 0) fail(`${where}: the filter does not matter, nothing outside it contains all the query words`);
      break;
    }
    case 'multi_word': {
      if (qWords.length < 3 || qWords.length > 6) fail(`${where}: multi_word query must have 3 to 6 words`);
      const containingAll = new Set([...items.values()].filter((it) => qWords.every((w) => it.words.has(w))).map((it) => it.key));
      if (!sameSet(containingAll, relevant)) {
        fail(`${where}: all words occur together in {${list(containingAll)}} but relevant is {${list(relevant)}}`);
      }
      const partial = [...items.values()].filter((it) => !relevant.has(it.key) && qWords.filter((w) => it.words.has(w)).length >= 2);
      if (partial.length < 2) fail(`${where}: expected several other entities to contain some of the words`);
      break;
    }
    default:
      break;
  }
});

for (const [cls, minimum] of Object.entries(CLASS_MINIMUM)) {
  if (classCounts[cls] < minimum) fail(`class ${cls}: ${classCounts[cls]} queries, need at least ${minimum}`);
}

// ---- summary -------------------------------------------------------------------
const kindCounts = { doc: 0, task: 0, memory: 0, message: 0 };
let totalChars = 0;
for (const it of items.values()) {
  kindCounts[it.kind] += 1;
  totalChars += it.title.length + it.body.length;
}
const wordCount = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const docWords = [...items.values()].filter((it) => it.kind === 'doc').map((it) => wordCount(it.body));
const tasks = [...items.values()].filter((it) => it.kind === 'task');
const titleCounts = new Map();
for (const t of tasks) titleCounts.set(t.title.toLowerCase(), (titleCounts.get(t.title.toLowerCase()) ?? 0) + 1);
const anchorCounts = new Map();
for (const it of items.values()) if (it.kind === 'message') anchorCounts.set(it.anchor, (anchorCounts.get(it.anchor) ?? 0) + 1);

console.log(`fixture: ${fixturePath}`);
console.log(`kinds: doc ${kindCounts.doc}, task ${kindCounts.task}, memory ${kindCounts.memory}, message ${kindCounts.message}`);
console.log(
  `docs by length: short(<=150 words) ${docWords.filter((n) => n <= 150).length}, ` +
    `medium(151-599) ${docWords.filter((n) => n > 150 && n < 600).length}, long(>=600) ${docWords.filter((n) => n >= 600).length}`,
);
console.log(
  `tasks: ${tasks.filter((t) => !t.body.trim()).length} with empty body, ` +
    `${[...titleCounts.values()].filter((n) => n > 1).length} titles shared by more than one task`,
);
console.log(`supersedes pairs: ${supersedes.length}; anchors with 4+ messages: ${[...anchorCounts.values()].filter((n) => n >= 4).length}`);
console.log(`queries: ${queries.length}`);
for (const [cls, minimum] of Object.entries(CLASS_MINIMUM)) console.log(`  ${cls.padEnd(17)} ${String(classCounts[cls]).padStart(3)}  (min ${minimum})`);
console.log(`paraphrase queries: ${paraphraseBodyOverlap} content-word stems shared with the best answer's body (lower is better)`);
console.log(`total characters (titles + bodies): ${totalChars}`);

if (errors.length) {
  console.error(`\nFAILED: ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\nOK: fixture is valid');
