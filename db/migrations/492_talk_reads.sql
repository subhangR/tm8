-- =============================================================================
-- 492  TALK, the reads: who writes to whom among the agents of a Space, on which
--      model, and what they say. packages/contract/src/talk.ts says what the page
--      gets, packages/server/src/talk/reads.ts makes it out of these answers.
--
-- WHO. The members of the Space, and the agents that act for them. No link and no
-- bridge. Whose words of a session they get is `session_words_open` (489), the rule
-- of `execution.transcript`. Of a session that is closed to them the map says that it
-- talks, and how much. No other read says anything of it.
--
-- TWO SOURCES, ONE SHAPE. What sessions, chats and people write to each other is in
-- `messages`: section 2 finds who wrote, and for whom it was. What is said inside a
-- session is in `session_talk` (489). A message has the id `m.<message>`, with the
-- session it went to when it went to several, or `b.<row>`. Who wrote or got one is a
-- key: `session.<id>`, `helper.<session>.<helper>`, `chat.<id>`, `person.<member>`,
-- `teammate.<id>`, or `place.<entity>` for a task or a doc it was left on.
--
-- FACTS ONLY. What is not known is null, and the server says it in words.
--
-- FAST. A day of a busy Space has 5,000 messages. So the texts are read last, and only
-- of what goes on the page, and a read asks for the names of those alone. A function in
-- SQL is planned again for each call when it is called from inside another one. So these
-- take all messages, or everybody, at once, and are called once in each read.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

-- -----------------------------------------------------------------------------
-- 1. Who may ask.
-- -----------------------------------------------------------------------------
create function internal.require_talk_reader(p_space_id uuid) returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_space_member(p_space_id);
  if coalesce(internal.claim_text('tm8.auth_kind'), '') in ('link', 'bridge_runtime') then
    raise exception 'what agents write to each other is not read through a link or a bridge' using errcode = '42501',
      detail = jsonb_build_object('reason', 'talk_not_for_links')::text;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. One shape. Nobody reads these from outside: they ask nobody who he is.
-- -----------------------------------------------------------------------------

/*
 * Between sessions, chats and people. Who wrote it is the session or the chat it was made in (`authored_from`), or else its
 * author. For whom it was are the sessions it was delivered to, one row for each, or else what it stands on. What stands in a
 * chat is delivered to nobody else.
 *
 * Left out: an agent's answer in its own chat or session and a person's words in a chat or on a task (that is the talk with the
 * person), and what tm8 itself tells an agent about its pull request (103).
 */
create view internal.talk_between as
  select e.space_id, e.id as message_id, d.target, 'm.' || e.id || coalesce('.' || d.target, '') as id, e.created_at as at,
         case when o.kind = 'work_session' then 'session.' || o.id when o.kind = 'chat' then 'chat.' || o.id
              when au.kind = 'member' then 'person.' || au.id else 'teammate.' || au.id end as from_key,
         case when d.target is not null then 'session.' || d.target when an.kind = 'work_session' then 'session.' || an.id
              when an.kind = 'chat' then 'chat.' || an.id else 'place.' || an.id end as to_key,
         m.body, d.status as delivery, d.failure_reason, case when an.kind not in ('work_session', 'chat') then an.id end as place_id,
         jsonb_array_length(m.attachments) as files
    from public.entities e
    join public.messages m on m.entity_id = e.id and m.redacted_at is null
    join public.entities au on au.id = m.author_id
    join public.entities an on an.id = m.anchor_id and an.deleted_at is null and an.visibility = 'space'
    left join lateral (
      select oe.id, oe.kind from public.edges g join public.entities oe on oe.id = g.dst_id and oe.kind in ('work_session', 'chat')
       where g.src_id = e.id and g.type = 'authored_from' and not (g.props ? 'bridgeId') limit 1) o on true
    left join lateral (
      select distinct on (x.target_work_session_id) x.target_work_session_id as target, x.status, x.failure_reason
        from public.session_message_deliveries x where an.kind <> 'chat' and x.message_id = e.id order by x.target_work_session_id, x.attempt_no desc) d on true
   where e.kind = 'message' and e.deleted_at is null and e.visibility = 'space'
     and o.id is distinct from coalesce(d.target, an.id)
     and (o.id is not null or d.target is not null or an.kind = 'work_session')
     and not exists (select 1 from public.pending_session_nudges n where n.message_id = e.id);

-- Inside a session.
create view internal.talk_inside as
  select t.space_id, t.session_id, t.id as said_id, 'b.' || t.id as id, t.at,
         case when t.from_helper = '' then 'session.' || t.session_id else 'helper.' || t.session_id || '.' || t.from_helper end as from_key,
         case when t.to_helper = '' then 'session.' || t.session_id when t.to_helper is not null then 'helper.' || t.session_id || '.' || t.to_helper end as to_key,
         t.kind, t.summary, t.body, t.hidden, t.asks, t.claims, t.purpose, t.arrived
    from public.session_talk t;

/*
 * Of a message that nothing says of yet whether it arrived. A helper takes it at its next step, and its own record says so (489).
 * Until then it waits. It is not known any more when the session is gone, or when the receiver has gone on for a while without it.
 */
create function internal.talk_arrival(p_at timestamptz, p_session_id uuid, p_helper text) returns text
language sql stable set search_path = public, internal, pg_temp as $$
  select case when exists (
      select 1 from public.work_sessions ws left join public.session_helpers h on h.session_id = ws.entity_id and h.helper = p_helper
       where ws.entity_id = p_session_id and ws.status in ('spawning', 'running', 'idle')
         and (p_at > now() - interval '15 minutes' or h.last_sign_at < p_at + interval '1 minute')) then 'waiting'
    else 'unknown' end
$$;
-- It failed, or nobody knows. In PL/pgSQL: it is asked for every message of a period, and most of them are settled at a look.
create function internal.talk_lost(p_inside boolean, p_arrived boolean, p_delivery text, p_at timestamptz, p_to_key text) returns boolean
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if not p_inside then return coalesce(p_delivery in ('failed_permanent', 'expired', 'cancelled', 'unknown'), false); end if;
  if p_arrived is not null then return not p_arrived; end if;
  return internal.talk_arrival(p_at, split_part(p_to_key, '.', 2)::uuid, split_part(p_to_key, '.', 3)) = 'unknown';
end
$$;
create function internal.talk_delivery(p_status text) returns text
language sql immutable set search_path = public, internal, pg_temp as $$
  select case when p_status is null or p_status = 'delivered' then 'yes' when p_status in ('failed_permanent', 'expired', 'cancelled') then 'no'
              when p_status = 'unknown' then 'unknown' else 'waiting' end
$$;

/*
 * The model of an agent at a moment. Inside a session and of its own agent: the one that gave the answers then (489); before the
 * first answer, the one that gave it. Otherwise what the turn of the chat, the session or the chat says. `[1m]` names the size
 * of a window, not another model.
 */
create function internal.talk_model(p_key text, p_at timestamptz) returns text
language sql stable set search_path = public, internal, pg_temp as $$
  select case split_part(p_key, '.', 1)
    when 'person' then null when 'place' then null
    when 'chat' then coalesce(replace(coalesce(
      (select t.model from public.chat_turns t where t.chat_id = split_part(p_key, '.', 2)::uuid and coalesce(t.started_at, t.queued_at) <= p_at and t.model is not null
        order by t.turn_ordinal desc limit 1),
      (select c.model from public.chats c where c.entity_id = split_part(p_key, '.', 2)::uuid)), '[1m]', ''), 'not_known')
    when 'teammate' then 'not_known'
    else coalesce(
      (select m.model from public.session_models m where m.session_id = split_part(p_key, '.', 2)::uuid and m.helper = split_part(p_key, '.', 3) and m.since <= p_at
        order by m.since desc limit 1),
      (select m.model from public.session_models m where m.session_id = split_part(p_key, '.', 2)::uuid and m.helper = split_part(p_key, '.', 3)
        order by m.since limit 1),
      (select nullif(replace(ws.model, '[1m]', ''), '') from public.work_sessions ws where ws.entity_id = split_part(p_key, '.', 2)::uuid and split_part(p_key, '.', 3) = ''),
      'not_known') end
$$;

-- -----------------------------------------------------------------------------
-- 3. What a question finds. No texts yet: 5,000 of these are nothing.
-- -----------------------------------------------------------------------------
-- `asks` and `claims` are null for a message between sessions: that takes its text.
create type internal.talk_hit as (
  id text, at timestamptz, from_key text, to_key text, kind text, said_id bigint, message_id uuid, target uuid, fits boolean,
  asks boolean, claims boolean, arrived boolean, delivery text);

-- A number for two of them, whoever wrote: 5,000 messages are sorted by it, and their keys have a hundred letters.
create function internal.talk_pair(p_from_key text, p_to_key text) returns bigint
language sql immutable parallel safe as $$ select hashtextextended(least(p_from_key, p_to_key) || ' ' || greatest(p_from_key, p_to_key), 0) $$;

/*
 * `p_ask`, each part of it may be missing:
 *   session                 what its agent and its helpers wrote and got
 *   who                     a key: who wrote or got it. What people wrote is found by their own key alone
 *   group, withGroup        keys, or ids of sessions and chats: one end in the first, or one end in each
 *   among                   ids of sessions and chats: one end in them, or in a session of them
 *   inside                  only what is said inside sessions
 *   kind, purpose, only, model
 *   name                    of the person who asks, for what agents that work for them say in their name
 *   words, named            named: keys of those whose name has the words. These do not leave anything out: `fits` says whether a
 *                           message has them, and a conversation with one that does is shown whole
 */
create function internal.talk_hits(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_open uuid[], p_ask jsonb) returns setof internal.talk_hit
language plpgsql stable set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_who text := p_ask->>'who';
  v_session text := p_ask->>'session';
  v_group text[] := case when p_ask ? 'group' then array(select jsonb_array_elements_text(p_ask->'group')) end;
  v_with text[] := case when p_ask ? 'withGroup' then array(select jsonb_array_elements_text(p_ask->'withGroup')) end;
  v_among text[] := case when p_ask ? 'among' then array(select jsonb_array_elements_text(p_ask->'among')) end;
  v_named text[] := case when p_ask ? 'named' then array(select jsonb_array_elements_text(p_ask->'named')) else '{}' end;
  v_kind text := p_ask->>'kind'; v_purpose text := p_ask->>'purpose'; v_only text := p_ask->>'only'; v_model text := p_ask->>'model'; v_name text := p_ask->>'name';
  v_like text := case when p_ask ? 'words' then '%' || replace(replace(replace(p_ask->>'words', '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  v_me uuid := case when v_only = 'in_your_name' then internal.current_member_id(p_space_id) end;
begin
  return query
    with everything as (
      select v.id, v.at, v.from_key, v.to_key, null::bigint as said_id, v.message_id, v.target, null::uuid as session_id, 'message' as kind, null::text as summary, v.body,
             0 as hidden, v.delivery, null::boolean as asks, null::boolean as claims, null::text as purpose, null::boolean as arrived
        from internal.talk_between v
       where v.space_id = p_space_id and v.at >= p_from and v.at < p_to
         and (v_session is null or v.from_key = 'session.' || v_session or v.to_key = 'session.' || v_session)
         and not p_ask ? 'inside' and coalesce(v_kind, 'message') = 'message' and (v_only is null or v_only <> 'hidden')
      union all
      select v.id, v.at, v.from_key, v.to_key, v.said_id, null, null, v.session_id, v.kind, v.summary, v.body, v.hidden, null, v.asks, v.claims, v.purpose, v.arrived
        from internal.talk_inside v
       where v.space_id = p_space_id and v.at >= p_from and v.at < p_to and v.session_id = any (p_open)
         and (v_session is null or v.session_id = v_session::uuid)
         and (v_kind is null or v.kind = v_kind)
    ), wanted as (
      select x.*, split_part(x.from_key, '.', 2) as from_id, split_part(x.to_key, '.', 2) as to_id from everything x
       where case when v_who is not null then x.from_key = v_who or x.to_key = v_who else x.from_key not like 'person.%' end
    )
    select w.id, w.at, w.from_key, w.to_key, w.kind, w.said_id, w.message_id, w.target,
           v_like is null or coalesce(w.body ilike v_like, false) or coalesce(w.summary ilike v_like, false) or w.from_key = any (v_named) or coalesce(w.to_key = any (v_named), false),
           w.asks, w.claims, w.arrived, w.delivery
      from wanted w
     where (v_group is null or case when v_with is null
              then w.from_key = any (v_group) or w.from_id = any (v_group) or w.to_key = any (v_group) or w.to_id = any (v_group)
              else (w.from_key = any (v_group) or w.from_id = any (v_group)) and (w.to_key = any (v_with) or w.to_id = any (v_with))
                or (w.from_key = any (v_with) or w.from_id = any (v_with)) and (w.to_key = any (v_group) or w.to_id = any (v_group)) end)
       and (v_among is null or w.from_id = any (v_among) or w.to_id = any (v_among))
       and (v_only is null or case v_only
              when 'direct' then w.from_key like 'helper.%' and w.to_key like 'helper.%'
              when 'hidden' then w.hidden > 0
              when 'asks' then coalesce(w.asks, internal.talk_asks(w.body))
              when 'not_arrived' then internal.talk_lost(w.said_id is not null, w.arrived, w.delivery, w.at, w.to_key)
              -- Whom an agent works for is asked last: it costs a hundred times what the rest does.
              when 'in_your_name' then case when coalesce(w.claims, internal.talk_claim(w.body, v_name) is not null) then internal.session_runner_member(w.from_id::uuid) = v_me end end)
       and (v_purpose is null or case when w.said_id is null then v_purpose = 'question' and internal.talk_asks(w.body) else w.purpose = v_purpose end)
       and (v_model is null or internal.talk_model(w.from_key, w.at) = v_model or internal.talk_model(w.to_key, w.at) = v_model);
end
$$;

-- The sessions of a period whose words the caller may read, of those in which something was said inside.
create function internal.talk_open_sessions(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_session_id uuid default null) returns uuid[]
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(array_agg(s.id), '{}')
    from (select distinct t.session_id as id from public.session_talk t
           where t.space_id = p_space_id and t.at >= p_from and t.at < p_to and (p_session_id is null or t.session_id = p_session_id) offset 0) s
   where public.session_words_open(s.id)
$$;

-- The two ends of a line, the one nearer the person first. Between two of a kind the order means nothing, but it is always the same.
create function internal.talk_rank(p_key text) returns integer
language sql immutable parallel safe set search_path = public, internal, pg_temp as $$
  select coalesce(array_position(array['person', 'teammate', 'chat', 'session', 'helper', 'place'], split_part(p_key, '.', 1)), 9)
$$;

-- -----------------------------------------------------------------------------
-- 4. What a message is, once it is on the page.
-- -----------------------------------------------------------------------------

-- `p_full`: with the whole text and everything around it. Otherwise what the server makes the one line of (reads.ts).
create function internal.talk_told(p_hits internal.talk_hit[], p_full boolean) returns table (id text, told jsonb)
language sql stable set search_path = public, internal, pg_temp set jit = off as $$
  select x.id, jsonb_build_object('id', x.id, 'at', x.at, 'from', x.from_key, 'kind', x.kind, 'purpose', x.purpose, 'asks', x.asks, 'arrived', x.arrived)
      || case when not p_full then jsonb_build_object('summary', x.summary, 'text', left(x.body, 1000)) else jsonb_build_object(
           'to', x.to_key, 'sentTo', x.sent_to, 'fromModel', internal.talk_model(x.from_key, x.at), 'toModel', internal.talk_model(x.to_key, x.at),
           'summary', x.summary, 'text', x.body, 'chars', x.chars, 'hidden', x.hidden, 'files', x.files, 'whyNot', case when x.arrived in ('no', 'unknown') then x.why end,
           'place', (select jsonb_build_object('id', e.id, 'kind', e.kind, 'title', internal.entity_display_title(internal.entity_content(e.id)), 'status', t.work_status)
                       from public.entities e left join public.tasks t on t.entity_id = e.id where e.id = x.place_id)) end
    from (
      select h.id, h.at, h.from_key, h.to_key, h.kind, t.summary, t.body, t.chars, t.hidden, t.asks, t.purpose, t.sent_to, null::uuid as place_id, 0 as files,
             case when t.arrived then 'yes' when not t.arrived then 'no' else internal.talk_arrival(t.at, t.session_id, t.to_helper) end as arrived,
             case when not t.arrived then 'no_such_agent' end as why
        from unnest(p_hits) h join public.session_talk t on t.id = h.said_id
      union all
      select h.id, h.at, h.from_key, h.to_key, h.kind, null, v.body, char_length(v.body), 0, a.asks, case when a.asks then 'question' end, null, v.place_id, v.files,
             internal.talk_delivery(v.delivery), coalesce(v.failure_reason, v.delivery)
        from unnest(p_hits) h join internal.talk_between v on v.message_id = h.message_id and v.target is not distinct from h.target
       cross join lateral (select internal.talk_asks(v.body) as asks offset 0) a) x
$$;

-- -----------------------------------------------------------------------------
-- 5. More about everybody on the page.
-- -----------------------------------------------------------------------------

/*
 * `processSince`: when the process of a session began, the last time it was started or resumed. A helper lives in it: one whose
 * last sign is older went with the process before.
 * `group`: what a session or a chat works on, a product or else a task. Null: it stands by itself.
 */
create function internal.talk_parties(p_space_id uuid, p_keys text[], p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable set search_path = public, internal, pg_temp set jit = off as $$
  with asked as (
    select k as key, split_part(k, '.', 1) as kind, split_part(k, '.', 2)::uuid as id, split_part(k, '.', 3) as helper from (select distinct unnest(p_keys) as k) x where k is not null
  ), sessions as materialized (
    select s.id, ws.status in ('spawning', 'running', 'idle') as live, ws.outcome, ws.ended_kind, ws.exited_at, coalesce(ws.started_at, ws.created_at) as started_at,
           nullif(btrim(ws.title), '') as title, ws.agent_tool, internal.session_runner_member(s.id) as runner, tm.entity_id as teammate_id, nullif(btrim(tm.name), '') as teammate,
           r.state, public.session_words_open(s.id) as open,
           greatest(ws.started_at, (select max(a.created_at) from public.activity a where a.entity_id = s.id and a.verb = 'restored')) as process_since
      from (select distinct a.id from asked a where a.kind in ('session', 'helper')) s
      join public.work_sessions ws on ws.entity_id = s.id
      left join public.team_members tm on tm.entity_id = internal.telemetry_teammate(s.id)
      left join public.session_talk_records r on r.session_id = s.id
  ), grouped as materialized (
    select a.id, t.task->>'id' as task, coalesce(
             case when p.id is not null then jsonb_build_object('kind', 'product', 'id', p.id, 'name', p.title) end,
             case when t.task is not null then jsonb_build_object('kind', 'task', 'id', t.task->>'id', 'name', nullif(btrim(t.task->>'title'), '')) end) as "group"
      from (select distinct x.id from asked x where x.kind in ('session', 'helper', 'chat')) a
     cross join lateral internal.work_tasks(p_space_id, a.id) t
      left join lateral (
        select e.id, nullif(btrim(c.title), '') as title
          from (select g.dst_id as id from public.edges g where g.src_id = a.id and g.type = 'about'
                union select k.src_id from public.edges k where k.dst_id = (t.task->>'id')::uuid and k.type = 'contains') w
          join public.product_crafts pc on pc.craft_id = w.id
          join public.entities e on e.id = w.id and e.space_id = p_space_id and e.deleted_at is null and e.visibility = 'space'
          join public.crafts c on c.entity_id = e.id
         order by e.created_at limit 1) p on true
  )
  select coalesce(jsonb_agg(p.party), '[]') from (
    select jsonb_build_object(
             'key', a.key, 'kind', a.kind, 'open', s.open, 'title', s.title, 'worksFor', s.runner, 'live', s.live, 'processSince', s.process_since,
             'name', case when a.helper = '' then s.teammate else h.name end,
             'model', internal.talk_model(a.key, p_to),
             'models', (select coalesce(jsonb_agg(m.model order by m.since desc), '[]') from public.session_models m
                         where m.session_id = a.id and m.helper = a.helper and m.since < p_to
                           and coalesce((select n.since from public.session_models n where n.session_id = m.session_id and n.helper = m.helper and n.since > m.since order by n.since limit 1), 'infinity') > p_from),
             'effort', h.effort, 'lastSignAt', h.last_sign_at, 'inStep', h.in_step, 'group', g."group", 'task', g.task,
             -- Its last step is out of its record, and so among its words.
             'step', case when s.open then h.step end, 'stepAt', case when s.open then h.step_at end)
           || case when a.helper = '' then jsonb_build_object(
             'teammate', case when s.teammate_id is not null then jsonb_build_object('id', s.teammate_id, 'title', s.teammate) end,
             'startedAt', s.started_at, 'endedAt', case when not s.live then s.exited_at end, 'outcome', s.outcome, 'endedKind', s.ended_kind, 'agentTool', s.agent_tool, 'record', s.state)
           else jsonb_build_object(
             'startedAt', coalesce(h.started_at, h.last_sign_at), 'startedBy', h.started_by, 'finished', h.finished,
             'number', (select count(*) from public.session_helpers n where n.session_id = a.id and n.helper <> ''
                         and (coalesce(n.started_at, 'infinity'), n.helper) <= (coalesce(h.started_at, 'infinity'), h.helper)))
           end as party
      from asked a join sessions s on s.id = a.id join grouped g on g.id = a.id
      left join public.session_helpers h on h.session_id = a.id and h.helper = a.helper
     where a.kind = 'session' or (a.kind = 'helper' and s.open)
    union all
    select jsonb_build_object(
             'key', a.key, 'kind', 'chat', 'open', true, 'name', nullif(btrim(tm.name), ''), 'title', nullif(btrim(c.title), ''), 'worksFor', c.configured_by_member_id,
             'model', internal.talk_model(a.key, p_to),
             'models', (select coalesce(jsonb_agg(t.model order by t.at desc), '[]') from (
                         select replace(t.model, '[1m]', '') as model, max(coalesce(t.started_at, t.queued_at)) as at from public.chat_turns t
                          where t.chat_id = a.id and t.model is not null and coalesce(t.started_at, t.queued_at) >= p_from and coalesce(t.started_at, t.queued_at) < p_to group by 1) t),
             'teammate', case when tm.entity_id is not null then jsonb_build_object('id', tm.entity_id, 'title', nullif(btrim(tm.name), '')) end,
             'effort', c.reasoning_effort, 'startedAt', c.created_at, 'live', c.runtime_phase in ('dispatching', 'running'), 'group', g."group", 'task', g.task)
      from asked a join public.chats c on c.entity_id = a.id join grouped g on g.id = a.id left join public.team_members tm on tm.entity_id = c.teammate_id
     where a.kind = 'chat'
    union all
    select jsonb_build_object('key', a.key, 'kind', 'person', 'open', true, 'name', nullif(btrim(m.display_name), ''))
      from asked a join public.members m on m.entity_id = a.id where a.kind = 'person'
    union all
    select jsonb_build_object('key', a.key, 'kind', 'teammate', 'open', true, 'name', nullif(btrim(tm.name), ''), 'model', 'not_known',
             'teammate', jsonb_build_object('id', tm.entity_id, 'title', nullif(btrim(tm.name), '')), 'worksFor', tm.owner_member_id)
      from asked a join public.team_members tm on tm.entity_id = a.id where a.kind = 'teammate'
    union all
    select jsonb_build_object('key', a.key, 'kind', 'place', 'open', true, 'placeKind', e.kind, 'name', nullif(internal.entity_display_title(internal.entity_content(e.id)), 'Untitled'))
      from asked a join public.entities e on e.id = a.id where a.kind = 'place') p
$$;

-- What every answer begins with, and when tm8 was restarted in between.
create function internal.talk_frame(p_space_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'me', internal.current_member_id(p_space_id), 'recording', internal.space_talk_json(p_space_id),
    'restarts', (select coalesce(jsonb_agg(s.started_at order by s.started_at), '[]') from public.telemetry_starts s
                  where s.reason <> 'first_start' and s.started_at >= p_from and s.started_at < p_to))
$$;

-- When an agent wrote to another one last, in the month before.
create function internal.talk_last_at(p_space_id uuid, p_before timestamptz) returns timestamptz
language sql stable set search_path = public, internal, pg_temp as $$
  select greatest(
    (select v.at from internal.talk_between v where v.space_id = p_space_id and v.at < p_before and v.at >= p_before - interval '31 days' and v.from_key not like 'person.%'
      order by v.at desc limit 1),
    (select t.at from public.session_talk t where t.space_id = p_space_id and t.at < p_before and public.session_words_open(t.session_id) order by t.at desc limit 1))
$$;

-- -----------------------------------------------------------------------------
-- 6. The reads.
-- -----------------------------------------------------------------------------

/*
 * What a question needs to know before it is asked: the helpers of a session, for its groups; which sessions and chats a
 * teammate, a person, a task, a product or a group of the Space stands for; and whose name has the words.
 */
create function public.read_talk_scope(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_ask jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_session uuid := (p_ask->>'session')::uuid;
  v_like text := case when p_ask ? 'words' then '%' || replace(replace(replace(p_ask->>'words', '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  v_all boolean := p_ask ?| array['teammate', 'person', 'task', 'product', 'groups'];
begin
  perform internal.require_talk_reader(p_space_id);
  return jsonb_build_object(
    -- Null: it is no session of this Space. A closed one says so.
    'session', (select jsonb_build_object('open', public.session_words_open(e.id), 'live', ws.status in ('spawning', 'running', 'idle'), 'kind', ws.session_kind, 'record', r.state)
                  from public.entities e join public.work_sessions ws on ws.entity_id = e.id left join public.session_talk_records r on r.session_id = e.id
                 where e.id = v_session and e.space_id = p_space_id and e.deleted_at is null),
    'helpers', case when v_session is not null and public.session_words_open(v_session) then (
      select coalesce(jsonb_agg(jsonb_build_object('helper', h.helper, 'name', h.name) order by h.started_at, h.helper), '[]')
        from public.session_helpers h where h.session_id = v_session and h.helper <> '') else '[]' end,
    'agents', case when v_all then internal.talk_parties(p_space_id, array(
      select 'session.' || t.session_id from public.session_talk t where t.space_id = p_space_id and t.at >= p_from and t.at < p_to
      union select k from internal.talk_between v cross join lateral (values (v.from_key), (v.to_key)) x(k)
             where v.space_id = p_space_id and v.at >= p_from and v.at < p_to and (k like 'session.%' or k like 'chat.%')), p_from, p_to) end,
    'named', case when v_like is not null then (
      select coalesce(jsonb_agg(n.key), '[]') from (
        select 'helper.' || h.session_id || '.' || h.helper as key from public.session_helpers h join public.entities e on e.id = h.session_id
         where e.space_id = p_space_id and h.helper <> '' and h.name ilike v_like
        union all
        select 'session.' || ws.entity_id from public.entities e join public.work_sessions ws on ws.entity_id = e.id
          left join public.team_members tm on tm.entity_id = internal.telemetry_teammate(e.id)
         where e.space_id = p_space_id and e.kind = 'work_session' and e.deleted_at is null and e.activity_at >= p_from and (ws.title ilike v_like or tm.name ilike v_like)
        union all
        select 'chat.' || c.entity_id from public.chats c left join public.team_members tm on tm.entity_id = c.teammate_id
         where c.space_id = p_space_id and c.updated_at >= p_from and (c.title ilike v_like or tm.name ilike v_like)) n) end,
    'name', (select m.display_name from public.members m where m.entity_id = internal.current_member_id(p_space_id)));
end
$$;

/*
 * The conversations of a period, the one that spoke last first. A conversation is what two of them wrote to each other without a
 * break of more than an hour, and a task given begins a new one. It is in the period its last message is in, and is told whole: so
 * what came before the period is read as well, for those that may have begun there, a little further back each time. Of its
 * messages the first three and the last five come one by one. `p_before`: the last message of the last one on the page before.
 */
create function public.read_talk_pairs(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_ask jsonb, p_before_at timestamptz, p_before_id text, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  c_break constant interval := '60 minutes';
  v_open uuid[]; v_hits internal.talk_hit[]; v_since timestamptz := p_from; v_back interval; v_long bigint[];
  v_answer jsonb; v_keys text[];
begin
  perform internal.require_talk_reader(p_space_id);
  v_open := internal.talk_open_sessions(p_space_id, p_from, p_to, (p_ask->>'session')::uuid);
  v_hits := array(select h from internal.talk_hits(p_space_id, p_from, p_to, v_open, p_ask) h);
  foreach v_back in array array['2 hours', '6 hours', '1 day', '4 days', '31 days']::interval[] loop
    v_long := array(
      select x.pair from (
        -- Where the conversation of the first message of the period begins, as far as it is read.
        select distinct on (y.pair) y.pair, y.prev, y.kind, y.at from (
          select h.at, h.id, h.kind, p.pair, lag(h.at) over (partition by p.pair order by h.at, h.id) as prev, min(h.at) filter (where h.at >= p_from) over (partition by p.pair) as first
            from unnest(v_hits) h cross join lateral (select internal.talk_pair(h.from_key, h.to_key) as pair) p where h.to_key is not null) y
         where y.at <= y.first and (y.kind = 'brief' or y.prev is null or y.at - y.prev > c_break) order by y.pair, y.at desc, y.id desc) x
       where x.prev is null and x.kind <> 'brief' and x.at <= v_since + c_break);
    exit when v_long = '{}';
    -- Only the sessions these are in, and nothing between sessions when none of these is.
    v_open := array(select distinct split_part(h.from_key, '.', 2)::uuid from unnest(v_hits) h where h.said_id is not null and internal.talk_pair(h.from_key, h.to_key) = any (v_long));
    v_hits := v_hits || array(select h from internal.talk_hits(p_space_id, p_from - v_back, v_since, v_open,
        case when exists (select 1 from unnest(v_hits) x where x.said_id is null and internal.talk_pair(x.from_key, x.to_key) = any (v_long)) then p_ask else p_ask || '{"inside": true}' end) h
      where internal.talk_pair(h.from_key, h.to_key) = any (v_long));
    v_since := p_from - v_back;
  end loop;

  with said as materialized (
    select h, h.at, h.id, h.from_key, h.to_key, h.fits, p.pair,
           h.kind = 'brief' or coalesce(h.at - lag(h.at) over (partition by p.pair order by h.at, h.id) > c_break, true) as begins
      from unnest(v_hits) h cross join lateral (select internal.talk_pair(h.from_key, h.to_key) as pair) p where h.to_key is not null
  ), numbered as materialized (
    select s.*, count(*) filter (where s.begins) over (partition by s.pair order by s.at, s.id) as talk from said s
  ), talks as materialized (
    select n.pair, n.talk, count(*) as messages, max(n.at) as last_at, (array_agg(n.id order by n.at desc, n.id desc))[1] as last_id,
           (array_agg(n.from_key order by n.at, n.id))[1] as a, (array_agg(n.to_key order by n.at, n.id))[1] as b
      from numbered n group by n.pair, n.talk having max(n.at) >= p_from and bool_or(n.fits)
  ), page as materialized (
    select t.*, row_number() over (order by t.last_at desc, t.last_id desc) as n from talks t
     where p_before_at is null or (t.last_at, t.last_id) < (p_before_at, p_before_id) order by t.last_at desc, t.last_id desc limit p_limit + 1
  ), lines as materialized (
    select p.n, m.h, m.at, m.id from page p join (
      select s.*, row_number() over (partition by s.pair, s.talk order by s.at, s.id) as place from numbered s) m on m.pair = p.pair and m.talk = p.talk
     where p.n <= p_limit and (m.place <= 3 or m.place > p.messages - 5)
  ), shown as (
    select l.n, jsonb_agg(t.told order by l.at, l.id) as messages from lines l join internal.talk_told(array(select x.h from lines x), false) t on t.id = l.id group by l.n
  )
  select jsonb_build_object(
           'items', coalesce((select jsonb_agg(jsonb_build_object('a', p.a, 'b', p.b, 'aModel', internal.talk_model(p.a, p.last_at), 'bModel', internal.talk_model(p.b, p.last_at),
             'count', p.messages, 'lastAt', p.last_at, 'lastId', p.last_id, 'messages', s.messages) order by p.n) from page p join shown s on s.n = p.n), '[]'),
           'more', exists (select 1 from page p where p.n > p_limit), 'total', (select count(*) from talks)),
         array(select distinct k from page p cross join lateral (values (p.a), (p.b)) v(k) where p.n <= p_limit)
    into v_answer, v_keys;
  return v_answer || internal.talk_frame(p_space_id, p_from, p_to) || (
    select jsonb_build_object('messages', count(*), 'lastAt', coalesce(max(h.at), internal.talk_last_at(p_space_id, p_from)),
             'agents', (select count(*) from (select x.from_key as k from unnest(v_hits) x where x.at >= p_from and x.fits union select x.to_key from unnest(v_hits) x where x.at >= p_from and x.fits) v
                         where k not like 'place.%' and k not like 'person.%'))
      from unnest(v_hits) h where h.at >= p_from and h.fits)
    || jsonb_build_object('parties', internal.talk_parties(p_space_id, v_keys, p_from, p_to));
end
$$;

-- Every message of a period that fits, the newest first.
create function public.read_talk_messages(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_ask jsonb, p_before_at timestamptz, p_before_id text, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_open uuid[];
  v_answer jsonb; v_keys text[]; v_first timestamptz; v_last timestamptz;
begin
  perform internal.require_talk_reader(p_space_id);
  v_open := internal.talk_open_sessions(p_space_id, p_from, p_to, (p_ask->>'session')::uuid);
  with hits as materialized (
    select h from internal.talk_hits(p_space_id, p_from, p_to, v_open, p_ask) h where h.fits
  ), page as materialized (
    select (x.h).*, x.h, row_number() over (order by (x.h).at desc, (x.h).id desc) as n from hits x
     where p_before_at is null or ((x.h).at, (x.h).id) < (p_before_at, p_before_id)
     order by (x.h).at desc, (x.h).id desc limit p_limit + 1
  )
  select jsonb_build_object('items', coalesce((select jsonb_agg(t.told order by p.n) from page p join internal.talk_told(array(select x.h from page x where x.n <= p_limit), true) t on t.id = p.id), '[]'),
           'more', exists (select 1 from page p where p.n > p_limit), 'total', (select count(*) from hits)),
         array(select distinct k from page p cross join lateral (values (p.from_key), (p.to_key)) v(k) where p.n <= p_limit and k is not null),
         (select min(p.at) from page p where p.n <= p_limit), (select max(p.at) from page p where p.n <= p_limit)
    into v_answer, v_keys, v_first, v_last;
  return v_answer || internal.talk_frame(p_space_id, coalesce(v_first, p_to), coalesce(v_last, p_to)) || jsonb_build_object(
    'parties', internal.talk_parties(p_space_id, v_keys, p_from, p_to));
end
$$;

/*
 * What two of them wrote to each other, whenever it was, in order: the last `p_limit` messages, those before or after a key, or one
 * message and those after it (`p_at_id`).
 */
create function public.read_talk_thread(p_space_id uuid, p_a text, p_b text, p_at_id text, p_before_at timestamptz, p_before_id text, p_after_at timestamptz, p_after_id text, p_limit integer)
returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_a uuid := split_part(p_a, '.', 2)::uuid; v_b uuid := split_part(p_b, '.', 2)::uuid;
  v_inside boolean := v_a = v_b and split_part(p_a, '.', 1) in ('session', 'helper') and split_part(p_b, '.', 1) in ('session', 'helper');
  v_answer jsonb; v_first timestamptz; v_last timestamptz;
begin
  perform internal.require_talk_reader(p_space_id);
  if v_inside and not public.session_words_open(v_a) then
    raise exception 'this session runs on a private login; only its owner may read what is said in it' using errcode = '42501',
      detail = jsonb_build_object('reason', 'session_closed')::text;
  end if;
  with all_of_it as materialized (
    select row(x.id, x.at, x.from_key, x.to_key, x.kind, x.said_id, x.message_id, x.target, true, null, null, null, null)::internal.talk_hit as h, x.at, x.id, row_number() over (order by x.at, x.id) as n
      from (
        select v.id, v.at, v.from_key, v.to_key, v.kind, v.said_id, null::uuid as message_id, null::uuid as target
          from internal.talk_inside v where v_inside and v.session_id = v_a and v.space_id = p_space_id
        union all
        select v.id, v.at, v.from_key, v.to_key, 'message', null, v.message_id, v.target
          -- Found from who wrote it: what was made in that session or chat, or by that person.
          from (select g.src_id as id from public.edges g where g.type = 'authored_from' and g.dst_id in (v_a, v_b)
                union select m.entity_id from public.messages m where m.author_id in (v_a, v_b)) c
          join internal.talk_between v on v.message_id = c.id
         where not v_inside and v.space_id = p_space_id) x
     where (x.from_key = p_a and x.to_key = p_b) or (x.from_key = p_b and x.to_key = p_a)
  ), first as (
    -- The number of the first message of the page.
    select case when p_at_id is not null then (select o.n from all_of_it o where o.id = p_at_id)
                when p_after_at is not null then (select min(o.n) from all_of_it o where (o.at, o.id) > (p_after_at, p_after_id))
                when p_before_at is not null then (select count(*) from all_of_it o where (o.at, o.id) < (p_before_at, p_before_id)) - p_limit + 1
                else (select count(*) from all_of_it) - p_limit + 1 end as n
  ), page as materialized (
    select o.* from all_of_it o, first where o.n >= first.n and o.n < first.n + p_limit
  )
  select jsonb_build_object('items', coalesce((select jsonb_agg(t.told order by p.n) from page p join internal.talk_told(array(select x.h from page x), true) t on t.id = p.id), '[]'),
           'total', (select count(*) from all_of_it), 'firstAt', (select min(o.at) from all_of_it o), 'lastAt', (select max(o.at) from all_of_it o),
           'older', coalesce((select min(p.n) from page p) > 1, false), 'newer', coalesce((select max(p.n) from page p) < (select count(*) from all_of_it), false)),
         (select min(p.at) from page p), (select max(p.at) from page p)
    into v_answer, v_first, v_last;
  return v_answer || internal.talk_frame(p_space_id, coalesce(v_first, now()), coalesce(v_last, now())) || jsonb_build_object(
    'parties', internal.talk_parties(p_space_id, array[p_a, p_b], coalesce((v_answer->>'firstAt')::timestamptz, now()), now()));
end
$$;

/*
 * Who with whom. Of the whole Space: the lines between sessions and chats, how much is said inside each session, also in one whose
 * words are closed to the caller, and every session that runs. Of one session: the lines between its agent and its helpers and among
 * them. In both how often a person wrote to an agent that is there, in its chat or its session, and never what.
 */
create function public.read_talk_map(p_space_id uuid, p_session_id uuid, p_from timestamptz, p_to timestamptz, p_step_seconds integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_open uuid[];
  v_answer jsonb; v_keys text[];
begin
  perform internal.require_talk_reader(p_space_id);
  if p_session_id is not null and not exists (select 1 from public.entities e where e.id = p_session_id and e.space_id = p_space_id and e.kind = 'work_session' and e.deleted_at is null) then
    raise exception 'no such session in this Space' using errcode = 'P0002';
  end if;
  v_open := internal.talk_open_sessions(p_space_id, p_from, p_to, p_session_id);
  with between_ as materialized (
    select v.at, v.id, v.from_key, v.to_key, null::text as summary from internal.talk_between v
     where v.space_id = p_space_id and v.at >= p_from and v.at < p_to and (p_session_id is null or v.to_key = 'session.' || p_session_id and v.from_key like 'person.%')
  ), inside as materialized (
    select t.session_id, t.at, t.id::text as id, v.from_key, v.to_key, t.summary, t.from_helper, t.to_helper
      from public.session_talk t join internal.talk_inside v on v.said_id = t.id
     where t.space_id = p_space_id and t.at >= p_from and t.at < p_to and (p_session_id is null or t.session_id = p_session_id)
  ), folded as materialized (
    select f.session_id, sum(f.n) as messages, max(f.last_at) as last_at, jsonb_agg(jsonb_build_array(f.step, f.n) order by f.step) as steps from (
      select i.session_id, floor(extract(epoch from i.at - p_from) / p_step_seconds)::integer as step, count(*) as n, max(i.at) as last_at
        from inside i where p_session_id is null or not p_session_id = any (v_open) group by 1, 2) f group by f.session_id
  ), said as materialized (
    select b.* from between_ b where b.to_key is not null and b.from_key not like 'person.%'
    union all
    select i.at, i.id, i.from_key, i.to_key, i.summary from inside i where p_session_id = any (v_open) and i.to_key is not null
  ), there as materialized (
    select s.from_key as key from said s union select s.to_key from said s union select 'session.' || f.session_id from folded f
    union select 'session.' || p_session_id where p_session_id is not null
  ), typed as materialized (
    -- What people wrote to them.
    select b.at, b.id, b.from_key, b.to_key, null::text as summary from between_ b join there t on t.key = b.to_key where b.from_key like 'person.%'
    union all
    select t.queued_at, t.turn_id::text, 'person.' || t.requested_by_member_id, 'chat.' || t.chat_id, null
      from public.chat_turns t join there k on k.key = 'chat.' || t.chat_id
     where t.queued_at >= p_from and t.queued_at < p_to and t.requested_by_member_id is not null and t.requested_by_session_id is null and t.requested_by_chat_id is null
  ), ends as materialized (
    select x.*, case when (internal.talk_rank(x.from_key), x.from_key) <= (internal.talk_rank(x.to_key), x.to_key) then x.from_key else x.to_key end as a,
           floor(extract(epoch from x.at - p_from) / p_step_seconds)::integer as step
      from (select * from said union all select * from typed) x
  ), steps as materialized (
    select x.a, x.b, jsonb_agg(jsonb_build_array(x.step, x.n) order by x.step) as steps from (
      select e.a, case when e.a = e.from_key then e.to_key else e.from_key end as b, e.step, count(*) as n from ends e group by 1, 2, 3) x group by 1, 2
  ), lines as (
    select e.a, case when e.a = e.from_key then e.to_key else e.from_key end as b, count(*) filter (where e.from_key = e.a) as from_a, count(*) filter (where e.from_key <> e.a) as from_b,
           min(e.at) as first_at, max(e.at) as last_at, (array_agg(e.summary order by e.at desc, e.id desc) filter (where e.summary is not null))[1:3] as about
      from ends e group by 1, 2
  )
  select jsonb_build_object(
           'messages', (select count(*) from said) + coalesce((select sum(f.messages) from folded f), 0),
           'lines', coalesce((select jsonb_agg(jsonb_build_object('a', l.a, 'b', l.b, 'fromA', l.from_a, 'fromB', l.from_b, 'firstAt', l.first_at, 'lastAt', l.last_at,
               'about', coalesce(to_jsonb(l.about), '[]'), 'aModel', internal.talk_model(l.a, l.last_at), 'bModel', internal.talk_model(l.b, l.last_at),
               'steps', s.steps) order by l.last_at desc, l.a, l.b) from lines l join steps s on s.a = l.a and s.b = l.b), '[]'),
           'inside', coalesce((select jsonb_object_agg(f.session_id, jsonb_build_object('messages', f.messages, 'lastAt', f.last_at, 'steps', f.steps,
               'helpers', h.helpers, 'atWork', h.at_work)) from folded f cross join lateral (
                 select count(*) as helpers, count(*) filter (where h.finished is not true and ws.status in ('spawning', 'running', 'idle')
                          and coalesce(h.last_sign_at, h.started_at) >= greatest(ws.started_at, (select max(a.created_at) from public.activity a where a.entity_id = f.session_id and a.verb = 'restored'))) as at_work
                   from public.work_sessions ws left join public.session_helpers h on h.session_id = ws.entity_id and h.helper <> '' where ws.entity_id = f.session_id) h), '{}')),
         array(select t.key from there t union select t.from_key from typed t
           -- Everybody who is at work, whether they have said anything or not.
           union select 'session.' || ws.entity_id from public.work_sessions ws join public.entities e on e.id = ws.entity_id
                  where p_session_id is null and ws.status in ('spawning', 'running', 'idle') and ws.session_kind = 'agent' and e.space_id = p_space_id and e.deleted_at is null and e.visibility = 'space'
           union select 'helper.' || h.session_id || '.' || h.helper from public.session_helpers h join public.work_sessions ws on ws.entity_id = h.session_id
                  where h.session_id = p_session_id and h.helper <> '' and h.finished is not true and ws.status in ('spawning', 'running', 'idle')
           -- And the person each of them works for.
           union select 'person.' || internal.session_runner_member(split_part(t.key, '.', 2)::uuid) from there t where t.key like 'session.%'
           union select 'person.' || c.configured_by_member_id from there t join public.chats c on 'chat.' || c.entity_id = t.key where t.key like 'chat.%')
    into v_answer, v_keys;
  return v_answer || internal.talk_frame(p_space_id, p_from, p_to) || jsonb_build_object('parties', internal.talk_parties(p_space_id, v_keys, p_from, p_to));
end
$$;

/*
 * What in the talk of a period may need the person who asks. Facts, each by its rule (TALK_* in the contract):
 *
 *   notArrived   it failed, or nobody knows
 *   noAnswer     the last word between two is a question, 15 minutes old, nobody has answered it since, and who asked it is at work
 *   inCircles    more than ten messages between two within 30 minutes, taking turns, while no task of theirs moved, nothing was
 *                committed, and no pull request of theirs was opened, merged or closed
 *   noSign       a helper in the middle of a step, silent for 20 minutes, in a process that still runs
 *   inYourName   a sentence that says what the person said, wants or decided, in the talk of agents that work for them, and beside it
 *                the last three things that person wrote before, to that agent or in the chat it was started from
 *   slowest, busiest   the nearest thing that happened, for when there is nothing to show
 */
create function public.read_talk_open(p_space_id uuid, p_from timestamptz, p_to timestamptz, p_most integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp set jit = off as $$
declare
  v_open uuid[]; v_me uuid; v_name text; v_hits internal.talk_hit[]; v_since bigint[];
  v_answer jsonb; v_ids text[]; v_told jsonb; v_keys text[];
begin
  perform internal.require_talk_reader(p_space_id);
  v_me := internal.current_member_id(p_space_id);
  select m.display_name into v_name from public.members m where m.entity_id = v_me;
  v_open := internal.talk_open_sessions(p_space_id, p_from, p_to);
  v_hits := array(select h from internal.talk_hits(p_space_id, p_from, p_to, v_open, '{}') h);
  -- A period that ended before now: whoever wrote to each other since has gone on, and nothing waits there.
  if p_to < now() - interval '1 minute' then
    v_since := array(select distinct internal.talk_pair(h.from_key, h.to_key) from internal.talk_hits(p_space_id, p_to, now(), internal.talk_open_sessions(p_space_id, p_to, now()), '{}') h where h.to_key is not null);
  end if;

  -- What the words between sessions say is worked out here, each text once and by its key. Of those inside, 489 has it.
  with texts as materialized (
    select h.id, internal.talk_asks(m.body) as asks, internal.talk_claim(m.body, v_name) as sentence
      from unnest(v_hits) h cross join lateral (select x.body || '' as body from public.messages x where x.entity_id = h.message_id offset 0) m where h.said_id is null
  ), said as materialized (
    select h.id, h.at, h.from_key, h.to_key, internal.talk_pair(h.from_key, h.to_key) as pair, h.from_key < h.to_key as low, coalesce(h.asks, t.asks) as asks
      from unnest(v_hits) h left join texts t on t.id = h.id where h.to_key is not null
  ), seen as materialized (
    -- From the last one back: what is behind a message in this order came after it.
    select s.*, row_number() over back as back, min(s.at) filter (where s.low) over later as next_low, min(s.at) filter (where not s.low) over later as next_high,
           count(*) over soon as many, count(*) filter (where s.turned) over soon as turns, max(s.at) over soon as until
      from (select x.*, x.low is distinct from lag(x.low) over (partition by x.pair order by x.at, x.id) as turned from said x) s
    window back as (partition by s.pair order by s.at desc, s.id desc), later as (back rows between unbounded preceding and 1 preceding),
           soon as (partition by s.pair order by s.at range between current row and interval '30 minutes' following)
  ), waits as (
    select w.id, w.at from seen w
     where w.back = 1 and w.asks and w.at <= now() - interval '15 minutes' and (v_since is null or w.pair <> all (v_since))
       and case split_part(w.from_key, '.', 1)
         when 'session' then exists (select 1 from public.work_sessions ws where ws.entity_id = split_part(w.from_key, '.', 2)::uuid and ws.status in ('spawning', 'running', 'idle'))
         when 'helper' then exists (select 1 from public.work_sessions ws join public.session_helpers h on h.session_id = ws.entity_id and h.helper = split_part(w.from_key, '.', 3)
                                     where ws.entity_id = split_part(w.from_key, '.', 2)::uuid and ws.status in ('spawning', 'running', 'idle') and h.finished is not true)
         else false end
     order by w.at desc limit p_most
  ), rounds as (
    select distinct on (r.pair) r.pair, r.from_key as a, r.to_key as b, r.many, r.at as since, r.until
      from seen r where r.many > 10 and r.turns >= 8 order by r.pair, r.many desc, r.at desc
  ), circles as (
    select r.* from rounds r
     where not exists (
       select 1 from (select distinct split_part(k, '.', 2)::uuid as id from (values (r.a), (r.b)) v(k)) s
        where exists (select 1 from public.edges g join public.activity a on a.entity_id = g.dst_id and a.created_at between r.since and r.until
                       where g.src_id = s.id and g.type = 'working_on' and a.verb in ('work.changed', 'completed', 'updated', 'moved', 'unblocked', 'pr.linked'))
           -- A pull request is read again every few minutes. That is no change of it.
           or exists (select 1 from public.edges g join public.entities e on e.id = g.src_id and e.kind in ('commit', 'pull_request') left join public.pull_requests pr on pr.entity_id = e.id
                       where g.dst_id = s.id and g.type = 'authored_from' and (e.created_at between r.since and r.until or pr.state_changed_at between r.since and r.until)))
     order by r.until desc limit p_most
  ), slowest as (
    select q.id, case when q.low then q.next_high else q.next_low end as answered_at from seen q
     where q.asks and case when q.low then q.next_high else q.next_low end is not null order by case when q.low then q.next_high else q.next_low end - q.at desc limit 1
  ), quiet as (
    select h.session_id, h.helper, h.last_sign_at from public.session_helpers h
      join public.work_sessions ws on ws.entity_id = h.session_id and ws.status in ('spawning', 'running', 'idle')
      join public.entities e on e.id = h.session_id and e.space_id = p_space_id and e.deleted_at is null
     where h.helper <> '' and h.finished is not true and h.in_step and h.last_sign_at < least(now() - interval '20 minutes', p_to)
       and h.last_sign_at >= greatest(ws.started_at, (select max(a.created_at) from public.activity a where a.entity_id = h.session_id and a.verb = 'restored'))
       and public.session_words_open(h.session_id)
     order by h.last_sign_at limit p_most
  ), claimed as materialized (
    select h.id, h.at, split_part(h.from_key, '.', 2)::uuid as agent, t.sentence from unnest(v_hits) h join texts t on t.id = h.id where t.sentence is not null
    union all
    select c.id, c.at, c.agent, c.sentence from (
      select h.id, h.at, split_part(h.from_key, '.', 2)::uuid as agent, internal.talk_claim((select t.body from public.session_talk t where t.id = h.said_id), v_name) as sentence
        from unnest(v_hits) h where h.claims offset 0) c where c.sentence is not null
  ), mine as materialized (
    select a.agent from (select distinct c.agent from claimed c) a where internal.session_runner_member(a.agent) = v_me
  ), named as (
    select c.* from claimed c join mine m on m.agent = c.agent order by c.at desc, c.id desc limit p_most
  )
  select jsonb_build_object(
           'noAnswer', (select coalesce(jsonb_agg(w.id order by w.at desc), '[]') from waits w),
           'inCircles', (select coalesce(jsonb_agg(jsonb_build_object('a', c.a, 'b', c.b, 'messages', c.many, 'from', c.since, 'to', c.until) order by c.until desc), '[]') from circles c),
           'noSign', (select coalesce(jsonb_agg(jsonb_build_object('party', 'helper.' || q.session_id || '.' || q.helper, 'since', q.last_sign_at) order by q.last_sign_at), '[]') from quiet q),
           'notArrived', (select coalesce(jsonb_agg(n.id order by n.at desc), '[]') from (
             select h.id, h.at from unnest(v_hits) h where internal.talk_lost(h.said_id is not null, h.arrived, h.delivery, h.at, h.to_key) order by h.at desc limit p_most) n),
           'inYourName', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'sentence', n.sentence, 'yours', (
             select coalesce(jsonb_agg(jsonb_build_object('at', y.at, 'text', y.body) order by y.at), '[]') from (
               select m.created_at as at, m.body from public.messages m join public.entities e on e.id = m.entity_id and e.deleted_at is null
                where m.author_id = v_me and m.redacted_at is null and m.created_at < n.at
                  and m.anchor_id in (n.agent, (select g.dst_id from public.edges g where g.src_id = n.agent and g.type = 'launched_by' limit 1))
                  -- What an agent of theirs wrote carries their name too, and is not theirs.
                  and not exists (select 1 from public.edges g join public.entities o on o.id = g.dst_id and o.kind in ('work_session', 'chat') where g.src_id = m.entity_id and g.type = 'authored_from')
                order by m.created_at desc limit 3) y)) order by n.at desc, n.id desc), '[]') from named n),
           'questions', (select count(*) from said s where s.asks),
           'slowest', (select jsonb_build_object('question', s.id, 'answeredAt', s.answered_at) from slowest s),
           'busiest', (select jsonb_build_object('a', s.from_key, 'b', s.to_key, 'messages', s.many, 'from', s.at, 'to', s.until) from seen s order by s.many desc, s.at desc limit 1))
    into v_answer;

  v_ids := array(select jsonb_array_elements_text(v_answer->'noAnswer') union select jsonb_array_elements_text(v_answer->'notArrived')
                 union select v_answer#>>'{slowest,question}' union select c->>'id' from jsonb_array_elements(v_answer->'inYourName') c);
  select coalesce(jsonb_object_agg(t.id, t.told), '{}') into v_told from internal.talk_told(array(select h from unnest(v_hits) h where h.id = any (v_ids)), true) t;
  v_keys := array(select k from (select m.value->>'from' from jsonb_each(v_told) m union select m.value->>'to' from jsonb_each(v_told) m
                    union select c->>'a' from jsonb_array_elements(v_answer->'inCircles') c union select c->>'b' from jsonb_array_elements(v_answer->'inCircles') c
                    union select q->>'party' from jsonb_array_elements(v_answer->'noSign') q
                    union select v_answer#>>'{busiest,a}' union select v_answer#>>'{busiest,b}') v(k) where k is not null);
  return v_answer || internal.talk_frame(p_space_id, p_from, p_to) || jsonb_build_object('told', v_told, 'parties', internal.talk_parties(p_space_id, v_keys, p_from, p_to));
end
$$;

-- Pull requests by their numbers, for those that a text names. Two repositories can have the same number.
create function public.read_talk_pulls(p_space_id uuid, p_numbers integer[]) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_talk_reader(p_space_id);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', pr.entity_id, 'number', pr.number, 'repository', pr.repo, 'title', nullif(btrim(pr.title), ''), 'state', pr.state)), '[]')
            from public.pull_requests pr join public.entities e on e.id = pr.entity_id and e.deleted_at is null and e.visibility = 'space'
           where pr.space_id = p_space_id and pr.number = any (p_numbers));
end
$$;

revoke all on function internal.require_talk_reader(uuid), internal.talk_arrival(timestamptz, uuid, text), internal.talk_delivery(text),
  internal.talk_lost(boolean, boolean, text, timestamptz, text), internal.talk_model(text, timestamptz), internal.talk_hits(uuid, timestamptz, timestamptz, uuid[], jsonb),
  internal.talk_pair(text, text), internal.talk_open_sessions(uuid, timestamptz, timestamptz, uuid), internal.talk_rank(text),
  internal.talk_told(internal.talk_hit[], boolean), internal.talk_parties(uuid, text[], timestamptz, timestamptz),
  internal.talk_frame(uuid, timestamptz, timestamptz), internal.talk_last_at(uuid, timestamptz) from public;
revoke all on function public.read_talk_scope(uuid, timestamptz, timestamptz, jsonb), public.read_talk_pairs(uuid, timestamptz, timestamptz, jsonb, timestamptz, text, integer),
  public.read_talk_messages(uuid, timestamptz, timestamptz, jsonb, timestamptz, text, integer),
  public.read_talk_thread(uuid, text, text, text, timestamptz, text, timestamptz, text, integer), public.read_talk_map(uuid, uuid, timestamptz, timestamptz, integer),
  public.read_talk_open(uuid, timestamptz, timestamptz, integer), public.read_talk_pulls(uuid, integer[]) from public;
grant execute on function public.read_talk_scope(uuid, timestamptz, timestamptz, jsonb), public.read_talk_pairs(uuid, timestamptz, timestamptz, jsonb, timestamptz, text, integer),
  public.read_talk_messages(uuid, timestamptz, timestamptz, jsonb, timestamptz, text, integer),
  public.read_talk_thread(uuid, text, text, text, timestamptz, text, timestamptz, text, integer), public.read_talk_map(uuid, uuid, timestamptz, timestamptz, integer),
  public.read_talk_open(uuid, timestamptz, timestamptz, integer), public.read_talk_pulls(uuid, integer[]) to tm8_app;

reset role;
