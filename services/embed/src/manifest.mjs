/**
 * The model manifest: which models exist, where their files come from and how
 * each one is run (pooling, prefixes, limits).
 *
 * The built-in list is `models.json` beside this package. A node can add its
 * own models in `<models dir>/models.json`; an entry there with a name the
 * built-in list has replaces it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILT_IN = join(dirname(fileURLToPath(import.meta.url)), '..', 'models.json');
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SHA256 = /^[0-9a-f]{64}$/;

function fail(where, message) {
  throw new Error(`${where}: ${message}`);
}

/** A file path inside a model directory: relative, forward slashes, no way out. */
export function safeRelative(path) {
  if (typeof path !== 'string' || path === '' || path.startsWith('/') || path.includes('\\')) return false;
  const clean = normalize(path).split(sep).join('/');
  return clean === path && !clean.split('/').includes('..');
}

export function validateModel(name, spec, where = 'models.json') {
  if (!NAME.test(name)) fail(where, `"${name}" is not a usable model name`);
  if (typeof spec !== 'object' || spec === null) fail(where, `${name} is not an object`);
  if (spec.kind !== 'embed' && spec.kind !== 'rerank') fail(where, `${name}: kind must be "embed" or "rerank"`);
  if (typeof spec.files !== 'object' || spec.files === null || Object.keys(spec.files).length === 0) fail(where, `${name}: no files`);
  for (const [path, file] of Object.entries(spec.files)) {
    if (!safeRelative(path)) fail(where, `${name}: "${path}" is not a path inside the model directory`);
    const sum = file?.sha256 ?? null;
    if (sum !== null && !SHA256.test(sum)) fail(where, `${name}: ${path} has a sha256 that is not 64 hex digits`);
  }
  if (typeof spec.onnx !== 'string' || !(spec.onnx in spec.files)) fail(where, `${name}: "onnx" must name one of its files`);
  for (const needed of ['tokenizer.json', 'tokenizer_config.json']) {
    if (!(needed in spec.files)) fail(where, `${name}: ${needed} is missing from its files`);
  }
  if (spec.repo !== undefined && (typeof spec.repo !== 'string' || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(spec.repo))) {
    fail(where, `${name}: repo must look like owner/name`);
  }
  if (spec.revision !== undefined && (typeof spec.revision !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(spec.revision))) {
    fail(where, `${name}: revision is not a branch, tag or commit`);
  }
  const maxTokens = spec.maxTokens ?? 512;
  if (!Number.isInteger(maxTokens) || maxTokens < 8 || maxTokens > 8192) fail(where, `${name}: maxTokens must be between 8 and 8192`);
  if (spec.kind === 'embed') {
    if (!Number.isInteger(spec.dims) || spec.dims < 8 || spec.dims > 4000) fail(where, `${name}: dims must be between 8 and 4000`);
    if (!['cls', 'mean', 'none'].includes(spec.pooling ?? 'cls')) fail(where, `${name}: pooling must be cls, mean or none`);
    for (const key of ['queryPrefix', 'passagePrefix']) {
      if (spec[key] !== undefined && typeof spec[key] !== 'string') fail(where, `${name}: ${key} must be text`);
    }
    if (spec.minSimilarity !== undefined && !(typeof spec.minSimilarity === 'number' && spec.minSimilarity > -1 && spec.minSimilarity < 1)) {
      fail(where, `${name}: minSimilarity must be between -1 and 1`);
    }
  }
  return {
    name,
    kind: spec.kind,
    licence: spec.licence ?? null,
    repo: spec.repo ?? null,
    revision: spec.revision ?? 'main',
    files: Object.fromEntries(Object.entries(spec.files).map(([path, file]) => [path, { sha256: file?.sha256 ?? null }])),
    onnx: spec.onnx,
    maxTokens,
    ...(spec.kind === 'embed'
      ? {
          dims: spec.dims,
          pooling: spec.pooling ?? 'cls',
          normalize: spec.normalize !== false,
          queryPrefix: spec.queryPrefix ?? '',
          passagePrefix: spec.passagePrefix ?? '',
          ...(spec.minSimilarity === undefined ? {} : { minSimilarity: spec.minSimilarity }),
          maxChars: Number.isInteger(spec.maxChars) && spec.maxChars >= 200 ? spec.maxChars : 2000,
        }
      : {}),
  };
}

function readManifest(path) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(path, `not readable JSON (${error.message})`);
  }
  if (typeof raw !== 'object' || raw === null || typeof raw.models !== 'object' || raw.models === null) fail(path, 'no "models" object');
  const models = {};
  for (const [name, spec] of Object.entries(raw.models)) models[name] = validateModel(name, spec, path);
  const defaults = typeof raw.defaults === 'object' && raw.defaults !== null ? raw.defaults : {};
  return { models, defaults };
}

/**
 * The manifest in force: the built-in list, then the node's own additions.
 * `builtIn` exists for tests.
 */
export function loadManifest(modelsDir, builtIn = BUILT_IN) {
  const base = readManifest(builtIn);
  const local = modelsDir ? join(modelsDir, 'models.json') : null;
  if (local && existsSync(local)) {
    const extra = readManifest(local);
    Object.assign(base.models, extra.models);
    Object.assign(base.defaults, extra.defaults);
  }
  return base;
}

/**
 * Which model of a kind to run: the name given, else the environment's, else
 * the manifest's default. `null` when none is named or the name is unknown.
 */
export function chooseModel(manifest, kind, named) {
  const name = named ?? manifest.defaults[kind] ?? null;
  if (!name) return null;
  const model = manifest.models[name];
  if (!model) throw new Error(`no model named "${name}" in the manifest`);
  if (model.kind !== kind) throw new Error(`"${name}" is a ${model.kind} model, not a ${kind} model`);
  return model;
}
