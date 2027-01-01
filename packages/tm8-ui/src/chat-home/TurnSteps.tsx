import { memo, useEffect, useId, useRef, useState } from 'react';
import { VectorIcon } from '../kit';
import { StepDetail } from './StepDetail';
import { CHEVRON, CROSS, STOP, stepIcon } from './step-icons';
import {
  commandLabel,
  stepsIn,
  thoughtPreview,
  type RunSummary,
  type StepLine,
  type StepView,
} from './turn-step-lines';
import './turn-steps.css';

/** D15 §2: a live run shows its latest five lines; the rest wait behind one
 *  "earlier" button. */
export const STEP_TAIL = 5;

/** The turn's one step header (rules R2/R3, doc 01a0ddb5): the whole turn's
 *  summary and the only toggle for every run's list. */
export interface TurnStepsHead {
  summary: RunSummary;
  expanded: boolean;
  onToggle: () => void;
}

/**
 * ONE RUN'S STEP BLOCK — the agent's work between two pieces of content, as a
 * quiet, left-ruled list (advisor D7/D15; tool-call rules R1–R8, doc
 * `01a0ddb5` on task 01a0ddad, signed off by Subhang).
 *
 * - The TURN owns the fold, not the run (R2/R3, amending D15 §3 and D19): the
 *   turn's FIRST run carries the one header, `37 steps · ran 12 commands,
 *   read 6 tasks · 2 failed ▸`, counting every run of the turn, and pressing
 *   it opens or closes every run's list at once.
 * - While the turn is live only the CURRENT run is open (R4, amending D15 §2):
 *   a run the agent has written past folds into the header's count.
 * - A run that is not open still pins its stopped step (D19, one at most) and
 *   anything running (D25), and draws nothing when it has neither.
 * - Not a live region: the status row under the conversation is the only
 *   thing that announces, so nothing is said twice (D15 §2).
 * - Never a tool name, and never a payload UNASKED (R8). The words come from
 *   `turn-steps.ts`, the same module the status row reads. A press on a step
 *   opens the command or input it sent and what came back, secrets masked.
 * - Memoised: a run whose lines did not change is not drawn again while the
 *   turn streams on below it.
 */
export const TurnSteps = memo(function TurnSteps({
  lines,
  head,
  open,
  live,
}: {
  lines: readonly StepLine[];
  /** Present on the turn's first run only. */
  head?: TurnStepsHead | undefined;
  /** This run's list is open (the latest five lines, the rest one press away). */
  open: boolean;
  /** The turn is still going. */
  live: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  // The "earlier" button unmounts on press; focus follows the steps it
  // revealed rather than falling to <body>.
  const focusList = useRef(false);
  useEffect(() => {
    if (showAll && focusList.current) {
      focusList.current = false;
      listRef.current?.focus();
    }
  }, [showAll]);

  let visible: readonly StepLine[];
  let hidden = 0;
  if (open) {
    visible = showAll ? lines : lines.slice(-STEP_TAIL);
    hidden = lines.length - visible.length;
  } else {
    // Folded: only a stopped step is pinned (D19, one at most). A viewer who
    // folded a LIVE turn still sees what is running (D25).
    const lastStopped = lines.filter(line => line.kind === 'step' && line.state === 'stopped').pop();
    visible = lines.filter(line => line === lastStopped || (line.kind === 'step' && line.state === 'running'));
  }
  if (!head && visible.length === 0) return null;
  const hiddenSteps = stepsIn(lines.slice(0, hidden));

  return (
    <section className="tch-steps" data-testid="chat-steps" data-live={live ? 'true' : undefined}>
      {head ? (
        <button
          type="button"
          className="tch-steps__head"
          data-testid="chat-steps-head"
          aria-expanded={head.expanded}
          aria-controls={visible.length > 0 ? listId : undefined}
          onClick={head.onToggle}
        >
          <span className="tch-steps__count">
            {head.summary.steps} {head.summary.steps === 1 ? 'step' : 'steps'}
          </span>
          {head.summary.groups ? <span className="tch-steps__groups">{` · ${head.summary.groups}`}</span> : null}
          {head.summary.failed > 0 ? (
            <span className="tch-steps__failed">{` · ${head.summary.failed} failed`}</span>
          ) : null}
          {head.summary.retried > 0 ? (
            <span className="tch-steps__retried">{` · ${head.summary.retried} retried`}</span>
          ) : null}
          <Chevron />
        </button>
      ) : null}
      {hidden > 0 ? (
        <button
          type="button"
          className="tch-steps__earlier"
          data-testid="chat-steps-earlier"
          aria-expanded={false}
          aria-controls={listId}
          onClick={() => {
            focusList.current = true;
            setShowAll(true);
          }}
        >
          {hiddenSteps > 0
            ? `Show ${hiddenSteps} earlier ${hiddenSteps === 1 ? 'step' : 'steps'}`
            : 'Show earlier thoughts'}
        </button>
      ) : null}
      {visible.length > 0 ? (
        <ol className="tch-steps__list" id={listId} ref={listRef} tabIndex={-1}>
          {visible.map((line) =>
            line.kind === 'thought' ? (
              <ThoughtLine key={line.key} text={line.text} />
            ) : (
              <ActionLine key={line.key} line={line} />
            ),
          )}
        </ol>
      ) : null}
    </section>
  );
});

type ActionStep = Extract<StepLine, { kind: 'step' }>;

/** The mark at the head of a line: what sort of work, or how it ended. */
function StepIcon({ state, category }: { state: ActionStep['state']; category: string }) {
  const paths = state === 'error' ? CROSS : state === 'stopped' ? STOP : stepIcon(category);
  return <span className="tch-steps__icon" aria-hidden><VectorIcon paths={paths} size={14} /></span>;
}

function Chevron() {
  return <span className="tch-steps__chevron" aria-hidden><VectorIcon paths={CHEVRON} size={12} strokeWidth={1.6} /></span>;
}

/**
 * One line: a step, or a group of them. Pressing a step opens what it ran and
 * what came back (`StepDetail`); pressing a group lists its steps, each of
 * which opens the same way. Nothing raw is drawn before that press.
 */
function ActionLine({ line }: { line: ActionStep }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { members, position } = line;
  const first = members[0]!;
  const group = members.length > 1;
  return (
    <li className="tch-steps__line" data-testid="chat-step-line"
      data-state={line.state} data-count={line.count} value={position}>
      <StepIcon state={line.state} category={first.words.category} />
      <div className="tch-steps__action">
        <StepRow open={open} onToggle={() => setOpen((v) => !v)} controls={id}
          text={line.text} detail={line.detail} code={line.code} />
        {!open ? null : group ? (
          <ol id={id} start={position} className="tch-steps__members" aria-label={line.text}>
            {members.map((member) => <MemberLine key={member.seq} view={member} />)}
          </ol>
        ) : <StepDetail id={id} part={first.part} state={first.state} />}
      </div>
    </li>
  );
}

function MemberLine({ view }: { view: StepView }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  // Under `Ran 4 commands`, "Ran a shell command" four times says nothing:
  // the command is the line.
  const command = commandLabel(view);
  return (
    <li value={view.position} data-testid="chat-step-member">
      <StepRow open={open} onToggle={() => setOpen((v) => !v)} controls={id}
        text={command ?? view.words.done} detail={command ? null : view.words.detail}
        codeText={command !== null && view.words.detail === null} />
      {open ? <StepDetail id={id} part={view.part} state={view.state} /> : null}
    </li>
  );
}

/** The pressable words. The button is the sentence alone, so its name stays
 *  `Read 3 files`; CSS stretches its hit area over the whole row. */
function StepRow({ open, onToggle, controls, text, detail, code = false, codeText = false }: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  text: string;
  detail: string | null;
  code?: boolean;
  codeText?: boolean;
}) {
  const detailId = useId();
  return (
    <div className="tch-steps__row">
      <button type="button" className="tch-steps__toggle" aria-expanded={open}
        aria-controls={open ? controls : undefined} aria-describedby={detail ? detailId : undefined} onClick={onToggle}>
        {codeText ? <code>{text}</code> : text}
      </button>
      {detail ? (
        <span id={detailId} className="tch-steps__detail">{code ? <code>{detail}</code> : detail}</span>
      ) : null}
      <Chevron />
    </div>
  );
}

/**
 * `Thought  The build is fine.` — the agent's reasoning: its first sentence,
 * opening in place to the verbatim text (D15 §4). A button, not a `<details>`:
 * that shape is banned among the step lines.
 */
function ThoughtLine({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="tch-steps__line tch-steps__line--thought" data-testid="chat-step-thought">
      <span className="tch-steps__icon" aria-hidden>·</span>
      <div className="tch-steps__action">
        <StepRow open={open} onToggle={() => setOpen((v) => !v)} controls={id}
          text="Thought" detail={open ? null : thoughtPreview(text) || null} />
        {/* pre-wrap, not markdown: reasoning is quoted verbatim. */}
        {open ? <p id={id} className="tch-steps__thought">{text}</p> : null}
      </div>
    </li>
  );
}

/**
 * `✕ Resuming a session failed 8 times: team member not found · The agent
 * retried` — the durable record of a run's failed steps, drawn with its
 * outcomes above the step block (D13). It stays when the turn folds (R5:
 * no failure is ever hidden); identical failures fold into one line with a
 * count (R6).
 */
export function StepErrorLine({ view, count = 1, retried = view.retried }: {
  view: StepView;
  count?: number;
  retried?: boolean;
}) {
  return (
    <div className="tch-errline" data-testid="chat-step-errline">
      <span aria-hidden>✕ </span>
      {`${view.words.active} failed`}
      {count > 1 ? ` ${count} times` : ''}
      {view.reason ? `: ${view.reason}` : ''}
      {retried ? ' · The agent retried' : ''}
    </div>
  );
}
