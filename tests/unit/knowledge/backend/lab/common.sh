# For the other scripts here: a folder of its own that is removed at the end, and servers that only listen on a socket
# inside it. Nothing outside that folder is touched. PGBIN: where the programs of PostgreSQL 18 are.
set -euo pipefail
PGBIN="${PGBIN:-/usr/lib/postgresql/18/bin}"
W="$(mktemp -d /tmp/guide-lab.XXXXXX)"
end() {
  for d in "$W"/*/; do
    if [ -f "$d/postmaster.pid" ]; then "$PGBIN/pg_ctl" -D "$d" -m immediate stop >/dev/null 2>&1 || true; fi
  done
  rm -rf "$W"
}
trap end EXIT
fail() { echo "FAILED: $*" >&2; exit 1; }
same() { [ "$2" = "$3" ] || fail "$1: '$2', expected '$3'"; echo "ok: $1 ($2)"; }
start() { "$PGBIN/pg_ctl" -D "$1" -l "$1.log" -w -o "-c listen_addresses= -k $W -p $2" start >/dev/null || { tail -20 "$1.log" >&2; fail "start $1"; }; }
stop() { "$PGBIN/pg_ctl" -D "$1" -m "${2:-fast}" -w stop >/dev/null; }
q() { "$PGBIN/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$W" -p "$1" -U lab -d postgres -c "$2"; }
until_is() { for _ in $(seq 100); do [ "$(q "$1" "$2" 2>/dev/null || true)" = "$3" ] && return; sleep 0.2; done; fail "waited for: $2"; }
new() { "$PGBIN/initdb" -D "$1" -U lab -A trust --no-sync >/dev/null; }
