-- =============================================================================
-- 497 — what a session makes points at the messages it is working on, not at
-- every message it was ever sent (task 01a2be36-d18f-757a).
--
-- A session that answers a group gains an origin with each message (399, D30)
-- and keeps it for life. The recorder stamped ALL of them on every entity the
-- session made, its own chat posts included, and so did every session it
-- started, which inherits them. The cost grows with the square of the conversation: after
-- 290 messages each new entity got about 300 edges, two of three events in the
-- space's log came with them, and one edge's origins[] alone held 100 KB.
--
-- The recorder now stamps, per bridge:
--   * what started the session: the command (/work, /split, /thread) or loop
--     that launched it, or what its parent was working on when it spawned it;
--   * the newest message it was sent;
--   * older ones it has still to answer (bridge_message_answerers), looking no
--     further back than the five newest.
-- So an entity still points at every bridge the session works for (/tasks,
-- /docs and /workers read that edge), and the number of edges has a ceiling.
-- A chat's origins are its turn's (399) and are all stamped, as before.
--
-- public.session_bridge_origins keeps every row, and a session still inherits
-- its parent's: who asked last and in which group (466), a thread's session
-- (444) and the dedupe of a redelivery all read them. at_hand says which of the
-- inherited ones the parent was working on.
-- Edges already written stay as they are. Amends D22 and D30.
-- =============================================================================
set local lock_timeout = '5s';
set role tm8_graph_owner;

-- False only on an inherited origin its parent was not working on. A session
-- started before 497 has true on everything it inherited: the five newest count.
alter table public.session_bridge_origins add column at_hand boolean not null default true;

create or replace function internal.bridge_working_origins(p_holder uuid)
returns setof public.session_bridge_origins
language sql stable set search_path = public, internal, pg_temp as $$
  select o.*
    from public.session_bridge_origins o
    join (select bridge_id, origin_key,
                 row_number() over (partition by bridge_id, inherited, at_hand
                                    order by added_at desc, message_id desc nulls last, origin_key desc) as newest
            from public.session_bridge_origins where holder_id = p_holder) r using (bridge_id, origin_key)
   where o.holder_id = p_holder
     and (exists (select 1 from public.entities h where h.id = p_holder and h.kind = 'chat')
          or o.loop_id is not null
          or o.command <> '/tell'          -- a command that starts a session; /tell only reaches one
          or (o.at_hand and r.newest = 1)
          or (o.at_hand and r.newest <= 5
              and (o.inherited
                   or exists (select 1 from public.bridge_message_answerers a
                               where a.message_id = o.message_id and a.answerer_id = p_holder and a.status = 'open'))))
$$;
revoke all on function internal.bridge_working_origins(uuid) from public;

-- 399's, with the parts marked 497 changed.
create or replace function internal.bridge_record_provenance() returns trigger
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  holder uuid;
  holder_kind text;
  origins jsonb;
  child_depth_step integer;
  stamped uuid;   -- whose origins go on the entity: a new session's own, else its maker's
begin
  holder := internal.bridge_caller_holder(new.space_id);
  stamped := holder;
  if holder is null or holder = new.id then return null; end if;
  if not exists (select 1 from public.session_bridge_origins where holder_id = holder) then return null; end if;
  select kind into holder_kind from public.entities where id = holder;
  -- A worker spawned by a session is one generation deeper; one a chat turn
  -- spawns is the bridge layer's direct worker (depth unchanged, §2.8).
  child_depth_step := case when holder_kind = 'work_session' then 1 else 0 end;
  if new.kind = 'work_session' then
    -- 497: every origin is inherited, in one statement; at_hand marks the ones
    -- in use, and only those are stamped.
    insert into public.session_bridge_origins(holder_id, bridge_id, origin_key, message_id, provider_message_id,
                                              sender, command, loop_id, inherited, via_session_id, depth, at_hand)
    select new.id, bridge_id, origin_key, o.message_id, o.provider_message_id, o.sender, o.command, o.loop_id,
           true, holder, o.depth + child_depth_step,
           w.holder_id is not null
      from public.session_bridge_origins o
      left join internal.bridge_working_origins(holder) w using (bridge_id, origin_key)
     where o.holder_id = holder
    on conflict (holder_id, bridge_id, origin_key) do nothing;
    stamped := new.id;
  end if;
  -- 497: bridge_holder_origins' items, for the work at hand only.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('loopId', w.loop_id))
           || jsonb_build_object('bridgeId', w.bridge_id, 'messageId', w.message_id,
                                 'providerMessageId', w.provider_message_id, 'sender', w.sender,
                                 'command', w.command, 'inherited', true,
                                 'viaSessionId', holder, 'depth', w.depth)
           order by w.added_at, w.bridge_id, w.origin_key), '[]'::jsonb)
    into origins from internal.bridge_working_origins(stamped) w;
  perform internal.bridge_stamp(new.id, origins);
  return null;
end
$$;
revoke all on function internal.bridge_record_provenance() from public;

reset role;
