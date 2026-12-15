/** `github.repos.list`: the caller's repositories, read with their own GitHub login. */
import { describe, expect, it, vi } from 'vitest';
import { CollabError } from '@tm8/contract';
import { listReposForToken, registerGitHubRepoHandlers } from '../../src/github/repos.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import type { FacadeDeps } from '../../src/facade/deps.js';
import type { RequestContext } from '../../src/http/types.js';

const TOKEN = `ghp_${'R'.repeat(36)}`;

function repo(n: number, extra: Record<string, unknown> = {}) {
  return {
    full_name: `octo/repo-${n}`, name: `repo-${n}`, owner: { login: 'octo' }, private: n % 2 === 0,
    description: n === 1 ? 'first' : null, default_branch: 'main',
    clone_url: `https://github.com/octo/repo-${n}.git`, html_url: `https://github.com/octo/repo-${n}`,
    pushed_at: '2026-12-01T00:00:00Z', ...extra,
  };
}

function fakeFetch(pages: unknown[][], status = 200) {
  return vi.fn(async (url: string) => {
    const page = Number(new URL(url).searchParams.get('page'));
    return {
      ok: status >= 200 && status < 300, status,
      json: async () => pages[page - 1] ?? [],
      headers: { get: () => null },
    };
  });
}

describe('listReposForToken', () => {
  it('maps GitHub rows and sends the caller token only as a bearer header', async () => {
    const fetchImpl = fakeFetch([[repo(1), repo(2)]]);
    const { repos, truncated } = await listReposForToken(TOKEN, fetchImpl);
    expect(truncated).toBe(false);
    expect(repos).toEqual([
      { fullName: 'octo/repo-1', name: 'repo-1', owner: 'octo', private: false, description: 'first', defaultBranch: 'main',
        cloneUrl: 'https://github.com/octo/repo-1.git', htmlUrl: 'https://github.com/octo/repo-1', pushedAt: '2026-12-01T00:00:00Z' },
      expect.objectContaining({ fullName: 'octo/repo-2', private: true, description: null }),
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).not.toContain(TOKEN);
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    const params = new URL(url).searchParams;
    expect(params.get('affiliation')).toBe('owner,collaborator,organization_member');
    expect(params.get('per_page')).toBe('100');
  });

  it('follows pages until a short page, so org and collaborator repos past 100 are listed', async () => {
    const full = Array.from({ length: 100 }, (_, i) => repo(i + 1));
    const fetchImpl = fakeFetch([full, [repo(101), repo(102)]]);
    const { repos, truncated } = await listReposForToken(TOKEN, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(repos).toHaveLength(102);
    expect(truncated).toBe(false);
  });

  it('stops at the page cap and says so', async () => {
    const full = Array.from({ length: 100 }, (_, i) => repo(i + 1));
    const fetchImpl = fakeFetch(Array.from({ length: 12 }, () => full));
    const { repos, truncated } = await listReposForToken(TOKEN, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(10);
    expect(repos).toHaveLength(1000);
    expect(truncated).toBe(true);
  });

  it('skips malformed rows instead of returning half a repository', async () => {
    const fetchImpl = fakeFetch([[repo(1), { name: 'no-full-name' }, repo(3, { clone_url: undefined })]]);
    const { repos } = await listReposForToken(TOKEN, fetchImpl);
    expect(repos.map(r => r.fullName)).toEqual(['octo/repo-1']);
  });

  it('turns a revoked login into a forbidden error that says how to fix it', async () => {
    const err = await listReposForToken(TOKEN, fakeFetch([], 401)).catch(e => e);
    expect(err).toBeInstanceOf(CollabError);
    expect((err as CollabError).message).toMatch(/reconnect GitHub/);
    expect((err as CollabError).message).not.toContain(TOKEN);
  });

  it('reports other GitHub failures as upstream errors', async () => {
    const err = await listReposForToken(TOKEN, fakeFetch([], 503)).catch(e => e);
    expect(err).toBeInstanceOf(CollabError);
    expect((err as CollabError).message).toContain('503');
  });
});

describe('github.repos.list handler', () => {
  function rig(dataDir: string | null = '/data') {
    const rpc = vi.fn(async () => null);
    const fetchImpl = fakeFetch([[repo(1)]]);
    const deps = { db: { rpc }, owner: async () => ({ identityId: 'loopback-owner', actorId: null }) } as unknown as FacadeDeps;
    const registry = new HandlerRegistry();
    registerGitHubRepoHandlers(registry, deps, { ...(dataDir ? { dataDir } : {}), fetchImpl });
    const call = async (authKind: string) => registry.get('github.repos.list')!({
      params: {}, body: undefined, headers: {}, query: new URLSearchParams(),
      identity: { kind: 'bearer', identityId: 'human-a', authKind },
    } as unknown as RequestContext);
    return { call, rpc, fetchImpl };
  }

  it('refuses an agent session before reading any credential', async () => {
    const { call, rpc, fetchImpl } = rig();
    await expect(call('agent_runtime')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(call('link')).rejects.toMatchObject({ code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers connected: false for a human with no GitHub login, without calling GitHub', async () => {
    const { call, rpc, fetchImpl } = rig();
    await expect(call('browser')).resolves.toEqual({ connected: false, login: null, repos: [], truncated: false });
    expect(rpc).toHaveBeenCalledWith(expect.objectContaining({ identityId: 'human-a' }), 'read_account_git_credential', expect.anything());
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers connected: false on a node with no credential root', async () => {
    const { call, rpc } = rig(null);
    await expect(call('cli')).resolves.toMatchObject({ connected: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});
