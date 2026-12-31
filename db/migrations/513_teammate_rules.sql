-- =============================================================================
-- 513 -- A teammate's rules: who may change its memories, and which tools are off
--
-- Both rules live on the teammate, in the settings it already has:
--
--   capabilities.memory.rule       'self'   an agent may change its memories (what
--                                           an unset rule means, as before)
--                                  'ask'    an agent's new memory waits as a
--                                           suggestion that a person keeps or drops
--                                  'owner'  only a person changes its memories
--   capabilities.launch.toolsOff   the tools a launch leaves out: 'edit', 'web',
--                                  'helpers' (packages/contract/src/teammate-rules.ts)
--
-- The memory rule is held HERE, on the tables, so the CLI, the MCP tools and
-- every RPC meet the same answer. It binds agents only: a caller whose claims say
-- it is an agent's session, a chat's agent or a tool run. A person is never asked.
--
-- A SUGGESTION IS AN EDGE OF ITS OWN TYPE, `may_remember`. Every reader of a
-- working set follows `remembers`, so a suggestion cannot reach a prompt through
-- a reader that forgot to look for a pending mark. Keeping one is writing the
-- `remembers` edge, which takes the suggestion away in the same statement;
-- dropping one is deleting the edge.
-- =============================================================================

set role tm8_graph_owner;

insert into public.edge_types(type, src_kinds, dst_kinds, description, acyclic, append_only, props_schema)
values ('may_remember', array['team_member'], array['memory'],
        'Suggested memory: an agent thinks this teammate should remember that. It reaches no session until a person keeps it.',
        false, false,
        '{"type":"object","properties":{"note":{"type":["string","null"]}},"additionalProperties":false}'::jsonb);

-- -----------------------------------------------------------------------------
-- 1. Who is asking, and what the teammate's rule says.
-- -----------------------------------------------------------------------------
create function internal.caller_is_agent() returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select internal.claim_text('tm8.work_session_id') is not null
      or coalesce(internal.claim_text('tm8.auth_kind'), '') in ('agent', 'agent_runtime')
$$;
revoke all on function internal.caller_is_agent() from public;
comment on function internal.caller_is_agent() is
  '513: true for an agent''s session, a chat''s agent and a tool run; false for a person and for the server itself.';

create function internal.memory_rule(p_team_member_id uuid) returns text
language sql stable security definer set search_path = public, internal, pg_temp as $$
  select coalesce((select tm.capabilities #>> '{memory,rule}'
                     from public.team_members tm where tm.entity_id = p_team_member_id), 'self')
$$;
revoke all on function internal.memory_rule(uuid) from public;

create function internal.refuse_memory_change(p_team_member_id uuid) returns void
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  who text;
  rule text := internal.memory_rule(p_team_member_id);
begin
  select name into who from public.team_members where entity_id = p_team_member_id;
  raise exception 'only a person changes what % remembers', who
    using errcode = '42501',
          detail = jsonb_build_object('reason', 'memory_rule', 'rule', rule, 'teamMemberId', p_team_member_id)::text,
          hint = case rule
            when 'ask' then format('suggest a new memory instead: tm8 edge create %s remembers <memory-id>. It waits for a person to keep it.', p_team_member_id)
            else 'say in your reply what should change, and leave the memory as it is' end;
end
$$;
revoke all on function internal.refuse_memory_change(uuid) from public;

-- -----------------------------------------------------------------------------
-- 2. The working set. Named to fire before every other BEFORE trigger on edges,
--    so the validators judge the row that is really written.
-- -----------------------------------------------------------------------------
create function internal.edges_memory_rule() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  row_ public.edges := case tg_op when 'DELETE' then old else new end;
  rule text;
begin
  -- A cascade from a deleted teammate or memory is not a change of the set.
  if not internal.caller_is_agent() or (tg_op = 'DELETE' and pg_trigger_depth() > 1) then
    return row_;
  end if;
  rule := internal.memory_rule(row_.src_id);
  if rule = 'self' or not exists (
       select 1 from public.entities e where e.id = row_.src_id and e.kind = 'team_member') then
    return row_;
  end if;
  if tg_op = 'DELETE' then
    -- An agent may take a suggestion back; what is remembered stays.
    if old.type = 'remembers' then perform internal.refuse_memory_change(old.src_id); end if;
    return old;
  end if;
  -- Writing a link that is already there changes nothing.
  if exists (select 1 from public.edges g
              where g.src_id = new.src_id and g.dst_id = new.dst_id and g.type = 'remembers') then
    return new;
  end if;
  if rule = 'owner' then perform internal.refuse_memory_change(new.src_id); end if;
  new.type := 'may_remember';
  return new;
end
$$;
revoke all on function internal.edges_memory_rule() from public;

create trigger edges_a_memory_rule before insert on public.edges
for each row when (new.type in ('remembers', 'may_remember'))
execute function internal.edges_memory_rule();

create trigger edges_a_memory_rule_delete before delete on public.edges
for each row when (old.type = 'remembers')
execute function internal.edges_memory_rule();

-- An edge's type is what it means. Nothing turns a suggestion into a memory by
-- editing the row.
create function internal.edges_memory_rule_retype() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  if internal.caller_is_agent() then
    raise exception 'a remembered link is made or removed, never rewritten' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function internal.edges_memory_rule_retype() from public;
create trigger edges_a_memory_rule_retype before update of type, src_id, dst_id on public.edges
for each row when ((old.type in ('remembers', 'may_remember') or new.type in ('remembers', 'may_remember'))
                   and (old.type, old.src_id, old.dst_id) is distinct from (new.type, new.src_id, new.dst_id))
execute function internal.edges_memory_rule_retype();

-- -----------------------------------------------------------------------------
-- 3. The suggestion's life: the owner is told once per teammate, keeping it (or
--    remembering that memory by any other road) ends it.
-- -----------------------------------------------------------------------------
create function internal.edges_memory_suggested() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  mate public.team_members;
  raised record;
begin
  if tg_op = 'INSERT' and new.type = 'remembers' then
    delete from public.edges where src_id = new.src_id and dst_id = new.dst_id and type = 'may_remember';
    return null;
  end if;
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.edges where src_id = old.src_id and type = 'may_remember') then
      perform internal.clear_attention_signal(old.space_id, 'memory_suggested:' || old.src_id, old.src_id);
    end if;
    return null;
  end if;
  select * into mate from public.team_members where entity_id = new.src_id;
  select * into raised from internal.raise_attention_signal(
    new.space_id, new.src_id, 'memory_suggested:' || new.src_id,
    mate.name || ' has a memory to keep or drop', 'normal', 'decide', new.created_by);
  if raised.created then
    update public.attention_requests set assignee_id = mate.owner_member_id
     where id = raised.request_id and assignee_id is null;
  end if;
  return null;
end
$$;
revoke all on function internal.edges_memory_suggested() from public;

create trigger edges_memory_suggested after insert on public.edges
for each row when (new.type in ('remembers', 'may_remember'))
execute function internal.edges_memory_suggested();
create trigger edges_memory_suggested_gone after delete on public.edges
for each row when (old.type = 'may_remember')
execute function internal.edges_memory_suggested();

-- -----------------------------------------------------------------------------
-- 4. The memories themselves. Rewording, replacing or deleting one that a guarded
--    teammate remembers changes what it knows just as surely as its links do.
-- -----------------------------------------------------------------------------
create function internal.guard_held_memory(p_memory_id uuid) returns void
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  holder uuid;
begin
  if not internal.caller_is_agent() then return; end if;
  select g.src_id into holder
    from public.edges g
    join public.entities e on e.id = g.src_id and e.kind = 'team_member' and e.deleted_at is null
   where g.dst_id = p_memory_id and g.type = 'remembers' and internal.memory_rule(g.src_id) <> 'self'
   order by g.src_id limit 1;
  if holder is not null then perform internal.refuse_memory_change(holder); end if;
end
$$;
revoke all on function internal.guard_held_memory(uuid) from public;

create function internal.held_memory_guard() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if tg_table_name = 'memories' then perform internal.guard_held_memory(new.entity_id);
  elsif tg_table_name = 'entities' then perform internal.guard_held_memory(new.id);
  else perform internal.guard_held_memory(new.dst_id); end if;
  return new;
end
$$;
revoke all on function internal.held_memory_guard() from public;

create trigger memories_held_guard before update on public.memories
for each row when ((old.statement, old.mechanism, old.subject_scope, old.does_not_establish, old.measured_at)
                   is distinct from (new.statement, new.mechanism, new.subject_scope, new.does_not_establish, new.measured_at))
execute function internal.held_memory_guard();
create trigger entities_held_memory_guard before update of deleted_at on public.entities
for each row when (new.kind = 'memory' and old.deleted_at is null and new.deleted_at is not null)
execute function internal.held_memory_guard();
create trigger edges_a_held_memory_guard before insert on public.edges
for each row when (new.type = 'supersedes')
execute function internal.held_memory_guard();

-- -----------------------------------------------------------------------------
-- 5. The rules themselves: known words only, and never set by an agent. An agent
--    runs as its owner's member, so update_team_member's owner check alone would
--    let it lift its own rules.
-- -----------------------------------------------------------------------------
create function internal.guard_teammate_rules() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  before jsonb := case tg_op when 'UPDATE' then old.capabilities end;
  rule jsonb := new.capabilities #> '{memory,rule}';
  tools_off jsonb := new.capabilities #> '{launch,toolsOff}';
begin
  if (before #> '{memory,rule}') is not distinct from rule
     and (before #> '{launch,toolsOff}') is not distinct from tools_off then
    return new;
  end if;
  if tg_op = 'UPDATE' and internal.caller_is_agent() then
    raise exception 'only a person changes a teammate''s rules' using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  if rule is not null and rule not in ('"self"', '"ask"', '"owner"') then
    raise exception 'capabilities.memory.rule must be self, ask or owner' using errcode = '22023';
  end if;
  if tools_off is not null and (jsonb_typeof(tools_off) <> 'array'
       or not tools_off <@ '["edit", "web", "helpers"]'::jsonb) then
    raise exception 'capabilities.launch.toolsOff may list only edit, web and helpers' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function internal.guard_teammate_rules() from public;
create trigger team_members_rules_guard before insert or update of capabilities on public.team_members
for each row execute function internal.guard_teammate_rules();

-- -----------------------------------------------------------------------------
-- 6. The activity line names the link that was written. 129's body with one
--    change: the type is read off the row, because a rule may have made the
--    `remembers` an agent asked for a `may_remember`.
-- -----------------------------------------------------------------------------
create or replace function public.write_edge(
  p_src_id uuid, p_dst_id uuid, p_type text, p_props jsonb default '{}'::jsonb,
  p_actor_id uuid default null, p_client_mutation_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  replay jsonb;
  src public.entities;
  dst public.entities;
  actor uuid;
  edge_id uuid;
  activity_id uuid;
  project_resource uuid;
begin
  replay := internal.ledger_replay(p_client_mutation_id, 'edges.create');
  if replay is not null then return replay; end if;
  if coalesce(p_props, '{}'::jsonb) ? 'origin' then
    raise exception 'edge props.origin is Server-owned' using errcode = '42501';
  end if;
  -- `in_project` has a stricter lock order than generic graph writes. Resolve
  -- the projection mapping even when the envelope was concurrently hidden,
  -- lock ProjectResource first, and keep every unlink race on the frozen
  -- project_not_linked path instead of degrading to a generic not_found.
  if p_type = 'in_project' then
    select project_id into project_resource
      from public.project_projection_details where entity_id = p_dst_id;
    if project_resource is null then
      raise exception 'Project projection has no resource mapping'
        using errcode = '23514', detail = 'project_not_linked';
    end if;
    perform 1 from public.projects where id = project_resource for update;
    select * into dst from public.entities where id = p_dst_id and deleted_at is null;
    if dst.id is null then
      raise exception 'Project is not actively linked to this Space'
        using errcode = '23514', detail = 'project_not_linked';
    end if;
  else
    dst := internal.live_entity(p_dst_id);
  end if;
  src := internal.live_entity(p_src_id);
  if src.space_id <> dst.space_id then
    raise exception 'edge endpoints must be in the same space' using errcode = '23514';
  end if;
  perform internal.require_space_member(src.space_id);
  actor := internal.resolve_actor(p_actor_id, src.space_id);
  perform internal.bind_actor(actor);

  insert into public.edges(space_id, src_id, dst_id, type, props, created_by)
  values (src.space_id, p_src_id, p_dst_id, p_type, coalesce(p_props, '{}'::jsonb), actor)
  on conflict (src_id, dst_id, type) do update
    set props = excluded.props
      || case when public.edges.props ? 'origin'
           then jsonb_build_object('origin', public.edges.props -> 'origin')
           else '{}'::jsonb end,
        updated_at = now(),
        -- 129: the attempted insert has already been stamped by the BEFORE
        -- trigger, so EXCLUDED holds the currently acting member/persona.
        assigned_by = excluded.assigned_by,
        assigned_at = excluded.assigned_at
  returning id into edge_id;

  activity_id := internal.record_activity(
    src.space_id, p_src_id, actor, 'linked', edge_id,
    jsonb_build_object('type', (select g.type from public.edges g where g.id = edge_id), 'dstId', p_dst_id));
  if coalesce((select t.append_only from public.edge_types t where t.type = p_type), false) then
    return internal.ledger_record(
      p_client_mutation_id,
      'edges.create',
      internal.command_result(null, edge_id, activity_id, array[p_src_id, p_dst_id]));
  end if;
  return internal.ledger_record(
    p_client_mutation_id,
    'edges.create',
    internal.command_result(
      null, edge_id, activity_id, array[p_src_id, p_dst_id],
      internal.issue_undo_token(
        src.space_id, actor, 'Undo link', 'edges.delete',
        jsonb_build_object('edgeId', edge_id))));
end
$$;

revoke all on function public.write_edge(uuid, uuid, text, jsonb, uuid, text) from public;
grant execute on function public.write_edge(uuid, uuid, text, jsonb, uuid, text) to tm8_app;

reset role;
