"""Measure display-space variation in Cycles crops. Needs Pillow and NumPy."""

from pathlib import Path
import sys
import numpy as np
from PIL import Image

root = Path(sys.argv[1])


def read(label, frame, seed):
    with Image.open(root / f"{label}-{frame}-{seed}.png") as im:
        assert im.size == (320, 240)
        return np.asarray(im.convert("L"), dtype=float)


for moving in [False, True]:
    poses = (
        [(f, f + 100) for f in range(26, 32)]
        if moving
        else [(49, i) for i in range(101, 107)]
    )
    ref = np.stack([read("reference", f, 801) for f, _ in poses])
    print(
        "Motion" if moving else "Locked",
        "MAE, temporal residual, bright bias, positive outliers",
    )
    stats = {}
    for label in (
        ["raw", "more", "clean"] if moving else ["raw", "more", "clean", "clamp"]
    ):
        frames = np.stack([read(label, f, i) for f, i in poses])
        error = frames - ref
        stats[label] = [
            np.abs(error).mean(),
            np.abs(np.diff(error, axis=0)).mean(),
            error[ref >= 200].mean(),
            int((error > 80).sum()),
        ]
        print(label, *[round(x, 3) for x in stats[label]])
    assert stats["more"][1] < stats["raw"][1]
    assert stats["clean"][0] < stats["raw"][0]
