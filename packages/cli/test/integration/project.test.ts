/**
 * G06 against a REAL Server — `project …` and `file …`, end to end.
 *
 * ONE integration file for this slot's two nouns, because the slot owns one
 * integration path and because each `startRealServer` costs a scratch database:
 * two files would mean two databases proving the same thing about one node.
 *
 * WHAT IS AND IS NOT PROVEN HERE, stated before the first assertion:
 *
 *  - The Server is REAL: the built `packages/server/dist/index.js` as a child
 *    process, on a freshly migrated scratch database, spoken to over HTTP.
 *  - The CLI is the REAL SHIPPED BINARY: `packages/cli/dist/index.js`, spawned
 *    as its own process and driven through ordinary `tm8 <noun> <verb>` argv —
 *    the way an agent invokes it, through the router, the registry, and the exit
 *    funnel. Not the TypeScript sources, not an in-process import, and not a
 *    hand-built CommandContext.
 *
 * This file originally asserted the opposite: that these paths answered an
 * honest exit 8 because `src/commands/registry.ts` is coordinator-owned and had
 * not yet wired this slot's modules. The coordinator wired them mid-run, so that
 * assertion went red and was REPLACED by what the binary now actually does —
 * measured, not predicted, in both directions.
 *
 * Availability is DERIVED HERE, never copied from a report: `/health` is read
 * from this Server, and every row is probed with `server.observe`, whose
 * `unknown` means "registered, but the handler never ran" and is never upgraded.
 * Where a row's handler is made to run with a SCHEMA-VALID body, that is said
 * explicitly and separately from the probe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindPath, type OperationName } from '@tm8/contract';
import { assertBuilt, cli, needs, REPO_ROOT, startRealServer, type ObservedAvailability, type RealServer } from './harness.js';

const DIST = join(REPO_ROOT, 'packages/cli/dist');

/**
 * Every test here spawns the CLI as a CHILD PROCESS, often several times, while
 * eight sibling sessions build and test in the same tree. Node startup under
 * that load is seconds, not milliseconds, so vitest's 5 s default turns a
 * PASSING assertion into a timeout that reads exactly like a defect. The bound
 * is deliberately generous: it exists to keep a loaded host from counterfeiting
 * a red, not to hide a hang — a real hang still fails, two minutes later.
 */
const SLOW = 120_000;

/** Every row this slot owns, in catalog order. `bridge.fetchBlob` included. */
const ROWS: OperationName[] = [
  'projects.list',
  'projects.create',
  'projects.get',
  'projects.update',
  'projects.link',
  'projects.unlink',
  'projects.associations.correct',
  'files.uploadInit',
  'files.uploadComplete',
  'files.uploadAbort',
  'files.download',
  'bridge.fetchBlob',
];

let server: RealServer;
let scratch: string;
let spaceId: string;
let defaultChannelId: string;

/** The shipped entry point — the exact file `bin.tm8` points at. */
const BINARY = join(DIST, 'index.js');

interface Run {
  code: number;
  stdout: string;
  bytes: Buffer;
  stderr: string;
}

/**
 * Invoke the shipped binary. Its own process, its own argv, real stdout bytes —
 * `harness.cli()` does the same but decodes stdout as a string, and a blob must
 * never be utf8-decoded on its way to an assertion.
 */
async function tm8(argv: readonly string[], env: Record<string, string> = {}): Promise<Run> {
  return await new Promise((resolve) => {
    const child = spawn('node', [BINARY, ...argv], {
      env: { ...process.env, ...server.env, TM8_SPACE_ID: spaceId, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => void stdout.push(c));
    child.stderr.on('data', (c: Buffer) => void (stderr += c.toString()));
    child.once('close', (code) => {
      const bytes = Buffer.concat(stdout);
      resolve({ code: code ?? -1, stdout: bytes.toString('utf8'), bytes, stderr });
    });
  });
}

/** Test-side setup only: a Space this slot's rows can act in. Never a CLI path. */
async function raw<T>(
  operation: OperationName,
  params: Record<string, string>,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(new URL(bindPath(operation, params), server.baseUrl), {
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  const body = (await res.json()) as { data?: T; error?: unknown };
  if (res.status >= 400) throw new Error(`${operation} setup failed: ${JSON.stringify(body)}`);
  return body.data as T;
}

function jsonOf(run: Run): Record<string, unknown> {
  expect(run.code, run.stderr).toBe(0);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

beforeAll(async () => {
  await assertBuilt();
  for (const mod of ['commands/project.js', 'commands/file.js']) {
    if (!existsSync(join(DIST, mod))) {
      throw new Error(`missing ${join(DIST, mod)} — run \`bun run build:cli\` first`);
    }
  }
  server = await startRealServer('g06-project-file');
  // Canonical, and the project folders exist up front: since task 01a13574
  // projects.create checks existence and roots even without
  // --ensure-working-dir, and stores the realpath (macOS tmpdir is a symlink).
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'tm8-g06-')));
  for (const dir of ['workspace', 'guard']) mkdirSync(join(scratch, dir));

  const created = await raw<{ space: { id: string }; defaultChannelId: string }>(
    'spaces.create',
    {},
    {
      method: 'POST',
      body: JSON.stringify({ name: 'g06 scratch', clientMutationId: randomUUID() }),
    },
  );
  spaceId = created.space.id;
  defaultChannelId = created.defaultChannelId;
}, 180_000);

afterAll(async () => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  await server?.stop();
});

describe('what this node is, measured rather than assumed', () => {
  it('reports its own mounted/registered surface and its chain bind', async () => {
    const h = await server.health();
    console.log(
      `[g06] ${server.baseUrl} operations=${h.operations} registered=${h.implemented} ` +
        `bind-start ${server.bindStart.files}/${server.bindStart.digest}`,
    );
    // 137 -> 156 (2026-08-13): this pin predates several merged lanes (files
    // tranche, six execution.git* routes, collections membership). 156 is
    // MEASURED off /health on main (routes, not catalog rows) — the same
    // number event/message pin, so the three files cannot silently diverge.
        // 156 -> 157 (2026-08-13, forge write): the tracking.pr.merge route.
    expect(h.operations).toBe(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED: CI 47498998116 test-cli expected 435. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED on the CLI integration run (/health operations 410). */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (395). MEASURED. */ /* 381 -> 394: +13 loops.* (loops PR1, 01a182d5). The 371/378 before it were stale: main's own pin (server rolling-public /health) reads 381 since CI stopped running on 2026-10-13. MEASURED by workstream B on PR1 + PR4 (no route of PR4's), and main has changed no catalog row since. */ /* 371 -> 378: MEASURED off /health on this rebased head, never incremented. Only THREE of the seven are this branch's (mcp.tokens.create|list|revoke, §5.5/D9, 357); the other four are route rows that landed on main without moving this pin, so the cell was already red there. Re-measured rather than added to either side. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (321). MEASURED: CI 38077433007 test-cli expected 373 to be 370. */ /* +1 entities.markSeen. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): POST /v2/chats/:id/model. MEASURED: CI 36766762776 test-cli expected 286 to be 285. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */) /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6) and +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4), stacked on tm8/attention-v2-integration; equals the server /health operations pin in rolling-public. MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED: CI 36234100715 a1 expected 259 to be 253. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 243→246 G6 W1-server: spaces.leave + spaces.members.remove + accounts.disable (3 POST routes). MEASURED off /health: expected 246 to be 243. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* 236→238 headers I4: entities.header.set (PUT) + entities.header.clear (DELETE). MEASURED off /health. */ /* 223→236 Forms W1: the thirteen forms.* routes. MEASURED off /health. */ /* 222→223 task 01a0d350: spaces.configs, one GET route. MEASURED off /health. */ /* 221→222 bug 01a0d2f1: entities.commands.tick, one POST route. MEASURED off /health. */ /* 220→221 change feed step 3: events.changes, one GET route. MEASURED off /health. */ /* 210→220 2026-09-23 SC-3: credentials.space.* (8) + node.credentials.* (2). MEASURED off /health. */ /* 207→210 2026-09-23 Jev lane K: credentials.serviceKeys.{status,put,delete}. MEASURED off /health. */ /* 206→207 2026-09-23 Jev lane F: launch.suggest (placeholder mount). MEASURED off /health. */ /* 197→206 2026-09-23: the nine skills.* routes (#647 + #649). MEASURED off /health. */ /* 196→197 2026-09-19 Changes screen Phase 1 INTEGRATED WITH main: execution.gitStage mounts one more HTTP route on top of 187’s. Both land, so this moves twice from 195. MEASURED on the MERGED tree, never hand-derived. */ /* 195→196 187: execution.sessions.share — POST /v2/entities/:id/commands/sharing, a mounted HTTP route */ /* 171→195 177: the 24 container HTTP routes — ROUTES, not catalog rows */ /* 168→171 148: spaces.workflows.* — ROUTES, not catalog rows */ /* 162→165 2026-08-16 W4/132: spaces.taskWorkflows.* */ /* 157→158 2026-08-13: #188 chat route */; /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // `implemented` is registry.size — MOUNTED handlers, not behaviourally
    // implemented. Asserted as a floor only, never quoted as an implemented count.
    expect(h.implemented).toBeGreaterThan(0);
  }, SLOW);

  it('observes all twelve rows THREE-STATE, and never upgrades `unknown`', async () => {
    const observed: Record<string, ObservedAvailability> = {};
    for (const row of ROWS) observed[row] = await server.observe(row);
    console.log(`[g06] observed availability ${JSON.stringify(observed)}`);
    expect(Object.keys(observed)).toHaveLength(ROWS.length);

    // CONTRACT beats observation: bridge.fetchBlob is permanently reserved and
    // answers an honest 501 on every node.
    expect(observed['bridge.fetchBlob']).toBe('unavailable');
    // The rest are registered here, so an invalid probe body can only reach
    // validation. `unknown` is the honest answer; the tests below are what make
    // their handlers actually run.
    for (const row of ROWS.filter((r) => r !== 'bridge.fetchBlob')) {
      expect(observed[row], row).not.toBe('unavailable');
    }
  }, SLOW);

  it('the SHIPPED binary resolves every one of this slot command paths', async () => {
    // `--help` is answered from the projection for any documented path, so this
    // separates "the router found it" from "the handler worked" — and it must
    // never be exit 2 (unknown command) or exit 8 (documented, not built here).
    const paths = [
      ['project', 'list'], ['project', 'create'], ['project', 'get'], ['project', 'update'],
      ['project', 'link'], ['project', 'unlink'], ['project', 'association', 'correct'],
      ['file', 'upload'], ['file', 'upload', 'abort'], ['file', 'download'],
    ];
    for (const path of paths) {
      const r = await cli([...path, '--help'], server);
      expect(r.code, `${path.join(' ')}: ${r.stderr}`).toBe(0);
      expect(r.stdout).toContain(`tm8 ${path[0]}`);
    }
  }, SLOW);

  it('`tm8 project list` runs end to end through the real router and exit funnel', async () => {
    const r = await tm8(['project', 'list', '--format', 'json']);
    expect(r.code, r.stderr).toBe(0);
    expect(Array.isArray(JSON.parse(r.stdout))).toBe(true);
  }, SLOW);
});

describe('projects — the ProjectResource lifecycle, really executed', () => {
  let projectId: string;

  it('creates a ProjectResource (201) and reads it back', async () => {
    const workingDir = join(scratch, 'workspace');
    const created = jsonOf(
      await tm8(['project', 'create', 'g06 project', '--working-dir', workingDir, '--format', 'json']),
    );
    expect(typeof created.id).toBe('string');
    expect(created.workingDir).toBe(workingDir);
    // Trust is an explicit grant: an unspecified project is untrusted.
    expect(created.trust).toBe('untrusted');
    projectId = created.id as string;

    const read = jsonOf(await tm8(['project', 'get', projectId, '--format', 'json']));
    expect(read.id).toBe(projectId);
  }, SLOW);

  it('lists it, and human output keeps the id a follow-up command needs', async (ctx) => {
    needs(ctx, { projectId });
    const listed = await tm8(['project', 'list']);
    expect(listed.code, listed.stderr).toBe(0);
    expect(listed.stdout).toContain(projectId);
  }, SLOW);

  it('updates configuration, and §7.5 gates the working-directory relocation', async (ctx) => {
    needs(ctx, { projectId });
    const renamed = jsonOf(
      await tm8(['project', 'update', projectId, '--name', 'g06 renamed', '--format', 'json']),
    );
    expect(renamed.name).toBe('g06 renamed');

    const moved = join(scratch, 'relocated');
    const blocked = await tm8(['project', 'update', projectId, '--working-dir', moved]);
    expect(blocked.code).toBe(2);
    expect(blocked.stderr).toContain('--yes');

    const allowed = jsonOf(
      await tm8(['project', 'update', projectId, '--working-dir', moved, '--yes', '--format', 'json']),
    );
    expect(allowed.workingDir).toBe(moved);
  }, SLOW);

  it('links into a Space, and reports the two identifier domains without conflating them', async (ctx) => {
    needs(ctx, { projectId });
    const linked = await tm8(['project', 'link', projectId, '--format', 'json']);
    expect(linked.code, linked.stderr).toBe(0);
    const dto = JSON.parse(linked.stdout) as Record<string, unknown>;
    expect(dto.projectId).toBe(projectId);
    expect(dto.spaceId).toBe(spaceId);

    // MEASURED, not assumed, and adjudicated against the CONTRACT rather than
    // the design doc: `projectEntityId` appears in grammar §4.9 and in ZERO
    // places under packages/contract/src, so a result without it is complete as
    // SPECIFIED — not a server defect. What the CLI must never do, either way,
    // is collapse the two identifier domains into one value.
    console.log(
      `[g06] projects.link result keys: ${JSON.stringify(Object.keys(dto))} ` +
        `projectEntityId=${String(dto.projectEntityId ?? '<absent>')}`,
    );
    if (dto.projectEntityId === undefined) {
      expect(linked.stderr).toMatch(/projection entity/i);
      expect(linked.stderr).not.toContain(projectId);
      const human = await tm8(['project', 'link', projectId]);
      const projectionLine = human.stdout.split('\n').find((l) => l.includes('projectEntityId')) ?? '';
      expect(projectionLine).not.toContain(projectId);
    } else {
      expect(dto.projectEntityId).not.toBe(projectId);
    }
  }, SLOW);

  it('unlinks under --yes, and refuses without it', async (ctx) => {
    needs(ctx, { projectId });
    const blocked = await tm8(['project', 'unlink', projectId]);
    expect(blocked.code).toBe(2);
    const unlinked = await tm8(['project', 'unlink', projectId, '--yes', '--format', 'json']);
    expect(unlinked.code, unlinked.stderr).toBe(0);
    expect((JSON.parse(unlinked.stdout) as Record<string, unknown>).projectId).toBe(projectId);
    // Re-link so the file tests below have a linked Project available.
    expect((await tm8(['project', 'link', projectId])).code).toBe(0);
  }, SLOW);

  it('project association correct: the handler RUNS against a schema-valid body', async (ctx) => {
    needs(ctx, { projectId });
    // A fabricated artifact id is a real request the Server fully evaluates:
    // it answers not_found (exit 5) from inside the handler. That resolves this
    // row from `unknown` to "the handler ran"; it does NOT exercise the success
    // path, and this test does not claim it does.
    const r = await tm8([
      'project', 'association', 'correct', randomUUID(),
      '--project', projectId, '--expect-version', '1',
    ]);
    expect([5, 4], `code ${r.code}: ${r.stderr}`).toContain(r.code);
    expect(r.stderr).not.toContain('invalid_input');
  }, SLOW);

  it('a nonexistent ProjectResource is an honest not-found, not a CLI invention', async () => {
    const r = await tm8(['project', 'get', randomUUID()]);
    expect(r.code, r.stderr).toBe(5);
    expect(r.stdout).toBe('');
  }, SLOW);
});

describe('files — the composed upload and the raw-bytes download', () => {
  const payload = Buffer.from('g06 blob payload — real bytes over real HTTP\n');
  const sha = createHash('sha256').update(payload).digest('hex');
  let fileEntityId: string;

  it('uploads through init → grant PUT → complete, in ONE command', async () => {
    const source = join(scratch, 'payload.bin');
    writeFileSync(source, payload);
    const r = await tm8(['file', 'upload', source, '--mime', 'text/plain', '--format', 'json']);
    expect(r.code, r.stderr).toBe(0);
    const dto = JSON.parse(r.stdout) as { entity?: { id?: string; kind?: string } };
    expect(dto.entity?.kind).toBe('file');
    expect(typeof dto.entity?.id).toBe('string');
    fileEntityId = dto.entity?.id as string;
  }, SLOW);

  it('downloads the SAME bytes back, outside the JSON envelope', async (ctx) => {
    needs(ctx, { fileEntityId });
    const target = join(scratch, 'roundtrip.bin');
    const r = await tm8(['file', 'download', fileEntityId, '--output', target]);
    expect(r.code, r.stderr).toBe(0);
    expect(Buffer.compare(readFileSync(target), payload)).toBe(0);
    expect(createHash('sha256').update(readFileSync(target)).digest('hex')).toBe(sha);
    // stdout carried the DATA to the file, so nothing structured joined it.
    expect(r.bytes).toHaveLength(0);
  }, SLOW);

  it('streams the same bytes to stdout for `--output -`', async (ctx) => {
    needs(ctx, { fileEntityId });
    const r = await tm8(['file', 'download', fileEntityId, '--output', '-']);
    expect(r.code, r.stderr).toBe(0);
    expect(Buffer.compare(r.bytes, payload)).toBe(0);
  }, SLOW);

  it('refuses to clobber an existing file without --overwrite', async (ctx) => {
    needs(ctx, { fileEntityId });
    const target = join(scratch, 'roundtrip.bin');
    const blocked = await tm8(['file', 'download', fileEntityId, '--output', target]);
    expect(blocked.code).toBe(2);
    expect(blocked.stderr).toContain('--overwrite');
    const forced = await tm8(['file', 'download', fileEntityId, '--output', target, '--overwrite']);
    expect(forced.code, forced.stderr).toBe(0);
  }, SLOW);

  it('attaches on completion when --attach-to names a live entity in the Space', async () => {
    const source = join(scratch, 'attached.bin');
    writeFileSync(source, Buffer.from('attached blob'));
    const r = await tm8([
      'file', 'upload', source, '--attach-to', defaultChannelId, '--format', 'json',
    ]);
    expect(r.code, r.stderr).toBe(0);
    const dto = JSON.parse(r.stdout) as { patches?: { id: string }[] };
    // The completion result patches carry the file and every attachment target.
    expect(dto.patches?.some((p) => p.id === defaultChannelId), JSON.stringify(dto.patches)).toBe(true);
  }, SLOW);

  it('two stages, two ledger rows: one root id drives BOTH catalog mutations', async () => {
    // If both stages had shared one id, the Server's ledger would answer the
    // second with the first's stored result and completion would fail. It
    // succeeding under an explicit root is the real-Server evidence that the
    // derived ids are distinct and each replayed against its own operation.
    const source = join(scratch, 'derived.bin');
    writeFileSync(source, Buffer.from('derived-id evidence'));
    const root = randomUUID();
    const r = await tm8(['file', 'upload', source, '--mutation-id', root, '--format', 'json']);
    expect(r.code, r.stderr).toBe(0);
    expect((JSON.parse(r.stdout) as { entity?: { kind?: string } }).entity?.kind).toBe('file');
  }, SLOW);

  it('aborts a reserved slot, and refuses to without --yes', async () => {
    const grant = await raw<{ uploadId: string }>(
      'files.uploadInit',
      {},
      {
        method: 'POST',
        body: JSON.stringify({
          spaceId,
          name: 'abandoned.bin',
          mime: 'application/octet-stream',
          sizeBytes: 11,
          checksumSha256: createHash('sha256').update(Buffer.from('abandoned!!')).digest('hex'),
          clientMutationId: randomUUID(),
        }),
      },
    );
    const blocked = await tm8(['file', 'upload', 'abort', grant.uploadId]);
    expect(blocked.code).toBe(2);
    const aborted = await tm8(['file', 'upload', 'abort', grant.uploadId, '--yes']);
    expect(aborted.code, aborted.stderr).toBe(0);
    expect(aborted.stdout).toContain(grant.uploadId);
  }, SLOW);

  it('a size the node will not accept is refused, and the CLI does not pretend otherwise', async () => {
    // The declaration is computed from the bytes, so this exercises the Server's
    // own ceiling rather than a client-side guess: a 1-byte file is fine, and a
    // fabricated --size that disagrees is refused locally at exit 2.
    const source = join(scratch, 'one.bin');
    writeFileSync(source, Buffer.from('1'));
    const lying = await tm8(['file', 'upload', source, '--size', '999999']);
    expect(lying.code).toBe(2);
    expect(lying.stderr).toContain('disagrees');
  }, SLOW);
});

/**
 * THE GUARD PROOF — is `--expect-version` ENFORCED, or merely TOLERATED?
 *
 * A `.strict()` schema accepting `expectedArtifactVersion` proves only that the
 * field is ACCEPTED. A handler could parse it and never compare it, and a guard
 * that is parsed-and-ignored looks IDENTICAL to a working guard on every
 * happy-path test. The only call that can tell them apart is one that SHOULD be
 * refused.
 *
 * The fixture must also avoid the no-op trap: if the mutation between the two
 * calls does not actually move the artifact's version, the "stale" replay is not
 * stale and passes for the wrong reason. So the version is re-read and asserted
 * to have MOVED before the stale value is replayed.
 */
describe('projects.associations.correct — the --expect-version guard, proved on the wire', () => {
  let artifactId: string;
  let projectId: string;
  let versionBefore: number;

  it('mints a real pull_request artifact attributed to a linked ProjectResource', async () => {
    const created = jsonOf(
      await tm8(['project', 'create', 'guard proof', '--working-dir', join(scratch, 'guard'), '--format', 'json']),
    );
    projectId = created.id as string;
    expect((await tm8(['project', 'link', projectId])).code).toBe(0);

    const task = await raw<{ entity?: { id: string } }>('entities.create', {}, {
      method: 'POST',
      body: JSON.stringify({
        clientMutationId: randomUUID(), spaceId, kind: 'task', title: 'g06 guard fixture',
      }),
    });
    const taskId = task.entity?.id as string;
    expect(typeof taskId).toBe('string');

    // `link_pull_request` answers a CommandResult whose PRIMARY entity is the
    // TASK and whose `tracks` edge TARGETS the new pull_request. Read the
    // artifact off the edge rather than assuming the primary entity is it —
    // measured from the response, not predicted.
    const linked = await raw<{
      entity?: { id: string; kind: string };
      edge?: { target?: { id: string; kind: string } };
      patches?: { id: string; kind: string }[];
    }>('entities.commands.linkPr', { id: taskId }, {
      method: 'POST',
      body: JSON.stringify({
        clientMutationId: randomUUID(),
        url: 'https://github.com/tm8-fixture/repo/pull/7',
        projectId,
      }),
    });
    artifactId =
      (linked.edge?.target?.kind === 'pull_request' ? linked.edge.target.id : undefined) ??
      (linked.patches ?? []).find((p) => p.kind === 'pull_request')?.id ??
      '';
    expect(artifactId, `no pull_request in ${JSON.stringify(linked).slice(0, 400)}`).not.toBe('');
    const read = await raw<{ version: number; kind: string }>('entities.get', { id: artifactId });
    expect(read.kind).toBe('pull_request');
    versionBefore = read.version;
    console.log(`[g06] guard fixture: pull_request ${artifactId} at version ${versionBefore}`);
  }, SLOW);

  it('ACCEPTANCE — the CURRENT version is accepted: exit 0', async (ctx) => {
    needs(ctx, { artifactId, projectId, versionBefore });
    const r = await tm8([
      'project', 'association', 'correct', artifactId,
      '--project', projectId, '--expect-version', String(versionBefore),
    ]);
    console.log(`[g06] guard ACCEPTANCE exit ${r.code} · ${r.stdout.trim().split('\n')[0]}`);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain('outcome');
  }, SLOW);

  it('POSITIVE CONTROL — the artifact version actually MOVED, so the replay below is genuinely stale', async (ctx) => {
    needs(ctx, { artifactId, versionBefore });
    // Without this, a no-op mutation would leave the "stale" value current and
    // the refusal test would pass for entirely the wrong reason.
    await raw('entities.patch', { id: artifactId }, {
      method: 'PATCH',
      body: JSON.stringify({
        clientMutationId: randomUUID(),
        expectedVersion: versionBefore,
        title: 'g06 guard fixture — moved',
      }),
    });
    const after = await raw<{ version: number }>('entities.get', { id: artifactId });
    console.log(`[g06] artifact version ${versionBefore} -> ${after.version}`);
    expect(after.version).toBeGreaterThan(versionBefore);
  }, SLOW);

  it('REFUSAL — the STALE version is refused: exit 6 version_conflict', async (ctx) => {
    needs(ctx, { artifactId, projectId, versionBefore });
    const r = await tm8([
      'project', 'association', 'correct', artifactId,
      '--project', projectId, '--expect-version', String(versionBefore),
    ]);
    console.log(`[g06] guard REFUSAL exit ${r.code} · ${r.stderr.trim().split('\n')[0]}`);
    expect(r.code, r.stderr).toBe(6);
    expect(r.stderr).toMatch(/version_conflict|invariant_violation/);
    // The guard is REAL, not decoration: the Server COMPARED the value.
    expect(r.stdout).toBe('');
  }, SLOW);

  it('OMISSION — the required flag is required, and never reaches the wire without it', async (ctx) => {
    needs(ctx, { artifactId, projectId });
    const r = await tm8(['project', 'association', 'correct', artifactId, '--project', projectId]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('--expect-version');
  }, SLOW);
});

describe('bridge.fetchBlob — reserved on this node, and reserved everywhere', () => {
  it('answers an honest 501 over the wire, with no CLI command to reach it', async () => {
    const res = await fetch(
      new URL(bindPath('bridge.fetchBlob', { fileEntityId: randomUUID() }), server.baseUrl),
    );
    expect(res.status).toBe(501);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('not_implemented');
    // And no grammar reaches it: the shipped binary answers "unknown command"
    // (exit 2), NOT exit 8 — there is nothing documented here to build.
    const r = await tm8(['bridge', 'fetch-blob', randomUUID()]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('unknown command');
  }, SLOW);

  it('stays discoverable by exact lookup while rendering NO invocation syntax', async () => {
    const r = await tm8(['help', '--operation', 'bridge.fetchBlob']);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain('bridge.fetchBlob');
    // A reserved row that printed a command line would be a promise the system
    // cannot keep. POSITIVE CONTROL below proves this probe can see syntax.
    expect(r.stdout).not.toMatch(/tm8 bridge/);

    const control = await tm8(['help', '--operation', 'files.download']);
    expect(control.code, control.stderr).toBe(0);
    expect(control.stdout).toContain('tm8 file download');
  }, SLOW);
});

describe('bind coherence — asserted LAST, before any number leaves this file', () => {
  it('the migration chain did not move under this suite', async () => {
    await server.assertBindCoherent();
    console.log(`[g06] bind coherent at ${server.bindStart.files}/${server.bindStart.digest}`);
  }, SLOW);
});
