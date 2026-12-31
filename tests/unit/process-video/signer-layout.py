"""Offline layout and clock exercise. Python 3, Pillow, FFmpeg. Pass a fresh output directory as the sole argument."""
from pathlib import Path
import subprocess
import sys
from PIL import Image, ImageDraw

if not __debug__:
    raise RuntimeError("Run without -O to enable assertions")
out = Path(sys.argv[1])
out.mkdir(exist_ok=True, parents=True)
size = (1280, 720)
fps = 24
marks = (8, 48, 87)
# x, y, width, height. The large panel is a layout choice for this fixture.
panel = (864, 32, 384, 480)
captions = (48, 540, 1184, 92)
controls = (0, 648, 1280, 72)
action = (80, 160, 720, 280)


def box(rect):
    x, y, w, h = rect
    return x, y, x + w - 1, y + h - 1


def intersects(a, b):
    l, t, r, bottom = box(a)
    x, y, z, end = box(b)
    return l <= z and x <= r and t <= end and y <= bottom


def check(rect, hand, pulses):
    x, y, w, h = rect
    if min(x, y) < 0 or x + w > size[0] or y + h > size[1] or min(w, h) <= 0:
        return "outside"
    if any(intersects(rect, item) for item in (action, captions, controls)):
        return "overlap"
    if not (x <= hand[0] < x + w and y <= hand[1] < y + h):
        return "crop"
    if len(pulses) != len(marks):
        return "missing"
    delta = [p - m for p, m in zip(pulses, marks)]
    if len(set(delta)) > 1:
        return "drift"
    return "offset" if delta[0] else "geometry and clock only"


assert check((864, 100, 384, 480), (900, 150), marks) == "overlap"
assert check(panel, (1248, 300), marks) == "crop"
assert check(panel, (900, 150), (10, 50, 89)) == "offset"
assert check(panel, (900, 150), (8, 49, 89)) == "drift"
assert check(panel, (900, 150), marks[:2]) == "missing"


def encode(name, drift):
    path = out / (name + ".mp4")
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", "1280x720", "-r", str(fps), "-i", "-", "-c:v", "libx264",
           "-pix_fmt", "yuv420p", "-crf", "18", "-threads", "3", str(path)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
        for i in range(96):
            image = Image.new("RGB", size, "#0d1d26")
            draw = ImageDraw.Draw(image)
            for rect, label, color in [(action, "App action", "#17425b"),
                                       (panel, "Signer area / test marks only", "#22665b"),
                                       (captions, "Reserved for two caption lines", "#343d54"),
                                       (controls, "Playback controls", "#202c33")]:
                draw.rectangle(box(rect), fill=color)
                draw.text((rect[0]+16, rect[1]+14), label, fill="white")
            for x, y, times in [(400, 300, marks), (1056, 300, (8, 49, 89) if drift else marks)]:
                draw.ellipse((x-24, y-24, x+24, y+24), fill="white" if i in times else "#11222b")
            proc.stdin.write(image.tobytes())
    assert proc.returncode == 0
    # Decode the actual delivery file and sample both clock patches at once.
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path),
                                    "-vf", "crop=660:2:398:300,format=gray", "-f", "rawvideo", "-"])
    assert len(data) == 96 * 1320
    pulses = [[i for i in range(96) if data[i*1320+x] > 220] for x in (2, 658)]
    assert tuple(pulses[0]) == marks
    return check(panel, (900, 150), pulses[1])


assert encode("aligned", False) == "geometry and clock only"
assert encode("drifting", True) == "drift"
print("Verified layout faults and decoded both clips. Signing was not assessed.")
