-- 465: two limits that leave existing work as it is.
--   1. An agent's token stops working ten minutes after its session ends. It used to last its full seven days.
--   2. Server-admin actions refuse a tool run's token: the tool's author is not the person running it.

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- 332's body plus the ended-session check.
create or replace function public.resolve_auth_session(p_token_hash text) returns jsonb language sql stable
security definer set search_path=public,internal,pg_temp as $$
  select jsonb_build_object('sessionId',s.id,'accountId',a.id,'identityId',a.identity_id,
    'username',a.username,'displayName',a.display_name,'isNodeAdmin',a.is_node_admin,'isOwner',a.is_owner,
    'kind',s.kind,'actingAsTeamMemberId',s.acting_as_team_member_id,'workSessionId',s.work_session_id,
    'runtimeMemberId',s.runtime_member_id,'runtimeThreadRootId',s.runtime_thread_root_id,'runtimeChatId',s.runtime_chat_id,
    'runtimeEpoch',s.runtime_epoch,'runtimeNativeGeneration',s.runtime_native_generation,
    'spaceId',s.space_id,'viaLinkId',s.via_link_id,'expiresAt',s.expires_at,'label',s.label,
    'apiScope',s.api_scope)
  from public.auth_sessions s join public.accounts a on a.id=s.account_id
  where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>now() and a.status='active'
    -- 319: a closed tool session's token stops resolving.
    and not exists (select 1 from public.work_sessions ws
      where ws.entity_id=s.work_session_id and ws.session_kind='tool'
      and (ws.tool_state<>'running' or ws.outcome<>'open' or ws.status not in ('spawning','running','idle')))
    -- 465: an agent's token ends with its session. The ten minutes cover its last calls;
    -- a resume clears exited_at and mints a new token.
    and not exists (select 1 from public.work_sessions ws
      where ws.entity_id=s.work_session_id and s.kind='agent'
      and ws.status in ('exited','failed') and ws.exited_at<now()-interval '10 minutes')
    and (s.kind<>'agent_runtime' or internal.chat_legacy_runtime_valid(s.id,a.identity_id)
      or exists(select 1 from public.chats c
      join public.chat_turn_attempts t on t.snapshot_id=c.active_execution_snapshot_id
      where c.entity_id=s.runtime_chat_id and c.runtime_epoch=s.runtime_epoch
        and t.native_generation=s.runtime_native_generation and t.runtime_epoch=c.runtime_epoch
        and c.runtime_lease_expires_at>now() and c.runtime_phase in ('prepared','ready','dispatching','running')
        and t.phase in ('prepared','dispatching','accepted')));
$$;

-- 464's body plus the tool-run check.
create or replace function internal.require_server_operator(p_action text) returns void
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_identity();
  if coalesce(internal.claim_text('tm8.auth_kind'), '') not in ('browser', 'cli') then
    raise exception 'only a person can %, not an agent', p_action using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  -- 465: a tool run holds the token of the person who ran it, and anyone in the space may have written the tool.
  if exists (select 1 from public.work_sessions ws
              where ws.entity_id = nullif(internal.claim_text('tm8.work_session_id'), '')::uuid and ws.session_kind = 'tool') then
    raise exception 'only a person can %, not a tool run', p_action using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  if not exists (
    select 1 from public.accounts a
     where a.identity_id = internal.identity_id()
       and a.status = 'active'
       and (a.is_node_admin or a.is_owner)
  ) then
    raise exception 'only a server admin can %', p_action using errcode = '42501',
      detail = jsonb_build_object('reason', 'server_admin_required')::text;
  end if;
end
$$;

reset role;
