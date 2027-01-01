/** `tracking.pr.files` and `tracking.pr.conversation`: whose login reads what, and what GitHub's answers become. */
import { describe, expect, it, vi } from 'vitest';
import type { PullRequestConversation, PullRequestFiles } from '@tm8/contract';

import type { FacadeDeps } from '../../src/facade/deps.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import type { RequestContext } from '../../src/http/types.js';
import { threadsOf } from '../../src/tracking/github-pull-request.js';
import { registerPullRequestReadHandlers } from '../../src/work-board/pull-request-read.js';

const ID = '00000000-0000-4000-8000-000000000001';
const SHA = 'a'.repeat(40);
const AT = '2026-12-31T04:00:00Z';
type Answer = { status?: number; body?: unknown; headers?: Record<string, string> };
type GitHub = (path: string, token: string | null) => Answer | undefined;

const PULL = {
  title: 'Draw the map', html_url: 'https://github.com/octo/widgets/pull/7', user: { login: 'mira' }, body: 'Why', created_at: AT, state: 'open', draft: false, merged_at: null,
  head: { ref: 'map', sha: SHA }, base: { ref: 'main' }, changed_files: 2, additions: 3, deletions: 1,
};
/** A repository with nothing in it but what a test puts there. */
const repository = (some: Record<string, unknown> = {}): GitHub => (path) => {
  const bare = path.split('?')[0]!;
  if (bare in some) return { body: some[bare] };
  if (bare === '/repos/octo/widgets/pulls/7') return { body: PULL };
  if (bare === '/repos/octo/widgets') return { body: { private: false, visibility: 'public' } };
  if (bare.endsWith('/check-runs')) return { body: { total_count: 0, check_runs: [] } };
  if (bare === '/graphql') return { body: { data: { repository: { pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } } } } } };
  return { body: [] };
};

function rig({ github = repository(), own = null, server, repo = 'octo/widgets' }: { github?: GitHub; own?: string | null; server?: string; repo?: string } = {}) {
  const asked: { path: string; token: string | null }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
    const path = url.replace('https://api.github.com', '');
    const token = init.headers.authorization?.replace('Bearer ', '') ?? null;
    asked.push({ path, token });
    const { status = 200, body = { message: 'no' }, headers = {} } = github(path, token) ?? { status: 404 };
    return new Response(JSON.stringify(body), { status, headers });
  });
  const rpc = vi.fn(async () => ({ pullRequest: { repository: repo, number: 7 } }));
  const resolve = vi.fn(async () => (own === null ? null : { provider: 'github' as const, login: 'mira', token: own }));
  const registry = new HandlerRegistry();
  registerPullRequestReadHandlers(registry, { db: { rpc }, config: {}, owner: async () => ({ identityId: 'owner', actorId: null }) } as unknown as FacadeDeps, {
    credentials: { resolve }, fetchImpl: fetchImpl as unknown as typeof fetch, serverToken: () => server,
  });
  const call = <T>(name: 'tracking.pr.files' | 'tracking.pr.conversation', query = '', authKind = 'browser') => registry.get(name)!({
    params: { id: ID }, body: undefined, headers: {}, query: new URLSearchParams(query), identity: { kind: 'bearer', identityId: 'mira', authKind },
  } as unknown as RequestContext) as Promise<T>;
  return { asked, rpc, resolve, files: (query?: string, as?: string) => call<PullRequestFiles>('tracking.pr.files', query, as), conversation: (as?: string) => call<PullRequestConversation>('tracking.pr.conversation', '', as) };
}
/** Only somebody with this login sees it. */
const privateTo = (login: string): GitHub => (path, token) => (token === login ? (path === '/repos/octo/widgets' ? { body: { private: true, visibility: 'private' } } : repository()(path, token)) : { status: 404 });

describe('whose login reads it', () => {
  it('an agent gets nothing, and neither the database nor GitHub is asked', async () => {
    const { files, conversation, asked, rpc, resolve } = rig({ own: 'mine' });
    await expect(files('', 'agent_runtime')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(conversation('agent')).rejects.toMatchObject({ code: 'forbidden' });
    expect([asked, rpc.mock.calls, resolve.mock.calls]).toEqual([[], [], []]);
  });

  it('the database says first whether this person may read the pull request in tm8', async () => {
    const { files, asked, rpc, resolve } = rig({ own: 'mine' });
    rpc.mockRejectedValueOnce(Object.assign(new Error('no such pull request'), { code: 'P0002' }));
    await expect(files()).rejects.toThrow('no such pull request');
    expect([asked, resolve.mock.calls]).toEqual([[], []]);
    expect(rpc).toHaveBeenCalledWith(expect.objectContaining({ identityId: 'mira' }), 'read_pull_request', [ID]);
  });

  it('a person with a login reads with it and with no other', async () => {
    const { files, conversation, asked } = rig({ own: 'mine', server: 'servers', github: privateTo('mine') });
    expect(await files()).toMatchObject({ read: true });
    expect(await conversation()).toMatchObject({ read: true });
    expect(new Set(asked.map((a) => a.token))).toEqual(new Set(['mine']));
  });

  it('a private repository that only the server can see stays hidden from a person without a login', async () => {
    const { files, conversation, asked } = rig({ server: 'servers', github: privateTo('servers') });
    expect(await files()).toEqual({ read: false, why: 'hidden', ownLogin: false, again: null });
    expect(await conversation()).toEqual({ read: false, why: 'hidden', ownLogin: false, again: null });
    // With the server's login only the question whether it is public was asked.
    expect(new Set(asked.filter((a) => a.token === 'servers').map((a) => a.path))).toEqual(new Set(['/repos/octo/widgets']));
  });

  it.each([[{ status: 500 }], [{ status: 403 }], [{ body: {} }], [{ body: { private: false, visibility: 'internal' } }]])('and one that is not known to be public is no public one: %o', async (answer) => {
    const { files, asked } = rig({ server: 'servers', github: (path, token) => (path === '/repos/octo/widgets' ? answer : repository()(path, token)) });
    await files();
    expect(asked.at(-1)!.token).toBeNull();
  });

  it('a public one is read with the login of the server, so that GitHub answers more often', async () => {
    const { files, asked } = rig({ server: 'servers' });
    expect(await files()).toMatchObject({ read: true });
    expect(asked.map((a) => a.token)).toEqual(['servers', 'servers']);
    const without = rig();
    await without.files();
    expect(without.asked.map((a) => a.token)).toEqual([null]);
  });

  it('a stored address that is no repository goes nowhere', async () => {
    for (const repo of ['../user', 'octo/..', 'octo/widgets/../..', 'octo widgets/x']) {
      const { files, asked } = rig({ own: 'mine', repo });
      expect(await files()).toMatchObject({ read: false, why: 'hidden' });
      expect(asked).toEqual([]);
    }
  });
});

it('why GitHub gives nothing is an answer, and no login stands in it', async () => {
  const say = async (answer: Answer) => rig({ own: 'mine', github: () => answer }).conversation();
  expect(await say({ status: 401 })).toEqual({ read: false, why: 'refused', ownLogin: true, again: null });
  expect(await say({ status: 502 })).toEqual({ read: false, why: 'silent', ownLogin: true, again: null });
  expect(await say({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798700400' } })).toEqual({ read: false, why: 'limit', ownLogin: true, again: new Date(1798700400_000).toISOString() });
});

describe('the files', () => {
  it('come with their edits, or with the reason why not', async () => {
    const { files, asked } = rig({ own: 'mine', github: repository({ '/repos/octo/widgets/pulls/7/files': [
      { filename: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-a\n+b' },
      { filename: 'c.ts', previous_filename: 'b.ts', status: 'renamed', additions: 0, deletions: 0 },
      { filename: 'd.png', status: 'added', additions: 0, deletions: 0 },
      { filename: 'e.lock', status: 'removed', additions: 0, deletions: 90_000 },
      { filename: 'f.json', status: 'changed', additions: 1, deletions: 0, patch: `+${'x'.repeat(300_000)}` },
    ] }) });
    const answer = await files('page=2');
    expect(asked[0]!.path).toBe('/repos/octo/widgets/pulls/7/files?per_page=100&page=2');
    expect(answer).toMatchObject({ read: true, page: 2, more: false });
    expect(answer.read && answer.files.map((f) => [f.path, f.oldPath, f.status, f.patch?.length ?? null, f.noEdits])).toEqual([
      ['a.ts', null, 'modified', 17, null], ['c.ts', 'b.ts', 'renamed', null, 'none'], ['d.png', null, 'added', null, 'binary'], ['e.lock', null, 'deleted', null, 'long'], ['f.json', null, 'modified', null, 'long'],
    ]);
  });

  it('say that there are more until GitHub gives no more', async () => {
    const full = repository({ '/repos/octo/widgets/pulls/7/files': Array.from({ length: 100 }, (_, i) => ({ filename: `${i}.ts`, status: 'modified', additions: 1, deletions: 0, patch: '+' })) });
    expect(await rig({ github: full }).files('page=1')).toMatchObject({ more: true });
    expect(await rig({ github: full }).files('page=30')).toMatchObject({ more: false });
    for (const page of ['0', '31', '1.5', 'x']) await expect(rig({ github: full }).files(`page=${page}`)).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('the conversation', () => {
  const line = (id: number, some: Record<string, unknown> = {}) => ({ id, path: 'a.ts', line: 5, original_line: 5, side: 'RIGHT', subject_type: 'line', user: { login: 'noor' }, body: `c${id}`, created_at: AT, html_url: null, diff_hunk: '@@ -1,9 +1,9 @@\n 1\n 2\n 3\n+4\n+5', ...some });

  it('has the comments, the reviews that say something, the threads by their first comment, and the checks with the failed first', async () => {
    const { conversation } = rig({ own: 'mine', github: repository({
      '/repos/octo/widgets/issues/7/comments': [{ id: 1, user: { login: 'mira' }, body: 'Ready', created_at: AT }],
      '/repos/octo/widgets/pulls/7/reviews': [{ state: 'APPROVED', user: { login: 'noor' }, body: '', submitted_at: AT }, { state: 'COMMENTED', body: ' ' }, { state: 'PENDING', body: 'not sent' }, { state: 'CHANGES_REQUESTED', body: 'No', submitted_at: AT }],
      '/repos/octo/widgets/pulls/7/comments': [line(20), line(21, { in_reply_to_id: 20 }), line(22, { side: 'LEFT' })],
      [`/repos/octo/widgets/commits/${SHA}/check-runs`]: { total_count: 2, check_runs: [{ id: 1, name: 'a', status: 'completed', conclusion: 'success', details_url: 'javascript:alert(1)' }, { id: 2, name: 'b', status: 'completed', conclusion: 'failure', details_url: 'https://x.test' }] },
      '/graphql': { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: true, isOutdated: false, comments: { nodes: [{ fullDatabaseId: '20' }] } }] } } } } },
    }) });
    const answer = await conversation();
    if (!answer.read) throw new Error('not read');
    expect(answer).toMatchObject({ title: 'Draw the map', state: 'open', text: 'Why', headSha: SHA, files: 2, additions: 3, deletions: 1, comments: { items: [{ author: 'mira', text: 'Ready' }], more: false } });
    expect(answer.reviews!.items.map((r) => r.verdict)).toEqual(['approved', 'changes']);
    expect(answer.threads!.items.map((t) => [t.side, t.line, t.resolved, t.outdated, t.under, t.comments.map((c) => c.text)])).toEqual([
      ['new', 5, true, false, ' 2\n 3\n+4\n+5', ['c20', 'c21']], ['old', 5, null, false, ' 2\n 3\n+4\n+5', ['c22']],
    ]);
    expect(answer.checks!.items.map((c) => [c.name, c.result, c.url])).toEqual([['b', 'failed', 'https://x.test'], ['a', 'passed', null]]);
  });

  it('a list that did not come is not an empty one, and a long one is cut and says so', async () => {
    const base = repository({ '/repos/octo/widgets/issues/7/comments': Array.from({ length: 100 }, (_, i) => ({ id: i, body: 'x', created_at: AT })) });
    const { conversation, asked } = rig({ own: 'mine', github: (path, token) => (path.includes('/reviews') ? { status: 502 } : base(path, token)) });
    const answer = await conversation();
    expect(answer).toMatchObject({ read: true, reviews: null, comments: { more: true } });
    expect(answer.read && answer.comments!.items).toHaveLength(300);
    expect(asked.filter((a) => a.path.includes('/issues/7/comments'))).toHaveLength(3);
  });

  it('without a login nobody is asked which threads are resolved, and that is not known', async () => {
    const { conversation, asked } = rig({ github: repository({ '/repos/octo/widgets/pulls/7/comments': [line(20)] }) });
    const answer = await conversation();
    expect(answer.read && answer.threads!.items[0]!.resolved).toBeNull();
    expect(asked.some((a) => a.path === '/graphql')).toBe(false);
  });

  it('answers whose first comment was deleted stay one thread, and a comment on a whole file is not outdated', () => {
    const threads = threadsOf([line(31, { in_reply_to_id: 30, line: null }), line(32, { in_reply_to_id: 30, line: null }), line(40, { line: null, original_line: null, subject_type: 'file' })] as never, null);
    expect(threads.map((t) => [t.comments.length, t.outdated])).toEqual([[2, true], [1, false]]);
  });
});
