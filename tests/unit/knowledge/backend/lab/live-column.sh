#!/usr/bin/env bash
# backend/migrations/rolling-schema: the SQL and the retry loop of the guide, taken from the pack, on a real PostgreSQL 18
# while an old and a new version of an app write.   bash live-column.sh
# PACK: the JSON file with the guide. LAB_COMMON: common.sh, when it isn't beside this file. ROWS: size of the table.
HERE="$(cd "$(dirname "$0")" && pwd)"
source "${LAB_COMMON:-$HERE/common.sh}"
PACK="${PACK:-$HERE/../../../../../electron/knowledge/packs/services.json}"
ROWS="${ROWS:-400000}"
command -v node >/dev/null || fail "needs node to read the guide"
node -e '
  const fs = require("fs");
  const [, pack, out] = process.argv;
  const { body } = JSON.parse(fs.readFileSync(pack, "utf8")).find((e) => e.id === "backend/migrations/rolling-schema");
  for (const [, sql] of body.matchAll(/^```sql\n([\s\S]*?)^```$/gm)) fs.writeFileSync(`${out}/${/^-- (Step \w+|Look)/.exec(sql)[1].toLowerCase().replace(" ", "")}.sql`, sql);
  fs.writeFileSync(`${out}/try.sh`, /^```sh\n([\s\S]*?)^```$/m.exec(body)[1]);
' "$PACK" "$W"
[ "$(cd "$W" && echo step*.sql)" = "step1.sql step2.sql step3.sql step4.sql step4a.sql step5.sql step5a.sql step6.sql" ] || fail "other steps in the guide"

new "$W/db"
start "$W/db" 5511
export PGHOST="$W" PGPORT=5511 PGUSER=lab DB=postgres PATH="$PGBIN:$PATH"
run() { psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -f "$W/step$1.sql"; }
try() { bash "$W/try.sh" "$W/step$1.sql" >>"$W/try.log" 2>&1; }
fresh() {
  q 5511 "DROP TABLE IF EXISTS customer, backfill; CREATE TABLE customer (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, display_name text NOT NULL, phone int NOT NULL DEFAULT 0)"
  q 5511 "INSERT INTO customer (display_name) SELECT 'name ' || n FROM generate_series(1, $ROWS) n"
  q 5511 "DELETE FROM customer WHERE id % 7 = 0"
  q 5511 "VACUUM ANALYZE customer"
}
refused() { if q 5511 "$2" >"$W/out" 2>&1; then fail "$1 was let through"; fi; grep -q "$3" "$W/out" || fail "$1: $(cat "$W/out")"; echo "ok: $1 is refused"; }

# What the versions do. Each notes any error, and pgbench stops a client at its first one.
cat >"$W/old.sql" <<SQL
\set id random(1, $ROWS)
\set n random(1, 1000000)
UPDATE customer SET display_name = 'old ' || :n WHERE id = :id;
SELECT display_name FROM customer WHERE id = :id;
INSERT INTO customer (display_name) VALUES ('new row ' || :n);
UPDATE customer SET phone = :n WHERE id = :id + 1;
SQL
cat >"$W/both.sql" <<SQL
\set id random(1, $ROWS)
\set n random(1, 1000000)
UPDATE customer SET display_name = 'both ' || :n, label = 'both ' || :n WHERE id = :id;
SELECT display_name FROM customer WHERE id = :id;
INSERT INTO customer (display_name, label) VALUES ('new both ' || :n, 'new both ' || :n);
SQL
traffic() { # seconds, scripts...
  local s="$1"; shift
  rm -f "$W"/log.*
  (cd "$W" && pgbench -n -c 12 -j 4 -T "$s" -R 1500 -l --log-prefix=log --max-tries=1 "$@" postgres >bench.txt 2>&1) &
  bench=$!
}
# The log has the time of each transaction in microseconds, waiting for its turn included.
slowest() { cat "$W"/log.* | awk '{ if ($3 + 0 > m) m = $3 + 0 } END { printf "%d", m / 1000 }'; }
finished() { wait "$bench" || fail "the app had an error: $(grep -i error "$W/bench.txt" | head -3)"; ! grep -qi "error:\|aborted" "$W/bench.txt" || fail "$(cat "$W/bench.txt")"; }

echo "--- all in one migration, for comparison"
fresh
traffic 12 -f "$W/old.sql"
sleep 2
q 5511 "BEGIN; ALTER TABLE customer ADD COLUMN label text; UPDATE customer SET label = display_name; ALTER TABLE customer ALTER COLUMN label SET NOT NULL; ALTER TABLE customer ALTER COLUMN label SET DEFAULT ''; COMMIT"
finished
naive="$(slowest)"
echo "seen: the slowest request of the app took $naive ms"

echo "--- the steps of the guide"
fresh
traffic 45 -f "$W/old.sql"
sleep 1
try 1 || fail "step 1: $(cat "$W/try.log")"
run 2
psql -X -q -d postgres -c "CALL fill_customer_label(2000, 20)" >"$W/call.log" 2>&1 &
call=$!
sleep 2
q 5511 "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'CALL fill%' AND pid <> pg_backend_pid()" >/dev/null
if wait "$call"; then fail "the backfill ended before it could be stopped: raise ROWS"; fi
at="$(q 5511 "SELECT last_id FROM backfill")"
[ "$at" -gt 0 ] && [ "$at" -lt "$ROWS" ] || fail "stopped at $at"
echo "ok: stopped halfway, at id $at"
left="$(q 5511 "SELECT count(*) FROM customer WHERE label IS NULL")"
[ "$left" -gt 0 ] || fail "nothing was left to fill"
q 5511 "CALL fill_customer_label(2000, 20)" 2>/dev/null
changed="$(q 5511 "SELECT changed FROM backfill")"
q 5511 "CALL fill_customer_label()"
same "a third call changes nothing" "$(q 5511 "SELECT changed FROM backfill")" "$changed"
same "remaining and mismatches, while the app writes" "$(run 3)" "0|0"
try 4 || fail "step 4: $(cat "$W/try.log")"
try 5 || fail "step 5: $(cat "$W/try.log")"
same "the constraint is there and valid" "$(q 5511 "SELECT convalidated FROM pg_constraint WHERE conname = 'customer_label_present'")" t
finished
guide="$(slowest)"
echo "seen: the slowest request of the app took $guide ms, $(cat "$W"/log.* | wc -l) transactions"
[ "$guide" -lt "$naive" ] || fail "the guide's way was no better: $guide ms, $naive ms"
refused "an empty label once the trigger is off" "BEGIN; ALTER TABLE customer DISABLE TRIGGER customer_label_follows; INSERT INTO customer (display_name) VALUES ('x'); COMMIT" "violates not-null"

echo "--- both versions, and the change of hands"
traffic 6 -f "$W/old.sql" -f "$W/both.sql"
finished
same "remaining and mismatches with both versions" "$(run 3)" "0|0"
q 5511 "UPDATE customer SET label = 'only label' WHERE id = 1"
same "before step 6 the old column wins over a version that writes only label" "$(q 5511 "SELECT label = display_name FROM customer WHERE id = 1")" t
traffic 6 -f "$W/both.sql"
sleep 1
try 6 || fail "step 6: $(cat "$W/try.log")"
finished
same "the version that writes both still agrees with itself" "$(run 3)" "0|0"
q 5511 "UPDATE customer SET label = 'only label' WHERE id = 1; INSERT INTO customer (label) VALUES ('no old name')"
same "after step 6 the new column is its own" "$(q 5511 "SELECT label FROM customer WHERE id = 1")" "only label"

echo "--- before 18"
fresh
run 1
run 2
q 5511 "CALL fill_customer_label(50000, 0)"
run 4a
if try 5a; then fail "step 5a went on without a checked rule"; fi
echo "ok: step 5a waits for step 5"
run 5
{ echo "SET client_min_messages = debug1;"; cat "$W/step5a.sql"; } | psql -X -qAt -v ON_ERROR_STOP=1 -d postgres >"$W/debug.txt" 2>&1
grep -q "sufficient to prove" "$W/debug.txt" || fail "SET NOT NULL read the whole table"
echo "ok: SET NOT NULL did not read the table"
same "required, and no helper left" "$(q 5511 "SELECT attnotnull, (SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND conrelid = 'customer'::regclass) FROM pg_attribute WHERE attrelid = 'customer'::regclass AND attname = 'label'")" "t|0"

try 5a || fail "step 5a a second time: $(cat "$W/try.log")"
echo "ok: step 5a can be run again"

look() { psql -X -qAt -v ON_ERROR_STOP=1 -d postgres -f "$W/look.sql"; }
stopped() { # step, then the shown rule: everything after a stop between adding and checking
  local add="$1" rule="$2" t
  echo "--- stopped halfway, step $add"
  fresh
  run 1
  run 2
  q 5511 "CALL fill_customer_label(50000, 0)"
  # One old row that breaks the rule, made as an import that switched the triggers off would.
  q 5511 "ALTER TABLE customer DISABLE TRIGGER customer_label_follows; UPDATE customer SET label = NULL WHERE id = 5"
  try "$add" || fail "step $add: $(cat "$W/try.log")"
  same "added, not checked" "$(look)" "$rule NOT VALID|f"
  # The connection breaks while step 5 waits for its turn.
  q 5511 "BEGIN; LOCK TABLE customer IN SHARE UPDATE EXCLUSIVE MODE; SELECT pg_sleep(3); COMMIT" >/dev/null &
  t=$!
  until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(3)%' AND wait_event = 'PgSleep'" 1
  try 5 & local five=$!
  until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%VALIDATE CONSTRAINT%' AND wait_event_type = 'Lock'" 1
  q 5511 "SET statement_timeout = '1s'; UPDATE customer SET label = 'x', phone = 3 WHERE id = 8" || fail "a write waited behind step 5"
  q 5511 "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%VALIDATE CONSTRAINT%' AND pid <> pg_backend_pid()" >/dev/null
  if wait "$five"; then fail "step 5 was not cut off"; fi
  wait "$t"
  same "after the cut" "$(look)" "$rule NOT VALID|f"
  try "$add" || fail "step $add again: $(cat "$W/try.log")"
  echo "ok: step $add again changes nothing and is no error"
  # A row that breaks the rule: stop at once, keep the rule.
  : >"$W/try.log"
  t=$SECONDS
  if try 5; then fail "step 5 let an empty label through"; fi
  grep -q "2350[24]\|23514" "$W/try.log" || fail "another error: $(cat "$W/try.log")"
  [ $((SECONDS - t)) -lt 2 ] || fail "it tried again although waiting can't help"
  same "after a violation" "$(look)" "$rule NOT VALID|f"
  refused "a new row without a label, meanwhile" "INSERT INTO customer (display_name) VALUES ('x')" "violates"
  same "step 3 counts the row" "$(run 3 | cut -d'|' -f1)" 1
  q 5511 "UPDATE customer SET label = display_name WHERE label IS DISTINCT FROM display_name; ALTER TABLE customer ENABLE TRIGGER customer_label_follows"
  for t in 1 2; do try 5 || fail "step 5 after the repair: $(cat "$W/try.log")"; done
  same "repaired, and step 5 run twice" "$(look)" "$rule|t"
  try "$add" || fail "step $add after the end: $(cat "$W/try.log")"
  same "step $add once more leaves it valid" "$(look)" "$rule|t"
  if [ "$add" = 4 ]; then
    try 5a || fail "step 5a on 18: $(cat "$W/try.log")"
    same "step 5a by mistake on this path takes nothing away" "$(look)" "$rule|t"
  else
    try 5a && try 5a || fail "step 5a: $(cat "$W/try.log")"
    same "required by the column, no helper left" "$(q 5511 "SELECT attnotnull FROM pg_attribute WHERE attrelid = 'customer'::regclass AND attname = 'label'")$(look)" t
  fi
  # A namesake with another meaning.
  q 5511 "ALTER TABLE customer ALTER COLUMN label DROP NOT NULL; ALTER TABLE customer DROP CONSTRAINT IF EXISTS customer_label_present; ALTER TABLE customer ADD CONSTRAINT customer_label_present CHECK (label <> 'root') NOT VALID"
  : >"$W/try.log"
  if try "$add"; then fail "a namesake passed as the rule"; fi
  grep -q "another rule" "$W/try.log" || fail "$(cat "$W/try.log")"
  echo "ok: a namesake with another meaning is refused"
}
stopped 4 "NOT NULL label"
stopped 4a "CHECK ((label IS NOT NULL))"

echo "--- what goes wrong without a step"
fresh
q 5511 "ALTER TABLE customer ADD COLUMN label text; ALTER TABLE customer ADD CONSTRAINT early NOT NULL label NOT VALID"
refused "changing the phone of a row not yet filled, with the constraint first" "UPDATE customer SET phone = 1 WHERE id = 1" "violates not-null"
q 5511 "ALTER TABLE customer DROP CONSTRAINT early"

file() { q 5511 "SELECT pg_relation_filenode('customer')"; }
f="$(file)"
q 5511 "ALTER TABLE customer ADD COLUMN plan text NOT NULL DEFAULT 'free'"
same "a constant default leaves the table file alone" "$(file)" "$f"
same "and old rows show it" "$(q 5511 "SELECT count(*) FROM customer WHERE plan IS DISTINCT FROM 'free'")" 0
q 5511 "ALTER TABLE customer ADD COLUMN key uuid DEFAULT gen_random_uuid()"
[ "$(file)" != "$f" ] || fail "the random default did not rewrite the table"
echo "ok: a default that differs by row writes the table anew"

# An edit in the middle: read and write back, or one statement.
q 5511 "UPDATE customer SET display_name = 'Ada' WHERE id = 1; UPDATE customer SET display_name = 'Bo' WHERE id = 2"
read_before="$(q 5511 "SELECT display_name FROM customer WHERE id = 1")"
q 5511 "UPDATE customer SET display_name = 'Ada Lane', label = 'Ada Lane' WHERE id = 1"
q 5511 "UPDATE customer SET label = '$read_before' WHERE id = 1"
same "read, then write back" "$(q 5511 "SELECT label FROM customer WHERE id = 1")" "Ada"
q 5511 "BEGIN; UPDATE customer SET display_name = 'Bo Hill', label = 'Bo Hill' WHERE id = 2; SELECT pg_sleep(2); COMMIT" >/dev/null &
edit=$!
until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%Bo Hill%' AND wait_event = 'PgSleep'" 1
q 5511 "UPDATE customer SET label = display_name WHERE id > 0 AND id <= 3 AND label IS DISTINCT FROM display_name"
wait "$edit"
same "one statement, which waited for the edit" "$(q 5511 "SELECT label FROM customer WHERE id = 2")" "Bo Hill"

# The queue: a long read, a change behind it, and an ordinary read behind that.
fresh
q 5511 "BEGIN; SELECT count(*) FROM customer; SELECT pg_sleep(6); COMMIT" >/dev/null &
long=$!
until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(6)%' AND wait_event = 'PgSleep'" 1
q 5511 "ALTER TABLE customer ADD COLUMN waits text" &
alter=$!
until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%waits text%' AND wait_event_type = 'Lock'" 1
if q 5511 "SET statement_timeout = '1s'; SELECT phone FROM customer WHERE id = 1" >/dev/null 2>&1; then fail "the read did not wait behind the change"; fi
echo "ok: an ordinary read waits behind a change that waits"
wait "$long" "$alter"
q 5511 "BEGIN; SELECT count(*) FROM customer; SELECT pg_sleep(6); COMMIT" >/dev/null &
long=$!
until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(6)%' AND wait_event = 'PgSleep'" 1
: >"$W/try.log"
try 1 &
tries=$!
until_is 5511 "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%label text%' AND wait_event_type = 'Lock'" 1
q 5511 "SET statement_timeout = '3s'; SELECT phone FROM customer WHERE id = 1" >/dev/null || fail "the read waited too long"
echo "ok: with step 1 the read gets through"
wait "$tries" || fail "step 1 never got its turn: $(cat "$W/try.log")"
grep -q "lock timeout" "$W/try.log" || fail "step 1 never had to give up, so this shows nothing"
wait "$long"
same "step 1 gave up, tried again and is done" "$(q 5511 "SELECT count(*) FROM pg_trigger WHERE tgname = 'customer_label_follows'")" 1
echo "all good"
