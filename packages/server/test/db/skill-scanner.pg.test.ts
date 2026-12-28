import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PgDb } from '../../src/db/client.js';
import { scanSkills } from '../../src/skills/scanner.js';
import { skillScanStore } from '../../src/skills/service.js';
import { createSkillScanCleanupJob } from '../../src/scheduler/jobs/skill-scan-cleanup.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';
vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });
let database: W1ScratchDatabase;
let db: PgDb;
let root: string;
const spaceId = randomUUID();
const memberId = randomUUID();
const teammateId = randomUUID();
const identityId = 'scanner-test-owner';
beforeAll(async () => {
  database = await createW1ScratchDatabase('skillscanner');
  database.apply(migrationFiles());
  db = new PgDb({ databaseUrl: database.url, role: 'tm8_app' });
  root = await mkdtemp(join(tmpdir(), 'tm8-scanner-pg-'));
  await database.transaction(async q => {
    await q.query('set local role tm8_graph_owner');
    await q.query('insert into public.user_profiles(identity_id,display_name) values($1,$1)', [identityId]);
    await q.query('insert into public.spaces(id,name,created_by_identity) values($1,$2,$3)', [spaceId, 'Scanner test', identityId]);
    await q.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'member',$1)", [memberId, spaceId]);
    await q.query("insert into public.members(entity_id,space_id,identity_id,role,display_name) values($1,$2,$3,'owner','Scanner')", [memberId, spaceId, identityId]);
    await q.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'team_member',$3)", [teammateId, spaceId, memberId]);
    await q.query("insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Scanner teammate')", [teammateId, memberId]);
  });
});
afterAll(async () => { if (db) await db.end(); if (database) await database.destroy(); if (root) await rm(root, { recursive: true, force: true }); });
it('persists metadata with entity events, preserves equips across missing/reappearing files, and denies outsiders', async () => {
  const skillDir = join(root, '.agents/skills/demo'); await mkdir(skillDir, { recursive: true });
  const path = join(skillDir, 'SKILL.md');
  const body = '---\nname: demo\ndescription: Scanner fixture\n---\nBODY THAT MUST NOT BE CACHED';
  await writeFile(path, body);
  const claims = { identityId, actorId: memberId };
  const context = { roots: { projects: [{ id: randomUUID(), workingDir: root }], homes: [], codexAdminDir: join(root, 'admin') }, store: skillScanStore(db, claims, spaceId) };
  expect((await scanSkills(context)).errors).toEqual([]);
  const rows = await database.query<{ id: string; content: string; version: number; status_category: string }>('select e.id,e.version,e.status_category,s.content from public.skills s join public.entities e on e.id=s.entity_id where s.source_path=$1', [path]);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.content).toBe('');
  expect(rows[0]!.status_category).toBe('done');
  const id = rows[0]!.id;
  await database.transaction(async q => { await q.query('set local role tm8_graph_owner'); await q.query("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'equips',$4)", [spaceId, teammateId, id, memberId]); });
  await rm(path);
  expect((await scanSkills(context)).missing).toBe(1);
  expect((await database.query<{ missing: boolean }>('select missing from public.skills where entity_id=$1', [id]))[0]!.missing).toBe(true);
  await writeFile(path, body.replace('Scanner fixture', 'Updated description'));
  expect((await scanSkills(context)).upserted).toBe(1);
  const current = (await database.query<{ id: string; missing: boolean; content: string; version: number }>('select e.id,e.version,s.missing,s.content from public.skills s join public.entities e on e.id=s.entity_id where s.source_path=$1', [path]))[0]!;
  expect(current).toMatchObject({ id, missing: false, content: '' });
  expect(current.version).toBeGreaterThan(rows[0]!.version);
  expect((await database.query('select id from public.edges where dst_id=$1 and type=$2', [id, 'equips']))).toHaveLength(1);
  expect((await database.query("select id from public.workspace_events where payload->>'id'=$1 and event_type like 'entity.%'", [id])).length).toBeGreaterThan(1);
  const otherSpace = await db.rpc<{ space: { id: string } }>({ identityId }, 'create_space', ['Second scanner space', '', 'private', null, randomUUID()]);
  const foreignScan = await scanSkills({ ...context, store: skillScanStore(db, { identityId }, otherSpace.space.id) });
  expect(foreignScan.upserted).toBe(1);
  expect(foreignScan.errors).toEqual([]);
  const otherId = (await database.query<{ entity_id: string }>('select entity_id from public.skills where space_id=$1 and source_path=$2', [otherSpace.space.id, path]))[0]!.entity_id;
  expect(otherId).not.toBe(id);
  const otherMember = (await database.query<{ entity_id: string }>('select entity_id from public.members where space_id=$1 and identity_id=$2', [otherSpace.space.id, identityId]))[0]!.entity_id;
  const otherTeammate = randomUUID();
  await database.transaction(async q => {
    await q.query('set local role tm8_graph_owner');
    await q.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'team_member',$3)", [otherTeammate, otherSpace.space.id, otherMember]);
    await q.query("insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Other teammate')", [otherTeammate, otherMember]);
    await q.query("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'equips',$4)", [otherSpace.space.id, otherTeammate, otherId, otherMember]);
  });
  const eventsBefore = (await database.query('select id from public.workspace_events where space_id=$1', [spaceId])).length;
  await db.rpc({ identityId }, 'mark_skill_references_missing', [otherSpace.space.id, [otherId], new Date().toISOString()]);
  expect((await database.query<{ missing: boolean }>('select missing from public.skills where entity_id=$1', [otherId]))[0]!.missing).toBe(true);
  expect((await database.query<{ missing: boolean }>('select missing from public.skills where entity_id=$1', [id]))[0]!.missing).toBe(false);
  expect((await database.query('select id from public.workspace_events where space_id=$1', [spaceId])).length).toBe(eventsBefore);
  expect((await database.query("select id from public.workspace_events where space_id=$1 and payload->>'id'=$2", [otherSpace.space.id, otherId])).length).toBeGreaterThan(1);
  expect((await database.query("select id from public.edges where dst_id=any($1::uuid[]) and type='equips'", [[id, otherId]]))).toHaveLength(2);
  await expect(db.rpc({ identityId }, 'mark_skill_references_missing', [otherSpace.space.id, [id], new Date().toISOString()])).rejects.toThrow();
  await expect(database.transaction(async q => {
    await q.query('set local role tm8_graph_owner');
    await q.query('update public.skills set space_id=$1 where entity_id=$2', [otherSpace.space.id, id]);
  })).rejects.toThrow('space_id must match its envelope');
  await expect(database.transaction(async q => {
    await q.query('set local role tm8_graph_owner');
    const mismatched = randomUUID();
    await q.query("insert into public.entities(id,space_id,kind,created_by) values($1,$2,'skill',$3)", [mismatched, spaceId, memberId]);
    await q.query("insert into public.skills(entity_id,space_id,name) values($1,$2,'Mismatch')", [mismatched, otherSpace.space.id]);
  })).rejects.toThrow('space_id must match its envelope');
  // The old graph-only RPC still omits space_id; its trigger supplies the envelope's space.
  await db.rpc(claims, 'create_skill_entity', [spaceId, 'Legacy graph skill', memberId, 'Description', 'Graph body', null, null, randomUUID()]);
  expect((await database.query<{ space_id: string; content: string }>("select space_id,content from public.skills where name='Legacy graph skill'"))[0]).toEqual({ space_id: spaceId, content: 'Graph body' });
  const unchanged = (await database.query<{ space_id: string; version: number }>('select space_id,version from public.entities where id=$1', [id]))[0]!;
  expect(unchanged).toEqual({ space_id: spaceId, version: current.version });
  await expect(db.rpc({ identityId: 'outsider' }, 'mark_skill_references_missing', [spaceId, [id], new Date().toISOString()])).rejects.toThrow();
});
it('restores a soft-deleted reference when its file is scanned again, keeping its id, edges and version history', async () => {
  const skillDir = join(root, '.agents/skills/revived'); await mkdir(skillDir, { recursive: true });
  const path = join(skillDir, 'SKILL.md');
  await writeFile(path, '---\nname: revived\ndescription: Deleted then rescanned\n---\nBODY');
  const claims = { identityId, actorId: memberId };
  const context = { roots: { projects: [{ id: randomUUID(), workingDir: root }], homes: [], codexAdminDir: join(root, 'admin') }, store: skillScanStore(db, claims, spaceId) };
  expect((await scanSkills(context)).errors).toEqual([]);
  const id = (await database.query<{ entity_id: string }>('select entity_id from public.skills where space_id=$1 and source_path=$2', [spaceId, path]))[0]!.entity_id;
  await database.transaction(async q => { await q.query('set local role tm8_graph_owner'); await q.query("insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'equips',$4)", [spaceId, teammateId, id, memberId]); });
  await db.rpc(claims, 'delete_entity', [id, memberId, randomUUID()]);
  const deleted = (await database.query<{ version: number; deleted: boolean }>('select version, deleted_at is not null as deleted from public.entities where id=$1', [id]))[0]!;
  expect(deleted.deleted).toBe(true);
  // Before 445 this scan failed with "entity <id> not found" on every run, forever.
  expect((await scanSkills(context)).errors).toEqual([]);
  const after = (await database.query<{ id: string; version: number; deleted: boolean; missing: boolean }>(
    'select e.id, e.version, e.deleted_at is not null as deleted, s.missing from public.skills s join public.entities e on e.id=s.entity_id where s.space_id=$1 and s.source_path=$2', [spaceId, path]))[0]!;
  expect(after).toMatchObject({ id, deleted: false, missing: false });
  // As with `tm8 entity restore`: back as it was, and what it says is no new version (498).
  expect(after.version).toBe(deleted.version);
  expect(await database.query("select id from public.activity where entity_id=$1 and verb='restored'", [id])).toHaveLength(1);
  expect(await database.query("select id from public.edges where dst_id=$1 and type='equips'", [id])).toHaveLength(1);
  // A repeat scan of a live reference does not restore again.
  expect((await scanSkills({ ...context, store: skillScanStore(db, claims, spaceId) })).errors).toEqual([]);
  expect(await database.query("select id from public.activity where entity_id=$1 and verb='restored'", [id])).toHaveLength(1);
});
it('restores a rescanned child skill as a root when its parent stays soft-deleted', async () => {
  const claims = { identityId, actorId: memberId };
  const files: Record<string, string> = {};
  for (const name of ['nest-parent', 'nest-child']) {
    const dir = join(root, '.agents/skills', name); await mkdir(dir, { recursive: true });
    files[name] = join(dir, 'SKILL.md');
    await writeFile(files[name]!, `---\nname: ${name}\ndescription: Nesting\n---\nBODY`);
  }
  const context = { roots: { projects: [{ id: randomUUID(), workingDir: root }], homes: [], codexAdminDir: join(root, 'admin') }, store: skillScanStore(db, claims, spaceId) };
  expect((await scanSkills(context)).errors).toEqual([]);
  const idOf = async (path: string) => (await database.query<{ entity_id: string }>('select entity_id from public.skills where space_id=$1 and source_path=$2', [spaceId, path]))[0]!.entity_id;
  const parentId = await idOf(files['nest-parent']!); const childId = await idOf(files['nest-child']!);
  const version = (await database.query<{ version: number }>('select version from public.entities where id=$1', [childId]))[0]!.version;
  await db.rpc(claims, 'move_entity', [childId, parentId, 1, version, memberId, randomUUID()]);
  // Deleting the parent cascades to the child.
  await db.rpc(claims, 'delete_entity', [parentId, memberId, randomUUID()]);
  const state = async (id: string) => (await database.query<{ deleted: boolean; parent_id: string | null }>('select deleted_at is not null as deleted, parent_id from public.entities where id=$1', [id]))[0]!;
  expect(await state(childId)).toEqual({ deleted: true, parent_id: parentId });
  const before = (await database.query<{ version: number }>('select version from public.entities where id=$1', [childId]))[0]!.version;
  // Only the child's file is still on disk.
  await rm(join(root, '.agents/skills/nest-parent'), { recursive: true });
  expect((await scanSkills({ ...context, store: skillScanStore(db, claims, spaceId) })).errors).toEqual([]);
  expect(await state(childId)).toEqual({ deleted: false, parent_id: null });
  expect((await state(parentId)).deleted).toBe(true);
  const restored = await database.query<{ summary: Record<string, unknown> }>("select summary from public.activity where entity_id=$1 and verb='restored'", [childId]);
  expect(restored).toHaveLength(1);
  expect(restored[0]!.summary).toMatchObject({ kind: 'skill', scan: true, detached_from: parentId });
  // The detach is recorded like a move: version bump, snapshot, 'moved' activity.
  const after = (await database.query<{ version: number }>('select version from public.entities where id=$1', [childId]))[0]!.version;
  expect(after).toBeGreaterThan(before);
  const snapshots = await database.query<{ version: number }>(
    "select version from public.entity_versions where entity_id=$1 and version>$2 and snapshot->'entity'->'parent_id' = 'null'::jsonb", [childId, before]);
  expect(snapshots).toHaveLength(1);
  const moved = await database.query<{ summary: Record<string, unknown> }>("select summary from public.activity where entity_id=$1 and verb='moved' and summary->>'scan'='true'", [childId]);
  expect(moved).toHaveLength(1);
  expect(moved[0]!.summary).toEqual({ fromParentId: parentId, toParentId: null, scan: true });
});
const NOTHING_NEW = '{"kind":"skill","scan":true}';
/** One skill on disk, scanned once. `scan` reads it again; `traces` counts what tm8 has written about it. */
async function scannedSkill(name: string) {
  const dir = join(root, 'alone', name, '.agents/skills', name); await mkdir(dir, { recursive: true });
  const path = join(dir, 'SKILL.md');
  const write = (description: string) => writeFile(path, `---\nname: ${name}\ndescription: ${description}\n---\nBODY`);
  await write('First');
  const claims = { identityId, actorId: memberId };
  const context = { roots: { projects: [{ id: randomUUID(), workingDir: join(root, 'alone', name) }], homes: [], codexAdminDir: join(root, 'admin') }, store: skillScanStore(db, claims, spaceId) };
  const scan = async () => expect((await scanSkills(context)).errors).toEqual([]);
  await scan();
  const id = (await database.query<{ entity_id: string }>('select entity_id from public.skills where space_id=$1 and source_path=$2', [spaceId, path]))[0]!.entity_id;
  const traces = async () => (await database.query<{ version: number; versions: number; activity: number; events: number; seen: Date }>(
    `select e.version, s.last_seen_at as seen,
       (select count(*)::int from public.entity_versions v where v.entity_id=e.id) versions,
       (select count(*)::int from public.activity a where a.entity_id=e.id) activity,
       (select count(*)::int from public.workspace_events w where w.subject_ids @> array[e.id]) events
       from public.entities e join public.skills s on s.entity_id=e.id where e.id=$1`, [id]))[0]!;
  return { id, scan, write, traces };
}
it('writes nothing but the time when a scan finds the file unchanged (498)', async () => {
  const skill = await scannedSkill('untouched');
  const before = await skill.traces();
  await skill.scan(); await skill.scan();
  const { seen, ...after } = await skill.traces();
  expect(after).toEqual({ version: before.version, versions: before.versions, activity: before.activity, events: before.events });
  expect(seen.getTime()).toBeGreaterThan(before.seen.getTime());
  await skill.write('Second'); await skill.scan();
  const changed = await skill.traces();
  expect(changed.version).toBe(before.version + 1);
  expect(changed.activity).toBe(before.activity + 1);
  expect(changed.events).toBeGreaterThan(before.events);
});
it('cleans what the scans before 498 left, and keeps the newest version, every change and every kept version', async () => {
  const skill = await scannedSkill('left-behind');
  const nodeAdmin = { identityId, nodeAdmin: true };
  await database.query("insert into public.accounts(id,identity_id,username,is_node_admin) values($1,$2,'scanner-owner',true)", [randomUUID(), identityId]);
  const cleanup = () => createSkillScanCleanupJob({ db, claims: async () => nodeAdmin, batchSize: 3 });
  const context = { name: 'cleanup', firedAt: new Date(), logger: console as never, signal: new AbortController().signal };
  await cleanup().run(context); // The skills of the tests above.
  const first = (await skill.traces()).version;
  // What one scan wrote before 498, in one transaction and at one time. 11 scans; the 5th found a change, the 8th is kept, the 10th brought it back.
  for (let n = 1; n <= 11; n += 1) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, 10 * n)).toISOString();
    await database.transaction(async q => {
      await q.query('set local role tm8_graph_owner');
      await q.query(`insert into public.entity_versions(entity_id,version,snapshot,changed_by,changed_at,kept)
        select $1,$2,jsonb_set(jsonb_set(jsonb_set(snapshot,'{entity,version}',to_jsonb($2::int)),'{content,last_seen_at}',to_jsonb($3::text)),'{content,description}',to_jsonb($4::text)),$5,$3::timestamptz,$6
          from public.entity_versions where entity_id=$1 and version=$7`, [skill.id, first + n, at, n < 5 ? 'First' : 'Second', memberId, n === 8, first]);
      for (const summary of n === 10 ? [NOTHING_NEW, '{"kind":"skill","scan":true,"back":true}'] : [NOTHING_NEW]) {
        await q.query("insert into public.activity(space_id,entity_id,actor_id,verb,summary,created_at) values($1,$2,$3,'updated',$4,$5)", [spaceId, skill.id, memberId, summary, at]);
      }
      await q.query("update public.workspace_events set occurred_at=$2 where subject_ids @> array[$1::uuid] and occurred_at=now()", [skill.id, at]);
      await q.query("insert into public.workspace_events(space_id,seq,event_type,payload,occurred_at) select $1,internal.next_event_seq($1),'entity.upsert',to_jsonb(e),$3 from public.entities e where e.id=$2", [spaceId, skill.id, at]);
    });
  }
  const other = await database.query('select id from public.workspace_events where not subject_ids @> array[$1::uuid] order by id', [skill.id]);
  const newest = (await database.query<{ seq: string }>('select max(seq) seq from public.workspace_events where space_id=$1', [spaceId]))[0]!.seq;
  await expect(db.rpc({ identityId: 'outsider' }, 'clean_skill_scan_leftovers', [null, 3])).rejects.toThrow();
  const job = cleanup();
  expect(await job.run(context)).toMatchObject({ detail: { versions: 8, activity: 7, events: 14, finished: true } });
  const versions = await database.query<{ n: number; at: Date }>('select version-$2 n, changed_at at from public.entity_versions where entity_id=$1 order by version', [skill.id, first]);
  // As created, the change (the time it came), the kept one, the newest.
  expect(versions.map(v => v.n)).toEqual([0, 5, 8, 11]);
  const left = await database.query<{ n: number; k: number }>("select extract(epoch from created_at - '2026-01-01T00:00:00Z')::int/600 n, count(*)::int k from public.activity where entity_id=$1 and verb='updated' group by 1 order by 1", [skill.id]);
  expect(left).toEqual([{ n: 5, k: 1 }, { n: 8, k: 1 }, { n: 10, k: 2 }, { n: 11, k: 1 }]);
  expect(await database.query('select id from public.workspace_events where not subject_ids @> array[$1::uuid] order by id', [skill.id])).toEqual(other);
  expect((await database.query<{ seq: string }>('select max(seq) seq from public.workspace_events where space_id=$1', [spaceId]))[0]!.seq).toBe(newest);
  expect(await job.run(context)).toEqual({ skipped: true, reason: 'every skill is clean' });
  // A new pass, as after a restart, finds nothing.
  expect(await cleanup().run(context)).toMatchObject({ affected: 0, detail: { finished: true } });
});
