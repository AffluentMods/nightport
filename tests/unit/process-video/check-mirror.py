"""Measure the red reflection in both takes of mirror.py. Requires Pillow."""
import sys
from pathlib import Path
from PIL import Image

for take in (1, 2):
    for engine in ("CYCLES", "BLENDER_EEVEE", "PLANE"):
        with Image.open(Path(sys.argv[1]) / f"{engine}-{take}.png") as im:
            assert im.size == (480, 320)
            rgb = im.convert("RGB")
            assert min(rgb.getpixel((120, 70))) > 210
            patch = rgb.crop((250, 120, 295, 200))
            red = sum(r > max(g, b) + 65 for r, g, b in zip(*[band.tobytes() for band in patch.split()])) / 3600
            print(engine, take, red)
            assert (red > .95 if engine != "BLENDER_EEVEE" else red < .05)
