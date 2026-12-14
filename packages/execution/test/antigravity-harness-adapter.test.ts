import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTIGRAVITY_TOKEN_FILE, antigravityHomeEnv } from '../src/credentials/antigravity.js';
import { AntigravityHarnessAdapter, type HarnessSession, type LaunchMaterial } from '../src/runtime/index.js';
import { command, input, Recorder } from './harness-test-support.js';

const fakeAgy = `
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.argv[2] === 'login') {
  if (process.argv[3] !== '--status' || process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== '1') process.exit(2);
  const credential = JSON.parse(readFileSync(process.env.HOME + '/.gemini/antigravity-cli/antigravity-oauth-token', 'utf8'));
  process.exit(credential.fixture === 'valid' ? 0 : 1);
}
const conversation_id = '11111111-1111-4111-8111-111111111111';
const write = frame => console.log(JSON.stringify(frame));
for await (const line of createInterface({ input: process.stdin })) {
  const frame = JSON.parse(line);
  const prompt = frame.message.content;
  writeFileSync(process.env.HOME + '/captured.json', JSON.stringify({
    argv: process.argv.slice(2), frame, cwd: process.cwd(),
    inheritedDb: Boolean(process.env.TM8_DATABASE_URL), inheritedKey: Boolean(process.env.GEMINI_API_KEY),
  }));
  write({ event: 'init', conversation_id, init: { cwd: process.cwd() } });
  const step = body => write({ event: 'step_update', step_update: { conversation_id, ...body } });
  step({ step_type: 'user_input', step_index: 0, state: 'DONE' });
  if (prompt.endsWith('exit without result')) process.exit(8);
  if (prompt.endsWith('wait to cancel')) {
    await new Promise(() => { setInterval(() => {}, 1000); });
  }
  if (prompt.endsWith('provider refusal')) {
    write({ event: 'result', result: { conversation_id, status: 'ERROR', error: 'private-provider-diagnostic' } });
    continue;
  }
  step({ step_type: 'tool', step_index: 1, state: 'ACTIVE', tool_name: 'mcp__tm8__repo_read_file' });
  step({ step_type: 'tool', step_index: 1, state: 'DONE', tool_name: 'mcp__tm8__repo_read_file',
    tool_info: { parameters: { path: 'README.md' }, output: 'fixture file' } });
  step({ step_type: 'agent_response', step_index: 2, state: 'ACTIVE', text_delta: 'partial reply' });
  write({ event: 'result', result: { conversation_id, status: 'SUCCESS', response: 'complete reply',
    usage: { input_tokens: 22, output_tokens: 3, cache_read_tokens: 7 } } });
}
`;

const pathRoots: string[] = [];
const sessions: HarnessSession[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(sessions.splice(0).map(session => session.close('failure')));
  await Promise.all(pathRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function fixture(credential: 'valid' | 'invalid' = 'valid') {
  const root = await mkdtemp(join(tmpdir(), 'tm8-agy-harness-'));
  pathRoots.push(root);
  const script = join(root, 'agy.mjs');
  await writeFile(script, fakeAgy);
  const tokenFile = join(root, ...ANTIGRAVITY_TOKEN_FILE);
  await mkdir(dirname(tokenFile), { recursive: true });
  await writeFile(tokenFile, JSON.stringify({ fixture: credential }));
  const material: LaunchMaterial = {
    harness: 'antigravity', command: process.execPath, argvPrefix: [script], cwd: '/test/project',
    modelConfigDir: root, env: antigravityHomeEnv(root), instructionText: 'Follow TM8 instructions.',
    providerConfig: {}, mcpConfigPath: join(root, 'unused.json'), nativeTools: [],
    mcpServers: [
      { name: 'tm8', command: process.execPath, args: ['tools.mjs'], env: { TM8_CHAT_ID: 'chat1' }, cwd: '/test/project' },
      { name: 'unselected', command: process.execPath, args: ['tools.mjs'], env: {}, cwd: null },
    ],
    allowedTools: ['mcp__tm8__repo_read_file'],
  };
  const release = vi.fn();
  const launch = input(material, release);
  const config = { ...launch.config, target: { ...launch.config.target, model: 'gemini-4-hydrogen-medium' } };
  const adapter = new AntigravityHarnessAdapter({ nodeId: 'node-1', closeGraceMs: 100 });
  const open = async () => {
    const session = await adapter.open({ ...launch, config, mode: { kind: 'bootstrap', context: {
      schemaVersion: 1, snapshotId: 'snapshot', contentHash: 'history-match', renderedContext: 'Portable history.',
      manifest: [], coverage: { throughTurnOrdinal: 1, captureHighWater: 2, projectionPolicyVersion: 'v1',
        authorityScopeDigest: 'authority', logicalHistoryDigest: 'logical' },
    } } });
    sessions.push(session);
    return session;
  };
  return { config, open, root, release };
}

describe('Antigravity headless chat', () => {
  it('sends the prompt over stdin and preserves turn, tool, text and usage evidence', async () => {
    vi.stubEnv('TM8_DATABASE_URL', 'fixture-database-url');
    vi.stubEnv('GEMINI_API_KEY', 'fixture-node-key');
    const { config, open, root, release } = await fixture();
    const session = await open();
    const recorder = new Recorder(session);
    const turn = command(config, 'What changed?');
    expect(await session.submit(turn)).toMatchObject({ delivery: 'sent', acknowledgement: 'local_write' });
    await recorder.terminal();
    expect(recorder.events.map(event => event.payload)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'native_confirmed', native: expect.objectContaining({ nativeId: '11111111-1111-4111-8111-111111111111' }) }),
      expect.objectContaining({ kind: 'seed_acknowledged', seed: expect.objectContaining({ transport: 'current_turn_prefix', acknowledgement: 'turn_accepted' }) }),
      expect.objectContaining({ kind: 'tool', tool: expect.objectContaining({ state: 'completed', result: 'fixture file' }) }),
      expect.objectContaining({ kind: 'text', operation: 'append', text: 'partial reply' }),
      expect.objectContaining({ kind: 'text', operation: 'replace', text: 'complete reply' }),
      expect.objectContaining({ kind: 'usage', usage: expect.objectContaining({ inputTokens: 22, outputTokens: 3, cacheReadTokens: 7 }) }),
      { kind: 'terminal', outcome: 'completed', evidence: 'provider_terminal' },
    ]));
    const captured = JSON.parse(await readFile(join(root, 'captured.json'), 'utf8'));
    expect(captured).toMatchObject({ inheritedDb: false, inheritedKey: false, cwd: await realpath(join(root, 'workspace')),
      frame: { event: 'user', message: { content: expect.stringMatching(/Follow TM8 instructions.*Portable history.*Current user turn.*What changed\?/s) } } });
    expect(captured.argv).toEqual(expect.arrayContaining(['--model', 'gemini-4-hydrogen-high',
      '--input-format', '--output-format', 'stream-json', '--sandbox', '--disable-slash-commands']));
    expect(captured.argv).not.toContain('What changed?');
    expect(captured.argv).not.toContain('--dangerously-skip-permissions');
    expect(JSON.parse(await readFile(join(root, '.gemini/config/mcp_config.json'), 'utf8'))).toEqual({
      mcpServers: { tm8: { command: process.execPath, args: ['tools.mjs'], env: { TM8_CHAT_ID: 'chat1' },
        cwd: '/test/project', enabledTools: ['repo_read_file'] } },
    });
    expect(await session.close('shutdown')).toMatchObject({ exited: true, cleanup: 'complete' });
    await recorder.finished;
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('fails closed before dispatch when the isolated login cannot be verified', async () => {
    const { open, release } = await fixture('invalid');
    await expect(open()).rejects.toMatchObject({ failure: { code: 'credential_unavailable' } });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['exit without result', 'runtime_lost', 'process_exit'],
    ['provider refusal', 'failed', 'provider_terminal'],
  ])('reports %s without claiming a completed turn', async (prompt, outcome, evidence) => {
    const { config, open } = await fixture();
    const session = await open();
    const recorder = new Recorder(session);
    await session.submit(command(config, prompt));
    await recorder.terminal();
    expect(recorder.events.find(event => event.payload.kind === 'terminal')?.payload)
      .toEqual({ kind: 'terminal', outcome, evidence });
    expect(JSON.stringify(recorder.events)).not.toContain('private-provider-diagnostic');
  });

  it('cancels an in-flight turn and releases its resources after process exit', async () => {
    const { config, open, release } = await fixture();
    const session = await open();
    const recorder = new Recorder(session);
    const turn = command(config, 'wait to cancel');
    await session.submit(turn);
    await recorder.until(events => events.some(event => event.payload.kind === 'turn_accepted'));
    await expect(session.cancel(turn.attempt)).resolves.toMatchObject({ disposition: 'requested' });
    await recorder.finished;
    expect(recorder.events.map(event => event.payload)).toContainEqual({ kind: 'terminal', outcome: 'interrupted', evidence: 'process_exit' });
    await session.close('shutdown');
    expect(release).toHaveBeenCalledTimes(1);
  });
});
