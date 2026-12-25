/**
 * Model files on disk.
 *
 *   <models dir>/<name>/            the model's files, laid out as in its manifest entry
 *   <models dir>/<name>/tm8-model.json   the record: where each file came from and its sha256
 *
 * A model is usable only when every file its manifest entry lists is present
 * and matches the record, and the record matches any checksum the manifest
 * pins. The record is written by `pull` after the files are verified, so a
 * half-finished download is never loaded.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const RECORD = 'tm8-model.json';

export function modelDir(modelsDir, name) {
  return join(modelsDir, name);
}

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export function readRecord(modelsDir, name) {
  const path = join(modelDir(modelsDir, name), RECORD);
  if (!existsSync(path)) return null;
  try {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    return typeof record === 'object' && record !== null && typeof record.files === 'object' && record.files !== null ? record : null;
  } catch {
    return null;
  }
}

/**
 * Checks a model's files against its record and its manifest entry.
 * Returns `{ ok: true, revision }` or `{ ok: false, reason }`.
 *
 * The revision is the first 12 hex digits of the ONNX file's sha256: a model
 * whose weights changed is a different model to the search index, even under
 * the same name.
 */
export async function verifyModel(modelsDir, model) {
  const dir = modelDir(modelsDir, model.name);
  if (!existsSync(dir)) return { ok: false, reason: `${model.name} is not downloaded (run: tm8-embed pull)` };
  const record = readRecord(modelsDir, model.name);
  if (!record) return { ok: false, reason: `${model.name} has no ${RECORD}; its download did not finish (run: tm8-embed pull)` };
  for (const [path, pinned] of Object.entries(model.files)) {
    const file = join(dir, path);
    const recorded = record.files[path];
    if (!recorded || typeof recorded.sha256 !== 'string') return { ok: false, reason: `${model.name}: ${path} is not in its record (run: tm8-embed pull)` };
    if (pinned.sha256 && pinned.sha256 !== recorded.sha256) {
      return { ok: false, reason: `${model.name}: ${path} is not the file the manifest pins (run: tm8-embed pull)` };
    }
    if (!existsSync(file)) return { ok: false, reason: `${model.name}: ${path} is missing (run: tm8-embed pull)` };
    if (typeof recorded.size === 'number' && statSync(file).size !== recorded.size) {
      return { ok: false, reason: `${model.name}: ${path} changed size since it was downloaded (run: tm8-embed pull --force)` };
    }
    const actual = await sha256File(file);
    if (actual !== recorded.sha256) {
      return { ok: false, reason: `${model.name}: ${path} does not match its recorded checksum (run: tm8-embed pull --force)` };
    }
  }
  const onnx = record.files[model.onnx].sha256;
  return { ok: true, revision: onnx.slice(0, 12), record };
}
