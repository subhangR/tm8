-- Grok uses the existing member API-key store and credential login sessions.
set role tm8_graph_owner;

create or replace function internal.is_credential_provider(p_provider text)
returns boolean
language sql immutable parallel safe as $$
  select coalesce(p_provider in ('anthropic', 'openai', 'github', 'gemini', 'hermes', 'cursor', 'kimi', 'groq', 'grok'), false)
$$;

alter table public.account_agent_credentials
  drop constraint account_agent_credentials_provider_check,
  add constraint account_agent_credentials_provider_check
    check (provider in ('anthropic', 'openai', 'gemini', 'hermes', 'cursor', 'kimi', 'groq', 'grok'));

alter table public.credential_sessions
  drop constraint credential_sessions_provider_check,
  add constraint credential_sessions_provider_check
    check (provider in ('anthropic', 'openai', 'github', 'gemini', 'hermes', 'cursor', 'kimi', 'groq', 'grok'));

-- Admit Grok in the existing revisioned chat credential intent.
create or replace function public.set_chat_configuration(p_chat_id uuid,p_expected_revision bigint,
  p_resolved_target jsonb,p_mutation_id text) returns jsonb
language plpgsql security definer set search_path=public,internal,pg_temp as $$
declare chat public.chats; replay jsonb; result jsonb; request_hash text;
  intent jsonb := p_resolved_target->'credentialIntent'; entry record;
begin
  perform internal.require_identity();
  perform internal.require_human_auth_kind();
  if p_mutation_id is null or btrim(p_mutation_id)='' then
    raise exception 'clientMutationId is required' using errcode='22023';
  end if;
  request_hash := internal.w2_sha256(jsonb_build_object('chatId',p_chat_id,
    'identityId',internal.identity_id(),'expectedRevision',p_expected_revision,'target',p_resolved_target));
  replay := internal.ledger_replay(p_mutation_id,'chat.configuration.set');
  if replay is not null then
    if replay->>'_requestHash' is distinct from request_hash then
      raise exception 'configuration mutation replay mismatch' using errcode='23514';
    end if;
    return replay;
  end if;
  select c.* into chat from public.chats c join public.entities e on e.id=c.entity_id
    where c.entity_id=p_chat_id and e.deleted_at is null for update of c;
  if chat.entity_id is null or chat.configured_by_identity_id<>internal.identity_id()
     or (nullif(current_setting('tm8.session_space_id',true),'')::uuid is not null
       and chat.space_id<>nullif(current_setting('tm8.session_space_id',true),'')::uuid) then
    raise exception 'chat not found for this identity' using errcode='P0002';
  end if;
  perform internal.require_space_member(chat.space_id);
  if p_expected_revision is distinct from chat.config_revision then
    raise exception 'chat configuration revision conflict' using errcode='40001',
      detail=jsonb_build_object('currentVersion',chat.config_revision)::text;
  end if;
  if coalesce(jsonb_typeof(p_resolved_target),'null')<>'object'
     or exists(select 1 from jsonb_object_keys(p_resolved_target) k where k not in
       ('model','provider','agentTool','reasoningEffort','credentialIntent','credentialSelection'))
     or coalesce(btrim(p_resolved_target->>'model'),'')=''
     or coalesce(btrim(p_resolved_target->>'provider'),'')=''
     or coalesce(p_resolved_target->>'agentTool','') not in ('claude-code','codex')
     or (p_resolved_target->'reasoningEffort' is not null
       and (jsonb_typeof(p_resolved_target->'reasoningEffort') not in ('string','null')
         or (jsonb_typeof(p_resolved_target->'reasoningEffort')='string' and p_resolved_target->>'reasoningEffort' not in ('low','medium','high','xhigh','max','ultra')))) then
    raise exception 'invalid resolved chat configuration' using errcode='22023';
  end if;
  perform internal.chat_validate_selection(p_resolved_target->'credentialSelection');
  if intent is null or jsonb_typeof(intent)<>'object'
    or exists(select 1 from jsonb_object_keys(intent) k where k not in ('defaultChoice','byProvider'))
    or coalesce(jsonb_typeof(intent->'byProvider'),'null')<>'object' then
    raise exception 'invalid chat credential intent' using errcode='22023';
  end if;
  perform internal.chat_validate_selection(intent->'defaultChoice');
  if intent->'defaultChoice' ? 'credentialId' then
    raise exception 'default credential choice cannot be pinned' using errcode='22023';
  end if;
  for entry in select key,value from jsonb_each(intent->'byProvider') loop
    if entry.key not in ('anthropic','openai','kimi','groq','grok') then
      raise exception 'invalid credential provider key' using errcode='22023';
    end if;
    perform internal.chat_validate_selection(entry.value);
  end loop;
  update public.chats set model=p_resolved_target->>'model',provider=p_resolved_target->>'provider',
    agent_tool=p_resolved_target->>'agentTool',reasoning_effort=p_resolved_target->>'reasoningEffort',
    credential_intent=intent,credential_selection=p_resolved_target->'credentialSelection',
    config_revision=config_revision+1 where entity_id=p_chat_id returning * into chat;
  result := p_resolved_target || jsonb_build_object('chatId',p_chat_id,
    'configRevision',chat.config_revision,'appliesAt','next_claim','_requestHash',request_hash);
  return internal.ledger_record(p_mutation_id,'chat.configuration.set',result);
end $$;

-- Keep the older SQL entry points consistent with the credential intent used by chat.
create or replace function public.set_chat_model(p_chat_id uuid,p_model text,p_provider text,p_agent_tool text)
returns jsonb language plpgsql security definer set search_path=public,internal,pg_temp as $$
declare c public.chats; provider_key text:=case when p_provider='moonshot' then 'kimi' else p_provider end; selection jsonb; result jsonb;
begin
  perform internal.require_identity();
  select * into c from public.chats where entity_id=p_chat_id for update;
  if c.entity_id is null or c.configured_by_identity_id<>internal.identity_id()
    or (nullif(current_setting('tm8.session_space_id',true),'')::uuid is not null
      and c.space_id<>nullif(current_setting('tm8.session_space_id',true),'')::uuid) then
    raise exception 'chat not found for this identity' using errcode='P0002';
  end if;
  selection:=coalesce(c.credential_intent->'byProvider'->provider_key,
    case when provider_key in ('anthropic','openai') then c.credential_intent->'defaultChoice'
      else '{"source":"auto"}'::jsonb end);
  result:=public.set_chat_configuration(p_chat_id,c.config_revision,jsonb_build_object(
    'model',p_model,'provider',p_provider,'agentTool',p_agent_tool,'reasoningEffort',null,
    'credentialIntent',c.credential_intent,'credentialSelection',selection),internal.new_id()::text);
  return jsonb_build_object('chatId',p_chat_id,'model',p_model,'provider',p_provider,'agentTool',p_agent_tool,
    'updatedAt',(select updated_at from public.chats where entity_id=p_chat_id));
end $$;
create or replace function public.set_chat_credentials(p_chat_id uuid,p_selection jsonb)
returns jsonb language plpgsql security definer set search_path=public,internal,pg_temp as $$
declare c public.chats; provider_key text; intent jsonb; result jsonb;
begin
  perform internal.require_identity();
  select * into c from public.chats where entity_id=p_chat_id for update;
  if c.entity_id is null or c.configured_by_identity_id<>internal.identity_id()
    or (nullif(current_setting('tm8.session_space_id',true),'')::uuid is not null
      and c.space_id<>nullif(current_setting('tm8.session_space_id',true),'')::uuid) then
    raise exception 'chat not found for this identity' using errcode='P0002';
  end if;
  provider_key:=case when c.provider='moonshot' then 'kimi' else c.provider end;
  intent:=jsonb_set(c.credential_intent,array['byProvider',provider_key],p_selection);
  if provider_key in ('anthropic','openai') and not (p_selection ? 'credentialId') then
    intent:=jsonb_set(intent,'{defaultChoice}',p_selection);
  end if;
  result:=public.set_chat_configuration(p_chat_id,c.config_revision,jsonb_build_object('model',c.model,'provider',c.provider,
    'agentTool',c.agent_tool,'reasoningEffort',c.reasoning_effort,'credentialIntent',intent,'credentialSelection',p_selection),internal.new_id()::text);
  return jsonb_build_object('chatId',p_chat_id,'credentialSelection',p_selection);
end $$;

reset role;
