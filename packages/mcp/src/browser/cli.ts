#!/usr/bin/env node
/**
 * tm8-browser-guard — the agent-facing MCP server for one task's sandboxed browser.
 *
 *   tm8-browser-guard serve --task <id> --allow <host>[,<host>…] [--out <dir>] [--storage-state <file>]
 *   tm8-browser-guard publish --task <id> --dir <out-dir>
 *
 * `serve` creates a fresh evidence dir (or uses --out), launches packages/mcp/browser/sandbox.sh
 * (gVisor container: Playwright MCP + Chromium with the task's egress allowlist) and serves the
 * guarded tool set on stdio. No approval verifier is wired here yet (L4's lands behind
 * TM8_BRIDGE_ASKS), so every submit/pay/checkout/book/check-in is refused: fail closed.
 * `publish` attaches the evidence dir (actions.jsonl, step records, screenshots) to the task.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserGuard } from './guard.js';
import { chromiumEgressArgs, normalisePolicy } from './policy.js';
import { publishSteps } from './publish.js';
import { serveGuardStdio } from './server.js';
import { StepRecorder } from './step-log.js';
import { StdioUpstream } from './upstream.js';
import { serveRemoteBrowser } from './remote-cli.js';

export interface ParsedArgs {
  command: string;
  flags: Record<string, string>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const [command = '', ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 1) {
    const key = rest[i] ?? '';
    if (!key.startsWith('--')) throw new Error(`unexpected argument ${key}`);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value`);
    flags[key.slice(2)] = value;
    i += 1;
  }
  return { command, flags };
}

/** Location of sandbox.sh relative to this file (src/browser or dist/browser). */
export function defaultSandboxPath(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'browser', 'sandbox.sh');
}

async function main(argv: string[]): Promise<number> {
  const { command, flags } = parseArgs(argv);
  if (command === 'publish') {
    if (!flags.task || !flags.dir) throw new Error('publish needs --task and --dir');
    const result = await publishSteps(flags.dir, flags.task);
    process.stderr.write(`tm8-browser-guard: uploaded ${result.uploaded.length} file(s), ${result.failed.length} failed\n`);
    for (const f of result.failed) process.stderr.write(`  ${f.file}: ${f.stderr}\n`);
    return result.failed.length ? 1 : 0;
  }
  if (command === 'serve-simple') {
    if (Object.keys(flags).length) throw new Error('serve-simple accepts trusted session configuration only');
    const { serveSimpleBrowser } = await import('./simple-cli.js');
    await serveSimpleBrowser(process.env, process.stdin, process.stdout);
    return 0;
  }
  if (command === 'serve-remote') {
    if (Object.keys(flags).length) throw new Error('serve-remote accepts trusted configuration only');
    await serveRemoteBrowser(process.env, process.stdin, process.stdout);
    return 0;
  }
  if (command !== 'serve') throw new Error('usage: tm8-browser-guard serve-simple|serve-remote|serve|publish …');
  if (!flags.task || !flags.allow) throw new Error('serve needs --task and --allow');
  const policy = normalisePolicy({
    taskId: flags.task,
    allowedHosts: flags.allow.split(','),
    ...(flags['storage-state'] ? { storageStatePath: flags['storage-state'] } : {}),
  });
  const out = flags.out ?? mkdtempSync(join(tmpdir(), `tm8-browser-${policy.taskId.slice(0, 13)}-`));
  const recorder = new StepRecorder(out);
  const sandboxArgs = ['--out', out, '--egress', chromiumEgressArgs(policy).join('\n')];
  if (policy.storageStatePath) sandboxArgs.push('--storage-state', policy.storageStatePath);
  const upstream = new StdioUpstream({
    command: flags.sandbox ?? defaultSandboxPath(),
    args: sandboxArgs,
    onStderr: (line) => process.stderr.write(`${line}\n`),
  });
  process.stderr.write(`tm8-browser-guard: task ${policy.taskId}, allow ${policy.allowedHosts.join(',')}, evidence ${out}\n`);
  const guard = new BrowserGuard({ policy, upstream, recorder });
  await serveGuardStdio(guard, process.stdin, process.stdout);
  upstream.close();
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`tm8-browser-guard: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 2;
    },
  );
}
