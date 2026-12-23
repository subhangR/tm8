/**
 * ONE PULL REQUEST: what stops the merge, its checks one by one, whose work it is, and what tm8 did with each failure.
 * It is the body of the pull request's own page, wherever that opens: a tab of Work, a panel, or a page on a phone.
 *
 * THERE IS ONE MERGE, the confirmation every pull request panel has. The button here opens it (`onMerge`). It names the
 * commit, asks GitHub again and refuses with its own words, so nothing is decided on what this page read a minute ago.
 */
import { useMemo } from 'react';
import { agentState, groupOf, pullRequestState, shortCommit, type PullRequestPage as Page, type PullRequestThread } from '@tm8/contract';
import { absTime, useNow } from '../kit/time';
import { when } from '../observability/words';
import { Commit, Door, Face, Facts, Marks, Stale, State, useFirst, waitingFor } from './parts';
import type { WorkBoardPort } from './port';
import { pullRequestRead, useWork } from './reads';
import { agoOf, checkTook, checkWord, needsOf, nextMove, storyOf } from './words';
import './agents-board.css';

export interface PullRequestPageProps {
  id: string;
  port: WorkBoardPort;
  onOpenEntity?: ((id: string) => void) | undefined;
  /** Opens the merge confirmation of the panel around it. Absent: this surface has none. */
  onMerge?: (() => void) | undefined;
  /** What is around it shows no title: a phone. */
  titled?: boolean;
}

export function PullRequestPage({ id, port, onOpenEntity, onMerge, titled }: PullRequestPageProps) {
  const read = useMemo(() => pullRequestRead(port), [port]);
  const live = useWork(read, id, port.onMoved);
  const pr = live.data?.pullRequest;
  return (
    <div className="ab-pr" data-testid="pull-request-page">
      {waitingFor(live)}
      {titled && pr ? <h2 className="ab-pr__title"><span className="ab-num">#{pr.number}</span> {pr.title ?? 'Without a title'}</h2> : null}
      {live.data ? <><Stale live={live} at={live.data.readAt} /><Read page={live.data} onOpenEntity={onOpenEntity} onMerge={onMerge} /></> : null}
    </div>
  );
}

const Out = ({ href, children }: { href: string; children: string }) => <a className="ab-door" href={href} target="_blank" rel="noreferrer">{children}</a>;

function Read({ page, onOpenEntity, onMerge }: { page: Page } & Pick<PullRequestPageProps, 'onOpenEntity' | 'onMerge'>) {
  const now = useNow();
  const { pullRequest: pr, commit, checks, tasks } = page;
  const state = pullRequestState(pr);
  const move = nextMove(pr, now);
  const open = pr.state === 'open' || pr.state === 'draft';
  // The confirmation has a way for a commit whose checks nobody knows. For everything else that is in the way it has none.
  const mergeable = open && (groupOf(pr) === 'merge' || groupOf(pr) === 'look');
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
          { label: 'Last read', value: pr.lastPolledAt ? <span title={absTime(pr.lastPolledAt)}>{agoOf(pr.lastPolledAt, now)}</span> : 'tm8 has not asked GitHub yet' },
        ]} />
      </header>
      <div className="ab-split">
        <div className="ab-split__main">
          <Checks page={page} />
          <Threads threads={page.threads} />
          <Story page={page} />
        </div>
        <aside className="ab-split__side" aria-label="What it needs, and whose work it is">
          {open ? <section><h3>What the merge needs</h3><Marks label="What the merge needs" items={needsOf(pr)} /></section> : null}
          <section>
            <h3>Its task{tasks.length > 1 ? 's' : ''}</h3>
            {tasks.length === 0 ? <p className="ab-note">No task tracks it. tm8 reads its checks by itself once one does.</p>
              : <ul className="ab-plain">{tasks.map((t) => <li key={t.id}>{named(t, 'A task without a title')} <span className="ab-quiet">{t.status.replace(/_/g, ' ')}</span></li>)}</ul>}
          </section>
          <section>
            <h3>Its agent</h3>
            {pr.session === null ? <p className="ab-note">tm8 knows no agent session it belongs to. A person may have made it.</p> : (
              <div className="ab-table__who">
                <Face teammate={pr.session.teammate} />
                <span>
                  {named(pr.session, 'A session without a name')}
                  <span className="ab-quiet">{pr.session.teammate?.title ? `${pr.session.teammate.title}. ` : ''}{pr.session.running ? `${agentState({ status: 'running', outcome: 'open', endedKind: null }).word}.` : pr.session.endedAt ? `Ended ${agoOf(pr.session.endedAt, now)}.` : 'Its work is done.'}</span>
                </span>
              </div>
            )}
          </section>
          <section>
            <h3>Not recorded</h3>
            <p className="ab-note">Reviews by agents, test runs before the pull request, its files, and where it runs. {checks.length === 0 ? 'tm8 has no check of its newest commit either.' : ''}</p>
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
      <h3>Checks<span className="ab-count">{checks.length}</span></h3>
      {checks.length === 0 ? <p className="ab-note">{pr.headSha ? <>tm8 has none for commit <Commit sha={pr.headSha} />. </> : null}{pr.state === 'open' ? 'Look at it on GitHub before you merge.' : ''}</p> : (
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
  const [first, rest] = [openOnes, threads.filter((t) => t.resolved)];
  return (
    <section aria-label="Review comments">
      <h3>Review comments<span className="ab-count">{openOnes.length}</span></h3>
      {threads.length === 0 ? <p className="ab-note">None is recorded. tm8 can read them only with a GitHub login for this Space.</p> : (
        <ul className="ab-threads">
          {first.map((t, i) => (
            <li key={i}>
              <p className="ab-quiet">{t.author ?? 'Somebody'}{t.path ? <> on <code className="ab-code">{t.path}{t.line === null ? '' : `:${t.line}`}</code></> : null}{t.outdated ? ', and the lines have changed since' : ''}</p>
              <p className="ab-threads__text">{t.text}</p>
              {t.comments > 1 ? <p className="ab-quiet">{t.comments} comments</p> : null}
            </li>
          ))}
        </ul>
      )}
      {rest.length > 0 ? <p className="ab-note">{rest.length} {rest.length === 1 ? 'is' : 'are'} resolved.</p> : null}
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
