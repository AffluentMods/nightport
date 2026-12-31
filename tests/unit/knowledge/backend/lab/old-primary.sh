#!/usr/bin/env bash
# backend/region-outage/sort-out-the-lost-writes, with two real PostgreSQL 18 servers:  bash old-primary.sh
source "$(dirname "$0")/common.sh"
new "$W/old"
echo "host replication all 127.0.0.1/32 trust" >> "$W/old/pg_hba.conf"
# Without this the first try failed: the old side had already thrown away log that pg_rewind reads.
echo "wal_keep_size = 256MB" >> "$W/old/postgresql.conf"
start "$W/old" 5501
q 5501 "CREATE TABLE orders (id int PRIMARY KEY); INSERT INTO orders VALUES (1)"
"$PGBIN/pg_basebackup" -h "$W" -p 5501 -U lab -D "$W/new" -R --no-sync 2>/dev/null
start "$W/new" 5502
until_is 5502 "SELECT count(*) FROM orders" 1
# The outage: the copy hears nothing more, and the old side takes one more order before it goes.
q 5502 "ALTER SYSTEM SET primary_conninfo = ''"
q 5502 "SELECT pg_reload_conf()" >/dev/null
until_is 5502 "SELECT count(*) FROM pg_stat_wal_receiver" 0
q 5501 "INSERT INTO orders VALUES (2)"
stop "$W/old"
q 5502 "SELECT pg_promote()" >/dev/null
until_is 5502 "SELECT pg_is_in_recovery()" f
q 5502 "INSERT INTO orders VALUES (3)"
q 5502 "CHECKPOINT"
start "$W/old" 5501
same "orders on the old side" "$(q 5501 "SELECT string_agg(id::text, ',' ORDER BY id) FROM orders")" 1,2
same "orders on the new side" "$(q 5502 "SELECT string_agg(id::text, ',' ORDER BY id) FROM orders")" 1,3
"$PGBIN/pg_dump" -h "$W" -p 5501 -U lab -a -t orders postgres > "$W/saved.sql"
stop "$W/old"
"$PGBIN/pg_rewind" --target-pgdata="$W/old" --source-server="host=$W port=5502 user=lab dbname=postgres" --no-sync >"$W/rewind.txt" 2>&1 || { cat "$W/rewind.txt"; fail "pg_rewind"; }
touch "$W/old/standby.signal"
echo "primary_conninfo = 'host=$W port=5502 user=lab'" >> "$W/old/postgresql.auto.conf"
start "$W/old" 5501
until_is 5501 "SELECT string_agg(id::text, ',' ORDER BY id) FROM orders" 1,3
echo "ok: after pg_rewind the old side has 1,3: order 2 is gone from both"
grep -qx 2 "$W/saved.sql" || fail "the copy taken before should have it"
echo "ok: it is only in the copy that was taken first"
echo "all good"
