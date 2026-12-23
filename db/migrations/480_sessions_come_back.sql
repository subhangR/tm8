-- =============================================================================
-- 480  SESSIONS THAT A RESTART ENDED COME BACK BY THEMSELVES (plan, step 1.1).
--
-- Every deploy of tm8 ends all running agents, and a person had to press "Resume
-- all". 467 writes down, at each start, which sessions the run before took with
-- it. This makes a list of them, and the server brings them back from it, through
-- the resume a person uses (302), a few at a time.
--
-- WHAT COMES BACK IS AN ENDING, ONCE. A row is one session and one ending of it.
-- Whatever happens to the session later is another matter: one that a person
-- stopped, finished or resumed meanwhile is left alone, and one that dies right
-- after it came back has an ending no restart caused, and so no row.
--
-- ONLY WHAT THE RESTART ENDED. 467 has judged that. Where it could not tell, the
-- session stays as it is, and its row says why. After memory ran out nobody comes
-- back: the same agents would fill it again.
--
-- ONLY TO WORK THAT IS STILL THERE. One whose task is done, was cancelled, or was
-- taken over by another agent stays down. One that had none when tm8 went down
-- comes back. No run of a loop is done twice: its session comes back to that run,
-- or stays down when the loop goes on without it.
--
-- TWO SERVERS, OR TWO TICKS. `come_back_session` takes the row, sees that the
-- session is still as the restart left it, and resumes it, in one transaction.
-- Who comes second finds it taken. And nothing starts while another server still
-- writes under this server's name (467 has a sample of every 15 seconds): the
-- processes this one calls dead may be alive there.
--
-- NOT FOR EVER. Nothing starts in the first minute, so a tm8 that falls over at
-- once starts nobody. A session is tried three times within an hour at most, and
-- six times within a day, over all restarts. After an hour without room it is left
-- to a person, and so is what ended more than two hours before the start.
--
-- NOT ONLY FOR RESTARTS. This is the one road back for an agent that nobody
-- resumes. A run of a product puts the ones on the list that ended by themselves
-- (`listed_by`), and they come back under the same rules. The sentences here say
-- nothing of a restart but where one was, and the list of a server admin, which is
-- about restarts, leaves them out.
--
-- FOR WHOM. The person whose account the agent's own token is for: whoever started
-- or last resumed it. That token was given for one Space and, through a space link,
-- for no more than the link; the server binds both again. If it was taken away, or
-- the person lost their place, the session stays where it is. The login is that of
-- its latest run, which is written down from here on (section 7).
--
-- WHO MAY. The doors open to the claim of the server's own job (306), which no
-- request, command line or agent can carry. The switch and the list are for a
-- server admin, a person (464). Nobody reads the table.
--
-- WHERE A PERSON READS IT. On the session: `ended_reason` is the sentence every
-- screen shows. The start says what happened, and only the job that brings
-- sessions back says that this one comes back: an older tm8 on this database has
-- no such job. And, for a server admin, the list.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create table public.session_comebacks (
  session_id  uuid not null references public.work_sessions(entity_id) on delete cascade,
  -- `work_sessions.exited_at`, as the restart left it.
  ended_at    timestamptz not null,
  -- The start that found it. The record goes when that of the start does (468).
  start_id    integer not null references public.telemetry_starts(id) on delete cascade,
  -- It was at work when tm8 went down, so it is told to go on. One that waited for somebody waits again.
  was_working boolean not null,
  -- coming: begun, and not known yet how it went.
  state       text not null check (state in ('waiting', 'coming', 'back', 'not_back')),
  -- What it waits for, or why it did not come back: a sentence for a person.
  reason      text check (char_length(reason) <= 1000),
  tried_at    timestamptz,
  -- The server process that began it. Only that one can say how it went.
  tried_by    uuid,
  settled_at  timestamptz,
  -- Each has an hour from here on. run: no restart ended it; the run it works for wants it back.
  listed_at   timestamptz not null default clock_timestamp(),
  listed_by   text not null default 'restart' check (listed_by in ('restart', 'run')),
  primary key (session_id, ended_at),
  check (state <> 'not_back' or reason is not null)
);
create index session_comebacks_start_idx on public.session_comebacks(start_id);
create index session_comebacks_open_idx on public.session_comebacks(start_id) where state in ('waiting', 'coming');
alter table public.session_comebacks enable row level security;
analyze public.session_comebacks; -- a table that was never counted is planned for as a big one

create function internal.require_come_back_worker() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if internal.claim_text('tm8.background_job') is distinct from 'execution.come-back' then
    raise exception 'only the server brings sessions back' using errcode = '42501',
      detail = jsonb_build_object('reason', 'come_back_worker_only')::text;
  end if;
end
$$;
revoke all on function internal.require_come_back_worker() from public;

-- -----------------------------------------------------------------------------
-- 1. The switch. On, until a server admin turns it off.
-- -----------------------------------------------------------------------------
create function internal.sessions_come_back() returns boolean
language sql stable security definer set search_path = internal, pg_temp as $$
  select coalesce((select p.value <> 'off' from internal.node_policy p where p.key = 'sessions_come_back'), true)
$$;
revoke all on function internal.sessions_come_back() from public;

-- -----------------------------------------------------------------------------
-- 2. Why a session that waits has nothing to come back to; null: it has. Asked when it is worked out who is next, and
-- once more in the moment it comes back. An agent that shared the task before is no reason: they share it again. Nor is
-- a task it had done before tm8 went down: it was at work on something else.
-- -----------------------------------------------------------------------------
create index loop_runs_session_idx on public.loop_runs(session_id);

/*
 * The loop that started this session (384) goes on without it: it fired again since, or closed the run, which tm8 does
 * on its way down when it finds the session ended. Or it never heard of the session, because tm8 went down in the middle
 * of the launch: 348 marks the session when it is made, and the run gets it afterwards. A loop that is due within a
 * minute counts as one that fired. Its job asks who is on the way back before it claims a run, so nobody may set out in
 * between. A run that was over before says nothing: a person went on with its session, as with any other.
 */
create function internal.loop_goes_on(p_session_id uuid, p_ended_at timestamptz) returns boolean
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select coalesce((
      select (run.ended_at is null or run.ended_at >= p_ended_at) and (run.outcome is not null
             or l.enabled and l.next_run_at is not null and greatest(l.next_run_at, l.paused_until) < now() + interval '1 minute'
             or exists (select 1 from public.loop_runs later where later.loop_id = run.loop_id and later.launch = 'fired' and later.fired_at > p_ended_at))
        from public.loop_runs run join public.loops l on l.entity_id = run.loop_id
       where run.session_id = p_session_id
       order by run.fired_at desc limit 1),
    exists (select 1 from public.edges e where e.src_id = p_session_id and e.type = 'triggered_by' and e.props->>'provenance' = 'true'))
$$;
revoke all on function internal.loop_goes_on(uuid, timestamptz) from public;

create function internal.why_not_back(p_session_id uuid, p_ended_at timestamptz) returns text
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select case
      when e.deleted_at is not null then 'Somebody deleted it first.'
      when ws.outcome = 'stopped' then 'Somebody stopped it first.'
      when ws.outcome = 'completed' then 'Its work was marked as done first.'
      when ws.exited_at is distinct from p_ended_at then 'Somebody resumed it first.'
      when internal.loop_goes_on(p_session_id, p_ended_at) then 'Its loop goes on without it.'
      when work.claims > 0 and work.still_its_own = 0 then work.why
      when not internal.sessions_come_back() then 'Coming back by itself is switched off on this server.'
    end
    from public.work_sessions ws
    join public.entities e on e.id = ws.entity_id
    cross join lateral (
      select count(*) as claims, count(*) filter (where k.ended is null and not k.taken) as still_its_own,
             (array_agg(case when k.taken then 'Another agent has taken over its task.'
                             when k.reason = 'task_done' then 'Its task is done.'
                             when k.reason = 'task_cancelled' then 'Its task was cancelled.'
                             else 'It does not hold its task any more.' end order by k.taken desc, k.ended desc))[1] as why
        from (select w.props->>'endedAt' as ended, w.props->>'endReason' as reason,
                     -- By one that is at work on it, or has finished. One that failed has left it.
                     w.props->>'endedAt' is null and exists (
                       select 1 from public.edges o join public.work_sessions os on os.entity_id = o.src_id
                        where o.dst_id = w.dst_id and o.type = 'working_on' and o.src_id <> w.src_id and o.created_at > p_ended_at
                          and (o.props->>'endedAt' is null and os.status <> 'failed' or o.props->>'endReason' = 'session_completed')) as taken
                from public.edges w
               where w.src_id = p_session_id and w.type = 'working_on'
                 -- Any member can write any text there (129).
                 and case when pg_input_is_valid(w.props->>'endedAt', 'timestamptz') then (w.props->>'endedAt')::timestamptz > p_ended_at else true end) k) work
   where ws.entity_id = p_session_id
$$;
revoke all on function internal.why_not_back(uuid, timestamptz) from public;

-- The end of a wait. Null: it is back.
create function internal.settle_session_comeback(p_session_id uuid, p_ended_at timestamptz, p_why text) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  update public.session_comebacks
     set state = case when p_why is null then 'back' else 'not_back' end, reason = left(p_why, 1000), settled_at = now()
   where session_id = p_session_id and ended_at = p_ended_at and state in ('waiting', 'coming');
  if not found or p_why is null then return; end if;
  -- Only where that sentence still stands. What ended otherwise, or was resumed and failed, has its own words. One that
  -- somebody stopped or finished meanwhile was not going to come back.
  update public.work_sessions
     set ended_reason = 'Stopped because the server was restarted'
           || case when outcome = 'open' then ', and did not come back by itself. ' || left(p_why, 1000) else '.' end
   where entity_id = p_session_id and exited_at = p_ended_at and status in ('exited', 'failed')
     and ended_reason like 'Stopped because the server was restarted%';
  if found then
    update public.entities set version = version + 1, updated_at = now() where id = p_session_id;
  end if;
end
$$;
revoke all on function internal.settle_session_comeback(uuid, timestamptz, text) from public;

create function public.set_sessions_come_back(p_on boolean) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_server_operator('decide whether sessions come back after a restart');
  if p_on is null then raise exception 'on or off' using errcode = '22023'; end if;
  insert into internal.node_policy(key, value) values ('sessions_come_back', case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  -- Off is off: also for those that wait.
  if not p_on then
    perform internal.settle_session_comeback(c.session_id, c.ended_at, 'Coming back by itself is switched off on this server.')
       from public.session_comebacks c where c.state = 'waiting';
  end if;
  return p_on;
end
$$;
revoke all on function public.set_sessions_come_back(boolean) from public;
grant execute on function public.set_sessions_come_back(boolean) to tm8_app;

-- -----------------------------------------------------------------------------
-- 3. The list, written with the record of the start (467), so neither is there without the other.
-- -----------------------------------------------------------------------------
create function internal.list_session_comebacks() returns trigger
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
     set state = 'not_back', reason = 'tm8 restarted while it was coming back.', settled_at = now()
    from public.telemetry_starts r
   where r.id = c.start_id and r.node_id = new.node_id and c.state = 'coming';

  insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state)
  select ws.entity_id, ws.exited_at, new.id, coalesce((
           select ev.payload->>'to' = 'running' from public.workspace_events ev
            where ev.subject_ids && array[ws.entity_id] and ev.event_type = 'session.process_changed'
              and ev.payload->>'to' in ('spawning', 'running', 'idle') and ev.occurred_at < v_until
            order by ev.occurred_at desc, ev.seq desc limit 1), false), 'waiting'
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id and e.deleted_at is null
   where ws.entity_id = any (new.ended_sessions || new.doubtful_sessions) and ws.exited_at is not null
  on conflict do nothing;

  -- Everybody who waits now: these, and who still waited when tm8 went down again. After a death the end of a session is
  -- the moment this start found it. It was gone when tm8 was last seen.
  for w in
    select c.session_id, c.ended_at, c.listed_by = 'restart' and ws.exited_at = c.ended_at as as_the_restart_left_it,
           case when c.start_id <> new.id then null
                when ws.ended_kind = 'out_of_memory' then 'It was ended because memory ran out.'
                when ws.ended_kind = 'unknown' or c.session_id = any (new.doubtful_sessions) then 'tm8 cannot tell what ended it.' end as no_restart,
           least(c.ended_at, case when c.listed_by = 'restart' then r.away_since end) as gone_since
      from public.session_comebacks c
      join public.telemetry_starts r on r.id = c.start_id and r.node_id = new.node_id
      join public.work_sessions ws on ws.entity_id = c.session_id
     where c.state = 'waiting'
  loop
    if w.no_restart is null and w.as_the_restart_left_it then
      update public.work_sessions set ended_reason = 'Stopped because the server was restarted.' where entity_id = w.session_id;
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
revoke all on function internal.list_session_comebacks() from public;

create trigger telemetry_starts_list_comebacks
after insert on public.telemetry_starts
for each row execute function internal.list_session_comebacks();

-- -----------------------------------------------------------------------------
-- 4. The doors of the job.
-- -----------------------------------------------------------------------------
/*
 * Settles what cannot come back any more, tells the others that they do, and says who is next: at most `p_limit`, those
 * that were at work first. Each with the person its token is for, and the link it came through (256).
 */
create function public.next_session_comebacks(p_node_id text, p_limit integer) returns jsonb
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
    select c.session_id, c.ended_at, c.was_working, c.reason, c.listed_at, e.space_id, who.identity_id, who.via_link_id, tried.in_an_hour, tried.in_a_day
      from public.session_comebacks c
      join public.telemetry_starts r on r.id = c.start_id and r.node_id = p_node_id
      join public.entities e on e.id = c.session_id
      cross join lateral (
        select count(*) filter (where t.tried_at > now() - interval '1 hour') as in_an_hour, count(*) as in_a_day
          from public.session_comebacks t where t.session_id = c.session_id and t.tried_at > now() - interval '1 day') tried
      left join lateral (
        select acc.identity_id, a.via_link_id
          from public.auth_sessions a
          join public.accounts acc on acc.id = a.account_id and acc.status = 'active'
          join public.members m on m.identity_id = acc.identity_id and m.space_id = e.space_id and m.status = 'active'
         where a.work_session_id = c.session_id and a.kind = 'agent' and a.revoked_at is null) who on true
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
     where entity_id = w.session_id and ended_reason = 'Stopped because the server was restarted.';
    if found then
      update public.entities set version = version + 1, updated_at = now() where id = w.session_id;
    end if;
    if v_ready and jsonb_array_length(v_next) < p_limit then
      v_next := v_next || jsonb_build_object('sessionId', w.session_id, 'endedAt', w.ended_at, 'spaceId', w.space_id,
        'identityId', w.identity_id, 'viaLinkId', w.via_link_id, 'wasWorking', w.was_working);
    end if;
  end loop;
  return v_next;
end
$$;
revoke all on function public.next_session_comebacks(text, integer) from public;
grant execute on function public.next_session_comebacks(text, integer) to tm8_app;

-- There is no room for them now, and this is what they wait for.
create function public.hold_session_comebacks(p_node_id text, p_why text) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_come_back_worker();
  update public.session_comebacks c set reason = left(p_why, 1000)
    from public.telemetry_starts r
   where r.id = c.start_id and r.node_id = p_node_id and c.state = 'waiting' and c.reason is distinct from left(p_why, 1000);
end
$$;
revoke all on function public.hold_session_comebacks(text, text) from public;
grant execute on function public.hold_session_comebacks(text, text) to tm8_app;

-- How it went, from the process that tried (`p_by`). `p_why` null: it is back. `p_passing`: what went wrong may pass, so
-- a session that had not begun yet waits on.
create function public.settle_session_comeback(p_session_id uuid, p_ended_at timestamptz, p_why text, p_passing boolean, p_by uuid) returns text
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  c public.session_comebacks;
begin
  perform internal.require_come_back_worker();
  select * into c from public.session_comebacks x where x.session_id = p_session_id and x.ended_at = p_ended_at for update;
  if c.state = 'waiting' and p_passing then
    update public.session_comebacks set reason = left(p_why, 1000) where session_id = p_session_id and ended_at = p_ended_at;
  elsif c.state = 'waiting' or c.state = 'coming' and c.tried_by = p_by then
    perform internal.settle_session_comeback(p_session_id, p_ended_at, p_why);
  end if;
  return (select x.state from public.session_comebacks x where x.session_id = p_session_id and x.ended_at = p_ended_at);
end
$$;
revoke all on function public.settle_session_comeback(uuid, timestamptz, text, boolean, uuid) from public;
grant execute on function public.settle_session_comeback(uuid, timestamptz, text, boolean, uuid) to tm8_app;

-- For the loops (385): neither is the end of a run, and only one whose return has begun is in the way of the next.
create function public.sessions_coming_back(p_node_id text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  if not internal.is_loops_worker() then
    raise exception 'the loop executor asks this' using errcode = '42501';
  end if;
  return (select jsonb_build_object('waiting', coalesce(jsonb_agg(c.session_id) filter (where c.state = 'waiting'), '[]'),
                                    'begun', coalesce(jsonb_agg(c.session_id) filter (where c.state = 'coming'), '[]'))
            from public.session_comebacks c join public.telemetry_starts r on r.id = c.start_id
           where r.node_id = p_node_id and c.state in ('waiting', 'coming'));
end
$$;
revoke all on function public.sessions_coming_back(text) from public;
grant execute on function public.sessions_coming_back(text) to tm8_app;

-- For who stops it elsewhere than on its page, in a chat group (401) or from the runs of its loop (384): it has ended, and
-- will be at work again unless somebody stops it.
create function public.session_comes_back(p_session_id uuid) returns boolean
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select exists (
    select 1 from public.session_comebacks c
     where c.session_id = p_session_id and c.state = 'waiting' and internal.why_not_back(c.session_id, c.ended_at) is null)
     and internal.entity_readable(p_session_id)
$$;
revoke all on function public.session_comes_back(uuid) from public;
grant execute on function public.session_comes_back(uuid) to tm8_app;

-- -----------------------------------------------------------------------------
-- 5. The list, for a server admin. A session that came back and ended again says so.
-- -----------------------------------------------------------------------------
create function public.read_session_comebacks(p_node_id text) returns jsonb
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
             where c.listed_by = 'restart'
             order by c.ended_at desc, c.session_id limit 100) x), '[]'));
end
$$;
revoke all on function public.read_session_comebacks(text) from public;
grant execute on function public.read_session_comebacks(text) to tm8_app;

/*
 * 6. Connectors come back as they were (343, 351).
 *
 * `mcp_provenance` finds the person behind a launch from whoever launches it. Here nobody does: the server continues a
 * session whose person is on record, in its own binding, with the kind of login they held. That record is what is
 * given back, for a session that is on its way back and to whoever holds its new token. `bind_mcp_session` checks all
 * of it again: the person's place in every Space of the chain, and the chain against the binding it came from.
 */
create function public.mcp_provenance_to_keep(p_session uuid, p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  b internal.mcp_session_bindings;
  source internal.mcp_session_bindings;
begin
  if not exists (select 1 from public.auth_sessions s
                  where s.token_hash = p_token_hash and s.kind = 'agent' and s.work_session_id = p_session and s.revoked_at is null and s.via_link_id is null)
     or not exists (select 1 from public.session_comebacks c where c.session_id = p_session and c.state = 'coming') then
    raise exception 'MCP runtime unavailable' using errcode = '42501';
  end if;
  select * into b from internal.mcp_session_bindings x where x.session_id = p_session;
  if b.root_member_id is null or b.chain is null then
    return jsonb_build_object('reason', 'no_human_provenance');
  end if;
  if not internal.mcp_root_in_every_space(b.root_identity_id, b.chain_space_ids) then
    return jsonb_build_object('reason', 'root_not_in_space');
  end if;
  if array_length(b.chain, 1) > 1 then
    select * into source from internal.mcp_session_bindings x where x.session_id = b.chain[2];
    -- The session or chat that launched it works for somebody else by now.
    if source.chain is distinct from b.chain[2:] or source.root_member_id is distinct from b.root_member_id then
      return jsonb_build_object('reason', 'no_human_provenance');
    end if;
  end if;
  return jsonb_build_object('reason', 'ready', 'rootMemberId', b.root_member_id, 'rootIdentityId', b.root_identity_id,
    'rootAuthKind', case when b.launcher_auth_kind in ('browser', 'cli') then b.launcher_auth_kind end,
    'chain', to_jsonb(b.chain), 'chainSpaceIds', to_jsonb(b.chain_space_ids),
    'sourceSessionId', source.session_id, 'sourceAuthSessionId', source.auth_session_id);
end
$$;
revoke all on function public.mcp_provenance_to_keep(uuid, text) from public;
grant execute on function public.mcp_provenance_to_keep(uuid, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 7. The login of the latest run. A manifest says what a session started on. A person who resumed it since may have put
-- it on another login, and "the same login as before" is that one. The resume has always said it here (273), and it was
-- judged and dropped. Changed: the one update.
-- -----------------------------------------------------------------------------
alter table public.session_manifests add column resumed_on jsonb check (jsonb_typeof(resumed_on) = 'object');

create or replace function public.record_session_credential_binding(p_session_id uuid, p_launch jsonb)
returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  e public.entities;
  v_status text;
  v_binding text;
begin
  e := internal.live_entity(p_session_id, 'work_session');
  perform internal.require_space_member(e.space_id);
  if p_launch is null or jsonb_typeof(p_launch) <> 'object' then
    raise exception 'launch must be an object' using errcode = '22023';
  end if;
  select status into v_status from public.work_sessions where entity_id = p_session_id;
  if v_status is distinct from 'spawning' then
    -- 23514, not 55000: the rpc layer maps only a fixed SQLSTATE set, and an
    -- unmapped one reaches the caller as a 503 rather than a refusal.
    raise exception 'a credential binding is recorded only while a session is spawning'
      using errcode = '23514';
  end if;
  v_binding := internal.settle_credential_binding(p_session_id, p_launch);
  update public.session_manifests set resumed_on = p_launch->'effectiveCredentialSources' where work_session_id = p_session_id;
  return jsonb_build_object('workSessionId', p_session_id, 'credentialBinding', v_binding);
end
$$;

-- -----------------------------------------------------------------------------
-- 8. What a run of a loop went without (384, 385). From here on a loop's session gets all the settings of the loop. One
-- that cannot be met stops no loop that ran before: the run goes without it, and says so here. Changed in 385's door: the
-- last argument, which it can do without.
-- -----------------------------------------------------------------------------
alter table public.loop_runs add column left_out text check (char_length(left_out) <= 4000);

drop function public.loop_run_launched(uuid, uuid, uuid);
create function public.loop_run_launched(
  p_run_id uuid, p_task_id uuid default null, p_session_id uuid default null, p_left_out text default null
) returns jsonb language plpgsql volatile security definer
set search_path = public, internal, pg_temp as $$
declare r public.loop_runs;
begin
  select * into r from public.loop_runs where id = p_run_id for update;
  if r.id is null then
    raise exception 'loop run % not found', p_run_id using errcode = 'P0002';
  end if;
  if not internal.is_loops_worker() then
    perform internal.require_space_member(r.space_id);
  end if;
  if r.launch <> 'fired' then
    raise exception 'loop run % was not fired (launch=%)', p_run_id, r.launch using errcode = '22023';
  end if;
  update public.loop_runs
     set task_id = coalesce(p_task_id, task_id), session_id = coalesce(p_session_id, session_id),
         left_out = coalesce(left(p_left_out, 4000), left_out)
   where id = p_run_id
   returning * into r;
  -- A parked loop (no deadline) keeps the reason it is parked: a Run now that
  -- launched does not make its schedule evaluable (§3.3, never silently never-due).
  update public.loops
     set retry_attempt = 0,
         last_error = case when next_run_at is null then last_error end,
         updated_at = now()
   where entity_id = r.loop_id
     and (retry_attempt <> 0 or (last_error is not null and next_run_at is not null));
  return jsonb_build_object('runId', r.id, 'taskId', r.task_id, 'sessionId', r.session_id, 'attempt', r.attempt);
end
$$;
revoke all on function public.loop_run_launched(uuid, uuid, uuid, text) from public;
grant execute on function public.loop_run_launched(uuid, uuid, uuid, text) to tm8_app;

reset role; -- execution_resume (302) belongs to the migration's own role, and so does what calls it

/*
 * Takes the row and resumes the session, under the person's own claims (302 checks their place and the number of live
 * sessions). The actor is the teammate: the agent came back, its person did nothing.
 */
create function public.come_back_session(p_session_id uuid, p_ended_at timestamptz, p_by uuid, p_session_cap integer, p_node_id text) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  c public.session_comebacks;
begin
  perform internal.require_come_back_worker();
  select * into c from public.session_comebacks x where x.session_id = p_session_id and x.ended_at = p_ended_at for update;
  perform 1 from public.work_sessions x where x.entity_id = p_session_id for update;
  if c.state is distinct from 'waiting' or internal.why_not_back(p_session_id, p_ended_at) is not null then
    raise exception 'this session does not wait to come back any more' using errcode = '23514',
      detail = jsonb_build_object('reason', 'not_waiting')::text;
  end if;
  update public.session_comebacks set state = 'coming', reason = null, tried_at = now(), tried_by = p_by
   where session_id = p_session_id and ended_at = p_ended_at;
  return public.execution_resume(p_session_id, p_session_cap,
    (select ed.src_id from public.edges ed where ed.dst_id = p_session_id and ed.type = 'participates_in' limit 1), null, p_node_id);
end
$$;
revoke all on function public.come_back_session(uuid, timestamptz, uuid, integer, text) from public;
grant execute on function public.come_back_session(uuid, timestamptz, uuid, integer, text) to tm8_app;
