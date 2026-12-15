/**
 * PR2 — the credential home, the launcher, the probes and the session service,
 * proved against a REAL PostgreSQL through the REAL `Db`.
 *
 * WHY THE REAL `Db` AND NOT A HAND-BOUND HARNESS. PR1's suite proved 082's RPC
 * gate by binding `tm8.auth_kind` itself, with its own `set_config`. That is
 * the right test for a migration and it says NOTHING about the server: until
 * this lane, `BIND_CLAIMS_SQL` bound four claims and `internal.require_human_
 * auth_kind()` — which fails closed — refused every caller that arrived through
 * `PgDb`. A green built on a claim the product does not set is the exact
 * false-green this feature's history keeps producing. So every assertion below
 * goes through `createDb(...)` with no hand-binding anywhere, and the claim
 * arrives the way a request's would: from `DbClaims.authKind`.
 *
 * WHY IT CANNOT BE A FakeDb TEST. Everything under test is a Postgres feature:
 * RLS, a partial unique index, a plpgsql `raise ... using errcode`, a
 * `security definer` body. A FakeDb test here would assert the behaviour of a
 * JavaScript object that has none of them, and it would be green and worth
 * nothing.
 *
 * THE TWO-PRINCIPAL RULE. Isolation is proved with Alice and Bob, two distinct
 * identities with two distinct accounts. One principal cannot distinguish "the
 * policy works" from "there was only ever one row".
 */
import { mkdtemp, mkdir, chmod, stat, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CollabError } from '@tm8/contract';

import type { PtyHostService } from '@tm8/execution';
import type { Logger } from '@tm8/execution';
import { ANTIGRAVITY_TOKEN_FILE, CredentialSessionLauncher, CREDENTIAL_LOGIN_COMMANDS } from '@tm8/execution';

import { createDb } from '../../src/db/client.js';
import { sqlStateToCode } from '../../src/db/errors.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import {
  credentialConfigDir,
  credentialHomeDir,
  ensureCredentialHome,
} from '../../src/credentials/agent-credential-home.js';
import {
  assertNoGitHubTokenEnv,
  captureGitHubToken,
  CREDENTIAL_PROBE_COMMANDS,
  measureCredentialBinary,
  runCredentialProbe as runCredentialProbeImpl,
  type CredentialBinaryResolver,
  type CommandOutcome,
  type CommandRunner,
  type RunCredentialProbeInput,
} from '../../src/facade/services/w2/credential-probe.js';
import {
  resolveCredentialSessionCap,
  W2CredentialSessionsService,
} from '../../src/facade/services/w2/credential-sessions.js';
import { W2CredentialCatalogService } from '../../src/facade/services/w2/credential-catalog.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

// Real Postgres + a real pool: the default 5s test timeout is not survivable
// under load, and a hook that drops a database does not fit in 10s.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

interface Fixture {
  aliceIdentity: string;
  bobIdentity: string;
  space: string;
  aliceMember: string;
  bobMember: string;
  teamMember: string;
}

let database: W1ScratchDatabase;
let db: Db;
let fixture: Fixture;
let dataDir: string;

/** The claim envelope a BROWSER request produces once R11's binding is in. */
function humanClaims(identityId: string): DbClaims {
  return { identityId, nodeAdmin: false, requestId: 'req-pr2', authKind: 'browser' };
}

/**
 * The code a CALLER actually sees, and the SQLSTATE that produced it.
 *
 * `PgDb` translates every driver error through `translateDbError`, so an
 * assertion on a raw SQLSTATE here would be testing a layer the product does
 * not expose — and would fail even when the refusal is perfectly correct. But
 * asserting only the contract code loses which database rule fired: `forbidden`
 * is reachable from several SQLSTATEs. So each refusal below pins BOTH ends of
 * the chain — the SQLSTATE the RPC raised, via the translation table, and the
 * code the client receives. A change at either end fails.
 */
function refusalCode(error: unknown): string {
  if (error instanceof CollabError) return error.code;
  const direct = (error as { code?: string }).code;
  if (typeof direct === 'string') return direct;
  return `not-a-CollabError: ${String(error)}`;
}

/** Assert a refusal by the SQLSTATE that caused it, through the real mapping. */
function expectRefusedBySqlstate(error: unknown, expectedSqlstate: string): void {
  const expectedCode = sqlStateToCode(expectedSqlstate);
  // Guards the guard: a typo'd SQLSTATE would map to undefined and the
  // assertion below would compare undefined to undefined and pass.
  expect(expectedCode, `SQLSTATE ${expectedSqlstate} is not in the translation table`).toBeDefined();
  expect(refusalCode(error)).toBe(expectedCode);
}

async function captureError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, the statement succeeded');
}

// ---------------------------------------------------------------------------
// A PTY host stand-in. It records spawns and models liveness, which is all the
// service ever asks of it.
// ---------------------------------------------------------------------------
interface FakePty {
  pty: PtyHostService;
  spawns: { sessionId: string; command: string; cwd: string; env: Record<string, string> }[];
  kills: string[];
  live: Set<string>;
}

function fakePty(): FakePty {
  const spawns: FakePty['spawns'] = [];
  const kills: string[] = [];
  const live = new Set<string>();
  const pty = {
    spawnIfAbsent(params: {
      sessionId: string;
      command: string;
      cwd: string;
      env: Record<string, string>;
    }): { reused: boolean } {
      const reused = live.has(params.sessionId);
      spawns.push(params);
      live.add(params.sessionId);
      return { reused };
    },
    hasSession(sessionId: string): boolean {
      return live.has(sessionId);
    },
    kill(sessionId: string): 'killed' | 'not_found' {
      kills.push(sessionId);
      if (!live.delete(sessionId)) return 'not_found';
      return 'killed';
    },
  } as unknown as PtyHostService;
  return { pty, spawns, kills, live };
}

function outcome(partial: Partial<CommandOutcome>): CommandOutcome {
  return { exitCode: 0, stdout: '', stderr: '', ...partial };
}

/** Vendor commands are faked in this suite, so binary presence is faked separately. */
const BINARY_PRESENT: CredentialBinaryResolver = ({ binary }) => `/test/bin/${binary}`;

function runCredentialProbe(input: RunCredentialProbeInput) {
  return runCredentialProbeImpl({ ...input, resolveBinary: BINARY_PRESENT });
}

async function seed(): Promise<Fixture> {
  return database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    const ids = (
      await client.query<Fixture>(
        `select 'pr2-alice'::text "aliceIdentity", 'pr2-bob'::text "bobIdentity",
                internal.new_id()::text "space",
                internal.new_id()::text "aliceMember", internal.new_id()::text "bobMember",
                internal.new_id()::text "teamMember"`,
      )
    ).rows[0]!;

    await client.query(
      `insert into public.user_profiles(identity_id, display_name)
       values ($1, 'Alice'), ($2, 'Bob')`,
      [ids.aliceIdentity, ids.bobIdentity],
    );
    await client.query(
      `insert into public.accounts(identity_id, username, display_name, is_node_admin, is_owner)
       values ($1, 'pr2-alice', 'Alice', false, true),
              ($2, 'pr2-bob', 'Bob', false, false)`,
      [ids.aliceIdentity, ids.bobIdentity],
    );
    await client.query(
      `insert into public.spaces(id, name, created_by_identity) values ($1, 'PR2', $2)`,
      [ids.space, ids.aliceIdentity],
    );
    await client.query(
      `insert into public.entities(id, space_id, kind, position, created_by)
       values ($2, $1, 'member', 0, $2), ($3, $1, 'member', 1, $3), ($4, $1, 'team_member', 2, $2)`,
      [ids.space, ids.aliceMember, ids.bobMember, ids.teamMember],
    );
    await client.query(
      `insert into public.members(entity_id, space_id, identity_id, role, display_name)
       values ($2, $1, $4, 'owner', 'Alice'), ($3, $1, $5, 'member', 'Bob')`,
      [ids.space, ids.aliceMember, ids.bobMember, ids.aliceIdentity, ids.bobIdentity],
    );
    await client.query(
      `insert into public.team_members(entity_id, owner_member_id, name)
       values ($1, $2, 'Worker')`,
      [ids.teamMember, ids.aliceMember],
    );
    return ids;
  });
}

beforeAll(async () => {
  database = await createW1ScratchDatabase('pr2_cred');
  database.apply(migrationFiles());
  fixture = await seed();
  db = createDb(database.url, { max: 6 });
  dataDir = await mkdtemp(join(tmpdir(), 'tm8-pr2-'));
});

afterAll(async () => {
  await db?.end();
  await database?.destroy();
  if (dataDir?.includes('tm8-pr2-')) await rm(dataDir, { recursive: true, force: true });
});

// ===========================================================================
// R11 — the fifth claim, through the real Db, with NO hand-binding
// ===========================================================================

describe('R11 — tm8.auth_kind is bound by the server, not by a test harness', () => {
  it('binds the fifth GUC inside the transaction', async () => {
    const [row] = await db.query<{ kind: string }>(
      humanClaims(fixture.aliceIdentity),
      `select current_setting('tm8.auth_kind', true) as kind`,
    );
    // Before this lane, BIND_CLAIMS_SQL bound four claims and this read NULL —
    // which is exactly what makes require_human_auth_kind refuse everyone.
    expect(row!.kind).toBe('browser');
  });

  it('lets a BROWSER principal start a credential session', async () => {
    const started = await db.rpc<{ workSessionId: string; provider: string }>(
      humanClaims(fixture.aliceIdentity),
      'start_credential_session',
      [fixture.space, 'anthropic', 900, 2],
    );
    expect(started.provider).toBe('anthropic');
    await db.rpc(humanClaims(fixture.aliceIdentity), 'finish_credential_session', [
      started.workSessionId,
    ]);
  });

  it('refuses an AGENT principal with 42501, even though it carries its owner’s identity', async () => {
    // The measured reason this matters (sub-doc 14, C7): an agent's bearer
    // credential binds the SPAWNING HUMAN's account, so identity_id(),
    // can_act_as and is_space_member all answer as Alice. `kind` is the only
    // thing that tells them apart — and here it is Alice's own identity.
    const error = await captureError(() =>
      db.rpc(
        { ...humanClaims(fixture.aliceIdentity), authKind: 'agent' },
        'start_credential_session',
        [fixture.space, 'openai', 900, 2],
      ),
    );
    expectRefusedBySqlstate(error, '42501');
    expect(refusalCode(error)).toBe('forbidden');
  });

  it('refuses an AGENT_RUNTIME principal with 42501 at the Postgres guard too', async () => {
    const error = await captureError(() =>
      db.rpc(
        { ...humanClaims(fixture.aliceIdentity), authKind: 'agent_runtime' },
        'start_credential_session',
        [fixture.space, 'openai', 900, 2],
      ),
    );
    expectRefusedBySqlstate(error, '42501');
    expect(refusalCode(error)).toBe('forbidden');
  });

  it('refuses a principal with NO kind — fail closed, no is-null escape', async () => {
    const { authKind: _dropped, ...noKind } = humanClaims(fixture.aliceIdentity);
    const error = await captureError(() =>
      db.rpc(noKind, 'start_credential_session', [fixture.space, 'openai', 900, 2]),
    );
    expectRefusedBySqlstate(error, '42501');
  });

  it('refuses an UNRECOGNISED kind rather than treating unknown as human', async () => {
    const error = await captureError(() =>
      db.rpc(
        { ...humanClaims(fixture.aliceIdentity), authKind: 'service' },
        'start_credential_session',
        [fixture.space, 'openai', 900, 2],
      ),
    );
    expectRefusedBySqlstate(error, '42501');
  });

  it('refuses the other three credential RPCs to an agent too — status included', async () => {
    const agent = { ...humanClaims(fixture.aliceIdentity), authKind: 'agent' };
    for (const [fn, args] of [
      ['set_account_agent_credential', ['anthropic', null, 'claude.ai', 'active']],
      ['delete_account_agent_credential', ['anthropic']],
      ['finish_credential_session', ['00000000-0000-0000-0000-000000000000']],
    ] as const) {
      const error = await captureError(() => db.rpc(agent, fn, args as readonly unknown[]));
      expect(refusalCode(error), `${fn} admitted an agent`).toBe(sqlStateToCode('42501'));
    }
  });
});

// ===========================================================================
// Acceptance criterion 7 — the credential home is 0700, including the repair
// ===========================================================================

describe('AC7 — the credential home, and the 0755 repair case', () => {
  const mode = async (path: string): Promise<string> =>
    ((await stat(path)).mode & 0o777).toString(8);

  it('creates all three levels at 0700', async () => {
    const { homeDir, configDir } = await ensureCredentialHome(dataDir, 'identity-fresh', 'anthropic');
    expect(homeDir).toBe(credentialHomeDir(dataDir, 'identity-fresh'));
    expect(configDir).toBe(credentialConfigDir(dataDir, 'identity-fresh', 'anthropic'));
    expect(await mode(join(dataDir, 'credentials'))).toBe('700');
    expect(await mode(homeDir)).toBe('700');
    expect(await mode(configDir)).toBe('700');
  });

  it('REPAIRS a directory that already exists at 0755 — the case mkdir silently ignores', async () => {
    // The failure this covers is not hypothetical: `mkdir(path, {mode})` applies
    // its mode only to directories it CREATES, so on an upgraded node the call
    // returns success having changed nothing, and a world-readable directory
    // holds `.credentials.json`. Every observable signal says it worked.
    const identity = 'identity-legacy';
    const home = credentialHomeDir(dataDir, identity);
    const config = credentialConfigDir(dataDir, identity, 'github');
    await mkdir(config, { recursive: true });
    await chmod(join(dataDir, 'credentials'), 0o755);
    await chmod(home, 0o755);
    await chmod(config, 0o755);
    // The precondition, asserted — otherwise a repair test can pass against a
    // directory that was never broken.
    expect(await mode(home)).toBe('755');

    await ensureCredentialHome(dataDir, identity, 'github');

    expect(await mode(join(dataDir, 'credentials'))).toBe('700');
    expect(await mode(home)).toBe('700');
    expect(await mode(config)).toBe('700');
  });

  it('gives two identities two different homes', async () => {
    const alice = await ensureCredentialHome(dataDir, 'identity-a', 'anthropic');
    const bob = await ensureCredentialHome(dataDir, 'identity-b', 'anthropic');
    expect(alice.configDir).not.toBe(bob.configDir);
  });

  it.each(['gemini', 'hermes', 'cursor'] as const)(
    'creates the new %s identity and provider directories at 0700 too',
    async (provider) => {
      const identity = `identity-${provider}`;
      const { homeDir, configDir } = await ensureCredentialHome(dataDir, identity, provider);
      expect(homeDir).toBe(credentialHomeDir(dataDir, identity));
      expect(configDir).toBe(credentialConfigDir(dataDir, identity, provider));
      expect(await mode(homeDir)).toBe('700');
      expect(await mode(configDir)).toBe('700');
    },
  );

  it('refuses an identity id that would escape the credentials root', async () => {
    for (const hostile of ['../../etc', 'a/b', '..', '']) {
      await expect(ensureCredentialHome(dataDir, hostile, 'anthropic')).rejects.toThrow();
    }
  });
});

// ===========================================================================
// Acceptance criteria 5 and 6 — the probes
// ===========================================================================

describe('AC6 — success is never inferred from a clean exit', () => {
  it('uses the login terminal PATH after withAgentBinDirs adds the server home bin dir', async () => {
    const serverHome = join(dataDir, 'binary-server-home');
    const binDir = join(serverHome, '.local', 'bin');
    await mkdir(binDir, { recursive: true });

    let measuredPath = '';
    const measurement = measureCredentialBinary({
      provider: 'gemini',
      homeDir: join(dataDir, 'credentials', 'binary-identity'),
      configDir: join(dataDir, 'credentials', 'binary-identity', 'gemini'),
      parentEnv: { HOME: serverHome, PATH: '/usr/bin:/bin' },
      resolveBinary: ({ binary, path }) => {
        expect(binary).toBe('gemini');
        measuredPath = path;
        return join(binDir, binary);
      },
    });

    expect(measuredPath.split(':')).toContain(binDir);
    expect(measurement.status).toBe('available');
  });

  it('reports a measured absent binary as unavailable without running a guessed probe', async () => {
    const run = vi.fn<CommandRunner>(async () =>
      outcome({ stdout: JSON.stringify({ loggedIn: true }) }),
    );
    const probe = await runCredentialProbeImpl({
      provider: 'hermes',
      env: { HOME: '/identity-home', PATH: '/definitely-empty' },
      cwd: '/identity-home',
      run,
      resolveBinary: () => null,
    });

    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('unavailable');
    expect(probe.detail).toContain("'hermes'");
    expect(run).not.toHaveBeenCalled();
  });

  it('confirms Gemini only from its measured OAuth file and never invents a status verb', async () => {
    const { homeDir } = await ensureCredentialHome(dataDir, 'probe-gemini', 'gemini');
    const geminiDir = join(homeDir, '.gemini');
    await mkdir(geminiDir, { recursive: true });
    await writeFile(join(geminiDir, 'oauth_creds.json'), '{}', { mode: 0o600 });
    const run = vi.fn<CommandRunner>(async () => outcome({}));

    const probe = await runCredentialProbe({
      provider: 'gemini',
      env: { HOME: homeDir, PATH: '/test/bin' },
      cwd: homeDir,
      run,
    });

    expect(probe).toMatchObject({ provider: 'gemini', connected: true, status: 'active' });
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps a present Hermes binary unknown until its credential file shape is measured', async () => {
    const run = vi.fn<CommandRunner>(async () => outcome({}));
    const probe = await runCredentialProbe({
      provider: 'hermes',
      env: { HOME: '/identity-home', PATH: '/test/bin' },
      cwd: '/identity-home',
      run,
    });

    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('stale');
    expect(probe.detail).toMatch(/neither a status verb nor a credential-file location/i);
    expect(run).not.toHaveBeenCalled();
  });

  it('uses Cursor Agent\'s measured status verb and treats isAuthenticated=false as disconnected', async () => {
    const run = vi.fn<CommandRunner>(async () =>
      outcome({
        stdout: JSON.stringify({
          status: 'unauthenticated',
          isAuthenticated: false,
          hasAccessToken: false,
          hasRefreshToken: false,
          message: 'Not logged in',
        }),
      }),
    );
    const probe = await runCredentialProbe({
      provider: 'cursor',
      env: { HOME: '/identity-home', PATH: '/test/bin' },
      cwd: '/identity-home',
      run,
    });

    expect(CREDENTIAL_PROBE_COMMANDS.cursor).toEqual([
      'cursor-agent',
      'status',
      '--format',
      'json',
    ]);
    expect(run).toHaveBeenCalledWith(CREDENTIAL_PROBE_COMMANDS.cursor, {
      env: { HOME: '/identity-home', PATH: '/test/bin' },
      cwd: '/identity-home',
    });
    expect(probe).toMatchObject({
      provider: 'cursor',
      connected: false,
      status: 'active',
      login: null,
      authMethod: null,
    });
  });

  it('accepts only Cursor\'s observed isAuthenticated field for a signed-in answer', async () => {
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    const probe = await runCredentialProbe({
      provider: 'cursor',
      env: { HOME: '/identity-home', PATH: '/test/bin' },
      cwd: '/identity-home',
      run,
    });

    expect(probe).toEqual({
      provider: 'cursor',
      connected: true,
      status: 'active',
      login: null,
      authMethod: null,
      detail: null,
    });
  });

  it.each([
    ['not JSON', 'not-json'],
    ['a missing field', JSON.stringify({ status: 'authenticated' })],
    ['a non-boolean field', JSON.stringify({ isAuthenticated: 'true' })],
    ['a non-object payload', 'null'],
  ])('keeps Cursor stale for %s rather than inventing an answer', async (_case, stdout) => {
    const run: CommandRunner = async () => outcome({ stdout });
    const probe = await runCredentialProbe({
      provider: 'cursor',
      env: { HOME: '/identity-home', PATH: '/test/bin' },
      cwd: '/identity-home',
      run,
    });

    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('stale');
  });

  it('records anthropic as NOT connected when loggedIn is false, despite exit 0', async () => {
    // `claude auth status` exits 0 either way. Reading the exit code instead of
    // the field marks every abandoned login as connected.
    const run: CommandRunner = async () =>
      outcome({ exitCode: 0, stdout: JSON.stringify({ loggedIn: false }) });
    const probe = await runCredentialProbe({
      provider: 'anthropic',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('stale');
  });

  it('records anthropic as connected ONLY on loggedIn === true', async () => {
    const run: CommandRunner = async () =>
      outcome({
        stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', orgId: 'org_1' }),
      });
    const probe = await runCredentialProbe({
      provider: 'anthropic',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(true);
    expect(probe.status).toBe('active');
    expect(probe.authMethod).toBe('claude.ai');
    // This fixture's stdout carries no `email` field, so the parser must pass
    // NULL through rather than invent a name. (Post-R4-amendment, `claude auth
    // login` grants `user:profile` and a real probe answer carries `email` —
    // see the passthrough test below.)
    expect(probe.login).toBeNull();
  });

  it('passes the email through when the login persisted one (R4 amendment)', async () => {
    // The REAL logged-in shape, captured from `claude auth status` (2.1.220)
    // after `claude auth login` — the verb the table now runs. `user:profile`
    // is in its grant, so `email` is present and must land in `login`.
    const run: CommandRunner = async () =>
      outcome({
        stdout: JSON.stringify({
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
          email: 'member@example.test',
          orgId: 'org_1',
          orgName: 'Example Org',
          subscriptionType: 'max',
        }),
      });
    const probe = await runCredentialProbe({
      provider: 'anthropic',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(true);
    expect(probe.status).toBe('active');
    expect(probe.login).toBe('member@example.test');
    expect(probe.authMethod).toBe('claude.ai');
  });

  it('does not accept the STRING "false" as truthy', async () => {
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ loggedIn: 'false' }) });
    const probe = await runCredentialProbe({
      provider: 'anthropic',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(false);
  });

  it('marks openai STALE on an answer it cannot parse, and never claims success', async () => {
    // `codex login status`'s output has not been captured on any node. The
    // finish step must tolerate that rather than guess.
    const run: CommandRunner = async () =>
      outcome({ exitCode: 0, stdout: 'some future format nobody has measured' });
    const probe = await runCredentialProbe({
      provider: 'openai',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('stale');
    expect(probe.detail).toMatch(/cannot parse/);
  });

  it('reads openai properly if the CLI ever answers JSON', async () => {
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ loggedIn: true, email: 'a@b.test' }) });
    const probe = await runCredentialProbe({
      provider: 'openai',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(true);
    expect(probe.login).toBe('a@b.test');
  });
});

describe('AC5 — the GitHub finish step (finding D6)', () => {
  const GH_STATUS = 'github.com\n  ✓ Logged in to github.com account alice (keyring)\n  - Token scopes: repo, read:org';

  it('REFUSES to probe when GH_TOKEN is in the environment', () => {
    // `gh auth token` prefers $GH_TOKEN over hosts.yml, so a probe run with it
    // set would confirm the MACHINE account as a success.
    expect(() => assertNoGitHubTokenEnv({ HOME: '/x', GH_TOKEN: 'ghp_x' })).toThrow(/D6/);
    expect(() => assertNoGitHubTokenEnv({ HOME: '/x', GITHUB_TOKEN: 'ghp_x' })).toThrow(/D6/);
    expect(() => assertNoGitHubTokenEnv({ HOME: '/x' })).not.toThrow();
  });

  it('extracts only from the isolated hosts store and never from token env', async () => {
    const token = `ghp_${'T'.repeat(36)}`;
    const run: CommandRunner = async (argv) =>
      argv.includes('token') ? outcome({ stdout: `${token}\n` }) : outcome({ exitCode: 1 });
    await expect(captureGitHubToken({ env: { HOME: '/x' }, cwd: '/x', run }))
      .resolves.toBe(token);
    await expect(
      captureGitHubToken({ env: { HOME: '/x', GH_TOKEN: token }, cwd: '/x', run }),
    ).rejects.toThrow(/D6/);
  });

  it('refuses through runCredentialProbe as well, BEFORE any command runs', async () => {
    const calls: string[][] = [];
    const run: CommandRunner = async (argv) => {
      calls.push([...argv]);
      return outcome({ stdout: GH_STATUS });
    };
    await expect(
      runCredentialProbe({
        provider: 'github',
        env: { HOME: '/x', GH_TOKEN: 'ghp_machine' },
        cwd: '/x',
        run,
      }),
    ).rejects.toThrow(/D6/);
    // Ordering is the point: probing first and checking after would run the
    // cross-check inside a poisoned environment, where both readings agree —
    // on the wrong account.
    expect(calls).toEqual([]);
  });

  it('stores only when `gh api user` AGREES with the hosts.yml login', async () => {
    const run: CommandRunner = async (argv) =>
      argv.includes('api')
        ? outcome({ stdout: 'alice\n' })
        : outcome({ stdout: GH_STATUS });
    const probe = await runCredentialProbe({
      provider: 'github',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(true);
    expect(probe.login).toBe('alice');
  });

  it('REFUSES when `gh api user` disagrees — the D6 false positive, caught', async () => {
    const run: CommandRunner = async (argv) =>
      argv.includes('api')
        ? outcome({ stdout: 'tm8-machine-account\n' })
        : outcome({ stdout: GH_STATUS });
    const probe = await runCredentialProbe({
      provider: 'github',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(false);
    expect(probe.status).toBe('stale');
    // Both names are in the message because the difference IS the diagnosis.
    expect(probe.detail).toContain('tm8-machine-account');
    expect(probe.detail).toContain('alice');
  });

  it('does not confirm a login when gh reports none', async () => {
    const run: CommandRunner = async () =>
      outcome({ exitCode: 1, stderr: 'You are not logged into any GitHub hosts.' });
    const probe = await runCredentialProbe({
      provider: 'github',
      env: { HOME: '/x' },
      cwd: '/x',
      run,
    });
    expect(probe.connected).toBe(false);
  });
});

// ===========================================================================
// Acceptance criteria 4 and 8 — the service, against the real Db
// ===========================================================================

function serviceFor(
  pty: PtyHostService,
  options: {
    run?: CommandRunner;
    resolveBinary?: CredentialBinaryResolver;
    now?: () => number;
    storeGitCredential?: (input: {
      claims: DbClaims;
      login: string;
      provider: 'github';
      token: string;
    }) => Promise<void>;
    /** Only `warn` is ever called by this service; the rest of `Logger` is not modelled. */
    logger?: { warn: (message: string, meta?: Record<string, unknown>) => void };
  } = {},
): W2CredentialSessionsService {
  const parentEnv = {
    PATH: '/usr/bin:/bin',
    HOME: '/home/tm8',
    GH_TOKEN: 'ghp_machine_LEAKED',
  };
  return new W2CredentialSessionsService({
    db,
    launcher: new CredentialSessionLauncher({
      pty,
      env: parentEnv,
    }),
    dataDir,
    env: parentEnv,
    binaryResolver: options.resolveBinary ?? BINARY_PRESENT,
    probeRunner: options.run ?? (async () => outcome({ exitCode: 1 })),
    ...(options.now ? { now: options.now } : {}),
    ...(options.storeGitCredential ? { storeGitCredential: options.storeGitCredential } : {}),
    ...(options.logger ? { logger: options.logger as unknown as Logger } : {}),
  });
}

describe('AC4 / AC8 — start, the cap, the TTL and the one-per-pair rule', () => {
  it('starts a session whose work_session is credential-kind, share_mode none and node_id NULL', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const started = await service.start(
      { spaceId: fixture.space, provider: 'anthropic' },
      { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' },
    );

    const [row] = await database.query<{
      session_kind: string;
      share_mode: string;
      node_id: string | null;
      created_by: string;
    }>(
      `select ws.session_kind, ws.share_mode, ws.node_id::text, e.created_by::text
         from public.work_sessions ws join public.entities e on e.id = ws.entity_id
        where ws.entity_id = $1`,
      [started.workSessionId],
    );
    expect(row!.session_kind).toBe('credential');
    expect(row!.share_mode).toBe('none');
    // D5: a credential row carrying a node_id is force-exited at node boot,
    // because reconcileNodeGhosts lists candidates BY node_id.
    expect(row!.node_id).toBeNull();

    // FINDING D2, the assertion that distinguishes the two resolvers. The
    // envelope must be Alice's own MEMBERSHIP — `internal.current_member_id` —
    // and never `internal.resolve_actor`, which would resolve to the TEAM
    // MEMBER and make the login terminal belong to a persona.
    expect(row!.created_by).toBe(fixture.aliceMember);
    expect(row!.created_by).not.toBe(fixture.teamMember);

    // The command is the table entry, unmodified.
    expect(started.command).toBe(CREDENTIAL_LOGIN_COMMANDS.anthropic);
    expect(pty.spawns[0]?.command).toBe(CREDENTIAL_LOGIN_COMMANDS.anthropic);

    await service.finish(
      { workSessionId: started.workSessionId },
      { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' },
    );
  });

  it('D2 again, from the other side: an actorId on the claims is REFUSED outright', async () => {
    const service = serviceFor(fakePty().pty);
    await expect(
      service.start(
        { spaceId: fixture.space, provider: 'anthropic' },
        {
          claims: { ...humanClaims(fixture.aliceIdentity), actorId: fixture.teamMember },
          identityId: 'pr2-alice',
        },
      ),
    ).rejects.toThrow(/D2/);
  });

  it('spawns with the SCRUBBED env — no GH_TOKEN, even though the server has one', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const started = await service.start(
      { spaceId: fixture.space, provider: 'github' },
      { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' },
    );
    const env = pty.spawns.at(-1)!.env;
    // The server env handed to the launcher DOES carry GH_TOKEN (see
    // serviceFor). `gh` refuses to log in while it is set, so a leak here is
    // not merely insecure — the login silently no-ops.
    expect(env).not.toHaveProperty('GH_TOKEN');
    expect(Object.keys(env).sort()).toEqual([
      'GH_CONFIG_DIR',
      // 0d265f81 (2026-08-10): deliberately on the GitHub allowlist —
      // credential-env.ts sets GH_PROMPT_DISABLED=1 so gh 2.62.0 emits the
      // device code instead of blocking on a redundant Y/n in the PTY.
      'GH_PROMPT_DISABLED',
      'HOME',
      'LANG',
      'PATH',
      'SHELL',
      'TERM',
      // The OS user name, not a credential: macOS Claude Code files its
      // Keychain login under USER, so the login terminal must carry it.
      'USER',
      'XDG_CONFIG_HOME',
    ]);
    expect(env['HOME']).toBe(credentialHomeDir(dataDir, 'pr2-bob'));

    await service.finish(
      { workSessionId: started.workSessionId },
      { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' },
    );
  });

  it('SUPERSEDES the member’s own live terminal on a same-provider re-connect', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const first = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);

    // The abandoned-tab case, measured on utho-prod 2026-08-09: the first
    // terminal is still LIVE and UNEXPIRED, and the member clicks Connect
    // again. The old behaviour let the partial unique index refuse with a raw
    // `duplicate key value violates …one_live_per_account_provider` for the
    // whole TTL. The member asking again IS the authority to retire their own
    // login terminal: only one login flow per (account, provider) can be real.
    const second = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    expect(second.workSessionId).not.toBe(first.workSessionId);
    expect(pty.kills).toContain(first.workSessionId);
    const [old] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [first.workSessionId],
    );
    expect(old!.finished_at).not.toBeNull();

    // …a DIFFERENT provider still runs concurrently — only the same-provider
    // slot is superseded, and the index stays per (account, provider)…
    const other = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    expect(other.workSessionId).not.toBe(second.workSessionId);
    // …and opening it did NOT retire the openai terminal.
    expect(pty.live.has(second.workSessionId)).toBe(true);

    await service.finish({ workSessionId: second.workSessionId }, principal);
    await service.finish({ workSessionId: other.workSessionId }, principal);
  });

  it('lets a DIFFERENT account hold the same provider at the same time', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const alice = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const bob = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const a = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, alice);
    const b = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, bob);
    expect(a.workSessionId).not.toBe(b.workSessionId);
    await service.finish({ workSessionId: a.workSessionId }, alice);
    await service.finish({ workSessionId: b.workSessionId }, bob);
  });

  it('reclaims the member’s OWN stale row instead of refusing them (R10 element 2)', async () => {
    const pty = fakePty();
    const clock = { now: Date.now() };
    const service = serviceFor(pty.pty, { now: () => clock.now });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    const first = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    // Simulate the crash this exists for: the PTY is gone, but the row is still
    // unfinished. Before the reclaim, the partial unique index would refuse the
    // member forever.
    pty.live.delete(first.workSessionId);

    const second = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    expect(second.workSessionId).not.toBe(first.workSessionId);

    const [old] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [first.workSessionId],
    );
    expect(old!.finished_at).not.toBeNull();

    await service.finish({ workSessionId: second.workSessionId }, principal);
  });

  it('EXPIRY terminates the PTY and finishes the row (R10 element 1)', async () => {
    const pty = fakePty();
    const clock = { now: Date.now() };
    const service = serviceFor(pty.pty, { now: () => clock.now });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);

    expect(pty.live.has(started.workSessionId)).toBe(true);
    // Nothing to sweep while it is live and unexpired.
    expect(await service.sweepNow()).toBe(0);

    // Past the TTL ceiling.
    clock.now += 2_000_000;
    expect(await service.sweepNow()).toBe(1);

    expect(pty.kills).toContain(started.workSessionId);
    expect(pty.live.has(started.workSessionId)).toBe(false);
    const [row] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(row!.finished_at).not.toBeNull();
    expect(service.liveSessionIds()).toEqual([]);
  });

  it('sweeps a session whose PTY died on its own, without waiting for the TTL', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const started = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    pty.live.delete(started.workSessionId);
    expect(await service.sweepNow()).toBe(1);
    const [row] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(row!.finished_at).not.toBeNull();
  });

  it('CAP: refuses once the credential cap is reached, with its own error', async () => {
    const pty = fakePty();
    const service = new W2CredentialSessionsService({
      db,
      launcher: new CredentialSessionLauncher({ pty: pty.pty, env: { PATH: '/usr/bin' } }),
      dataDir,
      // The cap is ITS OWN env var and its own count — disjoint from the agent
      // cap, so a full node of agents can never block a login.
      env: { TM8_CREDENTIAL_SESSION_CAP: '1' },
      binaryResolver: BINARY_PRESENT,
      probeRunner: async () => outcome({ exitCode: 1 }),
    });
    const alice = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const bob = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const first = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, alice);

    const error = await captureError(() =>
      service.start({ spaceId: fixture.space, provider: 'anthropic' }, bob),
    );
    // 082's own cap raise, not the agent cap's.
    expectRefusedBySqlstate(error, '53400');
    expect(refusalCode(error)).toBe('limit_exceeded');

    await service.finish({ workSessionId: first.workSessionId }, alice);
    // Freed: the cap counts unfinished, unexpired rows.
    const third = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, bob);
    await service.finish({ workSessionId: third.workSessionId }, bob);
  });

  it('reads TM8_CREDENTIAL_SESSION_CAP, and falls back rather than to zero', () => {
    expect(resolveCredentialSessionCap({})).toBe(2);
    expect(resolveCredentialSessionCap({ TM8_CREDENTIAL_SESSION_CAP: '5' })).toBe(5);
    // A typo must not refuse every login with a cap error, which would read as
    // a bug in the feature rather than as a bad unit file.
    expect(resolveCredentialSessionCap({ TM8_CREDENTIAL_SESSION_CAP: 'nonsense' })).toBe(2);
    expect(resolveCredentialSessionCap({ TM8_CREDENTIAL_SESSION_CAP: '0' })).toBe(2);
  });
});

describe('R10 element 3 — the cap counts lifecycle columns, not work_sessions.status', () => {
  it('does NOT count a row that is unfinished but EXPIRED — the crash-orphan case', async () => {
    // The chain this closes: a crashed node's credential work_session stays
    // 'running' forever (no lifecycle writer survives the process, the reaper
    // skips it because node_id is NULL, and finish stamps finished_at only).
    // Counting by status meant two crashes blocked every login on the node,
    // permanently, with no error naming the cause.
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const alice = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, alice);

    const countLive = async (): Promise<number> =>
      (
        await database.query<{ n: number }>(
          `select internal.credential_session_count(null)::int as n`,
        )
      )[0]!.n;

    expect(await countLive()).toBeGreaterThanOrEqual(1);

    // Age the row out WITHOUT touching work_sessions.status — precisely the
    // state a crash leaves behind.
    await database.query(
      `update public.credential_sessions set expires_at = now() - interval '1 hour'
        where work_session_id = $1`,
      [started.workSessionId],
    );
    const [ws] = await database.query<{ status: string }>(
      `select status from public.work_sessions where entity_id = $1`,
      [started.workSessionId],
    );
    // The row still says 'running' — that is the whole point.
    expect(['spawning', 'running', 'idle']).toContain(ws!.status);
    expect(await countLive()).toBe(0);
  });
});

describe('the probe runs in the SAME environment the terminal ran in', () => {
  it('records the Antigravity login independently of an existing Gemini credential', async () => {
    const pty = fakePty();
    const run = vi.fn<CommandRunner>(async argv => {
      if (argv[1] === '--version') return outcome({ stdout: '1.5.30' });
      expect(argv.slice(1)).toEqual(['login', '--status']);
      return outcome({ stdout: 'Signed in as test@example.invalid' });
    });
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    await db.rpc(principal.claims, 'set_account_agent_credential', ['gemini', null, 'oauth', 'active']);
    try {
      const started = await service.start({ spaceId: fixture.space, provider: 'antigravity' }, principal);
      const configDir = credentialConfigDir(dataDir, principal.identityId, 'antigravity');
      const [gemini, cli, name] = ANTIGRAVITY_TOKEN_FILE;
      const cliConfigDir = join(configDir, gemini, cli);
      await mkdir(cliConfigDir, { recursive: true });
      await writeFile(join(cliConfigDir, name), '{"fixture":true}', { mode: 0o600 });
      expect(pty.spawns[0]).toMatchObject({ command: 'agy login --no-browser', cwd: configDir,
        env: { HOME: configDir, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' } });
      const finished = await service.finish({ workSessionId: started.workSessionId }, principal);
      expect(finished).toMatchObject({ stored: true, probe: { provider: 'antigravity', connected: true, authMethod: 'oauth' } });
      expect(run.mock.calls[1]?.[1]).toMatchObject({ cwd: configDir, env: { HOME: configDir } });
      const rows = await database.query<{ provider: string; login: string | null }>(
        `select provider, login from public.account_agent_credentials
         where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
           and provider in ('antigravity', 'gemini') order by provider`,
      );
      expect(rows).toEqual([{ provider: 'antigravity', login: 'test@example.invalid' }, { provider: 'gemini', login: null }]);
    } finally {
      await db.rpc(principal.claims, 'delete_account_agent_credential', ['gemini']);
      await db.rpc(principal.claims, 'delete_account_agent_credential', ['antigravity']);
    }
  });

  it('refuses an agy binary older than the isolated login flow before the PTY starts', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty, { run: async () => outcome({ stdout: '1.5.27' }) });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    await expect(service.start({ spaceId: fixture.space, provider: 'antigravity' }, principal)).rejects.toThrow('1.5.28');
    expect(pty.spawns).toHaveLength(0);
  });

  it('hands the probe the credential env and the credential home as cwd', async () => {
    const pty = fakePty();
    const seen: { env: Record<string, string>; cwd: string }[] = [];
    const run: CommandRunner = async (_argv, options) => {
      seen.push({ env: options.env, cwd: options.cwd });
      return outcome({ stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) });
    };
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const started = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, principal);
    const finished = await service.finish({ workSessionId: started.workSessionId }, principal);

    expect(finished.probe.connected).toBe(true);
    expect(finished.stored).toBe(true);
    // A probe run anywhere else would read the NODE's credential and cheerfully
    // confirm it — the config dir IS the credential's location.
    expect(seen[0]!.env['CLAUDE_CONFIG_DIR']).toBe(
      credentialConfigDir(dataDir, 'pr2-bob', 'anthropic'),
    );
    expect(seen[0]!.cwd).toBe(credentialHomeDir(dataDir, 'pr2-bob'));

    const [row] = await database.query<{ provider: string; auth_method: string; login: string | null }>(
      `select provider, auth_method, login from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
          and provider = 'anthropic'`,
    );
    expect(row!.auth_method).toBe('claude.ai');
    expect(row!.login).toBeNull();
  });

  it('writes NOTHING when the probe is stale — an abandoned login is not a connection', async () => {
    const pty = fakePty();
    const run: CommandRunner = async () =>
      outcome({ exitCode: 0, stdout: JSON.stringify({ loggedIn: false }) });
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    const finished = await service.finish({ workSessionId: started.workSessionId }, principal);

    expect(finished.probe.connected).toBe(false);
    expect(finished.stored).toBe(false);
    // Not a `status='stale'` row either: an unwritten row means "not
    // connected", while a stale row means "connected once, cannot confirm" —
    // and the second would put a Connected card in front of a member who never
    // completed a login.
    const rows = await database.query(
      `select 1 from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-alice')
          and provider = 'openai'`,
    );
    expect(rows).toHaveLength(0);
  });

  it('captures and persists GitHub as a STRING, never in the file-shaped index', async () => {
    const pty = fakePty();
    const token = `ghp_${'S'.repeat(36)}`;
    const run: CommandRunner = async (argv) =>
      argv.includes('api')
        ? outcome({ stdout: 'alice\n' })
        : argv.includes('token')
          ? outcome({ stdout: `${token}\n` })
        : outcome({ stdout: 'github.com\n  ✓ Logged in to github.com account alice (keyring)' });
    const stored: Array<{ login: string; provider: string; token: string }> = [];
    const service = serviceFor(pty.pty, {
      run,
      storeGitCredential: async (input) => {
        stored.push({ login: input.login, provider: input.provider, token: input.token });
      },
    });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const started = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    const finished = await service.finish({ workSessionId: started.workSessionId }, principal);

    expect(finished.probe.connected).toBe(true);
    expect(finished.stored).toBe(true);
    expect(stored).toEqual([{ login: 'alice', provider: 'github', token }]);
    // And it never lands in the FILE-shaped table, whose CHECK admits only the
    // two file-shaped providers (R6).
    const rows = await database.query(
      `select 1 from public.account_agent_credentials where provider = 'github'`,
    );
    expect(rows).toHaveLength(0);
  });
});

// ===========================================================================
// EVERY CLOSE PATH PROBES — the regression this lane exists for.
//
// WHAT WAS BROKEN, measured on utho-prod 2026-09-19. Three paths close a
// credential session — `finish()`, the 30s `sweepNow()` and the
// start-time reclaim — and only `finish()` probed and persisted. The other two
// called `finishRow` alone, which stamps `finished_at` and nothing else.
//
// That is not an edge case, it is the SUCCESS PATH. Every vendor login CLI
// writes its credential and then EXITS: `claude auth login`, `gh auth login`,
// `codex login` all do. So the commonest way a login terminal loses its PTY is
// the member COMPLETING the login — and the sweep, whose comment read "the
// member typed `exit`, or the CLI crashed", reaped exactly those. Identity
// id_79242d2c's credential file was written at 12:37:21.124 and the session was
// finished at 12:37:35 with ZERO rows in `account_agent_credentials`; the
// credential is still valid on that disk today. 20 of 71 sessions (28%) closed
// through that branch, and the retry storm it produced measured 4.3 GitHub
// attempts per success, 5.0 for Anthropic.
//
// The member saw: a login that worked, then a Connect card that still said
// Connect, then an agent spawned with no credential injected — because
// `DbAgentCredentialHome.resolve` gates on a row that was never written.
//
// Each test below fails on the pre-fix service.
// ===========================================================================

describe('every close path probes and persists, not just the member’s click', () => {
  it('the SWEEP persists the credential of a login that succeeded and exited', async () => {
    const pty = fakePty();
    // The vendor CLI's own success behaviour: it wrote the credential, printed
    // nothing more, and exited. Nothing at the process level distinguishes this
    // from an abandoned login — which is precisely why the close has to probe.
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    const started = await service.start({ spaceId: fixture.space, provider: 'cursor' }, principal);
    pty.live.delete(started.workSessionId);

    expect(await service.sweepNow()).toBe(1);

    const rows = await database.query<{ status: string; last_verified_at: Date | null }>(
      `select status, last_verified_at from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-alice')
          and provider = 'cursor'`,
    );
    // THE ASSERTION THE BUG WAS: before the fix this was `toHaveLength(0)` in
    // production — the row the whole feature depends on was never written, and
    // every later spawn therefore injected nothing.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('active');
    expect(rows[0]!.last_verified_at).not.toBeNull();

    // And the close still did everything it always did: the row is stamped and
    // the one-live-per-pair slot is free.
    const [session] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(session!.finished_at).not.toBeNull();
    expect(service.liveSessionIds()).toEqual([]);
  });

  it('the EXPIRY branch probes too — a TTL is not evidence the login failed', async () => {
    const pty = fakePty();
    const clock = { now: Date.now() };
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    const service = serviceFor(pty.pty, { run, now: () => clock.now });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };

    const started = await service.start({ spaceId: fixture.space, provider: 'cursor' }, principal);
    // A member who logged in successfully and then left the tab open reaches the
    // TTL with a live PTY and a real credential on disk. Reading "expired" as
    // "abandoned" threw that credential away.
    clock.now += 2_000_000;
    expect(await service.sweepNow()).toBe(1);

    expect(pty.kills).toContain(started.workSessionId);
    const rows = await database.query<{ status: string }>(
      `select status from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
          and provider = 'cursor'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('active');
  });

  it('a finish that LOSES the race to the sweep reports the credential, not not_found', async () => {
    const pty = fakePty();
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ loggedIn: true, email: 'bob@b.test' }) });
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };

    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    // The CLI exited on success and the 30s tick reached the entry before the
    // member's browser posted finish. That is a NORMAL ordering, not a fault.
    pty.live.delete(started.workSessionId);
    expect(await service.sweepNow()).toBe(1);

    const finished = await service.finish({ workSessionId: started.workSessionId }, principal);

    // Answering `not_found` here is what made a login that HAD succeeded read
    // to the member as a login that failed — the settings dialog's Connect
    // tile stayed red on top of a credential that was already stored.
    expect(finished.provider).toBe('openai');
    expect(finished.probe.connected).toBe(true);
    expect(finished.probe.login).toBe('bob@b.test');
    expect(finished.stored).toBe(true);
    // Narrower than a probe, and it says so: nothing was terminated by THIS
    // call, and the claim is "a row exists", not "the vendor would accept it
    // this second".
    expect(finished.terminated).toBe(false);
    // The detail says what is known and stops there. It used to read "recorded
    // by an earlier close of this login terminal" — an attribution neither
    // credential table can support, since neither records the session that
    // wrote the row and the lookup is by (account, provider) alone.
    expect(finished.probe.detail).toMatch(/this close did not measure it/);
    expect(finished.probe.detail).not.toMatch(/this login terminal/);
  });

  it('still answers not_found for a work session that was never a login terminal', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    // The guard on the guard. Reading the persisted row instead of refusing
    // must not turn every unknown id into a cheerful answer — RLS already
    // scopes the lookup to the caller's own rows, so no row really does mean
    // "never existed, or not yours".
    const error = await captureError(() =>
      service.finish(
        { workSessionId: '00000000-0000-7000-8000-00000000dead' },
        principal,
      ),
    );
    expect(refusalCode(error)).toBe('not_found');
  });

  it('a STALE stored row is reported stale, never upgraded to connected', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    // Hermes has no verified probe on this node, so the close writes nothing —
    // the session row is finished and the registry entry is gone.
    const started = await service.start({ spaceId: fixture.space, provider: 'hermes' }, principal);
    pty.live.delete(started.workSessionId);
    expect(await service.sweepNow()).toBe(1);

    // An earlier connection that has since gone stale, written the way the
    // revalidation path writes one.
    await database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      await client.query(
        `insert into public.account_agent_credentials(account_id, provider, login, status)
         values ((select id from public.accounts where identity_id = 'pr2-alice'),
                 'hermes', 'alice@stale.test', 'stale')`,
      );
    });

    // A second finish — the member's double click, or their browser retrying.
    const finished = await service.finish({ workSessionId: started.workSessionId }, principal);

    // `stale` is exactly what `DbAgentCredentialHome.resolve` refuses to
    // inject. Calling it connected here would put a Connected card in front of
    // a member whose next agent starts unauthenticated — the same lie the
    // whole build exists to stop telling, just told from the other end.
    expect(finished.probe.status).toBe('stale');
    expect(finished.probe.connected).toBe(false);
    expect(finished.stored).toBe(false);
    expect(finished.probe.login).toBe('alice@stale.test');
  });

  it('the close STILL finishes the row when the probe throws — no TTL lockout', async () => {
    const pty = fakePty();
    const run: CommandRunner = async () => {
      throw new Error('probe exploded');
    };
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    const started = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, principal);
    // The member gets the failure rather than a log line — they are waiting.
    const error = await captureError(() =>
      service.finish({ workSessionId: started.workSessionId }, principal),
    );
    expect((error as Error).message).toContain('probe exploded');

    // But the row is finished ANYWAY. Leaving `finished_at` null would hold the
    // one-live-per-pair slot for the full 900s TTL and lock the member out of
    // retrying — the exact lockout R10 added the sweep to prevent, re-created
    // by a failing probe.
    const [session] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(session!.finished_at).not.toBeNull();
    expect(service.liveSessionIds()).toEqual([]);

    // Proof rather than inference that the slot came back: Connect works again.
    const retry = await service.start({ spaceId: fixture.space, provider: 'anthropic' }, principal);
    expect(retry.workSessionId).not.toBe(started.workSessionId);
    pty.live.delete(retry.workSessionId);
    await service.sweepNow();
  });

  it('two sweep ticks cannot close the same session twice', async () => {
    const pty = fakePty();
    // Closing is asynchronous now — it probes and persists — so a 30s interval
    // can fire a second tick into a first one that is still awaiting its probe.
    // Without the guard both ticks see the same registry snapshot, because the
    // entry is only deleted after the await.
    const run: CommandRunner = async () => outcome({ stdout: 'unparseable' });
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    pty.live.delete(started.workSessionId);

    const ticks = await Promise.all([service.sweepNow(), service.sweepNow()]);
    // Exactly one tick owns the registry. Before the guard this was [1, 1]:
    // two terminates, two `finish_credential_session` calls, and two probes of
    // the same credential home racing each other's reads.
    expect(ticks).toEqual([1, 0]);
    expect(service.liveSessionIds()).toEqual([]);
  });
});

// ===========================================================================
// THE TWO BUGS THE CLOSE-PATH CHANGE INTRODUCED, both in the review of #634.
//
// Both are consequences of the same thing: closing STOPPED BEING INSTANTANEOUS
// once every path began probing. It now terminates a PTY, spawns a vendor CLI
// and writes two rows, so a second path can reach the same entry mid-flight
// and a persist can fail long after the probe has already answered.
// ===========================================================================

/** A promise a test can settle by hand, to hold a close open mid-flight. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('a close that is IN FLIGHT is waited for, not read around', () => {
  it('finish() racing the sweep reports the credential the sweep is still writing', async () => {
    const pty = fakePty();
    const clock = { now: Date.now() };
    // The probe is held open, so the sweep's close is genuinely mid-flight —
    // claimed, terminated, and NOT yet persisted — when finish() arrives.
    const gate = deferred<void>();
    const run: CommandRunner = async () => {
      await gate.promise;
      return outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    };
    const service = serviceFor(pty.pty, { run, now: () => clock.now });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    // GUARD ON THE GUARD, and it is not hypothetical: written without this,
    // this test passed against the UNFIXED service. An earlier case in this
    // file leaves alice an active `cursor` row, and the false-negative path
    // under test reads `account_agent_credentials` with no bound to this
    // terminal at all — so it found that stale-by-provenance row and reported
    // a cheerful connected:true for the wrong reason. Clearing it is what
    // makes a red available.
    await database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      await client.query(
        `delete from public.account_agent_credentials
          where account_id = (select id from public.accounts where identity_id = 'pr2-alice')
            and provider = 'cursor'`,
      );
    });

    const started = await service.start({ spaceId: fixture.space, provider: 'cursor' }, principal);
    // Expiry rather than a dead PTY, so the close really does kill a terminal
    // and `terminated` can discriminate a measured answer from a stored one.
    clock.now += 2_000_000;

    // NOT awaited. `sweepNow` runs synchronously as far as its first await,
    // which is inside the probe, so the close claim is held from here on and
    // there is no scheduling assumption in what follows.
    const sweeping = service.sweepNow();
    const finishing = service.finish({ workSessionId: started.workSessionId }, principal);
    gate.resolve();
    const [swept, finished] = await Promise.all([sweeping, finishing]);

    expect(swept).toBe(1);
    // THE BUG. The registry entry still existed, so finish() did not take the
    // already-closed path on its own account: it asked `closeSession`, was told
    // "someone else has it", and then read the database for a row the in-flight
    // close had not written yet. A login that SUCCEEDED was reported to the
    // member as connected:false — the same false negative this PR exists to
    // remove, re-created one layer up by the close claim it added.
    expect(finished.probe.connected).toBe(true);
    expect(finished.stored).toBe(true);
    expect(finished.provider).toBe('cursor');
    // The discriminator a stored row cannot fake. `reportClosedSession`
    // hardcodes `terminated: false` and stamps its own provenance detail; a
    // real close of a live terminal killed a PTY and carries the probe's own
    // answer. Asserting `connected` alone would go green on the stored row.
    expect(finished.terminated).toBe(true);
    expect(finished.probe.detail).toBeNull();

    // And only ONE close really happened: one persisted row, one kill.
    const rows = await database.query<{ status: string }>(
      `select status from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-alice')
          and provider = 'cursor'`,
    );
    expect(rows).toHaveLength(1);
    expect(pty.kills.filter((id) => id === started.workSessionId)).toHaveLength(1);
    expect(service.liveSessionIds()).toEqual([]);
  });

  it('the start-time reclaim waits for an in-flight close instead of counting it', async () => {
    const pty = fakePty();
    const release = deferred<void>();
    const probing = deferred<void>();
    const run: CommandRunner = async () => {
      probing.resolve();
      await release.promise;
      return outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    };
    const service = serviceFor(pty.pty, { run });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };

    const started = await service.start({ spaceId: fixture.space, provider: 'cursor' }, principal);
    pty.live.delete(started.workSessionId);

    // DISCRIMINATOR, and it is the reason this test can be trusted at all.
    // The refusal under test arrives as `credential_sessions_one_live_per_
    // account_provider`, and a leftover unfinished row from ANY earlier case in
    // this file would produce the identical error string through the identical
    // index. The error message alone therefore cannot tell "the reclaim
    // returned without stamping" from "the fixture bled". Pinning the
    // unfinished set to exactly this session's row, before the race starts,
    // rules the second one out — and fails naming it, rather than fraudulently
    // passing as evidence for the first.
    const unfinishedBefore = await database.query<{ work_session_id: string }>(
      `select work_session_id from public.credential_sessions
        where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
          and provider = 'cursor' and finished_at is null`,
    );
    expect(unfinishedBefore.map((row) => row.work_session_id)).toEqual([started.workSessionId]);

    const sweeping = service.sweepNow();
    // Wait for the probe to actually be running before the member clicks
    // Connect again, so the claim is held rather than assumed to be.
    await probing.promise;

    // The close is released on a timer rather than by this test's control
    // flow, because the two outcomes need different orderings and a test may
    // only impose one. Pre-fix the reclaim does not wait: it counts the null
    // close as reclaimed and reaches `start_credential_session` within the
    // reclaim query's sub-millisecond round trip, while `finished_at` is still
    // null — so the partial unique index refuses the member's Connect. Post-fix
    // it awaits the close, which the timer then releases. 250ms is three
    // orders of magnitude of margin over a local-socket query.
    const timer = setTimeout(() => release.resolve(), 250);
    const settled = await Promise.all([
      sweeping,
      service.start({ spaceId: fixture.space, provider: 'cursor' }, principal).then(
        (value) => ({ refused: null as unknown, value, openAtRefusal: [] as { work_session_id: string }[] }),
        // Read the row INSIDE the rejection handler. Reading it after the
        // `Promise.all` settles reads it after the gate has been released and
        // the close has stamped the row, which reports an empty set and proves
        // nothing whatsoever about the moment the member was refused.
        async (refused: unknown) => ({
          refused,
          value: null,
          openAtRefusal: await database.query<{ work_session_id: string }>(
            `select work_session_id from public.credential_sessions
              where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
                and provider = 'cursor' and finished_at is null`,
          ),
        }),
      ),
    ]);
    clearTimeout(timer);
    const attempt = settled[1];

    // THE BUG, with the row that proves the mechanism rather than the string
    // that merely permits it. `reclaimed += 1` fired on an `outcome` of null,
    // so the reclaim reported the slot freed and `start_credential_session`
    // ran while `finished_at` was STILL NULL on the very row it had just
    // claimed to have closed. Counting a close is not performing one — and the
    // unfinished row named here is the one this test started, which is what
    // separates the defect from a leaked fixture.
    if (attempt.refused) {
      throw new Error(
        `Connect was refused — ${(attempt.refused as Error).message}\n` +
          `finished_at IS NULL at the instant of refusal: ` +
          `${JSON.stringify(attempt.openAtRefusal.map((row) => row.work_session_id))}\n` +
          `this session's row was ${started.workSessionId} — if it is the one listed above, ` +
          `the reclaim counted a close it had not performed`,
      );
    }

    const retry = attempt.value!;
    expect(retry.workSessionId).not.toBe(started.workSessionId);
    // The slot really came back, rather than the retry having squeezed past.
    const [old] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(old!.finished_at).not.toBeNull();
    pty.live.delete(retry.workSessionId);
    await service.sweepNow();
  });
});

describe('finish() closes only the caller’s OWN login terminal', () => {
  it('refuses another member’s work session without killing it or writing a row', async () => {
    const pty = fakePty();
    const run: CommandRunner = async () =>
      outcome({ stdout: JSON.stringify({ isAuthenticated: true }) });
    const service = serviceFor(pty.pty, { run });
    const alice = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const bob = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };

    const started = await service.start({ spaceId: fixture.space, provider: 'gemini' }, alice);

    // The registry is keyed by work-session id ALONE, so Bob holding the id was
    // enough to close Alice's terminal — and `persistProbe` writes with the
    // CALLER's claims, so Alice's login would have been recorded against Bob's
    // account. `finishRow` is RLS-scoped and would have refused the final
    // stamp, but the kill and the probe happen before it.
    const error = await captureError(() =>
      service.finish({ workSessionId: started.workSessionId }, bob),
    );
    // `not_found`, not `forbidden`: the same answer an RLS-scoped lookup gives
    // for someone else's row, so this guard is not an oracle for which
    // work-session ids are live login terminals.
    expect(refusalCode(error)).toBe('not_found');

    // Nothing was done TO the terminal, and nothing was written for Bob.
    expect(pty.kills).not.toContain(started.workSessionId);
    expect(service.liveSessionIds()).toContain(started.workSessionId);
    const bobRows = await database.query(
      `select 1 from public.account_agent_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-bob')
          and provider = 'gemini'`,
    );
    expect(bobRows).toHaveLength(0);

    // And Alice can still finish her own.
    const finished = await service.finish({ workSessionId: started.workSessionId }, alice);
    expect(finished.terminated).toBe(true);
  });
});

describe('a persist failure is REPORTED, never hidden behind the probe that preceded it', () => {
  it('finish() throws when the credential could not be stored', async () => {
    const pty = fakePty();
    const token = `ghp_${'P'.repeat(36)}`;
    const run: CommandRunner = async (argv) =>
      argv.includes('api')
        ? outcome({ stdout: 'alice\n' })
        : argv.includes('token')
          ? outcome({ stdout: `${token}\n` })
          : outcome({ stdout: 'github.com\n  ✓ Logged in to github.com account alice (keyring)' });
    const service = serviceFor(pty.pty, {
      run,
      // The probe SUCCEEDS and the store then fails — an encryption key the
      // node cannot read, a dead pool. This is the ordering the bug lives in.
      storeGitCredential: async () => {
        throw new Error('credential store unavailable');
      },
    });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };

    const started = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    const error = await captureError(() =>
      service.finish({ workSessionId: started.workSessionId }, principal),
    );

    // THE BUG. `probe` was assigned BEFORE `persistProbe` ran, so by the time
    // the persist threw, `outcome.probe` was already non-null and finish()'s
    // `if (!outcome.probe)` guard could never fire. The member was handed
    // `{connected: true, stored: false}` and a 200 — a Connected answer for a
    // credential that reached no table, which is precisely the state this PR
    // was written to stop producing. The failure has to be the answer.
    expect((error as Error).message).toContain('credential store unavailable');

    // Nothing was written, by either shape.
    const git = await database.query(
      `select 1 from public.account_git_credentials
        where account_id = (select id from public.accounts where identity_id = 'pr2-alice')`,
    );
    expect(git).toHaveLength(0);

    // And the row is still finished: a persist failure must not hold the
    // one-live-per-pair slot for the full TTL. Proof, not inference — the
    // retry that the lockout would have refused.
    const [session] = await database.query<{ finished_at: Date | null }>(
      `select finished_at from public.credential_sessions where work_session_id = $1`,
      [started.workSessionId],
    );
    expect(session!.finished_at).not.toBeNull();
    expect(service.liveSessionIds()).toEqual([]);
    const retry = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    expect(retry.workSessionId).not.toBe(started.workSessionId);
    pty.live.delete(retry.workSessionId);
    await service.sweepNow();
  });

  // NOT A RED. This one PASSES against the unfixed service and never failed:
  // `outcome.failure` is set today, so the sweep already logs. The guard that
  // could not fire was `finish()`'s, which the case above pins. It is kept as a
  // regression guard — committing the probe only after the persist must not
  // quietly cost the background paths their log line — and it is labelled so
  // that no later reader mistakes it for evidence of the defect.
  it('the SWEEP logs a persist failure instead of counting a silent success', async () => {
    const pty = fakePty();
    const run: CommandRunner = async (argv) =>
      argv.includes('api')
        ? outcome({ stdout: 'bob\n' })
        : argv.includes('token')
          ? outcome({ stdout: `ghp_${'Q'.repeat(36)}\n` })
          : outcome({ stdout: 'github.com\n  ✓ Logged in to github.com account bob (keyring)' });
    const warnings: unknown[] = [];
    const service = serviceFor(pty.pty, {
      run,
      storeGitCredential: async () => {
        throw new Error('store exploded');
      },
      logger: { warn: (message: string, meta: unknown) => warnings.push({ message, meta }) },
    });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };

    const started = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    pty.live.delete(started.workSessionId);
    expect(await service.sweepNow()).toBe(1);

    // The background paths log rather than throw — but they have to SEE it.
    // With the probe committed before the persist, `outcome.failure` was set
    // yet the session read as a clean success everywhere the probe was used.
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain('store exploded');
  });
});

describe('the credential home really is where the vendor CLI would write', () => {
  it('two identities resolve to two different config directories on disk', async () => {
    const a = await ensureCredentialHome(dataDir, 'iso-a', 'anthropic');
    const b = await ensureCredentialHome(dataDir, 'iso-b', 'anthropic');
    await writeFile(join(a.configDir, '.credentials.json'), '{"a":1}', { mode: 0o600 });
    await writeFile(join(b.configDir, '.credentials.json'), '{"b":2}', { mode: 0o600 });
    const modeA = ((await stat(join(a.configDir, '.credentials.json'))).mode & 0o777).toString(8);
    expect(modeA).toBe('600');
    expect(a.configDir).not.toBe(b.configDir);
  });
});

// ===========================================================================
// 206 — a login INTO a space credential is not the member's own login
// ===========================================================================

describe('206: the member-login paths do not see a space login', () => {
  /** A live login terminal onto a new space credential, opened by `identityId`. */
  async function spaceLogin(identityId: string, provider: 'anthropic' | 'openai'): Promise<string> {
    const login = await db.rpc<{ workSessionId: string }>(humanClaims(identityId), 'start_space_credential_login', [
      fixture.space, provider, `space login ${String(Date.now())}`, null, 900, 100,
    ]);
    return login.workSessionId;
  }
  const closeSpaceLogin = (identityId: string, workSessionId: string) =>
    db.rpc(humanClaims(identityId), 'finish_space_credential_login', [workSessionId, false, null]);

  it('a same-provider Connect does not supersede the member’s live space login (control: it supersedes their own)', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const space = await spaceLogin(fixture.aliceIdentity, 'openai');
    // Live and unexpired on this node, for the SAME provider: exactly what a
    // Connect supersedes when the row is the member's own.
    pty.live.add(space);
    try {
      const first = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
      const second = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
      expect(pty.kills).toContain(first.workSessionId);
      expect(pty.kills).not.toContain(space);
      expect(pty.live.has(space)).toBe(true);
      await service.finish({ workSessionId: second.workSessionId }, principal);
    } finally {
      await closeSpaceLogin(fixture.aliceIdentity, space);
    }
  });

  it('Disconnect does not kill or stamp the member’s space login (control: it ends their own login)', async () => {
    const killed: string[] = [];
    const catalog = new W2CredentialCatalogService({
      db,
      terminals: {
        terminate: (id: string) => { killed.push(id); return 'terminated'; },
        hasLiveTerminal: () => true,
      },
      agentSessions: {
        containCredentialSession: async (id: string) => { killed.push(id); return { outcome: 'killed', recorded: true }; },
      },
      dataDir,
      removeCredentialFiles: async () => undefined,
    });
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const space = await spaceLogin(fixture.bobIdentity, 'anthropic');
    try {
      const own = await db.rpc<{ workSessionId: string }>(principal.claims, 'start_credential_session', [
        fixture.space, 'anthropic', 900, 100,
      ]);
      const result = await catalog.delete('anthropic', principal);
      expect(result.terminatedCredentialSessionIds).toContain(own.workSessionId);
      expect(result.terminatedCredentialSessionIds).not.toContain(space);
      expect(killed).not.toContain(space);
      expect(result.failures).toEqual([]);
    } finally {
      await closeSpaceLogin(fixture.bobIdentity, space);
    }
  });
});

// ===========================================================================
// The login terminal's WORK SESSION ends — it used to read `spawning` forever
// ===========================================================================

describe('a credential work session records its ending (374)', () => {
  const nodeAdminClaims = (): DbClaims => ({ ...humanClaims(fixture.aliceIdentity), nodeAdmin: true });

  async function workSession(id: string): Promise<{
    status: string;
    ended_kind: string | null;
    error: string | null;
    exited_at: Date | null;
  }> {
    const [row] = await database.query<{
      status: string;
      ended_kind: string | null;
      error: string | null;
      exited_at: Date | null;
    }>(
      `select status, ended_kind, error, exited_at from public.work_sessions where entity_id = $1`,
      [id],
    );
    return row!;
  }

  /** Age a login the way six weeks on a real node do, without touching its status. */
  async function age(id: string, lease: { expiresAgo: string; finished: boolean }): Promise<void> {
    await database.transaction(async (client) => {
      await client.query(`select set_config('tm8.work_session_transition', 'on', true)`);
      await client.query(
        `update public.work_sessions set status_changed_at = now() - interval '2 hours' where entity_id = $1`,
        [id],
      );
      await client.query(
        `update public.credential_sessions
            set expires_at = now() - $2::interval,
                finished_at = case when $3 then now() - interval '2 hours' else finished_at end
          where work_session_id = $1`,
        [id, lease.expiresAgo, lease.finished],
      );
    });
  }

  it('a launch that fails after the mint (no vendor CLI) ends the row failed, not spawning', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty, { resolveBinary: () => null });
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    await expect(
      service.start({ spaceId: fixture.space, provider: 'hermes' }, principal),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    const [minted] = await database.query<{ work_session_id: string; finished_at: Date | null }>(
      `select cs.work_session_id, cs.finished_at
         from public.credential_sessions cs
         join public.accounts a on a.id = cs.account_id
        where a.identity_id = $1 and cs.provider = 'hermes'
        order by cs.expires_at desc limit 1`,
      [fixture.aliceIdentity],
    );
    expect(minted!.finished_at).not.toBeNull();
    const row = await workSession(minted!.work_session_id);
    expect(row.status).toBe('failed');
    expect(row.exited_at).not.toBeNull();
    expect(row.error).toMatch(/hermes/);
  });

  it('a member’s finish ends the work session exited, stopped by the close', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.bobIdentity), identityId: 'pr2-bob' };
    const started = await service.start({ spaceId: fixture.space, provider: 'openai' }, principal);
    expect((await workSession(started.workSessionId)).status).toBe('spawning');
    await service.finish({ workSessionId: started.workSessionId }, principal).catch(() => undefined);
    expect(await workSession(started.workSessionId)).toMatchObject({
      status: 'exited',
      ended_kind: 'stopped_by_operator',
    });
  });

  it('the sweep’s gone path ends a terminal that exited on its own as exited_clean', async () => {
    const pty = fakePty();
    const service = serviceFor(pty.pty);
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    const started = await service.start({ spaceId: fixture.space, provider: 'github' }, principal);
    pty.live.delete(started.workSessionId);
    expect(await service.sweepNow()).toBe(1);
    expect(await workSession(started.workSessionId)).toMatchObject({
      status: 'exited',
      ended_kind: 'exited_clean',
    });
  });

  it('the ending sweep reaps a stale spawning row and keeps a login still inside its lease', async () => {
    const principal = { claims: humanClaims(fixture.aliceIdentity), identityId: 'pr2-alice' };
    // Minted straight through the RPC: exactly the rows a pre-fix node left —
    // `spawning`, no node_id, no lifecycle writer.
    const mint = async (provider: string) =>
      (await db.rpc<{ workSessionId: string }>(principal.claims, 'start_credential_session', [
        fixture.space, provider, 900, 100,
      ])).workSessionId;

    // STALE: the login finished six weeks ago and its lease is long over.
    const stale = await mint('kimi');
    await age(stale, { expiresAgo: '2 hours', finished: true });
    // FRESH: minted just now, inside its lease.
    const fresh = await mint('groq');
    // CLAIMED ELSEWHERE: aged row, no PTY on this node, but its lease is still
    // live — another node may be holding the terminal. Finished by a reclaim
    // on another node, too: finished_at alone must not reap it.
    const elsewhere = await mint('cursor');
    await age(elsewhere, { expiresAgo: '-20 minutes', finished: true });

    try {
      const swept = await db.rpc<{ reaped: string[] }>(
        nodeAdminClaims(), 'credential_session_ending_sweep', ['10 minutes', 1000],
      );
      expect(swept.reaped).toContain(stale);
      expect(swept.reaped).not.toContain(fresh);
      expect(swept.reaped).not.toContain(elsewhere);
      expect(await workSession(stale)).toMatchObject({ status: 'failed', ended_kind: 'lost' });
      expect((await workSession(stale)).exited_at).not.toBeNull();
      expect((await workSession(fresh)).status).toBe('spawning');
      expect((await workSession(elsewhere)).status).toBe('spawning');

      // Idempotent: a second tick (or a second node) finds nothing new.
      const again = await db.rpc<{ reaped: string[] }>(
        nodeAdminClaims(), 'credential_session_ending_sweep', ['10 minutes', 1000],
      );
      expect(again.reaped).not.toContain(stale);
    } finally {
      await database.query(
        `update public.credential_sessions set finished_at = coalesce(finished_at, now())
          where work_session_id = any($1::uuid[])`,
        [[stale, fresh, elsewhere]],
      );
    }
  });

  it('the ending sweep is node admin only', async () => {
    await expect(
      db.rpc(humanClaims(fixture.aliceIdentity), 'credential_session_ending_sweep', ['10 minutes', 10]),
    ).rejects.toMatchObject({ code: 'forbidden', details: { sqlstate: '42501' } });
  });
});
