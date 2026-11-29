-- 445 — a scanned file whose reference entity was soft-deleted restores it.
--
-- 198's upsert_skill_reference resolves (space_id, source_path) to the bound
-- entity and then calls internal.live_entity, which ignores soft-deleted rows.
-- The path row survives a soft delete (and the unique index keeps it bound), so
-- once a file-backed skill was deleted, every later scan of that file raised
-- "entity <id> not found" and the directory could never register again. The
-- only way out was a hand-run `tm8 entity restore`.
--
-- Behaviour chosen: RESTORE the bound entity, not rebind the path to a fresh
-- envelope. While the file exists the scanner re-registers it either way, so a
-- delete cannot stick; restoring keeps the id, version history and every edge
-- (equips, links) — the same promise 198 makes for files that go missing.
-- Rebinding would orphan those relationships on a dead entity. To retire a
-- file-backed skill, remove the file; it is then marked missing.
--
-- Only the entity itself is restored, not its subtree: children with their own
-- source_path come back when their own file is scanned.
-- If its parent is still soft-deleted, the skill is restored as a ROOT
-- (parent_id set to null with a version bump, an entity_versions snapshot and
-- a 'moved' activity, exactly as public.move_entity records a move; there is
-- no closure table to maintain) and the 'restored' activity carries detached_from:
-- <parent id>. public.restore_entity refuses this case with 'restore the
-- parent first'; raising here would bring back the scan-fails-forever bug,
-- and restoring under a deleted parent would break that invariant. The restore is recorded
-- as a 'restored' activity (scan:true), so it is visible on the entity.
--
-- Unchanged from 198: space membership, actor binding, the per-path advisory
-- lock, the kind check, the cross-space refusal (42501), assert_version against
-- the row as re-read after any restore, and the newer-scan short-circuit.
set role tm8_graph_owner;

create or replace function public.upsert_skill_reference(p_space_id uuid, p_metadata jsonb)
returns uuid language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare actor uuid; target uuid; detached uuid; existing public.entities; path text := p_metadata->>'source_path';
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
    update public.skills set
      name = p_metadata->>'name', description = coalesce(p_metadata->>'description', ''), content = '',
      provider = p_metadata->>'provider', level = p_metadata->>'level',
      root_kind = p_metadata->>'root_kind', root_ref = p_metadata->>'root_ref',
      dir_name = p_metadata->>'dir_name', frontmatter = coalesce(p_metadata->'frontmatter', '{}'),
      loader_metadata = coalesce(p_metadata->'loader_metadata', '{}'),
      content_hash = p_metadata->>'content_hash', file_mtime = (p_metadata->>'file_mtime')::timestamptz,
      body_bytes = (p_metadata->>'body_bytes')::integer, bundle = p_metadata->'bundle',
      missing = false, last_seen_at = (p_metadata->>'last_seen_at')::timestamptz
      where entity_id = target and space_id = p_space_id;
    perform internal.record_activity(p_space_id, target, actor, 'updated', null, jsonb_build_object('kind','skill','scan',true));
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
revoke all on function public.upsert_skill_reference(uuid,jsonb) from public;
grant execute on function public.upsert_skill_reference(uuid,jsonb) to tm8_app;
reset role;
