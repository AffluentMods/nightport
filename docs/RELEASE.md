# Releasing the desktop app (public edition)

How a public Nightport release is built for Windows, Linux and macOS, which steps are affluent's,
and where the files land. Every build here is the **public edition** (`NIGHTPORT_EDITION=public`,
see `edition.config.ts`); the scripts refuse a package that holds private code.

| Platform | Built on | Script | What it makes (in `out/release/`) | Signed by |
|---|---|---|---|---|
| Windows x64 | this PC | `scripts/release/build-windows.ps1` | `Nightport-<version>-Setup-x64.exe` (Inno Setup) | affluent: Azure Trusted Signing, through the script's hook |
| Linux x64 | WSL Ubuntu | `scripts/release/build-linux.sh` | `nightport_<version>_amd64.deb`, `Nightport-<version>-x86_64.AppImage` | not signed (see below) |
| macOS (universal) | the Mac mini | `scripts/release/build-mac.sh`, then `notarize-mac.sh` | `Nightport-<version>-mac-universal.dmg` | affluent: Developer ID, notarized by Apple |

Each file gets a `.sha256` beside it. `out/` is in `.gitignore`: no build output is ever
committed.

## Before any release

1. **Version:** set `version` in `package.json` (plain `x.y.z`). All three scripts read it from
   there; the Windows and Mac scripts also check that the packaged app reports the same version.
2. **License:** `LICENSE` at the repo root is the page the Windows installer shows. While it still
   says `PLACEHOLDER`, `build-windows.ps1` stops (unless given `-AllowPlaceholderLicense`, for test
   builds only) and the Linux and Mac scripts warn. Put the full GPL-3.0 text in it first
   (<https://www.gnu.org/licenses/gpl-3.0.txt>).
3. **Tests:** the usual suites pass on the commit being released, including the public edition's
   end-to-end tests (`docs/DECISIONS.md`, "The edition split").
4. Build every platform from **the same commit**.

## Windows

Needs Node and the repo's `node_modules`, and Inno Setup 6 (`ISCC.exe`; the script looks in the
usual install folders, or set `ISCC` to its path).

Unsigned (for testing):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release\build-windows.ps1
```

The script packages the public edition into `out\Nightport-win32-x64`, draws the wizard pictures
(`installer\generate_wizard_images.ps1`, from `assets\logo.png`; not kept in git), and compiles
`installer\nightport.iss`. `-SkipPackage` reuses an existing package.

The installer installs for the current user by default (no administrator prompt) into
`%LOCALAPPDATA%\Programs\Nightport`, with a Start menu shortcut, an optional desktop shortcut and
an uninstaller. Users can choose an install for everyone in Setup's first dialog, or with
`/ALLUSERS`. Uninstalling leaves the user's chats, settings and keys in place. The public
edition's Inno `AppId` is `{6E2C1B9A-4F7D-4C3E-9A51-2D8B7E0F3C64}`: never change it, or Windows
treats the next version as a different app.

### Signing (affluent)

Signing is off unless `NIGHTPORT_SIGNTOOL` is set to a sign command with `$f` where the file
goes. Then the script signs `Nightport.exe` before packing it, and ISCC signs Setup and its
uninstaller with the same command. With Azure Trusted Signing (the signtool and dlib from
Microsoft's Trusted Signing client tools, and a `metadata.json` naming the account and
certificate profile, all kept outside the repo):

```powershell
$env:NIGHTPORT_SIGNTOOL = '"<path>\signtool.exe" sign /v /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /dlib "<path>\Azure.CodeSigning.Dlib.dll" /dmdf "<path>\metadata.json" $f'
powershell -ExecutionPolicy Bypass -File scripts\release\build-windows.ps1
Remove-Item Env:NIGHTPORT_SIGNTOOL
```

Sign in for Trusted Signing first (for example `az login`). Then check:

```powershell
signtool verify /pa /v out\release\Nightport-<version>-Setup-x64.exe
```

## Linux (WSL)

Built in WSL Ubuntu from a clean clone on the Linux file system (not `/mnt/c`). Needs **Node 24
or later** with its npm (Ubuntu's own `nodejs` package is too old: with Node 22 the bundle loses
`node:sqlite` and the app starts without a database, so the script refuses it), and `dpkg`,
`fakeroot`, `curl`, plus `xvfb` for the start check. Node 24 from nodejs.org's Linux x64 tarball,
unpacked into the home folder and put first in `PATH`, is enough:

```bash
sudo apt install dpkg fakeroot curl xvfb
export PATH="$HOME/.local/node-v24/bin:$PATH"   # wherever Node 24 was unpacked
rm -rf ~/nightport-build
git clone -b <release branch or tag> <path to the repo>/.git ~/nightport-build
cd ~/nightport-build
scripts/release/build-linux.sh --check
```

On this PC the repo is reached from WSL under `/mnt/c/...`; clone its `.git` folder (a worktree's
own folder can't be cloned from WSL, its `.git` file holds a Windows path). Copy the results back
with `cp out/release/* /mnt/c/<somewhere>/`.

- The `.deb` is Electron Forge's deb maker (`forge.config.mts`). It installs into
  `/usr/lib/nightport`, with `nightport` on the `PATH` and a menu entry, and keeps Chromium's
  sandbox (its helper is installed setuid root).
- The AppImage is made by `appimagetool` from the same packaged app. The tool and its runtime are
  downloaded once into `~/.cache/nightport-release`, pinned to a release and its SHA-256.
  Chromium's sandbox can't use its setuid helper inside an AppImage; where the system also
  forbids unprivileged user namespaces (Ubuntu 24.04 and later, by AppArmor), the AppImage says so
  on its terminal and runs without the sandbox. The download page should point Ubuntu and Debian
  users to the `.deb`.
- `--check` starts both builds under xvfb with an empty `HOME`, waits for the app's start line
  with the version, lets it run 10 seconds more, and fails on any error the app logged.
- Neither file is signed. Signed packages come with an apt repository, later.

## macOS (the Mac mini)

Needs Xcode's command line tools, Node 24 or later with its npm (the script checks, for the same
`node:sqlite` reason as on Linux), and, once:

1. The **Developer ID Application** certificate and its key in the login keychain. Check with
   `security find-identity -v -p codesigning`.
2. A **notarytool keychain profile**, which keeps the app-specific password in the keychain:

   ```bash
   xcrun notarytool store-credentials nightport-notary --apple-id <apple id> --team-id <TEAMID>
   ```

Then, from a clean clone of the release commit:

```bash
export NIGHTPORT_MAC_IDENTITY="Developer ID Application: <name on the certificate> (<TEAMID>)"
scripts/release/build-mac.sh
NIGHTPORT_NOTARY_PROFILE=nightport-notary scripts/release/notarize-mac.sh out/release/Nightport-<version>-mac-universal.dmg
```

- `build-mac.sh` makes `assets/icon.icns` from `assets/logo.png` when the repo has none, packages
  the public edition (universal; `--arch arm64` or `--arch x64` for one), signs the app and every
  helper with the hardened runtime, a secure timestamp and `installer/mac/entitlements.plist`
  (JIT only), makes the dmg with an Applications link, and signs the dmg. `--unsigned` makes an
  ad hoc signed dmg for a local look, which can't be notarized.
- `notarize-mac.sh` submits the dmg and waits, prints Apple's log when it isn't accepted, staples
  the ticket, checks it with `stapler validate` and `spctl`, and writes the `.sha256` again.

Check on another Mac: open the dmg, drag Nightport to Applications, start it. Gatekeeper should
open it without a warning.

## Publishing (affluent)

These steps are affluent's alone, never a script's or a helper's:

1. **Signing**: Windows (Azure Trusted Signing) and macOS (Developer ID), above.
2. **Notarization**: macOS, above.
3. **Uploads to R2**: the files in each machine's `out/release/` and their `.sha256` files, into
   the downloads bucket under the version, for example with
   `npx wrangler r2 object put <bucket>/desktop/<version>/<file> --file out/release/<file>`.
4. **The in-app updater's `latest.json`** (ZestSSH's format, signed with the release key) once the
   updater lands (`electron/update/`). Not built yet.
5. **Publishing**: the downloads page and changelog on the website, and the GitHub release.

## Where the files land

| Machine | Folder | Files |
|---|---|---|
| this PC | `out\release\` in the checkout | `Nightport-<version>-Setup-x64.exe`, `.sha256` |
| WSL | `~/nightport-build/out/release/` | `nightport_<version>_amd64.deb`, `Nightport-<version>-x86_64.AppImage`, `.sha256` each |
| Mac mini | `out/release/` in the clone | `Nightport-<version>-mac-universal.dmg`, `.sha256` |

The unpacked apps stay beside them in `out/` (`Nightport-win32-x64`, `Nightport-linux-x64`,
`Nightport-darwin-universal`).
