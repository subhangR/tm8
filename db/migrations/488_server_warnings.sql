-- =============================================================================
-- 488  tm8 WARNS WHOEVER RUNS THE SERVER, before it is in trouble.
--
-- Once a minute the server looks at its disks and at the nightly copy of its
-- database (telemetry/warnings.ts). A row says how one of them is, since when,
-- and the words for a person. Observe's alerts and Needs you read it.
--
-- NOT A REQUEST FOR ATTENTION (050): all of a Space learns of such a request, from
-- the list, a badge, an event, the activity. A server belongs to no Space, and
-- only who runs it is told. So this has a table of its own, and one door to the
-- words, which the list of requests asks while it reads. It opens to whom
-- Observe's server page opens: a server admin, signed in as a person.
--
-- ONE FOR EACH KIND, for the whole server. Its words stay until it gets worse, or
-- less bad. Who puts it away, puts it away in every Space, until it gets worse.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create table public.server_states (
  id        uuid primary key default gen_random_uuid(),
  -- The server that looked: work_sessions.node_id.
  node_id   text not null,
  kind      text not null check (kind in ('data_disk', 'system_disk', 'nightly_copy')),
  level     text not null check (level in ('fine', 'high', 'urgent')),
  words     text check (char_length(words) <= 500),
  free      bigint, -- in bytes, when the words were written
  -- One more with each change of the words: an answer is for those a person read (475).
  version   integer not null default 1,
  began_at  timestamptz not null default now(),
  said_at   timestamptz not null default now(),
  ended_at  timestamptz, -- null: it is so now
  put_away  text[] not null default '{}', -- the identities that did, since it last got worse
  check ((level = 'fine') = (words is null))
);
create unique index server_states_now_idx on public.server_states(node_id, kind) where ended_at is null;
alter table public.server_states enable row level security;
analyze public.server_states;

-- What the server sees, from its own job (467): all it can look at, fine or not. Null: it only asks. Answers how it is now.
create function public.note_server_states(p_node_id text, p_seen jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_telemetry_worker();
  if p_seen is not null then
    -- Fine again, or not fine any more, or not there any more.
    update public.server_states s set ended_at = now()
     where s.node_id = p_node_id and s.ended_at is null and not exists (
       select 1 from jsonb_to_recordset(p_seen) as n(kind text, level text) where n.kind = s.kind and (n.level = 'fine') = (s.level = 'fine'));
    insert into public.server_states as s (node_id, kind, level, words, free)
    select p_node_id, n.kind, n.level, n.words, n.free from jsonb_to_recordset(p_seen) as n(kind text, level text, words text, free bigint)
    on conflict (node_id, kind) where ended_at is null do update
       set level = excluded.level, words = excluded.words, free = excluded.free, version = s.version + 1, said_at = now(),
           put_away = case when s.level = 'urgent' and excluded.level = 'high' then s.put_away else '{}' end
     where s.words is distinct from excluded.words;
    -- An open screen of theirs reads its list again. An event to one member alone, as a notification is (003).
    if exists (select 1 from public.server_states s where s.node_id = p_node_id and now() in (s.said_at, s.ended_at)) then
      insert into public.workspace_events(space_id, seq, event_type, payload, recipient_member_id)
      select m.space_id, internal.next_event_seq(m.space_id), 'entity.activity_touched',
             jsonb_build_object('id', m.entity_id, 'kind', 'member', 'activity_at', now()), m.entity_id
        from (select m.space_id, m.entity_id from public.accounts a join public.members m on m.identity_id = a.identity_id and m.status = 'active'
               where a.status = 'active' and (a.is_node_admin or a.is_owner) order by m.space_id) m;
    end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'level', s.level, 'words', s.words, 'free', s.free)), '[]')
            from public.server_states s where s.node_id = p_node_id and s.ended_at is null);
end
$$;
revoke all on function public.note_server_states(text, jsonb) from public;
grant execute on function public.note_server_states(text, jsonb) to tm8_app;

-- THE ONE DOOR TO THE WORDS, in the shape of a request on the reader's own member entry, assigned to them. Empty for everybody else.
create function public.read_server_warnings(p_node_id text, p_space_id uuid) returns setof public.attention_requests
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
declare
  me uuid := internal.current_member_id(p_space_id);
begin
  if me is null or not internal.caller_is_person() or not internal.is_server_operator() then return; end if;
  return query
    select r.* from public.server_states s
     cross join lateral jsonb_populate_record(null::public.attention_requests, jsonb_build_object(
       'id', s.id, 'space_id', p_space_id, 'entity_id', me, 'requested_by', me, 'assignee_id', me, 'reason', s.words, 'version', s.version,
       'level', s.level, 'points', case s.level when 'urgent' then 95 else 70 end, 'action_type', 'unblock', 'status', 'open',
       'origin', 'system', 'signal_key', 'server.' || s.kind, 'created_at', s.said_at, 'updated_at', s.said_at)) r
     where s.node_id = p_node_id and s.ended_at is null and s.level <> 'fine' and internal.identity_id() <> all (s.put_away);
end
$$;
revoke all on function public.read_server_warnings(text, uuid) from public;
grant execute on function public.read_server_warnings(text, uuid) to tm8_app;

-- An answer to them, beside `resolve_attention_root` (475) and by its rule: those that were read, or all.
create function public.put_away_server_warnings(p_node_id text, p_entity_id uuid, p_requests jsonb) returns integer
language sql security definer set search_path = public, internal, pg_temp as $$
  with away as (
    update public.server_states s set put_away = s.put_away || internal.identity_id()
     where s.id in (
       select r.id from public.read_server_warnings(p_node_id, (select e.space_id from public.entities e where e.id = p_entity_id)) r
        where r.entity_id = p_entity_id and (p_requests is null or exists (
          select 1 from jsonb_to_recordset(p_requests) as saw(id uuid, version integer) where saw.id = r.id and saw.version = r.version)))
    returning 1)
  select count(*)::integer from away
$$;
revoke all on function public.put_away_server_warnings(text, uuid, jsonb) from public;
grant execute on function public.put_away_server_warnings(text, uuid, jsonb) to tm8_app;

-- Observe (469): two alerts more, for a server admin and no tool run of theirs, and whether agents come back at all (480).
-- Null: nobody could look.
create function internal.server_states_alert(p_node_id text, p_kinds text[], p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select case when count(*) > 0 and internal.caller_is_person() then jsonb_build_object('times', count(*) filter (where s.level <> 'fine'),
           'open', bool_or(s.level <> 'fine' and s.ended_at is null), 'lastAt', max(coalesce(s.ended_at, now())) filter (where s.level <> 'fine')) end
    from public.server_states s
   where s.node_id = p_node_id and s.kind = any (p_kinds) and s.began_at < p_to and coalesce(s.ended_at, 'infinity') >= p_from
$$;
revoke all on function internal.server_states_alert(text, text[], timestamptz, timestamptz) from public;

do $patch$
declare
  p record;
  src text;
begin
  for p in select * from (values
    ('public.read_telemetry_alerts(uuid,timestamptz,timestamptz,text)'::regprocedure,
     $old$      'working_task_no_agent', ($old$,
     $new$      'disk_low', case when v_operator then internal.server_states_alert(p_node_id, array['data_disk', 'system_disk'], p_from, p_to) end,
      'copy_failed', case when v_operator then internal.server_states_alert(p_node_id, array['nightly_copy'], p_from, p_to) end,
      'working_task_no_agent', ($new$),
    ('public.read_telemetry_server(text,timestamptz,timestamptz,interval)'::regprocedure,
     $old$    'restarts', internal.telemetry_restarts($old$,
     $new$    'comeBack', internal.sessions_come_back(),
    'restarts', internal.telemetry_restarts($new$)
  ) v(fn, old_text, new_text) loop
    src := pg_get_functiondef(p.fn);
    if position(p.old_text in src) = 0 then
      raise exception '488: % no longer has the line this migration changes', p.fn;
    end if;
    execute replace(src, p.old_text, p.new_text);
  end loop;
end
$patch$;

reset role;
