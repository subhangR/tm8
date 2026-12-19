import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { ANTIGRAVITY_TOKEN_FILE, ANTIGRAVITY_TOKEN_FILENAMES } from '../src/credentials/antigravity.js';
import { PtyHostService } from '../src/pty/PtyHostService.js';
import { SpawnService } from '../src/spawn/SpawnService.js';
import { FakeGraph } from './fake-graph.js';

const auth = { identityId: 'identity-1', actorId: 'actor-1' };
const request = {
  spaceId: '11111111-1111-4111-8111-111111111111',
  teamMemberId: '22222222-2222-4222-8222-222222222222',
  model: 'gemini-4-hydrogen-medium',
  accessMode: 'acceptEdits' as const,
};
let root: string | undefined;
let pty: PtyHostService | undefined;
afterEach(async () => {
  pty?.shutdownAll();
  if (root) await rm(root, { recursive: true, force: true });
});

async function fixture(connected: boolean, tokenName: string = ANTIGRAVITY_TOKEN_FILE[2], companion = false) {
  root = await mkdtemp(join(tmpdir(), 'tm8-agy-session-'));
  const bin = join(root, 'bin');
  const project = join(root, 'repo');
  const homeDir = join(root, 'credentials', 'identity-1');
  const configDir = join(homeDir, 'antigravity');
  await mkdir(bin);
  await mkdir(project);
  const tokenFile = join(configDir, ANTIGRAVITY_TOKEN_FILE[0], ANTIGRAVITY_TOKEN_FILE[1], tokenName);
  await mkdir(dirname(tokenFile), { recursive: true });
  await writeFile(tokenFile, '{"fixture":true}');
  if (companion) await writeFile(`${tokenFile}-session`, '');
  await writeFile(join(bin, 'agy'), `#!${process.execPath}
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
// Like agy 1.6.1: a -unified token without its -session sibling is a signed-out home.
const tokenDir = join(process.env.HOME, '.gemini/antigravity-cli');
const signedIn = ${JSON.stringify(tokenName)}.endsWith('-unified')
  ? existsSync(join(tokenDir, ${JSON.stringify(tokenName)} + '-session')) : true;
const args = process.argv.slice(2);
if (args[0] === 'login') {
  process.exit(args[1] === '--status' && process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1' && signedIn
    && JSON.parse(readFileSync(join(process.env.HOME, '.gemini/antigravity-cli', ${JSON.stringify(tokenName)}), 'utf8')).fixture ? 0 : 2);
}
writeFileSync(join(process.env.HOME, 'launch.json'), JSON.stringify({
  args, signedIn, cwd: process.cwd(), home: process.env.HOME,
  googleKey: Boolean(process.env.GEMINI_API_KEY), openaiKey: Boolean(process.env.OPENAI_API_KEY),
}));
setInterval(() => {}, 1000);
`, { mode: 0o700 });
  pty = new PtyHostService();
  const graph = new FakeGraph({ workingDir: project, permissionMode: 'interactive' });
  const service = new SpawnService({
    graph, pty, nodeId: 'test-node', dataDir: join(root, 'node'),
    baseUrl: 'http://127.0.0.1:4614',
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: join(root, 'node-home'), GEMINI_API_KEY: 'fake-google-key',
      OPENAI_API_KEY: 'fake-openai-key' },
    credentialHome: { resolve: async () => connected ? { provider: 'antigravity', homeDir, configDir } : null },
  });
  return { configDir, graph, service };
}

it('starts the agy TUI on the member credential and passes the model, mode and first turn', async () => {
  const { configDir, graph, service } = await fixture(true);
  const result = await service.spawn(auth, request);
  expect(result.manifest.launch).toMatchObject({ tool: 'antigravity', model: request.model,
    effectiveCredentialSources: { antigravity: 'member' } });
  const prompts = graph.manifests.find(manifest => manifest.sessionId === result.sessionId)?.prompts;
  expect(prompts?.task).toBeTruthy();
  const sessionHome = join(root!, 'node', 'manifests', 'mcp-homes', result.sessionId, 'antigravity');
  const call = await vi.waitFor(async () => JSON.parse(await readFile(join(sessionHome, 'launch.json'), 'utf8')));
  expect(call).toMatchObject({ home: sessionHome, googleKey: false, openaiKey: false });
  expect(await readFile(join(sessionHome, ...ANTIGRAVITY_TOKEN_FILE), 'utf8')).toBe('{"fixture":true}');
  await expect(readFile(join(configDir, 'launch.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  const promptIndex = call.args.indexOf('--prompt-interactive');
  expect(promptIndex).toBeGreaterThan(0);
  expect(call.args.slice(0, 5)).toEqual(['--model', request.model, '--sandbox', '--mode', 'accept-edits']);
  expect(call.args[promptIndex + 1]).toContain(prompts?.task);
});

it('starts on the agy 1.6.1 token filename and copies it under the same name', async () => {
  const unified = ANTIGRAVITY_TOKEN_FILENAMES[0];
  expect(unified).toBe('antigravity-oauth-token-unified');
  const { service } = await fixture(true, unified, true);
  const result = await service.spawn(auth, request);
  const sessionHome = join(root!, 'node', 'manifests', 'mcp-homes', result.sessionId, 'antigravity');
  const call = await vi.waitFor(async () => JSON.parse(await readFile(join(sessionHome, 'launch.json'), 'utf8')));
  expect(await readFile(join(sessionHome, '.gemini', 'antigravity-cli', unified), 'utf8')).toBe('{"fixture":true}');
  // agy 1.6.1 reads a home without the -session sibling as signed out, so the agent sat at a blank TUI.
  expect(await readFile(join(sessionHome, '.gemini', 'antigravity-cli', `${unified}-session`), 'utf8')).toBe('');
  expect(call.signedIn).toBe(true);
  // A fresh home would open agy's first-run theme picker and swallow the task prompt.
  expect(JSON.parse(await readFile(join(sessionHome, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8')))
    .toEqual({ onboardingComplete: true });
});

it('refuses to start the agy TUI without the caller’s connected credential', async () => {
  const { configDir, service } = await fixture(false);
  await expect(service.spawn(auth, request)).rejects.toThrow('Connect your Google Antigravity login');
  await expect(readFile(join(configDir, 'launch.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});
