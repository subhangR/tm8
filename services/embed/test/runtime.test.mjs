import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { loadManifest } from '../src/manifest.mjs';
import { BATCH, Model, pack, pool, relevance, truncate } from '../src/runtime.mjs';
import { cosine, tinyModelsDir } from './helpers.mjs';

let embed;
let rerank;

before(async () => {
  const dir = await tinyModelsDir();
  const manifest = loadManifest(dir);
  embed = await Model.load(manifest.models['tiny-embed'], join(dir, 'tiny-embed'), 1);
  rerank = await Model.load(manifest.models['tiny-rerank'], join(dir, 'tiny-rerank'), 1);
});

after(async () => {
  await embed?.close();
  await rerank?.close();
});

test('truncation keeps the closing token', () => {
  const encoding = { ids: [2, 10, 11, 12, 13, 3], attention_mask: [1, 1, 1, 1, 1, 1], token_type_ids: [0, 0, 0, 1, 1, 1] };
  assert.deepEqual(truncate(encoding, 4), { ids: [2, 10, 11, 3], attention_mask: [1, 1, 1, 1], token_type_ids: [0, 0, 0, 1] });
  assert.equal(truncate(encoding, 6), encoding);
});

test('a batch is padded to its longest member', () => {
  const packed = pack([
    { ids: [2, 5, 3], attention_mask: [1, 1, 1], token_type_ids: [0, 0, 0] },
    { ids: [2, 3], attention_mask: [1, 1] },
  ], 9);
  assert.deepEqual([packed.rows, packed.width], [2, 3]);
  assert.deepEqual(Array.from(packed.ids), [2n, 5n, 3n, 2n, 3n, 9n]);
  assert.deepEqual(Array.from(packed.mask), [1n, 1n, 1n, 1n, 1n, 0n]);
  assert.deepEqual(Array.from(packed.types), [0n, 0n, 0n, 0n, 0n, 0n]);
});

test('pooling: first token, masked mean, and a model that pools itself', () => {
  // Two rows, two tokens, two dimensions; the second row's second token is padding.
  const data = Float32Array.from([1, 0, 0, 1, 3, 4, 9, 9]);
  const packed = { rows: 2, width: 2, mask: BigInt64Array.from([1n, 1n, 1n, 0n]) };
  assert.deepEqual(pool(data, [2, 2, 2], packed, 'cls', false).map((v) => Array.from(v)), [[1, 0], [3, 4]]);
  assert.deepEqual(pool(data, [2, 2, 2], packed, 'mean', false).map((v) => Array.from(v)), [[0.5, 0.5], [3, 4]]);
  const unit = pool(data, [2, 2, 2], packed, 'cls', true)[1];
  assert.ok(Math.abs(unit[0] - 0.6) < 1e-6 && Math.abs(unit[1] - 0.8) < 1e-6);
  assert.deepEqual(pool(Float32Array.from([1, 2, 3, 4]), [2, 2], packed, 'cls', false).map((v) => Array.from(v)), [[1, 2], [3, 4]]);
  // An all-zero vector stays zero instead of becoming NaN.
  assert.deepEqual(Array.from(pool(new Float32Array(4), [1, 2, 2], { rows: 1, width: 2, mask: BigInt64Array.from([1n, 1n]) }, 'mean', true)[0]), [0, 0]);
});

test('relevance: one logit is squashed, two are read as no and yes', () => {
  assert.deepEqual(relevance(Float32Array.from([0, 20, -20]), [3, 1]).map((s) => Number(s.toFixed(3))), [0.5, 1, 0]);
  const two = relevance(Float32Array.from([0, 2, 2, 0]), [2, 2]);
  assert.ok(two[0] > 0.8 && two[1] < 0.2);
});

test('texts that mean the same are near, others are not', async () => {
  const [car, vehicle, billing] = await embed.embed('passage', ['the car price', 'automobile cost', 'billing invoice']);
  assert.equal(car.length, 8);
  assert.ok(Math.abs(cosine(car, car) - 1) < 1e-5, 'vectors are unit length');
  assert.ok(cosine(car, vehicle) > 0.99);
  assert.ok(cosine(car, billing) < 0.01);
});

test('a batch larger than one runtime call comes back in the order it was sent', async () => {
  const words = ['car', 'price', 'slow', 'login', 'billing', 'cat', 'garden'];
  const texts = Array.from({ length: BATCH * 2 + 3 }, (_, i) => `${words[i % words.length]} ${'the '.repeat(i % 5)}`);
  const together = await embed.embed('passage', texts);
  assert.equal(together.length, texts.length);
  for (const [index, text] of texts.entries()) {
    const [alone] = await embed.embed('passage', [text]);
    assert.ok(cosine(together[index], alone) > 0.999, `row ${index} is not the vector of its own text`);
  }
});

test('a text longer than the model reads is cut, not refused', async () => {
  const [long] = await embed.embed('passage', [`car ${'the '.repeat(500)} billing`]);
  const [car] = await embed.embed('passage', ['car']);
  // "billing" sits past the 16-token limit of the tiny model, so only "car" is read.
  assert.ok(cosine(long, car) > 0.99);
});

test('a query is embedded with the model\'s query prefix', async () => {
  // The tiny model's query prefix is "query: "; neither word carries weight,
  // so a query and a passage with the same words still land together.
  const [query] = await embed.embed('query', ['slow login']);
  const [passage] = await embed.embed('passage', ['sluggish password']);
  assert.ok(cosine(query, passage) > 0.99);
  assert.deepEqual(embed.tokenizer.encode('query: car').tokens.slice(0, 3), ['[CLS]', 'query', ':']);
});

test('the reranker scores each passage against the query, in order', async () => {
  const passages = ['an unrelated garden', 'a relevant car', 'the cat', ...Array.from({ length: BATCH }, () => 'dog')];
  const scores = await rerank.rerank('car price', passages);
  assert.equal(scores.length, passages.length);
  assert.ok(scores[1] > scores[2] && scores[2] > scores[0], JSON.stringify(scores.slice(0, 3)));
  assert.ok(scores.every((score) => score >= 0 && score <= 1));
  assert.deepEqual(await rerank.rerank('car', []), []);
});
