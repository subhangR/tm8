#!/usr/bin/env node
/**
 * tm8-browser-guard — the agent-facing MCP server for a session's simple browser.
 *
 *   tm8-browser-guard serve-simple
 *
 * `serve-simple` reads its trusted session configuration from the environment the launch
 * boundary set (TM8_BROWSER_SIMPLE, TM8_BROWSER_SESSION_ID, TM8_BROWSER_OWNER_ID, the loopback
 * host pair, …) and serves the guarded simple browser on stdio. It accepts no flags.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

async function main(argv: string[]): Promise<number> {
  const { command, flags } = parseArgs(argv);
  if (command !== 'serve-simple') throw new Error('usage: tm8-browser-guard serve-simple');
  if (Object.keys(flags).length) throw new Error('serve-simple accepts trusted session configuration only');
  const { serveSimpleBrowser } = await import('./simple-cli.js');
  await serveSimpleBrowser(process.env, process.stdin, process.stdout);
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
