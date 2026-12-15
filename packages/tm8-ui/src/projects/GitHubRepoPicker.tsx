/**
 * Pick a repository from the caller's own GitHub login instead of pasting a URL.
 *
 * The list comes from `github.repos.list`, which the node reads with the token
 * the member connected under Settings → Agent logins (owned, collaborator and
 * organization repositories). No login shows how to connect one; the URL field
 * beside this picker keeps working either way, for public repositories and for
 * anything the list does not show.
 */
import { useEffect, useMemo, useState } from 'react';
import type { GitHubRepoSummary, GitHubReposListResult } from '@tm8/contract';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; result: GitHubReposListResult };

/** Rows shown before the filter narrows the list; the filter always searches all of them. */
export const GITHUB_REPO_PICKER_LIMIT = 50;

export function filterRepos(repos: readonly GitHubRepoSummary[], query: string): GitHubRepoSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...repos];
  return repos.filter((repo) =>
    repo.fullName.toLowerCase().includes(q) || (repo.description ?? '').toLowerCase().includes(q));
}

export function GitHubRepoPicker(props: {
  load(): Promise<GitHubReposListResult>;
  /** The URL currently in the field, to mark the picked row. */
  selectedUrl: string;
  onPick(repo: GitHubRepoSummary): void;
  disabled?: boolean;
}) {
  const { load } = props;
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    load().then(
      (result) => { if (live) setState({ kind: 'ready', result }); },
      (cause: unknown) => {
        if (live) setState({ kind: 'error', message: String((cause as { message?: unknown } | null)?.message ?? cause) });
      },
    );
    return () => { live = false; };
  }, [load, attempt]);

  const matches = useMemo(
    () => (state.kind === 'ready' ? filterRepos(state.result.repos, query) : []),
    [state, query],
  );

  if (state.kind === 'loading') {
    return <p className="project-onboard__note gh-picker__status" role="status">Loading your GitHub repositories…</p>;
  }
  if (state.kind === 'error') {
    return (
      <p className="project-onboard__error gh-picker__status" role="alert">
        Couldn’t list your repositories: {state.message}{' '}
        <button type="button" className="gh-picker__retry" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </p>
    );
  }
  const { result } = state;
  if (!result.connected) {
    return (
      <p className="project-onboard__note gh-picker__status" data-testid="gh-picker-disconnected">
        Connect GitHub under Settings → Agent logins to pick from your repositories, or paste a URL below.
      </p>
    );
  }

  const shown = matches.slice(0, GITHUB_REPO_PICKER_LIMIT);
  const selected = props.selectedUrl.trim().replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
  return (
    <div className="gh-picker" data-testid="gh-picker">
      <div className="gh-picker__head">
        <span>Your repositories{result.login ? <> as <strong>{result.login}</strong></> : null}</span>
        <span className="gh-picker__count">{result.repos.length}{result.truncated ? '+' : ''}</span>
      </div>
      <input
        className="gh-picker__search"
        type="search"
        aria-label="Search your repositories"
        placeholder="Search by owner, name or description"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={props.disabled}
      />
      {shown.length === 0 ? (
        <p className="project-onboard__note gh-picker__status">
          {result.repos.length === 0 ? 'This GitHub login can’t see any repositories.' : 'No repository matches.'}
        </p>
      ) : (
        <ul className="gh-picker__list" role="listbox" aria-label="Your repositories">
          {shown.map((repo) => {
            const isSelected = repo.htmlUrl.toLowerCase() === selected;
            return (
              <li key={repo.fullName} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  className={`gh-picker__row${isSelected ? ' gh-picker__row--selected' : ''}`}
                  onClick={() => props.onPick(repo)}
                  disabled={props.disabled}
                >
                  <span className="gh-picker__name">{repo.fullName}</span>
                  {repo.private ? <span className="gh-picker__badge">Private</span> : null}
                  {repo.description ? <span className="gh-picker__desc">{repo.description}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {matches.length > shown.length ? (
        <p className="gh-picker__more">Showing {shown.length} of {matches.length}. Search to narrow the list.</p>
      ) : null}
    </div>
  );
}
