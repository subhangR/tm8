-- Browser recovery keeps one logical notice even if the first outbox enqueue was refused.
-- Re-evaluate canonical policy/buckets on retry; never create a second message or widen a destination.
set role tm8_graph_owner;

create function internal.browser_post_notice(
  p_bridge uuid, p_chat uuid, p_text text, p_reply_to uuid, p_key text
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare b public.bridges; o public.message_origins; m public.messages; parent_row public.messages;
        result jsonb; delivery jsonb;
begin
  perform internal.require_bridges_worker();
  -- Lock destination through enqueue: a concurrent retarget cannot send recovery to a new chat.
  select * into b from public.bridges where entity_id=p_bridge for share;
  if b.entity_id is null or b.target_kind<>'chat' or b.target_id<>p_chat or b.ended_at is not null then
    raise exception 'browser notification destination changed' using errcode='42501';
  end if;
  o:=internal.bridge_origin_of(p_reply_to);
  if o.message_id is null or o.bridge_id<>p_bridge or o.direction<>'in' then
    raise exception 'browser notification requester is not from this bridge' using errcode='42501';
  end if;
  result:=internal.bridge_post_notice(p_bridge,p_text,o.message_id,p_key);
  if result->>'replayed'='true' and result#>>'{delivery,status}'='refused' then
    select * into m from public.messages where entity_id=(result->>'messageId')::uuid;
    select * into parent_row from public.messages where entity_id=o.message_id;
    delivery:=internal.bridge_outbox_enqueue(p_bridge,m.entity_id,'send',jsonb_strip_nulls(jsonb_build_object(
      'text',internal.bridge_signed(b,b.entity_id,null,'notice',m.body),
      'replyTo',internal.bridge_quote_ref(parent_row.entity_id))),
      jsonb_build_object('poster','notice','replyToExternalId',o.external_message_id));
    result:=result||jsonb_build_object('delivery',delivery);
  end if;
  return result;
end
$$;
revoke all on function internal.browser_post_notice(uuid,uuid,text,uuid,text) from public;
grant execute on function internal.browser_post_notice(uuid,uuid,text,uuid,text) to tm8_app;

reset role;
