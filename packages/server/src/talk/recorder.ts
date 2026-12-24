/**
 * THE RECORDER OF TALK (489). Every ten seconds it looks at the records of the sessions that run here, reads what is new in
 * them, and writes down who said what to whom, on which model, and the last step of each. Then, while there is time, it goes on
 * with sessions from before: one that somebody has opened, then those of the last 14 days.
 *
 * IT MUST COST THE SERVER NEXT TO NOTHING. One file at a time, from where the last look ended. A look at a session in which
 * nothing happened is a few questions to the disk. Old sessions are where the work is (one of them had 1.6 GB): they are read
 * slowly, and not at all while the machine has more work than cores. What runs now is always read, because it costs a
 * millisecond, and because a server can be that busy all day.
 *
 * NOTHING IS LOST AND NOTHING IS THERE TWICE. How far a record is read is written with what was found in it, in one step (489).
 * The tool can add a line in the middle of anything: a line that is not whole waits for the next look.
 *
 * ONE ODD THING HOLDS NOBODY UP. A message the database refuses for what is in it is left out, and only that one. A session that is
 * in any other trouble is tried again later, and the sessions of everybody else are read meanwhile.
 */
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { CollabError } from '@tm8/contract';
import { listTalkFiles, locateTranscript, readTalk, readTalkMeta, type TalkFact, type TalkFile, type TalkRead, type TalkText } from '@tm8/execution';

import type { Db, DbClaims } from '../db/types.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../scheduler/types.js';
import { recordPlaceOf, type SessionRecordRow } from './record-place.js';

export const TALK_JOB_NAME = 'talk.recorder';
const EVERY_MS = 10_000;
/** So long one run goes on with sessions from before. Then those that run now are looked at again. */
const RUN_MS = 8_000;
const MB = 1024 * 1024;
/** So much in one step, and it is written down. */
const STEP_BYTES = 16 * MB;
/** Less than this is no work, and is read on a busy machine too: the last lines of a session that has just ended. */
const LITTLE_BYTES = 4 * MB;
/** Of a session without helpers nobody has said anything yet. What its agent does now stands at the end of its record. */
const TAIL_BYTES = 256 * 1024;
const DAYS_BACK = 14;
const OLDER_AT_ONCE = 20;
/**
 * A receipt can be read before the message, which stands in another file. It is kept until every file is read to its end, however
 * many writes that takes, and for so many looks after it.
 */
const RECEIPT_LOOKS = 30;
/** A session in trouble is tried again after twenty seconds, then after forty, and after ten minutes at most. */
const TRY_AGAIN_MAX_MS = 600_000;

export interface TalkRecorderOptions {
  readonly db: Pick<Db, 'rpc'>;
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  readonly dataDir: string | undefined;
  /** More work than cores. */
  readonly busy?: () => boolean;
  /** So much of the records in one write. */
  readonly stepBytes?: number;
}

/** What `next_session_talk` answers. `places`: how far each file is read, '' for the agent's own. */
interface Next extends SessionRecordRow {
  readonly live: boolean;
  readonly asked: boolean;
  readonly places: Readonly<Record<string, number>>;
}

/** Opens the doors of 489. It names nobody. */
const WORKER: DbClaims = { backgroundJob: 'talk', requestId: 'talk' };

interface Said {
  key: string; at: string; kind: 'brief' | 'message' | 'report'; from: string; to: string | null; sentTo: string | null;
  summary: string | null; body: string; chars: number; hidden: number;
}
interface Receipt { to: string; at: string; text: string }
/** One write: the columns of 489. */
interface Batch {
  who: { helper: string; name: string | null; effort: string | null; finished: boolean | null; place: number;
    lastSignAt: string | null; inStep: boolean | null; step: string | null; stepAt: string | null }[];
  models: { helper: string; at: string; model: string }[];
  said: Said[];
  answers: { call: string; helper: string | null; refused: boolean }[];
  receipts: Receipt[];
}
const nothing = (): Batch => ({ who: [], models: [], said: [], answers: [], receipts: [] });

/** What is known of a session between two looks. All of it can be lost. */
interface Watched {
  record: string | null;
  path: string;
  /** Files that had something new in the last look. What the tool notes about a helper can be written a moment after its last line. */
  moved: Set<string>;
  left: Waiting[];
}
interface Waiting { readonly receipt: Receipt; readonly looks: number }
type State = 'reading' | 'read' | 'none';

export class TalkRecorder {
  private readonly watched = new Map<string, Watched>();
  /** Sessions in trouble: how often in a row, and when to try again. */
  private readonly trouble = new Map<string, { times: number; until: number }>();
  private readonly complained = new Set<string>();
  private readonly stepBytes: number;

  constructor(private readonly options: TalkRecorderOptions) { this.stepBytes = options.stepBytes ?? STEP_BYTES; }

  async run(ctx: Pick<JobContext, 'signal' | 'logger'>): Promise<JobOutcome> {
    const until = Date.now() + RUN_MS;
    const busy = (this.options.busy ?? (() => os.loadavg()[0]! > os.availableParallelism()))();
    const next = await this.options.db.rpc<Next[]>(WORKER, 'next_session_talk', [this.options.nodeId, DAYS_BACK, busy ? 0 : OLDER_AT_ONCE]);
    let said = 0; let read = 0; const failed: unknown[] = [];
    for (const one of next) {
      if (ctx.signal.aborted || (!one.live && Date.now() >= until)) break;
      if ((this.trouble.get(one.sessionId)?.until ?? 0) > Date.now()) continue;
      try {
        said += await this.look(one, busy, until, ctx);
        read += 1;
        this.trouble.delete(one.sessionId);
      } catch (error) {
        // Nothing can be written now, whatever it is. The same comes again with the next run.
        if (error instanceof DatabaseAway) throw error.cause;
        failed.push(error);
        const times = (this.trouble.get(one.sessionId)?.times ?? 0) + 1;
        this.trouble.set(one.sessionId, { times, until: Date.now() + Math.min(TRY_AGAIN_MAX_MS, EVERY_MS * 2 ** times) - EVERY_MS / 2 });
        this.complain(one, ctx, `talk: session ${one.sessionId} could not be read and is tried again later: ${kindOf(error)}`);
      }
    }
    // Not a single one went well, so perhaps it is not the sessions. Whoever looks at the jobs of this server should see it.
    if (read === 0 && failed.length > 0) throw failed[0];
    const wanted = new Set(next.map((one) => one.sessionId));
    for (const known of [this.watched, this.trouble]) for (const id of known.keys()) if (!wanted.has(id)) known.delete(id);
    return said === 0 ? { skipped: true, reason: 'nobody said anything new' } : { affected: said };
  }

  /** Reads one session, all of it or as much as there is time for, and answers how many messages were new. */
  private async look(one: Next, busy: boolean, until: number, ctx: Pick<JobContext, 'signal' | 'logger'>): Promise<number> {
    const files = await this.filesOf(one);
    if (files.length === 0) {
      // One that runs writes its first line any moment. Of another tool, or after its end, there is nothing to wait for.
      return one.live && one.agentTool === 'claude-code' ? 0 : this.write(one, 'none', nothing(), ctx);
    }
    const alone = files.length === 1;
    const placeOf = (file: TalkFile): number => one.places[file.who ?? '']
      ?? (alone ? (one.live ? Math.max(0, file.size - TAIL_BYTES) : file.size) : 0);
    const ahead = files.reduce((n, file) => n + Math.max(0, file.size - placeOf(file)), 0);
    if (busy && !one.live && !one.asked && ahead > LITTLE_BYTES) return 0;
    // Half of the time for what somebody waits for, a tenth of it for the rest.
    const share = one.live || one.asked ? 1 : 9;
    const rest = ahead <= LITTLE_BYTES ? {} : { rest: async (busyMs: number): Promise<void> => { await sleep(busyMs * share); } };

    const watched = this.watched.get(one.sessionId)!;
    const moved = watched.moved; watched.moved = new Set();
    const known = new Set(files.map((file) => file.who));
    let batch = nothing(); let bytes = 0; let said = 0;
    for (const file of files) {
      const helper = file.who ?? '';
      let place = placeOf(file); let read: TalkRead | null = null;
      // `size` is from a moment ago, and a file that is shorter than its place is another one.
      while (place !== file.size) {
        const part = await readTalk(file.path, file.who, { start: place, most: this.stepBytes, ...rest }).catch(notThere);
        if (part === null && file.who === null) return this.write(one, 'none', nothing(), ctx);
        // Gone, or its last line is still being written.
        if (part === null || part.end === place) break;
        this.add(batch, file, part, known);
        bytes += part.end > place ? part.end - place : part.end;
        place = part.end; read = part; watched.moved.add(helper);
        if (bytes < this.stepBytes) continue;
        batch.who.push(await this.row(file, place, read, batch));
        said += await this.write(one, 'reading', batch, ctx);
        batch = nothing(); bytes = 0; read = null;
        // Each session gets on by one step in each run, whatever the others have.
        if (ctx.signal.aborted || Date.now() >= until) return said;
      }
      // The first time a row all the same, or it would be looked at from its beginning again.
      if (read !== null || moved.has(helper) || one.places[helper] === undefined) batch.who.push(await this.row(file, place, read, batch));
    }
    if (one.live && batch.who.length === 0) return said;
    return said + await this.write(one, one.live ? 'reading' : 'read', batch, ctx, true);
  }

  private async filesOf(one: Next): Promise<TalkFile[]> {
    if (one.agentTool !== 'claude-code') return [];
    const had = this.watched.get(one.sessionId);
    if (had && had.record === one.nativeSessionId) return listTalkFiles(had.path);
    const found = await locateTranscript(await recordPlaceOf(one, this.options.dataDir));
    const files = found.found ? await listTalkFiles(found.path) : [];
    if (found.found && files.length > 0) this.watched.set(one.sessionId, { record: one.nativeSessionId, path: found.path, moved: new Set(), left: [] });
    return files;
  }

  private add(batch: Batch, file: TalkFile, read: TalkRead, known: ReadonlySet<string | null>): void {
    const helper = file.who ?? '';
    batch.models.push(...read.models.map(({ at, model }) => ({ helper, at, model })));
    for (const fact of read.facts) addFact(batch, fact, (id) => known.has(id) || HELPER_ID.test(id));
  }

  /** What is known of the one whose record this is. */
  private async row(file: TalkFile, place: number, read: TalkRead | null, batch: Batch): Promise<Batch['who'][number]> {
    const meta = file.who === null ? null : await readTalkMeta(file);
    // It says the same as the result of the call, in case that one was not understood.
    if (meta?.call && file.who !== null) batch.answers.push({ call: meta.call, helper: file.who, refused: false });
    const sign = read?.sign ?? null;
    return {
      helper: file.who ?? '', name: meta?.name?.text ?? null, effort: (sign?.effort ?? meta?.effort)?.slice(0, 40) ?? null, finished: meta?.finished ?? null, place,
      lastSignAt: sign?.at ?? null, inStep: sign?.inStep ?? null, step: sign?.step?.words ?? null, stepAt: sign?.step?.at ?? null,
    };
  }

  /** `whole`: every file is read to its end with this. */
  private async write(one: Next, state: State, batch: Batch, ctx: Pick<JobContext, 'logger'>, whole = false): Promise<number> {
    const watched = this.watched.get(one.sessionId);
    // In the middle of a long record only those that a message of this step can be meant by: there can be hundreds.
    const [due, waiting]: [Waiting[], Waiting[]] = [[], []];
    for (const l of watched?.left ?? []) (whole || batch.said.some((m) => l.receipt.text.includes(m.body.slice(0, 200))) ? due : waiting).push(l);
    const answer = await this.send(one, state, { ...batch, receipts: [...due.map((l) => l.receipt), ...batch.receipts] }, ctx);
    if (watched) {
      const looks = new Map(due.map((l) => [JSON.stringify(l.receipt), l.looks]));
      const left = answer.left.map((receipt) => ({ receipt, looks: (looks.get(JSON.stringify(receipt)) ?? 0) + (whole ? 1 : 0) }));
      watched.left = [...waiting, ...left].filter((l) => l.looks < RECEIPT_LOOKS);
    }
    return answer.said;
  }

  /**
   * What the database refuses for what is in it, it would refuse for ever, and nothing after it would be read. So each kind of thing
   * goes in by itself then, in halves until it is found which one it is, and that one is left out.
   */
  private async send(one: Next, state: State, batch: Batch, ctx: Pick<JobContext, 'logger'>): Promise<{ said: number; left: Receipt[] }> {
    const all = { said: 0, left: [] as Receipt[] };
    /** False: refused. */
    const door = async (what: Partial<Batch>, now: State): Promise<boolean> => {
      const answer = await this.options.db.rpc<{ said?: number; left?: Receipt[] }>(WORKER, 'record_session_talk',
        [one.sessionId, one.nativeSessionId, now, JSON.stringify({ ...nothing(), ...what })]).catch((error: unknown) => {
        if (!isRefusal(error)) throw isAway(error) ? new DatabaseAway(error) : error;
        this.complain(one, ctx, `talk: something in session ${one.sessionId} could not be written down (${sqlstateOf(error)}), and is left out`);
      });
      if (answer) { all.said += answer.said ?? 0; all.left.push(...answer.left ?? []); }
      return answer !== undefined;
    };
    const inHalves = async (kind: 'said' | 'answers' | 'models' | 'receipts', list: readonly unknown[]): Promise<void> => {
      if (list.length === 0 || await door({ [kind]: list }, 'reading') || list.length === 1) return;
      await inHalves(kind, list.slice(0, list.length >> 1));
      await inHalves(kind, list.slice(list.length >> 1));
    };
    const only = (place: (w: Batch['who'][number]) => number): Batch['who'] =>
      batch.who.map((w) => ({ helper: w.helper, place: place(w), name: null, effort: null, finished: null, lastSignAt: null, inStep: null, step: null, stepAt: null }));
    if (await door(batch, state)) return all;
    // How far the records are read is said last: a server that stops in between reads them again.
    await door({ who: only((w) => one.places[w.helper] ?? 0) }, 'reading');
    for (const kind of ['said', 'answers', 'models', 'receipts'] as const) await inHalves(kind, batch[kind]);
    if (!await door({ who: batch.who }, state)) await door({ who: only((w) => w.place) }, state);
    return all;
  }

  /** Once for each session, and never with a word that was said in it. */
  private complain(one: Next, ctx: Pick<JobContext, 'logger'>, what: string): void {
    if (!this.complained.has(one.sessionId)) ctx.logger.warn(what);
    this.complained.add(one.sessionId);
  }
}

const sqlstateOf = (error: unknown): string | null => {
  const sqlstate = error instanceof CollabError ? error.details?.sqlstate : undefined;
  return typeof sqlstate === 'string' ? sqlstate : null;
};
/** It is the words themselves: a value nobody can store (22), a rule of a table (23), or more than there is room for (54). */
const isRefusal = (error: unknown): boolean => /^(?:22|23|54)/.test(sqlstateOf(error) ?? '');
/** It did not answer, or had no room for anybody (53) or was going down (57P). */
const isAway = (error: unknown): boolean => /^(?:$|08|53|57P)/.test(sqlstateOf(error) ?? '');
class DatabaseAway extends Error { constructor(override readonly cause: unknown) { super('the database is away'); } }
/** For the log: the message of an error can hold words of a record. */
const kindOf = (error: unknown): string => sqlstateOf(error) ?? (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : 'unknown');

/** A file that is gone or closed to tm8 has nothing to read. Any other trouble passes, and the next run tries again. */
const NOT_THERE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP']);
function notThere(error: unknown): null {
  if (NOT_THERE.has((error as NodeJS.ErrnoException).code ?? '')) return null;
  throw error;
}

/** As Claude Code makes them. A name can look like anything else. */
const HELPER_ID = /^a[0-9a-f]{16}$/;

function addFact(batch: Batch, fact: TalkFact, isHelper: (id: string) => boolean): void {
  const say = (said: Omit<Said, 'body' | 'chars' | 'hidden'>, text: TalkText): void => {
    if (text.text.trim() !== '') batch.said.push({ ...said, body: text.text, chars: text.chars, hidden: text.hidden });
  };
  switch (fact.fact) {
    case 'brief':
      say({ key: fact.key, at: fact.at, kind: 'brief', from: fact.from ?? '', to: null, sentTo: null, summary: fact.name?.text ?? null }, fact.text);
      break;
    case 'message': {
      const to = fact.to.text === 'main' ? '' : isHelper(fact.to.text) ? fact.to.text : null;
      say({ key: fact.key, at: fact.at, kind: 'message', from: fact.from ?? '', to, sentTo: to === null ? fact.to.text : null, summary: fact.summary?.text ?? null }, fact.text);
      break;
    }
    case 'report':
      // Other things than helpers end in the background too.
      if (isHelper(fact.from)) say({ key: fact.key, at: fact.at, kind: 'report', from: fact.from, to: fact.to ?? '', sentTo: null, summary: null }, fact.text);
      break;
    case 'answer':
      if (fact.refused || (fact.helper !== null && isHelper(fact.helper))) batch.answers.push({ call: fact.call, helper: fact.helper, refused: fact.refused });
      break;
    case 'receipt':
      batch.receipts.push({ to: fact.to ?? '', at: fact.at, text: fact.text });
  }
}

/** No jitter: "within ten seconds" is what the page says. */
export function createTalkJob(recorder: TalkRecorder): ScheduledJob {
  return { name: TALK_JOB_NAME, intervalMs: EVERY_MS, jitterRatio: 0, quiet: true, timeoutMs: 60_000, run: (ctx) => recorder.run(ctx) };
}
