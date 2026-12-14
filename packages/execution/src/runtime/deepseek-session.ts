/** Terminal entry point shared by task launches and standalone work sessions. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { sessionMcpServers, type SessionMcpCommands } from '../spawn/session-mcp.js';
import { DeepSeekClient } from './deepseek-acp.js';
import { HarnessRuntimeError } from './HarnessRegistry.js';

interface Options {
  model: string;
  effort: string | null;
  access: 'fullAccess' | 'safe' | 'plan' | 'auto' | 'acceptEdits';
  servers: SessionMcpCommands;
}

async function run(options: Options, initial?: string) {
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek key');
  const cwd = process.cwd();
  const home = await mkdtemp(join(tmpdir(), 'tm8-dsh-'));
  const readOnly = options.access === 'safe' || options.access === 'plan';
  const mode = options.access === 'fullAccess' ? 'danger-full-access' : readOnly ? 'read-only' : 'workspace-write';
  const servers = sessionMcpServers(options.servers, process.env, cwd);
  const client = new DeepSeekClient({
    command: 'dsh', argv: [], cwd, servers, model: options.model, effort: options.effort,
    env: { ...process.env, DSH_HOME: home, DSH_PERMISSION_MODE: mode },
    onPermission: tool => !readOnly && servers.some(server => tool.startsWith(`mcp__${server.name}__`)),
    onUpdate(event) {
      const text = event.kind === 'text' ? event.text : `\n· ${event.name} — ${event.state}\n`;
      process.stdout.write(text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''));
    },
  });
  const reader = createInterface({ input: process.stdin });
  let busy = false;
  reader.on('SIGINT', () => busy ? client.cancel() : reader.close());
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { reader.close(); client.kill(); });
  void client.exited.then(() => reader.close());
  async function submit(text: string) {
    busy = true;
    const outcome = await client.prompt(text);
    busy = false;
    process.stdout.write(outcome === 'completed' ? '\n' : `\nDeepSeek turn ${outcome}.\n`);
  }
  try {
    await client.open();
    process.stdout.write(`Meta Harness · DeepSeek · ${options.model}\n`);
    const lines = reader[Symbol.asyncIterator]();
    if (initial) await submit(initial);
    while (true) {
      process.stdout.write('› ');
      const line = await lines.next();
      if (line.done || line.value === '/exit') break;
      if (line.value.trim()) await submit(line.value);
    }
  } finally {
    reader.close();
    await client.close();
    await rm(home, { recursive: true, force: true });
  }
}

void run(JSON.parse(process.argv[2]!), process.argv[3]).catch(error => {
  console.error(error instanceof HarnessRuntimeError ? error.failure.safeMessage :
    'Could not run DeepSeek. Check the dsh installation and your personal key in Agent logins.');
  process.exitCode = 1;
});
