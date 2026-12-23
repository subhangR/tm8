/**
 * ONE PULL REQUEST: what stops the merge, its checks one by one, whose work it is, and what tm8 did with each failure.
 * It is the body of the pull request's own page, wherever that opens: a tab of Work, a panel, or a page on a phone.
 *
 * THERE IS ONE MERGE, the confirmation every pull request panel has, and the button here opens it. It names the commit, asks
 * GitHub again and refuses with its own words, so nothing is decided on what this page read a minute ago. Where the page does
 * not call it ready although nothing stops the merge, the confirmation says so in the same words (`onDoubt`).
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { groupOf, pullRequestState, shortCommit, type PullRequestPage as Page, type PullRequestThread } from '@tm8/contract';
import { absTime, useNow } from '../kit/time';
import { when } from '../observability/words';
import { Commit, Door, Face, Facts, Marks, Stale, State, useFirst, waitingFor } from './parts';
import type { WorkBoardPort } from './port';
import { pullRequestRead, useWork } from './reads';
import { agoOf, checkTook, checkWord, lastAsked, mergeDoubt, needsOf, nextMove, storyOf } from './words';
import './agents-board.css';

/** The merge confirmation of the panel around the page. */
export interface MergeDoor {
  open(): void;
  /** What the page knows against a merge that nothing stops (`mergeDoubt`), or null. */
  onDoubt(why: string | null): void;
}

export interface PullRequestPageProps {
  id: string;
  port: WorkBoardPort;
  onOpenEntity?: ((id: string) => void) | undefined;
  /** Absent: this surface has no confirmation, and the page no button. */
  merge?: MergeDoor | undefined;
  /** The state of the row around it. That hears of a merge at once, and this page asks only every fifteen seconds. */
  rowState?: Page['pullRequest']['state'] | undefined;
  /** What is stored on the pull request itself. It stands here when this page cannot be read, or the server is older and has none. */
  stored: ReactNode;
  /** What is around it shows no title: a phone. */
  titled?: boolean;
}

export function PullRequestPage({ id, port, onOpenEntity, merge, rowState, stored, titled }: PullRequestPageProps) {
  const now = useNow();
  const read = useMemo(() => pullRequestRead(port), [port]);
  const live = useWork(read, id, port.onMoved);
  const over = rowState === 'merged' || rowState === 'closed' ? rowState : null;
  const page = useMemo(() => (live.data && over ? { ...live.data, pullRequest: { ...live.data.pullRequest, state: over } } : live.data), [live.data, over]);
  const doubt = page && mergeDoubt(page.pullRequest, now);
  const onDoubt = merge?.onDoubt;
  useEffect(() => { onDoubt?.(doubt); }, [onDoubt, doubt]);
  const missing = page === null ? live.failure : null;
  return (
    <div className="ab-pr" data-testid="pull-request-page">
      {/* A server that is older than this page did not fail: what it stores is all there is to show. */}
      {missing?.kind === 'unserved' ? null : waitingFor(live)}
      {missing ? stored : null}
      {titled && page ? <h2 className="ab-pr__title"><span className="ab-num">#{page.pullRequest.number}</span> {page.pullRequest.title ?? 'Without a title'}</h2> : null}
      {page ? <><Stale live={live} at={page.readAt} /><Read page={page} now={now} onOpenEntity={onOpenEntity} onMerge={merge?.open} /></> : null}
    </div>
  );
}

const Out = ({ href, children }: { href: string; children: string }) => <a className="ab-door" href={href} target="_blank" rel="noreferrer">{children}</a>;

function Read({ page, now, onOpenEntity, onMerge }: { page: Page; now: number; onMerge: (() => void) | undefined } & Pick<PullRequestPageProps, 'onOpenEntity'>) {
  const { pullRequest: pr, commit, tasks } = page;
  const state = pullRequestState(pr, now);
  const move = nextMove(pr, now);
  const open = pr.state === 'open' || pr.state === 'draft';
  // The confirmation has a way for a commit whose checks nobody knows. For everything else that is in the way it has none.
  const mergeable = open && ['merge', 'look', 'unread'].includes(groupOf(pr, now));
  const named = (entity: { id: string; title: string | null }, none: string) => (
    onOpenEntity ? <Door open={() => onOpenEntity(entity.id)}>{entity.title ?? none}</Door> : <>{entity.title ?? none}</>);
  return (
    <>
      <header className="ab-pr__head">
        <p className="ab-pr__state"><State word={state.word} tone={state.tone} strong /></p>
        <p className="ab-pr__why">{state.why}{open ? <> <b data-person={move.person || undefined}>Who acts now: {move.text}</b></> : null}</p>
        {mergeable && onMerge ? <button type="button" className="pn-btn pn-btn--primary" onClick={onMerge}>{`Merge${pr.headSha ? ` ${shortCommit(pr.headSha)}` : ''}…`}</button> : null}
        <Facts label="The pull request" items={[
          { label: 'On GitHub', value: <Out href={pr.url}>{`${pr.repository} #${pr.number}`}</Out> },
          { label: 'Branch', value: pr.headRef ? <><code className="ab-code">{pr.headRef}</code>{pr.baseRef ? <> into <code className="ab-code">{pr.baseRef}</code></> : null}</> : 'Not recorded' },
          { label: 'Newest commit', value: pr.headSha ? <><Commit sha={pr.headSha} />{commit ? <> {named({ id: commit.id, title: commit.message.split('\n', 1)[0] || null }, 'Open the commit')}</> : null}</> : 'Not recorded' },
          { label: 'tm8 last asked GitHub', value: <span title={pr.lastPolledAt ? absTime(pr.lastPolledAt) : undefined}>{lastAsked(pr, now).text}</span> },
        ]} />
      </header>
      <div className="ab-split">
        <div className="ab-split__main">
          <Checks page={page} />
          <Threads threads={page.threads} />
          <Story page={page} />
        </div>
        <aside className="ab-split__side" aria-label="What it needs, and whose work it is">
          {open ? <section><h3>What the merge needs</h3><Marks label="What the merge needs" items={needsOf(pr, now)} /></section> : null}
          <section>
            <h3>Its task{tasks.length > 1 ? 's' : ''}</h3>
            {tasks.length === 0 ? <p className="ab-note">No task tracks it. tm8 reads its checks by itself once one does.</p>
              : <ul className="ab-plain">{tasks.map((t) => <li key={t.id}>{named(t, 'A task without a title')} <span className="ab-quiet">{t.status.replace(/_/g, ' ')}</span></li>)}</ul>}
          </section>
          <section>
            <h3>Its agent</h3>
            {pr.session === null ? <p className="ab-note">tm8 knows no agent session it belongs to. A person may have made it.</p> : (
              <div className="ab-who">
                <Face teammate={pr.session.teammate} />
                <span>
                  {named(pr.session, 'A session without a name')}
                  <span className="ab-quiet">{pr.session.teammate?.title ? `${pr.session.teammate.title}. ` : ''}{pr.session.endedAt ? `Ended ${agoOf(pr.session.endedAt, now)}.` : 'Running.'}</span>
                </span>
              </div>
            )}
          </section>
          <section>
            <h3>Not recorded</h3>
            <p className="ab-note">Reviews by agents, test runs before the pull request, its files, and where it runs.</p>
          </section>
        </aside>
      </div>
    </>
  );
}

function Checks({ page: { pullRequest: pr, checks } }: { page: Page }) {
  const { shown, more } = useFirst(checks, 30);
  return (
    <section aria-label="Checks">
      <h3>Checks{checks.length > 0 ? <span className="ab-count">{checks.length}</span> : null}</h3>
      {checks.length === 0 ? <p className="ab-note">{pr.headSha ? <>tm8 has none for commit <Commit sha={pr.headSha} />.</> : 'None is recorded.'}{pr.state === 'open' ? ' Look at it on GitHub before you merge.' : ''}</p> : (
        <ul className="ab-checks">
          {shown.map((check) => {
            const { word, tone } = checkWord(check);
            const took = checkTook(check);
            return (
              <li key={check.name}>
                <span className="ab-checks__name">{check.url ? <Out href={check.url}>{check.name}</Out> : check.name}</span>
                <State word={word} tone={tone}>{took}</State>
              </li>
            );
          })}
        </ul>
      )}
      {more}
    </section>
  );
}

function Threads({ threads }: { threads: readonly PullRequestThread[] }) {
  const openOnes = threads.filter((t) => !t.resolved);
  const resolved = threads.length - openOnes.length;
  return (
    <section aria-label="Review comments">
      <h3>Review comments{threads.length > 0 ? <span className="ab-count">{openOnes.length}</span> : null}</h3>
      {threads.length === 0 ? <p className="ab-note">None is recorded. tm8 can read them only with a GitHub login for this Space.</p> : (
        <ul className="ab-threads">
          {openOnes.map((t, i) => (
            <li key={i}>
              <p className="ab-quiet">{t.author ?? 'Somebody'}{t.path ? <> on <code className="ab-code">{t.path}{t.line === null ? '' : `:${t.line}`}</code></> : null}{t.outdated ? ', and the lines have changed since' : ''}</p>
              <p className="ab-threads__text">{t.text}</p>
              {t.comments > 1 ? <p className="ab-quiet">{t.comments} comments</p> : null}
            </li>
          ))}
        </ul>
      )}
      {resolved > 0 ? <p className="ab-note">{resolved} {resolved === 1 ? 'is' : 'are'} resolved.</p> : null}
    </section>
  );
}

function Story({ page }: { page: Page }) {
  return (
    <section aria-label="What happened">
      <h3>What happened</h3>
      <ol className="ab-story">
        {storyOf(page).map((line) => (
          <li key={line.id} data-tone={line.tone}>
            <time dateTime={line.at} title={absTime(line.at)}>{when(line.at)}</time>
            <div><p>{line.title}</p>{line.detail ? <p className="ab-quiet">{line.detail}</p> : null}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
