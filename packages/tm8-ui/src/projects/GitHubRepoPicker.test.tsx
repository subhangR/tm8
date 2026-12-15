// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import type { EntityId, GitHubRepoSummary, GitHubReposListResult, ProjectCloneJob, ProjectId, SpaceId, SpaceProject } from '@tm8/contract';

import { AddProjectSheet, addProjectPort, type AddProjectPort } from './AddProjectSheet';
import { GITHUB_REPO_PICKER_LIMIT, GitHubRepoPicker, filterRepos } from './GitHubRepoPicker';

const SPACE = 'space-1' as SpaceId;

function repo(fullName: string, patch: Partial<GitHubRepoSummary> = {}): GitHubRepoSummary {
  const [owner = '', name = ''] = fullName.split('/');
  return {
    fullName, name, owner, private: false, description: null, defaultBranch: 'main',
    cloneUrl: `https://github.com/${fullName}.git`, htmlUrl: `https://github.com/${fullName}`, pushedAt: null, ...patch,
  };
}

const connected = (repos: GitHubRepoSummary[], truncated = false): GitHubReposListResult =>
  ({ connected: true, login: 'octo-human', repos, truncated });

describe('filterRepos', () => {
  const repos = [repo('octo/web', { description: 'Marketing site' }), repo('acme/api'), repo('acme/ios-app')];
  it('matches owner, name and description case-insensitively', () => {
    expect(filterRepos(repos, 'ACME').map((r) => r.fullName)).toEqual(['acme/api', 'acme/ios-app']);
    expect(filterRepos(repos, 'marketing').map((r) => r.fullName)).toEqual(['octo/web']);
    expect(filterRepos(repos, '  ')).toHaveLength(3);
  });
});

describe('GitHubRepoPicker', () => {
  it('lists the login\'s repositories, marks private ones, and picks one', async () => {
    const onPick = vi.fn();
    const view = render(
      <GitHubRepoPicker
        load={async () => connected([repo('octo/web'), repo('acme/secret', { private: true, description: 'Internal' })])}
        selectedUrl=""
        onPick={onPick}
      />,
    );
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    expect(view.getByText('octo-human')).toBeTruthy();
    expect(view.getByText('Private')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: /acme\/secret/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'acme/secret' }));
  });

  it('filters as the viewer types', async () => {
    const view = render(
      <GitHubRepoPicker load={async () => connected([repo('octo/web'), repo('acme/api')])} selectedUrl="" onPick={vi.fn()} />,
    );
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    fireEvent.change(view.getByLabelText('Search your repositories'), { target: { value: 'acme' } });
    expect(view.queryByRole('button', { name: /octo\/web/ })).toBeNull();
    expect(view.getByRole('button', { name: /acme\/api/ })).toBeTruthy();
    fireEvent.change(view.getByLabelText('Search your repositories'), { target: { value: 'nothing-here' } });
    expect(view.getByText('No repository matches.')).toBeTruthy();
  });

  it('marks the row whose URL is already in the field, ignoring .git and case', async () => {
    const view = render(
      <GitHubRepoPicker load={async () => connected([repo('octo/web'), repo('acme/api')])}
        selectedUrl="https://github.com/ACME/api.git" onPick={vi.fn()} />,
    );
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    const selected = view.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected.map((o) => o.textContent)).toEqual(['acme/api']);
  });

  it('caps the visible rows and says how to find the rest', async () => {
    const many = Array.from({ length: GITHUB_REPO_PICKER_LIMIT + 5 }, (_, i) => repo(`octo/r${i}`));
    const view = render(<GitHubRepoPicker load={async () => connected(many, true)} selectedUrl="" onPick={vi.fn()} />);
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    expect(view.getAllByRole('option')).toHaveLength(GITHUB_REPO_PICKER_LIMIT);
    expect(view.getByText(`Showing ${GITHUB_REPO_PICKER_LIMIT} of ${many.length}. Search to narrow the list.`)).toBeTruthy();
    expect(view.getByText(`${many.length}+`)).toBeTruthy();
  });

  it('tells a viewer without a GitHub login where to connect one', async () => {
    const view = render(
      <GitHubRepoPicker load={async () => ({ connected: false, login: null, repos: [], truncated: false })} selectedUrl="" onPick={vi.fn()} />,
    );
    await waitFor(() => expect(view.getByTestId('gh-picker-disconnected')).toBeTruthy());
    expect(view.getByTestId('gh-picker-disconnected').textContent).toContain('Settings → Agent logins');
  });

  it('shows the node\'s error and retries on request', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('GitHub rejected the stored login; reconnect GitHub under Agent logins'))
      .mockResolvedValueOnce(connected([repo('octo/web')]));
    const view = render(<GitHubRepoPicker load={load} selectedUrl="" onPick={vi.fn()} />);
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('reconnect GitHub'));
    fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('Add project → GitHub uses the picker', () => {
  const spaceProject: SpaceProject = {
    id: 'project-entity-1' as EntityId, spaceId: SPACE, folderId: 'folder-1' as ProjectId, name: 'api',
    trust: 'untrusted', defaults: {}, materializedVersion: 1,
    createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z',
  };
  const succeeded: ProjectCloneJob = {
    id: '00000000-0000-4000-8000-000000000001', spaceId: SPACE, repoUrl: 'https://github.com/acme/api',
    directoryName: 'api', status: 'succeeded', credentialSource: 'member', defaultBranch: 'main',
    project: spaceProject, error: null,
    createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z', finishedAt: null,
  };

  function port(overrides: Partial<AddProjectPort> = {}): AddProjectPort {
    return {
      directories: vi.fn().mockResolvedValue({
        roots: ['/srv/projects'], path: '/srv/projects', parentPath: null, separator: '/', directories: [], truncated: false,
      }),
      add: vi.fn(), clone: vi.fn().mockResolvedValue({ ...succeeded, status: 'queued' }),
      cloneJob: vi.fn().mockResolvedValue(succeeded),
      ...overrides,
    };
  }

  it('picking a repository fills the URL and names, then clones it', async () => {
    const p = port({ githubRepos: vi.fn().mockResolvedValue(connected([repo('octo/web'), repo('acme/api')])) });
    const onAdded = vi.fn();
    const view = render(<AddProjectSheet nodeLabel="node" port={p} onAdded={onAdded} onCancel={vi.fn()} pollMs={1} />);
    fireEvent.click(view.getByRole('radio', { name: /GitHub repository/ }));
    await waitFor(() => expect(view.getByTestId('gh-picker')).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: /acme\/api/ }));
    expect((view.getByLabelText('GitHub repository URL') as HTMLInputElement).value).toBe('https://github.com/acme/api');
    expect((view.getByLabelText('Project name') as HTMLInputElement).value).toBe('api');
    fireEvent.click(view.getByRole('button', { name: 'Choose destination' }));
    await waitFor(() => expect(view.getByRole('button', { name: 'Use this folder' })).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: 'Use this folder' }));
    fireEvent.click(view.getByRole('button', { name: 'Clone & add' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('project-entity-1'));
    expect(p.clone).toHaveBeenCalledWith(expect.objectContaining({ repoUrl: 'https://github.com/acme/api', name: 'api' }));
  });

  it('keeps the plain URL field when the node cannot list repositories', () => {
    const view = render(<AddProjectSheet nodeLabel="node" port={port()} onAdded={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(view.getByRole('radio', { name: /GitHub repository/ }));
    expect(view.queryByTestId('gh-picker')).toBeNull();
    expect(view.getByLabelText('GitHub repository URL')).toBeTruthy();
  });

  it('addProjectPort exposes the seam\'s GitHub listing only when the seam has one', () => {
    const repos = vi.fn();
    const spaceProjects = { directories: vi.fn(), add: vi.fn(), clone: vi.fn(), cloneJob: vi.fn() };
    const files = {} as never;
    expect(addProjectPort({ spaceProjects, files, github: { repos } }, SPACE)?.githubRepos).toBe(repos);
    expect(addProjectPort({ spaceProjects, files }, SPACE)?.githubRepos).toBeUndefined();
  });
});
