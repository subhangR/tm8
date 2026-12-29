/**
 * WHAT THE FOUR FORMS OF THE VIEW CHANGES SHARE, whoever answers: git for an agent with a copy of its own, git for the folders
 * it cloned, its own record, and what somebody commits by hand. The files stand at the left, each under its folder, and the
 * lines of the open one at the right. On a phone one of the two is on the screen.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, DiffView, Notice, StateMark } from '../kit';
import type { DiffHunkSelection } from '../kit/DiffView';
import { count } from '../observability/words';
import { commonDir, relativeTo } from './change-paths';
import './session-changes.css';

/** While an agent runs, git is asked this often. */
export const POLL_MS = 5_000;
/** How long a file whose lines moved between two reads says so. */
export const JUST_CHANGED_MS = 20_000;
/** From here on a list has a field to find a file in. */
const MANY = 15;

export interface ChangedFile {
  /** What opens it. */
  key: string;
  path: string;
  /** Null: git counts no lines in it. */
  added: number | null;
  removed: number | null;
  /** Where "changed" is not what happened to it: "new", "deleted". */
  what?: string | null | undefined;
  /** It changed in the last seconds. */
  now?: boolean;
  /** Its state in words, for a pointer. */
  title?: string;
  before?: ReactNode;
  after?: ReactNode;
}

/** "4 files, 99 lines added, 111 removed". */
export const changedLine = (files: number, added: number, removed: number): string =>
  `${count(files, 'file')}, ${added.toLocaleString('en')} ${added === 1 ? 'line' : 'lines'} added, ${removed.toLocaleString('en')} removed`;

export function Counts({ added, removed }: { added: number | null; removed: number | null }) {
  if (added === null || removed === null) return null;
  return <span className="ch-counts" data-testid="session-changes-row-counts"><span data-kind="more">+{added}</span> <span data-kind="less">−{removed}</span></span>;
}

/** By folder, and by name in it. A folder is said once, without what all of them share. */
function byFolder(files: readonly ChangedFile[]): { root: string; folders: { dir: string; files: ChangedFile[] }[] } {
  const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const dirs = new Map<string, ChangedFile[]>();
  for (const file of [...files].sort((a, b) => (dirOf(a.path) === dirOf(b.path) ? (a.path < b.path ? -1 : 1) : dirOf(a.path) < dirOf(b.path) ? -1 : 1))) {
    const dir = dirOf(file.path);
    dirs.set(dir, [...(dirs.get(dir) ?? []), file]);
  }
  const root = dirs.size > 1 ? commonDir(files.map(({ path }) => path)) : '';
  return { root, folders: [...dirs].map(([dir, its]) => ({ dir: relativeTo(root, dir), files: its })) };
}
/** The one that is open when nobody has chosen: the first of the list. */
export const firstOf = (files: readonly ChangedFile[]): string | null => byFolder(files).folders[0]?.files[0]?.key ?? null;

export function FileList({ files, open, onOpen }: { files: readonly ChangedFile[]; open: string | null; onOpen(key: string): void }) {
  const [words, setWords] = useState('');
  const { root, folders } = useMemo(() => byFolder(files.filter(({ path }) => path.toLowerCase().includes(words.trim().toLowerCase()))), [files, words]);
  return (
    <div className="ch-files" data-testid="session-changes-files">
      {files.length > MANY ? (
        <label className="ch-find"><span className="kit-hidden">Find a file</span><input type="search" value={words} placeholder={`Find one of ${files.length} files`} onChange={(event) => setWords(event.target.value)} /></label>
      ) : null}
      {root ? <p className="ch-quiet ch-root" title={root} data-testid="session-changes-root">In {root}</p> : null}
      {folders.length === 0 ? <p className="ch-quiet">No file is called like that.</p> : null}
      {folders.map(({ dir, files: its }) => (
        <section key={dir} className="ch-folder" aria-label={dir || 'In the first folder'}>
          {dir ? <h4 title={dir}>{dir}</h4> : null}
          <ul>
            {its.map((file) => (
              <li key={file.key} className="ch-file" data-testid="session-changes-file" data-path={file.path} data-open={file.key === open || undefined} data-just-changed={file.now ? 'true' : undefined}>
                {file.before}
                <button type="button" className="ch-file__open" aria-current={file.key === open ? 'true' : undefined} title={file.title ?? file.path} data-testid="session-changes-open" data-path={file.path} onClick={() => onOpen(file.key)}>
                  <span className="ch-file__name">{file.path.slice(file.path.lastIndexOf('/') + 1)}</span>
                  {file.now ? <span data-testid="session-changes-just-changed"><StateMark tone="run">Just now</StateMark></span> : null}
                  {file.what ? <span className="ch-file__what">{file.what}</span> : null}
                  <Counts added={file.added} removed={file.removed} />
                </button>
                {file.after}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- its lines */

export type LinesRead<T> = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; value: T };
/**
 * The lines of the open file. `again` changes when they have: then the old ones stay until the new ones are here. An answer
 * that comes after somebody has opened another file is dropped, because it is the answer to another question.
 */
export function useLines<T>(ask: ((key: string) => Promise<T>) | null, key: string | null, again: string): LinesRead<T> {
  const [got, setGot] = useState<{ key: string; read: LinesRead<T> } | null>(null);
  const how = useRef(ask);
  how.current = ask;
  useEffect(() => {
    if (key === null || !how.current) return;
    let over = false;
    how.current(key).then(
      (value) => { if (!over) setGot({ key, read: { phase: 'ready', value } }); },
      (error: unknown) => { if (!over) setGot({ key, read: { phase: 'error', message: error instanceof Error && error.message ? error.message : 'The server did not answer.' } }); },
    );
    return () => { over = true; };
  }, [key, again]);
  return got && got.key === key ? got.read : { phase: 'loading' };
}

export interface LinesProps {
  path: string;
  added?: number | null | undefined;
  removed?: number | null | undefined;
  /** A unified diff. Empty: there is nothing to show, and `none` says why. */
  diff: string;
  none?: string;
  /** Not all of it is here. */
  cut?: string | null | undefined;
  /** On the lines themselves. */
  className?: string;
  selection?: DiffHunkSelection | undefined;
  /** Between the name and the lines. */
  children?: ReactNode;
}
export function Lines({ path, added = null, removed = null, diff, none = 'There are no lines to show: it is not text, or nothing in it is different.', cut, className, selection, children }: LinesProps) {
  const at = path.lastIndexOf('/') + 1;
  return (
    <>
      <header className="ch-head" data-testid="session-changes-diff-head">
        <h4 title={path}><span>{path.slice(0, at)}</span>{path.slice(at)}</h4>
        <Counts added={added} removed={removed} />
      </header>
      {children}
      {diff === '' ? <p className="ch-quiet" data-testid="session-changes-diff-empty">{none}</p> : <DiffView single diff={diff} {...(className ? { className } : {})} {...(selection ? { selection } : {})} />}
      {cut ? <p className="ch-quiet" data-testid="session-changes-diff-truncated">{cut}</p> : null}
    </>
  );
}
export const CUT = 'It is too long to show whole. The numbers count all of it.';

/** The two sides, or on a phone the one that is wanted. `lines` null: no file is open, or there is none. */
export function Sides({ phone, list, lines, onBack }: { phone: boolean; list: ReactNode; lines: ReactNode | null; onBack(): void }) {
  return (
    <div className="ch-sides">
      {phone && lines !== null ? null : <div className="ch-side" data-testid="session-changes-list-pane">{list}</div>}
      {lines === null ? null : (
        <div className="ch-lines" data-testid="session-changes-diff-pane">
          {phone ? <Button look="quiet" className="ch-back" data-testid="session-changes-back" onClick={onBack}>All files</Button> : null}
          {lines}
        </div>
      )}
    </div>
  );
}

/** While a merge is not finished, git commits nothing in this copy, whatever is chosen. */
export function Conflict({ paths }: { paths: readonly string[] }) {
  return (
    <Notice title="A merge is not finished" testId="session-changes-conflict">
      {paths.length === 1 ? 'This file has' : 'These files have'} changes from two sides: {paths.join(', ')}. Settle that in the terminal. Until then nothing here can be committed.
    </Notice>
  );
}
