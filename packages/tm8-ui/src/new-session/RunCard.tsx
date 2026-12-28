/**
 * STARTING AN AGENT ON SOMETHING THAT IS THERE ALREADY: a task, a craft, or the work of an agent that ended. It is the start
 * box over the page, with the task in its head: the same words, the same choices, the same one press, and
 * no second one to confirm (task 01a182d2). The field is for what one start needs beside the task, which stays as it is written.
 *
 * On its way it is one line. After a while that line can be closed, and the start goes on without it.
 *
 * Presentation: `LaunchComposerPopup` holds the state and does what is pressed.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { EntityKind } from '@tm8/contract';
import { plainName } from '../domain';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import type { LaunchVerb } from './launch-started';
import { NewSessionComposer, type NewSessionComposerProps } from './NewSessionComposer';
import { readsChoice, type ReadsProps } from './Reads';
import './new-session.css';

type Bound = Omit<NewSessionComposerProps, 'draft' | 'onDraftChange' | 'onSubmit' | 'busy' | 'derivedTitle' | 'title' | 'onTitleChange' | 'extra' | 'requirePrompt' | 'onDismissRequest'>;

export interface RunCardProps {
  /** Every choice of the start box, as `useLaunchComposerState` holds it. */
  box: Bound;
  subject: { title: string; kind?: string | undefined };
  verb: LaunchVerb;
  /** It goes on from an agent that ended: that one's record is read first. */
  continuing: boolean;
  /** What the task says. Null while it is read. */
  description: string | null;
  notes: string;
  onNotesChange(next: string): void;
  reads: ReadsProps;
  onStart(): void;
  busy: boolean;
  /** The start that is on its way, as one line. Null: none is. */
  starting: string | null;
  /** Present once it takes long: the line can be closed, and the start goes on. */
  onDetach?: (() => void) | undefined;
  onClose(): void;
  /** Refused: the box shakes, before the reason is read. */
  shaking: boolean;
  onShakeEnd(): void;
}

export const HEAD: Readonly<Record<LaunchVerb, string>> = { worker: WORDS.startAgent, coordinator: WORDS.ways.split, dispatcher: WORDS.ways.passOn };
/** What stands before the name of the task. */
const ON: Readonly<Record<LaunchVerb, string>> = { worker: 'Start an agent on', coordinator: 'Split the work on', dispatcher: 'Pass on' };

const FOCUSABLE = 'button, input, textarea, select, [tabindex]:not([tabindex="-1"])';

export function RunCard({ box, subject, verb, continuing, description, notes, onNotesChange, reads, onStart, busy, starting, onDetach, onClose, shaking, onShakeEnd }: RunCardProps) {
  const frame = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [dropping, setDropping] = useState(false);
  const { onFiles } = reads;
  /* The field is gone while the line stands there: without this the keyboard would fall to the page behind. */
  useEffect(() => { if (starting) line.current?.focus(); }, [starting]);

  const onKeyDown = useCallback((event: KeyboardEvent) => {
    const scope = frame.current;
    if (event.key !== 'Tab' || !scope || event.defaultPrevented) return;
    const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute('disabled') && !el.closest('[hidden]'));
    const [first, last] = [all[0], all[all.length - 1]];
    if (!first || !last) { event.preventDefault(); return; }
    const inside = document.activeElement instanceof Node && scope.contains(document.activeElement);
    const next = event.shiftKey ? (!inside || document.activeElement === first ? last : null) : !inside || document.activeElement === last ? first : null;
    if (next) { event.preventDefault(); next.focus(); }
  }, []);
  useEffect(() => { window.addEventListener('keydown', onKeyDown, true); return () => window.removeEventListener('keydown', onKeyDown, true); }, [onKeyDown]);
  /* While it is on its way only the line is there, and Escape is about that. */
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!starting) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); } };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [starting]);

  const takes = onFiles && !busy;
  const drag = takes ? {
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setDropping(false); const files = [...event.dataTransfer.files]; if (files.length > 0) onFiles(files); },
  } : {};
  const words = description?.trim();
  /* A name that is only an id is none: "Start an agent on a task without a name". */
  const plain = subject.kind ? plainName({ title: subject.title, kind: subject.kind as EntityKind }) : subject.title;
  const name = plain === subject.title || subject.title.includes(plain) ? `“${plain}”` : plain.charAt(0).toLowerCase() + plain.slice(1);
  return (
    <div className="nsx-popup__frame" ref={frame} data-testid="run-card" data-shake={shaking || undefined} data-dropping={dropping || undefined} onAnimationEnd={onShakeEnd} {...drag}>
      {starting ? (
        <div className="nsx-starting" ref={line} tabIndex={-1} role="status" aria-live="polite" data-testid="run-starting">
          <p title={starting}>{starting}</p>
          {onDetach ? <Button look="quiet" data-testid="run-detach" title="The start goes on" onClick={onDetach}>Close</Button> : null}
        </div>
      ) : (
        <>
          <header className="nsx-run">
            <div>
              <h2 data-testid="lcd3-subject">{continuing ? 'Go on from' : ON[verb]} {name}</h2>
              {continuing ? <p>It first reads what was said and done there.</p> : words ? <p data-testid="run-description">{words}</p> : null}
            </div>
            <Button look="quiet" onClick={onClose}>Close</Button>
          </header>
          <NewSessionComposer {...box} draft={notes} onDraftChange={onNotesChange} onSubmit={onStart} busy={busy} requirePrompt={false} derivedTitle="" title=""
            extra={readsChoice(reads)} onDismissRequest={onClose} autoFocus />
        </>
      )}
    </div>
  );
}
