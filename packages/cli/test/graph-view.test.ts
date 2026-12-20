/**
 * The agent graph views: `session list`, `session tree`, `task list`, `task show`,
 * and the help that leads to them.
 *
 * Drives the real `run()` against a loopback stub that records every request, as
 * `discoverability.test.ts` does, so each command is shown to send exactly the
 * `collections.query` / `entities.get` it says it is sugar over.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/run.js';
import { ledger } from '../src/discovery/availability.js';
import { commandHelp, nounHelp, rootHelp, searchHelp } from '../src/discovery/help.js';
import { commandDiscovery, commandsForNoun, isCommandPath } from '../src/discovery/operations.js';
import { matchIntent } from '../src/discovery/search.js';
import { renderContextBrief } from '../src/context-brief.js';

async function tm8(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = vi.spyOn(process.stdout, 'write').mockImplementation((c: unknown) => { out.push(String(c)); return true; });
  const e = vi.spyOn(process.stderr, 'write').mockImplementation((c: unknown) => { err.push(String(c)); return true; });
  try {
    const code = await run(argv);
    return { code, stdout: out.join(''), stderr: err.join('') };
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
}

const SPACE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '44444444-4444-4444-8444-444444444444';
const CHAT = 'c0000000-0000-4000-8000-000000000001';
const LEAD = 'a0000000-0000-4000-8000-000000000001';
const SELF = 'a0000000-0000-4000-8000-000000000002';
const KID_A = 'a0000000-0000-4000-8000-000000000003';
const KID_B = 'a0000000-0000-4000-8000-000000000004';
const GRANDKID = 'a0000000-0000-4000-8000-000000000005';
const TASK = '55555555-5555-4555-8555-555555555555';

function session(id: string, title: string, launchedBy: string | null, status = 'running', outcome = 'open'): Record<string, unknown> {
  return {
    id, kind: 'work_session', title, version: 1,
    state: { kind: 'work_session', status, outcome, agentTool: 'claude-code', launchedBy, teammate: { id: ACTOR, displayName: 'Asha' } },
  };
}

const SESSIONS: Record<string, Record<string, unknown>> = {
  [CHAT]: { id: CHAT, kind: 'chat', title: 'Plan the release', version: 1, state: { kind: 'chat' } },
  [LEAD]: session(LEAD, 'Lead', CHAT),
  [SELF]: session(SELF, 'Build the API', LEAD),
  [KID_A]: session(KID_A, 'Write tests', SELF, 'idle'),
  [KID_B]: session(KID_B, 'Write docs', SELF, 'exited', 'completed'),
  [GRANDKID]: session(GRANDKID, 'Fix a flaky test', KID_A),
};

interface Recorded { method: string; path: string; body: Record<string, unknown> }
type Reply = { status: number; body: unknown };
let recorded: Recorded[] = [];
const ok = (data: unknown): Reply => ({ status: 200, body: { data, requestId: 'req_t' } });
const notFound: Reply = { status: 404, body: { error: { code: 'not_found', message: 'no such entity', requestId: 'r', retryable: false } } };

/** The stub answers `filters.launchedBy` the way the Server does: sessions whose launcher is one of the ids. */
function query(body: Record<string, unknown>): Reply {
  const kinds = (body.kinds as string[] | undefined) ?? [];
  if (kinds.includes('task')) {
    return ok({ page: { items: [{ id: TASK, kind: 'task', title: 'Ship it', version: 3, state: { kind: 'task', status: 'working' } }], nextCursor: 'cur-2' } });
  }
  const launchers = (body.filters as { launchedBy?: string[] } | undefined)?.launchedBy;
  const all = Object.values(SESSIONS).filter((s) => s.kind === 'work_session');
  const items = launchers === undefined
    ? all
    : all.filter((s) => launchers.includes(String((s.state as { launchedBy: string | null }).launchedBy)));
  const limit = typeof body.limit === 'number' ? body.limit : items.length;
  return ok({ page: { items: items.slice(0, limit) } });
}

let server: Server;
let baseUrl: string;
let dir: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>);
      recorded.push({ method: req.method ?? '', path: url.pathname, body });
      let reply: Reply = notFound;
      if (req.method === 'POST' && url.pathname === '/v2/collections/query') reply = query(body);
      const entity = /^\/v2\/entities\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && entity !== null) {
        const row = SESSIONS[entity[1] as string];
        reply = row === undefined ? notFound : ok({ ...row, hierarchy: {}, connections: {} });
      }
      res.setHeader('content-type', 'application/json');
      res.statusCode = reply.status;
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (typeof addr === 'string' || addr === null) throw new Error('no address');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

const SAVED = [
  'TM8_BASE_URL', 'TM8_SPACE_ID', 'TM8_ACTOR_ID', 'TM8_CONFIG_PATH', 'TM8_SESSION_ID', 'TM8_AGENT_TOKEN',
  'TM8_JOURNAL_CLASS', 'XDG_CONFIG_HOME', 'TM8_MANIFEST_PATH', 'TM8_MODE', 'TM8_TEAM_MEMBER_ID', 'TM8_JOURNAL_PATH',
] as const;
const saved: Partial<Record<(typeof SAVED)[number], string | undefined>> = {};

beforeEach(() => {
  for (const k of SAVED) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), 'tm8-graph-'));
  process.env.XDG_CONFIG_HOME = dir;
  process.env.TM8_BASE_URL = baseUrl;
  process.env.TM8_SPACE_ID = SPACE;
  process.env.TM8_ACTOR_ID = ACTOR;
  process.env.TM8_SESSION_ID = SELF;
  process.env.TM8_JOURNAL_CLASS = 'human';
  recorded = [];
  ledger.clear();
});

afterEach(() => {
  for (const k of SAVED) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

const queries = (): Record<string, unknown>[] =>
  recorded.filter((r) => r.method === 'POST' && r.path === '/v2/collections/query').map((r) => r.body);

describe('tm8 session list', () => {
  it('is one collections.query for work sessions, with the process, outcome and launcher filters', async () => {
    const r = await tm8(['session', 'list', '--status', 'running', '--status', 'idle', '--outcome', 'open', '--launched-by', LEAD, '--limit', '20']);
    expect(r.code, r.stderr).toBe(0);
    expect(queries()).toEqual([
      { spaceId: SPACE, kinds: ['work_session'], filters: { sessionStatus: ['running', 'idle'], sessionOutcome: ['open'], launchedBy: [LEAD] }, limit: 20 },
    ]);
  });

  it('prints each session as id, process · work, teammate (tool), title, and its launcher', async () => {
    const r = await tm8(['session', 'list']);
    expect(r.code, r.stderr).toBe(0);
    expect(queries()).toEqual([{ spaceId: SPACE, kinds: ['work_session'] }]);
    expect(r.stdout).toContain(`${SELF}  running · open  Asha (claude-code)  Build the API  launched-by ${LEAD}`);
    expect(r.stdout).toContain(`${KID_B}  exited · completed  Asha (claude-code)  Write docs  launched-by ${SELF}`);
  });

  it('--mine is the sessions THIS session launched, and a usage error outside a session', async () => {
    const r = await tm8(['session', 'list', '--mine']);
    expect(r.code, r.stderr).toBe(0);
    expect(queries()[0]?.filters).toEqual({ launchedBy: [SELF] });

    delete process.env.TM8_SESSION_ID;
    recorded = [];
    const outside = await tm8(['session', 'list', '--mine']);
    expect(outside.code).toBe(2);
    expect(outside.stderr).toContain('--launched-by <session-or-chat-id>');
    expect(recorded).toEqual([]);
  });

  it('refuses a status that is not a process status before the wire, naming the allowed values', async () => {
    const r = await tm8(['session', 'list', '--status', 'working']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('--status working is not a session process status');
    expect(r.stderr).toContain('spawning|running|idle|exited|failed');
    expect(recorded).toEqual([]);
  });
});

describe('tm8 session tree', () => {
  it('defaults to the calling session: launchers above it, everything it launched below it', async () => {
    const r = await tm8(['session', 'tree']);
    expect(r.code, r.stderr).toBe(0);
    const lines = r.stdout.split('\n');
    // Upward, nearest first: the lead session, then the chat that started the lead.
    expect(lines[0]).toBe('launched by (nearest first)');
    expect(lines[1]).toContain(LEAD);
    expect(lines[2]).toContain(CHAT);
    expect(lines[2]).toContain('chat');
    // The focus, marked as the caller's own session.
    expect(r.stdout).toContain(`${SELF}  running · open  Asha (claude-code)  Build the API  <- this session`);
    // Downward: two launched sessions, and one launched by the first of them.
    expect(r.stdout).toContain(`├─ ${KID_A}  idle · open  Asha (claude-code)  Write tests`);
    expect(r.stdout).toContain(`│  └─ ${GRANDKID}`);
    expect(r.stdout).toContain(`└─ ${KID_B}  exited · completed  Asha (claude-code)  Write docs`);
    expect(r.stdout).toContain('3 launched, 3 live');
    expect(r.stdout).not.toContain('cut at depth');
  });

  it('reads lineage from launched_by: one query per level over the whole frontier, never entity children', async () => {
    await tm8(['session', 'tree']);
    expect(recorded.some((q) => q.path.endsWith('/children'))).toBe(false);
    const levels = queries().map((q) => (q.filters as { launchedBy: string[] }).launchedBy);
    expect(levels[0]).toEqual([SELF]);
    expect([...(levels[1] as string[])].sort()).toEqual([KID_A, KID_B].sort());
    expect(levels[2]).toEqual([GRANDKID]);
    for (const q of queries()) expect(q.kinds).toEqual(['work_session']);
  });

  it('--depth bounds the levels read and says the tree was cut', async () => {
    const r = await tm8(['session', 'tree', '--depth', '1']);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain(KID_A);
    expect(r.stdout).not.toContain(GRANDKID);
    expect(r.stdout).toContain('cut at depth 1');
  });

  it('starts from any id, a chat included, and json carries focus, launchers and the nested tree', async () => {
    const r = await tm8(['session', 'tree', CHAT, '--format', 'json']);
    expect(r.code, r.stderr).toBe(0);
    const dto = JSON.parse(r.stdout) as { focus: string; launchers: unknown[]; truncated: boolean; tree: { id: string; launched: { id: string; launched: { id: string }[] }[] } };
    expect(dto.focus).toBe(CHAT);
    expect(dto.launchers).toEqual([]);
    expect(dto.tree.id).toBe(CHAT);
    expect(dto.tree.launched.map((n) => n.id)).toEqual([LEAD]);
    expect(dto.tree.launched[0]?.launched.map((n) => n.id)).toEqual([SELF]);
  });

  it('a launcher the caller cannot read is still named, by its id', async () => {
    const ORPHAN = 'a0000000-0000-4000-8000-0000000000ff';
    SESSIONS[ORPHAN] = session(ORPHAN, 'Orphan', 'b0000000-0000-4000-8000-00000000dead');
    try {
      const r = await tm8(['session', 'tree', ORPHAN]);
      expect(r.code, r.stderr).toBe(0);
      expect(r.stdout).toContain('b0000000-0000-4000-8000-00000000dead  (not readable from here)');
      expect(r.stdout).toContain('(it has launched no session)');
    } finally {
      delete SESSIONS[ORPHAN];
    }
  });

  it('outside a tm8 session it needs an id, and says where ids come from', async () => {
    delete process.env.TM8_SESSION_ID;
    const r = await tm8(['session', 'tree']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('<session-or-chat-id>');
    expect(r.stderr).toContain('tm8 session list');
    expect(recorded).toEqual([]);
  });

  it('refuses a depth outside 1..6 before the wire', async () => {
    const r = await tm8(['session', 'tree', '--depth', '9']);
    expect(r.code).toBe(2);
    expect(recorded).toEqual([]);
  });
});

describe('tm8 task list and task show', () => {
  it('task list sends what `entity query --kind task` sends, and prints id, status, title', async () => {
    const r = await tm8(['task', 'list', '--status', 'open', '--status', 'working', '--mine', '--ready', '--parent', 'none', '--limit', '10']);
    expect(r.code, r.stderr).toBe(0);
    const sugar = queries();
    expect(sugar).toEqual([
      { spaceId: SPACE, kinds: ['task'], parentId: null, filters: { status: ['open', 'working'], assigneeIds: [ACTOR], readyToPull: true }, limit: 10 },
    ]);
    expect(r.stdout).toContain(`${TASK}  working  Ship it`);
    expect(r.stdout).toContain('next-cursor: cur-2');

    recorded = [];
    await tm8(['entity', 'query', '--kind', 'task', '--status', 'open', '--status', 'working', '--assignee', ACTOR, '--ready', '--parent', 'none', '--limit', '10']);
    const spelled = queries();
    expect(spelled).toHaveLength(1);
    expect(spelled[0]).toEqual(sugar[0]);
  });

  it('task list refuses a status that is not a task status before the wire', async () => {
    const r = await tm8(['task', 'list', '--status', 'running']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('open|pulled|working|in_review|done|blocked|cancelled');
    expect(recorded).toEqual([]);
  });

  it('task show <id> sends exactly what entity context <id> sends', async () => {
    await tm8(['task', 'show', TASK]);
    const viaAlias = recorded.map((r) => `${r.method} ${r.path}`);
    recorded = [];
    await tm8(['entity', 'context', TASK]);
    expect(viaAlias.length).toBeGreaterThan(0);
    expect(viaAlias).toEqual(recorded.map((r) => `${r.method} ${r.path}`));
  });
});

describe('help leads to the agent graph', () => {
  it('the four commands are documented and sit under their nouns', () => {
    for (const path of [['session', 'list'], ['session', 'tree'], ['task', 'list'], ['task', 'show']]) {
      expect(isCommandPath(path), path.join(' ')).toBe(true);
      expect(commandDiscovery(path)?.syntax, path.join(' ')).toContain(`tm8 ${path.join(' ')}`);
    }
    const sessionCommands = commandsForNoun('session').map((c) => c.command);
    expect(sessionCommands.slice(0, 2)).toEqual(['session list', 'session tree']);
    expect(commandsForNoun('task').map((c) => c.command)).toEqual(expect.arrayContaining(['task list', 'task show']));
  });

  const ROUTED: ReadonlyArray<[string, string]> = [
    ['list sessions', 'session list'],
    ['which sessions are running', 'session list'],
    ['running agents', 'session list'],
    ['is my worker still alive', 'session list'],
    ['who spawned me', 'session tree'],
    ['who launched this session', 'session tree'],
    ['child sessions', 'session tree'],
    ['parent session', 'session tree'],
    ['agent graph', 'session tree'],
    ['session tree', 'session tree'],
    ['spawn a worker', 'session spawn'],
    ['launch a session', 'session spawn'],
    ['spawn mode', 'session spawn'],
    ['coordinated worker', 'session spawn'],
    ['complete the session', 'session complete'],
    ['finish session', 'session complete'],
    ['list my tasks', 'task list'],
    ['find my tasks', 'task list'],
    ['what tasks are open', 'task list'],
    ['open tasks', 'task list'],
    ['show task', 'task show'],
    ['read the task', 'task show'],
  ];
  for (const [q, command] of ROUTED) {
    it(`"${q}" answers \`${command}\` first`, () => {
      expect(searchHelp(q).matches[0]?.command, q).toBe(command);
    });
  }

  // The answers these questions already had must not move.
  const KEPT: ReadonlyArray<[string, string]> = [
    ['list agents', 'teammate list'],
    ['list login sessions', 'auth sessions'],
    ['stop the session', 'session terminate'],
    ['complete my task', 'task complete'],
    ['create a task', 'task create'],
    ['open a task', 'task create'],
    ['open tasks for each step', 'task create'],
    ['reply to the coordinator', 'message send'],
    ['report progress', 'message send'],
    ['prompt the session', 'message send'],
    ['what a session was told at spawn', 'session launch'],
    ['start a chat', 'chat start'],
    ['start a loop', 'loop enable'],
  ];
  for (const [q, command] of KEPT) {
    it(`"${q}" still answers \`${command}\` first`, () => {
      expect(searchHelp(q).matches[0]?.command, q).toBe(command);
    });
  }

  it('a query that names a task is never read as completing a session', () => {
    expect(matchIntent('complete the task before the session ends')?.intent).toBe('complete a task');
    expect(matchIntent('post the result when the session is done')?.intent).not.toBe('complete (close out) a session');
  });

  it('an operation with no command never leads a search it shares with a command', () => {
    for (const q of ['session tree', 'who spawned me', 'git diff of a session', 'launch defaults']) {
      const matches = searchHelp(q).matches;
      const firstCommand = matches.findIndex((m) => m.command !== null);
      if (firstCommand === -1) continue;
      expect(firstCommand, `${q}: ${matches.map((m) => m.command ?? `(${m.operation})`).join(' | ')}`).toBe(0);
    }
  });

  it('session spawn help explains every mode, says a plain worker does not report back, and shows a coordinated spawn', () => {
    const help = commandHelp(['session', 'spawn']);
    const notes = (help?.notes ?? []).join('\n');
    for (const mode of ['worker', 'coordinator', 'coordinated-worker', 'coordinated-coordinator', 'dispatcher']) {
      expect(notes, mode).toContain(`\`${mode}\``);
    }
    expect(notes).toContain('does NOT report back');
    expect(notes).toContain('TM8_SESSION_ID');
    expect(notes).toContain('launched_by');
    expect(help?.examples?.[0]).toContain('--mode coordinated-worker');
  });

  it('root help opens with the way in, and every command it names resolves', () => {
    const root = rootHelp();
    expect(root.startHere.map((s) => s.command)).toEqual(expect.arrayContaining(['tm8 session tree', 'tm8 session list', 'tm8 task list']));
    for (const { command } of root.startHere) {
      const words = command.replace(/^tm8 /, '').split(' ').filter((w) => !w.startsWith('<'));
      const isHelpTopic = words[0] === 'help';
      expect(isHelpTopic ? nounHelp(words[1] as string) !== undefined : isCommandPath(words), command).toBe(true);
    }
    for (const n of root.nouns) expect(n.summary, n.name).not.toMatch(/^Operations in the /);
  });

  it('`tm8 help` prints the start-here block before the nouns', async () => {
    const r = await tm8(['help']);
    expect(r.code).toBe(0);
    expect(r.stdout.indexOf('start here')).toBeGreaterThan(-1);
    expect(r.stdout.indexOf('start here')).toBeLessThan(r.stdout.indexOf('\nnouns\n'));
    expect(r.stdout).toContain('tm8 session tree');
  });

  it('`tm8 help session` states availability once, folds the commandless operations, and maps the vocabulary', async () => {
    const r = await tm8(['help', 'session']);
    expect(r.code).toBe(0);
    expect(r.stdout.match(/\[availability unknown\]/g) ?? []).toHaveLength(1);
    const commandless = nounHelp('session')?.operationsWithoutCommand ?? [];
    expect(commandless.length).toBeGreaterThan(10);
    // Every commandless operation is still named, on far fewer lines than one pair apiece.
    for (const o of commandless) expect(r.stdout, o.operation).toContain(o.operation);
    const section = r.stdout.slice(r.stdout.indexOf('catalogued with NO cli command'), r.stdout.indexOf('Walk the agent graph'));
    expect(section.trim().split('\n').length).toBeLessThan(commandless.length);
    expect(r.stdout).toContain('One thing, several words');
    expect(r.stdout).toContain('launcher, not parent');
  });

  it('every command the session guide names is a real command', () => {
    const guide = nounHelp('session')?.guide ?? [];
    const text = guide.flatMap((s) => s.lines).join('\n');
    const named = [...text.matchAll(/tm8 ((?:[a-z][a-z-]*)(?: [a-z][a-z-]*)?)/g)].map((m) => (m[1] as string).split(' '));
    expect(named.length).toBeGreaterThan(6);
    for (const words of named) {
      expect(isCommandPath(words) || isCommandPath(words.slice(0, 1)), `tm8 ${words.join(' ')}`).toBe(true);
    }
  });

  it('`tm8 help routine` and `tm8 help session complete` agree that completing closes the process', () => {
    const routine = (nounHelp('routine')?.guide ?? []).flatMap((s) => s.lines).join('\n');
    expect(routine).toContain('tm8 session complete');
    expect(routine).toContain('claims_open');
    expect(routine).toContain('Your process then closes');
    expect(routine).toContain('--keep-process');
    expect(routine).not.toContain('not an exit');
    const complete = (commandHelp(['session', 'complete'])?.notes ?? []).join('\n');
    expect(complete).toContain('the process then closes');
    expect(complete).toContain('--keep-process');
  });

  it('the context brief lists the sessions an entity launched instead of dropping them', () => {
    const brief = renderContextBrief({
      schemaVersion: 'tm8.context.v2', id: SELF, kind: 'work_session', title: 'Build the API', version: 4, status: 'running', asOfSeq: 9,
      launchedSessions: [{ id: KID_A, kind: 'work_session', title: 'Write tests' }],
    });
    expect(brief).toContain(`launched sessions (1; whole tree: tm8 session tree ${SELF}):`);
    expect(brief).toContain(KID_A);
  });
});
