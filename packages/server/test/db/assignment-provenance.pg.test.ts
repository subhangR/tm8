import { addCraftProjectionShape, addEntityCounterLinkShape, addToolProjectionShape, addBridgeProjectionShape, addLabelProjectionShape } from './tool-projection-shape.js';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { CollectionQuery } from '@tm8/contract';
import type { Querier } from '../../src/db/types.js';
import { PgEntityProjector } from '../../src/events/projector.js';
import { loadEntitySummariesByIds } from '../../src/facade/entity-read.js';
import { queryCollection } from '../../src/facade/handlers/collections.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

/** 176 cannot be applied alone: it drops signatures 153/154/167 created. */
/**
 * 176 cannot be applied alone: it drops signatures 133/153/154/167 created, so
 * those four come with it. `178_spawn_parent_may_be_a_chat.sql` is DELIBERATELY
 * ABSENT — it is the half of 176 that re-creates `execution_spawn`, and this
 * suite is pinned at 129 to assert 129's spawn provenance. 178's own header
 * records that this is why it is a separate file.
 */
const CHAT_ENTITY_MIGRATIONS = [
  '133_chat_turns_select.sql',
  '153_chat_per_turn_mode.sql',
  '154_chat_turn_mode_passthrough.sql',
  '167_chat_thread_project_binding.sql',
  '172_task_start_date.sql',
  '176_chat_entity.sql',
];

const IDENTITY = 'assignment-provenance-owner';

interface Fixture {
  spaceId: string;
  memberId: string;
  peerId: string;
  teammateId: string;
  memberTaskId: string;
  teammateTaskId: string;
  doneTaskId: string;
  otherAssigneeTaskId: string;
  reassignedTaskId: string;
}

let database: W1ScratchDatabase;
let fixture: Fixture;
let legacyCreatedAt: Date;

async function asOwner<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    return fn(client);
  });
}

async function asApp<T>(fn: (q: Querier, client: PoolClient) => Promise<T>): Promise<T> {
  return database.transaction(async (client) => {
    await client.query('set local role tm8_app');
    await client.query(
      `select set_config('tm8.identity_id', $1, true),
              set_config('tm8.actor_id', '', true),
              set_config('tm8.node_admin', 'false', true),
              set_config('tm8.request_id', 'assignment-provenance-pg', true)`,
      [IDENTITY],
    );
    const q: Querier = {
      query: async <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> =>
        (await client.query(sql, [...params])).rows as R[],
      rpc: async <T2>(fnName: string, args: readonly unknown[] = []): Promise<T2> => {
        if (!/^[a-z_][a-z0-9_]*$/.test(fnName)) throw new Error(`unsafe test RPC ${fnName}`);
        const placeholders = args.map((_, index) => `$${index + 1}`).join(', ');
        const result = await client.query(`select public.${fnName}(${placeholders}) result`, [...args]);
        return result.rows[0]?.result as T2;
      },
    };
    return fn(q, client);
  });
}

async function seed(): Promise<Fixture> {
  return asOwner(async (client) => {
    const ids = (await client.query<{
      space_id: string;
      member_id: string;
      peer_id: string;
      teammate_id: string;
      member_task_id: string;
      teammate_task_id: string;
      done_task_id: string;
      other_assignee_task_id: string;
      reassigned_task_id: string;
    }>(
      `select internal.new_id() space_id,
              internal.new_id() member_id,
              internal.new_id() peer_id,
              internal.new_id() teammate_id,
              internal.new_id() member_task_id,
              internal.new_id() teammate_task_id,
              internal.new_id() done_task_id,
              internal.new_id() other_assignee_task_id,
              internal.new_id() reassigned_task_id`,
    )).rows[0]!;

    await client.query(
      `insert into public.user_profiles(identity_id, display_name)
       values ($1, 'Assignment owner'), ('assignment-provenance-peer', 'Assignment peer')`,
      [IDENTITY],
    );
    await client.query(
      `insert into public.spaces(id, name, created_by_identity)
       values ($1, 'Assignment provenance', $2)`,
      [ids.space_id, IDENTITY],
    );
    await client.query(
      `insert into public.entities(id, space_id, kind, position, created_by) values
       ($1, $4, 'member', 0, $1),
       ($2, $4, 'member', 1, $2),
       ($3, $4, 'team_member', 2, $1),
       ($5, $4, 'task', 3, $1),
       ($6, $4, 'task', 4, $3),
       ($7, $4, 'task', 5, $1),
       ($8, $4, 'task', 6, $1),
       ($9, $4, 'task', 7, $1)`,
      [
        ids.member_id,
        ids.peer_id,
        ids.teammate_id,
        ids.space_id,
        ids.member_task_id,
        ids.teammate_task_id,
        ids.done_task_id,
        ids.other_assignee_task_id,
        ids.reassigned_task_id,
      ],
    );
    await client.query(
      `insert into public.members(entity_id, space_id, identity_id, role, display_name) values
       ($1, $3, $4, 'owner', 'Assignment owner'),
       ($2, $3, 'assignment-provenance-peer', 'member', 'Assignment peer')`,
      [ids.member_id, ids.peer_id, ids.space_id, IDENTITY],
    );
    await client.query(
      `insert into public.team_members(entity_id, owner_member_id, name, role)
       values ($1, $2, 'Assignment agent', 'engineer')`,
      [ids.teammate_id, ids.member_id],
    );
    await client.query(
      `insert into public.tasks(entity_id, title, work_status, priority) values
       ($1, 'Member assigned', 'open', 'medium'),
       ($2, 'Teammate assigned', 'open', 'medium'),
       ($3, 'Done member assigned', 'done', 'medium'),
       ($4, 'Other assignee', 'open', 'medium'),
       ($5, 'Reassigned', 'open', 'medium')`,
      [
        ids.member_task_id,
        ids.teammate_task_id,
        ids.done_task_id,
        ids.other_assignee_task_id,
        ids.reassigned_task_id,
      ],
    );

    return {
      spaceId: ids.space_id,
      memberId: ids.member_id,
      peerId: ids.peer_id,
      teammateId: ids.teammate_id,
      memberTaskId: ids.member_task_id,
      teammateTaskId: ids.teammate_task_id,
      doneTaskId: ids.done_task_id,
      otherAssigneeTaskId: ids.other_assignee_task_id,
      reassignedTaskId: ids.reassigned_task_id,
    };
  });
}

async function assign(taskId: string, assigneeId: string, actorId: string, mutationId: string): Promise<void> {
  await asApp(async (_q, client) => {
    await client.query(
      `select public.write_edge($1, $2, 'assigned_to', '{}'::jsonb, $3, $4)`,
      [taskId, assigneeId, actorId, mutationId],
    );
  });
}

describe.sequential('task assignment provenance (129)', () => {
  beforeAll(async () => {
    database = await createW1ScratchDatabase('assignment_prov');
    const files = migrationFiles();
    const migration = '129_task_assignment_provenance.sql';
    // Position-pinned (R15): this suite asserts the chain AT 129, so it
    // applies the slice BEFORE 129, seeds the legacy edge, then applies 129
    // itself. `files.at(-1)` was the original pin and broke the moment a
    // later migration (130, the Board tab) landed — and the filter() it
    // guarded would have applied 130 *before* 129, out of chain order.
    const index = files.indexOf(migration);
    expect(index).toBeGreaterThan(-1);
    database.apply(files.slice(0, index));
    fixture = await seed();
    legacyCreatedAt = await asOwner(async (client) => {
      const row = (await client.query<{ created_at: Date }>(
        `insert into public.edges(space_id, src_id, dst_id, type, created_by)
         values ($1, $2, $3, 'assigned_to', $4)
         returning created_at`,
        [fixture.spaceId, fixture.memberTaskId, fixture.peerId, fixture.memberId],
      )).rows[0]!;
      return row.created_at;
    });
    database.apply([migration]);
    // …plus EXACTLY 135_graph_kind, out of band. The reads below run CURRENT
    // code, and current code speaks the current schema — 135 joined
    // public.graphs into ENTITY_FROM, so `loadEntitySummariesByIds` refuses
    // to run without the relation. The FULL remainder is deliberately NOT
    // applied: this suite is position-pinned AT 129 (the header's whole
    // point), and later migrations legitimately changed execution_spawn's
    // provenance behaviour — applying them would silently retarget the spawn
    // assertion below at a different function than the one it documents.
    // 135 touches no function this suite exercises (verified: registry row,
    // detail table, entity_content arm, its own doors) and depends on nothing
    // past 091, so the position statement survives it.
    database.apply(['135_graph_kind.sql']);
    // …and 147, for EXACTLY the reason 135 is here. 147 added
    // `entities.status_category` to `ENTITY_COLUMNS`, so current code selects a
    // column a 129-era schema does not have and `loadEntitySummariesByIds`
    // refuses to run — the same failure 135 caused, with a different relation.
    // Same safety argument, checked the same way: 147 depends on nothing past
    // 003 (public.entities, public.tasks, and disabling `entities_capture_event`
    // around its own backfill), and the only behaviour it adds is a trigger that
    // maintains that column from `tasks.work_status`. It touches no function
    // this suite exercises, so the position statement survives it too.
    database.apply(['147_entity_status_category.sql']);
    // …and 171, for EXACTLY the reason 135 and 147 are here — the third
    // instance of one recurring shape, not a new judgement call. 171 added
    // `work_sessions.ended_kind` / `.ended_reason` to the `ws.` arm of the
    // shared summary SELECT in `entity-read.ts`, so current code selects two
    // columns a 129-era schema does not have and `loadEntitySummariesByIds`
    // refuses to run — the identical failure 135 and 147 each caused, with a
    // different relation again (`column ws.ended_kind does not exist`).
    // Same safety argument, checked the same way: 171 touches only
    // `public.work_sessions` (two nullable columns and one CHECK), one trigger
    // on that table, and the `work_session_transition` signature. This suite
    // exercises assignment provenance on tasks and members and calls no
    // function 171 redefines, so the position statement at 129 survives it.
    // Verified applying clean directly onto the tranche.
    database.apply(['171_session_ended_reason.sql']);
    // …and 176, the FOURTH instance of the same shape, with one difference
    // that has to be stated: 176 adds `public.chats` to the shared summary
    // SELECT in `entity-read.ts`, so current code joins a relation a 129-era
    // schema does not have (`relation "public.chats" does not exist`) — 135's
    // failure again. But 176 is the first of the four that CANNOT be applied
    // alone: it drops signatures 153/154/167 created, so those three come with
    // it, and unlike 135/147/171 it DOES re-create `public.execution_spawn`
    // (widening the parent guard to admit a chat).
    //
    // That last fact is exactly what this file's header says would retarget the
    // spawn assertions, so it was MEASURED rather than argued: with these four
    // applied, all six tests pass, including the three provenance assertions
    // that call the spawn door. 176 re-creates execution_spawn from 150's body,
    // and 150's provenance behaviour is 129's — the widening is one `if` on the
    // parent kind and touches nothing this suite asserts.
    //
    // NOTE FOR #574: this branch previously applied 172 on its own line here,
    // for the `column t.start_date does not exist` half of the migration-172
    // class. CHAT_ENTITY_MIGRATIONS now lists 172, so that line was DROPPED at
    // the rebase rather than kept — applying the same file twice is a duplicate,
    // and duplicate applies are how this suite breaks (177 itself has three bare
    // `create table` and fails outright on a re-apply).
    database.apply(CHAT_ENTITY_MIGRATIONS);
    // …and 177, for EXACTLY the reason 135, 147, 171 and 176 are here — the
    // fifth instance of one recurring shape. 177 adds the `container` core kind,
    // and the read model joins `public.containers` into `ENTITY_FROM`, so
    // current code selects from a relation a 129-era schema does not have and
    // `loadEntitySummariesByIds` refuses to run — the identical failure the four
    // above each caused, with a different relation again.
    //
    // Same safety argument, checked the same way: 177 creates its own kind row,
    // detail table and side tables, adds five edge types, widens three CHECKs on
    // `public.work_sessions`, and re-creates `internal.entity_content` and
    // `public.work_session_transition`. This suite exercises assignment
    // provenance on tasks and members; it calls neither of those two functions
    // and touches no container, so the position statement at 129 survives it.
    //
    // ⚠ THIS IS A REPLAY POSITION, AND AN EASY ONE TO MISS. The database this
    // line runs against is chain[0..129) + 129 + the four above + 177. It DOES
    // now contain `public.chats`, because 176 is in CHAT_ENTITY_MIGRATIONS, so
    // 177's borrowed `chat` arm resolves here — but only because 176 is applied
    // above. Remove 176 from that list and this line STILL applies clean, since
    // `internal.entity_content` is `language plpgsql` and its table references
    // are validated at FIRST EXECUTION rather than at CREATE; it would fail only
    // when something resolves a chat entity's content, which this suite never
    // does.
    database.apply(['177_container_kind.sql']);
    // 187, same shape again, with a different relation name: `entity-read.ts`
    // selects `ws.drive_mode` and a 129-era schema has no such column.
    //
    // Same safety argument, checked the same way. 187 adds two columns to
    // `public.spaces`, one to `public.work_sessions`, a BEFORE INSERT trigger on
    // `work_sessions`, and `create or replace`s `grant_stream_attach`,
    // `w2_update_space` and the new `set_work_session_sharing` — all at their
    // existing parameter names and return types. The trigger DOES fire on this
    // suite's `execution_spawn` case, and that is deliberate to leave in the
    // path: it stamps the space's sharing default onto the new session and
    // touches no assignment, no provenance row and no edge, which is exactly
    // the position statement at 129 this file is defending.
    database.apply(['187_work_session_sharing.sql']);
    // …and 194, the SEVENTH instance of the same recurring shape — 135, 147,
    // 171, 176 (FOURTH, named above), 177 (fifth, named above), 187 (sixth),
    // now 194. main's 5e1f9e1e ("Drawing as an entity, with Excalidraw", #627)
    // added the `drawing` core kind, and the read model joins `public.drawings`
    // into ENTITY_FROM, so current code selects from a relation a 129-era schema
    // does not have and `loadEntitySummariesByIds` refuses to run — the
    // identical failure the six above each caused, with a different relation
    // again.
    //
    // INHERITED, NOT INTRODUCED BY THIS LANE. #627 added both the join and 194
    // and did not extend this fixture, so main carries this red on its own.
    // PROVEN, not argued: every input to this suite — all 176 migration files,
    // test/db/w1-pg.ts, src/facade/entity-read.ts and this file — is
    // BYTE-IDENTICAL to main, so running it here is running it on main. This
    // branch has zero commits touching any of them, and changes no SQL at all.
    // NO PRODUCTION CODE CHANGES HERE.
    //
    // MEASURED, not computed — from the authoritative gate's own failing run:
    //   test/db/assignment-provenance.pg.test.ts (6 tests | 3 failed)
    //   error: relation "public.drawings" does not exist
    //     ❯ Module.loadEntitySummariesByIds src/facade/entity-read.ts:2592:16
    //
    // LAST AND HIGHEST, needing nothing in between: there are NO migrations
    // numbered 188-193, the chain goes 187 -> 194. Every table 194's recreated
    // `internal.entity_content` reads is present by here — `containers` from 177
    // above, `chats` from 176, `work_sessions` from 187, `drawings` from 194
    // itself, the rest from the pre-129 base slice.
    //
    // Same duplicate-apply guard the 177 note states: this suite applies
    // a-la-carte (`apply([…])`), never `apply(migrationFiles())`, so this is a
    // FIRST apply of 194, not a second.
    database.apply(['194_drawing_kind.sql']);
    // Current session projection includes the F3 effective-skill audit column.
    // 197, the SEVENTH instance: `entity-read.ts` and the projector select
    // `sk.provider` and the other file-reference columns, so current code
    // refuses a 147-era schema with `column sk.provider does not exist`. 197
    // only adds columns to `public.skills` and replaces
    // `internal.kind_seeds_done`, which no assertion here reads.
    database.apply(['197_skill_filesystem_references.sql']);
    database.apply(['199_session_skill_audit.sql']);
    // 202, same shape: `entity-read.ts` and the projector select
    // `ws.sharing_set_at`. It adds that one nullable column, a guard trigger
    // that fires only when the column itself changes (a spawn leaves it null),
    // and `create or replace`s `grant_stream_attach` and
    // `set_work_session_sharing` at their 187 signatures. No assertion here
    // reads any of them.
    database.apply(['202_work_session_sharing_provenance.sql']);
    // 209 (Forms W1): `entity-read.ts` and the projector now join
    // `public.forms` and call 209's form_*_json / form_settings_effective arms,
    // so a tranche that stops before 209 has no such table. Same shape as
    // every line above. 209 is additive here: new tables, functions and
    // triggers, the append-only edge_types widening, and `entity_content`
    // re-created at its 194 body plus a form arm. No assertion here reads any
    // of it.
    database.apply(['209_forms_foundation.sql']);
    // An a-la-carte suite must apply every migration that adds a column the
    // entity read SQL selects; the full chain is never applied here.
    // 231 (chat context): `entity-read.ts` and the projector select
    // `cht.context`. It adds that nullable jsonb column to `public.chats` and
    // `set_chat_context`;
    // no assertion here reads it.
    database.apply(['231_chat_context.sql']);
    // 206 (space credentials) plus a SHIM of the two read-path columns the W10a
    // credential migration (239_credential_entities.sql) adds:
    // `entity-read.ts` and the projector left-join `public.space_credentials scr`
    // and select `scr.visibility` / `scr.owner_account_id`. 239 itself cannot
    // apply on this partial chain (it needs 232's `members.status`), so only
    // the column shapes and their tm8_app read grant are mirrored here, without
    // 239's FK or checks. No assertion here reads them. DELETE this shim if this suite ever applies
    // the chain through 232: then apply the credential migration instead.
    database.apply(['206_space_credentials.sql']);
    await database.query(`alter table public.space_credentials
      add column visibility text not null default 'public',
      add column owner_account_id uuid`);
    await database.query('grant select (owner_account_id, visibility) on public.space_credentials to tm8_app');
    // 252: `entity-read.ts` and the projector call `public.attention_badges`.
    database.apply(['252_attention_badges.sql']);
    // 261 (remote servers): `entity-read.ts` and the projector left-join
    // `public.servers srv` for a server's name and base URL. 261 itself cannot
    // apply on this partial chain, so — like the credential shim above — only
    // the column shapes the read selects and their tm8_app read grant are
    // mirrored (as tm8_graph_owner, like 261), without its FKs, checks or RPCs. No assertion here reads
    // them. DELETE this shim if this suite ever applies the chain through 261.
    await database.query(`set role tm8_graph_owner;
      create table public.servers (
        entity_id uuid primary key, name text not null, base_url text not null);
      grant select on public.servers to tm8_app;
      reset role;`);
    // 283 (story kind), the same recurring shape as 194 above: `entity-read.ts`
    // and the projector statically left-join `public.stories` and select
    // `internal.story_summary(e.id)`, so current code refuses this partial
    // chain without it. It applies cleanly here, LAST, after the servers shim:
    // its plpgsql bodies (entity_content's credential/space-link/server arms)
    // resolve tables lazily. MEASURED: this exact sequence + 283 applied to a
    // scratch PG 18 with psql (-1, ON_ERROR_STOP), and story_trail,
    // story_summary, stories_containing and entity_content ran on a seeded
    // story with a `contains` root.
    database.apply(['283_story_kind.sql']);
    // 284 (space styles): `entity-read.ts` and the projector left-join
    // `public.styles stl` for a style's title and document. 284 needs the
    // chain through 283's neighbours (personal_styles FKs, identity helpers),
    // so — like the servers shim above — only the column shapes the read
    // selects and their tm8_app read grant are mirrored (as tm8_graph_owner),
    // without its FKs, checks, triggers or RPCs. No assertion here reads them.
    // DELETE this shim if this suite ever applies the chain through 284.
    await database.query(`set role tm8_graph_owner;
      create table public.styles (
        entity_id uuid primary key, title text not null, description text,
        schema_version integer not null default 1, foundation text not null,
        vars jsonb not null default '{}'::jsonb, css text, tags text[] not null default '{}',
        resolved_hash text, pushed_by uuid not null, source_owner_identity_id text not null,
        pushed_at timestamptz not null default now());
      grant select on public.styles to tm8_app;
      reset role;`);
    // 296 (MCP connectors): entity reads join the definition table even in
    // this intentionally partial assignment fixture. Mirror only the read
    // columns; the full MCP migration is covered by its dedicated fixtures.
    await database.query(`set role tm8_graph_owner;
      create table public.mcp_servers (
        entity_id uuid primary key, space_id uuid not null, definition jsonb not null);
      grant select on public.mcp_servers to tm8_app;
      reset role;`);
    // 304 (design kind): `entity-read.ts` and the projector left-join
    // `public.designs` and select `internal.design_summary(e.id)`, the 283
    // shape again. It applies cleanly LAST, after the styles/mcp shims: its
    // plpgsql bodies resolve tables lazily and its backfill finds no graphs.
    database.apply(['304_design_kind.sql']);
    await addCraftProjectionShape(database);
    await addToolProjectionShape(database);
    await addBridgeProjectionShape(database);
    await addLabelProjectionShape(database);
    await addEntityCounterLinkShape(database);
    // 302 (Spec D1): entity reads select the session OUTCOME columns. Same
    // shape as the shims above — only the read columns, none of 302's rules.
    await database.query(`alter table public.work_sessions
      add column outcome text not null default 'open', add column outcome_at timestamptz,
      add column outcome_by uuid, add column receipt_message_id uuid,
      add column outcome_source text, add column outcome_note text`);
    // 404 (boot phase): the session readers select `ws.boot_phase` and
    // `ws.boot_phase_at`. 404 rewrites work_session_transition over 302,
    // which this partial chain lacks, so only the two columns are mirrored.
    await database.query(`alter table public.work_sessions
      add column boot_phase text, add column boot_phase_at timestamptz`);
    // 307 (task progress): the projector selects `internal.task_progress(e.id)`
    // on task rows, and `entity-read.ts` asks 514's `task_progress_many`. 307 itself rewrites
    // story_summary over 289/295 and adds triggers this partial chain does not
    // need, so — like the styles/mcp shims — only the read's signature is
    // mirrored: a stub returning NULL, which the readers treat as "no figure".
    // DELETE this shim if this suite ever applies the chain through 307.
    await database.query(`set role tm8_graph_owner;
      create or replace function internal.task_progress(p_task_id uuid) returns jsonb
        language sql stable as 'select null::jsonb';
      grant execute on function internal.task_progress(uuid) to tm8_app;
      create or replace function internal.task_progress_many(p_ids uuid[]) returns table (task_id uuid, progress jsonb)
        language sql stable as 'select null::uuid, null::jsonb where false';
      grant execute on function internal.task_progress_many(uuid[]) to tm8_app;
      reset role;`);
  }, 180_000);

  afterAll(async () => {
    await database?.destroy();
  }, 30_000);

  it('backfills legacy assignment time while leaving the unknowable assigner null', async () => {
    const row = (await database.query<{
      assigned_by: string | null;
      assigned_at: Date;
    }>(
      `select assigned_by, assigned_at from public.edges
        where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
      [fixture.memberTaskId, fixture.peerId],
    ))[0]!;
    expect(row.assigned_by).toBeNull();
    expect(row.assigned_at.toISOString()).toBe(legacyCreatedAt.toISOString());
  });

  it('records member and team_member assigners and refreshes provenance on re-assignment', async () => {
    await assign(fixture.memberTaskId, fixture.peerId, fixture.memberId, 'assignment-member');
    await assign(fixture.teammateTaskId, fixture.peerId, fixture.teammateId, 'assignment-teammate');
    await assign(fixture.doneTaskId, fixture.peerId, fixture.memberId, 'assignment-done');
    await assign(fixture.otherAssigneeTaskId, fixture.teammateId, fixture.memberId, 'assignment-other-assignee');
    await assign(fixture.reassignedTaskId, fixture.peerId, fixture.memberId, 'assignment-before-reassign');

    const before = (await database.query<{ assigned_at: Date }>(
      `select assigned_at from public.edges
        where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
      [fixture.reassignedTaskId, fixture.peerId],
    ))[0]!;
    await assign(fixture.reassignedTaskId, fixture.peerId, fixture.teammateId, 'assignment-after-reassign');

    const rows = await database.query<{
      src_id: string;
      assigned_by: string | null;
      assigned_at: Date;
      refreshed: boolean;
    }>(
      `select src_id, assigned_by, assigned_at,
              assigned_at > $3::timestamptz refreshed
         from public.edges
        where src_id = any($1::uuid[]) and dst_id = $2 and type = 'assigned_to'
        order by src_id`,
      [
        [fixture.memberTaskId, fixture.teammateTaskId, fixture.reassignedTaskId],
        fixture.peerId,
        before.assigned_at,
      ],
    );
    expect(new Map(rows.map((row) => [row.src_id, row.assigned_by]))).toEqual(new Map([
      [fixture.memberTaskId, fixture.memberId],
      [fixture.teammateTaskId, fixture.teammateId],
      [fixture.reassignedTaskId, fixture.teammateId],
    ]));
    expect(rows.every((row) => row.assigned_at instanceof Date)).toBe(true);
    expect(rows.find((row) => row.src_id === fixture.reassignedTaskId)?.refreshed).toBe(true);
  });

  it('publishes assignments without changing assignees on both summary projection arms', async () => {
    const { read, projected } = await asApp(async (q) => {
      const read = await loadEntitySummariesByIds(
        q,
        [fixture.memberTaskId, fixture.teammateTaskId],
        IDENTITY,
      );
      const projected = await new PgEntityProjector().entitySummaries(
        q,
        [fixture.memberTaskId, fixture.teammateTaskId],
      );
      return { read, projected };
    });

    for (const summaries of [new Map(read.map((item) => [item.id, item])), projected]) {
      const memberState = summaries.get(fixture.memberTaskId)?.state;
      expect(memberState).toMatchObject({
        kind: 'task',
        assignees: [{ id: fixture.peerId, displayName: 'Assignment peer' }],
        assignments: [{
          assignee: { id: fixture.peerId, displayName: 'Assignment peer' },
          assignedBy: { id: fixture.memberId, kind: 'member', displayName: 'Assignment owner' },
        }],
      });
      expect(memberState?.kind === 'task' ? memberState.assignments?.[0]?.assignedAt : null)
        .toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);

      expect(summaries.get(fixture.teammateTaskId)?.state).toMatchObject({
        kind: 'task',
        assignees: [{ id: fixture.peerId }],
        assignments: [{
          assignee: { id: fixture.peerId },
          assignedBy: { id: fixture.teammateId, kind: 'team_member', displayName: 'Assignment agent' },
        }],
      });
    }
  });

  it('filters by current assigner and ANDs assignedByIds with status and assignee', async () => {
    const query = (filters: NonNullable<CollectionQuery['filters']>): CollectionQuery => ({
      spaceId: fixture.spaceId,
      kinds: ['task'],
      filters,
      sort: 'position',
      limit: 20,
    });

    const memberAnd = await asApp((q) => queryCollection(q, query({
      assignedByIds: [fixture.memberId],
      status: ['open'],
      assigneeIds: [fixture.peerId],
    }), IDENTITY));
    expect(memberAnd.page.items.map((item) => item.id)).toEqual([fixture.memberTaskId]);

    const teammate = await asApp((q) => queryCollection(q, query({
      assignedByIds: [fixture.teammateId],
    }), IDENTITY));
    expect(teammate.page.items.map((item) => item.id)).toEqual([
      fixture.teammateTaskId,
      fixture.reassignedTaskId,
    ]);

  });

  it('removes provenance with the assignment edge', async () => {
    await asApp(async (_q, client) => {
      const edge = (await client.query<{ id: string }>(
        `select id from public.edges
          where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
        [fixture.teammateTaskId, fixture.peerId],
      )).rows[0]!;
      await client.query(
        `select public.delete_edge($1, $2, $3)`,
        [edge.id, fixture.teammateId, 'assignment-delete'],
      );
    });

    expect(await database.query(
      `select assigned_by, assigned_at from public.edges
        where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
      [fixture.teammateTaskId, fixture.peerId],
    )).toEqual([]);

    const summary = await asApp(async (q) => (
      await loadEntitySummariesByIds(q, [fixture.teammateTaskId], IDENTITY)
    )[0]!);
    expect(summary.state).toMatchObject({ kind: 'task', assignees: [], assignments: [] });

    const filtered = await asApp((q) => queryCollection(q, {
      spaceId: fixture.spaceId,
      kinds: ['task'],
      filters: { assignedByIds: [fixture.teammateId], assigneeIds: [fixture.peerId] },
      sort: 'position',
      limit: 20,
    }, IDENTITY));
    expect(filtered.page.items.map((item) => item.id)).toEqual([fixture.reassignedTaskId]);
  });

  it('refreshes provenance through execution_spawn without rewriting the existing assignment', async () => {
    const before = (await database.query<{ assigned_at: Date }>(
      `select assigned_at from public.edges
        where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
      [fixture.otherAssigneeTaskId, fixture.teammateId],
    ))[0]!;

    await asApp(async (_q, client) => {
      await client.query(
        `select public.execution_spawn(
           p_space_id => $1,
           p_team_member_id => $2,
           p_task_ids => array[$3]::uuid[],
           p_mode => 'worker',
           p_actor_id => $2,
           p_client_mutation_id => $4
         )`,
        [fixture.spaceId, fixture.teammateId, fixture.otherAssigneeTaskId, 'assignment-spawn-reassign'],
      );
    });

    const after = (await database.query<{
      created_by: string;
      assigned_by: string | null;
      assigned_at: Date;
      props: Record<string, unknown>;
    }>(
      `select created_by, assigned_by, assigned_at, props from public.edges
        where src_id = $1 and dst_id = $2 and type = 'assigned_to'`,
      [fixture.otherAssigneeTaskId, fixture.teammateId],
    ))[0]!;
    expect(after).toMatchObject({
      created_by: fixture.memberId,
      assigned_by: fixture.teammateId,
      props: {},
    });
    expect(after.assigned_at.getTime()).toBeGreaterThan(before.assigned_at.getTime());
  });
});
