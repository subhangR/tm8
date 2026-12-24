-- =============================================================================
-- 490  AGENTS THAT GO ON WHILE TM8 RESTARTS (session host, step 1).
--
-- The agents of a server are children of tm8 itself, or a small program beside it
-- holds them: the host. With a host they go on while tm8 restarts. An agent's token
-- (465), the record of a start (467) and the list of who comes back (480) go by a
-- restart that ends everybody. Here is what they need to know when it does not:
-- whose agents they are, that their tokens have to last, who was not ended by a
-- restart, and that a host can end too.
--
-- WITHOUT A HOST nothing is different: the server hands over nothing new, and every
-- function answers as before. An older tm8 works on this database as well. What it
-- calls has the same name, arguments and answer; new arguments come last and may be
-- left out.
--
-- WHO LIVES the server says, which hears it from the host. A row can read `running`
-- for minutes after its process is gone. So a door that is about live agents is
-- given their ids, and looks whether the record agrees.
--
-- WHOSE THEY ARE this database says, and nobody else. The person is the one the
-- agent's own token is for, as in 480, and never the server's owner.
--
-- NEVER TWO OF ONE AGENT. Nobody whom a host kept is put on the list. An ending and
-- its place on the list are one transaction. And whatever began after a host was lost
-- lives in the next one, so the end of the first says nothing about it.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Whose agents they are.
-- -----------------------------------------------------------------------------
/*
 * The token that the agent of a session works with, and the person it is for: whoever started or last resumed it (480).
 * Nothing when it was taken away, or when that person lost their place. That it has run out is no reason: 480 brings
 * such an agent back, with a new one.
 */
create function internal.agent_access(p_session_id uuid) returns table (token_id uuid, identity_id text, via_link_id uuid)
language sql stable set search_path = public, internal, pg_temp as $$
  select a.id, acc.identity_id, a.via_link_id
    from public.auth_sessions a
    join public.entities e on e.id = a.work_session_id
    join public.accounts acc on acc.id = a.account_id and acc.status = 'active'
    join public.members m on m.identity_id = acc.identity_id and m.space_id = e.space_id and m.status = 'active'
   where a.work_session_id = p_session_id and a.kind = 'agent' and a.revoked_at is null
$$;
revoke all on function internal.agent_access(uuid) from public;

/*
 * Every session that the record has as live on this server, and the person tm8 acts for when it writes about it. For an
 * agent that is the one above. For a terminal or a tool run it is whoever opened it, or the person of the agent that did.
 * `identityId` null: nobody, any more.
 */
create function public.live_session_claims(p_node_id text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_come_back_worker();
  return (
    select coalesce(jsonb_agg(jsonb_build_object('sessionId', ws.entity_id, 'kind', ws.session_kind, 'status', ws.status, 'spaceId', e.space_id,
             'identityId', coalesce(opened.identity_id, agent.identity_id), 'viaLinkId', agent.via_link_id) order by ws.entity_id), '[]')
      from public.work_sessions ws
      join public.entities e on e.id = ws.entity_id
      left join lateral (
        select m.identity_id from public.members m join public.accounts acc on acc.identity_id = m.identity_id and acc.status = 'active'
         where m.entity_id = e.created_by and m.status = 'active' and ws.session_kind <> 'agent') opened on true
      left join lateral internal.agent_access(case ws.session_kind when 'agent' then ws.entity_id else e.parent_id end) agent on true
     where ws.node_id = p_node_id and internal.work_session_process_recorded_live(ws.status, e.deleted_at));
end
$$;
revoke all on function public.live_session_claims(text) from public;
grant execute on function public.live_session_claims(text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 2. Their tokens. Each resume gives an agent a new one. One that is never resumed keeps the one it began with.
-- -----------------------------------------------------------------------------
/*
 * Moves the end of their tokens on to `p_until`, for the agents among `p_live`: the sessions that the server sees alive. A
 * token that was taken away or has run out stays as it is, and so does that of a tool run, which has the time of its tool.
 * One that came through a space link never outlasts the link's (256). Written once a day for each, however often it is
 * asked. Gives how many it moved.
 */
create function public.renew_live_agent_tokens(p_node_id text, p_live uuid[], p_until timestamptz) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_moved integer;
begin
  perform internal.require_come_back_worker();
  with due as (
    select t.id, least(p_until, link.expires_at) as until
      from public.work_sessions ws
      join public.entities e on e.id = ws.entity_id
      cross join lateral internal.agent_access(ws.entity_id) a
      join public.auth_sessions t on t.id = a.token_id
      left join public.auth_sessions link on link.id = t.parent_session_id
     where ws.entity_id = any (p_live) and ws.node_id = p_node_id and ws.session_kind = 'agent'
       and internal.work_session_process_recorded_live(ws.status, e.deleted_at)
       and t.expires_at > now() and t.expires_at < least(p_until, link.expires_at) - interval '1 day'
  )
  update public.auth_sessions t set expires_at = due.until from due where t.id = due.id and t.revoked_at is null;
  get diagnostics v_moved = row_count;
  return v_moved;
end
$$;
revoke all on function public.renew_live_agent_tokens(text, uuid[], timestamptz) from public;
grant execute on function public.renew_live_agent_tokens(text, uuid[], timestamptz) to tm8_app;

-- -----------------------------------------------------------------------------
-- 3. An ending has its own time. A server that was away hears of it later. Both writers of an ending can be told when it
--    was: the one in a person's name (404), and the one in the server's own (403).
-- -----------------------------------------------------------------------------
/*
 * How a server ends a session of its own (403): the process, and never the work. Gives the row as it is then, or nothing
 * when the record did not have it live here any more.
 */
create function internal.end_node_session(
  p_node_id text, p_session_id uuid, p_status text, p_ended_kind text, p_ended_reason text, p_error text, p_at timestamptz
) returns public.work_sessions language plpgsql set search_path = public, internal, pg_temp as $$
declare
  ws public.work_sessions;
begin
  select w.* into ws
    from public.work_sessions w
    join public.entities e on e.id = w.entity_id
   where w.entity_id = p_session_id
     and w.node_id = p_node_id
     and internal.work_session_process_recorded_live(w.status, e.deleted_at)
     for update of w;
  if not found then return null; end if;

  -- `tm8.ending_node` is read by the event trigger (403): the durable event names which server recorded this ending.
  perform set_config('tm8.work_session_transition', 'on', true);
  perform set_config('tm8.ending_node', p_node_id, true);
  update public.work_sessions
     set status = p_status,
         error = coalesce(p_error, error),
         ended_kind = p_ended_kind,
         ended_reason = coalesce(p_ended_reason, ended_reason),
         exited_at = coalesce(exited_at, p_at)
   where entity_id = p_session_id
   returning * into ws;
  perform set_config('tm8.ending_node', '', true);
  perform set_config('tm8.work_session_transition', 'off', true);
  update public.entities
     set version = version + 1, activity_at = now(), updated_at = now()
   where id = p_session_id;
  return ws;
end
$$;
revoke all on function internal.end_node_session(text, uuid, text, text, text, text, timestamptz) from public;

-- 403's door. Changed: the ending itself is above.
create or replace function public.node_record_work_session_ending(
  p_node_id text, p_session_id uuid, p_status text, p_ended_kind text,
  p_ended_reason text, p_error text
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  ws public.work_sessions;
begin
  perform internal.require_node_door(p_node_id);
  if not ((p_status = 'failed' and p_ended_kind in ('lost', 'server_restart', 'unknown', 'out_of_memory'))
       or (p_status = 'exited' and p_ended_kind = 'exited_clean')) then
    raise exception 'not an ending a node records: % / %', p_status, p_ended_kind using errcode = '22023';
  end if;
  ws := internal.end_node_session(p_node_id, p_session_id, p_status, p_ended_kind, p_ended_reason, p_error, now());
  return jsonb_build_object('recorded', ws.entity_id is not null, 'usageFacts', case when ws.entity_id is not null then jsonb_build_object(
    'agentTool', ws.agent_tool,
    'nativeSessionId', ws.native_session_id,
    'workdirMode', ws.workdir_mode,
    'workdirPath', ws.workdir_path,
    'agentConfigDir', ws.agent_config_dir) end);
end
$$;

reset role; -- work_session_transition belongs to the migration's own role (404)

-- 404's body. Changed: `p_exited_at`, last and optional like its last argument, and the line that writes `exited_at`.
drop function public.work_session_transition(uuid, text, integer, text, uuid, text, text, text, text);
create function public.work_session_transition(
  p_session_id uuid, p_status text, p_exit_code integer default null, p_error text default null,
  p_transcript_doc_id uuid default null, p_client_mutation_id text default null,
  p_ended_kind text default null, p_ended_reason text default null,
  p_boot_phase text default null, p_exited_at timestamptz default null)
returns jsonb language plpgsql security definer
set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  e public.entities;
  current_status text;
  allowed boolean;
  v_kind text := p_ended_kind;
begin
  replay := internal.ledger_replay(p_client_mutation_id, 'execution.transition');
  if replay is not null then return replay; end if;
  e := internal.live_entity(p_session_id, 'work_session');
  perform internal.require_space_member(e.space_id);
  if p_status not in ('spawning','running','idle','exited','failed') then
    raise exception 'invalid work_session status: %', p_status using errcode = '22023';
  end if;
  -- 299: `completed` is the pre-299 spelling of `exited_clean`. Accepted so a
  -- server older than this migration keeps working during a deploy.
  if v_kind = 'completed' then v_kind := 'exited_clean'; end if;
  if v_kind is not null and v_kind not in (
       'exited_clean','stopped_by_operator','server_restart',
       'out_of_memory','crashed','unknown',
       'container_stopped','runtime_lost','lost','credential_revoked') then
    raise exception 'invalid work_session ended_kind: %', p_ended_kind using errcode = '22023';
  end if;

  select status into current_status from public.work_sessions where entity_id = p_session_id for update;
  allowed := case
    when current_status = p_status then true
    when current_status in ('exited','failed') then false
    when p_status = 'spawning' then false
    else true end;
  if not allowed then
    raise exception 'illegal work_session transition % -> %', current_status, p_status
      using errcode = '23514';
  end if;

  perform set_config('tm8.work_session_transition', 'on', true);
  update public.work_sessions
     set status = p_status,
         boot_phase = coalesce(p_boot_phase, boot_phase),
         exit_code = coalesce(p_exit_code, exit_code),
         error = coalesce(p_error, error),
         transcript_doc_id = coalesce(p_transcript_doc_id, transcript_doc_id),
         ended_kind = case when p_status in ('exited','failed')
                           then coalesce(v_kind, ended_kind) else ended_kind end,
         ended_reason = case when p_status in ('exited','failed')
                             then coalesce(p_ended_reason, ended_reason) else ended_reason end,
         started_at = case when p_status = 'running' then coalesce(started_at, now()) else started_at end,
         -- 490: when it really was. Never in the future: from then on its token counts ten minutes (465).
         exited_at = case when p_status in ('exited','failed') then coalesce(exited_at, least(p_exited_at, now())) else exited_at end
   where entity_id = p_session_id;
  perform set_config('tm8.work_session_transition', 'off', true);

  if p_boot_phase is not null and current_status = p_status then
    -- A PROGRESS REPORT moves no status, so it is not an edit of the entity:
    -- no version bump (a caller holding the admitted detail may still write
    -- with its version) and no activity_at (recency feeds do not reorder
    -- around a boot). The entities row is untouched, so its capture trigger
    -- stays silent; the change is announced here instead, as the same
    -- `entity.upsert` the trigger writes, and the mapper hydrates the
    -- session's current state — its new boot phase — from it.
    insert into public.workspace_events(space_id, seq, event_type, payload, client_mutation_id, recipient_member_id)
    select en.space_id, internal.next_event_seq(en.space_id), 'entity.upsert', to_jsonb(en), internal.claim_cmid(), null
      from public.entities en where en.id = p_session_id;
  else
    update public.entities
       set version = version + 1, activity_at = now(), updated_at = now()
     where id = p_session_id;
  end if;

  return internal.ledger_record(p_client_mutation_id, 'execution.transition',
           internal.command_result(p_session_id, null, null, array[p_session_id]));
end
$$;
revoke all on function public.work_session_transition(
  uuid, text, integer, text, uuid, text, text, text, text, timestamptz) from public;
grant execute on function public.work_session_transition(
  uuid, text, integer, text, uuid, text, text, text, text, timestamptz) to tm8_app;

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 4. A start of tm8 that did not end everybody (467).
-- -----------------------------------------------------------------------------
alter table public.telemetry_starts add column kept_sessions uuid[];
comment on column public.telemetry_starts.kept_sessions is
  '490: the agent sessions that a host held and that went on through this restart. Null: there was no host, and agents end with this run.';

/*
 * 467's body. Changed: what it is told by a server with a host, and what follows for who was cut off.
 *
 *   p_kept    the sessions that went on
 *   p_ended   those that ended by themselves while tm8 was away
 *
 * An agent in a host does not get the signal that tm8 gets. So a crash or a clean end around a restart was its own, when
 * the run before had a host. Whom this boot found dead all the same went down with the host, and tm8 was away.
 */
drop function public.record_telemetry_start(text, timestamptz, text, timestamptz, integer);
create function public.record_telemetry_start(
  p_node_id text, p_at timestamptz, p_build text, p_machine_booted_at timestamptz, p_memory_kills integer,
  p_kept uuid[] default null, p_ended uuid[] default null
) returns integer language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  before public.telemetry_starts;
  v_away timestamptz;
  v_stopped boolean;
  v_unseen boolean;
  v_ended_from timestamptz;
  v_not_cut uuid[] := coalesce(p_kept, '{}') || coalesce(p_ended, '{}');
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
  -- Sessions of this server that began after it was last seen: somebody ran them. Not one that was starting just then, in
  -- a host: it counts as begun from when this run took it over.
  v_unseen := exists (
    select 1 from public.work_sessions ws
     where ws.node_id = p_node_id and ws.started_at > v_away + interval '1 minute' and ws.started_at < p_at
       and ws.entity_id <> all (v_not_cut));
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
       and (ws.ended_kind = 'server_restart' or (ws.ended_kind in ('crashed', 'exited_clean') and ws.exited_at < p_at and before.kept_sessions is null)
         -- What this boot found and could not name.
         or (ws.ended_kind in ('unknown', 'out_of_memory') and ws.exited_at >= p_at))
       and ws.entity_id <> all (v_not_cut)
       -- On the list already: a host took it along while tm8 was up. Or, where there is a host, the start before found it.
       and not exists (select 1 from public.session_comebacks c where c.session_id = ws.entity_id and c.ended_at = ws.exited_at
                          and (c.listed_by = 'host' or before.kept_sessions is not null))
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

  insert into public.telemetry_starts(node_id, started_at, build, away_since, memory_kills, ended_sessions, doubtful_sessions, kept_sessions, reason)
  values (p_node_id, p_at, p_build, case when not v_unseen then v_away end, p_memory_kills, v_ended, v_doubtful,
    case when p_kept is not null then array(
      select ws.entity_id from public.work_sessions ws
       where ws.entity_id = any (p_kept) and ws.session_kind = 'agent' order by ws.entity_id) end,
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
revoke all on function public.record_telemetry_start(text, timestamptz, text, timestamptz, integer, uuid[], uuid[]) from public;
grant execute on function public.record_telemetry_start(text, timestamptz, text, timestamptz, integer, uuid[], uuid[]) to tm8_app;

-- -----------------------------------------------------------------------------
-- 5. The list of 480, with a second reason to be on it.
-- -----------------------------------------------------------------------------
alter table public.session_comebacks drop constraint session_comebacks_listed_by_check;
-- host: the program that held it ended, while tm8 went on.
alter table public.session_comebacks add constraint session_comebacks_listed_by_check check (listed_by in ('restart', 'run', 'host'));

-- What everybody reads on a session that one of the two ended, up to the full stop.
create function internal.restart_words() returns table (listed_by text, words text)
language sql immutable set search_path = public, internal, pg_temp as $$
  values ('restart', 'Stopped because the server was restarted'), ('host', 'Stopped because the program that runs the agents restarted')
$$;
revoke all on function internal.restart_words() from public;

/*
 * Whether a session was at work at that moment: its last change before it. By the session, and not back through the log
 * (486). In plpgsql, where Postgres plans it for the session that is asked for. In SQL it plans for any session, and then
 * reads the whole log.
 */
create function internal.was_at_work(p_session_id uuid, p_until timestamptz) returns boolean
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  return coalesce((
    select ev.at_work from (
      select v.payload->>'to' = 'running' as at_work, v.occurred_at, v.seq from public.workspace_events v
       where v.subject_ids && array[p_session_id] and v.event_type = 'session.process_changed'
         and v.payload->>'to' in ('spawning', 'running', 'idle') and v.occurred_at < p_until offset 0) ev
     order by ev.occurred_at desc, ev.seq desc limit 1), false);
end
$$;
revoke all on function internal.was_at_work(uuid, timestamptz) from public;

-- 480's body. Changed: the words of either reason.
create or replace function internal.settle_session_comeback(p_session_id uuid, p_ended_at timestamptz, p_why text) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  update public.session_comebacks
     set state = case when p_why is null then 'back' else 'not_back' end, reason = left(p_why, 1000), settled_at = now()
   where session_id = p_session_id and ended_at = p_ended_at and state in ('waiting', 'coming');
  if not found or p_why is null then return; end if;
  -- Only where that sentence still stands. What ended otherwise, or was resumed and failed, has its own words. One that
  -- somebody stopped or finished meanwhile was not going to come back.
  update public.work_sessions ws
     set ended_reason = w.words || case when ws.outcome = 'open' then ', and did not come back by itself. ' || left(p_why, 1000) else '.' end
    from internal.restart_words() w
   where ws.entity_id = p_session_id and ws.exited_at = p_ended_at and ws.status in ('exited', 'failed')
     and starts_with(ws.ended_reason, w.words);
  if found then
    update public.entities set version = version + 1, updated_at = now() where id = p_session_id;
  end if;
end
$$;

/*
 * 480's body, with 486's way of asking the log. Changed: one that was coming back when tm8 went down, and that a host kept,
 * is back. One whose host had ended waits on in its own words. And the two hours count from when an agent ended: in a host
 * that is not when tm8 was last seen.
 */
create or replace function internal.list_session_comebacks() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  -- When it was asked to stop, the agents were too, and what they print on their way out looks like work. So: what they did before.
  v_until timestamptz := coalesce((
    select r.stopped_at - interval '1 second' from public.telemetry_starts r
     where r.node_id = new.node_id and r.stopped_at = new.away_since), 'infinity');
  w record;
  v_why text;
begin
  -- What the run before had begun and nobody can finish. If the session was live, it is among the new endings.
  update public.session_comebacks c
     set state = case when c.session_id = any (new.kept_sessions) then 'back' else 'not_back' end,
         reason = case when c.session_id = any (new.kept_sessions) then null else 'tm8 restarted while it was coming back.' end, settled_at = now()
    from public.telemetry_starts r
   where r.id = c.start_id and r.node_id = new.node_id and c.state = 'coming';

  insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state)
  select ws.entity_id, ws.exited_at, new.id, internal.was_at_work(ws.entity_id, v_until), 'waiting'
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id and e.deleted_at is null
   where ws.entity_id = any (new.ended_sessions || new.doubtful_sessions) and ws.exited_at is not null
  on conflict do nothing;

  -- Everybody who waits now: these, and who still waited when tm8 went down again. After a death the end of a session is
  -- the moment this start found it. It was gone when tm8 was last seen. In a host it went on from there, and that moment
  -- counts. Only when the machine went down since can nobody say how long it went on, and it counts as without a host.
  for w in
    select c.session_id, c.ended_at, case when ws.exited_at = c.ended_at then said.words end as words,
           case when c.start_id <> new.id then null
                when ws.ended_kind = 'out_of_memory' then 'It was ended because memory ran out.'
                when ws.ended_kind = 'unknown' or c.session_id = any (new.doubtful_sessions) then 'tm8 cannot tell what ended it.' end as no_restart,
           least(c.ended_at, case when c.listed_by = 'restart' and (r.reason = 'machine' or before.kept_sessions is null) then r.away_since end) as gone_since
      from public.session_comebacks c
      join public.telemetry_starts r on r.id = c.start_id and r.node_id = new.node_id
      join public.work_sessions ws on ws.entity_id = c.session_id
      left join internal.restart_words() said on said.listed_by = c.listed_by
      left join lateral (
        select b.kept_sessions from public.telemetry_starts b
         where b.node_id = r.node_id and b.started_at < r.started_at order by b.started_at desc limit 1) before on true
     where c.state = 'waiting'
  loop
    if w.no_restart is null and w.words is not null then
      update public.work_sessions set ended_reason = w.words || '.' where entity_id = w.session_id;
      update public.entities set version = version + 1, updated_at = now() where id = w.session_id;
    end if;
    v_why := coalesce(w.no_restart, case
      when new.reason = 'out_of_memory' then 'Memory had run out on this server.'
      when w.gone_since < new.started_at - interval '2 hours' then 'It had ended more than two hours before tm8 started again.'
      when not internal.sessions_come_back() then 'Coming back by itself is switched off on this server.' end);
    if v_why is not null then perform internal.settle_session_comeback(w.session_id, w.ended_at, v_why); end if;
  end loop;
  return null;
end
$$;

/*
 * 480's body. Changed: the person comes from section 1, the words are those of either reason, and nobody starts in the
 * first minute of a host either, so one that falls over at once is given nobody.
 */
create or replace function public.next_session_comebacks(p_node_id text, p_limit integer) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  cur public.telemetry_starts;
  w record;
  v_why text;
  v_ready boolean;
  v_next jsonb := '[]';
begin
  perform internal.require_come_back_worker();
  if not exists (select 1 from public.session_comebacks c where c.state in ('waiting', 'coming')) then return v_next; end if;
  select * into cur from public.telemetry_starts r where r.node_id = p_node_id order by r.started_at desc limit 1;

  -- A try that ended with nobody to write it down: the session says how it went.
  perform internal.settle_session_comeback(c.session_id, c.ended_at,
            case when ws.status not in ('running', 'idle') then coalesce(ws.ended_reason, 'tm8 cannot tell how it went.') end)
     from public.session_comebacks c
     join public.telemetry_starts r on r.id = c.start_id and r.node_id = p_node_id
     join public.work_sessions ws on ws.entity_id = c.session_id
    where c.state = 'coming' and c.tried_at < now() - interval '10 minutes';

  v_ready := now() >= cur.started_at + interval '1 minute';
  if v_ready and exists (
    select 1 from public.telemetry_samples x join public.telemetry_starts r on r.id = x.start_id
     where x.step_seconds = 15 and x.at > greatest(cur.started_at + interval '5 seconds', now() - interval '1 minute')
       and r.node_id = p_node_id and r.id <> cur.id) then
    v_ready := false;
    update public.session_comebacks c set reason = 'Another tm8 server runs under the same name (' || p_node_id || ').'
      from public.telemetry_starts r where r.id = c.start_id and r.node_id = p_node_id and c.state = 'waiting';
  end if;

  for w in
    select c.session_id, c.ended_at, c.was_working, c.reason, c.listed_at, c.listed_by, e.space_id, who.identity_id, who.via_link_id, tried.in_an_hour, tried.in_a_day
      from public.session_comebacks c
      join public.telemetry_starts r on r.id = c.start_id and r.node_id = p_node_id
      join public.entities e on e.id = c.session_id
      cross join lateral (
        select count(*) filter (where t.tried_at > now() - interval '1 hour') as in_an_hour, count(*) as in_a_day
          from public.session_comebacks t where t.session_id = c.session_id and t.tried_at > now() - interval '1 day') tried
      left join lateral internal.agent_access(c.session_id) who on true
     where c.state = 'waiting'
     order by c.was_working desc, c.ended_at, c.session_id
       for update of c skip locked
  loop
    v_why := coalesce(internal.why_not_back(w.session_id, w.ended_at), case
      when w.identity_id is null then 'The person it worked for has no access to this Space any more, or took it away from this session.'
      when w.in_an_hour >= 3 then format('It came back %s times within an hour, and ended again each time.', w.in_an_hour)
      when w.in_a_day >= 6 then format('It came back %s times within a day, and ended again each time.', w.in_a_day)
      when now() > greatest(cur.started_at, w.listed_at) + interval '1 hour' then 'An hour went by. ' || coalesce(w.reason, 'Its turn did not come.')
    end);
    if v_why is not null then
      perform internal.settle_session_comeback(w.session_id, w.ended_at, v_why);
      continue;
    end if;
    update public.work_sessions set ended_reason = ended_reason || ' It comes back by itself in a few minutes, or when there is room for it.'
     where entity_id = w.session_id and ended_reason in (select said.words || '.' from internal.restart_words() said);
    if found then
      update public.entities set version = version + 1, updated_at = now() where id = w.session_id;
    end if;
    if v_ready and jsonb_array_length(v_next) < p_limit and (w.listed_by <> 'host' or w.listed_at <= now() - interval '1 minute') then
      v_next := v_next || jsonb_build_object('sessionId', w.session_id, 'endedAt', w.ended_at, 'spaceId', w.space_id,
        'identityId', w.identity_id, 'viaLinkId', w.via_link_id, 'wasWorking', w.was_working);
    end if;
  end loop;
  return v_next;
end
$$;

/*
 * 480's door for how a try went. Changed: `p_host_gone`, last and optional. The host ended while the session was starting in
 * it. As after a restart of tm8 that try is over, and the session is on the list once more: with the moment its host ended,
 * like the others that were in it, and at work or not as it was before. Not one that somebody stopped meanwhile.
 */
drop function public.settle_session_comeback(uuid, timestamptz, text, boolean, uuid);
create function public.settle_session_comeback(
  p_session_id uuid, p_ended_at timestamptz, p_why text, p_passing boolean, p_by uuid, p_host_gone boolean default false
) returns text language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  c public.session_comebacks;
  v_at timestamptz;
begin
  perform internal.require_come_back_worker();
  select * into c from public.session_comebacks x where x.session_id = p_session_id and x.ended_at = p_ended_at for update;
  if c.state = 'coming' and c.tried_by = p_by and p_host_gone then
    select coalesce((select max(o.ended_at) from public.session_comebacks o join public.telemetry_starts r on r.id = o.start_id
                      where o.listed_by = 'host' and r.node_id = ws.node_id and o.ended_at between c.tried_at and ws.exited_at), ws.exited_at)
      into v_at
      from public.work_sessions ws where ws.entity_id = p_session_id and ws.status = 'failed' and ws.outcome = 'open' for update of ws;
  end if;
  if v_at is not null then
    perform internal.settle_session_comeback(p_session_id, p_ended_at, 'The program that runs the agents restarted while it was coming back.');
    update public.work_sessions set exited_at = v_at, ended_kind = 'server_restart',
           ended_reason = (select w.words || '.' from internal.restart_words() w where w.listed_by = 'host')
     where entity_id = p_session_id;
    update public.entities set version = version + 1, updated_at = now() where id = p_session_id;
    insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, listed_by)
    values (p_session_id, v_at, c.start_id, c.was_working, 'waiting', 'host');
    return 'waiting';
  elsif c.state = 'waiting' and p_passing then
    update public.session_comebacks set reason = left(p_why, 1000) where session_id = p_session_id and ended_at = p_ended_at;
  elsif c.state = 'waiting' or c.state = 'coming' and c.tried_by = p_by then
    perform internal.settle_session_comeback(p_session_id, p_ended_at, p_why);
  end if;
  return (select x.state from public.session_comebacks x where x.session_id = p_session_id and x.ended_at = p_ended_at);
end
$$;
revoke all on function public.settle_session_comeback(uuid, timestamptz, text, boolean, uuid, boolean) from public;
grant execute on function public.settle_session_comeback(uuid, timestamptz, text, boolean, uuid, boolean) to tm8_app;

-- 480's body. Changed: the end of a host is a restart to whoever lost an agent by it, and stands on this list too.
create or replace function public.read_session_comebacks(p_node_id text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_server_operator('see which sessions came back after a restart');
  return jsonb_build_object('on', internal.sessions_come_back(), 'entries', coalesce((
    select jsonb_agg(jsonb_build_object('sessionId', x.session_id, 'endedAt', x.ended_at, 'state', x.state, 'reason', x.reason, 'settledAt', x.settled_at,
             'endedAgainAt', case when x.state = 'back' and x.outcome = 'open' and x.exited_at > x.ended_at then x.exited_at end)
             order by x.ended_at desc, x.session_id)
      from (select c.*, ws.outcome, ws.exited_at from public.session_comebacks c
              join public.telemetry_starts r on r.id = c.start_id and r.node_id = p_node_id
              join public.work_sessions ws on ws.entity_id = c.session_id
             where c.listed_by <> 'run'
             order by c.ended_at desc, c.session_id limit 100) x), '[]'));
end
$$;

-- -----------------------------------------------------------------------------
-- 6. A host ended while tm8 went on.
-- -----------------------------------------------------------------------------
/*
 * One session that a host held when the server lost it, at `p_lost_at`, and that the next one does not know. Its row ends
 * with that time, and an agent with open work goes on the list, in one transaction: whoever finds it ended finds it there.
 * True: it was live and has been ended here. To ask again changes nothing.
 *
 * One session at a time, for the locks: it holds the row of its session and that of its Space, as every other ending does.
 * And first its place on the list, as whoever starts one from there.
 *
 * Not one that was still starting: its start fails, and what tried says so (`settle_session_comeback`, or a person reads
 * it). Nor one that began since: that lives in the next host.
 */
create function public.list_host_comeback(p_node_id text, p_session_id uuid, p_lost_at timestamptz) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  ws public.work_sessions;
  v_start integer;
  v_why text;
begin
  perform internal.require_come_back_worker();
  perform 1 from public.session_comebacks c where c.session_id = p_session_id and c.state = 'coming' for update;
  perform 1 from public.work_sessions w
    where w.entity_id = p_session_id and w.status in ('running', 'idle') and coalesce(w.boot_phase_at, w.started_at, '-infinity') <= p_lost_at for update;
  if not found then return false; end if;
  ws := internal.end_node_session(p_node_id, p_session_id, 'failed', 'server_restart',
    (select w.words || '.' from internal.restart_words() w where w.listed_by = 'host'),
    'the session host that held this process ended, and the process with it', least(p_lost_at, now()));
  if ws.entity_id is null then return false; end if;

  -- It had come back, and nobody had written that down yet.
  perform internal.settle_session_comeback(c.session_id, c.ended_at, null)
     from public.session_comebacks c where c.session_id = p_session_id and c.state = 'coming';
  select r.id into v_start from public.telemetry_starts r where r.node_id = p_node_id order by r.started_at desc limit 1;
  if ws.session_kind <> 'agent' or ws.outcome <> 'open' or v_start is null then return true; end if;
  insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, listed_by)
  values (p_session_id, ws.exited_at, v_start, internal.was_at_work(p_session_id, ws.exited_at), 'waiting', 'host');
  v_why := case
    when ws.exited_at < now() - interval '2 hours' then 'It had ended more than two hours before the program that runs the agents was back.'
    when not internal.sessions_come_back() then 'Coming back by itself is switched off on this server.' end;
  if v_why is not null then perform internal.settle_session_comeback(p_session_id, ws.exited_at, v_why); end if;
  return true;
end
$$;
revoke all on function public.list_host_comeback(text, uuid, timestamptz) from public;
grant execute on function public.list_host_comeback(text, uuid, timestamptz) to tm8_app;

-- -----------------------------------------------------------------------------
-- 7. What a restart cost (469, 481). Changed: how many went on through it, null where agents end with tm8. And each end of
--    a host is one more in the list, though tm8 ran on: these agents were cut off too.
-- -----------------------------------------------------------------------------
create or replace function internal.telemetry_restarts(
  p_space_id uuid, p_from timestamptz, p_to timestamptz, p_operator boolean, p_node_id text default null
) returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'sessionsEnded', case when x.doubtful = 0 then x.certain end, 'certain', x.certain, 'recorded', x.recorded,
           'cameBack', x.back, 'wentOn', x.kept,
           'reason', case when p_operator then x.reason end, 'downSeconds', case when p_operator then x.down end) order by x.at), '[]')
    from (
      select r.started_at as at, r.reason, round(extract(epoch from r.started_at - r.away_since)) as down, true as recorded,
             (select count(*) from public.entities e where e.id = any (r.ended_sessions) and (p_space_id is null or e.space_id = p_space_id)) as certain,
             (select count(*) from public.entities e where e.id = any (r.doubtful_sessions) and (p_space_id is null or e.space_id = p_space_id)) as doubtful,
             (select count(*) from public.session_comebacks c join public.entities e on e.id = c.session_id
               where c.start_id = r.id and c.listed_by = 'restart' and c.state = 'back' and (p_space_id is null or e.space_id = p_space_id)) as back,
             case when r.kept_sessions is not null then (
               select count(*) from public.entities e where e.id = any (r.kept_sessions) and (p_space_id is null or e.space_id = p_space_id)) end as kept
        from public.telemetry_starts r
       where r.started_at >= p_from and r.started_at < p_to and (p_node_id is null or r.node_id = p_node_id)
      union all
      select l.at, null, null, false, count(*), 0, 0, null
        from internal.telemetry_lost(p_from) l join public.entities e on e.id = l.session_id
       where l.start_id is null and l.at < p_to and (p_space_id is null or e.space_id = p_space_id)
       group by l.at
      union all
      select c.ended_at, 'crashed', null, true, count(*), 0, count(*) filter (where c.state = 'back'), null
        from public.session_comebacks c join public.telemetry_starts r on r.id = c.start_id join public.entities e on e.id = c.session_id
       where c.listed_by = 'host' and c.ended_at >= p_from and c.ended_at < p_to
         and (p_node_id is null or r.node_id = p_node_id) and (p_space_id is null or e.space_id = p_space_id)
       group by r.node_id, c.ended_at) x
   -- The first record is no restart by itself. It is listed for what it cost, and only where it did.
   where x.reason is distinct from 'first_start' or x.certain + x.doubtful > 0
$$;

reset role;
