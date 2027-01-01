import { useEffect, useMemo, useState } from 'react';
import { CodeText } from '../kit';
import { stepDetailOf } from './step-detail';
import type { ToolStepPart, ToolStepState } from './turn-steps';

/**
 * ONE OPENED STEP — `$ command` over its output, or a call's input over its
 * result. Mounted only while open, so a folded turn pays nothing for it.
 */
export function StepDetail({ id, part, state }: { id: string; part: ToolStepPart; state: ToolStepState }) {
  const detail = useMemo(() => stepDetailOf(part), [part]);
  const command = detail.kind === 'command';
  const waiting = state === 'running' ? 'Running…' : 'No result was recorded.';
  return (
    <div id={id} className="tch-stepio" data-testid="chat-step-detail" data-state={state}>
      <section className="tch-stepio__part">
        <header className="tch-stepio__head">
          <span>{command ? 'Command' : 'Input'}</span>
          <CopyText text={detail.input} label={command ? 'Copy command' : 'Copy input'} />
        </header>
        <pre className="tch-stepio__pre" data-prompt={command || undefined} data-testid="chat-step-input" tabIndex={0}>
          <CodeText code={detail.input} info={detail.language} />
        </pre>
      </section>
      <section className="tch-stepio__part">
        <header className="tch-stepio__head">
          <span>{command ? 'Output' : 'Result'}</span>
          {detail.exitCode !== null && detail.exitCode !== 0
            ? <span className="tch-stepio__exit">{`Exit code ${detail.exitCode}`}</span> : null}
          {detail.output ? <CopyText text={detail.output} label={command ? 'Copy output' : 'Copy result'} /> : null}
        </header>
        {detail.output ? (
          <pre className="tch-stepio__pre tch-stepio__pre--out" data-testid="chat-step-output" tabIndex={0}>{detail.output}</pre>
        ) : (
          <p className="tch-stepio__none">{detail.output === null ? waiting : 'No output.'}</p>
        )}
      </section>
    </div>
  );
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" className="tch-stepio__copy" aria-label={copied ? 'Copied' : label}
      onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}
