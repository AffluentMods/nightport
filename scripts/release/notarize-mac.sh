#!/usr/bin/env bash
# Notarizes a signed Nightport dmg with Apple and staples the ticket to it, on the Mac mini:
#
#   NIGHTPORT_NOTARY_PROFILE=<profile> scripts/release/notarize-mac.sh out/release/Nightport-<version>-mac-universal.dmg
#
# NIGHTPORT_NOTARY_PROFILE names a notarytool keychain profile, made once with
#   xcrun notarytool store-credentials <profile> --apple-id <apple id> --team-id <TEAMID>
# (it asks for an app-specific password and keeps it in the keychain). This script only passes the
# profile's name; it never sees the password.
#
# Steps: submit and wait, print Apple's log when it is not accepted, staple the dmg, check the
# staple and Gatekeeper's verdict, and write the dmg's .sha256 again (stapling changes the file).
set -euo pipefail

say() { echo "[$(date +%H:%M:%S)] $*"; }
fail() { say "FAILED: $*"; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "this runs on a Mac"
[ $# -eq 1 ] || { echo "usage: NIGHTPORT_NOTARY_PROFILE=<profile> $0 <dmg>" >&2; exit 2; }
DMG="$1"
[ -f "$DMG" ] || fail "no file at $DMG"
case "$DMG" in *.dmg) ;; *) fail "$DMG is not a dmg" ;; esac
PROFILE="${NIGHTPORT_NOTARY_PROFILE:-}"
[ -n "$PROFILE" ] || fail "set NIGHTPORT_NOTARY_PROFILE to a notarytool keychain profile name"
for tool in xcrun codesign spctl plutil shasum; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done

codesign --verify --strict "$DMG" || fail "the dmg is not signed; build it with build-mac.sh and NIGHTPORT_MAC_IDENTITY"

say "Submitting $(basename "$DMG") to Apple's notary service (this waits for the verdict)"
RESULT="$(mktemp)"
trap 'rm -f "$RESULT"' EXIT
xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait --output-format plist > "$RESULT" \
  || { cat "$RESULT" >&2; fail "notarytool submit failed"; }
ID="$(plutil -extract id raw -o - "$RESULT")"
STATUS="$(plutil -extract status raw -o - "$RESULT")"
say "Submission $ID: $STATUS"
if [ "$STATUS" != Accepted ]; then
  xcrun notarytool log "$ID" --keychain-profile "$PROFILE" || true
  fail "Apple did not accept the dmg ($STATUS)"
fi

say "Stapling"
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"

(cd "$(dirname "$DMG")" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")
say "Done: $DMG is notarized and stapled"
cat "$DMG.sha256"
