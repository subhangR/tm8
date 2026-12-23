/**
 * `tm8-embed serve`: answer the tm8 server over stdin and stdout, one JSON
 * object per line.
 *
 *   → {"id":1,"op":"info"}
 *   ← {"id":1,"embed":{"name":"…","revision":"…","dims":384,…},"rerank":{…}|null}
 *   → {"id":2,"op":"embed","role":"query"|"passage","texts":["…"]}
 *   ← {"id":2,"dims":384,"vectors":"<base64 of little-endian float32>"}
 *   → {"id":3,"op":"rerank","query":"…","passages":["…"]}
 *   ← {"id":3,"scores":[0.93, …]}
 *   ← {"id":4,"error":"…"}
 *
 * `info` is answered once the embedding model is loaded, so the server knows
 * the program is ready when it hears back. Requests are served one at a time
 * in the order they arrive; the server decides the order. stdout carries
 * answers only; anything for a person goes to stderr.
 */
import { createInterface } from 'node:readline';

import { chooseModel, loadManifest } from './manifest.mjs';
import { Model } from './runtime.mjs';
import { modelDir, verifyModel } from './store.mjs';

export const MAX_TEXTS = 64;
export const MAX_PASSAGES = 100;
export const MAX_CHARS = 20_000;

function texts(value, limit, what) {
  if (!Array.isArray(value) || value.length > limit || !value.every((text) => typeof text === 'string')) {
    throw new Error(`${what} must be at most ${limit} strings`);
  }
  // A model reads a few thousand characters at most; do not tokenize a megabyte to find that out.
  return value.map((text) => (text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text));
}

function encodeVectors(vectors, dims) {
  const all = new Float32Array(vectors.length * dims);
  vectors.forEach((vector, row) => all.set(vector, row * dims));
  return Buffer.from(all.buffer, all.byteOffset, all.byteLength).toString('base64');
}

/**
 * Loads the models. Throws, with a message fit for an operator, when the
 * embedding model is not there or does not verify. A missing or broken
 * reranker is not an error: the host then serves embeddings only.
 */
export async function openModels({ modelsDir, threads, embedName, rerankName, rerank = true, manifest = loadManifest(modelsDir), warn = () => {} }) {
  const embedSpec = chooseModel(manifest, 'embed', embedName);
  if (!embedSpec) throw new Error('no embedding model is named in the manifest');
  const checked = await verifyModel(modelsDir, embedSpec);
  if (!checked.ok) throw new Error(checked.reason);
  const embed = await Model.load(embedSpec, modelDir(modelsDir, embedSpec.name), threads);
  const info = {
    embed: {
      name: embedSpec.name, revision: checked.revision, dims: embedSpec.dims, maxChars: embedSpec.maxChars,
      ...(embedSpec.minSimilarity === undefined ? {} : { minSimilarity: embedSpec.minSimilarity }),
    },
    rerank: null,
  };

  let reranker = null;
  if (rerank) {
    try {
      const rerankSpec = chooseModel(manifest, 'rerank', rerankName);
      if (rerankSpec) {
        const checkedRerank = await verifyModel(modelsDir, rerankSpec);
        if (checkedRerank.ok) {
          reranker = await Model.load(rerankSpec, modelDir(modelsDir, rerankSpec.name), threads);
          info.rerank = { name: rerankSpec.name, revision: checkedRerank.revision };
        } else {
          warn(`reranking is off: ${checkedRerank.reason}`);
        }
      }
    } catch (error) {
      warn(`reranking is off: ${error.message}`);
    }
  }
  return { embed, reranker, info };
}

/** Answers one request. Returns the fields of the answer, without the id. */
export async function answer(models, message) {
  if (message.op === 'info') return models.info;
  if (message.op === 'embed') {
    if (message.role !== 'query' && message.role !== 'passage') throw new Error('role must be "query" or "passage"');
    const vectors = await models.embed.embed(message.role, texts(message.texts, MAX_TEXTS, 'texts'));
    return { dims: models.info.embed.dims, vectors: encodeVectors(vectors, models.info.embed.dims) };
  }
  if (message.op === 'rerank') {
    if (!models.reranker) throw new Error('this host has no reranker');
    if (typeof message.query !== 'string') throw new Error('query must be a string');
    return { scores: await models.reranker.rerank(message.query.slice(0, MAX_CHARS), texts(message.passages, MAX_PASSAGES, 'passages')) };
  }
  throw new Error(`unknown op ${JSON.stringify(message.op)}`);
}

export async function serve(options, { input = process.stdin, output = process.stdout, errors = process.stderr } = {}) {
  const loading = openModels({ ...options, warn: (text) => errors.write(`tm8-embed: ${text}\n`) });
  // Requests that arrive while the models load wait for them, in order.
  let chain = loading.then(() => undefined, () => undefined);
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null || !('id' in message)) return;
    chain = chain.then(async () => {
      let body;
      try {
        body = await answer(await loading, message);
      } catch (error) {
        body = { error: String(error?.message ?? error).slice(0, 500) };
      }
      output.write(`${JSON.stringify({ id: message.id, ...body })}\n`);
    });
  });
  const closed = new Promise((resolve) => lines.on('close', resolve));
  // Without its embedding model the program has nothing to serve: say why and stop.
  await loading;
  await closed;
  await chain;
}
