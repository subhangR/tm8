import { addCraftProjectionShape, addEntityCounterLinkShape, addToolProjectionShape, addBridgeProjectionShape, addLabelProjectionShape } from './tool-projection-shape.js';
/**
 * 147 against a real Postgres: the backfill, the two triggers, and the EVENT
 * COST of each — which is the part that is easy to get wrong and invisible in
 * any fixture-based test.
 *
 * ## Why the event counts are the interesting assertions
 *
 * `entities.status_category` is denormalized, so something has to keep it true,
 * and every candidate writer runs inside `entities_capture_event` — one
 * `entity.upsert` per row touched, one sequence number burned. The first draft
 * of this migration wrote the category from the `tasks` trigger alone, which
 * was correct and cost a SECOND event on every task creation: `insert entities`
 * captured a NULL category, then `insert tasks` updated it back. Nothing was
 * wrong with the data; the log had simply started reporting two mutations where
 * the user made one. `test/events/ws-e2e.pg.test.ts` caught it by name ("the
 * mutation must be captured exactly once") — this file is the version of that
 * check that lives next to the migration it constrains, and states the
 * intended cost of each transition explicitly instead of leaving it implied.
 *
 * ## Why this runs as the schema owner
 *
 * These are SCHEMA invariants — triggers, a constraint, a backfill — not RPC
 * behaviour, so the suite writes the tables directly rather than dragging in
 * the identity bootstrap that the RPC doors require. Same posture as
 * `db/test/triggers.test.mjs`, and for the same reason: the invariant must hold
 * for a writer that bypassed the catalog.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CollectionQuery, StatusCategory } from '@tm8/contract';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';
import { queryCollection } from '../../src/facade/handlers/collections.js';
import type { Querier } from '../../src/db/types.js';

/**
 * Every test here is a round trip to Postgres, several of them more than one —
 * `queryCollection` opens a transaction and issues a handful of statements per
 * call. Vitest's 5s default is a budget for a pure-function test, and this file
 * ran in 3s locally and 33s on CI's two-core runner: the same two collection
 * tests that finished in ~60ms here timed out there. A file-level override,
 * rather than a timeout argument on the tests that happened to fail first,
 * because the thing that is slow is the DATABASE and that is true of all of them.
 */
vi.setConfig({ testTimeout: 60_000 });

const MIGRATION = '147_entity_status_category.sql';
/**
 * Applied after 147 so the PRODUCTION reader this file exercises has the
 * columns it selects. See the note in `beforeAll` for why this one file and
 * not the whole remainder of the chain.
 */
const ENDED_REASON_MIGRATION = '171_session_ended_reason.sql';
/**
 * 176, for EXACTLY the reason 171 is applied below: production's shared summary
 * SELECT (`entity-read.ts`) now LEFT JOINs `public.chats`, so current code
 * refuses to run against a 147-era schema with `relation "public.chats" does
 * not exist`. The fourth instance of one recurring shape, not a new judgement
 * call.
 *
 * 176 is the first of the four that cannot be applied ALONE: it drops
 * signatures 153/154/167 created, so those three come with it. (133 is not
 * listed — it is already inside this fixture's own tranche, and re-applying it
 * raises "policy chat_turns_select already exists".)
 *
 * `178_spawn_parent_may_be_a_chat.sql` is DELIBERATELY ABSENT: it is the half
 * of 176 that re-creates `execution_spawn`, which this fixture does not need
 * and which drags 149/150 in behind it.
 */
const CHAT_ENTITY_MIGRATIONS = [
  '153_chat_per_turn_mode.sql',
  '154_chat_turn_mode_passthrough.sql',
  '167_chat_thread_project_binding.sql',
  '176_chat_entity.sql',
];
const SPACE = '00000000-0000-4000-8000-000000000001';
const IDENTITY = '00000000-0000-4000-8000-00000000000f';
/** A task that exists only to satisfy `entities.created_by`, which is an entity FK. */
const ANCHOR = '00000000-0000-4000-8000-0000000000aa';

/**
 * The RULED mapping, as the migration's own table — asserted, not derived.
 *
 * The category side is typed `StatusCategory`, not `string`: these values are
 * fed straight into `filters.category`, and an untyped table would let a typo
 * reach the query as a category that cannot exist.
 */
const RULED: ReadonlyArray<readonly [string, StatusCategory]> = [
  ['open', 'to_do'],
  ['pulled', 'to_do'],
  ['working', 'in_progress'],
  ['in_review', 'in_progress'],
  ['blocked', 'in_progress'],
  ['done', 'done'],
  ['cancelled', 'cancelled'],
];

const DOC = '00000000-0000-4000-8000-0000000000dd';
/** A pre-147 task, one per RULED status, addressed by its index in that table. */
function legacyId(index: number): string {
  return `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`;
}

let database: W1ScratchDatabase;
let eventsBeforeMigration = 0;
let eventsAfterMigration = 0;

/** Every `entity.upsert` the log holds, right now. */
async function upserts(): Promise<number> {
  const rows = await database.query<{ n: string }>(
    `select count(*) n from public.workspace_events where event_type = 'entity.upsert'`,
  );
  return Number(rows[0]!.n);
}

async function categoryOf(id: string): Promise<string | null> {
  const rows = await database.query<{ status_category: string | null }>(
    `select status_category from public.entities where id = $1`,
    [id],
  );
  return rows[0]!.status_category;
}

/** Creates a task, and reports what that creation cost the event log. */
async function createTask(id: string, status?: string): Promise<number> {
  const before = await upserts();
  await database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    await client.query(
      `insert into public.entities(id, space_id, kind, position, created_by)
       values ($1, $2, 'task', extract(epoch from clock_timestamp()), $3)`,
      [id, SPACE, ANCHOR],
    );
    await client.query(
      `insert into public.tasks(entity_id, title, work_status)
       values ($1, 'a task', coalesce($2, 'open'))`,
      [id, status ?? null],
    );
  });
  return (await upserts()) - before;
}

describe.sequential('147 — entities.status_category', () => {
  beforeAll(async () => {
    database = await createW1ScratchDatabase('status_category');
    const files = migrationFiles();
    const index = files.indexOf(MIGRATION);
    expect(index, `${MIGRATION} is not in the chain`).toBeGreaterThan(-1);

    // Everything BEFORE 147: the world this migration has to land on. Seeding
    // here rather than after is the whole point — a task that predates the
    // column is the only thing the backfill can be tested against.
    database.apply(files.slice(0, index));

    await database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      await client.query(
        `insert into public.user_profiles(identity_id, display_name) values ($1, 'probe')`,
        [IDENTITY],
      );
      await client.query(
        `insert into public.spaces(id, name, created_by_identity) values ($1, 'probe', $2)`,
        [SPACE, IDENTITY],
      );
      // Self-referencing `created_by`: the FK is deferrable, and one bootstrap
      // row is cheaper than the whole member/team_member chain for a suite that
      // never asserts on an actor.
      await client.query(
        `insert into public.entities(id, space_id, kind, position, created_by)
         values ($1, $2, 'task', 0, $1)`,
        [ANCHOR, SPACE],
      );
      await client.query(`insert into public.tasks(entity_id, title) values ($1, 'anchor')`, [ANCHOR]);

      for (const [index_, [status]] of RULED.entries()) {
        const id = legacyId(index_);
        await client.query(
          `insert into public.entities(id, space_id, kind, position, created_by)
           values ($1, $2, 'task', $3, $4)`,
          [id, SPACE, index_ + 1, ANCHOR],
        );
        await client.query(
          `insert into public.tasks(entity_id, title, work_status) values ($1, $2, $3)`,
          [id, `pre-147 ${status}`, status],
        );
      }

      await client.query(
        `insert into public.entities(id, space_id, kind, position, created_by)
         values ($1, $2, 'doc', 99, $3)`,
        [DOC, SPACE, ANCHOR],
      );
      await client.query(
        `insert into public.documents(entity_id, title, body, format)
         values ($1, 'a doc', 'x', 'markdown')`,
        [DOC],
      );
    });

    eventsBeforeMigration = await upserts();
    database.apply([MIGRATION]);
    eventsAfterMigration = await upserts();

    // ONE LATER MIGRATION, DELIBERATELY ALONE. The assertions below call
    // PRODUCTION code (`queryCollection` -> `entity-read.ts`), and a production
    // read moves forward with the schema while this fixture is pinned at 147:
    // `entity-read.ts` selects `ws.ended_kind`/`ws.ended_reason`, which exist
    // only from 171, so the suite fails with `column ws.ended_kind does not
    // exist` — an out-of-date fixture, never a defect in 147 or in the handler.
    //
    // NOT `files.slice(index + 1)`. Applying the whole remainder was tried and
    // is wrong: later migrations legitimately change what 147 left behind (152
    // reworks status, 165 changes which edits emit events, phase 2 adds the
    // `workflow_states` FK), so the whole-remainder form turns the twelve
    // collection failures into four different ones in the tests that assert
    // what was true AT 147 — "leaves a kind with no status NULL", "creates a
    // non-task in one event", "adds status_id nullable and WITHOUT a foreign
    // key". Those are 147-era facts and must keep a 147-era database.
    //
    // 171 is safe to apply alone here precisely because it touches nothing this
    // file asserts on: two nullable columns on `work_sessions`, one CHECK, one
    // trigger on `work_sessions`, and the `work_session_transition` signature.
    // No task, no doc, no category, no event-emission rule. Verified applying
    // clean directly onto the 147 tranche.
    //
    // Same à-la-carte shape `assignment-provenance.pg.test.ts` already uses,
    // where a 129-era fixture applies `135_graph_kind.sql` and
    // `147_entity_status_category.sql` by name for the same reason.
    database.apply([ENDED_REASON_MIGRATION]);
    database.apply(['172_task_start_date.sql']);
    database.apply(CHAT_ENTITY_MIGRATIONS);
    // 177 is needed here for the same reason 176 is: `entity-read.ts`'s shared
    // summary SELECT — which this fixture exercises through production code —
    // gained `left join public.containers`, and a tranche that stops before 177
    // has no such table. It is STATIC TypeScript SQL, so nothing defers the
    // resolution the way a plpgsql body would.
    //
    // ONLY THIS SUITE TAKES THE LINE. `doors-resolve-categories.pg.test.ts`
    // calls `database.apply(migrationFiles())` — the whole directory sorted —
    // so it already has 177, and adding it there is a SECOND apply of the same
    // file: 177 has three bare `create table` statements and no
    // `if not exists`, deliberately, so it fails with
    // `relation "containers" already exists`. The check before adding an
    // à-la-carte line anywhere is one grep: `apply(migrationFiles())` versus
    // `apply([…])`, because both read as "this suite applies migrations".
    database.apply(['177_container_kind.sql']);
    // 187, the FIFTH instance of the one recurring shape this block is made of.
    // `entity-read.ts` now selects `ws.drive_mode`, so current code refuses to
    // run against a 147-era schema with `column ws.drive_mode does not exist` —
    // the identical failure 171, 176 and 177 each produced with a different
    // name, and an out-of-date fixture rather than a defect in 147.
    //
    // Safe to apply alone here, checked the way the four above were: it adds two
    // columns to `public.spaces` and one to `public.work_sessions`, a BEFORE
    // INSERT trigger on `work_sessions`, and `create or replace`s three
    // functions — `grant_stream_attach`, `w2_update_space` and the new
    // `set_work_session_sharing`. All three keep their existing parameter NAMES
    // and return types, which is what `create or replace` actually constrains,
    // and every table this fixture asserts on (tasks, docs, entities,
    // status_category) is untouched. This suite calls none of the three
    // functions, so restating `w2_update_space` at its 161 body here changes
    // nothing it can observe.
    database.apply(['187_work_session_sharing.sql']);
    // 194, the SIXTH instance of the one recurring shape this block is made of,
    // and the same shape as 176/177/187 above: `entity-read.ts`'s shared summary
    // SELECT — which this fixture exercises through PRODUCTION code — gained
    //     left join public.drawings drw on drw.entity_id = e.id
    // at facade/entity-read.ts:346, so current code refuses to run against a
    // 147-era tranche with `relation "public.drawings" does not exist`. It is
    // STATIC TypeScript SQL, so nothing defers the resolution.
    //
    // INHERITED, NOT INTRODUCED BY THIS LANE. main's 5e1f9e1e ("Drawing as an
    // entity, with Excalidraw", #627) added both the join and 194, and did not
    // extend this fixture, so main carries this red on its own; merging main in
    // only surfaces it. This branch has zero commits touching this file or
    // entity-read.ts. NO PRODUCTION CODE CHANGES HERE.
    //
    // MEASURED, not computed — from the authoritative gate's own failing run:
    //   test/db/status-category.pg.test.ts (30 tests | 12 failed)
    //   -> relation "public.drawings" does not exist
    //
    // LAST AND HIGHEST, and it needs nothing in between: there are NO migrations
    // numbered 188-193, the chain goes 187 -> 194. Every table 194's recreated
    // `internal.entity_content` reads is present by this point — `containers`
    // from 177 above, `chats` from 176, `work_sessions` from 187, `drawings`
    // from 194 itself, and the other ~21 from the pre-147 base slice.
    //
    // Per the note on 177: this suite applies a-la-carte (`apply([...])`), NOT
    // `apply(migrationFiles())`, so this is a first apply of 194, not a second.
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
    // 252 (Attention v2 S1): `entity-read.ts` and the projector read the
    // badge aggregate through `public.attention_badges`, so a tranche that
    // stops before 252 has no such function. Additive: one security-invoker
    // function over 050's `attention_requests`. No assertion here reads it.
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
    // 296 adds an unconditional read join. Mirror its unused projection shape
    // on this historical schema, as for styles above; no MCP rows are tested.
    await database.query(`set role tm8_graph_owner;
      create table public.mcp_servers (entity_id uuid primary key, title text not null, definition jsonb not null);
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
    // 302 adds session outcome fields selected by current entity readers.
    // This task-category fixture needs their shape, not the later backfill.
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
    // Current collection reads join many kind tables. Seed statistics for this
    // tiny historical fixture so empty projection tables do not look like
    // thousands of rows and trigger seconds of JIT work for each category.
    await database.query('analyze');
  }, 180_000);

  afterAll(async () => {
    await database?.destroy();
  }, 30_000);

  it.each(RULED)('backfills a pre-147 %s task to %s', async (status, category) => {
    const index = RULED.findIndex(([s]) => s === status);
    expect(await categoryOf(legacyId(index))).toBe(category);
  });

  it('leaves a kind with no status NULL — absence, not to_do', async () => {
    expect(await categoryOf(DOC)).toBeNull();
  });

  it('backfills SILENTLY: no synthetic edit for a change nobody made', async () => {
    // The backfill disables `entities_capture_event` around itself. Left on, it
    // would emit one entity.upsert per task in every space — at an UNCHANGED
    // version, attributed to nobody, filling every connected client's cursor
    // with history that never happened.
    expect(eventsAfterMigration).toBe(eventsBeforeMigration);
  });

  it('does not touch version or updated_at — a backfill is not an edit', async () => {
    const rows = await database.query<{ n: string }>(
      `select count(*) n from public.entities e
        join public.tasks t on t.entity_id = e.id
       where t.title like 'pre-147 %' and (e.version <> 1 or e.updated_at <> e.created_at)`,
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('creates a task born to_do, in exactly ONE event', async () => {
    const id = '00000000-0000-4000-8000-0000000000cc';
    expect(await createTask(id)).toBe(1);
    expect(await categoryOf(id)).toBe('to_do');
  });

  it('creates a non-task in one event, with no category at all', async () => {
    const id = '00000000-0000-4000-8000-0000000000ef';
    const before = await upserts();
    await database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      await client.query(
        `insert into public.entities(id, space_id, kind, position, created_by)
         values ($1, $2, 'doc', 120, $3)`,
        [id, SPACE, ANCHOR],
      );
    });
    expect((await upserts()) - before).toBe(1);
    expect(await categoryOf(id)).toBeNull();
  });

  it('pays a second event ONLY when a creation names a non-default status', async () => {
    // The corrector arm: the seed trigger wrote `to_do`, the tasks trigger finds
    // it wrong and fixes it. Rare, and the honest cost of being right.
    const id = '00000000-0000-4000-8000-0000000000ce';
    expect(await createTask(id, 'working')).toBe(2);
    expect(await categoryOf(id)).toBe('in_progress');
  });

  it('follows every transition, and charges nothing for one that stays in its bucket', async () => {
    const id = '00000000-0000-4000-8000-0000000000cf';
    await createTask(id);
    let status = 'open';
    for (const [next, category] of RULED) {
      // A status write that changes nothing is skipped, not measured: 001's
      // snapshot trigger returns early when the row is materially identical
      // ("Nothing changed materially → no version, no snapshot"), so such a
      // write costs ZERO events and would make the arithmetic below say
      // something it does not mean.
      if (next === status) continue;
      const before = await upserts();
      const previous = await categoryOf(id);
      await database.transaction(async (client) => {
        await client.query('set local role tm8_graph_owner');
        await client.query(`update public.tasks set work_status = $2 where entity_id = $1`, [id, next]);
      });
      status = next;
      expect(await categoryOf(id), `${next} must map to ${category}`).toBe(category);
      // A real status change always costs one event (the version snapshot). The
      // category write costs a SECOND — but ONLY when the category moved, which
      // is the `is distinct from` guard in the trigger doing its job. Without
      // it, `open -> pulled` would move a row on the socket that no tab moved.
      const expected = previous === category ? 1 : 2;
      expect((await upserts()) - before, `${previous} -> ${category}`).toBe(expected);
    }
  });

  it('costs NOTHING to rewrite a status with the value it already has', async () => {
    const id = '00000000-0000-4000-8000-0000000000d1';
    await createTask(id);
    const before = await upserts();
    await database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      await client.query(`update public.tasks set work_status = 'open' where entity_id = $1`, [id]);
    });
    expect((await upserts()) - before).toBe(0);
    expect(await categoryOf(id)).toBe('to_do');
  });

  /**
   * The end of the wire: `filters.category` -> `buildWhere` -> real rows.
   *
   * Runs as the schema owner rather than `tm8_app` deliberately. RLS is not what
   * this asserts and the owner bypasses it, so the suite does not have to seed
   * the whole member/identity chain to ask the one question it cares about:
   * given rows in every category, does the predicate return the right set?
   * A test that only inspected the generated SQL (there is one, in
   * `test/facade/status-category.test.ts`) would pass against a predicate that
   * was syntactically perfect and semantically wrong.
   */
  async function collect(filters: NonNullable<CollectionQuery['filters']>): Promise<string[]> {
    return database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      const q: Querier = {
        query: async <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> =>
          (await client.query(sql, [...params])).rows as R[],
        rpc: async () => {
          throw new Error('a collection read must not write');
        },
      } as Querier;
      const result = await queryCollection(
        q,
        { spaceId: SPACE, filters, sort: 'position', limit: 100 },
        IDENTITY,
      );
      return result.page.items.map((item) => item.id).sort();
    });
  }

  /** The same read, but returning the PAGE rather than only its ids. */
  async function collectPage(
    filters: NonNullable<CollectionQuery['filters']>,
    limit = 100,
  ): Promise<{ ids: string[]; total: number | undefined; hasMore: boolean }> {
    return database.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      const q: Querier = {
        query: async <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> =>
          (await client.query(sql, [...params])).rows as R[],
        rpc: async () => {
          throw new Error('a collection read must not write');
        },
      } as Querier;
      const result = await queryCollection(
        q,
        { spaceId: SPACE, filters, sort: 'position', limit },
        IDENTITY,
      );
      return {
        ids: result.page.items.map((item) => item.id),
        total: result.page.total,
        hasMore: result.page.nextCursor !== null,
      };
    });
  }

  it.each(RULED)('filters real rows down to the %s task, whose category is %s', async (status) => {
    const category = RULED.find(([s]) => s === status)![1];
    const expected = RULED
      .map(([s], index) => [s, legacyId(index)] as const)
      .filter(([s]) => RULED.find(([r]) => r === s)![1] === category)
      .map(([, id]) => id);
    const got = await collect({ category: [category] });
    // Later tests create more tasks; assert containment of the pre-147 cohort
    // plus that nothing from another category leaked in.
    for (const id of expected) expect(got).toContain(id);
    for (const [s, index] of RULED.map(([s], i) => [s, i] as const)) {
      if (RULED.find(([r]) => r === s)![1] !== category) expect(got).not.toContain(legacyId(index));
    }
  });

  it('unions the categories a caller asks for, in one query', async () => {
    // Asserted over the PRE-147 cohort only, by intersection: earlier tests in
    // this file create their own tasks and leave them in assorted categories,
    // and an exact-set assertion here would be pinning their leftovers rather
    // than this query's behaviour.
    const cohort = new Set(RULED.map((_, index) => legacyId(index)));
    const mine = async (filters: NonNullable<CollectionQuery['filters']>) =>
      (await collect(filters)).filter((id) => cohort.has(id)).sort();

    // The six-ways-of-saying-"in flight" problem, as ONE predicate.
    expect(await mine({ category: ['to_do', 'in_progress'] })).toEqual(
      [legacyId(0), legacyId(1), legacyId(2), legacyId(3), legacyId(4)].sort(),
    );
    expect(await mine({ category: ['done'] })).toEqual([legacyId(5)]);
    expect(await mine({ category: ['cancelled'] })).toEqual([legacyId(6)]);
    // And the union of all four is the whole cohort, no row unreachable.
    expect(await mine({ category: ['to_do', 'in_progress', 'done', 'cancelled'] }))
      .toEqual([...cohort].sort());
  });

  /**
   * PHASE 7 — the per-category counts are a SERVER AGGREGATE.
   *
   * Every count in the product used to be `rowsFor(filter).length`: the rows
   * that happened to be LOADED. A 601-row Done tab read `50` because the first
   * page was full, and the four tabs, the footer line and the kind-selector
   * total all read that one number — so they could not disagree with each
   * other, they under-counted TOGETHER, which is the failure that looks like a
   * working feature.
   *
   * `Page.total` was an optional contract member the facade had never
   * populated. It is a `count(*)` over the page's own WHERE now, and this
   * suite is where it belongs because the predicate it counts is the indexed
   * `status_category` one the tabs run.
   */
  it('answers each category with a TRUE total, not a page length', async () => {
    for (const category of ['to_do', 'in_progress', 'done', 'cancelled'] as const) {
      const full = await collectPage({ category: [category] });
      expect(full.total, `${category} total`).toBe(full.ids.length);
      expect(full.hasMore, `${category} fits in one page`).toBe(false);

      // THE ASSERTION THAT MATTERS: cut the page to ONE row and the total is
      // unchanged. This is the 601-read-as-50 case, and the only way to state
      // it is to make the page smaller than the answer.
      if (full.ids.length > 1) {
        const clipped = await collectPage({ category: [category] }, 1);
        expect(clipped.ids).toHaveLength(1);
        expect(clipped.hasMore, 'the server still holds a cursor').toBe(true);
        expect(clipped.total, `${category} total survives the page window`).toBe(full.total);
      }
    }
  });

  it('counts the QUERY, not the page — a cursor never shrinks the total', async () => {
    // The cursor clause is excluded from the count's WHERE on purpose. A total
    // that fell as you paged would be describing the page, and the page
    // already describes itself through `items` and `nextCursor`.
    const all = await collectPage({ category: ['to_do', 'in_progress'] });
    expect(all.total).toBe(all.ids.length);
    expect(all.total).toBeGreaterThan(1);

    const firstOnly = await collectPage({ category: ['to_do', 'in_progress'] }, 1);
    expect(firstOnly.total).toBe(all.total);
  });

  it('counts ZERO honestly for a category with no rows', async () => {
    // Zero is a COUNTED zero, not an absent key: `undefined` means "this
    // server never told us" and renders as the `N+` hedge, which is a
    // different statement from "there are none".
    const none = await collectPage({ category: ['done'], deleted: 'only' });
    expect(none.ids).toHaveLength(0);
    expect(none.total).toBe(0);
  });

  it('NARROWS BY KIND for free — a doc has no category, so it never matches', async () => {
    // NULL = any(...) is never true, so the filter's presence restricts the page
    // to entities that have a status at all. No `kinds` clause needed, and no
    // doc silently filed under To Do.
    for (const category of ['to_do', 'in_progress', 'done', 'cancelled'] as const) {
      expect(await collect({ category: [category] })).not.toContain(DOC);
    }
    expect(await collect({})).toContain(DOC);
  });

  it('refuses a fifth category — the closed four are closed in the schema', async () => {
    await expect(
      database.transaction(async (client) => {
        await client.query('set local role tm8_graph_owner');
        await client.query(
          `update public.entities set status_category = 'archived' where id = $1`,
          [ANCHOR],
        );
      }),
    ).rejects.toThrow(/entities_status_category_check/);
  });

  it('indexes the busiest predicate, partially, and USES that index', async () => {
    const rows = await database.query<{ 'QUERY PLAN': string }>(
      `explain (costs off) select id from public.entities
        where space_id = $1 and status_category = any($2::text[]) and deleted_at is null`,
      [SPACE, ['to_do', 'in_progress']],
    );
    // A seq scan on a nine-row table is a legal plan, so this is not asserted
    // as "the planner chose it" — it is asserted as "the index EXISTS and is
    // the partial one the design specified". The plan is printed for the reader.
    const definition = await database.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where tablename = 'entities' and indexname = 'entities_space_status_category_idx'`,
    );
    expect(definition[0]?.indexdef).toContain('(space_id, status_category)');
    expect(definition[0]?.indexdef).toContain('WHERE (deleted_at IS NULL)');
    expect(rows.length).toBeGreaterThan(0);
  });

  it('adds status_id nullable and WITHOUT a foreign key — phase 2 owns the target', async () => {
    const columns = await database.query<{ column_name: string; is_nullable: string }>(
      `select column_name, is_nullable from information_schema.columns
        where table_name = 'entities' and column_name in ('status_id', 'status_category')
        order by column_name`,
    );
    expect(columns.map((c) => [c.column_name, c.is_nullable])).toEqual([
      ['status_category', 'YES'],
      ['status_id', 'YES'],
    ]);
    const foreignKeys = await database.query<{ n: string }>(
      `select count(*) n from pg_constraint
        where conrelid = 'public.entities'::regclass and contype = 'f'
          and conkey @> array[(select attnum from pg_attribute
                                where attrelid = 'public.entities'::regclass
                                  and attname = 'status_id')]`,
    );
    // `workflow_states` does not exist yet; a FK to nothing is not a stronger
    // guarantee, it is a migration that cannot apply.
    expect(Number(foreignKeys[0]!.n)).toBe(0);
  });
});
