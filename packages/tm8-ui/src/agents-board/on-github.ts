/**
 * A PULL REQUEST AS GITHUB HAS IT, read when somebody opens it: what was said, and its files a page at a time.
 *
 * Every read of these asks GitHub, which allows only so many. So there is no asking by the minute here, as the rest of the
 * page does: it is read when it is opened, when tm8 hears of a new commit or a new comment, and when the person asks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PULL_REQUEST_FILES_MAX, PULL_REQUEST_FILES_PAGE, type PullRequestConversation, type PullRequestFile, type PullRequestFiles, type PullRequestNotRead } from '@tm8/contract';
import { sharedRead } from '../data/shared-read';
import { failureOf, type ReadFailure } from '../observability/reads';
import type { WorkBoardPort } from './port';

/** For so long an answer is as good as a new one: somebody closes a pull request and opens it again. */
const FRESH_MS = 60_000;
/** The edits of one commit do not change. What the branch they go into does to them can wait. */
const FILES_FRESH_MS = 600_000;
/** Two of the largest pull requests. */
const PAGES_KEPT = (2 * PULL_REQUEST_FILES_MAX) / PULL_REQUEST_FILES_PAGE;
const AT_ONCE = 3;

function readsOf(port: WorkBoardPort) {
  /** The first files are asked for together with the conversation, as nobody opens a pull request for only one of them. */
  const early = new Map<string, Promise<PullRequestFiles>>();
  const filesOf = (id: string, page: number): Promise<PullRequestFiles> => {
    const begun = page === 1 ? early.get(id) : undefined;
    early.delete(id);
    return begun ?? port.files(id, page);
  };
  return {
    conversation: sharedRead((id: string) => {
      const first = port.files(id, 1);
      first.catch(() => undefined);
      early.set(id, first);
      return port.conversation(id);
    }, (id) => id, { freshForMs: FRESH_MS, keep: (answer) => answer.read }),
    files: sharedRead(({ id, page }: { id: string; commit: string; page: number }) => filesOf(id, page), ({ id, commit, page }) => `${id} ${commit} ${page}`,
      { freshForMs: FILES_FRESH_MS, keep: (answer) => answer.read, maxKept: PAGES_KEPT }),
  };
}
const kept = new WeakMap<WorkBoardPort, ReturnType<typeof readsOf>>();
const readsFor = (port: WorkBoardPort) => {
  if (!kept.has(port)) kept.set(port, readsOf(port));
  return kept.get(port)!;
};

export type Conversation = Extract<PullRequestConversation, { read: true }>;
/** GitHub gave nothing, or tm8 did not. */
export type NotRead = PullRequestNotRead | ReadFailure;
export interface OnGitHub {
  /** The last answer that brought something. */
  conversation: Conversation | null;
  /** Why the newest one brought nothing. */
  failure: NotRead | null;
  /** The first of its files, in the order of GitHub, as far as they have come. */
  files: readonly PullRequestFile[];
  filesFailure: NotRead | null;
  /** More of them are on their way. */
  filesComing: boolean;
  readAgain(): void;
}

interface Said { id: string; conversation: Conversation | null; failure: NotRead | null }
interface Changed { of: string; files: readonly PullRequestFile[]; failure: NotRead | null; coming: boolean }

/** `stamp` changes with what tm8 hears of the pull request. Null until that is known. */
export function useOnGitHub(port: WorkBoardPort, id: string, stamp: string | null): OnGitHub {
  const reads = useMemo(() => readsFor(port), [port]);
  const [asked, setAsked] = useState(0);
  const [said, setSaid] = useState<Said | null>(null);
  const [changed, setChanged] = useState<Changed | null>(null);
  const readAgain = useCallback(() => { reads.conversation.forget(id); setAsked((n) => n + 1); }, [reads, id]);

  const heard = useRef(stamp);
  useEffect(() => {
    const before = heard.current;
    heard.current = stamp;
    if (before !== null && stamp !== null && before !== stamp) readAgain();
  }, [stamp, readAgain]);

  useEffect(() => {
    let over = false;
    const none = (failure: NotRead) => { if (!over) setSaid((was) => ({ id, failure, conversation: was?.id === id ? was.conversation : null })); };
    reads.conversation(id).then(
      (answer) => { if (!answer.read) none(answer); else if (!over) setSaid({ id, conversation: answer, failure: null }); },
      (error: unknown) => none(failureOf(error)),
    );
    return () => { over = true; };
  }, [reads, id, asked]);

  const mine = said?.id === id ? said : null;
  const conversation = mine?.conversation ?? (mine ? null : asRead(reads.conversation.peek(id)));
  const commit = conversation ? conversation.headSha ?? '' : null;
  const total = conversation?.files ?? 0;
  const of = `${id} ${commit}`;
  useEffect(() => {
    if (commit === null) return;
    let over = false;
    let failure: NotRead | null = null;
    let next = 1;
    const last = Math.ceil(Math.min(total, PULL_REQUEST_FILES_MAX) / PULL_REQUEST_FILES_PAGE);
    const pages: (readonly PullRequestFile[] | undefined)[] = [];
    // Only what stands without a gap: a file that turns up later in the middle would push the reader away.
    const show = (coming: boolean) => {
      const gap = pages.findIndex((page) => page === undefined);
      if (!over) setChanged({ of, files: (gap === -1 ? pages : pages.slice(0, gap)).flatMap((page) => page ?? []), failure, coming });
    };
    const work = async () => {
      while (!over && failure === null && next <= last) {
        const page = next++;
        pages[page - 1] ??= undefined;
        try {
          const answer = await reads.files({ id, commit, page });
          if (answer.read) pages[page - 1] = answer.files; else failure = answer;
        } catch (error) { failure = failureOf(error); }
        show(failure === null);
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, work)).then(() => show(false));
    return () => { over = true; };
  }, [reads, id, of, commit, total, asked]);

  const got = changed?.of === of ? changed : null;
  return {
    conversation, failure: mine?.failure ?? null, files: got?.files ?? [], filesFailure: got?.failure ?? null,
    filesComing: commit !== null && total > 0 && (got?.coming ?? true), readAgain,
  };
}
const asRead = (answer: PullRequestConversation | null): Conversation | null => (answer?.read ? answer : null);
