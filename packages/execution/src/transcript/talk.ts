// @tm8/execution — the talk between an agent and its helpers, out of the record that the agent's tool keeps.
//
// Claude Code writes what the agent of a session does into `<session>.jsonl`, and what each helper does into
// `<session>/subagents/agent-<id>.jsonl`, with a small `agent-<id>.meta.json` beside it. Four kinds of lines carry talk:
//
//   a call of `Agent`          the brief a helper starts with. Its result names the helper, and holds the report when the
//                              agent waited for it
//   a call of `SendMessage`    a message: from the agent to a helper, back, or between helpers. Its result says when nobody has
//                              the name it was sent to. "Queued for delivery" is all it says otherwise, and that is not arrived
//   <task-notification>        the report of a helper that ran in the background, in the record of the one who got it
//   a line with an `origin`    a message as its receiver got it. Only this proves that it arrived
//
// NOT READ: tool calls and their results, thinking, the talk with the person, what was summed up when the conversation grew too
// long, which holds old messages once more, and the queue of the session: every report waits in it, whoever it is for.
//
// READING COSTS NEXT TO NOTHING, on purpose: a record can have 150 MB and a line two of them. A file is read from where the last
// read ended, a small part at a time. The bytes are searched for the marks below, and only a line that has one is parsed.
//
// EVERYTHING LEAVES HERE CLEAN: without tokens of known shapes, no longer than tm8 keeps, and storable, also what is odd: a time
// that is none, a name of a call nobody expects. So no caller can forget, and one odd line spoils nothing around it.
//
// The shapes are those of 2.1.322, read off a record and out of the program in December 2026. Codex has helpers too; nobody here
// has used one, so its record is not read.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { TALK_TEXT_MAX } from '@tm8/contract';
import { REDACTION_MARKER, SECRET_TOKEN_SOURCE } from '../spawn/secret-redaction.js';

/** `null`: the agent of the session itself. Otherwise the id of a helper, as the record has it. */
export type TalkWho = string | null;

/** A text that can be stored. `chars`: how long it was. `hidden`: how many tokens were taken out of it. */
export interface TalkText {
  readonly text: string;
  readonly chars: number;
  readonly cut: boolean;
  readonly hidden: number;
}

export type TalkFact =
  /** A helper is started. `key` is the call, here as in a message, and the `answer` to it names the helper. */
  | { readonly fact: 'brief'; readonly key: string; readonly at: string; readonly from: TalkWho; readonly name: TalkText | null; readonly text: TalkText }
  /** `to`: `main`, an id, or a name. The `answer` says whose. */
  | { readonly fact: 'message'; readonly key: string; readonly at: string; readonly from: TalkWho; readonly to: TalkText; readonly summary: TalkText | null; readonly text: TalkText }
  /** The same report has the same key wherever it stands. */
  | { readonly fact: 'report'; readonly key: string; readonly at: string; readonly from: string; readonly to: TalkWho; readonly text: TalkText }
  /** What the tool answered to a call: the helper it meant, or `refused`: nobody has that name. */
  | { readonly fact: 'answer'; readonly call: string; readonly helper: string | null; readonly refused: boolean }
  /** `to` has got a message. `text`: how it begins there, perhaps with words of the tool before it. */
  | { readonly fact: 'receipt'; readonly at: string; readonly to: TalkWho; readonly text: string };

/** What the last lines say about the one whose record it is. */
export interface TalkSign {
  /** The time of the last line: a step it took, or an answer it got. */
  readonly at: string;
  /** Whether that left it in the middle of a step. Null: these lines do not say. */
  readonly inStep: boolean | null;
  readonly effort: string | null;
  readonly step: { readonly words: string; readonly at: string } | null;
}

export interface TalkRead {
  /** Where to read on: behind the last whole line. */
  readonly end: number;
  readonly facts: TalkFact[];
  /**
   * The model that gave the first answer in this part, and each other one from its first answer on. It stands in every answer.
   * The meta file has a model too, and that one is the same for everybody.
   */
  readonly models: TalkModelSince[];
  /** Null: there was nothing new, or nothing with a time. */
  readonly sign: TalkSign | null;
}

export interface TalkModelSince { readonly at: string; readonly model: string }

export interface ReadTalkOptions {
  /** `end` of the read before. A file that is shorter than this is another one, and is read from its beginning. */
  readonly start?: number;
  /** Stop at the end of a line once so many bytes are read. Without it, at the end of the file. */
  readonly most?: number;
  /** Called after each part, with the milliseconds that were spent on it, before the next one is read. */
  readonly rest?: (busyMs: number) => Promise<void>;
}

/** What is read and looked through at once. The server answers nobody meanwhile, so it is a millisecond's work and not ten. */
const PART = 256 * 1024;
/** No message is as long as this. A line that is, is stepped over, so that it is never held in memory. */
const LINE_MAX = 8 * 1024 * 1024;
const NEW_LINE = 0x0a;

const MARKS = [
  '"name":"Agent"', '"name":"SendMessage"', '<task-notification>', '"kind":"coordinator"', '"kind":"peer"',
  // The results: a helper runs in the background, was waited for, was found by its name, or nobody has that name.
  '"async_launched"', '"totalToolUseCount":', '"pin":{"id":', '"success":false',
].map((mark) => Buffer.from(mark));
const MODEL = Buffer.from('"message":{"model":"');
/** The tool keeps a copy of each request to the model, with every call in it once more. */
const COPY = Buffer.from('{"type":"api-request');

export async function readTalk(path: string, who: TalkWho, options: ReadTalkOptions = {}): Promise<TalkRead> {
  const { handle, size } = await openFile(path);
  try {
    const start = (options.start ?? 0) > size ? 0 : options.start ?? 0;
    const most = options.most ?? Number.POSITIVE_INFINITY;
    const facts: TalkFact[] = []; const models: TalkModelSince[] = [];
    const take = (lines: Buffer): void => { search(lines, who, facts); modelsIn(lines, models); };
    let done = start; // Behind the last whole line.
    let read = start;
    // What was read of a line that is not whole yet, in pieces: a long one is put together once, and not again with each part.
    let held: Buffer[] = []; let heldBytes = 0;
    const hold = (pieces: Buffer[]): void => { held = pieces; heldBytes = pieces.reduce((n, piece) => n + piece.length, 0); };
    let skipping = false; // In the middle of a line that is too long.
    while (read < size && done - start < most) {
      const part = Buffer.allocUnsafe(Math.min(PART, size - read));
      const { bytesRead } = await handle.read(part, 0, part.length, read);
      if (bytesRead === 0) break;
      const began = performance.now();
      read += bytesRead;
      let fresh = part.subarray(0, bytesRead);
      if (skipping) {
        const over = fresh.indexOf(NEW_LINE);
        done = over < 0 ? read : read - bytesRead + over + 1;
        fresh = over < 0 ? fresh.subarray(0, 0) : fresh.subarray(over + 1);
        skipping = over < 0;
      }
      const last = fresh.lastIndexOf(NEW_LINE);
      if (last < 0) {
        hold([...held, fresh]);
      } else {
        take(heldBytes === 0 ? fresh.subarray(0, last) : Buffer.concat([...held, fresh.subarray(0, last)]));
        hold([fresh.subarray(last + 1)]);
        done = read - heldBytes;
      }
      if (heldBytes > LINE_MAX) { hold([]); done = read; skipping = true; }
      if (options.rest) await options.rest(performance.now() - began);
    }
    // The last line is whole when it closes, also without a line break behind it.
    const tail = Buffer.concat(held);
    if (read === size && tail.at(-1) === 0x7d && parse(tail) !== null) {
      take(tail);
      done = size;
    }
    return { end: done, facts, models, sign: done > start ? await signOf(handle, start, done) : null };
  } finally {
    await handle.close();
  }
}

/* ------------------------------------------------------------- the lines */

type Line = Record<string, unknown>;
const lineOf = (v: unknown): Line | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Line : null);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
/** One word such as the name of a model, `claude-opus-5-6[1m]`. What looks different is none. */
const wordOf = (v: unknown, most: number): string | null => (typeof v === 'string' && v.length <= most && /^[\w.:@/[\]+-]+$/.test(v) ? v : null);
/** The id of a helper, as it stands in the name of its file. */
const idOf = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v) ? v : null);
const listOf = (v: unknown): Line[] => (Array.isArray(v) ? v.map(lineOf).filter((x): x is Line => x !== null) : []);

function parse(line: Buffer): Line | null {
  try {
    return lineOf(JSON.parse(line.toString('utf8')));
  } catch {
    return null;
  }
}

/** Goes from mark to mark, and parses the line around each. */
function search(lines: Buffer, who: TalkWho, facts: TalkFact[]): void {
  const next = MARKS.map((mark) => lines.indexOf(mark));
  for (;;) {
    let hit = -1;
    for (const at of next) if (at >= 0 && (hit < 0 || at < hit)) hit = at;
    if (hit < 0) return;
    const from = lines.lastIndexOf(NEW_LINE, hit) + 1;
    const over = lines.indexOf(NEW_LINE, hit);
    const to = over < 0 ? lines.length : over;
    if (lines.compare(COPY, 0, COPY.length, from, Math.min(from + COPY.length, to)) !== 0) {
      const line = parse(lines.subarray(from, to));
      if (line !== null) facts.push(...factsOf(line, who));
    }
    MARKS.forEach((mark, i) => { if (next[i]! >= 0 && next[i]! < to) next[i] = lines.indexOf(mark, to); });
  }
}

/** Every answer begins with its model, and only the line of one that is not the last one is parsed. */
function modelsIn(lines: Buffer, models: TalkModelSince[]): void {
  let known = Buffer.from(models.at(-1)?.model ?? '');
  for (let hit = lines.indexOf(MODEL); hit >= 0; hit = lines.indexOf(MODEL, hit + MODEL.length)) {
    const from = hit + MODEL.length; const to = lines.indexOf('"', from);
    if (to < 0) return;
    if (known.length > 0 && lines.compare(known, 0, known.length, from, to) === 0) continue;
    const over = lines.indexOf(NEW_LINE, hit);
    const line = parse(lines.subarray(lines.lastIndexOf(NEW_LINE, hit) + 1, over < 0 ? lines.length : over));
    const at = line === null ? null : timeOf(line); const model = line?.type === 'assistant' ? modelOf(line) : null;
    if (at === null || model === null) continue;
    models.push({ at, model });
    known = Buffer.from(model);
  }
}
/** `<synthetic>` stands where the tool answered by itself. */
const modelOf = (line: Line): string | null => wordOf(lineOf(line.message)?.model, 200);

function factsOf(line: Line, who: TalkWho): TalkFact[] {
  const at = timeOf(line);
  if (at === null || line.isCompactSummary === true) return [];
  const message = lineOf(line.message);
  switch (line.type) {
    case 'assistant': return listOf(message?.content).flatMap((block) => callOf(block, at, who));
    case 'user': return userLine(line, message, at, who);
    case 'attachment': {
      const attachment = lineOf(line.attachment); const origin = lineOf(attachment?.origin); const text = textOf(attachment?.prompt);
      return origin?.kind === 'task-notification' || attachment?.commandMode === 'task-notification' ? reportsIn(text, at, who, true) : receiptOf(origin, text, at, who);
    }
    default: return [];
  }
}

function callOf(block: Line, at: string, who: TalkWho): TalkFact[] {
  const input = lineOf(block.input); const key = keyOf(block.id);
  if (block.type !== 'tool_use' || input === null || key === null) return [];
  if (block.name === 'Agent') {
    const text = textOf(input.prompt);
    return text === null ? [] : [{ fact: 'brief', key, at, from: who, name: short(input.description), text: cleanTalkText(text) }];
  }
  if (block.name === 'SendMessage') {
    // What is no text is a sign between the tools of a team, and nobody said it.
    const text = textOf(input.message); const to = short(input.to);
    return text === null || to === null ? [] : [{ fact: 'message', key, at, from: who, to, summary: short(input.summary, 500), text: cleanTalkText(text) }];
  }
  return [];
}

function userLine(line: Line, message: Line | null, at: string, who: TalkWho): TalkFact[] {
  const result = lineOf(line.toolUseResult);
  const call = keyOf(listOf(message?.content).find((block) => block.type === 'tool_result')?.tool_use_id);
  if (result !== null && call !== null) return answerOf(result, call, at, who);
  const text = typeof message?.content === 'string'
    ? message.content : listOf(message?.content).filter((block) => block.type === 'text').map((block) => String(block.text ?? '')).join('\n');
  const origin = lineOf(line.origin);
  if (origin?.kind === 'coordinator' || origin?.kind === 'peer') return receiptOf(origin, text, at, who);
  // A person can write or paste anything. What the harness says, it signs.
  return origin === null || origin.kind === 'task-notification' ? reportsIn(text, at, who, origin !== null) : [];
}

function answerOf(result: Line, call: string, at: string, who: TalkWho): TalkFact[] {
  const helper = idOf(result.agentId);
  if (helper !== null && result.status === 'async_launched') return [{ fact: 'answer', call, helper, refused: false }];
  if (helper !== null && result.status === 'completed') {
    // The harness puts words of its own before and behind the report, and says how many.
    const blocks = listOf(result.content); const many = (v: unknown): number => (typeof v === 'number' ? v : 0);
    const own = blocks.slice(many(result.harnessNoteCount), blocks.length - many(result.harnessTailCount));
    const text = textOf(result.handbackReport) ?? textOf(own.map((block) => String(block.text ?? '')).join('\n'));
    return [{ fact: 'answer', call, helper, refused: false }, ...(text === null ? [] : [reportOf(helper, who, call, text, at)])];
  }
  if (result.success === false) return [{ fact: 'answer', call, helper: null, refused: true }];
  const pinned = idOf(lineOf(result.pin)?.id);
  return result.success === true && pinned !== null ? [{ fact: 'answer', call, helper: pinned, refused: false }] : [];
}

/** Each ends where the next one begins, or where the text does: a report can quote one. */
const NOTE = /<task-notification>([\s\S]*?)<\/task-notification>(?=\s*(?:<task-notification>|$))/g;
const [BEGINS, ENDS] = ['<task-notification>', '</task-notification>'] as const;
/** `signed`: by the harness, which can have a few words of its own before and behind them. */
function reportsIn(text: string | null, at: string, who: TalkWho, signed: boolean): TalkFact[] {
  const from = text?.indexOf(BEGINS) ?? -1;
  if (text === null || from < 0 || (!signed && text.slice(0, from).trim() !== '')) return [];
  return [...text.slice(from, signed ? text.lastIndexOf(ENDS) + ENDS.length : undefined).matchAll(NOTE)].flatMap(([, note]) => {
    const head = note!.split('<result>', 1)[0]!;
    const helper = idOf(/<task-id>([^<]+)<\/task-id>/.exec(head)?.[1]);
    const report = textOf(/<result>([\s\S]*)<\/result>/.exec(note!)?.[1]?.trim());
    // A command that ran in the background has no result.
    if (helper === null || report === null) return [];
    return [reportOf(helper, who, /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(head)?.[1] ?? '', report, at)];
  });
}

/** One run of a helper can report more than once, and two runs in the same words. */
function reportOf(helper: string, to: TalkWho, call: string, text: string, at: string): TalkFact {
  const key = `report_${createHash('sha256').update(`${helper}\n${call}\n${text.trim()}`).digest('hex').slice(0, 32)}`;
  return { fact: 'report', key, at, from: helper, to, text: cleanTalkText(text.trim()) };
}

/** Of a message, the beginning is enough to know it by. */
const RECEIPT_CHARS = 1_000;
function receiptOf(origin: Line | null, text: string | null, at: string, who: TalkWho): TalkFact[] {
  if (origin?.kind !== 'coordinator' && origin?.kind !== 'peer') return [];
  const got = textOf(origin.body) ?? text;
  return got === null ? [] : [{ fact: 'receipt', at, to: who, text: cleanTalkText(got, RECEIPT_CHARS).text }];
}

/** Null: no time at which anything can have been said. */
function timeOf(line: Line): string | null {
  const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : Number.NaN;
  return at >= Date.UTC(2020) && at < Date.now() + 86_400_000 ? new Date(at).toISOString() : null;
}

/** What a call is known by. One that looks like none of the tool's gets a name of its own, always the same. */
function keyOf(id: unknown): string | null {
  const key = textOf(id);
  return key === null || /^[A-Za-z0-9_.:-]{1,200}$/.test(key) ? key : `call_${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}

/* ------------------------------------------------------------- the texts */

const count = (text: string, part: string): number => text.split(part).length - 1;

/** One half of a character that takes two. The database does not store it, and no zero character either. */
const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * The tokens tm8 knows, and its own in full: behind the dot stands the secret of a login. Where another tool took out only the first
 * half of one, the second half goes too. 489 refuses the same (`talk_has_token`), so the two change together.
 */
const TOKEN = new RegExp([
  // At the edge of a word, or behind a character that is written as several: `\n` in a quoted answer, `%3D` in an address.
  '(?:(?<![A-Za-z0-9_-])|(?<=\\\\[abfnrtv])|(?<=\\\\u[0-9A-Fa-f]{4})|(?<=%[0-9A-Fa-f]{2}))',
  `(?:tm8[a-z]+_[A-Za-z0-9_-]{20,}(?:\\.[A-Za-z0-9_-]+)*|${SECRET_TOKEN_SOURCE})`,
].join(''), 'g');
const REST = new RegExp(`${REDACTION_MARKER.replace(/[[\]]/g, '\\$&')}(?:\\.[A-Za-z0-9_-]{16,})+`, 'g');

/** Tokens go first, so that none is cut in half and passes for something else. Also for the messages that tm8 keeps itself, on their way out. */
export function cleanTalkText(raw: string, most = TALK_TEXT_MAX): TalkText {
  const whole = raw.replaceAll('\u0000', '').replace(HALF, '\ufffd').replace(TOKEN, REDACTION_MARKER).replace(REST, REDACTION_MARKER);
  const hidden = count(whole, REDACTION_MARKER) - count(raw, REDACTION_MARKER);
  if (whole.length <= most) return { text: whole, chars: raw.length, cut: false, hidden };
  let text = whole.slice(0, most).replace(HALF, '');
  // Not the beginning of the words that stand for a token either.
  for (let n = REDACTION_MARKER.length - 1; n > 0; n -= 1) {
    if (text.endsWith(REDACTION_MARKER.slice(0, n))) { text = text.slice(0, -n); break; }
  }
  return { text, chars: raw.length, cut: true, hidden };
}

/** A name or a line about something: one line, and not a long one. */
function short(raw: unknown, most = 200): TalkText | null {
  const text = textOf(raw);
  return text === null ? null : cleanTalkText(text.replace(/\s+/g, ' ').trim(), most);
}

/* ----------------------------------------------------------- the last sign */

const SIGN_BYTES = 256 * 1024;

/** Reads backwards from `to`, never before `from`, until it knows everything or there is nothing more to read. */
async function signOf(handle: FileHandle, from: number, to: number): Promise<TalkSign | null> {
  for (let bytes = SIGN_BYTES; ; bytes *= 4) {
    const begin = Math.max(from, to - bytes);
    const part = Buffer.allocUnsafe(to - begin);
    const { bytesRead } = await handle.read(part, 0, part.length, begin);
    const sign = signIn(part.subarray(0, bytesRead), begin === from);
    if (begin === from || bytes >= LINE_MAX || (sign !== null && sign.step !== null)) return sign;
  }
}

function signIn(lines: Buffer, whole: boolean): TalkSign | null {
  let at: string | null = null; let inStep: boolean | null = null; let effort: string | null = null; let step: TalkSign['step'] = null;
  let end = lines.length;
  while (end > 0 && (at === null || inStep === null || effort === null || step === null)) {
    const from = lines.lastIndexOf(NEW_LINE, end - 1) + 1;
    // The first line of a part begins somewhere in its middle.
    if (from === 0 && !whole) break;
    const line = parse(lines.subarray(from, end));
    end = from - 1;
    const time = line === null ? null : timeOf(line);
    if (line === null || time === null) continue;
    at ??= time;
    if (line.type === 'user') inStep ??= true;
    if (line.type !== 'assistant') continue;
    const message = lineOf(line.message);
    inStep ??= message?.stop_reason !== 'end_turn';
    effort ??= wordOf(line.effort, 40);
    const call = listOf(message?.content).filter((block) => block.type === 'tool_use' && typeof block.name === 'string').at(-1);
    if (step === null && call) step = { words: cleanTalkText(stepWords(call.name as string, lineOf(call.input) ?? {}), 200).text, at: time };
  }
  return at === null ? null : { at, inStep, effort, step };
}

/**
 * A step in plain words. An agent says itself what a command is for. Of the other tools the name of the file is enough, and
 * never what was searched for or written.
 */
function stepWords(tool: string, input: Line): string {
  const said = (v: unknown): string | null => textOf(v)?.replace(/\s+/g, ' ').trim() ?? null;
  const file = (verb: string): string => { const path = said(input.file_path) ?? said(input.notebook_path); return path === null ? `${verb} a file` : `${verb} ${basename(path)}`; };
  switch (tool) {
    case 'Agent': return ['Start a helper', said(input.description)].filter(Boolean).join(': ');
    case 'SendMessage': return said(input.summary) === null ? 'Write a message' : `Write: ${said(input.summary)}`;
    case 'Read': return file('Read');
    case 'Write': return file('Write');
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return file('Change');
    case 'Grep': case 'Glob': return 'Search the files';
    case 'WebSearch': return 'Search the web';
    case 'WebFetch': return 'Read a web page';
    default: {
      const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
      return said(input.description) ?? (server ? `Use ${server}: ${name!.replaceAll('_', ' ')}` : `Use ${tool}`);
    }
  }
}

/* ------------------------------------------------------------- the files */

export interface TalkFile {
  readonly who: TalkWho;
  readonly path: string;
  readonly size: number;
}

/** What the tool knows of a helper. */
export interface TalkMeta {
  readonly name: TalkText | null;
  /** The call that started it: the key of its brief. */
  readonly call: string | null;
  readonly effort: string | null;
  /** It has reported and waits for nothing. */
  readonly finished: boolean;
}

/** The record of a session, and then that of each of its helpers. None: there is no record at `path`. */
export async function listTalkFiles(path: string): Promise<TalkFile[]> {
  const own = await sizeOf(path);
  if (own === null) return [];
  const folder = join(path.replace(/\.jsonl$/, ''), 'subagents');
  // A folder can be a link as well as a file.
  const names = await lstat(folder).then((s) => (s.isDirectory() ? readdir(folder) : []), () => []);
  const files: TalkFile[] = [{ who: null, path, size: own }];
  for (const who of names.flatMap((name) => /^agent-([A-Za-z0-9_-]{1,80})\.jsonl$/.exec(name)?.[1] ?? []).sort()) {
    const file = join(folder, `agent-${who}.jsonl`);
    const size = await sizeOf(file);
    if (size !== null) files.push({ who, path: file, size });
  }
  return files;
}

/** Null: a plain file with something in it is not there. A link could lead to the record of somebody else. */
const sizeOf = (path: string): Promise<number | null> => lstat(path).then((s) => (s.isFile() ? s.size : null), () => null);
/** What is no plain file is as good as not there. Without `O_NONBLOCK` a pipe would hold this thread until somebody writes to it. */
async function openFile(path: string): Promise<{ handle: FileHandle; size: number }> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const s = await handle.stat().catch(async (error: unknown) => { await handle.close(); throw error; });
  if (s.isFile()) return { handle, size: s.size };
  await handle.close();
  throw Object.assign(new Error('this is no plain file'), { code: 'ENOENT' });
}

/** What the tool notes about a helper has a few hundred bytes. */
const META_MAX = 64 * 1024;

/** Null: it is not there, or it is being written at this moment. */
export async function readTalkMeta(file: TalkFile): Promise<TalkMeta | null> {
  try {
    const { handle, size } = await openFile(file.path.replace(/\.jsonl$/, '.meta.json'));
    try {
      const meta = size > META_MAX ? null : lineOf(JSON.parse(await handle.readFile('utf8')));
      return meta && { name: short(meta.description), call: keyOf(meta.toolUseId), effort: wordOf(meta.effort, 40), finished: meta.finished === true };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
