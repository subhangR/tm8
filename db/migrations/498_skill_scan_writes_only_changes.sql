-- =============================================================================
-- 498  A SKILL SCAN WRITES ONLY WHAT CHANGED.
--
-- Every scan reads every skill file and stamps `last_seen_at`. That stamp alone
-- counted as an edit: each file got a new version, an 'updated' activity and
-- the events of both, every few minutes, also when nobody had touched it. On a
-- busy server nearly all of `entity_versions` and `activity`, and most of
-- `workspace_events`, was this.
--
-- 1. The stamp is no edit. It moves without a version, an activity or an event.
-- 2. `clean_skill_scan_leftovers` removes what the old scans left, one short
--    transaction at a time. The server's scheduler calls it.
--
-- SHARED-OBJECT NOTICE: public.upsert_skill_reference is 445's body VERBATIM
-- plus the lines marked 498. Whoever replaces it next copies this one.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

drop trigger skills_snapshot_version on public.skills;
create trigger skills_snapshot_version after update on public.skills
for each row when (to_jsonb(old) - 'last_seen_at' is distinct from to_jsonb(new) - 'last_seen_at')
execute function internal.snapshot_entity_version();

create or replace function public.upsert_skill_reference(p_space_id uuid, p_metadata jsonb)
returns uuid language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare actor uuid; target uuid; detached uuid; existing public.entities; path text := p_metadata->>'source_path';
  before jsonb; after jsonb; -- 498
begin
  perform internal.require_space_member(p_space_id);
  actor := internal.resolve_actor(null, p_space_id);
  perform internal.bind_actor(actor);
  if path is null or path not like '/%' or p_metadata->>'provider' = 'tm8' then
    raise exception 'scanner requires an absolute file-backed source path' using errcode = '22023';
  end if;
  -- Serialize absent-path inserts as well as existing-path refreshes.
  perform pg_advisory_xact_lock(hashtextextended('skill-reference:' || p_space_id::text || ':' || path, 0));
  select s.entity_id into target from public.skills s where s.space_id = p_space_id and s.source_path = path;
  if target is not null then
    select * into existing from public.entities where id = target for update;
    if existing.id is null then
      raise exception 'entity % not found', target using errcode = 'P0002';
    end if;
    if existing.kind <> 'skill' then
      raise exception 'entity % is a %, expected skill', target, existing.kind using errcode = '22023';
    end if;
    if existing.space_id <> p_space_id then
      raise exception 'skill path belongs to another space' using errcode = '42501';
    end if;
    if existing.deleted_at is not null then
      -- restore_entity refuses a child of a deleted parent; a scan must not
      -- fail forever, so the skill comes back as a root instead.
      if existing.parent_id is not null and exists(
        select 1 from public.entities p where p.id = existing.parent_id and p.deleted_at is not null) then
        detached := existing.parent_id;
      end if;
      update public.entities set deleted_at = null, updated_at = now() where id = target;
      if detached is not null then
        -- The detach is a move to root, recorded as public.move_entity records
        -- one (version bump, snapshot, 'moved' activity) minus the undo token:
        -- no human command asked for it.
        update public.entities set parent_id = null, version = version + 1,
          updated_at = now(), activity_at = now() where id = target;
        insert into public.entity_versions(entity_id, version, snapshot, changed_by)
        select target, current.version, internal.entity_snapshot(target), actor
          from public.entities current where current.id = target
        on conflict(entity_id, version) do nothing;
        perform internal.record_activity(p_space_id, target, actor, 'moved', null,
          jsonb_build_object('fromParentId', detached, 'toParentId', null, 'scan', true));
      end if;
      perform internal.record_activity(p_space_id, target, actor, 'restored', null,
        jsonb_build_object('kind','skill','scan',true)
          || case when detached is null then '{}'::jsonb else jsonb_build_object('detached_from', detached) end);
      existing := internal.live_entity(target, 'skill');
    end if;
    perform internal.assert_version(target, existing.version);
    if exists(select 1 from public.skills where entity_id = target and last_seen_at > (p_metadata->>'last_seen_at')::timestamptz) then return target; end if;
    select to_jsonb(s) - 'last_seen_at' into before from public.skills s where s.entity_id = target; -- 498
    update public.skills s set
      name = p_metadata->>'name', description = coalesce(p_metadata->>'description', ''), content = '',
      provider = p_metadata->>'provider', level = p_metadata->>'level',
      root_kind = p_metadata->>'root_kind', root_ref = p_metadata->>'root_ref',
      dir_name = p_metadata->>'dir_name', frontmatter = coalesce(p_metadata->'frontmatter', '{}'),
      loader_metadata = coalesce(p_metadata->'loader_metadata', '{}'),
      content_hash = p_metadata->>'content_hash', file_mtime = (p_metadata->>'file_mtime')::timestamptz,
      body_bytes = (p_metadata->>'body_bytes')::integer, bundle = p_metadata->'bundle',
      missing = false, last_seen_at = (p_metadata->>'last_seen_at')::timestamptz
      where s.entity_id = target and s.space_id = p_space_id
      returning to_jsonb(s) - 'last_seen_at' into after; -- 498
    if after is distinct from before then -- 498
      perform internal.record_activity(p_space_id, target, actor, 'updated', null, jsonb_build_object('kind','skill','scan',true));
    end if; -- 498
  else
    target := internal.create_envelope(p_space_id, 'skill', actor, null, null);
    insert into public.skills(entity_id, space_id, name, description, content, provider, level, root_kind, root_ref,
      source_path, dir_name, frontmatter, loader_metadata, content_hash, file_mtime, body_bytes, bundle, missing, last_seen_at)
    values(target, p_space_id, p_metadata->>'name', coalesce(p_metadata->>'description',''), '',
      p_metadata->>'provider', p_metadata->>'level', p_metadata->>'root_kind', p_metadata->>'root_ref',
      path, p_metadata->>'dir_name', coalesce(p_metadata->'frontmatter','{}'), coalesce(p_metadata->'loader_metadata','{}'),
      p_metadata->>'content_hash', (p_metadata->>'file_mtime')::timestamptz,
      (p_metadata->>'body_bytes')::integer, p_metadata->'bundle', false, (p_metadata->>'last_seen_at')::timestamptz);
    perform internal.record_initial_version(target, actor);
    perform internal.record_activity(p_space_id, target, actor, 'created', null, jsonb_build_object('kind','skill','scan',true));
  end if;
  return target;
end $$;

-- A deleted activity clears the notifications that name it. Without this index
-- each of the rows below would read all notifications for that.
create index notifications_activity_idx on public.notifications(activity_id) where activity_id is not null;

/*
 * One step: the next skill after `p_after`, or null when there is none.
 *
 * A version goes when it says the same as the one before it. The first of a run
 * stays, with the time the change came. So do the newest and every kept one (471).
 *
 * Then the scans that left no version: a scan writes its version, its activity
 * and its events in one transaction, so all of them carry the same time. Where no
 * version of that time is left, the activity goes, and with it the two events.
 *
 * `more`: this skill has further rows, call again with the same `p_after`. The step
 * is bounded, so that it stays far below the statement timeout and holds its locks,
 * on rows nobody writes any more, for a moment.
 */
create function public.clean_skill_scan_leftovers(p_after uuid default null, p_batch integer default 1000) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  batch integer := least(greatest(coalesce(p_batch, 1000), 2), 5000);
  target uuid;
  versions integer;
  times timestamptz[];
  events integer := 0;
begin
  perform internal.require_node_admin();
  select s.entity_id into target from public.skills s
   where s.source_path is not null and (p_after is null or s.entity_id > p_after)
   order by s.entity_id limit 1;
  if target is null then return null; end if;

  -- Compared over the whole skill: a kept version in between must not hide what comes after it.
  delete from public.entity_versions v
   where v.entity_id = target and v.version in (
     select o.version
       from (select x.version, x.kept, row_number() over (order by x.version desc) as place,
                    (x.snapshot #- '{content,last_seen_at}') #- '{entity,version}' as says,
                    lag((x.snapshot #- '{content,last_seen_at}') #- '{entity,version}') over (order by x.version) as said
               from public.entity_versions x where x.entity_id = target) o
      where o.place > 1 and not o.kept and o.says = o.said
      limit batch);
  get diagnostics versions = row_count;
  -- First all versions of the skill: which scans changed nothing is known only then.
  if versions > 0 then
    return jsonb_build_object('skillId', target, 'versions', versions, 'activity', 0, 'events', 0, 'more', true);
  end if;

  with gone as (
    delete from public.activity a
     where a.id in (select o.id from public.activity o
                     where o.entity_id = target and o.verb = 'updated' and o.summary = '{"kind":"skill","scan":true}'
                       and not exists (select 1 from public.entity_versions v where v.entity_id = target and v.changed_at = o.created_at)
                       -- A scan that also brought the skill back (445) did change something.
                       and not exists (select 1 from public.activity b where b.entity_id = target and b.created_at = o.created_at and b.id <> o.id)
                     limit batch)
    returning a.created_at)
  select coalesce(array_agg(created_at), '{}') into times from gone;
  if cardinality(times) > 0 then
    delete from public.workspace_events w
     where w.occurred_at = any (times) and w.subject_ids @> array[target]
       and w.event_type in ('entity.upsert', 'activity.created');
    get diagnostics events = row_count;
  end if;
  return jsonb_build_object('skillId', target, 'versions', 0, 'activity', cardinality(times), 'events', events,
                            'more', cardinality(times) = batch);
end
$$;
revoke all on function public.clean_skill_scan_leftovers(uuid, integer) from public;
grant execute on function public.clean_skill_scan_leftovers(uuid, integer) to tm8_app;

reset role;
