-- =============================================================================
-- 499  THE EVENT LOG AND THE STORED VERSIONS ARE TRIMMED.
--
-- 001 and 003 each wrote a prune for the scheduler to call. The scheduler's jobs
-- stayed stubs, so neither ever ran, and both would have deleted everything in one
-- transaction. These two take their place: a batch per call, for the node's owner.
--
-- Nothing is trimmed by this file. The server's jobs call the doors, with the days
-- of TM8_EVENT_RETENTION_DAYS and TM8_VERSION_RETENTION_DAYS.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

drop function internal.prune_workspace_events(interval);
drop function internal.prune_entity_versions(integer);

-- When a pull request was merged or closed is written nowhere but in its event (469, 478).
create function internal.event_outlives_retention(p_event_type text) returns boolean
language sql immutable as $$ select p_event_type = 'git.pr_state_changed' $$;
comment on function internal.event_outlives_retention(text) is
  '499: events that are never trimmed. What stands before the oldest OTHER event of a Space is a log with gaps.';
revoke all on function internal.event_outlives_retention(text) from public;
grant execute on function internal.event_outlives_retention(text) to tm8_app;

/*
 * Events past their time, the oldest first. The newest event that a whole Space can
 * read stays, however old: readers take the highest `seq` there is as "up to here",
 * and that must not move back.
 */
create function public.prune_workspace_events(p_retain interval, p_batch integer default 5000) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare removed integer;
begin
  perform internal.require_node_admin();
  if p_retain is null or p_retain < interval '7 days' then
    raise exception 'events are kept for at least 7 days' using errcode = '22023';
  end if;
  delete from public.workspace_events w where w.id in (
    select o.id from public.workspace_events o
     where o.occurred_at < now() - p_retain and not internal.event_outlives_retention(o.event_type)
       and o.seq < (select n.seq from public.workspace_events n
                     where n.space_id = o.space_id and n.recipient_member_id is null order by n.seq desc limit 1)
     order by o.occurred_at limit least(greatest(coalesce(p_batch, 5000), 1), 10000));
  get diagnostics removed = row_count;
  return removed;
end
$$;
revoke all on function public.prune_workspace_events(interval, integer) from public;
grant execute on function public.prune_workspace_events(interval, integer) to tm8_app;

/*
 * Versions past their time, but never one of the newest `p_keep` of an entity and
 * never one that something names (471). Goes through the entities by id: `after` is
 * where the next call goes on, null at the end.
 */
create function public.prune_entity_versions(p_retain interval, p_after uuid default null, p_keep integer default 50, p_batch integer default 1000)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  batch integer := least(greatest(coalesce(p_batch, 1000), 1), 10000);
  target uuid;
  place uuid := p_after;
  seen integer := 0;
  n integer;
  removed integer := 0;
begin
  perform internal.require_node_admin();
  if p_retain is null or p_retain < interval '7 days' or p_keep is null or p_keep < 1 then
    raise exception 'versions are kept for at least 7 days, and the newest always' using errcode = '22023';
  end if;
  for target in
    select e.id from public.entities e
     where e.version > p_keep and (p_after is null or e.id > p_after) order by e.id limit 500
  loop
    delete from public.entity_versions v
     where v.entity_id = target and v.version in (
       select o.version from public.entity_versions o
        where o.entity_id = target and not o.kept and o.changed_at < now() - p_retain
          and o.version < (select k.version from public.entity_versions k
                            where k.entity_id = target order by k.version desc offset p_keep - 1 limit 1)
        order by o.version limit batch - removed);
    get diagnostics n = row_count;
    removed := removed + n;
    -- Full: this entity may have more, so the next call begins with it again.
    if removed >= batch then return jsonb_build_object('removed', removed, 'after', place, 'done', false); end if;
    place := target;
    seen := seen + 1;
  end loop;
  return jsonb_build_object('removed', removed, 'after', place, 'done', seen < 500);
end
$$;
revoke all on function public.prune_entity_versions(interval, uuid, integer, integer) from public;
grant execute on function public.prune_entity_versions(interval, uuid, integer, integer) to tm8_app;

reset role;
