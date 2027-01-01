import { memo, useId, useMemo, useState } from 'react';
import { DiffView } from '../kit';
import { editDiffsOf, mergeEditDiffs, type EditDiff } from './edit-diff';
import { sameItems } from './stable';
import type { ToolStepPart } from './turn-steps';
import './edit-diff.css';

/** A change this small opens on its own; a bigger one waits for a press. */
const OPEN_AT_MOST = 14;

/**
 * THE CODE A RUN CHANGED, one card per file: its path and `+N −M`, opening to
 * the diff. Built from the calls' own arguments (`edit-diff.ts`), so a reader
 * sees what the agent wrote the moment the write lands, for every runner.
 * Only a call that completed draws a card: a failed write changed nothing,
 * and its failure line already says so.
 *
 * Not a tool box (no-tool-boxes law): there is no tool name and no payload
 * dump. Like `explain_*`, the change itself is the content.
 */
export const EditDiffCards = memo(function EditDiffCards({ steps }: {
  /** The run's completed calls. */
  steps: readonly ToolStepPart[];
}) {
  const files = useMemo(() => {
    const byPath = new Map<string, EditDiff>();
    for (const step of steps) {
      for (const diff of editDiffsOf(step.name, step.args)) {
        const prior = byPath.get(diff.path);
        byPath.set(diff.path, prior ? mergeEditDiffs(prior, diff) : diff);
      }
    }
    return [...byPath.values()];
  }, [steps]);
  if (files.length === 0) return null;
  return (
    <div className="tch-edits" data-testid="chat-edit-diffs">
      {files.map((file) => <EditDiffCard key={file.path} file={file} />)}
    </div>
  );
  // The diffs are worked out line by line: only when the run's calls changed.
}, (before, after) => sameItems(before.steps, after.steps));

function EditDiffCard({ file }: { file: EditDiff }) {
  const [open, setOpen] = useState(file.added + file.removed <= OPEN_AT_MOST);
  const id = useId();
  const slash = file.path.lastIndexOf('/');
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : '';
  const base = slash >= 0 ? file.path.slice(slash + 1) : file.path;
  return (
    <div className="tch-edit" data-testid="chat-edit-diff" data-open={open}>
      <button type="button" className="tch-edit__head" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}>
        <span className="tch-edit__chev" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="tch-edit__path" title={file.path}>
          {dir ? <span className="tch-edit__dir">{dir}</span> : null}
          <span className="tch-edit__base">{base}</span>
        </span>
        {file.wholeFile ? <span className="tch-edit__tag">written</span> : null}
        <span className="tch-edit__count">
          <span className="tch-edit__add">+{file.added}</span>
          {file.removed > 0 ? <span className="tch-edit__del">−{file.removed}</span> : null}
        </span>
      </button>
      {open ? (
        <div id={id} className="tch-edit__body">
          {/* The parser starts a file at its header; the card already names the path. */}
          <DiffView diff={`--- a/${file.path}\n+++ b/${file.path}\n${file.diff}`} maxLinesPerFile={200} maxTotalLines={400} />
        </div>
      ) : null}
    </div>
  );
}
