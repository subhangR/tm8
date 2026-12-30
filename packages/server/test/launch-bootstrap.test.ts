import { describe, expect, it, vi } from 'vitest';
import { FORMER_HOUSE_TEAMMATE_NAMES, HOUSE_TEAMMATE_NAMES } from '@tm8/contract';
import { ensureLaunchResources } from '../src/bootstrap/launch-resources.js';
import type { Db, DbClaims, Querier } from '../src/db/types.js';

const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const SMOKE_ID = '33333333-3333-4333-8333-333333333333';
const HOUSE_COUNT = Object.keys(HOUSE_TEAMMATE_NAMES).length;

interface FakeTeammate {
  id: string;
  version: number;
  name: string;
  role: string;
  identity: string | null;
  model: string | null;
  agent_tool: string | null;
  deleted: boolean;
}

class SeedDb implements Db {
  project: { id: string; trust: 'trusted' | 'untrusted' } | null = null;
  teammates: FakeTeammate[] = [{
    id: SMOKE_ID, version: 1, name: 'Smoke Agent', role: '', identity: null,
    model: null, agent_tool: null, deleted: false,
  }];
  /** Teammate ids with a spawning/running/idle session. */
  live = new Set<string>();
  /** W11 (234): folder id -> the ONE space it is granted to. */
  grants = new Map<string, string>();
  /** Whether the caller passes require_gate_admin(). */
  gateAdmin = true;
  calls: Array<{ fn: string; args: readonly unknown[] }> = [];

  async query<R>(claims: DbClaims, sql: string, params: readonly unknown[] = []): Promise<R[]> {
    if (sql.includes('from public.spaces')) return [{ id: SPACE_ID }] as R[];
    // 234's projects_select: only a (unpinned) node admin sees a folder row.
    // Everyone else reads zero rows, not an error — exactly what hid the
    // registered folder from a non-admin owner and sent boot into
    // create_project (R845-F7).
    if (sql.includes('from public.projects')) {
      return (claims.nodeAdmin === true && this.project ? [this.project] : []) as R[];
    }
    // 234's member view: the folders granted to the spaces in $1 that the
    // caller is a member of (the fake's owner is a member of SPACE_ID only).
    if (sql.includes('public.space_folders_for_caller(')) {
      const [spaceIds, workingDir] = params as [string[], string];
      const held = this.project && spaceIds.includes(SPACE_ID)
        && this.grants.get(this.project.id) === SPACE_ID && workingDir === process.cwd();
      return (held ? [this.project] : []) as R[];
    }
    // The gate's list sees every grant, whether or not the owner is a member
    // of the granted space (R845-F3); member-scoped `space_projects` must not
    // be read for this.
    if (sql.includes('public.space_projects')) throw new Error(`member-scoped grant read: ${sql}`);
    if (sql.includes('public.gate_folders_list()')) {
      if (!this.gateAdmin) throw Object.assign(new Error('gate admin required'), { code: '42501' });
      const spaceId = this.grants.get(String(params[0]));
      return (this.project ? [{ grants: spaceId ? [{ spaceId }] : [] }] : []) as R[];
    }
    // The retire sweep, answered from the fake's own state and the query's own
    // params, so a wrong role or name list reds here rather than passing.
    if (sql.includes('public.work_sessions')) {
      const [, role, names] = params as [string, string, string[]];
      return this.teammates
        .filter((row) => !row.deleted && row.role === role && names.includes(row.name) && !this.live.has(row.id))
        .map((row) => ({ id: row.id })) as R[];
    }
    // The Dreamer's loop lookup (D8). Empty = "not seeded yet", so the seeder
    // proceeds; the create call is what these tests count.
    if (sql.includes('join public.loops')) return [] as R[];
    if (sql.includes('join public.team_members')) return this.teammates as R[];
    throw new Error(`unexpected query: ${sql}`);
  }

  async rpc<T>(_claims: DbClaims, fn: string, args: readonly unknown[] = []): Promise<T> {
    this.calls.push({ fn, args });
    if (fn === 'public.create_project') {
      this.project = { id: PROJECT_ID, trust: 'trusted' };
      return { project: { id: PROJECT_ID } } as T;
    }
    if (fn === 'public.grant_folder') {
      // 234's guard: a folder granted to another space is refused.
      const holder = this.grants.get(String(args[1]));
      if (holder && holder !== args[0]) {
        throw Object.assign(new Error('this folder belongs to another space'), { code: '23505' });
      }
      this.grants.set(String(args[1]), String(args[0]));
      return { spaceId: args[0], projectId: args[1] } as T;
    }
    if (fn === 'public.create_team_member') {
      this.teammates.push({
        id: `seed-${String(this.teammates.length)}`,
        version: 1,
        name: String(args[1]),
        role: String(args[3]),
        identity: String(args[4]),
        model: String(args[5]),
        agent_tool: String(args[6]),
        deleted: false,
      });
    }
    if (fn === 'public.update_team_member') {
      const row = this.teammates.find((candidate) => candidate.id === args[0]);
      if (row) {
        row.version += 1;
        row.model = String(args[6]);
        row.agent_tool = String(args[7]);
      }
    }
    if (fn === 'public.delete_entity') {
      const row = this.teammates.find((candidate) => candidate.id === args[0]);
      if (row) row.deleted = true;
    }
    return {} as T;
  }

  // Routed to the same fakes, not stubbed empty: the teammate roster is seeded
  // inside a transaction, and a tx that answered nothing would report a full
  // roster on every pass and hide the idempotence this test exists to prove.
  async tx<T>(claims: DbClaims, run: (q: Querier) => Promise<T>): Promise<T> {
    return run({
      query: <R>(sql: string, params?: readonly unknown[]) => this.query<R>(claims, sql, params),
      rpc: <T2>(fn: string, args?: readonly unknown[]) => this.rpc<T2>(claims, fn, args),
    });
  }

  async end(): Promise<void> {}

  row(name: string): FakeTeammate {
    const found = this.teammates.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`no teammate ${name}`);
    return found;
  }

  legacy(id: string, name: string, role = 'Launch persona'): void {
    this.teammates.push({
      id, version: 1, name, role, identity: 'x via claude-code',
      model: 'claude-opus-5', agent_tool: 'claude-code', deleted: false,
    });
  }
}

const bootArgs = (db: SeedDb) => ({
  db,
  owner: {
    identityId: 'identity-1', accountId: 'account-1', username: 'owner',
    isNodeAdmin: true, isOwner: true,
  },
  projectDir: process.cwd(),
});

const createdNames = (db: SeedDb): string[] =>
  db.calls.filter(({ fn }) => fn === 'public.create_team_member').map(({ args }) => String(args[1]));

describe('launch resource bootstrap', () => {
  it('repairs Smoke Agent, seeds the role roster, links the current project, and is idempotent', async () => {
    const db = new SeedDb();

    const first = await ensureLaunchResources(bootArgs(db));
    const second = await ensureLaunchResources(bootArgs(db));

    expect(first).toEqual({
      spaces: 1,
      projectId: PROJECT_ID,
      teammatesCreated: HOUSE_COUNT,
      teammatesUpdated: 1,
      teammatesRetired: 0,
    });
    expect(second).toEqual({
      spaces: 1,
      projectId: PROJECT_ID,
      teammatesCreated: 0,
      teammatesUpdated: 0,
      teammatesRetired: 0,
    });
    expect(db.row('Smoke Agent')).toMatchObject({ model: 'claude-sonnet-5', agent_tool: 'claude-code' });
    expect(createdNames(db)).toEqual(Object.values(HOUSE_TEAMMATE_NAMES));
    expect(db.row('Worker')).toMatchObject({ model: 'claude-opus-5-5[1m]', agent_tool: 'claude-code' });
    // W11 (234): the folder is granted to exactly one space, once — a second
    // boot finds the grant and leaves it where it is.
    expect(db.calls.filter(({ fn, args: callArgs }) =>
      fn === 'public.grant_folder' && callArgs[0] === SPACE_ID && callArgs[1] === PROJECT_ID,
    )).toHaveLength(1);
    expect(db.calls.some(({ fn }) => fn === 'public.link_project_w2')).toBe(false);
  });

  it('seeds once: a deleted default stays deleted and a renamed one is not minted again', async () => {
    const db = new SeedDb();
    await ensureLaunchResources(bootArgs(db));
    db.row('Worker').deleted = true;
    db.row('Reviewer').name = 'Code Reviewer';

    const again = await ensureLaunchResources(bootArgs(db));

    expect(again.teammatesCreated).toBe(0);
    expect(createdNames(db).filter((name) => name === 'Worker' || name === 'Reviewer')).toHaveLength(2);
  });

  it('adds the new roles to a space seeded with the old nine, and leaves its own teammates alone', async () => {
    const db = new SeedDb();
    await ensureLaunchResources(bootArgs(db));
    // Back to the old roster: no Planner, Researcher or Tester, and the two merged roles still there.
    const added = ['Planner', 'Researcher', 'Tester'];
    db.teammates = db.teammates.filter((row) => !added.includes(row.name));
    for (const name of Object.values(FORMER_HOUSE_TEAMMATE_NAMES)) {
      db.legacy(name, name, name);
    }
    // Crafter and Helper as the old seed wrote them, then renamed by their owner.
    for (const [name, renamed] of [['Crafter', 'My maker'], ['TM8 Helper', 'Ask me']] as const) {
      const row = db.row(name);
      const old = row.identity!.split('\n\n')[0]!;
      expect(old).not.toBe(row.identity);
      Object.assign(row, { name: renamed, identity: old });
    }
    db.calls = [];

    const next = await ensureLaunchResources(bootArgs(db));

    expect(createdNames(db)).toEqual(added);
    expect(next).toMatchObject({ teammatesCreated: 3, teammatesUpdated: 0, teammatesRetired: 0 });
    for (const name of Object.values(FORMER_HOUSE_TEAMMATE_NAMES)) expect(db.row(name).deleted).toBe(false);
  });

  it('never rewrites a model the owner chose on a seeded teammate', async () => {
    const db = new SeedDb();
    await ensureLaunchResources(bootArgs(db));
    Object.assign(db.row('Coordinator'), { model: 'gpt-6-astra', agent_tool: 'codex' });

    const again = await ensureLaunchResources(bootArgs(db));

    expect(again.teammatesUpdated).toBe(0);
    expect(db.row('Coordinator')).toMatchObject({ model: 'gpt-6-astra', agent_tool: 'codex' });
    expect(db.calls.filter(({ fn }) => fn === 'public.update_team_member')).toHaveLength(1); // Smoke Agent only
  });

  it('retires the per-model teammates, deferring any with a live session', async () => {
    const db = new SeedDb();
    db.legacy('opus', 'Opus 5 Teammate');
    db.legacy('kimi', 'Kimi K2 Turbo Teammate');
    db.legacy('busy', 'Sonnet 5 Teammate');
    db.legacy('owned', 'Haiku 4.5 Teammate', 'My haiku persona'); // owner changed its role
    db.legacy('mine', 'PR Reviewer', 'Launch persona'); // not a seeded name
    db.live.add('busy');

    const first = await ensureLaunchResources(bootArgs(db));

    expect(first.teammatesRetired).toBe(2);
    const deleted = () => db.calls.filter(({ fn }) => fn === 'public.delete_entity').map(({ args }) => args[0]);
    expect(deleted()).toEqual(['opus', 'kimi']);
    expect(db.row('Sonnet 5 Teammate').deleted).toBe(false);
    expect(db.row('Haiku 4.5 Teammate').deleted).toBe(false);
    expect(db.row('PR Reviewer').deleted).toBe(false);

    // The busy one goes on the first boot after its session ends.
    db.live.delete('busy');
    const later = await ensureLaunchResources(bootArgs(db));
    expect(later.teammatesRetired).toBe(1);
    expect(deleted()).toEqual(['opus', 'kimi', 'busy']);
  });

  it('a folder already granted to a space the owner is NOT a member of is left there, and boot succeeds (R845-F3)', async () => {
    const db = new SeedDb();
    db.project = { id: PROJECT_ID, trust: 'trusted' };
    const OTHER_SPACE = '44444444-4444-4444-8444-444444444444';
    db.grants.set(PROJECT_ID, OTHER_SPACE); // not in the owner's spaces (the fake lists only SPACE_ID)

    const result = await ensureLaunchResources(bootArgs(db));

    expect(result.projectId).toBe(PROJECT_ID);
    expect(db.calls.some(({ fn }) => fn === 'public.grant_folder')).toBe(false);
    expect(db.grants.get(PROJECT_ID)).toBe(OTHER_SPACE);
  });

  it('positive — an ungranted folder is granted to the owner\'s space, exactly once over two boots', async () => {
    const db = new SeedDb();
    db.project = { id: PROJECT_ID, trust: 'trusted' };
    await ensureLaunchResources(bootArgs(db));
    await ensureLaunchResources(bootArgs(db));
    expect(db.calls.filter(({ fn }) => fn === 'public.grant_folder')).toHaveLength(1);
    expect(db.grants.get(PROJECT_ID)).toBe(SPACE_ID);
  });

  const notAdmin = (db: SeedDb) => {
    db.gateAdmin = false;
    const args = bootArgs(db);
    return { ...args, owner: { ...args.owner, isNodeAdmin: false } };
  };
  const rpcNames = (db: SeedDb) => db.calls.map(({ fn }) => fn);

  it('an owner who is not a gate admin finds a folder granted to their space, makes no grant, and boots (R845-F7)', async () => {
    const db = new SeedDb();
    db.project = { id: PROJECT_ID, trust: 'trusted' };
    db.grants.set(PROJECT_ID, SPACE_ID);
    const result = await ensureLaunchResources(notAdmin(db));
    expect(result.projectId).toBe(PROJECT_ID);
    expect(rpcNames(db)).not.toContain('public.grant_folder');
    expect(rpcNames(db)).not.toContain('public.create_project');
  });

  it('an owner who is not a gate admin never registers the folder: registered but not theirs, or not registered at all, boot goes on without one (R845-F7)', async () => {
    const registeredElsewhere = new SeedDb();
    registeredElsewhere.project = { id: PROJECT_ID, trust: 'trusted' };
    registeredElsewhere.grants.set(PROJECT_ID, '44444444-4444-4444-8444-444444444444');
    const unregistered = new SeedDb();
    for (const db of [registeredElsewhere, unregistered]) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = await ensureLaunchResources(notAdmin(db));
      // Not silent: the owner is told a node admin must grant the folder.
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('is not granted to any space'));
      warn.mockRestore();
      expect(result.projectId).toBeNull();
      expect(result.teammatesCreated).toBe(HOUSE_COUNT);
      expect(rpcNames(db)).not.toContain('public.create_project');
      expect(rpcNames(db)).not.toContain('public.grant_folder');
    }
  });

  it('an owner who is not a gate admin still refuses an untrusted folder granted to their space', async () => {
    const db = new SeedDb();
    db.project = { id: PROJECT_ID, trust: 'untrusted' };
    db.grants.set(PROJECT_ID, SPACE_ID);
    await expect(ensureLaunchResources(notAdmin(db))).rejects.toThrow('will not override untrusted project');
    expect(db.calls).toEqual([]);
  });

  it('does not silently grant trust to an existing untrusted project', async () => {
    const db = new SeedDb();
    db.project = { id: PROJECT_ID, trust: 'untrusted' };

    await expect(ensureLaunchResources(bootArgs(db))).rejects.toThrow('will not override untrusted project');

    expect(db.calls).toEqual([]);
  });
});
