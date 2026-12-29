#!/usr/bin/env bash
# Applies the migrations to an empty PostgreSQL and checks who may see and change what.
# Uses PG* variables when set; otherwise starts a throw-away server.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -z "${PGHOST:-}" ]; then
  BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1); DIR=$(mktemp -d); chmod 700 "$DIR"
  AS=(); if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; AS=(setpriv --reuid=postgres --regid=postgres --clear-groups); fi
  "${AS[@]}" "$BIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
  "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-c listen_addresses='' -k $DIR" -l "$DIR/log" -w start >/dev/null
  trap '"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null; rm -rf "$DIR"' EXIT
  export PGHOST=$DIR PGUSER=postgres PGDATABASE=postgres
fi
psql -v ON_ERROR_STOP=1 -q -f tests/db/stub.sql
for file in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -1 -f "$file"; done
psql -v ON_ERROR_STOP=1 -q -t -f tests/db/security.sql 2>&1 | sed '/^ *$/d; s/^psql:[^ ]* NOTICE:  //'
echo "database checks passed"
