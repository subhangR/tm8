/**
 * CHANGES BY THE AGENT'S OWN RECORD: the files it wrote with its own tools, for an agent whom git cannot answer for.
 *
 * WHAT IT IS NOT, and this is said above the list, because whoever takes it for git's answer trusts it wrong: a file that a
 * command changed is not in it, and the lines are as the agent wrote them then, not as they are now. Whether a file is new
 * cannot be told either.
 *
 * The server reads the whole record for this, up to 150 MB, so it is asked when the view opens, on a press, and every half
 * minute while the agent runs.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EntityId, SessionTranscriptPage } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { WORDS } from '../domain/words';
import { EmptyState, Notice } from '../kit';
import { useMobileSurface } from '../mobile';
import { count } from '../observability/words';
import { changedLine, FileList, firstOf, Lines, Sides, type ChangedFile } from './ChangedFiles';
import { keepRepoChanges } from './change-paths';
import { diffTextOf, elidedCount, UNNUMBERED } from './SessionFileChanges';

export const TRANSCRIPT_POLL_MS = 30_000;

const NO_RECORD: Readonly<Record<NonNullable<SessionTranscriptPage['unavailableReason']>, string>> = {
  no_native_session_id: 'It started before tm8 kept the records of agents, so nobody can say what it wrote.',
  unsupported_agent_tool: 'tm8 cannot read the record that this kind of agent keeps.',
  no_transcript_file: 'It has no record yet. It has not written anything, or the record was cleaned up.',
  unreadable: 'Its record cannot be read on this server.',
};

type Read = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'none'; why: string } | { phase: 'ready'; kept: ReturnType<typeof keepRepoChanges>; turns: number; filesTruncated: boolean };

export interface SessionTranscriptChangesProps {
  seam: Seam;
  sessionId: EntityId;
  live: boolean;
  /** Why git cannot answer. Absent: it can, and somebody asked for the record. */
  cause?: string;
  /** The way back to git's answer, where there is one. */
  source?: ReactNode;
}

export function SessionTranscriptChanges({ seam, sessionId, live, cause, source }: SessionTranscriptChangesProps) {
  const { oneSurface: phone } = useMobileSurface();
  const [read, setRead] = useState<Read>({ phase: 'loading' });
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const page = await seam.transcript(sessionId, { last: 1, files: true });
      if (mine !== ticket.current) return;
      setFailed(false);
      if (!page.available) return setRead({ phase: 'none', why: NO_RECORD[page.unavailableReason ?? 'unreadable'] });
      const changes = page.fileChanges ?? null;
      setRead(changes === null ? { phase: 'none', why: 'The record of this kind of agent does not say which files it wrote.' } : { phase: 'ready', kept: keepRepoChanges(changes), turns: changes.turns, filesTruncated: changes.filesTruncated });
    } catch (error) {
      if (mine !== ticket.current) return;
      setRead((now) => (now.phase === 'ready' ? now : { phase: 'error', message: error instanceof Error ? error.message : '' }));
      setFailed(true);
    }
  }, [seam, sessionId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), TRANSCRIPT_POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  const files = useMemo<ChangedFile[]>(() => (read.phase === 'ready'
    // Its last step is only worth a word when it took more than one.
    ? read.kept.files.map((f) => ({ key: f.path, path: f.path, added: f.linesAdded, removed: f.linesRemoved, what: read.turns > 1 && f.lastTurn ? 'last step' : null })) : []), [read]);
  const open = files.some(({ key }) => key === chosen) ? chosen : phone ? null : firstOf(files);
  const file = read.phase === 'ready' ? read.kept.files.find((f) => f.path === open) ?? null : null;

  if (read.phase !== 'ready') {
    return (
      <div className="ch" data-testid="session-changes-body" data-source="transcript">
        {source}
        <div data-testid="session-changes-transcript-state" data-phase={read.phase}>
          {read.phase === 'loading' ? <EmptyState>Reading what it changed</EmptyState>
            : read.phase === 'error' ? <Notice title="Its record could not be read" actions={[{ label: WORDS.tryAgain, run: () => void load() }]}>{read.message || 'The server did not answer.'}</Notice>
              : <Notice tone="note" title="Nobody can say which files it changed">{[cause, read.why].filter(Boolean).join(' ')}</Notice>}
        </div>
      </div>
    );
  }

  const { kept, filesTruncated } = read;
  const text = file && diffTextOf(file);
  const left = file ? elidedCount(file) : 0;
  return (
    <div className="ch" data-testid="session-changes-body" data-source="transcript" data-arrangement={phone ? 'phone' : 'desktop'} data-pane={open === null ? 'list' : 'diff'}>
      {phone && open !== null ? null : (
        <header className="ch-top" data-testid="session-changes-header">
          <p className="ch-stat" data-testid="session-changes-totals">{files.length === 0 ? 'It has not written any file.' : changedLine(files.length, kept.totalAdded, kept.totalRemoved)}</p>
          {source}
          <p className="ch-quiet" data-testid="session-changes-provenance">{cause ? `${cause} ` : ''}These are the files it wrote by its own record. What it changed with a command is not among them.</p>
        </header>
      )}
      {failed ? <Notice tone="note" title="The newest read failed" actions={[{ label: WORDS.tryAgain, run: () => void load() }]}>What stands here is a little older.</Notice> : null}
      {files.length === 0 ? null : (
        <Sides phone={phone} onBack={() => setChosen(null)}
          list={(
            <>
              <FileList files={files} open={open} onOpen={setChosen} />
              {filesTruncated ? <p className="ch-quiet" data-testid="session-changes-truncated">There are more files than this list has.</p> : null}
            </>
          )}
          lines={file === null ? null : (
            <Lines path={file.path} added={file.linesAdded} removed={file.linesRemoved} diff={text ?? ''} className={UNNUMBERED} none="Its record does not have these lines, only how many there are."
              cut={text !== null && (left > 0 || file.hunksTruncated) ? 'Some of what it wrote here is too long to show. The numbers count all of it.' : null} />
          )} />
      )}
      {kept.hidden > 0 ? <p className="ch-quiet" data-testid="session-changes-hidden">{count(kept.hidden, 'more file')} outside of any project {kept.hidden === 1 ? 'is' : 'are'} not listed.</p> : null}
    </div>
  );
}
