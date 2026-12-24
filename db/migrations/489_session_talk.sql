-- =============================================================================
-- 489  TALK, the recorded half: what the agent of a session and the helpers
--      inside it write to each other. 492 adds the reads of the page.
--
-- What sessions and chats write to each other is in `messages`. What happens
-- inside ONE session tm8 did not know: the agent's tool writes it on the disk of
-- this server, and nothing read it. In one session 46 agents wrote 388 messages,
-- and the person they worked for saw none of them. Now the server reads those
-- records (packages/server/src/talk/recorder.ts) and writes here who said what
-- to whom, on which model, and the last step each of them took.
--
-- WHOSE WORDS A READER GETS is one question for two doors: `execution.transcript`
-- and Talk both ask `session_words_open`. Whoever may open the session, and never
-- one that runs on somebody else's private login (257). The tables themselves
-- answer nobody: tm8_app has no way in, and 492 reads them for whoever may.
--
-- WHO WRITES. The server's own recorder and nobody else, by the background claim
-- 306 introduced. No request, command line or agent can carry it.
--
-- NO TOKEN GETS IN. The server takes tokens of known shapes out of every text
-- before it sends it. A row that still has one is refused here.
--
-- ONCE. Every message has a key from its record, unique in the session. So a
-- record can be read again from its beginning, and nothing is there twice.
--
-- THE SWITCH is one for each Space, and on until somebody switches it off. Off
-- holds for what was read a moment before, too: this door asks it at each write,
-- and whoever is told "off" has waited for the write that was under way. What was
-- said while it was off is not read later either, nor what a helper was started
-- for or did then.
--
-- HOW LONG. As long as the session. It all goes with it.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

/*
 * The tokens that `cleanTalkText` (packages/execution/src/transcript/talk.ts) takes out, in the same shapes: those of 086, and tm8's
 * own in full, where the secret stands behind a dot. Behind the edge of a word, or behind a character that is written as several:
 * `\n` in a quoted answer, `%3D` in an address. And what is left behind the dot where another tool took out the first half.
 */
create function internal.talk_token_shape() returns text
language sql immutable parallel safe set search_path = public, internal, pg_temp as $$
  select '(^|[^A-Za-z0-9_-]|\\[abfnrtv]|\\u[0-9A-Fa-f]{4}|%[0-9A-Fa-f]{2})(?:tm8[a-z]+_[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*|sk-[A-Za-z0-9_-]{16,}'
    || '|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,})|\[credential-redacted\](?:\.[A-Za-z0-9_-]{16,})+'
$$;
create function internal.talk_has_token(p_text text) returns boolean
language sql immutable parallel safe set search_path = public, internal, pg_temp as $$
  select coalesce(p_text ~ internal.talk_token_shape(), false)
$$;

-- -----------------------------------------------------------------------------
-- 1. The tables. In all of them `helper` '' is the session's own agent.
-- -----------------------------------------------------------------------------

-- No row: on, and never switched.
create table public.space_talk (
  space_id   uuid primary key references public.spaces(id) on delete cascade,
  recording  boolean not null,
  -- Switched on again then. What was said before is not read any more.
  not_before timestamptz,
  changed_at timestamptz not null,
  changed_by uuid references public.entities(id) on delete set null
);

create table public.session_talk_records (
  session_id        uuid primary key references public.work_sessions(entity_id) on delete cascade,
  -- Which record. A session that goes on under another id is read from the beginning of that one.
  native_session_id text,
  -- reading: there may be more. read: to the end, and the session has ended. none: there is no record tm8 can read.
  state             text not null check (state in ('reading', 'read', 'none')),
  -- Somebody opened a session from before, and waits for it.
  asked_at          timestamptz,
  read_at           timestamptz
);
create index session_talk_records_reading_idx on public.session_talk_records(session_id) where state = 'reading';

create table public.session_helpers (
  session_id   uuid not null references public.session_talk_records(session_id) on delete cascade,
  helper       text not null check (helper ~ '^[A-Za-z0-9_-]{0,80}$'),
  -- What its agent started it for, in that agent's words.
  name         text check (char_length(name) <= 200 and not internal.talk_has_token(name)),
  effort       text check (char_length(effort) <= 40),
  started_by   text,
  started_at   timestamptz,
  -- It has reported and waits for nothing. Null: nothing says so yet.
  finished     boolean,
  -- How far its record is read, in bytes.
  place        bigint not null default 0 check (place >= 0),
  last_sign_at timestamptz,
  -- Whether the last line left it in the middle of a step.
  in_step      boolean,
  -- Its last step in plain words. One value, not a list.
  step         text check (char_length(step) <= 200 and not internal.talk_has_token(step)),
  step_at      timestamptz,
  primary key (session_id, helper)
);

-- The model that really answered, from its first answer on until the next row. A message keeps the one of its moment.
create table public.session_models (
  session_id uuid not null,
  helper     text not null,
  since      timestamptz not null,
  model      text not null check (char_length(model) between 1 and 200),
  primary key (session_id, helper, since),
  foreign key (session_id, helper) references public.session_helpers(session_id, helper) on delete cascade
);

create table public.session_talk (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.session_talk_records(session_id) on delete cascade,
  space_id    uuid not null references public.spaces(id) on delete cascade,
  -- From the record: the call that sent it, or a fingerprint of the report.
  key         text not null check (key ~ '^[A-Za-z0-9_.:-]{1,200}$'),
  at          timestamptz not null,
  kind        text not null check (kind in ('brief', 'message', 'report')),
  from_helper text not null,
  -- Null: the tool has not said yet whom it meant, or knows nobody by that name (`sent_to`).
  to_helper   text,
  sent_to     text check (char_length(sent_to) <= 200),
  summary     text check (char_length(summary) <= 500),
  -- The first 20,000 characters. `chars` counts all there were, `hidden` the tokens that were taken out.
  body        text not null check (char_length(body) between 1 and 20000),
  chars       integer not null check (chars > 0),
  hidden      integer not null default 0,
  -- Its receiver's own record has it. False: the tool refused it. Null: neither, so far.
  arrived     boolean,
  -- What a program can tell of what it is for. `asks`: a question, by its last words.
  asks        boolean not null,
  purpose     text check (purpose in ('task', 'question', 'verdict', 'progress')),
  unique (session_id, key),
  check (not internal.talk_has_token(concat_ws(' ', sent_to, summary, body)))
);
create index session_talk_space_at_idx on public.session_talk(space_id, at desc, id desc);
create index session_talk_session_at_idx on public.session_talk(session_id, at desc, id desc);

alter table public.space_talk           enable row level security;
alter table public.session_talk_records enable row level security;
alter table public.session_helpers      enable row level security;
alter table public.session_models       enable row level security;
alter table public.session_talk         enable row level security;

-- -----------------------------------------------------------------------------
-- 2. Whose words a reader may read.
-- -----------------------------------------------------------------------------
-- In PL/pgSQL, because a read of Talk asks it for a hundred sessions at once: in SQL the two rules would be planned again for each.
create function public.session_words_open(p_session_id uuid) returns boolean
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform 1 from public.work_sessions ws where ws.entity_id = p_session_id;
  if not found then return false; end if;
  return internal.entity_readable(p_session_id) and public.session_stream_credential_allowed(p_session_id);
end
$$;
revoke all on function public.session_words_open(uuid) from public;
grant execute on function public.session_words_open(uuid) to tm8_app;
comment on function public.session_words_open(uuid) is
  '489: may the caller read what the agents of this session say? The one rule of execution.transcript and of Talk: '
  'whoever may open the session, and never one that runs on somebody else''s private login (257).';

-- -----------------------------------------------------------------------------
-- 3. What a message is for, as far as its words show. The page and the reads of
--    492 ask the same of the messages between sessions, so the rule is here.
-- -----------------------------------------------------------------------------

/*
 * A question, by its last three sentences or lines. The lines of a list under a question belong to it, so they do not count,
 * unless one of them asks. A question mark in the middle of an address or of code ends no sentence. Most texts hold neither a
 * question mark nor one of the phrases, and are answered at once.
 */
create function internal.talk_asks(p_text text) returns boolean
language sql immutable parallel safe set search_path = public, internal, pg_temp as $$
  select case when right(p_text, 1500) ~* '\?|\m(may|shall|should) I\M|please decide|do you want|unless you say no' then (
    select coalesce(bool_or(x.said ~ '\?[]"''”»)*_`]*$' or x.said ~* '\m(may|shall|should) I\M|\mplease decide\M|\mdo you want\M|\munless you say no\M'), false)
      from (select btrim(s.said) as said
              -- A line for each sentence. The number in front of a line ends none.
              from string_to_table(regexp_replace(regexp_replace(right(p_text, 1500), '(^|\n)\s*\d+[.)]\s+', E'\n- ', 'g'),
                     '([.!?][]"''”»)*_`]*)\s+', E'\\1\n', 'g'), E'\n') with ordinality s(said, n)
             where btrim(s.said) <> '' and not (s.said ~ '^\s*[-*•]\s' and s.said !~ '\?')
             order by s.n desc limit 3) x) else false end
$$;

create function internal.talk_purpose(p_kind text, p_text text, p_chars integer, p_asks boolean) returns text
language sql immutable parallel safe set search_path = public, internal, pg_temp as $$
  select case
    when p_kind = 'brief' then 'task'
    when p_asks then 'question'
    when p_kind = 'report' and ltrim(split_part(ltrim(p_text, E' \n\r\t'), E'\n', 1), '#*_> ')
      ~* '^(verdict|result|pass(ed)?|fail(ed|s)?|hold|approved?|rejected|needs changes|no findings|not ready|ready|blocks?|blocked|lgtm)\M|\mverdict\M' then 'verdict'
    when p_kind = 'report' and p_chars < 600 then 'progress'
  end
$$;

-- -----------------------------------------------------------------------------
-- 4. The recorder's doors.
-- -----------------------------------------------------------------------------
create function internal.require_talk_worker() returns void
language plpgsql stable set search_path = public, internal, pg_temp as $$
begin
  if internal.claim_text('tm8.background_job') is distinct from 'talk'
     or nullif(current_setting('tm8.session_space_id', true), '') is not null then
    raise exception 'only the server records what agents write to each other' using errcode = '42501',
      detail = jsonb_build_object('reason', 'talk_worker_only')::text;
  end if;
end
$$;

/*
 * What this server reads next: the sessions that run on it, then those that ended and are not read to their end, one that
 * somebody waits for before the others, then at most `p_older` that ended in the last `p_days` days and that nobody has read.
 * With each, what names its record on the disk, and how far it is read.
 */
create function public.next_session_talk(p_node_id text, p_days integer, p_older integer) returns jsonb
language plpgsql stable security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_talk_worker();
  return (
    with wanted as (
      select ws.entity_id as id, 1 as rank, coalesce(ws.started_at, ws.created_at) as at
        from public.work_sessions ws
       where ws.status in ('spawning', 'running', 'idle') and ws.session_kind = 'agent' and ws.node_id = p_node_id
      union all
      select ws.entity_id, case when r.asked_at is not null then 2 else 3 end, coalesce(r.asked_at, ws.exited_at)
        from public.session_talk_records r join public.work_sessions ws on ws.entity_id = r.session_id
       where r.state = 'reading' and ws.status in ('exited', 'failed') and ws.node_id = p_node_id
      union all
      (select ws.entity_id, 4, ws.exited_at
         from public.work_sessions ws join public.entities e on e.id = ws.entity_id and e.deleted_at is null
         left join public.space_talk s on s.space_id = e.space_id
        where ws.status in ('exited', 'failed') and ws.session_kind = 'agent' and ws.node_id = p_node_id
          and ws.exited_at >= now() - make_interval(days => p_days) and coalesce(s.recording, true)
          and not exists (select 1 from public.session_talk_records r where r.session_id = ws.entity_id)
        order by ws.exited_at desc limit p_older)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'sessionId', w.id, 'live', w.rank = 1, 'asked', w.rank = 2, 'agentTool', ws.agent_tool, 'nativeSessionId', ws.native_session_id,
             'workdirMode', ws.workdir_mode, 'workdirPath', ws.workdir_path, 'agentConfigDir', ws.agent_config_dir,
             'places', case when r.native_session_id = ws.native_session_id then coalesce(
               (select jsonb_object_agg(h.helper, h.place) from public.session_helpers h where h.session_id = w.id), '{}') else '{}' end)
             order by w.rank, w.at desc nulls last, w.id), '[]')
      from wanted w
      join public.work_sessions ws on ws.entity_id = w.id
      join public.entities e on e.id = w.id and e.deleted_at is null
      left join public.space_talk s on s.space_id = e.space_id
      left join public.session_talk_records r on r.session_id = w.id
     -- One that has no record can still begin one when it runs again.
     where coalesce(s.recording, true) and (r.state is distinct from 'none' or (w.rank = 1 and ws.agent_tool = 'claude-code')));
end
$$;
revoke all on function public.next_session_talk(text, integer, integer) from public;
grant execute on function public.next_session_talk(text, integer, integer) to tm8_app;

/*
 * What one read of a record found, in one step with how far it got: a server that stops in between reads that part again.
 *
 *   who       one for each file that was read: helper, name, effort, finished, place, lastSignAt, inStep, step, stepAt
 *   models    helper, at, model: which model answered from then on
 *   said      key, at, kind, from, to, sentTo, summary, body, chars, hidden
 *   answers   call, helper, refused: whom the tool meant with a brief or a message, or that nobody has that name
 *   receipts  to, at, text: a message as it begins in the record of its receiver
 *
 * Answers `off` when the recording is switched off, `gone` when the session is. Otherwise how many messages are new and how
 * many arrived, and the receipts of messages that are not here yet: the record of the sender may be read after.
 */
create function public.record_session_talk(p_session_id uuid, p_native_session_id text, p_state text, p_read jsonb) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_space uuid;
  v_switch public.space_talk;
  v_asked boolean;
  v_said integer;
  v_arrived integer := 0;
  v_left jsonb := '[]';
  v_one jsonb;
begin
  perform internal.require_talk_worker();
  select e.space_id into v_space
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id and e.deleted_at is null
   where ws.entity_id = p_session_id;
  if not found then return jsonb_build_object('gone', true); end if;
  -- Held until this is written, and `set_space_talk` waits for it: nothing gets in once somebody was told that it is off. Not the row
  -- of the switch, because there is none until it is used for the first time.
  perform pg_advisory_xact_lock_shared(hashtextextended('tm8.talk_switch:' || v_space, 0));
  select * into v_switch from public.space_talk where space_id = v_space;
  if found and not v_switch.recording then return jsonb_build_object('off', true); end if;

  select r.asked_at is not null into v_asked from public.session_talk_records r where r.session_id = p_session_id for update;
  insert into public.session_talk_records as r (session_id, native_session_id, state, read_at)
  values (p_session_id, p_native_session_id, p_state, clock_timestamp())
  on conflict (session_id) do update
     set native_session_id = excluded.native_session_id, state = excluded.state, read_at = excluded.read_at,
         asked_at = case when excluded.state = 'reading' then r.asked_at end;

  -- Of what somebody did while it was off, not the words. The name of a helper has no time here, so it comes with its brief below.
  insert into public.session_helpers as h (session_id, helper, name, effort, finished, place, last_sign_at, in_step, step, step_at)
  select p_session_id, x.helper, case when v_switch.not_before is null then x.name end, x.effort, x.finished, x.place, x."lastSignAt", x."inStep",
         case when o.now then x.step end, case when o.now then x."stepAt" end
    from jsonb_to_recordset(p_read->'who') x(helper text, name text, effort text, finished boolean, place bigint, "lastSignAt" timestamptz,
           "inStep" boolean, step text, "stepAt" timestamptz)
   cross join lateral (select v_switch.not_before is null or x."stepAt" >= v_switch.not_before as now) o
  on conflict (session_id, helper) do update
     set name = coalesce(excluded.name, h.name), effort = coalesce(excluded.effort, h.effort), finished = coalesce(excluded.finished, h.finished),
         place = excluded.place, last_sign_at = coalesce(excluded.last_sign_at, h.last_sign_at), in_step = coalesce(excluded.in_step, h.in_step),
         step = coalesce(excluded.step, h.step), step_at = coalesce(excluded.step_at, h.step_at);

  -- Each read names the model of its first answer, and that may be the one that is known.
  insert into public.session_models(session_id, helper, since, model)
  select p_session_id, x.helper, x.at, x.model
    from (select m.*, lag(m.model) over (partition by m.helper order by m.at) as before
            from jsonb_to_recordset(p_read->'models') m(helper text, at timestamptz, model text)) x
   where x.model is distinct from coalesce(x.before, (
           select k.model from public.session_models k where k.session_id = p_session_id and k.helper = x.helper and k.since <= x.at
            order by k.since desc limit 1))
  on conflict do nothing;

  insert into public.session_talk(session_id, space_id, key, at, kind, from_helper, to_helper, sent_to, summary, body, chars, hidden, arrived, asks, purpose)
  select p_session_id, v_space, x.key, x.at, x.kind, x."from", x."to", x."sentTo", x.summary, x.body, x.chars, x.hidden,
         -- A report is read where it has arrived.
         case when x.kind = 'report' then true end, a.asks, internal.talk_purpose(x.kind, x.body, x.chars, a.asks)
    from jsonb_to_recordset(p_read->'said') x(key text, at timestamptz, kind text, "from" text, "to" text, "sentTo" text, summary text, body text,
           chars integer, hidden integer)
   cross join lateral (select x.kind <> 'brief' and internal.talk_asks(x.body) as asks) a
   where v_switch.not_before is null or x.at >= v_switch.not_before
   order by x.at
  on conflict (session_id, key) do nothing;
  get diagnostics v_said = row_count;

  -- A brief arrives with the helper it starts.
  update public.session_talk t
     set to_helper = coalesce(x.helper, t.to_helper), sent_to = case when x.helper is null then t.sent_to end,
         arrived = case when x.refused then false when t.kind = 'brief' then true else t.arrived end
    from jsonb_to_recordset(p_read->'answers') x(call text, helper text, refused boolean)
   where t.session_id = p_session_id and t.key = x.call;
  insert into public.session_helpers as h (session_id, helper, name, started_by, started_at)
  select distinct on (t.to_helper) p_session_id, t.to_helper, left(t.summary, 200), t.from_helper, t.at
    from jsonb_to_recordset(p_read->'answers') x(call text)
    join public.session_talk t on t.session_id = p_session_id and t.key = x.call and t.kind = 'brief' and t.to_helper is not null
   order by t.to_helper, t.at
  on conflict (session_id, helper) do update
     set name = coalesce(h.name, excluded.name), started_by = coalesce(h.started_by, excluded.started_by), started_at = coalesce(h.started_at, excluded.started_at);

  for v_one in select r.value from jsonb_array_elements(p_read->'receipts') r loop
    update public.session_talk t set arrived = true
     where t.id = (
       select w.id from public.session_talk w
        where w.session_id = p_session_id and w.kind = 'message' and w.arrived is null and w.to_helper = v_one->>'to'
          and w.at <= (v_one->>'at')::timestamptz and strpos(v_one->>'text', left(w.body, 200)) > 0
        order by w.at, w.id limit 1);
    if found then v_arrived := v_arrived + 1; else v_left := v_left || v_one; end if;
  end loop;

  -- Somebody may wait for a session in which nobody said a word. Last: from here to the end this Space's other events wait.
  if v_said + v_arrived > 0 or (v_asked and p_state <> 'reading') then
    insert into public.workspace_events(space_id, seq, event_type, payload)
    values (v_space, internal.next_event_seq(v_space), 'session.talk_changed',
      jsonb_build_object('type', 'session.talk_changed', 'sessionId', p_session_id));
  end if;
  return jsonb_build_object('said', v_said, 'arrived', v_arrived, 'left', v_left);
end
$$;
revoke all on function public.record_session_talk(uuid, text, text, jsonb) from public;
grant execute on function public.record_session_talk(uuid, text, text, jsonb) to tm8_app;

-- -----------------------------------------------------------------------------
-- 5. What a reader sets off.
-- -----------------------------------------------------------------------------

-- Somebody opened a session from before, so it is read next. True: there is something to wait for.
create function public.ask_session_talk(p_session_id uuid) returns boolean
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_state text;
begin
  if not public.session_words_open(p_session_id) then
    raise exception 'this session is not open to you' using errcode = '42501';
  end if;
  if exists (select 1 from public.entities e join public.space_talk s on s.space_id = e.space_id where e.id = p_session_id and not s.recording)
     or not exists (select 1 from public.work_sessions ws where ws.entity_id = p_session_id and ws.session_kind = 'agent') then
    return false;
  end if;
  insert into public.session_talk_records as r (session_id, state, asked_at) values (p_session_id, 'reading', now())
  on conflict (session_id) do update set asked_at = coalesce(r.asked_at, excluded.asked_at) where r.state = 'reading'
  returning r.state into v_state;
  return v_state is not null;
end
$$;
revoke all on function public.ask_session_talk(uuid) from public;
grant execute on function public.ask_session_talk(uuid) to tm8_app;

-- Not an agent: it carries its owner's identity, and would switch off what its owner looks at.
create function internal.talk_person() returns boolean
language sql stable set search_path = public, internal, pg_temp as $$
  select coalesce(internal.claim_text('tm8.auth_kind'), '') in ('browser', 'cli') and not internal.link_bound()
$$;

-- The switch as a member of the Space sees it.
create function internal.space_talk_json(p_space_id uuid) returns jsonb
language sql stable set search_path = public, internal, pg_temp as $$
  select jsonb_build_object(
    'on', coalesce(s.recording, true), 'notBefore', s.not_before, 'changedAt', s.changed_at,
    'changedBy', case when m.entity_id is not null then jsonb_build_object('id', m.entity_id, 'title', nullif(btrim(m.display_name), '')) end,
    'mayChange', internal.talk_person() and internal.is_space_admin(p_space_id))
    from (select 1) one
    left join public.space_talk s on s.space_id = p_space_id
    left join public.members m on m.entity_id = s.changed_by and m.space_id = p_space_id
$$;

create function public.set_space_talk(p_space_id uuid, p_recording boolean) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
begin
  perform internal.require_space_member(p_space_id);
  if not internal.talk_person() then
    raise exception 'only a person switches this, not an agent' using errcode = '42501', detail = jsonb_build_object('reason', 'human_session_required')::text;
  end if;
  perform internal.require_space_admin(p_space_id);
  -- Whatever the recorder is writing now is written first (`record_session_talk`). So "off" means that nothing comes after it.
  perform pg_advisory_xact_lock(hashtextextended('tm8.talk_switch:' || p_space_id, 0));
  insert into public.space_talk as s (space_id, recording, changed_at, changed_by)
  select p_space_id, p_recording, clock_timestamp(), internal.current_member_id(p_space_id)
   where not p_recording or exists (select 1 from public.space_talk where space_id = p_space_id)
  on conflict (space_id) do update
     set recording = excluded.recording, changed_at = excluded.changed_at, changed_by = excluded.changed_by,
         not_before = case when excluded.recording then excluded.changed_at else s.not_before end
   where s.recording is distinct from excluded.recording;
  return internal.space_talk_json(p_space_id);
end
$$;
revoke all on function public.set_space_talk(uuid, boolean) from public;
grant execute on function public.set_space_talk(uuid, boolean) to tm8_app;

revoke all on function internal.talk_token_shape(), internal.talk_has_token(text), internal.talk_asks(text), internal.talk_purpose(text, text, integer, boolean), internal.require_talk_worker(),
  internal.space_talk_json(uuid), internal.talk_person() from public;

analyze public.space_talk, public.session_talk_records, public.session_helpers, public.session_models, public.session_talk;
reset role;

-- -----------------------------------------------------------------------------
-- 6. The event: 313's list, and the session that has something new. That
--    function belongs to whoever applies the changes, as it did before.
-- -----------------------------------------------------------------------------
create or replace function internal.event_subject_ids(p_event_type text, p_payload jsonb)
returns uuid[] language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
  select array(
    select distinct candidate::uuid
      from unnest(case
        when p_event_type in ('entity.upsert', 'entity.deleted', 'entity.activity_touched',
                              'session.outcome_changed', 'session.process_changed')
          then array[p_payload ->> 'id']
        when p_event_type in ('edge.upsert', 'edge.deleted', 'edge.ended')
          then array[p_payload ->> 'src_id', p_payload ->> 'dst_id']
        when p_event_type in ('message.created', 'message.updated', 'message.deleted')
          then array[p_payload ->> 'entity_id', p_payload ->> 'anchor_id']
        when p_event_type = 'entity.seen'
          then array[p_payload ->> 'entityId']
        when p_event_type = 'counter.changed'
          then array[p_payload ->> 'entity_id']
        when p_event_type = 'activity.created'
          then array[p_payload ->> 'entity_id']
        when p_event_type in ('notification.created', 'notification.read')
          then array[p_payload ->> 'target_entity_id']
        when p_event_type = 'git.commit_recorded'
          then array[p_payload ->> 'commitEntityId']
        when p_event_type = 'git.pr_state_changed'
          then array[p_payload ->> 'prEntityId']
        when p_event_type = 'git.worktree_status_changed'
          then array[p_payload ->> 'worktreeEntityId']
        when p_event_type = 'session.talk_changed'
          then array[p_payload ->> 'sessionId']
        else array[]::text[]
      end) as candidate
     where candidate ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     order by 1)
$$;
