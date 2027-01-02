-- Voice rooms: who may be in one (packages/server/src/voice).
--
-- LiveKit tells the node who came and went, and nobody has asked for that, so there is no person whose rights would
-- answer it. The in-process voice worker (background-job claim `voice.rooms`) gets one narrow door, as the bridges
-- worker has (398). What it answers goes only to people who have the Space open. Who is in a room is in no table.
set role tm8_graph_owner;

create or replace function internal.require_voice_worker() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if coalesce(internal.claim_text('tm8.background_job') <> 'voice.rooms', true)
     or nullif(current_setting('tm8.session_space_id', true), '') is not null then
    raise exception 'only the in-process voice worker may call this door' using errcode = '42501',
      detail = jsonb_build_object('reason', 'voice_worker_only')::text;
  end if;
end
$$;
revoke all on function internal.require_voice_worker() from public;

-- The Space of a room, and who of those named is an active member of it. Null for a room that is not there any more.
create or replace function internal.voice_room_facts(p_voice_channel_id text, p_member_ids text[])
returns jsonb language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_voice_worker();
  return (
    select jsonb_build_object('spaceId', v.space_id, 'members', coalesce((
             select jsonb_agg(m.entity_id) from public.members m
              where m.space_id = v.space_id and m.status = 'active' and m.entity_id::text = any(p_member_ids)), '[]'::jsonb))
      from public.voice_channels v join public.entities e on e.id = v.entity_id and e.deleted_at is null
     where v.entity_id::text = p_voice_channel_id);
end
$$;
revoke all on function internal.voice_room_facts(text, text[]) from public;
grant execute on function internal.voice_room_facts(text, text[]) to tm8_app;

reset role;
