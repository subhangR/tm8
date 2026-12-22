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
-- and no read may add the two together.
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
  input_tokens       bigint not null,
  cache_read_tokens  bigint not null,
  cache_write_tokens bigint not null,
  output_tokens      bigint not null,
  cost_usd           numeric,
  -- The newest fact in the row. The totals job continues from the newest of all.
  recorded_at        timestamptz not null,
  primary key (source_id, day, model)
);
create index telemetry_usage_space_day_idx on public.telemetry_usage(space_id, day);
create index telemetry_usage_recorded_idx on public.telemetry_usage(source_kind, recorded_at);

alter table public.telemetry_usage enable row level security;
create policy telemetry_usage_select on public.telemetry_usage for select to tm8_app
  using (space_id = any ((select internal.member_space_ids())::uuid[]));
grant select on public.telemetry_usage to tm8_app;

-- What is new since the last minute, without reading every session and answer.
create index work_sessions_usage_recorded_idx on public.work_sessions(usage_recorded_at) where usage_recorded_at is not null;
create index chat_turns_completed_idx on public.chat_turns(completed_at) where completed_at is not null;

/*
 * Adds up what was read since the last time, and returns how many rows that
 * changed. The first call goes through all the history there is.
 *
 * It starts ten minutes before the newest fact it has: a transaction that began
 * earlier may have ended later. Doing the same work twice changes nothing.
 */
create function public.add_up_telemetry_usage() returns integer
language plpgsql security definer set search_path = public, internal, pg_temp as $$
declare
  v_from timestamptz;
  v_rows integer;
  v_changed integer := 0;
begin
  perform internal.require_telemetry_worker();

  select coalesce(max(recorded_at), '-infinity') - interval '10 minutes' into v_from
    from public.telemetry_usage where source_kind = 'work_session';
  with read_again as (
    select ws.entity_id as id, e.space_id, ws.usage, ws.usage_source, ws.usage_recorded_at,
           (ws.usage_recorded_at at time zone 'UTC')::date as day, ws.model
      from public.work_sessions ws join public.entities e on e.id = ws.entity_id
     where ws.usage_recorded_at >= v_from and ws.session_kind = 'agent'
  ), so_far as (
    select r.id, m.key as model, 'claude' as counting, m.value as t, 0 as inside
      from read_again r cross join lateral jsonb_each(r.usage #> '{transcript,byModel}') m
     where r.usage_source = 'claude_transcript'
    union all
    -- Codex does not split its tokens by model.
    select r.id, coalesce(r.usage #>> '{transcript,models,0}', r.model, 'unknown'), 'codex', r.usage #> '{transcript,totals}', 1
      from read_again r where r.usage_source = 'codex_rollout'
  ), parts as (
    select s.id, s.model, s.counting,
           greatest((s.t->>'inputTokens')::bigint
             - s.inside * ((s.t->>'cacheReadTokens')::bigint + (s.t->>'cacheCreationTokens')::bigint), 0) as input,
           (s.t->>'cacheReadTokens')::bigint as cache_read, (s.t->>'cacheCreationTokens')::bigint as cache_write,
           (s.t->>'outputTokens')::bigint as output
      from so_far s
  ), ranked as (
    select p.*, row_number() over (partition by p.id order by p.input + p.cache_read + p.cache_write + p.output desc, p.model) = 1 as is_main
      from parts p
  )
  insert into public.telemetry_usage as u
    (space_id, day, source_kind, source_id, model, counting, teammate_id,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, recorded_at)
  select r.space_id, r.day, 'work_session', r.id, regexp_replace(k.model, '\s+', '-', 'g'), k.counting,
         (select ed.src_id from public.edges ed where ed.dst_id = r.id and ed.type = 'participates_in'
           order by ed.created_at, ed.id limit 1),
         greatest(k.input - coalesce(b.input, 0), 0), greatest(k.cache_read - coalesce(b.cache_read, 0), 0),
         greatest(k.cache_write - coalesce(b.cache_write, 0), 0), greatest(k.output - coalesce(b.output, 0), 0),
         -- Not `greatest` over a null: it would answer 0 for a tool that said nothing.
         case when k.is_main and r.usage #>> '{harness,costUsd}' is not null
              then greatest((r.usage #>> '{harness,costUsd}')::numeric - coalesce((
                select sum(c.cost_usd) from public.telemetry_usage c where c.source_id = r.id and c.day < r.day), 0), 0) end,
         r.usage_recorded_at
    from ranked k join read_again r on r.id = k.id
    left join lateral (
      select sum(d.input_tokens) as input, sum(d.cache_read_tokens) as cache_read,
             sum(d.cache_write_tokens) as cache_write, sum(d.output_tokens) as output
        from public.telemetry_usage d
       where d.source_id = r.id and d.day < r.day and d.model = regexp_replace(k.model, '\s+', '-', 'g')) b on true
  on conflict (source_id, day, model) do update
     set input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
         cost_usd = excluded.cost_usd, teammate_id = excluded.teammate_id, recorded_at = excluded.recorded_at
   where u.recorded_at is distinct from excluded.recorded_at;
  get diagnostics v_rows = row_count;
  v_changed := v_changed + v_rows;

  select coalesce(max(recorded_at), '-infinity') - interval '10 minutes' into v_from
    from public.telemetry_usage where source_kind = 'chat';
  with answered as (
    select distinct t.chat_id, (t.completed_at at time zone 'UTC')::date as day
      from public.chat_turns t where t.completed_at >= v_from and t.usage is not null
  ), turns as (
    -- The whole of each such day, so a late answer is added to the others and not counted beside them.
    select t.chat_id, a.day, regexp_replace(coalesce(t.model, t.pricing_model), '\s+', '-', 'g') as model,
           case when coalesce(t.provider, t.pricing_provider) = 'anthropic' then 'claude' else 'codex' end as counting,
           coalesce((t.usage->>'input_tokens')::bigint, 0) as input,
           coalesce((t.usage->>'cache_read_input_tokens')::bigint, 0) as cache_read,
           coalesce((t.usage->>'cache_creation_input_tokens')::bigint, 0) as cache_write,
           coalesce((t.usage->>'output_tokens')::bigint, 0) as output,
           t.total_cost_usd, t.completed_at
      from answered a join public.chat_turns t on t.chat_id = a.chat_id and t.usage is not null
       and t.completed_at >= a.day::timestamp at time zone 'UTC' and t.completed_at < (a.day + 1)::timestamp at time zone 'UTC'
  )
  insert into public.telemetry_usage as u
    (space_id, day, source_kind, source_id, model, counting, teammate_id,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, recorded_at)
  select c.space_id, t.day, 'chat', t.chat_id, t.model, min(t.counting), c.teammate_id,
         sum(case t.counting when 'codex' then greatest(t.input - t.cache_read - t.cache_write, 0) else t.input end),
         sum(t.cache_read), sum(t.cache_write), sum(t.output), sum(t.total_cost_usd), max(t.completed_at)
    from turns t join public.chats c on c.entity_id = t.chat_id
   group by c.space_id, t.day, t.chat_id, t.model, c.teammate_id
  on conflict (source_id, day, model) do update
     set input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
         cost_usd = excluded.cost_usd, recorded_at = excluded.recorded_at
   where (u.recorded_at, u.input_tokens, u.cache_read_tokens, u.output_tokens, u.cost_usd)
         is distinct from (excluded.recorded_at, excluded.input_tokens, excluded.cache_read_tokens, excluded.output_tokens, excluded.cost_usd);
  get diagnostics v_rows = row_count;
  return v_changed + v_rows;
end
$$;
revoke all on function public.add_up_telemetry_usage() from public;
grant execute on function public.add_up_telemetry_usage() to tm8_app;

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
