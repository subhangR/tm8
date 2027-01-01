-- 512_bridge_target_directed.sql
--
-- A bridge whose target is a work session (trigger 'every') routes every group
-- message to that session, and 442's internal.bridge_inbound_deliveries always
-- delivered it with directed=false. The session's envelope then read
-- `directed="false"` even when the person @mentioned the linked number, so the
-- agent took the message for someone else's and stayed silent (ReadyAI group,
-- 2026-12-29: "@69106644611197 Hi" got no answer).
--
-- 442's body verbatim except: the session target's route is directed when the
-- body @mentions one of the connection's own ids or @tm8, or the message
-- replies to one tm8 posted. Mentions are not stored on the origin row, but the
-- provider keeps the raw @<id> in the body, which is what is matched.
--
-- Ownership: the migration owner's, as in 413 §5, 425 and 442.

set local lock_timeout = '5s';

create or replace function internal.bridge_inbound_deliveries(p_message uuid) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  o public.message_origins; b public.bridges; m public.messages; copy uuid; s record; routes jsonb := '[]'::jsonb;
  origin jsonb; author jsonb; target_routed boolean := false; target_directed boolean := false;
begin
  perform internal.require_bridges_worker();
  select * into o from public.message_origins where message_id = p_message and direction = 'in';
  if o.message_id is null or o.command_state is not null then return routes; end if;
  select * into b from public.bridges where entity_id = o.bridge_id;
  select * into m from public.messages where entity_id = p_message;
  if b.policy ->> 'direction' = 'out' then return routes; end if;
  author := case when o.external_sender_id is null then null
                 else internal.bridge_resolve_author(b.entity_id, o.external_sender_id) end;
  origin := jsonb_strip_nulls(jsonb_build_object(
    'bridgeId', b.entity_id, 'messageId', p_message, 'providerMessageId', o.external_message_id,
    'sender', jsonb_build_object(
      'participant', coalesce(author #>> '{participant,displayName}', o.sender_display),
      'memberId', case when author ->> 'kind' = 'member' then author ->> 'actorId' end),
    'command', null));
  if b.target_kind = 'work_session' and o.routed then
    -- 512: the target hears every routed message, and is told which ones name
    -- it: an @mention of the linked number (any of the connection's own ids,
    -- e.g. 919494040540@s.whatsapp.net or 69106644611197@lid, written in the
    -- body as @<id>), @tm8, or a reply to a message tm8 posted. A bot never
    -- directs (444).
    target_directed := not o.sender_bot and (
         m.body ~* '(^|[^[:alnum:]_])@tm8([^[:alnum:]_]|$)'
      or exists (
           select 1 from public.bridge_connections c, unnest(c.self_ids) sid(v)
            where c.id = o.connection_id
              and regexp_replace(sid.v, '[:@].*$', '') ~ '^[A-Za-z0-9]+$'
              and m.body ~* ('(^|[^[:alnum:]_])@' || regexp_replace(sid.v, '[:@].*$', '') || '([^[:alnum:]_]|$)'))
      or (o.external_reply_to_id is not null and exists (
           select 1 from public.message_origins r
            where r.bridge_id = b.entity_id and r.external_message_id = o.external_reply_to_id and r.direction = 'out')));
    select t.entity_id into copy from public.messages t
     where t.message_batch_id = m.message_batch_id and t.anchor_id = b.target_id limit 1;
    if copy is null then
      copy := internal.new_id();
      insert into public.entities(id, space_id, kind, parent_id, position, created_by, visibility)
      select copy, b.space_id, 'message', null, null, m.author_id, te.visibility
        from public.entities te where te.id = b.target_id and te.deleted_at is null;
      if found then
        insert into public.messages(entity_id, anchor_id, root_message_id, author_id, body, message_batch_id)
        values (copy, b.target_id, null, m.author_id, m.body, m.message_batch_id);
        -- 442 §2: the files already fetched for the log message come along.
        if exists (select 1 from public.bridge_media bm where bm.message_id = p_message and bm.file_id is not null) then
          perform internal.bind_actor(m.author_id);
          perform internal.w1_set_writer('message_attachment');
          insert into public.edges(space_id, src_id, dst_id, type, created_by)
          select b.space_id, bm.file_id, copy, 'attached_to', m.author_id
            from public.bridge_media bm
            join public.entities fe on fe.id = bm.file_id and fe.deleted_at is null
           where bm.message_id = p_message and bm.status = 'done';
          perform internal.w1_set_writer('');
        end if;
      else
        copy := null;
      end if;
    end if;
    if copy is not null then
      insert into public.bridge_inbound_deliveries(message_id, session_id, reason) values (p_message, b.target_id, 'routed')
      on conflict do nothing;
      if found then
        routes := routes || jsonb_build_array(internal.bridge_route_json(copy, b.target_id, target_directed));
        perform internal.bridge_try('public.add_bridge_origin', 'uuid,jsonb', b.target_id::text, origin::text);
        target_routed := true;
      end if;
    end if;
  end if;
  if to_regprocedure('public.bridge_message_audience(uuid,uuid)') is not null then
    for s in execute 'select session_id, reason from public.bridge_message_audience($1, $2)' using b.entity_id, p_message loop
      continue when s.session_id = b.target_id;
      insert into public.bridge_inbound_deliveries(message_id, session_id, reason) values (p_message, s.session_id, s.reason)
      on conflict do nothing;
      continue when not found;
      routes := routes || jsonb_build_array(internal.bridge_route_json(p_message, s.session_id, s.reason = 'directed'));
      if s.reason = 'directed' then
        perform internal.bridge_try('public.set_bridge_answerer', 'uuid,uuid', p_message::text, s.session_id::text);
        perform internal.bridge_try('public.add_bridge_origin', 'uuid,jsonb', s.session_id::text, origin::text);
      end if;
    end loop;
  end if;
  -- 442 §1: the session target answers what it was routed, unless a directed
  -- worker holds the answer (named above, or on an earlier delivery). Its reply
  -- to its copy (a batch twin of this log message) is then directed (399), so
  -- 406's undirected bucket never refuses it. An open answer held by a former
  -- target (one R11 replaced) passes to this one.
  if target_routed and not exists (
       select 1 from public.bridge_message_answerers a
        where a.message_id = p_message
          and not (a.status = 'open' and a.answerer_id <> b.target_id
                   and exists (select 1 from public.bridge_inbound_deliveries d
                                where d.message_id = p_message and d.session_id = a.answerer_id and d.reason = 'routed'))) then
    perform internal.bridge_try('public.set_bridge_answerer', 'uuid,uuid', p_message::text, b.target_id::text);
  end if;
  return routes;
end
$$;
revoke all on function internal.bridge_inbound_deliveries(uuid) from public;
grant execute on function internal.bridge_inbound_deliveries(uuid) to tm8_app;
