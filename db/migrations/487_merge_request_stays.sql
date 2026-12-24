-- =============================================================================
-- 487  ONLY A PERSON PUTS AWAY A REQUEST TO MERGE.
--
-- An agent cannot merge, so it asks its person (474). But any session could put
-- the request away before that person had seen it, the one that asked it too: a
-- ready pull request then waited for nobody. An approval of a craft refuses that
-- (473), and so does a request to merge from here on.
--
-- By its id an agent is told so. When it resolves everything on the pull request,
-- the rest is settled and this one stays. To a person nothing changes. tm8 clears it
-- by itself as before, once the pull request is merged or closed, and asking again
-- is still the same request, with the commit of now.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create function internal.merge_request_put_away() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if internal.caller_is_person() then return new; end if;
  if new.resolution_batch_id is not null then return null; end if;
  raise exception 'only a person puts away a request to merge' using errcode = '42501',
    detail = jsonb_build_object('reason', 'human_session_required')::text;
end
$$;
revoke all on function internal.merge_request_put_away() from public;
create trigger attention_requests_merge_put_away before update on public.attention_requests
for each row when (starts_with(old.signal_key, 'merge:') and new.status in ('resolved', 'dismissed') and old.status is distinct from new.status)
execute function internal.merge_request_put_away();

-- The list says beforehand which requests Resolve leaves open for the caller (475). create or replace keeps owner and grants.
do $patch$
declare
  old_text constant text := $old$  if starts_with(p_signal_key, 'bridge_memory_proposal:') is not true then return false; end if;$old$;
  src text := pg_get_functiondef('internal.attention_stays_open(text,uuid,uuid)'::regprocedure);
begin
  if position(old_text in src) = 0 then
    raise exception '487: internal.attention_stays_open no longer has the line this migration changes';
  end if;
  execute replace(src, old_text, $new$  if starts_with(p_signal_key, 'merge:') then return not internal.caller_is_person(); end if;
$new$ || old_text);
end
$patch$;

reset role;
