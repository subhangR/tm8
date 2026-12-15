-- list_mcp_tokens() failed on every call with 42702 "column reference
-- created_at is ambiguous": it orders by created_at while joining
-- internal.mcp_token_rows(...) r (which returns a created_at column) to
-- internal.mcp_tokens t (which has one too). Settings > MCP tokens therefore
-- never loaded. Same body as 357, with the sort column qualified.
set role tm8_graph_owner;

create or replace function public.list_mcp_tokens()
returns jsonb language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare v_identity text;
begin
  perform internal.require_human_auth_kind();
  if coalesce(internal.claim_text('tm8.via_link'), '') <> '' then
    raise exception 'MCP tokens are unavailable to a space link' using errcode = '42501';
  end if;
  v_identity := internal.identity_id();
  if v_identity is null then
    raise exception 'authentication is required' using errcode = '28000';
  end if;
  -- §10.7: a revoked row shows as "Revoked" and drops off the list after a day.
  return (select coalesce(jsonb_agg(r.row_json order by r.created_at desc), '[]'::jsonb)
    from internal.mcp_token_rows(v_identity) r
    join internal.mcp_tokens t on t.id = r.token_id
   where t.revoked_at is null or t.revoked_at > now() - interval '1 day');
end $$;

reset role;
