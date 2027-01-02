-- When the talk of a voice room is handed to its session, and to which one (packages/server/src/voice/talk.ts).
-- The choice alone. What is said in a room is in no table: it is in memory, and gone when the room is empty.
set role tm8_graph_owner;

create table public.voice_talk_settings (
  voice_channel_id uuid primary key references public.voice_channels(entity_id) on delete cascade,
  settings         jsonb not null check (jsonb_typeof(settings) = 'object'),
  updated_at       timestamptz not null default now()
);
alter table public.voice_talk_settings enable row level security;
revoke all on public.voice_talk_settings from public;

create or replace function internal.voice_talk_settings_read(p_voice_channel_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_voice_worker();
  return (select settings from public.voice_talk_settings where voice_channel_id = p_voice_channel_id);
end
$$;
revoke all on function internal.voice_talk_settings_read(uuid) from public;
grant execute on function internal.voice_talk_settings_read(uuid) to tm8_app;

create or replace function internal.voice_talk_settings_write(p_voice_channel_id uuid, p_settings jsonb)
returns void language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_voice_worker();
  insert into public.voice_talk_settings (voice_channel_id, settings) values (p_voice_channel_id, p_settings)
  on conflict (voice_channel_id) do update set settings = excluded.settings, updated_at = now();
end
$$;
revoke all on function internal.voice_talk_settings_write(uuid, jsonb) from public;
grant execute on function internal.voice_talk_settings_write(uuid, jsonb) to tm8_app;

reset role;

analyze public.voice_talk_settings;
