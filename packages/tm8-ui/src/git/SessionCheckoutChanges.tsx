/**
 * CHANGES OF AN AGENT WITHOUT A COPY OF ITS OWN, read from the projects it cloned into its folder: one part for each, with its
 * branch, and every file that differs from where that began, committed or not. Nothing can be committed from here, because the
 * folder is the agent's.
 *
 * Measured on 7 October 2026: 8 of 13 running agents had no copy. They clone, edit with commands and commit to a branch, and
 * their own record names one file at most.
 *
 * TWO SOURCES, one press apart: what git finds on the disk, and what the agent wrote by its own record. The record also has
 * files outside of every project; git also has what a command changed. A server that is too old to look into the folder, and a
 * folder without a project, are answered by the record alone.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EntityId, SessionCheckout, SessionCheckoutFile } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { WORDS } from '../domain/words';
import { EmptyState, Notice } from '../kit';
import { relTime } from '../kit/time';
import { useMobileSurface } from '../mobile';
import { count } from '../observability/words';
import { changedLine, CUT, FileList, firstOf, JUST_CHANGED_MS, Lines, POLL_MS, Sides, useLines, type ChangedFile } from './ChangedFiles';
import { SessionTranscriptChanges } from './SessionTranscriptChanges';

const WHAT: Readonly<Record<SessionCheckoutFile['change'], string | null>> = { A: 'new', M: null, D: 'deleted', R: 'renamed', '?': 'new' };

type Read = { phase: 'loading' } | { phase: 'none' } | { phase: 'ready'; checkouts: SessionCheckout[]; truncated: boolean };

export interface SessionCheckoutChangesProps {
  seam: Seam;
  sessionId: EntityId;
  live: boolean;
  /** Why git cannot answer for it as a whole. */
  cause: string;
}

const keyOf = (checkout: string, path: string) => `${checkout}\u0000${path}`;
const partsOf = (key: string) => key.split('\u0000') as [checkout: string, path: string];
const sigOf = (f: SessionCheckoutFile): string => `${f.change}:${f.additions}:${f.deletions}:${f.uncommitted}`;

export function SessionCheckoutChanges({ seam, sessionId, live, cause }: SessionCheckoutChangesProps) {
  const { oneSurface: phone } = useMobileSurface();
  const [read, setRead] = useState<Read>({ phase: 'loading' });
  const [failed, setFailed] = useState(false);
  const [byRecord, setByRecord] = useState(false);
  const [movedAt, setMovedAt] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [chosen, setChosen] = useState<string | null>(null);
  /** A server that does not know the question answers it the same way every time. It is asked once. */
  const [unserved, setUnserved] = useState(false);
  const ticket = useRef(0);
  const before = useRef<Map<string, string> | null>(null);

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const answer = await seam.gitCheckouts(sessionId);
      if (mine !== ticket.current) return;
      setFailed(false);
      const checkouts = answer.available ? answer.checkouts.filter((c) => c.readable) : [];
      if (checkouts.length === 0) return setRead({ phase: 'none' });
      const now = new Map(checkouts.flatMap((c) => c.files.map((f) => [keyOf(c.name, f.path), sigOf(f)] as const)));
      const was = before.current;
      before.current = now;
      const moved = was ? [...now].filter(([key, sig]) => was.get(key) !== sig).map(([key]) => key) : [];
      if (moved.length > 0) setMovedAt((all) => new Map([...all, ...moved.map((key) => [key, Date.now()] as const)]));
      setRead({ phase: 'ready', checkouts, truncated: answer.checkoutsTruncated });
    } catch {
      if (mine !== ticket.current) return;
      // A later read that fails leaves what is on the screen, and says so.
      setRead((now) => {
        if (now.phase === 'ready') return now;
        setUnserved(true);
        return { phase: 'none' };
      });
      setFailed(true);
    }
  }, [seam, sessionId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!live || unserved) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, unserved, load]);

  const now = Date.now();
  const checkouts = read.phase === 'ready' ? read.checkouts : [];
  const groups = checkouts.map((c) => ({
    c, files: c.files.map((f): ChangedFile => ({
      key: keyOf(c.name, f.path), path: f.path, added: f.additions, removed: f.deletions, now: now - (movedAt.get(keyOf(c.name, f.path)) ?? 0) < JUST_CHANGED_MS,
      what: f.additions === null && f.change !== 'D' ? 'not text' : WHAT[f.change],
    })),
  }));
  const files = groups.flatMap((group) => group.files);
  const open = files.some(({ key }) => key === chosen) ? chosen : phone ? null : groups.map((group) => firstOf(group.files)).find((key) => key !== null) ?? null;
  const file = files.find(({ key }) => key === open);
  const lines = useLines((key) => { const [checkout, path] = partsOf(key); return seam.gitCheckoutDiff(sessionId, checkout, path); }, open, `${file?.added} ${file?.removed} ${movedAt.get(open ?? '') ?? ''}`);

  if (read.phase === 'loading') return <div className="ch" data-testid="session-changes-body" data-source="checkouts"><EmptyState>Reading what it changed</EmptyState></div>;
  if (read.phase === 'none') return <SessionTranscriptChanges seam={seam} sessionId={sessionId} live={live} cause={cause} />;

  const source = (
    <div className="ch-filters" role="group" aria-label="Read from" data-testid="session-changes-sources">
      <button type="button" aria-pressed={!byRecord} data-testid="session-changes-source-git" onClick={() => setByRecord(false)}>On the disk</button>
      <button type="button" aria-pressed={byRecord} data-testid="session-changes-source-transcript" onClick={() => setByRecord(true)}>By its own record</button>
    </div>
  );
  if (byRecord) return <SessionTranscriptChanges seam={seam} sessionId={sessionId} live={live} source={source} />;

  const sum = (of: 'filesChanged' | 'additions' | 'deletions') => checkouts.reduce((all, c) => all + c.stat[of], 0);
  return (
    <div className="ch" data-testid="session-changes-body" data-source="checkouts" data-arrangement={phone ? 'phone' : 'desktop'} data-pane={open === null ? 'list' : 'diff'}>
      {phone && open !== null ? null : (
        <header className="ch-top" data-testid="session-changes-header">
          <p className="ch-stat" data-testid="session-changes-totals">{sum('filesChanged') === 0 ? 'It has not changed any file.' : changedLine(sum('filesChanged'), sum('additions'), sum('deletions'))}</p>
          {source}
        </header>
      )}
      {failed ? <Notice tone="note" title="The newest read failed" actions={[{ label: WORDS.tryAgain, run: () => void load() }]}>What stands here is a little older.</Notice> : null}
      <Sides phone={phone} onBack={() => setChosen(null)}
        list={(
          <>
            {groups.map(({ c, files: its }) => (
              <section key={c.name} className="ch-project" aria-label={c.name} data-testid="session-changes-checkout" data-checkout={c.name}>
                <h3 title={c.remote ?? undefined}>{c.name === '.' ? 'Its folder' : c.name}</h3>
                <p className="ch-quiet" data-testid="session-changes-checkout-facts">
                  {[
                    c.branch ? `Branch ${c.branch}` : 'On no branch',
                    c.baseRef !== null && c.ahead !== null ? `${count(c.ahead, 'commit')} since ${c.baseRef}` : null,
                    c.uncommitted > 0 ? `${count(c.uncommitted, 'file')} not committed yet` : null,
                    c.lastCommitAt ? `last commit ${relTime(c.lastCommitAt, now)}` : null,
                    c.shared ? 'others work in it too' : null,
                  ].filter(Boolean).join(', ')}
                </p>
                {its.length === 0 ? <p className="ch-quiet">Nothing is different here.</p> : <FileList files={its} open={open} onOpen={setChosen} />}
                {c.filesTruncated ? <p className="ch-quiet" data-testid="session-changes-truncated">These are the first {c.files.length} of {c.stat.filesChanged} files.</p> : null}
              </section>
            ))}
            {read.truncated ? <p className="ch-quiet">There are more projects in its folder than stand here.</p> : null}
          </>
        )}
        lines={open === null ? null
          : lines.phase === 'loading' ? <p className="ch-quiet">Reading its lines</p>
            : lines.phase === 'error' ? <p className="ch-problem" role="alert" data-testid="session-changes-diff-error">The lines could not be read. {lines.message}</p>
              : <Lines path={lines.value.path} added={lines.value.additions} removed={lines.value.deletions} diff={lines.value.diff} cut={lines.value.diffTruncated ? CUT : null} />} />
    </div>
  );
}
