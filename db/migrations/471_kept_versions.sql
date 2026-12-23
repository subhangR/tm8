-- =============================================================================
-- 471  A STORED VERSION CAN BE KEPT.
--
-- Edits by one actor within five minutes fold into one stored version (001's
-- debounce): the latest `entity_versions` row is renumbered and its snapshot
-- overwritten. An approval (472) names the version a person approved. If its
-- author edits again within those minutes, that version is gone, and nobody can
-- read what was approved.
--
-- `entity_versions.kept` marks a version that something names. It is not folded
-- and not pruned: the next edit adds its own row. Everything else folds as
-- before.
--
-- SHARED-OBJECT NOTICE: internal.snapshot_entity_version is 388's body VERBATIM
-- plus the lines marked 471. Whoever replaces it next copies this one.
-- internal.prune_entity_versions is 001's body plus its marked line.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

alter table public.entity_versions add column kept boolean not null default false;

comment on column public.entity_versions.kept is
  '471: something names this version (an approval), so a quick edit after it adds a version instead of folding into it.';

create or replace function internal.snapshot_entity_version() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  actor uuid := internal.actor_id();
  next_version integer;
  latest record;
  undebounced boolean;
begin
  -- 388: `execute function internal.snapshot_entity_version('undebounced')`
  -- never folds. Any other argument is a typo that would silently keep the
  -- debounce, so it fails loudly instead.
  undebounced := TG_NARGS = 1 and TG_ARGV[0] = 'undebounced';
  if TG_NARGS > 0 and not undebounced then
    raise exception 'snapshot_entity_version: unknown trigger arguments % on %', TG_ARGV, TG_TABLE_NAME
      using errcode = '22023';
  end if;

  -- Nothing changed materially → no version, no snapshot.
  if to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then
    return new;
  end if;

  if actor is null then
    select created_by into actor from public.entities where id = new.entity_id;
  end if;

  select version + 1 into next_version from public.entities where id = new.entity_id for update;

  select entity_id, version, changed_by, changed_at, kept into latest
    from public.entity_versions
   where entity_id = new.entity_id
   order by version desc
   limit 1;

  if not undebounced
     and latest.entity_id is not null
     and not latest.kept  -- 471
     and latest.changed_by is not distinct from actor
     and latest.changed_at > now() - internal.version_debounce_window() then
    -- Debounced: fold this edit into the open snapshot. `version` still advances
    -- on the envelope so optimistic concurrency stays honest.
    update public.entities
       set version = next_version, activity_at = now(), updated_at = now()
     where id = new.entity_id;
    update public.entity_versions
       set version = next_version,
           snapshot = internal.entity_snapshot(new.entity_id),
           changed_at = now()
     where entity_id = new.entity_id and version = latest.version
       and not kept;
    -- 471: an approval that held the space's event row while this edit waited
    -- for it has kept that version since it was read above.
    if not found then
      insert into public.entity_versions(entity_id, version, snapshot, changed_by)
      values (new.entity_id, next_version, internal.entity_snapshot(new.entity_id), actor);
    end if;
  else
    update public.entities
       set version = next_version, activity_at = now(), updated_at = now()
     where id = new.entity_id;
    insert into public.entity_versions(entity_id, version, snapshot, changed_by)
    values (new.entity_id, next_version, internal.entity_snapshot(new.entity_id), actor);
  end if;
  return new;
end
$$;

create or replace function internal.prune_entity_versions(keep integer default 50)
returns bigint language plpgsql set search_path = public, internal, pg_temp as $$
declare removed bigint;
begin
  with ranked as (
    select entity_id, version, row_number() over (partition by entity_id order by version desc) as rn
      from public.entity_versions
  )
  delete from public.entity_versions v
   using ranked r
   where v.entity_id = r.entity_id and v.version = r.version and r.rn > greatest(keep, 1)
     and not v.kept;  -- 471
  get diagnostics removed = row_count;
  return removed;
end
$$;

reset role;
