/**
 * Customers with a host of their own (TM8_TENANT_USERS): where a start goes, what is refused, and that one silent
 * customer's host stops only its own Spaces. The hosts, PtyHostService, SpawnService and the door are the real ones; the
 * database is a few lines. That a customer's host runs as another user, and what the kernel then refuses, is shown under
 * a real systemd: deploy/host/tenants.test.sh.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Folders, PtyHostService, SpawnService, TenantUsers, type GraphPort } from '@tm8/execution';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/db/types.js';
import { SessionHosts } from '../../src/hosts/index.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const HOST = fileURLToPath(new URL('../../../host/dist/main.js', import.meta.url));
const NODE = 'prod', MIA = { identityId: 'mia' };
const ACME = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const soon = <T>(look: () => T) => vi.waitFor(look, { timeout: 20_000, interval: 10 });

describe.runIf(process.platform === 'linux')('a customer with a host of its own', () => {
  const closing: Array<() => unknown> = [];
  afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

  function world({ tenantHost = true, home: elsewhere }: { tenantHost?: boolean; home?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-tenant-hosts-')), root = join(dir, 'acme'), home = join(root, 'home');
    closing.push(() => { rmSync(dir, { recursive: true, force: true }); });
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const me = userInfo();
    // The real list asks for tm8-t-* users and their uids. Here the customer is whoever runs the test.
    const tenants = new TenantUsers([{ user: me.username, uid: me.uid, root, home, spaces: [ACME], socket: join(dir, 'acme.sock') }]);
    const host = (socket: string, env: NodeJS.ProcessEnv = {}) => {
      const program = spawn(process.execPath, [HOST, '--listen', socket], { env: { PATH: process.env['PATH'], ...env }, stdio: 'ignore' });
      closing.push(() => { program.kill('SIGKILL'); });
    };
    host(join(dir, 'prod-1.sock'));
    if (tenantHost) host(join(dir, 'acme.sock'), { HOME: elsewhere ?? home });
    const ask = (name: string) => execFileSync(process.execPath, [HOST, '--ask', join(dir, name)], { encoding: 'utf8', env: {} });
    const rows = new Map<string, { status: string; spaceId: string }>();
    const db = {
      rpc: (_claims: unknown, fn: string) => {
        if (fn !== 'live_session_claims') throw new Error(`nobody asks for ${fn} here`);
        return Promise.resolve([...rows].filter(([, { status }]) => status === 'running')
          .map(([sessionId, { spaceId }]) => ({ sessionId, kind: 'shell', status: 'running', spaceId, identityId: 'mia', viaLinkId: null })));
      },
    } as unknown as Pick<Db, 'rpc'>;
    const graph = {
      listNodeLiveSessions: () => Promise.resolve([...rows].filter(([, { status }]) => status === 'running').map(([sessionId, { status }]) => ({ sessionId, status }))),
      listKeptLaunches: () => Promise.resolve([]),
      recordNodeSessionEnding: (_auth: unknown, { sessionId }: { sessionId: string }) => { rows.get(sessionId)!.status = 'failed'; return Promise.resolve({ recorded: true, usageFacts: null }); },
      transition: () => Promise.resolve(),
      loadShellContext: () => Promise.resolve({ project: null }),
      createShellSession: () => { const sessionId = randomUUID(); rows.set(sessionId, { status: 'running', spaceId: ACME }); return Promise.resolve({ sessionId, commandResult: {}, replayed: false }); },
    } as unknown as GraphPort;
    /** A tm8 that starts on these hosts. Called again, it is the next tm8 after a restart. */
    const tm8 = () => {
      const said: string[] = [];
      const hosts = new SessionHosts({ sockets: join(dir, 'prod-*.sock'), nodeId: NODE, db, boot: randomUUID(), tenants, log: (line) => { said.push(line); } });
      let sessions!: SpawnService;
      const pty = new PtyHostService({ agentIsolation: null, open: hosts.open, onSessionStatus: (id, status, exit) => sessions.handlePtyExit(id, status, exit) });
      sessions = new SpawnService({ graph, pty, hosts, tenants, nodeId: NODE, dataDir: dir, baseUrl: 'http://localhost', env: {} });
      closing.push(() => hosts.close());
      const start = (id: string, space: string | undefined, command = 'sleep 30') => {
        rows.set(id, { status: 'running', spaceId: space ?? OTHER });
        sessions.adoptSession(MIA, id);
        pty.spawn({ sessionId: id, command, cwd: dir, env: { PATH: process.env['PATH']!, SHELL: '/bin/sh' }, tag: { kind: 'shell' }, ...(space === undefined ? {} : { space }) });
      };
      const arrive = () => hosts.arrive({ pty, sessions, judge: async () => { await sessions.reconcileNodeGhosts(MIA); } }, 15_000);
      return { hosts, pty, sessions, said, start, arrive };
    };
    return { dir, root, home, tenants, rows, ask, tm8, ...tm8() };
  }

  it('starts a program of a customer Space in its own host, and that of any other Space in the host of tm8', async () => {
    const { hosts, ask, start, arrive } = world();
    await arrive();
    expect([hosts.away(), hosts.awayFor(ACME), hosts.awayFor(OTHER)]).toEqual([null, null, null]);
    start('in-acme', ACME);
    start('elsewhere', OTHER);
    await soon(() => expect([ask('acme.sock'), ask('prod-1.sock')]).toEqual([expect.stringContaining('others=1'), expect.stringContaining('others=1')]));
  });

  it('refuses a start that names no Space, and never falls back to the host of tm8', async () => {
    const { ask, start, arrive } = world();
    await arrive();
    expect(() => { start('nameless', undefined); }).toThrow(/does not know the Space/);
    expect(ask('prod-1.sock')).toContain('others=0');
  });

  it('a silent customer host stops only its own Spaces: the others start, and nothing of the customer runs elsewhere', async () => {
    const { hosts, ask, start, arrive, said } = world({ tenantHost: false });
    const began = Date.now();
    await arrive();
    // It is not waited for long, and nobody but its own Spaces waits at all.
    expect(Date.now() - began).toBeLessThan(14_000);
    expect(hosts.away()).toBeNull();
    expect(hosts.awayFor(ACME)).toMatch(/cannot reach the host of/);
    start('elsewhere', OTHER);
    expect(() => { start('in-acme', ACME); }).toThrow(/cannot reach the host of/);
    await soon(() => expect(ask('prod-1.sock')).toContain('others=1'));
    expect(said.some((line) => line.includes('went on while tm8 was away'))).toBe(true);
  });

  it('uses for nothing a host that runs as somebody else than its customer', async () => {
    const { hosts, start, arrive, said, tenants } = world({ home: '/somewhere/else' });
    await arrive();
    await soon(() => expect(hosts.awayFor(ACME)).toMatch(/not as .*tm8 uses it for nothing/));
    expect(hosts.handsOf(tenants.all[0]!)).toBeNull();
    expect(() => { start('in-acme', ACME); }).toThrow(/tm8 uses it for nothing/);
    expect(said.some((line) => line.includes('uses it for nothing'))).toBe(true);
  });

  it('opens a customer file only through its host, and the rest of the disk as before', async () => {
    const { dir, root, tenants, hosts, arrive } = world();
    await arrive();
    writeFileSync(join(root, 'journal'), 'inside');
    writeFileSync(join(dir, 'outside'), 'outside');
    let asked = 0;
    const folders = new Folders(tenants, (tenant) => { asked += 1; return hosts.handsOf(tenant); });
    expect((await folders.readFile(join(root, 'journal'))).toString()).toBe('inside');
    await folders.mkdir(join(root, 'scratch', 's1'), { recursive: true, mode: 0o700 });
    expect(await folders.readdir(join(root, 'scratch'))).toEqual(['s1']);
    expect(asked).toBe(3);
    expect((await folders.readFile(join(dir, 'outside'))).toString()).toBe('outside');
    expect(asked).toBe(3);
    await expect(folders.readFile(join(root, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' });
    // A path among the customer's folders that is not written plainly is refused, and never done as tm8.
    expect(() => folders.whose(`${root}/../outside`)).toThrow(/does not open it/);
    expect(() => folders.whose(`${root}//journal`)).toThrow(/does not open it/);
    await expect(folders.readFile(`${root}/./journal`)).rejects.toMatchObject({ code: 'EACCES' });
  });

  it('opens a terminal of a customer Space in its host, in its folder, with what its host said and nothing of tm8', async () => {
    const { home, sessions, ask, arrive } = world();
    await arrive();
    const shell = await sessions.startShell(MIA, { spaceId: ACME, projectId: null, title: null, clientMutationId: null });
    expect(shell.cwd).toBe(join(home, 'scratch', shell.sessionId));
    await soon(() => expect(ask('acme.sock')).toContain('others=1'));
    expect(ask('prod-1.sock')).toContain('others=0');
    expect(shell.envVarNames).toEqual(['HOME', 'LANG', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'TM8_BASE_URL', 'TM8_TERMINAL', 'USER']);
  });

  it('ends what a customer host holds for a Space that is not its own, and writes nothing for it', async () => {
    const first = world();
    await first.arrive();
    first.start('in-acme', ACME);
    await soon(() => expect(first.ask('acme.sock')).toContain('others=1'));
    await first.hosts.close();
    // As if the host said that this program was of another Space.
    first.rows.get('in-acme')!.spaceId = OTHER;
    const second = first.tm8();
    await second.arrive();
    await soon(() => expect(first.ask('acme.sock')).toContain('others=0'));
    expect(second.said.some((line) => line.includes('whose Space is not one of its own'))).toBe(true);
    expect(second.pty.hasSession('in-acme')).toBe(false);
  });

  it('ends what still runs as tm8 for a Space that runs as its own user now, instead of taking it over', async () => {
    const first = world();
    await first.arrive();
    first.start('was-shared', OTHER);
    await soon(() => expect(first.ask('prod-1.sock')).toContain('others=1'));
    await first.hosts.close();
    first.rows.get('was-shared')!.spaceId = ACME;
    const second = first.tm8();
    await second.arrive();
    await soon(() => expect(first.ask('prod-1.sock')).toContain('others=0'));
    expect(second.pty.hasSession('was-shared')).toBe(false);
  });

  it('refuses agents of a customer Space before anything is read or written', async () => {
    const { sessions, arrive } = world();
    await arrive();
    await expect(sessions.admit(MIA, { spaceId: ACME, teamMemberId: 'x', assignment: 'y' } as never))
      .rejects.toMatchObject({ code: 'not_implemented', detail: { reason: 'tenant_not_ready' } });
  });
});
