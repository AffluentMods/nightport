<#
Builds the Windows installer for Nightport's public edition:
  out\release\Nightport-<version>-Setup-x64.exe and its .sha256

  1. packages the public edition (NIGHTPORT_EDITION=public electron-forge package) into
     out\Nightport-win32-x64, and checks that no private runtime package is inside it;
  2. draws the wizard pictures (installer\generate_wizard_images.ps1);
  3. runs Inno Setup's ISCC on installer\nightport.iss with the version from package.json.

Signing is off unless NIGHTPORT_SIGNTOOL is set to a sign command with $f where the file goes
(see docs/RELEASE.md). Then Nightport.exe is signed before it is packed, and Setup and its
uninstaller are signed by ISCC. This script never holds a key itself.

  powershell -ExecutionPolicy Bypass -File scripts\release\build-windows.ps1
    -SkipPackage             reuse out\Nightport-win32-x64 as it is
    -AllowPlaceholderLicense build a test installer while LICENSE is still the placeholder
#>
param(
    [switch]$SkipPackage,
    [switch]$AllowPlaceholderLicense
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$buildDir = Join-Path $repo 'out\Nightport-win32-x64'
$releaseDir = Join-Path $repo 'out\release'
Set-Location $repo

function Say([string]$text) { Write-Host "[$(Get-Date -Format HH:mm:ss)] $text" }

$version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "package.json has no plain x.y.z version: $version" }
Say "Nightport $version, public edition"

# The license page shows LICENSE. A release never ships the placeholder.
$license = Join-Path $repo 'LICENSE'
if (-not (Test-Path $license)) { throw 'LICENSE is missing at the repo root.' }
$licenseText = Get-Content $license -Raw
if ($licenseText -match 'PLACEHOLDER' -or $licenseText -notmatch 'GNU GENERAL PUBLIC LICENSE') {
    if (-not $AllowPlaceholderLicense) {
        throw 'LICENSE is still the placeholder. Put the full GPL-3.0 text in it, or pass -AllowPlaceholderLicense for a test build.'
    }
    Write-Warning 'LICENSE is the placeholder: this installer is for testing only.'
}

$iscc = $env:ISCC
if (-not $iscc) {
    $iscc = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $iscc -or -not (Test-Path $iscc)) { throw 'ISCC.exe (Inno Setup 6) not found. Install it, or set ISCC to its path.' }

if (-not $SkipPackage) {
    Say 'Packaging the public edition'
    $env:NIGHTPORT_EDITION = 'public'
    $env:NIGHTPORT_OFFICIAL = '1'
    try {
        & npx electron-forge package --platform win32 --arch x64
        if ($LASTEXITCODE -ne 0) { throw "electron-forge package failed ($LASTEXITCODE)" }
    } finally {
        Remove-Item Env:NIGHTPORT_EDITION -ErrorAction SilentlyContinue
        Remove-Item Env:NIGHTPORT_OFFICIAL -ErrorAction SilentlyContinue
    }
}
$exe = Join-Path $buildDir 'Nightport.exe'
if (-not (Test-Path $exe)) { throw "No packaged app at $buildDir" }

$exeVersion = (Get-Item $exe).VersionInfo.ProductVersion
if ($exeVersion -ne $version) { throw "The packaged app is $exeVersion, package.json says $version. Package again." }

# Only the private edition ships the Claude Agent SDK and private code, or names the SDK in its
# package.json; the public one never does.
$asar = Join-Path $buildDir 'resources\app.asar'
$listing = & node -e "const a = require('@electron/asar'); for (const f of a.listPackage(process.argv[1])) console.log(f); console.log(a.extractFile(process.argv[1], 'package.json').toString())" $asar
if ($LASTEXITCODE -ne 0) { throw 'Could not list app.asar' }
$private = $listing | Where-Object { $_ -match 'claude-agent-sdk|[\\/]private[\\/]' }
if ($private) { throw "This is not the public edition; app.asar holds: $($private | Select-Object -First 3)" }

Say 'Drawing the wizard pictures'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'installer\generate_wizard_images.ps1')
if ($LASTEXITCODE -ne 0) { throw 'generate_wizard_images.ps1 failed' }

New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$isccArgs = @('/Qp', "/DAppVersion=$version", "/O$releaseDir")

$signCmd = $env:NIGHTPORT_SIGNTOOL
if ($signCmd) {
    if ($signCmd -notmatch '\$f') { throw 'NIGHTPORT_SIGNTOOL must contain $f where the file to sign goes.' }
    Say 'Signing Nightport.exe'
    & cmd.exe /d /s /c ($signCmd.Replace('$f', "`"$exe`""))
    if ($LASTEXITCODE -ne 0) { throw "Signing Nightport.exe failed ($LASTEXITCODE)" }
    $isccArgs += @('/DSIGN', "/Snightportsign=$signCmd")
} else {
    Say 'NIGHTPORT_SIGNTOOL is not set: building unsigned'
}

Say 'Running ISCC'
& $iscc @isccArgs (Join-Path $repo 'installer\nightport.iss')
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }

$setup = Join-Path $releaseDir "Nightport-$version-Setup-x64.exe"
if (-not (Test-Path $setup)) { throw "ISCC made no $setup" }
$hash = (Get-FileHash -Algorithm SHA256 $setup).Hash.ToLower()
# A plain line feed, or `sha256sum -c` looks for a file name that ends in a carriage return.
[IO.File]::WriteAllText("$setup.sha256", "$hash  $(Split-Path -Leaf $setup)`n")
$mb = [math]::Round((Get-Item $setup).Length / 1MB, 1)
Say "Done: $setup ($mb MB, sha256 $hash)"
