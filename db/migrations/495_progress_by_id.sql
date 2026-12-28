-- =============================================================================
-- 495 — a task's progress looks its tasks up by id (task 01a2af34-8cbc-7151).
--
-- 307's `progress_tally` asked for `e.id = any(p_ids)`. Read as tm8_app, the
-- row rule on `entities` adds `space_id = any(…)`, and inside a function the
-- planner does not know how short `p_ids` is. It took the (space_id, kind)
-- index, read EVERY task of the Space and threw away all but the one it was
-- asked for. `task_progress` did that twice per task, so a list of 50 tasks
-- read the whole Space 100 times and got slower with every task in it.
--
-- Same figures, same shape, same grants. Two changes:
--   1. `progress_tally` starts from the ids and fetches each row by its key.
--      `offset 0` keeps the planner from turning that back into a scan.
--      `distinct`, because `= any()` never counted an id twice.
--   2. `task_progress` weighs a task without subtasks once, not twice.
-- =============================================================================
set local lock_timeout = '5s';
set role tm8_graph_owner;

create or replace function internal.progress_tally(p_ids uuid[])
returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  with facts as (
    select e.id,
           e.status_category = 'done' as done,
           case when coalesce(t.points_estimate, 0) > 0 then t.points_estimate else 1 end::numeric as w,
           coalesce(t.points_estimate, 0) = 0 as tent,
           case
             when e.status_category = 'done' then 1::numeric
             when jsonb_array_length(coalesce(t.acceptance_criteria, '[]'::jsonb)) > 0 then
               (select count(*) filter (where coalesce((c ->> 'done')::boolean, false))::numeric / count(*)
                  from jsonb_array_elements(t.acceptance_criteria) c)
             -- No criteria: counted, with no progress until done. A container
             -- too (owner, form 01a111fd), replacing §9's weight-0 exclusion.
             else 0::numeric
           end as own
      from (select distinct id from unnest(coalesce(p_ids, '{}'::uuid[])) as u(id)) want
      cross join lateral (
        select en.id, en.status_category from public.entities en
         where en.id = want.id
           and en.kind = 'task' and en.deleted_at is null and en.status_category <> 'cancelled'
        offset 0) e
      cross join lateral (
        select ta.points_estimate, ta.acceptance_criteria from public.tasks ta
         where ta.entity_id = e.id
        offset 0) t
  ),
  sums as (
    select coalesce(sum(w * own), 0) as earned,
           coalesce(sum(w), 0) as total,
           coalesce(sum(w), 0) as size,
           count(*) as tasks,
           count(*) filter (where not done) as open,
           count(*) filter (where tent) as tents
      from facts
  )
  select jsonb_build_object(
    -- Rounded to 6 places before the floor, so 1/3 + 2/3 is 100%, not 99%.
    'percent', case when total > 0 then floor(round(100 * earned / total, 6))::int end,
    'earned', round(earned, 2),
    'total', total,
    'size', size,
    'tasks', tasks,
    'open', open,
    'tents', tents)
  from sums
$$;

create or replace function internal.task_progress(p_task_id uuid)
returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  with recursive tree(id, depth, path) as (
    select p_task_id, 0, array[p_task_id]
    union all
    select ch.id, tr.depth + 1, tr.path || ch.id
      from tree tr
      join public.entities ch on ch.parent_id = tr.id
     where ch.kind = 'task' and ch.deleted_at is null and ch.status_category <> 'cancelled'
       and tr.depth < 32 and not ch.id = any(tr.path)
  ),
  ids as materialized (select array_agg(distinct id) as ids from tree),
  whole as materialized (select internal.progress_tally(ids.ids) as tally, cardinality(ids.ids) as n from ids),
  me as (
    select coalesce(t.points_estimate, 0) = 0 as tent,
           -- 495: a task without subtasks IS its whole tree.
           case when whole.n = 1 then whole.tally else internal.progress_tally(array[p_task_id]) end as tally
      from public.tasks t cross join whole
     where t.entity_id = p_task_id
  )
  -- own: the task alone, as the tally weighs it.
  select whole.tally || jsonb_build_object(
    'own', case when (me.tally ->> 'total')::numeric > 0
                then round((me.tally ->> 'earned')::numeric / (me.tally ->> 'total')::numeric, 4) end,
    'tent', me.tent,
    'openSubtasks', (select count(*) from tree tr join public.entities e on e.id = tr.id
                      where tr.depth > 0 and e.status_category <> 'done'))
  from whole cross join me
$$;

reset role;
