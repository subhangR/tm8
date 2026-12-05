-- =============================================================================
-- 448 — Bridges: asks. An agent asks one person in a bridged conversation to
-- choose, to approve one exact action, or to give a one-time value.
-- (Provisional number: main's top is 447; the merger assigns the final one.)
--
-- Task 01a2451f-387e (lane L4 of programme 01a2451e). Contract:
-- packages/contract/src/bridge-asks.ts. Service:
-- packages/server/src/bridges/asks/. Off by default (TM8_BRIDGE_ASKS).
--
-- WHAT THIS FILE DOES
--   §1  public.bridge_asks: one row per ask. It never holds a one-time value
--       (the value goes to the OneTimeValueSink and only its handle is kept)
--       and never holds an approval token (only its sha256).
--   §2  The doors. All are SECURITY DEFINER and admit only the in-process
--       bridges worker, except the two the inbound transaction needs
--       (candidates, settle), which also admit the bridge runtime, as 401's
--       confirm lookup does. The app role reads nothing directly.
--         bridge_ask_open        insert an open ask
--         bridge_ask_set_notice  the notice it was posted as
--         bridge_ask_candidates  which ask (if any) an inbound reply answers
--         bridge_ask_settle      open -> answered | declined, mints the token hash
--         bridge_ask_get         the ask, without its token hash
--         bridge_ask_cancel      the asker withdraws it
--         bridge_ask_consume     L3's single-use, action-bound, expiring check
--         bridge_asks_expire     open past expires_at -> expired
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- §1. The table.
-- -----------------------------------------------------------------------------
create table public.bridge_asks (
  id                        uuid primary key,
  space_id                  uuid not null references public.spaces(id) on delete cascade,
  bridge_id                 uuid not null references public.bridges(entity_id) on delete cascade,
  task_id                   uuid references public.entities(id) on delete set null,
  requested_by_identity_id  text not null check (char_length(requested_by_identity_id) between 1 and 200),
  approver_member_id        uuid not null references public.entities(id) on delete cascade,
  kind                      text not null check (kind in ('choice', 'approval', 'one_time_input')),
  prompt                    text not null check (char_length(prompt) between 1 and 2000),
  -- choice: [{id, label, detail?}], 2..9 of them.
  options                   jsonb,
  input_format              text check (input_format in ('otp', 'cvv', 'passport_number', 'id_number', 'date', 'text')),
  -- approval: the GatedActionFields the person saw, and their digest.
  action                    jsonb,
  action_digest             text check (action_digest ~ '^[0-9a-f]{64}$'),
  notice_message_id         uuid references public.messages(entity_id) on delete set null,
  status                    text not null default 'open'
                              check (status in ('open', 'answered', 'declined', 'expired', 'cancelled')),
  -- choice: {"optionId": …}; one_time_input: {"handle": …}. Never a value.
  answer                    jsonb,
  answered_at               timestamptz,
  expires_at                timestamptz not null,
  token_hash                text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_expires_at          timestamptz,
  token_spent_at            timestamptz,
  created_at                timestamptz not null default now(),
  check (kind <> 'choice' or (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 9)),
  check (kind <> 'one_time_input' or input_format is not null),
  check (kind <> 'approval' or (action is not null and action_digest is not null and task_id is not null)),
  check (token_hash is null or (kind = 'approval' and status = 'answered' and token_expires_at is not null))
);
create index bridge_asks_open_idx on public.bridge_asks(bridge_id, approver_member_id) where status = 'open';
create index bridge_asks_notice_idx on public.bridge_asks(notice_message_id) where notice_message_id is not null;
alter table public.bridge_asks enable row level security;
revoke all on public.bridge_asks from public;

comment on table public.bridge_asks is
  '448 (L4): an agent''s question to one linked member over a bridge: choose, approve one '
  'exact action (single-use, action-bound, expiring token, stored as sha256 only), or give a '
  'one-time value (handed to the OneTimeValueSink; only its handle is kept here).';

create or replace function internal.bridge_ask_json(a public.bridge_asks) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', a.id, 'spaceId', a.space_id, 'bridgeId', a.bridge_id, 'taskId', a.task_id,
    'requestedByIdentityId', a.requested_by_identity_id, 'approverMemberId', a.approver_member_id,
    'kind', a.kind, 'prompt', a.prompt, 'options', a.options, 'inputFormat', a.input_format,
    'action', a.action, 'actionDigest', a.action_digest, 'noticeMessageId', a.notice_message_id,
    'status', case when a.status = 'open' and a.expires_at <= now() then 'expired' else a.status end,
    'answer', a.answer, 'answeredAt', a.answered_at, 'expiresAt', a.expires_at,
    'tokenExpiresAt', a.token_expires_at, 'tokenSpent', a.token_spent_at is not null,
    'createdAt', a.created_at));
$$;
revoke all on function internal.bridge_ask_json(public.bridge_asks) from public;

create or replace function internal.require_bridges_worker_or_runtime() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if not (coalesce(internal.is_bridges_worker(), false) or coalesce(internal.is_bridge_runtime(), false)) then
    raise exception 'only the bridges worker or the bridge runtime may call this door' using errcode = '42501',
      detail = jsonb_build_object('reason', 'bridges_worker_only')::text;
  end if;
end
$$;
revoke all on function internal.require_bridges_worker_or_runtime() from public;

-- -----------------------------------------------------------------------------
-- §2. The doors.
-- -----------------------------------------------------------------------------

-- p: {id, bridgeId, taskId?, requestedByIdentityId, approverMemberId, kind,
--     prompt, options?, inputFormat?, action?, actionDigest?, ttlSeconds}
-- The service validated the shape and recomputed the digest; this door holds
-- the facts only the database knows: the bridge is live, the approver is an
-- active member of its space, the task is in that space.
create or replace function public.bridge_ask_open(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  b public.bridges;
  a public.bridge_asks;
  ttl integer := coalesce((p ->> 'ttlSeconds')::integer, 900);
begin
  perform internal.require_bridges_worker();
  select br.* into b from public.bridges br join public.entities e on e.id = br.entity_id and e.deleted_at is null
   where br.entity_id = (p ->> 'bridgeId')::uuid and br.ended_at is null;
  if b.entity_id is null then
    raise exception 'bridge not found or ended' using errcode = 'P0002';
  end if;
  if b.paused_at is not null or b.policy ->> 'direction' = 'in' then
    raise exception 'this bridge cannot post' using errcode = '22023',
      detail = jsonb_build_object('reason', 'bridge_cannot_post')::text;
  end if;
  if not exists (select 1 from public.members m join public.entities e on e.id = m.entity_id and e.deleted_at is null
                  where m.entity_id = (p ->> 'approverMemberId')::uuid and m.space_id = b.space_id and m.status = 'active') then
    raise exception 'the approver is not an active member of this space' using errcode = '22023',
      detail = jsonb_build_object('reason', 'approver_not_member')::text;
  end if;
  if p ->> 'taskId' is not null and not exists (
       select 1 from public.entities t where t.id = (p ->> 'taskId')::uuid and t.space_id = b.space_id
          and t.kind = 'task' and t.deleted_at is null) then
    raise exception 'task not found in this space' using errcode = 'P0002';
  end if;
  if ttl not between 60 and 3600 then
    raise exception 'ttlSeconds must be between 60 and 3600' using errcode = '22023';
  end if;
  insert into public.bridge_asks(id, space_id, bridge_id, task_id, requested_by_identity_id, approver_member_id,
    kind, prompt, options, input_format, action, action_digest, expires_at)
  values ((p ->> 'id')::uuid, b.space_id, b.entity_id, (p ->> 'taskId')::uuid, p ->> 'requestedByIdentityId',
    (p ->> 'approverMemberId')::uuid, p ->> 'kind', p ->> 'prompt',
    case when jsonb_typeof(p -> 'options') = 'array' then p -> 'options' end,
    p ->> 'inputFormat', case when jsonb_typeof(p -> 'action') = 'object' then p -> 'action' end,
    p ->> 'actionDigest', now() + make_interval(secs => ttl))
  returning * into a;
  return internal.bridge_ask_json(a);
end
$$;
revoke all on function public.bridge_ask_open(jsonb) from public;
grant execute on function public.bridge_ask_open(jsonb) to tm8_app;

create or replace function public.bridge_ask_set_notice(p_ask uuid, p_message uuid) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_bridges_worker();
  update public.bridge_asks set notice_message_id = p_message where id = p_ask and notice_message_id is null;
end
$$;
revoke all on function public.bridge_ask_set_notice(uuid, uuid) from public;
grant execute on function public.bridge_ask_set_notice(uuid, uuid) to tm8_app;

-- Which ask an inbound reply answers. Inside the inbound transaction, before
-- the message is stored. Answers:
--   quoted:     the ask whose notice this message quotes (ANY status and ANY
--               sender, so a late or foreign reply to a one-time ask is still
--               hidden), with `mayAnswer` saying whether this sender may
--               settle it now;
--   open:       when nothing is quoted, the open asks this sender may answer
--               (a linked member, the named approver, not expired).
create or replace function public.bridge_ask_candidates(p_bridge uuid, p_sender text, p_reply_ext text)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  author jsonb;
  approver uuid;
  q public.bridge_asks;
begin
  perform internal.require_bridges_worker_or_runtime();
  if not exists (select 1 from public.bridge_asks where bridge_id = p_bridge
                  and (status = 'open' or (kind = 'one_time_input' and created_at > now() - interval '1 day'))) then
    return jsonb_build_object('quoted', null, 'open', '[]'::jsonb);   -- the hot path: nothing asked here
  end if;
  author := internal.bridge_resolve_author(p_bridge, p_sender);
  -- 'asserted' is an admin's claim, not the person's own proof: it never answers.
  if author ->> 'kind' = 'member' and author ->> 'trust' = 'linked' then
    approver := (author ->> 'actorId')::uuid;
  end if;
  if p_reply_ext is not null then
    select a.* into q from public.message_origins o
      join public.bridge_asks a on a.notice_message_id = o.message_id
     where o.bridge_id = p_bridge and o.external_message_id = p_reply_ext and o.direction = 'out'
     limit 1;
  end if;
  return jsonb_build_object(
    'quoted', case when q.id is null then null else internal.bridge_ask_json(q) || jsonb_build_object(
      'mayAnswer', q.status = 'open' and q.expires_at > now() and approver is not null and q.approver_member_id = approver) end,
    'open', case when q.id is not null or approver is null then '[]'::jsonb else coalesce((
      select jsonb_agg(internal.bridge_ask_json(a) order by a.created_at)
        from public.bridge_asks a
       where a.bridge_id = p_bridge and a.approver_member_id = approver
         and a.status = 'open' and a.expires_at > now()), '[]'::jsonb) end);
end
$$;
revoke all on function public.bridge_ask_candidates(uuid, text, text) from public;
grant execute on function public.bridge_ask_candidates(uuid, text, text) to tm8_app;

-- open -> answered | declined, once. Answers the settled ask, or null when it
-- was no longer open (a second reply, a race, expiry).
create or replace function public.bridge_ask_settle(p_ask uuid, p_status text, p_answer jsonb,
                                                    p_token_hash text, p_token_ttl_seconds integer)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare a public.bridge_asks;
begin
  perform internal.require_bridges_worker_or_runtime();
  if p_status not in ('answered', 'declined') then
    raise exception 'an ask settles answered or declined' using errcode = '22023';
  end if;
  if p_token_hash is not null and (p_token_ttl_seconds is null or p_token_ttl_seconds not between 60 and 3600) then
    raise exception 'a token lives between 60 and 3600 seconds' using errcode = '22023';
  end if;
  update public.bridge_asks
     set status = p_status, answer = p_answer, answered_at = now(),
         token_hash = case when p_status = 'answered' then p_token_hash end,
         token_expires_at = case when p_status = 'answered' and p_token_hash is not null
                                 then now() + make_interval(secs => p_token_ttl_seconds) end
   where id = p_ask and status = 'open' and expires_at > now()
  returning * into a;
  if a.id is null then return null; end if;
  return internal.bridge_ask_json(a);
end
$$;
revoke all on function public.bridge_ask_settle(uuid, text, jsonb, text, integer) from public;
grant execute on function public.bridge_ask_settle(uuid, text, jsonb, text, integer) to tm8_app;

create or replace function public.bridge_ask_get(p_ask uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare a public.bridge_asks;
begin
  perform internal.require_bridges_worker();
  select * into a from public.bridge_asks where id = p_ask;
  if a.id is null then return null; end if;
  return internal.bridge_ask_json(a);
end
$$;
revoke all on function public.bridge_ask_get(uuid) from public;
grant execute on function public.bridge_ask_get(uuid) to tm8_app;

create or replace function public.bridge_ask_cancel(p_ask uuid) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare a public.bridge_asks;
begin
  perform internal.require_bridges_worker();
  update public.bridge_asks set status = 'cancelled', answered_at = now()
   where id = p_ask and status = 'open' returning * into a;
  if a.id is null then select * into a from public.bridge_asks where id = p_ask; end if;
  if a.id is null then return null; end if;
  return internal.bridge_ask_json(a);
end
$$;
revoke all on function public.bridge_ask_cancel(uuid) from public;
grant execute on function public.bridge_ask_cancel(uuid) to tm8_app;

-- L3's check (ApprovalTokenVerifier.consume): one statement decides and spends.
-- The row is locked first so a concurrent consume of the same token waits and
-- then reads it spent. A wrong task or action does NOT spend the token.
create or replace function public.bridge_ask_consume(p_token_hash text, p_task_id text, p_digest text)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare a public.bridge_asks;
begin
  perform internal.require_bridges_worker();
  select * into a from public.bridge_asks where token_hash = p_token_hash for update;
  if a.id is null then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if a.task_id is null or a.task_id::text <> lower(btrim(coalesce(p_task_id, ''))) then
    return jsonb_build_object('ok', false, 'reason', 'wrong_task');
  end if;
  if a.action_digest <> lower(coalesce(p_digest, '')) then
    return jsonb_build_object('ok', false, 'reason', 'wrong_action');
  end if;
  if a.token_spent_at is not null then return jsonb_build_object('ok', false, 'reason', 'spent'); end if;
  if a.token_expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  update public.bridge_asks set token_spent_at = now() where id = a.id;
  return jsonb_build_object('ok', true, 'tokenId', a.id, 'approvedByMemberId', a.approver_member_id);
end
$$;
revoke all on function public.bridge_ask_consume(text, text, text) from public;
grant execute on function public.bridge_ask_consume(text, text, text) to tm8_app;

create or replace function public.bridge_asks_expire() returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare n integer;
begin
  perform internal.require_bridges_worker();
  update public.bridge_asks set status = 'expired' where status = 'open' and expires_at <= now();
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.bridge_asks_expire() from public;
grant execute on function public.bridge_asks_expire() to tm8_app;

reset role;

analyze public.bridge_asks;
