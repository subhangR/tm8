/**
 * PATHS IN A CHANGES LIST — which ones belong on screen, and what they share.
 *
 * Pure functions, for every form of the view Changes: git's own list
 * (repo-relative paths) and the list out of an agent's record (whatever path
 * its Edit/Write call named — absolute on every real one, relative in the
 * fixtures).
 */
import type { SessionFileChange, SessionFileChanges } from '@tm8/contract';

/*
 * OUTSIDE ANY REPOSITORY (gate decision D9, 2026-10-07): an agent's notes in
 * /tmp and its memory files under the node's credentials tree are edits, but
 * they are not changes to anything a human reviews, and the credentials tree
 * must never be diffed into a browser at all.
 *
 * A DENY-LIST, AND ONLY AN APPROXIMATION OF THE RULE. "Outside any repository"
 * is a fact about the disk the browser cannot see; the server knows the repo
 * roots and will apply the exact rule. Until then these are the roots this
 * node is known to put such files under. Each is matched on a whole path
 * segment, so `/srv/tmpl/` and `/home/x/my.claude/` stay on screen.
 *
 * `.claude/projects/` and not `.claude/`: a repository may carry its own
 * `.claude/agents/*.md`, which IS repo content. `projects/` under the agent's
 * config dir is where it keeps transcripts and memory.
 */
const TEMP_ROOTS = ['/tmp/', '/var/tmp/', '/dev/shm/'] as const;
const PRIVATE_SEGMENTS = ['/prod-data/credentials/', '/.claude/projects/'] as const;

export function isOutsideAnyRepo(path: string): boolean {
  if (TEMP_ROOTS.some((root) => path.startsWith(root))) return true;
  return PRIVATE_SEGMENTS.some((segment) => path.includes(segment));
}

/**
 * A transcript accounting with the D9 paths taken out, and the totals summed
 * again over what is left — the server's totals include the hidden files, and
 * a header reading +40 over rows adding up to +12 is a sum nobody can check.
 * `hidden` is carried so the surface can say that something was left out.
 */
export function keepRepoChanges(changes: SessionFileChanges): {
  files: SessionFileChange[];
  totalAdded: number;
  totalRemoved: number;
  hidden: number;
} {
  const files = changes.files.filter((f) => !isOutsideAnyRepo(f.path));
  const hidden = changes.files.length - files.length;
  if (hidden === 0) {
    return { files, totalAdded: changes.totalAdded, totalRemoved: changes.totalRemoved, hidden };
  }
  return {
    files,
    totalAdded: files.reduce((n, f) => n + f.linesAdded, 0),
    totalRemoved: files.reduce((n, f) => n + f.linesRemoved, 0),
    hidden,
  };
}

/**
 * The deepest directory every path sits under, with its trailing `/` — or ''
 * when they share none. Shown once as the list's root, so each row can carry
 * only the part that differs: twenty rows that all begin
 * `/home/tm8/prod-data/scratch/01a…/tm8/` are a column of noise.
 *
 * Directory segments only. A lone file's root is its folder, never the file
 * itself, so a row is never left with an empty name.
 */
export function commonDir(paths: readonly string[]): string {
  if (paths.length === 0) return '';
  const dirsOf = (p: string) => p.split('/').slice(0, -1);
  let shared = dirsOf(paths[0]!);
  for (const p of paths.slice(1)) {
    const dirs = dirsOf(p);
    let i = 0;
    while (i < shared.length && i < dirs.length && shared[i] === dirs[i]) i += 1;
    shared = shared.slice(0, i);
    if (shared.length === 0) break;
  }
  // `['']` is what an absolute path's leading slash leaves behind: the shared
  // root is `/`, which is no root worth naming.
  if (shared.length === 0 || (shared.length === 1 && shared[0] === '')) return '';
  return `${shared.join('/')}/`;
}

/** `path` with `root` taken off the front, when it is there. */
export function relativeTo(root: string, path: string): string {
  return root !== '' && path.startsWith(root) ? path.slice(root.length) : path;
}
