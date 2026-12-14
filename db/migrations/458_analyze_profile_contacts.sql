-- Direct SQL installs bypass migrate.mjs's final statistics pass. Migration
-- 457 is already deployed, so initialize the new table's estimate here.
set role tm8_graph_owner;
analyze internal.identity_profile_contacts;
reset role;
