#!/usr/bin/env bash
# Formats, type-checks and runs everything here with the Luau tools given as the first argument (a folder).
set -u
cd "$(dirname "$0")"
T="$1"
bad=0
"$T/stylua.exe" --check modules tests adapters || bad=1
"$T/luau-lsp.exe" analyze --definitions="$T/globalTypes.d.luau" --settings="$T/lsp-settings.json" \
	modules/*.luau tests/*.luau adapters/*.luau 2>&1 | grep -v 'INFO\|^\s*$' && bad=1
for f in tests/*.test.luau; do
	"$T/luau.exe" "$f" || { echo "FAILED $f"; bad=1; }
done
exit $bad
