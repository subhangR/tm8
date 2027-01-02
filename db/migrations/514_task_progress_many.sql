-- =============================================================================
-- 514 — the progress of many tasks in one go (task 01a2d285-c038-7ab4).
--
-- A page of tasks called `internal.task_progress` (307, 495) once for each row.
-- Each call plans and runs its own statements, and that was most of what a list
-- of tasks took to read. `task_progress_many` is the same rule over a set: it
-- walks all the trees at once, weighs each task once however many of the asked
-- trees it stands in, and adds up by root.
--
-- `task_progress` stays as it is, for one task and for stories. The two must
-- agree, and `test/db/task-progress-many.pg.test.ts` holds them to it.
--
-- As there: read under the caller's own row rules, and a task without a row in
-- `tasks` is left out.
-- =============================================================================
set local lock_timeout = '5s';
set role tm8_graph_owner;

create function internal.task_progress_many(p_ids uuid[])
returns table (task_id uuid, progress jsonb)
language sql stable set search_path = public, internal, pg_temp as $$
  with recursive tree(root, id, depth, path) as (
    select want.id, want.id, 0, array[want.id]
      from (select distinct u.id from unnest(coalesce(p_ids, '{}'::uuid[])) as u(id) where u.id is not null) want
    union all
    select tr.root, ch.id, tr.depth + 1, tr.path || ch.id
      from tree tr
      -- By its parent, row by row (495): the planner does not know how short the list is.
      cross join lateral (
        select en.id from public.entities en
         where en.parent_id = tr.id
           and en.kind = 'task' and en.deleted_at is null and en.status_category <> 'cancelled'
        offset 0) ch
     where tr.depth < 32 and not ch.id = any(tr.path)
  ),
  -- What `internal.progress_tally` says of a task, word for word.
  facts as materialized (
    select e.id,
           e.status_category = 'done' as done,
           case when coalesce(t.points_estimate, 0) > 0 then t.points_estimate else 1 end::numeric as w,
           coalesce(t.points_estimate, 0) = 0 as tent,
           case
             when e.status_category = 'done' then 1::numeric
             when jsonb_array_length(coalesce(t.acceptance_criteria, '[]'::jsonb)) > 0 then
               (select count(*) filter (where coalesce((c ->> 'done')::boolean, false))::numeric / count(*)
                  from jsonb_array_elements(t.acceptance_criteria) c)
             else 0::numeric
           end as own
      from (select distinct tr.id from tree tr) want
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
    select tr.root,
           coalesce(sum(f.w * f.own), 0) as earned,
           coalesce(sum(f.w), 0) as total,
           count(f.id) as tasks,
           count(f.id) filter (where not f.done) as open,
           count(f.id) filter (where f.tent) as tents,
           count(f.id) filter (where not f.done and tr.id <> tr.root) as below
      from (select distinct one.root, one.id from tree one) tr
      left join facts f on f.id = tr.id
     group by tr.root
  )
  select s.root,
         jsonb_build_object(
           'percent', case when s.total > 0 then floor(round(100 * s.earned / s.total, 6))::int end,
           'earned', round(s.earned, 2),
           'total', s.total,
           'size', s.total,
           'tasks', s.tasks,
           'open', s.open,
           'tents', s.tents,
           'own', case when me.w > 0 then round(round(me.w * me.own, 2) / me.w, 4) end,
           'tent', coalesce(t.points_estimate, 0) = 0,
           'openSubtasks', s.below)
    from sums s
    cross join lateral (
      select ta.points_estimate from public.tasks ta where ta.entity_id = s.root offset 0) t
    left join facts me on me.id = s.root
$$;

revoke all on function internal.task_progress_many(uuid[]) from public;
grant execute on function internal.task_progress_many(uuid[]) to tm8_app;

reset role;
