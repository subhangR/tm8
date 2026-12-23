-- =============================================================================
-- 481  WHAT A RESTART REALLY COST (Observe, 469).
--
-- Observe calls the sessions that a restart ended lost. Since 480 the server
-- brings them back by itself, so each restart also says how many of them it has
-- brought back, and the screens call lost what is left.
--
-- `internal.telemetry_restarts` is 469's. Changed: `cameBack`. Nobody came back by
-- themselves before 480, and there is no row that says otherwise: 0.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create or replace function internal.telemetry_restarts(
  p_space_id uuid, p_from timestamptz, p_to timestamptz, p_operator boolean, p_node_id text default null
) returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'sessionsEnded', case when x.doubtful = 0 then x.certain end, 'certain', x.certain, 'recorded', x.recorded,
           'cameBack', x.back,
           'reason', case when p_operator then x.reason end, 'downSeconds', case when p_operator then x.down end) order by x.at), '[]')
    from (
      select r.started_at as at, r.reason, round(extract(epoch from r.started_at - r.away_since)) as down, true as recorded,
             (select count(*) from public.entities e where e.id = any (r.ended_sessions) and (p_space_id is null or e.space_id = p_space_id)) as certain,
             (select count(*) from public.entities e where e.id = any (r.doubtful_sessions) and (p_space_id is null or e.space_id = p_space_id)) as doubtful,
             (select count(*) from public.session_comebacks c join public.entities e on e.id = c.session_id
               where c.start_id = r.id and c.listed_by = 'restart' and c.state = 'back' and (p_space_id is null or e.space_id = p_space_id)) as back
        from public.telemetry_starts r
       where r.started_at >= p_from and r.started_at < p_to and (p_node_id is null or r.node_id = p_node_id)
      union all
      select l.at, null, null, false, count(*), 0, 0
        from internal.telemetry_lost(p_from) l join public.entities e on e.id = l.session_id
       where l.start_id is null and l.at < p_to and (p_space_id is null or e.space_id = p_space_id)
       group by l.at) x
   -- The first record is no restart by itself. It is listed for what it cost, and only where it did.
   where x.reason is distinct from 'first_start' or x.certain + x.doubtful > 0
$$;

reset role;
