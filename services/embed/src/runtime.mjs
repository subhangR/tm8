/**
 * Running a model: tokenizer, padding, ONNX Runtime on CPU, pooling, scoring.
 *
 * Nothing here downloads anything. A model is loaded from a directory whose
 * files `store.mjs` has already verified.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Tokenizer } from '@huggingface/tokenizers';
import * as ort from 'onnxruntime-node';

/** Texts per ONNX Runtime call. Longer batches pad more and gain little on two threads. */
export const BATCH = 8;

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Cuts an encoding to `maxTokens`, keeping its last token (the separator) so
 * the model still sees a well-formed input. For a pair this shortens the
 * second text, which is the passage.
 */
export function truncate(encoding, maxTokens) {
  const { ids } = encoding;
  if (ids.length <= maxTokens) return encoding;
  const cut = (values) => [...values.slice(0, maxTokens - 1), values[values.length - 1]];
  return {
    ids: cut(ids),
    attention_mask: cut(encoding.attention_mask),
    token_type_ids: encoding.token_type_ids ? cut(encoding.token_type_ids) : undefined,
  };
}

/** Pads a batch of encodings to its longest member and packs it into tensors. */
export function pack(encodings, padId = 0) {
  const width = Math.max(...encodings.map((encoding) => encoding.ids.length));
  const rows = encodings.length;
  const ids = new BigInt64Array(rows * width).fill(BigInt(padId));
  const mask = new BigInt64Array(rows * width);
  const types = new BigInt64Array(rows * width);
  encodings.forEach((encoding, row) => {
    for (let column = 0; column < encoding.ids.length; column += 1) {
      const at = row * width + column;
      ids[at] = BigInt(encoding.ids[column]);
      mask[at] = BigInt(encoding.attention_mask[column]);
      types[at] = BigInt(encoding.token_type_ids?.[column] ?? 0);
    }
  });
  return { rows, width, ids, mask, types };
}

/**
 * One vector per row from the model's token outputs.
 *   cls   the first token's vector (BGE and most BERT retrievers)
 *   mean  the average over real tokens (E5, MiniLM sentence models)
 * A model that already returns one vector per text (rank 2) is used as it is.
 */
export function pool(data, dims, packed, pooling, normalize) {
  const { rows, width, mask } = packed;
  const size = dims.length === 2 ? dims[1] : dims[2];
  const out = [];
  for (let row = 0; row < rows; row += 1) {
    const vector = new Float32Array(size);
    if (dims.length === 2) {
      vector.set(data.subarray(row * size, (row + 1) * size));
    } else if (pooling === 'mean') {
      let count = 0;
      for (let column = 0; column < width; column += 1) {
        if (mask[row * width + column] === 0n) continue;
        count += 1;
        const at = (row * width + column) * size;
        for (let i = 0; i < size; i += 1) vector[i] += data[at + i];
      }
      if (count > 0) for (let i = 0; i < size; i += 1) vector[i] /= count;
    } else {
      vector.set(data.subarray(row * width * size, row * width * size + size));
    }
    if (normalize) {
      let norm = 0;
      for (let i = 0; i < size; i += 1) norm += vector[i] * vector[i];
      norm = Math.sqrt(norm);
      if (norm > 0) for (let i = 0; i < size; i += 1) vector[i] /= norm;
    }
    out.push(vector);
  }
  return out;
}

const sigmoid = (value) => 1 / (1 + Math.exp(-value));

/**
 * A relevance score in 0..1 per row from a cross-encoder's logits: one logit
 * is squashed; two are read as (not relevant, relevant).
 */
export function relevance(data, dims) {
  const rows = dims[0];
  const columns = dims.length > 1 ? dims[1] : 1;
  const out = [];
  for (let row = 0; row < rows; row += 1) {
    if (columns === 1) out.push(sigmoid(data[row]));
    else out.push(sigmoid(data[row * columns + columns - 1] - data[row * columns]));
  }
  return out;
}

export class Model {
  constructor(spec, tokenizer, session, padId) {
    this.spec = spec;
    this.tokenizer = tokenizer;
    this.session = session;
    this.padId = padId;
    this.wantsTypes = session.inputNames.includes('token_type_ids');
  }

  static async load(spec, dir, threads) {
    const tokenizerJson = readJson(join(dir, 'tokenizer.json'));
    const tokenizerConfig = readJson(join(dir, 'tokenizer_config.json'));
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
    const padToken = typeof tokenizerConfig.pad_token === 'string' ? tokenizerConfig.pad_token : tokenizerConfig.pad_token?.content;
    const padId = (padToken ? tokenizer.token_to_id(padToken) : undefined) ?? 0;
    const session = await ort.InferenceSession.create(join(dir, spec.onnx), {
      executionProviders: ['cpu'],
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
      executionMode: 'sequential',
      graphOptimizationLevel: 'all',
    });
    for (const needed of ['input_ids', 'attention_mask']) {
      if (!session.inputNames.includes(needed)) throw new Error(`${spec.name}: the ONNX file has no ${needed} input`);
    }
    return new Model(spec, tokenizer, session, padId);
  }

  async run(encodings) {
    const packed = pack(encodings.map((encoding) => truncate(encoding, this.spec.maxTokens)), this.padId);
    const shape = [packed.rows, packed.width];
    const feeds = {
      input_ids: new ort.Tensor('int64', packed.ids, shape),
      attention_mask: new ort.Tensor('int64', packed.mask, shape),
    };
    if (this.wantsTypes) feeds.token_type_ids = new ort.Tensor('int64', packed.types, shape);
    const outputs = await this.session.run(feeds);
    return { packed, outputs };
  }

  /** `role` is "query" or "passage": retrieval models are trained with a different prefix for each. */
  async embed(role, texts) {
    const prefix = role === 'query' ? this.spec.queryPrefix : this.spec.passagePrefix;
    const vectors = new Array(texts.length);
    // Shortest first, so a batch pads to a length close to all of its members.
    const order = texts.map((text, index) => ({ index, encoding: this.tokenizer.encode(`${prefix}${text}`, { return_token_type_ids: true }) }))
      .sort((a, b) => a.encoding.ids.length - b.encoding.ids.length);
    for (let at = 0; at < order.length; at += BATCH) {
      const batch = order.slice(at, at + BATCH);
      const { packed, outputs } = await this.run(batch.map((item) => item.encoding));
      const output = outputs.last_hidden_state ?? outputs.sentence_embedding ?? outputs[this.session.outputNames[0]];
      const pooled = pool(output.data, output.dims, packed, this.spec.pooling, this.spec.normalize);
      batch.forEach((item, i) => { vectors[item.index] = pooled[i]; });
    }
    for (const vector of vectors) {
      if (vector.length !== this.spec.dims) throw new Error(`${this.spec.name} returned ${vector.length} dimensions; its manifest entry says ${this.spec.dims}`);
    }
    return vectors;
  }

  async rerank(query, passages) {
    const scores = new Array(passages.length);
    const order = passages.map((passage, index) => ({
      index, encoding: this.tokenizer.encode(query, { text_pair: passage, return_token_type_ids: true }),
    })).sort((a, b) => a.encoding.ids.length - b.encoding.ids.length);
    for (let at = 0; at < order.length; at += BATCH) {
      const batch = order.slice(at, at + BATCH);
      const { outputs } = await this.run(batch.map((item) => item.encoding));
      const output = outputs.logits ?? outputs[this.session.outputNames[0]];
      const scored = relevance(output.data, output.dims);
      batch.forEach((item, i) => { scores[item.index] = scored[i]; });
    }
    return scores;
  }

  async close() {
    await this.session.release?.();
  }
}
