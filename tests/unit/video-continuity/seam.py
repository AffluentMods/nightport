"""Exercise the guide's contact sheet on a known single-frame defect."""
import json
from pathlib import Path
import shlex
import subprocess
import tempfile

from PIL import Image

pack = Path(__file__).resolve().parents[3] / "electron/knowledge/packs/video-continuity.json"
body = json.loads(pack.read_text(encoding="utf8"))[0]["body"]
line = next(s for s in body.splitlines() if s.startswith("ffmpeg "))
vf = shlex.split(line)[4]
with tempfile.TemporaryDirectory() as folder:
    for bad in (True, False):
        frames = b"".join(bytes([255 if bad and n == 48 else n]) * (240 * 120)
                          for n in range(96))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt",
                        "gray", "-s", "240x120", "-r", "24", "-i", "-", "-c:v",
                        "ffv1", "edit.mkv"], input=frames, check=True, cwd=folder)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "edit.mkv", "-vf", vf,
                        "-frames:v", "1", "cut.png"], check=True, cwd=folder)
        with Image.open(Path(folder) / "cut.png") as grid:
            assert grid.size == (1440, 240)
            values = [grid.getpixel((120 + i % 6 * 240, 60 + i // 6 * 120)) for i in range(12)]
            expected = list(range(42, 54))
            if bad:
                expected[6] = 255
            assert values == expected, values
            print(values)
