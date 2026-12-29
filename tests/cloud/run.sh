#!/usr/bin/env bash
# Runs the shared system from end to end on this computer: PostgreSQL, a stand-in for Supabase, the app, several browsers.
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${PORT:-3100}"; export CLOUD_PORT="${CLOUD_PORT:-54399}"
LOGS=$(mktemp -d); PIDS=()
if [ -z "${PGHOST:-}" ]; then
  BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1); DIR=$(mktemp -d); chmod 755 "$DIR"
  AS=(); if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; AS=(setpriv --reuid=postgres --regid=postgres --clear-groups); fi
  "${AS[@]}" "$BIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
  "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-c listen_addresses='' -k $DIR" -l "$DIR/log" -w start >/dev/null
  export PGHOST=$DIR PGUSER=postgres PGDATABASE=postgres
fi
trap 'code=$?; kill "${PIDS[@]}" 2>/dev/null || true; [ -n "${DIR:-}" ] && { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null; rm -rf "$DIR"; }; [ $code = 0 ] || tail -n 30 "$LOGS"/*.log; rm -rf "$LOGS"; exit $code' EXIT
psql -v ON_ERROR_STOP=1 -q -f tests/db/stub.sql
for file in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -1 -f "$file"; done
bun tests/cloud/server.ts >"$LOGS/database.log" 2>&1 & PIDS+=($!)
# The real production build, security policy included.
VITE_SUPABASE_URL="http://127.0.0.1:$CLOUD_PORT" VITE_SUPABASE_KEY=test-publishable-key node node_modules/vite/bin/vite.js build --outDir "$LOGS/app" --emptyOutDir >"$LOGS/build.log" 2>&1
node node_modules/vite/bin/vite.js preview --outDir "$LOGS/app" --port="$PORT" --host=127.0.0.1 >"$LOGS/app.log" 2>&1 & PIDS+=($!)
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && curl -s -o /dev/null "http://127.0.0.1:$CLOUD_PORT/" && break; sleep 1; done
export BASE_URL="http://127.0.0.1:$PORT"
timeout 300 node tests/cloud/shared.cjs
