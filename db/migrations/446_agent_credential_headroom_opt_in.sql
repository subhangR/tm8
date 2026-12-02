-- =============================================================================
-- 446 — Per-credential Headroom proxy opt-in (task 01a2245d-451e, ac8).
--
-- `account_agent_credentials` has no metadata or config column to carry this
-- (083's `login` and `auth_method` are display fields), so it gets one:
--
--   headroom_proxy_url  NULL = OFF, the default for every existing and new row.
--                       Non-null = route this ONE credential's sessions through
--                       a Headroom proxy at that URL.
--
-- The value is a URL, never a secret (credentials embedded in the URL are
-- refused here and again at spawn). Spawn re-validates it in
-- `parseHeadroomProxyUrl` and fails the launch closed on anything it refuses;
-- the check below exists so a bad value cannot be stored in the first place.
--
-- WRITABLE ONLY BY THE MEMBER, through the explicit RPC below: no table write
-- grant is added (083's rule), and the RPC is human-only and scoped to the
-- caller's own account. `set_account_agent_credential` (reconnect) does not
-- touch the column, and deleting the credential deletes the opt-in with it.
--
-- Only 'kimi' may opt in: Groq runs on codex, which has no environment-only
-- header seam for the upstream, so an opted-in Groq row would only make every
-- launch fail.
-- =============================================================================

set role tm8_graph_owner;

alter table public.account_agent_credentials
  add column headroom_proxy_url text
    constraint account_agent_credentials_headroom_proxy_url_check
    check (
      headroom_proxy_url is null
      or (
        provider = 'kimi'
        and char_length(headroom_proxy_url) <= 2048
        and headroom_proxy_url !~ '[[:space:]@?#]'
        and (
          headroom_proxy_url ~ '^https://[^/]+'
          or headroom_proxy_url ~ '^http://(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?(/.*)?$'
        )
      )
    );

comment on column public.account_agent_credentials.headroom_proxy_url is
  '446: NULL = Headroom off (default). Non-null = this credential routes '
  'through a Headroom proxy at that URL. Plain http only for loopback. '
  'Written only by set_account_agent_credential_headroom.';

-- Column-level, as 083 requires, so the new column is readable by the spawn
-- path's RLS-scoped select and nothing else changes.
grant select (headroom_proxy_url) on public.account_agent_credentials to tm8_app;

-- Set (p_proxy_url non-blank) or clear (NULL / blank) the caller's own opt-in.
create or replace function public.set_account_agent_credential_headroom(
  p_provider text,
  p_proxy_url text
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_account_id uuid;
  v_url text := nullif(btrim(p_proxy_url), '');
  stored public.account_agent_credentials;
begin
  perform internal.require_human_auth_kind();
  v_account_id := internal.current_account_id();
  if v_account_id is null then
    raise exception 'no active account for this identity' using errcode = 'P0002';
  end if;
  if p_provider is distinct from 'kimi' then
    raise exception 'Headroom routing is supported only for kimi' using errcode = '22023';
  end if;

  update public.account_agent_credentials
     set headroom_proxy_url = v_url
   where account_id = v_account_id
     and provider = p_provider
  returning * into stored;

  if not found then
    raise exception 'no connected credential for this provider' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'provider', stored.provider,
    'headroomEnabled', stored.headroom_proxy_url is not null,
    'headroomProxyUrl', stored.headroom_proxy_url
  );
end
$$;

revoke all on function public.set_account_agent_credential_headroom(text, text) from public;
grant execute on function public.set_account_agent_credential_headroom(text, text) to tm8_app;

reset role;
