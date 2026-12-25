/**
 * tm8-embed — the local model host for tm8 search.
 *
 *   tm8-embed serve  [--models <dir>] [--threads N] [--no-rerank]
 *   tm8-embed pull   [--models <dir>] [--from <url or directory>] [--force] [--no-rerank]
 *   tm8-embed check  [--models <dir>] [--threads N]
 *   tm8-embed list   [--models <dir>]
 *
 * The models directory is `--models`, else `TM8_SEARCH_MODELS_DIR`, else
 * `<TM8_DATA_DIR>/models`, else `~/.tm8/models`. Which models run is the
 * manifest's default, or `TM8_EMBED_MODEL` and `TM8_RERANK_MODEL`.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

import { chooseModel, loadManifest } from './manifest.mjs';
import { HUB, pullModel } from './pull.mjs';
import { openModels, serve } from './serve.mjs';
import { verifyModel } from './store.mjs';

const USAGE = `tm8-embed: the local model host for tm8 search

  tm8-embed serve  [--models <dir>] [--threads N] [--no-rerank]   answer the tm8 server on stdin/stdout
  tm8-embed pull   [--models <dir>] [--from <url|dir>] [--force] [--no-rerank]   fetch and verify the models
  tm8-embed check  [--models <dir>] [--threads N]                 load the models and run them once
  tm8-embed list   [--models <dir>]                               show the known models and which are here

Models directory: --models, else TM8_SEARCH_MODELS_DIR, else <TM8_DATA_DIR>/models, else ~/.tm8/models.
Model choice: TM8_EMBED_MODEL and TM8_RERANK_MODEL, else the manifest's defaults.
`;

export function parseArgs(argv, env = process.env) {
  const [command, ...rest] = argv;
  const options = {
    command: command ?? 'help',
    modelsDir: env.TM8_SEARCH_MODELS_DIR?.trim() || (env.TM8_DATA_DIR?.trim() ? join(env.TM8_DATA_DIR.trim(), 'models') : join(homedir(), '.tm8', 'models')),
    threads: 2,
    rerank: true,
    force: false,
    from: env.TM8_MODELS_BASE_URL?.trim() || HUB,
    embedName: env.TM8_EMBED_MODEL?.trim() || undefined,
    rerankName: env.TM8_RERANK_MODEL?.trim() || undefined,
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const value = () => {
      i += 1;
      if (rest[i] === undefined) throw new Error(`${arg} needs a value`);
      return rest[i];
    };
    if (arg === '--models') options.modelsDir = value();
    else if (arg === '--threads') {
      const threads = Number(value());
      if (!Number.isInteger(threads) || threads < 1 || threads > 64) throw new Error('--threads must be a whole number from 1 to 64');
      options.threads = threads;
    } else if (arg === '--from') options.from = value();
    else if (arg === '--no-rerank') options.rerank = false;
    else if (arg === '--force') options.force = true;
    else if (arg === '--help' || arg === '-h') options.command = 'help';
    else throw new Error(`unknown argument ${arg}`);
  }
  return options;
}

const cosine = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);

async function check(options, out) {
  const started = Date.now();
  const models = await openModels({ ...options, warn: (text) => out(`note: ${text}`) });
  const loadedMs = Date.now() - started;
  const report = { models: models.info, loadMs: loadedMs };

  const passages = [
    'The deploy pipeline takes twelve minutes on the staging cluster after caching.',
    'Invoices are exported to CSV for the finance team every month.',
  ];
  let at = Date.now();
  const [query] = await models.embed.embed('query', ['how long does a deployment take']);
  report.queryMs = Date.now() - at;
  at = Date.now();
  const vectors = await models.embed.embed('passage', passages);
  report.passageMs = Math.round((Date.now() - at) / passages.length);
  report.similarity = { related: Number(cosine(query, vectors[0]).toFixed(3)), unrelated: Number(cosine(query, vectors[1]).toFixed(3)) };
  report.embedOk = report.similarity.related > report.similarity.unrelated;

  if (models.reranker) {
    at = Date.now();
    const scores = await models.reranker.rerank('how long does a deployment take', passages);
    report.rerankMs = Math.round((Date.now() - at) / passages.length);
    report.rerank = { related: Number(scores[0].toFixed(3)), unrelated: Number(scores[1].toFixed(3)) };
    report.rerankOk = scores[0] > scores[1];
  }
  out(JSON.stringify(report, null, 2));
  return report.embedOk && (report.rerankOk ?? true) ? 0 : 1;
}

async function list(options, out) {
  const manifest = loadManifest(options.modelsDir);
  for (const model of Object.values(manifest.models)) {
    const state = await verifyModel(options.modelsDir, model);
    const chosen = [options.embedName ?? manifest.defaults.embed, options.rerankName ?? manifest.defaults.rerank].includes(model.name);
    out(`${chosen ? '*' : ' '} ${model.name}  ${model.kind}  ${state.ok ? `ready (${state.revision})` : 'not downloaded'}`);
  }
  out(`models directory: ${options.modelsDir}`);
  return 0;
}

async function pull(options, out) {
  const manifest = loadManifest(options.modelsDir);
  const wanted = [chooseModel(manifest, 'embed', options.embedName)];
  if (options.rerank) wanted.push(chooseModel(manifest, 'rerank', options.rerankName));
  for (const model of wanted) {
    if (!model) continue;
    const result = await pullModel(options.modelsDir, model, { from: options.from, force: options.force, log: out });
    out(`${result.name}: ready (${result.revision})`);
  }
  return 0;
}

export async function main(argv, { out = (text) => process.stderr.write(`${text}\n`), env = process.env } = {}) {
  let options;
  try {
    options = parseArgs(argv, env);
  } catch (error) {
    out(`tm8-embed: ${error.message}`);
    return 64;
  }
  try {
    if (options.command === 'serve') {
      await serve(options);
      return 0;
    }
    if (options.command === 'pull') return await pull(options, out);
    if (options.command === 'check') return await check(options, (text) => process.stdout.write(`${text}\n`));
    if (options.command === 'list') return await list(options, (text) => process.stdout.write(`${text}\n`));
    out(USAGE);
    return options.command === 'help' ? 0 : 64;
  } catch (error) {
    out(`tm8-embed: ${error.message}`);
    return 2;
  }
}
