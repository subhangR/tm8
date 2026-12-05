-- =============================================================================
-- 448 — Bridges: ask reminders. The group is reminded, without anyone asking,
-- of what was asked there (or promised by an agent) and is still not done.
-- (Provisional number: main's top is 447; the merger assigns the final one.)
--
-- Task 01a24537-8743-7784-a757-f1fe13e472e2; spec doc
-- 01a2453d-8cd1-7c75-8412-aedb78cd1011 (under design doc 01a24481 §2.4).
-- Builds on 395 (bridges), 398 (bridge_for_admin, require_bridges_worker),
-- 406 (internal.in_quiet_hours) and 447 (validate_bridge_policy).
--
-- WHAT THIS FILE DOES
--   §1  policy.askReminders: absent or null = off (every existing bridge); on is
--       {"timezone": "<IANA>", remindAfterMin?, remindEveryMin?,
--        commitmentsAfterMin?, maxReminders?, maxAgeDays?, digestMaxItems?}.
--   §2  public.bridge_items: the ledger. One row per ask, agent commitment or
--       group task. The server folds the log deterministically (no model call)
--       and syncs here; a state only moves forward (open -> acknowledged ->
--       done|dropped|expired), so a re-fold never reopens what a person closed.
--       No grant: only the definer doors below read or write it.
--   §3  Doors for the bridges worker: bridge_ask_reminders_due, bridge_items_sync,
--       bridge_items_mark_reminded, bridge_ask_reminders_settings, bridge_items_list, bridge_items_set_state.
--   §4  public.bridge_set_ask_reminders: a space admin turns it on/off from the
--       group (/reminders on|off|every 5m), like bridge_set_mute.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. policy.askReminders. 447's validator, restated: one more optional field.
-- -----------------------------------------------------------------------------
create or replace function internal.validate_ask_reminder_int(p jsonb, k text, lo int, hi int) returns void
language plpgsql immutable set search_path = public, internal, pg_temp as $$
begin
  if p ? k and (jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric <> trunc((p ->> k)::numeric)
                or (p ->> k)::numeric not between lo and hi) then
    raise exception 'policy.askReminders.% must be a whole number from % to %', k, lo, hi using errcode = '22023';
  end if;
end
$$;
revoke all on function internal.validate_ask_reminder_int(jsonb, text, int, int) from public;

create or replace function internal.validate_bridge_policy(p jsonb) returns void
language plpgsql immutable set search_path = public, internal, pg_temp as $$
declare k text;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or not (p ?& array['trigger', 'direction', 'outbound', 'whoMayTrigger', 'voice', 'style']) then
    raise exception 'incomplete bridge policy' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    -- 444: threadMode is optional. 447: so is resumeReport. 448: and askReminders.
    if not k = any(array['trigger', 'direction', 'outbound', 'whoMayTrigger', 'voice', 'style', 'threadMode', 'resumeReport', 'askReminders']) then
      raise exception 'unknown bridge policy field %', k using errcode = '22023';
    end if;
  end loop;
  if jsonb_typeof(p -> 'trigger') <> 'string' or p ->> 'trigger' not in ('mention', 'every', 'none') then
    raise exception 'policy.trigger must be mention, every or none' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'direction') <> 'string' or p ->> 'direction' not in ('both', 'in', 'out') then
    raise exception 'policy.direction must be both, in or out' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'outbound') <> 'string' or p ->> 'outbound' not in ('replies', 'all') then
    raise exception 'policy.outbound must be replies or all' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'whoMayTrigger') <> 'string' or p ->> 'whoMayTrigger' not in ('linked', 'anyone') then
    raise exception 'policy.whoMayTrigger must be linked or anyone' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'voice') <> 'string' or p ->> 'voice' not in ('named', 'plain') then
    raise exception 'policy.voice must be named or plain' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'style') not in ('null', 'string')
     or (jsonb_typeof(p -> 'style') = 'string'
         and (char_length(p ->> 'style') not between 1 and 300 or p ->> 'style' ~ '[\r\n]')) then
    raise exception 'policy.style must be null or one line of at most 300 characters' using errcode = '22023';
  end if;
  -- 444
  if p ? 'threadMode' and (jsonb_typeof(p -> 'threadMode') <> 'string' or p ->> 'threadMode' not in ('off', 'mention', 'every')) then
    raise exception 'policy.threadMode must be off, mention or every' using errcode = '22023';
  end if;
  -- 447: off is absent or null; on is {"timezone": "<IANA name>"}, the clock
  -- the bridge's quiet hours are read in for this report.
  if p ? 'resumeReport' and jsonb_typeof(p -> 'resumeReport') <> 'null' then
    if jsonb_typeof(p -> 'resumeReport') <> 'object'
       or exists (select 1 from jsonb_object_keys(p -> 'resumeReport') rk where rk <> 'timezone')
       or jsonb_typeof(p #> '{resumeReport,timezone}') is distinct from 'string'
       or char_length(p #>> '{resumeReport,timezone}') not between 1 and 64 then
      raise exception 'policy.resumeReport must be null or {"timezone": "<IANA time zone>"}' using errcode = '22023';
    end if;
    begin
      perform timestamptz '2000-01-01 00:00:00+00' at time zone (p #>> '{resumeReport,timezone}');
    exception when others then
      raise exception 'policy.resumeReport.timezone "%" is not a time zone', p #>> '{resumeReport,timezone}' using errcode = '22023';
    end;
  end if;
  -- 448: off is absent or null; on is an object with a time zone and optional
  -- minute/limit settings (defaults in packages/server/src/bridges/ask-reminders.ts).
  if p ? 'askReminders' and jsonb_typeof(p -> 'askReminders') <> 'null' then
    if jsonb_typeof(p -> 'askReminders') <> 'object'
       or exists (select 1 from jsonb_object_keys(p -> 'askReminders') ak
                   where ak not in ('timezone', 'remindAfterMin', 'remindEveryMin', 'commitmentsAfterMin',
                                    'maxReminders', 'maxAgeDays', 'digestMaxItems'))
       or jsonb_typeof(p #> '{askReminders,timezone}') is distinct from 'string'
       or char_length(p #>> '{askReminders,timezone}') not between 1 and 64 then
      raise exception 'policy.askReminders must be null or {"timezone": "<IANA>", ...settings}' using errcode = '22023';
    end if;
    begin
      perform timestamptz '2000-01-01 00:00:00+00' at time zone (p #>> '{askReminders,timezone}');
    exception when others then
      raise exception 'policy.askReminders.timezone "%" is not a time zone', p #>> '{askReminders,timezone}' using errcode = '22023';
    end;
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'remindAfterMin', 5, 10080);
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'remindEveryMin', 5, 10080);
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'commitmentsAfterMin', 5, 10080);
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'maxReminders', 1, 20);
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'maxAgeDays', 1, 60);
    perform internal.validate_ask_reminder_int(p -> 'askReminders', 'digestMaxItems', 1, 20);
  end if;
end
$$;
revoke all on function internal.validate_bridge_policy(jsonb) from public;

-- -----------------------------------------------------------------------------
-- §2. The ledger.
-- -----------------------------------------------------------------------------
create table public.bridge_items (
  id               uuid primary key default gen_random_uuid(),
  bridge_id        uuid not null references public.bridges(entity_id) on delete cascade,
  -- 'msg:<message id>' for an ask or commitment, 'task:<task id>' for a group task.
  source_key       text not null check (char_length(source_key) between 1 and 100),
  kind             text not null check (kind in ('ask', 'commitment', 'task')),
  message_id       uuid,
  task_id          uuid,
  author_name      text not null default '' check (char_length(author_name) <= 120),
  -- Untrusted group text, cut short; quoted back into the same group only.
  excerpt          text not null check (char_length(excerpt) between 1 and 300),
  state            text not null check (state in ('open', 'acknowledged', 'done', 'dropped', 'expired')),
  -- The number /asks, /done n, /drop n and /later n use; stable per bridge.
  short_no         integer not null check (short_no > 0),
  asked_at         timestamptz not null,
  created_at       timestamptz not null default now(),
  reminded_at      timestamptz,
  remind_count     integer not null default 0 check (remind_count >= 0),
  silenced         boolean not null default false,
  snoozed_until    timestamptz,
  closed_at        timestamptz,
  closed_by        text check (closed_by is null or char_length(closed_by) <= 120),
  unique (bridge_id, source_key),
  unique (bridge_id, short_no)
);
create index bridge_items_live on public.bridge_items (bridge_id) where state in ('open', 'acknowledged');
alter table public.bridge_items enable row level security;
-- No policy and no grant: read and written only through the definer doors.
-- Planner stats from the start (test/db/never-analyzed-tables.pg.test.ts).
analyze public.bridge_items;

create or replace function internal.bridge_item_rank(s text) returns integer
language sql immutable as $$
  select case s when 'open' then 0 when 'acknowledged' then 1 else 2 end
$$;
revoke all on function internal.bridge_item_rank(text) from public;

-- -----------------------------------------------------------------------------
-- §3. Doors for the bridges worker.
-- -----------------------------------------------------------------------------
-- The opted-in bridges, live and able to post, with their settings, whether
-- they are in quiet hours now, and when the group last spoke.
create or replace function public.bridge_ask_reminders_due(p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'bridgeId', b.entity_id,
             'settings', b.policy -> 'askReminders',
             'quiet', internal.in_quiet_hours(b.quiet_hours, b.policy #>> '{askReminders,timezone}', p_now),
             'lastActivityAt', (select max(m.created_at) from public.messages m
                                 where m.anchor_id = internal.bridge_log_anchor(b.entity_id)
                                   -- the bridge's own notices (digests, command answers) are not the group speaking
                                   and m.message_batch_id not like 'bridge-notice:%'))
           order by b.entity_id)
      from public.bridges b
      join public.entities e on e.id = b.entity_id and e.deleted_at is null
     where b.ended_at is null and b.paused_at is null
       and (b.muted_until is null or b.muted_until <= p_now)
       and b.target_kind in ('chat', 'work_session')
       and b.policy ->> 'direction' <> 'in'
       and jsonb_typeof(b.policy -> 'askReminders') = 'object'), '[]'::jsonb);
end
$$;
revoke all on function public.bridge_ask_reminders_due(timestamptz) from public;
grant execute on function public.bridge_ask_reminders_due(timestamptz) to tm8_app;

-- Sync the server's fold into the ledger and answer every live item.
--   p_items: [{sourceKey, kind, messageId?, taskId?, authorName, excerpt, state, askedAt}]
--   p_open_tasks: the task ids still open for this group; a task row whose task
--   is no longer in the list is closed as done.
-- A row's state only moves forward; a closed row is never reopened by a fold.
-- Live items older than p_max_age_days expire.
create or replace function public.bridge_items_sync(p_bridge uuid, p_items jsonb, p_open_tasks uuid[],
                                                    p_max_age_days integer, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare it jsonb; next_no integer; st text;
begin
  perform internal.require_bridges_worker();
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'items must be an array of at most 500' using errcode = '22023';
  end if;
  perform 1 from public.bridges where entity_id = p_bridge for update;
  if not found then raise exception 'bridge not found' using errcode = 'P0002'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    st := it ->> 'state';
    if st not in ('open', 'acknowledged', 'done', 'dropped') or it ->> 'kind' not in ('ask', 'commitment', 'task') then
      raise exception 'bad item' using errcode = '22023';
    end if;
    update public.bridge_items bi
       set state = case when internal.bridge_item_rank(bi.state) >= internal.bridge_item_rank(st) then bi.state else st end,
           closed_at = case when internal.bridge_item_rank(bi.state) < 2 and internal.bridge_item_rank(st) = 2 then p_now else bi.closed_at end,
           closed_by = case when internal.bridge_item_rank(bi.state) < 2 and internal.bridge_item_rank(st) = 2 then 'conversation' else bi.closed_by end,
           excerpt = left(it ->> 'excerpt', 300)
     where bi.bridge_id = p_bridge and bi.source_key = it ->> 'sourceKey';
    -- Something already closed when first seen (a question answered at once) gets no row and no number.
    if not found and internal.bridge_item_rank(st) < 2 then
      select coalesce(max(short_no), 0) + 1 into next_no from public.bridge_items where bridge_id = p_bridge;
      insert into public.bridge_items (bridge_id, source_key, kind, message_id, task_id, author_name, excerpt, state,
                                       short_no, asked_at, closed_at, closed_by)
      values (p_bridge, left(it ->> 'sourceKey', 100), it ->> 'kind', (it ->> 'messageId')::uuid, (it ->> 'taskId')::uuid,
              left(coalesce(it ->> 'authorName', ''), 120), left(it ->> 'excerpt', 300), st, next_no,
              coalesce((it ->> 'askedAt')::timestamptz, p_now),
              case when internal.bridge_item_rank(st) = 2 then p_now end,
              case when internal.bridge_item_rank(st) = 2 then 'conversation' end);
    end if;
  end loop;
  update public.bridge_items set state = 'done', closed_at = p_now, closed_by = 'task closed'
   where bridge_id = p_bridge and kind = 'task' and state in ('open', 'acknowledged')
     and not (task_id = any(coalesce(p_open_tasks, '{}'::uuid[])));
  update public.bridge_items set state = 'expired', closed_at = p_now, closed_by = 'expired'
   where bridge_id = p_bridge and state in ('open', 'acknowledged') and kind <> 'task'
     and asked_at < p_now - make_interval(days => greatest(p_max_age_days, 1));
  return internal.bridge_items_live_json(p_bridge);
end
$$;
revoke all on function public.bridge_items_sync(uuid, jsonb, uuid[], integer, timestamptz) from public;
grant execute on function public.bridge_items_sync(uuid, jsonb, uuid[], integer, timestamptz) to tm8_app;

create or replace function internal.bridge_items_live_json(p_bridge uuid) returns jsonb
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', bi.id, 'no', bi.short_no, 'kind', bi.kind, 'messageId', bi.message_id, 'taskId', bi.task_id,
           'authorName', bi.author_name, 'excerpt', bi.excerpt, 'state', bi.state, 'askedAt', bi.asked_at,
           'remindedAt', bi.reminded_at, 'remindCount', bi.remind_count, 'silenced', bi.silenced,
           'snoozedUntil', bi.snoozed_until) order by bi.asked_at, bi.short_no), '[]'::jsonb)
    from public.bridge_items bi
   where bi.bridge_id = p_bridge and bi.state in ('open', 'acknowledged')
$$;
revoke all on function internal.bridge_items_live_json(uuid) from public;

-- After a digest went out: stamp what it named; silence those that reached the limit.
create or replace function public.bridge_items_mark_reminded(p_bridge uuid, p_ids uuid[], p_max integer,
                                                             p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare n integer;
begin
  perform internal.require_bridges_worker();
  update public.bridge_items
     set reminded_at = p_now, remind_count = remind_count + 1, silenced = (remind_count + 1 >= greatest(p_max, 1))
   where bridge_id = p_bridge and id = any(p_ids) and state in ('open', 'acknowledged');
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.bridge_items_mark_reminded(uuid, uuid[], integer, timestamptz) from public;
grant execute on function public.bridge_items_mark_reminded(uuid, uuid[], integer, timestamptz) to tm8_app;

-- /asks and /reminders: this bridge's settings (null = off), and the resume
-- report's time zone as the default for turning it on.
create or replace function public.bridge_ask_reminders_settings(p_bridge uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  return (select jsonb_build_object('askReminders', b.policy -> 'askReminders',
                                    'resumeTimezone', b.policy #>> '{resumeReport,timezone}')
            from public.bridges b where b.entity_id = p_bridge);
end
$$;
revoke all on function public.bridge_ask_reminders_settings(uuid) from public;
grant execute on function public.bridge_ask_reminders_settings(uuid) to tm8_app;

-- /asks: the live items.
create or replace function public.bridge_items_list(p_bridge uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  return internal.bridge_items_live_json(p_bridge);
end
$$;
revoke all on function public.bridge_items_list(uuid) from public;
grant execute on function public.bridge_items_list(uuid) to tm8_app;

-- /done n, /drop n, /later n <duration>: by short number. The executor checks
-- the sender's tier first; this door only touches the named bridge's rows.
-- Answers the numbers changed. A /later or touching an item un-silences it.
create or replace function public.bridge_items_set_state(p_bridge uuid, p_nos integer[], p_action text,
                                                         p_snooze_until timestamptz, p_by text,
                                                         p_now timestamptz default now())
returns integer[] language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare changed integer[];
begin
  perform internal.require_bridges_worker();
  if p_action not in ('done', 'dropped', 'later') then raise exception 'bad action' using errcode = '22023'; end if;
  if p_action = 'later' and (p_snooze_until is null or p_snooze_until <= p_now or p_snooze_until > p_now + interval '30 days') then
    raise exception 'snooze for up to 30 days' using errcode = '22023';
  end if;
  with u as (
    update public.bridge_items
       set state = case when p_action = 'later' then state else p_action end,
           closed_at = case when p_action = 'later' then closed_at else p_now end,
           closed_by = case when p_action = 'later' then closed_by else left(coalesce(p_by, 'group'), 120) end,
           snoozed_until = case when p_action = 'later' then p_snooze_until else snoozed_until end,
           silenced = case when p_action = 'later' then false else silenced end
     where bridge_id = p_bridge and short_no = any(p_nos) and state in ('open', 'acknowledged')
     returning short_no)
  select coalesce(array_agg(short_no order by short_no), '{}') into changed from u;
  return changed;
end
$$;
revoke all on function public.bridge_items_set_state(uuid, integer[], text, timestamptz, text, timestamptz) from public;
grant execute on function public.bridge_items_set_state(uuid, integer[], text, timestamptz, text, timestamptz) to tm8_app;

-- -----------------------------------------------------------------------------
-- §4. A space admin switches it from the group (/reminders on|off|every 5m).
-- -----------------------------------------------------------------------------
create or replace function public.bridge_set_ask_reminders(p_bridge uuid, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare b public.bridges;
begin
  b := internal.bridge_for_admin(p_bridge);
  -- The policy trigger (395) validates the result.
  update public.bridges set policy = policy || jsonb_build_object('askReminders', coalesce(p_value, 'null'::jsonb))
   where entity_id = b.entity_id;
  return jsonb_build_object('bridgeId', b.entity_id, 'askReminders', coalesce(p_value, 'null'::jsonb));
end
$$;
revoke all on function public.bridge_set_ask_reminders(uuid, jsonb) from public;
grant execute on function public.bridge_set_ask_reminders(uuid, jsonb) to tm8_app;

reset role;
