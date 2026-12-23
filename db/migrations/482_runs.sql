-- =============================================================================
-- 482  THE RECORD OF A RUN: the approved build plan of a product (470) as a story
--      with tasks, every try of an agent on one of them, and a log.
--
-- A person presses Start. The server reads the approved plan, judges it and words
-- the tasks; `start_run` writes the story, the tasks and the run in one
-- transaction, or nothing. No AI makes them. The job that starts agents for them
-- has its doors in 483. `RunFacts` in the contract (run/types.ts) is what
-- `read_run` answers: the job decides on it, and the screen shows it.
--
-- WHAT WAS APPROVED. A run names the answer to approval 3 that its tasks were made
-- from. The words come from the version that was approved, which 471 keeps.
--
-- WHO MAY. A person of the space starts a run, in their own name: 472's check, and
-- there is no actor argument. Its agents work for that person. Whoever reads the
-- story reads the run. No role writes these tables: every write goes through a
-- door.
--
-- THE ORDER OF THE TASKS IS KEPT BY THE RUN. The `depends_on` edges only show it,
-- so they are soft. A hard one raises "Blocked by" (266) as soon as an agent
-- works on a task that waits.
--
-- ONE ORDER OF LOCKS for every door of a run: the run's row; the craft (470's
-- `craft_lock`, then its row in `product_crafts`); the entities it names or
-- changes, by id; and last, before the first write, the space's event row.
--
-- SHARED-OBJECT NOTICE: section 1 changes one line of internal.guard_w1_edge
-- (308), as it stands in the database.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. An edge to a project locks the space's row, so that nobody unlinks the
--    project meanwhile. `for update` also shut out everybody who makes something
--    in the space: a new entity names the space, and then waits for the event row,
--    which the writer of the edge has. One of the two ended with an error. A start
--    of a run writes such an edge for each of its tasks. This lock still keeps out
--    a link, an unlink and a deletion, and nobody else.
-- -----------------------------------------------------------------------------
do $patch$
declare
  old_text constant text := 'perform 1 from public.spaces where id = new.space_id for update;';
  src text := pg_get_functiondef('internal.guard_w1_edge()'::regprocedure);
begin
  if position(old_text in src) = 0 then
    raise exception '482: internal.guard_w1_edge no longer has the line this migration changes';
  end if;
  execute replace(src, old_text, 'perform 1 from public.spaces where id = new.space_id for no key update;');
end
$patch$;

-- -----------------------------------------------------------------------------
-- 2. The tables.
-- -----------------------------------------------------------------------------
create table public.runs (
  story_id    uuid primary key references public.stories(entity_id) on delete cascade,
  craft_id    uuid not null references public.product_crafts(craft_id) on delete cascade,
  number      integer not null check (number > 0),
  -- watch: what the job would do is written down, and nothing is done.
  mode        text not null check (mode in ('watch', 'act')),
  state       text not null default 'running' check (state in ('running', 'paused', 'stopped', 'finished')),
  state_at    timestamptz not null default clock_timestamp(),
  state_by    uuid references public.members(entity_id) on delete set null,
  -- Whom its agents work for: who last pressed Start or Resume. Null when they are gone.
  person_id   uuid references public.members(entity_id) on delete set null,
  -- The answer to approval 3 that its tasks were made from.
  approval_id uuid not null references public.craft_approvals(id) on delete cascade,
  project_id  uuid not null references public.projects(id),
  base_ref    text,
  agents      smallint not null check (agents between 1 and 12),
  tries       smallint not null check (tries between 1 and 5),
  hours       smallint not null check (hours between 1 and 8),
  -- The "done means" lines a person took on: [{"task": key, "says": text}].
  yours       jsonb not null default '[]' check (jsonb_typeof(yours) = 'array'),
  created_at  timestamptz not null default now(),
  unique (craft_id, number)
);
create unique index runs_one_open_idx on public.runs(craft_id) where state in ('running', 'paused');

create table public.run_tasks (
  id          uuid primary key default internal.new_id(),
  run_id      uuid not null references public.runs(story_id) on delete cascade,
  key         text not null,
  -- The task as it was approved: the contract's RunPlanTask.
  plan        jsonb not null,
  task_id     uuid not null unique references public.tasks(entity_id) on delete cascade,
  owner_id    uuid not null references public.entities(id) on delete cascade,
  -- The plan no longer has it.
  dropped_at  timestamptz,
  -- A person said: try again.
  extra_tries smallint not null default 0,
  again_at    timestamptz,
  again_by    uuid references public.members(entity_id) on delete set null,
  again_note  text check (char_length(again_note) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create unique index run_tasks_key_idx on public.run_tasks(run_id, key) where dropped_at is null;

create table public.run_tries (
  id           uuid primary key default internal.new_id(),
  run_task_id  uuid not null references public.run_tasks(id) on delete cascade,
  run_id       uuid not null references public.runs(story_id) on delete cascade,
  n            smallint not null,
  -- `work_sessions.node_id`: the server whose place it takes.
  node_id      text not null,
  -- In whose name the agent was started: runs.person_id at that moment.
  person_id    uuid references public.members(entity_id) on delete set null,
  -- The run's limit when it began.
  hours        smallint not null,
  session_id   uuid unique references public.work_sessions(entity_id) on delete set null,
  why          text not null,
  started_at   timestamptz not null default clock_timestamp(),
  -- Why the run itself ended or closed the session. A later tick reads here that it was the run.
  ending       text check (ending in ('stop', 'time', 'plan', 'done', 'lost', 'login')),
  ending_at    timestamptz,
  -- How often it was put on the come-back list (480) after its process ended by itself.
  brought_back smallint not null default 0,
  outcome      text check (outcome in ('done', 'handed_over', 'blocked', 'gave_back', 'lost', 'timed_out',
                                       'ended_by_hand', 'no_login', 'replaced', 'not_started')),
  said         text,
  ended_at     timestamptz,
  unique (run_task_id, n),
  check ((outcome is null) = (ended_at is null))
);
-- Never two agents on one task, whatever the job believes.
create unique index run_tries_open_idx on public.run_tries(run_task_id) where outcome is null;
create index run_tries_busy_idx on public.run_tries(node_id) where outcome is null;
create index run_tries_run_idx on public.run_tries(run_id);

create table public.run_log (
  id          bigint generated always as identity primary key,
  run_id      uuid not null references public.runs(story_id) on delete cascade,
  at          timestamptz not null default clock_timestamp(),
  what        text not null check (what in ('start', 'seen', 'settle', 'end', 'tell', 'bring_back', 'ask', 'wait', 'hold',
                                            'started', 'paused', 'resumed', 'stopped', 'limits', 'again', 'finished')),
  run_task_id uuid references public.run_tasks(id) on delete cascade,
  n           smallint,
  session_id  uuid references public.work_sessions(entity_id) on delete set null,
  -- Null: the job.
  by_id       uuid references public.members(entity_id) on delete set null,
  -- False: it only watched.
  acted       boolean not null,
  why         text not null check (char_length(why) between 1 and 1000),
  key         text not null
);
-- One line for one thing, however many ticks see it.
create unique index run_log_once_idx on public.run_log(run_id, key, acted);
create index run_log_newest_idx on public.run_log(run_id, id desc);

-- 472's pair. What the tables it points at do to it is no edit: a session or a member that is deleted leaves its line.
create function internal.run_log_append_only() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  raise exception 'a line in the log of a run is never edited or removed' using errcode = '42501';
end
$$;
create trigger run_log_no_update before update on public.run_log
for each row when (pg_trigger_depth() = 0) execute function internal.run_log_append_only();
create trigger run_log_no_delete before delete on public.run_log
for each row when (pg_trigger_depth() = 0) execute function internal.run_log_append_only();

alter table public.runs enable row level security;
alter table public.run_tasks enable row level security;
alter table public.run_tries enable row level security;
alter table public.run_log enable row level security;

-- 218 §4's shape: readable when the story is.
create policy runs_select on public.runs for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = runs.story_id and readable_entity.deleted_at is null offset 0)));
create policy run_tasks_select on public.run_tasks for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = run_tasks.run_id and readable_entity.deleted_at is null offset 0)));
create policy run_tries_select on public.run_tries for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = run_tries.run_id and readable_entity.deleted_at is null offset 0)));
create policy run_log_select on public.run_log for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = run_log.run_id and readable_entity.deleted_at is null offset 0)));

grant select on public.runs, public.run_tasks, public.run_tries, public.run_log to tm8_app;

comment on table public.runs is
  '482: a product''s build plan being built, by story. Written only by the doors of a run.';
comment on table public.run_tasks is
  '482: the tasks of a run, each with the task of the approved plan it was made from.';
comment on table public.run_tries is
  '482: one agent on one task of a run, and how it ended.';
comment on table public.run_log is
  '482: what the job and people did with a run, or would have done. Only added to, one line for each key.';

reset role;
