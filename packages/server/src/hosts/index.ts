/**
 * THE SESSION HOSTS OF THIS SERVER (490): the small programs beside tm8 that hold its agents, so that a restart of tm8
 * ends nobody (docs/ops/SESSION-HOST.md). This is tm8's side: where an agent starts, what becomes of those who went on
 * while tm8 was away, and what may not happen while a host does not answer.
 *
 * NEVER TWO OF ONE AGENT. Whoever has no terminal here may live in a host that has not answered yet. So until every host
 * has answered, and whatever it held is taken over or gone, `away` says why, and nobody is started, resumed, ended or swept.
 *
 * NOBODY NEW AMONG THE LOST. Whoever has no terminal once everybody is taken over is gone, and his session is ended. One
 * that is just being started has none either. So nobody is started before that is through (`mayNotStart`).
 *
 * What a host holds when tm8 comes:
 *   it lives, and so does its row         it is taken over, with its bytes, its size and its epoch
 *   it lives, and its row has ended       it is ended: somebody stopped it while tm8 could not reach it
 *   it was told to end already            tm8 waits until it has. If its row lives, somebody had started it again, and that
 *                                         start is lost: the session went down with the restart, and an agent comes back
 *   it lives, and is a login              it is ended: that lasts half an hour at most, and the person begins again
 *   it was still starting                 its task went in with the command, so the launch has succeeded. If tm8 still had
 *                                         to type the task, it is ended, and the launch has failed
 *   it has ended, and its row lives       its last words come, and then its end is written, with its own time
 *   it has ended, and so has its row      the host may forget it
 *
 * When a host ends, everybody in it ends too. The next one knows none of them. Their rows end with the moment the
 * connection broke, and the agents are on the list of who comes back (480).
 */
import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { NODE_BOOT_ID, openInHost, SpawnError, takeFromHost, untilAnswered, type HostTies, type PtyHostService, type SessionHostPort, type SpawnService,
  type TerminalHandle, type TerminalStart, type TerminalTag } from '@tm8/execution';
import { HostConnection, HostError, type Held } from '@tm8/host';

import { endWithHost, readLiveSessions, type LiveSession } from '../come-back/held.js';
import type { Db } from '../db/types.js';
import type { HeldSessions } from '../telemetry/recorder.js';
import type { ToolRuntime } from '../tools/runtime.js';

/**
 * What one agent and everything it starts may take: bytes of memory, and processes with their threads. A test run that
 * runs wild meets its own limit, and nobody else notices. The service has limits for all of them.
 */
const MEMORY = 6 * 1024 ** 3, PROCESSES = 3_000;
/** What an agent leaves running is ended after this long, unless it comes back. What a person opened is left alone. */
const LEFTOVERS_MS = 24 * 60 * 60_000;
/** How often tm8 looks for a host where there is none, and tries again what went wrong. */
const AGAIN_MS = 2_000;

export interface SessionHostsOptions {
  /** `TM8_SESSION_HOSTS`: their sockets, with a star for the number. */
  readonly sockets: string;
  /** Whose agents these are: `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  readonly db: Pick<Db, 'rpc'>;
  /** This run of tm8. The last one to come has the hosts. */
  readonly boot?: string;
  readonly log?: (line: string) => void;
}

/** Who takes over what the hosts held. They are made after the hosts, because PtyHostService opens its terminals there. */
export interface Takers {
  readonly pty: PtyHostService;
  readonly sessions: Pick<SpawnService, 'adoptSession' | 'adoptToolSession' | 'finishLaunch' | 'killRecordedEnding'>;
  readonly tools?: Pick<ToolRuntime, 'takeOver'> | undefined;
  /** Ends the session of everybody who has no terminal, now that all are taken over. */
  readonly judge: () => Promise<void>;
}

interface OneHost {
  readonly connection: HostConnection;
  /** Its last hello, and whether what it told of then is taken over. */
  word: symbol | null;
  settled: boolean;
  /** Epochs that tm8 waits for before anybody is judged: endings to be written, and programs that have to go. */
  readonly owed: Set<string>;
  /** Endings it may forget as soon as this start of tm8 is recorded. */
  readonly over: Set<string>;
  /** Another tm8 has it now. */
  taken: boolean;
}

export class SessionHosts implements SessionHostPort {
  /** The one with the highest number is the last. It takes everybody new. */
  private hosts: OneHost[] = [];
  private takers: Takers | null = null;
  /** Who was found ended when tm8 came. */
  private readonly ended = new Set<string>();
  /** Who was taken over and lives, by session. */
  private readonly since = new Map<string, { epoch: string; startedAt: string }>();
  /** It is settled who of those that the former tm8 left lives, and who is gone. */
  private judged = false;
  /** How often a connection broke. */
  private breaks = 0;
  private startIsRecorded = false;
  private closed = false;
  private waiting: Array<{ until: () => boolean; go: () => void }> = [];

  constructor(private readonly options: SessionHostsOptions) {}

  /** Opens a terminal in the newest host. For PtyHostService. */
  readonly open = (start: TerminalStart): TerminalHandle => {
    const why = this.away();
    if (why !== null) throw new SpawnError(why, 'internal', { reason: 'host_away' });
    const host = this.hosts.at(-1)!, former = this.hosts.slice(0, -1).flatMap(({ connection }) => connection.endsOf(start.sessionId)), { tag } = start;
    return openInHost(host.connection, start, {
      memory: MEMORY, processes: PROCESSES,
      ...(tag?.kind === 'agent' ? { leftoversMs: LEFTOVERS_MS } : {}),
      // It may hold the secrets that the run was given. A run that stays open has become a shell.
      ...(tag?.kind === 'tool' && !tag.keepOpen ? { endsGroup: true } : {}),
    }, this.ties(host), former);
  };

  /** Why nobody may be judged now, in a sentence, or null. */
  away(): string | null {
    if (this.hosts.length === 0) return `tm8 finds no program that holds its agents (${this.options.sockets}). It goes on looking.`;
    for (const { connection, taken, settled, owed } of this.hosts) {
      if (taken) return 'Another tm8 has the agents of this server now. This one starts and ends nobody any more.';
      if (!connection.isHere) return `tm8 cannot reach the program that holds its agents${connection.problem === null ? '' : ` (${connection.problem.replace(/\.$/, '')})`}. It goes on trying.`;
      if (!settled || owed.size > 0) return 'tm8 is taking over the agents that went on while it was away. That takes a few seconds.';
    }
    return null;
  }

  /** Why nobody may be started now, in a sentence, or null. */
  mayNotStart(): string | null {
    return this.away() ?? (this.judged ? null : 'tm8 is looking who of its agents still lives. That takes a few seconds.');
  }

  /**
   * Connects, takes over what the hosts held, and judges who is gone. It waits for that, `ms` at most. Before tm8 answers
   * anybody: a browser that comes back asks at once who lives, and an agent may want to start somebody in the same second.
   * A host that stays silent is taken over when it answers.
   */
  async arrive(takers: Takers, ms: number): Promise<void> {
    this.takers = takers;
    void this.connect();
    void this.judge();
    const late = new AbortController();
    await Promise.race([this.whole(), delay(ms, undefined, { signal: late.signal }).catch(() => undefined)]);
    late.abort();
    const { pty } = takers, not = this.mayNotStart();
    this.log(`${String(pty.liveSessionIds().length)} went on while tm8 was away, ${String(this.ended.size)} ended${not === null ? '' : `. ${not}`}`);
  }

  /** Settles when everybody is taken over or gone, and that is judged. */
  whole(): Promise<void> {
    return this.when(() => this.judged);
  }

  whenBack(): Promise<void> {
    return this.when(() => this.away() === null);
  }

  private async judge(): Promise<void> {
    while (!this.judged) {
      await this.whenBack();
      const { breaks } = this;
      try {
        await this.takers!.judge();
        // Whoever was looked at while a host was away was passed over. So all are looked at once more, also when it is back by now.
        this.judged = this.breaks === breaks;
      } catch (error) {
        this.log(`judging who lives went wrong, and is tried again: ${error instanceof Error ? error.message : String(error)}`);
        await delay(AGAIN_MS, undefined, { ref: false });
      }
    }
    this.look();
  }

  /** For the record of this start (467): who went on, and who ended by himself while tm8 was away. */
  found(): HeldSessions {
    const { pty } = this.takers!, live = pty.liveSessionIds(), kept: string[] = [];
    for (const [id, { epoch }] of this.since) {
      if (live.includes(id) && pty.getEpoch(id) === epoch) kept.push(id);
      // It was taken over alive and has ended since, by itself like the others.
      else this.ended.add(id);
    }
    return { kept, ended: [...this.ended] };
  }

  /** This start is recorded, with whoever had ended before it. Now the hosts may forget those. */
  recorded(): void {
    this.startIsRecorded = true;
    for (const host of this.hosts) {
      for (const epoch of host.over) host.connection.noted(epoch);
      host.over.clear();
    }
  }

  async endWithHost(sessionId: string, lostAt: string): Promise<boolean> {
    return (await endWithHost(this.options.db, this.options.nodeId, [sessionId], new Date(lostAt))).length > 0;
  }

  /** tm8 stops. The agents go on, and the next tm8 finds them. */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.hosts.map(({ connection }) => connection.close()));
  }

  private async connect(): Promise<void> {
    let paths = await socketsAt(this.options.sockets);
    if (paths.length === 0) this.log(this.away()!);
    while (paths.length === 0 && !this.closed) {
      await delay(AGAIN_MS, undefined, { ref: false });
      paths = await socketsAt(this.options.sockets);
    }
    if (this.closed) return;
    this.hosts = paths.map((path, i): OneHost => {
      const connection = new HostConnection({
        path, boot: this.options.boot ?? NODE_BOOT_ID, server: this.options.nodeId, drain: i < paths.length - 1, log: (line) => { this.log(line); },
        here: (_hello, unknown) => { host.settled = false; void this.takeOver(host, unknown); },
        away: () => {
          this.breaks += 1;
          this.log(`the connection to the host at ${path} broke`);
        },
        taken: () => { host.taken = true; },
      });
      const host: OneHost = { connection, word: null, settled: false, owed: new Set(), over: new Set(), taken: false };
      return host;
    });
    for (const { connection } of this.hosts) connection.open();
  }

  /**
   * Takes over what a host tells of. When the connection breaks meanwhile, this stops where it is: the host tells of the
   * rest again, as it is by then.
   */
  private async takeOver(host: OneHost, programs: Held[]): Promise<void> {
    const word = host.word = Symbol('hello'), done = new Set<string>();
    /** A session that was resumed can have ended here twice. How it ended says the program that started last. */
    const isFormer = ({ id, startedAt, ended }: Held) => ended !== null && programs.some((other) => other.id === id && other.startedAt > startedAt);
    /** After every wait: is this still the last the host has said? */
    const still = () => { if (host.word !== word || !host.connection.isHere) throw new HostError('away', 'The connection broke while tm8 took over.'); };
    for (;;) {
      try {
        const rows = programs.length > 0 ? await this.liveRows() : new Map<string, LiveSession>();
        still();
        // Those that live come first: an ending is only written for a session that does not live.
        for (const held of [...programs].sort((a, b) => Number(a.ended !== null) - Number(b.ended !== null))) {
          if (done.has(held.epoch)) continue;
          if (isFormer(held)) this.forget(host, held.epoch);
          else await this.takeOne(host, held, rows.get(held.id), still);
          done.add(held.epoch);
        }
        await this.agree();
        still();
        host.settled = true;
        return this.look();
      } catch (error) {
        if (host.word !== word || (error instanceof HostError && error.code === 'away')) return;
        this.log(`taking over went wrong, and is tried again: ${error instanceof Error ? error.message : String(error)}`);
        await delay(AGAIN_MS, undefined, { ref: false });
      }
    }
  }

  /** The record and the terminals say the same of everybody who was taken over. */
  private async agree(): Promise<void> {
    const { pty, sessions } = this.takers!;
    for (const [id, { epoch }] of this.since) {
      if (pty.getEpoch(id) === epoch) continue;
      this.since.delete(id);
      if (!pty.hasSession(id)) this.ended.add(id);
    }
    if (this.since.size === 0) return;
    const rows = await this.liveRows();
    for (const id of this.since.keys()) {
      const row = rows.get(id);
      if (!row) {
        // Somebody stopped it in just this moment, and found no terminal to stop.
        this.log(`${id} was stopped while it was taken over`);
        await sessions.killRecordedEnding(id);
      } else if (row.status === 'spawning') {
        await untilAnswered(() => sessions.finishLaunch(id), (error) => { this.log(`the start of ${id} waits for the database: ${String(error)}`); })
          .catch((error: unknown) => { this.log(`the start of ${id} could not be recorded: ${String(error)}`); });
      }
    }
  }

  private async takeOne(host: OneHost, held: Held, row: LiveSession | undefined, still: () => void): Promise<void> {
    const { id, epoch } = held, tag = held.tag as TerminalTag | null, { pty, sessions, tools } = this.takers!;
    if (held.ended) {
      // Somebody stopped it, and that is written down. If its row lives, it was to start again, and that start is lost.
      if (held.leaving) return this.forget(host, epoch);
      if (!pty.hasSession(id)) this.ended.add(id);
      // Its end is written already, or another one of the same session lives. Or it was a login: nobody asks how that ended.
      if (!row || pty.hasSession(id) || row.kind === 'credential') return this.forget(host, epoch);
      host.owed.add(epoch);
    } else {
      const other = this.since.get(id);
      const why = !row ? 'its session has ended'
        : held.leaving ? 'it was told to end already'
        : row.kind === 'credential' ? 'it was a login'
        : row.claims === null && (row.kind === 'tool' || row.status === 'spawning') ? 'the person it worked for has no access any more'
        : row.status === 'spawning' && tag?.kind === 'agent' && tag.typed ? 'tm8 had not told it yet what to do'
        // One that this tm8 has started itself is the later one, too.
        : pty.hasSession(id) && (!other || other.startedAt >= held.startedAt) ? 'another one of the same session started later'
        : null;
      if (!row || why !== null) return this.end(host, held, why!);
      if (pty.hasSession(id)) {
        this.log(`${id} lives twice; the one that started first ends`);
        pty.kill(id, false);
      }
      this.since.set(id, { epoch, startedAt: held.startedAt });
    }

    const { claims, kind, status } = row;
    // The picture stands for everything before it. Without one the output comes from its beginning, as far as it is kept.
    const picture = held.mark === null ? null : await host.connection.ask<'note'>({ t: 'note', epoch });
    const watch = claims !== null && tag?.kind === 'tool' ? await tools?.takeOver(claims, id, tag) : null;
    still();
    if (claims !== null && kind === 'tool') sessions.adoptToolSession(claims, id);
    else sessions.adoptSession(claims, id);
    const from = picture?.at ?? 0;
    pty.adopt({
      sessionId: id, epoch, from, picture: picture?.note ?? null, before: held.out.to, sizes: held.sizes, activity: status === 'idle' ? 'idle' : 'busy',
      terminal: takeFromHost(host.connection, held, from, this.ties(host)),
    });
    watch?.();
  }

  /** Ends a program that nobody wants any more. Until it is gone, nobody is judged: its session could be resumed beside it. */
  private end(host: OneHost, held: Held, why: string): void {
    this.log(`ending ${held.id}: ${why}`);
    host.owed.add(held.epoch);
    const none = () => undefined, gone = () => { this.forget(host, held.epoch); };
    host.connection.adopt(held, { out: held.out.to }, { output: none, missing: none, refused: none, ended: gone, failed: gone, lost: gone }).hangUp();
  }

  /** Its end is written down, or there is nothing to write. */
  private forget(host: OneHost, epoch: string): void {
    host.owed.delete(epoch);
    if (this.startIsRecorded) host.connection.noted(epoch);
    else host.over.add(epoch);
    this.look();
  }

  private ties(host: OneHost): HostTies {
    return {
      log: (line) => { this.log(line); },
      // Its end has to be written before anybody starts again: the host after this one knows nothing of it.
      lost: (epoch) => { host.owed.add(epoch); },
      noted: (epoch) => { this.forget(host, epoch); },
    };
  }

  private async liveRows(): Promise<Map<string, LiveSession>> {
    const rows = await untilAnswered(() => readLiveSessions(this.options.db, this.options.nodeId),
      (error) => { this.log(`waiting for the database: ${error instanceof Error ? error.message : String(error)}`); });
    return new Map(rows.map((row) => [row.sessionId, row]));
  }

  private when(until: () => boolean): Promise<void> {
    if (until()) return Promise.resolve();
    return new Promise((go) => { this.waiting.push({ until, go }); });
  }

  private look(): void {
    this.waiting = this.waiting.filter(({ until, go }) => {
      if (!until()) return true;
      go();
      return false;
    });
  }

  private log(line: string): void {
    (this.options.log ?? ((said) => { console.log(`[session hosts] ${said}`); }))(line);
  }
}

/** The sockets that fit, by the number in the place of the star. Without a star it is that one, whether it is there yet or not. */
async function socketsAt(pattern: string): Promise<string[]> {
  const folder = dirname(pattern), [before, after] = basename(pattern).split('*');
  if (after === undefined) return [pattern];
  const number = (name: string) => Number(name.slice(before!.length, name.length - after.length));
  const names = await readdir(folder).catch(() => [] as string[]);
  return names.filter((name) => name.startsWith(before!) && name.endsWith(after) && Number.isInteger(number(name)))
    .sort((a, b) => number(a) - number(b)).map((name) => join(folder, name));
}
