# Releasing the desktop app (public edition)

How a public Nightport release is built for Windows, Linux and macOS, which steps the
maintainer does by hand, and where the files land. Every build here is the **public edition** (`NIGHTPORT_EDITION=public`,
see `edition.config.ts`); the scripts refuse a package that holds private code.

| Platform | Built on | Script | What it makes (in `out/release/`) | Signed by |
|---|---|---|---|---|
| Windows x64 | a Windows PC | `scripts/release/build-windows.ps1` | `Nightport-<version>-Setup-x64.exe` (Inno Setup) | the maintainer: Certum SimplySign, through the script's hook |
| Linux x64 | Ubuntu (WSL works) | `scripts/release/build-linux.sh` | `nightport_<version>_amd64.deb`, `Nightport-<version>-x86_64.AppImage` | not signed (see below) |
| macOS (universal) | a Mac | `scripts/release/build-mac.sh`, then `notarize-mac.sh` | `Nightport-<version>-mac-universal.dmg` | the maintainer: Developer ID, notarized by Apple |

Each file gets a `.sha256` beside it. `out/` is in `.gitignore`: no build output is ever
committed.

## Before any release

Every public update, including a hotfix or a later platform rollout, includes the [Discord changelog](#discord-changelog). Track it separately from the website and updater.

1. **Version:** set `version` in `package.json` (plain `x.y.z`). All three scripts read it from
   there; the Windows and Mac scripts also check that the packaged app reports the same version.
2. **License:** `LICENSE` at the repo root (GPL-3.0) goes into every package; Setup shows no licence page. What
   others made is in `THIRD_PARTY_NOTICES.md`: add to it when something new comes in.
3. **Tests:** the usual suites pass on the commit being released, including the public edition's
   end-to-end tests (`tests/e2e/public-edition.spec.ts`), and the phone app against the packaged app
   (`tests/e2e/phone-app.spec.ts`, with `NIGHTPORT_FLUTTER` set to flutter's path; skipped without).
4. Build every platform from **the same commit**.

## Windows

Needs Node and the repo's `node_modules`, and Inno Setup 6 (`ISCC.exe`; the script looks in the
usual install folders, or set `ISCC` to its path).

Unsigned (for testing):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release\build-windows.ps1
```

The script packages the public edition into `out\Nightport-win32-x64`, draws the wizard pictures
(`installer\generate_wizard_images.ps1`, the harbor behind Setup's pages; not kept in git), and compiles
`installer\nightport.iss`. `-SkipPackage` reuses an existing package.

The installer installs for the current user by default (no administrator prompt) into
`%LOCALAPPDATA%\Programs\Nightport`, with a Start menu shortcut, an optional desktop shortcut and
an uninstaller. Users can choose an install for everyone in Setup's first dialog, or with
`/ALLUSERS`. Uninstalling asks once whether to delete the settings, chats, keys and
sign-ins on this PC too; No is the default, and a silent uninstall keeps them. The public
edition's Inno `AppId` is `{6E2C1B9A-4F7D-4C3E-9A51-2D8B7E0F3C64}`: never change it, or Windows
treats the next version as a different app.

### Signing the next Windows release (1.8)

Use Affluent Labs LLC's Certum SimplySign cloud certificate for every public release.
The current certificate expires 2027-12-31 at 07:13:17 UTC. Confirm the thumbprint
again on renewal. Keep portal links, credentials and OTPs out of the repository.
SimplySign Desktop is installed on the release PC. Confirm the session is connected
before each build and reconnect interactively if needed. The public
certificate alone cannot sign. If disconnected, stop the release and reconnect.
Unsigned test installers, including the initial local 1.7.5 build, must stay private.

Run from the repository root in a fresh PowerShell window with the Windows SDK installed.

~~~powershell
$ErrorActionPreference = 'Stop'
$id = 'DA7B940934A31AE0EBC89702872FD5F09CF1E6F3'
$cert = Get-Item "Cert:\CurrentUser\My\$id"
if (!$cert.HasPrivateKey -or $cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -le (Get-Date)) {
    throw 'Check SimplySign Desktop connection and certificate validity.'
}
$sdk = "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.0.26100.0\x64"
$tool = Join-Path $sdk 'signtool.exe'
if (!(Test-Path $tool)) { throw 'Missing Windows SDK SignTool' }
$env:Path = "$sdk;$env:Path"
$env:NIGHTPORT_SIGNTOOL = 'signtool.exe sign /sha1 ' + $id + ' /fd SHA256 /tr http://time.certum.pl /td SHA256 $f'
try {
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release\build-windows.ps1
    if ($LASTEXITCODE) { throw 'Signed build failed' }
} finally { Remove-Item Env:NIGHTPORT_SIGNTOOL }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
function Assert-NightportSignature([string]$file) {
    & $tool verify /pa /v $file
    if ($LASTEXITCODE) { throw "Verification failed for $file" }
    $sig = Get-AuthenticodeSignature -LiteralPath $file
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $id -or !$sig.TimeStamperCertificate) {
        throw "Check signer and timestamp for $file"
    }
}
Assert-NightportSignature 'out\Nightport-win32-x64\Nightport.exe'
Assert-NightportSignature "out\release\Nightport-$version-Setup-x64.exe"
~~~

Test the signed installer in a clean Windows profile. For a default per-user
install, run the following with the verification function, SDK path and certificate
thumbprint from above. Adjust the directory if Setup used a different destination.
Only prepare the separately signed updater manifest after these checks pass.

~~~powershell
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Nightport'
Assert-NightportSignature (Join-Path $installDir 'Nightport.exe')
$uninstallers = @(Get-ChildItem -LiteralPath $installDir -Filter 'unins*.exe' -File)
if ($uninstallers.Count -ne 1) { throw 'Expected one uninstaller in the clean test install' }
Assert-NightportSignature $uninstallers[0].FullName
~~~

## Linux (WSL)

Built in WSL Ubuntu from a clean clone on the Linux file system (not `/mnt/c`). Needs **Node 24
or later** with its npm (Ubuntu's own `nodejs` package is too old: with Node 22 the bundle loses
`node:sqlite` and the app starts without a database, so the script refuses it), and `dpkg`,
`fakeroot`, `curl`, plus `xvfb` for the start check. Node 24 from nodejs.org's Linux x64 tarball,
unpacked into the home folder and put first in `PATH`, is enough:

```bash
sudo apt install build-essential python3 dpkg fakeroot curl xvfb
export PATH="$HOME/.local/node-v24/bin:$PATH"   # wherever Node 24 was unpacked
rm -rf ~/nightport-build
git clone -b <release branch or tag> <path to the repo>/.git ~/nightport-build
cd ~/nightport-build
scripts/release/build-linux.sh --check
```

In WSL, a repo on the Windows side is reached under `/mnt/c/...`; clone its `.git` folder (a worktree's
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

## macOS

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
  (JIT, and the microphone for voice), makes the dmg with an Applications link, and signs the dmg. `--unsigned` makes an
  ad hoc signed dmg for a local look, which can't be notarized.
- `notarize-mac.sh` submits the dmg and waits, prints Apple's log when it isn't accepted, staples
  the ticket, checks it with `stapler validate` and `spctl`, and writes the `.sha256` again.

Check on another Mac: open the dmg, drag Nightport to Applications, start it. Gatekeeper should
open it without a warning.

## Publishing

The maintainer does these by hand:

1. **Signing**: Windows (Certum SimplySign) and macOS (Developer ID), above.
2. **Notarization**: macOS, above.
3. **Uploads to R2**: the files in each machine's `out/release/`, copied to `site/downloads/` and sent
   to the downloads bucket with `npm run upload -- <file> [file...]` in `site/`.
4. **The in-app updater's `latest.json`** (`electron/update/`), made and signed with the release key by
   `scripts/release/sign-manifest.mjs`, checked with its `--check`, and uploaded last: it is what makes
   a version the current one.
5. **Publishing**: the downloads page and changelog on the website, then the source on GitHub. There
   are no GitHub releases: the installers are only on the website.
6. **Discord changelog**. Follow the steps below and record the queue ID or verified post URL in the release handoff.

## Discord changelog

For each public update, verify the live downloads and store availability, then queue the
release notes for the Nightport changelog forum. Check for an existing draft or thread first.
Keep the version and wording aligned with the app and website. Confirm the posted link after
owner approval. The private maintainer checkout has the detailed checklist in `ops/RELEASE.md`.

## Where the files land

| Machine | Folder | Files |
|---|---|---|
| the Windows PC | `out\release\` in the checkout | `Nightport-<version>-Setup-x64.exe`, `.sha256` |
| Linux | `~/nightport-build/out/release/` | `nightport_<version>_amd64.deb`, `Nightport-<version>-x86_64.AppImage`, `.sha256` each |
| the Mac | `out/release/` in the clone | `Nightport-<version>-mac-universal.dmg`, `.sha256` |

The unpacked apps stay beside them in `out/` (`Nightport-win32-x64`, `Nightport-linux-x64`,
`Nightport-darwin-universal`).
