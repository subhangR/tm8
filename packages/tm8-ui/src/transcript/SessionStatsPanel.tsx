/**
 * WHAT AN AGENT USED, counted out of its own record: tokens, messages, commands, models, and the files it edited itself. It
 * stands behind "What it used" on the page of an agent, and is read when somebody opens that.
 *
 * NOT TOLD IS NOT ZERO. A number that the provider did not report is a dash, and one that was measured as nothing is a 0. So
 * nothing here is shown or left out because a number happens to be falsy (`session-stats.ts`).
 *
 * There is no price. tm8 has none for the models of an agent, and one that changed its model on the way has no split by
 * model: a sum of money made of this would be a guess.
 */
import type { ReactNode } from 'react';
import type { SessionFileChanges, SessionTranscriptPage, SessionTranscriptStats } from '@tm8/contract';
import { EmptyState, Notice } from '../kit';
import { HOLLOW, TOKEN_KINDS, formatCount, formatTokens, plainModelName, tokenTotal } from './session-stats';
import { transcriptUnavailableReason, type TranscriptState } from './transcript-model';
import './session-stats.css';

/** Beyond this a list stops telling something. */
const FIRST = 6;

export function SessionStatsPanel({ state }: { state: TranscriptState }) {
  const frame = (phase: string, children: ReactNode) => <div className="sst" data-testid="session-stats" data-phase={phase}>{children}</div>;
  if (state.phase === 'loading') return frame('loading', <EmptyState testId="session-stats-loading">Counting what it used</EmptyState>);
  if (state.phase === 'error') return frame('error', <Notice testId="session-stats-error" title="What it used could not be read">{state.message}</Notice>);
  const { page } = state;
  if (!page.available || page.stats === null) {
    const { cause, remedy } = transcriptUnavailableReason(page);
    return frame('unavailable', <Notice testId="session-stats-unavailable" tone="note" title={cause}>{remedy}</Notice>);
  }
  const { stats, malformed } = page;
  return frame('ready', (
    <>
      {stats.partial ? <p className="sst__note" data-testid="session-stats-partial">This counts only the newest part of its record, because the whole is too long to read at once.</p> : null}
      {malformed > 0 ? <p className="sst__note" data-testid="session-stats-malformed">{formatCount(malformed)} {malformed === 1 ? 'line' : 'lines'} of its record could not be read, and {malformed === 1 ? 'is' : 'are'} not counted.</p> : null}
      <Tokens stats={stats} />
      <Work stats={stats} />
      <dl data-testid="session-stats-models">
        <Line name="Models">{stats.models.length > 0 ? [...new Set(stats.models.map(plainModelName))].join(', ') : <span data-testid="session-stats-models-empty">{HOLLOW} its record names none</span>}</Line>
      </dl>
      <Files changes={page.fileChanges ?? null} />
    </>
  ));
}

/** A name, and what there is of it. `hollow`: nobody told. */
function Line({ name, children, testId, hollow, of = false }: { name: string; children: ReactNode; testId?: string; hollow?: boolean; /** One part of the line above it. */ of?: boolean }) {
  return (
    <div data-testid={testId} data-hollow={hollow === undefined ? undefined : String(hollow)} data-of={of || undefined}>
      <dt>{name}</dt>
      <dd className="sst__cell-value" title={hollow ? 'The provider did not report this. That is not the same as zero.' : undefined}>{children}</dd>
    </div>
  );
}

function Tokens({ stats }: { stats: SessionTranscriptStats }) {
  const total = tokenTotal(stats);
  return (
    <>
      <dl data-testid="session-stats-tokens">
        <Line name="Tokens"><span data-testid="session-stats-total">{total === null ? HOLLOW : formatCount(total.value)}</span></Line>
        {TOKEN_KINDS.map(({ key, label, testId }) => <Line key={key} of name={label} testId={testId} hollow={stats[key] == null}>{formatTokens(stats[key])}</Line>)}
      </dl>
      {total !== null && !total.complete ? <p className="sst__note" data-testid="session-stats-total-partial">It is at least this much: the provider did not report what has a {HOLLOW}.</p> : null}
    </>
  );
}

function Work({ stats }: { stats: SessionTranscriptStats }) {
  return (
    <dl data-testid="session-stats-work">
      <Line name="Messages to it" testId="session-stats-user-messages">{formatCount(stats.userMessages)}</Line>
      <Line name="Messages from it" testId="session-stats-assistant-messages">{formatCount(stats.assistantMessages)}</Line>
      <Line name="Steps it took with a tool" testId="session-stats-tool-calls">{formatCount(stats.toolCalls)}</Line>
      {stats.tools.length > 0 ? stats.tools.slice(0, FIRST).map((tool) => <Line key={tool.name} of name={tool.name} testId="session-stats-tools">{formatCount(tool.count)}</Line>)
        : <p className="sst__note" data-testid="session-stats-tools-empty">It used no tool.</p>}
    </dl>
  );
}

/** The files it edited with its own hands. What a program changed that it ran is not among them, so this is no list of all that changed. */
function Files({ changes }: { changes: SessionFileChanges | null }) {
  if (changes === null) return <dl data-testid="session-stats-files"><Line name="Files it edited"><span data-testid="session-stats-files-hollow">{HOLLOW} known only of Claude Code</span></Line></dl>;
  const { files, totalAdded, totalRemoved } = changes;
  return (
    <>
      <dl data-testid="session-stats-files">
        <Line name="Files it edited"><span data-testid="session-stats-files-provenance">{formatCount(files.length)}{files.length > 0 ? `, +${formatCount(totalAdded)} −${formatCount(totalRemoved)}` : ''}</span></Line>
        {files.slice(0, FIRST).map((file) => <Line key={file.path} of name={file.path}>+{formatCount(file.linesAdded)} −{formatCount(file.linesRemoved)}</Line>)}
      </dl>
      {files.length > 0 ? <p className="sst__note">By its own edits. A program that it ran may have changed more.</p> : null}
      {changes.filesTruncated || files.length > FIRST ? <p className="sst__note" data-testid="session-stats-files-truncated">These are the first {formatCount(Math.min(FIRST, files.length))}.</p> : null}
    </>
  );
}
