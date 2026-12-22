-- =============================================================================
-- 467  TELEMETRY, the recorded half: what the server was doing, kept over time.
--      Plan items O2 and O3. 468 adds the totals, 469 the reads.
--
-- tm8 could say how the machine is at this moment (`node.metrics.get`, /health)
-- and nothing about an hour ago. It kept no record of its own restarts, which
-- ended a third of the last hundred agent sessions. Three tables:
--
--   telemetry_starts     one row each time the server starts: why, since when it
--                        had been away, which sessions that ended, and what its
--                        background jobs have done since
--   telemetry_samples    the machine, and tm8's own queues, every 15 seconds
--   telemetry_requests   for each minute: how many requests, how fast, how many
--                        failed
--
-- HOW LONG. 14 days as recorded (81,000 samples, 20,000 minutes), then folded
-- into steps of 5 minutes for 13 months (114,000 of each). 468 does the folding.
--
-- NUMBERS AND SHORT CODES ONLY. There is no column for text: every text column
-- is checked against a pattern without spaces, and of a job only four facts are
-- kept. No prompt, no file content, no error message, no name of a person.
--
-- WHO MAY READ. Nobody, from the tables. A machine belongs to no Space, so no row
-- rule could say who may see it, and tm8_app is given no way in. 469 answers for
-- them: a server admin about the machine, and a member about the sessions of
-- their own Space that a restart cut off.
--
-- WHO MAY WRITE. The server's own recorder and nobody else, by the background
-- claim 306 introduced: db/client.ts binds it from a closed list, and no
-- request, CLI call or agent can carry it.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create table public.telemetry_starts (
  id             integer generated always as identity primary key,
  -- The server that started: work_sessions.node_id.
  node_id        text not null check (node_id ~ '^[A-Za-z0-9._:\[\]-]{1,255}$'),
  started_at     timestamptz not null,
  -- The commit it runs. Null: not a git checkout.
  build          text check (build ~ '^[0-9a-f]{7,40}$'),
  reason         text not null check (reason in ('first_start', 'deploy', 'requested', 'machine', 'out_of_memory', 'crashed')),
  -- When the run before it was asked to stop, or else was last known to be up.
  -- Null: tm8 ran on after its last record, so nobody knows.
  away_since     timestamptz,
  -- The agent sessions cut off with the run before it, their work still open. A
  -- resumed session forgets how it ended (171): this is the only record of it.
  ended_sessions uuid[] not null default '{}',
  -- Those that ended just then too, and nobody can say what ended them.
  doubtful_sessions uuid[] not null default '{}',
  -- When THIS run was asked to stop. Null while it runs, and for a run that died.
  stopped_at     timestamptz,
  -- It was asked because the kernel had just ended one of its processes for memory.
  stopped_for_memory boolean not null default false,
  -- By job: runs, failures, lastRunAt, lastRunFailed.
  jobs           jsonb not null default '{}'::jsonb check (jsonb_typeof(jobs) = 'object'),
  -- How many processes the kernel has ended for memory in the group this server is
  -- one of, as last seen. The server's own count begins again with each run, so
  -- after a death only this one can have risen.
  memory_kills   integer,
  -- When the totals of 468 were last brought up to date.
  totals_at      timestamptz,
  unique (node_id, started_at)
);

create table public.telemetry_samples (
  -- 15 as recorded, 300 once folded. A null is a reading this machine does not give.
  step_seconds    smallint not null check (step_seconds in (15, 300)),
  at              timestamptz not null,
  start_id        integer not null references public.telemetry_starts(id),
  cores           smallint,
  cpu_percent     real,
  load_1m         real,
  memory_used     bigint,
  memory_total    bigint,
  swap_used       bigint,
  swap_total      bigint,
  -- Per cent of the last minute in which some work waited for a core.
  waiting_percent real,
  disk_used       bigint,
  disk_total      bigint,
  -- tm8's own queues: database connections in use and waited for, reads held
  -- back, open live connections, and the longest an event waited to be sent.
  db_in_use       real,
  db_waiting      real,
  reads_waiting   real,
  connections     real,
  event_delay_ms  real,
  primary key (step_seconds, at, start_id)
);

create table public.telemetry_requests (
  step_seconds    smallint not null check (step_seconds in (60, 300)),
  at              timestamptz not null,
  start_id        integer not null references public.telemetry_starts(id),
  answered        integer not null,
  refused         integer not null,
  timed_out       integer not null,
  database_failed integer not null,
  other_failed    integer not null,
  -- How many took how long, in the bars of packages/server/src/telemetry/requests.ts.
  took            integer[] not null check (cardinality(took) = 17),
  primary key (step_seconds, at, start_id)
);

alter table public.telemetry_starts   enable row level security;
alter table public.telemetry_samples  enable row level security;
alter table public.telemetry_requests enable row level security;

-- -----------------------------------------------------------------------------
-- The recorder's doors.
-- -----------------------------------------------------------------------------
create function internal.require_telemetry_worker() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if internal.claim_text('tm8.background_job') is distinct from 'telemetry'
     or nullif(current_setting('tm8.session_space_id', true), '') is not null then
    raise exception 'only the server records telemetry' using errcode = '42501',
      detail = jsonb_build_object('reason', 'telemetry_worker_only')::text;
  end if;
end
$$;
revoke all on function internal.require_telemetry_worker() from public;

/*
 * One start, written after the boot has ended the sessions it found dead, so
 * that both halves of a restart are there to be counted: what the run before
 * recorded on its way out, and what this one found.
 *
 * WHY. Only what can be seen from here. It had been asked to stop and sessions
 * began after that, so a build that keeps no record ran in between, and this is
 * another one; the machine came up later than tm8 was last seen; it was asked to
 * stop because of memory; another version runs; it was asked to stop; the kernel
 * ended something for memory just then; or none of these, and it died.
 */
create function public.record_telemetry_start(
  p_node_id text, p_at timestamptz, p_build text, p_machine_booted_at timestamptz, p_memory_kills integer
) returns integer language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  before public.telemetry_starts;
  v_away timestamptz;
  v_stopped boolean;
  v_unseen boolean;
  v_ended_from timestamptz;
  v_ended uuid[];
  v_doubtful uuid[];
  v_id integer;
begin
  perform internal.require_telemetry_worker();
  -- Asked again, because the first answer was lost.
  select id into v_id from public.telemetry_starts where node_id = p_node_id and started_at = p_at;
  if found then return v_id; end if;

  select * into before from public.telemetry_starts where node_id = p_node_id order by started_at desc limit 1;
  v_away := coalesce(before.stopped_at,
    (select max(s.at) from public.telemetry_samples s where s.start_id = before.id), before.started_at);
  v_stopped := before.stopped_at is not null;
  -- Sessions of this server that began after it was last seen: somebody ran them.
  v_unseen := exists (
    select 1 from public.work_sessions ws
     where ws.node_id = p_node_id and ws.started_at > v_away + interval '1 minute' and ws.started_at < p_at);
  if v_unseen then before.stopped_at := null; end if;
  v_ended_from := case
    when before.stopped_at is not null then before.stopped_at - interval '5 seconds'
    -- There is no record of the last run, or of its end: its last words are within a slow stop and boot.
    when before.id is null or v_unseen then p_at - interval '2 minutes'
    -- It died without a word, after it was last seen.
    else v_away end;

  -- The agents get the same signal as the server. One that is gone before the
  -- server writes is recorded as a crash or a clean end, and beside a recorded
  -- stop that is what it was. Without one, a crash within five seconds of an
  -- ending the restart did cause is counted with it (469), and of any other
  -- ending nobody can say what caused it.
  with ended as (
    select ws.entity_id as id, ws.exited_at as at, ws.ended_kind as kind
      from public.work_sessions ws
     where ws.node_id = p_node_id and ws.session_kind = 'agent' and ws.outcome = 'open' and ws.exited_at >= v_ended_from
       and (ws.ended_kind = 'server_restart' or (ws.ended_kind in ('crashed', 'exited_clean') and ws.exited_at < p_at)
         -- What this boot found and could not name.
         or (ws.ended_kind in ('unknown', 'out_of_memory') and ws.exited_at >= p_at))
  ), judged as (
    select e.id, e.at, case
             when e.kind not in ('crashed', 'exited_clean') then true
             when before.stopped_at is not null then e.kind = 'crashed' or e.at >= before.stopped_at
             when e.kind = 'crashed' and exists (
               select 1 from ended o where o.kind = 'server_restart' and o.at between e.at - interval '5 seconds' and e.at + interval '5 seconds') then true
           end as cut
      from ended e
  )
  select coalesce(array_agg(j.id order by j.at, j.id) filter (where j.cut), '{}'),
         coalesce(array_agg(j.id order by j.at, j.id) filter (where j.cut is null), '{}')
    into v_ended, v_doubtful from judged j;

  insert into public.telemetry_starts(node_id, started_at, build, away_since, memory_kills, ended_sessions, doubtful_sessions, reason)
  values (p_node_id, p_at, p_build, case when not v_unseen then v_away end, p_memory_kills, v_ended, v_doubtful,
    case
      when before.id is null then 'first_start'
      when v_unseen and (v_stopped or before.build <> p_build) then 'deploy'
      when p_machine_booted_at > v_away then 'machine'
      when before.stopped_for_memory then 'out_of_memory'
      when before.build <> p_build then 'deploy'
      when before.stopped_at is not null then 'requested'
      when p_memory_kills > before.memory_kills then 'out_of_memory'
      else 'crashed'
    end)
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.record_telemetry_start(text, timestamptz, text, timestamptz, integer) from public;
grant execute on function public.record_telemetry_start(text, timestamptz, text, timestamptz, integer) to tm8_app;

-- Asked to stop. Written first of all, while there is still a process to write it.
create function public.record_telemetry_stop(p_start_id integer, p_at timestamptz, p_for_memory boolean) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_telemetry_worker();
  update public.telemetry_starts set stopped_at = p_at, stopped_for_memory = p_for_memory where id = p_start_id and stopped_at is null;
end
$$;
revoke all on function public.record_telemetry_stop(integer, timestamptz, boolean) from public;
grant execute on function public.record_telemetry_stop(integer, timestamptz, boolean) to tm8_app;

-- One tick: a sample, and once a minute the minutes that closed, the jobs and the
-- kills for memory. The keys of `p_sample` and `p_minutes` are the columns above.
create function public.record_telemetry(p_start_id integer, p_sample jsonb, p_minutes jsonb, p_jobs jsonb, p_memory_kills integer) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_telemetry_worker();
  insert into public.telemetry_samples
  select s.* from jsonb_populate_record(null::public.telemetry_samples,
    p_sample || jsonb_build_object('step_seconds', 15, 'start_id', p_start_id)) s
   where p_sample is not null
  on conflict do nothing;
  insert into public.telemetry_requests
  select r.* from jsonb_array_elements(p_minutes) m
   cross join lateral jsonb_populate_record(null::public.telemetry_requests,
     m || jsonb_build_object('step_seconds', 60, 'start_id', p_start_id)) r
  on conflict do nothing;
  if p_jobs is not null then
    -- Rebuilt fact by fact, so that an error message can never come along.
    update public.telemetry_starts set memory_kills = coalesce(p_memory_kills, memory_kills), jobs = coalesce((
      select jsonb_object_agg(j.key, jsonb_build_object(
               'runs', (j.value->>'runs')::integer, 'failures', (j.value->>'failures')::integer,
               'lastRunAt', (j.value->>'lastRunAt')::timestamptz, 'lastRunFailed', (j.value->>'lastRunFailed')::boolean))
        from jsonb_each(p_jobs) j where j.key ~ '^[A-Za-z0-9._-]{1,100}$'), '{}')
     where id = p_start_id;
  end if;
end
$$;
revoke all on function public.record_telemetry(integer, jsonb, jsonb, jsonb, integer) from public;
grant execute on function public.record_telemetry(integer, jsonb, jsonb, jsonb, integer) to tm8_app;

analyze public.telemetry_starts, public.telemetry_samples, public.telemetry_requests;
reset role;
