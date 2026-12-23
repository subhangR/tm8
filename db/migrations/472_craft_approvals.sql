-- =============================================================================
-- 472  A PERSON APPROVES A PRODUCT'S PAGES, BY VERSION.
--
-- Three approvals: the prototype, the full design, the start of the build. Each
-- covers pages by their role (470) and needs the one before it. An answer is a
-- row: approved or changes asked, the pages with their versions, who, when, a
-- note. Rows are only added.
--
-- A YES IS ABOUT WHAT THE PERSON READ, not about a version number. The answer
-- names the versions, for people, and keeps a print of what each page said
-- (`craft_page_print`). Only when a page has moved on from that version is it
-- printed again and compared. A label, another place in the tree, a new layout
-- or the ids a Run writes into the plan move the version and change nothing.
--
-- THE STATE IS WORKED OUT, NEVER STORED. `craft_approval_states` asks which
-- pages of the last answer say something else now. One that does, or another
-- page in its role, and the yes no longer counts. `craftApprovals` in the
-- contract is the same rule with its words. This one holds the door; one test
-- keeps the two equal.
--
-- ONLY A PERSON ANSWERS. 083's check, and not a tool run: it holds the token of
-- the person who ran it, and anyone in the space may have written the tool
-- (465). The answer is the caller's own. There is no actor argument.
--
-- WHAT THE PERSON SAW IS WHAT IS RECORDED. The caller names the pages and the
-- versions on their screen. If one has moved since, the answer is refused.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. The answers.
-- -----------------------------------------------------------------------------
create table public.craft_approvals (
  id         uuid primary key default internal.new_id(),
  craft_id   uuid not null references public.product_crafts(craft_id) on delete cascade,
  approval   smallint not null check (approval between 1 and 3),
  decision   text not null check (decision in ('approved', 'changes_asked')),
  -- [{role, entityId, version, print}], in role order.
  pages      jsonb not null check (jsonb_typeof(pages) = 'array' and pages <> '[]'::jsonb),
  note       text check (char_length(note) between 1 and 4000),
  decided_by uuid not null references public.entities(id),
  -- Not now(): two answers are in the order each held the craft, not the order they began in.
  decided_at timestamptz not null default clock_timestamp(),
  constraint craft_approvals_changes_say_what check (decision = 'approved' or note is not null)
);
create index craft_approvals_last_idx on public.craft_approvals(craft_id, approval, decided_at desc, id desc);

-- 055 §5's pair: a delete is refused unless it is the craft's own cascade.
create function internal.craft_approvals_append_only() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  raise exception 'an answer to an approval is never edited or removed' using errcode = '42501';
end
$$;
create trigger craft_approvals_no_update before update on public.craft_approvals
for each row execute function internal.craft_approvals_append_only();
create trigger craft_approvals_no_delete before delete on public.craft_approvals
for each row when (pg_trigger_depth() = 0) execute function internal.craft_approvals_append_only();

alter table public.craft_approvals enable row level security;

-- 218 §4's shape: readable when the craft is.
create policy craft_approvals_select on public.craft_approvals for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = craft_approvals.craft_id and readable_entity.deleted_at is null offset 0)));

grant select on public.craft_approvals to tm8_app;

comment on table public.craft_approvals is
  '472: what a person answered to a product craft''s approvals, and about which page versions. Only added, by record_craft_approval.';

-- -----------------------------------------------------------------------------
-- 2. The facts: a product's pages by role, what they say, and the last answers.
-- -----------------------------------------------------------------------------

-- A page nothing is written on has no version to approve. An artifact always has
-- files, and a file its bytes until they are purged (095).
create function internal.craft_page_written(p_entity_id uuid, p_kind text) returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select case p_kind
    when 'doc' then exists (select 1 from public.documents d where d.entity_id = p_entity_id and d.body ~ '\S')
    when 'graph' then exists (select 1 from public.graphs g where g.entity_id = p_entity_id and (g.nodes <> '[]'::jsonb or g.source ~ '\S'))
    when 'drawing' then exists (select 1 from public.drawings d where d.entity_id = p_entity_id and d.elements <> '[]'::jsonb)
    when 'file' then exists (select 1 from public.files f where f.entity_id = p_entity_id and f.purged_at is null)
    else true
  end
$$;

-- What a person reads on a page: its title and what is on it, and nothing else.
-- Left out, so not a change: labels and the place in the tree, a graph's layout
-- and the order of its lists, how a drawing is shown and how often it was saved.
-- A node, an edge and an element are taken whole but for what is named here, so
-- a member that nobody thought of counts.
create function internal.craft_page_content(p_entity_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select case e.kind
    when 'doc' then (
      select jsonb_build_array(d.title, d.format, d.body) from public.documents d where d.entity_id = e.id)
    when 'graph' then (
      select jsonb_build_array(g.title, g.graph_type, g.source,
        (select jsonb_agg(node order by node) from (
          -- A node with a spec says what is to be made. A Run adds the id of what
          -- it made (`ref`), and that is not a change. A node without a spec is
          -- the thing it points at. The key is `graphNodeKey` in the contract;
          -- nodes that share one are told apart by their order.
          select jsonb_build_array(key, row_number() over (partition by key order by at),
                   n - 'id' - 'key' - case when jsonb_typeof(n -> 'spec') = 'object' then array['ref', 'entityId'] else '{}'::text[] end) as node
            from (select n, at, case when jsonb_typeof(n -> 'spec') = 'object' then coalesce(n ->> 'key', n ->> 'id', '#' || (at - 1))
                                     else coalesce(n ->> 'key', n ->> 'id', n ->> 'ref', n ->> 'entityId') end as key
                    from jsonb_array_elements(g.nodes) with ordinality as list(n, at)) keyed) nodes),
        (select jsonb_agg(edge order by edge) from jsonb_array_elements(g.edges) edge))
        from public.graphs g where g.entity_id = e.id)
    when 'drawing' then (
      select jsonb_build_array(d.title, d.format, d.files,
        (select jsonb_agg(x - 'version' - 'versionNonce' - 'updated' order by at) from jsonb_array_elements(d.elements) with ordinality as list(x, at)))
        from public.drawings d where d.entity_id = e.id)
    when 'artifact' then (
      -- The hash of the manifest is the bundle's whole identity: every path, type and content.
      select jsonb_build_array(a.name, r.manifest_sha256)
        from public.artifacts a join public.artifact_bundle_revisions r on r.id = a.current_revision_id where a.entity_id = e.id)
    when 'file' then (
      select jsonb_build_array(f.name, f.mime_type, f.checksum_sha256, f.size_bytes) from public.files f where f.entity_id = e.id)
  end from public.entities e where e.id = p_entity_id
$$;

create function internal.craft_page_print(p_entity_id uuid) returns text
language sql stable set search_path = public, internal, pg_temp as $$
  select encode(sha256(convert_to(internal.craft_page_content(p_entity_id)::text, 'UTF8')), 'hex')
$$;

-- [{role, entityId, version}] in role order; the version is null while nothing is written.
create function internal.craft_role_pages(p_craft_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('role', c.props ->> 'pageRole', 'entityId', page.id,
           'version', case when internal.craft_page_written(page.id, page.kind) then page.version end)
           order by internal.craft_role_order(c.props ->> 'pageRole')), '[]'::jsonb)
    from public.edges c
    join public.entities page on page.id = c.dst_id and page.deleted_at is null
   where c.src_id = p_craft_id and c.type = 'contains' and c.props ? 'pageRole'
$$;

-- The roles of an answer's pages that no longer say what they said: taken out,
-- another page, emptied, or changed. A page still at that version is not read.
create function internal.craft_pages_moved(p_answered jsonb, p_now jsonb) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(jsonb_agg(was.role order by internal.craft_role_order(was.role)), '[]'::jsonb)
    from jsonb_to_recordset(p_answered) as was(role text, "entityId" uuid, version integer, print text)
    left join jsonb_to_recordset(p_now) as page(role text, "entityId" uuid, version integer) on page.role = was.role
   where case when page."entityId" is distinct from was."entityId" or page.version is null then true
              when page.version = was.version then false
              else internal.craft_page_print(page."entityId") is distinct from was.print end
$$;

-- The contract's CraftProductState of a product craft.
create function internal.craft_product(p_craft_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object('pages', here.pages, 'approvals', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'approval', a.approval, 'decision', a.decision,
               'pages', (select jsonb_agg(p - 'print' order by at) from jsonb_array_elements(a.pages) with ordinality as list(p, at)),
               'moved', internal.craft_pages_moved(a.pages, here.pages), 'note', a.note,
               'by', jsonb_build_object('id', a.decided_by, 'displayName', coalesce(m.display_name, who.display_name, '')),
               'at', to_char(a.decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by a.approval)
        from (select distinct on (approval) * from public.craft_approvals
               where craft_id = p_craft_id order by approval, decided_at desc, id desc) a
        left join public.members m on m.entity_id = a.decided_by
        left join public.user_profiles who on who.identity_id = m.identity_id), '[]'::jsonb))
    from (select internal.craft_role_pages(p_craft_id) as pages offset 0) here
$$;

-- 322's body plus `product`, which only a product craft has. Both read paths
-- select it. A blank craft pays one lookup by primary key and no call.
create or replace function internal.craft_summary(p_craft_id uuid)
returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'kind', 'craft',
    'pageCount', count(*)::integer,
    'pageKinds', coalesce(jsonb_agg(p.kind order by p.pos nulls last, p.created_at, p.id), '[]'::jsonb))
    || case when exists (select 1 from public.product_crafts where craft_id = p_craft_id)
            then jsonb_build_object('product', internal.craft_product(p_craft_id)) else '{}'::jsonb end
    from (
      select pe.kind, c.created_at, c.id,
             case when jsonb_typeof(c.props -> 'position') = 'number'
                  then (c.props ->> 'position')::double precision end as pos
        from public.edges c
        join public.entities pe on pe.id = c.dst_id and pe.deleted_at is null
       where c.src_id = p_craft_id and c.type = 'contains'
    ) p
$$;

-- -----------------------------------------------------------------------------
-- 3. The rule. `CRAFT_APPROVALS` in the contract has the same pages and titles.
-- -----------------------------------------------------------------------------
create function internal.craft_approval_covers(p_approval integer) returns text[]
language sql immutable set search_path = public, internal, pg_temp as $$
  select case p_approval
    when 1 then array['brief', 'prototype']
    when 2 then array['solution', 'architecture', 'infrastructure']
    when 3 then array['plan', 'tests']
  end
$$;

-- `ready`: every page it covers is written and every approval before it stands,
-- so a person can answer. `pages`: what they would be answering about.
create function internal.craft_approval_states(p_craft_id uuid)
returns table (approval integer, state text, ready boolean, pages jsonb)
language plpgsql stable set search_path = public, internal, pg_temp as $$
declare
  here jsonb := internal.craft_role_pages(p_craft_id);
  last public.craft_approvals;
  moved boolean;
  stands boolean := true;
begin
  for n in 1..3 loop
    approval := n;
    select coalesce(jsonb_agg(p order by at), '[]'::jsonb) into pages
      from jsonb_array_elements(here) with ordinality as list(p, at)
     where p ->> 'role' = any(internal.craft_approval_covers(n)) and p ->> 'version' is not null;
    ready := stands and jsonb_array_length(pages) = cardinality(internal.craft_approval_covers(n));

    select a.* into last from public.craft_approvals a
     where a.craft_id = p_craft_id and a.approval = n order by a.decided_at desc, a.id desc limit 1;
    moved := internal.craft_pages_moved(last.pages, here) <> '[]'::jsonb;
    state := case
      when last.decision = 'approved' and moved then 'changed'
      when last.decision = 'approved' then 'approved'
      when last.decision = 'changes_asked' and not moved then 'changes-asked'
      when ready then 'waiting'
      else 'not-ready'
    end;
    stands := stands and state = 'approved';
    return next;
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 4. The one door.
-- -----------------------------------------------------------------------------
create function public.record_craft_approval(
  p_craft_id uuid, p_approval integer, p_decision text, p_pages jsonb, p_note text default null,
  p_client_mutation_id text default null
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  craft public.entities;
  member uuid;
  said text := nullif(btrim(coalesce(p_note, '')), '');
  seen jsonb;
  here record;
  answer uuid;
begin
  perform internal.require_human_auth_kind();
  if coalesce(internal.claim_text('tm8.work_session_id'), '') <> '' then
    raise exception 'only a person answers an approval, not a tool run' using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  perform internal.require_replay_principal(p_client_mutation_id);
  replay := internal.ledger_replay(p_client_mutation_id, 'crafts.approvals.record');
  if replay is not null then
    perform internal.require_replay_subject(replay #>> '{entity,id}', p_craft_id::text, 'entity');
    return replay;
  end if;
  craft := internal.live_entity(p_craft_id, 'craft');
  perform internal.require_space_member(craft.space_id);
  member := internal.current_member_id(craft.space_id);
  perform internal.bind_actor(member);

  if not exists (select 1 from public.product_crafts where craft_id = p_craft_id) then
    raise exception 'only a product craft has approvals' using errcode = '22023';
  end if;
  if internal.craft_approval_covers(p_approval) is null then
    raise exception 'an approval is 1, 2 or 3' using errcode = '22023';
  end if;
  if p_decision is null or p_decision not in ('approved', 'changes_asked') then
    raise exception 'an answer is approved or changes_asked' using errcode = '22023';
  end if;
  if p_decision = 'changes_asked' and said is null then
    raise exception 'say what should change' using errcode = '22023';
  end if;

  -- The craft (470), then the space's event row. Until this commits nothing in
  -- the space changes version (013), so the pages read below are the pages recorded.
  perform internal.craft_lock(p_craft_id);
  perform 1 from public.space_event_seq where space_id = craft.space_id for update;
  select * into here from internal.craft_approval_states(p_craft_id) s where s.approval = p_approval;

  if not here.ready then
    raise exception 'approval % cannot be answered yet: a page it covers is not written, or the approval before it does not stand', p_approval
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'not_ready')::text;
  end if;
  if p_decision = 'approved' and here.state = 'approved' then
    raise exception 'approval % already stands: nothing on its pages has changed since', p_approval
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'already_approved')::text;
  end if;
  select jsonb_agg(jsonb_build_object('role', s.role, 'entityId', s."entityId", 'version', s.version) order by internal.craft_role_order(s.role))
    into seen from jsonb_to_recordset(p_pages) as s(role text, "entityId" uuid, version integer);
  if seen is distinct from here.pages then
    raise exception 'a page changed after you read it: look at it again, then answer'
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'page_changed', 'pages', here.pages)::text;
  end if;

  insert into public.craft_approvals(craft_id, approval, decision, pages, note, decided_by)
  select p_craft_id, p_approval, p_decision,
         jsonb_agg(p || jsonb_build_object('print', internal.craft_page_print((p ->> 'entityId')::uuid)) order by at), said, member
    from jsonb_array_elements(here.pages) with ordinality as list(p, at)
  returning id into answer;
  -- What was answered about stays readable (471).
  update public.entity_versions v set kept = true
    from jsonb_to_recordset(here.pages) as p("entityId" uuid, version integer)
   where v.entity_id = p."entityId"
     and v.version = (select max(o.version) from public.entity_versions o where o.entity_id = p."entityId" and o.version <= p.version);

  return internal.ledger_record(p_client_mutation_id, 'crafts.approvals.record',
           internal.command_result(p_craft_id, null,
             internal.record_activity(craft.space_id, p_craft_id, member, 'updated', answer,
               jsonb_build_object('kind', 'craft', 'change', p_decision, 'approval', p_approval)),
             array[p_craft_id]));
end
$$;

revoke all on function internal.craft_approvals_append_only() from public;
revoke all on function internal.craft_page_written(uuid, text) from public;
grant execute on function internal.craft_page_written(uuid, text) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_page_content(uuid) from public;
grant execute on function internal.craft_page_content(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_page_print(uuid) from public;
grant execute on function internal.craft_page_print(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_role_pages(uuid) from public;
grant execute on function internal.craft_role_pages(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_pages_moved(jsonb, jsonb) from public;
grant execute on function internal.craft_pages_moved(jsonb, jsonb) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_product(uuid) from public;
grant execute on function internal.craft_product(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_approval_covers(integer) from public;
revoke all on function internal.craft_approval_states(uuid) from public;
revoke all on function public.record_craft_approval(uuid, integer, text, jsonb, text, text) from public;
grant execute on function public.record_craft_approval(uuid, integer, text, jsonb, text, text) to tm8_app;

analyze public.craft_approvals;
reset role;
