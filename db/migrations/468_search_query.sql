-- 468_search_query.sql
--
-- Search v1, the read side (docs/features/search/DESIGN.md §10 and §12).
-- 467 built the index and the doors that fill it. This file adds the doors a
-- query reads through.
--
-- WHY THE LEGS ARE DEFINER DOORS AND NOT PLAIN SELECTS UNDER RLS. The design
-- had the keyword leg run as tm8_app under row-level security. Postgres will
-- not use an index for a qual whose operator is not leakproof on a table with
-- a policy: the policy must run first. `tsvector @@ tsquery`, the trigram
-- operators and pgvector's distance operators are none of them leakproof, so
-- under RLS every search would read every passage in the database. Each leg is
-- therefore a SECURITY DEFINER function that
--   1. refuses a caller who is not an active member of the Space (with the
--      session pin applied), through internal.search_require_reader, and
--   2. applies the entity policy itself, to the hit and to its anchor, with
--      internal.search_visible, the same expression as the entities_select
--      policy once membership is known.
-- db/test/search_query.test.mjs holds that expression to the policy: a member
-- of one Space sees nothing of another, a tombstone and a redacted message are
-- gone before the indexer catches up, and what a leg returns is exactly what
-- the same caller can select from public.entities.
--
-- The legs return ids and scores. Fusion, collapse, priors, snippets and the
-- byte budget are TypeScript (packages/server/src/search/query.ts): they are
-- the parts that get tuned against the golden set, and a migration is the
-- wrong place for a number that changes.
--
-- The vector leg is written against `real[]` and builds its statement at run
-- time from internal.search_state('vectors'), so this file has no dependency
-- on pgvector. Where the database server has pgvector this migration enables
-- it; search_vectors_setup, called by the server once its model host is up,
-- builds the index and records what it found. Until then the leg answers with
-- no rows and the query serves keyword results.
--
-- Rollback: db/rollback/468_search_query.down.sql.

set local lock_timeout = '5s';
-- pgvector is optional. Where the database server has it, enable it now, while
-- this migration still runs as the role that may: it is not a trusted
-- extension before 0.8, so the schema owner cannot do this later by itself.
-- A server without it migrates all the same and search answers with keywords.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'vector') then
    begin
      create extension if not exists vector with schema extensions;
    exception when others then
      raise notice 'search: pgvector is installed but could not be enabled (%). Keyword search is unaffected.', sqlerrm;
    end;
  end if;
end
$$;

set role tm8_graph_owner;

-- ---------------------------------------------------------------------------
-- 1. Who may search, and what they may see
-- ---------------------------------------------------------------------------

-- Refuses unless the caller is an active member of the Space. The session pin
-- is applied by internal.member_space_ids(). The same error whether the Space
-- does not exist or the caller is not in it.
create function internal.search_require_reader(p_space_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
begin
  perform internal.require_identity();
  if p_space_id is null or not (p_space_id = any (internal.member_space_ids())) then
    raise exception 'not a member of this space' using errcode = '42501';
  end if;
end
$$;

-- The entities_select policy for a caller already known to be a member of the
-- row's Space, plus the live check. Kept a plain SQL function so the planner
-- can inline it into each leg.
create function internal.search_visible(
  p_id uuid, p_space_id uuid, p_kind text, p_visibility text, p_deleted_at timestamptz)
returns boolean
language sql
stable
as $$
  select p_deleted_at is null
     and (p_visibility = 'space'
          or (p_visibility = 'restricted' and p_kind = 'project'
              and internal.entity_row_visible(p_id, p_space_id, p_kind, p_visibility)))
$$;

-- A redacted message keeps its entity row, so the entity policy alone does not
-- hide it. 467 removes its index row in the redacting transaction; this is the
-- query-time half of the same rule (DESIGN.md §12).
create function internal.search_live(p_entity_id uuid, p_kind text)
returns boolean
language sql
stable
as $$
  select p_kind <> 'message'
      or not exists (select 1 from public.messages m
                      where m.entity_id = p_entity_id and m.redacted_at is not null)
$$;

-- `within`: the entity, its descendants, and (through the anchor column of the
-- index) the messages anchored on them. Bounded in depth and in size; a subtree
-- larger than the bound is searched as far as the bound reaches.
create function internal.search_scope(p_within uuid)
returns uuid[]
language sql
stable
as $$
  with recursive tree as (
    select p_within as id, 0 as depth
    union all
    select e.id, t.depth + 1
      from tree t
      join public.entities e on e.parent_id = t.id
     where e.deleted_at is null and t.depth < 16
  )
  select coalesce(array_agg(id), '{}'::uuid[]) from (select id from tree limit 20000) bounded
$$;

-- One typed row of filters out of the request's JSON, so every leg applies the
-- same ones the same way.
create type internal.search_filters as (
  kinds      text[],
  statuses   text[],
  labels     uuid[],
  scope      uuid[],
  author     uuid,
  updated_after  timestamptz,
  updated_before timestamptz
);

create function internal.search_filters_of(p_filters jsonb)
returns internal.search_filters
language plpgsql
stable
as $$
declare
  f internal.search_filters;
  v_within uuid;
begin
  if p_filters is null or jsonb_typeof(p_filters) <> 'object' then
    return f;
  end if;
  if jsonb_typeof(p_filters -> 'kinds') = 'array' and jsonb_array_length(p_filters -> 'kinds') > 0 then
    f.kinds := array(select jsonb_array_elements_text(p_filters -> 'kinds'));
  end if;
  if jsonb_typeof(p_filters -> 'status') = 'array' and jsonb_array_length(p_filters -> 'status') > 0 then
    f.statuses := array(select jsonb_array_elements_text(p_filters -> 'status'));
  end if;
  if jsonb_typeof(p_filters -> 'labels') = 'array' and jsonb_array_length(p_filters -> 'labels') > 0 then
    f.labels := array(select (jsonb_array_elements_text(p_filters -> 'labels'))::uuid);
  end if;
  v_within := nullif(p_filters ->> 'within', '')::uuid;
  if v_within is not null then
    f.scope := internal.search_scope(v_within);
  end if;
  f.author := nullif(p_filters ->> 'author', '')::uuid;
  f.updated_after := nullif(p_filters ->> 'updatedAfter', '')::timestamptz;
  f.updated_before := nullif(p_filters ->> 'updatedBefore', '')::timestamptz;
  return f;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The tsquery
-- ---------------------------------------------------------------------------

-- One lexeme as a tsquery, optionally a prefix. Identifier lexemes come from a
-- fixed character set (packages/server/src/search/identifiers.ts); anything a
-- tsquery would read as syntax is dropped all the same.
create function internal.search_lexeme_query(p_lexeme text, p_prefix boolean)
returns tsquery
language sql
immutable
as $$
  select case
    when cleaned = '' then null
    else (quote_literal(cleaned) || case when p_prefix then ':*' else '' end)::tsquery
  end
  from (select regexp_replace(lower(coalesce(p_lexeme, '')), '[''\\:&|!()<>*[:space:]]', '', 'g') as cleaned) c
$$;

-- p_text is in websearch syntax (quoted phrases, -excluded, `or`). It is read
-- twice, stemmed and exact, and the two are ORed, which is how the index was
-- built (467 internal.search_tsv). Identifier lexemes are ANDed on, or ORed
-- when p_any asks for the relaxed query. p_excluded is words or phrases the
-- result must not hold; it is applied last, so it binds the whole query however
-- the rest was combined (websearch's own "-word" binds only its neighbour once
-- an "or" is in the text).
create function internal.search_tsquery(p_text text, p_ids text[], p_prefixes text[], p_any boolean, p_excluded text[])
returns tsquery
language plpgsql
stable
as $$
declare
  v_text text := btrim(public.search_fold(p_text));
  v_query tsquery;
  v_part tsquery;
  v_lexeme text;
  v_word text;
begin
  if v_text <> '' then
    v_query := websearch_to_tsquery('english', v_text) || websearch_to_tsquery('simple', v_text);
    if numnode(v_query) = 0 then
      v_query := null;
    end if;
  end if;
  foreach v_lexeme in array coalesce(p_ids, '{}'::text[]) loop
    v_part := internal.search_lexeme_query(v_lexeme, false);
    continue when v_part is null;
    v_query := case when v_query is null then v_part when p_any then v_query || v_part else v_query && v_part end;
  end loop;
  foreach v_lexeme in array coalesce(p_prefixes, '{}'::text[]) loop
    v_part := internal.search_lexeme_query(v_lexeme, true);
    continue when v_part is null;
    v_query := case when v_query is null then v_part when p_any then v_query || v_part else v_query && v_part end;
  end loop;
  if v_query is null then
    return null;
  end if;
  foreach v_word in array coalesce(p_excluded, '{}'::text[]) loop
    v_word := btrim(replace(public.search_fold(v_word), '"', ' '));
    continue when v_word = '';
    -- Quoted, so a multi-word exclusion is a phrase and nothing in it is syntax.
    v_part := websearch_to_tsquery('english', '"' || v_word || '"') || websearch_to_tsquery('simple', '"' || v_word || '"');
    continue when numnode(v_part) = 0;
    v_query := v_query && !! v_part;
  end loop;
  return v_query;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Keyword leg
-- ---------------------------------------------------------------------------

create function public.search_keyword(
  p_space_id uuid,
  p_text text,
  p_ids text[],
  p_prefixes text[],
  p_any boolean,
  p_filters jsonb,
  p_limit integer default 100,
  p_excluded text[] default null
)
returns table (
  chunk_id bigint,
  entity_id uuid,
  ord smallint,
  score real,
  in_title boolean,
  in_header boolean,
  in_body boolean
)
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
declare
  v_query tsquery;
  f internal.search_filters;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 400);
begin
  perform internal.search_require_reader(p_space_id);
  v_query := internal.search_tsquery(p_text, p_ids, p_prefixes, coalesce(p_any, false), p_excluded);
  if v_query is null then
    return;
  end if;
  f := internal.search_filters_of(p_filters);

  return query
  select top.chunk_id, top.entity_id, top.ord, top.score,
         ts_rank('{0, 0, 0, 1}', top.tsv, v_query) > 0,
         ts_rank('{0, 0, 1, 0}', top.tsv, v_query) > 0,
         ts_rank('{1, 1, 0, 0}', top.tsv, v_query) > 0
    from (
      select c.chunk_id, c.entity_id, c.ord, c.tsv,
             ts_rank_cd('{0.1, 0.2, 0.6, 1.0}', c.tsv, v_query, 1 | 32)::real as score
        from public.search_chunks c
        join public.entities e on e.id = c.entity_id
        left join public.entities a on a.id = c.anchor_id
       where c.space_id = p_space_id
         and c.tsv @@ v_query
         and e.space_id = p_space_id
         and internal.search_visible(e.id, e.space_id, e.kind, e.visibility, e.deleted_at)
         and internal.search_live(c.entity_id, c.kind)
         and (c.anchor_id is null
              or (a.id is not null and a.space_id = p_space_id
                  and internal.search_visible(a.id, a.space_id, a.kind, a.visibility, a.deleted_at)))
         and (f.kinds is null or c.kind = any (f.kinds))
         and (f.statuses is null or e.status_category = any (f.statuses))
         and (f.labels is null or e.labels @> f.labels)
         and (f.scope is null or c.entity_id = any (f.scope) or c.anchor_id = any (f.scope))
         and (f.author is null or e.created_by = f.author)
         and (f.updated_after is null or e.updated_at >= f.updated_after)
         and (f.updated_before is null or e.updated_at < f.updated_before)
       order by score desc, c.chunk_id
       limit v_limit
    ) top
   order by top.score desc, top.chunk_id;
end
$$;

comment on function public.search_keyword(uuid, text, text[], text[], boolean, jsonb, integer, text[]) is
  'Search v1 keyword leg: the best passages of one Space for a websearch-syntax text and identifier lexemes. Members only; applies the entity policy to the hit and its anchor.';

-- ---------------------------------------------------------------------------
-- 4. Title leg: exact, contained and misspelled titles
-- ---------------------------------------------------------------------------

create function public.search_titles(
  p_space_id uuid,
  p_query text,
  p_filters jsonb,
  p_limit integer default 50
)
returns table (
  entity_id uuid,
  similarity real,
  is_exact boolean,
  is_contained boolean
)
language plpgsql
stable
security definer
set search_path = public, internal, extensions, pg_temp
as $$
declare
  v_query text := regexp_replace(btrim(public.search_fold(p_query)), '\s+', ' ', 'g');
  v_like text;
  f internal.search_filters;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform internal.search_require_reader(p_space_id);
  if length(v_query) < 3 then
    return;
  end if;
  f := internal.search_filters_of(p_filters);
  v_like := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  select d.entity_id,
         greatest(extensions.similarity(d.title_norm, v_query),
                  extensions.word_similarity(v_query, d.title_norm))::real as similarity,
         regexp_replace(btrim(d.title_norm), '\s+', ' ', 'g') = v_query,
         d.title_norm like v_like
    from public.search_docs d
    join public.entities e on e.id = d.entity_id
    left join public.entities a on a.id = d.anchor_id
   where d.space_id = p_space_id
     and d.title_norm <> ''
     and (d.title_norm % v_query or v_query <% d.title_norm or d.title_norm like v_like)
     and e.space_id = p_space_id
     and internal.search_visible(e.id, e.space_id, e.kind, e.visibility, e.deleted_at)
     and internal.search_live(d.entity_id, d.kind)
     and (d.anchor_id is null
          or (a.id is not null and a.space_id = p_space_id
              and internal.search_visible(a.id, a.space_id, a.kind, a.visibility, a.deleted_at)))
     and (f.kinds is null or d.kind = any (f.kinds))
     and (f.statuses is null or e.status_category = any (f.statuses))
     and (f.labels is null or e.labels @> f.labels)
     and (f.scope is null or d.entity_id = any (f.scope) or d.anchor_id = any (f.scope))
     and (f.author is null or e.created_by = f.author)
     and (f.updated_after is null or e.updated_at >= f.updated_after)
     and (f.updated_before is null or e.updated_at < f.updated_before)
   order by 3 desc, 4 desc, 2 desc, d.entity_id
   limit v_limit;
end
$$;

comment on function public.search_titles(uuid, text, jsonb, integer) is
  'Search v1 title leg: entities whose title equals, contains or is trigram-similar to the query. Members only.';

-- ---------------------------------------------------------------------------
-- 5. Vocabulary: which query words the Space knows, and near misses
-- ---------------------------------------------------------------------------

-- For each word: how many entities hold it, whether any passage matches it at
-- all (stemmed or exact), and, for a word nothing matches, up to three near
-- words from the Space's vocabulary. The vocabulary is per Space, not per
-- reader (DESIGN.md §6.3, open decision 2).
create function public.search_vocab(p_space_id uuid, p_terms text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, extensions, pg_temp
as $$
declare
  v_term text;
  v_ndoc integer;
  v_known boolean;
  v_suggestions jsonb;
  v_out jsonb := '[]'::jsonb;
  v_query tsquery;
begin
  perform internal.search_require_reader(p_space_id);
  for v_term in
    select distinct btrim(public.search_fold(t))
      from unnest(coalesce(p_terms, '{}'::text[])) t
     where btrim(public.search_fold(t)) <> ''
     limit 24
  loop
    select t.ndoc into v_ndoc
      from public.search_terms t
     where t.space_id = p_space_id and t.term = v_term;
    v_ndoc := coalesce(v_ndoc, 0);
    v_known := v_ndoc > 0;
    v_suggestions := '[]'::jsonb;
    if not v_known then
      v_query := plainto_tsquery('english', v_term) || plainto_tsquery('simple', v_term);
      if numnode(v_query) > 0 then
        -- Checked against passages this caller can read, like the keyword
        -- leg: a phrase here would otherwise say which words stand together
        -- in a passage the caller cannot open.
        v_known := exists (
          select 1
            from public.search_chunks c
            join public.entities e on e.id = c.entity_id
            left join public.entities a on a.id = c.anchor_id
           where c.space_id = p_space_id
             and c.tsv @@ v_query
             and e.space_id = p_space_id
             and internal.search_visible(e.id, e.space_id, e.kind, e.visibility, e.deleted_at)
             and internal.search_live(c.entity_id, c.kind)
             and (c.anchor_id is null
                  or (a.id is not null and a.space_id = p_space_id
                      and internal.search_visible(a.id, a.space_id, a.kind, a.visibility, a.deleted_at))));
      end if;
    end if;
    if not v_known and v_term ~ '^[[:alpha:]]{4,40}$' then
      select coalesce(jsonb_agg(jsonb_build_object('term', s.term, 'ndoc', s.ndoc, 'similarity', s.sim)
                                order by s.sim desc, s.ndoc desc, s.term), '[]'::jsonb)
        into v_suggestions
        from (
          select t.term, t.ndoc, round(extensions.similarity(t.term, v_term)::numeric, 3) as sim
            from public.search_terms t
           where t.space_id = p_space_id
             and t.term % v_term
             and extensions.similarity(t.term, v_term) >= 0.4
           order by extensions.similarity(t.term, v_term) desc, t.ndoc desc, t.term
           limit 3
        ) s;
    end if;
    v_out := v_out || jsonb_build_object(
      'term', v_term, 'ndoc', v_ndoc, 'known', v_known, 'suggestions', v_suggestions);
  end loop;
  return v_out;
end
$$;

comment on function public.search_vocab(uuid, text[]) is
  'Search v1: per query word, its document count in the Space, whether anything matches it, and near words for a word nothing matches. Members only.';

-- ---------------------------------------------------------------------------
-- 6. Vector leg
-- ---------------------------------------------------------------------------

-- The nearest passages to a query vector. Volatile only because it sets a
-- planner knob for its own transaction. Returns nothing when vectors are off,
-- when the model is not the active one, or when the vector has the wrong width.
create function public.search_nearest(
  p_space_id uuid,
  p_model_id integer,
  p_vector real[],
  p_filters jsonb,
  p_limit integer default 100
)
returns table (
  chunk_id bigint,
  entity_id uuid,
  ord smallint,
  distance real
)
language plpgsql
volatile
security definer
set search_path = public, internal, extensions, pg_temp
as $$
declare
  v_state jsonb;
  v_type text;
  v_dims integer;
  v_count integer;
  v_exact boolean;
  v_order text;
  f internal.search_filters;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 400);
begin
  perform internal.search_require_reader(p_space_id);

  begin
    select value::jsonb into v_state from internal.search_state where key = 'vectors';
  exception when others then
    v_state := null;
  end;
  if v_state is null or coalesce((v_state ->> 'available')::boolean, false) is not true then
    return;
  end if;
  v_type := v_state ->> 'type';
  v_dims := (v_state ->> 'dims')::integer;
  if v_type not in ('vector', 'halfvec') or v_dims is null
     or (v_state ->> 'modelId')::integer is distinct from p_model_id
     or coalesce(array_length(p_vector, 1), 0) <> v_dims then
    return;
  end if;
  f := internal.search_filters_of(p_filters);

  -- A small Space is scanned exactly: an approximate index filters after it
  -- ranks, so a Space that is a small share of the index would lose results.
  select count(*) into v_count
    from (select 1 from public.search_embeddings x
           where x.space_id = p_space_id and x.model_id = p_model_id
           limit 30001) bounded;
  v_exact := v_count <= 30000 or coalesce((v_state ->> 'index')::boolean, false) is not true;

  if v_exact then
    -- `+ 0` keeps the planner off the approximate index.
    v_order := format('(x.embedding::extensions.%I(%s) <=> $1::extensions.%I(%s)) + 0', v_type, v_dims, v_type, v_dims);
  else
    v_order := format('x.embedding::extensions.%I(%s) <=> $1::extensions.%I(%s)', v_type, v_dims, v_type, v_dims);
    perform set_config('hnsw.ef_search', '400', true);
    if coalesce((v_state ->> 'iterative')::boolean, false) then
      perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
    end if;
  end if;

  -- A stored vector that cannot be read (a wrong width, a value out of range)
  -- must cost this leg, not the search: the caller still has its keyword hits.
  begin
    return query execute format($q$
      select x.chunk_id, x.entity_id, c.ord, (%1$s)::real as distance
        from public.search_embeddings x
        join public.search_chunks c on c.chunk_id = x.chunk_id
        join public.entities e on e.id = x.entity_id
        left join public.entities a on a.id = x.anchor_id
       where x.model_id = %2$s
         and x.space_id = $2
         and e.space_id = $2
         and internal.search_visible(e.id, e.space_id, e.kind, e.visibility, e.deleted_at)
         and internal.search_live(x.entity_id, x.kind)
         and (x.anchor_id is null
              or (a.id is not null and a.space_id = $2
                  and internal.search_visible(a.id, a.space_id, a.kind, a.visibility, a.deleted_at)))
         and ($3::text[] is null or x.kind = any ($3))
         and ($4::text[] is null or e.status_category = any ($4))
         and ($5::uuid[] is null or e.labels @> $5)
         and ($6::uuid[] is null or x.entity_id = any ($6) or x.anchor_id = any ($6))
         and ($7::uuid is null or e.created_by = $7)
         and ($8::timestamptz is null or e.updated_at >= $8)
         and ($9::timestamptz is null or e.updated_at < $9)
       order by %1$s
       limit %3$s
    $q$, v_order, p_model_id, v_limit)
    using p_vector, p_space_id, f.kinds, f.statuses, f.labels, f.scope, f.author, f.updated_after, f.updated_before;
  exception when others then
    raise warning 'search_nearest answered nothing: %', sqlerrm;
    return;
  end;
end
$$;

comment on function public.search_nearest(uuid, integer, real[], jsonb, integer) is
  'Search v1 vector leg: the passages of one Space nearest a query vector, by cosine distance. Members only; no rows when vectors are off.';

-- Recorded by the server's capability step once it has looked for pgvector:
-- {"available":true,"type":"halfvec","dims":384,"modelId":1,"index":true,
--  "iterative":true,"version":"0.8.0"} or {"available":false,"reason":"…"}.
create function public.search_set_vector_state(p_state jsonb)
returns void
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
begin
  perform internal.search_require_worker();
  if p_state is null or jsonb_typeof(p_state) <> 'object' then
    raise exception 'vector state must be an object' using errcode = '22023';
  end if;
  insert into internal.search_state (key, value, updated_at)
  values ('vectors', p_state::text, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end
$$;

-- Turn vectors on for one embedding model, or record why they stay off.
-- The server calls this at boot once its model host has said which model it
-- runs. It runs as the schema owner because two steps need that: enabling
-- pgvector where the database server has it but this database does not, and
-- building the approximate index. Both do nothing on every later call.
create function public.search_vectors_setup(p_name text, p_revision text, p_dims integer)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  v_version text;
  v_schema text;
  v_major integer := 0;
  v_minor integer := 0;
  v_type text;
  v_model_id integer;
  v_index boolean := false;
  v_index_name text;
  v_max_indexed integer;
  v_reason text;
  v_state jsonb;
  v_activated jsonb;
  r record;
begin
  perform internal.search_require_worker();
  if p_dims is null or p_dims < 8 or p_dims > 4000 then
    raise exception 'an embedding has between 8 and 4000 dimensions' using errcode = '22023';
  end if;

  select e.extversion, n.nspname into v_version, v_schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'vector';
  if v_version is null then
    if not exists (select 1 from pg_available_extensions where name = 'vector') then
      v_reason := 'pgvector is not installed on this database server';
    else
      begin
        execute 'create extension if not exists vector with schema extensions';
        select e.extversion, n.nspname into v_version, v_schema
          from pg_extension e join pg_namespace n on n.oid = e.extnamespace
         where e.extname = 'vector';
      exception when others then
        v_reason := 'pgvector is installed on the database server but not enabled in this database; '
          || 'as a database superuser run: create extension vector with schema extensions';
      end;
    end if;
  end if;
  if v_version is not null and v_schema <> 'extensions' then
    v_reason := format('pgvector is enabled in schema %s; search expects it in schema extensions', v_schema);
  end if;
  if v_reason is not null or v_version is null then
    v_state := jsonb_build_object('available', false, 'reason', coalesce(v_reason, 'pgvector is not available'));
    perform public.search_set_vector_state(v_state);
    return v_state;
  end if;

  begin
    v_major := split_part(v_version, '.', 1)::integer;
    v_minor := (regexp_match(split_part(v_version, '.', 2), '^[0-9]+'))[1]::integer;
  exception when others then
    v_major := 0;
    v_minor := 0;
  end;
  -- halfvec (0.7.0) halves the index for no measurable loss at these widths.
  v_type := case when (v_major, v_minor) >= (0, 7) then 'halfvec' else 'vector' end;

  v_activated := public.search_model_activate(p_name, p_revision, p_dims);
  v_model_id := (v_activated ->> 'modelId')::integer;

  -- One partial index per model: a model switch starts a new, empty one.
  v_index_name := format('search_embeddings_hnsw_m%s_idx', v_model_id);
  for r in
    select indexname from pg_indexes
     where schemaname = 'public' and tablename = 'search_embeddings'
       and indexname like 'search\_embeddings\_hnsw\_m%\_idx' and indexname <> v_index_name
  loop
    execute format('drop index if exists public.%I', r.indexname);
  end loop;
  -- A model that came back at another width needs its index built again.
  if coalesce((v_activated ->> 'resized')::boolean, false) then
    execute format('drop index if exists public.%I', v_index_name);
  end if;
  -- pgvector indexes up to 2,000 dimensions as vector, 4,000 as halfvec.
  v_max_indexed := (case when v_type = 'halfvec' then 4000 else 2000 end);
  if p_dims <= v_max_indexed then
    begin
      execute format(
        'create index if not exists %I on public.search_embeddings using hnsw ((embedding::extensions.%I(%s)) extensions.%I) where model_id = %s',
        v_index_name, v_type, p_dims, v_type || '_cosine_ops', v_model_id);
      v_index := true;
    exception when others then
      -- Without the index every vector search is an exact scan: slower on a
      -- very large Space, never wrong.
      v_index := false;
    end;
  end if;

  v_state := jsonb_build_object(
    'available', true, 'type', v_type, 'dims', p_dims, 'modelId', v_model_id,
    'index', v_index, 'iterative', (v_major, v_minor) >= (0, 8), 'version', v_version,
    'model', jsonb_build_object('name', btrim(p_name), 'revision', btrim(p_revision)));
  perform public.search_set_vector_state(v_state);
  return v_state;
end
$$;

comment on function public.search_vectors_setup(text, text, integer) is
  'Search v1: enable pgvector if the database server has it, make (name, revision) the active embedding model, build its approximate index, and record the result. Node only.';

-- The active model, for the query path: which model to embed the query with.
create function public.search_active_model()
returns jsonb
language sql
stable
security definer
set search_path = public, internal, pg_temp
as $$
  select case when internal.identity_id() is null then null else (
    select jsonb_build_object('id', m.model_id, 'name', m.name, 'revision', m.revision, 'dims', m.dims)
      from internal.search_models m where m.active)
  end
$$;

-- ---------------------------------------------------------------------------
-- 7. Hydrate: the rows a response is cut from
-- ---------------------------------------------------------------------------

-- Titles, status and timestamps of the candidate entities, and the passages
-- that matched. An entity named only by id (a title hit, a direct id) brings
-- its first passage for the snippet. The policy is applied again here: this is
-- the door text leaves through.
create function public.search_hydrate(
  p_space_id uuid,
  p_chunk_ids bigint[],
  p_entity_ids uuid[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
declare
  v_entities jsonb;
  v_chunks jsonb;
begin
  perform internal.search_require_reader(p_space_id);

  with wanted as (
    select c.entity_id from public.search_chunks c
     where c.chunk_id = any (coalesce(p_chunk_ids, '{}'::bigint[])) and c.space_id = p_space_id
    union
    select unnest(coalesce(p_entity_ids, '{}'::uuid[]))
  ),
  visible as (
    select d.entity_id, d.kind, d.title, d.header, d.anchor_id, d.chunk_count,
           e.status_category, e.updated_at, e.created_at,
           ad.title as anchor_title
      from wanted w
      join public.search_docs d on d.entity_id = w.entity_id and d.space_id = p_space_id
      join public.entities e on e.id = d.entity_id
      left join public.entities a on a.id = d.anchor_id
      left join public.search_docs ad on ad.entity_id = d.anchor_id
     where e.space_id = p_space_id
       and internal.search_visible(e.id, e.space_id, e.kind, e.visibility, e.deleted_at)
       and internal.search_live(d.entity_id, d.kind)
       and (d.anchor_id is null
            or (a.id is not null and a.space_id = p_space_id
                and internal.search_visible(a.id, a.space_id, a.kind, a.visibility, a.deleted_at)))
  ),
  picked as (
    select c.chunk_id, c.entity_id, c.ord, c.heading, c.body
      from public.search_chunks c
      join visible v on v.entity_id = c.entity_id
     where c.chunk_id = any (coalesce(p_chunk_ids, '{}'::bigint[]))
        or (c.ord = 0 and c.entity_id = any (coalesce(p_entity_ids, '{}'::uuid[])))
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.entity_id, 'kind', v.kind, 'title', v.title, 'header', v.header,
        'anchorId', v.anchor_id, 'anchorTitle', v.anchor_title,
        'status', v.status_category,
        'updatedAt', to_char(v.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'createdAt', to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'chunkCount', v.chunk_count,
        'superseded', v.kind = 'memory' and exists (
            select 1 from public.edges s
              join public.entities se on se.id = s.src_id and se.deleted_at is null
             where s.type = 'supersedes' and s.dst_id = v.entity_id)))
      from visible v), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object(
        'chunkId', p.chunk_id, 'entityId', p.entity_id, 'ord', p.ord,
        'heading', p.heading, 'body', p.body))
      from picked p), '[]'::jsonb)
    into v_entities, v_chunks;

  return jsonb_build_object('entities', v_entities, 'chunks', v_chunks);
end
$$;

comment on function public.search_hydrate(uuid, bigint[], uuid[]) is
  'Search v1: titles, status and matched passages for candidate hits, with the entity policy applied to each. Members only.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all on function internal.search_require_reader(uuid) from public;
revoke all on function internal.search_visible(uuid, uuid, text, text, timestamptz) from public;
revoke all on function internal.search_live(uuid, text) from public;
revoke all on function internal.search_scope(uuid) from public;
revoke all on function internal.search_filters_of(jsonb) from public;
revoke all on function internal.search_lexeme_query(text, boolean) from public;
revoke all on function internal.search_tsquery(text, text[], text[], boolean, text[]) from public;
revoke all on function public.search_keyword(uuid, text, text[], text[], boolean, jsonb, integer, text[]) from public;
revoke all on function public.search_titles(uuid, text, jsonb, integer) from public;
revoke all on function public.search_vocab(uuid, text[]) from public;
revoke all on function public.search_nearest(uuid, integer, real[], jsonb, integer) from public;
revoke all on function public.search_set_vector_state(jsonb) from public;
revoke all on function public.search_vectors_setup(text, text, integer) from public;
revoke all on function public.search_active_model() from public;
revoke all on function public.search_hydrate(uuid, bigint[], uuid[]) from public;

grant execute on function public.search_keyword(uuid, text, text[], text[], boolean, jsonb, integer, text[]) to tm8_app;
grant execute on function public.search_titles(uuid, text, jsonb, integer) to tm8_app;
grant execute on function public.search_vocab(uuid, text[]) to tm8_app;
grant execute on function public.search_nearest(uuid, integer, real[], jsonb, integer) to tm8_app;
grant execute on function public.search_set_vector_state(jsonb) to tm8_app;
grant execute on function public.search_vectors_setup(text, text, integer) to tm8_app;
grant execute on function public.search_active_model() to tm8_app;
grant execute on function public.search_hydrate(uuid, bigint[], uuid[]) to tm8_app;

reset role;
