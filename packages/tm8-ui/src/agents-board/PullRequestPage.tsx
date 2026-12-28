/**
 * ONE PULL REQUEST: what stops the merge, its checks one by one, whose work it is, and what tm8 did with each failure.
 * It is the body of the pull request's own page, wherever that opens: a tab of Work, a panel, or a page on a phone.
 *
 * THERE IS ONE MERGE, the confirmation every pull request panel has, and the button here opens it. It names the commit, asks
 * GitHub again and refuses with its own words, so nothing is decided on what this page read a minute ago. Where the page does
 * not call it ready although nothing stops the merge, the confirmation says so in the same words (`onDoubt`).
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { groupOf, pullRequestState, shortCommit, type PullRequestCheck, type PullRequestPage as Page, type PullRequestThread } from '@tm8/contract';
import { Button, StateMark } from '../kit';
import { absTime, useNow } from '../kit/time';
import { when } from '../observability/words';
import { Commit, Door, Facts, Marks, Stale, State, useFirst, waitingFor } from './parts';
import type { WorkBoardPort } from './port';
import { pullRequestRead, useWork } from './reads';
import { agoOf, checkTook, checkWord, lastAsked, mergeDoubt, needsOf, nextMove, pullLine, storyOf } from './words';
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
  const { pullRequest: pr, commit, tasks, checks, threads } = page;
  const state = pullRequestState(pr, now);
  const move = nextMove(pr, now);
  const group = groupOf(pr, now);
  const open = pr.state === 'open' || pr.state === 'draft';
  // The confirmation has a way for a commit whose checks nobody knows. For everything else that is in the way it has none.
  const mergeable = open && ['merge', 'look', 'unread'].includes(group);
  /* What is fine is said once, by the state. */
  const inTheWay = open ? needsOf(pr, now).filter(({ tone }) => tone !== 'run' && tone !== 'done') : [];
  const named = (entity: { id: string; title: string | null }, none: string) => (
    onOpenEntity ? <Door open={() => onOpenEntity(entity.id)}>{entity.title ?? none}</Door> : <>{entity.title ?? none}</>);
  return (
    <>
      <header className="ab-pr__head">
        <p className="ab-pr__state"><StateMark tone={pullLine(pr, now).tone}>{state.word}</StateMark></p>
        {/* When it is ready, the sentence has said already that a person merges it. */}
        <p className="ab-pr__why">{state.why}{open && group !== 'merge' ? <> <b data-person={move.person || undefined}>Who acts now: {move.text}</b></> : null}</p>
        {inTheWay.length > 0 ? <Marks label="What is in the way" items={inTheWay} /> : null}
        {mergeable && onMerge ? <Button look="primary" onClick={onMerge}>{`Merge${pr.headSha ? ` ${shortCommit(pr.headSha)}` : ''}…`}</Button> : null}
        <Facts label="The pull request" items={[
          { label: 'Agent', value: pr.session === null ? 'None is known. A person may have made it.'
            : <>{named(pr.session, 'An agent without a name')} <span className="ab-quiet">{[pr.session.teammate?.title, pr.session.endedAt ? `ended ${agoOf(pr.session.endedAt, now)}` : 'at work'].filter(Boolean).join(', ')}</span></> },
          { label: tasks.length > 1 ? 'Tasks' : 'Task', value: tasks.length === 0 ? 'None. tm8 reads its checks by itself once a task has it.'
            : tasks.map((t, i) => <span key={t.id}>{i > 0 ? ', ' : ''}{named(t, 'A task without a title')} <span className="ab-quiet">{TASK_WORD[t.status] ?? t.status.replace(/_/g, ' ')}</span></span>) },
          { label: 'On GitHub', value: <><Out href={pr.url}>{`${pr.repository} #${pr.number}`}</Out> <span className="ab-quiet" title={pr.lastPolledAt ? absTime(pr.lastPolledAt) : undefined}>{pr.lastPolledAt ? 'read ' : ''}{lastAsked(pr, now).text}</span></> },
          pr.headRef ? { label: 'Branch', value: <><code className="ab-code">{pr.headRef}</code>{pr.baseRef ? <> into <code className="ab-code">{pr.baseRef}</code></> : null}</> } : null,
          pr.headSha ? { label: 'Newest commit', value: <><Commit sha={pr.headSha} />{commit ? <> {named({ id: commit.id, title: commit.message.split('\n', 1)[0] || null }, 'Open the commit')}</> : null}</> } : null,
          threads.length === 0 ? { label: 'Review comments', value: 'None is recorded. tm8 can read them only with a GitHub login for this space.' } : null,
        ]} />
      </header>
      <Checks pr={pr} checks={checks} />
      {threads.length > 0 ? <Threads threads={threads} /> : null}
      <Story page={page} />
    </>
  );
}
const TASK_WORD: Readonly<Record<string, string>> = { open: 'to do', pulled: 'taken', working: 'in progress', in_review: 'in review', done: 'done', blocked: 'blocked', cancelled: 'cancelled' };

/** What failed and what still runs stands here by name. Those that passed are a number, and their names one press away. */
function Checks({ pr, checks }: { pr: Page['pullRequest']; checks: Page['checks'] }) {
  const passed = checks.filter(({ result }) => result === 'passed');
  const line = (check: PullRequestCheck) => {
    const { word, tone } = checkWord(check);
    const took = checkTook(check);
    return (
      <li key={check.name}>
        <span>{check.url ? <Out href={check.url}>{check.name}</Out> : check.name}</span>
        <span><State word={word} tone={tone} />{took ? <span className="ab-quiet">{took}</span> : null}</span>
      </li>
    );
  };
  const others = checks.filter(({ result }) => result !== 'passed');
  const { shown, more } = useFirst(others, 30);
  return (
    <section aria-label="Checks">
      <h3>Checks{checks.length > 0 ? <span className="ab-count">{checks.length}</span> : null}</h3>
      {checks.length === 0 ? <p className="ab-note">{pr.headSha ? <>tm8 has none for commit <Commit sha={pr.headSha} />.</> : 'None is recorded.'}{pr.state === 'open' ? ' Look at it on GitHub before you merge.' : ''}</p> : null}
      {shown.length > 0 ? <ul className="ab-checks">{shown.map(line)}</ul> : null}
      {more}
      {passed.length > 0 ? <details className="ab-passed"><summary>{others.length === 0 ? `All ${passed.length} passed` : `${passed.length} passed`}</summary><ul className="ab-checks">{passed.map(line)}</ul></details> : null}
    </section>
  );
}

function Threads({ threads }: { threads: readonly PullRequestThread[] }) {
  const openOnes = threads.filter((t) => !t.resolved);
  const resolved = threads.length - openOnes.length;
  return (
    <section aria-label="Review comments">
      <h3>Review comments<span className="ab-count">{openOnes.length}</span></h3>
      <ul className="ab-threads">
        {openOnes.map((t, i) => (
          <li key={i}>
            <p className="ab-quiet">{t.author ?? 'Somebody'}{t.path ? <> on <code className="ab-code">{t.path}{t.line === null ? '' : `:${t.line}`}</code></> : null}{t.outdated ? ', and the lines have changed since' : ''}</p>
            <p className="ab-threads__text">{t.text}</p>
            {t.comments > 1 ? <p className="ab-quiet">{t.comments} comments</p> : null}
          </li>
        ))}
      </ul>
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
          <li key={line.id}>
            <time dateTime={line.at} title={absTime(line.at)}>{when(line.at)}</time>
            <div><p>{line.title}</p>{line.detail ? <p className="ab-quiet">{line.detail}</p> : null}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
