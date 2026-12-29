-- =============================================================================
-- 510_search_index.sql
--
-- Search v1 (docs/features/search/DESIGN.md): the index tables, the row-level
-- security that makes a search row visible exactly when its entity is, the
-- function that assembles an entity's searchable text, the triggers that queue
-- an entity for (re)indexing in the writing transaction, and the node-admin
-- doors the indexer job works through.
--
-- WHAT LIVES WHERE
--   public.search_docs        one row per indexed entity
--   public.search_chunks      one row per passage, with its tsvector
--   public.search_embeddings  one vector per chunk and model, as plain real[]
--   public.search_terms       a Space's vocabulary, for typo correction
--   internal.search_queue     the work queue (one row per entity)
--   internal.search_models    embedding models this node has used
--   internal.search_state     the backfill watermark and capability notes
--
-- NO MODEL RUNS HERE. Text is assembled in SQL (internal.search_source), cut
-- into passages by the server (packages/server/src/search/chunk.ts) and written
-- back through public.search_apply, which builds the tsvector. Vectors are
-- produced by a local model in a child process and stored as real[] so this
-- migration names no extension type: a node without pgvector still migrates and
-- still has keyword search. The approximate index over the vectors is created
-- at server boot, outside migrations, only when pgvector is installed.
--
-- TWO CONTRIB MODULES, both shipped with Postgres and both trusted: pg_trgm
-- (typo tolerance) and unaccent. They are created before the role switch, in
-- the `extensions` schema.
--
-- THE DOORS ARE NODE-ADMIN ONLY. The indexer is a scheduler job running under
-- the node owner's claims, the same posture as public.backfill_event_subject_ids
-- (205). tm8_app can SELECT the index through RLS and can do nothing else to it.
--
-- Rollback: db/rollback/510_search_index.down.sql
-- =============================================================================

-- They live in their own schema, not in public: every function in public must
-- be revoked from PUBLIC and granted to tm8_app by name (364), and an
-- extension's functions are not ours to re-grant one by one.
create schema if not exists extensions;
grant usage on schema extensions to tm8_graph_owner, tm8_app;
do $ext$
declare
  v_name text;
  v_schema text;
begin
  foreach v_name in array array['pg_trgm', 'unaccent'] loop
    select n.nspname into v_schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
     where e.extname = v_name;
    if v_schema is null then
      if not exists (select 1 from pg_available_extensions a where a.name = v_name) then
        raise exception 'search needs the Postgres module %, and this database server does not have it', v_name
          using hint = 'Install the contrib package of this Postgres version (Debian and Ubuntu ship it with the server; on RHEL-family systems it is postgresql<version>-contrib), then run the migrations again.';
      end if;
      execute format('create extension %I with schema extensions', v_name);
    elsif v_schema <> 'extensions' then
      -- Enabled earlier by hand, in another schema. Both modules can be moved,
      -- and nothing in tm8 named them before this migration.
      execute format('alter extension %I set schema extensions', v_name);
    end if;
  end loop;
end
$ext$;

set local lock_timeout = '5s';
set role tm8_graph_owner;

-- ---------------------------------------------------------------------------
-- 1. Text helpers
-- ---------------------------------------------------------------------------

-- lower(unaccent(x)), immutable so it can sit in an index expression and in the
-- tsvector build. unaccent() itself is only STABLE because its dictionary is
-- looked up by name; naming the dictionary explicitly is the standard wrapper.
create function public.search_fold(p_text text)
returns text
language sql
immutable
parallel safe
as $$
  -- A hyphen before a digit becomes a space: the text parser reads the "-2291"
  -- of "SUP-2291" as a negative number, which the word "2291" never matches.
  select regexp_replace(
    lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p_text, ''))),
    '([[:alnum:]])-([0-9])', '\1 \2', 'g')
$$;

comment on function public.search_fold(text) is
  'Search v1: lower(unaccent(text)), with a hyphen before a digit read as a space. The one normalisation the index and the query share.';

-- The tsvector of one passage. Weights: A title and title identifiers, B header
-- text and identifiers found in the passage, C passage (stemmed), D passage
-- (exact words). The title and header sit in every passage of an entity so a
-- query whose words are split between the title and one passage still matches
-- that passage under AND.
create function internal.search_tsv(
  p_title text,
  p_header text,
  p_heading text,
  p_body text,
  p_title_ids text[],
  p_body_ids text[]
)
returns tsvector
language sql
immutable
parallel safe
as $$
  select setweight(to_tsvector('english', public.search_fold(p_title)), 'A')
      || setweight(to_tsvector('simple',  public.search_fold(p_title)), 'A')
      || setweight(to_tsvector('english', public.search_fold(p_header)), 'B')
      || setweight(to_tsvector('simple',  public.search_fold(p_header)), 'B')
      || setweight(to_tsvector('english', public.search_fold(coalesce(p_heading, '') || ' ' || coalesce(p_body, ''))), 'C')
      || setweight(to_tsvector('simple',  public.search_fold(p_body)), 'D')
      || setweight(array_to_tsvector(coalesce(
           (select array_agg(distinct lower(i)) from unnest(p_title_ids) i where i is not null and i <> ''),
           '{}'::text[])), 'A')
      || setweight(array_to_tsvector(coalesce(
           (select array_agg(distinct lower(i)) from unnest(p_body_ids) i where i is not null and i <> ''),
           '{}'::text[])), 'B')
$$;

-- The plain words of a text, for the typo-correction vocabulary: exact (not
-- stemmed) words of 3 to 40 letters. Numbers and identifiers are left out, a
-- typo in those is not something a dictionary can fix.
create function internal.search_words(p_text text)
returns text[]
language sql
immutable
parallel safe
as $$
  select coalesce(array_agg(w order by w), '{}'::text[])
    from unnest(tsvector_to_array(to_tsvector('simple', public.search_fold(p_text)))) w
   where w ~ '^[[:alpha:]]{3,40}$'
$$;

-- Text elements of an Excalidraw scene: the only searchable part of a drawing.
create function internal.search_scene_text(p_elements jsonb)
returns text
language sql
immutable
parallel safe
as $$
  select string_agg(el ->> 'text', E'\n')
    from jsonb_array_elements(case when jsonb_typeof(p_elements) = 'array' then p_elements else '[]'::jsonb end) el
   where el ->> 'type' = 'text'
     -- Compared as text: nothing checks what a drawing holds, and a cast fails.
     and coalesce(el ->> 'isDeleted', 'false') <> 'true'
     and nullif(btrim(el ->> 'text'), '') is not null
$$;

-- A document stored in the excalidraw format keeps the scene as JSON text.
-- A body that is not JSON contributes nothing rather than failing the indexer.
create function internal.search_scene_text_of_body(p_body text)
returns text
language plpgsql
immutable
parallel safe
as $$
declare
  scene jsonb;
begin
  begin
    scene := p_body::jsonb;
  exception when others then
    return null;
  end;
  if jsonb_typeof(scene) = 'array' then
    return internal.search_scene_text(scene);
  end if;
  if jsonb_typeof(scene) = 'object' then
    return internal.search_scene_text(scene -> 'elements');
  end if;
  return null;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table public.search_docs (
  entity_id       uuid primary key references public.entities(id) on delete cascade,
  space_id        uuid not null,
  kind            text not null,
  title           text not null default '',
  title_norm      text not null default '',
  -- The entity header and other author-written description text (weight B).
  -- Kept so the embedding stage and snippets can use it.
  header          text not null default '',
  -- messages: the entity the message hangs on. A message is readable only when
  -- its anchor is, so the policy below checks both.
  anchor_id       uuid,
  content_hash    bytea not null,
  indexed_version integer not null,
  chunk_count     integer not null default 0,
  indexed_at      timestamptz not null default now()
);
create index search_docs_space_kind_idx on public.search_docs (space_id, kind);
create index search_docs_title_trgm_idx on public.search_docs using gin (title_norm extensions.gin_trgm_ops);

create table public.search_chunks (
  chunk_id       bigint generated always as identity primary key,
  entity_id      uuid not null references public.search_docs(entity_id) on delete cascade,
  space_id       uuid not null,
  kind           text not null,
  anchor_id      uuid,
  ord            smallint not null,
  -- sha256 over everything the tsvector and the vector are built from (title,
  -- header, heading, passage, chunker version). An unchanged hash keeps its row
  -- and its vector.
  chunk_hash     bytea not null,
  heading        text not null default '',
  body           text not null,
  tsv            tsvector not null,
  embed          boolean not null default true,
  -- The model whose vector this chunk currently has; null = not embedded yet.
  embedded_model smallint,
  unique (entity_id, chunk_hash)
);
create index search_chunks_tsv_idx on public.search_chunks using gin (tsv);
create index search_chunks_space_kind_idx on public.search_chunks (space_id, kind);
create index search_chunks_entity_ord_idx on public.search_chunks (entity_id, ord);
create index search_chunks_unembedded_idx on public.search_chunks (chunk_id) where embed and embedded_model is null;

create table public.search_terms (
  space_id uuid not null,
  term     text not null,
  ndoc     integer not null default 1,
  primary key (space_id, term)
);
create index search_terms_trgm_idx on public.search_terms using gin (term extensions.gin_trgm_ops);

create sequence internal.search_queue_seq;

create table internal.search_queue (
  entity_id   uuid primary key,
  space_id    uuid not null,
  -- Bumped on every (re)enqueue. The apply door deletes the row only when the
  -- seq it was handed is still the row's seq, so a write that lands while the
  -- indexer is working keeps its place in the queue.
  seq         bigint not null default nextval('internal.search_queue_seq'),
  -- 0 = a live write, 1 = backfill and repair. Live writes go first.
  priority    smallint not null default 0,
  enqueued_at timestamptz not null default now(),
  claimed_at  timestamptz,
  attempts    integer not null default 0,
  last_error  text
);
create index search_queue_order_idx on internal.search_queue (priority, seq);

create table internal.search_models (
  model_id   smallint generated by default as identity primary key,
  name       text not null,
  revision   text not null,
  dims       smallint not null check (dims between 8 and 4000),
  active     boolean not null default false,
  created_at timestamptz not null default now(),
  unique (name, revision)
);
create unique index search_models_one_active_idx on internal.search_models (active) where active;

create table public.search_embeddings (
  chunk_id  bigint not null references public.search_chunks(chunk_id) on delete cascade,
  model_id  smallint not null references internal.search_models(model_id),
  -- Denormalised so the vector scan can filter and the policy can check
  -- readability without a hop through search_chunks.
  space_id  uuid not null,
  kind      text not null,
  entity_id uuid not null,
  anchor_id uuid,
  embedding real[] not null,
  primary key (chunk_id, model_id)
);
create index search_embeddings_space_idx on public.search_embeddings (space_id, model_id);

create table internal.search_state (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

-- Spaces where something was deleted or redacted: their vocabulary is
-- recounted on the indexer's next quiet tick so the words leave it. One plain
-- row per event and no unique key, so that two writers in one Space never wait
-- on each other here.
create table internal.search_recount_flags (
  flag_id    bigint generated always as identity primary key,
  space_id   uuid not null,
  flagged_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Row-level security: a search row is visible exactly when its entity is
--    (the 218 detail-table shape), and a message row only when its anchor is
--    too (the messages_select shape).
-- ---------------------------------------------------------------------------

alter table public.search_docs       enable row level security;
alter table public.search_chunks     enable row level security;
alter table public.search_embeddings enable row level security;
alter table public.search_terms      enable row level security;
alter table internal.search_queue    enable row level security;
alter table internal.search_models   enable row level security;
alter table internal.search_state    enable row level security;
alter table internal.search_recount_flags enable row level security;

create policy search_docs_select on public.search_docs for select to tm8_app
  using (
    exists (select 1 from public.entities readable_entity
             where readable_entity.id = search_docs.entity_id
               and readable_entity.deleted_at is null offset 0)
    and (search_docs.anchor_id is null or exists (
          select 1 from public.entities readable_entity
           where readable_entity.id = search_docs.anchor_id
             and readable_entity.deleted_at is null offset 0))
  );

create policy search_chunks_select on public.search_chunks for select to tm8_app
  using (
    exists (select 1 from public.entities readable_entity
             where readable_entity.id = search_chunks.entity_id
               and readable_entity.deleted_at is null offset 0)
    and (search_chunks.anchor_id is null or exists (
          select 1 from public.entities readable_entity
           where readable_entity.id = search_chunks.anchor_id
             and readable_entity.deleted_at is null offset 0))
  );

create policy search_embeddings_select on public.search_embeddings for select to tm8_app
  using (
    exists (select 1 from public.entities readable_entity
             where readable_entity.id = search_embeddings.entity_id
               and readable_entity.deleted_at is null offset 0)
    and (search_embeddings.anchor_id is null or exists (
          select 1 from public.entities readable_entity
           where readable_entity.id = search_embeddings.anchor_id
             and readable_entity.deleted_at is null offset 0))
  );

-- The vocabulary of a Space is visible to its members. A member can therefore
-- learn that a word occurs somewhere in the Space, including inside a
-- restricted project; nothing else about where (DESIGN.md §6.3, §19).
create policy search_terms_select on public.search_terms for select to tm8_app
  using (space_id = any ((select internal.member_space_ids())::uuid[]));

grant select on public.search_docs, public.search_chunks, public.search_embeddings, public.search_terms to tm8_app;

-- ---------------------------------------------------------------------------
-- 4. What an entity says: internal.search_source
--
-- One SQL statement, so every column it names is checked when the migration
-- runs. Each kind with searchable text beyond a title has its own arm; every
-- other kind falls through to its display title (and description or topic
-- where it has one), so a new kind is findable by title with no change here.
--
-- Returns null when there is nothing to index: no such entity, a tombstone, a
-- redacted message, a credential, or an entity with no text at all.
-- ---------------------------------------------------------------------------

-- An entity's title, read without the entity. internal.entity_content returns
-- the whole row, and for a drawing that is every picture in it: a drawing of 7 MB
-- with 50 comments was read 50 times for its name. The kinds that can be large
-- or that people write under have an arm of their own.
create function internal.search_title(p_entity uuid)
returns text
language sql
stable
security definer
set search_path = public, internal, pg_temp
as $$
  select nullif(btrim(case
      when e.kind = 'task' then (select t.title from public.tasks t where t.entity_id = e.id)
      when e.kind = 'work_session' then (select ws.title from public.work_sessions ws where ws.entity_id = e.id)
      when e.kind = 'chat' then (select ch.title from public.chats ch where ch.entity_id = e.id)
      when e.kind = 'channel' then (select cn.name from public.channels cn where cn.entity_id = e.id)
      when e.kind = 'doc' then (select d.title from public.documents d where d.entity_id = e.id)
      when e.kind = 'drawing' then (select dr.title from public.drawings dr where dr.entity_id = e.id)
      when e.kind = 'graph' then (select gr.title from public.graphs gr where gr.entity_id = e.id)
      when e.kind = 'form' then (select fm.title from public.forms fm where fm.entity_id = e.id)
      when e.kind = 'artifact' then (select ar.name from public.artifacts ar where ar.entity_id = e.id)
      when e.kind = 'skill' then (select sk.name from public.skills sk where sk.entity_id = e.id)
      when e.kind = 'team_member' then (select tm.name from public.team_members tm where tm.entity_id = e.id)
      when e.kind = 'story' then (select st.title from public.stories st where st.entity_id = e.id)
      when e.kind = 'craft' then (select cr.title from public.crafts cr where cr.entity_id = e.id)
      when e.kind = 'loop' then (select lp.title from public.loops lp where lp.entity_id = e.id)
      when e.kind = 'pull_request' then (select pr.title from public.pull_requests pr where pr.entity_id = e.id)
      when e.kind = 'memory' then (select m.statement from public.memories m where m.entity_id = e.id)
      when e.kind like 'c:%' then (select ce.title from public.custom_entities ce where ce.entity_id = e.id)
      else nullif(internal.entity_display_title(internal.entity_content(e.id)), 'Untitled')
    end), '')
    from public.entities e
   where e.id = p_entity
$$;

create function internal.search_source(p_entity uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, internal, pg_temp
as $$
  select case
    when nullif(btrim(coalesce(s.title, '')), '') is null
     and nullif(btrim(coalesce(s.header, '')), '') is null
     and nullif(btrim(coalesce(s.body, '')), '') is null
     and h.entity_id is null
    then null
    else jsonb_build_object(
      'kind', e.kind,
      'spaceId', e.space_id,
      'version', e.version,
      'title', btrim(coalesce(s.title, '')),
      'header', concat_ws(E'\n',
                  nullif(btrim(coalesce(s.header, '')), ''),
                  nullif(btrim(coalesce(h.when_to_use, '')), ''),
                  nullif(btrim(coalesce(h.summary, '')), ''),
                  nullif(array_to_string(h.keywords, ', '), '')),
      'body', coalesce(s.body, ''),
      'format', s.format,
      'anchorId', s.anchor_id,
      'anchorTitle', internal.search_title(s.anchor_id))
    end
    from public.entities e
    left join public.entity_headers h on h.entity_id = e.id
    cross join lateral (
      -- task
      select t.title,
             (select string_agg(a.value #>> '{}', ' ')
                from jsonb_each(case when jsonb_typeof(t.axes) = 'object' then t.axes else '{}'::jsonb end) a
               where jsonb_typeof(a.value) in ('string', 'number')) as header,
             concat_ws(E'\n\n', nullif(t.description, ''),
               (select string_agg('- ' || (c.value ->> 'text'), E'\n')
                  from jsonb_array_elements(case when jsonb_typeof(t.acceptance_criteria) = 'array'
                                                 then t.acceptance_criteria else '[]'::jsonb end) c
                 where nullif(btrim(c.value ->> 'text'), '') is not null)) as body,
             'markdown'::text as format,
             null::uuid as anchor_id
        from public.tasks t
       where e.kind = 'task' and t.entity_id = e.id
      union all
      -- doc
      select d.title, null,
             case d.format
               when 'excalidraw' then internal.search_scene_text_of_body(d.body)
               else d.body
             end,
             case d.format when 'markdown' then 'markdown' else 'text' end,
             null::uuid
        from public.documents d
       where e.kind = 'doc' and d.entity_id = e.id
      union all
      -- memory
      select m.statement, m.subject_scope,
             concat_ws(E'\n\n', m.mechanism, m.does_not_establish),
             'text', null::uuid
        from public.memories m
       where e.kind = 'memory' and m.entity_id = e.id
      union all
      -- message (a redacted message has no source)
      select ''::text, null, msg.body, 'markdown', msg.anchor_id
        from public.messages msg
       where e.kind = 'message' and msg.entity_id = e.id and msg.redacted_at is null
      union all
      -- chat: the title and the newest context summary tm8 already wrote
      select ch.title, null,
             (select cp.summary_text from public.chat_context_checkpoints cp
               where cp.chat_id = ch.entity_id
               order by cp.created_at desc, cp.checkpoint_id desc limit 1),
             'text', null::uuid
        from public.chats ch
       where e.kind = 'chat' and ch.entity_id = e.id
      union all
      -- skill (filesystem skills store '' as content)
      select sk.name, sk.description, nullif(sk.content, ''), 'markdown', null::uuid
        from public.skills sk
       where e.kind = 'skill' and sk.entity_id = e.id
      union all
      -- story, craft
      select st.title, null, st.description, 'markdown', null::uuid
        from public.stories st
       where e.kind = 'story' and st.entity_id = e.id
      union all
      select cr.title, null, cr.description, 'markdown', null::uuid
        from public.crafts cr
       where e.kind = 'craft' and cr.entity_id = e.id
      union all
      -- loop
      select lp.title, null, lp.prompt, 'markdown', null::uuid
        from public.loops lp
       where e.kind = 'loop' and lp.entity_id = e.id
      union all
      -- commit: first line + sha as the title, the rest of the message as body
      select concat_ws(' ', nullif(split_part(cm.message, E'\n', 1), ''), cm.sha),
             concat_ws(' ', cm.repo, cm.author),
             nullif(btrim(substr(cm.message, length(split_part(cm.message, E'\n', 1)) + 1)), ''),
             'text', null::uuid
        from public.commits cm
       where e.kind = 'commit' and cm.entity_id = e.id
      union all
      -- pull request
      select pr.title, concat_ws(' ', pr.repo, '#' || pr.number::text), null, 'text', null::uuid
        from public.pull_requests pr
       where e.kind = 'pull_request' and pr.entity_id = e.id
      union all
      -- form: sections and questions are the body
      select fm.title, fm.description,
             concat_ws(E'\n',
               (select string_agg(concat_ws(': ', fs.title, nullif(fs.help, '')), E'\n' order by fs.position)
                  from public.form_sections fs where fs.form_id = fm.entity_id),
               (select string_agg(concat_ws(': ', fq.title, nullif(fq.help, '')), E'\n' order by fq.position)
                  from public.form_questions fq where fq.form_id = fm.entity_id)),
             'text', null::uuid
        from public.forms fm
       where e.kind = 'form' and fm.entity_id = e.id
      union all
      -- graph
      select gr.title, null, gr.source, 'text', null::uuid
        from public.graphs gr
       where e.kind = 'graph' and gr.entity_id = e.id
      union all
      -- drawing
      select dr.title, null, internal.search_scene_text(dr.elements), 'text', null::uuid
        from public.drawings dr
       where e.kind = 'drawing' and dr.entity_id = e.id
      union all
      -- custom entity: its title and the string values of its fields
      select ce.title, null,
             (select string_agg(f.key || ': ' || (f.value #>> '{}'), E'\n')
                from jsonb_each(case when jsonb_typeof(ce.fields) = 'object' then ce.fields else '{}'::jsonb end) f
               where jsonb_typeof(f.value) in ('string', 'number')
                 and nullif(btrim(f.value #>> '{}'), '') is not null),
             'text', null::uuid
        from public.custom_entities ce
       where e.kind like 'c:%' and ce.entity_id = e.id
      union all
      -- AI teammate: name and role. The identity prompt is NOT indexed, it is
      -- up to 200,000 characters and would match everything.
      select tm.name, tm.role, null, 'text', null::uuid
        from public.team_members tm
       where e.kind = 'team_member' and tm.entity_id = e.id
      union all
      -- work session. A credential login terminal is not work (082) and is
      -- hidden from every list, so it is not searchable either.
      select ws.title, null, ws.error, 'text', null::uuid
        from public.work_sessions ws
       where e.kind = 'work_session' and ws.entity_id = e.id and ws.session_kind <> 'credential'
      union all
      -- member
      select mem.display_name, null, null, 'text', null::uuid
        from public.members mem
       where e.kind = 'member' and mem.entity_id = e.id
      union all
      -- every other kind: display title, plus a description or topic if any
      select nullif(internal.entity_display_title(c.content), 'Untitled'),
             concat_ws(E'\n', nullif(c.content ->> 'description', ''), nullif(c.content ->> 'topic', '')),
             null, 'text', null::uuid
        from (select internal.entity_content(e.id) as content) c
       where e.kind not in ('task', 'doc', 'memory', 'message', 'chat', 'skill', 'story', 'craft', 'loop',
                            'commit', 'pull_request', 'form', 'graph', 'drawing', 'team_member',
                            'work_session', 'member', 'credential')
         and e.kind not like 'c:%'
    ) s
   where e.id = p_entity
     and e.deleted_at is null
     and e.kind <> 'credential'
$$;

comment on function internal.search_source(uuid) is
  'Search v1: the searchable text of one entity as {kind, spaceId, version, title, header, body, format, anchorId, anchorTitle}, or null when there is nothing to index.';

-- ---------------------------------------------------------------------------
-- 5. Enqueue: one small upsert in the writing transaction, no text processing
-- ---------------------------------------------------------------------------

create function internal.search_enqueue(p_entity uuid, p_space uuid, p_priority smallint default 0)
returns void
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
begin
  if p_entity is null or p_space is null then
    return;
  end if;
  insert into internal.search_queue as q (entity_id, space_id, priority)
  values (p_entity, p_space, p_priority)
  on conflict (entity_id) do update
     set seq = nextval('internal.search_queue_seq'),
         priority = least(q.priority, excluded.priority),
         enqueued_at = now(),
         claimed_at = null,
         attempts = 0,
         last_error = null;
end
$$;

-- Note that a Space lost content. Never raises: it runs inside ordinary writes.
create function internal.search_flag_recount(p_space uuid)
returns void
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
begin
  if p_space is null then
    return;
  end if;
  insert into internal.search_recount_flags (space_id) values (p_space);
end
$$;

-- entities: a new entity, a new version, a tombstone or a restore.
create function internal.search_entities_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
begin
  if new.deleted_at is not null then
    -- Out of the index in the deleting transaction. Queries also check the live
    -- row, so this is tidiness, not the permission boundary. The queue row
    -- goes first, then the index row: the order search_apply takes them in.
    delete from internal.search_queue where entity_id = new.id;
    delete from public.search_docs where entity_id = new.id;
    perform internal.search_flag_recount(new.space_id);
    return null;
  end if;
  perform internal.search_enqueue(new.id, new.space_id);
  return null;
end
$$;

create trigger entities_search_enqueue_insert
  after insert on public.entities
  for each row execute function internal.search_entities_enqueue();

create trigger entities_search_enqueue_update
  after update of version, deleted_at on public.entities
  for each row
  when (old.version is distinct from new.version or old.deleted_at is distinct from new.deleted_at)
  execute function internal.search_entities_enqueue();

-- Detail tables whose text changes without a new entity version. TG_ARGV[0]
-- names the column that holds the entity to re-index.
create function internal.search_detail_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  changed jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  target uuid := (changed ->> tg_argv[0])::uuid;
  target_space uuid;
  doc_space uuid;
begin
  if target is null then
    return null;
  end if;
  select e.space_id into target_space
    from public.entities e
   where e.id = target and e.deleted_at is null;
  if target_space is not null then
    perform internal.search_enqueue(target, target_space);
  end if;
  -- A redaction leaves the index in the redacting transaction. After the queue
  -- row, the order search_apply takes them in.
  if tg_table_name = 'messages' and tg_op = 'UPDATE' and (changed ->> 'redacted_at') is not null then
    delete from public.search_docs d where d.entity_id = target returning d.space_id into doc_space;
    perform internal.search_flag_recount(coalesce(target_space, doc_space));
  end if;
  return null;
end
$$;

create trigger messages_search_enqueue
  after update of body, redacted_at on public.messages
  for each row
  when (old.body is distinct from new.body or old.redacted_at is distinct from new.redacted_at)
  execute function internal.search_detail_enqueue('entity_id');

create trigger entity_headers_search_enqueue
  after insert or update or delete on public.entity_headers
  for each row execute function internal.search_detail_enqueue('entity_id');

create trigger chats_search_enqueue
  after update of title on public.chats
  for each row
  when (old.title is distinct from new.title)
  execute function internal.search_detail_enqueue('entity_id');

create trigger chat_context_checkpoints_search_enqueue
  after insert on public.chat_context_checkpoints
  for each row execute function internal.search_detail_enqueue('chat_id');

create trigger form_sections_search_enqueue
  after insert or update or delete on public.form_sections
  for each row execute function internal.search_detail_enqueue('form_id');

create trigger form_questions_search_enqueue
  after insert or update or delete on public.form_questions
  for each row execute function internal.search_detail_enqueue('form_id');

create trigger work_sessions_search_enqueue
  after update of title, error on public.work_sessions
  for each row
  when (old.title is distinct from new.title or old.error is distinct from new.error)
  execute function internal.search_detail_enqueue('entity_id');

create trigger artifacts_search_enqueue
  after update of name, description on public.artifacts
  for each row
  when (old.name is distinct from new.name or old.description is distinct from new.description)
  execute function internal.search_detail_enqueue('entity_id');

create trigger members_search_enqueue
  after update of display_name on public.members
  for each row
  when (old.display_name is distinct from new.display_name)
  execute function internal.search_detail_enqueue('entity_id');

-- ---------------------------------------------------------------------------
-- 6. The indexer's doors. Node admin only.
-- ---------------------------------------------------------------------------

create function internal.search_require_worker()
returns void
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
begin
  perform internal.require_identity();
  if not internal.is_node_admin() then
    raise exception 'the search index is maintained by the node, not by a space member'
      using errcode = '42501';
  end if;
end
$$;

-- Claim up to p_limit queued entities: which ones, and what is stored of them.
--
-- Their texts are not read here. A claim is one statement for all of them, so an
-- entity whose text cannot be read, or takes too long to read, would take back
-- the claim of the others and its own attempt with it. The next claim would meet
-- it again, and nothing on the node would be indexed any more. The indexer reads
-- each text on its own (search_read), and whatever goes wrong there is counted
-- on that entity alone (search_fail).
create function public.search_claim(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  batch integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  result jsonb;
begin
  perform internal.search_require_worker();

  -- A claim older than five minutes belongs to a worker that died. SKIP
  -- LOCKED: a row a writer holds is being queued again by that writer, and
  -- waiting for it while holding the others is how a deadlock starts.
  update internal.search_queue q
     set claimed_at = null
   where q.entity_id in (
           select s.entity_id
             from internal.search_queue s
            where s.claimed_at is not null
              and s.claimed_at < now() - interval '5 minutes'
              for update skip locked);

  with picked as (
    select q.entity_id
      from internal.search_queue q
     where q.claimed_at is null
       and q.attempts < 5
     order by q.priority, q.seq
     limit batch
       for update skip locked
  ), claimed as (
    update internal.search_queue q
       set claimed_at = now(), attempts = q.attempts + 1
      from picked
     where q.entity_id = picked.entity_id
    returning q.entity_id, q.space_id, q.seq, q.priority
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'entityId', c.entity_id,
           'spaceId', c.space_id,
           'seq', c.seq,
           'hash', encode(d.content_hash, 'hex')
         ) order by c.priority, c.seq), '[]'::jsonb)
    into result
    from claimed c
    left join public.search_docs d on d.entity_id = c.entity_id;

  return result;
end
$$;

-- What one claimed entity says now, or null when there is nothing to index. What
-- was written after the claim makes search_apply answer "stale".
create function public.search_read(p_entity_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
begin
  perform internal.search_require_worker();
  return internal.search_source(p_entity_id);
end
$$;

-- Write one entity's index rows.
--
-- p_doc is null            -> the entity has nothing to index; remove it.
-- p_doc.unchanged = true   -> same text as last time; only note the version.
-- otherwise p_doc is {version, hash, title, header, titleIds, anchorId,
--   chunks: [{ord, hash, heading, body, embed, ids}]}.
create function public.search_apply(p_entity_id uuid, p_seq bigint, p_doc jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  ent record;
  v_title text;
  v_header text;
  v_title_ids text[];
  v_anchor uuid;
  v_removed integer := 0;
  v_added integer := 0;
  v_kept integer := 0;
  v_first boolean;
  v_seq bigint;
  v_entity_found boolean;
begin
  perform internal.search_require_worker();

  -- LOCK ORDER. A writer holds the entity's row and then, from its trigger,
  -- the queue row. This door takes them in that order too, and waits for
  -- neither while it holds the other:
  --   1. the entity's row, FOR KEY SHARE, while nothing else is held. That is
  --      the lock the search_docs foreign key would ask for further down, and
  --      a writer that holds the row FOR UPDATE keeps it until it commits.
  --   2. the queue row, SKIP LOCKED. Whoever else holds it is a writer that is
  --      queueing the entity again or taking it out, so the claim is out of
  --      date either way.
  -- Taking the queue row first and then waiting for the entity's row is a
  -- deadlock with any writer that locked the entity and then changed it, and
  -- Postgres may end the writer to break it.
  select e.id, e.space_id, e.kind, e.version, e.deleted_at into ent
    from public.entities e
   where e.id = p_entity_id
     for key share;
  v_entity_found := found;

  -- The claim this document was read under. A write since then moved the queue
  -- row on, and a tombstone removed it: either way what was read is out of
  -- date (it may hold text that has since been redacted) and is not written.
  select q.seq into v_seq
    from internal.search_queue q
   where q.entity_id = p_entity_id
     for update skip locked;
  if not found or v_seq is distinct from p_seq then
    return jsonb_build_object('stale', true);
  end if;

  if not v_entity_found or ent.deleted_at is not null or p_doc is null or jsonb_typeof(p_doc) <> 'object' then
    delete from public.search_docs where entity_id = p_entity_id;
    delete from internal.search_queue where entity_id = p_entity_id and seq = p_seq;
    return jsonb_build_object('removed', true);
  end if;

  if coalesce((p_doc ->> 'unchanged')::boolean, false) then
    update public.search_docs
       set indexed_version = coalesce((p_doc ->> 'version')::integer, ent.version),
           indexed_at = now()
     where entity_id = p_entity_id;
    delete from internal.search_queue where entity_id = p_entity_id and seq = p_seq;
    return jsonb_build_object('unchanged', true);
  end if;

  v_title := coalesce(p_doc ->> 'title', '');
  v_header := coalesce(p_doc ->> 'header', '');
  v_anchor := nullif(p_doc ->> 'anchorId', '')::uuid;
  v_title_ids := coalesce(
    (select array_agg(i) from jsonb_array_elements_text(
       case when jsonb_typeof(p_doc -> 'titleIds') = 'array' then p_doc -> 'titleIds' else '[]'::jsonb end) i),
    '{}'::text[]);

  v_first := not exists (select 1 from public.search_docs d where d.entity_id = p_entity_id);

  insert into public.search_docs as d
    (entity_id, space_id, kind, title, title_norm, header, anchor_id, content_hash, indexed_version, chunk_count, indexed_at)
  values
    (p_entity_id, ent.space_id, ent.kind, v_title, public.search_fold(v_title), v_header, v_anchor,
     decode(p_doc ->> 'hash', 'hex'), coalesce((p_doc ->> 'version')::integer, ent.version),
     jsonb_array_length(coalesce(p_doc -> 'chunks', '[]'::jsonb)), now())
  on conflict (entity_id) do update
     set space_id = excluded.space_id,
         kind = excluded.kind,
         title = excluded.title,
         title_norm = excluded.title_norm,
         header = excluded.header,
         anchor_id = excluded.anchor_id,
         content_hash = excluded.content_hash,
         indexed_version = excluded.indexed_version,
         chunk_count = excluded.chunk_count,
         indexed_at = excluded.indexed_at;

  -- Passages that are gone.
  delete from public.search_chunks c
   where c.entity_id = p_entity_id
     and not exists (
       select 1 from jsonb_array_elements(coalesce(p_doc -> 'chunks', '[]'::jsonb)) n
        where decode(n ->> 'hash', 'hex') = c.chunk_hash);
  get diagnostics v_removed = row_count;

  -- Passages that stayed: same text, same tsvector, same vector. Only their
  -- position (and the denormalised columns) can have moved.
  update public.search_chunks c
     set ord = (n ->> 'ord')::smallint,
         space_id = ent.space_id,
         kind = ent.kind,
         anchor_id = v_anchor
    from jsonb_array_elements(coalesce(p_doc -> 'chunks', '[]'::jsonb)) n
   where c.entity_id = p_entity_id
     and c.chunk_hash = decode(n ->> 'hash', 'hex');
  get diagnostics v_kept = row_count;

  -- New passages.
  with fresh as (
    insert into public.search_chunks
      (entity_id, space_id, kind, anchor_id, ord, chunk_hash, heading, body, tsv, embed)
    select p_entity_id, ent.space_id, ent.kind, v_anchor,
           (n ->> 'ord')::smallint,
           decode(n ->> 'hash', 'hex'),
           coalesce(n ->> 'heading', ''),
           coalesce(n ->> 'body', ''),
           internal.search_tsv(v_title, v_header, n ->> 'heading', n ->> 'body', v_title_ids,
             coalesce((select array_agg(i) from jsonb_array_elements_text(
                case when jsonb_typeof(n -> 'ids') = 'array' then n -> 'ids' else '[]'::jsonb end) i), '{}'::text[])),
           coalesce((n ->> 'embed')::boolean, true)
      from jsonb_array_elements(coalesce(p_doc -> 'chunks', '[]'::jsonb)) n
     where not exists (
       select 1 from public.search_chunks c
        where c.entity_id = p_entity_id and c.chunk_hash = decode(n ->> 'hash', 'hex'))
    on conflict (entity_id, chunk_hash) do nothing
    returning body
  ), words as (
    select distinct w.term
      from (select unnest(internal.search_words(v_title || ' ' || v_header)) as term
            union
            select unnest(internal.search_words(f.body)) from fresh f) w
  )
  -- Ordered insert: two workers adding the same new words take the row locks in
  -- the same order and cannot deadlock. An entity indexed for the first time
  -- counts once toward each of its words, so rarity is roughly right between
  -- recounts; an edit adds its new words and leaves the counts to the recount.
  insert into public.search_terms as t (space_id, term)
  select ent.space_id, w.term from words w order by w.term
  on conflict (space_id, term) do update set ndoc = t.ndoc + 1 where v_first;

  select greatest(count(*) - v_kept, 0) into v_added
    from public.search_chunks c
   where c.entity_id = p_entity_id;

  -- Vectors of kept chunks stay; their denormalised columns follow the chunk.
  update public.search_embeddings se
     set space_id = ent.space_id, kind = ent.kind, anchor_id = v_anchor
    from public.search_chunks c
   where c.entity_id = p_entity_id
     and se.chunk_id = c.chunk_id
     and (se.space_id is distinct from ent.space_id
       or se.kind is distinct from ent.kind
       or se.anchor_id is distinct from v_anchor);

  delete from internal.search_queue where entity_id = p_entity_id and seq = p_seq;

  return jsonb_build_object('added', v_added, 'kept', v_kept, 'removed', v_removed);
end
$$;

-- The indexer could not process an entity. Release the claim; after five
-- attempts the row stays parked with its error for an operator to read.
create function public.search_fail(p_entity_id uuid, p_seq bigint, p_error text)
returns void
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
begin
  perform internal.search_require_worker();
  update internal.search_queue
     set claimed_at = null,
         last_error = left(coalesce(p_error, 'unknown error'), 500)
   where entity_id = p_entity_id and seq = p_seq;
end
$$;

-- Enqueue entities that have never been indexed, newest ids first, a batch at a
-- time, behind a single watermark. Entities written after the migration queue
-- themselves through the triggers, so the walk only has to cover what existed.
-- lock_timeout: this door writes many rows in one statement. If a writer holds
-- one of them it gives up after a tenth of a second and the job calls it again,
-- so it is never
-- the other half of a deadlock that Postgres breaks by ending the writer.
create function public.search_backfill(p_batch integer default 500)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
set lock_timeout = '100ms'
as $$
declare
  batch integer := least(greatest(coalesce(p_batch, 500), 1), 10000);
  cursor_id uuid;
  ids uuid[];
  enqueued integer := 0;
begin
  perform internal.search_require_worker();

  if exists (select 1 from internal.search_state where key = 'backfill.done') then
    return jsonb_build_object('done', true, 'enqueued', 0);
  end if;

  -- One walker at a time; a second node's tick just reports nothing to do.
  if not pg_try_advisory_xact_lock(hashtext('tm8.search.backfill')) then
    return jsonb_build_object('done', false, 'enqueued', 0, 'busy', true);
  end if;

  select value::uuid into cursor_id from internal.search_state where key = 'backfill.cursor';

  select array_agg(b.id order by b.id desc) into ids
    from (select e.id from public.entities e
           where cursor_id is null or e.id < cursor_id
           order by e.id desc
           limit batch) b;

  if ids is null then
    insert into internal.search_state (key, value) values ('backfill.done', now()::text)
    on conflict (key) do update set value = excluded.value, updated_at = now();
    return jsonb_build_object('done', true, 'enqueued', 0);
  end if;

  with todo as (
    select e.id, e.space_id
      from public.entities e
     where e.id = any (ids)
       and e.deleted_at is null
       and e.kind <> 'credential'
       and not exists (select 1 from public.search_docs d where d.entity_id = e.id)
     order by e.id
  ), ins as (
    insert into internal.search_queue (entity_id, space_id, priority)
    select t.id, t.space_id, 1 from todo t
    on conflict (entity_id) do nothing
    returning 1
  )
  select count(*) into enqueued from ins;

  insert into internal.search_state (key, value) values ('backfill.cursor', ids[array_upper(ids, 1)]::text)
  on conflict (key) do update set value = excluded.value, updated_at = now();

  return jsonb_build_object('done', false, 'enqueued', enqueued, 'scanned', array_length(ids, 1));
end
$$;

-- Repair: re-queue documents whose entity has moved on, drop documents whose
-- entity is tombstoned, give parked rows another chance, and list the Spaces
-- that have an index so the job can recount each vocabulary.
-- lock_timeout: this door writes many rows in one statement. If a writer holds
-- one of them it gives up after a tenth of a second and the job calls it again,
-- so it is never
-- the other half of a deadlock that Postgres breaks by ending the writer.
create function public.search_reconcile(p_limit integer default 2000)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
set lock_timeout = '100ms'
as $$
declare
  batch integer := least(greatest(coalesce(p_limit, 2000), 1), 50000);
  stale integer := 0;
  dropped integer := 0;
  retried integer := 0;
  spaces jsonb;
begin
  perform internal.search_require_worker();

  -- SKIP LOCKED here and below: this door touches many rows in one statement,
  -- and a row somebody else holds is one they are already dealing with.
  with gone as (
    delete from public.search_docs d
     where d.entity_id in (
             select s.entity_id
               from public.search_docs s
               join public.entities e on e.id = s.entity_id
              where e.deleted_at is not null
                for update of s skip locked)
    returning 1
  )
  select count(*) into dropped from gone;

  with moved as (
    select d.entity_id, d.space_id
      from public.search_docs d
      join public.entities e on e.id = d.entity_id
     where e.deleted_at is null
       and e.version <> d.indexed_version
     order by d.entity_id
     limit batch
  ), ins as (
    insert into internal.search_queue (entity_id, space_id, priority)
    select m.entity_id, m.space_id, 1 from moved m
    on conflict (entity_id) do nothing
    returning 1
  )
  select count(*) into stale from ins;

  update internal.search_queue q
     set attempts = 0, claimed_at = null
   where q.entity_id in (
           select s.entity_id
             from internal.search_queue s
            where s.attempts >= 5
              and s.enqueued_at < now() - interval '1 day'
              for update skip locked);
  get diagnostics retried = row_count;

  select coalesce(jsonb_agg(s.space_id order by s.space_id), '[]'::jsonb) into spaces
    from (select distinct space_id from public.search_docs) s;

  return jsonb_build_object('requeued', stale, 'dropped', dropped, 'retried', retried, 'spaces', spaces);
end
$$;

-- Recount one Space's vocabulary and drop words that no longer occur.
--
-- It takes the Space's flags first, in its own transaction: a recount that does
-- not finish leaves them for the next one, and a flag raised meanwhile stays.
create function public.search_recount_terms(p_space_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  upserted integer := 0;
  removed integer := 0;
begin
  perform internal.search_require_worker();
  delete from internal.search_recount_flags f where f.space_id = p_space_id;

  -- One statement and no work table: a temporary table inside a definer
  -- function is resolved through the caller's pg_temp, which the caller owns.
  -- Only content somebody could still read is counted: not a tombstoned
  -- entity, not a redacted message, not a message whose anchor is gone.
  with live as materialized (
    select d.entity_id
      from public.search_docs d
      join public.entities e on e.id = d.entity_id and e.deleted_at is null
     where d.space_id = p_space_id
       and not exists (select 1 from public.messages m
                        where m.entity_id = d.entity_id and m.redacted_at is not null)
       and (d.anchor_id is null
            or exists (select 1 from public.entities a
                        where a.id = d.anchor_id and a.deleted_at is null))
  ), counts as materialized (
    select w.term, count(distinct w.entity_id)::integer as ndoc
      from (
        select c.entity_id, unnest(internal.search_words(c.body)) as term
          from public.search_chunks c
          join live l on l.entity_id = c.entity_id
         where c.space_id = p_space_id
        union all
        select d.entity_id, unnest(internal.search_words(d.title))
          from public.search_docs d
          join live l on l.entity_id = d.entity_id
         where d.space_id = p_space_id
      ) w
     group by w.term
  ), up as (
    insert into public.search_terms as t (space_id, term, ndoc)
    select p_space_id, c.term, c.ndoc from counts c order by c.term
    on conflict (space_id, term) do update set ndoc = excluded.ndoc
      where t.ndoc is distinct from excluded.ndoc
    returning 1
  ), gone as (
    delete from public.search_terms t
     where t.space_id = p_space_id
       and not exists (select 1 from counts c where c.term = t.term)
    returning 1
  )
  select (select count(*) from up), (select count(*) from gone) into upserted, removed;

  return jsonb_build_object('updated', upserted, 'removed', removed);
end
$$;

-- The Spaces that lost content since their last recount, oldest first. The
-- caller recounts each one in a transaction of its own, so no writer waits
-- behind a recount. p_skip names Spaces the caller does not want to do now.
create function public.search_recount_due(p_limit integer default 2, p_skip uuid[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
declare
  due uuid[];
begin
  perform internal.search_require_worker();

  select coalesce(array_agg(d.space_id order by d.first_flag), '{}'::uuid[]) into due
    from (
      select f.space_id, min(f.flagged_at) as first_flag
        from internal.search_recount_flags f
       where p_skip is null or not (f.space_id = any (p_skip))
       group by f.space_id
       order by min(f.flagged_at)
       limit least(greatest(coalesce(p_limit, 2), 1), 50)
    ) d;
  return to_jsonb(due);
end
$$;

-- Rebuild: forget one Space's index (or every Space's, with null) and queue
-- everything again.
-- lock_timeout: this door writes many rows in one statement. If a writer holds
-- one of them it gives up after a tenth of a second and the job calls it again,
-- so it is never
-- the other half of a deadlock that Postgres breaks by ending the writer.
create function public.search_reindex(p_space_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
set lock_timeout = '100ms'
as $$
declare
  enqueued integer := 0;
begin
  perform internal.search_require_worker();

  delete from public.search_docs d where p_space_id is null or d.space_id = p_space_id;
  delete from public.search_terms t where p_space_id is null or t.space_id = p_space_id;

  with ins as (
    insert into internal.search_queue as q (entity_id, space_id, priority)
    select e.id, e.space_id, 1
      from public.entities e
     where e.deleted_at is null
       and e.kind <> 'credential'
       and (p_space_id is null or e.space_id = p_space_id)
     order by e.id
    on conflict (entity_id) do update
       set seq = nextval('internal.search_queue_seq'), claimed_at = null, attempts = 0, last_error = null
    returning 1
  )
  select count(*) into enqueued from ins;

  return jsonb_build_object('enqueued', enqueued);
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Vectors
-- ---------------------------------------------------------------------------

-- Make (name, revision) the node's active embedding model and return its id.
-- Switching models marks every chunk as not embedded; their old vectors are
-- replaced one by one as the new model catches up.
-- lock_timeout: this door writes many rows in one statement. If a writer holds
-- one of them it gives up after a tenth of a second and the job calls it again,
-- so it is never
-- the other half of a deadlock that Postgres breaks by ending the writer.
create function public.search_model_activate(p_name text, p_revision text, p_dims integer)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
set lock_timeout = '100ms'
as $$
declare
  v_id smallint;
  v_previous smallint;
  v_known smallint;
  v_known_dims integer;
  v_resized boolean := false;
begin
  perform internal.search_require_worker();
  if nullif(btrim(p_name), '') is null or nullif(btrim(p_revision), '') is null then
    raise exception 'a search model needs a name and a revision' using errcode = '22023';
  end if;

  select model_id into v_previous from internal.search_models where active;

  -- The same name and revision at another width is another model: vectors of
  -- two widths cannot be compared, so the old ones go and are made again.
  select m.model_id, m.dims into v_known, v_known_dims
    from internal.search_models m
   where m.name = btrim(p_name) and m.revision = btrim(p_revision);
  if v_known is not null and v_known_dims is distinct from p_dims then
    delete from public.search_embeddings where model_id = v_known;
    update public.search_chunks set embedded_model = null where embedded_model = v_known;
    v_resized := true;
  end if;

  insert into internal.search_models (name, revision, dims)
  values (btrim(p_name), btrim(p_revision), p_dims)
  on conflict (name, revision) do update set dims = excluded.dims
  returning model_id into v_id;

  if v_previous is distinct from v_id then
    update internal.search_models set active = false where active;
    update internal.search_models set active = true where model_id = v_id;
    update public.search_chunks set embedded_model = null where embedded_model is not null;
  end if;

  return jsonb_build_object('modelId', v_id, 'changed', v_previous is distinct from v_id, 'resized', v_resized);
end
$$;

-- Chunks that still need a vector from the active model, newest first.
create function public.search_claim_embed(p_limit integer default 32)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  batch integer := least(greatest(coalesce(p_limit, 32), 1), 256);
  v_model record;
  result jsonb;
begin
  perform internal.search_require_worker();

  select model_id, dims into v_model from internal.search_models where active;
  if not found then
    return jsonb_build_object('modelId', null, 'chunks', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'chunkId', c.chunk_id,
           'kind', c.kind,
           'title', d.title,
           'header', case when c.ord = 0 then d.header else '' end,
           'heading', c.heading,
           'body', c.body,
           'anchorTitle', internal.search_title(c.anchor_id)
         ) order by c.chunk_id desc), '[]'::jsonb)
    into result
    from (select * from public.search_chunks
           where embed and embedded_model is null
           order by chunk_id desc
           limit batch) c
    join public.search_docs d on d.entity_id = c.entity_id;

  return jsonb_build_object('modelId', v_model.model_id, 'dims', v_model.dims, 'chunks', result);
end
$$;

-- Store vectors. p_rows is [{chunkId, embedding: [..]}]. A chunk that was
-- deleted or rewritten while the model ran is skipped.
create function public.search_apply_embeddings(p_model_id integer, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, pg_temp
as $$
declare
  v_dims smallint;
  stored integer := 0;
begin
  perform internal.search_require_worker();

  select dims into v_dims from internal.search_models where model_id = p_model_id and active;
  if not found then
    raise exception 'search model % is not the active model', p_model_id using errcode = '22023';
  end if;

  with incoming as (
    select (r ->> 'chunkId')::bigint as chunk_id,
           (select array_agg(v::real order by o) from jsonb_array_elements_text(r -> 'embedding') with ordinality as t(v, o)) as embedding
      from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) r
  ), valid as (
    -- The chunk rows are locked here, before anything is written, and a chunk
    -- somebody is deleting (its entity was deleted or redacted) is skipped.
    -- Writing vectors row by row and waiting for such a chunk half way is a
    -- deadlock with the transaction that is deleting the entity.
    select i.chunk_id, i.embedding, c.space_id, c.kind, c.entity_id, c.anchor_id
      from incoming i
      join public.search_chunks c on c.chunk_id = i.chunk_id
     where c.embed
       and array_length(i.embedding, 1) = v_dims
       for update of c skip locked
  ), cleared as (
    delete from public.search_embeddings se
     using valid v
     where se.chunk_id = v.chunk_id and se.model_id <> p_model_id
  ), put as (
    insert into public.search_embeddings (chunk_id, model_id, space_id, kind, entity_id, anchor_id, embedding)
    select v.chunk_id, p_model_id::smallint, v.space_id, v.kind, v.entity_id, v.anchor_id, v.embedding from valid v
    on conflict (chunk_id, model_id) do update set embedding = excluded.embedding
    returning chunk_id
  )
  update public.search_chunks c
     set embedded_model = p_model_id::smallint
    from put
   where c.chunk_id = put.chunk_id;
  get diagnostics stored = row_count;

  return jsonb_build_object('stored', stored);
end
$$;

-- ---------------------------------------------------------------------------
-- 8. What a caller may know about the index of a Space it is a member of
-- ---------------------------------------------------------------------------

create function public.search_index_state(p_space_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, pg_temp
as $$
declare
  v_model record;
  v_pending bigint;
  v_embeddable bigint;
  v_embedded bigint;
  v_docs bigint;
begin
  -- Members only, the node's admin included: these are counts of a Space's
  -- content. A null Space is refused, not waved through.
  if p_space_id is null or not coalesce(p_space_id = any ((select internal.member_space_ids())::uuid[]), false) then
    raise exception 'not a member of this space' using errcode = '42501';
  end if;

  select model_id, name, dims into v_model from internal.search_models where active;

  -- One that was set aside after five attempts counts too: it is not in the index.
  select count(*) into v_pending
    from internal.search_queue q
   where q.space_id = p_space_id;

  select count(*) into v_docs from public.search_docs d where d.space_id = p_space_id;

  select count(*) filter (where c.embed),
         count(*) filter (where c.embed and c.embedded_model is not null and c.embedded_model = v_model.model_id)
    into v_embeddable, v_embedded
    from public.search_chunks c
   where c.space_id = p_space_id;

  return jsonb_build_object(
    'pending', v_pending,
    'docs', v_docs,
    'embeddable', v_embeddable,
    'embedded', v_embedded,
    'model', case when v_model.model_id is null then null else jsonb_build_object(
               'id', v_model.model_id, 'name', v_model.name, 'dims', v_model.dims) end,
    'vectors', coalesce((select value from internal.search_state where key = 'vectors'), 'off'),
    'backfilled', exists (select 1 from internal.search_state where key = 'backfill.done'));
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Grants. Every function is revoked from PUBLIC (364); tm8_app gets the
--    doors and the read helpers by name.
-- ---------------------------------------------------------------------------

revoke all on function public.search_fold(text) from public;
revoke all on function internal.search_tsv(text, text, text, text, text[], text[]) from public;
revoke all on function internal.search_words(text) from public;
revoke all on function internal.search_scene_text(jsonb) from public;
revoke all on function internal.search_scene_text_of_body(text) from public;
revoke all on function internal.search_title(uuid) from public;
revoke all on function internal.search_source(uuid) from public;
revoke all on function internal.search_enqueue(uuid, uuid, smallint) from public;
revoke all on function internal.search_flag_recount(uuid) from public;
revoke all on function internal.search_entities_enqueue() from public;
revoke all on function internal.search_detail_enqueue() from public;
revoke all on function internal.search_require_worker() from public;
revoke all on function public.search_claim(integer) from public;
revoke all on function public.search_read(uuid) from public;
revoke all on function public.search_apply(uuid, bigint, jsonb) from public;
revoke all on function public.search_fail(uuid, bigint, text) from public;
revoke all on function public.search_backfill(integer) from public;
revoke all on function public.search_reconcile(integer) from public;
revoke all on function public.search_recount_terms(uuid) from public;
revoke all on function public.search_recount_due(integer, uuid[]) from public;
revoke all on function public.search_reindex(uuid) from public;
revoke all on function public.search_model_activate(text, text, integer) from public;
revoke all on function public.search_claim_embed(integer) from public;
revoke all on function public.search_apply_embeddings(integer, jsonb) from public;
revoke all on function public.search_index_state(uuid) from public;

grant execute on function public.search_fold(text) to tm8_app;
grant execute on function public.search_claim(integer) to tm8_app;
grant execute on function public.search_read(uuid) to tm8_app;
grant execute on function public.search_apply(uuid, bigint, jsonb) to tm8_app;
grant execute on function public.search_fail(uuid, bigint, text) to tm8_app;
grant execute on function public.search_backfill(integer) to tm8_app;
grant execute on function public.search_reconcile(integer) to tm8_app;
grant execute on function public.search_recount_terms(uuid) to tm8_app;
grant execute on function public.search_recount_due(integer, uuid[]) to tm8_app;
grant execute on function public.search_reindex(uuid) to tm8_app;
grant execute on function public.search_model_activate(text, text, integer) to tm8_app;
grant execute on function public.search_claim_embed(integer) to tm8_app;
grant execute on function public.search_apply_embeddings(integer, jsonb) to tm8_app;
grant execute on function public.search_index_state(uuid) to tm8_app;

analyze public.search_docs;
analyze public.search_chunks;
analyze public.search_embeddings;
analyze public.search_terms;
analyze internal.search_queue;
analyze internal.search_models;
analyze internal.search_state;
analyze internal.search_recount_flags;

reset role;
