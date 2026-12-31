/** WHAT WAS SAID ABOUT A PULL REQUEST: its description, its comments with the reviews among them, and one review comment with its answers. Also why GitHub gave nothing. */
import { useState, type ReactNode } from 'react';
import { PULL_REQUEST_TALK_MAX, type PullRequestLineThread, type PullRequestRemark, type PullRequestReview, type WorkTone } from '@tm8/contract';
import { absTime, useNow } from '../kit/time';
import { Markdown } from '../kit/Markdown';
import { readAt } from '../observability/words';
import { gitHubText } from './github-text';
import type { Conversation, NotRead } from './on-github';
import { Mark, State } from './parts';
import { agoOf } from './words';

const CONNECT = 'connect your GitHub login under Settings, Agent logins';
/** In one or two sentences, for a person who can do something about it. */
export function whyNotOnGitHub(failure: NotRead): string {
  if ('kind' in failure) {
    if (failure.kind === 'unserved') return 'This tm8 server is older than this page and cannot read its edits and comments. They are on GitHub, and below is what tm8 has.';
    return failure.kind === 'refused' ? 'Only a person can see its edits and comments here.' : 'Its edits and comments could not be read. The connection or the server failed.';
  }
  switch (failure.why) {
    case 'hidden': return failure.ownLogin
      ? 'GitHub does not show its edits and comments to your login. It is gone, or you have no access to its repository.'
      : `GitHub does not show its edits and comments to everybody. To see those of a private repository, ${CONNECT}.`;
    case 'refused': return failure.ownLogin ? 'GitHub does not take your login any more. Connect it again under Settings, Agent logins.' : `GitHub wants a login for this: ${CONNECT}.`;
    case 'limit': {
      const at = failure.again ? ` It answers again at ${readAt(failure.again)}.` : '';
      return `GitHub was asked too often and gives nothing for now.${at}${failure.ownLogin ? '' : ` To be allowed more, ${CONNECT}.`}`;
    }
    case 'silent': return 'GitHub gave no answer.';
  }
}
export function NotReadNote({ failure, readAgain, children }: { failure: NotRead; readAgain(): void; children?: ReactNode }) {
  const again = 'kind' in failure ? failure.kind === 'failed' : true;
  return (
    <p className="ab-stale" role="status" data-testid="pr-not-read">
      <span>{children}{whyNotOnGitHub(failure)}</span>
      {again ? <button type="button" className="ab-btn" onClick={readAgain}>Try again</button> : null}
    </p>
  );
}

/** Text from GitHub. When it is long, its beginning, and the rest on a press. */
export function Written({ text, lines = 16 }: { text: string; lines?: number }) {
  const shown = gitHubText(text);
  const long = shown.length > lines * 90 || shown.split('\n').length > lines;
  const [open, setOpen] = useState(false);
  if (shown === '') return null;
  return (
    <div className="ab-written">
      <div data-cut={long && !open ? '' : undefined} style={long && !open ? { maxHeight: `${lines * 1.5}em` } : undefined}><Markdown source={shown} /></div>
      {long ? <button type="button" className="ab-door" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all of it'}</button> : null}
    </div>
  );
}

/** Who, and when. The time leads to it on GitHub. */
function By({ remark, children }: { remark: PullRequestRemark; children?: ReactNode }) {
  // Asked here and not by the page, so that a new minute draws this line again and not every line of every file.
  const now = useNow();
  const when = remark.at ? <time dateTime={remark.at} title={absTime(remark.at)}>{agoOf(remark.at, now)}</time> : 'On GitHub';
  return (
    <p className="ab-by">
      <b>{remark.author ?? 'Somebody'}</b>
      {children}
      {remark.url ? <a className="ab-by__at" href={remark.url} target="_blank" rel="noreferrer" aria-label={`On GitHub, ${remark.author ?? 'somebody'}${remark.at ? `, ${agoOf(remark.at, now)}` : ''}`}>{when}</a> : <span className="ab-by__at">{when}</span>}
    </p>
  );
}

const VERDICT: Readonly<Record<PullRequestReview['verdict'], { word: string; tone: WorkTone }>> = {
  approved: { word: 'Approved', tone: 'run' }, changes: { word: 'Asked for changes', tone: 'block' }, comment: { word: 'Reviewed', tone: 'idle' }, dismissed: { word: 'Review dismissed', tone: 'idle' },
};

/** The conversation and the reviews as one, oldest first: a review is often the answer to a comment. */
export function Comments({ talk }: { talk: Conversation }) {
  const { comments, reviews } = talk;
  const all: (PullRequestRemark & Partial<PullRequestReview>)[] = [...(comments?.items ?? []), ...(reviews?.items ?? [])].sort((a, b) => Date.parse(a.at ?? '') - Date.parse(b.at ?? ''));
  const missing = comments === null && reviews === null ? 'its comments and reviews' : comments === null ? 'its comments' : reviews === null ? 'its reviews' : null;
  return (
    <section aria-label="Comments">
      <h3>Comments{all.length > 0 ? <span className="ab-count">{all.length}</span> : null}</h3>
      {missing ? <p className="ab-note">GitHub did not give {missing}.</p> : all.length === 0 ? <p className="ab-note">Nobody has written one, and nobody has reviewed it.</p> : null}
      <ul className="ab-talk">
        {all.map((remark, i) => (
          <li key={remark.url ?? i}>
            <By remark={remark}>{remark.verdict ? <State {...VERDICT[remark.verdict]} /> : null}</By>
            <Written text={remark.text} />
          </li>
        ))}
      </ul>
      {comments?.more || reviews?.more ? <p className="ab-note">These are the first {PULL_REQUEST_TALK_MAX} of its {comments?.more ? 'comments' : 'reviews'}. The rest is <a className="ab-door" href={talk.url} target="_blank" rel="noreferrer">on GitHub</a>.</p> : null}
    </section>
  );
}

export const isOpenThread = (thread: PullRequestLineThread): boolean => thread.resolved !== true && !thread.outdated;

/** Its beginning without the signs of Markdown. */
const inOneLine = (text: string): string => gitHubText(text).replace(/[*`]|^[#>\s]+/gm, '').replace(/\s+/g, ' ').trim();

/** One review comment and its answers. Settled ones are one line until somebody wants them. `where`: it does not stand at its line. */
export function LineThread({ thread, where }: { thread: PullRequestLineThread; where?: string | undefined }) {
  const settled = !isOpenThread(thread);
  const [open, setOpen] = useState(!settled);
  const [first] = thread.comments;
  const what = thread.resolved ? 'Resolved' : 'The lines have changed since';
  const answers = thread.comments.length - 1;
  return (
    <div className="ab-thread" data-settled={settled || undefined} data-testid="pr-thread">
      {settled ? (
        <button type="button" className="ab-thread__head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Mark art="chevron" size={12} />
          <span className="ab-thread__what">{what}</span>
          <span className="ab-thread__peek">{first!.author ?? 'Somebody'}: {inOneLine(first!.text)}</span>
          {answers > 0 ? <span className="ab-thread__more">{answers} {answers === 1 ? 'answer' : 'answers'}</span> : null}
        </button>
      ) : null}
      {open ? (
        <>
          {where ? <p className="ab-quiet">{where}</p> : null}
          {where && thread.under ? <pre className="ab-thread__under">{thread.under}</pre> : null}
          <ul className="ab-talk">
            {thread.comments.map((remark, i) => <li key={remark.url ?? i}><By remark={remark} /><Written text={remark.text} lines={14} /></li>)}
          </ul>
        </>
      ) : null}
    </div>
  );
}
