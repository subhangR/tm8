/**
 * WHO HEARS THAT A SESSION HAS SAID SOMETHING.
 *
 * A page that shows a transcript asks to be told (`transcript.watch`). While
 * anybody does, the server looks at the size of that one file four times a
 * second and reads what was added. When there is a new message it says so at
 * once, with nothing but the position, and the page fetches what it does not
 * have. So a frame that is lost, sent twice or comes late never costs a message.
 *
 * WHY IT LOOKS INSTEAD OF BEING TOLD by the operating system: a look is one
 * `stat`, the file can be replaced by another (`/clear`), need not exist yet,
 * and notices of changes come differently on each system and sometimes not.
 *
 * WHO MAY. The gate of `execution.transcript`, at the beginning and every half
 * minute: a session can be closed to somebody who is looking at it.
 */
import { TRANSCRIPT_PULSE_MS, type TranscriptGrewFrame, type WorkspaceControlAck } from '@tm8/contract';

import type { DbClaims } from '../db/types.js';
import type { EventSink } from '../events/ws-connection.js';
import type { RequestIdentity } from '../http/types.js';
import type { SessionTranscripts, TranscriptPosition } from './session-transcript.js';

const LOOK_MS = 250;
/** Tools print all the time. Nobody waits for that, but the counts and the context reading move with it. */
const QUIET_MS = 3_000;
const ASK_AGAIN_MS = 30_000;
/** A file that could not be read is not tried four times a second. */
const TROUBLE_MS = 5_000;
/** So many sessions for one socket. A page shows a handful. */
export const MAX_WATCHED = 100;

export interface TranscriptFeedOptions {
  readonly transcripts: Pick<SessionTranscripts, 'follow' | 'mayRead'>;
  readonly claimsFor: (identity: RequestIdentity) => Promise<DbClaims>;
  readonly onError?: (message: string) => void;
}

interface Watcher { readonly sink: EventSink; askedAt: number }
interface Watched {
  readonly watchers: Map<string, Watcher>;
  look: () => Promise<TranscriptPosition>;
  told: TranscriptPosition | null;
  toldAt: number;
  timer: NodeJS.Timeout | null;
}

export class TranscriptFeed {
  private readonly watched = new Map<string, Watched>();
  private closed = false;

  constructor(private readonly options: TranscriptFeedOptions) {}

  /** How many sessions are looked at. */
  size(): number { return this.watched.size; }

  async watch(sink: EventSink, sessionId: string): Promise<void> {
    const mine = [...this.watched.values()].filter((one) => one.watchers.has(sink.id)).length;
    const had = this.watched.get(sessionId);
    if (!had?.watchers.has(sink.id) && mine >= MAX_WATCHED) return refuse(sink, sessionId);
    let look: Watched['look'];
    try {
      look = await this.options.transcripts.follow(await this.options.claimsFor(sink.identity), sessionId);
    } catch {
      return refuse(sink, sessionId);
    }
    if (this.closed || !sink.isOpen) return;
    const one = this.watched.get(sessionId) ?? { watchers: new Map(), look, told: null, toldAt: 0, timer: null };
    // Whatever was known of the place, this has just been read from the row: a session that was started again can have another.
    one.look = look;
    one.watchers.set(sink.id, { sink, askedAt: Date.now() });
    this.watched.set(sessionId, one);
    if (one.told !== null) tell([{ sink, askedAt: 0 }], sessionId, one.told);
    if (one.timer === null) this.next(sessionId, one, 0);
  }

  unwatch(connId: string, sessionId: string): void {
    const one = this.watched.get(sessionId);
    if (!one?.watchers.delete(connId) || one.watchers.size > 0) return;
    if (one.timer !== null) clearTimeout(one.timer);
    this.watched.delete(sessionId);
  }

  dropConnection(connId: string): void {
    for (const sessionId of [...this.watched.keys()]) this.unwatch(connId, sessionId);
  }

  close(): void {
    this.closed = true;
    for (const one of this.watched.values()) if (one.timer !== null) clearTimeout(one.timer);
    this.watched.clear();
  }

  private next(sessionId: string, one: Watched, ms: number): void {
    one.timer = setTimeout(() => {
      void this.round(sessionId, one).catch((error: unknown) => {
        // Never its message: the path is in it.
        this.options.onError?.(`transcript of ${sessionId}: ${(error as NodeJS.ErrnoException).code ?? 'could not be read'}`);
        return TROUBLE_MS;
      }).then((wait) => { if (this.watched.get(sessionId) === one) this.next(sessionId, one, wait); });
    }, ms);
    one.timer.unref?.();
  }

  private async round(sessionId: string, one: Watched): Promise<number> {
    await this.stillAllowed(sessionId, one);
    const now = await one.look();
    const { told } = one;
    const quiet = Date.now() - one.toldAt;
    const spoke = told === null || told.conversation !== now.conversation || told.said !== now.said || now.end < told.end;
    if (spoke || quiet >= TRANSCRIPT_PULSE_MS || (told.end !== now.end && quiet >= QUIET_MS)) {
      one.told = now;
      one.toldAt = Date.now();
      tell(one.watchers.values(), sessionId, now);
    }
    return LOOK_MS;
  }

  private async stillAllowed(sessionId: string, one: Watched): Promise<void> {
    for (const watcher of [...one.watchers.values()]) {
      if (Date.now() - watcher.askedAt < ASK_AGAIN_MS) continue;
      watcher.askedAt = Date.now();
      if (await this.options.transcripts.mayRead(await this.options.claimsFor(watcher.sink.identity), sessionId)) continue;
      this.unwatch(watcher.sink.id, sessionId);
      refuse(watcher.sink, sessionId);
    }
  }
}

function send(sink: EventSink, frame: TranscriptGrewFrame | WorkspaceControlAck): void {
  try { sink.send(JSON.stringify(frame)); } catch { /* its own close takes it out */ }
}
function tell(watchers: Iterable<Watcher>, sessionId: string, { conversation, end }: TranscriptPosition): void {
  for (const { sink } of watchers) send(sink, { type: 'transcript.grew', sessionId, conversation, end });
}
const refuse = (sink: EventSink, sessionId: string): void =>
  send(sink, { type: 'control.refused', frame: 'transcript.watch', sessionId, reason: 'forbidden' });
