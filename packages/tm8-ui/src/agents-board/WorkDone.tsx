/**
 * WHAT AN AGENT DID, from what it left behind: its own words out of its record, the files it changed, its pull requests,
 * and what it was asked for with what of that is met. Nothing here is a summary that a screen made up: where nothing is
 * recorded, nothing is said.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { pullRequestState, type EntityId, type SessionGitDiff, type SessionTranscriptEntry, type WorkPullRequest } from '@tm8/contract';
import type { AgentSource } from '../attention/needs-you-store';
import { StateMark } from '../kit';
import { sessionRecordOf } from '../domain/session-outcome';
import { count, instant } from '../observability/words';
import { useSessionTranscript } from '../transcript/useSessionTranscript';
import { past, pullName, type Agent } from './agents';
import { checksLine } from './words';
import './work-done.css';

/** One read, asked again when `again` changes. Undefined while it is on its way, null when there is nothing or it failed. */
export function useOnce<T>(ask: (() => Promise<T>) | null, again: unknown): T | null | undefined {
  const [got, setGot] = useState<{ again: unknown; value: T | null } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let over = false;
    ask().then((value) => { if (!over) setGot({ again, value }); }, () => { if (!over) setGot({ again, value: null }); });
    return () => { over = true; };
  }, [again]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ask) return null;
  return got && got.again === again ? got.value : undefined;
}

/* ------------------------------------------------------------- its own words */

const POLL_MS = 5_000;
/** How many of its last sentences are read. The whole record is one press away. */
const WORDS_READ = 40;

/**
 * What it wrote, the last one first, word for word. What the provider printed when it refused is no word of the agent.
 * Null: there is no record, or it cannot be read.
 */
export function useOwnWords(source: Pick<AgentSource, 'transcript'>, id: string, { live, not }: { live: boolean; not?: string | null }): readonly SessionTranscriptEntry[] | null | undefined {
  const { state } = useSessionTranscript(source as Required<Pick<AgentSource, 'transcript'>>, id as EntityId, { intervalMs: live ? POLL_MS : null, last: WORDS_READ });
  if (state.phase === 'loading') return undefined;
  if (state.phase !== 'ready' || !state.page.available) return null;
  return state.page.entries.filter((entry) => entry.source === 'assistant' && entry.text.trim() !== '' && entry.text.trim() !== not?.trim()).reverse();
}

export function OwnWords({ said, now, first }: { said: readonly SessionTranscriptEntry[]; now: number; first: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? said : said.slice(0, first);
  return (
    <>
      <ol className="wd-said">
        {shown.map((entry, i) => (
          <li key={`${entry.at} ${said.length - i}`}>
            {entry.at ? <time dateTime={entry.at}>{past(instant(entry.at), now)}</time> : <span />}
            <p>{entry.text}{entry.truncated ? '…' : ''}</p>
          </li>
        ))}
      </ol>
      {said.length > first ? <button type="button" className="wd-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${said.length - first} more`}</button> : null}
    </>
  );
}

/* ----------------------------------------------------------- what it changed */

export const useChanges = (source: Pick<AgentSource, 'gitDiff'>, id: string, again: unknown): SessionGitDiff | null | undefined =>
  useOnce(source.gitDiff ? () => source.gitDiff!(id as EntityId, { maxBytes: 1 }) : null, `${id} ${String(again)}`);

const FILES = 6;
const plural = (n: number, one: string): string => count(n, one);
/** The files, by how much changed in them. `open`: to all of it, line by line. */
export function Changes({ diff, open }: { diff: SessionGitDiff; open?: (() => void) | undefined }) {
  const files = [...diff.files].sort((a, b) => (b.additions ?? 0) + (b.deletions ?? 0) - (a.additions ?? 0) - (a.deletions ?? 0));
  const { filesChanged, additions, deletions } = diff.stat;
  return (
    <>
      <p className="wd-stat">{plural(filesChanged, 'file')}, {additions} {additions === 1 ? 'line' : 'lines'} added, {deletions} removed{open ? <>. <button type="button" className="wd-door" onClick={open}>See every line</button></> : null}</p>
      <ul className="wd-files">
        {files.slice(0, FILES).map((file) => {
          const cut = file.path.lastIndexOf('/') + 1;
          return (
            <li key={file.path}>
              <span className="wd-files__path" title={file.path}><span>{file.path.slice(0, cut)}</span>{file.path.slice(cut)}</span>
              <span className="wd-files__n">{file.additions === null ? 'not text' : <><span data-kind="more">+{file.additions}</span> <span data-kind="less">−{file.deletions}</span></>}</span>
            </li>
          );
        })}
      </ul>
      {files.length > FILES ? <p className="wd-quiet">and {files.length - FILES} more</p> : null}
    </>
  );
}

const PULL_TONE = { done: 'run', merged: 'quiet', run: 'run', wait: 'wait', block: 'trouble', info: 'quiet', idle: 'quiet' } as const;
export function PullRequests({ pulls, now, open }: { pulls: readonly WorkPullRequest[]; now: number; open(id: string): void }) {
  return (
    <ul className="wd-pulls">
      {pulls.map((pull) => {
        const { word, tone, why } = pullRequestState(pull, now);
        return (
          <li key={pull.id}>
            <button type="button" className="wd-door" onClick={() => open(pull.id)}>{pullName(pull)}</button>
            <StateMark tone={PULL_TONE[tone]}>{word}</StateMark>
            <span className="wd-quiet">{checksLine(pull) ?? why}</span>
          </li>
        );
      })}
    </ul>
  );
}

/* --------------------------------------------------------- what was asked for */

export interface Asked { id: string; title: string; words: string; criteria: readonly { id: string; text: string; done: boolean }[] }
/**
 * Its tasks, with what each asks for. Those it only looked at are not among them. `given`: those it was started on, which it
 * takes up in its first minute; until then nothing says that it works on them.
 */
export function useAsked(source: Pick<AgentSource, 'connections' | 'entity'>, id: string, again: unknown, given: readonly string[] = []): readonly Asked[] | null | undefined {
  const { connections } = source;
  return useOnce(connections ? async () => {
    const { items } = await connections(id as EntityId, { types: ['working_on'], direction: 'outgoing' });
    const taken = items.filter((edge) => edge.target.state.kind === 'task').map((edge) => edge.target.id);
    const tasks = await Promise.all((taken.length > 0 ? taken.slice(-5) : given.slice(0, 5)).map((task) => source.entity(task as EntityId)));
    return tasks.flatMap((task) => (task.content.kind === 'task' ? [{ id: task.id, title: task.title, words: task.content.description, criteria: task.content.acceptanceCriteria.map((c) => ({ id: c.id, text: c.text, done: c.done })) }] : []));
  } : null, `${id} ${String(again)}`);
}

export function Criteria({ criteria }: { criteria: Asked['criteria'] }) {
  return (
    <ul className="wd-criteria">
      {criteria.map((c) => <li key={c.id} data-done={c.done || undefined}><span aria-hidden="true">{c.done ? '✓' : ''}</span>{c.text}<span className="kit-hidden">{c.done ? ', met' : ', not met'}</span></li>)}
    </ul>
  );
}

/** A heading of the page, and under it what belongs to it. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="wd-part" aria-label={title}><h3>{title}</h3>{children}</section>;
}

/** What the provider printed when it refused this agent. It stands in the record as if the agent had said it. */
export const refusalOf = ({ record }: Pick<Agent, 'record'>): string | null => sessionRecordOf(record?.state)?.stoppedSaid ?? null;
