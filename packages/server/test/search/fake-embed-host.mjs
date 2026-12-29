#!/usr/bin/env node
/**
 * A stand-in for `tm8-embed serve`, for tests. It speaks the same lines on
 * stdin and stdout and needs no model files.
 *
 * Its "embedding" is a hashed bag of words: each word adds weight to one of
 * DIMS axes, and a small synonym table sends words that mean the same thing to
 * the same axis. So two texts that share words, or share meanings from the
 * table, are near each other, which is all a test of the plumbing needs.
 *
 * Knobs, all through the environment:
 *   FAKE_EMBED_START_MS   wait this long before answering `info`
 *   FAKE_EMBED_DELAY_MS   wait this long before answering each request
 *   FAKE_EMBED_DIE_AFTER  exit(3) instead of answering request number N
 *   FAKE_EMBED_NO_RERANK  report no reranker
 *   FAKE_EMBED_REVISION   the model revision to report
 *   FAKE_EMBED_FAIL       exit(2) at once, like a host with no model files
 */
import { createInterface } from 'node:readline';

const DIMS = 64;
const SYNONYMS = {
  car: 'vehicle', cars: 'vehicle', automobile: 'vehicle', vehicles: 'vehicle',
  price: 'cost', prices: 'cost', pricing: 'cost', costs: 'cost', fee: 'cost', fees: 'cost',
  slow: 'latency', sluggish: 'latency', lag: 'latency', delay: 'latency', delays: 'latency',
  signin: 'login', 'sign-in': 'login', authentication: 'login', authenticate: 'login',
  outage: 'incident', downtime: 'incident', incidents: 'incident',
  pay: 'billing', payment: 'billing', payments: 'billing', invoice: 'billing', invoices: 'billing',
};
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'we', 'do', 'how', 'what', 'our', 'it']);

function words(text) {
  return (String(text).toLowerCase().match(/[a-z0-9][a-z0-9-]*/g) ?? [])
    .filter((word) => !STOP.has(word))
    .map((word) => SYNONYMS[word] ?? word);
}

function axis(word) {
  let hash = 2166136261;
  for (let i = 0; i < word.length; i += 1) {
    hash ^= word.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % DIMS;
}

function embed(text) {
  const vector = new Float32Array(DIMS);
  for (const word of new Set(words(text))) vector[axis(word)] += 1;
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }
  for (let i = 0; i < DIMS; i += 1) vector[i] /= norm;
  return vector;
}

function overlap(query, passage) {
  const wanted = new Set(words(query));
  if (wanted.size === 0) return 0;
  const have = new Set(words(passage));
  let hit = 0;
  for (const word of wanted) if (have.has(word)) hit += 1;
  return hit / wanted.size;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const number = (name) => Number(process.env[name] ?? 0) || 0;

if (process.env.FAKE_EMBED_FAIL) {
  process.stderr.write('tm8-embed: no model files in the models directory; run tm8-embed pull\n');
  process.exit(2);
}

let served = 0;
const dieAfter = number('FAKE_EMBED_DIE_AFTER');

async function answer(message) {
  if (message.op === 'info') {
    await wait(number('FAKE_EMBED_START_MS'));
    return {
      embed: { name: 'fake-bag-of-words', revision: process.env.FAKE_EMBED_REVISION ?? 'r1', dims: DIMS, minSimilarity: 0.2, maxChars: 2000 },
      rerank: process.env.FAKE_EMBED_NO_RERANK ? null : { name: 'fake-overlap', revision: 'r1' },
    };
  }
  served += 1;
  if (dieAfter > 0 && served >= dieAfter) process.exit(3);
  await wait(number('FAKE_EMBED_DELAY_MS'));
  if (message.op === 'embed') {
    const texts = Array.isArray(message.texts) ? message.texts : [];
    const all = new Float32Array(DIMS * texts.length);
    texts.forEach((text, index) => all.set(embed(text), index * DIMS));
    return { dims: DIMS, vectors: Buffer.from(all.buffer).toString('base64') };
  }
  if (message.op === 'rerank') {
    return { scores: (message.passages ?? []).map((passage) => overlap(message.query, passage)) };
  }
  return { error: `unknown op ${String(message.op)}` };
}

// One request at a time, in the order they arrive, like the real host.
let chain = Promise.resolve();
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  chain = chain.then(async () => {
    const result = await answer(message);
    process.stdout.write(`${JSON.stringify({ id: message.id, ...result })}\n`);
  });
});
process.stdin.on('end', () => process.exit(0));
