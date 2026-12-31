#!/usr/bin/env bash
# backend/backups/files-and-rows-together: the shell lines of the guide, taken from the pack, on a real PostgreSQL 18 while
# an app uploads and deletes. Then which moment a base backup holds.   bash rows-then-files.sh
# PACK: the JSON file with the guide. LAB_COMMON: common.sh, when it isn't beside this file.
HERE="$(cd "$(dirname "$0")" && pwd)"
source "${LAB_COMMON:-$HERE/common.sh}"
PACK="${PACK:-$HERE/../../../../../electron/knowledge/packs/backend-advanced.json}"
command -v node >/dev/null && command -v rsync >/dev/null || fail "needs node and rsync"
node -e '
  const fs = require("fs");
  const [, pack, out] = process.argv;
  const { body } = JSON.parse(fs.readFileSync(pack, "utf8")).find((e) => e.id === "backend/backups/files-and-rows-together");
  fs.writeFileSync(`${out}/both.sh`, /^```sh\n([\s\S]*?)^```$/m.exec(body)[1]);
' "$PACK" "$W"
new "$W/db"
start "$W/db" 5521
export PGHOST="$W" PGPORT=5521 PGUSER=lab PATH="$PGBIN:$PATH"
q 5521 "CREATE DATABASE app"
sql() { psql -X -qAt -v ON_ERROR_STOP=1 -d "${2:-app}" -c "$1"; }
sql "CREATE TABLE upload (id bigint PRIMARY KEY, file text NOT NULL); CREATE TABLE ballast AS SELECT n, repeat(md5(n::text), 20) AS t FROM generate_series(1, 60000) n"
mkdir "$W/uploads" "$W/backup"

# The app: the file first, then the row. It deletes rows too, and leaves their files (the sweep comes weeks later).
app() {
  local n=0 name
  while [ ! -e "$W/stop" ]; do
    n=$((n + 1))
    echo "upload $n" >"$W/new"
    name="$(sha256sum "$W/new" | cut -d' ' -f1)"
    mv "$W/new" "$W/uploads/$name"
    echo "INSERT INTO upload VALUES ($n, '$name');"
    [ $((n % 5)) != 0 ] || echo "DELETE FROM upload WHERE id = $((n - 3));"
  done | psql -X -qAt -v ON_ERROR_STOP=1 -d app
}
app &
writer=$!
missing() { # database, folder: rows whose file is not there or is another
  local lost=0 f
  while read -r f; do [ -f "$2/$f" ] && [ "$(sha256sum "$2/$f" | cut -d' ' -f1)" = "$f" ] || lost=$((lost + 1)); done < <(sql "SELECT file FROM upload" "$1")
  echo "$lost"
}
sleep 1
for i in 1 2 3 4 5; do bash "$W/both.sh" app "$W/uploads" "$W/backup" "night$i"; done
for i in 1 5; do
  sql "CREATE DATABASE back$i" postgres
  pg_restore -d "back$i" "$W/backup/night$i.dump"
  rows="$(sql "SELECT count(*) FROM upload" "back$i")"
  [ "$rows" -gt 20 ] || fail "only $rows rows"
  same "backup $i of 5, taken while the app wrote: missing of $rows" "$(missing "back$i" "$W/backup/files")" 0
done
[ -z "$(ls "$W/backup" | grep part || true)" ] || fail "a .part is left"

# The same name again, with a row whose file is gone. The good backup stays, byte for byte.
sum="$(sha256sum "$W/backup/night5.dump")"
gone="$(echo gone | sha256sum | cut -d' ' -f1)"
sql "INSERT INTO upload VALUES (-9, '$gone')"
if bash "$W/both.sh" app "$W/uploads" "$W/backup" night5 2>"$W/err"; then fail "a taken name was used again"; fi
grep -q "there already" "$W/err" || fail "$(cat "$W/err")"
same "the good backup after a second run with its name" "$(sha256sum "$W/backup/night5.dump")" "$sum"
kept() { find "$W/backup" -name 'night6.incomplete-*.dump' | wc -l; }
if bash "$W/both.sh" app "$W/uploads" "$W/backup" night6 2>"$W/err"; then fail "a gap passed"; fi
grep -q "$gone" "$W/err" || fail "it doesn't say which file: $(cat "$W/err")"
[ ! -e "$W/backup/night6.dump" ] || fail "a backup with a gap has a good name"
same "backups with a gap, kept apart" "$(kept)" 1
pg_restore --list "$(find "$W/backup" -name 'night6.incomplete-*.dump')" >/dev/null || fail "the one kept can't be read"
# A spoilt upload is no better than none.
echo other >"$W/uploads/$gone"
if bash "$W/both.sh" app "$W/uploads" "$W/backup" night7 2>/dev/null; then fail "a spoilt file passed"; fi
rm "$W/uploads/$gone" "$W/backup/files/$gone"
echo gone >"$W/new2" && mv "$W/new2" "$W/uploads/$gone"
bash "$W/both.sh" app "$W/uploads" "$W/backup" night6 || fail "the name of an unfinished backup is not free"
echo "ok: mended, the same name works"
# Two runs with one name at once: one wins, the other is told.
bash "$W/both.sh" app "$W/uploads" "$W/backup" race 2>/dev/null & one=$!
bash "$W/both.sh" app "$W/uploads" "$W/backup" race 2>/dev/null & two=$!
won=0
if wait "$one"; then won=$((won + 1)); fi
if wait "$two"; then won=$((won + 1)); fi
same "two runs with one name, successes" "$won" 1
pg_restore --list "$W/backup/race.dump" >/dev/null || fail "the winner can't be read"
# No upload yet is fine. A database without the table isn't.
sql "CREATE DATABASE empty" postgres
sql "CREATE TABLE upload (id bigint PRIMARY KEY, file text NOT NULL)" empty
bash "$W/both.sh" empty "$W/uploads" "$W/backup" empty || fail "no rows yet"
if bash "$W/both.sh" postgres "$W/uploads" "$W/backup" notable 2>/dev/null; then fail "a dump without the table passed"; fi
[ ! -e "$W/backup/notable.dump" ] || fail "a dump without the table has a good name"
[ -z "$(ls "$W/backup" | grep '\.part' || true)" ] || fail "a .part is left"
echo "ok: an empty table passes, a missing one doesn't"

# The wrong order, for comparison.
mkdir "$W/wrong"
rsync -a "$W/uploads/" "$W/wrong/"
sleep 1
pg_dump --format=custom --file="$W/wrong.dump" app
sql "CREATE DATABASE wrong" postgres
pg_restore -d wrong "$W/wrong.dump"
lost="$(missing wrong "$W/wrong")"
[ "$lost" -gt 0 ] || fail "the wrong order lost nothing, so this shows nothing"
echo "ok: files first, rows second: $lost rows without a file"

# A dump that can't be made leaves the last good one alone and no new name.
if bash "$W/both.sh" nosuch "$W/uploads" "$W/backup" night9 2>/dev/null; then fail "a dump of nothing passed"; fi
[ ! -e "$W/backup/night9.dump" ] && [ -e "$W/backup/night5.dump" ] || fail "names after a failed dump"
echo "ok: a failed dump gets no good name"

# A base backup, slowed down: rows and files made while it runs.
mkdir "$W/early" "$W/late"
sql "INSERT INTO upload VALUES (-1, 'before')"
pg_basebackup -D "$W/base" -c fast -X stream --max-rate=20M &
base=$!
until_is 5521 "SELECT count(*) FROM pg_stat_progress_basebackup WHERE phase = 'streaming database files'" 1
rsync -a "$W/uploads/" "$W/early/"
begin="$(sql "SELECT max(id) FROM upload")"
wait "$base"
rsync -a "$W/uploads/" "$W/late/"
touch "$W/stop"
wait "$writer"
start "$W/base" 5522
end="$("$PGBIN/psql" -X -qAt -p 5522 -d app -c "SELECT max(id) FROM upload")"
[ "$end" -gt "$begin" ] || fail "the base backup ends at $end, not after $begin"
echo "ok: the base backup holds rows made while it ran: up to $end, and $begin when it was under way"
"$PGBIN/psql" -X -qAt -p 5522 -d app -c "DELETE FROM upload WHERE id < 0"
export PGPORT=5522
early="$(missing app "$W/early")"
[ "$early" -gt 0 ] || fail "files copied during the base backup were enough, so this shows nothing"
echo "ok: with the files copied while it ran, $early rows have no file"
same "with the files copied after it ended" "$(missing app "$W/late")" 0
echo "all good"
