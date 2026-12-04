# Draws the two pictures Inno Setup's modern wizard shows, from assets\logo.png:
#   images\wizard_image.bmp        410x785 (164:314 at 2.5x, for high DPI): the band on the
#                                  left of the Welcome and Finished pages
#   images\wizard_small_image.bmp  140x140: the mark at the top right of the inner pages
#
# Plain and dark, like the app: a flat background in the app's page color, the icon, the name
# and the company. No version number, so the pictures never go stale; the wizard's title bar and
# Finished page carry the version. The pictures are made at build time (build-windows.ps1) and are
# not kept in git.
#
# Run:  powershell -ExecutionPolicy Bypass -File installer\generate_wizard_images.ps1

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$here = Split-Path -Parent $PSCommandPath
$repo = Split-Path -Parent $here
$iconPng = Join-Path $repo 'assets\logo.png'
$outDir = Join-Path $here 'images'
$outBig = Join-Path $outDir 'wizard_image.bmp'
$outSmall = Join-Path $outDir 'wizard_small_image.bmp'

if (-not (Test-Path $iconPng)) { throw "The icon is missing: $iconPng" }
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

# The app's dark theme (src/styles.css), as sRGB.
$cPage = [System.Drawing.Color]::FromArgb(255, 25, 25, 25)     # --color-page
$cChrome = [System.Drawing.Color]::FromArgb(255, 31, 31, 31)   # --color-chrome
$cBorder = [System.Drawing.Color]::FromArgb(255, 48, 48, 48)   # --color-border-subtle
$cText = [System.Drawing.Color]::FromArgb(255, 240, 240, 240)  # --color-text
$cText2 = [System.Drawing.Color]::FromArgb(255, 163, 163, 163) # --color-text-2
$cText3 = [System.Drawing.Color]::FromArgb(255, 143, 143, 143) # --color-text-3

function Set-Quality($g) {
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
}

function New-UiFont([single]$size, [string]$family, [System.Drawing.FontStyle]$style) {
    try { return New-Object System.Drawing.Font($family, $size, $style, [System.Drawing.GraphicsUnit]::Pixel) }
    catch { return New-Object System.Drawing.Font('Segoe UI', $size, $style, [System.Drawing.GraphicsUnit]::Pixel) }
}

$source = [System.Drawing.Image]::FromFile($iconPng)
try {
    # The band: 410 x 785.
    $W = 410; $H = 785
    $big = New-Object System.Drawing.Bitmap $W, $H
    $g = [System.Drawing.Graphics]::FromImage($big)
    try {
        Set-Quality $g
        $g.Clear($cPage)
        # A hairline on the right edge, where the band meets the page.
        $edge = New-Object System.Drawing.Pen $cBorder, 2
        $g.DrawLine($edge, $W - 1, 0, $W - 1, $H)
        $edge.Dispose()

        $iconSize = 144
        $iconX = [int](($W - $iconSize) / 2)
        $iconY = 214
        $g.DrawImage($source, $iconX, $iconY, $iconSize, $iconSize)

        $center = New-Object System.Drawing.StringFormat
        $center.Alignment = [System.Drawing.StringAlignment]::Center

        $nameFont = New-UiFont 40 'Segoe UI Semibold' ([System.Drawing.FontStyle]::Regular)
        $nameBrush = New-Object System.Drawing.SolidBrush $cText
        $g.DrawString('Nightport', $nameFont, $nameBrush, (New-Object System.Drawing.RectangleF 0, 392, $W, 56), $center)
        $nameBrush.Dispose(); $nameFont.Dispose()

        $lineFont = New-UiFont 17 'Segoe UI' ([System.Drawing.FontStyle]::Regular)
        $lineBrush = New-Object System.Drawing.SolidBrush $cText2
        $g.DrawString('Every model in one window', $lineFont, $lineBrush, (New-Object System.Drawing.RectangleF 0, 452, $W, 28), $center)
        $lineBrush.Dispose(); $lineFont.Dispose()

        $footFont = New-UiFont 14 'Segoe UI' ([System.Drawing.FontStyle]::Regular)
        $footBrush = New-Object System.Drawing.SolidBrush $cText3
        $g.DrawString('Affluent Labs', $footFont, $footBrush, (New-Object System.Drawing.RectangleF 0, ($H - 60), $W, 22), $center)
        $footBrush.Dispose(); $footFont.Dispose()
        $center.Dispose()
    } finally { $g.Dispose() }
    $big.Save($outBig, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $big.Dispose()
    Write-Host "Wrote $outBig (410x785)"

    # The header mark: 140 x 140, on the wizard's own dark header.
    $S = 140
    $small = New-Object System.Drawing.Bitmap $S, $S
    $g2 = [System.Drawing.Graphics]::FromImage($small)
    try {
        Set-Quality $g2
        $g2.Clear($cChrome)
        $isz = 112
        $ix = [int](($S - $isz) / 2)
        $g2.DrawImage($source, $ix, $ix, $isz, $isz)
    } finally { $g2.Dispose() }
    $small.Save($outSmall, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $small.Dispose()
    Write-Host "Wrote $outSmall (140x140)"
} finally {
    $source.Dispose()
}
