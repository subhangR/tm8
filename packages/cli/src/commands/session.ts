import { mcpSelectionFlag } from './mcp.js';
/**
 * `tm8 session liveness|spawn|terminate|attach` — the work-session lifecycle
 * (§4.13), projecting `execution.liveness`, `execution.spawn`,
 * `execution.terminate`, and `execution.streams.attach`.
 *
 * THE INTERNAL `execution.prompt` ROW IS NOT HERE, AND THAT IS THE POINT.
 * `execution.prompt` is INTERNAL. Only the audited Server-side delivery
 * principal may invoke it, it names `messages.post` as its public composite,
 * and no flag, alias, or debug path enables a caller-facing form. So this file
 * registers nothing for it and renders no invocation syntax for it: a command
 * line printed for an operation no caller may invoke is a promise the system
 * cannot keep, and an agent that reads one will spend its next turn trying to
 * use it. To reach a live session, store a durable message addressed to it —
 * persistence first, delivery second. `run.ts` already answers `session prompt`
 * with that pointer, which is why the failure is a signpost rather than
 * "unknown command".
 *
 * THREE RULES THIS FILE EXISTS TO KEEP:
 *
 *  - CLOSED SETS ARE CHECKED LOCALLY, OPEN QUESTIONS ARE NOT. `--workdir` and
 *    `--mode` name closed enumerations, so a typo is caught here with the set
 *    spelled out (exit 2, nothing sent). Whether a Project is trusted, whether
 *    this caller may spawn, and project trust are Server decisions.
 *    `worktree` joined the set when the node gained the manager, the
 *    provisioning saga and the reconciler — the discipline the design asks for
 *    is that a mode is not offered before it can be serviced, and this file
 *    kept it by omitting rather than sending-and-hoping. A node that cannot
 *    service the mode still refuses BY NAME; it never silently downgrades to
 *    the shared project directory.
 *  - TERMINATE IS DESTRUCTIVE. `--yes` is required (§7.5). `--force` changes
 *    HOW the process is stopped, never WHO may stop it, so it is an ordinary
 *    optional flag and adds no confirmation of its own.
 *  - INTERACTIVE BYTES ARE NOT DTO OUTPUT. `session attach` returns a
 *    `StreamAttachGrant`; the terminal bytes arrive later over the socket the
 *    grant names. `--format json` therefore IMPLIES `--grant-only`, and the
 *    implication is structural rather than advisory — under a structured format
 *    the socket is never opened at all, because opening one and then refusing
 *    to print it would be a side effect nobody asked for.
 *
 * THE GRANT URL IS NOT A HARDCODED PATH. Every request in this package binds
 * through `bindPath(<operationName>, params)` and there is no URL literal here.
 * The WebSocket the streaming branch dials is the one the SERVER handed back in
 * `grant.url` — transport only the Server knows, resolved against the same base
 * URL the grant came from. A literal `/v2/ws` written here would be exactly the
 * drift the closed catalog exists to prevent.
 */
import { readTextSource } from '../args.js';
import { requireSpace } from '../context.js';
import { InterruptedError } from '../errors.js';
import { CliError, EXIT_CONFLICT, EXIT_OK, EXIT_USAGE, EXIT_WAIT_TIMEOUT, type ExitCode } from '../exit.js';
import { refuseMutationId, resolveMutationId } from '../mutation.js';
import { clientFor, observedInvoke } from '../discovery/observe.js';
import {
  PTY_GRANT_PROTOCOL_PREFIX,
  PTY_WS_PROTOCOL,
  type SessionJournalPage,
  type SessionLaunchRecord,
  type SessionTranscriptPage,
  type WorkSessionBootPhase,
  type WorkSessionBootState,
} from '@tm8/contract';
import type { CommandContext, CommandModule } from '../run.js';
import { callerMutationId, spawnPostureText, spawnedWorktreeId, successReceipt } from '../receipt.js';
import { errorInput, withErrorReceipt } from '../receipt-error.js';
import { isRecord } from '../guards.js';
import { resolveLaunchModelFlags } from '../launch-model-flags.js';

/** §4.13's closed workdir set. Kept as a tuple so the diagnostic renders it. */
const WORKDIRS = ['project', 'scratch', 'worktree'] as const;
type WorkdirMode = (typeof WORKDIRS)[number];

/** §4.13's closed session-mode set. */
const SESSION_MODES = ['worker', 'coordinator', 'coordinated-worker', 'coordinated-coordinator', 'dispatcher'] as const;
type SessionMode = (typeof SESSION_MODES)[number];

/**
 * The closed access-posture set, spelled exactly as `ExecutionSpawnInput`
 * accepts it. Omitting the flag is NOT the same as sending a default: an absent
 * `accessMode` is what lets the Server apply its precedence chain, of which
 * "inherit the spawning session's posture" is one link.
 */
const ACCESS_MODES = ['safe', 'acceptEdits', 'auto', 'plan', 'fullAccess'] as const;
type AccessMode = (typeof ACCESS_MODES)[number];

/** The provider-independent launch reasoning levels accepted by the contract. */
const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * `--credential-source` (design 01a0cfa8 §4). Repeatable, one provider each:
 * `anthropic=member`, `openai=node`, `github=space`, or `anthropic=space:<id>`
 * to pin one space credential over the space default. A bare source with no
 * provider is the deprecated scalar every provider falls back to.
 *
 * Only a SPACE credential can be named, and only by its own id: there is no
 * spelling that names an account (I1). Whether the caller may use that id is
 * the server's question — it re-checks membership at spawn and at resume.
 */
const CREDENTIAL_SOURCES = ['member', 'space', 'node'] as const;
type CredentialSourceFlag = (typeof CREDENTIAL_SOURCES)[number];
const CREDENTIAL_SOURCE_PROVIDERS = ['anthropic', 'openai', 'github'] as const;
type CredentialSourceProvider = (typeof CREDENTIAL_SOURCE_PROVIDERS)[number];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParsedCredentialSources {
  credentialSource?: CredentialSourceFlag;
  credentialSources?: Partial<Record<CredentialSourceProvider, CredentialSourceFlag>>;
  spaceCredentialIds?: Partial<Record<CredentialSourceProvider, string>>;
}

export function parseCredentialSourceFlags(raws: readonly string[]): ParsedCredentialSources {
  const usage = (detail: string): CliError =>
    new CliError(`--credential-source ${detail}`, EXIT_USAGE, {
      hint: `expects <provider>=member|space|node or <provider>=space:<space-credential-id> (provider ${CREDENTIAL_SOURCE_PROVIDERS.join('|')}), or a bare member|space|node for every provider`,
    });
  const out: ParsedCredentialSources = {};
  for (const raw of raws) {
    const eq = raw.indexOf('=');
    if (eq < 0) {
      const scalar = CREDENTIAL_SOURCES.find((s) => s === raw);
      if (scalar === undefined) throw usage(`got ${JSON.stringify(raw)}`);
      if (out.credentialSource !== undefined) throw usage('names the all-provider source twice');
      out.credentialSource = scalar;
      continue;
    }
    const providerRaw = raw.slice(0, eq);
    const provider = CREDENTIAL_SOURCE_PROVIDERS.find((p) => p === providerRaw);
    if (provider === undefined) throw usage(`names unknown provider ${JSON.stringify(providerRaw)}`);
    const value = raw.slice(eq + 1);
    const colon = value.indexOf(':');
    const sourceRaw = colon < 0 ? value : value.slice(0, colon);
    const source = CREDENTIAL_SOURCES.find((s) => s === sourceRaw);
    if (source === undefined) throw usage(`got ${JSON.stringify(raw)}`);
    if (out.credentialSources?.[provider] !== undefined) throw usage(`names ${provider} twice`);
    (out.credentialSources ??= {})[provider] = source;
    if (colon >= 0) {
      const id = value.slice(colon + 1);
      if (source !== 'space') throw usage(`pins an id on ${provider}=${source}; only a space credential can be pinned`);
      if (!UUID_RE.test(id)) throw usage(`pins ${JSON.stringify(id)}, which is not a space credential id`);
      (out.spaceCredentialIds ??= {})[provider] = id;
    }
  }
  return out;
}

/** §4.13's closed attach-mode set. `view` observes; `drive` owns the terminal. */
const ATTACH_MODES = ['view', 'drive'] as const;
type AttachMode = (typeof ATTACH_MODES)[number];

/**
 * The two sharing dials (187), spelled exactly as `set_work_session_sharing`
 * accepts them. They are SEPARATE on purpose: watching and typing are
 * different grants, so opening a session to the space never implies handing
 * anyone the keyboard.
 *
 * `explicit` is accepted by the server and is deliberately NOT offered here.
 * The attach gate tests `share_mode = 'none'`, so `explicit` behaves exactly
 * like `space` today — a per-person list is a schema that does not exist yet.
 * Offering the word would let a caller believe they had narrowed a session
 * they had in fact opened to everyone, which is the worst direction for a
 * sharing control to be wrong in.
 */
const SHARE_MODES = ['none', 'space'] as const;
type ShareMode = (typeof SHARE_MODES)[number];
const DRIVE_MODES = ['owner', 'space'] as const;
type DriveMode = (typeof DRIVE_MODES)[number];

/**
 * A closed-set option. The diagnostic names the WHOLE set rather than just
 * rejecting the value: a caller who wrote `--mode watch` has a wrong model of
 * the vocabulary, and telling them only that `watch` is wrong leaves them
 * guessing a second time.
 */
function closed<T extends string>(
  flag: string,
  raw: string | undefined,
  allowed: readonly T[],
): T | undefined {
  if (raw === undefined) return undefined;
  const found = allowed.find((a) => a === raw);
  if (found === undefined) {
    throw new CliError(
      `--${flag} expects ${allowed.join('|')}, got ${JSON.stringify(raw)}`,
      EXIT_USAGE,
    );
  }
  return found;
}

/**
 * The `<work-session-id>` every per-session command takes. Named in the
 * diagnostic exactly as §4.13 spells it, so the message and the syntax the
 * caller just read use one vocabulary.
 */
function requireSessionId(command: string, raw: string | undefined): string {
  if (raw === undefined || raw.length === 0) {
    throw new CliError(`tm8 ${command} requires a <work-session-id>`, EXIT_USAGE, {
      hint: 'a work session is an entity; its id is what `tm8 session spawn` printed',
    });
  }
  return raw;
}

/** §7.5: a destructive operation is never inferred from context. */
function requireConfirmation(command: string, cmd: CommandContext): void {
  if (!cmd.options.bool('yes')) {
    throw new CliError(`tm8 ${command} is destructive and requires --yes`, EXIT_USAGE);
  }
}

async function sessionLiveness(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session liveness', cmd.options.value('mutation-id'));
  const spaceId = requireSpace(cmd.ctx);
  const snapshot = await observedInvoke<ExecutionLivenessDto>(
    clientFor(cmd.ctx),
    'execution.liveness',
    { params: { spaceId } },
  );
  cmd.out.data(snapshot, renderLiveness);
  return EXIT_OK;
}

/**
 * `tm8 session journal <id>` — what a session's own `tm8` invocations did.
 *
 * The bytes are written by the teammate's CLI processes into a file on the
 * node; this command is the read side of that, and the same projection the
 * Debug surface renders.
 */
async function sessionJournal(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session journal', cmd.options.value('mutation-id'));
  const workSessionId = cmd.args[0];
  if (workSessionId === undefined) {
    throw new CliError('tm8 session journal requires a work-session id', EXIT_USAGE, {
      hint: 'find one with `tm8 session liveness` or `tm8 entity query`',
    });
  }
  const query: Record<string, string> = {};
  const limit = cmd.options.value('limit');
  if (limit !== undefined) query.limit = limit;
  const before = cmd.options.value('before');
  if (before !== undefined) query.before = before;

  const page = await observedInvoke<SessionJournalPage>(
    clientFor(cmd.ctx),
    'execution.journal',
    { params: { workSessionId }, query },
  );
  cmd.out.data(page, renderJournal);
  return EXIT_OK;
}

function renderJournal(page: SessionJournalPage): string {
  if (!page.available) {
    // An explained empty, never a zero: "no commands" and "no journal" are
    // different facts and the caller must be able to tell them apart.
    const why = page.unavailableReason === 'unreadable'
      ? 'its journal file could not be read'
      : 'it has no journal file — the session predates command journalling, or ran without it';
    return `no journal for ${page.sessionId}: ${why}`;
  }
  const t = page.totals;
  const lines = [
    `${String(t.invocations)} tm8 commands, ${String(t.failed)} failed`,
    // The estimator is named on the same line as the numbers it produced, so
    // the estimate can never be read as a measurement.
    `~${String(t.agentToCliEst)} tokens out, ~${String(t.cliToAgentEst)} tokens in (estimated, ${t.estimator})`,
    'CLI boundary only — not the model provider’s reported usage.',
    'Only `tm8` commands are recorded; other shell commands are not.',
  ];
  if (t.malformed > 0) {
    lines.push(
      t.malformed === 1
        ? '1 unreadable record was skipped'
        : `${String(t.malformed)} unreadable records were skipped`,
    );
  }
  lines.push('');
  for (const r of page.records) {
    const when = r.startedAt.slice(11, 19);
    const cmdText = r.command.path.join(' ') || '(unresolved)';
    const calls = r.calls.length === 1 ? '1 call' : `${String(r.calls.length)} calls`;
    lines.push(
      `${when}  ${cmdText.padEnd(24)} exit ${String(r.result.exitCode)}  ${String(r.durationMs)}ms  ${calls}  ` +
        `~${String(r.tokens.agentToCli)}↑ ~${String(r.tokens.cliToAgent)}↓`,
    );
  }
  if (page.hasMore) lines.push('', '(older records exist — page back with --before)');
  return lines.join('\n');
}

/**
 * `tm8 session launch <id>` — what a session was TOLD at spawn.
 *
 * The journal answers "what did this agent DO". This answers "what was this
 * agent GIVEN": the composed manifest, the environment variable NAMES, and the
 * two prompt channels as the bytes that were actually sent.
 */
async function sessionLaunch(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session launch', cmd.options.value('mutation-id'));
  const workSessionId = cmd.args[0];
  if (workSessionId === undefined) {
    throw new CliError('tm8 session launch requires a work-session id', EXIT_USAGE, {
      hint: 'find one with `tm8 session liveness` or `tm8 entity query`',
    });
  }
  const record = await observedInvoke<SessionLaunchRecord>(
    clientFor(cmd.ctx),
    'execution.launch',
    { params: { workSessionId } },
  );
  cmd.out.data(record, renderLaunch);
  return EXIT_OK;
}

function renderLaunch(record: SessionLaunchRecord): string {
  if (!record.available) {
    // An explained empty: "no manifest recorded" is a different fact from "a
    // manifest with nothing in it", and an unreadable session looks the same as
    // one that has none, on purpose.
    return `no launch record for ${record.sessionId}: no manifest was recorded for it, `
      + 'or it is not readable by this caller';
  }
  const lines: string[] = [];
  if (record.recordedAt !== null) lines.push(`recorded at ${record.recordedAt}`);

  const m = record.manifest;
  if (m === null) {
    lines.push('manifest: recorded, but not a JSON object — shown raw under --format json');
  } else {
    lines.push('', 'manifest:', JSON.stringify(m, null, 2));
  }

  lines.push('');
  if (record.envVarNames.length === 0) {
    lines.push('environment: no variable names recorded');
  } else {
    // Names, never values. The storage guard enforces this; saying so here
    // stops a reader concluding the values were merely omitted from the render.
    lines.push(`environment (${String(record.envVarNames.length)} names; values are never recorded):`);
    for (const name of record.envVarNames) lines.push(`  ${name}`);
  }

  lines.push('');
  if (record.prompts.unavailableReason === 'not_recorded') {
    lines.push('prompts: not recorded — this session was launched before prompt capture existed');
  } else {
    lines.push('system prompt:', record.prompts.system ?? '  (none sent)');
    lines.push('', 'task prompt:', record.prompts.task ?? '  (none sent)');
  }
  return lines.join('\n');
}

/**
 * `tm8 session transcript <id>` — what a session's agent SAID.
 *
 * The third face of a session: `launch` is what it was TOLD, `journal` is what
 * it DID through tm8, and this is what it actually said back. The bytes are the
 * agent's OWN transcript file on the node — not the terminal, whose scrollback
 * is ANSI repaints, and not the journal, which records no model output at all.
 */
async function sessionTranscript(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session transcript', cmd.options.value('mutation-id'));
  const workSessionId = cmd.args[0];
  if (workSessionId === undefined) {
    throw new CliError('tm8 session transcript requires a work-session id', EXIT_USAGE, {
      hint: 'find one with `tm8 session liveness` or `tm8 entity query`',
    });
  }
  const query: Record<string, string> = {};
  const last = cmd.options.value('last');
  if (last !== undefined) query.last = last;

  const page = await observedInvoke<SessionTranscriptPage>(
    clientFor(cmd.ctx),
    'execution.transcript',
    { params: { workSessionId }, query },
  );
  cmd.out.data(page, renderTranscript);
  return EXIT_OK;
}

function renderTranscript(page: SessionTranscriptPage): string {
  if (!page.available) {
    // Four different facts, four different sentences. "No transcript" and "this
    // agent does not write one" lead to opposite next actions.
    const why = {
      no_native_session_id:
        'its native session id was never recorded, so its transcript cannot be located',
      unsupported_agent_tool:
        'it runs an agent tool that writes no transcript tm8 can read',
      no_transcript_file:
        'its agent has not written a transcript yet, or the file has been removed',
      unreadable: 'its transcript file could not be read',
    }[page.unavailableReason ?? 'no_transcript_file'];
    return `no transcript for ${page.sessionId}: ${why}`;
  }

  const lines: string[] = [];
  const s = page.stats;
  if (s === null) {
    lines.push('(no statistics recorded for this transcript)');
    return lines.join('\n');
  }
  const tokens = [
    s.inputTokens === null ? null : `${String(s.inputTokens)} in`,
    s.outputTokens === null ? null : `${String(s.outputTokens)} out`,
    s.cacheReadTokens === null ? null : `${String(s.cacheReadTokens)} cache read`,
  ].filter((p): p is string => p !== null);

  lines.push(
    `${page.agentTool ?? 'agent'}${s.models.length > 0 ? ` (${s.models.join(', ')})` : ''}`,
    `${String(s.userMessages)} user / ${String(s.assistantMessages)} assistant turns, ` +
      `${String(s.toolCalls)} tool calls`,
    tokens.length > 0 ? `tokens: ${tokens.join(', ')}` : 'tokens: not reported',
  );
  if (s.tools.length > 0) {
    lines.push(`tools: ${s.tools.map((t) => `${t.name}×${String(t.count)}`).join(' ')}`);
  }
  if (s.partial) {
    // The counts describe the WINDOW, not the session. Saying so is the
    // difference between a statistic and a wrong statistic.
    lines.push('(tail only — these counts cover the part of the transcript that was read, not the whole session)');
  }
  if (page.malformed > 0) {
    lines.push(`${String(page.malformed)} unreadable records were skipped`);
  }
  if (page.stuck !== null) {
    lines.push(
      `POSSIBLY STUCK: ${String(page.stuck.toolCallsSinceText)} tool calls with no prose` +
        (page.stuck.silentMs > 0
          ? `, silent ${String(Math.round(page.stuck.silentMs / 1000))}s`
          : '') +
        ' — a heuristic, not a liveness check (`tm8 session liveness`)',
    );
  }

  lines.push('');
  for (const e of page.entries) {
    const when = e.at === null ? '        ' : e.at.slice(11, 19);
    lines.push(`${when}  ${e.source}: ${e.text}${e.truncated ? ' …' : ''}`);
  }
  if (page.entries.length === 0) lines.push('(no turns in the read window)');
  return lines.join('\n');
}

interface ExecutionLivenessDto {
  liveEntityIds?: unknown;
  nodeBootId?: unknown;
  checkedAt?: unknown;
  capacity?: { used?: unknown; total?: unknown };
}

async function sessionSpawn(cmd: CommandContext): Promise<ExitCode> {
  const spaceId = requireSpace(cmd.ctx);
  const teamMemberId = cmd.options.value('teammate');
  if (teamMemberId === undefined) {
    throw new CliError('tm8 session spawn requires --teammate <team-member-id>', EXIT_USAGE, {
      hint: 'a session runs a Teammate persona; authorization resolves through its owner',
    });
  }

  const workdir = closed<WorkdirMode>('workdir', cmd.options.value('workdir'), WORKDIRS);
  const mode = closed<SessionMode>('mode', cmd.options.value('mode'), SESSION_MODES);
  const accessMode = closed<AccessMode>('access-mode', cmd.options.value('access-mode'), ACCESS_MODES);
  const reasoningEffort = closed<ReasoningEffort>(
    'reasoning-effort',
    cmd.options.value('reasoning-effort'),
    REASONING_EFFORTS,
  );
  const taskIds = cmd.options.values('task');
  const storyId = cmd.options.value('story');
  if (storyId !== undefined && (taskIds.length > 0 || cmd.options.bool('force-new-task'))) {
    throw new CliError('--story cannot be combined with --task or --force-new-task', EXIT_USAGE);
  }
  const projectId = cmd.options.value('launch-project');
  const profileId = cmd.options.value('interaction-profile');
  // Per-spawn provider/model override: the teammate keeps its persona, this
  // one session runs on the named tool and model. Resolved against the launch
  // catalog so a short name (`neon`) or tool alias (`agy`) lands on real ids.
  const { model, agentTool } = resolveLaunchModelFlags(
    cmd.options.value('model'),
    cmd.options.value('agent-tool'),
    reasoningEffort,
  );
  const title = cmd.options.value('title');
  const contextSource = cmd.options.value('context');

  const mutationId = resolveMutationId(cmd.options.value('mutation-id'));
  const body: Record<string, unknown> = {
    clientMutationId: mutationId,
    spaceId,
    teamMemberId,
  };
  // A spawned agent already carries its own work_session id in process
  // context. Forwarding it makes the server-created session a real child of
  // the spawner; an ordinary human shell has no session id and stays a root.
  if (cmd.ctx.sessionId) body.parentSessionId = cmd.ctx.sessionId;
  if (taskIds.length > 0) body.taskIds = taskIds;
  if (storyId !== undefined) body.storyId = storyId;
  const aboutId = cmd.options.value('about');
  if (aboutId !== undefined) body.aboutEntityId = aboutId;
  if (projectId !== undefined) body.projectId = projectId;
  // `SpawnWorkdir` is a discriminated union, not a bare string.
  //
  // `--base-ref` is a SYMBOLIC ref and belongs only to the worktree variant,
  // whose members are `.strict()`: sending it alongside project or scratch
  // would be a parse failure at the facade, so it is refused here with the
  // reason spelled out rather than as a 400 the caller has to decode. There is
  // deliberately no `--path` flag of any kind — the server computes every
  // checkout path, and a CLI that accepted one would be arguing with that.
  const baseRef = cmd.options.value('base-ref');
  if (baseRef !== undefined && workdir !== 'worktree') {
    throw new CliError('--base-ref applies only to --workdir worktree', EXIT_USAGE, {
      hint: 'project and scratch sessions have no base ref to resolve',
    });
  }
  if (workdir !== undefined) {
    body.workdir =
      workdir === 'worktree' && baseRef !== undefined ? { mode: workdir, baseRef } : { mode: workdir };
  }
  if (cmd.options.bool('confirm-untrusted')) body.confirmUntrusted = true;
  /*
   * Launching a non-task subject REUSES the newest open task already derived
   * from it — which is what "continue this thread's work" wants and what
   * "start a second, separate piece of work here" must not get. This flag is
   * the only way to say the latter, so without it the capability exists in the
   * schema and is unreachable from the one surface an agent actually has.
   */
  if (cmd.options.bool('force-new-task')) body.forceNewTask = true;
  // A human-principal question the SERVER owns: supplying this as an agent or
  // through `--as` is refused there, not pre-judged here.
  if (profileId !== undefined) body.interactionProfileId = profileId;
  if (mode !== undefined) body.mode = mode;
  // Sent ONLY when the caller named one. A spawned agent that omits this gets
  // its parent session's posture rather than the persona default — see
  // `resolveLaunchConfig`. Sending a value here is how a coordinator hands a
  // child LESS than it holds, which is the only direction worth spelling out.
  if (accessMode !== undefined) body.accessMode = accessMode;
  if (reasoningEffort !== undefined) body.reasoningEffort = reasoningEffort;
  // Sent ONLY when named, like `accessMode`: an absent source is what lets a
  // child inherit its spawner's exact credential rather than re-resolving.
  const mcpSelections = await mcpSelectionFlag(cmd);
  if (mcpSelections !== undefined) body.mcpSelections = mcpSelections;
  const credentials = parseCredentialSourceFlags(cmd.options.values('credential-source'));
  if (credentials.credentialSource !== undefined) body.credentialSource = credentials.credentialSource;
  if (credentials.credentialSources !== undefined) body.credentialSources = credentials.credentialSources;
  if (credentials.spaceCredentialIds !== undefined) body.spaceCredentialIds = credentials.spaceCredentialIds;
  if (model !== undefined) body.model = model;
  if (agentTool !== undefined) body.agentTool = agentTool;
  if (title !== undefined) body.title = title;
  // `--context` is LAUNCH-MANIFEST context, not a runtime prompt. It is
  // appended to the composed manifest at spawn and never delivered to a
  // running session — that path is a message.
  if (contextSource !== undefined) body.promptExtra = await readTextSource(contextSource);
  // `--memory` names memory ENTITIES (056) to append to the persona's working
  // set for this session only — a spawn-time hand-off, never a graph write.
  const memoryIds = cmd.options.values('memory');
  if (memoryIds.length > 0) body.memoryIds = memoryIds;
  // The CLI (and the dispatcher, which spawns through it) never selects: every
  // group keeps its defaults, and the launch audit says why (design 01a0d348
  // §5.2). Audit-only — it changes nothing the session loads.
  body.selectionReasons = { memories: 'cli', skills: 'cli', references: 'cli' };
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const admitted = await withErrorReceipt(cmd, errorInput(cmd, 'session.spawn', { mutationId }), () =>
    observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.spawn', { body }));
  const data = cmd.options.bool('no-wait') ? admitted : await awaitSpawnedSession(cmd, admitted);
  const workdirPath =
    cmd.out.receipts === 'receipt' ? await spawnedWorktreePath(cmd, data) : undefined;
  cmd.out.mutation('session.spawn', data, renderSpawned, () =>
    successReceipt('session.spawn', data, {
      ...callerMutationId(cmd.options),
      ...(workdirPath === undefined ? {} : { workdirPath }),
    }));
  return EXIT_OK;
}

/** How long `session spawn` follows a boot: the old HTTP floor, the longest a launch was ever given. */
const SPAWN_WAIT_MS = 180_000;
const SPAWN_POLL_MS = 400;

/**
 * Follow an admitted launch until its session is running (404).
 *
 * `execution.spawn` answers at ADMISSION — the row exists, `spawning`, boot
 * phase `admitted` — and the server boots the session afterwards, recording
 * each phase on the row. This reads the session until it is `running`,
 * printing every phase the first time it is seen, and then answers with what
 * the old synchronous spawn answered: the session as it now is, and the
 * posture receipt (`launch`), which exists only once the boot has resolved the
 * credentials and is read back from the session's launch record.
 *
 * A failed boot exits 6 (conflict) with the row's own reason: retrying with
 * the SAME mutation id would replay the failed launch, so the retry must be
 * deliberate. A boot still running at the deadline exits 13; the session keeps
 * booting on the server and its row says where it is. A server that predates
 * admission answers once the session runs, so there is nothing to wait for.
 */
async function awaitSpawnedSession(cmd: CommandContext, admitted: unknown): Promise<unknown> {
  const result = isRecord(admitted) ? admitted : {};
  const entity = isRecord(result.entity) ? result.entity : undefined;
  const sessionId = typeof entity?.id === 'string' ? entity.id : undefined;
  if (entity === undefined || sessionId === undefined) return admitted;
  const first = isRecord(entity.state) ? entity.state : {};
  // Only an ADMITTED answer (the session still `spawning`) has a boot to
  // follow; a server that predates admission answered once the session ran.
  if (first.status !== 'spawning') return admitted;

  // Polled with the one-row boot read, not the entity detail: the detail is
  // the read the admission itself pays for, and a dozen waiting CLIs re-reading
  // it every poll would slow the very launches they wait on.
  const deadline = Date.now() + SPAWN_WAIT_MS;
  let state: WorkSessionBootState = {
    sessionId,
    status: (typeof first.status === 'string' ? first.status : 'spawning') as WorkSessionBootState['status'],
    ...(typeof first.bootPhase === 'string' ? { bootPhase: first.bootPhase as WorkSessionBootPhase } : {}),
    endedReason: typeof first.endedReason === 'string' ? first.endedReason : null,
  };
  let shown: string | undefined;
  for (;;) {
    if (state.bootPhase !== undefined && state.bootPhase !== shown) {
      cmd.out.note(`session ${sessionId}: ${state.bootPhase}`);
      shown = state.bootPhase;
    }
    // Started. A session that already ENDED after a live boot (a short task, a
    // replay of a launch that ran, a stop once it was up) started too: telling
    // the person to launch again would make a duplicate.
    if (state.status === 'running' || state.status === 'idle' || state.bootPhase === 'live') break;
    if (state.status === 'failed' || state.bootPhase === 'failed') {
      throw new CliError(`session ${sessionId} did not start: ${state.endedReason ?? 'its boot failed'}`, EXIT_CONFLICT, {
        hint: `the reason is on the session (tm8 entity context ${sessionId}); retry with a new --mutation-id`,
      });
    }
    if (state.status === 'exited') {
      // Ended before it reported live, on a row without boot phases: it was
      // stopped while starting, not refused. Nothing to retry automatically.
      throw new CliError(`session ${sessionId} was stopped before it finished starting`, EXIT_CONFLICT, {
        hint: `tm8 entity context ${sessionId}`,
      });
    }
    if (Date.now() >= deadline) {
      throw new CliError(
        `session ${sessionId} is still starting (${state.bootPhase ?? state.status}) after ${String(SPAWN_WAIT_MS / 1000)}s`,
        EXIT_WAIT_TIMEOUT,
        { hint: `it keeps booting on the server; follow it with tm8 entity context ${sessionId}` },
      );
    }
    await new Promise((resolve) => setTimeout(resolve, SPAWN_POLL_MS));
    state = await clientFor(cmd.ctx).invoke<WorkSessionBootState>('execution.bootState', {
      params: { workSessionId: sessionId },
    });
  }
  // Once, at the end: the session as it now is, and its posture receipt.
  const [fresh, launch] = await Promise.all([
    clientFor(cmd.ctx).invoke<unknown>('entities.get', { params: { id: sessionId } }).catch(() => entity),
    result.launch !== undefined ? Promise.resolve(result.launch) : bootedLaunchReceipt(cmd, sessionId),
  ]);
  return { ...result, entity: isRecord(fresh) ? fresh : entity, ...(launch === undefined ? {} : { launch }) };
}

/** The posture receipt of a booted session, from its launch record. Best effort: absent is honest. */
async function bootedLaunchReceipt(cmd: CommandContext, sessionId: string): Promise<unknown> {
  try {
    const record = await clientFor(cmd.ctx).invoke<SessionLaunchRecord>('execution.launch', {
      params: { workSessionId: sessionId },
    });
    return record.launch;
  } catch {
    return undefined;
  }
}

/**
 * The checkout path a spawned worktree session works in — the one receipt
 * fact the spawn result does not carry (the worktree rides it as a SUMMARY,
 * which has its branch but not its path). One bounded read, receipt mode only,
 * and best effort: the spawn has already landed, so a failed read drops
 * `workdir.path` rather than failing the command. Phase 2's server receipt
 * supplies the path directly and retires this read.
 */
async function spawnedWorktreePath(cmd: CommandContext, data: unknown): Promise<string | undefined> {
  const worktreeId = spawnedWorktreeId(data);
  if (worktreeId === undefined) return undefined;
  try {
    const worktree = await clientFor(cmd.ctx).invoke<{ content?: { path?: unknown } }>('entities.get', {
      params: { id: worktreeId },
    });
    const path = worktree?.content?.path;
    return typeof path === 'string' && path !== '' ? path : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `tm8 session dispatch <subject-entity-id>` — the sibling of `session spawn`
 * for when you do NOT know who should do it.
 *
 * Note what this does not accept: no `--teammate`, no `--model`, no `--mode`.
 * Choosing those IS the dispatcher's job, and a flag here would let a caller
 * make every one of those choices and still call the result a dispatch. The
 * whole request is a subject, an optional steer, and a mutation id.
 */
async function sessionDispatch(cmd: CommandContext): Promise<ExitCode> {
  const spaceId = requireSpace(cmd.ctx);
  const subjectId = cmd.args[0];
  if (subjectId === undefined || subjectId === '') {
    throw new CliError('tm8 session dispatch requires <subject-entity-id>', EXIT_USAGE, {
      hint: 'any launchable entity; the Server derives its task the same way --task does',
    });
  }

  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
    spaceId,
    subjectId,
  };
  const note = cmd.options.value('note');
  if (note !== undefined) body.note = note;
  // Same reuse-versus-fresh choice as `spawn` — see the note there.
  if (cmd.options.bool('force-new-task')) body.forceNewTask = true;
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.dispatch', { body });
  cmd.out.data(data, renderDispatched);
  return EXIT_OK;
}

/**
 * `tm8 session resume <work-session-id>` — bring an exited session back with
 * its agent's conversation restored. Everything about WHAT gets resumed
 * (persona, project, model, the provider-native session id) is Server-owned
 * graph truth; the CLI sends nothing but the target and the mutation id, so
 * there is nothing here for a caller to get wrong.
 */
async function sessionResume(cmd: CommandContext): Promise<ExitCode> {
  const id = requireSessionId('session resume', cmd.args[0]);

  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
  };
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.resume', {
    params: { id },
    body,
  });
  cmd.out.data(data, renderSpawned);
  return EXIT_OK;
}

/**
 * `tm8 session complete [<work-session-id>] [--receipt <message-id>]
 * [--keep-process | --close-process]` (Spec D1 §4.1). Settles the session's OUTCOME as
 * completed: every claim must be done, in review, blocked or released first
 * (`claims_open` lists the rest), and a close-out message on the anchor is the
 * receipt — the latest one unless `--receipt` names it. Run from inside a
 * session, the id defaults to that session (`TM8_SESSION_ID`). The process
 * then closes (the server answers first) unless `--keep-process`, or it still
 * has live sessions it launched — `--close-process` closes it anyway.
 */
async function sessionComplete(cmd: CommandContext): Promise<ExitCode> {
  const id = cmd.args[0] ?? cmd.ctx.sessionId;
  if (id === undefined || id.length === 0) {
    throw new CliError('tm8 session complete requires a <work-session-id>', EXIT_USAGE, {
      hint: 'inside a tm8 session it defaults to that session (TM8_SESSION_ID)',
    });
  }
  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
  };
  const receipt = cmd.options.value('receipt');
  if (receipt !== undefined) body.receiptMessageId = receipt;
  const keep = cmd.options.bool('keep-process');
  const close = cmd.options.bool('close-process');
  if (keep && close) {
    throw new CliError('--keep-process and --close-process are exclusive', EXIT_USAGE, {
      hint: 'the process closes by default; --keep-process leaves it open',
    });
  }
  if (close) body.closeProcess = true;
  if (keep) body.closeProcess = false;
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.complete', {
    params: { id },
    body,
  });
  cmd.out.data(data, renderCompleted);
  return EXIT_OK;
}

/**
 * `tm8 session terminate` (Spec D1 §4.2). Terminate closes a PROCESS. While
 * the session's work is open it also decides what happens to the work:
 * `--stop` (end it without completing — claims released, Stopped tab; also
 * the default) or `--complete` (run `session complete` first, then close). On a completed
 * session neither is needed: it only closes the process. `--mark-lost`
 * records a process that is already gone (the reaper, now).
 */
async function sessionTerminate(cmd: CommandContext): Promise<ExitCode> {
  const id = requireSessionId('session terminate', cmd.args[0]);
  requireConfirmation('session terminate', cmd);
  const stop = cmd.options.bool('stop');
  const complete = cmd.options.bool('complete');
  const markLost = cmd.options.bool('mark-lost');
  if ([stop, complete, markLost].filter(Boolean).length > 1) {
    throw new CliError('--stop, --complete and --mark-lost are exclusive', EXIT_USAGE, {
      hint: '--stop ends the work without completing; --complete completes it first; --mark-lost records a dead process',
    });
  }

  const mutationId = resolveMutationId(cmd.options.value('mutation-id'));
  const body: Record<string, unknown> = { clientMutationId: mutationId };
  // Sent only when asked: `ExecutionTerminateInput` is strict and a `false`
  // here would be a caller asserting something they did not ask for.
  if (cmd.options.bool('force')) body.force = true;
  if (stop) body.outcome = 'stop';
  if (complete) body.outcome = 'complete';
  if (markLost) body.markLost = true;
  const receipt = cmd.options.value('receipt');
  if (receipt !== undefined) {
    if (!complete) throw new CliError('--receipt goes with --complete', EXIT_USAGE);
    body.receiptMessageId = receipt;
  }
  const note = cmd.options.value('note');
  if (note !== undefined) {
    if (!stop) throw new CliError('--note goes with --stop', EXIT_USAGE);
    body.note = note;
  }
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const data = await withErrorReceipt(cmd, errorInput(cmd, 'session.terminate', { id, mutationId }), () =>
    observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.terminate', {
      params: { id },
      body,
    }));
  cmd.out.mutation('session.terminate', data, renderTerminated, () =>
    successReceipt('session.terminate', data, callerMutationId(cmd.options)));
  return EXIT_OK;
}

/**
 * `tm8 session share` — who may watch this terminal, and who may type into it.
 *
 * Two independent flags, and NEITHER is defaulted here. The server merges on
 * null (`coalesce`), so sending only `--drive` leaves watching exactly as it
 * was. Filling in the other dial locally would mean a caller who asked to stop
 * remote typing also silently re-closed, or re-opened, the session to viewers.
 *
 * Narrowing REVOKES capabilities that have already been handed out — a share
 * grant is a bearer token with a 30s life, so un-sharing that left live grants
 * alone would be a close button that does not close anything for half a
 * minute. That happens server-side; it is named here because it is the part a
 * caller cannot see from the flags.
 */
async function sessionShare(cmd: CommandContext): Promise<ExitCode> {
  const id = requireSessionId('session share', cmd.args[0]);
  const shareMode = closed<ShareMode>('share', cmd.options.value('share'), SHARE_MODES);
  const driveMode = closed<DriveMode>('drive', cmd.options.value('drive'), DRIVE_MODES);
  if (shareMode === undefined && driveMode === undefined) {
    throw new CliError(
      'tm8 session share requires --share none|space, --drive owner|space, or both',
      EXIT_USAGE,
      { hint: '`--share` decides who may WATCH; `--drive` decides who may TYPE' },
    );
  }

  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
  };
  // Strict input: an omitted dial is an absent key, never an explicit null.
  if (shareMode !== undefined) body.shareMode = shareMode;
  if (driveMode !== undefined) body.driveMode = driveMode;
  // `--expect-version`, not `--expected-version`: every one of the 31 guard
  // rows in the CLI spells the flag this way, and a lone variant here would be
  // a second name for one thing. The DTO FIELD stays `expectedVersion` — the
  // flag surface is the CLI's, the field is the frozen contract's.
  const expected = cmd.options.value('expect-version');
  if (expected !== undefined) {
    const parsed = Number(expected);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new CliError('--expect-version must be a non-negative integer', EXIT_USAGE);
    }
    body.expectedVersion = parsed;
  }
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'execution.sessions.share', {
    params: { id },
    body,
  });
  cmd.out.data(data, (dto) => renderShared(dto, shareMode, driveMode));
  return EXIT_OK;
}

async function sessionAttach(cmd: CommandContext): Promise<ExitCode> {
  const id = requireSessionId('session attach', cmd.args[0]);
  const mode = closed<AttachMode>('mode', cmd.options.value('mode'), ATTACH_MODES);
  if (mode === undefined) {
    throw new CliError('tm8 session attach requires --mode view|drive', EXIT_USAGE, {
      hint: '`view` observes the terminal; `drive` takes interactive ownership of it',
    });
  }

  const body: Record<string, unknown> = {
    mode,
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
  };
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;

  const grant = await observedInvoke<StreamAttachGrantDto>(
    clientFor(cmd.ctx),
    'execution.streams.attach',
    { params: { id }, body },
  );

  // Structured output IMPLIES grant-only. Decided before the socket exists, so
  // a `--format json` attach never opens one.
  if (cmd.options.bool('grant-only') || cmd.out.format !== 'human') {
    cmd.out.data(grant, renderGrant);
    return EXIT_OK;
  }
  return await streamTerminal(cmd, grant);
}

/** The subset of `StreamAttachGrant` this command reads. */
export interface StreamAttachGrantDto {
  workSessionId?: unknown;
  url?: unknown;
  mode?: unknown;
  token?: unknown;
  expiresAt?: unknown;
}

/**
 * Follow the grant onto the live terminal socket.
 *
 * The wire protocol is the Server's, not this file's: TEXT frames are control
 * (`size`, `attached`, `exit`) and BINARY frames are raw PTY bytes. Control
 * frames go to STDERR as notes and bytes go to STDOUT, because stdout carries
 * the requested data and nothing else — a "reattached, 4 KiB replayed" line
 * spliced into a terminal capture is corruption, not commentary.
 *
 * `drive` forwards stdin to the socket. `view` does not: a view attach that
 * quietly typed into someone else's terminal would be the worst possible
 * surprise, and Phase 1 grants drive only to the spawning owner anyway.
 *
 * INTERRUPTION. §7.6 says an interrupted command exits 130, and this is the
 * command an operator actually interrupts — it runs until the session ends or
 * they stop watching. The process-level SIGINT handler in `index.ts` owns that
 * exit; nothing here races it. What this function owns is the socket: a close
 * that was not a clean `exit` frame is reported rather than silently rendered
 * as success.
 */
async function streamTerminal(cmd: CommandContext, grant: StreamAttachGrantDto): Promise<ExitCode> {
  const url = grantSocketUrl(cmd, grant);
  const Ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (Ctor === undefined) {
    throw new CliError(
      'this Node build has no WebSocket; use --grant-only and attach with a client that does',
      EXIT_USAGE,
    );
  }

  const token = typeof grant.token === 'string' ? grant.token : '';
  if (!token) {
    throw new CliError('the PTY attach grant has no bearer token', EXIT_USAGE);
  }
  const expiresAt = typeof grant.expiresAt === 'string' ? Date.parse(grant.expiresAt) : Number.NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new CliError('the PTY attach grant is invalid or expired', EXIT_USAGE);
  }
  // The credential is offered only in the request header. The server selects
  // PTY_WS_PROTOCOL, never the carrier, so the bearer is absent from both the
  // URL and the negotiated-protocol response.
  const socket = new Ctor(url, [PTY_WS_PROTOCOL, `${PTY_GRANT_PROTOCOL_PREFIX}${token}`]);
  socket.binaryType = 'arraybuffer';
  const drive = grant.mode === 'drive';

  return await new Promise<ExitCode>((resolve, reject) => {
    const forward = (chunk: Buffer): void => {
      if (socket.readyState === 1) socket.send(chunk);
    };

    const done = (settle: () => void): void => {
      if (drive) process.stdin.off('data', forward);
      settle();
    };

    socket.addEventListener('open', () => {
      if (socket.protocol !== PTY_WS_PROTOCOL) {
        socket.close(1002, 'unexpected PTY subprotocol');
        return;
      }
      cmd.out.note(`attached to ${String(grant.workSessionId ?? '')} in ${String(grant.mode ?? '')} mode`);
      if (drive) {
        process.stdin.on('data', forward);
        process.stdin.resume();
      }
    });

    socket.addEventListener('message', (ev: MessageEvent) => {
      if (typeof ev.data === 'string') {
        // Control frames are the Server's own JSON. Rendered as a note, never
        // parsed into a CLI-private shape and never printed to stdout.
        cmd.out.note(`tm8: session: ${ev.data}`);
        return;
      }
      cmd.out.bytes(new Uint8Array(ev.data as ArrayBuffer));
    });

    socket.addEventListener('error', () => {
      // The DOM event carries no cause; the close frame that follows does, so
      // nothing is invented here.
      cmd.out.warn(`tm8: terminal stream to ${url} failed`);
    });

    socket.addEventListener('close', (ev: CloseEvent) => {
      done(() => {
        // 1000/1001 are a peer that finished. Anything else ended the stream
        // for a reason the caller has to be able to see.
        if (ev.code === 1000 || ev.code === 1001) resolve(EXIT_OK);
        else reject(new InterruptedError(`terminal stream closed with ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}`));
      });
    });
  });
}

/**
 * Resolve the socket the grant names.
 *
 * `grant.url` is server-relative in Phase 1 (`/v2/ws?sessionId=…`) and may be
 * absolute later; both are the SERVER's answer and both resolve the same way.
 * The scheme is switched to `ws`/`wss` to match the transport the grant
 * declares — an `http://` WebSocket URL is not a different opinion about the
 * endpoint, it is simply not dialable.
 */
export function grantSocketUrl(cmd: CommandContext, grant: StreamAttachGrantDto): string {
  const raw = grant.url;
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new CliError('the attach grant carried no stream url', EXIT_USAGE, {
      hint: 'use --grant-only to see exactly what the Server answered',
    });
  }
  const resolved = new URL(raw, cmd.ctx.baseUrl.value);
  if (resolved.protocol === 'http:') resolved.protocol = 'ws:';
  else if (resolved.protocol === 'https:') resolved.protocol = 'wss:';
  if (resolved.protocol !== 'ws:' && resolved.protocol !== 'wss:') {
    throw new CliError('the attach grant URL must use ws or wss', EXIT_USAGE);
  }
  if (
    resolved.searchParams.has('token') ||
    resolved.href.includes('tm8g_') ||
    resolved.href.includes('tm8s_')
  ) {
    throw new CliError('the attach grant URL contains credential material', EXIT_USAGE);
  }
  return resolved.href;
}

// ── human renderings — the SAME DTO `--format json` emits ───────────────────

interface CommandResultish {
  entity?: { id?: unknown; kind?: unknown; status?: unknown } | undefined;
}

/**
 * The new work session's id is the ONLY thing a follow-up `session attach` or
 * `session terminate` needs, so it is never dropped from the human view.
 */
function renderSpawned(dto: unknown): string {
  const entity = (dto as CommandResultish)?.entity;
  if (entity?.id === undefined) return JSON.stringify(dto);
  const status = entity.status === undefined ? '' : ` ${String(entity.status)}`;
  const posture = spawnPostureText(dto);
  return `${String(entity.id)}${status}${posture === '' ? '' : ` ${posture}`}`.trim();
}

/**
 * Reports whether the envelope actually reached a terminal, and whether a
 * dispatcher had to be spawned to receive it. Both are the things a caller
 * cannot see for themselves and would otherwise have to assume.
 */
function renderDispatched(dto: unknown): string {
  const r = dto as {
    taskId?: string;
    dispatcherSessionId?: string;
    dispatcherSpawned?: boolean;
    delivery?: string;
  } | null;
  if (!r?.dispatcherSessionId) return JSON.stringify(dto);
  const spawned = r.dispatcherSpawned === true ? ' (dispatcher spawned)' : '';
  return `task ${String(r.taskId ?? '')}  dispatcher ${r.dispatcherSessionId}  ${String(r.delivery ?? '')}${spawned}`.trim();
}

function renderCompleted(dto: unknown): string {
  const r = dto as { entity?: { id?: unknown }; outcome?: { receiptMessageId?: unknown; endedClaims?: unknown; alreadyCompleted?: unknown } | null };
  const id = String(r?.entity?.id ?? '');
  const o = r?.outcome;
  if (!o) return `${id} completed`;
  if (o.alreadyCompleted === true) return `${id} already completed (receipt ${String(o.receiptMessageId ?? '-')})`;
  return `${id} completed  receipt ${String(o.receiptMessageId ?? '-')}  claims ended ${String(o.endedClaims ?? 0)}`;
}

function renderTerminated(dto: unknown): string {
  const entity = (dto as CommandResultish)?.entity;
  if (entity?.id === undefined) return JSON.stringify(dto);
  return `${String(entity.id)} ${String(entity.status ?? 'terminated')}`;
}

/**
 * Echoes back only what was ASKED for. The command result carries the entity,
 * not the two columns, and reading a posture out of a field that is not there
 * would be an invention — so an omitted dial prints nothing about itself
 * rather than printing a guess at its unchanged value.
 *
 * IT NAMES THE SETTING, NOT THE OUTCOME — and on an agent-launched session the
 * outcome has one surprise worth saying out loud. `grant_stream_attach` opens on
 * `internal.can_act_as(created_by, space)`, and 075 makes that true for EVERY
 * active member whenever `created_by` is a team_member entity. Until 202 that
 * arm outranked both dials, and this note used to warn that narrowing did not
 * close it. Since 202 a dial set here holds (`work_sessions.sharing_set_at`
 * retires the arm for that session), so the warning inverted: `created_by` is
 * the persona, no column records which human pressed launch, and so there is
 * no owner to exempt — `none` closes watching, and `owner` closes typing, to
 * every member, the one who ran this command included.
 *
 * The note is printed on any narrowing rather than only when it bites, because
 * this result does not carry `createdBy` and guessing would be worse than a
 * condition. It is phrased as one ("on an agent-launched session") so it is
 * true either way.
 */
function renderShared(
  dto: unknown,
  shareMode: ShareMode | undefined,
  driveMode: DriveMode | undefined,
): string {
  const entity = (dto as CommandResultish)?.entity;
  const parts: string[] = [];
  if (shareMode !== undefined) {
    parts.push(shareMode === 'none' ? 'watch: not shared' : 'watch: everyone in the space');
  }
  if (driveMode !== undefined) {
    parts.push(driveMode === 'owner' ? 'type: not shared' : 'type: everyone in the space');
  }
  const head = entity?.id === undefined ? 'shared' : String(entity.id);
  const narrowed = shareMode === 'none' || driveMode === 'owner';
  const note = narrowed
    ? '\nnote: on an agent-launched session there is no owner to exempt, so this narrows it for you too.'
    : '';
  return `${head}  ${parts.join('  ')}${note}`;
}

function renderGrant(dto: StreamAttachGrantDto): string {
  const parts = [String(dto.workSessionId ?? ''), String(dto.mode ?? ''), String(dto.url ?? '')];
  const expires = dto.expiresAt === undefined ? '' : `  expires ${String(dto.expiresAt)}`;
  return `${parts.filter(Boolean).join('  ')}${expires}`;
}

function renderLiveness(dto: ExecutionLivenessDto): string {
  const ids = Array.isArray(dto.liveEntityIds) ? dto.liveEntityIds.map(String) : [];
  const lines = [ids.length === 0 ? 'live sessions: none' : `live sessions (${ids.length}):`];
  for (const id of ids) lines.push(`  ${id}`);
  if (typeof dto.nodeBootId === 'string') lines.push(`nodeBootId: ${dto.nodeBootId}`);
  if (typeof dto.checkedAt === 'string') lines.push(`checkedAt: ${dto.checkedAt}`);
  if (typeof dto.capacity?.used === 'number' && typeof dto.capacity.total === 'number') {
    /* Not the list above: the spawn gate counts every space's agent sessions
       that have not completed (`internal.live_work_session_count`), so a
       finished-but-open coordinator is live yet does not take a slot. */
    lines.push(
      `capacity: ${String(dto.capacity.used)}/${String(dto.capacity.total)} in use (agent sessions not completed, whole node)`,
    );
  }
  return lines.join('\n');
}

/**
 * The registry contribution. Five caller-facing rows, deliberately —
 * `execution.prompt` has no entry here and must never gain one.
 */
export const SESSION_COMMANDS: CommandModule[] = [
  { path: ['session', 'liveness'], run: sessionLiveness },
  { path: ['session', 'journal'], run: sessionJournal },
  { path: ['session', 'launch'], run: sessionLaunch },
  { path: ['session', 'transcript'], run: sessionTranscript },
  { path: ['session', 'spawn'], run: sessionSpawn },
  { path: ['session', 'dispatch'], run: sessionDispatch },
  { path: ['session', 'resume'], run: sessionResume },
  { path: ['session', 'complete'], run: sessionComplete },
  { path: ['session', 'terminate'], run: sessionTerminate },
  { path: ['session', 'attach'], run: sessionAttach },
  { path: ['session', 'share'], run: sessionShare },
];
