import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadManifest } from '../src/manifest.mjs';
import { fileUrl, pullModel } from '../src/pull.mjs';
import { readRecord, sha256File, verifyModel } from '../src/store.mjs';
import { emptyModelsDir, FIXTURES, TINY_MANIFEST, tinyModelsDir } from './helpers.mjs';

const tiny = (dir, name = 'tiny-embed') => loadManifest(dir).models[name];

test('a model that was never pulled does not verify', async () => {
  const dir = emptyModelsDir();
  const state = await verifyModel(dir, tiny(dir));
  assert.equal(state.ok, false);
  assert.match(state.reason, /not downloaded/);
});

test('pull from a directory installs, records and verifies', async () => {
  const dir = emptyModelsDir();
  const result = await pullModel(dir, tiny(dir), { from: FIXTURES });
  assert.equal(result.fetched, 3);
  const record = readRecord(dir, 'tiny-embed');
  assert.equal(record.name, 'tiny-embed');
  assert.deepEqual(Object.keys(record.files).sort(), ['onnx/model.onnx', 'tokenizer.json', 'tokenizer_config.json']);
  assert.equal(record.files['onnx/model.onnx'].sha256, await sha256File(join(FIXTURES, 'tiny-embed', 'onnx', 'model.onnx')));
  const state = await verifyModel(dir, tiny(dir));
  assert.equal(state.ok, true);
  assert.equal(state.revision, record.files['onnx/model.onnx'].sha256.slice(0, 12));
  // No half-written files are left behind.
  assert.deepEqual(readdirSync(join(dir, 'tiny-embed', 'onnx')), ['model.onnx']);

  const again = await pullModel(dir, tiny(dir), { from: join(FIXTURES, 'nowhere') });
  assert.deepEqual([again.fetched, again.kept], [0, 3], 'a verified model is not fetched again');
});

test('a file changed after the download no longer verifies', async () => {
  const dir = await tinyModelsDir();
  appendFileSync(join(dir, 'tiny-embed', 'tokenizer.json'), ' ');
  const state = await verifyModel(dir, tiny(dir));
  assert.equal(state.ok, false);
  assert.match(state.reason, /tokenizer\.json/);
  // A fresh pull repairs it.
  await pullModel(dir, tiny(dir), { from: FIXTURES });
  assert.equal((await verifyModel(dir, tiny(dir))).ok, true);
});

test('a checksum the manifest pins must match, or nothing is installed', async () => {
  const pinned = structuredClone(TINY_MANIFEST);
  pinned.models['tiny-embed'].files = { ...pinned.models['tiny-embed'].files, 'tokenizer.json': { sha256: 'a'.repeat(64) } };
  const dir = emptyModelsDir(pinned);
  await assert.rejects(pullModel(dir, tiny(dir), { from: FIXTURES }), /the manifest pins a{64}/);
  assert.equal(existsSync(join(dir, 'tiny-embed', 'tm8-model.json')), false);
  assert.equal(existsSync(join(dir, 'tiny-embed', 'tokenizer.json')), false);
  assert.equal((await verifyModel(dir, tiny(dir))).ok, false);
});

test('a model pulled before the manifest pinned another checksum stops verifying', async () => {
  const dir = await tinyModelsDir();
  const model = structuredClone(tiny(dir));
  model.files['onnx/model.onnx'].sha256 = 'b'.repeat(64);
  const state = await verifyModel(dir, model);
  assert.equal(state.ok, false);
  assert.match(state.reason, /not the file the manifest pins/);
});

test('pull over the network asks the hub for each file at the pinned revision', async () => {
  const dir = emptyModelsDir();
  const model = { ...tiny(dir), repo: 'acme/tiny-embed', revision: 'v1' };
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    const path = url.split('/resolve/v1/')[1];
    const body = readFileSync(join(FIXTURES, 'tiny-embed', path));
    return new Response(body, { status: 200, headers: { 'x-repo-commit': 'c0ffee' } });
  };
  await pullModel(dir, model, { from: 'https://hub.example/', fetchImpl });
  assert.deepEqual(asked.sort(), [
    'https://hub.example/acme/tiny-embed/resolve/v1/onnx/model.onnx',
    'https://hub.example/acme/tiny-embed/resolve/v1/tokenizer.json',
    'https://hub.example/acme/tiny-embed/resolve/v1/tokenizer_config.json',
  ]);
  const record = readRecord(dir, 'tiny-embed');
  assert.deepEqual(record.source, { base: 'https://hub.example/', repo: 'acme/tiny-embed', revision: 'v1', commit: 'c0ffee' });
  assert.equal((await verifyModel(dir, model)).ok, true);
});

test('a failed download installs nothing', async () => {
  const dir = emptyModelsDir();
  const model = { ...tiny(dir), repo: 'acme/tiny-embed' };
  await assert.rejects(pullModel(dir, model, { from: 'https://hub.example', fetchImpl: async () => new Response('no', { status: 404 }) }), /answered 404/);
  assert.equal((await verifyModel(dir, model)).ok, false);
  await assert.rejects(pullModel(dir, tiny(dir), { from: 'https://hub.example' }), /has no repo in the manifest/);
});

test('the default source is the Hugging Face Hub', () => {
  const model = { name: 'm', repo: 'Xenova/bge-small-en-v1.5', revision: 'main' };
  assert.equal(
    fileUrl('https://huggingface.co', model, 'onnx/model_quantized.onnx'),
    'https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/main/onnx/model_quantized.onnx',
  );
});
