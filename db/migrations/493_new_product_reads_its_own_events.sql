-- =============================================================================
-- 493  A NEW PRODUCT DOES NOT READ THE WHOLE LOG.
--
-- `create_product_craft` (470) puts the mutation id of its command on the events
-- it wrote: a handful, the newest of the space. It asked for them with
-- `seq >= (select min(seq) ...)`. How many rows that means the planner cannot
-- know, takes a third of the table, and reads all of it. On a server with
-- millions of events that takes longer than the 12 seconds a statement may
-- (57014, "internal database error"), so no product could be made there. And until
-- it gave up, it held the space's event row, so every other write in that space
-- waited for it.
--
-- Now both ends are looked up first and compared as values, by the index on
-- (space_id, seq). Nothing else in the function changes, and neither does what it
-- answers.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create or replace function public.create_product_craft(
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
  first_own bigint;
  newest bigint;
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
  -- space's event row is held since. Both ends are looked up first (493).
  select last_seq into newest from public.space_event_seq where space_id = p_space_id;
  select min(seq) into first_own from public.workspace_events
   where space_id = p_space_id and seq > coalesce(before, 0) and seq <= newest and payload ->> 'id' = craft::text;
  update public.workspace_events set client_mutation_id = p_client_mutation_id
   where space_id = p_space_id and seq between first_own and newest;

  return internal.ledger_record(p_client_mutation_id, 'entities.create',
           internal.command_result(craft, null, activity, array[craft]));
end
$$;

reset role;
