/**
 * WIRE PROOF: a real server, booted twice on one database, keeps its own record.
 *
 * Asserted against `bootstrap()` itself. A recorder that is written, tested and never plugged in would leave the
 * dashboard saying "Not recorded" for ever, and every unit test green.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { TOKEN_RENEWAL_JOB_NAME } from '../../src/come-back/held.js';
import { loadConfig } from '../../src/http/config.js';
import { bootstrap, type BootstrappedServer } from '../../src/main.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from '../db/w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let database: W1ScratchDatabase;
let dataDir: string;
const running = new Set<BootstrappedServer>();

/** The node id is `<host>:<port>` as configured, so both boots are the same server. */
async function boot(): Promise<BootstrappedServer> {
  const config = loadConfig({
    ...process.env, TM8_BIND: '127.0.0.1', TM8_PORT: '4610', TM8_DATABASE_URL: database.url, TM8_DATA_DIR: dataDir, TM8_AGENT_CMD: 'echo-agent',
  });
  const server = await bootstrap({ config: { ...config, port: 0 }, startBackgroundJobs: true });
  running.add(server);
  return server;
}

async function shutDown(server: BootstrappedServer): Promise<void> {
  running.delete(server);
  await server.scheduler?.stop();
  await server.server.close();
  await server.db?.end();
}

beforeAll(async () => {
  database = await createW1ScratchDatabase('telemetry_wired');
  database.apply(migrationFiles());
  dataDir = await mkdtemp(join(tmpdir(), 'tm8-telemetry-'));
});
afterAll(async () => {
  for (const server of running) await shutDown(server);
  await database?.destroy();
  await rm(dataDir, { recursive: true, force: true });
});

it('records its start, itself every tick, the requests it answered, and what the next restart cost', async () => {
  const first = await boot();
  const starts = () => database.query<{ id: number; reason: string; build: string | null; ended_sessions: string[]; away_since: Date | null; stopped_at: Date | null; jobs: object }>(
    'select * from public.telemetry_starts order by id');
  expect(await starts()).toMatchObject([{ reason: 'first_start', build: expect.stringMatching(/^[0-9a-f]{40}$/), ended_sessions: [] }]);
  const jobs = first.scheduler!.status().jobs.map((job) => job.name);
  expect(jobs).toEqual(expect.arrayContaining(['telemetry.recorder', 'telemetry.totals', 'retention.telemetry', 'execution.come-back']));
  // It is for agents that outlive tm8, and without a host none does.
  expect(jobs).not.toContain(TOKEN_RENEWAL_JOB_NAME);

  const call = (path: string, init: RequestInit = {}) => fetch(new URL(path, first.url), init);
  const space = await (await call('/v2/spaces', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Observed', visibility: 'private', clientMutationId: randomUUID() }) })).json() as { data: { space: { id: string }; memberId: string } };
  await call('/v2/spaces');
  expect((await call(`/v2/entities/${randomUUID()}`)).status).toBe(404);
  // Not operations: they are not counted.
  await call('/health');
  await call('/v2/no-such-path');

  // A minute later. The minute that ended is written with the next sample.
  const now = Date.now;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + 61_000);
  await first.scheduler!.runNow('telemetry.recorder');
  vi.restoreAllMocks();
  const [requests] = await database.query<{ answered: number; refused: number }>(
    'select sum(answered)::integer answered, sum(refused)::integer refused from public.telemetry_requests');
  expect(requests).toEqual({ answered: 3, refused: 1 });
  const [sample] = await database.query<{ cores: number; memory_total: string; db_in_use: number; disk_total: string }>('select * from public.telemetry_samples');
  expect(Number(sample!.memory_total)).toBeGreaterThan(0);
  expect(Number(sample!.disk_total)).toBeGreaterThan(0);
  expect((await starts())[0]!.jobs).toHaveProperty(['telemetry.recorder']);

  // An agent is running when the server is asked to stop. This process cannot say so any more: the next one finds it.
  const agent = randomUUID();
  await database.transaction(async (c) => {
    await c.query(`set local session_replication_role = 'replica'`);
    await c.query(`insert into public.entities(id, space_id, kind, position, created_by) values ($1, $2, 'work_session', 0, $3)`,
      [agent, space.data.space.id, space.data.memberId]);
    await c.query(`insert into public.work_sessions(entity_id, title, node_id, status, started_at, credential_binding, workdir_mode)
      values ($1, 'An agent', '127.0.0.1:0', 'running', now(), 'legacy', 'scratch')`, [agent]);
  });
  await first.telemetry!.stop(new Date());
  await shutDown(first);

  await boot();
  const [before, after] = await starts();
  expect(before!.stopped_at).not.toBeNull();
  // No host is configured, so nobody can have gone on.
  expect(after).toMatchObject({ reason: 'requested', away_since: before!.stopped_at, ended_sessions: [agent], kept_sessions: null });
});
