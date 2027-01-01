/**
 * ONE PULL REQUEST, so that a person can review it without leaving: how it stands in one line, its description, its files
 * with their edits and the review comments in them, the conversation, what tm8 knows of it, and its checks.
 * It is the body of the pull request's own page, wherever that opens: the dialog or a tab of Symphony, a tab of Work, a
 * panel, or a page on a phone.
 *
 * TWO READS STAND BEHIND IT. What tm8 stored (`tracking.pr.get`) decides everything about the merge, as it does in the
 * confirmation. What GitHub has now (`on-github.ts`) is for the eyes. Without the second the page still shows the first.
 *
 * THERE IS ONE MERGE, the confirmation every pull request panel has, and the button here opens it. It names the commit, asks
 * GitHub again and refuses with its own words, so nothing is decided on what this page read a minute ago. Where the page does
 * not call it ready although nothing stops the merge, the confirmation says so in the same words (`onDoubt`).
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { groupOf, pullRequestState, shortCommit, whyNotRead, type PullRequestCheck, type PullRequestPage as Page, type PullRequestThread, type WorkTone } from '@tm8/contract';
import { absTime, useNow } from '../kit/time';
import { readAt, when } from '../observability/words';
import { useBeside } from './beside';
import { gitHubText } from './github-text';
import { useOnGitHub, type Conversation, type OnGitHub } from './on-github';
import { Commit, Door, Face, Facts, Marks, Stale, State, useFirst, waitingFor } from './parts';
import type { WorkBoardPort } from './port';
import { Edits, Files } from './PullRequestFiles';
import { Comments, NotReadNote, Written } from './PullRequestTalk';
import { pullRequestRead, useWork } from './reads';
import { agoOf, checkTook, checkWord, checksSaid, lastAsked, mergeDoubt, needsOf, nextMove, storyOf } from './words';
import './agents-board.css';
import './pull-request.css';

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

/** What tm8 hears of it. When this changes, GitHub has something new to say. */
const stampOf = ({ pullRequest: pr }: Page): string => [pr.headSha, pr.state, pr.openThreads].join(' ');

export function PullRequestPage({ id, port, onOpenEntity, merge, rowState, stored, titled }: PullRequestPageProps) {
  const now = useNow();
  const read = useMemo(() => pullRequestRead(port), [port]);
  const live = useWork(read, id, port.onMoved);
  const github = useOnGitHub(port, id, live.data && stampOf(live.data));
  const seen = github.conversation?.state;
  const over = rowState === 'merged' || rowState === 'closed' ? rowState : seen === 'merged' || seen === 'closed' ? seen : null;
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
      {titled && page ? <h2 className="ab-pr__title">{page.pullRequest.title ?? github.conversation?.title ?? 'Without a title'}</h2> : null}
      {page ? <><Stale live={live} at={page.readAt} /><Read page={page} github={github} now={now} onOpenEntity={onOpenEntity} onMerge={merge?.open} /></> : null}
    </div>
  );
}

const Out = ({ href, children }: { href: string; children: string }) => <a className="ab-door" href={href} target="_blank" rel="noreferrer">{children}</a>;

/**
 * The checks tm8 stored are the ones its merge goes by, so they stand here. Where it has none, or has them of an older
 * commit, these are the ones GitHub gave just now.
 */
function checksOf({ pullRequest: pr, checks }: Page, talk: Conversation | null): { checks: readonly PullRequestCheck[]; sha: string | null; more: boolean } {
  const other = talk?.headSha?.toLowerCase() !== pr.headSha?.toLowerCase();
  return talk?.checks && (checks.length === 0 || other) ? { checks: talk.checks.items, sha: talk.headSha, more: talk.checks.more } : { checks, sha: pr.headSha, more: false };
}
const IN_ONE_WORD: Readonly<Record<Conversation['state'], { word: string; tone: WorkTone }>> = {
  open: { word: 'Open', tone: 'run' }, draft: { word: 'Draft', tone: 'idle' }, merged: { word: 'Merged', tone: 'merged' }, closed: { word: 'Closed', tone: 'idle' },
};

function Read({ page, github, now, onOpenEntity, onMerge }: { page: Page; github: OnGitHub; now: number; onMerge: (() => void) | undefined } & Pick<PullRequestPageProps, 'onOpenEntity'>) {
  const { pullRequest: pr, commit, tasks } = page;
  const talk = github.conversation;
  const box = useRef<HTMLDivElement>(null);
  const state = pullRequestState(pr, now);
  const move = nextMove(pr, now);
  const open = pr.state === 'open' || pr.state === 'draft';
  // The confirmation has a way for a commit whose checks nobody knows. For everything else that is in the way it has none.
  const mergeable = open && ['merge', 'look', 'unread'].includes(groupOf(pr, now));
  // tm8 could not read it, and this person can: then its state is what GitHub just told them.
  const word = pr.fetchedAt === null && talk ? IN_ONE_WORD[talk.state] : state;
  const why = pr.fetchedAt === null && talk ? ['You can see it, and tm8 itself has not read it.', whyNotRead(pr)].filter(Boolean).join(' ') : state.why;
  const ran = checksOf(page, talk);
  const headRef = pr.headRef ?? talk?.headRef;
  const baseRef = pr.baseRef ?? talk?.baseRef;
  const moved = open && pr.headSha && talk?.headSha && talk.headSha.toLowerCase() !== pr.headSha.toLowerCase() ? talk.headSha : null;
  const beside = useBeside();
  /* With a list of its parts beside it, the page is what one reads: what is fine, and what is looked up rarely, is folded. */
  const calm = beside !== undefined;
  const goTo = (part: string) => {
    const section = box.current?.querySelector<HTMLElement>(`[aria-label="${part}"]`);
    if (section instanceof HTMLDetailsElement) section.open = true;
    section?.scrollIntoView({ block: 'start' });
  };
  const about = gitHubText(talk?.text ?? '') !== '';
  const tone = checksSaid(ran.checks);
  const named = (entity: { id: string; title: string | null }, none: string) => (
    onOpenEntity ? <Door open={() => onOpenEntity(entity.id)}>{entity.title ?? none}</Door> : <>{entity.title ?? none}</>);
  return (
    <div className="ab-pr__parts" ref={box}>
      {beside ? createPortal(
        <nav className="ab-beside" aria-label="Parts of this pull request">
          {about ? <button type="button" onClick={() => goTo('Description')}>Description</button> : null}
          {talk ? <button type="button" data-after onClick={() => goTo('Comments')}>Comments</button> : null}
          <button type="button" data-after onClick={() => goTo('Checks')}>Checks</button>
          <button type="button" data-after onClick={() => goTo('In tm8')}>In tm8</button>
        </nav>, beside) : null}
      <header className="ab-pr__head">
        <div className="ab-pr__line">
          <a className="ab-door ab-num" href={pr.url} target="_blank" rel="noreferrer" title={`${pr.repository} #${pr.number}, on GitHub`}>#{pr.number}</a>
          <State word={word.word} tone={word.tone} strong />
          {headRef ? <span className="ab-pr__refs"><code className="ab-code">{headRef}</code>{baseRef ? <> into <code className="ab-code">{baseRef}</code></> : null}</span> : null}
          {talk ? <Edits {...talk} /> : null}
          <button type="button" className="ab-door ab-pr__ran" onClick={() => goTo('Checks')}><State {...checksSaid(ran.checks)} /></button>
          <Out href={pr.url}>On GitHub</Out>
          {mergeable && onMerge && !calm ? <button type="button" className="pn-btn pn-btn--primary" onClick={onMerge}>{`Merge${pr.headSha ? ` ${shortCommit(pr.headSha)}` : ''}…`}</button> : null}
        </div>
        <p className="ab-pr__why">{why}{open ? <> <b data-person={move.person || undefined}>Who acts now: {move.text}</b></> : null}</p>
        {moved ? <p className="ab-note">GitHub has a newer commit, <Commit sha={moved} />. What tm8 says about the merge is about <Commit sha={pr.headSha!} />, which it read last.</p> : null}
      </header>
      {github.failure ? <NotReadNote failure={github.failure} readAgain={github.readAgain}>{talk ? `This is from ${readAt(talk.readAt)}. ` : null}</NotReadNote> : null}
      {!talk && !github.failure ? <p className="ab-note" role="status">Reading its edits and comments from GitHub…</p> : null}
      {talk ? (
        <>
          {!about ? null : <section aria-label="Description"><h3>Description</h3><Written text={talk.text} lines={10} /></section>}
          <Files github={github} talk={talk} />
          <Comments talk={talk} />
        </>
      ) : github.failure && !(calm && page.threads.length === 0) ? <Threads threads={page.threads} /> : null}
      {calm ? <Checks {...ran} state={pr.state} folded={tone.tone !== 'block' ? tone.word : null} /> : null}
      <Part name="In tm8" folded={calm ? 'Its task, its agent and what happened' : null}>
        <div className="ab-pr__sides">
          {open ? <section><h4>What the merge needs</h4><Marks label="What the merge needs" items={needsOf(pr, now)} /></section> : null}
          <section>
            <h4>Its task{tasks.length > 1 ? 's' : ''}</h4>
            {tasks.length === 0 ? <p className="ab-note">No task tracks it. tm8 reads its checks by itself once one does.</p>
              : <ul className="ab-plain">{tasks.map((t) => <li key={t.id}>{named(t, 'A task without a title')} <span className="ab-quiet">{t.status.replace(/_/g, ' ')}</span></li>)}</ul>}
          </section>
          <section>
            <h4>Its agent</h4>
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
            <h4>What tm8 read</h4>
            <Facts label="What tm8 read" stacked items={[
              { label: 'Newest commit', value: pr.headSha ? <><Commit sha={pr.headSha} />{commit ? <> {named({ id: commit.id, title: commit.message.split('\n', 1)[0] || null }, 'Open the commit')}</> : null}</> : 'Not recorded' },
              { label: 'tm8 last asked GitHub', value: <span title={pr.lastPolledAt ? absTime(pr.lastPolledAt) : undefined}>{lastAsked(pr, now).text}</span> },
              talk ? { label: 'Edits and comments', value: <>{readAt(talk.readAt)} <Door open={github.readAgain}>Read again</Door></> } : null,
            ]} />
          </section>
          <Story page={page} />
          {calm ? null : <section>
            <h4>Not recorded</h4>
            <p className="ab-note">Reviews by agents, test runs before the pull request, and where it runs.</p>
          </section>}
        </div>
      </Part>
      {calm ? null : <Checks {...ran} state={pr.state} folded={null} />}
    </div>
  );
}

/** A part of the page. `folded`: it opens on a press, and this is what it says until then. */
function Part({ name, count, folded, children }: { name: string; count?: number; folded: string | null; children: ReactNode }) {
  const title = <>{name}{count ? <span className="ab-count">{count}</span> : null}</>;
  return folded === null ? <section aria-label={name}><h3>{title}</h3>{children}</section>
    : <details className="ab-fold" aria-label={name}><summary><h3>{title}</h3><span className="ab-quiet">{folded}</span></summary>{children}</details>;
}

function Checks({ checks, sha, state, more: cut, folded }: ReturnType<typeof checksOf> & { state: Page['pullRequest']['state']; folded: string | null }) {
  const { shown, more } = useFirst(checks, 30);
  return (
    <Part name="Checks" count={checks.length} folded={checks.length === 0 ? null : folded}>
      {checks.length === 0 ? <p className="ab-note">{sha ? <>tm8 has none for commit <Commit sha={sha} />.</> : 'None is recorded.'}{state === 'open' ? ' Look at it on GitHub before you merge.' : ''}</p> : (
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
      {cut ? <p className="ab-note">GitHub has more checks than the first {checks.length}.</p> : null}
    </Part>
  );
}

/** The review comments that tm8 stored, for when GitHub's own do not come. They have no lines of edits to stand at. */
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
      <h4>What happened</h4>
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
