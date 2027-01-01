/**
 * THE STEP LIST'S MODEL — a turn cut into RUNS, a run cut into LINES. Pure.
 *
 * A real turn interleaves: the agent narrates, calls three tools, narrates
 * again, calls five more (measured live: text between nearly every batch). So
 * the step list is per RUN, not per turn (advisor D15): each maximal stretch of
 * consecutive tool calls and thinking, between the content around it (text, an
 * explain card, a turn error), is one list, in `seq` order. The live step is
 * therefore always the last thing on screen, never stranded above newer text.
 *
 * Inside a run, lines fold for scanning (D15 §4): consecutive SETTLED steps of
 * one read-class category, or shell commands, become one counted line — `Read
 * 12 files`, `Ran 8 commands`. A write the turn receipt draws is not a line
 * at all (D15's one-line-per-write reversed by the receipt ruling, proposal
 * 01a14a8d): its row IS its step, so `omit` leaves it out; the header still
 * counts it. A running, failed or stopped step always stands alone. Consecutive thinking parts fold into one quiet `Thought` line,
 * which is not a step and does not count.
 */
import { explanationToolName } from './explanation-tools';
import { commandLine } from './step-detail';
import type { ProjectedTurnPart } from './turn-model';
import {
  describeToolStep,
  groupDone,
  toolStepError,
  toolStepState,
  type StepLabels,
  type ToolStepPart,
  type ToolStepState,
  type ToolStepWords,
} from './turn-steps';
import { bareToolName, operationOf } from './write-classifier';

export type RunItem =
  | { kind: 'thinking'; seq: number; text: string }
  | { kind: 'step'; part: ToolStepPart };

export type TurnSegment =
  | { kind: 'part'; part: ProjectedTurnPart }
  | { kind: 'run'; key: string; items: readonly RunItem[] };

/**
 * A tool call that is a STEP: every call except the `explain_*` family, whose
 * payload IS the content (a diagram, a code excerpt) and keeps its card. The
 * doc / artifact create card is retired (D17): those creates are steps, and
 * their outcome is the ledger's create card like any other creation.
 */
export function isStepTool(part: ProjectedTurnPart): part is ToolStepPart {
  return part.kind === 'tool' && !explanationToolName(part.name);
}

/** Cut a projected turn into content parts and step runs, in `seq` order. */
export function segmentTurn(projected: readonly ProjectedTurnPart[]): TurnSegment[] {
  const out: TurnSegment[] = [];
  let run: RunItem[] = [];
  const flush = (): void => {
    if (run.some((item) => item.kind === 'step')) {
      out.push({ kind: 'run', key: `run:${itemSeq(run[0]!)}`, items: run });
    } else {
      // Thinking with no step beside it stays the standalone disclosure it
      // always was — there is no list for it to be a line of.
      for (const item of run) {
        if (item.kind === 'thinking') {
          out.push({ kind: 'part', part: { kind: 'thinking', seq: item.seq, text: item.text } });
        }
      }
    }
    run = [];
  };
  for (const part of projected) {
    if (part.kind === 'thinking') {
      run.push({ kind: 'thinking', seq: part.seq, text: part.text });
    } else if (isStepTool(part)) {
      run.push({ kind: 'step', part });
    } else {
      flush();
      out.push({ kind: 'part', part });
    }
  }
  flush();
  return out;
}

/** One tool call as the step list shows it. */
export interface StepView {
  position: number;
  seq: number;
  /** The call itself, read only when a reader opens the step. */
  part: ToolStepPart;
  state: ToolStepState;
  words: ToolStepWords;
  /** A failed step's one-line reason (`Exit code 1`), else null. */
  reason: string | null;
  /** A LATER call with the same operation and target succeeded (D13). */
  retried: boolean;
}

/** What tells one shell step from the next: the agent's own description, or
 *  the command's first line when it gave none. Null for any other step. */
export function commandLabel(view: StepView): string | null {
  return SHELL.has(view.words.category) ? view.words.detail ?? commandLine(view.part.args) : null;
}
const SHELL: ReadonlySet<string> = new Set(['command', 'python', 'test', 'build', 'git']);

/**
 * Every step of a turn, keyed by seq. `endSeq` is the turn's last terminal
 * record (`turnEndSeq`): a call that began before it can no longer be
 * running. `settled` is the host saying the whole turn is over.
 */
export function buildStepViews(
  steps: readonly ToolStepPart[],
  options: { settled: boolean; endSeq: number; labels?: StepLabels | undefined },
): ReadonlyMap<number, StepView> {
  const views = new Map<number, StepView>();
  const signatures = steps.map(signature);
  const lastSuccess = new Map<string, number>();
  steps.forEach((part, i) => {
    const key = signatures[i];
    if (key && toolStepState(part, true) === 'completed') lastSuccess.set(key, i);
  });
  steps.forEach((part, index) => {
    const state = toolStepState(part, options.settled || part.seq < options.endSeq);
    const own = signatures[index];
    // FAILS CLOSED: a call whose target cannot be named never claims a retry.
    // "The agent retried" over a different target would hide a real failure.
    const retried = state === 'error' && own != null && (lastSuccess.get(own) ?? -1) > index;
    views.set(part.seq, {
      position: index + 1,
      seq: part.seq,
      part,
      state,
      words: describeToolStep(part.name, part.args, part.result, options.labels),
      reason: state === 'error' ? toolStepError(part.result) : null,
      retried,
    });
  });
  return views;
}

/**
 * "Same operation and target" (D13): the tool, its operation, and what it
 * acted on — or NULL when the call names no target, which never matches.
 * A create's target is the thing it tried to make (kind + title); a search's
 * is what it searched for.
 */
function signature(part: ToolStepPart): string | null {
  const args = record(part.args);
  const params = record(args?.params);
  const body = record(args?.body);
  const operation = operationOf(part.args);
  const created =
    operation === 'entities.create' && str(body?.title) ? `${str(body?.kind) ?? ''}:${str(body?.title)}` : null;
  const target =
    str(params?.id) ??
    str(args?.docId) ??
    created ??
    str(args?.file_path) ??
    str(args?.path) ??
    str(args?.command) ??
    str(args?.url) ??
    str(args?.pattern) ??
    str(args?.query) ??
    (operation === null ? str(args?.title) : null);
  if (target === null) return null;
  /* A SEARCH IS WHAT IT LOOKED FOR, NOT ONLY WHERE. Grep and Glob name a
     `path` AND a `pattern`, and `path` wins the chain above — so a failed
     search and a later one for a DIFFERENT pattern in the same place matched,
     and the failure read as retried. Folding the sought term in only ever
     splits signatures, so it can never invent a retry. */
  const sought = str(args?.pattern) ?? str(args?.query);
  const searched = sought !== null && sought !== target ? `|${sought}` : '';
  return `${bareToolName(part.name)}|${operation ?? ''}|${target}${searched}`;
}

export type StepLine =
  | {
      kind: 'step';
      /** Keyed by the LAST step it holds: when a running call settles and
       *  folds into the line above, its own node survives (D7: a result
       *  resolves its call in place) and the older node is the one removed. */
      key: string;
      state: ToolStepState;
      /** Steps folded into this line. */
      count: number;
      position: number;
      /** Every step this line stands for, in order; one for a single step. */
      members: readonly StepView[];
      text: string;
      detail: string | null;
      /** The detail is a raw command, drawn as code. */
      code: boolean;
    }
  | { kind: 'thought'; key: string; text: string };

export function buildStepLines(
  items: readonly RunItem[],
  views: ReadonlyMap<number, StepView>,
  omit?: ReadonlySet<number>,
): StepLine[] {
  const lines: StepLine[] = [];
  let group: StepView[] = [];
  const flush = (): void => {
    if (group.length === 0) return;
    const last = group[group.length - 1]!;
    lines.push({
      kind: 'step',
      key: `s${group[0]!.seq}`,
      position: group[0]!.position,
      members: group,
      state: 'completed',
      count: group.length,
      text: groupDone(group.map((view) => view.words)),
      detail: group.length === 1 ? last.words.detail ?? commandLabel(last) : groupPreview(group),
      code: group.length === 1 && last.words.detail === null && commandLabel(last) !== null,
    });
    group = [];
  };
  for (const item of items) {
    if (item.kind === 'thinking') {
      flush();
      const previous = lines[lines.length - 1];
      if (previous?.kind === 'thought') {
        lines[lines.length - 1] = { ...previous, text: `${previous.text}\n\n${item.text}` };
      } else {
        lines.push({ kind: 'thought', key: `t${item.seq}`, text: item.text });
      }
      continue;
    }
    const view = views.get(item.part.seq);
    if (!view || omit?.has(item.part.seq)) continue;
    if (view.state === 'completed' && view.words.merges) {
      if (group.length > 0 && group[0]!.words.category !== view.words.category) flush();
      group.push(view);
      continue;
    }
    flush();
    lines.push(singleLine(view));
  }
  flush();
  return lines;
}

function singleLine(view: StepView): StepLine {
  const { words, state } = view;
  const text =
    state === 'running'
      ? `${words.active}…`
      : state === 'error'
        ? `${words.active} failed`
        : state === 'stopped'
          ? `Stopped while ${lowerFirst(words.active)}`
          : words.done;
  return {
    kind: 'step',
    key: `s${view.seq}`,
    state,
    count: 1,
    position: view.position,
    members: [view],
    text,
    detail: state === 'error' ? view.reason : words.detail ?? commandLabel(view),
    code: state !== 'error' && words.detail === null && commandLabel(view) !== null,
  };
}

/** How many of a group's steps its line names before `+N`. */
const PREVIEW_ITEMS = 2;

/**
 * `Ran 4 commands` says how many, not which. The first ones are named beside
 * it, `Check the release, List sessions +2`, so a reader can tell two groups
 * apart without opening either.
 */
function groupPreview(group: readonly StepView[]): string | null {
  const names = [...new Set(group.flatMap((view) => stepName(view) ?? []))];
  if (names.length === 0) return null;
  const more = names.length - PREVIEW_ITEMS;
  return `${names.slice(0, PREVIEW_ITEMS).join(', ')}${more > 0 ? ` +${more}` : ''}`;
}

/** The one thing a step acted on: a command, a file, a title, a search. */
function stepName(view: StepView): string | null {
  const command = commandLabel(view);
  if (command) return command.length > 48 ? `${command.slice(0, 47)}…` : command;
  if (view.words.detail) return view.words.detail;
  const { done, category } = view.words;
  if (category === 'file-read') return done === 'Read a file' ? null : done.replace(/^Read /, '');
  return /“.+”/.exec(done)?.[0] ?? null;
}

/** A thought's first sentence, without its markdown marks. */
export function thoughtPreview(text: string, max = 100): string {
  const line = text.split('\n').map((l) => l.replace(/[*_`#>]+/g, '').trim()).find(Boolean) ?? '';
  const sentence = /^.{12,}?[.!?](?=\s)/.exec(line)?.[0] ?? line;
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

export interface RunSummary {
  /** Tool calls in the run. Thinking is not a step. */
  steps: number;
  failed: number;
  /** Failed writes a later call fixed — counted here, never drawn (D13). */
  retried: number;
  running: boolean;
  /** `read 12 files, ran 8 commands` — the top two verb groups (D15 §1). */
  groups: string;
}

export function summarizeRun(
  items: readonly RunItem[],
  views: ReadonlyMap<number, StepView>,
  receipt: {
    /** Failed calls the receipt folded as retried: `· N retried`, not failed. */
    retried?: ReadonlySet<number> | undefined;
    /** Calls the receipt draws: counted as steps, never named in the groups
     *  (the receipt already says them). */
    drawn?: ReadonlySet<number> | undefined;
    /** The turn draws its own `Read 3 tasks` line, so the groups leave those
     *  reads out: one fact, said once. */
    readsSaid?: boolean | undefined;
  } = {},
): RunSummary {
  const byCategory = new Map<string, ToolStepWords[]>();
  let steps = 0;
  let failed = 0;
  let retried = 0;
  let running = false;
  for (const item of items) {
    if (item.kind !== 'step') continue;
    const view = views.get(item.part.seq);
    if (!view) continue;
    steps += 1;
    if (view.state === 'error') {
      if (receipt.retried?.has(view.seq)) retried += 1;
      else failed += 1;
    }
    if (view.state === 'running') { running = true; continue; }
    if (receipt.drawn?.has(view.seq)) continue;
    if (receipt.readsSaid && view.words.entities?.length) continue;
    const bucket = byCategory.get(view.words.category);
    if (bucket) bucket.push(view.words);
    else byCategory.set(view.words.category, [view.words]);
  }
  // Largest first; a tie keeps first appearance (Map order, stable sort).
  const groups = [...byCategory.values()]
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .map((words) => lowerFirst(groupDone(words)))
    .join(', ');
  return { steps, failed, retried, running, groups };
}

/** Steps held by lines — what an "earlier steps" button is counting. */
export function stepsIn(lines: readonly StepLine[]): number {
  return lines.reduce((sum, line) => sum + (line.kind === 'step' ? line.count : 0), 0);
}

function itemSeq(item: RunItem): number {
  return item.kind === 'thinking' ? item.seq : item.part.seq;
}

function lowerFirst(text: string): string {
  return text.length > 0 ? `${text[0]!.toLowerCase()}${text.slice(1)}` : text;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Failures that share their words and reason, folded to one errline with a
 *  count (R6): eight identical `Resuming a session failed` make ONE line. */
export interface FailureGroup {
  first: StepView;
  count: number;
  /** Every failure in the group was retried on its own target (D13). */
  retried: boolean;
}

export function foldFailures(failed: readonly StepView[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const view of failed) {
    const key = `${view.words.active}\u0000${view.reason ?? ''}`;
    const group = groups.get(key);
    if (group) {
      group.count += 1;
      group.retried = group.retried && view.retried;
    } else {
      groups.set(key, { first: view, count: 1, retried: view.retried });
    }
  }
  return [...groups.values()];
}
