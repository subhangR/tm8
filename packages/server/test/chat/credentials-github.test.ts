/**
 * Chat gets the requester's own GitHub login (Settings → Agent logins) the way a
 * session does: GH_TOKEN/GITHUB_TOKEN plus a process-local git credential helper.
 * It never gets the node's token, and the space GitHub policy and link-bound
 * auth gate it exactly as they gate a launch.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitHubCredential, SpaceCredentialPort } from '@tm8/execution';
import { createChatCredentialEnvResolver } from '../../src/chat/credentials.js';
import type { ChatLaunchConfigInput } from '../../src/chat/runtime.js';
import type { Db } from '../../src/db/types.js';

const input: ChatLaunchConfigInput = {
  chatId: '019f0000-0000-7000-8000-000000000501', requesterIdentityId: 'human-a', requesterAuthKind: 'browser',
  teammateId: 'teammate-b', spaceId: 'space-a', model: 'claude-opus-5',
  provider: 'anthropic', agentTool: 'claude-code', chatMode: 'ask', cwd: '/tmp/chat', mode: 'new',
};
const TOKEN = `ghp_${'C'.repeat(36)}`;
const LOGIN: GitHubCredential = { provider: 'github', login: 'octo-human', token: TOKEN };

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function rig(options: {
  github?: GitHubCredential | null | Error;
  githubPolicy?: ('member' | 'space' | 'node')[];
} = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'tm8-chat-github-'));
  dirs.push(dataDir);
  const gitHubResolve = vi.fn(async () => {
    if (options.github instanceof Error) throw options.github;
    return options.github ?? null;
  });
  const space: SpaceCredentialPort = {
    readPolicies: async () => ({ space: options.githubPolicy ? { github: options.githubPolicy } : {}, node: {} }),
    myDefaultId: async () => null,
    read: async () => ({ ok: false as const, reason: 'no_default' as const }),
    activeIds: async (_auth, ids) => new Set(ids),
    repointSession: async () => ({ ok: true, credentials: [] }),
  };
  const resolve = createChatCredentialEnvResolver({
    db: {} as Db, dataDir,
    memberCredentials: { resolve: async () => null },
    spaceCredentials: space,
    gitHubCredentials: { resolve: gitHubResolve },
    parentEnv: { GH_TOKEN: 'node-gh-token', GITHUB_TOKEN: 'node-gh-token' },
  });
  return { resolve, gitHubResolve };
}

describe('chat GitHub credentials', () => {
  it('injects the requester\'s own GitHub login, read under their claims', async () => {
    const { resolve, gitHubResolve } = await rig({ github: LOGIN });
    const env = await resolve(input);
    expect(gitHubResolve).toHaveBeenCalledWith({ identityId: 'human-a', authKind: 'browser' });
    expect(env.GH_TOKEN).toBe(TOKEN);
    expect(env.GITHUB_TOKEN).toBe(TOKEN);
    expect(env.TM8_GIT_LOGIN).toBe('octo-human');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    // The helper string references $GH_TOKEN; it never embeds the secret.
    expect(env.GIT_CONFIG_VALUE_1).toContain('$GH_TOKEN');
    expect(env.GIT_CONFIG_VALUE_1).not.toContain(TOKEN);
    expect(env.GIT_AUTHOR_EMAIL).toBe('octo-human@users.noreply.github.com');
  });

  it('never falls back to the node\'s GitHub token when the requester has no login', async () => {
    const { resolve } = await rig({ github: null });
    const env = await resolve(input);
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(Object.values(env)).not.toContain('node-gh-token');
  });

  it('honours a space GitHub policy that excludes member logins', async () => {
    const { resolve, gitHubResolve } = await rig({ github: LOGIN, githubPolicy: ['space'] });
    const env = await resolve(input);
    expect(env.GH_TOKEN).toBeUndefined();
    expect(gitHubResolve).not.toHaveBeenCalled();
  });

  it('allows a space policy that lists member', async () => {
    const { resolve } = await rig({ github: LOGIN, githubPolicy: ['space', 'member'] });
    expect((await resolve(input)).GH_TOKEN).toBe(TOKEN);
  });

  it('gives a link-bound caller no member GitHub token', async () => {
    const { resolve, gitHubResolve } = await rig({ github: LOGIN });
    const env = await resolve({ ...input, requesterAuthKind: 'link' });
    expect(env.GH_TOKEN).toBeUndefined();
    expect(gitHubResolve).not.toHaveBeenCalled();
  });

  it('degrades an unreadable credential row to no token instead of failing the turn', async () => {
    const { resolve } = await rig({ github: new Error('sealed row unreadable') });
    const env = await resolve(input);
    expect(env.GH_TOKEN).toBeUndefined();
  });
});
