-- =============================================================================
-- 515 — the count of running sessions looks only at those that run
-- (task 01a2d285-c038-7ab4).
--
-- `session_capacity` (403) is part of every `execution.liveness`, which a page
-- waits for before it opens a Space, and asks again every half minute. It asked
-- `work_session_counts_against_cap` of every session there ever was: 24 ms for
-- 1,900 of them, and more with each one. That function says no to any whose
-- status is not one of three, so the three are named here too, and the index
-- that is there for them since 001 (`work_sessions_status_idx`) finds them: 1 ms.
--
-- Same figures, same shape, same grants.
-- =============================================================================
set local lock_timeout = '5s';
set role tm8_graph_owner;

create or replace function public.session_capacity(
  p_node_id text, p_held uuid[], p_stale_after interval
) returns table (used integer, ghosts integer)
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select count(*)::integer,
         case when p_node_id is null then null
              else (count(*) filter (
                      where ws.node_id = p_node_id
                        and not (ws.entity_id = any(coalesce(p_held, '{}'::uuid[])))
                        and ws.status_changed_at < now() - greatest(coalesce(p_stale_after, interval '10 minutes'),
                                                                    interval '0')))::integer end
    from public.work_sessions ws
    join public.entities e on e.id = ws.entity_id
   where ws.status in ('spawning', 'running', 'idle')
     and internal.work_session_counts_against_cap(ws.status, ws.outcome, ws.session_kind, e.deleted_at)
$$;

reset role;
