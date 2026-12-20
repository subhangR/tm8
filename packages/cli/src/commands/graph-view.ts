/**
 * The agent graph, readable in one command.
 *
 * Measured the same way Lane L1 was (`./discoverability.ts`): an agent asked
 * "what sessions are running, who launched which, and what is each one on" and
 * had no command for it. The facts were all there (`collections.query` filters
 * on a session's process status, outcome and launcher, and every session
 * summary carries `launchedBy`), but nothing spelled them, so the agent typed
 * `session list`, got "unknown command", and guessed.
 *
 * Four commands, and NONE adds a catalog operation:
 *
 *  - `session list`  one page of work sessions, filtered by process status,
 *                    outcome or launcher (`collections.query`).
 *  - `session tree`  who launched what, from one session or chat: its
 *                    launchers above it and everything it launched below it,
 *                    each with status, teammate and tool (`entities.get` for
 *                    the focus and its launchers, `collections.query` with
 *                    `filters.launchedBy` per level).
 *  - `task list`     one page of tasks with their status (`collections.query`).
 *  - `task show`     `entity context <task-id>`, verbatim.
 *
 * LINEAGE IS THE `launched_by` EDGE, NOT `parentId`. Spawning records the
 * launcher as that edge and gives the new session no parent, so
 * `entity children <session-id>` does not list what a session launched. That
 * is why the tree reads `state.launchedBy` and `filters.launchedBy`.
 */
import { requireSpace } from '../context.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { refuseMutationId } from '../mutation.js';
import { clientFor, observedInvoke } from '../discovery/observe.js';
import type { CommandContext, CommandModule } from '../run.js';
import { ENTITY_COMMANDS, assertKnownOptions } from './entity.js';

const SESSION_STATUSES = ['spawning', 'running', 'idle', 'exited', 'failed'] as const;
const SESSION_OUTCOMES = ['open', 'completed', 'stopped'] as const;
const TASK_STATUSES = ['open', 'pulled', 'working', 'in_review', 'done', 'blocked', 'cancelled'] as const;

/** A process that is still up: what the tree's closing line counts as live. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(['spawning', 'running', 'idle']);

type Row = Record<string, unknown>;

function rowsOf(dto: unknown): Row[] {
  const items = (dto as { page?: { items?: unknown } } | undefined)?.page?.items;
  return Array.isArray(items) ? (items as Row[]) : [];
}

function nextCursorOf(dto: unknown): string | undefined {
  const cursor = (dto as { page?: { nextCursor?: unknown } } | undefined)?.page?.nextCursor;
  return typeof cursor === 'string' && cursor.length > 0 ? cursor : undefined;
}

function stateOf(row: Row): Row {
  const state = row['state'];
  return state !== null && typeof state === 'object' ? (state as Row) : {};
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Every value of a repeatable enum flag, refused by name when it is not in the enum. */
function enumValues(cmd: CommandContext, flag: string, allowed: readonly string[], what: string): string[] {
  const values = cmd.options.values(flag);
  for (const value of values) {
    if (allowed.includes(value)) continue;
    throw new CliError(`--${flag} ${value} is not ${what}`, EXIT_USAGE, { hint: `--${flag} takes ${allowed.join('|')}` });
  }
  return values;
}

function pageFlags(cmd: CommandContext, body: Record<string, unknown>): void {
  const limit = cmd.options.integer('limit');
  if (limit !== undefined) body.limit = limit;
  const cursor = cmd.options.value('cursor');
  if (cursor !== undefined) body.cursor = cursor;
}

function noPositionals(cmd: CommandContext): void {
  if (cmd.args.length > 0) {
    throw new CliError(`tm8 ${cmd.path.join(' ')} takes no positional arguments`, EXIT_USAGE);
  }
}

// ── session list ───────────────────────────────────────────────────────────

/** The facts of one session a reader needs to place it: process, work, who, launcher. */
interface SessionFacts {
  id: string;
  kind: string | null;
  title: string | null;
  /** The PROCESS: spawning, running, idle, exited or failed. Null on a chat. */
  status: string | null;
  /** The WORK: open, completed or stopped. */
  outcome: string | null;
  teammate: string | null;
  agentTool: string | null;
  /** The chat or session that launched it (`launched_by`); null when a person did. */
  launchedBy: string | null;
}

function factsOf(row: Row): SessionFacts {
  const state = stateOf(row);
  const teammate = state['teammate'];
  return {
    id: String(row['id'] ?? ''),
    kind: text(row['kind']),
    title: text(row['title']),
    status: text(state['status']) ?? text(state['runtimeState']),
    outcome: text(state['outcome']),
    teammate: teammate !== null && typeof teammate === 'object' ? text((teammate as Row)['displayName']) : null,
    agentTool: text(state['agentTool']),
    launchedBy: text(state['launchedBy']),
  };
}

/** `<id>  running · open  Asha (claude-code)  Title`: the id first, as every list here prints it. */
function sessionLine(f: SessionFacts): string {
  const parts = [f.id];
  if (f.kind !== null && f.kind !== 'work_session') parts.push(f.kind);
  if (f.status !== null) parts.push(f.outcome !== null ? `${f.status} · ${f.outcome}` : f.status);
  const who = f.teammate !== null && f.agentTool !== null ? `${f.teammate} (${f.agentTool})` : (f.teammate ?? f.agentTool);
  if (who !== null) parts.push(who);
  if (f.title !== null) parts.push(f.title);
  return parts.join('  ');
}

function renderSessions(dto: unknown): string {
  const rows = rowsOf(dto);
  if (rows.length === 0) return 'no sessions';
  const lines = rows.map((row) => {
    const f = factsOf(row);
    return f.launchedBy === null ? sessionLine(f) : `${sessionLine(f)}  launched-by ${f.launchedBy}`;
  });
  const cursor = nextCursorOf(dto);
  if (cursor !== undefined) lines.push(`next-cursor: ${cursor}`);
  return lines.join('\n');
}

async function sessionList(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session list', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['status', 'outcome', 'launched-by', 'mine', 'limit', 'cursor']);
  noPositionals(cmd);

  const filters: Record<string, unknown> = {};
  const status = enumValues(cmd, 'status', SESSION_STATUSES, 'a session process status');
  if (status.length > 0) filters.sessionStatus = status;
  const outcome = enumValues(cmd, 'outcome', SESSION_OUTCOMES, 'a session outcome');
  if (outcome.length > 0) filters.sessionOutcome = outcome;
  const launchers = cmd.options.values('launched-by');
  if (cmd.options.bool('mine')) {
    if (cmd.ctx.sessionId === undefined) {
      throw new CliError('--mine lists the sessions THIS session launched, and this process is not a tm8 session', EXIT_USAGE, {
        hint: 'name the launcher instead: --launched-by <session-or-chat-id>',
      });
    }
    launchers.push(cmd.ctx.sessionId);
  }
  if (launchers.length > 0) filters.launchedBy = [...new Set(launchers)];

  const body: Record<string, unknown> = { spaceId: requireSpace(cmd.ctx), kinds: ['work_session'] };
  if (Object.keys(filters).length > 0) body.filters = filters;
  pageFlags(cmd, body);
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'collections.query', { body });
  cmd.out.data(data, renderSessions);
  return EXIT_OK;
}

// ── session tree ───────────────────────────────────────────────────────────

const DEFAULT_TREE_DEPTH = 3;
const MAX_TREE_DEPTH = 6;
/** How far up the launchers are followed. A chain this long is a bug, not a team. */
const MAX_LAUNCHER_HOPS = 8;
/** `filters.launchedBy` takes at most 200 ids; one level asks in chunks of this. */
const LAUNCHER_CHUNK = 200;
const TREE_PAGE_LIMIT = 100;
/** Pages read per chunk before the level is reported as cut. */
const MAX_PAGES_PER_CHUNK = 5;

interface SessionNode extends SessionFacts {
  launched: SessionNode[];
}

interface SessionTreeDto {
  /** The session or chat the tree was asked for. */
  focus: string;
  /** Its launchers, the nearest first. Empty when a person launched it. */
  launchers: SessionFacts[];
  tree: SessionNode;
  depth: number;
  /** True when a level was cut by the depth or the page bound; the tree below is partial. */
  truncated: boolean;
}

async function readFacts(cmd: CommandContext, id: string): Promise<SessionFacts> {
  const detail = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.get', { params: { id } });
  return factsOf((detail ?? {}) as Row);
}

/** Every session launched by any of `launcherIds`, and whether a page bound cut the read. */
async function launchedBy(cmd: CommandContext, spaceId: string, launcherIds: readonly string[]): Promise<{ rows: Row[]; cut: boolean }> {
  const rows: Row[] = [];
  let cut = false;
  for (let at = 0; at < launcherIds.length; at += LAUNCHER_CHUNK) {
    const chunk = launcherIds.slice(at, at + LAUNCHER_CHUNK);
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES_PER_CHUNK; page++) {
      const body: Record<string, unknown> = {
        spaceId,
        kinds: ['work_session'],
        filters: { launchedBy: chunk },
        limit: TREE_PAGE_LIMIT,
      };
      if (cursor !== undefined) body.cursor = cursor;
      const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'collections.query', { body });
      rows.push(...rowsOf(data));
      cursor = nextCursorOf(data);
      if (cursor === undefined) break;
    }
    if (cursor !== undefined) cut = true;
  }
  return { rows, cut };
}

function drawTree(dto: SessionTreeDto, self: string | undefined): string {
  const lines: string[] = [];
  const mark = (f: SessionFacts): string => (f.id === self ? '  <- this session' : '');
  if (dto.launchers.length > 0) {
    lines.push('launched by (nearest first)');
    for (const f of dto.launchers) lines.push(`  ${sessionLine(f)}${mark(f)}`);
    lines.push('');
  }
  lines.push(`${sessionLine(dto.tree)}${mark(dto.tree)}`);
  const draw = (node: SessionNode, prefix: string): void => {
    node.launched.forEach((child, i) => {
      const last = i === node.launched.length - 1;
      lines.push(`${prefix}${last ? '└─ ' : '├─ '}${sessionLine(child)}${mark(child)}`);
      draw(child, `${prefix}${last ? '   ' : '│  '}`);
    });
  };
  draw(dto.tree, '');
  if (dto.tree.launched.length === 0) lines.push('  (it has launched no session)');
  const all: SessionNode[] = [];
  const collect = (node: SessionNode): void => { all.push(node); node.launched.forEach(collect); };
  collect(dto.tree);
  const live = all.filter((n) => n.status !== null && LIVE_STATUSES.has(n.status)).length;
  lines.push('', `${all.length - 1} launched, ${live} live (process spawning, running or idle); each line is <id>  <process> · <work>  <teammate> (<tool>)  <title>`);
  if (dto.truncated) {
    lines.push(`cut at depth ${dto.depth} or at the page bound: run \`tm8 session tree <id>\` on a leaf, or \`tm8 session list --launched-by <id>\`, to read further`);
  }
  return lines.join('\n');
}

async function sessionTree(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('session tree', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['depth']);
  const focus = cmd.args[0] ?? cmd.ctx.sessionId;
  if (focus === undefined || focus.length === 0) {
    throw new CliError('tm8 session tree requires a <session-or-chat-id>', EXIT_USAGE, {
      hint: 'inside a tm8 session it defaults to that session (TM8_SESSION_ID); `tm8 session list` names the others',
    });
  }
  const depth = cmd.options.integer('depth') ?? DEFAULT_TREE_DEPTH;
  if (depth < 1 || depth > MAX_TREE_DEPTH) {
    throw new CliError(`--depth takes 1..${MAX_TREE_DEPTH}, got ${depth}`, EXIT_USAGE);
  }
  const spaceId = requireSpace(cmd.ctx);

  const tree: SessionNode = { ...(await readFacts(cmd, focus)), launched: [] };
  if (tree.id === '') tree.id = focus;

  // Upward: each launcher is one read. A launcher this caller cannot read still
  // has an id, which is printed bare instead of ending the command.
  const launchers: SessionFacts[] = [];
  const seenUp = new Set<string>([tree.id]);
  let next = tree.launchedBy;
  while (next !== null && !seenUp.has(next) && launchers.length < MAX_LAUNCHER_HOPS) {
    seenUp.add(next);
    let facts: SessionFacts;
    try {
      facts = await readFacts(cmd, next);
      if (facts.id === '') facts.id = next;
    } catch {
      launchers.push({ id: next, kind: null, title: '(not readable from here)', status: null, outcome: null, teammate: null, agentTool: null, launchedBy: null });
      break;
    }
    launchers.push(facts);
    next = facts.launchedBy;
  }

  // Downward: one query per level, the whole frontier at once.
  let truncated = false;
  const byId = new Map<string, SessionNode>([[tree.id, tree]]);
  let frontier: SessionNode[] = [tree];
  for (let level = 1; level <= depth && frontier.length > 0; level++) {
    const { rows, cut } = await launchedBy(cmd, spaceId, frontier.map((n) => n.id));
    if (cut) truncated = true;
    const found: SessionNode[] = [];
    for (const row of rows) {
      const facts = factsOf(row);
      if (facts.id === '' || byId.has(facts.id)) continue;
      const parent = facts.launchedBy === null ? undefined : byId.get(facts.launchedBy);
      if (parent === undefined) continue;
      const node: SessionNode = { ...facts, launched: [] };
      byId.set(node.id, node);
      parent.launched.push(node);
      found.push(node);
    }
    frontier = found;
  }
  if (frontier.length > 0) {
    // The deepest level may itself have launched sessions; one bounded probe says so honestly.
    const probe = await observedInvoke<unknown>(clientFor(cmd.ctx), 'collections.query', {
      body: { spaceId, kinds: ['work_session'], filters: { launchedBy: frontier.slice(0, LAUNCHER_CHUNK).map((n) => n.id) }, limit: 1 },
    });
    if (rowsOf(probe).length > 0 || frontier.length > LAUNCHER_CHUNK) truncated = true;
  }

  const dto: SessionTreeDto = { focus, launchers, tree, depth, truncated };
  cmd.out.data(dto, (d) => drawTree(d, cmd.ctx.sessionId));
  return EXIT_OK;
}

// ── task list / task show ──────────────────────────────────────────────────

function renderTasks(dto: unknown): string {
  const rows = rowsOf(dto);
  if (rows.length === 0) return 'no tasks';
  const lines = rows.map((row) => {
    const parts = [String(row['id'] ?? '')];
    const status = text(stateOf(row)['status']);
    if (status !== null) parts.push(status);
    const title = text(row['title']);
    if (title !== null) parts.push(title);
    return parts.join('  ');
  });
  const cursor = nextCursorOf(dto);
  if (cursor !== undefined) lines.push(`next-cursor: ${cursor}`);
  return lines.join('\n');
}

async function taskList(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('task list', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['status', 'assignee', 'mine', 'ready', 'parent', 'subtree', 'limit', 'cursor']);
  noPositionals(cmd);

  const filters: Record<string, unknown> = {};
  const status = enumValues(cmd, 'status', TASK_STATUSES, 'a task status');
  if (status.length > 0) filters.status = status;
  const assignees = cmd.options.values('assignee');
  if (cmd.options.bool('mine')) {
    if (cmd.ctx.actor === undefined) {
      throw new CliError('--mine lists the tasks assigned to the acting actor, and none is set', EXIT_USAGE, {
        hint: 'name the assignee instead: --assignee <actor-id> (`tm8 whoami` and `tm8 teammate list` show ids)',
      });
    }
    assignees.push(cmd.ctx.actor.value);
  }
  if (assignees.length > 0) filters.assigneeIds = [...new Set(assignees)];
  if (cmd.options.bool('ready')) filters.readyToPull = true;

  const body: Record<string, unknown> = { spaceId: requireSpace(cmd.ctx), kinds: ['task'] };
  const parent = cmd.options.value('parent');
  if (parent !== undefined) body.parentId = parent === 'none' ? null : parent;
  const subtree = cmd.options.value('subtree');
  if (subtree !== undefined) body.subtreeOf = subtree;
  if (Object.keys(filters).length > 0) body.filters = filters;
  pageFlags(cmd, body);
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'collections.query', { body });
  cmd.out.data(data, renderTasks);
  return EXIT_OK;
}

/** `tm8 task show <task-id> …` is `tm8 entity context <task-id> …`, verbatim. */
function taskShow(cmd: CommandContext): ReturnType<CommandModule['run']> {
  const entityContext = ENTITY_COMMANDS.find((m) => m.path.join(' ') === 'entity context');
  /* c8 ignore next — a missing target is a wiring bug, caught by the first call. */
  if (entityContext === undefined) throw new Error('alias target not registered: entity context');
  return entityContext.run(cmd);
}

export const GRAPH_VIEW_COMMANDS: CommandModule[] = [
  { path: ['session', 'list'], run: sessionList },
  { path: ['session', 'tree'], run: sessionTree },
  { path: ['task', 'list'], run: taskList },
  { path: ['task', 'show'], run: taskShow },
];
