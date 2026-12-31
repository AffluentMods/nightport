"""Run on Lens.blend with Blender 4.0.1 in background mode. Pass -- OUTPUT."""

import sys
from pathlib import Path
import bpy

out = Path(sys.argv[sys.argv.index("--") + 1])
out.mkdir(parents=True, exist_ok=True)
s = bpy.context.scene
r, c = s.render, s.cycles
assert r.engine == "CYCLES" and s.frame_end == 49
r.resolution_x, r.resolution_y, r.resolution_percentage = 540, 675, 100
r.use_border = r.use_crop_to_border = True
r.border_min_x, r.border_max_x = 110 / 540, 430 / 540
r.border_min_y, r.border_max_y = 435 / 675, 1
r.image_settings.file_format = "PNG"
r.image_settings.color_depth = "8"
c.use_adaptive_sampling = False
c.use_animated_seed = False
c.sample_clamp_direct = 0
c.denoiser = "OPENIMAGEDENOISE"
c.denoising_input_passes = "RGB_ALBEDO_NORMAL"


def take(label, frame, seed, samples, denoise=False, limit=0):
    s.frame_set(frame)
    c.seed = seed
    c.samples = samples
    c.use_denoising = denoise
    c.sample_clamp_indirect = limit
    r.filepath = str(out / f"{label}-{frame}-{seed}.png")
    bpy.ops.render.render(write_still=True)


for f in [49, *range(26, 32)]:
    take("reference", f, 801, 128)
    for seed in range(101, 107) if f == 49 else [f + 100]:
        take("raw", f, seed, 2)
        take("more", f, seed, 32)
        take("clean", f, seed, 32, True)
        if f == 49:
            take("clamp", f, seed, 32, False, 1)
