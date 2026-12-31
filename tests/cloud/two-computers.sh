#!/usr/bin/env bash
# Two computers save the same record; the second was loaded before the first saved (offline, or a slow connection).
# Runs the real sync code (no browser needed) against PostgreSQL with the migrations and the stand-in for Supabase.
set -euo pipefail
cd "$(dirname "$0")/../.."
export CLOUD_PORT=${CLOUD_PORT:-54411}; export VITE_SUPABASE_URL=http://127.0.0.1:$CLOUD_PORT
export VITE_SUPABASE_KEY=test-publishable-key
BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1); DIR=$(mktemp -d); chmod 755 "$DIR"
AS=(); if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; AS=(setpriv --reuid=postgres --regid=postgres --clear-groups); fi
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-c listen_addresses='' -k $DIR" -l "$DIR/log" -w start >/dev/null
export PGHOST=$DIR PGUSER=postgres PGDATABASE=postgres
W=$(mktemp -d); SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null; "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null; rm -rf "$DIR" "$W"' EXIT
psql -v ON_ERROR_STOP=1 -q -f tests/db/stub.sql
for file in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -1 -f "$file"; done
bun tests/cloud/server.ts >"$W/server.log" 2>&1 & SERVER=$!
for _ in $(seq 1 40); do curl -s -o /dev/null "http://127.0.0.1:$CLOUD_PORT/" && break; sleep 0.25; done
psql -X -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
select private.write('platform','tenants','t-a','{"id":"t-a","name":"Test Clinic","type":"Clinic","status":"Active","offModules":[],"departments":["internal-medicine"],"usage":{}}',0,false,null,'added');
select private.write('t-a','settings','main','{"name":"Test Clinic"}',0,false,null,'added');
select private.write('t-a','staff',s.id,jsonb_build_object('id',s.id,'name',s.name,'roleId',s.role,'department','internal-medicine','email',s.email),0,false,null,'added')
  from (values ('ST-02','Billing One','billing','bill1@example.com'),('ST-03','Billing Two','billing','bill2@example.com'),('ST-04','Nurse One','nurse','n1@example.com'),('ST-05','Nurse Two','nurse','n2@example.com')) s(id,name,role,email);
select private.write('t-a','patients','p1','{"id":"p1","mrn":"NS-10000001","name":"Test Patient","age":40,"sex":"Female","allergies":["Not yet recorded"],"department":"internal-medicine","status":"waiting","arrival":"2026-12-30T08:00:00Z","timeline":[],"vitals":{}}',0,false,null,'added');
select private.write('t-a','invoices','INV-1','{"id":"INV-1","patientId":"p1","issuedAt":"2026-12-30T08:00:00Z","dueAt":"2026-12-30T08:00:00Z","items":[{"id":"b1","description":"Consultation","code":"SV-02","category":"Consultation","quantity":1,"unitPrice":320}],"tax":0,"discount":0,"insuranceCovered":0,"status":"Pending","payments":[]}',0,false,null,'added');
select private.write('t-a','beds','B-1','{"id":"B-1","wardId":"w1","number":1,"state":"Available"}',0,false,null,'added');
SQL
PASS='correct horse battery'
for who in ST-02:bill1 ST-03:bill2 ST-04:n1 ST-05:n2; do
  code=$(psql -X -q -t -A -c "select private.new_invite('t-a','${who%%:*}','${who##*:}@example.com',null)")
  curl -s -o /dev/null -w '' -X POST "http://127.0.0.1:$CLOUD_PORT/functions/v1/accept-invite" -H 'content-type: application/json' -d "{\"code\":\"$code\",\"password\":\"$PASS\"}"
done
failed=0
pair() { # first scenario, first person, second scenario, second person
  rm -f "$W"/ready-* "$W"/go-*
  bun tests/cloud/computer.ts "$2@example.com" "$PASS" "$1" "$W" A > "$W/A.out" 2>&1 & local a=$!
  bun tests/cloud/computer.ts "$4@example.com" "$PASS" "$3" "$W" B > "$W/B.out" 2>&1 & local b=$!
  for _ in $(seq 1 300); do [ -e "$W/ready-A" ] && [ -e "$W/ready-B" ] && break; sleep 0.1; done
  touch "$W/go-A"; wait $a || { cat "$W/A.out"; failed=1; }; touch "$W/go-B"; wait $b || { cat "$W/B.out"; failed=1; }
}
check() { local got; got=$(psql -X -q -t -A -c "$1"); if [ "$got" = "$2" ]; then echo "ok - $3"; else echo "FAIL - $3 (got $got)"; failed=1; fi; }
row() { echo "select $2 from private.records where scope = 't-a' and collection = '$1'"; }
pair pay bill1 pay bill2
check "$(row invoices "jsonb_array_length(data -> 'payments')")" 1 'two cashiers take the same bill: it is paid once'
grep -q 'already done by someone else' "$W/B.out" && echo 'ok - and the second cashier is told' || { echo 'FAIL - the second cashier is not told'; failed=1; }
pair allergy:Penicillin n1 "allergy:No known allergies" n2
check "$(row patients "data ->> 'allergies'")" '["Penicillin"]' 'two nurses record allergies at once: the real allergy stays, alone'
pair bed:p1 n1 bed:p2 n2
check "$(row beds "data ->> 'patientId'")" p1 'two nurses give the same bed: the first patient keeps it'
grep -q 'already done by someone else' "$W/B.out" && echo 'ok - and the second nurse is told' || { echo 'FAIL - the second nurse is not told'; failed=1; }
pair bill bill1 bill bill2
check "select count(*) from private.records where scope = 't-a' and collection = 'invoices' and data -> 'items' @> '[{\"code\":\"OR-1\"}]'" 1 'two clerks bill the same order at once: it is billed once'
grep -q 'already done by someone else' "$W/B.out" && ! grep -q 'INV-B' "$W/B.out" && grep -q 'INV-A' "$W/B.out" && echo 'ok - and the second clerk is told and sees the first invoice instead of their own' || { echo 'FAIL - the second clerk keeps a second invoice'; cat "$W/B.out"; failed=1; }
exit $failed
