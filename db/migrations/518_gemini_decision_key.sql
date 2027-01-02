-- A Space can hold a key for Gemini, as it holds the TypeSafe one: the decision model of a voice room may be Google's
-- (packages/server/src/voice/gemini.ts). Server-only, so no session ever gets it. Base: 443 (the first three), 271 (the last).
set local lock_timeout = '5s';

set role tm8_graph_owner;

create or replace function internal.is_server_only_credential_provider(p_provider text)
returns boolean language sql immutable as $$
  select coalesce(p_provider in ('typesafe','gemini','mcp','tool','whatsapp','slack'),false)
$$;

alter table public.space_credentials
  drop constraint space_credentials_provider_check,
  add constraint space_credentials_provider_check
    check (provider in ('anthropic','openai','github','typesafe','gemini','mcp','tool','whatsapp','slack')),
  drop constraint space_credentials_provider_shape_check,
  add constraint space_credentials_provider_shape_check check (
    (provider='github' and shape='token') or (provider in ('anthropic','openai') and shape in ('login','api_key'))
    or (provider in ('typesafe','gemini') and shape='api_key') or (provider='mcp' and shape in ('api_key','token'))
    or (provider='tool' and shape='api_key') or (provider in ('whatsapp','slack') and shape='connection'));

alter table public.member_defaults
  drop constraint member_defaults_provider_check,
  add constraint member_defaults_provider_check
    check (provider in ('anthropic','openai','github','typesafe','gemini'));

reset role;
