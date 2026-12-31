#!/usr/bin/env bash
# backend/backups/keep-thin-and-undeletable, with a real restic:  RESTIC=/path/to/restic bash thin.sh
source "$(dirname "$0")/common.sh"
RESTIC="${RESTIC:-restic}"
export RESTIC_REPOSITORY="$W/repo" RESTIC_PASSWORD=only-for-this-test RESTIC_CACHE_DIR="$W/cache"
"$RESTIC" init >/dev/null
mkdir "$W/data" "$W/empty"
echo real > "$W/data/file"
at() { date -u -d "$1" '+%Y-%m-%d %H:%M:%S'; }
export TZ=UTC
monday="$(date -u -d "$(date -u +%F) -$(($(date -u +%u) - 1)) days" +%F)"
# A real copy on each day of the three full weeks before this one, and one empty, later copy in each of those weeks.
for d in $(seq 1 21); do "$RESTIC" backup --host s --tag real --time "$(at "$monday 12:00 -$d days")" "$W/data" >/dev/null; done
for w in 0 1 2; do "$RESTIC" backup --host s --tag fake --time "$(at "$monday 23:30 -$((w * 7 + 1)) days")" "$W/empty" >/dev/null; done
left() { "$RESTIC" snapshots --json --tag "$1" | grep -o '"short_id"' | wc -l; }
same "real copies" "$(left real)" 21
same "planted copies" "$(left fake)" 3
cp -a "$W/repo" "$W/second"
"$RESTIC" forget --group-by host --keep-weekly 3 >/dev/null
same "real copies left by 'the last 3 weekly ones'" "$(left real)" 0
export RESTIC_REPOSITORY="$W/second"
"$RESTIC" forget --group-by host --keep-within-daily 14d --keep-within-weekly 2m >/dev/null
n="$(left real)"
[ "$n" -ge 9 ] || fail "windows left only $n real copies"
echo "ok: real copies left by windows of 14 days daily and 2 months weekly ($n)"
"$RESTIC" check --read-data >/dev/null && echo "ok: all stored data can be read"
echo "all good"
