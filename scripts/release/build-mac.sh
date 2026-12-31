#!/usr/bin/env bash
# Builds Nightport's public edition for macOS, on a Mac:
#   out/release/Nightport-<version>-mac-<arch>.dmg   (and .sha256)
#
#   1. packages the public edition with Electron Forge (universal by default: Apple silicon and
#      Intel in one app), with an icon made from assets/logo.png;
#   2. signs the app and every helper inside it with the Developer ID identity, hardened runtime,
#      a secure timestamp and installer/mac/entitlements.plist;
#   3. makes a dmg (the app beside an Applications link) and signs the dmg.
# Notarizing and stapling come after, in notarize-mac.sh.
#
#   NIGHTPORT_MAC_IDENTITY="Developer ID Application: <Company> (<TEAMID>)" scripts/release/build-mac.sh
#
# Options:
#   --arch universal|arm64|x64   what to build (default universal)
#   --unsigned                   no identity: an ad hoc signed dmg for a local look only (it can't
#                                be notarized, and Gatekeeper refuses it on other Macs)
# Environment:
#   NIGHTPORT_MAC_IDENTITY   the signing identity's full name, or its SHA-1 hash, as
#                            `security find-identity -v -p codesigning` lists it (required unless
#                            --unsigned). The key stays in the login keychain; this script never
#                            reads or prints it.
#   NIGHTPORT_MAC_KEYCHAIN   optional: the keychain that holds the identity
set -euo pipefail

ARCH=universal
SIGNED=1
while [ $# -gt 0 ]; do
  case "$1" in
    --arch) ARCH="${2:-}"; shift 2 ;;
    --arch=*) ARCH="${1#--arch=}"; shift ;;
    --unsigned) SIGNED=0; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
case "$ARCH" in universal|arm64|x64) ;; *) echo "--arch must be universal, arm64 or x64" >&2; exit 2 ;; esac

say() { echo "[$(date +%H:%M:%S)] $*"; }
fail() { say "FAILED: $*"; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "this runs on a Mac"
for tool in node npm xcrun codesign security hdiutil sips iconutil ditto shasum; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO"

IDENTITY="${NIGHTPORT_MAC_IDENTITY:-}"
if [ "$SIGNED" = 1 ]; then
  [ -n "$IDENTITY" ] || fail "set NIGHTPORT_MAC_IDENTITY to the Developer ID Application identity (or pass --unsigned)"
  security find-identity -v -p codesigning ${NIGHTPORT_MAC_KEYCHAIN:+"$NIGHTPORT_MAC_KEYCHAIN"} | grep -F "$IDENTITY" >/dev/null \
    || fail "no valid code signing identity matches NIGHTPORT_MAC_IDENTITY in the keychain"
fi

# Node 24 or later: the bundler keeps node:sqlite out of the bundle only where Node lists it as a
# built-in module (Node 22 doesn't, and the app then has no database).
node -e 'process.exit(require("node:module").builtinModules.includes("node:sqlite") ? 0 : 1)' || fail "node $(node -v) does not list node:sqlite as a built-in module; use Node 24 or later"

VERSION="$(node -p "require('./package.json').version")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "package.json has no plain x.y.z version: $VERSION"
say "Nightport $VERSION, public edition, macOS $ARCH"

[ -s LICENSE ] || fail "missing LICENSE in the release source"
if grep -q PLACEHOLDER LICENSE || ! grep -q 'GNU GENERAL PUBLIC LICENSE' LICENSE; then
  fail "expected the GPL license in the release source"
fi

# The app icon (forge.config.mts asks for assets/icon; on a Mac that is assets/icon.icns). Made here
# from logo.png when the repo has none, and removed again afterwards.
MADE_ICNS=0
cleanup() { [ "$MADE_ICNS" = 1 ] && rm -f "$REPO/assets/icon.icns"; rm -rf "$REPO/out/mac-icon"; }
trap cleanup EXIT
if [ ! -f assets/icon.icns ]; then
  say "Making assets/icon.icns from assets/logo.png"
  ICONSET="$REPO/out/mac-icon/icon.iconset"
  rm -rf "$REPO/out/mac-icon"; mkdir -p "$ICONSET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" assets/logo.png --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    sips -z "$double" "$double" assets/logo.png --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o assets/icon.icns
  MADE_ICNS=1
fi

say "npm ci"
npm ci --no-audit --no-fund

say "Packaging"
rm -rf "out/Nightport-darwin-$ARCH"
NIGHTPORT_EDITION=public NIGHTPORT_OFFICIAL=1 npx electron-forge package --platform darwin --arch "$ARCH"
APP="$REPO/out/Nightport-darwin-$ARCH/Nightport.app"
[ -d "$APP" ] || fail "no packaged app at $APP"

PLIST_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
[ "$PLIST_VERSION" = "$VERSION" ] || fail "the app says $PLIST_VERSION, package.json says $VERSION"

cmp -s LICENSE "$APP/Contents/Resources/LICENSE" || fail "the packaged license differs from LICENSE"

# Only the private edition ships the Claude Agent SDK and private code, or names the SDK in its
# package.json; the public one never does.
if node -e "const a = require('@electron/asar'); for (const f of a.listPackage(process.argv[1])) console.log(f); console.log(a.extractFile(process.argv[1], 'package.json').toString())" \
  "$APP/Contents/Resources/app.asar" | grep -E 'claude-agent-sdk|/private/'; then
  fail "this is not the public edition"
fi

# Electron's and Chromium's licences lie beside the app, and only the app goes into the dmg. Before the
# signing: nothing in the app may change after it.
for f in LICENSE LICENSES.chromium.html; do
  [ -f "$REPO/out/Nightport-darwin-$ARCH/$f" ] || fail "Electron's $f is not beside the packaged app"
done
cp "$REPO/out/Nightport-darwin-$ARCH/LICENSE" "$APP/Contents/Resources/LICENSE.electron.txt"
cp "$REPO/out/Nightport-darwin-$ARCH/LICENSES.chromium.html" "$APP/Contents/Resources/"

ENTITLEMENTS="$REPO/installer/mac/entitlements.plist"
if [ "$SIGNED" = 1 ]; then
  say "Signing the app (hardened runtime)"
  # @electron/osx-sign signs from the inside out: frameworks, helpers, then the app. Every file gets
  # the hardened runtime and Nightport's own entitlements.
  APP="$APP" IDENTITY="$IDENTITY" ENTITLEMENTS="$ENTITLEMENTS" KEYCHAIN="${NIGHTPORT_MAC_KEYCHAIN:-}" \
    node --input-type=module -e "
      import { sign } from '@electron/osx-sign';
      await sign({
        app: process.env.APP,
        identity: process.env.IDENTITY,
        platform: 'darwin',
        type: 'distribution',
        keychain: process.env.KEYCHAIN || undefined,
        optionsForFile: () => ({ hardenedRuntime: true, entitlements: process.env.ENTITLEMENTS }),
      });
    "
  codesign --verify --deep --strict --verbose=2 "$APP"
  # Read all diagnostics before matching. With pipefail an early grep -q
  # can close the pipe and make a successful codesign exit with SIGPIPE.
  slices="$ARCH"
  if [ "$ARCH" = universal ]; then slices="arm64 x86_64"; fi
  for slice in $slices; do
    details="$(codesign -d --verbose=3 --arch "$slice" "$APP" 2>&1)" || fail "cannot inspect $slice signature"
    grep -E '^(Authority|TeamIdentifier|Runtime Version|Timestamp|CodeDirectory )' <<<"$details" || true
    grep -Eq '^CodeDirectory .*flags=.*[(,]runtime[,)]' <<<"$details" || fail "the $slice app has no hardened runtime"
  done
else
  say "Unsigned build: signing ad hoc"
  codesign --force --deep --sign - "$APP"
fi

say "Making the dmg"
mkdir -p out/release
DMG="$REPO/out/release/Nightport-$VERSION-mac-$ARCH.dmg"
STAGE="$REPO/out/dmg-stage"
rm -rf "$STAGE" "$DMG" "$DMG.sha256"
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/Nightport.app"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Nightport $VERSION" -srcfolder "$STAGE" -fs HFS+ -format ULFO -ov "$DMG" >/dev/null
rm -rf "$STAGE"

if [ "$SIGNED" = 1 ]; then
  say "Signing the dmg"
  codesign --sign "$IDENTITY" --timestamp ${NIGHTPORT_MAC_KEYCHAIN:+--keychain "$NIGHTPORT_MAC_KEYCHAIN"} "$DMG"
  codesign --verify --strict --verbose=2 "$DMG"
fi

(cd "$(dirname "$DMG")" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")
say "Done: $DMG ($(du -h "$DMG" | cut -f1))"
if [ "$SIGNED" = 1 ]; then
  say "Next: NIGHTPORT_NOTARY_PROFILE=<profile> scripts/release/notarize-mac.sh \"$DMG\""
fi
