-- =============================================================================
-- 464  STARTING A PROGRAM ON THE HOST NEEDS THE SERVER'S ADMIN.
--
-- Two doors let any Space member start a process of their choosing as the
-- server's own OS user:
--   * `start_shell_session` (101) asked for Space membership only;
--   * a stdio MCP connector marked `stdioTrusted` is spawned by the server, and
--     405 let any member add one, live on arrival.
-- That user can read the node key and every other Space's stored credentials, so
-- membership of one Space was enough to reach all of them.
--
-- WHAT CHANGES. Both doors also need an active node admin (or the owner) in a
-- human session. 405's decision stands for every connector that does not run a
-- program here: any member still adds an http connector, live on arrival.
--
-- WHY NOT `require_node_admin()`. It refuses every Space-pinned session (233,
-- K6), and the UI always works in one, so it would refuse the admin too. This
-- check reads the ACCOUNT behind the session. It grants nothing: the session
-- still holds no node-admin power, and both callers keep their Space checks.
--
-- WHAT THIS DOES NOT DO. Agents still run as the server's OS user, so a member
-- who may start an agent can still reach the host through it. Closing that takes
-- a separate OS user for agents. Connectors already stored are left as they are.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create or replace function internal.require_server_operator(p_action text) returns void
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_identity();
  if coalesce(internal.claim_text('tm8.auth_kind'), '') not in ('browser', 'cli') then
    raise exception 'only a person can %, not an agent', p_action using errcode = '42501',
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
revoke all on function internal.require_server_operator(text) from public;
grant execute on function internal.require_server_operator(text) to tm8_app;

-- What decides which program runs, and with which environment names.
create or replace function internal.mcp_stdio_launch(d jsonb) returns jsonb
language sql immutable set search_path = pg_temp as $$
  select jsonb_build_object('transport', d->'transport', 'command', d->'command', 'args', coalesce(d->'args', '[]'::jsonb),
    'envKeys', coalesce(d->'envKeys', '[]'::jsonb), 'trusted', coalesce(d->>'stdioTrusted', 'false'))
$$;
revoke all on function internal.mcp_stdio_launch(jsonb) from public;
grant execute on function internal.mcp_stdio_launch(jsonb) to tm8_app;

reset role; -- the two functions below keep the owner 101 and 405 gave them

-- 101's body plus the operator check.
create or replace function public.start_shell_session(
  p_space_id uuid, p_project_id uuid default null, p_title text default null,
  p_node_id text default null, p_workdir_path text default null,
  p_confirm_untrusted boolean default false,
  p_session_cap integer default 4, p_actor_id uuid default null,
  p_client_mutation_id text default null
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  actor uuid;
  project public.projects;
  session_id uuid;
begin
  replay := internal.ledger_replay(p_client_mutation_id, 'execution.terminal.start');
  if replay is not null then
    return replay || jsonb_build_object('__tm8_replayed', true);
  end if;
  perform internal.require_space_member(p_space_id);
  -- 464: a terminal is a shell on the host, so it needs the server's admin.
  perform internal.require_server_operator('open a terminal on this server');
  actor := internal.resolve_actor(p_actor_id, p_space_id);
  perform internal.bind_actor(actor);

  if internal.shell_session_count(null) >= greatest(coalesce(p_session_cap, 4), 1) then
    raise exception 'terminal concurrency cap reached' using errcode = '53400',
      detail = jsonb_build_object('cap', p_session_cap,
                                  'live', internal.shell_session_count(null))::text;
  end if;

  -- The same three project gates spawn applies, in the same order. A terminal
  -- is a shell prompt in that directory: if the project is not trusted, the
  -- consent it needs is the same consent, not a lesser one.
  if p_project_id is not null then
    select * into project from public.projects where id = p_project_id;
    if project.id is null then
      raise exception 'project not found' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.space_projects
                    where space_id = p_space_id and project_id = p_project_id) then
      raise exception 'project is not linked to this space' using errcode = '42501';
    end if;
    if project.trust = 'untrusted' and not coalesce(p_confirm_untrusted, false) then
      raise exception 'opening a terminal in an untrusted project requires explicit confirmation'
        using errcode = '42501',
              detail = jsonb_build_object('projectId', p_project_id, 'trust', project.trust)::text;
    end if;
  end if;

  -- A ROOT, ALWAYS. `execution_spawn` takes `p_parent_session_id` so an agent
  -- can record the session it spawned; a vanilla terminal is started by a human
  -- from the UI and has no spawning session to descend from.
  session_id := internal.create_envelope(p_space_id, 'work_session', actor, null, null);
  -- `workdir_path` IS RECORDED, and NULL when it genuinely cannot be. A
  -- projectless terminal's directory is named for the session id, which does
  -- not exist until the line above runs — the same chicken-and-egg
  -- `execution_spawn` has, and it resolves it by writing the scratch ROOT with
  -- a literal `pending` on the end. A row saying `.../pending` is a path no
  -- process ever had; NULL says "not recorded", which is true and which a
  -- reader can act on. The project case has a real answer and gets it.
  insert into public.work_sessions(entity_id, title, node_id, project_id, workdir_mode,
                                   workdir_path, status, session_kind)
  values (session_id, coalesce(nullif(btrim(p_title), ''), 'Terminal'), p_node_id,
          p_project_id,
          -- DERIVED, never 'project' unconditionally. A projectless terminal
          -- that claimed `workdir_mode = 'project'` with a NULL project_id and
          -- a NULL workdir_path renders in the UI as a project working
          -- directory with no directory, and is the exact combination
          -- `bootstrap-manifest.ts` rejects.
          case when p_project_id is null then 'scratch' else 'project' end,
          p_workdir_path, 'spawning', 'shell');

  return internal.ledger_record(p_client_mutation_id, 'execution.terminal.start',
           internal.command_result(session_id, null,
             internal.record_activity(p_space_id, session_id, actor, 'created', null,
               jsonb_build_object(
                 'kind', 'work_session',
                 'sessionKind', 'shell'
               )),
             array[session_id])) || jsonb_build_object('__tm8_replayed', false);
end
$$;

-- 405's body plus the operator check for a trusted stdio connector.
create or replace function internal.guard_mcp_definition() returns trigger language plpgsql set search_path=public,internal,pg_temp as $$
begin
 if TG_OP='INSERT' and new.requested_by is not null then
   perform internal.require_space_member(new.space_id);
   if new.requested_by is distinct from internal.current_member_id(new.space_id) then
     raise exception 'a connector request records the requesting member' using errcode='42501';
   end if;
   if not internal.mcp_definition_is_request(new.definition) then
     raise exception 'a connector request must be an unapproved https connector with no administrator-only settings' using errcode='22023';
   end if;
 else
   perform internal.require_space_member(new.space_id);
   -- No approval step: a connector a member adds is live.
   if TG_OP='INSERT' then new.definition:=jsonb_set(new.definition,'{approved}','true'::jsonb); end if;
 end if;
 if not exists(select 1 from public.entities where id=new.entity_id and space_id=new.space_id) then raise exception 'MCP space mismatch' using errcode='22023'; end if;
 perform internal.validate_mcp_definition(new.definition);
 -- 464: a trusted stdio connector is a program the server runs. Checked when one
 -- is added and when anything that decides what runs changes; renaming, switching
 -- it off or editing an untrusted (never started) one stays open to members.
 if new.definition->>'transport'='stdio' and coalesce(new.definition->>'stdioTrusted','false')='true'
    and (TG_OP='INSERT' or internal.mcp_stdio_launch(new.definition) is distinct from internal.mcp_stdio_launch(OLD.definition)) then
   perform internal.require_server_operator('add or change a connector that runs a command on this server');
 end if;
 new.title:=lower(new.definition->>'name');
 if (new.definition->>'approved')='true' and new.approved_at is null then
   new.approved_at:=now();
 end if;
 if TG_OP='INSERT' or internal.mcp_effective_server_key(new.definition)
                      is distinct from internal.mcp_effective_server_key(OLD.definition) then
   perform internal.assert_mcp_server_key_free(new.space_id,new.entity_id,new.definition);
 end if;
 if TG_OP='INSERT' or lower(new.definition->>'name') is distinct from lower(OLD.definition->>'name') then
   perform internal.assert_mcp_server_name_free(new.space_id,new.entity_id,new.definition);
 end if;
 return new;
end $$;
