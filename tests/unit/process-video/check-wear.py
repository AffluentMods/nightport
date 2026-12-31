"""Compare Blender 4.0 Switch study PNGs in display space with Pillow and NumPy."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

root = Path(sys.argv[1])
stripe, contact = [np.array(Image.open(root / (label + ".png")).convert("RGB"), dtype=float)
                   for label in ("stripe", "contact")]
assert stripe.shape == contact.shape == (540, 720, 3)
# Sample across the projected front bevel. Achromatic highlights belong to steel.
for im in (stripe, contact):
    x = np.arange(80, 520)
    y = np.rint(234 + .25 * x).astype(int)
    patch = im[y[:, None] + np.arange(-12, 13), x[:, None]]
    score = ((patch.max(2) - patch.min(2) < 24) & (patch.mean(2) > 120)).mean(1)
    print([score[a:b].mean() for a,b in [(0,15),(90,260),(320,440)]])

    middle, end = score[90:260].mean(), score[320:].mean()
    if im is stripe:
        assert min(middle, end) > .30
    else:
        assert .05 < middle < .35 and end < .04
assert np.abs(stripe[:205] - contact[:205]).mean() < 1
