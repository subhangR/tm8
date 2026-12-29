import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';

import { parseArgs } from '../src/cli.mjs';
import { BIN, cosine, emptyModelsDir, tinyModelsDir } from './helpers.mjs';

/** Runs the program with the given lines on stdin; resolves when it exits. */
function run(args, lines = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => resolve({
      code, stdout, stderr,
      get answers() { return stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line)); },
    }));
    child.stdin.end(lines.map((line) => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join(''));
  });
}

function vectors(answer) {
  const bytes = Buffer.from(answer.vectors, 'base64');
  const count = bytes.length / 4 / answer.dims;
  return Array.from({ length: count }, (_, row) => Array.from({ length: answer.dims }, (_, i) => bytes.readFloatLE((row * answer.dims + i) * 4)));
}

test('serve describes its models, embeds and reranks, one answer per request', async () => {
  const dir = await tinyModelsDir();
  const { code, answers } = await run(['serve', '--models', dir, '--threads', '1'], [
    { id: 1, op: 'info' },
    { id: 2, op: 'embed', role: 'passage', texts: ['car price', 'vehicle cost', 'garden flower'] },
    { id: 'q', op: 'embed', role: 'query', texts: [] },
    { id: 3, op: 'rerank', query: 'car', passages: ['a relevant car', 'unrelated garden'] },
  ]);
  assert.equal(code, 0);
  assert.deepEqual(answers.map((answer) => answer.id), [1, 2, 'q', 3]);
  assert.equal(answers[0].embed.name, 'tiny-embed');
  assert.equal(answers[0].embed.dims, 8);
  assert.equal(answers[0].embed.minSimilarity, 0.3);
  assert.match(answers[0].embed.revision, /^[0-9a-f]{12}$/);
  assert.equal(answers[0].rerank.name, 'tiny-rerank');
  const [car, vehicle, garden] = vectors(answers[1]);
  assert.ok(cosine(car, vehicle) > 0.99 && cosine(car, garden) < 0.01);
  assert.deepEqual([answers[2].dims, answers[2].vectors], [8, '']);
  assert.ok(answers[3].scores[0] > 0.9 && answers[3].scores[1] < 0.1);
});

test('a bad request gets an error and the program keeps serving', async () => {
  const dir = await tinyModelsDir();
  const { code, answers } = await run(['serve', '--models', dir], [
    'not json',
    { op: 'embed', texts: ['no id, so no answer'] },
    { id: 1, op: 'embed', role: 'document', texts: ['x'] },
    { id: 2, op: 'embed', role: 'query', texts: 'car' },
    { id: 3, op: 'embed', role: 'query', texts: Array.from({ length: 65 }, () => 'car') },
    { id: 4, op: 'rerank', query: 7, passages: [] },
    { id: 5, op: 'translate' },
    { id: 6, op: 'embed', role: 'query', texts: ['x'.repeat(100_000)] },
  ]);
  assert.equal(code, 0);
  assert.deepEqual(answers.map((answer) => answer.id), [1, 2, 3, 4, 5, 6]);
  assert.match(answers[0].error, /role must be/);
  assert.match(answers[1].error, /at most 64 strings/);
  assert.match(answers[2].error, /at most 64 strings/);
  assert.match(answers[3].error, /query must be a string/);
  assert.match(answers[4].error, /unknown op/);
  assert.equal(answers[5].dims, 8);
});

test('without its embedding model the program says why and exits', async () => {
  const { code, stderr, answers } = await run(['serve', '--models', emptyModelsDir()], [{ id: 1, op: 'info' }]);
  assert.equal(code, 2);
  assert.match(stderr, /tiny-embed is not downloaded \(run: tm8-embed pull\)/);
  assert.ok(answers.every((answer) => 'error' in answer));
});

test('a missing reranker, or --no-rerank, leaves embeddings on', async () => {
  const dir = await tinyModelsDir();
  const off = await run(['serve', '--models', dir, '--no-rerank'], [{ id: 1, op: 'info' }, { id: 2, op: 'rerank', query: 'q', passages: ['p'] }]);
  assert.equal(off.answers[0].rerank, null);
  assert.match(off.answers[1].error, /no reranker/);

  const unknown = await run(['serve', '--models', dir], [{ id: 1, op: 'info' }], { TM8_RERANK_MODEL: 'ms-marco-MiniLM-L-6-v2' });
  assert.equal(unknown.code, 0);
  assert.equal(unknown.answers[0].embed.name, 'tiny-embed');
  assert.equal(unknown.answers[0].rerank, null);
  assert.match(unknown.stderr, /reranking is off/);
});

test('list and pull report on the models directory', async () => {
  const dir = emptyModelsDir();
  const before = await run(['list', '--models', dir]);
  assert.equal(before.code, 0);
  assert.match(before.stdout, /\* tiny-embed {2}embed {2}not downloaded/);
  const pulled = await run(['pull', '--models', dir, '--from', new URL('./fixtures', import.meta.url).pathname]);
  assert.equal(pulled.code, 0, pulled.stderr);
  assert.match(pulled.stderr, /tiny-embed: ready \([0-9a-f]{12}\)/);
  assert.match(pulled.stderr, /tiny-rerank: ready/);
  const served = await run(['serve', '--models', dir], [{ id: 1, op: 'info' }]);
  assert.equal(served.answers[0].rerank.name, 'tiny-rerank');
});

test('arguments', () => {
  const base = parseArgs(['serve'], {});
  assert.equal(base.threads, 2);
  assert.equal(base.rerank, true);
  assert.match(base.modelsDir, /\.tm8\/models$/);
  assert.equal(parseArgs(['serve'], { TM8_DATA_DIR: '/data' }).modelsDir, '/data/models');
  assert.equal(parseArgs(['serve'], { TM8_DATA_DIR: '/data', TM8_SEARCH_MODELS_DIR: '/m' }).modelsDir, '/m');
  const full = parseArgs(['pull', '--models', '/x', '--threads', '4', '--no-rerank', '--force', '--from', '/mirror'], { TM8_EMBED_MODEL: 'e' });
  assert.deepEqual([full.modelsDir, full.threads, full.rerank, full.force, full.from, full.embedName], ['/x', 4, false, true, '/mirror', 'e']);
  assert.throws(() => parseArgs(['serve', '--threads', '0'], {}), /--threads/);
  assert.throws(() => parseArgs(['serve', '--models'], {}), /needs a value/);
  assert.throws(() => parseArgs(['serve', '--gpu'], {}), /unknown argument/);
});
