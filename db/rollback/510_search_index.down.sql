-- =============================================================================
-- 510_search_index.down.sql — undoes db/migrations/510_search_index.sql.
--
-- Run by hand, never by the migration runner:
--   psql "$TM8_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/510_search_index.down.sql
--
-- The index holds nothing that is not derived from the graph, so dropping it
-- loses no user data: re-applying 510 and letting the indexer backfill rebuilds
-- it. The boot-time vector index (search_embeddings_hnsw_m*) goes with its
-- table. pg_trgm and unaccent (schema `extensions`) are left installed; other
-- database objects may have come to use them.
-- =============================================================================

set local lock_timeout = '5s';
set role tm8_graph_owner;

drop trigger if exists members_search_enqueue on public.members;
drop trigger if exists artifacts_search_enqueue on public.artifacts;
drop trigger if exists work_sessions_search_enqueue on public.work_sessions;
drop trigger if exists form_questions_search_enqueue on public.form_questions;
drop trigger if exists form_sections_search_enqueue on public.form_sections;
drop trigger if exists chat_context_checkpoints_search_enqueue on public.chat_context_checkpoints;
drop trigger if exists chats_search_enqueue on public.chats;
drop trigger if exists entity_headers_search_enqueue on public.entity_headers;
drop trigger if exists messages_search_enqueue on public.messages;
drop trigger if exists entities_search_enqueue_update on public.entities;
drop trigger if exists entities_search_enqueue_insert on public.entities;

drop function if exists public.search_index_state(uuid);
drop function if exists public.search_apply_embeddings(integer, jsonb);
drop function if exists public.search_claim_embed(integer);
drop function if exists public.search_model_activate(text, text, integer);
drop function if exists public.search_reindex(uuid);
drop function if exists public.search_recount_due(integer, uuid[]);
drop function if exists public.search_recount_terms(uuid);
drop function if exists public.search_reconcile(integer);
drop function if exists public.search_backfill(integer);
drop function if exists public.search_fail(uuid, bigint, text);
drop function if exists public.search_apply(uuid, bigint, jsonb);
drop function if exists public.search_read(uuid);
drop function if exists public.search_claim(integer);
drop function if exists internal.search_require_worker();
drop function if exists internal.search_detail_enqueue();
drop function if exists internal.search_entities_enqueue();
drop function if exists internal.search_flag_recount(uuid);
drop function if exists internal.search_enqueue(uuid, uuid, smallint);
drop function if exists internal.search_source(uuid);
drop function if exists internal.search_title(uuid);

drop table if exists public.search_embeddings;
drop table if exists public.search_chunks;
drop table if exists public.search_docs;
drop table if exists public.search_terms;
drop table if exists internal.search_models;
drop table if exists internal.search_queue;
drop table if exists internal.search_state;
drop table if exists internal.search_recount_flags;
drop sequence if exists internal.search_queue_seq;

drop function if exists internal.search_scene_text_of_body(text);
drop function if exists internal.search_scene_text(jsonb);
drop function if exists internal.search_words(text);
drop function if exists internal.search_tsv(text, text, text, text, text[], text[]);
drop function if exists public.search_fold(text);

reset role;

delete from public.applied_migrations where filename = '510_search_index.sql';
