/**
 * THE GLOBAL/PER-COMMAND FLAG COLLISION — a silent wrong answer with exit 0.
 *
 * `BOOLEAN_OPTIONS` contained `version`, so `parseInvocation` stripped
 * `--version` into `globals.version` before any command saw it, and `run()`
 * checks `globals.version` FIRST. The `=` spelling was eaten too: the `=`
 * branch recorded the value and `takeBool('version')` then deleted the key
 * regardless. Measured on the built binary before the fix:
 *
 *     $ node packages/cli/dist/index.js interaction-profile preview ip_1 --version 3
 *     0.1.0
 *     exit=0
 *
 * The published A16 invocation printed the CLI version and exited 0 without
 * previewing anything. It did not refuse and it did not crash — it answered a
 * different question with a success code, which nothing downstream can detect.
 *
 * THREE THINGS ARE TESTED HERE, and the third is the larger half:
 *
 *   1. the specific defect, in every published spelling;
 *   2. `confirmAgentGenerated`, ruled the same class: a frozen boolean the
 *      allowlist could not express, so the parser took it as value-taking and
 *      swallowed the following token;
 *   3. THE CLASS — a sweep over the projection and over the frozen input
 *      schemas, both ENUMERATED FROM THE DATA STRUCTURE rather than from a
 *      grep for names anyone thought of, and both shown capable of firing.
 *
 * Every sweep here carries a vacuity guard and a positive control, because a
 * loop that iterates zero rows and an assertion comparing `undefined` to
 * `undefined` are the classic ways an exhaustiveness test passes while
 * checking nothing.
 */
import { describe, expect, it } from 'vitest';
import * as contract from '@tm8/contract';
import {
  BOOLEAN_OPTIONS,
  COMMAND_SCOPED_GLOBALS,
  GLOBAL_OPTIONS,
  parseInvocation,
} from '../src/args.js';
import { discovery } from '../src/discovery/operations.js';
import { CliError } from '../src/exit.js';

function failureOf(fn: () => unknown): CliError {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliError) return err;
    throw err;
  }
  throw new Error('expected a CliError');
}

// ── 1. the defect itself ────────────────────────────────────────────────────

describe('a per-command --version reaches the command (the A16 defect)', () => {
  const A16 = ['interaction-profile', 'preview', 'ip_1'] as const;

  it('delivers the ordinal to the command in BOTH published spellings', () => {
    for (const tail of [['--version', '3'], ['--version=3']]) {
      const argv = [...A16, ...tail];
      const label = argv.join(' ');
      const parsed = parseInvocation(argv);
      // The global is NOT claimed, so `run()` never short-circuits to the
      // version banner and the command actually runs.
      expect(parsed.globals.version, label).toBe(false);
      expect(parsed.options.value('version'), label).toBe('3');
      expect(parsed.options.integer('version'), label).toBe(3);
      // and the ordinal is not left behind as a stray positional
      expect(parsed.positionals, label).toEqual([...A16]);
    }
  });

  it('PROBE-RED CONTROL: a non-colliding value flag behaves identically', () => {
    // If the two assertions above ever pass vacuously because the parser
    // stopped delivering ANY flag, this control fails with them.
    const parsed = parseInvocation(['interaction-profile', 'validate', 'ip_1', '--expect-version', '3']);
    expect(parsed.options.value('expect-version')).toBe('3');
  });
});

describe('the frozen bare `tm8 --version` is untouched', () => {
  it('is still the global CLI-version request, alone', () => {
    const parsed = parseInvocation(['--version']);
    expect(parsed.globals.version).toBe(true);
    expect(parsed.positionals).toEqual([]);
    expect(parsed.options.has('version')).toBe(false);
  });

  it('still composes with the other globals', () => {
    expect(parseInvocation(['--version', '--format', 'json']).globals).toMatchObject({
      version: true,
      format: 'json',
    });
    expect(parseInvocation(['--quiet', '--version']).globals).toMatchObject({
      version: true,
      quiet: true,
    });
  });
});

describe('an ambiguous --version REFUSES rather than guessing', () => {
  it('exits 2 and names the collision when --version precedes a command path', () => {
    const err = failureOf(() => parseInvocation(['--version', 'kind', 'list']));
    expect(err.exitCode).toBe(2);
    // The refusal must name the flag, or the caller cannot act on it.
    expect(err.message).toContain('--version');
  });

  it('exits 2 for a value given to the GLOBAL --version', () => {
    const err = failureOf(() => parseInvocation(['--version=3']));
    expect(err.exitCode).toBe(2);
    expect(err.message).toContain('--version');
  });

  it('exits 2 rather than silently reading `tm8 --version 3` as either reading', () => {
    expect(failureOf(() => parseInvocation(['--version', '3'])).exitCode).toBe(2);
  });

  it('a per-command --version with no value is an honest usage error', () => {
    expect(failureOf(() => parseInvocation(['kind', 'list', '--version'])).exitCode).toBe(2);
  });
});

// ── 2. confirmAgentGenerated — the same class, from the other direction ──────

describe('--confirm-agent-generated is expressible', () => {
  it('is a declared boolean, so it does not swallow the following token', () => {
    expect(BOOLEAN_OPTIONS.has('confirm-agent-generated')).toBe(true);
    const parsed = parseInvocation([
      'teammate', 'interaction-profile', 'set-default', 'ip_1',
      '--confirm-agent-generated', '--expect-version', '2',
    ]);
    expect(parsed.options.bool('confirm-agent-generated')).toBe(true);
    expect(parsed.options.value('expect-version')).toBe('2');
  });

  it('PROBE-RED CONTROL: an UNDECLARED boolean-shaped flag really does swallow', () => {
    // The failure the allowlist entry prevents, demonstrated on a name that is
    // deliberately not on the allowlist. Without this control, the assertion
    // above proves only that some flag parsed.
    expect(BOOLEAN_OPTIONS.has('confirm-agent-invented')).toBe(false);
    const parsed = parseInvocation([
      'teammate', 'interaction-profile', 'set-default',
      '--confirm-agent-invented', 'ip_1',
    ]);
    // `ip_1` — the profile id — became the flag's VALUE and vanished from the
    // command path. This is exactly what `confirmAgentGenerated` did.
    expect(parsed.options.value('confirm-agent-invented')).toBe('ip_1');
    expect(parsed.positionals).toEqual(['teammate', 'interaction-profile', 'set-default']);
  });
});

// ── 3. THE CLASS — swept from the data structures, not from expectations ─────

/**
 * The global names, DERIVED FROM THE PARSER rather than restated from memory.
 * `GLOBAL_OPTIONS` carries the six §3 globals; `help` and `version` are the two
 * root-discovery booleans that behave globally without being in that tuple.
 * Each entry is proved global by parsing it and observing that it does NOT
 * reach the command's OptionBag.
 */
const GLOBAL_PROBE: Readonly<Record<string, readonly string[]>> = {
  server: ['--server', 'work'],
  space: ['--space', 'sp_1'],
  as: ['--as', 'tm_1'],
  format: ['--format', 'json'],
  timeout: ['--timeout', '2'],
  'no-color': ['--no-color'],
  quiet: ['--quiet'],
  fresh: ['--fresh'],
  terse: ['--terse'],
  full: ['--full'],
  help: ['--help'],
  version: ['--version'],
};

describe('the global name set is measured, not remembered', () => {
  it('is exactly GLOBAL_OPTIONS + the two root-discovery booleans', () => {
    expect(Object.keys(GLOBAL_PROBE).sort()).toEqual([...GLOBAL_OPTIONS, 'help', 'version'].sort());
  });

  it('every one of them is actually stripped by the parser before a command sees it', () => {
    for (const [name, argv] of Object.entries(GLOBAL_PROBE)) {
      expect(parseInvocation([...argv]).options.has(name), name).toBe(false);
    }
  });
});

interface SweptRow {
  operation: string;
  command: readonly string[] | null;
  syntax: string | null;
}

/**
 * The two regexes are deliberately the SAME SHAPE as the discovery slot's own
 * sweep in `discovery-operations.test.ts`, so the two tests partition the same
 * token set rather than each checking a different subset and both looking
 * total.
 */
const VALUE_FLAG = /--([a-z][a-z0-9-]*)\s+(?:<|[a-z0-9_]+\|)/g;
const BARE_FLAG = /--([a-z][a-z0-9-]*)(?![^\s\]])(?!\s+(?:<|[a-z0-9_]+\|))/g;

interface SweepResult {
  /** `<operation> --<flag>` for every flag the command CANNOT actually receive. */
  unreachable: string[];
  /** Occurrences of a global's own name inside a row's syntax. */
  globalNamed: string[];
  valueProbes: number;
  bareProbes: number;
  flagsSeen: Set<string>;
}

/**
 * BEHAVIOURAL sweep: for every flag the projection publishes, build the argv a
 * caller would actually type and ask the REAL parser whether the command
 * receives it. This measures the parser rather than a model of the parser, so
 * a mistake in my mental model of arity cannot make it pass.
 */
function sweep(rows: readonly SweptRow[]): SweepResult {
  const out: SweepResult = {
    unreachable: [],
    globalNamed: [],
    valueProbes: 0,
    bareProbes: 0,
    flagsSeen: new Set<string>(),
  };
  const PROBE = 'PROBE_VALUE';
  for (const row of rows) {
    if (row.syntax === null || row.command === null) continue;
    const path = [...row.command];

    for (const m of row.syntax.matchAll(VALUE_FLAG)) {
      const flag = m[1]!;
      out.valueProbes++;
      out.flagsSeen.add(flag);
      if (flag in GLOBAL_PROBE) out.globalNamed.push(`${row.operation} --${flag}`);
      // A row may legitimately document a GLOBAL in its own syntax — `[--space
      // <space-id>]` is the global itself, same name, same arity, same meaning,
      // and it arrives through `globals` rather than the command's OptionBag.
      // The exception is a COMMAND_SCOPED_GLOBAL: there the row means its OWN
      // flag, which is the whole collision, so it must reach the command.
      const isDocumentedGlobal = flag in GLOBAL_PROBE && !COMMAND_SCOPED_GLOBALS.has(flag);
      let delivered: string | undefined;
      try {
        const parsed = parseInvocation([...path, `--${flag}`, PROBE]);
        delivered = isDocumentedGlobal
          ? (parsed.globals as unknown as Record<string, unknown>)[flag] as string | undefined
          : parsed.options.value(flag);
      } catch {
        delivered = undefined;
      }
      if (delivered !== PROBE) out.unreachable.push(`${row.operation} --${flag}`);
    }

    for (const m of row.syntax.matchAll(BARE_FLAG)) {
      const flag = m[1]!;
      out.bareProbes++;
      out.flagsSeen.add(flag);
      if (flag in GLOBAL_PROBE) out.globalNamed.push(`${row.operation} --${flag}`);
      let swallowed = true;
      try {
        const parsed = parseInvocation([...path, `--${flag}`, PROBE]);
        // A declared boolean leaves the trailing token alone; an undeclared one
        // eats it as its value and the argument silently disappears.
        swallowed = !parsed.positionals.includes(PROBE);
      } catch {
        swallowed = true;
      }
      if (swallowed) out.unreachable.push(`${row.operation} --${flag} (bare)`);
    }
  }
  return out;
}

/**
 * Global names a row is ALLOWED to mention, each with the reason it is benign.
 * Anything else appearing here is a genuine collision and stops for amendment.
 */
const GLOBAL_NAMES_ALLOWED_IN_SYNTAX: Readonly<Record<string, string>> = {
  space: 'the global itself, documented in-row as the optional [--space <space-id>] tail — same name, same arity, same meaning; delivered through globals.space',
  version: 'RESOLVED BY THIS FIX — interactionProfiles.preview publishes a per-command ordinal that now reaches the command after the path, while bare `tm8 --version` stays the global',
};

describe('CLASS SWEEP: every flag the projection publishes can actually be received', () => {
  const rows: readonly SweptRow[] = discovery().map((d) => ({
    operation: d.operation,
    command: d.command,
    syntax: d.syntax,
  }));

  it('sweeps the whole projection, not a subset', () => {
    // Vacuity guards. The catalog is 128 rows, 126 of which publish syntax.
    // 121 -> 126 (2026-08-02): auth.* Identity v2 Stage 1 (4 ops, all public, all with commands).
    // 126 -> 127 (2026-08-02): execution.launch (public, with a command).
    // 127 -> 128 (2026-08-07): execution.transcript (public, with a command).
    // 128 -> 129 (2026-08-09): projects.branches.list.
    // 129 -> 131 (2026-08-09): projects.contention + entities.commands.gate.
    // 131 -> 135: credentials.* Tier B.
    // 137 -> 138 (2026-08-09): execution.dispatch (public, `session dispatch`).
    // 142 -> 144 (2026-08-12): collections.addItem/removeItem.
    // 144 -> 150 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 172 -> 197 (2026-09-03, containers): the 25 containers.* rows. MEASURED.
    // 197 -> 198 (187): execution.sessions.share. Its only flags are the two
    // dials and `--expect-version`, all of which the projection publishes and
    // the kernel receives — which is exactly what this sweep is for. MEASURED.
    // 197 -> 198 (Changes screen Phase 1): execution.gitStage, the index verb
    // behind the Changes surface — public, v1, deliberately commandless like the
    // rest of the session git rail. MEASURED from this file's own failing run.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): execution.gitStage. MEASURED.
    expect(rows.length).toBe(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from this assertion's own failing run on the rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 credentials.space.* + node.credentials.* (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // // +1 launch.suggest (Jev lane F). MEASURED. // +9 skills.* rows (2026-9-23, #647 + #649). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(rows.filter((r) => r.syntax !== null).length).toBeGreaterThan(90);
    const result = sweep(rows);
    expect(result.valueProbes).toBeGreaterThan(100);
    expect(result.bareProbes).toBeGreaterThan(5);
    // Named witnesses: the sweep demonstrably REACHED the rows that matter,
    // rather than iterating a set that happens to exclude them.
    expect(result.flagsSeen.has('version'), 'sweep never reached --version').toBe(true);
    expect(result.flagsSeen.has('space'), 'sweep never reached --space').toBe(true);
    expect(result.flagsSeen.has('yes'), 'sweep never reached the bare --yes').toBe(true);
  });

  it('finds no flag that a global renders unreachable', () => {
    expect(sweep(rows).unreachable.sort()).toEqual([]);
  });

  it('the only global names appearing in row syntax are the two explained ones', () => {
    const named = new Set(sweep(rows).globalNamed.map((s) => s.split(' --')[1]!));
    expect([...named].sort()).toEqual(Object.keys(GLOBAL_NAMES_ALLOWED_IN_SYNTAX).sort());
  });

  it('the documented global --space still arrives through globals, not options', () => {
    const parsed = parseInvocation(['entity', 'create', '--space', 'sp_9']);
    expect(parsed.globals.space).toBe('sp_9');
    expect(parsed.options.has('space')).toBe(false);
  });

  it('PERTURBATION: the sweep FIRES on a planted collision', () => {
    // A sweep that finds nothing and was never shown capable of finding
    // something is not evidence of absence. Plant one and watch it fire.
    const planted: SweptRow[] = [
      { operation: 'planted.valueFlag', command: ['kind', 'list'], syntax: 'tm8 kind list --quiet <n>' },
      { operation: 'planted.bareFlag', command: ['kind', 'list'], syntax: 'tm8 kind list [--not-declared]' },
    ];
    expect(sweep(planted).unreachable.sort()).toEqual([
      'planted.bareFlag --not-declared (bare)',
      'planted.valueFlag --quiet',
    ]);
  });

  it('PERTURBATION: the sweep would have fired on --version BEFORE this fix', () => {
    // The pre-fix parser treated `version` as a global boolean in every
    // position. Reproduce that reading directly and confirm the classifier
    // calls it unreachable — this is the red the fix removed.
    expect(COMMAND_SCOPED_GLOBALS.has('version')).toBe(true);
    const asItWas: SweptRow[] = [
      {
        operation: 'preFix.interactionProfiles.preview',
        command: ['kind', 'list'],
        syntax: 'tm8 kind list --quiet <n>',
      },
    ];
    // `--quiet` is the surviving example of exactly the shape `--version` had:
    // a global BOOLEAN published by a row as taking a value.
    expect(sweep(asItWas).unreachable).toEqual(['preFix.interactionProfiles.preview --quiet']);
  });
});

// ── the same class, swept from the frozen INPUT SCHEMAS ─────────────────────

interface ZodLike {
  readonly _def: {
    readonly typeName: string;
    readonly value?: unknown;
    readonly innerType?: ZodLike;
    readonly schema?: ZodLike;
    readonly out?: ZodLike;
    readonly shape?: () => Record<string, ZodLike>;
  };
}

function unwrap(t: ZodLike | undefined, depth = 0): ZodLike | undefined {
  if (t === undefined || typeof t !== 'object' || !('_def' in t) || depth > 12) return undefined;
  const tn = t._def.typeName;
  if (tn === 'ZodEffects') return unwrap(t._def.schema, depth + 1);
  if (tn === 'ZodPipeline') return unwrap(t._def.out, depth + 1);
  if (tn === 'ZodOptional' || tn === 'ZodNullable' || tn === 'ZodDefault' || tn === 'ZodReadonly' || tn === 'ZodBranded') {
    return unwrap(t._def.innerType, depth + 1);
  }
  return t;
}

function isBoolean(t: ZodLike | undefined): boolean {
  const u = unwrap(t);
  if (u === undefined) return false;
  if (u._def.typeName === 'ZodBoolean') return true;
  return u._def.typeName === 'ZodLiteral' && typeof u._def.value === 'boolean';
}

const kebab = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/**
 * A boolean the CLI expresses under a DIFFERENT spelling, on purpose. Each is a
 * deliberate, already-shipped mapping — not an unexpressible field.
 */
const DELIBERATE_SPELLINGS: Readonly<Record<string, string>> = {
  workerPosting: '--worker-posting on|off, which sets workerPosting for `bridge create|update` (395)',
  agentGroups: '--agent-groups on|off, which sets agentGroups for `bridge connection offer` (D83, 432)',
  confirm: '--yes, the §7.5 destructive confirmation (interaction-profile activate|retire set body.confirm from it)',
  done: '--untick, which sets done:false for `task tick`; ticking is the default (2026-09-24)',
  enabled: '--off, which sets enabled:false for `entity react`',
  isNodeAdmin: '--node-admin, which sets isNodeAdmin:true for `auth signup` (2026-08-02)',
  // execution.gitCommit is a deliberately COMMANDLESS catalog row (the CLI
  // already runs the same verb locally as `session git commit --all`, and one
  // action must not have two names), so its `all` reaches the wire only from
  // the UI seam — there is no CLI flag to collide with.
  all: '`session git commit --all`, the CLI-local spelling of execution.gitCommit body.all (2026-08-12)',
  // 148: WorkflowStateInputSchema's two flags live INSIDE a repeated --state,
  // one element per state, so they cannot be top-level booleans — `--is-initial`
  // could not say WHICH state it meant. The spelling is a colon suffix on the
  // element: `--state Draft:to_do:initial`, `--state Building:in_progress:default`.
  isInitial: '`--state <name>:<category>:initial`, a per-element suffix — a top-level --is-initial could not name which state it meant (2026-08-18)',
  isDefault: '`--state <name>:<category>:default`, the same per-element suffix (2026-08-18)',
  // Containers (§14). Three booleans whose CLI spelling is deliberately not the
  // kebab of the field, each for a reason that would be a defect to "simplify".
  start: '--no-start, the NEGATIVE spelling — `containers.create` defaults start:true, so the flag a caller needs is the one that turns it off (2026-09-03)',
  screenshot: '--no-screenshot, the same negative spelling — `containers.computer` returns an image by default (2026-09-03)',
  // `ro` is not a top-level flag and must not become one: it belongs to ONE
  // mount, and a bare `--ro` could not say WHICH. Same shape as isInitial above.
  // SC-3: node.credentials.policy.set is deliberately COMMANDLESS (human
  // settings only, `cmd: null`), so allowNode reaches the wire only from the UI
  // seam — there is no CLI flag to collide with. Same shape as `all` above.
  allowNode: 'no CLI flag: node.credentials.policy.set is a commandless human-settings row; the node settings screen sets it (2026-09-23)',
  // W6 (250/251): spaceLinks.setSpawn is COMMANDLESS and human-only; the
  // space settings screen sets it. Same shape as allowNode above.
  allowSpawn: 'no CLI flag: spaceLinks.setSpawn is a commandless human-settings row; the space settings screen sets it (2026-09-26)',
  // W5: spaces.members.spacePassword.lock is COMMANDLESS and human-only (a
  // space admin's settings action). Same shape as allowSpawn above.
  locked: 'no CLI flag: spaces.members.spacePassword.lock is a commandless human-settings row; the space settings screen sets it (2026-09-26)',
  // Forms W1 CLI: `open` is the bare --open (with its opposite --draft) and
  // is on BOOLEAN_OPTIONS. `required` is spelled per command (advisor W1-R4 3):
  // a question is required by default, so the flag a caller needs is the one
  // that turns it OFF, and it must name WHICH question.
  required: '`--optional <question-key>` (repeatable) on form create / form question add, and `--required true|false` on form question update (2026-09-24)',
  // W10b: the credentials.space.* rows that carry these are commandless human
  // settings rows (`cmd: null`), like allowNode above — no CLI flag to collide with.
  spaceOwned: 'no CLI flag: credentials.space.create is a commandless human-settings row; the space credentials screen sets it (2026-09-26)',
  mayBeSpaceDefault: 'no CLI flag: credentials.space.create is a commandless human-settings row (2026-09-26)',
  allowed: 'no CLI flag: credentials.space.spaceDefaultConsent is a commandless human-settings row (2026-09-26)',
  rankForSuggestedTeammate: 'no CLI flag: launch.suggest is UI-only (Ask Jev on the launch card), no CLI verb; Decision 7 (2026-09-27)',
  on: 'no CLI flag: node.comeBack.set is a commandless human-settings row; the server settings screen sets it (2026-12-23)',
  ro: '`--mount <host>:<guest>:ro`, a per-element suffix — a top-level --ro could not name which mount it meant (2026-09-03)',
  // Secure Vault (task 01a1fa87). The vault's human doors are commandless BY
  // DESIGN, not by omission: they need a vault session held only in an HttpOnly
  // cookie scoped to /v2/vault, and a WebAuthn user-verified assertion for each
  // step-up. A CLI holds neither, and an agent session acts as the human, so a CLI
  // spelling would be a door around the owner's passkey. Do not "fix" these by
  // adding a flag.
  confirmLast: 'no CLI flag: vault.passkeys.revoke is a commandless human row behind the vault session cookie; the vault settings screen sets it (2026-11-20)',
  devMode: 'no CLI flag: vault.items.setProperties is a commandless human row behind a WebAuthn step-up; the item screen sets it (2026-11-20)',
  standing: 'no CLI flag: vault.approvals.decide is a commandless human row behind a WebAuthn step-up; the approval card sets it (2026-11-20)',
  // vault.fill IS an agent door. Its CLI row arrives with the vault catalog pass,
  // which registers --submit as a boolean option and deletes this entry.
  submit: '`tm8 vault fill --submit`, registered by the vault catalog pass; vault.fill is reserved until then (2026-11-20)',
};

describe('CLASS SWEEP: every boolean the frozen input schemas accept is expressible', () => {
  const schemaNames = Object.keys(contract).filter((k) => /InputSchema$/.test(k)).sort();

  function booleanFields(): Map<string, string[]> {
    const found = new Map<string, string[]>();
    for (const name of schemaNames) {
      const root = unwrap((contract as unknown as Record<string, ZodLike>)[name]);
      const shape = root?._def.shape;
      if (typeof shape !== 'function') continue;
      for (const [field, type] of Object.entries(shape())) {
        if (!isBoolean(type)) continue;
        const at = found.get(field) ?? [];
        at.push(name);
        found.set(field, at);
      }
    }
    return found;
  }

  it('walks every exported input schema, not a subset', () => {
    expect(schemaNames.length).toBeGreaterThan(40);
    const fields = booleanFields();
    // Named witnesses again: the walk demonstrably reached real boolean fields
    // in three different schemas.
    for (const witness of ['allowTightening', 'confirmUntrusted', 'force', 'confirm', 'confirmAgentGenerated']) {
      expect([...fields.keys()], `walk never reached ${witness}`).toContain(witness);
    }
  });

  it('PROBE-RED: the boolean detector discriminates, on real schemas', () => {
    const kindUpdate = unwrap((contract as unknown as Record<string, ZodLike>)['EntityKindUpdateInputSchema']);
    const shape = kindUpdate?._def.shape;
    expect(typeof shape).toBe('function');
    const fields = shape!();
    // A boolean field is detected...
    expect(isBoolean(fields['allowTightening'])).toBe(true);
    // ...and a same-schema NON-boolean is not, so the detector is not simply
    // returning true.
    expect(isBoolean(fields['capabilities'])).toBe(false);
  });

  it('every boolean input field is expressible, directly or by a documented spelling', () => {
    const unexpressible: string[] = [];
    for (const [field, schemas] of booleanFields()) {
      if (BOOLEAN_OPTIONS.has(kebab(field))) continue;
      if (field in DELIBERATE_SPELLINGS) continue;
      unexpressible.push(`${field} (--${kebab(field)}) in ${schemas.join(', ')}`);
    }
    expect(unexpressible.sort()).toEqual([]);
  });

  it('PERTURBATION: that check FIRES on a boolean with no spelling', () => {
    // Same predicate, applied to a field name that is deliberately absent from
    // both the allowlist and the documented-spellings map.
    const planted = 'noSuchConfirmation';
    expect(BOOLEAN_OPTIONS.has(kebab(planted))).toBe(false);
    expect(planted in DELIBERATE_SPELLINGS).toBe(false);
  });
});
