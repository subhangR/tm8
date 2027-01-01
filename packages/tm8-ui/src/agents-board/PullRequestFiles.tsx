/**
 * THE FILES OF A PULL REQUEST: a list of them, and below it the edits of each, with every review comment at its line.
 *
 * A PULL REQUEST MAY HAVE THOUSANDS. All their heads are on the page, so its length is right from the start, and the lines of
 * a file are drawn when somebody comes near it. Until then an empty box as high as they will be stands there. What is long
 * starts folded, because it is mostly made by a machine, or a file that went away. So does what has no lines, such as a picture.
 */
import { createPortal } from 'react-dom';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { PULL_REQUEST_FILES_MAX, PULL_REQUEST_TALK_MAX, type PullRequestFile, type PullRequestLineThread } from '@tm8/contract';
import { DiffFileBody } from '../kit/DiffView';
import { fileRowCount, parseUnifiedDiff, type DiffLine } from '../kit/diff-parse';
import { VectorIcon } from '../kit/VectorIcon';
import { useBeside } from './beside';
import { LineThread, NotReadNote, isOpenThread } from './PullRequestTalk';
import type { Conversation, OnGitHub } from './on-github';
import { Mark } from './parts';

/** More lines than this and a file starts folded. */
export const LONG_FILE = 400;
/** So many lines of one file are drawn before a button stands for the rest. */
const LINES_AT_FIRST = 1500;
/** So many files stand in the list before a button stands for the rest, and from then on there is a field to find one. */
export const FILES_AT_FIRST = 12;
const AFTER_JUMP_MS = [60, 200];
const NOTHING: readonly PullRequestLineThread[] = [];

export const plainCount = (n: number): string => n.toLocaleString('en-US');
/** The lines that came and went. Nothing for a picture, which has none. */
export const Edits = ({ additions, deletions }: { additions: number; deletions: number }) => (additions + deletions === 0 ? null : (
  <span className="ab-edits">
    {additions > 0 ? <span data-tone="add">+{plainCount(additions)}</span> : null}{additions > 0 && deletions > 0 ? ' ' : null}
    {deletions > 0 ? <span data-tone="del">−{plainCount(deletions)}</span> : null}
  </span>
));

const SPEECH = ['M2.8 3.5h10.4v7H7.4L4.6 13v-2.5H2.8z'];
/** How many review comments a file has. In colour while one of them waits for somebody. */
function ThreadCount({ threads }: { threads: readonly PullRequestLineThread[] }) {
  if (threads.length === 0) return null;
  const open = threads.filter(isOpenThread).length;
  const says = `${threads.length} review ${threads.length === 1 ? 'comment' : 'comments'}, ${open} open`;
  return <span className="ab-talks" data-open={open > 0 || undefined} title={says}><VectorIcon paths={SPEECH} size={13} /><span aria-hidden="true">{open > 0 ? open : threads.length}</span><span className="ab-sr">{says}</span></span>;
}

function PathName({ path }: { path: string }) {
  const at = path.lastIndexOf('/') + 1;
  return <span className="ab-path" title={path}><span className="ab-path__dir">{path.slice(0, at)}</span><span className="ab-path__name">{path.slice(at)}</span></span>;
}

const WHAT: Readonly<Record<PullRequestFile['status'], string | null>> = { added: 'New', deleted: 'Deleted', renamed: 'Renamed', modified: null };
const NO_EDITS: Readonly<Record<NonNullable<PullRequestFile['noEdits']>, string>> = {
  none: 'Only its name changed.', binary: 'It has no lines to show: it is a picture or another file that is no text, or it is empty.', long: 'Its edits are too long to show here.',
};

export function Files({ github, talk }: { github: OnGitHub; talk: Conversation }) {
  const { files } = github;
  const [find, setFind] = useState('');
  const [all, setAll] = useState(false);
  /** What a person folded or opened by hand. */
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const beside = useBeside();
  const box = useRef<HTMLElement>(null);
  const whenNear = useWhenNear(box);
  useEffect(() => {
    // Some panels leave room above what they scroll, and the name that stays in sight would stay below that room.
    const scroller = scrollerOf(box.current!);
    if (scroller) box.current!.style.setProperty('--ab-top', `calc(-1 * ${getComputedStyle(scroller).paddingTop || '0px'})`);
  }, []);

  const threads = useMemo(() => {
    const by = new Map<string, PullRequestLineThread[]>();
    for (const thread of talk.threads?.items ?? []) by.set(thread.path, [...(by.get(thread.path) ?? []), thread]);
    return by;
  }, [talk.threads]);
  const of = (path: string) => threads.get(path) ?? NOTHING;
  const gone = useMemo(() => {
    if (github.filesComing || github.filesFailure) return [];
    const here = new Set(files.map((file) => file.path));
    return [...threads].filter(([path]) => !here.has(path)).flatMap(([, some]) => some);
  }, [threads, files, github.filesComing, github.filesFailure]);

  const isOpen = (file: PullRequestFile) => folds.get(file.path) ?? (file.noEdits === null && file.additions + file.deletions <= LONG_FILE);
  const fold = useCallback((path: string, open: boolean) => setFolds((was) => new Map(was).set(path, open)), []);
  const anyOpen = files.some(isOpen);
  const goTo = (file: PullRequestFile) => {
    fold(file.path, true);
    const section = [...(box.current?.querySelectorAll<HTMLElement>('.ab-file') ?? [])].find((el) => el.dataset.path === file.path);
    if (!section) return;
    // What is drawn above it on the way may turn out higher than its empty box was, on a phone above all.
    const show = () => section.scrollIntoView({ block: 'start' });
    show();
    AFTER_JUMP_MS.forEach((ms) => setTimeout(show, ms));
    section.querySelector<HTMLElement>('.ab-file__fold')?.focus({ preventScroll: true });
  };

  const wanted = find.trim().toLowerCase();
  const found = wanted === '' ? files : files.filter((file) => file.path.toLowerCase().includes(wanted));
  const listed = all || beside ? found : found.slice(0, FILES_AT_FIRST);
  const cut = !github.filesComing && files.length < talk.files;

  return (
    <section aria-label="Files" ref={box}>
      <h3>Files{talk.files > 0 ? <span className="ab-count">{plainCount(talk.files)}</span> : null}</h3>
      {talk.files === 0 ? <p className="ab-note">It changes no file.</p> : null}
      {beside ? createPortal(
        <ul className="ab-beside__files" aria-label="The changed files">
          {files.map((file) => (
            <li key={file.path}>
              <button type="button" data-path={file.path} title={file.path} onClick={() => goTo(file)}><span className="ab-beside__name">{file.path.slice(file.path.lastIndexOf('/') + 1)}</span><ThreadCount threads={of(file.path)} /><Edits {...file} /></button>
            </li>
          ))}
        </ul>, beside) : null}
      {!beside && files.length > FILES_AT_FIRST ? (
        <label className="ab-find"><Mark art="search" size={14} /><input type="search" value={find} placeholder="Find a file" aria-label="Find a file" onChange={(event) => setFind(event.target.value)} /></label>
      ) : null}
      {beside ? null : <ul className="ab-files" aria-label="The changed files">
        {listed.map((file) => (
          <li key={file.path}>
            <button type="button" onClick={() => goTo(file)}>
              <PathName path={file.path} />
              {WHAT[file.status] ? <span className="ab-files__what">{WHAT[file.status]}</span> : null}
              <ThreadCount threads={of(file.path)} />
              <Edits {...file} />
            </button>
          </li>
        ))}
      </ul>}
      {wanted !== '' && found.length === 0 ? <p className="ab-note">No file has “{find.trim()}” in its name.</p> : null}
      <div className="ab-files__foot">
        {!beside && found.length > FILES_AT_FIRST ? <button type="button" className="ab-btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the first ${FILES_AT_FIRST}` : `Show all ${plainCount(found.length)}`}</button> : null}
        {files.length > 1 ? <button type="button" className="ab-btn" onClick={() => setFolds(new Map(files.map((file) => [file.path, !anyOpen])))}>{anyOpen ? 'Fold all edits' : 'Open all edits'}</button> : null}
        {github.filesComing ? <span className="ab-quiet" role="status">Reading the files, {plainCount(files.length)} of {plainCount(talk.files)}…</span> : null}
      </div>
      {github.filesFailure ? <NotReadNote failure={github.filesFailure} readAgain={github.readAgain}>{`Only ${plainCount(files.length)} of ${plainCount(talk.files)} files came. `}</NotReadNote>
        : cut ? <p className="ab-note" data-testid="pr-files-cut">These are the first {plainCount(files.length)} of {plainCount(talk.files)} files. GitHub gives no more than {plainCount(PULL_REQUEST_FILES_MAX)}. The rest is <a className="ab-door" href={`${talk.url}/files`} target="_blank" rel="noreferrer">on GitHub</a>.</p> : null}
      {talk.threads === null ? <p className="ab-note">GitHub did not give its review comments.</p>
        : talk.threads.more ? <p className="ab-note">Only the threads among its first {PULL_REQUEST_TALK_MAX} review comments stand here. The rest is <a className="ab-door" href={talk.url} target="_blank" rel="noreferrer">on GitHub</a>.</p> : null}
      {files.map((file) => <OneFile key={file.path} file={file} threads={of(file.path)} open={isOpen(file)} onFold={fold} whenNear={whenNear} url={`${talk.url}/files`} />)}
      {gone.length > 0 ? (
        <div className="ab-gone">
          <p className="ab-quiet">Review comments on files that it does not change any more</p>
          {gone.map((thread, i) => <LineThread key={i} thread={thread} where={`${thread.path}${thread.firstLine === null ? '' : `, line ${thread.firstLine} when it was written`}`} />)}
        </div>
      ) : null}
    </section>
  );
}

/** What scrolls the page around it: a panel, or the page of a phone. Null: the window. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}
type WhenNear = (el: HTMLElement, then: () => void) => () => void;
/** One watch for all files. It has to name the scroller: only then does it look further than what is in sight. */
function useWhenNear(box: RefObject<HTMLElement | null>): WhenNear {
  const watch = useRef<IntersectionObserver | null>(null);
  const waiting = useRef(new Map<Element, () => void>());
  useEffect(() => () => watch.current?.disconnect(), []);
  return useCallback((el, then) => {
    watch.current ??= new IntersectionObserver((all) => {
      for (const one of all) if (one.isIntersecting) waiting.current.get(one.target)?.();
    }, { root: box.current && scrollerOf(box.current), rootMargin: '1200px 0px' });
    const { current: observer } = watch;
    waiting.current.set(el, then);
    observer.observe(el);
    return () => { waiting.current.delete(el); observer.unobserve(el); };
  }, [box]);
}

const OneFile = memo(function OneFile({ file, threads, open, onFold, whenNear, url }: {
  whenNear: WhenNear; file: PullRequestFile; threads: readonly PullRequestLineThread[]; open: boolean; onFold(path: string, open: boolean): void; url: string;
}) {
  const ref = useRef<HTMLElement>(null);
  // Once it was near it stays drawn.
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => (near ? undefined : whenNear(ref.current!, () => setNear(true))), [near, whenNear]);
  const lines = useMemo(() => (file.patch === null ? 0 : Math.min(file.patch.split('\n').length, LINES_AT_FIRST)), [file.patch]);
  return (
    <article className="ab-file" data-path={file.path} aria-label={file.path} ref={ref}>
      <header className="ab-file__head">
        <button type="button" className="ab-file__fold" aria-expanded={open} onClick={() => onFold(file.path, !open)}>
          <Mark art="chevron" size={12} />
          <PathName path={file.path} />
        </button>
        {WHAT[file.status] ? <span className="ab-files__what">{WHAT[file.status]}</span> : null}
        <ThreadCount threads={threads} />
        <Edits {...file} />
      </header>
      {!open ? null : near ? <Body file={file} threads={threads} url={url} /> : <div className="ab-file__wait" style={{ '--ab-lines': lines } as CSSProperties} />}
    </article>
  );
});

/** A line has a number on each side it stands on, and a comment names one side. */
const placeOf = (side: 'old' | 'new', line: number): string => `${side} ${line}`;
const placesOf = (line: DiffLine): string[] => [
  ...(line.oldLine === null ? [] : [placeOf('old', line.oldLine)]), ...(line.newLine === null ? [] : [placeOf('new', line.newLine)]),
];

function Body({ file, threads, url }: { file: PullRequestFile; threads: readonly PullRequestLineThread[]; url: string }) {
  const edits = useMemo(() => (file.patch === null ? null : parseUnifiedDiff(file.patch).files[0] ?? null), [file.patch]);
  const { at, apart, last } = useMemo(() => {
    const rows = new Map<string, number>();
    let row = 0;
    for (const hunk of edits?.hunks ?? []) {
      row += 1;
      for (const line of hunk.lines) { row += 1; for (const place of placesOf(line)) rows.set(place, row); }
    }
    const placed = new Map<string, PullRequestLineThread[]>();
    const rest: PullRequestLineThread[] = [];
    let end = 0;
    for (const thread of threads) {
      const place = thread.line === null ? null : placeOf(thread.side, thread.line);
      const here = place === null ? undefined : rows.get(place);
      if (place === null || here === undefined) { rest.push(thread); continue; }
      placed.set(place, [...(placed.get(place) ?? []), thread]);
      if (isOpenThread(thread)) end = Math.max(end, here);
    }
    return { at: placed, apart: rest, last: end };
  }, [edits, threads]);
  const under = useCallback((line: DiffLine): ReactNode => {
    const here = placesOf(line).flatMap((place) => at.get(place) ?? []);
    return here.length === 0 ? null : <div className="ab-note-at">{here.map((thread, i) => <LineThread key={i} thread={thread} />)}</div>;
  }, [at]);
  return (
    <div className="ab-file__body">
      {file.oldPath ? <p className="ab-file__say">It was {file.oldPath}.</p> : null}
      {apart.length > 0 ? <div className="ab-note-at">{apart.map((thread, i) => <LineThread key={i} thread={thread} where={whereOf(thread)} />)}</div> : null}
      {file.noEdits ? <p className="ab-file__say">{NO_EDITS[file.noEdits]}{file.noEdits === 'long' ? <> See them <a className="ab-door" href={url} target="_blank" rel="noreferrer">on GitHub</a>.</> : null}</p> : null}
      {edits && fileRowCount(edits) > 0 ? <div className="kit-diff__body"><div className="ab-lines-of"><DiffFileBody file={edits} maxLines={Math.max(LINES_AT_FIRST, last + 20)} under={under} /></div></div> : null}
    </div>
  );
}

/** Why a comment is not at its line. */
function whereOf(thread: PullRequestLineThread): string {
  if (thread.line === null && thread.firstLine === null) return 'About the whole file';
  return thread.line === null ? `At line ${thread.firstLine} when it was written` : `At line ${thread.line}, which is not among the edits here`;
}
