/**
 * WHAT AN AGENT GETS TO READ WITH ITS TASK: what its teammate and the task bring along, each with a tick, and whatever else
 * somebody gives it. One list and one field: the field finds anything in the space, and a press adds it.
 *
 * Jev can choose. What it chose is ticked and says why, and one press takes all of it back.
 */
import { useRef, useState } from 'react';
import type { LaunchContextRow } from '../domain/launch-selection';
import { Button } from '../kit';
import { Option, type Choice } from './NewSessionComposer';
import type { ReadRow, ReadType } from './what-it-reads';

/** Something the field can find. */
export interface Candidate { row: LaunchContextRow; type: ReadType }
export interface LaunchUpload { key: string; name: string; status: 'uploading' | 'failed'; error?: string }

export interface JevChoice {
  /** off: it says why. stale: it chose for another teammate. done: what it chose is ticked. */
  status: 'off' | 'ready' | 'stale' | 'busy' | 'done';
  reason: string | null;
  picked: number;
  leftOut: number;
  /** The teammate it chose, while that stands. */
  teammate: string | null;
  /** It would take another model. That waits for a press. */
  model: { label: string; reason: string; refused: string | null; onApply(): void } | null;
  /** What one look cost, in words. Null before one. */
  cost: string | null;
  /** The parts it got no answer for. */
  failures: readonly { group: string; reason: string; onRetry(): void }[];
  onAsk(): void;
  onAskAgain(): void;
  onUndo(): void;
  /** Where its key is given, when that is what is missing. */
  onFixKey?: (() => void) | undefined;
}

export interface ReadsProps {
  rows: readonly ReadRow[];
  loading: boolean;
  /** Why nothing can be changed here now. */
  refused: string | null;
  onTick(row: ReadRow): void;
  /** Adds one; the reason when that is not possible. */
  onAdd(row: LaunchContextRow): string | null;
  /** Undefined: what the space has was never read here. */
  candidates: readonly Candidate[] | undefined;
  onFiles?: ((files: readonly File[]) => void) | undefined;
  uploads: readonly LaunchUpload[];
  onDismissUpload(key: string): void;
  onRetryUpload(key: string): void;
  jev: JevChoice;
}

const FOUND = 20;
const things = (n: number) => (n === 0 ? 'Things to read' : n === 1 ? '1 thing to read' : `${n} things to read`);

/** The choice in the row under the words. */
export function readsChoice(props: ReadsProps): Choice {
  const ticked = props.rows.filter((row) => row.ticked).length + props.uploads.length;
  return {
    id: 'extra', name: 'What it gets to read', value: things(ticked), testId: 'run-reads', menuTestId: 'run-reads-menu', options: () => <Reads {...props} />,
  };
}

function Reads({ rows, loading, refused, onTick, onAdd, candidates, onFiles, uploads, onDismissUpload, onRetryUpload, jev }: ReadsProps) {
  const [words, setWords] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const needle = words.trim().toLowerCase();
  const fits = (title: string) => needle === '' || title.toLowerCase().includes(needle);
  const here = rows.filter((row) => fits(row.title));
  const known = new Set<string>(rows.map((row) => row.id));
  const more = needle === '' ? [] : (candidates ?? []).filter((c) => !known.has(c.row.id) && fits(c.row.title));
  return (
    <div className="nsx-reads">
      <input type="search" className="nsx-reads__find" data-testid="run-reads-find" aria-label="Find something to give it" placeholder="Find a doc, a task, a skill, a memory" value={words}
        onChange={(event) => { setWords(event.target.value); setProblem(null); }} onClick={(event) => event.stopPropagation()} />
      {refused ?? problem ? <p className="nsx-note" role="status">{refused ?? problem}</p> : null}
      {uploads.map((u) => (
        <div key={u.key} className="nsx-reads__file" data-testid={`run-upload-${u.key}`} data-status={u.status}>
          <span>{u.name}<small>{u.status === 'uploading' ? 'on its way' : `did not arrive${u.error ? `: ${u.error}` : ''}`}</small></span>
          {u.status === 'failed' ? <Button onClick={() => onRetryUpload(u.key)}>Try again</Button> : null}
          <Button look="quiet" aria-label={`Remove ${u.name}`} onClick={() => onDismissUpload(u.key)}>Remove</Button>
        </div>
      ))}
      {here.map((row) => (
        <Option key={row.id} many on={row.ticked} name={row.title} means={[row.type, row.from].filter(Boolean).join(', ')} refused={refused ?? undefined} testId={`run-reads-${row.id}`} press={() => onTick(row)} />
      ))}
      {more.slice(0, FOUND).map((c) => (
        <Option key={c.row.id} many on={false} name={c.row.title} means={c.type} refused={refused ?? undefined} testId={`run-reads-${c.row.id}`} press={() => { setProblem(onAdd(c.row)); }} />
      ))}
      {here.length + more.length > 0 ? null
        : loading ? <p className="nsx-note" role="status">Reading what it gets</p>
        : needle === '' ? refused ? null : <p className="nsx-note">Nothing but the task itself.</p>
        : candidates === undefined ? <p className="nsx-note" role="status">What this space has was not read here, so nothing can be found.</p>
        : <p className="nsx-note">Nothing here is called “{words.trim()}”.</p>}
      <div className="nsx-reads__foot">
        {onFiles ? (
          <>
            <Button onClick={() => file.current?.click()}>A file from this computer</Button>
            <input ref={file} type="file" multiple hidden data-testid="run-file-input" onChange={(event) => { const picked = [...(event.target.files ?? [])]; if (picked.length > 0) onFiles(picked); event.target.value = ''; }} />
          </>
        ) : null}
        <Jev jev={jev} />
      </div>
    </div>
  );
}

function Jev({ jev }: { jev: JevChoice }) {
  const { status } = jev;
  if (status === 'done') {
    return (
      <div className="nsx-reads__jev" data-testid="run-jev-done" data-status="done">
        <p>
          Jev chose {jev.picked}{jev.leftOut > 0 ? ` and left out ${jev.leftOut}` : ''}{jev.teammate ? `, and picked ${jev.teammate}` : ''}.{jev.cost ? ` ${jev.cost}.` : ''}
        </p>
        {jev.model ? (
          <>
            <p>It would take {jev.model.label}. {jev.model.reason}</p>
            <Button data-testid="run-jev-model" refused={jev.model.refused} onClick={jev.model.onApply}>{`Take ${jev.model.label}`}</Button>
          </>
        ) : null}
        {jev.failures.map((f) => <Button key={f.group} data-testid={`run-jev-retry-${f.group}`} onClick={f.onRetry}>{`No answer for the ${f.group} (${f.reason}). Try again`}</Button>)}
        <Button data-testid="run-jev-undo" onClick={jev.onUndo}>Take it back</Button>
        <Button look="quiet" data-testid="run-jev-again" onClick={jev.onAskAgain}>Ask again</Button>
      </div>
    );
  }
  const off = status === 'off';
  return (
    <div className="nsx-reads__jev" data-status={status} data-testid="run-jev-box">
      {off && jev.reason ? <p>{jev.reason}</p> : status === 'stale' ? <p>Jev had chosen for another teammate, so that was taken back.</p> : null}
      {off && jev.onFixKey ? <Button data-testid="run-jev-key" onClick={jev.onFixKey}>Add a key</Button> : null}
      {off ? null : <Button data-testid="run-jev" title="Jev reads the task and picks what helps." refused={status === 'busy' ? 'Jev is looking' : null} onClick={jev.onAsk}>{status === 'busy' ? 'Jev is looking…' : 'Let Jev choose'}</Button>}
    </div>
  );
}
