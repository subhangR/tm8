-- =============================================================================
-- 474  MERGING IS SAFE: a commit's checks are its own, and an agent asks its
--      person. Task 01a29f47-5c65.
--
-- 1. pull_requests.ci_status is about head_sha. It outlived a push: both
--    tracking jobs write the new head first and its checks after, and write no
--    verdict when that second read fails or finds no check yet (306). So a
--    branch that had just moved still read 'passing', from the commit before,
--    and the merge door let the new commit through unread. The rule sits on the
--    table, so it also holds for a head written by hand (entities.patch).
--
-- 2. Only a person merges; the server refuses an agent session before it gets
--    here. request_pull_request_merge puts the question to the member that
--    session acts for: a tm8 signal on the pull request, like 406's loop
--    approval, so opening it opens the pull request and tm8 clears it itself
--    when the pull request is merged or closed, in tm8 or on GitHub. One open
--    request per pull request: the same commit again, from any session, is the
--    same request, and a newer commit replaces it.
--    settle_pull_request_merge answers it when a person merges in tm8: most
--    linked repositories tm8 cannot read, so it never sees them merged.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. The checks belong to the head commit.
-- -----------------------------------------------------------------------------
create function internal.pull_request_checks_follow_head() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  new.ci_status := null;
  return new;
end
$$;
revoke all on function internal.pull_request_checks_follow_head() from public;

-- A writer that knows the new commit's checks writes them after its head, as both tracking jobs do.
create trigger pull_requests_checks_follow_head
before update of head_sha on public.pull_requests
for each row when (lower(new.head_sha) is distinct from lower(old.head_sha)
                   and new.ci_status is not distinct from old.ci_status)
execute function internal.pull_request_checks_follow_head();

-- Rows whose head moved before this rule. pr_check_facts holds only the last commit whose checks were read (306).
update public.pull_requests pr
   set ci_status = null
 where pr.state in ('open', 'draft') and pr.ci_status is not null
   and not exists (select 1 from public.pr_check_facts f
                    where f.pr_entity_id = pr.entity_id and f.head_sha = lower(pr.head_sha));

-- -----------------------------------------------------------------------------
-- 2. Asking a person to merge.
-- -----------------------------------------------------------------------------
-- Clear a pull request's open merge requests, but for the one keyed p_keep.
create function internal.clear_merge_requests(p_pull_request_id uuid, p_space_id uuid, p_note text, p_keep text default null)
returns void language plpgsql set search_path = public, internal, pg_temp as $$
begin
  perform internal.clear_attention_signal(p_space_id, ar.signal_key, p_pull_request_id, p_note)
     from (select distinct signal_key from public.attention_requests
            where entity_id = p_pull_request_id and status in ('open', 'acknowledged')
              and starts_with(signal_key, 'merge:') and signal_key is distinct from p_keep) ar;
end
$$;
revoke all on function internal.clear_merge_requests(uuid, uuid, text, text) from public;

create function public.request_pull_request_merge(p_pull_request_id uuid, p_commit text, p_source_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  e public.entities := internal.live_entity(p_pull_request_id, 'pull_request');
  pr public.pull_requests;
  asker uuid;
  sha text := lower(p_commit);
  key text := 'merge:' || coalesce(lower(p_commit), 'not read');
  r record;
begin
  perform internal.require_space_member(e.space_id);
  asker := internal.resolve_actor(null, e.space_id);
  perform internal.bind_actor(asker);
  if sha !~ '^[0-9a-f]{7,64}$' then
    raise exception 'a commit is 7 to 64 hexadecimal characters' using errcode = '22023';
  end if;
  if p_source_session_id is not null and not exists (
    select 1 from public.entities s
     where s.id = p_source_session_id and s.space_id = e.space_id
       and s.kind in ('work_session', 'chat') and s.deleted_at is null
  ) then
    raise exception 'the asking session is not in this space' using errcode = '42501';
  end if;

  -- Two sessions asking at once take turns here, so they end with one request.
  select * into pr from public.pull_requests where entity_id = p_pull_request_id for update;
  perform internal.clear_merge_requests(p_pull_request_id, e.space_id, 'Asked again for another commit', key);
  select * into r from internal.raise_attention_signal(e.space_id, p_pull_request_id, key,
    format('Merge %s#%s%s Only a person can.', pr.repo, pr.number,
           case when sha is null then '? tm8 has not read which commit it is at.' else format(' at commit %s?', left(sha, 7)) end),
    'high', 'approve', asker, null, p_source_session_id);
  update public.attention_requests set assignee_id = internal.current_member_id(e.space_id)
   where id = r.request_id and assignee_id is null;
  return jsonb_build_object('requestId', r.request_id, 'created', r.created);
end
$$;
revoke all on function public.request_pull_request_merge(uuid, text, uuid) from public;
grant execute on function public.request_pull_request_merge(uuid, text, uuid) to tm8_app;

create function public.settle_pull_request_merge(p_pull_request_id uuid)
returns void language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare e public.entities := internal.live_entity(p_pull_request_id, 'pull_request');
begin
  perform internal.require_space_member(e.space_id);
  perform internal.require_human_auth_kind();
  perform internal.clear_merge_requests(p_pull_request_id, e.space_id, 'Merged in tm8');
end
$$;
revoke all on function public.settle_pull_request_merge(uuid) from public;
grant execute on function public.settle_pull_request_merge(uuid) to tm8_app;

create function internal.on_pull_request_settled() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.clear_merge_requests(new.entity_id, new.space_id, 'The pull request is ' || new.state);
  return null;
end
$$;
revoke all on function internal.on_pull_request_settled() from public;

create trigger pull_requests_clear_merge_requests
after update of state on public.pull_requests
for each row when (new.state in ('merged', 'closed') and new.state is distinct from old.state)
execute function internal.on_pull_request_settled();

reset role;
