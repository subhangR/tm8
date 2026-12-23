-- Rollback of 468_search_query.sql. Run by hand, in one transaction:
--   psql "$TM8_DATABASE_URL" -1 -f db/rollback/468_search_query.down.sql
-- Drops the search read doors. The index (467) is left as it is.

set role tm8_graph_owner;

drop function if exists public.search_hydrate(uuid, bigint[], uuid[]);
drop function if exists public.search_active_model();
drop function if exists public.search_vectors_setup(text, text, integer);
drop function if exists public.search_set_vector_state(jsonb);
drop function if exists public.search_nearest(uuid, integer, real[], jsonb, integer);
drop function if exists public.search_vocab(uuid, text[]);
drop function if exists public.search_titles(uuid, text, jsonb, integer);
drop function if exists public.search_keyword(uuid, text, text[], text[], boolean, jsonb, integer, text[]);
drop function if exists internal.search_tsquery(text, text[], text[], boolean, text[]);
drop function if exists internal.search_lexeme_query(text, boolean);
drop function if exists internal.search_filters_of(jsonb);
drop type if exists internal.search_filters;
drop function if exists internal.search_scope(uuid);
drop function if exists internal.search_live(uuid, text);
drop function if exists internal.search_visible(uuid, uuid, text, text, timestamptz);
drop function if exists internal.search_require_reader(uuid);

reset role;

delete from public.applied_migrations where filename = '468_search_query.sql';
