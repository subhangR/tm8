-- When the talk of a voice room is handed to its session, and to which one (packages/server/src/voice/talk.ts).
-- The choice alone. What is said in a room is in no table: it is in memory, and gone when the room is empty.
set role tm8_graph_owner;

create table public.voice_talk_settings (
  voice_channel_id uuid primary key references public.voice_channels(entity_id) on delete cascade,
  settings         jsonb not null check (jsonb_typeof(settings) = 'object'),
  updated_at       timestamptz not null default now()
);

-- Only the server reads and writes it, for somebody it has found to be in the room.
alter table public.voice_talk_settings enable row level security;
revoke all on public.voice_talk_settings from public;

reset role;
