#!/usr/bin/env bash
# Builds the last commit twice, in two folders with different names, and compares the files. Run it in the repository.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for name in one "two with spaces"; do
	git clone --quiet . "$work/$name"
	(cd "$work/$name" && rojo build default.project.json -o "$work/$name.rbxl" >/dev/null)
done
cmp "$work/one.rbxl" "$work/two with spaces.rbxl"
echo "same place twice: $(sha256sum "$work/one.rbxl" | cut -c1-16) from $(git rev-parse --short HEAD)"
