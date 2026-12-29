/**
 * CHANGES: everything an agent changed, file by file, each with its lines. For an agent with a copy of its own that is what git
 * finds between the point where its branch began and the files as they are now, committed or not.
 *
 * UNTIL 28 DECEMBER 2026 this view listed what was not committed. An agent commits as it goes, so whoever followed "See every
 * line" on finished work read "No uncommitted changes in this worktree", and saw nothing. What is not committed yet is the
 * second thing here, for whoever commits by hand: it is counted under the list, and one press away with all that git can do
 * there (`SessionCommit`).
 *
 * WHO CHANGED A LINE is not said. Git cannot tell the agent from a person in the same copy, or its last step from its first.
 *
 * It asks every five seconds while the agent runs, and stops when it is not on the screen. An agent without a copy of its own
 * is answered by the folders it cloned, and else by its own record (`SessionCheckoutChanges`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EntityId, SessionGitDiff, SessionGitStatus } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { WORDS } from '../domain/words';
import { Button, EmptyState, Notice } from '../kit';
import { useMobileSurface } from '../mobile';
import { count } from '../observability/words';
import { changedLine, Conflict, CUT, FileList, firstOf, JUST_CHANGED_MS, Lines, POLL_MS, Sides, useLines, type ChangedFile } from './ChangedFiles';
import { isUnmerged, isUntracked } from './change-state';
import { SessionCheckoutChanges } from './SessionCheckoutChanges';
import { SessionCommit } from './SessionCommit';

export interface SessionChangesBodyProps {
  seam: Seam;
  sessionId: EntityId;
  /** It runs, so its files can still change. */
  live: boolean;
}

/** Why git cannot tell what this agent changed. The view then has another source, and says this above it. */
const NO_COPY: Readonly<Record<string, string>> = {
  no_worktree: 'It works in a shared folder, so git cannot tell its changes from those of others.',
  worktree_not_active: 'Its own copy of the project is gone, so git cannot read its changes.',
  worktree_unreadable: 'Its own copy of the project cannot be read on this server now.',
};

type Read = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; status: SessionGitStatus; diff: SessionGitDiff | null };

/** Both answers of git, together: every file since the branch began, and what of it is not committed. The newest question wins. */
function useGit(seam: Seam, id: EntityId, live: boolean): { read: Read; movedAt: ReadonlyMap<string, number>; again(): void } {
  const [read, setRead] = useState<Read>({ phase: 'loading' });
  const [movedAt, setMovedAt] = useState<ReadonlyMap<string, number>>(() => new Map());
  const ticket = useRef(0);
  const before = useRef<ReadonlyMap<string, string> | null>(null);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      // One byte of text: the list of the files and their numbers are always whole.
      const [status, diff] = await Promise.all([seam.gitStatus(id), seam.gitDiff(id, { maxBytes: 1 }).catch(() => null)]);
      if (mine !== ticket.current) return;
      setRead({ phase: 'ready', status, diff: diff?.available ? diff : null });
      if (!diff?.available) return;
      const now = new Map(diff.files.map((file) => [file.path, `${file.additions} ${file.deletions}`]));
      const was = before.current;
      before.current = now;
      // What the first answer has is old news.
      const moved = was ? [...now].filter(([path, sig]) => was.get(path) !== sig).map(([path]) => path) : [];
      if (moved.length > 0) setMovedAt((all) => new Map([...all, ...moved.map((path) => [path, Date.now()] as const)]));
    } catch (error) {
      if (mine !== ticket.current) return;
      // A read that fails later leaves what is on the screen.
      setRead((now) => (now.phase === 'ready' ? now : { phase: 'error', message: error instanceof Error ? error.message : '' }));
    }
  }, [seam, id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);
  return { read, movedAt, again: () => { setRead({ phase: 'loading' }); void load(); } };
}

export function SessionChangesBody({ seam, sessionId, live }: SessionChangesBodyProps) {
  const [byHand, setByHand] = useState(false);
  return byHand ? <SessionCommit seam={seam} sessionId={sessionId} live={live} onBack={() => setByHand(false)} /> : <Everything seam={seam} sessionId={sessionId} live={live} onCommit={() => setByHand(true)} />;
}

function Everything({ seam, sessionId, live, onCommit }: SessionChangesBodyProps & { onCommit(): void }) {
  const { oneSurface: phone } = useMobileSurface();
  const { read, movedAt, again } = useGit(seam, sessionId, live);
  const [chosen, setChosen] = useState<string | null>(null);
  const ready = read.phase === 'ready' && read.status.available ? read : null;
  const files = useMemo<ChangedFile[]>(() => {
    if (!ready) return [];
    const tracked = ready.diff?.files ?? [];
    const known = new Set(tracked.map(({ path }) => path));
    const now = Date.now();
    return [
      ...tracked.map((file) => ({
        key: file.path, path: file.path, added: file.additions, removed: file.deletions, now: now - (movedAt.get(file.path) ?? 0) < JUST_CHANGED_MS, what: file.additions === null ? 'not text' : null,
      })),
      // Git counts nothing in a file that it does not know yet.
      ...ready.status.files.filter(({ path }) => !known.has(path)).map((file) => ({ key: file.path, path: file.path, added: null, removed: null, what: isUntracked(file) ? 'new' : null })),
    ];
  }, [ready, movedAt]);
  // On a laptop there is room for both, so the first file is open already.
  const open = files.some(({ key }) => key === chosen) ? chosen : phone ? null : firstOf(files);
  const file = files.find(({ key }) => key === open);
  const lines = useLines((path) => seam.gitDiff(sessionId, { path, scope: 'session' }), open, `${file?.added} ${file?.removed} ${movedAt.get(open ?? '') ?? ''}`);

  if (read.phase === 'loading') return <div className="ch" data-testid="session-changes-body"><EmptyState>Reading what it changed</EmptyState></div>;
  if (read.phase === 'error') {
    return <div className="ch" data-testid="session-changes-body"><Notice title="Its changes could not be read" actions={[{ label: WORDS.tryAgain, run: again }]}>{read.message || 'The server did not answer.'}</Notice></div>;
  }
  if (!ready) return <SessionCheckoutChanges seam={seam} sessionId={sessionId} live={live} cause={NO_COPY[read.status.unavailableReason ?? ''] ?? 'Git cannot read its changes.'} />;

  const { status, diff } = ready;
  const unknown = files.filter(({ what }) => what === 'new').length;
  const conflicts = status.files.filter(isUnmerged).map(({ path }) => path);
  const stat = diff?.stat ?? { filesChanged: 0, additions: 0, deletions: 0 };
  const list = (
    <>
      <FileList files={files} open={open} onOpen={setChosen} />
      {diff?.filesTruncated || status.filesTruncated ? <p className="ch-quiet" data-testid="session-changes-truncated">There are more files than this list has.</p> : null}
      {status.dirty.total > 0 ? (
        <section className="ch-open" aria-label="Not committed yet" data-testid="session-changes-open-work">
          <h3>Not committed yet <span>{status.dirty.total}</span></h3>
          <Button onClick={onCommit}>Choose and commit</Button>
        </section>
      ) : null}
    </>
  );
  return (
    <div className="ch" data-testid="session-changes-body" data-arrangement={phone ? 'phone' : 'desktop'} data-pane={open === null ? 'list' : 'diff'}>
      {phone && open !== null ? null : (
        <header className="ch-top" data-testid="session-changes-header">
          <p className="ch-stat" data-testid="session-changes-totals">
            {files.length === 0 ? 'It has not changed any file.'
              : stat.filesChanged === 0 ? count(files.length, unknown === files.length ? 'new file' : 'file')
                : `${changedLine(stat.filesChanged, stat.additions, stat.deletions)}${unknown > 0 ? `, and ${count(unknown, 'new file')}` : ''}`}
          </p>
          {status.branch ? <p className="ch-quiet">On the branch {status.branch}{status.baseRef ? `, which began at ${status.baseRef}` : ''}</p> : null}
        </header>
      )}
      {conflicts.length > 0 ? <Conflict paths={conflicts} /> : null}
      {files.length === 0 ? null : (
        <Sides phone={phone} list={list} onBack={() => setChosen(null)} lines={open === null ? null
          : lines.phase === 'loading' ? <p className="ch-quiet">Reading its lines</p>
            : lines.phase === 'error' ? <p className="ch-problem" role="alert" data-testid="session-changes-diff-error">The lines of {open} could not be read. {lines.message}</p>
              : <Lines path={open} added={file?.added} removed={file?.removed} diff={lines.value.diff} cut={lines.value.diffTruncated ? CUT : null} />} />
      )}
    </div>
  );
}
