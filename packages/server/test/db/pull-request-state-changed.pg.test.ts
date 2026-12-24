/**
 * 486: a pull request knows since when it has its state, so Observe's delivery (469) and the pull request pages (478) no
 * longer look for that in the event log.
 *
 * The chain stops below 486. Pull requests are opened, merged and closed through the door of the watcher, so the log holds
 * what 082 writes of each. The reads as they were are kept under another name. Then 486 applies, and both are asked.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { TelemetryWorld, type Person, type SpaceName } from './telemetry-world.js';
import { migrationFiles } from './w1-pg.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const DAY = 86_400_000;
const PEOPLE: Record<SpaceName, Person> = { A: 'mia', B: 'bo' };
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
interface Listed { settled: { id: string; settledAt: string }[]; settledTotal: number }
interface Delivered { leadTime: { pullRequests: number; openHours: number | null } }

let world: TelemetryWorld;
const pulls: { id: string; space: SpaceName; state: string }[] = [];

/** Repeatable, and nobody chose the numbers. */
let seed = 20261223;
const random = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

const link = async (space: SpaceName, state: string, createdAt: Date) => {
  const id = await world.raw(async (c) => {
    const entity = await world.entity(c, space, 'pull_request', randomUUID(), { createdAt });
    await c.query(
      `insert into public.pull_requests(entity_id, space_id, url, repo, number, title, state, created_at, updated_at)
       values ($1, $2, 'https://example.test', $3, $4, 'A change', $5, $6, $6)`, [entity, world.spaces[space], pick(['acme/app', 'acme/site']), pulls.length + 1, state, createdAt]);
    return entity;
  });
  const pull = { id, space, state };
  pulls.push(pull);
  return pull;
};
/** The watcher reads it, and finds it in this state. With `at`, it was then. */
const found = async (pull: (typeof pulls)[number], state: string, at?: Date) => {
  await world.as(PEOPLE[pull.space], pull.space, (q) => q.rpc('apply_pull_request_facts', [pull.id, null, state]));
  pull.state = state;
  if (at) {
    await world.raw((c) => c.query(
      `update public.workspace_events set occurred_at = $2 where id = (
         select id from public.workspace_events where event_type = 'git.pr_state_changed' and subject_ids = array[$1::uuid] order by seq desc limit 1)`, [pull.id, at]));
  }
};
/** What can become of one on GitHub. A merged one stays merged. */
const NEXT: Record<string, readonly string[]> = { open: ['merged', 'merged', 'closed', 'draft'], draft: ['open', 'merged', 'closed'], closed: ['open'], merged: [] };

const list = <T>(prefix: '' | 'before_', space: SpaceName, since: Date, most: readonly number[] = [300, 50, 50]) =>
  world.as(PEOPLE[space], space, (q) => q.rpc<T>(`${prefix}read_pull_requests`, [world.spaces[space], since, ...most]));
const delivery = <T>(prefix: '' | 'before_', space: SpaceName | null, from: Date, to: Date) =>
  world.as(space ? PEOPLE[space] : 'ada', space ?? undefined, (q) => q.rpc<T>(`${prefix}read_telemetry_delivery`, [space && world.spaces[space], from, to]));
const page = (prefix: '' | 'before_', pull: (typeof pulls)[number]) =>
  world.as(PEOPLE[pull.space], pull.space, (q) => q.rpc<{ pullRequest: { settledAt: string | null } }>(`${prefix}read_pull_request`, [pull.id]));

/** Asks every read both ways, over many periods. */
async function sameAnswers(): Promise<void> {
  const now = new Date();
  for (const space of ['A', 'B'] as const) {
    for (const days of [0.5, 7, 14, 400]) {
      expect(await list('', space, daysAgo(days)), `the list of ${space}, ${days} days`).toEqual(await list('before_', space, daysAgo(days)));
    }
    expect(await list('', space, daysAgo(14), [3, 1, 4]), `the list of ${space}, cut`).toEqual(await list('before_', space, daysAgo(14), [3, 1, 4]));
  }
  for (const space of ['A', 'B', null] as const) {
    for (const [from, to] of [[7, 0], [30, 0], [400, 0], [21, 14], [14, 7], [7, 6]] as const) {
      const at = [new Date(now.getTime() - from * DAY), new Date(now.getTime() - to * DAY)] as const;
      expect(await delivery('', space, ...at), `the delivery of ${space}, ${from} to ${to} days ago`).toEqual(await delivery('before_', space, ...at));
    }
  }
  for (const pull of pulls) expect(await page('', pull), `the page of a ${pull.state} one`).toEqual(await page('before_', pull));
}

beforeAll(async () => {
  const files = migrationFiles();
  world = await TelemetryWorld.create('pull_state', files.filter((file) => file < '486'));
  for (let i = 0; i < 70; i += 1) {
    const created = 1 + random() * 39;
    const pull = await link(pick(['A', 'A', 'A', 'B']), pick(['open', 'open', 'open', 'draft', 'draft', 'merged', 'closed']), daysAgo(created));
    for (let at = created * random(); NEXT[pull.state]!.length > 0 && random() < 0.8; at *= random()) await found(pull, pick(NEXT[pull.state]!), daysAgo(at));
  }
  // No writer makes these, and none of them stops a deploy.
  await world.raw(async (c) => {
    for (const [i, payload] of [{ state: 1.5 }, { state: null }, { state: { merged: true } }, {}, 'merged', 7, ['merged'], null].entries()) {
      await c.query(`insert into public.workspace_events(space_id, seq, event_type, payload, subject_ids) values ($1, 1e9::bigint + $2, 'git.pr_state_changed', $3, array[$4::uuid, $5])`,
        [world.spaces.A, i, JSON.stringify(payload), pulls[i]!.id, randomUUID()]);
    }
  });
  for (const read of ['read_pull_requests(uuid,timestamptz,integer,integer,integer)', 'read_pull_request(uuid)', 'read_telemetry_delivery(uuid,timestamptz,timestamptz)']) {
    const [{ source }] = await world.scratch.query<{ source: string }>('select pg_get_functiondef($1::regprocedure) as source', [`public.${read}`]) as [{ source: string }];
    await world.scratch.query(source.replace('FUNCTION public.', 'FUNCTION public.before_'));
    await world.scratch.query(`grant execute on function public.before_${read} to tm8_app`);
  }
  world.scratch.apply(files.filter((file) => file >= '486'));
});
afterAll(() => world?.destroy());

describe('since when a pull request has its state', () => {
  it('is what the log knew: every read answers as before', async () => {
    // Or it would prove nothing.
    expect((await list<Listed>('before_', 'A', daysAgo(14))).settledTotal).toBeGreaterThan(5);
    expect((await delivery<Delivered>('before_', 'A', daysAgo(14), new Date())).leadTime.pullRequests).toBeGreaterThan(5);
    await sameAnswers();
  });

  it('and is kept from here on, by whatever changes the state', async () => {
    for (const pull of pulls.filter((p) => NEXT[p.state]!.length > 0 && random() < 0.6)) await found(pull, pick(NEXT[pull.state]!));
    // Looked at again, with nothing new: it has its state since then, and not since this look.
    for (const pull of pulls.filter((p) => p.state === 'merged').slice(0, 5)) await found(pull, 'merged');
    // By hand (038), and not by the watcher.
    const byHand = await link('A', 'open', daysAgo(2));
    await world.raw((c) => c.query(`set local session_replication_role = 'origin'`)
      .then(() => c.query(`update public.pull_requests set state = 'closed' where entity_id = $1`, [byHand.id])));
    byHand.state = 'closed';
    await sameAnswers();
  });

  it('is not known of one that was merged before tm8 saw it', async () => {
    const linked = await link('A', 'merged', daysAgo(1));
    expect((await page('', linked)).pullRequest.settledAt).toBeNull();
    expect((await list<Listed>('', 'A', daysAgo(400))).settled.map((p) => p.id)).not.toContain(linked.id);
  });

  it('is the last time, and that is the one difference: called merged by hand, opened again and merged, it counts once', async () => {
    const period = [daysAgo(20), daysAgo(19)] as const;
    const pull = await link('A', 'open', daysAgo(21));
    await found(pull, 'merged', daysAgo(19.5));
    for (const state of ['open', 'merged']) await found(pull, state);
    const [before, after] = [await delivery<Delivered>('before_', 'A', ...period), await delivery<Delivered>('', 'A', ...period)];
    expect(after.leadTime.pullRequests).toBe(before.leadTime.pullRequests - 1);
    expect((await list<Listed>('', 'A', daysAgo(0.5))).settled[0]!.id).toBe(pull.id);
  });
});

it('none of the reads looks in the event log, however much happened', async () => {
  const [many, one] = [20_000, pulls.find((p) => p.space === 'A' && p.state === 'merged')!];
  await world.raw((c) => c.query(
    `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
     select $1, 2e9::bigint + n, 'entity.upsert', '{}', now() - make_interval(secs => n), array[$2::uuid] from generate_series(1, ${many}) n`, [world.spaces.A, one.id]));
  await world.scratch.query('analyze public.workspace_events');
  const rowsRead = (read: string, args: unknown[]) => world.as('mia', undefined, async (q) => {
    const soFar = async () => Number((await q.query<{ n: string }>(
      `select coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) as n from pg_stat_xact_user_tables where relname = 'workspace_events'`))[0]?.n ?? 0);
    const before = await soFar();
    await q.rpc(read, args);
    return await soFar() - before;
  });
  for (const [read, args] of [['read_pull_requests', [world.spaces.A, daysAgo(14), 300, 50, 50]], ['read_pull_request', [one.id]],
    ['read_telemetry_delivery', [world.spaces.A, daysAgo(7), new Date()]]] as [string, unknown[]][]) {
    expect(await rowsRead(`before_${read}`, args), `${read}, as it was`).toBeGreaterThanOrEqual(many);
    expect(await rowsRead(read, args), read).toBe(0);
  }
});
