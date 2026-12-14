-- Shared-space peers can read user_profiles (008). Keep contact details in
-- separate, account-scoped storage with no app-role table access, no events
-- and no copies in display profiles, authentication data or command results.
set role tm8_graph_owner;

create table internal.identity_profile_contacts (
  identity_id text primary key references public.accounts(identity_id) on delete cascade,
  contacts jsonb not null check (
    jsonb_typeof(contacts) = 'object'
    and contacts - array['email', 'phone', 'linkedin', 'github'] = '{}'::jsonb
    and char_length(contacts ->> 'email') <= 320
    and char_length(contacts ->> 'phone') <= 40
    and char_length(contacts ->> 'linkedin') <= 512
    and char_length(contacts ->> 'github') <= 100
  )
);
revoke all on internal.identity_profile_contacts from public, tm8_app;

create function public.get_identity_profile_contacts()
returns jsonb language plpgsql stable security definer
set search_path = public, internal, pg_temp as $$
declare
  caller text := internal.require_identity();
begin
  perform internal.require_human_auth_kind();
  return coalesce((select contacts from internal.identity_profile_contacts
                    where identity_id = caller), '{}'::jsonb);
end
$$;

-- Keep 067's five-argument operation and response intact. For a combined
-- edit, take the same replay lock before changing either half of the form.
-- Do not echo private fields in the result that 067 stores for retries.
create function public.update_identity_profile_with_contacts(
  p_display_name text, p_avatar text, p_email text, p_global_id text,
  p_client_mutation_id text, p_contacts jsonb
) returns jsonb language plpgsql security definer
set search_path = public, internal, pg_temp as $$
declare
  caller text := internal.require_identity();
  result jsonb;
begin
  perform internal.require_human_auth_kind();
  perform internal.require_replay_principal(p_client_mutation_id);
  result := internal.ledger_replay(p_client_mutation_id, 'identity.profile.update');
  if result is not null then return result; end if;

  -- The contract validates formats. SQL also bounds stored values and
  -- accepts only string patches and explicit nulls (remove this key).
  if jsonb_typeof(p_contacts) is distinct from 'object'
     or p_contacts - array['email', 'phone', 'linkedin', 'github'] <> '{}'::jsonb
     or exists (select from jsonb_each(p_contacts)
                 where jsonb_typeof(value) not in ('string', 'null') or value = '""'::jsonb) then
    raise exception 'invalid profile contacts' using errcode = '22023';
  end if;
  insert into internal.identity_profile_contacts as existing (identity_id, contacts)
  values (caller, jsonb_strip_nulls(p_contacts))
  on conflict (identity_id) do update
    set contacts = jsonb_strip_nulls(existing.contacts || p_contacts);

  if coalesce(p_display_name, p_avatar, p_email, p_global_id) is not null then
    return public.update_identity_profile(
      p_display_name, p_avatar, p_email, p_global_id, p_client_mutation_id);
  end if;

  -- A private-only edit should not touch even the shared profile timestamp.
  select jsonb_build_object('identityId', caller, 'displayName', p.display_name,
                            'avatar', p.avatar, 'email', p.email, 'globalId', p.global_id)
    into result from public.user_profiles p where p.identity_id = caller;
  return internal.ledger_record(p_client_mutation_id, 'identity.profile.update', result);
end
$$;

revoke all on function public.get_identity_profile_contacts() from public;
grant execute on function public.get_identity_profile_contacts() to tm8_app;
revoke all on function public.update_identity_profile_with_contacts(text,text,text,text,text,jsonb) from public;
grant execute on function public.update_identity_profile_with_contacts(text,text,text,text,text,jsonb) to tm8_app;

reset role;
