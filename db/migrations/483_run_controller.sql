-- =============================================================================
-- 483  THE DOORS OF THE JOB THAT RUNS A BUILD PLAN (482).
--
-- The job is ordinary code in the server: it reads a run, decides what comes next,
-- and does it through these doors. Each of them opens to that job alone, by a
-- claim no request can carry (306).
--
-- THE LIMITS ARE HELD HERE, whatever the job believes. An agent starts only after
-- `claim_run_try` took a place for it. It looks again, under the run's lock, at the
-- state of the run, the approvals, the tries and the places.
--
-- EVERY STEP IS A ROW, so it is safe to repeat: a try, the mark that it is to end,
-- how it ended, a line on the come-back list (480), a request, a line in the log.
-- A step that was done before the server went down is found, and not done twice, and
-- of two servers that do the same the second changes nothing.
--
-- WHICH SESSION IS A TRY'S is decided here too (`run_try_fits`). An agent carries
-- the name of the person it works for, so who made a session proves nothing. But
-- one that an agent or a loop started always says so (330, 348).
--
-- A QUIET TICK WRITES NOTHING, and takes no lock: what is already asked, noted or
-- known is seen first.
--
-- LOCKS as in 482: the run's row first, the space's event row last. A task, a pull
-- request or a request that is changed after that is not waited for: whoever has it
-- may be waiting for the event row.
--
-- SHARED-OBJECT NOTICE: section 5 changes internal.merge_requests_follow_pull_request
-- (474), as it stands in the database.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create function internal.require_run_controller() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if not internal.is_run_controller() then
    raise exception 'only the server''s own job does this to a run' using errcode = '42501',
      detail = jsonb_build_object('reason', 'run_controller_only')::text;
  end if;
end
$$;
revoke all on function internal.require_run_controller() from public;

-- -----------------------------------------------------------------------------
-- 1. Which runs there are to look after, over all spaces: those that go on or are
--    paused, and a stopped one while an agent of it may still be there. With each
--    the person its agents work for, or the craft's owner when they are gone.
-- -----------------------------------------------------------------------------
create function public.open_runs() returns table (run_id uuid, space_id uuid, identity_id text)
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_run_controller();
  return query
    select r.story_id, story.space_id, coalesce(person.identity_id, maker.identity_id)
      from public.runs r
      join public.entities story on story.id = r.story_id
      join public.product_crafts craft on craft.craft_id = r.craft_id
      left join public.members person on person.entity_id = r.person_id and person.status = 'active'
      left join public.members maker on maker.entity_id = craft.owner_id and maker.status = 'active'
     where (internal.run_state(r)).state in ('running', 'paused') or r.state <> 'finished' and exists (
       -- One that is claimed and has no session yet: its agent may be there, and nobody has noted it.
       select 1 from public.run_tries t left join public.work_sessions ws on ws.entity_id = t.session_id
        where t.run_id = r.story_id and t.outcome is null and coalesce(ws.status, '') not in ('exited', 'failed'))
     order by r.created_at, r.story_id;
end
$$;
revoke all on function public.open_runs() from public;
grant execute on function public.open_runs() to tm8_app;

-- -----------------------------------------------------------------------------
-- 2. A try begins. `p_slots`: the places for agents of all runs on this server.
--    `p_commit`: for a test or a review, the commit it judges. One that is done is
--    judged again when that is another commit than the one it was finished for.
-- -----------------------------------------------------------------------------

-- The tm8 task of a run is open again, without its ticks. False when it is gone or somebody has it right now. The caller
-- has the space's event row, and whoever has the task may want that next: so it waits for nobody.
create function internal.open_run_task(p_task_id uuid) returns boolean
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  v_space uuid;
begin
  select e.space_id into v_space from public.entities e join public.tasks t on t.entity_id = e.id
   where e.id = p_task_id and e.deleted_at is null for update of e, t skip locked;
  if not found then return false; end if;
  update public.tasks t set work_status = 'open', updated_at = now(), acceptance_criteria = (
           select coalesce(jsonb_agg((c - 'doneBy' - 'doneAt') || '{"done": false}' order by at), '[]') from jsonb_array_elements(t.acceptance_criteria) with ordinality as list(c, at))
   where t.entity_id = p_task_id;
  perform internal.record_activity(v_space, p_task_id, null, 'work.changed', null, '{"status": "open", "via": "run"}');
  return true;
end
$$;
revoke all on function internal.open_run_task(uuid) from public;

create function public.claim_run_try(p_run_task_id uuid, p_node_id text, p_slots integer, p_why text, p_commit text default null) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  r public.runs;
  rt public.run_tasks;
  last public.run_tries;
  v_commit text := lower(p_commit);
  v_again boolean;
  v_why_not text;
  v_try uuid;
begin
  perform internal.require_run_controller();
  select x.* into r from public.runs x join public.run_tasks t on t.run_id = x.story_id where t.id = p_run_task_id for no key update of x;
  if r.story_id is null then
    raise exception 'no such task of a run' using errcode = 'P0002';
  end if;
  select * into rt from public.run_tasks where id = p_run_task_id;
  select * into last from public.run_tries where run_task_id = rt.id order by n desc limit 1;
  -- It is done, but for another commit. Whoever finished it by hand did not say for which.
  v_again := rt.plan ->> 'of' is not null and v_commit is not null
    and exists (select 1 from public.entities e where e.id = rt.task_id and e.deleted_at is null and e.status_category = 'done')
    and v_commit is distinct from (select t.commit_sha from public.run_tries t where t.run_task_id = rt.id and t.outcome in ('done', 'handed_over') order by t.n desc limit 1);

  v_why_not := case
    when (internal.run_state(r)).state <> 'running' then 'held'
    when r.mode <> 'act' then 'watching'
    when exists (select 1 from internal.craft_approval_states(r.craft_id) s where s.state <> 'approved') then 'approval'
    when internal.run_has_new_plan(r) then 'plan'
    when not exists (select 1 from public.members m where m.entity_id = r.person_id and m.status = 'active') then 'person'
    when rt.dropped_at is not null then 'dropped'
    -- Somebody finished, cancelled, deleted, blocked, handed over or took it on since the job read it.
    when not v_again and not exists (
      select 1 from public.entities e join public.tasks t on t.entity_id = e.id
       where e.id = rt.task_id and e.deleted_at is null and e.status_category in ('to_do', 'in_progress') and t.work_status not in ('blocked', 'in_review')
         and internal.run_task_taken_at(e.id) is null) then 'status'
    when last.id is not null and last.outcome is null or internal.run_task_others(rt.task_id) > 0 then 'taken'
    -- A person's "try again" is good for one more, also when somebody lowers the limit after it. For another commit only
    -- counts how often it was finished, and not what it took.
    when coalesce(rt.again_at <= last.ended_at, true) and (
      not v_again and last.outcome not in ('gave_back', 'lost', 'not_started', 'no_login', 'replaced')
      or (select count(*) from public.run_tries t where t.run_task_id = rt.id
             and t.outcome = any(case when v_again then array['done'] else array['gave_back', 'lost'] end)) >= r.tries + rt.extra_tries) then 'tries'
    when (select count(*) from public.run_tries t where t.run_id = r.story_id and t.outcome is null) >= r.agents then 'limit'
  end;
  if v_why_not is null then
    -- The places of a server are counted by one claim at a time, whichever run it is for.
    perform pg_advisory_xact_lock(hashtextextended('run_places:' || p_node_id, 0));
    if internal.run_places(p_node_id, null) >= p_slots then v_why_not := 'room'; end if;
  end if;
  if v_why_not is null and v_again then
    -- With the event row nobody in the space moves a task any more. Somebody may have moved this one before that.
    perform 1 from public.space_event_seq s where s.space_id = (select e.space_id from public.entities e where e.id = rt.task_id) for update;
    if not exists (select 1 from public.entities e where e.id = rt.task_id and e.status_category = 'done') or not internal.open_run_task(rt.task_id) then
      v_why_not := 'taken';
    end if;
  end if;
  if v_why_not is not null then
    return jsonb_build_object('claimed', false, 'reason', v_why_not);
  end if;

  insert into public.run_tries(run_task_id, run_id, n, node_id, person_id, hours, commit_sha, why)
  values (rt.id, r.story_id, coalesce(last.n, 0) + 1, p_node_id, r.person_id, r.hours, v_commit, p_why)
  returning id into v_try;
  perform internal.log_run(r.story_id, 'start', format('start:%s:%s', rt.id, coalesce(last.n, 0) + 1), p_why, null, rt.id, coalesce(last.n, 0) + 1);
  perform internal.run_changed(r.story_id);
  return jsonb_build_object('claimed', true, 'tryId', v_try, 'n', coalesce(last.n, 0) + 1);
end
$$;
revoke all on function public.claim_run_try(uuid, text, integer, text, text) from public;
grant execute on function public.claim_run_try(uuid, text, integer, text, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 3. The session of a try.
-- -----------------------------------------------------------------------------

-- Whether this is the agent that the try was claimed for: made after it, for its person, with the owner of the task as
-- teammate and at work on that task, and neither another agent's nor a loop's, nor another try's.
create function internal.run_try_fits(t public.run_tries, p_session_id uuid) returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select exists (
    select 1 from public.entities s join public.run_tasks rt on rt.id = t.run_task_id
     where s.id = p_session_id and s.kind = 'work_session' and s.created_at >= t.started_at and s.created_by = t.person_id
       and exists (select 1 from public.edges w where w.src_id = s.id and w.dst_id = rt.task_id and w.type = 'working_on')
       and exists (select 1 from public.edges p where p.src_id = rt.owner_id and p.dst_id = s.id and p.type = 'participates_in')
       and not exists (select 1 from public.edges x where x.src_id = s.id and x.type in ('launched_by', 'triggered_by'))
       and not exists (select 1 from public.run_tries other where other.session_id = s.id and other.id <> t.id))
$$;
revoke all on function internal.run_try_fits(public.run_tries, uuid) from public;

-- A try as it is now, with the lock of its run, which every door takes first. For the job only.
create function internal.run_try_for_job(p_try_id uuid) returns public.run_tries
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries;
begin
  perform internal.require_run_controller();
  perform 1 from public.runs r where r.story_id = (select x.run_id from public.run_tries x where x.id = p_try_id) for no key update;
  select * into t from public.run_tries where id = p_try_id;
  if t.id is null then
    raise exception 'no such try' using errcode = 'P0002';
  end if;
  return t;
end
$$;
revoke all on function internal.run_try_for_job(uuid) from public;

create function public.record_run_try(p_try_id uuid, p_session_id uuid) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries := internal.run_try_for_job(p_try_id);
begin
  if t.session_id = p_session_id then return; end if; -- found by `recover_run_tries` meanwhile
  if t.outcome is not null or t.session_id is not null or not internal.run_try_fits(t, p_session_id) then
    raise exception 'this is not the session that the try was claimed for' using errcode = '23514',
      detail = jsonb_build_object('reason', 'not_its_session')::text;
  end if;
  update public.run_tries set session_id = p_session_id where id = t.id;
  perform internal.run_changed(t.run_id);
end
$$;
revoke all on function public.record_run_try(uuid, uuid) from public;
grant execute on function public.record_run_try(uuid, uuid) to tm8_app;

-- The server went down after it had started an agent and before it noted which. Gives how many it found.
create function public.recover_run_tries(p_run_id uuid) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries;
  v_session uuid;
  v_found integer := 0;
begin
  perform internal.require_run_controller();
  for t in select * from public.run_tries x where x.run_id = p_run_id and x.outcome is null and x.session_id is null order by x.started_at loop
    t := internal.run_try_for_job(t.id);
    continue when t.outcome is not null or t.session_id is not null;
    select w.src_id into v_session
      from public.run_tasks rt join public.edges w on w.dst_id = rt.task_id and w.type = 'working_on' join public.entities s on s.id = w.src_id
     where rt.id = t.run_task_id and internal.run_try_fits(t, w.src_id) order by s.created_at, s.id limit 1;
    continue when not found;
    update public.run_tries set session_id = v_session where id = t.id;
    perform internal.run_changed(p_run_id);
    v_found := v_found + 1;
  end loop;
  return v_found;
end
$$;
revoke all on function public.recover_run_tries(uuid) from public;
grant execute on function public.recover_run_tries(uuid) to tm8_app;

-- -----------------------------------------------------------------------------
-- 4. A try ends.
-- -----------------------------------------------------------------------------

-- The run ends the session itself, or closes its work, and says why before it does: who finds the session ended reads
-- here that it was the run. For a stop it is said afterwards, and once for each Stop.
create function public.mark_run_try_ending(p_try_id uuid, p_ending text, p_why text) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries := internal.run_try_for_job(p_try_id);
begin
  if t.outcome is not null then return; end if;
  update public.run_tries set ending = p_ending, ending_at = clock_timestamp() where id = t.id;
  perform internal.log_run(t.run_id, 'end', concat_ws(':', 'end', t.run_task_id, t.n, p_ending, case when p_ending = 'stop' then (
      select internal.w2_iso((internal.run_state(r)).at) from public.runs r where r.story_id = t.run_id) end),
    p_why, null, t.run_task_id, t.n, t.session_id);
  perform internal.run_changed(t.run_id);
end
$$;
revoke all on function public.mark_run_try_ending(uuid, text, text) from public;
grant execute on function public.mark_run_try_ending(uuid, text, text) to tm8_app;

-- How it ended. False when that was known already: the first word stands.
create function public.settle_run_try(p_try_id uuid, p_outcome text, p_said text) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries := internal.run_try_for_job(p_try_id);
begin
  if t.outcome is not null then return false; end if;
  update public.run_tries set outcome = p_outcome, said = p_said, ended_at = clock_timestamp() where id = t.id;
  perform internal.log_run(t.run_id, 'settle', format('settle:%s:%s', t.run_task_id, t.n), p_said, null, t.run_task_id, t.n, t.session_id);
  perform internal.run_changed(t.run_id);
  return true;
end
$$;
revoke all on function public.settle_run_try(uuid, text, text) from public;
grant execute on function public.settle_run_try(uuid, text, text) to tm8_app;

-- Its process ended, and its work did not: 480 brings it back, as the session it is. Once for one ending. False when
-- nobody will: this server has no start on record, coming back is switched off, or the list has given up on it.
create function public.list_run_comeback(p_try_id uuid, p_node_id text, p_why text) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.run_tries := internal.run_try_for_job(p_try_id);
  v_ended timestamptz := (select ws.exited_at from public.work_sessions ws where ws.entity_id = t.session_id and ws.status in ('exited', 'failed'));
  v_start integer := (select s.id from public.telemetry_starts s where s.node_id = p_node_id order by s.started_at desc limit 1);
begin
  if t.outcome is not null or v_ended is null or v_start is null or not internal.sessions_come_back() then return false; end if;
  insert into public.session_comebacks(session_id, ended_at, start_id, was_working, state, listed_by)
  values (t.session_id, v_ended, v_start, true, 'waiting', 'run') on conflict do nothing;
  if found then
    -- After a Stop it did not end by itself, and that does not count.
    update public.run_tries set brought_back = t.brought_back + case when t.ending = 'stop' then 0 else 1 end, ending = null, ending_at = null where id = t.id;
    perform internal.log_run(t.run_id, 'bring_back', format('bring_back:%s:%s', t.session_id, internal.w2_iso(v_ended)), p_why, null, t.run_task_id, t.n, t.session_id);
    perform internal.run_changed(t.run_id);
  end if;
  return exists (select 1 from public.session_comebacks c where c.session_id = t.session_id and c.ended_at = v_ended and c.state <> 'not_back');
end
$$;
revoke all on function public.list_run_comeback(uuid, text, text) from public;
grant execute on function public.list_run_comeback(uuid, text, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 5. What a person is asked. `p_asks` is `RunAsk[]`: all that hold now.
--
--    A request lies on the task, the pull request or the run's story, and is one of
--    tm8's own (264): its key says what it is about, so it is raised once, and
--    nobody else words it (474). It ends with its reason. One that a person put
--    away after that reason began is not raised again.
--    To merge it is 474's request, key and words, so that an agent and the run never
--    ask for the same twice. One that an agent asked for is the agent's. The run asks
--    for the commit that was tested and reviewed, and only while that is the newest.
--    Raised and cleared as 473 does it: nobody waits for the row of the item.
-- -----------------------------------------------------------------------------

-- 474 gives an open request to merge other words when the pull request gets another commit. The run's own ends then: nobody
-- has judged that one. One line of the function as it stands in the database.
do $patch$
declare
  old_text constant text := '  update public.attention_requests
     set reason = internal.merge_request_words(new), version = version + 1';
  src text := pg_get_functiondef('internal.merge_requests_follow_pull_request()'::regprocedure);
begin
  if position(old_text in src) = 0 then
    raise exception '483: internal.merge_requests_follow_pull_request no longer has the line this migration changes';
  end if;
  execute replace(src, old_text, $new$  if lower(new.head_sha) is distinct from lower(old.head_sha) then
    perform internal.clear_attention_signal(new.space_id, ar.signal_key, new.entity_id, 'The pull request has another commit.')
       from public.attention_requests ar
      where ar.entity_id = new.entity_id and ar.status in ('open', 'acknowledged') and starts_with(ar.signal_key, 'merge:') and ar.source_session_id is null
        and exists (select 1 from public.run_tasks rt join public.edges k on k.src_id = rt.task_id and k.type = 'tracks' where k.dst_id = new.entity_id);
  end if;
$new$ || old_text);
end
$patch$;

-- What the asks change: a request that is new, one in other words or for another person, and one that no longer holds.
-- `at` is the place in the list.
create function internal.run_ask_changes(p_run_id uuid, p_asks jsonb) returns table (
  change text, request_id uuid, entity_id uuid, signal_key text, words text, level text, action_type text, requested_by uuid, assignee_id uuid,
  run_task_id uuid, log_key text, at bigint
) language sql stable set search_path = public, internal, pg_temp as $$
  with run as (
    select r.*, story.space_id, story.created_by,
           -- Whom it asks when nobody is named: its person, or the craft's owner when they are gone.
           (select m.entity_id from public.members m left join public.product_crafts craft on craft.craft_id = r.craft_id
             where m.entity_id in (r.person_id, craft.owner_id) and m.status = 'active' order by m.entity_id <> r.person_id limit 1) as asks
      from public.runs r join public.entities story on story.id = r.story_id where r.story_id = p_run_id
  ), wanted as (
    select list.at, coalesce(a."pullId", rt.task_id, run.story_id) as entity_id, a.level, a.action, coalesce(rt.owner_id, run.created_by) as requested_by, who.id as assignee_id, rt.id as run_task_id, a.since,
           case when a.about = 'merge' then 'merge:' || who.id else format('run:%s:%s', coalesce(rt.id, run.story_id), a.about) end as signal_key,
           left(btrim(case when a.about = 'merge' then (select internal.merge_request_words(pr) from public.pull_requests pr where pr.entity_id = a."pullId") else a.says end), 500) as words,
           format('ask:%s:%s:%s', coalesce(rt.id, run.story_id), a.about, internal.w2_iso(a.since)) as log_key
      from run cross join jsonb_array_elements(p_asks) with ordinality as list(ask, at)
      cross join lateral jsonb_to_record(ask) as a(about text, "runTaskId" uuid, "pullId" uuid, commit text, says text, level text, action text, since timestamptz, "memberId" uuid)
      -- One who is named and has left the space would never see it.
      cross join lateral (select coalesce((select m.entity_id from public.members m where m.entity_id = a."memberId" and m.status = 'active'), run.asks) as id) who
      left join public.run_tasks rt on rt.id = a."runTaskId" and rt.run_id = run.story_id
     where a.about <> 'merge' or exists (select 1 from public.pull_requests pr where pr.entity_id = a."pullId" and lower(pr.head_sha) is not distinct from lower(a.commit))
  ), asked as (
    select ar.* from run join public.attention_requests ar on ar.space_id = run.space_id and ar.signal_key is not null and ar.status in ('open', 'acknowledged')
     where starts_with(ar.signal_key, 'run:') and split_part(ar.signal_key, ':', 2) in (
             select p_run_id::text union all select rt.id::text from public.run_tasks rt where rt.run_id = p_run_id)
        or starts_with(ar.signal_key, 'merge:') and ar.source_session_id is null and exists (
             select 1 from public.run_tasks rt join public.edges k on k.src_id = rt.task_id and k.type = 'tracks' and k.dst_id = ar.entity_id where rt.run_id = run.story_id)
  )
  select 'new', null::uuid, w.entity_id, w.signal_key, w.words, w.level, w.action, w.requested_by, w.assignee_id, w.run_task_id, w.log_key, w.at
    from wanted w
   where w.signal_key is not null and not exists (
     select 1 from public.attention_requests ar where ar.entity_id = w.entity_id and ar.signal_key = w.signal_key
        and (ar.status in ('open', 'acknowledged') or ar.status in ('resolved', 'dismissed') and ar.resolved_at > w.since))
  union all
  select 'words', ar.id, ar.entity_id, ar.signal_key, w.words, null, null, null, w.assignee_id, w.run_task_id, null, w.at
    from asked ar join wanted w on w.entity_id = ar.entity_id and w.signal_key = ar.signal_key
   where (ar.reason, ar.assignee_id) is distinct from (w.words, w.assignee_id)
  union all
  select 'over', ar.id, ar.entity_id, ar.signal_key, null, null, null, null, null, null, null, null
    from asked ar where not exists (select 1 from wanted w where w.entity_id = ar.entity_id and w.signal_key = ar.signal_key)
$$;
revoke all on function internal.run_ask_changes(uuid, jsonb) from public;

create function public.sync_run_asks(p_run_id uuid, p_asks jsonb) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_space uuid := (select e.space_id from public.runs r join public.entities e on e.id = r.story_id where r.story_id = p_run_id);
  c record;
  v_touched uuid[] := '{}';
  v_moved uuid[];
begin
  perform internal.require_run_controller();
  if v_space is null then
    raise exception 'no such run' using errcode = 'P0002';
  end if;
  if not exists (select 1 from internal.run_ask_changes(p_run_id, p_asks)) then return 0; end if;

  -- Whoever finishes a task has its row and then wants the event row. Whoever starts an agent on it has the event row and
  -- then wants the task's. So nobody is waited for from here on: an item or a request that somebody has right now is left
  -- to the next tick, which finds the same change again.
  perform 1 from public.runs where story_id = p_run_id for no key update;
  perform 1 from public.space_event_seq where space_id = v_space for update;
  for c in select * from internal.run_ask_changes(p_run_id, p_asks) x order by x.at nulls first loop
    if c.change = 'new' then
      perform 1 from public.entities where id = c.entity_id for key share skip locked;
      continue when not found;
      if starts_with(c.signal_key, 'merge:') then -- an agent asks for this too, and has the pull request first (474)
        perform 1 from public.pull_requests where entity_id = c.entity_id for no key update skip locked;
        continue when not found;
      end if;
      insert into public.attention_requests(space_id, entity_id, reason, points, requested_by, origin, signal_key, level, action_type, assignee_id)
      values (v_space, c.entity_id, c.words, case c.level when 'high' then 70 else 40 end, c.requested_by, 'system', c.signal_key, c.level, c.action_type, c.assignee_id);
      perform internal.log_run(p_run_id, 'ask', c.log_key, c.words, null, c.run_task_id);
    else
      perform 1 from public.attention_requests where id = c.request_id and status in ('open', 'acknowledged') for no key update skip locked;
      continue when not found;
      update public.attention_requests set version = version + 1,
             reason = coalesce(c.words, reason), assignee_id = case c.change when 'words' then c.assignee_id else assignee_id end,
             status = case c.change when 'over' then 'cleared' else status end, resolved_at = case c.change when 'over' then now() end
       where id = c.request_id;
    end if;
    v_touched := v_touched || c.entity_id;
  end loop;

  -- 473: the item moves up when its row is free. Otherwise open screens are told, and nothing waits.
  with free as (
    select id from public.entities where id = any(v_touched) and deleted_at is null order by id for no key update skip locked
  ), moved as (
    update public.entities e set activity_at = now(), updated_at = clock_timestamp() from free where e.id = free.id returning e.id
  )
  select coalesce(array_agg(id), '{}') into v_moved from moved;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  select e.space_id, internal.next_event_seq(e.space_id), 'entity.upsert', to_jsonb(e) || jsonb_build_object('derived', 'run')
    from public.entities e where e.id = any(v_touched) and not e.id = any(v_moved) and e.deleted_at is null;
  if cardinality(v_touched) > 0 then perform internal.run_changed(p_run_id); end if;
  return cardinality(v_touched);
end
$$;
revoke all on function public.sync_run_asks(uuid, jsonb) from public;
grant execute on function public.sync_run_asks(uuid, jsonb) to tm8_app;

-- -----------------------------------------------------------------------------
-- 6. The log: [{"what", "key", "why", "runTaskId", "n", "sessionId", "acted"}],
--    in the order in which it is to be read. Gives how many lines were new.
-- -----------------------------------------------------------------------------
create function public.write_run_log(p_run_id uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  l record;
  v_new integer := 0;
begin
  perform internal.require_run_controller();
  for l in
    select x.* from jsonb_array_elements(p_lines) with ordinality as list(line, at)
      cross join lateral jsonb_to_record(line) as x(what text, key text, why text, "runTaskId" uuid, n integer, "sessionId" uuid, acted boolean)
     where not exists (select 1 from public.run_log o where o.run_id = p_run_id and o.key = x.key and o.acted = x.acted)
     order by list.at
  loop
    if v_new = 0 then perform 1 from public.runs where story_id = p_run_id for no key update; end if;
    v_new := v_new + internal.log_run(p_run_id, l.what, l.key, l.why, null, l."runTaskId", l.n, l."sessionId", l.acted)::integer;
  end loop;
  if v_new > 0 then perform internal.run_changed(p_run_id); end if;
  return v_new;
end
$$;
revoke all on function public.write_run_log(uuid, jsonb) from public;
grant execute on function public.write_run_log(uuid, jsonb) to tm8_app;

reset role;
