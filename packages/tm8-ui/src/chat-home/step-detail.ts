/**
 * WHAT ONE STEP SENT AND GOT BACK — the text behind a step line once a reader
 * opens it. Pure, and only ever run for an opened step: nothing here happens
 * while a turn streams past.
 *
 * A shell step is its command and its output, as a terminal shows them. Any
 * other step is its input and its result. Everything is masked
 * (`secret-mask.ts`) and bounded: one 2 MB result must not freeze the page.
 */
import { maskSecrets } from './secret-mask';
import type { ToolStepPart } from './turn-steps';

/** Characters drawn for one side of a call. */
export const DETAIL_LIMIT = 20_000;

export interface StepDetail {
  kind: 'command' | 'call';
  input: string;
  /** What `input` is written in, for its colours. */
  language: 'bash' | 'json' | null;
  /** Null: the call has not answered. Empty: it answered with nothing. */
  output: string | null;
  exitCode: number | null;
}

export function stepDetailOf(part: Pick<ToolStepPart, 'args' | 'result'>): StepDetail {
  const command = commandOf(part.args);
  const shell = command === null ? null : record(part.result);
  const exitCode = typeof shell?.exitCode === 'number' ? shell.exitCode : null;
  // Codex answers a command with { output, exitCode }; the output is the answer.
  const result = shell && 'output' in shell ? shell.output ?? '' : part.result;
  const lone = command === null ? loneText(part.args) : null;
  return {
    kind: command === null ? 'call' : 'command',
    input: bounded(command ?? lone ?? readable(part.args), 'start'),
    language: command !== null ? 'bash' : lone !== null ? null : 'json',
    // A command's end is where its error is; anything else is read from the top.
    output: part.result === undefined ? null : bounded(readable(result), command === null ? 'start' : 'end'),
    exitCode,
  };
}

/** The shell line a call ran, or null when it ran none. */
export function commandOf(args: unknown): string | null {
  const a = record(args);
  // Codex reports a file read or a search it did through the shell as that read.
  for (const value of [a?.command, a?.cmd]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Array.isArray(value) && value.length > 0 && value.every((word) => typeof word === 'string')) return value.join(' ');
  }
  return null;
}

/** The command's first line, for a step nobody described: masked and short. */
export function commandLine(args: unknown, max = 90): string | null {
  const command = commandOf(args);
  if (command === null) return null;
  const [first = '', ...rest] = maskSecrets(command.slice(0, 2_000)).split('\n');
  return first.length > max ? `${first.slice(0, max - 1)}…` : rest.length > 0 ? `${first} …` : first;
}

/** `{ file_path: '/a/b.ts' }` is one fact: show the fact, not the braces. */
function loneText(args: unknown): string | null {
  const values = Object.values(record(args) ?? {});
  return values.length === 1 && typeof values[0] === 'string' ? values[0] : null;
}

/** An answer as text, out of the blocks it travelled in, JSON laid out. */
function readable(value: unknown): string {
  const inner = record(value);
  const blocks = Array.isArray(value) ? value : Array.isArray(inner?.content) ? inner.content : null;
  const texts = blocks?.map((block) => record(block)?.text);
  const plain = texts && texts.length > 0 && texts.every((text) => typeof text === 'string') ? texts.join('\n\n') : value;
  if (plain === null || plain === undefined) return '';
  if (typeof plain !== 'string') return stringify(plain);
  const text = plain.trim();
  // Past this it is cut anyway, and laying it out would be the slow part.
  if (text.length <= DETAIL_LIMIT * 4 && /^[{[]/.test(text)) {
    try { return stringify(JSON.parse(text)); } catch { /* text that only starts like JSON */ }
  }
  return plain;
}

function stringify(value: unknown): string {
  try { return JSON.stringify(value, null, 2) ?? ''; } catch { return String(value); }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Masked BEFORE the final cut, on a wider slice, so no token is cut in half
 *  and left unrecognisable on screen. */
function bounded(text: string, keep: 'start' | 'end'): string {
  const wide = DETAIL_LIMIT * 2;
  const slice = text.length <= wide ? text : keep === 'start' ? text.slice(0, wide) : text.slice(-wide);
  const clean = maskSecrets(slice.replace(ANSI, '')).replace(/\s+$/, '');
  if (clean.length <= DETAIL_LIMIT && slice.length === text.length) return clean;
  const shown = keep === 'start' ? clean.slice(0, DETAIL_LIMIT) : clean.slice(-DETAIL_LIMIT);
  const more = `… ${(text.length - shown.length).toLocaleString('en-US')} more characters`;
  return keep === 'start' ? `${shown}\n${more}` : `${more}\n${shown}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
