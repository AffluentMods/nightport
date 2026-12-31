"""Blender 4.0 switch fixture. Pass the folder written by product-views.py."""
from pathlib import Path
import sys
import numpy as np
from PIL import Image

root = Path(sys.argv[1])


def read(name):
    with Image.open(root / (name + ".png")) as im:
        assert im.mode == "RGBA" and im.size == (720, 540)
        return np.array(im)


def metrics(ref, candidate):
    assert ref.shape == candidate.shape
    a, b = ref[..., 3] >= 128, candidate[..., 3] >= 128
    assert a.any() and b.any()
    iou = (a & b).sum() / (a | b).sum()
    # The slot is inside the outline. Keep this crop in the reference camera.
    crop = np.s_[315:350, 465:510, :3]
    error = np.abs(ref[crop].astype(int) - candidate[crop]).mean()
    solid = ref[..., 3] == 255
    assert solid.any()
    changed = np.count_nonzero(np.any(ref[solid] != candidate[solid], axis=1))
    return iou, error, changed


right = read("right")
assert metrics(right, right.copy()) == (1, 0, 0)
for name in ("repeat", "left", "front", "missing", "tall"):
    score, detail, count = metrics(right, read(name))
    print(name, round(score, 5), round(detail, 2), count)
    if name == "repeat":
        assert score > .999 and detail < 2
    elif name == "missing":
        assert score > .999 and detail > 10 and count > 0
    else:
        assert score < .99 and count > 0
