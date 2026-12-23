-- =============================================================================
-- 478  THE PULL REQUEST PAGES: the pull requests of a Space, and one of them with
--      its checks one by one. Plan items 1.4 and 1.8.
--      packages/contract/src/work-board.ts says what they answer.
--
-- Two reads, over what the watcher stores already (103, 306, 474). No table, no
-- column, nothing is written.
--
-- WHO. As in 477: the members of the Space and the agents that act for them. A pull
-- request of another Space answers like one that is not there.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

/*
 * Pull requests with whose they are: the rows of the list, and the head of one page. In
 * one call for all of them, for the reason 477 gives. It does not check who is asking.
 */
create function internal.work_pull_request_rows(p_ids uuid[]) returns table (id uuid, item jsonb, all_tasks jsonb)
language sql stable set search_path = public, internal, pg_temp as $$
  select pr.entity_id, internal.work_pull_request(pr) || jsonb_build_object(
           'session', case when ws.entity_id is not null then jsonb_build_object(
             'id', ws.entity_id, 'title', nullif(btrim(ws.title), ''),
             'teammate', case when tm.entity_id is not null then jsonb_build_object('id', tm.entity_id, 'title', nullif(btrim(tm.name), '')) end,
             -- By its process, whatever became of its work: that is who gets the failures (103's claim_pending_nudges).
             'running', ws.status in ('spawning', 'running', 'idle'),
             'endedAt', case when ws.status in ('exited', 'failed') then coalesce(ws.exited_at, ws.status_changed_at) end) end,
           'task', t.list->0, 'tasks', jsonb_array_length(t.list)),
         t.list
    from public.pull_requests pr
    -- `offset 0`: otherwise the question is asked again for each place that names its answer.
    cross join lateral (select internal.pr_owning_session(pr.entity_id) as id offset 0) o
    left join public.work_sessions ws on ws.entity_id = o.id
    cross join lateral (select internal.telemetry_teammate(ws.entity_id) as id offset 0) mate
    left join public.entities me on me.id = mate.id and me.space_id = pr.space_id and me.deleted_at is null and me.visibility = 'space'
    left join public.team_members tm on tm.entity_id = me.id
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('id', k.entity_id, 'title', k.title, 'status', k.work_status) order by w.created_at, w.id), '[]') as list
        from public.edges w join public.tasks k on k.entity_id = w.src_id
        join public.entities ke on ke.id = k.entity_id and ke.space_id = pr.space_id and ke.deleted_at is null and ke.visibility = 'space'
       where w.dst_id = pr.entity_id and w.type = 'tracks') t
   where pr.entity_id = any (p_ids)
$$;
revoke all on function internal.work_pull_request_rows(uuid[]) from public;

create function public.read_pull_requests(p_space_id uuid, p_since timestamptz, p_open_max integer, p_unread_max integer, p_settled_max integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
begin
  perform internal.require_space_member(p_space_id);
  return (
    with settled as materialized (
      -- When each was merged or closed the event log has (082). The row itself does not say: every look at GitHub moves its
      -- `updated_at`. As in 469, the events of the period are read once, by their time.
      select pr.entity_id as id, max(v.occurred_at) as at
        from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
        join public.pull_requests pr on pr.entity_id = s.id and pr.space_id = p_space_id and pr.state = v.payload->>'state'
       where v.occurred_at >= p_since and v.space_id = p_space_id and v.event_type = 'git.pr_state_changed' and pr.state in ('merged', 'closed')
       group by pr.entity_id
    ), mine as materialized (
      select m.id, m.part, m.at, row_number() over (partition by m.part order by m.at desc, m.id) as place
        from (-- A pull request is linked as open. Until tm8 has read it, nobody knows whether it is.
              select pr.entity_id as id, case when pr.fetched_at is null then 'unread' else 'open' end as part, pr.created_at as at
                from public.pull_requests pr where pr.space_id = p_space_id and pr.state in ('open', 'draft')
              union all
              select t.id, 'settled', t.at from settled t) m
        join public.entities e on e.id = m.id and e.deleted_at is null and e.visibility = 'space'
    ), shown as materialized (
      select r.id, r.item || jsonb_build_object('settledAt', case m.part when 'settled' then m.at end) as item
        from internal.work_pull_request_rows(array(
          select x.id from mine x where x.place <= case x.part when 'open' then p_open_max when 'unread' then p_unread_max else p_settled_max end)) r
        join mine m on m.id = r.id
    )
    select jsonb_build_object(
      'open', coalesce(jsonb_agg(s.item order by m.place) filter (where m.part = 'open' and s.id is not null), '[]'), 'openTotal', count(*) filter (where m.part = 'open'),
      'unread', coalesce(jsonb_agg(s.item order by m.place) filter (where m.part = 'unread' and s.id is not null), '[]'), 'unreadTotal', count(*) filter (where m.part = 'unread'),
      'settled', coalesce(jsonb_agg(s.item order by m.place) filter (where m.part = 'settled' and s.id is not null), '[]'), 'settledTotal', count(*) filter (where m.part = 'settled'))
      from mine m left join shown s on s.id = m.id);
end
$$;
revoke all on function public.read_pull_requests(uuid, timestamptz, integer, integer, integer) from public;
grant execute on function public.read_pull_requests(uuid, timestamptz, integer, integer, integer) to tm8_app;

create function public.read_pull_request(p_pull_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  pr public.pull_requests;
begin
  select q.* into pr from public.pull_requests q join public.entities e on e.id = q.entity_id
   where q.entity_id = p_pull_request_id and e.deleted_at is null and e.visibility = 'space';
  -- One answer for a pull request that is not there and for one in another Space.
  if pr.entity_id is null or not internal.is_space_member(pr.space_id) then
    raise exception 'no such pull request' using errcode = 'P0002';
  end if;
  return (select jsonb_build_object('tasks', r.all_tasks, 'pullRequest', r.item || jsonb_build_object(
            -- The log is asked by its subject alone. With the Space beside it the planner would read the Space's whole log instead.
            'settledAt', case when pr.state in ('merged', 'closed') then (
              select max(v.occurred_at) from public.workspace_events v
               where v.subject_ids @> array[pr.entity_id] and v.event_type = 'git.pr_state_changed' and v.payload->>'state' = pr.state) end))
            from internal.work_pull_request_rows(array[pr.entity_id]) r) || jsonb_build_object(
    'commit', (select jsonb_build_object('id', c.entity_id, 'message', c.message, 'author', c.author, 'committedAt', c.committed_at)
                 from public.commits c join public.entities ce on ce.id = c.entity_id and ce.deleted_at is null
                where c.space_id = pr.space_id and c.provider = pr.provider and c.repo = pr.repo and c.sha = lower(pr.head_sha)),
    'checks', (
      select coalesce(jsonb_agg(jsonb_build_object('name', k.check_name, 'result', k.result, 'conclusion', k.conclusion, 'url', k.details_url,
               'startedAt', k.started_at, 'endedAt', k.completed_at) order by array_position(array['failed', 'running', 'passed'], k.result), k.check_name), '[]')
        from (select f.*, case when internal.check_conclusion_is_failure(f.conclusion) then 'failed' when f.status <> 'completed' then 'running' else 'passed' end as result
                from public.pr_check_facts f where f.pr_entity_id = pr.entity_id and f.head_sha = lower(pr.head_sha)) k),
    'threads', (
      select coalesce(jsonb_agg(jsonb_build_object('path', t.path, 'line', t.line, 'author', t.author, 'text', coalesce(t.body_excerpt, ''), 'comments', t.comment_count,
               'resolved', t.is_resolved, 'outdated', t.is_outdated) order by t.is_resolved, t.is_outdated, t.path, t.line, t.thread_key), '[]')
        from public.pr_review_thread_facts t where t.pr_entity_id = pr.entity_id),
    -- What went back to its agent, or waits for it (103's queue). The name of a check stands in the fact it was made of.
    'sentBack', (
      select coalesce(jsonb_agg(jsonb_build_object('at', n.detected_at, 'loop', n.loop_kind, 'status', n.status, 'reason', n.retire_reason, 'commit', n.head_sha,
               'name', case n.loop_kind when 'ci_failure' then n.payload->>'name' when 'review_thread' then n.payload->>'path' end) order by n.detected_at, n.id), '[]')
        from public.pending_session_nudges n where n.pr_entity_id = pr.entity_id),
    -- 474 writes this when somebody merges in tm8. A merge on GitHub leaves no name here.
    'merge', (
      select jsonb_build_object('at', a.created_at, 'commit', a.summary->>'commit', 'mergeCommit', a.summary->>'mergeCommit',
               'by', (select jsonb_build_object('id', m.entity_id, 'title', nullif(btrim(m.display_name), '')) from public.members m
                       where m.entity_id = a.actor_id and m.space_id = pr.space_id))
        from public.activity a where a.entity_id = pr.entity_id and pr.state = 'merged' and a.summary->>'change' = 'merged' order by a.created_at desc limit 1));
end
$$;
revoke all on function public.read_pull_request(uuid) from public;
grant execute on function public.read_pull_request(uuid) to tm8_app;

reset role;
