-- =============================================================================
-- 491  WHAT TM8 HAS TAKEN IS CARRIED OUT, ALSO AFTER A RESTART.
--
-- tm8 says yes to a message when it is stored, and to a new agent when its session is
-- on record (404). The message is typed later, and the agent begins later. When tm8 is
-- restarted in between, or the host of an agent is silent, both wait here, and are
-- carried out, once.
--
-- A MESSAGE waits while its delivery is `pending` (015), with its text beside it. When
-- the typing begins it is `dispatching`, and the text goes. So nobody types it twice.
-- What a server had begun and did not finish reads `unknown`, and whoever sent it is
-- told.
--
-- A NEW AGENT waits while its session is `spawning`, with the request as it was taken.
-- The next server starts it, in the same session. When the agent begins, the request
-- goes, and so nobody starts it twice. Kept is what was answered before it had begun.
-- Whoever waits for the start himself, like a loop, asks again himself.
--
-- An older tm8 works on this database as well. It keeps nothing here, and calls the
-- same names with the same arguments. New ones come last and may be left out.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Messages.
-- -----------------------------------------------------------------------------
create table internal.waiting_messages (
  delivery_id uuid primary key references public.session_message_deliveries(delivery_id) on delete cascade,
  text        text not null
);
analyze internal.waiting_messages; -- a table that was never counted is planned for as a big one

create function internal.forget_waiting_message() returns trigger
language plpgsql security definer set search_path = internal, pg_temp as $$
begin
  delete from internal.waiting_messages where delivery_id = new.delivery_id;
  return null;
end
$$;
revoke all on function internal.forget_waiting_message() from public;
create trigger session_message_deliveries_forget_text after update of status on public.session_message_deliveries
for each row when (old.status = 'pending' and new.status <> 'pending') execute function internal.forget_waiting_message();

/* It did not arrive, or nobody knows: for everybody who follows it, and for whoever has to hear of it (019). */
create function internal.tell_not_delivered(d public.session_message_deliveries) returns void
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  v_space uuid;
begin
  select e.space_id into v_space from public.entities e where e.id = d.message_id;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  values (v_space, internal.next_event_seq(v_space), 'message.delivery_settled',
    jsonb_build_object('deliveryId', d.delivery_id, 'messageId', d.message_id, 'targetWorkSessionId', d.target_work_session_id,
      'status', d.status, 'reason', d.failure_reason, 'attemptNo', d.attempt_no));
  perform internal.w2_delivery_fallback(d.message_id, d.status, d.failure_reason);
end
$$;
revoke all on function internal.tell_not_delivered(public.session_message_deliveries) from public;

/*
 * 253's body. Changed: the text is kept (`kept` in the answer) when the session runs on the server that asks, which types
 * it later. And a message that is posted again, because the answer got lost, finds the delivery that it has.
 */
drop function public.reserve_session_message_delivery(uuid, uuid, uuid, integer);
create function public.reserve_session_message_delivery(
  p_delivery_id uuid, p_message_id uuid, p_target_work_session_id uuid, p_attempt_no integer default 1,
  p_text text default null, p_node_id text default null
) returns jsonb language plpgsql security definer
set search_path = public, internal, pg_temp as $$
declare
  source_session uuid; message_space uuid; author_kind text; target_status text; target_node text; v_ended boolean;
  delivery public.session_message_deliveries;
begin
  perform internal.require_delivery_principal(p_delivery_id, p_message_id, p_target_work_session_id);
  select * into delivery from public.session_message_deliveries where delivery_id = p_delivery_id for update;
  if delivery.delivery_id is not null then
    if delivery.message_id <> p_message_id
       or delivery.target_work_session_id <> p_target_work_session_id
       or delivery.attempt_no <> p_attempt_no then
      raise exception 'delivery reservation identity mismatch' using errcode = '23514';
    end if;
    return to_jsonb(delivery);
  end if;

  select author.kind, message_envelope.space_id into author_kind, message_space
    from public.messages m
    join public.entities author on author.id = m.author_id
    join public.entities message_envelope on message_envelope.id = m.entity_id
   where m.entity_id = p_message_id and m.redacted_at is null;
  if author_kind is null then raise exception 'message not found' using errcode = 'P0002'; end if;
  -- Null for whoever does not speak from a work session (168), also from a chat (253): its message reads `recorded_only`.
  select edge.dst_id into source_session from public.edges edge
    join public.work_sessions ws on ws.entity_id = edge.dst_id
   where edge.src_id = p_message_id and edge.type = 'authored_from';
  if source_session = p_target_work_session_id then
    raise exception 'self-contact is forbidden' using errcode = '42501', detail = 'session_contact_forbidden';
  end if;
  select status, node_id into target_status, target_node from public.work_sessions where entity_id = p_target_work_session_id;
  if target_status is null then raise exception 'target work session not found' using errcode = 'P0002'; end if;
  v_ended := target_status in ('exited', 'failed');

  insert into public.session_message_deliveries(
    delivery_id, message_id, source_work_session_id, target_work_session_id, attempt_no, status, failure_reason, settled_at
  ) values (
    p_delivery_id, p_message_id, source_session, p_target_work_session_id, p_attempt_no,
    case when v_ended then 'failed_permanent' else 'pending' end, case when v_ended then 'session_not_live' end, case when v_ended then now() end
  ) on conflict (message_id, target_work_session_id, attempt_no) do nothing returning * into delivery;
  if not found then
    select * into delivery from public.session_message_deliveries
     where message_id = p_message_id and target_work_session_id = p_target_work_session_id and attempt_no = p_attempt_no;
    return to_jsonb(delivery);
  end if;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  values (message_space, internal.next_event_seq(message_space), 'message.delivery_reserved',
    jsonb_build_object('deliveryId', p_delivery_id, 'messageId', p_message_id,
      'targetWorkSessionId', p_target_work_session_id, 'status', delivery.status, 'attemptNo', p_attempt_no));
  if v_ended then
    perform internal.tell_not_delivered(delivery);
  elsif p_text is not null and target_node = p_node_id then
    insert into internal.waiting_messages(delivery_id, text) values (p_delivery_id, p_text);
    return to_jsonb(delivery) || '{"kept": true}';
  end if;
  return to_jsonb(delivery);
end
$$;
revoke all on function public.reserve_session_message_delivery(uuid, uuid, uuid, integer, text, text) from public;
grant execute on function public.reserve_session_message_delivery(uuid, uuid, uuid, integer, text, text) to tm8_delivery_worker;

/* 146's body. Changed: `begun` in the answer. Only who gets it types: a second one that asks is not told so. */
create or replace function public.claim_session_message_delivery(
  p_delivery_id uuid, p_message_id uuid, p_target_work_session_id uuid
) returns jsonb language plpgsql security definer
set search_path = public, internal, pg_temp as $$
declare
  delivery public.session_message_deliveries;
begin
  perform internal.require_delivery_principal(p_delivery_id, p_message_id, p_target_work_session_id);
  select * into delivery from public.session_message_deliveries where delivery_id = p_delivery_id for update;
  if delivery.delivery_id is null or delivery.message_id <> p_message_id
     or delivery.target_work_session_id <> p_target_work_session_id then
    raise exception 'delivery reservation not found' using errcode = 'P0002';
  end if;
  if delivery.status = 'pending' then
    update public.session_message_deliveries set status = 'dispatching', claimed_at = now()
     where delivery_id = p_delivery_id returning * into delivery;
    return to_jsonb(delivery) || '{"begun": true}';
  end if;
  if delivery.status <> 'dispatching' then
    raise exception 'delivery cannot be claimed from status %', delivery.status using errcode = '23514';
  end if;
  return to_jsonb(delivery);
end
$$;

/*
 * What a server that is gone had begun to type into its agents and did not finish: nobody knows whether it arrived. For
 * the next one, once, before it types anything. What is older than a day tells nobody anything any more. Gives how many.
 */
create function public.settle_interrupted_deliveries(p_node_id text) returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  delivery public.session_message_deliveries;
  v_count integer := 0;
begin
  perform internal.require_come_back_worker();
  for delivery in
    update public.session_message_deliveries d
       set status = 'unknown', failure_reason = 'restart_during_dispatch', settled_at = now()
      from public.work_sessions ws
     where ws.entity_id = d.target_work_session_id and ws.node_id = p_node_id
       and d.status = 'dispatching' and d.claimed_at > now() - interval '1 day'
    returning d.*
  loop
    perform internal.tell_not_delivered(delivery);
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;
revoke all on function public.settle_interrupted_deliveries(text) from public;
grant execute on function public.settle_interrupted_deliveries(text) to tm8_app;

/*
 * The oldest message that waits for each session that runs on this server, but for those that it types into just now
 * (`p_busy`). One at a time, so nobody overtakes. A session that is still starting gets its first task before.
 *
 * And the end of those that nobody will type, because their session has ended and does not come back. A restart ends its
 * sessions first, and writes down a moment later which of them do (480).
 */
create function public.next_waiting_messages(p_node_id text, p_busy uuid[]) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  delivery public.session_message_deliveries;
begin
  perform internal.require_come_back_worker();
  for delivery in
    update public.session_message_deliveries d
       set status = 'failed_permanent', failure_reason = 'session_not_live', settled_at = now()
      from internal.waiting_messages w, public.work_sessions ws, public.entities e
     where d.delivery_id = w.delivery_id and d.status = 'pending' and ws.entity_id = d.target_work_session_id and e.id = ws.entity_id
       and ws.node_id = p_node_id and ws.entity_id <> all (p_busy) and not internal.work_session_process_recorded_live(ws.status, e.deleted_at)
       and not coalesce(ws.ended_kind = 'server_restart' and ws.exited_at > now() - interval '5 minutes', false)
       and not exists (select 1 from public.session_comebacks c where c.session_id = ws.entity_id and c.state in ('waiting', 'coming'))
    returning d.*
  loop
    perform internal.tell_not_delivered(delivery);
  end loop;

  return (
    select coalesce(jsonb_agg(jsonb_build_object('deliveryId', x.delivery_id, 'messageId', x.message_id,
             'targetWorkSessionId', x.target_work_session_id, 'content', x.text)), '[]')
      from (
        select distinct on (d.target_work_session_id) d.delivery_id, d.message_id, d.target_work_session_id, w.text
          from internal.waiting_messages w
          join public.session_message_deliveries d on d.delivery_id = w.delivery_id
          join public.work_sessions ws on ws.entity_id = d.target_work_session_id
          join public.entities e on e.id = ws.entity_id and e.deleted_at is null
         where ws.node_id = p_node_id and ws.status in ('running', 'idle') and ws.entity_id <> all (p_busy)
         order by d.target_work_session_id, d.reserved_at, d.delivery_id) x);
end
$$;
revoke all on function public.next_waiting_messages(text, uuid[]) from public;
grant execute on function public.next_waiting_messages(text, uuid[]) to tm8_app;

-- -----------------------------------------------------------------------------
-- 2. New agents.
-- -----------------------------------------------------------------------------
create table internal.kept_launches (
  session_id uuid primary key references public.work_sessions(entity_id) on delete cascade,
  request    jsonb not null,
  -- In whose name, as the server had it when it took the request. Names and ids, and no key to anything.
  claims     jsonb not null,
  -- The person behind it, whose connectors its agent gets, as `internal.mcp_provenance` (343) found them at that moment.
  -- When an agent or a chat asked, it finds them only as long as that one is there.
  provenance jsonb not null,
  -- The server process that has it in hand. The next one takes it up, and that is one more try. One that takes the server
  -- down with it each time is not begun for ever.
  taken_by   uuid not null,
  tries      integer not null default 0
);
analyze internal.kept_launches;

/*
 * Keeps the request for a session, in the transaction that makes it. Whoever does this is the one it is kept for.
 * `p_source_session`, `p_source_login`: the session or chat that asks, and its login, when it is an agent.
 */
create function public.keep_launch(
  p_session_id uuid, p_request jsonb, p_claims jsonb, p_by uuid, p_source_session uuid, p_source_login uuid
) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if not exists (
    select 1 from public.work_sessions ws join public.entities e on e.id = ws.entity_id
     where ws.entity_id = p_session_id and ws.status = 'spawning' and internal.can_act_as(e.created_by, e.space_id)
  ) then
    raise exception 'not a session that this caller is starting' using errcode = '42501';
  end if;
  insert into internal.kept_launches(session_id, request, claims, taken_by, provenance)
  values (p_session_id, p_request, p_claims || jsonb_build_object('identityId', internal.identity_id()), p_by,
          internal.mcp_provenance(p_session_id, p_source_session, p_source_login));
end
$$;
revoke all on function public.keep_launch(uuid, jsonb, jsonb, uuid, uuid, uuid) from public;
grant execute on function public.keep_launch(uuid, jsonb, jsonb, uuid, uuid, uuid) to tm8_app;

/*
 * The person behind a kept launch, for whoever holds the new login of its agent. As 480 gives it for a session that comes
 * back: `bind_mcp_session` checks all of it again, the chain against the binding of the session or chat that asked.
 */
create function public.mcp_provenance_of_kept_launch(p_session uuid, p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  p jsonb;
  source internal.mcp_session_bindings;
begin
  select k.provenance into p from internal.kept_launches k
   where k.session_id = p_session and exists (
     select 1 from public.auth_sessions s
      where s.token_hash = p_token_hash and s.kind = 'agent' and s.work_session_id = p_session and s.revoked_at is null and s.via_link_id is null);
  if p is null then raise exception 'MCP runtime unavailable' using errcode = '42501'; end if;
  if jsonb_array_length(p->'chain') > 1 then
    select * into source from internal.mcp_session_bindings x where x.session_id = (p->'chain'->>1)::uuid;
    -- The session or chat that asked works for somebody else by now.
    if to_jsonb(source.chain) is distinct from (p->'chain') - 0 or source.root_member_id::text is distinct from p->>'rootMemberId' then
      return jsonb_build_object('reason', 'no_human_provenance');
    end if;
  end if;
  return p || jsonb_build_object('sourceSessionId', source.session_id, 'sourceAuthSessionId', source.auth_session_id);
end
$$;
revoke all on function public.mcp_provenance_of_kept_launch(uuid, text) from public;
grant execute on function public.mcp_provenance_of_kept_launch(uuid, text) to tm8_app;

/* Nobody but whoever asked for a launch goes on with it, and only where he may be. */
create function internal.is_own_launch(p_session_id uuid) returns boolean
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select exists (
    select 1 from internal.kept_launches k join public.entities e on e.id = k.session_id
     where k.session_id = p_session_id and k.claims->>'identityId' = internal.identity_id() and internal.is_space_member(e.space_id))
$$;
revoke all on function internal.is_own_launch(uuid) from public;

/* The agent begins in the next moment. False: nothing is kept of it any more, so it has begun already, or somebody stopped it. */
create function public.launch_begins(p_session_id uuid) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  delete from internal.kept_launches where session_id = p_session_id and internal.is_own_launch(p_session_id);
  return found;
end
$$;
revoke all on function public.launch_begins(uuid) from public;
grant execute on function public.launch_begins(uuid) to tm8_app;

create function internal.forget_kept_launch() returns trigger
language plpgsql security definer set search_path = internal, pg_temp as $$
begin
  delete from internal.kept_launches where session_id = new.entity_id;
  return null;
end
$$;
revoke all on function internal.forget_kept_launch() from public;
create trigger work_sessions_forget_kept_launch after update of status on public.work_sessions
for each row when (old.status = 'spawning' and new.status <> 'spawning') execute function internal.forget_kept_launch();

/*
 * The launches of this server that another process than this one (`p_by`) had taken and not begun, as long as the person
 * still has access. `checkout`: the folder that it had got ready, where nobody has worked yet.
 */
create function public.kept_launches(p_node_id text, p_by uuid) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_come_back_worker();
  return (
    select coalesce(jsonb_agg(jsonb_build_object('sessionId', k.session_id, 'request', k.request, 'claims', k.claims, 'checkout', c.path)
             order by e.created_at, e.id), '[]')
      from internal.kept_launches k
      join public.work_sessions ws on ws.entity_id = k.session_id and ws.status = 'spawning' and ws.node_id = p_node_id
      join public.entities e on e.id = k.session_id and e.deleted_at is null
      join public.accounts acc on acc.identity_id = k.claims->>'identityId' and acc.status = 'active'
      join public.members m on m.identity_id = acc.identity_id and m.space_id = e.space_id and m.status = 'active'
      left join public.worktree_allocations c on c.lease_session_id = k.session_id and c.state = 'ready'
     where k.taken_by <> p_by and k.tries < 3);
end
$$;
revoke all on function public.kept_launches(text, uuid) from public;
grant execute on function public.kept_launches(text, uuid) to tm8_app;

/*
 * Begins a kept launch from the start, by another process and in another folder: what the last one had got through is taken
 * back. For the person it is kept for. `p_base_ref` null: as it was.
 */
create function public.take_up_launch(p_session_id uuid, p_by uuid, p_workdir_path text, p_base_ref text) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform 1 from public.work_sessions where entity_id = p_session_id for update; -- as a stop does it: first the session
  update internal.kept_launches set taken_by = p_by, tries = tries + 1
   where session_id = p_session_id and taken_by <> p_by and internal.is_own_launch(p_session_id);
  if not found then raise exception 'nothing is kept of this launch' using errcode = 'P0002'; end if;
  perform set_config('tm8.taking_up_launch', 'on', true);
  perform set_config('tm8.credential_binding_write', 'on', true);
  update public.work_sessions
     set boot_phase = 'admitted', credential_binding = 'pending', credential_none_reason = null,
         native_session_id = null, workdir_path = p_workdir_path, base_ref = coalesce(p_base_ref, base_ref)
   where entity_id = p_session_id;
  perform set_config('tm8.credential_binding_write', '', true);
  perform set_config('tm8.taking_up_launch', '', true);
  -- A checkout that was not ready is given up, and the session holds only one (081).
  update public.worktree_allocations set lease_session_id = null, lease_acquired_at = null
   where lease_session_id = p_session_id and path <> p_workdir_path;
  update public.entities set version = version + 1, updated_at = now() where id = p_session_id;
end
$$;
revoke all on function public.take_up_launch(uuid, uuid, text, text) from public;
grant execute on function public.take_up_launch(uuid, uuid, text, text) to tm8_app;

-- The sweep ends an agent that has been starting for ten minutes without a login on record (273). A launch that waits may
-- wait for longer. Its login is on record before it begins, and until then it is not the sweep's.
do $patch$
declare
  old_text constant text := $old$       and ws.credential_binding = 'pending'
$old$;
  src text := pg_get_functiondef('public.credential_binding_sweep(interval,integer)'::regprocedure);
begin
  if position(old_text in src) = 0 then
    raise exception '491: public.credential_binding_sweep no longer has the line this migration changes';
  end if;
  execute replace(src, old_text, old_text || $new$       and not exists (select 1 from internal.kept_launches k where k.session_id = ws.entity_id)
$new$);
end
$patch$;

reset role; -- the function below belongs to the migrations' own role

-- 404's body. Changed: the first branch.
create or replace function internal.advance_work_session_boot_phase() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  requested text := case when new.boot_phase is distinct from old.boot_phase then new.boot_phase end;
begin
  if internal.claim_text('tm8.taking_up_launch') = 'on' and old.status = 'spawning' and new.status = 'spawning' then
    new.boot_phase := 'admitted';
    new.boot_phase_at := now();
    return new;
  end if;
  if requested is not null
     and coalesce(internal.claim_text('tm8.work_session_transition'), '') <> 'on' then
    raise exception 'work_session.boot_phase has a single writer: the execution transition function'
      using errcode = '23514',
            detail = 'call public.work_session_transition(..., p_boot_phase) — 404';
  end if;
  new.boot_phase := internal.work_session_boot_phase_next(old.boot_phase, old.status, new.status, requested);
  if new.boot_phase is distinct from old.boot_phase then
    new.boot_phase_at := now();
  end if;
  return new;
end
$$;
