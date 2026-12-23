-- =============================================================================
-- 473  AN APPROVAL THAT WAITS ASKS THE CRAFT'S OWNER, AND SCREENS HEAR OF IT.
--
-- One function, `craft_approvals_sync`, runs after anything that can change
-- what an approval waits for: an answer (472), a role given or taken, a page
-- with a role written, deleted or restored, the craft itself restored. It reads
-- the rule and then:
--   * raises a system signal (264) for each approval a person can answer now,
--     once, assigned to the craft's owner, and clears it for each one they cannot;
--   * tells open screens. A craft's summary names its pages' versions and the
--     answers, so a page that moves is a change of the craft. As in 307, that is
--     one `entity.upsert` a transaction, marked `derived` so the change feed does
--     not read it as an edit. A raised or cleared request already sends one.
--
-- PUT AWAY IS PUT AWAY. Once a person resolves or dismisses the request for an
-- approval, it is not raised again until the next answer on the craft. The craft
-- itself still shows that it waits. Only a person can, by 472's check: an agent
-- may settle any other request (265), and would take this question from them for
-- good. Resolving everything on the craft (265) leaves it alone, for anyone: it
-- is answered, or put away by itself.
--
-- TWO PAGES WRITTEN AT ONCE. Every write in a space holds its event row until it
-- commits (013), and these triggers fire after the one that takes it. So the
-- second writer's sync sees what the first one wrote. The requests it settles
-- are locked before the event row (470's `craft_lock`), by the triggers that
-- fire before.
--
-- THE SYNC NEVER WAITS FOR THE CRAFT'S ROW, so it writes its requests itself: 266's
-- raise and clear also move the craft's activity, and wait for the row to do it.
-- The sync has the event row by then. Whoever deletes the craft, or asks a
-- question on it, has the row first and then wants the event row, and the two
-- would wait for each other. So the sync moves the activity only when the row is
-- free. Everything else is as 266 does it; a test compares the two.
--
-- WHAT IT COSTS THE REST. A page that could have a role and has none: one lookup
-- by index (edges_dst_type_idx) when its version moves, no lock. A task, a
-- session, a chat or any other kind: nothing. A blank craft: one lookup by
-- primary key when it is restored, nothing otherwise.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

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
  answered timestamptz;
  waits record;
  signal text;
  told text := coalesce(current_setting('tm8.crafts_told', true), '');
  asked boolean := false;
begin
  select e.* into craft from public.product_crafts p join public.entities e on e.id = p.craft_id where p.craft_id = p_craft_id;
  -- Nobody sees a deleted craft's requests (the access rule), and it syncs when it is restored.
  if craft.id is null or craft.deleted_at is not null then return; end if;
  select m.entity_id into owner from public.product_crafts p
    join public.members m on m.entity_id = p.owner_id and m.status = 'active' where p.craft_id = p_craft_id;
  select max(decided_at) into answered from public.craft_approvals where craft_id = p_craft_id;

  for waits in select * from internal.craft_approval_states(p_craft_id) loop
    signal := 'craft_approval:' || p_craft_id || ':' || waits.approval;
    if not waits.ready or waits.state not in ('waiting', 'changed') then
      update public.attention_requests set status = 'cleared', resolved_at = now(), version = version + 1
       where entity_id = p_craft_id and signal_key = signal and status in ('open', 'acknowledged');
      asked := asked or found;
    -- Not while it is open, and not after a person put it away.
    elsif not exists (select 1 from public.attention_requests r
        where r.entity_id = p_craft_id and r.signal_key = signal and (r.status in ('open', 'acknowledged')
          or (r.status in ('resolved', 'dismissed') and r.resolved_at > coalesce(answered, '-infinity')))) then
      insert into public.attention_requests(space_id, entity_id, reason, points, requested_by, origin, signal_key, level, action_type, assignee_id)
      values (craft.space_id, p_craft_id,
              internal.craft_approval_title(waits.approval) || case when waits.state = 'changed' then ' again: a page it covers changed' else '' end,
              40, coalesce(internal.actor_id(), craft.created_by), 'system', signal, 'normal', 'approve', owner);
      asked := true;
    end if;
  end loop;

  if asked then
    update public.entities set activity_at = now(), updated_at = clock_timestamp()
     where id in (select id from public.entities where id = p_craft_id for no key update skip locked);
    if found then return; end if;
  end if;
  if position(p_craft_id::text in told) > 0 then return; end if;
  insert into public.workspace_events(space_id, seq, event_type, payload)
  values (craft.space_id, internal.next_event_seq(craft.space_id), 'entity.upsert',
          to_jsonb(craft) || jsonb_build_object('derived', 'approvals'));
  perform set_config('tm8.crafts_told', told || p_craft_id || ',', true);
end
$$;

create function internal.craft_approval_put_away() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if new.resolution_batch_id is not null then return null; end if;
  perform internal.require_human_auth_kind();
  if coalesce(internal.claim_text('tm8.work_session_id'), '') <> '' then raise insufficient_privilege; end if;
  return new;
exception when insufficient_privilege then
  raise exception 'only a person puts away a request to approve' using errcode = '42501',
    detail = jsonb_build_object('reason', 'human_session_required')::text;
end
$$;
create trigger attention_requests_craft_approval_put_away before update on public.attention_requests
for each row when (old.signal_key like 'craft_approval:%' and new.status in ('resolved', 'dismissed') and old.status is distinct from new.status)
execute function internal.craft_approval_put_away();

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
-- Before the event row: is it a page with a role, and in which crafts? They are
-- locked in the order of their ids, so two people who save pages of the same two
-- crafts do not wait for each other. The page is noted for the trigger after.
create function internal.craft_page_moves() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  craft uuid;
begin
  for craft in select c.src_id from public.edges c where c.dst_id = new.id and c.type = 'contains' and c.props ? 'pageRole' order by c.src_id loop
    perform internal.craft_lock(craft);
    perform set_config('tm8.craft_pages', coalesce(current_setting('tm8.craft_pages', true), '') || new.id || ',', true);
  end loop;
  return new;
end
$$;
-- The kinds are 470's: nothing else can have a role.
create trigger entities_craft_page_moves before update on public.entities
for each row when (new.kind in ('doc', 'graph', 'drawing', 'artifact', 'file') and (new.version is distinct from old.version
  or (new.deleted_at is null) is distinct from (old.deleted_at is null)))
execute function internal.craft_page_moves();

create trigger entities_craft_page_moved after update on public.entities
for each row when (
  (position(new.id::text in coalesce(current_setting('tm8.craft_pages', true), '')) > 0
    and (new.version is distinct from old.version or (new.deleted_at is null) is distinct from (old.deleted_at is null)))
  or (new.kind = 'craft' and old.deleted_at is not null and new.deleted_at is null))
execute function internal.craft_approvals_changed();

revoke all on function internal.craft_approval_title(integer) from public;
revoke all on function internal.craft_approvals_sync(uuid) from public;
revoke all on function internal.craft_approval_put_away() from public;
revoke all on function internal.craft_approvals_changed() from public;
revoke all on function internal.craft_page_moves() from public;

reset role;
