-- =============================================================================
-- 463 — Remove the Secure Vault's database objects (owner direction 2026-12-19,
-- task 01a28de1-3e10). Undoes 450 (schema vault, three NOLOGIN roles) and 451
-- (internal.vault_notify). 450 and 451 stay in the chain, unedited.
--
-- The vault shipped off (TM8_VAULT_MODE unset) and never held member data:
-- measured read-only on prod before this was written, every vault.* table was
-- empty except vault.audit_head's genesis row (seq 0, zero hash), no broker
-- login role held tm8_vault_broker, and notifications held no 'vault_%' row.
-- Inbox rows of a 'vault_%' kind, if a node has any, are left alone: they are
-- ordinary notifications and render without the function.
--
-- Safe to apply on any database, at any point after 451, any number of times,
-- concurrently with other databases on one cluster (test suites do exactly that):
--   * every drop is `if exists`;
--   * roles are cluster-global. A vault role that still owns objects in ANOTHER
--     database (one not yet migrated past 463) is kept, with the migrator's own
--     membership, so that database's 463 can still drop its schema and then the
--     role. A role another apply dropped first is not an error.
-- =============================================================================

drop function if exists internal.vault_notify(uuid, uuid, text, uuid, jsonb, timestamptz);

drop schema if exists vault cascade;

do $roles$
declare
  r text;
  m record;
begin
  foreach r in array array['tm8_vault_audit_writer', 'tm8_vault_broker', 'tm8_vault_owner'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    -- Memberships first. A deployment grants tm8_vault_broker to the broker's
    -- login role by hand, and 450 granted tm8_vault_owner and
    -- tm8_vault_audit_writer to its migrator. Hand-made grants go now; the
    -- migrator's goes with the role below, or is kept with it (see header).
    for m in
      select mr.rolname as member
        from pg_auth_members am
        join pg_roles vr on vr.oid = am.roleid
        join pg_roles mr on mr.oid = am.member
       where vr.rolname = r and mr.rolname <> current_user
    loop
      begin
        execute format('revoke %I from %I cascade', r, m.member);
      exception when undefined_object then null;
      end;
    end loop;
    -- 450 grants a vault role no membership in anything; revoke any anyway.
    for m in
      select gr.rolname as granted
        from pg_auth_members am
        join pg_roles gr on gr.oid = am.roleid
        join pg_roles vr on vr.oid = am.member
       where vr.rolname = r
    loop
      begin
        execute format('revoke %I from %I cascade', m.granted, r);
      exception when undefined_object then null;
      end;
    end loop;
    begin
      execute format('drop role if exists %I', r);
    exception
      when dependent_objects_still_exist then null;  -- another database still has a vault
      when undefined_object then null;               -- a concurrent apply dropped it
    end;
  end loop;
end
$roles$;
