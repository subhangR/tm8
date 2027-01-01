// @tm8/execution — PTY host seam types.
//
// These interfaces are the clean seam that replaces old maestro's concrete
// couplings (ILogger, SessionService, and the `ws` WebSocket type) so the PTY
// host core carries none of the old repo/file-store imports. tm8's SpawnService
// + the server's WS layer wire the real implementations in through params.

import type { AgentIsolation } from '../spawn/agent-isolation.js';
import type { TerminalHandle, TerminalStart, TerminalTag } from './terminal.js';

/**
 * Outcome of {@link PtyHostService.kill}, so an EXPLICIT caller (the terminate
 * path) can distinguish the three cases it must report differently:
 *   - `killed`    a tracked PTY entry existed and the process is now gone; entry
 *                 finalized. Covers both proc.kill() succeeding AND the
 *                 already-exited race (ESRCH) — both reach the same end-state.
 *   - `not_found` no tracked PTY entry for the id; nothing to kill (a no-op).
 *   - `error`     a tracked entry existed but proc.kill() threw a GENUINE
 *                 failure (e.g. EPERM). The entry is STILL finalized.
 */
export type PtyKillOutcome = 'killed' | 'not_found' | 'error';

/** Terminal work-session status derived from PTY exit code (single-writer, R29). */
export type PtySessionStatus = 'completed' | 'failed';

/**
 * Whether a LIVE PTY is currently producing output.
 *
 * Both values describe a running process — this is orthogonal to
 * {@link PtySessionStatus}, which only ever describes one that ended. An exited
 * PTY has no activity at all and reports neither.
 */
export type PtyActivity = 'busy' | 'idle';

/**
 * The raw evidence node-pty's `onExit` handed back for a session that just died.
 *
 * `null` in either field is a fact, not a gap: node-pty's own callback type
 * allows `signal` to be absent (POSIX processes ending by return, not by
 * signal), and `exitCode` can be legitimately unknowable on some platforms.
 * What this type exists to prevent is a THIRD kind of null that is NOT a fact
 * — never having asked at all. Before this type existed, `PtyHostService`'s
 * `onExit` destructured only `{ exitCode }`, discarding `signal` unconditionally
 * and collapsing `exitCode` itself into the coarse `PtySessionStatus` before
 * handing anything to `onSessionStatus` — so every `work_sessions` row this
 * process ever wrote for a died session had `exit_code` and `error` both NULL,
 * indistinguishable from a row nobody ever bothered to fill in.
 */
export interface PtyExitInfo {
  exitCode: number | null;
  signal: number | null;
  /** What only a session host can say. Left out for a terminal in this process. */
  host?: {
    /** When it ended: tm8 may have been away. */
    at: string;
    /** Whether the kernel ended it for memory. Null: this host cannot tell. */
    outOfMemory: boolean | null;
    /** The host is gone and everybody in it. Nobody saw this one end. */
    lost: boolean;
    /** Why it never ran. */
    problem?: { code: string; message: string };
  };
}

/**
 * Minimal structured logger seam (shape-compatible with old maestro's ILogger).
 * Defaults to a no-op inside the host when omitted.
 */
export interface Logger {
  error(message: string, error?: Error, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

/**
 * A live-output delivery target. Structurally satisfied by a `ws` WebSocket
 * (send/close/readyState), so the server WS layer passes real sockets; the
 * harness (and any in-process consumer) passes a plain object. `readyState`
 * follows the WebSocket convention: `1` === OPEN.
 */
export interface FrameSink {
  send(data: Buffer | string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
}

/** Parameters for spawning a server-hosted PTY. */
export interface PtySpawnParams {
  sessionId: string;
  /** Full command line, run via `shell -c <command>`. */
  command: string;
  cwd: string;
  env: Record<string, string>;
  cols?: number;
  rows?: number;
  /** What this is. A session host needs it for the tm8 after this one. */
  tag?: TerminalTag;
  /** Its Space, or null for what belongs to none. With `TM8_TENANT_USERS` it says which system user it runs as, and a start without it is refused. */
  space?: string | null;
}

/** A terminal that a session host kept while tm8 was away. */
export interface PtyAdoptParams {
  sessionId: string;
  /** The one it had: a browser that knows it goes on from its byte. */
  epoch: string;
  terminal: TerminalHandle;
  /** The byte its output comes from, and how the screen looked there. Without a picture it was still empty. */
  from: number;
  picture: string | null;
  /** How much it had printed when tm8 came. That says nothing about what it does now. */
  before: number;
  /** The sizes it had since `from`, each from a byte of its output on. */
  sizes: ReadonlyArray<{ at: number; cols: number; rows: number }>;
  /** What the record says it was doing. */
  activity: PtyActivity;
}

/**
 * Host construction options — ALL config arrives as plain params (no Config
 * object, no repo). The tunables default to the operational scars carried
 * verbatim from old maestro (16ms coalescing, 1 MiB output ring); override only
 * with a reason.
 */
export interface PtyHostOptions {
  logger?: Logger;
  /**
   * Single-writer status sink (R29). Called once when a PTY exits, with the
   * status derived from its exit code, AND the raw {@link PtyExitInfo} the exit
   * event actually reported — so the sink can record real evidence instead of
   * just the coarse completed/failed bucket. tm8's SpawnService wires this to a
   * graph work-command; old maestro wrote it straight to the session file store.
   */
  onSessionStatus?: (
    sessionId: string,
    status: PtySessionStatus,
    exitInfo: PtyExitInfo,
  ) => void | Promise<void>;
  /**
   * Two-signal prompt-delivery completion, keyed by the caller-supplied
   * `deliveryId` passed to {@link PtyHostService.deliverPrompt}. Fired once the
   * closed loop in `writePromptToEntry` CONCLUDES for that delivery — never at
   * admission, which `deliverPrompt`'s own returned `Promise<boolean>` already
   * answers fast (admitted into the FIFO or bound-rejected). A delivery-saga
   * caller settling a durable record must key off THIS callback, not the
   * admission boolean: the closed loop can legitimately still be running its
   * readiness gate or its Enter-retry verification loop long after admission
   * resolved, so settling on admission records a result before the write is
   * known to have actually left the composer. `'unknown'` covers every case the
   * closed loop cannot positively confirm as submitted (exhausted retries with
   * the text still verified present, or the delivery's PTY entry having been
   * replaced/exited mid-delivery) — never silently upgraded to `'delivered'`.
   * Never fired for a delivery admitted without a `deliveryId`. Mirrors
   * `onSessionStatus`'s shape on purpose: an injected side-effect off the
   * caller's await chain, not a new callback pattern.
   */
  onPromptSettled?: (
    sessionId: string,
    deliveryId: string,
    /** `refused`: nothing was typed. */
    outcome: 'delivered' | 'refused' | 'unknown',
    reason?: string,
  ) => void | Promise<void>;
  /**
   * Where Claude Code can have its records, for a session that was not started by this process. Where one that was has
   * them is known from its environment. See `open-dialog.ts`.
   */
  claudeConfigDirs?: (sessionId: string) => Promise<readonly string[]>;
  /**
   * BLOCK DETECTION — fires when a live PTY crosses the quiescence threshold in
   * either direction, and never for any other reason.
   *
   * This is the evidence behind the `needs-you` session presentation, which has
   * existed in the UI since R8 with nothing to fire it (the registry predicate
   * is `live && status === 'idle'`, and until this callback no code path ever
   * wrote `'idle'`). tm8's SpawnService wires it to the same graph transition
   * `onSessionStatus` uses, so the signal reaches every surface as an ordinary
   * entity change on the durable event spine rather than as a side-channel.
   *
   * WHAT IT MEASURES, EXACTLY: this PTY produced output at some point and has
   * now emitted nothing for {@link PtyHostOptions.idleAfterMs}. That is all. It
   * is deliberately NOT a claim that an agent is waiting on a human — a silent
   * `npm install` looks identical from here, and the only signal that could
   * tell them apart is a structured one from the agent itself, which tm8 does
   * not have (there is no hook integration in this repo). Consumers must render
   * what was measured — "no output for Ns" — and must never upgrade it into a
   * fabricated question. Mirrors `onSessionStatus`'s shape on purpose: an
   * injected side-effect off the hot path, not a new callback pattern.
   */
  onActivityChange?: (
    sessionId: string,
    activity: PtyActivity,
  ) => void | Promise<void>;
  /**
   * Silence after which a live PTY is reported `'idle'` (default 10s).
   *
   * Chosen well above `PROMPT_COLD_IDLE_MS` (1500ms), the constant that already
   * distinguishes "the composer settled" from the sub-second lulls a booting TUI
   * has between redraws: a threshold near that one would flap every time an
   * agent paused to think. Ten seconds of complete silence from a PTY that has
   * already spoken is a different kind of quiet.
   *
   * It is a DEFAULT, not a measurement. The delivery constants above were
   * derived by running against real agents and carry a warning against tidying
   * them; this one has not had that treatment yet and should get it before it is
   * treated as settled.
   */
  idleAfterMs?: number;
  /** Live output fan-out coalescing window (ms). SCAR: default 16. */
  coalesceMs?: number;
  /** Force a flush when this many bytes accumulate inside one window. Default 64 KiB. */
  coalesceMaxBytes?: number;
  /** Offset-tracked scrollback ring capacity (bytes). Default 1 MiB. */
  outputCapBytes?: number;
  /** Default shell when neither the spawn env nor process env sets SHELL. */
  defaultShell?: string;
  /** Opens a terminal, for example in a session host. Without it, node-pty does so in this process. */
  open?: (start: TerminalStart) => TerminalHandle;
  /**
   * Where agent sessions run (review F03). THREE-VALUED on purpose:
   * - omitted — read the host: `TM8_VAULT_AGENT_RUN_AS` unset is today's behaviour, and set but
   *   unenforceable THROWS here rather than spawning agents as the server (`resolveAgentIsolation`).
   * - `null` — explicitly off. What tests and the harness pass.
   * - a resolved {@link AgentIsolation} — wrap every PTY through the launcher as that uid.
   *
   * It is a construction option and not a per-spawn parameter deliberately: the fact the vault gate
   * consumes is "EVERY PTY this process spawns runs as an agent uid", and a per-call parameter is a
   * thing a new call site can forget.
   */
  agentIsolation?: AgentIsolation | null;
}

/**
 * Result of {@link PtyHostService.attach}: the resume handshake metadata plus
 * the sanitized scrollback that was already delivered through the sink. All
 * offsets are RAW byte positions in the same coordinate space as the live
 * stream — `next` is the authoritative offset the client snaps its receive
 * counter to (NOT `base + replay.length`, which may be sanitized shorter).
 */
export interface AttachResult {
  base: number;
  gap: number;
  next: number;
  /** Sanitized scrollback bytes delivered to the sink before live frames (may be empty). */
  replay: Buffer;
  /** `delta` = raw offset replay; `snapshot` = an evicted prefix restored from serialized terminal state. */
  replayKind: 'delta' | 'snapshot';
  /** Opaque per-spawn stream identity (#151); equality-only on the wire. */
  epoch: string;
  cols: number;
  rows: number;
}
