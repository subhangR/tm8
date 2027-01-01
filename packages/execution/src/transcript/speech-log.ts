// @tm8/execution — what was said in one transcript file, kept while somebody
// is interested in it.
//
// WHY IT IS KEPT. A page is a number of MESSAGES, and a transcript is mostly
// not messages: one tool result has up to a megabyte, and Claude Code also
// files the requests it sends, up to 4.5 MB each (measured on 2.1.319). In 14
// sessions of three days the way back from one message to the one before it was
// 300 KB at the median and 13 MB at the most. So the end of the file says
// nothing about how much was said, and finding the last 20 messages can mean
// reading all of it. That is done once. After that only what was added is read,
// so a session can be looked at several times a second.
//
// POSITIONS. A transcript is append-only, so the byte at which a record begins
// names it forever. `end` is the position behind the last whole record. A
// record that is still being written is left alone until it is whole: a line
// break behind it, or JSON that parses, which half an object never does.
//
// ANOTHER FILE. One with another inode, or shorter than what was read of it,
// is not the file from before, and is read from scratch.
import { stat } from 'node:fs/promises';

import type { SessionTranscriptEntry } from '@tm8/contract';

import { normalizeAntigravityLine } from './antigravity-transcript.js';
import { openConversation, type ConversationFile } from './conversation-file.js';
import { isRepeat, speechOf, type Speech } from './speech.js';

const NEW_LINE = 0x0a;
const STEP_BYTES = 1024 * 1024;
/** So far back one request goes for the messages it wants. What it did not reach, the next request does. */
export const REACH_BYTES = 64 * 1024 * 1024;
/** A compressed file is unpacked for this much around the place that is read. */
const UNPACKED_BYTES = 8 * 1024 * 1024;
/** How the requests begin that Claude Code files beside the conversation. They are a third of it and never speech. */
const REQUEST = Buffer.from('{"type":"api-request');
/** So many messages of one file are kept. The ones before can be read again. */
const KEPT = 1_000;
/** So many files. */
const FILES = 64;

/** A message, and where its record stands. */
export interface PlacedSpeech extends Speech {
  /** Where its record begins. */
  readonly pos: number;
  /** Which message of that record it is. */
  readonly nth: number;
}

export const entryOf = (said: PlacedSpeech, maxChars: number): SessionTranscriptEntry => {
  const cut = maxChars > 0 && said.text.length > maxChars;
  return { at: said.at, source: said.source, text: cut ? said.text.slice(0, maxChars) : said.text, truncated: cut, id: `${said.pos}.${said.nth}` };
};

/** The records in `bytes`, which begins at a record. `whole`: how far they go. */
function recordsIn(bytes: Buffer, from: number): { said: PlacedSpeech[]; whole: number } {
  const said: PlacedSpeech[] = [];
  let at = 0;
  while (at < bytes.length) {
    const nl = bytes.indexOf(NEW_LINE, at);
    const to = nl === -1 ? bytes.length : nl;
    let record: unknown = null;
    const filed = nl !== -1 && bytes.compare(REQUEST, 0, REQUEST.length, at, Math.min(to, at + REQUEST.length)) === 0;
    if (to > at && !filed) {
      try {
        record = JSON.parse(bytes.toString('utf8', at, to));
      } catch {
        // Not whole yet when it is the last one. A broken one in the middle is passed over; the page counts it.
        if (nl === -1) return { said, whole: at };
      }
    }
    speechOf(normalizeAntigravityLine(record)).forEach((one, nth) => {
      const placed = { ...one, pos: from + at, nth };
      if (!isRepeat(said.at(-1), placed)) said.push(placed);
    });
    at = nl === -1 ? bytes.length : nl + 1;
  }
  return { said, whole: at };
}

/** Two stretches that touch. The second can begin with what the first ended with. */
const joined = (a: PlacedSpeech[], b: PlacedSpeech[]): PlacedSpeech[] =>
  (b.length > 0 && isRepeat(a.at(-1), b[0]!) ? [...a, ...b.slice(1)] : [...a, ...b]);

/**
 * Walks back from `to`, which is where a record begins or the file ends, until
 * it has `want` messages or stands at `floor`. `start` is where it got to: a
 * record begins there.
 */
export async function walkBack(
  file: ConversationFile, to: number, { want, floor = 0, reach = REACH_BYTES }: { want: number; floor?: number; reach?: number },
): Promise<{ said: PlacedSpeech[]; start: number; end: number }> {
  let said: PlacedSpeech[] = [];
  let start = to; let end = to;
  // The rest of a record whose beginning is further back, in order.
  let rest: Buffer[] = [];
  for (let at = to; at > floor && said.length < want && to - at < reach;) {
    const from = Math.max(floor, at - STEP_BYTES);
    const bytes = await file.read(from, at);
    at = from;
    const cut = from === floor ? 0 : bytes.indexOf(NEW_LINE) + 1;
    if (cut === 0 && from > floor) { rest.unshift(bytes); continue; }
    const block = Buffer.concat([bytes.subarray(cut), ...rest]);
    rest = [bytes.subarray(0, cut)];
    const { said: found, whole } = recordsIn(block, from + cut);
    // Only the last record of the file can be half written.
    if (start === to) end = from + cut + whole;
    start = from + cut;
    said = joined(found, said);
  }
  return { said, start, end };
}

export class SpeechLog {
  private said: PlacedSpeech[] = [];
  /** Everything from here to `end` is known. */
  private start = 0;
  private stop = 0;
  private inode: number | null = null;
  /** What the disk said of the file at the last look. While it says the same, there is nothing to read. */
  private seen: { sign: string; file: ConversationFile } | null = null;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(readonly path: string) {}

  /** The position behind the last whole record that was read. */
  get end(): number { return this.stop; }
  /** Where the last message stands, or -1. It moves when something was said. */
  get lastSaid(): number { return this.said.at(-1)?.pos ?? -1; }

  /** Reads what was added. Throws when the file cannot be read, ENOENT when it is not there. */
  sync(): Promise<void> {
    return this.alone(async () => { await this.catchUp(); });
  }

  /** The newest `want` messages, and how far they go. */
  newest(want: number): Promise<{ said: PlacedSpeech[]; start: number; end: number }> {
    return this.alone(async () => {
      const file = await this.catchUp();
      if (this.said.length < want && this.start > 0) {
        const older = await walkBack(file, this.start, { want: want - this.said.length });
        this.said = joined(older.said, this.said);
        this.start = older.start;
      }
      return { ...firstOf(this.said, want, this.start), end: this.stop };
    });
  }

  /**
   * The messages after position `after`, oldest first and `most` at most, or
   * null when this file never got that far, so the position is of another one.
   */
  after(after: number, most: number): Promise<{ said: PlacedSpeech[]; end: number } | null> {
    return this.alone(async () => {
      const file = await this.catchUp();
      if (after > this.stop) return null;
      const known = after >= this.start ? this.said : joined((await walkBack(file, this.start, { want: Infinity, floor: after, reach: Infinity })).said, this.said);
      const all = known.filter((one) => one.pos >= after);
      let n = most;
      // The answer ends between two records, never in one.
      while (n < all.length && all[n]!.pos === all[n - 1]!.pos) n += 1;
      return n < all.length ? { said: all.slice(0, n), end: all[n]!.pos } : { said: all, end: this.stop };
    });
  }

  private async catchUp(): Promise<ConversationFile> {
    const { ino, size: onDisk, mtimeMs } = await stat(this.path);
    const sign = `${ino} ${onDisk} ${mtimeMs}`;
    if (this.seen?.sign === sign) return this.seen.file;
    const file = await openConversation(this.path, { reach: UNPACKED_BYTES });
    const { size } = file;
    if (ino !== this.inode || size < this.stop) {
      const { said, start, end } = await walkBack(file, size, { want: 1 });
      Object.assign(this, { said, start, stop: end, inode: ino, seen: { sign, file } });
      return file;
    }
    let half: Buffer[] = [];
    for (let at = this.stop; at < size;) {
      const bytes = await file.read(at, Math.min(size, at + STEP_BYTES));
      if (bytes.length === 0) break;
      at += bytes.length;
      half.push(bytes);
      // A long record is put together once, and not at each of its pieces.
      if (bytes.lastIndexOf(NEW_LINE) === -1 && at < size) continue;
      const block = Buffer.concat(half);
      const { said, whole } = recordsIn(block, this.stop);
      this.said = joined(this.said, said);
      this.stop += whole;
      half = [block.subarray(whole)];
    }
    if (this.said.length > 2 * KEPT) {
      const from = this.said.at(-KEPT)!.pos;
      this.said = this.said.filter((one) => one.pos >= from);
      this.start = from;
    }
    this.seen = { sign, file };
    return file;
  }

  /** One at a time: two readers would each add the same lines. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(work, work);
    this.turn = mine.catch(() => undefined);
    return mine;
  }
}

/**
 * The newest `want` of `said`, never half of a record: the position in front of
 * them is where the next page ends, and there is none inside a record.
 */
export function firstOf(said: PlacedSpeech[], want: number, start: number): { said: PlacedSpeech[]; start: number } {
  let from = Math.max(0, said.length - want);
  while (from > 0 && said[from - 1]!.pos === said[from]!.pos) from -= 1;
  return from === 0 ? { said, start } : { said: said.slice(from), start: said[from]!.pos };
}

const logs = new Map<string, SpeechLog>();

/** The log of a file, the same one for everybody who asks. */
export function speechLogOf(path: string): SpeechLog {
  const log = logs.get(path) ?? new SpeechLog(path);
  logs.delete(path);
  logs.set(path, log);
  if (logs.size > FILES) logs.delete(logs.keys().next().value!);
  return log;
}
