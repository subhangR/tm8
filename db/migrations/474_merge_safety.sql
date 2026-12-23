-- =============================================================================
-- 474  MERGING IS SAFE: a commit's checks are its own, and an agent asks its
--      person. Task 01a29f47-5c65.
--
-- 1. pull_requests.ci_status is about head_sha, and could be about another
--    commit. It outlived a push: both tracking jobs wrote the new head first
--    and its checks after, and no verdict when that second read failed or found
--    no check yet (306). And a call of its own wrote the verdict without saying
--    which commit it was about, so a late one landed on whatever commit was the
--    head by then. Now it is what the stored check runs of the head commit add
--    up to, and nothing else: apply_pr_check_facts writes it itself, only while
--    its commit is the head, and a head that moves takes the verdict of the
--    commit it moves to, which is none until that is read, whoever moves it
--    (entities.patch too).
--    A merge does not rest on this column: it asks GitHub at that moment
--    (tracking-write.ts). The column is what the button and an agent go by.
--
-- 2. Only a person merges; the server refuses an agent session before it gets
--    here. request_pull_request_merge puts the question to the member that
--    session acts for: a tm8 signal on the pull request, like 406's loop
--    approval, so opening it opens the pull request, and tm8 clears it itself
--    when the pull request is merged or closed, in tm8 or on GitHub.
--    One open request for each pull request and person. It names the commit the
--    button is for: asked again, or when the head moves, the same row says so.
--    record_pull_request_merge writes down a merge made in tm8 from GitHub's
--    answer: most linked repositories tm8 cannot read, so it would never see it.
--
-- 3. The attention functions learn about that request. It is the one signal a
--    person answers, so however it is put away the session that asked hears of
--    it: the note, or without one that this was not a yes. And 266's "system
--    rows are deduped by signal_key only, never by reason" becomes true of
--    264's index: two people asked from one chat are asked the same thing.
--    Of every request tm8 raised itself (signal_key), a loop's approval as much
--    as this one: it reads and ranks as tm8 raised it, where any session could
--    reword it before its person read it. A person may still change the points.
--    Of every request: an answer is in the words of whoever gave it, to the
--    question they read. Any session could put another note in its place, or
--    another question above it, in the seconds before it is sent. And a note
--    left on an open request went out as the answer of whoever settled it by its
--    id without one.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. The checks belong to the head commit.
-- -----------------------------------------------------------------------------
-- 103's rollup. Null, not 'passing', when nothing was reported.
create function internal.check_facts_verdict(p_pr_entity_id uuid, p_sha text) returns text
language sql stable set search_path = public, internal, pg_temp as $$
  select case when count(*) = 0 then null
              when bool_or(internal.check_conclusion_is_failure(conclusion)) then 'failing'
              when bool_or(status <> 'completed') then 'pending'
              else 'passing' end
    from public.pr_check_facts where pr_entity_id = p_pr_entity_id and head_sha = lower(p_sha)
$$;
revoke all on function internal.check_facts_verdict(uuid, text) from public;

create function internal.pull_request_checks_follow_head() returns trigger
language plpgsql set search_path = public, internal, pg_temp as $$
begin
  new.ci_status := internal.check_facts_verdict(new.entity_id, new.head_sha);
  return new;
end
$$;
revoke all on function internal.pull_request_checks_follow_head() from public;

create trigger pull_requests_checks_follow_head
before update of head_sha on public.pull_requests
for each row when (lower(new.head_sha) is distinct from lower(old.head_sha))
execute function internal.pull_request_checks_follow_head();

-- Rows from before this rule.
update public.pull_requests
   set ci_status = internal.check_facts_verdict(entity_id, head_sha)
 where state in ('open', 'draft') and ci_status is distinct from internal.check_facts_verdict(entity_id, head_sha);

-- The watcher keeps the validator of the checks by pull request now, so these have no reader left.
delete from public.provider_etags where resource_key like 'gh:checks:%@%';

-- -----------------------------------------------------------------------------
-- 2. Asking a person to merge.
-- -----------------------------------------------------------------------------
-- The commit the button is for: the head tm8 last read, or the one asked for while it has read none.
create function internal.merge_request_words(pr public.pull_requests, p_commit text default null) returns text
language sql stable set search_path = public, internal, pg_temp as $$
  select format('Merge %s#%s%s Only a person can.', pr.repo, pr.number,
    case when coalesce(pr.head_sha, p_commit) is null then '? tm8 has not read which commit it is at.'
         else format(' at commit %s?', left(lower(coalesce(pr.head_sha, p_commit)), 7)) end)
$$;
revoke all on function internal.merge_request_words(public.pull_requests, text) from public;

create function public.request_pull_request_merge(p_pull_request_id uuid, p_commit text, p_source_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  e public.entities := internal.live_entity(p_pull_request_id, 'pull_request');
  pr public.pull_requests;
  asker uuid;
  person uuid;
  words text;
  r record;
begin
  perform internal.require_space_member(e.space_id);
  asker := internal.resolve_actor(null, e.space_id);
  perform internal.bind_actor(asker);
  if p_commit !~* '^[0-9a-f]{7,64}$' then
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
  person := internal.current_member_id(e.space_id);
  words := internal.merge_request_words(pr, p_commit);
  select * into r from internal.raise_attention_signal(e.space_id, p_pull_request_id, 'merge:' || person,
    words, 'high', 'approve', asker, null, p_source_session_id);
  -- 277 gives a new row to whoever started the session; an open one still says what was asked before, and by whom.
  update public.attention_requests
     set assignee_id = person, reason = words, source_session_id = p_source_session_id, version = version + 1
   where id = r.request_id
     and (assignee_id, reason, source_session_id) is distinct from (person, words, p_source_session_id);
  if found then
    update public.entities set activity_at = now(), updated_at = clock_timestamp() where id = p_pull_request_id;
  end if;
  return jsonb_build_object('requestId', r.request_id, 'created', r.created,
    'commit', lower(coalesce(pr.head_sha, p_commit)));
end
$$;
revoke all on function public.request_pull_request_merge(uuid, text, uuid) from public;
grant execute on function public.request_pull_request_merge(uuid, text, uuid) to tm8_app;

create function internal.merge_requests_follow_pull_request() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if new.state in ('merged', 'closed') then
    perform internal.clear_attention_signal(new.space_id, ar.signal_key, new.entity_id, 'The pull request is ' || new.state)
       from public.attention_requests ar
      where ar.entity_id = new.entity_id and ar.status in ('open', 'acknowledged') and starts_with(ar.signal_key, 'merge:');
    return null;
  end if;
  update public.attention_requests
     set reason = internal.merge_request_words(new), version = version + 1
   where entity_id = new.entity_id and status in ('open', 'acknowledged') and starts_with(signal_key, 'merge:')
     and reason <> internal.merge_request_words(new);
  if found then
    update public.entities set activity_at = now(), updated_at = clock_timestamp()
     where id = new.entity_id and deleted_at is null;
  end if;
  return null;
end
$$;
revoke all on function internal.merge_requests_follow_pull_request() from public;

create trigger pull_requests_merge_requests_follow
after update of state, head_sha on public.pull_requests
for each row when (new.state is distinct from old.state or new.head_sha is distinct from old.head_sha)
execute function internal.merge_requests_follow_pull_request();

create function public.record_pull_request_merge(p_pull_request_id uuid, p_commit text, p_merge_commit text)
returns void language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  e public.entities := internal.live_entity(p_pull_request_id, 'pull_request');
  actor uuid;
begin
  perform internal.require_space_member(e.space_id);
  perform internal.require_human_auth_kind();
  actor := internal.resolve_actor(null, e.space_id);
  perform internal.bind_actor(actor);
  update public.pull_requests set state = 'merged', updated_at = now() where entity_id = p_pull_request_id;
  perform internal.record_activity(e.space_id, p_pull_request_id, actor, 'updated', null,
    jsonb_build_object('kind', 'pull_request', 'change', 'merged', 'commit', p_commit, 'mergeCommit', p_merge_commit));
end
$$;
revoke all on function public.record_pull_request_merge(uuid, text, text) from public;
grant execute on function public.record_pull_request_merge(uuid, text, text) to tm8_app;

-- -----------------------------------------------------------------------------
-- 3. What the functions of 103 and 265 learn, each in the line it is about. create or replace keeps owner and grants.
-- -----------------------------------------------------------------------------
-- A person, signed in. A caller through a space link, and a tool run (a `cli` session bound to a work session), act as
-- the member without being them.
create function internal.caller_is_person() returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(internal.claim_text('tm8.auth_kind'), '') in ('browser', 'cli')
     and internal.claim_text('tm8.work_session_id') is null
$$;
revoke all on function internal.caller_is_person() from public;

create function internal.settled_by_caller(ar public.attention_requests, p_actor uuid) returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(ar.resolved_by = p_actor, false)
     and (internal.caller_is_person() or exists (select 1 from public.team_members t where t.entity_id = p_actor))
$$;
revoke all on function internal.settled_by_caller(public.attention_requests, uuid) from public;

drop index public.attention_requests_open_session_reason_uq;
create unique index attention_requests_open_session_reason_uq
  on public.attention_requests(entity_id, source_session_id, md5(reason))
  where status = 'open' and source_session_id is not null and signal_key is null;

do $patch$
declare
  p record;
  src text;
begin
  for p in select * from (values
    ('public.apply_pr_check_facts(uuid,text,jsonb)'::regprocedure,
     $old$  rollup := case
              when total_count = 0 then null
              when failing_count > 0 then 'failing'
              when pending_count > 0 then 'pending'
              else 'passing'
            end;
$old$,
     $new$  rollup := internal.check_facts_verdict(p_pr_entity_id, sha);
  -- 474: a verdict on this commit is the pull request's only while this commit is its head.
  update public.pull_requests
     set ci_status = rollup, fetched_at = now(), updated_at = now()
   where entity_id = p_pr_entity_id and lower(head_sha) = sha;
$new$),
    ('public.create_attention_request(uuid,text,integer,uuid,text,uuid,text,text,uuid)'::regprocedure,
     $old$      where status = 'open' and source_session_id is not null
    do nothing$old$,
     $new$      where status = 'open' and source_session_id is not null and signal_key is null
    do nothing$new$),
    ('public.create_attention_request(uuid,text,integer,uuid,text,uuid,text,text,uuid)'::regprocedure,
     $old$md5(reason) = md5(reason_text) and status = 'open'$old$,
     $new$md5(reason) = md5(reason_text) and status = 'open' and signal_key is null$new$),
    ('public.resolve_attention_root(uuid,text,uuid,text,uuid)'::regprocedure,
     $old$case when ar.origin = 'system' then null$old$,
     $new$case when ar.origin = 'system' and starts_with(ar.signal_key, 'merge:') is not true then null$new$),
    ('public.update_attention_request(uuid,integer,text,integer,text,text,uuid,text)'::regprocedure,
     $old$  if p_points is not null and p_points not between 1 and 100 then$old$,
     $new$  if current.signal_key is not null
     and (btrim(p_reason) <> current.reason or (p_points <> current.points and not internal.caller_is_person())) then
    raise exception 'tm8 raised this attention request: nobody else words it, and only a person changes its points'
      using errcode = '42501';
  end if;
  -- Reopened it can be asked anew, which takes the answer back.
  if current.status not in ('open', 'acknowledged')
     and (p_resolution_note is not null or p_status in ('resolved', 'dismissed') or (p_reason is not null and p_status is distinct from 'open'))
     and not internal.settled_by_caller(current, actor) then
    raise exception 'only the one who settled an attention request can change its answer, or the question it was given to' using errcode = '42501';
  end if;
  if p_points is not null and p_points not between 1 and 100 then$new$),
    ('public.update_attention_request(uuid,integer,text,integer,text,text,uuid,text)'::regprocedure,
     $old$case when p_resolution_note is null then resolution_note else p_resolution_note end$old$,
     $new$case
             -- 474: the call that settles a request gives the answer, also when it gives none; opened again it has none.
             when p_resolution_note is null and coalesce(p_status, '') not in ('resolved', 'dismissed', 'open') then resolution_note
             else p_resolution_note
           end$new$),
    ('public.update_attention_request(uuid,integer,text,integer,text,text,uuid,text)'::regprocedure,
     $old$  result := jsonb_build_object(
    'attentionRequestId', p_request_id,$old$,
     $new$  -- 474: a request to merge, settled by its id, takes the road resolve_attention_root gives an answer.
  if p_status in ('resolved', 'dismissed') and current.status in ('open', 'acknowledged')
     and starts_with(current.signal_key, 'merge:') then
    update public.attention_requests
       set resolution_batch_id = gen_random_uuid(), note_deliver_after = clock_timestamp() + interval '8 seconds'
     where id = p_request_id;
  end if;

  result := jsonb_build_object(
    'attentionRequestId', p_request_id,$new$),
    ('public.list_due_attention_notes(integer)'::regprocedure,
     $old$ar.status = 'resolved'$old$,
     $new$(ar.status = 'resolved' or (ar.status = 'dismissed' and starts_with(ar.signal_key, 'merge:')))$new$),
    ('public.deliver_attention_batch(uuid)'::regprocedure,
     $old$ar.status = 'resolved'$old$,
     $new$(ar.status = 'resolved' or (ar.status = 'dismissed' and starts_with(ar.signal_key, 'merge:')))$new$),
    ('public.deliver_attention_batch(uuid)'::regprocedure,
     $old$      body := body || E'\n\n' || target.note;
    end if;$old$,
     $new$      body := body || E'\n\n' || target.note;
    elsif exists (select 1 from public.attention_requests m join public.pull_requests pr on pr.entity_id = m.entity_id
                   where m.id = any(target.ids) and starts_with(m.signal_key, 'merge:') and pr.state <> 'merged') then
      body := body || E'\n\nNothing was merged in tm8, and this is not a yes to merging.';
    end if;$new$)
  ) v(fn, old_text, new_text) loop
    src := pg_get_functiondef(p.fn);
    if position(p.old_text in src) = 0 then
      raise exception '474: % no longer has the line this migration changes', p.fn;
    end if;
    execute replace(src, p.old_text, p.new_text);
  end loop;
end
$patch$;

reset role;
