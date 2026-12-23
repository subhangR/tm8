-- =============================================================================
-- 470  A CRAFT CAN BE A PRODUCT, AND A PRODUCT'S PAGES HAVE ROLES.
--
-- A craft is `blank` (every craft made before this, and the default: pages in
-- any order) or a `product`, which goes through ten steps from a plan to
-- production. A product's pages have roles: this one is the brief, that one the
-- prototype. 472's approvals cover pages by role.
--
-- THE TYPE IS A ROW, NOT A COLUMN. A craft with a row in `product_crafts` is a
-- product. A column on `crafts` would appear in every blank craft's content and
-- version history, which are `to_jsonb` of that row, and nothing about a blank
-- craft changes here: not its storage, not its doors, not what it reads as.
--
-- THE ROLE IS ON THE `contains` EDGE (`props.pageRole`), beside `position`: one
-- doc may be the brief of two products. One page per role is a unique index, so
-- it holds for every door and for two writers at once.
--
-- ONLY A DOC, A GRAPH, A DRAWING, AN ARTIFACT OR A FILE HAS A ROLE. A person
-- approves what such a page says, and its version moves whenever that does. A
-- story, a collection, a task or a craft changes without its version moving, so
-- an approval would not notice.
--
-- ONE ORDER OF LOCKS (`craft_lock`) for every change that can move an approval:
-- the page, the craft's open requests, the craft, then the space's event row.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. The products.
-- -----------------------------------------------------------------------------
create table public.product_crafts (
  craft_id   uuid primary key references public.crafts(entity_id) on delete cascade,
  -- The person who made it, or whose agent did. They are asked when an approval waits.
  owner_id   uuid not null references public.entities(id),
  created_at timestamptz not null default now()
);

alter table public.product_crafts enable row level security;

-- 218 §4's shape: readable when the craft is.
create policy product_crafts_select on public.product_crafts for select to tm8_app
  using ((exists (select 1 from public.entities readable_entity where readable_entity.id = product_crafts.craft_id and readable_entity.deleted_at is null offset 0)));

grant select on public.product_crafts to tm8_app;

comment on table public.product_crafts is
  '470: the crafts that are products. A craft with no row here is blank. Written only by create_product_craft.';

-- -----------------------------------------------------------------------------
-- 2. The roles. `CRAFT_PAGE_ROLES` in the contract is the same list with its
--    names, its steps and what each page holds.
-- -----------------------------------------------------------------------------
create function internal.craft_role_order(p_role text) returns integer
language sql immutable set search_path = public, internal, pg_temp as $$
  select array_position(array['brief', 'prototype', 'solution', 'architecture', 'infrastructure', 'plan', 'tests', 'runbook'], p_role)
$$;

create unique index edges_craft_page_role_uq on public.edges(src_id, (props ->> 'pageRole'))
  where type = 'contains' and props ? 'pageRole';

-- What a change of a product's roles, pages or answers may write (472, 473),
-- taken before the space's event row: the craft's open requests, then the craft.
-- This is the order the rest of tm8 takes them in. A save has the page and then
-- wants the event row; a rename has the craft; putting a request away has the
-- request, then the craft. The other way round, two people at once wait for each
-- other until Postgres ends one of them with an error.
--
-- `for key share` on the craft is what a row that names it takes anyway. It keeps
-- a rename out, which has the craft `for update`, and lets everything pass that
-- only moves the craft's activity: a new link to it (a chat, a Run, a page) does
-- that after the event row, a question asked on it before.
create function internal.craft_lock(p_craft_id uuid) returns void
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  perform 1 from public.attention_requests
    where entity_id = p_craft_id and signal_key like 'craft_approval:%' and status in ('open', 'acknowledged')
    order by id for no key update;
  perform 1 from public.entities where id = p_craft_id for key share;
end
$$;

create function internal.craft_page_role_guard() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  page_kind text;
begin
  if tg_op = 'DELETE' then
    perform 1 from public.entities where id = old.dst_id for no key update;
    perform internal.craft_lock(old.src_id);
    return old;
  end if;
  perform 1 from public.entities where id = new.dst_id for no key update;
  perform internal.craft_lock(new.src_id);
  if not new.props ? 'pageRole' then return new; end if;

  if internal.craft_role_order(new.props ->> 'pageRole') is null then
    raise exception '% is not a page role: brief, prototype, solution, architecture, infrastructure, plan, tests or runbook',
      new.props -> 'pageRole' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_crafts where craft_id = new.src_id) then
    raise exception 'only a product craft gives its pages roles' using errcode = '22023';
  end if;
  -- `CRAFT_ROLE_KINDS` in the contract.
  select kind into page_kind from public.entities where id = new.dst_id;
  if page_kind not in ('doc', 'graph', 'drawing', 'artifact', 'file') then
    raise exception 'only a doc, a graph, a drawing, an artifact or a file can have a role: a % changes without its version moving, so an approval would not notice',
      page_kind using errcode = '22023';
  end if;
  return new;
end
$$;

create trigger edges_craft_page_role before insert on public.edges
for each row when (new.type = 'contains' and new.props ? 'pageRole')
execute function internal.craft_page_role_guard();
create trigger edges_craft_page_role_moves before update on public.edges
for each row when (new.type = 'contains' and (new.props ? 'pageRole' or old.props ? 'pageRole'))
execute function internal.craft_page_role_guard();
create trigger edges_craft_page_role_goes before delete on public.edges
for each row when (old.type = 'contains' and old.props ? 'pageRole')
execute function internal.craft_page_role_guard();

-- -----------------------------------------------------------------------------
-- 3. Put a page in a product, or give one in it a role (`collections.addItem`
--    with a role; without one, 322's set_collection_item is still the door).
--    A null role takes the role away. A new page goes to the place of its role;
--    a page already in the craft stays where it is.
-- -----------------------------------------------------------------------------
create function public.set_craft_page(
  p_craft_id uuid, p_entity_id uuid, p_role text, p_position double precision default null,
  p_actor_id uuid default null, p_client_mutation_id text default null
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  craft public.entities;
  actor uuid;
  holder uuid;
  place double precision := p_position;
  edge uuid;
begin
  perform internal.require_replay_principal(p_client_mutation_id);
  replay := internal.ledger_replay(p_client_mutation_id, 'edges.create');
  if replay is not null then return replay; end if;
  craft := internal.live_entity(p_craft_id, 'craft');
  perform internal.require_space_member(craft.space_id);
  actor := internal.resolve_actor(p_actor_id, craft.space_id);
  perform internal.bind_actor(actor);
  perform internal.live_entity(p_entity_id);

  -- One role change at a time on a craft (its row here), so the page that has the
  -- role can be named. The page's own edge comes first, as when it is taken out.
  perform 1 from public.edges where src_id = p_craft_id and dst_id = p_entity_id and type = 'contains' for no key update;
  perform 1 from public.entities where id = p_entity_id for no key update;
  perform internal.craft_lock(p_craft_id);
  perform 1 from public.product_crafts where craft_id = p_craft_id for no key update;
  if not found then
    raise exception 'only a product craft gives its pages roles' using errcode = '22023';
  end if;

  -- A deleted page gives its role up. Restored, it comes back as a page without one.
  update public.edges c set props = c.props - 'pageRole', updated_at = now()
    from public.entities gone
   where c.src_id = p_craft_id and c.type = 'contains' and c.props ->> 'pageRole' = p_role
     and gone.id = c.dst_id and gone.deleted_at is not null;
  select c.dst_id into holder from public.edges c
   where c.src_id = p_craft_id and c.type = 'contains' and c.props ->> 'pageRole' = p_role and c.dst_id <> p_entity_id;
  if holder is not null then
    raise exception 'the % of this craft is already "%": take that page out, or its role, first',
      p_role, internal.w2_entity_title(holder)
      using errcode = 'TCC01',
            detail = jsonb_build_object('reason', 'role_taken', 'role', p_role, 'entityId', holder)::text;
  end if;

  if place is null then
    select (c.props ->> 'position')::double precision into place from public.edges c
     where c.src_id = p_craft_id and c.dst_id = p_entity_id and c.type = 'contains'
       and jsonb_typeof(c.props -> 'position') = 'number';
  end if;
  if place is null then
    select coalesce(internal.craft_role_order(p_role), max((c.props ->> 'position')::double precision) + 1, 1) into place
      from public.edges c
     where c.src_id = p_craft_id and c.type = 'contains' and jsonb_typeof(c.props -> 'position') = 'number';
  end if;
  insert into public.edges(space_id, src_id, dst_id, type, props, created_by)
  values (craft.space_id, p_craft_id, p_entity_id, 'contains',
          jsonb_strip_nulls(jsonb_build_object('position', place, 'pageRole', p_role)), actor)
  on conflict (src_id, dst_id, type) do update
    set props = (public.edges.props - 'pageRole') || excluded.props, updated_at = now()
  returning id into edge;

  return internal.ledger_record(p_client_mutation_id, 'edges.create',
           internal.command_result(null, edge,
             internal.record_activity(craft.space_id, p_craft_id, actor, 'linked', edge,
               jsonb_build_object('type', 'contains')),
             array[p_craft_id, p_entity_id]));
end
$$;

-- -----------------------------------------------------------------------------
-- 4. Make a product (`entities.create` with `craftType: product`). `p_pages` are
--    the pages it starts with, each empty and in its role:
--    [{role, kind, title, graphType?}]. An artifact is never empty, so the
--    prototype is not among them.
-- -----------------------------------------------------------------------------
create function public.create_product_craft(
  p_space_id uuid, p_title text, p_actor_id uuid default null, p_description text default '',
  p_pages jsonb default '[]'::jsonb, p_parent_id uuid default null, p_position double precision default null,
  p_client_mutation_id text default null
) returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  made jsonb;
  craft uuid;
  activity uuid;
  page record;
  before bigint;
begin
  perform internal.require_replay_principal(p_client_mutation_id);
  replay := internal.ledger_replay(p_client_mutation_id, 'entities.create');
  if replay is not null then
    perform internal.require_replay_subject(replay #>> '{entity,space_id}', p_space_id::text, 'space');
    return replay;
  end if;

  select last_seq into before from public.space_event_seq where space_id = p_space_id;
  made := public.create_craft_entity(p_space_id, p_title, p_actor_id, p_description, p_parent_id, p_position, null);
  craft := (made #>> '{entity,id}')::uuid;
  activity := (made ->> 'activity')::uuid;
  insert into public.product_crafts(craft_id, owner_id) values (craft, internal.current_member_id(p_space_id));

  for page in select * from jsonb_to_recordset(p_pages) as p(role text, kind text, title text, "graphType" text) loop
    if page.kind = 'doc' then
      made := public.create_document(p_space_id, page.title, p_actor_id);
    elsif page.kind = 'graph' then
      made := public.create_graph_entity(p_space_id, page.title, p_actor_id, coalesce(page."graphType", 'entity'));
    else
      raise exception 'a product craft starts with docs and graphs, not a %', page.kind using errcode = '22023';
    end if;
    perform public.set_craft_page(craft, (made #>> '{entity,id}')::uuid, page.role, null, p_actor_id, null);
  end loop;

  -- Each door above puts its own (absent) mutation id on its events. They are one
  -- command's: from the craft's first event on, all of them are, because the
  -- space's event row is held since.
  update public.workspace_events set client_mutation_id = p_client_mutation_id
   where space_id = p_space_id and seq >= (
     select min(seq) from public.workspace_events
      where space_id = p_space_id and seq > coalesce(before, 0) and payload ->> 'id' = craft::text);

  return internal.ledger_record(p_client_mutation_id, 'entities.create',
           internal.command_result(craft, null, activity, array[craft]));
end
$$;

revoke all on function internal.craft_role_order(text) from public;
grant execute on function internal.craft_role_order(text) to tm8_app, tm8_graph_owner;
revoke all on function internal.craft_lock(uuid) from public;
revoke all on function internal.craft_page_role_guard() from public;
revoke all on function public.set_craft_page(uuid, uuid, text, double precision, uuid, text) from public;
grant execute on function public.set_craft_page(uuid, uuid, text, double precision, uuid, text) to tm8_app;
revoke all on function public.create_product_craft(uuid, text, uuid, text, jsonb, uuid, double precision, text) from public;
grant execute on function public.create_product_craft(uuid, text, uuid, text, jsonb, uuid, double precision, text) to tm8_app;

analyze public.product_crafts;
reset role;
