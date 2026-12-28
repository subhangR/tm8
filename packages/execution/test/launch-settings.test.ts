// A session starts with the settings that were asked for, or it does not start (PLAN 1.3), and it keeps them when it is
// resumed. Before this, an effort the model does not have went to the command line all the same, and a resume had none.

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PtyHostService } from '../src/pty/PtyHostService.js';
import { SpawnService, type SpawnServiceOptions } from '../src/spawn/SpawnService.js';
import type { GitHubCredential, SpawnRequest } from '../src/spawn/types.js';
import { WorktreeManager } from '../src/worktree/index.js';
import { FakeGraph } from './fake-graph.js';

const AUTH = { identityId: 'identity-1' };
const ASK: SpawnRequest = {
  spaceId: '11111111-1111-4111-8111-111111111111', teamMemberId: '22222222-2222-4222-8222-222222222222',
};
const SESSION = '44444444-4444-4444-8444-444444444444';

let dataDir: string;
let pty: PtyHostService;
let graph: FakeGraph;
const service = (env: NodeJS.ProcessEnv, over: Partial<SpawnServiceOptions> = {}) =>
  new SpawnService({ graph, pty, baseUrl: 'http://127.0.0.1:4614', dataDir, nodeId: 'test-node', env: { PATH: process.env.PATH ?? '', ...env }, ...over });

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'tm8-launch-settings-'));
  graph = new FakeGraph({ workingDir: dataDir });
  pty = new PtyHostService();
});
afterEach(async () => {
  pty.shutdownAll();
  await rm(dataDir, { recursive: true, force: true });
});

describe('a start whose settings cannot be met', () => {
  it.each<[string, Partial<SpawnRequest>, string]>([
    ['an effort the model does not have', { model: 'gpt-5.6-sol', agentTool: 'codex', reasoningEffort: 'ultra' },
      'gpt-5.6-sol does not take reasoning effort ultra. It takes low, medium, high, xhigh or max.'],
    ['an effort nobody knows', { model: 'claude-opus-5-5', reasoningEffort: 'turbo' as never },
      'claude-opus-5-5 does not take reasoning effort turbo. It takes low, medium, high, xhigh or max.'],
    ['the effort of a teammate’s own model', { reasoningEffort: 'ultra' },
      'claude-opus-5-5 does not take reasoning effort ultra. It takes low, medium, high, xhigh or max.'],
    ['an effort that no model of its tool has, for a model nobody has an entry for', { model: 'claude-of-tomorrow', reasoningEffort: 'ultra' },
      'claude-code does not take reasoning effort ultra. It takes low, medium, high, xhigh or max.'],
    ['a model of another tool', { model: 'gpt-5.6-sol', agentTool: 'claude-code' }, 'gpt-5.6-sol runs on codex, not on claude-code.'],
    ['a base for a folder that is no copy', { workdir: { mode: 'project', baseRef: 'origin/main' } },
      'A base ref (origin/main) is for a working copy of its own, and this start asks for the project folder.'],
  ])('is refused before there is a session: %s', async (_name, asked, reason) => {
    graph = new FakeGraph({ workingDir: dataDir, model: 'claude-opus-5-5' });
    await expect(service({ TM8_AGENT_CMD: 'echo-agent' }).spawn(AUTH, { ...ASK, ...asked }))
      .rejects.toMatchObject({ code: 'invalid_input', message: reason });
    expect(graph.created).toEqual([]);
  });

  it.each(['xhigh', 'max'] as const)('starts what can be met, and records it: %s', async (reasoningEffort) => {
    const { manifest } = await service({ TM8_AGENT_CMD: 'echo-agent' }).spawn(AUTH, { ...ASK, model: 'claude-opus-5-5', reasoningEffort });
    expect(manifest.launch).toMatchObject({ model: 'claude-opus-5-5', reasoningEffort });
  });

  it('does not judge a model it has no entry for', async () => {
    const { manifest } = await service({ TM8_AGENT_CMD: 'echo-agent' }).spawn(AUTH, { ...ASK, model: 'claude-of-tomorrow', reasoningEffort: 'xhigh' });
    expect(manifest.launch).toMatchObject({ model: 'claude-of-tomorrow', reasoningEffort: 'xhigh' });
  });
});

describe('what a start could not have is said before it', () => {
  const NOT_LINKED = Object.assign(new Error('project is not linked to this space'), { code: 'not_found', details: { reason: 'project_not_linked' } });
  const withoutProject = () => { graph = new FakeGraph({ workingDir: dataDir, model: 'claude-opus-5-5', withProject: false }); };
  const project = (change: object) => {
    const load = graph.loadSpawnContext.bind(graph);
    graph.loadSpawnContext = async (auth, input) => { const context = await load(auth, input); return { ...context, project: { ...context.project!, ...change } }; };
  };
  /** A project folder that is a repository with one commit on `main`. */
  const repository = () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', dataDir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'ignore' });
    git('init', '-b', 'main');
    git('commit', '--allow-empty', '-m', 'first');
  };
  const ask = (asked: Partial<SpawnRequest>, over: Partial<SpawnServiceOptions> = {}) => service({}, over).unmetSetting(AUTH, { ...ASK, ...asked });

  it.each<[string, () => void, Partial<SpawnRequest>, string, string]>([
    ['an effort its teammate’s model does not take', () => {}, { reasoningEffort: 'ultra' },
      'reasoningEffort', 'claude-opus-5-5 does not take reasoning effort ultra. It takes low, medium, high, xhigh or max.'],
    ['a model of another tool', () => {}, { model: 'gpt-5.6-sol', agentTool: 'claude-code' }, 'model', 'gpt-5.6-sol runs on codex, not on claude-code.'],
    ['a project of another Space', () => { graph.loadSpawnContext = async () => { throw NOT_LINKED; }; }, { projectId: 'p' },
      'projectId', 'The project is not in this Space.'],
    ['a project nobody has trusted', () => project({ trust: 'untrusted' }), { projectId: 'p' }, 'projectId', 'The project is not trusted on this server yet.'],
    ['a project whose folder is gone', () => project({ workingDir: '/nowhere/at/all' }), { projectId: 'p' },
      'projectId', 'The folder of the project is not on this server.'],
    ['an empty folder, and a project', () => {}, { projectId: 'p', workdir: { mode: 'scratch' } }, 'workdir', 'An empty folder has no project in it.'],
    ['a copy of nothing', withoutProject, { workdir: { mode: 'worktree' } }, 'workdir', 'A copy of its own is made from a project, and there is none.'],
    ['the folder of no project', withoutProject, { workdir: { mode: 'project' } }, 'workdir', 'The project folder needs a project, and there is none.'],
    ['a base for a folder that is no copy', () => {}, { projectId: 'p', workdir: { mode: 'project', baseRef: 'origin/main' } },
      'workdir', 'A base ref (origin/main) is for a working copy of its own, and this start asks for the project folder.'],
    ['a copy of a folder that is no repository', () => {}, { projectId: 'p', workdir: { mode: 'worktree' } },
      'workdir', 'The folder of the project is no Git repository, so there can be no copy of it.'],
    ['a copy of a project without a commit', () => { execFileSync('git', ['init', '-b', 'main', dataDir], { stdio: 'ignore' }); }, { projectId: 'p', workdir: { mode: 'worktree' } },
      'workdir', 'The project has no commits yet, so there can be no copy of it.'],
    ['a copy from a branch that is gone', repository, { projectId: 'p', workdir: { mode: 'worktree', baseRef: 'origin/gone' } },
      'workdir', 'There is no origin/gone in the project.'],
    ['a profile that was retired', () => { graph.resolveInteractionProfile = async () => { throw Object.assign(new Error('retired'), { code: 'invariant_violation' }); }; },
      { interactionProfileId: 'x' }, 'interactionProfileId', 'The interaction profile is not active, or not in this Space.'],
    ['a login that the Space does not have', () => {}, { credentialSource: 'space' }, 'credentialSource', 'This Space has no Claude login that can be used.'],
    ['a login of its person, who has none', () => {}, { credentialSource: 'member' },
      'credentialSource', 'The person it runs for has no Claude login, or this Space does not allow it.'],
  ])('%s', async (_name, change, asked, setting, why) => {
    graph = new FakeGraph({ workingDir: dataDir, model: 'claude-opus-5-5' });
    change();
    expect(await ask(asked, { worktrees: new WorktreeManager({ worktreeRoot: join(dataDir, 'copies') }), credentialHome: { resolve: async () => null } }))
      .toEqual({ setting, why });
    expect(graph.created, 'and nothing is started').toEqual([]);
  });

  it('a login of its person, who has one for the tool and none for GitHub', async () => {
    const withGitHub = (login: GitHubCredential | null) => ask({ credentialSource: 'member' }, {
      credentialHome: { resolve: async () => ({ provider: 'anthropic', homeDir: dataDir, configDir: dataDir }) },
      gitHubCredentials: { resolve: async () => login },
    });
    expect(await withGitHub(null)).toEqual({ setting: 'credentialSource', why: 'The person it runs for has no GitHub login, or this Space does not allow it.' });
    expect(await withGitHub({ provider: 'github', login: 'mia', token: 'not-a-token' })).toBeNull();
  });

  it('nothing, when it could have them all', async () => {
    graph = new FakeGraph({ workingDir: dataDir, model: 'claude-opus-5-5' });
    repository();
    expect(await ask({ reasoningEffort: 'max', projectId: 'p', workdir: { mode: 'worktree', baseRef: 'main' }, credentialSource: 'node', interactionProfileId: 'x' },
      { worktrees: new WorktreeManager({ worktreeRoot: join(dataDir, 'copies') }) })).toBeNull();
  });

  it('and trouble that is no setting stays trouble', async () => {
    graph.loadSpawnContext = async () => { throw new Error('the database is away'); };
    await expect(ask({ reasoningEffort: 'max' })).rejects.toThrow('the database is away');
  });
});

it('a resumed session has the effort it was started with', async () => {
  graph.resumeInfo = {
    sessionId: SESSION, spaceId: ASK.spaceId, teamMemberId: ASK.teamMemberId, parentSessionId: null, projectId: null, taskIds: [],
    workdirMode: 'project', workdirPath: dataDir, mode: 'worker', model: 'claude-opus-5-5', agentTool: 'claude-code', title: 'Work',
    status: 'failed', nativeSessionId: '55555555-5555-4555-8555-555555555555', agentConfigDir: null,
  };
  graph.postures.set(SESSION, { accessMode: 'auto', permissionMode: 'auto', reasoningEffort: 'max' });
  // A replay answers with the command line and starts nothing.
  graph.resumeReplayed = true;
  const { command, manifest } = await service({}).resume(AUTH, { sessionId: SESSION });
  expect(command).toContain('--effort max');
  expect(manifest.launch.reasoningEffort).toBe('max');
});
