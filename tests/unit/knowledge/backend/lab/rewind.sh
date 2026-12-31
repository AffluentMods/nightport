#!/usr/bin/env bash
# backend/backups/rewind-to-a-minute, with a real PostgreSQL 18:  bash rewind.sh
source "$(dirname "$0")/common.sh"
mkdir "$W/archive"
new "$W/live"
cat >> "$W/live/postgresql.conf" <<CONF
wal_level = replica
archive_mode = on
archive_timeout = 60s
archive_command = 'test ! -f $W/archive/%f && cp %p $W/archive/%f'
CONF
start "$W/live" 5501
q 5501 "CREATE TABLE price (id int PRIMARY KEY, cents int); INSERT INTO price SELECT i, i * 100 FROM generate_series(1, 1000) i"
"$PGBIN/pg_basebackup" -h "$W" -p 5501 -U lab -D "$W/base" -X none --no-sync 2>/dev/null
"$PGBIN/pg_verifybackup" -n "$W/base" >/dev/null && echo "ok: the base backup's files are whole"
q 5501 "INSERT INTO price VALUES (1001, 7)"
sleep 1
before="$(q 5501 "SELECT now()")"
sleep 1
q 5501 "UPDATE price SET cents = 0"
q 5501 "INSERT INTO price VALUES (1002, 8)"
last="$(q 5501 "SELECT pg_walfile_name(pg_current_wal_lsn())")"
q 5501 "SELECT pg_switch_wal()" >/dev/null
until_is 5501 "SELECT last_archived_wal >= '$last' FROM pg_stat_archiver" t
same "failures of the archive" "$(q 5501 "SELECT failed_count FROM pg_stat_archiver")" 0
echo "ok: a file of the archive has $(stat -c %s "$W/archive/$last") bytes, although it was switched early"

restore() { # name port target
  cp -a "$W/base" "$W/$1"
  cat >> "$W/$1/postgresql.conf" <<CONF
archive_mode = off
restore_command = 'cp $W/archive/%f %p'
recovery_target_time = '$3'
CONF
  touch "$W/$1/recovery.signal"
  start "$W/$1" "$2"
}
restore back 5502 "$before"
until_is 5502 "SELECT pg_get_wal_replay_pause_state()" paused
same "prices of 0 at the target" "$(q 5502 "SELECT count(*) FROM price WHERE cents = 0")" 0
same "rows at the target" "$(q 5502 "SELECT count(*) FROM price")" 1001
q 5502 "UPDATE price SET cents = 1" 2>/dev/null && fail "it can be written while paused"
q 5502 "SELECT pg_wal_replay_resume()" >/dev/null
until_is 5502 "SELECT pg_is_in_recovery()" f
q 5502 "CHECKPOINT"
same "timeline of new log files" "$(q 5502 "SELECT left(pg_walfile_name(pg_current_wal_lsn()), 8)")" 00000002
same "the live server still has its later row" "$(q 5501 "SELECT cents FROM price WHERE id = 1002")" 8

# With a hole in the archive the target can't be reached, and the server says so instead of starting with less.
first="$(sed -n 's/^START WAL LOCATION.*file \([0-9A-F]*\)).*/\1/p' "$W/base/backup_label")"
mv "$W/archive/$last" "$W/$last.away"
cp -a "$W/base" "$W/hole"
cat >> "$W/hole/postgresql.conf" <<CONF
archive_mode = off
restore_command = 'cp $W/archive/%f %p'
recovery_target_time = '$before'
CONF
touch "$W/hole/recovery.signal"
"$PGBIN/pg_ctl" -D "$W/hole" -l "$W/hole.log" -w -o "-c listen_addresses= -k $W -p 5503" start >/dev/null 2>&1 || true
for _ in $(seq 50); do grep -q 'ended before configured recovery target' "$W/hole.log" && break; sleep 0.2; done
grep -q 'ended before configured recovery target' "$W/hole.log" || { tail "$W/hole.log"; fail "the hole went unnoticed"; }
echo "ok: with $last missing (the base backup began at $first) recovery stops with an error"
echo "all good"
