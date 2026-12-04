"""Builds Nightport's icons from the logo art.

assets/logo-source.jpg is the logo as drawn: a lighthouse, the harbor and the skyline on a
periwinkle tile, on a dark backdrop, with a dark band under the water. This cuts the scene out,
carries the water down to make the tile square, rounds its corners and writes:

  assets/logo.png   1024 px, the master (transparent corners)
  assets/icon.png   512 px, for the window and the packager
  assets/icon.ico   16 to 256 px, for Windows and the installer

Below 48 px the full scene turns to mush, so the .ico's 16, 24 and 32 px images are the simple
mark (assets/mark.svg), rendered to assets/mark-<size>.png by scripts/render-mark.mjs.

Run: node scripts/render-mark.mjs && python scripts/make-icon.py   (needs Pillow)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'assets'

# The tile in the 2048 px source: where the scene starts, and the last row of water.
X0, Y0, X1 = 256, 256, 1792
WATER_END = 1540
SIDE = X1 - X0
# Corner radius as a share of the side, and the margin around the tile, as Windows icons have.
RADIUS = 0.2
MARGIN = 0.03


def scene() -> Image.Image:
    src = Image.open(ASSETS / 'logo-source.jpg').convert('RGB')
    if src.size != (2048, 2048):
        raise SystemExit(f'Expected a 2048 px source, got {src.size}')
    top = src.crop((X0, Y0, X1, WATER_END))
    tile = Image.new('RGB', (SIDE, SIDE))
    tile.paste(top, (0, 0))
    # Deep water below: the water's own color at the bottom of the art, darkening a little more.
    start = top.crop((0, top.height - 24, SIDE, top.height - 8)).resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
    end = tuple(round(c * 0.62) for c in start)
    draw = ImageDraw.Draw(tile)
    rows = SIDE - top.height
    for i in range(rows):
        t = i / max(1, rows - 1)
        draw.line([(0, top.height + i), (SIDE, top.height + i)], fill=tuple(round(a + (b - a) * t) for a, b in zip(start, end)))
    # Soften the seam between the art and the extension.
    seam = tile.crop((0, top.height - 12, SIDE, top.height + 12)).filter(ImageFilter.GaussianBlur(4))
    tile.paste(seam, (0, top.height - 12))
    return tile


def rounded(tile: Image.Image, size: int) -> Image.Image:
    """The tile at `size` px with rounded corners and a transparent margin."""
    inner = round(size * (1 - 2 * MARGIN))
    art = tile.resize((inner, inner), Image.Resampling.LANCZOS)
    # Antialiased mask: drawn at 4x and scaled down.
    big = inner * 4
    mask = Image.new('L', (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=round(big * RADIUS), fill=255)
    mask = mask.resize((inner, inner), Image.Resampling.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    pad = (size - inner) // 2
    out.paste(art, (pad, pad), mask)
    return out


def small(master: Image.Image, size: int) -> Image.Image:
    """A small size, sharpened a little so the lighthouse and windows still read."""
    img = master.resize((size, size), Image.Resampling.LANCZOS)
    if size <= 64:
        img = img.filter(ImageFilter.UnsharpMask(radius=0.8, percent=90, threshold=0))
    return img


def main() -> None:
    tile = scene()
    master = rounded(tile, 1024)
    master.save(ASSETS / 'logo.png', optimize=True)
    small(master, 512).save(ASSETS / 'icon.png', optimize=True)
    sizes = [256, 128, 64, 48, 32, 24, 16]
    images = [
        Image.open(ASSETS / f'mark-{s}.png').convert('RGBA') if s <= 32 else small(master, s) for s in sizes
    ]
    images[0].save(ASSETS / 'icon.ico', sizes=[(s, s) for s in sizes], append_images=images[1:])
    print('wrote', ', '.join(p.name for p in (ASSETS / 'logo.png', ASSETS / 'icon.png', ASSETS / 'icon.ico')))


if __name__ == '__main__':
    main()
