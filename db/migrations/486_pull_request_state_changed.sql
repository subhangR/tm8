-- =============================================================================
-- 486  A PULL REQUEST KNOWS SINCE WHEN IT HAS ITS STATE, so nobody looks for it in
--      the event log any more.
--
-- When one was merged or closed stood in the log alone (082), and the log has no
-- index for that question. So Observe's delivery (469) and the list of pull requests
-- (478) read every event of every Space in their period, to find a few dozen. On a
-- log of a million that was 132,000 and 250,000 rows, and an open page asks again
-- every 15 to 60 seconds.
--
-- `state_changed_at` is written with every change of the state, whoever makes it, in
-- the transaction that writes 082's event: the same now(), and so the same answers.
-- With one exception: one that was called merged by hand, was open again, and then
-- really was merged counts where that happened last, and not in both periods. GitHub
-- never opens a merged one again.
--
-- Null is not known: tm8 has not seen it change. One that was merged already when it
-- was linked has no event either, and stays out of both reads as before.
--
-- WHEN IT IS APPLIED the rows there are get their time from the log, once and in one
-- go, by its index on subjects (205): it reads the events about pull requests and no
-- others. That took 0.06 seconds on the log of a million, and takes one pass over the
-- log at worst. The table of pull requests is locked until the end, the log is only
-- read. tm8 is stopped at that moment.
--
-- AND ONE MORE READ of the log by its time, in 480: section 3.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. The column, its rows, and who keeps it.
-- -----------------------------------------------------------------------------
alter table public.pull_requests add column state_changed_at timestamptz;
comment on column public.pull_requests.state_changed_at is
  '486: when `state` became what it is, as its last git.pr_state_changed event says (082). Null: tm8 has not seen it change.';

update public.pull_requests pr set state_changed_at = l.at
  from (select s.id, v.payload->>'state' as state, max(v.occurred_at) as at
          from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
         where v.subject_ids && array(select q.entity_id from public.pull_requests q) and v.event_type = 'git.pr_state_changed'
         group by 1, 2) l
 where l.id = pr.entity_id and l.state = pr.state;

create function internal.pull_request_state_changed() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  new.state_changed_at := now();
  return new;
end
$$;
revoke all on function internal.pull_request_state_changed() from public;

create trigger pull_requests_state_changed before update on public.pull_requests
for each row when (new.state is distinct from old.state)
execute function internal.pull_request_state_changed();

-- -----------------------------------------------------------------------------
-- 2 and 3. The functions that asked the log, each in the lines that did. create or replace keeps owner and grants.
-- -----------------------------------------------------------------------------
do $patch$
declare
  p record;
  src text;
begin
  for p in select * from (values
    -- 2. The reads of 469 and 478.
    ('public.read_telemetry_delivery(uuid,timestamptz,timestamptz)'::regprocedure,
     $old$      with merged as (
        -- The events of the period, once, by their time. Looked up for each pull request, the log would be read once for each.
        select s.id, max(v.occurred_at) as at
          from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
         where v.occurred_at >= p_from and v.occurred_at < p_to and (p_space_id is null or v.space_id = p_space_id)
           and v.event_type = 'git.pr_state_changed' and v.payload->>'state' = 'merged'
         group by s.id
      )
$old$, ''),
    ('public.read_telemetry_delivery(uuid,timestamptz,timestamptz)'::regprocedure,
     $old$x.at as merged_at$old$, $new$pr.state_changed_at as merged_at$new$),
    ('public.read_telemetry_delivery(uuid,timestamptz,timestamptz)'::regprocedure,
     $old$from merged x join public.pull_requests pr on pr.entity_id = x.id join public.entities e on e.id = pr.entity_id
               where pr.state = 'merged' and$old$,
     $new$from public.pull_requests pr join public.entities e on e.id = pr.entity_id
               where pr.state = 'merged' and pr.state_changed_at >= p_from and pr.state_changed_at < p_to and$new$),
    ('public.read_pull_requests(uuid,timestamptz,integer,integer,integer)'::regprocedure,
     $old$      -- When each was merged or closed the event log has (082). The row itself does not say: every look at GitHub moves its
      -- `updated_at`. As in 469, the events of the period are read once, by their time.
      select pr.entity_id as id, max(v.occurred_at) as at
        from public.workspace_events v cross join lateral unnest(v.subject_ids) s(id)
        join public.pull_requests pr on pr.entity_id = s.id and pr.space_id = p_space_id and pr.state = v.payload->>'state'
       where v.occurred_at >= p_since and v.space_id = p_space_id and v.event_type = 'git.pr_state_changed' and pr.state in ('merged', 'closed')
       group by pr.entity_id
$old$,
     $new$      -- Not by `updated_at`: every look at GitHub moves that.
      select pr.entity_id as id, pr.state_changed_at as at
        from public.pull_requests pr where pr.space_id = p_space_id and pr.state in ('merged', 'closed') and pr.state_changed_at >= p_since
$new$),
    ('public.read_pull_request(uuid)'::regprocedure,
     $old$            -- The log is asked by its subject alone. With the Space beside it the planner would read the Space's whole log instead.
            'settledAt', case when pr.state in ('merged', 'closed') then (
              select max(v.occurred_at) from public.workspace_events v
               where v.subject_ids @> array[pr.entity_id] and v.event_type = 'git.pr_state_changed' and v.payload->>'state' = pr.state) end))
$old$,
     $new$            'settledAt', case when pr.state in ('merged', 'closed') then pr.state_changed_at end))
$new$),
    -- 3. At each start of tm8, 480 asks for every session the start found dead whether it was at work: its last change
    -- before the end. The newest first is an order the log has an index for, so Postgres went back through the log until
    -- it met one, and for a session that had waited for weeks that was weeks of everybody's events: all of the log for one
    -- without any. `offset 0` keeps the order out of it. What is left is the subject.
    ('internal.list_session_comebacks()'::regprocedure,
     $old$           select ev.payload->>'to' = 'running' from public.workspace_events ev
            where ev.subject_ids && array[ws.entity_id] and ev.event_type = 'session.process_changed'
              and ev.payload->>'to' in ('spawning', 'running', 'idle') and ev.occurred_at < v_until
            order by$old$,
     $new$           select ev.at_work from (
             select v.payload->>'to' = 'running' as at_work, v.occurred_at, v.seq from public.workspace_events v
              where v.subject_ids && array[ws.entity_id] and v.event_type = 'session.process_changed'
                and v.payload->>'to' in ('spawning', 'running', 'idle') and v.occurred_at < v_until offset 0) ev
            order by$new$)
  ) v(fn, old_text, new_text) loop
    src := pg_get_functiondef(p.fn);
    if position(p.old_text in src) = 0 then
      raise exception '486: % no longer has the lines this migration changes', p.fn;
    end if;
    execute replace(src, p.old_text, p.new_text);
  end loop;
end
$patch$;

reset role;
