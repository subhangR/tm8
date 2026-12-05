/**
 * Attach a browser run's evidence to its tm8 task as files: actions.jsonl plus every step record
 * and screenshot. Uses the tm8 CLI (`tm8 file upload --attach-to`), so it runs with the calling
 * session's own identity and permissions.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export type CommandRunner = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export const runCommand: CommandRunner = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

export interface PublishResult {
  uploaded: string[];
  failed: Array<{ file: string; stderr: string }>;
}

export function evidenceFiles(dir: string): string[] {
  const files: string[] = [];
  if (existsSync(join(dir, 'actions.jsonl'))) files.push('actions.jsonl');
  const steps = join(dir, 'steps');
  if (existsSync(steps)) {
    for (const f of readdirSync(steps).sort()) if (/^step-\d{4}\.(json|png)$/.test(f)) files.push(`steps/${f}`);
  }
  return files;
}

export async function publishSteps(
  dir: string,
  taskId: string,
  options: { run?: CommandRunner; tm8?: string; prefix?: string } = {},
): Promise<PublishResult> {
  const run = options.run ?? runCommand;
  const prefix = options.prefix ?? 'browser';
  const result: PublishResult = { uploaded: [], failed: [] };
  for (const rel of evidenceFiles(dir)) {
    const name = `${prefix}-${rel.replace(/\//g, '-')}`;
    const mime = rel.endsWith('.png') ? 'image/png' : rel.endsWith('.jsonl') ? 'application/x-ndjson' : 'application/json';
    const out = await run(options.tm8 ?? 'tm8', ['file', 'upload', join(dir, rel), '--name', name, '--mime', mime, '--attach-to', taskId]);
    if (out.code === 0) result.uploaded.push(rel);
    else result.failed.push({ file: rel, stderr: out.stderr.slice(0, 500) });
  }
  return result;
}
