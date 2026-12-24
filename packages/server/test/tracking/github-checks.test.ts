/**
 * The checks of one commit, as GitHub answers for them. The tracking jobs store the check runs; a merge asks for the
 * verdict at its own moment, and that one also counts the older commit statuses.
 */
import { describe, expect, it } from 'vitest';

import { GithubClient } from '../../src/tracking/github.js';

const SHA = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';

type Answer = number | Record<string, unknown>;

function github(answers: { runs?: Answer; status?: Answer; suites?: Answer }) {
  const asked: { path: string; query: string; authorization: string | null }[] = [];
  const client = new GithubClient({
    token: 'member-token',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push({ path: url.pathname, query: url.search, authorization: new Headers(init?.headers).get('authorization') });
      const answer = url.pathname.endsWith('/check-runs') ? answers.runs ?? runs()
        : url.pathname.endsWith('/check-suites') ? answers.suites ?? workflows() : answers.status ?? NO_STATUS;
      return typeof answer === 'number' ? new Response('{}', { status: answer }) : new Response(JSON.stringify(answer));
    }) as typeof fetch,
  });
  return { client, asked };
}

let nextId = 1;
const run = (name: string, conclusion: string | null, status = 'completed') => ({ id: (nextId += 1), name, status, conclusion });
const RUNNING = run('build', null, 'in_progress');
const runs = (...list: ReturnType<typeof run>[]) => ({ total_count: list.length, check_runs: list });
/** GitHub calls a commit without any status "pending", with a count of none. */
const NO_STATUS = { state: 'pending', total_count: 0 };
const statuses = (state: string) => ({ state, total_count: 2 });
/** GitHub Actions' check suites, one for each workflow run: its status, and how it ended. */
const workflows = (...list: [status: string, conclusion: string | null][]) =>
  ({ total_count: list.length, check_suites: list.map(([status, conclusion]) => ({ status, conclusion })) });
/** A check of another app, beside whatever the workflows do. */
const CLA = runs(run('cla', 'success'));

describe('two runs of a commit can share one name', () => {
  it.each([
    ['failed over passed', run('build', 'success'), run('build', 'failure'), 'failure'],
    ['failed over running', RUNNING, run('build', 'timed_out'), 'timed_out'],
    ['running over passed', run('build', 'success'), RUNNING, null],
    ['neither passed nor failed, over passed', run('build', 'success'), run('build', 'stale'), 'stale'],
  ])('%s: the worse one counts, in either order', async (_what, one, other, conclusion) => {
    for (const pair of [[one, other], [other, one]]) {
      const read = await github({ runs: runs(...pair, run('lint', 'success')) }).client.checkRuns('octo/widgets', SHA);
      expect(read).toMatchObject({ ok: true, value: [{ name: 'build', conclusion }, { name: 'lint', conclusion: 'success' }] });
    }
  });
});

describe('the verdict on one commit', () => {
  const verdict = (answers: Parameters<typeof github>[0]) => github(answers).client.commitVerdict('octo/widgets', SHA);

  it.each<[string, string, Parameters<typeof github>[0]]>([
    ['every check run passed', 'passing', { runs: runs(run('build', 'success'), run('docs', 'skipped'), run('size', 'neutral')) }],
    ['one failed', 'failing', { runs: runs(run('build', 'success'), run('lint', 'failure')) }],
    ['one still runs', 'pending', { runs: runs(run('build', 'success'), run('lint', null, 'queued')) }],
    ['one failed while another runs', 'failing', { runs: runs(RUNNING, run('lint', 'cancelled')) }],
    ['only older statuses, and they passed', 'passing', { status: statuses('success') }],
    ['a failed status beside passed check runs', 'failing', { runs: runs(run('build', 'success')), status: statuses('failure') }],
    ['a status that broke', 'failing', { runs: runs(run('build', 'success')), status: statuses('error') }],
    ['a status still to come', 'pending', { runs: runs(run('build', 'success')), status: statuses('pending') }],
    ['a failed status, and check runs it may not read', 'failing', { runs: 403, status: statuses('failure') }],
    ['a workflow that has not reached its first job, beside a check that passed', 'pending', { runs: CLA, suites: workflows(['queued', null]) }],
    ['a failed job of a workflow', 'failing', { runs: runs(run('build', 'failure')), suites: workflows(['completed', 'failure']) }],
    ['workflows that passed or were skipped', 'passing', { runs: CLA, suites: workflows(['completed', 'success'], ['completed', 'skipped']) }],
  ])('%s: %s', async (_what, expected, answers) => {
    expect(await verdict(answers)).toBe(expected);
  });

  it.each<[string, Parameters<typeof github>[0]]>([
    ['the commit has no checks', {}],
    ['the check runs cannot be read', { runs: 403, status: statuses('success') }],
    ['the statuses cannot be read', { runs: runs(run('build', 'success')), status: 404 }],
    ['GitHub is down', { runs: 502, status: 502 }],
    ['a check ended in a way that is neither', { runs: runs(run('build', 'success'), run('old', 'stale')) }],
    ['there is a second page, and the first one passed', { runs: { total_count: 101, check_runs: [run('build', 'success')] } }],
    ['a workflow waits for a person to approve it, beside a check that passed', { runs: CLA, suites: workflows(['completed', 'action_required']) }],
    ['a workflow ended before its first job, beside a check that passed', { runs: CLA, suites: workflows(['completed', 'failure'], ['completed', 'success']) }],
    ['the workflows cannot be read', { runs: CLA, suites: 403 }],
    ['there are more workflows than one page', { runs: CLA, suites: { ...workflows(['completed', 'success']), total_count: 101 } }],
  ])('not known, never passed: %s', async (_what, answers) => {
    expect(await verdict(answers)).toBeNull();
  });

  it('what the first page shows to have failed or to run is known, whatever the second holds', async () => {
    expect(await verdict({ runs: { total_count: 101, check_runs: [run('build', 'failure')] } })).toBe('failing');
    expect(await verdict({ runs: { total_count: 101, check_runs: [RUNNING] } })).toBe('pending');
  });

  it('asks for this very commit, with the login it was given', async () => {
    const { client, asked } = github({ runs: runs(run('build', 'success')) });
    await client.commitVerdict('octo/widgets', SHA);
    expect(asked.map((a) => a.path).sort()).toEqual([
      `/repos/octo/widgets/commits/${SHA}/check-runs`, `/repos/octo/widgets/commits/${SHA}/check-suites`,
      `/repos/octo/widgets/commits/${SHA}/status`,
    ]);
    // Of GitHub Actions only: for every other app GitHub opens a suite that may stay queued for good.
    expect(new URLSearchParams(asked.find((a) => a.path.endsWith('/check-suites'))!.query).get('app_id')).toBe('15368');
    expect(new Set(asked.map((a) => a.authorization))).toEqual(new Set(['Bearer member-token']));
  });

  it('asks nothing for what is not a repository', async () => {
    const { client, asked } = github({});
    expect(await client.commitVerdict('../../user', SHA)).toBeNull();
    expect(asked).toEqual([]);
  });
});
