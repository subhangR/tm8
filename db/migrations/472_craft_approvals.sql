-- =============================================================================
-- 472  A PERSON APPROVES A PRODUCT'S PAGES, BY VERSION.
--
-- Three approvals: the prototype, the full design, the start of the build. Each
-- covers pages by their role (470) and needs the one before it. An answer is a
-- row: approved or changes asked, the pages with their versions, who, when, a
-- note. Rows are only added.
--
-- THE STATE IS WORKED OUT, NEVER STORED. `craft_approval_states` compares the
-- last answer with the pages as they are now. A page at another version than the
-- one approved, or another page in its role, and the yes no longer counts.
-- `craftApprovals` in the contract is the same rule with its words. This one
-- holds the door; one test keeps the two equal.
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
  -- [{role, entityId, version}], in role order.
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
-- 2. The facts: a product's pages by role, and the last answers.
-- -----------------------------------------------------------------------------

-- A page nothing is written on has no version to approve. An artifact always has files.
create function internal.craft_page_written(p_entity_id uuid, p_kind text) returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select case p_kind
    when 'doc' then exists (select 1 from public.documents d where d.entity_id = p_entity_id and d.body ~ '\S')
    when 'graph' then exists (select 1 from public.graphs g where g.entity_id = p_entity_id and (g.nodes <> '[]'::jsonb or g.source ~ '\S'))
    when 'drawing' then exists (select 1 from public.drawings d where d.entity_id = p_entity_id and d.elements <> '[]'::jsonb)
    else true
  end
$$;

create function internal.craft_role_pages(p_craft_id uuid) returns table (role text, entity_id uuid, version integer)
language sql stable set search_path = public, internal, pg_temp as $$
  select c.props ->> 'pageRole', page.id, case when internal.craft_page_written(page.id, page.kind) then page.version end
    from public.edges c
    join public.entities page on page.id = c.dst_id and page.deleted_at is null
   where c.src_id = p_craft_id and c.type = 'contains' and c.props ? 'pageRole'
   order by internal.craft_role_order(c.props ->> 'pageRole')
$$;

-- The contract's CraftProductState, or null for a blank craft.
create function internal.craft_product(p_craft_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('role', p.role, 'entityId', p.entity_id, 'version', p.version))
        from internal.craft_role_pages(p_craft_id) p), '[]'::jsonb),
    'approvals', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'approval', a.approval, 'decision', a.decision, 'pages', a.pages, 'note', a.note,
               'by', jsonb_build_object('id', a.decided_by, 'displayName', coalesce(m.display_name, who.display_name, '')),
               'at', to_char(a.decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by a.approval)
        from (select distinct on (approval) * from public.craft_approvals
               where craft_id = p_craft_id order by approval, decided_at desc, id desc) a
        left join public.members m on m.entity_id = a.decided_by
        left join public.user_profiles who on who.identity_id = m.identity_id), '[]'::jsonb))
    from public.product_crafts where craft_id = p_craft_id
$$;

-- 322's body plus `product`, which only a product craft has. Both read paths select it.
create or replace function internal.craft_summary(p_craft_id uuid)
returns jsonb language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'kind', 'craft',
    'pageCount', count(*)::integer,
    'pageKinds', coalesce(jsonb_agg(p.kind order by p.pos nulls last, p.created_at, p.id), '[]'::jsonb))
    || coalesce((select jsonb_build_object('product', of_product) from internal.craft_product(p_craft_id) of_product where of_product is not null), '{}'::jsonb)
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
  last public.craft_approvals;
  moved boolean;
  stands boolean := true;
begin
  for n in 1..3 loop
    approval := n;
    select coalesce(jsonb_agg(jsonb_build_object('role', p.role, 'entityId', p.entity_id, 'version', p.version)), '[]'::jsonb) into pages
      from internal.craft_role_pages(p_craft_id) p
     where p.role = any(internal.craft_approval_covers(n)) and p.version is not null;
    ready := stands and jsonb_array_length(pages) = cardinality(internal.craft_approval_covers(n));

    select a.* into last from public.craft_approvals a
     where a.craft_id = p_craft_id and a.approval = n order by a.decided_at desc, a.id desc limit 1;
    moved := last.pages is distinct from pages;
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

  -- The craft, then the space's event row: the order every write takes them in
  -- (013). Until this commits nothing in the space changes version, so the pages
  -- read below are the pages recorded.
  perform 1 from public.entities where id = p_craft_id for update;
  perform 1 from public.space_event_seq where space_id = craft.space_id for update;
  select * into here from internal.craft_approval_states(p_craft_id) s where s.approval = p_approval;

  if not here.ready then
    raise exception 'approval % cannot be answered yet: a page it covers is not written, or the approval before it does not stand', p_approval
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'not_ready')::text;
  end if;
  if p_decision = 'approved' and here.state = 'approved' then
    raise exception 'approval % already stands at these versions', p_approval
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'already_approved')::text;
  end if;
  select jsonb_agg(jsonb_build_object('role', s.role, 'entityId', s."entityId", 'version', s.version) order by internal.craft_role_order(s.role))
    into seen from jsonb_to_recordset(p_pages) as s(role text, "entityId" uuid, version integer);
  if seen is distinct from here.pages then
    raise exception 'a page changed after you read it: look at it again, then answer'
      using errcode = 'TCC01', detail = jsonb_build_object('reason', 'page_changed', 'pages', here.pages)::text;
  end if;

  insert into public.craft_approvals(craft_id, approval, decision, pages, note, decided_by)
  values (p_craft_id, p_approval, p_decision, here.pages, said, member) returning id into answer;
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
revoke all on function internal.craft_role_pages(uuid) from public;
grant execute on function internal.craft_role_pages(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_product(uuid) from public;
grant execute on function internal.craft_product(uuid) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_approval_covers(integer) from public;
revoke all on function internal.craft_approval_states(uuid) from public;
revoke all on function public.record_craft_approval(uuid, integer, text, jsonb, text, text) from public;
grant execute on function public.record_craft_approval(uuid, integer, text, jsonb, text, text) to tm8_app;

analyze public.craft_approvals;
reset role;
