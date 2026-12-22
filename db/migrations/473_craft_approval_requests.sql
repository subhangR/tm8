-- =============================================================================
-- 473  AN APPROVAL THAT WAITS ASKS THE CRAFT'S OWNER, AND SCREENS HEAR OF IT.
--
-- One function, `craft_approvals_sync`, runs after anything that can change
-- what an approval waits for: an answer (472), a role given or taken, a page
-- with a role written, deleted or restored, the craft itself deleted or
-- restored. It reads the rule and then:
--   * raises 266's signal for each approval a person can answer now, once,
--     assigned to the craft's owner, and clears it for each one they cannot;
--   * tells open screens. A craft's summary names its pages' versions and the
--     answers, so a page that moves is a change of the craft. As in 307, that is
--     one `entity.upsert` a transaction, marked `derived` so the change feed does
--     not read it as an edit. A raised or cleared request already sends one.
--
-- TWO PAGES WRITTEN AT ONCE. Every write in a space holds its event row until it
-- commits (013), and these triggers fire after the one that takes it. So the
-- second writer's sync sees what the first one wrote.
--
-- A BLANK CRAFT IS NEVER HERE: each trigger's condition needs a role, which only
-- a product's pages have.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- The products a page has a role in. Few edges have one, so this costs an edit of any other page next to nothing.
create index edges_craft_role_page_idx on public.edges(dst_id) where type = 'contains' and props ? 'pageRole';

create function internal.craft_approval_title(p_approval integer) returns text
language sql immutable set search_path = public, internal, pg_temp as $$
  select case p_approval
    when 1 then 'Approve the prototype'
    when 2 then 'Approve the full design'
    when 3 then 'Approve the start of the build'
  end
$$;

create function internal.craft_approvals_sync(p_craft_id uuid) returns void
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  craft public.entities;
  owner uuid;
  waits record;
  signal text;
  raised record;
  told text := coalesce(current_setting('tm8.crafts_told', true), '');
  sent boolean := false;
begin
  select e.* into craft from public.product_crafts p join public.entities e on e.id = p.craft_id where p.craft_id = p_craft_id;
  if craft.id is null then return; end if;
  select m.entity_id into owner from public.product_crafts p
    join public.members m on m.entity_id = p.owner_id and m.status = 'active' where p.craft_id = p_craft_id;

  for waits in select * from internal.craft_approval_states(p_craft_id) loop
    signal := 'craft_approval:' || p_craft_id || ':' || waits.approval;
    if craft.deleted_at is null and waits.ready and waits.state in ('waiting', 'changed') then
      select * into raised from internal.raise_attention_signal(craft.space_id, p_craft_id, signal,
        internal.craft_approval_title(waits.approval) || case when waits.state = 'changed' then ' again: a page it covers changed' else '' end,
        'normal', 'approve', coalesce(internal.actor_id(), craft.created_by));
      if raised.created then
        update public.attention_requests set assignee_id = owner where id = raised.request_id;
        sent := true;
      end if;
    elsif internal.clear_attention_signal(craft.space_id, signal, p_craft_id) > 0 then
      sent := true;
    end if;
  end loop;

  if sent or craft.deleted_at is not null or position(p_craft_id::text in told) > 0 then return; end if;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  values (craft.space_id, internal.next_event_seq(craft.space_id), 'entity.upsert',
          to_jsonb(craft) || jsonb_build_object('derived', 'approvals'));
  perform set_config('tm8.crafts_told', told || p_craft_id || ',', true);
end
$$;

create function internal.craft_approvals_changed() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  craft uuid;
begin
  if tg_table_name = 'craft_approvals' then
    perform internal.craft_approvals_sync(new.craft_id);
  elsif tg_table_name = 'edges' then
    perform internal.craft_approvals_sync(case when tg_op = 'DELETE' then old.src_id else new.src_id end);
  elsif new.kind = 'craft' then
    perform internal.craft_approvals_sync(new.id);
  else
    for craft in select c.src_id from public.edges c where c.dst_id = new.id and c.type = 'contains' and c.props ? 'pageRole' loop
      perform internal.craft_approvals_sync(craft);
    end loop;
  end if;
  return null;
end
$$;

-- Named to fire after `*_capture_event`, which takes the space's event row.
create trigger craft_approvals_sync after insert on public.craft_approvals
for each row execute function internal.craft_approvals_changed();

create trigger edges_craft_role_added after insert on public.edges
for each row when (new.type = 'contains' and new.props ? 'pageRole')
execute function internal.craft_approvals_changed();
create trigger edges_craft_role_moved after update on public.edges
for each row when (new.type = 'contains' and (new.props ? 'pageRole' or old.props ? 'pageRole'))
execute function internal.craft_approvals_changed();
create trigger edges_craft_role_removed after delete on public.edges
for each row when (old.type = 'contains' and old.props ? 'pageRole')
execute function internal.craft_approvals_changed();

-- A version moves when a page is written; `deleted_at` when it goes or comes back.
create trigger entities_craft_page_moved after update on public.entities
for each row when (
  (new.kind <> 'craft' and new.version is distinct from old.version)
  or (new.deleted_at is null) is distinct from (old.deleted_at is null))
execute function internal.craft_approvals_changed();

revoke all on function internal.craft_approval_title(integer) from public;
revoke all on function internal.craft_approvals_sync(uuid) from public;
revoke all on function internal.craft_approvals_changed() from public;

reset role;
