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
-- WHAT IS NOT CHECKED HERE. That the tasks say what the approved plan says, only the
-- server knows (packages/server/src/runs/start.ts): it reads the plan and words them.
--
-- SHARED-OBJECT NOTICE: section 1 replaces internal.prevent_edge_cycle (001) and
-- changes one line of internal.guard_w1_edge (308), as it stands in the database.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Two things that every edge goes through, and a start of a run a hundred times.
-- -----------------------------------------------------------------------------

-- An edge to a project locks the space's row, so that nobody unlinks the project meanwhile. `for update` also shut out
-- everybody who makes something in the space: a new entity names the space, and then waits for the event row, which the
-- writer of the edge has. One of the two ended with an error. This lock still keeps out a link, an unlink, a change of
-- the space and its deletion, and nobody else.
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

-- An edge that must not close a circle was compared with every PATH behind it, and in a plan where much depends on much
-- there are more of those than anybody can walk. Now it looks once at everything that can be reached. The answers are
-- the same, and a circle of more than 256 is found too.
create or replace function internal.prevent_edge_cycle() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  if not coalesce((select t.acyclic from public.edge_types t where t.type = new.type), false) then
    return new;
  end if;
  if new.src_id = new.dst_id then
    raise exception 'acyclic edge % cannot target itself', new.type using errcode = '23514';
  end if;
  if exists (
    with recursive reachable(id) as (
      select new.dst_id
      union
      select e.dst_id from reachable r join public.edges e on e.src_id = r.id and e.type = new.type and e.id is distinct from new.id
    )
    select 1 from reachable where id = new.src_id
  ) then
    raise exception 'acyclic edge % would create a cycle', new.type using errcode = '23514';
  end if;
  return new;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. The tables.
-- -----------------------------------------------------------------------------
create table public.runs (
  story_id    uuid primary key references public.stories(entity_id) on delete cascade,
  craft_id    uuid not null references public.product_crafts(craft_id) on delete cascade,
  number      integer not null,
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
create index run_tasks_run_idx on public.run_tasks(run_id);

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
  -- For a test or a review: the commit it judges.
  commit_sha   text,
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

-- What an agent asked a person itself, also when it was answered: `read_run` looks at it every ten seconds.
create index attention_requests_asked_idx on public.attention_requests(source_session_id) where source_session_id is not null and signal_key is null;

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
  why         text not null,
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
revoke all on function internal.run_log_append_only() from public;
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

-- -----------------------------------------------------------------------------
-- 3. What the doors of a run share. None of these checks who is asking, but for the two that say so.
-- -----------------------------------------------------------------------------

-- Who may start or change a run: a person of the space, for themselves. 472's check. Gives their member.
create function internal.run_person(p_space_id uuid) returns uuid
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if not internal.caller_is_person() then
    raise exception 'only a person starts or changes a run, not an agent and not a tool run' using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  perform internal.require_space_member(p_space_id);
  return internal.current_member_id(p_space_id);
end
$$;
revoke all on function internal.run_person(uuid) from public;

-- The server's own job (483): a claim no request can carry (306), and never beside a pinned space.
create function internal.is_run_controller() returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(internal.claim_text('tm8.background_job') = 'runs.controller', false) and internal.claim_text('tm8.session_space_id') is null
$$;
revoke all on function internal.is_run_controller() from public;

-- The state of a run, since when, and by whom. One whose story or craft was deleted while it was open is stopped since
-- then, so that its agents are ended and not left alone. Restored, it goes on.
create function internal.run_state(r public.runs, out state text, out at timestamptz, out by_id uuid)
language sql stable set search_path = public, internal, pg_temp as $$
  select case when gone.at is null then r.state else 'stopped' end, coalesce(gone.at, r.state_at), case when gone.at is null then r.state_by end
    from (select min(e.deleted_at) as at from public.entities e where e.id in (r.story_id, r.craft_id) and r.state in ('running', 'paused')) gone
$$;
revoke all on function internal.run_state(public.runs) from public;

-- The last answer to an approval of a craft, and the build plan in an answer: {role, entityId, version, print} (472).
create function internal.craft_last_answer(p_craft_id uuid, p_approval integer) returns public.craft_approvals
language sql stable set search_path = public, internal, pg_temp as $$
  select a from public.craft_approvals a where a.craft_id = p_craft_id and a.approval = p_approval order by a.decided_at desc, a.id desc limit 1
$$;
revoke all on function internal.craft_last_answer(uuid, integer) from public;
create function internal.answered_plan(a public.craft_approvals) returns jsonb
language sql immutable set search_path = public, internal, pg_temp as $$
  select p from jsonb_array_elements(a.pages) p where p ->> 'role' = 'plan'
$$;
revoke all on function internal.answered_plan(public.craft_approvals) from public;

-- The build plan was approved again, and is another page or says something else than the one this run was made from.
create function internal.run_has_new_plan(r public.runs) returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select last.decision = 'approved' and internal.answered_plan(last) - 'version' is distinct from internal.answered_plan(was) - 'version'
    from internal.craft_last_answer(r.craft_id, 3) last, public.craft_approvals was where was.id = r.approval_id
$$;
revoke all on function internal.run_has_new_plan(public.runs) from public;

-- The answer to approval 3 that a run is made from: all three approvals stand, and the plan was approved at this version.
create function internal.require_run_approvals(p_craft_id uuid, p_plan_version integer) returns uuid
language plpgsql stable set search_path = public, internal, pg_temp as $$
declare
  answer public.craft_approvals;
begin
  if exists (select 1 from internal.craft_approval_states(p_craft_id) s where s.state <> 'approved') then
    raise exception 'a run needs all three approvals, and they do not all stand'
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'approval')::text;
  end if;
  answer := internal.craft_last_answer(p_craft_id, 3);
  if (internal.answered_plan(answer) ->> 'version')::integer is distinct from p_plan_version then
    raise exception 'the build plan was approved again after you read it: look at it, then start'
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'page_changed')::text;
  end if;
  return answer.id;
end
$$;
revoke all on function internal.require_run_approvals(uuid, integer) from public;

-- The places that runs take on a server: open tries, but in a stopped run only until their session has ended. Without a
-- server, on all of them. `p_but`: a run that is not counted.
create function internal.run_places(p_node_id text, p_but uuid) returns integer
language sql stable set search_path = public, internal, pg_temp as $$
  select count(*)::integer
    from public.run_tries t join public.runs r on r.story_id = t.run_id left join public.work_sessions ws on ws.entity_id = t.session_id
   where t.outcome is null and t.run_id is distinct from p_but and (p_node_id is null or t.node_id = p_node_id)
     and (coalesce(ws.status, '') not in ('exited', 'failed') or (internal.run_state(r)).state <> 'stopped')
$$;
revoke all on function internal.run_places(text, uuid) from public;

-- Live sessions at work on a task that are not its open try's: somebody started or resumed them by hand, or it is another
-- task's try that works here as well.
create function internal.run_task_others(p_task_id uuid) returns integer
language sql stable set search_path = public, internal, pg_temp as $$
  select count(*)::integer from public.edges w join public.work_sessions ws on ws.entity_id = w.src_id
   where w.dst_id = p_task_id and w.type = 'working_on' and (w.props ->> 'endedAt') is null and ws.status in ('spawning', 'running', 'idle')
     and not exists (select 1 from public.run_tries t join public.run_tasks rt on rt.id = t.run_task_id
                      where t.session_id = w.src_id and t.outcome is null and rt.task_id = p_task_id)
$$;
revoke all on function internal.run_task_others(uuid) from public;

-- Since when a task is `working` because a person said so. The last activity of a task that has a `status` tells: a start of
-- an agent adds `via`, also in a person's name, and an agent moves a task in its teammate's name.
create function internal.run_task_taken_at(p_task_id uuid) returns timestamptz
language sql stable set search_path = public, internal, pg_temp as $$
  select moved.created_at
    from public.tasks t
    join public.entities e on e.id = t.entity_id and e.deleted_at is null
    cross join lateral (select a.* from public.activity a where a.entity_id = t.entity_id and a.summary ? 'status'
                         order by a.created_at desc, a.id desc limit 1) moved
   where t.entity_id = p_task_id and t.work_status = 'working' and moved.summary = '{"status": "working"}'
     and exists (select 1 from public.members m where m.entity_id = moved.actor_id)
$$;
revoke all on function internal.run_task_taken_at(uuid) from public;

-- Who can own a task: teammates that are not deactivated, and active members.
create function internal.run_people(p_space_id uuid) returns table (id uuid, name text, kind text, model text)
language sql stable set search_path = public, internal, pg_temp as $$
  select tm.entity_id, tm.name, 'team_member', tm.model from public.team_members tm
    join public.entities e on e.id = tm.entity_id where e.space_id = p_space_id and e.deleted_at is null and tm.deactivated_at is null
  union all
  select m.entity_id, internal.w2_actor_summary(m.entity_id) ->> 'displayName', 'member', null from public.members m
   where m.space_id = p_space_id and m.status = 'active'
$$;
revoke all on function internal.run_people(uuid) from public;

-- A line in the log, if there is none with this key. Gives whether it is new. A step without a reason is still a step.
create function internal.log_run(
  p_run_id uuid, p_what text, p_key text, p_why text, p_by_id uuid default null,
  p_run_task_id uuid default null, p_n integer default null, p_session_id uuid default null, p_acted boolean default true
) returns boolean language plpgsql set search_path = public, internal, pg_temp as $$
begin
  insert into public.run_log(run_id, what, key, why, by_id, run_task_id, n, session_id, acted)
  values (p_run_id, p_what, p_key, coalesce(nullif(left(btrim(p_why), 1000), ''), 'No reason was given.'), p_by_id, p_run_task_id, p_n, p_session_id, p_acted)
  on conflict (run_id, key, acted) do nothing;
  return found;
end
$$;
revoke all on function internal.log_run(uuid, text, text, text, uuid, uuid, integer, uuid, boolean) from public;

-- Open screens read the run again: one full event of its story in each transaction, which the change feed does not take
-- for an edit (307, as 473 does for a craft).
create function internal.run_changed(p_run_id uuid) returns void
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  told text := coalesce(current_setting('tm8.runs_told', true), '');
begin
  if position(p_run_id::text in told) > 0 then return; end if;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  select e.space_id, internal.next_event_seq(e.space_id), 'entity.upsert', to_jsonb(e) || jsonb_build_object('derived', 'run')
    from public.entities e where e.id = p_run_id and e.deleted_at is null;
  perform set_config('tm8.runs_told', told || p_run_id || ',', true);
end
$$;
revoke all on function internal.run_changed(uuid) from public;

-- -----------------------------------------------------------------------------
-- 4. The plan as tasks. `p_tasks` is what the server made of the approved plan:
--    [{"plan": RunPlanTask, "text": string, "criteria": [{id, text, done}]}].
--    Called again (484) it does something only when another plan was approved
--    since, and then it changes what differs: a task that the plan no longer has,
--    or has in other words, is dropped, and its tm8 task cancelled unless it is
--    done. The tests and reviews of a build go with it, whatever they say
--    themselves: a build that changed never lands on the judgement of the old one.
--    The caller has bound the person, and holds the locks.
-- -----------------------------------------------------------------------------

-- What was approved about a task. How the server words its other edges (`notes`), what it waits for (`needs`) and what is
-- counted from that (`chain`) make no other task of it.
create function internal.run_task_words(p_plan jsonb) returns jsonb
language sql immutable set search_path = public, internal, pg_temp as $$
  select jsonb_build_array(p_plan -> 'title', p_plan -> 'hint', p_plan -> 'step', p_plan -> 'owner', p_plan -> 'files', p_plan -> 'done',
                           p_plan -> 'of', p_plan -> 'model', p_plan -> 'effort')
$$;
revoke all on function internal.run_task_words(jsonb) from public;

-- What waits for what among the tasks of a run: what a task needs, and for a test or a review the build it judges. Without
-- what follows from the rest: of "b after a", "c after b" and "c after a", the last says nothing new. In a circle nothing is
-- left out, so that it is refused.
create function internal.run_order(p_run_id uuid) returns table (src_id uuid, dst_id uuid)
language sql stable set search_path = public, internal, pg_temp as $$
  with recursive waits as materialized (
    select mine.task_id as src, other.task_id as dst
      from public.run_tasks mine
      cross join lateral (select jsonb_array_elements_text(mine.plan -> 'needs') as key union select mine.plan ->> 'of') needs
      join public.run_tasks other on other.run_id = p_run_id and other.dropped_at is null and other.key = needs.key
     where mine.run_id = p_run_id and mine.dropped_at is null
  ), behind(src, dst) as (
    select w.src, w.dst from waits w
    union
    select b.src, w.dst from behind b join waits w on w.src = b.dst
  )
  select w.src, w.dst from waits w
   where not exists (select 1 from waits near join behind far on far.src = near.dst where near.src = w.src and far.dst = w.dst)
      or exists (select 1 from behind back where back.src = w.dst and back.dst = w.src)
$$;
revoke all on function internal.run_order(uuid) from public;

create function internal.put_run_plan(p_run_id uuid, p_tasks jsonb) returns void
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  person uuid := internal.actor_id();
  space uuid := (select space_id from public.entities where id = p_run_id);
  project uuid := (select l.project_entity_id from public.runs r join public.project_links l on l.project_id = r.project_id where r.story_id = p_run_id and l.space_id = space);
  t record;
  made uuid;
begin
  if coalesce(jsonb_array_length(p_tasks), 0) not between 1 and 100 then
    raise exception 'a run has 1 to 100 tasks' using errcode = '22023';
  end if;
  if exists (select 1 from public.run_tasks where run_id = p_run_id)
     and not (select internal.run_has_new_plan(r) from public.runs r where r.story_id = p_run_id) then
    return;
  end if;

  for t in
    with here as (
      select rt.id, rt.task_id, rt.key, rt.plan ->> 'of' as judges, exists (
               select 1 from jsonb_array_elements(p_tasks) n
                where n #>> '{plan,key}' = rt.key and internal.run_task_words(n -> 'plan') = internal.run_task_words(rt.plan)) as stays
        from public.run_tasks rt where rt.run_id = p_run_id and rt.dropped_at is null)
    select h.id, h.task_id, e.deleted_at is null and e.status_category not in ('done', 'cancelled') as unfinished
      from here h join public.entities e on e.id = h.task_id
     where not h.stays or exists (select 1 from here build where build.key = h.judges and not build.stays)
     order by h.task_id
  loop
    update public.run_tasks set dropped_at = clock_timestamp() where id = t.id;
    if t.unfinished then perform public.set_work_state(t.task_id, 'cancelled', person); end if;
  end loop;

  update public.run_tasks rt set plan = n -> 'plan'
    from jsonb_array_elements(p_tasks) n
   where rt.run_id = p_run_id and rt.dropped_at is null and rt.key = n #>> '{plan,key}' and rt.plan <> n -> 'plan';

  for t in
    select n -> 'plan' as plan, n ->> 'text' as words, n -> 'criteria' as criteria, at, who.id as owner
      from jsonb_array_elements(p_tasks) with ordinality as list(n, at)
      left join internal.run_people(space) who on who.id = (n #>> '{plan,owner}')::uuid
     where not exists (select 1 from public.run_tasks rt where rt.run_id = p_run_id and rt.dropped_at is null and rt.key = n #>> '{plan,key}')
     order by at
  loop
    if t.owner is null then
      raise exception 'the owner of "%" is no teammate and no person of this space, or not any more', t.plan ->> 'title' using errcode = '22023';
    end if;
    made := (public.create_task(space, t.plan ->> 'title', person, t.words, p_acceptance_criteria => t.criteria) #>> '{entity,id}')::uuid;
    insert into public.edges(space_id, src_id, dst_id, type, props, created_by) values
      (space, p_run_id, made, 'contains', jsonb_build_object('position', t.at), person),
      (space, made, project, 'in_project', '{}', person);
    insert into public.run_tasks(run_id, key, plan, task_id, owner_id) values (p_run_id, t.plan ->> 'key', t.plan, made, t.owner);
  end loop;

  -- A hard edge between two of its tasks is one that a person drew.
  delete from public.edges e using public.run_tasks mine, public.run_tasks other
   where mine.run_id = p_run_id and mine.dropped_at is null and other.run_id = p_run_id
     and e.src_id = mine.task_id and e.dst_id = other.task_id and e.type = 'depends_on' and e.props ->> 'hard' = 'false'
     and not exists (select 1 from internal.run_order(p_run_id) o where o.src_id = e.src_id and o.dst_id = e.dst_id);
  insert into public.edges(space_id, src_id, dst_id, type, props, created_by)
  select space, o.src_id, o.dst_id, 'depends_on', '{"hard": false}', person from internal.run_order(p_run_id) o
   where not exists (select 1 from public.edges e where e.src_id = o.src_id and e.dst_id = o.dst_id and e.type = 'depends_on');
end
$$;
revoke all on function internal.put_run_plan(uuid, jsonb) from public;

-- -----------------------------------------------------------------------------
-- 5. Start. `p_pages`: the pages of approval 3 as the person saw them, when this
--    press is also their answer to it; null when it stands already.
-- -----------------------------------------------------------------------------
create function public.start_run(
  p_craft_id uuid, p_plan_version integer, p_pages jsonb, p_tasks jsonb, p_mode text, p_limits jsonb,
  p_project_id uuid, p_base_ref text, p_yours jsonb, p_client_mutation_id text
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  craft public.entities := internal.live_entity(p_craft_id, 'craft');
  person uuid := internal.run_person(craft.space_id);
  replay jsonb;
  before bigint;
  going public.runs;
  approval uuid;
  nth integer;
  run uuid;
begin
  perform internal.require_replay_principal(p_client_mutation_id);
  replay := internal.ledger_replay(p_client_mutation_id, 'crafts.runs.start');
  if replay is not null then
    perform internal.require_replay_subject(replay ->> 'craftId', p_craft_id::text, 'entity');
    return public.read_run((replay ->> 'runId')::uuid);
  end if;
  perform internal.bind_actor(person);

  -- One start at a time on a craft. A run whose story was deleted ended then, and is not in the way.
  perform internal.craft_lock(p_craft_id);
  perform 1 from public.product_crafts where craft_id = p_craft_id for no key update;
  update public.runs r set state = 'stopped', state_at = gone.deleted_at, state_by = null
    from public.entities gone
   where r.craft_id = p_craft_id and r.state in ('running', 'paused') and gone.id = r.story_id and gone.deleted_at is not null;
  select * into going from public.runs where craft_id = p_craft_id and state in ('running', 'paused');
  if going.story_id is not null then
    raise exception 'run % of this craft is still going: resume it or stop it first', going.number
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'already_running', 'runId', going.story_id)::text;
  end if;
  -- Whoever edits an owner of a task has them first, and then wants the event row.
  perform 1 from public.entities where id in (select (n #>> '{plan,owner}')::uuid from jsonb_array_elements(p_tasks) n) order by id for key share;
  select last_seq into before from public.space_event_seq where space_id = craft.space_id for update;

  -- What is read from here on stays so until the run is there. The craft was read before that.
  perform internal.live_entity(p_craft_id, 'craft');
  if p_pages is not null then
    perform public.record_craft_approval(p_craft_id, 3, 'approved', p_pages);
  end if;
  approval := internal.require_run_approvals(p_craft_id, p_plan_version);
  if not exists (select 1 from public.space_projects_for_caller(craft.space_id) p where p.folder_id = p_project_id and p.trust = 'trusted') then
    raise exception 'a run changes the code of a trusted project of this space: choose one'
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'project')::text;
  end if;

  select coalesce(max(number), 0) + 1 into nth from public.runs where craft_id = p_craft_id;
  run := (public.create_story_entity(craft.space_id,
            left(format('Run %s: %s', nth, (select title from public.crafts where entity_id = p_craft_id)), 200), person) #>> '{entity,id}')::uuid;
  insert into public.runs(story_id, craft_id, number, mode, state_by, person_id, approval_id, project_id, base_ref, agents, tries, hours, yours)
  values (run, p_craft_id, nth, p_mode, person, person, approval, p_project_id, nullif(btrim(p_base_ref), ''),
          (p_limits ->> 'agents')::smallint, (p_limits ->> 'tries')::smallint, (p_limits ->> 'hours')::smallint, p_yours);
  perform internal.put_run_plan(run, p_tasks);
  perform internal.log_run(run, 'started', 'started:' || internal.w2_iso(clock_timestamp()),
    format('Tasks: %s. Agents at once: %s. Tries for each task: %s. Hours for each try: %s.',
           jsonb_array_length(p_tasks), p_limits ->> 'agents', p_limits ->> 'tries', p_limits ->> 'hours'), person);
  perform internal.run_changed(run);

  -- Each door above put its own (absent) mutation id on its events. They are one command's (470).
  update public.workspace_events set client_mutation_id = p_client_mutation_id where space_id = craft.space_id and seq > before;
  perform internal.ledger_record(p_client_mutation_id, 'crafts.runs.start', jsonb_build_object('runId', run, 'craftId', p_craft_id));
  return public.read_run(run);
end
$$;
revoke all on function public.start_run(uuid, integer, jsonb, jsonb, text, jsonb, uuid, text, jsonb, text) from public;
grant execute on function public.start_run(uuid, integer, jsonb, jsonb, text, jsonb, uuid, text, jsonb, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 6. The reads. Who cannot read the story or the craft is told the same as when
--    there is none.
-- -----------------------------------------------------------------------------

-- `RunStartSource`: what the server reads of a craft before a run of it starts. The plan is in the words that were
-- approved while approval 3 stands, and as it is now until then.
create function public.read_run_start(p_craft_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  space uuid := (select e.space_id from public.entities e where e.id = p_craft_id and e.kind = 'craft' and internal.entity_readable(e.id));
  plan public.entities;
  content jsonb;
begin
  if space is null then
    raise exception 'no such craft' using errcode = 'P0002';
  end if;
  select page.* into plan from public.edges c join public.entities page on page.id = c.dst_id and page.deleted_at is null
   where c.src_id = p_craft_id and c.type = 'contains' and c.props ->> 'pageRole' = 'plan';
  content := internal.entity_content(plan.id);
  if exists (select 1 from internal.craft_approval_states(p_craft_id) s where s.approval = 3 and s.state = 'approved') then
    plan.version := (internal.answered_plan(internal.craft_last_answer(p_craft_id, 3)) ->> 'version')::integer;
    select v.snapshot -> 'content' into content from public.entity_versions v
     where v.entity_id = plan.id and v.version <= plan.version order by v.version desc limit 1;
  end if;
  return jsonb_build_object(
    'spaceId', space, 'craftId', p_craft_id, 'title', (select title from public.crafts where entity_id = p_craft_id),
    'product', (select internal.craft_product(craft_id) from public.product_crafts where craft_id = p_craft_id),
    'plan', case when plan.id is not null then jsonb_build_object('entityId', plan.id, 'version', plan.version, 'kind', plan.kind,
      'graphType', content ->> 'graph_type', 'nodes', coalesce(content -> 'nodes', '[]'), 'edges', coalesce(content -> 'edges', '[]')) end,
    'openRun', (select jsonb_build_object('id', r.story_id, 'name', 'Run ' || r.number) from public.runs r
                 where r.craft_id = p_craft_id and (internal.run_state(r)).state in ('running', 'paused')),
    'projects', (select coalesce(jsonb_agg(jsonb_build_object('id', p.folder_id, 'name', p.name, 'trusted', p.trust = 'trusted',
                   'repository', coalesce(p.repo_url, '') <> '') order by p.name, p.folder_id), '[]') from public.space_projects_for_caller(space) p),
    'people', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind, 'model', p.model) order by p.kind desc, p.name, p.id)
                 from internal.run_people(space) p));
end
$$;
revoke all on function public.read_run_start(uuid) from public;
grant execute on function public.read_run_start(uuid) to tm8_app;

-- `RunPullFacts` of the pull requests that a task tracks. `state_changed_at` is 486's, which a new database gets after this
-- change, so it is asked for by name only.
create function internal.run_pull_facts(p_task_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', pr.entity_id, 'number', pr.number, 'state', pr.state, 'stateAt', internal.w2_iso((to_jsonb(pr) ->> 'state_changed_at')::timestamptz),
      'branch', pr.head_ref, 'head', lower(pr.head_sha),
      -- "Nothing new" is an answer too, and only the time of the last look has it.
      'readAt', case when pr.fetched_at is not null then
         internal.w2_iso(greatest(pr.fetched_at, case when pr.last_poll_error is null then pr.last_polled_at end)) end) order by pr.number, pr.entity_id), '[]')
    from public.edges k
    join public.pull_requests pr on pr.entity_id = k.dst_id
    join public.entities e on e.id = pr.entity_id and e.deleted_at is null
   where k.src_id = p_task_id and k.type = 'tracks'
$$;
revoke all on function internal.run_pull_facts(uuid) from public;

-- `RunTaskFacts`, for each task there is or was.
create function internal.run_task_facts(r public.runs) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_agg(jsonb_build_object(
      'id', rt.id, 'taskId', rt.task_id, 'plan', rt.plan, 'ownerKind', owner.kind, 'dropped', rt.dropped_at is not null,
      'status', case when e.deleted_at is not null then 'cancelled' when e.status_category in ('done', 'cancelled') then e.status_category else t.work_status end,
      'statusAt', internal.w2_iso(coalesce(e.deleted_at, t.updated_at)), 'takenAt', internal.w2_iso(internal.run_task_taken_at(rt.task_id)),
      'said', (select left(m.body, 300) from public.messages m
                where m.anchor_id = rt.task_id and m.author_id = rt.owner_id and m.redacted_at is null order by m.created_at desc, m.entity_id desc limit 1),
      'pulls', internal.run_pull_facts(rt.task_id), 'extraTries', rt.extra_tries,
      'again', case when rt.again_at is not null then jsonb_build_object('at', internal.w2_iso(rt.again_at), 'note', rt.again_note) end,
      'others', case when r.mode = 'act' then internal.run_task_others(rt.task_id) else 0 end) order by rt.key, rt.created_at, rt.id)
    from public.run_tasks rt
    join public.entities e on e.id = rt.task_id
    join public.tasks t on t.entity_id = rt.task_id
    join public.entities owner on owner.id = rt.owner_id
   where rt.run_id = r.story_id
$$;
revoke all on function internal.run_task_facts(public.runs) from public;

-- `RunTryFacts`. In a run that only watches these are the sessions that people started on its tasks: the newest is
-- judged, and each before it was replaced by the next. `p_folders`: also where each works on the server.
create function internal.run_try_facts(r public.runs, p_folders boolean) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  with tries as materialized (
    select t.id, t.run_task_id, t.n::integer as n, t.commit_sha, t.hours, t.started_at, t.ending, t.ending_at, t.brought_back, t.outcome, t.said, t.ended_at, t.session_id
      from public.run_tries t where t.run_id = r.story_id and r.mode = 'act'
    union all
    select null, rt.id, (row_number() over of_task)::integer, null, r.hours, w.created_at, null, null, 0,
           case when lead(w.id) over of_task is not null then 'replaced' end, null, lead(w.created_at) over of_task, w.src_id
      from public.run_tasks rt join public.edges w on w.dst_id = rt.task_id and w.type = 'working_on'
      join public.work_sessions ws on ws.entity_id = w.src_id and ws.session_kind = 'agent'
     where rt.run_id = r.story_id and r.mode = 'watch'
    window of_task as (partition by rt.id order by w.created_at, w.id)
  ), warned as (
    -- By what this run does: one that acts now may have watched before.
    select l.run_task_id, l.n, max(l.at) as at from public.run_log l
     where l.run_id = r.story_id and l.acted = (r.mode = 'act') and l.key like format('tell:%s:%s:time:%%', l.run_task_id, l.n)
     group by 1, 2
  ), asked as (
    -- What an agent asked a person itself. What tm8 asks in its place, and a note that wants no answer, are left out.
    select ar.source_session_id as id, min(ar.created_at) filter (where ar.status in ('open', 'acknowledged')) as open_since,
           max(ar.resolved_at) filter (where ar.status in ('resolved', 'dismissed') and exists (select 1 from public.members m where m.entity_id = ar.resolved_by)) as answered_at
      from public.attention_requests ar
     where ar.source_session_id in (select t.session_id from tries t) and ar.signal_key is null and ar.level <> 'fyi' and ar.action_type <> 'fyi'
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'runTaskId', t.run_task_id, 'n', t.n, 'commit', t.commit_sha, 'hours', t.hours, 'startedAt', internal.w2_iso(t.started_at),
      'ending', t.ending, 'endingAt', internal.w2_iso(t.ending_at), 'warnedAt', internal.w2_iso(warned.at), 'broughtBack', t.brought_back,
      'outcome', t.outcome, 'said', t.said, 'endedAt', internal.w2_iso(t.ended_at),
      'session', case when ws.entity_id is not null then jsonb_build_object(
        'id', ws.entity_id,
        -- Whether a process lives only its server knows.
        'process', case when ws.status in ('exited', 'failed') then 'ended' when ws.status = 'spawning' then 'starting' else 'unknown' end,
        'began', ws.started_at is not null, 'outcome', ws.outcome, 'outcomeAt', internal.w2_iso(ws.outcome_at),
        'endedKind', ws.ended_kind, 'endedReason', ws.ended_reason, 'endedAt', internal.w2_iso(ws.exited_at),
        'quietSince', case when ws.status = 'idle' then internal.w2_iso(ws.status_changed_at) end,
        'writesSince', case when ws.status = 'running' then internal.w2_iso(ws.status_changed_at) end,
        'comeBack', list.state, 'comeBackSays', list.reason,
        'backAt', (select internal.w2_iso(max(c.settled_at)) from public.session_comebacks c where c.session_id = ws.entity_id and c.state = 'back'),
        -- By a person: the list resumes a session in its teammate's name.
        'resumedAt', (select internal.w2_iso(max(a.created_at)) from public.activity a join public.members m on m.entity_id = a.actor_id
                       where a.entity_id = ws.entity_id and a.summary ->> 'action' = 'resumed'),
        'askedAt', internal.w2_iso(asked.open_since), 'answeredAt', internal.w2_iso(asked.answered_at),
        'folder', case when p_folders then ws.workdir_path end) end) order by t.started_at, t.run_task_id, t.n), '[]')
    from tries t
    left join public.work_sessions ws on ws.entity_id = t.session_id
    left join public.session_comebacks list on list.session_id = ws.entity_id and list.ended_at = ws.exited_at and list.state <> 'back'
    left join warned on warned.run_task_id = t.run_task_id and warned.n = t.n
    left join asked on asked.id = t.session_id
$$;
revoke all on function internal.run_try_facts(public.runs, boolean) from public;

-- `RunFacts`. `p_node_id`: the server whose places are counted; without it, all of them.
create function public.read_run(p_run_id uuid, p_node_id text default null) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  r public.runs;
  controller boolean := internal.is_run_controller();
begin
  select * into r from public.runs where story_id = p_run_id;
  if r.story_id is null or not (controller or internal.entity_readable(p_run_id)) then
    raise exception 'no such run' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'run', (select jsonb_build_object(
        'id', r.story_id, 'craftId', r.craft_id, 'spaceId', story.space_id, 'name', 'Run ' || r.number, 'number', r.number, 'mode', r.mode,
        'state', here.state, 'stateAt', internal.w2_iso(here.at), 'stateBy', here.by_id,
        'limits', jsonb_build_object('agents', r.agents, 'tries', r.tries, 'hours', r.hours), 'projectId', r.project_id, 'baseRef', r.base_ref,
        'person', (select jsonb_build_object('id', p.id, 'name', p.name) from internal.run_people(story.space_id) p where p.id = r.person_id),
        'yours', r.yours)
      from public.entities story, internal.run_state(r) here where story.id = r.story_id),
    'approvals', (select jsonb_agg(jsonb_build_object('approval', s.approval, 'state', s.state,
        'answeredAt', internal.w2_iso((internal.craft_last_answer(r.craft_id, s.approval)).decided_at), 'pages', s.pages) order by s.approval)
      from internal.craft_approval_states(r.craft_id) s),
    'newPlan', internal.run_has_new_plan(r),
    'elsewhere', internal.run_places(p_node_id, r.story_id),
    'tasks', internal.run_task_facts(r),
    'tries', internal.run_try_facts(r, controller));
end
$$;
revoke all on function public.read_run(uuid, text) from public;
grant execute on function public.read_run(uuid, text) to tm8_app;

-- The runs of a craft, newest first.
create function public.list_runs(p_craft_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  if not exists (select 1 from public.crafts c where c.entity_id = p_craft_id and internal.entity_readable(c.entity_id)) then
    raise exception 'no such craft' using errcode = 'P0002';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', r.story_id, 'name', 'Run ' || r.number, 'number', r.number, 'mode', r.mode,
             'state', here.state, 'stateAt', internal.w2_iso(here.at), 'tasks', n.tasks, 'done', n.done) order by r.number desc), '[]')
      from public.runs r
      join public.entities story on story.id = r.story_id and story.deleted_at is null
      cross join lateral internal.run_state(r) here
      cross join lateral (
        select count(*) as tasks, count(*) filter (where e.status_category = 'done' and e.deleted_at is null) as done
          from public.run_tasks rt join public.entities e on e.id = rt.task_id where rt.run_id = r.story_id and rt.dropped_at is null) n
     where r.craft_id = p_craft_id);
end
$$;
revoke all on function public.list_runs(uuid) from public;
grant execute on function public.list_runs(uuid) to tm8_app;

-- The log, newest first. `p_before`: the `id` of the last line the reader has.
create function public.read_run_log(p_run_id uuid, p_before bigint default null, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  if not internal.entity_readable(p_run_id) or not exists (select 1 from public.runs where story_id = p_run_id) then
    raise exception 'no such run' using errcode = 'P0002';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', internal.w2_iso(l.at), 'what', l.what, 'runTaskId', l.run_task_id,
             'task', rt.key, 'title', rt.plan ->> 'title', 'n', l.n, 'sessionId', l.session_id,
             'by', case when l.by_id is not null then jsonb_build_object('id', l.by_id, 'name', internal.w2_actor_summary(l.by_id) ->> 'displayName') end,
             'acted', l.acted, 'why', l.why) order by l.id desc), '[]')
      from (select * from public.run_log x where x.run_id = p_run_id and (p_before is null or x.id < p_before)
             order by x.id desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) l
      left join public.run_tasks rt on rt.id = l.run_task_id);
end
$$;
revoke all on function public.read_run_log(uuid, bigint, integer) from public;
grant execute on function public.read_run_log(uuid, bigint, integer) to tm8_app;

analyze public.runs, public.run_tasks, public.run_tries, public.run_log; -- a table that was never counted is planned for as a big one
reset role;
