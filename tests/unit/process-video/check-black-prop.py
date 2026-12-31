"""Check a 360x450 Lanczos reduction of the two Blender exports with FFmpeg."""

import subprocess
import sys
from pathlib import Path
from statistics import median

results = []
for name in ("Before", "After"):
    pixels = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(Path(sys.argv[1]) / (name + ".png")),
            "-vf",
            "scale=360:450:flags=lanczos",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    assert len(pixels) == 360 * 450 * 3

    def green(x):
        return median(pixels[3 * (360 * y + x) + 1] for y in range(215, 255))

    row = [
        max(map(green, range(90, 110))),
        green(180),
        max(map(green, range(250, 270))),
    ]
    print(name, row)
    results.append(row)
a, b = results
assert b[0] > a[0] + 50 and b[2] > a[2] + 50 and b[1] < 35
