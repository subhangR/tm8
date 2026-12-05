#!/usr/bin/env bash
set -euo pipefail
pgbin=/usr/lib/postgresql/16/bin
scratch=/dev/shm/a2-pg
case "${1:-}" in
  start)
    if test -e "$scratch"; then echo 'A2 scratch exists; inspect ownership before starting' >&2; exit 1; fi
    mkdir -m 700 "$scratch"
    "$pgbin/initdb" -D "$scratch/data" -U tm8 -A trust > "$scratch/init.log"
    "$pgbin/pg_ctl" -D "$scratch/data" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p 55532 -k $scratch -c fsync=off -c max_connections=200 -c shared_buffers=32MB" start
    "$pgbin/psql" 'postgres://tm8@127.0.0.1:55532/postgres' -v ON_ERROR_STOP=1 -c 'create role tm8_graph_owner nologin; create role tm8_app nologin; create role tm8_delivery_worker nologin;'
    ;;
  stop)
    "$pgbin/pg_ctl" -D "$scratch/data" -m fast stop
    rm -rf -- "$scratch"
    ;;
  *) echo 'usage: bash review/a2/cluster.sh start|stop' >&2; exit 2 ;;
esac
