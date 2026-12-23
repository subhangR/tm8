-- =============================================================================
-- 468  TELEMETRY, the totals: tokens and cost for each day, and how long the
--      recorded half (467) is kept. Plan item O4.
--
-- WHY A TABLE AND NOT A QUERY. What a session used is one document, read when it
-- ends and read again, larger, when it was resumed and ended again (185). So the
-- row only ever says "so far", on the last day it was read. This table keeps what
-- each day added: a session that worked on Monday and again on Thursday counts
-- on both days, and Monday does not change on Thursday.
--
-- ONE ROW for each session or chat, day and model. It grows with the work, not
-- with the requests an agent makes: some hundred rows a day.
--
-- TWO WAYS OF COUNTING, KEPT APART. Claude reports the tokens it read again from
-- its cache beside its input. Codex, and every other tool that counts the OpenAI
-- way, reports them inside its input. The four parts stored here never overlap,
-- whoever counted: `input_tokens` is new input only. `counting` says who counted,
-- and no read may add the two together. A part the tool did not report is null.
--
-- ONE BAD DOCUMENT STOPS NOTHING. What can be cleaned is cleaned. What still cannot
-- be added is left out, the others go in, and the reads count it among what is in
-- none of the numbers (469). A fault that is not the document's own (a full disk, a
-- lock, a lost connection) fails the whole job, which then catches up later.
--
-- COST is copied, never worked out: tm8 has no price list. Null means the tool
-- did not say. A session reports one figure for all its models, so it stands on
-- the row of the model it used most.
-- =============================================================================

set local lock_timeout = '5s';

set role tm8_graph_owner;

create table public.telemetry_usage (
  space_id           uuid not null references public.spaces(id) on delete cascade,
  -- UTC: the day a session ended, or a chat answered.
  day                date not null,
  source_kind        text not null check (source_kind in ('work_session', 'chat')),
  -- Not a foreign key: what was used stays used when its session is deleted.
  source_id          uuid not null,
  model              text not null check (model ~ '^\S{1,200}$'),
  counting           text not null check (counting in ('claude', 'codex')),
  teammate_id        uuid,
  input_tokens       bigint,
  cache_read_tokens  bigint,
  cache_write_tokens bigint,
  output_tokens      bigint,
  cost_usd           numeric,
  -- The newest fact in the row.
  recorded_at        timestamptz not null,
  primary key (source_id, day, model)
);
create index telemetry_usage_space_day_idx on public.telemetry_usage(space_id, day);

alter table public.telemetry_usage enable row level security;
create policy telemetry_usage_select on public.telemetry_usage for select to tm8_app
  using (space_id = any ((select internal.member_space_ids())::uuid[]));
grant select on public.telemetry_usage to tm8_app;

-- What is new since the last minute, without reading every session and answer.
create index work_sessions_usage_recorded_idx on public.work_sessions(usage_recorded_at) where usage_recorded_at is not null;
create index chat_turns_completed_idx on public.chat_turns(completed_at) where completed_at is not null;

-- -----------------------------------------------------------------------------
-- Reading what a tool left behind. EVERY NUMBER, HERE AND IN 469, COMES THROUGH
-- THESE THREE. A document can say anything, and one that says something odd must
-- not break a sum, and never a read for a whole Space. These set no path, so that
-- Postgres folds them into the query.
-- -----------------------------------------------------------------------------

-- A number from 0 to 1e15, or null. `NaN` passes a check for `>= 0`, and no sum survives it.
create function internal.telemetry_number(p_value numeric) returns numeric
language sql immutable as $$ select case when p_value between 0 and 1e15 then p_value end $$;
revoke all on function internal.telemetry_number(numeric) from public;

-- The same out of a document, where it can be missing, a text, a list or anything else.
create function internal.telemetry_number(p_value jsonb) returns numeric
language sql immutable as $$ select case when jsonb_typeof(p_value) = 'number' then internal.telemetry_number(p_value::numeric) end $$;
revoke all on function internal.telemetry_number(jsonb) from public;

-- A number of tokens or of calls: a fraction is rounded down.
create function internal.telemetry_count(p_value jsonb) returns bigint
language sql immutable as $$ select floor(internal.telemetry_number(p_value))::bigint $$;
revoke all on function internal.telemetry_count(jsonb) from public;

-- What is left of a number without a part of it. Not `greatest` alone: over a null it would answer 0.
create function internal.telemetry_without(p_all numeric, p_part numeric) returns numeric
language sql immutable set search_path = public, internal, pg_temp as $$
  select case when p_all is not null then greatest(p_all - coalesce(p_part, 0), 0) end
$$;
revoke all on function internal.telemetry_without(numeric, numeric) from public;

-- All four parts together, as far as they are known. Null: none is.
create function internal.telemetry_total(p_input numeric, p_cache_read numeric, p_cache_write numeric, p_output numeric) returns numeric
language sql immutable set search_path = public, internal, pg_temp as $$
  select case when num_nonnulls(p_input, p_cache_read, p_cache_write, p_output) > 0 then
    coalesce(p_input, 0) + coalesce(p_cache_read, 0) + coalesce(p_cache_write, 0) + coalesce(p_output, 0) end
$$;
revoke all on function internal.telemetry_total(numeric, numeric, numeric, numeric) from public;

create function internal.telemetry_model(p_model text) returns text
language sql immutable set search_path = public, internal, pg_temp as $$
  select coalesce(nullif(left(regexp_replace(btrim(p_model, ' <>'), '\s+', '-', 'g'), 200), ''), 'unknown')
$$;
revoke all on function internal.telemetry_model(text) from public;

/*
 * What a session's document says it used so far, by model. `<synthetic>` is
 * Claude's word for an answer no model gave. Codex does not split its tokens by
 * model, and names what it wrote to its cache only when there is some: its 0 there
 * says nothing.
 */
create function internal.telemetry_session_use(p_usage jsonb, p_source text, p_model text)
returns table (model text, counting text, input numeric, cache_read numeric, cache_write numeric, output numeric)
language sql immutable set search_path = public, internal, pg_temp as $$
  with said as (
    select internal.telemetry_model(m.key) as model, 'claude' as counting, m.value as t
      from jsonb_each(case when jsonb_typeof(p_usage #> '{transcript,byModel}') = 'object' then p_usage #> '{transcript,byModel}' end) m
     where p_source = 'claude_transcript' and m.key <> '<synthetic>'
    union all
    select internal.telemetry_model(coalesce(p_usage #>> '{transcript,models,0}', p_model)), 'codex', p_usage #> '{transcript,totals}'
     where p_source = 'codex_rollout'
  ), parts as (
    select s.model, s.counting, sum(internal.telemetry_count(s.t->'inputTokens')) as input, sum(internal.telemetry_count(s.t->'cacheReadTokens')) as cache_read,
           sum(case s.counting when 'codex' then nullif(internal.telemetry_count(s.t->'cacheCreationTokens'), 0)
                               else internal.telemetry_count(s.t->'cacheCreationTokens') end) as cache_write,
           sum(internal.telemetry_count(s.t->'outputTokens')) as output
      from said s group by s.model, s.counting
  )
  select p.model, p.counting,
         case p.counting when 'codex' then internal.telemetry_without(p.input, coalesce(p.cache_read, 0) + coalesce(p.cache_write, 0)) else p.input end,
         p.cache_read, p.cache_write, p.output
    from parts p where num_nonnulls(p.input, p.cache_read, p.cache_write, p.output) > 0
$$;
revoke all on function internal.telemetry_session_use(jsonb, text, text) from public;

-- -----------------------------------------------------------------------------
-- The totals job.
-- -----------------------------------------------------------------------------

-- These sessions, on the day each was read: what is new there is the reading without the days before.
create function internal.add_up_sessions(p_ids uuid[]) returns integer
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  v_rows integer;
begin
  with read_again as (
    select ws.entity_id as id, e.space_id, ws.usage_recorded_at, (ws.usage_recorded_at at time zone 'UTC')::date as day,
           internal.telemetry_number(ws.usage #> '{harness,costUsd}') as cost,
           u.*, row_number() over (partition by ws.entity_id order by internal.telemetry_total(u.input, u.cache_read, u.cache_write, u.output) desc, u.model) = 1 as is_main
      from public.work_sessions ws join public.entities e on e.id = ws.entity_id
     cross join lateral internal.telemetry_session_use(ws.usage, ws.usage_source, ws.model) u
     where ws.entity_id = any (p_ids)
  )
  insert into public.telemetry_usage as u
    (space_id, day, source_kind, source_id, model, counting, teammate_id,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, recorded_at)
  select r.space_id, r.day, 'work_session', r.id, r.model, r.counting,
         (select ed.src_id from public.edges ed where ed.dst_id = r.id and ed.type = 'participates_in'
           order by ed.created_at, ed.id limit 1),
         internal.telemetry_without(r.input, b.input), internal.telemetry_without(r.cache_read, b.cache_read),
         internal.telemetry_without(r.cache_write, b.cache_write), internal.telemetry_without(r.output, b.output),
         case when r.is_main then internal.telemetry_without(r.cost, (
           select sum(c.cost_usd) from public.telemetry_usage c where c.source_id = r.id and c.day < r.day)) end,
         r.usage_recorded_at
    from read_again r
    left join lateral (
      select sum(d.input_tokens) as input, sum(d.cache_read_tokens) as cache_read,
             sum(d.cache_write_tokens) as cache_write, sum(d.output_tokens) as output
        from public.telemetry_usage d
       where d.source_id = r.id and d.day < r.day and d.model = r.model) b on true
  on conflict (source_id, day, model) do update
     set input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
         cost_usd = excluded.cost_usd, teammate_id = excluded.teammate_id, recorded_at = excluded.recorded_at
   where u.recorded_at is distinct from excluded.recorded_at;
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;
revoke all on function internal.add_up_sessions(uuid[]) from public;

-- These chats, on every day they answered on since `p_from`. The whole of each such day, so that a late answer is
-- added to the others and not counted beside them.
create function internal.add_up_chats(p_ids uuid[], p_from timestamptz) returns integer
language plpgsql set search_path = public, internal, pg_temp as $$
declare
  v_rows integer;
begin
  with answered as (
    select distinct t.chat_id, (t.completed_at at time zone 'UTC')::date as day
      from public.chat_turns t where t.chat_id = any (p_ids) and t.completed_at >= p_from and t.usage is not null
  ), turns as (
    select t.chat_id, a.day, internal.telemetry_model(coalesce(t.model, t.pricing_model)) as model,
           coalesce(t.provider, t.pricing_provider) is distinct from 'anthropic' as reads_inside,
           internal.telemetry_count(t.usage->'input_tokens') as input, internal.telemetry_count(t.usage->'cache_read_input_tokens') as cache_read,
           internal.telemetry_count(t.usage->'cache_creation_input_tokens') as cache_write, internal.telemetry_count(t.usage->'output_tokens') as output,
           internal.telemetry_number(t.total_cost_usd) as cost, t.completed_at
      from answered a join public.chat_turns t on t.chat_id = a.chat_id and t.usage is not null
       and t.completed_at >= a.day::timestamp at time zone 'UTC' and t.completed_at < (a.day + 1)::timestamp at time zone 'UTC'
  )
  insert into public.telemetry_usage as u
    (space_id, day, source_kind, source_id, model, counting, teammate_id,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, recorded_at)
  select c.space_id, t.day, 'chat', t.chat_id, t.model, case when bool_or(t.reads_inside) then 'codex' else 'claude' end, c.teammate_id,
         sum(case when t.reads_inside then internal.telemetry_without(t.input, coalesce(t.cache_read, 0) + coalesce(t.cache_write, 0)) else t.input end),
         sum(t.cache_read), sum(t.cache_write), sum(t.output), sum(t.cost), max(t.completed_at)
    from turns t join public.chats c on c.entity_id = t.chat_id
   group by c.space_id, t.day, t.chat_id, t.model, c.teammate_id
  on conflict (source_id, day, model) do update
     set input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
         cost_usd = excluded.cost_usd, recorded_at = excluded.recorded_at
   where (u.recorded_at, u.input_tokens, u.cache_read_tokens, u.cache_write_tokens, u.output_tokens, u.cost_usd)
         is distinct from
         (excluded.recorded_at, excluded.input_tokens, excluded.cache_read_tokens, excluded.cache_write_tokens, excluded.output_tokens, excluded.cost_usd);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;
revoke all on function internal.add_up_chats(uuid[], timestamptz) from public;

create function internal.add_up_use(p_kind text, p_ids uuid[], p_from timestamptz) returns integer
language sql set search_path = public, internal, pg_temp as $$
  select case p_kind when 'chat' then internal.add_up_chats(p_ids, p_from) else internal.add_up_sessions(p_ids) end
$$;
revoke all on function internal.add_up_use(text, uuid[], timestamptz) from public;

/*
 * Adds up what was read since the last time: `{changed, skipped}`, in rows and in
 * sessions or chats. The first call goes through all the history there is.
 *
 * It goes back to ten minutes before it last came through: a transaction that
 * began earlier may have ended later. Doing the same work twice changes nothing.
 * Not to the newest fact it has: one with a time in the future would silence it.
 */
create function public.add_up_telemetry_usage(p_start_id integer) returns jsonb
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_from timestamptz := (select coalesce(max(r.totals_at), '-infinity') - interval '10 minutes' from public.telemetry_starts r);
  v_kind text;
  v_ids uuid[];
  v_id uuid;
  v_changed integer := 0;
  v_skipped integer := 0;
begin
  perform internal.require_telemetry_worker();
  foreach v_kind in array array['work_session', 'chat'] loop
    if v_kind = 'chat' then
      v_ids := array(select distinct t.chat_id from public.chat_turns t where t.completed_at >= v_from and t.usage is not null);
    else
      v_ids := array(select ws.entity_id from public.work_sessions ws where ws.usage_recorded_at >= v_from and ws.session_kind = 'agent');
    end if;
    begin
      v_changed := v_changed + internal.add_up_use(v_kind, v_ids, v_from);
    exception when data_exception or integrity_constraint_violation then
      -- One of them cannot be added. The others go in one by one.
      foreach v_id in array v_ids loop
        begin
          v_changed := v_changed + internal.add_up_use(v_kind, array[v_id], v_from);
        exception when data_exception or integrity_constraint_violation then
          v_skipped := v_skipped + 1;
        end;
      end loop;
    end;
  end loop;
  update public.telemetry_starts set totals_at = now() where id = p_start_id;
  return jsonb_build_object('changed', v_changed, 'skipped', v_skipped);
end
$$;
revoke all on function public.add_up_telemetry_usage(integer) from public;
grant execute on function public.add_up_telemetry_usage(integer) to tm8_app;

/*
 * Samples and request minutes older than 14 days become steps of 5 minutes, and
 * everything older than 13 months goes. Returns how many rows went.
 *
 * Averages for the machine, sums for requests, and for the delay of an event the
 * longest: an average would hide the one that waited.
 */
create function public.fold_telemetry() returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_fold timestamptz := date_bin('5 minutes', now() - interval '14 days', 'epoch');
  v_drop timestamptz := now() - interval '13 months';
  v_rows integer;
  v_gone integer := 0;
begin
  perform internal.require_telemetry_worker();

  insert into public.telemetry_samples
    (step_seconds, at, start_id, cores, cpu_percent, load_1m, memory_used, memory_total, swap_used, swap_total, waiting_percent,
     disk_used, disk_total, db_in_use, db_waiting, reads_waiting, connections, event_delay_ms)
  select 300, date_bin('5 minutes', s.at, 'epoch'), max(s.start_id), max(s.cores), avg(s.cpu_percent), avg(s.load_1m),
         avg(s.memory_used), max(s.memory_total), avg(s.swap_used), max(s.swap_total), avg(s.waiting_percent),
         avg(s.disk_used), max(s.disk_total), avg(s.db_in_use), avg(s.db_waiting), avg(s.reads_waiting), avg(s.connections),
         max(s.event_delay_ms)
    from public.telemetry_samples s join public.telemetry_starts r on r.id = s.start_id
   where s.step_seconds = 15 and s.at < v_fold
   group by 2, r.node_id
  on conflict do nothing;
  delete from public.telemetry_samples where (step_seconds = 15 and at < v_fold) or (step_seconds = 300 and at < v_drop);
  get diagnostics v_rows = row_count;
  v_gone := v_gone + v_rows;

  with old as (
    select r.node_id, date_bin('5 minutes', q.at, 'epoch') as step, q.*
      from public.telemetry_requests q join public.telemetry_starts r on r.id = q.start_id
     where q.step_seconds = 60 and q.at < v_fold
  ), bars as (
    select x.node_id, x.step, array_agg(x.n order by x.bar) as took
      from (select o.node_id, o.step, u.bar, sum(u.n)::integer as n
              from old o cross join lateral unnest(o.took) with ordinality u(n, bar) group by 1, 2, 3) x
     group by 1, 2
  )
  insert into public.telemetry_requests
    (step_seconds, at, start_id, answered, refused, timed_out, database_failed, other_failed, took)
  select 300, o.step, max(o.start_id), sum(o.answered), sum(o.refused), sum(o.timed_out), sum(o.database_failed), sum(o.other_failed), b.took
    from old o join bars b on b.node_id = o.node_id and b.step = o.step
   group by o.node_id, o.step, b.took
  on conflict do nothing;
  delete from public.telemetry_requests where (step_seconds = 60 and at < v_fold) or (step_seconds = 300 and at < v_drop);
  get diagnostics v_rows = row_count;
  v_gone := v_gone + v_rows;

  delete from public.telemetry_usage where day < v_drop::date;
  get diagnostics v_rows = row_count;
  v_gone := v_gone + v_rows;

  delete from public.telemetry_starts r where r.started_at < v_drop
     and not exists (select 1 from public.telemetry_samples s where s.start_id = r.id)
     and not exists (select 1 from public.telemetry_requests q where q.start_id = r.id)
     -- The run that is still going, however long it has been.
     and exists (select 1 from public.telemetry_starts later where later.node_id = r.node_id and later.started_at > r.started_at);
  get diagnostics v_rows = row_count;
  return v_gone + v_rows;
end
$$;
revoke all on function public.fold_telemetry() from public;
grant execute on function public.fold_telemetry() to tm8_app;

analyze public.telemetry_usage;
reset role;
