#!/usr/bin/env bash
# Builds Nightport's public edition for Linux (x64), in WSL Ubuntu or any Debian or Ubuntu:
#   out/release/nightport_<version>_amd64.deb          Electron Forge's deb maker
#   out/release/Nightport-<version>-x86_64.AppImage    appimagetool, from Forge's packaged app
# each with a .sha256 beside it.
#
# Run it from a clean clone on the Linux file system (not /mnt/c: npm and the packager are slow
# there, and file modes get lost), for example:
#   git clone -b <branch> <repo> ~/nightport-build && cd ~/nightport-build
#   scripts/release/build-linux.sh --check
#
#   --check   afterwards, start each build under xvfb with a throwaway HOME and wait until it
#             writes its start line with the version (needs xvfb-run)
#
# Needs: Node 24 or later with its npm, gcc, make and python3 (the terminal's native part), dpkg and
# fakeroot (the deb), curl and sha256sum, and xvfb
# for --check. On Ubuntu: sudo apt install build-essential python3 dpkg fakeroot curl xvfb, and Node 24 from nodejs.org.
# The AppImage tools are downloaded once into ~/.cache/nightport-release, pinned to a release
# and its SHA-256 (from GitHub's own release digests); a changed file stops the build.
set -euo pipefail

CHECK=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { echo "[$(date +%H:%M:%S)] $*"; }
fail() { say "FAILED: $*"; exit 1; }

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO"
case "$REPO" in /mnt/*) fail "run this from a clone on the Linux file system, not $REPO" ;; esac

APPIMAGETOOL_VERSION=1.9.1
APPIMAGETOOL_SHA256=ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0
RUNTIME_VERSION=20251108
RUNTIME_SHA256=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
TOOLS="${NIGHTPORT_RELEASE_CACHE:-$HOME/.cache/nightport-release}"

for tool in node npm g++ make python3 dpkg-deb fakeroot curl sha256sum; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done
[ "$CHECK" = 0 ] || command -v xvfb-run >/dev/null || fail "xvfb-run is not installed (needed for --check)"
[ "$(uname -m)" = x86_64 ] || fail "this builds x64 only, on an x64 machine"
# Node 24 or later: the bundler keeps node:sqlite out of the bundle only where Node lists it as a
# built-in module (Node 22 doesn't, and the app then has no database). Electron Forge needs npm
# 10.9 or later. Ubuntu's own node and npm are older: use a Node 24 from nodejs.org.
at_least() { node -e 'const h=process.argv[1].split(".").map(Number),w=process.argv[2].split(".").map(Number);process.exit(h[0]>w[0]||(h[0]===w[0]&&h[1]>=w[1])?0:1)' "$1" "$2"; }
at_least "$(node -p process.versions.node)" 24.0 || fail "node $(node -p process.versions.node) is too old; 24 or later"
node -e 'process.exit(require("node:module").builtinModules.includes("node:sqlite") ? 0 : 1)' || fail "this node does not list node:sqlite as a built-in module; use Node 24 or later"
at_least "$(npm --version)" 10.9 || fail "npm $(npm --version) is too old for Electron Forge; 10.9 or later"

VERSION="$(node -p "require('./package.json').version")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "package.json has no plain x.y.z version: $VERSION"
say "Nightport $VERSION, public edition"

if grep -q PLACEHOLDER LICENSE 2>/dev/null || ! grep -q 'GNU GENERAL PUBLIC LICENSE' LICENSE 2>/dev/null; then
  say "WARNING: LICENSE is still the placeholder; these builds are for testing only"
fi

# A download pinned to its SHA-256: kept when it matches, fetched when missing, never trusted otherwise.
fetch() { # url file sha256
  local url="$1" file="$2" want="$3"
  if [ ! -f "$file" ] || [ "$(sha256sum "$file" | cut -d' ' -f1)" != "$want" ]; then
    rm -f "$file"
    curl -fsSL --retry 3 -o "$file.part" "$url"
    [ "$(sha256sum "$file.part" | cut -d' ' -f1)" = "$want" ] || { rm -f "$file.part"; fail "$url does not match its pinned SHA-256"; }
    mv "$file.part" "$file"
  fi
}
mkdir -p "$TOOLS"
APPIMAGETOOL="$TOOLS/appimagetool-$APPIMAGETOOL_VERSION-x86_64.AppImage"
RUNTIME="$TOOLS/runtime-$RUNTIME_VERSION-x86_64"
fetch "https://github.com/AppImage/appimagetool/releases/download/$APPIMAGETOOL_VERSION/appimagetool-x86_64.AppImage" "$APPIMAGETOOL" "$APPIMAGETOOL_SHA256"
fetch "https://github.com/AppImage/type2-runtime/releases/download/$RUNTIME_VERSION/runtime-x86_64" "$RUNTIME" "$RUNTIME_SHA256"
chmod +x "$APPIMAGETOOL"

say "npm ci"
npm ci --no-audit --no-fund

# The terminal's native part, compiled again so that it runs on older systems than this one.
say "Compiling node-pty for older systems"
CXXFLAGS="-include $REPO/scripts/release/node-pty-old-glibc.h" npm rebuild node-pty --foreground-scripts >/dev/null
PTY="node_modules/node-pty/build/Release/pty.node"
[ -f "$PTY" ] || fail "node-pty was not compiled"
NEEDS="$(grep -aoE 'GLIBC_2\.[0-9]+' "$PTY" | sort -uV | tail -1)"
[ "$(printf '%s\n' "$NEEDS" GLIBC_2.35 | sort -V | tail -1)" = GLIBC_2.35 ] || fail "node-pty needs $NEEDS; Ubuntu 22.04 has 2.35 (scripts/release/node-pty-old-glibc.h)"
say "node-pty needs $NEEDS"

say "Packaging and making the .deb"
rm -rf out/Nightport-linux-x64 out/make/deb
NIGHTPORT_EDITION=public NIGHTPORT_OFFICIAL=1 npx electron-forge make --platform linux --arch x64 --targets @electron-forge/maker-deb

APP="$REPO/out/Nightport-linux-x64"
[ -x "$APP/Nightport" ] || fail "no packaged app in $APP"
DEB_BUILT="$(find out/make/deb -name "nightport_${VERSION}_amd64.deb" | head -1)"
[ -n "$DEB_BUILT" ] || fail "the deb maker made no nightport_${VERSION}_amd64.deb"

# Only the private edition ships the Claude Agent SDK and private code, or names the SDK in its
# package.json; the public one never does.
if node -e "const a = require('@electron/asar'); for (const f of a.listPackage(process.argv[1])) console.log(f); console.log(a.extractFile(process.argv[1], 'package.json').toString())" \
  "$APP/resources/app.asar" | grep -E 'claude-agent-sdk|/private/'; then
  fail "this is not the public edition"
fi

say "Making the AppImage"
APPDIR="$REPO/out/appimage/Nightport.AppDir"
rm -rf "$REPO/out/appimage"
mkdir -p "$APPDIR/usr/lib/nightport" "$APPDIR/usr/share/icons/hicolor/512x512/apps"
cp -a "$APP/." "$APPDIR/usr/lib/nightport/"
cp assets/icon.png "$APPDIR/nightport.png"
cp assets/icon.png "$APPDIR/usr/share/icons/hicolor/512x512/apps/nightport.png"
ln -s nightport.png "$APPDIR/.DirIcon"
cat > "$APPDIR/nightport.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Nightport
GenericName=AI chat
Comment=Every model in one window
Exec=Nightport %U
Icon=nightport
Terminal=false
Categories=Development;Utility;
StartupWMClass=nightport
X-AppImage-Version=$VERSION
EOF
# Chromium's sandbox needs unprivileged user namespaces in an AppImage: its setuid helper cannot be
# setuid inside the AppImage's mount. Where the system forbids them (Ubuntu 24.04 and later do, by
# AppArmor, for programs without a profile), Nightport says so and runs without the sandbox. The
# .deb keeps the sandbox everywhere.
cat > "$APPDIR/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
restricted=0
[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] && restricted=1
[ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = 0 ] && restricted=1
[ "$(cat /proc/sys/user/max_user_namespaces 2>/dev/null)" = 0 ] && restricted=1
if [ "$restricted" = 1 ]; then
  echo "Nightport: this system blocks the sandbox inside AppImages, so Nightport runs without it. The .deb package keeps it." >&2
  exec "$HERE/usr/lib/nightport/Nightport" --no-sandbox "$@"
fi
exec "$HERE/usr/lib/nightport/Nightport" "$@"
EOF
chmod 755 "$APPDIR/AppRun"

mkdir -p out/release
APPIMAGE="out/release/Nightport-$VERSION-x86_64.AppImage"
DEB="out/release/nightport_${VERSION}_amd64.deb"
rm -f "$APPIMAGE" "$DEB"
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGETOOL" --no-appstream --runtime-file "$RUNTIME" "$APPDIR" "$APPIMAGE"
chmod 755 "$APPIMAGE"
cp "$DEB_BUILT" "$DEB"
for f in "$DEB" "$APPIMAGE"; do
  (cd "$(dirname "$f")" && sha256sum "$(basename "$f")" > "$(basename "$f").sha256")
done

if [ "$CHECK" = 1 ]; then
  # Starts a build with an empty HOME, waits for its start line (electron/main.ts: app_start), lets
  # it run 10 seconds more (database, window), and fails on any error it logged meanwhile.
  check_start() { # name command...
    local name="$1"; shift
    local home; home="$(mktemp -d)"
    say "Starting the $name"
    # Its own process group, so the app, its helpers and xvfb all stop together afterwards.
    HOME="$home" XDG_CONFIG_HOME="$home/.config" setsid timeout 60 xvfb-run -a "$@" >"$home/run.log" 2>&1 &
    local pid=$! log="$home/.config/Nightport/logs/main.log" line=""
    for _ in $(seq 1 45); do
      line="$(grep -m1 '"event":"app_start"' "$log" 2>/dev/null || true)"
      [ -n "$line" ] && break
      sleep 1
    done
    [ -n "$line" ] && sleep 10
    kill -TERM -- "-$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    if [ -z "$line" ]; then
      tail -20 "$home/run.log" >&2 || true
      rm -rf "$home"
      fail "the $name did not start"
    fi
    say "$name started: $line"
    echo "$line" | grep -q "\"version\":\"$VERSION\"" || { rm -rf "$home"; fail "the $name reports another version"; }
    local errors; errors="$(grep '"level":"error"' "$log" || true)"
    if [ -n "$errors" ]; then
      echo "$errors" >&2
      rm -rf "$home"
      fail "the $name logged errors at start"
    fi
    say "$name ran 10 seconds with no error logged"
    rm -rf "$home"
  }
  check_start AppImage env APPIMAGE_EXTRACT_AND_RUN=1 "$REPO/$APPIMAGE"
  DEBROOT="$(mktemp -d)"
  dpkg-deb -x "$DEB" "$DEBROOT"
  check_start ".deb's app" "$DEBROOT/usr/lib/nightport/Nightport"
  rm -rf "$DEBROOT"
fi

say "Done:"
ls -l "$DEB" "$APPIMAGE"
cat "$DEB.sha256" "$APPIMAGE.sha256"
