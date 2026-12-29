import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadManifest } from '../src/manifest.mjs';
import { pullModel } from '../src/pull.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURES = join(HERE, 'fixtures');
export const BIN = join(HERE, '..', 'bin', 'tm8-embed');

const FILES = { 'onnx/model.onnx': {}, 'tokenizer.json': {}, 'tokenizer_config.json': {} };

export const TINY_MANIFEST = {
  defaults: { embed: 'tiny-embed', rerank: 'tiny-rerank' },
  models: {
    'tiny-embed': {
      kind: 'embed', files: FILES, onnx: 'onnx/model.onnx', dims: 8, pooling: 'mean', maxTokens: 16,
      queryPrefix: 'query: ', passagePrefix: '', minSimilarity: 0.3,
    },
    'tiny-rerank': { kind: 'rerank', files: FILES, onnx: 'onnx/model.onnx', maxTokens: 16 },
  },
};

/** A fresh models directory whose manifest names the two tiny test models. */
export function emptyModelsDir(manifest = TINY_MANIFEST) {
  const dir = mkdtempSync(join(tmpdir(), 'tm8-embed-test-'));
  writeFileSync(join(dir, 'models.json'), JSON.stringify(manifest));
  return dir;
}

/** The same, with both tiny models installed the way `tm8-embed pull --from <dir>` installs them. */
export async function tinyModelsDir(manifest = TINY_MANIFEST) {
  const dir = emptyModelsDir(manifest);
  const loaded = loadManifest(dir);
  for (const name of Object.keys(manifest.models)) await pullModel(dir, loaded.models[name], { from: FIXTURES });
  return dir;
}

export const cosine = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
