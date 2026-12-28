-- =============================================================================
-- 496 — one "Fixed" reply per task and group (task 01a2abf1-4a42-75d2).
--
-- A session that answers a group keeps every message it was ever sent (399,
-- D30), and a task it creates carries all of them as origins. 411 posted the
-- notice under EACH origin message, so closing one task sent 55 WhatsApp
-- replies at once (25 December). Nothing slowed them down: the notice is
-- `directed`, which the 6-in-10-minutes limit does not count.
--
--   §1  WHICH MESSAGE: one per group, the last one sent before the task was
--       made. In a chat turn that is the report itself; in a long session it
--       is the message that asked for the work. A group that only reported the
--       task after it existed (D71) gets the reply under its first report.
--   §2  ONCE: a group that has heard about a task does not hear about it
--       again, whichever message the first notice was posted under.
--   §3  PACE: a group hears at most 6 notices in 10 minutes. The rest wait in
--       bridge_fix_pending and the sweep posts them. Waiting is not failing: it
--       uses up no attempt and never gives up. A notice the outbox refuses as
--       `rate_limited` waits the same way; 411 had marked it as sent, so the
--       group never got it.
--
-- bridge_fix_post is 411's and bridge_fix_check is 412's, both verbatim but for
-- the lines marked 496. No data changes: provenance keeps every origin, and a
-- notice already sent stays sent. Amends D70-D72.
-- =============================================================================
set local lock_timeout = '5s';
set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. The one message in each group that a task's notice answers.
-- -----------------------------------------------------------------------------
create or replace function internal.bridge_task_report(p_task uuid)
returns table (bridge_id uuid, message_id uuid, provider_message_id text)
language sql stable set search_path = public, internal, pg_temp as $$
  select distinct on (o.bridge_id) o.bridge_id, o.message_id, o.provider_message_id
    from internal.bridge_task_origins(p_task) o
    join public.entities task on task.id = p_task
    left join public.entities asked on asked.id = o.message_id
   order by o.bridge_id,
            -- sent before the task was made, the last of those first …
            (asked.created_at <= task.created_at) desc nulls last,
            case when asked.created_at <= task.created_at then asked.created_at end desc,
            -- … else the first one after it.
            asked.created_at, o.provider_message_id
$$;
revoke all on function internal.bridge_task_report(uuid) from public;

-- -----------------------------------------------------------------------------
-- §3. The pace, and the wait.
-- -----------------------------------------------------------------------------
create or replace function internal.bridge_fix_pace_limit() returns integer
language sql immutable as $$ select 6 $$;
create or replace function internal.bridge_fix_pace_window() returns interval
language sql immutable as $$ select interval '10 minutes' $$;
revoke all on function internal.bridge_fix_pace_limit() from public;
revoke all on function internal.bridge_fix_pace_window() from public;

create index bridge_fix_notices_recent_idx on public.bridge_fix_notices(bridge_id, created_at desc);

-- A notice whose turn has not come. 412's bounds (5 attempts, 30 minutes) are
-- for a post that fails, so neither runs while it waits. `last_at` moves, so
-- the sweep takes the waits in turn and one busy group does not hold up another.
create or replace function internal.bridge_fix_wait(p_task uuid, p_bridge uuid, p_provider_message_id text)
returns void language sql security definer set search_path = public, internal, pg_temp as $$
  insert into public.bridge_fix_pending(task_id, bridge_id, provider_message_id, last_error)
  values (p_task, p_bridge, p_provider_message_id, 'rate_limited')
  on conflict (task_id, bridge_id, provider_message_id) do update
     set first_at = now(), last_at = now(), last_error = excluded.last_error
   where bridge_fix_pending.status = 'retrying'
$$;
revoke all on function internal.bridge_fix_wait(uuid, uuid, text) from public;

-- 411's post, with §3.
create or replace function internal.bridge_fix_post(
  p_task uuid, p_bridge uuid, p_message uuid, p_provider_message_id text, p_kind text, p_text text)
returns void language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  b public.bridges; o public.message_origins; anchor uuid; anchor_e public.entities; parent_row public.messages;
  author uuid; poster text; msg uuid; v_delivery jsonb; n integer;
begin
  -- 496 §3: this group has heard enough for now. The caller lets it wait.
  if (select count(*) from public.bridge_fix_notices
       where bridge_id = p_bridge and created_at > now() - internal.bridge_fix_pace_window()) >= internal.bridge_fix_pace_limit() then
    raise exception 'rate_limited' using errcode = '53400';
  end if;

  insert into public.bridge_fix_notices(task_id, bridge_id, provider_message_id, kind)
  values (p_task, p_bridge, p_provider_message_id, p_kind)
  on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return; end if;

  select * into b from public.bridges where entity_id = p_bridge;
  if b.entity_id is null or b.ended_at is not null then return; end if;
  anchor := internal.bridge_log_anchor(b);
  select * into anchor_e from public.entities where id = anchor;

  -- The report on the log: the origin's own row, else the inbound row by its
  -- provider id (the origin may name the routed copy).
  if p_message is not null then o := internal.bridge_origin_of(p_message); end if;
  if o.message_id is null or o.bridge_id <> p_bridge then
    select * into o from public.message_origins
     where bridge_id = p_bridge and external_message_id = p_provider_message_id and direction = 'in';
  end if;
  if o.message_id is not null then
    select * into parent_row from public.messages where entity_id = o.message_id and anchor_id = anchor;
  end if;

  -- Signed with the bridge's teammate (D24, D25); the bridge's own notice
  -- voice when it has none.
  if b.teammate_id is not null and exists (
       select 1 from public.entities where id = b.teammate_id and kind = 'team_member'
          and space_id = b.space_id and deleted_at is null) then
    author := b.teammate_id; poster := 'chat';
  else
    author := b.entity_id; poster := 'notice';
  end if;

  msg := internal.new_id();
  insert into public.entities(id, space_id, kind, parent_id, position, created_by, visibility)
  values (msg, b.space_id, 'message', parent_row.entity_id, null, author, anchor_e.visibility);
  insert into public.messages(entity_id, anchor_id, root_message_id, author_id, body, message_batch_id)
  values (msg, anchor,
          case when parent_row.entity_id is not null then coalesce(parent_row.root_message_id, parent_row.entity_id) end,
          author, p_text, 'bridge-fix:' || p_task || ':' || p_bridge || ':' || p_provider_message_id);
  v_delivery := internal.bridge_outbox_enqueue(b.entity_id, msg, 'send',
    jsonb_strip_nulls(jsonb_build_object('text', internal.bridge_signed(b, author, null, poster, p_text),
      'replyTo', case when parent_row.entity_id is not null then internal.bridge_quote_ref(parent_row.entity_id) end)),
    jsonb_strip_nulls(jsonb_build_object('poster', poster,
      'teammateId', case when poster = 'chat' then author end,
      -- An answer to the reporter: not an unprompted post (§2.7's 6/10 min).
      'directed', true,
      'replyToExternalId', case when parent_row.entity_id is not null then o.external_message_id end)));
  -- 496 §3: the group or its number is busy. Undone (the caller's savepoint
  -- takes back the marker and the message) and posted when there is room.
  if v_delivery ->> 'status' = 'refused' and v_delivery ->> 'reason' = 'rate_limited' then
    raise exception 'rate_limited' using errcode = '53400';
  end if;
  update public.bridge_fix_notices set message_id = msg, delivery = v_delivery
   where task_id = p_task and bridge_id = p_bridge and provider_message_id = p_provider_message_id;
end
$$;
revoke all on function internal.bridge_fix_post(uuid, uuid, uuid, text, text, text) from public;

-- 412's check, with §1-§3.
create or replace function internal.bridge_fix_check(p_task uuid)
returns integer language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  t public.tasks; e public.entities; v_kind text; body text; done_text text; prs text; posted integer := 0; r record;
  w public.bridge_fix_closeouts; p public.bridge_fix_pending;
begin
  select * into e from public.entities where id = p_task and kind = 'task' and deleted_at is null;
  -- 412 §1: a deleted or cancelled report is never announced, and nothing
  -- waits for it (a wait left behind would be swept forever).
  if e.id is null or e.status_category = 'cancelled' then
    delete from public.bridge_fix_closeouts where task_id = p_task;
    delete from public.bridge_fix_pending where task_id = p_task and status = 'retrying';
    return 0;
  end if;
  if not exists (select 1 from public.bridge_fix_reports where task_id = p_task) then
    if not internal.bridge_task_is_bug(p_task) then return 0; end if;
    if not exists (select 1 from internal.bridge_task_origins(p_task)) then return 0; end if;
    insert into public.bridge_fix_reports(task_id, via) values (p_task, 'label') on conflict do nothing;
  end if;
  select * into t from public.tasks where entity_id = p_task;

  if internal.bridge_fix_merged(p_task) then
    v_kind := 'merged';
    select string_agg(pr.url, ' ' order by pr.number) into prs
      from public.edges ed join public.pull_requests pr on pr.entity_id = ed.dst_id
     where ed.src_id = p_task and ed.type = 'tracks';
    body := format('Fixed: %s. Merged %s', t.title, prs);
    delete from public.bridge_fix_closeouts where task_id = p_task;
  elsif e.status_category = 'done' then
    v_kind := 'done_without_pr';
    -- 412 §3: the first close-out after the done move, or, once the window
    -- has passed, the newest message from before it.
    insert into public.bridge_fix_closeouts(task_id) values (p_task) on conflict do nothing;
    select * into w from public.bridge_fix_closeouts where task_id = p_task;
    done_text := internal.bridge_fix_closeout_text(p_task, w.done_at);
    if done_text is null then
      if w.done_at > now() - internal.bridge_fix_closeout_window() then return 0; end if;
      done_text := internal.bridge_fix_what_was_done(p_task);
    end if;
    body := case when done_text is not null then format('Done: %s. %s', t.title, done_text)
                 else format('Done: %s (closed without a pull request).', t.title) end;
  else
    -- Reopened before its close-out or its retry: both start again on the
    -- next done.
    delete from public.bridge_fix_closeouts where task_id = p_task;
    delete from public.bridge_fix_pending where task_id = p_task and status = 'retrying';
    return 0;
  end if;

  -- 496 §1: one message per group, not every origin message.
  for r in select * from internal.bridge_task_report(p_task) loop
    -- 496: a retry from before this migration can wait under another message
    -- of the group. This one stands for the group now.
    delete from public.bridge_fix_pending
     where task_id = p_task and bridge_id = r.bridge_id and status = 'retrying'
       and provider_message_id <> r.provider_message_id;
    -- 496 §2: the group has heard.
    if exists (select 1 from public.bridge_fix_notices where task_id = p_task and bridge_id = r.bridge_id) then
      delete from public.bridge_fix_pending where task_id = p_task and bridge_id = r.bridge_id and status = 'retrying';
      continue;
    end if;
    select * into p from public.bridge_fix_pending
     where task_id = p_task and bridge_id = r.bridge_id and provider_message_id = r.provider_message_id;
    -- 412 §2: a notice that gave up stays given up (its fyi is the record).
    if p.status = 'given_up' then continue; end if;
    begin
      perform internal.bridge_fix_post(p_task, r.bridge_id, r.message_id, r.provider_message_id, v_kind, body);
      posted := posted + 1;
      delete from public.bridge_fix_pending
       where task_id = p_task and bridge_id = r.bridge_id and provider_message_id = r.provider_message_id;
    exception
      -- 496 §3
      when sqlstate '53400' then
        perform internal.bridge_fix_wait(p_task, r.bridge_id, r.provider_message_id);
      when others then
        -- A refusal (another session's open answer on the report, a vanished
        -- bridge) must not fail the write that got us here. The marker rolled
        -- back with the savepoint; the pending row says to retry.
        raise warning 'bridge fix notice for task % on bridge %: %', p_task, r.bridge_id, sqlerrm;
        perform internal.bridge_fix_record_failure(p_task, r.bridge_id, r.provider_message_id, sqlerrm);
    end;
  end loop;
  if v_kind = 'done_without_pr' then
    delete from public.bridge_fix_closeouts where task_id = p_task;
  end if;
  return posted;
end
$$;
revoke all on function internal.bridge_fix_check(uuid) from public;

reset role;
