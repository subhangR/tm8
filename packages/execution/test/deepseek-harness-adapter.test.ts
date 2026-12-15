import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeepSeekHarnessAdapter, type HarnessSession, type LaunchMaterial } from '../src/runtime/index.js';
import { command, input, Recorder } from './harness-test-support.js';

const adapter = new DeepSeekHarnessAdapter({ nodeId: 'node-a' });
let root: string;
let session: HarnessSession | undefined;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'tm8-deepseek-')); });
afterEach(async () => {
  await session?.close('shutdown');
  session = undefined;
  await rm(root, { recursive: true, force: true });
});

function prepare(release = () => {}, model = 'deepseek-v4-pro') {
  const material: LaunchMaterial = {
    harness: 'deepseek', command: process.execPath,
    argvPrefix: [fileURLToPath(new URL('../harness/deepseek-acp.mjs', import.meta.url))],
    cwd: root, modelConfigDir: root, mcpConfigPath: join(root, 'mcp.json'),
    env: { DSH_HOME: root, DEEPSEEK_API_KEY: 'fixture-only' },
    instructionText: 'trusted policy', providerConfig: {}, nativeTools: [],
    mcpServers: ['tm8', 'unselected'].map(name => ({
      name, command: process.execPath, args: ['bridge'], env: { TEST: 'test-grant' }, cwd: root,
    })),
    allowedTools: ['mcp__tm8__repo_read_file'],
  };
  const data = input(material, release);
  return { ...data, config: { ...data.config, target: { ...data.config.target, model } } };
}

it('confirms model and effort, emits ordered text and MCP calls and denies unselected tools', async () => {
  const release = vi.fn();
  const data = prepare(release);
  session = await adapter.open(data);
  const record = new Recorder(session);
  expect(session.opened.native.nativeId).toBe('deepseek-session');
  await session.submit(command(data.config));
  await record.terminal();
  await session.submit(command(data.config, 'unapproved', 2));
  await record.terminal(2);
  expect(record.events.map(e => e.payload.kind)).toEqual([
    'text', 'tool', 'tool', 'terminal', 'text', 'tool', 'tool', 'terminal',
  ]);
  expect(record.events[1]?.payload).toMatchObject({ tool: { origin: 'mcp', state: 'running', args: { path: 'a.ts' } } });
  expect(record.events[2]?.payload).toMatchObject({ tool: { state: 'completed', result: [{ text: 'ok' }] } });
  expect(record.events[6]?.payload).toMatchObject({ tool: { state: 'failed' } });
  expect(JSON.stringify(record.events)).not.toMatch(/test-grant|fixture-only/);
  await session.close('shutdown');
  expect(release).toHaveBeenCalledOnce();
});

it('interrupts one prompt without losing the session', async () => {
  const data = prepare();
  session = await adapter.open(data);
  const record = new Recorder(session);
  const turn = command(data.config, 'wait');
  await session.submit(turn);
  await record.until(events => events.some(e => e.payload.kind === 'text'));
  await session.cancel(turn.attempt);
  await record.terminal();
  expect(record.events.at(-1)?.payload).toMatchObject({ kind: 'terminal', outcome: 'interrupted' });
  await session.submit(command(data.config, 'again', 2));
  await record.terminal(2);
  expect(record.events.at(-1)?.payload).toMatchObject({ kind: 'terminal', outcome: 'completed' });
});

it('releases the launch if the provider lacks the requested model', async () => {
  const release = vi.fn();
  const data = prepare(release, 'unknown');
  await expect(adapter.open(data)).rejects.toMatchObject({ failure: { code: 'invalid_config' } });
  expect(release).toHaveBeenCalledOnce();
});
