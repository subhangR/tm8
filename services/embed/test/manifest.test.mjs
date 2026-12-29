import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chooseModel, loadManifest, safeRelative, validateModel } from '../src/manifest.mjs';
import { emptyModelsDir, TINY_MANIFEST } from './helpers.mjs';

const files = { 'onnx/model.onnx': {}, 'tokenizer.json': {}, 'tokenizer_config.json': {} };
const embed = { kind: 'embed', files, onnx: 'onnx/model.onnx', dims: 384 };

test('the built-in manifest is valid and names a default of each kind', () => {
  const manifest = loadManifest(null);
  const embedding = chooseModel(manifest, 'embed');
  const reranker = chooseModel(manifest, 'rerank');
  assert.equal(embedding.kind, 'embed');
  assert.equal(embedding.dims, 384);
  assert.ok(embedding.queryPrefix.length > 0, 'the default retrieval model is trained with a query prefix');
  assert.equal(reranker.kind, 'rerank');
  for (const model of Object.values(manifest.models)) {
    assert.match(model.repo, /^[\w.-]+\/[\w.-]+$/);
    assert.ok(model.onnx in model.files);
    // What is downloaded is decided here and reviewed here, not by whoever changes the model's page.
    assert.match(model.revision, /^[0-9a-f]{40}$/, `${model.name} is pinned to a commit`);
    for (const [path, file] of Object.entries(model.files)) assert.match(file.sha256 ?? '', /^[0-9a-f]{64}$/, `${model.name}: ${path} has a checksum`);
  }
});

test('a node can add models and change the defaults in its models directory', () => {
  const manifest = loadManifest(emptyModelsDir());
  assert.equal(chooseModel(manifest, 'embed').name, 'tiny-embed');
  assert.equal(chooseModel(manifest, 'embed', 'bge-small-en-v1.5').name, 'bge-small-en-v1.5');
  assert.equal(chooseModel(manifest, 'rerank').name, 'tiny-rerank');
  assert.ok(Object.keys(manifest.models).length >= Object.keys(TINY_MANIFEST.models).length + 2);
});

test('choosing a model refuses an unknown name and the wrong kind', () => {
  const manifest = loadManifest(emptyModelsDir());
  assert.throws(() => chooseModel(manifest, 'embed', 'nope'), /no model named/);
  assert.throws(() => chooseModel(manifest, 'embed', 'tiny-rerank'), /is a rerank model/);
  assert.equal(chooseModel({ models: {}, defaults: {} }, 'rerank'), null);
});

test('defaults are filled in', () => {
  const model = validateModel('m', embed);
  assert.equal(model.pooling, 'cls');
  assert.equal(model.normalize, true);
  assert.equal(model.maxTokens, 512);
  assert.equal(model.revision, 'main');
  assert.equal(model.queryPrefix, '');
  assert.equal(model.maxChars, 2000);
  assert.equal('minSimilarity' in model, false);
});

test('a bad entry is refused with the reason', () => {
  assert.throws(() => validateModel('../x', embed), /not a usable model name/);
  assert.throws(() => validateModel('m', { ...embed, kind: 'chat' }), /kind must be/);
  assert.throws(() => validateModel('m', { ...embed, dims: 3 }), /dims/);
  assert.throws(() => validateModel('m', { ...embed, onnx: 'other.onnx' }), /must name one of its files/);
  assert.throws(() => validateModel('m', { ...embed, files: { ...files, '../escape': {} } }), /not a path inside/);
  assert.throws(() => validateModel('m', { ...embed, files: { ...files, '/etc/passwd': {} } }), /not a path inside/);
  assert.throws(() => validateModel('m', { ...embed, files: { 'onnx/model.onnx': {}, 'tokenizer.json': {} } }), /tokenizer_config.json is missing/);
  assert.throws(() => validateModel('m', { ...embed, files: { ...files, 'tokenizer.json': { sha256: 'abc' } } }), /64 hex digits/);
  assert.throws(() => validateModel('m', { ...embed, repo: 'https://evil.example/x' }), /owner\/name/);
  assert.throws(() => validateModel('m', { ...embed, revision: 'a/../b' }), /revision/);
  assert.throws(() => validateModel('m', { ...embed, pooling: 'max' }), /pooling/);
  assert.throws(() => validateModel('m', { ...embed, minSimilarity: 2 }), /minSimilarity/);
  assert.throws(() => validateModel('m', { ...embed, maxTokens: 4 }), /maxTokens/);
});

test('paths that leave the model directory are not paths', () => {
  assert.equal(safeRelative('onnx/model.onnx'), true);
  assert.equal(safeRelative('tokenizer.json'), true);
  assert.equal(safeRelative('../x'), false);
  assert.equal(safeRelative('a/../../x'), false);
  assert.equal(safeRelative('/abs'), false);
  assert.equal(safeRelative('a\\b'), false);
  assert.equal(safeRelative('./a'), false);
  assert.equal(safeRelative(''), false);
});
