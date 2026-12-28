# Draws the picture behind Setup's window: the harbor at night from Nightport's own logo, the city
# lit on the right, the lighthouse on the left, and a dark, quiet sky above for the words.
#
#   images\wizard_back_<width>.png   one per Windows scaling, so it is sharp at each (the sizes are
#                                    Inno Setup's own, for WizardBackImageFile)
#
# No words and no version in it, so it never goes stale. The pictures are made at build time
# (build-windows.ps1) and are not kept in git.
#
# Run:  powershell -ExecutionPolicy Bypass -File installer\generate_wizard_images.ps1

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path (Split-Path -Parent $PSCommandPath) 'images'
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

function Color([string]$hex, [int]$alpha = 255) {
    [System.Drawing.Color]::FromArgb($alpha, [System.Drawing.ColorTranslator]::FromHtml($hex))
}
function Brush([string]$hex, [int]$alpha = 255) { New-Object System.Drawing.SolidBrush (Color $hex $alpha) }
function P([single]$x, [single]$y) { New-Object System.Drawing.PointF $x, $y }

function Add-Fill($g, [string]$hex, $points, [int]$alpha = 255) {
    $b = Brush $hex $alpha
    $g.FillPolygon($b, [System.Drawing.PointF[]]$points)
    $b.Dispose()
}
function Add-Box($g, [string]$hex, [single]$x, [single]$y, [single]$w, [single]$h, [int]$alpha = 255) {
    $b = Brush $hex $alpha
    $g.FillRectangle($b, $x, $y, $w, $h)
    $b.Dispose()
}
function Add-Shade($g, [single]$top, [single]$bottom, $stops) {
    # A vertical gradient over the whole width. A pixel more each way, or its edge repeats a line.
    $r = New-Object System.Drawing.RectangleF -2, ($top - 1), 600, ($bottom - $top + 2)
    $b = New-Object System.Drawing.Drawing2D.LinearGradientBrush $r, (Color '#000000'), (Color '#000000'), 90
    $blend = New-Object System.Drawing.Drawing2D.ColorBlend $stops.Count
    $blend.Colors = [System.Drawing.Color[]]($stops | ForEach-Object { Color $_[1] })
    $blend.Positions = [single[]]($stops | ForEach-Object { $_[0] })
    $b.InterpolationColors = $blend
    $g.FillRectangle($b, -1, $top, 598, ($bottom - $top))
    $b.Dispose()
}
function Add-Tower($g, [single]$x, [single]$top, [single]$w, [string]$face, [string]$cap, $windows) {
    # Wider at the foot, as in the logo.
    Add-Fill $g $face @((P $x $top), (P ($x + $w) $top), (P ($x + $w + 3) 342), (P ($x - 3) 342))
    Add-Box $g $cap ($x - 0.5) $top ($w + 1) 5
    foreach ($at in $windows) { Add-Box $g '#ffb357' ($x + $at[0]) ($top + $at[1]) 5 7 }
}

# Drawn on a page of 596 by 432, Setup's window at 100%.
function New-Harbor([int]$W, [int]$H) {
    $bmp = New-Object System.Drawing.Bitmap $W, $H
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.ScaleTransform($W / 596.0, $H / 432.0)

        # The sky stays as dark as the app's own page behind the words, and lightens only near the water.
        Add-Shade $g 0 342 @(@(0.0, '#0b0c10'), @(0.52, '#10131f'), @(0.78, '#232b55'), @(1.0, '#4b57a8'))
        # Stars, few and faint.
        foreach ($s in @(@(318, 34, 1.4), @(372, 82, 1.0), @(441, 28, 1.1), @(556, 60, 1.4), @(402, 142, 1.0), @(296, 120, 0.9), @(503, 118, 1.0), @(566, 156, 0.9))) {
            $b = Brush '#c3caff' 150
            $g.FillEllipse($b, [single]$s[0], [single]$s[1], [single]$s[2], [single]$s[2])
            $b.Dispose()
        }
        # The moon: the outer edge one way round, the inner one back.
        $moon = New-Object System.Drawing.Drawing2D.GraphicsPath
        $moon.AddArc(488, 44, 38, 38, 20.22, 240.97)
        $moon.AddArc(501, 37, 34, 34, -144.90, -148.79)
        $moon.CloseFigure()
        $b = Brush '#a9b4ff'
        $g.FillPath($b, $moon)
        $b.Dispose(); $moon.Dispose()

        # The city.
        Add-Box $g '#2f3874' 352 300 40 42
        Add-Box $g '#2f3874' 470 262 126 80
        Add-Tower $g 368 268 34 '#5a68c9' '#8a97ee' @(@(7, 14), @(21, 14), @(21, 30))
        Add-Fill $g '#8a97ee' @((P 428 214), (P 456 204), (P 459 286), (P 425 286))
        Add-Fill $g '#6d7be0' @((P 448 207), (P 456 204), (P 459 286), (P 449 286))
        Add-Tower $g 420 284 44 '#5a68c9' '#6d7be0' @(@(9, 14), @(24, 14), @(9, 31))
        Add-Tower $g 484 226 40 '#6472d8' '#8a97ee' @(@(9, 16), @(24, 16), @(24, 33), @(9, 53), @(24, 72))
        Add-Tower $g 546 272 36 '#4d5ab4' '#6d7be0' @(@(8, 15), @(22, 33))

        # The water, dark again under Setup's buttons.
        Add-Shade $g 342 432 @(@(0.0, '#262e5c'), @(0.35, '#171b33'), @(1.0, '#0d0f18'))
        foreach ($s in @(@(486, 352, 44), @(474, 361, 58), @(490, 370, 36))) {
            $b = Brush '#8a97ee' 60
            $g.FillEllipse($b, [single]$s[0], [single]$s[1], [single]$s[2], 4.5)
            $b.Dispose()
        }
        Add-Box $g '#0a0b0f' 346 340 250 6

        # The lighthouse on its rock, and its light.
        $beam = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.RectangleF 64, 240, 240, 60), (Color '#ffb357' 190), (Color '#ffb357' 0), 0
        $g.FillPolygon($beam, [System.Drawing.PointF[]]@((P 66 271), (P 303 249), (P 303 291), (P 66 275)))
        $beam.Dispose()
        $rock = New-Object System.Drawing.Drawing2D.GraphicsPath
        $rock.AddBezier((P -4 316), (P 20 308), (P 30 316), (P 46 324))
        $rock.AddBezier((P 46 324), (P 84 320), (P 92 334), (P 118 348))
        $rock.AddLine((P 118 348), (P -4 348))
        $b = Brush '#08090c'
        $g.FillPath($b, $rock)
        $b.Dispose(); $rock.Dispose()
        Add-Fill $g '#08090c' @((P 50 282), (P 66 282), (P 70 328), (P 46 328))
        Add-Box $g '#08090c' 46.5 278 23 5
        Add-Box $g '#08090c' 50 264 16 15
        Add-Box $g '#ffc067' 52.5 267 11 10
        Add-Fill $g '#08090c' @((P 58 255), (P 69 265), (P 47 265))
    } finally { $g.Dispose() }
    return $bmp
}

Get-ChildItem $outDir -Filter 'wizard_*' | Remove-Item -Force -Confirm:$false
foreach ($size in @(@(596, 432), @(796, 576), @(994, 720), @(1193, 864), @(1272, 922), @(1630, 1148))) {
    $bmp = New-Harbor $size[0] $size[1]
    $out = Join-Path $outDir "wizard_back_$($size[0]).png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Wrote $out ($($size[0])x$($size[1]))"
}
