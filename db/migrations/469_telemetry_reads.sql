-- =============================================================================
-- 469  TELEMETRY, the reads: one for each screen of the Observe dashboard.
--      Plan item O5. packages/contract/src/telemetry.ts says what they answer.
--
-- WHO. Every read begins with its own refusal, so the rule does not depend on
-- the server that calls it:
--   * a Space: its members (`require_space_member`, which honours the pin);
--   * logins, connector calls and approvals: an admin of the Space, a person;
--   * every Space together: a server admin, a person, and not in a session that
--     has entered a Space (`require_node_admin`);
--   * the server: a person who is a server admin, from any session
--     (`require_server_operator`, 464: the UI's sessions are always in a Space).
--
-- NUMBERS AND IDS. These functions read past the row rules in order to count, so
-- they hand out no title and no name. `read_telemetry_names` gives those, and
-- only for what the reader could open anyway.
--
-- WHAT IS NOT KNOWN IS NULL, and the server adds the reason. A zero was counted.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Who may read.
-- -----------------------------------------------------------------------------
create function internal.require_telemetry_reader(p_space_id uuid, p_admin boolean default false) returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if p_space_id is not null and not p_admin then
    perform internal.require_space_member(p_space_id);
    return;
  end if;
  -- An agent carries its owner's identity, so without this an admin's agent
  -- would read what only the admin should (346). So does a tool run, and anyone
  -- in the Space may have written the tool (465).
  if coalesce(internal.claim_text('tm8.auth_kind'), '') not in ('browser', 'cli')
     or coalesce(internal.claim_text('tm8.via_link'), '') <> ''
     or exists (select 1 from public.work_sessions ws
                 where ws.entity_id = nullif(internal.claim_text('tm8.work_session_id'), '')::uuid and ws.session_kind = 'tool') then
    raise exception 'only a person can read this, not an agent or a tool run' using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  if p_space_id is null then
    perform internal.require_node_admin();
  else
    perform internal.require_space_admin(p_space_id);
  end if;
end
$$;
revoke all on function internal.require_telemetry_reader(uuid, boolean) from public;

-- 464's rule as a question, for a read that shows a server admin a little more.
create function internal.is_server_operator() returns boolean
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_server_operator('read the numbers of this server');
  return true;
exception when insufficient_privilege then
  return false;
end
$$;
revoke all on function internal.is_server_operator() from public;

-- -----------------------------------------------------------------------------
-- 2. What the reads share. None of these checks who is asking, so none may be
--    called from outside.
-- -----------------------------------------------------------------------------

-- The UTC days a period touches.
create function internal.telemetry_days(p_from timestamptz, p_to timestamptz) returns setof date
language sql immutable set search_path = public, internal, pg_temp as $$
  select d::date from generate_series(date_trunc('day', p_from at time zone 'UTC'),
    (p_to - interval '1 microsecond') at time zone 'UTC', interval '1 day') d
$$;
revoke all on function internal.telemetry_days(timestamptz, timestamptz) from public;

create function internal.telemetry_counts(p_results text[]) returns jsonb
language sql immutable set search_path = public, internal, pg_temp as $$
  select jsonb_object_agg(k.result, (select count(*) from unnest(p_results) r(result) where r.result = k.result))
    from unnest(array['finished', 'restart', 'stopped', 'crashed', 'login_revoked', 'live', 'never_launched', 'unknown']) k(result)
$$;
revoke all on function internal.telemetry_counts(text[]) from public;

/*
 * The agent sessions that restarts have cut off since `p_from`, in every Space.
 *
 * Since 467 each start lists them. Before that they are worked out: endings for a
 * restart within two minutes of each other were the same restart, and a crash
 * within five seconds of one belongs to it, because the agents get the signal
 * the server gets.
 *
 * `until`: an ending later than this is another one, after the session came back.
 */
create function internal.telemetry_lost(p_from timestamptz)
returns table (session_id uuid, at timestamptz, start_id integer, until timestamptz)
language sql stable set search_path = public, internal, pg_temp as $$
  with first_record as (
    select r.node_id, min(r.started_at) as at from public.telemetry_starts r group by r.node_id
  ), ended as (
    select ws.entity_id, ws.node_id, ws.exited_at, ws.ended_kind
      from public.work_sessions ws left join first_record f on f.node_id = ws.node_id
     where ws.session_kind = 'agent' and ws.outcome = 'open' and ws.exited_at >= p_from and ws.ended_kind in ('server_restart', 'crashed')
       and ws.exited_at < coalesce(f.at - interval '2 minutes', 'infinity')
  ), lost as (
    select e.* from ended e
     where e.ended_kind = 'server_restart' or exists (
       select 1 from ended o
        where o.ended_kind = 'server_restart' and o.node_id is not distinct from e.node_id
          and o.exited_at between e.exited_at - interval '5 seconds' and e.exited_at + interval '5 seconds')
  ), begun as (
    select l.*, case when l.exited_at - lag(l.exited_at) over w <= interval '2 minutes' then 0 else 1 end as begins
      from lost l window w as (partition by l.node_id order by l.exited_at, l.entity_id)
  ), grouped as (
    select b.*, sum(b.begins) over (partition by b.node_id order by b.exited_at, b.entity_id) as restart from begun b
  )
  select g.entity_id, min(g.exited_at) over (partition by g.node_id, g.restart), null::integer, g.exited_at from grouped g
  union all
  -- The boot ends the sessions it finds dead just after it is up.
  select x.id, r.started_at, r.id, r.started_at + interval '1 minute'
    from public.telemetry_starts r cross join lateral unnest(r.ended_sessions) x(id)
   where r.started_at >= p_from
$$;
revoke all on function internal.telemetry_lost(timestamptz) from public;

-- The loop that started a session, by the server's own record of it (347).
create function internal.telemetry_loop_of(p_session_id uuid) returns uuid
language sql stable set search_path = public, internal, pg_temp as $$
  select t.dst_id from public.edges t
   where t.src_id = p_session_id and t.type = 'triggered_by' and t.props->>'provenance' = 'true' limit 1
$$;
revoke all on function internal.telemetry_loop_of(uuid) from public;

create type internal.telemetry_session as (
  id uuid, space_id uuid, started_at timestamptz, ended_at timestamptz, result text, ended_kind text,
  model text, work_kind text, work_id uuid, provider text);

/*
 * Agent sessions that started in the period, with how each ended and what kind of
 * work it did. With `p_live`, those that are live now, whenever they started.
 */
create function internal.telemetry_sessions(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_live boolean default false)
returns setof internal.telemetry_session
language sql stable set search_path = public, internal, pg_temp as $$
  with lost as (
    select l.session_id, max(l.until) as until from internal.telemetry_lost(p_from) l group by l.session_id
  )
  select ws.entity_id, e.space_id, coalesce(ws.started_at, ws.created_at), ws.exited_at,
         case
           when ws.outcome = 'completed' then 'finished'
           when ws.status in ('spawning', 'running', 'idle') then 'live'
           when ws.outcome = 'stopped' then 'stopped'
           -- Whatever word tm8 found for it at the time.
           when ws.ended_kind = 'server_restart' or ws.exited_at <= l.until then 'restart'
           when ws.ended_kind = 'credential_revoked' then 'login_revoked'
           when ws.ended_kind in ('stopped_by_operator', 'container_stopped') then 'stopped'
           when ws.ended_kind = 'exited_clean' then 'finished'
           when ws.started_at is null then 'never_launched'
           when ws.ended_kind in ('crashed', 'out_of_memory', 'runtime_lost', 'lost') then 'crashed'
           else 'unknown'
         end,
         ws.ended_kind, ws.model,
         case when b.provider is not null then 'bridge' when g.is_loop then 'loop'
              when ws.project_entity_id is not null then 'project' else 'other' end,
         case when b.provider is null and not g.is_loop then ws.project_entity_id end,
         b.provider
    from public.work_sessions ws
    join public.entities e on e.id = ws.entity_id
    left join lost l on l.session_id = ws.entity_id
    -- The group it answers, or the one its work was asked for in (413).
    left join lateral (
      select br.provider from public.bridges br
       where br.target_id = ws.entity_id or br.entity_id = (
         select o.dst_id from public.edges o
          where o.src_id = ws.entity_id and o.type = 'authored_from' and o.props ? 'bridgeId' limit 1)
       limit 1) b on true
    cross join lateral (select internal.telemetry_loop_of(ws.entity_id) is not null as is_loop) g
   where ws.session_kind = 'agent' and e.deleted_at is null and (p_space_id is null or e.space_id = p_space_id)
     and case when p_live then ws.status in ('spawning', 'running', 'idle') and ws.outcome <> 'completed'
              else coalesce(ws.started_at, ws.created_at) >= p_from and coalesce(ws.started_at, ws.created_at) < p_to end
$$;
revoke all on function internal.telemetry_sessions(uuid, timestamptz, timestamptz, boolean) from public;

create function internal.telemetry_teammate(p_session_id uuid) returns uuid
language sql stable set search_path = public, internal, pg_temp as $$
  select ed.src_id from public.edges ed where ed.dst_id = p_session_id and ed.type = 'participates_in' order by ed.created_at, ed.id limit 1
$$;
revoke all on function internal.telemetry_teammate(uuid) from public;

-- A session as the contract has it, with ids where the names go. `read`: its use was read when it ended.
create function internal.telemetry_session_json(s internal.telemetry_session) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'id', s.id, 'spaceId', s.space_id, 'work', jsonb_build_object('kind', s.work_kind, 'id', s.work_id, 'name', s.provider),
    'teammateId', internal.telemetry_teammate(s.id), 'model', s.model, 'startedAt', s.started_at, 'endedAt', s.ended_at,
    'result', s.result, 'endedKind', s.ended_kind, 'read', ws.usage is not null,
    'contextTokens', internal.telemetry_count(u.said->'lastTurnContextTokens'), 'contextWindow', internal.telemetry_count(u.said->'contextWindow'),
    'costUsd', internal.telemetry_number(u.cost))
    from public.work_sessions ws
   -- Taken out once: every step into a stored document unpacks the whole of it.
   cross join lateral (select ws.usage->'transcript' as said, ws.usage #> '{harness,costUsd}' as cost offset 0) u
   where ws.entity_id = s.id
$$;
revoke all on function internal.telemetry_session_json(internal.telemetry_session) from public;

-- The restarts of a period, oldest first, each with what it cost the Space that is asked about. How many sessions it cut
-- off is not known when one of that Space ended just then and nobody can say why: `certain` is how many it surely was.
-- Why, and how long, is about the machine: only for a server admin.
create function internal.telemetry_restarts(
  p_space_id uuid, p_from timestamptz, p_to timestamptz, p_operator boolean, p_node_id text default null
) returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'sessionsEnded', case when x.doubtful = 0 then x.certain end, 'certain', x.certain, 'recorded', x.recorded,
           'reason', case when p_operator then x.reason end, 'downSeconds', case when p_operator then x.down end) order by x.at), '[]')
    from (
      select r.started_at as at, r.reason, round(extract(epoch from r.started_at - r.away_since)) as down, true as recorded,
             (select count(*) from public.entities e where e.id = any (r.ended_sessions) and (p_space_id is null or e.space_id = p_space_id)) as certain,
             (select count(*) from public.entities e where e.id = any (r.doubtful_sessions) and (p_space_id is null or e.space_id = p_space_id)) as doubtful
        from public.telemetry_starts r
       where r.started_at >= p_from and r.started_at < p_to and (p_node_id is null or r.node_id = p_node_id)
      union all
      select l.at, null, null, false, count(*), 0
        from internal.telemetry_lost(p_from) l join public.entities e on e.id = l.session_id
       where l.start_id is null and l.at < p_to and (p_space_id is null or e.space_id = p_space_id)
       group by l.at) x
   -- The first record is no restart by itself. It is listed for what it cost, and only where it did.
   where x.reason is distinct from 'first_start' or x.certain + x.doubtful > 0
$$;
revoke all on function internal.telemetry_restarts(uuid, timestamptz, timestamptz, boolean, text) from public;

-- Tasks marked working, and whether a live session is working on each (story_tally's rule).
create function internal.telemetry_working_tasks(p_space_id uuid)
returns table (id uuid, has_agent boolean, since timestamptz)
language sql stable set search_path = public, internal, pg_temp as $$
  select t.entity_id, exists (
           select 1 from public.edges w
             join public.entities se on se.id = w.src_id and se.deleted_at is null
             join public.work_sessions ws on ws.entity_id = se.id
            where w.dst_id = t.entity_id and w.type = 'working_on' and (w.props->>'endedAt') is null
              and ws.status in ('spawning', 'running', 'idle')), t.updated_at
    from public.tasks t join public.entities e on e.id = t.entity_id
   where t.work_status = 'working' and e.deleted_at is null and (p_space_id is null or e.space_id = p_space_id)
$$;
revoke all on function internal.telemetry_working_tasks(uuid) from public;

-- Loops that are switched on, each with its last seven runs that came to an end.
-- A run that ended is settled within a minute (385); until then it still runs.
create function internal.telemetry_loops(p_space_id uuid)
returns table (id uuid, state text, last_run_at timestamptz, next_run_at timestamptz, runs bigint, finished bigint, failed bigint, can_run boolean)
language sql stable set search_path = public, internal, pg_temp as $$
  select l.entity_id,
         case
           when l.last_run_at is null and x.runs = 0 and (l.next_run_at is null or l.next_run_at <= now())
             and (l.paused_until is null or l.paused_until <= now()) then 'never_ran'
           when x.last_three_failed = 3 then 'failing'
           when x.failed > 0 then 'shaky'
           when not c.can_run then 'at_risk'
           else 'fine'
         end,
         l.last_run_at, l.next_run_at, x.runs, x.finished, x.failed, c.can_run
    from public.loops l
    join public.entities e on e.id = l.entity_id
    cross join lateral (select internal.loop_acting_identity(l.entity_id) is not null as can_run) c
    cross join lateral (
      select count(*) as runs, count(*) filter (where r.status = 'completed') as finished,
             count(*) filter (where r.status in ('failed', 'timed_out')) as failed,
             count(*) filter (where r.n <= 3 and r.status in ('failed', 'timed_out')) as last_three_failed
        from (select case when q.launch = 'failed' then 'failed' else q.outcome end as status,
                     row_number() over (order by q.fired_at desc, q.id desc) as n
                from public.loop_runs q
               where q.loop_id = l.entity_id and (q.launch = 'failed' or q.outcome is not null)
               order by q.fired_at desc, q.id desc limit 7) r) x
   where l.enabled and e.deleted_at is null and (p_space_id is null or e.space_id = p_space_id)
$$;
revoke all on function internal.telemetry_loops(uuid) from public;

/*
 * Why a session or an answer stopped, from the provider's own words. tm8 stores no
 * code for a provider's limit, so these are the sentences the tools print; the
 * sentence stays where it is and only the answer leaves. Null: something else.
 */
create function internal.telemetry_stop_kind(p_said text) returns text
language sql immutable set search_path = public, internal, pg_temp as $$
  select case
    when p_said ~* '(usage|session|weekly|daily|hour|rate|spending|opus|your) limit|limit (was |has been )?(reached|exceeded)|quota|out of (extra )?usage|credit balance'
      then 'provider_limit'
    when p_said ~* '/login|(login|token|session|credentials?|key)\M.{0,40}\m(expired|revoked|invalid)|(invalid|expired|revoked) .{0,20}((bearer|access|oauth) token|login|credential|(api )?key)|authentication_error|not logged in|sign in again'
      then 'login_failed'
  end
$$;
revoke all on function internal.telemetry_stop_kind(text) from public;

/*
 * What stopped agents in the period. Stops within ten minutes of each other are one: one login that was gone, one
 * limit that was reached. A login serves every model of its tool, a limit is often for one model. `model` is null when
 * several were stopped.
 */
create function internal.telemetry_stops(p_space_id uuid, p_from timestamptz, p_to timestamptz)
returns table (at timestamptz, kind text, model text, sessions bigint, chats bigint)
language sql stable set search_path = public, internal, pg_temp as $$
  with stopped as (
    select ws.exited_at as at, ws.model, ws.agent_tool as tool, ws.entity_id as session_id, null::uuid as chat_id,
           case when ws.ended_kind = 'credential_revoked' then 'login_revoked'
                else internal.telemetry_stop_kind(ws.usage #>> '{transcript,lastApiError}') end as kind
      from public.work_sessions ws join public.entities e on e.id = ws.entity_id
     where ws.session_kind = 'agent' and ws.exited_at >= p_from and ws.exited_at < p_to and (p_space_id is null or e.space_id = p_space_id)
    union all
    select t.completed_at, coalesce(t.model, t.pricing_model), c.agent_tool, null, t.chat_id,
           case when t.failure->>'code' = 'credential_unavailable' then 'login_failed'
                -- How the answer ended, not what it was about.
                else internal.telemetry_stop_kind(concat_ws(' ', t.failure->>'message', right(m.body, 300))) end
      from public.chat_turns t
      join public.chats c on c.entity_id = t.chat_id
      left join public.messages m on m.entity_id = t.agent_message_id
     where t.state = 'error' and t.completed_at >= p_from and t.completed_at < p_to and (p_space_id is null or c.space_id = p_space_id)
  ), known as (
    select s.*, case when s.kind = 'provider_limit' then s.model else s.tool end as of_what from stopped s where s.kind is not null
  ), begun as (
    select k.*, case when k.at - lag(k.at) over w <= interval '10 minutes' then 0 else 1 end as begins
      from known k window w as (partition by k.kind, k.of_what order by k.at)
  ), grouped as (
    select b.*, sum(b.begins) over (partition by b.kind, b.of_what order by b.at) as stop from begun b
  )
  select min(g.at), g.kind, case when count(distinct g.model) = 1 then min(g.model) end, count(distinct g.session_id), count(distinct g.chat_id)
    from grouped g group by g.kind, g.of_what, g.stop
$$;
revoke all on function internal.telemetry_stops(uuid, timestamptz, timestamptz) from public;

/*
 * What the loops of these sessions asked for, against what the sessions started
 * with. Only a loop writes down what it asked for. A setting it leaves open is the
 * same whatever it got. A project is the entity's id.
 *
 * A loop is taken as it stood when the session was made, from its versions (001).
 * An edit within five minutes of the last one, by the same person, is written over
 * it and leaves a gap in the numbers. What stood in the gap is not known, unless
 * the settings are the same on both sides of it. No rows for a session: no loop
 * started it, no version is that old, or nobody knows.
 */
create function internal.telemetry_launch(p_session_ids uuid[])
returns table (session_id uuid, n integer, setting text, asked text, started text, same boolean)
language sql stable set search_path = public, internal, pg_temp as $$
  select ws.entity_id, v.n, v.setting, v.asked, v.started, v.asked is null or v.asked is not distinct from v.started
    from public.work_sessions ws
    join public.entities e on e.id = ws.entity_id
    cross join lateral (select internal.telemetry_loop_of(ws.entity_id) as id) l
    cross join lateral (
      select ev.version, ev.snapshot->'content' as loop from public.entity_versions ev
       where ev.entity_id = l.id and ev.changed_at <= ws.created_at order by ev.changed_at desc limit 1) then_
    left join lateral (
      select ev.version, ev.snapshot->'content' as loop from public.entity_versions ev
       where ev.entity_id = l.id and ev.changed_at > ws.created_at order by ev.changed_at limit 1) next_ on true
    left join public.session_manifests m on m.work_session_id = ws.entity_id
    -- A loop names the folder, a session the project it is in this Space.
    left join lateral (
      select p.entity_id from public.project_projection_details p join public.entities pe on pe.id = p.entity_id
       where p.project_id::text = then_.loop #>> '{config,projectId}' and pe.space_id = e.space_id limit 1) asked_project on true
    cross join lateral (values
      (1, 'model', then_.loop #>> '{config,model}', coalesce(m.manifest #>> '{launch,model}', ws.model)),
      (2, 'effort', then_.loop #>> '{config,reasoningEffort}', m.manifest #>> '{launch,reasoningEffort}'),
      (3, 'project', coalesce(asked_project.entity_id::text, then_.loop #>> '{config,projectId}'), ws.project_entity_id::text),
      (4, 'folder', then_.loop #>> '{config,workdir,mode}', ws.workdir_mode)) v(n, setting, asked, started)
   where ws.entity_id = any (p_session_ids) and then_.loop->>'action' = 'spawn'
     and (next_.version is null or next_.version = then_.version + 1 or next_.loop->'config' = then_.loop->'config')
$$;
revoke all on function internal.telemetry_launch(uuid[]) from public;

-- The chat that cost most in the period; where no tool says what it cost, the one with most answers.
create function internal.telemetry_dearest_chat(p_space_id uuid, p_from timestamptz, p_to timestamptz)
returns table (chat_id uuid, answers bigint, cost numeric)
language sql stable set search_path = public, internal, pg_temp as $$
  select t.chat_id, count(*) filter (where t.state = 'completed'), sum(internal.telemetry_number(t.total_cost_usd))
    from public.chat_turns t join public.entities e on e.id = t.chat_id
   where t.completed_at >= p_from and t.completed_at < p_to and e.deleted_at is null and (p_space_id is null or e.space_id = p_space_id)
   group by t.chat_id having count(*) filter (where t.state = 'completed') > 0
   order by 3 desc nulls last, 2 desc, 1 limit 1
$$;
revoke all on function internal.telemetry_dearest_chat(uuid, timestamptz, timestamptz) from public;

-- The days the totals of 468 cover: from the first record to the day the job last came through. Of any other day nothing is known.
create function internal.telemetry_usage_known() returns daterange
language sql stable set search_path = public, internal, pg_temp as $$
  select case when k.until is null then 'empty' else daterange(k.since, greatest(k.since, k.until), '[]') end
    from (select least((min(r.started_at) at time zone 'UTC')::date, (select min(u.day) from public.telemetry_usage u where u.source_kind = 'work_session')) as since,
                 (max(r.totals_at) at time zone 'UTC')::date as until
            from public.telemetry_starts r) k
$$;
revoke all on function internal.telemetry_usage_known() from public;

-- Null: the tools said nothing about tokens.
create function internal.telemetry_tokens(p_input numeric, p_cache_read numeric, p_cache_write numeric, p_output numeric) returns jsonb
language sql immutable set search_path = public, internal, pg_temp as $$
  select case when num_nonnulls(p_input, p_cache_read, p_cache_write, p_output) > 0 then
    jsonb_build_object('input', p_input, 'cacheRead', p_cache_read, 'cacheWrite', p_cache_write, 'output', p_output) end
$$;
revoke all on function internal.telemetry_tokens(numeric, numeric, numeric, numeric) from public;

-- What is in none of the totals of the period: ended sessions nobody read, and sessions and chats that could not be added.
-- `silent`: their tool does not report any use.
create function internal.telemetry_unread(p_space_id uuid, p_from timestamptz, p_to timestamptz)
returns table (source_id uuid, teammate_id uuid, silent boolean)
language sql stable set search_path = public, internal, pg_temp as $$
  select ws.entity_id, internal.telemetry_teammate(ws.entity_id), coalesce(ws.agent_tool, '') not in ('claude-code', 'codex')
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id
   where ws.session_kind = 'agent' and ws.started_at is not null
     and ws.exited_at >= p_from and ws.exited_at < p_to and (p_space_id is null or e.space_id = p_space_id)
     and (ws.usage is null or (not exists (select 1 from public.telemetry_usage u where u.source_id = ws.entity_id)
       -- No model answered in it: then it used nothing, and that is known.
       and not (ws.usage_source = 'claude_transcript' and case when jsonb_typeof(ws.usage #> '{transcript,byModel}') = 'object'
                then (ws.usage #> '{transcript,byModel}') - '<synthetic>' = '{}' else false end)))
  union all
  select distinct t.chat_id, c.teammate_id, false
    from public.chat_turns t join public.chats c on c.entity_id = t.chat_id
   where t.usage is not null and t.completed_at >= p_from and t.completed_at < p_to and (p_space_id is null or c.space_id = p_space_id)
     and not exists (select 1 from public.telemetry_usage u where u.source_id = t.chat_id and u.day = (t.completed_at at time zone 'UTC')::date)
$$;
revoke all on function internal.telemetry_unread(uuid, timestamptz, timestamptz) from public;

-- Spells of ten minutes or more in which swap was nearly full or the load above the cores, on one server. A dip or a
-- gap of up to a minute does not end a spell. `spell` is null when there is no reading of it.
create function internal.telemetry_spells(p_node_id text, p_from timestamptz, p_to timestamptz) returns table (what text, spell jsonb)
language sql stable set search_path = public, internal, pg_temp as $$
  with s as materialized (
    select s.at, s.step_seconds, s.swap_used * 10 > s.swap_total * 8 as swap, s.load_1m > s.cores as load
      from public.telemetry_samples s join public.telemetry_starts r on r.id = s.start_id
     where s.step_seconds in (15, 300) and r.node_id = p_node_id and s.at >= p_from and s.at < p_to
  ), high as (
    select w.what, s.at, s.at + make_interval(secs => s.step_seconds) as until
      from s cross join lateral (values ('swap', s.swap), ('load', s.load)) w(what, is_high) where w.is_high
  ), marked as (
    select h.*, case when h.at <= lag(h.until) over (partition by h.what order by h.at) + interval '1 minute' then 0 else 1 end as begins from high h
  ), spells as (
    select m.what, max(m.until) as ended from (select k.*, sum(k.begins) over (partition by k.what order by k.at) as n from marked k) m
     group by m.what, m.n having max(m.until) - min(m.at) >= interval '10 minutes'
  )
  select w.what, case when w.read then (
           select jsonb_build_object('times', count(*), 'lastAt', max(p.ended), 'open', coalesce(max(p.ended) >= p_to - interval '1 minute', false))
             from spells p where p.what = w.what) end
    from (values ('swap', exists (select 1 from s where s.swap is not null)), ('load', exists (select 1 from s where s.load is not null))) w(what, read)
$$;
revoke all on function internal.telemetry_spells(text, timestamptz, timestamptz) from public;

-- -----------------------------------------------------------------------------
-- 3. The reads.
-- -----------------------------------------------------------------------------

-- Names for the ids below: `{id: {kind, title}}`, without the ones this reader cannot open.
create function public.read_telemetry_names(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_object_agg(c.id, jsonb_build_object('kind', c.kind,
           'title', coalesce(c.content->>'display_name', internal.entity_display_title(c.content)))), '{}')
    -- `offset 0`: otherwise the content is made again for each time it is named above.
    from (select e.id, e.kind, internal.entity_content(e.id) as content
            from public.entities e where e.id = any (p_ids) and internal.entity_readable(e.id) offset 0) c
$$;
revoke all on function public.read_telemetry_names(uuid[]) from public;
grant execute on function public.read_telemetry_names(uuid[]) to tm8_app;

create function public.read_telemetry_overview(p_space_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  v_operator boolean;
begin
  perform internal.require_telemetry_reader(p_space_id);
  v_operator := internal.is_server_operator();
  return jsonb_build_object(
    'operator', v_operator,
    'sessions', (
      with s as materialized (select x.result, (x.started_at at time zone 'UTC')::date as day from internal.telemetry_sessions(p_space_id, p_from, p_to) x)
      select jsonb_build_object(
        'started', (select count(*) from s),
        'results', internal.telemetry_counts(array(select s.result from s)),
        'byDay', (select jsonb_agg(jsonb_build_object('day', d.day,
                    'results', internal.telemetry_counts(array(select s.result from s where s.day = d.day))) order by d.day)
                    from internal.telemetry_days(p_from, p_to) d(day)))),
    'restarts', internal.telemetry_restarts(p_space_id, p_from, p_to, v_operator),
    'tasks', (select jsonb_build_object('working', count(*), 'withLiveAgent', count(*) filter (where t.has_agent))
                from internal.telemetry_working_tasks(p_space_id) t),
    'loops', (select jsonb_build_object('on', count(*), 'neverRan', count(*) filter (where l.state = 'never_ran'),
                       'failing', count(*) filter (where l.state = 'failing')) from internal.telemetry_loops(p_space_id) l),
    'dearestChat', (select jsonb_build_object('chatId', c.chat_id, 'answers', c.answers, 'costUsd', c.cost)
                      from internal.telemetry_dearest_chat(p_space_id, p_from, p_to) c));
end
$$;
revoke all on function public.read_telemetry_overview(uuid, timestamptz, timestamptz) from public;
grant execute on function public.read_telemetry_overview(uuid, timestamptz, timestamptz) to tm8_app;

create function public.read_telemetry_sessions(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_telemetry_reader(p_space_id);
  return (
    with s as materialized (select * from internal.telemetry_sessions(p_space_id, p_from, p_to))
    select jsonb_build_object(
      'started', (select count(*) from s),
      'byWork', coalesce((
        select jsonb_agg(jsonb_build_object('work', g.work, 'results', g.results) order by g.n desc, g.work->>'kind', g.work->>'id')
          from (select jsonb_build_object('kind', s.work_kind, 'id', s.work_id, 'name', s.provider) as work,
                       internal.telemetry_counts(array_agg(s.result)) as results, count(*) as n
                  from s group by s.work_kind, s.work_id, s.provider) g), '[]'),
      'byModel', coalesce((
        select jsonb_agg(jsonb_build_object('model', g.model, 'results', g.results) order by g.n desc, g.model)
          from (select s.model, internal.telemetry_counts(array_agg(s.result)) as results, count(*) as n from s group by s.model) g), '[]'),
      'items', coalesce((
        select jsonb_agg(internal.telemetry_session_json(row(n.*)::internal.telemetry_session) order by n.started_at desc, n.id desc)
          from (select * from s order by s.started_at desc, s.id desc limit p_limit) n), '[]'),
      'live', coalesce((
        select jsonb_agg(internal.telemetry_session_json(row(n.*)::internal.telemetry_session) order by n.started_at desc, n.id desc)
          from internal.telemetry_sessions(p_space_id, p_from, p_to, true) n), '[]')));
end
$$;
revoke all on function public.read_telemetry_sessions(uuid, timestamptz, timestamptz, integer) from public;
grant execute on function public.read_telemetry_sessions(uuid, timestamptz, timestamptz, integer) to tm8_app;

create function public.read_telemetry_session(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  v_space uuid;
  ws public.work_sessions;
  v_at timestamptz;
begin
  select e.space_id into v_space from public.entities e where e.id = p_session_id and e.kind = 'work_session' and e.deleted_at is null;
  select * into ws from public.work_sessions w where w.entity_id = p_session_id and w.session_kind = 'agent';
  -- One answer for a session that is not there and for one in another Space.
  if ws.entity_id is null or not internal.is_space_member(v_space) then
    raise exception 'no such agent session' using errcode = 'P0002';
  end if;
  v_at := coalesce(ws.started_at, ws.created_at);
  return jsonb_build_object(
    'session', (select internal.telemetry_session_json(row(s.*)::internal.telemetry_session)
                  from internal.telemetry_sessions(v_space, v_at, v_at + interval '1 microsecond') s where s.id = p_session_id),
    'tools', case when jsonb_typeof(ws.usage #> '{transcript,tools}') = 'array' then (
      select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'calls', x.calls) order by x.calls desc, x.name), '[]')
        from (select t->>'name' as name, internal.telemetry_count(t->'count') as calls from jsonb_array_elements(ws.usage #> '{transcript,tools}') t) x
       where x.name is not null and x.calls is not null) end,
    'launch', (select jsonb_agg(jsonb_build_object('setting', l.setting, 'asked', l.asked, 'started', l.started, 'same', l.same) order by l.n)
                 from internal.telemetry_launch(array[p_session_id]) l),
    'steps', (
      select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'step', x.step, 'entityId', x.id) order by x.at, x.n, x.id), '[]')
        from (
          select ws.started_at as at, 'started' as step, null::uuid as id, 0 as n where ws.started_at is not null
          union all
          -- Everything made in a session says so (308), a form and a pull request too. Messages are the talk around it.
          select made.created_at, case made.kind when 'form' then 'asked' when 'pull_request' then 'pull_request' else 'made' end, made.id, 1
            from public.edges a join public.entities made on made.id = a.src_id
           where a.dst_id = p_session_id and a.type = 'authored_from' and made.deleted_at is null
             and made.kind not in ('message', 'commit', 'work_session', 'chat')
          union all
          select r.submitted_at, 'answered', r.form_id, 2
            from public.edges a join public.form_responses r on r.form_id = a.src_id and r.is_current and r.submitted_at is not null
           where a.dst_id = p_session_id and a.type = 'authored_from'
          union all
          select c.created_at, 'completed', c.entity_id, 3 from public.activity c
           where c.work_session_id = p_session_id and c.verb = 'completed' and c.entity_id is not null
          union all
          select ws.exited_at, 'ended', null, 4 where ws.exited_at is not null
        ) x));
end
$$;
revoke all on function public.read_telemetry_session(uuid) from public;
grant execute on function public.read_telemetry_session(uuid) to tm8_app;

create function public.read_telemetry_usage(p_space_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  v_days date[] := array(select d from internal.telemetry_days(p_from, p_to) d order by d);
  v_known daterange := internal.telemetry_usage_known();
begin
  perform internal.require_telemetry_reader(p_space_id);
  return (
    with u as materialized (
      select x.*, internal.telemetry_total(x.input_tokens, x.cache_read_tokens, x.cache_write_tokens, x.output_tokens) as total
        from public.telemetry_usage x
       where x.day = any (v_days) and x.day <@ v_known and (p_space_id is null or x.space_id = p_space_id)
    ), unread as materialized (
      select * from internal.telemetry_unread(p_space_id, p_from, p_to)
    ), used_by as (
      select u.teammate_id, u.counting, sum(u.input_tokens) as input, sum(u.cache_read_tokens) as cache_read,
             sum(u.cache_write_tokens) as cache_write, sum(u.output_tokens) as output, sum(u.cost_usd) as cost, sum(u.total) as total
        from u group by u.teammate_id, u.counting
    ), not_read_of as (
      select x.teammate_id, sum(x.sessions) as sessions, bool_and(x.silent) as silent
        from (select n.teammate_id, 1 as sessions, n.silent from unread n
              union all
              -- A chat whose tool says nothing about its use was not free either.
              select c.teammate_id, 0, true from public.chat_turns t join public.chats c on c.entity_id = t.chat_id
               where t.state = 'completed' and t.usage is null and t.completed_at >= p_from and t.completed_at < p_to
                 and (p_space_id is null or c.space_id = p_space_id)) x
       group by x.teammate_id
    ), loop_use as (
      select internal.telemetry_loop_of(u.source_id) as loop_id, u.counting, sum(u.input_tokens) as input, sum(u.cache_read_tokens) as cache_read,
             sum(u.cache_write_tokens) as cache_write, sum(u.output_tokens) as output, sum(u.cost_usd) as cost, sum(u.total) as total
        from u where u.source_kind = 'work_session' group by 1, 2
    ), by_day as (
      select u.model, u.counting, u.day, sum(u.total) as tokens from u group by u.model, u.counting, u.day
    ), stops as materialized (
      select s.kind from internal.telemetry_stops(p_space_id, p_from, p_to) s
    )
    select jsonb_build_object(
      'days', to_jsonb(v_days),
      'totals', coalesce((
        select jsonb_agg(jsonb_build_object('counting', g.counting, 'tokens', g.tokens, 'costUsd', g.cost) order by g.counting)
          from (select u.counting, internal.telemetry_tokens(sum(u.input_tokens), sum(u.cache_read_tokens), sum(u.cache_write_tokens), sum(u.output_tokens)) as tokens,
                       sum(u.cost_usd) as cost from u group by u.counting) g), '[]'),
      'byModel', coalesce((
        -- Null on a day that is not known, and on one with an answer whose tool said nothing about tokens.
        select jsonb_agg(jsonb_build_object('model', g.model, 'counting', g.counting, 'tokens', g.tokens,
                 'missing', case when g.all_known then 'not_reported' else 'not_recorded' end) order by g.total desc nulls last, g.model)
          from (select m.model, m.counting, sum(b.tokens) as total, bool_and(d.day <@ v_known) as all_known,
                       array_agg(case when d.day <@ v_known then case when b.day is null then 0 else b.tokens end end order by d.day) as tokens
                  from (select distinct u.model, u.counting from u) m cross join unnest(v_days) d(day)
                  left join by_day b on b.model = m.model and b.counting = m.counting and b.day = d.day
                 group by m.model, m.counting) g), '[]'),
      'byTeammate', coalesce((
        select jsonb_agg(jsonb_build_object('teammateId', g.teammate_id, 'counting', g.counting, 'tokens', g.tokens, 'costUsd', g.cost,
                 'sessionsNotRead', g.not_read, 'silent', g.silent) order by g.total desc nulls last, g.teammate_id)
          from (select b.teammate_id, b.counting, internal.telemetry_tokens(b.input, b.cache_read, b.cache_write, b.output) as tokens, b.cost,
                       b.total, coalesce(n.sessions, 0) as not_read, b.total is null as silent
                  from used_by b left join not_read_of n on n.teammate_id is not distinct from b.teammate_id
                union all
                select n.teammate_id, null, null, null, null, n.sessions, n.silent from not_read_of n
                 where not exists (select 1 from used_by b where b.teammate_id is not distinct from n.teammate_id)) g), '[]'),
      'loops', coalesce((
        select jsonb_agg(jsonb_build_object('loopId', g.loop_id, 'counting', g.counting,
                 'tokens', internal.telemetry_tokens(g.input, g.cache_read, g.cache_write, g.output), 'costUsd', g.cost,
                 'runs', (select count(*) from public.loop_runs r where r.loop_id = g.loop_id and r.launch = 'fired' and r.fired_at >= p_from and r.fired_at < p_to),
                 'sessionsNotRead', (select count(*) from unread n where internal.telemetry_loop_of(n.source_id) = g.loop_id))
                 order by g.total desc nulls last, g.loop_id)
          from (select * from loop_use l where l.loop_id is not null order by l.total desc nulls last, l.loop_id limit 5) g), '[]'),
      'chat', (
        select jsonb_build_object('chatId', c.chat_id, 'costUsd', c.cost,
                 -- A chat that changed tools counts the way of the one that did most.
                 'used', (select jsonb_build_object('counting', g.counting, 'tokens', g.tokens)
                            from (select u.counting, internal.telemetry_tokens(sum(u.input_tokens), sum(u.cache_read_tokens), sum(u.cache_write_tokens), sum(u.output_tokens)) as tokens,
                                         sum(u.total) as total
                                    from u where u.source_id = c.chat_id group by u.counting) g order by g.total desc nulls last limit 1),
                 'answers', (select jsonb_agg(jsonb_build_object('turnId', t.turn_id, 'at', t.completed_at, 'failed', t.state = 'error', 'costUsd', internal.telemetry_number(t.total_cost_usd))
                                      order by t.completed_at, t.turn_ordinal)
                               from public.chat_turns t where t.chat_id = c.chat_id and t.completed_at >= p_from and t.completed_at < p_to))
          from internal.telemetry_dearest_chat(p_space_id, p_from, p_to) c),
      'sessionsNotRead', (select count(*) from unread),
      'limitsSeen', (select count(*) from stops s where s.kind = 'provider_limit'),
      'loginsFailed', (select count(*) from stops s where s.kind <> 'provider_limit')));
end
$$;
revoke all on function public.read_telemetry_usage(uuid, timestamptz, timestamptz) from public;
grant execute on function public.read_telemetry_usage(uuid, timestamptz, timestamptz) to tm8_app;

create function public.read_telemetry_delivery(p_space_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_telemetry_reader(p_space_id);
  return jsonb_build_object(
    'pullRequests', coalesce((
      select jsonb_agg(jsonb_build_object('repo', g.repo, 'total', g.total,
               'checks', jsonb_build_object('unknown', g.unknown, 'pending', g.pending, 'passing', g.passing, 'failing', g.failing),
               'open', g.open, 'merged', g.merged, 'closed', g.closed) order by g.total desc, g.repo)
        from (select case when p_space_id is not null or pr.space_id = any (internal.member_space_ids()) then pr.repo end as repo,
                     count(*) as total,
                     count(*) filter (where pr.ci_status is null) as unknown, count(*) filter (where pr.ci_status = 'pending') as pending,
                     count(*) filter (where pr.ci_status = 'passing') as passing, count(*) filter (where pr.ci_status = 'failing') as failing,
                     count(*) filter (where pr.state in ('open', 'draft')) as open, count(*) filter (where pr.state = 'merged') as merged,
                     count(*) filter (where pr.state = 'closed') as closed
                from public.pull_requests pr join public.entities e on e.id = pr.entity_id
               where e.deleted_at is null and (p_space_id is null or pr.space_id = p_space_id) and pr.created_at < p_to
                 and (pr.updated_at >= p_from or pr.state in ('open', 'draft'))
               group by 1) g), '[]'),
    'loops', coalesce((
      select jsonb_agg(jsonb_build_object('loopId', l.id, 'state', l.state, 'lastRunAt', l.last_run_at, 'nextRunAt', l.next_run_at,
               'recent', jsonb_build_object('runs', l.runs, 'finished', l.finished, 'failed', l.failed), 'canRun', l.can_run)
               order by array_position(array['never_ran', 'failing', 'shaky', 'at_risk', 'fine'], l.state), l.next_run_at, l.id)
        from internal.telemetry_loops(p_space_id) l), '[]'),
    'doneTasks', (
      select jsonb_build_object('total', count(*), 'noCriteria', count(*) filter (where c.n = 0),
               'allTicked', count(*) filter (where c.n > 0 and c.ticked = c.n), 'someOpen', count(*) filter (where c.ticked < c.n))
        from public.tasks t join public.entities e on e.id = t.entity_id
        cross join lateral (select count(*) as n, count(*) filter (where a.item->>'done' = 'true') as ticked
                              from jsonb_array_elements(t.acceptance_criteria) a(item)) c
       where t.work_status = 'done' and e.deleted_at is null and (p_space_id is null or e.space_id = p_space_id)),
    'leadTime', (
      with merged as (
        -- The events of the period, once, by their time. Looked up for each pull request, the log would be read once for each.
        select s.id, max(v.occurred_at) as at
          from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
         where v.occurred_at >= p_from and v.occurred_at < p_to and (p_space_id is null or v.space_id = p_space_id)
           and v.event_type = 'git.pr_state_changed' and v.payload->>'state' = 'merged'
         group by s.id
      )
      select jsonb_build_object('pullRequests', count(*),
               'buildHours', percentile_cont(0.5) within group (order by extract(epoch from m.opened_at - m.began_at) / 3600),
               'openHours', percentile_cont(0.5) within group (order by extract(epoch from m.merged_at - m.opened_at) / 3600))
        from (select pr.created_at as opened_at, x.at as merged_at,
                     -- A session that began after it only took it over.
                     (select case when coalesce(ws.started_at, ws.created_at) <= pr.created_at then coalesce(ws.started_at, ws.created_at) end
                        from public.work_sessions ws where ws.entity_id = internal.pr_owning_session(pr.entity_id)) as began_at
                from merged x join public.pull_requests pr on pr.entity_id = x.id join public.entities e on e.id = pr.entity_id
               where pr.state = 'merged' and e.deleted_at is null and (p_space_id is null or pr.space_id = p_space_id)) m));
end
$$;
revoke all on function public.read_telemetry_delivery(uuid, timestamptz, timestamptz) from public;
grant execute on function public.read_telemetry_delivery(uuid, timestamptz, timestamptz) to tm8_app;

-- `p_calls_kept_days`: how long this server keeps connector calls (346); 0 is for ever.
create function public.read_telemetry_security(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_calls_kept_days integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  v_days date[] := array(select d from internal.telemetry_days(p_from, p_to) d order by d);
  -- The first whole day of calls there is. A server that keeps this record was calling before, or had nothing to keep.
  v_since date;
begin
  perform internal.require_telemetry_reader(p_space_id, true);
  select greatest(
           coalesce(least((select (min(a.occurred_at) at time zone 'UTC')::date from public.mcp_call_audit a),
                          (select (min(r.started_at) at time zone 'UTC')::date from public.telemetry_starts r)), 'infinity'),
           case when p_calls_kept_days > 0 then ((now() - make_interval(days => p_calls_kept_days)) at time zone 'UTC')::date + 1 else '-infinity' end)
    into v_since;
  return (
    with calls as materialized (
      select a.outcome, a.deny_reason, (a.occurred_at at time zone 'UTC')::date as day from public.mcp_call_audit a
       where a.occurred_at >= p_from and a.occurred_at < p_to and (p_space_id is null or a.space_id = p_space_id)
         and a.outcome in ('succeeded', 'failed', 'denied')
    ), daily as (
      select k.outcome, array_agg(case when d.day >= v_since then coalesce(n.calls, 0) end order by d.day) as counts
        from unnest(array['succeeded', 'failed', 'denied']) k(outcome) cross join unnest(v_days) d(day)
        left join (select c.outcome, c.day, count(*) as calls from calls c group by c.outcome, c.day) n on n.outcome = k.outcome and n.day = d.day
       group by k.outcome
    )
    select jsonb_build_object(
      'stops', coalesce((
        select jsonb_agg(jsonb_build_object('at', s.at, 'kind', s.kind, 'model', s.model, 'sessions', s.sessions, 'chats', s.chats) order by s.at desc, s.kind)
          from internal.telemetry_stops(p_space_id, p_from, p_to) s), '[]'),
      'days', to_jsonb(v_days),
      'calls', (select jsonb_object_agg(d.outcome, to_jsonb(d.counts)) from daily d),
      'refusals', coalesce((
        select jsonb_agg(jsonb_build_object('reason', g.deny_reason, 'calls', g.n) order by g.n desc, g.deny_reason)
          from (select c.deny_reason, count(*) as n from calls c where c.outcome = 'denied' and c.day >= v_since group by c.deny_reason) g), '[]'),
      'approvals', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'at', a.created_at, 'entityId', a.entity_id, 'askedBy', a.requested_by,
                 -- `cleared`: tm8 closed it (266). Whatever else comes one day is not known, and no answer is made up for it.
                 'answer', case a.status when 'open' then 'waiting' when 'acknowledged' then 'waiting' when 'resolved' then 'resolved'
                                         when 'dismissed' then 'dismissed' when 'cleared' then 'done' else 'unknown' end,
                 'ask', case when internal.entity_readable(a.entity_id) then a.reason end,
                 'answeredAt', case when a.status not in ('open', 'acknowledged') then a.resolved_at end) order by a.created_at desc, a.id)
          from (select q.* from public.attention_requests q join public.entities e on e.id = q.entity_id
                 where q.action_type = 'approve' and e.deleted_at is null and q.created_at >= p_from and q.created_at < p_to
                   and (p_space_id is null or q.space_id = p_space_id)
                 order by q.created_at desc, q.id limit 100) a), '[]')));
end
$$;
revoke all on function public.read_telemetry_security(uuid, timestamptz, timestamptz, integer) from public;
grant execute on function public.read_telemetry_security(uuid, timestamptz, timestamptz, integer) to tm8_app;

-- Ten of the twelve conditions. Nothing records the other two, and the server says so.
create function public.read_telemetry_alerts(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_node_id text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  v_operator boolean;
begin
  perform internal.require_telemetry_reader(p_space_id);
  v_operator := internal.is_server_operator();
  return (
    with stops as materialized (select * from internal.telemetry_stops(p_space_id, p_from, p_to)),
         spells as materialized (select x.* from internal.telemetry_spells(p_node_id, p_from, p_to) x where v_operator)
    select jsonb_build_object(
      'operator', v_operator,
      'restart_ended_sessions', (
        select jsonb_build_object('times', count(*), 'affected', coalesce(sum((r->>'certain')::integer), 0), 'lastAt', max((r->>'at')::timestamptz),
                 'open', coalesce(max((r->>'at')::timestamptz) >= p_to - interval '1 hour', false))
          from jsonb_array_elements(internal.telemetry_restarts(p_space_id, p_from, p_to, false)) r where (r->>'certain')::integer > 0),
      'swap_high', (select x.spell from spells x where x.what = 'swap'),
      'load_high', (select x.spell from spells x where x.what = 'load'),
      'working_task_no_agent', (
        select jsonb_build_object('times', count(*), 'open', count(*) > 0) from internal.telemetry_working_tasks(p_space_id) t
         where not t.has_agent and t.since < now() - interval '1 hour'),
      'loop_did_not_run', (
        select jsonb_build_object('times', count(*), 'open', count(*) > 0, 'lastAt', max(l.last_run_at)) from internal.telemetry_loops(p_space_id) l
         where l.state = 'never_ran' or (not l.can_run and l.next_run_at <= now())),
      'loop_failing', (
        select jsonb_build_object('times', count(*), 'open', count(*) > 0, 'lastAt', max(l.last_run_at)) from internal.telemetry_loops(p_space_id) l where l.state = 'failing'),
      'launch_differs', (
        -- All of them in one query: asked for each session, Postgres would plan it anew for each.
        select jsonb_build_object('times', count(*), 'open', count(*) > 0, 'lastAt', max(coalesce(ws.started_at, ws.created_at)))
          from public.work_sessions ws where ws.entity_id in (
            select l.session_id from internal.telemetry_launch(array(
              select s.id from internal.telemetry_sessions(p_space_id, p_from, p_to) s where s.work_kind = 'loop')) l where not l.same)),
      'checks_not_read', (
        select jsonb_build_object('times', count(*), 'open', count(*) > 0) from public.pull_requests pr join public.entities e on e.id = pr.entity_id
         where pr.ci_status is null and pr.state in ('open', 'draft') and pr.created_at < now() - interval '1 hour'
           and e.deleted_at is null and (p_space_id is null or pr.space_id = p_space_id)),
      'login_stopped', (
        select jsonb_build_object('times', count(*), 'affected', coalesce(sum(s.sessions + s.chats), 0), 'lastAt', max(s.at),
                 'open', coalesce(max(s.at) >= p_to - interval '1 day', false))
          from stops s where s.kind <> 'provider_limit'),
      'provider_limit', (
        select jsonb_build_object('times', count(*), 'affected', coalesce(sum(s.sessions + s.chats), 0), 'lastAt', max(s.at),
                 'open', coalesce(max(s.at) >= p_to - interval '1 day', false))
          from stops s where s.kind = 'provider_limit')));
end
$$;
revoke all on function public.read_telemetry_alerts(uuid, timestamptz, timestamptz, text) from public;
grant execute on function public.read_telemetry_alerts(uuid, timestamptz, timestamptz, text) to tm8_app;

-- One server over a period, in steps of `p_step` from `p_from`. A step without a sample is not in the answer.
create function public.read_telemetry_server(p_node_id text, p_from timestamptz, p_to timestamptz, p_step interval) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_server_operator('read the numbers of this server');
  return jsonb_build_object(
    'start', (select jsonb_build_object('at', r.started_at, 'reason', r.reason) from public.telemetry_starts r
               where r.node_id = p_node_id order by r.started_at desc limit 1),
    'restarts', internal.telemetry_restarts(null, p_from, p_to, true, p_node_id),
    'samples', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select date_bin(p_step, s.at, p_from) as at, avg(s.cpu_percent) as "cpuPercent",
               avg(100.0 * s.memory_used / nullif(s.memory_total, 0)) as "memoryPercent", avg(100.0 * s.swap_used / nullif(s.swap_total, 0)) as "swapPercent",
               avg(s.waiting_percent) as "waitingPercent", avg(s.load_1m) as load, avg(s.db_in_use) as "databaseInUse", avg(s.db_waiting) as "databaseWaiting",
               avg(s.reads_waiting) as "readsWaiting", avg(s.connections) as connections, max(s.event_delay_ms) as "eventDelayMs"
          from public.telemetry_samples s join public.telemetry_starts r on r.id = s.start_id
         where s.step_seconds in (15, 300) and r.node_id = p_node_id and s.at >= p_from and s.at < p_to
         group by 1) x), '[]'),
    'requests', coalesce((
      with q as (
        select date_bin(p_step, q.at, p_from) as at, q.answered, q.refused, q.timed_out, q.database_failed, q.other_failed, q.took
          from public.telemetry_requests q join public.telemetry_starts r on r.id = q.start_id
         where q.step_seconds in (60, 300) and r.node_id = p_node_id and q.at >= p_from and q.at < p_to
      ), bars as (
        select b.at, array_agg(b.n order by b.bar) as took
          from (select q.at, u.bar, sum(u.n) as n from q cross join lateral unnest(q.took) with ordinality u(n, bar) group by 1, 2) b group by b.at
      )
      select jsonb_agg(jsonb_build_object('at', g.at, 'answered', g.answered, 'refused', g.refused, 'timedOut', g.timed_out, 'database', g.database_failed,
               'other', g.other_failed, 'took', bars.took))
        from (select q.at, sum(q.answered) as answered, sum(q.refused) as refused, sum(q.timed_out) as timed_out, sum(q.database_failed) as database_failed,
                     sum(q.other_failed) as other_failed from q group by q.at) g join bars on bars.at = g.at), '[]'),
    -- The runs of tm8 that began in the period, and the one that is going on.
    'jobs', coalesce((
      select jsonb_agg(jsonb_build_object('since', r.started_at, 'jobs', r.jobs) order by r.started_at)
        from public.telemetry_starts r
       where r.node_id = p_node_id and (r.started_at >= p_from and r.started_at < p_to or r.started_at = (
         select max(l.started_at) from public.telemetry_starts l where l.node_id = p_node_id))), '[]'));
end
$$;
revoke all on function public.read_telemetry_server(text, timestamptz, timestamptz, interval) from public;
grant execute on function public.read_telemetry_server(text, timestamptz, timestamptz, interval) to tm8_app;

reset role;
