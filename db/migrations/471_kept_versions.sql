-- =============================================================================
-- 471  A STORED VERSION CAN BE KEPT.
--
-- Edits by one actor within five minutes fold into one stored version (001's
-- debounce): the latest `entity_versions` row is renumbered and its snapshot
-- overwritten. An approval (472) names the version a person approved. If its
-- author edits again within those minutes, that version is gone, and nobody can
-- read what was approved.
--
-- `entity_versions.kept` marks a version that something names. It is not folded:
-- the next edit adds its own row. Everything else folds as before.
--
-- SHARED-OBJECT NOTICE: internal.snapshot_entity_version is 388's body VERBATIM
-- plus the two lines that read `kept`. Whoever replaces it next copies this one.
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
     where entity_id = new.entity_id and version = latest.version;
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

reset role;
