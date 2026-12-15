/**
 * `github.repos.list` — the repositories the CALLER's GitHub login can reach.
 *
 * A member who connected GitHub under Settings → Agent logins should be able
 * to pick any repository they own, collaborate on, or reach through an org,
 * instead of typing its URL. The token is the caller's own (RLS-scoped row in
 * `account_git_credentials`, opened by `DbGitHubCredentialStore`); it is used
 * here, server-side, and never returned. No login → `connected: false`, never
 * the node's token.
 */
import { CollabError, type GitHubRepoSummary, type GitHubReposListResult } from '@tm8/contract';
import type { FacadeDeps } from '../facade/deps.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { claimsFor } from '../facade/context.js';
import { DbGitHubCredentialStore } from '../credentials/github-credential-store.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';

const PER_PAGE = 100;
const MAX_PAGES = 10;
const API = 'https://api.github.com';

type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers: { get(name: string): string | null };
}>;

interface RawRepo {
  full_name?: string; name?: string; owner?: { login?: string }; private?: boolean; description?: string | null;
  default_branch?: string; clone_url?: string; html_url?: string; pushed_at?: string | null; archived?: boolean;
}

export async function listReposForToken(token: string, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<{ repos: GitHubRepoSummary[]; truncated: boolean }> {
  const repos: GitHubRepoSummary[] = [];
  let truncated = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `${API}/user/repos?per_page=${PER_PAGE}&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`;
    const res = await fetchImpl(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'tm8-server' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) throw new CollabError('forbidden', 'GitHub rejected the stored login; reconnect GitHub under Agent logins');
    if (!res.ok) throw new CollabError('upstream_unavailable', `GitHub answered ${res.status} listing repositories`);
    const body = await res.json();
    const rows = Array.isArray(body) ? (body as RawRepo[]) : [];
    for (const r of rows) {
      if (!r.full_name || !r.clone_url) continue;
      repos.push({
        fullName: r.full_name,
        name: r.name ?? r.full_name.split('/').pop() ?? r.full_name,
        owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
        private: r.private === true,
        description: r.description ?? null,
        defaultBranch: r.default_branch ?? 'main',
        cloneUrl: r.clone_url,
        htmlUrl: r.html_url ?? `https://github.com/${r.full_name}`,
        pushedAt: r.pushed_at ?? null,
      });
    }
    if (rows.length < PER_PAGE) return { repos, truncated };
    if (page === MAX_PAGES) truncated = true;
  }
  return { repos, truncated };
}

export function registerGitHubRepoHandlers(
  registry: HandlerRegistry,
  deps: FacadeDeps,
  options: { dataDir?: string; fetchImpl?: FetchLike } = {},
): void {
  // humanOnly in the catalog: a person's picker, never an agent's read. The
  // literal registration shape below is what human-auth-kinds.test.ts scans for.
  registry.registerAll({
    'github.repos.list': requireHumanSession(async (ctx) => {
      const empty: GitHubReposListResult = { connected: false, login: null, repos: [], truncated: false };
      if (!options.dataDir) return empty;
      const owner = await deps.owner();
      const claims = claimsFor(owner, ctx);
      const store = new DbGitHubCredentialStore({ db: deps.db, dataDir: options.dataDir });
      const credential = await store.resolve(claims).catch(() => null);
      if (!credential?.token) return empty;
      const { repos, truncated } = await listReposForToken(credential.token, options.fetchImpl);
      return { connected: true, login: credential.login ?? null, repos, truncated } satisfies GitHubReposListResult;
    }, 'listing your GitHub repositories is available to human sessions only'),
  });
}
