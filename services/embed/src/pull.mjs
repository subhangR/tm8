/**
 * `tm8-embed pull`: fetch a model's files, verify them, and record what was
 * fetched. This is the only code in the package that touches the network, and
 * it runs when an operator asks, never while a search is being answered.
 *
 * Files come from the Hugging Face Hub by default
 * (`https://huggingface.co/<repo>/resolve/<revision>/<path>`); `--from` names
 * a mirror with the same layout, or a local directory that holds
 * `<name>/<path>` for a node with no network.
 *
 * A file is written beside its final place, hashed, checked against the
 * manifest's checksum when the manifest pins one, and only then moved in. The
 * record (`tm8-model.json`) is written last. Where the manifest does not pin a
 * checksum, the one recorded here is what every later load is verified against.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { modelDir, RECORD, sha256File, verifyModel } from './store.mjs';

export const HUB = 'https://huggingface.co';

function isDirectorySource(from) {
  return !/^https?:\/\//i.test(from);
}

export function fileUrl(base, model, path) {
  if (!model.repo) throw new Error(`${model.name} has no repo in the manifest; pull it with --from <directory>`);
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${base.replace(/\/+$/, '')}/${model.repo}/resolve/${encodeURIComponent(model.revision)}/${encoded}`;
}

async function download(url, target, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
  const hash = createHash('sha256');
  let size = 0;
  const body = Readable.fromWeb(response.body);
  body.on('data', (chunk) => {
    hash.update(chunk);
    size += chunk.length;
  });
  await pipeline(body, createWriteStream(target));
  return { sha256: hash.digest('hex'), size, commit: response.headers.get('x-repo-commit') };
}

/**
 * Fetches one model. Returns `{ name, revision, fetched, kept }`.
 * With `force` every file is fetched again; without it, a model that already
 * verifies is left alone.
 */
export async function pullModel(modelsDir, model, { from = HUB, force = false, fetchImpl = fetch, log = () => {} } = {}) {
  const dir = modelDir(modelsDir, model.name);
  if (!force) {
    const have = await verifyModel(modelsDir, model);
    if (have.ok) {
      log(`${model.name}: already here and verified`);
      return { name: model.name, revision: have.revision, fetched: 0, kept: Object.keys(model.files).length };
    }
  }
  mkdirSync(dir, { recursive: true });
  // The old record goes first: until the new one is written the model is not loadable.
  rmSync(join(dir, RECORD), { force: true });
  const files = {};
  let commit = null;
  let fetched = 0;
  for (const [path, pinned] of Object.entries(model.files)) {
    const final = join(dir, path);
    const partial = `${final}.part`;
    mkdirSync(dirname(final), { recursive: true });
    let got;
    if (isDirectorySource(from)) {
      const source = join(isAbsolute(from) ? from : resolve(from), model.name, path);
      if (!existsSync(source)) throw new Error(`${source} does not exist`);
      await copyFile(source, partial);
      got = { sha256: await sha256File(partial), size: statSync(partial).size, commit: null };
    } else {
      const url = fileUrl(from, model, path);
      log(`${model.name}: fetching ${path}`);
      got = await download(url, partial, fetchImpl);
    }
    if (pinned.sha256 && pinned.sha256 !== got.sha256) {
      rmSync(partial, { force: true });
      throw new Error(`${model.name}: ${path} has sha256 ${got.sha256}, the manifest pins ${pinned.sha256}. Nothing was installed.`);
    }
    renameSync(partial, final);
    files[path] = { sha256: got.sha256, size: got.size };
    commit = commit ?? got.commit;
    fetched += 1;
  }
  const record = {
    schema: 'tm8.embed.model.v1',
    name: model.name,
    kind: model.kind,
    source: isDirectorySource(from) ? { directory: true } : { base: from, repo: model.repo, revision: model.revision, commit },
    fetchedAt: new Date().toISOString(),
    files,
  };
  writeFileSync(join(dir, RECORD), `${JSON.stringify(record, null, 2)}\n`);
  const checked = await verifyModel(modelsDir, model);
  if (!checked.ok) throw new Error(checked.reason);
  for (const [path, pinned] of Object.entries(model.files)) {
    if (!pinned.sha256) log(`${model.name}: ${path} sha256 ${files[path].sha256} (not pinned in the manifest; recorded here)`);
  }
  return { name: model.name, revision: checked.revision, fetched, kept: 0 };
}
