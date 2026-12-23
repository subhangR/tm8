// A session that the server brings back by itself after a restart (480) comes back as it was: the same login, model,
// effort, rights and folder. Nobody is there to notice a difference, so a difference is a refusal. A person who presses
// Resume gets what holds for them now, as before.

import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PtyHostService } from '../src/pty/PtyHostService.js';
import { SpawnService } from '../src/spawn/SpawnService.js';
import { resetSandboxProbeCache } from '../src/spawn/sandbox-probe.js';
import type { SessionLaunchPosture, WorkSessionResumeInfo } from '../src/spawn/types.js';
import { FakeGraph } from './fake-graph.js';

const SESSION = '44444444-4444-4444-8444-444444444444';
const NATIVE = '55555555-5555-4555-8555-555555555555';
const MIA = { identityId: 'mia' };
const COME_BACK = { endedAt: '2026-12-23T10:00:00.123456+00:00', by: '66666666-6666-4666-8666-666666666666', goOn: false };

let dataDir: string;
let project: string;
let graph: FakeGraph;
let pty: PtyHostService;
/** Whether Mia has a login of her own now, and how often it was asked for. And one for GitHub. */
let miaHasLogin: boolean;
let miaHasGitHub: boolean;
let loginsAsked: number;
let bound: unknown[];

const INFO = (): WorkSessionResumeInfo => ({
  sessionId: SESSION, spaceId: '11111111-1111-4111-8111-111111111111', teamMemberId: '22222222-2222-4222-8222-222222222222',
  parentSessionId: null, projectId: null, taskIds: [], workdirMode: 'project', workdirPath: project, mode: 'worker',
  model: 'claude-opus-5-5', agentTool: 'claude-code', title: 'Work', status: 'failed', nativeSessionId: NATIVE, agentConfigDir: null,
});
/** What the manifest says of its start. */
const STARTED: SessionLaunchPosture = {
  accessMode: 'auto', permissionMode: 'auto', reasoningEffort: 'max', harnessSurface: 'minimal',
  credentialSources: {} as SessionLaunchPosture['credentialSources'], effectiveCredentialSources: { anthropic: 'node', github: 'node' },
};

const service = (env: NodeJS.ProcessEnv = {}) => new SpawnService({
  graph, pty, baseUrl: 'http://127.0.0.1:4614', dataDir, nodeId: 'this-server',
  env: { PATH: `${join(dataDir, 'bin')}:${process.env.PATH ?? ''}`, HOME: join(dataDir, 'home'), ...env },
  credentialHome: {
    resolve: async () => {
      loginsAsked += 1;
      return miaHasLogin ? { provider: 'anthropic', homeDir: join(dataDir, 'mia'), configDir: join(dataDir, 'mia', 'anthropic') } : null;
    },
  },
  codexNetworkPreflight: async () => {},
  gitHubCredentials: { resolve: async () => (miaHasGitHub ? { provider: 'github', login: 'mia', token: 'not-a-token' } : null) },
  mcpBindings: { bind: async (_auth, input) => { bound.push(input); return []; } },
});
/** A stand-in for an agent's command line, found before a real one. */
const script = async (name: string, body: string) => {
  await writeFile(join(dataDir, 'bin', name), `#!/bin/sh\n${body}\n`);
  await chmod(join(dataDir, 'bin', name), 0o755);
};

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'tm8-come-back-'));
  project = join(dataDir, 'project');
  await mkdir(project);
  await mkdir(join(dataDir, 'bin'));
  // Not a real agent: it stays up and says what it is told.
  await script('claude', 'exec cat');
  graph = new FakeGraph({ workingDir: project });
  graph.resumeInfo = INFO();
  graph.postures.set(SESSION, STARTED);
  pty = new PtyHostService();
  [miaHasLogin, miaHasGitHub, loginsAsked, bound] = [false, false, 0, []];
});
afterEach(async () => {
  pty.shutdownAll();
  await rm(dataDir, { recursive: true, force: true });
});

describe('it comes back as it was', () => {
  it('on the same model, effort, rights and folder, through the door that takes it only once', async () => {
    const result = await service().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK });
    expect(result.command).toContain('--model \'claude-opus-5-5\' --effort max');
    expect(result.command).toMatch(new RegExp(`--resume '${NATIVE}'$`));
    expect(result.cwd).toBe(project);
    expect(result.manifest.launch).toMatchObject({ accessMode: 'auto', reasoningEffort: 'max' });
    expect(graph.resumes).toEqual([{
      sessionId: SESSION, clientMutationId: null, nodeId: 'this-server', comeBack: { endedAt: COME_BACK.endedAt, by: COME_BACK.by } }]);
    expect(bound, 'its connectors come back with it').toMatchObject([{ sessionId: SESSION, resume: true, comeBack: true }]);
    expect(pty.hasSession(SESSION)).toBe(true);
  });

  it('on the login it ran on, also when its person has connected one of their own since', async () => {
    miaHasLogin = true;
    await service().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK });
    expect(loginsAsked).toBe(0);
    expect(graph.credentialBindings.at(-1)!.launch.effectiveCredentialSources).toEqual({ anthropic: 'node', github: 'node' });
  });

  it('and not at all on another one when that login is gone', async () => {
    graph.postures.set(SESSION, { ...STARTED, effectiveCredentialSources: { anthropic: 'member', github: 'node' } });
    await expect(service().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK })).rejects.toMatchObject({ code: 'conflict' });
    expect(pty.hasSession(SESSION)).toBe(false);
    expect(graph.transitions.at(-1)).toMatchObject({ status: 'failed' });
  });

  it('told to go on when it was at work, and left at its prompt when it was not', async () => {
    const { command } = await service().resume(MIA, { sessionId: SESSION, comeBack: { ...COME_BACK, goOn: true } });
    const [, said] = command.split(`--resume '${NATIVE}' `);
    expect(said).toContain('kind="came_back"');
    expect(said).toContain(SESSION);
    expect(said).toMatch(/go on/);
  });

  it('without the GitHub login that is gone, and it is told so, at work or not', async () => {
    graph.postures.set(SESSION, { ...STARTED, effectiveCredentialSources: { anthropic: 'node', github: 'member' } });
    const back = async (goOn: boolean) => {
      const { command } = await service().resume(MIA, { sessionId: SESSION, comeBack: { ...COME_BACK, goOn } });
      pty.kill(SESSION, false);
      return command.split(`--resume '${NATIVE}'`)[1]!;
    };
    const gone = /GitHub login/;
    expect(await back(true)).toMatch(gone);
    expect(await back(true)).toMatch(/go on where you stopped/);
    expect(await back(false)).toMatch(gone);
    expect(await back(false)).not.toMatch(/go on where you stopped/);
    miaHasGitHub = true;
    expect(await back(true)).not.toMatch(gone);
    expect(await back(false)).toBe('');
  });
});

describe('a Codex session', () => {
  const codex = () => {
    graph = new FakeGraph({ workingDir: project, model: 'gpt-6.2-sol' });
    graph.resumeInfo = { ...INFO(), model: 'gpt-6.2-sol', agentTool: 'codex' };
  };
  const started = (sandboxDegraded: string | null): SessionLaunchPosture => ({
    ...STARTED, reasoningEffort: 'high', effectiveCredentialSources: { openai: 'node', github: 'node' }, sandboxDegraded });
  // Everything works but the sandbox, as on a machine that forbids it, or that is too busy to answer.
  beforeEach(async () => { resetSandboxProbeCache(); await script('codex', 'if [ "$1" = sandbox ]; then exit 1; fi\nexec cat'); });
  afterEach(() => { resetSandboxProbeCache(); });
  const server = () => service({ TM8_REQUIRE_CODEX_SANDBOX: '' });

  it('that ran in its sandbox never comes back without one: it waits', async () => {
    codex();
    graph.postures.set(SESSION, started(null));
    await expect(server().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK })).rejects.toMatchObject({
      message: 'It ran in a sandbox, and this server cannot give it one now.', detail: { reason: 'no_sandbox' } });
    expect([graph.resumes, graph.transitions]).toEqual([[], []]);
    // The same, not another refusal, where a server never starts one without.
    await expect(service({ TM8_REQUIRE_CODEX_SANDBOX: '1' }).resume(MIA, { sessionId: SESSION, comeBack: COME_BACK }))
      .rejects.toMatchObject({ detail: { reason: 'no_sandbox' } });
  });

  it('that had none is not worse off, and comes back', async () => {
    codex();
    graph.postures.set(SESSION, started('this machine forbids it'));
    const { command } = await server().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK });
    expect(command).toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(pty.hasSession(SESSION)).toBe(true);
  });
});

describe('it does not come back as something else', () => {
  it.each<[string, () => void, NodeJS.ProcessEnv, string]>([
    ['other rights, because the server starts agents with others now', () => {}, { TM8_PERMISSION_MODE: 'bypassPermissions' },
      'Its access was “auto”, and would be “fullAccess” now.'],
    ['the server’s own tools, because the server gives them to every agent now', () => {}, { TM8_HARNESS_SURFACE: 'inherit' },
      'Its set of tools was “minimal”, and would be “inherit” now.'],
    ['another folder, because the project moved', () => { graph.resumeInfo = { ...INFO(), workdirPath: '/somewhere/else' }; }, {},
      'Its folder was “/somewhere/else”, and would be'],
    ['another model, because nobody wrote down which it had', () => { graph.resumeInfo = { ...INFO(), model: null }; }, {},
      'Its model was “not recorded”, and would be'],
    ['nobody knows what, because its start is not on record', () => { graph.postures.delete(SESSION); }, {},
      'tm8 has no record of how it was started.'],
    ['nobody knows on what, because its login is not on record', () => { graph.postures.set(SESSION, { ...STARTED, effectiveCredentialSources: null }); }, {},
      'tm8 has no record of the login it ran on.'],
  ])('%s', async (_name, change, env, why) => {
    change();
    const refused = await service(env).resume(MIA, { sessionId: SESSION, comeBack: COME_BACK }).then(() => null, (error: Error) => error);
    expect(refused?.message).toContain(why);
    expect(refused).toMatchObject({ code: 'conflict' });
    // It was judged before anything was touched.
    expect([graph.resumes, graph.transitions, bound]).toEqual([[], [], []]);
  });

  it('nor once tm8 goes down: it would be started only to be cut off', async () => {
    const goingDown = service();
    // Asked in the middle of it, while it is judged and nothing has begun.
    const load = graph.loadSpawnContext.bind(graph);
    graph.loadSpawnContext = (auth, input) => { void goingDown.recordShutdown(MIA, 'SIGTERM'); return load(auth, input); };
    await expect(goingDown.resume(MIA, { sessionId: SESSION, comeBack: COME_BACK })).rejects.toMatchObject({ detail: { reason: 'going_down' } });
    expect([graph.resumes, graph.transitions]).toEqual([[], []]);
    expect(pty.hasSession(SESSION)).toBe(false);
  });

  it('nor when it is live as far as anybody knows: another server may hold it', async () => {
    graph.resumeInfo = { ...INFO(), status: 'running', nodeId: 'this-server' };
    await expect(service().resume(MIA, { sessionId: SESSION, comeBack: COME_BACK })).rejects.toMatchObject({ code: 'conflict' });
    expect([graph.resumes, graph.transitions]).toEqual([[], []]);
  });
});

it('a person who resumes it themselves still gets what holds now', async () => {
  graph.postures.set(SESSION, { ...STARTED, effectiveCredentialSources: { anthropic: 'node', github: 'node' } });
  miaHasLogin = true;
  const { command } = await service({ TM8_PERMISSION_MODE: 'bypassPermissions' }).resume(MIA, { sessionId: SESSION });
  expect(command).toContain('--dangerously-skip-permissions');
  expect(command).toMatch(new RegExp(`--resume '${NATIVE}'$`));
  expect(loginsAsked).toBe(1);
  expect(graph.resumes[0]).not.toHaveProperty('comeBack');
  expect(bound[0]).not.toHaveProperty('comeBack');
});
