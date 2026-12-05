-- =============================================================================
-- 447 — Bridges: the resume report, per-bridge opt-in. (Provisional number:
-- main's top is 446 and 445 is reserved by #1520; the merger assigns the final one.)
--
-- Task 01a2447e-02ec-73fd-9053-5a03bcbf8c51; design doc
-- 01a24481-79fc-78df-92f7-88b4557223fc §2.3, owner decisions 2026-12-05.
-- Builds on 395 (bridges), 406 (internal.in_quiet_hours), 425 (the keeper's
-- doors) and 444 (the latest validate_bridge_policy).
--
-- When a group's session restarts (the keeper resumes or replaces it), and
-- once after every server start, a bridge that opted in posts ONE short notice
-- listing what was asked in the group and is still open. The server builds the
-- list from the log with no model call (packages/server/src/bridges/resume-report.ts).
--
-- WHAT THIS FILE DOES
--   §1  policy.resumeReport: absent or null = off (every existing bridge);
--       {"timezone": "Asia/Kolkata"} = on. The time zone is the clock the
--       bridge's quiet hours are read in, since a bridge has no time zone of
--       its own yet (D67 reads quiet hours in the loop's time zone). The
--       existing policy patch (update_bridge, a space admin) sets it.
--   §2  public.bridge_resume_report_due(): the bridges worker's list of live
--       bridges that opted in, each with whether it is in quiet hours now.
--       The boot sweep holds a quiet bridge's report until the hours end.
--
-- Nothing is stored for the report: the notice's idempotency key carries a
-- digest of the list (bridge_notices, 398), so a restart with the same open
-- items posts nothing again.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. policy.resumeReport. 444's validator, restated: one more optional field.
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
    -- 444: threadMode is optional. 447: so is resumeReport.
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
-- §2. The bridges that opted in, for the boot sweep.
-- -----------------------------------------------------------------------------
-- Live (not ended, not paused, not deleted), able to post (direction is not
-- 'in'), and a chat or session target: a channel bridge mirrors a tm8 channel
-- and has no session to restart.
create or replace function public.bridge_resume_report_due(p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'bridgeId', b.entity_id,
             'quiet', internal.in_quiet_hours(b.quiet_hours, b.policy #>> '{resumeReport,timezone}', p_now))
           order by b.entity_id)
      from public.bridges b
      join public.entities e on e.id = b.entity_id and e.deleted_at is null
     where b.ended_at is null and b.paused_at is null
       and b.target_kind in ('chat', 'work_session')
       and b.policy ->> 'direction' <> 'in'
       and jsonb_typeof(b.policy -> 'resumeReport') = 'object'), '[]'::jsonb);
end
$$;
revoke all on function public.bridge_resume_report_due(timestamptz) from public;
grant execute on function public.bridge_resume_report_due(timestamptz) to tm8_app;

reset role;
