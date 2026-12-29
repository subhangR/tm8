/**
 * The discovery COMMANDS, end-to-end through `run()`, plus the registry
 * invariant that will catch a future slot wiring a command it forgot to
 * document — or documenting one it forgot to wire.
 *
 * The registry and the projection answer two DIFFERENT questions and both
 * answers are load-bearing:
 *
 *   the PROJECTION  = what the grammar contains        (including command aliases)
 *   the REGISTRY    = what this CLI build can execute  (a growing subset)
 *
 * So a path in neither is exit 2 "unknown command", and a path in the
 * projection but not the registry is exit 8 "documented, not built here" with a
 * pointer at its help. Collapsing those two into one answer is how an agent
 * concludes a command does not exist when it simply has not landed yet.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { COMMANDS, isRegisteredPath } from '../src/commands/registry.js';
import { run } from '../src/run.js';
import { byteLength, CAPS } from '../src/discovery/help.js';
import { COMMAND_PATHS, commandDiscovery, isCommandPath } from '../src/discovery/operations.js';
import { AvailabilityLedger } from '../src/discovery/availability.js';

let server: Server;
let baseUrl: string;
let requests: string[] = [];
let stdout: string[] = [];
let stderr: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push(`${req.method} ${(req.url ?? '').split('?')[0]}`);
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.statusCode = 200;
      res.end(JSON.stringify({ data: { kinds: [] }, requestId: 'req_test' }));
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

beforeEach(() => {
  requests = [];
  stdout = [];
  stderr = [];
  process.env.TM8_BASE_URL = baseUrl;
  process.env.TM8_SPACE_ID = 'spc_test';
  delete process.env.TM8_CONFIG_PATH;
  vi.spyOn(process.stdout, 'write').mockImplementation((c: unknown) => {
    stdout.push(String(c));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((c: unknown) => {
    stderr.push(String(c));
    return true;
  });
});

const out = (): string => stdout.join('');
const err = (): string => stderr.join('');

describe('the registry is composed from per-noun modules, and agrees with the projection', () => {
  /**
   * LOCAL-ONLY commands. These are exempt because they are not Server
   * capabilities and therefore have no catalog row to be documented by:
   * `help`/`completion` render the projection rather than appearing in it,
   * `worker init` is the harness bootstrap, and `doctor` diagnoses the local
   * environment. Adding a name here is the ENTIRE cost of a local-only
   * command — the catalog, its frozen counts and its digest stay untouched.
   */
  const LOCAL_ONLY = new Set(['help', 'completion', 'worker', 'doctor']);

  it('every REGISTERED command path is documented in the help projection', () => {
    expect(COMMANDS.length).toBeGreaterThan(0);
    for (const c of COMMANDS) {
      if (LOCAL_ONLY.has(c.path[0] as string)) continue;
      expect(
        isCommandPath(c.path),
        `\`${c.path.join(' ')}\` is wired but absent from the help projection`,
      ).toBe(true);
      expect(commandDiscovery(c.path)?.syntax, c.path.join(' ')).toContain('tm8 ');
    }
  });

  it('every registered command path is REACHABLE through dispatch, never "unknown command"', async () => {
    let reached = 0;
    for (const c of COMMANDS) {
      stderr = [];
      stdout = [];
      await run([...c.path, '--help']);
      expect(err(), c.path.join(' ')).not.toMatch(/unknown command/);
      reached++;
    }
    expect(reached).toBe(COMMANDS.length);
  });

  it('registration is unique — two modules cannot claim one path', () => {
    const keys = COMMANDS.map((c) => c.path.join(' '));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('the projection holds 159 command paths; the registry is an honest subset of them', () => {
    // 123 catalog rows − 2 with no command (execution.prompt, bridge.fetchBlob)
    // 121 -> 126 (2026-08-02): auth.* Identity v2 Stage 1 (4 ops, all public, all with commands).
    // 126 -> 127 (2026-08-02): execution.launch (public, with a command).
    // 127 -> 128 (2026-08-07): execution.transcript (public, with a command).
    // = 116 rows that have one; `files.uploadInit` + `files.uploadComplete` share
    // `file upload` and `artifacts.create` + `artifacts.publish` share
    // `artifact publish` ⇒ 113 DISTINCT paths.
    // 124 -> 126 (worktrees): `worktree list` and `worktree status` are ALIASES
    // over collections.query and entities.get. The count of command PATHS grows
    // and the CATALOG does not — which is the distinction this pin exists to
    // keep visible, and the reason the worktree read surface was written as
    // sugar rather than as two new operations.
    // 126 -> 127: projects.branches.list adds `project branches`.
    // 127 -> 132 (2026-08-09): Tier 2 git verbs as ALIASES over existing
    // operations (session checkpoint|rollback, worktree stage|commit|merge) —
    // five command paths, ZERO new catalog rows. Value MEASURED on the merged
    // tree per the merge-train pin rule, not computed.
    // 132 -> 134 (2026-08-09): project contention + task gate (Tier 4 git x graph).
    // 134 -> 135 (2026-08-09): execution.dispatch (`session dispatch`).
    // 135 -> 137 (2026-08-12): collection add + collection remove.
    // 137 -> 139 (2026-08-12): project file-history + project blame.
    // 139 -> 142 (2026-08-12): worktree cherry-pick|branch|stash aliases —
    // three command paths over the Tier 2 catalog rows.
    // 142 -> 143 (2026-08-13): `task import-issue`, an ALIAS over
    // entities.create — the GitHub read is local network execution the
    // catalog does not model; ZERO new catalog rows.
    // 143 -> 144 (2026-08-13, forge write): `pr merge` — the one catalog
    // row this tranche adds carries its own command.
    // 144 -> 146 (118): `space member role` and `space invite resolve`.
    // 146 -> 148: (unledgered upstream bump — the literal moved without its
    // note; measured 148 on origin/main def6f881).
    // 148 -> 149 (2026-08-16): `task axis`, an ALIAS over entities.get +
    // entities.patch — ZERO new catalog rows. Value MEASURED on this tree.
    // 149 -> 152 (W4/132): space task-workflow list|set|delete over the three
    // new catalog rows.
    // 152 -> 156 (141): `auth password`, `auth invite signup`, `auth claim
    // reissue` over the three new account-lifecycle rows, plus `node mode` — an
    // ALIAS over `auth.claim.status` (which already reports the mode), ZERO new
    // catalog rows, the same sugar posture as `worktree status` over entities.get.
    // 156 -> 159 (148): space workflow list|set|delete over the three
    // spaces.workflows rows.
    // MEASURED on the merged tree (176's `chat` noun AND the container noun).
    // Neither branch's number survives: main counts chat's five and not the
    // container paths, my branch the reverse. Summing them would be arithmetic
    // over two partial views.
    // 188 -> 189 (187): `session share` over execution.sessions.share — one
    // new catalog row, one new command path, no alias. MEASURED.
    // 360 -> 364 (Tools PR-D, 01a182cd): `tool versions`, `tool diff`, `tool starters list`,
    // `tool starters install` — ALIASES over entities.versions / tools.list / tools.create, ZERO
    // new catalog rows. MEASURED from this assertion's own failing run.
    // 364 -> 377: +13 tm8 loop create|list|show|edit|enable|disable|pause|resume|run-now|runs|run-show|stop|preview
    // (loops PR4). MEASURED on the loops integration branch's merge with main cfb4622b4.
    expect(COMMAND_PATHS).toHaveLength(431 /* +5 bridge post-approval open|get|consume|policy|policy-set (494). MEASURED. */ /* +2 craft approve|ask-changes (472). MEASURED. */ /* +4 session list|tree, task list|show: ALIASES over collections.query, entities.get and entities.context, ZERO new catalog rows (the agent graph views). MEASURED from this assertion's own failing run. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +1 bridge import-config (Bridges B1c, sugar). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +4 command paths: bridge link begin|list|revoke, bridge invite (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 tm8 label list|create|update|archive (417). MEASURED. */ /* +13 bridge command paths (Bridges B0a, 395). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +1 tm8 mcp import (#1328). MEASURED on the merge with main ce3f85076. */ /* +2 chat connectors show, mcp session provenance (#1336, CLI read parity). MEASURED on f7361270a. */ /* +3 NOT this branch: `mcp tokens create|list|revoke` (#1334), which merged without moving this literal. This branch adds NO command path — both its new ops are `cmd: null`, and the cmd-array count is 307 on origin/main and 307 here. MEASURED from this assertion own failing run. */ /* +4 mcp catalog list, mcp connect, mcp server request, chat connectors (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +5 workspace crafts list|open|close|move, workspace tabs focus (Craft L3). MEASURED. */ /* +3 workspace crafts|crafts get|crafts command (Craft L3). MEASURED. */ /* +1 tm8 workspace files open: sugar over workspace.command (File tabs). MEASURED. */ /* +1 tm8 workspace prompts resolve (MW W3.1). MEASURED. */ /* +6 tm8 workspace create|rename|color|reorder|delete|use (MW W2.1). MEASURED. */ /* +1 tm8 workspace list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 tm8 workspace get|drafts set (Spec D). MEASURED. */ /* +15 tm8 workspace: 3 command rows + 12 sugar verbs over workspace.command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 tm8 credential share|unshare|shares (992). MEASURED. */ /* +16 tm8 style commands: 12 command rows over 15 catalog rows + set|unset|import|versions aliases (284). MEASURED. */ /* +3 entity ref add|list|remove (L3, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +7 L1 aliases: space-link list|add|login|audit, task create, teammate list, whoami (no catalog rows). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */); /* +1 space credential-readiness get (credentials r1 S7; base-relative). MEASURED. */  /* +3 attention seen|unresolve|withdraw over attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4, #915; attentionSignals.raise|clear are cmd: null, no path). MEASURED on the merge with main 0be3b796: 235 + 3. */ /* +4 tm8 link list|add|login|audit (W7 CLI). MEASURED on 97589722. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +3 space leave, space member remove, node account disable (G6, 232). MEASURED. */ /* +2 space chat-defaults get/set (entity chat G). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +1 tm8 form wait: CLI-only sugar, no catalog row (Forms W2). MEASURED. */ /* +16 tm8 form commands: 13 catalog rows + close|cancel|reopen aliases (Forms W1 CLI). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ // +1 events.changes (change feed step 3). MEASURED. // +7 tm8 skill scan|list|show|create|edit|equip|unequip (2026-9-23). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    const registered = COMMANDS.filter((c) => isCommandPath(c.path));
    expect(registered.length).toBeLessThanOrEqual(COMMAND_PATHS.length);
    expect(registered.length).toBeGreaterThan(0);
  });
});

describe('tm8 help — the root shard', () => {
  it('is exit 0 with DATA on stdout and nothing on stderr', async () => {
    expect(await run(['help'])).toBe(0);
    expect(out()).toContain('entity');
    expect(stderr).toEqual([]);
  });

  it('--format json emits tm8.help.v1 inside the 8 KiB cap', async () => {
    expect(await run(['help', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as { schemaVersion: string; nouns: unknown[] };
    expect(dto.schemaVersion).toBe('tm8.help.v1');
    expect(dto.nouns.length).toBeGreaterThanOrEqual(26);
    expect(byteLength(dto)).toBeLessThanOrEqual(CAPS.root);
  });

  it('names the timeout unit in human output', async () => {
    expect(await run(['help'])).toBe(0);
    expect(out()).toContain('--timeout <seconds>');
  });
});

describe('tm8 help <noun> and <noun> <verb>', () => {
  it('a noun shard lists that noun commands', async () => {
    expect(await run(['help', 'message', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as { schemaVersion: string; commands: { command: string }[] };
    expect(dto.schemaVersion).toBe('tm8.help.noun.v1');
    expect(dto.commands.map((c) => c.command)).toContain('message send');
  });

  it('a command shard renders exact syntax', async () => {
    expect(await run(['help', 'message', 'send', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as { schemaVersion: string; syntax: string };
    expect(dto.schemaVersion).toBe('tm8.help.command.v1');
    expect(dto.syntax).toContain('tm8 message send --to');
  });

  it('`tm8 <command> --help` renders the same command shard, even when unwired', async () => {
    expect(await run(['message', 'send', '--help', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as { command: string };
    expect(dto.command).toBe('message send');
    expect(requests).toEqual([]);
  });

  it('an unknown noun is a usage error that points at discovery', async () => {
    expect(await run(['help', 'nonsense'])).toBe(2);
    expect(err()).toMatch(/tm8 help/);
    expect(stdout).toEqual([]);
  });
});

describe('tm8 help --query and --operation', () => {
  it('--query returns at most five ranked matches', async () => {
    expect(await run(['help', '--query', 'reply to the coordinator', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as { schemaVersion: string; matches: { command: string }[] };
    expect(dto.schemaVersion).toBe('tm8.help.search.v1');
    expect(dto.matches.length).toBeLessThanOrEqual(5);
    expect(dto.matches[0]?.command).toBe('message send');
  });

  it('--operation works for an INTERNAL row and renders no invocation', async () => {
    expect(await run(['help', '--operation', 'execution.prompt', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as Record<string, unknown>;
    expect(dto.exposure).toBe('internal');
    expect(dto.reason).toBe('use_message_send');
    expect(dto.syntax).toBeNull();
    expect(out()).not.toContain('session prompt');
  });

  it('--operation works for a RESERVED row with no command', async () => {
    expect(await run(['help', '--operation', 'bridge.fetchBlob', '--format', 'json'])).toBe(0);
    const dto = JSON.parse(out()) as Record<string, unknown>;
    expect(dto.command).toBeNull();
    expect(dto.availabilityReason).toBe('reserved');
  });

  it('an unknown operation name is exit 2, never a fabricated row', async () => {
    expect(await run(['help', '--operation', 'entities.yeet'])).toBe(2);
    expect(stdout).toEqual([]);
    expect(err()).toMatch(/entities\.yeet/);
  });

  it('no help surface ever touches the network', async () => {
    await run(['help']);
    await run(['help', 'entity']);
    await run(['help', 'entity', 'get']);
    await run(['help', '--query', 'anything']);
    await run(['help', '--operation', 'identity.get']);
    expect(requests).toEqual([]);
  });
});

describe('tm8 completion', () => {
  for (const shell of ['bash', 'zsh', 'fish'] as const) {
    it(`emits a ${shell} script on stdout`, async () => {
      expect(await run(['completion', shell])).toBe(0);
      expect(out().length).toBeGreaterThan(200);
      expect(out()).toContain('tm8');
      expect(stderr).toEqual([]);
    });
  }

  it('offers every documented noun, so completion and help cannot disagree', async () => {
    await run(['completion', 'bash']);
    for (const noun of ['entity', 'message', 'task', 'session', 'search']) {
      expect(out(), noun).toContain(noun);
    }
  });

  it('an unsupported shell is a usage error naming the three that work', async () => {
    expect(await run(['completion', 'powershell'])).toBe(2);
    expect(err()).toMatch(/bash/);
    expect(err()).toMatch(/zsh/);
    expect(err()).toMatch(/fish/);
  });

  it('a missing shell argument is a usage error', async () => {
    expect(await run(['completion'])).toBe(2);
  });
});

describe('tm8 search query — a live command since search.query left the reserved set', () => {
  // The command's own behaviour (flags, output, errors) is covered in
  // test/search.test.ts. What is held here is the routing: the path is wired,
  // it reaches the catalog-bound route, and it no longer refuses locally.
  it('reaches GET /v2/search instead of refusing with exit 8', async () => {
    expect(await run(['search', 'query', 'anything'])).toBe(0);
    expect(requests).toEqual(['GET /v2/search']);
    expect(err()).not.toMatch(/reserved|not_implemented/i);
  });

  it('a missing search text is a usage error, not a silent empty search', async () => {
    expect(await run(['search', 'query'])).toBe(2);
    expect(requests).toEqual([]);
  });

  it('bridge.fetchBlob, the one reserved row, has NO command at the router', async () => {
    expect(await run(['bridge', 'fetch-blob', 'file_1'])).toBe(2);
    expect(err()).toMatch(/unknown command/);
  });
});

describe('tm8 kind — a real catalog-backed command', () => {
  it('kind list reaches the catalog-bound route', async () => {
    expect(await run(['kind', 'list', '--space', 'spc_1'])).toBe(0);
    expect(requests).toEqual(['GET /v2/spaces/spc_1/entity-kinds']);
  });

  it('kind create refuses a name outside the `c:` namespace before any request', async () => {
    expect(await run(['kind', 'create', 'task', '--schema', '[]'])).toBe(2);
    expect(requests).toEqual([]);
    expect(err()).toMatch(/c:/);
  });

  it('kind create sends the custom kind to the catalog-bound route', async () => {
    const schema = '[{"name":"servings","type":"number"}]';
    expect(await run(['kind', 'create', 'c:recipe', '--schema', schema])).toBe(0);
    expect(requests).toEqual(['POST /v2/spaces/spc_test/entity-kinds']);
  });

  it('--schema given an object instead of a field-definition ARRAY fails locally', async () => {
    expect(await run(['kind', 'create', 'c:recipe', '--schema', '{"type":"object"}'])).toBe(2);
    expect(requests).toEqual([]);
    expect(err()).toMatch(/ARRAY/);
  });

  it('kind update requires something to change', async () => {
    expect(await run(['kind', 'update', 'c:recipe'])).toBe(2);
    expect(requests).toEqual([]);
  });

  it('a read refuses --mutation-id rather than accepting a meaningless one', async () => {
    expect(await run(['kind', 'list', '--mutation-id', 'x'])).toBe(2);
    expect(requests).toEqual([]);
  });
});

describe('documented-but-unwired is exit 8, NOT "unknown command"', () => {
  /**
   * THIS TEST'S ORIGINAL PREMISE EXPIRED, AND IT WENT RED RATHER THAN ROTTING.
   *
   * It used to hardcode `entity get` as "in the grammar, not yet wired". Once
   * the final domain modules were registered, `entity get` became wired and the
   * assertion `isRegisteredPath(...) === false` failed. That is the GOOD
   * outcome: it asserted a NEGATIVE, so the fix could not silently un-test it.
   * Had it asserted only `exit === 8` it would have passed for a completely
   * different reason and nobody would have looked.
   *
   * Derived from the registry now, never hardcoded, so it cannot expire twice.
   */
  const unwired = COMMAND_PATHS.filter((p) => !isRegisteredPath(p)).map((p) => p.join(' '));

  it('EVERY command in the frozen grammar is wired into the registry', () => {
    // Non-vacuity: a grammar that had become empty would trivially be "all
    // wired". Pin the floor against the catalog's own command count.
    expect(COMMAND_PATHS.length).toBeGreaterThan(90);
    expect(unwired).toEqual([]);
  });

  it.skipIf(unwired.length === 0)(
    'a real grammar command with no handler says so and points at its help',
    async () => {
      const path = (unwired[0] as string).split(' ');
      expect(isCommandPath(path)).toBe(true);
      expect(await run([...path, 'x'])).toBe(8);
      expect(err()).toMatch(new RegExp(`tm8 help ${path.join(' ')}`));
      expect(requests).toEqual([]);
    },
  );

  it('NOT MEASURED, recorded deliberately: the documented-but-unwired branch has no live example', () => {
    // `run.ts` still distinguishes "in the grammar but not implemented in THIS
    // BUILD" (exit 8) from "unknown command" (exit 2). With every command wired
    // there is no real path that reaches the first branch, so this suite CANNOT
    // exercise it and does not pretend to. Saying so out loud beats a green that
    // implies coverage nobody has.
    //
    // It also collapses the exit-8-has-two-causes trap for real commands: an
    // exit 8 from the built binary can now only be the Server's honest 501, not
    // a wiring gap. If `unwired` ever becomes non-empty the assertion above goes
    // red and the skipped test above starts running — both directions covered.
    expect(unwired.length).toBe(0);
  });

  it('a path in NEITHER is still exit 2 — the closed registry property holds', async () => {
    expect(await run(['entity', 'yeet', 'ent_1'])).toBe(2);
    expect(err()).toMatch(/unknown command/);
  });
});

describe('retired vocabulary keeps its discovery hint and gains an intent pointer (D6)', () => {
  for (const argv of [['session', 'prompt', 'ws_1', 'hi'], ['progress', 'ent_1', 'hi']]) {
    it(`\`tm8 ${argv.join(' ')}\` fails with a hint and sends nothing`, async () => {
      expect(await run(argv)).toBe(2);
      expect(err()).toMatch(/no longer exists/);
      expect(err()).toMatch(/tm8 help/);
      expect(requests).toEqual([]);
    });
  }
});

describe('availability is observed from calls the caller already made', () => {
  it('a 501 on a real call marks THAT operation unavailable, and nothing else', async () => {
    const l = new AvailabilityLedger();
    l.record('entityKinds.list', 'not_implemented');
    expect(l.observed('entityKinds.list')).toBe('not_implemented');
    expect(l.observed('entityKinds.create')).toBeUndefined();
  });
});
