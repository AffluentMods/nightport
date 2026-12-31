#!/usr/bin/env bash
# backend/event-ordering/read-changes-in-commit-order, with a real PostgreSQL 18:  bash commit-order.sh
source "$(dirname "$0")/common.sh"
new "$W/db"
start "$W/db" 5501
q 5501 "CREATE TABLE outbox (id bigserial PRIMARY KEY, body text, tx xid8 NOT NULL DEFAULT pg_current_xact_id()); CREATE INDEX ON outbox (tx, id)"
READ="SELECT string_agg(body, ',' ORDER BY tx, id) FROM outbox WHERE (tx, id) > (CURSOR) AND tx < pg_snapshot_xmin(pg_current_snapshot())"
read_from() { q 5501 "${READ/CURSOR/$1}"; }

# The slow one takes its number first and commits last.
q 5501 "BEGIN; INSERT INTO outbox (body) VALUES ('slow'); SELECT pg_sleep(4); COMMIT" >/dev/null &
slow=$!
until_is 5501 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(4)%' AND wait_event = 'PgSleep'" 1
q 5501 "INSERT INTO outbox (body) VALUES ('quick')"
last="$(q 5501 "SELECT max(id) FROM outbox")"
same "the simple reader sees" "$(q 5501 "SELECT string_agg(body, ',') FROM outbox WHERE id > 0")" quick
same "the other one waits" "$(read_from "'0'::xid8, 0")" ""
wait "$slow"
same "the simple reader goes on after $last and finds" "$(q 5501 "SELECT count(*) FROM outbox WHERE id > $last")" 0
same "the other one finds" "$(read_from "'0'::xid8, 0")" slow,quick

# Twenty writers with pauses, one reader of each kind beside them.
q 5501 "CREATE TABLE got_id (id bigint); CREATE TABLE got_tx (id bigint); TRUNCATE outbox"
cat > "$W/write.sql" <<'SQL'
\set ms random(0, 15)
BEGIN;
INSERT INTO outbox (body) VALUES ('x');
\sleep :ms ms
INSERT INTO outbox (body) VALUES ('y');
COMMIT;
SQL
"$PGBIN/pgbench" -n -h "$W" -p 5501 -U lab -c 20 -j 4 -T 12 -f "$W/write.sql" postgres >"$W/bench.txt" 2>&1 &
bench=$!
cat > "$W/read.sql" <<'SQL'
CREATE PROCEDURE follow(seconds int) LANGUAGE plpgsql AS $$
DECLARE stop timestamptz := clock_timestamp() + make_interval(secs => seconds);
  last bigint := 0; ltx xid8 := '0'; lid bigint := 0; ids bigint[]; r record;
BEGIN
  WHILE clock_timestamp() < stop LOOP
    SELECT array_agg(id ORDER BY id) INTO ids FROM (SELECT id FROM outbox WHERE id > last ORDER BY id LIMIT 500) s;
    IF ids IS NOT NULL THEN INSERT INTO got_id SELECT unnest(ids); last := ids[array_upper(ids, 1)]; END IF;
    COMMIT;
    SELECT array_agg(id ORDER BY tx, id) AS ids, (array_agg(tx ORDER BY tx DESC, id DESC))[1] AS tx,
      (array_agg(id ORDER BY tx DESC, id DESC))[1] AS id INTO r
      FROM (SELECT tx, id FROM outbox WHERE (tx, id) > (ltx, lid) AND tx < pg_snapshot_xmin(pg_current_snapshot())
            ORDER BY tx, id LIMIT 500) s;
    IF r.ids IS NOT NULL THEN INSERT INTO got_tx SELECT unnest(r.ids); ltx := r.tx; lid := r.id; END IF;
    COMMIT;
  END LOOP;
END $$;
SQL
"$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$W" -p 5501 -U lab -d postgres -f "$W/read.sql"
q 5501 "CALL follow(15)"
wait "$bench"
all="$(q 5501 "SELECT count(*) FROM outbox")"
lost="$(q 5501 "SELECT count(*) FROM outbox o WHERE NOT EXISTS (SELECT FROM got_id g WHERE g.id = o.id)")"
[ "$lost" -gt 0 ] || fail "the simple reader lost nothing, so this shows nothing"
echo "ok: the simple reader lost $lost of $all rows"
same "rows the other one lost" "$(q 5501 "SELECT count(*) FROM outbox o WHERE NOT EXISTS (SELECT FROM got_tx g WHERE g.id = o.id)")" 0
same "rows it read twice" "$(q 5501 "SELECT count(*) - count(DISTINCT id) FROM got_tx")" 0
echo "all good"
