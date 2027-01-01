import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

import { Mic } from '../dictation';
import { VectorIcon } from '../kit';
import { LaunchCardShell, useLaunchCardMenu } from './LaunchCard';

/**
 * THE LAUNCH DIALOG (Subhang, 31 December 2026: "bottom left, we can put one
 * icon of this guy bot, which will let the user select the model, teammate,
 * everything … connectors, which are also just shown as a number … then we have
 * project and work tree, only one icon … everything should be hidden and
 * simple").
 *
 *   HEAD   the task · close.
 *   NOTES  what to add for this launch.
 *   ALERT  one line, only when something needs the person, with the way to
 *          mend it. What is hidden may never hide a refusal.
 *   FOOT   the robot (who runs it) · connectors · place · attached · ··· · Launch.
 *
 * AN ICON SAYS ITS VALUE as its name, on hover and to a screen reader; a number
 * on it is only what is really on. Each opens ONE panel, in one place, which
 * stays open while things are changed in it. On a phone the panel is a sheet.
 *
 * PROPS-ONLY, no store: it renders in a test without a node.
 */

export type LaunchVerb = 'worker' | 'coordinator' | 'dispatcher';

export const VERBS: readonly { id: LaunchVerb; label: string; desc: string }[] = [
  { id: 'worker', label: 'Run', desc: 'Works on the task itself.' },
  { id: 'coordinator', label: 'Coordinate', desc: 'Starts other agents and directs them.' },
  { id: 'dispatcher', label: 'Dispatch', desc: 'Hands work to teammates and does none itself.' },
];

/** "a worker", "a coordinator", "a dispatcher". */
export function aKind(verb: LaunchVerb): string {
  return `a ${verb}`;
}

export interface JevButton {
  /**
   * off: greyed with `reason`; ready: in colour; stale: ranked for another
   * teammate — ask again; busy: spinning; done: filled, opens the menu.
   */
  status: 'off' | 'ready' | 'stale' | 'busy' | 'done';
  reason: string | null;
  /** After a run: rows Jev ticked, and defaults it left out. */
  picked: number;
  leftOut: number;
  /** "a model": a suggestion waiting in its menu; null when none. */
  suggests: string | null;
  /** The teammate Jev applied (Undo reverts it); null when it didn't change it. */
  teammate: string | null;
  /** The last run's cost, e.g. "1 call · $0.0004"; null before one. */
  cost: string | null;
  /** Groups that failed on the last ask, with Retry. */
  failures: readonly { group: string; reason: string; onRetry(): void }[];
  onAsk(): void;
  onAskAgain(): void;
  onUndo(): void;
  /** A greyed ✦ for a missing key: where the key is added. */
  onFixKey?(): void;
}

/** One icon of the foot and the panel behind it. */
export interface LaunchIcon {
  id: string;
  /** The panel's heading. */
  title: string;
  /** What it is set to, in words: the button's name. */
  label: string;
  icon: ReactNode;
  /** What is on. 0 is not drawn. */
  count?: number;
  /** It differs from what a launch does by itself, and has no number to say so. */
  changed?: boolean;
  /** Something behind it needs the person. */
  attention?: boolean;
  panel: ReactNode;
  /** Mounted while closed: it reports to the dialog. */
  keep?: boolean;
  onOpen?(): void;
}

export interface LaunchAlert {
  id: string;
  /** `stop`: Launch waits for it. `note`: it goes, but not as expected. */
  tone: 'stop' | 'note';
  text: string;
  /** Opens a panel, or does something. */
  mend?: { label: string; panel?: string; run?(): void; testId?: string } | undefined;
}

export interface LaunchCardV3Props {
  subject: { title: string; kind?: string };
  /** True for a session subject: continued, never edited (migration 200). */
  continuing: boolean;
  /** The task's description, to read; null while it is read. */
  description: string | null;
  /** "Edit on the task": the dialog closes onto the task underneath. */
  onEditSubject?(): void;
  onClose(): void;
  notes: string;
  onNotesChange(next: string): void;
  notesPlaceholder: string;
  icons: readonly LaunchIcon[];
  alerts: readonly LaunchAlert[];
  onFiles?: ((files: readonly File[]) => void) | undefined;
  /** "Launch", or "Dispatch" when a dispatcher decides. */
  goLabel: string;
  onGo(): void;
  busy: boolean;
  /** Launch is withheld WITH this reason. */
  refusal: string | null;
  /** A wait that holds Launch without being a refusal. */
  waiting: string | null;
  shaking: boolean;
  onShakeEnd(): void;
  /** The press in flight, as one line; the dialog collapses to it. Null: nothing in flight. */
  launching: string | null;
  /** Present once a press may be left alone: closes the dialog and lets it go on. */
  onDetach?(): void;
}

export const LAUNCH_ICON_PATHS = {
  connectors: ['M6 2v3.5', 'M10 2v3.5', 'M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0z', 'M8 11v3'],
  place: ['M2 4.5a1 1 0 0 1 1-1h3.2l1.5 1.7H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z'],
  attached: ['M12.6 7.4 7.9 12a2.7 2.7 0 0 1-3.8-3.8l5-5a1.8 1.8 0 0 1 2.6 2.6l-5 5a.9.9 0 0 1-1.3-1.3l4.5-4.5'],
  more: ['M3.5 8h.01', 'M8 8h.01', 'M12.5 8h.01'],
} as const;

export const launchGlyph = (name: keyof typeof LAUNCH_ICON_PATHS) => (
  <VectorIcon paths={LAUNCH_ICON_PATHS[name]} size={18} strokeWidth={name === 'more' ? 2 : 1.3} />
);

export function LaunchCardV3(props: LaunchCardV3Props) {
  const { launching, busy, refusal, waiting, icons } = props;
  const blocked = busy || Boolean(refusal) || Boolean(waiting);
  return (
    <LaunchCardShell onClose={props.onClose} onSubmit={props.onGo} onFiles={props.onFiles} busy={busy} blocked={blocked}
      shaking={props.shaking} onShakeEnd={props.onShakeEnd}
      collapsed={launching ? <LaunchingLine line={launching} {...(props.onDetach ? { onDetach: props.onDetach } : {})} /> : null}>
      <header className="lcd-head">
        <Subject {...props} />
        <button type="button" className="lcd-icon" data-testid="lcd-close" aria-label="Close" title="Close (Esc)" onClick={props.onClose}>✕</button>
      </header>
      <Notes {...props} />
      <Alerts alerts={props.alerts} />
      <footer className="lcd-foot">
        {icons.map((icon) => <IconButton key={icon.id} icon={icon} disabled={busy} />)}
        <span className="lcd-spacer" />
        <button type="button" className="lcd-go" data-testid="nsx-send" aria-disabled={blocked} title={refusal ?? waiting ?? undefined}
          onClick={(event) => { event.stopPropagation(); if (!blocked) props.onGo(); }}>
          {busy ? 'Launching…' : props.goLabel} <span className="lcd-kbd" aria-hidden="true">⌘↵</span>
        </button>
        {/* After the buttons, in one place over the foot, whichever is open. */}
        {icons.map((icon) => <Panel key={icon.id} icon={icon} />)}
      </footer>
    </LaunchCardShell>
  );
}

function IconButton({ icon, disabled }: { icon: LaunchIcon; disabled: boolean }) {
  const { open, toggle, stop } = useLaunchCardMenu();
  const shown = open === icon.id;
  return (
    <button type="button" className="lcd-ib" data-testid={`lcd-i-${icon.id}`} data-opens={icon.id} data-attention={icon.attention || undefined} data-robot={icon.id === 'robot' || undefined}
      aria-haspopup="dialog" aria-expanded={shown} aria-label={icon.label} title={icon.label} disabled={disabled}
      onClick={stop(() => { if (!shown) icon.onOpen?.(); toggle(icon.id); })}>
      {icon.icon}
      {icon.count ? <span className="lcd-ib__n">{icon.count}</span> : icon.changed ? <span className="lcd-ib__dot" /> : null}
    </button>
  );
}

function Panel({ icon }: { icon: LaunchIcon }) {
  const { open, close, menuProps, stop } = useLaunchCardMenu();
  const shown = open === icon.id;
  if (!shown && !icon.keep) return null;
  const { ref, ...rest } = menuProps(icon.id);
  return (
    <div {...rest} ref={shown ? ref : undefined} role="dialog" aria-label={icon.title} hidden={!shown} data-testid={`lcd-panel-${icon.id}`}>
      <div className="lcd-panel__in">
        <div className="lcd-panel__head"><h3>{icon.title}</h3><button type="button" className="lcd-link" data-testid={`lcd-panel-${icon.id}-done`} onClick={stop(close)}>Done</button></div>
        {icon.panel}
      </div>
    </div>
  );
}

function Alerts({ alerts }: { alerts: readonly LaunchAlert[] }) {
  const { toggle, open, stop } = useLaunchCardMenu();
  if (alerts.length === 0) return null;
  return (
    <div className="lcd-alerts" id="lcd-refusal" role="alert">
      {alerts.map((alert) => (
        <p key={alert.id} data-tone={alert.tone} data-testid={`lcd-alert-${alert.id}`}>
          <span>{alert.text}</span>
          {alert.mend ? <button type="button" className="lcd-link" data-testid={alert.mend.testId} onClick={stop(() => {
            alert.mend!.run?.();
            if (alert.mend!.panel && open !== alert.mend!.panel) toggle(alert.mend!.panel);
          })}>{alert.mend.label}</button> : null}
        </p>
      ))}
    </div>
  );
}

/**
 * The press in flight, as one line, drawn INSTEAD of the card's bands. Focus
 * is PARKED on it, so it never falls to the page behind the modal. Once the
 * press may be detached, ✕ closes the card and lets the press go on.
 */
function LaunchingLine({ line, onDetach }: { line: string; onDetach?: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div ref={ref} tabIndex={-1} className="lcd3-launching" role="status" aria-live="polite" data-testid="lcd3-launching" title={line}>
      <span className="lcd3-spinner" aria-hidden="true" />
      <span className="lcd3-launching__t">{line}</span>
      {onDetach ? (
        <button
          type="button"
          className="lcd-icon lcd3-detach"
          data-testid="lcd3-detach"
          aria-label="Close — the launch continues"
          title="Close · the launch continues"
          onClick={(event) => { event.stopPropagation(); onDetach(); }}
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}

/** About six lines of notes, then the box scrolls. */
const NOTES_MAX_PX = 156;

/** Sizes the notes box to its text, up to NOTES_MAX_PX. */
function fitNotes(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  if (el.scrollHeight > 0) el.style.height = `${String(Math.min(el.scrollHeight, NOTES_MAX_PX))}px`;
}

/** The notes box: two lines that grow with what is typed, up to NOTES_MAX_PX. */
function Notes(props: LaunchCardV3Props) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => { fitNotes(ref.current); }, [props.notes]);
  /* A WIDTH CHANGE rewraps the text: re-fit on the next frame (the fit
     changes the observed box's height, so never inside the callback). */
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitNotes(el));
    });
    observer.observe(el);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, []);
  return (
    <div className="dt-host dt-line lcd3-said">
      <textarea
        ref={ref}
        rows={2}
        className="lcd-in lcd3-notes"
        data-testid="lcd3-notes"
        value={props.notes}
        aria-label="Notes for this launch"
        aria-describedby={props.alerts.length > 0 ? 'lcd-refusal' : undefined}
        disabled={props.busy}
        autoFocus
        placeholder={props.notesPlaceholder}
        onChange={(event) => props.onNotesChange(event.target.value)}
      />
      <Mic />
    </div>
  );
}

/** What it is about, with its text to read. */
function Subject({ subject, continuing, description, onEditSubject }: LaunchCardV3Props) {
  const { open, toggle, menuProps, stop } = useLaunchCardMenu();
  return (
    <div className="lcd-anchor lcd-subject-slot">
      <button type="button" className="lcd-subject" data-testid="lcd3-subject" aria-haspopup="dialog" aria-expanded={open === 'subject'} data-opens="subject"
        title={`${subject.title}\n${continuing ? 'The session this one continues' : 'Read the task'}`} onClick={stop(() => toggle('subject'))}>
        <span className="lcd-subject__t">{subject.title}</span>
      </button>
      {open === 'subject' ? (
        <div {...menuProps('subject', 'lcd-panel--down lcd-peek')} role="dialog" aria-label={continuing ? 'The session being continued' : 'The task'} data-testid="lcd3-subject-peek">
          {continuing ? (
            <p className="lcd-p">The new session reads what happened in “{subject.title}” first. Your notes are for the new session.</p>
          ) : (
            <>
              <p className="lcd-peek__body" data-testid="lcd3-description">{description === null ? 'Reading the task…' : description.trim() || 'This task has no description yet.'}</p>
              {onEditSubject ? <button type="button" className="lcd-link" data-testid="lcd3-edit-subject" onClick={stop(onEditSubject)}>Edit on the task</button> : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
