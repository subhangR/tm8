-- =============================================================================
-- 475  WHAT A PERSON ANSWERS: only what they saw, to whoever asked, in their own
--      name. And every request tm8 raises carries its mark.
--      Tasks 01a2a25b-6ea5, 01a2a05e-a005.
--
-- 1. ONLY WHAT THEY SAW. resolve_attention_root takes the requests the person
--    had in front of them, each in its version, and settles those that are still
--    so. What changed or came in since stays open, and the answer says which.
--    A caller that names none settles everything open on the root, as before.
--
-- 2. TO WHOEVER ASKED. An agent that asked through tm8 waits for the answer: to
--    merge (474), and now for what a loop may not do itself (406). It hears of it
--    however the request is put away. No answer lets a loop do it: the guard
--    refuses every session of that loop, and the message says so.
--    A note is never written for nobody. It goes to the sessions that asked. When
--    tm8 raised the request and no session asked, it stands on the work item.
--    It stays in tm8: a note about something on a bridge is on the bridge's page
--    and does not go out to the group.
--
-- 3. IN THEIR OWN NAME. What acts as a member without being that person settles
--    nothing in their name, and takes no answer back. A teammate settles in its
--    own, as before.
--
-- 4. ITS MARK. A request of tm8 has a signal key, and that is now a rule of the
--    table. The last one without it, to sign in to a space link again, goes
--    through the signal writers (266) like the others. So 474's rule covers its
--    words, it is asked of the member whose login it is, and it is gone once they
--    are signed in or took the link away.
--
-- 5. WHAT ONE PLACE ALONE ANSWERS. An offered bridge (424) and a proposed memory
--    (416) are decided on the bridge's page. Resolving everything on the bridge
--    leaves their requests open, for anyone, as 473 has it for an approval of a
--    craft. A member who may not decide a proposed memory puts their own request
--    away: each member of the group has one. The list says which stay.
--
-- 6. WHERE A QUESTION COUNTS. A question on a session counts on the task the
--    session works on, and on the session itself once that work has ended (302).
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- Who asks, and who answers.
-- -----------------------------------------------------------------------------
create function internal.attention_asker_waits(p_signal_key text) returns boolean
language sql immutable set search_path = public, internal, pg_temp as $$
  select coalesce(starts_with(p_signal_key, 'merge:') or starts_with(p_signal_key, 'loop.approval:'), false)
$$;
revoke all on function internal.attention_asker_waits(text) from public;

-- What acts as a member without being that person: a tool run, a caller through
-- a space link, an agent's session without a teammate of its own.
create function internal.require_own_answer(p_actor uuid) returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if (internal.claim_text('tm8.work_session_id') is not null or internal.claim_text('tm8.via_link') is not null
      or coalesce(internal.claim_text('tm8.auth_kind'), '') in ('link', 'agent', 'agent_runtime'))
     and exists (select 1 from public.members m where m.entity_id = p_actor) then
    raise exception 'only a person answers an attention request in a member''s name' using errcode = '42501',
      detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
end
$$;
revoke all on function internal.require_own_answer(uuid) from public;

-- -----------------------------------------------------------------------------
-- What one place alone answers.
-- -----------------------------------------------------------------------------
-- Whether Resolve leaves a request open for the caller. A proposed memory waits
-- for a member who may decide it. Decided or expired, its requests end with it.
create function internal.attention_stays_open(p_signal_key text, p_space_id uuid, p_assignee_id uuid) returns boolean
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare proposal public.bridge_memory_proposals;
begin
  if starts_with(p_signal_key, 'craft_approval:') or starts_with(p_signal_key, 'bridge.handover:') then return true; end if;
  if starts_with(p_signal_key, 'bridge_memory_proposal:') is not true then return false; end if;
  select * into proposal from public.bridge_memory_proposals where id = split_part(p_signal_key, ':', 2)::uuid;
  if proposal.id is null or proposal.status <> 'pending' or proposal.expires_at <= now() then return false; end if;
  return not (internal.caller_is_person() and coalesce(p_assignee_id = internal.current_member_id(p_space_id), false)
              and not internal.bridge_memory_proposal_can_decide(proposal));
end
$$;
revoke all on function internal.attention_stays_open(text, uuid, uuid) from public;
grant execute on function internal.attention_stays_open(text, uuid, uuid) to tm8_app;

-- 473's rule for the bridge's own: with everything on the item it stays, by its id the one who was asked puts it away.
create function internal.bridge_request_put_away() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  if not internal.attention_stays_open(old.signal_key, old.space_id, old.assignee_id) then return new; end if;
  if new.resolution_batch_id is not null then return null; end if;
  if internal.caller_is_person() and old.assignee_id = internal.current_member_id(old.space_id) then return new; end if;
  raise exception 'only the person who was asked puts this request away: it is answered on the bridge''s page' using errcode = '42501',
    detail = jsonb_build_object('reason', 'human_session_required')::text;
end
$$;
revoke all on function internal.bridge_request_put_away() from public;
create trigger attention_requests_bridge_put_away before update on public.attention_requests
for each row when ((starts_with(old.signal_key, 'bridge.handover:') or starts_with(old.signal_key, 'bridge_memory_proposal:'))
  and new.status in ('resolved', 'dismissed') and old.status is distinct from new.status)
execute function internal.bridge_request_put_away();

-- -----------------------------------------------------------------------------
-- The answer. 265's function with 474's change, the requests it is for, and
-- where its note goes. Dropped first: beside a sixth argument with a default, a
-- call with five would fit both.
-- -----------------------------------------------------------------------------
drop function public.resolve_attention_root(uuid, text, uuid, text, uuid);

create function public.resolve_attention_root(
  p_entity_id uuid,
  p_resolution_note text default null,
  p_actor_id uuid default null,
  p_client_mutation_id text default null,
  p_resolution_batch_id uuid default null,
  -- [{"id", "version"}]: the requests this answers, as they were read. Null: every open one on the root.
  p_requests jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  replay jsonb;
  e public.entities;
  root uuid;
  actor uuid;
  batch uuid := coalesce(p_resolution_batch_id, gen_random_uuid());
  note text := nullif(btrim(coalesce(p_resolution_note, '')), '');
  touched uuid[];
  changed integer;
  goes boolean;
  result jsonb;
begin
  perform internal.require_replay_principal(p_client_mutation_id);
  replay := internal.ledger_replay(p_client_mutation_id, 'attentionRequests.resolveEntity');
  if replay is not null then
    perform internal.require_replay_principal(p_client_mutation_id);
    -- Pre-265 ledger rows carry only entityId (then always the requested id).
    perform internal.require_replay_subject(
      coalesce(replay->>'requestedEntityId', replay->>'entityId'), p_entity_id::text, 'entity');
    return replay;
  end if;

  e := internal.live_entity(p_entity_id);
  perform internal.require_space_member(e.space_id);
  actor := internal.resolve_actor(p_actor_id, e.space_id);
  perform internal.require_own_answer(actor);
  perform internal.bind_actor(actor);
  root := internal.attention_root_id(p_entity_id);

  if note is not null and char_length(note) > 1000 then
    raise exception 'attention resolution note must be at most 1000 characters' using errcode = '22023';
  end if;
  -- A client batch id names ONE resolve; reusing it would let Undo reopen
  -- somebody else's rows.
  -- Serializes two resolves that name the same client batch id, so the check
  -- below cannot pass twice and one batch never spans two roots.
  perform pg_advisory_xact_lock(hashtext('attention-batch:' || batch::text));
  if p_resolution_batch_id is not null
     and exists (select 1 from public.attention_requests where resolution_batch_id = p_resolution_batch_id) then
    perform internal.attention_conflict('batch_id_in_use', 'resolution batch id is already in use');
  end if;

  -- Open requests whose root is this root, and nothing else (265, invariant 1).
  -- A row that somebody is changing is waited for and then compared again, so
  -- the version answered is the one the person read.
  -- What tm8 raised itself ends with its condition, not with a note, and sends
  -- nothing by itself: unless its asker waits, or a note is there for a session.
  with settled as (
    update public.attention_requests ar
       set status = 'resolved', resolved_by = actor, resolved_at = now(),
           resolution_note = note, resolution_batch_id = batch,
           note_deliver_after = case
             when ar.origin <> 'system' or internal.attention_asker_waits(ar.signal_key)
                  or (note is not null and ar.source_session_id is not null) then clock_timestamp() + interval '8 seconds'
           end,
           note_message_id = null,
           version = version + 1
     where ar.entity_id = any(internal.attention_root_candidates(root))
       and ar.status in ('open', 'acknowledged')
       and internal.attention_root_id(ar.entity_id) = root
       and (p_requests is null or exists (
         select 1 from jsonb_to_recordset(p_requests) as saw(id uuid, version integer) where saw.id = ar.id and saw.version = ar.version))
    returning ar.entity_id, ar.note_deliver_after
  )
  select count(*)::int, coalesce(array_agg(distinct entity_id), '{}'), coalesce(bool_or(note_deliver_after is not null), false)
    into changed, touched, goes from settled;

  if changed > 0 then
    -- Nobody asked, so the note is for whoever works on it: once, on the root.
    if note is not null and not goes then
      update public.attention_requests set note_deliver_after = clock_timestamp() + interval '8 seconds' where resolution_batch_id = batch;
    end if;
    update public.entities set activity_at = now(), updated_at = now()
     where id = any(touched || root) and deleted_at is null;
    perform internal.record_activity(e.space_id, root, actor, 'updated', null,
      jsonb_build_object('change', 'attention_resolved', 'resolvedCount', changed,
                         'resolutionBatchId', batch));
  end if;

  result := jsonb_build_object(
    'attentionRequestId', null,
    'entityId', root,
    'requestedEntityId', p_entity_id,
    'affectedCount', changed,
    'resolutionBatchId', case when changed > 0 then batch::text else null end
  );
  if p_requests is not null then
    -- What one place alone answers is not among them: it stays by itself, and the screen says that.
    result := result || jsonb_build_object('leftOpen', (
      select coalesce(jsonb_agg(ar.id order by ar.created_at, ar.id), '[]'::jsonb) from public.attention_requests ar
       where ar.entity_id = any(internal.attention_root_candidates(root))
         and ar.status in ('open', 'acknowledged')
         and internal.attention_root_id(ar.entity_id) = root
         and not internal.attention_stays_open(ar.signal_key, ar.space_id, ar.assignee_id)));
  end if;
  return internal.ledger_record(p_client_mutation_id, 'attentionRequests.resolveEntity', result);
end
$$;
revoke all on function public.resolve_attention_root(uuid, text, uuid, text, uuid, jsonb) from public;
grant execute on function public.resolve_attention_root(uuid, text, uuid, text, uuid, jsonb) to tm8_app;

-- -----------------------------------------------------------------------------
-- What the functions of 265 and 398 learn, each in the line it is about, as in
-- 474. create or replace keeps owner and grants.
-- -----------------------------------------------------------------------------
do $patch$
declare
  p record;
  src text;
begin
  for p in select * from (values
    -- Settled by its id, a request goes the same way.
    ('public.update_attention_request(uuid,integer,text,integer,text,text,uuid,text)'::regprocedure,
     $old$starts_with(current.signal_key, 'merge:')$old$,
     $new$internal.attention_asker_waits(current.signal_key)$new$),
    ('public.update_attention_request(uuid,integer,text,integer,text,text,uuid,text)'::regprocedure,
     $old$  if current.version <> p_expected_version then$old$,
     $new$  if p_status in ('resolved', 'dismissed') then perform internal.require_own_answer(actor); end if;

  if current.version <> p_expected_version then$new$),
    ('public.unresolve_attention_batch(uuid,uuid,text)'::regprocedure,
     $old$  actor := internal.resolve_actor(p_actor_id, space);$old$,
     $new$  actor := internal.resolve_actor(p_actor_id, space);
  perform internal.require_own_answer(actor);$new$),
    ('public.list_due_attention_notes(integer)'::regprocedure,
     $old$starts_with(ar.signal_key, 'merge:')$old$,
     $new$internal.attention_asker_waits(ar.signal_key)$new$),
    ('public.deliver_attention_batch(uuid)'::regprocedure,
     $old$starts_with(ar.signal_key, 'merge:')$old$,
     $new$internal.attention_asker_waits(ar.signal_key)$new$),
    ('public.deliver_attention_batch(uuid)'::regprocedure,
     $old$      body := body || E'\n\nNothing was merged in tm8, and this is not a yes to merging.';
    end if;$old$,
     $new$      body := body || E'\n\nNothing was merged in tm8, and this is not a yes to merging.';
    end if;
    -- 475: a loop's session may read any answer as a yes. The guard does not (loops/authority.ts).
    body := body || coalesce((
      select format(E'\n\ntm8 still refuses %s to every session of this loop, also after a yes. A person can do it in tm8.',
                    string_agg(distinct split_part(m.signal_key, ':', 4), ', '))
        from public.attention_requests m
       where m.id = any(target.ids) and starts_with(m.signal_key, 'loop.approval:')
      having count(*) > 0), '');$new$),
    ('internal.bridge_outbound_after_message()'::regprocedure,
     $old$  if author.kind = 'bridge' then return null; end if;$old$,
     $new$  if author.kind = 'bridge' then return null; end if;
  -- 475: an answer to an attention request (265 names its message so) stays in tm8.
  if starts_with(m.message_batch_id, 'attention-note:') then return null; end if;$new$)
  ) v(fn, old_text, new_text) loop
    src := pg_get_functiondef(p.fn);
    if position(p.old_text in src) = 0 then
      raise exception '475: % no longer has the line this migration changes', p.fn;
    end if;
    execute replace(src, p.old_text, p.new_text);
  end loop;
end
$patch$;

-- -----------------------------------------------------------------------------
-- The request to sign in to a space link again: one for each member of the link.
-- -----------------------------------------------------------------------------
create function internal.space_link_signal(p_link_id uuid, p_member_id uuid) returns text
language sql immutable set search_path = public, internal, pg_temp as $$
  select 'space_link:' || p_link_id || ':' || p_member_id
$$;
revoke all on function internal.space_link_signal(uuid, uuid) from public;

create or replace function internal.space_link_raise_attention(p_row public.space_link_tokens, p_reason text)
returns void language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare r record;
begin
  select * into r from internal.raise_attention_signal(p_row.home_space_id, p_row.link_id,
    internal.space_link_signal(p_row.link_id, p_row.member_id), p_reason, 'normal', 'unblock', p_row.member_id, 50);
  update public.attention_requests set assignee_id = p_row.member_id where id = r.request_id and assignee_id is null;
  -- Still open from before: it says what is wrong now.
  update public.attention_requests set reason = p_reason, version = version + 1 where id = r.request_id and reason <> p_reason;
  if found then
    update public.entities set activity_at = now(), updated_at = clock_timestamp() where id = p_row.link_id and deleted_at is null;
  end if;
end
$$;

create function internal.space_link_request_done() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.clear_attention_signal(old.home_space_id, internal.space_link_signal(old.link_id, old.member_id), old.link_id,
    case tg_op when 'DELETE' then 'The member no longer has this link' else 'Signed in again' end);
  return null;
end
$$;
revoke all on function internal.space_link_request_done() from public;
create trigger space_link_tokens_signed_in_again after update of status on public.space_link_tokens
for each row when (new.status = 'signed_in' and old.status <> 'signed_in')
execute function internal.space_link_request_done();
create trigger space_link_tokens_request_gone after delete on public.space_link_tokens
for each row execute function internal.space_link_request_done();

-- The open ones from before: tm8 asked in the member's name, with 50 points, one at a time on a link. Each gets the mark
-- and the words for what is wrong with the login now, and is cleared where nothing is.
with words(state, reason) as (values
  ('signed_out', 'Space link signed out: the target refused the stored session. Sign in again.'),
  ('unreachable', 'Space link unreachable: the target did not answer.'),
  ('left', 'Space link closed: the member is no longer in the target space.'),
  ('revoked', 'An admin of the linked space revoked this link. Signing in is refused until they restore it.')
), asked as (
  select distinct on (ar.entity_id, ar.requested_by) ar.id, ar.entity_id as link_id, ar.requested_by as member_id,
         case when l.target_revoked_at is not null then 'revoked' else t.status end as state
    from public.attention_requests ar
    join public.space_links l on l.entity_id = ar.entity_id
    left join public.space_link_tokens t on t.link_id = ar.entity_id and t.member_id = ar.requested_by
   where ar.status in ('open', 'acknowledged') and ar.origin = 'human' and ar.source_session_id is null
     and (ar.points = 50 or ar.reason in (select reason from words))
   order by ar.entity_id, ar.requested_by, ar.created_at, ar.id
)
update public.attention_requests ar
   set origin = 'system', signal_key = internal.space_link_signal(asked.link_id, asked.member_id), assignee_id = asked.member_id,
       action_type = 'unblock', points = 50, version = ar.version + 1,
       reason = coalesce(words.reason, ar.reason),
       status = case when words.reason is null then 'cleared' else 'open' end,
       resolved_at = case when words.reason is null then now() end
  from asked left join words on words.state = asked.state
 where ar.id = asked.id;

reset role;

-- -----------------------------------------------------------------------------
-- Where a question counts. 302 keeps the edge of work that has ended, and finds
-- the questions of a task by its current work only (attention_root_candidates).
-- The way back, 264's, has to say the same, or an answer finds none of them.
-- -----------------------------------------------------------------------------
do $patch$
declare
  old_text constant text := $old$(s.kind = 'work_session' and e.type = 'working_on')$old$;
  src text := pg_get_functiondef('internal.attention_root_id(uuid)'::regprocedure);
begin
  if position(old_text in src) = 0 then
    raise exception '475: internal.attention_root_id no longer has the line this migration changes';
  end if;
  execute replace(src, old_text, $new$(s.kind = 'work_session' and e.type = 'working_on' and (e.props->>'endedAt') is null)$new$);
end
$patch$;

alter table public.attention_requests
  add constraint attention_requests_system_has_signal_check check (origin <> 'system' or signal_key is not null);
