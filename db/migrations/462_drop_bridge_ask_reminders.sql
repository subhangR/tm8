-- =============================================================================
-- 462 — Bridges: drop the ask ledger and its reminders (448, 452).
--
-- Task 01a28dd6-ae1a-7906-92c2-170d63604e5e. The owner removed the bridge ask
-- ledger: a reminder is a tm8 loop, an ask is a tm8 task, so the bridge keeps no
-- scheduling or ledger of its own. 448 and 452 stay as applied; this undoes them.
--
-- WHAT THIS FILE DOES
--   §1  Strips policy.askReminders from every stored bridge policy (ended ones
--       too: the row guard refuses any update of an ended bridge, so it is off
--       for this one statement).
--   §2  Restates 448's internal.validate_bridge_policy without askReminders, so
--       a policy naming it is refused as an unknown field again.
--   §3  Drops the ten functions 448/452 added (eight doors, two helpers) and
--       public.bridge_items with its rows. The owner chose to drop the rows
--       (124 in prod on 2026-12-19, all from 2026-12-06) without an export.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. No stored policy names askReminders.
-- -----------------------------------------------------------------------------
alter table public.bridges disable trigger bridges_guard;
update public.bridges set policy = policy - 'askReminders' where policy ? 'askReminders';
alter table public.bridges enable trigger bridges_guard;

-- -----------------------------------------------------------------------------
-- §2. 448's validator, restated without askReminders.
-- -----------------------------------------------------------------------------
create or replace function internal.validate_bridge_policy(p jsonb) returns void
language plpgsql immutable set search_path = public, internal, pg_temp as $$
declare k text;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or not (p ?& array['trigger', 'direction', 'outbound', 'whoMayTrigger', 'voice', 'style']) then
    raise exception 'incomplete bridge policy' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    -- 444: threadMode is optional. 447: so is resumeReport. 462: askReminders (448) is gone.
    if not k = any(array['trigger', 'direction', 'outbound', 'whoMayTrigger', 'voice', 'style', 'threadMode', 'resumeReport']) then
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
end
$$;
revoke all on function internal.validate_bridge_policy(jsonb) from public;

-- -----------------------------------------------------------------------------
-- §3. The ledger, its doors and helpers. Dropping a function drops its grants.
-- -----------------------------------------------------------------------------
drop function public.bridge_set_ask_reminders(uuid, jsonb);
drop function public.bridge_items_set_state(uuid, integer[], text, timestamptz, text, timestamptz);
drop function public.bridge_items_list(uuid);
drop function public.bridge_ask_reminders_settings(uuid);
drop function public.bridge_items_mark_reminded(uuid, uuid[], integer, timestamptz);
drop function internal.bridge_items_live_json(uuid);
drop function public.bridge_items_sync(uuid, jsonb, uuid[], integer, timestamptz);
drop function public.bridge_ask_reminders_due(timestamptz);
drop function internal.bridge_item_rank(text);
drop function internal.validate_ask_reminder_int(jsonb, text, int, int);
drop table public.bridge_items;

reset role;
