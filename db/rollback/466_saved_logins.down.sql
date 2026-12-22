-- =============================================================================
-- ROLLBACK for 466_saved_logins.sql — NOT a migration (db/migrate.mjs never
-- reads this directory). Run by hand, as the migration owner, after the server
-- runs a build without saved logins:
--
--   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/466_saved_logins.down.sql
--   psql "$OWNER_URL" -c "delete from public.applied_migrations where filename = '466_saved_logins.sql'"
--
-- THIS DELETES EVERY SAVED LOGIN and its history of use. Nobody can read a
-- password back out first, so people have to add their logins again. To switch
-- the feature off and keep the rows, run the older build and leave these tables.
-- =============================================================================

drop trigger if exists members_drop_saved_logins on public.members;
drop function if exists
  public.list_saved_logins(uuid), public.prepare_saved_login(uuid, text, text),
  public.save_saved_login(uuid, uuid, text, text, text, text, text, bytea, bytea, bytea, bytea),
  public.update_saved_login(uuid, text, text, boolean), public.delete_saved_login(uuid), public.answer_saved_login_link(uuid, uuid),
  public.find_saved_logins(uuid, text, uuid), public.use_saved_login(uuid, uuid, text, uuid, uuid),
  public.use_saved_login_code_key(uuid, uuid, uuid), public.finish_saved_login_use(uuid, uuid, text, uuid),
  internal.drop_saved_logins_of_member(), internal.saved_login_json(public.saved_logins, uuid),
  internal.saved_login_usable(public.saved_logins, uuid),
  internal.saved_login_person(uuid), internal.saved_login_agent(uuid, uuid), internal.saved_login_asker(uuid),
  internal.saved_login_group(uuid), internal.saved_login_request(uuid, timestamptz),
  internal.saved_login_message(public.messages, uuid), internal.saved_login_sender(uuid),
  internal.bridge_ids_on_connections(uuid[]);
drop table if exists public.saved_login_answers, public.saved_login_uses, public.saved_logins;
