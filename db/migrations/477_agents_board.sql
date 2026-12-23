-- =============================================================================
-- 477  THE AGENTS BOARD: every agent session of a Space that runs, ended lately
--      or has an open pull request, in one read. Plan item 1.10.
--      packages/contract/src/work-board.ts says what it answers, and holds the
--      rules that make a word and a column of it.
--
-- Everything here was recorded already. This change adds functions and two
-- indexes, no table and no column, and it writes nothing.
--
-- WHO. The members of the Space, and the agents that act for them
-- (`require_space_member`, which honours the pin of a session to its Space). The
-- read goes past the row rules in order to be fast, so it names only what every
-- member can open, and a project only where this reader can.
--
-- NOTHING IS A STATE. These are facts, and what is not known is null.
--
-- A BIG SPACE. A function in SQL is planned again for each call when it is called
-- from inside another one, and planning costs more here than reading. So the
-- helpers call no helper, and are called from the one query of the read.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- Which agent a pull request belongs to (103's pr_owning_session) is asked for each
-- open one. Two of its three answers go by the name of the branch and by the commit,
-- and without these each question tries every project in turn, and reads all commits
-- of the Space.
create index worktrees_branch_idx on public.worktrees (branch);
create index commits_sha_idx on public.commits (sha);

-- -----------------------------------------------------------------------------
-- 1. What the reads of the board and of the pull requests (478) share. None of
--    these checks who is asking, so none may be called from outside.
-- -----------------------------------------------------------------------------

/*
 * What was merged or closed since `p_since`, and when, as the event log has it (082). The
 * row itself does not say: each look at GitHub moves its `updated_at`. As in 469, the
 * events of the period are read once, by their time.
 */
create function internal.work_settled(p_space_id uuid, p_since timestamptz) returns table (id uuid, at timestamptz)
language plpgsql stable set search_path = public, internal, pg_temp rows 100 as $$
begin
  return query
    select pr.entity_id, max(v.occurred_at)
      from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
      join public.pull_requests pr on pr.entity_id = s.id and pr.space_id = p_space_id and pr.state = v.payload->>'state'
     where v.occurred_at >= p_since and v.space_id = p_space_id and v.event_type = 'git.pr_state_changed' and pr.state in ('merged', 'closed')
     group by pr.entity_id;
end
$$;
revoke all on function internal.work_settled(uuid, timestamptz) from public;

-- A pull request as every page shows it. A check counts as the verdict counts it (474).
create function internal.work_pull_request(pr public.pull_requests) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'id', pr.entity_id, 'repository', pr.repo, 'number', pr.number, 'title', nullif(btrim(pr.title), ''), 'url', pr.url, 'state', pr.state,
    'headRef', pr.head_ref, 'baseRef', pr.base_ref, 'headSha', pr.head_sha, 'ciStatus', pr.ci_status, 'mergeableState', pr.mergeable_state,
    'fetchedAt', pr.fetched_at, 'lastPolledAt', pr.last_polled_at, 'pollError', pr.last_poll_error, 'firstSeenAt', pr.created_at,
    -- 103's watch list: the open ones that a task tracks.
    'followed', pr.state in ('open', 'draft') and exists (select 1 from public.edges t where t.dst_id = pr.entity_id and t.type = 'tracks'),
    'checks', (
      select jsonb_build_object('passed', count(*) filter (where not k.failed and not k.running), 'failed', count(*) filter (where k.failed),
               'running', count(*) filter (where k.running and not k.failed))
        from (select coalesce(internal.check_conclusion_is_failure(f.conclusion), false) as failed, f.status <> 'completed' as running
                from public.pr_check_facts f where f.pr_entity_id = pr.entity_id and f.head_sha = lower(pr.head_sha)) k),
    'openThreads', (select count(*) from public.pr_review_thread_facts t where t.pr_entity_id = pr.entity_id and not t.is_resolved))
$$;
revoke all on function internal.work_pull_request(public.pull_requests) from public;

/*
 * What the sessions of a Space ask of a person: the open requests a session made,
 * those that stand on a session, and those of a form that a session made (266 raises
 * them for the form, without naming the session). A note that wants no answer is left out.
 */
create function internal.work_asks(p_space_id uuid)
returns table (session_id uuid, id uuid, entity_id uuid, entity_kind text, words text, person_id uuid, at timestamptz, to_merge boolean)
language sql stable set search_path = public, internal, pg_temp as $$
  select s.id, ar.id, ar.entity_id, e.kind, ar.reason, ar.assignee_id, ar.created_at, coalesce(starts_with(ar.signal_key, 'merge:'), false)
    from public.attention_requests ar
    join public.entities e on e.id = ar.entity_id and e.space_id = p_space_id and e.deleted_at is null and e.visibility = 'space'
    cross join lateral (
      select coalesce(ar.source_session_id, case e.kind when 'work_session' then e.id when 'form' then (
        select a.dst_id from public.edges a where a.src_id = e.id and a.type = 'authored_from' order by a.created_at limit 1) end) as id) s
   where ar.space_id = p_space_id and ar.status in ('open', 'acknowledged') and ar.level <> 'fyi' and ar.action_type <> 'fyi' and s.id is not null
$$;
revoke all on function internal.work_asks(uuid) from public;

-- The tasks of a session, of its own Space: what it works on, then what it was given and has not begun (301), then what
-- it worked on. A session can be given a task of another Space, and not everybody who sees the session sees that.
create function internal.work_tasks(p_space_id uuid, p_session_id uuid) returns table (task jsonb, tasks bigint)
language sql stable set search_path = public, internal, pg_temp as $$
  select (array_agg(jsonb_build_object('id', t.entity_id, 'title', t.title, 'status', t.work_status) order by x.rank, x.at desc, t.entity_id))[1], count(*)
    from (
      select w.dst_id as id, case when w.props->>'endedAt' is null then 0 else 2 end as rank, w.created_at as at
        from public.edges w where w.src_id = p_session_id and w.type = 'working_on'
      union all
      select h.source_entity_id, 1, max(h.created_at)
        from public.session_handoffs h
       where h.target_work_session_id = p_session_id and h.withdrawn_at is null
         and not exists (select 1 from public.edges o where o.src_id = p_session_id and o.dst_id = h.source_entity_id and o.type = 'working_on')
       group by h.source_entity_id) x
    join public.entities e on e.id = x.id and e.space_id = p_space_id and e.deleted_at is null and e.visibility = 'space'
    join public.tasks t on t.entity_id = x.id
$$;
revoke all on function internal.work_tasks(uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- 2. The read.
-- -----------------------------------------------------------------------------

-- `p_max`: how many sessions come one by one, the last to start. `p_ended_max`: how many of those that ended since `p_since`
-- are among them at most, the last to end. `p_pulls_max`: how many pull requests of one session. `jit = off`: compiling this
-- query takes longer than running it.
create function public.read_agents_board(p_space_id uuid, p_since timestamptz, p_max integer, p_ended_max integer, p_pulls_max integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_me uuid;
begin
  perform internal.require_space_member(p_space_id);
  v_me := internal.current_member_id(p_space_id);
  return (
    with pulls as materialized (
      select o.session_id, pr.entity_id as id, pr.state in ('open', 'draft') as is_open, pr.created_at as at
        from public.pull_requests pr
        join public.entities e on e.id = pr.entity_id and e.deleted_at is null and e.visibility = 'space'
        -- `offset 0`: otherwise the question is asked again for each place that names its answer.
        cross join lateral (select internal.pr_owning_session(pr.entity_id) as session_id offset 0) o
       where pr.space_id = p_space_id and o.session_id is not null
         and (pr.state in ('open', 'draft') and pr.fetched_at is not null or pr.entity_id in (select s.id from internal.work_settled(p_space_id, p_since) s))
      union all
      -- Linked, and never read: tm8 does not know whether it is open, so it keeps no session on the board. Its branch and its
      -- commit are not known either, and so it belongs to the session that linked it.
      select a.dst_id, pr.entity_id, false, pr.created_at
        from public.pull_requests pr
        join public.entities e on e.id = pr.entity_id and e.deleted_at is null and e.visibility = 'space'
        join public.edges a on a.src_id = pr.entity_id and a.type = 'authored_from'
       where pr.space_id = p_space_id and pr.state in ('open', 'draft') and pr.fetched_at is null
    ), asks as materialized (
      select a.* from internal.work_asks(p_space_id) a
    ), ended as materialized (
      -- Every change of a session moves its activity, so what ended since then is found by the index on that.
      select ws.entity_id as id, ws.exited_at as at
        from public.entities e join public.work_sessions ws on ws.entity_id = e.id
       where e.space_id = p_space_id and e.kind = 'work_session' and e.activity_at >= p_since and e.deleted_at is null and e.visibility = 'space'
         and ws.session_kind = 'agent' and ws.status in ('exited', 'failed') and ws.exited_at >= p_since
    ), belong as materialized (
      select ws.entity_id as id
        from public.work_sessions ws join public.entities e on e.id = ws.entity_id
       where ws.status in ('spawning', 'running', 'idle') and ws.session_kind = 'agent'
         and e.space_id = p_space_id and e.deleted_at is null and e.visibility = 'space'
      union
      select p.session_id from pulls p where p.is_open
      union
      (select n.id from ended n order by n.at desc, n.id limit p_ended_max)
    ), shown as materialized (
      select ws.entity_id as id, coalesce(ws.started_at, ws.created_at) as started_at
        from belong b join public.work_sessions ws on ws.entity_id = b.id order by 2 desc, 1 limit p_max
    )
    select jsonb_build_object(
      'ended', (select count(*) from ended), 'total', (select count(*) from belong),
      'sessions', coalesce(jsonb_agg(jsonb_build_object(
        'id', ws.entity_id, 'title', nullif(btrim(ws.title), ''), 'model', ws.model, 'agentTool', ws.agent_tool,
        'teammate', case when tm.entity_id is not null then jsonb_build_object('id', tm.entity_id, 'title', nullif(btrim(tm.name), '')) end,
        'project', (select jsonb_build_object('id', d.entity_id, 'title', nullif(btrim(d.name), '')) from public.project_projection_details d
                     where d.entity_id = ws.project_entity_id and internal.entity_readable(d.entity_id)),
        'status', ws.status, 'statusSince', ws.status_changed_at, 'outcome', ws.outcome, 'endedKind', ws.ended_kind,
        'startedAt', c.started_at,
        'endedAt',case when ws.status in ('exited', 'failed') then coalesce(ws.exited_at, ws.status_changed_at) end,
        'task', t.task, 'tasks', t.tasks,
        'ask', a.ask, 'asks', a.asks,
        'pullRequests', p.list, 'pulls', p.pulls) order by c.started_at desc, c.id), '[]'))
      from shown c
      join public.work_sessions ws on ws.entity_id = c.id
      cross join lateral (select internal.telemetry_teammate(ws.entity_id) as id offset 0) mate
      left join public.entities me on me.id = mate.id and me.space_id = p_space_id and me.deleted_at is null and me.visibility = 'space'
      left join public.team_members tm on tm.entity_id = me.id
      cross join lateral internal.work_tasks(p_space_id, ws.entity_id) t
      cross join lateral (
        -- A request to merge last: what is ready says that by itself, and the question behind it would not be seen. So whether
        -- there is a question is the same for every reader, and which of them it is depends on who reads: theirs, or the oldest.
        select (array_agg(jsonb_build_object('id', x.id, 'entityId', x.entity_id, 'entityKind', x.entity_kind, 'words', x.words, 'at', x.at, 'toMerge', x.to_merge,
                 'person', case when m.entity_id is not null then jsonb_build_object('id', m.entity_id, 'title', nullif(btrim(m.display_name), '')) end)
                 order by x.to_merge, (x.person_id = v_me) is true desc, x.at, x.id))[1] as ask, count(*) as asks
          from asks x left join public.members m on m.entity_id = x.person_id and m.space_id = p_space_id where x.session_id = ws.entity_id) a
      cross join lateral (
        select coalesce(jsonb_agg(internal.work_pull_request(pr) order by n.place) filter (where n.place <= p_pulls_max), '[]') as list, count(*) as pulls
          from (select x.id, row_number() over (order by x.is_open desc, x.at desc, x.id) as place from pulls x where x.session_id = ws.entity_id) n
          join public.pull_requests pr on pr.entity_id = n.id) p);
end
$$;
revoke all on function public.read_agents_board(uuid, timestamptz, integer, integer, integer) from public;
grant execute on function public.read_agents_board(uuid, timestamptz, integer, integer, integer) to tm8_app;

reset role;
