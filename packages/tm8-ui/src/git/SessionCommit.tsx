/**
 * WHAT IS NOT COMMITTED YET, for whoever commits by hand: choose files, or parts of one, and commit them. It opens from the
 * view Changes (`SessionChangesBody`) and leads back there.
 *
 * ONE COMMIT IS MADE OF WHAT GIT HOLDS READY FOR IT. Ticked files are put in whole on the way, so a file that was put in earlier
 * and is not ticked would go along unseen. This says so by name before the press (`outside`), and the server refuses it as well.
 * With nothing ticked the commit takes what is in and no more. That is the only way to commit parts of a file: until 28 December
 * 2026 the button asked for a ticked file, the server took that one whole, and the note beside it said that it would not.
 *
 * PART OF A FILE. The numbers of the chosen parts are sent, and never their text: a text that a page could hand to git would be
 * a way to write into any file of the project. The mark of the read they were chosen in goes along (`hunkDigest`), so when the
 * agent writes the file meanwhile, the server refuses instead of taking lines that nobody saw. Parts can be chosen where one
 * side is what is in the commit; against the beginning of the branch there is nothing to put them into.
 *
 * NO OTHER BRANCH can be opened here: an agent may be at work in this copy.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EntityId, SessionGitDiff, SessionGitFile, SessionGitStatus } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { WORDS } from '../domain/words';
import { Button, EmptyState, Notice } from '../kit';
import { useMobileSurface } from '../mobile';
import { count } from '../observability/words';
import { Conflict, CUT, FileList, JUST_CHANGED_MS, Lines, POLL_MS, Sides, type ChangedFile } from './ChangedFiles';
import { CHANGE_FILTERS, CHANGE_FILTER_LABEL, FILTER_SCOPE, SCOPE_CAPTION, isPartlyStaged, isStaged, isUnmerged, isUnstaged, isUntracked, matchesFilter, statusTitle, type ChangeFilter } from './change-state';

export interface SessionCommitProps {
  seam: Seam;
  sessionId: EntityId;
  live: boolean;
  onBack(): void;
}

type StatusState = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; status: SessionGitStatus };
type Scope = 'session' | 'staged' | 'unstaged';
/** By path AND scope: a slow answer about the same file in another comparison is the answer to another question. */
type DiffState = { phase: 'idle' } | { phase: 'loading'; path: string; scope: Scope } | { phase: 'error'; path: string; scope: Scope; message: string } | { phase: 'ready'; path: string; scope: Scope; diff: SessionGitDiff };
type Verb = 'stage' | 'unstage' | 'commit';
type FileStat = { added: number | null; removed: number | null };

/**
 * Which side of a file is shown. Under “All” it is the one that something can be done with: what the commit would leave out, and
 * else what it takes along. A file git does not know has no sides.
 */
const scopeOf = (path: string, filter: ChangeFilter, files: readonly SessionGitFile[]): Scope => {
  const file = filter === 'all' ? files.find((f) => f.path === path) : undefined;
  return file ? (isUnstaged(file) ? 'unstaged' : isStaged(file) ? 'staged' : 'session') : FILTER_SCOPE[filter];
};
const said = (error: unknown, otherwise: string): string => (error instanceof Error && error.message !== '' ? error.message : otherwise);
const isIn = (n: number): string => (n === 0 ? 'Nothing is in it now.' : `${count(n, 'file')} ${n === 1 ? 'is' : 'are'} in it now.`);

export function SessionCommit({ seam, sessionId, live, onBack }: SessionCommitProps) {
  const { oneSurface: phone } = useMobileSurface();
  const [status, setStatus] = useState<StatusState>({ phase: 'loading' });
  const [filter, setFilter] = useState<ChangeFilter>('all');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [diff, setDiff] = useState<DiffState>({ phase: 'idle' });
  /** The parts that are ticked in the file that is open now. A number belongs to one read, so every read clears them. */
  const [parts, setParts] = useState<ReadonlySet<number>>(() => new Set());
  const [busy, setBusy] = useState<Verb | null>(null);
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const hasLoaded = useRef(false);
  const openPath = useRef<string | null>(null);
  /* Only the newest question may write. The five-second read overlaps every press, and an old answer would draw what is in the
     commit as it was before the press. */
  const diffTicket = useRef(0);
  const statusTicket = useRef(0);
  /* As it is now, and not as it was when a press began. Written at once by the press: an effect would come too late for an
     answer that lands in between. */
  const filterRef = useRef<ChangeFilter>('all');
  useEffect(() => { filterRef.current = filter; }, [filter]);
  const filesRef = useRef<readonly SessionGitFile[]>([]);
  const scopeNow = (path: string) => scopeOf(path, filterRef.current, filesRef.current);

  const loadStatus = useCallback(async () => {
    const ticket = ++statusTicket.current;
    try {
      const next = await seam.gitStatus(sessionId);
      if (ticket !== statusTicket.current) return;
      hasLoaded.current = true;
      filesRef.current = next.files;
      setStatus({ phase: 'ready', status: next });
      // What is committed meanwhile cannot stay ticked.
      setSelected((prev) => {
        if (prev.size === 0) return prev;
        const there = new Set(next.files.map((f) => f.path));
        const kept = new Set([...prev].filter((p) => there.has(p)));
        return kept.size === prev.size ? prev : kept;
      });
    } catch (error) {
      if (ticket === statusTicket.current && !hasLoaded.current) setStatus({ phase: 'error', message: said(error, 'The server did not answer.') });
    }
  }, [seam, sessionId]);

  const loadDiff = useCallback(async (path: string, scope: Scope) => {
    openPath.current = path;
    const ticket = ++diffTicket.current;
    setDiff({ phase: 'loading', path, scope });
    setParts(new Set());
    try {
      // One file, asked of the server: what is cut off a long answer would be missing here.
      const next = await seam.gitDiff(sessionId, { path, scope });
      if (ticket === diffTicket.current) setDiff({ phase: 'ready', path, scope, diff: next });
    } catch (error) {
      if (ticket === diffTicket.current) setDiff({ phase: 'error', path, scope, message: said(error, 'The server did not answer.') });
    }
  }, [seam, sessionId]);

  /** Back to the list, on a phone. An answer on its way does not open the file again, and no later read does. */
  const closeDiff = useCallback(() => {
    diffTicket.current += 1;
    openPath.current = null;
    setDiff({ phase: 'idle' });
    setParts(new Set());
  }, []);

  useEffect(() => { void loadStatus(); }, [loadStatus]);

  const [stats, setStats] = useState<ReadonlyMap<string, FileStat>>(() => new Map());
  const [movedAt, setMovedAt] = useState<ReadonlyMap<string, number>>(() => new Map());
  const statsRef = useRef<ReadonlyMap<string, FileStat> | null>(null);
  const statsTicket = useRef(0);
  const partsRef = useRef(parts);
  useEffect(() => { partsRef.current = parts; }, [parts]);

  /** The numbers beside the names, and which files are written this moment: their numbers moved between two reads. */
  const loadStats = useCallback(async () => {
    const ticket = ++statsTicket.current;
    let answer: SessionGitDiff;
    try { answer = await seam.gitDiff(sessionId, { maxBytes: 1 }); } catch { return; }
    if (ticket !== statsTicket.current || !answer.available) return;
    const next = new Map(answer.files.map((f) => [f.path, { added: f.additions, removed: f.deletions }]));
    const prev = statsRef.current;
    statsRef.current = next;
    setStats(next);
    if (prev === null) return;
    const moved = [...next].filter(([path, now]) => { const was = prev.get(path); return was === undefined || was.added !== now.added || was.removed !== now.removed; }).map(([path]) => path);
    if (moved.length === 0) return;
    const at = Date.now();
    setMovedAt((all) => new Map([...all, ...moved.map((path) => [path, at] as const)]));
    // Not under somebody who has ticked parts of it: a new read numbers them anew.
    const path = openPath.current;
    if (path !== null && moved.includes(path) && partsRef.current.size === 0) void loadDiff(path, scopeNow(path));
  }, [seam, sessionId, loadDiff]);

  useEffect(() => { void loadStats(); }, [loadStats]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { void loadStatus(); void loadStats(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, loadStatus, loadStats]);

  const run = useCallback(async (verb: Verb, does: () => Promise<string>) => {
    setBusy(verb);
    setProblem(null);
    try {
      setReceipt(await does());
    } catch (error) {
      setReceipt(null);
      setProblem(said(error, 'The server did not answer.'));
    } finally {
      setBusy(null);
      await loadStatus();
      void loadStats();
      const path = openPath.current;
      if (path !== null) await loadDiff(path, scopeNow(path));
    }
  }, [loadDiff, loadStatus, loadStats]);

  const files: readonly SessionGitFile[] = status.phase === 'ready' ? status.status.files : [];
  /** All of them, and not only the rows that are here: the server cuts a long list, and never these numbers. */
  const counts = useMemo(() => {
    if (status.phase !== 'ready') return { all: 0, staged: 0, unstaged: 0, untracked: 0 };
    const { dirty } = status.status;
    return { all: dirty.total, staged: dirty.staged, unstaged: dirty.unstaged, untracked: dirty.untracked };
  }, [status]);
  const shown = useMemo(() => files.filter((f) => matchesFilter(f, filter)), [files, filter]);
  const chosen = useMemo(() => files.filter((f) => selected.has(f.path)), [files, selected]);
  /** In the commit already, and not ticked. The server looks once more, at all of them. */
  const outside = useMemo(() => (selected.size === 0 ? [] : files.filter((f) => isStaged(f) && !selected.has(f.path)).map((f) => f.path)), [files, selected]);
  const partly = useMemo(() => chosen.filter(isPartlyStaged), [chosen]);
  const ready = useMemo(() => files.filter(isStaged), [files]);
  /** Any of these stops all three, whatever is ticked. */
  const conflicts = useMemo(() => files.filter(isUnmerged).map((f) => f.path), [files]);

  const toggle = (path: string) => setSelected((prev) => { const next = new Set(prev); if (!next.delete(path)) next.add(path); return next; });
  const togglePart = useCallback((index: number) => setParts((prev) => { const next = new Set(prev); if (!next.delete(index)) next.add(index); return next; }), []);

  const back = <Button look="quiet" className="ch-back" data-testid="session-commit-back" onClick={onBack}>All changes</Button>;
  if (status.phase === 'loading') return <div className="ch" data-testid="session-changes-body">{back}<EmptyState>Reading what is not committed</EmptyState></div>;
  if (status.phase === 'error') {
    return <div className="ch" data-testid="session-changes-body">{back}<Notice title="It could not be read" actions={[{ label: WORDS.tryAgain, run: () => void loadStatus() }]}>{status.message}</Notice></div>;
  }

  const s = status.status;
  const outcome = (
    <>
      {receipt ? <p className="ch-receipt" role="status" data-testid="session-changes-receipt">{receipt}</p> : null}
      {problem ? <p className="ch-problem" role="alert" data-testid="session-changes-error">{problem}</p> : null}
    </>
  );
  if (s.dirty.total === 0) {
    return (
      <div className="ch" data-testid="session-changes-body">
        <header className="ch-top">{back}<h3 className="ch-stat" data-testid="session-changes-empty">Everything is committed</h3></header>
        {outcome}
      </div>
    );
  }
  const move = (action: 'stage' | 'unstage', paths: string[], what: string) => run(action, async () => {
    const { dirty } = await seam.commands.gitStage(sessionId, { action, paths });
    return `${what} ${paths.length === 1 ? 'is' : 'are'} ${action === 'stage' ? 'in the commit' : 'out of the commit'}. ${isIn(dirty.staged)}`;
  });
  const nameOf = (paths: readonly string[]): string => (paths.length === 1 ? paths[0]! : count(paths.length, 'file'));
  const now = Date.now();
  const rows: ChangedFile[] = shown.map((f) => {
    const stat = stats.get(f.path);
    const quiet = { look: 'quiet' as const, className: 'ch-move', refused: busy ? 'It is on its way' : null, 'data-path': f.path };
    return {
      key: f.path, path: f.path, added: stat?.added ?? null, removed: stat?.removed ?? null, now: now - (movedAt.get(f.path) ?? 0) < JUST_CHANGED_MS, title: `${f.path}. ${statusTitle(f)}`,
      what: isUnmerged(f) ? null : isUntracked(f) ? 'new' : isPartlyStaged(f) ? 'partly in' : isStaged(f) ? 'in' : null,
      before: <input type="checkbox" className="ch-check" checked={selected.has(f.path)} aria-label={`Choose ${f.path}`} data-testid="session-changes-check" data-path={f.path} onChange={() => toggle(f.path)} />,
      after: isUnmerged(f) ? <span className="ch-file__what" data-testid="session-changes-row-conflict">two sides</span> : (
        <>
          {isStaged(f) && !isUnstaged(f) ? null : <Button {...quiet} aria-label={`Put in the commit: ${f.path}`} data-testid="session-changes-row-stage" onClick={() => void move('stage', [f.path], f.path)}>Put in</Button>}
          {isStaged(f) ? <Button {...quiet} aria-label={`Take out of the commit: ${f.path}`} data-testid="session-changes-row-unstage" onClick={() => void move('unstage', [f.path], f.path)}>Take out</Button> : null}
        </>
      ),
    };
  });

  const read = diff.phase === 'ready' ? diff.diff : null;
  const hunks = read?.hunks && read.hunks.length > 0 ? read.hunks : null;
  // What is in can only come out, and what is not in can only go in.
  const action: 'stage' | 'unstage' = read?.scope === 'staged' ? 'unstage' : 'stage';
  const noParts = !read || hunks ? null
    // The merge that stops it is said above. All other files with one side only are new.
    : read.scope === 'session' ? (conflicts.includes(diff.phase === 'ready' ? diff.path : '') ? null : 'A new file goes in whole.')
      : read.diffTruncated ? 'It is too long to choose parts of it here.'
        : read.files[0]?.additions === null ? 'It is not text, so it goes in whole.' : 'There is nothing in it to choose.';

  const stopped = conflicts.length > 0;
  const paths = [...selected];
  const why = stopped ? 'A merge is not finished' : selected.size === 0 && ready.length === 0 ? 'Tick the files that belong in it' : message.trim() === '' ? 'Say in a few words what changed' : outside.length > 0 ? 'Something else is in the commit' : busy ? 'It is on its way' : null;
  const commit = () => run('commit', async () => {
    const done = await seam.commands.gitCommit(sessionId, { message: message.trim(), ...(paths.length > 0 ? { paths } : {}) });
    setMessage('');
    setSelected(new Set());
    return `Committed ${count(done.files.length, 'file')} on ${done.branch}, as ${done.oid.slice(0, 10)}.`;
  });

  return (
    <div className="ch" data-testid="session-changes-body" data-arrangement={phone ? 'phone' : 'desktop'} data-pane={diff.phase === 'idle' ? 'list' : 'diff'}>
      {phone && diff.phase !== 'idle' ? null : (
        <header className="ch-top" data-testid="session-changes-header">
          {back}
          <h3 className="ch-stat">Not committed yet <span>{s.dirty.total}</span></h3>
          <div className="ch-filters" role="group" aria-label="Show">
            {CHANGE_FILTERS.map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} data-testid={`session-changes-filter-${f}`} onClick={() => {
                filterRef.current = f;
                setFilter(f);
                // The question is another one, so the open file is read again.
                if (openPath.current !== null) void loadDiff(openPath.current, scopeNow(openPath.current));
              }}>{CHANGE_FILTER_LABEL[f]} <span>{counts[f]}</span></button>
            ))}
          </div>
          <Button look="quiet" data-testid="session-changes-refresh" onClick={() => { void loadStatus(); void loadStats(); }}>Read again</Button>
        </header>
      )}
      {stopped ? <Conflict paths={conflicts} /> : null}
      <Sides phone={phone} onBack={closeDiff}
        list={rows.length === 0 ? (
          <p className="ch-quiet" data-testid="session-changes-empty">None of them is here.</p>
        ) : (
          <>
            <p className="ch-tick">
              {selected.size < shown.length ? <button type="button" className="ch-link" data-testid="session-changes-select-all" onClick={() => setSelected(new Set(shown.map((f) => f.path)))}>Tick all {shown.length}</button> : null}
              {selected.size > 0 ? <button type="button" className="ch-link" data-testid="session-changes-clear" onClick={() => setSelected(new Set())}>Untick</button> : null}
            </p>
            <FileList files={rows} open={diff.phase === 'idle' ? null : diff.path} onOpen={(path) => void loadDiff(path, scopeNow(path))} />
            {s.filesTruncated ? <p className="ch-quiet" data-testid="session-changes-truncated">There are more files than this list has.</p> : null}
          </>
        )}
        lines={diff.phase === 'idle' ? null
          : diff.phase === 'loading' ? <p className="ch-quiet">Reading its lines</p>
            : diff.phase === 'error' ? <p className="ch-problem" role="alert" data-testid="session-changes-diff-error">The lines of {diff.path} could not be read. {diff.message}</p>
              : (
                <Lines path={diff.path} added={read?.files[0]?.additions ?? null} removed={read?.files[0]?.deletions ?? null} diff={diff.diff.diff} cut={diff.diff.diffTruncated ? CUT : null}
                  none="There is nothing of it on this side."
                  selection={hunks ? { selected: parts, onToggle: togglePart, disabled: busy !== null, noun: 'part' } : undefined}>
                  {diff.diff.scope === 'session' ? null : <p className="ch-quiet" data-testid="session-changes-diff-scope" data-scope={diff.diff.scope}>{SCOPE_CAPTION[diff.diff.scope]}</p>}
                  {hunks ? (
                    <div className="ch-parts" data-testid="session-changes-hunk-bar" data-scope={diff.diff.scope}>
                      <span data-testid="session-changes-hunk-count">{parts.size === 0 ? `${count(hunks.length, 'part')}. Tick what you want of it.` : `${parts.size} of ${count(hunks.length, 'part')} ticked`}</span>
                      {parts.size < hunks.length ? <button type="button" className="ch-link" data-testid="session-changes-hunk-all" onClick={() => setParts(new Set(hunks.map((h) => h.index)))}>Tick all</button> : null}
                      {parts.size > 0 ? (
                        <>
                          <button type="button" className="ch-link" data-testid="session-changes-hunk-clear" onClick={() => setParts(new Set())}>Untick</button>
                          <Button refused={busy ? 'It is on its way' : null} data-testid="session-changes-hunk-apply" data-action={action} onClick={() => void run(action, async () => {
                            const indices = [...parts].sort((a, b) => a - b);
                            const digest = diff.diff.hunkDigest;
                            const { hunkSelection } = await seam.commands.gitStage(sessionId, { action, hunks: { path: diff.path, indices, ...(digest === null ? {} : { digest }) } });
                            return `${hunkSelection?.applied ?? indices.length} of ${count(hunkSelection?.total ?? hunks.length, 'part')} of ${hunkSelection?.path ?? diff.path} ${action === 'stage' ? 'went into' : 'came out of'} the commit.`;
                          })}>{`${action === 'stage' ? 'Put' : 'Take'} ${count(parts.size, 'part')} ${action === 'stage' ? 'in' : 'out'}`}</Button>
                        </>
                      ) : null}
                    </div>
                  ) : noParts ? <p className="ch-quiet" data-testid="session-changes-hunk-refusal">{noParts}</p> : null}
                </Lines>
              )} />

      <div className="ch-commit" data-testid="session-changes-bar">
        {!stopped && outside.length > 0 ? (
          <p className="ch-quiet" data-testid="session-changes-outside-gate">
            {outside.slice(0, 3).join(', ')}{outside.length > 3 ? ` and ${outside.length - 3} more` : ''} {outside.length === 1 ? 'is' : 'are'} in the commit too, and not ticked. Tick {outside.length === 1 ? 'it' : 'them'}, or{' '}
            <button type="button" className="ch-link" data-testid="session-changes-unstage-outside" onClick={() => { if (!busy) void move('unstage', outside, nameOf(outside)); }}>take {outside.length === 1 ? 'it' : 'them'} out</button>.
          </p>
        ) : null}
        {partly.length > 0 ? <p className="ch-quiet" data-testid="session-changes-partial-note">{nameOf(partly.map((f) => f.path))} {partly.length === 1 ? 'goes' : 'go'} in whole. Untick {partly.length === 1 ? 'it' : 'them'} to commit only the parts that are in.</p> : null}
        <label className="ch-message"><span className="kit-hidden">What changed</span>
          <input value={message} placeholder="What changed, in a few words" data-testid="session-changes-commit-message" onChange={(e) => setMessage(e.target.value)} />
        </label>
        <Button look="primary" refused={why} data-testid="session-changes-commit" onClick={() => void commit()}>{busy === 'commit' ? 'Committing…' : selected.size > 0 ? `Commit ${count(selected.size, 'file')}` : ready.length > 0 ? 'Commit what is in' : 'Commit'}</Button>
        {!stopped && chosen.some((f) => !isStaged(f) || isUnstaged(f)) ? <Button look="quiet" refused={busy ? 'It is on its way' : null} data-testid="session-changes-stage" onClick={() => void move('stage', paths, nameOf(paths))}>Put in</Button> : null}
        {!stopped && chosen.some(isStaged) ? <Button look="quiet" refused={busy ? 'It is on its way' : null} data-testid="session-changes-unstage" onClick={() => void move('unstage', paths, nameOf(paths))}>Take out</Button> : null}
        <span className="ch-quiet" data-testid="session-changes-selection-count">{selected.size > 0 ? `${selected.size} ticked` : ready.length > 0 ? isIn(ready.length) : 'No file is ticked'}</span>
      </div>
      {outcome}
    </div>
  );
}
